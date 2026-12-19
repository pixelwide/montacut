// MontaCut multicam angle switch: pure, DOM-free state module.
// No DOM, no I/O, no platform APIs. Times and offsets are in seconds.
//
// Model:
//   group = { id, baseOffset, angles: [{ id, label, offset, active }], activeAngleId }
//   state = {
//     version, group, duration, playhead, playing,
//     videoAngleId, audioAngleId, audioFollowsVideo,
//     segments: [{ start, end, angleId, audioAngleId }],
//     cuts: [{ id, at, kind, fromAngleId, toAngleId, fromAudioAngleId, toAudioAngleId, ... }],
//     history: { past: [entry], future: [entry] }
//   }
// All returned objects are frozen and inputs are never mutated.

export const MULTICAM_ANGLE_SWITCH_VERSION = 1;
export const MULTICAM_MIN_ANGLES = 2;
export const MULTICAM_MAX_ANGLES = 9;

export const MULTICAM_SWITCH_TARGETS = Object.freeze({
  VIDEO: 'video',
  AUDIO: 'audio',
  BOTH: 'both',
});

export const MULTICAM_SWITCH_REASONS = Object.freeze({
  INVALID_GROUP: 'INVALID_GROUP',
  EMPTY_GROUP: 'EMPTY_GROUP',
  TOO_FEW_ANGLES: 'TOO_FEW_ANGLES',
  TOO_MANY_ANGLES: 'TOO_MANY_ANGLES',
  INVALID_ANGLE: 'INVALID_ANGLE',
  DUPLICATE_ANGLE: 'DUPLICATE_ANGLE',
  UNKNOWN_ANGLE: 'UNKNOWN_ANGLE',
  INACTIVE_ANGLE: 'INACTIVE_ANGLE',
  NO_ACTIVE_ANGLE: 'NO_ACTIVE_ANGLE',
  INVALID_OFFSET: 'INVALID_OFFSET',
  INVALID_DURATION: 'INVALID_DURATION',
  INVALID_TIME: 'INVALID_TIME',
  NEGATIVE_TIME: 'NEGATIVE_TIME',
  TIME_OUT_OF_RANGE: 'TIME_OUT_OF_RANGE',
  INVALID_STATE: 'INVALID_STATE',
  INVALID_SEGMENTS: 'INVALID_SEGMENTS',
  INVALID_COMMAND: 'INVALID_COMMAND',
  UNKNOWN_COMMAND: 'UNKNOWN_COMMAND',
  INVALID_TARGET: 'INVALID_TARGET',
  SAME_ANGLE: 'SAME_ANGLE',
  NOTHING_TO_UNDO: 'NOTHING_TO_UNDO',
  NOTHING_TO_REDO: 'NOTHING_TO_REDO',
  INVALID_RECIPE: 'INVALID_RECIPE',
});

const EPS = 1e-9;
const TARGET_VALUES = new Set(Object.values(MULTICAM_SWITCH_TARGETS));

const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const isNonEmptyString = (value) => typeof value === 'string' && value.length > 0;
const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function makeError(code, message, Ctor = RangeError) {
  const error = new Ctor(`${code}: ${message}`);
  error.code = code;
  return error;
}

function blocked(state, reason, message = reason) {
  return Object.freeze({
    ok: false,
    status: 'blocked',
    reason,
    message,
    state,
    cut: null,
    plan: null,
  });
}

/* -------------------------------------------------------------------------- */
/* Group validation and transforms                                            */
/* -------------------------------------------------------------------------- */

/** 그룹 검증 결과를 `{ valid, errors: [{ code, message, index? }] }`로 반환한다. */
export function validateMulticamAngleGroup(input) {
  const errors = [];
  const push = (code, message, index) => {
    errors.push(index === undefined ? { code, message } : { code, message, index });
  };

  if (!isPlainObject(input)) {
    push(MULTICAM_SWITCH_REASONS.INVALID_GROUP, 'group must be a plain object');
    return Object.freeze({ valid: false, errors: Object.freeze(errors.map((e) => Object.freeze(e))) });
  }

  if (input.id !== undefined && !isNonEmptyString(input.id)) {
    push(MULTICAM_SWITCH_REASONS.INVALID_GROUP, 'group id must be a non-empty string');
  }
  if (input.baseOffset !== undefined && !isFiniteNumber(input.baseOffset)) {
    push(MULTICAM_SWITCH_REASONS.INVALID_OFFSET, 'baseOffset must be a finite number');
  }

  const angles = input.angles;
  if (!Array.isArray(angles)) {
    push(MULTICAM_SWITCH_REASONS.INVALID_GROUP, 'angles must be an array');
  } else if (angles.length === 0) {
    push(MULTICAM_SWITCH_REASONS.EMPTY_GROUP, 'angles must not be empty');
  } else if (angles.length < MULTICAM_MIN_ANGLES) {
    push(MULTICAM_SWITCH_REASONS.TOO_FEW_ANGLES, `at least ${MULTICAM_MIN_ANGLES} angles are required`);
  } else if (angles.length > MULTICAM_MAX_ANGLES) {
    push(MULTICAM_SWITCH_REASONS.TOO_MANY_ANGLES, `at most ${MULTICAM_MAX_ANGLES} angles are allowed`);
  }

  if (Array.isArray(angles)) {
    const seen = new Set();
    let activeCount = 0;
    angles.forEach((angle, index) => {
      if (!isPlainObject(angle)) {
        push(MULTICAM_SWITCH_REASONS.INVALID_ANGLE, 'angle must be a plain object', index);
        return;
      }
      if (!isNonEmptyString(angle.id)) {
        push(MULTICAM_SWITCH_REASONS.INVALID_ANGLE, 'angle id must be a non-empty string', index);
      } else if (seen.has(angle.id)) {
        push(MULTICAM_SWITCH_REASONS.DUPLICATE_ANGLE, `duplicate angle id: ${angle.id}`, index);
      } else {
        seen.add(angle.id);
      }
      if (angle.label !== undefined && typeof angle.label !== 'string') {
        push(MULTICAM_SWITCH_REASONS.INVALID_ANGLE, 'angle label must be a string', index);
      }
      if (angle.offset !== undefined && !isFiniteNumber(angle.offset)) {
        push(MULTICAM_SWITCH_REASONS.INVALID_OFFSET, 'angle offset must be a finite number', index);
      }
      if (angle.active !== undefined && typeof angle.active !== 'boolean') {
        push(MULTICAM_SWITCH_REASONS.INVALID_ANGLE, 'angle active must be boolean', index);
      }
      if (angle.active !== false) activeCount += 1;
    });

    if (angles.length > 0 && activeCount === 0) {
      push(MULTICAM_SWITCH_REASONS.NO_ACTIVE_ANGLE, 'at least one angle must be active');
    }

    if (input.activeAngleId !== undefined) {
      if (!isNonEmptyString(input.activeAngleId)) {
        push(MULTICAM_SWITCH_REASONS.UNKNOWN_ANGLE, 'activeAngleId must be a non-empty string');
      } else {
        const found = angles.find((a) => isPlainObject(a) && a.id === input.activeAngleId);
        if (!found) {
          push(MULTICAM_SWITCH_REASONS.UNKNOWN_ANGLE, `unknown activeAngleId: ${input.activeAngleId}`);
        } else if (found.active === false) {
          push(MULTICAM_SWITCH_REASONS.INACTIVE_ANGLE, `activeAngleId is inactive: ${input.activeAngleId}`);
        }
      }
    }
  }

  const frozenErrors = Object.freeze(errors.map((e) => Object.freeze(e)));
  return Object.freeze({ valid: errors.length === 0, errors: frozenErrors });
}

