import test from 'node:test';
import assert from 'node:assert/strict';

import chromaKeyPlan, {
  NEUTRAL_PARAMS,
  PARAM_NAMES,
  PARAM_RANGES,
  MIN_KEY_DOMINANCE,
  SPILL_CHANNELS,
  PRESETS,
  PRESET_NAMES,
  clamp,
  roundTo,
  parseHexColor,
  keyColorDominance,
  deriveSpillChannel,
  validateIntensity,
  validateClip,
  resolveParams,
  interpolateParams,
  resolveKey,
  formatNumber,
  buildFilters,
  buildClipPlan,
  buildRenderPlan,
} from '../src/modules/chroma-key-plan.mjs';

const validClip = (overrides = {}) => ({
  clipId: 'clip-1',
  preset: 'green',
  intensity: 1,
  ...overrides,
});

// ---------------------------------------------------------------------------
// 상수 / 기본 구조
// ---------------------------------------------------------------------------

test('상수: 중립 파라미터와 허용 범위는 0..1 양 끝 포함', () => {
  assert.deepEqual({ ...NEUTRAL_PARAMS }, { similarity: 0, blend: 0, despill: 0 });
  assert.deepEqual([...PARAM_NAMES], ['similarity', 'blend', 'despill']);
  for (const name of PARAM_NAMES) {
    assert.equal(PARAM_RANGES[name].min, 0);
    assert.equal(PARAM_RANGES[name].max, 1);
  }
  assert.equal(MIN_KEY_DOMINANCE, 0.05);
  assert.deepEqual([...SPILL_CHANNELS], ['R', 'G', 'B']);
});

test('상수: 프리셋은 green/blue 이고 모든 값이 범위 안', () => {
  assert.deepEqual([...PRESET_NAMES], ['green', 'blue']);
  assert.equal(PRESETS.green.keyColor, '#00FF00');
  assert.equal(PRESETS.blue.keyColor, '#0000FF');
  for (const name of PRESET_NAMES) {
    const preset = PRESETS[name];
    for (const key of PARAM_NAMES) {
      assert.ok(preset[key] >= 0 && preset[key] <= 1, `${name}.${key}`);
    }
    const parsed = parseHexColor(preset.keyColor);
    assert.equal(parsed.ok, true);
    assert.ok(keyColorDominance(parsed.rgb) >= MIN_KEY_DOMINANCE);
  }
});

test('기본 export 객체가 모든 공개 API 를 포함한다', () => {
  for (const name of [
    'NEUTRAL_PARAMS',
    'PARAM_NAMES',
    'PARAM_RANGES',
    'PRESETS',
    'PRESET_NAMES',
    'clamp',
    'roundTo',
    'parseHexColor',
    'keyColorDominance',
    'deriveSpillChannel',
    'validateIntensity',
    'validateClip',
    'resolveParams',
    'interpolateParams',
    'resolveKey',
    'formatNumber',
    'buildFilters',
    'buildClipPlan',
    'buildRenderPlan',
  ]) {
    assert.ok(Object.hasOwn(chromaKeyPlan, name), name);
  }
});

// ---------------------------------------------------------------------------
// 유틸: clamp / roundTo / formatNumber
// ---------------------------------------------------------------------------

test('clamp: 경계값 포함', () => {
  assert.equal(clamp(-1, 0, 1), 0);
  assert.equal(clamp(0, 0, 1), 0);
  assert.equal(clamp(0.5, 0, 1), 0.5);
  assert.equal(clamp(1, 0, 1), 1);
  assert.equal(clamp(2, 0, 1), 1);
});

test('roundTo: 자릿수 반올림 및 -0 정규화', () => {
  assert.equal(roundTo(0.1234567, 4), 0.1235);
  assert.ok(Object.is(roundTo(-0.0000001, 4), 0));
  assert.equal(roundTo(-0.5, 0), -1);
  assert.equal(roundTo(0.5, 0), 1);
});

test('formatNumber: -0, 지수 표기, 0 처리', () => {
  assert.equal(formatNumber(-0), '0');
  assert.equal(formatNumber(0), '0');
  assert.equal(formatNumber(1e-7), '0');
  assert.equal(formatNumber(0.123456), '0.1235');
  assert.equal(formatNumber(0.5), '0.5');
  assert.equal(formatNumber(1), '1');
});

