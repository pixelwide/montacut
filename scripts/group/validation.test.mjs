import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeTimeline,
  validateTimeline,
  deriveGroups,
  checkLayout,
} from './model.mjs';

function validTimeline() {
  return {
    tracks: [
      { id: 'video-1', name: 'Video 1', length: 30 },
      { id: 'video-2', name: 'Video 2', length: 30 },
      { id: 'audio-1', name: 'Audio 1', length: 30 },
    ],
    clips: [
      { id: 'v1', trackId: 'video-1', start: 2, duration: 4, groupId: 'g1', locked: false, linkedAudioId: null },
      { id: 'v2', trackId: 'video-2', start: 3, duration: 3, groupId: 'g1', locked: false, linkedAudioId: null },
    ],
    groups: [{ id: 'g1', clipIds: ['v1', 'v2'] }],
  };
}

function codes(issues) {
  return issues.map((item) => item.code);
}

test('normalizeClip: 기본값을 채우고 track 별칭을 받는다', () => {
  const { timeline, errors } = normalizeTimeline({
    tracks: [{ id: 't1', length: 10 }],
    clips: [{ id: 'c1', track: 't1', start: 0, duration: 2 }],
  });
  assert.deepEqual(errors, []);
  assert.equal(timeline.clips[0].trackId, 't1');
  assert.equal(timeline.clips[0].groupId, null);
  assert.equal(timeline.clips[0].locked, false);
  assert.equal(timeline.clips[0].linkedAudioId, null);
  assert.deepEqual(timeline.groups, []);
});

test('deriveGroups: groups 가 없으면 클립 groupId 로 그룹을 도출한다', () => {
  const { timeline } = normalizeTimeline({
    tracks: [{ id: 't1', length: 20 }],
    clips: [
      { id: 'c1', trackId: 't1', start: 0, duration: 2, groupId: 'g1' },
      { id: 'c2', trackId: 't1', start: 5, duration: 2, groupId: 'g1' },
    ],
  });
  assert.deepEqual(timeline.groups, [{ id: 'g1', clipIds: ['c1', 'c2'] }]);
  assert.deepEqual(deriveGroups([], ['x']), [{ id: 'x', clipIds: [] }]);
});

test('validateTimeline: 정상 타임라인은 오류가 없다', () => {
  const { timeline } = normalizeTimeline(validTimeline());
  assert.deepEqual(validateTimeline(timeline), []);
});

test('validateTimeline: 입력이 객체가 아니면 INVALID_TIMELINE', () => {
  const { errors } = normalizeTimeline(null);
  assert.ok(codes(errors).includes('INVALID_TIMELINE'));
});

test('validateTimeline: 중복 클립 ID', () => {
  const t = validTimeline();
  t.clips.push({ id: 'v1', trackId: 'audio-1', start: 0, duration: 1, groupId: null });
  const { timeline } = normalizeTimeline(t);
  assert.ok(codes(validateTimeline(timeline)).includes('DUPLICATE_CLIP_ID'));
});

test('validateTimeline: 중복 트랙 ID', () => {
  const t = validTimeline();
  t.tracks.push({ id: 'video-1', length: 30 });
  const { timeline } = normalizeTimeline(t);
  assert.ok(codes(validateTimeline(timeline)).includes('DUPLICATE_TRACK_ID'));
});

test('validateTimeline: 존재하지 않는 트랙 참조', () => {
  const t = validTimeline();
  t.clips[0].trackId = 'nope';
  const { timeline } = normalizeTimeline(t);
  assert.ok(codes(validateTimeline(timeline)).includes('UNKNOWN_TRACK_REF'));
});

test('validateTimeline: 존재하지 않는 그룹 참조', () => {
  const t = validTimeline();
  t.clips[0].groupId = 'ghost';
  const { timeline } = normalizeTimeline(t);
  assert.ok(codes(validateTimeline(timeline)).includes('UNKNOWN_GROUP_REF'));
});

