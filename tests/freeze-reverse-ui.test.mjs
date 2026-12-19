import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DIRECTIONS, MODES, FreezeReverseError,
  validateClip, createClip, getTimelineLength, mapTimelineToSource, mapSourceToTimeline,
  getSourceRange, insertFreeze, freezeWholeClip, toggleReverse, setDirection,
  applyInverse, getAudioPolicy, serializeClip, deserializeClip, applyRecipe,
} from '../src/modules/freeze-reverse-ui.mjs';

const base = () => createClip({ id: 'clip-1', sourceIn: 10, sourceOut: 40 });
const code = (c) => (e) => e instanceof FreezeReverseError && e.code === c;

test('상수와 클립 생성/검증', () => {
  assert.deepEqual([...DIRECTIONS], ['forward', 'reverse']);
  assert.deepEqual([...MODES], ['ripple', 'overwrite']);
  const c = base();
  assert.equal(c.direction, 'forward');
  assert.equal(getTimelineLength(c), 30);
  assert.throws(() => createClip({ id: 'x' }), code('INVALID_SOURCE_RANGE'));
  assert.throws(() => createClip({ id: ' ', sourceOut: 5 }), code('INVALID_CLIP_ID'));
  assert.throws(() => validateClip({ ...c, sourceIn: -1 }), code('INVALID_SOURCE_RANGE'));
  assert.throws(() => validateClip({ ...c, direction: 'up' }), code('INVALID_DIRECTION'));
  assert.throws(() => validateClip({ ...c, segments: [] }), code('INVALID_SEGMENTS'));
  assert.throws(() => validateClip({ ...c, segments: [{ kind: 'source', sourceIn: 5, sourceOut: 20 }] }), code('OUT_OF_SOURCE_RANGE'));
  assert.throws(() => validateClip({ ...c, segments: [{ kind: 'freeze', id: 'f', frame: 40, duration: 1 }] }), code('OUT_OF_SOURCE_RANGE'));
  assert.throws(() => validateClip({ ...c, segments: [{ kind: 'freeze', id: 'f', frame: 10, duration: 0 }] }), code('INVALID_DURATION'));
  assert.throws(() => validateClip({ ...c, segments: [{ kind: 'x' }] }), code('INVALID_SEGMENT'));
});

test('정방향 타임라인↔원본 프레임 매핑과 경계 규칙', () => {
  const c = base();
  assert.equal(mapTimelineToSource(c, 0), 10);
  assert.equal(mapTimelineToSource(c, 29), 39);
  assert.equal(mapSourceToTimeline(c, 10), 0);
  assert.equal(mapSourceToTimeline(c, 39), 29);
  assert.throws(() => mapSourceToTimeline(c, 99), code('OUT_OF_RANGE'));
  assert.throws(() => mapTimelineToSource(c, 30), code('OUT_OF_RANGE'));
  assert.throws(() => mapTimelineToSource(c, -1), code('OUT_OF_RANGE'));
  assert.throws(() => mapTimelineToSource(c, 1.5), code('OUT_OF_RANGE'));
  assert.throws(() => mapSourceToTimeline(c, 9), code('OUT_OF_RANGE'));
  assert.throws(() => mapSourceToTimeline(c, 40), code('OUT_OF_RANGE'));
  assert.deepEqual(getSourceRange(c), { sourceIn: 10, sourceOut: 40, direction: 'forward', timelineSourceStart: 10, timelineSourceEnd: 39 });
});

test('정지 삽입 ripple: 분할·배치·뒤 구간 밀기', () => {
  const c = base();
  const r = insertFreeze(c, { at: 10, duration: 5 });
  assert.equal(getTimelineLength(r.clip), 35);
  assert.deepEqual(r.clip.segments.map((s) => s.kind), ['source', 'freeze', 'source']);
  assert.equal(mapTimelineToSource(r.clip, 9), 19);
  assert.equal(mapTimelineToSource(r.clip, 10), 20);
  assert.equal(mapTimelineToSource(r.clip, 14), 20);
  assert.equal(mapTimelineToSource(r.clip, 15), 20);
  assert.equal(mapTimelineToSource(r.clip, 34), 39);
  assert.equal(mapSourceToTimeline(r.clip, 20), 15);
  assert.equal(mapSourceToTimeline(r.clip, 21), 16);
  assert.equal(c.segments.length, 1);
  assert.equal(r.inverse.type, 'restore-clip');
  assert.deepEqual(applyInverse(r.clip, r.inverse), c);
});

