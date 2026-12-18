import { ImportCtaError } from './errors.mjs';
import { getPlatformAdapter } from './platform.mjs';
import {
  ACCEPT_ATTRIBUTE,
  MEDIA_KINDS,
  SUPPORTED_FORMAT_HINT,
  classifyFiles,
} from './formats.mjs';
import { DROP_ROLES, DROP_TARGET_RULES } from './drop-targets.mjs';

export const STATE_VERSION = 1;

export const SCREEN_STATES = Object.freeze({
  EMPTY: 'empty',
  IMPORTING: 'importing',
  TIMELINE: 'timeline',
});

export const SCREEN_STATE_VALUES = Object.freeze(Object.values(SCREEN_STATES));

const SCREEN_SET = new Set(SCREEN_STATE_VALUES);
const DROP_ROLE_SET = new Set(Object.values(DROP_ROLES));
const MEDIA_KIND_SET = new Set(Object.values(MEDIA_KINDS));

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;
const isNonNegInt = (value) => Number.isInteger(value) && value >= 0;

function invalidInput(message, detail = {}) {
  return new ImportCtaError('INVALID_INPUT', message, detail);
}

function validateTargetDescriptor(target) {
  if (!isObject(target)) throw invalidInput('drop target must be an object');
  if (target.targetId !== null && !isNonEmptyString(target.targetId)) {
    throw invalidInput('drop target targetId must be a non-empty string or null');
  }
  if (!DROP_ROLE_SET.has(target.role)) {
    throw invalidInput(`unknown drop target role: ${String(target.role)}`);
  }
  if (typeof target.acceptsFiles !== 'boolean') {
    throw invalidInput('drop target acceptsFiles must be a boolean');
  }
  if (typeof target.action !== 'string' || target.action.length === 0) {
    throw invalidInput('drop target action must be a non-empty string');
  }
  if (typeof target.highlight !== 'boolean') {
    throw invalidInput('drop target highlight must be a boolean');
  }
  if (typeof target.startsPlayback !== 'boolean') {
    throw invalidInput('drop target startsPlayback must be a boolean');
  }
  return {
    targetId: target.targetId,
    role: target.role,
    acceptsFiles: target.acceptsFiles,
    action: target.action,
    highlight: target.highlight,
    startsPlayback: target.startsPlayback,
  };
}

function validatePendingFile(file) {
  if (!isObject(file)) throw invalidInput('pending file must be an object');
  if (!isNonEmptyString(file.name)) throw invalidInput('pending file name must be a non-empty string');
  if (file.path !== null && !isNonEmptyString(file.path)) {
    throw invalidInput('pending file path must be a non-empty string or null');
  }
  if (!MEDIA_KIND_SET.has(file.kind)) {
    throw invalidInput(`unknown pending file kind: ${String(file.kind)}`);
  }
  if (!isNonEmptyString(file.extension)) {
    throw invalidInput('pending file extension must be a non-empty string');
  }
}

function validateRejectedFile(file) {
  if (!isObject(file)) throw invalidInput('rejected file must be an object');
  if (!isNonEmptyString(file.name)) throw invalidInput('rejected file name must be a non-empty string');
  if (file.path !== null && !isNonEmptyString(file.path)) {
    throw invalidInput('rejected file path must be a non-empty string or null');
  }
  if (file.extension !== null && !isNonEmptyString(file.extension)) {
    throw invalidInput('rejected file extension must be a non-empty string or null');
  }
  if (!isNonEmptyString(file.reason)) throw invalidInput('rejected file reason must be a non-empty string');
}

function validateError(error) {
  if (error === null) return;
  if (!isObject(error)) throw invalidInput('error must be an object or null');
  if (!isNonEmptyString(error.code)) throw invalidInput('error code must be a non-empty string');
  if (!isNonEmptyString(error.message)) throw invalidInput('error message must be a non-empty string');
}

