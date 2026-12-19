import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PROPERTY_DEFINITIONS,
  PROPERTY_KEYS,
  getPropertyDefinition,
  parseNumericInput,
  normalizePropertyValue,
  roundToDecimals,
  formatNumber,
  formatPropertyValue,
  valueToSlider,
  sliderToValue,
  applyPropertyPatch,
  planPropertyTransaction,
  revertPropertyTransaction,
  summarizeSelection,
  planBulkPropertyTransaction,
} from '../src/modules/inspector-property-ui.mjs';

test('속성 정의: 위치·크기·회전·불투명도·볼륨 7개 키와 필수 메타데이터', () => {
  assert.deepEqual(PROPERTY_KEYS, ['x', 'y', 'width', 'height', 'rotation', 'opacity', 'volume']);
  for (const key of PROPERTY_KEYS) {
    const def = PROPERTY_DEFINITIONS[key];
    assert.equal(def.key, key);
    assert.equal(typeof def.label, 'string');
    assert.equal(typeof def.unit, 'string');
    assert.equal(typeof def.min, 'number');
    assert.equal(typeof def.max, 'number');
    assert.ok(def.max >= def.min);
    assert.ok(def.default >= def.min && def.default <= def.max);
    assert.ok(def.step > 0);
    assert.ok(Number.isInteger(def.decimals) && def.decimals >= 0);
    assert.ok(def.scale === 'linear' || def.scale === 'log');
  }
  assert.ok(Object.isFrozen(PROPERTY_DEFINITIONS));
  assert.ok(Object.isFrozen(PROPERTY_DEFINITIONS.opacity));
});

test('getPropertyDefinition: 알려진 키 반환, 미지 키는 null', () => {
  assert.equal(getPropertyDefinition('opacity').unit, '%');
  assert.equal(getPropertyDefinition('volume').max, 200);
  assert.equal(getPropertyDefinition('nope'), null);
  assert.equal(getPropertyDefinition(null), null);
});

test('정규화: 범위 클램프와 보정 플래그', () => {
  const high = normalizePropertyValue('x', 99999);
  assert.equal(high.ok, true);
  assert.equal(high.value, 10000);
  assert.equal(high.clamped, true);

  const low = normalizePropertyValue('y', -99999);
  assert.equal(low.value, -10000);
  assert.equal(low.clamped, true);

  const width = normalizePropertyValue('width', 0);
  assert.equal(width.value, 1);
  assert.equal(width.clamped, true);

  const normal = normalizePropertyValue('rotation', 45);
  assert.equal(normal.value, 45);
  assert.equal(normal.clamped, false);
});

test('정규화: 소수 자리 결정적 반올림과 -0 정규화', () => {
  assert.equal(normalizePropertyValue('x', 12.3456).value, 12.35);
  assert.equal(normalizePropertyValue('rotation', -12.345).value, -12.35);
  assert.equal(normalizePropertyValue('opacity', 50.04).value, 50);
  assert.equal(normalizePropertyValue('volume', 12.36).value, 12.4);
  const zero = normalizePropertyValue('x', -0.001).value;
  assert.equal(zero, 0);
  assert.equal(Object.is(zero, -0), false);
});

test('정규화: 빈 입력·NaN·Infinity·비숫자 방어', () => {
  for (const input of [undefined, null, '', '   ']) {
    const res = normalizePropertyValue('x', input);
    assert.equal(res.ok, false);
    assert.equal(res.value, null);
    assert.equal(res.code, '빈_입력');
  }
  for (const input of [NaN, Infinity, -Infinity, 'abc', true, {}, []]) {
    const res = normalizePropertyValue('x', input);
    assert.equal(res.ok, false);
    assert.equal(res.value, null);
    assert.equal(res.code, '숫자_아님');
  }
});

test('정규화: 단위 접미사 허용 및 단위 불일치 오류', () => {
  const px = normalizePropertyValue('x', '120 px');
  assert.equal(px.ok, true);
  assert.equal(px.value, 120);
  assert.equal(px.unit, 'px');

  const pct = normalizePropertyValue('opacity', '50%');
  assert.equal(pct.ok, true);
  assert.equal(pct.value, 50);

  const deg = normalizePropertyValue('rotation', '45deg');
  assert.equal(deg.ok, true);
  assert.equal(deg.value, 45);
  assert.equal(deg.unit, '°');

  const degreeSymbol = normalizePropertyValue('rotation', '-90°');
  assert.equal(degreeSymbol.value, -90);

  const mismatch = normalizePropertyValue('x', '50%');
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.code, '단위_불일치');

  const mismatch2 = normalizePropertyValue('opacity', '50px');
  assert.equal(mismatch2.ok, false);
  assert.equal(mismatch2.code, '단위_불일치');
});

