import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CODES,
  checkCrossfadePlan,
  generateCurvePair,
  buildSyntheticPlan,
} from '../../src/modules/monta-prep-crossfade/scripts/audio/crossfade-check.mjs';

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

function codesOf(result) {
  return result.findings.map((f) => f.code);
}

function itemCodes(item) {
  return item.findings.map((f) => f.code);
}

// ---------- curve generator ----------

test('generateCurvePair: equalPower pairs sum to 1 in power', () => {
  const { fadeIn, fadeOut } = generateCurvePair('equalPower', 17);
  assert.equal(fadeIn.length, 17);
  assert.equal(fadeOut.length, 17);
  for (let i = 0; i < 17; i++) {
    assert.ok(Math.abs(fadeIn[i] ** 2 + fadeOut[i] ** 2 - 1) < 1e-12);
  }
  assert.ok(Math.abs(fadeIn[0] - 0) < 1e-12);
  assert.ok(Math.abs(fadeIn[16] - 1) < 1e-12);
  assert.ok(Math.abs(fadeOut[0] - 1) < 1e-12);
  assert.ok(Math.abs(fadeOut[16] - 0) < 1e-12);
});

test('generateCurvePair: linear is amplitude-complementary, not equal-power', () => {
  const { fadeIn, fadeOut } = generateCurvePair('linear', 5);
  for (let i = 0; i < 5; i++) {
    assert.ok(Math.abs(fadeIn[i] + fadeOut[i] - 1) < 1e-12);
  }
  assert.ok(Math.abs(fadeIn[2] ** 2 + fadeOut[2] ** 2 - 0.5) < 1e-12);
});

test('generateCurvePair: rejects bad type / sampleCount', () => {
  assert.throws(() => generateCurvePair('nope', 4), RangeError);
  assert.throws(() => generateCurvePair('equalPower', 0), RangeError);
  assert.throws(() => generateCurvePair('equalPower', 2.5), RangeError);
});

// ---------- happy path ----------

test('valid equal-power plan passes with zero errors and warnings', () => {
  const plan = buildSyntheticPlan([
    { id: 'xf1', sampleCount: 16, type: 'equalPower' },
    { id: 'xf2', sampleCount: 9, type: 'equalPower' },
  ]);
  deepFreeze(plan);
  const snapshot = JSON.stringify(plan);

  const result = checkCrossfadePlan(plan);

  assert.equal(result.ok, true);
  assert.equal(result.errorCount, 0);
  assert.equal(result.warningCount, 0);
  assert.equal(result.items.length, 2);
  assert.equal(result.summary.crossfadeCount, 2);
  assert.equal(result.summary.okItems, 2);
  assert.equal(result.summary.failedItems, 0);
  for (const item of result.items) {
    assert.equal(item.ok, true);
    assert.equal(item.findings.length, 0);
    assert.ok(item.metrics.maxEqualPowerDeviation < 1e-12);
    assert.equal(item.metrics.sampleCount, item.metrics.expectedSampleCount);
  }
  assert.equal(result.items[0].metrics.peakEffectiveGainIn, 1);
  assert.equal(result.items[0].metrics.peakEffectiveGainOut, 1);
  assert.deepEqual(result.items[0].region, { startSec: 0, endSec: 0.016 });

  // purity: input unchanged and result deterministic
  assert.equal(JSON.stringify(plan), snapshot);
  assert.deepEqual(checkCrossfadePlan(plan), result);
});

test('single-sample equal-power crossfade is valid and skips endpoint warning', () => {
  const plan = buildSyntheticPlan([{ id: 'one', sampleCount: 1, type: 'equalPower' }]);
  const result = checkCrossfadePlan(plan);
  assert.equal(result.ok, true);
  assert.equal(result.warningCount, 0);
  assert.ok(result.items[0].metrics.maxEqualPowerDeviation < 1e-12);
});

test('equal-power check is gain-neutral; gains only affect range/peak metrics', () => {
  const plan = buildSyntheticPlan([
    { id: 'g', sampleCount: 8, type: 'equalPower', gainIn: 0.5, gainOut: 0.5 },
  ]);
  const result = checkCrossfadePlan(plan);
  assert.equal(result.ok, true);
  assert.equal(result.warningCount, 0);
  assert.equal(result.items[0].metrics.peakEffectiveGainIn, 0.5);
  assert.equal(result.items[0].metrics.peakEffectiveGainOut, 0.5);
});

