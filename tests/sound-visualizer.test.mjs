import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  SOUND_VISUALIZER_CONTRACT,
  SOUND_VISUALIZER_RECIPE_KIND,
  VISUALIZER_SETTINGS_KEY,
  VISUALIZER_STYLES,
  DEFAULT_VISUALIZER_OPTIONS,
  analyzeForVisualizer,
  buildVisualizerRecipe,
  buildVisualizerRenderRequest,
  buildVisualizerSequence,
  drawVisualizerFrame,
  loadVisualizerSettings,
  moveVisualizerRect,
  normalizeVisualizerOptions,
  normalizeVisualizerRecipe,
  normalizeVisualizerRect,
  normalizeVisualizerSettings,
  rasterizeVisualizerFrame,
  rawVisualizerBarsAt,
  resizeVisualizerRect,
  saveVisualizerSettings,
  summarizeVisualizerAnalysis,
  summarizeVisualizerSequence,
  visualizerFrameAt,
  visualizerRectPixels,
  visualizerResizeHandleAt,
} from '../src/modules/sound-visualizer.mjs';
import {
  analyzeAudio,
  clearAnalysisCache,
  getAnalysis,
  spectrumBars,
  spectrumCacheSize,
} from '../src/modules/fft-analysis.mjs';

const RATE = 48000;

function tone(freq, seconds, amp = 0.5, rate = RATE) {
  const n = Math.round(seconds * rate);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / rate);
  return out;
}

function clickTrack(seconds, bpm = 120) {
  const n = Math.round(seconds * RATE);
  const out = new Float64Array(n);
  const period = 60 / bpm;
  for (let t = 0.1; t < seconds; t += period) {
    const start = Math.round(t * RATE);
    for (let i = 0; i < 0.08 * RATE && start + i < n; i++) {
      const env = Math.exp((-i / RATE) * 30);
      out[start + i] += 0.8 * env * Math.sin((2 * Math.PI * 80 * i) / RATE);
      out[start + i] += 0.3 * env * Math.sin((2 * Math.PI * 2000 * i) / RATE);
    }
  }
  return out;
}

const memoryStorage = () => {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
};

test('contract: 5 styles and transparent webm output are fixed', () => {
  assert.deepEqual([...SOUND_VISUALIZER_CONTRACT.styles], ['bars', 'mirror', 'waveform', 'radial', 'dots']);
  assert.equal(SOUND_VISUALIZER_CONTRACT.output, 'transparent-webm');
  assert.equal(VISUALIZER_STYLES.length, 5);
  assert.equal(SOUND_VISUALIZER_RECIPE_KIND, 'montacut.sound-visualizer');
});

