import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIO_ONLY_SCHEMA,
  AUDIO_ONLY_OPERATION,
  AudioOnlyExportError,
  validateAudioOnlyExport,
  serializeAudioOnlyExport,
  deserializeAudioOnlyExport,
  resolveEncoder,
  toAudioOnlyOperation,
  fromAudioOnlyOperation,
} from '../src/modules/monta-export-audio-only-format-ui-prep.mjs';

const wav = { format: 'wav', sampleRate: 48000, channels: 2, startMs: 0, endMs: 1500, fileName: 'clip.WAV' };
const mp3 = { format: 'mp3', sampleRate: 44100, bitrateKbps: 192, channels: 1, startMs: 250, endMs: 9000, durationMs: 10000, fileName: 'voice.mp3' };
const codes = (r) => r.errors.map((e) => e.code);

test('accepts valid wav and mp3 configs and normalizes values', () => {
  const w = validateAudioOnlyExport(wav);
  assert.equal(w.ok, true);
  assert.deepEqual(w.value, { ...wav, fileName: 'clip.wav', durationMs: null, bitrateKbps: null });
  const m = validateAudioOnlyExport(mp3);
  assert.equal(m.ok, true);
  assert.deepEqual(m.value, mp3);
});

test('rejects non-object input and unknown format', () => {
  for (const bad of [null, undefined, [], 'wav', 3]) {
    assert.deepEqual(codes(validateAudioOnlyExport(bad)), ['invalid_input']);
  }
  assert.deepEqual(codes(validateAudioOnlyExport({ ...mp3, format: 'flac' })), ['invalid_format']);
  assert.deepEqual(codes(validateAudioOnlyExport({ ...mp3, format: 'toString' })), ['invalid_format']);
});

test('enforces per-format sample rates', () => {
  assert.equal(validateAudioOnlyExport({ ...wav, sampleRate: 96000 }).ok, true);
  assert.deepEqual(codes(validateAudioOnlyExport({ ...wav, sampleRate: 12000 })), ['unsupported_sample_rate']);
  assert.equal(validateAudioOnlyExport({ ...mp3, sampleRate: 12000 }).ok, true);
  assert.deepEqual(codes(validateAudioOnlyExport({ ...mp3, sampleRate: 96000 })), ['unsupported_sample_rate']);
  assert.deepEqual(codes(validateAudioOnlyExport({ ...wav, sampleRate: 44100.5 })), ['unsupported_sample_rate']);
});

test('enforces per-format bitrate rules', () => {
  assert.equal(validateAudioOnlyExport({ ...mp3, bitrateKbps: 320 }).ok, true);
  assert.deepEqual(codes(validateAudioOnlyExport({ ...mp3, bitrateKbps: 100 })), ['unsupported_bitrate']);
  assert.deepEqual(codes(validateAudioOnlyExport({ ...mp3, bitrateKbps: undefined })), ['unsupported_bitrate']);
  assert.equal(validateAudioOnlyExport({ ...wav, bitrateKbps: null }).ok, true);
  assert.equal(validateAudioOnlyExport(wav).value.bitrateKbps, null);
  assert.deepEqual(codes(validateAudioOnlyExport({ ...wav, bitrateKbps: 128 })), ['unsupported_bitrate']);
});

test('enforces channel count', () => {
  assert.equal(validateAudioOnlyExport({ ...wav, channels: 1 }).ok, true);
  for (const channels of [0, 3, 1.5, '2', undefined]) {
    assert.deepEqual(codes(validateAudioOnlyExport({ ...wav, channels })), ['invalid_channels']);
  }
});

test('validates export interval', () => {
  assert.deepEqual(codes(validateAudioOnlyExport({ ...wav, startMs: -1 })), ['invalid_start']);
  assert.deepEqual(codes(validateAudioOnlyExport({ ...wav, startMs: 1.5 })), ['invalid_start']);
  assert.deepEqual(codes(validateAudioOnlyExport({ ...wav, endMs: 0 })), ['invalid_end']);
  assert.deepEqual(codes(validateAudioOnlyExport({ ...wav, startMs: 1000, endMs: 1000 })), ['end_before_start']);
  assert.deepEqual(codes(validateAudioOnlyExport({ ...wav, startMs: 2000, endMs: 1000 })), ['end_before_start']);
  assert.deepEqual(codes(validateAudioOnlyExport({ ...wav, durationMs: 0 })), ['invalid_duration']);
  assert.deepEqual(codes(validateAudioOnlyExport({ ...wav, endMs: 2000, durationMs: 1000 })), ['end_exceeds_duration']);
  assert.equal(validateAudioOnlyExport({ ...wav, endMs: 1000, durationMs: 1000 }).ok, true);
});

