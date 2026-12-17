import { describe, expect, it } from 'vitest';
import {
  MAX_SHORTS_SUBTITLE_LINES,
  SHORTS_HEIGHT,
  SHORTS_SAFE_AREA_PCT,
  SHORTS_WIDTH,
  defaultShortsHumanChecks,
  fill916TransformPreset,
  identityTransform,
  listEditableShortsAudioClips,
  resolveExportPresetPayload,
  summarizeShortsWorkspace,
  validateClipAudioMixDraft,
} from './u11Shorts';
import type { JsonProject } from './types';

describe('U11a vertical 9:16 Shorts helpers', () => {
  it('computes identity Fit and Fill 9:16 transform presets deterministically', () => {
    const id = identityTransform();
    expect(id.scale_x_micro).toBe(1_000_000);
    expect(id.scale_y_micro).toBe(1_000_000);
    expect(id.crop.left_micro + id.crop.right_micro).toBe(0);

    const fill = fill916TransformPreset(1920, 1080, SHORTS_WIDTH, SHORTS_HEIGHT, -40_000, 0);
    expect(fill.scale_x_micro).toBeGreaterThan(3_150_000);
    expect(fill.scale_x_micro).toBe(fill.scale_y_micro);
    expect(fill.x_micro).toBe(-40_000);
  });

  it('maps UI shorts_1080x1920 preset cleanly to valid EncodePreset server values', () => {
    expect(resolveExportPresetPayload('shorts_1080x1920')).toBe('medium');
    expect(resolveExportPresetPayload('medium')).toBe('medium');
    expect(resolveExportPresetPayload('veryfast')).toBe('veryfast');
  });

  it('validates multi-track gain and fade constraints and filters out guide tracks', () => {
    expect(
      validateClipAudioMixDraft({
        gainMilliDb: -6000,
        fadeInFrames: 15,
        fadeOutFrames: 15,
        clipLengthFrames: 450,
      }),
    ).toEqual({ ok: true });

    expect(
      validateClipAudioMixDraft({
        gainMilliDb: 30_000,
        fadeInFrames: 0,
        fadeOutFrames: 0,
        clipLengthFrames: 100,
      }).ok,
    ).toBe(false);

    expect(
      validateClipAudioMixDraft({
        gainMilliDb: 0,
        fadeInFrames: 8,
        fadeOutFrames: 8,
        clipLengthFrames: 12,
      }).ok,
    ).toBe(false);

    const mockProj = {
      timeline: {
        tracks: [
          { track_id: 'trk_a_dialogue', kind: 'audio_dialogue' },
          { track_id: 'trk_a_sfx', kind: 'audio_sfx' },
          { track_id: 'trk_a_bgm', kind: 'audio_bgm' },
          { track_id: 'trk_a_guide', kind: 'audio_vocal_guide' },
        ],
        clips: [
          { clip_id: 'clp_dialogue', track_id: 'trk_a_dialogue' },
          { clip_id: 'clp_sfx_hit', track_id: 'trk_a_sfx' },
          { clip_id: 'clp_bgm', track_id: 'trk_a_bgm' },
          { clip_id: 'clp_vocal_guide', track_id: 'trk_a_guide' },
        ],
      },
    } as unknown as JsonProject;

    const editable = listEditableShortsAudioClips(mockProj);
    expect(editable.map((e) => e.clip.clip_id)).toEqual([
      'clp_dialogue',
      'clp_sfx_hit',
      'clp_bgm',
    ]);
  });

  it('summarizes the vertical Shorts workspace for edit and export wiring', () => {
    const proj = {
      timeline: {
        sequence: {
          kind: 'shorts', width: 1080, height: 1920,
          target_duration: { num: 450, timebase: 30, rate_den: 1 },
        },
        tracks: [
          { track_id: 'v', kind: 'video' },
          { track_id: 'd', kind: 'audio_dialogue' },
          { track_id: 'b', kind: 'audio_bgm' },
          { track_id: 'g', kind: 'audio_vocal_guide' },
        ],
        clips: [
          { clip_id: 'c1', track_id: 'v' },
          { clip_id: 'c2', track_id: 'd' },
          { clip_id: 'c3', track_id: 'b' },
        ],
        subtitles: [{ subtitle_id: 's1' }, { subtitle_id: 's2' }],
      },
    } as unknown as JsonProject;
    const sum = summarizeShortsWorkspace(proj);
    expect(sum.isShorts).toBe(true);
    expect(sum.isVertical916).toBe(true);
    expect(sum.durationFrames).toBe(450);
    expect(sum.dialogueCount).toBe(1);
    expect(sum.bgmCount).toBe(1);
    expect(sum.subtitleCount).toBe(2);
    expect(sum.guideTrackCount).toBe(1);
    expect(sum.exportPreset).toBe('shorts_1080x1920');
    expect(sum.warnings).toEqual([]);
  });

  it('keeps S-01..S-05 human checks as PENDING_HUMAN_CHECK and preserves 9:16 safe bounds', () => {
    expect(SHORTS_SAFE_AREA_PCT).toEqual({ left: 6, right: 94, top: 12, bottom: 82 });
    expect(MAX_SHORTS_SUBTITLE_LINES).toBe(3);
    const checks = defaultShortsHumanChecks();
    expect(checks.map((c) => c.id)).toEqual(['S-01', 'S-02', 'S-03', 'S-04', 'S-05']);
    expect(checks.every((c) => c.status === 'PENDING_HUMAN_CHECK')).toBe(true);
  });
});
