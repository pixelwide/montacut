// 몬타컷 키프레임 편집 UI 순수 모듈 (의존성 없는 ESM, DOM 비의존)
//
// 키프레임 편집 화면 동작을 DOM 없이 순수 함수/데이터로 제공한다.
//  - 속성별 키프레임 트랙 모델: 시간순 정렬, 중복 시간 병합, 클립 범위/속성 범위 클램프
//  - 보간 산출: linear / easeIn / easeOut / easeInOut / step / bezier, 구간 밖 값 유지,
//    베지어 핸들 정규화(cubic-bezier)
//  - 편집 계획: 선택·이동(스냅: 플레이헤드·클립 경계·다른 키프레임)·삭제·복제
//    (계획만 생성하고 실제 반영은 호출부 몫; nextTrack 미리보기 제공)
//  - 그래프 에디터 표시 상태: 값/시간 범위 자동 맞춤, 좌표 변환, 핸들 표시 여부
//
// 입력 객체는 절대 변경하지 않으며, 같은 입력은 항상 같은 결과를 낸다.
// DOM/파일/네트워크/환경 변수에 접근하지 않으므로 AI가 API로 직접 호출할 수 있다.

export const KEYFRAME_PROPERTIES = Object.freeze({
  x: Object.freeze({
    key: 'x', label: '위치 X', unit: 'px',
    min: -10000, max: 10000, default: 0, step: 1, decimals: 2,
  }),
  y: Object.freeze({
    key: 'y', label: '위치 Y', unit: 'px',
    min: -10000, max: 10000, default: 0, step: 1, decimals: 2,
  }),
  width: Object.freeze({
    key: 'width', label: '너비', unit: 'px',
    min: 1, max: 10000, default: 100, step: 1, decimals: 2,
  }),
  height: Object.freeze({
    key: 'height', label: '높이', unit: 'px',
    min: 1, max: 10000, default: 100, step: 1, decimals: 2,
  }),
  rotation: Object.freeze({
    key: 'rotation', label: '회전', unit: '°',
    min: -360, max: 360, default: 0, step: 1, decimals: 2,
  }),
  opacity: Object.freeze({
    key: 'opacity', label: '불투명도', unit: '%',
    min: 0, max: 100, default: 100, step: 1, decimals: 1,
  }),
  volume: Object.freeze({
    key: 'volume', label: '볼륨', unit: '%',
    min: 0, max: 200, default: 100, step: 1, decimals: 1,
  }),
});

export const KEYFRAME_PROPERTY_KEYS = Object.freeze(Object.keys(KEYFRAME_PROPERTIES));

export const INTERPOLATION_TYPES = Object.freeze([
  'linear',
  'easeIn',
  'easeOut',
  'easeInOut',
  'step',
  'bezier',
]);

export const SNAP_TARGET_TYPES = Object.freeze({
  PLAYHEAD: 'playhead',
  CLIP_START: 'clipStart',
  CLIP_END: 'clipEnd',
  KEYFRAME: 'keyframe',
  CUSTOM: 'custom',
});

const DEFAULT_INTERPOLATION = 'linear';
const DEFAULT_EPSILON = 1e-6;
const DEFAULT_SNAP_THRESHOLD = 0.05;
const DEFAULT_DUPLICATE_OFFSET = 0.1;
const DEFAULT_MIN_TIME_SPAN = 0.1;
const DEFAULT_MIN_VALUE_SPAN = 1;
const DEFAULT_VALUE_PADDING_RATIO = 0.1;
const DEFAULT_HANDLE_DECIMALS = 6;
const PIXEL_DECIMALS = 4;

const LEVEL_RANK = { '오류': 0, '경고': 1 };

const INTERPOLATION_ALIASES = Object.freeze({
  linear: 'linear',
  easein: 'easeIn',
  'ease-in': 'easeIn',
  ease_in: 'easeIn',
  easeout: 'easeOut',
  'ease-out': 'easeOut',
  ease_out: 'easeOut',
  easeinout: 'easeInOut',
  'ease-in-out': 'easeInOut',
  ease_in_out: 'easeInOut',
  step: 'step',
  stepstart: 'step',
  'step-start': 'step',
  hold: 'step',
  bezier: 'bezier',
  cubicbezier: 'bezier',
  'cubic-bezier': 'bezier',
});

const SNAP_PRIORITY = {
  [SNAP_TARGET_TYPES.PLAYHEAD]: 0,
  [SNAP_TARGET_TYPES.CLIP_START]: 1,
  [SNAP_TARGET_TYPES.CLIP_END]: 2,
  [SNAP_TARGET_TYPES.KEYFRAME]: 3,
  [SNAP_TARGET_TYPES.CUSTOM]: 4,
};

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isPlainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isValidId = (v) =>
  (typeof v === 'string' && v.length > 0) || (typeof v === 'number' && Number.isFinite(v));
const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function normalizeZero(v) {
  return Object.is(v, -0) ? 0 : v;
}

function roundTo(v, decimals) {
  if (!isNum(v)) return v;
  const factor = 10 ** decimals;
  const rounded = Math.round((v + (v >= 0 ? 1 : -1) * Number.EPSILON) * factor) / factor;
  return normalizeZero(rounded);
}

function makeIssue(level, code, message, extra = {}) {
  return { level, code, message, ...extra };
}

function sortIssues(issues) {
  return [...issues].sort(
    (a, b) =>
      (LEVEL_RANK[a.level] ?? 9) - (LEVEL_RANK[b.level] ?? 9) ||
      cmpStr(a.code, b.code) ||
      cmpStr(String(a.keyframeId ?? ''), String(b.keyframeId ?? '')) ||
      cmpStr(a.message, b.message)
  );
}

function reasonCodesOf(issues) {
  const seen = [];
  for (const issue of issues) {
    if (!seen.includes(issue.code)) seen.push(issue.code);
  }
  return seen;
}

function cloneEasing(easing) {
  if (!isPlainObject(easing)) return null;
  return {
    x1: easing.x1,
    y1: easing.y1,
    x2: easing.x2,
    y2: easing.y2,
  };
}

function cloneKeyframe(kf) {
  return {
    id: kf.id,
    time: kf.time,
    value: kf.value,
    interpolation: kf.interpolation,
    easing: cloneEasing(kf.easing),
  };
}

// ---------------------------------------------------------------------------
// 속성 정의 / 클립 범위
// ---------------------------------------------------------------------------

export function getKeyframeProperty(key) {
  if (typeof key !== 'string') return null;
  return hasOwn(KEYFRAME_PROPERTIES, key) ? KEYFRAME_PROPERTIES[key] : null;
}

/**
 * 클립 범위 정규화. { start, end }, { start, duration }, [start, end], duration(숫자) 허용.
 * 반환: { ok, clipRange: { start, end } | null, code, message }
 */
export function normalizeClipRange(input) {
  if (input === null || input === undefined) {
    return { ok: true, clipRange: null, code: null, message: null };
  }
  let start;
  let end;
  if (isNum(input)) {
    start = 0;
    end = input;
  } else if (Array.isArray(input) && input.length >= 2) {
    start = input[0];
    end = input[1];
  } else if (isPlainObject(input)) {
    if (hasOwn(input, 'start') && hasOwn(input, 'end')) {
      start = input.start;
      end = input.end;
    } else if (hasOwn(input, 'start') && hasOwn(input, 'duration')) {
      start = input.start;
      if (isNum(start) && isNum(input.duration)) end = start + input.duration;
    } else if (hasOwn(input, 'duration')) {
      start = 0;
      end = input.duration;
    }
  }
  if (!isNum(start) || !isNum(end) || end < start) {
    return {
      ok: false,
      clipRange: null,
      code: '잘못된_클립_범위',
      message: '클립 범위는 start <= end 인 유한한 숫자여야 합니다.',
    };
  }
  return {
    ok: true,
    clipRange: { start: normalizeZero(start), end: normalizeZero(end) },
    code: null,
    message: null,
  };
}

// ---------------------------------------------------------------------------
// 보간 / 베지어
// ---------------------------------------------------------------------------

