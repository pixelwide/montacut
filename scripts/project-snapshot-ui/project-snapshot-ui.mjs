/**
 * 프로젝트 스냅샷 목록 UI 순수 모듈 (DOM 의존 없음).
 * 목록 정렬/그룹핑, 이름 변경, 고정 토글, 자동 스냅샷 정리 후보,
 * 복원 지점 선택 미리보기, 상태 직렬화만 담당한다. 실제 삭제/저장은 하지 않는다.
 */
export const SNAPSHOT_KIND = Object.freeze({ MANUAL: 'manual', AUTO: 'auto' });
export const SNAPSHOT_SORT_FIELDS = Object.freeze(['createdAt', 'sizeBytes', 'name', 'kind']);
export const SNAPSHOT_NAME_MAX = 60;
export const STATE_VERSION = 1;

export class SnapshotError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'SnapshotError';
    this.code = code;
  }
}

const fail = (code, message) => { throw new SnapshotError(code, message); };

function parseTime(value, label = 'createdAt') {
  let ms = value;
  if (typeof value === 'string') {
    if (!value.trim()) fail('INVALID_TIME', `${label}: empty time string`);
    ms = Date.parse(value);
  }
  if (typeof ms !== 'number' || !Number.isInteger(ms) || ms < 0) {
    fail('INVALID_TIME', `${label}: expected epoch ms or ISO date`);
  }
  return ms;
}

function parseSize(value) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    fail('INVALID_SIZE', 'sizeBytes: expected non-negative safe integer');
  }
  return value;
}

function parseName(value) {
  if (typeof value !== 'string') fail('INVALID_NAME', 'name: expected string');
  const name = value.trim();
  if (!name) fail('INVALID_NAME', 'name: empty');
  if (name.length > SNAPSHOT_NAME_MAX) fail('INVALID_NAME', `name: over ${SNAPSHOT_NAME_MAX} chars`);
  return name;
}

const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** 입력을 검증해 정규화된 스냅샷 객체로 변환한다. */
export function normalizeSnapshot(input, existing = []) {
  if (!input || typeof input !== 'object') fail('INVALID_SNAPSHOT', 'snapshot: expected object');
  const id = typeof input.id === 'string' ? input.id.trim() : '';
  if (!id) fail('INVALID_ID', 'id: expected non-empty string');
  const kind = input.kind;
  if (kind !== SNAPSHOT_KIND.MANUAL && kind !== SNAPSHOT_KIND.AUTO) {
    fail('INVALID_KIND', "kind: expected 'manual' or 'auto'");
  }
  const name = parseName(input.name);
  const createdAt = parseTime(input.createdAt);
  const sizeBytes = parseSize(input.sizeBytes);
  if (input.pinned !== undefined && typeof input.pinned !== 'boolean') {
    fail('INVALID_PINNED', 'pinned: expected boolean');
  }
  if (existing.some((s) => s.id === id)) fail('DUPLICATE_ID', `duplicate id: ${id}`);
  if (existing.some((s) => sameName(s.name, name))) fail('DUPLICATE_NAME', `duplicate name: ${name}`);
  const snap = { id, kind, name, createdAt, sizeBytes, pinned: input.pinned === true };
  if (input.stats !== undefined) snap.stats = parseStats(input.stats, 'stats');
  return snap;
}

/** 새 스냅샷을 검증해 목록 끝에 추가한 새 배열을 반환한다. */
export function addSnapshot(snapshots, input) {
  return [...snapshots, normalizeSnapshot(input, snapshots)];
}

function compareText(a, b) {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x < y ? -1 : x > y ? 1 : 0;
}

