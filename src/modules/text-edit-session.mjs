/**
 * text-edit-session.mjs
 *
 * DOM 의존 없는 텍스트 클립 인라인 편집 상태 모듈.
 * - 편집 세션 시작/확정/취소, 원본 복원, dirty 판정
 * - 캐럿/선택 이동(문자/단어/줄), 선택 교체/삭제, 줄바꿈 처리
 * - IME composition 중 확정/취소 키 가드
 * - 최대 길이(maxLength) / 빈 텍스트(allowEmpty) 정책
 * - 실행 취소/다시 실행 스택(historyLimit 상한)
 * - UI와 AI가 동일하게 호출할 수 있는 command dispatcher(execute)
 */

const WORD_RE = /[\p{L}\p{N}_]/u;

const graphemeSegmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

/** CRLF / CR 를 LF 로 정규화한다. */
export function normalizeText(value) {
  return String(value ?? '').replace(/\r\n?/g, '\n');
}

/** 텍스트를 EOL 형식으로 변환한다. */
export function toText(text, eol = '\n') {
  return normalizeText(text).replace(/\n/g, eol);
}

function boundariesOf(text) {
  if (text.length === 0) return [0];
  const boundaries = [0];
  if (graphemeSegmenter) {
    for (const seg of graphemeSegmenter.segment(text)) {
      const end = seg.index + seg.segment.length;
      if (end !== boundaries[boundaries.length - 1]) boundaries.push(end);
    }
  } else {
    let i = 0;
    while (i < text.length) {
      const cp = text.codePointAt(i);
      i += cp > 0xffff ? 2 : 1;
      boundaries.push(i);
    }
  }
  if (boundaries[boundaries.length - 1] !== text.length) {
    boundaries.push(text.length);
  }
  return boundaries;
}

function prevBoundary(boundaries, index) {
  let prev = 0;
  for (const b of boundaries) {
    if (b >= index) break;
    prev = b;
  }
  return prev;
}

function nextBoundary(boundaries, index) {
  for (const b of boundaries) {
    if (b > index) return b;
  }
  return boundaries[boundaries.length - 1];
}

function clampToMaxLength(text, maxLength) {
  if (maxLength == null || !Number.isFinite(maxLength)) return text;
  const max = Math.max(0, Math.floor(maxLength));
  if (text.length <= max) return text;
  if (max === 0) return '';
  let out = '';
  for (const b of boundariesOf(text)) {
    if (b === 0) continue;
    const end = b;
    if (end > max) break;
    out = text.slice(0, end);
  }
  return out;
}

function cpLenAt(text, i) {
  if (i >= text.length) return 0;
  const cp = text.codePointAt(i);
  return cp > 0xffff ? 2 : 1;
}

function prevCpStart(text, i) {
  if (i <= 0) return 0;
  if (
    i >= 2 &&
    text.charCodeAt(i - 1) >= 0xdc00 &&
    text.charCodeAt(i - 1) <= 0xdfff &&
    text.charCodeAt(i - 2) >= 0xd800 &&
    text.charCodeAt(i - 2) <= 0xdbff
  ) {
    return i - 2;
  }
  return i - 1;
}

function isWordCharAt(text, i) {
  if (i < 0 || i >= text.length) return false;
  const cp = text.codePointAt(i);
  return WORD_RE.test(String.fromCodePoint(cp));
}

function moveWordRight(text, index) {
  const len = text.length;
  let p = index;
  if (p >= len) return len;
  if (isWordCharAt(text, p)) {
    while (p < len && isWordCharAt(text, p)) p += cpLenAt(text, p);
    return p;
  }
  while (p < len && !isWordCharAt(text, p)) p += cpLenAt(text, p);
  while (p < len && isWordCharAt(text, p)) p += cpLenAt(text, p);
  return p;
}

function moveWordLeft(text, index) {
  let p = index;
  if (p <= 0) return 0;
  let before = prevCpStart(text, p);
  if (isWordCharAt(text, before)) {
    while (p > 0 && isWordCharAt(text, before)) {
      p = before;
      before = prevCpStart(text, p);
    }
    return p;
  }
  while (p > 0 && !isWordCharAt(text, before)) {
    p = before;
    before = prevCpStart(text, p);
  }
  while (p > 0 && isWordCharAt(text, before)) {
    p = before;
    before = prevCpStart(text, p);
  }
  return p;
}

