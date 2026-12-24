// Generates a 5-style contact sheet from the pure p63 rasterizer (no browser).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  analyzeForVisualizer,
  buildVisualizerSequence,
  rasterizeVisualizerFrame,
  SOUND_VISUALIZER_CONTRACT,
} from '../../src/modules/sound-visualizer.mjs';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const FFMPEG = '/opt/homebrew/bin/ffmpeg';
const sr = 48000, seconds = 3.0, n = Math.round(seconds * sr);
const pcm = new Float32Array(n);
for (let t = 0.1; t < seconds; t += 0.5) {
  const start = Math.round(t * sr);
  for (let i = 0; i < 0.18 * sr && start + i < n; i++) {
    const env = Math.exp(-(i / sr) * 14);
    pcm[start + i] += 0.55 * env * Math.sin((2 * Math.PI * 70 * i) / sr)
      + 0.4 * env * Math.sin((2 * Math.PI * 900 * i) / sr)
      + 0.3 * env * Math.sin((2 * Math.PI * 4200 * i) / sr);
  }
}
const { analysis } = analyzeForVisualizer(pcm, { sampleRate: sr, barCount: 48 });
const W = 320, H = 180, cols = 3, rows = 2, pad = 10;
const sheetW = cols * W + (cols + 1) * pad;
const sheetH = rows * H + (rows + 1) * pad;
const sheet = new Uint8ClampedArray(sheetW * sheetH * 4);
for (let i = 0; i < sheetW * sheetH; i++) {
  sheet[i * 4] = 0x12; sheet[i * 4 + 1] = 0x18; sheet[i * 4 + 2] = 0x22; sheet[i * 4 + 3] = 255;
}
SOUND_VISUALIZER_CONTRACT.styles.forEach((style, idx) => {
  const options = {
    style, barCount: 48, reactionSpeed: 1.2, sensitivity: 1.1,
    peakHold: true, peakHoldMs: 500, glow: 0.55,
    primaryColor: '#22d3ee', secondaryColor: '#a855f7', peakColor: '#f8fafc',
    rect: { x: 0.06, y: 0.08, w: 0.88, h: 0.84 },
  };
  const seq = buildVisualizerSequence({ analysis, samples: pcm, options, fps: 30, durationSec: 3 });
  const frame = seq.frames[18];
  const rgba = rasterizeVisualizerFrame(frame, options, W, H);
  const ox = pad + (idx % cols) * (W + pad);
  const oy = pad + Math.floor(idx / cols) * (H + pad);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const si = (y * W + x) * 4;
      const di = ((oy + y) * sheetW + (ox + x)) * 4;
      const sa = rgba[si + 3] / 255;
      sheet[di] = Math.round(rgba[si] * sa + sheet[di] * (1 - sa));
      sheet[di + 1] = Math.round(rgba[si + 1] * sa + sheet[di + 1] * (1 - sa));
      sheet[di + 2] = Math.round(rgba[si + 2] * sa + sheet[di + 2] * (1 - sa));
    }
  }
});
const out = path.join(OUT, 'styles-contact-sheet.png');
const r = spawnSync(FFMPEG, [
  '-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${sheetW}x${sheetH}`, '-i', '-',
  '-frames:v', '1', out,
], { input: Buffer.from(sheet.buffer) });
if (r.status !== 0) throw new Error(r.stderr.toString());
console.log(JSON.stringify({ out, sheetW, sheetH, order: [...SOUND_VISUALIZER_CONTRACT.styles] }));
