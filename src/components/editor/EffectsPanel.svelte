<script lang="ts">
  import {
    COLOR_PRESETS, STICKERS, STYLE_LOOKS, defaultEffectRecipe, normalizeEffectRecipe,
    renderFilterPlan, type EffectRecipe,
  } from '../../lib/editor/effectPlan';
  import {
    AUDIO_EFFECT_TYPES, EFFECT_KINDS, EFFECT_TEMPLATES, VIDEO_EFFECT_TYPES,
    copyEffectStack, createEffectLayer, effectStackAudioFilters, effectStackVideoFilters,
    normalizeEffectStack, stackSummary,
  } from '../../modules/effect-stack.mjs';
  import {
    getLutCubeText, getLutFileName, getLutHash, getLutStrength, lockLut, lutLabels,
  } from '../../modules/lut-cube.mjs';
  import {
    fx03Schema, normalizeCurvePoints, normalizeHexColor, normalizeFx03Param, formatCurveCoord,
  } from '../../modules/fx03-primitives.mjs';
  import { fx04Schema, normalizeFx04Param } from '../../modules/fx04-primitives.mjs';
  import type { Language } from '../../lib/i18n';
  import type { EffectLayer, JsonClip, JsonProject } from '../../lib/editor/types';

  interface Props {
    clip: JsonClip | null;
    fps: { num: number; den: number };
    onCommand: (cmd: unknown) => void;
    project?: JsonProject | null;
    selectedClipIds?: string[];
    registryEnabled?: boolean;
    language?: Language;
  }
  let { clip, fps, onCommand, project = null, selectedClipIds = [], registryEnabled = true, language = 'ko' }: Props = $props();
  const lutText = $derived(lutLabels(language));
  let lutError = $state('');
  const LUT_INTERNAL_KEYS = new Set(['cube', 'hash', 'dimension', 'size', 'title', 'strength', 'file', 'mode', 'lutHash', 'lutCube', 'sha256']);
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
  let newKind = $state<'video' | 'audio'>('video');
  let newType = $state('color');
  let stackNote = $state('');
  let effectClipboard = $state<EffectLayer[]>([]);
  let openParamId = $state<string | null>(null);
  const localEffectDefinitionLoaders = Object.values(import.meta.glob(['../../effects/presets/*.effect.json', '../../effects/local/*.effect.json'], { import: 'default' }));
  let effectRegistry = $state<any>(null);
  let registeredEffects = $state<any[]>([]);
  let registeredEffectId = $state('');
  $effect(() => {
    let cancelled = false;
    if (!registryEnabled) {
      effectRegistry = null;
      registeredEffects = [];
      registeredEffectId = '';
      return;
    }
    void (async () => {
      const localEffectDefinitions = await Promise.all(localEffectDefinitionLoaders.map((load) => load()));
      const { createEffectRegistry } = await import('../../modules/effect-registry.mjs');
      return createEffectRegistry(localEffectDefinitions);
    })().then((registry) => {
      if (cancelled) return;
      effectRegistry = registry;
      registeredEffects = registry.list({ locale: language, kind: 'video' });
      registeredEffectId = registeredEffects[0]?.id ?? '';
    }).catch((error) => { if (!cancelled) stackNote = '효과 목록을 불러오지 못했습니다.'; });
    return () => { cancelled = true; };
  });

  const effectStack = $derived(normalizeEffectStack(clip?.effects ?? []));
  const effectSummary = $derived(stackSummary(effectStack));
  const typeChoices = $derived(newKind === 'audio' ? AUDIO_EFFECT_TYPES : VIDEO_EFFECT_TYPES);

  const primitiveSchema = (type: string) => fx03Schema(type) ?? fx04Schema(type);
  function normalizePrimitiveParam(type: string, key: string, value: unknown) {
    return fx03Schema(type) ? normalizeFx03Param(type, key, value) : normalizeFx04Param(type, key, value);
  }
  function templateLabel(type: string): string {
    const schema = primitiveSchema(type);
    if (schema?.label) return (schema.label as Record<string, string>)[language] || schema.label.ko;
    const templates = EFFECT_TEMPLATES as unknown as Record<string, { label?: string }>;
    return templates[type]?.label ?? type;
  }
  function schemaRows(layer: EffectLayer) {
    const schema: any = primitiveSchema(layer.type);
    if (!schema) return [];
    return Object.entries(schema.params as Record<string, any>).map(([id, spec]) => {
      let value: any = (layer.params as any)?.[id];
      if (value === undefined && layer.type === 'vignette' && id === 'amount') value = (layer.params as any)?.angle ?? (layer.params as any)?.strength;
      if (value === undefined && layer.type === 'grain' && id === 'seed') {
        const metaSeed = Number((layer.params as any)?.__fx01?.seed);
        value = Number.isFinite(metaSeed) && metaSeed !== 0 ? metaSeed : spec.default;
      }
      if (value === undefined) value = spec.default;
      return { id, schema: spec, label: spec.label?.[language] || spec.label?.ko || id, value };
    });
  }
  function pointsText(value: unknown): string {
    return (Array.isArray(value) ? value : []).map((pt: any) => `${formatCurveCoord(pt?.[0] ?? 0)}/${formatCurveCoord(pt?.[1] ?? 0)}`).join(' ');
  }
  function parsePointsText(text: string) {
    return String(text).trim().split(/\s+/).filter(Boolean).map((tok) => tok.split('/').map(Number)).filter((pt) => pt.length === 2 && pt.every(Number.isFinite));
  }
  function updateSchemaParam(layer: EffectLayer, key: string, spec: any, raw: string | number) {
    if (!clip) return;
    let value: any = raw;
    if (spec.type === 'points') value = normalizeCurvePoints(parsePointsText(String(raw)), spec.default);
    else if (spec.type === 'color') value = normalizeHexColor(String(raw), spec.default);
    else if (spec.type === 'enum') value = normalizePrimitiveParam(layer.type, key, String(raw));
    else if (spec.type === 'integer' || spec.type === 'number') value = normalizePrimitiveParam(layer.type, key, Number(raw));
    updateStackParam(layer, key, value);
  }
  function addStackEffect() {
    if (!clip) return;
    const effect = (createEffectLayer as unknown as (input: Record<string, unknown>, existing: EffectLayer[]) => EffectLayer)(
      { kind: newKind, type: newType, params: {} },
      effectStack,
    );
    onCommand({ AddClipEffect: { clip_id: clip.clip_id, effect } });
    if (newType === 'lut') openParamId = effect.id;
    stackNote = `효과 추가: ${templateLabel(newType)}`;
  }
  function addRegisteredEffect() {
    if (!clip || !effectRegistry || !registeredEffectId) return;
    const registered = registeredEffects.find((item) => item.id === registeredEffectId);
    const operationCount = effectRegistry.describe(registeredEffectId).operations.length;
    let suffix = effectStack.length + 1;
    let instanceId = `fx-${registeredEffectId.replace(/[^a-zA-Z0-9_-]/g, '-')}-${suffix}`;
    const used = new Set(effectStack.map((layer) => layer.id));
    while (Array.from({ length: operationCount }, (_, index) => used.has(`${instanceId}-${index + 1}`)).some(Boolean)) {
      suffix += 1;
      instanceId = `fx-${registeredEffectId.replace(/[^a-zA-Z0-9_-]/g, '-')}-${suffix}`;
    }
    const applied = effectRegistry.command({ type: 'effects.apply', clipId: clip.clip_id, effectId: registeredEffectId, instanceId, currentStack: effectStack });
    onCommand(applied.command);
    stackNote = `효과 추가: ${registered?.name ?? '효과'}`;
  }
  function removeStackEffect(effectId: string) {
    if (!clip) return;
    const layer = effectStack.find((item) => item.id === effectId);
    const meta = layer?.params?.__fx01;
    if (meta && effectRegistry) {
      const result = effectRegistry.command({ type: 'effects.remove', clipId: clip.clip_id, effectId: meta.effectId, instanceId: meta.instanceId, currentStack: effectStack });
      onCommand(result.command);
      return;
    }
    onCommand({ RemoveClipEffect: { clip_id: clip.clip_id, effect_id: effectId } });
  }
  function moveStackEffect(effectId: string, toIndex: number) {
    if (!clip) return;
    const layer = effectStack.find((item) => item.id === effectId);
    const instanceId = layer?.params?.__fx01?.instanceId;
    if (instanceId) {
      const group = effectStack.filter((item) => item.params?.__fx01?.instanceId === instanceId);
      const rest = effectStack.filter((item) => item.params?.__fx01?.instanceId !== instanceId);
      const start = effectStack.findIndex((item) => item.params?.__fx01?.instanceId === instanceId);
      const target = Math.max(0, Math.min(rest.length, toIndex > start ? toIndex - group.length + 1 : toIndex));
      rest.splice(target, 0, ...group);
      onCommand({ SetClipEffects: { clip_id: clip.clip_id, effects: rest } });
      return;
    }
    onCommand({ MoveClipEffect: { clip_id: clip.clip_id, effect_id: effectId, to_index: toIndex } });
  }
  function toggleStackEffect(layer: EffectLayer) {
    if (!clip) return;
    onCommand({ SetClipEffectEnabled: { clip_id: clip.clip_id, effect_id: layer.id, enabled: !(layer.enabled !== false) } });
  }
  function updateStackParam(layer: EffectLayer, key: string, raw: string | number | boolean) {
    if (!clip) return;
    const params = { ...(layer.params ?? {}), [key]: raw };
    onCommand({ SetClipEffectParams: { clip_id: clip.clip_id, effect_id: layer.id, params } });
  }
  function registeredParameterRows(layer: EffectLayer) {
    const meta: any = layer.params?.__fx01;
    if (!meta || !effectRegistry) return [];
    try {
      const parameters = effectRegistry.describe(meta.effectId).parameters;
      return Object.entries(parameters).map(([id, schema]: [string, any]) => ({ id, schema, value: meta.parameters?.[id] ?? schema.default }));
    } catch { return []; }
  }
  function updateRegisteredParam(layer: EffectLayer, key: string, value: string | number | boolean) {
    if (!clip || !effectRegistry) return;
    const meta: any = layer.params?.__fx01;
    if (!meta) return;
    const storedParams = { ...(meta.parameters ?? {}) };
    let rawParams: Record<string, unknown> = storedParams;
    if (Array.isArray(meta.providedParameters)) {
      rawParams = Object.fromEntries(meta.providedParameters.filter((id: string) => Object.hasOwn(storedParams, id)).map((id: string) => [id, storedParams[id]]));
    } else if (meta.effectId === 'montacut.primitive.grain' && Number(storedParams.seed) === 0 && Number(meta.seed) !== 0) {
      delete storedParams.seed;
    }
    const currentInstance = effectRegistry.apply(meta.effectId, rawParams, { instanceId: meta.instanceId, seed: meta.seed });
    const result = effectRegistry.command({
      type: 'effects.update', clipId: clip.clip_id, effectId: meta.effectId,
      parameters: { [key]: value }, currentStack: effectStack,
    }, currentInstance);
    onCommand(result.command);
  }
  function isFirstRegisteredLayer(layer: EffectLayer, index: number) {
    const instanceId = (layer.params?.__fx01 as any)?.instanceId;
    return Boolean(instanceId) && effectStack.findIndex((item) => (item.params?.__fx01 as any)?.instanceId === instanceId) === index;
  }
  function updateLutStrength(layer: EffectLayer, raw: string | number) {
    const value = Math.max(0, Math.min(1, Number(raw)));
    if (!Number.isFinite(value)) return;
    lutError = '';
    updateStackParam(layer, 'strength', value);
  }
  async function onLutFileSelected(layer: EffectLayer, event: Event) {
    if (!clip) return;
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    lutError = '';
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const locked = lockLut({
        content: bytes,
        file: file.name,
        strength: getLutStrength(layer.params ?? {}),
        mode: String(layer.params?.mode ?? 'color'),
      });
      const params = { ...(layer.params ?? {}), ...locked };
      onCommand({ SetClipEffectParams: { clip_id: clip.clip_id, effect_id: layer.id, params } });
      stackNote = `${lutText.locked}: ${file.name}`;
    } catch (err) {
      const e = err as { code?: string; message?: string };
      lutError = `${lutText.parseError}: ${e?.code ?? 'LUT_ERROR'} ${e?.message ?? String(err)}`;
    } finally {
      input.value = '';
    }
  }
  function copyStack() {
    if (!clip) return;
    effectClipboard = copyEffectStack(effectStack);
    stackNote = `효과 스택 복사됨 (${effectClipboard.length}개)`;
  }
  function pasteStack(target: 'clip' | 'selected' | 'all') {
    if (!clip || effectClipboard.length === 0) return;
    const targets = target === 'all' ? [] : target === 'selected' ? (selectedClipIds.length > 0 ? selectedClipIds : [clip.clip_id]) : [clip.clip_id];
    onCommand({ PasteClipEffects: { clipboard: effectClipboard, target_clip_ids: targets, mode: 'append' } });
    stackNote = target === 'all' ? '붙여넣기: 전체 클립' : target === 'selected' ? '붙여넣기: 선택 클립' : '붙여넣기: 현재 클립';
  }
  function applyStackTo(target: 'selected' | 'all', mode: 'append' | 'replace') {
    if (!clip) return;
    const targets = target === 'all' ? [] : (selectedClipIds.length > 0 ? selectedClipIds : [clip.clip_id]);
    onCommand({ ApplyClipEffects: { source_clip_id: clip.clip_id, target_clip_ids: targets, mode } });
    stackNote = `${mode === 'replace' ? '교체' : '추가'} 적용: ${target === 'all' ? '전체 클립' : '선택 클립'}`;
  }
  function removeTypeFromAll(layer: EffectLayer) {
    onCommand({ RemoveEffectFromClips: { effect_type: layer.type, kind: layer.kind, clip_ids: [] } });
    stackNote = `전체 클립에서 ${templateLabel(layer.type)} 제거`;
  }
  function clearAllStacks() {
    onCommand({ ClearClipEffects: { clip_ids: [] } });
    stackNote = '전체 클립 효과 비우기';
  }
  function paramValueText(value: unknown): string {
    if (value === null || value === undefined) return '';
    if (typeof value === 'object') return JSON.stringify(value);
    return String(value);
  }
  function parseParamInput(original: unknown, raw: string): string | number | boolean {
    if (typeof original === 'number') {
      const n = Number(raw);
      if (!Number.isFinite(n)) return 0;
      return Number.isInteger(n) ? n : String(n);
    }
    if (typeof original === 'boolean') return raw === 'true' || raw === 'on';
    return raw;
  }
  const slider = (label: string) => label;
