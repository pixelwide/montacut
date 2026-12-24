import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('EditorShell wires p63 visualizer analysis, preview overlay, timeline energy and clip render', () => {
  const shell = read('src/components/editor/EditorShell.svelte');
  assert.match(shell, /from '\.\.\/\.\.\/modules\/sound-visualizer\.mjs'/);
  assert.match(shell, /loadVisualizerSettings/);
  assert.match(shell, /saveVisualizerSettings/);
  assert.match(shell, /analyzeForVisualizer/);
  assert.match(shell, /buildVisualizerSequence/);
  assert.match(shell, /buildVisualizerRenderRequest/);
  assert.match(shell, /renderVisualizerClip/);
  assert.match(shell, /fetch\('\/api\/audio\/preview_wav'/);
  assert.match(shell, /visualizerEnabled=\{visualizerSettings\.enabled\}/);
  assert.match(shell, /visualizerSequence=\{visualizerSequence\}/);
  assert.match(shell, /onVisualizerRectChange=\{updateVisualizerRect\}/);
  assert.match(shell, /onVisualizerRender=\{handleVisualizerRender\}/);
  assert.match(shell, /visualizerEnergy=\{visualizerEnergy\}/);
  assert.match(shell, /visualizerBeatTimes=\{visualizerBeats\}/);
  assert.match(shell, /timeline_start_frame: playheadFrame/);
  assert.match(shell, /add_to_timeline: true/);
});

test('ViewerPanel renders an interactive transparent visualizer canvas with drag and resize', () => {
  const viewer = read('src/components/editor/ViewerPanel.svelte');
  assert.match(viewer, /data-testid="visualizer-overlay"/);
  assert.match(viewer, /drawVisualizerFrame\(ctx, frame, visOptions, w, h\)/);
  assert.match(viewer, /visualizerResizeHandleAt/);
  assert.match(viewer, /moveVisualizerRect\(visDrag\.rect, dx, dy\)/);
  assert.match(viewer, /resizeVisualizerRect\(visDrag\.rect, visDrag\.mode, dx, dy\)/);
  assert.match(viewer, /onpointerdown=\{handleVisPointerDown\}/);
  assert.match(viewer, /onpointermove=\{handleVisPointerMove\}/);
  assert.match(viewer, /onpointerup=\{handleVisPointerUp\}/);
  assert.match(viewer, /data-testid="preview-overlay-visualizer"/);
  assert.match(viewer, /data-rect-x=\{visOptions\.rect\.x\}/);
  assert.match(viewer, /\.visualizer-canvas\s*\{[\s\S]*?position:\s*absolute;[\s\S]*?touch-action:\s*none;/);
  // Live bars yield to the engine-composited clip when a visualizer clip is active.
  assert.match(viewer, /activeVisualizerClip && !visDrag/);
});

test('VisualizerPanel exposes styles, speed, colors, peak hold, position/size and render button', () => {
  const panel = read('src/components/editor/VisualizerPanel.svelte');
  for (const style of ['bars', 'mirror', 'waveform', 'radial', 'dots']) {
    assert.match(panel, new RegExp(`data-testid=\\{\`visualizer-style-\\$\\{style\\.id\\}\`\\}`));
  }
  for (const id of [
    'visualizer-enabled',
    'visualizer-bar-count',
    'visualizer-reaction-speed',
    'visualizer-sensitivity',
    'visualizer-glow',
    'visualizer-primary-color',
    'visualizer-secondary-color',
    'visualizer-peak-color',
    'visualizer-peak-hold',
    'visualizer-peak-hold-ms',
    'visualizer-rect-x',
    'visualizer-rect-y',
    'visualizer-rect-w',
    'visualizer-rect-h',
    'visualizer-render-btn',
    'visualizer-analysis-summary',
    'visualizer-render-status',
  ]) {
    assert.match(panel, new RegExp(`data-testid="${id}"`), id);
  }
  const inspector = read('src/components/editor/InspectorPanel.svelte');
  assert.match(inspector, /import VisualizerPanel from '\.\/VisualizerPanel\.svelte'/);
  assert.match(inspector, /<VisualizerPanel/);
  assert.match(inspector, /onVisualizerSettingsChange/);
  assert.match(inspector, /onVisualizerRender/);
});

test('TimelineDom draws beat/energy ribbon from shared visualizer analysis', () => {
  const tl = read('src/components/editor/TimelineDom.svelte');
  assert.match(tl, /visualizerEnergy\?: number\[\]/);
  assert.match(tl, /visualizerBeatTimes\?: number\[\]/);
  assert.match(tl, /data-testid="timeline-energy-ribbon"/);
  assert.match(tl, /class="vis-energy-bar"/);
  assert.match(tl, /class="vis-beat-tick"/);
});

test('API client exposes analyzeVisualizer and renderVisualizerClip endpoints', () => {
  const api = read('src/lib/editor/api.ts');
  assert.match(api, /export function analyzeVisualizer/);
  assert.match(api, /postJson\('\/api\/visualizer\/analyze'/);
  assert.match(api, /export function renderVisualizerClip/);
  assert.match(api, /postJson\('\/api\/visualizer\/render'/);
  const types = read('src/lib/editor/types.ts');
  assert.match(types, /export interface VisualizerAnalysisResp/);
  assert.match(types, /export interface VisualizerRenderResp/);
});

test('desktop server exposes visualizer routes and alpha overlay compositing', () => {
  const server = read('desktop/src/server.rs');
  assert.match(server, /\.route\("\/api\/visualizer\/analyze", post\(api_visualizer_analyze\)\)/);
  assert.match(server, /\.route\("\/api\/visualizer\/render", post\(api_visualizer_render\)\)/);
  assert.match(server, /\.route\("\/api\/visualizer\/recipe", post\(api_visualizer_render\)\)/);
  assert.match(server, /ensure_visualizer_track/);
  const decoder = read('desktop/src/decoder.rs');
  assert.match(decoder, /fn apply_alpha_overlays/);
  assert.match(decoder, /decode_rgba_scrub/);
  assert.match(decoder, /is_alpha_overlay_clip/);
  const render = read('engine/crates/montacut-media/src/render.rs');
  assert.match(render, /has_alpha_overlays/);
  assert.match(render, /libvpx-vp9/);
  const recipe = read('engine/crates/montacut-media/src/recipe.rs');
  assert.match(recipe, /pub overlay_segments: Vec<VideoSegmentPlan>/);
  assert.match(recipe, /is_alpha_overlay/);
});
