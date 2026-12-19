import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MODULE_ID,
  SCHEMA_VERSION,
  DEFAULTS,
  PreflightInputError,
  normalizeInput,
  estimateOutputBytes,
  assessExportDiskSpace,
  serializeAssessment,
  deserializeAssessment,
  getOperationRecipe,
  runOperation,
} from '../src/modules/monta-export-disk-space-preflight-ui-prep.mjs';

const base = { bitrateKbps: 8000, audioBitrateKbps: 192, durationSec: 60, freeBytes: 1_000_000_000 };

test('proceeds with ample space and computes estimate with temp and margin', () => {
  const r = assessExportDiskSpace(base);
  const output = Math.ceil(((8000 + 192) * 1000 * 60) / 8);
  assert.equal(r.status, 'proceed');
  assert.equal(r.estimate.outputBytes, output);
  assert.equal(r.estimate.tempBytes, output);
  assert.equal(r.estimate.writeBytes, output * 2);
  assert.equal(r.estimate.requiredBytes, Math.ceil(output * 2 * 1.1));
  assert.equal(r.disk.shortfallBytes, 0);
  assert.deepEqual(r.recommendations, []);
  assert.equal(r.input.safetyMarginRatio, DEFAULTS.safetyMarginRatio);
  assert.equal(r.input.includeTempSpace, true);
});

test('warns when actual write fits but safety margin does not', () => {
  const output = estimateOutputBytes(base);
  const write = output * 2;
  const r = assessExportDiskSpace({ ...base, freeBytes: write + 10 });
  assert.equal(r.status, 'warn');
  assert.ok(r.disk.shortfallBytes > 0);
  assert.equal(r.recommendations.length, 2);
});

test('blocks when free space cannot cover actual write including temp', () => {
  const output = estimateOutputBytes(base);
  const r = assessExportDiskSpace({ ...base, freeBytes: output * 2 - 1 });
  assert.equal(r.status, 'block');
  assert.equal(r.disk.shortfallBytes, r.estimate.requiredBytes - (output * 2 - 1));
});

test('excluding temp space lowers required bytes', () => {
  const withTemp = assessExportDiskSpace({ ...base, freeBytes: 0 });
  const noTemp = assessExportDiskSpace({ ...base, freeBytes: 0, includeTempSpace: false });
  assert.equal(noTemp.estimate.tempBytes, 0);
  assert.ok(noTemp.estimate.requiredBytes < withTemp.estimate.requiredBytes);
  assert.equal(noTemp.estimate.requiredBytes, Math.ceil(noTemp.estimate.outputBytes * 1.1));
});

test('recommendations include lower bitrate that fits and relocation target', () => {
  const r = assessExportDiskSpace({ ...base, freeBytes: 50_000_000 });
  const lower = r.recommendations.find((x) => x.type === 'lower_quality');
  const move = r.recommendations.find((x) => x.type === 'change_location');
  assert.ok(lower.suggestedBitrateKbps < base.bitrateKbps);
  assert.equal(move.requiredFreeBytes, r.estimate.requiredBytes);
  const fit = assessExportDiskSpace({
    ...base,
    bitrateKbps: Math.max(1, lower.suggestedBitrateKbps),
    freeBytes: 50_000_000,
  });
  assert.notEqual(fit.status, 'block');
});

test('serialization round-trips and rejects tampered or malformed payloads', () => {
  const r = assessExportDiskSpace({ ...base, freeBytes: 50_000_000 });
  const text = serializeAssessment(r);
  const back = deserializeAssessment(text);
  assert.deepEqual(back, r);
  const tampered = JSON.parse(text);
  tampered.status = 'proceed';
  assert.throws(() => deserializeAssessment(JSON.stringify(tampered)), PreflightInputError);
  const badEnvelope = JSON.parse(text);
  badEnvelope.moduleId = 'other';
  assert.throws(() => deserializeAssessment(JSON.stringify(badEnvelope)), PreflightInputError);
  assert.throws(() => deserializeAssessment('{not json'), PreflightInputError);
  assert.throws(() => deserializeAssessment(null), PreflightInputError);
});

test('rejects invalid input values and types', () => {
  const bad = [
    null,
    [],
    'str',
    { ...base, bitrateKbps: 0 },
    { ...base, bitrateKbps: NaN },
    { ...base, bitrateKbps: Infinity },
    { ...base, bitrateKbps: '8000' },
    { ...base, durationSec: 0 },
    { ...base, durationSec: -1 },
    { ...base, freeBytes: -1 },
    { ...base, freeBytes: undefined },
    { ...base, audioBitrateKbps: -1 },
    { ...base, safetyMarginRatio: -0.1 },
    { ...base, safetyMarginRatio: 1.1 },
    { ...base, includeTempSpace: 'yes' },
    { ...base, bitrateKbps: 2_000_000 },
    { ...base, durationSec: 60 * 60 * 25 },
  ];
  for (const input of bad) {
    assert.throws(() => normalizeInput(input), (err) => err instanceof PreflightInputError && err.code === 'INVALID_INPUT');
  }
});

test('zero free space yields block with deterministic output', () => {
  const r = assessExportDiskSpace({ ...base, freeBytes: 0 });
  assert.equal(r.status, 'block');
  assert.equal(r.disk.shortfallBytes, r.estimate.requiredBytes);
  assert.deepEqual(r, assessExportDiskSpace({ ...base, freeBytes: 0 }));
});

test('recipe describes same pure operation and runOperation matches assessment', () => {
  const recipe = getOperationRecipe();
  assert.equal(recipe.id, MODULE_ID);
  assert.equal(recipe.version, SCHEMA_VERSION);
  assert.equal(recipe.pure, true);
  assert.equal(recipe.platformIndependent, true);
  assert.deepEqual(runOperation(recipe.example), assessExportDiskSpace(recipe.example));
  assert.equal(JSON.parse(JSON.stringify(recipe)).id, MODULE_ID);
});

test('normalizes omitted optional fields to documented defaults', () => {
  const n = normalizeInput({ bitrateKbps: 100, durationSec: 1, freeBytes: 0 });
  assert.deepEqual(n, {
    bitrateKbps: 100,
    audioBitrateKbps: 0,
    durationSec: 1,
    freeBytes: 0,
    safetyMarginRatio: 0.1,
    includeTempSpace: true,
  });
});
