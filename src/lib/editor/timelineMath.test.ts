import { describe, expect, it } from 'vitest';
import {
  computeZoomAnchorScroll,
  formatTimecode,
  makeRationalTime,
  selectWaveformLod,
  sliceAudioWaveformBins,
  snapFrame,
  snapFrameMagnetic,
} from './timelineMath';
import type { JsonFps, SnapTarget } from './types';

const FPS30: JsonFps = { num: 30, den: 1 };
const FPS24: JsonFps = { num: 24, den: 1 };

describe('timelineMath', () => {
  it('formats timecode dynamically per rational sequence fps', () => {
    expect(formatTimecode(9015, FPS30)).toBe('00:05:00:15');
    expect(formatTimecode(240, FPS24)).toBe('00:00:10:00');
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
});