// ---------- equal-power curve checks ----------

test('linear curves fail equal-power check with EQUAL_POWER_EXCEEDED', () => {
  const plan = buildSyntheticPlan([{ id: 'lin', sampleCount: 9, type: 'linear' }]);
  const result = checkCrossfadePlan(plan);
  assert.equal(result.ok, false);
  const item = result.items[0];
  assert.deepEqual(itemCodes(item), [CODES.EQUAL_POWER_EXCEEDED]);
  assert.equal(item.findings[0].severity, 'error');
  assert.ok(Math.abs(item.metrics.maxEqualPowerDeviation - 0.5) < 1e-12);
  assert.equal(item.metrics.maxEqualPowerDeviationAt, 4);
});

test('smoothstep curves fail equal-power check', () => {
  const plan = buildSyntheticPlan([{ id: 'smooth', sampleCount: 9, type: 'smoothstep' }]);
  const result = checkCrossfadePlan(plan);
  assert.equal(result.ok, false);
  assert.ok(itemCodes(result.items[0]).includes(CODES.EQUAL_POWER_EXCEEDED));
});

test('small equal-power deviation yields EQUAL_POWER_DRIFT warning only', () => {
  const plan = buildSyntheticPlan([{ id: 'drift', sampleCount: 9, type: 'equalPower' }]);
  plan.crossfades[0].curveOut[4] += 0.005; // dev ~0.0071, between warn 0.005 and error 0.02
  const result = checkCrossfadePlan(plan);
  assert.equal(result.ok, true);
  assert.equal(result.errorCount, 0);
  assert.equal(result.warningCount, 1);
  const item = result.items[0];
  assert.deepEqual(itemCodes(item), [CODES.EQUAL_POWER_DRIFT]);
  assert.equal(item.findings[0].severity, 'warning');
  assert.ok(item.metrics.maxEqualPowerDeviation > 0.005);
  assert.ok(item.metrics.maxEqualPowerDeviation < 0.02);
});

test('equal-power tolerances can be overridden via options', () => {
  const plan = buildSyntheticPlan([{ id: 'lin', sampleCount: 5, type: 'linear' }]);
  const result = checkCrossfadePlan(plan, {
    equalPowerWarnTolerance: 0.4,
    equalPowerErrorTolerance: 0.6,
  });
  assert.equal(result.ok, true);
  assert.deepEqual(itemCodes(result.items[0]), [CODES.EQUAL_POWER_DRIFT]);
});

test('off endpoints produce FADE_ENDPOINT_OFF warning', () => {
  const plan = buildSyntheticPlan([{ id: 'ep', sampleCount: 9, type: 'equalPower' }]);
  plan.crossfades[0].curveIn[0] = 0.05;
  plan.crossfades[0].curveOut[0] = Math.sqrt(1 - 0.05 ** 2);
  const result = checkCrossfadePlan(plan);
  assert.equal(result.ok, true);
  assert.equal(result.errorCount, 0);
  assert.equal(result.warningCount, 1);
  const item = result.items[0];
  assert.deepEqual(itemCodes(item), [CODES.FADE_ENDPOINT_OFF]);
  const endpoints = item.findings[0].details.endpoints;
  assert.equal(endpoints.length, 1);
  assert.equal(endpoints[0].field, 'curveIn');
  assert.equal(endpoints[0].end, 'first');
});

// ---------- length / duration / region checks ----------

test('curveIn/curveOut length mismatch yields CURVE_LENGTH_MISMATCH', () => {
  const plan = buildSyntheticPlan([{ id: 'len', sampleCount: 8, type: 'equalPower' }]);
  plan.crossfades[0].curveOut = plan.crossfades[0].curveOut.slice(0, 7);
  const result = checkCrossfadePlan(plan);
  assert.equal(result.ok, false);
  const item = result.items[0];
  assert.ok(itemCodes(item).includes(CODES.CURVE_LENGTH_MISMATCH));
  const f = item.findings.find((x) => x.code === CODES.CURVE_LENGTH_MISMATCH);
  assert.equal(f.details.curveInLength, 8);
  assert.equal(f.details.curveOutLength, 7);
});

