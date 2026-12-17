import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateClipDisplay, selectRenderClips } from './clips.mjs';

const policy = { overscanPx: 0, minClipWidthPx: 12, minZoom: 8, maxZoom: 240 };

test('evaluateClipDisplay는 최소 너비 이상이면 축약하지 않는다', () => {
  const result = evaluateClipDisplay({ duration: 1 }, 20, policy);
  assert.equal(result.displayWidthPx, 20);
  assert.equal(result.collapsed, false);
});

test('evaluateClipDisplay는 최소 너비 미만이면 축약 표시로 판정한다', () => {
  const result = evaluateClipDisplay({ duration: 0.4 }, 20, policy);
  assert.ok(Math.abs(result.displayWidthPx - 8) < 1e-9);
  assert.equal(result.collapsed, true);
});

test('evaluateClipDisplay는 최소 너비와 정확히 같으면 축약하지 않는다', () => {
  const result = evaluateClipDisplay({ duration: 0.6 }, 20, policy);
  assert.ok(Math.abs(result.displayWidthPx - 12) < 1e-9);
  assert.equal(result.collapsed, false);
});

test('selectRenderClips는 왼쪽 경계에 부분 겹침한 클립을 포함한다', () => {
  const clips = [{ id: 'left', start: 5, duration: 7, track: 1 }];
  const result = selectRenderClips(clips, 10, 25, 40, policy);
  assert.equal(result.selected.length, 1);
  assert.equal(result.selected[0].id, 'left');
  assert.equal(result.selected[0].overlapStart, 10);
  assert.equal(result.selected[0].overlapEnd, 12);
  assert.equal(result.selected[0].overlapSec, 2);
});

test('selectRenderClips는 오른쪽 경계에 부분 겹침한 클립을 포함한다', () => {
  const clips = [{ id: 'right', start: 23, duration: 10, track: 1 }];
  const result = selectRenderClips(clips, 10, 25, 40, policy);
  assert.equal(result.selected.length, 1);
  assert.equal(result.selected[0].id, 'right');
  assert.equal(result.selected[0].overlapStart, 23);
  assert.equal(result.selected[0].overlapEnd, 25);
  assert.equal(result.selected[0].overlapSec, 2);
});

test('selectRenderClips는 경계에 정확히 닿기만 하는 클립을 제외한다', () => {
  const clips = [
    { id: 'touch-start', start: 0, duration: 10, track: 1 },
    { id: 'touch-end', start: 25, duration: 5, track: 1 },
  ];
  const result = selectRenderClips(clips, 10, 25, 40, policy);
  assert.equal(result.selected.length, 0);
  assert.deepEqual(
    result.skipped.map((clip) => clip.id),
    ['touch-start', 'touch-end'],
  );
  assert.equal(result.skipped[0].overlapSec, 0);
  assert.equal(result.skipped[0].overlapStart, null);
});

test('selectRenderClips는 렌더 구간 밖 클립을 제외한다', () => {
  const clips = [
    { id: 'before', start: 0, duration: 5, track: 1 },
    { id: 'after', start: 40, duration: 5, track: 1 },
  ];
  const result = selectRenderClips(clips, 10, 25, 40, policy);
  assert.equal(result.selected.length, 0);
  assert.equal(result.skipped.length, 2);
});

test('selectRenderClips는 오버스캔으로 확장된 렌더 구간 안 클립을 포함하고 경계 밖은 제외한다', () => {
  const clips = [
    { id: 'o1', start: 30.5, duration: 5, track: 1 },
    { id: 'o2', start: 32, duration: 5, track: 1 },
    { id: 'o4', start: 16, duration: 1.9, track: 2 },
  ];
  const result = selectRenderClips(clips, 18, 32, 80, policy);
  assert.deepEqual(
    result.selected.map((clip) => clip.id),
    ['o1'],
  );
  assert.deepEqual(
    result.skipped.map((clip) => clip.id),
    ['o2', 'o4'],
  );
});

test('selectRenderClips는 겹침 구간 정보를 정확히 기록한다', () => {
  const clips = [{ id: 'mid', start: 12, duration: 10, track: 1 }];
  const result = selectRenderClips(clips, 10, 25, 40, policy);
  const clip = result.selected[0];
  assert.equal(clip.overlapStart, 12);
  assert.equal(clip.overlapEnd, 22);
  assert.equal(clip.overlapSec, 10);
});

test('selectRenderClips는 트랙 오름차순, 시작 시각 오름차순으로 정렬한다', () => {
  const clips = [
    { id: 'b', start: 12, duration: 4, track: 2 },
    { id: 'c', start: 11, duration: 4, track: 1 },
    { id: 'a', start: 13, duration: 4, track: 1 },
  ];
  const result = selectRenderClips(clips, 10, 25, 40, policy);
  assert.deepEqual(
    result.selected.map((clip) => clip.id),
    ['c', 'a', 'b'],
  );
});

test('selectRenderClips는 클립별 축약 표시 여부를 기록한다', () => {
  const clips = [
    { id: 'short', start: 12, duration: 0.4, track: 1 },
    { id: 'long', start: 20, duration: 2, track: 1 },
  ];
  const result = selectRenderClips(clips, 10, 25, 20, policy);
  const short = result.selected.find((clip) => clip.id === 'short');
  const long = result.selected.find((clip) => clip.id === 'long');
  assert.equal(short.collapsed, true);
  assert.equal(short.displayWidthPx, 8);
  assert.equal(long.collapsed, false);
  assert.equal(long.displayWidthPx, 40);
});

test('selectRenderClips는 빈 클립 목록을 처리한다', () => {
  const result = selectRenderClips([], 0, 10, 20, policy);
  assert.deepEqual(result, { selected: [], skipped: [] });
});