// ---------------------------------------------------------------------------
// parseHexColor / keyColorDominance / deriveSpillChannel
// ---------------------------------------------------------------------------

test('parseHexColor: 유효한 6자리 hex 파싱 및 정규화', () => {
  const a = parseHexColor('#00ff00');
  assert.equal(a.ok, true);
  assert.equal(a.hex, '#00FF00');
  assert.deepEqual(a.rgb, [0, 1, 0]);

  const b = parseHexColor('0000FF');
  assert.equal(b.ok, true);
  assert.equal(b.hex, '#0000FF');
  assert.deepEqual(b.rgb, [0, 0, 1]);

  const c = parseHexColor('  #AbCdEf  ');
  assert.equal(c.ok, true);
  assert.equal(c.hex, '#ABCDEF');
  assert.ok(Math.abs(c.rgb[0] - 0xab / 255) < 1e-12);

  const black = parseHexColor('#000000');
  assert.equal(black.ok, true);
  assert.deepEqual(black.rgb, [0, 0, 0]);

  const white = parseHexColor('#FFFFFF');
  assert.equal(white.ok, true);
  assert.deepEqual(white.rgb, [1, 1, 1]);
});

test('parseHexColor: 경계 채널값 00/FF 포함', () => {
  for (const hex of ['#000000', '#FFFFFF', '#FF0000', '#00FF00', '#0000FF', '#010203', '#FEFEFE']) {
    assert.equal(parseHexColor(hex).ok, true, hex);
  }
});

test('parseHexColor: 잘못된 입력 거부', () => {
  for (const bad of [
    '',
    '   ',
    '#FFF',
    '#FFFF',
    '#FFFFFFF',
    '#GGGGGG',
    '#12345Z',
    'red',
    '0x00FF00',
    '##00FF00',
    123,
    null,
    undefined,
    ['#00FF00'],
    {},
  ]) {
    const parsed = parseHexColor(bad);
    assert.equal(parsed.ok, false, String(bad));
    assert.equal(parsed.error.code, 'INVALID_KEY_COLOR');
  }
});

test('parseHexColor: 필드 이름을 오류에 반영', () => {
  const parsed = parseHexColor('nope', 'overrides.keyColor');
  assert.equal(parsed.ok, false);
  assert.equal(parsed.error.field, 'overrides.keyColor');
});

test('keyColorDominance: 최대 채널 - 차대 채널, 경계 0.05 포함', () => {
  assert.equal(roundTo(keyColorDominance([1, 0, 0]), 6), 1);
  assert.equal(roundTo(keyColorDominance([0, 0.5, 0]), 6), 0.5);
  assert.equal(roundTo(keyColorDominance([0.5, 0.5, 0.5]), 6), 0);
  assert.equal(roundTo(keyColorDominance([0.55, 0.5, 0.2]), 6), 0.05);
  assert.equal(keyColorDominance([0.55, 0.5, 0.2]) >= MIN_KEY_DOMINANCE, true);
  assert.equal(keyColorDominance([0.54, 0.5, 0.2]) < MIN_KEY_DOMINANCE, true);
});

test('keyColorDominance: 잘못된 입력은 TypeError', () => {
  assert.throws(() => keyColorDominance([1, 0]), TypeError);
  assert.throws(() => keyColorDominance('red'), TypeError);
  assert.throws(() => keyColorDominance([1, NaN, 0]), TypeError);
  assert.throws(() => keyColorDominance(null), TypeError);
});

test('deriveSpillChannel: 우세 채널 반환, 잘못된 키 컬러는 null', () => {
  assert.equal(deriveSpillChannel('#00FF00'), 'G');
  assert.equal(deriveSpillChannel('#0000FF'), 'B');
  assert.equal(deriveSpillChannel('#FF0000'), 'R');
  assert.equal(deriveSpillChannel('#FF0D00'), 'R');
  assert.equal(deriveSpillChannel('invalid'), null);
  assert.equal(deriveSpillChannel(null), null);
});

// ---------------------------------------------------------------------------
// validateIntensity
// ---------------------------------------------------------------------------