test('normalizeVisualizerOptions clamps ranges and accepts snake_case aliases', () => {
  const opts = normalizeVisualizerOptions({
    style: 'nope',
    bar_count: 999,
    reaction_speed: 99,
    sensitivity: -1,
    peak_hold: false,
    peak_hold_ms: 99999,
    primary_color: '#abc',
    secondary_color: 'bad',
    opacity: 0,
    glow: 5,
    rect: { x: 0.9, y: 0.9, w: 0.5, h: 0.5 },
  });
  assert.equal(opts.style, 'bars');
  assert.equal(opts.barCount, 256);
  assert.equal(opts.reactionSpeed, 4);
  assert.equal(opts.sensitivity, 0.1);
  assert.equal(opts.peakHold, false);
  assert.equal(opts.peakHoldMs, 3000);
  assert.equal(opts.primaryColor, '#abc');
  assert.equal(opts.secondaryColor, DEFAULT_VISUALIZER_OPTIONS.secondaryColor);
  assert.equal(opts.opacity, 0.05);
  assert.equal(opts.glow, 1);
  assert.deepEqual({ ...opts.rect }, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
  assert.ok(Object.isFrozen(opts));
});

test('settings roundtrip through storage and fallback on corrupt json', () => {
  const store = memoryStorage();
  const saved = saveVisualizerSettings(
    { enabled: false, options: { style: 'radial', barCount: 64, rect: { x: 0.2, y: 0.3, w: 0.5, h: 0.2 } } },
    store,
  );
  assert.equal(saved.enabled, false);
  assert.equal(saved.options.style, 'radial');
  const raw = JSON.parse(store.getItem(VISUALIZER_SETTINGS_KEY));
  assert.equal(raw.options.barCount, 64);
  const loaded = loadVisualizerSettings(store);
  assert.equal(loaded.options.style, 'radial');
  assert.deepEqual({ ...loaded.options.rect }, { x: 0.2, y: 0.3, w: 0.5, h: 0.2 });
  store.setItem(VISUALIZER_SETTINGS_KEY, '{broken');
  assert.equal(loadVisualizerSettings(store).options.style, 'bars');
});

test('preview rect helpers move/resize within bounds and detect handles', () => {
  const rect = normalizeVisualizerRect({ x: 0.2, y: 0.3, w: 0.4, h: 0.3 });
  const moved = moveVisualizerRect(rect, 0.9, -0.9);
  assert.ok(moved.x <= 0.6 + 1e-9 && moved.y >= 0);
  assert.equal(moved.w, 0.4);
  const resized = resizeVisualizerRect(rect, 'se', 0.3, 0.2);
  assert.ok(Math.abs(resized.w - 0.7) < 1e-6);
  assert.ok(Math.abs(resized.h - 0.5) < 1e-6);
  const shrink = resizeVisualizerRect(rect, 'nw', 0.5, 0.5, { minW: 0.1, minH: 0.1 });
  assert.ok(shrink.w >= 0.1 - 1e-9 && shrink.h >= 0.1 - 1e-9);
  assert.equal(visualizerResizeHandleAt(rect, rect.x + rect.w, rect.y + rect.h, 0.02), 'se');
  assert.equal(visualizerResizeHandleAt(rect, 0.5, 0.5, 0.02), null);
  const px = visualizerRectPixels(rect, 640, 360);
  assert.deepEqual(px, { x: 128, y: 108, w: 256, h: 108 });
});

test('spectrumBars shares p62 analysis and separates low/mid/high frequencies into bar positions', () => {
  clearAnalysisCache();
  const lowTone = tone(60, 1.0);
  const highTone = tone(9000, 1.0);
  const aLow = analyzeAudio(lowTone, { sampleRate: RATE });
  const aHigh = analyzeAudio(highTone, { sampleRate: RATE });
  const sLow = spectrumBars(aLow, lowTone, { barCount: 32 });
  const sHigh = spectrumBars(aHigh, highTone, { barCount: 32 });
  assert.equal(sLow.barCount, 32);
  assert.equal(sLow.frames.length, aLow.frames.length);
  assert.equal(sLow.frames[0].bars.length, 32);
  const peakLow = Math.max(...sLow.frames[10].bars);
  const peakHigh = Math.max(...sHigh.frames[10].bars);
  assert.ok(peakLow > 0.3, `low tone bar should be visible: ${peakLow}`);
  assert.ok(peakHigh > 0.3, `high tone bar should be visible: ${peakHigh}`);
  const lowIdx = sLow.frames[10].bars.indexOf(peakLow);
  const highIdx = sHigh.frames[10].bars.indexOf(peakHigh);
  assert.ok(lowIdx < 10, `low peak should be in low bins, got ${lowIdx}`);
  assert.ok(highIdx > 20, `high peak should be in high bins, got ${highIdx}`);
  // cache reuse
  const before = spectrumCacheSize();
  spectrumBars(aLow, lowTone, { barCount: 32 });
  assert.equal(spectrumCacheSize(), before);
});

test('analyzeForVisualizer reuses shared getAnalysis cache and builds a deterministic sequence', () => {
  clearAnalysisCache();
  const pcm = clickTrack(2.0, 120);
  const first = analyzeForVisualizer(pcm, { assetId: 'ast_test', sampleRate: RATE, barCount: 24 });
  const cached = getAnalysis('ast_test', pcm, { sampleRate: RATE });
  assert.equal(first.analysis, cached);
  const seqA = buildVisualizerSequence({ analysis: first.analysis, samples: pcm, options: { style: 'bars', barCount: 24 }, fps: 30, durationSec: 2 });
  const seqB = buildVisualizerSequence({ analysis: first.analysis, samples: pcm, options: { style: 'bars', barCount: 24 }, fps: 30, durationSec: 2 });
  assert.equal(seqA.frameCount, 60);
  assert.deepEqual(Array.from(seqA.frames[20].bars), Array.from(seqB.frames[20].bars));
  assert.deepEqual(seqA.frames.map((f) => f.t), seqB.frames.map((f) => f.t));
  assert.ok(seqA.beats.length > 0, 'beat pulse data should come from shared detectBeats');
  assert.ok(seqA.frames.some((f) => f.beatPulse > 0.5));
  const summary = summarizeVisualizerSequence(seqA);
  assert.equal(summary.ok, true);
  assert.equal(summary.style, 'bars');
  assert.match(summary.text, /BPM/);
  const frame = visualizerFrameAt(seqA, 1.0);
  assert.equal(frame.index, 30);
});

test('reaction speed changes smoothing response and peak hold holds then decays', () => {
  const pcm = tone(1200, 0.6);
  // silence -> burst -> silence
  const n = pcm.length;
  for (let i = 0; i < n; i++) {
    if (i < 0.15 * RATE || i > 0.35 * RATE) pcm[i] = 0;
  }
  const analysis = analyzeAudio(pcm, { sampleRate: RATE });
  const fast = buildVisualizerSequence({ analysis, samples: pcm, options: { barCount: 16, reactionSpeed: 4, peakHoldMs: 200 }, fps: 30, durationSec: 1.0 });
  const slow = buildVisualizerSequence({ analysis, samples: pcm, options: { barCount: 16, reactionSpeed: 0.25, peakHoldMs: 200 }, fps: 30, durationSec: 1.0 });
  const maxOf = (seq, at) => Math.max(...seq.frames[at].bars);
  assert.ok(maxOf(fast, 7) > maxOf(slow, 7), 'fast reaction rises earlier');
  const peakAtBurst = Math.max(...fast.frames[12].peaks);
  const latePeak = Math.max(...fast.frames[29].peaks);
  assert.ok(peakAtBurst > 0, 'peak hold should record burst');
  assert.ok(latePeak < peakAtBurst, 'peak should decay after hold');
});

test('all five styles rasterize transparent background with visible colored pixels', () => {
  const pcm = clickTrack(1.0, 120);
  const { analysis } = analyzeForVisualizer(pcm, { sampleRate: RATE, barCount: 32 });
  const W = 160;
  const H = 90;
  const pixels = new Map();
  for (const style of SOUND_VISUALIZER_CONTRACT.styles) {
    const opts = { style, barCount: 32, rect: { x: 0.1, y: 0.2, w: 0.8, h: 0.6 }, glow: 0.4 };
    const seq = buildVisualizerSequence({ analysis, samples: pcm, options: opts, fps: 30, durationSec: 0.4 });
    const frame = seq.frames[6];
    const rgba = rasterizeVisualizerFrame(frame, opts, W, H);
    assert.equal(rgba.length, W * H * 4);
    // transparent corner (rect starts at 16,18)
    assert.equal(rgba[(0 * W + 0) * 4 + 3], 0, `${style} corner must be transparent`);
    let visible = 0;
    for (let i = 3; i < rgba.length; i += 4) if (rgba[i] > 20) visible++;
    assert.ok(visible > 20, `${style} should draw visible pixels (got ${visible})`);
    pixels.set(style, Buffer.from(rgba).toString('base64'));
  }
  assert.equal(new Set(pixels.values()).size, 5, 'each style must render distinct pixels');
});

test('canvas drawVisualizerFrame runs with a minimal 2d context mock', () => {
  const calls = [];
  const grad = { addColorStop: (...a) => calls.push(['stop', ...a]) };
  const ctx = {
    save: () => calls.push(['save']),
    restore: () => calls.push(['restore']),
    clearRect: (...a) => calls.push(['clear', ...a]),
    beginPath: () => calls.push(['begin']),
    closePath: () => calls.push(['close']),
    rect: (...a) => calls.push(['rect', ...a]),
    clip: () => calls.push(['clip']),
    moveTo: (...a) => calls.push(['move', ...a]),
    lineTo: (...a) => calls.push(['line', ...a]),
    quadraticCurveTo: (...a) => calls.push(['quad', ...a]),
    arc: (...a) => calls.push(['arc', ...a]),
    fill: () => calls.push(['fill']),
    stroke: () => calls.push(['stroke']),
    fillRect: (...a) => calls.push(['fillRect', ...a]),
    createLinearGradient: () => grad,
    globalAlpha: 1,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineJoin: '',
    lineCap: '',
    shadowColor: '',
    shadowBlur: 0,
  };
  const pcm = clickTrack(0.8, 120);
  const { analysis } = analyzeForVisualizer(pcm, { sampleRate: RATE, barCount: 24 });
  for (const style of SOUND_VISUALIZER_CONTRACT.styles) {
    calls.length = 0;
    const opts = { style, barCount: 24 };
    const seq = buildVisualizerSequence({ analysis, samples: pcm, options: opts, fps: 30, durationSec: 0.5 });
    drawVisualizerFrame(ctx, seq.frames[5], opts, 320, 180);
    assert.ok(calls.some((c) => c[0] === 'clear'), `${style} clears canvas`);
    assert.ok(calls.some((c) => c[0] === 'save' && true));
    assert.ok(calls.some((c) => c[0] === 'restore'));
    assert.ok(calls.some((c) => ['fill', 'fillRect', 'stroke'].includes(c[0])), `${style} draws`);
  }
});

test('recipe builder normalizes AI/API payload deterministically', () => {
  const recipe = buildVisualizerRecipe({
    asset_id: 'ast_song',
    style: 'radial',
    barCount: 64,
    reactionSpeed: 1.5,
    sensitivity: 1.2,
    peak_hold: true,
    peak_hold_ms: 500,
    primary_color: '#00ffcc',
    secondary_color: '#ff00aa',
    rect: { x: 0.25, y: 0.55, w: 0.5, h: 0.3 },
    timeline_start_frame: 30,
    duration_sec: 2.5,
    width: 640,
    height: 360,
    fps: 30,
  });
  assert.equal(recipe.kind, 'montacut.sound-visualizer');
  assert.equal(recipe.style, 'radial');
  assert.equal(recipe.options.barCount, 64);
  assert.equal(recipe.options.reactionSpeed, 1.5);
  assert.equal(recipe.options.peakHoldMs, 500);
  assert.equal(recipe.options.primaryColor, '#00ffcc');
  assert.equal(recipe.timeline_start_frame, 30);
  assert.equal(recipe.duration_sec, 2.5);
  assert.equal(recipe.width, 640);
  assert.equal(recipe.height, 360);
  assert.equal(recipe.add_to_timeline, true);
  assert.equal(recipe.output, 'transparent-webm');
  assert.deepEqual(recipe, normalizeVisualizerRecipe(JSON.parse(JSON.stringify(recipe))));
  const req = buildVisualizerRenderRequest({ ...recipe, multi_mouse: { enabled: true } });
  assert.equal(req.multi_mouse.enabled, true);
  const bad = normalizeVisualizerRecipe({ bar_count: -5, timeline_start_frame: -10, duration_sec: -1 });
  assert.equal(bad.options.barCount, 4);
  assert.equal(bad.timeline_start_frame, 0);
  assert.equal(bad.duration_sec, null);
});

test('analysis summary exposes band shares and beat counts without file paths', () => {
  const pcm = clickTrack(1.5, 120);
  const { analysis, spectrum } = analyzeForVisualizer(pcm, { sampleRate: RATE, barCount: 32 });
  const sum = summarizeVisualizerAnalysis(analysis, spectrum);
  assert.equal(sum.ok, true);
  assert.equal(sum.barCount, 32);
  assert.ok(sum.beatCount > 0);
  assert.ok(Math.abs(sum.shares.low + sum.shares.mid + sum.shares.high - 1) < 1e-6);
  assert.match(sum.text, /BPM/);
  assert.ok(!JSON.stringify(sum).includes('/'));
});

test('rawVisualizerBarsAt applies sensitivity and clamps', () => {
  const pcm = tone(500, 0.5);
  const { analysis, spectrum } = analyzeForVisualizer(pcm, { sampleRate: RATE, barCount: 16 });
  const low = rawVisualizerBarsAt(spectrum, 0.25, { barCount: 16, sensitivity: 0.1 });
  const high = rawVisualizerBarsAt(spectrum, 0.25, { barCount: 16, sensitivity: 4 });
  assert.ok(Math.max(...high) >= Math.max(...low));
  assert.ok(Math.max(...high) <= 1);
});

test('analyzeForVisualizer uses fft-supply-contract provider cache key and invalidates on hash change', () => {
  clearAnalysisCache();
  const pcm = clickTrack(1.0, 120);
  const provider = {
    assetId: 'ast_provider',
    sampleRate: RATE,
    channels: 1,
    contentHash: 'hash-v1',
  };
  const first = analyzeForVisualizer(pcm, {
    sampleRate: RATE,
    barCount: 24,
    provider,
    request: { assetId: 'ast_provider', channelIndex: null, startSample: 0, frameCount: null },
  });
  assert.match(first.analysis.cacheKey, /^fft-cache-v1\|ast_provider\|/);
  const again = analyzeForVisualizer(pcm, {
    sampleRate: RATE,
    barCount: 24,
    provider,
    request: { assetId: 'ast_provider', channelIndex: null, startSample: 0, frameCount: null },
  });
  assert.equal(again.analysis, first.analysis);
  const changed = analyzeForVisualizer(pcm, {
    sampleRate: RATE,
    barCount: 24,
    provider: { ...provider, contentHash: 'hash-v2' },
    request: { assetId: 'ast_provider', channelIndex: null, startSample: 0, frameCount: null },
  });
  assert.notEqual(changed.analysis, first.analysis);
  assert.notEqual(changed.analysis.cacheKey, first.analysis.cacheKey);
});

test('EditorShell feeds project asset metadata into the shared FFT contract', () => {
  const shell = fs.readFileSync(new URL('../src/components/editor/EditorShell.svelte', import.meta.url), 'utf8');
  assert.match(shell, /contentHash: providerAsset\.content_sha256/);
  assert.match(shell, /provider,/);
  assert.match(shell, /request: \{\s*assetId: analysisAssetId/);
});