test('parseNumericInput: 단위/퍼센트/공백/지수 표기 파싱', () => {
  assert.deepEqual(parseNumericInput('50%'), {
    ok: true,
    value: 50,
    unit: '%',
    explicitUnit: true,
    percent: true,
    raw: '50%',
  });
  const dot = parseNumericInput(' .5 ');
  assert.equal(dot.ok, true);
  assert.equal(dot.value, 0.5);
  assert.equal(dot.unit, null);

  const exp = parseNumericInput('1e2px');
  assert.equal(exp.ok, true);
  assert.equal(exp.value, 100);
  assert.equal(exp.unit, 'px');

  const deg = parseNumericInput('  -3.5 degrees ');
  assert.equal(deg.ok, true);
  assert.equal(deg.value, -3.5);
  assert.equal(deg.unit, '°');

  const bad = parseNumericInput('12abc');
  assert.equal(bad.ok, false);
  assert.equal(bad.code, '숫자_아님');

  const unknownDef = parseNumericInput('10', 'nope');
  assert.equal(unknownDef.ok, false);
  assert.equal(unknownDef.code, '알수_없는_속성');
});

test('roundToDecimals: 0.5 먼 쪽 반올림과 결정성', () => {
  assert.equal(roundToDecimals(12.3456, 2), 12.35);
  assert.equal(roundToDecimals(-12.345, 2), -12.35);
  assert.equal(roundToDecimals(2.5, 0), 3);
  assert.equal(roundToDecimals(-2.5, 0), -3);
  assert.equal(roundToDecimals(1.005, 2), 1.01);
  const negZero = roundToDecimals(-0.0001, 2);
  assert.equal(negZero, 0);
  assert.equal(Object.is(negZero, -0), false);
  assert.equal(roundToDecimals(NaN, 2), null);
});

test('formatNumber/formatPropertyValue: 단위 표기와 0 제거', () => {
  assert.equal(formatNumber(12.5, 2), '12.5');
  assert.equal(formatNumber(12, 2), '12');
  assert.equal(formatNumber(12.5, 2, { trimTrailingZeros: false }), '12.50');
  assert.equal(formatNumber(-0.0001, 2), '0');

  assert.equal(formatPropertyValue('x', 120.5), '120.5 px');
  assert.equal(formatPropertyValue('x', 120), '120 px');
  assert.equal(formatPropertyValue('opacity', 50), '50%');
  assert.equal(formatPropertyValue('rotation', -45), '-45°');
  assert.equal(formatPropertyValue('opacity', 50.04), '50%');
  assert.equal(formatPropertyValue('volume', 100, { withUnit: false }), '100');
  assert.equal(formatPropertyValue('x', ''), '');
  assert.equal(formatPropertyValue('nope', 10), '');
});

test('슬라이더 선형 변환: 0..1 위치와 값 왕복 및 클램프', () => {
  assert.equal(valueToSlider(50, 'opacity'), 0.5);
  assert.equal(valueToSlider(0, 'opacity'), 0);
  assert.equal(valueToSlider(150, 'opacity'), 1);
  assert.equal(valueToSlider(-50, 'opacity'), 0);
  assert.equal(valueToSlider(NaN, 'opacity'), 0);

  assert.equal(sliderToValue(0.5, 'opacity'), 50);
  assert.equal(sliderToValue(0, 'opacity'), 0);
  assert.equal(sliderToValue(1, 'opacity'), 100);
  assert.equal(sliderToValue(-1, 'opacity'), 0);
  assert.equal(sliderToValue(2, 'opacity'), 100);
  assert.equal(sliderToValue(NaN, 'opacity'), 0);

  assert.equal(valueToSlider(0, 'x'), 0.5);
  assert.equal(sliderToValue(0.5, 'x'), 0);
  assert.equal(sliderToValue(0.333, 'opacity'), 33.3);
  assert.equal(sliderToValue(0.333, 'opacity', { snapToStep: true }), 33);
});

