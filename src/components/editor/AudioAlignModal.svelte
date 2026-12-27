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
    clipLabel?: (clipId: string) => string;
    onClose: () => void;
  }
  let {
    open,
    plan,
    busy,
    error,
    onMainTrackChange,
    onApply,
    onUndo,
    canUndo,
    clipLabel = (clipId: string) => clipId,
    onClose,
  }: Props = $props();

  function friendlyAlignError(message: string | null): string {
    if (!message) return '';
    return message.replace(/^\s*\/api\/[^\s:]+\s*\(\d+\)\s*:\s*/, '');
  }
</script>

{#if open}
  <div class="backdrop" role="presentation">
    <div class="modal" role="dialog" aria-modal="true" aria-label="사운드 위치 정렬 미리보기" data-testid="audio-align-modal">
      <header>
        <div class="title-wrap">
          <span class="eyebrow">SOUND ALIGN</span>
          <h3>사운드 위치 정렬</h3>
        </div>
        <button type="button" class="icon-btn" onclick={onClose} aria-label="닫기">×</button>
      </header>
      {#if busy}
        <p role="status">원곡과 대조 중…</p>
      {:else if error}
        <p class="err" role="alert" data-testid="audio-align-error">{friendlyAlignError(error)}</p>
      {:else if plan}
        <p class="summary" role="status">
          배치 {plan.assignments.length}개 · 새 트랙 {plan.trackCount}개 · 미배치 {plan.unplaced.length}개
        </p>
        {#if plan.trackCount > 1}
          <label class="main-track-label">메인 트랙
            <select value={plan.mainTrackIndex} onchange={(e) => onMainTrackChange(Number(e.currentTarget.value))} data-testid="audio-align-main-track">
              {#each Array.from({ length: plan.trackCount }, (_, i) => i) as i}
                <option value={i}>트랙 {i + 1}</option>
              {/each}
            </select>
          </label>
        {/if}
        <ul class="rows">
          {#each plan.assignments as a (a.clipId)}
            <li>{clipLabel(a.clipId)} → {a.startSec.toFixed(2)}초 ({a.startFrame}f) · 트랙 {a.trackIndex + 1}{a.isMainTrack ? ' (메인)' : ''} · 점수 {a.score.toFixed(3)}</li>
          {/each}
          {#each plan.unplaced as u (u.clipId)}
            <li class="unplaced">{clipLabel(u.clipId)} 미배치 — {u.reason}
              {#if u.candidates.length}후보 {u.candidates.map((c) => `${c.startSec.toFixed(2)}초(${c.score.toFixed(3)})`).join(', ')}{/if}
            </li>
          {/each}
        </ul>
        <footer>
          <button type="button" class="secondary-btn" disabled={!canUndo} onclick={onUndo} data-testid="audio-align-undo">되돌리기</button>
          <button type="button" class="secondary-btn" onclick={onClose}>취소</button>
          <button type="button" class="primary-btn" disabled={plan.assignments.length === 0} onclick={onApply} data-testid="audio-align-apply">
            {plan.assignments.length ? '이대로 적용' : '적용할 배치가 없습니다'}
          </button>
        </footer>
      {/if}
    </div>
  </div>
{/if}

<style>
  .backdrop {
    position: fixed; inset: 0;
    background: rgba(4, 6, 9, 0.72);
    backdrop-filter: blur(3px);
    display: grid; place-items: center; padding: 20px; z-index: 60;
  }
  .modal {
    background: var(--mc-neutral-900, #101317);
    color: var(--mc-text, #e9edf2);
    border: 1px solid var(--mc-border, #2e3641);
    border-radius: var(--mc-radius-lg, 14px);
    box-shadow: var(--mc-shadow-modal, 0 24px 64px rgba(0, 0, 0, 0.55));
    padding: 16px 18px;
    width: min(560px, 92vw);
    max-height: 84vh;
    overflow: auto;
  }
  header { display: flex; justify-content: space-between; align-items: center; gap: 12px; border-bottom: 1px solid var(--mc-border, #2e3641); padding-bottom: 10px; margin-bottom: 10px; }
  .title-wrap { display: grid; gap: 2px; }
  .eyebrow { font-size: 10px; letter-spacing: 0.14em; color: var(--mc-tungsten-amber, #f2a33c); font-weight: 700; }
  h3 { margin: 0; font-size: 15px; }
  .icon-btn { width: 28px; height: 28px; padding: 0; line-height: 1; }
  .summary { font-size: 12px; color: var(--mc-tungsten-amber, #f2a33c); background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14)); border: 1px solid var(--mc-tungsten-amber-border, rgba(242, 163, 60, 0.45)); border-radius: var(--mc-radius-sm, 6px); padding: 7px 9px; margin: 0 0 10px; }
  .main-track-label { display: flex; align-items: center; gap: 8px; font-size: 12px; margin-bottom: 8px; }
  select { background: var(--mc-neutral-950, #0a0c0f); color: var(--mc-text, #e9edf2); border: 1px solid var(--mc-border-strong, #3d4856); border-radius: var(--mc-radius-sm, 6px); padding: 5px 8px; font-size: 12px; }
  .rows { font-size: 12px; line-height: 1.7; padding-left: 18px; margin: 8px 0; }
  .unplaced { color: var(--mc-tungsten-amber, #f2a33c); }
  .err { color: var(--mc-danger, #ef6b6b); font-size: 12px; }
  footer { display: flex; gap: 8px; justify-content: flex-end; margin-top: 12px; border-top: 1px solid var(--mc-border, #2e3641); padding-top: 12px; }
  button {
    border-radius: var(--mc-radius-sm, 6px);
    padding: 7px 13px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    border: 1px solid var(--mc-border-strong, #3d4856);
    background: var(--mc-neutral-800, #1b2027);
    color: var(--mc-text, #e9edf2);
  }
  button:hover { background: var(--mc-neutral-700, #252c35); }
  .primary-btn {
    background: var(--mc-tungsten-amber, #f2a33c);
    border-color: var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-neutral-950, #0a0c0f);
    font-weight: 700;
  }
  .primary-btn:hover { background: var(--mc-tungsten-amber-hover, #ffb956); border-color: var(--mc-tungsten-amber-hover, #ffb956); }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
</style>
