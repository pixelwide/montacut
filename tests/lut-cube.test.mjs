import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as LUT from '../src/modules/lut-cube.mjs';
import * as FX from '../src/modules/effect-stack.mjs';

function identity3d(size, title = 'Identity') {
  const lines = [`TITLE "${title}"`, `LUT_3D_SIZE ${size}`, 'DOMAIN_MIN 0 0 0', 'DOMAIN_MAX 1 1 1'];
  for (let b = 0; b < size; b += 1) {
    for (let g = 0; g < size; g += 1) {
      for (let r = 0; r < size; r += 1) {
        lines.push([r, g, b].map((v) => (v / (size - 1)).toFixed(6)).join(' '));
      }
    }
  }
  return `${lines.join('\n')}\n`;
}

const oneD = `TITLE "1d swap"
LUT_1D_SIZE 3
DOMAIN_MIN 0 0 0
DOMAIN_MAX 1 1 1
0.000000 0.000000 0.000000
0.250000 0.500000 0.750000
1.000000 1.000000 1.000000
`;

test('LUT parser: 17/33/64 3D, 1D, DOMAIN_MIN/MAX, comments and CRLF', () => {
  for (const size of [17, 33, 64]) {
    const cube = LUT.parseCube(identity3d(size));
    assert.equal(cube.dimension, 3);
    assert.equal(cube.size, size);
    assert.equal(cube.entryCount, size ** 3);
    assert.equal(cube.data.length, size ** 3 * 3);
  }
  const c1 = LUT.parseCube(oneD.replace(/\n/g, '\r\n'));
  assert.equal(c1.dimension, 1);
  assert.equal(c1.size, 3);
  assert.deepEqual(Array.from(c1.data.slice(0, 3)), [0, 0, 0]);
  assert.deepEqual(Array.from(c1.data.slice(3, 6)), [0.25, 0.5, 0.75]);

  const domain = `# comment\nTITLE "domain"\nLUT_3D_SIZE 2\nDOMAIN_MIN -1 -1 -1\nDOMAIN_MAX 1 1 1\n` +
    '0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n';
  const c = LUT.parseCube(`\uFEFF${domain}`);
  assert.deepEqual(c.domainMin, [-1, -1, -1]);
  assert.deepEqual(c.domainMax, [1, 1, 1]);
  // Domain -1..1: input 0 maps to grid center (0.5,0.5,0.5), which is (0.5,0.5,0.5).
  const rgb = Uint8Array.from([0, 0, 0]);
  const out = LUT.applyLutToRgb(rgb, c, 1);
  assert.ok(Math.abs(out[0] - 128) <= 1 && Math.abs(out[1] - 128) <= 1 && Math.abs(out[2] - 128) <= 1);
});

test('LUT parser: invalid files are rejected with structured error codes', () => {
  const cases = [
    ['', LUT.LUT_CUBE_ERROR_CODES.EMPTY_FILE],
    ['LUT_3D_SIZE 2\n', LUT.LUT_CUBE_ERROR_CODES.ENTRY_COUNT_MISMATCH],
    ['LUT_1D_SIZE 2\nLUT_3D_SIZE 2\n0 0 0\n', LUT.LUT_CUBE_ERROR_CODES.AMBIGUOUS_DIMENSION],
    ['LUT_3D_SIZE x\n', LUT.LUT_CUBE_ERROR_CODES.INVALID_SIZE],
    ['LUT_3D_SIZE 1\n0 0 0\n', LUT.LUT_CUBE_ERROR_CODES.INVALID_SIZE],
    ['LUT_3D_SIZE 2\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 1 0 1\n' + '0 0 0\n'.repeat(8), LUT.LUT_CUBE_ERROR_CODES.INVALID_DOMAIN],
    ['LUT_3D_SIZE 2\nFOO 1\n', LUT.LUT_CUBE_ERROR_CODES.INVALID_HEADER],
    ['LUT_3D_SIZE 2\n0 0\n', LUT.LUT_CUBE_ERROR_CODES.INVALID_DATA],
    ['LUT_3D_SIZE 2\n0 0 x\n', LUT.LUT_CUBE_ERROR_CODES.INVALID_DATA],
  ];
  for (const [text, code] of cases) {
    assert.throws(() => LUT.parseCube(text), (err) => {
      assert.ok(err instanceof LUT.LutCubeError);
      assert.equal(err.code, code);
      assert.equal(typeof err.message, 'string');
      return true;
    });
  }
  assert.throws(() => LUT.parseCube(new Uint8Array([0xff, 0xfe])), (e) => e.code === LUT.LUT_CUBE_ERROR_CODES.INVALID_ENCODING);
});

