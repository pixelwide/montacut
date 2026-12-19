import {
  PRIMARY_ACTION_IDS,
  SECONDARY_ACTION_IDS,
} from './action-ids.js';
import { getAction } from './actions.js';
import { getIcon } from './icons.js';
import { getPlatformAdapter } from './platform.js';

export const TOOLBAR_GROUPS = Object.freeze([
  Object.freeze({
    id: 'media',
    label: '미디어',
    actionIds: Object.freeze(['import']),
  }),
  Object.freeze({
    id: 'edit',
    label: '편집',
    actionIds: Object.freeze(['play', 'split', 'align-sound', 'subtitle']),
  }),
  Object.freeze({
    id: 'output',
    label: '출력/저장',
    actionIds: Object.freeze(['export', 'save']),
  }),
]);

function buildShortcut(shortcut, adapter) {
  if (!shortcut) return null;
  return Object.freeze({
    tokens: shortcut,
    display: adapter.formatShortcut(shortcut),
    accelerator: adapter.formatAccelerator(shortcut),
  });
}

function buildActionItem(action, { adapter, tier, showLabel }) {
  const icon = getIcon(action.icon);
  const shortcut = buildShortcut(action.shortcut, adapter);
  const tooltip = shortcut
    ? `${action.tooltip} (${shortcut.display})`
    : action.tooltip;

  return Object.freeze({
    id: action.id,
    actionId: action.id,
    kind: 'action',
    tier,
    label: action.label,
    ariaLabel: action.ariaLabel,
    tooltip,
    icon: action.icon,
    iconSpec: icon,
    shortcut,
    showLabel,
    labelPosition: showLabel ? 'below' : 'none',
    group: action.group,
    description: action.description,
  });
}

/**
 * 상단 툴바 모델.
 * 주요 동작 7개는 아이콘+짧은 라벨로 항상 노출하고, 보조 동작은 더보기(overflow)로 접는다.
 */
export function buildToolbarModel({ platform = process.platform } = {}) {
  const adapter = getPlatformAdapter(platform);

  const groups = TOOLBAR_GROUPS.map((group) => ({
    id: group.id,
    label: group.label,
    ariaLabel: `${group.label} 도구`,
    items: group.actionIds.map((actionId) =>
      buildActionItem(getAction(actionId), {
        adapter,
        tier: 'primary',
        showLabel: true,
      }),
    ),
  }));

  const primaryItems = groups.flatMap((group) => group.items);

  const overflowItems = SECONDARY_ACTION_IDS.map((actionId) =>
    buildActionItem(getAction(actionId), {
      adapter,
      tier: 'secondary',
      showLabel: true,
    }),
  );

  const overflow = Object.freeze({
    id: 'more',
    kind: 'overflow',
    label: '더보기',
    ariaLabel: '보조 도구 더보기',
    tooltip: '더보기',
    icon: 'more',
    iconSpec: getIcon('more'),
    showLabel: false,
    labelPosition: 'none',
    expanded: false,
    itemIds: Object.freeze(overflowItems.map((item) => item.id)),
    items: Object.freeze(overflowItems),
  });

  return Object.freeze({
    id: 'main-toolbar',
    role: 'toolbar',
    ariaLabel: '몬타컷 메인 툴바',
    platform: adapter.platform,
    groups: Object.freeze(groups.map((group) => Object.freeze({
      ...group,
      items: Object.freeze(group.items),
    }))),
    primaryItems: Object.freeze(primaryItems),
    overflow,
    primaryActionIds: PRIMARY_ACTION_IDS,
    secondaryActionIds: SECONDARY_ACTION_IDS,
  });
}

export function listToolbarActionIds(toolbarModel) {
  return [
    ...toolbarModel.primaryItems.map((item) => item.actionId),
    ...toolbarModel.overflow.items.map((item) => item.actionId),
  ];
}

/**
 * DOM/React 어댑터에서 바로 펼쳐 쓸 수 있는 접근성 속성.
 */
export function toAriaAttributes(item) {
  return Object.freeze({
    'aria-label': item.ariaLabel,
    title: item.tooltip,
  });
}
