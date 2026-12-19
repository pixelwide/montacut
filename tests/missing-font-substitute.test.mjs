import test from 'node:test';
import assert from 'node:assert/strict';

import {
  FONT_SUBSTITUTE_ERROR_CODE,
  FONT_STYLE,
  FONT_WEIGHT,
  FONT_FAMILY_CLASS,
  FONT_SUBSTITUTE_SCOPE,
  FONT_SUBSTITUTE_STATUS,
  FONT_SUBSTITUTE_RECIPE_OPS,
  FONT_SUBSTITUTE_OPERATION,
  normalizeFontFamilyKey,
  parseFontDescriptor,
  fontIdentityKey,
  detectMissingFonts,
  rankSubstituteCandidates,
  suggestFontSubstitutes,
  matchInstalledFont,
  isFontAvailable,
  buildSubstitutionPlan,
  applyFontSubstitution,
  restoreOriginalFonts,
  runFontSubstituteRecipe,
} from '../src/modules/missing-font-substitute.mjs';

const assertInputError = (fn) => {
  assert.throws(fn, (err) => err.code === FONT_SUBSTITUTE_ERROR_CODE);
};

test('상수와 API 설명자가 동결되어 있다', () => {
  assert.ok(Object.isFrozen(FONT_STYLE));
  assert.ok(Object.isFrozen(FONT_WEIGHT));
  assert.ok(Object.isFrozen(FONT_FAMILY_CLASS));
  assert.ok(Object.isFrozen(FONT_SUBSTITUTE_SCOPE));
  assert.ok(Object.isFrozen(FONT_SUBSTITUTE_STATUS));
  assert.ok(Object.isFrozen(FONT_SUBSTITUTE_RECIPE_OPS));
  assert.ok(Object.isFrozen(FONT_SUBSTITUTE_OPERATION));
  assert.equal(FONT_SUBSTITUTE_OPERATION.id, 'montacut.font.missing-substitute');
  assert.equal(FONT_SUBSTITUTE_OPERATION.version, 1);
  assert.deepEqual(
    FONT_SUBSTITUTE_RECIPE_OPS,
    ['detect', 'suggest', 'plan', 'apply', 'restore', 'match'],
  );
  assert.equal(FONT_SUBSTITUTE_ERROR_CODE, 'E_FONT_SUBSTITUTE_INPUT');
});

test('글꼴 이름 정규화: 대소문자·공백·구분자를 무시한 family key', () => {
  assert.equal(normalizeFontFamilyKey('  Noto   Sans KR '), 'notosanskr');
  assert.equal(normalizeFontFamilyKey('noto-sans_kr'), 'notosanskr');
  assert.equal(normalizeFontFamilyKey('NotoSansKR-Bold'), 'notosanskrbold');
  assert.equal(normalizeFontFamilyKey(null), '');
  assert.equal(normalizeFontFamilyKey(123), '');
});