test('validateIntensity: 경계 0과 1 포함 통과', () => {
  assert.equal(validateIntensity(0).ok, true);
  assert.equal(validateIntensity(1).ok, true);
  assert.equal(validateIntensity(0.5).ok, true);
  assert.equal(validateIntensity(-0).ok, true);
});

test('validateIntensity: 범위 밖 거부', () => {
  for (const value of [-0.0001, 1.0001, -1, 2]) {
    const res = validateIntensity(value);
    assert.equal(res.ok, false, String(value));
    assert.equal(res.errors[0].code, 'INTENSITY_OUT_OF_RANGE');
    assert.equal(res.errors[0].field, 'intensity');
  }
});

test('validateIntensity: 비숫자/비유한수 거부', () => {
  for (const value of [NaN, Infinity, -Infinity, '0.5', null, undefined, true, {}, []]) {
    const res = validateIntensity(value);
    assert.equal(res.ok, false, String(value));
    assert.equal(res.errors[0].code, 'INVALID_INTENSITY');
  }
});

test('validateIntensity: 커스텀 필드 이름 반영', () => {
  const res = validateIntensity(2, 'overrides.strength');
  assert.equal(res.errors[0].field, 'overrides.strength');
});

// ---------------------------------------------------------------------------
// validateClip
// ---------------------------------------------------------------------------

test('validateClip: 정상 클립 통과(green/blue, intensity 경계 포함)', () => {
  assert.equal(validateClip(validClip()).ok, true);
  assert.equal(validateClip(validClip({ preset: 'blue' })).ok, true);
  assert.equal(validateClip(validClip({ intensity: 0 })).ok, true);
  assert.equal(validateClip(validClip({ intensity: 1 })).ok, true);
  assert.equal(
    validateClip(
      validClip({
        overrides: { similarity: 0, blend: 1, despill: 0 },
      }),
    ).ok,
    true,
  );
  assert.equal(
    validateClip(
      validClip({
        overrides: { keyColor: '#FF0000', similarity: 1, blend: 0, despill: 1 },
      }),
    ).ok,
    true,
  );
});

test('validateClip: 비객체 입력 거부', () => {
  for (const bad of [null, undefined, [], 'clip', 42, true]) {
    const res = validateClip(bad);
    assert.equal(res.ok, false);
    assert.equal(res.errors[0].code, 'INVALID_CLIP');
    assert.equal(res.errors[0].field, 'clip');
  }
});

test('validateClip: clipId 검증', () => {
  for (const bad of ['', '   ', null, undefined, 123, {}]) {
    const res = validateClip(validClip({ clipId: bad }));
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => e.code === 'INVALID_CLIP_ID' && e.field === 'clipId'));
  }
  const tooLong = validateClip(validClip({ clipId: 'a'.repeat(201) }));
  assert.equal(tooLong.ok, false);
  assert.ok(tooLong.errors.some((e) => e.code === 'CLIP_ID_TOO_LONG'));
  assert.equal(validateClip(validClip({ clipId: 'a'.repeat(200) })).ok, true);
});

test('validateClip: 알 수 없는 프리셋 및 프로토타입 키 거부', () => {
  for (const preset of ['red', '', null, undefined, 1, 'toString', 'constructor', '__proto__']) {
    const res = validateClip(validClip({ preset }));
    assert.equal(res.ok, false, String(preset));
    assert.ok(res.errors.some((e) => e.code === 'UNKNOWN_PRESET' && e.field === 'preset'));
  }
});

test('validateClip: 오버라이드 타입 검증', () => {
  for (const overrides of [null, [], 'x', 5, true]) {
    const res = validateClip(validClip({ overrides }));
    assert.equal(res.ok, false, String(overrides));
    assert.ok(res.errors.some((e) => e.code === 'INVALID_OVERRIDES'));
  }
  assert.equal(validateClip(validClip({ overrides: undefined })).ok, true);
  assert.equal(validateClip(validClip({ overrides: {} })).ok, true);
});

