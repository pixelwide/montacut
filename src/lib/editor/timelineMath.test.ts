import { describe, expect, it } from 'vitest';
import {
  computeZoomAnchorScroll,
  formatTimecode,
  isTimelineClick,
  makeRationalTime,
  filterRazorSnapTargets,
  resolveEdgeDragRange,
  resolveRazorSplitFrame,
  resolveRollDragRange,
  resolveSplitClipIdAtPlayhead,
  selectWaveformLod,
  sliceAudioWaveformBins,
  snapFrame,
  snapFrameMagnetic,
} from './timelineMath';
import type { JsonFps, JsonClip, SnapTarget } from './types';

const FPS30: JsonFps = { num: 30, den: 1 };
const FPS24: JsonFps = { num: 24, den: 1 };

describe('timelineMath', () => {
  it('formats timecode dynamically per rational sequence fps', () => {
    expect(formatTimecode(9015, FPS30)).toBe('00:05:00:15');
    expect(formatTimecode(240, FPS24)).toBe('00:00:10:00');
  });

  it('distinguishes simple timeline clicks from drags by pointer threshold', () => {
    expect(isTimelineClick(100, 100)).toBe(true);
    expect(isTimelineClick(100, 103)).toBe(true);
    expect(isTimelineClick(100, 97)).toBe(true);
    expect(isTimelineClick(100, 104)).toBe(false);
    expect(isTimelineClick(100, 96)).toBe(false);
    // Range selection drag tolerates small click jitter (5px) before becoming a drag.
    expect(isTimelineClick(100, 105, 5)).toBe(true);
    expect(isTimelineClick(100, 95, 5)).toBe(true);
    expect(isTimelineClick(100, 106, 5)).toBe(false);
  });

  it('selects waveform LOD monotonically across zoom thresholds', () => {
    expect(selectWaveformLod(10)).toBe(4096);
    expect(selectWaveformLod(19.9)).toBe(4096);
    expect(selectWaveformLod(20)).toBe(1024);
    expect(selectWaveformLod(99.9)).toBe(1024);
    expect(selectWaveformLod(100)).toBe(256);
    expect(selectWaveformLod(240)).toBe(256);
  });

  it('keeps anchor frame visually fixed when zooming in and out', () => {
    const zoomedIn = computeZoomAnchorScroll({
      oldPxPerSec: 40,
      newPxPerSec: 120,
      oldScrollPx: 100,
      anchorFrame: 300, // 10s -> oldOffset = 400 - 100 = 300px
      fps: FPS30,
      viewportWidthPx: 1000,
      maxDurationFrames: 1800,
    });
    expect(zoomedIn.pxPerSec).toBe(120);
    // At 120px/s, 10s = 1200px, minus 300px offset = 900px scroll
    expect(zoomedIn.scrollPx).toBe(900);
  });

  it('breaks snap ties by min distance -> earlier frame -> lexicographic target_id', () => {
    const targets: SnapTarget[] = [
      { target_id: 'clip_b', time: makeRationalTime(123, FPS30) },
      { target_id: 'clip_a', time: makeRationalTime(123, FPS30) },
      { target_id: 'beat_early', time: makeRationalTime(117, FPS30) },
    ];
    // At rawFrame=120, dist=3 for 117 and 123; earlier frame 117 wins
    expect(snapFrame(120, targets, 4, true)).toEqual({
      frame: 117,
      snapped: true,
      targetId: 'beat_early',
    });
    // Removing beat_early -> tie between clip_b and clip_a at 123 resolves lexicographically to clip_a
    expect(snapFrame(120, targets.slice(0, 2), 4, true)).toEqual({
      frame: 123,
      snapped: true,
      targetId: 'clip_a',
    });
    // Snap disabled never alters rawFrame
    expect(snapFrame(120, targets, 4, false)).toEqual({
      frame: 120,
      snapped: false,
      targetId: null,
    });
  });

  it('slices waveform bins accurately from trimmed clip src_range', () => {
    const slice = sliceAudioWaveformBins({
      srcStartFrame: 30, // 1.0s
      srcEndFrame: 90, // 3.0s
      fps: FPS30,
      sampleRate: 48000,
      lodSamplesPerBin: 1024,
    });
    // startBin = floor(48000/1024)=46, endBin=ceil(144000/1024)=141 => count=95
    expect(slice.startBin).toBe(46);
    expect(slice.count).toBe(95);
  });
  it('magnetic snap holds until release tolerance and alt bypasses', () => {
    const targets = [{ target_id: 'a:start', time: { num: 100, timebase: 30, rate_den: 1 } }];
    // attach within tolerance
    expect(snapFrameMagnetic(103, targets, 4, true, null).targetId).toBe('a:start');
    // still attached beyond attach tolerance, within release (4*1.75=7)
    expect(snapFrameMagnetic(106, targets, 4, true, 'a:start')).toEqual({
      frame: 100, snapped: true, targetId: 'a:start',
    });
    // released beyond release tolerance
    expect(snapFrameMagnetic(108, targets, 4, true, 'a:start').snapped).toBe(false);
    // alt bypass + toggle off
    expect(snapFrameMagnetic(100, targets, 4, true, 'a:start', true).snapped).toBe(false);
    expect(snapFrameMagnetic(100, targets, 4, false, null).snapped).toBe(false);
  });

  it('resolves keyboard split clip even when selection/track is stale after a drop', () => {
    const clips = [
      { clip_id: 'audio_master', track_id: 'trk_a_master', tl_range: { start: makeRationalTime(0, FPS30), end: makeRationalTime(50, FPS30) } },
      { clip_id: 'video_clip', track_id: 'trk_v1', tl_range: { start: makeRationalTime(0, FPS30), end: makeRationalTime(198, FPS30) } },
    ];
    // Stale selected track is the audio track and no clip is selected: still split the clip at playhead.
    expect(resolveSplitClipIdAtPlayhead(clips, [], 'trk_a_master', 99)).toBe('video_clip');
    // Selected clip containing playhead wins.
    expect(resolveSplitClipIdAtPlayhead(clips, ['video_clip'], 'trk_a_master', 99)).toBe('video_clip');
    // Playhead on a clip boundary is not a valid split target.
    expect(resolveSplitClipIdAtPlayhead(clips, [], 'trk_v1', 0)).toBeNull();
  });

  it('razor split frame stays strictly inside clip even when snapping near its own edge', () => {
    const clip = {
      clip_id: 'c1',
      track_id: 'trk_v1',
      tl_range: { start: makeRationalTime(0, FPS30), end: makeRationalTime(198, FPS30) },
    } as unknown as JsonClip;
    const snapTargets: SnapTarget[] = [
      { target_id: 'playhead', time: makeRationalTime(0, FPS30) },
      { target_id: 'c1:start', time: makeRationalTime(0, FPS30) },
      { target_id: 'c1:end', time: makeRationalTime(198, FPS30) },
    ];
    // Click at frame 1: own boundary snap would yield 0, which the engine rejects.
    const frame = resolveRazorSplitFrame({
      clip,
      clientX: 190 + (1 / 30) * 48,
      timelineLeftPx: 0,
      pxPerSec: 48,
      fps: FPS30,
      scrollPx: 0,
      snapTargets,
      snapToleranceFrames: 4,
      snapEnabled: true,
    });
    expect(frame).toBeGreaterThan(clip.tl_range.start.num);
    expect(frame).toBeLessThan(clip.tl_range.end.num);
    // Mid-clip click still snaps to the playhead marker when present.
    const mid = resolveRazorSplitFrame({
      clip,
      clientX: 190 + (99 / 30) * 48,
      timelineLeftPx: 0,
      pxPerSec: 48,
      fps: FPS30,
      scrollPx: 0,
      snapTargets: [{ target_id: 'playhead', time: makeRationalTime(101, FPS30) }],
      snapToleranceFrames: 4,
      snapEnabled: true,
    });
    expect(mid).toBe(101);
  });

  it('filters only the clicked clip boundaries from razor snap targets', () => {
    const targets: SnapTarget[] = [
      { target_id: 'c1:start', time: makeRationalTime(0, FPS30) },
      { target_id: 'c1:end', time: makeRationalTime(198, FPS30) },
      { target_id: 'c2:start', time: makeRationalTime(198, FPS30) },
      { target_id: 'playhead', time: makeRationalTime(100, FPS30) },
    ];
    expect(filterRazorSnapTargets('c1', targets).map((t) => t.target_id)).toEqual([
      'c2:start',
      'playhead',
    ]);
  });

  it('computes live edge trim and roll geometry with a one-frame minimum', () => {
    expect(resolveEdgeDragRange(100, 200, 'Start', 130)).toEqual({ start: 130, end: 200 });
    expect(resolveEdgeDragRange(100, 200, 'End', 170)).toEqual({ start: 100, end: 170 });
    // Dragging past the opposite edge clamps to keep at least one frame.
    expect(resolveEdgeDragRange(100, 200, 'Start', 250)).toEqual({ start: 199, end: 200 });
    expect(resolveEdgeDragRange(100, 200, 'End', 20)).toEqual({ start: 100, end: 101 });
    expect(resolveEdgeDragRange(100, 200, 'Start', -20)).toEqual({ start: 0, end: 200 });

    expect(resolveRollDragRange(100, 200, 300, 230)).toEqual({ leftEnd: 230, rightStart: 230 });
    expect(resolveRollDragRange(100, 200, 300, 50)).toEqual({ leftEnd: 101, rightStart: 101 });
    expect(resolveRollDragRange(100, 200, 300, 500)).toEqual({ leftEnd: 299, rightStart: 299 });
  });

  it('snaps clip move, trim and razor cuts to auto beat markers (strong/weak)', () => {
    const beatTargets: SnapTarget[] = [
      { target_id: 'beat:beat_auto_000030', time: makeRationalTime(30, FPS30) },
      { target_id: 'beat:beat_auto_000060', time: makeRationalTime(60, FPS30) },
    ];
    // Clip body move uses magnetic snap with hysteresis.
    const move = snapFrameMagnetic(32, beatTargets, 4, true, null, false);
    expect(move).toEqual({ frame: 30, snapped: true, targetId: 'beat:beat_auto_000030' });
    const sticky = snapFrameMagnetic(35, beatTargets, 4, true, 'beat:beat_auto_000030', false);
    expect(sticky.frame).toBe(30); // 5f <= 4f * 1.75 release tolerance
    expect(snapFrameMagnetic(35, beatTargets, 4, true, 'beat:beat_auto_000030', true).snapped).toBe(false);

    // Edge trim snaps to the nearest beat marker.
    const trim = snapFrame(59, beatTargets, 4, true);
    expect(trim).toEqual({ frame: 60, snapped: true, targetId: 'beat:beat_auto_000060' });

    // Razor cut snaps to the beat marker inside the clip.
    const clip = {
      clip_id: 'c1',
      track_id: 'v1',
      asset_id: 'a1',
      tl_range: { start: makeRationalTime(0, FPS30), end: makeRationalTime(90, FPS30) },
    } as JsonClip;
    const cut = resolveRazorSplitFrame({
      clip,
      clientX: 190 + (31 / 30) * 48,
      timelineLeftPx: 0,
      pxPerSec: 48,
      fps: FPS30,
      scrollPx: 0,
      snapTargets: beatTargets,
      snapToleranceFrames: 4,
      snapEnabled: true,
    });
    expect(cut).toBe(30);
  });
});
