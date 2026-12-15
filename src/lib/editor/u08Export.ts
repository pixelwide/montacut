import type {
  LocalRenderResponse,
  PendingHumanCheckItem,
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