test('슬라이더 로그 변환: min > 0 및 min <= 0(log1p) 왕복', () => {
  const logDef = { min: 1, max: 1000, scale: 'log', decimals: 4 };
  assert.ok(Math.abs(valueToSlider(10, logDef) - 1 / 3) < 1e-5);
  assert.equal(valueToSlider(1, logDef), 0);
  assert.equal(valueToSlider(1000, logDef), 1);
  assert.ok(Math.abs(sliderToValue(1 / 3, logDef) - 10) < 1e-3);
  assert.ok(Math.abs(sliderToValue(0.5, logDef) - Math.sqrt(1000)) < 1e-3);
  const roundTrip = sliderToValue(valueToSlider(250, logDef), logDef);
  assert.ok(Math.abs(roundTrip - 250) < 0.1);

  const zeroBased = { min: 0, max: 200, scale: 'log', decimals: 2 };
  assert.equal(valueToSlider(0, zeroBased), 0);
  assert.equal(valueToSlider(200, zeroBased), 1);
  const back = sliderToValue(valueToSlider(100, zeroBased), zeroBased);
  assert.ok(Math.abs(back - 100) < 0.1);
});

test('슬라이더: 미지 속성 키는 RangeError', () => {
  assert.throws(() => valueToSlider(1, 'nope'), RangeError);
  assert.throws(() => sliderToValue(0.5, 'nope'), RangeError);
  assert.throws(() => valueToSlider(1, null), TypeError);
});

test('트랜잭션: 여러 속성 동시 수정, 패치/이전값 스냅샷/다음값', () => {
  const current = { x: 10, y: 20, opacity: 80 };
  const before = JSON.stringify(current);
  const tx = planPropertyTransaction(current, { opacity: '50%', x: '100px' });

  assert.equal(tx.ok, true);
  assert.equal(tx.status, '통과');
  assert.deepEqual(tx.patch, { x: 100, opacity: 50 });
  assert.deepEqual(tx.previousValues, { x: 10, opacity: 80 });
  assert.deepEqual(tx.nextValues, { x: 100, y: 20, opacity: 50 });
  assert.equal(tx.partial, false);
  assert.equal(JSON.stringify(current), before);
});

test('트랜잭션: 범위 보정은 경고와 함께 적용 가능', () => {
  const tx = planPropertyTransaction({ opacity: 100 }, { opacity: 150, rotation: '999deg' });
  assert.equal(tx.ok, true);
  assert.equal(tx.status, '경고');
  assert.deepEqual(tx.patch, { rotation: 360, opacity: 100 });
  assert.deepEqual(tx.reasonCodes, ['범위_보정']);
  assert.equal(tx.issues.length, 2);
  assert.ok(tx.issues.every((issue) => issue.level === '경고' && issue.code === '범위_보정'));
  assert.equal(tx.previousValues.rotation, 0);
  assert.equal(tx.previousValues.opacity, 100);
});

test('트랜잭션: 일부 오류 시 유효 속성만 패치하고 partial 표시', () => {
  const tx = planPropertyTransaction({ x: 5, y: 6 }, { x: '', y: 7, nope: 1 });
  assert.equal(tx.ok, false);
  assert.equal(tx.status, '오류');
  assert.equal(tx.partial, true);
  assert.deepEqual(tx.patch, { y: 7 });
  assert.deepEqual(tx.previousValues, { y: 6 });
  assert.deepEqual(tx.nextValues, { x: 5, y: 7 });
  assert.ok(tx.reasonCodes.includes('빈_입력'));
  assert.ok(tx.reasonCodes.includes('알수_없는_속성'));
  assert.equal(tx.changes.find((c) => c.key === 'x').ok, false);
  assert.equal(tx.changes.find((c) => c.key === 'y').value, 7);
});

test('트랜잭션: 빈 변경/잘못된 변경 형식 오류', () => {
  const emptyObj = planPropertyTransaction({}, {});
  assert.equal(emptyObj.ok, false);
  assert.equal(emptyObj.status, '오류');
  assert.deepEqual(emptyObj.reasonCodes, ['빈_변경']);

  const emptyNull = planPropertyTransaction({}, null);
  assert.equal(emptyNull.ok, false);
  assert.deepEqual(emptyNull.reasonCodes, ['빈_변경']);

  const badType = planPropertyTransaction({}, 'x=1');
  assert.equal(badType.ok, false);
  assert.deepEqual(badType.reasonCodes, ['변경_형식_오류']);
});

test('트랜잭션: 배열 변경 목록과 형식 오류 항목 처리', () => {
  const tx = planPropertyTransaction({}, [
    { key: 'rotation', value: '90deg' },
    { property: 'x', input: '5px' },
    { key: 'y' },
    'bad',
  ]);
  assert.equal(tx.ok, false);
  assert.deepEqual(tx.patch, { x: 5, rotation: 90 });
  assert.equal(tx.previousValues.x, 0);
  assert.equal(tx.previousValues.rotation, 0);
  assert.deepEqual(tx.changes.map((c) => c.key), ['x', 'rotation']);
  assert.equal(tx.issues.filter((i) => i.code === '변경_형식_오류').length, 2);
});

