import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_FLAGS, DEFAULT_COLOR, DEFAULT_HEIGHT, HEIGHT_MAX, HEIGHT_MIN, NAME_MAX,
  addTrack, applyUndo, createState, createTrackHeader, deriveTrackStates, deserializeState,
  moveTrack, removeTrack, renameTrack, resetState, serializeState, setColor, setHeight, toggleFlag,
} from '../src/modules/track-header-ui.mjs';

const base = () => {
  const res = createState([
    { id: 'v1', type: 'video', name: 'Video 1' }, { id: 'a1', type: 'audio', name: 'Audio 1' },
    { id: 'a2', type: 'audio', name: 'Audio 2' }, { id: 't1', type: 'text', name: 'Text 1' },
  ]);
  assert.equal(res.ok, true);
  return res.state;
};
const names = (s) => s.tracks.map((t) => t.id);

test('createTrackHeader: 기본값/정규화/검증', () => {
  const t = createTrackHeader({ id: 'v1', type: 'video' });
  assert.equal(t.ok, true);
  assert.deepEqual(t.track, {
    id: 'v1', name: 'video', type: 'video', muted: false, solo: false,
    locked: false, hidden: false, height: DEFAULT_HEIGHT.video, color: DEFAULT_COLOR,
  });
  assert.equal(createTrackHeader({ id: '', type: 'video' }).error, 'invalid_id');
  assert.equal(createTrackHeader({ id: 'a b', type: 'video' }).error, 'invalid_id');
  assert.equal(createTrackHeader({ id: 'x', type: 'image' }).error, 'invalid_type');
  assert.equal(createTrackHeader({ id: 'x', type: 'audio' }, ['x']).error, 'duplicate_id');
  assert.equal(createTrackHeader({ id: 'x', type: 'audio', height: 'big' }).error, 'invalid_height');
  assert.equal(createTrackHeader({ id: 'x', type: 'audio', color: 'red' }).error, 'invalid_color');
  assert.equal(createState('nope').error, 'invalid_tracks');
  assert.equal(createState([{ id: 'a', type: 'audio' }, { id: 'a', type: 'video' }]).error, 'duplicate_id');
});

test('이름 규칙: 공백 트림, 빈 이름/길이 초과 거부, 경계 길이 허용', () => {
  let s = base();
  const r = renameTrack(s, 'a1', '  보이스  ');
  assert.equal(r.ok, true);
  assert.equal(r.state.tracks[1].name, '보이스');
  assert.equal(renameTrack(s, 'a1', '   ').error, 'empty_name');
  assert.equal(renameTrack(s, 'a1', '').error, 'empty_name');
  assert.equal(renameTrack(s, 'a1', 42).error, 'invalid_name');
  assert.equal(renameTrack(s, 'a1', 'x'.repeat(NAME_MAX + 1)).error, 'name_too_long');
  assert.equal(renameTrack(s, 'a1', 'x'.repeat(NAME_MAX)).ok, true);
  assert.equal(renameTrack(s, 'ghost', 'n').error, 'track_not_found');
});

test('종류별 허용 토글 규칙', () => {
  assert.deepEqual([...ALLOWED_FLAGS.video], ['muted', 'locked', 'hidden']);
  assert.deepEqual([...ALLOWED_FLAGS.audio], ['muted', 'solo', 'locked', 'hidden']);
  assert.deepEqual([...ALLOWED_FLAGS.text], ['locked', 'hidden']);
  const s = base();
  for (const flag of ['muted', 'solo', 'locked', 'hidden']) {
    const r = toggleFlag(s, 'a1', flag);
    assert.equal(r.ok, true, `audio ${flag}`);
    assert.equal(r.state.tracks[1][flag], true);
  }
  assert.equal(toggleFlag(s, 'v1', 'solo').error, 'flag_not_allowed');
  assert.equal(toggleFlag(s, 'v1', 'locked').ok, true);
  assert.equal(toggleFlag(s, 't1', 'muted').error, 'flag_not_allowed');
  assert.equal(toggleFlag(s, 't1', 'solo').error, 'flag_not_allowed');
  assert.equal(toggleFlag(s, 'a1', 'bogus').error, 'unknown_flag');
  assert.equal(toggleFlag(s, 'ghost', 'muted').error, 'track_not_found');
  const off = toggleFlag(toggleFlag(s, 'a1', 'muted').state, 'a1', 'muted').state;
  assert.equal(off.tracks[1].muted, false);
  assert.equal(toggleFlag(s, 'a1', 'muted', true).state.tracks[1].muted, true);
  assert.equal(toggleFlag(s, 'a1', 'muted', false).state.tracks[1].muted, false);
});