test('validates file name and extension match', () => {
  assert.deepEqual(codes(validateAudioOnlyExport({ ...wav, fileName: '' })), ['invalid_file_name']);
  assert.deepEqual(codes(validateAudioOnlyExport({ ...wav, fileName: 'clip' })), ['invalid_file_name']);
  assert.deepEqual(codes(validateAudioOnlyExport({ ...wav, fileName: '.wav' })), ['invalid_file_name']);
  assert.deepEqual(codes(validateAudioOnlyExport({ ...wav, fileName: 'dir/clip.wav' })), ['invalid_file_name']);
  assert.deepEqual(codes(validateAudioOnlyExport({ ...wav, fileName: 'clip.mp3' })), ['extension_mismatch']);
  assert.deepEqual(codes(validateAudioOnlyExport({ ...mp3, fileName: 'clip.wav' })), ['extension_mismatch']);
  assert.equal(validateAudioOnlyExport({ ...mp3, fileName: 'clip.MP3' }).value.fileName, 'clip.mp3');
});

test('collects multiple errors', () => {
  const r = validateAudioOnlyExport({ format: 'mp3', sampleRate: 1, bitrateKbps: 1, channels: 9, startMs: -1, endMs: 0, fileName: 'x.wav' });
  assert.equal(r.ok, false);
  assert.deepEqual(codes(r), ['unsupported_sample_rate', 'unsupported_bitrate', 'invalid_channels', 'invalid_start', 'invalid_end', 'extension_mismatch']);
});

test('serialize/deserialize round trip preserves normalized config', () => {
  const s = serializeAudioOnlyExport(mp3);
  const raw = JSON.parse(s);
  assert.equal(raw.schema, AUDIO_ONLY_SCHEMA);
  const back = deserializeAudioOnlyExport(s);
  assert.equal(back.ok, true);
  assert.deepEqual(back.value, mp3);
  const wavBack = deserializeAudioOnlyExport(serializeAudioOnlyExport(wav));
  assert.equal(wavBack.ok, true);
  assert.equal(wavBack.value.fileName, 'clip.wav');
  assert.equal(wavBack.value.bitrateKbps, null);
  assert.equal(serializeAudioOnlyExport(wavBack.value), serializeAudioOnlyExport(wav));
});

test('deserialize rejects bad JSON, schema, and config', () => {
  assert.deepEqual(codes(deserializeAudioOnlyExport('{')), ['invalid_json']);
  assert.deepEqual(codes(deserializeAudioOnlyExport('[]')), ['invalid_input']);
  assert.deepEqual(codes(deserializeAudioOnlyExport(JSON.stringify({ schema: 'v0' }))), ['invalid_schema']);
  const bad = deserializeAudioOnlyExport(JSON.stringify({ schema: AUDIO_ONLY_SCHEMA, ...mp3, bitrateKbps: 7 }));
  assert.deepEqual(codes(bad), ['unsupported_bitrate']);
});

test('serialize and operation builders throw AudioOnlyExportError', () => {
  assert.throws(() => serializeAudioOnlyExport({ ...wav, endMs: 0 }), (err) => {
    assert.ok(err instanceof AudioOnlyExportError);
    assert.equal(err.code, 'AUDIO_ONLY_EXPORT_INVALID');
    assert.deepEqual(err.errors.map((e) => e.code), ['invalid_end']);
    return true;
  });
  assert.throws(() => toAudioOnlyOperation({ ...mp3, channels: 0 }), AudioOnlyExportError);
});

test('operation/recipe round trip matches config validation', () => {
  const op = toAudioOnlyOperation(mp3);
  assert.deepEqual(op, { op: AUDIO_ONLY_OPERATION, version: 1, params: mp3 });
  assert.deepEqual(fromAudioOnlyOperation(JSON.parse(JSON.stringify(op))).value, op);
  assert.deepEqual(codes(fromAudioOnlyOperation(null)), ['invalid_input']);
  assert.deepEqual(codes(fromAudioOnlyOperation({ op: 'other', version: 1, params: mp3 })), ['invalid_op']);
  assert.deepEqual(codes(fromAudioOnlyOperation({ op: AUDIO_ONLY_OPERATION, version: 2, params: mp3 })), ['unsupported_version']);
  assert.deepEqual(codes(fromAudioOnlyOperation({ op: AUDIO_ONLY_OPERATION, version: 1, params: { ...mp3, fileName: 'a.wav' } })), ['extension_mismatch']);
});

test('encoder resolution sits behind replaceable platform boundary', () => {
  assert.equal(resolveEncoder('wav'), 'pcm_s16le');
  assert.equal(resolveEncoder('mp3'), 'libmp3lame');
  assert.equal(resolveEncoder('wav', { wav: 'pcm_s24le' }), 'pcm_s24le');
  assert.throws(() => resolveEncoder('ogg'), AudioOnlyExportError);
});
