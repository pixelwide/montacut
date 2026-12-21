import { describe, expect, it } from 'vitest';
import {
  assetDurationFrames,
  assetSourceFrameStep,
  buildSourceEditIntent,
  normalizeSourceRangeToAssetGrid,
  rationalTimeToFrame,
  type SourceEditContext,
} from './sourceEditIntents';
import type { JsonClip, JsonFps, JsonMediaAsset } from './types';

const FPS: JsonFps = { num: 30, den: 1 };

function rt(frame: number, fps: JsonFps = FPS) {
  return { num: frame, timebase: fps.num, rate_den: fps.den };
}

function asset(overrides: Partial<JsonMediaAsset> = {}): JsonMediaAsset {
  return {
    asset_id: 'ast_dance_A',
    rel_path: 'src/ast_dance_A.frames',
    content_sha256: 'sha256:test',
    media_kind: 'video',
    role: 'dance',
    sub_role: null,
    source_part_id: null,
    pool_status: 'active_valid',
    quarantine_reason: null,
    stream_timebase: 30,
    source_start: rt(0),
    duration: rt(140),
    embedded_audio_present: true,
    proxy_map_ref: null,
    status: 'online',
    rights_note: 'synthetic_generated',
    ...overrides,
  };
}

function clip(overrides: Partial<JsonClip> = {}): JsonClip {
  return {
    clip_id: 'clp_conn_B',
    track_id: 'trk_v1',
    asset_id: 'ast_conn_B',
    role_hint: 'drama',
    sub_role_hint: null,
    src_range: { start: rt(0), end: rt(180) },
    tl_range: { start: rt(420), end: rt(600) },
    speed: { num: 1, den: 1 },
    speed_approved: false,
    freeze_pad_frames: 0,
    freeze_pad_approved: false,
    audio_link: {
      linked_audio_clip_id: null,
      gain_milli_db: 0,
      muted: true,
      l_cut_offset: rt(0),
      audio_tail_range: null,
    },
    sync_parent: { parent_clip_id: null, offset: rt(0) },
    origin: { created_by: 'human', created_at_rev: 0, split_from_clip_id: null },
    ...overrides,
  };
}

function ctx(overrides: Partial<SourceEditContext> = {}): SourceEditContext {
  return {
    actionId: 'ACT-14',
    fps: FPS,
    assets: [asset()],
    selectedAssetId: 'ast_dance_A',
    inPoint: null,
    outPoint: null,
    playheadFrame: 300,
    selectedTrackId: 'trk_v1',
    selectedClipIds: [],
    clips: [clip()],
    newClipIdSuffix: 'sfx',
    ...overrides,
  };
}

