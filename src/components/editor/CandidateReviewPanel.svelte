<script lang="ts">
  import {
    collectSelectedFlashRanges,
    isStaleBranch,
    missingDependencyPartners,
    selectBundleGroupWithCompanion,
    toggleBundleSelection,
  } from '../../lib/editor/u10Review';
  import type {
    JsonTimeRange,
    ReviewBranchDto,
    ReviewDecision,
    ReviewDiffResponse,
    ReviewStateDto,
  } from '../../lib/editor/types';

  interface Props {
    open: boolean;
    reviewState: ReviewStateDto | null;
    selectedBranchId: string | null;
    selectedBundleIds: string[];
    diffResult: ReviewDiffResponse | null;
    confirmedFlashKeys: string[];
    busy: boolean;
    onClose: () => void;
    onSolve: () => void;
    onLoadMvPack: () => void;
    onRecompare: (staleBranchId: string | null) => void;
    onSelectBranch: (branchId: string | null) => void;
    onSelectionChange: (branchId: string, bundleIds: string[]) => void;
    onSetDecision: (branchId: string, bundleId: string, decision: ReviewDecision) => void;
    onToggleFlashConfirm: (key: string) => void;
    onPreviewDiff: (branchId: string, bundleIds: string[]) => void;
    onApply: (branchId: string, bundleIds: string[], flashRanges: JsonTimeRange[]) => void;
    onRejectBranch: (branchId: string) => void;
  }

  let {
    open,
    reviewState,
    selectedBranchId,
    selectedBundleIds,
    diffResult,
    confirmedFlashKeys,
    busy,
    onClose,
    onSolve,
    onLoadMvPack,
    onRecompare,
    onSelectBranch,
    onSelectionChange,
    onSetDecision,
    onToggleFlashConfirm,
    onPreviewDiff,
    onApply,
    onRejectBranch,
  }: Props = $props();

  const activeBranch: ReviewBranchDto | null = $derived.by(() => {
    if (!reviewState || reviewState.branches.length === 0) return null;
    if (selectedBranchId) {
      const exact = reviewState.branches.find((b) => b.branch_id === selectedBranchId);
      if (exact) return exact;
    }
    return reviewState.branches[0] ?? null;
  });

  const staleBranch = $derived(
    reviewState ? isStaleBranch(activeBranch, reviewState.current_rev) : false
  );

  const selectedFlashRanges = $derived(
    collectSelectedFlashRanges(activeBranch, selectedBundleIds)
  );

  function flashKey(r: JsonTimeRange): string {
    return `${r.start.num}:${r.end.num}`;
  }

  const confirmedFlashRanges = $derived(
    selectedFlashRanges.filter((r) => confirmedFlashKeys.includes(flashKey(r)))
  );

  const solverOutcome = $derived(reviewState?.solver_summary?.outcome ?? null);
</script>

