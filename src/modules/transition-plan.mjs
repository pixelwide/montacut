// 몬타컷 클립 경계 전환(디졸브/크로스페이드, 페이드 인·아웃, 와이프, 슬라이드)
// 계획 순수 함수 모듈. 입력을 변경하지 않으며 같은 입력에 같은 결과를 반환한다.

export const TRANSITION_KINDS = Object.freeze([
  'dissolve',
  'fade_in',
  'fade_out',
  'wipe',
  'slide',
]);

export const KIND_ALIASES = Object.freeze({
  crossfade: 'dissolve',
  fadein: 'fade_in',
  'fade-in': 'fade_in',
  fadeout: 'fade_out',
  'fade-out': 'fade_out',
});

export const DIRECTIONS = Object.freeze(['left', 'right', 'up', 'down']);
export const ALIGNMENTS = Object.freeze(['center', 'start', 'end']);
export const EASINGS = Object.freeze(['linear', 'ease_in', 'ease_out', 'ease_in_out']);

export const EASING_BEZIERS = Object.freeze({
  linear: Object.freeze([0, 0, 1, 1]),
  ease_in: Object.freeze([0.42, 0, 1, 1]),
  ease_out: Object.freeze([0, 0, 0.58, 1]),
  ease_in_out: Object.freeze([0.42, 0, 0.58, 1]),
});

export const XFADE_TRANSITION_NAMES = Object.freeze({
  dissolve: Object.freeze({ none: 'fade' }),
  wipe: Object.freeze({
    left: 'wipeleft',
    right: 'wiperight',
    up: 'wipeup',
    down: 'wipedown',
  }),
  slide: Object.freeze({
    left: 'slideleft',
    right: 'slideright',
    up: 'slideup',
    down: 'slidedown',
  }),
});

const DIRECTIONAL_KINDS = new Set(['wipe', 'slide']);
const FADE_KINDS = new Set(['fade_in', 'fade_out']);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertPlainObject(value, name) {
  if (!isPlainObject(value)) {
    throw new TypeError(`${name}은(는) 객체여야 합니다.`);
  }
}

function assertInteger(value, name, { min }) {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new TypeError(`${name}은(는) 정수여야 합니다.`);
  }
  if (value < min) {
    throw new RangeError(`${name}은(는) ${min} 이상이어야 합니다.`);
  }
  return value;
}

function assertNonNegativeInteger(value, name) {
  return assertInteger(value, name, { min: 0 });
}

function assertPositiveInteger(value, name) {
  return assertInteger(value, name, { min: 1 });
}

function optionalNonNegativeInteger(value, name, fallback) {
  if (value === undefined) return fallback;
  return assertNonNegativeInteger(value, name);
}

function assertFps(fps) {
  if (typeof fps !== 'number' || !Number.isFinite(fps) || fps <= 0) {
    throw new RangeError('fps는 0보다 큰 유한수여야 합니다.');
  }
  return fps;
}

function assertAlignment(alignment) {
  if (typeof alignment !== 'string' || !ALIGNMENTS.includes(alignment)) {
    throw new RangeError(`alignment는 ${ALIGNMENTS.join(', ')} 중 하나여야 합니다.`);
  }
  return alignment;
}

function roundSeconds(value) {
  return Number(value.toFixed(6));
}

function formatSeconds(value) {
  return String(roundSeconds(value));
}

export function defaultAlignmentForKind(kind) {
  if (kind === 'fade_in') return 'start';
  if (kind === 'fade_out') return 'end';
  return 'center';
}

export function framesToSeconds(frames, fps) {
  assertNonNegativeInteger(frames, 'frames');
  assertFps(fps);
  return roundSeconds(frames / fps);
}

/**
 * 전환 입력 검증·정규화.
 * @param {{kind: string, durationFrames: number, direction?: string, easing?: string}} input
 */
