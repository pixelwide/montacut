<script lang="ts">
  import type { AlignPlan } from '../../lib/editor/audioAlign';
  interface Props {
    open: boolean;
    plan: AlignPlan | null;
    busy: boolean;
    error: string | null;
    onMainTrackChange: (index: number) => void;
    onApply: () => void;
    onUndo: () => void;
    canUndo: boolean;
    onClose: () => void;
  }
  let { open, plan, busy, error, onMainTrackChange, onApply, onUndo, canUndo, onClose }: Props = $props();

  function friendlyAlignError(message: string | null): string {
    if (!message) return '';
    return message.replace(/^\s*\/api\/[^\s:]+\s*\(\d+\)\s*:\s*/, '');
  }
</script>

{#if open}
  <div class="backdrop" role="presentation">
    <div class="modal" role="dialog" aria-modal="true" aria-label="사운드 위치 정렬 미리보기" data-testid="audio-align-modal">
      <header>
        <h3>사운드 위치 정렬</h3>
        <button type="button" onclick={onClose} aria-label="닫기">×</button>
      </header>
      {#if busy}
        <p role="status">원곡과 대조 중…</p>
      {:else if error}
        <p class="err" role="alert" data-testid="audio-align-error">{friendlyAlignError(error)}</p>
      {:else if plan}
        <p role="status">
          배치 {plan.assignments.length}개 · 새 트랙 {plan.trackCount}개 · 미배치 {plan.unplaced.length}개
        </p>
        {#if plan.trackCount > 1}
          <label>메인 트랙
            <select value={plan.mainTrackIndex} onchange={(e) => onMainTrackChange(Number(e.currentTarget.value))} data-testid="audio-align-main-track">
              {#each Array.from({ length: plan.trackCount }, (_, i) => i) as i}
                <option value={i}>트랙 {i + 1}</option>
              {/each}
            </select>
          </label>
        {/if}
        <ul class="rows">
          {#each plan.assignments as a (a.clipId)}
            <li>{a.clipId} → {a.startSec.toFixed(2)}초 ({a.startFrame}f) · 트랙 {a.trackIndex + 1}{a.isMainTrack ? ' (메인)' : ''} · 점수 {a.score.toFixed(3)}</li>
          {/each}
          {#each plan.unplaced as u (u.clipId)}
            <li class="unplaced">{u.clipId} 미배치 — {u.reason}
              {#if u.candidates.length}후보 {u.candidates.map((c) => `${c.startSec.toFixed(2)}초(${c.score.toFixed(3)})`).join(', ')}{/if}
            </li>
          {/each}
        </ul>
        <footer>
          <button type="button" disabled={!canUndo} onclick={onUndo} data-testid="audio-align-undo">되돌리기</button>
          <button type="button" onclick={onClose}>취소</button>
          <button type="button" class="primary" disabled={plan.assignments.length === 0} onclick={onApply} data-testid="audio-align-apply">
            {plan.assignments.length ? '이대로 적용' : '적용할 배치가 없습니다'}
          </button>
        </footer>
      {/if}
    </div>
  </div>
{/if}

<style>
  .backdrop { position: fixed; inset: 0; background: rgba(0,0,0,.45); display: grid; place-items: center; z-index: 60; }
  .modal { background: #1c1f26; color: #e8eaf0; border-radius: 12px; padding: 16px; width: min(560px, 92vw); max-height: 84vh; overflow: auto; }
  header { display: flex; justify-content: space-between; align-items: center; }
  .rows { font-size: 13px; line-height: 1.7; padding-left: 18px; }
  .unplaced { color: #ffb86b; }
  .err { color: #ff8a8a; }
  footer { display: flex; gap: 8px; justify-content: flex-end; margin-top: 12px; }
  button { border-radius: 8px; padding: 6px 12px; cursor: pointer; }
  .primary { background: #4f7cff; color: #fff; border: 0; }
  button:disabled { opacity: .45; cursor: not-allowed; }
</style>
