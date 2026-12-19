import test from 'node:test';
import assert from 'node:assert/strict';

import {
  NEUTRAL_PARAMS,
  PARAM_NAMES,
  PARAM_RANGES,
  STYLES,
  STYLE_NAMES,
  STYLE_LABELS,
  clamp,
  roundTo,
  validateIntensity,
  validateStyleName,
  validateOverrides,
  validateClip,
  resolveParams,
  interpolateParams,
  resolveStyle,
  formatNumber,
  buildFilters,
  buildClipPlan,
  buildRenderPlan,
  default as defaultExport,
} from '../src/modules/style-look-plan.mjs';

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
    'STYLES',
    'STYLE_NAMES',
    'STYLE_LABELS',
    'clamp',
    'roundTo',
    'validateIntensity',
    'validateStyleName',
    'validateOverrides',
    'validateClip',
    'resolveParams',
    'interpolateParams',
    'resolveStyle',
    'formatNumber',
    'buildFilters',
    'buildClipPlan',
    'buildRenderPlan',
  ]) {
    assert.ok(Object.hasOwn(defaultExport, key), `missing default export key: ${key}`);
    assert.equal(defaultExport[key], {
      NEUTRAL_PARAMS,
      PARAM_NAMES,
      PARAM_RANGES,
      STYLES,
      STYLE_NAMES,
      STYLE_LABELS,
      clamp,
      roundTo,
      validateIntensity,
      validateStyleName,
      validateOverrides,
      validateClip,
      resolveParams,
      interpolateParams,
      resolveStyle,
      formatNumber,
      buildFilters,
      buildClipPlan,
      buildRenderPlan,
    }[key]);
  }
});

test('STYLE_NAMES: 고정 순서와 라벨이 모든 스타일을 덮는다', () => {
  assert.deepEqual(STYLE_NAMES, [
    'neutral',
    'film',
    'vintage',
    'cinematic',
    'dreamy',
    'crisp',
    'noir',
    'pastel',
    'vivid',
  ]);
  assert.deepEqual(Object.keys(STYLES), [...STYLE_NAMES]);
  assert.deepEqual(Object.keys(STYLE_LABELS), [...STYLE_NAMES]);
  for (const name of STYLE_NAMES) {
    assert.equal(typeof STYLE_LABELS[name], 'string');
    assert.ok(STYLE_LABELS[name].length > 0);
  }
});

test('STYLES: 모든 스타일은 알려진 파라미터만 갖고 범위 안에 있다', () => {
  for (const name of STYLE_NAMES) {
    const style = STYLES[name];
    assert.deepEqual(Object.keys(style).sort(), [...PARAM_NAMES].sort(), name);
    for (const param of PARAM_NAMES) {
      const value = style[param];
      const range = PARAM_RANGES[param];
      assert.equal(typeof value, 'number', `${name}.${param}`);
      assert.ok(Number.isFinite(value), `${name}.${param}`);
      assert.ok(value >= range.min && value <= range.max, `${name}.${param}=${value}`);
    }
  }
  assert.deepEqual(STYLES.neutral, NEUTRAL_PARAMS);
});

test('PARAM_RANGES: 모든 파라미터 범위가 유효하고 경계를 포함한다', () => {
  assert.deepEqual([...PARAM_NAMES].sort(), [...Object.keys(PARAM_RANGES)].sort());
  for (const param of PARAM_NAMES) {
    const { min, max } = PARAM_RANGES[param];
    assert.ok(Number.isFinite(min) && Number.isFinite(max));
    assert.ok(min < max);
  }
  assert.deepEqual(PARAM_RANGES.gamma, { min: 0.5, max: 2 });
  for (const param of ['fade', 'grain', 'vignette', 'sharpen', 'soften']) {
    assert.deepEqual(PARAM_RANGES[param], { min: 0, max: 1 });
  }
});

