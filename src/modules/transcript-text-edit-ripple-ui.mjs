/**
 * MontaCut transcript text-based edit / sentence delete ripple UI state module
 * (pure ESM, DOM-free).
 *
 * 전사 대본의 문장·단어 토큰을 선택해 삭제하면 타임라인 클립을 자르고 뒤 클립을
 * 당기는(리플) 상태 전이만 다룬다. 실제 전사·미디어 디코딩·렌더·파일 쓰기는 없다.
 *
 * 재사용(중복 구현 방지):
 *  - 선택 구간 병합·유지 구간 매핑: ./silence-trim-ui.mjs (applyTrim)
 *  - 타임라인 클립 리플 삭제/분할/이동: ./range-lift-extract-ui.mjs (extractRange)
 *  - 자막 큐 정규화: ./subtitle-edit-ui.mjs (createCue)
 *
 * 모든 시간 단위는 정수 ms(호스트 타임라인 틱)이며 반열린 구간 [start, end)을 쓴다.
 */

import {
  createState as createSilenceState,
  setSelected as setSilenceSelected,
  applyTrim as applySilenceTrim,
} from './silence-trim-ui.mjs';
import { extractRange } from './range-lift-extract-ui.mjs';
import { createCue } from './subtitle-edit-ui.mjs';

export const TRANSCRIPT_EDIT_VERSION = 1;
export const TRANSCRIPT_EDIT_KIND = 'transcript-text-edit-ripple';

export const TRANSCRIPT_SUBTITLE_POLICIES = Object.freeze(['trim', 'remove', 'keep']);
export const TRANSCRIPT_MARKER_POLICIES = Object.freeze(['remove', 'clamp', 'keep']);
export const TRANSCRIPT_KEYFRAME_POLICIES = Object.freeze(['ripple', 'clamp', 'keep']);
export const TRANSCRIPT_LOCK_POLICIES = Object.freeze(['reject', 'skip']);

export const TRANSCRIPT_DEFAULT_POLICIES = Object.freeze({
  subtitles: 'trim',
  markers: 'remove',
  keyframes: 'ripple',
  lockedPolicy: 'reject',
});

export const TRANSCRIPT_REASONS = Object.freeze({
  NO_SELECTION: '선택된 대본 구간 없음',
  NO_TOKENS: '대본 토큰 없음',
  LOCKED_TRACK: '잠긴 트랙이 삭제/리플 구간에 걸림',
  LOCKED_CLIP: '잠긴 클립이 삭제/리플 구간에 걸림',
  DELETION_NOT_FOUND: '삭제 구간을 찾을 수 없음',
  NOTHING_TO_UNDO: '되돌릴 삭제 없음',
  UNKNOWN_TOKEN: '존재하지 않는 대본 토큰',
  INVALID_POLICY: '지원하지 않는 동반 이동/제거 정책',
  INVALID_STATE: '잘못된 상태 형식',
  INVALID_RECIPE: '잘못된 레시피',
  UNKNOWN_COMMAND: '알 수 없는 명령',
  EXTRACTION_FAILED: '클립 리플 삭제 계산 실패',
});

export const TRANSCRIPT_EDIT_ERROR_CODES = TRANSCRIPT_REASONS;

export const TRANSCRIPT_PLATFORM_BOUNDARY = Object.freeze({
  primary: 'mac',
  macOnly: Object.freeze(['shortcutLabels']),
  shortcutLabels: Object.freeze({
    mac: Object.freeze({
      delete: '⌫',
      undo: '⌘Z',
      restore: '⇧⌘Z',
      rangeSelect: '⇧클릭',
    }),
  }),
});