test('글꼴 설명자 파싱: 굵기·스타일 변형과 메타데이터', () => {
  const bold = parseFontDescriptor('Noto Sans KR Bold');
  assert.equal(bold.family, 'Noto Sans KR');
  assert.equal(bold.familyKey, 'notosanskr');
  assert.equal(bold.weight, 700);
  assert.equal(bold.weightSpecified, true);
  assert.equal(bold.style, 'normal');
  assert.equal(bold.category, 'sans');

  const plain = parseFontDescriptor('Noto Sans KR');
  assert.equal(plain.weight, 400);
  assert.equal(plain.weightSpecified, false);
  assert.equal(plain.styleSpecified, false);

  const regular = parseFontDescriptor('Noto Sans KR Regular');
  assert.equal(regular.key, plain.key);

  const postscript = parseFontDescriptor('NotoSansKR-Bold');
  assert.equal(postscript.key, bold.key);
  assert.equal(postscript.name, 'NotoSansKR-Bold');

  const semi = parseFontDescriptor('Noto Sans KR Semi Bold');
  assert.equal(semi.weight, 600);
  assert.equal(semi.family, 'Noto Sans KR');

  const semiCompact = parseFontDescriptor('Noto Sans KR SemiBold');
  assert.equal(semiCompact.key, semi.key);

  const extra = parseFontDescriptor('Noto Sans KR Extra Bold Italic');
  assert.equal(extra.weight, 800);
  assert.equal(extra.style, 'italic');
  assert.equal(extra.family, 'Noto Sans KR');

  const compactItalic = parseFontDescriptor('NotoSansKR-BoldItalic');
  assert.equal(compactItalic.weight, 700);
  assert.equal(compactItalic.style, 'italic');
  assert.equal(compactItalic.familyKey, 'notosanskr');

  const numeric = parseFontDescriptor('Noto Sans KR 700');
  assert.equal(numeric.key, bold.key);

  const objectOverride = parseFontDescriptor({
    name: 'Noto Sans KR',
    weight: 'semi-bold',
    style: 'oblique',
  });
  assert.equal(objectOverride.weight, 600);
  assert.equal(objectOverride.style, 'oblique');

  const familyObject = parseFontDescriptor({ family: 'Nanum Myeongjo', fontWeight: 800 });
  assert.equal(familyObject.family, 'Nanum Myeongjo');
  assert.equal(familyObject.weight, 800);
  assert.equal(familyObject.category, 'serif');

  assert.equal(parseFontDescriptor('JetBrains Mono').category, 'mono');
  assert.equal(parseFontDescriptor('Nanum Pen Script').category, 'script');
  assert.equal(parseFontDescriptor('Black Han Sans').category, 'sans');
  assert.equal(parseFontDescriptor('Black Han Sans').family, 'Black Han Sans');
  assert.equal(parseFontDescriptor('Unknown Display').category, 'display');
  assert.equal(parseFontDescriptor('Mystery Typeface').category, 'unknown');
  assert.equal(parseFontDescriptor('Inter Italic').style, 'italic');
  assert.equal(parseFontDescriptor('Inter Oblique').style, 'oblique');
  assert.equal(parseFontDescriptor('Inter Thin').weight, 100);
  assert.equal(parseFontDescriptor('Inter Black').weight, 900);
});

test('글꼴 설명자 잘못된 입력 방어', () => {
  assertInputError(() => parseFontDescriptor(null));
  assertInputError(() => parseFontDescriptor(''));
  assertInputError(() => parseFontDescriptor('   '));
  assertInputError(() => parseFontDescriptor(42));
  assertInputError(() => parseFontDescriptor({ name: 'Inter', weight: 'huge' }));
  assertInputError(() => parseFontDescriptor({ name: 'Inter', weight: 0 }));
  assertInputError(() => parseFontDescriptor({ name: 'Inter', style: 'slanted' }));
  assertInputError(() => fontIdentityKey({}));
});

test('누락 판정: 대소문자·공백·변형 매칭', () => {
  const result = detectMissingFonts({
    projectFonts: [
      'Noto Sans KR Bold',
      'noto  sans kr bold',
      'NotoSansKR-Regular',
      'Noto Sans KR Italic',
      'Noto Sans KR Light',
      'Inter',
      'Roboto Light',
    ],
    installedFonts: [
      'noto sans kr bold',
      'Noto Sans KR Regular',
      'Noto Sans KR',
      { name: 'Inter', weight: 'regular', style: 'normal' },
      'Roboto Regular',
    ],
  });

  assert.equal(result.checkedFontCount, 6);
  assert.equal(result.installedFontCount, 4);
  assert.equal(result.missingCount, 1);
  assert.equal(result.availableCount, 5);

  const missing = result.missing[0];
  assert.equal(missing.name, 'Roboto Light');
  assert.equal(missing.family, 'Roboto');
  assert.equal(missing.weight, 300);
  assert.equal(missing.matchedBy, null);
  assert.equal(missing.clipCount, 0);
  assert.deepEqual(missing.clipIds, []);

  const boldAvailable = result.available.find((entry) => entry.weight === 700);
  assert.equal(boldAvailable.matchedBy, 'exact');
  const italicAvailable = result.available.find((entry) => entry.style === 'italic');
  assert.equal(italicAvailable.matchedBy, 'family');
  assert.equal(result.warnings.filter((w) => w.code === 'DUPLICATE_FONT' && w.field === 'projectFonts').length, 1);
  assert.equal(result.warnings.filter((w) => w.code === 'DUPLICATE_FONT' && w.field === 'installedFonts').length, 1);
  assert.equal(result.ui.icon, 'warning');
  assert.equal(result.ui.tone, 'warning');
});