describe('sourceEditIntents', () => {
  it('converts rational asset durations (video and audio timebases) to sequence frames', () => {
    expect(rationalTimeToFrame({ num: 140, timebase: 30, rate_den: 1 }, FPS)).toBe(140);
    expect(rationalTimeToFrame({ num: 1440000, timebase: 48000, rate_den: 1 }, FPS)).toBe(900);
    expect(rationalTimeToFrame({ num: 0, timebase: 0, rate_den: 1 }, FPS)).toBeNull();
  });

  it('fits a 24fps asset in a 30fps sequence to the shared 5-frame grid (159f -> 195f, not 199f)', () => {
    const clip24 = asset({
      asset_id: 'ast_24fps',
      duration: { num: 159, timebase: 24, rate_den: 1 },
      source_start: { num: 0, timebase: 24, rate_den: 1 },
    });
    expect(assetSourceFrameStep(clip24, FPS)).toBe(5);
    expect(assetDurationFrames(clip24, FPS)).toBe(195);
    const result = buildSourceEditIntent(
      ctx({
        actionId: 'ACT-14',
        assets: [clip24],
        selectedAssetId: 'ast_24fps',
        playheadFrame: 0,
      })
    );
    expect(result.ok).toBe(true);
    if (!result.ok || !('InsertRange' in result.intent)) return;
    expect(result.intent.InsertRange.src_range).toEqual({ start: rt(0), end: rt(195) });
    expect(normalizeSourceRangeToAssetGrid(0, 199, clip24, FPS)).toEqual({ start: 0, end: 195 });
  });

  it('snaps explicit media-bin ranges onto the asset source grid', () => {
    const clip24 = asset({
      asset_id: 'ast_24fps',
      duration: { num: 159, timebase: 24, rate_den: 1 },
      source_start: { num: 0, timebase: 24, rate_den: 1 },
    });
    const result = buildSourceEditIntent(
      ctx({
        actionId: 'ACT-14',
        assets: [clip24],
        selectedAssetId: 'ast_24fps',
        sourceRangeFrames: { start: 3, end: 75 },
      })
    );
    expect(result.ok).toBe(true);
    if (!result.ok || !('InsertRange' in result.intent)) return;
    expect(result.intent.InsertRange.src_range).toEqual({ start: rt(0), end: rt(75) });
  });

  it('builds ACT-14 InsertRange with full asset, default track fallback, and role hint', () => {
    const result = buildSourceEditIntent(
      ctx({ actionId: 'ACT-14', selectedTrackId: null })
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.intent).toEqual({
      InsertRange: {
        track_id: 'trk_v1',
        at_time: rt(300),
        asset_id: 'ast_dance_A',
        src_range: { start: rt(0), end: rt(140) },
        new_clip_id: 'clp_ins_sfx',
        role_hint: 'dance',
        ripple_override: null,
      },
    });
  });

  it('builds ACT-15 OverwriteRange with selected track and playhead-length timeline range', () => {
    const result = buildSourceEditIntent(
      ctx({
        actionId: 'ACT-15',
        selectedTrackId: 'trk_v2',
        playheadFrame: 300,
        inPoint: rt(40),
        outPoint: rt(100),
      })
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.intent).toEqual({
      OverwriteRange: {
        track_id: 'trk_v2',
        tl_range: { start: rt(300), end: rt(360) },
        asset_id: 'ast_dance_A',
        src_range: { start: rt(40), end: rt(100) },
        new_clip_id: 'clp_ovw_sfx',
        role_hint: 'dance',
      },
    });
  });

  it('builds ACT-16 ReplaceSelectedSameLength with target length, source start, and no speed change', () => {
    const result = buildSourceEditIntent(
      ctx({
        actionId: 'ACT-16',
        inPoint: rt(10),
        outPoint: rt(50),
        selectedClipIds: ['clp_conn_B'],
        clips: [clip()],
      })
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.intent).toEqual({
      ReplaceSelectedSameLength: {
        target_clip_id: 'clp_conn_B',
        new_clip_id: 'clp_rep_sfx',
        new_asset_id: 'ast_dance_A',
        new_src_range: { start: rt(10), end: rt(190) },
        new_speed: null,
        speed_approved: false,
        new_audio_muted: null,
      },
    });
    if (!result.ok || !('ReplaceSelectedSameLength' in result.intent)) return;
    const replaced = result.intent.ReplaceSelectedSameLength;
    expect(replaced.new_src_range.end.num - replaced.new_src_range.start.num).toBe(
      600 - 420
    );
  });

  it('reports a banner-ready failure when no source asset is selected', () => {
    const result = buildSourceEditIntent(ctx({ selectedAssetId: null }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('no_source_asset');
    expect(result.message).toContain('소스 에셋');
  });

  it('uses in/out only when both points form a valid source range, otherwise whole asset', () => {
    const valid = buildSourceEditIntent(
      ctx({ inPoint: rt(40), outPoint: rt(100) })
    );
    expect(valid.ok).toBe(true);
    if (valid.ok && 'InsertRange' in valid.intent) {
      expect(valid.intent.InsertRange.src_range).toEqual({
        start: rt(40),
        end: rt(100),
      });
    }

    const reversed = buildSourceEditIntent(
      ctx({ inPoint: rt(100), outPoint: rt(40) })
    );
    expect(reversed.ok).toBe(true);
    if (reversed.ok && 'InsertRange' in reversed.intent) {
      expect(reversed.intent.InsertRange.src_range).toEqual({
        start: rt(0),
        end: rt(140),
      });
    }

    const onlyIn = buildSourceEditIntent(ctx({ inPoint: rt(40) }));
    expect(onlyIn.ok).toBe(true);
    if (onlyIn.ok && 'InsertRange' in onlyIn.intent) {
      expect(onlyIn.intent.InsertRange.src_range).toEqual({
        start: rt(0),
        end: rt(140),
      });
    }
  });

  it('returns null role_hint when asset role is empty and falls back to selected clip length when asset duration is unknown', () => {
    const result = buildSourceEditIntent(
      ctx({
        assets: [asset({ role: '', duration: { num: 0, timebase: 30, rate_den: 1 } })],
        selectedClipIds: ['clp_conn_B'],
        clips: [clip()],
      })
    );
    expect(result.ok).toBe(true);
    if (!result.ok || !('InsertRange' in result.intent)) return;
    expect(result.intent.InsertRange.role_hint).toBeNull();
    expect(result.intent.InsertRange.src_range).toEqual({
      start: rt(0),
      end: rt(180),
    });
  });

  it('uses the explicit media-bin source range for ACT-16 replace', () => {
    const result = buildSourceEditIntent(
      ctx({
        actionId: 'ACT-16',
        selectedClipIds: ['clp_conn_B'],
        clips: [clip({ tl_range: { start: rt(420), end: rt(480) } })],
        sourceRangeFrames: { start: 30, end: 120 },
      })
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.sourceRangeFrames).toEqual({ start: 30, end: 90 });
  });

  it('rejects ACT-16 when the designated source range is shorter than the target clip', () => {
    const explicit = buildSourceEditIntent(
      ctx({
        actionId: 'ACT-16',
        selectedClipIds: ['clp_conn_B'],
        sourceRangeFrames: { start: 0, end: 60 },
      })
    );
    expect(explicit.ok).toBe(false);
    if (!explicit.ok) expect(explicit.reason).toBe('source_range_too_short');
    const session = buildSourceEditIntent(
      ctx({
        actionId: 'ACT-16',
        selectedClipIds: ['clp_conn_B'],
        inPoint: rt(0),
        outPoint: rt(60),
      })
    );
    // Session In/Out keeps start-point semantics: Out does not bound replace.
    expect(session.ok).toBe(true);
  });

  it('rejects an invalid explicit source range instead of falling back silently', () => {
    for (const range of [
      { start: 50, end: 50 },
      { start: -1, end: 60 },
      { start: 0, end: 141 },
    ]) {
      const result = buildSourceEditIntent(
        ctx({ actionId: 'ACT-16', selectedClipIds: ['clp_conn_B'], sourceRangeFrames: range })
      );
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBe('invalid_source_range');
    }
  });

  it('fails with a message when ACT-16 has no selected target clip', () => {
    const result = buildSourceEditIntent(
      ctx({ actionId: 'ACT-16', selectedClipIds: [] })
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('no_target_clip');
    expect(result.message).toContain('대상 클립');
  });
});
