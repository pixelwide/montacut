import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createTextEditSession,
  normalizeText,
  toText,
} from '../src/modules/text-edit-session.mjs';

function make(opts = {}) {
  return createTextEditSession({ text: 'hello world', ...opts });
}

test('초기 상태: active, dirty=false, 캐럿은 텍스트 끝', () => {
  const s = make();
  const st = s.getState();
  assert.equal(st.active, true);
  assert.equal(st.dirty, false);
  assert.equal(st.text, 'hello world');
  assert.equal(st.selectionStart, 11);
  assert.equal(st.selectionEnd, 11);
  assert.equal(st.composing, false);
  assert.equal(s.dirty, false);
  assert.equal(s.active, true);
});

test('normalizeText / toText 줄바꿈 정규화', () => {
  assert.equal(normalizeText('a\r\nb\rc'), 'a\nb\nc');
  assert.equal(toText('a\nb', '\r\n'), 'a\r\nb');
});

test('start 로 새 세션 시작 시 원본/히스토리 초기화', () => {
  const s = make();
  s.insertText('!');
  s.start({ text: 'next\r\ntext' });
  const st = s.getState();
  assert.equal(st.active, true);
  assert.equal(st.text, 'next\ntext');
  assert.equal(st.originalText, 'next\ntext');
  assert.equal(st.dirty, false);
  assert.equal(st.canUndo, false);
  assert.equal(st.selectionStart, st.text.length);
});

test('insertText: 캐럿 위치 삽입 및 dirty 판정', () => {
  const s = make({ text: 'ab' });
  s.setCaret(1);
  const r = s.insertText('XY');
  assert.equal(r.ok, true);
  assert.equal(r.changed, true);
  assert.equal(s.text, 'aXYb');
  assert.equal(s.selectionStart, 3);
  assert.equal(s.dirty, true);
});

test('insertText: 선택 영역 교체', () => {
  const s = make({ text: 'hello world' });
  s.setSelection(6, 11);
  s.insertText('there');
  assert.equal(s.text, 'hello there');
  assert.equal(s.selectionStart, 11);
  assert.equal(s.selectionEnd, 11);
});

test('insertText: CRLF 입력을 LF 로 정규화', () => {
  const s = make({ text: '' });
  s.insertText('a\r\nb\rc');
  assert.equal(s.text, 'a\nb\nc');
});

test('maxLength: 삽입 길이 제한 및 truncated 플래그', () => {
  const s = make({ text: 'abc', maxLength: 5 });
  const r = s.insertText('12345');
  assert.equal(s.text, 'abc12');
  assert.equal(r.inserted, '12');
  assert.equal(r.truncated, true);
});

test('maxLength: 선택 교체 시 남은 공간만큼만 허용', () => {
  const s = make({ text: 'abcdef', maxLength: 6 });
  s.setSelection(1, 5); // 'bcde' 제거 -> 2자 확보
  const r = s.insertText('WXYZ');
  assert.equal(s.text, 'aWXYZf');
  assert.equal(r.truncated, false);
  const r2 = s.insertText('Q'); // 선택 없음, 가득 참
  assert.equal(r2.changed, false);
});

test('maxLength: 이미 가득 찬 상태에서 선택 없는 삽입은 변경 없음', () => {
  const s = make({ text: 'abc', maxLength: 3 });
  s.setCaret(1);
  const r = s.insertText('Z');
  assert.equal(r.ok, true);
  assert.equal(r.changed, false);
  assert.equal(s.text, 'abc');
});

test('maxLength: 서로게이트 쌍을 자르지 않는다', () => {
  const s = make({ text: '', maxLength: 1 });
  s.insertText('😀');
  // 😀 는 UTF-16 2단위라 1 제한에는 들어가지 못하지만 깨진 서로게이트가 남지 않는다
  assert.equal(s.text, '');
});

test('commit: 변경 여부 반환, dirty 해제, 세션 종료', () => {
  const s = make();
  s.insertText('!');
  const r = s.commit();
  assert.equal(r.ok, true);
  assert.equal(r.changed, true);
  assert.equal(r.dirty, false);
  assert.equal(s.active, false);
  assert.equal(s.dirty, false);
  assert.equal(s.originalText, 'hello world!');
});

