import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TEXT_CLIP_INLINE_EDIT_VERSION,
  TEXT_CLIP_INLINE_EDIT_PHASES,
  TEXT_CLIP_INLINE_EDIT_DEFAULTS,
  PLAYBACK_SHORTCUT_CODES,
  TEXT_CLIP_INLINE_EDIT_PLATFORM_BOUNDARY,
  createTextClipInlineEdit,
  getTextClipInlineEditView,
  serializeTextClipInlineEdit,
  deserializeTextClipInlineEdit,
  executeInlineEditCommand,
  runInlineEditRecipe,
  isPlaybackShortcutEvent,
  isPlaybackShortcutBlocked,
  shouldBlockPlaybackShortcut,
} from '../src/modules/monta-text-clip-inline-edit-ui.mjs';

function started(options = {}, clip = { clipId: 'txt-1', text: 'hello', kind: 'text' }) {
  const edit = createTextClipInlineEdit(options);
  const res = edit.start(clip);
  assert.equal(res.ok, true);
  return edit;
}

test('기본 상수·플랫폼 경계·옵션 검증', () => {
  assert.equal(TEXT_CLIP_INLINE_EDIT_VERSION, 1);
  assert.deepEqual(TEXT_CLIP_INLINE_EDIT_PHASES, {
    IDLE: 'idle',
    EDITING: 'editing',
    CONFIRM_DELETE: 'confirm-delete',
  });
  assert.deepEqual(TEXT_CLIP_INLINE_EDIT_DEFAULTS, {
    maxLength: 500,
    maxLines: 4,
    historyLimit: 50,
    allowedClipKinds: ['text', 'subtitle', 'text_overlay'],
  });
  assert.equal(Object.isFrozen(TEXT_CLIP_INLINE_EDIT_DEFAULTS), true);
  assert.equal(TEXT_CLIP_INLINE_EDIT_PLATFORM_BOUNDARY.baseline, 'macos');
  assert.ok(TEXT_CLIP_INLINE_EDIT_PLATFORM_BOUNDARY.macOnly.length > 0);
  assert.ok(PLAYBACK_SHORTCUT_CODES.includes('Space'));
  assert.throws(() => createTextClipInlineEdit({ maxLength: 0 }), RangeError);
  assert.throws(() => createTextClipInlineEdit({ maxLines: 0 }), RangeError);
  assert.throws(() => createTextClipInlineEdit({ historyLimit: -1 }), RangeError);
  assert.throws(() => createTextClipInlineEdit({ allowedClipKinds: [''] }), TypeError);
});

test('초기 idle 상태와 더블클릭/Enter 시작 게스트', () => {
  const edit = createTextClipInlineEdit();
  const idle = edit.getState();
  assert.equal(idle.phase, 'idle');
  assert.equal(idle.active, false);
  assert.equal(idle.playbackShortcutsBlocked, false);
  assert.equal(edit.getView().showEditor, false);
  assert.equal(edit.insertText('x').reason, 'inactive');

  const viaDouble = edit.onClipDoubleClick({ clipId: 'txt-1', text: 'abc', kind: 'text' });
  assert.equal(viaDouble.ok, true);
  assert.equal(viaDouble.action, 'start');
  assert.equal(viaDouble.state.phase, 'editing');
  assert.equal(viaDouble.state.originalText, 'abc');
  assert.equal(viaDouble.state.selectionStart, 3);
  assert.equal(viaDouble.state.playbackShortcutsBlocked, true);

  const edit2 = createTextClipInlineEdit();
  const viaEnter = edit2.onClipKeyDown(
    { clipId: 'txt-2', text: 'second', kind: 'subtitle' },
    { key: 'Enter' },
  );
  assert.equal(viaEnter.ok, true);
  assert.equal(viaEnter.state.clipId, 'txt-2');

  assert.equal(edit2.startFromGesture('hover', { clipId: 'x', text: 'y' }).reason, 'unsupported-gesture');
  assert.equal(edit2.start({ clipId: 'v1', text: 'x', kind: 'video' }).reason, 'unsupported-clip');
  assert.throws(() => edit2.start({ clipId: '', text: 'x' }), TypeError);
});

