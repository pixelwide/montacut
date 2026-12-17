// 프레임 단위 구간 유틸리티
// 모든 구간은 반개구간 [start, end): 시작 포함, 끝 제외.

export function isValidFrame(value) {
  return Number.isInteger(value) && value >= 0;
}

export function rangeLength(range) {
  if (!range) return 0;
  return Math.max(0, range.end - range.start);
}

export function containsFrame(range, frame) {
  if (!range) return false;
  return frame >= range.start && frame < range.end;
}

export function rangesOverlap(a, b) {
  if (!a || !b) return false;
  return a.start < b.end && b.start < a.end;
}

export function intersectRanges(a, b) {
  if (!a || !b) return null;
  const start = Math.max(a.start, b.start);
  const end = Math.min(a.end, b.end);
  return end > start ? { start, end } : null;
}

export function clampRange(range, min, max) {
  if (!range) return null;
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  const start = Math.min(Math.max(range.start, lo), hi);
  const end = Math.min(Math.max(range.end, lo), hi);
  return { start, end: Math.max(start, end) };
}

export function expandRange(range, margin, min, max) {
  if (!range) return null;
  const safeMargin = Number.isFinite(margin) && margin > 0 ? margin : 0;
  const rawStart = range.start - safeMargin;
  const rawEnd = range.end + safeMargin;
  const start = Math.max(min, rawStart);
  const end = Math.min(max, rawEnd);
  return {
    range: { start, end: Math.max(start, end) },
    rawRange: { start: rawStart, end: rawEnd },
    clampedStart: rawStart < min,
    clampedEnd: rawEnd > max,
  };
}

export function mergeRanges(ranges) {
  const valid = (ranges ?? [])
    .filter((r) => r && Number.isFinite(r.start) && Number.isFinite(r.end) && r.end > r.start)
    .map((r) => ({ start: r.start, end: r.end }))
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const merged = [];
  for (const current of valid) {
    const last = merged[merged.length - 1];
    // 반개구간이므로 a.end === b.start 이면 인접(빈틈 없음)으로 병합한다.
    if (last && current.start <= last.end) {
      if (current.end > last.end) last.end = current.end;
    } else {
      merged.push(current);
    }
  }
  return merged;
}

export function totalCoveredLength(ranges) {
  return mergeRanges(ranges).reduce((sum, r) => sum + (r.end - r.start), 0);
}

export function subtractRanges(base, covers) {
  if (!base || base.end <= base.start) return [];
  const clipped = mergeRanges(
    (covers ?? [])
      .map((c) => intersectRanges(c, base))
      .filter((c) => c !== null),
  );

  const gaps = [];
  let cursor = base.start;
  for (const cover of clipped) {
    if (cover.start > cursor) {
      gaps.push({ start: cursor, end: cover.start });
    }
    if (cover.end > cursor) cursor = cover.end;
  }
  if (cursor < base.end) {
    gaps.push({ start: cursor, end: base.end });
  }
  return gaps;
}
