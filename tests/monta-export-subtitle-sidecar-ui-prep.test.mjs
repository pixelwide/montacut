import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FORMATS,
  MODES,
  COMMAND_TYPE,
  VERSION,
  createSubtitleSidecarCommand,
  validateCommand,
  buildSidecarFileName,
  planSidecarOutput,
  serializeCommand,
  deserializeCommand,
} from '../src/modules/monta-export-subtitle-sidecar-ui-prep.mjs';

test('createSubtitleSidecarCommand applies defaults and normalizes', () => {
  const cmd = createSubtitleSidecarCommand({ outputName: 'clip.mp4', language: 'KO' });
  assert.equal(cmd.type, COMMAND_TYPE);
  assert.equal(cmd.version, VERSION);
  assert.equal(cmd.mode, MODES.SIDECAR);
  assert.deepEqual(cmd.formats, ['srt']);
  assert.equal(cmd.language, 'ko');
  assert.equal(cmd.outputName, 'clip.mp4');

  const multi = createSubtitleSidecarCommand({
    outputName: 'clip.mp4',
    formats: ['SRT', 'vtt'],
    language: 'en-us',
  });
  assert.deepEqual(multi.formats, ['srt', 'vtt']);
  assert.equal(multi.language, 'en-US');
  assert.equal(validateCommand(multi).language, 'en-US');
});

test('invalid inputs are rejected', () => {
  assert.throws(() => createSubtitleSidecarCommand(null), TypeError);
  assert.throws(() => createSubtitleSidecarCommand({ outputName: 'a.mp4', mode: 'none' }), RangeError);
  assert.throws(() => createSubtitleSidecarCommand({ outputName: 'a.mp4', formats: ['ass'] }), RangeError);
  assert.throws(() => createSubtitleSidecarCommand({ outputName: 'a.mp4', formats: ['srt', 'srt'] }), RangeError);
  assert.throws(() => createSubtitleSidecarCommand({ outputName: 'a.mp4', formats: [] }), RangeError);
  assert.throws(() => createSubtitleSidecarCommand({ outputName: 'a.mp4', formats: 'srt' }), TypeError);
  assert.throws(() => createSubtitleSidecarCommand({ outputName: 'a.mp4', formats: [1] }), TypeError);
  assert.throws(() => createSubtitleSidecarCommand({}), TypeError);
  assert.throws(() => createSubtitleSidecarCommand({ outputName: '' }), RangeError);
  assert.throws(() => createSubtitleSidecarCommand({ outputName: 'dir/a.mp4' }), RangeError);
  assert.throws(() => createSubtitleSidecarCommand({ outputName: 'a\\b.mp4' }), RangeError);
  assert.throws(() => createSubtitleSidecarCommand({ outputName: '.mp4' }), RangeError);
  assert.throws(() => createSubtitleSidecarCommand({ outputName: 'a.mp4', language: 'korean' }), RangeError);
  assert.throws(() => createSubtitleSidecarCommand({ outputName: 'a.mp4', language: 42 }), TypeError);
  assert.throws(() => createSubtitleSidecarCommand({ outputName: 'a.mp4', type: 'other' }), RangeError);
  assert.throws(() => createSubtitleSidecarCommand({ outputName: 'a.mp4', version: 2 }), RangeError);
});

test('burn-in and sidecar formats are mutually exclusive', () => {
  const burnIn = createSubtitleSidecarCommand({ mode: MODES.BURN_IN, outputName: 'clip.mp4' });
  assert.deepEqual(burnIn.formats, []);
  assert.deepEqual(planSidecarOutput(burnIn).files, []);

  assert.throws(
    () => createSubtitleSidecarCommand({ mode: MODES.BURN_IN, formats: ['srt'], outputName: 'clip.mp4' }),
    /burn-in/,
  );
  const sidecar = createSubtitleSidecarCommand({ outputName: 'clip.mp4' });
  assert.equal(planSidecarOutput(sidecar).files.length, 1);
});

test('buildSidecarFileName adds language suffix and index', () => {
  assert.equal(buildSidecarFileName('clip.mp4', FORMATS.SRT, 'ko'), 'clip.ko.srt');
  assert.equal(buildSidecarFileName('clip.mp4', FORMATS.VTT), 'clip.vtt');
  assert.equal(buildSidecarFileName('clip.mp4', 'SRT', 'en-US', 2), 'clip.en-US.2.srt');
  assert.equal(buildSidecarFileName('my.trip.2026.mp4', 'vtt', 'ja'), 'my.trip.2026.ja.vtt');
  assert.equal(buildSidecarFileName('clip', 'srt'), 'clip.srt');
  assert.throws(() => buildSidecarFileName('clip.mp4', 'ass'), RangeError);
  assert.throws(() => buildSidecarFileName('clip.mp4', 'srt', 'ko', 0), RangeError);
  assert.throws(() => buildSidecarFileName('clip.mp4', 'srt', 'ko', 1.5), RangeError);
});

test('planSidecarOutput avoids collisions case-insensitively', () => {
  const cmd = createSubtitleSidecarCommand({ outputName: 'clip.mp4', language: 'ko' });
  const fresh = planSidecarOutput(cmd);
  assert.deepEqual(fresh.files, [{ format: 'srt', fileName: 'clip.ko.srt', language: 'ko' }]);

  const existing = ['CLIP.KO.SRT', 'clip.ko.2.srt'];
  const planned = planSidecarOutput(cmd, existing);
  assert.equal(planned.files[0].fileName, 'clip.ko.3.srt');
  assert.deepEqual(existing, ['CLIP.KO.SRT', 'clip.ko.2.srt']);

  const both = createSubtitleSidecarCommand({
    outputName: 'clip.mp4',
    formats: ['srt', 'vtt'],
    language: 'ko',
  });
  const multi = planSidecarOutput(both, ['clip.ko.srt', 'clip.ko.vtt']);
  assert.deepEqual(multi.files.map((f) => f.fileName), ['clip.ko.2.srt', 'clip.ko.2.vtt']);

  assert.throws(() => planSidecarOutput(cmd, 'clip.ko.srt'), TypeError);
  assert.throws(() => planSidecarOutput(cmd, ['']), TypeError);
});

test('command serialization roundtrips and rejects malformed JSON', () => {
  const cmd = createSubtitleSidecarCommand({
    outputName: 'clip.mp4',
    formats: ['srt', 'vtt'],
    language: 'ko',
  });
  const json = serializeCommand(cmd);
  assert.deepEqual(deserializeCommand(json), cmd);
  assert.deepEqual(deserializeCommand(serializeCommand({ ...cmd })), cmd);

  assert.throws(() => deserializeCommand('{bad'), TypeError);
  assert.throws(() => deserializeCommand(42), TypeError);
  assert.throws(() => deserializeCommand('null'), TypeError);
  assert.throws(() => deserializeCommand(JSON.stringify({ ...cmd, formats: ['srt', 'srt'] })), RangeError);
  assert.throws(() => deserializeCommand(JSON.stringify({ ...cmd, formats: ['ass'] })), RangeError);
  assert.throws(
    () => deserializeCommand(JSON.stringify({ ...cmd, mode: 'burn-in', formats: ['srt'] })),
    RangeError,
  );
  assert.throws(() => deserializeCommand(JSON.stringify({ ...cmd, outputName: '../a.mp4' })), RangeError);
});
