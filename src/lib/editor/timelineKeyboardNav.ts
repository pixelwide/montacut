/**
 * Pure keyboard navigation helpers for timeline clips.
 *
 * Kept free of DOM / Svelte dependencies so navigation rules can be unit-tested
 * without jsdom. TimelineDom wires these helpers to its keyboard handlers.
 */

export type TimelineNavMove = 'left' | 'right' | 'up' | 'down' | 'first' | 'last';

export interface TimelineNavRangeTime {
  num: number;
}

export interface TimelineNavRange {
  start: TimelineNavRangeTime;
  end: TimelineNavRangeTime;
}

export interface TimelineNavClip {
  clip_id: string;
  track_id: string;
  tl_range: TimelineNavRange;
}

export interface TimelineNavTrack {
  track_id: string;
  order: number;
}

function startOf(clip: TimelineNavClip): number {
  return clip.tl_range.start.num;
}

function endOf(clip: TimelineNavClip): number {
  return clip.tl_range.end.num;
}

function compareClipsInTrack(a: TimelineNavClip, b: TimelineNavClip): number {
  return (
    startOf(a) - startOf(b) ||
    endOf(a) - endOf(b) ||
    a.clip_id.localeCompare(b.clip_id)
  );
}

/** Track order map with deterministic fallback for tracks missing from `tracks`. */
function buildTrackOrder(tracks: readonly TimelineNavTrack[], clips: readonly TimelineNavClip[]): Map<string, number> {
  const order = new Map<string, number>();
  const sortedTracks = [...tracks].sort(
    (a, b) => a.order - b.order || a.track_id.localeCompare(b.track_id)
  );
  sortedTracks.forEach((track, index) => order.set(track.track_id, index));
  const unknown = new Set<string>();
  for (const clip of clips) {
    if (!order.has(clip.track_id)) unknown.add(clip.track_id);
  }
  [...unknown]
    .sort((a, b) => a.localeCompare(b))
    .forEach((trackId, index) => order.set(trackId, sortedTracks.length + index));
  return order;
}

/** Chronological timeline order: start frame, then track order, then clip id. */
export function sortTimelineClipsForKeyboard<T extends TimelineNavClip>(
  clips: readonly T[],
  tracks: readonly TimelineNavTrack[]
): T[] {
  const trackOrder = buildTrackOrder(tracks, clips);
  return [...clips].sort(
    (a, b) =>
      startOf(a) - startOf(b) ||
      (trackOrder.get(a.track_id) ?? 0) - (trackOrder.get(b.track_id) ?? 0) ||
      a.clip_id.localeCompare(b.clip_id)
  );
}

function findClip<T extends TimelineNavClip>(clips: readonly T[], clipId: string | null): T | null {
  if (!clipId) return null;
  return clips.find((clip) => clip.clip_id === clipId) ?? null;
}

/**
 * Find the left/right neighbor on the same track.
 * Left/right is based on clip start order (then end, then clip id).
 */
export function findHorizontalNeighbor<T extends TimelineNavClip>(
  clips: readonly T[],
  currentClipId: string | null,
  direction: 'left' | 'right'
): T | null {
  const current = findClip(clips, currentClipId);
  if (!current) return null;
  const sameTrack = clips
    .filter((clip) => clip.track_id === current.track_id)
    .sort(compareClipsInTrack);
  const index = sameTrack.findIndex((clip) => clip.clip_id === current.clip_id);
  if (index < 0) return null;
  const nextIndex = direction === 'left' ? index - 1 : index + 1;
  return sameTrack[nextIndex] ?? null;
}

function overlapFrames(a: TimelineNavClip, b: TimelineNavClip): number {
  return Math.min(endOf(a), endOf(b)) - Math.max(startOf(a), startOf(b));
}

/**
 * Find a clip on the nearest track above/below that overlaps the current clip's
 * time range. If several clips on that track overlap, pick the largest overlap,
 * then earliest start, then clip id.
 */
