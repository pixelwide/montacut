import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findOverlaps,
  mergeIntervals,
  normalizeTimeline,
  subtractIntervals,
  summarizeTimeline,
  validateTimeline,
} from './model.mjs';
import { makeClip, makeTrack } from './helpers.mjs';

const codes = (issues) => issues.map((issue) => issue.code);

test('normalizeTimeline: 비객체 입력은 빈 트랙/클립으로 정규화', () => {
  const norm = normalizeTimeline(null);
  assert.deepEqual(norm, { tracks: [], clips: [] });
});

test('normalizeTimeline: 기본값 채움 (name, locked, groupId)', () => {
  const norm = normalizeTimeline({
    tracks: [{ id: 't1' }],
    clips: [{ id: 'c1', trackId: 't1', start: 0, end: 5, sourceIn: 0, sourceOut: 5 }],
  });
  assert.deepEqual(norm.tracks[0], { id: 't1', name: 't1', locked: false });
  assert.equal(norm.clips[0].groupId, null);
  assert.equal(norm.clips[0].locked, false);
});

test('normalizeTimeline: groupId/locked 보존', () => {
  const norm = normalizeTimeline({
    tracks: [makeTrack('t1', true)],
    clips: [makeClip('c1', 't1', 0, 5, { groupId: 'g1', locked: true })],
  });
  assert.equal(norm.tracks[0].locked, true);
  assert.equal(norm.clips[0].groupId, 'g1');
  assert.equal(norm.clips[0].locked, true);
});

test('validateTimeline: 정상 타임라인은 이슈 없음', () => {
  const issues = validateTimeline({
    tracks: [makeTrack('t1'), makeTrack('t2')],
    clips: [
      makeClip('c1', 't1', 0, 10),
      makeClip('c2', 't2', 10, 20, { sourceIn: 100, sourceOut: 110 }),
    ],
  });
  assert.deepEqual(issues, []);
});

test('validateTimeline: 비객체 입력은 INVALID_TIMELINE', () => {
  assert.deepEqual(codes(validateTimeline(null)), ['INVALID_TIMELINE']);
});

test('validateTimeline: tracks/clips 배열 누락은 INVALID_TIMELINE', () => {
  const issues = validateTimeline({});
  assert.equal(issues.filter((issue) => issue.code === 'INVALID_TIMELINE').length, 2);
});

test('validateTimeline: 트랙 ID 중복은 DUPLICATE_TRACK_ID', () => {
  const issues = validateTimeline({
    tracks: [makeTrack('t1'), makeTrack('t1')],
    clips: [],
  });
  assert.ok(codes(issues).includes('DUPLICATE_TRACK_ID'));
});

test('validateTimeline: 빈 트랙 ID는 INVALID_TRACK', () => {
  const issues = validateTimeline({ tracks: [{ id: '' }], clips: [] });
  assert.ok(codes(issues).includes('INVALID_TRACK'));
});

test('validateTimeline: 존재하지 않는 트랙 참조는 UNKNOWN_TRACK_REF', () => {
  const issues = validateTimeline({
    tracks: [makeTrack('t1')],
    clips: [makeClip('c1', 't9', 0, 5)],
  });
  assert.ok(codes(issues).includes('UNKNOWN_TRACK_REF'));
});

test('validateTimeline: 클립 ID 중복은 DUPLICATE_CLIP_ID', () => {
  const issues = validateTimeline({
    tracks: [makeTrack('t1')],
    clips: [makeClip('c1', 't1', 0, 5), makeClip('c1', 't1', 10, 15)],
  });
  assert.ok(codes(issues).includes('DUPLICATE_CLIP_ID'));
});

test('validateTimeline: 클립 형태 오류는 INVALID_CLIP', () => {
  const issues = validateTimeline({
    tracks: [makeTrack('t1')],
    clips: [null, { id: '', trackId: 't1', start: 0, end: 5, sourceIn: 0, sourceOut: 5 }],
  });
  assert.equal(issues.filter((issue) => issue.code === 'INVALID_CLIP').length, 2);
});

test('validateTimeline: 정수가 아닌 프레임은 INVALID_CLIP_NUMBER', () => {
  const issues = validateTimeline({
    tracks: [makeTrack('t1')],
    clips: [makeClip('c1', 't1', 0, 5, { sourceOut: 5.5 })],
  });
  assert.ok(codes(issues).includes('INVALID_CLIP_NUMBER'));
});

