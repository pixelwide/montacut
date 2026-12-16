import { describe, expect, it } from 'vitest';
import {
  findHorizontalNeighbor,
  findVerticalOverlapClip,
  firstTimelineClip,
  formatClipAccessibleLabel,
  lastTimelineClip,
  moveTimelineClipSelection,
  resolveTimelineClipId,
  type TimelineNavClip,
  type TimelineNavTrack,
} from './timelineKeyboardNav';

const tracks: TimelineNavTrack[] = [
  { track_id: 'trk_v2', order: 2 },
  { track_id: 'trk_v1', order: 1 },
  { track_id: 'trk_a1', order: 3 },
];

function clip(id: string, trackId: string, start: number, end: number): TimelineNavClip {
  return {
    clip_id: id,
    track_id: trackId,
    tl_range: { start: { num: start }, end: { num: end } },
  };
}

const clips: TimelineNavClip[] = [
  clip('v1_a', 'trk_v1', 0, 30),
  clip('v1_b', 'trk_v1', 30, 60),
  clip('v1_c', 'trk_v1', 90, 120),
  clip('v2_a', 'trk_v2', 10, 40),
  clip('v2_b', 'trk_v2', 100, 130),
  clip('a1_a', 'trk_a1', 0, 120),
];

describe('timelineKeyboardNav horizontal', () => {
  it('finds left/right neighbors on the same track by start order', () => {
    expect(findHorizontalNeighbor(clips, 'v1_b', 'left')?.clip_id).toBe('v1_a');
    expect(findHorizontalNeighbor(clips, 'v1_b', 'right')?.clip_id).toBe('v1_c');
  });

  it('returns null at track edges and for unknown/empty selection', () => {
    expect(findHorizontalNeighbor(clips, 'v1_a', 'left')).toBeNull();
    expect(findHorizontalNeighbor(clips, 'v1_c', 'right')).toBeNull();
    expect(findHorizontalNeighbor(clips, null, 'right')).toBeNull();
    expect(findHorizontalNeighbor(clips, 'missing', 'right')).toBeNull();
  });
});

describe('timelineKeyboardNav vertical', () => {
  it('finds an overlapping clip on the nearest track above/below', () => {
    // From v1_b (30-60), track v2 (below) has v2_a (10-40) overlapping [30,40).
    expect(findVerticalOverlapClip(clips, tracks, 'v1_b', 'down')?.clip_id).toBe('v2_a');
    // Up from v2_a (10-40) to v1: v1_a overlaps [10,30) more than v1_b [30,40).
    expect(findVerticalOverlapClip(clips, tracks, 'v2_a', 'up')?.clip_id).toBe('v1_a');
  });

  it('skips tracks without overlapping clips and picks the largest overlap', () => {
    // v2_b (100-130) -> up: v1_c (90-120) overlaps 20f.
    expect(findVerticalOverlapClip(clips, tracks, 'v2_b', 'up')?.clip_id).toBe('v1_c');
    // v2_b (100-130) -> down: a1_a (0-120) overlaps 20f.
    expect(findVerticalOverlapClip(clips, tracks, 'v2_b', 'down')?.clip_id).toBe('a1_a');
    // a1_a (0-120) -> up: v2_a overlaps 30f and v2_b overlaps 20f; largest wins.
    expect(findVerticalOverlapClip(clips, tracks, 'a1_a', 'up')?.clip_id).toBe('v2_a');
  });

  it('returns null when no track in that direction overlaps', () => {
    expect(findVerticalOverlapClip(clips, tracks, 'a1_a', 'down')).toBeNull();
    expect(findVerticalOverlapClip(clips, tracks, 'v1_b', 'up')).toBeNull();
    expect(findVerticalOverlapClip(clips, tracks, 'v2_a', 'up')?.clip_id).toBe('v1_a');
    expect(findVerticalOverlapClip(clips, tracks, null, 'up')).toBeNull();
  });

  it('treats touching ranges as non-overlapping (half-open ranges)', () => {
    const touching: TimelineNavClip[] = [
      clip('top', 'trk_v1', 0, 30),
      clip('bottom', 'trk_v2', 30, 60),
    ];
    expect(findVerticalOverlapClip(touching, tracks, 'top', 'down')).toBeNull();
  });
});

describe('timelineKeyboardNav first/last and moves', () => {
  it('orders first/last chronologically with track order tie-break', () => {
    expect(firstTimelineClip(clips, tracks)?.clip_id).toBe('v1_a');
    expect(lastTimelineClip(clips, tracks)?.clip_id).toBe('v2_b');
  });

  it('moves selection for each direction and handles Home/End', () => {
    expect(moveTimelineClipSelection(clips, tracks, 'v1_b', 'left')).toBe('v1_a');
    expect(moveTimelineClipSelection(clips, tracks, 'v1_b', 'right')).toBe('v1_c');
    expect(moveTimelineClipSelection(clips, tracks, 'v1_b', 'down')).toBe('v2_a');
    expect(moveTimelineClipSelection(clips, tracks, 'v2_a', 'up')).toBe('v1_a');
    expect(moveTimelineClipSelection(clips, tracks, 'v1_c', 'first')).toBe('v1_a');
    expect(moveTimelineClipSelection(clips, tracks, 'v1_a', 'last')).toBe('v2_b');
  });

  it('returns null at boundaries and falls back to first when current is unknown', () => {
    expect(moveTimelineClipSelection(clips, tracks, 'v1_a', 'left')).toBeNull();
    expect(moveTimelineClipSelection(clips, tracks, 'v1_a', 'up')).toBeNull();
    expect(moveTimelineClipSelection(clips, tracks, null, 'right')).toBe('v1_a');
    expect(moveTimelineClipSelection(clips, tracks, 'missing', 'right')).toBe('v1_a');
    expect(moveTimelineClipSelection([], tracks, null, 'first')).toBeNull();
  });
});

describe('timelineKeyboardNav selection resolution and label', () => {
  it('prefers an explicit valid selection', () => {
    expect(resolveTimelineClipId(clips, tracks, ['v2_b'], 20, 'trk_v1')).toBe('v2_b');
  });

  it('falls back to playhead clip on selected track, then any playhead clip, then first', () => {
    expect(resolveTimelineClipId(clips, tracks, [], 35, 'trk_v1')).toBe('v1_b');
    expect(resolveTimelineClipId(clips, tracks, [], 35, 'trk_v2')).toBe('v2_a');
    expect(resolveTimelineClipId(clips, tracks, [], 80, 'trk_v1')).toBe('a1_a');
    expect(resolveTimelineClipId(clips, tracks, ['missing'], 80)).toBe('a1_a');
    expect(resolveTimelineClipId([], tracks, [], 0)).toBeNull();
  });

  it('formats clip label with name, track, start and duration', () => {
    const label = formatClipAccessibleLabel(clip('clp_1', 'trk_v1', 30, 60), (f) => `TC(${f})`);
    expect(label).toBe('클립 clp_1, 트랙 trk_v1, 시작 TC(30), 길이 TC(30) (30프레임)');
  });
});
