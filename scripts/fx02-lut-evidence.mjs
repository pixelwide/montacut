// FX02 LUT frame comparison evidence generator.
// Compares Node preview pixel math (same algorithm as Rust desktop preview)
// against the FFmpeg lut3d/lut1d filter path used by export, for the two
// committed .cube samples and strength 1.0 / 0.5.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  applyLutParamsToRgb, bakeCubeForStrength, lockLut, parseCube, sha256Hex,
} from '../src/modules/lut-cube.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(ROOT, 'evidence', 'fx02-lut');
fs.mkdirSync(OUT, { recursive: true });
const FFMPEG = process.env.FFMPEG || (fs.existsSync('/opt/homebrew/bin/ffmpeg') ? '/opt/homebrew/bin/ffmpeg' : 'ffmpeg');

function run(args) {
  const res = spawnSync(FFMPEG, args, { encoding: 'buffer' });
  if (res.status !== 0) {
    throw new Error(`ffmpeg failed (${res.status}): ${res.stderr?.toString?.() ?? ''}`);
  }
  return res.stdout;
}

function makeFrame(width, height) {
  const rgb = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 3;
      rgb[i] = Math.round((x / (width - 1)) * 255);
      rgb[i + 1] = Math.round((y / (height - 1)) * 255);
      rgb[i + 2] = (x * 7 + y * 13) % 256;
    }
  }
  // Deterministic color patches for skin/highlight/shadow coverage.
  const patches = [
    [20, 20, 50, 120, 90, 70],
    [70, 20, 40, 210, 160, 120],
    [115, 20, 25, 80, 140, 200],
    [130, 55, 25, 245, 240, 225],
  ];
  for (const [px, py, w, h, r, g, b] of patches) {
    for (let y = py; y < Math.min(height, py + h); y += 1) {
      for (let x = px; x < Math.min(width, px + w); x += 1) {
        const i = (y * width + x) * 3;
        rgb[i] = r; rgb[i + 1] = g; rgb[i + 2] = b;
      }
    }
  }
  return rgb;
}

function compare(a, b) {
  let sum = 0;
  let max = 0;
  let differing = 0;
  for (let i = 0; i < a.length; i += 1) {
    const d = Math.abs(a[i] - b[i]);
    sum += d;
    if (d > max) max = d;
    if (d !== 0) differing += 1;
  }
  return {
    meanAbsDiff: Number((sum / a.length).toFixed(4)),
    maxAbsDiff: max,
    differingChannels: differing,
    totalChannels: a.length,
  };
}

function channelMeans(rgb) {
  let r = 0, g = 0, b = 0;
  const n = rgb.length / 3;
  for (let i = 0; i < rgb.length; i += 3) { r += rgb[i]; g += rgb[i + 1]; b += rgb[i + 2]; }
  return {
    r: Number((r / n).toFixed(3)),
    g: Number((g / n).toFixed(3)),
    b: Number((b / n).toFixed(3)),
    rMinusB: Number(((r - b) / n).toFixed(3)),
  };
}

function ffmpegLut(rgb, width, height, cubeFile, dimension = 3) {
  const tmpIn = path.join(os.tmpdir(), `fx02-in-${process.pid}.rgb`);
  fs.writeFileSync(tmpIn, rgb);
  const filter = dimension === 1
    ? `lut1d=file=${cubeFile.replace(/:/g, '\\:')}:interp=linear,format=rgb24`
    : `lut3d=file=${cubeFile.replace(/:/g, '\\:')}:interp=trilinear,format=rgb24`;
  const out = run([
    '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24',
    '-s', `${width}x${height}`, '-i', tmpIn,
    '-vf', filter, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
  ]);
  fs.rmSync(tmpIn, { force: true });
  return new Uint8Array(out);
}

function savePng(rgb, width, height, name) {
  const tmp = path.join(os.tmpdir(), `fx02-png-${process.pid}-${name}.rgb`);
  fs.writeFileSync(tmp, rgb);
  run([
    '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24',
    '-s', `${width}x${height}`, '-i', tmp, '-frames:v', '1', path.join(OUT, name),
  ]);
  fs.rmSync(tmp, { force: true });
}

const width = 160;
const height = 90;
const original = makeFrame(width, height);
savePng(original, width, height, 'frame-original.png');