test('commit: 변경 없이 확정하면 changed=false', () => {
  const s = make();
  const r = s.commit();
  assert.equal(r.ok, true);
  assert.equal(r.changed, false);
});

test('commit: 비활성 세션은 실패', () => {
  const s = make();
  s.commit();
  const r = s.commit();
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'inactive');
});

test('cancel: 원본 복원 및 세션 종료', () => {
  const s = make();
  s.setText('changed');
  const r = s.cancel();
  assert.equal(r.ok, true);
  assert.equal(r.changed, true);
  assert.equal(s.text, 'hello world');
  assert.equal(s.originalText, 'hello world');
  assert.equal(s.active, false);
  assert.equal(s.dirty, false);
});

test('cancel: 비활성 세션은 실패', () => {
  const s = make();
  s.cancel();
  assert.equal(s.cancel().reason, 'inactive');
});

test('restoreOriginal: 세션 유지한 채 원본 복원, undo 가능', () => {
  const s = make();
  s.insertText('!!');
  const r = s.restoreOriginal();
  assert.equal(r.ok, true);
  assert.equal(r.changed, true);
  assert.equal(s.text, 'hello world');
  assert.equal(s.active, true);
  assert.equal(s.dirty, false);
  assert.equal(s.undo().ok, true);
  assert.equal(s.text, 'hello world!!');
});

test('allowEmpty=false: 빈 텍스트 확정 거부 후 세션 유지', () => {
  const s = make({ text: 'a', allowEmpty: false });
  s.selectAll();
  s.deleteSelection();
  assert.equal(s.text, '');
  const r = s.commit();
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'empty');
  assert.equal(s.active, true);
  s.insertText('b');
  assert.equal(s.commit().ok, true);
});

test('allowEmpty=true(기본): 빈 텍스트 확정 허용', () => {
  const s = make({ text: 'a' });
  s.selectAll();
  s.deleteSelection();
  const r = s.commit();
  assert.equal(r.ok, true);
  assert.equal(r.text, '');
});

test('move: 문자 단위 좌우 이동', () => {
  const s = make({ text: 'abc' });
  s.setCaret(1);
  s.move('right', 'char');
  assert.equal(s.selectionStart, 2);
  s.move('left', 'char');
  assert.equal(s.selectionStart, 1);
  s.move('left', 'char');
  s.move('left', 'char');
  assert.equal(s.selectionStart, 0);
  s.move('right', 'char');
  assert.equal(s.selectionStart, 1);
});

test('move: 문자 단위 서로게이트/이모지 경계', () => {
  const s = make({ text: 'a😀b' });
  s.setCaret(0);
  s.move('right', 'char');
  assert.equal(s.selectionStart, 1);
  s.move('right', 'char');
  assert.equal(s.selectionStart, 3); // 😀(2단위) 건너뜀
  s.move('left', 'char');
  assert.equal(s.selectionStart, 1);
});

test('move: extend 로 선택 범위 확장/축소', () => {
  const s = make({ text: 'abcdef' });
  s.setCaret(2);
  s.move('right', 'char', { extend: true });
  s.move('right', 'char', { extend: true });
  assert.equal(s.selectionStart, 2);
  assert.equal(s.selectionEnd, 4);
  assert.equal(s.focus, 4);
  s.move('left', 'char', { extend: true });
  assert.equal(s.selectionStart, 2);
  assert.equal(s.selectionEnd, 3);
});

test('move: 선택 상태에서 extend 없이 이동하면 경계로 축소', () => {
  const s = make({ text: 'abcdef' });
  s.setSelection(2, 5);
  s.move('left', 'char');
  assert.equal(s.selectionStart, 2);
  assert.equal(s.selectionEnd, 2);
  s.setSelection(2, 5);
  s.move('right', 'char');
  assert.equal(s.selectionStart, 5);
  assert.equal(s.selectionEnd, 5);
});

