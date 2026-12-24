/**
 * 미리보기 전/후 비교 분할 (사장님 지시 2026-12-24 07:49 KST).
 *
 * 미리보기 화면에서 "효과 적용 전"과 "적용 후"를 한 화면에 놓고 볼 수 있는
 * 미리보기 전용 분할 모드. 좌우(left_right)·상하(top_bottom) 두 방향과
 * 분할선 비율(ratio)을 가지며, 모든 값은 미리보기 렌더에만 쓰인다.
 * MP4 출력 파이프라인(`/api/render/local`)은 이 모듈을 사용하지 않는다.
 */

export type PreviewSplitMode = 'off' | 'left_right' | 'top_bottom';

export const PREVIEW_SPLIT_MODES: readonly PreviewSplitMode[] = [
  'off',
  'left_right',
  'top_bottom',
];

/** 분할선을 화면 가장자리로 밀어붙여 한쪽이 완전히 사라지지 않도록 한계를 둔다. */
export const PREVIEW_SPLIT_RATIO_MIN = 0.05;
export const PREVIEW_SPLIT_RATIO_MAX = 0.95;
export const PREVIEW_SPLIT_RATIO_DEFAULT = 0.5;

export interface PreviewSplitSettings {
  mode: PreviewSplitMode;
  ratio: number;
}

export const PREVIEW_SPLIT_DEFAULTS: PreviewSplitSettings = {
  mode: 'off',
  ratio: PREVIEW_SPLIT_RATIO_DEFAULT,
};

export function normalizePreviewSplitMode(value: unknown): PreviewSplitMode {
  const raw = String(value ?? '').trim().toLowerCase();
  if (
    raw === 'left_right' ||
    raw === 'lr' ||
    raw === 'vertical' ||
    raw === 'vertical_divider' ||
    raw === 'side' ||
    raw === 'side_by_side'
  ) {
    return 'left_right';
  }
  if (
    raw === 'top_bottom' ||
    raw === 'tb' ||
    raw === 'horizontal' ||
    raw === 'horizontal_divider' ||
    raw === 'stacked'
  ) {
    return 'top_bottom';
  }
  return 'off';
}

export function clampPreviewSplitRatio(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return PREVIEW_SPLIT_RATIO_DEFAULT;
  const clamped = Math.min(PREVIEW_SPLIT_RATIO_MAX, Math.max(PREVIEW_SPLIT_RATIO_MIN, n));
  return Math.round(clamped * 1000) / 1000;
}

export function normalizePreviewSplit(value: unknown): PreviewSplitSettings {
  if (typeof value === 'string') {
    return { mode: normalizePreviewSplitMode(value), ratio: PREVIEW_SPLIT_RATIO_DEFAULT };
  }
  const src = (value ?? {}) as Record<string, unknown>;
  return {
    mode: normalizePreviewSplitMode(src.mode ?? src.split_mode),
    ratio: clampPreviewSplitRatio(src.ratio ?? src.split_ratio),
  };
}

/** 분할선 각도(도). CSS `linear-gradient(<deg>, ...)`의 진행 방향을 그대로 쓴다. */
export function previewSplitAngle(mode: PreviewSplitMode): number {
  return mode === 'top_bottom' ? 180 : 90;
}

/**
 * 분할선이 놓이는 CSS 좌표(0 위/왼쪽 ~ 100 아래/오른쪽).
 * 좌우 분할은 ratio가 가로 위치, 상하 분할은 세로 위치다.
 */
export function previewSplitDividerPercent(split: PreviewSplitSettings): number {
  return Math.round(clampPreviewSplitRatio(split.ratio) * 1000) / 10;
}

/**
 * 미리보기 레이어에 적용할 clip-path 값.
 * `before`(효과 적용 전)는 분할선 앞쪽(왼쪽/위), `after`(적용 후)는 뒤쪽을 차지한다.
 */
export function previewSplitClipPath(
  split: PreviewSplitSettings,
  side: 'before' | 'after'
): string | null {
  if (split.mode === 'off') return null;
  const p = previewSplitDividerPercent(split);
  const q = Math.round((100 - p) * 1000) / 1000;
  const pct = `${p}%`;
  if (split.mode === 'left_right') {
    return side === 'before' ? `inset(0 ${q}% 0 0)` : `inset(0 0 0 ${pct})`;
  }
  return side === 'before' ? `inset(0 0 ${q}% 0)` : `inset(${pct} 0 0 0)`;
}

/** 분할선 드래그: pointer 픽셀 좌표를 0..1 비율로 바꾼다. */
export function previewSplitRatioFromPointer(
  mode: PreviewSplitMode,
  pointer: { x: number; y: number },
  box: { left: number; top: number; width: number; height: number }
): number {
  if (mode === 'off') return PREVIEW_SPLIT_RATIO_DEFAULT;
  const raw =
    mode === 'top_bottom'
      ? (pointer.y - box.top) / Math.max(1, box.height)
      : (pointer.x - box.left) / Math.max(1, box.width);
  return clampPreviewSplitRatio(raw);
}

/** 상태 배지·툴팁용 요약 문자열. */
export function previewSplitSummary(split: PreviewSplitSettings): string {
  if (split.mode === 'off') return '분할 없음';
  const pct = Math.round(previewSplitDividerPercent(split));
  const axis = split.mode === 'left_right' ? '좌우' : '상하';
  return `${axis} 분할 · 적용 전 ${pct}% / 적용 후 ${100 - pct}%`;
}

/** 분할 모드 켜기/끄기 토글. 이미 켜져 있으면 off. */
export function togglePreviewSplitMode(
  current: PreviewSplitMode,
  next: PreviewSplitMode = 'left_right'
): PreviewSplitMode {
  const wanted = normalizePreviewSplitMode(next);
  return current === 'off' ? (wanted === 'off' ? 'left_right' : wanted) : 'off';
}

/**
 * 미리보기 PNG 요청에 실어 보낼 쿼리 조각.
 * 꺼져 있을 때도 `split_mode=off`를 명시해 서버 전역 분할 상태가 켜져 있어도
 * 클라이언트의 off 요청이 덮이지 않게 한다.
 */
export function previewSplitQuery(split: PreviewSplitSettings): string {
  const mode = normalizePreviewSplitMode(split.mode);
  return `&split_mode=${encodeURIComponent(mode)}&split_ratio=${clampPreviewSplitRatio(split.ratio)}`;
}
