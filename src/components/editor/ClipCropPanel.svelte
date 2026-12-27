<script lang="ts">
  import * as ClipCrop from '../../modules/monta-clip-crop-aspect-lock-ui-prep.mjs';
  import type { Language } from '../../lib/i18n';
  const ASPECT_PRESETS = ClipCrop.ASPECT_PRESETS as unknown as Record<string, number | null>;
  const adjustMargin = ClipCrop.adjustMargin as any;
  const createState = ClipCrop.createState as any;
  const setAspect = ClipCrop.setAspect as any;
  const toPixelRect = ClipCrop.toPixelRect as any;

  interface Props {
    clip: any;
    sequenceWidth?: number;
    sequenceHeight?: number;
    onCommand?: (cmd: unknown) => void;
    language?: Language;
  }

  let {
    clip,
    sequenceWidth = 1920,
    sequenceHeight = 1080,
    onCommand = () => {},
    language = 'ko',
  }: Props = $props();
  const tr = (ko: string, en: string, ja: string) => (language === 'ja' ? ja : language === 'en' ? en : ko);


  const source = $derived({
    width: Math.max(2, Math.round(sequenceWidth || 1920)),
    height: Math.max(2, Math.round(sequenceHeight || 1080)),
  });
  const aspectIds = ['free', '16:9', '9:16', '1:1', '4:5'];
  function aspectLabel(id: string): string {
    return id === 'free' ? tr('자유', 'Free', 'フリー') : id;
  }

  function cropFromTransform(transform: any) {
    const c = transform?.crop ?? {};
    const norm = (v: any) => Math.min(0.999, Math.max(0, Number(v ?? 0) / 1_000_000));
    return {
      left: norm(c.left_micro),
      top: norm(c.top_micro),
      right: norm(c.right_micro),
      bottom: norm(c.bottom_micro),
    };
  }

  function inferAspect(crop: { left: number; top: number; right: number; bottom: number }) {
    const cw = 1 - crop.left - crop.right;
    const ch = 1 - crop.top - crop.bottom;
    if (cw <= 0 || ch <= 0) return 'free';
    const ratio = (cw * source.width) / (ch * source.height);
    for (const id of aspectIds) {
      const preset = ASPECT_PRESETS[id];
      if (preset != null && Math.abs(ratio - preset) < 0.02) return id;
    }
    return 'free';
  }

  let draft = $state({ left: 0, top: 0, right: 0, bottom: 0 });
  let aspect = $state('free');

  $effect(() => {
    void clip?.clip_id;
    void clip?.transform?.crop?.left_micro;
    void clip?.transform?.crop?.right_micro;
    void clip?.transform?.crop?.top_micro;
    void clip?.transform?.crop?.bottom_micro;
    void source.width;
    void source.height;
    const next = cropFromTransform(clip?.transform);
    draft = next;
    aspect = inferAspect(next);
  });

  const pixelRect = $derived.by(() => {
    try {
      const st = createState({ source, crop: draft, aspect });
      return toPixelRect(st);
    } catch {
      return null;
    }
  });

  function commitState(next: any) {
    if (!clip) return;
    draft = { ...next.crop };
    aspect = next.aspect;
    const crop = {
      left_micro: Math.round(next.crop.left * 1_000_000),
      top_micro: Math.round(next.crop.top * 1_000_000),
      right_micro: Math.round(next.crop.right * 1_000_000),
      bottom_micro: Math.round(next.crop.bottom * 1_000_000),
    };
    const base = clip.transform ?? {
      x_micro: 0,
      y_micro: 0,
      scale_x_micro: 1_000_000,
      scale_y_micro: 1_000_000,
      opacity_micro: 1_000_000,
      keyframes: [],
      crop,
    };
    onCommand({
      SetClipTransform: {
        clip_id: clip.clip_id,
        transform: { ...base, crop },
      },
    });
  }

  function chooseAspect(id: string) {
    try {
      const base = createState({ source, crop: draft, aspect: 'free' });
      const next = id === 'free' ? setAspect(base, 'free') : setAspect(base, id);
      commitState(next);
    } catch {
      /* invalid preset ignored */
    }
  }

  function setEdge(edge: 'left' | 'top' | 'right' | 'bottom', value: number) {
    try {
      const base = createState({ source, crop: draft, aspect });
      const nextValue = Math.min(0.95, Math.max(0, Number(value) / 100));
      const next = adjustMargin(base, edge, nextValue - draft[edge]);
      commitState(next);
    } catch {
      /* invalid margin ignored */
    }
  }

  function resetCrop() {
    commitState(createState({ source, crop: { left: 0, top: 0, right: 0, bottom: 0 }, aspect: 'free' }));
  }