test('move: 단어 단위 이동(공백/구두점 포함)', () => {
  const s = make({ text: 'foo bar-baz' });
  s.setCaret(0);
  s.move('right', 'word');
  assert.equal(s.selectionStart, 3); // foo 끝
  s.move('right', 'word');
  assert.equal(s.selectionStart, 7); // bar 끝
  s.move('right', 'word');
  assert.equal(s.selectionStart, 11); // baz 끝
  s.move('left', 'word');
  assert.equal(s.selectionStart, 8); // baz 시작
  s.move('left', 'word');
  assert.equal(s.selectionStart, 4); // bar 시작
  s.move('left', 'word');
  assert.equal(s.selectionStart, 0);
});

test('move: 줄 단위 좌우는 줄 시작/끝으로 이동', () => {
  const s = make({ text: 'one\ntwo\nthree' });
  s.setCaret(5); // 'two' 안 (t|wo)
  s.move('left', 'line');
  assert.equal(s.selectionStart, 4);
  s.move('right', 'line');
  assert.equal(s.selectionStart, 7);
});

test('move: 위/아래 줄 이동은 열을 유지하고 줄 길이에 맞춰 클램프', () => {
  const s = make({ text: 'abcdef\nxy\n123456' });
  s.setCaret(4); // 첫 줄 열 4
  s.move('down', 'line');
  assert.equal(s.selectionStart, 9); // 둘째 줄 끝(열 2)으로 클램프
  s.move('down', 'line');
  assert.equal(s.selectionStart, 12); // 셋째 줄 시작 + 2
  s.move('up', 'line');
  assert.equal(s.selectionStart, 9);
  s.move('up', 'line');
  assert.equal(s.selectionStart, 2); // 열 2 유지(줄 길이 6 이내)
  s.move('up', 'line');
  assert.equal(s.selectionStart, 0);
});

test('move: 위/아래 이동도 extend 지원', () => {
  const s = make({ text: 'abc\ndef' });
  s.setCaret(1);
  s.move('down', 'line', { extend: true });
  assert.equal(s.anchor, 1);
  assert.equal(s.focus, 5);
  assert.equal(s.selectionStart, 1);
  assert.equal(s.selectionEnd, 5);
});

test('move: 잘못된 방향은 실패', () => {
  const s = make();
  assert.equal(s.move('sideways').reason, 'invalid-direction');
});

test('insertNewline: 줄바꿈 삽입', () => {
  const s = make({ text: 'ab' });
  s.setCaret(1);
  s.insertNewline();
  assert.equal(s.text, 'a\nb');
  assert.equal(s.selectionStart, 2);
});

test('deleteSelection: 선택 영역 삭제 및 캐럿 위치', () => {
  const s = make({ text: 'abcdef' });
  s.setSelection(1, 4);
  const r = s.deleteSelection();
  assert.equal(r.changed, true);
  assert.equal(s.text, 'aef');
  assert.equal(s.selectionStart, 1);
});

test('deleteSelection: 선택 없으면 변경 없음', () => {
  const s = make({ text: 'abc' });
  s.setCaret(2);
  const r = s.deleteSelection();
  assert.equal(r.changed, false);
  assert.equal(s.text, 'abc');
});

test('deleteBackward: 문자 단위 삭제(이모지 포함)', () => {
  const s = make({ text: 'a😀b' });
  s.setCaret(3);
  s.deleteBackward('char');
  assert.equal(s.text, 'ab');
  assert.equal(s.selectionStart, 1);
  s.deleteBackward('char');
  assert.equal(s.text, 'b');
  assert.equal(s.selectionStart, 0);
  s.deleteBackward('char');
  assert.equal(s.text, 'b');
});

test('deleteBackward: 선택 있으면 선택 삭제 우선', () => {
  const s = make({ text: 'abcdef' });
  s.setSelection(2, 4);
  s.deleteBackward('word');
  assert.equal(s.text, 'abef');
  assert.equal(s.selectionStart, 2);
});