export function validateTransition(input) {
  assertPlainObject(input, 'transition');

  if (typeof input.kind !== 'string' || input.kind.trim() === '') {
    throw new TypeError('kind는 비어 있지 않은 문자열이어야 합니다.');
  }
  const rawKind = input.kind.trim().toLowerCase();
  const kind = KIND_ALIASES[rawKind] ?? rawKind;
  if (!TRANSITION_KINDS.includes(kind)) {
    throw new RangeError(
      `kind는 ${TRANSITION_KINDS.join(', ')} 중 하나여야 합니다. (받은 값: ${input.kind})`,
    );
  }

  const rawFrames = input.durationFrames !== undefined ? input.durationFrames : input.frames;
  const durationFrames = assertPositiveInteger(rawFrames, 'durationFrames');

  let direction;
  if (input.direction === undefined || input.direction === null) {
    direction = DIRECTIONAL_KINDS.has(kind) ? 'right' : 'none';
  } else {
    if (typeof input.direction !== 'string') {
      throw new TypeError('direction은 문자열이어야 합니다.');
    }
    const normalizedDirection = input.direction.trim().toLowerCase();
    if (normalizedDirection !== 'none' && !DIRECTIONS.includes(normalizedDirection)) {
      throw new RangeError(
        `direction은 none 또는 ${DIRECTIONS.join(', ')} 중 하나여야 합니다. (받은 값: ${input.direction})`,
      );
    }
    if (DIRECTIONAL_KINDS.has(kind)) {
      if (normalizedDirection === 'none') {
        throw new RangeError(`${kind} 전환은 direction이 필요합니다.`);
      }
      direction = normalizedDirection;
    } else {
      direction = 'none';
    }
  }

  let easing = 'linear';
  if (input.easing !== undefined && input.easing !== null) {
    if (typeof input.easing !== 'string') {
      throw new TypeError('easing은 문자열이어야 합니다.');
    }
    easing = input.easing.trim().toLowerCase();
    if (!EASINGS.includes(easing)) {
      throw new RangeError(
        `easing은 ${EASINGS.join(', ')} 중 하나여야 합니다. (받은 값: ${input.easing})`,
      );
    }
  }

  return Object.freeze({ kind, durationFrames, direction, easing });
}

/**
 * 정렬 방식별 프레임 소비량. center 홀수 프레임의 여분 1프레임은 뒤(오른쪽) 클립이 소비한다.
 */
export function transitionConsumption(durationFrames, alignment = 'center') {
  assertNonNegativeInteger(durationFrames, 'durationFrames');
  assertAlignment(alignment);
  // 구간이 컷 경계 이후(오른쪽 클립 머리)에서 시작하면 오른쪽 핸들을,
  // 경계 이전(왼쪽 클립 꼬리)에서 끝나면 왼쪽 핸들을 소비한다.
  if (alignment === 'start') {
    return Object.freeze({ leftFrames: 0, rightFrames: durationFrames });
  }
  if (alignment === 'end') {
    return Object.freeze({ leftFrames: durationFrames, rightFrames: 0 });
  }
  const leftFrames = Math.floor(durationFrames / 2);
  return Object.freeze({
    leftFrames,
    rightFrames: durationFrames - leftFrames,
  });
}

function capacityForAlignment(alignment, leftFrames, rightFrames) {
  if (alignment === 'start') return rightFrames;
  if (alignment === 'end') return leftFrames;
  // center: floor(d/2) <= left, ceil(d/2) <= right
  const leftCap = Number.isFinite(leftFrames) ? 2 * leftFrames + 1 : Infinity;
  const rightCap = Number.isFinite(rightFrames) ? 2 * rightFrames : Infinity;
  return Math.min(leftCap, rightCap);
}

function computeCapacity({ kind, alignment, leftHandleFrames, rightHandleFrames, leftClipFrames, rightClipFrames }) {
  const handleCapacity = FADE_KINDS.has(kind)
    ? Infinity
    : capacityForAlignment(alignment, leftHandleFrames, rightHandleFrames);
  const clipCapacity = capacityForAlignment(alignment, leftClipFrames, rightClipFrames);
  const capacity = Math.min(handleCapacity, clipCapacity);
  let limitedBy = 'none';
  if (capacity !== Infinity) {
    if (handleCapacity < clipCapacity) limitedBy = 'handles';
    else if (clipCapacity < handleCapacity) limitedBy = 'clip';
    else limitedBy = 'both';
  }
  return { handleCapacity, clipCapacity, capacity, limitedBy };
}

