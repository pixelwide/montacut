/**
 * 몬타컷 동작 id 안정 계약.
 * UI, API, AI 레시피가 모두 같은 문자열을 사용한다. 값은 한 번 공개되면 변경하지 않는다.
 */
export const ACTION_IDS = Object.freeze({
  // 주요 동작 (아이콘 + 짧은 라벨)
  IMPORT: 'import',
  PLAY: 'play',
  SPLIT: 'split',
  ALIGN_SOUND: 'align-sound',
  SUBTITLE: 'subtitle',
  EXPORT: 'export',
  SAVE: 'save',

  // 보조 동작 (더보기로 접힘)
  UNDO: 'undo',
  REDO: 'redo',
  ZOOM_IN: 'zoom-in',
  ZOOM_OUT: 'zoom-out',
  FIT_TIMELINE: 'fit-timeline',
  TOGGLE_SNAP: 'toggle-snap',
  FULLSCREEN: 'fullscreen',
  SETTINGS: 'settings',
  SHORTCUTS: 'shortcuts',
});

export const PRIMARY_ACTION_IDS = Object.freeze([
  ACTION_IDS.IMPORT,
  ACTION_IDS.PLAY,
  ACTION_IDS.SPLIT,
  ACTION_IDS.ALIGN_SOUND,
  ACTION_IDS.SUBTITLE,
  ACTION_IDS.EXPORT,
  ACTION_IDS.SAVE,
]);

export const SECONDARY_ACTION_IDS = Object.freeze([
  ACTION_IDS.UNDO,
  ACTION_IDS.REDO,
  ACTION_IDS.ZOOM_IN,
  ACTION_IDS.ZOOM_OUT,
  ACTION_IDS.FIT_TIMELINE,
  ACTION_IDS.TOGGLE_SNAP,
  ACTION_IDS.FULLSCREEN,
  ACTION_IDS.SETTINGS,
  ACTION_IDS.SHORTCUTS,
]);

export const ALL_ACTION_IDS = Object.freeze([
  ...PRIMARY_ACTION_IDS,
  ...SECONDARY_ACTION_IDS,
]);