test('정지 삽입 경계: at=0, overwrite 덮어쓰기·끝 확장, 정지 내부 분할', () => {
  const c = base();
  const head = insertFreeze(c, { at: 0, duration: 2 });
  assert.equal(mapTimelineToSource(head.clip, 0), 10);
  assert.equal(mapTimelineToSource(head.clip, 1), 10);
  assert.equal(mapTimelineToSource(head.clip, 2), 10);
  assert.equal(getTimelineLength(head.clip), 32);
  const ow = insertFreeze(c, { at: 10, duration: 5, mode: 'overwrite' });
  assert.equal(getTimelineLength(ow.clip), 30);
  assert.equal(mapTimelineToSource(ow.clip, 14), 20);
  assert.equal(mapTimelineToSource(ow.clip, 15), 25);
  assert.deepEqual(applyInverse(ow.clip, ow.inverse), c);
  const endOw = insertFreeze(c, { at: 25, duration: 10, mode: 'overwrite' });
  assert.equal(getTimelineLength(endOw.clip), 35);
  assert.equal(mapTimelineToSource(endOw.clip, 34), 35);
  const nested = insertFreeze(head.clip, { at: 1, duration: 2 });
  assert.equal(nested.clip.segments.filter((s) => s.kind === 'freeze').length, 3);
  assert.equal(mapTimelineToSource(nested.clip, 3), 10);
});

test('정지 삽입 오류: 지속 0 이하, 클립 밖 기준 프레임, 모드', () => {
  const c = base();
  assert.throws(() => insertFreeze(c, { at: 0, duration: 0 }), code('INVALID_DURATION'));
  assert.throws(() => insertFreeze(c, { at: 0, duration: -2 }), code('INVALID_DURATION'));
  assert.throws(() => insertFreeze(c, { at: 0, duration: 1.5 }), code('INVALID_DURATION'));
  assert.throws(() => insertFreeze(c, { at: 30, duration: 2 }), code('OUT_OF_RANGE'));
  assert.throws(() => insertFreeze(c, { at: -1, duration: 2 }), code('OUT_OF_RANGE'));
  assert.throws(() => insertFreeze(c, { at: 0, duration: 2, mode: 'push' }), code('INVALID_MODE'));
  const withFreeze = insertFreeze(c, { at: 0, duration: 2, freezeId: 'fx' });
  assert.throws(() => insertFreeze(withFreeze.clip, { at: 1, duration: 1, freezeId: 'fx' }), code('INVALID_FREEZE_ID'));
});

test('역재생 전환: 매핑 반전, 정지 위치 반전, 재전환 원상 복구', () => {
  const f = insertFreeze(base(), { at: 10, duration: 5 }).clip;
  const rev = toggleReverse(f);
  assert.equal(rev.clip.direction, 'reverse');
  assert.equal(mapTimelineToSource(rev.clip, 0), 39);
  assert.equal(mapTimelineToSource(rev.clip, 19), 20);
  assert.equal(mapTimelineToSource(rev.clip, 20), 20);
  assert.equal(mapTimelineToSource(rev.clip, 24), 20);
  assert.equal(mapTimelineToSource(rev.clip, 25), 19);
  assert.equal(mapTimelineToSource(rev.clip, 34), 10);
  const range = getSourceRange(rev.clip);
  assert.equal(range.timelineSourceStart, 39);
  assert.equal(range.timelineSourceEnd, 10);
  const back = toggleReverse(rev.clip);
  assert.equal(back.clip.direction, 'forward');
  assert.deepEqual(back.clip, f);
  assert.deepEqual(applyInverse(rev.clip, rev.inverse), f);
});

test('역재생 클립에 정지 삽입 및 setDirection', () => {
  const rev = toggleReverse(base()).clip;
  const r = insertFreeze(rev, { at: 5, duration: 3 });
  assert.equal(mapTimelineToSource(r.clip, 5), 34);
  assert.equal(mapTimelineToSource(r.clip, 7), 34);
  assert.equal(mapTimelineToSource(r.clip, 8), 34);
  assert.equal(mapTimelineToSource(r.clip, 9), 33);
  assert.equal(getTimelineLength(r.clip), 33);
  const same = setDirection(base(), 'forward');
  assert.equal(same.inverse.type, 'noop');
  assert.deepEqual(applyInverse(same.clip, same.inverse), base());
  const rev2 = setDirection(base(), 'reverse');
  assert.equal(rev2.clip.direction, 'reverse');
  assert.throws(() => setDirection(base(), 'sideways'), code('INVALID_DIRECTION'));
});

