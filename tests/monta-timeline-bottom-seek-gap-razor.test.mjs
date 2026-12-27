import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function functionBody(source, name) {
  const patterns = [`async function ${name}(`, `function ${name}(`, `async fn ${name}(`, `fn ${name}(`];
  let start = -1;
  for (const pattern of patterns) {
    start = source.indexOf(pattern);
    if (start !== -1) break;
  }
  assert.notEqual(start, -1, `missing function ${name}`);
  const brace = source.indexOf('{', start);
  assert.notEqual(brace, -1, `missing body for ${name}`);
  let depth = 0;
  for (let i = brace; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(brace + 1, i);
    }
  }
  throw new Error(`unterminated function ${name}`);
}

test('timeline bottom empty space clicks seek through the shared range-drag click path', () => {
  const tl = read('src/components/editor/TimelineDom.svelte');
  assert.match(tl, /data-testid="timeline-bottom-space"/);
  assert.match(tl, /class="timeline-bottom-space"[\s\S]*?onpointerdown=\{\(e\) => startRangeDrag\(e, null\)\}/);
  assert.match(tl, /\.timeline-bottom-space\s*\{[\s\S]*?flex: 1 1 auto;[\s\S]*?min-height: 32px;/);
  assert.match(tl, /\.tl-viewport\s*\{[\s\S]*?display: flex;[\s\S]*?flex-direction: column;/);
  assert.match(tl, /\.tl-row\s*\{[\s\S]*?flex: 0 0 auto;/);
  const up = functionBody(tl, 'handleWindowPointerUp');
  assert.match(up, /if \(clicked\) \{[\s\S]*?onSeek\(laneFrameFromClientX\(finished\.startX\)\);/);
});

test('razor mode uses a vertical-line cursor and renders a frame guide on hover', () => {
  const tl = read('src/components/editor/TimelineDom.svelte');
  assert.match(tl, /--mc-razor-cursor: url\("data:image\/svg\+xml,[^"]*M12 1v22[^"]*"\) 12 12, col-resize;/);
  assert.match(tl, /data-tool-mode='razor'\] \.clip-box[\s\S]*?cursor: var\(--mc-razor-cursor\);/);
  assert.match(tl, /data-tool-mode='razor'\] \.ruler-lane[\s\S]*?cursor: var\(--mc-razor-cursor\);/);
  assert.match(tl, /data-testid="razor-guide-line"[\s\S]*?data-frame=\{razorHoverFrame\}/);
});

test('razor hover scrubs preview without moving playhead and restores on mode exit', () => {
  const tl = read('src/components/editor/TimelineDom.svelte');
  const move = functionBody(tl, 'handleTimelinePointerMove');
  assert.match(move, /if \(toolMode !== 'razor' \|\| dragState \|\| rangeDrag\) return;/);
  assert.match(move, /target\?\.closest\('\.clip-box'\)/);
  assert.match(move, /razorHoverFrame = frame;\s*onHoverScrub\(frame\);/);
  assert.doesNotMatch(move, /onSeek\(/);
  assert.match(functionBody(tl, 'handleTimelinePointerLeave'), /onHoverScrub\(null\)/);
  assert.match(tl, /onHoverScrub\?: \(frame: number \| null\) => void;/);

  const shell = read('src/components/editor/EditorShell.svelte');
  assert.match(shell, /let hoverScrubFrame = \$state<number \| null>\(null\);/);
  assert.match(shell, /if \(toolMode !== 'razor' && hoverScrubFrame !== null\) \{\s*hoverScrubFrame = null;/);
  assert.match(shell, /previewFrame=\{toolMode === 'razor' \? \(hoverScrubFrame \?\? dragPreviewFrame\) : dragPreviewFrame\}/);
  assert.match(shell, /previewFrameKind=\{toolMode === 'razor' && hoverScrubFrame !== null \? 'hover' :/);
  assert.match(shell, /onHoverScrub=\{\(frame\) => \{\s*hoverScrubFrame = frame;/);

  const viewer = read('src/components/editor/ViewerPanel.svelte');
  assert.match(viewer, /previewFrameKind\?: 'drag' \| 'hover' \| null;/);
  assert.match(viewer, /previewFrameKind === 'hover' \? tr\('호버 스크럽'[^)]*\) : tr\('드래그 미리보기'/);
});

test('same-track clip move keeps exact gap positions unless track magnetic mode is on', () => {
  const manual = read('engine/crates/montacut-core/src/manual.rs');
  const moveBody = functionBody(manual, 'execute_manual_on_clone');
  assert.match(moveBody, /let magnetic_reorder = after[\s\S]*?t\.magnetic_mode\);/);
  assert.match(moveBody, /if contiguous && track_clips\.len\(\) > 1 && magnetic_reorder \{/);
  assert.match(moveBody, /Gapped track: push overlapping clips right/);
  const tests = read('engine/crates/montacut-core/tests/move_clip.rs');
  assert.match(tests, /drag_move_with_magnetic_off_keeps_exact_position_and_gap/);
});

test('empty gap frames preview pure black while export gaps stay black', () => {
  const decoder = read('desktop/src/decoder.rs');
  assert.match(decoder, /let empty_rgb = \[0u8, 0, 0\];/);
  assert.match(decoder, /background_rgb: if v1_frame\.is_none\(\) \{\s*Some\(\[0, 0, 0\]\)/);
  const overlay = read('desktop/src/overlay.rs');
  assert.match(overlay, /pub background_rgb: Option<\[u8; 3\]>/);
  assert.match(overlay, /let bg = opts\s*\.background_rgb\s*\.map\(\|c\| \[c\[0\], c\[1\], c\[2\], 255\]\)\s*\.unwrap_or\(\[10, 12, 16, 255\]\);/);
  const render = read('engine/crates/montacut-media/src/render.rs');
  assert.match(render, /color=c=black:s=\{\}x\{\}:r=\{\}\/\{\}:d=\{\}/);
});
