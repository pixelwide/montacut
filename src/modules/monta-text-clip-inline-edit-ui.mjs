/**
 * monta-text-clip-inline-edit-ui.mjs
 *
 * 몬타컷 타임라인 텍스트 클립 인라인 편집 UI 상태 모듈 (DOM/플랫폼 의존 없음).
 * - 더블클릭/Enter 로 편집 시작, Esc 로 취소(원본 복원), Enter/포커스 이탈로 확정
 * - 빈 텍스트 확정 시 삭제 확인 상태(confirm-delete)로 전이
 * - 줄바꿈(Shift+Enter)과 최대 길이/최대 줄 수 제한
 * - 편집 중 재생 단축키 차단 상태 노출
 *
 * 기존 `text-edit-session.mjs`를 편집 엔진으로 재사용하고,
 * 자막 줄바꿈/폭 계산은 `subtitle-linebreak-ui.mjs`의 `displayWidth`를 재사용한다.
 * 텍스트 스타일 프리셋은 `monta-text-style-preset-apply-ui-prep.mjs` /
 * `subtitle-style-preset-ui.mjs`가 계속 소유하며 이 모듈은 text만 다룬다.
 */

import {
  createTextEditSession,
  normalizeText,
} from './text-edit-session.mjs';
import { displayWidth } from './subtitle-linebreak-ui.mjs';

export const TEXT_CLIP_INLINE_EDIT_VERSION = 1;

export const TEXT_CLIP_INLINE_EDIT_PHASES = Object.freeze({
  IDLE: 'idle',
  EDITING: 'editing',
  CONFIRM_DELETE: 'confirm-delete',
});

export const TEXT_CLIP_INLINE_EDIT_DEFAULTS = Object.freeze({
  maxLength: 500,
  maxLines: 4,
  historyLimit: 50,
  allowedClipKinds: Object.freeze(['text', 'subtitle', 'text_overlay']),
});

export const PLAYBACK_SHORTCUT_CODES = Object.freeze([
  'Space',
  'KeyJ',
  'KeyK',
  'KeyL',
  'KeyI',
  'KeyO',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
]);

const KEY_TO_CODE = Object.freeze({
  ' ': 'Space',
  Spacebar: 'Space',
  j: 'KeyJ',
  J: 'KeyJ',
  k: 'KeyK',
  K: 'KeyK',
  l: 'KeyL',
  L: 'KeyL',
  i: 'KeyI',
  I: 'KeyI',
  o: 'KeyO',
  O: 'KeyO',
  ArrowLeft: 'ArrowLeft',
  ArrowRight: 'ArrowRight',
  ArrowUp: 'ArrowUp',
  ArrowDown: 'ArrowDown',
});

export const TEXT_CLIP_INLINE_EDIT_PLATFORM_BOUNDARY = Object.freeze({
  baseline: 'macos',
  macOnly: Object.freeze([
    'Cmd+Enter 확정 / Cmd+Z·Shift+Cmd+Z 되돌리기·다시하기 / Cmd+A 전체 선택',
    'IME 조합 가드(isComposing / keyCode 229)',
  ]),
  note: 'macOS 기준 개발. Windows·Linux 빌드/테스트는 수행하지 않으며, 키 핸들러는 metaKey와 ctrlKey를 모두 허용한다.',
});

const IDLE = TEXT_CLIP_INLINE_EDIT_PHASES.IDLE;
const EDITING = TEXT_CLIP_INLINE_EDIT_PHASES.EDITING;
const CONFIRM_DELETE = TEXT_CLIP_INLINE_EDIT_PHASES.CONFIRM_DELETE;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function lineCountOf(text) {
  return normalizeText(text).split('\n').length;
}

function normalizeLimit(value, fallback, name) {
  const raw = value === null ? Infinity : (value ?? fallback);
  if (raw !== Infinity && (!Number.isInteger(raw) || raw < 1)) {
    throw new RangeError(`${name} must be a positive integer or Infinity`);
  }
  return raw;
}

