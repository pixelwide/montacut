// @ts-nocheck
/**
 * Non-destructive clip effect stack core (video + audio).
 *
 * Pure and DOM-free: every operation returns a new array/object and never
 * mutates the input clip/source. Effects are ordered layers stacked on a clip;
 * disabling or removing a layer restores the original clip output exactly.
 * The same layer JSON is consumed by the UI, AI/API commands, and render plan.
 */

export const EFFECT_STACK_VERSION = 1;

export const EFFECT_KINDS = Object.freeze({ VIDEO: 'video', AUDIO: 'audio' });

export const VIDEO_EFFECT_TYPES = Object.freeze([
  'fade',
  'color',
  'style',
  'chromaKey',
  'lut',
  'sharpen',
  'blur',
  'noiseReduce',
  'vignette',
  'text',
  'sticker',
]);

export const AUDIO_EFFECT_TYPES = Object.freeze([
  'fade',
  'volumeKeyframes',
  'eq',
  'noiseReduction',
  'reverb',
  'compressor',
  'limiter',
  'pitchSpeed',
  'gain',
  'highpass',
  'lowpass',
  'noiseGate',
  'echo',
  'pan',
]);

export const EFFECT_TEMPLATES = Object.freeze({
  color: { label: '색감 조정', kind: 'video', params: { brightness: 0.1, contrast: 0.1, saturation: 0.1, temperature: 0, tint: 0, lut: '' } },
  style: { label: '스타일 룩', kind: 'video', params: { style: '필름', strength: 0.5 } },
  chromaKey: { label: '크로마키', kind: 'video', params: { enabled: true, keyColor: '#00ff00', tolerance: 0.35, edgeSoftness: 0.2, spill: 0.5 } },
  lut: { label: 'LUT', kind: 'video', params: { file: 'look.cube' } },
  sharpen: { label: '샤픈', kind: 'video', params: { amount: 0.4 } },
  blur: { label: '블러', kind: 'video', params: { radius: 5 } },
  noiseReduce: { label: '노이즈 제거', kind: 'video', params: { strength: 0.3 } },
  vignette: { label: '비네트', kind: 'video', params: { angle: 0.5 } },
  text: { label: '텍스트', kind: 'video', params: { text: '텍스트', xPct: 50, yPct: 82, sizePx: 42, color: '#ffffff', font: 'sans-serif' } },
  sticker: { label: '스티커', kind: 'video', params: { label: '⭐', xPct: 82, yPct: 16, scale: 1, rotation: 0, opacity: 1 } },
  gain: { label: '게인', kind: 'audio', params: { gainDb: -6 } },
  fade: { label: '페이드 인/아웃', kind: 'audio', params: { fadeInSeconds: 0.3, fadeOutSeconds: 0.3, curve: 'linear' } },
  volumeKeyframes: {
    label: '볼륨 키프레임',
    kind: 'audio',
    params: { keyframes: [{ timeMs: 0, db: 0, easing: 'linear' }, { timeMs: 1000, db: -6, easing: 'linear' }] },
  },
  eq: { label: 'EQ (저음·고음)', kind: 'audio', params: { lowDb: 0, highDb: 0, lowFreqHz: 120, highFreqHz: 8000 } },
  noiseReduction: { label: '노이즈 감소', kind: 'audio', params: { strength: 0.5 } },
  highpass: { label: '하이패스', kind: 'audio', params: { frequency: 80 } },
  lowpass: { label: '로우패스', kind: 'audio', params: { frequency: 12000 } },
  compressor: { label: '컴프레서', kind: 'audio', params: { thresholdDb: -18, ratio: 4, attackMs: 20, releaseMs: 250 } },
  limiter: { label: '리미터', kind: 'audio', params: { limitDb: -1 } },
  noiseGate: { label: '노이즈 게이트', kind: 'audio', params: { thresholdDb: -40, ratio: 2, attackMs: 10, releaseMs: 100 } },
  echo: { label: '에코', kind: 'audio', params: { delayMs: 120, decay: 0.4 } },
  reverb: { label: '리버브', kind: 'audio', params: { delayMs: 160, decay: 0.45 } },
  pitchSpeed: { label: '피치·속도', kind: 'audio', params: { speed: 1, pitchSemitones: 0, preservePitch: true } },
  pan: { label: '팬', kind: 'audio', params: { pan: 0 } },
});

export class EffectStackError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'EffectStackError';
    this.code = code;
    this.details = details;
  }
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

function normalizeKind(kind) {
  return kind === EFFECT_KINDS.AUDIO ? EFFECT_KINDS.AUDIO : EFFECT_KINDS.VIDEO;
}

