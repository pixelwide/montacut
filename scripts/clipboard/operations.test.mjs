import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluatePaste,
  generateClipId,
  normalizeIdRule,
  validateIdRule,
} from './checker.mjs';
import { makeClip, makeInput, makeTrack } from './helpers.mjs';

const hasError = (result, code) => result.errors.some((issue) => issue.code === code);
const hasWarning = (result, code) => result.warnings.some((issue) => issue.code === code);

// ---------- 덮어쓰기 ----------

test('overwrite: 겹침 없는 위치에 붙여넣으면 통과', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [makeClip('a1', 'video-1', 0, 10)],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      request: { targetFrame: 20, mode: 'overwrite' },
    }),
  );
  assert.equal(result.status, 'pass');
  assert.equal(result.reasonCode, 'PASS');
  assert.equal(result.applied, true);
  assert.equal(result.summary.clipCountAfter, 2);
  assert.deepEqual(
    result.after.clips.map((clip) => clip.id).sort(),
    ['a1', 'c1-p'],
  );
});

test('overwrite: 기존 클립 전체를 덮으면 제거되고 통과', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [
        makeClip('a1', 'video-1', 0, 10),
        makeClip('a2', 'video-1', 10, 20),
      ],
      clipboardClips: [makeClip('c1', 'video-1', 0, 10, { sourceIn: 100, sourceOut: 110 })],
      request: { targetFrame: 10, mode: 'overwrite' },
    }),
  );
  assert.equal(result.status, 'pass');
  assert.equal(result.summary.removedCount, 1);
  assert.equal(result.checks.overwrite.affected[0].action, 'removed');
  assert.deepEqual(result.checks.overwrite.affected[0].remainingSegments, []);
  assert.deepEqual(
    result.after.clips.map((clip) => clip.id).sort(),
    ['a1', 'c1-p'],
  );
});

test('overwrite: 왼쪽 부분 겹침은 기존 클립을 트림하고 소스 구간을 보정', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [makeClip('a1', 'video-1', 0, 15)],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5, { sourceIn: 100, sourceOut: 105 })],
      request: { targetFrame: 0, mode: 'overwrite' },
    }),
  );
  assert.equal(result.status, 'pass');
  const trimmed = result.after.clips.find((clip) => clip.id === 'a1');
  assert.equal(trimmed.start, 5);
  assert.equal(trimmed.end, 15);
  assert.equal(trimmed.sourceIn, 5);
  assert.equal(trimmed.sourceOut, 15);
  assert.equal(result.checks.overwrite.affected[0].action, 'trimmed');
  assert.equal(result.summary.trimmedCount, 1);
});

test('overwrite: 오른쪽 부분 겹침은 기존 클립을 트림하고 소스 구간을 보정', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [makeClip('a1', 'video-1', 0, 15)],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5, { sourceIn: 100, sourceOut: 105 })],
      request: { targetFrame: 10, mode: 'overwrite' },
    }),
  );
  assert.equal(result.status, 'pass');
  const trimmed = result.after.clips.find((clip) => clip.id === 'a1');
  assert.equal(trimmed.start, 0);
  assert.equal(trimmed.end, 10);
  assert.equal(trimmed.sourceIn, 0);
  assert.equal(trimmed.sourceOut, 10);
  assert.equal(result.checks.overwrite.affected[0].action, 'trimmed');
});

test('overwrite: 중간 부분 겹침은 클립을 두 구간으로 분할하고 경고', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [makeClip('a1', 'video-1', 0, 20)],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5, { sourceIn: 100, sourceOut: 105 })],
      request: { targetFrame: 5, mode: 'overwrite' },
    }),
  );
  assert.equal(result.status, 'warning');
  assert.equal(result.reasonCode, 'CLIP_SPLIT');
  assert.equal(result.applied, true);
  assert.ok(hasWarning(result, 'CLIP_SPLIT'));
  assert.equal(result.summary.splitCount, 1);
  assert.equal(result.after.clipCount, 3);

  const left = result.after.clips.find((clip) => clip.id === 'a1');
  const right = result.after.clips.find((clip) => clip.id === 'a1__split2');
  assert.deepEqual(
    { start: left.start, end: left.end, sourceIn: left.sourceIn, sourceOut: left.sourceOut },
    { start: 0, end: 5, sourceIn: 0, sourceOut: 5 },
  );
  assert.deepEqual(
    { start: right.start, end: right.end, sourceIn: right.sourceIn, sourceOut: right.sourceOut },
    { start: 10, end: 20, sourceIn: 10, sourceOut: 20 },
  );

  const affected = result.checks.overwrite.affected[0];
  assert.equal(affected.splitNeeded, true);
  assert.equal(affected.remainingSegments.length, 2);
  assert.deepEqual(
    affected.remainingSegments.map((segment) => [segment.start, segment.end]),
    [
      [0, 5],
      [10, 20],
    ],
  );
});

