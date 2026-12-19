import test from 'node:test';
import assert from 'node:assert/strict';

import {
  NEUTRAL_PARAMS,
  PARAM_NAMES,
  PARAM_RANGES,
  PRESETS,
  PRESET_NAMES,
  PRESET_LABELS,
  clamp,
  roundTo,
  validateIntensity,
  validatePresetName,
  validateOverrides,
  validateClip,
  resolveParams,
  interpolateParams,
  resolvePreset,
  formatNumber,
  buildFilters,
  buildFilterPlan,
  buildRenderPlan,
  default as defaultExport,
} from '../src/modules/color-preset-plan.mjs';

function codes(result) {
  return result.errors.map((e) => e.code);
}

function closeTo(actual, expected, epsilon = 1e-6) {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `expected ${actual} to be within ${epsilon} of ${expected}`,
  );
}

test('exports: 기본 export 와 named export 가 동일 API 를 노출한다', () => {
  for (const key of [
    'NEUTRAL_PARAMS',
    'PARAM_NAMES',
    'PARAM_RANGES',
    'PRESETS',
    'PRESET_NAMES',
    'PRESET_LABELS',
    'validateClip',
    'validatePresetName',
    'validateOverrides',
    'interpolateParams',
    'resolvePreset',
    'buildFilters',
    'buildFilterPlan',
    'buildRenderPlan',
  ]) {
    assert.ok(Object.hasOwn(defaultExport, key), `missing default export key: ${key}`);
  }
});

test('PRESETS: 모든 프리셋은 알려진 파라미터만 갖고 범위 안에 있다', () => {
  assert.deepEqual(PRESET_NAMES, [
    'neutral',
    'warm',
    'cool',
    'cinematic',
    'film',
    'vivid',
    'pastel',
    'mono',
  ]);
  for (const name of PRESET_NAMES) {
    const preset = PRESETS[name];
    assert.deepEqual(Object.keys(preset).sort(), [...PARAM_NAMES].sort());
    for (const key of PARAM_NAMES) {
      const value = preset[key];
      const range = PARAM_RANGES[key];
      assert.equal(typeof value, 'number', `${name}.${key} must be number`);
      assert.ok(Number.isFinite(value), `${name}.${key} must be finite`);
      assert.ok(value >= range.min && value <= range.max, `${name}.${key} out of range`);
    }
  }
  assert.deepEqual(PRESETS.neutral, NEUTRAL_PARAMS);
});

test('PRESET_LABELS: 모든 프리셋에 비어 있지 않은 한국어 라벨이 있다', () => {
  assert.deepEqual(Object.keys(PRESET_LABELS), [...PRESET_NAMES]);
  for (const name of PRESET_NAMES) {
    assert.equal(typeof PRESET_LABELS[name], 'string');
    assert.ok(PRESET_LABELS[name].trim().length > 0);
  }
});

test('PRESETS/PARAM_RANGES: 동결되어 외부에서 변형할 수 없다', () => {
  assert.equal(Object.isFrozen(PRESETS), true);
  assert.equal(Object.isFrozen(PRESETS.warm), true);
  assert.equal(Object.isFrozen(NEUTRAL_PARAMS), true);
  assert.equal(Object.isFrozen(PARAM_NAMES), true);
  assert.equal(Object.isFrozen(PARAM_RANGES), true);
  assert.equal(Object.isFrozen(PARAM_RANGES.gamma), true);
  assert.equal(Object.isFrozen(PRESET_LABELS), true);
});

test('clamp: 양 끝 포함 경계값을 유지한다', () => {
  assert.equal(clamp(-2, -1, 1), -1);
  assert.equal(clamp(2, -1, 1), 1);
  assert.equal(clamp(-1, -1, 1), -1);
  assert.equal(clamp(1, -1, 1), 1);
  assert.equal(clamp(0, -1, 1), 0);
});

test('roundTo: -0 을 0 으로 정규화하고 자릿수를 반올림한다', () => {
  assert.equal(Object.is(roundTo(-0, 6), 0), true);
  assert.equal(Object.is(roundTo(-0.0000001, 6), 0), true);
  assert.equal(roundTo(1.2345678, 4), 1.2346);
  assert.equal(roundTo(0.5, 0), 1);
  assert.equal(roundTo(-1.2345678, 4), -1.2346);
});

