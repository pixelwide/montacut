<script lang="ts">
  interface Props {
    modalOpen: boolean;
    conflictError: string;
    onCloseModal: () => void;
    onShortcutConsumed: (key: string) => void;
  }

  let { modalOpen, conflictError, onCloseModal, onShortcutConsumed }: Props = $props();

  let subtitleInput: HTMLInputElement | null = null;
  let memoText = $state('가나다라 후렴 컷 동기 테스트 01');
  let isComposing = $state(false);
  let shortcutConsumedDuringIme = $state(0);

  export function getImeStats() {
    return { isComposing, shortcutConsumedDuringIme, memoText };
  }

  export function focusSubtitleInput() {
    subtitleInput?.focus();
  }

  function handleInputKeyDown(ev: KeyboardEvent) {
    const guardedKeys = [' ', 'Space', 'j', 'k', 'l', 's', 'z', 'ArrowLeft', 'ArrowRight'];
    if (isComposing || ev.isComposing) {
      if (guardedKeys.includes(ev.key) || ev.code === 'Space') {
        // Guard active: do NOT pass timeline shortcut while IME is composing!
        ev.stopPropagation();
        return;
      }
    }
    if (ev.key === 'Escape') {
      subtitleInput?.blur();
    }
  }

  function handleWindowKeyDown(ev: KeyboardEvent) {
    if (modalOpen && ev.key === 'Escape') {
      ev.preventDefault();
      onCloseModal();
      return;
    }
    const target = ev.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
      if (isComposing || ev.isComposing) {
        // Must NEVER consume shortcuts while composing
        return;
      }
      return;
    }
    if ([' ', 'ArrowLeft', 'ArrowRight', 's', 'j', 'k', 'l'].includes(ev.key)) {
      onShortcutConsumed(ev.key);
    }
  }
</script>

<svelte:window onkeydown={handleWindowKeyDown} />

<div class="controls-row">
  <label class="ime-label">
    <span>자막/마커 IME 입력:</span>
    <input
      bind:this={subtitleInput}
      type="text"
      bind:value={memoText}
      class="ime-input"
      oncompositionstart={() => {
        isComposing = true;
      }}
      oncompositionend={() => {
        isComposing = false;
      }}
      onkeydown={handleInputKeyDown}
    />
  </label>
  <span class="ime-badge" class:composing={isComposing}>
    IME: {isComposing ? 'COMPOSING (GUARD ON)' : 'IDLE'}
  </span>
</div>

{#if modalOpen}
  <div class="modal-backdrop" role="dialog" aria-modal="true" data-conflict-modal="true">
    <div class="modal-box">
      <h3>충돌 진단 모달 (IR-09 Lock Conflict)</h3>
      <p class="err-msg">{conflictError}</p>
      <div class="actions">
        <button type="button" onclick={onCloseModal}>닫기 (Esc)</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .controls-row {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 4px 10px;
    background: #1e293b;
    border-bottom: 1px solid #334155;
    font-size: 12px;
  }
  .ime-label {
    display: flex;
    align-items: center;
    gap: 8px;
    color: #cbd5e1;
  }
  .ime-input {
    width: 280px;
    padding: 3px 8px;
    border-radius: 4px;
    border: 1px solid #475569;
    background: #0f172a;
    color: #f8fafc;
    font-size: 12px;
  }
  .ime-badge {
    padding: 2px 8px;
    border-radius: 4px;
    background: #0f172a;
    color: #94a3b8;
    font-family: ui-monospace, SFMono-Regular, monospace;
    font-size: 11px;
  }
  .ime-badge.composing {
    background: #92400e;
    color: #fef3c7;
  }
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(2, 6, 23, 0.72);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 9999;
  }
  .modal-box {
    width: 440px;
    background: #0f172a;
    border: 2px solid #f59e0b;
    border-radius: 8px;
    padding: 18px;
    color: #f8fafc;
  }
  .modal-box h3 {
    margin: 0 0 8px 0;
    font-size: 15px;
    color: #fbbf24;
  }
  .err-msg {
    font-size: 12px;
    color: #e2e8f0;
    background: #1e293b;
    padding: 8px;
    border-radius: 4px;
  }
  .actions {
    margin-top: 12px;
    display: flex;
    justify-content: flex-end;
  }
  .actions button {
    background: #2563eb;
    color: #fff;
    border: none;
    padding: 6px 14px;
    border-radius: 4px;
    cursor: pointer;
  }
</style>