test('LUT application: 3D trilinear, 1D per-channel, strength mix 0..1', () => {
  const cube = LUT.parseCube(identity3d(17));
  const rgb = Uint8Array.from([12, 128, 249]);
  assert.deepEqual(Array.from(LUT.applyLutToRgb(rgb, cube, 1)), Array.from(rgb));
  assert.deepEqual(Array.from(LUT.applyLutToRgb(rgb, cube, 0)), Array.from(rgb));

  const swap = LUT.parseCube(`LUT_3D_SIZE 2\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 1 1 1\n` +
    '0 0 0\n0 0 1\n0 1 0\n0 1 1\n1 0 0\n1 0 1\n1 1 0\n1 1 1\n');
  const full = LUT.applyLutToRgb(Uint8Array.from([255, 0, 0]), swap, 1);
  assert.deepEqual(Array.from(full), [0, 0, 255]);
  const half = LUT.applyLutToRgb(Uint8Array.from([255, 0, 0]), swap, 0.5);
  assert.deepEqual(Array.from(half), [128, 0, 128]);

  const c1 = LUT.parseCube(oneD);
  const out1 = LUT.applyLutToRgb(Uint8Array.from([128, 128, 128]), c1, 1);
  assert.ok(Math.abs(out1[0] - 64) <= 1);
  assert.ok(Math.abs(out1[1] - 128) <= 1);
  assert.ok(Math.abs(out1[2] - 191) <= 1);
});

test('LUT lock: SHA-256 asset hash, verify mismatch, file changes do not affect locked result', () => {
  const content = fs.readFileSync(new URL('../luts/fx02-warm-film-17.cube', import.meta.url), 'utf8');
  const locked = LUT.lockLut({ content, file: 'warm.cube', strength: 0.75 });
  assert.match(locked.hash, /^[0-9a-f]{64}$/);
  assert.equal(locked.hash, LUT.sha256Hex(content));
  assert.equal(locked.dimension, 3);
  assert.equal(locked.size, 17);
  assert.equal(LUT.verifyLutLock(locked).size, 17);

  const rgb = Uint8Array.from([128, 96, 64]);
  const before = LUT.applyLutParamsToRgb(rgb, locked).rgb;
  const tampered = { ...locked, cube: content.replace('0.042000 0.018000 0.000000', '0.100000 0.018000 0.000000') };
  assert.throws(() => LUT.verifyLutLock(tampered), (e) => e.code === LUT.LUT_CUBE_ERROR_CODES.LOCK_HASH_MISMATCH);
  // Changing only the file name / legacy path leaves locked content authoritative.
  const renamed = { ...locked, file: 'renamed-missing.cube' };
  assert.deepEqual(Array.from(LUT.applyLutParamsToRgb(rgb, renamed).rgb), Array.from(before));
});

test('LUT samples: warm film and cool tones are visibly different and directional', () => {
  const warmText = fs.readFileSync(new URL('../luts/fx02-warm-film-17.cube', import.meta.url), 'utf8');
  const coolText = fs.readFileSync(new URL('../luts/fx02-cool-17.cube', import.meta.url), 'utf8');
  const warm = LUT.parseCube(warmText);
  const cool = LUT.parseCube(coolText);
  const mid = Uint8Array.from([128, 128, 128]);
  const w = LUT.applyLutToRgb(mid, warm, 1);
  const c = LUT.applyLutToRgb(mid, cool, 1);
  assert.ok(w[0] > w[2], `warm should push red above blue: ${Array.from(w)}`);
  assert.ok(c[2] > c[0], `cool should push blue above red: ${Array.from(c)}`);
  assert.notDeepEqual(Array.from(w), Array.from(c));
});

test('LUT effect stack: non-destructive lock, strength, filters, shared recipe runner', () => {
  const content = fs.readFileSync(new URL('../luts/fx02-cool-17.cube', import.meta.url), 'utf8');
  const clips = [{ clip_id: 'c1', effects: [] }];
  const applied = LUT.applyLutToClips(clips, { clipId: 'c1', content, file: 'cool.cube', strength: 0.5 });
  assert.equal(clips[0].effects.length, 0, 'input clips are not mutated');
  assert.equal(applied.clips[0].effects[0].type, 'lut');
  assert.equal(applied.lut.hash, LUT.sha256Hex(content));
  assert.equal(applied.effect.params.strength, 0.5);
  assert.equal(applied.lut.size, 17);

  const stack = applied.clips[0].effects;
  const filters = FX.effectStackVideoFilters(stack);
  assert.equal(filters.length, 1);
  assert.match(filters[0], /^lut3d=file=[0-9a-f]{64}-s3fe0000000000000\.cube:interp=trilinear$/);
  const nearStrength = FX.effectStackVideoFilters([{ ...stack[0], params: { ...stack[0].params, strength: 0.5004 } }]);
  assert.match(nearStrength[0], /^lut3d=file=[0-9a-f]{64}-s3fe00346dc5d6388\.cube:interp=trilinear$/);
  assert.notEqual(filters[0], nearStrength[0], 'distinct strengths produce distinct cache paths');

  const off = FX.effectStackVideoFilters([{ ...stack[0], params: { ...stack[0].params, strength: 0 } }]);
  assert.deepEqual(off, []);
  const legacy = FX.effectStackVideoFilters([{ id: 'l', kind: 'video', type: 'lut', params: { file: 'look.cube' } }]);
  assert.deepEqual(legacy, ['lut3d=file=look.cube']);

  const changed = LUT.setLutStrength(applied.clips, { clipId: 'c1', strength: 0.25 });
  assert.equal(changed.effect.params.strength, 0.25);
  assert.throws(() => LUT.setLutStrength(applied.clips, { clipId: 'c1', strength: 2 }), (e) => e.code === LUT.LUT_CUBE_ERROR_CODES.INVALID_STRENGTH);

  const recipe = LUT.runLutRecipe(clips, { steps: [
    { action: 'apply', clipId: 'c1', content, file: 'cool.cube', strength: 0.8 },
    { action: 'strength', clipId: 'c1', effectId: 'fx-lut-1', strength: 0.4 },
    { action: 'validate', content },
  ] });
  assert.equal(recipe.results.length, 3);
  assert.equal(recipe.clips[0].effects[0].params.strength, 0.4);
  assert.equal(recipe.results[2].dimension, 3);
  assert.equal(recipe.results[2].hash, LUT.sha256Hex(content));
});

