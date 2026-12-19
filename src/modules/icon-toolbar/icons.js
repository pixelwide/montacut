/**
 * 아이콘 일관성 계약.
 * 모든 아이콘은 같은 24x24 viewBox, 같은 stroke 두께/라운드 규격을 쓴다.
 * 실제 렌더링 시 SVG path를 그대로 쓰거나, id를 사내 아이콘 세트 이름으로 매핑한다.
 */
export const ICON_VIEWBOX = '0 0 24 24';
export const ICON_STROKE_WIDTH = 1.75;
export const ICON_LINE_CAP = 'round';
export const ICON_LINE_JOIN = 'round';

export const ICONS = Object.freeze({
  import: Object.freeze({
    viewBox: ICON_VIEWBOX,
    paths: ['M12 3v12', 'M7 10l5 5 5-5', 'M4 19h16'],
  }),
  play: Object.freeze({
    viewBox: ICON_VIEWBOX,
    paths: ['M8 5l11 7-11 7z'],
  }),
  split: Object.freeze({
    viewBox: ICON_VIEWBOX,
    paths: ['M4 6h6v12H4z', 'M14 6h6v12h-6z', 'M12 3v18'],
  }),
  'align-sound': Object.freeze({
    viewBox: ICON_VIEWBOX,
    paths: ['M3 12h2l2-5 3 10 3-8 3 6 2-3h3'],
  }),
  subtitle: Object.freeze({
    viewBox: ICON_VIEWBOX,
    paths: ['M4 5h16v14H4z', 'M7 14h4', 'M13 14h4', 'M7 10h10'],
  }),
  export: Object.freeze({
    viewBox: ICON_VIEWBOX,
    paths: ['M12 15V3', 'M7 8l5-5 5 5', 'M4 15v5h16v-5'],
  }),
  save: Object.freeze({
    viewBox: ICON_VIEWBOX,
    paths: ['M5 4h11l3 3v13H5z', 'M8 4v6h7V4', 'M8 17h8'],
  }),
  undo: Object.freeze({
    viewBox: ICON_VIEWBOX,
    paths: ['M9 7L4 12l5 5', 'M4 12h10a5 5 0 0 1 0 10h-2'],
  }),
  redo: Object.freeze({
    viewBox: ICON_VIEWBOX,
    paths: ['M15 7l5 5-5 5', 'M20 12H10a5 5 0 0 0 0 10h2'],
  }),
  'zoom-in': Object.freeze({
    viewBox: ICON_VIEWBOX,
    paths: ['M10 4a6 6 0 100 12 6 6 0 000-12', 'M15 15l5 5', 'M10 7v6', 'M7 10h6'],
  }),
  'zoom-out': Object.freeze({
    viewBox: ICON_VIEWBOX,
    paths: ['M10 4a6 6 0 100 12 6 6 0 000-12', 'M15 15l5 5', 'M7 10h6'],
  }),
  fit: Object.freeze({
    viewBox: ICON_VIEWBOX,
    paths: ['M4 9V4h5', 'M20 9V4h-5', 'M4 15v5h5', 'M20 15v5h-5'],
  }),
  magnet: Object.freeze({
    viewBox: ICON_VIEWBOX,
    paths: ['M6 4v8a6 6 0 0012 0V4h-4v8a2 2 0 01-4 0V4z', 'M6 8h4', 'M14 8h4'],
  }),
  fullscreen: Object.freeze({
    viewBox: ICON_VIEWBOX,
    paths: ['M4 9V4h5', 'M20 9V4h-5', 'M4 15v5h5', 'M20 15v5h-5', 'M9 4h6', 'M9 20h6'],
  }),
  settings: Object.freeze({
    viewBox: ICON_VIEWBOX,
    paths: ['M12 8a4 4 0 100 8 4 4 0 000-8', 'M12 2v3', 'M12 19v3', 'M2 12h3', 'M19 12h3', 'M5 5l2 2', 'M17 17l2 2', 'M19 5l-2 2', 'M7 17l-2 2'],
  }),
  keyboard: Object.freeze({
    viewBox: ICON_VIEWBOX,
    paths: ['M3 6h18v12H3z', 'M7 10h.01', 'M11 10h.01', 'M15 10h.01', 'M8 14h8'],
  }),
  more: Object.freeze({
    viewBox: ICON_VIEWBOX,
    paths: ['M6 12h.01', 'M12 12h.01', 'M18 12h.01'],
  }),
  media: Object.freeze({
    viewBox: ICON_VIEWBOX,
    paths: ['M4 5h16v14H4z', 'M4 16l5-5 4 4 3-3 4 4'],
  }),
  sound: Object.freeze({
    viewBox: ICON_VIEWBOX,
    paths: ['M4 10v4', 'M8 7v10', 'M12 4v16', 'M16 7v10', 'M20 10v4'],
  }),
  text: Object.freeze({
    viewBox: ICON_VIEWBOX,
    paths: ['M5 6h14', 'M12 6v13', 'M9 19h6'],
  }),
  effects: Object.freeze({
    viewBox: ICON_VIEWBOX,
    paths: ['M12 3l1.5 5L18 9.5 13.5 11 12 16l-1.5-5L6 9.5 10.5 8z'],
  }),
  filter: Object.freeze({
    viewBox: ICON_VIEWBOX,
    paths: ['M4 5h16l-6 7v6l-4 2v-8z'],
  }),
  transition: Object.freeze({
    viewBox: ICON_VIEWBOX,
    paths: ['M4 5h7v14H4z', 'M13 5h7v14h-7z', 'M11 12h2'],
  }),
  'menu-item': Object.freeze({
    viewBox: ICON_VIEWBOX,
    paths: ['M12 5a7 7 0 100 14 7 7 0 000-14'],
  }),
});

export function hasIcon(iconId) {
  return Object.prototype.hasOwnProperty.call(ICONS, iconId);
}

export function getIcon(iconId) {
  const icon = ICONS[iconId];
  if (!icon) {
    throw new Error(`Unknown icon id: ${iconId}`);
  }
  return icon;
}