test('clamp: 양 끝 경계를 포함해 제한한다', () => {
  assert.equal(clamp(5, 0, 1), 1);
  assert.equal(clamp(-5, 0, 1), 0);
  assert.equal(clamp(0, 0, 1), 0);
  assert.equal(clamp(1, 0, 1), 1);
  assert.equal(clamp(0.5, 0, 1), 0.5);
});

test('roundTo: 반올림하고 -0 을 0 으로 정규화한다', () => {
  assert.equal(roundTo(1.23456, 2), 1.23);
  assert.equal(roundTo(-0.0000001, 4), 0);
  assert.equal(Object.is(roundTo(-0.0000001, 4), -0), false);
  assert.equal(Object.is(roundTo(-0, 4), -0), false);
});

test('formatNumber: -0 과 지수 표기를 제거한다', () => {
  assert.equal(formatNumber(0), '0');
  assert.equal(formatNumber(-0), '0');
  assert.equal(formatNumber(1e-9), '0');
  assert.equal(formatNumber(0.123456, 3), '0.123');
  assert.equal(formatNumber(-0.5), '-0.5');
});

test('validateIntensity: 0..1 경계를 포함하고 잘못된 타입을 거부한다', () => {
  for (const value of [0, 1, 0.5, 0.0001, 0.9999, -0]) {
    assert.equal(validateIntensity(value).ok, true, String(value));
  }
  for (const value of [-1e-9, 1.0000001, -1, 2]) {
    const result = validateIntensity(value);
    assert.equal(result.ok, false);
    assert.deepEqual(codes(result), ['INTENSITY_OUT_OF_RANGE']);
  }
  for (const value of [NaN, Infinity, -Infinity, '0.5', null, undefined, {}, []]) {
    const result = validateIntensity(value);
    assert.equal(result.ok, false);
    assert.deepEqual(codes(result), ['INVALID_INTENSITY']);
  }
  const custom = validateIntensity(-1, 'clips[0].intensity');
  assert.equal(custom.errors[0].field, 'clips[0].intensity');
});