export function normalizeEffectLayer(layer) {
  if (!isPlainObject(layer)) {
    throw new EffectStackError('INVALID_LAYER', 'Effect layer must be an object');
  }
  const id = typeof layer.id === 'string' ? layer.id.trim() : '';
  const type = typeof layer.type === 'string' ? layer.type.trim() : '';
  if (!id) throw new EffectStackError('INVALID_LAYER', 'Effect layer requires a non-empty id', { layer });
  if (!type) throw new EffectStackError('INVALID_LAYER', 'Effect layer requires a non-empty type', { layer });
  return {
    id,
    kind: normalizeKind(layer.kind),
    type,
    enabled: layer.enabled !== false,
    bypass: layer.bypass === true,
    params: isPlainObject(layer.params) ? clone(layer.params) : {},
    ...(typeof layer.effectId === 'string' ? { effectId: layer.effectId } : {}),
    ...(typeof layer.effectVersion === 'string' ? { effectVersion: layer.effectVersion } : {}),
    ...(typeof layer.definitionHash === 'string' ? { definitionHash: layer.definitionHash } : {}),
    ...(Number.isSafeInteger(layer.seed) ? { seed: layer.seed } : {}),
    ...(typeof layer.instanceId === 'string' ? { instanceId: layer.instanceId } : {}),
  };
}

export function normalizeEffectStack(effects) {
  if (effects === undefined || effects === null) return [];
  if (!Array.isArray(effects)) {
    throw new EffectStackError('INVALID_STACK', 'Effect stack must be an array');
  }
  const out = effects.map(normalizeEffectLayer);
  const seen = new Set();
  for (const layer of out) {
    if (seen.has(layer.id)) {
      throw new EffectStackError('DUPLICATE_ID', `Duplicate effect layer id "${layer.id}"`, { effectId: layer.id });
    }
    seen.add(layer.id);
  }
  return out;
}

export function nextEffectId(existing, type = 'effect') {
  const used = new Set((existing ?? []).map((l) => l.id));
  const safeType = String(type || 'effect').replace(/[^a-zA-Z0-9_-]/g, '') || 'effect';
  let n = 1;
  while (used.has(`fx-${safeType}-${n}`)) n += 1;
  return `fx-${safeType}-${n}`;
}

export function createEffectLayer({ id, kind, type, params, enabled = true, bypass = false } = {}, existing = []) {
  const template = EFFECT_TEMPLATES[type] ?? { kind: kind ?? 'video', params: {} };
  const layer = {
    id: typeof id === 'string' && id.trim() ? id.trim() : nextEffectId(existing, type ?? 'effect'),
    kind: normalizeKind(kind ?? template.kind),
    type: typeof type === 'string' && type.trim() ? type.trim() : 'color',
    enabled: enabled !== false,
    bypass: bypass === true,
    params: isPlainObject(params)
      ? { ...clone(template.params ?? {}), ...clone(params) }
      : clone(template.params ?? {}),
  };
  return normalizeEffectLayer(layer);
}

export function addEffectLayer(stack, layer, index) {
  const current = normalizeEffectStack(stack);
  const item = normalizeEffectLayer(
    layer.id ? layer : createEffectLayer(layer, current),
  );
  if (current.some((l) => l.id === item.id)) {
    throw new EffectStackError('DUPLICATE_ID', `Duplicate effect layer id "${item.id}"`, { effectId: item.id });
  }
  const at = index === undefined || index === null ? current.length : index;
  if (!Number.isInteger(at) || at < 0 || at > current.length) {
    throw new EffectStackError('INVALID_INDEX', `index must be between 0 and ${current.length}`, { index: at });
  }
  const next = [...current];
  next.splice(at, 0, item);
  return next;
}

export function removeEffectLayer(stack, effectId) {
  const current = normalizeEffectStack(stack);
  if (!current.some((l) => l.id === effectId)) {
    throw new EffectStackError('NOT_FOUND', `Effect layer "${effectId}" not found`, { effectId });
  }
  return current.filter((l) => l.id !== effectId);
}

