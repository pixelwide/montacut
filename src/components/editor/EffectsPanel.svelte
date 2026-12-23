<script lang="ts">
  import {
    COLOR_PRESETS, STICKERS, STYLE_LOOKS, defaultEffectRecipe, normalizeEffectRecipe,
    previewCssFilter, renderFilterPlan, type EffectRecipe,
  } from '../../lib/editor/effectPlan';
  import type { JsonClip } from '../../lib/editor/types';

  interface Props {
    clip: JsonClip | null;
    fps: { num: number; den: number };
    onCommand: (cmd: unknown) => void;
  }
  let { clip, fps, onCommand }: Props = $props();
  const KEY = 'montacut-effect-recipes';
  let recipe = $state<EffectRecipe>(defaultEffectRecipe(''));
  let transitionKind = $state<'dissolve' | 'wipe' | 'fade_in' | 'fade_out'>('dissolve');
  let transitionFrames = $state(15);
  let note = $state('');

  function load(clipId: string): EffectRecipe {
    try {
      const all = JSON.parse(localStorage.getItem(KEY) ?? '{}');
      return normalizeEffectRecipe({ ...defaultEffectRecipe(clipId), ...(all[clipId] ?? {}) });
    } catch { return defaultEffectRecipe(clipId); }
  }
  $effect(() => { if (clip) recipe = load(clip.clip_id); });

  function save() {
    if (!clip) return;
    recipe = normalizeEffectRecipe({ ...recipe, clipId: clip.clip_id });
    let all: Record<string, EffectRecipe> = {};
    try { all = JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { all = {}; }
    all[clip.clip_id] = recipe;
    localStorage.setItem(KEY, JSON.stringify(all));
    note = '레시피 저장됨 (AI 호출용 JSON과 동일)';
  }
  function applyTransition() {
    if (!clip) return;
    const tr = {
      kind: transitionKind,
      duration: { num: Math.max(1, Math.round(transitionFrames)), timebase: fps.num, rate_den: fps.den },
      spans_adjacent_frames: Math.max(1, Math.round(transitionFrames)),
      approved: true,
    };
    onCommand({
      SetClipAttachment: {
        clip_id: clip.clip_id,
        transition_in: transitionKind === 'fade_out' ? null : tr,
        transition_out: transitionKind === 'fade_out' ? tr : null,
        l_cut_offset: null, audio_tail_range: null, speed_ramp: null, audio_muted: null,
      },
    });
    note = `전환 적용: ${transitionKind} ${transitionFrames}f`;
  }
  // Text-edit session: undo/redo history for the overlay text
  // (semantics mirror scripts/text-edit createTextEditSession).
  let textHistory = $state<string[]>([]);
  let textFuture = $state<string[]>([]);
  function commitText(next: string) {
    if (next === recipe.textOverlay.text) return;
    textHistory = [...textHistory.slice(-49), recipe.textOverlay.text];
    textFuture = [];
    recipe = { ...recipe, textOverlay: { ...recipe.textOverlay, text: next.slice(0, 500) } };
  }
  function undoText() {
    const prev = textHistory[textHistory.length - 1];
    if (prev === undefined) return;
    textHistory = textHistory.slice(0, -1);
    textFuture = [recipe.textOverlay.text, ...textFuture];
    recipe = { ...recipe, textOverlay: { ...recipe.textOverlay, text: prev } };
  }
  function redoText() {
    const next = textFuture[0];
    if (next === undefined) return;
    textFuture = textFuture.slice(1);
    textHistory = [...textHistory, recipe.textOverlay.text];
    recipe = { ...recipe, textOverlay: { ...recipe.textOverlay, text: next } };
  }
  const slider = (label: string) => label;
</script>

<section class="card" data-testid="effects-panel">
  <h4>효과 · 색감</h4>
  {#if !clip}
    <div class="empty">클립을 선택하세요.</div>
  {:else}
    <div class="preview" style="filter:{previewCssFilter(recipe)}" data-testid="effect-preview">
      <span class="preview-label">{clip.clip_id} 미리보기</span>
      {#if recipe.sticker.label}
        <span class="sticker" style="left:{recipe.sticker.xPct}%;top:{recipe.sticker.yPct}%;transform:translate(-50%,-50%) rotate({recipe.sticker.rotation}deg) scale({recipe.sticker.scale});opacity:{recipe.sticker.opacity}">{recipe.sticker.label}</span>
      {/if}
      {#if recipe.textOverlay.text}
        <span class="overlay-text" style="left:{recipe.textOverlay.xPct}%;top:{recipe.textOverlay.yPct}%;font-size:{recipe.textOverlay.sizePx / 2}px;color:{recipe.textOverlay.color};font-family:{recipe.textOverlay.font}">{recipe.textOverlay.text}</span>
      {/if}
    </div>

    <div class="group">
      <strong>전환 효과</strong>
      <div class="row">
        <select bind:value={transitionKind} data-testid="transition-kind">
          <option value="dissolve">디졸브/크로스페이드</option>
          <option value="wipe">와이프/슬라이드</option>
          <option value="fade_in">페이드 인</option>
          <option value="fade_out">페이드 아웃</option>
        </select>
        <label>길이(f) <input type="number" min="1" max="300" bind:value={transitionFrames} /></label>
        <button type="button" class="btn primary" onclick={applyTransition}>전환 적용</button>
      </div>
    </div>

    <div class="group">
      <strong>색감 조정</strong>
      {#each [['brightness','밝기'],['contrast','대비'],['saturation','채도'],['temperature','색온도'],['tint','틴트']] as [key,label] (key)}
        <label class="slider">{slider(label)} {recipe.color[key as keyof typeof recipe.color]}
          <input type="range" min="-1" max="1" step="0.01" bind:value={recipe.color[key as 'brightness']} />
        </label>
      {/each}
      <label>LUT 파일 <input type="text" bind:value={recipe.color.lut} placeholder="look.cube" /></label>
      <div class="row">
        <select bind:value={recipe.preset}>
          {#each Object.keys(COLOR_PRESETS) as name (name)}<option value={name}>{name}</option>{/each}
        </select>
        <label class="slider">프리셋 강도 <input type="range" min="0" max="1" step="0.05" bind:value={recipe.presetStrength} /></label>
        <button type="button" class="btn" onclick={() => { recipe.presetStrength = 0; }}>되돌리기</button>
      </div>
    </div>

    <div class="group">
      <strong>스타일</strong>
      <div class="row wrap">
        {#each STYLE_LOOKS as look (look)}
          <button type="button" class="btn" class:active={recipe.style === look}
            draggable="true"
            ondragstart={(e) => e.dataTransfer?.setData('text/plain', look)}
            ondragover={(e) => e.preventDefault()}
            ondrop={(e) => { e.preventDefault(); recipe.style = e.dataTransfer?.getData('text/plain') || look; recipe.styleStrength = Math.max(recipe.styleStrength, 0.7); }}
            onclick={() => { recipe.style = look; recipe.styleStrength = look === '없음' ? 0 : Math.max(recipe.styleStrength, 0.7); }}>{look}</button>
        {/each}
      </div>
      <label class="slider">스타일 강도 <input type="range" min="0" max="1" step="0.05" bind:value={recipe.styleStrength} /></label>
    </div>

    <div class="group">
      <strong>크로마키</strong>
      <label class="row"><input type="checkbox" bind:checked={recipe.chroma.enabled} /> 사용</label>
      <div class="row">
        <label>키 색상 <input type="color" bind:value={recipe.chroma.keyColor} /></label>
        <span class="hint">미리보기에서 스포이드: 색상 선택기 사용</span>
      </div>
      <label class="slider">허용 범위 <input type="range" min="0" max="1" step="0.01" bind:value={recipe.chroma.tolerance} /></label>
      <label class="slider">가장자리 부드러움 <input type="range" min="0" max="1" step="0.01" bind:value={recipe.chroma.edgeSoftness} /></label>
      <label class="slider">스필 억제 <input type="range" min="0" max="1" step="0.01" bind:value={recipe.chroma.spill} /></label>
    </div>

    <div class="group">
      <strong>스티커</strong>
      <div class="row wrap">
        {#each STICKERS as s (s)}
          <button type="button" class="btn sticker-btn" draggable="true"
            ondragstart={(e) => e.dataTransfer?.setData('text/plain', s)}
            onclick={() => (recipe.sticker.label = s)}>{s}</button>
        {/each}
        <button type="button" class="btn" onclick={() => (recipe.sticker.label = '')}>제거</button>
      </div>
      <label class="slider">크기 <input type="range" min="0.1" max="5" step="0.1" bind:value={recipe.sticker.scale} /></label>
      <label class="slider">회전 <input type="range" min="-180" max="180" step="1" bind:value={recipe.sticker.rotation} /></label>
      <label class="slider">투명도 <input type="range" min="0" max="1" step="0.05" bind:value={recipe.sticker.opacity} /></label>
    </div>

    <div class="group">
      <strong>화면 텍스트</strong>
      <input type="text" value={recipe.textOverlay.text} maxlength="500"
        oninput={(e) => commitText(e.currentTarget.value)}
        placeholder="텍스트 입력" data-testid="text-overlay-input" />
      <span data-testid="text-overlay-length">{recipe.textOverlay.text.length}/500</span>
      <button type="button" data-testid="text-undo-btn" onclick={undoText} disabled={textHistory.length === 0}>실행 취소</button>
      <button type="button" data-testid="text-redo-btn" onclick={redoText} disabled={textFuture.length === 0}>다시 실행</button>
      <div class="row">
        <label>크기 <input type="number" min="10" max="200" bind:value={recipe.textOverlay.sizePx} /></label>
        <label>색상 <input type="color" bind:value={recipe.textOverlay.color} /></label>
        <select bind:value={recipe.textOverlay.font}>
          <option value="sans-serif">기본</option><option value="serif">명조</option><option value="monospace">고정폭</option>
        </select>
      </div>
      <label class="slider">가로 위치 <input type="range" min="0" max="100" bind:value={recipe.textOverlay.xPct} /></label>
      <label class="slider">세로 위치 <input type="range" min="0" max="100" bind:value={recipe.textOverlay.yPct} /></label>
    </div>

    <button type="button" class="btn primary" onclick={save}>효과 레시피 저장</button>
    {#if note}<div class="note">{note}</div>{/if}
    <details><summary>렌더 필터 계획 (AI 레시피)</summary><code>{renderFilterPlan(recipe).join(' → ')}</code></details>
  {/if}
</section>

<style>
  .card { background:#101827; border:1px solid #26354d; border-radius:7px; padding:8px; display:flex; flex-direction:column; gap:8px; font-size:11px; color:#e2e8f0; }
  h4 { margin:0; font-size:12px; color:var(--mc-tungsten-amber, #f2a33c); }
  .preview { position:relative; height:110px; border-radius:6px; background:linear-gradient(135deg,var(--mc-tungsten-amber, #f2a33c),var(--mc-tungsten-amber-press, #d98a24) 55%,var(--mc-tungsten-amber, #f2a33c)); overflow:hidden; }
  .preview-label { position:absolute; left:8px; top:6px; font-size:10px; background:rgba(0,0,0,.45); padding:2px 6px; border-radius:4px; }
  .sticker { position:absolute; font-size:34px; }
  .overlay-text { position:absolute; transform:translate(-50%,-50%); font-weight:700; text-shadow:0 1px 4px rgba(0,0,0,.7); white-space:nowrap; }
  .group { display:flex; flex-direction:column; gap:5px; border-top:1px solid #1e293b; padding-top:6px; }
  .row { display:flex; gap:6px; align-items:center; flex-wrap:wrap; }
  .wrap { flex-wrap:wrap; }
  .slider { display:flex; align-items:center; gap:6px; color:#94a3b8; }
  .slider input { flex:1; }
  label { display:flex; flex-direction:column; gap:3px; color:#94a3b8; }
  label.row { flex-direction:row; align-items:center; color:#e2e8f0; }
  input[type='text'], input[type='number'], select { background:#090d14; color:#e2e8f0; border:1px solid #2f3d56; border-radius:4px; padding:4px 6px; }
  .btn { background:#1f2a3d; color:#e2e8f0; border:1px solid #394b6b; border-radius:5px; padding:4px 8px; cursor:pointer; font-size:11px; }
  .btn.active { border-color:var(--mc-tungsten-amber, #f2a33c); color:var(--mc-tungsten-amber, #f2a33c); }
  .btn.primary { background:var(--mc-tungsten-amber, #f2a33c); border-color:var(--mc-tungsten-amber, #f2a33c); color:var(--mc-neutral-950, #0a0c0f); }
  .sticker-btn { font-size:16px; }
  .empty, .hint, .note { color:#94a3b8; }
  .note { color:var(--mc-ok, #57c98a); }
  code { word-break:break-all; color:var(--mc-tungsten-amber, #f2a33c); }
</style>
