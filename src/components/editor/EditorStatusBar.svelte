<script lang="ts">
  import { formatTimecode, fpsToFloat } from '../../lib/editor/timelineMath';
  import { formatRangeLabel, type RangeFrames } from '../../lib/editor/rangeSelection';
  import type { JsonProject } from '../../lib/editor/types';

  interface Props {
    project: JsonProject;
    playheadFrame: number;
    selectedClipIds: string[];
    rangeSelection: RangeFrames | null;
    rangeClipboardAvailable?: boolean;
    onRangeChange: (range: RangeFrames | null) => void;
    onRangeAction: (action: string, payload?: unknown) => void;
    onSplitAtPlayhead?: () => void;
    onDeleteRipple?: () => void;
  }

  let {
    project,
    playheadFrame,
    selectedClipIds,
    rangeSelection,
    rangeClipboardAvailable = false,
    onRangeChange,
    onRangeAction,
    onSplitAtPlayhead,
    onDeleteRipple,
  }: Props = $props();

  let rangeSpeed = $state(1);
  let rangeVolumeDb = $state(0);
  let rangeStyle = $state('필름');
  const rangeStyleStrength = 0.7;

  const fps = $derived(project.timeline.sequence.fps);
  const fpsVal = $derived(Math.max(1, fpsToFloat(fps)));
  const selectedClips = $derived(
    project.timeline.clips.filter((clip) => selectedClipIds.includes(clip.clip_id))
  );
  const selectedDurationFrames = $derived(
    selectedClips.reduce(
      (sum, clip) => sum + Math.max(0, clip.tl_range.end.num - clip.tl_range.start.num),
      0
    )
  );
  const clipSummary = $derived.by(() => {
    if (selectedClips.length === 0) return '';
    const duration = `${selectedDurationFrames}f · ${(selectedDurationFrames / fpsVal).toFixed(2)}s`;
    if (selectedClips.length === 1) return `${selectedClips[0].clip_id} · ${duration}`;
    return `${selectedClips[0].clip_id} 외 ${selectedClips.length - 1}개 · ${duration}`;
  });
  const canSplitAtPlayhead = $derived(
    project.timeline.clips.some(
      (clip) => clip.tl_range.start.num < playheadFrame && playheadFrame < clip.tl_range.end.num
    )
  );
  const canDeleteSelectedClip = $derived(selectedClips.length > 0);
</script>

<footer
  class="editor-status-bar"
  class:active-range={rangeSelection !== null}
  data-testid="editor-status-bar"
  data-has-range={rangeSelection ? 'true' : 'false'}
