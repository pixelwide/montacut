import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KeymapError, RESERVED_KEYS, normalizeCombo, captureCombo, comboToDisplay,
  createKeymapState, getEffectiveCombo, listBindings, findConflicts, getConflict,
  bindKey, unbindKey, restoreDefault, resetCategory, resetAll,
  searchBindings, serializeKeymap, deserializeKeymap,
} from '../src/modules/shortcut-keymap-ui.mjs';

const COMMANDS = [
  { id: 'cut.split', label: '구간 나누기', category: '편집', defaultCombo: 'Ctrl+Shift+K' },
  { id: 'cut.trim', label: '앞뒤 자르기', category: '편집', defaultCombo: 'Ctrl+Shift+T' },
  { id: 'play.toggle', label: '재생/일시정지', category: '재생', defaultCombo: 'Space' },
  { id: 'play.next', label: '다음 구간', category: '재생', defaultCombo: 'Ctrl+ArrowRight' },
  { id: 'export.video', label: '영상 내보내기', category: '내보내기', defaultCombo: null },
];
const base = () => createKeymapState(COMMANDS);

function throwsCode(fn, code) {
  assert.throws(fn, (e) => e instanceof KeymapError && e.code === code);
}

test('빈 키맵 생성 허용', () => {
  const s = createKeymapState();
  assert.deepEqual(s.commands, []);
  assert.deepEqual(s.overrides, {});
  assert.deepEqual(findConflicts(s), []);
  assert.deepEqual(searchBindings(s), []);
});

test('중복 명령 id 거부', () => {
  throwsCode(() => createKeymapState([
    { id: 'a', label: 'A', category: 'c' },
    { id: 'a', label: 'B', category: 'c' },
  ]), 'DUPLICATE_COMMAND_ID');
});

test('키 조합 정규화: 수식키 순서·대소문자 통일', () => {
  assert.equal(normalizeCombo('Shift+Ctrl+K'), 'ctrl+shift+k');
  assert.equal(normalizeCombo('META+ALT+CTRL+SHIFT+J'), 'ctrl+alt+shift+meta+j');
  assert.equal(normalizeCombo(' control + k '), 'ctrl+k');
  assert.equal(normalizeCombo({ modifiers: ['Shift', 'Ctrl'], key: 'K' }), 'ctrl+shift+k');
  assert.equal(normalizeCombo('Ctrl+Ctrl+K'), 'ctrl+k');
  assert.equal(normalizeCombo('cmd+arrowright'), 'meta+arrowright');
  assert.equal(normalizeCombo('esc'), 'escape');
});

test('캡처 검증: 수식키만 거부', () => {
  throwsCode(() => captureCombo('Ctrl'), 'MODIFIER_ONLY');
  throwsCode(() => captureCombo('Ctrl+Shift'), 'MODIFIER_ONLY');
  throwsCode(() => captureCombo({ modifiers: ['ctrl'], key: '' }), 'MODIFIER_ONLY');
  throwsCode(() => captureCombo(''), 'MODIFIER_ONLY');
});

test('캡처 검증: 예약 키 거부', () => {
  for (const k of RESERVED_KEYS) {
    assert.throws(() => captureCombo(`Ctrl+${k}`),
      (e) => e instanceof KeymapError && ['RESERVED_KEY', 'MODIFIER_ONLY'].includes(e.code));
  }
});

test('캡처 검증: 잘못된 형식·알 수 없는 키 거부', () => {
  throwsCode(() => captureCombo('Ctrl+'), 'INVALID_COMBO');
  throwsCode(() => captureCombo('Ctrl+K+J'), 'INVALID_COMBO');
  throwsCode(() => captureCombo('Hyper+K'), 'INVALID_COMBO');
  throwsCode(() => captureCombo('Ctrl+banana'), 'INVALID_KEY');
  throwsCode(() => captureCombo(42), 'INVALID_COMBO');
});

test('표시 문자열 변환', () => {
  assert.equal(comboToDisplay('ctrl+shift+k'), 'Ctrl+Shift+K');
  assert.equal(comboToDisplay('meta+arrowright'), 'Meta+ArrowRight');
  assert.equal(comboToDisplay('f5'), 'F5');
  assert.equal(comboToDisplay('space'), 'Space');
});

test('기본값/사용자값 구분 및 유효 조합 조회', () => {
  const s = base();
  assert.equal(getEffectiveCombo(s, 'cut.split'), 'ctrl+shift+k');
  assert.equal(listBindings(s).find((b) => b.id === 'export.video').source, 'unbound');
  const s2 = bindKey(s, 'play.toggle', 'Ctrl+P');
  assert.equal(getEffectiveCombo(s2, 'play.toggle'), 'ctrl+p');
  assert.equal(listBindings(s2).find((b) => b.id === 'play.toggle').source, 'user');
});