test('편집 조작은 기존 text-edit-session을 재사용한다', () => {
  const edit = started({}, { clipId: 'txt-1', text: 'hello world', kind: 'text' });
  assert.equal(edit.setSelection(0, 5).ok, true);
  assert.equal(edit.replaceSelection('hi').state.text, 'hi world');
  assert.equal(edit.setCaret(2).ok, true);
  assert.equal(edit.insertText('!').state.text, 'hi! world');
  assert.equal(edit.deleteBackward('char').state.text, 'hi world');
  assert.equal(edit.move('right', 'word').ok, true);
  assert.equal(edit.selectAll().ok, true);
  assert.equal(edit.insertText('a\r\nb\rc').state.text, 'a\nb\nc');
  assert.equal(edit.undo().state.text, 'hi world');
  assert.equal(edit.redo().state.text, 'a\nb\nc');
  assert.equal(edit.getState().dirty, true);
  assert.equal(edit.selectAll().ok, true);
  assert.equal(edit.deleteSelection().ok, true);
  assert.equal(edit.getState().text, '');
});

test('줄바꿈 Shift+Enter 및 최대 줄 수 제한', () => {
  const edit = started({ maxLines: 2 }, { clipId: 'txt-1', text: 'one', kind: 'text' });
  const nl = edit.handleKey({ key: 'Enter', shiftKey: true, code: 'Enter' });
  assert.equal(nl.handled, true);
  assert.equal(nl.action, 'newline');
  assert.equal(edit.getState().text, 'one\n');
  assert.equal(edit.getState().lineCount, 2);

  const blocked = edit.insertNewline();
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'max-lines');
  assert.equal(edit.getState().text, 'one\n');

  const blockedPaste = edit.insertText('two\nthree');
  assert.equal(blockedPaste.ok, false);
  assert.equal(blockedPaste.reason, 'max-lines');
  assert.equal(edit.getState().text, 'one\n');

  assert.equal(edit.insertText('two').ok, true);
  assert.equal(edit.getState().text, 'one\ntwo');
  assert.equal(edit.getState().maxLinesReached, true);
});

test('최대 길이 제한과 서로게이트 안전 절단', () => {
  const edit = started({ maxLength: 5 }, { clipId: 'txt-1', text: 'abc', kind: 'text' });
  const r = edit.insertText('12345');
  assert.equal(r.ok, true);
  assert.equal(r.truncated, true);
  assert.equal(r.state.text, 'abc12');
  assert.equal(r.state.length, 5);
  assert.equal(r.state.remaining, 0);
  assert.equal(r.state.maxLengthReached, true);
  assert.equal(edit.getView().lengthLabel, '5/5자');
  assert.equal(edit.getView().maxLengthReached, true);

  const emoji = started({ maxLength: 1 }, { clipId: 'txt-2', text: '', kind: 'text' });
  assert.equal(emoji.insertText('😀').state.text, '');
});

test('Enter 확정: 변경 여부 보고, idle 전환, 재생 차단 해제', () => {
  const edit = started({}, { clipId: 'txt-1', text: 'same', kind: 'text' });
  let res = edit.handleKey({ key: 'Enter', code: 'Enter' });
  assert.equal(res.handled, true);
  assert.equal(res.action, 'commit');
  assert.equal(res.result.changed, false);
  assert.equal(res.result.text, 'same');
  assert.equal(res.result.clipId, 'txt-1');
  assert.equal(edit.getState().phase, 'idle');
  assert.equal(edit.getState().playbackShortcutsBlocked, false);

  const edit2 = started({}, { clipId: 'txt-2', text: 'before', kind: 'text' });
  edit2.setText('after');
  res = edit2.commit({ source: 'button' });
  assert.equal(res.ok, true);
  assert.equal(res.action, 'commit');
  assert.equal(res.changed, true);
  assert.equal(res.text, 'after');
  assert.equal(res.source, 'button');
  assert.equal(edit2.getState().active, false);
});