test('validateStyleName: 알려진 이름만 통과하고 프로토타입 키를 거부한다', () => {
  for (const name of STYLE_NAMES) {
    assert.equal(validateStyleName(name).ok, true, name);
  }
  for (const name of ['sepia', 'Film', '', 'constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    const result = validateStyleName(name);
    assert.equal(result.ok, false, name);
    assert.deepEqual(codes(result), ['UNKNOWN_STYLE']);
  }
  for (const name of [null, undefined, 1, {}, []]) {
    assert.deepEqual(codes(validateStyleName(name)), ['UNKNOWN_STYLE']);
  }
});

test('validateOverrides: undefined/빈 객체/모든 경계값을 통과시킨다', () => {
  assert.equal(validateOverrides(undefined).ok, true);
  assert.equal(validateOverrides({}).ok, true);
  for (const param of PARAM_NAMES) {
    const { min, max } = PARAM_RANGES[param];
    assert.equal(validateOverrides({ [param]: min }).ok, true, `${param} min`);
    assert.equal(validateOverrides({ [param]: max }).ok, true, `${param} max`);
  }
});

test('validateOverrides: 알 수 없는 키와 프로토타입 키를 거부한다', () => {
  assert.deepEqual(codes(validateOverrides({ sepia: 1 })), ['UNKNOWN_PARAM']);
  assert.deepEqual(codes(validateOverrides(JSON.parse('{"__proto__":1}'))), ['UNKNOWN_PARAM']);
  assert.deepEqual(codes(validateOverrides({ constructor: 1 })), ['UNKNOWN_PARAM']);
  assert.deepEqual(codes(validateOverrides({ toString: 1 })), ['UNKNOWN_PARAM']);
});

test('validateOverrides: 일반 객체가 아니면 INVALID_OVERRIDES', () => {
  for (const value of [null, [], 'x', 1, true, new Date()]) {
    const result = validateOverrides(value);
    assert.equal(result.ok, false);
    assert.deepEqual(codes(result), ['INVALID_OVERRIDES']);
  }
});

test('validateOverrides: 비숫자와 범위 초과를 구분해 보고한다', () => {
  for (const value of ['0.5', NaN, Infinity, -Infinity, null, undefined]) {
    const result = validateOverrides({ contrast: value });
    assert.deepEqual(codes(result), ['INVALID_PARAM']);
    assert.equal(result.errors[0].field, 'overrides.contrast');
  }
  const cases = [
    ['temperature', 1.01],
    ['temperature', -1.01],
    ['gamma', 0.49],
    ['gamma', 2.01],
    ['fade', -0.01],
    ['grain', 1.01],
    ['vignette', -0.01],
    ['sharpen', 1.01],
    ['soften', -0.01],
  ];
  for (const [param, value] of cases) {
    const result = validateOverrides({ [param]: value });
    assert.deepEqual(codes(result), ['PARAM_OUT_OF_RANGE'], `${param}=${value}`);
    assert.equal(result.errors[0].field, `overrides.${param}`);
  }
});

test('validateOverrides: 여러 오류를 모두 수집한다', () => {
  const result = validateOverrides({ bogus: 1, contrast: 5, gamma: 'x' });
  assert.equal(result.ok, false);
  assert.deepEqual(codes(result), [
    'UNKNOWN_PARAM',
    'PARAM_OUT_OF_RANGE',
    'INVALID_PARAM',
  ]);
});

test('validateClip: 최소 입력과 경계값을 통과시킨다', () => {
  assert.equal(validateClip({ clipId: 'c1', style: 'film', intensity: 0 }).ok, true);
  assert.equal(validateClip({ clipId: 'c1', style: 'film', intensity: 1 }).ok, true);
  assert.equal(
    validateClip({
      clipId: 'c1',
      style: 'cinematic',
      intensity: 0.5,
      overrides: { grain: 0, fade: 1, gamma: 0.5, sharpen: 1 },
    }).ok,
    true,
  );
  assert.equal(validateClip({ clipId: 'x'.repeat(200), style: 'neutral', intensity: 1 }).ok, true);
});

test('validateClip: 비일반 객체를 거부한다', () => {
  for (const value of [null, undefined, [], 'x', 1, new Date()]) {
    const result = validateClip(value);
    assert.equal(result.ok, false);
    assert.deepEqual(codes(result), ['INVALID_CLIP']);
  }
});

test('validateClip: clipId 를 검증한다', () => {
  for (const clipId of [undefined, null, '', '   ', 1, {}, []]) {
    const result = validateClip({ clipId, style: 'film', intensity: 0.5 });
    assert.equal(result.ok, false, String(clipId));
    assert.ok(codes(result).includes('INVALID_CLIP_ID'));
  }
  const tooLong = validateClip({ clipId: 'x'.repeat(201), style: 'film', intensity: 0.5 });
  assert.deepEqual(codes(tooLong), ['CLIP_ID_TOO_LONG']);
});

test('validateClip: 스타일/강도/오버라이드 오류를 모두 수집한다', () => {
  const result = validateClip({
    clipId: 'c1',
    style: 'sepia',
    intensity: 2,
    overrides: { grain: 5 },
  });
  assert.equal(result.ok, false);
  assert.deepEqual(codes(result), ['UNKNOWN_STYLE', 'INTENSITY_OUT_OF_RANGE', 'PARAM_OUT_OF_RANGE']);
  assert.deepEqual(
    result.errors.map((e) => e.field),
    ['style', 'intensity', 'overrides.grain'],
  );
  for (const err of result.errors) {
    assert.equal(typeof err.message, 'string');
    assert.ok(err.message.length > 0);
  }
});

test('resolveParams: 스타일 복사본을 반환하고 입력을 변형하지 않는다', () => {
  const film = resolveParams('film');
  assert.deepEqual(film, STYLES.film);
  assert.notEqual(film, STYLES.film);
  film.grain = 0;
  assert.equal(STYLES.film.grain, 0.35);

  const overrides = Object.freeze({ contrast: 0.4, grain: 0.1 });
  const merged = resolveParams('film', overrides);
  assert.equal(merged.contrast, 0.4);
  assert.equal(merged.grain, 0.1);
  assert.equal(merged.temperature, STYLES.film.temperature);
  assert.deepEqual(overrides, { contrast: 0.4, grain: 0.1 });
});

test('resolveParams: 알 수 없는 스타일/오버라이드에 null 을 반환한다', () => {
  assert.equal(resolveParams('sepia'), null);
  assert.equal(resolveParams('constructor'), null);
  assert.equal(resolveParams('__proto__'), null);
  assert.equal(resolveParams('film', null), null);
  assert.equal(resolveParams('film', []), null);
  assert.deepEqual(resolveParams('film', { unknown: 1 }), { ...STYLES.film });
});

test('interpolateParams: 강도 0 은 중립, 1 은 대상 그대로다', () => {
  assert.deepEqual(interpolateParams(STYLES.film, 0), NEUTRAL_PARAMS);
  assert.deepEqual(interpolateParams(STYLES.film, 1), STYLES.film);
  assert.deepEqual(interpolateParams(NEUTRAL_PARAMS, 0.5), NEUTRAL_PARAMS);
});

test('interpolateParams: 강도 0.5 는 중립과 대상의 정확한 중점이다', () => {
  const mid = interpolateParams(STYLES.film, 0.5);
  closeTo(mid.temperature, 0.06);
  closeTo(mid.tint, 0.025);
  closeTo(mid.exposure, 0);
  closeTo(mid.contrast, 0.06);
  closeTo(mid.saturation, -0.04);
  closeTo(mid.gamma, 0.99);
  closeTo(mid.fade, 0.125);
  closeTo(mid.grain, 0.175);
  closeTo(mid.vignette, 0.125);
  closeTo(mid.sharpen, 0.05);
  closeTo(mid.soften, 0);
});

test('interpolateParams: gamma 는 1 기준으로 보간한다', () => {
  const params = { ...NEUTRAL_PARAMS, gamma: 2 };
  closeTo(interpolateParams(params, 0.25).gamma, 1.25);
  closeTo(interpolateParams(params, 0.75).gamma, 1.75);
});

test('interpolateParams: 잘못된 강도/파라미터를 예외로 거부한다', () => {
  for (const intensity of [-0.1, 1.1, NaN, Infinity, '0.5']) {
    assert.throws(() => interpolateParams(STYLES.film, intensity), RangeError);
  }
  for (const params of [null, [], 'x', 1]) {
    assert.throws(() => interpolateParams(params, 0.5), TypeError);
  }
  assert.throws(() => interpolateParams({ ...STYLES.film, grain: NaN }, 0.5), TypeError);
  const missing = { ...STYLES.film };
  delete missing.fade;
  assert.throws(() => interpolateParams(missing, 0.5), TypeError);
});

test('interpolateParams: 원본 파라미터를 변형하지 않는다', () => {
  const source = Object.freeze({ ...STYLES.cinematic });
  const out = interpolateParams(source, 0.5);
  assert.notEqual(out, source);
  assert.deepEqual(source, STYLES.cinematic);
});

test('resolveStyle: 유효 클립은 보간 파라미터를, 무효 클립은 오류를 반환한다', () => {
  const ok = resolveStyle({
    clipId: 'c1',
    style: 'film',
    intensity: 0.5,
    overrides: { contrast: 0.5 },
  });
  assert.equal(ok.ok, true);
  closeTo(ok.params.contrast, 0.25);
  closeTo(ok.params.grain, 0.175);

  const bad = resolveStyle({ clipId: 'c1', style: 'nope', intensity: 2 });
  assert.equal(bad.ok, false);
  assert.deepEqual(codes(bad), ['UNKNOWN_STYLE', 'INTENSITY_OUT_OF_RANGE']);
  assert.equal(bad.params, undefined);
});

test('buildFilters: 중립 파라미터는 빈 필터 배열을 만든다', () => {
  assert.deepEqual(buildFilters(NEUTRAL_PARAMS), []);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, temperature: -0 }), []);
});

