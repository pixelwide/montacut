import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateOperation } from './checker.mjs';

function baseTimeline() {
  return {
    tracks: [
      { id: 'video-1', name: 'Video 1', length: 30 },
      { id: 'video-2', name: 'Video 2', length: 30 },
      { id: 'audio-1', name: 'Audio 1', length: 30 },
    ],
    clips: [
      { id: 'v1', trackId: 'video-1', start: 2, duration: 4, groupId: 'g1', locked: false, linkedAudioId: null },
      { id: 'v2', trackId: 'video-2', start: 3, duration: 3, groupId: 'g1', locked: false, linkedAudioId: null },
      { id: 'solo', trackId: 'video-1', start: 15, duration: 3, groupId: null, locked: false, linkedAudioId: null },
    ],
    groups: [{ id: 'g1', clipIds: ['v1', 'v2'] }],
  };
}

function clipOf(result, id) {
  return result.after.clips.find((c) => c.id === id);
}

function codes(issues) {
  return issues.map((item) => item.code);
}

test('group.move: 상대 오프셋을 보존하며 통과한다', () => {
  const input = baseTimeline();
  const offsetBefore = input.clips[1].start - input.clips[0].start;
  const result = evaluateOperation(input, {
    type: 'group.move',
    groupId: 'g1',
    deltaStart: 4,
    deltaTrack: 0,
  });
  assert.equal(result.status, 'pass');
  assert.equal(result.applied, true);
  assert.equal(result.reasonCode, 'PASS');
  assert.equal(clipOf(result, 'v1').start, 6);
  assert.equal(clipOf(result, 'v2').start, 7);
  assert.equal(clipOf(result, 'v2').start - clipOf(result, 'v1').start, offsetBefore);
  assert.deepEqual(result.changedClipIds, ['v1', 'v2']);
});

test('group.move: deltaTrack 으로 트랙을 이동한다', () => {
  const input = {
    tracks: [
      { id: 't1', length: 20 },
      { id: 't2', length: 20 },
    ],
    clips: [{ id: 'c1', trackId: 't1', start: 2, duration: 3, groupId: 'g1' }],
    groups: [{ id: 'g1', clipIds: ['c1'] }],
  };
  const result = evaluateOperation(input, {
    type: 'group.move',
    groupId: 'g1',
    deltaStart: 1,
    deltaTrack: 1,
  });
  assert.equal(result.status, 'pass');
  assert.equal(clipOf(result, 'c1').trackId, 't2');
  assert.equal(clipOf(result, 'c1').start, 3);
});

test('group.move: 트랙 이동 범위를 벗어나면 오류', () => {
  const input = {
    tracks: [{ id: 't1', length: 20 }],
    clips: [{ id: 'c1', trackId: 't1', start: 0, duration: 3, groupId: 'g1' }],
    groups: [{ id: 'g1', clipIds: ['c1'] }],
  };
  const result = evaluateOperation(input, {
    type: 'group.move',
    groupId: 'g1',
    deltaStart: 0,
    deltaTrack: 1,
  });
  assert.equal(result.status, 'error');
  assert.equal(result.reasonCode, 'TRACK_SHIFT_OUT_OF_RANGE');
  assert.equal(result.applied, false);
  assert.deepEqual(result.after, result.before);
});

test('group.move: 잠긴 클립이 있으면 차단되고 부분 적용하지 않는다', () => {
  const input = baseTimeline();
  input.clips[1].locked = true;
  const result = evaluateOperation(input, {
    type: 'group.move',
    groupId: 'g1',
    deltaStart: 3,
    deltaTrack: 0,
  });
  assert.equal(result.status, 'error');
  assert.equal(result.reasonCode, 'LOCKED_CLIP_BLOCKS_GROUP');
  assert.equal(result.applied, false);
  assert.deepEqual(result.after, result.before);
  assert.deepEqual(result.changedClipIds, []);
});