test('curve length vs duration mismatch yields CURVE_DURATION_MISMATCH', () => {
  const plan = buildSyntheticPlan([{ id: 'dur', sampleCount: 8, type: 'equalPower' }]);
  plan.crossfades[0].durationSec = 0.01; // 10 samples at 1000 Hz
  const result = checkCrossfadePlan(plan);
  assert.equal(result.ok, false);
  const f = result.items[0].findings.find((x) => x.code === CODES.CURVE_DURATION_MISMATCH);
  assert.ok(f);
  assert.equal(f.details.expectedSamples, 10);
  assert.equal(f.details.curveInLength, 8);
});

test('crossfade region outside clip bounds yields OVERLAP_OUT_OF_CLIP', () => {
  const plan = buildSyntheticPlan([{ id: 'oob', sampleCount: 8, type: 'equalPower' }]);
  plan.crossfades[0].startSec = 0.004; // clips are [0,0.008] and [0,0.008]; region [0.004,0.012]
  const result = checkCrossfadePlan(plan);
  assert.equal(result.ok, false);
  assert.ok(itemCodes(result.items[0]).includes(CODES.OVERLAP_OUT_OF_CLIP));
});

test('non-overlapping clips yield CLIPS_NOT_OVERLAPPING', () => {
  const curves = generateCurvePair('equalPower', 4);
  const plan = {
    sampleRate: 1000,
    clips: [
      { id: 'a', startSec: 0, durationSec: 0.002 },
      { id: 'b', startSec: 0.005, durationSec: 0.002 },
    ],
    crossfades: [
      {
        id: 'no-overlap',
        fromClipId: 'a',
        toClipId: 'b',
        startSec: 0.005,
        durationSec: 0.002,
        curveIn: curves.fadeIn,
        curveOut: curves.fadeOut,
      },
    ],
  };
  const result = checkCrossfadePlan(plan);
  assert.equal(result.ok, false);
  assert.ok(itemCodes(result.items[0]).includes(CODES.CLIPS_NOT_OVERLAPPING));
});

test('overlapping crossfade regions on a shared clip flag both items', () => {
  const c3 = generateCurvePair('equalPower', 3);
  const c4 = generateCurvePair('equalPower', 4);
  const plan = {
    sampleRate: 1000,
    clips: [
      { id: 'A', startSec: 0, durationSec: 0.01 },
      { id: 'B', startSec: 0.005, durationSec: 0.01 }, // [5,15] ms
      { id: 'C', startSec: 0.007, durationSec: 0.01 }, // [7,17] ms
    ],
    crossfades: [
      {
        id: 'ab',
        fromClipId: 'A',
        toClipId: 'B',
        startSec: 0.005,
        durationSec: 0.003, // [5,8] ms
        curveIn: c3.fadeIn,
        curveOut: c3.fadeOut,
      },
      {
        id: 'bc',
        fromClipId: 'B',
        toClipId: 'C',
        startSec: 0.007,
        durationSec: 0.004, // [7,11] ms -> overlaps ab on [7,8]
        curveIn: c4.fadeIn,
        curveOut: c4.fadeOut,
      },
    ],
  };
  const result = checkCrossfadePlan(plan);
  assert.equal(result.ok, false);
  for (const item of result.items) {
    const f = item.findings.find((x) => x.code === CODES.CROSSFADE_REGION_OVERLAP);
    assert.ok(f, `missing overlap finding on ${item.id}`);
    assert.equal(f.severity, 'error');
    assert.ok(f.details.sharedClipIds.includes('B'));
  }
  assert.equal(result.items[0].findings[0].details.otherId, 'bc');
  assert.equal(result.items[1].findings[0].details.otherId, 'ab');
});

test('adjacent crossfade regions on a shared clip do not conflict', () => {
  const c3 = generateCurvePair('equalPower', 3);
  const plan = {
    sampleRate: 1000,
    clips: [
      { id: 'A', startSec: 0, durationSec: 0.008 },
      { id: 'B', startSec: 0.005, durationSec: 0.006 }, // [5,11]
      { id: 'C', startSec: 0.008, durationSec: 0.005 }, // [8,13]
    ],
    crossfades: [
      {
        id: 'ab',
        fromClipId: 'A',
        toClipId: 'B',
        startSec: 0.005,
        durationSec: 0.003, // [5,8]
        curveIn: c3.fadeIn,
        curveOut: c3.fadeOut,
      },
      {
        id: 'bc',
        fromClipId: 'B',
        toClipId: 'C',
        startSec: 0.008,
        durationSec: 0.003, // [8,11]
        curveIn: c3.fadeIn,
        curveOut: c3.fadeOut,
      },
    ],
  };
  const result = checkCrossfadePlan(plan);
  assert.equal(result.ok, true);
  assert.equal(result.errorCount, 0);
});

