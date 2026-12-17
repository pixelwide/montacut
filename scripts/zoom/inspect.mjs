import {
  EPS,
  clamp,
  clampScrollOffset,
  clampZoom,
  computeRenderRange,
  computeVisibleRange,
  computeZoomAnchor,
  isFiniteNumber,
  snapRangeToFrames,
} from './range.mjs';
import { selectRenderClips } from './clips.mjs';

const DEFAULT_POLICY = {
  overscanPx: 0,
  minClipWidthPx: 0,
  minZoom: 1,
  maxZoom: 1000,
};

function makeCheck(code, severity, message, details) {
  const entry = { code, severity, message };
  if (details !== undefined) entry.details = details;
  return entry;
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

/**
 * 합성 타임라인 입력을 검사하고 계산 결과 + 판정 요약을 반환한다.
 */
export function inspectTimeline(input) {
  const checks = [];
  const src = asObject(input);
  const seqIn = asObject(src.sequence);
  const vpIn = asObject(src.viewport);
  const polIn = asObject(src.policy);
  const playheadIn =
    src.playhead !== undefined && src.playhead !== null && typeof src.playhead === 'object' && !Array.isArray(src.playhead)
      ? src.playhead
      : null;

  if (src.playhead !== undefined && src.playhead !== null && playheadIn === null) {
    checks.push(
      makeCheck('PLAYHEAD_INVALID', 'error', '플레이헤드 정보가 객체가 아닙니다.', {
        playhead: src.playhead,
      }),
    );
  }

  // --- 시퀀스 검증 ---
  let duration = seqIn.duration;
  if (!isFiniteNumber(duration) || duration <= 0) {
    checks.push(
      makeCheck('SEQUENCE_DURATION_INVALID', 'error', '시퀀스 전체 길이는 0보다 큰 유한한 숫자여야 합니다.', {
        duration: seqIn.duration,
      }),
    );
    duration = 0;
  }

  let fps = seqIn.fps;
  if (!isFiniteNumber(fps) || fps <= 0) {
    checks.push(
      makeCheck('SEQUENCE_FPS_INVALID', 'error', '시퀀스 fps는 0보다 큰 유한한 숫자여야 합니다.', {
        fps: seqIn.fps,
      }),
    );
    fps = 30;
  }

  // --- 정책 검증 ---
  let overscanPx = polIn.overscanPx ?? DEFAULT_POLICY.overscanPx;
  if (!isFiniteNumber(overscanPx) || overscanPx < 0) {
    checks.push(
      makeCheck('POLICY_OVERSCAN_INVALID', 'error', '오버스캔은 0 이상의 유한한 숫자여야 합니다.', {
        overscanPx: polIn.overscanPx,
      }),
    );
    overscanPx = 0;
  }

  let minClipWidthPx = polIn.minClipWidthPx ?? DEFAULT_POLICY.minClipWidthPx;
  if (!isFiniteNumber(minClipWidthPx) || minClipWidthPx < 0) {
    checks.push(
      makeCheck('POLICY_MIN_CLIP_WIDTH_INVALID', 'error', '최소 클립 표시 너비는 0 이상의 유한한 숫자여야 합니다.', {
        minClipWidthPx: polIn.minClipWidthPx,
      }),
    );
    minClipWidthPx = 0;
  }

  let minZoom = polIn.minZoom ?? DEFAULT_POLICY.minZoom;
  let maxZoom = polIn.maxZoom ?? DEFAULT_POLICY.maxZoom;
  if (
    !isFiniteNumber(minZoom) ||
    minZoom <= 0 ||
    !isFiniteNumber(maxZoom) ||
    maxZoom <= 0 ||
    maxZoom < minZoom
  ) {
    checks.push(
      makeCheck('POLICY_ZOOM_RANGE_INVALID', 'error', '줌 정책 범위는 0보다 크고 minZoom <= maxZoom 이어야 합니다.', {
        minZoom: polIn.minZoom,
        maxZoom: polIn.maxZoom,
      }),
    );
    minZoom = 1;
    maxZoom = 1000;
  }
  const policy = { overscanPx, minClipWidthPx, minZoom, maxZoom };

  // --- 뷰포트 검증 ---
  let width = vpIn.width;
  if (!isFiniteNumber(width) || width <= 0) {
    checks.push(
      makeCheck('VIEWPORT_WIDTH_INVALID', 'error', '뷰포트 너비는 0보다 큰 유한한 숫자여야 합니다.', {
        width: vpIn.width,
      }),
    );
    width = 1;
  }

  let requestedZoom = vpIn.zoom;
  let zoomInvalid = false;
  if (!isFiniteNumber(requestedZoom) || requestedZoom <= 0) {
    checks.push(
      makeCheck('ZOOM_INVALID', 'error', '줌은 0보다 큰 유한한 숫자여야 합니다.', {
        zoom: vpIn.zoom,
      }),
    );
    zoomInvalid = true;
    requestedZoom = minZoom;
  }

  const zoomResult = clampZoom(requestedZoom, minZoom, maxZoom);
  const effectiveZoom = zoomResult.effectiveZoom;
  if (!zoomInvalid) {
    if (zoomResult.clampKind === 'min') {
      checks.push(
        makeCheck('ZOOM_CLAMPED_MIN', 'warning', '요청 줌이 정책 하한보다 작아 하한으로 보정했습니다.', {
          requestedZoom,
          effectiveZoom,
          minZoom,
        }),
      );
    } else if (zoomResult.clampKind === 'max') {
      checks.push(
        makeCheck('ZOOM_CLAMPED_MAX', 'warning', '요청 줌이 정책 상한보다 커서 상한으로 보정했습니다.', {
          requestedZoom,
          effectiveZoom,
          maxZoom,
        }),
      );
    } else {
      checks.push(
        makeCheck('ZOOM_IN_RANGE', 'pass', '줌이 정책 범위 내에 있습니다.', {
          zoom: effectiveZoom,
          minZoom,
          maxZoom,
        }),
      );
    }
  }

  let requestedScrollOffset = vpIn.scrollOffset ?? 0;
  if (!isFiniteNumber(requestedScrollOffset)) {
    checks.push(
      makeCheck('SCROLL_OFFSET_INVALID', 'error', '스크롤 오프셋은 유한한 숫자여야 합니다.', {
        scrollOffset: vpIn.scrollOffset,
      }),
    );
    requestedScrollOffset = 0;
  }

  const scrollResult = clampScrollOffset(requestedScrollOffset, duration, effectiveZoom, width);
  const effectiveScrollOffset = scrollResult.effectiveOffset;
  if (scrollResult.clampKind === 'negative') {
    checks.push(
      makeCheck('SCROLL_CLAMPED_NEGATIVE', 'warning', '스크롤 오프셋이 음수여서 0으로 보정했습니다.', {
        requestedScrollOffset,
        effectiveScrollOffset,
      }),
    );
  } else if (scrollResult.clampKind === 'end') {
    checks.push(
      makeCheck('SCROLL_CLAMPED_END', 'warning', '스크롤 오프셋이 최대 범위를 넘어 끝으로 보정했습니다.', {
        requestedScrollOffset,
        effectiveScrollOffset,
        maxScrollOffset: scrollResult.maxOffset,
      }),
    );
  } else {
    checks.push(
      makeCheck('SCROLL_IN_RANGE', 'pass', '스크롤 오프셋이 유효 범위 내에 있습니다.', {
        scrollOffset: effectiveScrollOffset,
        maxScrollOffset: scrollResult.maxOffset,
      }),
    );
  }

  // --- 보이는 구간 / 오버스캔 렌더 구간 ---
  const visible = computeVisibleRange({
    scrollOffset: effectiveScrollOffset,
    width,
    zoom: effectiveZoom,
    duration,
  });
  checks.push(
    makeCheck('VISIBLE_RANGE_OK', 'pass', '보이는 시간 구간을 계산했습니다.', {
      visibleStart: visible.start,
      visibleEnd: visible.end,
      clampedStart: visible.clampedStart,
      clampedEnd: visible.clampedEnd,
    }),
  );

  const render = computeRenderRange({
    visibleStart: visible.start,
    visibleEnd: visible.end,
    overscanPx,
    zoom: effectiveZoom,
    duration,
  });
  checks.push(
    makeCheck('OVERSCAN_RENDER_RANGE_OK', 'pass', '오버스캔을 포함한 렌더 구간을 계산했습니다.', {
      renderStart: render.start,
      renderEnd: render.end,
      overscanSec: render.overscanSec,
      clampedStart: render.clampedStart,
      clampedEnd: render.clampedEnd,
    }),
  );

  // --- 프레임 경계 스냅 ---
  const visibleFrames = snapRangeToFrames(visible.start, visible.end, fps, duration);
  const renderFrames = snapRangeToFrames(render.start, render.end, fps, duration);
  const frameSnapEmpty =
    visibleFrames.endFrame <= visibleFrames.startFrame && visible.end - visible.start > EPS;
  checks.push(
    makeCheck(
      frameSnapEmpty ? 'FRAME_RANGE_EMPTY' : 'FRAME_SNAP_OK',
      frameSnapEmpty ? 'warning' : 'pass',
      frameSnapEmpty
        ? '프레임 스냅 결과 표시 구간이 비어 있습니다.'
        : '보이는 구간과 렌더 구간을 프레임 경계로 스냅했습니다.',
      { visible: visibleFrames, render: renderFrames },
    ),
  );

  // --- 클립 검증 ---
  const rawClips = Array.isArray(src.clips) ? src.clips : [];
  if (src.clips !== undefined && !Array.isArray(src.clips)) {
    checks.push(
      makeCheck('CLIPS_NOT_ARRAY', 'error', '클립 목록은 배열이어야 합니다.', {
        type: typeof src.clips,
      }),
    );
  }

  const validClips = [];
  const seenIds = new Set();
  for (let i = 0; i < rawClips.length; i += 1) {
    const raw = rawClips[i];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      checks.push(makeCheck('CLIP_INVALID', 'warning', `클립 #${i} 항목이 객체가 아닙니다.`, { index: i }));
      continue;
    }

    const id = raw.id ?? `clip-${i}`;
    const start = raw.start;
    const clipDuration = raw.duration;
    const track = raw.track ?? 0;

    if (!isFiniteNumber(start)) {
      checks.push(
        makeCheck('CLIP_TIME_INVALID', 'warning', `클립 ${id}의 시작 시각이 유효하지 않습니다.`, {
          index: i,
          id,
          start,
        }),
      );
      continue;
    }
    if (!isFiniteNumber(clipDuration) || clipDuration <= 0) {
      checks.push(
        makeCheck('CLIP_DURATION_INVALID', 'warning', `클립 ${id}의 길이는 0보다 커야 합니다.`, {
          index: i,
          id,
          duration: clipDuration,
        }),
      );
      continue;
    }
    if (!isFiniteNumber(track)) {
      checks.push(
        makeCheck('CLIP_TRACK_INVALID', 'warning', `클립 ${id}의 트랙이 유효하지 않습니다.`, {
          index: i,
          id,
          track,
        }),
      );
      continue;
    }

    if (seenIds.has(String(id))) {
      checks.push(
        makeCheck('CLIP_ID_DUPLICATE', 'warning', `클립 id ${id}가 중복되었습니다.`, {
          index: i,
          id,
        }),
      );
    }
    seenIds.add(String(id));

    const clipEnd = start + clipDuration;
    if (start < -EPS || clipEnd > duration + EPS) {
      checks.push(
        makeCheck('CLIP_OUT_OF_SEQUENCE', 'warning', `클립 ${id}가 시퀀스 범위를 벗어납니다.`, {
          id,
          start,
          end: clipEnd,
          duration,
        }),
      );
    }

    validClips.push({ id, start, duration: clipDuration, track });
  }

  // --- 클립 선별 및 축약 표시 판정 ---
  const selection = selectRenderClips(validClips, render.start, render.end, effectiveZoom, policy);
  const collapsedIds = selection.selected.filter((clip) => clip.collapsed).map((clip) => clip.id);

  checks.push(
    makeCheck('CLIP_SELECTION_OK', 'pass', '오버스캔을 포함한 렌더 구간과 겹치는 클립을 선별했습니다.', {
      selectedCount: selection.selected.length,
      skippedCount: selection.skipped.length,
      renderStart: render.start,
      renderEnd: render.end,
    }),
  );

  if (collapsedIds.length > 0) {
    checks.push(
      makeCheck('CLIPS_COLLAPSED', 'warning', '최소 표시 너비 미만이라 축약 표시되는 클립이 있습니다.', {
        minClipWidthPx,
        clipIds: collapsedIds,
      }),
    );
  } else {
    checks.push(
      makeCheck('CLIPS_DISPLAY_OK', 'pass', '모든 렌더 대상 클립이 최소 표시 너비 이상입니다.', {
        minClipWidthPx,
      }),
    );
  }

  // --- 플레이헤드 기준 앵커 줌 ---
  let anchor = null;
  if (playheadIn) {
    const playheadTimeRaw = playheadIn.time;
    const targetZoomRaw = playheadIn.targetZoom ?? playheadIn.zoom;

    if (!isFiniteNumber(playheadTimeRaw)) {
      checks.push(
        makeCheck('PLAYHEAD_TIME_INVALID', 'error', '플레이헤드 시각은 유한한 숫자여야 합니다.', {
          time: playheadTimeRaw,
        }),
      );
    } else if (!isFiniteNumber(targetZoomRaw) || targetZoomRaw <= 0) {
      checks.push(
        makeCheck('PLAYHEAD_ZOOM_INVALID', 'error', '플레이헤드 목표 줌은 0보다 큰 유한한 숫자여야 합니다.', {
          targetZoom: targetZoomRaw,
        }),
      );
    } else {
      let playheadSec = playheadTimeRaw;
      if (playheadTimeRaw < -EPS || playheadTimeRaw > duration + EPS) {
        checks.push(
          makeCheck('PLAYHEAD_OUT_OF_RANGE', 'warning', '플레이헤드 시각이 시퀀스 범위를 벗어나 보정했습니다.', {
            playheadTime: playheadTimeRaw,
            duration,
          }),
        );
        playheadSec = clamp(playheadTimeRaw, 0, duration);
      }

      const targetZoomResult = clampZoom(targetZoomRaw, minZoom, maxZoom);
      if (targetZoomResult.clampKind !== 'none') {
        checks.push(
          makeCheck('PLAYHEAD_ZOOM_CLAMPED', 'warning', '플레이헤드 목표 줌이 정책 범위를 벗어나 보정했습니다.', {
            requestedZoom: targetZoomRaw,
            effectiveZoom: targetZoomResult.effectiveZoom,
            clampKind: targetZoomResult.clampKind,
          }),
        );
      }

      const anchorCalc = computeZoomAnchor({
        playheadSec,
        oldZoom: effectiveZoom,
        newZoom: targetZoomResult.effectiveZoom,
        oldScrollOffset: effectiveScrollOffset,
        width,
        duration,
      });

      anchor = {
        playheadSec,
        requestedTargetZoom: targetZoomRaw,
        effectiveTargetZoom: targetZoomResult.effectiveZoom,
        targetZoomClamp: targetZoomResult.clampKind,
        oldZoom: effectiveZoom,
        oldScrollOffset: effectiveScrollOffset,
        newZoom: anchorCalc.newZoom,
        anchorScreenX: anchorCalc.anchorScreenX,
        desiredOffset: anchorCalc.desiredOffset,
        effectiveOffset: anchorCalc.effectiveOffset,
        maxOffset: anchorCalc.maxOffset,
        offsetClampKind: anchorCalc.clampKind,
        newScreenX: anchorCalc.newScreenX,
        driftPx: anchorCalc.driftPx,
        driftSec: anchorCalc.driftSec,
        preserved: anchorCalc.preserved,
      };

      if (anchorCalc.preserved) {
        checks.push(
          makeCheck('ANCHOR_ZOOM_OK', 'pass', '플레이헤드 기준 줌 변경 시 앵커 시간이 유지됩니다.', {
            playheadSec,
            anchorScreenX: anchorCalc.anchorScreenX,
            newScreenX: anchorCalc.newScreenX,
            driftPx: anchorCalc.driftPx,
          }),
        );
      } else {
        checks.push(
          makeCheck('ANCHOR_ZOOM_CLAMPED', 'warning', '스크롤 범위 제한으로 인해 플레이헤드 앵커 시간이 일부 어긋났습니다.', {
            playheadSec,
            offsetClampKind: anchorCalc.clampKind,
            anchorScreenX: anchorCalc.anchorScreenX,
            newScreenX: anchorCalc.newScreenX,
            driftPx: anchorCalc.driftPx,
            driftSec: anchorCalc.driftSec,
          }),
        );
      }
    }
  }

  // --- 요약 ---
  const counts = { pass: 0, warning: 0, error: 0 };
  for (const item of checks) {
    counts[item.severity] += 1;
  }
  const status = counts.error > 0 ? 'error' : counts.warning > 0 ? 'warning' : 'pass';

  return {
    schemaVersion: 1,
    input: {
      sequence: { duration, fps },
      viewport: { width, zoom: requestedZoom, scrollOffset: requestedScrollOffset },
      policy,
      playhead: playheadIn ? { ...playheadIn } : null,
      clipCount: rawClips.length,
    },
    viewport: {
      width,
      requestedZoom,
      effectiveZoom,
      zoomClamp: zoomResult.clampKind,
      requestedScrollOffset,
      effectiveScrollOffset,
      maxScrollOffset: scrollResult.maxOffset,
      scrollClamp: scrollResult.clampKind,
      visibleStart: visible.start,
      visibleEnd: visible.end,
      overscanPx,
      overscanSec: render.overscanSec,
      renderStart: render.start,
      renderEnd: render.end,
      renderClampedStart: render.clampedStart,
      renderClampedEnd: render.clampedEnd,
    },
    frames: {
      fps,
      totalFrames: visibleFrames.totalFrames,
      visible: visibleFrames,
      render: renderFrames,
    },
    anchor,
    clips: {
      selected: selection.selected,
      skipped: selection.skipped,
      collapsedIds,
    },
    summary: {
      status,
      counts,
      checks,
    },
  };
}