test('overwrite: 분할 ID가 이미 존재하면 다음 번호로 회피', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [
        makeClip('a1', 'video-1', 0, 20),
        makeClip('a1__split2', 'video-1', 30, 35),
      ],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      request: { targetFrame: 5, mode: 'overwrite' },
    }),
  );
  assert.equal(result.status, 'warning');
  assert.ok(result.after.clips.some((clip) => clip.id === 'a1__split3'));
  assert.ok(!result.errors.some((issue) => issue.code === 'ID_COLLISION'));
});

test('overwrite: 잠긴 트랙에 붙여넣으면 LOCKED_TRACK_INTRUSION', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1', true)],
      clips: [makeClip('a1', 'video-1', 10, 20)],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      request: { targetFrame: 0, mode: 'overwrite' },
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(hasError(result, 'LOCKED_TRACK_INTRUSION'));
  assert.equal(result.applied, false);
  assert.equal(result.checks.lockedTracks.hits.length, 1);
});

test('overwrite: 잠긴 기존 클립을 변경하면 LOCKED_CLIP_INTRUSION', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [makeClip('a1', 'video-1', 0, 10, { locked: true })],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      request: { targetFrame: 0, mode: 'overwrite' },
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(hasError(result, 'LOCKED_CLIP_INTRUSION'));
  assert.equal(result.checks.lockedClips.hits[0].action, 'trimmed');
});

test('overwrite: 그룹 구성원이 분할되면 GROUP_RELATION_BROKEN', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1'), makeTrack('video-2')],
      clips: [
        makeClip('g1a', 'video-1', 0, 20, { groupId: 'g1' }),
        makeClip('g1b', 'video-2', 0, 10, { groupId: 'g1' }),
      ],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      request: { targetFrame: 5, mode: 'overwrite' },
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(hasError(result, 'GROUP_RELATION_BROKEN'));
  assert.equal(result.checks.groups.broken[0].reason, 'member_split');
});

test('overwrite: 그룹 구성원이 제거되면 GROUP_RELATION_BROKEN', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1'), makeTrack('video-2')],
      clips: [
        makeClip('g1a', 'video-1', 0, 10, { groupId: 'g1' }),
        makeClip('g1b', 'video-2', 0, 10, { groupId: 'g1' }),
      ],
      clipboardClips: [makeClip('c1', 'video-1', 0, 10)],
      request: { targetFrame: 0, mode: 'overwrite' },
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(hasError(result, 'GROUP_RELATION_BROKEN'));
  assert.equal(result.checks.groups.broken[0].reason, 'member_removed');
});

test('overwrite: 그룹 구성원 왼쪽 트림으로 오프셋이 바뀌면 GROUP_RELATION_BROKEN', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1'), makeTrack('video-2')],
      clips: [
        makeClip('g1a', 'video-1', 0, 10, { groupId: 'g1' }),
        makeClip('g1b', 'video-2', 0, 10, { groupId: 'g1' }),
      ],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      request: { targetFrame: 0, mode: 'overwrite' },
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(hasError(result, 'GROUP_RELATION_BROKEN'));
  assert.equal(result.checks.groups.broken[0].reason, 'offset_changed');
});

test('overwrite: 그룹 구성원 오른쪽 트림은 시작점이 유지되어 그룹 보존', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1'), makeTrack('video-2')],
      clips: [
        makeClip('g1a', 'video-1', 0, 10, { groupId: 'g1' }),
        makeClip('g1b', 'video-2', 0, 10, { groupId: 'g1' }),
      ],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      request: { targetFrame: 5, mode: 'overwrite' },
    }),
  );
  assert.equal(result.status, 'pass');
  assert.equal(result.checks.groups.broken.length, 0);
  assert.equal(result.checks.groups.ok, true);
});

// ---------- 복제 ----------