/**
 * 핸들·클립 길이 제약에서 가능한 최대 전환 프레임 수.
 * leftHandleFrames/rightHandleFrames/leftClipFrames/rightClipFrames 를 생략하면 무제한(Infinity)으로 본다.
 */
export function maxHandleFrames(options = {}) {
  assertPlainObject(options, 'options');
  const alignment = assertAlignment(options.alignment ?? 'center');
  const leftHandleFrames = optionalNonNegativeInteger(
    options.leftHandleFrames, 'leftHandleFrames', Infinity,
  );
  const rightHandleFrames = optionalNonNegativeInteger(
    options.rightHandleFrames, 'rightHandleFrames', Infinity,
  );
  const leftClipFrames = optionalNonNegativeInteger(
    options.leftClipFrames, 'leftClipFrames', Infinity,
  );
  const rightClipFrames = optionalNonNegativeInteger(
    options.rightClipFrames, 'rightClipFrames', Infinity,
  );
  const { capacity } = computeCapacity({
    kind: options.kind ?? 'dissolve',
    alignment,
    leftHandleFrames,
    rightHandleFrames,
    leftClipFrames,
    rightClipFrames,
  });
  return capacity;
}

/**
 * 핸들(및 선택적 클립 길이)이 부족하면 전환 길이를 축소한 계획을 반환한다.
 */
export function fitTransitionToHandles(input, options = {}) {
  const transition = validateTransition(input);
  assertPlainObject(options, 'options');

  const alignment = assertAlignment(
    options.alignment ?? defaultAlignmentForKind(transition.kind),
  );
  const leftHandleFrames = optionalNonNegativeInteger(
    options.leftHandleFrames, 'leftHandleFrames', Infinity,
  );
  const rightHandleFrames = optionalNonNegativeInteger(
    options.rightHandleFrames, 'rightHandleFrames', Infinity,
  );
  let leftClipFrames = optionalNonNegativeInteger(
    options.leftClipFrames, 'leftClipFrames', Infinity,
  );
  let rightClipFrames = optionalNonNegativeInteger(
    options.rightClipFrames, 'rightClipFrames', Infinity,
  );
  const clipDurationFrames = optionalNonNegativeInteger(
    options.clipDurationFrames, 'clipDurationFrames', undefined,
  );
  if (clipDurationFrames !== undefined) {
    if (leftClipFrames === Infinity) leftClipFrames = clipDurationFrames;
    if (rightClipFrames === Infinity) rightClipFrames = clipDurationFrames;
  }
  const minFrames = assertPositiveInteger(options.minFrames ?? 1, 'minFrames');

  const { capacity, limitedBy } = computeCapacity({
    kind: transition.kind,
    alignment,
    leftHandleFrames,
    rightHandleFrames,
    leftClipFrames,
    rightClipFrames,
  });

  const requestedFrames = transition.durationFrames;
  const capacityFrames = capacity === Infinity ? null : capacity;

  if (capacity < minFrames) {
    return Object.freeze({
      transition: Object.freeze({ ...transition, durationFrames: 0 }),
      requestedFrames,
      durationFrames: 0,
      shrunk: true,
      feasible: false,
      reason: capacity <= 0 ? 'no_capacity' : 'below_min_frames',
      capacityFrames,
      limitedBy,
      alignment,
      consumption: transitionConsumption(0, alignment),
    });
  }

  const durationFrames = Math.min(requestedFrames, capacity);
  const shrunk = durationFrames < requestedFrames;
  let reason = 'ok';
  if (shrunk) {
    if (limitedBy === 'clip') reason = 'shrunk_for_clip';
    else if (limitedBy === 'handles') reason = 'shrunk_for_handles';
    else reason = 'shrunk_for_both';
  }

  return Object.freeze({
    transition: Object.freeze({ ...transition, durationFrames }),
    requestedFrames,
    durationFrames,
    shrunk,
    feasible: true,
    reason,
    capacityFrames,
    limitedBy,
    alignment,
    consumption: transitionConsumption(durationFrames, alignment),
  });
}