export function normalizeInterpolation(value, fallback = DEFAULT_INTERPOLATION) {
  if (typeof value !== 'string') return { interpolation: fallback, known: false };
  const key = value.trim().toLowerCase().replace(/\s+/g, '');
  if (hasOwn(INTERPOLATION_ALIASES, key)) {
    return { interpolation: INTERPOLATION_ALIASES[key], known: true };
  }
  return { interpolation: fallback, known: false };
}

/**
 * 베지어 핸들 정규화.
 * 입력: { x1, y1, x2, y2 } 또는 [x1, y1, x2, y2].
 * - 누락/비유한 값은 선형 기본값(0,0,1,1)으로 대체
 * - x 핸들은 0..1로 클램프, x1 > x2 이면 두 제어점을 맞바꿔 x 단조성 보장
 * - y 핸들은 -4..4로 클램프(오버슈트 허용), 6자리 소수로 결정적 반올림
 * 반환: { x1, y1, x2, y2 } (동결된 새 객체)
 */
export function normalizeBezierHandles(handles, options = {}) {
  const decimals = Number.isInteger(options.decimals) && options.decimals >= 0
    ? options.decimals
    : DEFAULT_HANDLE_DECIMALS;
  const yLimit = isNum(options.yLimit) && options.yLimit > 0 ? options.yLimit : 4;
  let x1 = 0;
  let y1 = 0;
  let x2 = 1;
  let y2 = 1;
  const raw = Array.isArray(handles)
    ? { x1: handles[0], y1: handles[1], x2: handles[2], y2: handles[3] }
    : isPlainObject(handles)
      ? handles
      : null;
  if (raw) {
    if (isNum(raw.x1)) x1 = raw.x1;
    if (isNum(raw.y1)) y1 = raw.y1;
    if (isNum(raw.x2)) x2 = raw.x2;
    if (isNum(raw.y2)) y2 = raw.y2;
  }
  x1 = clamp(x1, 0, 1);
  x2 = clamp(x2, 0, 1);
  if (x1 > x2) {
    const tx = x1;
    const ty = y1;
    x1 = x2;
    y1 = y2;
    x2 = tx;
    y2 = ty;
  }
  y1 = clamp(y1, -yLimit, yLimit);
  y2 = clamp(y2, -yLimit, yLimit);
  return Object.freeze({
    x1: normalizeZero(roundTo(x1, decimals)),
    y1: normalizeZero(roundTo(y1, decimals)),
    x2: normalizeZero(roundTo(x2, decimals)),
    y2: normalizeZero(roundTo(y2, decimals)),
  });
}

function cubicBezierAt(u, p1, p2) {
  const inv = 1 - u;
  return 3 * inv * inv * u * p1 + 3 * inv * u * u * p2 + u * u * u;
}

/**
 * cubic-bezier(x1,y1,x2,y2) 곡선의 y(t) 계산. t는 0..1로 클램프.
 * x(u)=t 를 이분법으로 풀어 u를 구한 뒤 y(u)를 반환한다.
 */
export function cubicBezierEasing(handles, t) {
  const h = normalizeBezierHandles(handles);
  if (!isNum(t)) return NaN;
  const x = clamp(t, 0, 1);
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  // 선형 핸들이면 계산 없이 x 반환
  if (h.x1 === h.y1 && h.x2 === h.y2) return x;
  let lo = 0;
  let hi = 1;
  let u = x;
  for (let i = 0; i < 48; i += 1) {
    u = (lo + hi) / 2;
    const cx = cubicBezierAt(u, h.x1, h.x2);
    if (cx < x) lo = u;
    else hi = u;
  }
  const y = cubicBezierAt((lo + hi) / 2, h.y1, h.y2);
  return normalizeZero(clamp(y, -8, 9));
}

/**
 * 이징 진행률(0..1) 산출. t는 0..1로 클램프.
 * - linear: t
 * - easeIn: t^2, easeOut: 1-(1-t)^2, easeInOut: 2차 대칭 곡선
 * - step: 0 (다음 키프레임 전까지 시작값 유지)
 * - bezier: cubicBezierEasing(handles, t)
 */
export function applyEasing(interpolation, t, handles) {
  if (!isNum(t)) return NaN;
  const x = clamp(t, 0, 1);
  const kind = normalizeInterpolation(interpolation).interpolation;
  switch (kind) {
    case 'linear':
      return x;
    case 'easeIn':
      return x * x;
    case 'easeOut':
      return 1 - (1 - x) * (1 - x);
    case 'easeInOut':
      return x < 0.5 ? 2 * x * x : 1 - ((-2 * x + 2) ** 2) / 2;
    case 'step':
      return 0;
    case 'bezier':
      return cubicBezierEasing(handles, x);
    default:
      return x;
  }
}

// ---------------------------------------------------------------------------
// 트랙 모델 정규화
// ---------------------------------------------------------------------------

/**
 * 키프레임 트랙 정규화.
 * track: { property, keyframes: [{ id?, time, value, interpolation?, easing? }] }
 * options: { clipRange?, epsilon?, clampValues?, defaultInterpolation?, property? }
 * 반환: { ok, status, track, issues, reasonCodes, stats }
 * - 시간/값 비유한 키프레임은 오류로 제외(drop)
 * - 시간은 클립 범위로, 값은 속성 범위로 클램프(경고 기록)
 * - 시간순 안정 정렬 후 epsilon 이내 중복 시간은 나중 입력이 이김(병합, 경고 기록)
 * - 누락/중복 id는 결정적으로 보정
 */
