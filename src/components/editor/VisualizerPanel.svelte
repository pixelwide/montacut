<script lang="ts">
  import {
    VISUALIZER_STYLES,
    normalizeVisualizerOptions,
    summarizeVisualizerSequence,
  } from '../../modules/sound-visualizer.mjs';

  interface Props {
    settings: { enabled: boolean; options: Record<string, any> };
    sequence?: any | null;
    analysisStatus?: 'idle' | 'loading' | 'ready' | 'error';
    analysisText?: string;
    renderBusy?: boolean;
    renderStatus?: string;
    onSettingsChange?: (next: { enabled: boolean; options: Record<string, any> }) => void;
    onRender?: () => void;
  }

  let {
    settings,
    sequence = null,
    analysisStatus = 'idle',
    analysisText = '',
    renderBusy = false,
    renderStatus = '',
    onSettingsChange = () => {},
    onRender = () => {},
  }: Props = $props();

  const opts = $derived(normalizeVisualizerOptions(settings.options));
  const summary = $derived(sequence ? summarizeVisualizerSequence(sequence) : null);
  const rectPct = $derived({
    x: Math.round(opts.rect.x * 100),
    y: Math.round(opts.rect.y * 100),
    w: Math.round(opts.rect.w * 100),
    h: Math.round(opts.rect.h * 100),
  });

  function patch(patchObj: Record<string, any>) {
    onSettingsChange({
      enabled: settings.enabled,
      options: { ...opts, ...patchObj },
    });
  }
  function patchRect(patchObj: Record<string, any>) {
    patch({ rect: { ...opts.rect, ...patchObj } });
  }
  function setEnabled(enabled: boolean) {
    onSettingsChange({ enabled, options: opts });
  }
  function num(e: Event, fallback: number): number {
    const v = Number((e.currentTarget as HTMLInputElement).value);
    return Number.isFinite(v) ? v : fallback;
  }
</script>

