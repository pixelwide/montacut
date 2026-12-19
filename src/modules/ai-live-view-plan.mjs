// 몬타컷 AI 실시간 보기 계획 변환기 (의존성 없는 순수 ESM 모듈)
//
// AI 작업 이벤트(클립 선택·자르기·전환·자막·색보정)를
// 재생 순서(playback.order), 속도 배율(speed), 하이라이트 대상(highlights)으로 변환한다.
// 같은 입력은 입력 배열 순서와 무관하게 항상 같은 결과를 낸다(결정적 순서).

export const DEFAULT_POLICY = Object.freeze({
  defaultSpeed: 1,
  minSpeed: 0.25,
  maxSpeed: 4,
  transitionDefaultSec: 0.5,
  timeToleranceSec: 1e-6,
});

export const EVENT_TYPE_RANK = Object.freeze({
  'clip.select': 0,
  trim: 1,
  transition: 2,
  subtitle: 3,
  color: 4,
});

const HIGHLIGHT_KIND_RANK = Object.freeze({
  clip: 0,
  trim: 1,
  color: 2,
  transition: 3,
  subtitle: 4,
});

const TRANSITION_KINDS = new Set(['dissolve', 'fade', 'wipe', 'cut']);

const EVENT_TYPE_ALIASES = Object.freeze({
  'clip.select': 'clip.select',
  'clip select': 'clip.select',
  'clip_select': 'clip.select',
  'clip-select': 'clip.select',
  select: 'clip.select',
  '클립선택': 'clip.select',
  '클립 선택': 'clip.select',
  trim: 'trim',
  'clip.trim': 'trim',
  'clip trim': 'trim',
  'clip_trim': 'trim',
  'clip-trim': 'trim',
  cut: 'trim',
  '자르기': 'trim',
  '트림': 'trim',
  transition: 'transition',
  '전환': 'transition',
  subtitle: 'subtitle',
  sub: 'subtitle',
  '자막': 'subtitle',
  color: 'color',
  'color.grade': 'color',
  'color grade': 'color',
  'color_grade': 'color',
  'color-grade': 'color',
  colorgrade: 'color',
  '색보정': 'color',
  '색 보정': 'color',
});

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isPlainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function fail(code, message, extra = {}) {
  return { level: '오류', code, message, ...extra };
}

function warn(code, message, extra = {}) {
  return { level: '경고', code, message, ...extra };
}

function sortIssues(issues) {
  const levelRank = { '오류': 0, '경고': 1 };
  return [...issues].sort((a, b) =>
    (levelRank[a.level] ?? 9) - (levelRank[b.level] ?? 9) ||
    cmpStr(a.code, b.code) ||
    cmpStr(a.eventId ?? '', b.eventId ?? '') ||
    cmpStr(a.clipId ?? '', b.clipId ?? '') ||
    cmpStr(a.message, b.message)
  );
}

function sortObject(obj) {
  const out = {};
  for (const key of Object.keys(obj).sort(cmpStr)) out[key] = obj[key];
  return out;
}

function emptyPlan(issues, meta = {}) {
  const sorted = sortIssues(issues);
  const errors = sorted.filter((i) => i.level === '오류');
  const warnings = sorted.filter((i) => i.level === '경고');
  return {
    ok: errors.length === 0,
    status: errors.length > 0 ? '오류' : warnings.length > 0 ? '경고' : '통과',
    issues: sorted,
    reasonCodes: [...new Set(sorted.map((i) => i.code))],
    projectId: meta.projectId ?? null,
    playback: { order: [], totalDurationSec: 0, clipOrder: [] },
    speed: { multipliers: [], unique: [], weightedAverage: 0 },
    highlights: [],
    transitions: [],
    subtitles: [],
    colorGrades: [],
    globalColor: null,
    eventOrder: [],
  };
}

export function normalizeEventType(type) {
  if (typeof type !== 'string') return null;
  const key = type.trim().toLowerCase().replace(/\s+/g, ' ');
  return EVENT_TYPE_ALIASES[key] ?? null;
}

export function compareEvents(a, b) {
  return (
    (a.atSec ?? 0) - (b.atSec ?? 0) ||
    (a.sequence ?? Number.POSITIVE_INFINITY) - (b.sequence ?? Number.POSITIVE_INFINITY) ||
    (EVENT_TYPE_RANK[a.type] ?? 99) - (EVENT_TYPE_RANK[b.type] ?? 99) ||
    cmpStr(a.id, b.id)
  );
}