export function normalizeTrack(track, options = {}) {
  const issues = [];
  const epsilon = isNum(options.epsilon) && options.epsilon >= 0 ? options.epsilon : DEFAULT_EPSILON;
  const clampValues = options.clampValues !== false;

  if (!isPlainObject(track)) {
    issues.push(makeIssue('오류', '트랙_아님', '트랙은 객체여야 합니다.'));
    return {
      ok: false,
      status: '오류',
      track: { property: null, keyframes: [] },
      issues: sortIssues(issues),
      reasonCodes: reasonCodesOf(issues),
      stats: emptyTrackStats(),
    };
  }

  const propertyKey = track.property ?? options.property ?? null;
  const def = getKeyframeProperty(propertyKey);
  if (!def) {
    issues.push(makeIssue(
      '오류',
      '알수_없는_속성',
      `지원하지 않는 키프레임 속성입니다: ${String(propertyKey)}`
    ));
  }

  let clipRange = null;
  if (options.clipRange !== undefined && options.clipRange !== null) {
    const parsedClip = normalizeClipRange(options.clipRange);
    if (!parsedClip.ok) {
      issues.push(makeIssue('오류', parsedClip.code, parsedClip.message));
    } else {
      clipRange = parsedClip.clipRange;
    }
  }

  if (!Array.isArray(track.keyframes)) {
    issues.push(makeIssue('오류', '키프레임_목록_아님', 'keyframes는 배열이어야 합니다.'));
    return {
      ok: false,
      status: '오류',
      track: { property: propertyKey ?? null, keyframes: [] },
      issues: sortIssues(issues),
      reasonCodes: reasonCodesOf(issues),
      stats: emptyTrackStats(),
    };
  }

  const fallbackInterpolation =
    normalizeInterpolation(options.defaultInterpolation).interpolation || DEFAULT_INTERPOLATION;

  const stats = {
    inputCount: track.keyframes.length,
    outputCount: 0,
    droppedCount: 0,
    mergedCount: 0,
    clampedTimeCount: 0,
    clampedValueCount: 0,
    fixedIdCount: 0,
    sorted: false,
  };

  const usedIds = new Set();
  const rawKeyframes = [];

  for (let index = 0; index < track.keyframes.length; index += 1) {
    const entry = track.keyframes[index];
    if (!isPlainObject(entry)) {
      issues.push(makeIssue('오류', '잘못된_키프레임', `키프레임 #${index}가 객체가 아닙니다.`, { index }));
      stats.droppedCount += 1;
      continue;
    }
    if (!isNum(entry.time) || !isNum(entry.value)) {
      issues.push(makeIssue(
        '오류',
        '잘못된_키프레임',
        `키프레임 #${index}의 time/value가 유한한 숫자가 아닙니다.`,
        { index, keyframeId: isValidId(entry.id) ? entry.id : undefined }
      ));
      stats.droppedCount += 1;
      continue;
    }

    let time = entry.time;
    let clampedTime = false;
    if (clipRange) {
      const clamped = clamp(time, clipRange.start, clipRange.end);
      if (clamped !== time) {
        time = clamped;
        clampedTime = true;
        stats.clampedTimeCount += 1;
        issues.push(makeIssue(
          '경고',
          '시간_클램프',
          `키프레임 시간을 클립 범위(${clipRange.start}..${clipRange.end})로 클램프했습니다.`,
          { index, keyframeId: isValidId(entry.id) ? entry.id : undefined, from: entry.time, to: time }
        ));
      }
    }
    time = normalizeZero(time);

    let value = entry.value;
    let clampedValue = false;
    if (clampValues && def) {
      const clamped = clamp(value, def.min, def.max);
      if (clamped !== value) {
        value = clamped;
        clampedValue = true;
        stats.clampedValueCount += 1;
        issues.push(makeIssue(
          '경고',
          '값_클램프',
          `키프레임 값을 속성 범위(${def.min}..${def.max})로 클램프했습니다.`,
          { index, keyframeId: isValidId(entry.id) ? entry.id : undefined, from: entry.value, to: value }
        ));
      }
    }
    value = normalizeZero(value);

    const interp = normalizeInterpolation(entry.interpolation, fallbackInterpolation);
    if (entry.interpolation !== undefined && entry.interpolation !== null && !interp.known) {
      issues.push(makeIssue(
        '경고',
        '알수_없는_보간',
        `알 수 없는 보간 '${String(entry.interpolation)}'을 '${fallbackInterpolation}'으로 대체했습니다.`,
        { index, keyframeId: isValidId(entry.id) ? entry.id : undefined }
      ));
    }
    const interpolation = interp.interpolation;
    const easing = interpolation === 'bezier'
      ? normalizeBezierHandles(entry.easing ?? entry.handles)
      : null;

    // id 결정: 누락/중복 보정
    let id;
    if (isValidId(entry.id)) {
      id = entry.id;
      if (usedIds.has(id)) {
        let suffix = 2;
        let candidate = `${id}-${suffix}`;
        while (usedIds.has(candidate)) {
          suffix += 1;
          candidate = `${id}-${suffix}`;
        }
        id = candidate;
        stats.fixedIdCount += 1;
        issues.push(makeIssue(
          '경고',
          '중복_ID_보정',
          `중복 키프레임 id '${String(entry.id)}'을 '${String(id)}'으로 보정했습니다.`,
          { index, keyframeId: id }
        ));
      }
    } else {
      let suffix = index + 1;
      let candidate = `kf-${suffix}`;
      while (usedIds.has(candidate)) {
        suffix += 1;
        candidate = `kf-${suffix}`;
      }
      id = candidate;
      stats.fixedIdCount += 1;
      issues.push(makeIssue(
        '경고',
        '키프레임_ID_생성',
        `누락된 키프레임 id를 '${id}'으로 생성했습니다.`,
        { index, keyframeId: id }
      ));
    }
    usedIds.add(id);

    rawKeyframes.push({
      order: index,
      clampedTime,
      clampedValue,
      keyframe: { id, time, value, interpolation, easing },
    });
  }

  // 시간순 안정 정렬 (동일 시간은 원래 입력 순서 유지)
  const sortedEntries = [...rawKeyframes].sort(
    (a, b) => a.keyframe.time - b.keyframe.time || a.order - b.order
  );
  stats.sorted = sortedEntries.some((entry, i) => i > 0 && entry.order < sortedEntries[i - 1].order);

  // 중복 시간 병합: epsilon 이내면 나중 입력(정렬 후 뒤쪽)이 이김
  const merged = [];
  for (const entry of sortedEntries) {
    const prev = merged[merged.length - 1];
    if (prev && Math.abs(entry.keyframe.time - prev.keyframe.time) <= epsilon) {
      const winner = entry.keyframe;
      issues.push(makeIssue(
        '경고',
        '중복_시간_병합',
        `시간 ${winner.time}의 중복 키프레임을 병합했습니다(나중 키프레임 '${String(winner.id)}' 우선).`,
        { keyframeId: winner.id, mergedId: prev.keyframe.id, time: winner.time }
      ));
      merged[merged.length - 1] = { ...entry, keyframe: winner };
      stats.mergedCount += 1;
    } else {
      merged.push(entry);
    }
  }

  const keyframes = merged.map((entry) => entry.keyframe);
  stats.outputCount = keyframes.length;

  const sortedIssues = sortIssues(issues);
  const ok = sortedIssues.every((issue) => issue.level !== '오류');

  return {
    ok,
    status: ok ? '정규화_완료' : '오류',
    track: { property: propertyKey ?? null, keyframes },
    issues: sortedIssues,
    reasonCodes: reasonCodesOf(sortedIssues),
    stats,
  };
}

function emptyTrackStats() {
  return {
    inputCount: 0,
    outputCount: 0,
    droppedCount: 0,
    mergedCount: 0,
    clampedTimeCount: 0,
    clampedValueCount: 0,
    fixedIdCount: 0,
    sorted: false,
  };
}

// ---------------------------------------------------------------------------
// 보간 평가
// ---------------------------------------------------------------------------

/**
 * 트랙에서 특정 시간의 값 평가.
 * - 첫 키프레임 이전: 첫 값 유지, 마지막 키프레임 이후: 마지막 값 유지
 * - 키프레임과 정확히 같은 시간: 해당 키프레임 값
 * - 구간 보간은 시작 키프레임의 interpolation/easing 사용
 * 반환: { ok, value, property, empty, segment, issues, reasonCodes }
 */
export function evaluateTrack(track, time, options = {}) {
  const issues = [];
  if (!isNum(time)) {
    issues.push(makeIssue('오류', '잘못된_시간', '평가 시간은 유한한 숫자여야 합니다.'));
    return {
      ok: false,
      value: null,
      property: isPlainObject(track) ? track.property ?? null : null,
      empty: false,
      segment: null,
      issues: sortIssues(issues),
      reasonCodes: reasonCodesOf(issues),
    };
  }
  const normalized = normalizeTrack(track, options);
  issues.push(...normalized.issues);
  if (!normalized.ok) {
    return {
      ok: false,
      value: null,
      property: normalized.track.property,
      empty: normalized.track.keyframes.length === 0,
      segment: null,
      issues: sortIssues(issues),
      reasonCodes: reasonCodesOf(issues),
    };
  }
  const kfs = normalized.track.keyframes;
  const epsilon = isNum(options.epsilon) && options.epsilon >= 0 ? options.epsilon : DEFAULT_EPSILON;
  if (kfs.length === 0) {
    issues.push(makeIssue('경고', '빈_트랙', '키프레임이 없는 트랙입니다.'));
    return {
      ok: true,
      value: null,
      property: normalized.track.property,
      empty: true,
      segment: null,
      issues: sortIssues(issues),
      reasonCodes: reasonCodesOf(issues),
    };
  }

  const t = normalizeZero(time);
  const first = kfs[0];
  const last = kfs[kfs.length - 1];
  if (t < first.time - epsilon) {
    return {
      ok: true,
      value: first.value,
      property: normalized.track.property,
      empty: false,
      segment: null,
      issues: sortIssues(issues),
      reasonCodes: reasonCodesOf(issues),
    };
  }
  if (t > last.time + epsilon) {
    return {
      ok: true,
      value: last.value,
      property: normalized.track.property,
      empty: false,
      segment: null,
      issues: sortIssues(issues),
      reasonCodes: reasonCodesOf(issues),
    };
  }

  // t와 같거나 이전인 마지막 키프레임 찾기
  let index = 0;
  for (let i = 0; i < kfs.length; i += 1) {
    if (kfs[i].time <= t + epsilon) index = i;
    else break;
  }
  const from = kfs[index];
  if (index >= kfs.length - 1) {
    return {
      ok: true,
      value: from.value,
      property: normalized.track.property,
      empty: false,
      segment: null,
      issues: sortIssues(issues),
      reasonCodes: reasonCodesOf(issues),
    };
  }
  const to = kfs[index + 1];
  const span = to.time - from.time;
  const rawProgress = span > 0 ? clamp((t - from.time) / span, 0, 1) : 1;
  const interpolation = from.interpolation;
  const eased = applyEasing(interpolation, rawProgress, from.easing);
  const value = normalizeZero(from.value + (to.value - from.value) * eased);
  return {
    ok: true,
    value,
    property: normalized.track.property,
    empty: false,
    segment: {
      index,
      fromId: from.id,
      toId: to.id,
      interpolation,
      easing: from.easing ? { ...from.easing } : null,
      progress: rawProgress,
      easedProgress: eased,
      fromValue: from.value,
      toValue: to.value,
    },
    issues: sortIssues(issues),
    reasonCodes: reasonCodesOf(issues),
  };
}

