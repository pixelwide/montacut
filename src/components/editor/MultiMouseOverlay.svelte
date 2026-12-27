<script lang="ts">
  import { cursorStateAt } from '../../modules/multi-mouse-edit.mjs';

  interface MultiMouseSession {
    id: number;
    startedAt: number;
    finishAt: number;
    durationMs: number;
    plan: Record<string, unknown>;
    category: string;
    label: string;
    status: 'running' | 'completed';
  }

  interface Props {
    session: MultiMouseSession | null;
    showTrail?: boolean;
    clipLabel?: (clipId: string) => string;
    onSkip: () => void;
  }

  let { session, showTrail = true, clipLabel = (clipId: string) => clipId, onSkip }: Props = $props();
  let now = $state<number>(0);
  let raf = 0;
  type CursorState = ReturnType<typeof cursorStateAt>;

  $effect(() => {
    if (!session) {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      return;
    }
    const tick = () => {
      now = performance.now();
      raf = requestAnimationFrame(tick);
    };
    now = performance.now();
    raf = requestAnimationFrame(tick);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    };
  });

  const elapsed = $derived.by<number>(() => {
    if (!session) return 0;
    const total: number = Math.max(1, session.finishAt - session.startedAt);
    const raw: number = (now || session.startedAt) - session.startedAt;
    // 계획보다 작업이 오래 걸리면 목표점에서 대기하고, 작업 완료 시점에 종료한다.
    return Math.max(0, Math.min(total, raw));
  });
  const renderState = $derived<CursorState | null>(
    session ? cursorStateAt(session.plan as never, elapsed) : null
  );
  const overall = $derived.by<number>(() => {
    if (!session || !renderState) return 0;
    const total: number = Math.max(1, session.finishAt - session.startedAt);
    return Math.max(0, Math.min(1, elapsed / total));
  });
  const activeActionCount = $derived<number>(
    renderState ? renderState.actions.filter((a: { active?: boolean; done?: boolean }) => a.active || a.done).length : 0
  );
</script>