test('buildFilters: 일반 객체가 아니면 TypeError', () => {
  for (const value of [null, undefined, [], 'x', 1]) {
    assert.throws(() => buildFilters(value), TypeError);
  }
});

test('buildFilters: eq 파라미터를 개별 매핑한다', () => {
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, contrast: 0.5 }), [
    'eq=contrast=1.5:brightness=0:saturation=1:gamma=1',
  ]);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, exposure: 0.2 }), [
    'eq=contrast=1:brightness=0.2:saturation=1:gamma=1',
  ]);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, saturation: -0.5 }), [
    'eq=contrast=1:brightness=0:saturation=0.5:gamma=1',
  ]);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, gamma: 1.5 }), [
    'eq=contrast=1:brightness=0:saturation=1:gamma=1.5',
  ]);
});

test('buildFilters: colorbalance 는 temperature/tint 부호를 지킨다', () => {
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, temperature: 0.5 }), [
    'colorbalance=rm=0.2:bm=-0.2',
  ]);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, temperature: -0.5 }), [
    'colorbalance=rm=-0.2:bm=0.2',
  ]);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, tint: 0.5 }), [
    'colorbalance=gm=-0.2',
  ]);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, tint: -0.5 }), [
    'colorbalance=gm=0.2',
  ]);
});