</script>

<section class="card" data-testid="effects-panel">
  <h4>효과 · 색감</h4>
  {#if !clip}
    <div class="empty">클립을 선택하세요.</div>
  {:else}
    <div class="group" data-testid="effect-stack-section">
      <strong>적용된 효과 {effectSummary.count}개 (켜짐 {effectSummary.active}개)</strong>
      <div class="row">
        <select bind:value={newKind} data-testid="effect-stack-kind" aria-label="효과 종류">
          <option value="video">영상</option>
          <option value="audio">사운드</option>
        </select>
        <select bind:value={newType} data-testid="effect-stack-type" aria-label="효과 타입">
          {#each typeChoices as type (type)}<option value={type}>{templateLabel(type)}</option>{/each}
        </select>
        <button type="button" class="btn primary" data-testid="effect-stack-add" onclick={addStackEffect}>+ 효과 추가</button>
      </div>
      {#if registryEnabled}
        <div class="row" data-testid="effect-registry-add">
          <select bind:value={registeredEffectId} aria-label="등록된 효과" disabled={registeredEffects.length === 0}>
            {#each registeredEffects as item (item.id)}<option value={item.id}>{item.name}</option>{/each}
          </select>
          <button type="button" class="btn primary" data-testid="effect-registry-apply" disabled={!effectRegistry || !registeredEffectId} onclick={addRegisteredEffect}>{language === 'en' ? 'Apply effect' : language === 'ja' ? '効果を適用' : '효과 적용'}</button>
        </div>
        {#if registeredEffects.find((item) => item.id === registeredEffectId)?.description}
          <p class="hint" data-testid="effect-registry-description">{registeredEffects.find((item) => item.id === registeredEffectId)?.description}</p>
        {/if}
      {/if}
      {#if effectStack.length === 0}
        <div class="empty" data-testid="effect-stack-empty">효과 레이어 없음 (원본 그대로)</div>
      {:else}
        <ol class="fx-list" data-testid="effect-stack-list">
          {#each effectStack as layer, index (layer.id)}
            <li class="fx-item" class:fx-off={layer.enabled === false || layer.bypass === true} data-testid={`effect-layer-${layer.id}`}>
              <div class="row">
                <span class="fx-kind">{layer.kind === 'audio' ? '사운드' : '영상'}</span>
                <strong>{templateLabel(layer.type)}</strong>
                <span class="hint">#{index + 1}</span>
                <span class="fx-spacer"></span>
                <button type="button" class="btn" disabled={index === 0} onclick={() => moveStackEffect(layer.id, index - 1)} aria-label="위로">↑</button>
                <button type="button" class="btn" disabled={index === effectStack.length - 1} onclick={() => moveStackEffect(layer.id, index + 1)} aria-label="아래로">↓</button>
                <label class="fx-toggle"><input type="checkbox" checked={layer.enabled !== false && layer.bypass !== true} onchange={() => toggleStackEffect(layer)} /> 켜기</label>
                {#if !layer.params?.__fx01 || isFirstRegisteredLayer(layer, index)}
                  <button type="button" class="btn" onclick={() => (openParamId = openParamId === layer.id ? null : layer.id)}>{layer.params?.__fx01 ? '설정' : '파라미터'}</button>
                {:else}<span class="hint">정의 작업 {index + 1}</span>{/if}
                <button type="button" class="btn danger" onclick={() => removeStackEffect(layer.id)}>삭제</button>
                <button type="button" class="btn" onclick={() => removeTypeFromAll(layer)}>전체에서 제거</button>
              </div>
              {#if openParamId === layer.id}
                {#if layer.type === 'lut' && !layer.params?.__fx01}
                  <div class="fx-params lut-params" data-testid={`effect-params-${layer.id}`}>
                    <label class="fx-param lut-file-field">
                      <span>{lutText.fileLabel}</span>
                      <input type="file" accept=".cube,text/plain" data-testid={`lut-file-input-${layer.id}`} onchange={(e) => onLutFileSelected(layer, e)} />
                      <span class="hint" data-testid={`lut-file-name-${layer.id}`}>{getLutFileName(layer.params ?? {}) || lutText.noFile}</span>
                    </label>
                    <label class="fx-param">
                      <span>{lutText.strengthLabel} {Math.round(getLutStrength(layer.params ?? {}) * 100)}%</span>
                      <input type="range" min="0" max="1" step="0.01" value={getLutStrength(layer.params ?? {})} data-testid={`lut-strength-${layer.id}`} oninput={(e) => updateLutStrength(layer, e.currentTarget.value)} />
                    </label>
                    <label class="fx-param">
                      <span>{lutText.modeLabel}</span>
                      <select value={String(layer.params?.mode ?? 'color')} onchange={(e) => updateStackParam(layer, 'mode', e.currentTarget.value)}>
                        <option value="color">{lutText.modeColor}</option>
                        <option value="bw">{lutText.modeBw}</option>
                      </select>
                    </label>
                    <div class="lut-lock">
                      {#if getLutCubeText(layer.params ?? {}) && getLutHash(layer.params ?? {})}
                        <span class="note">✓ {lutText.locked}</span>
                        <code data-testid={`lut-hash-${layer.id}`}>{lutText.hashLabel}: {getLutHash(layer.params ?? {}).slice(0, 16)}…</code>
                      {:else}
                        <span class="hint">{lutText.unlocked}</span>
                      {/if}
                      {#if layer.params?.dimension && layer.params?.size}
                        <span class="hint">{layer.params.dimension}D · {layer.params.size}</span>
                      {/if}
                    </div>
                    {#if lutError}<div class="error" data-testid="lut-error">{lutError}</div>{/if}
                    {#each Object.entries(layer.params ?? {}).filter(([key]) => !LUT_INTERNAL_KEYS.has(key)) as [key, value] (key)}
                      <label class="fx-param">
                        <span>{key}</span>
                        {#if typeof value === 'boolean'}
                          <select value={String(value)} onchange={(e) => updateStackParam(layer, key, parseParamInput(value, e.currentTarget.value))}>
                            <option value="true">켜짐</option>
                            <option value="false">꺼짐</option>
                          </select>
                        {:else if typeof value === 'number'}
                          <input type="number" step="0.01" value={value} onchange={(e) => updateStackParam(layer, key, parseParamInput(value, e.currentTarget.value))} />
                        {:else}
                          <input type="text" value={paramValueText(value)} onchange={(e) => updateStackParam(layer, key, parseParamInput(value, e.currentTarget.value))} />
                        {/if}
                      </label>
                    {/each}
                  </div>
                {:else}
                  <div class="fx-params" data-testid={`effect-params-${layer.id}`}>
                    {#if layer.params?.__fx01 && isFirstRegisteredLayer(layer, index)}
                      {#each registeredParameterRows(layer) as row (row.id)}
                        <label class="fx-param">
                          <span>{row.schema.label}</span>
                          {#if row.schema.type === 'boolean'}
                            <input type="checkbox" checked={row.value} onchange={(e) => updateRegisteredParam(layer, row.id, e.currentTarget.checked)} />
                          {:else if row.schema.type === 'enum'}
                            <select value={row.value} onchange={(e) => updateRegisteredParam(layer, row.id, e.currentTarget.value)}>
                              {#each row.schema.options as option (option.value)}<option value={option.value}>{option.label}</option>{/each}
                            </select>
                          {:else}
                            <input type="range" min={row.schema.min} max={row.schema.max} step={row.schema.step ?? 1} value={row.value} data-testid={`effect-registry-param-${row.id}`} oninput={(e) => updateRegisteredParam(layer, row.id, e.currentTarget.valueAsNumber)} />
                            <input type="number" min={row.schema.min} max={row.schema.max} step={row.schema.step ?? 1} value={row.value} onchange={(e) => updateRegisteredParam(layer, row.id, e.currentTarget.valueAsNumber)} />
                          {/if}
                        </label>
                      {/each}
                    {:else if schemaRows(layer).length > 0}
                      {#each schemaRows(layer) as row (row.id)}
                        <label class="fx-param">
                          <span>{row.label}</span>
                          {#if row.schema.type === 'boolean'}
                            <input type="checkbox" checked={Boolean(row.value)} data-testid={`fx03-param-${layer.id}-${row.id}`} onchange={(e) => updateSchemaParam(layer, row.id, row.schema, e.currentTarget.checked ? 1 : 0)} />
                          {:else if row.schema.type === 'enum'}
                            <select value={row.value} data-testid={`fx03-param-${layer.id}-${row.id}`} onchange={(e) => updateSchemaParam(layer, row.id, row.schema, e.currentTarget.value)}>
                              {#each row.schema.options as option (option.value)}<option value={option.value}>{option.label?.[language] || option.label?.ko || option.value}</option>{/each}
                            </select>
                          {:else if row.schema.type === 'color'}
                            <input type="color" value={normalizeHexColor(row.value, row.schema.default)} data-testid={`fx03-param-${layer.id}-${row.id}`} onchange={(e) => updateSchemaParam(layer, row.id, row.schema, e.currentTarget.value)} />
                          {:else if row.schema.type === 'points'}
                            <input type="text" value={pointsText(row.value)} placeholder="0/0 0.5/0.5 1/1" data-testid={`fx03-param-${layer.id}-${row.id}`} onchange={(e) => updateSchemaParam(layer, row.id, row.schema, e.currentTarget.value)} />
                          {:else}
                            <input type="number" min={row.schema.min} max={row.schema.max} step={row.schema.step ?? 1} value={row.value} data-testid={`fx03-param-${layer.id}-${row.id}`} onchange={(e) => updateSchemaParam(layer, row.id, row.schema, e.currentTarget.valueAsNumber)} />
                          {/if}
                        </label>
                      {/each}
                    {:else}
                      {#each Object.entries(layer.params ?? {}) as [key, value] (key)}
                        <label class="fx-param">
                          <span>{key}</span>
                          {#if typeof value === 'boolean'}
                            <select value={String(value)} onchange={(e) => updateStackParam(layer, key, parseParamInput(value, e.currentTarget.value))}>
                              <option value="true">켜짐</option>
                              <option value="false">꺼짐</option>
                            </select>
                          {:else if typeof value === 'number'}
                            <input type="number" step="0.01" value={value} onchange={(e) => updateStackParam(layer, key, parseParamInput(value, e.currentTarget.value))} />
                          {:else}
                            <input type="text" value={paramValueText(value)} onchange={(e) => updateStackParam(layer, key, parseParamInput(value, e.currentTarget.value))} />
                          {/if}
                        </label>
                      {/each}
                    {/if}
                  </div>
                {/if}
              {/if}
            </li>
          {/each}
        </ol>
      {/if}
      <div class="row wrap">
        <button type="button" class="btn" data-testid="effect-stack-copy" onclick={copyStack}>스택 복사</button>
        <button type="button" class="btn" data-testid="effect-stack-paste" disabled={effectClipboard.length === 0} onclick={() => pasteStack('clip')}>현재 클립에 붙여넣기</button>
        <button type="button" class="btn" disabled={effectClipboard.length === 0} onclick={() => pasteStack('selected')}>선택 클립에 붙여넣기</button>
        <button type="button" class="btn" data-testid="effect-stack-paste-all" disabled={effectClipboard.length === 0} onclick={() => pasteStack('all')}>전체에 붙여넣기</button>
      </div>
      <div class="row wrap">
        <button type="button" class="btn primary" data-testid="effect-stack-apply-all" onclick={() => applyStackTo('all', 'append')}>이 스택 전체 클립에 추가</button>
        <button type="button" class="btn" data-testid="effect-stack-apply-selected" onclick={() => applyStackTo('selected', 'append')}>선택 클립에 추가</button>
        <button type="button" class="btn" onclick={() => applyStackTo('all', 'replace')}>전체 클립 교체</button>
        <button type="button" class="btn danger" data-testid="effect-stack-clear-all" onclick={clearAllStacks}>전체 효과 비우기</button>
      </div>
      {#if stackNote}<div class="note" data-testid="effect-stack-note">{stackNote}</div>{/if}
      <details>
        <summary>렌더 필터 계획 (영상/사운드)</summary>
        <code data-testid="effect-stack-video-filters">{effectStackVideoFilters(effectStack).join(' → ') || '(영상 필터 없음)'}</code>
        <code data-testid="effect-stack-audio-filters">{effectStackAudioFilters(effectStack).join(' → ') || '(사운드 필터 없음)'}</code>
      </details>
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
  .fx-list { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:4px; }
  .fx-item { border:1px solid #26354d; border-radius:5px; padding:4px 6px; background:#0b1220; }
  .fx-item.fx-off { opacity:0.55; }
  .fx-kind { font-size:10px; color:#94a3b8; border:1px solid #334155; border-radius:3px; padding:0 3px; }
  .fx-spacer { flex:1; }
  .fx-toggle { flex-direction:row; align-items:center; gap:3px; color:#e2e8f0; }
  .fx-params { display:grid; grid-template-columns:1fr 1fr; gap:4px; margin-top:4px; }
  .fx-param { display:flex; flex-direction:column; gap:2px; color:#94a3b8; }
  .lut-file-field { grid-column:1 / -1; }
  .lut-lock { grid-column:1 / -1; display:flex; flex-wrap:wrap; gap:6px; align-items:center; }
  .error { color:#fca5a5; }
  .btn.danger { border-color:#7f1d1d; color:#fca5a5; }
  .btn:disabled { opacity:0.45; cursor:default; }
  code { word-break:break-all; color:var(--mc-tungsten-amber, #f2a33c); }
</style>