function normalizeAngle(angle) {
  return Object.freeze({
    id: angle.id,
    label: angle.label !== undefined ? angle.label : angle.id,
    offset: angle.offset !== undefined ? angle.offset : 0,
    active: angle.active !== undefined ? angle.active : true,
  });
}

/** 멀티캠 앵글 그룹을 생성·검증한다. 잘못된 입력은 code가 붙은 예외를 던진다. */
export function createMulticamAngleGroup(input) {
  const result = validateMulticamAngleGroup(input);
  if (!result.valid) {
    const first = result.errors[0];
    const typeErrors = new Set([
      MULTICAM_SWITCH_REASONS.INVALID_GROUP,
      MULTICAM_SWITCH_REASONS.INVALID_ANGLE,
      MULTICAM_SWITCH_REASONS.INVALID_OFFSET,
    ]);
    const Ctor = typeErrors.has(first.code) ? TypeError : RangeError;
    throw makeError(first.code, first.message, Ctor);
  }
  const angles = Object.freeze(input.angles.map(normalizeAngle));
  const activeAngleId = input.activeAngleId !== undefined
    ? input.activeAngleId
    : angles.find((a) => a.active).id;
  return Object.freeze({
    id: input.id !== undefined ? input.id : 'multicam',
    baseOffset: input.baseOffset !== undefined ? input.baseOffset : 0,
    angles,
    activeAngleId,
  });
}

export function getMulticamAngle(group, angleId) {
  if (!isPlainObject(group) || !Array.isArray(group.angles)) return null;
  return group.angles.find((angle) => angle.id === angleId) ?? null;
}

/** 해당 앵글의 실제 소스 오프셋(초) = baseOffset + angle.offset. */
export function getEffectiveAngleOffset(group, angleId) {
  const angle = getMulticamAngle(group, angleId);
  if (!angle) {
    throw makeError(MULTICAM_SWITCH_REASONS.UNKNOWN_ANGLE, `unknown angle: ${String(angleId)}`);
  }
  return group.baseOffset + angle.offset;
}

/** 앵글 추가. 활성 앵글은 유지된다. 중복·최대 개수 초과는 예외. */
export function addMulticamAngle(group, angleInput) {
  const normalized = createMulticamAngleGroup(group);
  if (normalized.angles.length >= MULTICAM_MAX_ANGLES) {
    throw makeError(
      MULTICAM_SWITCH_REASONS.TOO_MANY_ANGLES,
      `at most ${MULTICAM_MAX_ANGLES} angles are allowed`,
    );
  }
  return createMulticamAngleGroup({
    ...normalized,
    angles: [...normalized.angles, angleInput],
  });
}

/** 앵글 제거. 활성 앵글이 제거되면 남은 활성 앵글(없으면 첫 앵글)로 보정한다. */
export function removeMulticamAngle(group, angleId) {
  const normalized = createMulticamAngleGroup(group);
  const target = getMulticamAngle(normalized, angleId);
  if (!target) {
    throw makeError(MULTICAM_SWITCH_REASONS.UNKNOWN_ANGLE, `unknown angle: ${String(angleId)}`);
  }
  if (normalized.angles.length <= MULTICAM_MIN_ANGLES) {
    throw makeError(
      MULTICAM_SWITCH_REASONS.TOO_FEW_ANGLES,
      `cannot remove below ${MULTICAM_MIN_ANGLES} angles`,
    );
  }
  let remaining = normalized.angles.filter((angle) => angle.id !== angleId);
  let activeAngleId = normalized.activeAngleId;
  if (activeAngleId === angleId) {
    const nextActive = remaining.find((angle) => angle.active);
    if (nextActive) {
      activeAngleId = nextActive.id;
    } else {
      remaining = remaining.map((angle, index) =>
        index === 0 ? Object.freeze({ ...angle, active: true }) : angle);
      activeAngleId = remaining[0].id;
    }
  }
  return createMulticamAngleGroup({
    ...normalized,
    angles: remaining,
    activeAngleId,
  });
}