function resolvePolicy(raw) {
  const issues = [];
  const policy = { ...DEFAULT_POLICY };
  if (raw === undefined) return { policy, issues };
  if (!isPlainObject(raw)) {
    issues.push(fail('정책_설정_오류', '정책은 객체여야 합니다.'));
    return { policy, issues };
  }
  for (const key of ['defaultSpeed', 'minSpeed', 'maxSpeed', 'transitionDefaultSec', 'timeToleranceSec']) {
    if (raw[key] === undefined) continue;
    if (!isNum(raw[key])) {
      issues.push(fail('정책_설정_오류', `정책 ${key} 값은 숫자여야 합니다.`));
    } else {
      policy[key] = raw[key];
    }
  }
  if (policy.minSpeed <= 0) {
    issues.push(fail('정책_설정_오류', '최소 배율은 0보다 커야 합니다.'));
  }
  if (policy.maxSpeed < policy.minSpeed) {
    issues.push(fail('정책_설정_오류', '최대 배율은 최소 배율 이상이어야 합니다.'));
  }
  if (policy.defaultSpeed <= 0 || policy.defaultSpeed < policy.minSpeed || policy.defaultSpeed > policy.maxSpeed) {
    issues.push(fail('정책_설정_오류', '기본 배율은 허용 배율 범위 안이어야 합니다.'));
  }
  if (policy.transitionDefaultSec <= 0) {
    issues.push(fail('정책_설정_오류', '기본 전환 길이는 0보다 커야 합니다.'));
  }
  if (policy.timeToleranceSec < 0) {
    issues.push(fail('정책_설정_오류', '시간 허용 오차는 0 이상이어야 합니다.'));
  }
  return { policy, issues };
}

function validateClips(rawClips, policy, issues) {
  const clipMap = new Map();
  if (rawClips === undefined || (Array.isArray(rawClips) && rawClips.length === 0)) {
    issues.push(fail('클립_없음', '클립 목록이 비어 있습니다.'));
    return clipMap;
  }
  if (!Array.isArray(rawClips)) {
    issues.push(fail('클립_목록_오류', '클립 목록은 배열이어야 합니다.'));
    return clipMap;
  }

  for (const raw of rawClips) {
    if (!isPlainObject(raw)) {
      issues.push(fail('클립_필드_오류', '클립 항목은 객체여야 합니다.'));
      continue;
    }
    const id = raw.id;
    if (typeof id !== 'string' || id.length === 0) {
      issues.push(fail('클립_ID_오류', '클립 ID는 비어 있지 않은 문자열이어야 합니다.'));
      continue;
    }
    if (clipMap.has(id)) {
      issues.push(fail('클립_ID_중복', `클립 ID가 중복되었습니다: ${id}`, { clipId: id }));
      continue;
    }

    let valid = true;
    const timelineStartSec = raw.startSec;
    if (!isNum(timelineStartSec) || timelineStartSec < 0) {
      issues.push(fail('클립_필드_오류', `클립 ${id}의 startSec은 0 이상의 숫자여야 합니다.`, { clipId: id }));
      valid = false;
    }
    const mediaDurationSec = raw.durationSec;
    if (!isNum(mediaDurationSec) || mediaDurationSec <= 0) {
      issues.push(fail('클립_필드_오류', `클립 ${id}의 durationSec은 0보다 큰 숫자여야 합니다.`, { clipId: id }));
      valid = false;
    }
    if (raw.label !== undefined && typeof raw.label !== 'string') {
      issues.push(fail('클립_필드_오류', `클립 ${id}의 label은 문자열이어야 합니다.`, { clipId: id }));
      valid = false;
    }

    let sourceInSec = raw.sourceInSec === undefined ? 0 : raw.sourceInSec;
    let sourceOutSec = raw.sourceOutSec === undefined ? mediaDurationSec : raw.sourceOutSec;
    if (!isNum(sourceInSec) || sourceInSec < 0) {
      issues.push(fail('클립_필드_오류', `클립 ${id}의 sourceInSec은 0 이상의 숫자여야 합니다.`, { clipId: id }));
      valid = false;
      sourceInSec = 0;
    }
    if (!isNum(sourceOutSec) || sourceOutSec <= sourceInSec) {
      issues.push(fail('클립_필드_오류', `클립 ${id}의 sourceOutSec은 sourceInSec보다 커야 합니다.`, { clipId: id }));
      valid = false;
      sourceOutSec = isNum(mediaDurationSec) && mediaDurationSec > sourceInSec ? mediaDurationSec : sourceInSec + 1;
    }
    if (isNum(mediaDurationSec) && sourceOutSec > mediaDurationSec) {
      issues.push(fail('클립_필드_오류', `클립 ${id}의 sourceOutSec은 durationSec을 넘을 수 없습니다.`, { clipId: id }));
      valid = false;
    }

    const speed = raw.speed === undefined ? policy.defaultSpeed : raw.speed;
    if (!isNum(speed) || speed <= 0) {
      issues.push(fail('배율_오류', `클립 ${id}의 배율은 0보다 큰 숫자여야 합니다.`, { clipId: id }));
      valid = false;
    } else if (speed < policy.minSpeed || speed > policy.maxSpeed) {
      issues.push(fail('배율_범위_초과', `클립 ${id}의 배율 ${speed}이 허용 범위를 벗어났습니다.`, { clipId: id }));
      valid = false;
    }

    clipMap.set(id, {
      id,
      label: typeof raw.label === 'string' && raw.label.length > 0 ? raw.label : id,
      timelineStartSec: isNum(timelineStartSec) && timelineStartSec >= 0 ? timelineStartSec : 0,
      mediaDurationSec: isNum(mediaDurationSec) && mediaDurationSec > 0 ? mediaDurationSec : 1,
      sourceInSec,
      sourceOutSec,
      speed: isNum(speed) && speed > 0 ? speed : policy.defaultSpeed,
      valid,
    });
  }
  return clipMap;
}