// ---------------------------------------------------------------------------
// 선택 계획
// ---------------------------------------------------------------------------

function normalizeSelectionList(trackKeyframes, selection) {
  const raw = selection === null || selection === undefined
    ? []
    : Array.isArray(selection)
      ? selection
      : [selection];
  const requested = new Set(raw.filter(isValidId));
  const ordered = [];
  const missing = [];
  const found = new Set();
  for (const kf of trackKeyframes) {
    if (requested.has(kf.id)) {
      ordered.push(kf.id);
      found.add(kf.id);
    }
  }
  for (const id of requested) {
    if (!found.has(id)) missing.push(id);
  }
  return { selection: ordered, missing };
}

/**
 * 키프레임 선택 변경 계획.
 * action: { type: 'replace'|'add'|'toggle'|'remove'|'clear'|'all'|'range'|'invert', ids?, startTime?, endTime? }
 * 반환: { ok, status, issues, reasonCodes, selection, previousSelection, added, removed, changed }
 */
export function planSelectionChange(track, currentSelection, action, options = {}) {
  const issues = [];
  const normalized = normalizeTrack(track, options);
  issues.push(...normalized.issues);
  if (!normalized.ok) {
    return {
      ok: false,
      status: '오류',
      issues: sortIssues(issues),
      reasonCodes: reasonCodesOf(issues),
      selection: [],
      previousSelection: [],
      added: [],
      removed: [],
      changed: false,
    };
  }
  const kfs = normalized.track.keyframes;
  const prevInfo = normalizeSelectionList(kfs, currentSelection);
  const previousSelection = prevInfo.selection;
  const prevSet = new Set(previousSelection);

  if (!isPlainObject(action) || typeof action.type !== 'string') {
    issues.push(makeIssue('오류', '알수_없는_선택_동작', '선택 동작은 type을 가진 객체여야 합니다.'));
    return {
      ok: false,
      status: '오류',
      issues: sortIssues(issues),
      reasonCodes: reasonCodesOf(issues),
      selection: previousSelection,
      previousSelection,
      added: [],
      removed: [],
      changed: false,
    };
  }

  const actionIds = action.ids === undefined ? [] : action.ids;
  const idsInfo = normalizeSelectionList(kfs, actionIds);
  for (const missingId of idsInfo.missing) {
    issues.push(makeIssue(
      '경고',
      '없는_키프레임',
      `트랙에 없는 키프레임 id입니다: ${String(missingId)}`,
      { keyframeId: missingId }
    ));
  }

  let nextSet = new Set(previousSelection);
  switch (action.type) {
    case 'replace':
      nextSet = new Set(idsInfo.selection);
      break;
    case 'add':
      for (const id of idsInfo.selection) nextSet.add(id);
      break;
    case 'remove':
    case 'subtract':
      for (const id of idsInfo.selection) nextSet.delete(id);
      break;
    case 'toggle':
      for (const id of idsInfo.selection) {
        if (nextSet.has(id)) nextSet.delete(id);
        else nextSet.add(id);
      }
      break;
    case 'clear':
      nextSet = new Set();
      break;
    case 'all':
      nextSet = new Set(kfs.map((kf) => kf.id));
      break;
    case 'invert':
      nextSet = new Set(kfs.filter((kf) => !prevSet.has(kf.id)).map((kf) => kf.id));
      break;
    case 'range': {
      const start = action.startTime;
      const end = action.endTime;
      if (!isNum(start) || !isNum(end)) {
        issues.push(makeIssue('오류', '잘못된_선택_범위', 'range 선택은 유한한 startTime/endTime이 필요합니다.'));
        return {
          ok: false,
          status: '오류',
          issues: sortIssues(issues),
          reasonCodes: reasonCodesOf(issues),
          selection: previousSelection,
          previousSelection,
          added: [],
          removed: [],
          changed: false,
        };
      }
      const lo = Math.min(start, end);
      const hi = Math.max(start, end);
      nextSet = new Set(kfs.filter((kf) => kf.time >= lo && kf.time <= hi).map((kf) => kf.id));
      break;
    }
    default:
      issues.push(makeIssue('오류', '알수_없는_선택_동작', `알 수 없는 선택 동작입니다: ${action.type}`));
      return {
        ok: false,
        status: '오류',
        issues: sortIssues(issues),
        reasonCodes: reasonCodesOf(issues),
        selection: previousSelection,
        previousSelection,
        added: [],
        removed: [],
        changed: false,
      };
  }

  // 트랙 시간순으로 결과 정렬
  const selection = kfs.filter((kf) => nextSet.has(kf.id)).map((kf) => kf.id);
  const nextSetFinal = new Set(selection);
  const added = selection.filter((id) => !prevSet.has(id));
  const removed = previousSelection.filter((id) => !nextSetFinal.has(id));
  const changed = added.length > 0 || removed.length > 0;
  const sortedIssues = sortIssues(issues);
  const ok = sortedIssues.every((issue) => issue.level !== '오류');

  return {
    ok,
    status: ok ? (changed ? '적용_가능' : '변경_없음') : '오류',
    issues: sortedIssues,
    reasonCodes: reasonCodesOf(sortedIssues),
    selection,
    previousSelection,
    added,
    removed,
    changed,
  };
}

// ---------------------------------------------------------------------------
// 이동 계획 (스냅 포함)
// ---------------------------------------------------------------------------

function buildSnapTargets(trackKeyframes, selectedSet, clipRange, options, snapCfg) {
  const targets = [];
  if (snapCfg.playhead && isNum(options.playhead)) {
    targets.push({ type: SNAP_TARGET_TYPES.PLAYHEAD, time: options.playhead, id: null });
  }
  if (snapCfg.clipBounds && clipRange) {
    targets.push({ type: SNAP_TARGET_TYPES.CLIP_START, time: clipRange.start, id: null });
    targets.push({ type: SNAP_TARGET_TYPES.CLIP_END, time: clipRange.end, id: null });
  }
  if (snapCfg.keyframes) {
    for (const kf of trackKeyframes) {
      if (!selectedSet.has(kf.id)) {
        targets.push({ type: SNAP_TARGET_TYPES.KEYFRAME, time: kf.time, id: kf.id });
      }
    }
  }
  if (Array.isArray(options.snapTargets)) {
    for (const raw of options.snapTargets) {
      if (!isPlainObject(raw) || !isNum(raw.time)) continue;
      targets.push({
        type: isValidId(raw.type) ? raw.type : SNAP_TARGET_TYPES.CUSTOM,
        time: raw.time,
        id: raw.id ?? null,
      });
    }
  }
  // 우선순위(플레이헤드 > 클립 경계 > 키프레임 > 사용자) → 시간 → id 로 결정적 정렬
  targets.sort(
    (a, b) =>
      (SNAP_PRIORITY[a.type] ?? 9) - (SNAP_PRIORITY[b.type] ?? 9) ||
      a.time - b.time ||
      cmpStr(String(a.id ?? ''), String(b.id ?? ''))
  );
  return targets;
}

/**
 * 선택 키프레임 이동 계획 생성. (실제 반영은 호출부 몫)
 * options: {
 *   selection, deltaTime = 0, deltaValue = 0, clipRange?,
 *   snap = true | { enabled?, threshold?, playhead?, clipBounds?, keyframes? },
 *   snapThreshold = 0.05, playhead?, snapTargets?,
 *   epsilon?, clampValues?
 * }
 * - 다중 선택은 같은 delta를 공유하며, 스냅은 가장 가까운 이동 키프레임 1개를 기준으로 전체에 동일 보정
 * - 스냅 대상: 플레이헤드, 클립 시작/끝, 선택되지 않은 다른 키프레임, 사용자 snapTargets
 * 반환: { ok, status, issues, reasonCodes, selection, selectionAfter, changes, snap, delta, nextTrack, changed }
 */