test('트랜잭션: 알 수 없는 속성만 있으면 패치가 비고 원본은 유지', () => {
  const current = { x: 3 };
  const tx = planPropertyTransaction(current, { nope: 1 });
  assert.equal(tx.ok, false);
  assert.deepEqual(tx.patch, {});
  assert.deepEqual(tx.previousValues, {});
  assert.deepEqual(tx.nextValues, { x: 3 });
  assert.equal(tx.partial, false);
  assert.deepEqual(tx.reasonCodes, ['알수_없는_속성']);
});

test('트랜잭션: 입력 순서와 무관하게 패치/변경/이슈 순서 결정적', () => {
  const a = planPropertyTransaction({}, { opacity: 40, x: 10, rotation: 30 });
  const b = planPropertyTransaction({}, { rotation: 30, opacity: 40, x: 10 });
  assert.deepEqual(a.patch, b.patch);
  assert.deepEqual(a.changes, b.changes);
  assert.deepEqual(a.issues, b.issues);
  assert.deepEqual(a.reasonCodes, b.reasonCodes);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.deepEqual(Object.keys(a.patch), ['x', 'rotation', 'opacity']);
});

test('되돌리기: previousValues 스냅샷으로 원래 값 복원', () => {
  const original = { x: 10, y: 20, opacity: 80 };
  const tx = planPropertyTransaction(original, { x: 99, opacity: 30 });
  const reverted = revertPropertyTransaction(tx.nextValues, tx);
  assert.equal(reverted.ok, true);
  assert.deepEqual(reverted.patch, { x: 10, opacity: 80 });
  assert.deepEqual(reverted.nextValues, original);

  const missing = revertPropertyTransaction({ x: 1 }, {});
  assert.equal(missing.ok, false);
  assert.deepEqual(missing.reasonCodes, ['빈_트랜잭션']);
  assert.equal(missing.issues[0].code, '빈_트랜잭션');
});

test('applyPropertyPatch: 원본 불변 병합', () => {
  const current = { x: 1, y: 2 };
  const next = applyPropertyPatch(current, { y: 9, opacity: 50 });
  assert.deepEqual(next, { x: 1, y: 9, opacity: 50 });
  assert.deepEqual(current, { x: 1, y: 2 });
});

test('다중 선택: 공통값과 혼합값(mixed) 판정', () => {
  const selection = [
    { id: 'a', values: { x: 10, y: 20, width: 100, height: 50, rotation: 0, opacity: 100, volume: 100 } },
    { id: 'b', values: { x: 10, y: 30, width: 100, height: 50, rotation: 0, opacity: 50, volume: 100 } },
  ];
  const summary = summarizeSelection(selection);
  assert.equal(summary.ok, true);
  assert.equal(summary.status, '혼합');
  assert.equal(summary.count, 2);
  assert.equal(summary.hasMixed, true);
  assert.deepEqual(summary.mixedKeys, ['y', 'opacity']);

  assert.equal(summary.properties.x.status, '공통');
  assert.equal(summary.properties.x.value, 10);
  assert.equal(summary.properties.x.display, '10 px');
  assert.equal(summary.properties.opacity.status, '혼합');
  assert.equal(summary.properties.opacity.value, null);
  assert.equal(summary.properties.opacity.display, '혼합');
  assert.deepEqual(summary.properties.opacity.values, [100, 50]);
  assert.deepEqual(summary.commonValues, { x: 10, width: 100, height: 50, rotation: 0, volume: 100 });
});

test('다중 선택: 단일 선택은 전부 공통, 누락/오류 값은 기본값 사용', () => {
  const single = summarizeSelection([{ id: 'only', values: { x: 5 } }]);
  assert.equal(single.status, '공통');
  assert.equal(single.hasMixed, false);
  assert.deepEqual(single.mixedKeys, []);
  assert.equal(single.properties.x.value, 5);
  assert.equal(single.properties.opacity.value, 100);
  assert.equal(single.properties.width.value, 100);

  const fallback = summarizeSelection([{}, { x: 0, opacity: 'oops' }]);
  assert.equal(fallback.status, '공통');
  assert.equal(fallback.properties.x.value, 0);
  assert.equal(fallback.properties.opacity.value, 100);
});