test('누락 판정: 명시적 다른 굵기는 대체되지 않고 누락이다', () => {
  const result = detectMissingFonts({
    projectFonts: ['Noto Sans KR Bold'],
    installedFonts: ['Noto Sans KR Regular'],
  });
  assert.equal(result.missingCount, 1);
  assert.equal(result.missing[0].name, 'Noto Sans KR Bold');

  const familyOnly = detectMissingFonts({
    projectFonts: ['Noto Sans KR Bold'],
    installedFonts: ['Noto Sans KR'],
  });
  assert.equal(familyOnly.missingCount, 0);
  assert.equal(familyOnly.available[0].matchedBy, 'family');
});

test('누락 판정: 클립별 사용 수 집계와 중복 클립 제거', () => {
  const result = detectMissingFonts({
    projectFonts: [
      { name: 'Noto Sans KR Bold', clipIds: ['c1', 'c2'] },
      { name: 'Noto Sans KR Bold', clipIds: ['c2', 'c3'] },
      'Noto Sans KR',
    ],
    installedFonts: ['Noto Sans KR Regular'],
    clips: [
      { clipId: 'c1', font: 'Noto Sans KR Bold' },
      { clipId: 'c2', font: 'Noto Sans KR Bold' },
      { clipId: 'c4', font: 'Noto Sans KR Bold', fontWeight: 700 },
      { clipId: 'c5', font: 'Noto Sans KR' },
      { clipId: 'c5', font: 'Noto Sans KR' },
    ],
  });

  assert.equal(result.checkedFontCount, 2);
  assert.equal(result.missingCount, 1);
  const missing = result.missing[0];
  assert.equal(missing.name, 'Noto Sans KR Bold');
  assert.deepEqual(missing.clipIds, ['c1', 'c2', 'c3', 'c4']);
  assert.equal(missing.clipCount, 4);

  const available = result.available[0];
  assert.equal(available.clipCount, 1);
  assert.deepEqual(available.clipIds, ['c5']);
  assert.equal(result.warnings.filter((w) => w.code === 'DUPLICATE_FONT').length, 1);
});

test('누락 판정: 빈 목록·널 항목·잘못된 항목·비배열 방어', () => {
  const empty = detectMissingFonts({ projectFonts: [], installedFonts: [] });
  assert.equal(empty.missingCount, 0);
  assert.equal(empty.checkedFontCount, 0);
  assert.equal(empty.ui.icon, 'check');
  assert.equal(empty.ui.tone, 'neutral');

  const nulls = detectMissingFonts({
    projectFonts: [null, '   ', 42, 'Inter', undefined],
    installedFonts: [null, {}, 'Arial'],
    clips: [null, 'bad', { clipId: 'c1' }, { clipId: 'c2', font: null }],
  });
  assert.equal(nulls.missingCount, 1);
  assert.equal(nulls.missing[0].name, 'Inter');
  const codes = nulls.warnings.map((w) => w.code);
  assert.ok(codes.includes('NULL_ENTRY'));
  assert.ok(codes.includes('INVALID_FONT_ENTRY'));
  assert.ok(codes.includes('INVALID_CLIP_ENTRY'));
  assert.ok(codes.includes('CLIP_FONT_MISSING'));

  const nullTop = detectMissingFonts({ projectFonts: null, installedFonts: undefined });
  assert.equal(nullTop.checkedFontCount, 0);

  assertInputError(() => detectMissingFonts(null));
  assertInputError(() => detectMissingFonts({ projectFonts: 'Inter', installedFonts: [] }));
  assertInputError(() => detectMissingFonts({ projectFonts: [], installedFonts: {} }));
  assertInputError(() => detectMissingFonts({ projectFonts: [], installedFonts: [], clips: 'c1' }));
});

test('설치 매칭 API: exact/family fallback과 미설치', () => {
  const exact = matchInstalledFont('Noto Sans KR Bold', ['noto sans kr bold']);
  assert.equal(exact.installed, true);
  assert.equal(exact.matchType, 'exact');
  assert.equal(isFontAvailable('Noto Sans KR Bold', ['noto sans kr bold']), true);

  const family = matchInstalledFont('Noto Sans KR Bold', ['Noto Sans KR']);
  assert.equal(family.installed, true);
  assert.equal(family.matchType, 'family');

  const missing = matchInstalledFont('Noto Sans KR Bold', ['Noto Sans KR Regular']);
  assert.equal(missing.installed, false);
  assert.equal(missing.matchType, null);
  assert.equal(missing.match, null);
  assert.equal(isFontAvailable('Noto Sans KR Bold', ['Noto Sans KR Regular']), false);
});