export function getTranscriptPlatformAdapter(platform = 'mac') {
  const key = platform === 'darwin' ? 'mac' : platform;
  const labels = TRANSCRIPT_PLATFORM_BOUNDARY.shortcutLabels[key] ?? null;
  if (!labels) return null;
  return Object.freeze({ platform: key, labels });
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNonEmptyString = (v) => typeof v === 'string' && v.trim() !== '';
const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const isInteger = (v) => typeof v === 'number' && Number.isInteger(v);

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function makeError(code, message) {
  const err = new Error(message ?? TRANSCRIPT_REASONS[code] ?? code);
  err.code = code;
  return err;
}

function firstNonEmptyString(...values) {
  for (const value of values) {
    if (isNonEmptyString(value)) return value;
  }
  return null;
}

function makeUniqueId(base, used) {
  let id = `${base}~split`;
  let n = 2;
  while (used.has(id)) id = `${base}~split${n++}`;
  used.add(id);
  return id;
}

function compareByTimeThenId(a, b, startKey = 'start', endKey = 'end') {
  if (a[startKey] !== b[startKey]) return a[startKey] - b[startKey];
  if (a[endKey] !== b[endKey]) return a[endKey] - b[endKey];
  return String(a.id).localeCompare(String(b.id));
}

// ---------------------------------------------------------------------------
// normalization
// ---------------------------------------------------------------------------

export function normalizeTranscriptPolicies(input = {}) {
  const raw = isPlainObject(input) ? input : {};
  const policies = {
    subtitles: raw.subtitles ?? TRANSCRIPT_DEFAULT_POLICIES.subtitles,
    markers: raw.markers ?? TRANSCRIPT_DEFAULT_POLICIES.markers,
    keyframes: raw.keyframes ?? TRANSCRIPT_DEFAULT_POLICIES.keyframes,
    lockedPolicy: raw.lockedPolicy ?? TRANSCRIPT_DEFAULT_POLICIES.lockedPolicy,
  };
  if (!TRANSCRIPT_SUBTITLE_POLICIES.includes(policies.subtitles)) {
    throw makeError('INVALID_POLICY', `subtitles policy: ${policies.subtitles}`);
  }
  if (!TRANSCRIPT_MARKER_POLICIES.includes(policies.markers)) {
    throw makeError('INVALID_POLICY', `markers policy: ${policies.markers}`);
  }
  if (!TRANSCRIPT_KEYFRAME_POLICIES.includes(policies.keyframes)) {
    throw makeError('INVALID_POLICY', `keyframes policy: ${policies.keyframes}`);
  }
  if (!TRANSCRIPT_LOCK_POLICIES.includes(policies.lockedPolicy)) {
    throw makeError('INVALID_POLICY', `lockedPolicy: ${policies.lockedPolicy}`);
  }
  return policies;
}

function normalizeToken(raw, defaults = {}) {
  if (!isPlainObject(raw)) throw makeError('INVALID_STATE', 'token must be an object');
  const id = firstNonEmptyString(raw.id, defaults.id);
  if (!id) throw makeError('INVALID_STATE', 'token.id is required');
  const kind = raw.kind ?? defaults.kind ?? 'word';
  if (kind !== 'sentence' && kind !== 'word') {
    throw makeError('INVALID_STATE', `token ${id}: kind must be sentence|word`);
  }
  const start = raw.start ?? raw.startMs ?? defaults.start;
  const end = raw.end ?? raw.endMs ?? defaults.end;
  if (!isInteger(start) || start < 0) {
    throw makeError('INVALID_STATE', `token ${id}: start must be a non-negative integer`);
  }
  if (!isInteger(end) || end <= start) {
    throw makeError('INVALID_STATE', `token ${id}: end must be an integer > start`);
  }
  const sentenceId =
    raw.sentenceId ?? raw.sentence_id ?? defaults.sentenceId ?? null;
  if (sentenceId !== null && !isNonEmptyString(sentenceId)) {
    throw makeError('INVALID_STATE', `token ${id}: sentenceId must be string or null`);
  }
  return {
    id,
    kind,
    text: typeof raw.text === 'string' ? raw.text : '',
    start,
    end,
    sentenceId: kind === 'sentence' ? null : sentenceId,
  };
}

export function normalizeTranscriptTokens(input = {}) {
  const tokens = [];
  const seen = new Set();
  const add = (token) => {
    if (seen.has(token.id)) {
      throw makeError('INVALID_STATE', `duplicate token id: ${token.id}`);
    }
    seen.add(token.id);
    tokens.push(token);
  };

  if (Array.isArray(input.sentences)) {
    input.sentences.forEach((rawSentence, si) => {
      if (!isPlainObject(rawSentence)) {
        throw makeError('INVALID_STATE', `sentence ${si} must be an object`);
      }
      const sentenceId = firstNonEmptyString(rawSentence.id, `sentence-${si + 1}`);
      const words = Array.isArray(rawSentence.words) ? rawSentence.words : [];
      const normalizedWords = words.map((rawWord, wi) => {
        if (!isPlainObject(rawWord)) {
          throw makeError('INVALID_STATE', `sentence ${sentenceId}: word ${wi} must be an object`);
        }
        return normalizeToken(
          { ...rawWord, kind: 'word', sentenceId },
          { id: `${sentenceId}-w${wi + 1}`, kind: 'word', sentenceId },
        );
      });
      const start =
        rawSentence.start ??
        rawSentence.startMs ??
        (normalizedWords.length ? Math.min(...normalizedWords.map((w) => w.start)) : undefined);
      const end =
        rawSentence.end ??
        rawSentence.endMs ??
        (normalizedWords.length ? Math.max(...normalizedWords.map((w) => w.end)) : undefined);
      const sentence = normalizeToken(
        {
          id: sentenceId,
          kind: 'sentence',
          text: rawSentence.text ?? '',
          start,
          end,
          sentenceId: null,
        },
        { id: sentenceId, kind: 'sentence' },
      );
      add(sentence);
      for (const word of normalizedWords) add(word);
    });
  }

  if (Array.isArray(input.words)) {
    input.words.forEach((rawWord, wi) => {
      if (!isPlainObject(rawWord)) {
        throw makeError('INVALID_STATE', `word ${wi} must be an object`);
      }
      const sentenceId = rawWord.sentenceId ?? rawWord.sentence_id ?? null;
      add(
        normalizeToken(
          { ...rawWord, kind: 'word', sentenceId },
          { id: `word-${wi + 1}`, kind: 'word', sentenceId },
        ),
      );
    });
  }

  if (Array.isArray(input.tokens)) {
    input.tokens.forEach((rawToken, ti) => {
      if (!isPlainObject(rawToken)) {
        throw makeError('INVALID_STATE', `token ${ti} must be an object`);
      }
      add(normalizeToken(rawToken, { id: `token-${ti + 1}` }));
    });
  }

  tokens.sort((a, b) => compareByTimeThenId(a, b));
  return tokens;
}

function normalizeClip(raw, trackId, index) {
  if (!isPlainObject(raw)) throw makeError('INVALID_STATE', `clip ${index} must be an object`);
  const id = firstNonEmptyString(raw.id, `${trackId}-clip-${index + 1}`);
  const start = raw.start;
  let end = raw.end;
  if (end === undefined && isFiniteNumber(raw.duration)) end = start + raw.duration;
  if (!isInteger(start) || start < 0) {
    throw makeError('INVALID_STATE', `clip ${id}: start must be a non-negative integer`);
  }
  if (!isInteger(end) || end <= start) {
    throw makeError('INVALID_STATE', `clip ${id}: end must be an integer > start`);
  }
  return {
    ...raw,
    id,
    trackId,
    start,
    end,
    locked: raw.locked === true,
  };
}

export function normalizeTranscriptTracks(input = {}) {
  const tracks = [];
  const trackIds = new Set();
  const clipIds = new Set();

  const addTrack = (rawTrack, ti) => {
    if (!isPlainObject(rawTrack)) throw makeError('INVALID_STATE', `track ${ti} must be an object`);
    const id = firstNonEmptyString(rawTrack.id, `track-${ti + 1}`);
    if (trackIds.has(id)) throw makeError('INVALID_STATE', `duplicate track id: ${id}`);
    trackIds.add(id);
    const rawClips = Array.isArray(rawTrack.clips) ? rawTrack.clips : [];
    const clips = rawClips.map((rawClip, ci) => {
      const clip = normalizeClip(rawClip, id, ci);
      if (clipIds.has(clip.id)) {
        throw makeError('INVALID_STATE', `duplicate clip id: ${clip.id}`);
      }
      clipIds.add(clip.id);
      return clip;
    });
    clips.sort((a, b) => compareByTimeThenId(a, b));
    tracks.push({ ...rawTrack, id, locked: rawTrack.locked === true, clips });
  };

  if (Array.isArray(input.tracks)) {
    input.tracks.forEach(addTrack);
  } else if (Array.isArray(input.clips)) {
    const byTrack = new Map();
    input.clips.forEach((rawClip, ci) => {
      if (!isPlainObject(rawClip)) {
        throw makeError('INVALID_STATE', `clip ${ci} must be an object`);
      }
      const trackId = firstNonEmptyString(rawClip.trackId, rawClip.track_id, 'track-1');
      if (!byTrack.has(trackId)) byTrack.set(trackId, { id: trackId, locked: false, clips: [] });
      byTrack.get(trackId).clips.push(rawClip);
    });
    for (const track of byTrack.values()) addTrack(track, tracks.length);
  }
  return tracks;
}

export function normalizeTranscriptSubtitles(input = []) {
  if (!Array.isArray(input)) throw makeError('INVALID_STATE', 'subtitles must be an array');
  const seen = new Set();
  const cues = input.map((raw, index) => {
    if (!isPlainObject(raw)) throw makeError('INVALID_STATE', `subtitle ${index} must be an object`);
    const id = firstNonEmptyString(raw.id, `sub-${index + 1}`);
    if (seen.has(id)) throw makeError('INVALID_STATE', `duplicate subtitle id: ${id}`);
    seen.add(id);
    const startMs = raw.startMs ?? raw.start;
    const endMs = raw.endMs ?? raw.end;
    if (!isInteger(startMs) || startMs < 0) {
      throw makeError('INVALID_STATE', `subtitle ${id}: startMs must be a non-negative integer`);
    }
    if (!isInteger(endMs) || endMs < startMs) {
      throw makeError('INVALID_STATE', `subtitle ${id}: endMs must be an integer >= startMs`);
    }
    const cue = createCue({
      id,
      startMs,
      endMs,
      text: raw.text ?? '',
      speaker: raw.speaker ?? null,
      styleRef: raw.styleRef ?? null,
      selected: raw.selected ?? false,
      editing: raw.editing ?? false,
    });
    return cue;
  });
  cues.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.id.localeCompare(b.id));
  return cues;
}

export function normalizeTranscriptMarkers(input = []) {
  if (!Array.isArray(input)) throw makeError('INVALID_STATE', 'markers must be an array');
  const seen = new Set();
  const markers = input.map((raw, index) => {
    if (!isPlainObject(raw)) throw makeError('INVALID_STATE', `marker ${index} must be an object`);
    const id = firstNonEmptyString(raw.id, `marker-${index + 1}`);
    if (seen.has(id)) throw makeError('INVALID_STATE', `duplicate marker id: ${id}`);
    seen.add(id);
    const time = raw.time ?? raw.timeMs ?? raw.start;
    if (!isInteger(time) || time < 0) {
      throw makeError('INVALID_STATE', `marker ${id}: time must be a non-negative integer`);
    }
    return { ...raw, id, time };
  });
  markers.sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
  return markers;
}