function normalizeAdjustments(raw, issues, eventId) {
  if (!isPlainObject(raw)) {
    issues.push(fail('색보정_설정_오류', '색보정 adjustments는 객체여야 합니다.', { eventId }));
    return null;
  }
  const out = {};
  for (const key of Object.keys(raw).sort(cmpStr)) {
    if (key.length === 0 || !isNum(raw[key])) {
      issues.push(fail('색보정_설정_오류', `색보정 값 ${key || '(빈 키)'}은 유한한 숫자여야 합니다.`, { eventId }));
      return null;
    }
    out[key] = raw[key];
  }
  return out;
}

function normalizeEvents(rawEvents, clipMap, policy, issues) {
  if (rawEvents === undefined) return [];
  if (!Array.isArray(rawEvents)) {
    issues.push(fail('이벤트_목록_오류', '이벤트 목록은 배열이어야 합니다.'));
    return [];
  }

  // 중복 ID는 입력 순서와 무관하게 한 번씩 보고한다.
  const idCounts = new Map();
  for (const raw of rawEvents) {
    if (isPlainObject(raw) && typeof raw.id === 'string' && raw.id.length > 0) {
      idCounts.set(raw.id, (idCounts.get(raw.id) ?? 0) + 1);
    }
  }
  for (const id of [...idCounts.keys()].sort(cmpStr)) {
    if (idCounts.get(id) > 1) {
      issues.push(fail('이벤트_ID_중복', `이벤트 ID가 중복되었습니다: ${id}`, { eventId: id }));
    }
  }

  const normalized = [];
  for (const raw of rawEvents) {
    if (!isPlainObject(raw)) {
      issues.push(fail('이벤트_필드_오류', '이벤트 항목은 객체여야 합니다.'));
      continue;
    }
    const id = raw.id;
    if (typeof id !== 'string' || id.length === 0) {
      issues.push(fail('이벤트_ID_오류', '이벤트 ID는 비어 있지 않은 문자열이어야 합니다.'));
      continue;
    }
    const type = normalizeEventType(raw.type);
    if (!type) {
      issues.push(fail('이벤트_유형_오류', `알 수 없는 이벤트 유형입니다: ${String(raw.type)}`, { eventId: id }));
      continue;
    }
    const atSec = raw.atSec === undefined ? 0 : raw.atSec;
    if (!isNum(atSec) || atSec < 0) {
      issues.push(fail('이벤트_필드_오류', `이벤트 ${id}의 atSec은 0 이상의 숫자여야 합니다.`, { eventId: id }));
      continue;
    }
    let sequence;
    if (raw.sequence !== undefined) {
      if (!isNum(raw.sequence)) {
        issues.push(fail('이벤트_필드_오류', `이벤트 ${id}의 sequence는 숫자여야 합니다.`, { eventId: id }));
        continue;
      }
      sequence = raw.sequence;
    }

    if (type === 'clip.select') {
      const clipId = raw.clipId;
      if (typeof clipId !== 'string' || !clipMap.has(clipId)) {
        issues.push(fail('클립_참조_오류', `이벤트 ${id}가 없는 클립을 선택했습니다: ${String(clipId)}`, { eventId: id }));
        continue;
      }
      let speed;
      if (raw.speed !== undefined) {
        if (!isNum(raw.speed) || raw.speed <= 0) {
          issues.push(fail('배율_오류', `이벤트 ${id}의 배율은 0보다 큰 숫자여야 합니다.`, { eventId: id }));
          continue;
        }
        if (raw.speed < policy.minSpeed || raw.speed > policy.maxSpeed) {
          issues.push(fail('배율_범위_초과', `이벤트 ${id}의 배율 ${raw.speed}이 허용 범위를 벗어났습니다.`, { eventId: id }));
          continue;
        }
        speed = raw.speed;
      }
      normalized.push({ id, type, atSec, sequence, clipId, speed });
      continue;
    }

    if (type === 'trim') {
      const clipId = raw.clipId;
      if (typeof clipId !== 'string' || !clipMap.has(clipId)) {
        issues.push(fail('클립_참조_오류', `이벤트 ${id}가 없는 클립을 잘랐습니다: ${String(clipId)}`, { eventId: id }));
        continue;
      }
      const inSec = raw.inSec ?? raw.startSec;
      const outSec = raw.outSec ?? raw.endSec;
      if (!isNum(inSec) || !isNum(outSec) || inSec < 0 || outSec <= inSec) {
        issues.push(fail('자르기_범위_오류', `이벤트 ${id}의 자르기 범위가 올바르지 않습니다.`, { eventId: id }));
        continue;
      }
      const clip = clipMap.get(clipId);
      if (outSec > clip.mediaDurationSec) {
        issues.push(fail('자르기_범위_오류', `이벤트 ${id}의 자르기 끝이 클립 길이를 넘습니다.`, { eventId: id, clipId }));
        continue;
      }
      normalized.push({ id, type, atSec, sequence, clipId, inSec, outSec });
      continue;
    }

    if (type === 'transition') {
      const fromClipId = raw.fromClipId ?? raw.from;
      const toClipId = raw.toClipId ?? raw.to;
      if (
        typeof fromClipId !== 'string' || !clipMap.has(fromClipId) ||
        typeof toClipId !== 'string' || !clipMap.has(toClipId) ||
        fromClipId === toClipId
      ) {
        issues.push(fail('전환_참조_오류', `이벤트 ${id}의 전환 클립 참조가 올바르지 않습니다.`, { eventId: id }));
        continue;
      }
      const kind = raw.kind === undefined ? 'dissolve' : String(raw.kind).trim().toLowerCase();
      if (!TRANSITION_KINDS.has(kind)) {
        issues.push(fail('전환_종류_오류', `이벤트 ${id}의 전환 종류가 올바르지 않습니다: ${String(raw.kind)}`, { eventId: id }));
        continue;
      }
      let durationSec;
      if (kind === 'cut') {
        if (raw.durationSec !== undefined && (!isNum(raw.durationSec) || raw.durationSec < 0)) {
          issues.push(fail('전환_길이_오류', `이벤트 ${id}의 전환 길이가 올바르지 않습니다.`, { eventId: id }));
          continue;
        }
        durationSec = 0;
      } else {
        durationSec = raw.durationSec === undefined ? policy.transitionDefaultSec : raw.durationSec;
        if (!isNum(durationSec) || durationSec <= 0) {
          issues.push(fail('전환_길이_오류', `이벤트 ${id}의 전환 길이는 0보다 큰 숫자여야 합니다.`, { eventId: id }));
          continue;
        }
      }
      normalized.push({ id, type, atSec, sequence, fromClipId, toClipId, kind, durationSec });
      continue;
    }

    if (type === 'subtitle') {
      const text = raw.text;
      if (typeof text !== 'string' || text.trim().length === 0) {
        issues.push(fail('자막_텍스트_오류', `이벤트 ${id}의 자막 텍스트가 비어 있습니다.`, { eventId: id }));
        continue;
      }
      let startSec;
      let endSec;
      if (raw.startSec !== undefined || raw.endSec !== undefined) {
        startSec = raw.startSec;
        endSec = raw.endSec;
      } else if (raw.durationSec !== undefined) {
        startSec = atSec;
        endSec = atSec + raw.durationSec;
      }
      if (!isNum(startSec) || !isNum(endSec) || startSec < 0 || endSec <= startSec) {
        issues.push(fail('자막_시간_오류', `이벤트 ${id}의 자막 시간 범위가 올바르지 않습니다.`, { eventId: id }));
        continue;
      }
      normalized.push({ id, type, atSec, sequence, text, startSec, endSec });
      continue;
    }

    // color
    const clipId = raw.clipId;
    if (clipId !== undefined && (typeof clipId !== 'string' || !clipMap.has(clipId))) {
      issues.push(fail('클립_참조_오류', `이벤트 ${id}가 없는 클립에 색보정을 적용했습니다: ${String(clipId)}`, { eventId: id }));
      continue;
    }
    let preset;
    if (raw.preset !== undefined) {
      if (typeof raw.preset !== 'string' || raw.preset.trim().length === 0) {
        issues.push(fail('색보정_설정_오류', `이벤트 ${id}의 preset은 비어 있지 않은 문자열이어야 합니다.`, { eventId: id }));
        continue;
      }
      preset = raw.preset;
    }
    let lut;
    if (raw.lut !== undefined) {
      if (typeof raw.lut !== 'string' || raw.lut.trim().length === 0) {
        issues.push(fail('색보정_설정_오류', `이벤트 ${id}의 lut은 비어 있지 않은 문자열이어야 합니다.`, { eventId: id }));
        continue;
      }
      lut = raw.lut;
    }
    let adjustments = {};
    const rawAdjustments = raw.adjustments ?? raw.params;
    if (rawAdjustments !== undefined) {
      const normalizedAdjustments = normalizeAdjustments(rawAdjustments, issues, id);
      if (!normalizedAdjustments) continue;
      adjustments = normalizedAdjustments;
    }
    if (preset === undefined && lut === undefined && Object.keys(adjustments).length === 0) {
      issues.push(fail('색보정_설정_오류', `이벤트 ${id}의 색보정 설정이 비어 있습니다.`, { eventId: id }));
      continue;
    }
    normalized.push({ id, type, atSec, sequence, clipId, preset, lut, adjustments });
  }

  return normalized.sort(compareEvents);
}

