/**
 * Deterministic effect recipe: every UI effect is also an AI-callable JSON
 * plan. Same recipe => same preview filter and same render filter plan.
 */
export interface ColorGrade { brightness: number; contrast: number; saturation: number; temperature: number; tint: number; lut: string; }
import { effectStackAudioFilters, effectStackVideoFilters } from '../../modules/effect-stack.mjs';

export interface EffectRecipe {
  clipId: string;
  color: ColorGrade;
  preset: string;
  presetStrength: number;
  style: string;
  styleStrength: number;
  chroma: { enabled: boolean; keyColor: string; tolerance: number; edgeSoftness: number; spill: number };
  sticker: { label: string; xPct: number; yPct: number; scale: number; rotation: number; opacity: number };
  textOverlay: { text: string; xPct: number; yPct: number; sizePx: number; color: string; font: string };
  /** Optional ordered non-destructive effect stack (video/audio). */
  effectStack?: import('./types').EffectLayer[];
}
export const COLOR_PRESETS: Record<string, Partial<ColorGrade>> = {
  '자연스럽게': { brightness: 0.02, contrast: 0.05, saturation: 0.05, temperature: 0, tint: 0 },
  '따뜻하게': { brightness: 0.03, contrast: 0.03, saturation: 0.08, temperature: 0.35, tint: 0.05 },
  '차갑게': { brightness: 0, contrast: 0.06, saturation: 0.02, temperature: -0.35, tint: -0.03 },
  '영화처럼': { brightness: -0.03, contrast: 0.18, saturation: -0.12, temperature: -0.08, tint: 0.04 },
  '쇼츠용 쨍하게': { brightness: 0.05, contrast: 0.16, saturation: 0.28, temperature: 0.05, tint: 0 },
};
export const STYLE_LOOKS = ['없음', '필름', '90년대', '텔레비전', '흑백', '빈티지', '네온'] as const;
export const STICKERS = ['⭐', '❤️', '🔥', '👍', '🎬', '✨', '💬', '📌'] as const;