test('포커스 이탈 확정과 blur 중복 호출', () => {
  const edit = started({}, { clipId: 'txt-1', text: 'abc', kind: 'text' });
  edit.insertText('!');
  const res = edit.handleBlur();
  assert.equal(res.ok, true);
  assert.equal(res.action, 'commit');
  assert.equal(res.source, 'blur');
  assert.equal(res.text, 'abc!');
  assert.equal(edit.getState().phase, 'idle');
  assert.equal(edit.handleBlur().reason, 'inactive');
});

test('포커스 이탈 시 빈 텍스트도 삭제 확인 상태로 전이', () => {
  const edit = started({}, { clipId: 'txt-1', text: 'abc', kind: 'text' });
  edit.selectAll();
  edit.deleteSelection();
  const res = edit.handleBlur();
  assert.equal(res.ok, true);
  assert.equal(res.action, 'confirm-delete');
  assert.equal(edit.getState().phase, 'confirm-delete');
  assert.equal(edit.getState().deleteConfirm.clipId, 'txt-1');
});

test('IME 조합 중 force commit 은 조합을 확정하고 빈 텍스트면 삭제 확인', () => {
  const edit = started({}, { clipId: 'txt-1', text: '', kind: 'text' });
  edit.compositionStart();
  edit.compositionUpdate('   ');
  const res = edit.commit({ force: true, source: 'button' });
  assert.equal(res.ok, true);
  assert.equal(res.action, 'confirm-delete');
  assert.equal(edit.getState().composing, false);
  assert.equal(edit.getState().phase, 'confirm-delete');
});

test('Esc 취소: 원본 복원 후 idle, IME 조합 중 가드', () => {
  const edit = started({}, { clipId: 'txt-1', text: 'original', kind: 'text' });
  edit.setText('changed');
  const esc = edit.handleKey({ key: 'Escape', code: 'Escape' });
  assert.equal(esc.handled, true);
  assert.equal(esc.action, 'cancel');
  assert.equal(esc.result.restored, true);
  assert.equal(esc.result.changed, true);
  assert.equal(edit.getState().text, 'original');
  assert.equal(edit.getState().phase, 'idle');
  assert.equal(edit.getState().playbackShortcutsBlocked, false);

  const ime = started({}, { clipId: 'txt-2', text: 'ab', kind: 'text' });
  ime.compositionStart();
  ime.compositionUpdate('가');
  const guarded = ime.handleKey({ key: 'Escape', code: 'Escape' });
  assert.equal(guarded.handled, false);
  assert.equal(guarded.guarded, true);
  assert.equal(guarded.reason, 'composing');
  assert.equal(ime.commit().reason, 'composing');
  assert.equal(ime.cancel().reason, 'composing');
  assert.equal(ime.getState().phase, 'editing');
  assert.equal(ime.commit({ force: true }).ok, true);
  assert.equal(ime.getState().phase, 'idle');
});

test('빈 텍스트 확정 → 삭제 확인 상태 → 삭제 확정', () => {
  const edit = started({}, { clipId: 'txt-1', text: 'remove me', kind: 'text' });
  edit.selectAll();
  edit.deleteSelection();
  const res = edit.commit({ source: 'enter' });
  assert.equal(res.ok, true);
  assert.equal(res.action, 'confirm-delete');
  assert.equal(res.needsDeleteConfirm, true);
  assert.equal(res.clipId, 'txt-1');
  const st = edit.getState();
  assert.equal(st.phase, 'confirm-delete');
  assert.equal(st.needsDeleteConfirm, true);
  assert.equal(st.deleteConfirm.clipId, 'txt-1');
  assert.equal(st.deleteConfirm.originalText, 'remove me');
  assert.equal(st.deleteConfirm.draftText, '');
  assert.equal(st.playbackShortcutsBlocked, true);
  assert.equal(edit.getView().showConfirmDelete, true);
  assert.equal(edit.getView().confirmDeleteActions[0].id, 'confirm-delete');

  // blur는 삭제 확인 상태를 유지한다.
  assert.equal(edit.handleBlur().action, 'none');
  assert.equal(edit.getState().phase, 'confirm-delete');

  const del = edit.confirmDelete();
  assert.equal(del.ok, true);
  assert.equal(del.action, 'delete');
  assert.equal(del.deleted, true);
  assert.equal(del.clipId, 'txt-1');
  assert.equal(del.originalText, 'remove me');
  assert.equal(edit.getState().phase, 'idle');
  assert.equal(edit.confirmDelete().reason, 'not-confirming-delete');
});