test('validateTimeline: end <= start 는 INVALID_CLIP_RANGE', () => {
  const issues = validateTimeline({
    tracks: [makeTrack('t1')],
    clips: [makeClip('c1', 't1', 5, 5)],
  });
  assert.ok(codes(issues).includes('INVALID_CLIP_RANGE'));
});

test('validateTimeline: 음수 프레임은 NEGATIVE_FRAME', () => {
  const issues = validateTimeline({
    tracks: [makeTrack('t1')],
    clips: [makeClip('c1', 't1', -1, 5)],
  });
  assert.ok(codes(issues).includes('NEGATIVE_FRAME'));
});

test('validateTimeline: sourceIn >= sourceOut 는 SOURCE_RANGE_INVERTED', () => {
  const equalIssues = validateTimeline({
    tracks: [makeTrack('t1')],
    clips: [makeClip('c1', 't1', 0, 5, { sourceIn: 3, sourceOut: 3 })],
  });
  assert.ok(codes(equalIssues).includes('SOURCE_RANGE_INVERTED'));

  const invertedIssues = validateTimeline({
    tracks: [makeTrack('t1')],
    clips: [makeClip('c1', 't1', 0, 5, { sourceIn: 9, sourceOut: 2 })],
  });
  assert.ok(codes(invertedIssues).includes('SOURCE_RANGE_INVERTED'));
});

test('summarizeTimeline: 개수·트랙별 클립 수·그룹·정렬 요약', () => {
  const summary = summarizeTimeline({
    tracks: [makeTrack('t1'), makeTrack('t2', true)],
    clips: [
      makeClip('b', 't2', 0, 5, { groupId: 'g1' }),
      makeClip('a', 't1', 20, 30, { groupId: 'g1' }),
      makeClip('c', 't1', 0, 10),
    ],
  });
  assert.equal(summary.clipCount, 3);
  assert.equal(summary.trackCount, 2);
  assert.equal(summary.groupCount, 1);
  assert.deepEqual(summary.clips.map((clip) => clip.id), ['c', 'a', 'b']);
  assert.equal(summary.tracks[1].clipCount, 1);
  assert.equal(summary.tracks[1].locked, true);
  assert.deepEqual(summary.groups, [{ id: 'g1', clipIds: ['a', 'b'] }]);
});

test('findOverlaps: 경계가 맞닿은 클립은 겹침 아님', () => {
  const overlaps = findOverlaps([
    makeClip('a', 't1', 0, 10),
    makeClip('b', 't1', 10, 20),
  ]);
  assert.deepEqual(overlaps, []);
});

test('findOverlaps: 겹치는 쌍과 겹침 구간 반환', () => {
  const overlaps = findOverlaps([
    makeClip('a', 't1', 0, 10),
    makeClip('b', 't1', 5, 15),
    makeClip('c', 't2', 5, 15),
  ]);
  assert.equal(overlaps.length, 1);
  assert.deepEqual(overlaps[0], {
    trackId: 't1',
    a: 'a',
    b: 'b',
    overlapStart: 5,
    overlapEnd: 10,
  });
});

test('mergeIntervals: 겹치거나 맞닿은 구간 병합', () => {
  assert.deepEqual(
    mergeIntervals([
      [5, 10],
      [0, 5],
      [8, 12],
      [20, 25],
    ]),
    [
      [0, 12],
      [20, 25],
    ],
  );
});

test('subtractIntervals: 중간 구간 제거 시 두 조각으로 분할', () => {
  assert.deepEqual(subtractIntervals(0, 20, [[5, 10]]), [
    { start: 0, end: 5 },
    { start: 10, end: 20 },
  ]);
});

test('subtractIntervals: 여러 컷 병합 후 잔여 구간 계산', () => {
  assert.deepEqual(
    subtractIntervals(0, 30, [
      [5, 10],
      [8, 12],
      [20, 25],
    ]),
    [
      { start: 0, end: 5 },
      { start: 12, end: 20 },
      { start: 25, end: 30 },
    ],
  );
});

test('subtractIntervals: 전체 덮이면 빈 배열', () => {
  assert.deepEqual(subtractIntervals(0, 10, [[0, 10]]), []);
});

test('subtractIntervals: 클립 밖 컷은 영향 없음', () => {
  assert.deepEqual(subtractIntervals(10, 20, [[0, 5], [25, 30]]), [
    { start: 10, end: 20 },
  ]);
});