test('duplicate: 겹침 없이 새 ID로 복제', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [makeClip('a1', 'video-1', 0, 10)],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5, { sourceIn: 50, sourceOut: 55 })],
      request: { targetFrame: 20, mode: 'duplicate' },
    }),
  );
  assert.equal(result.status, 'pass');
  assert.equal(result.applied, true);
  const pasted = result.after.clips.find((clip) => clip.id === 'c1-p');
  assert.deepEqual(
    { start: pasted.start, end: pasted.end, sourceIn: pasted.sourceIn, sourceOut: pasted.sourceOut },
    { start: 20, end: 25, sourceIn: 50, sourceOut: 55 },
  );
});

test('duplicate: 기존 클립과 겹치면 OVERLAP_CONFLICT 및 쌍 정보', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [makeClip('a1', 'video-1', 0, 10)],
      clipboardClips: [makeClip('c1', 'video-1', 0, 10)],
      request: { targetFrame: 5, mode: 'duplicate' },
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(hasError(result, 'OVERLAP_CONFLICT'));
  assert.equal(result.checks.overlap.ok, false);
  assert.equal(result.checks.overlap.pairs.length, 1);
  assert.equal(result.checks.overlap.pairs[0].overlapStart, 5);
  assert.equal(result.checks.overlap.pairs[0].overlapEnd, 10);
});

test('duplicate: 트랙 오프셋 +1 로 다음 트랙에 붙여넣기', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1'), makeTrack('video-2')],
      clips: [makeClip('b1', 'video-2', 0, 10)],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      request: { targetFrame: 20, mode: 'duplicate', trackOffset: 1 },
    }),
  );
  assert.equal(result.status, 'pass');
  assert.equal(result.pasted[0].trackId, 'video-2');
  assert.equal(result.after.clips.find((clip) => clip.id === 'c1-p').trackId, 'video-2');
});

test('duplicate: 트랙 오프셋 -1 로 이전 트랙에 붙여넣기', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1'), makeTrack('video-2')],
      clips: [makeClip('a1', 'video-1', 0, 10)],
      clipboardClips: [makeClip('c1', 'video-2', 0, 5)],
      request: { targetFrame: 20, mode: 'duplicate', trackOffset: -1 },
    }),
  );
  assert.equal(result.status, 'pass');
  assert.equal(result.pasted[0].trackId, 'video-1');
});

test('duplicate: 트랙 오프셋이 범위를 벗어나면 TRACK_SHIFT_OUT_OF_RANGE', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      request: { targetFrame: 0, mode: 'duplicate', trackOffset: 1 },
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(hasError(result, 'TRACK_SHIFT_OUT_OF_RANGE'));
  assert.equal(result.applied, false);
});

test('duplicate: 붙여넣은 클립끼리 겹치면 OVERLAP_CONFLICT', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [],
      clipboardClips: [
        makeClip('c1', 'video-1', 0, 10),
        makeClip('c2', 'video-1', 5, 15),
      ],
      request: { targetFrame: 20, mode: 'duplicate' },
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(hasError(result, 'OVERLAP_CONFLICT'));
});

// ---------- 삽입 리플 ----------

test('ripple-insert: 삽입 구간 길이만큼 뒤 클립을 정확히 이동', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [
        makeClip('a1', 'video-1', 0, 10),
        makeClip('a2', 'video-1', 20, 30),
      ],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      request: { targetFrame: 10, mode: 'ripple-insert' },
    }),
  );
  assert.equal(result.status, 'pass');
  assert.equal(result.applied, true);
  assert.equal(result.checks.ripple.span, 5);
  assert.equal(result.checks.ripple.shiftConsistent, true);
  assert.equal(result.checks.ripple.shifted.length, 1);
  assert.deepEqual(
    {
      clipId: result.checks.ripple.shifted[0].clipId,
      delta: result.checks.ripple.shifted[0].delta,
      toStart: result.checks.ripple.shifted[0].toStart,
    },
    { clipId: 'a2', delta: 5, toStart: 25 },
  );
  const a2 = result.after.clips.find((clip) => clip.id === 'a2');
  assert.equal(a2.start, 25);
  assert.equal(a2.end, 35);
});