test('대체 제안: 같은 계열·같은 family·유사 굵기·스타일 우선순위', () => {
  const candidates = rankSubstituteCandidates('Noto Sans KR Black', [
    'Courier New',
    'Inter',
    'Noto Sans KR Light',
    'Noto Sans KR Bold',
    'Roboto Black',
    'Noto Serif KR Black',
  ]);

  assert.equal(candidates.length, 3);
  assert.equal(candidates[0].name, 'Noto Sans KR Bold');
  assert.equal(candidates[0].sameFamily, true);
  assert.equal(candidates[0].weightDelta, 200);
  assert.ok(candidates[0].reasons.includes('same-family'));
  assert.ok(candidates[0].reasons.includes('weight-near'));
  assert.equal(candidates[1].name, 'Noto Sans KR Light');
  assert.equal(candidates[1].sameFamily, true);
  assert.equal(candidates[1].weightDelta, 600);
  assert.equal(candidates[2].name, 'Roboto Black');
  assert.equal(candidates[2].sameFamily, false);
  assert.equal(candidates[2].weightDelta, 0);
  assert.ok(candidates[2].reasons.includes('same-category'));
  assert.ok(candidates[2].reasons.includes('weight-exact'));

  const sameCategory = rankSubstituteCandidates('Arial Black', [
    'Noto Serif Black',
    'Courier New Black',
    'Roboto Black',
    'Arial Light',
  ]);
  assert.equal(sameCategory[0].name, 'Arial Light');
  assert.equal(sameCategory[1].name, 'Roboto Black');
  assert.equal(sameCategory[1].sameCategory, true);
  assert.equal(sameCategory[1].weightDelta, 0);

  const serifCandidates = rankSubstituteCandidates('Nanum Myeongjo', [
    'Inter',
    'Courier New',
    'Noto Serif KR',
    'Nanum Gothic',
  ], { limit: 2 });
  assert.equal(serifCandidates.length, 2);
  assert.equal(serifCandidates[0].name, 'Noto Serif KR');
  assert.equal(serifCandidates[0].sameCategory, true);
  assert.ok(serifCandidates[0].reasons.includes('same-category'));

  const styleCandidates = rankSubstituteCandidates('Inter Italic', [
    'Inter Bold',
    'Roboto Italic',
    'Courier New Italic',
  ]);
  assert.equal(styleCandidates[0].name, 'Inter Bold');
  assert.equal(styleCandidates[0].sameFamily, true);
  assert.equal(styleCandidates[0].sameStyle, false);
  assert.ok(styleCandidates[0].reasons.includes('style-different'));

  const limited = rankSubstituteCandidates('Inter', ['Arial', 'Roboto', 'Verdana'], { limit: 1 });
  assert.equal(limited.length, 1);

  const empty = rankSubstituteCandidates('Inter', []);
  assert.deepEqual(empty, []);

  assertInputError(() => rankSubstituteCandidates('Inter', [], { limit: 0 }));
  assertInputError(() => rankSubstituteCandidates('Inter', [], { limit: 1.5 }));
  assertInputError(() => rankSubstituteCandidates('Inter', [], null));
  assertInputError(() => rankSubstituteCandidates('', []));
});

test('대체 제안: 누락 글꼴별 추천 목록과 상태', () => {
  const result = suggestFontSubstitutes({
    projectFonts: ['Noto Sans KR Bold', 'Noto Serif KR'],
    installedFonts: ['Noto Sans KR Medium', 'Noto Sans KR Light', 'Inter', 'Courier New'],
    clips: [
      { clipId: 'c1', font: 'Noto Sans KR Bold' },
      { clipId: 'c2', font: 'Noto Serif KR' },
    ],
    limit: 2,
  });

  assert.equal(result.limit, 2);
  assert.equal(result.missing.length, 2);
  const sans = result.missing.find((entry) => entry.name === 'Noto Sans KR Bold');
  assert.equal(sans.suggestions.length, 2);
  assert.equal(sans.recommended.name, 'Noto Sans KR Medium');
  assert.equal(sans.clipCount, 1);
  const serif = result.missing.find((entry) => entry.name === 'Noto Serif KR');
  assert.equal(serif.recommended.name, 'Noto Sans KR Medium');
  assert.ok(serif.recommended.score > 0);
  assert.equal(result.ui.icon, 'warning');
});