export function normalizeTranscriptKeyframes(input = []) {
  if (!Array.isArray(input)) throw makeError('INVALID_STATE', 'keyframes must be an array');
  const seen = new Set();
  const keyframes = input.map((raw, index) => {
    if (!isPlainObject(raw)) throw makeError('INVALID_STATE', `keyframe ${index} must be an object`);
    const id = firstNonEmptyString(raw.id, `kf-${index + 1}`);
    if (seen.has(id)) throw makeError('INVALID_STATE', `duplicate keyframe id: ${id}`);
    seen.add(id);
    const clipId = raw.clipId ?? raw.clip_id ?? null;
    if (clipId !== null && !isNonEmptyString(clipId)) {
      throw makeError('INVALID_STATE', `keyframe ${id}: clipId must be string or null`);
    }
    const time = raw.time ?? raw.timeMs ?? raw.start;
    if (!isInteger(time) || time < 0) {
      throw makeError('INVALID_STATE', `keyframe ${id}: time must be a non-negative integer`);
    }
    return { ...raw, id, clipId, time };
  });
  keyframes.sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
  return keyframes;
}

function computeDuration(input, tokens, tracks, subtitles, markers, keyframes) {
  const ends = [0];
  if (isFiniteNumber(input.duration)) {
    if (!isInteger(input.duration) || input.duration < 0) {
      throw makeError('INVALID_STATE', 'duration must be a non-negative integer');
    }
    ends.push(input.duration);
  }
  for (const t of tokens) ends.push(t.end);
  for (const track of tracks) for (const clip of track.clips) ends.push(clip.end);
  for (const cue of subtitles) ends.push(cue.endMs);
  for (const marker of markers) ends.push(marker.time);
  for (const kf of keyframes) ends.push(kf.time);
  return Math.max(...ends);
}

function normalizeCore(input = {}) {
  if (!isPlainObject(input)) throw makeError('INVALID_STATE', 'state must be an object');
  const tokens = normalizeTranscriptTokens(input);
  const tracks = normalizeTranscriptTracks(input);
  const subtitles = normalizeTranscriptSubtitles(input.subtitles ?? []);
  const markers = normalizeTranscriptMarkers(input.markers ?? []);
  const keyframes = normalizeTranscriptKeyframes(input.keyframes ?? []);
  const policies = normalizeTranscriptPolicies(input.policies);
  const duration = computeDuration(input, tokens, tracks, subtitles, markers, keyframes);
  return { duration, tokens, tracks, subtitles, markers, keyframes, policies };
}

function normalizeDeletionRecord(raw, index) {
  if (!isPlainObject(raw)) {
    throw makeError('INVALID_STATE', `deletion ${index} must be an object`);
  }
  const id = firstNonEmptyString(raw.id, `del-${index + 1}`);
  const tokenIds = Array.isArray(raw.tokenIds) ? raw.tokenIds.filter(isNonEmptyString) : [];
  const ranges = Array.isArray(raw.ranges)
    ? raw.ranges.map((r, ri) => {
        if (!isPlainObject(r) || !isInteger(r.start) || !isInteger(r.end) || r.end <= r.start) {
          throw makeError('INVALID_STATE', `deletion ${id}: invalid range ${ri}`);
        }
        return { start: r.start, end: r.end, duration: r.end - r.start };
      })
    : [];
  const snapshot = normalizeCore(raw.snapshot ?? {});
  return {
    id,
    label: typeof raw.label === 'string' ? raw.label : `삭제 ${id}`,
    tokenIds: [...tokenIds],
    ranges,
    deletedDuration: isInteger(raw.deletedDuration)
      ? raw.deletedDuration
      : ranges.reduce((sum, r) => sum + r.duration, 0),
    removedTokens: Array.isArray(raw.removedTokens) ? raw.removedTokens.map(clone) : [],
    removedText: typeof raw.removedText === 'string' ? raw.removedText : '',
    snapshot,
    policies: normalizeTranscriptPolicies(raw.policies),
  };
}

function computeNextDeletionId(deletions) {
  let max = 0;
  for (const deletion of deletions) {
    const match = /^del-(\d+)$/.exec(deletion.id ?? '');
    if (match) max = Math.max(max, Number(match[1]));
  }
  return max + 1;
}

export function createTranscriptEditState(input = {}) {
  const core = normalizeCore(input);
  const deletions = Array.isArray(input.deletions)
    ? input.deletions.map(normalizeDeletionRecord)
    : [];
  const rawSelection = Array.isArray(input.selectedTokenIds)
    ? input.selectedTokenIds
    : Array.isArray(input.selection?.tokenIds)
      ? input.selection.tokenIds
      : [];
  const tokenIds = new Set(core.tokens.map((t) => t.id));
  for (const id of rawSelection) {
    if (!tokenIds.has(id)) throw makeError('UNKNOWN_TOKEN', `unknown token: ${id}`);
  }
  const selectedTokenIds = core.tokens
    .filter((t) => rawSelection.includes(t.id))
    .map((t) => t.id);
  const nextDeletionId =
    isInteger(input.nextDeletionId) && input.nextDeletionId >= 1
      ? input.nextDeletionId
      : computeNextDeletionId(deletions);
  const revision = isInteger(input.revision) && input.revision >= 0 ? input.revision : 0;
  return {
    version: TRANSCRIPT_EDIT_VERSION,
    kind: TRANSCRIPT_EDIT_KIND,
    ...core,
    selectedTokenIds,
    deletions,
    nextDeletionId,
    revision,
  };
}

// ---------------------------------------------------------------------------
// interval merge (reuses silence-trim-ui applyTrim)
// ---------------------------------------------------------------------------

function mergeIntervals(intervals, duration) {
  if (!intervals.length) {
    return { ranges: [], kept: [], deletedDuration: 0, beforeDuration: duration, afterDuration: duration };
  }
  const clipEnd = Math.max(duration, ...intervals.map((i) => i.end));
  const base = createSilenceState(
    intervals.map((i) => ({ start: i.start, end: i.end })),
    { clipStart: 0, clipEnd },
  );
  const selected = setSilenceSelected(base, base.candidates.map((c) => c.id), true);
  const trimmed = applySilenceTrim(selected, { clipStart: 0, clipEnd });
  return {
    ranges: trimmed.removed.map((r) => ({
      start: r.start,
      end: r.end,
      duration: r.end - r.start,
    })),
    kept: trimmed.kept,
    deletedDuration: trimmed.saved,
    beforeDuration: trimmed.beforeDuration,
    afterDuration: trimmed.afterDuration,
  };
}

export function getTranscriptSelectionRanges(state) {
  const selected = new Set(state.selectedTokenIds);
  const tokens = state.tokens.filter((t) => selected.has(t.id));
  if (!tokens.length) return [];
  return mergeIntervals(
    tokens.map((t) => ({ start: t.start, end: t.end })),
    state.duration,
  ).ranges;
}

// ---------------------------------------------------------------------------
// token <-> clip mapping
// ---------------------------------------------------------------------------

export function mapTranscriptTokensToClips(state) {
  const clips = [];
  for (const track of state.tracks) {
    for (const clip of track.clips) {
      clips.push({ clipId: clip.id, trackId: track.id, start: clip.start, end: clip.end, locked: clip.locked });
    }
  }
  return state.tokens.map((token) => {
    const overlaps = clips
      .filter((clip) => clip.start < token.end && clip.end > token.start)
      .map((clip) => ({
        clipId: clip.clipId,
        trackId: clip.trackId,
        locked: clip.locked,
        overlapStart: Math.max(token.start, clip.start),
        overlapEnd: Math.min(token.end, clip.end),
      }));
    return {
      tokenId: token.id,
      kind: token.kind,
      text: token.text,
      start: token.start,
      end: token.end,
      sentenceId: token.sentenceId,
      clipIds: overlaps.map((o) => o.clipId),
      clips: overlaps,
    };
  });
}

// ---------------------------------------------------------------------------
// selection
// ---------------------------------------------------------------------------

function withSelection(state, ids) {
  const wanted = new Set(ids);
  const selectedTokenIds = state.tokens
    .filter((t) => wanted.has(t.id))
    .map((t) => t.id);
  if (
    selectedTokenIds.length === state.selectedTokenIds.length &&
    selectedTokenIds.every((id, i) => id === state.selectedTokenIds[i])
  ) {
    return state;
  }
  return { ...state, selectedTokenIds, revision: state.revision + 1 };
}