test('알 수 없는 명령 참조 거부', () => {
  const s = base();
  for (const fn of [
    () => getEffectiveCombo(s, 'nope'),
    () => bindKey(s, 'nope', 'ctrl+k'),
    () => unbindKey(s, 'nope'),
    () => restoreDefault(s, 'nope'),
    () => getConflict(s, 'nope', 'ctrl+k'),
  ]) throwsCode(fn, 'UNKNOWN_COMMAND');
});

test('바인딩/해제/기본값 복원', () => {
  let s = base();
  s = bindKey(s, 'export.video', 'Ctrl+E');
  assert.equal(getEffectiveCombo(s, 'export.video'), 'ctrl+e');
  s = unbindKey(s, 'play.toggle');
  assert.equal(getEffectiveCombo(s, 'play.toggle'), null);
  s = restoreDefault(s, 'play.toggle');
  assert.equal(getEffectiveCombo(s, 'play.toggle'), 'space');
  s = restoreDefault(s, 'export.video');
  assert.equal(getEffectiveCombo(s, 'export.video'), null);
});

test('변경 없음 시 같은 객체 반환', () => {
  const s = base();
  assert.equal(bindKey(s, 'cut.split', 'Ctrl+Shift+K'), s);
  assert.equal(restoreDefault(s, 'cut.split'), s);
  assert.equal(unbindKey(s, 'export.video'), s);
  assert.equal(resetCategory(s, '내보내기'), s);
  assert.equal(resetAll(s), s);
  const s2 = bindKey(s, 'play.toggle', 'Ctrl+P');
  assert.equal(bindKey(s2, 'play.toggle', 'ctrl+p'), s2);
  const s3 = unbindKey(s, 'play.toggle');
  assert.equal(unbindKey(s3, 'play.toggle'), s3);
  const s4 = resetAll(s3);
  assert.deepEqual(s4.overrides, {});
  assert.equal(resetAll(s4), s4);
});

test('카테고리별 초기화는 해당 카테고리만 되돌림', () => {
  let s = base();
  s = bindKey(s, 'cut.split', 'Ctrl+1');
  s = bindKey(s, 'cut.trim', 'Ctrl+2');
  s = bindKey(s, 'play.toggle', 'Ctrl+3');
  const s2 = resetCategory(s, '편집');
  assert.equal(getEffectiveCombo(s2, 'cut.split'), 'ctrl+shift+k');
  assert.equal(getEffectiveCombo(s2, 'cut.trim'), 'ctrl+shift+t');
  assert.equal(getEffectiveCombo(s2, 'play.toggle'), 'ctrl+3');
  throwsCode(() => resetCategory(s, ''), 'INVALID_CATEGORY');
});

test('충돌 감지: 기본값·사용자값 중복 모두 탐지', () => {
  const s = base();
  assert.deepEqual(findConflicts(s), []);
  const c = getConflict(s, 'play.next', 'ctrl+shift+k');
  assert.deepEqual(c.commandIds, ['cut.split']);
  const s2 = bindKey(s, 'play.next', 'Ctrl+Shift+K', { policy: 'overwrite' });
  const conflicts = findConflicts(s2);
  assert.deepEqual(conflicts, []);
  assert.equal(getEffectiveCombo(s2, 'cut.split'), null);
  assert.equal(getEffectiveCombo(s2, 'play.next'), 'ctrl+shift+k');
});

test('충돌 해결: 덮어쓰기는 기본값 명령도 미바인딩', () => {
  let s = base();
  s = bindKey(s, 'play.next', 'Space', { policy: 'overwrite' });
  assert.equal(getEffectiveCombo(s, 'play.toggle'), null);
  assert.deepEqual(findConflicts(s), []);
});

test('충돌 해결: 교환', () => {
  let s = base();
  s = bindKey(s, 'cut.trim', 'Space', { policy: 'swap' });
  assert.equal(getEffectiveCombo(s, 'cut.trim'), 'space');
  assert.equal(getEffectiveCombo(s, 'play.toggle'), 'ctrl+shift+t');
  assert.deepEqual(findConflicts(s), []);
  // 기본값과 교환 후 기본값 복원 가능
  s = restoreDefault(s, 'play.toggle');
  assert.equal(getEffectiveCombo(s, 'play.toggle'), 'space');
});

test('충돌 해결: 교환 시 대상이 미바인딩이면 상대도 미바인딩', () => {
  const s = bindKey(base(), 'export.video', 'Space', { policy: 'swap' });
  assert.equal(getEffectiveCombo(s, 'export.video'), 'space');
  assert.equal(getEffectiveCombo(s, 'play.toggle'), null);
});