test('buildFilters: fade/sharpen/soften/vignette/grain 매핑', () => {
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, fade: 0.4 }), [
    "curves=all='0/0.1 1/1'",
  ]);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, sharpen: 0.5 }), [
    'unsharp=5:5:0.75:5:5:0',
  ]);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, soften: 0.5 }), ['gblur=sigma=2']);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, vignette: 0.5 }), [
    'vignette=angle=0.6',
  ]);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, grain: 0.5 }), [
    'noise=alls=15:allf=t+u',
  ]);
});

test('buildFilters: 필터 순서는 항상 결정적이다', () => {
  const params = {
    ...NEUTRAL_PARAMS,
    temperature: 0.5,
    tint: 0.5,
    exposure: 0.2,
    contrast: 0.5,
    saturation: 0.25,
    gamma: 1.5,
    fade: 0.4,
    grain: 0.5,
    vignette: 0.5,
    sharpen: 0.5,
    soften: 0.5,
  };
  assert.deepEqual(buildFilters(params), [
    'eq=contrast=1.5:brightness=0.2:saturation=1.25:gamma=1.5',
    'colorbalance=rm=0.2:gm=-0.2:bm=-0.2',
    "curves=all='0/0.1 1/1'",
    'unsharp=5:5:0.75:5:5:0',
    'gblur=sigma=2',
    'vignette=angle=0.6',
    'noise=alls=15:allf=t+u',
  ]);
});

test('buildFilters: 파라미터 최대/최소 경계를 포함한다', () => {
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, contrast: -1 }), [
    'eq=contrast=0:brightness=0:saturation=1:gamma=1',
  ]);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, saturation: -1 }), [
    'eq=contrast=1:brightness=0:saturation=0:gamma=1',
  ]);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, gamma: 0.5 }), [
    'eq=contrast=1:brightness=0:saturation=1:gamma=0.5',
  ]);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, gamma: 2 }), [
    'eq=contrast=1:brightness=0:saturation=1:gamma=2',
  ]);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, fade: 1 }), [
    "curves=all='0/0.25 1/1'",
  ]);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, sharpen: 1 }), [
    'unsharp=5:5:1.5:5:5:0',
  ]);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, soften: 1 }), ['gblur=sigma=4']);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, vignette: 1 }), [
    'vignette=angle=1.2',
  ]);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, grain: 1 }), [
    'noise=alls=30:allf=t+u',
  ]);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, temperature: 1, tint: 1 }), [
    'colorbalance=rm=0.4:gm=-0.4:bm=-0.4',
  ]);
});