test('대체 계획: 추천 자동 적용과 원래 글꼴 정보 보존', () => {
  const input = {
    projectFonts: ['Noto Sans KR Bold'],
    installedFonts: ['Noto Sans KR Medium', 'Inter'],
    clips: [
      { clipId: 'c1', font: 'Noto Sans KR Bold', text: 'hello' },
      { clipId: 'c2', font: 'Noto Sans KR Bold' },
      { clipId: 'c3', font: 'Inter' },
    ],
  };
  const plan = buildSubstitutionPlan(input);

  assert.equal(plan.status, FONT_SUBSTITUTE_STATUS.OK);
  assert.equal(plan.summary.missingFontCount, 1);
  assert.equal(plan.summary.substitutedClipCount, 2);
  assert.equal(plan.summary.unresolvedClipCount, 0);
  assert.equal(plan.assignments.length, 1);
  assert.equal(plan.assignments[0].scope, FONT_SUBSTITUTE_SCOPE.ALL);
  assert.equal(plan.assignments[0].defaultSource, 'recommended');
  assert.equal(plan.assignments[0].defaultSubstitute.name, 'Noto Sans KR Medium');
  assert.equal(plan.assignments[0].originalFont.name, 'Noto Sans KR Bold');
  assert.deepEqual(plan.assignments[0].clipIds, ['c1', 'c2']);
  assert.equal(plan.preservedOriginals[0].name, 'Noto Sans KR Bold');

  assert.equal(plan.clipAssignments.length, 2);
  for (const assignment of plan.clipAssignments) {
    assert.equal(assignment.substituteName, 'Noto Sans KR Medium');
    assert.equal(assignment.originalFont.name, 'Noto Sans KR Bold');
    assert.equal(assignment.originalFont.weight, 700);
  }
  assert.equal(plan.ui.icon, 'swap');
  assert.ok(Object.isFrozen(plan));
  assert.ok(Object.isFrozen(plan.clipAssignments[0]));
  assert.equal(input.clips[0].font, 'Noto Sans KR Bold');
});

test('대체 계획: 사용자 전체 선택과 클립별 덮어쓰기', () => {
  const plan = buildSubstitutionPlan({
    projectFonts: ['Noto Sans KR Bold'],
    installedFonts: ['Inter', 'Roboto Medium', 'Noto Sans KR Medium'],
    clips: [
      { clipId: 'c1', font: 'Noto Sans KR Bold' },
      { clipId: 'c2', font: 'Noto Sans KR Bold' },
      { clipId: 'c3', font: 'Noto Sans KR Bold' },
    ],
    choices: [
      { font: 'Noto Sans KR Bold', substitute: 'Inter', scope: 'all' },
      { font: 'Noto Sans KR Bold', substitute: 'Roboto Medium', scope: 'clips', clipIds: ['c2'] },
    ],
  });

  assert.equal(plan.status, FONT_SUBSTITUTE_STATUS.OK);
  const byClip = Object.fromEntries(plan.clipAssignments.map((a) => [a.clipId, a]));
  assert.equal(byClip.c1.substituteName, 'Inter');
  assert.equal(byClip.c1.source, 'user');
  assert.equal(byClip.c2.substituteName, 'Roboto Medium');
  assert.equal(byClip.c2.source, 'user');
  assert.equal(byClip.c3.substituteName, 'Inter');

  const assignment = plan.assignments[0];
  assert.equal(assignment.scope, FONT_SUBSTITUTE_SCOPE.CLIPS);
  assert.equal(assignment.defaultSubstitute.name, 'Inter');
  assert.equal(assignment.overrides.length, 1);
  assert.equal(assignment.overrides[0].clipId, 'c2');
  assert.equal(assignment.overrides[0].substitute.name, 'Roboto Medium');
  assert.equal(assignment.defaultSource, 'user');
});

test('대체 계획: 객체 맵 선택과 클립별 선택만 있는 경우', () => {
  const globalPlan = buildSubstitutionPlan({
    projectFonts: ['Missing Sans Bold'],
    installedFonts: ['Fallback Sans', 'Other Sans'],
    clips: [
      { clipId: 'c1', font: 'Missing Sans Bold' },
      { clipId: 'c2', font: 'Missing Sans Bold' },
    ],
    choices: {
      'Missing Sans Bold': 'Other Sans',
    },
  });
  assert.equal(globalPlan.clipAssignments[0].substituteName, 'Other Sans');
  assert.equal(globalPlan.clipAssignments[1].substituteName, 'Other Sans');

  const clipOnly = buildSubstitutionPlan({
    projectFonts: ['Missing Sans Bold'],
    installedFonts: ['Fallback Sans', 'Other Sans'],
    clips: [
      { clipId: 'c1', font: 'Missing Sans Bold' },
      { clipId: 'c2', font: 'Missing Sans Bold' },
    ],
    choices: {
      'Missing Sans Bold': { substitute: 'Other Sans', clipIds: ['c2'] },
    },
  });
  const byClip = Object.fromEntries(clipOnly.clipAssignments.map((a) => [a.clipId, a]));
  assert.equal(byClip.c1.source, 'recommended');
  assert.equal(byClip.c2.substituteName, 'Other Sans');
  assert.equal(byClip.c2.source, 'user');
});