test('삭제 확인 취소: 편집 재개 및 Esc 전체 취소', () => {
  const edit = started({}, { clipId: 'txt-1', text: 'keep', kind: 'text' });
  edit.setText('   ');
  const pending = edit.commit();
  assert.equal(pending.action, 'confirm-delete');

  const back = edit.cancelDelete();
  assert.equal(back.ok, true);
  assert.equal(back.action, 'cancel-delete');
  assert.equal(edit.getState().phase, 'editing');
  assert.equal(edit.getState().text, '   ');

  // 삭제 확인 상태에서 타이핑하면 편집으로 복귀한다.
  edit.setText('');
  edit.commit();
  assert.equal(edit.getState().phase, 'confirm-delete');
  assert.equal(edit.insertText('again').ok, true);
  assert.equal(edit.getState().phase, 'editing');
  assert.equal(edit.getState().text, 'again');

  // confirm-delete에서 Esc는 확인만 닫고, 편집에서 Esc는 원본 복원.
  edit.setText('');
  edit.commit();
  assert.equal(edit.getState().phase, 'confirm-delete');
  const esc1 = edit.handleKey({ key: 'Escape', code: 'Escape' });
  assert.equal(esc1.action, 'cancel-delete');
  assert.equal(edit.getState().phase, 'editing');
  const esc2 = edit.handleKey({ key: 'Escape', code: 'Escape' });
  assert.equal(esc2.action, 'cancel');
  assert.equal(edit.getState().text, 'keep');
  assert.equal(edit.getState().phase, 'idle');
});

test('삭제 확인 상태에서 Enter는 삭제 확정', () => {
  const edit = started({}, { clipId: 'txt-1', text: 'x', kind: 'text' });
  edit.setText('');
  edit.commit();
  const res = edit.handleKey({ key: 'Enter', code: 'Enter' });
  assert.equal(res.handled, true);
  assert.equal(res.action, 'delete');
  assert.equal(res.result.deleted, true);
  assert.equal(edit.getState().phase, 'idle');
});

test('재생 단축키 판정과 편집 중 차단 상태', () => {
  assert.equal(isPlaybackShortcutEvent({ code: 'Space', key: ' ' }), true);
  assert.equal(isPlaybackShortcutEvent({ code: 'KeyJ', key: 'j' }), true);
  assert.equal(isPlaybackShortcutEvent({ code: 'KeyK', key: 'k' }), true);
  assert.equal(isPlaybackShortcutEvent({ code: 'KeyL', key: 'l' }), true);
  assert.equal(isPlaybackShortcutEvent({ key: 'ArrowLeft' }), true);
  assert.equal(isPlaybackShortcutEvent({ code: 'KeyJ', metaKey: true }), false);
  assert.equal(isPlaybackShortcutEvent({ code: 'KeyZ', key: 'z' }), false);

  const edit = createTextClipInlineEdit();
  assert.equal(isPlaybackShortcutBlocked(edit), false);
  assert.equal(shouldBlockPlaybackShortcut(edit, { code: 'Space' }), false);

  edit.start({ clipId: 'txt-1', text: 'ab', kind: 'text' });
  assert.equal(isPlaybackShortcutBlocked(edit), true);
  assert.equal(shouldBlockPlaybackShortcut(edit, { code: 'Space' }), true);
  assert.equal(shouldBlockPlaybackShortcut(edit, { code: 'KeyZ', metaKey: true }), false);

  const space = edit.handleKey({ code: 'Space', key: ' ' });
  assert.equal(space.handled, false);
  assert.equal(space.action, 'text-input');
  assert.equal(space.isPlaybackShortcut, true);
  assert.equal(space.blockPlayback, true);

  const j = edit.handleKey({ code: 'KeyJ', key: 'j' });
  assert.equal(j.action, 'text-input');
  assert.equal(j.isPlaybackShortcut, true);
  assert.equal(j.blockPlayback, true);

  const arrow = edit.handleKey({ code: 'ArrowLeft', key: 'ArrowLeft' });
  assert.equal(arrow.handled, true);
  assert.equal(arrow.action, 'move');
  assert.equal(arrow.isPlaybackShortcut, true);
  assert.equal(arrow.blockPlayback, true);
  assert.equal(edit.getState().selectionStart, 1);
});