export function moveEffectLayer(stack, effectId, toIndex) {
  const current = normalizeEffectStack(stack);
  const from = current.findIndex((l) => l.id === effectId);
  if (from < 0) throw new EffectStackError('NOT_FOUND', `Effect layer "${effectId}" not found`, { effectId });
  if (!Number.isInteger(toIndex) || toIndex < 0 || toIndex >= current.length) {
    throw new EffectStackError('INVALID_INDEX', `toIndex must be between 0 and ${current.length - 1}`, { toIndex });
  }
  if (from === toIndex) return current;
  const next = [...current];
  const [moved] = next.splice(from, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export function setEffectLayerEnabled(stack, effectId, enabled) {
  const current = normalizeEffectStack(stack);
  const idx = current.findIndex((l) => l.id === effectId);
  if (idx < 0) throw new EffectStackError('NOT_FOUND', `Effect layer "${effectId}" not found`, { effectId });
  const next = [...current];
  next[idx] = { ...next[idx], enabled: Boolean(enabled) };
  return next;
}

export function setEffectLayerParams(stack, effectId, params) {
  const current = normalizeEffectStack(stack);
  const idx = current.findIndex((l) => l.id === effectId);
  if (idx < 0) throw new EffectStackError('NOT_FOUND', `Effect layer "${effectId}" not found`, { effectId });
  if (!isPlainObject(params)) throw new EffectStackError('INVALID_PARAMS', 'params must be an object');
  const next = [...current];
  next[idx] = { ...next[idx], params: { ...next[idx].params, ...clone(params) } };
  return next;
}

export function clearEffectLayers() {
  return [];
}

export function effectiveEffectLayers(stack) {
  return normalizeEffectStack(stack).filter((l) => l.enabled && !l.bypass);
}

export function copyEffectStack(stack) {
  return clone(normalizeEffectStack(stack));
}

function cloneLayerForTarget(layer, usedIds) {
  const base = `${layer.id}-copy`;
  let id = base;
  let n = 2;
  while (usedIds.has(id)) {
    id = `${base}-${n}`;
    n += 1;
  }
  usedIds.add(id);
  return { ...clone(layer), id };
}

function cloneStackForTarget(source, existing) {
  const usedIds = new Set(existing.map((layer) => layer.id));
  const usedInstances = new Set(existing.map((layer) => layer.params?.__fx01?.instanceId).filter(Boolean));
  const instanceMap = new Map();
  const operationCounts = new Map();
  const instanceSizes = new Map();
  for (const layer of source) {
    const sourceInstanceId = layer.params?.__fx01?.instanceId;
    if (sourceInstanceId) instanceSizes.set(sourceInstanceId, (instanceSizes.get(sourceInstanceId) ?? 0) + 1);
  }
  return source.map((layer) => {
    const meta = layer.params?.__fx01;
    if (!meta?.instanceId) return cloneLayerForTarget(layer, usedIds);
    if (!instanceMap.has(meta.instanceId)) {
      const base = `${meta.instanceId}-copy`;
      const size = instanceSizes.get(meta.instanceId) ?? 1;
      let id = base;
      let n = 2;
      const collides = (candidate) => usedInstances.has(candidate)
        || Array.from({ length: size }, (_, index) => usedIds.has(`${candidate}-${index + 1}`)).some(Boolean);
      while (collides(id)) {
        id = `${base}-${n}`;
        n += 1;
      }
      usedInstances.add(id);
      instanceMap.set(meta.instanceId, id);
      operationCounts.set(meta.instanceId, 0);
    }
    const instanceId = instanceMap.get(meta.instanceId);
    const index = operationCounts.get(meta.instanceId) + 1;
    operationCounts.set(meta.instanceId, index);
    let id = `${instanceId}-${index}`;
    if (usedIds.has(id)) {
      let suffix = 2;
      while (usedIds.has(`${id}-${suffix}`)) suffix += 1;
      id = `${id}-${suffix}`;
    }
    usedIds.add(id);
    return {
      ...clone(layer),
      id,
      params: { ...clone(layer.params), __fx01: { ...clone(meta), instanceId } },
    };
  });
}

export function mergeStacks(targetStack, sourceStack, mode = 'append') {
  const target = normalizeEffectStack(targetStack);
  const source = normalizeEffectStack(sourceStack);
  if (mode === 'replace') {
    return cloneStackForTarget(source, []);
  }
  if (mode !== 'append') {
    throw new EffectStackError('INVALID_MODE', `Unknown apply mode "${mode}"`, { mode });
  }
  const appended = cloneStackForTarget(source, target);
  return [...target, ...appended];
}

export function resolveTargetClipIds(clips, targetClipIds) {
  const allIds = clips.map((c) => c.clip_id);
  if (!targetClipIds || targetClipIds.length === 0) return allIds;
  for (const id of targetClipIds) {
    if (!allIds.includes(id)) {
      throw new EffectStackError('UNKNOWN_CLIP', `Clip "${id}" not found`, { clipId: id });
    }
  }
  return [...new Set(targetClipIds)];
}

function withStack(clip, effects) {
  return { ...clip, effects };
}

export function applyEffectStackToClips(clips, { sourceClipId, targetClipIds = [], mode = 'append' } = {}) {
  const source = clips.find((c) => c.clip_id === sourceClipId);
  if (!source) throw new EffectStackError('UNKNOWN_CLIP', `Source clip "${sourceClipId}" not found`, { clipId: sourceClipId });
  const sourceStack = normalizeEffectStack(source.effects);
  const targets = new Set(resolveTargetClipIds(clips, targetClipIds));
  const next = clips.map((clip) => {
    if (!targets.has(clip.clip_id)) return clip;
    if (mode === 'append' && clip.clip_id === sourceClipId) return clip;
    return withStack(clip, mergeStacks(clip.effects, sourceStack, mode));
  });
  return { clips: next, appliedClipIds: [...targets] };
}

export function pasteEffectStackToClips(clips, { clipboard, targetClipIds = [], mode = 'append' } = {}) {
  const sourceStack = normalizeEffectStack(clipboard);
  if (sourceStack.length === 0) {
    throw new EffectStackError('EMPTY_CLIPBOARD', 'Effect clipboard is empty');
  }
  const targets = new Set(resolveTargetClipIds(clips, targetClipIds));
  const next = clips.map((clip) =>
    targets.has(clip.clip_id) ? withStack(clip, mergeStacks(clip.effects, sourceStack, mode)) : clip,
  );
  return { clips: next, appliedClipIds: [...targets] };
}

export function removeEffectFromClips(clips, { effectId, effectType, kind, clipIds = [] } = {}) {
  if (!effectId && !effectType && !kind) {
    throw new EffectStackError('INVALID_FILTER', 'effectId, effectType or kind is required');
  }
  const targets = new Set(resolveTargetClipIds(clips, clipIds));
  const next = clips.map((clip) => {
    if (!targets.has(clip.clip_id)) return clip;
    const stack = normalizeEffectStack(clip.effects).filter((layer) => {
      const idMatch = !effectId || layer.id === effectId;
      const typeMatch = !effectType || layer.type === effectType;
      const kindMatch = !kind || layer.kind === kind;
      return !(idMatch && typeMatch && kindMatch);
    });
    return withStack(clip, stack);
  });
  return { clips: next, appliedClipIds: [...targets] };
}

export function clearEffectsFromClips(clips, { clipIds = [] } = {}) {
  const targets = new Set(resolveTargetClipIds(clips, clipIds));
  const next = clips.map((clip) => (targets.has(clip.clip_id) ? withStack(clip, []) : clip));
  return { clips: next, appliedClipIds: [...targets] };
}

const num = (v, d = 0) => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return d;
};
const f3 = (v) => Number(v).toFixed(3);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const esc = (s) => String(s).replace(/[\\':,;\[\]=%]/g, (ch) => `\\${ch}`);

function colorFilters(params) {
  const brightness = clamp(num(params.brightness), -1, 1);
  const contrast = clamp(num(params.contrast), -1, 1);
  const saturation = clamp(num(params.saturation), -2, 2);
  const temperature = clamp(num(params.temperature), -1, 1);
  const tint = clamp(num(params.tint), -1, 1);
  const out = [`eq=brightness=${f3(brightness)}:contrast=${f3(1 + contrast)}:saturation=${f3(Math.max(0, 1 + saturation))}`];
  if (temperature !== 0) out.push(`colortemperature=temperature=${Math.round(6500 - temperature * 2500)}`);
  if (tint !== 0) out.push(`hue=h=${f3(tint * 12)}`);
  if (typeof params.lut === 'string' && params.lut.trim()) out.push(`lut3d=file=${esc(params.lut.trim())}`);
  return out;
}

function styleFilters(style, strength) {
  const k = clamp(num(strength, 1), 0, 1);
  if (k <= 0) return [];
  switch (style) {
    case '흑백': return [`hue=s=${f3(1 - k)}`];
    case '빈티지': return [
      `colorchannelmixer=rr=${f3(1 - 0.107 * k)}:rg=${f3(0.769 * k)}:rb=${f3(0.189 * k)}:gr=${f3(0.349 * k)}:gg=${f3(1 - 0.314 * k)}:gb=${f3(0.168 * k)}:br=${f3(0.272 * k)}:bg=${f3(0.534 * k)}:bb=${f3(1 - 0.869 * k)}`,
      `vignette=angle=${f3(0.6 * k)}`,
    ];
    case '필름': return [`noise=alls=${Math.round(18 * k)}:allf=t`, `vignette=angle=${f3(0.45 * k)}`];
    case '90년대': return [`noise=alls=${Math.round(26 * k)}:allf=t+u`, `eq=saturation=${f3(1 - 0.25 * k)}`];
    case '텔레비전': return [`hue=h=${f3(8 * k)}`, `eq=contrast=${f3(1 + 0.12 * k)}`];
    case '네온': return [`eq=saturation=${f3(1 + 0.5 * k)}:contrast=${f3(1 + 0.1 * k)}`, `unsharp=5:5:${f3(0.8 * k)}`];
    default: return [];
  }
}

export function effectStackVideoFilters(stack, context = {}) {
  const out = [];
  for (const layer of effectiveEffectLayers(stack)) {
    if (layer.kind !== EFFECT_KINDS.VIDEO) continue;
    const p = layer.params;
    switch (layer.type) {
      case 'fade': {
        const inSec = Math.max(0, num(p.fadeInSeconds ?? p.fade_in_seconds ?? p.fadeIn, 0));
        const outSec = Math.max(0, num(p.fadeOutSeconds ?? p.fade_out_seconds ?? p.fadeOut, 0));
        const curve = String(p.curve ?? p.fadeCurve ?? p.fade_curve ?? 'linear').toLowerCase() === 'smooth' ? 'smooth' : 'linear';
        const clipFrames = Math.max(0, Math.round(num(context.clipFrames, 0)));
        const fps = num(context.fps, 0);
        if (clipFrames > 0 && fps > 0) {
          const inFrames = Math.min(clipFrames, Math.max(0, Math.round(inSec * fps)));
          const outFrames = Math.min(clipFrames, Math.max(0, Math.round(outSec * fps)));
          if (inFrames === 0 && outFrames === 0) break;
          if (curve === 'linear') {
            if (inFrames > 0) out.push(`fade=t=in:start_frame=0:nb_frames=${inFrames}:color=black`);
            if (outFrames > 0) out.push(`fade=t=out:start_frame=${Math.max(0, clipFrames - outFrames)}:nb_frames=${outFrames}:color=black`);
          } else {
            let factor = '1';
            if (inFrames > 0) factor += `*if(lt(N,${inFrames}),sin(PI/2*N/${inFrames}),1)`;
            if (outFrames > 0) factor += `*if(gte(N,${Math.max(0, clipFrames - outFrames)}),sin(PI/2*(${clipFrames}-N)/${outFrames}),1)`;
            const lum = `16+(lum(X,Y)-16)*${factor}`;
            const cb = `128+(cb(X,Y)-128)*${factor}`;
            const cr = `128+(cr(X,Y)-128)*${factor}`;
            out.push(`geq=lum='${lum}':cb='${cb}':cr='${cr}'`);
          }
        } else {
          // Without clip frame/fps context, fade-out cannot use a numeric
          // start time (`st=0` would black out the clip right after the fade).
          // Reverse -> fade-in from zero -> reverse anchors the fade to the end.
          if (inSec > 0) out.push(`fade=t=in:st=0:d=${f3(inSec)}:color=black`);
          if (outSec > 0) out.push('reverse', `fade=t=in:st=0:d=${f3(outSec)}:color=black`, 'reverse');
        }
        break;
      }
      case 'color': out.push(...colorFilters(p)); break;
      case 'brightness': out.push(...colorFilters({ brightness: num(p.value ?? p.brightness) })); break;
      case 'contrast': out.push(...colorFilters({ contrast: num(p.value ?? p.contrast) })); break;
      case 'saturation': out.push(...colorFilters({ saturation: num(p.value ?? p.saturation) })); break;
      case 'temperature': out.push(...colorFilters({ temperature: num(p.value ?? p.temperature) })); break;
      case 'lut': {
        const file = String(p.file ?? p.lut ?? p.path ?? '').trim();
        if (String(p.mode ?? '').toLowerCase() === 'bw') out.push('hue=s=0');
        if (file) out.push(`lut3d=file=${esc(file)}`);
        break;
      }
      case 'skinGuard': {
        if (p.enabled === false) break;
        const level = String(p.level ?? 'standard').toLowerCase();
        const strength = clamp(num(p.strength, level === 'strong' ? 0.65 : 0.35), 0, 1);
        if (strength > 0) out.push(`colortemperature=temperature=${Math.round(6500 - strength * 0.1 * 2500)}`);
        break;
      }
      case 'grain': {
        const strength = clamp(num(p.strength ?? (String(p.preset ?? '') === 'editorial' ? 0.34 : String(p.preset ?? '') === 'subtle' ? 0.18 : 0), 0), 0, 1);
        if (strength > 0) out.push(`noise=alls=${Math.round(strength * 60)}:allf=t`);
        break;
      }
      case 'style':
      case 'look': out.push(...styleFilters(String(p.style ?? p.name ?? p.look ?? ''), p.strength ?? p.styleStrength ?? 1)); break;
      case 'mvBeatPunch': {
        // Preview/export use the same clip-local zoom envelope. zoompan emits
        // one output frame per input frame and preserves the project canvas.
        const fps = Math.max(1, num(p.fps, num(context.fps, 30)));
        const width = Math.max(16, Math.round(num(context.width, num(p.width, 1920))));
        const height = Math.max(16, Math.round(num(context.height, num(p.height, 1080))));
        const events = Array.isArray(p.events) ? p.events : [];
        if (events.length) {
          const terms = events.map((e) => {
            const frame = Math.max(0, Math.round(num(e.frame, 0)));
            const attack = Math.max(1, Math.round(num(e.attackFrames, 1)));
            const release = Math.max(attack + 1, Math.round(num(e.releaseFrames, attack + 1)));
            const peak = Math.max(1, num(e.peakScale, 1));
            const start = frame - attack;
            const end = frame + release;
            return `if(between(on,${start},${frame}),1+(${peak - 1})*(on-${start})/${attack},if(between(on,${frame},${end}),1+(${peak - 1})*(${end}-on)/${release},1))`;
          });
          const zoom = terms.join('*');
          out.push(`zoompan=z='${zoom}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${width}x${height}:fps=${f3(fps)}`);
        }
        break;
      }
      case 'chromaKey':
      case 'chroma': {
        if (p.enabled === false) break;
        const key = String(p.keyColor ?? p.key_color ?? p.color ?? '#00ff00').trim().replace(/^#/, '') || '00ff00';
        out.push(`chromakey=0x${key}:${f3(clamp(num(p.tolerance, 0.35), 0, 1))}:${f3(clamp(num(p.edgeSoftness ?? p.edge_softness, 0.2), 0, 1))}`);
        const spill = clamp(num(p.spill, 0.5), 0, 1);
        if (spill > 0) out.push(`despill=type=green:mix=${f3(spill)}:expand=0`);
        break;
      }
      case 'sharpen': out.push(`unsharp=5:5:${f3(clamp(num(p.amount ?? p.strength, 0.4), 0, 5))}`); break;
      case 'blur': out.push(`gblur=sigma=${f3(clamp(num(p.radius ?? p.strength ?? p.sigma, 5), 0, 100))}`); break;
      case 'noiseReduce':
      case 'denoise': {
        const s = clamp(num(p.strength, 0.3), 0, 1);
        out.push(`hqdn3d=${f3(1 + s * 4)}:${f3(1 + s * 3)}:${f3(2 + s * 6)}:${f3(2 + s * 5)}`);
        break;
      }
      case 'vignette': out.push(`vignette=angle=${f3(clamp(num(p.angle ?? p.strength, 0.5), 0, 1.5))}`); break;
      default: break;
    }
  }
  return out;
}

export function normalizeVolumeKeyframes(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const timeMs = Math.max(0, num(item.timeMs ?? item.time_ms ?? item.time, 0));
    const db = clamp(num(item.db ?? item.gainDb ?? item.gain_db ?? item.gain, 0), -60, 12);
    const easing = String(item.easing ?? 'linear').toLowerCase() === 'smooth' ? 'smooth' : 'linear';
    out.push({ timeMs, db, easing });
  }
  out.sort((a, b) => a.timeMs - b.timeMs);
  // Same timestamp: last write wins.
  const dedup = [];
  for (const kf of out) {
    if (dedup.length > 0 && dedup[dedup.length - 1].timeMs === kf.timeMs) dedup[dedup.length - 1] = kf;
    else dedup.push(kf);
  }
  return dedup;
}

export function sampleVolumeKeyframesDb(keyframes, timeMs) {
  const ks = normalizeVolumeKeyframes(keyframes);
  if (ks.length === 0) return 0;
  const t = Math.max(0, num(timeMs, 0));
  if (t <= ks[0].timeMs) return ks[0].db;
  if (t >= ks[ks.length - 1].timeMs) return ks[ks.length - 1].db;
  for (let i = 0; i < ks.length - 1; i += 1) {
    const a = ks[i];
    const b = ks[i + 1];
    if (t < a.timeMs || t > b.timeMs) continue;
    let u = (t - a.timeMs) / Math.max(1e-9, b.timeMs - a.timeMs);
    if (a.easing === 'smooth') u = u * u * (3 - 2 * u);
    return a.db + (b.db - a.db) * u;
  }
  return ks[ks.length - 1].db;
}

function volumeKeyframeExpression(keyframes) {
  const ks = normalizeVolumeKeyframes(keyframes);
  if (ks.length === 0) return null;
  if (ks.length === 1) return `pow(10,0.05*${f3(ks[0].db)})`;
  const db = (v) => f3(v);
  let expr = db(ks[ks.length - 1].db);
  for (let i = ks.length - 2; i >= 0; i -= 1) {
    const a = ks[i];
    const b = ks[i + 1];
    const dt = Math.max(1e-9, b.timeMs - a.timeMs);
    const u = `((t*1000-${f3(a.timeMs)})/${f3(dt)})`;
    const uExpr = a.easing === 'smooth' ? `(${u}*${u}*(3-2*${u}))` : u;
    const seg = `${db(a.db)}+(${db(b.db)}-${db(a.db)})*${uExpr}`;
    expr = `if(lt(t*1000,${f3(b.timeMs)}),${seg},${expr})`;
  }
  expr = `if(lt(t*1000,${f3(ks[0].timeMs)}),${db(ks[0].db)},${expr})`;
  return `pow(10,0.05*(${expr}))`;
}

function atempoChain(tempo) {
  const out = [];
  let t = tempo;
  while (t > 2.0 + 1e-9) {
    out.push('atempo=2.000');
    t /= 2.0;
  }
  while (t < 0.5 - 1e-9) {
    out.push('atempo=0.500');
    t /= 0.5;
  }
  if (Math.abs(t - 1.0) > 1e-6) out.push(`atempo=${f3(t)}`);
  return out;
}

export function effectStackAudioFilters(stack, sampleRate = 48000) {
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 384000) sampleRate = 48000;
  const out = [];
  for (const layer of effectiveEffectLayers(stack)) {
    if (layer.kind !== EFFECT_KINDS.AUDIO) continue;
    const p = layer.params;
    switch (layer.type) {
      case 'gain':
      case 'volume': {
        const db = num(p.gainDb ?? p.gain_db ?? p.db ?? p.gain, 0);
        if (db !== 0) out.push(`volume=${f3(db)}dB`);
        break;
      }
      case 'fade': {
        const inSec = Math.max(0, num(p.fadeInSeconds ?? p.fade_in_seconds ?? p.fadeIn, 0));
        const outSec = Math.max(0, num(p.fadeOutSeconds ?? p.fade_out_seconds ?? p.fadeOut, 0));
        const curve = String(p.curve ?? p.fadeCurve ?? p.fade_curve ?? 'linear').toLowerCase() === 'smooth' ? 'qsin' : 'tri';
        if (inSec > 0) out.push(`afade=t=in:st=0:d=${f3(inSec)}:curve=${curve}`);
        if (outSec > 0) out.push('areverse', `afade=t=in:st=0:d=${f3(outSec)}:curve=${curve}`, 'areverse');
        break;
      }
      case 'volumeKeyframes':
      case 'volumeEnvelope': {
        const expr = volumeKeyframeExpression(p.keyframes ?? p.points);
        if (expr) out.push(`volume='${expr}':eval=frame`);
        break;
      }
      case 'eq':
      case 'equalizer': {
        const lowDb = clamp(num(p.lowDb ?? p.low_db ?? p.bassDb ?? p.bass, 0), -20, 20);
        const highDb = clamp(num(p.highDb ?? p.high_db ?? p.trebleDb ?? p.treble, 0), -20, 20);
        const lowF = Math.round(clamp(num(p.lowFreqHz ?? p.low_freq_hz ?? p.lowFreq ?? p.low_freq, 120), 20, 20000));
        const highF = Math.round(clamp(num(p.highFreqHz ?? p.high_freq_hz ?? p.highFreq ?? p.high_freq, 8000), 20, 20000));
        if (lowDb !== 0) out.push(`bass=g=${f3(lowDb)}:f=${lowF}`);
        if (highDb !== 0) out.push(`treble=g=${f3(highDb)}:f=${highF}`);
        break;
      }
      case 'noiseReduction':
      case 'denoise': {
        const strength = clamp(num(p.strength ?? p.amount ?? p.nr, 0.5), 0, 1);
        if (strength > 0) out.push(`afftdn=nr=${f3(1 + strength * 24)}:nf=-50`);
        break;
      }
      case 'pitchSpeed':
      case 'pitch': {
        const speed = clamp(num(p.speed ?? p.tempo ?? p.rate, 1), 0.25, 4);
        const semis = clamp(num(p.pitchSemitones ?? p.pitch_semitones ?? p.pitch ?? p.semitones, 0), -12, 12);
        const preserve = p.preservePitch !== false && p.preserve_pitch !== false;
        const pSemi = 2 ** (semis / 12);
        const rate = preserve ? pSemi : speed * pSemi;
        const tempo = preserve ? speed / rate : 1 / pSemi;
        if (Math.abs(rate - 1) > 1e-6) {
          out.push(`asetrate=${sampleRate}*${rate.toFixed(6)}`, `aresample=${sampleRate}`);
        }
        if (Math.abs(tempo - 1) > 1e-6) out.push(...atempoChain(tempo));
        break;
      }
      case 'highpass': out.push(`highpass=f=${Math.round(Math.max(1, num(p.frequency ?? p.freq ?? p.hz, 80)))}`); break;
      case 'lowpass': out.push(`lowpass=f=${Math.round(Math.max(1, num(p.frequency ?? p.freq ?? p.hz, 12000)))}`); break;
      case 'compressor': {
        const thresholdDb = num(p.thresholdDb ?? p.threshold_db ?? p.threshold, -18);
        const threshold = clamp(10 ** (thresholdDb / 20), 0.000976, 1);
        out.push(`acompressor=threshold=${f3(threshold)}:ratio=${f3(clamp(num(p.ratio, 4), 1, 20))}:attack=${f3(Math.max(0.01, num(p.attackMs ?? p.attack_ms ?? p.attack, 20)))}:release=${f3(Math.max(0.01, num(p.releaseMs ?? p.release_ms ?? p.release, 250)))}`);
        break;
      }
      case 'limiter': {
        const limit = clamp(10 ** (num(p.limitDb ?? p.limit_db ?? p.limit, -1) / 20), 0.001, 1);
        out.push(`alimiter=limit=${f3(limit)}`);
        break;
      }
      case 'noiseGate':
      case 'gate': {
        const threshold = clamp(10 ** (num(p.thresholdDb ?? p.threshold_db ?? p.threshold, -40) / 20), 0.000976, 1);
        out.push(`agate=threshold=${f3(threshold)}:ratio=${f3(clamp(num(p.ratio, 2), 1, 20))}:attack=${f3(Math.max(0.01, num(p.attackMs ?? p.attack_ms ?? p.attack, 10)))}:release=${f3(Math.max(0.01, num(p.releaseMs ?? p.release_ms ?? p.release, 100)))}`);
        break;
      }
      case 'echo':
      case 'reverb': {
        const delay = clamp(num(p.delayMs ?? p.delay_ms ?? p.delay, 120), 1, 900);
        const decay = clamp(num(p.decay, 0.4), 0, 0.95);
        out.push(`aecho=1.0:1.0:${f3(delay)}:${f3(decay)}`);
        break;
      }
      case 'pan': {
        const pan = clamp(num(p.pan, 0), -1, 1);
        out.push(`pan=stereo|c0=${f3(Math.sqrt(Math.max(0, (1 - pan) / 2)))}*c0|c1=${f3(Math.sqrt(Math.max(0, (1 + pan) / 2)))}*c1`);
        break;
      }
      default: break;
    }
  }
  return out;
}

/** CSS filter string for live preview; mirrors effectStackVideoFilters order. */
export function effectStackCssFilter(stack) {
  const parts = [];
  for (const layer of effectiveEffectLayers(stack)) {
    if (layer.kind !== EFFECT_KINDS.VIDEO) continue;
    const p = layer.params;
    if (layer.type === 'color' || layer.type === 'brightness' || layer.type === 'contrast' || layer.type === 'saturation' || layer.type === 'temperature') {
      const b = clamp(num(p.brightness ?? (layer.type === 'brightness' ? p.value : 0)), -1, 1);
      const c = clamp(num(p.contrast ?? (layer.type === 'contrast' ? p.value : 0)), -1, 1);
      const s = clamp(num(p.saturation ?? (layer.type === 'saturation' ? p.value : 0)), -2, 2);
      const temp = clamp(num(p.temperature ?? (layer.type === 'temperature' ? p.value : 0)), -1, 1);
      const tint = clamp(num(p.tint), -1, 1);
      parts.push(`brightness(${f3(1 + b)})`, `contrast(${f3(1 + c)})`, `saturate(${f3(Math.max(0, 1 + s))})`, `hue-rotate(${(temp * -18 + tint * 12).toFixed(1)}deg)`);
    } else if (layer.type === 'style' || layer.type === 'look') {
      const k = clamp(num(p.strength ?? p.styleStrength, 1), 0, 1);
      const style = String(p.style ?? p.name ?? '');
      if (style === '흑백') parts.push(`saturate(${f3(Math.max(0, 1 - k))})`);
      else if (style === '빈티지' || style === '필름' || style === '90년대') parts.push(`sepia(${f3(0.45 * k)})`);
      else if (style === '네온') parts.push(`saturate(${f3(1 + 0.5 * k)})`, `contrast(${f3(1 + 0.1 * k)})`);
      else if (style === '텔레비전') parts.push(`hue-rotate(${(8 * k).toFixed(1)}deg)`, `contrast(${f3(1 + 0.12 * k)})`);
    } else if (layer.type === 'blur') {
      parts.push(`blur(${clamp(num(p.radius ?? p.strength, 5), 0, 50)}px)`);
    } else if (layer.type === 'lut') {
      const mix = clamp(num(p.mix, 0.7), 0, 1);
      const bw = String(p.mode ?? '').toLowerCase() === 'bw';
      if (bw) parts.push(`grayscale(${f3(mix)})`);
      parts.push(`contrast(${f3(1 + (bw ? 0.06 : 0.08) * mix)})`, `saturate(${f3(Math.max(0, bw ? 1 - mix : 1 - 0.06 * mix))})`);
    } else if (layer.type === 'grain') {
      // CSS grain is rendered as an overlay; preview keeps the same strength value.
    } else if (layer.type === 'vignette') {
      // CSS vignette is rendered as an overlay; preview keeps the same angle value.
    } else if (layer.type === 'skinGuard') {
      if (p.enabled !== false) parts.push(`sepia(${f3(0.05 * clamp(num(p.strength, 0.35), 0, 1))})`);
    }
  }
  return parts.join(' ');
}

export function stackSummary(stack) {
  const layers = normalizeEffectStack(stack);
  return {
    count: layers.length,
    active: layers.filter((l) => l.enabled && !l.bypass).length,
    video: layers.filter((l) => l.kind === 'video').length,
    audio: layers.filter((l) => l.kind === 'audio').length,
    ids: layers.map((l) => l.id),
    types: layers.map((l) => `${l.kind}:${l.type}`),
  };
}