export function planMoveKeyframes(track, options = {}) {
  const issues = [];
  const normalized = normalizeTrack(track, {
    clipRange: options.clipRange,
    epsilon: options.epsilon,
    clampValues: options.clampValues,
  });
  issues.push(...normalized.issues);
  const property = normalized.track.property;
  const def = getKeyframeProperty(property);

  const fail = (extra = {}) => {
    const sortedIssues = sortIssues(issues);
    return {
      ok: false,
      status: '오류',
      issues: sortedIssues,
      reasonCodes: reasonCodesOf(sortedIssues),
      selection: [],
      selectionAfter: [],
      changes: [],
      snap: null,
      delta: { time: 0, value: 0, snapAdjust: 0, effectiveTime: 0 },
      nextTrack: normalized.track,
      changed: false,
      ...extra,
    };
  };

  if (!normalized.ok) return fail();

  const kfs = normalized.track.keyframes;
  const selInfo = normalizeSelectionList(kfs, options.selection);
  for (const missingId of selInfo.missing) {
    issues.push(makeIssue(
      '경고',
      '없는_키프레임',
      `트랙에 없는 키프레임 id입니다: ${String(missingId)}`,
      { keyframeId: missingId }
    ));
  }
  if (selInfo.selection.length === 0) {
    issues.push(makeIssue('오류', '빈_선택', '이동할 키프레임이 선택되지 않았습니다.'));
    return fail();
  }

  const deltaTime = options.deltaTime === undefined ? 0 : options.deltaTime;
  const deltaValue = options.deltaValue === undefined ? 0 : options.deltaValue;
  if (!isNum(deltaTime) || !isNum(deltaValue)) {
    issues.push(makeIssue('오류', '잘못된_이동량', 'deltaTime/deltaValue는 유한한 숫자여야 합니다.'));
    return fail();
  }

  let clipRange = null;
  if (options.clipRange !== undefined && options.clipRange !== null) {
    const parsed = normalizeClipRange(options.clipRange);
    if (parsed.ok) clipRange = parsed.clipRange;
  }

  const snapCfg = (() => {
    const base = {
      enabled: true,
      threshold: isNum(options.snapThreshold) ? Math.max(0, options.snapThreshold) : DEFAULT_SNAP_THRESHOLD,
      playhead: true,
      clipBounds: true,
      keyframes: true,
    };
    if (options.snap === false) return { ...base, enabled: false };
    if (isPlainObject(options.snap)) {
      return {
        ...base,
        ...options.snap,
        enabled: options.snap.enabled !== false,
        threshold: isNum(options.snap.threshold)
          ? Math.max(0, options.snap.threshold)
          : base.threshold,
      };
    }
    return base;
  })();

  const selectedSet = new Set(selInfo.selection);
  const selectedKfs = kfs.filter((kf) => selectedSet.has(kf.id));
  const rawTimes = new Map(selectedKfs.map((kf) => [kf.id, kf.time + deltaTime]));

  let snapResult = null;
  let snapAdjust = 0;
  if (snapCfg.enabled && snapCfg.threshold >= 0) {
    const targets = buildSnapTargets(kfs, selectedSet, clipRange, options, snapCfg);
    let best = null;
    for (const kf of selectedKfs) {
      const movedTime = rawTimes.get(kf.id);
      for (const target of targets) {
        const distance = Math.abs(movedTime - target.time);
        if (distance > snapCfg.threshold + 1e-12) continue;
        const priority = SNAP_PRIORITY[target.type] ?? 9;
        if (
          !best ||
          distance < best.distance - 1e-12 ||
          (Math.abs(distance - best.distance) <= 1e-12 && priority < best.priority)
        ) {
          best = { candidateId: kf.id, target, distance, priority };
        }
      }
    }
    if (best) {
      snapAdjust = best.target.time - rawTimes.get(best.candidateId);
      snapResult = {
        applied: true,
        candidateId: best.candidateId,
        target: { ...best.target },
        distance: best.distance,
        adjust: snapAdjust,
      };
    } else {
      snapResult = { applied: false, candidateId: null, target: null, distance: null, adjust: 0 };
    }
  } else {
    snapResult = { applied: false, candidateId: null, target: null, distance: null, adjust: 0 };
  }

  const effectiveDeltaTime = deltaTime + snapAdjust;
  const changes = [];
  const updatedById = new Map();
  let changed = false;

  for (const kf of selectedKfs) {
    let nextTime = kf.time + effectiveDeltaTime;
    let timeClamped = false;
    if (clipRange) {
      const c = clamp(nextTime, clipRange.start, clipRange.end);
      if (c !== nextTime) {
        nextTime = c;
        timeClamped = true;
      }
    }
    nextTime = normalizeZero(nextTime);

    let nextValue = kf.value + deltaValue;
    let valueClamped = false;
    if (options.clampValues !== false && def) {
      const c = clamp(nextValue, def.min, def.max);
      if (c !== nextValue) {
        nextValue = c;
        valueClamped = true;
      }
    }
    nextValue = normalizeZero(nextValue);

    if (timeClamped) {
      issues.push(makeIssue(
        '경고',
        '시간_클램프',
        `이동한 키프레임 시간을 클립 범위로 클램프했습니다: ${nextTime}`,
        { keyframeId: kf.id }
      ));
    }
    if (valueClamped) {
      issues.push(makeIssue(
        '경고',
        '값_클램프',
        `이동한 키프레임 값을 속성 범위로 클램프했습니다: ${nextValue}`,
        { keyframeId: kf.id }
      ));
    }
    if (nextTime !== kf.time || nextValue !== kf.value) changed = true;

    const nextKf = { ...cloneKeyframe(kf), time: nextTime, value: nextValue };
    updatedById.set(kf.id, nextKf);
    changes.push({
      id: kf.id,
      property,
      from: { time: kf.time, value: kf.value },
      to: { time: nextTime, value: nextValue },
      clampedTime: timeClamped,
      clampedValue: valueClamped,
      snapped: snapResult.applied && snapResult.candidateId === kf.id,
    });
  }

  // 원본 순서 유지 + 정규화(정렬/중복 병합)
  const nextRawKeyframes = kfs.map((kf) => updatedById.get(kf.id) ?? cloneKeyframe(kf));
  const nextNormalized = normalizeTrack(
    { property, keyframes: nextRawKeyframes },
    { clipRange, epsilon: options.epsilon, clampValues: options.clampValues }
  );
  // 이동 과정에서 이미 클램프 경고를 기록했으므로 중복 병합/정렬 관련 이슈만 추가
  for (const issue of nextNormalized.issues) {
    if (issue.code === '중복_시간_병합' || issue.code === '중복_ID_보정') {
      issues.push(issue);
    }
  }
  const nextTrack = nextNormalized.track;
  const nextIds = new Set(nextTrack.keyframes.map((kf) => kf.id));
  const selectionAfter = selInfo.selection.filter((id) => nextIds.has(id));

  const sortedIssues = sortIssues(issues);
  const ok = sortedIssues.every((issue) => issue.level !== '오류');

  return {
    ok,
    status: ok ? (changed ? '적용_가능' : '변경_없음') : '오류',
    issues: sortedIssues,
    reasonCodes: reasonCodesOf(sortedIssues),
    selection: selInfo.selection,
    selectionAfter,
    changes,
    snap: snapResult,
    delta: {
      time: deltaTime,
      value: deltaValue,
      snapAdjust,
      effectiveTime: effectiveDeltaTime,
    },
    nextTrack,
    changed,
  };
}

// ---------------------------------------------------------------------------
// 삭제 계획
// ---------------------------------------------------------------------------

/**
 * 선택 키프레임 삭제 계획 생성. (실제 반영은 호출부 몫)
 * options: { selection, clipRange?, epsilon? }
 * 반환: { ok, status, issues, reasonCodes, selection, selectionAfter, removed, removedIds, nextTrack, changed }
 */
