import test from 'node:test';
import assert from 'node:assert/strict';

import {
  NEUTRAL_PARAMS,
  PARAM_NAMES,
  PARAM_RANGES,
  PRESETS,
  PRESET_NAMES,
  clamp,
  roundTo,
  validateIntensity,
  validateClip,
  resolveParams,
  interpolateParams,
  resolveGrade,
  formatNumber,
  buildFilters,
  buildClipPlan,
  buildRenderPlan,
  default as defaultExport,
} from '../src/modules/color-grade-plan.mjs';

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
    'validateClip',
    'interpolateParams',
    'buildFilters',
    'buildRenderPlan',
  ]) {
    assert.ok(Object.hasOwn(defaultExport, key), `missing default export key: ${key}`);
  }
});

test('PRESETS: 모든 프리셋은 알려진 파라미터만 갖고 범위 안에 있다', () => {
  assert.deepEqual(PRESET_NAMES, ['neutral', 'warm', 'cool', 'cinematic', 'vivid', 'mono']);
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

test('validateClip: 정상 입력(오버라이드 없음/있음)을 통과시킨다', () => {
  assert.equal(validateClip({ clipId: 'c1', preset: 'warm', intensity: 0 }).ok, true);
  assert.equal(validateClip({ clipId: 'c1', preset: 'warm', intensity: 1 }).ok, true);
  assert.equal(
    validateClip({ clipId: 'c2', preset: 'mono', intensity: 0.5, overrides: { exposure: 0.2 } }).ok,
    true,
  );
});

test('validateClip: clipId 누락/공백/비문자열/과다 길이를 거부한다', () => {
  const base = { preset: 'warm', intensity: 0.5 };
  assert.deepEqual(codes(validateClip({ ...base })), ['INVALID_CLIP_ID']);
  assert.deepEqual(codes(validateClip({ ...base, clipId: '' })), ['INVALID_CLIP_ID']);
  assert.deepEqual(codes(validateClip({ ...base, clipId: '   ' })), ['INVALID_CLIP_ID']);
  assert.deepEqual(codes(validateClip({ ...base, clipId: 123 })), ['INVALID_CLIP_ID']);
  assert.deepEqual(codes(validateClip({ ...base, clipId: null })), ['INVALID_CLIP_ID']);
  assert.deepEqual(codes(validateClip({ ...base, clipId: 'x'.repeat(200) })), []);
  assert.deepEqual(codes(validateClip({ ...base, clipId: 'x'.repeat(201) })), ['CLIP_ID_TOO_LONG']);
});

test('validateClip: 알 수 없는 프리셋과 프로토타입 키 프리셋을 거부한다', () => {
  for (const preset of ['unknown', '', 'WARM', 'constructor', 'toString', '__proto__', 123, null]) {
    const result = validateClip({ clipId: 'c1', preset, intensity: 0.5 });
    assert.equal(result.ok, false, `preset ${String(preset)} should fail`);
    assert.ok(codes(result).includes('UNKNOWN_PRESET'));
  }
});

test('validateClip: clip 이 객체가 아니면 INVALID_CLIP 하나만 반환한다', () => {
  for (const clip of [null, undefined, 'clip', 42, [], true]) {
    const result = validateClip(clip);
    assert.equal(result.ok, false);
    assert.deepEqual(codes(result), ['INVALID_CLIP']);
  }
});

test('validateClip: overrides 는 일반 객체만 허용한다', () => {
  for (const overrides of [null, [], 'x', 1, new Map()]) {
    const result = validateClip({ clipId: 'c1', preset: 'warm', intensity: 0.5, overrides });
    assert.equal(result.ok, false);
    assert.ok(codes(result).includes('INVALID_OVERRIDES'));
  }
  const nullProto = Object.assign(Object.create(null), { exposure: 0.1 });
  assert.equal(
    validateClip({ clipId: 'c1', preset: 'warm', intensity: 0.5, overrides: nullProto }).ok,
    true,
  );
});

test('validateClip: 알 수 없는/프로토타입 overrides 키를 거부한다', () => {
  for (const key of ['unknown', 'constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    const overrides = { [key]: 0.1 };
    const result = validateClip({ clipId: 'c1', preset: 'warm', intensity: 0.5, overrides });
    assert.equal(result.ok, false, `key ${key} should fail`);
    assert.ok(codes(result).includes('UNKNOWN_PARAM'));
  }
});

test('validateClip: overrides 값 범위 경계 포함/초과를 판정한다', () => {
  for (const key of PARAM_NAMES) {
    const range = PARAM_RANGES[key];
    assert.equal(
      validateClip({
        clipId: 'c1',
        preset: 'neutral',
        intensity: 0.5,
        overrides: { [key]: range.min },
      }).ok,
      true,
      `${key} min should pass`,
    );
    assert.equal(
      validateClip({
        clipId: 'c1',
        preset: 'neutral',
        intensity: 0.5,
        overrides: { [key]: range.max },
      }).ok,
      true,
      `${key} max should pass`,
    );
    const low = validateClip({
      clipId: 'c1',
      preset: 'neutral',
      intensity: 0.5,
      overrides: { [key]: range.min - 0.001 },
    });
    assert.deepEqual(codes(low), ['PARAM_OUT_OF_RANGE'], `${key} below min should fail`);
    const high = validateClip({
      clipId: 'c1',
      preset: 'neutral',
      intensity: 0.5,
      overrides: { [key]: range.max + 0.001 },
    });
    assert.deepEqual(codes(high), ['PARAM_OUT_OF_RANGE'], `${key} above max should fail`);
  }
});

test('validateClip: overrides 비숫자 값(NaN/Infinity/문자열/null)을 거부한다', () => {
  for (const value of [NaN, Infinity, -Infinity, '0.5', null, undefined, {}]) {
    const result = validateClip({
      clipId: 'c1',
      preset: 'neutral',
      intensity: 0.5,
      overrides: { exposure: value },
    });
    assert.equal(result.ok, false);
    assert.deepEqual(codes(result), ['INVALID_PARAM']);
  }
});

test('validateClip: 여러 오류를 모두 수집한다', () => {
  const result = validateClip({
    clipId: '',
    preset: 'nope',
    intensity: 2,
    overrides: { exposure: 5, bogus: 1 },
  });
  assert.equal(result.ok, false);
  assert.deepEqual(codes(result).sort(), [
    'INTENSITY_OUT_OF_RANGE',
    'INVALID_CLIP_ID',
    'PARAM_OUT_OF_RANGE',
    'UNKNOWN_PARAM',
    'UNKNOWN_PRESET',
  ]);
});

test('resolveParams: 프리셋과 오버라이드를 병합하고 원본을 변형하지 않는다', () => {
  const overrides = { exposure: 0.3, gamma: 1.4 };
  const params = resolveParams('warm', overrides);
  assert.equal(params.exposure, 0.3);
  assert.equal(params.gamma, 1.4);
  assert.equal(params.temperature, PRESETS.warm.temperature);
  assert.deepEqual(overrides, { exposure: 0.3, gamma: 1.4 });
  assert.notEqual(params, PRESETS.warm);
});

test('resolveParams: 알 수 없는 프리셋/overrides 는 null 을 반환한다', () => {
  assert.equal(resolveParams('missing'), null);
  assert.equal(resolveParams('constructor'), null);
  assert.equal(resolveParams('warm', []), null);
  assert.equal(resolveParams('warm', null), null);
});

test('resolveParams: 알 수 없는 overrides 키는 무시한다', () => {
  const params = resolveParams('warm', { bogus: 99, exposure: 0.2 });
  assert.equal(params.exposure, 0.2);
  assert.equal(Object.hasOwn(params, 'bogus'), false);
});

test('interpolateParams: 강도 0 은 정확히 중립값이다', () => {
  for (const presetName of PRESET_NAMES) {
    const out = interpolateParams(PRESETS[presetName], 0);
    assert.deepEqual(out, NEUTRAL_PARAMS);
    for (const key of PARAM_NAMES) {
      assert.equal(Object.is(out[key], -0), false, `${presetName}.${key} must not be -0`);
    }
  }
});

test('interpolateParams: 강도 1 은 대상 파라미터와 정확히 같다', () => {
  for (const presetName of PRESET_NAMES) {
    const preset = PRESETS[presetName];
    const out = interpolateParams(preset, 1);
    assert.deepEqual(out, preset);
  }
});

test('interpolateParams: 강도 0.5 는 중립과 대상의 중간값이다', () => {
  const target = {
    ...NEUTRAL_PARAMS,
    temperature: 0.4,
    exposure: -0.2,
    contrast: 0.3,
    saturation: 0.5,
    gamma: 1.5,
    vibrance: -0.4,
  };
  const out = interpolateParams(target, 0.5);
  closeTo(out.temperature, 0.2);
  closeTo(out.exposure, -0.1);
  closeTo(out.contrast, 0.15);
  closeTo(out.saturation, 0.25);
  closeTo(out.gamma, 1.25);
  closeTo(out.vibrance, -0.2);
});

test('interpolateParams: 보간은 강도에 대해 선형/단조적이다', () => {
  const target = PRESETS.cinematic;
  let previous = null;
  for (const intensity of [0, 0.25, 0.5, 0.75, 1]) {
    const out = interpolateParams(target, intensity);
    if (previous !== null) {
      closeTo(out.exposure - previous.exposure, (target.exposure - NEUTRAL_PARAMS.exposure) * 0.25);
      closeTo(out.contrast - previous.contrast, target.contrast * 0.25);
      closeTo(out.gamma - previous.gamma, (target.gamma - 1) * 0.25);
    }
    previous = out;
  }
});

test('interpolateParams: 범위 밖/비숫자 강도는 RangeError 를 던진다', () => {
  for (const intensity of [-0.01, 1.01, NaN, Infinity, '0.5', null, undefined]) {
    assert.throws(() => interpolateParams(NEUTRAL_PARAMS, intensity), RangeError);
  }
});

test('resolveGrade: 유효 입력은 보간 파라미터를, 무효 입력은 오류를 반환한다', () => {
  const ok = resolveGrade({
    clipId: 'c1',
    preset: 'neutral',
    intensity: 0.5,
    overrides: { exposure: 0.5, gamma: 2 },
  });
  assert.equal(ok.ok, true);
  closeTo(ok.params.exposure, 0.25);
  closeTo(ok.params.gamma, 1.5);

  const bad = resolveGrade({ clipId: '', preset: 'neutral', intensity: 0.5 });
  assert.equal(bad.ok, false);
  assert.deepEqual(codes(bad), ['INVALID_CLIP_ID']);
});

test('buildFilters: 강도 0/중립 프리셋은 필터가 없다', () => {
  assert.deepEqual(buildFilters(interpolateParams(PRESETS.warm, 0)), []);
  assert.deepEqual(buildFilters(interpolateParams(PRESETS.neutral, 1)), []);
  const plan = buildClipPlan({ clipId: 'c1', preset: 'warm', intensity: 0 });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.filters, []);
  assert.equal(plan.filterChain, '');
  assert.equal(plan.isNeutral, true);
});

test('buildClipPlan: warm 강도 1 의 ffmpeg 필터 체인이 결정적이다', () => {
  const plan = buildClipPlan({ clipId: 'c1', preset: 'warm', intensity: 1 });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.filters, [
    'eq=contrast=1.08:brightness=0.05:saturation=1.1:gamma=1.02',
    'colorbalance=rs=0.025:bs=-0.025:rm=0.1:gm=0.02:bm=-0.1:rh=0.01:bh=-0.01',
    'vibrance=intensity=0.12',
  ]);
  assert.equal(plan.filterChain, plan.filters.join(','));
  assert.equal(plan.isNeutral, false);
  assert.equal(plan.clipId, 'c1');
  assert.equal(plan.preset, 'warm');
  assert.equal(plan.intensity, 1);
});

test('buildClipPlan: warm 강도 0.5 는 파라미터와 필터가 절반 보간된다', () => {
  const plan = buildClipPlan({ clipId: 'c1', preset: 'warm', intensity: 0.5 });
  assert.equal(plan.ok, true);
  closeTo(plan.params.temperature, 0.125);
  closeTo(plan.params.exposure, 0.025);
  closeTo(plan.params.gamma, 1.01);
  closeTo(plan.params.vibrance, 0.06);
  assert.equal(
    plan.filterChain,
    'eq=contrast=1.04:brightness=0.025:saturation=1.05:gamma=1.01,' +
      'colorbalance=rs=0.0125:bs=-0.0125:rm=0.05:gm=0.01:bm=-0.05:rh=0.005:bh=-0.005,' +
      'vibrance=intensity=0.06',
  );
});

test('buildClipPlan: mono 강도 1 은 채도를 0 으로 만든다', () => {
  const plan = buildClipPlan({ clipId: 'm1', preset: 'mono', intensity: 1 });
  assert.equal(plan.ok, true);
  assert.ok(plan.filters[0].startsWith('eq='));
  assert.ok(plan.filters[0].includes('saturation=0'));
  assert.ok(plan.filterChain.includes('vibrance=intensity=-1'));
});

test('buildClipPlan: 오버라이드만 있는 클립도 보간/필터 매핑된다', () => {
  const plan = buildClipPlan({
    clipId: 'o1',
    preset: 'neutral',
    intensity: 0.5,
    overrides: { exposure: 0.5 },
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.filterChain, 'eq=contrast=1:brightness=0.25:saturation=1:gamma=1');
});

test('buildClipPlan: saturation/vibrance 극단값에서도 필터 값이 허용 범위를 벗어나지 않는다', () => {
  const plan = buildClipPlan({
    clipId: 'x1',
    preset: 'neutral',
    intensity: 1,
    overrides: { saturation: -1, vibrance: -1 },
  });
  assert.equal(plan.ok, true);
  assert.ok(plan.filters[0].includes('saturation=0'));
  assert.ok(plan.filters[0].includes('contrast=1'));
  assert.ok(plan.filters[0].includes('gamma=1'));
  assert.ok(plan.filterChain.includes('vibrance=intensity=-1'));
});

test('buildClipPlan: 모든 프리셋 x 경계 강도(0,1) 에서 유한한 필터 문자열을 만든다', () => {
  for (const preset of PRESET_NAMES) {
    for (const intensity of [0, 0.5, 1]) {
      const plan = buildClipPlan({ clipId: `${preset}-${intensity}`, preset, intensity });
      assert.equal(plan.ok, true);
      assert.equal(typeof plan.filterChain, 'string');
      assert.ok(!plan.filterChain.includes('NaN'));
      assert.ok(!plan.filterChain.includes('Infinity'));
      assert.ok(!plan.filterChain.includes('undefined'));
      assert.ok(!/-0(?![.\d])/.test(plan.filterChain), `-0 leaked: ${plan.filterChain}`);
      if (intensity === 0 || preset === 'neutral') assert.equal(plan.isNeutral, true);
      else assert.equal(plan.isNeutral, false);
    }
  }
});

test('buildClipPlan: 잘못된 입력은 예외 없이 ok:false 와 오류를 반환한다', () => {
  const plan = buildClipPlan({ clipId: 'c1', preset: 'nope', intensity: 2 });
  assert.equal(plan.ok, false);
  assert.ok(codes(plan).includes('UNKNOWN_PRESET'));
  assert.ok(codes(plan).includes('INTENSITY_OUT_OF_RANGE'));
});

test('buildClipPlan: 입력 객체를 변형하지 않는다', () => {
  const clip = Object.freeze({
    clipId: 'c1',
    preset: 'vivid',
    intensity: 0.75,
    overrides: Object.freeze({ exposure: 0.1 }),
  });
  const snapshot = JSON.stringify(clip);
  assert.equal(buildClipPlan(clip).ok, true);
  assert.equal(JSON.stringify(clip), snapshot);
});

test('buildRenderPlan: 빈 배열은 성공한 빈 계획이다', () => {
  const plan = buildRenderPlan([]);
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(plan.clips, []);
  assert.deepEqual(plan.summary, { total: 0, valid: 0, invalid: 0, neutral: 0, graded: 0 });
});

test('buildRenderPlan: 배열이 아니면 INVALID_CLIPS 를 반환한다', () => {
  for (const input of [null, undefined, 'clips', 1, {}]) {
    const plan = buildRenderPlan(input);
    assert.equal(plan.ok, false);
    assert.deepEqual(codes(plan), ['INVALID_CLIPS']);
    assert.deepEqual(plan.clips, []);
    assert.deepEqual(plan.summary, { total: 0, valid: 0, invalid: 0, neutral: 0, graded: 0 });
  }
});

test('buildRenderPlan: 유효 클립 계획과 요약 집계가 일치한다', () => {
  const plan = buildRenderPlan([
    { clipId: 'c1', preset: 'warm', intensity: 0 },
    { clipId: 'c2', preset: 'warm', intensity: 0.5 },
    { clipId: 'c3', preset: 'cinematic', intensity: 1 },
  ]);
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(plan.summary, { total: 3, valid: 3, invalid: 0, neutral: 1, graded: 2 });
  assert.equal(plan.clips[0].isNeutral, true);
  assert.equal(plan.clips[1].index, 1);
  assert.equal(plan.clips[2].clipId, 'c3');
  assert.ok(plan.clips[2].filterChain.length > 0);
});

test('buildRenderPlan: 무효 클립은 인덱스/오류와 함께 격리되고 나머지는 계속 처리된다', () => {
  const plan = buildRenderPlan([
    { clipId: 'ok1', preset: 'warm', intensity: 0.5 },
    { clipId: '', preset: 'warm', intensity: 0.5 },
    { clipId: 'ok2', preset: 'neutral', intensity: 1 },
    { clipId: 'bad2', preset: 'unknown', intensity: 0.5 },
  ]);
  assert.equal(plan.ok, false);
  assert.deepEqual(plan.summary, { total: 4, valid: 2, invalid: 2, neutral: 1, graded: 1 });
  assert.equal(plan.clips[1].ok, false);
  assert.deepEqual(plan.clips[1].errors.map((e) => e.code), ['INVALID_CLIP_ID']);
  assert.equal(plan.clips[2].ok, true);
  assert.equal(plan.clips[3].ok, false);
  assert.equal(plan.errors.length, 2);
  assert.equal(plan.errors[0].index, 1);
  assert.equal(plan.errors[1].index, 3);
  assert.equal(plan.errors[1].clipId, 'bad2');
});

test('buildRenderPlan: 중복 clipId 는 뒤쪽 항목을 무효 처리한다', () => {
  const plan = buildRenderPlan([
    { clipId: 'dup', preset: 'warm', intensity: 0.5 },
    { clipId: 'dup', preset: 'cool', intensity: 0.5 },
    { clipId: 'other', preset: 'neutral', intensity: 0.5 },
  ]);
  assert.equal(plan.ok, false);
  assert.equal(plan.clips[0].ok, true);
  assert.equal(plan.clips[1].ok, false);
  assert.deepEqual(plan.clips[1].errors.map((e) => e.code), ['DUPLICATE_CLIP_ID']);
  assert.equal(plan.clips[2].ok, true);
  assert.deepEqual(plan.summary, { total: 3, valid: 2, invalid: 1, neutral: 1, graded: 1 });
  assert.equal(plan.errors.length, 1);
  assert.equal(plan.errors[0].index, 1);
  assert.equal(plan.errors[0].code, 'DUPLICATE_CLIP_ID');
});

test('buildRenderPlan: 희소 배열 슬롯도 누락 없이 집계한다', () => {
  const clips = [];
  clips[0] = { clipId: 'a', preset: 'warm', intensity: 0.5 };
  clips[2] = { clipId: 'b', preset: 'neutral', intensity: 1 };
  const plan = buildRenderPlan(clips);
  assert.equal(plan.ok, false);
  assert.deepEqual(plan.summary, { total: 3, valid: 2, invalid: 1, neutral: 1, graded: 1 });
  assert.equal(plan.clips[1].ok, false);
  assert.deepEqual(plan.clips[1].errors.map((e) => e.code), ['MISSING_CLIP']);
  assert.equal(plan.errors.length, 1);
  assert.equal(plan.errors[0].index, 1);
});

test('buildRenderPlan: null/원시값 클립도 예외 없이 처리한다', () => {
  const plan = buildRenderPlan([null, 42, 'x', { clipId: 'ok', preset: 'warm', intensity: 0.5 }]);
  assert.equal(plan.ok, false);
  assert.deepEqual(plan.summary, { total: 4, valid: 1, invalid: 3, neutral: 0, graded: 1 });
  assert.equal(plan.clips[3].ok, true);
  for (let i = 0; i < 3; i += 1) {
    assert.equal(plan.clips[i].ok, false);
    assert.deepEqual(plan.clips[i].errors.map((e) => e.code), ['INVALID_CLIP']);
  }
});

test('buildRenderPlan: 입력 클립 배열과 객체를 변형하지 않는다', () => {
  const clips = [
    Object.freeze({ clipId: 'a', preset: 'warm', intensity: 0.5, overrides: Object.freeze({ tint: 0.1 }) }),
    Object.freeze({ clipId: 'b', preset: 'mono', intensity: 1 }),
  ];
  const snapshot = JSON.stringify(clips);
  const plan = buildRenderPlan(clips);
  assert.equal(plan.ok, true);
  assert.equal(JSON.stringify(clips), snapshot);
});

test('buildRenderPlan: 경계 강도 0/1 클립의 중립/그레이딩 분류가 정확하다', () => {
  const plan = buildRenderPlan([
    { clipId: 'zero-warm', preset: 'warm', intensity: 0 },
    { clipId: 'zero-mono', preset: 'mono', intensity: 0 },
    { clipId: 'one-neutral', preset: 'neutral', intensity: 1 },
    { clipId: 'one-mono', preset: 'mono', intensity: 1 },
    { clipId: 'override-zero', preset: 'warm', intensity: 0, overrides: { exposure: 1 } },
  ]);
  assert.equal(plan.ok, true);
  assert.deepEqual(
    plan.clips.map((c) => c.isNeutral),
    [true, true, true, false, true],
  );
  assert.deepEqual(plan.summary, { total: 5, valid: 5, invalid: 0, neutral: 4, graded: 1 });
});
