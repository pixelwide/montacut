// 몬타컷 AI 가상 커서 계획 생성기 (의존성 없는 순수 ESM 모듈)
//
// AI 작업 단위(작업 ID·라벨·목표 좌표·시각)를
// 가상 커서(색·라벨·목표 좌표·이동 경로·속도·시간) 계획으로 변환한다.
// 같은 입력은 배열 순서와 무관하게 항상 같은 결과를 낸다(결정적 경로·결정적 순서).
// 커서 개수는 policy.maxCursors 로 상한이 걸리며, 초과 작업은 기존 커서에 순환 배정된다.
// 실제 OS 마우스/파일/네트워크/환경 변수에는 접근하지 않는다.

export const MAX_CURSORS = 8;

export const DEFAULT_PALETTE = Object.freeze([
  '#4f8cff',
  '#ff6b6b',
  '#2ecc71',
  '#f5a623',
  '#9b59b6',
  '#1abc9c',
  '#e84393',
  '#8e8e93',
]);

export const DEFAULT_CANVAS = Object.freeze({ width: 1920, height: 1080 });

export const DEFAULT_POLICY = Object.freeze({
  maxCursors: 4,
  minSpeedPxPerSec: 120,
  maxSpeedPxPerSec: 2400,
  defaultSpeedPxPerSec: 800,
  pathSteps: 12,
  curveStrength: 0.18,
  taskGapMs: 120,
  minDurationMs: 120,
  startPoint: Object.freeze({ x: 0, y: 0 }),
  palette: DEFAULT_PALETTE,
});

const HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/;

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
    cmpStr(a.taskId ?? '', b.taskId ?? '') ||
    cmpStr(a.message, b.message)
  );
}

// -0 을 0 으로 정규화하고 소수 셋째 자리까지 반올림한다(결정적 직렬화).
function round3(v) {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? 0 : r;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// FNV-1a 32비트 해시: 경로 곡률 방향/세기를 결정적으로 만들기 위한 순수 함수.
export function hash32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

// '#abc' / '#AABBCC' → 소문자 6자리 '#aabbcc', 형식 오류면 null.
export function normalizeHexColor(value) {
  if (typeof value !== 'string') return null;
  const s = value.trim().toLowerCase();
  if (!HEX_RE.test(s)) return null;
  if (s.length === 4) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  }
  return s;
}

export function compareTasks(a, b) {
  const at = (a.atMs ?? 0) - (b.atMs ?? 0);
  if (at !== 0) return at;
  const sa = a.sequence ?? Number.POSITIVE_INFINITY;
  const sb = b.sequence ?? Number.POSITIVE_INFINITY;
  if (sa !== sb) return sa - sb;
  return cmpStr(a.id, b.id);
}

function resolveCanvas(raw, issues) {
  if (raw === undefined) return { ...DEFAULT_CANVAS };
  if (!isPlainObject(raw)) {
    issues.push(fail('캔버스_설정_오류', '캔버스는 객체여야 합니다.'));
    return { ...DEFAULT_CANVAS };
  }
  const width = raw.width === undefined ? DEFAULT_CANVAS.width : raw.width;
  const height = raw.height === undefined ? DEFAULT_CANVAS.height : raw.height;
  let valid = true;
  if (!isNum(width) || width <= 0) {
    issues.push(fail('캔버스_설정_오류', '캔버스 width는 0보다 큰 숫자여야 합니다.'));
    valid = false;
  }
  if (!isNum(height) || height <= 0) {
    issues.push(fail('캔버스_설정_오류', '캔버스 height는 0보다 큰 숫자여야 합니다.'));
    valid = false;
  }
  return {
    width: valid ? width : DEFAULT_CANVAS.width,
    height: valid ? height : DEFAULT_CANVAS.height,
  };
}

