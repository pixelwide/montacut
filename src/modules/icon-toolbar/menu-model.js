import { ACTION_IDS } from './action-ids.js';
import { getAction, resolveActionId } from './actions.js';
import { getIcon } from './icons.js';
import { getPlatformAdapter } from './platform.js';

/**
 * 텍스트만 나열된 레거시 메뉴 라벨 -> 아이콘/동작 매핑.
 * 알 수 없는 항목은 'menu-item' 기본 아이콘으로 치환하고 mapped:false로 표시한다.
 */
export const PANEL_LABELS = Object.freeze({
  미디어: Object.freeze({ id: 'panel-media', icon: 'media', label: '미디어' }),
  사운드: Object.freeze({ id: 'panel-sound', icon: 'sound', label: '사운드' }),
  자막: Object.freeze({ id: 'panel-subtitle', icon: 'subtitle', label: '자막' }),
  텍스트: Object.freeze({ id: 'panel-text', icon: 'text', label: '텍스트' }),
  효과: Object.freeze({ id: 'panel-effects', icon: 'effects', label: '효과' }),
  필터: Object.freeze({ id: 'panel-filter', icon: 'filter', label: '필터' }),
  전환: Object.freeze({ id: 'panel-transition', icon: 'transition', label: '전환' }),
});

export const DEFAULT_SIDE_MENU_SPEC = Object.freeze([
  Object.freeze({ type: 'panel', label: '미디어' }),
  Object.freeze({ type: 'panel', label: '사운드' }),
  Object.freeze({ type: 'panel', label: '자막' }),
  Object.freeze({ type: 'panel', label: '텍스트' }),
  Object.freeze({ type: 'panel', label: '효과' }),
  Object.freeze({ type: 'panel', label: '필터' }),
  Object.freeze({ type: 'panel', label: '전환' }),
  Object.freeze({ type: 'action', actionId: ACTION_IDS.SAVE }),
  Object.freeze({ type: 'action', actionId: ACTION_IDS.EXPORT }),
]);

function normalizeLegacyItem(item) {
  if (typeof item === 'string') return { label: item };
  if (item && typeof item === 'object') {
    if (typeof item.label === 'string') return item;
    if (typeof item.actionId === 'string') return item;
  }
  throw new Error('Menu item must be a label string or an object with label/actionId');
}

function slugify(value) {
  return value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}-]/gu, '');
}

function buildPanelItem(panel) {
  const icon = getIcon(panel.icon);
  return Object.freeze({
    id: panel.id,
    kind: 'menu-item',
    menuItemType: 'panel',
    label: panel.label,
    ariaLabel: `${panel.label} 패널 열기`,
    tooltip: `${panel.label} 패널`,
    icon: panel.icon,
    iconSpec: icon,
    showLabel: true,
    mapped: true,
  });
}

function buildMenuActionItem(action, adapter, showLabel = true) {
  const icon = getIcon(action.icon);
  const shortcut = action.shortcut
    ? {
        tokens: action.shortcut,
        display: adapter.formatShortcut(action.shortcut),
        accelerator: adapter.formatAccelerator(action.shortcut),
      }
    : null;
  const tooltip = shortcut
    ? `${action.tooltip} (${shortcut.display})`
    : action.tooltip;

  return Object.freeze({
    id: action.id,
    actionId: action.id,
    kind: 'action',
    menuItemType: action.tier === 'primary' ? 'primary' : 'secondary',
    tier: action.tier,
    label: action.label,
    ariaLabel: action.ariaLabel,
    tooltip,
    icon: action.icon,
    iconSpec: icon,
    shortcut,
    showLabel,
    mapped: true,
  });
}

/**
 * 레거시 텍스트 메뉴 목록을 아이콘 항목으로 치환한다.
 * @param {Array<string|{label?:string, actionId?:string}>} legacyItems
 */
export function mapLegacyMenuItems(legacyItems, { platform = process.platform } = {}) {
  const adapter = getPlatformAdapter(platform);

  return legacyItems.map((rawItem) => {
    const item = normalizeLegacyItem(rawItem);

    if (typeof item.actionId === 'string') {
      return buildMenuActionItem(getAction(resolveActionId(item.actionId)), adapter);
    }

    const label = item.label.trim();
    if (label === '') {
      throw new Error('Legacy menu label must not be empty');
    }

    try {
      const actionId = resolveActionId(label);
      return buildMenuActionItem(getAction(actionId), adapter);
    } catch {
      // 동작 라벨이 아니면 패널 라벨 또는 기본 아이콘으로 치환한다.
    }

    if (Object.prototype.hasOwnProperty.call(PANEL_LABELS, label)) {
      return buildPanelItem(PANEL_LABELS[label]);
    }

    const fallbackIcon = getIcon('menu-item');
    return Object.freeze({
      id: item.id ?? `legacy-${slugify(label) || 'item'}`,
      kind: 'menu-item',
      menuItemType: 'legacy',
      label,
      ariaLabel: label,
      tooltip: label,
      icon: 'menu-item',
      iconSpec: fallbackIcon,
      showLabel: true,
      mapped: false,
    });
  });
}

/**
 * 좌측 메뉴 모델. 모든 항목은 아이콘 + 짧은 라벨 + 접근성 라벨/툴팁을 갖는다.
 */
export function buildSideMenuModel({ platform = process.platform, legacyItems } = {}) {
  const adapter = getPlatformAdapter(platform);

  const items = legacyItems
    ? mapLegacyMenuItems(legacyItems, { platform })
    : DEFAULT_SIDE_MENU_SPEC.map((spec) => {
        if (spec.type === 'panel') {
          return buildPanelItem(PANEL_LABELS[spec.label]);
        }
        return buildMenuActionItem(getAction(spec.actionId), adapter);
      });

  const panelItems = items.filter((item) => item.menuItemType === 'panel');
  const actionItems = items.filter((item) => item.menuItemType !== 'panel');

  return Object.freeze({
    id: 'left-menu',
    role: 'navigation',
    ariaLabel: '몬타컷 좌측 메뉴',
    platform: adapter.platform,
    groups: Object.freeze([
      Object.freeze({
        id: 'panels',
        label: '편집 패널',
        ariaLabel: '편집 패널',
        items: Object.freeze(panelItems),
      }),
      Object.freeze({
        id: 'project-actions',
        label: '프로젝트',
        ariaLabel: '프로젝트 동작',
        items: Object.freeze(actionItems),
      }),
    ]),
    items: Object.freeze(items),
    textOnlyCount: items.filter((item) => !item.icon).length,
    unmappedCount: items.filter((item) => item.mapped === false).length,
  });
}