test('deleteBackward: 단어 단위 삭제', () => {
  const s = make({ text: 'foo bar' });
  s.setCaret(7);
  s.deleteBackward('word');
  assert.equal(s.text, 'foo ');
  assert.equal(s.selectionStart, 4);
  s.deleteBackward('word');
  assert.equal(s.text, '');
});

test('deleteBackward: 줄 단위 삭제(줄 시작이면 앞 줄바꿈 제거)', () => {
  const s = make({ text: 'one\ntwo' });
  s.setCaret(7); // 'two' 끝
  s.deleteBackward('line');
  assert.equal(s.text, 'one\n');
  assert.equal(s.selectionStart, 4);
  s.deleteBackward('line');
  assert.equal(s.text, 'one');
  assert.equal(s.selectionStart, 3);
});

test('deleteForward: 문자/단어/줄 단위 삭제', () => {
  const s = make({ text: 'foo bar\nbaz' });
  s.setCaret(0);
  s.deleteForward('char');
  assert.equal(s.text, 'oo bar\nbaz');
  s.deleteForward('word');
  assert.equal(s.text, ' bar\nbaz');
  s.setCaret(1);
  s.deleteForward('word');
  assert.equal(s.text, ' \nbaz');
  s.setCaret(1);
  s.deleteForward('line');
  assert.equal(s.text, ' baz');
});

test('deleteForward: 선택 있으면 선택 삭제, 끝에서는 무변경', () => {
  const s = make({ text: 'abc' });
  s.setSelection(0, 1);
  s.deleteForward('char');
  assert.equal(s.text, 'bc');
  s.setCaret(2);
  const r = s.deleteForward('char');
  assert.equal(r.changed, false);
  assert.equal(s.text, 'bc');
});

test('setText: 전체 교체, 정규화, 캐럿 끝, 히스토리 기록', () => {
  const s = make({ text: 'old' });
  const r = s.setText('a\r\nb');
  assert.equal(r.changed, true);
  assert.equal(s.text, 'a\nb');
  assert.equal(s.selectionStart, 3);
  assert.equal(s.undo().text, 'old');
});

test('setSelection/setCaret/selectAll: 범위 클램프 및 정렬', () => {
  const s = make({ text: 'abc' });
  s.setSelection(2, 0);
  assert.equal(s.selectionStart, 0);
  assert.equal(s.selectionEnd, 2);
  s.setSelection(-5, 99);
  assert.equal(s.selectionStart, 0);
  assert.equal(s.selectionEnd, 3);
  s.setCaret(99);
  assert.equal(s.selectionStart, 3);
  s.selectAll();
  assert.equal(s.selectionStart, 0);
  assert.equal(s.selectionEnd, 3);
});

test('undo/redo: 텍스트와 선택 복원, redo 스택 초기화', () => {
  const s = make({ text: 'abc' });
  s.setCaret(3);
  s.insertText('d');
  s.insertText('e');
  assert.equal(s.text, 'abcde');
  assert.equal(s.undo().text, 'abcd');
  assert.equal(s.selectionStart, 4);
  assert.equal(s.undo().text, 'abc');
  assert.equal(s.selectionStart, 3);
  assert.equal(s.redo().text, 'abcd');
  assert.equal(s.redo().text, 'abcde');
  assert.equal(s.redo().changed, false);
  s.undo();
  s.insertText('X');
  assert.equal(s.text, 'abcdX');
  assert.equal(s.redo().changed, false);
});

test('undo 스택 상한(historyLimit) 준수', () => {
  const s = make({ text: '', historyLimit: 3 });
  for (let i = 0; i < 5; i += 1) s.insertText(String(i));
  assert.equal(s.text, '01234');
  assert.equal(s.getState().undoDepth, 3);
  s.undo();
  s.undo();
  s.undo();
  assert.equal(s.text, '01');
  assert.equal(s.undo().changed, false);
});

test('historyLimit=0 이면 undo/redo 불가', () => {
  const s = make({ text: '', historyLimit: 0 });
  s.insertText('a');
  assert.equal(s.getState().canUndo, false);
  assert.equal(s.undo().changed, false);
  assert.equal(s.text, 'a');
});