test('validateClip: 알 수 없는 오버라이드 키 및 프로토타입 키 거부', () => {
  const unknown = validateClip(validClip({ overrides: { foo: 0.1 } }));
  assert.equal(unknown.ok, false);
  assert.ok(unknown.errors.some((e) => e.code === 'UNKNOWN_PARAM' && e.field === 'overrides.foo'));

  const protoKey = validateClip(validClip({ overrides: { constructor: 0.1 } }));
  assert.equal(protoKey.ok, false);
  assert.ok(protoKey.errors.some((e) => e.code === 'UNKNOWN_PARAM'));

  const toStringKey = validateClip(validClip({ overrides: { toString: 0.1 } }));
  assert.equal(toStringKey.ok, false);
  assert.ok(toStringKey.errors.some((e) => e.code === 'UNKNOWN_PARAM'));

  const ownProto = JSON.parse('{"__proto__": 0.1}');
  const ownProtoRes = validateClip(validClip({ overrides: ownProto }));
  assert.equal(ownProtoRes.ok, false);
  assert.ok(ownProtoRes.errors.some((e) => e.code === 'UNKNOWN_PARAM'));

  const protoAsProto = validateClip(validClip({ overrides: { __proto__: { similarity: 0.1 } } }));
  assert.equal(protoAsProto.ok, false);
  assert.ok(protoAsProto.errors.some((e) => e.code === 'INVALID_OVERRIDES'));
});

test('validateClip: 숫자 오버라이드 범위(경계 포함) 검증', () => {
  for (const key of PARAM_NAMES) {
    for (const okValue of [0, 0.5, 1]) {
      const res = validateClip(validClip({ overrides: { [key]: okValue } }));
      assert.equal(res.ok, true, `${key}=${okValue}`);
    }
    for (const badValue of [-0.0001, 1.0001]) {
      const res = validateClip(validClip({ overrides: { [key]: badValue } }));
      assert.equal(res.ok, false, `${key}=${badValue}`);
      assert.ok(res.errors.some((e) => e.code === 'PARAM_OUT_OF_RANGE' && e.field === `overrides.${key}`));
    }
    for (const badValue of [NaN, Infinity, '0.5', null, undefined, true]) {
      const res = validateClip(validClip({ overrides: { [key]: badValue } }));
      assert.equal(res.ok, false, `${key}=${String(badValue)}`);
      assert.ok(res.errors.some((e) => e.code === 'INVALID_PARAM' && e.field === `overrides.${key}`));
    }
  }
});

test('validateClip: keyColor 오버라이드 형식 및 지배 채널 검증', () => {
  const badFormat = validateClip(validClip({ overrides: { keyColor: 'green' } }));
  assert.equal(badFormat.ok, false);
  assert.ok(badFormat.errors.some((e) => e.code === 'INVALID_KEY_COLOR' && e.field === 'overrides.keyColor'));

  const gray = validateClip(validClip({ overrides: { keyColor: '#808080' } }));
  assert.equal(gray.ok, false);
  assert.ok(gray.errors.some((e) => e.code === 'KEY_COLOR_NOT_DOMINANT'));

  const white = validateClip(validClip({ overrides: { keyColor: '#FFFFFF' } }));
  assert.equal(white.ok, false);
  assert.ok(white.errors.some((e) => e.code === 'KEY_COLOR_NOT_DOMINANT'));

  // 최대-차대 마진 12/255 ≈ 0.047 < 0.05 -> 실패, 13/255 ≈ 0.051 >= 0.05 -> 통과
  const below = validateClip(validClip({ overrides: { keyColor: '#C8BC00' } }));
  assert.equal(below.ok, false);
  assert.ok(below.errors.some((e) => e.code === 'KEY_COLOR_NOT_DOMINANT'));

  const above = validateClip(validClip({ overrides: { keyColor: '#C8BB00' } }));
  assert.equal(above.ok, true);
});

test('validateClip: 여러 오류를 동시에 수집한다', () => {
  const res = validateClip({ clipId: '', preset: 'nope', intensity: 2, overrides: { foo: 1 } });
  assert.equal(res.ok, false);
  const codes = res.errors.map((e) => e.code);
  assert.ok(codes.includes('INVALID_CLIP_ID'));
  assert.ok(codes.includes('UNKNOWN_PRESET'));
  assert.ok(codes.includes('INTENSITY_OUT_OF_RANGE'));
  assert.ok(codes.includes('UNKNOWN_PARAM'));
});