/** 앵글 활성/비활성 토글. 마지막 활성 앵글은 비활성화할 수 없다. */
export function setMulticamAngleActive(group, angleId, active) {
  const normalized = createMulticamAngleGroup(group);
  if (typeof active !== 'boolean') {
    throw makeError(MULTICAM_SWITCH_REASONS.INVALID_ANGLE, 'active must be boolean', TypeError);
  }
  const target = getMulticamAngle(normalized, angleId);
  if (!target) {
    throw makeError(MULTICAM_SWITCH_REASONS.UNKNOWN_ANGLE, `unknown angle: ${String(angleId)}`);
  }
  if (!active && normalized.angles.filter((a) => a.active).length <= 1 && target.active) {
    throw makeError(MULTICAM_SWITCH_REASONS.NO_ACTIVE_ANGLE, 'at least one angle must stay active');
  }
  const angles = normalized.angles.map((angle) =>
    angle.id === angleId ? Object.freeze({ ...angle, active }) : angle);
  let activeAngleId = normalized.activeAngleId;
  if (!active && activeAngleId === angleId) {
    activeAngleId = angles.find((angle) => angle.active).id;
  }
  return createMulticamAngleGroup({ ...normalized, angles, activeAngleId });
}

/** 그룹의 활성 앵글 지정(존재하고 active인 앵글만 허용). */
export function setMulticamActiveAngle(group, angleId) {
  const normalized = createMulticamAngleGroup(group);
  const target = getMulticamAngle(normalized, angleId);
  if (!target) {
    throw makeError(MULTICAM_SWITCH_REASONS.UNKNOWN_ANGLE, `unknown angle: ${String(angleId)}`);
  }
  if (!target.active) {
    throw makeError(MULTICAM_SWITCH_REASONS.INACTIVE_ANGLE, `angle is inactive: ${String(angleId)}`);
  }
  return createMulticamAngleGroup({ ...normalized, activeAngleId: angleId });
}

/* -------------------------------------------------------------------------- */
/* Segments and state normalization                                           */
/* -------------------------------------------------------------------------- */

function normalizeSegments(raw, duration, group) {
  if (!Array.isArray(raw)) {
    throw makeError(MULTICAM_SWITCH_REASONS.INVALID_SEGMENTS, 'segments must be an array', TypeError);
  }
  const segments = [];
  raw.forEach((seg, index) => {
    if (!isPlainObject(seg)) {
      throw makeError(MULTICAM_SWITCH_REASONS.INVALID_SEGMENTS, 'segment must be a plain object', TypeError);
    }
    const { start, end, angleId, audioAngleId } = seg;
    if (!isFiniteNumber(start) || start < 0 || !isFiniteNumber(end) || end <= start) {
      throw makeError(
        MULTICAM_SWITCH_REASONS.INVALID_SEGMENTS,
        `segment ${index} has invalid start/end`,
      );
    }
    if (end > duration + EPS) {
      throw makeError(
        MULTICAM_SWITCH_REASONS.INVALID_SEGMENTS,
        `segment ${index} exceeds duration ${duration}`,
      );
    }
    if (!getMulticamAngle(group, angleId)) {
      throw makeError(
        MULTICAM_SWITCH_REASONS.INVALID_SEGMENTS,
        `segment ${index} references unknown angle: ${String(angleId)}`,
      );
    }
    if (!getMulticamAngle(group, audioAngleId)) {
      throw makeError(
        MULTICAM_SWITCH_REASONS.INVALID_SEGMENTS,
        `segment ${index} references unknown audio angle: ${String(audioAngleId)}`,
      );
    }
    if (index > 0 && start < segments[index - 1].end - EPS) {
      throw makeError(MULTICAM_SWITCH_REASONS.INVALID_SEGMENTS, `segments overlap at index ${index}`);
    }
    segments.push(Object.freeze({ start, end, angleId, audioAngleId }));
  });
  return Object.freeze(segments);
}

function normalizeCuts(raw) {
  if (!Array.isArray(raw)) {
    throw makeError(MULTICAM_SWITCH_REASONS.INVALID_STATE, 'cuts must be an array', TypeError);
  }
  const cuts = raw.map((cut, index) => {
    if (!isPlainObject(cut)) {
      throw makeError(MULTICAM_SWITCH_REASONS.INVALID_STATE, 'cut must be a plain object', TypeError);
    }
    if (!isFiniteNumber(cut.at) || cut.at < 0) {
      throw makeError(MULTICAM_SWITCH_REASONS.INVALID_STATE, `cut ${index} has invalid time`);
    }
    return Object.freeze({ ...cut });
  });
  return Object.freeze(cuts);
}

function normalizeSnapshot(raw, duration) {
  if (!isPlainObject(raw)) {
    throw makeError(MULTICAM_SWITCH_REASONS.INVALID_STATE, 'snapshot must be a plain object', TypeError);
  }
  const group = createMulticamAngleGroup(raw.group);
  const videoAngleId = raw.videoAngleId ?? group.activeAngleId;
  const videoAngle = getMulticamAngle(group, videoAngleId);
  if (!videoAngle) {
    throw makeError(MULTICAM_SWITCH_REASONS.UNKNOWN_ANGLE, `unknown videoAngleId: ${String(videoAngleId)}`);
  }
  if (!videoAngle.active) {
    throw makeError(MULTICAM_SWITCH_REASONS.INACTIVE_ANGLE, `videoAngleId is inactive: ${String(videoAngleId)}`);
  }
  const audioFollowsVideo = raw.audioFollowsVideo !== undefined ? raw.audioFollowsVideo : true;
  if (typeof audioFollowsVideo !== 'boolean') {
    throw makeError(MULTICAM_SWITCH_REASONS.INVALID_STATE, 'audioFollowsVideo must be boolean', TypeError);
  }
  const audioAngleId = audioFollowsVideo
    ? videoAngleId
    : (raw.audioAngleId ?? videoAngleId);
  const audioAngle = getMulticamAngle(group, audioAngleId);
  if (!audioAngle) {
    throw makeError(MULTICAM_SWITCH_REASONS.UNKNOWN_ANGLE, `unknown audioAngleId: ${String(audioAngleId)}`);
  }
  if (!audioAngle.active) {
    throw makeError(MULTICAM_SWITCH_REASONS.INACTIVE_ANGLE, `audioAngleId is inactive: ${String(audioAngleId)}`);
  }
  const segments = normalizeSegments(raw.segments ?? [], duration, group);
  const cuts = normalizeCuts(raw.cuts ?? []);
  return Object.freeze({
    group,
    videoAngleId,
    audioAngleId,
    audioFollowsVideo,
    segments,
    cuts,
  });
}