test('group.move: 잠금 오류에 잠긴 클립 ID가 담긴다', () => {
  const input = baseTimeline();
  input.clips[1].locked = true;
  const result = evaluateOperation(input, {
    type: 'group.move',
    groupId: 'g1',
    deltaStart: 3,
  });
  assert.deepEqual(result.errors[0].clipIds, ['v2']);
});

test('group.move: 링크 오디오가 그룹 밖이면 함께 이동한다', () => {
  const input = {
    tracks: [
      { id: 'video-1', length: 30 },
      { id: 'audio-1', length: 30 },
    ],
    clips: [
      { id: 'v1', trackId: 'video-1', start: 2, duration: 5, groupId: 'g1', locked: false, linkedAudioId: 'a1' },
      { id: 'a1', trackId: 'audio-1', start: 2, duration: 5, groupId: null, locked: false, linkedAudioId: null },
    ],
    groups: [{ id: 'g1', clipIds: ['v1'] }],
  };
  const result = evaluateOperation(input, {
    type: 'group.move',
    groupId: 'g1',
    deltaStart: 4,
    deltaTrack: 0,
  });
  assert.equal(result.status, 'warning');
  assert.equal(result.reasonCode, 'LINKED_AUDIO_MOVED');
  assert.equal(result.applied, true);
  assert.equal(clipOf(result, 'v1').start, 6);
  assert.equal(clipOf(result, 'a1').start, 6);
  assert.deepEqual(result.warnings[0].clipIds, ['a1']);
});

test('group.move: 잠긴 링크 오디오 때문에 차단된다', () => {
  const input = {
    tracks: [
      { id: 'video-1', length: 30 },
      { id: 'audio-1', length: 30 },
    ],
    clips: [
      { id: 'v1', trackId: 'video-1', start: 2, duration: 5, groupId: 'g1', locked: false, linkedAudioId: 'a1' },
      { id: 'a1', trackId: 'audio-1', start: 2, duration: 5, groupId: null, locked: true, linkedAudioId: null },
    ],
    groups: [{ id: 'g1', clipIds: ['v1'] }],
  };
  const result = evaluateOperation(input, {
    type: 'group.move',
    groupId: 'g1',
    deltaStart: 4,
  });
  assert.equal(result.status, 'error');
  assert.equal(result.reasonCode, 'LOCKED_LINKED_AUDIO');
  assert.equal(result.applied, false);
  assert.deepEqual(result.after, result.before);
});

test('group.move: 링크 오디오가 그룹 안에 있으면 중복 이동하지 않는다', () => {
  const input = {
    tracks: [
      { id: 'video-1', length: 30 },
      { id: 'audio-1', length: 30 },
    ],
    clips: [
      { id: 'v1', trackId: 'video-1', start: 2, duration: 5, groupId: 'g1', locked: false, linkedAudioId: 'a1' },
      { id: 'a1', trackId: 'audio-1', start: 2, duration: 5, groupId: 'g1', locked: false, linkedAudioId: null },
    ],
    groups: [{ id: 'g1', clipIds: ['v1', 'a1'] }],
  };
  const result = evaluateOperation(input, {
    type: 'group.move',
    groupId: 'g1',
    deltaStart: 3,
    deltaTrack: 0,
  });
  assert.equal(result.status, 'pass');
  assert.equal(clipOf(result, 'v1').start, 5);
  assert.equal(clipOf(result, 'a1').start, 5);
});

test('group.move: 겹침 충돌 시 롤백한다', () => {
  const input = {
    tracks: [{ id: 'video-1', length: 30 }],
    clips: [
      { id: 'v1', trackId: 'video-1', start: 0, duration: 5, groupId: 'g1' },
      { id: 'v2', trackId: 'video-1', start: 8, duration: 4, groupId: 'g2' },
    ],
    groups: [
      { id: 'g1', clipIds: ['v1'] },
      { id: 'g2', clipIds: ['v2'] },
    ],
  };
  const result = evaluateOperation(input, {
    type: 'group.move',
    groupId: 'g1',
    deltaStart: 5,
  });
  assert.equal(result.status, 'error');
  assert.equal(result.reasonCode, 'OVERLAP_CONFLICT');
  assert.equal(result.applied, false);
  assert.deepEqual(result.after, result.before);
  assert.equal(clipOf(result, 'v1').start, 0);
});

