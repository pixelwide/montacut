import type {
  BaselineComparisonReportDto,
  BranchQualityMetricsDto,
  DiagnosticEnvelope,
  JsonLockEntry,
  JsonProject,
  JsonTimeRange,
  ManualAlternativeDto,
  PendingHumanCheckItem,
  PreviewBranchSlot,
  ReviewAutoLockDto,
  ReviewBranchDto,
  ReviewBundleDto,
  ReviewDecision,
  ReviewDiffResponse,
  ReviewStateDto,
  RulesetDiagnosticDto,
  SolverSummaryDto,
} from './types';

export function isDisabledPreviewSlot(slot: PreviewBranchSlot | undefined | null): boolean {
  if (!slot) return false;
  return (slot.branch_id === null && slot.slot > 1) || slot.status === 'disabled_single_solution';
}

export function isStaleBranch(branch: ReviewBranchDto | null | undefined, currentRev: number): boolean {
  if (!branch) return false;
  return branch.stale || branch.status === 'stale' || branch.parent_rev !== currentRev;
}

export function toggleBundleSelection(
  currentIds: string[],
  bundle: ReviewBundleDto
): string[] {
  if (bundle.decision === 'reject') {
    return currentIds.filter((id) => id !== bundle.bundle_id);
  }
  if (currentIds.includes(bundle.bundle_id)) {
    return currentIds.filter((id) => id !== bundle.bundle_id);
  }
  return [...currentIds, bundle.bundle_id];
}

export function findCompanionBundleIds(
  branch: ReviewBranchDto,
  bundle: ReviewBundleDto
): string[] {
  const deps = [...bundle.cross_boundary_dependencies, ...bundle.dependencies];
  if (deps.length === 0) return [];
  const companions: string[] = [];
  for (const dep of deps) {
    const depFrame = dep.at_time.num;
    for (const candidate of branch.bundles) {
      if (candidate.bundle_id === bundle.bundle_id || candidate.decision === 'reject') continue;
      const start = candidate.tl_range.start.num;
      const end = candidate.tl_range.end.num;
      const touches = depFrame >= start && depFrame <= end;
      if (touches && !companions.includes(candidate.bundle_id)) {
        companions.push(candidate.bundle_id);
      }
    }
  }
  return companions;
}

export function selectBundleGroupWithCompanion(
  currentIds: string[],
  branch: ReviewBranchDto,
  bundleId: string
): string[] {
  const bundle = branch.bundles.find((b) => b.bundle_id === bundleId);
  if (!bundle || bundle.decision === 'reject') return currentIds;
  const partners = findCompanionBundleIds(branch, bundle);
  const next = new Set(currentIds);
  next.add(bundle.bundle_id);
  for (const pid of partners) {
    next.add(pid);
  }
  return Array.from(next);
}

export function missingDependencyPartners(
  branch: ReviewBranchDto,
  bundle: ReviewBundleDto,
  selectedIds: string[]
): string[] {
  if (!selectedIds.includes(bundle.bundle_id)) return [];
  return findCompanionBundleIds(branch, bundle).filter((id) => !selectedIds.includes(id));
}

export function collectSelectedFlashRanges(
  branch: ReviewBranchDto | null | undefined,
  selectedIds: string[]
): JsonTimeRange[] {
  if (!branch) return [];
  const out: JsonTimeRange[] = [];
  for (const b of branch.bundles) {
    if (!selectedIds.includes(b.bundle_id)) continue;
    for (const r of b.new_short_fragments_le_3f) {
      out.push(r);
    }
  }
  return out;
}

export function findOverlappingLocks(
  locks: JsonLockEntry[],
  range: JsonTimeRange
): JsonLockEntry[] {
  return locks.filter((l) => l.scope.tl_range.start.num < range.end.num && range.start.num < l.scope.tl_range.end.num);
}

export function buildPreviewSelQueryParam(selectedIds: string[] | undefined): string {
  if (!selectedIds || selectedIds.length === 0) return '';
  return selectedIds.join(',');
}

