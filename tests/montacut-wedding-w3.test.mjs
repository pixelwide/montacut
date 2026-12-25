import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  GRADE_FIXED_ORDER,
  LUT_CUBE_SIZE,
  LUT_FILE,
  LUT_MIX_TICKS,
  SUBTITLE_SAFE_ZONE,
  WEDDING_SUBTITLE_STYLE,
  clampSubtitleBoxY,
  previewSubtitle,
  FORBIDDEN_DEFAULTS,
  W3_ERROR_CODES,
  addSubtitle,
  applyWeddingAction,
  buildWeddingGradeLayers,
  buildWeddingGradePlan,
  createWeddingState,
  ensureGradeBlockAtTop,
  normalizeWeddingState,
  normalizeTypography,
  setFilmTexture,
  setLookLut,
  setSkinGuard,
  setSubtitleEditing,
  subtitleCounter,
  w3ForbiddenAudit,
  weddingSummary,
} from '../src/modules/montacut-wedding.mjs';

test('W3 grading is a fixed 3-stage block at the top of the effect stack', () => {
  let state = createWeddingState();
  assert.deepEqual(state.grading.fixedOrder, [...GRADE_FIXED_ORDER]);
  assert.deepEqual([...GRADE_FIXED_ORDER], ['lookLut', 'skinGuard', 'filmTexture']);
  const layers = buildWeddingGradeLayers(state.grading);
  assert.deepEqual(layers.map((l) => l.id), [
    'wedding-look-lut',
    'wedding-skin-guard',
    'wedding-film-grain',
    'wedding-film-vignette',
  ]);
  const existing = [
    { id: 'other-color', kind: 'video', type: 'color', enabled: true, params: {} },
    { id: 'wedding-film-vignette', kind: 'video', type: 'vignette', enabled: true, params: {} },
  ];
  const stacked = ensureGradeBlockAtTop(existing, state.grading);
  assert.deepEqual(stacked.slice(0, 4).map((l) => l.id), layers.map((l) => l.id));
  assert.equal(stacked.length, 5);
  assert.equal(stacked[4].id, 'other-color');
});

test('W3 Look LUT applies .cube 33 with color 70 / B&W 100 magnetic ticks', () => {
  let state = createWeddingState();
  assert.equal(state.grading.lookLut.file, LUT_FILE);
  assert.equal(state.grading.lookLut.cubeSize, LUT_CUBE_SIZE);
  assert.equal(state.grading.lookLut.cubeSize, 33);
  assert.deepEqual(state.grading.lookLut.ticks, [...LUT_MIX_TICKS]);
  assert.equal(state.grading.lookLut.mode, 'color');
  assert.equal(state.grading.lookLut.mix, 0.7);

  // 72% snaps to the 70% magnet tick.
  const snapped = setLookLut(state.grading, { mix: 0.72 });
  assert.equal(snapped.lookLut.mix, 0.7);
  const mid = setLookLut(state.grading, { mix: 0.85 });
  assert.equal(mid.lookLut.mix, 0.85);
  const bw = setLookLut(state.grading, { mode: 'bw' });
  assert.equal(bw.lookLut.mode, 'bw');
  assert.equal(bw.lookLut.mix, 1.0);
  const bwSnap = setLookLut(state.grading, { mix: 0.98 });
  assert.equal(bwSnap.lookLut.mix, 1.0);
  assert.throws(() => setLookLut(state.grading, { file: 'look.png' }), (e) => e.code === W3_ERROR_CODES.LUT_CUBE_INVALID);
  assert.throws(() => setLookLut(state.grading, { mix: NaN }), (e) => e.code === W3_ERROR_CODES.LUT_MIX_INVALID);
  assert.throws(() => setLookLut(state.grading, { mode: 'sepia' }), (e) => e.code === W3_ERROR_CODES.LUT_MODE_INVALID);

  // Real 33^3 .cube file is shipped.
  const cube = fs.readFileSync(new URL(`../${LUT_FILE}`, import.meta.url), 'utf8');
  assert.match(cube, /LUT_3D_SIZE 33/);
  const dataLines = cube.split('\n').filter((l) => l && /^[0-9]/.test(l));
  assert.equal(dataLines.length, 33 ** 3);
});