{#if session && renderState}
  <div
    class="multi-mouse-overlay"
    class:finished={renderState.finished || overall >= 1}
    data-testid="multi-mouse-overlay"
    data-cursor-count={renderState.cursors.length}
    data-action-count={activeActionCount}
    data-active-count={renderState.activeCount}
    data-category={session.category}
    data-status={session.status}
    data-progress={overall.toFixed(3)}
    data-duration-ms={session.durationMs}
  >
    <svg class="mm-trails" aria-hidden="true">
      {#each renderState.cursors as cursor (cursor.id)}
        {#if cursor.action}
          <line
            x1={cursor.action.from.x}
            y1={cursor.action.from.y}
            x2={cursor.x}
            y2={cursor.y}
            stroke={cursor.color}
            stroke-width="2"
            stroke-dasharray="5 6"
            stroke-linecap="round"
            opacity="0.55"
          />
          <circle cx={cursor.action.to.x} cy={cursor.action.to.y} r="7" fill="none" stroke={cursor.color} stroke-width="1.5" opacity="0.45" />
        {/if}
      {/each}
    </svg>

    {#each renderState.actions as action (action.actionId)}
      <div
        class="mm-action"
        class:active={action.active}
        class:done={action.done}
        style={`left:${action.to.x}px;top:${action.to.y}px;--ac:${action.actionColor};--label-dy:${action.actionIndex % 2 === 0 ? 18 : -28}px;opacity:${action.active ? 1 : action.done ? Math.max(0.2, 1 - overall * 0.35) : 0.35}`}
        data-testid={`multi-mouse-action-${action.actionId}`}
        data-kind={action.kind}
        data-clip-id={action.clipId ?? ''}
      >
        <span class="mm-ring" class:pulse={action.active}></span>
        <span class="mm-action-label">{action.label}{action.clipId ? ` · ${clipLabel(action.clipId)}` : ''}</span>
      </div>
    {/each}

    {#each renderState.cursors as cursor (cursor.id)}
      <div
        class="mm-cursor"
        class:done={cursor.phase === 'done'}
        style={`transform:translate(${cursor.x}px,${cursor.y}px);--c:${cursor.color}`}
        data-testid={`multi-mouse-cursor-${cursor.index}`}
        data-phase={cursor.phase}
      >
        {#if showTrail && cursor.action}
          <span
            class="mm-click-ripple"
            class:pulse={cursor.progress > 0.72}
            style={`left:${cursor.action.to.x - cursor.x}px;top:${cursor.action.to.y - cursor.y}px;--ac:${cursor.action.actionColor}`}
          ></span>
        {/if}
        <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
          <path d="M4 2 L20 12 L12 14 L9 22 Z" fill="var(--c)" stroke="#0b1220" stroke-width="1.2" />
        </svg>
        <span class="mm-cursor-label">
          {cursor.label}{cursor.action ? ` · ${cursor.action.label}` : ''}
        </span>
      </div>
    {/each}

    <div class="mm-badge" data-testid="multi-mouse-badge" role="status" aria-live="polite">
      <span class="mm-dot"></span>
      <span class="mm-badge-text">
        다중 마우스 편집 · {session.category === 'ai' ? 'AI' : session.category === 'batch' ? '일괄' : '편집'}
        · {renderState.cursors.length}개 커서 · {session.label}
      </span>
      <button
        type="button"
        class="mm-skip"
        data-testid="multi-mouse-skip-btn"
        onclick={onSkip}
        title="다중 마우스 효과를 지금 건너뛰기"
      >건너뛰기</button>
    </div>
  </div>
{/if}

<style>
  .multi-mouse-overlay {
    position: fixed;
    inset: 0;
    pointer-events: none;
    z-index: 58;
    overflow: hidden;
    transition: opacity 0.14s ease;
  }
  .multi-mouse-overlay.finished {
    opacity: 0.72;
  }
  .mm-trails {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .mm-cursor {
    position: absolute;
    left: 0;
    top: 0;
    display: flex;
    align-items: flex-start;
    gap: 4px;
    will-change: transform;
    filter: drop-shadow(0 2px 5px rgba(0, 0, 0, 0.45));
  }
  .mm-cursor.done svg {
    opacity: 0.78;
  }
  .mm-cursor-label {
    margin-top: 10px;
    background: var(--c, #4f8cff);
    color: #08111f;
    font-size: 10px;
    font-weight: 800;
    line-height: 1.2;
    padding: 2px 7px;
    border-radius: 999px;
    white-space: nowrap;
    max-width: 240px;
    overflow: hidden;
    text-overflow: ellipsis;
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
  }
  .mm-action {
    position: absolute;
    transform: translate(-50%, -50%);
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
  }
  .mm-ring {
    width: 26px;
    height: 26px;
    border-radius: 50%;
    border: 2px solid var(--ac, #fb7185);
    box-shadow: 0 0 12px color-mix(in srgb, var(--ac, #fb7185) 55%, transparent);
    box-sizing: border-box;
  }
  .mm-ring.pulse {
    animation: mm-pulse 0.7s ease-out infinite;
  }
  .mm-action-label {
    position: absolute;
    top: var(--label-dy, 18px);
    left: 50%;
    transform: translateX(-50%);
    background: rgba(10, 16, 27, 0.92);
    color: #f1f5f9;
    border: 1px solid var(--ac, #fb7185);
    font-size: 10px;
    font-weight: 700;
    padding: 2px 7px;
    border-radius: 6px;
    white-space: nowrap;
  }
  .mm-click-ripple {
    position: absolute;
    width: 18px;
    height: 18px;
    margin-left: 2px;
    margin-top: 2px;
    border-radius: 50%;
    border: 2px solid var(--ac, #fb7185);
    opacity: 0;
    pointer-events: none;
  }
  .mm-click-ripple.pulse {
    animation: mm-ripple 0.55s ease-out infinite;
  }
  .mm-badge {
    position: absolute;
    left: 50%;
    bottom: 58px;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 8px;
    background: rgba(9, 14, 24, 0.92);
    color: #e2e8f0;
    border: 1px solid var(--mc-tungsten-amber, #f2a33c);
    border-radius: 999px;
    padding: 4px 6px 4px 11px;
    font-size: 11px;
    font-weight: 700;
    box-shadow: 0 6px 22px rgba(0, 0, 0, 0.4);
    pointer-events: auto;
  }
  .mm-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--mc-tungsten-amber, #f2a33c);
    box-shadow: 0 0 8px var(--mc-tungsten-amber, #f2a33c);
  }
  .mm-badge-text {
    white-space: nowrap;
    max-width: 52vw;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .mm-skip {
    border: 1px solid rgba(226, 232, 240, 0.35);
    background: rgba(30, 41, 59, 0.9);
    color: #f8fafc;
    border-radius: 999px;
    font-size: 10px;
    font-weight: 700;
    padding: 3px 9px;
    cursor: pointer;
  }
  .mm-skip:hover {
    background: rgba(51, 65, 85, 0.95);
  }
  @keyframes mm-pulse {
    0% { transform: scale(0.86); opacity: 1; }
    100% { transform: scale(1.55); opacity: 0.15; }
  }
  @keyframes mm-ripple {
    0% { transform: scale(0.4); opacity: 0.85; }
    100% { transform: scale(2.1); opacity: 0; }
  }
  @media (prefers-reduced-motion: reduce) {
    .mm-ring.pulse,
    .mm-click-ripple.pulse {
      animation: none;
    }
  }
</style>