test('validateTimeline: 빈 그룹', () => {
  const t = validTimeline();
  t.groups.push({ id: 'empty', clipIds: [] });
  const { timeline } = normalizeTimeline(t);
  assert.ok(codes(validateTimeline(timeline)).includes('EMPTY_GROUP'));
});

test('validateTimeline: 그룹 내 중복 소속', () => {
  const t = validTimeline();
  t.groups[0].clipIds = ['v1', 'v2', 'v2'];
  const { timeline } = normalizeTimeline(t);
  assert.ok(codes(validateTimeline(timeline)).includes('DUPLICATE_MEMBERSHIP'));
});

test('validateTimeline: 여러 그룹에 중복 소속', () => {
  const t = validTimeline();
  t.groups.push({ id: 'g2', clipIds: ['v2'] });
  const { timeline } = normalizeTimeline(t);
  const result = codes(validateTimeline(timeline));
  assert.ok(result.includes('DUPLICATE_MEMBERSHIP'));
  assert.ok(result.includes('GROUP_MEMBERSHIP_MISMATCH'));
});

test('validateTimeline: 클립 groupId 와 그룹 구성원 불일치', () => {
  const t = validTimeline();
  t.clips[1].groupId = null;
  const { timeline } = normalizeTimeline(t);
  assert.ok(codes(validateTimeline(timeline)).includes('GROUP_MEMBERSHIP_MISMATCH'));
});

test('validateTimeline: 그룹이 존재하지 않는 클립 참조', () => {
  const t = validTimeline();
  t.groups[0].clipIds.push('missing');
  const { timeline } = normalizeTimeline(t);
  assert.ok(codes(validateTimeline(timeline)).includes('UNKNOWN_CLIP_REF'));
});

test('validateTimeline: 존재하지 않는 링크 오디오 참조', () => {
  const t = validTimeline();
  t.clips[0].linkedAudioId = 'no-audio';
  const { timeline } = normalizeTimeline(t);
  assert.ok(codes(validateTimeline(timeline)).includes('UNKNOWN_LINKED_AUDIO'));
});

test('validateTimeline: 자기 자신을 링크 오디오로 참조', () => {
  const t = validTimeline();
  t.clips[0].linkedAudioId = 'v1';
  const { timeline } = normalizeTimeline(t);
  assert.ok(codes(validateTimeline(timeline)).includes('SELF_LINKED_AUDIO'));
});

test('validateTimeline: 음수 시작 시간', () => {
  const t = validTimeline();
  t.clips[0].start = -1;
  const { timeline } = normalizeTimeline(t);
  assert.ok(codes(validateTimeline(timeline)).includes('NEGATIVE_START'));
});

test('validateTimeline: 입력 타임라인의 겹침', () => {
  const t = validTimeline();
  t.clips.push({ id: 'v3', trackId: 'video-1', start: 4, duration: 3, groupId: null });
  const { timeline } = normalizeTimeline(t);
  assert.ok(codes(validateTimeline(timeline)).includes('OVERLAP_CONFLICT'));
});

test('validateTimeline: 입력 타임라인의 트랙 경계 초과', () => {
  const t = validTimeline();
  t.clips[0].start = 28;
  t.clips[0].duration = 4;
  const { timeline } = normalizeTimeline(t);
  assert.ok(codes(validateTimeline(timeline)).includes('TRACK_BOUNDARY_EXCEEDED'));
});

test('validateTimeline: 길이 0 이하', () => {
  const t = validTimeline();
  t.clips[0].duration = 0;
  const { timeline } = normalizeTimeline(t);
  assert.ok(codes(validateTimeline(timeline)).includes('INVALID_DURATION'));
});

test('checkLayout: 끝과 시작이 맞닿은 클립은 겹치지 않는다', () => {
  const tracks = [{ id: 't1', length: 20 }];
  const clips = [
    { id: 'a', trackId: 't1', start: 0, duration: 5 },
    { id: 'b', trackId: 't1', start: 5, duration: 5 },
  ];
  assert.deepEqual(checkLayout(clips, tracks), []);
});