test('W3 skin guard default ON standard/strong and film texture separate non-baked layers', () => {
  const state = createWeddingState();
  assert.equal(state.grading.skinGuard.enabled, true);
  assert.equal(state.grading.skinGuard.level, 'standard');
  const strong = setSkinGuard(state.grading, { level: 'strong' });
  assert.equal(strong.skinGuard.level, 'strong');
  assert.equal(setSkinGuard(state.grading, { enabled: false }).skinGuard.enabled, false);
  assert.throws(() => setSkinGuard(state.grading, { level: 'max' }), (e) => e.code === W3_ERROR_CODES.SKIN_GUARD_INVALID);

  const tex = setFilmTexture(state.grading, { grain: 'editorial', vignette: 'subtle' });
  assert.equal(tex.filmTexture.grain, 'editorial');
  assert.equal(tex.filmTexture.vignette, 'subtle');
  assert.equal(tex.filmTexture.separateLayers, true);
  assert.equal(tex.filmTexture.baked, false);
  for (const preset of ['off', 'subtle', 'editorial']) {
    const t = setFilmTexture(state.grading, { grain: preset, vignette: preset });
    assert.equal(t.filmTexture.grain, preset);
    assert.equal(t.filmTexture.vignette, preset);
  }
  assert.throws(() => setFilmTexture(state.grading, { baked: true }), (e) => e.code === W3_ERROR_CODES.TEXTURE_BAKING_FORBIDDEN);
  assert.throws(() => setFilmTexture(state.grading, { grain: 'heavy' }), (e) => e.code === W3_ERROR_CODES.FILM_TEXTURE_INVALID);
});

test('W3 preview CSS and output filter plan share one signature (preview=output evidence)', () => {
  for (const grading of [
    createWeddingState().grading,
    setLookLut(createWeddingState().grading, { mode: 'bw' }),
    setFilmTexture(setSkinGuard(createWeddingState().grading, { level: 'strong' }), { grain: 'subtle', vignette: 'editorial' }),
  ]) {
    const plan = buildWeddingGradePlan(grading);
    assert.equal(plan.match, true);
    assert.equal(plan.preview.signature, plan.output.signature);
    assert.equal(plan.signature, plan.preview.signature);
    assert.ok(plan.previewCssFilter.length > 0);
    assert.ok(plan.outputFilters.length > 0);
    assert.deepEqual(plan.layers.slice(0, 2).map((l) => l.type), ['lut', 'skinGuard']);
  }
  const colorPlan = buildWeddingGradePlan(createWeddingState().grading);
  assert.match(colorPlan.previewCssFilter, /saturate\(0\.958\)/);
  const bwPlan = buildWeddingGradePlan(setLookLut(createWeddingState().grading, { mode: 'bw' }));
  assert.match(bwPlan.previewCssFilter, /grayscale\(1\.000\)/);
  assert.ok(bwPlan.outputFilters.includes('hue=s=0'));
});

test('W3 typography pins M1/M2 Noto Serif KR + Cormorant and collapses other fonts', () => {
  for (const moodId of ['M1', 'M2']) {
    const state = applyWeddingAction(createWeddingState(), { action: 'select_mood', moodId });
    assert.deepEqual(state.typography.pair, ['Noto Serif KR', 'Cormorant']);
    assert.equal(state.typography.pinned, true);
    assert.equal(state.typography.accordionOpen, false);
  }
  const state = createWeddingState();
  assert.deepEqual(state.typography.pair, ['Noto Serif KR', 'Cormorant']);
  assert.equal(state.typography.accordionOpen, false);
  const open = applyWeddingAction(state, { action: 'set_font_accordion', open: true });
  assert.equal(open.typography.accordionOpen, true);
  const closed = applyWeddingAction(open, { action: 'set_font_accordion', open: false });
  assert.equal(closed.typography.accordionOpen, false);
});