test('파생 판정: 솔로 시 비솔로 오디오 실효 음소거, 편집/렌더 포함 여부', () => {
  let s = base();
  s = toggleFlag(s, 'a1', 'solo').state;
  let d = deriveTrackStates(s);
  assert.equal(d.soloActive, true);
  assert.deepEqual(d.soloIds, ['a1']);
  assert.equal(d.byId.a1.effectiveMuted, false);
  assert.equal(d.byId.a2.effectiveMuted, true);
  assert.equal(d.byId.a2.includedInRender, false);
  assert.equal(d.byId.a2.includedInEdit, true);
  assert.equal(d.byId.v1.effectiveMuted, false);
  assert.equal(d.byId.v1.includedInRender, true);
  assert.equal(d.byId.t1.effectiveMuted, false);
  // 솔로 트랙 자체가 muted면 실효 음소거 유지
  s = toggleFlag(s, 'a1', 'muted').state;
  d = deriveTrackStates(s);
  assert.equal(d.byId.a1.effectiveMuted, true);
  assert.equal(d.byId.a1.includedInRender, false);
  // 숨김: 편집/렌더 모두 제외, 잠금: 편집만 제외(렌더 포함)
  let h = toggleFlag(base(), 'v1', 'hidden').state;
  assert.equal(deriveTrackStates(h).byId.v1.includedInEdit, false);
  assert.equal(deriveTrackStates(h).byId.v1.includedInRender, false);
  let l = toggleFlag(base(), 'v1', 'locked').state;
  assert.equal(deriveTrackStates(l).byId.v1.includedInEdit, false);
  assert.equal(deriveTrackStates(l).byId.v1.includedInRender, true);
  let m = toggleFlag(base(), 'a2', 'muted').state;
  assert.equal(deriveTrackStates(m).byId.a2.includedInEdit, true);
  assert.equal(deriveTrackStates(m).byId.a2.includedInRender, false);
});

test('높이/색상 클램프와 정규화', () => {
  const s = base();
  assert.equal(setHeight(s, 'v1', 10).state.tracks[0].height, HEIGHT_MIN);
  assert.equal(setHeight(s, 'v1', 999).state.tracks[0].height, HEIGHT_MAX);
  assert.equal(setHeight(s, 'v1', 77.6).state.tracks[0].height, 78);
  assert.equal(setHeight(s, 'v1', NaN).error, 'invalid_height');
  assert.equal(setHeight(s, 'v1', '100').error, 'invalid_height');
  assert.equal(setHeight(s, 'ghost', 60).error, 'track_not_found');
  assert.equal(setColor(s, 'a1', '#ABC').state.tracks[1].color, '#aabbcc');
  assert.equal(setColor(s, 'a1', '#FF00AA').state.tracks[1].color, '#ff00aa');
  assert.equal(setColor(s, 'a1', 'blue').error, 'invalid_color');
  assert.equal(setColor(s, 'a1', '#12345').error, 'invalid_color');
  assert.equal(setColor(s, 'ghost', '#fff').error, 'track_not_found');
});

test('순서 이동: 위/아래/지정 위치와 경계', () => {
  const s = base();
  assert.deepEqual(names(moveTrack(s, 'a2', 'up').state), ['v1', 'a2', 'a1', 't1']);
  assert.deepEqual(names(moveTrack(s, 'v1', 'down').state), ['a1', 'v1', 'a2', 't1']);
  assert.deepEqual(names(moveTrack(s, 'v1', 'up').state), ['v1', 'a1', 'a2', 't1']);
  assert.deepEqual(names(moveTrack(s, 't1', 'down').state), ['v1', 'a1', 'a2', 't1']);
  assert.deepEqual(names(moveTrack(s, 't1', 0).state), ['t1', 'v1', 'a1', 'a2']);
  assert.deepEqual(names(moveTrack(s, 'v1', 3).state), ['a1', 'a2', 't1', 'v1']);
  assert.equal(moveTrack(s, 'v1', 4).error, 'out_of_range');
  assert.equal(moveTrack(s, 'v1', -1).error, 'out_of_range');
  assert.equal(moveTrack(s, 'v1', 'left').error, 'invalid_target');
  assert.equal(moveTrack(s, 'ghost', 'up').error, 'track_not_found');
  assert.deepEqual(names(s), ['v1', 'a1', 'a2', 't1']); // 불변성
});