function lineStartOf(text, index) {
  const nl = text.lastIndexOf('\n', index - 1);
  return nl === -1 ? 0 : nl + 1;
}

function lineEndOf(text, index) {
  const nl = text.indexOf('\n', index);
  return nl === -1 ? text.length : nl;
}

function lineStartsOf(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '\n') starts.push(i + 1);
  }
  return starts;
}

function moveVertical(text, index, direction) {
  const starts = lineStartsOf(text);
  let line = 0;
  for (let i = 0; i < starts.length; i += 1) {
    if (starts[i] <= index) line = i;
    else break;
  }
  const column = index - starts[line];
  const lineEndAt = (li) =>
    li + 1 < starts.length ? starts[li + 1] - 1 : text.length;
  if (direction === 'up') {
    if (line === 0) return 0;
    const target = line - 1;
    return Math.min(starts[target] + column, lineEndAt(target));
  }
  // down
  if (line === starts.length - 1) return text.length;
  const target = line + 1;
  return Math.min(starts[target] + column, lineEndAt(target));
}

export function createTextEditSession(options = {}) {
  const {
    maxLength = Infinity,
    allowEmpty = true,
    historyLimit = 50,
  } = options;

  const normalizedMax =
    maxLength == null || !Number.isFinite(maxLength)
      ? Infinity
      : Math.max(0, Math.floor(maxLength));
  const normalizedHistoryLimit = Math.max(0, Math.floor(historyLimit));

  const initial = clampToMaxLength(normalizeText(options.text ?? ''), normalizedMax);

  const state = {
    active: true,
    originalText: initial,
    text: initial,
    anchor: initial.length,
    focus: initial.length,
    composing: false,
    comp: null,
    undo: [],
    redo: [],
  };

  const listeners = new Set();

  function clampIndex(text, value) {
    const n = Number.isFinite(value) ? Math.trunc(value) : 0;
    return Math.max(0, Math.min(text.length, n));
  }

  function selectionStart() {
    return Math.min(state.anchor, state.focus);
  }

  function selectionEnd() {
    return Math.max(state.anchor, state.focus);
  }

  function getState() {
    return {
      active: state.active,
      text: state.text,
      originalText: state.originalText,
      dirty: state.text !== state.originalText,
      selectionStart: selectionStart(),
      selectionEnd: selectionEnd(),
      anchor: state.anchor,
      focus: state.focus,
      composing: state.composing,
      canUndo: state.undo.length > 0,
      canRedo: state.redo.length > 0,
      undoDepth: state.undo.length,
      redoDepth: state.redo.length,
      maxLength: normalizedMax,
      allowEmpty,
      historyLimit: normalizedHistoryLimit,
    };
  }

  function emit() {
    if (listeners.size === 0) return;
    const snapshot = getState();
    for (const fn of [...listeners]) {
      try {
        fn(snapshot);
      } catch {
        // UI 콜백 오류가 편집 상태를 깨뜨리지 않도록 무시
      }
    }
  }

  function pushSnapshot(snapshot) {
    if (normalizedHistoryLimit <= 0) return;
    state.undo.push(snapshot);
    while (state.undo.length > normalizedHistoryLimit) state.undo.shift();
  }

  function pushUndo() {
    pushSnapshot({
      text: state.text,
      anchor: state.anchor,
      focus: state.focus,
    });
  }

  function pushRedo(snapshot) {
    if (normalizedHistoryLimit <= 0) return;
    state.redo.push(snapshot);
    while (state.redo.length > normalizedHistoryLimit) state.redo.shift();
  }

  function applyText(nextText, nextAnchor, nextFocus, { history = true } = {}) {
    const clampedText = clampToMaxLength(normalizeText(nextText), normalizedMax);
    const textChanged = clampedText !== state.text;
    const anchor = clampIndex(clampedText, nextAnchor);
    const focus = clampIndex(clampedText, nextFocus);
    const selectionChanged = anchor !== state.anchor || focus !== state.focus;
    if (textChanged && history) pushUndo();
    if (textChanged) {
      state.text = clampedText;
      state.redo = [];
    }
    state.anchor = anchor;
    state.focus = focus;
    if (textChanged || selectionChanged) emit();
    return textChanged;
  }

  function fail(reason, extra = {}) {
    return { ok: false, reason, ...extra };
  }

  function guardActive() {
    return state.active ? null : fail('inactive');
  }

  function guardEditable() {
    if (!state.active) return fail('inactive');
    if (state.composing) return fail('composing');
    return null;
  }

  function normalizeSelection(start, end) {
    let a = clampIndex(state.text, start);
    let b = clampIndex(state.text, end == null ? start : end);
    if (b < a) [a, b] = [b, a];
    return [a, b];
  }

  function finishComposition() {
    if (!state.composing) return;
    const pre = state.comp?.pre;
    state.composing = false;
    state.comp = null;
    if (pre && pre.text !== state.text) {
      pushSnapshot(pre);
      state.redo = [];
    }
  }

  const session = {
    get text() {
      return state.text;
    },
    get originalText() {
      return state.originalText;
    },
    get dirty() {
      return state.text !== state.originalText;
    },
    get active() {
      return state.active;
    },
    get composing() {
      return state.composing;
    },
    get selectionStart() {
      return selectionStart();
    },
    get selectionEnd() {
      return selectionEnd();
    },
    get anchor() {
      return state.anchor;
    },
    get focus() {
      return state.focus;
    },

    getState,
    subscribe(fn) {
      if (typeof fn !== 'function') return () => {};
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    /** 편집 세션 시작(또는 재시작). 기본 캐럿은 텍스트 끝. */
    start(opts = {}) {
      const raw =
        typeof opts === 'string'
          ? opts
          : opts && typeof opts.text === 'string'
            ? opts.text
            : state.text;
      const base = clampToMaxLength(normalizeText(raw), normalizedMax);
      state.active = true;
      state.originalText = base;
      state.text = base;
      state.anchor = base.length;
      state.focus = base.length;
      state.composing = false;
      state.comp = null;
      state.undo = [];
      state.redo = [];
      emit();
      return { ok: true, ...getState() };
    },

    /** 편집 확정. IME 조합 중에는 force 없이 확정되지 않는다. */
    commit(opts = {}) {
      if (!state.active) return fail('inactive');
      const force = Boolean(opts && opts.force);
      if (state.composing) {
        if (!force) return fail('composing');
        finishComposition();
      }
      if (!allowEmpty && state.text.length === 0) {
        return fail('empty');
      }
      const changed = state.text !== state.originalText;
      state.originalText = state.text;
      state.active = false;
      emit();
      return { ok: true, text: state.text, changed, dirty: false };
    },

    /** 편집 취소. 원본 텍스트로 복원하고 세션 종료. */
    cancel(opts = {}) {
      if (!state.active) return fail('inactive');
      const force = Boolean(opts && opts.force);
      if (state.composing && !force) return fail('composing');
      const changed = state.text !== state.originalText;
      const restored = state.originalText;
      state.text = restored;
      state.anchor = clampIndex(restored, state.anchor);
      state.focus = clampIndex(restored, state.focus);
      state.composing = false;
      state.comp = null;
      state.undo = [];
      state.redo = [];
      state.active = false;
      emit();
      return { ok: true, text: restored, changed };
    },

    /** 세션을 유지한 채 원본 텍스트로 되돌린다(실행 취소 가능). */
    restoreOriginal() {
      const guard = guardEditable();
      if (guard) return guard;
      const a = clampIndex(state.originalText, state.anchor);
      const f = clampIndex(state.originalText, state.focus);
      const changed = applyText(state.originalText, a, f);
      return { ok: true, changed, text: state.text };
    },

    insertText(raw) {
      const guard = guardEditable();
      if (guard) return guard;
      const incoming = normalizeText(raw ?? '');
      const [start, end] = normalizeSelection(selectionStart(), selectionEnd());
      const available = Math.max(
        0,
        normalizedMax - (state.text.length - (end - start)),
      );
      const inserted = clampToMaxLength(incoming, available);
      if (inserted.length === 0 && start === end) {
        return { ok: true, changed: false, text: state.text, inserted: '' };
      }
      const next = state.text.slice(0, start) + inserted + state.text.slice(end);
      const caret = start + inserted.length;
      const changed = applyText(next, caret, caret);
      return {
        ok: true,
        changed,
        text: state.text,
        inserted,
        truncated: inserted !== incoming,
      };
    },

    replaceSelection(raw) {
      return session.insertText(raw);
    },

    insertNewline() {
      return session.insertText('\n');
    },

    deleteSelection() {
      const guard = guardEditable();
      if (guard) return guard;
      const [start, end] = normalizeSelection(selectionStart(), selectionEnd());
      if (start === end) return { ok: true, changed: false, text: state.text };
      const next = state.text.slice(0, start) + state.text.slice(end);
      const changed = applyText(next, start, start);
      return { ok: true, changed, text: state.text };
    },

    deleteBackward(unit = 'char') {
      const guard = guardEditable();
      if (guard) return guard;
      const [selStart, selEnd] = normalizeSelection(
        selectionStart(),
        selectionEnd(),
      );
      if (selStart !== selEnd) {
        const next = state.text.slice(0, selStart) + state.text.slice(selEnd);
        const changed = applyText(next, selStart, selStart);
        return { ok: true, changed, text: state.text };
      }
      const focus = state.focus;
      if (focus === 0) return { ok: true, changed: false, text: state.text };
      let from;
      if (unit === 'word') {
        from = moveWordLeft(state.text, focus);
      } else if (unit === 'line') {
        const ls = lineStartOf(state.text, focus);
        from = focus > ls ? ls : focus - 1;
      } else {
        from = prevBoundary(boundariesOf(state.text), focus);
      }
      const next = state.text.slice(0, from) + state.text.slice(focus);
      const changed = applyText(next, from, from);
      return { ok: true, changed, text: state.text };
    },

    deleteForward(unit = 'char') {
      const guard = guardEditable();
      if (guard) return guard;
      const [selStart, selEnd] = normalizeSelection(
        selectionStart(),
        selectionEnd(),
      );
      if (selStart !== selEnd) {
        const next = state.text.slice(0, selStart) + state.text.slice(selEnd);
        const changed = applyText(next, selStart, selStart);
        return { ok: true, changed, text: state.text };
      }
      const focus = state.focus;
      if (focus >= state.text.length) {
        return { ok: true, changed: false, text: state.text };
      }
      let to;
      if (unit === 'word') {
        to = moveWordRight(state.text, focus);
      } else if (unit === 'line') {
        const le = lineEndOf(state.text, focus);
        to = focus < le ? le : focus + 1;
      } else {
        to = nextBoundary(boundariesOf(state.text), focus);
      }
      const next = state.text.slice(0, focus) + state.text.slice(to);
      const changed = applyText(next, focus, focus);
      return { ok: true, changed, text: state.text };
    },

    setText(raw) {
      const guard = guardEditable();
      if (guard) return guard;
      const next = normalizeText(raw ?? '');
      const changed = applyText(next, next.length, next.length);
      return { ok: true, changed, text: state.text };
    },

    setSelection(start, end = start) {
      const guard = guardActive();
      if (guard) return guard;
      const [a, b] = normalizeSelection(start, end);
      const changed = a !== state.anchor || b !== state.focus;
      state.anchor = a;
      state.focus = b;
      if (changed) emit();
      return {
        ok: true,
        changed,
        selectionStart: selectionStart(),
        selectionEnd: selectionEnd(),
      };
    },

    setCaret(index) {
      return session.setSelection(index, index);
    },

    selectAll() {
      return session.setSelection(0, state.text.length);
    },

    move(direction, unit = 'char', opts = {}) {
      const guard = guardActive();
      if (guard) return guard;
      const extend = Boolean(opts && opts.extend);
      const dir = String(direction);
      const unitName = unit || 'char';

      if (!extend && state.anchor !== state.focus) {
        const collapsed =
          dir === 'left' || dir === 'up' ? selectionStart() : selectionEnd();
        const changed = state.anchor !== collapsed || state.focus !== collapsed;
        state.anchor = collapsed;
        state.focus = collapsed;
        if (changed) emit();
        return {
          ok: true,
          anchor: state.anchor,
          focus: state.focus,
          selectionStart: selectionStart(),
          selectionEnd: selectionEnd(),
        };
      }

      const boundaries =
        unitName === 'char' ? boundariesOf(state.text) : null;
      let target = state.focus;
      if (dir === 'left') {
        if (unitName === 'word') target = moveWordLeft(state.text, target);
        else if (unitName === 'line') target = lineStartOf(state.text, target);
        else target = prevBoundary(boundaries, target);
      } else if (dir === 'right') {
        if (unitName === 'word') target = moveWordRight(state.text, target);
        else if (unitName === 'line') target = lineEndOf(state.text, target);
        else target = nextBoundary(boundaries, target);
      } else if (dir === 'up') {
        target = moveVertical(state.text, target, 'up');
      } else if (dir === 'down') {
        target = moveVertical(state.text, target, 'down');
      } else {
        return fail('invalid-direction', { direction: dir });
      }

      const anchor = extend ? state.anchor : target;
      const changed = anchor !== state.anchor || target !== state.focus;
      state.anchor = anchor;
      state.focus = target;
      if (changed) emit();
      return {
        ok: true,
        anchor: state.anchor,
        focus: state.focus,
        selectionStart: selectionStart(),
        selectionEnd: selectionEnd(),
      };
    },

    undo() {
      const guard = guardEditable();
      if (guard) return guard;
      if (state.undo.length === 0) {
        return { ok: true, changed: false, text: state.text };
      }
      const snapshot = state.undo.pop();
      pushRedo({
        text: state.text,
        anchor: state.anchor,
        focus: state.focus,
      });
      state.text = snapshot.text;
      state.anchor = clampIndex(state.text, snapshot.anchor);
      state.focus = clampIndex(state.text, snapshot.focus);
      emit();
      return { ok: true, changed: true, text: state.text };
    },

    redo() {
      const guard = guardEditable();
      if (guard) return guard;
      if (state.redo.length === 0) {
        return { ok: true, changed: false, text: state.text };
      }
      const snapshot = state.redo.pop();
      pushUndo();
      state.text = snapshot.text;
      state.anchor = clampIndex(state.text, snapshot.anchor);
      state.focus = clampIndex(state.text, snapshot.focus);
      emit();
      return { ok: true, changed: true, text: state.text };
    },

    compositionStart() {
      const guard = guardActive();
      if (guard) return guard;
      if (state.composing) {
        return { ok: true, already: true, text: state.text };
      }
      const [start, end] = normalizeSelection(selectionStart(), selectionEnd());
      state.comp = {
        pre: {
          text: state.text,
          anchor: state.anchor,
          focus: state.focus,
        },
        before: state.text.slice(0, start),
        after: state.text.slice(end),
        start,
      };
      state.composing = true;
      emit();
      return { ok: true, text: state.text };
    },

    compositionUpdate(raw) {
      if (!state.active) return fail('inactive');
      if (!state.composing || !state.comp) return fail('not-composing');
      const incoming = normalizeText(raw ?? '');
      const fixedLength = state.comp.before.length + state.comp.after.length;
      const available = Math.max(0, normalizedMax - fixedLength);
      const data = clampToMaxLength(incoming, available);
      state.text = state.comp.before + data + state.comp.after;
      const caret = state.comp.start + data.length;
      state.anchor = caret;
      state.focus = caret;
      emit();
      return {
        ok: true,
        text: state.text,
        data,
        truncated: data !== incoming,
      };
    },

    compositionEnd(raw) {
      if (!state.active) return fail('inactive');
      if (!state.composing || !state.comp) return fail('not-composing');
      if (raw != null) {
        const incoming = normalizeText(raw);
        const fixedLength =
          state.comp.before.length + state.comp.after.length;
        const available = Math.max(0, normalizedMax - fixedLength);
        const data = clampToMaxLength(incoming, available);
        state.text = state.comp.before + data + state.comp.after;
        const caret = state.comp.start + data.length;
        state.anchor = caret;
        state.focus = caret;
      }
      const pre = state.comp.pre;
      const changed = state.text !== pre.text;
      finishComposition();
      emit();
      return { ok: true, text: state.text, changed };
    },

    compositionCancel() {
      if (!state.active) return fail('inactive');
      if (!state.composing || !state.comp) return fail('not-composing');
      const pre = state.comp.pre;
      state.text = pre.text;
      state.anchor = clampIndex(state.text, pre.anchor);
      state.focus = clampIndex(state.text, pre.focus);
      state.composing = false;
      state.comp = null;
      emit();
      return { ok: true, text: state.text, changed: false };
    },

    /**
     * 키 이벤트 처리. IME 조합 중이면 Enter/Escape 등이 편집 종료로 새지 않도록
     * guarded:true, handled:false 를 반환한다.
     */
    handleKey(event = {}) {
      if (!state.active) return fail('inactive');
      const key = event.key;
      const isComposing =
        state.composing || Boolean(event.isComposing) || event.keyCode === 229;
      if (isComposing) {
        return {
          handled: false,
          guarded: true,
          reason: 'composing',
          key,
        };
      }
      const mod = Boolean(event.ctrlKey || event.metaKey);
      const shift = Boolean(event.shiftKey);

      if (key === 'Escape') {
        const result = session.cancel();
        return { handled: true, action: 'cancel', result };
      }
      if (key === 'Enter') {
        if (mod) {
          const result = session.commit();
          return { handled: true, action: 'commit', result };
        }
        const result = session.insertNewline();
        return { handled: true, action: 'newline', result };
      }
      if (key === 'Backspace') {
        const result = session.deleteBackward(mod ? 'word' : 'char');
        return { handled: true, action: 'deleteBackward', result };
      }
      if (key === 'Delete') {
        const result = session.deleteForward(mod ? 'word' : 'char');
        return { handled: true, action: 'deleteForward', result };
      }
      if (key === 'ArrowLeft' || key === 'ArrowRight') {
        const direction = key === 'ArrowLeft' ? 'left' : 'right';
        const unit = mod ? 'word' : 'char';
        const result = session.move(direction, unit, { extend: shift });
        return { handled: true, action: 'move', result };
      }
      if (key === 'ArrowUp' || key === 'ArrowDown') {
        const direction = key === 'ArrowUp' ? 'up' : 'down';
        const result = session.move(direction, 'line', { extend: shift });
        return { handled: true, action: 'move', result };
      }
      if (key === 'Home' || key === 'End') {
        const direction = key === 'Home' ? 'left' : 'right';
        const result = session.move(direction, 'line', { extend: shift });
        return { handled: true, action: 'move', result };
      }
      if (mod && (key === 'a' || key === 'A')) {
        const result = session.selectAll();
        return { handled: true, action: 'selectAll', result };
      }
      if (mod && (key === 'z' || key === 'Z')) {
        const result = shift ? session.redo() : session.undo();
        return {
          handled: true,
          action: shift ? 'redo' : 'undo',
          result,
        };
      }
      return { handled: false, reason: 'unhandled-key', key };
    },

    /** UI/AI 공용 명령 디스패처. */
    execute(command) {
      if (typeof command === 'string') command = { type: command };
      if (!command || typeof command !== 'object' || !command.type) {
        return fail('invalid-command');
      }
      const cmd = command;
      switch (cmd.type) {
        case 'start':
          return session.start(cmd);
        case 'commit':
          return session.commit(cmd);
        case 'cancel':
          return session.cancel(cmd);
        case 'restoreOriginal':
          return session.restoreOriginal();
        case 'insert':
          return session.insertText(cmd.text);
        case 'replaceSelection':
          return session.replaceSelection(cmd.text);
        case 'newline':
          return session.insertNewline();
        case 'deleteSelection':
          return session.deleteSelection();
        case 'deleteBackward':
          return session.deleteBackward(cmd.unit);
        case 'deleteForward':
          return session.deleteForward(cmd.unit);
        case 'setText':
          return session.setText(cmd.text);
        case 'select':
          return session.setSelection(cmd.start, cmd.end);
        case 'setCaret':
          return session.setCaret(cmd.index);
        case 'selectAll':
          return session.selectAll();
        case 'move':
          return session.move(cmd.direction, cmd.unit, {
            extend: cmd.extend,
          });
        case 'undo':
          return session.undo();
        case 'redo':
          return session.redo();
        case 'compositionStart':
          return session.compositionStart();
        case 'compositionUpdate':
          return session.compositionUpdate(cmd.text);
        case 'compositionEnd':
          return session.compositionEnd(cmd.text);
        case 'compositionCancel':
          return session.compositionCancel();
        case 'key':
          return session.handleKey(cmd);
        case 'getState':
          return { ok: true, state: getState() };
        default:
          return fail('unknown-command', { command: cmd.type });
      }
    },
  };

  return session;
}

export default createTextEditSession;