function mergeColor(current, ev) {
  const next = current ?? { preset: null, lut: null, adjustments: {}, eventIds: [] };
  if (ev.preset !== undefined) next.preset = ev.preset;
  if (ev.lut !== undefined) next.lut = ev.lut;
  for (const key of Object.keys(ev.adjustments)) next.adjustments[key] = ev.adjustments[key];
  next.eventIds.push(ev.id);
  return next;
}

function colorLabel(ev) {
  if (ev.preset !== undefined) return `색보정: ${ev.preset}`;
  if (ev.lut !== undefined) return `색보정: LUT ${ev.lut}`;
  return '색보정: 사용자 조정';
}

function snapshotColor(color) {
  if (!color) return null;
  return {
    preset: color.preset,
    lut: color.lut,
    adjustments: sortObject(color.adjustments),
    eventIds: [...color.eventIds],
  };
}

export function buildLiveViewPlan(input) {
  const issues = [];
  if (!isPlainObject(input)) {
    return emptyPlan([fail('빈_입력', '입력이 비어 있거나 객체가 아닙니다.')]);
  }

  let projectId = null;
  if (input.projectId !== undefined) {
    if (typeof input.projectId === 'string' && input.projectId.length > 0) {
      projectId = input.projectId;
    } else {
      issues.push(fail('프로젝트_ID_오류', '프로젝트 ID는 비어 있지 않은 문자열이어야 합니다.'));
    }
  }

  const { policy, issues: policyIssues } = resolvePolicy(input.policy);
  issues.push(...policyIssues);

  const clipMap = validateClips(input.clips, policy, issues);
  const events = normalizeEvents(input.events, clipMap, policy, issues);

  if (issues.some((i) => i.level === '오류')) {
    return emptyPlan(issues, { projectId });
  }

  // 1단계: 정렬된 이벤트를 적용해 클립 상태(자르기·배율·색보정)를 만든다.
  const states = new Map();
  for (const clip of clipMap.values()) {
    states.set(clip.id, {
      ...clip,
      selected: false,
      trimEventId: null,
      color: null,
    });
  }
  let globalColor = null;

  for (const ev of events) {
    if (ev.type === 'clip.select') {
      const clip = states.get(ev.clipId);
      clip.selected = true;
      if (ev.speed !== undefined) clip.speed = ev.speed;
    } else if (ev.type === 'trim') {
      const clip = states.get(ev.clipId);
      clip.sourceInSec = ev.inSec;
      clip.sourceOutSec = ev.outSec;
      clip.trimEventId = ev.id;
    } else if (ev.type === 'color') {
      if (ev.clipId !== undefined) {
        const clip = states.get(ev.clipId);
        clip.color = mergeColor(clip.color, ev);
      } else {
        globalColor = mergeColor(globalColor, ev);
      }
    }
  }

  // 2단계: 타임라인 순서(시작 시각, ID)로 재생 세그먼트를 배치한다.
  const orderedClips = [...states.values()].sort(
    (a, b) => a.timelineStartSec - b.timelineStartSec || cmpStr(a.id, b.id)
  );
  const segments = [];
  const segByClip = new Map();
  let cursor = 0;
  for (let i = 0; i < orderedClips.length; i += 1) {
    const clip = orderedClips[i];
    const sourceDurationSec = clip.sourceOutSec - clip.sourceInSec;
    const durationSec = sourceDurationSec / clip.speed;
    const startSec = cursor;
    const endSec = cursor + durationSec;
    cursor = endSec;
    const segment = {
      order: i + 1,
      clipId: clip.id,
      label: clip.label,
      timelineStartSec: clip.timelineStartSec,
      startSec,
      endSec,
      durationSec,
      sourceInSec: clip.sourceInSec,
      sourceOutSec: clip.sourceOutSec,
      sourceDurationSec,
      speed: clip.speed,
      selected: clip.selected,
      trimEventId: clip.trimEventId,
      color: snapshotColor(clip.color),
      eventIds: [],
      transitionIn: null,
      transitionOut: null,
    };
    segments.push(segment);
    segByClip.set(clip.id, segment);
  }
  const totalDurationSec = cursor;
  const tol = policy.timeToleranceSec;

  // 3단계: 전환·자막·하이라이트를 만들고 최종 검증한다.
  const highlights = [];
  const transitions = [];
  const subtitles = [];
  const colorGrades = [];
  const seenTransitions = new Set();

  for (const ev of events) {
    if (ev.type === 'clip.select') {
      const seg = segByClip.get(ev.clipId);
      seg.eventIds.push(ev.id);
      highlights.push({
        eventId: ev.id,
        kind: 'clip',
        targetType: 'clip',
        targetId: ev.clipId,
        clipId: ev.clipId,
        clipIds: [ev.clipId],
        startSec: seg.startSec,
        endSec: seg.endSec,
        label: `클립 선택: ${seg.label}`,
        priority: 1,
        actionAtSec: ev.atSec,
        sourceInSec: seg.sourceInSec,
        sourceOutSec: seg.sourceOutSec,
      });
    } else if (ev.type === 'trim') {
      const seg = segByClip.get(ev.clipId);
      seg.eventIds.push(ev.id);
      highlights.push({
        eventId: ev.id,
        kind: 'trim',
        targetType: 'clip',
        targetId: ev.clipId,
        clipId: ev.clipId,
        clipIds: [ev.clipId],
        startSec: seg.startSec,
        endSec: seg.endSec,
        label: `자르기: ${ev.inSec}–${ev.outSec}s`,
        priority: 2,
        actionAtSec: ev.atSec,
        sourceInSec: ev.inSec,
        sourceOutSec: ev.outSec,
      });
    } else if (ev.type === 'color') {
      let targetType;
      let targetId;
      let clipId;
      let clipIds;
      let startSec;
      let endSec;
      if (ev.clipId !== undefined) {
        const seg = segByClip.get(ev.clipId);
        seg.eventIds.push(ev.id);
        targetType = 'clip';
        targetId = ev.clipId;
        clipId = ev.clipId;
        clipIds = [ev.clipId];
        startSec = seg.startSec;
        endSec = seg.endSec;
      } else {
        targetType = 'global';
        targetId = 'global';
        clipId = null;
        clipIds = segments.map((s) => s.clipId);
        startSec = 0;
        endSec = totalDurationSec;
      }
      const label = colorLabel(ev);
      colorGrades.push({
        eventId: ev.id,
        clipId: ev.clipId ?? null,
        targetType,
        preset: ev.preset ?? null,
        lut: ev.lut ?? null,
        adjustments: sortObject(ev.adjustments),
        label,
      });
      highlights.push({
        eventId: ev.id,
        kind: 'color',
        targetType,
        targetId,
        clipId,
        clipIds,
        startSec,
        endSec,
        label,
        priority: 2,
        actionAtSec: ev.atSec,
      });
    } else if (ev.type === 'transition') {
      const fromSeg = segByClip.get(ev.fromClipId);
      const toSeg = segByClip.get(ev.toClipId);
      if (fromSeg.order + 1 !== toSeg.order) {
        issues.push(fail(
          '전환_인접_오류',
          `이벤트 ${ev.id}의 전환 클립이 재생 순서에서 인접하지 않습니다.`,
          { eventId: ev.id }
        ));
        continue;
      }
      const key = `${ev.fromClipId}->${ev.toClipId}`;
      if (seenTransitions.has(key)) {
        issues.push(fail('전환_중복', `같은 경계에 전환이 중복되었습니다: ${key}`, { eventId: ev.id }));
        continue;
      }
      seenTransitions.add(key);
      if (ev.kind !== 'cut' && ev.durationSec > Math.min(fromSeg.durationSec, toSeg.durationSec) + tol) {
        issues.push(fail(
          '전환_길이_초과',
          `이벤트 ${ev.id}의 전환 길이가 인접 클립 길이를 넘습니다.`,
          { eventId: ev.id }
        ));
        continue;
      }
      const boundary = fromSeg.endSec;
      const half = ev.durationSec / 2;
      const startSec = Math.max(fromSeg.startSec, boundary - half);
      const endSec = Math.min(toSeg.endSec, boundary + half);
      const label = `전환: ${fromSeg.label} → ${toSeg.label} (${ev.kind})`;
      fromSeg.transitionOut = {
        eventId: ev.id,
        kind: ev.kind,
        durationSec: ev.durationSec,
        toClipId: ev.toClipId,
      };
      toSeg.transitionIn = {
        eventId: ev.id,
        kind: ev.kind,
        durationSec: ev.durationSec,
        fromClipId: ev.fromClipId,
      };
      fromSeg.eventIds.push(ev.id);
      toSeg.eventIds.push(ev.id);
      transitions.push({
        eventId: ev.id,
        fromClipId: ev.fromClipId,
        toClipId: ev.toClipId,
        kind: ev.kind,
        durationSec: ev.durationSec,
        atSec: boundary,
        startSec,
        endSec,
        label,
      });
      highlights.push({
        eventId: ev.id,
        kind: 'transition',
        targetType: 'transition',
        targetId: key,
        clipId: null,
        clipIds: [ev.fromClipId, ev.toClipId],
        startSec,
        endSec,
        label,
        priority: 3,
        actionAtSec: ev.atSec,
      });
    } else if (ev.type === 'subtitle') {
      let startSec = ev.startSec;
      let endSec = ev.endSec;
      if (startSec >= totalDurationSec) {
        issues.push(fail(
          '자막_범위_초과',
          `이벤트 ${ev.id}의 자막 시작이 전체 재생 길이를 넘습니다.`,
          { eventId: ev.id }
        ));
        continue;
      }
      if (endSec > totalDurationSec + tol) {
        issues.push(fail(
          '자막_범위_초과',
          `이벤트 ${ev.id}의 자막 끝이 전체 재생 길이를 넘습니다.`,
          { eventId: ev.id }
        ));
        continue;
      }
      if (endSec > totalDurationSec) {
        endSec = totalDurationSec;
        issues.push(warn(
          '자막_범위_보정',
          `이벤트 ${ev.id}의 자막 끝을 전체 재생 길이에 맞춰 보정했습니다.`,
          { eventId: ev.id }
        ));
      }
      if (endSec <= startSec) {
        issues.push(fail('자막_시간_오류', `이벤트 ${ev.id}의 자막 시간 범위가 비었습니다.`, { eventId: ev.id }));
        continue;
      }
      const seg = segments.find((s) => startSec >= s.startSec && startSec < s.endSec) ?? null;
      if (seg) seg.eventIds.push(ev.id);
      const clipId = seg ? seg.clipId : null;
      subtitles.push({
        eventId: ev.id,
        text: ev.text,
        startSec,
        endSec,
        clipId,
        label: ev.text,
      });
      highlights.push({
        eventId: ev.id,
        kind: 'subtitle',
        targetType: 'subtitle',
        targetId: ev.id,
        clipId,
        clipIds: clipId ? [clipId] : [],
        startSec,
        endSec,
        label: ev.text,
        priority: 3,
        actionAtSec: ev.atSec,
      });
    }
  }

  if (issues.some((i) => i.level === '오류')) {
    return emptyPlan(issues, { projectId });
  }

  highlights.sort((a, b) =>
    a.startSec - b.startSec ||
    a.endSec - b.endSec ||
    b.priority - a.priority ||
    (HIGHLIGHT_KIND_RANK[a.kind] ?? 9) - (HIGHLIGHT_KIND_RANK[b.kind] ?? 9) ||
    cmpStr(a.eventId, b.eventId)
  );

  const sortedIssues = sortIssues(issues);
  const warnings = sortedIssues.filter((i) => i.level === '경고');
  const multipliers = segments.map((s) => ({
    clipId: s.clipId,
    speed: s.speed,
    sourceDurationSec: s.sourceDurationSec,
    playbackDurationSec: s.durationSec,
  }));
  const uniqueSpeeds = [...new Set(segments.map((s) => s.speed))].sort((a, b) => a - b);
  const totalSourceDurationSec = segments.reduce((sum, s) => sum + s.sourceDurationSec, 0);

  return {
    ok: true,
    status: warnings.length > 0 ? '경고' : '통과',
    issues: sortedIssues,
    reasonCodes: [...new Set(sortedIssues.map((i) => i.code))],
    projectId,
    playback: {
      order: segments,
      totalDurationSec,
      clipOrder: segments.map((s) => s.clipId),
    },
    speed: {
      multipliers,
      unique: uniqueSpeeds,
      weightedAverage: totalDurationSec > 0 ? totalSourceDurationSec / totalDurationSec : 0,
    },
    highlights,
    transitions,
    subtitles,
    colorGrades,
    globalColor: snapshotColor(globalColor),
    eventOrder: events.map((e) => e.id),
  };
}

