import { describe, expect, it } from 'vitest';
import {
  clipsIntersectingRange,
  formatRangeLabel,
  makeRangeEditRecipe,
  normalizeRange,
  nudgeRange,
  rangeDuration,
  rangeFromViewState,
  resolveRangeDrag,
  splitBoundariesForRange,
} from './rangeSelection';
import type { JsonClip, JsonTimeRange } from './types';

const rt = (n: number) => ({ num: n, timebase: 30, rate_den: 1 });
const tr = (s: number, e: number): JsonTimeRange => ({ start: rt(s), end: rt(e) });
const clip = (id: string, s: number, e: number): Pick<JsonClip, 'clip_id' | 'track_id' | 'tl_range'> => ({
  clip_id: id,
  track_id: 'trk_v1',
  tl_range: tr(s, e),
});

describe('rangeSelection helpers', () => {
  it('normalizes drags and rejects empty ranges', () => {
    expect(normalizeRange(20, 60, 180)).toEqual({ startFrame: 20, endFrame: 60 });
    expect(normalizeRange(60, 20, 180)).toEqual({ startFrame: 20, endFrame: 60 });
    expect(normalizeRange(10, 10, 180)).toBeNull();
    expect(resolveRangeDrag({ anchorFrame: 80, currentFrame: 30, totalFrames: 180 })).toEqual({
      startFrame: 30,
      endFrame: 80,
    });
    expect(resolveRangeDrag({ anchorFrame: 179, currentFrame: 179, totalFrames: 180 })).toEqual({
      startFrame: 179,
      endFrame: 180,
    });
  });

  it('reads explicit range_selection and falls back to I/O points', () => {
    expect(
      rangeFromViewState({
        in_point: rt(5),
        out_point: rt(20),
        range_selection: tr(10, 40),
      } as never)
    ).toEqual({ startFrame: 10, endFrame: 40 });
    expect(
      rangeFromViewState({ in_point: rt(5), out_point: rt(20), range_selection: null } as never)
    ).toEqual({ startFrame: 5, endFrame: 20 });
    expect(rangeFromViewState({ in_point: null, out_point: null } as never)).toBeNull();
  });

  it('nudges whole range and individual boundaries with arrow keys', () => {
    const r = { startFrame: 20, endFrame: 60 };
    expect(nudgeRange(r, 'ArrowRight', { totalFrames: 180 })).toEqual({ startFrame: 21, endFrame: 61 });
    expect(nudgeRange(r, 'ArrowLeft', { totalFrames: 180, shiftKey: true })).toEqual({
      startFrame: 20,
      endFrame: 55,
    });
    expect(nudgeRange(r, 'ArrowRight', { totalFrames: 180, altKey: true })).toEqual({
      startFrame: 21,
      endFrame: 60,
    });
    expect(nudgeRange(r, 'ArrowLeft', { totalFrames: 180, shiftKey: true, altKey: true })).toEqual({
      startFrame: 15,
      endFrame: 60,
    });
  });

  it('finds intersecting clips and split boundaries deterministically', () => {
    const clips = [clip('a', 0, 90), clip('b', 90, 180)];
    const range = { startFrame: 30, endFrame: 150 };
    expect(clipsIntersectingRange(clips, range).map((c) => c.clip_id)).toEqual(['a', 'b']);
    expect(splitBoundariesForRange(clips, range)).toEqual([150, 30]);
    expect(rangeDuration(range)).toBe(120);
    expect(formatRangeLabel(range, { num: 30, den: 1 })).toContain('120f');
  });

  it('builds the AI/API range recipe payload', () => {
    const recipe = makeRangeEditRecipe({
      range: { startFrame: 30, endFrame: 150 },
      operations: [{ op: 'batch', speed: 1.25, style: '필름' }, { op: 'export' }],
      pasteAtFrame: 90,
    });
    expect(recipe.range).toEqual({ start_frame: 30, end_frame: 150 });
    expect(recipe.paste_at_frame).toBe(90);
    expect(recipe.operations.map((o) => o.op)).toEqual(['batch', 'export']);
  });
});
