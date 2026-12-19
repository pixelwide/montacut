// 몬타컷 타임라인 줌·가로 스크롤·시간 눈금자 순수 모듈 (DOM 의존 없음)
// 모든 상태 변경은 컨트롤러 메서드 또는 execute(command)를 통하며, 항상 최신 스냅샷 복사본을 반환한다.

export const DEFAULT_FPS = 30;
export const DEFAULT_VIEWPORT_WIDTH = 800;
export const DEFAULT_PX_PER_SEC = 100;
export const MIN_PX_PER_SEC = 1;
export const MAX_PX_PER_SEC = 4000;
export const ZOOM_STEP_FACTOR = 1.25;
export const DEFAULT_MIN_TICK_SPACING_PX = 80;
export const MAX_TICKS = 500;

const EPS = 1e-9;

function isFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function isPositiveFinite(v) {
  return isFiniteNumber(v) && v > 0;
}

function round6(n) {
  return Math.round(n * 1e6) / 1e6;
}

export function clamp(value, min, max) {
  if (!isFiniteNumber(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function clampZoom(pxPerSec, minPxPerSec = MIN_PX_PER_SEC, maxPxPerSec = MAX_PX_PER_SEC) {
  const min = isPositiveFinite(minPxPerSec) ? minPxPerSec : MIN_PX_PER_SEC;
  const maxRaw = isPositiveFinite(maxPxPerSec) ? maxPxPerSec : MAX_PX_PER_SEC;
  const max = maxRaw >= min ? maxRaw : min;
  if (!isPositiveFinite(pxPerSec)) return min;
  return clamp(pxPerSec, min, max);
}

export function clampScrollLeft(scrollLeft, contentWidth, viewportWidth) {
  const cw = isFiniteNumber(contentWidth) && contentWidth > 0 ? contentWidth : 0;
  const vw = isFiniteNumber(viewportWidth) && viewportWidth > 0 ? viewportWidth : 0;
  const maxScrollLeft = Math.max(0, cw - vw);
  if (!isFiniteNumber(scrollLeft)) return 0;
  return clamp(scrollLeft, 0, maxScrollLeft);
}

export function computeMaxScrollLeft(duration, pxPerSec, viewportWidth) {
  const d = isFiniteNumber(duration) && duration > 0 ? duration : 0;
  const z = isPositiveFinite(pxPerSec) ? pxPerSec : 0;
  const vw = isFiniteNumber(viewportWidth) && viewportWidth > 0 ? viewportWidth : 0;
  return Math.max(0, d * z - vw);
}

/**
 * 현재 뷰포트에서 보이는 시간 구간(초)을 계산한다.
 */
export function computeVisibleRange({ scrollLeft, viewportWidth, pxPerSec, duration }) {
  const z = isPositiveFinite(pxPerSec) ? pxPerSec : DEFAULT_PX_PER_SEC;
  const d = isFiniteNumber(duration) && duration > 0 ? duration : 0;
  const vw = isFiniteNumber(viewportWidth) && viewportWidth > 0 ? viewportWidth : 0;
  const maxScrollLeft = computeMaxScrollLeft(d, z, vw);
  const sl = isFiniteNumber(scrollLeft) ? clamp(scrollLeft, 0, maxScrollLeft) : 0;
  const start = clamp(sl / z, 0, d);
  const end = clamp((sl + vw) / z, start, d);
  return {
    start,
    end,
    duration: end - start,
    maxScrollLeft,
    scrollLeft: sl,
  };
}

/**
 * 앵커(뷰포트 내 픽셀 x) 아래의 시간을 고정한 채 줌을 변경한다.
 * 앵커 x는 0..viewportWidth로 클램프된다.
 */
export function zoomAtAnchor(
  { pxPerSec, scrollLeft, viewportWidth, duration, anchorX },
  factor,
  minPxPerSec = MIN_PX_PER_SEC,
  maxPxPerSec = MAX_PX_PER_SEC,
) {
  const oldZoom = isPositiveFinite(pxPerSec) ? pxPerSec : DEFAULT_PX_PER_SEC;
  const vw = isFiniteNumber(viewportWidth) && viewportWidth > 0 ? viewportWidth : 0;
  const d = isFiniteNumber(duration) && duration > 0 ? duration : 0;
  const maxOld = computeMaxScrollLeft(d, oldZoom, vw);
  const oldScroll = isFiniteNumber(scrollLeft) ? clamp(scrollLeft, 0, maxOld) : 0;
  const ax = isFiniteNumber(anchorX) ? clamp(anchorX, 0, vw) : 0;

  const safeFactor = isPositiveFinite(factor) ? factor : 1;
  const newZoom = clampZoom(oldZoom * safeFactor, minPxPerSec, maxPxPerSec);
  const anchorTime = (oldScroll + ax) / oldZoom;
  const rawScroll = anchorTime * newZoom - ax;
  const maxNew = computeMaxScrollLeft(d, newZoom, vw);
  const newScroll = clamp(rawScroll, 0, maxNew);

  return {
    pxPerSec: newZoom,
    scrollLeft: newScroll,
    maxScrollLeft: maxNew,
    anchorTime,
  };
}

/**
 * 전체 타임라인을 뷰포트에 맞추는 줌/스크롤 계산.
 */
export function computeFitAll(
  { duration, viewportWidth, minPxPerSec = MIN_PX_PER_SEC, maxPxPerSec = MAX_PX_PER_SEC },
  fallbackPxPerSec = DEFAULT_PX_PER_SEC,
) {
  const d = isFiniteNumber(duration) && duration > 0 ? duration : 0;
  const vw = isFiniteNumber(viewportWidth) && viewportWidth > 0 ? viewportWidth : 0;
  if (d <= 0 || vw <= 0) {
    return {
      pxPerSec: clampZoom(fallbackPxPerSec, minPxPerSec, maxPxPerSec),
      scrollLeft: 0,
      applied: false,
    };
  }
  const pxPerSec = clampZoom(vw / d, minPxPerSec, maxPxPerSec);
  return {
    pxPerSec,
    scrollLeft: 0,
    applied: true,
  };
}

/**
 * 선택 구간(start..end 초)을 뷰포트에 맞추는 줌/스크롤 계산.
 * 유효하지 않은 구간이면 applied=false.
 */
export function computeFitRange(
  { start, end, viewportWidth, minPxPerSec = MIN_PX_PER_SEC, maxPxPerSec = MAX_PX_PER_SEC },
  fallbackPxPerSec = DEFAULT_PX_PER_SEC,
) {
  const vw = isFiniteNumber(viewportWidth) && viewportWidth > 0 ? viewportWidth : 0;
  if (!isFiniteNumber(start) || !isFiniteNumber(end) || start < 0 || end <= start || vw <= 0) {
    return {
      pxPerSec: clampZoom(fallbackPxPerSec, minPxPerSec, maxPxPerSec),
      scrollLeft: 0,
      applied: false,
    };
  }
  const pxPerSec = clampZoom(vw / (end - start), minPxPerSec, maxPxPerSec);
  return {
    pxPerSec,
    scrollLeft: start * pxPerSec,
    applied: true,
  };
}

/**
 * 줌별 1/2/5 계열 눈금 간격(초)을 선택한다.
 * 최소 간격(minSpacingPx) 이상의 픽셀 간격을 만족하는 가장 작은 간격을 고른다.
 */
export function chooseTickInterval(pxPerSec, fps = DEFAULT_FPS, minSpacingPx = DEFAULT_MIN_TICK_SPACING_PX) {
  const z = isPositiveFinite(pxPerSec) ? pxPerSec : DEFAULT_PX_PER_SEC;
  const f = isPositiveFinite(fps) ? fps : DEFAULT_FPS;
  const spacing = isPositiveFinite(minSpacingPx) ? minSpacingPx : DEFAULT_MIN_TICK_SPACING_PX;

  const candidates = new Set();
  for (const frames of [1, 2, 5, 10]) {
    candidates.add(round6(frames / f));
  }
  for (let exp = -1; exp <= 4; exp += 1) {
    const base = 10 ** exp;
    for (const m of [1, 2, 5]) {
      candidates.add(round6(base * m));
    }
  }
  const sorted = [...candidates].filter((v) => v > 0).sort((a, b) => a - b);

  for (const interval of sorted) {
    if (interval * z >= spacing - EPS) {
      return {
        interval,
        pxSpacing: interval * z,
      };
    }
  }
  const last = sorted[sorted.length - 1];
  return { interval: last, pxSpacing: last * z };
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * 초 단위 시간을 시:분:초.프레임 라벨로 변환한다 (논드롭프레임).
 * 잘못된 입력은 00:00:00.00으로 방어한다.
 */
export function formatRulerLabel(time, fps = DEFAULT_FPS) {
  const f = isPositiveFinite(fps) ? fps : DEFAULT_FPS;
  const fpsInt = Math.max(1, Math.round(f));
  const t = isFiniteNumber(time) && time > 0 ? time : 0;
  const totalFrames = Math.round(t * f);
  const frame = totalFrames % fpsInt;
  const totalSeconds = Math.floor(totalFrames / fpsInt);
  const ss = totalSeconds % 60;
  const mm = Math.floor(totalSeconds / 60) % 60;
  const hh = Math.floor(totalSeconds / 3600);
  return `${pad2(hh)}:${pad2(mm)}:${pad2(ss)}.${pad2(frame)}`;
}

/**
 * 현재 뷰포트에 보이는 눈금 목록을 생성한다.
 */
export function generateRulerTicks({
  duration,
  pxPerSec,
  scrollLeft = 0,
  viewportWidth,
  fps = DEFAULT_FPS,
  minTickSpacingPx = DEFAULT_MIN_TICK_SPACING_PX,
  paddingPx = 0,
  maxTicks = MAX_TICKS,
} = {}) {
  const d = isFiniteNumber(duration) && duration > 0 ? duration : 0;
  const z = isPositiveFinite(pxPerSec) ? pxPerSec : DEFAULT_PX_PER_SEC;
  const f = isPositiveFinite(fps) ? fps : DEFAULT_FPS;
  const vw = isFiniteNumber(viewportWidth) && viewportWidth > 0 ? viewportWidth : 0;
  const pad = isFiniteNumber(paddingPx) && paddingPx > 0 ? paddingPx : 0;
  const limit = isFiniteNumber(maxTicks) && maxTicks > 0 ? Math.floor(maxTicks) : MAX_TICKS;
  if (d <= 0 || vw <= 0) return [];

  const maxScroll = computeMaxScrollLeft(d, z, vw);
  const sl = isFiniteNumber(scrollLeft) ? clamp(scrollLeft, 0, maxScroll) : 0;
  const { interval } = chooseTickInterval(z, f, minTickSpacingPx);

  const startTime = Math.max(0, (sl - pad) / z);
  const endTime = Math.min(d, (sl + vw + pad) / z);
  const startIndex = Math.max(0, Math.floor(startTime / interval + EPS));
  const endIndex = Math.floor(endTime / interval + EPS);

  const ticks = [];
  for (let i = startIndex; i <= endIndex && ticks.length < limit; i += 1) {
    const time = round6(i * interval);
    if (time > d + EPS) break;
    const frame = Math.round(time * f);
    ticks.push({
      index: i,
      time,
      frame,
      x: time * z - sl,
      label: formatRulerLabel(time, f),
    });
  }
  return ticks;
}

/**
 * 휠 입력을 줌 배율로 정규화한다. deltaY<0 확대, deltaY>0 축소.
 * 잘못된 입력은 factor=1(무변화).
 */
export function normalizeWheelZoom(input = {}, options = {}) {
  const src = typeof input === 'number' ? { deltaY: input } : input && typeof input === 'object' ? input : {};
  const deltaY = src.deltaY;
  const mode = src.deltaMode === 1 || src.deltaMode === 2 ? src.deltaMode : 0;
  const pageSize = isPositiveFinite(options.pageSize) ? options.pageSize : DEFAULT_VIEWPORT_WIDTH;
  const lineSize = isPositiveFinite(options.lineSize) ? options.lineSize : 16;
  const unit = mode === 1 ? lineSize : mode === 2 ? pageSize : 1;

  let factor = 1;
  if (isFiniteNumber(deltaY) && deltaY !== 0) {
    const ctrlPinch = src.ctrlKey === true;
    const sensitivity =
      isPositiveFinite(options.sensitivity) ? options.sensitivity : ctrlPinch ? 0.01 : 0.002;
    const px = deltaY * unit;
    const raw = Math.exp(-px * sensitivity);
    factor = clamp(raw, 0.25, 4);
  }

  const anchorRaw = src.anchorX ?? src.cursorX ?? src.clientX ?? src.x;
  const anchorX = isFiniteNumber(anchorRaw) ? anchorRaw : null;
  return { type: 'zoom', source: 'wheel', factor, anchorX };
}

/**
 * 핀치 입력을 줌 배율로 정규화한다.
 * {scale, previousScale} 비율, {deltaScale}, 또는 숫자 배율을 받는다.
 */
export function normalizePinchZoom(input = {}) {
  let factor = 1;
  let anchorRaw = null;
  if (isFiniteNumber(input)) {
    if (isPositiveFinite(input)) factor = clamp(input, 0.125, 8);
  } else if (input && typeof input === 'object') {
    const { scale, previousScale, deltaScale } = input;
    if (isPositiveFinite(scale) && isPositiveFinite(previousScale)) {
      factor = clamp(scale / previousScale, 0.125, 8);
    } else if (isPositiveFinite(deltaScale)) {
      factor = clamp(deltaScale, 0.125, 8);
    } else if (isPositiveFinite(scale)) {
      factor = clamp(scale, 0.125, 8);
    }
    anchorRaw = input.anchorX ?? input.cursorX ?? input.clientX ?? input.x;
  }
  const anchorX = isFiniteNumber(anchorRaw) ? anchorRaw : null;
  return { type: 'zoom', source: 'pinch', factor, anchorX };
}

/**
 * 키보드 입력을 줌 동작으로 정규화한다.
 * 확대: =, +, Add, NumpadAdd / 축소: -, _, Subtract, NumpadSubtract / 리셋: 0, Numpad0
 */
export function normalizeKeyboardZoom(input) {
  let key;
  let code;
  if (typeof input === 'string') {
    key = input;
  } else if (input && typeof input === 'object') {
    key = typeof input.key === 'string' ? input.key : undefined;
    code = typeof input.code === 'string' ? input.code : undefined;
  }
  const token = key || code;
  if (typeof token !== 'string' || token.length === 0) return null;

  if (token === '=' || token === '+' || token === 'Add' || token === 'NumpadAdd' || code === 'NumpadAdd') {
    return { type: 'zoom', source: 'keyboard', action: 'in', factor: ZOOM_STEP_FACTOR, anchorX: null };
  }
  if (
    token === '-' ||
    token === '_' ||
    token === 'Subtract' ||
    token === 'NumpadSubtract' ||
    code === 'NumpadSubtract'
  ) {
    return { type: 'zoom', source: 'keyboard', action: 'out', factor: 1 / ZOOM_STEP_FACTOR, anchorX: null };
  }
  if (token === '0' || token === 'Numpad0' || code === 'Numpad0') {
    return { type: 'zoom', source: 'keyboard', action: 'reset', factor: null, anchorX: null };
  }
  return null;
}

/**
 * 휠/핀치/키보드 등 이종 줌 입력을 단일 형태로 정규화한다.
 * 판별 불가/잘못된 입력은 null.
 */
export function normalizeZoomInput(input) {
  if (input == null) return null;
  if (typeof input === 'string' || typeof input === 'number') {
    if (typeof input === 'string') return normalizeKeyboardZoom(input);
    const wheel = normalizeWheelZoom({ deltaY: input });
    return wheel.factor === 1 ? null : wheel;
  }
  if (typeof input !== 'object') return null;

  const type = typeof input.type === 'string' ? input.type.toLowerCase() : '';
  if (type === 'wheel') return normalizeWheelZoom(input);
  if (type === 'pinch' || type === 'gesture') return normalizePinchZoom(input);
  if (type === 'keyboard' || type === 'key') {
    const k = normalizeKeyboardZoom(input);
    if (!k) return null;
    return k;
  }
  if ('deltaY' in input) return normalizeWheelZoom(input);
  if ('scale' in input || 'previousScale' in input || 'deltaScale' in input) return normalizePinchZoom(input);
  if ('key' in input || 'code' in input) return normalizeKeyboardZoom(input);
  return null;
}

function normalizeRange(range) {
  if (!range || typeof range !== 'object') return null;
  const { start, end } = range;
  if (!isFiniteNumber(start) || !isFiniteNumber(end)) return null;
  if (start < 0 || end <= start) return null;
  return { start, end };
}

/**
 * 타임라인 줌·스크롤 컨트롤러 생성.
 */
export function createTimelineZoomScroll(options = {}) {
  const minPxPerSec = isPositiveFinite(options.minPxPerSec) ? options.minPxPerSec : MIN_PX_PER_SEC;
  const maxRaw = isPositiveFinite(options.maxPxPerSec) ? options.maxPxPerSec : MAX_PX_PER_SEC;
  const maxPxPerSec = maxRaw >= minPxPerSec ? maxRaw : minPxPerSec;

  const state = {
    duration: isFiniteNumber(options.duration) && options.duration > 0 ? options.duration : 0,
    fps: isPositiveFinite(options.fps) ? options.fps : DEFAULT_FPS,
    viewportWidth:
      isFiniteNumber(options.viewportWidth) && options.viewportWidth > 0
        ? options.viewportWidth
        : DEFAULT_VIEWPORT_WIDTH,
    pxPerSec: clampZoom(
      isPositiveFinite(options.pxPerSec) ? options.pxPerSec : DEFAULT_PX_PER_SEC,
      minPxPerSec,
      maxPxPerSec,
    ),
    scrollLeft: 0,
    playhead: 0,
    selection: null,
    minTickSpacingPx: isPositiveFinite(options.minTickSpacingPx)
      ? options.minTickSpacingPx
      : DEFAULT_MIN_TICK_SPACING_PX,
  };

  const maxScroll = () => computeMaxScrollLeft(state.duration, state.pxPerSec, state.viewportWidth);
  const clampStateScroll = () => {
    state.scrollLeft = clampScrollLeft(state.scrollLeft, state.duration * state.pxPerSec, state.viewportWidth);
  };
  const clampPlayhead = () => {
    state.playhead = clamp(state.playhead, 0, state.duration);
  };

  state.scrollLeft = clampScrollLeft(
    isFiniteNumber(options.scrollLeft) ? options.scrollLeft : 0,
    state.duration * state.pxPerSec,
    state.viewportWidth,
  );
  state.playhead = clamp(isFiniteNumber(options.playhead) ? options.playhead : 0, 0, state.duration);
  const initialSelection = normalizeRange(options.selection);
  if (initialSelection) {
    state.selection = {
      start: clamp(initialSelection.start, 0, state.duration),
      end: clamp(initialSelection.end, 0, state.duration),
    };
  }

  function snapshot() {
    const visible = computeVisibleRange({
      scrollLeft: state.scrollLeft,
      viewportWidth: state.viewportWidth,
      pxPerSec: state.pxPerSec,
      duration: state.duration,
    });
    return {
      duration: state.duration,
      fps: state.fps,
      viewportWidth: state.viewportWidth,
      pxPerSec: state.pxPerSec,
      minPxPerSec,
      maxPxPerSec,
      scrollLeft: visible.scrollLeft,
      maxScrollLeft: visible.maxScrollLeft,
      contentWidth: state.duration * state.pxPerSec,
      visibleStart: visible.start,
      visibleEnd: visible.end,
      visibleDuration: visible.duration,
      playhead: state.playhead,
      selection: state.selection ? { ...state.selection } : null,
      minTickSpacingPx: state.minTickSpacingPx,
    };
  }

  function applyZoom(newPxPerSec, anchorX) {
    const result = zoomAtAnchor(
      {
        pxPerSec: state.pxPerSec,
        scrollLeft: state.scrollLeft,
        viewportWidth: state.viewportWidth,
        duration: state.duration,
        anchorX,
      },
      newPxPerSec / state.pxPerSec,
      minPxPerSec,
      maxPxPerSec,
    );
    state.pxPerSec = result.pxPerSec;
    state.scrollLeft = result.scrollLeft;
    return snapshot();
  }

  function zoomByFactor(factor, anchorX) {
    if (!isPositiveFinite(factor)) return snapshot();
    const ax = isFiniteNumber(anchorX)
      ? clamp(anchorX, 0, state.viewportWidth)
      : state.playhead * state.pxPerSec - state.scrollLeft;
    const result = zoomAtAnchor(
      {
        pxPerSec: state.pxPerSec,
        scrollLeft: state.scrollLeft,
        viewportWidth: state.viewportWidth,
        duration: state.duration,
        anchorX: ax,
      },
      factor,
      minPxPerSec,
      maxPxPerSec,
    );
    state.pxPerSec = result.pxPerSec;
    state.scrollLeft = result.scrollLeft;
    return snapshot();
  }

  const api = {
    snapshot,

    setViewportWidth(width) {
      if (!isPositiveFinite(width)) return snapshot();
      state.viewportWidth = width;
      clampStateScroll();
      return snapshot();
    },

    setDuration(duration) {
      if (!isFiniteNumber(duration) || duration < 0) return snapshot();
      state.duration = duration;
      clampPlayhead();
      if (state.selection) {
        const start = clamp(state.selection.start, 0, duration);
        const end = clamp(state.selection.end, 0, duration);
        state.selection = end > start ? { start, end } : null;
      }
      clampStateScroll();
      return snapshot();
    },

    setFps(fps) {
      if (!isPositiveFinite(fps)) return snapshot();
      state.fps = fps;
      return snapshot();
    },

    setPlayhead(time) {
      if (!isFiniteNumber(time)) return snapshot();
      state.playhead = clamp(time, 0, state.duration);
      return snapshot();
    },

    setSelection(range) {
      const r = normalizeRange(range);
      if (!r) {
        if (range === null) state.selection = null;
        return snapshot();
      }
      const start = clamp(r.start, 0, state.duration);
      const end = clamp(r.end, 0, state.duration);
      state.selection = end > start ? { start, end } : null;
      return snapshot();
    },

    clearSelection() {
      state.selection = null;
      return snapshot();
    },

    setZoom(pxPerSec) {
      if (!isPositiveFinite(pxPerSec)) return snapshot();
      return applyZoom(pxPerSec, state.playhead * state.pxPerSec - state.scrollLeft);
    },

    zoomIn() {
      return zoomByFactor(ZOOM_STEP_FACTOR);
    },

    zoomOut() {
      return zoomByFactor(1 / ZOOM_STEP_FACTOR);
    },

    zoomBy(factor, anchorX) {
      return zoomByFactor(factor, anchorX);
    },

    zoomAt(anchorX, factor) {
      if (!isFiniteNumber(anchorX)) return snapshot();
      return zoomByFactor(factor, anchorX);
    },

    zoomAtPlayhead(factor) {
      const ax = clamp(state.playhead * state.pxPerSec - state.scrollLeft, 0, state.viewportWidth);
      return zoomByFactor(factor, ax);
    },

    setScrollLeft(x) {
      if (!isFiniteNumber(x)) return snapshot();
      state.scrollLeft = clamp(x, 0, maxScroll());
      return snapshot();
    },

    scrollBy(dx) {
      if (!isFiniteNumber(dx)) return snapshot();
      state.scrollLeft = clamp(state.scrollLeft + dx, 0, maxScroll());
      return snapshot();
    },

    scrollToTime(time, anchorX = 0) {
      if (!isFiniteNumber(time)) return snapshot();
      const ax = isFiniteNumber(anchorX) ? clamp(anchorX, 0, state.viewportWidth) : 0;
      state.scrollLeft = clamp(time * state.pxPerSec - ax, 0, maxScroll());
      return snapshot();
    },

    fitAll() {
      const fit = computeFitAll(
        {
          duration: state.duration,
          viewportWidth: state.viewportWidth,
          minPxPerSec,
          maxPxPerSec,
        },
        state.pxPerSec,
      );
      state.pxPerSec = fit.pxPerSec;
      state.scrollLeft = fit.scrollLeft;
      clampStateScroll();
      return snapshot();
    },

    fitRange(start, end) {
      const fit = computeFitRange(
        {
          start,
          end,
          viewportWidth: state.viewportWidth,
          minPxPerSec,
          maxPxPerSec,
        },
        state.pxPerSec,
      );
      if (!fit.applied) return snapshot();
      state.pxPerSec = fit.pxPerSec;
      state.scrollLeft = fit.scrollLeft;
      clampStateScroll();
      return snapshot();
    },

    fitSelection(range) {
      const r = normalizeRange(range) || state.selection;
      if (!r) return snapshot();
      return api.fitRange(r.start, r.end);
    },

    visibleRange() {
      const visible = computeVisibleRange({
        scrollLeft: state.scrollLeft,
        viewportWidth: state.viewportWidth,
        pxPerSec: state.pxPerSec,
        duration: state.duration,
      });
      return { start: visible.start, end: visible.end, duration: visible.duration };
    },

    getRulerTicks(options = {}) {
      return generateRulerTicks({
        duration: state.duration,
        pxPerSec: state.pxPerSec,
        scrollLeft: state.scrollLeft,
        viewportWidth: state.viewportWidth,
        fps: isPositiveFinite(options.fps) ? options.fps : state.fps,
        minTickSpacingPx: isPositiveFinite(options.minTickSpacingPx)
          ? options.minTickSpacingPx
          : state.minTickSpacingPx,
        paddingPx: options.paddingPx,
        maxTicks: options.maxTicks,
      });
    },

    handleInput(input) {
      const normalized = normalizeZoomInput(input);
      if (!normalized) return snapshot();
      if (normalized.source === 'keyboard') {
        if (normalized.action === 'reset') return api.fitAll();
        if (normalized.action === 'in') return api.zoomAtPlayhead(normalized.factor);
        if (normalized.action === 'out') return api.zoomAtPlayhead(normalized.factor);
        return snapshot();
      }
      if (!isPositiveFinite(normalized.factor) || normalized.factor === 1) return snapshot();
      const anchorX = isFiniteNumber(normalized.anchorX)
        ? normalized.anchorX
        : state.playhead * state.pxPerSec - state.scrollLeft;
      return api.zoomBy(normalized.factor, anchorX);
    },

    execute(command) {
      if (!command || typeof command !== 'object') return snapshot();
      const type = typeof command.type === 'string' ? command.type : '';
      switch (type) {
        case 'setZoom':
          return api.setZoom(command.pxPerSec ?? command.value);
        case 'zoomIn':
          return api.zoomIn();
        case 'zoomOut':
          return api.zoomOut();
        case 'zoomBy':
          return api.zoomBy(command.factor, command.anchorX);
        case 'zoomAt':
          return api.zoomAt(command.anchorX, command.factor);
        case 'zoomAtPlayhead':
          return api.zoomAtPlayhead(command.factor);
        case 'setScrollLeft':
          return api.setScrollLeft(command.scrollLeft ?? command.x ?? command.value);
        case 'scrollBy':
          return api.scrollBy(command.dx ?? command.delta ?? command.value);
        case 'scrollToTime':
          return api.scrollToTime(command.time, command.anchorX ?? 0);
        case 'fitAll':
          return api.fitAll();
        case 'fitRange':
          return api.fitRange(command.start, command.end);
        case 'fitSelection':
          return api.fitSelection(command.selection ?? command.range);
        case 'setViewportWidth':
          return api.setViewportWidth(command.viewportWidth ?? command.width);
        case 'setDuration':
          return api.setDuration(command.duration);
        case 'setPlayhead':
          return api.setPlayhead(command.time ?? command.playhead);
        case 'setSelection':
          return api.setSelection(
            command.selection ?? command.range ?? { start: command.start, end: command.end },
          );
        case 'clearSelection':
          return api.clearSelection();
        case 'handleInput':
        case 'input':
          return api.handleInput(command.input ?? command);
        case 'wheel':
          return api.handleInput({ type: 'wheel', ...command });
        case 'pinch':
          return api.handleInput({ type: 'pinch', ...command });
        case 'keyboard':
          return api.handleInput({ type: 'keyboard', ...command });
        case 'ruler':
        case 'getRulerTicks':
          return { ...snapshot(), ticks: api.getRulerTicks(command) };
        case 'visibleRange':
          return { ...snapshot(), visible: api.visibleRange() };
        case 'snapshot':
        case 'getState':
        default:
          return snapshot();
      }
    },
  };

  return api;
}

export function executeCommand(controller, command) {
  if (!controller || typeof controller.execute !== 'function') {
    throw new TypeError('controller must provide execute(command)');
  }
  return controller.execute(command);
}

export const timelineZoomScroll = {
  createTimelineZoomScroll,
  executeCommand,
  clamp,
  clampZoom,
  clampScrollLeft,
  computeMaxScrollLeft,
  computeVisibleRange,
  zoomAtAnchor,
  computeFitAll,
  computeFitRange,
  chooseTickInterval,
  formatRulerLabel,
  generateRulerTicks,
  normalizeWheelZoom,
  normalizePinchZoom,
  normalizeKeyboardZoom,
  normalizeZoomInput,
  DEFAULT_FPS,
  DEFAULT_VIEWPORT_WIDTH,
  DEFAULT_PX_PER_SEC,
  MIN_PX_PER_SEC,
  MAX_PX_PER_SEC,
  ZOOM_STEP_FACTOR,
  DEFAULT_MIN_TICK_SPACING_PX,
};
