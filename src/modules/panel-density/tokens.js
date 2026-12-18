/**
 * 패널 밀도·정렬 토큰.
 * 화면마다 흩어진 여백/라벨 폭/행 높이 값을 이 파일의 상수로 통일한다.
 * 모든 간격 값은 SPACING_STEPS 안의 값만 사용한다.
 */
export const SPACING_STEPS = Object.freeze([4, 8, 12, 16, 24]);

export const SPACING = Object.freeze({
  xs: SPACING_STEPS[0],
  sm: SPACING_STEPS[1],
  md: SPACING_STEPS[2],
  lg: SPACING_STEPS[3],
  xl: SPACING_STEPS[4],
  panelPadding: SPACING_STEPS[2],
  sectionGap: SPACING_STEPS[3],
  fieldGap: SPACING_STEPS[1],
  labelGap: SPACING_STEPS[1],
  helpIndent: SPACING_STEPS[3],
  sectionHeaderGap: SPACING_STEPS[0],
  controlGap: SPACING_STEPS[0],
});

export const LABEL_WIDTH = Object.freeze({
  compact: 56,
  default: 72,
  wide: 96,
});

export const ROW_HEIGHT = Object.freeze({
  compact: 24,
  default: 32,
  relaxed: 40,
});

export const ALIGNMENT = Object.freeze({
  label: 'start',
  control: 'start',
  numeric: 'end',
  row: 'center',
  sectionHeader: 'space-between',
  help: 'start',
});

export const DENSITY_LEVELS = Object.freeze(['compact', 'default', 'relaxed']);
export const DEFAULT_DENSITY = 'default';

export const DENSITY_PRESETS = Object.freeze({
  compact: Object.freeze({
    rowHeight: ROW_HEIGHT.compact,
    fieldGap: SPACING.xs,
    sectionGap: SPACING.sm,
    panelPadding: SPACING.sm,
  }),
  default: Object.freeze({
    rowHeight: ROW_HEIGHT.default,
    fieldGap: SPACING.sm,
    sectionGap: SPACING.lg,
    panelPadding: SPACING.md,
  }),
  relaxed: Object.freeze({
    rowHeight: ROW_HEIGHT.relaxed,
    fieldGap: SPACING.md,
    sectionGap: SPACING.xl,
    panelPadding: SPACING.lg,
  }),
});

export function resolveDensityPreset(density) {
  const key = typeof density === 'string' ? density.trim().toLowerCase() : '';
  const id = DENSITY_PRESETS[key] ? key : DEFAULT_DENSITY;
  return Object.freeze({ id, ...DENSITY_PRESETS[id] });
}
