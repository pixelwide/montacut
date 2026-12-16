// 몬타컷 타임라인 룰러 눈금·타임코드 라벨 밀도 검사기 (합성 데이터 전용 순수 함수 프로토타입)

const SUPPORTED_RATES = [
  { match: 23.976, fps: 24000 / 1001, nominalFps: 24, dropFrames: 0 },
  { match: 24, fps: 24, nominalFps: 24, dropFrames: 0 },
  { match: 25, fps: 25, nominalFps: 25, dropFrames: 0 },
  { match: 29.97, fps: 30000 / 1001, nominalFps: 30, dropFrames: 2 },
  { match: 30, fps: 30, nominalFps: 30, dropFrames: 0 },
  { match: 50, fps: 50, nominalFps: 50, dropFrames: 0 },
  { match: 59.94, fps: 60000 / 1001, nominalFps: 60, dropFrames: 4 },
  { match: 60, fps: 60, nominalFps: 60, dropFrames: 0 },
];

const EPS = 0.01;
const round3 = (n) => Math.round(n * 1000) / 1000;

function resolveRate(fps) {
  if (typeof fps !== 'number' || !Number.isFinite(fps) || fps <= 0) return null;
  return SUPPORTED_RATES.find((r) => Math.abs(fps - r.match) < EPS) ?? null;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatTimecodeUnchecked(frame, rate, dropFrame) {
  const { fps, nominalFps, dropFrames } = rate;
  let tcFrame = frame;

  if (dropFrame) {
    const framesPerMin = nominalFps * 60 - dropFrames;
    const framesPer10Min = nominalFps * 600 - dropFrames * 9;
    const d = Math.floor(tcFrame / framesPer10Min);
    const m = tcFrame % framesPer10Min;
    tcFrame +=
      dropFrames * 9 * d +
      (m > dropFrames ? dropFrames * Math.floor((m - dropFrames) / framesPerMin) : 0);
  }

  const ff = tcFrame % nominalFps;
  const totalSeconds = Math.floor(tcFrame / nominalFps);
  const ss = totalSeconds % 60;
  const mm = Math.floor(totalSeconds / 60) % 60;
  const hh = Math.floor(totalSeconds / 3600);
  const sep = dropFrame ? ';' : ':';
  void fps;
  return `${pad2(hh)}:${pad2(mm)}:${pad2(ss)}${sep}${pad2(ff)}`;
}

/**
 * 프레임 번호를 타임코드 문자열로 변환한다.
 * 드롭프레임은 29.97 / 59.94 에서만 지원한다.
 */
export function formatTimecode(frame, fps, dropFrame = false) {
  if (!Number.isInteger(frame) || frame < 0) {
    const err = new RangeError('frame must be a non-negative integer');
    err.code = 'INVALID_FRAME';
    throw err;
  }
  if (typeof dropFrame !== 'boolean') {
    const err = new TypeError('dropFrame must be a boolean');
    err.code = 'INVALID_DROPFRAME';
    throw err;
  }
  const rate = resolveRate(fps);
  if (!rate) {
    const err = new RangeError(`unsupported fps: ${fps}`);
    err.code = 'UNSUPPORTED_FPS';
    throw err;
  }
  if (dropFrame && rate.dropFrames === 0) {
    const err = new RangeError(`drop-frame is not supported at fps ${fps}`);
    err.code = 'DROPFRAME_UNSUPPORTED_FPS';
    throw err;
  }
  return formatTimecodeUnchecked(frame, rate, dropFrame);
}

/**
 * 임의의 타임코드 라벨 목록에서 구분자 표기(; vs :)와 형식을 검사한다.
 * 반환: 사유 코드가 붙은 항목 배열 (오류만).
 */
export function checkDropFrameNotation(labels, { dropFrame = false } = {}) {
  const items = [];
  const pattern = /^(\d{2}):(\d{2}):(\d{2})([:;])(\d{2})$/;
  const malformed = [];
  const wrongSep = [];

  for (const label of Array.isArray(labels) ? labels : []) {
    const text = String(label);
    const m = pattern.exec(text);
    if (!m) {
      malformed.push(text);
      continue;
    }
    const sep = m[4];
    if (dropFrame && sep !== ';') wrongSep.push(text);
    if (!dropFrame && sep !== ':') wrongSep.push(text);
  }

  if (malformed.length > 0) {
    items.push({
      code: 'INVALID_TIMECODE_LABEL',
      severity: 'error',
      message: '타임코드 라벨 형식이 HH:MM:SS:FF 또는 HH:MM:SS;FF 가 아닙니다.',
      details: { count: malformed.length, sample: malformed.slice(0, 3) },
    });
  }
  if (wrongSep.length > 0) {
    const code = dropFrame ? 'DROPFRAME_NOTATION_MISSING' : 'NON_DROPFRAME_NOTATION_INVALID';
    const message = dropFrame
      ? '드롭프레임 타임코드는 프레임 구분자로 세미콜론(;)을 사용해야 합니다.'
      : '비드롭프레임 타임코드는 프레임 구분자로 콜론(:)을 사용해야 합니다.';
    items.push({
      code,
      severity: 'error',
      message,
      details: { count: wrongSep.length, sample: wrongSep.slice(0, 3) },
    });
  }
  return items;
}

/**
 * 룰러 설정을 검사하고 눈금/라벨 리포트를 생성한다.
 * 입력 config 는 변경하지 않는다.
 */
export function buildRuler(config = {}) {
  const items = [];
  const add = (code, severity, message, details) =>
    items.push({ code, severity, message, details: details ?? {} });

  const {
    fps,
    dropFrame = false,
    pixelsPerSecond,
    viewportWidthPx,
    startFrame = 0,
    majorIntervalSeconds = 5,
    minorIntervalFrames = 15,
    minMajorSpacingPx = 40,
    minMinorSpacingPx = 4,
    minLabelGapPx = 4,
    labelWidthPx = 84,
    maxTicks = 2000,
  } = config;

  // 1) 입력 검증
  const rate = resolveRate(fps);
  if (!rate) {
    if (typeof fps !== 'number' || !Number.isFinite(fps) || fps <= 0) {
      add('INVALID_FPS', 'error', 'fps 는 0보다 큰 유한한 숫자여야 합니다.', { fps });
    } else {
      add('UNSUPPORTED_FPS', 'error', '지원하지 않는 프레임레이트입니다.', { fps });
    }
  }
  if (typeof pixelsPerSecond !== 'number' || !Number.isFinite(pixelsPerSecond) || pixelsPerSecond <= 0) {
    add('INVALID_ZOOM', 'error', 'pixelsPerSecond 는 0보다 큰 유한한 숫자여야 합니다.', { pixelsPerSecond });
  }
  if (typeof viewportWidthPx !== 'number' || !Number.isFinite(viewportWidthPx) || viewportWidthPx <= 0) {
    add('INVALID_VIEWPORT', 'error', 'viewportWidthPx 는 0보다 큰 유한한 숫자여야 합니다.', { viewportWidthPx });
  }
  if (!Number.isInteger(startFrame) || startFrame < 0) {
    add('INVALID_START_FRAME', 'error', 'startFrame 은 0 이상의 정수여야 합니다.', { startFrame });
  }
  if (typeof majorIntervalSeconds !== 'number' || !Number.isFinite(majorIntervalSeconds) || majorIntervalSeconds <= 0) {
    add('INVALID_MAJOR_INTERVAL', 'error', 'majorIntervalSeconds 는 0보다 커야 합니다.', { majorIntervalSeconds });
  }
  if (!Number.isInteger(minorIntervalFrames) || minorIntervalFrames <= 0) {
    add('INVALID_MINOR_INTERVAL', 'error', 'minorIntervalFrames 는 1 이상의 정수여야 합니다.', { minorIntervalFrames });
  }
  if (
    typeof minMajorSpacingPx !== 'number' || !Number.isFinite(minMajorSpacingPx) || minMajorSpacingPx < 0 ||
    typeof minMinorSpacingPx !== 'number' || !Number.isFinite(minMinorSpacingPx) || minMinorSpacingPx < 0 ||
    typeof minLabelGapPx !== 'number' || !Number.isFinite(minLabelGapPx) || minLabelGapPx < 0
  ) {
    add('INVALID_MIN_SPACING', 'error', '최소 간격 임계값은 0 이상의 유한한 숫자여야 합니다.', {
      minMajorSpacingPx, minMinorSpacingPx, minLabelGapPx,
    });
  }
  if (typeof labelWidthPx !== 'number' || !Number.isFinite(labelWidthPx) || labelWidthPx <= 0) {
    add('INVALID_LABEL_WIDTH', 'error', 'labelWidthPx 는 0보다 커야 합니다.', { labelWidthPx });
  }
  if (typeof dropFrame !== 'boolean') {
    add('INVALID_DROPFRAME', 'error', 'dropFrame 은 불리언이어야 합니다.', { dropFrame });
  }
  if (rate && dropFrame === true && rate.dropFrames === 0) {
    add('DROPFRAME_UNSUPPORTED_FPS', 'error', '드롭프레임은 29.97 또는 59.94 fps 에서만 지원합니다.', { fps });
  }
  if (typeof maxTicks !== 'number' || !Number.isInteger(maxTicks) || maxTicks <= 0) {
    add('INVALID_MAX_TICKS', 'error', 'maxTicks 는 1 이상의 정수여야 합니다.', { maxTicks });
  }

  if (items.some((it) => it.severity === 'error')) {
    return { ok: false, errors: items, warnings: [], items, spec: null, ticks: [], labels: [] };
  }

  // 2) 눈금 간격 계산
  const majorIntervalFrames = Math.max(1, Math.round(majorIntervalSeconds * rate.fps));
  const majorSpacingPx = (majorIntervalFrames / rate.fps) * pixelsPerSecond;
  const minorSpacingPx = (minorIntervalFrames / rate.fps) * pixelsPerSecond;

  if (minorIntervalFrames > majorIntervalFrames) {
    add('MINOR_LARGER_THAN_MAJOR', 'error', '보조눈금 간격이 주눈금 간격보다 큽니다.', {
      majorIntervalFrames, minorIntervalFrames,
    });
  } else if (majorIntervalFrames % minorIntervalFrames !== 0) {
    add('TICK_INTERVAL_MISMATCH', 'warning', '보조눈금 간격이 주눈금 간격을 나누지 못합니다.', {
      majorIntervalFrames, minorIntervalFrames,
    });
  }

  if (minorSpacingPx < minMinorSpacingPx) {
    add('MINOR_SPACING_BELOW_MIN', 'error', '보조눈금 픽셀 간격이 최소값보다 작습니다.', {
      minorSpacingPx: round3(minorSpacingPx), minMinorSpacingPx,
    });
  }
  if (majorSpacingPx < minMajorSpacingPx) {
    add('MAJOR_SPACING_BELOW_MIN', 'error', '주눈금 픽셀 간격이 최소값보다 작습니다.', {
      majorSpacingPx: round3(majorSpacingPx), minMajorSpacingPx,
    });
  }

  // 3) 눈금 생성
  const endFrame = Math.floor(startFrame + (viewportWidthPx / pixelsPerSecond) * rate.fps);
  const firstMinor = Math.ceil(startFrame / minorIntervalFrames) * minorIntervalFrames;
  const totalTicks = firstMinor <= endFrame
    ? Math.floor((endFrame - firstMinor) / minorIntervalFrames) + 1
    : 0;

  let tickCount = totalTicks;
  if (totalTicks > maxTicks) {
    tickCount = maxTicks;
    add('TICK_LIMIT_EXCEEDED', 'warning', '눈금 개수가 maxTicks 를 초과하여 잘라냈습니다.', {
      totalTicks, maxTicks,
    });
  }

  const ticks = [];
  for (let i = 0; i < tickCount; i++) {
    const frame = firstMinor + i * minorIntervalFrames;
    const x = ((frame - startFrame) / rate.fps) * pixelsPerSecond;
    ticks.push({
      frame,
      x: round3(x),
      type: frame % majorIntervalFrames === 0 ? 'major' : 'minor',
    });
  }

  // 4) 라벨 생성 + 드롭프레임 표기 검사
  const labels = ticks
    .filter((t) => t.type === 'major')
    .map((t) => ({
      frame: t.frame,
      x: t.x,
      text: formatTimecodeUnchecked(t.frame, rate, dropFrame),
    }));

  items.push(...checkDropFrameNotation(labels.map((l) => l.text), { dropFrame }));

  // 5) 라벨 겹침/간격/잘림 검사
  if (labels.length === 0) {
    add('NO_LABELS_IN_VIEWPORT', 'warning', '뷰포트 안에 타임코드 라벨이 없습니다.', {
      startFrame, endFrame,
    });
  }

  for (let i = 1; i < labels.length; i++) {
    const prev = labels[i - 1];
    const cur = labels[i];
    const spacing = cur.x - prev.x;
    const gap = spacing - labelWidthPx;
    if (gap < 0) {
      add('LABEL_OVERLAP', 'error', '연속된 타임코드 라벨이 겹칩니다.', {
        from: prev.text, to: cur.text, spacingPx: round3(spacing), gapPx: round3(gap),
      });
    } else if (gap < minLabelGapPx) {
      add('LABEL_GAP_BELOW_MIN', 'warning', '연속된 타임코드 라벨 간격이 최소값보다 작습니다.', {
        from: prev.text, to: cur.text, gapPx: round3(gap), minLabelGapPx,
      });
    }
  }

  if (labels.length > 0) {
    const last = labels[labels.length - 1];
    const rightEdge = last.x + labelWidthPx;
    if (rightEdge > viewportWidthPx) {
      add('LABEL_CLIPPED_AT_EDGE', 'warning', '마지막 라벨이 뷰포트 오른쪽 경계를 넘습니다.', {
        label: last.text, rightEdgePx: round3(rightEdge), viewportWidthPx,
      });
    }
  }

  const errors = items.filter((it) => it.severity === 'error');
  const warnings = items.filter((it) => it.severity === 'warning');

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    items,
    spec: {
      fps,
      actualFps: round3(rate.fps),
      dropFrame,
      majorIntervalFrames,
      minorIntervalFrames,
      majorSpacingPx: round3(majorSpacingPx),
      minorSpacingPx: round3(minorSpacingPx),
      viewportWidthPx,
      labelWidthPx,
      startFrame,
      endFrame,
    },
    ticks,
    labels,
  };
}
