import { describe, expect, it } from 'vitest';
import {
  canTriggerLocalExport,
  classifyLocalRenderOutcome,
  formatLocalRenderSummary,
  isServerConfirmedCancel,
  isSafeOutDirInput,
  resolveDiagnosticTarget,
  resolveRenderDiagnosticTarget,
  summarizeExportChecks,
  U08_HUMAN_CHECK_IDS,
  validateU08HumanChecks,
} from './u08Export';
import type {
  DiagnosticEnvelope,
  JsonClip,
  LocalRenderResponse,
  PendingHumanCheckItem,
  PreRenderStatusDto,
} from './types';

describe('U08 local export & M-01..M-05 guards', () => {
  it('blocks export action when pre_render_gate is blocked', () => {
    const blocked: PreRenderStatusDto = {
      ok: false,
      diagnostics: [],
      note: 'PRE-RENDER BLOCKED',
    };
    const passed: PreRenderStatusDto = {
      ok: true,
      diagnostics: [],
      note: 'PRE-RENDER GATE PASS',
    };
    expect(canTriggerLocalExport(blocked)).toBe(false);
    expect(canTriggerLocalExport(passed)).toBe(true);
  });

  it('rejects parent-dir traversal in out_dir input', () => {
    expect(isSafeOutDirInput('')).toBe(true);
    expect(isSafeOutDirInput('/Volumes/montacut-vol/work/u08_out/renders')).toBe(true);
    expect(isSafeOutDirInput('../escape')).toBe(false);
    expect(isSafeOutDirInput('/Volumes/x/../y')).toBe(false);
  });

  it('enforces M-01..M-05 stay PENDING_HUMAN_CHECK', () => {
    const valid: PendingHumanCheckItem[] = U08_HUMAN_CHECK_IDS.map((id) => ({
      id,
      title: `check ${id}`,
      status: 'PENDING_HUMAN_CHECK',
    }));
    expect(validateU08HumanChecks(valid)).toEqual({
      ok: true,
      ids: [...U08_HUMAN_CHECK_IDS],
      allPending: true,
    });

    const spoofed = valid.map((item, idx) =>
      idx === 0 ? { ...item, status: 'PASS' as const } : item,
    );
    expect(validateU08HumanChecks(spoofed).ok).toBe(false);
    expect(validateU08HumanChecks(spoofed).allPending).toBe(false);
  });

  it('formats verified local render response metrics', () => {
    const resp: LocalRenderResponse = {
      ok: true,
      blocked: false,
      compare_mode: 'sw-bitexact',
      preset: 'medium',
      out_dir: '/tmp/out',
      run_a_mp4: '/tmp/out/sw_a.mp4',
      run_a_wav: '/tmp/out/sw_a.wav',
      run_b_mp4: '/tmp/out/sw_b.mp4',
      run_b_wav: '/tmp/out/sw_b.wav',
      recipe_path: '/tmp/out/sw.recipe.json',
      recipe_hash: 'r'.repeat(64),
      mp4_sha256: 'm'.repeat(64),
      wav_sha256: 'w'.repeat(64),
      mp4_bytes_equal: true,
      wav_bytes_equal: true,
      decoded_video_framemd5_equal: true,
      decoded_audio_pcm_equal: true,
      master_pcm_max_abs_diff: 0,
      nb_frames: 720,
      wav_sample_count: 1440000,
      replay_matches_run_a: true,
      preview_vs_output: {
        checked_boundaries: 7,
        max_offset_frames: 0,
        all_zero_frame_aligned: true,
        boundaries: [],
      },
      verify_report: null,
      diagnostics: [],
      elapsed_ms: 1200,
      error: null,
    };
    expect(formatLocalRenderSummary(resp)).toBe(
      'PASS(sw-bitexact) frames=720 samples=1440000 pcm_diff=0 offset=0f',
    );
  });
});