test('formatNumber: -0/지수 표기 없이 안정적으로 포맷한다', () => {
  assert.equal(formatNumber(-0), '0');
  assert.equal(formatNumber(0), '0');
  assert.equal(formatNumber(1.00004), '1');
  assert.equal(formatNumber(0.123456), '0.1235');
  assert.equal(formatNumber(-0.5), '-0.5');
  assert.equal(formatNumber(1e-7), '0');
  assert.ok(!formatNumber(0.0001).includes('e'));
});

test('validateIntensity: 0 과 1 경계값을 포함한다', () => {
  assert.equal(validateIntensity(0).ok, true);
  assert.equal(validateIntensity(1).ok, true);
  assert.equal(validateIntensity(0.5).ok, true);
  assert.equal(validateIntensity(-0).ok, true);
});

test('validateIntensity: 범위 밖과 비숫자 입력을 거부한다', () => {
  for (const value of [-0.0001, 1.0001, -1, 2]) {
    const result = validateIntensity(value);
    assert.equal(result.ok, false);
    assert.deepEqual(codes(result), ['INTENSITY_OUT_OF_RANGE']);
  }
  for (const value of [NaN, Infinity, -Infinity, '0.5', null, undefined, {}]) {
    const result = validateIntensity(value);
    assert.equal(result.ok, false);
    assert.deepEqual(codes(result), ['INVALID_INTENSITY']);
  }
  const named = validateIntensity(-1, 'grade.intensity');
  assert.equal(named.errors[0].field, 'grade.intensity');
});

test('validatePresetName: 알려진 프리셋만 통과하고 프로토타입 키를 거부한다', () => {
  for (const name of PRESET_NAMES) {
    assert.equal(validatePresetName(name).ok, true);
  }
  for (const value of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'WARM', '', null, 1]) {
    const result = validatePresetName(value);
    assert.equal(result.ok, false, `should reject ${String(value)}`);
    assert.deepEqual(codes(result), ['UNKNOWN_PRESET']);
  }
  const named = validatePresetName('nope', 'grade.preset');
  assert.equal(named.errors[0].field, 'grade.preset');
});

test('validateOverrides: undefined 와 경계값(양 끝 포함)을 통과시킨다', () => {
  assert.equal(validateOverrides(undefined).ok, true);
  assert.equal(validateOverrides({}).ok, true);
  assert.equal(
    validateOverrides({
      temperature: -1,
      tint: 1,
      exposure: -1,
      contrast: 1,
      saturation: -1,
      highlights: 1,
      shadows: -1,
      gamma: 0.5,
      vibrance: 1,
    }).ok,
    true,
  );
  assert.equal(validateOverrides({ gamma: 2 }).ok, true);
  assert.equal(validateOverrides(Object.create(null)).ok, true);
});

test('validateOverrides: 비객체·배열·null 을 거부한다', () => {
  for (const value of [null, [], 1, 'x', true, () => {}]) {
    const result = validateOverrides(value);
    assert.equal(result.ok, false);
    assert.deepEqual(codes(result), ['INVALID_OVERRIDES']);
  }
  const named = validateOverrides(null, 'grade.overrides');
  assert.equal(named.errors[0].field, 'grade.overrides');
});

test('validateOverrides: 범위 밖과 비숫자, 알 수 없는 키를 거부한다', () => {
  const outOfRange = validateOverrides({
    temperature: -1.0001,
    contrast: 1.0001,
    gamma: 0.4999,
  });
  assert.equal(outOfRange.ok, false);
  assert.deepEqual(codes(outOfRange), [
    'PARAM_OUT_OF_RANGE',
    'PARAM_OUT_OF_RANGE',
    'PARAM_OUT_OF_RANGE',
  ]);
  assert.equal(validateOverrides({ gamma: 2.0001 }).errors[0].field, 'overrides.gamma');

  for (const value of [NaN, Infinity, '0.5', null, undefined, {}]) {
    const result = validateOverrides({ exposure: value });
    assert.equal(result.ok, false);
    assert.deepEqual(codes(result), ['INVALID_PARAM']);
  }

  const unknown = validateOverrides({ bogus: 1, constructor: 2 });
  assert.deepEqual(codes(unknown), ['UNKNOWN_PARAM', 'UNKNOWN_PARAM']);
  assert.equal(unknown.errors[0].field, 'overrides.bogus');
});

