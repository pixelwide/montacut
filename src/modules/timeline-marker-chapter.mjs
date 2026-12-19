// monta-cut timeline marker / chapter UI state module (pure, DOM-free)
// Time unit: seconds. All functions return frozen, JSON-serializable values
// and never mutate their inputs.
//
// UI 원칙: 마커는 타임라인 위 작은 아이콘 + 목록 패널로만 표시한다.
// 이 모듈은 그 아이콘/패널이 소비할 순수 판정(추가·병합·정렬·이동·활성·챕터)만 담당한다.

export const TIMELINE_MARKER_SCHEMA_VERSION = 1;

export const MARKER_COLORS = Object.freeze([
  'yellow',
  'blue',
  'green',
  'red',
  'purple',
  'pink',
]);

export const DEFAULT_MARKER_COLOR = 'yellow';
export const DEFAULT_MERGE_THRESHOLD = 0.35;
export const TIME_EPSILON = 1e-6;
export const MAX_MARKER_NAME_LENGTH = 60;

const COLOR_SET = new Set(MARKER_COLORS);
const DEFAULT_NAME_PATTERN = /^마커 (\d+)$/;

function fail(message, code, ErrorType = RangeError) {
  const error = new ErrorType(message);
  error.code = code;
  throw error;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function finiteNumber(value, name, code) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail(`${name} must be a finite number`, code, TypeError);
  }
  return value;
}

function nonNegativeTime(value, name, code) {
  finiteNumber(value, name, code);
  if (value < 0) fail(`${name} must be >= 0`, code);
  return value;
}

function validateTimelineDuration(value) {
  finiteNumber(value, 'timelineDuration', 'E_TIMELINE_DURATION');
  if (value <= 0) fail('timelineDuration must be > 0', 'E_TIMELINE_DURATION');
  return value;
}

function validateMergeThreshold(value) {
  finiteNumber(value, 'mergeThreshold', 'E_MERGE_THRESHOLD');
  if (value < 0) fail('mergeThreshold must be >= 0', 'E_MERGE_THRESHOLD');
  return value;
}

function validateEpsilon(value) {
  finiteNumber(value, 'epsilon', 'E_EPSILON');
  if (value < 0) fail('epsilon must be >= 0', 'E_EPSILON');
  return value;
}

function normalizeId(id, code = 'E_MARKER_ID') {
  if (typeof id !== 'string') fail('marker id must be a string', code, TypeError);
  const trimmed = id.trim();
  if (!trimmed) fail('marker id must not be empty', code);
  return trimmed;
}

/** 색상 종류 검증. MARKER_COLORS에 없는 값은 예외. */
export function normalizeColor(color) {
  if (typeof color !== 'string') {
    fail('color must be a string', 'E_MARKER_COLOR', TypeError);
  }
  if (!COLOR_SET.has(color)) {
    fail(`unknown marker color: ${color}`, 'E_MARKER_COLOR');
  }
  return color;
}

/** 마커 이름 검증/정규화(앞뒤 공백 제거, 빈 값·과길이·제어문자 방어). */
export function normalizeMarkerName(name) {
  if (typeof name !== 'string') {
    fail('marker name must be a string', 'E_MARKER_NAME', TypeError);
  }
  const trimmed = name.trim();
  if (!trimmed) fail('marker name must not be empty', 'E_MARKER_NAME');
  if (trimmed.length > MAX_MARKER_NAME_LENGTH) {
    fail(`marker name must be <= ${MAX_MARKER_NAME_LENGTH} chars`, 'E_MARKER_NAME');
  }
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    fail('marker name must not contain control characters', 'E_MARKER_NAME');
  }
  return trimmed;
}

/** 기존 목록과 겹치지 않는 기본 이름(`마커 N`)을 계산. */
export function nextDefaultMarkerName(markers = []) {
  const list = normalizeMarkers(markers);
  const used = new Set(list.map((m) => m.name));
  let index = list.length + 1;
  for (const marker of list) {
    const match = DEFAULT_NAME_PATTERN.exec(marker.name);
    if (match) {
      const n = Number(match[1]);
      if (Number.isSafeInteger(n) && n >= index) index = n + 1;
    }
  }
  while (used.has(`마커 ${index}`)) index += 1;
  return `마커 ${index}`;
}

