import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('하단 상태 표시줄은 선택 상태(클립·구간·길이)와 편집 동작을 함께 항상 표시한다', () => {
  const shell = read('src/components/editor/EditorShell.svelte');
  const status = read('src/components/editor/EditorStatusBar.svelte');

  // Always-rendered app-bottom status bar inside the editor boot layout.
  const bootStart = shell.indexOf('{#if boot}');
  const statusIdx = shell.indexOf('<EditorStatusBar', bootStart);
  const conflictIdx = shell.indexOf('{#if conflictState}', bootStart);
  assert.ok(statusIdx > bootStart && statusIdx < conflictIdx, 'status bar must render in boot layout before modals');
  assert.match(shell, /import EditorStatusBar from '\.\/EditorStatusBar\.svelte';/);
  assert.match(shell, /onEffectiveRangeChange=\{\(range\) => \(liveRangeSelection = range\)\}/);

  // Selection state: range, selected clip, length, idle fallback.
  assert.match(status, /data-testid="selection-status"/);
  assert.match(status, /data-testid="range-summary"/);
  assert.match(status, /data-testid="status-clip-summary"/);
  assert.match(status, /data-testid="status-idle-summary"/);
  assert.match(status, /formatRangeLabel\(rangeSelection, fps\)/);
  assert.match(status, /selectedDurationFrames/);
  assert.match(status, /selectedClips\[0\]\.clip_id/);
  assert.match(status, /선택 없음/);
  assert.match(status, /aria-live="polite"/);

  // Existing range actions remain wired exactly once.
  for (const action of ['split', 'delete', 'copy', 'paste', 'batch', 'export']) {
    assert.ok(status.includes(`onRangeAction('${action}'`), `missing range action ${action}`);
  }
  for (const id of [
    'range-split-btn',
    'range-delete-btn',
    'range-ripple-delete-btn',
    'range-copy-btn',
    'range-paste-btn',
    'range-speed-input',
    'range-speed-apply-btn',
    'range-volume-input',
    'range-volume-apply-btn',
    'range-style-select',
    'range-style-apply-btn',
    'range-export-btn',
    'range-clear-btn',
  ]) {
    assert.ok(status.includes(`data-testid="${id}"`), `missing ${id}`);
  }
  assert.match(status, /onRangeChange\(null\)/);
  assert.match(status, /onSplitAtPlayhead\?\.\(\)/);
  assert.match(status, /onDeleteRipple\?\.\(\)/);

  // Fixed slot: height cannot collapse or expand with selection, so layout does not shift.
  const barCss = status.match(/\.editor-status-bar\s*\{([^}]*)\}/s)?.[1] ?? '';
  assert.match(barCss, /flex:\s*0 0 auto;/);
  assert.match(barCss, /height:\s*46px;/);
  assert.match(barCss, /min-height:\s*46px;/);
  assert.match(barCss, /max-height:\s*46px;/);
  assert.match(barCss, /overflow:\s*hidden;/);
});

test('타임라인 편집 영역 클릭·드래그 시 하단 상태 표시줄로 실시간 구간이 전달되고 기존 동작이 유지된다', () => {
  const tl = read('src/components/editor/TimelineDom.svelte');
  assert.match(tl, /onEffectiveRangeChange\?: \(range: RangeFrames \| null\) => void;/);
  assert.match(tl, /\$effect\(\(\) => \{\s*onEffectiveRangeChange\(effectiveRange\);\s*\}\);/);
  assert.match(tl, /const effectiveRange = \$derived\.by\(\(\): RangeFrames \| null => \{/);
  assert.match(tl, /if \(rangeDrag\)/);
  assert.match(tl, /return rangeSelection;/);
  // Shortcuts/nudging still use effectiveRange and onRangeChange.
  assert.match(tl, /nudgeRange\(effectiveRange/);
  assert.match(tl, /onRangeChange\(null\)/);
  assert.match(tl, /onSeek\(laneFrameFromClientX\(finished\.startX\)\)/);
});