test('선택 이동은 undo 스택에 쌓이지 않는다', () => {
  const s = make({ text: 'abcdef' });
  s.setCaret(0);
  s.move('right', 'char');
  s.move('right', 'word');
  s.setSelection(1, 3);
  assert.equal(s.getState().undoDepth, 0);
});

test('composition: 시작→업데이트→확정이 한 번의 undo 단계가 된다', () => {
  const s = make({ text: 'ab' });
  s.setCaret(1);
  s.compositionStart();
  s.compositionUpdate('ㅎ');
  s.compositionUpdate('하');
  assert.equal(s.text, 'a하b');
  assert.equal(s.composing, true);
  assert.equal(s.selectionStart, 2);
  const r = s.compositionEnd('한');
  assert.equal(r.ok, true);
  assert.equal(r.changed, true);
  assert.equal(s.text, 'a한b');
  assert.equal(s.composing, false);
  assert.equal(s.getState().undoDepth, 1);
  s.undo();
  assert.equal(s.text, 'ab');
  assert.equal(s.selectionStart, 1);
  assert.equal(s.selectionEnd, 1);
});

test('composition: 선택 영역 위 조합은 선택을 교체', () => {
  const s = make({ text: 'hello' });
  s.setSelection(1, 4);
  s.compositionStart();
  s.compositionUpdate('가');
  s.compositionEnd();
  assert.equal(s.text, 'h가o');
  assert.equal(s.selectionStart, 2);
});

test('composition: 변경이 원본과 같으면 히스토리에 남지 않는다', () => {
  const s = make({ text: 'ab' });
  s.setCaret(1);
  s.compositionStart();
  s.compositionUpdate('X');
  s.compositionUpdate('');
  s.compositionEnd();
  assert.equal(s.text, 'ab');
  assert.equal(s.getState().undoDepth, 0);
});

test('composition: compositionCancel 은 조합 전 텍스트/선택 복원', () => {
  const s = make({ text: 'ab' });
  s.setCaret(1);
  s.compositionStart();
  s.compositionUpdate('하');
  const r = s.compositionCancel();
  assert.equal(r.ok, true);
  assert.equal(s.text, 'ab');
  assert.equal(s.selectionStart, 1);
  assert.equal(s.composing, false);
  assert.equal(s.getState().undoDepth, 0);
});

test('composition: 최대 길이 제한이 조합 텍스트에도 적용', () => {
  const s = make({ text: 'ab', maxLength: 4 });
  s.setCaret(2);
  s.compositionStart();
  const r = s.compositionUpdate('가나다라');
  assert.equal(s.text, 'ab가나');
  assert.equal(r.truncated, true);
  s.compositionEnd();
  assert.equal(s.text, 'ab가나');
});

test('composition: 조합 중 commit/cancel 은 force 없이 거부된다', () => {
  const s = make({ text: 'ab' });
  s.compositionStart();
  s.compositionUpdate('가');
  assert.equal(s.commit().reason, 'composing');
  assert.equal(s.cancel().reason, 'composing');
  assert.equal(s.active, true);
  assert.equal(s.composing, true);
  assert.equal(s.text, 'ab가');
});

test('composition: force commit 은 조합을 확정하고 세션 종료', () => {
  const s = make({ text: 'ab' });
  s.compositionStart();
  s.compositionUpdate('가');
  const r = s.commit({ force: true });
  assert.equal(r.ok, true);
  assert.equal(r.changed, true);
  assert.equal(s.active, false);
  assert.equal(s.composing, false);
  assert.equal(s.originalText, 'ab가');
});

test('composition: force cancel 은 조합 중에도 원본 복원', () => {
  const s = make({ text: 'ab' });
  s.compositionStart();
  s.compositionUpdate('가');
  const r = s.cancel({ force: true });
  assert.equal(r.ok, true);
  assert.equal(s.text, 'ab');
  assert.equal(s.active, false);
  assert.equal(s.composing, false);
});