/**
 * 컷 경계(boundaryFrame)를 기준으로 전환이 차지하는 반열린 구간 [startFrame, endFrame).
 */
export function boundaryOverlapInterval({ boundaryFrame, durationFrames, alignment = 'center' } = {}) {
  if (!isPlainObject(arguments[0])) {
    throw new TypeError('interval 입력은 객체여야 합니다.');
  }
  assertNonNegativeInteger(boundaryFrame, 'boundaryFrame');
  assertPositiveInteger(durationFrames, 'durationFrames');
  assertAlignment(alignment);
  const { leftFrames, rightFrames } = transitionConsumption(durationFrames, alignment);
  return Object.freeze({
    boundaryFrame,
    durationFrames,
    alignment,
    leftFrames,
    rightFrames,
    startFrame: boundaryFrame - leftFrames,
    endFrame: boundaryFrame + rightFrames,
    leftOverlapFrames: leftFrames,
    rightOverlapFrames: rightFrames,
  });
}

/**
 * 두 반열린 구간 [startFrame, endFrame)의 교집합. 맞닿음(0프레임)은 null.
 */
export function intersectIntervals(a, b) {
  assertPlainObject(a, 'interval a');
  assertPlainObject(b, 'interval b');
  const aStart = assertNonNegativeInteger(a.startFrame, 'a.startFrame');
  const aEnd = assertNonNegativeInteger(a.endFrame, 'a.endFrame');
  const bStart = assertNonNegativeInteger(b.startFrame, 'b.startFrame');
  const bEnd = assertNonNegativeInteger(b.endFrame, 'b.endFrame');
  if (aEnd < aStart || bEnd < bStart) {
    throw new RangeError('구간의 endFrame은 startFrame 이상이어야 합니다.');
  }
  const startFrame = Math.max(aStart, bStart);
  const endFrame = Math.min(aEnd, bEnd);
  if (endFrame <= startFrame) return null;
  return Object.freeze({
    startFrame,
    endFrame,
    durationFrames: endFrame - startFrame,
  });
}

/**
 * ffmpeg 렌더 필터 계획.
 * - dissolve/wipe/slide: xfade 필터 (transition 이름·offset·duration)
 * - fade_in/fade_out: fade 필터 (t=in/out, st, d)
 */