export function validateImportCtaState(state) {
  if (!isObject(state)) throw invalidInput('state must be an object');
  if (state.version !== STATE_VERSION) {
    throw invalidInput(`state version must be ${STATE_VERSION}`);
  }
  if (!SCREEN_SET.has(state.screen)) {
    throw invalidInput(`unknown screen state: ${String(state.screen)}`);
  }
  if (typeof state.hasMedia !== 'boolean') {
    throw invalidInput('hasMedia must be a boolean');
  }
  if (state.screen === SCREEN_STATES.EMPTY && state.hasMedia) {
    throw invalidInput('empty screen cannot have media');
  }
  if (state.screen === SCREEN_STATES.TIMELINE && !state.hasMedia) {
    throw invalidInput('timeline screen requires media');
  }
  if (!isNonNegInt(state.dragDepth)) {
    throw invalidInput('dragDepth must be a non-negative integer');
  }
  if (state.hoverTarget !== null) {
    validateTargetDescriptor(state.hoverTarget);
  }
  if (!Array.isArray(state.pendingFiles)) throw invalidInput('pendingFiles must be an array');
  state.pendingFiles.forEach(validatePendingFile);
  if (state.screen === SCREEN_STATES.IMPORTING && state.pendingFiles.length === 0) {
    throw invalidInput('importing screen requires pending files');
  }
  if (state.screen !== SCREEN_STATES.IMPORTING && state.pendingFiles.length > 0) {
    throw invalidInput('pending files are only allowed while importing');
  }
  if (!Array.isArray(state.rejectedFiles)) throw invalidInput('rejectedFiles must be an array');
  state.rejectedFiles.forEach(validateRejectedFile);
  if (!isNonNegInt(state.importedCount)) {
    throw invalidInput('importedCount must be a non-negative integer');
  }
  validateError(state.error);
  if (typeof state.suppressNextPlaybackClick !== 'boolean') {
    throw invalidInput('suppressNextPlaybackClick must be a boolean');
  }
}

export function createInitialState({ hasMedia = false } = {}) {
  if (typeof hasMedia !== 'boolean') {
    throw invalidInput('hasMedia must be a boolean');
  }
  return {
    version: STATE_VERSION,
    screen: hasMedia ? SCREEN_STATES.TIMELINE : SCREEN_STATES.EMPTY,
    hasMedia,
    dragDepth: 0,
    hoverTarget: null,
    pendingFiles: [],
    rejectedFiles: [],
    importedCount: 0,
    error: null,
    suppressNextPlaybackClick: false,
  };
}

function startImport(state, files, { source, targetId, platform }) {
  const { accepted, rejected } = classifyFiles(files, { platform });
  const base = {
    ...state,
    dragDepth: 0,
    hoverTarget: null,
    pendingFiles: accepted,
    rejectedFiles: rejected,
    importedCount: 0,
  };
  if (accepted.length === 0) {
    return {
      state: {
        ...base,
        error: { code: 'NO_SUPPORTED_FILES', message: '지원하는 형식의 파일이 없습니다.' },
      },
      effects: [],
    };
  }
  return {
    state: {
      ...base,
      screen: SCREEN_STATES.IMPORTING,
      error: null,
    },
    effects: [
      {
        type: 'import-files',
        source,
        files: accepted,
        targetId,
        startsPlayback: false,
      },
    ],
  };
}

/**
 * 빈 프로젝트 첫 화면 가져오기 상태 리듀서.
 * 입력 상태를 변경하지 않고 `{ state, effects }`를 반환한다.
 */