test('composition: 조합 중 삽입/삭제/undo 는 차단', () => {
  const s = make({ text: 'ab' });
  s.setCaret(2);
  s.insertText('X'); // undo 스택 1개
  s.compositionStart();
  s.compositionUpdate('가');
  assert.equal(s.insertText('Y').reason, 'composing');
  assert.equal(s.deleteBackward().reason, 'composing');
  assert.equal(s.deleteSelection().reason, 'composing');
  assert.equal(s.setText('z').reason, 'composing');
  assert.equal(s.undo().reason, 'composing');
  assert.equal(s.redo().reason, 'composing');
  assert.equal(s.text, 'abX가');
});

test('composition: 중복 compositionStart 는 already=true', () => {
  const s = make({ text: 'ab' });
  s.compositionStart();
  const r = s.compositionStart();
  assert.equal(r.ok, true);
  assert.equal(r.already, true);
});

test('composition: 조합 중이 아닐 때 update/end/cancel 은 실패', () => {
  const s = make();
  assert.equal(s.compositionUpdate('a').reason, 'not-composing');
  assert.equal(s.compositionEnd().reason, 'not-composing');
  assert.equal(s.compositionCancel().reason, 'not-composing');
});

test('handleKey: 조합 중 Enter/Escape 는 편집 종료로 새지 않는다', () => {
  const s = make({ text: 'ab' });
  s.compositionStart();
  s.compositionUpdate('가');
  const enter = s.handleKey({ key: 'Enter' });
  assert.equal(enter.handled, false);
  assert.equal(enter.guarded, true);
  assert.equal(enter.reason, 'composing');
  const esc = s.handleKey({ key: 'Escape' });
  assert.equal(esc.handled, false);
  assert.equal(esc.guarded, true);
  assert.equal(s.active, true);
  assert.equal(s.text, 'ab가');
});

test('handleKey: DOM isComposing/keyCode 229 플래그도 가드한다', () => {
  const s = make({ text: 'ab' });
  const r1 = s.handleKey({ key: 'Enter', isComposing: true });
  assert.equal(r1.handled, false);
  assert.equal(r1.guarded, true);
  const r2 = s.handleKey({ key: 'Escape', keyCode: 229 });
  assert.equal(r2.handled, false);
  assert.equal(r2.guarded, true);
  assert.equal(s.active, true);
});

test('handleKey: Enter 줄바꿈, Ctrl/Cmd+Enter 확정, Escape 취소', () => {
  const s = make({ text: 'ab' });
  s.setCaret(1);
  const nl = s.handleKey({ key: 'Enter' });
  assert.equal(nl.handled, true);
  assert.equal(nl.action, 'newline');
  assert.equal(s.text, 'a\nb');

  const cm = s.handleKey({ key: 'Enter', metaKey: true });
  assert.equal(cm.action, 'commit');
  assert.equal(s.active, false);
  assert.equal(s.originalText, 'a\nb');

  const s2 = make({ text: 'ab' });
  s2.insertText('X');
  const esc = s2.handleKey({ key: 'Escape' });
  assert.equal(esc.action, 'cancel');
  assert.equal(s2.active, false);
  assert.equal(s2.text, 'ab');
});

test('handleKey: 이동/선택/삭제/undo 단축키', () => {
  const s = make({ text: 'foo bar' });
  s.setCaret(0);
  s.handleKey({ key: 'ArrowRight', ctrlKey: true });
  assert.equal(s.selectionStart, 3);
  s.handleKey({ key: 'ArrowRight', shiftKey: true });
  assert.equal(s.selectionEnd, 4);
  s.handleKey({ key: 'a', metaKey: true });
  assert.equal(s.selectionStart, 0);
  assert.equal(s.selectionEnd, 7);
  s.handleKey({ key: 'Backspace' });
  assert.equal(s.text, '');
  s.handleKey({ key: 'z', ctrlKey: true });
  assert.equal(s.text, 'foo bar');
  s.handleKey({ key: 'z', ctrlKey: true, shiftKey: true });
  assert.equal(s.text, '');
  s.handleKey({ key: 'z', ctrlKey: true });
  assert.equal(s.text, 'foo bar');
  s.setCaret(0);
  s.handleKey({ key: 'Delete', ctrlKey: true });
  assert.equal(s.text, ' bar');
});

