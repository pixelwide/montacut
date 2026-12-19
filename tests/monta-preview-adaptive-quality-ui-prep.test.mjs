import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCALES,
  createState,
  reportMetrics,
  applyCommand,
  setMode,
  setManualScale,
  buildExportCommand,
  buildEndExportCommand,
  serializeState,
  deserializeState,
} from '../src/modules/monta-preview-adaptive-quality-ui-prep.mjs';

const tick = (state, dropRate, nowMs) => reportMetrics(state, { dropRate, nowMs });

test('default state and scales', () => {
  const s = createState();
  assert.deepEqual(SCALES, [1, 0.5, 0.25]);
  assert.equal(s.mode, 'auto');
  assert.equal(s.scale, 1);
  assert.equal(s.exporting, false);
  assert.throws(() => createState({ mode: 'turbo' }), /unknown mode/);
  assert.throws(() => createState({ scale: 0.3 }), /unknown scale/);
});

test('auto mode steps down on high drop rate with min hold', () => {
  let s = createState();
  s = tick(s, 0.10, 1000);
  assert.equal(s.scale, 0.5);
  s = tick(s, 0.10, 1500); // within minHoldMs, no further step
  assert.equal(s.scale, 0.5);
  s = tick(s, 0.10, 3500);
  assert.equal(s.scale, 0.25);
  s = tick(s, 0.10, 9000); // already lowest
  assert.equal(s.scale, 0.25);
});

test('hysteresis band holds and stable window steps up', () => {
  let s = createState({ scale: 0.25, lastChangeMs: 0 });
  s = tick(s, 0.03, 3000); // between thresholds -> hold, reset stability
  assert.equal(s.scale, 0.25);
  assert.equal(s.stableSinceMs, null);
  s = tick(s, 0.01, 4000); // stable begins
  assert.equal(s.stableSinceMs, 4000);
  s = tick(s, 0.01, 7000); // not long enough yet
  assert.equal(s.scale, 0.25);
  s = tick(s, 0.01, 9000); // stable 5000ms and hold ok
  assert.equal(s.scale, 0.5);
  assert.equal(s.lastChangeMs, 9000);
  s = tick(s, 0.01, 14000); // new stable window starts
  assert.equal(s.scale, 0.5);
  s = tick(s, 0.01, 19000);
  assert.equal(s.scale, 1);
});

test('auto step-up blocked by min hold time', () => {
  const s = createState({ scale: 0.5, lastChangeMs: 1000, stableSinceMs: 0 });
  const out = tick(s, 0.0, 2500); // stable 2500ms < 5000ms
  assert.equal(out.scale, 0.5);
  const out2 = tick(createState({ scale: 0.5, lastChangeMs: 0, stableSinceMs: 0 }), 0.0, 5000);
  assert.equal(out2.scale, 1);
});

test('manual mode fixes scale and ignores metrics', () => {
  let s = setManualScale(createState(), 0.5);
  assert.equal(s.mode, 'manual');
  s = tick(s, 0.5, 10000);
  assert.equal(s.scale, 0.5);
  s = setMode(s, 'auto');
  assert.equal(s.mode, 'auto');
  s = tick(s, 0.5, 20000);
  assert.equal(s.scale, 0.25);
  s = setMode(s, 'manual', 1);
  assert.equal(s.mode, 'manual');
  assert.equal(s.scale, 1);
});

test('export forces original resolution and restores', () => {
  let s = setManualScale(createState(), 0.25);
  const cmd = buildExportCommand(s);
  assert.deepEqual(cmd, { type: 'export', scale: 1, restoreScale: 0.25, reason: 'export' });
  s = applyCommand(s, cmd);
  assert.equal(s.scale, 1);
  assert.equal(s.exporting, true);
  s = tick(s, 0.9, 3000); // ignored while exporting
  assert.equal(s.scale, 1);
  s = applyCommand(s, buildEndExportCommand());
  assert.equal(s.exporting, false);
  assert.equal(s.scale, 0.25);
  assert.deepEqual(buildEndExportCommand(), { type: 'endExport' });
});

test('rejects invalid inputs', () => {
  const s = createState();
  assert.throws(() => tick(s, -0.01, 1000), /invalid dropRate/);
  assert.throws(() => tick(s, NaN, 1000), /invalid dropRate/);
  assert.throws(() => tick(s, 0.1, NaN), /invalid nowMs/);
  assert.throws(() => tick(s, 0.1, -1), /invalid nowMs/);
  assert.throws(() => setManualScale(s, 0.75), /unknown scale/);
  assert.throws(() => applyCommand(s, { type: 'nope' }), /unknown command type/);
  assert.throws(() => applyCommand(s, null), /command with type/);
  assert.throws(() => createState({ config: { upThreshold: 0.2, downThreshold: 0.1 } }), /upThreshold/);
  assert.throws(() => deserializeState('not json'), /invalid state JSON/);
  assert.throws(() => deserializeState({ version: 99 }), /unsupported state version/);
});

test('serialization round-trips and recipe commands match API', () => {
  let viaApi = setManualScale(createState(), 0.5);
  viaApi = setMode(viaApi, 'auto');
  viaApi = tick(viaApi, 0.08, 1000);
  viaApi = applyCommand(viaApi, buildExportCommand(viaApi));
  viaApi = applyCommand(viaApi, buildEndExportCommand());

  const recipe = [
    { type: 'setScale', scale: 0.5 },
    { type: 'setMode', mode: 'auto' },
    { type: 'reportMetrics', dropRate: 0.08, nowMs: 1000 },
    { type: 'export', scale: 1, restoreScale: 0.25 },
    { type: 'endExport' },
  ];
  let viaRecipe = createState();
  for (const cmd of recipe) viaRecipe = applyCommand(viaRecipe, cmd);

  assert.deepEqual(viaRecipe, viaApi);
  const json = serializeState(viaApi);
  assert.deepEqual(deserializeState(json), viaApi);
  assert.deepEqual(deserializeState(JSON.parse(json)), viaApi);
  assert.throws(() => serializeState({}), /unsupported state version/);
});