function resolveTokenIds(state, tokenIds) {
  if (!Array.isArray(tokenIds)) throw makeError('INVALID_STATE', 'tokenIds must be an array');
  const known = new Set(state.tokens.map((t) => t.id));
  for (const id of tokenIds) {
    if (!known.has(id)) throw makeError('UNKNOWN_TOKEN', `unknown token: ${id}`);
  }
  return tokenIds;
}

export function selectTranscriptTokens(state, tokenIds, options = {}) {
  const ids = resolveTokenIds(state, tokenIds);
  const mode = options.mode ?? 'replace';
  if (!['replace', 'add', 'remove', 'toggle'].includes(mode)) {
    throw makeError('INVALID_STATE', `unknown selection mode: ${mode}`);
  }
  const current = new Set(state.selectedTokenIds);
  if (mode === 'replace') return withSelection(state, ids);
  if (mode === 'add') {
    for (const id of ids) current.add(id);
    return withSelection(state, [...current]);
  }
  if (mode === 'remove') {
    for (const id of ids) current.delete(id);
    return withSelection(state, [...current]);
  }
  for (const id of ids) {
    if (current.has(id)) current.delete(id);
    else current.add(id);
  }
  return withSelection(state, [...current]);
}

export function selectTranscriptToken(state, tokenId, selected) {
  resolveTokenIds(state, [tokenId]);
  const isSelected = state.selectedTokenIds.includes(tokenId);
  const want = selected === undefined ? !isSelected : Boolean(selected);
  if (want === isSelected) return state;
  return selectTranscriptTokens(state, [tokenId], { mode: want ? 'add' : 'remove' });
}

export function selectTranscriptRange(state, fromTokenId, toTokenId, options = {}) {
  resolveTokenIds(state, [fromTokenId, toTokenId]);
  const fromIndex = state.tokens.findIndex((t) => t.id === fromTokenId);
  const toIndex = state.tokens.findIndex((t) => t.id === toTokenId);
  const lo = Math.min(fromIndex, toIndex);
  const hi = Math.max(fromIndex, toIndex);
  const ids = state.tokens.slice(lo, hi + 1).map((t) => t.id);
  return selectTranscriptTokens(state, ids, { mode: options.mode ?? 'replace' });
}

export function selectTranscriptSentence(state, sentenceId, selected = true) {
  const ids = state.tokens
    .filter((t) => t.id === sentenceId || t.sentenceId === sentenceId)
    .map((t) => t.id);
  if (!ids.length) throw makeError('UNKNOWN_TOKEN', `unknown sentence: ${sentenceId}`);
  return selectTranscriptTokens(state, ids, { mode: selected ? 'add' : 'remove' });
}

export function clearTranscriptSelection(state) {
  return withSelection(state, []);
}

// ---------------------------------------------------------------------------
// point/interval ripple mapping
// ---------------------------------------------------------------------------

function pointThroughRanges(time, ranges) {
  let deletedBefore = 0;
  for (const r of ranges) {
    if (time >= r.end) {
      deletedBefore += r.end - r.start;
      continue;
    }
    if (time >= r.start) {
      return {
        deleted: true,
        mapped: r.start - deletedBefore,
        range: r,
        deletedBefore,
      };
    }
    break;
  }
  return { deleted: false, mapped: time - deletedBefore, range: null, deletedBefore };
}

function subtractRangesFromInterval(start, end, ranges) {
  if (start === end) {
    const point = pointThroughRanges(start, ranges);
    return point.deleted ? [] : [{ start: point.mapped, end: point.mapped }];
  }
  let segments = [{ start, end }];
  for (const r of ranges) {
    const next = [];
    for (const seg of segments) {
      if (r.end <= seg.start || r.start >= seg.end) {
        next.push(seg);
        continue;
      }
      if (seg.start < r.start) next.push({ start: seg.start, end: r.start });
      if (seg.end > r.end) next.push({ start: r.end, end: seg.end });
    }
    segments = next;
  }
  return segments
    .filter((seg) => seg.end > seg.start)
    .map((seg) => ({
      start: pointThroughRanges(seg.start, ranges).mapped,
      end: pointThroughRanges(seg.end, ranges).mapped,
    }))
    .filter((seg) => seg.end > seg.start);
}

function transformTokens(tokens, ranges) {
  const items = [];
  const removed = [];
  for (const token of tokens) {
    const ps = pointThroughRanges(token.start, ranges);
    const pe = pointThroughRanges(token.end, ranges);
    if (pe.mapped <= ps.mapped) {
      removed.push(clone(token));
      continue;
    }
    items.push({ ...token, start: ps.mapped, end: pe.mapped });
  }
  items.sort((a, b) => compareByTimeThenId(a, b));
  return { items, removed };
}

function transformSubtitles(items, ranges, policy) {
  const used = new Set(items.map((i) => i.id));
  const out = [];
  const changes = { removed: [], trimmed: [], split: [], shifted: [], unchanged: [] };
  for (const cue of items) {
    if (policy === 'keep') {
      out.push(clone(cue));
      changes.unchanged.push(cue.id);
      continue;
    }
    const overlaps = ranges.some((r) =>
      cue.startMs === cue.endMs
        ? cue.startMs >= r.start && cue.startMs < r.end
        : cue.startMs < r.end && cue.endMs > r.start,
    );
    if (policy === 'remove') {
      if (overlaps) {
        changes.removed.push({ id: cue.id, reason: 'overlap' });
        continue;
      }
      const ps = pointThroughRanges(cue.startMs, ranges).mapped;
      const pe = pointThroughRanges(cue.endMs, ranges).mapped;
      if (ps !== cue.startMs || pe !== cue.endMs) {
        out.push({ ...cue, startMs: ps, endMs: pe });
        changes.shifted.push({
          id: cue.id,
          from: { startMs: cue.startMs, endMs: cue.endMs },
          to: { startMs: ps, endMs: pe },
        });
      } else {
        out.push(clone(cue));
        changes.unchanged.push(cue.id);
      }
      continue;
    }
    const segments = subtractRangesFromInterval(cue.startMs, cue.endMs, ranges);
    if (!segments.length) {
      changes.removed.push({ id: cue.id, reason: 'deleted' });
      continue;
    }
    if (segments.length === 1) {
      const seg = segments[0];
      out.push({ ...cue, startMs: seg.start, endMs: seg.end });
      if (seg.start !== cue.startMs || seg.end !== cue.endMs) {
        const sameDuration =
          seg.end - seg.start === cue.endMs - cue.startMs;
        const change = {
          id: cue.id,
          from: { startMs: cue.startMs, endMs: cue.endMs },
          to: { startMs: seg.start, endMs: seg.end },
        };
        if (sameDuration) changes.shifted.push(change);
        else changes.trimmed.push(change);
      } else {
        changes.unchanged.push(cue.id);
      }
      continue;
    }
    const newIds = [];
    segments.forEach((seg, idx) => {
      let id = cue.id;
      if (idx > 0) {
        id = makeUniqueId(cue.id, used);
        newIds.push(id);
      }
      out.push({ ...cue, id, startMs: seg.start, endMs: seg.end });
    });
    changes.split.push({
      id: cue.id,
      newIds,
      from: { startMs: cue.startMs, endMs: cue.endMs },
      to: segments.map((s) => ({ startMs: s.start, endMs: s.end })),
    });
  }
  out.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.id.localeCompare(b.id));
  return { items: out, changes };
}