test('handleKey: Home/End 와 처리되지 않는 키', () => {
  const s = make({ text: 'one\ntwo' });
  s.setCaret(5);
  s.handleKey({ key: 'Home' });
  assert.equal(s.selectionStart, 4);
  s.handleKey({ key: 'End' });
  assert.equal(s.selectionStart, 7);
  const r = s.handleKey({ key: 'F5' });
  assert.equal(r.handled, false);
  assert.equal(r.reason, 'unhandled-key');
});

test('execute: 문자열/객체 명령 디스패치', () => {
  const s = createTextEditSession({ text: '' });
  assert.equal(s.execute({ type: 'insert', text: 'hello' }).text, 'hello');
  assert.equal(
    s.execute({ type: 'move', direction: 'left', unit: 'word' }).ok,
    true,
  );
  assert.equal(s.selectionStart, 0);
  assert.equal(s.execute({ type: 'select', start: 1, end: 4 }).ok, true);
  assert.equal(s.execute({ type: 'insert', text: 'a' }).text, 'hao');
  assert.equal(s.execute('newline').ok, true);
  assert.equal(s.text, 'ha\no');
  assert.equal(s.execute({ type: 'undo' }).text, 'hao');
  assert.equal(s.execute({ type: 'redo' }).text, 'ha\no');
  assert.equal(s.execute({ type: 'deleteBackward' }).text, 'hao');
  assert.equal(s.execute({ type: 'compositionStart' }).ok, true);
  assert.equal(
    s.execute({ type: 'compositionUpdate', text: '가' }).text,
    'ha가o',
  );
  assert.equal(s.execute({ type: 'compositionEnd' }).text, 'ha가o');
  assert.equal(
    s.execute({ type: 'key', key: 'Backspace' }).action,
    'deleteBackward',
  );
  const st = s.execute('getState');
  assert.equal(st.ok, true);
  assert.equal(st.state.text, 'hao');
  assert.equal(s.execute({ type: 'commit' }).ok, true);
});

test('execute: 잘못된/알 수 없는 명령', () => {
  const s = make();
  assert.equal(s.execute(null).reason, 'invalid-command');
  assert.equal(s.execute({}).reason, 'invalid-command');
  const r = s.execute({ type: 'explode' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'unknown-command');
});

test('비활성 세션에서 편집/이동 명령은 inactive 로 실패', () => {
  const s = make();
  s.commit();
  assert.equal(s.insertText('x').reason, 'inactive');
  assert.equal(s.deleteBackward().reason, 'inactive');
  assert.equal(s.move('left').reason, 'inactive');
  assert.equal(s.setSelection(0, 1).reason, 'inactive');
  assert.equal(s.compositionStart().reason, 'inactive');
  assert.equal(s.handleKey({ key: 'Enter' }).reason, 'inactive');
  assert.equal(s.text, 'hello world');
});

test('subscribe: 변경 시 스냅샷 전달, 해지 가능, 콜백 오류 격리', () => {
  const s = make({ text: 'ab' });
  const seen = [];
  const off = s.subscribe((st) => seen.push(st.text));
  s.subscribe(() => {
    throw new Error('ui boom');
  });
  s.insertText('c');
  s.move('left');
  off();
  const count = seen.length;
  s.insertText('d');
  assert.equal(count, 2);
  assert.deepEqual(seen, ['abc', 'abc']);
  assert.equal(s.text, 'abdc');
});

test('빈 텍스트 세션에서 이동/삭제는 안전하게 무변경', () => {
  const s = make({ text: '' });
  assert.equal(s.move('left', 'char').ok, true);
  assert.equal(s.move('right', 'word').ok, true);
  assert.equal(s.move('up', 'line').ok, true);
  assert.equal(s.deleteBackward('char').changed, false);
  assert.equal(s.deleteForward('char').changed, false);
  assert.equal(s.deleteBackward('line').changed, false);
  assert.equal(s.selectionStart, 0);
});
