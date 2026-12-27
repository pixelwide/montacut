<script lang="ts">
  import { candidateApplyState } from '../../lib/editor/audioAlign';
  import {
    collectSelectedFlashRanges,
    describePreviewSwitch,
    isStaleBranch,
    missingDependencyPartners,
    selectBundleGroupWithCompanion,
    summarizeBaselineComparison,
    summarizeNoSolution,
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
    onSolve: (opts?: { beat_sync?: boolean; energy_strength?: number }) => void;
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

  let beatSyncSolve = $state(false);
  let energyStrengthSolve = $state(60);

  const solverOutcome = $derived(reviewState?.solver_summary?.outcome ?? null);
  const noSolutionView = $derived(summarizeNoSolution(reviewState?.solver_summary));
  const baselineView = $derived(
    summarizeBaselineComparison(reviewState?.solver_summary?.baseline_comparison)
  );
  const singleSolutionBlockers = $derived(
    reviewState?.solver_summary?.single_solution_blockers ?? []
  );
</script>

{#if open}
  <section class="review-drawer" data-testid="candidate-review-panel">
    <header class="review-header">
      <div class="title-row">
        <strong>후보 비교 · 부분 적용 검토 (U10)</strong>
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
        <label class="solve-opt">
          <input type="checkbox" bind:checked={beatSyncSolve} data-testid="solve-beat-sync-toggle" />
          비트 동기화
        </label>
        <label class="solve-opt">
          에너지 강도
          <input
            type="range"
            min="0"
            max="100"
            step="5"
            bind:value={energyStrengthSolve}
            data-testid="solve-energy-strength"
            disabled={!beatSyncSolve}
          />
          {energyStrengthSolve}%
        </label>
        <button
          type="button"
          class="rbtn"
          disabled={busy}
          onclick={() =>
            onSolve({
              beat_sync: beatSyncSolve,
              ...(beatSyncSolve ? { energy_strength: energyStrengthSolve / 100 } : {}),
            })}
          data-testid="u10-solve-btn"
        >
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

    {#if noSolutionView}
      <div class="nosol-panel" data-testid="u10-no-solution-panel">
        <div class="nosol-head">
          <strong>
            {noSolutionView.outcome === 'ruleset_lint_failed'
              ? '규칙셋 검증 실패 (RulesetLintFailed)'
              : '적합한 AI 후보 없음 (NoSolution)'}
          </strong>
          <span class="pill">
            프로젝트 무변경 ({noSolutionView.projectMutated ? 'CHANGED' : '0 mutation'})
          </span>
          {#if noSolutionView.excludedSourcesCount > 0}
            <span class="pill warn">제외 소스 {noSolutionView.excludedSourcesCount}건</span>
          {/if}
        </div>

        {#if noSolutionView.primaryCodes.length > 0}
          <div class="nosol-row">
            <span>주요 사유 코드:</span>
            <code>{noSolutionView.primaryCodes.join(', ')}</code>
          </div>
        {/if}

        {#if noSolutionView.violatedLockIds.length > 0}
          <div class="nosol-row">
            <span>충돌 잠금:</span>
            <code>{noSolutionView.violatedLockIds.map((_, lockIdx) => `잠금 ${lockIdx + 1}`).join(', ')}</code>
          </div>
        {/if}

        {#if noSolutionView.rulesetDiagnostics.length > 0}
          <ul class="nosol-list">
            {#each noSolutionView.rulesetDiagnostics as rd, idx (`rd:${idx}`)}
              <li><code>{rd.rule_id}</code> ({rd.path}): {rd.message}</li>
            {/each}
          </ul>
        {/if}

        {#if noSolutionView.excludedCandidates.length > 0}
          <ul class="nosol-list">
            {#each noSolutionView.excludedCandidates.slice(0, 4) as ec, ecIdx (`ec:${ec.candidateId}`)}
              <li>
                <code>후보 {ecIdx + 1}</code> [{ec.startFrame}, {ec.endFrame}) ·
                <strong>{ec.conflictCode}</strong>
                {#if ec.shortageFrames !== null} (부족 {ec.shortageFrames}f){/if}
                — {ec.reason}
              </li>
            {/each}
          </ul>
        {/if}

        <div class="nosol-relax">
          <strong>완화 제안 · 수동 대안:</strong>
          <ul>
            {#each noSolutionView.relaxationSuggestions as tip, idx (`tip:${idx}`)}
              <li>{tip}</li>
            {/each}
            {#each noSolutionView.manualAlternatives as alt, idx (`alt:${idx}`)}
              <li>
                <code>{alt.action_code}</code> — {alt.description}
                {#if alt.target_ids.length > 0} (대상 {alt.target_ids.length}개){/if}
              </li>
            {/each}
          </ul>
        </div>
      </div>
    {/if}

    {#if solverOutcome === 'single_solution' && singleSolutionBlockers.length > 0}
      <div class="single-sol-note" data-testid="u10-single-solution-blockers">
        <strong>단일 해 사유 (B 비활성):</strong> {singleSolutionBlockers.join(' · ')}
      </div>
    {/if}

    {#if baselineView}
      <div class="baseline-card" data-testid="u10-baseline-comparison">
        <div class="baseline-head">
          <strong>기준안 대비 후보 비교 (BaselineComparison)</strong>
          <span class="pill" class:ok-pill={baselineView.aiBeatsBaseline}>
            {baselineView.aiBeatsBaseline ? 'AI 후보 우위' : '기준안 동등/우위'}
          </span>
          <span class="baseline-summary">{baselineView.winnerSummary}</span>
        </div>
        <table class="baseline-table">
          <thead>
            <tr>
              <th>안</th>
              <th>적합</th>
              <th>잠금위반</th>
              <th>보컬(&lt;=2f)</th>
              <th>비트(&lt;=1f)</th>
              <th>다양성</th>
              <th>컷/연속반복</th>
            </tr>
          </thead>
          <tbody>
            {#each baselineView.rows as row (row.key)}
              <tr>
                <td><strong>{row.roleLabel}</strong></td>
                <td>{row.metrics.feasible ? 'PASS' : 'FAIL'}</td>
                <td>{row.metrics.lock_violation_count}</td>
                <td>{row.vocalRateLabel}</td>
                <td>{row.beatRateLabel}</td>
                <td>{row.diversityPctLabel}</td>
                <td>{row.metrics.total_cuts} / {row.metrics.consecutive_same_asset_repeats}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}

    {#if reviewState}
      <div
        class="preview-readonly-note"
        data-testid="candidate-preview-readonly-note"
        data-current-rev={reviewState.current_rev}
      >
        {describePreviewSwitch(selectedBranchId, reviewState.current_rev).notice}
      </div>
    {/if}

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
        {#each reviewState.branches as br, brIndex (br.branch_id)}
          {@const brStale = isStaleBranch(br, reviewState.current_rev)}
          <button
            type="button"
            class="btab"
            class:active={activeBranch?.branch_id === br.branch_id && selectedBranchId !== null}
            onclick={() => onSelectBranch(br.branch_id)}
          >
            <span>{br.hypothesis_label || `후보 ${brIndex + 1}`}</span>
            <code class="status-tag">{br.status}{brStale ? '/STALE' : ''}</code>
          </button>
        {/each}
      </div>

      {#if activeBranch}
        <div class="review-body">
          <div class="bundle-list">
            {#each activeBranch.bundles as bnd, bndIndex (bnd.bundle_id)}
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
                    <strong>묶음 {bndIndex + 1}</strong>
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
                      적용 시 자동 잠금: {bnd.auto_locks_on_accept.map((l, lockIdx) => `잠금 ${lockIdx + 1}(${l.strength})`).join(', ')}
                    </span>
                  {/if}
                  {#if bnd.new_short_fragments_le_3f.length > 0}
                    <span class="meta-chip flash">
                      &lt;=3f 짧은 조각: {bnd.new_short_fragments_le_3f.map((r) => `[${r.start.num},${r.end.num})`).join(', ')}
                    </span>
                  {/if}
                  {#if missingPartners.length > 0}
                    <span class="meta-chip dep">
                      의존 번들 미선택: {missingPartners
                        .map((id) => {
                          const idx = activeBranch.bundles.findIndex((b) => b.bundle_id === id);
                          return idx >= 0 ? `묶음 ${idx + 1}` : '묶음';
                        })
                        .join(', ')}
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
                disabled={candidateApplyState({ busy, stale: staleBranch, selectedCount: selectedBundleIds.length }).disabled}
                onclick={() => onApply(activeBranch.branch_id, selectedBundleIds, confirmedFlashRanges)}
                data-testid="u10-apply-btn"
              >
                {candidateApplyState({ busy, stale: staleBranch, selectedCount: selectedBundleIds.length }).label} · 이 버튼 후에만 개정 변경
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
    background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14));
    color: var(--mc-tungsten-amber, #f2a33c);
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
    background: var(--mc-tungsten-amber, #f2a33c);
    border-color: var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-neutral-950, #0a0c0f);
  }
  .rbtn.warn {
    background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14));
    border-color: var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .rbtn.danger,
  .mini.danger.sel {
    background: #7f1d1d;
    border-color: var(--mc-danger, #ef6b6b);
    color: #fecaca;
  }
  .mini.sel:not(.danger) {
    background: #14532d;
    border-color: var(--mc-ok, #57c98a);
  }
  .rbtn:disabled,
  .mini:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .status-tag {
    margin-left: 4px;
    font-size: 10px;
    color: var(--mc-tungsten-amber, #f2a33c);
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
    color: var(--mc-tungsten-amber, #f2a33c);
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
    color: var(--mc-ok, #57c98a);
  }
  .meta-chip.flash {
    background: #451a03;
    color: var(--mc-tungsten-amber, #f2a33c);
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
    color: var(--mc-ok, #57c98a);
  }
  .diff-diag {
    color: #fca5a5;
    font-weight: 600;
  }
  .preview-readonly-note {
    font-size: 11px;
    color: var(--mc-tungsten-amber, #f2a33c);
    background: #0b1626;
    border: 1px solid #1e3a5f;
    border-radius: 5px;
    padding: 5px 8px;
  }
  .empty-note {
    font-size: 12px;
    color: #94a3b8;
    padding: 4px 0;
  }
  .nosol-panel,
  .baseline-card {
    background: #0b101b;
    border: 1px solid #334155;
    border-radius: 6px;
    padding: 8px 10px;
    font-size: 11px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .nosol-panel {
    border-color: var(--mc-danger, #ef6b6b);
    background: #1a0d12;
  }
  .nosol-head,
  .baseline-head {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .nosol-row {
    display: flex;
    gap: 6px;
    align-items: center;
    flex-wrap: wrap;
    color: #fecaca;
  }
  .nosol-list,
  .nosol-relax ul {
    margin: 2px 0 0 16px;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    color: #cbd5e1;
  }
  .nosol-relax strong {
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .single-sol-note {
    background: #2b1d07;
    border: 1px solid var(--mc-tungsten-amber, #f2a33c);
    border-radius: 5px;
    padding: 5px 8px;
    font-size: 11px;
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .pill.ok-pill {
    background: #052e16;
    color: var(--mc-ok, #57c98a);
  }
  .baseline-summary {
    color: #94a3b8;
    font-size: 11px;
  }
  .baseline-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 11px;
  }
  .baseline-table th,
  .baseline-table td {
    text-align: left;
    padding: 3px 6px;
    border-bottom: 1px solid #1e293b;
  }
  .baseline-table th {
    color: #94a3b8;
    font-weight: 600;
  }

  .solve-opt {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 11px;
    color: #cbd5e1;
    white-space: nowrap;
  }
  .solve-opt input[type='range'] {
    width: 72px;
  }
</style>
