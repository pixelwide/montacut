import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createEffectLayer, effectStackAudioFilters } from '../src/modules/effect-stack.mjs';

const ffmpeg = process.env.FFMPEG_BIN || '/opt/homebrew/bin/ffmpeg';
const rate = 44100;
const input = ['-hide_banner', '-nostats', '-f', 'lavfi', '-i',
  'sine=frequency=440:sample_rate=44100:duration=1,aformat=channel_layouts=stereo'];

function filters(type, params) {
  return effectStackAudioFilters([createEffectLayer({ type, params })], rate).join(',');
}

const pan = filters('pan', { pan: 0 });
execFileSync(ffmpeg, [...input, '-af', pan, '-f', 'null', '-']);
console.log(pan, 'exit 0');

const pitch = filters('pitchSpeed', { pitchSemitones: 12, preservePitch: true, speed: 1 });
// Read the actual output rate from the WAV header without forcing a rate on the encoder.
const wav = execFileSync(ffmpeg, [...input, '-af', pitch, '-c:a', 'pcm_s16le', '-f', 'wav', '-']);
assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
let offset = 12;
while (offset + 8 <= wav.length && wav.toString('ascii', offset, offset + 4) !== 'data') {
  const size = wav.readUInt32LE(offset + 4);
  offset += 8 + size + (size % 2);
}
assert.equal(wav.toString('ascii', offset, offset + 4), 'data');
const outputRate = wav.readUInt32LE(wav.indexOf('fmt ') + 12);
const channels = wav.readUInt16LE(wav.indexOf('fmt ') + 10);
const pcm = wav.subarray(offset + 8);
const frames = pcm.length / (2 * channels);
const duration = frames / outputRate;
// Count rising zero crossings in the middle half to exclude tempo filter transients.
const start = Math.floor(frames / 4);
const end = Math.floor(3 * frames / 4);
const sample = i => pcm.readInt16LE(i * channels * 2);
let crossings = 0;
for (let i = start; i < end; i++) {
  if (sample(i) <= 0 && sample(i + 1) > 0) crossings++;
}
const hz = crossings * outputRate / (end - start);
console.log(pitch, { duration, outputRate, hz });
assert.equal(outputRate, rate);
assert.ok(Math.abs(duration - 1) < 0.05);
assert.ok(Math.abs(hz - 880) < 5);