function normalizeHistory(raw, duration) {
  if (raw === undefined) {
    return Object.freeze({ past: Object.freeze([]), future: Object.freeze([]) });
  }
  if (!isPlainObject(raw) || !Array.isArray(raw.past) || !Array.isArray(raw.future)) {
    throw makeError(MULTICAM_SWITCH_REASONS.INVALID_STATE, 'history must be { past, future }', TypeError);
  }
  const normalizeEntry = (entry, index) => {
    if (!isPlainObject(entry) || !isPlainObject(entry.before) || !isPlainObject(entry.after)) {
      throw makeError(MULTICAM_SWITCH_REASONS.INVALID_STATE, `history entry ${index} is invalid`, TypeError);
    }
    return Object.freeze({
      ...entry,
      before: normalizeSnapshot(entry.before, duration),
      after: normalizeSnapshot(entry.after, duration),
    });
  };
  return Object.freeze({
    past: Object.freeze(raw.past.map(normalizeEntry)),
    future: Object.freeze(raw.future.map(normalizeEntry)),
  });
}

function snapshotFromState(state) {
  return Object.freeze({
    group: state.group,
    videoAngleId: state.videoAngleId,
    audioAngleId: state.audioAngleId,
    audioFollowsVideo: state.audioFollowsVideo,
    segments: state.segments,
    cuts: state.cuts,
  });
}

function initialSegments(duration, videoAngleId, audioAngleId) {
  if (!(duration > 0)) return Object.freeze([]);
  return Object.freeze([
    Object.freeze({ start: 0, end: duration, angleId: videoAngleId, audioAngleId }),
  ]);
}

function validateDuration(duration) {
  if (!isFiniteNumber(duration) || duration < 0) {
    throw makeError(MULTICAM_SWITCH_REASONS.INVALID_DURATION, `duration must be a finite number >= 0: ${String(duration)}`);
  }
  return duration;
}

/** 멀티캠 앵글 전환 상태 생성. 기본 세그먼트는 [0, duration] 전체 한 구간이다. */
export function createMulticamAngleState(groupInput, options = {}) {
  if (!isPlainObject(options)) {
    throw makeError(MULTICAM_SWITCH_REASONS.INVALID_STATE, 'options must be a plain object', TypeError);
  }
  const group = createMulticamAngleGroup(groupInput);
  const duration = validateDuration(options.duration !== undefined ? options.duration : 0);

  let playhead = options.playhead !== undefined ? options.playhead : 0;
  if (!isFiniteNumber(playhead)) {
    throw makeError(MULTICAM_SWITCH_REASONS.INVALID_TIME, 'playhead must be a finite number', TypeError);
  }
  if (playhead < 0) {
    throw makeError(MULTICAM_SWITCH_REASONS.NEGATIVE_TIME, 'playhead must be >= 0');
  }
  if (playhead > duration) playhead = duration;

  const playing = options.playing !== undefined ? options.playing : false;
  if (typeof playing !== 'boolean') {
    throw makeError(MULTICAM_SWITCH_REASONS.INVALID_STATE, 'playing must be boolean', TypeError);
  }

  const videoAngleId = options.videoAngleId !== undefined ? options.videoAngleId : group.activeAngleId;
  const videoAngle = getMulticamAngle(group, videoAngleId);
  if (!videoAngle) {
    throw makeError(MULTICAM_SWITCH_REASONS.UNKNOWN_ANGLE, `unknown videoAngleId: ${String(videoAngleId)}`);
  }
  if (!videoAngle.active) {
    throw makeError(MULTICAM_SWITCH_REASONS.INACTIVE_ANGLE, `videoAngleId is inactive: ${String(videoAngleId)}`);
  }

  const audioFollowsVideo = options.audioFollowsVideo !== undefined ? options.audioFollowsVideo : true;
  if (typeof audioFollowsVideo !== 'boolean') {
    throw makeError(MULTICAM_SWITCH_REASONS.INVALID_STATE, 'audioFollowsVideo must be boolean', TypeError);
  }
  const audioAngleId = audioFollowsVideo
    ? videoAngleId
    : (options.audioAngleId !== undefined ? options.audioAngleId : videoAngleId);
  const audioAngle = getMulticamAngle(group, audioAngleId);
  if (!audioAngle) {
    throw makeError(MULTICAM_SWITCH_REASONS.UNKNOWN_ANGLE, `unknown audioAngleId: ${String(audioAngleId)}`);
  }
  if (!audioAngle.active) {
    throw makeError(MULTICAM_SWITCH_REASONS.INACTIVE_ANGLE, `audioAngleId is inactive: ${String(audioAngleId)}`);
  }

  const segments = options.segments !== undefined
    ? normalizeSegments(options.segments, duration, group)
    : initialSegments(duration, videoAngleId, audioAngleId);
  const cuts = options.cuts !== undefined ? normalizeCuts(options.cuts) : Object.freeze([]);
  const history = normalizeHistory(options.history, duration);

  return Object.freeze({
    version: MULTICAM_ANGLE_SWITCH_VERSION,
    group,
    duration,
    playhead,
    playing,
    videoAngleId,
    audioAngleId,
    audioFollowsVideo,
    segments,
    cuts,
    history,
  });
}

/** 현재 오디오에 실제로 쓰이는 앵글 id(영상 추종 또는 독립 선택). */
export function getEffectiveAudioAngleId(state) {
  return state.audioFollowsVideo ? state.videoAngleId : state.audioAngleId;
}

export function getMulticamSegments(state) {
  return state.segments;
}