test('group.move: 트랙 경계 초과 시 롤백한다', () => {
  const input = {
    tracks: [{ id: 'video-1', length: 30 }],
    clips: [{ id: 'v1', trackId: 'video-1', start: 20, duration: 5, groupId: 'g1' }],
    groups: [{ id: 'g1', clipIds: ['v1'] }],
  };
  const result = evaluateOperation(input, {
    type: 'group.move',
    groupId: 'g1',
    deltaStart: 8,
  });
  assert.equal(result.reasonCode, 'TRACK_BOUNDARY_EXCEEDED');
  assert.equal(result.applied, false);
  assert.deepEqual(result.after, result.before);
});

test('group.move: 음수 시작이 되면 오류', () => {
  const result = evaluateOperation(baseTimeline(), {
    type: 'group.move',
    groupId: 'g1',
    deltaStart: -3,
  });
  assert.equal(result.reasonCode, 'NEGATIVE_START');
  assert.equal(result.applied, false);
});

test('group.move: 존재하지 않는 그룹', () => {
  const result = evaluateOperation(baseTimeline(), {
    type: 'group.move',
    groupId: 'nope',
    deltaStart: 1,
  });
  assert.equal(result.reasonCode, 'UNKNOWN_GROUP');
});

test('group.move: 그룹 ID 누락', () => {
  const result = evaluateOperation(baseTimeline(), {
    type: 'group.move',
    deltaStart: 1,
  });
  assert.equal(result.reasonCode, 'UNKNOWN_GROUP');
});

test('group.move: 숫자가 아닌 deltaStart', () => {
  const result = evaluateOperation(baseTimeline(), {
    type: 'group.move',
    groupId: 'g1',
    deltaStart: Number.NaN,
  });
  assert.equal(result.reasonCode, 'INVALID_DELTA');
});

test('group.move: 정수가 아닌 deltaTrack', () => {
  const result = evaluateOperation(baseTimeline(), {
    type: 'group.move',
    groupId: 'g1',
    deltaStart: 0,
    deltaTrack: 1.5,
  });
  assert.equal(result.reasonCode, 'INVALID_DELTA');
});

test('group.move: 이동량 0은 NO_CHANGE 경고', () => {
  const result = evaluateOperation(baseTimeline(), {
    type: 'group.move',
    groupId: 'g1',
    deltaStart: 0,
    deltaTrack: 0,
  });
  assert.equal(result.status, 'warning');
  assert.equal(result.reasonCode, 'NO_CHANGE');
  assert.equal(result.applied, true);
  assert.deepEqual(result.after, result.before);
});

test('group.trim: start 경계를 안쪽으로 트림한다', () => {
  const result = evaluateOperation(baseTimeline(), {
    type: 'group.trim',
    groupId: 'g1',
    edge: 'start',
    delta: 1,
  });
  assert.equal(result.status, 'pass');
  assert.equal(result.applied, true);
  assert.equal(clipOf(result, 'v1').start, 3);
  assert.equal(clipOf(result, 'v1').duration, 3);
  assert.equal(clipOf(result, 'v2').start, 4);
  assert.equal(clipOf(result, 'v2').duration, 3);
});

test('group.trim: start 경계를 음수 delta로 확장한다', () => {
  const result = evaluateOperation(baseTimeline(), {
    type: 'group.trim',
    groupId: 'g1',
    edge: 'start',
    delta: -1,
  });
  assert.equal(result.status, 'pass');
  assert.equal(clipOf(result, 'v1').start, 1);
  assert.equal(clipOf(result, 'v1').duration, 5);
  assert.equal(clipOf(result, 'v2').start, 2);
});

