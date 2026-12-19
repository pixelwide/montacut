import { ACTION_IDS } from './action-ids.js';
import { getAction, listActions, resolveActionId } from './actions.js';
import { getIcon } from './icons.js';
import { getPlatformAdapter } from './platform.js';

/**
 * AI/API가 동일 동작 id로 호출할 수 있는 레시피 정의.
 */
export const ACTION_RECIPES = Object.freeze({
  'import-and-split': Object.freeze([ACTION_IDS.IMPORT, ACTION_IDS.SPLIT]),
  'sound-sync': Object.freeze([ACTION_IDS.ALIGN_SOUND]),
  'subtitle-and-export': Object.freeze([ACTION_IDS.SUBTITLE, ACTION_IDS.EXPORT]),
  'save-and-export': Object.freeze([ACTION_IDS.SAVE, ACTION_IDS.EXPORT]),
});

function toStep(actionId, adapter) {
  const action = getAction(actionId);
  const shortcut = action.shortcut
    ? {
        tokens: action.shortcut,
        display: adapter.formatShortcut(action.shortcut),
        accelerator: adapter.formatAccelerator(action.shortcut),
      }
    : null;

  return Object.freeze({
    actionId: action.id,
    label: action.label,
    ariaLabel: action.ariaLabel,
    icon: action.icon,
    iconSpec: getIcon(action.icon),
    shortcut,
    tier: action.tier,
    invoke: Object.freeze({
      type: 'action',
      actionId: action.id,
    }),
  });
}

/**
 * 동작 id 목록 또는 레시피 id를 받아 실행 가능한 단계 목록으로 정규화한다.
 * AI/API 응답과 UI 클릭이 같은 actionId를 공유하게 하는 경계다.
 */
export function buildActionRecipe(recipeIdOrActionIds, { platform = process.platform } = {}) {
  const adapter = getPlatformAdapter(platform);
  const isNamedRecipe =
    typeof recipeIdOrActionIds === 'string' &&
    Object.prototype.hasOwnProperty.call(ACTION_RECIPES, recipeIdOrActionIds);

  const rawActionIds = isNamedRecipe
    ? ACTION_RECIPES[recipeIdOrActionIds]
    : Array.isArray(recipeIdOrActionIds)
      ? recipeIdOrActionIds
      : [recipeIdOrActionIds];

  const actionIds = rawActionIds.map((value) => resolveActionId(value));

  return Object.freeze({
    id: isNamedRecipe ? recipeIdOrActionIds : null,
    platform: adapter.platform,
    actionIds: Object.freeze(actionIds),
    steps: Object.freeze(actionIds.map((actionId) => toStep(actionId, adapter))),
  });
}

export function listActionRecipes() {
  return Object.keys(ACTION_RECIPES);
}

/**
 * AI/API에 노출할 안정 동작 카탈로그(플랫폼 표기 반영).
 */
export function getActionCatalog({ platform = process.platform } = {}) {
  const adapter = getPlatformAdapter(platform);
  return Object.freeze(
    listActions().map((action) => {
      const shortcut = action.shortcut
        ? {
            tokens: action.shortcut,
            display: adapter.formatShortcut(action.shortcut),
            accelerator: adapter.formatAccelerator(action.shortcut),
          }
        : null;
      return Object.freeze({
        id: action.id,
        label: action.label,
        ariaLabel: action.ariaLabel,
        tooltip: action.tooltip,
        icon: action.icon,
        group: action.group,
        tier: action.tier,
        shortcut,
        description: action.description,
        legacyLabels: action.legacyLabels,
      });
    }),
  );
}