export function reduceImportCta(state, event, { platform = 'darwin' } = {}) {
  validateImportCtaState(state);
  if (!isObject(event) || !isNonEmptyString(event.type)) {
    throw new ImportCtaError('INVALID_EVENT', 'event must be an object with a non-empty type');
  }

  switch (event.type) {
    case 'drag-enter': {
      if (state.screen === SCREEN_STATES.IMPORTING) {
        return { state, effects: [] };
      }
      const target = validateTargetDescriptor(event.target);
      const next = {
        ...state,
        dragDepth: state.dragDepth + 1,
        hoverTarget: target.acceptsFiles ? target : null,
      };
      return { state: next, effects: [] };
    }

    case 'drag-over': {
      if (state.screen === SCREEN_STATES.IMPORTING) {
        return { state, effects: [] };
      }
      const target = validateTargetDescriptor(event.target);
      const hoverTarget = target.acceptsFiles ? target : null;
      if (state.dragDepth === 0 && hoverTarget === null && state.hoverTarget === null) {
        return { state, effects: [] };
      }
      const next = {
        ...state,
        dragDepth: state.dragDepth === 0 ? 1 : state.dragDepth,
        hoverTarget,
      };
      return { state: next, effects: [] };
    }

    case 'drag-leave': {
      if (state.dragDepth === 0 && state.hoverTarget === null) {
        return { state, effects: [] };
      }
      const dragDepth = Math.max(0, state.dragDepth - 1);
      const hoverTarget = dragDepth === 0 ? null : state.hoverTarget;
      return { state: { ...state, dragDepth, hoverTarget }, effects: [] };
    }

    case 'drop': {
      if (state.screen === SCREEN_STATES.IMPORTING) {
        return { state, effects: [] };
      }
      const target = validateTargetDescriptor(event.target);
      if (!Array.isArray(event.files)) {
        throw invalidInput('drop event files must be an array');
      }
      const base = {
        ...state,
        dragDepth: 0,
        hoverTarget: null,
        suppressNextPlaybackClick: true,
      };
      if (!target.acceptsFiles || event.files.length === 0) {
        return { state: base, effects: [] };
      }
      return startImport(base, event.files, {
        source: 'drop',
        targetId: target.targetId,
        platform,
      });
    }

    case 'select-files': {
      if (state.screen === SCREEN_STATES.IMPORTING) {
        return { state, effects: [] };
      }
      if (!Array.isArray(event.files)) {
        throw invalidInput('select-files event files must be an array');
      }
      if (event.files.length === 0) {
        return { state, effects: [] };
      }
      const base = {
        ...state,
        dragDepth: 0,
        hoverTarget: null,
        suppressNextPlaybackClick: false,
      };
      return startImport(base, event.files, {
        source: 'picker',
        targetId: null,
        platform,
      });
    }

    case 'import-complete': {
      if (state.screen !== SCREEN_STATES.IMPORTING) {
        throw new ImportCtaError('INVALID_TRANSITION', 'import-complete requires importing screen');
      }
      if (!Array.isArray(event.imported) || event.imported.length === 0) {
        throw invalidInput('import-complete imported must be a non-empty array');
      }
      const importedCount = event.imported.length;
      return {
        state: {
          ...state,
          screen: SCREEN_STATES.TIMELINE,
          hasMedia: true,
          pendingFiles: [],
          importedCount,
          error: null,
          dragDepth: 0,
          hoverTarget: null,
          suppressNextPlaybackClick: false,
        },
        effects: [
          {
            type: 'show-timeline',
            importedCount,
            reason: 'import-complete',
          },
        ],
      };
    }

    case 'import-failed': {
      if (state.screen !== SCREEN_STATES.IMPORTING) {
        throw new ImportCtaError('INVALID_TRANSITION', 'import-failed requires importing screen');
      }
      const code = isNonEmptyString(event.code) ? event.code : 'IMPORT_FAILED';
      const message = isNonEmptyString(event.message)
        ? event.message
        : '가져오기에 실패했습니다.';
      return {
        state: {
          ...state,
          screen: state.hasMedia ? SCREEN_STATES.TIMELINE : SCREEN_STATES.EMPTY,
          pendingFiles: [],
          error: { code, message },
          dragDepth: 0,
          hoverTarget: null,
          suppressNextPlaybackClick: false,
        },
        effects: [{ type: 'import-failed', code, message }],
      };
    }

    case 'cancel-import': {
      if (state.screen !== SCREEN_STATES.IMPORTING) {
        throw new ImportCtaError('INVALID_TRANSITION', 'cancel-import requires importing screen');
      }
      return {
        state: {
          ...state,
          screen: state.hasMedia ? SCREEN_STATES.TIMELINE : SCREEN_STATES.EMPTY,
          pendingFiles: [],
          error: null,
          dragDepth: 0,
          hoverTarget: null,
          suppressNextPlaybackClick: false,
        },
        effects: [{ type: 'cancel-import' }],
      };
    }

    case 'reset': {
      const hasMedia = event.hasMedia === undefined ? false : event.hasMedia;
      if (typeof hasMedia !== 'boolean') {
        throw invalidInput('reset hasMedia must be a boolean');
      }
      return { state: createInitialState({ hasMedia }), effects: [] };
    }

    default:
      throw new ImportCtaError('INVALID_EVENT', `unknown event type: ${event.type}`, {
        type: event.type,
      });
  }
}