/** 저장된 세그먼트에 오프셋을 적용한 클립 분할 계획(구간 목록)을 반환한다. */
export function buildMulticamClipPlan(state) {
  const plan = state.segments.map((seg, index) => {
    const videoOffset = getEffectiveAngleOffset(state.group, seg.angleId);
    const audioOffset = getEffectiveAngleOffset(state.group, seg.audioAngleId);
    return Object.freeze({
      index,
      start: seg.start,
      end: seg.end,
      duration: seg.end - seg.start,
      angleId: seg.angleId,
      sourceStart: seg.start + videoOffset,
      sourceEnd: seg.end + videoOffset,
      audioAngleId: seg.audioAngleId,
      audioSourceStart: seg.start + audioOffset,
      audioSourceEnd: seg.end + audioOffset,
    });
  });
  return Object.freeze(plan);
}

/* -------------------------------------------------------------------------- */
/* Segment splitting                                                          */
/* -------------------------------------------------------------------------- */

function splitSegments(segments, at, patch, duration) {
  if (segments.length === 0 || duration <= 0 || at >= duration) return segments;

  const index = segments.findIndex((seg) => seg.start <= at + EPS && at < seg.end - EPS);
  const foundIndex = index !== -1
    ? index
    : segments.findIndex((seg) => seg.start <= at && at < seg.end);
  if (foundIndex === -1) return segments;

  const seg = segments[foundIndex];
  const patched = (source, start, end) => Object.freeze({
    start,
    end,
    angleId: patch.angleId !== undefined ? patch.angleId : source.angleId,
    audioAngleId: patch.audioAngleId !== undefined ? patch.audioAngleId : source.audioAngleId,
  });

  const next = segments.slice();
  if (at <= seg.start + EPS) {
    next[foundIndex] = patched(seg, seg.start, seg.end);
  } else {
    next.splice(
      foundIndex,
      1,
      Object.freeze({ ...seg, end: at }),
      patched(seg, at, seg.end),
    );
  }

  const merged = [];
  for (const current of next) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      prev.angleId === current.angleId &&
      prev.audioAngleId === current.audioAngleId &&
      Math.abs(prev.end - current.start) <= EPS
    ) {
      merged[merged.length - 1] = Object.freeze({
        start: prev.start,
        end: current.end,
        angleId: prev.angleId,
        audioAngleId: prev.audioAngleId,
      });
    } else {
      merged.push(current);
    }
  }
  return Object.freeze(merged);
}

function nextCutId(cuts) {
  let n = cuts.length + 1;
  const used = new Set(cuts.map((cut) => cut.id));
  while (used.has(`cut-${n}`)) n += 1;
  return `cut-${n}`;
}

function validateStateShape(state) {
  return isPlainObject(state) && isPlainObject(state.group) && Array.isArray(state.segments) &&
    isPlainObject(state.history) && Array.isArray(state.history.past) && Array.isArray(state.history.future);
}

/* -------------------------------------------------------------------------- */
/* Switching                                                                  */
/* -------------------------------------------------------------------------- */

function validateAt(at, duration) {
  if (!isFiniteNumber(at)) {
    return { ok: false, reason: MULTICAM_SWITCH_REASONS.INVALID_TIME, message: 'time must be a finite number' };
  }
  if (at < 0) {
    return { ok: false, reason: MULTICAM_SWITCH_REASONS.NEGATIVE_TIME, message: 'time must be >= 0' };
  }
  if (at > duration + EPS) {
    return { ok: false, reason: MULTICAM_SWITCH_REASONS.TIME_OUT_OF_RANGE, message: `time ${at} exceeds duration ${duration}` };
  }
  return { ok: true, at: Math.min(at, duration) };
}

/**
 * 재생 중이면 `at` 지점에서 세그먼트를 분할하고 컷을 기록한다.
 * 같은 앵글 재선택은 상태 참조 그대로 `status: 'noop'`.
 */
export function switchMulticamAngle(state, angleId, options = {}) {
  if (!validateStateShape(state)) {
    return blocked(state, MULTICAM_SWITCH_REASONS.INVALID_STATE, 'invalid multicam state');
  }
  if (!isPlainObject(options)) {
    return blocked(state, MULTICAM_SWITCH_REASONS.INVALID_COMMAND, 'options must be a plain object');
  }
  const target = options.target !== undefined ? options.target : MULTICAM_SWITCH_TARGETS.VIDEO;
  if (!TARGET_VALUES.has(target)) {
    return blocked(state, MULTICAM_SWITCH_REASONS.INVALID_TARGET, `unknown target: ${String(target)}`);
  }
  const angle = getMulticamAngle(state.group, angleId);
  if (!angle) {
    return blocked(state, MULTICAM_SWITCH_REASONS.UNKNOWN_ANGLE, `unknown angle: ${String(angleId)}`);
  }
  if (!angle.active) {
    return blocked(state, MULTICAM_SWITCH_REASONS.INACTIVE_ANGLE, `angle is inactive: ${String(angleId)}`);
  }

  const atInput = options.at !== undefined ? options.at : state.playhead;
  const atCheck = validateAt(atInput, state.duration);
  if (!atCheck.ok) return blocked(state, atCheck.reason, atCheck.message);
  const at = atCheck.at;

  const playing = options.playing !== undefined ? options.playing : state.playing;
  if (typeof playing !== 'boolean') {
    return blocked(state, MULTICAM_SWITCH_REASONS.INVALID_COMMAND, 'playing must be boolean');
  }

  let nextVideo = state.videoAngleId;
  let nextAudio = state.audioAngleId;
  let nextFollow = state.audioFollowsVideo;

  if (target === MULTICAM_SWITCH_TARGETS.VIDEO || target === MULTICAM_SWITCH_TARGETS.BOTH) {
    nextVideo = angleId;
    if (target === MULTICAM_SWITCH_TARGETS.VIDEO && nextFollow) nextAudio = angleId;
  }
  if (target === MULTICAM_SWITCH_TARGETS.AUDIO) {
    nextAudio = angleId;
    nextFollow = false;
  }
  if (target === MULTICAM_SWITCH_TARGETS.BOTH) {
    nextAudio = angleId;
  }

  const changed = nextVideo !== state.videoAngleId ||
    nextAudio !== state.audioAngleId ||
    nextFollow !== state.audioFollowsVideo;

  if (!changed) {
    return Object.freeze({
      ok: true,
      status: 'noop',
      reason: MULTICAM_SWITCH_REASONS.SAME_ANGLE,
      message: `angle already selected: ${String(angleId)}`,
      state,
      cut: null,
      plan: buildMulticamClipPlan(state),
    });
  }

  const nextSegments = playing
    ? splitSegments(state.segments, at, { angleId: nextVideo, audioAngleId: nextAudio }, state.duration)
    : state.segments;

  let cut = null;
  let nextCuts = state.cuts;
  if (playing) {
    const videoOffset = getEffectiveAngleOffset(state.group, nextVideo);
    const audioOffset = getEffectiveAngleOffset(state.group, nextAudio);
    cut = Object.freeze({
      id: nextCutId(state.cuts),
      at,
      kind: target,
      playing: true,
      fromAngleId: state.videoAngleId,
      toAngleId: nextVideo,
      fromAudioAngleId: getEffectiveAudioAngleId(state),
      toAudioAngleId: nextAudio,
      sourceTime: at + videoOffset,
      audioSourceTime: at + audioOffset,
    });
    nextCuts = Object.freeze([...state.cuts, cut]);
  }

  const baseOptions = {
    duration: state.duration,
    playhead: state.playhead,
    playing: state.playing,
    videoAngleId: nextVideo,
    audioAngleId: nextAudio,
    audioFollowsVideo: nextFollow,
    segments: nextSegments,
    cuts: nextCuts,
  };
  const afterState = createMulticamAngleState(state.group, baseOptions);
  const entry = Object.freeze({
    type: 'switchAngle',
    target,
    angleId,
    at,
    playing,
    before: snapshotFromState(state),
    after: snapshotFromState(afterState),
  });
  const nextState = createMulticamAngleState(state.group, {
    ...baseOptions,
    history: { past: [...state.history.past, entry], future: [] },
  });

  return Object.freeze({
    ok: true,
    status: 'applied',
    reason: null,
    message: null,
    state: nextState,
    cut,
    plan: buildMulticamClipPlan(nextState),
  });
}

