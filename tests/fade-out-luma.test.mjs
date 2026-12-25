import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { effectStackVideoFilters, createEffectLayer } from '../src/modules/effect-stack.mjs';

const FFMPEG = [
  process.env.MONTACUT_FFMPEG_BIN,
  '/opt/homebrew/bin/ffmpeg',
  '/usr/local/bin/ffmpeg',
  '/usr/bin/ffmpeg',
].find((p) => p && fs.existsSync(p)) || 'ffmpeg';
const W = 64;
const H = 36;
const FPS = 30;
const FRAMES = 60;
const BLACK_LUMA = 8;

function runFfmpeg(args) {
  const r = spawnSync(FFMPEG, args, { encoding: null });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`ffmpeg failed (${r.status}): ${r.stderr?.toString()}`);
  return r.stdout;
}

function frameLumas(mp4) {
  const raw = runFfmpeg(['-v', 'error', '-i', mp4, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  const frameBytes = W * H * 3;
  assert.equal(raw.length % frameBytes, 0, 'raw frame buffer must align');
  const count = raw.length / frameBytes;
  const lumas = [];
  for (let f = 0; f < count; f++) {
    let sum = 0;
    const base = f * frameBytes;
    for (let i = 0; i < frameBytes; i += 3) {
      sum += 0.2126 * raw[base + i] + 0.7152 * raw[base + i + 1] + 0.0722 * raw[base + i + 2];
    }
    lumas.push(sum / (W * H));
  }
  return lumas;
}

test('fade-out filter without clip context does not use st=0 blackout', () => {
  const layer = createEffectLayer({
    id: 'fx-fade-video',
    kind: 'video',
    type: 'fade',
    params: { fadeInSeconds: 0, fadeOutSeconds: 0.5, curve: 'linear' },
  });
  const fallback = effectStackVideoFilters([layer]);
  assert.ok(fallback.includes('reverse'));
  assert.ok(fallback.includes('fade=t=in:st=0:d=0.500:color=black'));
  assert.ok(!fallback.some((f) => f.startsWith('fade=t=out:st=0')));
  const contextual = effectStackVideoFilters([layer], { clipFrames: FRAMES, fps: FPS });
  assert.deepEqual(contextual, ['fade=t=out:start_frame=45:nb_frames=15:color=black']);
});

test('output MP4 fade-out luma has zero blackout frames (contextual and fallback)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'montacut-fade-luma-'));
  try {
    const src = path.join(dir, 'src.mp4');
    runFfmpeg([
      '-y', '-v', 'error',
      '-f', 'lavfi', '-i', `color=c=0xDCDCDC:s=${W}x${H}:r=${FPS}:d=${FRAMES / FPS}`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', src,
    ]);
    const layer = createEffectLayer({
      id: 'fx-fade-video',
      kind: 'video',
      type: 'fade',
      params: { fadeInSeconds: 0, fadeOutSeconds: 0.5, curve: 'linear' },
    });
    const plans = {
      contextual: effectStackVideoFilters([layer], { clipFrames: FRAMES, fps: FPS }).join(','),
      fallback: effectStackVideoFilters([layer]).join(','),
    };
    for (const [name, vf] of Object.entries(plans)) {
      const out = path.join(dir, `${name}.mp4`);
      runFfmpeg([
        '-y', '-v', 'error', '-i', src, '-vf', vf,
        '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', out,
      ]);
      const lumas = frameLumas(out);
      assert.equal(lumas.length, FRAMES, `${name} frame count`);
      const darkFrames = lumas.map((v, i) => ({ frame: i, luma: v })).filter((x) => x.luma < BLACK_LUMA);
      if (name === 'contextual') {
        assert.equal(darkFrames.length, 0, `${name} blackout frames: ${JSON.stringify(darkFrames.slice(0, 8))}`);
      } else {
        // Reverse fallback has no clip duration, so only the final fade endpoint
        // may reach zero; every earlier frame must stay non-black.
        assert.equal(
          darkFrames.filter((x) => x.frame < FRAMES - 1).length,
          0,
          `${name} mid-clip blackout frames: ${JSON.stringify(darkFrames.slice(0, 8))}`,
        );
      }
      assert.ok(lumas[30] > 150, `${name} mid-clip must stay bright, got ${lumas[30]}`);
      assert.ok(lumas[45] > lumas[FRAMES - 1], `${name} fade-out must dim toward the end`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