// ---------- gain range checks ----------

test('effective gain above max yields GAIN_OUT_OF_RANGE', () => {
  const plan = buildSyntheticPlan([
    { id: 'hot', sampleCount: 8, type: 'equalPower', gainIn: 1.5 },
  ]);
  const result = checkCrossfadePlan(plan);
  assert.equal(result.ok, false);
  const item = result.items[0];
  const f = item.findings.find((x) => x.code === CODES.GAIN_OUT_OF_RANGE);
  assert.ok(f);
  assert.equal(f.details.field, 'curveIn');
  assert.equal(f.details.kind, 'max');
  assert.equal(f.details.limit, 1);
  assert.equal(f.details.value, 1.5);
  assert.equal(item.metrics.peakEffectiveGainIn, 1.5);
});

test('negative curve sample yields GAIN_OUT_OF_RANGE', () => {
  const plan = buildSyntheticPlan([{ id: 'neg', sampleCount: 5, type: 'linear' }]);
  plan.crossfades[0].curveOut[4] = -0.1;
  const result = checkCrossfadePlan(plan);
  assert.equal(result.ok, false);
  const f = result.items[0].findings.find(
    (x) => x.code === CODES.GAIN_OUT_OF_RANGE && x.details.kind === 'min',
  );
  assert.ok(f);
  assert.equal(f.details.field, 'curveOut');
  assert.equal(f.details.value, -0.1);
});

test('invalid gains yield INVALID_GAIN', () => {
  const plan = buildSyntheticPlan([
    { id: 'badgain', sampleCount: 4, type: 'equalPower', gainIn: -1, gainOut: Number.NaN },
  ]);
  const result = checkCrossfadePlan(plan);
  assert.equal(result.ok, false);
  const gainFindings = result.items[0].findings.filter((x) => x.code === CODES.INVALID_GAIN);
  assert.equal(gainFindings.length, 2);
});

test('gain range can be widened via options', () => {
  const plan = buildSyntheticPlan([
    { id: 'hot', sampleCount: 8, type: 'equalPower', gainIn: 1.5 },
  ]);
  const result = checkCrossfadePlan(plan, { gainMax: 2 });
  assert.equal(result.ok, true);
  assert.equal(result.errorCount, 0);
});

// ---------- structural / plan-level checks ----------

test('missing or invalid curve arrays yield CURVE_MISSING / CURVE_EMPTY / CURVE_NON_FINITE', () => {
  const plan = buildSyntheticPlan([{ id: 'c', sampleCount: 4, type: 'equalPower' }]);
  plan.crossfades[0].curveIn = undefined;
  plan.crossfades[0].curveOut = [];
  let result = checkCrossfadePlan(plan);
  assert.ok(itemCodes(result.items[0]).includes(CODES.CURVE_MISSING));
  assert.ok(itemCodes(result.items[0]).includes(CODES.CURVE_EMPTY));

  const plan2 = buildSyntheticPlan([{ id: 'nf', sampleCount: 4, type: 'equalPower' }]);
  plan2.crossfades[0].curveIn[2] = Number.NaN;
  result = checkCrossfadePlan(plan2);
  assert.ok(itemCodes(result.items[0]).includes(CODES.CURVE_NON_FINITE));
  assert.equal(result.items[0].metrics.maxEqualPowerDeviation, null);
});

test('unknown clip and same clip are reported', () => {
  const plan = buildSyntheticPlan([{ id: 'x', sampleCount: 4, type: 'equalPower' }]);
  plan.crossfades[0].toClipId = 'missing';
  let result = checkCrossfadePlan(plan);
  assert.ok(itemCodes(result.items[0]).includes(CODES.UNKNOWN_CLIP));

  const plan2 = buildSyntheticPlan([{ id: 'y', sampleCount: 4, type: 'equalPower' }]);
  plan2.crossfades[0].toClipId = plan2.crossfades[0].fromClipId;
  result = checkCrossfadePlan(plan2);
  assert.ok(itemCodes(result.items[0]).includes(CODES.SAME_CLIP));
});