function normalizeOptions(options = {}) {
  if (!isObject(options)) throw new TypeError('options must be an object');
  const maxLength = normalizeLimit(options.maxLength, TEXT_CLIP_INLINE_EDIT_DEFAULTS.maxLength, 'maxLength');
  const maxLines = normalizeLimit(options.maxLines, TEXT_CLIP_INLINE_EDIT_DEFAULTS.maxLines, 'maxLines');
  const historyLimit = options.historyLimit ?? TEXT_CLIP_INLINE_EDIT_DEFAULTS.historyLimit;
  if (!Number.isInteger(historyLimit) || historyLimit < 0) {
    throw new RangeError('historyLimit must be a non-negative integer');
  }
  const rawKinds = options.allowedClipKinds ?? TEXT_CLIP_INLINE_EDIT_DEFAULTS.allowedClipKinds;
  if (!Array.isArray(rawKinds) || rawKinds.some((kind) => typeof kind !== 'string' || kind.length === 0)) {
    throw new TypeError('allowedClipKinds must be an array of non-empty strings');
  }
  const allowedClipKinds = Object.freeze([...new Set(rawKinds)]);
  return Object.freeze({ maxLength, maxLines, historyLimit, allowedClipKinds });
}

export function isPlaybackShortcutEvent(event = {}) {
  if (!isObject(event)) return false;
  if (event.metaKey || event.ctrlKey || event.altKey) return false;
  const code = typeof event.code === 'string' && event.code.length > 0
    ? event.code
    : KEY_TO_CODE[event.key];
  return typeof code === 'string' && PLAYBACK_SHORTCUT_CODES.includes(code);
}

export function isPlaybackShortcutBlocked(controllerOrState) {
  if (typeof controllerOrState === 'boolean') return controllerOrState;
  if (controllerOrState && typeof controllerOrState.getState === 'function') {
    return controllerOrState.getState().playbackShortcutsBlocked;
  }
  if (isObject(controllerOrState)) return Boolean(controllerOrState.playbackShortcutsBlocked);
  return false;
}

export function shouldBlockPlaybackShortcut(controllerOrState, event) {
  return isPlaybackShortcutBlocked(controllerOrState) && isPlaybackShortcutEvent(event);
}