test('충돌 해결: 교환 대상이 여러 개면 거부', () => {
  const s = createKeymapState([
    { id: 'a', label: 'A', category: 'c', defaultCombo: 'Ctrl+K' },
    { id: 'b', label: 'B', category: 'c', defaultCombo: 'Ctrl+K' },
    { id: 'c', label: 'C', category: 'c', defaultCombo: null },
  ]);
  throwsCode(() => bindKey(s, 'c', 'ctrl+k', { policy: 'swap' }), 'AMBIGUOUS_SWAP');
  assert.equal(bindKey(s, 'c', 'ctrl+k', { policy: 'overwrite' }).overrides.c, 'ctrl+k');
});

test('충돌 해결: 취소는 상태 유지', () => {
  const s = base();
  assert.equal(bindKey(s, 'play.next', 'Space', { policy: 'cancel' }), s);
  throwsCode(() => bindKey(s, 'play.next', 'Space', { policy: 'merge' }), 'INVALID_POLICY');
});

test('충돌 없는 바인딩은 정책과 무관하게 적용', () => {
  for (const policy of ['overwrite', 'swap', 'cancel']) {
    const s = bindKey(base(), 'export.video', 'Ctrl+E', { policy });
    assert.equal(getEffectiveCombo(s, 'export.video'), 'ctrl+e');
  }
});

test('검색: 명령명·id·키 조합 문자열', () => {
  const s = base();
  assert.deepEqual(searchBindings(s, { query: '구간' }).map((b) => b.id), ['cut.split', 'play.next']);
  assert.deepEqual(searchBindings(s, { query: 'export' }).map((b) => b.id), ['export.video']);
  assert.deepEqual(searchBindings(s, { query: 'Ctrl+Shift' }).map((b) => b.id), ['cut.split', 'cut.trim']);
  assert.deepEqual(searchBindings(s, { query: 'ctrl+arrowright' }).map((b) => b.id), ['play.next']);
  assert.deepEqual(searchBindings(s, { query: 'Ctrl+K' }), []);
});

test('필터: 카테고리·미바인딩만·복합', () => {
  const s = base();
  assert.deepEqual(searchBindings(s, { category: '편집' }).map((b) => b.id), ['cut.split', 'cut.trim']);
  assert.deepEqual(searchBindings(s, { unboundOnly: true }).map((b) => b.id), ['export.video']);
  const s2 = unbindKey(s, 'play.toggle');
  assert.deepEqual(searchBindings(s2, { category: '재생', unboundOnly: true }).map((b) => b.id), ['play.toggle']);
  assert.deepEqual(searchBindings(s, { query: '영상', unboundOnly: true }).map((b) => b.id), ['export.video']);
});

test('직렬화/역직렬화 왕복', () => {
  let s = base();
  s = bindKey(s, 'cut.split', 'Ctrl+1');
  s = unbindKey(s, 'play.toggle');
  s = bindKey(s, 'export.video', 'Ctrl+E');
  const json = serializeKeymap(s);
  const restored = deserializeKeymap(json);
  assert.deepEqual(restored, s);
  assert.deepEqual(deserializeKeymap(JSON.parse(json)), s);
  assert.equal(serializeKeymap(restored), json);
});

test('역직렬화: 알 수 없는 필드·버전·참조 거부', () => {
  const json = JSON.parse(serializeKeymap(base()));
  throwsCode(() => deserializeKeymap({ ...json, extra: 1 }), 'UNKNOWN_FIELD');
  throwsCode(() => deserializeKeymap({ ...json, version: 2 }), 'INVALID_SERIALIZATION');
  throwsCode(() => deserializeKeymap({
    ...json,
    commands: [{ ...json.commands[0], color: 'red' }],
  }), 'UNKNOWN_FIELD');
  throwsCode(() => deserializeKeymap({ ...json, overrides: { ghost: 'ctrl+k' } }), 'UNKNOWN_COMMAND');
  throwsCode(() => deserializeKeymap({ ...json, overrides: { 'cut.split': 'Ctrl' } }), 'MODIFIER_ONLY');
  throwsCode(() => deserializeKeymap('{bad'), 'INVALID_SERIALIZATION');
});

test('경계: 기본값 중복이 있는 키맵도 생성·충돌 보고 가능', () => {
  const s = createKeymapState([
    { id: 'a', label: 'A', category: 'c', defaultCombo: 'Ctrl+K' },
    { id: 'b', label: 'B', category: 'c', defaultCombo: 'Control+K' },
  ]);
  assert.deepEqual(findConflicts(s), [{ combo: 'ctrl+k', commandIds: ['a', 'b'] }]);
});

test('상태 불변성: 연산이 원본을 변경하지 않음', () => {
  const s = base();
  const snapshot = JSON.stringify(s);
  bindKey(s, 'cut.split', 'Ctrl+9');
  unbindKey(s, 'play.toggle');
  resetCategory(s, '편집');
  assert.equal(JSON.stringify(s), snapshot);
});
