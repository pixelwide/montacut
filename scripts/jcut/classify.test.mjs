import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeClipGeometry, hasValidTimes } from './classify.mjs';

function clip(overrides = {}) {
  return {
    id: 'c1',
    track: 'V1',
    videoStartMs: 0,
    videoEndMs: 4000,
    audioStartMs: 0,
    audioEndMs: 4000,
    ...overrides,
  };
}

test('비디오와 오디오가 같으면 sync로 분류한다', () => {
  const g = analyzeClipGeometry(clip());
  assert.equal(g.valid, true);
  assert.equal(g.classification, 'sync');
  assert.equal(g.leadMs, 0);
  assert.equal(g.tailMs, 0);
  assert.equal(g.startOffsetMs, 0);
  assert.equal(g.endOffsetMs, 0);
  assert.equal(g.videoDurationMs, 4000);
  assert.equal(g.audioDurationMs, 4000);
});

test('오디오가 먼저 시작하면 j_cut으로 분류한다', () => {
  const g = analyzeClipGeometry(clip({ videoStartMs: 200, audioStartMs: 0, videoEndMs: 4200, audioEndMs: 4200 }));
  assert.equal(g.classification, 'j_cut');
  assert.equal(g.leadMs, 200);
  assert.equal(g.tailMs, 0);
  assert.equal(g.startOffsetMs, -200);
});

test('오디오가 늦게 끝나면 l_cut으로 분류한다', () => {
  const g = analyzeClipGeometry(clip({ audioEndMs: 4300 }));
  assert.equal(g.classification, 'l_cut');
  assert.equal(g.tailMs, 300);
  assert.equal(g.leadMs, 0);
  assert.equal(g.endOffsetMs, 300);
});

test('오디오가 양쪽으로 넘치면 j_l_cut으로 분류한다', () => {
  const g = analyzeClipGeometry(clip({ videoStartMs: 200, videoEndMs: 4200, audioStartMs: 0, audioEndMs: 4400 }));
  assert.equal(g.classification, 'j_l_cut');
  assert.equal(g.leadMs, 200);
  assert.equal(g.tailMs, 200);
  assert.equal(g.maxObservedOffsetMs, 200);
});

test('오디오가 비디오 안쪽에 있으면 mismatch로 분류한다', () => {
  const g = analyzeClipGeometry(clip({ audioStartMs: 500, audioEndMs: 3500 }));
  assert.equal(g.classification, 'mismatch');
  assert.equal(g.leadMs, 0);
  assert.equal(g.tailMs, 0);
  assert.equal(g.startOffsetMs, 500);
  assert.equal(g.endOffsetMs, -500);
});

test('오디오 시작이 비디오보다 늦고 끝이 같으면 mismatch로 분류한다', () => {
  const g = analyzeClipGeometry(clip({ audioStartMs: 300 }));
  assert.equal(g.classification, 'mismatch');
  assert.equal(g.startOffsetMs, 300);
});

test('음수 길이도 기하 계산을 수행한다', () => {
  const g = analyzeClipGeometry(clip({ videoStartMs: 1000, videoEndMs: 500, audioStartMs: 800, audioEndMs: 400 }));
  assert.equal(g.valid, true);
  assert.equal(g.videoDurationMs, -500);
  assert.equal(g.audioDurationMs, -400);
});

test('시간값이 유효하지 않으면 invalid를 반환한다', () => {
  const g = analyzeClipGeometry(clip({ audioEndMs: Number.NaN }));
  assert.equal(g.valid, false);
  assert.equal(g.classification, 'invalid');
  assert.equal(g.videoDurationMs, null);
});

test('hasValidTimes는 누락과 NaN을 걸러낸다', () => {
  assert.equal(hasValidTimes(clip()), true);
  assert.equal(hasValidTimes(clip({ videoStartMs: undefined })), false);
  assert.equal(hasValidTimes(clip({ audioStartMs: Infinity })), false);
  assert.equal(hasValidTimes(null), false);
});