function buildController(options, initial = null) {
  const opts = normalizeOptions(options);

  let phase = IDLE;
  let clipId = null;
  const listeners = new Set();

  const session = createTextEditSession({
    text: initial && initial.phase !== IDLE ? initial.originalText : (initial?.text ?? ''),
    maxLength: opts.maxLength,
    allowEmpty: true,
    historyLimit: opts.historyLimit,
  });

  if (initial && initial.phase !== IDLE) {
    phase = initial.phase;
    clipId = initial.clipId;
    if (initial.text !== initial.originalText) {
      session.setText(initial.text);
    }
    session.setSelection(initial.selectionStart, initial.selectionEnd);
  } else {
    session.commit({ force: true });
  }

  function snapshot() {
    const s = session.getState();
    const active = phase !== IDLE;
    const length = s.text.length;
    const remaining = opts.maxLength === Infinity
      ? Infinity
      : Math.max(0, opts.maxLength - length);
    const deleteConfirm = phase === CONFIRM_DELETE
      ? Object.freeze({
        clipId,
        originalText: s.originalText,
        draftText: s.text,
      })
      : null;

    return Object.freeze({
      version: TEXT_CLIP_INLINE_EDIT_VERSION,
      phase,
      active,
      editing: phase === EDITING,
      clipId,
      originalText: s.originalText,
      text: s.text,
      dirty: active ? s.dirty : false,
      selectionStart: s.selectionStart,
      selectionEnd: s.selectionEnd,
      anchor: s.anchor,
      focus: s.focus,
      composing: s.composing,
      canUndo: s.canUndo,
      canRedo: s.canRedo,
      undoDepth: s.undoDepth,
      redoDepth: s.redoDepth,
      maxLength: opts.maxLength,
      maxLines: opts.maxLines,
      historyLimit: opts.historyLimit,
      length,
      remaining,
      lineCount: lineCountOf(s.text),
      displayWidth: displayWidth(s.text),
      maxLengthReached: opts.maxLength !== Infinity && length >= opts.maxLength,
      maxLinesReached: opts.maxLines !== Infinity && lineCountOf(s.text) >= opts.maxLines,
      playbackShortcutsBlocked: active,
      needsDeleteConfirm: phase === CONFIRM_DELETE,
      deleteConfirm,
    });
  }

  function emit() {
    if (listeners.size === 0) return;
    const snap = snapshot();
    for (const fn of [...listeners]) {
      try {
        fn(snap);
      } catch {
        // UI 콜백 오류가 편집 상태를 깨뜨리지 않도록 격리한다.
      }
    }
  }

  function ok(extra = {}) {
    return { ok: true, ...extra, state: snapshot() };
  }

  function fail(reason, extra = {}) {
    return { ok: false, reason, ...extra, state: snapshot() };
  }

  function guardActive() {
    return phase === IDLE ? fail('inactive') : null;
  }

  function resumeEditingIfConfirming() {
    if (phase !== CONFIRM_DELETE) return false;
    phase = EDITING;
    return true;
  }

  function prospectiveInsert(value) {
    const s = session.getState();
    return s.text.slice(0, s.selectionStart) + normalizeText(value) + s.text.slice(s.selectionEnd);
  }

  function exceedsMaxLines(text) {
    return opts.maxLines !== Infinity && lineCountOf(text) > opts.maxLines;
  }

  function start(input = {}) {
    const payload = typeof input === 'string' ? { text: input } : (input ?? {});
    if (!isObject(payload)) throw new TypeError('start input must be an object or string');
    const nextClipId = payload.clipId ?? null;
    const text = payload.text ?? '';
    const kind = payload.kind;
    if (nextClipId !== null && (typeof nextClipId !== 'string' || nextClipId.length === 0)) {
      throw new TypeError('clipId must be a non-empty string or null');
    }
    if (typeof text !== 'string') throw new TypeError('text must be a string');
    if (kind != null && !opts.allowedClipKinds.includes(kind)) {
      return fail('unsupported-clip', { kind });
    }
    const wasActive = phase !== IDLE;
    const previousClipId = clipId;
    phase = EDITING;
    clipId = nextClipId;
    session.start({ text });
    if (payload.caret != null) session.setCaret(payload.caret);
    emit();
    return ok({
      action: 'start',
      clipId,
      restarted: wasActive,
      previousClipId,
    });
  }

  function startFromGesture(gesture, clip = {}) {
    if (gesture !== 'double-click' && gesture !== 'enter') {
      return fail('unsupported-gesture', { gesture });
    }
    if (!isObject(clip)) throw new TypeError('clip must be an object');
    return start(clip);
  }

  function onClipDoubleClick(clip = {}) {
    return startFromGesture('double-click', clip);
  }

  function onClipKeyDown(clip = {}, event = {}) {
    if (phase === IDLE) {
      if (event.key === 'Enter' && !event.isComposing) {
        return startFromGesture('enter', clip);
      }
      return fail('inactive');
    }
    return handleKey(event);
  }

  function insertText(value = '') {
    const guard = guardActive();
    if (guard) return guard;
    if (typeof value !== 'string') throw new TypeError('value must be a string');
    const candidate = prospectiveInsert(value);
    if (exceedsMaxLines(candidate)) {
      return fail('max-lines', { maxLines: opts.maxLines });
    }
    const wasConfirming = resumeEditingIfConfirming();
    const res = session.insertText(value);
    if (!res.ok) return fail(res.reason);
    if (res.changed || wasConfirming) emit();
    return ok({
      action: 'insert',
      changed: res.changed,
      text: res.text,
      inserted: res.inserted,
      truncated: res.truncated,
    });
  }

  function replaceSelection(value = '') {
    return insertText(value);
  }

  function insertNewline() {
    const guard = guardActive();
    if (guard) return guard;
    const candidate = prospectiveInsert('\n');
    if (exceedsMaxLines(candidate)) {
      return fail('max-lines', { maxLines: opts.maxLines });
    }
    const wasConfirming = resumeEditingIfConfirming();
    const res = session.insertNewline();
    if (!res.ok) return fail(res.reason);
    if (res.changed || wasConfirming) emit();
    return ok({ action: 'newline', changed: res.changed, text: res.text });
  }

  function setText(value = '') {
    const guard = guardActive();
    if (guard) return guard;
    if (typeof value !== 'string') throw new TypeError('text must be a string');
    if (exceedsMaxLines(value)) {
      return fail('max-lines', { maxLines: opts.maxLines });
    }
    const wasConfirming = resumeEditingIfConfirming();
    const res = session.setText(value);
    if (!res.ok) return fail(res.reason);
    if (res.changed || wasConfirming) emit();
    return ok({ action: 'setText', changed: res.changed, text: res.text });
  }

  function deleteSelection() {
    const guard = guardActive();
    if (guard) return guard;
    const wasConfirming = resumeEditingIfConfirming();
    const res = session.deleteSelection();
    if (!res.ok) return fail(res.reason);
    if (res.changed || wasConfirming) emit();
    return ok({ action: 'deleteSelection', changed: res.changed, text: res.text });
  }

  function deleteBackward(unit = 'char') {
    const guard = guardActive();
    if (guard) return guard;
    const wasConfirming = resumeEditingIfConfirming();
    const res = session.deleteBackward(unit);
    if (!res.ok) return fail(res.reason);
    if (res.changed || wasConfirming) emit();
    return ok({ action: 'deleteBackward', changed: res.changed, text: res.text });
  }

  function deleteForward(unit = 'char') {
    const guard = guardActive();
    if (guard) return guard;
    const wasConfirming = resumeEditingIfConfirming();
    const res = session.deleteForward(unit);
    if (!res.ok) return fail(res.reason);
    if (res.changed || wasConfirming) emit();
    return ok({ action: 'deleteForward', changed: res.changed, text: res.text });
  }

  function setSelection(startIndex, endIndex = startIndex) {
    const guard = guardActive();
    if (guard) return guard;
    const res = session.setSelection(startIndex, endIndex);
    if (!res.ok) return fail(res.reason);
    if (res.changed) emit();
    return ok({
      action: 'setSelection',
      changed: res.changed,
      selectionStart: res.selectionStart,
      selectionEnd: res.selectionEnd,
    });
  }

  function setCaret(position) {
    return setSelection(position, position);
  }

  function selectAll() {
    const guard = guardActive();
    if (guard) return guard;
    const res = session.selectAll();
    if (!res.ok) return fail(res.reason);
    if (res.changed) emit();
    return ok({
      action: 'selectAll',
      changed: res.changed,
      selectionStart: res.selectionStart,
      selectionEnd: res.selectionEnd,
    });
  }

  function move(direction, unit = 'char', moveOpts = {}) {
    const guard = guardActive();
    if (guard) return guard;
    const res = session.move(direction, unit, moveOpts);
    if (!res.ok) return fail(res.reason, { direction: res.direction });
    emit();
    return ok({
      action: 'move',
      anchor: res.anchor,
      focus: res.focus,
      selectionStart: res.selectionStart,
      selectionEnd: res.selectionEnd,
    });
  }

  function undo() {
    const guard = guardActive();
    if (guard) return guard;
    const res = session.undo();
    if (!res.ok) return fail(res.reason);
    if (res.changed) emit();
    return ok({ action: 'undo', changed: res.changed, text: res.text });
  }

  function redo() {
    const guard = guardActive();
    if (guard) return guard;
    const res = session.redo();
    if (!res.ok) return fail(res.reason);
    if (res.changed) emit();
    return ok({ action: 'redo', changed: res.changed, text: res.text });
  }

  function compositionStart() {
    const guard = guardActive();
    if (guard) return guard;
    resumeEditingIfConfirming();
    const res = session.compositionStart();
    if (!res.ok) return fail(res.reason);
    emit();
    return ok({ action: 'compositionStart', text: res.text, already: Boolean(res.already) });
  }

  function compositionUpdate(value) {
    const guard = guardActive();
    if (guard) return guard;
    const res = session.compositionUpdate(value);
    if (!res.ok) return fail(res.reason);
    emit();
    return ok({
      action: 'compositionUpdate',
      text: res.text,
      data: res.data,
      truncated: res.truncated,
    });
  }

  function compositionEnd(value) {
    const guard = guardActive();
    if (guard) return guard;
    const res = session.compositionEnd(value);
    if (!res.ok) return fail(res.reason);
    if (res.changed) resumeEditingIfConfirming();
    emit();
    return ok({ action: 'compositionEnd', text: res.text, changed: res.changed });
  }

  function compositionCancel() {
    const guard = guardActive();
    if (guard) return guard;
    const res = session.compositionCancel();
    if (!res.ok) return fail(res.reason);
    emit();
    return ok({ action: 'compositionCancel', text: res.text, changed: res.changed });
  }

  function commit(commitOpts = {}) {
    const guard = guardActive();
    if (guard) return guard;
    const source = commitOpts.source ?? 'manual';
    if (phase === CONFIRM_DELETE) {
      return ok({ action: 'confirm-delete', needsDeleteConfirm: true, clipId, source });
    }
    const force = Boolean(commitOpts.force);
    if (session.composing && !force) {
      return fail('composing');
    }
    if (session.composing && force) {
      session.compositionEnd();
    }
    const draft = session.getState().text;
    if (draft.trim().length === 0) {
      phase = CONFIRM_DELETE;
      emit();
      return ok({
        action: 'confirm-delete',
        needsDeleteConfirm: true,
        clipId,
        originalText: session.getState().originalText,
        draftText: draft,
        source,
      });
    }
    const res = session.commit({ force });
    if (!res.ok) return fail(res.reason);
    const finishedClipId = clipId;
    phase = IDLE;
    clipId = null;
    emit();
    return ok({
      action: 'commit',
      clipId: finishedClipId,
      changed: res.changed,
      text: res.text,
      source,
    });
  }

  function cancel(cancelOpts = {}) {
    const guard = guardActive();
    if (guard) return guard;
    const source = cancelOpts.source ?? 'manual';
    const force = Boolean(cancelOpts.force);
    const finishedClipId = clipId;
    const res = session.cancel({ force });
    if (!res.ok) return fail(res.reason);
    phase = IDLE;
    clipId = null;
    emit();
    return ok({
      action: 'cancel',
      clipId: finishedClipId,
      restored: true,
      changed: res.changed,
      text: res.text,
      source,
    });
  }

  function confirmDelete() {
    if (phase !== CONFIRM_DELETE) {
      return fail('not-confirming-delete', { phase });
    }
    const finishedClipId = clipId;
    const originalText = session.getState().originalText;
    session.commit({ force: true });
    phase = IDLE;
    clipId = null;
    emit();
    return ok({
      action: 'delete',
      deleted: true,
      clipId: finishedClipId,
      originalText,
      text: '',
    });
  }

  function cancelDelete() {
    if (phase !== CONFIRM_DELETE) {
      return fail('not-confirming-delete', { phase });
    }
    phase = EDITING;
    emit();
    return ok({ action: 'cancel-delete', clipId });
  }

  function handleBlur() {
    const guard = guardActive();
    if (guard) return guard;
    if (phase === CONFIRM_DELETE) {
      return ok({ action: 'none', phase });
    }
    return commit({ source: 'blur' });
  }

  function handleKey(event = {}) {
    const guard = guardActive();
    if (guard) return guard;
    if (!isObject(event)) throw new TypeError('event must be an object');
    const isPlaybackShortcut = isPlaybackShortcutEvent(event);
    const blockPlayback = true;

    if (phase === CONFIRM_DELETE) {
      if (event.key === 'Escape') {
        const result = cancelDelete();
        return ok({
          handled: true,
          action: 'cancel-delete',
          result,
          isPlaybackShortcut,
          blockPlayback,
        });
      }
      if (event.key === 'Enter' && !event.isComposing) {
        const result = confirmDelete();
        return ok({
          handled: true,
          action: 'delete',
          result,
          isPlaybackShortcut,
          blockPlayback,
        });
      }
      return ok({
        handled: false,
        action: 'awaiting-delete-confirm',
        reason: 'awaiting-delete-confirm',
        isPlaybackShortcut,
        blockPlayback,
      });
    }

    const composing = session.composing || Boolean(event.isComposing) || event.keyCode === 229;
    if (composing) {
      return ok({
        handled: false,
        guarded: true,
        reason: 'composing',
        isPlaybackShortcut,
        blockPlayback,
      });
    }

    if (event.key === 'Escape') {
      const result = cancel({ source: 'escape' });
      return ok({
        handled: true,
        action: 'cancel',
        result,
        isPlaybackShortcut,
        blockPlayback,
      });
    }

    if (event.key === 'Enter') {
      if (event.shiftKey || event.altKey) {
        const result = insertNewline();
        return ok({
          handled: true,
          action: 'newline',
          result,
          isPlaybackShortcut,
          blockPlayback,
        });
      }
      const result = commit({ source: 'enter' });
      return ok({
        handled: true,
        action: result.ok ? result.action : 'commit',
        result,
        isPlaybackShortcut,
        blockPlayback,
      });
    }

    const res = session.handleKey(event);
    if (res.handled) {
      emit();
      return ok({
        handled: true,
        action: res.action,
        result: res.result,
        isPlaybackShortcut,
        blockPlayback,
      });
    }

    const printable = typeof event.key === 'string' && event.key.length === 1;
    return ok({
      handled: false,
      action: printable ? 'text-input' : 'unhandled-key',
      reason: printable ? 'text-input' : 'unhandled-key',
      isPlaybackShortcut,
      blockPlayback,
    });
  }

  function getView() {
    const st = snapshot();
    const confirm = st.phase === CONFIRM_DELETE;
    const editing = st.phase === EDITING;
    const statusLabel = confirm
      ? '빈 텍스트 · 삭제 확인'
      : editing
        ? '텍스트 편집 중'
        : '편집 대기';
    const confirmDeleteActions = confirm
      ? Object.freeze([
        Object.freeze({ id: 'confirm-delete', icon: 'trash', label: '삭제' }),
        Object.freeze({ id: 'cancel-delete', icon: 'arrow-left', label: '계속 편집' }),
      ])
      : Object.freeze([]);
    const iconActions = editing
      ? Object.freeze([
        Object.freeze({ id: 'commit', icon: 'check', label: '확정' }),
        Object.freeze({ id: 'cancel', icon: 'x', label: '취소' }),
      ])
      : confirm
        ? confirmDeleteActions
        : Object.freeze([]);
    return Object.freeze({
      version: TEXT_CLIP_INLINE_EDIT_VERSION,
      phase: st.phase,
      clipId: st.clipId,
      editable: editing,
      showEditor: st.active,
      showConfirmDelete: confirm,
      statusLabel,
      confirmDeleteMessage: confirm ? '텍스트를 비우면 클립이 삭제됩니다.' : null,
      confirmDeleteActions,
      iconActions,
      shortcutHint: 'Enter 확정 · Shift+Enter 줄바꿈 · Esc 취소',
      playbackShortcutsBlocked: st.playbackShortcutsBlocked,
      blockedShortcutCodes: st.playbackShortcutsBlocked
        ? PLAYBACK_SHORTCUT_CODES
        : Object.freeze([]),
      length: st.length,
      maxLength: st.maxLength,
      remaining: st.remaining,
      lengthLabel: st.maxLength === Infinity ? `${st.length}자` : `${st.length}/${st.maxLength}자`,
      lineCount: st.lineCount,
      maxLines: st.maxLines,
      maxLengthReached: st.maxLengthReached,
      maxLinesReached: st.maxLinesReached,
      displayWidth: st.displayWidth,
      dirty: st.dirty,
      composing: st.composing,
    });
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  return Object.freeze({
    getState: snapshot,
    getView,
    getOptions: () => opts,
    subscribe,
    start,
    startFromGesture,
    onClipDoubleClick,
    onClipKeyDown,
    insertText,
    replaceSelection,
    insertNewline,
    setText,
    deleteSelection,
    deleteBackward,
    deleteForward,
    setSelection,
    setCaret,
    selectAll,
    move,
    undo,
    redo,
    compositionStart,
    compositionUpdate,
    compositionEnd,
    compositionCancel,
    commit,
    cancel,
    confirmDelete,
    cancelDelete,
    handleBlur,
    handleKey,
  });
}

export function createTextClipInlineEdit(options = {}) {
  return buildController(options, null);
}

export function getTextClipInlineEditView(controller) {
  return controller.getView();
}

export function serializeTextClipInlineEdit(controller) {
  const s = controller.getState();
  return JSON.stringify({
    version: TEXT_CLIP_INLINE_EDIT_VERSION,
    phase: s.phase,
    clipId: s.clipId,
    originalText: s.originalText,
    text: s.text,
    selectionStart: s.selectionStart,
    selectionEnd: s.selectionEnd,
    maxLength: s.maxLength === Infinity ? null : s.maxLength,
    maxLines: s.maxLines === Infinity ? null : s.maxLines,
    historyLimit: s.historyLimit,
  });
}

export function deserializeTextClipInlineEdit(jsonOrObject) {
  let data = jsonOrObject;
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch {
      throw new TypeError('invalid inline edit state JSON');
    }
  }
  if (!isObject(data)) throw new TypeError('invalid inline edit state');
  if (data.version !== TEXT_CLIP_INLINE_EDIT_VERSION) {
    throw new TypeError('unsupported inline edit state version');
  }
  if (!Object.values(TEXT_CLIP_INLINE_EDIT_PHASES).includes(data.phase)) {
    throw new TypeError('invalid phase');
  }
  if (data.clipId !== null && (typeof data.clipId !== 'string' || data.clipId.length === 0)) {
    throw new TypeError('clipId must be a non-empty string or null');
  }
  if (typeof data.originalText !== 'string' || typeof data.text !== 'string') {
    throw new TypeError('originalText and text must be strings');
  }
  if (!Number.isFinite(data.selectionStart) || !Number.isFinite(data.selectionEnd)) {
    throw new TypeError('selectionStart and selectionEnd must be finite numbers');
  }
  const maxLength = normalizeLimit(data.maxLength, TEXT_CLIP_INLINE_EDIT_DEFAULTS.maxLength, 'maxLength');
  const maxLines = normalizeLimit(data.maxLines, TEXT_CLIP_INLINE_EDIT_DEFAULTS.maxLines, 'maxLines');
  const historyLimit = data.historyLimit ?? TEXT_CLIP_INLINE_EDIT_DEFAULTS.historyLimit;
  if (!Number.isInteger(historyLimit) || historyLimit < 0) {
    throw new RangeError('historyLimit must be a non-negative integer');
  }
  if (maxLength !== Infinity && (data.text.length > maxLength || data.originalText.length > maxLength)) {
    throw new RangeError('text exceeds maxLength');
  }
  if (maxLines !== Infinity && lineCountOf(data.text) > maxLines) {
    throw new RangeError('text exceeds maxLines');
  }
  if (data.phase !== IDLE && data.clipId === null) {
    throw new TypeError('active phase requires clipId');
  }
  const start = Math.max(0, Math.min(data.text.length, Math.trunc(data.selectionStart)));
  const end = Math.max(0, Math.min(data.text.length, Math.trunc(data.selectionEnd)));
  return buildController(
    { maxLength, maxLines, historyLimit },
    {
      phase: data.phase,
      clipId: data.clipId,
      originalText: data.originalText,
      text: data.text,
      selectionStart: Math.min(start, end),
      selectionEnd: Math.max(start, end),
    },
  );
}