test('validateClip: 정상 입력(오버라이드 없음/있음)을 통과시킨다', () => {
  assert.equal(validateClip({ clipId: 'c1', preset: 'warm', intensity: 0 }).ok, true);
  assert.equal(validateClip({ clipId: 'c1', preset: 'warm', intensity: 1 }).ok, true);
  assert.equal(
    validateClip({ clipId: 'c2', preset: 'mono', intensity: 0.5, overrides: { exposure: 0.2 } }).ok,
    true,
  );
  assert.equal(validateClip({ clipId: 'c3', preset: 'neutral', intensity: 0.5 }).ok, true);
});

test('validateClip: 비객체 입력을 거부한다', () => {
  for (const value of [null, undefined, [], 'clip', 1, true]) {
    const result = validateClip(value);
    assert.equal(result.ok, false);
    assert.deepEqual(codes(result), ['INVALID_CLIP']);
  }
});

test('validateClip: clipId 누락/공백/비문자열/길이 초과를 거부한다', () => {
  for (const clipId of [undefined, '', '   ', 1, null]) {
    const result = validateClip({ clipId, preset: 'warm', intensity: 0.5 });
    assert.equal(result.ok, false);
    assert.deepEqual(codes(result), ['INVALID_CLIP_ID']);
  }
  const long = validateClip({ clipId: 'a'.repeat(201), preset: 'warm', intensity: 0.5 });
  assert.deepEqual(codes(long), ['CLIP_ID_TOO_LONG']);
  const exact = validateClip({ clipId: 'a'.repeat(200), preset: 'warm', intensity: 0.5 });
  assert.equal(exact.ok, true);
});

test('validateClip: 프리셋·강도·오버라이드 오류를 모두 모아 반환한다', () => {
  const result = validateClip({
    clipId: '',
    preset: 'nope',
    intensity: 2,
    overrides: { gamma: 9, bogus: 1 },
  });
  assert.equal(result.ok, false);
  assert.deepEqual(codes(result), [
    'INVALID_CLIP_ID',
    'UNKNOWN_PRESET',
    'INTENSITY_OUT_OF_RANGE',
    'PARAM_OUT_OF_RANGE',
    'UNKNOWN_PARAM',
  ]);
});

test('resolveParams: 프리셋 값을 복사하고 오버라이드를 덮어쓴다', () => {
  const base = resolveParams('warm');
  assert.deepEqual(base, PRESETS.warm);
  assert.notEqual(base, PRESETS.warm);
  const merged = resolveParams('warm', { contrast: 0.5, gamma: 1.5 });
  assert.equal(merged.contrast, 0.5);
  assert.equal(merged.gamma, 1.5);
  assert.equal(merged.temperature, PRESETS.warm.temperature);
  assert.equal(PRESETS.warm.contrast, 0.08);
});

test('resolveParams: 알 수 없는 프리셋/오버라이드에 null 을 반환한다', () => {
  assert.equal(resolveParams('nope'), null);
  assert.equal(resolveParams('constructor'), null);
  assert.equal(resolveParams('warm', null), null);
  assert.equal(resolveParams('warm', []), null);
  const ignored = resolveParams('warm', { bogus: 1 });
  assert.deepEqual(ignored, PRESETS.warm);
});

test('interpolateParams: intensity 0 은 중립, 1 은 대상과 동일하다', () => {
  assert.deepEqual(interpolateParams(PRESETS.warm, 0), NEUTRAL_PARAMS);
  assert.deepEqual(interpolateParams(PRESETS.warm, 1), PRESETS.warm);
  assert.deepEqual(interpolateParams(PRESETS.mono, 0), NEUTRAL_PARAMS);
  assert.deepEqual(interpolateParams(PRESETS.mono, 1), PRESETS.mono);
});

test('interpolateParams: 0.5 는 중립과 대상의 정확한 중점이다', () => {
  const mid = interpolateParams(PRESETS.warm, 0.5);
  assert.equal(mid.temperature, 0.125);
  assert.equal(mid.tint, 0.025);
  assert.equal(mid.exposure, 0.025);
  assert.equal(mid.contrast, 0.04);
  assert.equal(mid.saturation, 0.05);
  assert.equal(mid.highlights, 0.01);
  assert.equal(mid.shadows, 0.025);
  assert.equal(mid.gamma, 1.01);
  assert.equal(mid.vibrance, 0.06);
});