test('invalid region / duration are reported', () => {
  const plan = buildSyntheticPlan([{ id: 'r', sampleCount: 4, type: 'equalPower' }]);
  plan.crossfades[0].durationSec = 0;
  let result = checkCrossfadePlan(plan);
  assert.ok(itemCodes(result.items[0]).includes(CODES.INVALID_REGION));

  const plan2 = buildSyntheticPlan([{ id: 'tiny', sampleCount: 4, type: 'equalPower' }]);
  plan2.sampleRate = 1;
  plan2.crossfades[0].durationSec = 0.2; // rounds to 0 samples
  result = checkCrossfadePlan(plan2);
  assert.ok(itemCodes(result.items[0]).includes(CODES.INVALID_DURATION));
});

test('duplicate ids are reported', () => {
  const plan = buildSyntheticPlan([
    { id: 'dup', sampleCount: 4, type: 'equalPower' },
    { id: 'dup', sampleCount: 4, type: 'equalPower' },
  ]);
  const result = checkCrossfadePlan(plan);
  assert.equal(result.ok, false);
  assert.ok(itemCodes(result.items[1]).includes(CODES.DUPLICATE_CROSSFADE_ID));

  const plan2 = buildSyntheticPlan([{ id: 'c', sampleCount: 4, type: 'equalPower' }]);
  plan2.clips.push({ ...plan2.clips[0] });
  const result2 = checkCrossfadePlan(plan2);
  assert.ok(codesOf(result2).includes(CODES.DUPLICATE_CLIP_ID));
});

test('plan-level shape errors are reported', () => {
  let result = checkCrossfadePlan(null);
  assert.equal(result.ok, false);
  assert.deepEqual(codesOf(result), [CODES.INVALID_PLAN]);

  result = checkCrossfadePlan({ sampleRate: 0, clips: 'nope', crossfades: {} });
  assert.equal(result.ok, false);
  assert.ok(codesOf(result).includes(CODES.INVALID_SAMPLE_RATE));
  assert.ok(codesOf(result).includes(CODES.INVALID_CLIPS));
  assert.ok(codesOf(result).includes(CODES.INVALID_CROSSFADES));

  result = checkCrossfadePlan({ sampleRate: 1000, clips: [], crossfades: [] });
  assert.equal(result.ok, true);
  assert.equal(result.warningCount, 1);
  assert.deepEqual(codesOf(result), [CODES.NO_CROSSFADES]);
});

test('item-level findings carry itemId/itemIndex in flat findings list', () => {
  const plan = buildSyntheticPlan([{ id: 'flat', sampleCount: 5, type: 'linear' }]);
  const result = checkCrossfadePlan(plan);
  const flat = result.findings.find((f) => f.code === CODES.EQUAL_POWER_EXCEEDED);
  assert.equal(flat.itemId, 'flat');
  assert.equal(flat.itemIndex, 0);
  assert.equal(flat.severity, 'error');
});

// ---------- added edge / error coverage ----------

test('generateCurvePair: single sample uses midpoint and invalid numbers throw', () => {
  const eq = generateCurvePair('equalPower', 1);
  assert.ok(Math.abs(eq.fadeIn[0] - Math.SQRT1_2) < 1e-12);
  assert.ok(Math.abs(eq.fadeOut[0] - Math.SQRT1_2) < 1e-12);
  assert.deepEqual(generateCurvePair('linear', 1), { fadeIn: [0.5], fadeOut: [0.5] });
  assert.deepEqual(generateCurvePair('smoothstep', 1), { fadeIn: [0.5], fadeOut: [0.5] });
  assert.throws(() => generateCurvePair('equalPower', -1), RangeError);
  assert.throws(() => generateCurvePair('equalPower', Number.NaN), RangeError);
  assert.throws(() => generateCurvePair('equalPower', Infinity), RangeError);
});

test('generateCurvePair: smoothstep is symmetric and has exact 0/1 endpoints', () => {
  const { fadeIn, fadeOut } = generateCurvePair('smoothstep', 11);
  assert.equal(fadeIn[0], 0);
  assert.equal(fadeIn[10], 1);
  assert.equal(fadeOut[0], 1);
  assert.equal(fadeOut[10], 0);
  for (let i = 0; i < 11; i++) {
    assert.ok(Math.abs(fadeIn[i] + fadeOut[i] - 1) < 1e-12);
    assert.ok(Math.abs(fadeIn[i] - fadeOut[10 - i]) < 1e-12);
  }
});