function resolvePolicy(raw, canvas, issues) {
  const policy = {
    ...DEFAULT_POLICY,
    startPoint: { ...DEFAULT_POLICY.startPoint },
    palette: [...DEFAULT_POLICY.palette],
  };
  if (raw === undefined) return policy;
  if (!isPlainObject(raw)) {
    issues.push(fail('정책_설정_오류', '정책은 객체여야 합니다.'));
    return policy;
  }

  if (raw.maxCursors !== undefined) {
    if (!Number.isInteger(raw.maxCursors) || raw.maxCursors < 1 || raw.maxCursors > MAX_CURSORS) {
      issues.push(fail(
        '정책_설정_오류',
        `maxCursors는 1 이상 ${MAX_CURSORS} 이하의 정수여야 합니다.`
      ));
    } else {
      policy.maxCursors = raw.maxCursors;
    }
  }

  for (const key of ['minSpeedPxPerSec', 'maxSpeedPxPerSec', 'defaultSpeedPxPerSec']) {
    if (raw[key] === undefined) continue;
    if (!isNum(raw[key]) || raw[key] <= 0) {
      issues.push(fail('정책_설정_오류', `정책 ${key} 값은 0보다 큰 숫자여야 합니다.`));
    } else {
      policy[key] = raw[key];
    }
  }
  if (policy.minSpeedPxPerSec > policy.maxSpeedPxPerSec) {
    issues.push(fail('정책_설정_오류', '최소 속도는 최대 속도 이하여야 합니다.'));
  }
  if (
    policy.defaultSpeedPxPerSec < policy.minSpeedPxPerSec ||
    policy.defaultSpeedPxPerSec > policy.maxSpeedPxPerSec
  ) {
    issues.push(fail('정책_설정_오류', '기본 속도는 허용 속도 범위 안이어야 합니다.'));
  }

  if (raw.pathSteps !== undefined) {
    if (!Number.isInteger(raw.pathSteps) || raw.pathSteps < 2 || raw.pathSteps > 64) {
      issues.push(fail('정책_설정_오류', 'pathSteps는 2 이상 64 이하의 정수여야 합니다.'));
    } else {
      policy.pathSteps = raw.pathSteps;
    }
  }

  if (raw.curveStrength !== undefined) {
    if (!isNum(raw.curveStrength) || raw.curveStrength < 0 || raw.curveStrength > 0.5) {
      issues.push(fail('정책_설정_오류', 'curveStrength는 0 이상 0.5 이하의 숫자여야 합니다.'));
    } else {
      policy.curveStrength = raw.curveStrength;
    }
  }

  if (raw.taskGapMs !== undefined) {
    if (!isNum(raw.taskGapMs) || raw.taskGapMs < 0) {
      issues.push(fail('정책_설정_오류', 'taskGapMs는 0 이상의 숫자여야 합니다.'));
    } else {
      policy.taskGapMs = raw.taskGapMs;
    }
  }

  if (raw.minDurationMs !== undefined) {
    if (!isNum(raw.minDurationMs) || raw.minDurationMs < 0) {
      issues.push(fail('정책_설정_오류', 'minDurationMs는 0 이상의 숫자여야 합니다.'));
    } else {
      policy.minDurationMs = raw.minDurationMs;
    }
  }

  if (raw.startPoint !== undefined) {
    if (
      !isPlainObject(raw.startPoint) ||
      !isNum(raw.startPoint.x) ||
      !isNum(raw.startPoint.y)
    ) {
      issues.push(fail('정책_설정_오류', 'startPoint는 유한한 x, y 숫자를 가진 객체여야 합니다.'));
    } else if (
      raw.startPoint.x < 0 || raw.startPoint.x > canvas.width ||
      raw.startPoint.y < 0 || raw.startPoint.y > canvas.height
    ) {
      issues.push(fail('정책_설정_오류', 'startPoint는 캔버스 범위 안이어야 합니다.'));
    } else {
      policy.startPoint = { x: raw.startPoint.x, y: raw.startPoint.y };
    }
  }

  if (raw.palette !== undefined) {
    if (!Array.isArray(raw.palette) || raw.palette.length === 0) {
      issues.push(fail('정책_설정_오류', 'palette는 비어 있지 않은 색상 배열이어야 합니다.'));
    } else {
      const normalized = [];
      let valid = true;
      for (const c of raw.palette) {
        const hex = normalizeHexColor(c);
        if (!hex) {
          valid = false;
          break;
        }
        normalized.push(hex);
      }
      if (!valid) {
        issues.push(fail('정책_설정_오류', 'palette의 모든 색상은 #rgb 또는 #rrggbb 형식이어야 합니다.'));
      } else {
        policy.palette = normalized;
      }
    }
  }

  return policy;
}