export function defaultEffectRecipe(clipId: string): EffectRecipe {
  return {
    clipId,
    color: { brightness: 0, contrast: 0, saturation: 0, temperature: 0, tint: 0, lut: '' },
    preset: '자연스럽게', presetStrength: 0,
    style: '없음', styleStrength: 0,
    chroma: { enabled: false, keyColor: '#00ff00', tolerance: 0.35, edgeSoftness: 0.2, spill: 0.5 },
    sticker: { label: '', xPct: 82, yPct: 16, scale: 1, rotation: 0, opacity: 1 },
    textOverlay: { text: '', xPct: 50, yPct: 82, sizePx: 42, color: '#ffffff', font: 'sans-serif' },
  };
}
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Number(v) || 0));
export function normalizeEffectRecipe(r: EffectRecipe): EffectRecipe {
  return {
    ...r,
    color: {
      brightness: clamp(r.color.brightness, -1, 1), contrast: clamp(r.color.contrast, -1, 1),
      saturation: clamp(r.color.saturation, -1, 2), temperature: clamp(r.color.temperature, -1, 1),
      tint: clamp(r.color.tint, -1, 1), lut: String(r.color.lut ?? ''),
    },
    presetStrength: clamp(r.presetStrength, 0, 1),
    styleStrength: clamp(r.styleStrength, 0, 1),
    chroma: { ...r.chroma, tolerance: clamp(r.chroma.tolerance, 0, 1), edgeSoftness: clamp(r.chroma.edgeSoftness, 0, 1), spill: clamp(r.chroma.spill, 0, 1) },
    sticker: { ...r.sticker, xPct: clamp(r.sticker.xPct, 0, 100), yPct: clamp(r.sticker.yPct, 0, 100), scale: clamp(r.sticker.scale, 0.1, 5), rotation: clamp(r.sticker.rotation, -180, 180), opacity: clamp(r.sticker.opacity, 0, 1) },
    textOverlay: { ...r.textOverlay, xPct: clamp(r.textOverlay.xPct, 0, 100), yPct: clamp(r.textOverlay.yPct, 0, 100), sizePx: clamp(r.textOverlay.sizePx, 10, 200) },
  };
}
export function effectiveColor(r: EffectRecipe): ColorGrade {
  const p = COLOR_PRESETS[r.preset] ?? {};
  const k = clamp(r.presetStrength, 0, 1);
  const mix = (base: number, add?: number) => base + (add ?? 0) * k;
  return {
    brightness: mix(r.color.brightness, p.brightness), contrast: mix(r.color.contrast, p.contrast),
    saturation: mix(r.color.saturation, p.saturation), temperature: mix(r.color.temperature, p.temperature),
    tint: mix(r.color.tint, p.tint), lut: r.color.lut,
  };
}
/** CSS filter for live preview; mirrors the render filter plan below. */
export function previewCssFilter(r: EffectRecipe): string {
  const c = effectiveColor(r);
  const styleSat = r.style === '흑백' ? -1 * r.styleStrength : r.style === '빈티지' ? -0.35 * r.styleStrength : r.style === '네온' ? 0.5 * r.styleStrength : 0;
  const sepia = r.style === '필름' || r.style === '90년대' || r.style === '빈티지' ? 0.45 * r.styleStrength : 0;
  const hue = c.temperature * -18 + c.tint * 12 + (r.style === '텔레비전' ? 8 * r.styleStrength : 0);
  return `brightness(${(1 + c.brightness).toFixed(3)}) contrast(${(1 + c.contrast).toFixed(3)}) saturate(${Math.max(0, 1 + c.saturation + styleSat).toFixed(3)}) sepia(${sepia.toFixed(3)}) hue-rotate(${hue.toFixed(1)}deg)`;
}
function escapeFilterValue(s: string): string {
  return s.replace(/[\\':,;\[\]=%]/g, (ch) => `\\${ch}`);
}
function styleFilters(style: string, strength: number): string[] {
  const k = clamp(strength, 0, 1);
  if (k <= 0) return [];
  const f = (v: number) => v.toFixed(3);
  switch (style) {
    case '흑백': return [`hue=s=${f(1 - k)}`];
    case '빈티지': return [
      `colorchannelmixer=rr=${f(1 - 0.107 * k)}:rg=${f(0.769 * k)}:rb=${f(0.189 * k)}:gr=${f(0.349 * k)}:gg=${f(1 - 0.314 * k)}:gb=${f(0.168 * k)}:br=${f(0.272 * k)}:bg=${f(0.534 * k)}:bb=${f(1 - 0.869 * k)}`,
      `vignette=angle=${f(0.6 * k)}`,
    ];
    case '필름': return [`noise=alls=${Math.round(18 * k)}:allf=t`, `vignette=angle=${f(0.45 * k)}`];
    case '90년대': return [`noise=alls=${Math.round(26 * k)}:allf=t+u`, `eq=saturation=${f(1 - 0.25 * k)}`];
    case '텔레비전': return [`hue=h=${f(8 * k)}`, `eq=contrast=${f(1 + 0.12 * k)}`];
    case '네온': return [`eq=saturation=${f(1 + 0.5 * k)}:contrast=${f(1 + 0.1 * k)}`, `unsharp=5:5:${f(0.8 * k)}`];
    default: return [];
  }
}
/**
 * Deterministic ffmpeg filter plan for render (AI recipe). Mirrors
 * engine/crates/montacut-media/src/effect_render.rs clip_effect_filters:
 * same recipe JSON => same filter list in preview tooling and engine render.
 */
export function renderFilterPlan(r: EffectRecipe): string[] {
  const c = effectiveColor(r);
  const plan = [`eq=brightness=${c.brightness.toFixed(3)}:contrast=${(1 + c.contrast).toFixed(3)}:saturation=${Math.max(0, 1 + c.saturation).toFixed(3)}`];
  if (c.temperature !== 0) plan.push(`colortemperature=temperature=${Math.round(6500 - c.temperature * 2500)}`);
  if (c.tint !== 0) plan.push(`hue=h=${(c.tint * 12).toFixed(3)}`);
  if (c.lut.trim()) plan.push(`lut3d=file=${escapeFilterValue(c.lut.trim())}`);
  if (r.chroma.enabled) {
    const key = r.chroma.keyColor.replace('#', '') || '00ff00';
    plan.push(`chromakey=0x${key}:${clamp(r.chroma.tolerance, 0, 1).toFixed(3)}:${clamp(r.chroma.edgeSoftness, 0, 1).toFixed(3)}`);
    if (r.chroma.spill > 0) plan.push(`despill=type=green:mix=${clamp(r.chroma.spill, 0, 1).toFixed(3)}:expand=0`);
  }
  plan.push(...styleFilters(r.style, r.styleStrength));
  if (Array.isArray(r.effectStack) && r.effectStack.length > 0) {
    plan.push(...(effectStackVideoFilters(r.effectStack) as string[]));
  }
  return plan;
}
export interface ExportSettings { format: 'mp4' | 'mov' | 'gif'; aspect: string; width: number; height: number; fps: number; bitrateMbps: number; }
export function exportDimensionsForProject(
  aspect: ExportSettings['aspect'],
  base: number,
  projectAspect: string,
  projectWidth: number,
  projectHeight: number,
): { width: number; height: number } {
  const projectId = projectAspect?.trim() || '';
  const longEdge = Math.max(projectWidth, projectHeight);
  if (
    projectId === aspect && base === longEdge &&
    Number.isInteger(projectWidth) && Number.isInteger(projectHeight) &&
    projectWidth >= 16 && projectHeight >= 16 && projectWidth <= 16384 && projectHeight <= 16384 &&
    projectWidth % 2 === 0 && projectHeight % 2 === 0
  ) {
    return { width: projectWidth, height: projectHeight };
  }
  return exportDimensions(aspect, base);
}
export function exportDimensions(aspect: ExportSettings['aspect'], base: number): { width: number; height: number } {
  // Keep pixel rounding byte-identical with the aspect popup module
  // (resolutionFor): both long and short sides use evenCeil after rounding.
  const evenCeil = (n: number) => Math.ceil(n / 2) * 2;
  const clamp = (n: number) => Math.max(16, Math.min(16384, evenCeil(Math.max(16, n))));
  const ratios: Record<string, number> = {
    '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:5': 4 / 5,
    '21:9': 21 / 9, '2.33:1': 21 / 9, '240:100': 21 / 9,
    '2.39:1': 2.39, '239:100': 2.39,
  };
  const ratio = ratios[aspect] ?? 16 / 9;
  const requested = Number.isFinite(base) && base > 0 ? base : 1920;
  if (Math.abs(ratio - 1) < 1e-9) {
    const side = clamp(requested);
    return { width: side, height: side };
  }
  const long = clamp(requested);
  if (ratio < 1) return { width: clamp(Math.round(long * ratio)), height: long };
  return { width: long, height: clamp(Math.round(long / ratio)) };
}

export interface ExportRenderPlan {
  format: ExportSettings['format'];
  width: number; height: number; fps: number; bitrateKbps: number;
  outputFilter: string;
  encodeArgs: string[];
  clipFilters: { clipId: string; filters: string[] }[];
  audioFilters: { clipId: string; filters: string[] }[];
  textOverlays: { clipId: string; kind: 'text' | 'sticker'; text: string }[];
  planHash: string;
}
function fnv1aHex(text: string): string {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= BigInt(byte);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}
/**
 * Deterministic export+effect render plan (AI-callable): same settings and
 * same recipes (any input order) => identical plan and planHash. The engine
 * builds the same plan from the same JSON in effect_render.rs.
 */
export function buildExportRenderPlan(settings: ExportSettings, recipes: EffectRecipe[]): ExportRenderPlan {
  const width = Math.max(16, Math.min(16384, Math.round(settings.width))) & ~1;
  const height = Math.max(16, Math.min(16384, Math.round(settings.height))) & ~1;
  const fps = Math.max(1, Math.min(120, Math.round(settings.fps)));
  const bitrateKbps = Math.round(clamp(settings.bitrateMbps, 0.1, 200) * 1000);
  const byClip = new Map<string, string[]>();
  const audioByClip = new Map<string, string[]>();
  for (const r of recipes) {
    const normalized = normalizeEffectRecipe(r);
    byClip.set(r.clipId, renderFilterPlan(normalized));
    const audio = effectStackAudioFilters(normalized.effectStack ?? []) as string[];
    if (audio.length > 0) audioByClip.set(r.clipId, audio);
  }
  const clipFilters = [...byClip.entries()].sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([clipId, filters]) => ({ clipId, filters }));
  const audioFilters = [...audioByClip.entries()].sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([clipId, filters]) => ({ clipId, filters }));
  // Text/sticker render as PNG overlays in the engine (no drawtext locally).
  type OverlayEntry = { clipId: string; kind: 'text' | 'sticker'; text: string };
  const textOverlays: OverlayEntry[] = [];
  for (const r of recipes) {
    if (r.textOverlay.text.trim()) textOverlays.push({ clipId: r.clipId, kind: 'text', text: r.textOverlay.text.trim() });
    if (r.sticker.label.trim()) textOverlays.push({ clipId: r.clipId, kind: 'sticker', text: r.sticker.label.trim() });
    for (const layer of r.effectStack ?? []) {
      if (layer.enabled === false || layer.bypass === true || layer.kind === 'audio') continue;
      const p = (layer.params ?? {}) as Record<string, unknown>;
      if (layer.type === 'text') {
        const text = String(p.text ?? '').trim();
        if (text) textOverlays.push({ clipId: r.clipId, kind: 'text', text });
      } else if (layer.type === 'sticker') {
        const text = String(p.label ?? p.text ?? '').trim();
        if (text) textOverlays.push({ clipId: r.clipId, kind: 'sticker', text });
      }
    }
  }
  textOverlays.sort((a, b) => (a.clipId < b.clipId ? -1 : a.clipId > b.clipId ? 1 : a.kind < b.kind ? -1 : 1));
  const outputFilter = `scale=w=${width}:h=${height}:flags=bicubic+accurate_rnd+bitexact,setsar=1,fps=${fps}:round=near`;
  const encodeArgs = ['-r', String(fps), '-b:v', `${bitrateKbps}k`, '-maxrate', `${bitrateKbps}k`, '-bufsize', `${bitrateKbps * 2}k`];
  if (settings.format === 'mov') encodeArgs.push('-f', 'mov');
  else if (settings.format === 'gif') encodeArgs.push('-an', '-f', 'gif');
  else encodeArgs.push('-movflags', '+faststart', '-f', 'mp4');
  const canonical = `${settings.format}|${width}x${height}|${fps}|${bitrateKbps}|${outputFilter}`
    + clipFilters.map((c) => `|${c.clipId}=${c.filters.join(',')}`).join('')
    + audioFilters.map((c) => `|a:${c.clipId}=${c.filters.join(',')}`).join('')
    + textOverlays.map((o) => `|${o.clipId}:${o.kind}=${o.text}`).join('');
  return { format: settings.format, width, height, fps, bitrateKbps, outputFilter, encodeArgs, clipFilters, audioFilters, textOverlays, planHash: fnv1aHex(canonical) };
}
/** Saved effect recipes (EffectsPanel localStorage), for render requests. */
export function loadSavedEffectRecipes(): EffectRecipe[] {
  try {
    const all = JSON.parse(localStorage.getItem('montacut-effect-recipes') ?? '{}') as Record<string, EffectRecipe>;
    return Object.values(all).map((r) => normalizeEffectRecipe({ ...defaultEffectRecipe(r.clipId), ...r }));
  } catch { return []; }
}