export function planDeleteKeyframes(track, options = {}) {
  const issues = [];
  const normalized = normalizeTrack(track, {
    clipRange: options.clipRange,
    epsilon: options.epsilon,
  });
  issues.push(...normalized.issues);
  const fail = (extra = {}) => {
    const sortedIssues = sortIssues(issues);
    return {
      ok: false,
      status: '오류',
      issues: sortedIssues,
      reasonCodes: reasonCodesOf(sortedIssues),
      selection: [],
      selectionAfter: [],
      removed: [],
      removedIds: [],
      nextTrack: normalized.track,
      changed: false,
      ...extra,
    };
  };
  if (!normalized.ok) return fail();

  const kfs = normalized.track.keyframes;
  const selInfo = normalizeSelectionList(kfs, options.selection);
  for (const missingId of selInfo.missing) {
    issues.push(makeIssue(
      '경고',
      '없는_키프레임',
      `트랙에 없는 키프레임 id입니다: ${String(missingId)}`,
      { keyframeId: missingId }
    ));
  }
  if (selInfo.selection.length === 0) {
    issues.push(makeIssue('오류', '빈_선택', '삭제할 키프레임이 선택되지 않았습니다.'));
    return fail();
  }

  const selectedSet = new Set(selInfo.selection);
  const removed = [];
  const remaining = [];
  for (const kf of kfs) {
    if (selectedSet.has(kf.id)) {
      removed.push({
        id: kf.id,
        property: normalized.track.property,
        from: { time: kf.time, value: kf.value },
        interpolation: kf.interpolation,
        easing: cloneEasing(kf.easing),
      });
    } else {
      remaining.push(cloneKeyframe(kf));
    }
  }

  const sortedIssues = sortIssues(issues);
  const ok = sortedIssues.every((issue) => issue.level !== '오류');

  return {
    ok,
    status: ok ? '적용_가능' : '오류',
    issues: sortedIssues,
    reasonCodes: reasonCodesOf(sortedIssues),
    selection: selInfo.selection,
    selectionAfter: [],
    removed,
    removedIds: removed.map((item) => item.id),
    nextTrack: { property: normalized.track.property, keyframes: remaining },
    changed: true,
  };
}

// ---------------------------------------------------------------------------
// 복제 계획
// ---------------------------------------------------------------------------

function generateCopyId(sourceId, usedIds) {
  const base = `${String(sourceId)}-copy`;
  if (!usedIds.has(base)) return base;
  let suffix = 2;
  while (usedIds.has(`${base}-${suffix}`)) suffix += 1;
  return `${base}-${suffix}`;
}

/**
 * 선택 키프레임 복제 계획 생성. (실제 반영은 호출부 몫)
 * options: { selection, offsetTime = 0.1, offsetValue = 0, clipRange?, epsilon?, clampValues? }
 * - 새 키프레임은 원본 뒤에 추가되며 결정적 id(`${원본id}-copy`, 충돌 시 `-copy-2`...)를 얻는다.
 * - 시간은 클립 범위로, 값은 속성 범위로 클램프된다.
 * 반환: { ok, status, issues, reasonCodes, selection, selectionAfter, added, changes, nextTrack, changed }
 */
export function planDuplicateKeyframes(track, options = {}) {
  const issues = [];
  const normalized = normalizeTrack(track, {
    clipRange: options.clipRange,
    epsilon: options.epsilon,
    clampValues: options.clampValues,
  });
  issues.push(...normalized.issues);
  const property = normalized.track.property;
  const def = getKeyframeProperty(property);
  const fail = (extra = {}) => {
    const sortedIssues = sortIssues(issues);
    return {
      ok: false,
      status: '오류',
      issues: sortedIssues,
      reasonCodes: reasonCodesOf(sortedIssues),
      selection: [],
      selectionAfter: [],
      added: [],
      changes: [],
      nextTrack: normalized.track,
      changed: false,
      ...extra,
    };
  };
  if (!normalized.ok) return fail();

  const kfs = normalized.track.keyframes;
  const selInfo = normalizeSelectionList(kfs, options.selection);
  for (const missingId of selInfo.missing) {
    issues.push(makeIssue(
      '경고',
      '없는_키프레임',
      `트랙에 없는 키프레임 id입니다: ${String(missingId)}`,
      { keyframeId: missingId }
    ));
  }
  if (selInfo.selection.length === 0) {
    issues.push(makeIssue('오류', '빈_선택', '복제할 키프레임이 선택되지 않았습니다.'));
    return fail();
  }

  const offsetTime = options.offsetTime === undefined ? DEFAULT_DUPLICATE_OFFSET : options.offsetTime;
  const offsetValue = options.offsetValue === undefined ? 0 : options.offsetValue;
  if (!isNum(offsetTime) || !isNum(offsetValue)) {
    issues.push(makeIssue('오류', '잘못된_복제_오프셋', 'offsetTime/offsetValue는 유한한 숫자여야 합니다.'));
    return fail();
  }

  let clipRange = null;
  if (options.clipRange !== undefined && options.clipRange !== null) {
    const parsed = normalizeClipRange(options.clipRange);
    if (parsed.ok) clipRange = parsed.clipRange;
  }

  const selectedSet = new Set(selInfo.selection);
  const selectedKfs = kfs.filter((kf) => selectedSet.has(kf.id));
  const usedIds = new Set(kfs.map((kf) => kf.id));
  const added = [];
  const changes = [];

  for (const kf of selectedKfs) {
    let nextTime = kf.time + offsetTime;
    let timeClamped = false;
    if (clipRange) {
      const c = clamp(nextTime, clipRange.start, clipRange.end);
      if (c !== nextTime) {
        nextTime = c;
        timeClamped = true;
      }
    }
    nextTime = normalizeZero(nextTime);

    let nextValue = kf.value + offsetValue;
    let valueClamped = false;
    if (options.clampValues !== false && def) {
      const c = clamp(nextValue, def.min, def.max);
      if (c !== nextValue) {
        nextValue = c;
        valueClamped = true;
      }
    }
    nextValue = normalizeZero(nextValue);

    const newId = generateCopyId(kf.id, usedIds);
    usedIds.add(newId);

    if (timeClamped) {
      issues.push(makeIssue(
        '경고',
        '시간_클램프',
        `복제한 키프레임 시간을 클립 범위로 클램프했습니다: ${nextTime}`,
        { keyframeId: newId }
      ));
    }
    if (valueClamped) {
      issues.push(makeIssue(
        '경고',
        '값_클램프',
        `복제한 키프레임 값을 속성 범위로 클램프했습니다: ${nextValue}`,
        { keyframeId: newId }
      ));
    }

    const copy = {
      id: newId,
      time: nextTime,
      value: nextValue,
      interpolation: kf.interpolation,
      easing: cloneEasing(kf.easing),
    };
    added.push(copy);
    changes.push({
      sourceId: kf.id,
      id: newId,
      property,
      from: { time: kf.time, value: kf.value },
      to: { time: nextTime, value: nextValue },
      clampedTime: timeClamped,
      clampedValue: valueClamped,
    });
  }

  // 원본 뒤에 복사본 추가(동일 시간이면 복사본이 나중 입력으로 병합 우선)
  const nextRawKeyframes = [...kfs.map(cloneKeyframe), ...added];
  const nextNormalized = normalizeTrack(
    { property, keyframes: nextRawKeyframes },
    { clipRange, epsilon: options.epsilon, clampValues: options.clampValues }
  );
  for (const issue of nextNormalized.issues) {
    if (issue.code === '중복_시간_병합') issues.push(issue);
  }
  const nextTrack = nextNormalized.track;
  const nextIds = new Set(nextTrack.keyframes.map((kf) => kf.id));
  const selectionAfter = added.map((kf) => kf.id).filter((id) => nextIds.has(id));

  const sortedIssues = sortIssues(issues);
  const ok = sortedIssues.every((issue) => issue.level !== '오류');

  return {
    ok,
    status: ok ? '적용_가능' : '오류',
    issues: sortedIssues,
    reasonCodes: reasonCodesOf(sortedIssues),
    selection: selInfo.selection,
    selectionAfter,
    added,
    changes,
    nextTrack,
    changed: added.length > 0,
  };
}

// ---------------------------------------------------------------------------
// 통합 편집 명령 디스패처 (AI/UI 공용 진입점)
// ---------------------------------------------------------------------------