test('non-object plan values yield only INVALID_PLAN with zero summary counts', () => {
  for (const bad of [undefined, null, [], 'plan', 42, true]) {
    const result = checkCrossfadePlan(bad);
    assert.equal(result.ok, false);
    assert.deepEqual(codesOf(result), [CODES.INVALID_PLAN]);
    assert.deepEqual(result.summary, {
      crossfadeCount: 0,
      clipCount: 0,
      okItems: 0,
      failedItems: 0,
    });
  }
});

test('invalid clip entries and clip bounds are reported individually', () => {
  const plan = {
    sampleRate: 1000,
    clips: [
      null,
      [],
      { id: '', startSec: 0, durationSec: 1 },
      { id: 'neg', startSec: -1, durationSec: 1 },
      { id: 'zero', startSec: 0, durationSec: 0 },
      { id: 'inf', startSec: 0, durationSec: Infinity },
    ],
    crossfades: [],
  };
  const result = checkCrossfadePlan(plan);
  assert.equal(result.ok, false);
  assert.equal(result.planFindings.filter((f) => f.code === CODES.INVALID_CLIP).length, 6);
  assert.ok(codesOf(result).includes(CODES.NO_CROSSFADES));
  assert.equal(result.summary.clipCount, 6);
});

test('non-object crossfade entries yield item-level INVALID_PLAN with fallback ids', () => {
  const plan = { sampleRate: 1000, clips: [], crossfades: [null, 7, []] };
  const result = checkCrossfadePlan(plan);
  assert.equal(result.ok, false);
  assert.equal(result.items.length, 3);
  result.items.forEach((item, index) => {
    assert.equal(item.id, `#${index}`);
    assert.deepEqual(itemCodes(item), [CODES.INVALID_PLAN]);
    assert.equal(item.region, null);
    assert.equal(item.ok, false);
  });
  assert.equal(result.errorCount, 3);
});

test('invalid crossfade id values yield INVALID_ID with fallback ids', () => {
  const plan = buildSyntheticPlan([{ id: 'ok', sampleCount: 4, type: 'equalPower' }]);
  const valid = plan.crossfades[0];
  plan.crossfades = [
    { ...valid, id: '' },
    { ...valid, id: 123 },
  ];
  const result = checkCrossfadePlan(plan);
  assert.equal(result.items[0].id, '#0');
  assert.equal(result.items[1].id, '#1');
  for (const item of result.items) {
    assert.ok(itemCodes(item).includes(CODES.INVALID_ID));
  }
});

test('non-string clip references yield UNKNOWN_CLIP without throwing', () => {
  const plan = buildSyntheticPlan([{ id: 'refs', sampleCount: 4, type: 'equalPower' }]);
  plan.crossfades[0].fromClipId = null;
  plan.crossfades[0].toClipId = undefined;
  const result = checkCrossfadePlan(plan);
  const f = result.items[0].findings.find((x) => x.code === CODES.UNKNOWN_CLIP);
  assert.ok(f);
  assert.equal(f.details.fromClipId, null);
  assert.equal(f.details.toClipId, undefined);
});

test('invalid region values yield INVALID_REGION and null item region', () => {
  for (const patch of [
    { startSec: Number.NaN },
    { startSec: -1 },
    { startSec: Infinity },
    { durationSec: 0 },
    { durationSec: Infinity },
  ]) {
    const plan = buildSyntheticPlan([{ id: 'reg', sampleCount: 4, type: 'equalPower' }]);
    Object.assign(plan.crossfades[0], patch);
    const result = checkCrossfadePlan(plan);
    assert.ok(itemCodes(result.items[0]).includes(CODES.INVALID_REGION));
    assert.equal(result.items[0].region, null);
  }
});

test('expected sample count overflow is reported as INVALID_DURATION', () => {
  const curves = generateCurvePair('equalPower', 4);
  const plan = {
    sampleRate: Number.MAX_VALUE,
    clips: [
      { id: 'A', startSec: 0, durationSec: 2 },
      { id: 'B', startSec: 0, durationSec: 2 },
    ],
    crossfades: [
      {
        id: 'ov',
        fromClipId: 'A',
        toClipId: 'B',
        startSec: 0,
        durationSec: 2,
        curveIn: curves.fadeIn,
        curveOut: curves.fadeOut,
      },
    ],
  };
  const result = checkCrossfadePlan(plan);
  const item = result.items[0];
  assert.deepEqual(itemCodes(item), [CODES.INVALID_DURATION]);
  assert.equal(item.metrics.expectedSampleCount, null);
});

