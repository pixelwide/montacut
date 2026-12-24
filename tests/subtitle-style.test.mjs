import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FONT_COUNT, FONT_LICENSE_ID, FONT_LICENSE_URL, FONT_SIZE_RANGE, FONT_SCRIPT, OUTLINE_WIDTH_RANGE,
  POSITIONS, SCHEMA_VERSION, STYLE_FIELDS, SUBTITLE_FONTS, applyStylePreset, buildFontAttribution,
  createStylePreset, deserializeStylePreset, fontDefaultStyle, getFont, getStylePreset,
  isCommercialFont, isKoreanFont, listCommercialFonts, listFontDefaultStyles, listFontLicenses,
  listStylePresets, planStylePresetApply, revertStylePresetApply, searchFonts, serializeStylePreset,
  validateStyle, validateStylePreset,
} from '../src/modules/subtitle-style.mjs';

const baseStyle = (over = {}) => ({
  fontFamily: 'Noto Sans KR', fontSize: 32, textColor: '#ffffff', backgroundColor: '#000000cc',
  outlineColor: '#000000', outlineWidth: 2, position: 'bottom-center', ...over,
});
const hasCode = (res, code) => res.errors?.some((e) => e.code === code) === true;

/* ------------------------------------------------------ 목록 20종 검증 */

