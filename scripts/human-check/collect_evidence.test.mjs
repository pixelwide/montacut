import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  CANONICAL_IDS,
  CANONICAL_ITEMS,
  SCHEMA,
  createTemplate,
  evaluateEvidence,
  formatSummaryText,
  normalizeStatus,
  parseArgs,
} from './collect_evidence.mjs';

const SCRIPT = fileURLToPath(new URL('./collect_evidence.mjs', import.meta.url));
const FIXED_NOW = '2026-12-16T00:00:00.000Z';

function runCli(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
}

function fullPassEntries() {
  return CANONICAL_IDS.map((id, index) => ({
    id,
    status: 'PASS',
    memo: `observed ${id}`,
    timestamp: `2026-12-16T10:${String(index).padStart(2, '0')}:00+09:00`,
  }));
}

async function withTempDir(fn) {
  const dir = await mkdtemp(path.join(tmpdir(), 'cb-human-check-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('canonical list has exactly the 23 expected ids and groups', () => {
  assert.equal(CANONICAL_ITEMS.length, 23);
  assert.equal(new Set(CANONICAL_IDS).size, 23);
  const counts = {};
  for (const item of CANONICAL_ITEMS) counts[item.group] = (counts[item.group] ?? 0) + 1;
  assert.deepEqual(counts, { H: 4, M: 5, C: 2, R: 3, S: 5, L2: 4 });
});

test('template mode keeps all 23 items PENDING and is not signable', () => {
  const report = createTemplate({ now: FIXED_NOW });
  assert.equal(report.schema, SCHEMA);
  assert.equal(report.mode, 'template');
  assert.equal(report.total_items, 23);
  assert.equal(report.counts.pass, 0);
  assert.equal(report.counts.fail, 0);
  assert.equal(report.counts.pending, 23);
  assert.equal(report.counts.missing, 23);
  assert.equal(report.counts.unconfirmed, 23);
  assert.equal(report.progress_percent, 0);
  assert.equal(report.signable, false);
  assert.ok(report.signable_reasons.some((r) => r.code === 'missing-input-items'));
  assert.ok(report.signable_reasons.some((r) => r.code === 'pending-items'));
  for (const item of report.items) {
    assert.equal(item.status, 'PENDING');
    assert.equal(item.provided, false);
    assert.equal(item.evidence_complete, false);
  }
  for (const group of report.groups) {
    assert.equal(group.progress_percent, 0);
    assert.equal(group.pass, 0);
    assert.equal(group.pending, group.total);
  }
  const text = formatSummaryText(report);
  assert.match(text, /최종 서명 가능: NO/);
  assert.match(text, /PENDING 23/);
});

test('full PASS input with memo and timestamp is signable', () => {
  const report = evaluateEvidence(fullPassEntries(), { now: FIXED_NOW, sourceFile: 'results.json' });
  assert.equal(report.mode, 'input');
  assert.equal(report.counts.pass, 23);
  assert.equal(report.counts.pending, 0);
  assert.equal(report.counts.missing, 0);
  assert.equal(report.counts.evidence_complete, 23);
  assert.equal(report.progress_percent, 100);
  assert.equal(report.pass_percent, 100);
  assert.equal(report.signable, true);
  assert.deepEqual(report.signable_reasons, []);
  assert.equal(report.validation.valid, true);
  for (const group of report.groups) {
    assert.equal(group.progress_percent, 100);
    assert.equal(group.pass_percent, 100);
    assert.equal(group.pending, 0);
  }
  assert.match(formatSummaryText(report), /최종 서명 가능: YES/);
});

test('missing input items stay PENDING and are listed as missing/unconfirmed', () => {
  const entries = fullPassEntries().filter((entry) => !['H-01', 'L2-04'].includes(entry.id));
  const report = evaluateEvidence(entries, { now: FIXED_NOW });
  assert.equal(report.counts.pass, 21);
  assert.equal(report.counts.pending, 2);
  assert.equal(report.counts.missing, 2);
  assert.deepEqual(report.missing_ids, ['H-01', 'L2-04']);
  assert.deepEqual(report.pending_ids, ['H-01', 'L2-04']);
  assert.deepEqual(report.unconfirmed_ids, ['H-01', 'L2-04']);
  assert.equal(report.signable, false);
  assert.ok(report.signable_reasons.some((r) => r.code === 'missing-input-items'));
  const h01 = report.items.find((item) => item.id === 'H-01');
  assert.equal(h01.status, 'PENDING');
  assert.equal(h01.provided, false);
  const hGroup = report.groups.find((group) => group.key === 'H');
  assert.equal(hGroup.pass, 3);
  assert.equal(hGroup.pending, 1);
  assert.equal(hGroup.progress_percent, 75);
});

test('explicit PENDING_HUMAN_CHECK stays PENDING and FAIL blocks sign-off', () => {
  const entries = fullPassEntries();
  entries[0] = { ...entries[0], status: 'PENDING_HUMAN_CHECK', memo: '', timestamp: '' };
  entries[1] = { ...entries[1], status: 'FAIL', memo: 'click heard at 12s', timestamp: '2026-12-16T10:01:00+09:00' };
  const report = evaluateEvidence({ items: entries }, { now: FIXED_NOW });
  assert.equal(report.counts.pass, 21);
  assert.equal(report.counts.fail, 1);
  assert.equal(report.counts.pending, 1);
  assert.deepEqual(report.failed_ids, ['H-02']);
  assert.deepEqual(report.pending_ids, ['H-01']);
  assert.equal(report.signable, false);
  assert.ok(report.signable_reasons.some((r) => r.code === 'failed-items'));
  assert.ok(report.signable_reasons.some((r) => r.code === 'pending-items'));
});

test('PASS without memo or timestamp is incomplete evidence and not signable', () => {
  const entries = fullPassEntries();
  entries[0] = { id: 'H-01', status: 'PASS' };
  entries[1] = { id: 'H-02', status: 'PASS', memo: 'ok', timestamp: '' };
  entries[2] = { id: 'H-03', status: 'PASS', memo: '', timestamp: '2026-12-16T10:00:00+09:00' };
  const report = evaluateEvidence(entries, { now: FIXED_NOW });
  assert.equal(report.counts.pass, 23);
  assert.equal(report.counts.evidence_complete, 20);
  assert.equal(report.counts.incomplete_evidence, 3);
  assert.deepEqual(report.incomplete_evidence_ids, ['H-01', 'H-02', 'H-03']);
  assert.deepEqual(report.unconfirmed_ids, ['H-01', 'H-02', 'H-03']);
  assert.equal(report.signable, false);
  assert.ok(report.signable_reasons.some((r) => r.code === 'incomplete-evidence'));
  const h01 = report.items.find((item) => item.id === 'H-01');
  assert.deepEqual(h01.issues.map((issue) => issue.code), ['missing-memo', 'missing-timestamp']);
  const h02 = report.items.find((item) => item.id === 'H-02');
  assert.deepEqual(h02.issues.map((issue) => issue.code), ['missing-timestamp']);
});

test('supports keyed object, string status map, and HumanCheckDrawer export shapes', () => {
  const keyed = {};
  for (const entry of fullPassEntries()) {
    keyed[entry.id] = { status: entry.status, memo: entry.memo, timestamp: entry.timestamp };
  }
  const keyedReport = evaluateEvidence(keyed, { now: FIXED_NOW });
  assert.equal(keyedReport.signable, true);
  assert.equal(keyedReport.counts.pass, 23);

  const stringMap = {};
  for (const id of CANONICAL_IDS) stringMap[id] = 'PASS';
  const stringReport = evaluateEvidence(stringMap, { now: FIXED_NOW });
  assert.equal(stringReport.counts.pass, 23);
  assert.equal(stringReport.signable, false, 'string map has no memo/timestamp');
  assert.equal(stringReport.counts.incomplete_evidence, 23);

  const drawer = {
    schema_version: 'u07-human-check-v1',
    human_checks: CANONICAL_IDS.map((id) => ({ id, title: `title ${id}`, status: 'PENDING_HUMAN_CHECK' })),
  };
  const drawerReport = evaluateEvidence(drawer, { now: FIXED_NOW });
  assert.equal(drawerReport.counts.pending, 23);
  assert.equal(drawerReport.counts.pass, 0);
  assert.equal(drawerReport.signable, false);
});

test('normalizes lowercase ids, Korean verdicts, and accepts alternate field names', () => {
  const entries = fullPassEntries().map((entry, index) => ({
    id: entry.id.toLowerCase(),
    판정: index === 0 ? '합격' : 'PASS',
    관찰: entry.memo,
    일시: entry.timestamp,
  }));
  const report = evaluateEvidence(entries, { now: FIXED_NOW });
  assert.equal(report.counts.pass, 23);
  assert.equal(report.signable, true);

  assert.equal(normalizeStatus('합격').status, 'PASS');
  assert.equal(normalizeStatus('불합격').status, 'FAIL');
  assert.equal(normalizeStatus('미검증(사본 대기)').status, 'PENDING');
  assert.equal(normalizeStatus('PENDING_HUMAN_CHECK').status, 'PENDING');
  assert.equal(normalizeStatus('wat').recognized, false);
});

test('unknown ids, duplicates, invalid status, and malformed entries are validation errors', () => {
  const entries = fullPassEntries();
  entries.push({ id: 'R-04', status: 'PASS', memo: 'x', timestamp: '2026-12-16T10:00:00+09:00' });
  entries.push({ ...entries[0] });
  entries[1] = { ...entries[1], status: 'MAYBE' };
  entries.push({ status: 'PASS' });
  const report = evaluateEvidence(entries, { now: FIXED_NOW });
  assert.equal(report.validation.valid, false);
  const codes = report.validation.errors.map((error) => error.code);
  for (const code of ['unknown-id', 'duplicate-id', 'invalid-status', 'missing-id']) {
    assert.ok(codes.includes(code), `expected validation error ${code}`);
  }
  assert.deepEqual(report.unknown_ids, ['R-04']);
  assert.deepEqual(report.duplicate_ids, ['H-01']);
  assert.equal(report.signable, false);
  assert.ok(report.signable_reasons.some((r) => r.code === 'validation-errors'));
});

test('unsupported input shape produces validation error and all PENDING', () => {
  const report = evaluateEvidence({ note: 'nothing here' }, { now: FIXED_NOW });
  assert.equal(report.validation.valid, false);
  assert.ok(report.validation.errors.some((error) => error.code === 'unsupported-input-shape'));
  assert.equal(report.counts.pending, 23);
  assert.equal(report.signable, false);
});

test('parseArgs handles positional input, out-dir, and format aliases', () => {
  assert.deepEqual(parseArgs(['results.json', '--out-dir', 'out', '--json']), {
    inputPath: 'results.json',
    outDir: 'out',
    format: 'json',
    help: false,
  });
  assert.deepEqual(parseArgs(['--format=text', '--out-dir=out']), {
    inputPath: null,
    outDir: 'out',
    format: 'text',
    help: false,
  });
  assert.equal(parseArgs(['--help']).help, true);
  assert.throws(() => parseArgs(['--nope']));
  assert.throws(() => parseArgs(['--format', 'xml']));
});

test('CLI template mode prints JSON and exits 1 (incomplete)', () => {
  const result = runCli(['--json']);
  assert.equal(result.status, 1);
  const report = JSON.parse(result.stdout);
  assert.equal(report.mode, 'template');
  assert.equal(report.counts.pending, 23);
  assert.equal(report.signable, false);
});

test('CLI full PASS exits 0 and writes JSON + text files with --out-dir', async () => {
  await withTempDir(async (dir) => {
    const inputPath = path.join(dir, 'results.json');
    const outDir = path.join(dir, 'out');
    await writeFile(inputPath, JSON.stringify(fullPassEntries()), 'utf8');
    const result = runCli([inputPath, '--out-dir', outDir, '--json']);
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.signable, true);
    assert.equal(report.counts.pass, 23);
    assert.equal(report.source_file, 'results.json');

    const jsonFile = JSON.parse(await readFile(path.join(outDir, 'human-check-evidence.json'), 'utf8'));
    assert.equal(jsonFile.signable, true);
    const textFile = await readFile(path.join(outDir, 'human-check-evidence.txt'), 'utf8');
    assert.match(textFile, /최종 서명 가능: YES/);
    assert.match(textFile, /전체 23건 \| PASS 23/);
  });
});

test('CLI incomplete input exits 1 and prints text summary', async () => {
  await withTempDir(async (dir) => {
    const inputPath = path.join(dir, 'partial.json');
    await writeFile(inputPath, JSON.stringify(fullPassEntries().slice(0, 3)), 'utf8');
    const result = runCli([inputPath, '--text']);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /최종 서명 가능: NO/);
    assert.match(result.stdout, /입력 누락 \(20\)/);
    assert.match(result.stdout, /H-04/);
  });
});

test('CLI invalid JSON exits 1 with error on stderr', async () => {
  await withTempDir(async (dir) => {
    const inputPath = path.join(dir, 'bad.json');
    await writeFile(inputPath, '{not json', 'utf8');
    const result = runCli([inputPath]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /failed to read\/parse input JSON/);
  });
});