export function isDropHighlighted(state) {
  validateImportCtaState(state);
  return (
    state.screen !== SCREEN_STATES.IMPORTING &&
    state.dragDepth > 0 &&
    state.hoverTarget !== null &&
    state.hoverTarget.acceptsFiles === true
  );
}

/**
 * 드롭 직후 발생하는 클릭이 재생 토글로 오인되지 않도록 한 번 소비한다.
 * 드롭이 아닌 일반 클릭은 타임라인 화면에서만 재생을 허용한다.
 */
export function handlePlaybackClick(state) {
  validateImportCtaState(state);
  if (state.suppressNextPlaybackClick) {
    return { state: { ...state, suppressNextPlaybackClick: false }, play: false };
  }
  return { state, play: state.screen === SCREEN_STATES.TIMELINE };
}

export function buildImportCtaViewModel(state, { platform = 'darwin' } = {}) {
  validateImportCtaState(state);
  const adapter = getPlatformAdapter(platform);
  const highlighted = isDropHighlighted(state);
  const emptyVisible = state.screen === SCREEN_STATES.EMPTY;

  return {
    screen: state.screen,
    dropHighlighted: highlighted,
    dropStartsPlayback: false,
    dropzone: {
      visible: emptyVisible,
      highlighted,
      title: '영상을 여기로 끌어다 놓으세요',
      hint: SUPPORTED_FORMAT_HINT,
      accept: ACCEPT_ATTRIBUTE,
      targetId: 'empty-import-dropzone',
      startsPlayback: false,
    },
    filePickerCta: {
      visible: emptyVisible,
      label: adapter.pickerLabel,
      shortcut: adapter.filePickerShortcutDisplay,
      ariaLabel: `${adapter.pickerLabel} (${adapter.filePickerShortcutDisplay})`,
    },
    importing: {
      visible: state.screen === SCREEN_STATES.IMPORTING,
      fileCount: state.pendingFiles.length,
      files: state.pendingFiles,
    },
    timeline: {
      visible: state.screen === SCREEN_STATES.TIMELINE,
      importedCount: state.importedCount,
    },
    rejected: {
      count: state.rejectedFiles.length,
      files: state.rejectedFiles,
    },
    error: state.error,
    playButtonEnabled: state.screen === SCREEN_STATES.TIMELINE,
    platform: {
      id: adapter.platform,
      name: adapter.name,
      baseline: adapter.baseline,
      macOnly: adapter.macOnly,
    },
  };
}

export function serializeImportCtaState(state) {
  validateImportCtaState(state);
  return JSON.stringify(state);
}

export function deserializeImportCtaState(json) {
  if (typeof json !== 'string') {
    throw new ImportCtaError('INVALID_SERIALIZATION', 'serialized state must be a string');
  }
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    throw new ImportCtaError('INVALID_SERIALIZATION', 'invalid state JSON', {
      cause: error instanceof Error ? error.message : String(error),
    });
  }
  try {
    validateImportCtaState(parsed);
  } catch (error) {
    throw new ImportCtaError(
      'INVALID_SERIALIZATION',
      `invalid state: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return parsed;
}