test('list has exactly 20 commercial OFL fonts with unique ids and families', () => {
  assert.equal(FONT_COUNT, 20);
  assert.equal(SUBTITLE_FONTS.length, 20);
  assert.equal(listCommercialFonts().length, 20);
  assert.equal(new Set(SUBTITLE_FONTS.map((f) => f.id)).size, 20);
  assert.equal(new Set(SUBTITLE_FONTS.map((f) => f.family.toLowerCase())).size, 20);
  for (const f of SUBTITLE_FONTS) {
    assert.match(f.id, /^[a-z0-9][a-z0-9-]*$/);
    assert.equal(f.commercial, true, f.id);
    assert.equal(f.license, FONT_LICENSE_ID, f.id);
    assert.match(f.source, /^https:\/\//, f.id);
    assert.equal(typeof f.family, 'string', f.id);
    assert.ok(f.family.trim().length > 0, f.id);
    assert.ok([FONT_SCRIPT.KOREAN, FONT_SCRIPT.LATIN].includes(f.script), f.id);
    assert.equal(f.korean, f.script === FONT_SCRIPT.KOREAN, f.id);
  }
});

test('font list is frozen and copies are returned so callers cannot mutate it', () => {
  assert.equal(Object.isFrozen(SUBTITLE_FONTS), true);
  assert.equal(Object.isFrozen(SUBTITLE_FONTS[0]), true);
  const copy = listCommercialFonts();
  copy[0].family = 'Hacked';
  copy.pop();
  assert.notEqual(SUBTITLE_FONTS[0].family, 'Hacked');
  assert.equal(listCommercialFonts().length, 20);
  const one = getFont('noto-sans-kr');
  one.family = 'Hacked';
  assert.equal(getFont('noto-sans-kr').family, 'Noto Sans KR');
});

test('korean and latin scripts are both present and note the default subtitle font', () => {
  const korean = SUBTITLE_FONTS.filter((f) => f.script === FONT_SCRIPT.KOREAN);
  const latin = SUBTITLE_FONTS.filter((f) => f.script === FONT_SCRIPT.LATIN);
  assert.equal(korean.length + latin.length, 20);
  assert.ok(korean.length >= 12, `expected >=12 Korean fonts, got ${korean.length}`);
  assert.ok(latin.length >= 3, `expected >=3 Latin-only fonts, got ${latin.length}`);
  assert.equal(getFont('Noto Sans KR').id, 'noto-sans-kr');
});

test('lookup works by id, family and label, case/whitespace insensitive; unknown returns undefined', () => {
  assert.equal(getFont('noto-sans-kr').family, 'Noto Sans KR');
  assert.equal(getFont('Noto Sans KR').id, 'noto-sans-kr');
  assert.equal(getFont('  noto   sans   kr  ').id, 'noto-sans-kr');
  assert.equal(getFont('도현').id, 'do-hyeon');
  assert.equal(getFont('나눔고딕').id, 'nanum-gothic');
  assert.equal(getFont('JetBrains Mono').id, 'jetbrains-mono');
  assert.equal(getFont('Not Installed'), undefined);
  assert.equal(getFont(''), undefined);
  assert.equal(getFont(null), undefined);
  assert.equal(isCommercialFont('Inter'), true);
  assert.equal(isCommercialFont('AppleSDGothicNeo'), false);
  assert.equal(isKoreanFont('Noto Sans KR'), true);
  assert.equal(isKoreanFont('Inter'), false);
  assert.equal(isKoreanFont('nope'), false);
});

/* -------------------------------------------------- 스타일/프리셋 검증 */

test('validateStyle accepts a valid style and rejects every bad field', () => {
  assert.deepEqual(validateStyle(baseStyle()), []);
  const errs = validateStyle(baseStyle({
    textColor: 'red', backgroundColor: '#fff', fontSize: 201, outlineWidth: 21,
    position: 'diagonal', fontFamily: ' ',
  }));
  for (const code of ['invalid_color', 'out_of_range', 'invalid_position', 'invalid_font_family']) {
    assert.equal(errs.some((e) => e.code === code), true, code);
  }
  assert.equal(validateStyle(baseStyle({ fontSize: FONT_SIZE_RANGE.min - 1 })).some((e) => e.code === 'out_of_range'), true);
  assert.equal(validateStyle(baseStyle({ fontSize: '32' })).some((e) => e.code === 'out_of_range'), true);
  assert.equal(validateStyle(baseStyle({ outlineWidth: OUTLINE_WIDTH_RANGE.max + 1 })).some((e) => e.code === 'out_of_range'), true);
  assert.equal(validateStyle(null)[0].code, 'invalid_type');
  assert.equal(STYLE_FIELDS.length, 7);
  assert.equal(POSITIONS.length, 9);
});

test('validateStylePreset rejects bad id/name and unknown fontId', () => {
  const ok = createStylePreset({ fontId: 'pretendard' });
  assert.deepEqual(validateStylePreset(ok.preset), []);
  assert.equal(validateStylePreset(null)[0].code, 'invalid_type');
  const errCodes = (preset) => validateStylePreset(preset).map((e) => e.code);
  assert.ok(errCodes({ id: 'bad id!', name: 'x', style: baseStyle() }).includes('invalid_id'));
  assert.ok(errCodes({ id: 'ok', name: '', style: baseStyle() }).includes('invalid_name'));
  assert.ok(errCodes({ id: 'ok', name: 'n', fontId: 'nope', style: baseStyle() }).includes('unknown_font'));
});

/* ------------------------------------------------------- 기본 스타일 */

test('fontDefaultStyle returns a valid style per font and varies by category', () => {
  for (const f of SUBTITLE_FONTS) {
    const style = fontDefaultStyle(f.id);
    assert.deepEqual(validateStyle(style), [], f.id);
    assert.equal(style.fontFamily, f.family, f.id);
  }
  const display = fontDefaultStyle('do-hyeon');
  const sans = fontDefaultStyle('noto-sans-kr');
  assert.ok(display.fontSize > sans.fontSize);
  assert.notEqual(display.outlineWidth, sans.outlineWidth);
  assert.equal(fontDefaultStyle('nope'), undefined);
  const list = listFontDefaultStyles();
  assert.equal(list.length, 20);
  assert.equal(list.every((e) => e.style.fontFamily === e.family), true);
});

/* ---------------------------------------------------------- 프리셋 생성 */

test('createStylePreset builds normalized presets and rejects unknown fonts', () => {
  const created = createStylePreset({ fontId: 'noto-sans-kr' });
  assert.equal(created.ok, true);
  assert.equal(created.preset.id, 'subtitle-noto-sans-kr');
  assert.equal(created.preset.fontId, 'noto-sans-kr');
  assert.equal(created.preset.name, 'Noto Sans KR 자막');
  assert.equal(created.preset.style.fontFamily, 'Noto Sans KR');

  const custom = createStylePreset({
    fontId: 'nanum-gothic', name: '  내 자막  ', id: 'mine',
    style: { fontSize: 48, textColor: '#FFE14D', backgroundColor: '#00000000', position: 'top-center' },
  });
  assert.equal(custom.ok, true);
  assert.equal(custom.preset.id, 'mine');
  assert.equal(custom.preset.name, '내 자막');
  assert.equal(custom.preset.style.fontSize, 48);
  assert.equal(custom.preset.style.textColor, '#ffe14d');
  assert.equal(custom.preset.style.backgroundColor, '#00000000');

  // fontFamily always follows the chosen font, even if style overrides it
  const forced = createStylePreset({ fontId: 'jua', style: { fontFamily: 'Arial' } });
  assert.equal(forced.preset.style.fontFamily, 'Jua');

  assert.equal(hasCode(createStylePreset({ fontId: 'nope' }), 'unknown_font'), true);
  assert.equal(hasCode(createStylePreset({}), 'unknown_font'), true);
  assert.equal(hasCode(createStylePreset({ fontId: 'inter', style: { fontSize: 999 } }), 'out_of_range'), true);
  assert.equal(hasCode(createStylePreset({ fontId: 'inter', style: { textColor: 'red' } }), 'invalid_color'), true);
});

test('listStylePresets covers all 20 fonts with unique ids and valid styles', () => {
  const presets = listStylePresets();
  assert.equal(presets.length, 20);
  assert.equal(new Set(presets.map((p) => p.id)).size, 20);
  assert.equal(new Set(presets.map((p) => p.name.toLowerCase())).size, 20);
  for (const p of presets) assert.deepEqual(validateStylePreset(p), [], p.id);
  const preset = getStylePreset('subtitle-jua');
  assert.equal(preset.fontId, 'jua');
  assert.equal(getStylePreset('jua').fontId, 'jua');
  assert.equal(getStylePreset('nope'), undefined);
  assert.equal(getStylePreset(''), undefined);
});

/* ------------------------------------------------------------ 적용 계획 */

test('planStylePresetApply reports changed fields and the inverse style', () => {
  const style = baseStyle();
  const planned = planStylePresetApply(style, 'subtitle-do-hyeon');
  assert.equal(planned.ok, true);
  assert.equal(planned.plan.presetId, 'subtitle-do-hyeon');
  assert.equal(planned.plan.fontId, 'do-hyeon');
  assert.equal(planned.plan.after.fontFamily, 'Do Hyeon');
  assert.equal(planned.plan.before.fontFamily, 'Noto Sans KR');
  assert.ok(planned.plan.changedFields.includes('fontFamily'));
  assert.deepEqual(planned.plan.changedFields, STYLE_FIELDS.filter((f) => planned.plan.before[f] !== planned.plan.after[f]));
  assert.deepEqual(planned.plan.inverse.style, planned.plan.before);
  // input style is untouched
  assert.equal(style.fontFamily, 'Noto Sans KR');
});

test('preserveFields keeps selected fields and rejects unknown field names', () => {
  const style = baseStyle({ position: 'top-left', fontSize: 60 });
  const planned = planStylePresetApply(style, 'subtitle-inter', { preserveFields: ['position', 'fontSize'] });
  assert.equal(planned.ok, true);
  assert.equal(planned.plan.after.position, 'top-left');
  assert.equal(planned.plan.after.fontSize, 60);
  assert.equal(planned.plan.after.fontFamily, 'Inter');
  assert.equal(planned.plan.changedFields.includes('position'), false);
  assert.equal(planned.plan.changedFields.includes('fontSize'), false);
  const bad = planStylePresetApply(style, 'subtitle-inter', { preserveFields: ['bogus'] });
  assert.equal(bad.ok, false);
  assert.equal(hasCode(bad, 'unknown_field'), true);
});

test('plan rejects missing presets, invalid styles and invalid presets', () => {
  assert.equal(hasCode(planStylePresetApply(baseStyle(), 'subtitle-nope'), 'preset_not_found'), true);
  assert.equal(hasCode(planStylePresetApply(null, 'subtitle-jua'), 'invalid_type'), true);
  const badPreset = { id: 'x', name: 'x', style: baseStyle({ textColor: 'red' }) };
  assert.equal(hasCode(planStylePresetApply(baseStyle(), badPreset), 'invalid_color'), true);
});

test('applyStylePreset returns a new style and revert restores the original', () => {
  const style = baseStyle();
  const applied = applyStylePreset(style, 'subtitle-jua');
  assert.equal(applied.ok, true);
  assert.equal(applied.style.fontFamily, 'Jua');
  assert.equal(style.fontFamily, 'Noto Sans KR');
  assert.equal(applied.plan.after.fontFamily, 'Jua');

  const reverted = revertStylePresetApply(applied.plan.inverse);
  assert.equal(reverted.ok, true);
  assert.deepEqual(reverted.style, baseStyle());
  assert.equal(hasCode(revertStylePresetApply({}), 'invalid_inverse'), true);
  assert.equal(hasCode(revertStylePresetApply({ style: baseStyle({ position: 'nope' }) }), 'invalid_position'), true);
});

/* -------------------------------------------------------- 검색/라이선스 */

test('searchFonts filters by query, script, category and limit', () => {
  assert.equal(searchFonts('').length, 20);
  const myeongjo = searchFonts('명조').map((f) => f.id);
  assert.deepEqual(myeongjo, ['noto-serif-kr', 'nanum-myeongjo', 'song-myung']);
  assert.equal(searchFonts('serif').length, 3);
  assert.equal(searchFonts('', { script: FONT_SCRIPT.LATIN }).length, 4);
  assert.equal(searchFonts('', { category: 'mono' }).map((f) => f.id).join(), 'jetbrains-mono');
  assert.equal(searchFonts('', { limit: 5 }).length, 5);
  assert.equal(searchFonts('zzz-nothing').length, 0);
  assert.equal(searchFonts('noto', { script: FONT_SCRIPT.KOREAN }).length, 2);
});

test('license catalog and attribution list OFL source per used font', () => {
  const licenses = listFontLicenses();
  assert.equal(licenses.length, 20);
  for (const entry of licenses) {
    assert.equal(entry.license, FONT_LICENSE_ID, entry.fontId);
    assert.equal(entry.licenseUrl, FONT_LICENSE_URL, entry.fontId);
    assert.equal(entry.commercial, true, entry.fontId);
    assert.match(entry.source, /^https:\/\//, entry.fontId);
  }
  const attr = buildFontAttribution([baseStyle({ fontFamily: 'Noto Sans KR' }), { fontFamily: 'Jua' }, 'Inter', 'Arial']);
  assert.equal(attr.licenseId, FONT_LICENSE_ID);
  assert.deepEqual(attr.entries.map((e) => e.family), ['Noto Sans KR', 'Jua', 'Inter']);
  assert.deepEqual(attr.unknown, ['Arial']);
  for (const e of attr.entries) {
    assert.equal(e.license, 'OFL-1.1');
    assert.match(e.text ?? attr.text, /Open Font License/);
  }
  assert.equal(attr.text.split('\n').length, 3);
  assert.equal(buildFontAttribution().entries.length, 0);
  assert.equal(buildFontAttribution('Inter').entries[0].family, 'Inter');
});

/* -------------------------------------------------------------- 직렬화 */

test('serialize/deserialize roundtrip and reject malformed payloads', () => {
  const preset = createStylePreset({ fontId: 'pretendard' }).preset;
  const raw = serializeStylePreset(preset);
  assert.equal(JSON.parse(raw).version, SCHEMA_VERSION);
  const restored = deserializeStylePreset(raw);
  assert.equal(restored.ok, true);
  assert.deepEqual(restored.preset, preset);

  assert.equal(hasCode(deserializeStylePreset('{nope'), 'invalid_json'), true);
  assert.equal(hasCode(deserializeStylePreset(JSON.stringify({ version: 99, preset })), 'invalid_format'), true);
  assert.equal(hasCode(deserializeStylePreset(JSON.stringify({ version: SCHEMA_VERSION })), 'invalid_format'), true);
  const badStyle = JSON.parse(raw);
  badStyle.preset.style.position = 'diagonal';
  assert.equal(hasCode(deserializeStylePreset(JSON.stringify(badStyle)), 'invalid_position'), true);
});

/* ------------------------------------------------ 사전검수 회귀 (2026-12-24) */

test('regression: validateStylePreset rejects fonts outside the allow-list and id/family mismatch', () => {
  const ok = createStylePreset({ fontId: 'noto-sans-kr' }).preset;
  assert.deepEqual(validateStylePreset(ok), []);
  // 목록 밖 fontFamily (Arial) 거부
  const arial = { ...ok, style: { ...ok.style, fontFamily: 'Arial' } };
  assert.ok(validateStylePreset(arial).some((e) => e.code === 'unknown_font'));
  // fontId/fontFamily 불일치 거부 (둘 다 목록 안이어도)
  const mismatch = { ...ok, style: { ...ok.style, fontFamily: 'Jua' } };
  assert.ok(validateStylePreset(mismatch).some((e) => e.code === 'font_mismatch'));
  // fontId 없이 목록 밖 family 만 있어도 거부
  const noId = { ...ok, fontId: undefined, style: { ...ok.style, fontFamily: 'Arial' } };
  assert.ok(validateStylePreset(noId).length > 0);
});

test('regression: preserveFields of a missing field returns {ok:false}, never TypeError', () => {
  const preset = createStylePreset({ fontId: 'noto-sans-kr' }).preset;
  const incomplete = baseStyle();
  delete incomplete.fontFamily;
  let res;
  assert.doesNotThrow(() => {
    res = applyStylePreset(incomplete, preset, { preserveFields: ['fontFamily'] });
  });
  assert.equal(res.ok, false);
  assert.ok(Array.isArray(res.errors) && res.errors.length > 0);
});

test('regression: fontFamily alias is canonicalized; preserved non-list font is rejected on apply', () => {
  const preset = createStylePreset({ fontId: 'noto-sans-kr' }).preset;
  const alias = { ...preset, style: { ...preset.style, fontFamily: 'noto-sans-kr' } };
  const restored = deserializeStylePreset(serializeStylePreset(alias));
  assert.equal(restored.ok, true);
  assert.equal(restored.preset.style.fontFamily, 'Noto Sans KR');
  const res = applyStylePreset(baseStyle({ fontFamily: 'Arial' }), preset, { preserveFields: ['fontFamily'] });
  assert.equal(res.ok, false);
});
