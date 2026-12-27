<script lang="ts">
  import { aiCursorCycle, planCursorsFromEvents, type AiWorkEvent } from '../../lib/editor/aiLive';
  interface Props {
    mode: 'live' | 'background';
    cursorCount: number;
    speed: number;
    events?: AiWorkEvent[];
    clipLabel?: (clipId: string) => string;
  }
  let { mode, cursorCount, speed, events = [], clipLabel = (clipId: string) => clipId }: Props = $props();
  let step = $state(0);
  $effect(() => {
    if (mode !== 'live') return;
    const ms = Math.max(300, 1600 / Math.max(0.25, speed));
    const t = setInterval(() => { step += 1; }, ms);
    return () => clearInterval(t);
  });
  const cursors = $derived(events.length > 0 ? planCursorsFromEvents(events, cursorCount) : aiCursorCycle(step, cursorCount));
  const lastEvent = $derived(events.length > 0 ? events[events.length - 1] : null);
</script>

{#if mode === 'live'}
  <div class="ai-live" data-testid="ai-live-overlay" aria-hidden="true">
    {#each cursors as cursor (cursor.id)}
      <div class="ai-cursor" style="left:{cursor.xPct}%;top:{cursor.yPct}%;--c:{cursor.color}">
        <svg viewBox="0 0 24 24" width="20" height="20"><path d="M4 2 L20 12 L12 14 L9 22 Z" fill="var(--c)" stroke="#0f172a" /></svg>
        <span>{cursor.label}</span>
      </div>
    {/each}
    <div class="ai-live-badge" data-testid="ai-live-badge">
      AI 작업 실시간 보기{lastEvent ? ` · ${lastEvent.label}${lastEvent.clipId ? ` (${clipLabel(lastEvent.clipId)})` : ''} · 이벤트 ${events.length}건` : ' · 녹화/내보내기 가능'}
    </div>
  </div>
{/if}

<style>
  .ai-live { position: fixed; inset: 0; pointer-events: none; z-index: 60; }
  .ai-cursor { position: absolute; display: flex; align-items: center; gap: 3px; transform: translate(-2px,-2px); transition: left .9s ease, top .9s ease; }
  .ai-cursor span { background: var(--c); color: #0f172a; font-size: 10px; font-weight: 700; padding: 1px 6px; border-radius: 999px; }
  .ai-live-badge { position: absolute; left: 12px; bottom: 12px; background: rgba(15,23,42,.85); color: #e2e8f0; font-size: 11px; padding: 4px 9px; border-radius: 999px; border: 1px solid var(--mc-tungsten-amber, #f2a33c); }
</style>
