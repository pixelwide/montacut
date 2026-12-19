// 프로젝트 닫기·새 프로젝트 열기 시 미저장 변경 확인 대화상자 상태 계산 (DOM 의존 없는 순수 모듈)

export const CLOSE_PHASES = Object.freeze({
  EDITING: 'editing',
  CONFIRM_INTERRUPT: 'confirm-interrupt',
  UNSAVED: 'unsaved',
  SAVING: 'saving',
  SAVE_FAILED: 'save-failed',
  CLOSED: 'closed',
});

export const CLOSE_CHOICES = Object.freeze({
  SAVE: 'save',
  DISCARD: 'discard',
  CANCEL: 'cancel',
});

export const CLOSE_VERDICTS = Object.freeze({
  CLOSED_IMMEDIATELY: 'closed-immediately',
  SHOW_DIALOG: 'show-dialog',
  CONFIRM_INTERRUPT: 'confirm-interrupt',
  ALREADY_CLOSED: 'already-closed',
  IGNORED_SAVING: 'ignored-saving',
  IGNORED_DIALOG_OPEN: 'ignored-dialog-open',
  SAVING: 'saving',
  SAVE_FAILED: 'save-failed',
  CLOSED_AFTER_SAVE: 'closed-after-save',
  CLOSED_DISCARDED: 'closed-discarded',
  CANCELLED: 'cancelled',
});

export const CLOSE_INTENTS = Object.freeze({
  CLOSE: 'close',
  OPEN_NEW: 'open-new',
});

export const CLOSE_ACTIVE_WORK = Object.freeze({
  NONE: 'none',
  RENDER: 'render',
  EXPORT: 'export',
});

export const CLOSE_DIALOG_VARIANTS = Object.freeze({
  INTERRUPT: 'interrupt',
  UNSAVED: 'unsaved',
  AUTOSAVE_LATEST: 'autosave-latest',
  SAVING: 'saving',
  SAVE_FAILED: 'save-failed',
});

export const CLOSE_ICONS = Object.freeze({
  SAVE: 'save',
  DISCARD: 'trash',
  CANCEL: 'close',
  INTERRUPT: 'stop',
  KEEP_EDITING: 'play',
  AUTOSAVE: 'autosave',
  ALERT: 'alert',
});

export const CLOSE_MESSAGE_KEYS = Object.freeze({
  titleUnsaved: 'project.close.unsaved.title',
  messageUnsaved: 'project.close.unsaved.message',
  noticeAutosaveLatest: 'project.close.unsaved.autosaveLatest',
  titleInterrupt: 'project.close.confirmInterrupt.title',
  messageInterruptRender: 'project.close.confirmInterrupt.render',
  messageInterruptExport: 'project.close.confirmInterrupt.export',
  messageSaving: 'project.close.saving',
  messageSaveFailed: 'project.close.saveFailed',
  actionSave: 'project.close.action.save',
  actionRetry: 'project.close.action.retry',
  actionDiscard: 'project.close.action.discard',
  actionCancel: 'project.close.action.cancel',
  actionInterrupt: 'project.close.action.interrupt',
  actionKeepEditing: 'project.close.action.keepEditing',
});

export const CLOSE_ERROR_CODES = Object.freeze({
  UNKNOWN_CHOICE: 'UNKNOWN_CHOICE',
  INVALID_PHASE: 'INVALID_PHASE',
  NO_PENDING_CLOSE: 'NO_PENDING_CLOSE',
  INTERRUPT_CONFIRMATION_REQUIRED: 'INTERRUPT_CONFIRMATION_REQUIRED',
});

const STATE_VERSION = 1;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

function assertBoolean(value, name) {
  if (typeof value !== 'boolean') throw new TypeError(`${name} must be a boolean`);
  return value;
}

function normalizeOptionalId(value, name) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${name} must be a non-empty string or null`);
  }
  return value;
}

function normalizeOptionalRevision(value, name) {
  if (value === undefined || value === null) return null;
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative integer or null`);
  }
  return value;
}