test('LUT UI: file picker, strength slider, ko/en/ja labels and language wiring', () => {
  const panel = fs.readFileSync(new URL('../src/components/editor/EffectsPanel.svelte', import.meta.url), 'utf8');
  const inspector = fs.readFileSync(new URL('../src/components/editor/InspectorPanel.svelte', import.meta.url), 'utf8');
  assert.ok(panel.includes('type="file"'));
  assert.ok(panel.includes('accept=".cube'));
  assert.ok(panel.includes('type="range"'));
  assert.ok(panel.includes('lut-strength-'));
  assert.ok(panel.includes('lutLabels(language)'));
  assert.ok(inspector.includes('<EffectsPanel clip={primaryClip} {fps} {onCommand} {project} {selectedClipIds} {registryEnabled} {language} />'));
  assert.ok(panel.includes('registeredParameterRows'));
  assert.ok(panel.includes('effect-registry-apply'));
  for (const lang of ['ko', 'en', 'ja']) {
    const labels = LUT.lutLabels(lang);
    for (const key of ['sectionTitle', 'fileLabel', 'chooseFile', 'strengthLabel', 'locked', 'parseError']) {
      assert.equal(typeof labels[key], 'string');
      assert.ok(labels[key].length > 0);
    }
  }
  assert.equal(LUT.lutLabels('ko').fileLabel, 'LUT 파일');
  assert.equal(LUT.lutLabels('en').fileLabel, 'LUT file');
  assert.equal(LUT.lutLabels('ja').fileLabel, 'LUT ファイル');
  assert.equal(LUT.lutLabels('unknown').fileLabel, 'LUT 파일');
});


test('FX01 registry stack operations preserve FX02 locked LUT and share project JSON roundtrip', async () => {
  const { createEffectRegistry } = await import('../src/modules/effect-registry.mjs');
  const registry = await createEffectRegistry();
  const content = fs.readFileSync(new URL('../luts/fx02-warm-film-17.cube', import.meta.url), 'utf8');
  const locked = LUT.lockLut({ content, file: 'warm.cube', strength: 0.6, mode: 'color' });
  const lutLayer = { id: 'fx-lut-locked', kind: 'video', type: 'lut', enabled: true, bypass: false, params: locked };
  const existing = FX.normalizeEffectStack([lutLayer]);
  const applied = registry.command({
    type: 'effects.apply', clipId: 'c1', effectId: 'montacut.primitive.grain',
    parameters: { strength: 0.5 }, seed: 9, instanceId: 'fx-grain-9', currentStack: existing,
  });
  const merged = FX.normalizeEffectStack(applied.command.SetClipEffects.effects);
  assert.deepEqual(merged[0].params, locked);
  const filters = FX.effectStackVideoFilters(merged);
  assert.equal(filters.length, 2);
  assert.match(filters[0], new RegExp(`^lut3d=file=${locked.hash}-s[0-9a-f]{16}\\.cube:interp=trilinear$`));
  assert.match(filters[1], /^geq=r=/);
  assert.ok(filters[1].includes('+9*0.017'));
  const reopened = JSON.parse(JSON.stringify({ clips: [{ clip_id: 'c1', effects: merged }] }));
  assert.deepEqual(FX.effectStackVideoFilters(reopened.clips[0].effects), filters);
  const removed = registry.command({
    type: 'effects.remove', clipId: 'c1', instanceId: 'fx-grain-9', currentStack: merged,
  });
  assert.deepEqual(FX.normalizeEffectStack(removed.command.SetClipEffects.effects), existing);
  const recipe = LUT.runLutRecipe(reopened.clips, { steps: [{ action: 'strength', clipId: 'c1', effectId: 'fx-lut-locked', strength: 0.25 }] });
  assert.equal(recipe.clips[0].effects[0].params.strength, 0.25);
  assert.equal(recipe.clips[0].effects[0].params.hash, locked.hash);
  assert.equal(recipe.clips[0].effects[0].params.cube, content);
});