test('ripple-insert: 삽입 지점에서 끝나는 클립은 유지, 시작하는 클립은 이동', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [
        makeClip('a1', 'video-1', 0, 10),
        makeClip('a2', 'video-1', 10, 20),
      ],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      request: { targetFrame: 10, mode: 'ripple-insert' },
    }),
  );
  assert.equal(result.status, 'pass');
  const a1 = result.after.clips.find((clip) => clip.id === 'a1');
  const a2 = result.after.clips.find((clip) => clip.id === 'a2');
  assert.deepEqual([a1.start, a1.end], [0, 10]);
  assert.deepEqual([a2.start, a2.end], [15, 25]);
  assert.equal(result.checks.ripple.shifted.length, 1);
});

test('ripple-insert: 삽입 지점을 가로지르는 클립은 RIPPLE_CROSSING_CLIP', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [makeClip('a1', 'video-1', 5, 15)],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      request: { targetFrame: 10, mode: 'ripple-insert' },
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(hasError(result, 'RIPPLE_CROSSING_CLIP'));
  assert.equal(result.applied, false);
});

test('ripple-insert: 잠긴 트랙이면 LOCKED_TRACK_INTRUSION', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1', true)],
      clips: [makeClip('a1', 'video-1', 20, 30)],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      request: { targetFrame: 0, mode: 'ripple-insert' },
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(hasError(result, 'LOCKED_TRACK_INTRUSION'));
});

test('ripple-insert: 잠긴 기존 클립을 이동하면 LOCKED_CLIP_INTRUSION', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [makeClip('a1', 'video-1', 20, 30, { locked: true })],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      request: { targetFrame: 0, mode: 'ripple-insert' },
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(hasError(result, 'LOCKED_CLIP_INTRUSION'));
  assert.equal(result.checks.lockedClips.hits[0].action, 'shifted');
});

test('ripple-insert: 다른 트랙 클립은 이동하지 않음', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1'), makeTrack('video-2')],
      clips: [
        makeClip('a1', 'video-1', 20, 30),
        makeClip('b1', 'video-2', 20, 30),
      ],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      request: { targetFrame: 0, mode: 'ripple-insert' },
    }),
  );
  assert.equal(result.status, 'pass');
  const b1 = result.after.clips.find((clip) => clip.id === 'b1');
  assert.deepEqual([b1.start, b1.end], [20, 30]);
  assert.equal(result.checks.ripple.shifted.length, 1);
});

test('ripple-insert: 트랙 간 그룹이 한쪽만 이동하면 GROUP_RELATION_BROKEN', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1'), makeTrack('video-2')],
      clips: [
        makeClip('g1a', 'video-1', 20, 30, { groupId: 'g1' }),
        makeClip('g1b', 'video-2', 20, 30, { groupId: 'g1' }),
      ],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      request: { targetFrame: 0, mode: 'ripple-insert' },
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(hasError(result, 'GROUP_RELATION_BROKEN'));
  assert.equal(result.checks.groups.broken[0].reason, 'offset_changed');
});

// ---------- 그룹 ----------

test('그룹: 같은 그룹의 붙여넣은 클립들은 상대 오프셋 보존', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [],
      clipboardClips: [
        makeClip('c1', 'video-1', 0, 5, { groupId: 'pg' }),
        makeClip('c2', 'video-1', 10, 15, { groupId: 'pg' }),
      ],
      request: { targetFrame: 20, mode: 'duplicate' },
    }),
  );
  assert.equal(result.status, 'pass');
  assert.equal(result.checks.groups.preserved.length, 1);
  assert.equal(result.checks.groups.preserved[0].groupId, 'pg');
  assert.equal(result.checks.groups.preserved[0].delta, 20);
  assert.deepEqual(result.checks.groups.preserved[0].clipIds, ['c1-p', 'c2-p']);
});

test('그룹: 기존 그룹과 같은 그룹 ID로 붙여넣으면 GROUP_MERGED 경고', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [makeClip('a1', 'video-1', 0, 10, { groupId: 'g1' })],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5, { groupId: 'g1' })],
      request: { targetFrame: 20, mode: 'duplicate' },
    }),
  );
  assert.equal(result.status, 'warning');
  assert.equal(result.reasonCode, 'GROUP_MERGED');
  assert.equal(result.applied, true);
  assert.ok(hasWarning(result, 'GROUP_MERGED'));
  assert.equal(result.checks.groups.merged.length, 1);
});

// ---------- ID 규칙 ----------

