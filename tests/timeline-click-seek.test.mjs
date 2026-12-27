import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createPlayheadPreviewControl } from '../src/modules/playhead-preview-control.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function functionBody(source, name) {
  const patterns = [
    `async function ${name}(`,
    `function ${name}(`,
    `async fn ${name}(`,
    `fn ${name}(`,
  ];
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

test('빈 영역·트랙 클릭은 클릭 지점으로 seek하고 구간 선택 드래그 중에는 seek하지 않는다', () => {
  const tl = read('src/components/editor/TimelineDom.svelte');
  const up = functionBody(tl, 'handleWindowPointerUp');
  assert.match(
    up,
    /const clicked =\s*!finished\.moved \|\|\s*\(ev !== undefined && isTimelineClick\(finished\.startX, ev\.clientX, 5\)\);\s*if \(clicked\) \{[\s\S]*?onSeek\(laneFrameFromClientX\(finished\.startX\)\);\s*if \(!finished\.fromRuler\) onRangeChange\(null\);\s*return;\s*\}/,
  );
  const afterClick = up.slice(up.indexOf('const next = resolveRangeDrag'));
  assert.doesNotMatch(afterClick, /onSeek\(/);

  const move = functionBody(tl, 'handleWindowPointerMove');
  const rangeBranch = move.slice(move.indexOf('if (rangeDrag)'), move.indexOf('if (!dragState) return;'));
  assert.match(rangeBranch, /isTimelineClick\(rangeDrag\.startX, ev\.clientX, 5\)/);
  assert.doesNotMatch(rangeBranch, /onSeek\(/);
});

test('클립 클릭은 선택과 클릭 지점 seek를 함께 수행하고 드래그 후에는 seek하지 않는다', () => {
  const tl = read('src/components/editor/TimelineDom.svelte');
  const clipClick = functionBody(tl, 'handleClipClick');
  assert.match(clipClick, /if \(suppressClipClick\) \{\s*suppressClipClick = false;\s*return;\s*\}/);
  assert.match(clipClick, /onSelectClips\(/);
  assert.match(clipClick, /onSeek\(laneFrameFromClientX\(ev\.clientX\)\)/);

  const move = functionBody(tl, 'handleWindowPointerMove');
  assert.match(move, /if \(!isTimelineClick\(dragState\.startX, ev\.clientX\)\) suppressClipClick = true;/);
  assert.match(functionBody(tl, 'startMoveDrag'), /suppressClipClick = false;/);
});

test('재생 중 클릭 seek는 위치 이동 후 재생 상태를 유지한다', () => {
  const shell = read('src/components/editor/EditorShell.svelte');
  const seek = functionBody(shell, 'seekTo');
  assert.match(seek, /playheadFrame = clamped;/);
  assert.match(seek, /sendViewIntent\(\{ seek_frame: clamped, epoch: scrubEpoch \}\)/);
  assert.match(seek, /if \(isPlaying\)/);
  assert.match(seek, /controlPlayback\(\{ action: 'stop' \}\)/);
  assert.match(seek, /controlPlayback\(\{ action: 'play', start_frame: clamped, rate: playbackRate \}\)/);
  assert.match(seek, /await presentAt\(clamped, ep\)/);

  const server = read('desktop/src/server.rs');
  const playback = functionBody(server, 'api_detached_playback');
  assert.ok(
    (playback.match(/playback_generation\.fetch_add\(1, Ordering::AcqRel\)/g) ?? []).length >= 2,
    'stop/pause/toggle must invalidate the old playback generation so stale done ticks do not stop playback',
  );

  const control = createPlayheadPreviewControl({ duration: 10, fps: 30 });
  control.play();
  const sought = control.seek(4.5);
  assert.equal(sought.position, 4.5);
  assert.equal(sought.state, 'playing');
  assert.equal(sought.isPlaying, true);
});

test('빨간 편집 라인은 1px 두께이며 정수 픽셀 위치에 그려진다', () => {
  const tl = read('src/components/editor/TimelineDom.svelte');
  assert.match(tl, /\.playhead-line\s*\{[\s\S]*?width:\s*1px;/);
  assert.match(tl, /data-testid="playhead-line"/);
  assert.match(tl, /style="left: \{Math\.round\(190 \+ frameToX\(playheadFrame, pxPerSec, fps, scrollPx\)\)\}px"/);
});