test('buildFilters: 범위 밖 값은 필터 단계에서 안전하게 제한한다', () => {
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, contrast: 5 }), [
    'eq=contrast=2:brightness=0:saturation=1:gamma=1',
  ]);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, saturation: 5 }), [
    'eq=contrast=1:brightness=0:saturation=2:gamma=1',
  ]);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, exposure: 5 }), [
    'eq=contrast=1:brightness=1:saturation=1:gamma=1',
  ]);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, gamma: 0.01 }), [
    'eq=contrast=1:brightness=0:saturation=1:gamma=0.1',
  ]);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, fade: 5 }), [
    "curves=all='0/0.25 1/1'",
  ]);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, grain: 5 }), [
    'noise=alls=30:allf=t+u',
  ]);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, sharpen: 5 }), [
    'unsharp=5:5:1.5:5:5:0',
  ]);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, soften: 5 }), ['gblur=sigma=4']);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, vignette: 5 }), [
    'vignette=angle=1.2',
  ]);
  assert.deepEqual(buildFilters({ ...NEUTRAL_PARAMS, temperature: 5 }), [
    'colorbalance=rm=0.4:bm=-0.4',
  ]);
});

test('buildFilters: 반올림 후 중립이 되는 미세값은 필터를 만들지 않는다', () => {
  assert.deepEqual(
    buildFilters({ ...NEUTRAL_PARAMS, temperature: 1e-9, contrast: 1e-9, grain: 1e-9 }),
    [],
  );
});

test('buildClipPlan: 강도 0 은 스타일과 무관하게 중립 계획이다', () => {
  const plan = buildClipPlan({ clipId: 'c1', style: 'cinematic', intensity: 0 });
  assert.equal(plan.ok, true);
  assert.equal(plan.clipId, 'c1');
  assert.equal(plan.style, 'cinematic');
  assert.equal(plan.intensity, 0);
  assert.deepEqual(plan.params, NEUTRAL_PARAMS);
  assert.deepEqual(plan.filters, []);
  assert.equal(plan.filterChain, '');
  assert.equal(plan.isNeutral, true);
});

test('buildClipPlan: 강도 1 은 스타일 파라미터와 필터 체인을 그대로 만든다', () => {
  const plan = buildClipPlan({ clipId: 'c2', style: 'film', intensity: 1 });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.params, STYLES.film);
  assert.deepEqual(plan.filters, buildFilters(STYLES.film));
  assert.equal(plan.filterChain, plan.filters.join(','));
  assert.equal(plan.isNeutral, false);
  assert.ok(plan.filterChain.includes('noise=alls='));
  assert.ok(plan.filterChain.includes('vignette=angle='));
});

test('buildClipPlan: 오버라이드는 강도 보간 전에 적용된다', () => {
  const plan = buildClipPlan({
    clipId: 'c3',
    style: 'neutral',
    intensity: 0.5,
    overrides: { grain: 1, fade: 1 },
  });
  assert.equal(plan.ok, true);
  closeTo(plan.params.grain, 0.5);
  closeTo(plan.params.fade, 0.5);
  assert.deepEqual(plan.filters, [
    "curves=all='0/0.125 1/1'",
    'noise=alls=15:allf=t+u',
  ]);
});

test('buildClipPlan: 무효 클립은 예외 없이 오류를 반환한다', () => {
  const plan = buildClipPlan({ clipId: 'c1', style: 'bad', intensity: 0.5 });
  assert.equal(plan.ok, false);
  assert.deepEqual(codes(plan), ['UNKNOWN_STYLE']);
  assert.equal(plan.filters, undefined);
  const nullPlan = buildClipPlan(null);
  assert.equal(nullPlan.ok, false);
  assert.deepEqual(codes(nullPlan), ['INVALID_CLIP']);
});