/** 영상 앵글 전환. */
export function switchMulticamVideoAngle(state, angleId, options = {}) {
  return switchMulticamAngle(state, angleId, { ...options, target: MULTICAM_SWITCH_TARGETS.VIDEO });
}

/** 오디오 앵글 독립 전환(영상 앵글은 유지). */
export function switchMulticamAudioAngle(state, angleId, options = {}) {
  return switchMulticamAngle(state, angleId, { ...options, target: MULTICAM_SWITCH_TARGETS.AUDIO });
}

/** 오디오가 영상 앵글을 따라갈지 설정한다. true로 바꾸면 현재 영상 앵글로 맞춘다. */
export function setMulticamAudioFollow(state, follow) {
  if (!validateStateShape(state)) {
    return blocked(state, MULTICAM_SWITCH_REASONS.INVALID_STATE, 'invalid multicam state');
  }
  if (typeof follow !== 'boolean') {
    return blocked(state, MULTICAM_SWITCH_REASONS.INVALID_COMMAND, 'follow must be boolean');
  }
  const nextAudio = follow ? state.videoAngleId : state.audioAngleId;
  if (follow === state.audioFollowsVideo && nextAudio === state.audioAngleId) {
    return Object.freeze({
      ok: true,
      status: 'noop',
      reason: MULTICAM_SWITCH_REASONS.SAME_ANGLE,
      message: 'audio follow unchanged',
      state,
      cut: null,
      plan: buildMulticamClipPlan(state),
    });
  }
  const nextSegments = follow && state.playing
    ? splitSegments(
      state.segments,
      state.playhead,
      { angleId: state.videoAngleId, audioAngleId: state.videoAngleId },
      state.duration,
    )
    : state.segments;
  const baseOptions = {
    duration: state.duration,
    playhead: state.playhead,
    playing: state.playing,
    videoAngleId: state.videoAngleId,
    audioAngleId: nextAudio,
    audioFollowsVideo: follow,
    segments: nextSegments,
    cuts: state.cuts,
  };
  const afterState = createMulticamAngleState(state.group, baseOptions);
  const entry = Object.freeze({
    type: 'setAudioFollow',
    follow,
    before: snapshotFromState(state),
    after: snapshotFromState(afterState),
  });
  const nextState = createMulticamAngleState(state.group, {
    ...baseOptions,
    history: { past: [...state.history.past, entry], future: [] },
  });
  return Object.freeze({
    ok: true,
    status: 'applied',
    reason: null,
    message: null,
    state: nextState,
    cut: null,
    plan: buildMulticamClipPlan(nextState),
  });
}

/* -------------------------------------------------------------------------- */
/* Undo / redo                                                                */
/* -------------------------------------------------------------------------- */

export function canUndoMulticamSwitch(state) {
  return validateStateShape(state) && state.history.past.length > 0;
}

export function canRedoMulticamSwitch(state) {
  return validateStateShape(state) && state.history.future.length > 0;
}

export function getMulticamSwitchHistory(state) {
  if (!validateStateShape(state)) {
    return Object.freeze({ past: Object.freeze([]), future: Object.freeze([]) });
  }
  return Object.freeze({
    past: state.history.past,
    future: state.history.future,
  });
}

export function undoMulticamSwitch(state) {
  if (!validateStateShape(state)) {
    return blocked(state, MULTICAM_SWITCH_REASONS.INVALID_STATE, 'invalid multicam state');
  }
  if (state.history.past.length === 0) {
    return blocked(state, MULTICAM_SWITCH_REASONS.NOTHING_TO_UNDO, 'nothing to undo');
  }
  const entry = state.history.past[state.history.past.length - 1];
  const snapshot = entry.before;
  const past = state.history.past.slice(0, -1);
  const future = [...state.history.future, entry];
  const nextState = createMulticamAngleState(snapshot.group, {
    duration: state.duration,
    playhead: state.playhead,
    playing: state.playing,
    videoAngleId: snapshot.videoAngleId,
    audioAngleId: snapshot.audioAngleId,
    audioFollowsVideo: snapshot.audioFollowsVideo,
    segments: snapshot.segments,
    cuts: snapshot.cuts,
    history: { past, future },
  });
  return Object.freeze({
    ok: true,
    status: 'undone',
    reason: null,
    message: null,
    state: nextState,
    cut: null,
    plan: buildMulticamClipPlan(nextState),
  });
}