test('전체 클립 정지: 기본 길이·프레임, 매핑, 역연산', () => {
  const c = base();
  const r = freezeWholeClip(c);
  assert.equal(getTimelineLength(r.clip), 30);
  assert.deepEqual(r.clip.segments, [{ kind: 'freeze', id: 'freeze-1', frame: 10, duration: 30 }]);
  assert.equal(mapTimelineToSource(r.clip, 0), 10);
  assert.equal(mapTimelineToSource(r.clip, 29), 10);
  assert.equal(mapSourceToTimeline(r.clip, 10), 0);
  assert.equal(mapSourceToTimeline(r.clip, 20), -1);
  assert.deepEqual(applyInverse(r.clip, r.inverse), c);
  const custom = freezeWholeClip(c, { duration: 4, frame: 25 });
  assert.equal(getTimelineLength(custom.clip), 4);
  assert.equal(mapTimelineToSource(custom.clip, 3), 25);
  assert.throws(() => freezeWholeClip(c, { duration: 0 }), code('INVALID_DURATION'));
  assert.throws(() => freezeWholeClip(c, { frame: 40 }), code('OUT_OF_SOURCE_RANGE'));
});

test('연결 오디오 처리 규칙 표시', () => {
  const f = insertFreeze(base(), { at: 4, duration: 6 }).clip;
  const p1 = getAudioPolicy(f);
  assert.equal(p1.muteFreeze, true);
  assert.equal(p1.reverseAudio, false);
  assert.deepEqual(p1.rules[0], { type: 'freeze', start: 4, end: 10, action: 'mute', label: '정지 구간 무음' });
  const p2 = getAudioPolicy(toggleReverse(f).clip);
  assert.equal(p2.reverseAudio, true);
  assert.equal(p2.rules.length, 2);
  assert.equal(p2.rules[1].action, 'reverse');
  const p3 = getAudioPolicy(toggleReverse(f).clip, { linked: false });
  assert.equal(p3.muteFreeze, false);
  assert.equal(p3.reverseAudio, false);
  assert.ok(p3.rules.every((r) => r.action === 'none'));
});

test('직렬화/역직렬화 왕복과 오류', () => {
  const c = insertFreeze(toggleReverse(base()).clip, { at: 7, duration: 4 }).clip;
  const text = serializeClip(c);
  const back = deserializeClip(text);
  assert.deepEqual(back, c);
  assert.equal(mapTimelineToSource(back, 7), mapTimelineToSource(c, 7));
  assert.throws(() => deserializeClip('{bad'), code('INVALID_JSON'));
  assert.throws(() => deserializeClip('{"id":"x"}'), code('INVALID_SOURCE_RANGE'));
});

test('AI/API 레시피 적용', () => {
  const c = base();
  const r1 = applyRecipe(c, { type: 'insert-freeze', at: 8, duration: 4, mode: 'ripple' });
  assert.equal(getTimelineLength(r1.clip), 34);
  assert.equal(r1.audioPolicy.muteFreeze, true);
  const r2 = applyRecipe(r1.clip, { type: 'reverse', linkedAudio: false });
  assert.equal(r2.clip.direction, 'reverse');
  assert.equal(r2.audioPolicy.reverseAudio, false);
  const r3 = applyRecipe(r1.clip, { type: 'set-direction', direction: 'forward' });
  assert.deepEqual(r3.clip, r1.clip);
  const r4 = applyRecipe(c, { type: 'freeze-all', duration: 5 });
  assert.equal(getTimelineLength(r4.clip), 5);
  assert.throws(() => applyRecipe(c, { type: 'trim' }), code('INVALID_RECIPE'));
  assert.throws(() => applyRecipe(c, null), code('INVALID_RECIPE'));
});

test('역연산 정보 검증', () => {
  assert.throws(() => applyInverse(base(), null), code('INVALID_INVERSE'));
  assert.throws(() => applyInverse(base(), { type: 'mystery' }), code('INVALID_INVERSE'));
});