test('buildClipPlan: 동결된 입력을 변형하지 않는다', () => {
  const clip = Object.freeze({
    clipId: 'c4',
    style: 'vintage',
    intensity: 0.75,
    overrides: Object.freeze({ grain: 0.2 }),
  });
  const plan = buildClipPlan(clip);
  assert.equal(plan.ok, true);
  assert.deepEqual(clip.overrides, { grain: 0.2 });
  assert.equal(clip.intensity, 0.75);
});

test('buildRenderPlan: 배열이 아니면 INVALID_CLIPS 를 반환한다', () => {
  for (const value of [null, undefined, {}, 'x', 1]) {
    const result = buildRenderPlan(value);
    assert.equal(result.ok, false);
    assert.deepEqual(codes(result), ['INVALID_CLIPS']);
    assert.deepEqual(result.clips, []);
    assert.deepEqual(result.summary, { total: 0, valid: 0, invalid: 0, neutral: 0, styled: 0 });
  }
});

test('buildRenderPlan: 빈 배열은 성공한 빈 계획이다', () => {
  const result = buildRenderPlan([]);
  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.clips, []);
  assert.deepEqual(result.summary, { total: 0, valid: 0, invalid: 0, neutral: 0, styled: 0 });
});

test('buildRenderPlan: 유효 클립을 계획하고 중립/스타일 수를 집계한다', () => {
  const clips = [
    { clipId: 'a', style: 'film', intensity: 0 },
    { clipId: 'b', style: 'film', intensity: 1 },
    { clipId: 'c', style: 'neutral', intensity: 1 },
    { clipId: 'd', style: 'dreamy', intensity: 0.5 },
  ];
  const result = buildRenderPlan(clips);
  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
  assert.equal(result.clips.length, 4);
  assert.deepEqual(
    result.clips.map((item) => item.index),
    [0, 1, 2, 3],
  );
  assert.deepEqual(
    result.clips.map((item) => item.ok),
    [true, true, true, true],
  );
  assert.equal(result.clips[0].isNeutral, true);
  assert.equal(result.clips[1].isNeutral, false);
  assert.equal(result.clips[2].isNeutral, true);
  assert.equal(result.clips[3].isNeutral, false);
  assert.equal(result.clips[3].clipId, 'd');
  assert.deepEqual(result.summary, { total: 4, valid: 4, invalid: 0, neutral: 2, styled: 2 });
});

test('buildRenderPlan: 무효 클립을 격리하고 오류에 위치/필드를 남긴다', () => {
  const clips = [
    { clipId: 'ok', style: 'film', intensity: 0.5 },
    null,
    { clipId: 'bad-style', style: 'nope', intensity: 0.5 },
    { clipId: 'ok2', style: 'crisp', intensity: 1.5 },
  ];
  const result = buildRenderPlan(clips);
  assert.equal(result.ok, false);
  assert.equal(result.summary.total, 4);
  assert.equal(result.summary.valid, 1);
  assert.equal(result.summary.invalid, 3);
  assert.equal(result.summary.neutral, 0);
  assert.equal(result.summary.styled, 1);
  assert.equal(result.clips[0].ok, true);
  assert.equal(result.clips[1].ok, false);
  assert.equal(result.clips[1].clipId, null);
  assert.equal(result.clips[2].ok, false);
  assert.equal(result.clips[2].clipId, 'bad-style');
  assert.equal(result.clips[3].ok, false);
  assert.equal(result.errors.length, 3);
  for (const err of result.errors) {
    assert.equal(typeof err.index, 'number');
    assert.equal(typeof err.code, 'string');
    assert.equal(typeof err.field, 'string');
    assert.equal(typeof err.message, 'string');
  }
  assert.deepEqual(
    result.errors.map((err) => [err.index, err.code]),
    [
      [1, 'INVALID_CLIP'],
      [2, 'UNKNOWN_STYLE'],
      [3, 'INTENSITY_OUT_OF_RANGE'],
    ],
  );
});