test('validateClip: 입력 객체를 변형하지 않는다', () => {
  const clip = validClip({ overrides: { keyColor: '#ff0000', similarity: 0.3 } });
  const snapshot = structuredClone(clip);
  validateClip(clip);
  assert.deepEqual(clip, snapshot);
});

// ---------------------------------------------------------------------------
// resolveParams
// ---------------------------------------------------------------------------

test('resolveParams: 프리셋 기본값 반환', () => {
  assert.deepEqual(resolveParams('green'), {
    keyColor: '#00FF00',
    similarity: 0.18,
    blend: 0.12,
    despill: 0.5,
  });
  assert.deepEqual(resolveParams('blue'), {
    keyColor: '#0000FF',
    similarity: 0.2,
    blend: 0.12,
    despill: 0.5,
  });
});

test('resolveParams: 오버라이드 병합 및 keyColor 정규화', () => {
  const res = resolveParams('green', { keyColor: '#ff0000', similarity: 0.4, despill: 0 });
  assert.deepEqual(res, {
    keyColor: '#FF0000',
    similarity: 0.4,
    blend: 0.12,
    despill: 0,
  });
});

test('resolveParams: 알 수 없는 키는 무시, 잘못된 입력은 null', () => {
  const res = resolveParams('blue', { foo: 1, blend: 0.3 });
  assert.equal(res.blend, 0.3);
  assert.equal(Object.hasOwn(res, 'foo'), false);

  assert.equal(resolveParams('nope'), null);
  assert.equal(resolveParams(null), null);
  assert.equal(resolveParams('green', []), null);
  assert.equal(resolveParams('green', null), null);
  assert.equal(resolveParams('green', { keyColor: 'bad' }), null);
});

// ---------------------------------------------------------------------------
// interpolateParams
// ---------------------------------------------------------------------------

test('interpolateParams: intensity 0 -> 중립, 1 -> 대상 그대로', () => {
  const target = { similarity: 0.18, blend: 0.12, despill: 0.5 };
  assert.deepEqual(interpolateParams(target, 0), { ...NEUTRAL_PARAMS });
  assert.deepEqual(interpolateParams(target, 1), target);
});

test('interpolateParams: 0.5 -> 선형 중간값(반올림 6자리)', () => {
  const res = interpolateParams({ similarity: 0.18, blend: 0.12, despill: 0.5 }, 0.5);
  assert.deepEqual(res, { similarity: 0.09, blend: 0.06, despill: 0.25 });
});

test('interpolateParams: 경계 0/1 및 -0 처리', () => {
  const target = { similarity: 1, blend: 1, despill: 1 };
  assert.deepEqual(interpolateParams(target, 0), { similarity: 0, blend: 0, despill: 0 });
  assert.deepEqual(interpolateParams(target, 1), target);
  const zeroish = interpolateParams({ similarity: 0, blend: 0, despill: 0 }, 0.25);
  assert.ok(Object.values(zeroish).every((v) => Object.is(v, 0)));
});

test('interpolateParams: 잘못된 intensity 는 RangeError', () => {
  const target = { similarity: 0.2, blend: 0.1, despill: 0.5 };
  for (const bad of [-0.0001, 1.0001, NaN, Infinity, -Infinity, '0.5', null, undefined]) {
    assert.throws(() => interpolateParams(target, bad), RangeError, String(bad));
  }
});

// ---------------------------------------------------------------------------
// resolveKey
// ---------------------------------------------------------------------------

test('resolveKey: 성공 시 키 컬러/스필 채널/보간 파라미터 반환', () => {
  const res = resolveKey(validClip({ intensity: 0.5 }));
  assert.equal(res.ok, true);
  assert.equal(res.keyColor, '#00FF00');
  assert.equal(res.spillChannel, 'G');
  assert.deepEqual(res.params, { similarity: 0.09, blend: 0.06, despill: 0.25 });
});

test('resolveKey: blue 프리셋 및 keyColor 오버라이드', () => {
  const blue = resolveKey(validClip({ preset: 'blue', intensity: 1 }));
  assert.equal(blue.ok, true);
  assert.equal(blue.spillChannel, 'B');

  const red = resolveKey(validClip({ overrides: { keyColor: '#ff0000' }, intensity: 1 }));
  assert.equal(red.ok, true);
  assert.equal(red.keyColor, '#FF0000');
  assert.equal(red.spillChannel, 'R');
});