test('interpolateParams: 임의 강도에서 선형 보간하고 -0 을 정규화한다', () => {
  const params = { ...NEUTRAL_PARAMS, contrast: 0.8, gamma: 1.4, temperature: -0.4 };
  const quarter = interpolateParams(params, 0.25);
  closeTo(quarter.contrast, 0.2);
  closeTo(quarter.gamma, 1.1);
  closeTo(quarter.temperature, -0.1);
  const zero = interpolateParams({ ...NEUTRAL_PARAMS, temperature: -0.0000001 }, 0.5);
  assert.equal(Object.is(zero.temperature, 0), true);
});

test('interpolateParams: 잘못된 강도는 RangeError, 잘못된 파라미터는 TypeError', () => {
  for (const value of [-0.0001, 1.0001, NaN, Infinity, '0.5', null, undefined]) {
    assert.throws(() => interpolateParams(PRESETS.warm, value), RangeError);
  }
  for (const value of [null, [], 'x', 1]) {
    assert.throws(() => interpolateParams(value, 0.5), TypeError);
  }
  assert.throws(() => interpolateParams({ ...NEUTRAL_PARAMS, gamma: NaN }, 0.5), TypeError);
  assert.throws(() => interpolateParams({ ...NEUTRAL_PARAMS, contrast: Infinity }, 0.5), TypeError);
});

test('resolvePreset: 검증 실패 시 오류를, 성공 시 보간 파라미터를 반환한다', () => {
  const bad = resolvePreset({ clipId: 'c1', preset: 'nope', intensity: 0.5 });
  assert.equal(bad.ok, false);
  assert.deepEqual(codes(bad), ['UNKNOWN_PRESET']);

  const good = resolvePreset({ clipId: 'c1', preset: 'warm', intensity: 0 });
  assert.equal(good.ok, true);
  assert.deepEqual(good.params, NEUTRAL_PARAMS);

  const full = resolvePreset({ clipId: 'c1', preset: 'warm', intensity: 1, overrides: { contrast: 0.2 } });
  assert.equal(full.ok, true);
  assert.equal(full.params.contrast, 0.2);
  assert.equal(full.params.temperature, PRESETS.warm.temperature);
});

test('buildFilters: 중립 파라미터는 빈 배열을 반환한다', () => {
  assert.deepEqual(buildFilters(NEUTRAL_PARAMS), []);
  assert.deepEqual(
    buildFilters({ ...NEUTRAL_PARAMS }),
    [],
  );
});

test('buildFilters: eq 세그먼트를 결정적 형식으로 만든다', () => {
  const filters = buildFilters({
    ...NEUTRAL_PARAMS,
    contrast: 0.5,
    exposure: 0.1,
    saturation: -0.5,
    gamma: 1.2,
  });
  assert.deepEqual(filters, [
    'eq=contrast=1.5:brightness=0.1:saturation=0.5:gamma=1.2',
  ]);
});

test('buildFilters: colorbalance 세그먼트는 0 이 아닌 항목만 순서대로 포함한다', () => {
  const filters = buildFilters({
    ...NEUTRAL_PARAMS,
    temperature: 0.5,
    shadows: 0.2,
  });
  assert.deepEqual(filters, [
    'colorbalance=rs=0.1:bs=-0.1:rm=0.2:bm=-0.2',
  ]);
});

test('buildFilters: vibrance 세그먼트와 전체 순서(eq->colorbalance->vibrance)를 지킨다', () => {
  const filters = buildFilters({
    ...NEUTRAL_PARAMS,
    contrast: 0.2,
    temperature: 0.25,
    vibrance: -0.5,
  });
  assert.deepEqual(filters, [
    'eq=contrast=1.2:brightness=0:saturation=1:gamma=1',
    'colorbalance=rm=0.1:bm=-0.1',
    'vibrance=intensity=-0.5',
  ]);
});

test('buildFilters: 웜 프리셋 intensity 1 의 전체 필터 체인을 만든다', () => {
  const plan = buildFilterPlan({ clipId: 'c1', preset: 'warm', intensity: 1 });
  assert.equal(plan.ok, true);
  assert.equal(plan.isNeutral, false);
  assert.deepEqual(plan.filters, [
    'eq=contrast=1.08:brightness=0.05:saturation=1.1:gamma=1.02',
    'colorbalance=rs=0.025:bs=-0.025:rm=0.1:gm=0.02:bm=-0.1:rh=0.01:bh=-0.01',
    'vibrance=intensity=0.12',
  ]);
  assert.equal(
    plan.filterChain,
    [
      'eq=contrast=1.08:brightness=0.05:saturation=1.1:gamma=1.02',
      'colorbalance=rs=0.025:bs=-0.025:rm=0.1:gm=0.02:bm=-0.1:rh=0.01:bh=-0.01',
      'vibrance=intensity=0.12',
    ].join(','),
  );
});