<section class="card visualizer-panel" data-testid="visualizer-panel">
  <div class="row-head">
    <h4>사운드 비주얼라이저</h4>
    <label class="chk-row vis-toggle">
      <input
        type="checkbox"
        checked={settings.enabled}
        onchange={(e) => setEnabled((e.currentTarget as HTMLInputElement).checked)}
        data-testid="visualizer-enabled"
      />
      미리보기 표시
    </label>
  </div>

  <div class="vis-style-grid" role="group" aria-label="비주얼라이저 스타일">
    {#each VISUALIZER_STYLES as style (style.id)}
      <button
        type="button"
        class="vis-style-btn"
        class:active={opts.style === style.id}
        aria-pressed={opts.style === style.id}
        data-testid={`visualizer-style-${style.id}`}
        title={style.description}
        onclick={() => patch({ style: style.id })}
      >
        <span class="vis-style-name">{style.labelKo}</span>
      </button>
    {/each}
  </div>

  <div class="vis-grid">
    <label class="beat-field">
      바 개수 <strong>{opts.barCount}</strong>
      <input
        type="range"
        min="8"
        max="128"
        step="4"
        value={opts.barCount}
        oninput={(e) => patch({ barCount: Math.round(num(e, 48)) })}
        data-testid="visualizer-bar-count"
      />
    </label>
    <label class="beat-field">
      반응 속도 <strong>{opts.reactionSpeed.toFixed(2)}×</strong>
      <input
        type="range"
        min="0.25"
        max="4"
        step="0.05"
        value={opts.reactionSpeed}
        oninput={(e) => patch({ reactionSpeed: num(e, 1) })}
        data-testid="visualizer-reaction-speed"
      />
    </label>
    <label class="beat-field">
      감도 <strong>{opts.sensitivity.toFixed(2)}×</strong>
      <input
        type="range"
        min="0.25"
        max="4"
        step="0.05"
        value={opts.sensitivity}
        oninput={(e) => patch({ sensitivity: num(e, 1) })}
        data-testid="visualizer-sensitivity"
      />
    </label>
    <label class="beat-field">
      발광 <strong>{Math.round(opts.glow * 100)}%</strong>
      <input
        type="range"
        min="0"
        max="1"
        step="0.05"
        value={opts.glow}
        oninput={(e) => patch({ glow: num(e, 0.5) })}
        data-testid="visualizer-glow"
      />
    </label>
  </div>

  <div class="vis-colors">
    <label>
      주 색상
      <input
        type="color"
        value={opts.primaryColor.length === 4 ? `#${opts.primaryColor[1]}${opts.primaryColor[1]}${opts.primaryColor[2]}${opts.primaryColor[2]}${opts.primaryColor[3]}${opts.primaryColor[3]}` : opts.primaryColor.slice(0, 7)}
        oninput={(e) => patch({ primaryColor: (e.currentTarget as HTMLInputElement).value })}
        data-testid="visualizer-primary-color"
      />
    </label>
    <label>
      보조 색상
      <input
        type="color"
        value={opts.secondaryColor.slice(0, 7)}
        oninput={(e) => patch({ secondaryColor: (e.currentTarget as HTMLInputElement).value })}
        data-testid="visualizer-secondary-color"
      />
    </label>
    <label>
      피크 색상
      <input
        type="color"
        value={opts.peakColor.slice(0, 7)}
        oninput={(e) => patch({ peakColor: (e.currentTarget as HTMLInputElement).value })}
        data-testid="visualizer-peak-color"
      />
    </label>
  </div>

  <label class="chk-row">
    <input
      type="checkbox"
      checked={opts.peakHold}
      onchange={(e) => patch({ peakHold: (e.currentTarget as HTMLInputElement).checked })}
      data-testid="visualizer-peak-hold"
    />
    피크 홀드 <strong>{opts.peakHoldMs}ms</strong>
  </label>
  <input
    type="range"
    min="0"
    max="3000"
    step="50"
    value={opts.peakHoldMs}
    disabled={!opts.peakHold}
    oninput={(e) => patch({ peakHoldMs: Math.round(num(e, 700)) })}
    data-testid="visualizer-peak-hold-ms"
  />

  <div class="vis-rect-grid">
    <label class="beat-field">
      X <strong>{rectPct.x}%</strong>
      <input type="range" min="0" max="100" step="1" value={rectPct.x} oninput={(e) => patchRect({ x: num(e, 14) / 100 })} data-testid="visualizer-rect-x" />
    </label>
    <label class="beat-field">
      Y <strong>{rectPct.y}%</strong>
      <input type="range" min="0" max="100" step="1" value={rectPct.y} oninput={(e) => patchRect({ y: num(e, 62) / 100 })} data-testid="visualizer-rect-y" />
    </label>
    <label class="beat-field">
      너비 <strong>{rectPct.w}%</strong>
      <input type="range" min="4" max="100" step="1" value={rectPct.w} oninput={(e) => patchRect({ w: num(e, 72) / 100 })} data-testid="visualizer-rect-w" />
    </label>
    <label class="beat-field">
      높이 <strong>{rectPct.h}%</strong>
      <input type="range" min="4" max="100" step="1" value={rectPct.h} oninput={(e) => patchRect({ h: num(e, 26) / 100 })} data-testid="visualizer-rect-h" />
    </label>
  </div>

  <div class="beat-hint">
    미리보기 화면에서 비주얼라이저를 마우스로 끌어 이동하고, 모서리 핸들로 크기를 조절할 수 있습니다.
  </div>

  <div class="beat-summary" data-testid="visualizer-analysis-summary">
    {#if analysisStatus === 'loading'}
      <div>오디오 분석 중…</div>
    {:else if analysisStatus === 'error'}
      <div class="vis-error">{analysisText || '분석 실패'}</div>
    {:else if summary && summary.ok}
      <div><strong>{summary.text}</strong></div>
      <div>에너지 피크 {Math.round((summary.peakEnergy ?? 0) * 100)}% · 최대 바 {Math.round((summary.maxBar ?? 0) * 100)}%</div>
    {:else}
      <div>{analysisText || '미리보기를 켜면 p62 FFT 분석을 공유합니다.'}</div>
    {/if}
  </div>

  <div class="btn-row beat-actions">
    <button
      type="button"
      class="btn primary"
      disabled={renderBusy}
      onclick={onRender}
      data-testid="visualizer-render-btn"
    >
      {renderBusy ? '투명 클립 생성 중…' : '투명 클립 생성 · 타임라인에 얹기'}
    </button>
  </div>
  {#if renderStatus}
    <div class="beat-status vis-render-status" data-testid="visualizer-render-status">{renderStatus}</div>
  {/if}
</section>

<style>
  .visualizer-panel {
    display: grid;
    gap: 8px;
    margin-top: 10px;
  }
  .vis-toggle {
    font-size: 11px;
    white-space: nowrap;
  }
  .vis-style-grid {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 4px;
  }
  .vis-style-btn {
    border: 1px solid var(--mc-border, #2e3641);
    background: var(--mc-neutral-800, #161b22);
    color: var(--mc-text-muted, #9aa5b1);
    border-radius: 6px;
    padding: 5px 2px;
    font-size: 10px;
    cursor: pointer;
  }
  .vis-style-btn.active {
    border-color: var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-text, #e9edf2);
    background: rgba(242, 163, 60, 0.14);
  }
  .vis-style-name {
    display: block;
    line-height: 1.15;
  }
  .vis-grid,
  .vis-rect-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }
  .vis-colors {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
    font-size: 11px;
    color: var(--mc-text-muted, #9aa5b1);
  }
  .vis-colors label {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .vis-colors input[type='color'] {
    width: 32px;
    height: 22px;
    border: 1px solid var(--mc-border, #2e3641);
    background: transparent;
    border-radius: 4px;
    padding: 0;
  }
  .vis-error {
    color: #fecaca;
  }
  .vis-render-status {
    white-space: normal;
    word-break: break-word;
    line-height: 1.35;
  }
</style>