export const SYNTHETIC_SAMPLES = [
  {
    name: '전체-편집-흐름',
    input: {
      projectId: 'sample-full',
      clips: [
        { id: 'c1', label: '오프닝', startSec: 0, durationSec: 6 },
        { id: 'c2', label: '본문', startSec: 6, durationSec: 8 },
        { id: 'c3', label: '엔딩', startSec: 14, durationSec: 4 },
      ],
      events: [
        { id: 'e1', type: 'clip.select', atSec: 1, clipId: 'c1' },
        { id: 'e2', type: 'clip.select', atSec: 2, clipId: 'c2', speed: 1.25 },
        { id: 'e3', type: 'trim', atSec: 3, clipId: 'c2', inSec: 1, outSec: 7 },
        { id: 'e4', type: 'transition', atSec: 4, fromClipId: 'c1', toClipId: 'c2', kind: 'dissolve', durationSec: 0.5 },
        { id: 'e5', type: 'subtitle', atSec: 5, startSec: 1, endSec: 4, text: '시작합니다' },
        { id: 'e6', type: 'color', atSec: 6, clipId: 'c1', preset: 'warm', adjustments: { exposure: 0.1 } },
        { id: 'e7', type: 'transition', atSec: 7, fromClipId: 'c2', toClipId: 'c3', kind: 'cut' },
      ],
    },
  },
  {
    name: '동시각-정렬',
    input: {
      projectId: 'sample-tie',
      clips: [
        { id: 'b', startSec: 5, durationSec: 5 },
        { id: 'a', startSec: 0, durationSec: 5 },
      ],
      events: [
        { id: 'ev-z', type: 'color', atSec: 1, clipId: 'a', lut: 'film' },
        { id: 'ev-a', type: 'clip.select', atSec: 1, clipId: 'a' },
        { id: 'ev-m', type: 'subtitle', atSec: 1, startSec: 0, endSec: 2, text: '자막' },
      ],
    },
  },
  {
    name: '자르기-배속',
    input: {
      projectId: 'sample-speed',
      clips: [{ id: 'c1', startSec: 0, durationSec: 12 }],
      events: [
        { id: 't1', type: 'trim', atSec: 0, clipId: 'c1', inSec: 2, outSec: 8 },
        { id: 's1', type: 'clip.select', atSec: 1, clipId: 'c1', speed: 2 },
      ],
    },
  },
  {
    name: '자막-끝-보정',
    input: {
      projectId: 'sample-warn',
      clips: [{ id: 'c1', startSec: 0, durationSec: 4 }],
      events: [
        { id: 'sub1', type: 'subtitle', startSec: 1, endSec: 4 + 1e-9, text: '거의 끝' },
      ],
    },
  },
  {
    name: '참조-오류',
    input: {
      projectId: 'sample-error',
      clips: [{ id: 'c1', startSec: 0, durationSec: 4 }],
      events: [
        { id: 'bad1', type: 'trim', clipId: 'missing', inSec: 0, outSec: 1 },
      ],
    },
  },
];

export function runSamples() {
  return SYNTHETIC_SAMPLES.map(({ name, input }) => {
    const plan = buildLiveViewPlan(input);
    return {
      name,
      ok: plan.ok,
      status: plan.status,
      reasonCodes: plan.reasonCodes,
      clipOrder: plan.playback.clipOrder,
      totalDurationSec: plan.playback.totalDurationSec,
      highlightCount: plan.highlights.length,
    };
  });
}