/**
 * 편집 명령 디스패처.
 * command: { type: 'select'|'move'|'delete'|'duplicate', ...옵션 }
 * - select는 command.currentSelection(또는 options.currentSelection)을 현재 선택으로 사용
 * - 나머지는 command의 필드를 options와 합쳐 각 plan* 함수에 전달
 * 반환: 해당 계획 결과 + { type }
 */
export function planKeyframeEdit(track, command, options = {}) {
  if (!isPlainObject(command) || typeof command.type !== 'string') {
    const issues = sortIssues([
      makeIssue('오류', '알수_없는_편집_명령', '편집 명령은 type을 가진 객체여야 합니다.'),
    ]);
    return {
      ok: false,
      status: '오류',
      type: null,
      issues,
      reasonCodes: reasonCodesOf(issues),
    };
  }
  const merged = { ...options, ...command };
  switch (command.type) {
    case 'select': {
      const current = command.currentSelection ?? options.currentSelection ?? [];
      const action = isPlainObject(command.action)
        ? command.action
        : {
            ...command,
            type:
              command.actionType ??
              command.mode ??
              (command.ids !== undefined ? 'replace' : 'clear'),
          };
      return { type: 'select', ...planSelectionChange(track, current, action, merged) };
    }
    case 'move':
      return { type: 'move', ...planMoveKeyframes(track, merged) };
    case 'delete':
      return { type: 'delete', ...planDeleteKeyframes(track, merged) };
    case 'duplicate':
      return { type: 'duplicate', ...planDuplicateKeyframes(track, merged) };
    default: {
      const issues = sortIssues([
        makeIssue('오류', '알수_없는_편집_명령', `알 수 없는 편집 명령입니다: ${command.type}`),
      ]);
      return {
        ok: false,
        status: '오류',
        type: command.type,
        issues,
        reasonCodes: reasonCodesOf(issues),
      };
    }
  }
}

// ---------------------------------------------------------------------------
// 그래프 에디터 표시 상태
// ---------------------------------------------------------------------------

function normalizePadding(padding) {
  const defaults = { top: 16, right: 16, bottom: 24, left: 32 };
  if (isNum(padding)) {
    const p = Math.max(0, padding);
    return { top: p, right: p, bottom: p, left: p };
  }
  if (!isPlainObject(padding)) return defaults;
  return {
    top: isNum(padding.top) ? Math.max(0, padding.top) : defaults.top,
    right: isNum(padding.right) ? Math.max(0, padding.right) : defaults.right,
    bottom: isNum(padding.bottom) ? Math.max(0, padding.bottom) : defaults.bottom,
    left: isNum(padding.left) ? Math.max(0, padding.left) : defaults.left,
  };
}

function normalizeRangeInput(input) {
  if (Array.isArray(input) && input.length >= 2 && isNum(input[0]) && isNum(input[1])) {
    return { start: input[0], end: input[1] };
  }
  if (isPlainObject(input)) {
    if (isNum(input.start) && isNum(input.end)) return { start: input.start, end: input.end };
    if (isNum(input.min) && isNum(input.max)) return { start: input.min, end: input.max };
  }
  return null;
}

function expandFlatRange(range, minSpan) {
  const span = range.end - range.start;
  if (span >= minSpan && span > 0) return { range, expanded: false };
  const center = (range.start + range.end) / 2;
  const half = Math.max(minSpan, 1e-9) / 2;
  return { range: { start: center - half, end: center + half }, expanded: true };
}

function collectValueExtent(keyframes, includeOvershoot) {
  let min = Infinity;
  let max = -Infinity;
  const consider = (v) => {
    if (v < min) min = v;
    if (v > max) max = v;
  };
  for (const kf of keyframes) consider(kf.value);
  if (includeOvershoot) {
    for (let i = 0; i < keyframes.length - 1; i += 1) {
      const from = keyframes[i];
      const to = keyframes[i + 1];
      if (from.interpolation !== 'bezier') continue;
      const h = normalizeBezierHandles(from.easing);
      const dv = to.value - from.value;
      consider(from.value + dv * h.y1);
      consider(from.value + dv * h.y2);
    }
  }
  return { min, max };
}

/**
 * 그래프 에디터 표시 상태 산출.
 * options: {
 *   width = 640, height = 240, padding?,
 *   clipRange?, selection?, selectedIds?,
 *   valueRange? (명시 시 자동 맞춤 생략), timeRange? (명시 시 자동 맞춤 생략),
 *   showHandles = 'selected' | 'all' | 'none',
 *   includeEasingOvershoot = true,
 *   minValueSpan = 1, minTimeSpan = 0.1,
 *   valuePaddingRatio = 0.1, timePaddingRatio = 0,
 *   epsilon?, clampValues?
 * }
 * 반환: {
 *   ok, status, issues, reasonCodes, property, def, width, height,
 *   plot: { left, top, width, height, right, bottom },
 *   timeRange: { start, end }, valueRange: { min, max },
 *   keyframes: [{ id, time, value, interpolation, easing, selected, x, y,
 *                 hasHandles, handleVisibility, handles: { in, out } }],
 *   handlesVisibleAny, autoFit
 * }
 */
