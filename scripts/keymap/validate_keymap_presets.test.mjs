import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  parseCombo,
  validatePresetDocument,
  validatePresetJson,
  validatePresetsPath,
  formatTextReport,
  parseArgs,
  REQUIRED_COMMANDS,
} from './validate_keymap_presets.mjs';

const SCRIPT = fileURLToPath(new URL('./validate_keymap_presets.mjs', import.meta.url));
const PRESETS_DIR = fileURLToPath(new URL('./presets', import.meta.url));
const FCP_FILE = path.join(PRESETS_DIR, 'fcp.json');

async function loadBasePreset() {
  return JSON.parse(await readFile(FCP_FILE, 'utf8'));
}

async function withTempDir(fn) {
  const dir = await mkdtemp(path.join(tmpdir(), 'cb-keymap-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function codes(errors) {
  return errors.map((e) => e.code);
}

test('all shipped presets are valid and have at least 20 commands', async () => {
  const report = await validatePresetsPath(PRESETS_DIR);
  assert.equal(report.valid, true, JSON.stringify(report.summary));
  assert.equal(report.summary.presetFiles, 4);
  assert.equal(report.summary.validPresets, 4);
  assert.equal(report.summary.invalidPresets, 0);
  assert.equal(report.summary.errorCount, 0);
  const names = report.presets.map((p) => p.preset).sort();
  assert.deepEqual(names, ['capcut', 'fcp', 'premiere', 'resolve']);
  for (const preset of report.presets) {
    assert.ok(preset.commandCount >= 20, `${preset.file} has ${preset.commandCount} commands`);
    assert.ok(preset.commandCount >= REQUIRED_COMMANDS.length);
  }
});

test('parseCombo normalizes modifier order and rejects malformed combos', () => {
  const a = parseCombo('Shift+Cmd+Z');
  const b = parseCombo('Cmd+Shift+Z');
  assert.equal(a.ok, true);
  assert.equal(a.canonical, 'Cmd+Shift+Z');
  assert.equal(a.normalized, b.normalized);

  assert.equal(parseCombo('cmd+space').normalized, 'cmd+space');
  assert.equal(parseCombo('Ctrl+1').canonical, 'Ctrl+1');
  assert.equal(parseCombo('Backspace').canonical, 'Backspace');
  assert.equal(parseCombo('[').canonical, '[');

  for (const bad of ['', ' ', 'Cmd+', 'Cmd+Cmd+B', 'Hyper+B', 'Cmd+Foo', 'Cmd+Shift', ' Cmd+B']) {
    assert.equal(parseCombo(bad).ok, false, `expected invalid: ${JSON.stringify(bad)}`);
  }
});

test('validatePresetDocument detects duplicate combo and reserved chord', async () => {
  const base = await loadBasePreset();
  assert.equal(validatePresetDocument(structuredClone(base)).valid, true);

  const dup = structuredClone(base);
  dup.bindings[1].combo = dup.bindings[0].combo;
  const dupResult = validatePresetDocument(dup);
  assert.equal(dupResult.valid, false);
  assert.ok(codes(dupResult.errors).includes('duplicate-combo'));

  const reserved = structuredClone(base);
  reserved.bindings[0].combo = 'Cmd+Q';
  const reservedResult = validatePresetDocument(reserved);
  assert.ok(codes(reservedResult.errors).includes('reserved-chord'));

  const reservedSpace = structuredClone(base);
  reservedSpace.bindings[0].combo = 'Ctrl+Space';
  assert.ok(codes(validatePresetDocument(reservedSpace).errors).includes('reserved-chord'));
});

test('validatePresetDocument detects missing required commands', async () => {
  const base = await loadBasePreset();
  const missing = structuredClone(base);
  missing.bindings = missing.bindings.filter((b) => b.id !== 'ACT-30' && b.id !== 'REV-B');
  const result = validatePresetDocument(missing);
  assert.equal(result.valid, false);
  const missingErrors = result.errors.filter((e) => e.code === 'missing-required-command');
  assert.deepEqual(missingErrors.map((e) => e.commandId).sort(), ['ACT-30', 'REV-B']);
});

test('validatePresetDocument detects schema errors', async () => {
  const base = await loadBasePreset();

  const badSchema = structuredClone(base);
  badSchema.schema = 'wrong';
  assert.ok(codes(validatePresetDocument(badSchema).errors).includes('invalid-schema'));

  const emptyBindings = structuredClone(base);
  emptyBindings.bindings = [];
  assert.ok(codes(validatePresetDocument(emptyBindings).errors).includes('invalid-bindings'));

  const badId = structuredClone(base);
  badId.bindings[0].id = 'bad id';
  assert.ok(codes(validatePresetDocument(badId).errors).includes('invalid-id'));

  const duplicateId = structuredClone(base);
  duplicateId.bindings[1].id = duplicateId.bindings[0].id;
  assert.ok(codes(validatePresetDocument(duplicateId).errors).includes('duplicate-id'));

  const badCombo = structuredClone(base);
  badCombo.bindings[0].combo = 'Cmd+Cmd+B';
  assert.ok(codes(validatePresetDocument(badCombo).errors).includes('invalid-combo'));

  const badCategory = structuredClone(base);
  badCategory.bindings[0].category = 'unknown';
  assert.ok(codes(validatePresetDocument(badCategory).errors).includes('invalid-category'));

  const badJson = validatePresetJson('{', 'broken.json');
  assert.equal(badJson.valid, false);
  assert.equal(badJson.errors[0].code, 'invalid-json');
});

test('directory validation aggregates errors across preset files', async () => {
  const base = await loadBasePreset();
  await withTempDir(async (dir) => {
    await writeFile(path.join(dir, 'fcp.json'), JSON.stringify(base, null, 2));

    const dup = structuredClone(base);
    dup.preset = 'dup';
    dup.bindings[1].combo = dup.bindings[0].combo;
    await writeFile(path.join(dir, 'dup.json'), JSON.stringify(dup, null, 2));

    const missing = structuredClone(base);
    missing.preset = 'missing';
    missing.bindings = missing.bindings.filter((b) => b.id !== 'ACT-11');
    await writeFile(path.join(dir, 'missing.json'), JSON.stringify(missing, null, 2));

    const report = await validatePresetsPath(dir);
    assert.equal(report.valid, false);
    assert.equal(report.summary.presetFiles, 3);
    assert.equal(report.summary.validPresets, 1);
    assert.equal(report.summary.invalidPresets, 2);
    assert.ok(report.summary.errorsByCode['duplicate-combo'] >= 1);
    assert.ok(report.summary.errorsByCode['missing-required-command'] >= 1);

    const text = formatTextReport(report);
    assert.match(text, /FAIL dup\.json/);
    assert.match(text, /FAIL missing\.json/);
    assert.match(text, /\[duplicate-combo\]/);

    const res = spawnSync(process.execPath, [SCRIPT, dir, '--json'], { encoding: 'utf8' });
    assert.equal(res.status, 1);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.summary.invalidPresets, 2);
  });
});

test('CLI validates shipped presets with exit 0 and both output modes', () => {
  const jsonRes = spawnSync(process.execPath, [SCRIPT, '--json'], { encoding: 'utf8' });
  assert.equal(jsonRes.status, 0, jsonRes.stderr);
  const parsed = JSON.parse(jsonRes.stdout);
  assert.equal(parsed.valid, true);
  assert.equal(parsed.summary.presetFiles, 4);

  const bothRes = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
  assert.equal(bothRes.status, 0, bothRes.stderr);
  assert.match(bothRes.stdout, /Keymap preset validation:/);
  const marker = '--- JSON ---';
  const idx = bothRes.stdout.indexOf(marker);
  assert.ok(idx >= 0);
  const embedded = JSON.parse(bothRes.stdout.slice(idx + marker.length));
  assert.equal(embedded.valid, true);
});

test('CLI exits 1 when directory has no preset files', async () => {
  await withTempDir(async (dir) => {
    const res = spawnSync(process.execPath, [SCRIPT, dir, '--json'], { encoding: 'utf8' });
    assert.equal(res.status, 1);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.valid, false);
    assert.equal(parsed.summary.errorsByCode['no-preset-files'], 1);
  });
});

test('parseArgs defaults to shipped presets directory', () => {
  const opts = parseArgs([]);
  assert.equal(opts.target, PRESETS_DIR);
  assert.equal(opts.format, 'both');
  assert.deepEqual(parseArgs(['some/dir', '--json']), { target: 'some/dir', format: 'json' });
  assert.throws(() => parseArgs(['--bogus']), /unknown option/);
});