export function buildRenderFilterPlan(input, options = {}) {
  const transition = validateTransition(input);
  assertPlainObject(options, 'options');
  const fps = assertFps(options.fps);
  const alignment = assertAlignment(
    options.alignment ?? defaultAlignmentForKind(transition.kind),
  );

  let boundaryFrame;
  if (options.boundaryFrame === undefined) {
    if (transition.kind === 'fade_in') boundaryFrame = 0;
    else throw new RangeError('boundaryFrame은 필수입니다.');
  } else {
    boundaryFrame = assertNonNegativeInteger(options.boundaryFrame, 'boundaryFrame');
  }

  const durationSeconds = roundSeconds(transition.durationFrames / fps);
  const easingBezier = EASING_BEZIERS[transition.easing];

  if (transition.kind === 'fade_in') {
    const filterString = `fade=t=in:st=0:d=${formatSeconds(durationSeconds)}`;
    return Object.freeze({
      kind: transition.kind,
      durationFrames: transition.durationFrames,
      durationSeconds,
      direction: transition.direction,
      easing: transition.easing,
      easingBezier,
      alignment,
      fps,
      interval: boundaryOverlapInterval({
        boundaryFrame,
        durationFrames: transition.durationFrames,
        alignment,
      }),
      filterType: 'fade',
      transitionName: null,
      offsetFrames: 0,
      offsetSeconds: 0,
      filterString,
      labels: Object.freeze({ inputs: Object.freeze([]), output: 'v' }),
    });
  }

  if (transition.kind === 'fade_out') {
    const clipDurationFrames = assertPositiveInteger(
      options.clipDurationFrames, 'clipDurationFrames',
    );
    if (clipDurationFrames < transition.durationFrames) {
      throw new RangeError('clipDurationFrames는 durationFrames 이상이어야 합니다.');
    }
    const offsetFrames = clipDurationFrames - transition.durationFrames;
    const offsetSeconds = roundSeconds(offsetFrames / fps);
    const filterString =
      `fade=t=out:st=${formatSeconds(offsetSeconds)}:d=${formatSeconds(durationSeconds)}`;
    return Object.freeze({
      kind: transition.kind,
      durationFrames: transition.durationFrames,
      durationSeconds,
      direction: transition.direction,
      easing: transition.easing,
      easingBezier,
      alignment,
      fps,
      interval: boundaryOverlapInterval({
        boundaryFrame,
        durationFrames: transition.durationFrames,
        alignment,
      }),
      filterType: 'fade',
      transitionName: null,
      offsetFrames,
      offsetSeconds,
      filterString,
      labels: Object.freeze({ inputs: Object.freeze([]), output: 'v' }),
    });
  }

  const interval = boundaryOverlapInterval({
    boundaryFrame,
    durationFrames: transition.durationFrames,
    alignment,
  });
  if (interval.startFrame < 0) {
    throw new RangeError('전환 시작 프레임이 0보다 작습니다.');
  }
  const offsetFrames = interval.startFrame;
  const offsetSeconds = roundSeconds(offsetFrames / fps);
  const transitionName = XFADE_TRANSITION_NAMES[transition.kind][transition.direction];
  const filterString =
    `[0:v][1:v]xfade=transition=${transitionName}` +
    `:duration=${formatSeconds(durationSeconds)}` +
    `:offset=${formatSeconds(offsetSeconds)}[v]`;

  return Object.freeze({
    kind: transition.kind,
    durationFrames: transition.durationFrames,
    durationSeconds,
    direction: transition.direction,
    easing: transition.easing,
    easingBezier,
    alignment,
    fps,
    interval,
    filterType: 'xfade',
    transitionName,
    offsetFrames,
    offsetSeconds,
    filterString,
    labels: Object.freeze({
      inputs: Object.freeze(['0:v', '1:v']),
      output: 'v',
    }),
  });
}

/**
 * 입력 검증 → 핸들 부족 시 축소 → 경계 겹침 구간 → 렌더 필터 계획을 한 번에 계산.
 */
export function planTransition(input, context = {}) {
  const transition = validateTransition(input);
  assertPlainObject(context, 'context');
  const fps = assertFps(context.fps);
  const alignment = assertAlignment(
    context.alignment ?? defaultAlignmentForKind(transition.kind),
  );
  let boundaryFrame;
  if (context.boundaryFrame === undefined) {
    if (transition.kind === 'fade_in') boundaryFrame = 0;
    else throw new RangeError('boundaryFrame은 필수입니다.');
  } else {
    boundaryFrame = assertNonNegativeInteger(context.boundaryFrame, 'boundaryFrame');
  }

  const fit = fitTransitionToHandles(transition, {
    alignment,
    leftHandleFrames: context.leftHandleFrames,
    rightHandleFrames: context.rightHandleFrames,
    leftClipFrames: context.leftClipFrames,
    rightClipFrames: context.rightClipFrames,
    clipDurationFrames: context.clipDurationFrames,
    minFrames: context.minFrames,
  });

  if (!fit.feasible) {
    return Object.freeze({ ...fit, fps, boundaryFrame, interval: null, render: null });
  }

  const interval = boundaryOverlapInterval({
    boundaryFrame,
    durationFrames: fit.durationFrames,
    alignment,
  });
  const render = buildRenderFilterPlan(fit.transition, {
    fps,
    alignment,
    boundaryFrame,
    clipDurationFrames: context.clipDurationFrames,
  });

  return Object.freeze({
    ...fit,
    fps,
    boundaryFrame,
    interval,
    render,
  });
}