function transformMarkers(items, ranges, policy) {
  if (policy === 'keep') {
    return {
      items: items.map(clone),
      changes: { removed: [], moved: [], unchanged: items.map((m) => m.id) },
    };
  }
  const out = [];
  const changes = { removed: [], moved: [], unchanged: [] };
  for (const marker of items) {
    const point = pointThroughRanges(marker.time, ranges);
    if (point.deleted && policy === 'remove') {
      changes.removed.push({ id: marker.id, time: marker.time, range: point.range });
      continue;
    }
    const newTime = point.mapped;
    if (newTime !== marker.time) {
      changes.moved.push({ id: marker.id, from: marker.time, to: newTime, deleted: point.deleted });
    } else {
      changes.unchanged.push(marker.id);
    }
    out.push({ ...marker, time: newTime });
  }
  out.sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
  return { items: out, changes };
}

function transformKeyframes(items, ranges, policy, clipInfo) {
  if (policy === 'keep') {
    return {
      items: items.map(clone),
      changes: { removed: [], moved: [], unchanged: items.map((k) => k.id) },
    };
  }
  const out = [];
  const changes = { removed: [], moved: [], unchanged: [] };
  for (const kf of items) {
    if (kf.clipId !== null && clipInfo.removedClipIds.has(kf.clipId)) {
      changes.removed.push({ id: kf.id, clipId: kf.clipId, reason: 'clip-removed' });
      continue;
    }
    const point = pointThroughRanges(kf.time, ranges);
    if (point.deleted && policy === 'ripple') {
      changes.removed.push({ id: kf.id, time: kf.time, range: point.range });
      continue;
    }
    const newTime = point.mapped;
    let newClipId = kf.clipId;
    if (kf.clipId !== null) {
      const fragments = clipInfo.splitByClipId.get(kf.clipId);
      if (fragments && fragments.length > 1) {
        const match =
          fragments.find((f) => newTime >= f.start && newTime < f.end) ??
          fragments.find((f) => newTime >= f.start && newTime <= f.end);
        if (match) newClipId = match.id;
      }
    }
    if (newTime !== kf.time || newClipId !== kf.clipId) {
      changes.moved.push({
        id: kf.id,
        from: { time: kf.time, clipId: kf.clipId },
        to: { time: newTime, clipId: newClipId },
        deleted: point.deleted,
      });
    } else {
      changes.unchanged.push(kf.id);
    }
    out.push({ ...kf, time: newTime, clipId: newClipId });
  }
  out.sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
  return { items: out, changes };
}

// ---------------------------------------------------------------------------
// clip extraction (reuses range-lift-extract-ui extractRange)
// ---------------------------------------------------------------------------

function findLockBlocks(state, ranges) {
  const blocks = [];
  for (const track of state.tracks) {
    for (const clip of track.clips) {
      // 잘리거나 뒤로 리플 이동될 수 있는 클립(구간과 겹치거나 구간 뒤에 있는 클립)을 차단 대상으로 본다.
      const hitRange = ranges.find((r) => clip.end > r.start);
      if (!hitRange) continue;
      if (track.locked) {
        blocks.push({
          code: 'LOCKED_TRACK',
          trackId: track.id,
          clipId: clip.id,
          range: { ...hitRange },
          message: TRANSCRIPT_REASONS.LOCKED_TRACK,
        });
      }
      if (clip.locked) {
        blocks.push({
          code: 'LOCKED_CLIP',
          trackId: track.id,
          clipId: clip.id,
          range: { ...hitRange },
          message: TRANSCRIPT_REASONS.LOCKED_CLIP,
        });
      }
    }
  }
  return blocks;
}

function extractClips(tracks, ranges, policies) {
  const original = clone(tracks);
  const hasClips = original.some((t) => t.clips.length > 0);
  const originOf = new Map();
  for (const track of original) {
    for (const clip of track.clips) originOf.set(clip.id, clip.id);
  }
  if (!hasClips) {
    return { tracks: original, originOf, shifts: [], skippedLocks: [] };
  }

  let workingTracks = clone(original);
  const skippedLockedClips = [];
  if (policies.lockedPolicy === 'skip') {
    workingTracks = workingTracks.map((track) => {
      if (track.locked) return track;
      const kept = [];
      for (const clip of track.clips) {
        if (clip.locked) skippedLockedClips.push({ trackId: track.id, clip });
        else kept.push(clip);
      }
      return { ...track, clips: kept };
    });
  }

  let timeline = { tracks: workingTracks };
  const shifts = [];
  let cumulativeDeleted = 0;
  for (const range of ranges) {
    const start = range.start - cumulativeDeleted;
    const end = range.end - cumulativeDeleted;
    const result = extractRange(
      timeline,
      { start, end },
      {
        lockedPolicy: policies.lockedPolicy === 'skip' ? 'skip' : 'reject',
        linkedPolicy: 'reject',
      },
    );
    for (const entry of result.affected) {
      if (entry.action === 'split' && Array.isArray(entry.newIds)) {
        const origin = originOf.get(entry.clipId) ?? entry.clipId;
        for (const newId of entry.newIds) originOf.set(newId, origin);
      }
      if (entry.action === 'shifted') {
        shifts.push({
          clipId: entry.clipId,
          originalClipId: originOf.get(entry.clipId) ?? entry.clipId,
          trackId: entry.trackId,
          delta: entry.to.start - entry.from.start,
          from: clone(entry.from),
          to: clone(entry.to),
          range: clone(range),
        });
      }
    }
    timeline = result.state;
    cumulativeDeleted += range.end - range.start;
  }

  if (skippedLockedClips.length) {
    const byTrack = new Map();
    for (const { trackId, clip } of skippedLockedClips) {
      if (!byTrack.has(trackId)) byTrack.set(trackId, []);
      byTrack.get(trackId).push(clone(clip));
    }
    timeline = {
      tracks: timeline.tracks.map((track) => {
        const extra = byTrack.get(track.id);
        if (!extra) return track;
        return {
          ...track,
          clips: [...track.clips, ...extra].sort((a, b) => compareByTimeThenId(a, b)),
        };
      }),
    };
  }

  return { tracks: timeline.tracks, originOf, shifts, skippedLocks: skippedLockedClips };
}

function buildClipPlanEntries(originalTracks, extraction, ranges, policies) {
  const finalByOrigin = new Map();
  for (const track of extraction.tracks) {
    for (const clip of track.clips) {
      const originId = extraction.originOf.get(clip.id) ?? clip.id;
      if (!finalByOrigin.has(originId)) finalByOrigin.set(originId, []);
      finalByOrigin.get(originId).push({
        id: clip.id,
        trackId: track.id,
        start: clip.start,
        end: clip.end,
      });
    }
  }
  const entries = [];
  for (const track of originalTracks) {
    for (const clip of track.clips) {
      const before = { start: clip.start, end: clip.end };
      const cutRanges = [];
      for (const r of ranges) {
        const start = Math.max(clip.start, r.start);
        const end = Math.min(clip.end, r.end);
        if (end > start) cutRanges.push({ start, end, duration: end - start });
      }
      const after = (finalByOrigin.get(clip.id) ?? [])
        .map((f) => ({ ...f }))
        .sort((a, b) => compareByTimeThenId(a, b));
      const affectedByRange = ranges.some((r) => clip.end > r.start);
      const lockedSkipped =
        policies.lockedPolicy === 'skip' &&
        (track.locked || clip.locked) &&
        affectedByRange;
      let action;
      if (lockedSkipped) {
        action = 'locked-skipped';
      } else if (after.length === 0) {
        action = 'removed';
      } else if (after.length > 1) {
        action = 'split';
      } else {
        const f = after[0];
        const beforeLen = before.end - before.start;
        const afterLen = f.end - f.start;
        if (f.start === before.start && f.end === before.end) action = 'unchanged';
        else if (afterLen < beforeLen) action = 'trimmed';
        else if (f.start !== before.start || f.end !== before.end) action = 'shifted';
        else action = 'trimmed';
      }
      entries.push({
        clipId: clip.id,
        trackId: track.id,
        locked: clip.locked === true || track.locked === true,
        action,
        before,
        after,
        fragments: after,
        cutRanges,
        rippleShift: after.length ? after[0].start - before.start : 0,
      });
    }
  }
  return entries;
}

