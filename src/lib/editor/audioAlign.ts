import type { CommandOutcome, DiagnosticEnvelope } from './types';

// 사운드 위치 정렬 UI 계획 모듈 (순수·결정적).
// scripts/audio-match 와 같은 규칙: 반복 구간 모호성 가드, 프레임 경계 스냅,
// 잠긴 클립 제외, 겹침마다 새 트랙, 메인 트랙 선택, 되돌리기 스냅샷.
export interface AlignClipInput {
  clipId: string;
  envelope: number[];
  locked?: boolean;
  currentStartFrame?: number;
}
export interface AlignAssignment {
  clipId: string;
  startSec: number;
  endSec: number;
  startFrame: number;
  endFrame: number;
  score: number;
  trackIndex: number;
  isMainTrack: boolean;
}
export interface AlignPlan {
  recipe: { kind: 'audio-match-batch'; version: 2; method: 'envelope-ncc'; hopSec: number; fps: number; fingerprint: string };
  assignments: AlignAssignment[];
  unplaced: Array<{ clipId: string; reason: string; candidates: Array<{ startSec: number; score: number }> }>;
  trackCount: number;
  mainTrackIndex: number;
  undo: Array<{ clipId: string; fromFrame: number | null; toFrame: number }>;
}

function fingerprint(clips: AlignClipInput[], track: number[]): string {
  let h = 2166136261;
  const mix = (v: number) => { h ^= Math.round(v * 1e6) & 0xff; h = Math.imul(h, 16777619); };
  for (const v of track) mix(v);
  for (const c of [...clips].sort((a, b) => a.clipId.localeCompare(b.clipId))) {
    for (const ch of c.clipId) mix(ch.charCodeAt(0) / 1000);
    for (const v of c.envelope) mix(v);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function matchOne(clip: number[], track: number[], hopSec: number) {
  const n = clip.length;
  if (!n || n > track.length) return null;
  const mean = clip.reduce((a, b) => a + b, 0) / n;
  const std = Math.sqrt(clip.reduce((a, b) => a + (b - mean) ** 2, 0) / n);
  if (std < 1e-9) return null;
  const scores: number[] = [];
  for (let o = 0; o + n <= track.length; o++) {
    const seg = track.slice(o, o + n);
    const m = seg.reduce((a, b) => a + b, 0) / n;
    const s = Math.sqrt(seg.reduce((a, b) => a + (b - m) ** 2, 0) / n);
    if (s < 1e-9) { scores.push(-1); continue; }
    let cov = 0;
    for (let j = 0; j < n; j++) cov += (clip[j] - mean) * (seg[j] - m);
    scores.push(cov / (n * std * s));
  }
  const minDist = Math.max(1, Math.floor(n / 2));
  const order = scores.map((_, i) => i).sort((a, b) => scores[b] - scores[a] || a - b);
  const picked: Array<{ startSec: number; score: number }> = [];
  for (const idx of order) {
    if (picked.length >= 5) break;
    if (picked.some((p) => Math.abs(p.startSec / hopSec - idx) < minDist)) continue;
    picked.push({ startSec: +(idx * hopSec).toFixed(4), score: +scores[idx].toFixed(6) });
  }
  return picked;
}

export function planSoundAlign(
  clips: AlignClipInput[],
  trackEnvelope: number[],
  options: { hopSec?: number; fps?: number; mainTrackIndex?: number } = {},
): AlignPlan {
  const hopSec = options.hopSec ?? 0.01;
  const fps = options.fps ?? 30;
  const mainTrackIndex = options.mainTrackIndex ?? 0;
  const placed: Array<Omit<AlignAssignment, 'trackIndex' | 'isMainTrack'>> = [];
  const unplaced: AlignPlan['unplaced'] = [];
  for (const clip of clips) {
    if (clip.locked) { unplaced.push({ clipId: clip.clipId, reason: '잠긴 클립이라 건드리지 않음', candidates: [] }); continue; }
    const candidates = matchOne(clip.envelope, trackEnvelope, hopSec);
    if (!candidates?.length) { unplaced.push({ clipId: clip.clipId, reason: '오디오가 비었거나 원곡보다 김', candidates: [] }); continue; }
    const clipSec = clip.envelope.length * hopSec;
    const threshold = clipSec < 2 ? 0.9 : clipSec < 5 ? 0.8 : 0.7;
    const [best, second] = candidates;
    // 반복 후렴 오배치 방지: 2순위와 근접하면 자동 확정 금지
    if (best.score < threshold) {
      unplaced.push({ clipId: clip.clipId, reason: `신뢰도 낮음 (${best.score.toFixed(3)} < ${threshold})`, candidates });
      continue;
    }
    if (second && best.score - second.score < 0.05) {
      unplaced.push({ clipId: clip.clipId, reason: '반복 구간이라 자동 배치하지 않았습니다. 후보 시간을 참고해 타임라인에서 직접 이동하세요', candidates });
      continue;
    }
    const startFrame = Math.round(best.startSec * fps);
    const durFrames = Math.max(1, Math.round(clipSec * fps));
    placed.push({
      clipId: clip.clipId,
      startSec: +(startFrame / fps).toFixed(4),
      endSec: +((startFrame + durFrames) / fps).toFixed(4),
      startFrame, endFrame: startFrame + durFrames, score: best.score,
    });
  }
  placed.sort((a, b) => a.startFrame - b.startFrame || a.clipId.localeCompare(b.clipId));
  const trackEnds: number[] = [];
  const assignments = placed.map((p) => {
    let trackIndex = trackEnds.findIndex((end) => end <= p.startFrame);
    if (trackIndex === -1) { trackEnds.push(p.endFrame); trackIndex = trackEnds.length - 1; }
    else trackEnds[trackIndex] = p.endFrame;
    return { ...p, trackIndex, isMainTrack: trackIndex === mainTrackIndex };
  });
  const byId = new Map(clips.map((c) => [c.clipId, c]));
  return {
    recipe: { kind: 'audio-match-batch', version: 2, method: 'envelope-ncc', hopSec, fps, fingerprint: fingerprint(clips, trackEnvelope) },
    assignments, unplaced,
    trackCount: trackEnds.length, mainTrackIndex,
    undo: assignments.map((a) => ({ clipId: a.clipId, fromFrame: byId.get(a.clipId)?.currentStartFrame ?? null, toFrame: a.startFrame })),
  };
}

export interface AlignMoveOutcome {
  clipId: string;
  status: 'applied' | 'rejected' | 'pending' | 'unknown';
  reason: string;
}

export interface AlignUndoRecord {
  clipId: string;
  fromFrame: number | null;
  fromTrackId: string | null;
}

// 사운드 정렬 적용 시 이동별 결과를 구분해 성공 건수·되돌리기 대상에서 실패를 제외한다.
export function classifyAlignMoveOutcome(
  clipId: string,
  outcome: CommandOutcome,
  labels?: ConflictMessageLabels
): AlignMoveOutcome {
  if (outcome.Committed) return { clipId, status: 'applied', reason: '' };
  if (outcome.Rejected) {
    const diag = outcome.Rejected.diagnostics[0];
    const reason = diag
      ? friendlyConflictMessage(diag.diagnostic.primary_code, diag.detail, labels)
      : '적용할 수 없습니다 (사유 없음)';
    return { clipId, status: 'rejected', reason };
  }
  if (outcome.ReviewPending) {
    return { clipId, status: 'pending', reason: `검토 대기: ${outcome.ReviewPending.reason}` };
  }
  return { clipId, status: 'unknown', reason: '적용 결과를 확인하지 못했습니다' };
}

export function classifyAlignMoveException(clipId: string, error: unknown): AlignMoveOutcome {
  const message = error instanceof Error ? error.message : String(error ?? '알 수 없는 오류');
  return { clipId, status: 'unknown', reason: `요청 오류: ${message}` };
}

export function appliedAlignClipIds(outcomes: AlignMoveOutcome[]): string[] {
  return outcomes.filter((o) => o.status === 'applied').map((o) => o.clipId);
}

export function filterAlignUndoForApplied(plan: AlignPlan, outcomes: AlignMoveOutcome[]): AlignPlan['undo'] {
  const applied = new Set(appliedAlignClipIds(outcomes));
  return plan.undo.filter((u) => applied.has(u.clipId));
}

// 계획 시점 값이 아니라 실제 적용 직전에 기록한 시작 프레임/트랙을 복원 기준으로 고정한다.
export function buildAppliedAlignUndo(
  plan: AlignPlan,
  outcomes: AlignMoveOutcome[],
  records: AlignUndoRecord[],
): AlignPlan['undo'] {
  const applied = new Set(appliedAlignClipIds(outcomes));
  const byId = new Map(records.map((r) => [r.clipId, r]));
  return plan.undo
    .filter((u) => applied.has(u.clipId))
    .map((u) => {
      const record = byId.get(u.clipId);
      return record ? { ...u, fromFrame: record.fromFrame } : u;
    });
}

export function formatAlignApplySummary(params: {
  appliedCount: number;
  trackCount: number;
  appliedTrackCount?: number;
  unplacedCount: number;
  outcomes: AlignMoveOutcome[];
  clipLabel?: (clipId: string) => string;
}): string {
  const trackText = params.appliedTrackCount === undefined
    ? `트랙 ${params.trackCount}개`
    : `트랙 ${params.appliedTrackCount}개(계획 ${params.trackCount}개)`;
  const parts = [
    `사운드 위치 정렬 적용: ${params.appliedCount}개 배치, ${trackText}, 미배치 ${params.unplacedCount}개`,
  ];
  const groups: Array<{ label: string; status: AlignMoveOutcome['status'] }> = [
    { label: '거절', status: 'rejected' },
    { label: '검토 대기', status: 'pending' },
    { label: '결과 미확인', status: 'unknown' },
  ];
  for (const group of groups) {
    const items = params.outcomes.filter((o) => o.status === group.status);
    if (items.length > 0) {
      parts.push(`${group.label} ${items.length}개: ${items.map((o) => `${params.clipLabel?.(o.clipId) ?? o.clipId} — ${o.reason}`).join(', ')}`);
    }
  }
  return parts.join(' · ');
}

export function formatAlignUndoSummary(params: {
  undoneCount: number;
  remainingCount: number;
  outcomes: AlignMoveOutcome[];
  clipLabel?: (clipId: string) => string;
}): string {
  const failed = params.outcomes.filter((o) => o.status !== 'applied');
  const parts = [
    `사운드 위치 정렬 되돌리기 일부 실패: ${params.undoneCount}개 복원, 남은 ${params.remainingCount}개`,
  ];
  const groups: Array<{ label: string; status: AlignMoveOutcome['status'] }> = [
    { label: '거절', status: 'rejected' },
    { label: '검토 대기', status: 'pending' },
    { label: '결과 미확인', status: 'unknown' },
  ];
  for (const group of groups) {
    const items = failed.filter((o) => o.status === group.status);
    if (items.length > 0) {
      parts.push(`${group.label} ${items.length}개: ${items.map((o) => `${params.clipLabel?.(o.clipId) ?? o.clipId} — ${o.reason}`).join(', ')}`);
    }
  }
  if (failed.length > 0) parts.push(`재시도 대상: ${failed.map((o) => params.clipLabel?.(o.clipId) ?? o.clipId).join(', ')}`);
  return parts.join(' · ');
}

export function verifyAlignRecipe(plan: AlignPlan, clips: AlignClipInput[], trackEnvelope: number[]): boolean {
  const again = planSoundAlign(clips, trackEnvelope, { hopSec: plan.recipe.hopSec, fps: plan.recipe.fps, mainTrackIndex: plan.mainTrackIndex });
  return JSON.stringify(again.assignments) === JSON.stringify(plan.assignments)
    && again.recipe.fingerprint === plan.recipe.fingerprint;
}

// Astra 개선: 미디어 상태 불일치 — offline 진단이 있으면 online 표시를 신뢰하지 않는다.
export function reconcileAssetStatus(status: string, diagnosticCodes: string[]): { status: string; label: string; inconsistent: boolean } {
  if (diagnosticCodes.includes('CONFLICT_ASSET_OFFLINE') && status === 'online') {
    return { status: 'offline', label: '오프라인 (진단과 표시 불일치 — 재연결 필요)', inconsistent: true };
  }
  const labels: Record<string, string> = { online: '온라인', offline: '오프라인', verifying: '확인 중', hash_mismatch: '파일이 바뀜' };
  return { status, label: labels[status] ?? status, inconsistent: false };
}

// Astra 개선: 오류 코드 가독성 — 코드만 보여주지 않고 무엇이 왜 막혔는지 구체적으로 붙인다.
export interface ConflictMessageLabels {
  assetLabel?: (assetId: string) => string;
  lockLabel?: (lockId: string, index: number) => string;
}

export function friendlyConflictMessage(
  code: string,
  detail?: DiagnosticEnvelope['detail'],
  labels?: ConflictMessageLabels
): string {
  const map: Record<string, string> = {
    CONFLICT_ASSET_OFFLINE: '원본 파일을 찾을 수 없습니다. 미디어 풀에서 재연결한 뒤 다시 시도하세요.',
    CONFLICT_LOCK_VIOLATION: '잠긴 구간과 겹쳐 적용할 수 없습니다. 잠금을 풀거나 다른 위치를 고르세요.',
    CONFLICT_STALE_REVISION: '편집이 먼저 바뀌어 후보가 오래됐습니다. 다시 비교한 뒤 적용하세요.',
    CONFLICT_FLASH_FRAME: '아주 짧은 조각이 생깁니다. 확인 후 적용하거나 경계를 조정하세요.',
    CONFLICT_DEPENDENT_BUNDLE: '함께 움직여야 하는 클립이 빠졌습니다. 묶음을 모두 선택하세요.',
    CONFLICT_BOUNDARY_INTRUSION: '다른 클립 경계를 침범합니다. 위치를 조금 옮겨보세요.',
    CONFLICT_GAP_OR_DURATION: '클립 길이가 시퀀스 범위를 넘거나 빈 구간이 생깁니다. 길이를 줄이거나 재생 위치를 옮기세요.',
    CONFLICT_SOURCE_SHORTAGE: '원본 소재가 필요한 길이보다 짧습니다. 소스 범위를 줄이거나 다른 소재를 고르세요.',
    CONFLICT_SYNC_DRIFT: '기준 위치와 어긋났습니다. 스냅을 켜고 경계에 맞춰 주세요.',
    CONFLICT_RIPPLE_BLOCKED: '뒤따르는 클립이 잠겨 있어 밀 수 없습니다. 잠금을 해제하세요.',
    CONFLICT_UNAPPROVED_SPEED: '허용되지 않은 배속입니다. 허용 배속 중에서 고르세요.',
    CONFLICT_UNUSABLE_OR_ISOLATED: '격리되었거나 사용할 수 없는 소재입니다. 미디어 풀에서 승격하거나 다시 연결하세요.',
    CONFLICT_GUIDE_AUDIO_LEAK: '가이드/허용되지 않은 오디오 역할이 출력 게이트에서 확인됩니다. 가이드 트랙은 출력에서 자동 제외됩니다.',
  };
  const base = map[code] ?? `적용할 수 없습니다 (${code}). 위치와 잠금을 확인하세요.`;
  if (!detail) return base;
  const extras: string[] = [];
  if (detail.asset_id) extras.push(`소재 ${labels?.assetLabel?.(detail.asset_id) ?? detail.asset_id}`);
  if (detail.shortage_frames !== null && detail.shortage_frames > 0) {
    extras.push(`${detail.shortage_frames}프레임 부족`);
  }
  if (detail.at_time) extras.push(`위치 ${detail.at_time.num}f`);
  if (detail.violated_lock_ids.length > 0) {
    extras.push(
      `걸린 잠금 ${detail.violated_lock_ids
        .map((id, idx) => labels?.lockLabel?.(id, idx) ?? id)
        .join(', ')}`
    );
  }
  if (detail.suggested_resolutions.length > 0) {
    extras.push(`해결 ${detail.suggested_resolutions.join(' | ')}`);
  }
  return extras.length > 0 ? `${base} (${extras.join(' · ')})` : base;
}

// Astra 개선: 후보 적용 버튼 상태 — 왜 비활성인지 문구로 반환.
export function candidateApplyState(input: { busy: boolean; stale: boolean; selectedCount: number }): { disabled: boolean; label: string } {
  if (input.busy) return { disabled: true, label: '적용 중…' };
  if (input.stale) return { disabled: true, label: '오래된 후보 — 다시 비교하세요' };
  if (input.selectedCount === 0) return { disabled: true, label: '적용할 후보를 먼저 선택하세요' };
  return { disabled: false, label: `선택한 후보 ${input.selectedCount}개 적용` };
}
