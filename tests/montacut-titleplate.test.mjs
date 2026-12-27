import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PLATE,
  LANGUAGE_PACKS,
  TITLE_PLATE_TEMPLATE_ID,
  createTitlePlateState,
  describeTitlePlate,
  evaluateTitlePlateTiming,
  normalizeTitlePlate,
  runTitlePlateRecipe,
  titleTextFor,
  validateTitlePlate,
  wrapTitleText,
} from '../src/modules/montacut-titleplate.mjs';

const basePlate = () =>
  normalizeTitlePlate({
    ...DEFAULT_PLATE,
    id: 'pt_test',
    name: '테스트',
    fields: { groomName: '김민준', brideName: '이서연', date: '2027-05-22' },
  });

test('describe is original Montacut naming (no Remotion API names)', () => {
  const desc = describeTitlePlate();
  assert.ok(desc);
  assert.equal(desc.id, TITLE_PLATE_TEMPLATE_ID);
  assert.equal(desc.renderer.pipeline.join('>'), 'FrameEvaluator>DrawList>Rasterizer>RGBA');
  const text = JSON.stringify(desc).toLowerCase();
  assert.equal(text.includes('remotion'), false);
  assert.equal(desc.languagePacks.length, 3);
  assert.deepEqual(Object.keys(LANGUAGE_PACKS), ['ko', 'en', 'ja']);
});

test('timing is deterministic and half-open [start, start+duration)', () => {
  const anim = { startFrame: 0, durationFrames: 150, fadeInFrames: 15, fadeOutFrames: 15, moveFromYPx: 24, moveOutYPx: 0, easing: 'ease_out_quad' };
  assert.deepEqual(evaluateTitlePlateTiming(anim, 0), { active: true, alpha: 0, offsetYPx: 24 });
  assert.equal(evaluateTitlePlateTiming(anim, 7).alpha, 119);
  assert.equal(evaluateTitlePlateTiming(anim, 14).alpha, 238);
  assert.equal(evaluateTitlePlateTiming(anim, 15).alpha, 255);
  assert.equal(evaluateTitlePlateTiming(anim, 15).offsetYPx, 0);
  assert.equal(evaluateTitlePlateTiming(anim, 134).alpha, 255);
  assert.equal(evaluateTitlePlateTiming(anim, 135).alpha, 238);
  assert.equal(evaluateTitlePlateTiming(anim, 149).alpha, 0);
  assert.equal(evaluateTitlePlateTiming(anim, 150).active, false);
});

test('Korean eojeol wrap keeps particles and long names intact', () => {
  const measure = (s) => [...s].length * 10;
  const lines = wrapTitleText('김민준 · 이서연', 80, measure, 'ko');
  assert.deepEqual(lines, ['김민준', '이서연']);
  assert.ok(lines.every((l) => !l.startsWith('·') && !l.endsWith('·')));
  const lines2 = wrapTitleText('김민준이 이서연에게', 60, measure, 'ko');
  assert.ok(lines2.every((l) => l === '김민준이' || l === '이서연에게'));
  assert.equal(titleTextFor(basePlate()), '김민준 · 이서연');
  const en = basePlate();
  en.language = 'en';
  assert.equal(titleTextFor(en), '김민준 & 이서연');
});

test('couple names split at separator before breaking individual names', () => {
  const measure = (s) => [...s].length * 10;
  const lines = wrapTitleText(
    '알렉산더 콘스탄틴 김민준 · 세라 엘리자베스 박이서연',
    200,
    measure,
    'ko',
  );
  assert.equal(lines.length, 2);
  assert.ok(lines[0].includes('알렉산더') && lines[0].includes('김민준'));
  assert.ok(!lines[0].includes('세라'));
  assert.ok(!lines[0].endsWith('·') && !lines[0].startsWith('·'));
  assert.ok(!lines[1].endsWith('·') && !lines[1].startsWith('·'));
  assert.ok(lines[1].includes('세라') && lines[1].includes('박이서연'));
  assert.ok(!lines[1].includes('알렉산더'));

  const longName = '가나다라마바사아자차카타파하에게';
  const lines2 = wrapTitleText(`${longName} · 이서연`, 100, measure, 'ko');
  assert.ok(lines2.length >= 3);
  assert.equal(lines2[lines2.length - 1], '이서연');
  assert.ok(lines2.slice(0, -1).every((l) => !l.includes('이서연')));
});