describe('Astra 04 diagnostic jump target + export check summary', () => {
  const t = (num: number) => ({ num, timebase: 30, rate_den: 1 });
  const clip = (clip_id: string, asset_id: string, a: number, b: number): JsonClip =>
    ({
      clip_id,
      asset_id,
      track_id: 'trk_v1',
      tl_range: { start: t(a), end: t(b) },
    }) as JsonClip;
  const clips = [clip('clp_a', 'ast_a', 0, 180), clip('clp_b', 'ast_b', 180, 360)];
  const diag = (detail: Partial<DiagnosticEnvelope['detail']>): DiagnosticEnvelope => ({
    diagnostic: { primary_code: 'X', secondary_codes: [], signed_drift_frames: null },
    detail: {
      at_time: null,
      boundary_time: null,
      violated_lock_ids: [],
      affected_ranges: [],
      asset_id: null,
      anchor_id: null,
      sync_policy: null,
      shortage_frames: null,
      shift_frames: null,
      first_displaced_lock_boundary: null,
      suggested_resolutions: [],
      ...detail,
    },
  });

  it('resolves at_time to frame + containing clip', () => {
    expect(resolveDiagnosticTarget(diag({ at_time: t(200) }), clips)).toEqual({
      frame: 200,
      clipId: 'clp_b',
      label: '200f · clp_b',
      hasLocation: true,
    });
  });

  it('falls back boundary_time, then asset clip start', () => {
    expect(resolveDiagnosticTarget(diag({ boundary_time: t(180) }), clips).clipId).toBe('clp_b');
    const byAsset = resolveDiagnosticTarget(diag({ asset_id: 'ast_b' }), clips);
    expect(byAsset).toMatchObject({ frame: 180, clipId: 'clp_b', hasLocation: true });
  });

  it('reports no location when nothing identifies a place', () => {
    expect(resolveDiagnosticTarget(diag({}), clips).hasLocation).toBe(false);
    expect(resolveDiagnosticTarget(diag({ asset_id: 'ast_missing' }), clips)).toMatchObject({
      frame: null,
      hasLocation: false,
    });
  });

  it('resolves flat render diagnostics by clip_id', () => {
    const target = resolveRenderDiagnosticTarget(
      { code: 'GUIDE', message: 'm', severity: 'error', clip_id: 'clp_a', asset_id: null },
      clips,
    );
    expect(target).toMatchObject({ frame: 0, clipId: 'clp_a', hasLocation: true });
  });

  const baseResp = (): LocalRenderResponse =>
    ({
      ok: true,
      blocked: false,
      compare_mode: 'sw-bitexact',
      preset: 'medium',
      out_dir: '/tmp/out',
      run_a_mp4: '/tmp/out/a.mp4',
      run_a_wav: '/tmp/out/a.wav',
      run_b_mp4: null,
      run_b_wav: null,
      recipe_path: '/tmp/out/r.json',
      recipe_hash: 'r'.repeat(64),
      mp4_sha256: 'm'.repeat(64),
      wav_sha256: 'w'.repeat(64),
      mp4_bytes_equal: true,
      wav_bytes_equal: true,
      decoded_video_framemd5_equal: true,
      decoded_audio_pcm_equal: true,
      master_pcm_max_abs_diff: 0,
      nb_frames: 360,
      wav_sample_count: 576000,
      replay_matches_run_a: true,
      preview_vs_output: {
        checked_boundaries: 3,
        max_offset_frames: 0,
        all_zero_frame_aligned: true,
        boundaries: [],
      },
      verify_report: {
        cut_boundary_max_frame_diff: 0,
        cut_boundaries: [{}, {}, {}],
        forbidden_tones_hz: [{ freq_hz: 1320, clean: true }],
        passed: true,
      },
      diagnostics: [],
      elapsed_ms: 10,
      error: null,
    }) as LocalRenderResponse;

  it('summarizes cut/subtitle/guide/pcm and keeps listening human', () => {
    const rows = summarizeExportChecks(baseResp(), { subtitleCount: 2 });
    const byKey = Object.fromEntries(rows.map((r) => [r.key, r]));
    expect(byKey.cut_boundary.status).toBe('pass');
    expect(byKey.subtitle.status).toBe('human');
    expect(byKey.subtitle.detail).toContain('자막 2개');
    expect(byKey.guide_leak.status).toBe('pass');
    expect(byKey.audio_pcm.status).toBe('pass');
    expect(byKey.listening.status).toBe('human');
  });

  it('fails guide leak on dirty tone and cut on offset', () => {
    const resp = baseResp();
    resp.preview_vs_output = {
      checked_boundaries: 1,
      max_offset_frames: 2,
      all_zero_frame_aligned: false,
      boundaries: [],
    };
    resp.verify_report = {
      forbidden_tones_hz: [{ freq_hz: 1760, clean: false }],
    };
    const byKey = Object.fromEntries(
      summarizeExportChecks(resp, { subtitleCount: 0 }).map((r) => [r.key, r]),
    );
    expect(byKey.cut_boundary.status).toBe('fail');
    expect(byKey.guide_leak.status).toBe('fail');
    expect(byKey.subtitle.status).toBe('pass');
  });
});


describe('G87 render cancel classification', () => {
  it('only classifies server-confirmed cancellation as cancelled', () => {
    expect(isServerConfirmedCancel({ error: 'render cancelled' })).toBe(true);
    expect(isServerConfirmedCancel({ error: 'render canceled' })).toBe(true);
    expect(isServerConfirmedCancel({ error: 'render run A: media I/O error: render cancelled' })).toBe(true);
    expect(isServerConfirmedCancel({ error: 'disk full: no space left on device' })).toBe(false);
    expect(isServerConfirmedCancel({ error: 'disk full writing /out/cancelled.mov' })).toBe(false);
    expect(isServerConfirmedCancel({ error: 'render cancelled.mov not found' })).toBe(false);
    expect(classifyLocalRenderOutcome({ ok: false, error: 'render cancelled' })).toBe('cancelled');
    expect(classifyLocalRenderOutcome({ ok: false, error: 'disk full writing /out/cancelled.mov' })).toBe('failure');
    expect(classifyLocalRenderOutcome({ ok: true, error: null })).toBe('success');
  });
});