function normalizeTasks(rawTasks, canvas, policy, issues) {
  if (rawTasks === undefined) return [];
  if (!Array.isArray(rawTasks)) {
    issues.push(fail('작업_목록_오류', '작업 목록은 배열이어야 합니다.'));
    return [];
  }

  // 중복 ID는 입력 순서와 무관하게 한 번씩 보고한다.
  const idCounts = new Map();
  for (const raw of rawTasks) {
    if (isPlainObject(raw) && typeof raw.id === 'string' && raw.id.length > 0) {
      idCounts.set(raw.id, (idCounts.get(raw.id) ?? 0) + 1);
    }
  }
  for (const id of [...idCounts.keys()].sort(cmpStr)) {
    if (idCounts.get(id) > 1) {
      issues.push(fail('작업_ID_중복', `작업 ID가 중복되었습니다: ${id}`, { taskId: id }));
    }
  }

  const seen = new Set();
  const tasks = [];
  for (const raw of rawTasks) {
    if (!isPlainObject(raw)) {
      issues.push(fail('작업_필드_오류', '작업 항목은 객체여야 합니다.'));
      continue;
    }
    const id = raw.id;
    if (typeof id !== 'string' || id.length === 0) {
      issues.push(fail('작업_ID_오류', '작업 ID는 비어 있지 않은 문자열이어야 합니다.'));
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);

    let valid = true;

    let label = id;
    if (raw.label !== undefined) {
      if (typeof raw.label !== 'string') {
        issues.push(fail('작업_필드_오류', `작업 ${id}의 label은 문자열이어야 합니다.`, { taskId: id }));
        valid = false;
      } else if (raw.label.trim().length > 0) {
        label = raw.label;
      }
    }

    const rawTarget = raw.target !== undefined ? raw.target : { x: raw.x, y: raw.y };
    let target = null;
    if (!isPlainObject(rawTarget) || !isNum(rawTarget.x) || !isNum(rawTarget.y)) {
      issues.push(fail(
        '목표_좌표_오류',
        `작업 ${id}의 목표 좌표는 유한한 x, y 숫자여야 합니다.`,
        { taskId: id }
      ));
      valid = false;
    } else if (
      rawTarget.x < 0 || rawTarget.x > canvas.width ||
      rawTarget.y < 0 || rawTarget.y > canvas.height
    ) {
      issues.push(fail(
        '좌표_범위_초과',
        `작업 ${id}의 목표 좌표가 캔버스 범위를 벗어났습니다.`,
        { taskId: id }
      ));
      valid = false;
    } else {
      target = { x: rawTarget.x, y: rawTarget.y };
    }

    let atMs = 0;
    if (raw.atMs !== undefined) {
      if (!isNum(raw.atMs) || raw.atMs < 0) {
        issues.push(fail('작업_필드_오류', `작업 ${id}의 atMs는 0 이상의 숫자여야 합니다.`, { taskId: id }));
        valid = false;
      } else {
        atMs = raw.atMs;
      }
    }

    let sequence;
    if (raw.sequence !== undefined) {
      if (!isNum(raw.sequence)) {
        issues.push(fail('작업_필드_오류', `작업 ${id}의 sequence는 숫자여야 합니다.`, { taskId: id }));
        valid = false;
      } else {
        sequence = raw.sequence;
      }
    }

    let speedPxPerSec = policy.defaultSpeedPxPerSec;
    if (raw.speedPxPerSec !== undefined) {
      if (!isNum(raw.speedPxPerSec) || raw.speedPxPerSec <= 0) {
        issues.push(fail('속도_오류', `작업 ${id}의 speedPxPerSec은 0보다 큰 숫자여야 합니다.`, { taskId: id }));
        valid = false;
      } else if (
        raw.speedPxPerSec < policy.minSpeedPxPerSec ||
        raw.speedPxPerSec > policy.maxSpeedPxPerSec
      ) {
        issues.push(fail(
          '속도_범위_초과',
          `작업 ${id}의 속도 ${raw.speedPxPerSec}이 허용 범위를 벗어났습니다.`,
          { taskId: id }
        ));
        valid = false;
      } else {
        speedPxPerSec = raw.speedPxPerSec;
      }
    }

    let color = null;
    if (raw.color !== undefined) {
      const hex = normalizeHexColor(raw.color);
      if (!hex) {
        issues.push(fail(
          '색상_형식_오류',
          `작업 ${id}의 color는 #rgb 또는 #rrggbb 형식이어야 합니다.`,
          { taskId: id }
        ));
        valid = false;
      } else {
        color = hex;
      }
    }

    if (valid && target) {
      tasks.push({ id, label, target, atMs, sequence, speedPxPerSec, color });
    }
  }
  return tasks;
}

