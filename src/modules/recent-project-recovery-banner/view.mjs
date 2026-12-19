import { getPlatformAdapter } from './platform.mjs';
import { RECENT_ICONS } from './recents.mjs';
import {
  RECOVERY_CHOICE_RULES,
  RECOVERY_CHOICE_VALUES,
  RECOVERY_ICONS,
} from './recovery.mjs';
import { isRecoveryBannerVisible, validateRecoveryUiState } from './model.mjs';

/** 아이콘 중심 심플 UI용 짧은 문구만 둔다. 문장형 설명은 넣지 않는다. */
export const RECOVERY_UI_COPY = Object.freeze({
  bannerTitle: '자동 복구 가능',
  bannerTitleOriginalMissing: '원본 없이 복구 가능',
  dismissLabel: '배너 닫기',
  recentListLabel: '최근 프로젝트',
  choiceLabels: Object.freeze({
    recover: '복구',
    'open-original': '원본 열기',
    discard: '버리기',
  }),
});

export function buildRecoveryUiViewModel(state, { platform, timeZone } = {}) {
  validateRecoveryUiState(state);
  const adapter = getPlatformAdapter(platform === undefined ? state.platform : platform);
  const visible = isRecoveryBannerVisible(state);
  const candidate = state.recovery;

  const recentItems = state.recents.map((item) => ({
    id: item.id,
    name: item.name,
    path: item.path,
    missing: item.missing,
    lastOpenedAt: item.lastOpenedAt,
    lastOpenedAtDisplay: adapter.formatDateTime(item.lastOpenedAtMs, timeZone),
    icon: item.missing ? RECENT_ICONS.MISSING : item.icon,
    statusIcon: item.missing ? RECENT_ICONS.MISSING : null,
    badgeIcon: item.missing ? RECOVERY_ICONS.WARNING : null,
    missingLabel: item.missing ? adapter.missingFileLabel : null,
    ariaLabel: item.missing
      ? `${item.name} (${adapter.missingFileLabel})`
      : item.name,
    actions: [
      {
        id: 'open-recent',
        icon: RECENT_ICONS.OPEN,
        enabled: !item.missing,
        primary: !item.missing,
      },
      {
        id: 'reveal-recent',
        icon: RECENT_ICONS.REVEAL,
        label: adapter.revealInFinderLabel,
        enabled: item.missing,
        primary: item.missing,
      },
    ],
  }));

  const choices =
    candidate !== null && candidate.present
      ? RECOVERY_CHOICE_VALUES.map((choice) => {
          const rule = RECOVERY_CHOICE_RULES[choice];
          const enabled = rule.requiresAvailable ? candidate.available : true;
          return {
            id: choice,
            icon: rule.icon,
            label: RECOVERY_UI_COPY.choiceLabels[choice],
            enabled,
            primary: choice === 'recover' && candidate.available,
            effectType: rule.effectType,
          };
        })
      : [];

  const banner = {
    visible,
    key: candidate !== null && candidate.present ? candidate.key : null,
    icon: visible ? RECOVERY_ICONS.BANNER : null,
    title: visible
      ? candidate.originalMissing
        ? RECOVERY_UI_COPY.bannerTitleOriginalMissing
        : RECOVERY_UI_COPY.bannerTitle
      : null,
    detail: visible
      ? candidate.originalMissing
        ? `복구 지점 ${candidate.recoverySavedAtDisplay}`
        : `복구 지점 ${candidate.recoverySavedAtDisplay} · 원본 ${candidate.originalUpdatedAtDisplay}`
      : null,
    recoverySavedAt: candidate !== null && candidate.present ? candidate.recoverySavedAt : null,
    recoverySavedAtDisplay:
      candidate !== null && candidate.present ? candidate.recoverySavedAtDisplay : null,
    originalUpdatedAt:
      candidate !== null && candidate.present ? candidate.originalUpdatedAt : null,
    originalUpdatedAtDisplay:
      candidate !== null && candidate.present ? candidate.originalUpdatedAtDisplay : null,
    isNewerThanOriginal:
      candidate !== null && candidate.present ? candidate.isNewerThanOriginal : false,
    originalMissing:
      candidate !== null && candidate.present ? candidate.originalMissing : false,
    choices: visible ? choices : [],
    dismiss: {
      id: 'dismiss-banner',
      icon: RECOVERY_ICONS.DISMISS,
      label: RECOVERY_UI_COPY.dismissLabel,
      visible,
    },
  };

  return {
    recents: {
      visible: recentItems.length > 0,
      count: recentItems.length,
      icon: RECENT_ICONS.RECENT,
      label: RECOVERY_UI_COPY.recentListLabel,
      openShortcut: adapter.openProjectShortcutDisplay,
      items: recentItems,
    },
    banner,
    lastResolution: state.lastResolution,
    platform: {
      id: adapter.platform,
      name: adapter.name,
      baseline: adapter.baseline,
      macOnly: adapter.macOnly,
    },
  };
}