>
  <div
    class="status-selection"
    data-testid="selection-status"
    role="status"
    aria-live="polite"
    aria-atomic="true"
  >
    {#if rangeSelection}
      <span class="status-pill range">구간</span>
      <span class="status-value range" data-testid="range-summary">
        {formatRangeLabel(rangeSelection, fps)}
      </span>
    {/if}
    {#if selectedClips.length > 0}
      <span class="status-pill clip">클립</span>
      <span
        class="status-count"
        data-testid="status-selected-count"
        data-count={selectedClips.length}
        title={`선택 클립 ${selectedClips.length}개`}
      >{selectedClips.length}개 선택</span>
      <span class="status-value clip" data-testid="status-clip-summary" title={clipSummary}>
        {clipSummary}
      </span>
    {/if}
    {#if !rangeSelection && selectedClips.length === 0}
      <span class="status-pill idle">선택 없음</span>
      <span class="status-value idle" data-testid="status-idle-summary">
        F:{playheadFrame} · {formatTimecode(playheadFrame, fps)}
      </span>
    {/if}
  </div>

  <div
    class="status-actions range-bar"
    data-testid="range-toolbar"
    data-active={rangeSelection ? 'true' : 'false'}
    role="toolbar"
    aria-label="선택 편집 동작"
  >
    {#if rangeSelection}
      <div class="tool-group">
        <button
          type="button"
          class="tbtn"
          data-testid="range-split-btn"
          onclick={() => onRangeAction('split')}
        >분할</button>
        <button
          type="button"
          class="tbtn"
          data-testid="range-delete-btn"
          onclick={() => onRangeAction('delete', { ripple: false })}
        >삭제(갭)</button>
        <button
          type="button"
          class="tbtn"
          data-testid="range-ripple-delete-btn"
          onclick={() => onRangeAction('delete', { ripple: true })}
        >리플 삭제</button>
        <button
          type="button"
          class="tbtn"
          data-testid="range-copy-btn"
          onclick={() => onRangeAction('copy')}
        >복사</button>
        <button
          type="button"
          class="tbtn"
          data-testid="range-paste-btn"
          disabled={!rangeClipboardAvailable}
          onclick={() => onRangeAction('paste')}
        >붙여넣기</button>
      </div>
      <span class="tool-divider" aria-hidden="true"></span>
      <div class="tool-group">
        <label class="range-field">속도
          <input
            type="number"
            min="0.1"
            max="8"
            step="0.05"
            bind:value={rangeSpeed}
            data-testid="range-speed-input"
          />
        </label>
        <button
          type="button"
          class="tbtn"
          data-testid="range-speed-apply-btn"
          onclick={() => onRangeAction('batch', { speed: rangeSpeed, speed_ripple: true })}
        >속도 적용</button>
        <label class="range-field">볼륨(dB)
          <input
            type="number"
            min="-60"
            max="24"
            step="0.5"
            bind:value={rangeVolumeDb}
            data-testid="range-volume-input"
          />
        </label>
        <button
          type="button"
          class="tbtn"
          data-testid="range-volume-apply-btn"
          onclick={() =>
            onRangeAction('batch', { volume_milli_db: Math.round(rangeVolumeDb * 1000) })}
        >볼륨 적용</button>
        <label class="range-field">스타일
          <select bind:value={rangeStyle} data-testid="range-style-select">
            <option value="필름">필름</option>
            <option value="90년대">90년대</option>
            <option value="빈티지">빈티지</option>
            <option value="흑백">흑백</option>
            <option value="네온">네온</option>
            <option value="없음">없음</option>
          </select>
        </label>
        <button
          type="button"
          class="tbtn"
          data-testid="range-style-apply-btn"
          onclick={() =>
            onRangeAction('batch', { style: rangeStyle, style_strength: rangeStyleStrength })}
        >스타일 적용</button>
      </div>
      <span class="tool-divider" aria-hidden="true"></span>
      <div class="tool-group">
        <button
          type="button"
          class="tbtn primary"
          data-testid="range-export-btn"
          onclick={() => onRangeAction('export')}
        >구간 출력</button>
        <button
          type="button"
          class="tbtn"
          data-testid="range-clear-btn"
          onclick={() => onRangeChange(null)}
        >해제</button>
      </div>
    {:else}
      <div class="tool-group">
        <button
          type="button"
          class="tbtn"
          data-testid="status-split-btn"
          disabled={!canSplitAtPlayhead}
          onclick={() => onSplitAtPlayhead?.()}
        >플레이헤드 분할</button>
        <button
          type="button"
          class="tbtn"
          data-testid="status-ripple-delete-btn"
          disabled={!canDeleteSelectedClip}
          onclick={() => onDeleteRipple?.()}
        >클립 리플 삭제</button>
      </div>
      <span class="tool-divider" aria-hidden="true"></span>
      <span class="status-hint" data-testid="status-action-hint">
        구간을 드래그하면 구간 편집 동작이 여기에 표시됩니다
      </span>
    {/if}
  </div>
</footer>

<style>
  .editor-status-bar {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: 10px;
    height: 46px;
    min-height: 46px;
    max-height: 46px;
    box-sizing: border-box;
    padding: 0 10px;
    background: var(--mc-neutral-850, #15191e);
    border-top: 1px solid var(--mc-border, #2e3641);
    color: var(--mc-text, #e9edf2);
    overflow: hidden;
  }
  .editor-status-bar.active-range {
    background: #101a29;
    border-top-color: var(--mc-tungsten-amber, #f2a33c);
  }
  .status-selection {
    flex: 0 1 auto;
    min-width: 0;
    max-width: 50%;
    display: flex;
    align-items: center;
    gap: 6px;
    overflow: hidden;
    white-space: nowrap;
  }
  .status-count {
    flex: 0 0 auto;
    font-size: 10px;
    font-weight: 700;
    color: var(--mc-tungsten-amber, #f2a33c);
    background: rgba(242, 163, 60, 0.14);
    border: 1px solid rgba(242, 163, 60, 0.45);
    border-radius: 999px;
    padding: 1px 6px;
    white-space: nowrap;
  }
  .status-pill {
    flex: 0 0 auto;
    font-size: 10px;
    font-weight: 700;
    padding: 2px 6px;
    border-radius: 999px;
    border: 1px solid var(--mc-border-strong, #3d4856);
    background: var(--mc-neutral-800, #1b2027);
    color: var(--mc-text-muted, #9aa5b1);
  }
  .status-pill.range {
    background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14));
    border-color: var(--mc-tungsten-amber-border, rgba(242, 163, 60, 0.45));
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .status-pill.clip {
    background: var(--mc-track-video-soft, rgba(99, 102, 241, 0.12));
    border-color: var(--mc-track-video-border, #6366f1);
    color: #c7d2fe;
  }
  .status-value {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 11px;
    color: var(--mc-text-muted, #9aa5b1);
  }
  .status-value.range {
    flex: 0 1 auto;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-weight: 600;
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .status-value.clip {
    flex: 0 1 auto;
    color: #cbd5e1;
  }
  .status-value.idle {
    color: var(--mc-text-dim, #6f7a87);
  }
  .status-actions {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: nowrap;
    height: 100%;
    box-sizing: border-box;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: none;
    font-size: 11px;
  }
  .status-actions::-webkit-scrollbar {
    display: none;
  }
  .status-actions > .tool-group {
    flex: 0 0 auto;
  }
  .tool-group {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .tool-divider {
    flex: none;
    width: 1px;
    height: 18px;
    background: var(--mc-border, #2e3641);
  }
  .status-hint {
    flex: 0 0 auto;
    font-size: 10px;
    color: var(--mc-text-dim, #6f7a87);
    white-space: nowrap;
  }
  .range-field {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--mc-tungsten-amber, #f2a33c);
    white-space: nowrap;
  }
  .range-field input,
  .range-field select {
    width: 64px;
    background: #0b1220;
    color: #e2e8f0;
    border: 1px solid #2e4a6b;
    border-radius: 4px;
    padding: 2px 4px;
    font-size: 11px;
  }
  .tbtn {
    background: var(--mc-neutral-800, #1b2027);
    color: var(--mc-text, #e9edf2);
    border: 1px solid var(--mc-border-strong, #3d4856);
    border-radius: var(--mc-radius-sm, 6px);
    padding: 3px 8px;
    font-size: 11px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    white-space: nowrap;
  }
  .tbtn:hover:not(:disabled) {
    background: var(--mc-neutral-700, #252c35);
  }
  .tbtn.primary {
    background: var(--mc-tungsten-amber, #f2a33c);
    border-color: var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-neutral-950, #0a0c0f);
    font-weight: 700;
  }
  .tbtn.primary:hover:not(:disabled) {
    background: var(--mc-tungsten-amber-hover, #ffb956);
    border-color: var(--mc-tungsten-amber-hover, #ffb956);
  }
  .tbtn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  @media (max-width: 1100px) {
    .editor-status-bar {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: 20px minmax(0, 1fr);
      height: 86px;
      min-height: 86px;
      max-height: 86px;
      padding: 4px 8px;
      gap: 4px;
      align-items: center;
    }
    .status-selection {
      max-width: 100%;
      min-height: 20px;
    }
    .status-actions {
      height: auto;
      min-height: 0;
      flex-wrap: wrap;
      align-content: center;
      row-gap: 4px;
      gap: 5px;
      overflow-x: hidden;
      overflow-y: hidden;
    }
    .tool-group {
      gap: 4px;
    }
    .tbtn {
      padding: 2px 6px;
    }
    .range-field {
      gap: 3px;
    }
    .range-field input,
    .range-field select {
      width: 52px;
      padding: 1px 3px;
    }
    .status-hint {
      display: none;
    }
    .tool-divider {
      height: 16px;
    }
  }
  @media (max-width: 760px) {
    .editor-status-bar {
      height: auto;
      min-height: 46px;
      max-height: none;
      grid-template-rows: auto auto;
    }
    .status-actions {
      flex-wrap: wrap;
      overflow-x: visible;
      overflow-y: visible;
    }
  }
</style>
