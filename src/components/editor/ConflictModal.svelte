<script lang="ts">
  import { modalA11y } from '../../lib/editor/modalA11y';
  import { describeConflictAction } from '../../lib/editor/u10Review';
  import { friendlyConflictMessage } from '../../lib/editor/audioAlign';
  import { buildAssetDisplayNames } from '../../lib/editor/mediaPreview';
  import type { DiagnosticEnvelope, FourStateHashes, JsonMediaAsset, JsonTimeRange } from '../../lib/editor/types';

  interface Props {
    open: boolean;
    kind: 'Rejected' | 'ReviewPending';
    diagnostics: DiagnosticEnvelope[];
    assets?: JsonMediaAsset[];
    hashes: FourStateHashes;
    pendingFlashRanges?: JsonTimeRange[];
    canRecompare?: boolean;
    busy?: boolean;
    onConfirmFlashApply?: (ranges: JsonTimeRange[]) => void;
    onRecompare?: () => void;
    onClose: () => void;
  }

  let {
    open,
    kind,
    diagnostics,
    assets = [],
    hashes,
    pendingFlashRanges = [],
    canRecompare = false,
    busy = false,
    onConfirmFlashApply,
    onRecompare,
    onClose,
  }: Props = $props();

  const summary = $derived(describeConflictAction(diagnostics));
  const assetDisplayNames = $derived(buildAssetDisplayNames(assets));
  const conflictLabels = {
    assetLabel: (assetId: string) => assetDisplayNames.get(assetId) ?? '자산',
    lockLabel: (_lockId: string, index: number) => `잠금 ${index + 1}`,
  };
</script>