test('group.trim: end 경계를 확장한다', () => {
  const input = {
    tracks: [
      { id: 'video-1', length: 30 },
      { id: 'video-2', length: 30 },
    ],
    clips: [
      { id: 'v1', trackId: 'video-1', start: 2, duration: 4, groupId: 'g1' },
      { id: 'v2', trackId: 'video-2', start: 3, duration: 2, groupId: 'g1' },
    ],
    groups: [{ id: 'g1', clipIds: ['v1', 'v2'] }],
  };
  const result = evaluateOperation(input, {
    type: 'group.trim',
    groupId: 'g1',
    edge: 'end',
    delta: 2,
  });
  assert.equal(result.status, 'pass');
  assert.equal(clipOf(result, 'v1').duration, 6);
  assert.equal(clipOf(result, 'v2').duration, 2);
  assert.equal(clipOf(result, 'v1').start, 2);
});

test('group.trim: end 경계를 안쪽으로 트림한다', () => {
  const input = {
    tracks: [
      { id: 'video-1', length: 30 },
      { id: 'video-2', length: 30 },
    ],
    clips: [
      { id: 'v1', trackId: 'video-1', start: 2, duration: 4, groupId: 'g1' },
      { id: 'v2', trackId: 'video-2', start: 3, duration: 2, groupId: 'g1' },
    ],
    groups: [{ id: 'g1', clipIds: ['v1', 'v2'] }],
  };
  const result = evaluateOperation(input, {
    type: 'group.trim',
    groupId: 'g1',
    edge: 'end',
    delta: -2,
  });
  assert.equal(result.status, 'pass');
  assert.equal(clipOf(result, 'v1').duration, 2);
});

test('group.trim: 결과 길이가 0 이하면 TRIM_INVALID_DURATION', () => {
  const result = evaluateOperation(baseTimeline(), {
    type: 'group.trim',
    groupId: 'g1',
    edge: 'start',
    delta: 4,
  });
  assert.equal(result.reasonCode, 'TRIM_INVALID_DURATION');
  assert.equal(result.applied, false);
  assert.deepEqual(result.after, result.before);
});

test('group.trim: end 트림 결과 길이가 0 이하면 오류', () => {
  const result = evaluateOperation(baseTimeline(), {
    type: 'group.trim',
    groupId: 'g1',
    edge: 'end',
    delta: -5,
  });
  assert.equal(result.reasonCode, 'TRIM_INVALID_DURATION');
  assert.equal(result.applied, false);
});

test('group.trim: 잠긴 클립이 있으면 차단한다', () => {
  const input = baseTimeline();
  input.clips[1].locked = true;
  const result = evaluateOperation(input, {
    type: 'group.trim',
    groupId: 'g1',
    edge: 'start',
    delta: 1,
  });
  assert.equal(result.reasonCode, 'LOCKED_CLIP_BLOCKS_GROUP');
  assert.equal(result.applied, false);
});

test('group.trim: 잘못된 edge', () => {
  const result = evaluateOperation(baseTimeline(), {
    type: 'group.trim',
    groupId: 'g1',
    edge: 'middle',
    delta: 1,
  });
  assert.equal(result.reasonCode, 'INVALID_OPERATION');
});

test('group.trim: delta 0은 INVALID_DELTA', () => {
  const result = evaluateOperation(baseTimeline(), {
    type: 'group.trim',
    groupId: 'g1',
    edge: 'start',
    delta: 0,
  });
  assert.equal(result.reasonCode, 'INVALID_DELTA');
});

test('group.trim: start 트림 시 링크 오디오도 함께 이동한다', () => {
  const input = {
    tracks: [
      { id: 'video-1', length: 30 },
      { id: 'audio-1', length: 30 },
    ],
    clips: [
      { id: 'v1', trackId: 'video-1', start: 2, duration: 5, groupId: 'g1', locked: false, linkedAudioId: 'a1' },
      { id: 'a1', trackId: 'audio-1', start: 2, duration: 5, groupId: null, locked: false, linkedAudioId: null },
    ],
    groups: [{ id: 'g1', clipIds: ['v1'] }],
  };
  const result = evaluateOperation(input, {
    type: 'group.trim',
    groupId: 'g1',
    edge: 'start',
    delta: 1,
  });
  assert.equal(result.status, 'warning');
  assert.equal(result.reasonCode, 'LINKED_AUDIO_MOVED');
  assert.equal(clipOf(result, 'v1').start, 3);
  assert.equal(clipOf(result, 'v1').duration, 4);
  assert.equal(clipOf(result, 'a1').start, 3);
  assert.equal(clipOf(result, 'a1').duration, 5);
});

