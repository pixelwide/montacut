import { describe, expect, it } from 'vitest';
import { buildExportRenderPlan, defaultEffectRecipe, exportDimensions, exportDimensionsForProject, normalizeEffectRecipe, previewCssFilter, renderFilterPlan, type ExportSettings } from './effectPlan';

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
    expect(exportDimensions('9:16', 1000)).toEqual({ width: 564, height: 1000 });
    expect(exportDimensions('16:9', 1000)).toEqual({ width: 1000, height: 564 });
    expect(exportDimensions('4:5', 1000)).toEqual({ width: 800, height: 1000 });
    expect(exportDimensions('21:9', 1000)).toEqual({ width: 1000, height: 430 });
    expect(exportDimensions('2.39:1', 1000)).toEqual({ width: 1000, height: 418 });
    expect(exportDimensionsForProject('16:9', 1000, '16:9', 1000, 562)).toEqual({ width: 1000, height: 562 });
    expect(exportDimensionsForProject('9:16', 1000, '9:16', 562, 1000)).toEqual({ width: 562, height: 1000 });
    expect(exportDimensionsForProject('16:9', 1000, '9:16', 562, 1000)).toEqual({ width: 1000, height: 564 });
    // Odd project dims fall back to even export dims and match the render plan.
    const oddDims = exportDimensionsForProject('16:9', 1001, '16:9', 1001, 563);
    const oddPlan = buildExportRenderPlan(
      { format: 'mp4', aspect: '16:9', width: oddDims.width, height: oddDims.height, fps: 30, bitrateMbps: 8 }, []);
    expect({ width: oddPlan.width, height: oddPlan.height }).toEqual(oddDims);
  });
  it('render plan preserves max range boundary 16384 and exact odd-ish project dims', () => {
    const plan = buildExportRenderPlan(
      { format: 'mp4', aspect: '16:9', width: 1000, height: 562, fps: 30, bitrateMbps: 8 }, []);
    expect({ width: plan.width, height: plan.height }).toEqual({ width: 1000, height: 562 });
    const maxPlan = buildExportRenderPlan(
      { format: 'mp4', aspect: '16:9', width: 16384, height: 9216, fps: 30, bitrateMbps: 8 }, []);
    expect({ width: maxPlan.width, height: maxPlan.height }).toEqual({ width: 16384, height: 9216 });
  });
  it('render plan covers style/chroma/sticker/text with real ffmpeg filters', () => {
    const r = defaultEffectRecipe('c3');
    r.style = '필름'; r.styleStrength = 0.5;
    r.chroma.enabled = true;
    r.sticker.label = '⭐';
    r.textOverlay.text = '안녕: 세상';
    const joined = renderFilterPlan(r).join(',');
    expect(joined).toContain('noise=alls=9');
    expect(joined).toContain('chromakey=0x00ff00:0.350:0.200');
    expect(joined).toContain('despill=');
    expect(joined).not.toContain('drawtext');
    const plan = buildExportRenderPlan(
      { format: 'mp4', aspect: '16:9', width: 1920, height: 1080, fps: 30, bitrateMbps: 16 }, [r]);
    expect(plan.textOverlays).toEqual([
      { clipId: 'c3', kind: 'sticker', text: '⭐' },
      { clipId: 'c3', kind: 'text', text: '안녕: 세상' },
    ]);
    expect(joined).not.toContain('style:');
  });
  it('export render plan is deterministic regardless of recipe order', () => {
    const settings: ExportSettings = { format: 'mov', aspect: '9:16', width: 1080, height: 1920, fps: 60, bitrateMbps: 8 };
    const a = buildExportRenderPlan(settings, [defaultEffectRecipe('c2'), defaultEffectRecipe('c1')]);
    const b = buildExportRenderPlan(settings, [defaultEffectRecipe('c1'), defaultEffectRecipe('c2')]);
    expect(a).toEqual(b);
    expect(a.outputFilter).toContain('scale=w=1080:h=1920');
    expect(a.outputFilter).toContain('fps=60');
    expect(a.encodeArgs).toContain('8000k');
    expect(a.encodeArgs.join(' ')).toContain('-f mov');
    const other = buildExportRenderPlan({ ...settings, format: 'mp4' }, []);
    expect(other.planHash).not.toBe(a.planHash);
  });
});
