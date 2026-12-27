import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const between = (src, start, end) => {
  const i = src.indexOf(start);
  assert.ok(i >= 0, `missing ${start}`);
  const j = src.indexOf(end, i + start.length);
  assert.ok(j > i, `missing ${end}`);
  return src.slice(i, j);
};

test('H88 Sol-2: seek fixes one sequence and checks latest after play and in catch', () => {
  const shell = read('src/components/editor/EditorShell.svelte');
  const present = between(shell, 'async function presentAt', 'let playbackRestartSeq');
  assert.match(present, /async function presentAt\(frame: number, epoch\?: number\)/);
  assert.match(present, /const ep = epoch \?\? \+\+scrubEpoch;/);

  const seek = between(shell, 'async function seekTo', 'function applyEditOutcome');
  assert.match(seek, /scrubEpoch \+= 1;\s*const ep = scrubEpoch;/);
  assert.match(seek, /void sendViewIntent\(\{ seek_frame: clamped, epoch: scrubEpoch \}\)/);
  assert.match(
    seek,
    /await controlPlayback\(\{ action: 'play', start_frame: clamped, rate: playbackRate \}\);\s*if \(restartSeq !== playbackRestartSeq \|\| !isPlaying\) return;/,
  );
  assert.match(
    seek,
    /catch \(err\) \{\s*if \(restartSeq !== playbackRestartSeq\) return;\s*isPlaying = false;/,
  );
  assert.match(seek, /await presentAt\(clamped, ep\)/);
});