test('resolveKey: intensity 0 이면 파라미터 중립', () => {
  const res = resolveKey(validClip({ intensity: 0 }));
  assert.equal(res.ok, true);
  assert.deepEqual(res.params, { ...NEUTRAL_PARAMS });
});

test('resolveKey: 검증 실패 시 ok:false + errors', () => {
  const res = resolveKey(validClip({ intensity: 3 }));
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.code === 'INTENSITY_OUT_OF_RANGE'));
});

// ---------------------------------------------------------------------------
// buildFilters / buildClipPlan
// ---------------------------------------------------------------------------

test('buildFilters: 중립 파라미터면 빈 배열', () => {
  assert.deepEqual(buildFilters({ similarity: 0, blend: 0, despill: 0 }, '#00FF00'), []);
  assert.deepEqual(buildFilters(NEUTRAL_PARAMS, '#00FF00'), []);
});

test('buildFilters: green 프리셋 필터 체인(chromakey -> despill 순서)', () => {
  const filters = buildFilters({ similarity: 0.18, blend: 0.12, despill: 0.5 }, '#00FF00');
  assert.deepEqual(filters, [
    'chromakey=color=0x00FF00:similarity=0.18:blend=0.12:yuv=0',
    'colorchannelmixer=gg=0.5:gr=0.25:gb=0.25',
  ]);
});

test('buildFilters: blue 프리셋 스필 채널 매핑', () => {
  const filters = buildFilters({ similarity: 0.2, blend: 0.12, despill: 0.5 }, '#0000FF');
  assert.deepEqual(filters, [
    'chromakey=color=0x0000FF:similarity=0.2:blend=0.12:yuv=0',
    'colorchannelmixer=bb=0.5:br=0.25:bg=0.25',
  ]);
});

test('buildFilters: red 키 컬러 스필 채널 매핑', () => {
  const filters = buildFilters({ similarity: 0.2, blend: 0.1, despill: 0.5 }, '#FF0000');
  assert.deepEqual(filters, [
    'chromakey=color=0xFF0000:similarity=0.2:blend=0.1:yuv=0',
    'colorchannelmixer=rr=0.5:rg=0.25:rb=0.25',
  ]);
});

test('buildFilters: despill 1 경계 -> 대상 채널 0, 나머지 0.5', () => {
  const filters = buildFilters({ similarity: 0.2, blend: 0.1, despill: 1 }, '#00FF00');
  assert.equal(filters[1], 'colorchannelmixer=gg=0:gr=0.5:gb=0.5');
});

test('buildFilters: similarity/blend 0 이면 chromakey 생략, despill 만 생성', () => {
  const filters = buildFilters({ similarity: 0, blend: 0, despill: 0.4 }, '#00FF00');
  assert.deepEqual(filters, ['colorchannelmixer=gg=0.6:gr=0.2:gb=0.2']);
});

test('buildFilters: despill 0 이면 chromakey 만 생성', () => {
  const filters = buildFilters({ similarity: 0.3, blend: 0, despill: 0 }, '#00FF00');
  assert.deepEqual(filters, ['chromakey=color=0x00FF00:similarity=0.3:blend=0:yuv=0']);
});

test('buildFilters: similarity 1 / blend 1 경계값 포함', () => {
  const filters = buildFilters({ similarity: 1, blend: 1, despill: 0 }, '#00FF00');
  assert.deepEqual(filters, ['chromakey=color=0x00FF00:similarity=1:blend=1:yuv=0']);
});

test('buildFilters: 범위 밖 값은 0..1 로 clamp', () => {
  const filters = buildFilters({ similarity: 5, blend: -2, despill: 3 }, '#00FF00');
  assert.deepEqual(filters, [
    'chromakey=color=0x00FF00:similarity=1:blend=0:yuv=0',
    'colorchannelmixer=gg=0:gr=0.5:gb=0.5',
  ]);
});