export function describeConflictAction(diagnostics: DiagnosticEnvelope[]): {
  primaryCode: string;
  isStale: boolean;
  isFlash: boolean;
  isDependent: boolean;
  isLock: boolean;
  summary: string;
} {
  const primaryCode = diagnostics[0]?.diagnostic.primary_code ?? 'UNKNOWN_CONFLICT';
  const isStale = primaryCode === 'CONFLICT_STALE_REVISION';
  const isFlash = primaryCode === 'CONFLICT_FLASH_FRAME';
  const isDependent = primaryCode === 'CONFLICT_DEPENDENT_BUNDLE';
  const isLock = primaryCode === 'CONFLICT_LOCK_VIOLATION';
  let summary = primaryCode;
  if (isStale) summary = '타임라인 개정 변경으로 후보가 오래되었습니다 (재비교 필요)';
  else if (isFlash) summary = '<=3f 짧은 플래시 조각이 감지되어 명시 확인이 필요합니다';
  else if (isDependent) summary = '인접 경계 의존 번들이 함께 선택되어야 적용 가능합니다';
  else if (isLock) summary = 'HARD_LOCK 또는 보호 잠금 범위와 충돌하여 거부되었습니다';
  return { primaryCode, isStale, isFlash, isDependent, isLock, summary };
}

export function defaultU10HumanChecks(): PendingHumanCheckItem[] {
  return [
    {
      id: 'C-01',
      title: '후보 비교(Orig / Option A / Option B) 전환 시 재생·오디오 드리프트 및 프리뷰 정확성 체감',
      status: 'PENDING_HUMAN_CHECK',
    },
    {
      id: 'C-02',
      title: '부분 적용(번들 선택)·Undo/Redo·재열기 후 타임라인/Diff 일치 체감',
      status: 'PENDING_HUMAN_CHECK',
    },
    {
      id: 'R-01',
      title: 'AI_GUARD 자동 잠금 보호 및 수동 해제/재편집 UX 납득성',
      status: 'PENDING_HUMAN_CHECK',
    },
    {
      id: 'R-02',
      title: 'ReviewPending(<=3f 플래시 확인) 및 ConflictModal 닫힘 후 포커스/선택/B-trim/Undo 복구감',
      status: 'PENDING_HUMAN_CHECK',
    },
    {
      id: 'R-03',
      title: '실제 하트투파트 후렴 2차 수정 E2E 적용·보컬/비트 싱크 체감',
      status: 'PENDING_HUMAN_CHECK',
    },
  ];
}

export function sanitizeHumanChecksPending(
  items: PendingHumanCheckItem[]
): PendingHumanCheckItem[] {
  const source = items.length > 0 ? items : defaultU10HumanChecks();
  return source.map((item) => ({
    id: item.id,
    title: item.title,
    status: 'PENDING_HUMAN_CHECK',
  }));
}

export interface NoSolutionCandidateSummary {
  candidateId: string;
  hypothesisId: string;
  startFrame: number;
  endFrame: number;
  conflictCode: string;
  shortageFrames: number | null;
  violatedLockIds: string[];
  reason: string;
}

export interface NoSolutionSummaryView {
  outcome: SolverSummaryDto['outcome'];
  projectMutated: boolean;
  primaryCodes: string[];
  violatedLockIds: string[];
  relaxationSuggestions: string[];
  excludedCandidates: NoSolutionCandidateSummary[];
  manualAlternatives: ManualAlternativeDto[];
  rulesetDiagnostics: RulesetDiagnosticDto[];
  excludedSourcesCount: number;
}