test('삭제 시 솔로 상태 정리 및 없는 트랙 거부', () => {
  let s = toggleFlag(base(), 'a1', 'solo').state;
  assert.equal(deriveTrackStates(s).byId.a2.effectiveMuted, true);
  const r = removeTrack(s, 'a1');
  assert.equal(r.ok, true);
  assert.deepEqual(names(r.state), ['v1', 'a2', 't1']);
  const d = deriveTrackStates(r.state);
  assert.equal(d.soloActive, false);
  assert.deepEqual(d.soloIds, []);
  assert.equal(d.byId.a2.effectiveMuted, false);
  assert.equal(removeTrack(s, 'ghost').error, 'track_not_found');
  assert.equal(r.undo.op, 'remove');
  assert.equal(r.undo.index, 1);
  const restored = applyUndo(r.state, r.undo).state;
  assert.deepEqual(restored, s);
});

test('addTrack 및 추가/이름/토글/높이/색상/이동 역연산', () => {
  const s = base();
  const added = addTrack(s, { id: 'v2', type: 'video' });
  assert.equal(added.ok, true);
  assert.deepEqual(applyUndo(added.state, added.undo).state, s);
  assert.equal(addTrack(s, { id: 'v1', type: 'video' }).error, 'duplicate_id');
  const ops = [
    renameTrack(s, 'a1', '새 이름'), toggleFlag(s, 'a1', 'muted'),
    setHeight(s, 'v1', 120), setColor(s, 'a1', '#112233'), moveTrack(s, 't1', 1),
  ];
  for (const r of ops) {
    assert.equal(r.ok, true);
    assert.ok(r.undo && r.undo.op, 'undo 정보 존재');
    const back = applyUndo(r.state, r.undo);
    assert.equal(back.ok, true);
    assert.deepEqual(back.state, s, `역연산 ${r.undo.op}`);
  }
  const noop = renameTrack(s, 'a1', 'Audio 1');
  assert.equal(noop.undo, null);
  assert.deepEqual(noop.state, s);
  assert.equal(applyUndo(s, null).error, 'invalid_undo');
  assert.equal(applyUndo(s, { op: 'rename', id: 'ghost', from: 'x' }).error, 'track_not_found');
  assert.equal(applyUndo(s, { op: 'toggle', id: 'a1', flag: 'nope', from: true }).error, 'unknown_flag');
  assert.equal(applyUndo(s, { op: 'zap', id: 'a1' }).error, 'unknown_undo');
  assert.equal(applyUndo(s, { op: 'remove', track: { id: 'v1' }, index: 0 }).error, 'duplicate_id');
});

test('직렬화/역직렬화 왕복 및 오류', () => {
  let s = base();
  s = setColor(setHeight(toggleFlag(s, 'a1', 'solo').state, 'v1', 130).state, 'a2', '#0f0').state;
  const json = serializeState(s);
  const back = deserializeState(json);
  assert.equal(back.ok, true);
  assert.deepEqual(back.state, s);
  assert.deepEqual(serializeState(back.state), json);
  assert.equal(deserializeState('{bad').error, 'invalid_json');
  assert.equal(deserializeState('{"version":1}').error, 'invalid_payload');
  assert.equal(deserializeState('null').error, 'invalid_payload');
  assert.equal(deserializeState('{"tracks":[{"id":"a","type":"nope"}]}').error, 'invalid_type');
});

test('초기화와 되돌리기', () => {
  const s = toggleFlag(base(), 'a2', 'solo').state;
  const r = resetState(s);
  assert.equal(r.ok, true);
  assert.deepEqual(r.state, { tracks: [] });
  assert.equal(deriveTrackStates(r.state).soloActive, false);
  assert.deepEqual(applyUndo(r.state, r.undo).state, s);
  assert.deepEqual(resetState({ tracks: [] }).state, { tracks: [] });
});
