import type { Language } from '../i18n';
import type {
  DiagnosticEnvelope,
  JsonClip,
  LocalRenderResponse,
  PendingHumanCheckItem,
  PreRenderDiagnosticDto,
  PreRenderStatusDto,
} from './types';

export const U08_HUMAN_CHECK_IDS = ['M-01', 'M-02', 'M-03', 'M-04', 'M-05'] as const;

export function canTriggerLocalExport(gate: PreRenderStatusDto): boolean {
  return gate.ok;
}

export function isSafeOutDirInput(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  const parts = trimmed.split(/[\\/]+/);
  return !parts.some((p) => p === '..');
}

export function validateU08HumanChecks(
  checks: PendingHumanCheckItem[],
): { ok: boolean; ids: string[]; allPending: boolean } {
  const ids = checks.map((c) => c.id);
  const hasAll = U08_HUMAN_CHECK_IDS.every((id) => ids.includes(id));
  const allPending =
    checks.length >= U08_HUMAN_CHECK_IDS.length &&
    checks.every((c) => c.status === 'PENDING_HUMAN_CHECK');
  return { ok: hasAll && allPending, ids, allPending };
}

export function formatLocalRenderSummary(resp: LocalRenderResponse): string {
  if (!resp.ok) {
    return resp.blocked
      ? `BLOCKED: ${resp.diagnostics.map((d) => d.code).join(', ') || resp.error || 'pre-render blocked'}`
      : `FAILED: ${resp.error ?? 'unknown error'}`;
  }
  const offset = resp.preview_vs_output?.max_offset_frames ?? '-';
  return `PASS(${resp.compare_mode}) frames=${resp.nb_frames ?? '-'} samples=${resp.wav_sample_count ?? '-'} pcm_diff=${resp.master_pcm_max_abs_diff ?? '-'} offset=${offset}f`;
}

// ---------------------------------------------------------------------------
// Astra sequence 04: blocked-reason -> problem location, export check summary
// ---------------------------------------------------------------------------

export interface DiagnosticTarget {
  /** Timeline frame to move the playhead to, or null when no location is known. */
  frame: number | null;
  /** Clip to select at that location, when one can be identified. */
  clipId: string | null;
  /** Human-readable location label for the jump button / hint. */
  label: string;
  /** True when clicking can actually move the playhead. */
  hasLocation: boolean;
}

function clipAtFrame(clips: JsonClip[], frame: number): JsonClip | null {
  return (
    clips.find((c) => frame >= c.tl_range.start.num && frame < c.tl_range.end.num) ?? null
  );
}

/**
 * Resolve a Pre-Render gate diagnostic to a timeline location.
 * Priority: explicit at_time -> boundary_time -> first displaced lock
 * boundary -> first clip using the named asset. When none is available the
 * target has no location and the UI shows guidance instead of a jump.
 */
export function resolveDiagnosticTarget(
  diag: DiagnosticEnvelope,
  clips: JsonClip[],
): DiagnosticTarget {
  const d = diag.detail;
  const frame =
    d.at_time?.num ?? d.boundary_time?.num ?? d.first_displaced_lock_boundary?.num ?? null;
  if (frame !== null) {
    const clip = clipAtFrame(clips, frame);
    return {
      frame,
      clipId: clip?.clip_id ?? null,
      label: clip ? `${frame}f · ${clip.clip_id}` : `${frame}f`,
      hasLocation: true,
    };
  }
  if (d.asset_id) {
    const clip = clips.find((c) => c.asset_id === d.asset_id) ?? null;
    if (clip) {
      return {
        frame: clip.tl_range.start.num,
        clipId: clip.clip_id,
        label: `${clip.tl_range.start.num}f · ${clip.clip_id} (asset ${d.asset_id})`,
        hasLocation: true,
      };
    }
    return {
      frame: null,
      clipId: null,
      label: `asset ${d.asset_id} (타임라인 클립 없음)`,
      hasLocation: false,
    };
  }
  return { frame: null, clipId: null, label: '위치 정보 없음', hasLocation: false };
}

/** Same resolution for the flat diagnostics returned by a blocked render. */
export function resolveRenderDiagnosticTarget(
  diag: PreRenderDiagnosticDto,
  clips: JsonClip[],
): DiagnosticTarget {
  const clip =
    (diag.clip_id ? clips.find((c) => c.clip_id === diag.clip_id) : undefined) ??
    (diag.asset_id ? clips.find((c) => c.asset_id === diag.asset_id) : undefined) ??
    null;
  if (clip) {
    return {
      frame: clip.tl_range.start.num,
      clipId: clip.clip_id,
      label: `${clip.tl_range.start.num}f · ${clip.clip_id}`,
      hasLocation: true,
    };
  }
  return {
    frame: null,
    clipId: diag.clip_id,
    label: diag.clip_id ?? diag.asset_id ?? '위치 정보 없음',
    hasLocation: false,
  };
}

export type ExportCheckStatus = 'pass' | 'fail' | 'human' | 'unknown';

export interface ExportCheckRow {
  key: 'cut_boundary' | 'subtitle' | 'guide_leak' | 'audio_pcm' | 'listening';
  label: string;
  status: ExportCheckStatus;
  detail: string;
}

interface VerifyReportShape {
  cut_boundary_max_frame_diff?: number;
  cut_boundaries?: unknown[];
  forbidden_tones_hz?: Array<{ freq_hz: number; clean: boolean }>;
  passed?: boolean;
}