{#if open}
  <section class="review-drawer" data-testid="candidate-review-panel">
    <header class="review-header">
      <div class="title-row">
        <strong>후보 비교 · 부분 적용 검토 (U10a)</strong>
        {#if reviewState}
          <span class="pill">rev={reviewState.current_rev}</span>
          {#if reviewState.active_intent}
            <span class="pill intent">{reviewState.active_intent.case_id}: {reviewState.active_intent.prompt_summary}</span>
          {/if}
          {#if solverOutcome === 'single_solution'}
            <span class="pill warn">SingleSolution (B 비활성)</span>
          {:else if solverOutcome === 'no_solution'}
            <span class="pill danger">NoSolution</span>
          {/if}
        {/if}
      </div>

      <div class="header-actions">
        <button type="button" class="rbtn" disabled={busy} onclick={onSolve} data-testid="u10-solve-btn">
          후보 생성 (Solve)
        </button>
        <button type="button" class="rbtn" disabled={busy} onclick={onLoadMvPack} data-testid="u10-load-mv-pack-btn">
          MV-R1 팩 로드
        </button>
        {#if activeBranch && staleBranch}
          <button
            type="button"
            class="rbtn warn"
            disabled={busy}
            onclick={() => onRecompare(activeBranch.branch_id)}
            data-testid="u10-recompare-btn"
          >
            현재 개정 기준 재비교
          </button>
        {/if}
        <button type="button" class="rbtn" onclick={onClose}>접기</button>
      </div>
    </header>

    {#if reviewState && reviewState.branches.length > 0}
      <div class="branch-tabs">
        <button
          type="button"
          class="btab"
          class:active={selectedBranchId === null}
          onclick={() => onSelectBranch(null)}
        >
          Orig (Base)
        </button>
        {#each reviewState.branches as br (br.branch_id)}
          {@const brStale = isStaleBranch(br, reviewState.current_rev)}
          <button
            type="button"
            class="btab"
            class:active={activeBranch?.branch_id === br.branch_id && selectedBranchId !== null}
            onclick={() => onSelectBranch(br.branch_id)}
          >
            <span>{br.hypothesis_label || br.branch_id}</span>
            <code class="status-tag">{br.status}{brStale ? '/STALE' : ''}</code>
          </button>
        {/each}
      </div>

      {#if activeBranch}
        <div class="review-body">
          <div class="bundle-list">
            {#each activeBranch.bundles as bnd (bnd.bundle_id)}
              {@const checked = selectedBundleIds.includes(bnd.bundle_id)}
              {@const missingPartners = missingDependencyPartners(activeBranch, bnd, selectedBundleIds)}
              <div class="bundle-card" class:rejected={bnd.decision === 'reject'}>
                <div class="bundle-main">
                  <label class="bundle-check">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={bnd.decision === 'reject' || staleBranch}
                      onchange={() => {
                        const next = toggleBundleSelection(selectedBundleIds, bnd);
                        onSelectionChange(activeBranch.branch_id, next);
                      }}
                    />
                    <strong>{bnd.bundle_id}</strong>
                    <span class="range-tag">[{bnd.tl_range.start.num}, {bnd.tl_range.end.num})</span>
                  </label>

                  <div class="decision-btns">
                    <button
                      type="button"
                      class="mini"
                      class:sel={bnd.decision === 'accept'}
                      disabled={busy}
                      onclick={() => onSetDecision(activeBranch.branch_id, bnd.bundle_id, 'accept')}
                    >
                      Accept
                    </button>
                    <button
                      type="button"
                      class="mini danger"
                      class:sel={bnd.decision === 'reject'}
                      disabled={busy}
                      onclick={() => onSetDecision(activeBranch.branch_id, bnd.bundle_id, 'reject')}
                    >
                      Reject
                    </button>
                    <button
                      type="button"
                      class="mini"
                      class:sel={bnd.decision === 'undecided'}
                      disabled={busy}
                      onclick={() => onSetDecision(activeBranch.branch_id, bnd.bundle_id, 'undecided')}
                    >
                      Undecided
                    </button>
                  </div>
                </div>

                <div class="bundle-meta">
                  {#if bnd.requires_split_at.length > 0}
                    <span class="meta-chip split">
                      분할 경계: {bnd.requires_split_at.map((t) => `${t.num}f`).join(', ')}
                    </span>
                  {/if}
                  {#if bnd.auto_locks_on_accept.length > 0}
                    <span class="meta-chip lock">
                      적용 시 자동 잠금: {bnd.auto_locks_on_accept.map((l) => `${l.lock_id}(${l.strength})`).join(', ')}
                    </span>
                  {/if}
                  {#if bnd.new_short_fragments_le_3f.length > 0}
                    <span class="meta-chip flash">
                      &lt;=3f 짧은 조각: {bnd.new_short_fragments_le_3f.map((r) => `[${r.start.num},${r.end.num})`).join(', ')}
                    </span>
                  {/if}
                  {#if missingPartners.length > 0}
                    <span class="meta-chip dep">
                      의존 번들 미선택: {missingPartners.join(', ')}
                      <button
                        type="button"
                        class="inline-btn"
                        onclick={() => {
                          const next = selectBundleGroupWithCompanion(selectedBundleIds, activeBranch, bnd.bundle_id);
                          onSelectionChange(activeBranch.branch_id, next);
                        }}
                      >
                        함께 선택
                      </button>
                    </span>
                  {/if}
                </div>
              </div>
            {/each}
          </div>

          <div class="review-sidebar">
            {#if selectedFlashRanges.length > 0}
              <div class="flash-box">
                <strong>&lt;=3f 플래시 조각 확인 필요</strong>
                {#each selectedFlashRanges as fr (`${fr.start.num}:${fr.end.num}`)}
                  {@const key = flashKey(fr)}
                  <label class="flash-check">
                    <input
                      type="checkbox"
                      checked={confirmedFlashKeys.includes(key)}
                      onchange={() => onToggleFlashConfirm(key)}
                    />
                    <span>[{fr.start.num}, {fr.end.num}) ({fr.end.num - fr.start.num}f) 허용 확인</span>
                  </label>
                {/each}
              </div>
            {/if}

            {#if diffResult && diffResult.branch_id === activeBranch.branch_id}
              <div class="diff-card" data-testid="u10-diff-summary">
                <div class="diff-row">
                  <span>시뮬레이션 판정</span>
                  <strong>{diffResult.outcome_kind}</strong>
                </div>
                {#if diffResult.diff_report}
                  <div class="diff-row">
                    <span>허용 범위 외 프레임 diff</span>
                    <strong class:ok={diffResult.diff_report.invariants_check.outside_allowed_range_frame_diffs === 0}>
                      {diffResult.diff_report.invariants_check.outside_allowed_range_frame_diffs}
                    </strong>
                  </div>
                  <div class="diff-row">
                    <span>금지 레일 누출</span>
                    <strong>
                      mute={diffResult.diff_report.invariants_check.embedded_video_audio_unmuted} /
                      guide={diffResult.diff_report.invariants_check.guide_audio_export_leaks}
                    </strong>
                  </div>
                {/if}
                {#if diffResult.diagnostics.length > 0}
                  <div class="diff-diag">
                    {diffResult.diagnostics.map((d) => d.diagnostic.primary_code).join(', ')}
                  </div>
                {/if}
              </div>
            {/if}

            <div class="action-buttons">
              <button
                type="button"
                class="rbtn"
                disabled={busy || selectedBundleIds.length === 0}
                onclick={() => onPreviewDiff(activeBranch.branch_id, selectedBundleIds)}
                data-testid="u10-preview-diff-btn"
              >
                Diff 시뮬레이션
              </button>
              <button
                type="button"
                class="rbtn primary"
                disabled={busy || staleBranch || selectedBundleIds.length === 0}
                onclick={() => onApply(activeBranch.branch_id, selectedBundleIds, confirmedFlashRanges)}
                data-testid="u10-apply-btn"
              >
                선택 번들 적용 (Apply · {selectedBundleIds.length})
              </button>
              <button
                type="button"
                class="rbtn danger"
                disabled={busy}
                onclick={() => onRejectBranch(activeBranch.branch_id)}
                data-testid="u10-reject-branch-btn"
              >
                후보 전체 거부
              </button>
            </div>
          </div>
        </div>
      {/if}
    {:else}
      <div class="empty-note">
        후보 브런치가 없습니다. <strong>후보 생성 (Solve)</strong> 또는 <strong>MV-R1 팩 로드</strong>를 눌러 읽기 전용 A/B 검토를 시작하세요.
      </div>
    {/if}
  </section>
{/if}

<style>
  .review-drawer {
    background: #101725;
    border-top: 1px solid #263246;
    border-bottom: 1px solid #263246;
    padding: 8px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    max-height: 250px;
    overflow: auto;
  }
  .review-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .title-row,
  .header-actions,
  .branch-tabs,
  .decision-btns,
  .action-buttons {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .pill {
    font-size: 10px;
    padding: 2px 7px;
    border-radius: 999px;
    background: #1e293b;
    color: #cbd5e1;
  }
  .pill.intent {
    max-width: 420px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pill.warn {
    background: #78350f;
    color: #fde68a;
  }
  .pill.danger {
    background: #7f1d1d;
    color: #fecaca;
  }
  .rbtn,
  .btab,
  .mini {
    background: #1e293b;
    color: #e2e8f0;
    border: 1px solid #334155;
    border-radius: 5px;
    padding: 4px 8px;
    font-size: 11px;
    cursor: pointer;
  }
  .btab.active,
  .rbtn.primary {
    background: #1d4ed8;
    border-color: #60a5fa;
    color: #ffffff;
  }
  .rbtn.warn {
    background: #78350f;
    border-color: #f59e0b;
    color: #fef3c7;
  }
  .rbtn.danger,
  .mini.danger.sel {
    background: #7f1d1d;
    border-color: #ef4444;
    color: #fecaca;
  }
  .mini.sel:not(.danger) {
    background: #14532d;
    border-color: #22c55e;
  }
  .rbtn:disabled,
  .mini:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .status-tag {
    margin-left: 4px;
    font-size: 10px;
    color: #93c5fd;
  }
  .review-body {
    display: grid;
    grid-template-columns: 1.5fr 1fr;
    gap: 10px;
    align-items: start;
  }
  .bundle-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .bundle-card {
    background: #0b101b;
    border: 1px solid #243045;
    border-radius: 6px;
    padding: 6px 8px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .bundle-card.rejected {
    opacity: 0.65;
    border-color: #7f1d1d;
  }
  .bundle-main {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .bundle-check {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
  }
  .range-tag {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    color: #93c5fd;
  }
  .bundle-meta {
    display: flex;
    gap: 5px;
    flex-wrap: wrap;
  }
  .meta-chip {
    font-size: 10px;
    padding: 2px 6px;
    border-radius: 4px;
    background: #172033;
    color: #cbd5e1;
  }
  .meta-chip.lock {
    background: #0f291e;
    color: #86efac;
  }
  .meta-chip.flash {
    background: #451a03;
    color: #fde68a;
  }
  .meta-chip.dep {
    background: #4c1d95;
    color: #ede9fe;
  }
  .inline-btn {
    margin-left: 5px;
    background: #7c3aed;
    color: #fff;
    border: none;
    border-radius: 3px;
    padding: 1px 5px;
    font-size: 10px;
    cursor: pointer;
  }
  .review-sidebar {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .flash-box,
  .diff-card {
    background: #0b101b;
    border: 1px solid #2b384e;
    border-radius: 6px;
    padding: 7px 8px;
    font-size: 11px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .flash-check {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .diff-row {
    display: flex;
    justify-content: space-between;
    gap: 8px;
  }
  .diff-row strong.ok {
    color: #86efac;
  }
  .diff-diag {
    color: #fca5a5;
    font-weight: 600;
  }
  .empty-note {
    font-size: 12px;
    color: #94a3b8;
    padding: 4px 0;
  }
</style>