function normalizeMarker(raw, index, timelineDuration) {
  if (!isPlainObject(raw)) {
    fail(`marker[${index}] must be a plain object`, 'E_MARKER_INPUT', TypeError);
  }
  const id = normalizeId(raw.id);
  const time = nonNegativeTime(raw.time, 'marker.time', 'E_TIME_RANGE');
  if (timelineDuration !== undefined && time > timelineDuration) {
    fail(`marker[${index}].time outside timeline: ${time}`, 'E_TIME_RANGE');
  }
  if (raw.name === undefined) {
    fail(`marker[${index}].name is required`, 'E_MARKER_NAME');
  }
  const name = normalizeMarkerName(raw.name);
  const color = normalizeColor(raw.color ?? DEFAULT_MARKER_COLOR);
  return Object.freeze({ id, time, name, color });
}

function nextMarkerId(markers) {
  const used = new Set(markers.map((m) => m.id));
  let n = markers.length + 1;
  while (used.has(`marker-${n}`)) n += 1;
  return `marker-${n}`;
}

/**
 * 마커 목록 정규화: 필드 검증, id 중복 금지, time 오름차순(동률이면 id 순) 정렬.
 * options.timelineDuration을 주면 타임라인 밖 마커를 예외로 방어한다.
 */
export function normalizeMarkers(markers = [], options = {}) {
  if (!Array.isArray(markers)) {
    fail('markers must be an array', 'E_MARKERS_INPUT', TypeError);
  }
  if (!isPlainObject(options)) {
    fail('options must be a plain object', 'E_OPTIONS_INPUT', TypeError);
  }
  const timelineDuration =
    options.timelineDuration === undefined
      ? undefined
      : validateTimelineDuration(options.timelineDuration);

  const seen = new Set();
  const normalized = markers.map((raw, index) => {
    const marker = normalizeMarker(raw, index, timelineDuration);
    if (seen.has(marker.id)) {
      fail(`duplicate marker id: ${marker.id}`, 'E_DUPLICATE_ID');
    }
    seen.add(marker.id);
    return marker;
  });

  normalized.sort((a, b) => {
    if (a.time !== b.time) return a.time - b.time;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return Object.freeze(normalized);
}

/** 정렬된 마커 목록 반환(검증 포함). */
export function sortMarkers(markers = [], options = {}) {
  return normalizeMarkers(markers, options);
}

/**
 * 마커 추가. 가까운 기존 마커(기본 0.35초 이내)가 있으면 새 마커를 흡수한다.
 * 반환: { markers, marker, merged } — marker는 추가되거나 흡수된 기존 마커.
 */
export function addMarker(markers = [], input = {}, options = {}) {
  if (!isPlainObject(input)) {
    fail('marker input must be a plain object', 'E_MARKER_INPUT', TypeError);
  }
  if (!isPlainObject(options)) {
    fail('options must be a plain object', 'E_OPTIONS_INPUT', TypeError);
  }
  const timelineDuration =
    options.timelineDuration === undefined
      ? undefined
      : validateTimelineDuration(options.timelineDuration);
  const mergeThreshold = validateMergeThreshold(
    options.mergeThreshold ?? DEFAULT_MERGE_THRESHOLD,
  );
  const list = normalizeMarkers(markers, { timelineDuration });

  const time = nonNegativeTime(input.time, 'marker.time', 'E_TIME_RANGE');
  if (timelineDuration !== undefined && time > timelineDuration) {
    fail(`marker.time outside timeline: ${time}`, 'E_TIME_RANGE');
  }

  const color = normalizeColor(input.color ?? DEFAULT_MARKER_COLOR);
  const name =
    input.name === undefined
      ? nextDefaultMarkerName(list)
      : normalizeMarkerName(input.name);

  // 근접 마커 흡수: 거리 <= threshold 중 가장 가까운 마커(동률이면 이른 시각).
  let nearest = null;
  let nearestDistance = Infinity;
  for (const marker of list) {
    const distance = Math.abs(marker.time - time);
    if (distance > mergeThreshold) continue;
    if (
      distance < nearestDistance ||
      (distance === nearestDistance &&
        nearest &&
        (marker.time < nearest.time ||
          (marker.time === nearest.time && marker.id < nearest.id)))
    ) {
      nearest = marker;
      nearestDistance = distance;
    }
  }
  if (nearest) {
    return Object.freeze({
      markers: list,
      marker: nearest,
      merged: true,
    });
  }

  let id;
  if (input.id !== undefined) {
    id = normalizeId(input.id);
    if (list.some((m) => m.id === id)) {
      fail(`duplicate marker id: ${id}`, 'E_DUPLICATE_ID');
    }
  } else {
    id = nextMarkerId(list);
  }

  const created = Object.freeze({ id, time, name, color });
  const next = list.slice();
  next.push(created);
  next.sort((a, b) => {
    if (a.time !== b.time) return a.time - b.time;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  return Object.freeze({
    markers: Object.freeze(next),
    marker: created,
    merged: false,
  });
}

/** id로 마커 삭제. 없는 id는 예외. */
export function removeMarker(markers = [], id) {
  const list = normalizeMarkers(markers);
  const targetId = normalizeId(id);
  const index = list.findIndex((m) => m.id === targetId);
  if (index === -1) fail(`marker not found: ${targetId}`, 'E_MARKER_NOT_FOUND');
  const next = list.slice();
  next.splice(index, 1);
  return Object.freeze(next);
}

/** id로 마커 이름 변경. 빈 이름·과길이·없는 id는 예외. */
export function renameMarker(markers = [], id, name) {
  const list = normalizeMarkers(markers);
  const targetId = normalizeId(id);
  const nextName = normalizeMarkerName(name);
  const index = list.findIndex((m) => m.id === targetId);
  if (index === -1) fail(`marker not found: ${targetId}`, 'E_MARKER_NOT_FOUND');
  const next = list.slice();
  next[index] = Object.freeze({ ...list[index], name: nextName });
  return Object.freeze(next);
}

/** id로 마커 색상 종류 변경. */
export function setMarkerColor(markers = [], id, color) {
  const list = normalizeMarkers(markers);
  const targetId = normalizeId(id);
  const nextColor = normalizeColor(color);
  const index = list.findIndex((m) => m.id === targetId);
  if (index === -1) fail(`marker not found: ${targetId}`, 'E_MARKER_NOT_FOUND');
  const next = list.slice();
  next[index] = Object.freeze({ ...list[index], color: nextColor });
  return Object.freeze(next);
}

function navigationInputs(markers, time, options) {
  if (!isPlainObject(options)) {
    fail('options must be a plain object', 'E_OPTIONS_INPUT', TypeError);
  }
  const list = normalizeMarkers(markers, options);
  const current = nonNegativeTime(time, 'time', 'E_TIME_RANGE');
  const epsilon =
    options.epsilon === undefined ? TIME_EPSILON : validateEpsilon(options.epsilon);
  return { list, current, epsilon };
}

/** 현재 위치보다 앞선 마커 중 가장 가까운 것. 없으면 null. */
export function findPreviousMarker(markers = [], time, options = {}) {
  const { list, current, epsilon } = navigationInputs(markers, time, options);
  let found = null;
  for (const marker of list) {
    if (marker.time < current - epsilon) found = marker;
    else break;
  }
  return found;
}

/** 현재 위치보다 뒤의 마커 중 가장 가까운 것. 없으면 null. */
export function findNextMarker(markers = [], time, options = {}) {
  const { list, current, epsilon } = navigationInputs(markers, time, options);
  for (const marker of list) {
    if (marker.time > current + epsilon) return marker;
  }
  return null;
}

/**
 * 현재 위치 기준 활성 마커: 현재 위치 이하(허용 오차 포함) 마커 중 마지막 것.
 * 첫 마커 이전이면 null. 플레이헤드가 속한 챕터의 시작 마커와 같다.
 */
export function getActiveMarker(markers = [], time, options = {}) {
  const { list, current, epsilon } = navigationInputs(markers, time, options);
  let active = null;
  for (const marker of list) {
    if (marker.time <= current + epsilon) active = marker;
    else break;
  }
  return active;
}

/** 시간을 [0, timelineDuration]으로 클램프. */
export function clampTimeToTimeline(time, timelineDuration) {
  const current = finiteNumber(time, 'time', 'E_TIME_RANGE');
  const duration = validateTimelineDuration(timelineDuration);
  if (current < 0) return 0;
  if (current > duration) return duration;
  return current;
}

/**
 * 마커 쌍으로 챕터 구간 산출.
 * 각 챕터는 마커에서 시작해 다음 마커에서 끝나며, 마지막 마커는 타임라인 끝까지 이어진다.
 * 빈 목록 -> [], 단일 마커 -> 마커~타임라인 끝 1개 구간.
 */
export function buildChapters(markers = [], timelineDuration, options = {}) {
  const duration = validateTimelineDuration(timelineDuration);
  const list = normalizeMarkers(markers, { ...options, timelineDuration: duration });
  if (list.length === 0) return Object.freeze([]);

  const chapters = list.map((marker, index) => {
    const start = marker.time;
    const end = index + 1 < list.length ? list[index + 1].time : duration;
    return Object.freeze({
      index,
      start,
      end,
      duration: end - start,
      markerId: marker.id,
      name: marker.name,
      color: marker.color,
    });
  });
  return Object.freeze(chapters);
}

/**
 * UI/API가 한 번에 소비하는 종합 상태.
 * currentTime은 타임라인 경계로 클램프하고, 활성/이전/다음 마커와 챕터를 함께 계산한다.
 */
export function buildTimelineMarkerState(input = {}) {
  if (!isPlainObject(input)) {
    fail('state input must be a plain object', 'E_INPUT', TypeError);
  }
  const timelineDuration = validateTimelineDuration(input.timelineDuration);
  const options = {
    ...(isPlainObject(input.options) ? input.options : {}),
    timelineDuration,
  };
  const markers = normalizeMarkers(input.markers ?? [], options);
  const rawTime = input.currentTime ?? 0;
  const currentTime = clampTimeToTimeline(rawTime, timelineDuration);
  const navOptions = {
    timelineDuration,
    epsilon: options.epsilon,
  };
  return Object.freeze({
    version: TIMELINE_MARKER_SCHEMA_VERSION,
    timelineDuration,
    markers,
    currentTime,
    activeMarker: getActiveMarker(markers, currentTime, navOptions),
    previousMarker: findPreviousMarker(markers, currentTime, navOptions),
    nextMarker: findNextMarker(markers, currentTime, navOptions),
    chapters: buildChapters(markers, timelineDuration, navOptions),
  });
}

/**
 * AI/API 레시피 적용: 액션 배열을 순서대로 적용해 새 마커 목록을 반환.
 * 지원 액션: add / remove / rename / color
 */
export function applyMarkerRecipe(markers = [], recipe = [], options = {}) {
  if (!Array.isArray(recipe)) {
    fail('recipe must be an array', 'E_RECIPE_INPUT', TypeError);
  }
  if (!isPlainObject(options)) {
    fail('options must be a plain object', 'E_OPTIONS_INPUT', TypeError);
  }
  const addOptions = { ...options };
  if (options.timelineDuration !== undefined) {
    addOptions.timelineDuration = validateTimelineDuration(options.timelineDuration);
  }
  if (options.mergeThreshold !== undefined) {
    addOptions.mergeThreshold = validateMergeThreshold(options.mergeThreshold);
  }
  let current = normalizeMarkers(markers, {
    timelineDuration: addOptions.timelineDuration,
  });

  for (const [index, step] of recipe.entries()) {
    if (!isPlainObject(step)) {
      fail(`recipe[${index}] must be a plain object`, 'E_RECIPE_STEP', TypeError);
    }
    const action = step.action ?? step.type;
    switch (action) {
      case 'add': {
        const result = addMarker(current, step, addOptions);
        current = result.markers;
        break;
      }
      case 'remove':
        current = removeMarker(current, step.id);
        break;
      case 'rename':
        current = renameMarker(current, step.id, step.name);
        break;
      case 'color':
        current = setMarkerColor(current, step.id, step.color);
        break;
      default:
        fail(`unknown recipe action: ${String(action)}`, 'E_RECIPE_ACTION');
    }
  }
  return current;
}

/** 프로젝트 저장용 직렬화(JSON 문자열). */
export function serializeMarkerState(state = {}) {
  if (!isPlainObject(state)) {
    fail('state must be a plain object', 'E_INPUT', TypeError);
  }
  const timelineDuration = validateTimelineDuration(state.timelineDuration);
  const markers = normalizeMarkers(state.markers ?? [], { timelineDuration });
  const currentTime =
    state.currentTime === undefined
      ? 0
      : clampTimeToTimeline(state.currentTime, timelineDuration);
  return JSON.stringify({
    version: TIMELINE_MARKER_SCHEMA_VERSION,
    timelineDuration,
    currentTime,
    markers: markers.map((m) => ({
      id: m.id,
      time: m.time,
      name: m.name,
      color: m.color,
    })),
  });
}

/** 직렬화 문자열/객체 역직렬화. 버전 불일치·손상 JSON·잘못된 필드는 예외. */
export function deserializeMarkerState(raw) {
  let parsed = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      fail('invalid marker state JSON', 'E_DESERIALIZE');
    }
  }
  if (!isPlainObject(parsed)) {
    fail('state must be an object or JSON string', 'E_DESERIALIZE', TypeError);
  }
  if (parsed.version !== TIMELINE_MARKER_SCHEMA_VERSION) {
    fail(
      `unsupported marker state version: ${String(parsed.version)}`,
      'E_VERSION',
    );
  }
  const timelineDuration = validateTimelineDuration(parsed.timelineDuration);
  const markers = normalizeMarkers(parsed.markers ?? [], { timelineDuration });
  const currentTime =
    parsed.currentTime === undefined
      ? 0
      : clampTimeToTimeline(parsed.currentTime, timelineDuration);
  return Object.freeze({
    version: TIMELINE_MARKER_SCHEMA_VERSION,
    timelineDuration,
    currentTime,
    markers,
  });
}