test('대체 계획: 대체 후보가 없으면 needs-review와 unresolved', () => {
  const plan = buildSubstitutionPlan({
    projectFonts: ['Noto Sans KR Bold'],
    installedFonts: [],
    clips: [{ clipId: 'c1', font: 'Noto Sans KR Bold' }],
  });
  assert.equal(plan.status, FONT_SUBSTITUTE_STATUS.NEEDS_REVIEW);
  assert.equal(plan.clipAssignments[0].substitute, null);
  assert.equal(plan.clipAssignments[0].source, 'none');
  assert.equal(plan.unresolved.length, 1);
  assert.deepEqual(plan.unresolved[0].clipIds, ['c1']);
  assert.equal(plan.ui.icon, 'warning');

  const fontOnly = buildSubstitutionPlan({
    projectFonts: ['Noto Sans KR Bold'],
    installedFonts: [],
  });
  assert.equal(fontOnly.status, FONT_SUBSTITUTE_STATUS.NEEDS_REVIEW);
  assert.equal(fontOnly.unresolved.length, 1);
  assert.deepEqual(fontOnly.unresolved[0].clipIds, []);
});

test('대체 계획: 누락 없음 상태', () => {
  const plan = buildSubstitutionPlan({
    projectFonts: ['Inter'],
    installedFonts: ['Inter'],
    clips: [{ clipId: 'c1', font: 'Inter' }],
  });
  assert.equal(plan.status, FONT_SUBSTITUTE_STATUS.NOTHING_MISSING);
  assert.equal(plan.assignments.length, 0);
  assert.equal(plan.clipAssignments.length, 0);
  assert.equal(plan.ui.icon, 'check');
});

test('대체 계획: 잘못된 선택·미설치 대체·알 수 없는 클립 방어', () => {
  const plan = buildSubstitutionPlan({
    projectFonts: ['Missing Sans Bold'],
    installedFonts: ['Installed Sans'],
    clips: [{ clipId: 'c1', font: 'Missing Sans Bold' }],
    choices: [
      { font: 'No Such Font', substitute: 'Installed Sans' },
      { font: 'Missing Sans Bold', substitute: 'Ghost Sans', scope: 'all' },
      { font: 'Missing Sans Bold', substitute: 'Installed Sans', scope: 'clips', clipIds: [] },
      { font: 'Missing Sans Bold', substitute: 'Installed Sans', scope: 'clips', clipIds: ['nope', 'c1'] },
      { font: 'Missing Sans Bold', substitute: 'Installed Sans', scope: 'bad-scope' },
      { font: 'Missing Sans Bold' },
      'not-an-object',
    ],
  });

  const codes = plan.warnings.map((w) => w.code);
  assert.ok(codes.includes('UNKNOWN_CHOICE_FONT'));
  assert.ok(codes.includes('SUBSTITUTE_NOT_INSTALLED'));
  assert.ok(codes.includes('CHOICE_CLIP_IDS_EMPTY'));
  assert.ok(codes.includes('UNKNOWN_CLIP_ID'));
  assert.ok(codes.includes('INVALID_CHOICE_SCOPE'));
  assert.ok(codes.includes('CHOICE_SUBSTITUTE_MISSING'));
  assert.ok(codes.includes('INVALID_CHOICE_ENTRY'));
  assert.equal(plan.clipAssignments[0].substituteName, 'Installed Sans');
  assert.equal(plan.status, FONT_SUBSTITUTE_STATUS.OK);
});