function normalizePlayheadFrame(value, name = 'playheadFrame') {
  if (value === undefined) return 0;
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative integer`);
  }
  return value;
}

function normalizeSelection(input) {
  if (input === undefined || input === null) {
    return { clipIds: [], trackId: null, subtitleId: null, beatId: null };
  }
  if (!isPlainObject(input)) throw new TypeError('selection must be an object');
  const rawClipIds = input.clipIds ?? [];
  if (!Array.isArray(rawClipIds)) throw new TypeError('selection.clipIds must be an array');
  const clipIds = [];
  for (const id of rawClipIds) {
    if (typeof id !== 'string' || id.trim() === '') {
      throw new TypeError('selection.clipIds must contain non-empty strings');
    }
    if (!clipIds.includes(id)) clipIds.push(id);
  }
  return {
    clipIds,
    trackId: normalizeOptionalId(input.trackId, 'selection.trackId'),
    subtitleId: normalizeOptionalId(input.subtitleId, 'selection.subtitleId'),
    beatId: normalizeOptionalId(input.beatId, 'selection.beatId'),
  };
}

function validateSelection(selection, name = 'selection') {
  if (!isPlainObject(selection)) throw new TypeError(`${name} must be an object`);
  if (!Array.isArray(selection.clipIds)) throw new TypeError(`${name}.clipIds must be an array`);
  for (const id of selection.clipIds) {
    if (typeof id !== 'string' || id.trim() === '') {
      throw new TypeError(`${name}.clipIds must contain non-empty strings`);
    }
  }
  for (const key of ['trackId', 'subtitleId', 'beatId']) {
    const value = selection[key];
    if (value !== null && (typeof value !== 'string' || value.trim() === '')) {
      throw new TypeError(`${name}.${key} must be a non-empty string or null`);
    }
  }
  return selection;
}

function cloneSelection(selection) {
  return {
    clipIds: [...selection.clipIds],
    trackId: selection.trackId,
    subtitleId: selection.subtitleId,
    beatId: selection.beatId,
  };
}

function normalizeActiveWork(input) {
  if (input === undefined || input === null || input === CLOSE_ACTIVE_WORK.NONE) {
    return CLOSE_ACTIVE_WORK.NONE;
  }
  if (typeof input === 'string') {
    if (input === CLOSE_ACTIVE_WORK.RENDER || input === CLOSE_ACTIVE_WORK.EXPORT) return input;
    throw new RangeError(`unsupported activeWork: ${input}`);
  }
  if (!isPlainObject(input)) throw new TypeError('activeWork must be a string or object');
  if (input.kind !== undefined) return normalizeActiveWork(input.kind);
  if (input.rendering !== undefined) assertBoolean(input.rendering, 'activeWork.rendering');
  if (input.exporting !== undefined) assertBoolean(input.exporting, 'activeWork.exporting');
  // 렌더와 내보내기가 동시에 진행 중이면 렌더 중단 확인을 먼저 묻는다.
  if (input.rendering === true) return CLOSE_ACTIVE_WORK.RENDER;
  if (input.exporting === true) return CLOSE_ACTIVE_WORK.EXPORT;
  return CLOSE_ACTIVE_WORK.NONE;
}

function normalizeAutosave(input, options = {}) {
  const projectRevision = normalizeOptionalRevision(options.projectRevision, 'projectRevision');
  const lastManualSaveRevision = normalizeOptionalRevision(
    options.lastManualSaveRevision,
    'lastManualSaveRevision'
  );
  if (input === undefined || input === null) {
    return { available: false, isLatest: false, revision: null, savedAt: null };
  }
  if (!isPlainObject(input)) throw new TypeError('autosave must be an object');
  const revision = normalizeOptionalRevision(input.revision, 'autosave.revision');
  let savedAt = input.savedAt ?? null;
  if (savedAt !== null) {
    if (typeof savedAt !== 'string' || savedAt.trim() === '') {
      throw new TypeError('autosave.savedAt must be a non-empty string or null');
    }
  }
  if (input.available !== undefined) assertBoolean(input.available, 'autosave.available');
  if (input.isLatest !== undefined) assertBoolean(input.isLatest, 'autosave.isLatest');

  let available;
  if (input.available !== undefined) available = input.available;
  else if (input.isLatest === true) available = true;
  else available = revision !== null || savedAt !== null;

  let isLatest;
  if (input.isLatest !== undefined) isLatest = input.isLatest;
  else if (revision !== null && projectRevision !== null) {
    isLatest =
      revision === projectRevision &&
      (lastManualSaveRevision === null || revision > lastManualSaveRevision);
  } else isLatest = false;

  if (!available) isLatest = false;
  return { available, isLatest, revision, savedAt };
}

function validateAutosave(autosave) {
  if (!isPlainObject(autosave)) throw new TypeError('state.autosave must be an object');
  assertBoolean(autosave.available, 'state.autosave.available');
  assertBoolean(autosave.isLatest, 'state.autosave.isLatest');
  if (autosave.revision !== null) {
    if (!Number.isSafeInteger(autosave.revision) || autosave.revision < 0) {
      throw new TypeError('state.autosave.revision is invalid');
    }
  }
  if (autosave.savedAt !== null) {
    if (typeof autosave.savedAt !== 'string' || autosave.savedAt.trim() === '') {
      throw new TypeError('state.autosave.savedAt is invalid');
    }
  }
  if (autosave.isLatest && !autosave.available) {
    throw new TypeError('state.autosave.isLatest requires available=true');
  }
  return autosave;
}

function normalizeSaveError(error) {
  if (error === undefined || error === null) return 'save failed';
  if (typeof error === 'string') {
    if (error.trim() === '') throw new TypeError('save error must be a non-empty string');
    return error;
  }
  if (error instanceof Error) {
    if (typeof error.message === 'string' && error.message.trim() !== '') return error.message;
    return error.name || 'Error';
  }
  if (isPlainObject(error)) {
    const code = typeof error.code === 'string' && error.code.trim() !== '' ? error.code : null;
    const message = typeof error.message === 'string' ? error.message : '';
    if (code !== null && message.trim() !== '') return `${code}: ${message}`;
    if (code !== null) return code;
    if (message.trim() !== '') return message;
  }
  throw new TypeError('save error must be a non-empty string, Error, or object with code/message');
}

function assertIntent(intent) {
  if (intent !== CLOSE_INTENTS.CLOSE && intent !== CLOSE_INTENTS.OPEN_NEW) {
    throw new RangeError(`unsupported close intent: ${String(intent)}`);
  }
  return intent;
}

function captureView(state) {
  return deepFreeze({
    selection: cloneSelection(state.selection),
    playheadFrame: state.playheadFrame,
  });
}

function makeRestorePlan(view) {
  return deepFreeze({
    resumeEditing: true,
    selection: cloneSelection(view.selection),
    playheadFrame: view.playheadFrame,
  });
}

function freezeState(state) {
  return deepFreeze(state);
}

function validateState(state) {
  if (!isPlainObject(state)) throw new TypeError('state must be an object');
  if (state.version !== STATE_VERSION) throw new TypeError('state.version is unsupported');
  normalizeOptionalId(state.projectId, 'state.projectId');
  assertBoolean(state.open, 'state.open');
  assertBoolean(state.dirty, 'state.dirty');
  validateAutosave(state.autosave);
  if (
    state.activeWork !== CLOSE_ACTIVE_WORK.NONE &&
    state.activeWork !== CLOSE_ACTIVE_WORK.RENDER &&
    state.activeWork !== CLOSE_ACTIVE_WORK.EXPORT
  ) {
    throw new TypeError('state.activeWork is invalid');
  }
  validateSelection(state.selection, 'state.selection');
  normalizePlayheadFrame(state.playheadFrame, 'state.playheadFrame');
  if (!Object.values(CLOSE_PHASES).includes(state.phase)) {
    throw new TypeError('state.phase is invalid');
  }
  if (state.lastVerdict !== null && !Object.values(CLOSE_VERDICTS).includes(state.lastVerdict)) {
    throw new TypeError('state.lastVerdict is invalid');
  }
  assertIntent(state.pendingIntent);
  if (state.pendingView !== null) {
    if (!isPlainObject(state.pendingView)) throw new TypeError('state.pendingView is invalid');
    validateSelection(state.pendingView.selection, 'state.pendingView.selection');
    normalizePlayheadFrame(state.pendingView.playheadFrame, 'state.pendingView.playheadFrame');
  }
  if (state.restorePlan !== null) {
    if (!isPlainObject(state.restorePlan)) throw new TypeError('state.restorePlan is invalid');
    if (state.restorePlan.resumeEditing !== true) {
      throw new TypeError('state.restorePlan.resumeEditing must be true');
    }
    validateSelection(state.restorePlan.selection, 'state.restorePlan.selection');
    normalizePlayheadFrame(state.restorePlan.playheadFrame, 'state.restorePlan.playheadFrame');
  }
  if (
    state.interruptedWork !== null &&
    state.interruptedWork !== CLOSE_ACTIVE_WORK.RENDER &&
    state.interruptedWork !== CLOSE_ACTIVE_WORK.EXPORT
  ) {
    throw new TypeError('state.interruptedWork is invalid');
  }
  assertBoolean(state.discardedChanges, 'state.discardedChanges');
  if (state.error !== null && (typeof state.error !== 'string' || state.error.trim() === '')) {
    throw new TypeError('state.error is invalid');
  }

  if (state.phase === CLOSE_PHASES.CLOSED) {
    if (state.open !== false) throw new TypeError('closed state must have open=false');
    if (state.pendingView !== null) throw new TypeError('closed state must not keep pendingView');
  } else if (state.open !== true) {
    throw new TypeError('open phase state must have open=true');
  }
  if (state.phase === CLOSE_PHASES.EDITING && state.pendingView !== null) {
    throw new TypeError('editing state must not keep pendingView');
  }
  if (
    state.phase === CLOSE_PHASES.CONFIRM_INTERRUPT ||
    state.phase === CLOSE_PHASES.UNSAVED ||
    state.phase === CLOSE_PHASES.SAVING ||
    state.phase === CLOSE_PHASES.SAVE_FAILED
  ) {
    if (state.pendingView === null) throw new TypeError('dialog phase requires pendingView');
  }
  if (
    state.phase === CLOSE_PHASES.CONFIRM_INTERRUPT &&
    state.activeWork === CLOSE_ACTIVE_WORK.NONE
  ) {
    throw new TypeError('confirm-interrupt phase requires activeWork');
  }
  if (
    (state.phase === CLOSE_PHASES.UNSAVED ||
      state.phase === CLOSE_PHASES.SAVING ||
      state.phase === CLOSE_PHASES.SAVE_FAILED) &&
    state.activeWork !== CLOSE_ACTIVE_WORK.NONE
  ) {
    throw new TypeError('unsaved dialog phases require activeWork=none');
  }
  return state;
}

export function createProjectCloseState(options = {}) {
  if (!isPlainObject(options)) throw new TypeError('options must be an object');
  const projectId = normalizeOptionalId(options.projectId, 'projectId');
  const open = options.open === undefined ? true : assertBoolean(options.open, 'open');
  const dirty = options.dirty === undefined ? false : assertBoolean(options.dirty, 'dirty');
  const activeWork = normalizeActiveWork(options.activeWork);
  const selection = normalizeSelection(options.selection);
  const playheadFrame = normalizePlayheadFrame(options.playheadFrame);
  const autosave = normalizeAutosave(options.autosave, {
    projectRevision: options.projectRevision,
    lastManualSaveRevision: options.lastManualSaveRevision,
  });
  const pendingIntent = assertIntent(options.pendingIntent ?? CLOSE_INTENTS.CLOSE);

  return freezeState({
    version: STATE_VERSION,
    projectId,
    open,
    dirty,
    autosave,
    activeWork,
    selection,
    playheadFrame,
    phase: open ? CLOSE_PHASES.EDITING : CLOSE_PHASES.CLOSED,
    lastVerdict: null,
    pendingIntent,
    pendingView: null,
    restorePlan: null,
    interruptedWork: null,
    discardedChanges: false,
    error: null,
  });
}

export function evaluateCloseRequest(state) {
  validateState(state);
  if (!state.open || state.phase === CLOSE_PHASES.CLOSED) {
    return Object.freeze({
      verdict: CLOSE_VERDICTS.ALREADY_CLOSED,
      phase: CLOSE_PHASES.CLOSED,
      activeWork: state.activeWork,
      dirty: state.dirty,
      autosaveLatest: false,
      dialogVariant: null,
      messageKey: null,
    });
  }
  if (state.phase === CLOSE_PHASES.SAVING) {
    return Object.freeze({
      verdict: CLOSE_VERDICTS.IGNORED_SAVING,
      phase: state.phase,
      activeWork: state.activeWork,
      dirty: state.dirty,
      autosaveLatest: false,
      dialogVariant: CLOSE_DIALOG_VARIANTS.SAVING,
      messageKey: CLOSE_MESSAGE_KEYS.messageSaving,
    });
  }
  if (state.phase === CLOSE_PHASES.SAVE_FAILED) {
    return Object.freeze({
      verdict: CLOSE_VERDICTS.SAVE_FAILED,
      phase: state.phase,
      activeWork: state.activeWork,
      dirty: state.dirty,
      autosaveLatest: false,
      dialogVariant: CLOSE_DIALOG_VARIANTS.SAVE_FAILED,
      messageKey: CLOSE_MESSAGE_KEYS.messageSaveFailed,
    });
  }
  if (state.phase === CLOSE_PHASES.CONFIRM_INTERRUPT || state.activeWork !== CLOSE_ACTIVE_WORK.NONE) {
    const work = state.activeWork;
    return Object.freeze({
      verdict: CLOSE_VERDICTS.CONFIRM_INTERRUPT,
      phase: CLOSE_PHASES.CONFIRM_INTERRUPT,
      activeWork: work,
      dirty: state.dirty,
      autosaveLatest: false,
      dialogVariant: CLOSE_DIALOG_VARIANTS.INTERRUPT,
      messageKey:
        work === CLOSE_ACTIVE_WORK.RENDER
          ? CLOSE_MESSAGE_KEYS.messageInterruptRender
          : CLOSE_MESSAGE_KEYS.messageInterruptExport,
    });
  }
  if (!state.dirty) {
    return Object.freeze({
      verdict: CLOSE_VERDICTS.CLOSED_IMMEDIATELY,
      phase: CLOSE_PHASES.CLOSED,
      activeWork: state.activeWork,
      dirty: state.dirty,
      autosaveLatest: false,
      dialogVariant: null,
      messageKey: null,
    });
  }
  const autosaveLatest = state.autosave.available && state.autosave.isLatest;
  return Object.freeze({
    verdict: CLOSE_VERDICTS.SHOW_DIALOG,
    phase: CLOSE_PHASES.UNSAVED,
    activeWork: state.activeWork,
    dirty: state.dirty,
    autosaveLatest,
    dialogVariant: autosaveLatest
      ? CLOSE_DIALOG_VARIANTS.AUTOSAVE_LATEST
      : CLOSE_DIALOG_VARIANTS.UNSAVED,
    messageKey: autosaveLatest
      ? CLOSE_MESSAGE_KEYS.noticeAutosaveLatest
      : CLOSE_MESSAGE_KEYS.messageUnsaved,
  });
}

export function requestProjectClose(state, options = {}) {
  validateState(state);
  if (!isPlainObject(options)) throw new TypeError('options must be an object');
  const intent = assertIntent(options.intent ?? state.pendingIntent ?? CLOSE_INTENTS.CLOSE);

  if (!state.open || state.phase === CLOSE_PHASES.CLOSED) {
    return freezeState({ ...state, lastVerdict: CLOSE_VERDICTS.ALREADY_CLOSED });
  }
  if (state.phase === CLOSE_PHASES.SAVING) {
    return freezeState({ ...state, lastVerdict: CLOSE_VERDICTS.IGNORED_SAVING });
  }
  if (state.phase !== CLOSE_PHASES.EDITING) {
    return freezeState({ ...state, lastVerdict: CLOSE_VERDICTS.IGNORED_DIALOG_OPEN });
  }

  const decision = evaluateCloseRequest(state);
  if (decision.verdict === CLOSE_VERDICTS.CLOSED_IMMEDIATELY) {
    return freezeState({
      ...state,
      open: false,
      phase: CLOSE_PHASES.CLOSED,
      lastVerdict: CLOSE_VERDICTS.CLOSED_IMMEDIATELY,
      pendingIntent: intent,
      pendingView: null,
      restorePlan: null,
      interruptedWork: null,
      discardedChanges: false,
      error: null,
    });
  }

  const pendingView = captureView(state);
  const phase =
    decision.verdict === CLOSE_VERDICTS.CONFIRM_INTERRUPT
      ? CLOSE_PHASES.CONFIRM_INTERRUPT
      : CLOSE_PHASES.UNSAVED;
  return freezeState({
    ...state,
    phase,
    lastVerdict: decision.verdict,
    pendingIntent: intent,
    pendingView,
    restorePlan: null,
    interruptedWork: null,
    discardedChanges: false,
    error: null,
  });
}

export function resolveCloseInterrupt(state, confirm) {
  validateState(state);
  if (typeof confirm !== 'boolean') throw new TypeError('confirm must be a boolean');
  if (!state.open || state.phase === CLOSE_PHASES.CLOSED) {
    return freezeState({ ...state, lastVerdict: CLOSE_VERDICTS.ALREADY_CLOSED });
  }
  if (state.phase === CLOSE_PHASES.SAVING) {
    return freezeState({ ...state, lastVerdict: CLOSE_VERDICTS.IGNORED_SAVING });
  }
  if (state.phase !== CLOSE_PHASES.CONFIRM_INTERRUPT) {
    throw new Error(
      `${CLOSE_ERROR_CODES.INVALID_PHASE}: expected ${CLOSE_PHASES.CONFIRM_INTERRUPT}, got ${state.phase}`
    );
  }

  if (!confirm) {
    const source = state.pendingView ?? captureView(state);
    const restorePlan = makeRestorePlan(source);
    return freezeState({
      ...state,
      phase: CLOSE_PHASES.EDITING,
      lastVerdict: CLOSE_VERDICTS.CANCELLED,
      pendingView: null,
      restorePlan,
      error: null,
    });
  }

  const interruptedWork = state.activeWork;
  const base = {
    ...state,
    activeWork: CLOSE_ACTIVE_WORK.NONE,
    interruptedWork,
    error: null,
  };
  if (!state.dirty) {
    return freezeState({
      ...base,
      open: false,
      phase: CLOSE_PHASES.CLOSED,
      lastVerdict: CLOSE_VERDICTS.CLOSED_IMMEDIATELY,
      pendingView: null,
      restorePlan: null,
      discardedChanges: false,
    });
  }
  return freezeState({
    ...base,
    phase: CLOSE_PHASES.UNSAVED,
    lastVerdict: CLOSE_VERDICTS.SHOW_DIALOG,
    restorePlan: null,
    discardedChanges: false,
  });
}

export function applyCloseChoice(state, choice) {
  validateState(state);
  if (!Object.values(CLOSE_CHOICES).includes(choice)) {
    throw new RangeError(`${CLOSE_ERROR_CODES.UNKNOWN_CHOICE}: ${String(choice)}`);
  }
  if (!state.open || state.phase === CLOSE_PHASES.CLOSED) {
    return freezeState({ ...state, lastVerdict: CLOSE_VERDICTS.ALREADY_CLOSED });
  }
  if (state.phase === CLOSE_PHASES.SAVING) {
    return freezeState({ ...state, lastVerdict: CLOSE_VERDICTS.IGNORED_SAVING });
  }
  if (state.phase === CLOSE_PHASES.CONFIRM_INTERRUPT) {
    throw new Error(
      `${CLOSE_ERROR_CODES.INTERRUPT_CONFIRMATION_REQUIRED}: resolve interrupt before choosing`
    );
  }
  if (state.phase === CLOSE_PHASES.EDITING) {
    throw new Error(`${CLOSE_ERROR_CODES.NO_PENDING_CLOSE}: no close dialog is open`);
  }

  if (choice === CLOSE_CHOICES.SAVE) {
    return freezeState({
      ...state,
      phase: CLOSE_PHASES.SAVING,
      lastVerdict: CLOSE_VERDICTS.SAVING,
      error: null,
    });
  }
  if (choice === CLOSE_CHOICES.DISCARD) {
    return freezeState({
      ...state,
      open: false,
      dirty: false,
      phase: CLOSE_PHASES.CLOSED,
      lastVerdict: CLOSE_VERDICTS.CLOSED_DISCARDED,
      pendingView: null,
      restorePlan: null,
      discardedChanges: true,
      error: null,
    });
  }

  const source = state.pendingView ?? captureView(state);
  const restorePlan = makeRestorePlan(source);
  return freezeState({
    ...state,
    phase: CLOSE_PHASES.EDITING,
    lastVerdict: CLOSE_VERDICTS.CANCELLED,
    pendingView: null,
    restorePlan,
    discardedChanges: false,
    error: null,
  });
}

export function completeProjectCloseSave(state, result) {
  validateState(state);
  if (!isPlainObject(result) || typeof result.ok !== 'boolean') {
    throw new TypeError('save result must be an object with boolean ok');
  }
  if (!state.open || state.phase === CLOSE_PHASES.CLOSED) {
    return freezeState({ ...state, lastVerdict: CLOSE_VERDICTS.ALREADY_CLOSED });
  }
  if (state.phase !== CLOSE_PHASES.SAVING) {
    throw new Error(
      `${CLOSE_ERROR_CODES.INVALID_PHASE}: expected ${CLOSE_PHASES.SAVING}, got ${state.phase}`
    );
  }

  if (result.ok) {
    return freezeState({
      ...state,
      open: false,
      dirty: false,
      phase: CLOSE_PHASES.CLOSED,
      lastVerdict: CLOSE_VERDICTS.CLOSED_AFTER_SAVE,
      pendingView: null,
      restorePlan: null,
      discardedChanges: false,
      error: null,
    });
  }

  const error = normalizeSaveError(result.error);
  return freezeState({
    ...state,
    phase: CLOSE_PHASES.SAVE_FAILED,
    lastVerdict: CLOSE_VERDICTS.SAVE_FAILED,
    error,
  });
}

export function buildCloseDialogModel(state) {
  validateState(state);
  const base = {
    visible: false,
    variant: null,
    titleKey: null,
    messageKey: null,
    noticeKey: null,
    icon: null,
    actions: [],
    busy: false,
    error: state.error,
    autosaveLatest: false,
    interruptedWork: state.interruptedWork,
    intent: state.pendingIntent,
  };

  if (state.phase === CLOSE_PHASES.EDITING || state.phase === CLOSE_PHASES.CLOSED) {
    return deepFreeze({ ...base });
  }

  if (state.phase === CLOSE_PHASES.CONFIRM_INTERRUPT) {
    return deepFreeze({
      ...base,
      visible: true,
      variant: CLOSE_DIALOG_VARIANTS.INTERRUPT,
      titleKey: CLOSE_MESSAGE_KEYS.titleInterrupt,
      messageKey:
        state.activeWork === CLOSE_ACTIVE_WORK.RENDER
          ? CLOSE_MESSAGE_KEYS.messageInterruptRender
          : CLOSE_MESSAGE_KEYS.messageInterruptExport,
      icon: CLOSE_ICONS.INTERRUPT,
      actions: [
        {
          id: 'confirm-interrupt',
          icon: CLOSE_ICONS.INTERRUPT,
          labelKey: CLOSE_MESSAGE_KEYS.actionInterrupt,
          operation: { type: 'resolve-interrupt', confirm: true },
        },
        {
          id: 'keep-editing',
          icon: CLOSE_ICONS.KEEP_EDITING,
          labelKey: CLOSE_MESSAGE_KEYS.actionKeepEditing,
          operation: { type: 'resolve-interrupt', confirm: false },
        },
      ],
    });
  }

  const saveAction = {
    id: CLOSE_CHOICES.SAVE,
    icon: CLOSE_ICONS.SAVE,
    labelKey: CLOSE_MESSAGE_KEYS.actionSave,
    operation: { type: 'choice', choice: CLOSE_CHOICES.SAVE },
  };
  const discardAction = {
    id: CLOSE_CHOICES.DISCARD,
    icon: CLOSE_ICONS.DISCARD,
    labelKey: CLOSE_MESSAGE_KEYS.actionDiscard,
    operation: { type: 'choice', choice: CLOSE_CHOICES.DISCARD },
  };
  const cancelAction = {
    id: CLOSE_CHOICES.CANCEL,
    icon: CLOSE_ICONS.CANCEL,
    labelKey: CLOSE_MESSAGE_KEYS.actionCancel,
    operation: { type: 'choice', choice: CLOSE_CHOICES.CANCEL },
  };

  if (state.phase === CLOSE_PHASES.UNSAVED) {
    const autosaveLatest = state.autosave.available && state.autosave.isLatest;
    return deepFreeze({
      ...base,
      visible: true,
      variant: autosaveLatest
        ? CLOSE_DIALOG_VARIANTS.AUTOSAVE_LATEST
        : CLOSE_DIALOG_VARIANTS.UNSAVED,
      titleKey: CLOSE_MESSAGE_KEYS.titleUnsaved,
      messageKey: CLOSE_MESSAGE_KEYS.messageUnsaved,
      noticeKey: autosaveLatest ? CLOSE_MESSAGE_KEYS.noticeAutosaveLatest : null,
      icon: autosaveLatest ? CLOSE_ICONS.AUTOSAVE : CLOSE_ICONS.ALERT,
      actions: [saveAction, discardAction, cancelAction],
      autosaveLatest,
    });
  }

  if (state.phase === CLOSE_PHASES.SAVING) {
    return deepFreeze({
      ...base,
      visible: true,
      variant: CLOSE_DIALOG_VARIANTS.SAVING,
      titleKey: CLOSE_MESSAGE_KEYS.titleUnsaved,
      messageKey: CLOSE_MESSAGE_KEYS.messageSaving,
      icon: CLOSE_ICONS.SAVE,
      busy: true,
    });
  }

  return deepFreeze({
    ...base,
    visible: true,
    variant: CLOSE_DIALOG_VARIANTS.SAVE_FAILED,
    titleKey: CLOSE_MESSAGE_KEYS.titleUnsaved,
    messageKey: CLOSE_MESSAGE_KEYS.messageSaveFailed,
    icon: CLOSE_ICONS.ALERT,
    actions: [
      { ...saveAction, labelKey: CLOSE_MESSAGE_KEYS.actionRetry },
      discardAction,
      cancelAction,
    ],
  });
}

export function serializeCloseState(state) {
  validateState(state);
  return JSON.stringify(state);
}

export function deserializeCloseState(serialized) {
  if (typeof serialized !== 'string' || serialized.trim() === '') {
    throw new TypeError('serialized state must be a non-empty JSON string');
  }
  let parsed;
  try {
    parsed = JSON.parse(serialized);
  } catch (error) {
    throw new SyntaxError(`invalid state JSON: ${error.message}`);
  }
  validateState(parsed);
  return freezeState({
    ...parsed,
    autosave: { ...parsed.autosave },
    selection: cloneSelection(parsed.selection),
    pendingView: parsed.pendingView
      ? {
          selection: cloneSelection(parsed.pendingView.selection),
          playheadFrame: parsed.pendingView.playheadFrame,
        }
      : null,
    restorePlan: parsed.restorePlan
      ? {
          resumeEditing: true,
          selection: cloneSelection(parsed.restorePlan.selection),
          playheadFrame: parsed.restorePlan.playheadFrame,
        }
      : null,
  });
}

export function executeCloseOperation(state, operation) {
  validateState(state);
  if (!isPlainObject(operation)) throw new TypeError('operation must be an object');
  switch (operation.type) {
    case 'request-close':
      return requestProjectClose(state, { intent: operation.intent });
    case 'resolve-interrupt':
      return resolveCloseInterrupt(state, operation.confirm);
    case 'choice':
      return applyCloseChoice(state, operation.choice);
    case 'complete-save':
      return completeProjectCloseSave(state, { ok: operation.ok, error: operation.error });
    default:
      throw new RangeError(`unknown operation type: ${String(operation.type)}`);
  }
}

export function runCloseRecipe(state, operations) {
  validateState(state);
  if (!Array.isArray(operations)) throw new TypeError('operations must be an array');
  return operations.reduce((current, operation) => executeCloseOperation(current, operation), state);
}