test('W3 subtitle edit auto-lights 15% safe zone 1344x756 and counter warns amber at 10', () => {
  assert.equal(SUBTITLE_SAFE_ZONE.percent, 15);
  assert.equal(SUBTITLE_SAFE_ZONE.width, 1344);
  assert.equal(SUBTITLE_SAFE_ZONE.height, 756);
  let typo = createWeddingState().typography;
  assert.equal(typo.safeZone.visible, false);
  const editing = setSubtitleEditing(typo, true);
  assert.equal(editing.subtitleEditing, true);
  assert.equal(editing.safeZone.visible, true);
  assert.equal(editing.safeZone.width, 1344);
  assert.equal(editing.safeZone.height, 756);

  let state = createWeddingState();
  state = applyWeddingAction(state, { action: 'set_subtitle_editing', editing: true });
  assert.equal(state.typography.safeZone.visible, true);
  for (let i = 1; i <= 9; i += 1) {
    state = applyWeddingAction(state, { action: 'add_subtitle', id: `s${i}`, text: `자막 ${i}`, slotId: 'S02' });
  }
  let c = subtitleCounter(state.typography.subtitles);
  assert.equal(c.count, 9);
  assert.equal(c.state, 'target');
  assert.equal(c.warn, false);
  state = applyWeddingAction(state, { action: 'add_subtitle', id: 's10', text: '자막 10', slotId: 'S02' });
  c = subtitleCounter(state.typography.subtitles);
  assert.equal(c.count, 10);
  assert.equal(c.state, 'warn');
  assert.equal(c.warn, true);
  assert.equal(c.amber, true);
  assert.match(c.label, /앰버 경고/);
  const summary = weddingSummary(state);
  assert.equal(summary.w3.typography.counter.warn, true);
  assert.equal(summary.w3.typography.safeZone.width, 1344);
});

test('wedding subtitle style always disables bars, clamps bottom and previews one selected subtitle', () => {
  assert.equal(WEDDING_SUBTITLE_STYLE.backgroundAlpha, 0);
  const typography = normalizeTypography({
    subtitleStyle: { backgroundAlpha: 176 },
    subtitles: [{ id: 'one', text: '첫 문장' }, { id: 'two', text: '우리, 결혼합니다' }],
  });
  assert.equal(typography.subtitleStyle.backgroundAlpha, 0);
  const y = clampSubtitleBoxY(999, 100, 1080);
  assert.equal(y, 818);
  assert.ok(y + 100 <= 918);
  assert.equal(clampSubtitleBoxY(999, 0, 1080), 918);
  assert.deepEqual(previewSubtitle(typography.subtitles, 'one'), { id: 'one', text: '첫 문장', slotId: null });
  assert.deepEqual(previewSubtitle(typography.subtitles, 'missing'), { id: 'two', text: '우리, 결혼합니다', slotId: null });
  assert.equal(previewSubtitle([], 'missing'), null);
});

test('W3 forbidden defaults absent: no pink/gold gradient, heart, calligraphy default or one-click autoedit', () => {
  assert.deepEqual({ ...FORBIDDEN_DEFAULTS }, {
    pinkGoldGradient: false,
    heartIcon: false,
    calligraphyDefault: false,
    oneClickAutoEdit: false,
  });
  const state = createWeddingState();
  const audit = w3ForbiddenAudit(state);
  assert.equal(audit.pinkGoldGradient, false);
  assert.equal(audit.heartIcon, false);
  assert.equal(audit.calligraphyDefault, false);
  assert.equal(audit.oneClickAutoEdit, false);
  assert.equal(audit.blackSubtitleBar, false);
  assert.equal(audit.accordionCollapsed, true);
  assert.equal(state.typography.subtitleBar.blackBar, false);
  assert.equal(state.typography.subtitleBar.toggleAllowed, false);
  assert.equal(state.typography.subtitleBar.blocked, true);
});

test('W3 actions persist through normalizeWeddingState roundtrip', () => {
  let state = createWeddingState();
  state = applyWeddingAction(state, { action: 'set_look_lut', mode: 'bw' });
  state = applyWeddingAction(state, { action: 'set_skin_guard', level: 'strong', enabled: true });
  state = applyWeddingAction(state, { action: 'set_film_texture', grain: 'subtle', vignette: 'editorial' });
  state = applyWeddingAction(state, { action: 'set_subtitle_editing', editing: true });
  state = applyWeddingAction(state, { action: 'add_subtitle', id: 's1', text: '우리, 결혼합니다', slotId: 'S01' });
  const restored = normalizeWeddingState(JSON.parse(JSON.stringify(state)));
  assert.equal(restored.grading.lookLut.mode, 'bw');
  assert.equal(restored.grading.lookLut.mix, 1.0);
  assert.equal(restored.grading.skinGuard.level, 'strong');
  assert.equal(restored.grading.filmTexture.grain, 'subtle');
  assert.equal(restored.grading.filmTexture.vignette, 'editorial');
  assert.equal(restored.typography.safeZone.visible, true);
  assert.equal(restored.typography.subtitles.length, 1);
});