test('대체 적용: 클립 글꼴 교체·원래 정보 보존·불변성', () => {
  const clips = [
    { clipId: 'c1', font: 'Noto Sans KR Bold', text: 'A' },
    { clipId: 'c2', font: 'Noto Sans KR Bold', text: 'B' },
    { clipId: 'c3', font: 'Inter', text: 'C' },
  ];
  const plan = buildSubstitutionPlan({
    projectFonts: ['Noto Sans KR Bold'],
    installedFonts: ['Noto Sans KR Medium', 'Inter'],
    clips,
    choices: [
      { font: 'Noto Sans KR Bold', substitute: 'Noto Sans KR Medium', scope: 'all' },
      { font: 'Noto Sans KR Bold', substitute: 'Inter', scope: 'clips', clipIds: ['c2'] },
    ],
  });
  const applied = applyFontSubstitution(clips, plan);

  assert.equal(applied.length, 3);
  assert.equal(applied[0].font, 'Noto Sans KR Medium');
  assert.equal(applied[0].fontFamily, 'Noto Sans KR');
  assert.equal(applied[0].fontWeight, 500);
  assert.equal(applied[0].originalFont.name, 'Noto Sans KR Bold');
  assert.equal(applied[0].fontSubstitution.applied, true);
  assert.equal(applied[0].fontSubstitution.source, 'user');
  assert.equal(applied[1].font, 'Inter');
  assert.equal(applied[1].originalFont.name, 'Noto Sans KR Bold');
  assert.equal(applied[2].font, 'Inter');
  assert.equal(applied[2].originalFont, undefined);

  assert.equal(clips[0].font, 'Noto Sans KR Bold');
  assert.equal(clips[0].originalFont, undefined);
  assert.ok(Object.isFrozen(applied));
  assert.ok(Object.isFrozen(applied[0].originalFont));
});

test('대체 적용: 클립 목록 없이 만든 계획은 글꼴 키로 폴백 적용', () => {
  const plan = buildSubstitutionPlan({
    projectFonts: ['Noto Sans KR Bold'],
    installedFonts: ['Noto Sans KR Medium'],
    choices: { 'Noto Sans KR Bold': 'Noto Sans KR Medium' },
  });
  const clips = [
    { clipId: 'c1', font: 'Noto Sans KR Bold' },
    { clipId: 'c2', font: 'Inter' },
  ];
  const applied = applyFontSubstitution(clips, plan);
  assert.equal(applied[0].font, 'Noto Sans KR Medium');
  assert.equal(applied[0].originalFont.name, 'Noto Sans KR Bold');
  assert.equal(applied[1].font, 'Inter');
  assert.equal(applied[1].originalFont, undefined);
});

test('대체 적용: 이미 대체된 클립은 최초 원래 글꼴을 보존', () => {
  const clips = [{
    clipId: 'c1',
    font: 'Noto Sans KR Bold',
    originalFont: { name: 'Original Font', weight: 700 },
  }];
  const plan = buildSubstitutionPlan({
    projectFonts: ['Noto Sans KR Bold'],
    installedFonts: ['Inter'],
    clips: [{ clipId: 'c1', font: 'Noto Sans KR Bold' }],
  });
  const applied = applyFontSubstitution(clips, plan);
  assert.equal(applied[0].font, 'Inter');
  assert.equal(applied[0].originalFont.name, 'Original Font');
  assert.equal(applied[0].fontSubstitution.originalFont.name, 'Original Font');
});

test('복원: 원래 글꼴이 설치되면 복원, 아니면 대기', () => {
  const clips = [
    { clipId: 'c1', font: 'Noto Sans KR Bold', text: 'A' },
    { clipId: 'c2', font: 'Noto Sans KR Bold', text: 'B' },
    { clipId: 'c3', font: 'Inter', text: 'C' },
  ];
  const plan = buildSubstitutionPlan({
    projectFonts: ['Noto Sans KR Bold'],
    installedFonts: ['Inter'],
    clips,
  });
  const applied = applyFontSubstitution(clips, plan);

  const pending = restoreOriginalFonts(applied, ['Inter']);
  assert.equal(pending.restoredCount, 0);
  assert.equal(pending.pendingCount, 2);
  assert.equal(pending.clips[0].font, 'Inter');
  assert.equal(pending.pending[0].clipId, 'c1');
  assert.equal(pending.pending[0].originalFont.name, 'Noto Sans KR Bold');

  const restored = restoreOriginalFonts(applied, ['Inter', 'noto sans kr bold']);
  assert.equal(restored.restoredCount, 2);
  assert.equal(restored.pendingCount, 0);
  assert.equal(restored.clips[0].font, 'Noto Sans KR Bold');
  assert.equal(restored.clips[0].fontFamily, 'Noto Sans KR');
  assert.equal(restored.clips[0].fontWeight, 700);
  assert.equal(restored.clips[0].originalFont, undefined);
  assert.equal(restored.clips[0].fontSubstitution, undefined);
  assert.equal(restored.clips[0].fontRestored, true);
  assert.equal(restored.clips[2].font, 'Inter');
  assert.equal(restored.clips[2].fontRestored, undefined);
  assert.equal(restored.restored[0].from, 'Inter');
  assert.equal(restored.restored[0].to, 'Noto Sans KR Bold');
  assert.equal(restored.restored[0].matchType, 'exact');
});