export function summarizeNoSolution(
  summary: SolverSummaryDto | null | undefined
): NoSolutionSummaryView | null {
  if (!summary) return null;
  const isNoSolution =
    summary.outcome === 'no_solution' ||
    summary.outcome === 'ruleset_lint_failed' ||
    Boolean(summary.no_solution);
  if (!isNoSolution) return null;

  const report = summary.no_solution;
  const primaryCodes: string[] = [];
  const violatedLockIds: string[] = [];
  const relaxationSuggestions: string[] = [];

  const pushUnique = (list: string[], val: string) => {
    const trimmed = val.trim();
    if (trimmed && !list.includes(trimmed)) {
      list.push(trimmed);
    }
  };

  for (const diag of report?.primary_diagnostics ?? []) {
    pushUnique(primaryCodes, diag.diagnostic.primary_code);
    for (const lockId of diag.detail.violated_lock_ids) {
      pushUnique(violatedLockIds, lockId);
    }
    for (const res of diag.detail.suggested_resolutions) {
      pushUnique(relaxationSuggestions, res);
    }
  }

  let hasShortage = false;
  const excludedCandidates: NoSolutionCandidateSummary[] = (
    report?.excluded_candidates ?? []
  ).map((c) => {
    for (const lockId of c.violated_lock_ids) {
      pushUnique(violatedLockIds, lockId);
    }
    if (c.shortage_frames !== null && c.shortage_frames > 0) {
      hasShortage = true;
    }
    return {
      candidateId: c.candidate_id,
      hypothesisId: c.hypothesis_id,
      startFrame: c.slot_tl_range.start.num,
      endFrame: c.slot_tl_range.end.num,
      conflictCode: c.conflict_code,
      shortageFrames: c.shortage_frames,
      violatedLockIds: c.violated_lock_ids,
      reason: c.reason,
    };
  });

  if (violatedLockIds.length > 0) {
    pushUnique(
      relaxationSuggestions,
      `잠금 충돌(${violatedLockIds.join(', ')}): 허용 구간을 잠금 밖으로 조정하거나 해당 잠금을 해제한 뒤 재탐색하세요.`
    );
  }
  if (hasShortage) {
    pushUnique(
      relaxationSuggestions,
      '소스 길이 부족: 더 긴 유효 테이크를 풀에 추가하거나 허용 구간 분할 길이를 조정하세요.'
    );
  }
  if (summary.ruleset_diagnostics.length > 0) {
    pushUnique(
      relaxationSuggestions,
      '규칙셋 진단 항목을 수정한 뒤 다시 후보 생성(Solve)을 실행하세요.'
    );
  }
  if (summary.excluded_sources.length > 0) {
    pushUnique(
      relaxationSuggestions,
      `제외된 소스 ${summary.excluded_sources.length}건(격리/미사용)을 확인하거나 유효 테이크로 대체하세요.`
    );
  }
  if (relaxationSuggestions.length === 0) {
    pushUnique(
      relaxationSuggestions,
      '허용 범위(allowed_ranges)를 넓히거나 타임라인에서 직접 수동 트림/롤/분할로 편집하세요.'
    );
  }

  return {
    outcome: summary.outcome,
    projectMutated: report?.project_mutated ?? false,
    primaryCodes,
    violatedLockIds,
    relaxationSuggestions,
    excludedCandidates,
    manualAlternatives: report?.manual_alternatives ?? [],
    rulesetDiagnostics: summary.ruleset_diagnostics,
    excludedSourcesCount: summary.excluded_sources.length,
  };
}

export interface BaselineComparisonRowView {
  key: 'branch_a' | 'branch_b' | 'd_beat_role_only';
  roleLabel: string;
  metrics: BranchQualityMetricsDto;
  vocalRateLabel: string;
  beatRateLabel: string;
  diversityPctLabel: string;
}

export interface BaselineComparisonView {
  winnerSummary: string;
  aiBeatsBaseline: boolean;
  rows: BaselineComparisonRowView[];
}

function buildBaselineRow(
  key: BaselineComparisonRowView['key'],
  roleLabel: string,
  metrics: BranchQualityMetricsDto
): BaselineComparisonRowView {
  const vocalRateLabel =
    metrics.vocal_anchors_total > 0
      ? `${metrics.vocal_anchors_within_2f}/${metrics.vocal_anchors_total}`
      : '0/0';
  const beatRateLabel =
    metrics.designated_beats_total > 0
      ? `${metrics.designated_beats_within_1f}/${metrics.designated_beats_total}`
      : '0/0';
  const diversityPctLabel = `${(metrics.shot_diversity_permille / 10).toFixed(1)}%`;
  return {
    key,
    roleLabel,
    metrics,
    vocalRateLabel,
    beatRateLabel,
    diversityPctLabel,
  };
}

export function summarizeBaselineComparison(
  report: BaselineComparisonReportDto | null | undefined
): BaselineComparisonView | null {
  if (!report) return null;
  const rows: BaselineComparisonRowView[] = [];
  if (report.branch_a) {
    rows.push(buildBaselineRow('branch_a', '후보 A', report.branch_a));
  }
  if (report.branch_b) {
    rows.push(buildBaselineRow('branch_b', '후보 B', report.branch_b));
  }
  rows.push(buildBaselineRow('d_beat_role_only', '기준안 (D_beat_role_only)', report.d_beat_role_only));
  return {
    winnerSummary: report.winner_summary,
    aiBeatsBaseline: report.ai_beats_baseline,
    rows,
  };
}

export interface TimelineLockZoneOverlay {
  lockId: string;
  lockCode: string;
  strength: 'HARD_LOCK' | 'AI_GUARD';
  trackIds: string[];
  startFrame: number;
  endFrame: number;
  reason: string;
}

export interface TimelinePredictedAutoLockOverlay {
  lockId: string;
  bundleId: string;
  trackIds: string[];
  startFrame: number;
  endFrame: number;
  strength: 'AI_GUARD' | 'HARD_LOCK';
}