test('ID 규칙: suffix 기본값은 -copy 를 붙인다', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      request: { targetFrame: 20, mode: 'duplicate', idRule: undefined },
    }),
  );
  assert.equal(result.status, 'pass');
  assert.equal(result.pasted[0].id, 'c1-copy');
  assert.deepEqual(normalizeIdRule(undefined), { strategy: 'suffix', suffix: '-copy' });
});

test('ID 규칙: template 의 {id}, {index}, {n} 치환', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [],
      clipboardClips: [
        makeClip('c1', 'video-1', 0, 5),
        makeClip('c2', 'video-1', 10, 15),
      ],
      request: {
        targetFrame: 20,
        mode: 'duplicate',
        idRule: { strategy: 'template', template: '{id}_{index}_{n}' },
      },
    }),
  );
  assert.equal(result.status, 'pass');
  assert.deepEqual(
    result.pasted.map((clip) => clip.id),
    ['c1_1_1', 'c2_2_2'],
  );
  assert.equal(generateClipId('x', 3, { strategy: 'template', template: '{id}-{index}' }), 'x-3');
});

test('ID 규칙: keep 전략으로 기존 ID와 충돌하면 ID_COLLISION', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [makeClip('c1', 'video-1', 0, 10)],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      request: {
        targetFrame: 20,
        mode: 'duplicate',
        idRule: { strategy: 'keep' },
      },
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(hasError(result, 'ID_COLLISION'));
  assert.equal(result.checks.ids.collisions[0].kind, 'existing');
  assert.equal(result.applied, false);
});

test('ID 규칙: 생성 ID 끼리 중복되면 ID_COLLISION', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [],
      clipboardClips: [
        makeClip('c1', 'video-1', 0, 5),
        makeClip('c2', 'video-1', 10, 15),
      ],
      request: {
        targetFrame: 20,
        mode: 'duplicate',
        idRule: { strategy: 'template', template: 'same' },
      },
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(hasError(result, 'ID_COLLISION'));
  assert.equal(result.checks.ids.collisions[0].kind, 'duplicate');
});

test('ID 규칙: 알 수 없는 전략은 INVALID_ID_RULE', () => {
  const issues = validateIdRule({ strategy: 'bogus' });
  assert.ok(issues.some((issue) => issue.code === 'INVALID_ID_RULE'));

  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      request: {
        targetFrame: 20,
        mode: 'duplicate',
        idRule: { strategy: 'bogus' },
      },
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(hasError(result, 'INVALID_ID_RULE'));
});

// ---------- 클립보드 오류 ----------

test('클립보드: clips 가 비면 EMPTY_CLIPBOARD', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [makeClip('a1', 'video-1', 0, 10)],
      clipboardClips: [],
      request: { targetFrame: 20, mode: 'duplicate' },
    }),
  );
  assert.equal(result.status, 'error');
  assert.equal(result.reasonCode, 'EMPTY_CLIPBOARD');
  assert.equal(result.applied, false);
  assert.equal(result.checks.clipboard.empty, true);
  assert.equal(result.summary.pastedCount, 0);
});

test('클립보드: 객체 자체가 없으면 EMPTY_CLIPBOARD', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [makeClip('a1', 'video-1', 0, 10)],
      clipboardOverride: null,
      request: { targetFrame: 20, mode: 'duplicate' },
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(hasError(result, 'EMPTY_CLIPBOARD'));
});

test('클립보드: anchorFrame 이 정수가 아니면 INVALID_CLIPBOARD', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      anchorFrame: 1.5,
      request: { targetFrame: 20, mode: 'duplicate' },
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(hasError(result, 'INVALID_CLIPBOARD'));
});

test('클립보드: copiedAt 이 없으면 INVALID_CLIPBOARD', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [],
      clipboardOverride: {
        clips: [makeClip('c1', 'video-1', 0, 5)],
        anchorFrame: 0,
      },
      request: { targetFrame: 20, mode: 'duplicate' },
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(hasError(result, 'INVALID_CLIPBOARD'));
});

test('클립보드: expiresAt 초과 시 CLIPBOARD_EXPIRED', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [makeClip('a1', 'video-1', 0, 10)],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      expiresAt: 3000,
      request: { targetFrame: 20, mode: 'duplicate', now: 4000 },
    }),
  );
  assert.equal(result.status, 'error');
  assert.equal(result.reasonCode, 'CLIPBOARD_EXPIRED');
  assert.equal(result.applied, false);
  assert.equal(result.checks.clipboard.expired, true);
  assert.deepEqual(result.after, result.before);
});