test('validation enforces safe zone, contrast, portrait min size and language packs', () => {
  const ok = validateTitlePlate(basePlate(), { width: 1920, height: 1080 });
  assert.equal(ok.valid, true, JSON.stringify(ok.errors));
  assert.equal(ok.safeZonePercent, 15);
  assert.ok(ok.contrastRatio > 20);
  assert.equal(basePlate().style.position.y, 0.66);
  assert.ok(basePlate().style.backdropScrimAlpha >= 140);
  assert.ok(!ok.warnings.some((w) => w.code === 'TITLEPLATE_CONTRAST_BACKGROUND_ASSUMED'));
  assert.ok(ok.lines.some((l) => l.includes('김민준')));

  const lowContrast = basePlate();
  lowContrast.style.color = '#101010';
  const low = validateTitlePlate(lowContrast, { width: 1920, height: 1080 });
  assert.equal(low.valid, false);
  assert.ok(low.errors.some((e) => e.code === 'TITLEPLATE_CONTRAST_LOW'));

  const out = basePlate();
  out.style.position = { x: 0.01, y: 0.01 };
  const outRep = validateTitlePlate(out, { width: 1920, height: 1080 });
  assert.ok(outRep.errors.some((e) => e.code === 'TITLEPLATE_SAFE_ZONE'));

  const portrait = basePlate();
  portrait.style.fontSizePx = 30;
  const portraitRep = validateTitlePlate(portrait, { width: 1080, height: 1920 });
  assert.ok(portraitRep.errors.some((e) => e.code === 'TITLEPLATE_MIN_FONT_SIZE'));

  const ja = basePlate();
  ja.language = 'ja';
  const jaRep = validateTitlePlate(ja, { width: 1920, height: 1080 });
  assert.equal(jaRep.valid, true, JSON.stringify(jaRep.errors));
  assert.equal(jaRep.safeZonePercent, 12);
  assert.ok(LANGUAGE_PACKS.ja.writingModes.includes('vertical'));
});

test('Korean copy review hook warns on AI phrasing until approved', () => {
  const plate = basePlate();
  plate.fields.subtitle = '';
  plate.hooks.copyReview.status = 'not_run';
  plate.fields.date = '특별한 순간 2027-05-22';
  const rep = validateTitlePlate(plate, { width: 1920, height: 1080 });
  assert.ok(rep.warnings.some((w) => w.code === 'TITLEPLATE_KO_COPY_REVIEW'));
  assert.ok(rep.copyReview.issues.length > 0);
  plate.hooks.copyReview.status = 'approved';
  const approved = validateTitlePlate(plate, { width: 1920, height: 1080 });
  assert.equal(approved.warnings.some((w) => w.code === 'TITLEPLATE_KO_COPY_REVIEW'), false);
});

test('recipe creates updates removes deterministically', () => {
  const recipe = {
    recipeId: 'pt01-recipe',
    steps: [
      { op: 'describe', templateId: TITLE_PLATE_TEMPLATE_ID },
      { op: 'validate', plate: { templateId: TITLE_PLATE_TEMPLATE_ID, language: 'ko', fields: { groomName: '김민준', brideName: '이서연', date: '2027-05-22' } } },
      {
        op: 'create',
        plate: {
          id: 'pt_recipe',
          templateId: TITLE_PLATE_TEMPLATE_ID,
          name: '레시피 타이틀',
          language: 'ko',
          fields: { groomName: '김민준', brideName: '이서연', date: '2027-05-22' },
          hooks: { copyReview: { status: 'approved' } },
        },
      },
      { op: 'update', id: 'pt_recipe', plate: { fields: { groomName: '김철수' } } },
      { op: 'remove', id: 'pt_recipe' },
    ],
  };
  const out = runTitlePlateRecipe(createTitlePlateState(), recipe);
  assert.equal(out.ok, true, JSON.stringify(out.steps));
  assert.equal(out.state.plates.length, 0);
  assert.equal(out.activeId, null);
});

test('Japanese kinsoku applies on character fallback and portrait date min is error', () => {
  const measure = (s) => [...s].length * 10;
  const lines = wrapTitleText('あいうえお、かきくけこ', 50, measure, 'ja');
  assert.ok(lines.every((l) => !l.startsWith('、')));
  assert.ok(lines.every((l) => [...l].length <= 5));
  assert.equal(lines.join(''), 'あいうえお、かきくけこ');
  const lines2 = wrapTitleText('あいうえ（かきくけこ', 50, measure, 'ja');
  assert.ok(lines2.every((l) => !l.endsWith('（')));
  assert.equal(lines2.join(''), '아いうえ（かきくけこ'.replace('아', 'あ'));

  const portrait = basePlate();
  portrait.style.fontSizePx = 50;
  const rep = validateTitlePlate(portrait, { width: 1080, height: 1920 });
  assert.ok(rep.errors.some((e) => e.code === 'TITLEPLATE_DATE_FONT_SMALL'));
  portrait.style.fontSizePx = 60;
  const ok = validateTitlePlate(portrait, { width: 1080, height: 1920 });
  assert.equal(ok.valid, true, JSON.stringify(ok.errors));
});

test('long Korean eojeol keeps particle at break boundary', () => {
  const measure = (s) => [...s].length * 10;
  const lines = wrapTitleText('가나다라마바사아자차카타파하에게', 150, measure, 'ko');
  assert.equal(lines.length, 2);
  assert.ok(lines[1].endsWith('에게'));
  assert.ok(lines.every((l) => [...l].length * 10 <= 150));
});