export interface TimelineBundleOverlay {
  bundleId: string;
  startFrame: number;
  endFrame: number;
  selected: boolean;
  rejected: boolean;
  decision: ReviewDecision;
  targetTrackIds: string[];
  splitFrames: number[];
  flashRanges: Array<{ startFrame: number; endFrame: number }>;
  dependencyFrames: number[];
  autoLocks: ReviewAutoLockDto[];
}

export interface TimelineDiffOpOverlay {
  opKind: string;
  trackId: string;
  startFrame: number;
  endFrame: number;
  withinAllowed: boolean;
  frameEquivalencePreserved: boolean;
  boundariesAdded: number[];
  boundariesRemoved: number[];
}

export interface TimelineCandidateOverlayModel {
  active: boolean;
  readOnly: true;
  branchId: string | null;
  hypothesisLabel: string | null;
  stale: boolean;
  allowedRanges: Array<{ startFrame: number; endFrame: number; trackIds: string[] }>;
  bundleOverlays: TimelineBundleOverlay[];
  diffOverlays: TimelineDiffOpOverlay[];
  lockZones: TimelineLockZoneOverlay[];
  predictedAutoLocks: TimelinePredictedAutoLockOverlay[];
  outsideAllowedDiffs: number | null;
  summary: {
    hardLockCount: number;
    aiGuardCount: number;
    predictedAiGuardCount: number;
    bundleCount: number;
    diffOpCount: number;
    splitMarkerCount: number;
    removedBoundaryCount: number;
  };
}

