// monta-timeline-split-at-playhead-batch-ui-prep.mjs (pure, DOM-free)
// 재생헤드 분할 판정·결과 구간 계산·되돌리기·직렬화·명령/레시피 실행.
// 상태: { tracks: [{ id, locked?, clips: [{ id, start, duration, sourceStart?, ... }] }], playhead, selectedClipIds }

export const STATE_VERSION = 1;
export const MODES = Object.freeze({ SELECTED: 'selected', ALL: 'all' });
export const REASONS = Object.freeze({
  LOCKED: 'locked',
  OUT_OF_RANGE: 'out-of-range',
  NEAR_BOUNDARY: 'near-boundary',
  TOO_SHORT: 'too-short',
});
export const DEFAULT_OPTIONS = Object.freeze({ mode: MODES.SELECTED, minDuration: 0.1, boundaryEpsilon: 1e-6 });

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const fail = (msg, Cls = TypeError) => { throw new Cls(msg); };

/** 상태 검증·정규화. 필수 필드 누락/불량·중복 id는 예외로 거부한다. */
export function normalizeState(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) fail('state must be an object');
  const { tracks = [], playhead = 0, selectedClipIds = [] } = state;
  if (!Array.isArray(tracks)) fail('tracks must be an array');
  if (!isNum(playhead) || playhead < 0) fail('playhead must be a finite non-negative number', RangeError);
  if (!Array.isArray(selectedClipIds) || selectedClipIds.some((id) => typeof id !== 'string')) fail('selectedClipIds must be string[]');
  const trackIds = new Set(), clipIds = new Set();
  const outTracks = tracks.map((track) => {
    if (!track || typeof track !== 'object' || Array.isArray(track)) fail('track must be an object');
    const { id, locked = false, clips = [] } = track;
    if (typeof id !== 'string' || !id) fail('track.id must be a non-empty string');
    if (trackIds.has(id)) fail(`duplicate track id: ${id}`, RangeError);
    trackIds.add(id);
    if (typeof locked !== 'boolean') fail('track.locked must be boolean');
    if (!Array.isArray(clips)) fail('track.clips must be an array');
    const outClips = clips.map((clip) => {
      if (!clip || typeof clip !== 'object' || Array.isArray(clip)) fail('clip must be an object');
      const { id: cid, start, duration, sourceStart = 0 } = clip;
      if (typeof cid !== 'string' || !cid) fail('clip.id must be a non-empty string');
      if (clipIds.has(cid)) fail(`duplicate clip id: ${cid}`, RangeError);
      clipIds.add(cid);
      if (!isNum(start) || start < 0) fail(`clip.start invalid: ${cid}`, RangeError);
      if (!isNum(duration) || duration <= 0) fail(`clip.duration invalid: ${cid}`, RangeError);
      if (!isNum(sourceStart) || sourceStart < 0) fail(`clip.sourceStart invalid: ${cid}`, RangeError);
      return { ...clip, id: cid, start, duration, sourceStart };
    });
    return { ...track, id, locked, clips: outClips };
  });
  return { tracks: outTracks, playhead, selectedClipIds: [...selectedClipIds] };
}

export function createState(state = {}) {
  return normalizeState(state);
}

/** 분할 가능 여부 판정. 불가 사유: locked > out-of-range > near-boundary > too-short. */
export function classifySplit(track, clip, playhead, options = {}) {
  const { minDuration = DEFAULT_OPTIONS.minDuration, boundaryEpsilon = DEFAULT_OPTIONS.boundaryEpsilon } = options;
  if (!isNum(minDuration) || minDuration < 0) fail('minDuration must be a non-negative number', RangeError);
  if (!isNum(boundaryEpsilon) || boundaryEpsilon < 0) fail('boundaryEpsilon must be a non-negative number', RangeError);
  if (!isNum(playhead)) fail('playhead must be a finite number', RangeError);
  if (track.locked || clip.locked) return { canSplit: false, reason: REASONS.LOCKED };
  const end = clip.start + clip.duration;
  if (playhead < clip.start || playhead > end) return { canSplit: false, reason: REASONS.OUT_OF_RANGE };
  if (Math.abs(playhead - clip.start) <= boundaryEpsilon || Math.abs(playhead - end) <= boundaryEpsilon) {
    return { canSplit: false, reason: REASONS.NEAR_BOUNDARY };
  }
  const leftDuration = playhead - clip.start, rightDuration = end - playhead;
  if (leftDuration < minDuration || rightDuration < minDuration) return { canSplit: false, reason: REASONS.TOO_SHORT };
  return { canSplit: true, reason: null, leftDuration, rightDuration };
}