export function redoMulticamSwitch(state) {
  if (!validateStateShape(state)) {
    return blocked(state, MULTICAM_SWITCH_REASONS.INVALID_STATE, 'invalid multicam state');
  }
  if (state.history.future.length === 0) {
    return blocked(state, MULTICAM_SWITCH_REASONS.NOTHING_TO_REDO, 'nothing to redo');
  }
  const entry = state.history.future[state.history.future.length - 1];
  const snapshot = entry.after;
  const future = state.history.future.slice(0, -1);
  const past = [...state.history.past, entry];
  const nextState = createMulticamAngleState(snapshot.group, {
    duration: state.duration,
    playhead: state.playhead,
    playing: state.playing,
    videoAngleId: snapshot.videoAngleId,
    audioAngleId: snapshot.audioAngleId,
    audioFollowsVideo: snapshot.audioFollowsVideo,
    segments: snapshot.segments,
    cuts: snapshot.cuts,
    history: { past, future },
  });
  return Object.freeze({
    ok: true,
    status: 'redone',
    reason: null,
    message: null,
    state: nextState,
    cut: null,
    plan: buildMulticamClipPlan(nextState),
  });
}

/* -------------------------------------------------------------------------- */
/* Angle add/remove on state (active angle reconciliation)                    */
/* -------------------------------------------------------------------------- */

function mergeAdjacentSegments(segments) {
  const merged = [];
  for (const current of segments) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      prev.angleId === current.angleId &&
      prev.audioAngleId === current.audioAngleId &&
      Math.abs(prev.end - current.start) <= EPS
    ) {
      merged[merged.length - 1] = Object.freeze({
        start: prev.start,
        end: current.end,
        angleId: prev.angleId,
        audioAngleId: prev.audioAngleId,
      });
    } else {
      merged.push(current);
    }
  }
  return Object.freeze(merged);
}

function replaceStateGroup(state, nextGroup, fallbackVideoId, fallbackAudioId) {
  const videoAngleId = getMulticamAngle(nextGroup, state.videoAngleId)
    ? state.videoAngleId
    : fallbackVideoId;
  let audioFollowsVideo = state.audioFollowsVideo;
  let audioAngleId;
  if (audioFollowsVideo) {
    audioAngleId = videoAngleId;
  } else {
    audioAngleId = getMulticamAngle(nextGroup, state.audioAngleId)
      ? state.audioAngleId
      : fallbackAudioId;
  }
  if (!getMulticamAngle(nextGroup, audioAngleId)?.active) {
    audioAngleId = nextGroup.activeAngleId;
  }
  const segments = mergeAdjacentSegments(state.segments.map((seg) => Object.freeze({
    start: seg.start,
    end: seg.end,
    angleId: getMulticamAngle(nextGroup, seg.angleId) ? seg.angleId : videoAngleId,
    audioAngleId: getMulticamAngle(nextGroup, seg.audioAngleId) ? seg.audioAngleId : audioAngleId,
  })));
  const baseOptions = {
    duration: state.duration,
    playhead: state.playhead,
    playing: state.playing,
    videoAngleId,
    audioAngleId,
    audioFollowsVideo,
    segments,
    cuts: state.cuts,
  };
  const afterState = createMulticamAngleState(nextGroup, baseOptions);
  return { baseOptions, afterState };
}

function applyGroupChange(state, nextGroup, entryFields) {
  const { baseOptions, afterState } = replaceStateGroup(
    state,
    nextGroup,
    nextGroup.activeAngleId,
    nextGroup.activeAngleId,
  );
  const entry = Object.freeze({
    ...entryFields,
    before: snapshotFromState(state),
    after: snapshotFromState(afterState),
  });
  const nextState = createMulticamAngleState(nextGroup, {
    ...baseOptions,
    history: { past: [...state.history.past, entry], future: [] },
  });
  return Object.freeze({
    ok: true,
    status: 'applied',
    reason: null,
    message: null,
    state: nextState,
    cut: null,
    plan: buildMulticamClipPlan(nextState),
  });
}

/* -------------------------------------------------------------------------- */
/* AI / API command + recipe                                                  */
/* -------------------------------------------------------------------------- */

/**
 * UI와 동일한 순수 전이를 명령 객체로 실행한다.
 * type이 없으면 `angleId`는 switchAngle, `follow`는 setAudioFollow로 추론한다.
 */