test('buildFilters: 비중립인데 keyColor 가 잘못되면 TypeError', () => {
  assert.throws(
    () => buildFilters({ similarity: 0.2, blend: 0.1, despill: 0 }, 'bad'),
    TypeError,
  );
  assert.throws(
    () => buildFilters({ similarity: 0, blend: 0, despill: 0.2 }, null),
    TypeError,
  );
});

test('buildClipPlan: green 프리셋 intensity 1 전체 계획', () => {
  const plan = buildClipPlan(validClip());
  assert.equal(plan.ok, true);
  assert.equal(plan.clipId, 'clip-1');
  assert.equal(plan.preset, 'green');
  assert.equal(plan.intensity, 1);
  assert.equal(plan.keyColor, '#00FF00');
  assert.equal(plan.spillChannel, 'G');
  assert.deepEqual(plan.params, { similarity: 0.18, blend: 0.12, despill: 0.5 });
  assert.deepEqual(plan.filters, [
    'chromakey=color=0x00FF00:similarity=0.18:blend=0.12:yuv=0',
    'colorchannelmixer=gg=0.5:gr=0.25:gb=0.25',
  ]);
  assert.equal(
    plan.filterChain,
    'chromakey=color=0x00FF00:similarity=0.18:blend=0.12:yuv=0,colorchannelmixer=gg=0.5:gr=0.25:gb=0.25',
  );
  assert.equal(plan.isNeutral, false);
});

test('buildClipPlan: intensity 0.5 보간 계획', () => {
  const plan = buildClipPlan(validClip({ intensity: 0.5 }));
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.params, { similarity: 0.09, blend: 0.06, despill: 0.25 });
  assert.equal(
    plan.filterChain,
    'chromakey=color=0x00FF00:similarity=0.09:blend=0.06:yuv=0,colorchannelmixer=gg=0.75:gr=0.125:gb=0.125',
  );
});

test('buildClipPlan: intensity 0 은 중립(빈 필터 체인)', () => {
  const plan = buildClipPlan(validClip({ intensity: 0 }));
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.params, { ...NEUTRAL_PARAMS });
  assert.deepEqual(plan.filters, []);
  assert.equal(plan.filterChain, '');
  assert.equal(plan.isNeutral, true);
});

test('buildClipPlan: blue 프리셋 및 오버라이드 반영', () => {
  const plan = buildClipPlan(
    validClip({
      preset: 'blue',
      intensity: 1,
      overrides: { keyColor: '#ff0000', similarity: 0.4, blend: 0, despill: 0 },
    }),
  );
  assert.equal(plan.ok, true);
  assert.equal(plan.keyColor, '#FF0000');
  assert.equal(plan.spillChannel, 'R');
  assert.deepEqual(plan.filters, ['chromakey=color=0xFF0000:similarity=0.4:blend=0:yuv=0']);
  assert.equal(plan.isNeutral, false);
});

test('buildClipPlan: 검증 실패 시 ok:false + errors', () => {
  const plan = buildClipPlan(validClip({ preset: 'nope' }));
  assert.equal(plan.ok, false);
  assert.ok(plan.errors.some((e) => e.code === 'UNKNOWN_PRESET'));
  assert.equal(Object.hasOwn(plan, 'filterChain'), false);
});

test('buildClipPlan: 결정적이고 입력을 변형하지 않는다', () => {
  const clip = validClip({ intensity: 0.75, overrides: { despill: 0.8 } });
  const snapshot = structuredClone(clip);
  const a = buildClipPlan(clip);
  const b = buildClipPlan(clip);
  assert.deepEqual(a, b);
  assert.deepEqual(clip, snapshot);
});

// ---------------------------------------------------------------------------
// buildRenderPlan
// ---------------------------------------------------------------------------

test('buildRenderPlan: 빈 배열', () => {
  const res = buildRenderPlan([]);
  assert.equal(res.ok, true);
  assert.deepEqual(res.errors, []);
  assert.deepEqual(res.clips, []);
  assert.deepEqual(res.summary, { total: 0, valid: 0, invalid: 0, neutral: 0, keyed: 0 });
});

test('buildRenderPlan: 비배열 입력은 예외 없이 오류 반환', () => {
  for (const bad of [null, undefined, 'clips', 3, {}]) {
    const res = buildRenderPlan(bad);
    assert.equal(res.ok, false);
    assert.equal(res.errors[0].code, 'INVALID_CLIPS');
    assert.deepEqual(res.clips, []);
    assert.deepEqual(res.summary, { total: 0, valid: 0, invalid: 0, neutral: 0, keyed: 0 });
  }
});