function collectRemainingFragments(clipEntries) {
  const fragments = [];
  for (const entry of clipEntries) {
    if (!entry.cutRanges.length) continue;
    for (const fragment of entry.after) {
      fragments.push({
        clipId: fragment.id,
        originalClipId: entry.clipId,
        trackId: fragment.trackId,
        start: fragment.start,
        end: fragment.end,
      });
    }
  }
  return fragments;
}

function blockedPlan(state, code, extra = {}) {
  return {
    ok: false,
    status: 'blocked',
    code,
    blockedReasons: extra.blockedReasons ?? [{ code, message: TRANSCRIPT_REASONS[code] ?? code }],
    selectedTokenIds: extra.selectedTokenIds ?? [...state.selectedTokenIds],
    deletedTokenIds: [],
    removedTokens: [],
    removedText: '',
    ranges: extra.ranges ?? [],
    deletedDuration: extra.deletedDuration ?? 0,
    beforeDuration: state.duration,
    afterDuration: state.duration,
    clips: [],
    remainingFragments: [],
    ripple: { totalDeleted: extra.deletedDuration ?? 0, shifts: [] },
    skippedLocks: [],
    companions: null,
    next: null,
  };
}

export function planTranscriptDelete(state, options = {}) {
  const policies = options.policies
    ? normalizeTranscriptPolicies({ ...state.policies, ...options.policies })
    : state.policies;
  const requestedIds = options.tokenIds ?? state.selectedTokenIds;
  if (!Array.isArray(requestedIds)) {
    throw makeError('INVALID_STATE', 'tokenIds must be an array');
  }
  const tokenById = new Map(state.tokens.map((t) => [t.id, t]));
  const selectedTokens = requestedIds.map((id) => {
    const token = tokenById.get(id);
    if (!token) throw makeError('UNKNOWN_TOKEN', `unknown token: ${id}`);
    return token;
  });
  if (!state.tokens.length) {
    return blockedPlan(state, 'NO_TOKENS', { selectedTokenIds: [...requestedIds] });
  }
  if (!selectedTokens.length) {
    return blockedPlan(state, 'NO_SELECTION', { selectedTokenIds: [...requestedIds] });
  }

  const merged = mergeIntervals(
    selectedTokens.map((t) => ({ start: t.start, end: t.end })),
    state.duration,
  );
  const ranges = merged.ranges;
  if (!ranges.length) {
    return blockedPlan(state, 'NO_SELECTION', { selectedTokenIds: [...requestedIds] });
  }
  const deletedDuration = merged.deletedDuration;

  const lockBlocks = findLockBlocks(state, ranges);
  if (policies.lockedPolicy === 'reject' && lockBlocks.length) {
    return blockedPlan(state, lockBlocks[0].code, {
      blockedReasons: lockBlocks,
      selectedTokenIds: [...requestedIds],
      ranges,
      deletedDuration,
    });
  }

  let extraction;
  try {
    extraction = extractClips(state.tracks, ranges, policies);
  } catch (err) {
    return blockedPlan(state, err.code ?? 'EXTRACTION_FAILED', {
      blockedReasons: [{ code: err.code ?? 'EXTRACTION_FAILED', message: err.message }],
      selectedTokenIds: [...requestedIds],
      ranges,
      deletedDuration,
    });
  }

  const clipEntries = buildClipPlanEntries(state.tracks, extraction, ranges, policies);
  const clipInfo = {
    removedClipIds: new Set(
      clipEntries.filter((c) => c.action === 'removed').map((c) => c.clipId),
    ),
    splitByClipId: new Map(
      clipEntries
        .filter((c) => c.after.length > 1)
        .map((c) => [c.clipId, c.after.map((f) => ({ ...f }))]),
    ),
  };

  const tokensT = transformTokens(state.tokens, ranges);
  const subtitlesT = transformSubtitles(state.subtitles, ranges, policies.subtitles);
  const markersT = transformMarkers(state.markers, ranges, policies.markers);
  const keyframesT = transformKeyframes(state.keyframes, ranges, policies.keyframes, clipInfo);
  const afterDuration = Math.max(0, state.duration - deletedDuration);

  return {
    ok: true,
    status: 'ready',
    code: null,
    blockedReasons: [],
    selectedTokenIds: [...requestedIds],
    deletedTokenIds: tokensT.removed.map((t) => t.id),
    removedTokens: tokensT.removed,
    removedText: (() => {
      const words = tokensT.removed.filter((t) => t.kind === 'word');
      const source = words.length ? words : tokensT.removed;
      return source
        .map((t) => t.text)
        .filter(Boolean)
        .join(' ')
        .trim();
    })(),
    ranges,
    deletedDuration,
    beforeDuration: state.duration,
    afterDuration,
    clips: clipEntries,
    remainingFragments: collectRemainingFragments(clipEntries),
    ripple: { totalDeleted: deletedDuration, shifts: extraction.shifts },
    skippedLocks: policies.lockedPolicy === 'skip' ? lockBlocks : [],
    companions: {
      subtitles: {
        policy: policies.subtitles,
        items: subtitlesT.items,
        changes: subtitlesT.changes,
      },
      markers: {
        policy: policies.markers,
        items: markersT.items,
        changes: markersT.changes,
      },
      keyframes: {
        policy: policies.keyframes,
        items: keyframesT.items,
        changes: keyframesT.changes,
      },
    },
    next: {
      duration: afterDuration,
      tokens: tokensT.items,
      tracks: extraction.tracks,
      subtitles: subtitlesT.items,
      markers: markersT.items,
      keyframes: keyframesT.items,
      policies,
    },
  };
}

// ---------------------------------------------------------------------------
// snapshots / apply / restore
// ---------------------------------------------------------------------------

export function createTranscriptSnapshot(state) {
  return clone({
    duration: state.duration,
    tokens: state.tokens,
    tracks: state.tracks,
    subtitles: state.subtitles,
    markers: state.markers,
    keyframes: state.keyframes,
    policies: state.policies,
  });
}

export function restoreTranscriptSnapshot(state, snapshot) {
  const core = normalizeCore(snapshot);
  return {
    ...state,
    ...core,
    selectedTokenIds: [],
    revision: state.revision + 1,
  };
}

function buildDeletionLabel(plan, index) {
  const text = plan.removedText;
  if (text) {
    const compact = text.replace(/\s+/g, ' ');
    return compact.length > 24 ? `${compact.slice(0, 23)}…` : compact;
  }
  return `삭제 ${index}`;
}

function applyDeleteByTokenIds(state, tokenIds, options = {}) {
  const plan = planTranscriptDelete(state, { ...options, tokenIds });
  if (!plan.ok) {
    return {
      ok: false,
      state,
      plan,
      deletion: null,
      reason: plan.code,
      blockedReasons: plan.blockedReasons,
    };
  }
  const snapshot = createTranscriptSnapshot(state);
  const deletionId = `del-${state.nextDeletionId}`;
  const deletion = {
    id: deletionId,
    label: options.label ?? buildDeletionLabel(plan, state.nextDeletionId),
    tokenIds: [...plan.deletedTokenIds],
    ranges: plan.ranges.map(clone),
    deletedDuration: plan.deletedDuration,
    removedTokens: plan.removedTokens.map(clone),
    removedText: plan.removedText,
    snapshot,
    policies: { ...plan.next.policies },
  };
  const next = {
    ...state,
    duration: plan.next.duration,
    tokens: plan.next.tokens,
    tracks: plan.next.tracks,
    subtitles: plan.next.subtitles,
    markers: plan.next.markers,
    keyframes: plan.next.keyframes,
    policies: { ...plan.next.policies },
    selectedTokenIds: [],
    deletions: [...state.deletions, deletion],
    nextDeletionId: state.nextDeletionId + 1,
    revision: state.revision + 1,
  };
  return { ok: true, state: next, plan, deletion, reason: null, blockedReasons: [] };
}