export function findVerticalOverlapClip<T extends TimelineNavClip>(
  clips: readonly T[],
  tracks: readonly TimelineNavTrack[],
  currentClipId: string | null,
  direction: 'up' | 'down'
): T | null {
  const current = findClip(clips, currentClipId);
  if (!current) return null;
  const trackOrder = buildTrackOrder(tracks, clips);
  const orderedTrackIds = [...trackOrder.entries()]
    .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
    .map(([trackId]) => trackId);
  const currentIndex = orderedTrackIds.indexOf(current.track_id);
  if (currentIndex < 0) return null;
  const step = direction === 'up' ? -1 : 1;
  for (let i = currentIndex + step; i >= 0 && i < orderedTrackIds.length; i += step) {
    const trackId = orderedTrackIds[i];
    const candidates = clips
      .filter((clip) => clip.track_id === trackId && overlapFrames(clip, current) > 0)
      .sort(
        (a, b) =>
          overlapFrames(b, current) - overlapFrames(a, current) ||
          startOf(a) - startOf(b) ||
          a.clip_id.localeCompare(b.clip_id)
      );
    if (candidates.length > 0) return candidates[0];
  }
  return null;
}

export function firstTimelineClip<T extends TimelineNavClip>(
  clips: readonly T[],
  tracks: readonly TimelineNavTrack[]
): T | null {
  return sortTimelineClipsForKeyboard(clips, tracks)[0] ?? null;
}

export function lastTimelineClip<T extends TimelineNavClip>(
  clips: readonly T[],
  tracks: readonly TimelineNavTrack[]
): T | null {
  const sorted = sortTimelineClipsForKeyboard(clips, tracks);
  return sorted[sorted.length - 1] ?? null;
}

/**
 * Resolve the clip id that should be treated as current. A valid explicit
 * selection wins; otherwise prefer a clip under the playhead on the selected
 * track, then any clip under the playhead, then the first clip.
 */
export function resolveTimelineClipId(
  clips: readonly TimelineNavClip[],
  tracks: readonly TimelineNavTrack[],
  selectedClipIds: readonly string[],
  playheadFrame?: number,
  selectedTrackId?: string | null
): string | null {
  for (const id of selectedClipIds) {
    if (clips.some((clip) => clip.clip_id === id)) return id;
  }
  if (typeof playheadFrame === 'number' && Number.isFinite(playheadFrame)) {
    const containing = clips.filter(
      (clip) =>
        playheadFrame >= clip.tl_range.start.num && playheadFrame < clip.tl_range.end.num
    );
    const onSelectedTrack = selectedTrackId
      ? containing.find((clip) => clip.track_id === selectedTrackId)
      : undefined;
    if (onSelectedTrack) return onSelectedTrack.clip_id;
    if (containing.length > 0) {
      return sortTimelineClipsForKeyboard(containing, tracks)[0].clip_id;
    }
  }
  return firstTimelineClip(clips, tracks)?.clip_id ?? null;
}

/** Apply a single keyboard move to the current clip selection. */
export function moveTimelineClipSelection(
  clips: readonly TimelineNavClip[],
  tracks: readonly TimelineNavTrack[],
  currentClipId: string | null,
  move: TimelineNavMove
): string | null {
  if (clips.length === 0) return null;
  if (move === 'first') return firstTimelineClip(clips, tracks)?.clip_id ?? null;
  if (move === 'last') return lastTimelineClip(clips, tracks)?.clip_id ?? null;
  const current = findClip(clips, currentClipId);
  if (!current) return firstTimelineClip(clips, tracks)?.clip_id ?? null;
  if (move === 'left' || move === 'right') {
    return findHorizontalNeighbor(clips, current.clip_id, move)?.clip_id ?? null;
  }
  return (
    findVerticalOverlapClip(clips, tracks, current.clip_id, move)?.clip_id ?? null
  );
}

/** Format the accessible label for a timeline clip. */
export function formatClipAccessibleLabel(
  clip: TimelineNavClip,
  formatTimecode: (frame: number) => string,
  labels?: { clip?: string; track?: string }
): string {
  const start = clip.tl_range.start.num;
  const duration = Math.max(0, clip.tl_range.end.num - start);
  const clipLabel = labels?.clip ?? clip.clip_id;
  const trackLabel = labels?.track ?? clip.track_id;
  return `클립 ${clipLabel}, 트랙 ${trackLabel}, 시작 ${formatTimecode(start)}, 길이 ${formatTimecode(duration)} (${duration}프레임)`;
}