/**
 * Automatic post-export check summary for the chorus/local output.
 * Cut boundaries and guide-tone leakage come from the render verify report;
 * subtitle burn-in and listening quality have no automatic check and are
 * reported as human-confirmation rows instead of a fake pass.
 */
export function summarizeExportChecks(
  resp: LocalRenderResponse,
  opts: { subtitleCount?: number; language?: Language } = {},
): ExportCheckRow[] {
  const rows: ExportCheckRow[] = [];
  const report = (resp.verify_report ?? null) as VerifyReportShape | null;
  const en = opts.language === 'en';

  const pv = resp.preview_vs_output;
  if (pv) {
    rows.push({
      key: 'cut_boundary',
      label: en ? 'Cut boundary (preview↔output)' : '컷 경계 (프리뷰↔출력)',
      status: pv.all_zero_frame_aligned ? 'pass' : 'fail',
      detail: en
        ? `${pv.checked_boundaries} boundaries · max offset ${pv.max_offset_frames}f`
        : `경계 ${pv.checked_boundaries}개 · 최대 오프셋 ${pv.max_offset_frames}f`,
    });
  } else if (report && typeof report.cut_boundary_max_frame_diff === 'number') {
    rows.push({
      key: 'cut_boundary',
      label: en ? 'Cut boundary (output verification)' : '컷 경계 (출력 검증)',
      status: report.cut_boundary_max_frame_diff === 0 ? 'pass' : 'fail',
      detail: en
        ? `${report.cut_boundaries?.length ?? 0} boundaries · max frame diff ${report.cut_boundary_max_frame_diff}f`
        : `경계 ${report.cut_boundaries?.length ?? 0}개 · 최대 프레임 차 ${report.cut_boundary_max_frame_diff}f`,
    });
  } else {
    rows.push({
      key: 'cut_boundary',
      label: en ? 'Cut boundary' : '컷 경계',
      status: 'unknown',
      detail: en
        ? 'Cut boundary compare not run (preview compare/dual verification off)'
        : '컷 경계 대조 미실행 (프리뷰 대조/이중 검증 꺼짐)',
    });
  }

  const subtitleCount = opts.subtitleCount ?? 0;
  rows.push({
    key: 'subtitle',
    label: en ? 'Subtitles' : '자막',
    status: subtitleCount === 0 ? 'pass' : 'human',
    detail:
      subtitleCount === 0
        ? (en ? 'No project subtitles' : '프로젝트 자막 없음')
        : en
          ? `${subtitleCount} project subtitles · output burn-in is not auto-verified (human check)`
          : `프로젝트 자막 ${subtitleCount}개 · 출력 번인 여부는 자동 검사 없음 (사람 확인)`,
  });

  const tones = report?.forbidden_tones_hz ?? [];
  if (tones.length > 0) {
    const dirty = tones.filter((t) => !t.clean);
    rows.push({
      key: 'guide_leak',
      label: en ? 'Guide leak (forbidden tones)' : '가이드 누출 (금지 톤)',
      status: dirty.length === 0 ? 'pass' : 'fail',
      detail:
        dirty.length === 0
          ? en
            ? `No forbidden tones detected (${tones.map((t) => `${t.freq_hz}Hz`).join(', ')})`
            : `금지 톤 ${tones.map((t) => `${t.freq_hz}Hz`).join(', ')} 검출 없음`
          : en
            ? `Forbidden tones detected: ${dirty.map((t) => `${t.freq_hz}Hz`).join(', ')}`
            : `금지 톤 검출: ${dirty.map((t) => `${t.freq_hz}Hz`).join(', ')}`,
    });
  } else {
    rows.push({
      key: 'guide_leak',
      label: en ? 'Guide leak' : '가이드 누출',
      status: resp.ok && !resp.blocked ? 'pass' : 'unknown',
      detail:
        resp.ok && !resp.blocked
          ? en
            ? 'Exported after Pre-Render Gate pass (guide track excluded) · forbidden-tone check runs only for Shorts output'
            : 'Pre-Render Gate 통과 후 출력 (가이드 트랙 제외) · 금지 톤 검사는 쇼츠 출력에서만 실행'
          : en
            ? 'Leak check not run because export was blocked/failed'
            : '출력 차단/실패로 누출 검사 미실행',
    });
  }

  rows.push({
    key: 'audio_pcm',
    label: en ? 'Audio PCM (master compare)' : '오디오 PCM (마스터 대조)',
    status:
      resp.master_pcm_max_abs_diff === null
        ? 'unknown'
        : resp.master_pcm_max_abs_diff === 0
          ? 'pass'
          : 'fail',
    detail:
      resp.master_pcm_max_abs_diff === null
        ? (en ? 'Master PCM compare not run' : '마스터 PCM 대조 미실행')
        : en
          ? `Max absolute diff ${resp.master_pcm_max_abs_diff} · samples ${resp.wav_sample_count ?? '-'}`
          : `최대 절대 차 ${resp.master_pcm_max_abs_diff} · 샘플 ${resp.wav_sample_count ?? '-'}`,
  });

  rows.push({
    key: 'listening',
    label: en ? 'Listening' : '청감',
    status: 'human',
    detail: en
      ? 'Cannot be automated · a human listens to the output (M-01~M-05 pending)'
      : '자동 검사로 대체 불가 · 사람이 출력물을 듣고 확인 (M-01~M-05 대기)',
  });

  return rows;
}
