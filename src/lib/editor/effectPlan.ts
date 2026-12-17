/**
 * Deterministic effect recipe: every UI effect is also an AI-callable JSON
 * plan. Same recipe => same preview filter and same render filter plan.
 */
export interface ColorGrade { brightness: number; contrast: number; saturation: number; temperature: number; tint: number; lut: string; }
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
/** Deterministic ffmpeg filter plan for render (AI recipe). */
export function renderFilterPlan(r: EffectRecipe): string[] {
  const c = effectiveColor(r);
  const plan = [`eq=brightness=${c.brightness.toFixed(3)}:contrast=${(1 + c.contrast).toFixed(3)}:saturation=${Math.max(0, 1 + c.saturation).toFixed(3)}`];
  if (c.temperature !== 0 || c.tint !== 0) plan.push(`colortemperature=temperature=${Math.round(6500 - c.temperature * 2500)}`);
  if (c.lut) plan.push(`lut3d=file=${c.lut}`);
  if (r.chroma.enabled) plan.push(`chromakey=${r.chroma.keyColor.replace('#', '0x')}:${r.chroma.tolerance.toFixed(2)}:${r.chroma.edgeSoftness.toFixed(2)}`);
  if (r.style !== '없음' && r.styleStrength > 0) plan.push(`style:${r.style}@${r.styleStrength.toFixed(2)}`);
  return plan;
}
export interface ExportSettings { format: 'mp4' | 'mov' | 'gif'; aspect: '16:9' | '9:16' | '1:1'; width: number; height: number; fps: number; bitrateMbps: number; }
export function exportDimensions(aspect: ExportSettings['aspect'], base: number): { width: number; height: number } {
  const b = Math.max(144, Math.round(base / 2) * 2);
  if (aspect === '9:16') return { width: Math.round((b * 9) / 16 / 2) * 2, height: b };
  if (aspect === '1:1') return { width: b, height: b };
  return { width: b, height: Math.round((b * 9) / 16 / 2) * 2 };
}