test('group.trim: end 트림은 링크 오디오를 이동하지 않는다', () => {
  const input = {
    tracks: [
      { id: 'video-1', length: 30 },
      { id: 'audio-1', length: 30 },
    ],
    clips: [
      { id: 'v1', trackId: 'video-1', start: 2, duration: 4, groupId: 'g1', locked: false, linkedAudioId: 'a1' },
      { id: 'a1', trackId: 'audio-1', start: 2, duration: 4, groupId: null, locked: false, linkedAudioId: null },
    ],
    groups: [{ id: 'g1', clipIds: ['v1'] }],
  };
  const result = evaluateOperation(input, {
    type: 'group.trim',
    groupId: 'g1',
    edge: 'end',
    delta: 2,
  });
  assert.equal(result.status, 'pass');
  assert.equal(clipOf(result, 'v1').duration, 6);
  assert.equal(clipOf(result, 'a1').start, 2);
  assert.equal(clipOf(result, 'a1').duration, 4);
});

test('clip.delete: 일반 클립을 삭제한다', () => {
  const result = evaluateOperation(baseTimeline(), {
    type: 'clip.delete',
    clipId: 'solo',
  });
  assert.equal(result.status, 'warning');
  assert.equal(result.reasonCode, 'CLIP_DELETED');
  assert.equal(result.applied, true);
  assert.equal(result.after.clips.some((c) => c.id === 'solo'), false);
  assert.equal(result.before.clips.some((c) => c.id === 'solo'), true);
  assert.deepEqual(result.changedClipIds, ['solo']);
});

test('clip.delete: 잠긴 클립 삭제는 차단된다', () => {
  const input = baseTimeline();
  input.clips[2].locked = true;
  const result = evaluateOperation(input, { type: 'clip.delete', clipId: 'solo' });
  assert.equal(result.reasonCode, 'LOCKED_CLIP');
  assert.equal(result.applied, false);
  assert.deepEqual(result.after, result.before);
});

test('clip.delete: 존재하지 않는 클립', () => {
  const result = evaluateOperation(baseTimeline(), {
    type: 'clip.delete',
    clipId: 'ghost',
  });
  assert.equal(result.reasonCode, 'UNKNOWN_CLIP_REF');
});

test('clip.delete: 삭제된 클립을 가리키던 링크를 해제한다', () => {
  const input = {
    tracks: [
      { id: 'video-1', length: 20 },
      { id: 'audio-1', length: 20 },
    ],
    clips: [
      { id: 'v1', trackId: 'video-1', start: 0, duration: 3, groupId: null, locked: false, linkedAudioId: 'a1' },
      { id: 'a1', trackId: 'audio-1', start: 0, duration: 3, groupId: null, locked: false, linkedAudioId: null },
    ],
    groups: [],
  };
  const result = evaluateOperation(input, { type: 'clip.delete', clipId: 'a1' });
  assert.equal(result.status, 'warning');
  assert.equal(clipOf(result, 'v1').linkedAudioId, null);
  assert.ok(codes(result.warnings).includes('LINKED_AUDIO_DETACHED'));
});

