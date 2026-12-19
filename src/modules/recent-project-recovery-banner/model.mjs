import { RecentRecoveryError } from './errors.mjs';
import { SUPPORTED_PLATFORMS } from './platform.mjs';
import { MAX_RECENT_PROJECTS, buildRecentProjectList } from './recents.mjs';
import {
  RECOVERY_CHOICE_RULES,
  RECOVERY_CHOICE_VALUES,
  RECOVERY_REASONS,
  RECOVERY_STATUSES,
  evaluateRecoveryCandidate,
} from './recovery.mjs';

export const RECOVERY_STATE_VERSION = 1;

export const RECOVERY_EVENT_TYPES = Object.freeze({
  SET_RECENTS: 'set-recents',
  RECORD_OPEN: 'record-open',
  SET_RECOVERY: 'set-recovery',
  DISMISS_BANNER: 'dismiss-banner',
  CHOOSE_RECOVERY: 'choose-recovery',
  RESET: 'reset',
});

const EVENT_TYPE_SET = new Set(Object.values(RECOVERY_EVENT_TYPES));
const STATUS_SET = new Set(Object.values(RECOVERY_STATUSES));
const REASON_SET = new Set(Object.values(RECOVERY_REASONS));
const CHOICE_SET = new Set(RECOVERY_CHOICE_VALUES);
const PLATFORM_SET = new Set(SUPPORTED_PLATFORMS);
const OPENED_SET = new Set(['recovered', 'original', null]);

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;
const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const isPositiveInt = (value) => Number.isInteger(value) && value > 0;

function invalidInput(message, detail = {}) {
  return new RecentRecoveryError('INVALID_INPUT', message, detail);
}