test('buildRenderPlan: 희소 배열의 빈 슬롯을 MISSING_CLIP 으로 처리한다', () => {
  const clips = new Array(3);
  clips[0] = { clipId: 'a', style: 'neutral', intensity: 1 };
  clips[2] = { clipId: 'c', style: 'noir', intensity: 1 };
  const result = buildRenderPlan(clips);
  assert.equal(result.ok, false);
  assert.equal(result.summary.total, 3);
  assert.equal(result.summary.valid, 2);
  assert.equal(result.summary.invalid, 1);
  assert.equal(result.clips[1].ok, false);
  assert.equal(result.errors[0].index, 1);
  assert.equal(result.errors[0].code, 'MISSING_CLIP');
  assert.equal(result.clips[0].ok, true);
  assert.equal(result.clips[2].ok, true);
});

test('buildRenderPlan: 중복 clipId 는 뒤쪽 항목을 무효 처리한다', () => {
  const clips = [
    { clipId: 'dup', style: 'film', intensity: 1 },
    { clipId: 'dup', style: 'vintage', intensity: 1 },
    { clipId: 'dup', style: 'crisp', intensity: 1 },
  ];
  const result = buildRenderPlan(clips);
  assert.equal(result.ok, false);
  assert.equal(result.clips[0].ok, true);
  assert.equal(result.clips[1].ok, false);
  assert.equal(result.clips[2].ok, false);
  assert.deepEqual(
    result.errors.map((err) => err.code),
    ['DUPLICATE_CLIP_ID', 'DUPLICATE_CLIP_ID'],
  );
  assert.deepEqual(
    result.errors.map((err) => err.index),
    [1, 2],
  );
  assert.equal(result.summary.valid, 1);
  assert.equal(result.summary.invalid, 2);
});

test('buildRenderPlan: 원시값·배열·Date 같은 항목도 예외 없이 집계한다', () => {
  const clips = [
    undefined,
    1,
    'x',
    [],
    new Date(),
    { clipId: 'ok', style: 'film', intensity: 0.5 },
  ];
  const result = buildRenderPlan(clips);
  assert.equal(result.ok, false);
  assert.equal(result.summary.total, 6);
  assert.equal(result.summary.valid, 1);
  assert.equal(result.summary.invalid, 5);
  assert.equal(result.clips[5].ok, true);
  assert.ok(result.clips.slice(0, 5).every((item) => item.ok === false));
});

test('buildRenderPlan: 입력 배열과 클립을 변형하지 않는다', () => {
  const clips = Object.freeze([
    Object.freeze({ clipId: 'a', style: 'film', intensity: 0.5 }),
    Object.freeze({ clipId: 'b', style: 'pastel', intensity: 1 }),
  ]);
  const snapshot = JSON.stringify(clips);
  const result = buildRenderPlan(clips);
  assert.equal(result.ok, true);
  assert.equal(JSON.stringify(clips), snapshot);
});

test('통합: 스타일 필터 체인은 ffmpeg -vf 에 바로 넣을 수 있는 문자열이다', () => {
  const plan = buildClipPlan({
    clipId: 'c1',
    style: 'cinematic',
    intensity: 1,
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.filterChain, plan.filters.join(','));
  assert.ok(plan.filterChain.startsWith('eq='));
  assert.ok(plan.filterChain.includes(',colorbalance='));
  assert.ok(plan.filterChain.includes(",curves=all='0/0.0375 1/1'"));
  assert.ok(plan.filterChain.endsWith(':allf=t+u'));
  assert.equal(plan.filterChain.includes(' '), true); // curves 포인트 구분자는 필터 내부 공백
  assert.equal(plan.filterChain.includes(',,'), false);
  assert.equal(plan.filterChain.includes('e-'), false);
});
