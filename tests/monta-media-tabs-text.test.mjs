import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TEXT_CLIP_DEFAULT_STYLE,
  TEXT_CLIP_PRESETS,
  TEXT_CLIP_FONT_OPTIONS,
  TEXT_CLIP_POSITION_OPTIONS,
  buildAddTextClipCommand,
  buildUpdateTextClipCommand,
  buildTextClipRecipeCall,
  defaultTextClipEndFrame,
  getTextClipPreset,
  normalizeTextClipRecipe,
  normalizeTextClipStyle,
  resolveTextClipStyle,
} from '../src/modules/monta-media-tabs-text.mjs';
import { normalizeAutoEditRecipe, AUTO_EDIT_ERROR_CODES } from '../src/modules/p65-batch-command-contract.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const fps = { num: 30, den: 1 };

test('텍스트 클립 프리셋: 제목·자막·가사·하단 이름표·큰 타이틀 등 다양한 스타일', () => {
  const ids = TEXT_CLIP_PRESETS.map((p) => p.id);
  for (const id of ['big_title', 'title', 'subtitle', 'lyric', 'lower_third', 'caption']) {
    assert.ok(ids.includes(id), `missing preset ${id}`);
  }
  assert.equal(new Set(ids).size, ids.length);
  const positions = new Set(TEXT_CLIP_POSITION_OPTIONS.map((p) => p.id));
  const fonts = new Set(TEXT_CLIP_FONT_OPTIONS.map((f) => f.id));
  for (const p of TEXT_CLIP_PRESETS) {
    assert.ok(p.label && p.description && p.defaultText);
    assert.ok(positions.has(p.style.position));
    assert.ok(fonts.has(p.style.font_family));
    assert.match(p.style.color, /^#[0-9a-f]{6}$/);
    assert.ok(p.style.font_size_px >= 8);
  }
  assert.equal(getTextClipPreset('big_title').style.position, 'middle_center');
  assert.equal(getTextClipPreset('lower_third').style.position, 'bottom_left');
});

test('스타일 정규화: 부분 입력 기본값·클램프·색상 정규화', () => {
  const style = normalizeTextClipStyle({ preset: 'title', color: '#AABBCC', font_size_px: 9999, background_alpha: -5 });
  assert.equal(style.preset, 'title');
  assert.equal(style.color, '#aabbcc');
  assert.equal(style.font_size_px, 400);
  assert.equal(style.background_alpha, 0);
  assert.equal(style.position, 'top_center');
  const fallback = normalizeTextClipStyle({ color: 'red', position: 'diagonal', font_family: 'nope' });
  assert.equal(fallback.color, TEXT_CLIP_DEFAULT_STYLE.color);
  assert.equal(fallback.position, TEXT_CLIP_DEFAULT_STYLE.position);
  assert.equal(fallback.font_family, TEXT_CLIP_DEFAULT_STYLE.font_family);
  const resolved = resolveTextClipStyle({ style: { preset: 'lyric', color: '#112233' } });
  assert.equal(resolved.preset, 'lyric');
  assert.equal(resolved.color, '#112233');
});

test('추가·수정 명령: AddSubtitle/UpdateSubtitle에 스타일과 타임라인 범위를 싣는다', () => {
  const end = defaultTextClipEndFrame(10, fps, 300);
  assert.equal(end, 100);
  const add = buildAddTextClipCommand({
    presetId: 'lower_third',
    startFrame: 15,
    endFrame: 75,
    fps,
    trackId: 'trk_sub',
    subtitleId: 'sub_fixed',
  });
  assert.equal(add.AddSubtitle.subtitle.subtitle_id, 'sub_fixed');
  assert.equal(add.AddSubtitle.subtitle.track_id, 'trk_sub');
  assert.equal(add.AddSubtitle.subtitle.tl_range.start.num, 15);
  assert.equal(add.AddSubtitle.subtitle.tl_range.end.num, 75);
  assert.equal(add.AddSubtitle.subtitle.text, '이름 · 역할');
  assert.equal(add.AddSubtitle.subtitle.style.preset, 'lower_third');
  assert.equal(add.AddSubtitle.subtitle.style.position, 'bottom_left');

  const upd = buildUpdateTextClipCommand({
    subtitleId: 'sub_fixed',
    text: '수정된 이름',
    startFrame: 20,
    endFrame: 90,
    fps,
    style: { ...add.AddSubtitle.subtitle.style, color: '#ffcc00', font_size_px: 58 },
  });
  assert.equal(upd.UpdateSubtitle.subtitle_id, 'sub_fixed');
  assert.equal(upd.UpdateSubtitle.new_text, '수정된 이름');
  assert.equal(upd.UpdateSubtitle.new_style.color, '#ffcc00');
  assert.equal(upd.UpdateSubtitle.new_style.font_size_px, 58);
  assert.equal(upd.UpdateSubtitle.new_style.position, 'bottom_left');
});

test('AI 레시피: textClips 정규화와 API 호출 봉투', () => {
  const call = buildTextClipRecipeCall([
    { text: '첫 텍스트', startFrame: 0, endFrame: 45, preset: 'title', style: { color: '#FFEE00' } },
    { subtitleId: 'sub_02', text: '수정 텍스트', startFrame: 60, endFrame: 120, style: { preset: 'lyric' } },
  ]);
  assert.equal(call.method, 'POST');
  assert.equal(call.path, '/api/text-clips/recipe');
  assert.equal(call.payload.textClips.length, 2);
  assert.equal(call.payload.textClips[0].style.preset, 'title');
  assert.equal(call.payload.textClips[0].style.color, '#ffee00');
  assert.equal(call.payload.textClips[1].subtitleId, 'sub_02');

  const recipe = normalizeAutoEditRecipe({
    recipeId: 'r_text',
    clips: [{ assetId: 'ast_a', srcRange: { start: 0, end: 30 } }],
    sound: { assetId: 'ast_m' },
    textClips: [{ text: '레시피 텍스트', startFrame: 0, endFrame: 30, preset: 'big_title' }],
  });
  assert.equal(recipe.textClips.length, 1);
  assert.equal(recipe.textClips[0].style.preset, 'big_title');
  assert.equal(recipe.textClips[0].subtitleId, null);

  assert.throws(
    () => normalizeAutoEditRecipe({
      recipeId: 'r_bad',
      clips: [{ assetId: 'ast_a', srcRange: { start: 0, end: 30 } }],
      sound: { assetId: 'ast_m' },
      textClips: [{ text: ' ', startFrame: 0, endFrame: 30 }],
    }),
    (e) => e.code === AUTO_EDIT_ERROR_CODES.TEXT_CLIP_INVALID,
  );
  assert.throws(() => normalizeTextClipRecipe([{ text: 'x', startFrame: 5, endFrame: 5 }]), TypeError);
});

test('UI 배선: 미디어/텍스트 탭, 프리셋 카드, 인스펙터 스타일 편집, API 헬퍼', () => {
  const bin = read('src/components/editor/MediaBin.svelte');
  assert.match(bin, /role="tablist"[\s\S]*?data-testid="media-bin-tab-media"[\s\S]*?data-testid="media-bin-tab-text"/);
  assert.match(bin, /data-testid="media-bin-text-panel"/);
  assert.match(bin, /TEXT_CLIP_PRESETS as preset/);
  assert.match(bin, /data-testid=\{`text-clip-preset-\$\{preset\.id\}`\}/);
  assert.match(bin, /buildAddTextClipCommand\(/);
  assert.match(bin, /onSelectSubtitle\?\.\(subtitleId\)/);

  const inspector = read('src/components/editor/InspectorPanel.svelte');
  assert.match(inspector, /data-testid="text-clip-style-controls"/);
  for (const id of ['text-clip-font-select', 'text-clip-size-input', 'text-clip-color-input', 'text-clip-position-select']) {
    assert.ok(inspector.includes(`data-testid="${id}"`), `missing ${id}`);
  }
  assert.match(inspector, /buildUpdateTextClipCommand\(/);
  const mod = read('src/modules/monta-media-tabs-text.mjs');
  assert.match(mod, /new_style:/);

  const api = read('src/lib/editor/api.ts');
  assert.match(api, /\/api\/text-clips\/recipe/);
  assert.match(api, /applyTextClipRecipe/);
});