test('buildFilters: 강도 0 클립은 필터가 비어 중립 처리된다', () => {
  const plan = buildFilterPlan({ clipId: 'c1', preset: 'cinematic', intensity: 0 });
  assert.equal(plan.ok, true);
  assert.equal(plan.isNeutral, true);
  assert.deepEqual(plan.filters, []);
  assert.equal(plan.filterChain, '');
  assert.deepEqual(plan.params, NEUTRAL_PARAMS);
});

test('buildFilters: 모노 프리셋은 saturation 0, vibrance -1 로 매핑된다', () => {
  const plan = buildFilterPlan({ clipId: 'm', preset: 'mono', intensity: 1 });
  assert.equal(plan.ok, true);
  assert.equal(plan.isNeutral, false);
  assert.ok(plan.filterChain.includes('saturation=0'));
  assert.ok(plan.filterChain.includes('vibrance=intensity=-1'));
  assert.ok(plan.filterChain.startsWith('eq='));
});

test('buildFilters: 파라미터 경계값(-1/1, gamma 0.5/2)도 안정적으로 포맷된다', () => {
  const low = buildFilters({
    ...NEUTRAL_PARAMS,
    contrast: -1,
    saturation: -1,
    gamma: 0.5,
    temperature: -1,
    tint: 1,
    highlights: -1,
    shadows: 1,
    vibrance: 1,
  });
  assert.equal(low[0], 'eq=contrast=0:brightness=0:saturation=0:gamma=0.5');
  assert.equal(
    low[1],
    'colorbalance=rs=0.5:bs=-0.5:rm=-0.4:gm=0.4:bm=0.4:rh=-0.5:bh=0.5',
  );
  assert.equal(low[2], 'vibrance=intensity=1');

  const high = buildFilters({ ...NEUTRAL_PARAMS, contrast: 1, saturation: 1, gamma: 2 });
  assert.deepEqual(high, ['eq=contrast=2:brightness=0:saturation=2:gamma=2']);
});

test('buildFilters: 비객체 파라미터는 TypeError 를 던진다', () => {
  for (const value of [null, undefined, [], 'x', 1]) {
    assert.throws(() => buildFilters(value), TypeError);
  }
});

test('buildFilterPlan: 잘못된 클립은 ok:false 와 오류를 반환한다', () => {
  const plan = buildFilterPlan({ clipId: 'c1', preset: 'warm', intensity: 1.5 });
  assert.equal(plan.ok, false);
  assert.deepEqual(codes(plan), ['INTENSITY_OUT_OF_RANGE']);
  assert.equal(Object.hasOwn(plan, 'filterChain'), false);
});

test('buildFilterPlan: clipId/preset/intensity 메타를 유지하고 입력을 변형하지 않는다', () => {
  const clip = Object.freeze({
    clipId: 'c9',
    preset: 'film',
    intensity: 0.5,
    overrides: Object.freeze({ contrast: 0.3 }),
  });
  const plan = buildFilterPlan(clip);
  assert.equal(plan.ok, true);
  assert.equal(plan.clipId, 'c9');
  assert.equal(plan.preset, 'film');
  assert.equal(plan.intensity, 0.5);
  assert.equal(plan.params.contrast, 0.15);
  assert.equal(clip.overrides.contrast, 0.3);
});

test('buildRenderPlan: 혼합 클립 계획과 요약 집계를 반환한다', () => {
  const clips = [
    { clipId: 'a', preset: 'warm', intensity: 1 },
    { clipId: 'b', preset: 'warm', intensity: 0 },
    { clipId: 'c', preset: 'nope', intensity: 0.5 },
    { clipId: 'd', preset: 'cool', intensity: 0.5 },
  ];
  const plan = buildRenderPlan(clips);
  assert.equal(plan.ok, false);
  assert.deepEqual(plan.summary, { total: 4, valid: 3, invalid: 1, neutral: 1, graded: 2 });
  assert.equal(plan.clips[0].ok, true);
  assert.equal(plan.clips[0].isNeutral, false);
  assert.equal(plan.clips[1].isNeutral, true);
  assert.equal(plan.clips[2].ok, false);
  assert.equal(plan.clips[2].index, 2);
  assert.equal(plan.clips[2].clipId, 'c');
  assert.equal(plan.clips[3].ok, true);
  assert.deepEqual(codes({ errors: plan.errors }), ['UNKNOWN_PRESET']);
  assert.equal(plan.errors[0].index, 2);
});