test('clip.delete: 링크 오디오가 남으면 해제 경고를 낸다', () => {
  const input = {
    tracks: [
      { id: 'video-1', length: 20 },
      { id: 'audio-1', length: 20 },
    ],
    clips: [
      { id: 'v1', trackId: 'video-1', start: 0, duration: 3, groupId: null, locked: false, linkedAudioId: 'a1' },
      { id: 'a1', trackId: 'audio-1', start: 0, duration: 3, groupId: null, locked: false, linkedAudioId: null },
    ],
    groups: [],
  };
  const result = evaluateOperation(input, { type: 'clip.delete', clipId: 'v1' });
  assert.equal(clipOf(result, 'a1').start, 0);
  assert.ok(codes(result.warnings).includes('LINKED_AUDIO_DETACHED'));
});

test('clip.delete: 그룹 마지막 구성원 삭제 시 그룹이 제거된다', () => {
  const input = {
    tracks: [{ id: 't1', length: 20 }],
    clips: [{ id: 'v1', trackId: 't1', start: 0, duration: 3, groupId: 'g1' }],
    groups: [{ id: 'g1', clipIds: ['v1'] }],
  };
  const result = evaluateOperation(input, { type: 'clip.delete', clipId: 'v1' });
  assert.ok(codes(result.warnings).includes('GROUP_REMOVED_EMPTY'));
  assert.deepEqual(result.after.groups, []);
});

test('clip.delete: 그룹에 다른 구성원이 남으면 그룹이 유지된다', () => {
  const result = evaluateOperation(baseTimeline(), { type: 'clip.delete', clipId: 'v1' });
  assert.deepEqual(result.after.groups, [{ id: 'g1', clipIds: ['v2'] }]);
  assert.equal(codes(result.warnings).includes('GROUP_REMOVED_EMPTY'), false);
});

test('lock.toggle: 잠금을 토글한다', () => {
  const result = evaluateOperation(baseTimeline(), {
    type: 'lock.toggle',
    clipId: 'solo',
  });
  assert.equal(result.status, 'pass');
  assert.equal(result.applied, true);
  assert.equal(clipOf(result, 'solo').locked, true);
});

test('lock.toggle: 명시적 불리언으로 잠금을 해제한다', () => {
  const input = baseTimeline();
  input.clips[2].locked = true;
  const result = evaluateOperation(input, {
    type: 'lock.toggle',
    clipId: 'solo',
    locked: false,
  });
  assert.equal(result.status, 'pass');
  assert.equal(clipOf(result, 'solo').locked, false);
});

test('lock.toggle: 그룹 내 클립을 잠그면 영향 경고를 낸다', () => {
  const result = evaluateOperation(baseTimeline(), {
    type: 'lock.toggle',
    clipId: 'v1',
    locked: true,
  });
  assert.equal(result.status, 'warning');
  assert.equal(result.reasonCode, 'GROUP_LOCK_IMPACT');
  assert.equal(result.applied, true);
  assert.equal(clipOf(result, 'v1').locked, true);
});

test('lock.toggle: 존재하지 않는 클립', () => {
  const result = evaluateOperation(baseTimeline(), {
    type: 'lock.toggle',
    clipId: 'ghost',
  });
  assert.equal(result.reasonCode, 'UNKNOWN_CLIP_REF');
});

test('lock.toggle: locked 값이 불리언이 아니면 오류', () => {
  const result = evaluateOperation(baseTimeline(), {
    type: 'lock.toggle',
    clipId: 'solo',
    locked: 'yes',
  });
  assert.equal(result.reasonCode, 'INVALID_OPERATION');
});

test('lock.toggle: 상태 변화가 없으면 NO_CHANGE 경고', () => {
  const result = evaluateOperation(baseTimeline(), {
    type: 'lock.toggle',
    clipId: 'solo',
    locked: false,
  });
  assert.equal(result.status, 'warning');
  assert.equal(result.reasonCode, 'NO_CHANGE');
  assert.equal(result.applied, true);
});

test('lock.toggle 후 group.move 는 잠금으로 차단된다', () => {
  const locked = evaluateOperation(baseTimeline(), {
    type: 'lock.toggle',
    clipId: 'v1',
    locked: true,
  });
  assert.equal(locked.applied, true);
  const moved = evaluateOperation(locked.after, {
    type: 'group.move',
    groupId: 'g1',
    deltaStart: 2,
  });
  assert.equal(moved.reasonCode, 'LOCKED_CLIP_BLOCKS_GROUP');
  assert.equal(moved.applied, false);
});