test('equal-power thresholds use strict greater-than comparisons', () => {
  const plan = buildSyntheticPlan([{ id: 'lin', sampleCount: 5, type: 'linear' }]);
  let result = checkCrossfadePlan(plan, {
    equalPowerWarnTolerance: 0.5,
    equalPowerErrorTolerance: 0.5,
  });
  assert.equal(result.ok, true);
  assert.equal(result.warningCount, 0);

  result = checkCrossfadePlan(plan, {
    equalPowerWarnTolerance: 0.499999999,
    equalPowerErrorTolerance: 0.5,
  });
  assert.deepEqual(itemCodes(result.items[0]), [CODES.EQUAL_POWER_DRIFT]);

  result = checkCrossfadePlan(plan, {
    equalPowerWarnTolerance: 0.4,
    equalPowerErrorTolerance: 0.499999999,
  });
  assert.deepEqual(itemCodes(result.items[0]), [CODES.EQUAL_POWER_EXCEEDED]);
});

test('gain range tolerance boundary is respected', () => {
  let plan = buildSyntheticPlan([
    { id: 'tol', sampleCount: 8, type: 'equalPower', gainIn: 1 + 5e-10 },
  ]);
  let result = checkCrossfadePlan(plan);
  assert.equal(result.ok, true);
  assert.equal(result.errorCount, 0);

  plan = buildSyntheticPlan([
    { id: 'tol2', sampleCount: 8, type: 'equalPower', gainIn: 1 + 2e-9 },
  ]);
  result = checkCrossfadePlan(plan);
  assert.ok(itemCodes(result.items[0]).includes(CODES.GAIN_OUT_OF_RANGE));
});

test('zero gains are valid and reflected in metrics', () => {
  const plan = buildSyntheticPlan([
    { id: 'zero', sampleCount: 8, type: 'equalPower', gainIn: 0, gainOut: 0 },
  ]);
  const result = checkCrossfadePlan(plan);
  assert.equal(result.ok, true);
  const metrics = result.items[0].metrics;
  assert.equal(metrics.peakEffectiveGainIn, 0);
  assert.equal(metrics.minEffectiveGainIn, 0);
  assert.equal(metrics.peakEffectiveGainOut, 0);
  assert.equal(metrics.minEffectiveGainOut, 0);
});

test('endpoint tolerance boundary is respected', () => {
  const plan = buildSyntheticPlan([{ id: 'ep', sampleCount: 9, type: 'equalPower' }]);
  plan.crossfades[0].curveIn[0] = 0.02;
  plan.crossfades[0].curveOut[0] = Math.sqrt(1 - 0.02 ** 2);
  let result = checkCrossfadePlan(plan);
  assert.equal(result.ok, true);
  assert.equal(result.warningCount, 0);

  plan.crossfades[0].curveIn[0] = 0.0200001;
  plan.crossfades[0].curveOut[0] = Math.sqrt(1 - 0.0200001 ** 2);
  result = checkCrossfadePlan(plan);
  assert.equal(result.ok, true);
  assert.deepEqual(itemCodes(result.items[0]), [CODES.FADE_ENDPOINT_OFF]);
});

test('endpoint check uses each curve own endpoints when lengths differ', () => {
  const plan = buildSyntheticPlan([{ id: 'm', sampleCount: 5, type: 'equalPower' }]);
  plan.crossfades[0].curveOut = generateCurvePair('equalPower', 8).fadeOut;
  const result = checkCrossfadePlan(plan);
  const codes = itemCodes(result.items[0]);
  assert.ok(codes.includes(CODES.CURVE_LENGTH_MISMATCH));
  assert.ok(!codes.includes(CODES.FADE_ENDPOINT_OFF));
});

test('undefined option values fall back to defaults instead of disabling checks', () => {
  const linearPlan = buildSyntheticPlan([{ id: 'lin', sampleCount: 5, type: 'linear' }]);
  let result = checkCrossfadePlan(linearPlan, {
    equalPowerWarnTolerance: undefined,
    equalPowerErrorTolerance: undefined,
  });
  assert.ok(itemCodes(result.items[0]).includes(CODES.EQUAL_POWER_EXCEEDED));

  const hotPlan = buildSyntheticPlan([
    { id: 'hot', sampleCount: 8, type: 'equalPower', gainIn: 1.5 },
  ]);
  result = checkCrossfadePlan(hotPlan, { gainMax: undefined });
  assert.ok(itemCodes(result.items[0]).includes(CODES.GAIN_OUT_OF_RANGE));
});

