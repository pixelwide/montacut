import { RecentRecoveryError } from './errors.mjs';
import {
  MAX_RECENT_PROJECTS,
  buildRecentProjectList,
} from './recents.mjs';
import {
  RECOVERY_CHOICE_RULES,
  RECOVERY_CHOICE_VALUES,
  evaluateRecoveryCandidate,
} from './recovery.mjs';
import {
  RECOVERY_EVENT_TYPES,
  createRecoveryUiState,
  reduceRecoveryUi,
} from './model.mjs';
import { buildRecoveryUiViewModel } from './view.mjs';

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;

function invalidInput(message) {
  return new RecentRecoveryError('INVALID_INPUT', message);
}

/**
 * AI/API가 UI와 같은 판정을 호출하는 순수 결정 함수.
 * evaluateRecoveryCandidate + 닫힘 여부를 합쳐 배너 표시·추천 선택지를 돌려준다.
 */
export function evaluateRecoveryDecision({
  recovery = null,
  original = null,
  dismissedRecoveryKeys = [],
  platform = 'darwin',
  timeZone,
} = {}) {
  if (!Array.isArray(dismissedRecoveryKeys)) {
    throw invalidInput('dismissedRecoveryKeys must be an array');
  }
  for (const key of dismissedRecoveryKeys) {
    if (!isNonEmptyString(key)) {
      throw invalidInput('dismissedRecoveryKeys entries must be non-empty strings');
    }
  }
  const candidate = evaluateRecoveryCandidate({ recovery, original }, { platform, timeZone });
  const dismissed =
    candidate.present === true && dismissedRecoveryKeys.includes(candidate.key);
  const bannerVisible = candidate.present === true && candidate.available === true && !dismissed;
  const choices =
    candidate.present === true
      ? RECOVERY_CHOICE_VALUES.map((choice) => {
          const rule = RECOVERY_CHOICE_RULES[choice];
          const enabled = rule.requiresAvailable ? candidate.available : true;
          return {
            id: choice,
            icon: rule.icon,
            enabled,
            primary: choice === 'recover' && candidate.available,
          };
        })
      : [];
  const recommendedChoice =
    candidate.present !== true
      ? null
      : candidate.available
        ? 'recover'
        : 'open-original';

  return {
    candidate,
    dismissed,
    bannerVisible,
    recommendedChoice,
    choices,
  };
}

export const RECOVERY_RECIPES = Object.freeze([
  Object.freeze({
    id: 'list-recents',
    purpose: '최근 프로젝트 정렬·중복 제거·없는 파일 표시',
    input: ['entries', 'platform?', 'limit?'],
    run(input = {}) {
      if (!isObject(input)) throw invalidInput('recipe input must be an object');
      return buildRecentProjectList(input.entries, {
        platform: input.platform ?? 'darwin',
        limit: input.limit ?? MAX_RECENT_PROJECTS,
      });
    },
  }),
  Object.freeze({
    id: 'evaluate-recovery',
    purpose: '복구 지점 시각 비교와 배너 표시·추천 선택지 판정',
    input: ['recovery', 'original', 'dismissedRecoveryKeys?', 'platform?', 'timeZone?'],
    run(input = {}) {
      if (!isObject(input)) throw invalidInput('recipe input must be an object');
      return evaluateRecoveryDecision(input);
    },
  }),
  Object.freeze({
    id: 'apply-event',
    purpose: '상태와 이벤트로 순수 상태 전이 실행',
    input: ['state', 'event', 'timeZone?'],
    run(input = {}) {
      if (!isObject(input)) throw invalidInput('recipe input must be an object');
      if (!isObject(input.state)) throw invalidInput('recipe state must be an object');
      if (!isObject(input.event)) throw invalidInput('recipe event must be an object');
      return reduceRecoveryUi(input.state, input.event, { timeZone: input.timeZone });
    },
  }),
  Object.freeze({
    id: 'simulate-flow',
    purpose: '초기 상태 구성 후 이벤트 열을 순서대로 적용하고 뷰 모델까지 반환',
    input: ['recents?', 'recovery?', 'original?', 'dismissedRecoveryKeys?', 'events?', 'platform?', 'timeZone?', 'limit?'],
    run(input = {}) {
      if (!isObject(input)) throw invalidInput('recipe input must be an object');
      const events = input.events === undefined ? [] : input.events;
      if (!Array.isArray(events)) throw invalidInput('recipe events must be an array');
      let state = createRecoveryUiState({
        recents: input.recents ?? [],
        recovery: input.recovery ?? null,
        original: input.original ?? null,
        dismissedRecoveryKeys: input.dismissedRecoveryKeys ?? [],
        platform: input.platform ?? 'darwin',
        timeZone: input.timeZone,
        limit: input.limit ?? MAX_RECENT_PROJECTS,
      });
      const effects = [];
      for (const event of events) {
        const result = reduceRecoveryUi(state, event, { timeZone: input.timeZone });
        state = result.state;
        effects.push(...result.effects);
      }
      return {
        state,
        effects,
        view: buildRecoveryUiViewModel(state, { timeZone: input.timeZone }),
      };
    },
  }),
  Object.freeze({
    id: 'build-view',
    purpose: '상태에서 아이콘 중심 뷰 모델 생성',
    input: ['state', 'timeZone?'],
    run(input = {}) {
      if (!isObject(input)) throw invalidInput('recipe input must be an object');
      if (!isObject(input.state)) throw invalidInput('recipe state must be an object');
      return buildRecoveryUiViewModel(input.state, { timeZone: input.timeZone });
    },
  }),
]);

export const RECOVERY_RECIPE_IDS = Object.freeze(RECOVERY_RECIPES.map((recipe) => recipe.id));

export function runRecoveryRecipe(id, input = {}) {
  if (!isNonEmptyString(id)) throw invalidInput('recipe id must be a non-empty string');
  const recipe = RECOVERY_RECIPES.find((entry) => entry.id === id);
  if (!recipe) {
    throw new RecentRecoveryError('INVALID_RECIPE', `unknown recovery recipe: ${id}`, { id });
  }
  return recipe.run(input);
}

export const RECOVERY_API = Object.freeze({
  events: Object.freeze(Object.values(RECOVERY_EVENT_TYPES)),
  choices: RECOVERY_CHOICE_VALUES,
  recipes: RECOVERY_RECIPE_IDS,
  functions: Object.freeze([
    'buildRecentProjectList',
    'recordRecentProject',
    'evaluateRecoveryCandidate',
    'evaluateRecoveryDecision',
    'createRecoveryUiState',
    'reduceRecoveryUi',
    'isRecoveryBannerVisible',
    'isRecoveryKeyDismissed',
    'buildRecoveryUiViewModel',
    'runRecoveryRecipe',
    'serializeRecoveryUiState',
    'deserializeRecoveryUiState',
  ]),
});