test('group.ungroup: 그룹을 해제하고 구성원의 groupId 를 비운다', () => {
  const result = evaluateOperation(baseTimeline(), {
    type: 'group.ungroup',
    groupId: 'g1',
  });
  assert.equal(result.status, 'warning');
  assert.equal(result.reasonCode, 'GROUP_DISSOLVED');
  assert.equal(result.applied, true);
  assert.equal(clipOf(result, 'v1').groupId, null);
  assert.equal(clipOf(result, 'v2').groupId, null);
  assert.deepEqual(result.after.groups, []);
  assert.deepEqual(result.changedClipIds, ['v1', 'v2']);
});

test('group.ungroup 후 개별 clip.move 가 허용된다', () => {
  const ungrouped = evaluateOperation(baseTimeline(), {
    type: 'group.ungroup',
    groupId: 'g1',
  });
  const moved = evaluateOperation(ungrouped.after, {
    type: 'clip.move',
    clipId: 'v1',
    deltaStart: 3,
    deltaTrack: 0,
  });
  assert.equal(moved.status, 'pass');
  assert.equal(moved.applied, true);
  assert.equal(clipOf(moved, 'v1').start, 5);
});

test('group.ungroup: 잠긴 클립이 있어도 해제는 허용된다', () => {
  const input = baseTimeline();
  input.clips[0].locked = true;
  const result = evaluateOperation(input, {
    type: 'group.ungroup',
    groupId: 'g1',
  });
  assert.equal(result.reasonCode, 'GROUP_DISSOLVED');
  assert.equal(result.applied, true);
  assert.equal(clipOf(result, 'v1').locked, true);
  assert.equal(clipOf(result, 'v1').groupId, null);
});

test('group.ungroup: 존재하지 않는 그룹', () => {
  const result = evaluateOperation(baseTimeline(), {
    type: 'group.ungroup',
    groupId: 'nope',
  });
  assert.equal(result.reasonCode, 'UNKNOWN_GROUP');
});

test('group.ungroup: 빈 그룹은 EMPTY_GROUP 오류', () => {
  const input = {
    tracks: [{ id: 't1', length: 20 }],
    clips: [{ id: 'v1', trackId: 't1', start: 0, duration: 3, groupId: null }],
    groups: [{ id: 'g1', clipIds: [] }],
  };
  const result = evaluateOperation(input, {
    type: 'group.ungroup',
    groupId: 'g1',
  });
  assert.equal(result.reasonCode, 'EMPTY_GROUP');
  assert.equal(result.applied, false);
});

test('clip.move: 그룹 소속 클립은 개별 이동할 수 없다', () => {
  const result = evaluateOperation(baseTimeline(), {
    type: 'clip.move',
    clipId: 'v1',
    deltaStart: 2,
  });
  assert.equal(result.reasonCode, 'CLIP_IN_GROUP');
  assert.equal(result.applied, false);
});

test('clip.move: 잠긴 클립은 이동할 수 없다', () => {
  const input = baseTimeline();
  input.clips[2].locked = true;
  const result = evaluateOperation(input, {
    type: 'clip.move',
    clipId: 'solo',
    deltaStart: 2,
  });
  assert.equal(result.reasonCode, 'LOCKED_CLIP');
  assert.equal(result.applied, false);
});

test('clip.move: 링크 오디오를 함께 이동한다', () => {
  const input = {
    tracks: [
      { id: 'video-1', length: 30 },
      { id: 'audio-1', length: 30 },
    ],
    clips: [
      { id: 'v1', trackId: 'video-1', start: 2, duration: 4, groupId: null, locked: false, linkedAudioId: 'a1' },
      { id: 'a1', trackId: 'audio-1', start: 2, duration: 4, groupId: null, locked: false, linkedAudioId: null },
    ],
    groups: [],
  };
  const result = evaluateOperation(input, {
    type: 'clip.move',
    clipId: 'v1',
    deltaStart: 3,
  });
  assert.equal(result.status, 'warning');
  assert.equal(result.reasonCode, 'LINKED_AUDIO_MOVED');
  assert.equal(clipOf(result, 'v1').start, 5);
  assert.equal(clipOf(result, 'a1').start, 5);
});

