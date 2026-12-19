import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CODECS, QUALITY_LEVELS, BITRATE_TABLE, PLATFORM_CODEC_ENCODERS,
  recommendedBitrateKbps, estimateExport, invertToTargetSize, buildInverseCommand,
  normalizeSettings, serializeSettings, deserializeSettings, ACTIONS, dispatch,
} from '../src/modules/monta-export-size-bitrate-estimate-ui-prep.mjs';
const BASE = { durationSec: 60, width: 1920, height: 1080, fps: 30, audioKbps: 192 };
test('recommended bitrate matches table points and clamps fps', () => {
  assert.equal(recommendedBitrateKbps({ width: 1920, height: 1080, fps: 30 }), 9000);
  assert.equal(recommendedBitrateKbps({ width: 1920, height: 1080, fps: 24 }), 7000);
  assert.equal(recommendedBitrateKbps({ width: 1920, height: 1080, fps: 60 }), 15000);
  assert.equal(recommendedBitrateKbps({ width: 1920, height: 1080, fps: 10 }), 7000);
  assert.equal(recommendedBitrateKbps({ width: 1920, height: 1080, fps: 120 }), 15000);
  assert.equal(recommendedBitrateKbps({ width: 3840, height: 2160, fps: 30 }), 40000);
  assert.ok(BITRATE_TABLE.length > 0 && Object.isFrozen(BITRATE_TABLE));
});
test('recommended bitrate interpolates fps and resolution', () => {
  for (const [w, h, fps, want] of [[1920, 1080, 45, 12000], [1920, 1080, 36, 10200], [1600, 900, 30, 6250], [640, 360, 30, 2000]]) {
    assert.equal(recommendedBitrateKbps({ width: w, height: h, fps }), want);
  }
});
test('recommended bitrate applies codec efficiency and quality multipliers', () => {
  const r = (extra) => recommendedBitrateKbps({ width: 1920, height: 1080, fps: 30, ...extra });
  assert.equal(r({ codec: 'hevc' }), 9000 * 0.65);
  assert.equal(r({ codec: 'av1' }), 4500);
  assert.equal(r({ quality: 'high' }), 12600);
  assert.equal(r({ quality: 'low' }), 5400);
  assert.equal(CODECS.h264.efficiency, 1);
  assert.equal(QUALITY_LEVELS.low, 0.6);
});
test('recommended bitrate rejects invalid inputs', () => {
  const bad = [
    { width: 0, height: 1080, fps: 30 }, { width: 1920, height: -1, fps: 30 },
    { width: 1920.5, height: 1080, fps: 30 }, { width: 1920, height: 1080, fps: 0 },
    { width: 1920, height: 1080, fps: 241 }, { width: 1920, height: 1080, fps: NaN },
    { width: 1920, height: 1080, fps: 30, codec: 'wmv' },
    { width: 1920, height: 1080, fps: 30, codec: 'toString' },
    { width: 1920, height: 1080, fps: 30, quality: 'ultra' },
  ];
  for (const input of bad) assert.throws(() => recommendedBitrateKbps(input), /must be|unknown/);
  assert.throws(() => recommendedBitrateKbps(), TypeError);
  assert.throws(() => recommendedBitrateKbps({ width: 1920, height: 1080, fps: 30, codec: 'wmv' }), RangeError);
});
test('estimateExport sums video, audio, and container overhead', () => {
  const result = estimateExport(BASE);
  assert.deepEqual(result, { videoBitrateKbps: 9000, audioKbps: 192, totalBitrateKbps: 9192,
    videoBytes: 67500000, audioBytes: 1440000, overheadBytes: 689400, bytes: 69629400, megabytes: 69629400 / 1048576 });
});
test('estimateExport honors explicit bitrate and validates settings', () => {
  const result = estimateExport({ ...BASE, videoBitrateKbps: 8000, audioKbps: 0, containerOverhead: 0 });
  assert.equal(result.bytes, 60000000);
  assert.equal(estimateExport({ ...BASE, videoBitrateKbps: null }).videoBitrateKbps, 9000);
  assert.equal(estimateExport({ ...BASE, codec: 'hevc' }).videoBitrateKbps, 5850);
  for (const bad of [
    { ...BASE, durationSec: 0 }, { ...BASE, durationSec: -1 }, { ...BASE, durationSec: NaN },
    { ...BASE, videoBitrateKbps: 0 }, { ...BASE, videoBitrateKbps: NaN },
    { ...BASE, audioKbps: -1 }, { ...BASE, containerOverhead: 0.6 },
    { ...BASE, codec: 'unknown' }, { ...BASE, quality: 'unknown' },
  ]) assert.throws(() => estimateExport(bad), /must be|unknown/);
  assert.throws(() => estimateExport(), TypeError);
});
test('invertToTargetSize computes bitrate from target MB', () => {
  const free = invertToTargetSize({ ...BASE, durationSec: 10, targetMB: 100, containerOverhead: 0 });
  assert.ok(Math.abs(free.totalBitrateKbps - 83886.08) < 1e-6);
  assert.ok(Math.abs(free.videoBitrateKbps - 83694.08) < 1e-6);
  assert.deepEqual([free.minVideoBitrateKbps, free.belowMinQuality, free.achievable, free.warning], [5400, false, true, null]);
  const withOverhead = invertToTargetSize({ ...BASE, durationSec: 10, targetMB: 100, audioKbps: 0, containerOverhead: 0.01 });
  assert.ok(Math.abs(withOverhead.videoBitrateKbps - 83886.08 / 1.01) < 1e-6);
});
test('invertToTargetSize warns on quality floor and impossible targets', () => {
  const low = invertToTargetSize({ ...BASE, durationSec: 10, targetMB: 5, containerOverhead: 0 });
  assert.ok(Math.abs(low.videoBitrateKbps - 4002.304) < 1e-6);
  assert.equal(low.belowMinQuality, true);
  assert.match(low.warning, /화질/);
  const impossible = invertToTargetSize({ ...BASE, durationSec: 10, targetMB: 0.1, containerOverhead: 0 });
  assert.deepEqual([impossible.achievable, impossible.videoBitrateKbps, impossible.belowMinQuality], [false, 0, true]);
  assert.ok(impossible.warning);
  for (const bad of [
    { ...BASE, durationSec: 10, targetMB: 0 }, { ...BASE, durationSec: 10, targetMB: -5 },
    { ...BASE, durationSec: 10, targetMB: NaN }, { ...BASE, durationSec: 0, targetMB: 10 },
    { ...BASE, durationSec: 10, targetMB: 10, codec: 'nope' },
  ]) assert.throws(() => invertToTargetSize(bad), /must be|unknown/);
  assert.throws(() => invertToTargetSize(), TypeError);
});
test('buildInverseCommand produces platform encoder args', () => {
  const cmd = buildInverseCommand({ ...BASE, durationSec: 10, targetMB: 100, containerOverhead: 0 },
    { input: 'in.mov', output: 'out.mp4' });
  assert.equal(cmd.encoder, 'libx264');
  assert.deepEqual(cmd.args, ['-y', '-i', 'in.mov', '-c:v', 'libx264', '-b:v', '83694k',
    '-c:a', 'aac', '-b:a', '192k', 'out.mp4']);
  const hevc = buildInverseCommand({ ...BASE, durationSec: 10, targetMB: 100, codec: 'hevc' });
  assert.equal(hevc.encoder, 'libx265');
  assert.equal(PLATFORM_CODEC_ENCODERS.darwin.av1, 'libsvtav1');
  assert.throws(() => buildInverseCommand({ ...BASE, durationSec: 10, targetMB: 0.1 }), RangeError);
  assert.throws(() => buildInverseCommand({ ...BASE, durationSec: 10, targetMB: 100 }, { platform: 'win32' }), RangeError);
  assert.throws(() => buildInverseCommand({ ...BASE, durationSec: 10, targetMB: 100 }, { input: '' }), TypeError);
  assert.throws(() => buildInverseCommand({ ...BASE, durationSec: 10, targetMB: 100, codec: 'bad' }), RangeError);
});
test('settings serialize/deserialize round-trip', () => {
  const settings = normalizeSettings({ ...BASE, codec: 'hevc', quality: 'high', videoBitrateKbps: 7000, targetMB: 250 });
  const json = serializeSettings(settings);
  assert.equal(typeof json, 'string');
  assert.deepEqual(deserializeSettings(json), settings);
  assert.deepEqual(deserializeSettings(serializeSettings(BASE)), normalizeSettings(BASE));
});
test('settings defaults and validation', () => {
  const normalized = normalizeSettings(BASE);
  assert.deepEqual(normalized, { ...BASE, audioKbps: 192, codec: 'h264', quality: 'medium',
    containerOverhead: 0.01, videoBitrateKbps: null, targetMB: null });
  assert.equal(normalizeSettings({ ...BASE, audioKbps: undefined }).audioKbps, 192);
  assert.throws(() => normalizeSettings(null), TypeError);
  assert.throws(() => normalizeSettings([]), TypeError);
  assert.throws(() => normalizeSettings({ ...BASE, codec: 'bad' }), RangeError);
  assert.throws(() => normalizeSettings({ ...BASE, durationSec: 0 }), RangeError);
  assert.throws(() => normalizeSettings({ ...BASE, videoBitrateKbps: NaN }), TypeError);
  assert.throws(() => normalizeSettings({ ...BASE, targetMB: 0 }), RangeError);
  assert.throws(() => deserializeSettings('{bad'), SyntaxError);
  assert.throws(() => deserializeSettings('{"durationSec":0}'), RangeError);
  assert.throws(() => deserializeSettings(123), TypeError);
});
test('dispatch exposes AI/recipe-friendly action registry', () => {
  assert.equal(dispatch('recommendedBitrateKbps', { width: 1920, height: 1080, fps: 30 }), 9000);
  assert.equal(dispatch('estimateExport', BASE).bytes, 69629400);
  assert.ok(Math.abs(dispatch('invertToTargetSize', { ...BASE, durationSec: 10, targetMB: 100, containerOverhead: 0 }).videoBitrateKbps - 83694.08) < 1e-6);
  assert.equal(dispatch('buildInverseCommand', { ...BASE, durationSec: 10, targetMB: 100 }).encoder, 'libx264');
  assert.equal(dispatch('normalizeSettings', BASE).codec, 'h264');
  assert.deepEqual(dispatch('deserializeSettings', dispatch('serializeSettings', BASE)), normalizeSettings(BASE));
  assert.deepEqual(Object.keys(ACTIONS).sort(), [
    'buildInverseCommand', 'deserializeSettings', 'estimateExport', 'invertToTargetSize',
    'normalizeSettings', 'recommendedBitrateKbps', 'serializeSettings',
  ]);
  assert.throws(() => dispatch('nope', {}), RangeError);
});