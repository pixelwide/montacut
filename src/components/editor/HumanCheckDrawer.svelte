<script lang="ts">
  import type { FourStateHashes, PendingHumanCheckItem } from '../../lib/editor/types';

  interface Props {
    open: boolean;
    checks: PendingHumanCheckItem[];
    hashes: FourStateHashes;
    sequenceKind: 'mv' | 'shorts';
    onLoadSpecimen: (kind: 'mv_v0' | 'shorts_v0' | 'tl400' | 'tl500') => void;
    onClose: () => void;
  }

  let { open, checks, hashes, sequenceKind, onLoadSpecimen, onClose }: Props = $props();
</script>

{#if open}
  <div class="modal-backdrop" role="presentation">
    <div class="drawer" role="dialog" aria-modal="true" data-testid="human-check-drawer">
      <header class="drawer-head">
        <h3>사람 판정 항목 (`PENDING_HUMAN_CHECK`) & 시편 전환</h3>
        <button type="button" class="close-btn" onclick={onClose}>닫기</button>
      </header>
      <p class="notice">
        H-01 ~ H-04 항목은 자동화로 통과 처리하지 않으며 실제 맥 실창에서 사람이 직접 확인합니다.
      </p>

      <ul class="check-list">
        {#each checks as chk (chk.id)}
          <li>
            <div>
              <strong>{chk.id}</strong> — {chk.title}
            </div>
            <span class="pending-badge">{chk.status}</span>
          </li>
        {/each}
      </ul>

      <div class="specimen-bar">
        <span>현재 시편: <strong>{sequenceKind.toUpperCase()}</strong></span>
        <div class="btns">
          <button type="button" onclick={() => onLoadSpecimen('mv_v0')}>MV 900f (1344×768)</button>
          <button type="button" onclick={() => onLoadSpecimen('shorts_v0')}>Shorts 450f (1080×1920)</button>
          <button type="button" onclick={() => onLoadSpecimen('tl400')}>TL400 (매니페스트 필요)</button>
          <button type="button" onclick={() => onLoadSpecimen('tl500')}>TL500 (매니페스트 필요)</button>
        </div>
      </div>

      <div class="hashes-box">
        <div><code>state_hash:</code> <code>{hashes.state_hash}</code></div>
        <div><code>frame_map_hash:</code> <code>{hashes.frame_map_hash}</code></div>
        <div><code>timeline_hash:</code> <code>{hashes.timeline_hash}</code></div>
        <div><code>lock_table_hash:</code> <code>{hashes.lock_table_hash}</code></div>
      </div>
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
  .drawer {
    width: min(680px, 92vw);
    background: #141925;
    border: 1px solid #3b4c6b;
    border-radius: 10px;
    padding: 16px;
    color: #e2e8f0;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .drawer-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .drawer-head h3 {
    margin: 0;
    font-size: 15px;
  }
  .notice {
    margin: 0;
    font-size: 12px;
    color: #fcd34d;
  }
  .check-list {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .check-list li {
    display: flex;
    justify-content: space-between;
    align-items: center;
    background: #0d121c;
    border: 1px solid #253247;
    border-radius: 6px;
    padding: 8px 10px;
    font-size: 12px;
  }
  .pending-badge {
    font-size: 10px;
    padding: 2px 7px;
    border-radius: 999px;
    background: #422006;
    color: #fde68a;
    border: 1px solid #d97706;
  }
  .specimen-bar {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 12px;
  }
  .btns {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }
  .btns button,
  .close-btn {
    background: #233046;
    color: #e2e8f0;
    border: 1px solid #3b4b66;
    border-radius: 5px;
    padding: 5px 10px;
    font-size: 11px;
    cursor: pointer;
  }
  .hashes-box {
    background: #0b0f17;
    border: 1px solid #253247;
    border-radius: 6px;
    padding: 8px 10px;
    font-size: 11px;
    display: flex;
    flex-direction: column;
    gap: 3px;
    overflow-wrap: anywhere;
  }
</style>