function buildPath({
  from,
  to,
  distancePx,
  durationMs,
  startMs,
  endMs,
  steps,
  curveStrength,
  canvas,
  seed,
}) {
  const points = [];
  if (distancePx === 0) {
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      const atMs = i === 0 ? startMs : i === steps ? endMs : round3(startMs + durationMs * t);
      points.push({ x: round3(from.x), y: round3(from.y), t: round3(t), atMs });
    }
    return points;
  }

  const h = hash32(seed);
  const side = (h & 1) === 0 ? 1 : -1;
  const magUnit = ((h >>> 1) & 0xffff) / 0xffff;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const nx = -dy / distancePx;
  const ny = dx / distancePx;
  const offset = distancePx * curveStrength * (0.35 + 0.65 * magUnit) * side;
  const cx = clamp((from.x + to.x) / 2 + nx * offset, 0, canvas.width);
  const cy = clamp((from.y + to.y) / 2 + ny * offset, 0, canvas.height);

  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    let x;
    let y;
    if (i === 0) {
      x = from.x;
      y = from.y;
    } else if (i === steps) {
      x = to.x;
      y = to.y;
    } else {
      const u = 1 - t;
      x = u * u * from.x + 2 * u * t * cx + t * t * to.x;
      y = u * u * from.y + 2 * u * t * cy + t * t * to.y;
    }
    const atMs = i === 0 ? startMs : i === steps ? endMs : round3(startMs + durationMs * t);
    points.push({ x: round3(x), y: round3(y), t: round3(t), atMs });
  }
  return points;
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
    canvas: meta.canvas ?? null,
    cursorCount: 0,
    cursors: [],
    timeline: [],
    summary: {
      taskCount: 0,
      cursorCount: 0,
      maxCursors: meta.maxCursors ?? DEFAULT_POLICY.maxCursors,
      capped: false,
      totalDistancePx: 0,
      totalMoveDurationMs: 0,
      makespanMs: 0,
      pathSteps: meta.pathSteps ?? DEFAULT_POLICY.pathSteps,
    },
  };
}