</script>

<section class="card clip-crop-panel" data-testid="clip-crop-panel">
  <div class="row-head">
    <h4>{tr('클립 크롭 · 종횡비 잠금', 'Clip Crop · Aspect Lock', 'クリップクロップ · アスペクト比ロック')}</h4>
    <button type="button" class="btn" onclick={resetCrop} data-testid="clip-crop-reset">{tr('초기화', 'Reset', 'リセット')}</button>
  </div>

  <div class="aspect-row" role="group" aria-label={tr('크롭 종횡비', 'Crop aspect ratio', 'クロップのアスペクト比')}>
    {#each aspectIds as id (id)}
      <button
        type="button"
        class="aspect-btn"
        class:active={aspect === id}
        aria-pressed={aspect === id}
        data-testid={`clip-crop-aspect-${id.replace(':', 'x')}`}
        onclick={() => chooseAspect(id)}
      >
        {aspectLabel(id)}
      </button>
    {/each}
  </div>

  <div class="crop-grid">
    {#each ['left', 'right', 'top', 'bottom'] as edge (edge)}
      <label class="beat-field">
        {edge === 'left' ? tr('좌측', 'Left', '左') : edge === 'right' ? tr('우측', 'Right', '右') : edge === 'top' ? tr('상단', 'Top', '上') : tr('하단', 'Bottom', '下')}
        <strong>{Math.round(draft[edge as 'left' | 'right' | 'top' | 'bottom'] * 100)}%</strong>
        <input
          type="range"
          min="0"
          max="95"
          step="1"
          value={Math.round(draft[edge as 'left' | 'right' | 'top' | 'bottom'] * 100)}
          onchange={(e) => setEdge(edge as any, Number((e.currentTarget as HTMLInputElement).value))}
          data-testid={`clip-crop-${edge}`}
        />
      </label>
    {/each}
  </div>

  <div class="crop-summary" data-testid="clip-crop-pixels">
    {#if pixelRect}
      {tr('출력 크롭', 'Output crop', '出力クロップ')} {pixelRect.width}×{pixelRect.height}px ({pixelRect.x},{pixelRect.y}) · {tr('잠금', 'Lock', 'ロック')} {aspectLabel(aspect)}
    {:else}
      {tr('크롭 계산 불가', 'Crop unavailable', 'クロップを計算できません')}
    {/if}
  </div>
</section>

<style>
  .clip-crop-panel {
    display: grid;
    gap: 8px;
    margin-top: 10px;
  }
  .aspect-row {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 4px;
  }
  .aspect-btn {
    border: 1px solid var(--mc-border, #2e3641);
    background: var(--mc-neutral-800, #161b22);
    color: var(--mc-text-muted, #9aa5b1);
    border-radius: 5px;
    padding: 4px 2px;
    font-size: 10px;
    cursor: pointer;
  }
  .aspect-btn.active {
    border-color: var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-text, #e9edf2);
    background: rgba(242, 163, 60, 0.14);
  }
  .crop-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }
  .crop-summary {
    font-size: 11px;
    color: var(--mc-text-muted, #9aa5b1);
  }
</style>