test('clip.move: 잠긴 링크 오디오 때문에 차단된다', () => {
  const input = {
    tracks: [
      { id: 'video-1', length: 30 },
      { id: 'audio-1', length: 30 },
    ],
    clips: [
      { id: 'v1', trackId: 'video-1', start: 2, duration: 4, groupId: null, locked: false, linkedAudioId: 'a1' },
      { id: 'a1', trackId: 'audio-1', start: 2, duration: 4, groupId: null, locked: true, linkedAudioId: null },
    ],
    groups: [],
  };
  const result = evaluateOperation(input, {
    type: 'clip.move',
    clipId: 'v1',
    deltaStart: 3,
  });
  assert.equal(result.reasonCode, 'LOCKED_LINKED_AUDIO');
  assert.equal(result.applied, false);
});

test('clip.move: 존재하지 않는 클립', () => {
  const result = evaluateOperation(baseTimeline(), {
    type: 'clip.move',
    clipId: 'ghost',
    deltaStart: 1,
  });
  assert.equal(result.reasonCode, 'UNKNOWN_CLIP_REF');
});

test('알 수 없는 연산 유형은 INVALID_OPERATION', () => {
  const result = evaluateOperation(baseTimeline(), { type: 'group.explode' });
  assert.equal(result.reasonCode, 'INVALID_OPERATION');
  assert.equal(result.applied, false);
});

test('연산이 객체가 아니면 INVALID_OPERATION', () => {
  const result = evaluateOperation(baseTimeline(), null);
  assert.equal(result.reasonCode, 'INVALID_OPERATION');
});

test('입력 타임라인 구조 오류 시 연산은 적용되지 않는다', () => {
  const input = {
    tracks: [{ id: 't1', length: 20 }],
    clips: [{ id: 'v1', trackId: 't1', start: 0, duration: 3, groupId: null }],
    groups: [{ id: 'g1', clipIds: [] }],
  };
  const result = evaluateOperation(input, {
    type: 'group.move',
    groupId: 'g1',
    deltaStart: 1,
  });
  assert.equal(result.status, 'error');
  assert.equal(result.reasonCode, 'EMPTY_GROUP');
  assert.equal(result.applied, false);
  assert.deepEqual(result.after, result.before);
});

test('입력 객체를 변경하지 않는다', () => {
  const input = baseTimeline();
  const snapshot = structuredClone(input);
  const result = evaluateOperation(input, {
    type: 'group.move',
    groupId: 'g1',
    deltaStart: 4,
  });
  assert.deepEqual(input, snapshot);
  assert.notEqual(result.after, input);
  assert.notEqual(result.before.clips, input.clips);
});

test('before 와 after 는 서로 독립된 객체다', () => {
  const result = evaluateOperation(baseTimeline(), {
    type: 'group.move',
    groupId: 'g1',
    deltaStart: 4,
  });
  assert.notEqual(result.before, result.after);
  assert.equal(result.before.clips[0].start, 2);
  assert.equal(result.after.clips[0].start, 6);
});

test('결과 요약 카운트가 일관된다', () => {
  const result = evaluateOperation(baseTimeline(), {
    type: 'group.move',
    groupId: 'g1',
    deltaStart: 4,
  });
  assert.equal(result.summary.errorCount, 0);
  assert.equal(result.summary.warningCount, 0);
  assert.equal(result.summary.beforeClipCount, 3);
  assert.equal(result.summary.afterClipCount, 3);
  assert.equal(result.summary.beforeGroupCount, 1);
  assert.equal(result.summary.afterGroupCount, 1);
});