export function buildCursorPlan(input) {
  const issues = [];
  if (!isPlainObject(input)) {
    return emptyPlan([fail('빈_입력', '입력이 비어 있거나 객체가 아닙니다.')]);
  }

  const canvas = resolveCanvas(input.canvas, issues);
  const policy = resolvePolicy(input.policy, canvas, issues);
  const tasks = normalizeTasks(input.tasks, canvas, policy, issues);

  if (issues.some((i) => i.level === '오류')) {
    return emptyPlan(issues, {
      canvas,
      maxCursors: policy.maxCursors,
      pathSteps: policy.pathSteps,
    });
  }

  const ordered = [...tasks].sort(compareTasks);

  // 작업 수가 상한을 넘으면 기존 커서에 순환 배정한다.
  const cursorCount = Math.min(ordered.length, policy.maxCursors);
  const capped = ordered.length > policy.maxCursors;
  if (capped) {
    issues.push(warn(
      '커서_상한_적용',
      `작업 ${ordered.length}건을 커서 상한 ${policy.maxCursors}개에 순환 배정했습니다.`
    ));
  }

  const lanes = Array.from({ length: cursorCount }, (_, index) => ({
    index,
    tasks: [],
  }));
  for (let i = 0; i < ordered.length; i += 1) {
    lanes[i % cursorCount].tasks.push(ordered[i]);
  }

  const cursors = [];
  const allMoves = [];

  for (const lane of lanes) {
    const index = lane.index;
    const cursorId = `cursor-${index + 1}`;
    const firstTaskColor = lane.tasks.find((t) => t.color)?.color ?? null;
    const color = firstTaskColor ?? policy.palette[index % policy.palette.length];

    let position = { ...policy.startPoint };
    let availableMs = 0;
    const moves = [];

    for (const task of lane.tasks) {
      const from = { x: position.x, y: position.y };
      const to = { x: task.target.x, y: task.target.y };
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const distancePx = Math.hypot(dx, dy);
      const speedPxPerSec = task.speedPxPerSec;

      const rawDurationMs = distancePx > 0 ? (distancePx / speedPxPerSec) * 1000 : 0;
      const durationMs = round3(
        distancePx > 0 ? Math.max(rawDurationMs, policy.minDurationMs) : 0
      );
      const startMs = round3(Math.max(availableMs, task.atMs));
      const endMs = round3(startMs + durationMs);

      const seed = `${cursorId}|${task.id}|${from.x},${from.y}|${to.x},${to.y}`;
      const path = buildPath({
        from,
        to,
        distancePx,
        durationMs,
        startMs,
        endMs,
        steps: policy.pathSteps,
        curveStrength: policy.curveStrength,
        canvas,
        seed,
      });

      const move = {
        cursorId,
        cursorIndex: index,
        color,
        taskId: task.id,
        label: task.label,
        from: { x: round3(from.x), y: round3(from.y) },
        to: { x: round3(to.x), y: round3(to.y) },
        distancePx: round3(distancePx),
        speedPxPerSec,
        durationMs,
        startMs,
        endMs,
        durationClamped: distancePx > 0 && rawDurationMs < policy.minDurationMs,
        path,
      };

      moves.push(move);
      allMoves.push(move);
      position = { x: to.x, y: to.y };
      availableMs = round3(endMs + policy.taskGapMs);
    }

    const totalDistancePx = round3(
      moves.reduce((sum, m) => sum + m.distancePx, 0)
    );
    const totalMoveDurationMs = round3(
      moves.reduce((sum, m) => sum + m.durationMs, 0)
    );

    cursors.push({
      id: cursorId,
      index,
      color,
      label: `커서 ${index + 1}`,
      taskIds: moves.map((m) => m.taskId),
      labels: moves.map((m) => m.label),
      startMs: moves.length > 0 ? moves[0].startMs : 0,
      endMs: moves.length > 0 ? moves[moves.length - 1].endMs : 0,
      totalDistancePx,
      totalMoveDurationMs,
      moves,
    });
  }

  const timeline = [...allMoves].sort((a, b) =>
    a.startMs - b.startMs ||
    a.endMs - b.endMs ||
    a.cursorIndex - b.cursorIndex ||
    cmpStr(a.taskId, b.taskId)
  );

  const sortedIssues = sortIssues(issues);
  const warnings = sortedIssues.filter((i) => i.level === '경고');
  const totalDistancePx = round3(cursors.reduce((sum, c) => sum + c.totalDistancePx, 0));
  const totalMoveDurationMs = round3(
    cursors.reduce((sum, c) => sum + c.totalMoveDurationMs, 0)
  );
  const makespanMs = round3(
    timeline.reduce((max, m) => (m.endMs > max ? m.endMs : max), 0)
  );

  return {
    ok: true,
    status: warnings.length > 0 ? '경고' : '통과',
    issues: sortedIssues,
    reasonCodes: [...new Set(sortedIssues.map((i) => i.code))],
    canvas: { width: canvas.width, height: canvas.height },
    cursorCount: cursors.length,
    cursors,
    timeline,
    summary: {
      taskCount: ordered.length,
      cursorCount: cursors.length,
      maxCursors: policy.maxCursors,
      capped,
      totalDistancePx,
      totalMoveDurationMs,
      makespanMs,
      pathSteps: policy.pathSteps,
    },
  };
}

