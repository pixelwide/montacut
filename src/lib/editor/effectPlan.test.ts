import { describe, expect, it } from 'vitest';
import { defaultEffectRecipe, exportDimensions, normalizeEffectRecipe, previewCssFilter, renderFilterPlan } from './effectPlan';

describe('effect recipe (AI-callable, deterministic)', () => {
  it('same recipe gives same preview and render plan', () => {
    const r = defaultEffectRecipe('c1');
    r.preset = '쇼츠용 쨍하게'; r.presetStrength = 0.8; r.style = '필름'; r.styleStrength = 0.5;
    expect(previewCssFilter(r)).toBe(previewCssFilter(structuredClone(r)));
    expect(renderFilterPlan(r)).toEqual(renderFilterPlan(structuredClone(r)));
    expect(previewCssFilter(r)).toContain('saturate(1.224)');
  });
  it('clamps out-of-range values and plans chroma/LUT', () => {
    const r = defaultEffectRecipe('c2');
    r.color.brightness = 5; r.chroma.enabled = true; r.color.lut = 'look.cube';
    const n = normalizeEffectRecipe(r);
    expect(n.color.brightness).toBe(1);
    expect(renderFilterPlan(n).join(' ')).toContain('chromakey=0x00ff00');
    expect(renderFilterPlan(n).join(' ')).toContain('lut3d=file=look.cube');
  });
  it('export dimensions follow aspect', () => {
    expect(exportDimensions('16:9', 1920)).toEqual({ width: 1920, height: 1080 });
    expect(exportDimensions('9:16', 1920)).toEqual({ width: 1080, height: 1920 });
    expect(exportDimensions('1:1', 1080)).toEqual({ width: 1080, height: 1080 });
  });
});
