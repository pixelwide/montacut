import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('§2-2: tool-mode pointer system aligns select grab/trim/roll and razor vertical-line cursor with active mode', () => {
  const tl = read('src/components/editor/TimelineDom.svelte');
  assert.match(tl, /data-tool-mode=\{toolMode\}/);
  assert.match(tl, /\.timeline-shell\[data-tool-mode='select'\] \.clip-box\s*\{[^}]*cursor:\s*grab;/s);
  assert.match(tl, /\.timeline-shell\[data-tool-mode='select'\] \.clip-box\.dragging\s*\{[^}]*cursor:\s*grabbing;/s);
  assert.match(tl, /\.timeline-shell\[data-tool-mode='select'\] \.clip-box \.edge-handle\s*\{[^}]*cursor:\s*col-resize;/s);
  assert.match(tl, /\.timeline-shell\[data-tool-mode='select'\] \.clip-box \.roll-handle\s*\{[^}]*cursor:\s*ew-resize;/s);
  assert.match(tl, /\.timeline-shell\[data-tool-mode='select'\] \.track-lane\s*\{[^}]*cursor:\s*default;/s);
  assert.match(tl, /\.timeline-shell\[data-tool-mode='select'\] \.ruler-lane\s*\{[^}]*cursor:\s*ew-resize;/s);
  assert.match(tl, /\.timeline-shell\[data-tool-mode='razor'\] \.clip-box,[\s\S]*?\.timeline-shell\[data-tool-mode='razor'\] \.ruler-lane,[\s\S]*?\.timeline-shell\[data-tool-mode='razor'\] \.range-rail,[\s\S]*?cursor:\s*var\(--mc-razor-cursor\);/s);
  assert.match(tl, /aria-pressed=\{toolMode === 'select'\}/);
  assert.match(tl, /aria-pressed=\{toolMode === 'razor'\}/);
});

test('§2-3 / M-04: timeline toolbar is icon-only, global snap and track magnet are separated, zoom is integrated', () => {
  const tl = read('src/components/editor/TimelineDom.svelte');
  const icon = read('src/components/editor/EditorIcon.svelte');
  assert.ok(icon.includes("'magnet'"));
  assert.match(tl, /data-testid="timeline-split-btn"[\s\S]*?<EditorIcon name="split"/);
  assert.match(tl, /data-testid="timeline-ripple-delete-btn"[\s\S]*?<EditorIcon name="trash"/);
  assert.ok(!tl.includes('class="tbtn icon-text"'), 'timeline toolbar buttons must be icon-only');
  assert.match(tl, /data-testid="timeline-snap-toggle"[\s\S]*?data-snap-scope="global"[\s\S]*?aria-label=\{tr\(`전역 스냅/);
  assert.match(tl, /aria-label=\{tr\(`전역 스냅 \$\{snapEnabled \? '켜짐' : '꺼짐'\}`/);
  assert.match(tl, /<div class="zoom-cluster" role="group" aria-label=\{tr\('타임라인 줌'/);
  assert.match(tl, /class="zoom-cluster"[\s\S]*?aria-label=\{tr\('타임라인 축소'[\s\S]*?<EditorIcon name="zoom-out"[\s\S]*?class="zoom-readout"[\s\S]*?aria-label=\{tr\('타임라인 확대'[\s\S]*?<EditorIcon name="zoom-in"/);
  assert.ok(!tl.includes('class="lod-pill"'));
});

test('M-03 / M-05: track headers drop raw ids/contradictory labels, use icon toggles, and 3-color code tracks', () => {
  const tl = read('src/components/editor/TimelineDom.svelte');
  const css = read('src/app.css');
  // Human labels only; no raw track_id text or "· 영상+음성" contradiction in header.
  assert.match(tl, /<strong>\{trackDisplayLabel\(track\)\}<\/strong>/);
  assert.ok(!tl.includes('<strong>{track.track_id}</strong>'));
  assert.ok(!tl.includes("' · 영상+음성'"));
  assert.ok(!tl.includes('magnetic_mode →'));
  assert.match(tl, /aria-label=\{tr\(`트랙 출력 \$\{track\.export_enabled \? '켜짐' : '꺼짐'\}`/);
  assert.match(tl, /title=\{tr\(`트랙 출력 \$\{track\.export_enabled \? '켜짐' : '꺼짐'\}`/);
  assert.match(tl, /aria-label=\{tr\(`트랙 마그네틱 모드 \$\{track\.magnetic_mode \? '켜짐' : '꺼짐'\}`/);
  assert.match(tl, /title=\{tr\(`트랙 마그네틱 모드 \$\{track\.magnetic_mode \? '켜짐' : '꺼짐'\}/);
  assert.match(tl, /class:track-tone-video=/);
  assert.match(tl, /class:track-tone-master=/);
  assert.match(tl, /class:track-tone-guide=/);
  for (const token of ['--mc-track-video:', '--mc-track-master:', '--mc-track-guide:', '--mc-track-guide-stripe:']) {
    assert.ok(css.includes(token), `missing track color token ${token}`);
  }
  assert.match(tl, /\.tl-row\.track-tone-guide \.track-header,[\s\S]*?repeating-linear-gradient\(/);
  assert.match(tl, /\.tl-row\.track-tone-guide \.clip-box[\s\S]*?repeating-linear-gradient\(/);
});

test('I-04: ruler is continuous with major/minor ticks and hint bar is gone', () => {
  const tl = read('src/components/editor/TimelineDom.svelte');
  assert.match(tl, /function rulerMajorStepFrames/);
  assert.match(tl, /function rulerMinorStepFrames/);
  assert.match(tl, /--ruler-x0:/);
  assert.match(tl, /--ruler-major:/);
  assert.match(tl, /--ruler-minor:/);
  assert.match(tl, /\.ruler-lane\s*\{[\s\S]*?linear-gradient\(to right[\s\S]*?background-repeat:\s*repeat-x;/);
  assert.ok(!tl.includes('range-hint'));
});