/** 정렬된 새 배열을 반환한다. direction 기본값은 최신순(desc). */
export function sortSnapshots(snapshots, { by = 'createdAt', direction = 'desc' } = {}) {
  if (!SNAPSHOT_SORT_FIELDS.includes(by)) fail('INVALID_SORT', `unknown sort field: ${by}`);
  if (direction !== 'asc' && direction !== 'desc') fail('INVALID_SORT', `unknown direction: ${direction}`);
  const sign = direction === 'asc' ? 1 : -1;
  return [...snapshots].sort((a, b) => {
    let cmp = 0;
    if (by === 'name' || by === 'kind') cmp = compareText(String(a[by]), String(b[by]));
    else cmp = a[by] - b[by];
    if (cmp !== 0) return cmp * sign;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/** 날짜(UTC YYYY-MM-DD)별로 묶어 [{ date, snapshots }]를 반환한다. 그룹 순서는 정렬 결과를 따른다. */
export function groupSnapshotsByDate(snapshots, sortOptions = {}) {
  const ordered = sortSnapshots(snapshots, sortOptions);
  const groups = new Map();
  for (const snap of ordered) {
    const date = new Date(snap.createdAt).toISOString().slice(0, 10);
    if (!groups.has(date)) groups.set(date, []);
    groups.get(date).push(snap);
  }
  return [...groups.entries()].map(([date, items]) => ({ date, snapshots: items }));
}

/** 이름을 변경한 새 목록을 반환한다. 중복 이름(대소문자 무시)은 거부한다. */
export function renameSnapshot(snapshots, id, nextName) {
  const target = snapshots.find((s) => s.id === id);
  if (!target) fail('NOT_FOUND', `snapshot not found: ${id}`);
  const name = parseName(nextName);
  if (snapshots.some((s) => s.id !== id && sameName(s.name, name))) {
    fail('DUPLICATE_NAME', `duplicate name: ${name}`);
  }
  return snapshots.map((s) => (s.id === id ? { ...s, name } : s));
}

/** 고정 상태를 토글(또는 명시값으로 설정)한 새 목록을 반환한다. */
export function togglePin(snapshots, id, pinned) {
  const target = snapshots.find((s) => s.id === id);
  if (!target) fail('NOT_FOUND', `snapshot not found: ${id}`);
  if (pinned !== undefined && typeof pinned !== 'boolean') fail('INVALID_PINNED', 'pinned: expected boolean');
  const next = pinned === undefined ? !target.pinned : pinned;
  return snapshots.map((s) => (s.id === id ? { ...s, pinned: next } : s));
}

/**
 * 자동 스냅샷 보관 정책: 고정되지 않은 자동 스냅샷이 maxAutoSnapshots를 넘으면
 * 오래된 것부터 정리 후보(removeCandidates)로 산출한다. 실제 삭제는 호출자 몫.
 */
export function computeAutoCleanupCandidates(snapshots, { maxAutoSnapshots } = {}) {
  if (!Number.isSafeInteger(maxAutoSnapshots) || maxAutoSnapshots < 0) {
    fail('INVALID_LIMIT', 'maxAutoSnapshots: expected non-negative integer');
  }
  const unpinnedAuto = snapshots
    .filter((s) => s.kind === SNAPSHOT_KIND.AUTO && !s.pinned)
    .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const excess = Math.max(0, unpinnedAuto.length - maxAutoSnapshots);
  const removeCandidates = unpinnedAuto.slice(0, excess);
  const removeIds = new Set(removeCandidates.map((s) => s.id));
  return { removeCandidates, keep: snapshots.filter((s) => !removeIds.has(s.id)) };
}

function parseStats(stats, label) {
  if (!stats || typeof stats !== 'object') fail('INVALID_STATS', `${label}: expected object`);
  const clipCount = stats.clipCount;
  const durationMs = stats.durationMs;
  if (!Number.isSafeInteger(clipCount) || clipCount < 0) fail('INVALID_STATS', `${label}.clipCount`);
  if (!Number.isSafeInteger(durationMs) || durationMs < 0) fail('INVALID_STATS', `${label}.durationMs`);
  return { clipCount, durationMs };
}

/** 복원 지점(target)과 현재 상태(current)의 차이. delta = current - target (양수면 현재가 더 큼). */
export function summarizeRestoreDiff(target, current) {
  const t = parseStats(target, 'target');
  const c = parseStats(current, 'current');
  const clipCountDelta = c.clipCount - t.clipCount;
  const durationMsDelta = c.durationMs - t.durationMs;
  return { clipCountDelta, durationMsDelta, hasChanges: clipCountDelta !== 0 || durationMsDelta !== 0 };
}

/** 복원 전 자동 스냅샷 필요 여부 판정. */
export function shouldAutoSnapshotBeforeRestore({
  hasChanges,
  enabled = true,
  lastAutoSnapshotAt = null,
  now = Date.now(),
  cooldownMs = 0,
} = {}) {
  if (typeof hasChanges !== 'boolean') fail('INVALID_INPUT', 'hasChanges: expected boolean');
  if (!Number.isSafeInteger(cooldownMs) || cooldownMs < 0) fail('INVALID_INPUT', 'cooldownMs: expected non-negative integer');
  if (!enabled) return { required: false, reason: 'disabled' };
  if (!hasChanges) return { required: false, reason: 'no-changes' };
  if (lastAutoSnapshotAt !== null && lastAutoSnapshotAt !== undefined) {
    const last = parseTime(lastAutoSnapshotAt, 'lastAutoSnapshotAt');
    const nowMs = parseTime(now, 'now');
    if (nowMs - last < cooldownMs) return { required: false, reason: 'cooldown' };
  }
  return { required: true, reason: 'changed' };
}

/** 초기 UI 상태를 만든다. */
export function createSnapshotState(snapshots = []) {
  const normalized = snapshots.map((s, i) => normalizeSnapshot(s, snapshots.slice(0, i)));
  return { snapshots: normalized, selectedId: null, restorePreview: null };
}

/**
 * 복원 지점을 선택하고 차이 요약/자동 스냅샷 판정을 상태에 반영한다.
 * id가 null이면 선택 해제. 입력 상태는 변경하지 않는다.
 */
export function selectRestorePoint(state, id, currentStats, options = {}) {
  if (!state || !Array.isArray(state.snapshots)) fail('INVALID_STATE', 'state: expected snapshots array');
  if (id === null) return { ...state, selectedId: null, restorePreview: null };
  const target = state.snapshots.find((s) => s.id === id);
  if (!target) fail('NOT_FOUND', `snapshot not found: ${id}`);
  const { targetStats = target.stats ?? { clipCount: 0, durationMs: 0 }, ...rest } = options;
  const diff = summarizeRestoreDiff(targetStats, currentStats);
  const autoSnapshot = shouldAutoSnapshotBeforeRestore({ hasChanges: diff.hasChanges, ...rest });
  return {
    ...state,
    selectedId: id,
    restorePreview: { snapshotId: id, snapshotName: target.name, diff, autoSnapshot },
  };
}

/** 상태를 JSON 문자열로 직렬화한다. */
export function serializeState(state) {
  if (!state || !Array.isArray(state.snapshots)) fail('INVALID_STATE', 'state: expected snapshots array');
  return JSON.stringify({
    version: STATE_VERSION,
    snapshots: state.snapshots,
    selectedId: state.selectedId ?? null,
    restorePreview: state.restorePreview ?? null,
  });
}

/** 직렬화된 상태를 검증해 복원한다. 손상된 입력은 SnapshotError를 던진다. */
export function deserializeState(json) {
  let raw;
  try {
    raw = JSON.parse(json);
  } catch {
    fail('INVALID_JSON', 'state: invalid JSON');
  }
  if (!raw || typeof raw !== 'object') fail('INVALID_STATE', 'state: expected object');
  if (raw.version !== STATE_VERSION) fail('INVALID_VERSION', `unsupported version: ${raw.version}`);
  if (!Array.isArray(raw.snapshots)) fail('INVALID_STATE', 'state.snapshots: expected array');
  const snapshots = raw.snapshots.map((s, i) => normalizeSnapshot(s, raw.snapshots.slice(0, i)));
  const selectedId = raw.selectedId ?? null;
  if (selectedId !== null && (typeof selectedId !== 'string' || !snapshots.some((s) => s.id === selectedId))) {
    fail('NOT_FOUND', `selectedId not in snapshots: ${selectedId}`);
  }
  const preview = raw.restorePreview ?? null;
  if (preview !== null && (!preview || typeof preview !== 'object' || preview.snapshotId !== selectedId)) {
    fail('INVALID_STATE', 'restorePreview: does not match selectedId');
  }
  return { snapshots, selectedId, restorePreview: preview };
}