{#if open}
  <div class="modal-backdrop" role="presentation">
    <div
      class="conflict-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="conflict-title"
      use:modalA11y={{ onEscape: onClose }}
      data-testid="conflict-modal"
    >
      <header class="modal-header">
        <h3 id="conflict-title">
          {kind === 'ReviewPending' ? '확인 후 적용' : '편집할 수 없습니다'}
        </h3>
        <span class="immutable-badge" title="6종 상태 불변 · rev/hash 변경 0">변경 없음</span>
      </header>

      <div class="conflict-summary">
        {friendlyConflictMessage(summary.primaryCode, diagnostics[0]?.detail, conflictLabels)}
      </div>

      <div class="diag-list">
        {#each diagnostics as env, i (i)}
          <article class="diag-card">
            <div class="diag-row">
              <strong>사유 코드</strong>
              <code class="code-pill">{env.diagnostic.primary_code}</code>
            </div>
            {#if env.diagnostic.secondary_codes.length > 0}
              <div class="diag-row">
                <span>연관 코드</span>
                <code>{env.diagnostic.secondary_codes.join(', ')}</code>
              </div>
            {/if}
            {#if env.detail.asset_id}
              <div class="diag-row">
                <span>대상 소재</span>
                <code>{assetDisplayNames.get(env.detail.asset_id) ?? '자산'}</code>
              </div>
            {/if}
            {#if env.detail.at_time}
              <div class="diag-row">
                <span>위치</span>
                <code>{env.detail.at_time.num}f</code>
              </div>
            {/if}
            {#if env.detail.shortage_frames !== null}
              <div class="diag-row">
                <span>부족한 길이</span>
                <code>{env.detail.shortage_frames}f</code>
              </div>
            {/if}
            {#if env.diagnostic.signed_drift_frames !== null}
              <div class="diag-row">
                <span>밀린 프레임</span>
                <code>{env.diagnostic.signed_drift_frames}f</code>
              </div>
            {/if}
            {#if env.detail.first_displaced_lock_boundary}
              <div class="diag-row">
                <span>처음 밀린 잠금 경계</span>
                <code>{env.detail.first_displaced_lock_boundary.num}f</code>
              </div>
            {/if}
            {#if env.detail.shift_frames !== null}
              <div class="diag-row">
                <span>이동 프레임</span>
                <code>{env.detail.shift_frames}f</code>
              </div>
            {/if}
            {#if env.detail.violated_lock_ids.length > 0}
              <div class="diag-row">
                <span>충돌한 잠금</span>
                <code>{env.detail.violated_lock_ids.map((_, lockIdx) => `잠금 ${lockIdx + 1}`).join(', ')}</code>
              </div>
            {/if}
            {#if env.detail.suggested_resolutions.length > 0}
              <div class="diag-row">
                <span>해결 방법</span>
                <code>{env.detail.suggested_resolutions.join(' | ')}</code>
              </div>
            {/if}
          </article>
        {/each}
      </div>

      <footer class="modal-footer">
        <code class="hash-line" title="state_hash">해시 {hashes.state_hash.slice(0, 10)}…</code>
        <div class="footer-actions">
          {#if kind === 'ReviewPending' && pendingFlashRanges.length > 0 && onConfirmFlashApply}
            <button
              type="button"
              class="cta-btn warn"
              disabled={busy}
              onclick={() => onConfirmFlashApply(pendingFlashRanges)}
              data-testid="conflict-confirm-flash-btn"
            >
              &lt;=3f 플래시 허용 후 적용 ({pendingFlashRanges.map((r) => `${r.start.num}..${r.end.num}f`).join(', ')})
            </button>
          {/if}
          {#if summary.isStale && canRecompare && onRecompare}
            <button
              type="button"
              class="cta-btn"
              disabled={busy}
              onclick={onRecompare}
              data-testid="conflict-recompare-btn"
            >
              현재 개정 기준 재비교
            </button>
          {/if}
          <button type="button" class="close-btn" onclick={onClose} data-testid="conflict-close-btn">
            닫기 (Esc)
          </button>
        </div>
      </footer>
    </div>
  </div>
{/if}

<style>
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(6, 9, 15, 0.72);
    display: grid;
    place-items: center;
    z-index: 60;
  }
  .conflict-modal {
    width: min(640px, 92vw);
    max-height: 82vh;
    overflow: auto;
    background: #141925;
    border: 1px solid var(--mc-danger, #ef6b6b);
    border-radius: 10px;
    padding: 16px;
    color: #e2e8f0;
    box-shadow: 0 20px 50px rgba(0, 0, 0, 0.65);
  }
  .modal-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    margin-bottom: 12px;
  }
  .modal-header h3 {
    margin: 0;
    font-size: 15px;
    color: #fecaca;
  }
  .immutable-badge {
    font-size: 11px;
    padding: 3px 8px;
    border-radius: 999px;
    background: #0f291e;
    color: var(--mc-ok, #57c98a);
    border: 1px solid var(--mc-ok, #57c98a);
  }
  .diag-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .diag-card {
    background: #0d111a;
    border: 1px solid #2b364d;
    border-radius: 8px;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: 12px;
  }
  .diag-row {
    display: flex;
    justify-content: space-between;
    gap: 12px;
  }
  .code-pill {
    color: #fca5a5;
    font-weight: 700;
  }
  .modal-footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-top: 14px;
    gap: 10px;
  }
  .hash-line {
    font-size: 11px;
    color: #94a3b8;
  }
  .close-btn {
    background: var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-neutral-950, #0a0c0f);
    border: 1px solid var(--mc-tungsten-amber, #f2a33c);
    border-radius: 6px;
    padding: 7px 14px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .conflict-summary {
    font-size: 12px;
    color: #cbd5e1;
    margin-bottom: 10px;
  }
  .footer-actions {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
  }
  .cta-btn {
    background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14));
    color: #ecfdf5;
    border: 1px solid var(--mc-tungsten-amber-border, rgba(242, 163, 60, 0.45));
    border-radius: 6px;
    padding: 7px 12px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .cta-btn.warn {
    background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14));
    color: var(--mc-tungsten-amber, #f2a33c);
    border-color: var(--mc-tungsten-amber, #f2a33c);
  }
  .cta-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
</style>