test('키 처리: Backspace/Delete/선택/undo/redo/Home/End', () => {
  const edit = started({}, { clipId: 'txt-1', text: 'foo bar', kind: 'text' });
  edit.handleKey({ key: 'a', code: 'KeyA', metaKey: true });
  assert.equal(edit.getState().selectionStart, 0);
  assert.equal(edit.getState().selectionEnd, 7);
  edit.handleKey({ key: 'Backspace', code: 'Backspace' });
  assert.equal(edit.getState().text, '');
  edit.handleKey({ key: 'z', code: 'KeyZ', metaKey: true });
  assert.equal(edit.getState().text, 'foo bar');
  edit.handleKey({ key: 'z', code: 'KeyZ', metaKey: true, shiftKey: true });
  assert.equal(edit.getState().text, '');
  edit.handleKey({ key: 'z', code: 'KeyZ', metaKey: true });
  assert.equal(edit.getState().text, 'foo bar');

  edit.setCaret(4);
  const home = edit.handleKey({ key: 'Home', code: 'Home' });
  assert.equal(home.handled, true);
  assert.equal(edit.getState().selectionStart, 0);
  const end = edit.handleKey({ key: 'End', code: 'End' });
  assert.equal(end.handled, true);
  assert.equal(edit.getState().selectionStart, 7);
});

test('IME 조합은 한 번의 undo 단계가 되고 Enter 가드', () => {
  const edit = started({}, { clipId: 'txt-1', text: 'ab', kind: 'text' });
  edit.setCaret(1);
  edit.compositionStart();
  edit.compositionUpdate('ㅎ');
  edit.compositionUpdate('하');
  assert.equal(edit.getState().text, 'a하b');
  assert.equal(edit.getState().composing, true);
  const guarded = edit.handleKey({ key: 'Enter', code: 'Enter', isComposing: true });
  assert.equal(guarded.handled, false);
  assert.equal(guarded.guarded, true);
  const done = edit.compositionEnd('한');
  assert.equal(done.ok, true);
  assert.equal(done.state.text, 'a한b');
  assert.equal(done.state.composing, false);
  assert.equal(edit.undo().state.text, 'ab');
});

test('직렬화 왕복: idle/editing/confirm-delete 및 Infinity', () => {
  const edit = started({ maxLength: Infinity, maxLines: Infinity }, {
    clipId: 'txt-1',
    text: 'hello',
    kind: 'text',
  });
  edit.setSelection(1, 4);
  edit.replaceSelection('i');
  const json = serializeTextClipInlineEdit(edit);
  const parsed = JSON.parse(json);
  assert.equal(parsed.maxLength, null);
  assert.equal(parsed.maxLines, null);
  const restored = deserializeTextClipInlineEdit(json);
  assert.deepEqual(restored.getState(), edit.getState());
  assert.equal(restored.move('left', 'char').ok, true);

  const confirm = started({}, { clipId: 'txt-2', text: 'bye', kind: 'text' });
  confirm.setText('');
  confirm.commit();
  const restoredConfirm = deserializeTextClipInlineEdit(serializeTextClipInlineEdit(confirm));
  assert.equal(restoredConfirm.getState().phase, 'confirm-delete');
  assert.equal(restoredConfirm.getState().deleteConfirm.originalText, 'bye');
  assert.equal(restoredConfirm.confirmDelete().deleted, true);

  const idle = createTextClipInlineEdit();
  const restoredIdle = deserializeTextClipInlineEdit(serializeTextClipInlineEdit(idle));
  assert.equal(restoredIdle.getState().phase, 'idle');

  assert.throws(() => deserializeTextClipInlineEdit('{bad'), TypeError);
  assert.throws(() => deserializeTextClipInlineEdit('{"version":2}'), TypeError);
  assert.throws(() => deserializeTextClipInlineEdit({ version: 1, phase: 'nope' }), TypeError);
  assert.throws(() => deserializeTextClipInlineEdit({
    version: 1,
    phase: 'editing',
    clipId: null,
    originalText: '',
    text: '',
    selectionStart: 0,
    selectionEnd: 0,
    maxLength: 10,
    maxLines: 2,
    historyLimit: 10,
  }), TypeError);
  assert.throws(() => deserializeTextClipInlineEdit({
    version: 1,
    phase: 'editing',
    clipId: 'x',
    originalText: '',
    text: 'toolong',
    selectionStart: 0,
    selectionEnd: 0,
    maxLength: 3,
    maxLines: 2,
    historyLimit: 10,
  }), RangeError);
});