test('buildRenderPlan: 중복 clipId 는 뒤쪽 항목을 무효 처리한다', () => {
  const plan = buildRenderPlan([
    { clipId: 'dup', preset: 'warm', intensity: 1 },
    { clipId: 'dup', preset: 'cool', intensity: 1 },
    { clipId: 'dup', preset: 'vivid', intensity: 1 },
  ]);
  assert.equal(plan.ok, false);
  assert.equal(plan.summary.valid, 1);
  assert.equal(plan.summary.invalid, 2);
  assert.equal(plan.clips[0].ok, true);
  assert.equal(plan.clips[1].ok, false);
  assert.equal(plan.clips[1].errors[0].code, 'DUPLICATE_CLIP_ID');
  assert.equal(plan.clips[2].errors[0].code, 'DUPLICATE_CLIP_ID');
  assert.match(plan.clips[2].errors[0].message, /첫 위치 0/);
});

test('buildRenderPlan: 희소 배열과 null/원시값 클립을 예외 없이 집계한다', () => {
  const sparse = new Array(4);
  sparse[0] = { clipId: 'a', preset: 'warm', intensity: 1 };
  sparse[2] = null;
  sparse[3] = 'bad';
  const plan = buildRenderPlan(sparse);
  assert.equal(plan.ok, false);
  assert.deepEqual(plan.summary, { total: 4, valid: 1, invalid: 3, neutral: 0, graded: 1 });
  assert.equal(plan.clips[1].errors[0].code, 'MISSING_CLIP');
  assert.equal(plan.clips[2].errors[0].code, 'INVALID_CLIP');
  assert.equal(plan.clips[3].errors[0].code, 'INVALID_CLIP');
  assert.equal(plan.errors.length, 3);
});

test('buildRenderPlan: 빈 배열과 비배열 입력을 구분한다', () => {
  const empty = buildRenderPlan([]);
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.summary, { total: 0, valid: 0, invalid: 0, neutral: 0, graded: 0 });
  assert.deepEqual(empty.errors, []);
  assert.deepEqual(empty.clips, []);

  for (const value of [null, undefined, 'clips', 1, {}]) {
    const result = buildRenderPlan(value);
    assert.equal(result.ok, false);
    assert.deepEqual(codes(result), ['INVALID_CLIPS']);
    assert.deepEqual(result.clips, []);
    assert.deepEqual(result.summary, { total: 0, valid: 0, invalid: 0, neutral: 0, graded: 0 });
  }
});

test('buildRenderPlan: 모든 클립이 유효하면 ok:true 이고 입력 순서를 유지한다', () => {
  const clips = [
    { clipId: 'first', preset: 'neutral', intensity: 1 },
    { clipId: 'second', preset: 'pastel', intensity: 0.5 },
    { clipId: 'third', preset: 'mono', intensity: 0 },
  ];
  const plan = buildRenderPlan(clips);
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(
    plan.clips.map((c) => c.clipId),
    ['first', 'second', 'third'],
  );
  assert.equal(plan.clips[0].isNeutral, true);
  assert.equal(plan.clips[1].isNeutral, false);
  assert.equal(plan.clips[2].isNeutral, true);
  assert.equal(plan.summary.neutral, 2);
  assert.equal(plan.summary.graded, 1);
});

test('통합 시나리오: 프리셋 선택 -> 오버라이드 -> 강도 -> ffmpeg 체인', () => {
  const clip = {
    clipId: 'scene-01',
    preset: 'pastel',
    intensity: 0.5,
    overrides: { exposure: 0.2, vibrance: 0 },
  };
  const resolved = resolvePreset(clip);
  assert.equal(resolved.ok, true);
  closeTo(resolved.params.exposure, 0.2 / 2);
  closeTo(resolved.params.contrast, -0.06);
  closeTo(resolved.params.vibrance, 0);
  const plan = buildFilterPlan(clip);
  assert.equal(plan.ok, true);
  assert.equal(plan.isNeutral, false);
  assert.equal(plan.filterChain, plan.filters.join(','));
  assert.ok(plan.filters.length >= 1);
});
