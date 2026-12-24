<script lang="ts">
  import {
    AUDIO_EFFECT_TYPES,
    EFFECT_TEMPLATES,
    createEffectLayer,
    effectStackAudioFilters,
    normalizeEffectStack,
    normalizeVolumeKeyframes,
    sampleVolumeKeyframesDb,
  } from '../../modules/effect-stack.mjs';
  import { getClipFadeState } from '../../modules/clip-fade-handles.mjs';
  import { fpsToFloat } from '../../lib/editor/timelineMath';
  import type { EffectLayer, JsonClip } from '../../lib/editor/types';

  interface Props {
    clip: JsonClip | null;
    fps: { num: number; den: number };
    playheadFrame?: number;
    onCommand: (cmd: unknown) => void;
  }
  let { clip, fps, playheadFrame = 0, onCommand }: Props = $props();

  let selectedType = $state('fade');
  let note = $state('');

  const templates = EFFECT_TEMPLATES as unknown as Record<string, { label?: string }>;
  const allStack = $derived(normalizeEffectStack(clip?.effects ?? []));
  const audioEntries = $derived(
    allStack
      .map((layer, fullIndex) => ({ layer, fullIndex }))
      .filter((entry) => entry.layer.kind === 'audio'),
  );
  const clipDurationMs = $derived(
    clip
      ? Math.max(1, ((clip.tl_range.end.num - clip.tl_range.start.num) / fpsToFloat(fps)) * 1000)
      : 1000,
  );
  const clipFadeState = $derived(getClipFadeState(clip));
  const videoFadeLayer = $derived(clipFadeState.videoLayer);

  function labelOf(type: string): string {
    return templates[type]?.label ?? type;
  }
  function clamp(v: number, lo: number, hi: number): number {
    return Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));
  }
  function numParamValue(layer: EffectLayer, key: string, fallback: number): number {
    const raw = layer.params?.[key];
    const n = typeof raw === 'number' ? raw : Number(raw);
    return Number.isFinite(n) ? n : fallback;
  }
  function updateParams(layer: EffectLayer, patch: Record<string, unknown>) {
    if (!clip) return;
    onCommand({
      SetClipEffectParams: {
        clip_id: clip.clip_id,
        effect_id: layer.id,
        params: { ...(layer.params ?? {}), ...patch },
      },
    });
  }
  function apiNumber(value: number): number | string {
    return Number.isInteger(value) ? value : String(value);
  }
  function setNumber(layer: EffectLayer, key: string, raw: string, min: number, max: number) {
    updateParams(layer, { [key]: apiNumber(clamp(Number(raw), min, max)) });
  }
  function addAudioEffect() {
    if (!clip) return;
    const effect = (createEffectLayer as unknown as (
      input: Record<string, unknown>,
      existing: EffectLayer[],
    ) => EffectLayer)({ kind: 'audio', type: selectedType, params: {} }, allStack);
    onCommand({ AddClipEffect: { clip_id: clip.clip_id, effect } });
    note = `사운드 효과 추가: ${labelOf(selectedType)}`;
  }
  function removeAudioEffect(layer: EffectLayer) {
    if (!clip) return;
    onCommand({ RemoveClipEffect: { clip_id: clip.clip_id, effect_id: layer.id } });
    note = `사운드 효과 삭제: ${labelOf(layer.type)}`;
  }
  function toggleAudioEffect(layer: EffectLayer) {
    if (!clip) return;
    onCommand({
      SetClipEffectEnabled: {
        clip_id: clip.clip_id,
        effect_id: layer.id,
        enabled: !(layer.enabled !== false && layer.bypass !== true),
      },
    });
  }
  function addVideoFadeLayer() {
    if (!clip) return;
    const effect = (createEffectLayer as unknown as (
      input: Record<string, unknown>,
      existing: EffectLayer[],
    ) => EffectLayer)(
      {
        kind: 'video',
        type: 'fade',
        params: {
          fadeInSeconds: clipFadeState.fadeInSeconds,
          fadeOutSeconds: clipFadeState.fadeOutSeconds,
          curve: clipFadeState.curve,
        },
      },
      allStack,
    );
    onCommand({ AddClipEffect: { clip_id: clip.clip_id, effect } });
    note = '영상 페이드(검은 화면) 레이어 추가';
  }
  function moveAudioEffect(layer: EffectLayer, dir: -1 | 1) {
    if (!clip) return;
    const pos = audioEntries.findIndex((e) => e.layer.id === layer.id);
    const neighbor = audioEntries[pos + dir];
    if (!neighbor) return;
    onCommand({
      MoveClipEffect: {
        clip_id: clip.clip_id,
        effect_id: layer.id,
        to_index: neighbor.fullIndex,
      },
    });
    note = `순서 변경: ${labelOf(layer.type)} ${dir < 0 ? '위로' : '아래로'}`;
  }

  function keyframesOf(layer: EffectLayer) {
    return normalizeVolumeKeyframes(layer.params?.keyframes);
  }
  function setKeyframes(layer: EffectLayer, keyframes: unknown[]) {
    updateParams(layer, {
      keyframes: normalizeVolumeKeyframes(keyframes).map((kf) => ({
        timeMs: apiNumber(kf.timeMs),
        db: apiNumber(kf.db),
        easing: kf.easing,
      })),
    });
  }
  function addKeyframe(layer: EffectLayer) {
    if (!clip) return;
    const startFrame = clip.tl_range.start.num;
    const localFrame = Math.max(0, Math.min(clip.tl_range.end.num - startFrame, playheadFrame - startFrame));
    const timeMs = Math.round((localFrame / fpsToFloat(fps)) * 1000);
    const kfs = keyframesOf(layer);
    const db = Math.round(sampleVolumeKeyframesDb(kfs, timeMs) * 10) / 10;
    setKeyframes(layer, [...kfs, { timeMs, db, easing: 'linear' }]);
    note = `볼륨 키프레임 추가: ${timeMs}ms ${db}dB`;
  }
  function updateKeyframe(layer: EffectLayer, index: number, patch: Record<string, unknown>) {
    const next = keyframesOf(layer).map((kf, i) => (i === index ? { ...kf, ...patch } : kf));
    setKeyframes(layer, next);
  }
  function removeKeyframe(layer: EffectLayer, index: number) {
    setKeyframes(layer, keyframesOf(layer).filter((_, i) => i !== index));
  }
  function keyframePolyline(layer: EffectLayer): string {
    const ks = keyframesOf(layer);
    const dur = clipDurationMs;
    const pts: string[] = [];
    for (let i = 0; i <= 40; i += 1) {
      const t = (dur * i) / 40;
      const db = sampleVolumeKeyframesDb(ks, t);
      const x = (i / 40) * 240;
      const y = 54 - ((clamp(db, -60, 12) + 60) / 72) * 48;
      pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }
    return pts.join(' ');
  }
  function keyframeCountText(layer: EffectLayer): string {
    return `${keyframesOf(layer).length}개 키프레임`;
  }