test('뷰 모델: 아이콘 액션·힌트·길이/줄 표시', () => {
  const edit = createTextClipInlineEdit();
  assert.deepEqual(edit.getView().iconActions, []);
  assert.equal(edit.getView().shortcutHint, 'Enter 확정 · Shift+Enter 줄바꿈 · Esc 취소');

  edit.start({ clipId: 'txt-1', text: 'abc', kind: 'text' });
  const editing = edit.getView();
  assert.equal(editing.editable, true);
  assert.equal(editing.showEditor, true);
  assert.equal(editing.showConfirmDelete, false);
  assert.equal(editing.statusLabel, '텍스트 편집 중');
  assert.deepEqual(editing.iconActions.map((a) => a.id), ['commit', 'cancel']);
  assert.deepEqual(editing.iconActions.map((a) => a.icon), ['check', 'x']);
  assert.equal(editing.lengthLabel, '3/500자');
  assert.equal(editing.displayWidth, 3);
  assert.equal(editing.playbackShortcutsBlocked, true);
  assert.ok(editing.blockedShortcutCodes.includes('Space'));

  edit.setText('한글');
  const view = getTextClipInlineEditView(edit);
  assert.equal(view.displayWidth, 4);
  assert.equal(view.lineCount, 1);
});

test('명령 디스패처와 레시피', () => {
  const edit = createTextClipInlineEdit({ maxLength: 20, maxLines: 3 });
  const result = executeInlineEditCommand(edit, {
    type: 'doubleClick',
    clip: { clipId: 'txt-1', text: 'title', kind: 'text' },
  });
  assert.equal(result.ok, true);
  assert.equal(edit.getState().phase, 'editing');

  const recipe = runInlineEditRecipe(edit, [
    { type: 'setSelection', start: 0, end: 5 },
    { type: 'insert', value: 'new' },
    { type: 'newline' },
    { type: 'insertText', value: 'line' },
    { type: 'key', key: 'Enter', code: 'Enter' },
  ]);
  assert.equal(recipe.ok, true);
  assert.equal(recipe.state.phase, 'idle');
  assert.equal(recipe.state.text, 'new\nline');

  const bad = executeInlineEditCommand(edit, { type: 'explode' });
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'unknown-command');
  assert.equal(executeInlineEditCommand(edit, null).reason, 'invalid-command');
  assert.throws(() => runInlineEditRecipe(edit, 'not-array'), TypeError);
});

test('구독: 스냅샷 전달·해지·콜백 오류 격리', () => {
  const edit = started({}, { clipId: 'txt-1', text: 'ab', kind: 'text' });
  const seen = [];
  const off = edit.subscribe((st) => seen.push([st.phase, st.text]));
  edit.subscribe(() => {
    throw new Error('ui boom');
  });
  edit.insertText('c');
  edit.commit();
  off();
  const count = seen.length;
  edit.start({ clipId: 'txt-2', text: 'z', kind: 'text' });
  assert.equal(count, 2);
  assert.deepEqual(seen[0], ['editing', 'abc']);
  assert.deepEqual(seen[1], ['idle', 'abc']);
});

test('상태 스냅샷은 동결되고 외부 변경에 영향받지 않는다', () => {
  const edit = started({}, { clipId: 'txt-1', text: 'abc', kind: 'text' });
  const st = edit.getState();
  assert.equal(Object.isFrozen(st), true);
  assert.equal(Object.isFrozen(edit.getOptions()), true);
  edit.insertText('d');
  assert.equal(st.text, 'abc');
  assert.equal(edit.getState().text, 'abcd');
});