export function buildTimelineCandidateOverlayModel(params: {
  project: JsonProject;
  reviewState: ReviewStateDto | null | undefined;
  previewBranchId: string | null | undefined;
  selectedBundleIds: string[];
  diffResult: ReviewDiffResponse | null | undefined;
}): TimelineCandidateOverlayModel {
  const { project, reviewState, previewBranchId, selectedBundleIds, diffResult } = params;
  const fallbackTrackIds = project.timeline.tracks
    .filter((t) => t.kind === 'video_primary' || t.kind === 'VideoPrimary')
    .map((t) => t.track_id);
  const defaultTracks = fallbackTrackIds.length > 0 ? fallbackTrackIds : ['trk_v1'];

  const lockZones: TimelineLockZoneOverlay[] = project.lock_table
    .filter((l) => l.scope.tl_range.end.num > l.scope.tl_range.start.num)
    .map((l) => ({
      lockId: l.lock_id,
      lockCode: l.lock_code,
      strength: l.strength,
      trackIds: l.scope.track_ids.length > 0 ? l.scope.track_ids : defaultTracks,
      startFrame: l.scope.tl_range.start.num,
      endFrame: l.scope.tl_range.end.num,
      reason: l.reason,
    }));

  const hardLockCount = lockZones.filter((l) => l.strength === 'HARD_LOCK').length;
  const aiGuardCount = lockZones.filter((l) => l.strength === 'AI_GUARD').length;

  const branch =
    previewBranchId && reviewState
      ? reviewState.branches.find((b) => b.branch_id === previewBranchId) ?? null
      : null;

  if (!branch || !reviewState) {
    return {
      active: false,
      readOnly: true,
      branchId: previewBranchId ?? null,
      hypothesisLabel: null,
      stale: false,
      allowedRanges: [],
      bundleOverlays: [],
      diffOverlays: [],
      lockZones,
      predictedAutoLocks: [],
      outsideAllowedDiffs: null,
      summary: {
        hardLockCount,
        aiGuardCount,
        predictedAiGuardCount: 0,
        bundleCount: 0,
        diffOpCount: 0,
        splitMarkerCount: 0,
        removedBoundaryCount: 0,
      },
    };
  }

  const clipTrackById = new Map<string, string>(
    project.timeline.clips.map((c) => [c.clip_id, c.track_id])
  );
  const intentTracks =
    reviewState.active_intent && reviewState.active_intent.target_tracks.length > 0
      ? reviewState.active_intent.target_tracks
      : defaultTracks;

  const allowedRanges = (reviewState.active_intent?.allowed_ranges ?? [])
    .filter((r) => r.end.num > r.start.num)
    .map((r) => ({
      startFrame: r.start.num,
      endFrame: r.end.num,
      trackIds: intentTracks,
    }));

  const bundleOverlays: TimelineBundleOverlay[] = [];
  const predictedAutoLocks: TimelinePredictedAutoLockOverlay[] = [];

  for (const bnd of branch.bundles) {
    const selected = selectedBundleIds.includes(bnd.bundle_id);
    const rejected = bnd.decision === 'reject';
    const trackSet = new Set<string>();
    for (const op of bnd.ops) {
      const tId = clipTrackById.get(op.target_clip_id);
      if (tId) trackSet.add(tId);
    }
    const targetTrackIds = trackSet.size > 0 ? Array.from(trackSet) : intentTracks;
    const dependencyFrames = Array.from(
      new Set([
        ...bnd.cross_boundary_dependencies.map((d) => d.at_time.num),
        ...bnd.dependencies.map((d) => d.at_time.num),
      ])
    );

    bundleOverlays.push({
      bundleId: bnd.bundle_id,
      startFrame: bnd.tl_range.start.num,
      endFrame: bnd.tl_range.end.num,
      selected,
      rejected,
      decision: bnd.decision,
      targetTrackIds,
      splitFrames: bnd.requires_split_at.map((t) => t.num),
      flashRanges: bnd.new_short_fragments_le_3f.map((r) => ({
        startFrame: r.start.num,
        endFrame: r.end.num,
      })),
      dependencyFrames,
      autoLocks: bnd.auto_locks_on_accept,
    });

    if (selected && !rejected) {
      for (const al of bnd.auto_locks_on_accept) {
        predictedAutoLocks.push({
          lockId: al.lock_id,
          bundleId: bnd.bundle_id,
          trackIds: targetTrackIds,
          startFrame: al.tl_range.start.num,
          endFrame: al.tl_range.end.num,
          strength: al.strength,
        });
      }
    }
  }

  const activeDiffReport =
    diffResult && diffResult.branch_id === branch.branch_id
      ? (diffResult.diff_report ?? diffResult.preview_diff_report_with_flash_confirmed ?? null)
      : null;

  const diffOverlays: TimelineDiffOpOverlay[] = (activeDiffReport?.diff_ops ?? []).map((op) => ({
    opKind: op.op_kind,
    trackId: op.track_id,
    startFrame: op.tl_range.start.num,
    endFrame: op.tl_range.end.num,
    withinAllowed: op.within_allowed_ranges,
    frameEquivalencePreserved: op.frame_equivalence_preserved,
    boundariesAdded: op.boundaries_added.map((t) => t.num),
    boundariesRemoved: op.boundaries_removed.map((t) => t.num),
  }));

  const splitMarkerCount =
    bundleOverlays.reduce((acc, b) => acc + b.splitFrames.length, 0) +
    diffOverlays.reduce((acc, d) => acc + d.boundariesAdded.length, 0);
  const removedBoundaryCount = diffOverlays.reduce(
    (acc, d) => acc + d.boundariesRemoved.length,
    0
  );

  return {
    active: true,
    readOnly: true,
    branchId: branch.branch_id,
    hypothesisLabel: branch.hypothesis_label || branch.branch_id,
    stale: isStaleBranch(branch, reviewState.current_rev),
    allowedRanges,
    bundleOverlays,
    diffOverlays,
    lockZones,
    predictedAutoLocks,
    outsideAllowedDiffs:
      activeDiffReport?.invariants_check.outside_allowed_range_frame_diffs ?? null,
    summary: {
      hardLockCount,
      aiGuardCount,
      predictedAiGuardCount: predictedAutoLocks.length,
      bundleCount: bundleOverlays.length,
      diffOpCount: diffOverlays.length,
      splitMarkerCount,
      removedBoundaryCount,
    },
  };
}

// ---------------------------------------------------------------------------
// Astra sequence 04: Orig/A/B switching is a read-only preview
// ---------------------------------------------------------------------------

export interface PreviewSwitchNotice {
  readOnly: true;
  /** Switching alone never mutates the timeline revision. */
  mutatesRevision: false;
  branchId: string | null;
  currentRev: number;
  notice: string;
}

/**
 * Single source for the read-only preview wording shown in the viewer A/B
 * bar and the candidate review panel: switching Orig/A/B only previews;
 * the revision changes solely through the explicit apply action.
 */
export function describePreviewSwitch(
  branchId: string | null,
  currentRev: number,
): PreviewSwitchNotice {
  const which = branchId === null ? '원안' : `후보 ${branchId}`;
  return {
    readOnly: true,
    mutatesRevision: false,
    branchId,
    currentRev,
    notice: `읽기 전용 미리보기 (${which}) · 전환만으로 개정 rev=${currentRev} 불변 · 명시 적용 버튼 후에만 변경`,
  };
}

/** Guard used by tests/e2e evidence: a preview switch must keep the rev. */
export function revisionUnchangedByPreviewSwitch(beforeRev: number, afterRev: number): boolean {
  return beforeRev === afterRev;
}