</script>

<section class="card audio-fx" data-testid="audio-effects-panel">
  <div class="row-head">
    <h4>오디오 편집 효과</h4>
    <span class="hint">{audioEntries.length}개 사운드 레이어</span>
  </div>
  {#if !clip}
    <div class="empty">클립을 선택하세요.</div>
  {:else}
    <div class="row wrap add-row">
      <select bind:value={selectedType} data-testid="audio-fx-type-select" aria-label="사운드 효과 종류">
        {#each AUDIO_EFFECT_TYPES as type (type)}
          <option value={type}>{labelOf(type)}</option>
        {/each}
      </select>
      <button type="button" class="btn primary" data-testid="audio-fx-add" onclick={addAudioEffect}>
        + 사운드 효과 추가
      </button>
    </div>
    {#if audioEntries.length === 0}
      <div class="empty" data-testid="audio-fx-empty">사운드 효과 없음 (원본 오디오 그대로)</div>
    {:else}
      <ol class="fx-list" data-testid="audio-fx-list">
        {#each audioEntries as entry, idx (entry.layer.id)}
          {@const layer = entry.layer}
          <li
            class="fx-item"
            class:fx-off={layer.enabled === false || layer.bypass === true}
            data-testid={`audio-fx-layer-${layer.id}`}
            data-effect-type={layer.type}
          >
            <div class="row">
              <span class="badge">사운드</span>
              <strong>{labelOf(layer.type)}</strong>
              <code>{layer.type}</code>
              <span class="hint">#{idx + 1}</span>
              <span class="spacer"></span>
              <button
                type="button"
                class="btn"
                disabled={idx === 0}
                data-testid={`audio-fx-up-${layer.id}`}
                aria-label="사운드 효과 위로"
                onclick={() => moveAudioEffect(layer, -1)}>↑</button
              >
              <button
                type="button"
                class="btn"
                disabled={idx === audioEntries.length - 1}
                data-testid={`audio-fx-down-${layer.id}`}
                aria-label="사운드 효과 아래로"
                onclick={() => moveAudioEffect(layer, 1)}>↓</button
              >
              <label class="fx-toggle">
                <input
                  type="checkbox"
                  checked={layer.enabled !== false && layer.bypass !== true}
                  onchange={() => toggleAudioEffect(layer)}
                /> 켜기
              </label>
              <button
                type="button"
                class="btn danger"
                data-testid={`audio-fx-remove-${layer.id}`}
                onclick={() => removeAudioEffect(layer)}>삭제</button
              >
            </div>

            <div class="fx-params" data-testid={`audio-fx-params-${layer.id}`}>
              {#if layer.type === 'fade'}
                {@render numberRow(layer, 'fadeInSeconds', '페이드 인', 0, 10, 0.05, 0.3, '초')}
                {@render numberRow(layer, 'fadeOutSeconds', '페이드 아웃', 0, 10, 0.05, 0.3, '초')}
                <label class="fx-param">
                  <span>페이드 곡선</span>
                  <select
                    value={String(layer.params?.curve ?? 'linear')}
                    data-testid={`audio-param-${layer.id}-curve`}
                    onchange={(e) =>
                      updateParams(layer, { curve: (e.currentTarget as HTMLSelectElement).value })}
                  >
                    <option value="linear">선형</option>
                    <option value="smooth">부드럽게 (곡선)</option>
                  </select>
                </label>
                <div class="fade-video-box" data-testid="audio-fx-video-fade-section">
                  <div class="row">
                    <strong>영상 페이드(검은 화면)</strong>
                    {#if videoFadeLayer}
                      <label class="fx-toggle">
                        <input
                          type="checkbox"
                          checked={videoFadeLayer.enabled !== false && videoFadeLayer.bypass !== true}
                          data-testid={`audio-video-fade-enabled-${videoFadeLayer.id}`}
                          onchange={() => toggleAudioEffect(videoFadeLayer)}
                        /> 켜기
                      </label>
                    {:else}
                      <button
                        type="button"
                        class="btn"
                        data-testid="audio-fx-video-fade-add"
                        onclick={addVideoFadeLayer}>+ 영상 페이드 추가</button
                      >
                    {/if}
                  </div>
                  <span class="hint">타임라인 모서리 핸들은 영상·오디오 페이드를 함께 조절합니다. 아래 값으로 따로 조절할 수 있습니다.</span>
                  {#if videoFadeLayer}
                    {@render numberRow(videoFadeLayer, 'fadeInSeconds', '영상 페이드 인', 0, 10, 0.05, 0.3, '초')}
                    {@render numberRow(videoFadeLayer, 'fadeOutSeconds', '영상 페이드 아웃', 0, 10, 0.05, 0.3, '초')}
                  {/if}
                </div>
              {:else if layer.type === 'volumeKeyframes' || layer.type === 'volumeEnvelope'}
                <div class="kf-head">
                  <span class="hint">{keyframeCountText(layer)}</span>
                  <button
                    type="button"
                    class="btn"
                    data-testid={`audio-keyframe-add-${layer.id}`}
                    onclick={() => addKeyframe(layer)}>+ 현재 재생 위치에 키프레임</button
                  >
                </div>
                <svg
                  class="kf-curve"
                  viewBox="0 0 240 60"
                  role="img"
                  aria-label="볼륨 키프레임 곡선"
                  data-testid={`audio-keyframe-curve-${layer.id}`}
                >
                  <line x1="0" y1="54" x2="240" y2="54" class="axis" />
                  <line x1="0" y1="30" x2="240" y2="30" class="grid" />
                  <line x1="0" y1="6" x2="240" y2="6" class="grid" />
                  <polyline points={keyframePolyline(layer)} class="curve" />
                </svg>
                <div class="kf-list" data-testid={`audio-keyframes-${layer.id}`}>
                  {#each keyframesOf(layer) as kf, ki (ki)}
                    <div class="kf-row" data-testid={`audio-keyframe-row-${layer.id}-${ki}`}>
                      <input
                        type="number"
                        min="0"
                        max={clipDurationMs}
                        step="10"
                        value={kf.timeMs}
                        aria-label="키프레임 시각(ms)"
                        onchange={(e) =>
                          updateKeyframe(layer, ki, {
                            timeMs: clamp(Number((e.currentTarget as HTMLInputElement).value), 0, clipDurationMs),
                          })}
                      />
                      <span class="unit">ms</span>
                      <input
                        type="number"
                        min="-60"
                        max="12"
                        step="0.5"
                        value={kf.db}
                        aria-label="키프레임 볼륨(dB)"
                        data-testid={`audio-keyframe-db-${layer.id}-${ki}`}
                        onchange={(e) =>
                          updateKeyframe(layer, ki, {
                            db: clamp(Number((e.currentTarget as HTMLInputElement).value), -60, 12),
                          })}
                      />
                      <span class="unit">dB</span>
                      <select
                        value={kf.easing}
                        aria-label="보간 방식"
                        onchange={(e) =>
                          updateKeyframe(layer, ki, {
                            easing: (e.currentTarget as HTMLSelectElement).value,
                          })}
                      >
                        <option value="linear">선형</option>
                        <option value="smooth">부드럽게</option>
                      </select>
                      <button
                        type="button"
                        class="btn danger"
                        data-testid={`audio-keyframe-remove-${layer.id}-${ki}`}
                        onclick={() => removeKeyframe(layer, ki)}>삭제</button
                      >
                    </div>
                  {/each}
                </div>
              {:else if layer.type === 'eq' || layer.type === 'equalizer'}
                {@render numberRow(layer, 'lowDb', '저음 (Bass)', -20, 20, 0.5, 0, 'dB')}
                {@render numberRow(layer, 'highDb', '고음 (Treble)', -20, 20, 0.5, 0, 'dB')}
                {@render numberRow(layer, 'lowFreqHz', '저음 주파수', 40, 500, 10, 120, 'Hz')}
                {@render numberRow(layer, 'highFreqHz', '고음 주파수', 2000, 16000, 100, 8000, 'Hz')}
              {:else if layer.type === 'noiseReduction' || layer.type === 'denoise'}
                {@render numberRow(layer, 'strength', '노이즈 감소 강도', 0, 1, 0.05, 0.5, '')}
              {:else if layer.type === 'reverb' || layer.type === 'echo'}
                {@render numberRow(layer, 'delayMs', '딜레이', 10, 900, 10, 160, 'ms')}
                {@render numberRow(layer, 'decay', '잔향/감쇠', 0, 0.95, 0.05, 0.4, '')}
              {:else if layer.type === 'compressor'}
                {@render numberRow(layer, 'thresholdDb', '임계값', -60, 0, 1, -18, 'dB')}
                {@render numberRow(layer, 'ratio', '비율', 1, 20, 0.5, 4, ':1')}
                {@render numberRow(layer, 'attackMs', '어택', 0.1, 200, 1, 20, 'ms')}
                {@render numberRow(layer, 'releaseMs', '릴리스', 10, 1000, 10, 250, 'ms')}
              {:else if layer.type === 'limiter'}
                {@render numberRow(layer, 'limitDb', '리미터 상한', -24, 0, 0.5, -1, 'dB')}
              {:else if layer.type === 'pitchSpeed' || layer.type === 'pitch'}
                {@render numberRow(layer, 'speed', '속도 배율', 0.5, 2, 0.01, 1, 'x')}
                {@render numberRow(layer, 'pitchSemitones', '피치 이동', -12, 12, 0.1, 0, '반음')}
                <label class="fx-param chk-param">
                  <span>피치 유지</span>
                  <input
                    type="checkbox"
                    checked={layer.params?.preservePitch !== false}
                    data-testid={`audio-param-${layer.id}-preservePitch`}
                    onchange={(e) =>
                      updateParams(layer, {
                        preservePitch: (e.currentTarget as HTMLInputElement).checked,
                      })}
                  />
                  <span class="hint">속도 변경 시 음높이 유지</span>
                </label>
              {:else if layer.type === 'gain' || layer.type === 'volume'}
                {@render numberRow(layer, 'gainDb', '게인', -60, 24, 0.5, -6, 'dB')}
              {:else if layer.type === 'highpass' || layer.type === 'lowpass'}
                {@render numberRow(layer, 'frequency', '주파수', 20, 20000, 10, 80, 'Hz')}
              {:else if layer.type === 'noiseGate' || layer.type === 'gate'}
                {@render numberRow(layer, 'thresholdDb', '임계값', -80, 0, 1, -40, 'dB')}
                {@render numberRow(layer, 'ratio', '비율', 1, 20, 0.5, 2, ':1')}
                {@render numberRow(layer, 'attackMs', '어택', 0.1, 200, 1, 10, 'ms')}
                {@render numberRow(layer, 'releaseMs', '릴리스', 10, 1000, 10, 100, 'ms')}
              {:else if layer.type === 'pan'}
                {@render numberRow(layer, 'pan', '팬', -1, 1, 0.05, 0, '')}
              {/if}
            </div>
          </li>
        {/each}
      </ol>
    {/if}
    {#if note}<div class="note" data-testid="audio-fx-note">{note}</div>{/if}
    <details>
      <summary>렌더 필터 계획 (사운드)</summary>
      <code data-testid="audio-fx-filter-plan"
        >{effectStackAudioFilters(allStack).join(' → ') || '(사운드 필터 없음)'}</code
      >
    </details>
  {/if}
</section>

{#snippet numberRow(
  layer: EffectLayer,
  key: string,
  label: string,
  min: number,
  max: number,
  step: number,
  fallback: number,
  unit = '',
)}
  <label class="fx-param">
    <span>{label}</span>
    <input
      type="range"
      {min}
      {max}
      {step}
      value={numParamValue(layer, key, fallback)}
      onchange={(e) =>
        setNumber(layer, key, (e.currentTarget as HTMLInputElement).value, min, max)}
    />
    <input
      type="number"
      {min}
      {max}
      {step}
      value={numParamValue(layer, key, fallback)}
      data-testid={`audio-param-${layer.id}-${key}`}
      onchange={(e) =>
        setNumber(layer, key, (e.currentTarget as HTMLInputElement).value, min, max)}
    />
    {#if unit}<span class="unit">{unit}</span>{/if}
  </label>
{/snippet}

<style>
  .card {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px;
    border: 1px solid #253145;
    border-radius: 8px;
    background: #111824;
  }
  .row-head,
  .row {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
  }
  .row-head {
    justify-content: space-between;
  }
  h4 {
    margin: 0;
    font-size: 12px;
    color: #cbd5e1;
  }
  .hint,
  .empty,
  .note {
    font-size: 10.5px;
    color: #94a3b8;
  }
  .note {
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .spacer {
    flex: 1 1 auto;
  }
  .add-row select {
    flex: 1 1 140px;
  }
  .fx-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .fx-item {
    border: 1px solid #2a364b;
    border-radius: 7px;
    background: #0d1420;
    padding: 6px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .fx-item.fx-off {
    opacity: 0.55;
  }
  .badge {
    font-size: 9.5px;
    padding: 1px 5px;
    border-radius: 4px;
    background: rgba(56, 189, 248, 0.16);
    color: #7dd3fc;
    border: 1px solid rgba(56, 189, 248, 0.35);
  }
  code {
    font-size: 10px;
    color: #94a3b8;
  }
  .fx-params {
    display: flex;
    flex-direction: column;
    gap: 4px;
    border-top: 1px dashed #253145;
    padding-top: 5px;
  }
  .fx-param {
    display: grid;
    grid-template-columns: minmax(74px, 1fr) minmax(60px, 1.4fr) 64px auto;
    align-items: center;
    gap: 4px;
    font-size: 10.5px;
    color: #cbd5e1;
  }
  .fx-param input[type='number'],
  .fx-param select,
  .kf-row input,
  .kf-row select,
  .add-row select {
    background: #0a0f18;
    color: #e2e8f0;
    border: 1px solid #334155;
    border-radius: 4px;
    padding: 2px 4px;
    font-size: 10.5px;
    min-width: 0;
  }
  .fx-param input[type='range'] {
    min-width: 0;
  }
  .chk-param {
    grid-template-columns: minmax(74px, 1fr) auto 1fr;
  }
  .unit {
    font-size: 9.5px;
    color: #64748b;
  }
  .fx-toggle {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    font-size: 10px;
    color: #94a3b8;
  }
  .btn {
    background: #222e42;
    color: #e2e8f0;
    border: 1px solid #394b6b;
    border-radius: 5px;
    padding: 3px 7px;
    font-size: 10.5px;
    cursor: pointer;
  }
  .btn.primary {
    background: var(--mc-tungsten-amber, #f2a33c);
    border-color: var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-neutral-950, #0a0c0f);
  }
  .btn.danger {
    background: #7f1d1d;
    border-color: var(--mc-danger, #ef6b6b);
  }
  .btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .kf-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .kf-curve {
    width: 100%;
    height: 62px;
    background: #0a0f18;
    border: 1px solid #263042;
    border-radius: 5px;
  }
  .kf-curve .axis {
    stroke: #334155;
    stroke-width: 1;
  }
  .kf-curve .grid {
    stroke: #1e293b;
    stroke-width: 0.6;
    stroke-dasharray: 3 3;
  }
  .kf-curve .curve {
    fill: none;
    stroke: var(--mc-tungsten-amber, #f2a33c);
    stroke-width: 1.8;
  }
  .kf-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .kf-row {
    display: grid;
    grid-template-columns: 72px auto 64px auto 1fr auto;
    align-items: center;
    gap: 3px;
  }
  details code {
    display: block;
    margin-top: 4px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .fade-video-box {
    display: flex;
    flex-direction: column;
    gap: 4px;
    border: 1px dashed #334155;
    border-radius: 6px;
    padding: 5px;
    background: #0a0f18;
  }
</style>