test('복원: family-only 설치 매칭과 잘못된 originalFont 방어', () => {
  const clips = [
    {
      clipId: 'c1',
      font: 'Inter',
      originalFont: { name: 'Noto Sans KR Bold' },
    },
    {
      clipId: 'c2',
      font: 'Inter',
      originalFont: { name: '', weight: 'bad' },
    },
  ];
  const result = restoreOriginalFonts(clips, ['Noto Sans KR']);
  assert.equal(result.restoredCount, 1);
  assert.equal(result.clips[0].font, 'Noto Sans KR Bold');
  assert.equal(result.restored[0].matchType, 'family');
  assert.equal(result.pendingCount, 1);
  assert.equal(result.pending[0].reason, 'invalid-original');
});

test('복원: 설치 목록 잘못된 입력 방어', () => {
  assertInputError(() => restoreOriginalFonts('clips', []));
  assertInputError(() => restoreOriginalFonts([], 'installed'));
  const result = restoreOriginalFonts([null, 'x', { clipId: 'c1', font: 'Inter' }], [null, 'Inter']);
  assert.equal(result.restoredCount, 0);
  assert.equal(result.pendingCount, 0);
  assert.equal(result.warnings[0].code, 'NULL_ENTRY');
});

test('AI/API 레시피: op 호출과 operation 봉투', () => {
  const base = {
    projectFonts: ['Noto Sans KR Bold'],
    installedFonts: ['Noto Sans KR Medium', 'Inter'],
    clips: [{ clipId: 'c1', font: 'Noto Sans KR Bold' }],
  };

  const detected = runFontSubstituteRecipe({ op: 'detect', ...base });
  assert.equal(detected.missingCount, 1);

  const suggested = runFontSubstituteRecipe({ op: 'suggest', ...base, limit: 1 });
  assert.equal(suggested.missing[0].suggestions.length, 1);

  const planned = runFontSubstituteRecipe({
    op: 'plan',
    ...base,
    choices: { 'Noto Sans KR Bold': 'Inter' },
  });
  assert.equal(planned.status, FONT_SUBSTITUTE_STATUS.OK);
  assert.equal(planned.clipAssignments[0].substituteName, 'Inter');

  const applied = runFontSubstituteRecipe({
    op: 'apply',
    clips: base.clips,
    plan: planned,
  });
  assert.equal(applied[0].font, 'Inter');

  const restored = runFontSubstituteRecipe({
    op: 'restore',
    clips: applied,
    installedFonts: ['Inter', 'Noto Sans KR Bold'],
  });
  assert.equal(restored.restoredCount, 1);

  const matched = runFontSubstituteRecipe({
    op: 'match',
    font: 'Noto Sans KR Bold',
    installedFonts: ['Noto Sans KR'],
  });
  assert.equal(matched.installed, true);
  assert.equal(matched.matchType, 'family');

  const envelope = runFontSubstituteRecipe({
    operation: FONT_SUBSTITUTE_OPERATION.id,
    input: { ...base, op: 'plan' },
  });
  assert.equal(envelope.status, FONT_SUBSTITUTE_STATUS.OK);

  const defaultPlan = runFontSubstituteRecipe({
    operation: FONT_SUBSTITUTE_OPERATION.id,
    input: base,
  });
  assert.equal(defaultPlan.status, FONT_SUBSTITUTE_STATUS.OK);

  assert.throws(
    () => runFontSubstituteRecipe({ operation: 'other', input: base }),
    RangeError,
  );
  assert.throws(() => runFontSubstituteRecipe({ op: 'unknown' }), RangeError);
  assertInputError(() => runFontSubstituteRecipe(null));
  assertInputError(() => runFontSubstituteRecipe({ operation: FONT_SUBSTITUTE_OPERATION.id, input: null }));
});
