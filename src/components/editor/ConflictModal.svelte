<script lang="ts">
  import type { DiagnosticEnvelope, FourStateHashes } from '../../lib/editor/types';

  interface Props {
    open: boolean;
    kind: 'Rejected' | 'ReviewPending';
    diagnostics: DiagnosticEnvelope[];
    hashes: FourStateHashes;
    onClose: () => void;
  }

  let { open, kind, diagnostics, hashes, onClose }: Props = $props();
</script>

{#if open}
  <div class="modal-backdrop" role="presentation">
    <div
      class="conflict-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="conflict-title"
      data-testid="conflict-modal"
    >
      <header class="modal-header">
        <h3 id="conflict-title">
          {kind === 'ReviewPending' ? '검토 대기 (ReviewPending)' : '편집 거부 · 보호 충돌 진단 (IR-09)'}
        </h3>
        <span class="immutable-badge">6종 상태 불변 · rev/hash 변경 0</span>
      </header>

      <div class="diag-list">
        {#each diagnostics as env, i (i)}
          <article class="diag-card">
            <div class="diag-row">
              <strong>primary_code</strong>
              <code class="code-pill">{env.diagnostic.primary_code}</code>
            </div>
            {#if env.diagnostic.secondary_codes.length > 0}
              <div class="diag-row">
                <span>secondary_codes</span>
                <code>{env.diagnostic.secondary_codes.join(', ')}</code>
              </div>
            {/if}
            {#if env.diagnostic.signed_drift_frames !== null}
              <div class="diag-row">
                <span>signed_drift_frames</span>
                <code>{env.diagnostic.signed_drift_frames}f</code>
              </div>
            {/if}
            {#if env.detail.first_displaced_lock_boundary}
              <div class="diag-row">
                <span>first_displaced_lock_boundary</span>
                <code>{env.detail.first_displaced_lock_boundary.num}f</code>
              </div>
            {/if}
            {#if env.detail.shift_frames !== null}
              <div class="diag-row">
                <span>shift_frames</span>
                <code>{env.detail.shift_frames}f</code>
              </div>
            {/if}
            {#if env.detail.violated_lock_ids.length > 0}
              <div class="diag-row">
                <span>violated_lock_ids</span>
                <code>{env.detail.violated_lock_ids.join(', ')}</code>
              </div>
            {/if}
            {#if env.detail.suggested_resolutions.length > 0}
              <div class="diag-row">
                <span>suggested_resolutions</span>
                <code>{env.detail.suggested_resolutions.join(' | ')}</code>
              </div>
            {/if}
          </article>
        {/each}
      </div>

      <footer class="modal-footer">
        <code class="hash-line">state_hash={hashes.state_hash.slice(0, 18)}…</code>
        <button type="button" class="close-btn" onclick={onClose} data-testid="conflict-close-btn">
          닫기 (Esc · 포커스/선택 복원)
        </button>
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
    border: 1px solid #ef4444;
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
    color: #86efac;
    border: 1px solid #16a34a;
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
    background: #1d4ed8;
    color: #ffffff;
    border: 1px solid #60a5fa;
    border-radius: 6px;
    padding: 7px 14px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
</style>