export function applyTranscriptDelete(state, options = {}) {
  const tokenIds = options.tokenIds ?? state.selectedTokenIds;
  return applyDeleteByTokenIds(state, tokenIds, options);
}

export function deleteTranscriptTokens(state, tokenIds, options = {}) {
  return applyDeleteByTokenIds(state, tokenIds, options);
}

export function undoTranscriptDelete(state) {
  if (!state.deletions.length) {
    return { ok: false, state, reason: 'NOTHING_TO_UNDO', restored: null };
  }
  return restoreTranscriptDeletion(state, state.deletions[state.deletions.length - 1].id);
}

export function restoreTranscriptDeletion(state, deletionId) {
  const index = state.deletions.findIndex((d) => d.id === deletionId);
  if (index === -1) {
    return { ok: false, state, reason: 'DELETION_NOT_FOUND', restored: null };
  }
  const target = state.deletions[index];
  const earlier = state.deletions.slice(0, index);
  const later = state.deletions.slice(index + 1);
  const core = normalizeCore(target.snapshot);
  let current = {
    version: TRANSCRIPT_EDIT_VERSION,
    kind: TRANSCRIPT_EDIT_KIND,
    ...core,
    selectedTokenIds: [],
    deletions: earlier,
    nextDeletionId: computeNextDeletionId(earlier),
    revision: state.revision + 1,
  };
  for (const record of later) {
    const result = applyDeleteByTokenIds(current, record.tokenIds, {
      policies: record.policies,
      label: record.label,
    });
    if (!result.ok) {
      return { ok: false, state, reason: result.reason, restored: null };
    }
    current = result.state;
  }
  current.revision = state.revision + 1;
  return { ok: true, state: current, restored: target, reason: null };
}

export function setTranscriptPolicies(state, patch = {}) {
  const policies = normalizeTranscriptPolicies({ ...state.policies, ...patch });
  if (
    policies.subtitles === state.policies.subtitles &&
    policies.markers === state.policies.markers &&
    policies.keyframes === state.policies.keyframes &&
    policies.lockedPolicy === state.policies.lockedPolicy
  ) {
    return state;
  }
  return { ...state, policies, revision: state.revision + 1 };
}

// ---------------------------------------------------------------------------
// serialization
// ---------------------------------------------------------------------------

export function serializeTranscriptEditState(state) {
  return JSON.stringify(state);
}

export function deserializeTranscriptEditState(input) {
  let data = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch {
      return null;
    }
  }
  try {
    return createTranscriptEditState(data);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// UI view (icon-centric, no text-heavy screen)
// ---------------------------------------------------------------------------

export function buildTranscriptEditView(state, options = {}) {
  const mapped = mapTranscriptTokensToClips(state);
  const selected = new Set(state.selectedTokenIds);
  const selectionRanges = getTranscriptSelectionRanges(state);
  const selectionDuration = selectionRanges.reduce((sum, r) => sum + r.duration, 0);
  const plan =
    state.selectedTokenIds.length > 0
      ? planTranscriptDelete(state, options)
      : null;
  const deletionRows = state.deletions.map((deletion) => ({
    id: deletion.id,
    label: deletion.label,
    text: deletion.removedText,
    deletedDuration: deletion.deletedDuration,
    tokenIds: [...deletion.tokenIds],
    ranges: deletion.ranges.map(clone),
    canRestore: true,
    icon: 'rotate-ccw',
  }));
  const totalDeletedDuration = state.deletions.reduce(
    (sum, d) => sum + d.deletedDuration,
    0,
  );
  const sentenceCount = state.tokens.filter((t) => t.kind === 'sentence').length;
  const wordCount = state.tokens.filter((t) => t.kind === 'word').length;
  const tokenRows = mapped.map((row) => ({
    ...row,
    selected: selected.has(row.tokenId),
    icon: row.kind === 'sentence' ? 'captions' : 'text-cursor-input',
  }));
  const canDelete = Boolean(plan?.ok);
  const blockedReason = plan && !plan.ok ? plan.code : null;

  return {
    version: TRANSCRIPT_EDIT_VERSION,
    tokenRows,
    deletionRows,
    selection: {
      tokenIds: [...state.selectedTokenIds],
      ranges: selectionRanges,
      duration: selectionDuration,
      count: state.selectedTokenIds.length,
      active: state.selectedTokenIds.length > 0,
    },
    plan,
    iconActions: [
      {
        id: 'delete',
        icon: 'scissors',
        enabled: canDelete,
        badgeCount: state.selectedTokenIds.length,
        blockedReason,
      },
      {
        id: 'undo',
        icon: 'undo-2',
        enabled: state.deletions.length > 0,
      },
      {
        id: 'clearSelection',
        icon: 'x',
        enabled: state.selectedTokenIds.length > 0,
      },
    ],
    policyIcons: [
      { id: 'subtitles', icon: 'captions', value: state.policies.subtitles },
      { id: 'markers', icon: 'flag', value: state.policies.markers },
      { id: 'keyframes', icon: 'diamond', value: state.policies.keyframes },
      { id: 'lockedPolicy', icon: 'lock', value: state.policies.lockedPolicy },
    ],
    summary: {
      tokenCount: state.tokens.length,
      sentenceCount,
      wordCount,
      selectedCount: state.selectedTokenIds.length,
      selectedDuration: selectionDuration,
      deletionCount: state.deletions.length,
      totalDeletedDuration,
      canDelete,
      blockedReason,
      statusIcon: canDelete ? 'check' : blockedReason ? 'alert-triangle' : 'circle',
    },
    shortcuts: getTranscriptPlatformAdapter(options.platform ?? 'mac')?.labels ?? null,
  };
}

// ---------------------------------------------------------------------------
// AI recipe / MCP boundary
// ---------------------------------------------------------------------------

function commandResult(state, overrides = {}) {
  return {
    ok: true,
    status: 'ok',
    state,
    blocked: false,
    reason: null,
    result: null,
    ...overrides,
  };
}

function blockedCommandResult(state, reason, result = null) {
  return {
    ok: false,
    status: 'blocked',
    state,
    blocked: true,
    reason,
    result,
  };
}

export function executeTranscriptEditCommand(state, command) {
  if (!isPlainObject(command)) return blockedCommandResult(state, 'UNKNOWN_COMMAND');
  const type = command.type ?? command.op;
  switch (type) {
    case 'selectTokens': {
      try {
        const next = selectTranscriptTokens(state, command.tokenIds ?? [], {
          mode: command.mode,
        });
        return commandResult(next, { result: { selectedTokenIds: next.selectedTokenIds } });
      } catch (err) {
        return blockedCommandResult(state, err.code ?? 'UNKNOWN_TOKEN');
      }
    }
    case 'selectToken': {
      try {
        const next = selectTranscriptToken(state, command.tokenId, command.selected);
        return commandResult(next, { result: { selectedTokenIds: next.selectedTokenIds } });
      } catch (err) {
        return blockedCommandResult(state, err.code ?? 'UNKNOWN_TOKEN');
      }
    }
    case 'selectRange': {
      try {
        const next = selectTranscriptRange(
          state,
          command.fromTokenId ?? command.from,
          command.toTokenId ?? command.to,
          { mode: command.mode },
        );
        return commandResult(next, { result: { selectedTokenIds: next.selectedTokenIds } });
      } catch (err) {
        return blockedCommandResult(state, err.code ?? 'UNKNOWN_TOKEN');
      }
    }
    case 'selectSentence': {
      try {
        const next = selectTranscriptSentence(
          state,
          command.sentenceId,
          command.selected === undefined ? true : command.selected,
        );
        return commandResult(next, { result: { selectedTokenIds: next.selectedTokenIds } });
      } catch (err) {
        return blockedCommandResult(state, err.code ?? 'UNKNOWN_TOKEN');
      }
    }
    case 'clearSelection': {
      const next = clearTranscriptSelection(state);
      return commandResult(next, { result: { selectedTokenIds: next.selectedTokenIds } });
    }
    case 'setPolicies': {
      try {
        const patch = isPlainObject(command.patch)
          ? command.patch
          : {
              ...(command.subtitles !== undefined ? { subtitles: command.subtitles } : {}),
              ...(command.markers !== undefined ? { markers: command.markers } : {}),
              ...(command.keyframes !== undefined ? { keyframes: command.keyframes } : {}),
              ...(command.lockedPolicy !== undefined ? { lockedPolicy: command.lockedPolicy } : {}),
            };
        const next = setTranscriptPolicies(state, patch);
        return commandResult(next, { result: { policies: next.policies } });
      } catch (err) {
        return blockedCommandResult(state, err.code ?? 'INVALID_POLICY');
      }
    }
    case 'planDelete': {
      try {
        const plan = planTranscriptDelete(state, command.options ?? command);
        return commandResult(state, {
          blocked: !plan.ok,
          reason: plan.ok ? null : plan.code,
          result: plan,
        });
      } catch (err) {
        return blockedCommandResult(state, err.code ?? 'INVALID_STATE');
      }
    }
    case 'deleteSelection': {
      try {
        const result = applyTranscriptDelete(state, command.options ?? command);
        if (!result.ok) {
          return blockedCommandResult(state, result.reason, result.plan);
        }
        return commandResult(result.state, {
          result: { plan: result.plan, deletion: result.deletion },
        });
      } catch (err) {
        return blockedCommandResult(state, err.code ?? 'INVALID_STATE');
      }
    }
    case 'deleteTokens': {
      try {
        const result = deleteTranscriptTokens(state, command.tokenIds ?? [], command.options ?? command);
        if (!result.ok) {
          return blockedCommandResult(state, result.reason, result.plan);
        }
        return commandResult(result.state, {
          result: { plan: result.plan, deletion: result.deletion },
        });
      } catch (err) {
        return blockedCommandResult(state, err.code ?? 'INVALID_STATE');
      }
    }
    case 'undoDelete': {
      const result = undoTranscriptDelete(state);
      if (!result.ok) return blockedCommandResult(state, result.reason);
      return commandResult(result.state, { result: { restored: result.restored } });
    }
    case 'restoreDeletion': {
      const result = restoreTranscriptDeletion(state, command.deletionId);
      if (!result.ok) return blockedCommandResult(state, result.reason);
      return commandResult(result.state, { result: { restored: result.restored } });
    }
    case 'view': {
      return commandResult(state, {
        result: buildTranscriptEditView(state, { platform: command.platform }),
      });
    }
    case 'serialize': {
      return commandResult(state, { result: serializeTranscriptEditState(state) });
    }
    case 'deserialize': {
      const next = deserializeTranscriptEditState(command.json ?? command.state);
      if (!next) return blockedCommandResult(state, 'INVALID_STATE');
      return commandResult(next, { result: { revision: next.revision } });
    }
    default:
      return blockedCommandResult(state, 'UNKNOWN_COMMAND');
  }
}

export function runTranscriptEditRecipe(state, recipe) {
  let parsed = recipe;
  if (typeof recipe === 'string') {
    try {
      parsed = JSON.parse(recipe);
    } catch {
      return {
        ok: false,
        status: 'blocked',
        state,
        blocked: true,
        reason: 'INVALID_RECIPE',
        results: [],
        failedStepIndex: null,
      };
    }
  }
  let steps;
  if (Array.isArray(parsed)) steps = parsed;
  else if (isPlainObject(parsed) && Array.isArray(parsed.steps)) steps = parsed.steps;
  else {
    return {
      ok: false,
      status: 'blocked',
      state,
      blocked: true,
      reason: 'INVALID_RECIPE',
      results: [],
      failedStepIndex: null,
    };
  }
  let current = state;
  const results = [];
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    const optional = isPlainObject(step) && step.optional === true;
    const command = isPlainObject(step) && isPlainObject(step.command) ? step.command : step;
    if (!isPlainObject(command)) {
      const result = blockedCommandResult(current, 'UNKNOWN_COMMAND');
      results.push(result);
      if (!optional) {
        return {
          ok: false,
          status: 'blocked',
          state: current,
          blocked: true,
          reason: 'UNKNOWN_COMMAND',
          results,
          failedStepIndex: i,
        };
      }
      continue;
    }
    const result = executeTranscriptEditCommand(current, command);
    results.push(result);
    current = result.state;
    if (!result.ok && !optional) {
      return {
        ok: false,
        status: 'blocked',
        state: current,
        blocked: true,
        reason: result.reason,
        results,
        failedStepIndex: i,
      };
    }
  }
  return {
    ok: true,
    status: 'ok',
    state: current,
    blocked: false,
    reason: null,
    results,
    failedStepIndex: null,
  };
}