test('다중 선택: 래퍼 없는 값 객체 배열과 빈/잘못된 선택 오류', () => {
  const plain = summarizeSelection([{ x: 1 }, { x: 2 }]);
  assert.equal(plain.ok, true);
  assert.deepEqual(plain.mixedKeys, ['x']);

  const empty = summarizeSelection([]);
  assert.equal(empty.ok, false);
  assert.equal(empty.status, '오류');
  assert.deepEqual(empty.reasonCodes, ['빈_선택']);
  assert.deepEqual(empty.properties, {});

  const bad = summarizeSelection('nope');
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.reasonCodes, ['선택_목록_오류']);

  const badItem = summarizeSelection([null, { x: 1 }]);
  assert.equal(badItem.ok, false);
  assert.deepEqual(badItem.reasonCodes, ['선택_항목_오류']);
});

test('다중 선택 일괄 적용: 공통 패치와 항목별 이전값/다음값', () => {
  const selection = [
    { id: 'a', values: { x: 10, opacity: 100 } },
    { id: 'b', values: { x: 20, opacity: 50 } },
  ];
  const before = JSON.stringify(selection);
  const tx = planBulkPropertyTransaction(selection, { x: '30px', opacity: 75 });

  assert.equal(tx.ok, true);
  assert.equal(tx.status, '통과');
  assert.deepEqual(tx.patch, { x: 30, opacity: 75 });
  assert.equal(tx.perItem.length, 2);
  assert.equal(tx.perItem[0].id, 'a');
  assert.deepEqual(tx.perItem[0].previousValues, { x: 10, opacity: 100 });
  assert.deepEqual(tx.perItem[0].nextValues, { x: 30, opacity: 75 });
  assert.equal(tx.perItem[1].id, 'b');
  assert.deepEqual(tx.perItem[1].previousValues, { x: 20, opacity: 50 });
  assert.deepEqual(tx.perItem[1].nextValues, { x: 30, opacity: 75 });

  assert.equal(tx.summary.hasMixed, true);
  assert.ok(tx.summary.mixedKeys.includes('x'));
  assert.ok(tx.summary.mixedKeys.includes('opacity'));
  assert.equal(JSON.stringify(selection), before);
});

test('다중 선택 일괄 적용: 래퍼 없는 배열, 범위 보정 경고, 부분 패치', () => {
  const plain = planBulkPropertyTransaction([{ x: 1 }, { x: 2 }], { x: 5 });
  assert.equal(plain.ok, true);
  assert.deepEqual(plain.perItem.map((item) => item.id), ['clip-1', 'clip-2']);
  assert.deepEqual(plain.perItem[1].nextValues, { x: 5 });

  const warned = planBulkPropertyTransaction([{ volume: 100 }], { volume: 999 });
  assert.equal(warned.ok, true);
  assert.equal(warned.status, '경고');
  assert.deepEqual(warned.patch, { volume: 200 });
  assert.deepEqual(warned.reasonCodes, ['범위_보정']);

  const partial = planBulkPropertyTransaction(
    [{ id: 'a', values: { y: 1 } }],
    { x: '', y: 4 }
  );
  assert.equal(partial.ok, false);
  assert.equal(partial.status, '오류');
  assert.deepEqual(partial.patch, { y: 4 });
  assert.deepEqual(partial.perItem[0].nextValues, { y: 4 });
  assert.deepEqual(partial.perItem[0].previousValues, { y: 1 });
  assert.ok(partial.reasonCodes.includes('빈_입력'));
});

test('다중 선택 일괄 적용: 빈 선택/잘못된 선택 목록 오류', () => {
  const empty = planBulkPropertyTransaction([], { x: 1 });
  assert.equal(empty.ok, false);
  assert.equal(empty.status, '오류');
  assert.ok(empty.reasonCodes.includes('빈_선택'));
  assert.equal(empty.perItem.length, 0);
  assert.deepEqual(empty.patch, { x: 1 });

  const bad = planBulkPropertyTransaction('nope', { x: 1 });
  assert.equal(bad.ok, false);
  assert.ok(bad.reasonCodes.includes('선택_목록_오류'));
});

test('순수성: 정규화/요약 함수가 입력을 변경하지 않는다', () => {
  const input = { x: '10px', opacity: 50 };
  const snapshot = JSON.stringify(input);
  normalizePropertyValue('x', '5px');
  summarizeSelection([{ id: 'a', values: input }]);
  planPropertyTransaction({}, input);
  assert.equal(JSON.stringify(input), snapshot);
});