export function executeMulticamAngleCommand(state, command) {
  if (!validateStateShape(state)) {
    return blocked(state, MULTICAM_SWITCH_REASONS.INVALID_STATE, 'invalid multicam state');
  }
  if (!isPlainObject(command)) {
    return blocked(state, MULTICAM_SWITCH_REASONS.INVALID_COMMAND, 'command must be a plain object');
  }

  let type = command.type;
  if (type === undefined) {
    if (command.follow !== undefined) type = 'setAudioFollow';
    else if (command.angleId !== undefined) type = 'switchAngle';
  }

  switch (type) {
    case 'switchAngle': {
      if (!isNonEmptyString(command.angleId)) {
        return blocked(state, MULTICAM_SWITCH_REASONS.INVALID_COMMAND, 'angleId is required');
      }
      return switchMulticamAngle(state, command.angleId, {
        at: command.at,
        playing: command.playing,
        target: command.target,
      });
    }
    case 'switchVideoAngle': {
      if (!isNonEmptyString(command.angleId)) {
        return blocked(state, MULTICAM_SWITCH_REASONS.INVALID_COMMAND, 'angleId is required');
      }
      return switchMulticamVideoAngle(state, command.angleId, {
        at: command.at,
        playing: command.playing,
      });
    }
    case 'switchAudioAngle': {
      if (!isNonEmptyString(command.angleId)) {
        return blocked(state, MULTICAM_SWITCH_REASONS.INVALID_COMMAND, 'angleId is required');
      }
      return switchMulticamAudioAngle(state, command.angleId, {
        at: command.at,
        playing: command.playing,
      });
    }
    case 'setAudioFollow': {
      if (typeof command.follow !== 'boolean') {
        return blocked(state, MULTICAM_SWITCH_REASONS.INVALID_COMMAND, 'follow must be boolean');
      }
      return setMulticamAudioFollow(state, command.follow);
    }
    case 'addAngle': {
      try {
        const nextGroup = addMulticamAngle(state.group, command.angle);
        return applyGroupChange(state, nextGroup, { type: 'addAngle', angleId: command.angle?.id });
      } catch (error) {
        return blocked(state, error.code ?? MULTICAM_SWITCH_REASONS.INVALID_ANGLE, error.message);
      }
    }
    case 'removeAngle': {
      if (!isNonEmptyString(command.angleId)) {
        return blocked(state, MULTICAM_SWITCH_REASONS.INVALID_COMMAND, 'angleId is required');
      }
      try {
        const nextGroup = removeMulticamAngle(state.group, command.angleId);
        return applyGroupChange(state, nextGroup, { type: 'removeAngle', angleId: command.angleId });
      } catch (error) {
        return blocked(state, error.code ?? MULTICAM_SWITCH_REASONS.UNKNOWN_ANGLE, error.message);
      }
    }
    case 'undo':
      return undoMulticamSwitch(state);
    case 'redo':
      return redoMulticamSwitch(state);
    default:
      return blocked(state, MULTICAM_SWITCH_REASONS.UNKNOWN_COMMAND, `unknown command: ${String(type)}`);
  }
}

/** 명령 목록을 순서대로 실행한다. 차단되면 그 지점에서 멈춘다. */
export function runMulticamAngleRecipe(state, steps) {
  if (!Array.isArray(steps)) {
    return Object.freeze({
      ok: false,
      status: 'blocked',
      reason: MULTICAM_SWITCH_REASONS.INVALID_RECIPE,
      state,
      results: Object.freeze([]),
      failedAt: 0,
    });
  }
  let current = state;
  const results = [];
  for (let index = 0; index < steps.length; index += 1) {
    const result = executeMulticamAngleCommand(current, steps[index]);
    results.push(result);
    if (!result.ok) {
      return Object.freeze({
        ok: false,
        status: 'blocked',
        reason: result.reason,
        state: current,
        results: Object.freeze(results),
        failedAt: index,
      });
    }
    current = result.state;
  }
  return Object.freeze({
    ok: true,
    status: 'applied',
    reason: null,
    state: current,
    results: Object.freeze(results),
    failedAt: null,
  });
}

/* -------------------------------------------------------------------------- */
/* Serialization                                                              */
/* -------------------------------------------------------------------------- */

/** 프로젝트 저장용 그룹 직렬화. */
export function serializeMulticamAngleGroup(group) {
  const normalized = createMulticamAngleGroup(group);
  return JSON.stringify({
    version: MULTICAM_ANGLE_SWITCH_VERSION,
    id: normalized.id,
    baseOffset: normalized.baseOffset,
    angles: normalized.angles,
    activeAngleId: normalized.activeAngleId,
  });
}

/** 저장된 그룹 복원. 손상 입력은 null. */
export function deserializeMulticamAngleGroup(input) {
  let raw = input;
  if (typeof input === 'string') {
    try {
      raw = JSON.parse(input);
    } catch {
      return null;
    }
  }
  if (!isPlainObject(raw)) return null;
  if (raw.version !== undefined && raw.version !== MULTICAM_ANGLE_SWITCH_VERSION) return null;
  try {
    return createMulticamAngleGroup(raw);
  } catch {
    return null;
  }
}

/** 프로젝트 저장용 상태 직렬화(그룹·세그먼트·컷·이력 포함). */
export function serializeMulticamAngleState(state) {
  if (!validateStateShape(state)) {
    throw makeError(MULTICAM_SWITCH_REASONS.INVALID_STATE, 'invalid multicam state', TypeError);
  }
  const normalized = createMulticamAngleState(state.group, {
    duration: state.duration,
    playhead: state.playhead,
    playing: state.playing,
    videoAngleId: state.videoAngleId,
    audioAngleId: state.audioAngleId,
    audioFollowsVideo: state.audioFollowsVideo,
    segments: state.segments,
    cuts: state.cuts,
    history: state.history,
  });
  return JSON.stringify({
    version: MULTICAM_ANGLE_SWITCH_VERSION,
    group: normalized.group,
    duration: normalized.duration,
    playhead: normalized.playhead,
    playing: normalized.playing,
    videoAngleId: normalized.videoAngleId,
    audioAngleId: normalized.audioAngleId,
    audioFollowsVideo: normalized.audioFollowsVideo,
    segments: normalized.segments,
    cuts: normalized.cuts,
    history: normalized.history,
  });
}

/** 저장된 상태 복원. JSON 문자열/객체 모두 허용, 손상 입력은 null. */
export function deserializeMulticamAngleState(input) {
  let raw = input;
  if (typeof input === 'string') {
    try {
      raw = JSON.parse(input);
    } catch {
      return null;
    }
  }
  if (!isPlainObject(raw)) return null;
  if (raw.version !== MULTICAM_ANGLE_SWITCH_VERSION) return null;
  try {
    return createMulticamAngleState(raw.group, {
      duration: raw.duration,
      playhead: raw.playhead,
      playing: raw.playing,
      videoAngleId: raw.videoAngleId,
      audioAngleId: raw.audioAngleId,
      audioFollowsVideo: raw.audioFollowsVideo,
      segments: raw.segments,
      cuts: raw.cuts,
      history: raw.history,
    });
  } catch {
    return null;
  }
}