export function computeGraphView(track, options = {}) {
  const issues = [];
  const width = isNum(options.width) ? options.width : 640;
  const height = isNum(options.height) ? options.height : 240;
  if (!(width > 0) || !(height > 0)) {
    issues.push(makeIssue('오류', '잘못된_크기', '그래프 크기(width/height)는 양수여야 합니다.'));
  }

  const normalized = normalizeTrack(track, {
    clipRange: options.clipRange,
    epsilon: options.epsilon,
    clampValues: options.clampValues,
  });
  issues.push(...normalized.issues);
  const property = normalized.track.property;
  const def = getKeyframeProperty(property);

  if (!normalized.ok || issues.some((issue) => issue.level === '오류')) {
    const sortedIssues = sortIssues(issues);
    return {
      ok: false,
      status: '오류',
      issues: sortedIssues,
      reasonCodes: reasonCodesOf(sortedIssues),
      property,
      def,
      width,
      height,
      plot: null,
      timeRange: null,
      valueRange: null,
      keyframes: [],
      handlesVisibleAny: false,
      autoFit: { valueAdjusted: false, valueExpanded: false, timeAdjusted: false },
    };
  }

  const kfs = normalized.track.keyframes;
  const padding = normalizePadding(options.padding);
  const plotLeft = padding.left;
  const plotTop = padding.top;
  const plotWidth = Math.max(0, width - padding.left - padding.right);
  const plotHeight = Math.max(0, height - padding.top - padding.bottom);
  const plot = {
    left: plotLeft,
    top: plotTop,
    width: plotWidth,
    height: plotHeight,
    right: plotLeft + plotWidth,
    bottom: plotTop + plotHeight,
  };

  const minTimeSpan = isNum(options.minTimeSpan) && options.minTimeSpan > 0
    ? options.minTimeSpan
    : DEFAULT_MIN_TIME_SPAN;
  const minValueSpan = isNum(options.minValueSpan) && options.minValueSpan > 0
    ? options.minValueSpan
    : DEFAULT_MIN_VALUE_SPAN;
  const valuePaddingRatio = isNum(options.valuePaddingRatio) && options.valuePaddingRatio >= 0
    ? options.valuePaddingRatio
    : DEFAULT_VALUE_PADDING_RATIO;
  const timePaddingRatio = isNum(options.timePaddingRatio) && options.timePaddingRatio >= 0
    ? options.timePaddingRatio
    : 0;

  // 시간 범위
  let clipRange = null;
  if (options.clipRange !== undefined && options.clipRange !== null) {
    const parsed = normalizeClipRange(options.clipRange);
    if (parsed.ok) clipRange = parsed.clipRange;
  }
  let timeRange;
  let timeExpanded = false;
  let timeAdjusted = false;
  const explicitTime = normalizeRangeInput(options.timeRange);
  if (explicitTime && explicitTime.end >= explicitTime.start) {
    const expanded = expandFlatRange(explicitTime, minTimeSpan);
    timeRange = expanded.range;
    timeExpanded = expanded.expanded;
  } else if (clipRange) {
    const expanded = expandFlatRange(clipRange, minTimeSpan);
    timeRange = expanded.range;
    timeExpanded = expanded.expanded;
  } else if (kfs.length > 0) {
    const minT = kfs[0].time;
    const maxT = kfs[kfs.length - 1].time;
    if (maxT - minT < minTimeSpan) {
      // 0 밖으로 나가지 않도록 시작을 0에 고정해 확장
      const start = Math.max(0, minT - (minTimeSpan - (maxT - minT)) / 2);
      timeRange = { start, end: start + minTimeSpan };
      timeExpanded = true;
    } else {
      const pad = (maxT - minT) * timePaddingRatio;
      timeRange = { start: Math.max(0, minT - pad), end: maxT + pad };
      timeAdjusted = pad > 0;
    }
  } else {
    timeRange = { start: 0, end: Math.max(1, minTimeSpan) };
    timeExpanded = true;
  }
  timeRange = { start: normalizeZero(timeRange.start), end: normalizeZero(timeRange.end) };

  // 값 범위
  let valueRange;
  let valueExpanded = false;
  let valueAdjusted = false;
  const explicitValue = normalizeRangeInput(options.valueRange);
  if (explicitValue && explicitValue.end >= explicitValue.start) {
    const expanded = expandFlatRange(explicitValue, minValueSpan);
    valueRange = { min: expanded.range.start, max: expanded.range.end };
    valueExpanded = expanded.expanded;
  } else if (kfs.length === 0) {
    const center = def ? def.default : 0;
    valueRange = { min: center - minValueSpan / 2, max: center + minValueSpan / 2 };
    valueExpanded = true;
  } else {
    const extent = collectValueExtent(kfs, options.includeEasingOvershoot !== false);
    const expanded = expandFlatRange({ start: extent.min, end: extent.max }, minValueSpan);
    valueRange = { min: expanded.range.start, max: expanded.range.end };
    valueExpanded = expanded.expanded;
    const pad = (valueRange.max - valueRange.min) * valuePaddingRatio;
    if (pad > 0) {
      valueRange = { min: valueRange.min - pad, max: valueRange.max + pad };
      valueAdjusted = true;
    }
  }
  valueRange = { min: normalizeZero(valueRange.min), max: normalizeZero(valueRange.max) };

  const selectionInput = options.selection !== undefined ? options.selection : options.selectedIds;
  const selectionSet = new Set(
    (Array.isArray(selectionInput) ? selectionInput : selectionInput === undefined ? [] : [selectionInput])
      .filter(isValidId)
  );
  const showHandles = ['selected', 'all', 'none'].includes(options.showHandles)
    ? options.showHandles
    : 'selected';

  const timeSpan = timeRange.end - timeRange.start;
  const valueSpan = valueRange.max - valueRange.min;
  const toX = (time) => {
    if (!(timeSpan > 0)) return roundTo(plot.left, PIXEL_DECIMALS);
    return roundTo(plot.left + ((time - timeRange.start) / timeSpan) * plot.width, PIXEL_DECIMALS);
  };
  const toY = (value) => {
    if (!(valueSpan > 0)) return roundTo(plot.top + plot.height / 2, PIXEL_DECIMALS);
    return roundTo(
      plot.top + (1 - (value - valueRange.min) / valueSpan) * plot.height,
      PIXEL_DECIMALS
    );
  };

  const view = {
    ok: true,
    status: '표시_가능',
    issues: sortIssues(issues),
    reasonCodes: reasonCodesOf(issues),
    property,
    def,
    width,
    height,
    plot,
    timeRange,
    valueRange,
    keyframes: [],
    handlesVisibleAny: false,
    autoFit: {
      valueAdjusted,
      valueExpanded,
      timeAdjusted,
      timeExpanded,
    },
  };

  const graphKeyframes = [];
  let handlesVisibleAny = false;

  for (let i = 0; i < kfs.length; i += 1) {
    const kf = kfs[i];
    const selected = selectionSet.has(kf.id);

    // 들어오는 핸들: 이전 구간이 bezier일 때 (P2)
    let inPoint = null;
    if (i > 0 && kfs[i - 1].interpolation === 'bezier') {
      const prev = kfs[i - 1];
      const h = normalizeBezierHandles(prev.easing);
      const dt = kf.time - prev.time;
      const dv = kf.value - prev.value;
      inPoint = {
        time: normalizeZero(prev.time + dt * h.x2),
        value: normalizeZero(prev.value + dv * h.y2),
      };
    }
    // 나가는 핸들: 이 구간이 bezier일 때 (P1)
    let outPoint = null;
    if (i < kfs.length - 1 && kf.interpolation === 'bezier') {
      const next = kfs[i + 1];
      const h = normalizeBezierHandles(kf.easing);
      const dt = next.time - kf.time;
      const dv = next.value - kf.value;
      outPoint = {
        time: normalizeZero(kf.time + dt * h.x1),
        value: normalizeZero(kf.value + dv * h.y1),
      };
    }

    const hasIn = inPoint !== null;
    const hasOut = outPoint !== null;
    const visible = showHandles === 'none'
      ? false
      : showHandles === 'all'
        ? hasIn || hasOut
        : selected && (hasIn || hasOut);

    const toHandlePoint = (point) => point === null
      ? null
      : { time: point.time, value: point.value, x: toX(point.time), y: toY(point.value) };

    const handles = {
      in: visible && hasIn ? toHandlePoint(inPoint) : null,
      out: visible && hasOut ? toHandlePoint(outPoint) : null,
    };
    const handleVisibility = {
      in: visible && hasIn,
      out: visible && hasOut,
    };
    if (handleVisibility.in || handleVisibility.out) handlesVisibleAny = true;

    graphKeyframes.push({
      id: kf.id,
      time: kf.time,
      value: kf.value,
      interpolation: kf.interpolation,
      easing: kf.easing ? { ...kf.easing } : null,
      selected,
      x: toX(kf.time),
      y: toY(kf.value),
      hasHandles: { in: hasIn, out: hasOut },
      handleVisibility,
      handles,
    });
  }

  view.keyframes = graphKeyframes;
  view.handlesVisibleAny = handlesVisibleAny;
  return view;
}

// ---------------------------------------------------------------------------
// 그래프 좌표 변환 헬퍼 (표시 상태 <-> 픽셀)
// ---------------------------------------------------------------------------

export function timeToPixelX(view, time) {
  if (!isPlainObject(view) || !isPlainObject(view.plot) || !isPlainObject(view.timeRange)) return NaN;
  if (!isNum(time)) return NaN;
  const span = view.timeRange.end - view.timeRange.start;
  if (!(span > 0)) return roundTo(view.plot.left, PIXEL_DECIMALS);
  return roundTo(
    view.plot.left + ((time - view.timeRange.start) / span) * view.plot.width,
    PIXEL_DECIMALS
  );
}

export function valueToPixelY(view, value) {
  if (!isPlainObject(view) || !isPlainObject(view.plot) || !isPlainObject(view.valueRange)) return NaN;
  if (!isNum(value)) return NaN;
  const span = view.valueRange.max - view.valueRange.min;
  if (!(span > 0)) return roundTo(view.plot.top + view.plot.height / 2, PIXEL_DECIMALS);
  return roundTo(
    view.plot.top + (1 - (value - view.valueRange.min) / span) * view.plot.height,
    PIXEL_DECIMALS
  );
}

export function pixelXToTime(view, x) {
  if (!isPlainObject(view) || !isPlainObject(view.plot) || !isPlainObject(view.timeRange)) return NaN;
  if (!isNum(x)) return NaN;
  if (!(view.plot.width > 0)) return view.timeRange.start;
  const ratio = (x - view.plot.left) / view.plot.width;
  return normalizeZero(
    view.timeRange.start + ratio * (view.timeRange.end - view.timeRange.start)
  );
}

export function pixelYToValue(view, y) {
  if (!isPlainObject(view) || !isPlainObject(view.plot) || !isPlainObject(view.valueRange)) return NaN;
  if (!isNum(y)) return NaN;
  if (!(view.plot.height > 0)) return view.valueRange.min;
  const ratio = 1 - (y - view.plot.top) / view.plot.height;
  return normalizeZero(
    view.valueRange.min + ratio * (view.valueRange.max - view.valueRange.min)
  );
}