const samples = [
  { id: 'warm-film', file: 'luts/fx02-warm-film-17.cube', tone: 'warm' },
  { id: 'cool', file: 'luts/fx02-cool-17.cube', tone: 'cool' },
];
const results = [];
for (const sample of samples) {
  const relPath = sample.file;
  const content = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
  const cube = parseCube(content);
  const locked = lockLut({ content, file: path.basename(relPath), strength: 1 });
  const hash = sha256Hex(content);
  if (locked.hash !== hash) throw new Error('lock hash mismatch');
  if (cube.size !== 17 || cube.dimension !== 3) throw new Error('unexpected sample LUT shape');

  const fullPreview = applyLutParamsToRgb(original, locked).rgb;
  const fullFfmpeg = ffmpegLut(original, width, height, path.join(ROOT, relPath), 3);
  savePng(fullPreview, width, height, `frame-${sample.id}.png`);
  const fullCompare = compare(fullPreview, fullFfmpeg);

  const halfCubeText = bakeCubeForStrength(cube, 0.5);
  const halfFile = path.join(os.tmpdir(), `fx02-${sample.id}-s500.cube`);
  fs.writeFileSync(halfFile, halfCubeText);
  const halfParams = { ...locked, strength: 0.5 };
  const halfPreview = applyLutParamsToRgb(original, halfParams).rgb;
  const halfFfmpeg = ffmpegLut(original, width, height, halfFile, 3);
  savePng(halfPreview, width, height, `frame-${sample.id}-50.png`);
  const halfCompare = compare(halfPreview, halfFfmpeg);
  fs.rmSync(halfFile, { force: true });

  // Lock invariance: mutate the on-disk source after locking; locked project
  // result must remain byte-identical.
  const tempFile = path.join(os.tmpdir(), `fx02-lock-${sample.id}.cube`);
  fs.writeFileSync(tempFile, content);
  const lockedFromDisk = lockLut({ content: fs.readFileSync(tempFile), file: path.basename(tempFile), strength: 1 });
  fs.writeFileSync(tempFile, fs.readFileSync(path.join(ROOT, samples.find((s) => s.id !== sample.id).file)));
  const afterDiskChange = applyLutParamsToRgb(original, lockedFromDisk).rgb;
  const lockInvariant = compare(fullPreview, afterDiskChange).maxAbsDiff === 0;
  fs.rmSync(tempFile, { force: true });

  results.push({
    id: sample.id,
    tone: sample.tone,
    file: relPath,
    bytes: Buffer.byteLength(content, 'utf8'),
    hash: locked.hash,
    dimension: cube.dimension,
    size: cube.size,
    title: cube.title,
    channelMeans: {
      original: channelMeans(original),
      preview: channelMeans(fullPreview),
    },
    strength1: { previewVsFfmpeg: fullCompare },
    strength05: { previewVsFfmpeg: halfCompare },
    lockInvariantAfterSourceFileChanged: lockInvariant,
  });
  if (fullCompare.maxAbsDiff > 2) throw new Error(`${sample.id} preview/ffmpeg diverged: ${JSON.stringify(fullCompare)}`);
  if (halfCompare.maxAbsDiff > 2) throw new Error(`${sample.id} half preview/ffmpeg diverged: ${JSON.stringify(halfCompare)}`);
  if (!lockInvariant) throw new Error(`${sample.id} lock invariance failed`);
}

// 1D sanity comparison (generated in-memory) proves 1D linear path matches too.
const oneD = `TITLE "FX02 1D verify"\nLUT_1D_SIZE 17\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 1 1 1\n` +
  Array.from({ length: 17 }, (_, i) => {
    const t = i / 16;
    return `${Math.min(1, t * 1.08).toFixed(6)} ${Math.min(1, t * 0.94 + 0.03).toFixed(6)} ${Math.max(0, t * 0.86).toFixed(6)}`;
  }).join('\n') + '\n';
const oneDCube = parseCube(oneD);
const oneDLocked = lockLut({ content: oneD, file: 'verify-1d.cube', strength: 1 });
const oneDPreview = applyLutParamsToRgb(original, oneDLocked).rgb;
const oneDFile = path.join(os.tmpdir(), 'fx02-verify-1d.cube');
fs.writeFileSync(oneDFile, bakeCubeForStrength(oneDCube, 1));
const oneDFfmpeg = ffmpegLut(original, width, height, oneDFile, 1);
const oneDCompare = compare(oneDPreview, oneDFfmpeg);
fs.rmSync(oneDFile, { force: true });
if (oneDCompare.maxAbsDiff > 2) throw new Error(`1D preview/ffmpeg diverged: ${JSON.stringify(oneDCompare)}`);

const report = {
  schema: 'montacut.fx02.lut-evidence.v1',
  generatedAt: new Date().toISOString(),
  frame: { width, height, format: 'rgb24', generator: 'gradient + deterministic color patches' },
  ffmpegFilterPath: 'lut3d=file=<locked baked cube>:interp=trilinear / lut1d=...:interp=linear',
  previewPath: 'src/modules/lut-cube.mjs applyLutParamsToRgb (mirrors desktop/src/decoder.rs via montacut_media::lut)',
  samples: results,
  oneD: {
    dimension: 1,
    size: oneDCube.size,
    hash: oneDLocked.hash,
    previewVsFfmpeg: oneDCompare,
  },
  allWithinTolerance: true,
  toleranceMaxAbsDiff: 2,
};
fs.writeFileSync(path.join(OUT, 'comparison.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
