import test from 'node:test';
import assert from 'node:assert/strict';
import * as m from '../src/modules/text-shadow-outline-ui.mjs';
const baseStyle = () => ({
  shadow: { offsetX: 2, offsetY: 2, blur: 4, opacity: 0.6, color: '#000000' },
  outline: { width: 2, color: '#000000' },
});
const items = () => [
  { id: 't1', kind: 'text', style: baseStyle() },
  { id: 's1', kind: 'subtitle', style: baseStyle() },
  { id: 'v1', kind: 'video', style: baseStyle() },
  { id: 't2', kind: 'text', locked: true, style: baseStyle() },
];
test('normalizeColor: 3/6/8자리 소문자 정규화와 잘못된 값', () => {
  assert.equal(m.normalizeColor('#ABC'), '#aabbcc');
  assert.equal(m.normalizeColor(' #A1B2C3 '), '#a1b2c3');
  assert.equal(m.normalizeColor('#A1B2C3FF'), '#a1b2c3ff');
  assert.equal(m.normalizeColor('red'), null);
  assert.equal(m.normalizeColor('#12345'), null);
  assert.equal(m.normalizeColor(null), null);
});
test('validateStyle: 기본/경계값(투명도 0, 두께 0) 통과', () => {
  assert.deepEqual(m.validateStyle(baseStyle()), []);
  const edge = baseStyle();
  edge.shadow.opacity = 0;
  edge.outline.width = 0;
  assert.deepEqual(m.validateStyle(edge), []);
});
test('validateStyle: 범위 초과·잘못된 색상·누락 검출', () => {
  const s = baseStyle();
  s.shadow.blur = 99;
  s.shadow.color = 'black';
  s.outline.width = -1;
  delete s.outline.color;
  const errs = m.validateStyle(s);
  const has = (field, code) => errs.some((e) => e.field === field && e.code === code);
  assert.ok(has('shadow.blur', 'out_of_range'));
  assert.ok(has('shadow.color', 'invalid_color'));
  assert.ok(has('outline.width', 'out_of_range'));
  assert.ok(has('outline.color', 'missing_field'));
});
test('normalizeStyle: 클램프·색상 보정·부분 입력 기본값', () => {
  const { style, errors } = m.normalizeStyle({
    shadow: { offsetX: -999, blur: -5, opacity: 2, color: 'nope' },
    outline: { width: 999, color: '#FFF' },
  });
  assert.equal(style.shadow.offsetX, -50);
  assert.equal(style.shadow.blur, 0);
  assert.equal(style.shadow.opacity, 1);
  assert.equal(style.shadow.offsetY, 2);
  assert.equal(style.shadow.color, '#000000');
  assert.equal(style.outline.width, 20);
  assert.equal(style.outline.color, '#ffffff');
  assert.ok(errors.some((e) => e.field === 'shadow.color' && e.code === 'invalid_color'));
  assert.deepEqual(m.normalizeStyle().style, baseStyle());
});
test('applyShadowPreset: 약하게/보통/강하게 적용, 외곽선·색상 유지', () => {
  const custom = baseStyle();
  custom.shadow.color = '#112233';
  custom.outline = { width: 5, color: '#ffffff' };
  for (const [id, shadow] of Object.entries(m.SHADOW_PRESETS)) {
    const res = m.applyShadowPreset(custom, id);
    assert.equal(res.ok, true);
    assert.equal(res.style.shadow.offsetX, shadow.shadow.offsetX);
    assert.equal(res.style.shadow.opacity, shadow.shadow.opacity);
    assert.equal(res.style.shadow.color, '#112233');
    assert.deepEqual(res.style.outline, { width: 5, color: '#ffffff' });
  }
  assert.equal(m.applyShadowPreset(custom, 'unknown').ok, false);
  assert.equal(m.listShadowPresets().length, 3);
  assert.notEqual(m.listShadowPresets()[0].shadow, m.SHADOW_PRESETS.weak.shadow);
});
test('외곽선 비율 환산: 왕복·클램프·글자 크기 보정', () => {
  assert.equal(m.outlineWidthToRatio(4, 100), 0.04);
  assert.equal(m.outlineRatioToWidth(0.04, 100), 4);
  assert.equal(m.outlineWidthToRatio(20, 8), 0.25);
  assert.equal(m.outlineWidthToRatio(0, 48), 0);
  assert.equal(m.outlineRatioToWidth(0, 48), 0);
  assert.equal(m.outlineRatioToWidth(0.5, 200), 20);
  assert.equal(m.outlineWidthToRatio(2, NaN), 0.0417);
});
test('상대 휘도와 명도 대비', () => {
  assert.equal(m.relativeLuminance('#000000'), 0);
  assert.equal(m.relativeLuminance('#ffffff'), 1);
  assert.equal(m.relativeLuminance('bad'), null);
  assert.equal(m.contrastRatio('#ffffff', '#000000'), 21);
  assert.equal(m.contrastRatio('#777777', '#777777'), 1);
  assert.equal(m.contrastRatio('bad', '#000000'), null);
});
test('recommendOutline: 저대비일수록 더 두꺼운 외곽선 제안', () => {
  const high = m.recommendOutline({ textColor: '#ffffff', backgroundColor: '#000000', fontSize: 50 });
  const low = m.recommendOutline({ textColor: '#cccccc', backgroundColor: '#ffffff', fontSize: 50 });
  assert.equal(high.level, 'weak');
  assert.equal(low.level, 'strong');
  assert.ok(low.ratio > high.ratio);
  assert.ok(low.width > high.width);
  assert.equal(high.width, 1);
});
test('evaluateReadability: 점수 범위, 외곽선/그림자 유무 영향', () => {
  const withStyle = m.evaluateReadability(baseStyle(), {
    textColor: '#ffffff', backgroundColor: '#000000', fontSize: 48,
  });
  const bare = baseStyle();
  bare.outline.width = 0;
  bare.shadow.opacity = 0;
  const noStyle = m.evaluateReadability(bare, {
    textColor: '#ffffff', backgroundColor: '#000000', fontSize: 48,
  });
  assert.ok(withStyle.score >= 0 && withStyle.score <= 100);
  assert.ok(withStyle.score > noStyle.score);
  assert.equal(withStyle.needsOutline, false);
  assert.equal(noStyle.needsOutline, true);
  assert.equal(noStyle.score, 60);
  const low = m.evaluateReadability(baseStyle(), {
    textColor: '#dddddd', backgroundColor: '#ffffff', fontSize: 48,
  });
  assert.equal(low.needsOutline, true);
  assert.ok(low.recommendedOutlineWidth > 0);
});
test('selectBulkTargets: selected/kind/all 스코프와 제외 사유', () => {
  const list = items();
  const sel = m.selectBulkTargets(list, { type: 'selected', ids: ['t1', 'v1', 't2', 'missing'] });
  assert.deepEqual(sel.ids, ['t1']);
  assert.deepEqual(sel.skipped, [
    { id: 'v1', reason: 'unsupported_kind' },
    { id: 't2', reason: 'locked' },
    { id: 'missing', reason: 'not_found' },
  ]);
  const kind = m.selectBulkTargets(list, { type: 'kind', kinds: ['text', 'subtitle'] });
  assert.deepEqual(kind.ids, ['t1', 's1']);
  assert.deepEqual(kind.skipped, [{ id: 't2', reason: 'locked' }]);
  const all = m.selectBulkTargets(list, { type: 'all' });
  assert.deepEqual(all.ids, ['t1', 's1']);
  assert.deepEqual(all.skipped.map((s) => s.id), ['v1', 't2']);
  assert.equal(m.selectBulkTargets(list, { type: 'bogus' }).errors[0].code, 'invalid_scope');
  assert.equal(m.selectBulkTargets(list, { type: 'selected', ids: 't1' }).errors[0].code, 'invalid_ids');
});
test('applyBulkStyle: 원본 불변, 변경 목록과 제외 항목 유지', () => {
  const list = items();
  const next = baseStyle();
  next.outline.width = 6;
  const res = m.applyBulkStyle(list, { style: next, scope: { type: 'selected', ids: ['t1', 't2'] } });
  assert.equal(res.ok, true);
  assert.deepEqual(res.targetIds, ['t1']);
  assert.equal(res.changes.length, 1);
  assert.equal(res.changes[0].before.outline.width, 2);
  assert.equal(res.changes[0].after.outline.width, 6);
  assert.equal(list[0].style.outline.width, 2);
  assert.equal(res.items[0].style.outline.width, 6);
  assert.equal(res.items[1], list[1]);
  const same = m.applyBulkStyle(res.items, { style: next, scope: { type: 'selected', ids: ['t1'] } });
  assert.equal(same.changes.length, 0);
  assert.equal(m.applyBulkStyle(list, { style: next, scope: { type: 'bogus' } }).ok, false);
});
test('copyStyleToTargets: 원본 스타일 복사, 원본 제외 옵션, 원본 없음', () => {
  const list = items();
  list[0].style.outline = { width: 9, color: '#ff0000' };
  const res = m.copyStyleToTargets(list, { sourceId: 't1', scope: { type: 'kind', kinds: ['text', 'subtitle'] } });
  assert.equal(res.ok, true);
  assert.deepEqual(res.targetIds, ['s1']);
  assert.equal(res.items[1].style.outline.width, 9);
  assert.equal(res.items[1].style.outline.color, '#ff0000');
  const withSource = m.copyStyleToTargets(list, {
    sourceId: 't1', scope: { type: 'selected', ids: ['t1', 's1'] }, includeSource: true,
  });
  assert.deepEqual(withSource.targetIds, ['t1', 's1']);
  assert.equal(m.copyStyleToTargets(list, { sourceId: 'nope', scope: { type: 'all' } }).errors[0].code, 'not_found');
});
test('직렬화/역직렬화 왕복과 경계값(투명도 0, 두께 0)', () => {
  const edge = baseStyle();
  edge.shadow.opacity = 0;
  edge.outline.width = 0;
  edge.shadow.color = '#AABBCC';
  const raw = m.serializeStyle(edge);
  const res = m.deserializeStyle(raw);
  assert.equal(res.ok, true);
  assert.deepEqual(res.style, m.normalizeStyle(edge).style);
  assert.equal(res.style.shadow.opacity, 0);
  assert.equal(res.style.outline.width, 0);
  assert.equal(res.style.shadow.color, '#aabbcc');
  assert.equal(m.deserializeStyle(m.serializeStyle(baseStyle())).ok, true);
});
test('역직렬화 실패: 잘못된 색상·JSON·버전·타입', () => {
  const badColor = JSON.stringify({ version: 1, style: { ...baseStyle(), outline: { width: 2, color: 'red' } } });
  const e1 = m.deserializeStyle(badColor);
  assert.equal(e1.ok, false);
  assert.ok(e1.errors.some((e) => e.field === 'outline.color' && e.code === 'invalid_color'));
  assert.equal(m.deserializeStyle('{').errors[0].code, 'invalid_json');
  assert.equal(m.deserializeStyle(123).errors[0].code, 'invalid_json');
  assert.equal(m.deserializeStyle(JSON.stringify({ version: 2, style: baseStyle() })).errors[0].code, 'unsupported_version');
  assert.equal(m.deserializeStyle(JSON.stringify({ version: 1 })).errors[0].code, 'invalid_style');
});