test('buildRenderPlan: 정상/중립/무효/중복 클립 집계', () => {
  const clips = [
    validClip({ clipId: 'a', intensity: 1 }),
    validClip({ clipId: 'b', preset: 'blue', intensity: 0 }),
    validClip({ clipId: 'c', intensity: 0.5 }),
    validClip({ clipId: 'a', intensity: 1 }), // 중복
    validClip({ clipId: '', intensity: 1 }), // 무효
  ];
  const res = buildRenderPlan(clips);
  assert.equal(res.ok, false);
  assert.equal(res.clips.length, 5);
  assert.equal(res.clips[0].ok, true);
  assert.equal(res.clips[0].isNeutral, false);
  assert.equal(res.clips[1].ok, true);
  assert.equal(res.clips[1].isNeutral, true);
  assert.equal(res.clips[2].ok, true);
  assert.equal(res.clips[2].isNeutral, false);
  assert.equal(res.clips[3].ok, false);
  assert.equal(res.clips[3].errors[0].code, 'DUPLICATE_CLIP_ID');
  assert.equal(res.clips[4].ok, false);
  assert.equal(res.clips[4].errors[0].code, 'INVALID_CLIP_ID');

  assert.deepEqual(res.summary, { total: 5, valid: 3, invalid: 2, neutral: 1, keyed: 2 });
  assert.ok(res.errors.some((e) => e.code === 'DUPLICATE_CLIP_ID' && e.index === 3 && e.clipId === 'a'));
  assert.ok(res.errors.some((e) => e.code === 'INVALID_CLIP_ID' && e.index === 4));
});

test('buildRenderPlan: 희소 배열 빈 슬롯 처리', () => {
  const clips = new Array(3);
  clips[0] = validClip({ clipId: 'x' });
  clips[2] = validClip({ clipId: 'y', intensity: 0 });
  const res = buildRenderPlan(clips);
  assert.equal(res.ok, false);
  assert.equal(res.clips.length, 3);
  assert.equal(res.clips[1].ok, false);
  assert.equal(res.clips[1].clipId, null);
  assert.equal(res.clips[1].errors[0].code, 'MISSING_CLIP');
  assert.deepEqual(res.summary, { total: 3, valid: 2, invalid: 1, neutral: 1, keyed: 1 });
  assert.ok(res.errors.some((e) => e.code === 'MISSING_CLIP' && e.index === 1));
});

test('buildRenderPlan: 원시값/null 항목도 예외 없이 무효 처리', () => {
  const res = buildRenderPlan([null, 42, 'clip', [], validClip({ clipId: 'ok' })]);
  assert.equal(res.ok, false);
  assert.equal(res.summary.total, 5);
  assert.equal(res.summary.valid, 1);
  assert.equal(res.summary.invalid, 4);
  assert.ok(res.clips.slice(0, 4).every((c) => c.ok === false && c.clipId === null));
  assert.ok(res.clips.slice(0, 4).every((c) => c.errors[0].code === 'INVALID_CLIP'));
});

test('buildRenderPlan: 전부 정상이면 ok:true, 오류 없음', () => {
  const res = buildRenderPlan([
    validClip({ clipId: 'one' }),
    validClip({ clipId: 'two', preset: 'blue', intensity: 0 }),
  ]);
  assert.equal(res.ok, true);
  assert.deepEqual(res.errors, []);
  assert.deepEqual(res.summary, { total: 2, valid: 2, invalid: 0, neutral: 1, keyed: 1 });
  assert.ok(res.clips.every((c) => typeof c.filterChain === 'string'));
});

test('buildRenderPlan: 입력 배열/클립을 변형하지 않는다', () => {
  const clips = [
    validClip({ clipId: 'a', intensity: 0.5 }),
    validClip({ clipId: 'b', overrides: { keyColor: '#0000FF' } }),
  ];
  const snapshot = structuredClone(clips);
  buildRenderPlan(clips);
  assert.deepEqual(clips, snapshot);
});