export const TRANSCRIPT_MCP_TOOL_NAME = 'monta.transcript_text_edit_ripple';

export const TRANSCRIPT_MCP_TOOL_NAMES = Object.freeze([
  'transcript.select_tokens',
  'transcript.select_range',
  'transcript.plan_delete',
  'transcript.delete_selection',
  'transcript.undo_delete',
  'transcript.restore_deletion',
  'transcript.set_policies',
  'transcript.get_view',
  'transcript.command',
]);

const MCP_TO_COMMAND = Object.freeze({
  'transcript.select_tokens': 'selectTokens',
  'transcript.select_range': 'selectRange',
  'transcript.plan_delete': 'planDelete',
  'transcript.delete_selection': 'deleteSelection',
  'transcript.undo_delete': 'undoDelete',
  'transcript.restore_deletion': 'restoreDeletion',
  'transcript.set_policies': 'setPolicies',
  'transcript.get_view': 'view',
});

export function handleTranscriptMcpCall(state, call) {
  if (!isPlainObject(call)) {
    return blockedCommandResult(state, 'UNKNOWN_COMMAND');
  }
  const name = call.name ?? call.tool;
  const args = isPlainObject(call.arguments)
    ? call.arguments
    : isPlainObject(call.args)
      ? call.args
      : isPlainObject(call.params)
        ? call.params
        : {};
  if (name === 'transcript.command') {
    return executeTranscriptEditCommand(state, args.command ?? args);
  }
  const commandType = MCP_TO_COMMAND[name];
  if (!commandType) {
    return blockedCommandResult(state, 'UNKNOWN_COMMAND');
  }
  return executeTranscriptEditCommand(state, { ...args, type: commandType });
}

export default {
  createTranscriptEditState,
  normalizeTranscriptPolicies,
  normalizeTranscriptTokens,
  normalizeTranscriptTracks,
  normalizeTranscriptSubtitles,
  normalizeTranscriptMarkers,
  normalizeTranscriptKeyframes,
  mapTranscriptTokensToClips,
  getTranscriptSelectionRanges,
  selectTranscriptTokens,
  selectTranscriptToken,
  selectTranscriptRange,
  selectTranscriptSentence,
  clearTranscriptSelection,
  planTranscriptDelete,
  applyTranscriptDelete,
  deleteTranscriptTokens,
  undoTranscriptDelete,
  restoreTranscriptDeletion,
  setTranscriptPolicies,
  createTranscriptSnapshot,
  restoreTranscriptSnapshot,
  serializeTranscriptEditState,
  deserializeTranscriptEditState,
  buildTranscriptEditView,
  executeTranscriptEditCommand,
  runTranscriptEditRecipe,
  handleTranscriptMcpCall,
  getTranscriptPlatformAdapter,
};