export function executeInlineEditCommand(controller, command) {
  if (typeof command === 'string') command = { type: command };
  if (!isObject(command) || typeof command.type !== 'string' || command.type.length === 0) {
    return { ok: false, reason: 'invalid-command', state: controller.getState() };
  }
  switch (command.type) {
    case 'start':
      return controller.start(command);
    case 'startFromGesture':
      return controller.startFromGesture(command.gesture, command.clip ?? {});
    case 'doubleClick':
      return controller.onClipDoubleClick(command.clip ?? command);
    case 'clipEnter':
      return controller.startFromGesture('enter', command.clip ?? command);
    case 'insert':
    case 'insertText':
      return controller.insertText(command.value ?? command.text ?? '');
    case 'replaceSelection':
      return controller.replaceSelection(command.value ?? command.text ?? '');
    case 'newline':
    case 'insertNewline':
      return controller.insertNewline();
    case 'setText':
      return controller.setText(command.text ?? '');
    case 'deleteSelection':
      return controller.deleteSelection();
    case 'deleteBackward':
      return controller.deleteBackward(command.unit);
    case 'deleteForward':
      return controller.deleteForward(command.unit);
    case 'setSelection':
      return controller.setSelection(command.start, command.end);
    case 'setCaret':
      return controller.setCaret(command.position ?? command.index);
    case 'selectAll':
      return controller.selectAll();
    case 'move':
      return controller.move(command.direction, command.unit, { extend: command.extend });
    case 'undo':
      return controller.undo();
    case 'redo':
      return controller.redo();
    case 'compositionStart':
      return controller.compositionStart();
    case 'compositionUpdate':
      return controller.compositionUpdate(command.text ?? '');
    case 'compositionEnd':
      return controller.compositionEnd(command.text);
    case 'compositionCancel':
      return controller.compositionCancel();
    case 'key':
      return controller.handleKey(command);
    case 'commit':
      return controller.commit(command);
    case 'blur':
      return controller.handleBlur();
    case 'cancel':
      return controller.cancel(command);
    case 'confirmDelete':
      return controller.confirmDelete();
    case 'cancelDelete':
      return controller.cancelDelete();
    case 'getState':
      return { ok: true, state: controller.getState() };
    case 'getView':
      return { ok: true, view: controller.getView(), state: controller.getState() };
    default:
      return {
        ok: false,
        reason: 'unknown-command',
        type: command.type,
        state: controller.getState(),
      };
  }
}

export function runInlineEditRecipe(controller, steps) {
  if (!Array.isArray(steps)) throw new TypeError('recipe must be an array');
  const results = [];
  for (const step of steps) {
    results.push(executeInlineEditCommand(controller, step));
  }
  return {
    ok: results.every((result) => result.ok),
    results,
    state: controller.getState(),
  };
}

export default createTextClipInlineEdit;