function sameJson(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function validateRecentItem(item, index) {
  if (!isObject(item)) throw invalidInput(`recent item #${index} must be an object`);
  if (!isNonEmptyString(item.id)) throw invalidInput(`recent item #${index} id must be non-empty`);
  if (!isNonEmptyString(item.name)) throw invalidInput(`recent item #${index} name must be non-empty`);
  if (!isNonEmptyString(item.path)) throw invalidInput(`recent item #${index} path must be non-empty`);
  if (!isNonEmptyString(item.pathKey)) {
    throw invalidInput(`recent item #${index} pathKey must be non-empty`);
  }
  if (!isNonEmptyString(item.lastOpenedAt)) {
    throw invalidInput(`recent item #${index} lastOpenedAt must be non-empty`);
  }
  if (!isFiniteNumber(item.lastOpenedAtMs)) {
    throw invalidInput(`recent item #${index} lastOpenedAtMs must be finite`);
  }
  if (typeof item.missing !== 'boolean') {
    throw invalidInput(`recent item #${index} missing must be a boolean`);
  }
  if (!isNonEmptyString(item.icon)) throw invalidInput(`recent item #${index} icon must be non-empty`);
  if (item.statusIcon !== null && !isNonEmptyString(item.statusIcon)) {
    throw invalidInput(`recent item #${index} statusIcon must be a string or null`);
  }
}

function validateCandidate(candidate) {
  if (candidate === null) return;
  if (!isObject(candidate)) throw invalidInput('recovery must be an object or null');
  if (typeof candidate.present !== 'boolean') {
    throw invalidInput('recovery.present must be a boolean');
  }
  if (candidate.present === false) {
    if (candidate.status !== RECOVERY_STATUSES.NONE) {
      throw invalidInput('absent recovery must have status none');
    }
    return;
  }
  if (!isNonEmptyString(candidate.key)) throw invalidInput('recovery.key must be non-empty');
  if (!isNonEmptyString(candidate.projectPath)) {
    throw invalidInput('recovery.projectPath must be non-empty');
  }
  if (!isNonEmptyString(candidate.projectPathKey)) {
    throw invalidInput('recovery.projectPathKey must be non-empty');
  }
  if (candidate.snapshotId !== null && !isNonEmptyString(candidate.snapshotId)) {
    throw invalidInput('recovery.snapshotId must be a string or null');
  }
  if (!STATUS_SET.has(candidate.status)) {
    throw invalidInput(`unknown recovery status: ${String(candidate.status)}`);
  }
  if (typeof candidate.available !== 'boolean') {
    throw invalidInput('recovery.available must be a boolean');
  }
  if (typeof candidate.isNewerThanOriginal !== 'boolean') {
    throw invalidInput('recovery.isNewerThanOriginal must be a boolean');
  }
  if (typeof candidate.originalMissing !== 'boolean') {
    throw invalidInput('recovery.originalMissing must be a boolean');
  }
  if (!REASON_SET.has(candidate.reason)) {
    throw invalidInput(`unknown recovery reason: ${String(candidate.reason)}`);
  }
  if (!isNonEmptyString(candidate.recoverySavedAt) || !isFiniteNumber(candidate.recoverySavedAtMs)) {
    throw invalidInput('recovery saved timestamp is invalid');
  }
  if (!isNonEmptyString(candidate.recoverySavedAtDisplay)) {
    throw invalidInput('recovery saved display time must be non-empty');
  }
}

function validateResolution(resolution) {
  if (resolution === null) return;
  if (!isObject(resolution)) throw invalidInput('lastResolution must be an object or null');
  if (!CHOICE_SET.has(resolution.action)) {
    throw invalidInput(`unknown resolution action: ${String(resolution.action)}`);
  }
  if (!isNonEmptyString(resolution.key)) throw invalidInput('resolution key must be non-empty');
  if (!isNonEmptyString(resolution.projectPath)) {
    throw invalidInput('resolution projectPath must be non-empty');
  }
  if (resolution.snapshotId !== null && !isNonEmptyString(resolution.snapshotId)) {
    throw invalidInput('resolution snapshotId must be a string or null');
  }
  if (!isNonEmptyString(resolution.recoverySavedAt)) {
    throw invalidInput('resolution recoverySavedAt must be non-empty');
  }
  if (!OPENED_SET.has(resolution.opened)) {
    throw invalidInput('resolution opened must be recovered, original, or null');
  }
}

export function validateRecoveryUiState(state) {
  if (!isObject(state)) throw invalidInput('state must be an object');
  if (state.version !== RECOVERY_STATE_VERSION) {
    throw invalidInput(`state version must be ${RECOVERY_STATE_VERSION}`);
  }
  if (!PLATFORM_SET.has(state.platform)) {
    throw invalidInput(`unsupported state platform: ${String(state.platform)}`);
  }
  if (!isPositiveInt(state.limit)) {
    throw invalidInput('state limit must be a positive integer');
  }
  if (!Array.isArray(state.recents)) throw invalidInput('recents must be an array');
  state.recents.forEach(validateRecentItem);
  validateCandidate(state.recovery);
  if (!Array.isArray(state.dismissedRecoveryKeys)) {
    throw invalidInput('dismissedRecoveryKeys must be an array');
  }
  const seenDismissed = new Set();
  for (const key of state.dismissedRecoveryKeys) {
    if (!isNonEmptyString(key)) {
      throw invalidInput('dismissedRecoveryKeys entries must be non-empty strings');
    }
    if (seenDismissed.has(key)) {
      throw invalidInput(`duplicate dismissed recovery key: ${key}`);
    }
    seenDismissed.add(key);
  }
  validateResolution(state.lastResolution);
}

function normalizeDismissedKeys(keys) {
  if (!Array.isArray(keys)) throw invalidInput('dismissedRecoveryKeys must be an array');
  const result = [];
  const seen = new Set();
  for (const key of keys) {
    if (!isNonEmptyString(key)) {
      throw invalidInput('dismissedRecoveryKeys entries must be non-empty strings');
    }
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(key);
  }
  return result;
}

export function createRecoveryUiState({
  recents = [],
  recovery = null,
  original = null,
  dismissedRecoveryKeys = [],
  platform = 'darwin',
  timeZone,
  limit = MAX_RECENT_PROJECTS,
} = {}) {
  if (!PLATFORM_SET.has(platform)) {
    throw new RecentRecoveryError('UNSUPPORTED_PLATFORM', `unsupported platform: ${String(platform)}`, {
      platform,
    });
  }
  const state = {
    version: RECOVERY_STATE_VERSION,
    platform,
    limit,
    recents: buildRecentProjectList(recents, { platform, limit }),
    recovery: evaluateRecoveryCandidate({ recovery, original }, { platform, timeZone }),
    dismissedRecoveryKeys: normalizeDismissedKeys(dismissedRecoveryKeys),
    lastResolution: null,
  };
  validateRecoveryUiState(state);
  return state;
}

function bannerVisible(state) {
  return (
    state.recovery !== null &&
    state.recovery.present === true &&
    state.recovery.available === true &&
    !state.dismissedRecoveryKeys.includes(state.recovery.key)
  );
}

export function isRecoveryBannerVisible(state) {
  validateRecoveryUiState(state);
  return bannerVisible(state);
}

export function isRecoveryKeyDismissed(state, key) {
  validateRecoveryUiState(state);
  if (!isNonEmptyString(key)) throw invalidInput('recovery key must be a non-empty string');
  return state.dismissedRecoveryKeys.includes(key);
}

/**
 * 최근 프로젝트·자동복구 배너 순수 상태 전이.
 * 입력 상태를 변경하지 않고 `{ state, effects }`를 반환한다.
 * 변경이 없으면 같은 상태 객체를 돌려준다.
 */
export function reduceRecoveryUi(state, event, { timeZone } = {}) {
  validateRecoveryUiState(state);
  if (!isObject(event) || !isNonEmptyString(event.type)) {
    throw new RecentRecoveryError(
      'INVALID_EVENT',
      'event must be an object with a non-empty type',
    );
  }
  if (!EVENT_TYPE_SET.has(event.type)) {
    throw new RecentRecoveryError('INVALID_EVENT', `unknown event type: ${event.type}`, {
      type: event.type,
    });
  }

  switch (event.type) {
    case RECOVERY_EVENT_TYPES.SET_RECENTS: {
      if (!Array.isArray(event.entries)) {
        throw invalidInput('set-recents entries must be an array');
      }
      const limit = event.limit === undefined ? state.limit : event.limit;
      const recents = buildRecentProjectList(event.entries, {
        platform: state.platform,
        limit,
      });
      if (sameJson(recents, state.recents) && limit === state.limit) {
        return { state, effects: [] };
      }
      return { state: { ...state, limit, recents }, effects: [] };
    }

    case RECOVERY_EVENT_TYPES.RECORD_OPEN: {
      if (!isObject(event.project)) throw invalidInput('record-open project must be an object');
      const limit = event.limit === undefined ? state.limit : event.limit;
      const recents = buildRecentProjectList([...state.recents, event.project], {
        platform: state.platform,
        limit,
      });
      if (sameJson(recents, state.recents) && limit === state.limit) {
        return { state, effects: [] };
      }
      return { state: { ...state, limit, recents }, effects: [] };
    }

    case RECOVERY_EVENT_TYPES.SET_RECOVERY: {
      const rawRecovery = event.recovery === undefined ? null : event.recovery;
      const original = event.original === undefined ? null : event.original;
      const recovery = evaluateRecoveryCandidate(
        { recovery: rawRecovery, original },
        { platform: state.platform, timeZone: event.timeZone ?? timeZone },
      );
      if (sameJson(recovery, state.recovery)) {
        return { state, effects: [] };
      }
      return { state: { ...state, recovery }, effects: [] };
    }

    case RECOVERY_EVENT_TYPES.DISMISS_BANNER: {
      if (!bannerVisible(state)) return { state, effects: [] };
      const key = state.recovery.key;
      return {
        state: {
          ...state,
          dismissedRecoveryKeys: [...state.dismissedRecoveryKeys, key],
        },
        effects: [
          {
            type: 'dismiss-recovery-banner',
            key,
            projectPath: state.recovery.projectPath,
          },
        ],
      };
    }

    case RECOVERY_EVENT_TYPES.CHOOSE_RECOVERY: {
      if (!isNonEmptyString(event.choice) || !CHOICE_SET.has(event.choice)) {
        throw invalidInput(`unknown recovery choice: ${String(event.choice)}`);
      }
      const candidate = state.recovery;
      if (candidate === null || candidate.present !== true) {
        throw new RecentRecoveryError(
          'INVALID_TRANSITION',
          'choose-recovery requires a recovery candidate',
        );
      }
      const rule = RECOVERY_CHOICE_RULES[event.choice];
      if (rule.requiresAvailable && !candidate.available) {
        throw new RecentRecoveryError(
          'INVALID_TRANSITION',
          `choice ${event.choice} requires recovery newer than original`,
        );
      }
      const dismissedRecoveryKeys = state.dismissedRecoveryKeys.includes(candidate.key)
        ? state.dismissedRecoveryKeys
        : [...state.dismissedRecoveryKeys, candidate.key];
      return {
        state: {
          ...state,
          recovery: null,
          dismissedRecoveryKeys,
          lastResolution: {
            action: event.choice,
            key: candidate.key,
            projectPath: candidate.projectPath,
            snapshotId: candidate.snapshotId,
            recoverySavedAt: candidate.recoverySavedAt,
            opened: rule.opens,
          },
        },
        effects: [
          {
            type: rule.effectType,
            choice: event.choice,
            projectPath: candidate.projectPath,
            snapshotId: candidate.snapshotId,
            recoverySavedAt: candidate.recoverySavedAt,
            recoveryKey: candidate.key,
            opens: rule.opens,
          },
        ],
      };
    }

    case RECOVERY_EVENT_TYPES.RESET: {
      const platform = event.platform === undefined ? state.platform : event.platform;
      const limit = event.limit === undefined ? state.limit : event.limit;
      return {
        state: createRecoveryUiState({
          recents: event.recents === undefined ? [] : event.recents,
          recovery: event.recovery === undefined ? null : event.recovery,
          original: event.original === undefined ? null : event.original,
          dismissedRecoveryKeys:
            event.dismissedRecoveryKeys === undefined ? [] : event.dismissedRecoveryKeys,
          platform,
          timeZone: event.timeZone ?? timeZone,
          limit,
        }),
        effects: [],
      };
    }

    default:
      throw new RecentRecoveryError('INVALID_EVENT', `unknown event type: ${event.type}`, {
        type: event.type,
      });
  }
}

export function serializeRecoveryUiState(state) {
  validateRecoveryUiState(state);
  return JSON.stringify(state);
}

export function deserializeRecoveryUiState(json) {
  if (typeof json !== 'string') {
    throw new RecentRecoveryError(
      'INVALID_SERIALIZATION',
      'serialized state must be a string',
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    throw new RecentRecoveryError('INVALID_SERIALIZATION', 'invalid state JSON', {
      cause: error instanceof Error ? error.message : String(error),
    });
  }
  try {
    validateRecoveryUiState(parsed);
  } catch (error) {
    throw new RecentRecoveryError(
      'INVALID_SERIALIZATION',
      `invalid state: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return parsed;
}