export const SYNTHETIC_SAMPLES = [
  {
    name: '작업-3건-기본',
    input: {
      canvas: { width: 1920, height: 1080 },
      tasks: [
        { id: 't1', label: '클립 선택', atMs: 0, target: { x: 400, y: 300 } },
        { id: 't2', label: '자르기', atMs: 900, target: { x: 1200, y: 500 } },
        { id: 't3', label: '색보정', atMs: 2200, target: { x: 1600, y: 800 } },
      ],
    },
  },
  {
    name: '커서-상한-재사용',
    input: {
      canvas: { width: 1280, height: 720 },
      policy: { maxCursors: 2 },
      tasks: [
        { id: 't1', atMs: 0, target: { x: 100, y: 100 } },
        { id: 't2', atMs: 0, target: { x: 300, y: 200 } },
        { id: 't3', atMs: 0, target: { x: 500, y: 300 } },
        { id: 't4', atMs: 0, target: { x: 700, y: 400 } },
        { id: 't5', atMs: 0, target: { x: 900, y: 500 } },
      ],
    },
  },
  {
    name: '동시각-정렬',
    input: {
      canvas: { width: 1000, height: 800 },
      tasks: [
        { id: 'z-task', label: 'Z', atMs: 500, target: { x: 500, y: 400 } },
        { id: 'a-task', label: 'A', atMs: 500, target: { x: 100, y: 100 } },
        { id: 'm-task', label: 'M', atMs: 500, sequence: 1, target: { x: 300, y: 200 } },
        { id: 'm-task-2', label: 'M2', atMs: 500, sequence: 2, target: { x: 700, y: 600 } },
      ],
    },
  },
  {
    name: '속도-하한-보정',
    input: {
      canvas: { width: 800, height: 600 },
      policy: { minDurationMs: 400 },
      tasks: [
        { id: 't1', atMs: 0, target: { x: 5, y: 0 }, speedPxPerSec: 200 },
      ],
    },
  },
  {
    name: '좌표-오류',
    input: {
      canvas: { width: 640, height: 480 },
      tasks: [
        { id: 't1', target: { x: 900, y: 200 } },
      ],
    },
  },
];

export function runSamples() {
  return SYNTHETIC_SAMPLES.map(({ name, input }) => {
    const plan = buildCursorPlan(input);
    return {
      name,
      ok: plan.ok,
      status: plan.status,
      reasonCodes: plan.reasonCodes,
      taskCount: plan.summary.taskCount,
      cursorCount: plan.cursorCount,
      makespanMs: plan.summary.makespanMs,
      cursorTaskIds: plan.cursors.map((c) => c.taskIds),
    };
  });
}
