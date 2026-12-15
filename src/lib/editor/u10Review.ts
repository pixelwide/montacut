import type {
  DiagnosticEnvelope,
  JsonLockEntry,
  JsonTimeRange,
  PreviewBranchSlot,
  ReviewBranchDto,
  ReviewBundleDto,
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