test('non-object options are ignored and defaults still apply', () => {
  const plan = buildSyntheticPlan([{ id: 'lin', sampleCount: 5, type: 'linear' }]);
  for (const opts of [null, 'nope', 5, []]) {
    const result = checkCrossfadePlan(plan, opts);
    assert.ok(itemCodes(result.items[0]).includes(CODES.EQUAL_POWER_EXCEEDED));
  }
});

test('overlapping crossfade regions on disjoint clips do not conflict', () => {
  const curves = generateCurvePair('equalPower', 4);
  const mk = (id, fromClipId, toClipId) => ({
    id,
    fromClipId,
    toClipId,
    startSec: 0.006,
    durationSec: 0.004,
    curveIn: curves.fadeIn,
    curveOut: curves.fadeOut,
  });
  const plan = {
    sampleRate: 1000,
    clips: [
      { id: 'A', startSec: 0, durationSec: 0.01 },
      { id: 'B', startSec: 0.006, durationSec: 0.01 },
      { id: 'C', startSec: 0, durationSec: 0.01 },
      { id: 'D', startSec: 0.006, durationSec: 0.01 },
    ],
    crossfades: [mk('ab', 'A', 'B'), mk('cd', 'C', 'D')],
  };
  const result = checkCrossfadePlan(plan);
  assert.equal(result.ok, true);
  assert.equal(result.errorCount, 0);
});

test('three overlapping crossfades on a shared clip report all three pairs', () => {
  const curves = generateCurvePair('equalPower', 4);
  const mk = (id, toClipId) => ({
    id,
    fromClipId: 'S',
    toClipId,
    startSec: 0.006,
    durationSec: 0.004,
    curveIn: curves.fadeIn,
    curveOut: curves.fadeOut,
  });
  const plan = {
    sampleRate: 1000,
    clips: [
      { id: 'S', startSec: 0, durationSec: 0.02 },
      { id: 'X', startSec: 0.006, durationSec: 0.01 },
      { id: 'Y', startSec: 0.006, durationSec: 0.01 },
      { id: 'Z', startSec: 0.006, durationSec: 0.01 },
    ],
    crossfades: [mk('sx', 'X'), mk('sy', 'Y'), mk('sz', 'Z')],
  };
  const result = checkCrossfadePlan(plan);
  assert.equal(result.ok, false);
  assert.equal(result.errorCount, 6);
  for (const item of result.items) {
    assert.equal(
      item.findings.filter((f) => f.code === CODES.CROSSFADE_REGION_OVERLAP).length,
      2,
    );
  }
});

test('Infinity and sparse-array holes in curves yield CURVE_NON_FINITE', () => {
  const plan = buildSyntheticPlan([{ id: 'inf', sampleCount: 4, type: 'equalPower' }]);
  plan.crossfades[0].curveIn[1] = Infinity;
  let result = checkCrossfadePlan(plan);
  let f = result.items[0].findings.find((x) => x.code === CODES.CURVE_NON_FINITE);
  assert.ok(f);
  assert.equal(f.details.field, 'curveIn');
  assert.equal(f.details.index, 1);
  assert.equal(f.details.value, Infinity);

  const plan2 = buildSyntheticPlan([{ id: 'hole', sampleCount: 4, type: 'equalPower' }]);
  // eslint-disable-next-line no-sparse-arrays
  plan2.crossfades[0].curveOut = [1, , 0.5, 0];
  result = checkCrossfadePlan(plan2);
  f = result.items[0].findings.find((x) => x.code === CODES.CURVE_NON_FINITE);
  assert.ok(f);
  assert.equal(f.details.field, 'curveOut');
  assert.equal(f.details.index, 1);
});

test('error/warning plan is not mutated and result is deterministic', () => {
  const plan = buildSyntheticPlan([{ id: 'mix', sampleCount: 9, type: 'linear' }]);
  plan.crossfades[0].startSec = 0.004; // OUT_OF_CLIP + duration mismatch too
  deepFreeze(plan);
  const snapshot = JSON.stringify(plan);
  const result = checkCrossfadePlan(plan);
  assert.equal(JSON.stringify(plan), snapshot);
  assert.deepEqual(checkCrossfadePlan(plan), result);
  assert.equal(result.ok, false);
  assert.ok(result.errorCount > 0);
});