/** 재생헤드 일괄 분할. 원본 오프셋(sourceStart) 보존, 되돌리기 정보(undo) 반환. */
export function splitAtPlayhead(state, options = {}) {
  const base = normalizeState(state);
  const mode = options.mode ?? DEFAULT_OPTIONS.mode;
  if (mode !== MODES.SELECTED && mode !== MODES.ALL) fail(`unknown mode: ${mode}`, RangeError);
  const playhead = options.playhead ?? base.playhead;
  if (!isNum(playhead) || playhead < 0) fail('playhead must be a finite non-negative number', RangeError);
  const selIds = options.selectedClipIds ?? base.selectedClipIds;
  if (!Array.isArray(selIds) || selIds.some((id) => typeof id !== 'string')) fail('selectedClipIds must be string[]');
  const selected = new Set(selIds);
  const cfg = { minDuration: options.minDuration ?? DEFAULT_OPTIONS.minDuration, boundaryEpsilon: options.boundaryEpsilon ?? DEFAULT_OPTIONS.boundaryEpsilon };
  const usedIds = new Set();
  for (const t of base.tracks) for (const c of t.clips) usedIds.add(c.id);
  const applied = [], skipped = [], splits = [];
  const tracks = base.tracks.map((track) => {
    const nextClips = [];
    for (const clip of track.clips) {
      if (mode === MODES.SELECTED && !selected.has(clip.id)) { nextClips.push(clip); continue; }
      const verdict = classifySplit(track, clip, playhead, cfg);
      if (!verdict.canSplit) { skipped.push({ trackId: track.id, clipId: clip.id, reason: verdict.reason }); nextClips.push(clip); continue; }
      let rightId = `${clip.id}__split`;
      for (let n = 2; usedIds.has(rightId); n += 1) rightId = `${clip.id}__split${n}`;
      usedIds.add(rightId);
      const left = { ...clip, duration: verdict.leftDuration };
      const right = { ...clip, id: rightId, start: playhead, duration: verdict.rightDuration, sourceStart: clip.sourceStart + verdict.leftDuration };
      const index = nextClips.length;
      nextClips.push(left, right);
      applied.push({ trackId: track.id, clipId: clip.id, leftId: left.id, rightId, at: playhead, leftDuration: left.duration, rightDuration: right.duration });
      splits.push({ trackId: track.id, clipId: clip.id, leftId: left.id, rightId, index, original: { ...clip } });
    }
    return { ...track, clips: nextClips };
  });
  return { state: { ...base, tracks }, undo: splits.length ? { version: STATE_VERSION, splits } : null, applied, skipped };
}

/** 되돌리기 정보로 분할 이전 상태 복원. */
export function undoSplit(state, undo) {
  const base = normalizeState(state);
  if (!undo || typeof undo !== 'object' || !Array.isArray(undo.splits)) fail('undo must be { version, splits }');
  const tracks = base.tracks.map((t) => ({ ...t, clips: [...t.clips] }));
  for (const s of [...undo.splits].reverse()) {
    if (!s || typeof s !== 'object' || typeof s.trackId !== 'string' || !s.original || typeof s.original !== 'object') fail('invalid split record');
    const track = tracks.find((t) => t.id === s.trackId);
    if (!track) fail(`undo track not found: ${s.trackId}`, RangeError);
    const li = track.clips.findIndex((c) => c.id === s.leftId);
    const ri = track.clips.findIndex((c) => c.id === s.rightId);
    if (li < 0 || ri < 0) fail(`undo clips not found: ${s.leftId}/${s.rightId}`, RangeError);
    track.clips = track.clips.filter((c) => c.id !== s.leftId && c.id !== s.rightId);
    const at = Math.max(0, Math.min(Number.isInteger(s.index) ? s.index : li, track.clips.length));
    track.clips.splice(at, 0, { ...s.original });
  }
  return { ...base, tracks };
}

/** 직렬화(버전 포함 JSON 문자열). */
export function serializeState(state) {
  const s = normalizeState(state);
  return JSON.stringify({ version: STATE_VERSION, tracks: s.tracks, playhead: s.playhead, selectedClipIds: s.selectedClipIds });
}

/** 역직렬화. 손상/버전 불일치/스키마 불량은 null. */
export function deserializeState(input) {
  try {
    const data = typeof input === 'string' ? JSON.parse(input) : input;
    if (!data || typeof data !== 'object' || Array.isArray(data) || data.version !== STATE_VERSION) return null;
    return normalizeState(data);
  } catch { return null; }
}

/** AI/API 공용 명령 실행. */
export function executeCommand(state, command) {
  if (!command || typeof command !== 'object') fail('command must be an object');
  if (command.type === 'splitAtPlayhead') return splitAtPlayhead(state, command);
  const base = normalizeState(state);
  if (command.type === 'setPlayhead') {
    if (!isNum(command.playhead) || command.playhead < 0) fail('playhead must be a finite non-negative number', RangeError);
    return { state: { ...base, playhead: command.playhead }, undo: null, applied: [], skipped: [] };
  }
  if (command.type === 'setSelection') {
    if (!Array.isArray(command.selectedClipIds) || command.selectedClipIds.some((id) => typeof id !== 'string')) fail('selectedClipIds must be string[]');
    return { state: { ...base, selectedClipIds: [...command.selectedClipIds] }, undo: null, applied: [], skipped: [] };
  }
  if (command.type === 'undoSplit') {
    if (!command.undo) fail('undo is required');
    return { state: undoSplit(base, command.undo), undo: null, applied: [], skipped: [] };
  }
  fail(`unknown command type: ${String(command.type)}`, RangeError);
}

/** 레시피(명령 배열) 순차 실행. 마지막 분할 undo와 누적 applied/skipped 반환. */
export function runRecipe(state, steps) {
  if (!Array.isArray(steps)) fail('steps must be an array');
  let current = normalizeState(state);
  let lastUndo = null;
  const applied = [], skipped = [];
  for (const step of steps) {
    const res = executeCommand(current, step);
    current = res.state;
    if (res.undo) lastUndo = res.undo;
    else if (step && step.type === 'undoSplit') lastUndo = null;
    applied.push(...res.applied);
    skipped.push(...res.skipped);
  }
  return { state: current, undo: lastUndo, applied, skipped };
}