test('클립보드: ttlMs 초과 시 CLIPBOARD_EXPIRED', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      copiedAt: 1000,
      expiresAt: 9000,
      ttlMs: 500,
      request: { targetFrame: 20, mode: 'duplicate', now: 2000 },
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(hasError(result, 'CLIPBOARD_EXPIRED'));
});

test('클립보드: now == expiresAt 경계는 만료 아님', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      expiresAt: 5000,
      request: { targetFrame: 20, mode: 'duplicate', now: 5000 },
    }),
  );
  assert.equal(result.status, 'pass');
  assert.equal(result.checks.clipboard.expired, false);
});

test('클립보드: now 가 없으면 copiedAt 기준으로 만료 판정', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      copiedAt: 1000,
      expiresAt: 5000,
      request: { targetFrame: 20, mode: 'duplicate', now: undefined },
    }),
  );
  assert.equal(result.status, 'pass');
  assert.equal(result.checks.clipboard.expired, false);
  assert.equal(result.operation.now, 1000);
});

test('클립보드: 음수 프레임 클립은 NEGATIVE_FRAME', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [],
      clipboardClips: [makeClip('c1', 'video-1', -2, 5)],
      request: { targetFrame: 20, mode: 'duplicate' },
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(hasError(result, 'NEGATIVE_FRAME'));
});

test('클립보드: 소스 구간 역전 클립은 SOURCE_RANGE_INVERTED', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [],
      clipboardClips: [
        makeClip('c1', 'video-1', 0, 5, { sourceIn: 10, sourceOut: 5 }),
      ],
      request: { targetFrame: 20, mode: 'duplicate' },
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(hasError(result, 'SOURCE_RANGE_INVERTED'));
});

test('클립보드: 존재하지 않는 트랙 참조는 UNKNOWN_TRACK_REF', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [],
      clipboardClips: [makeClip('c1', 'video-9', 0, 5)],
      request: { targetFrame: 20, mode: 'duplicate' },
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(hasError(result, 'UNKNOWN_TRACK_REF'));
});

test('클립보드: 클립 ID 중복은 DUPLICATE_CLIP_ID', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [],
      clipboardClips: [
        makeClip('c1', 'video-1', 0, 5),
        makeClip('c1', 'video-1', 10, 15),
      ],
      request: { targetFrame: 20, mode: 'duplicate' },
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(hasError(result, 'DUPLICATE_CLIP_ID'));
});

// ---------- 요청 오류 ----------

test('요청: 알 수 없는 mode 는 INVALID_REQUEST', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      request: { targetFrame: 20, mode: 'weird' },
    }),
  );
  assert.equal(result.status, 'error');
  assert.equal(result.reasonCode, 'INVALID_REQUEST');
  assert.equal(result.applied, false);
});

test('요청: targetFrame 이 정수가 아니면 INVALID_REQUEST', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      request: { targetFrame: 1.5, mode: 'duplicate' },
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(hasError(result, 'INVALID_REQUEST'));
});

// ---------- 음수 프레임/원자성 ----------

test('음수 프레임: 앵커 이동 결과가 음수면 NEGATIVE_FRAME', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [makeClip('a1', 'video-1', 10, 20)],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      anchorFrame: 10,
      request: { targetFrame: 2, mode: 'duplicate' },
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(hasError(result, 'NEGATIVE_FRAME'));
  assert.equal(result.pasted[0].start, -8);
  assert.equal(result.checks.negativeFrames.ok, false);
});

test('원자성: 오류가 있으면 after 는 before 와 동일', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [makeClip('a1', 'video-1', 0, 10)],
      clipboardClips: [makeClip('c1', 'video-1', 0, 10)],
      request: { targetFrame: 5, mode: 'duplicate' },
    }),
  );
  assert.equal(result.status, 'error');
  assert.equal(result.applied, false);
  assert.deepEqual(result.after, result.before);
  assert.equal(result.summary.pastedAppliedCount, 0);
});

test('경고만 있으면 applied=true, status=warning', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [makeClip('a1', 'video-1', 0, 20)],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      request: { targetFrame: 5, mode: 'overwrite' },
    }),
  );
  assert.equal(result.status, 'warning');
  assert.equal(result.applied, true);
  assert.equal(result.errors.length, 0);
  assert.equal(result.warnings.length, 1);
});
