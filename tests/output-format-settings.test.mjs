import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SETTINGS_VERSION,
  MIN_DIMENSION,
  MAX_DIMENSION,
  FPS_OPTIONS,
  CODEC_CONTAINERS,
  PRESETS,
  applySettingsPatch,
  createOutputFormatStore,
  createSettingsFromPreset,
  deserializeSettings,
  estimateFileSize,
  estimateFileSizeBytes,
  formatFileSize,
  getAspectRatio,
  listPresets,
  normalizeSettings,
  parseSettings,
  resolveCompatibility,
  resolvePresetId,
  serializeSettings,
  validateCompatibility,
} from '../src/modules/output-format-settings.mjs';

function baseSettings(overrides = {}) {
  return normalizeSettings({
    width: 1920,
    height: 1080,
    aspectRatioLocked: true,
    fps: 30,
    codec: 'h264',
    container: 'mp4',
    bitrateKbps: 12000,
    durationSec: 60,
    ...overrides,
  });
}

// ---------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------

test('every preset is internally valid and resolves to its own id', () => {
  for (const preset of Object.values(PRESETS)) {
    const validation = validateCompatibility(preset);
    assert.equal(validation.valid, true, `${preset.id} should be valid`);
    assert.equal(resolvePresetId(preset), preset.id);
  }
});

test('listPresets returns detached copies of all presets', () => {
  const presets = listPresets();
  assert.equal(presets.length, 4);
  const ids = presets.map((p) => p.id).sort();
  assert.deepEqual(ids, ['archive-master', 'square', 'youtube-main', 'youtube-shorts']);
  presets[0].width = 1;
  assert.notEqual(Object.values(PRESETS)[0].width, 1);
});

test('createSettingsFromPreset builds expected dimensions and ratios', () => {
  const main = createSettingsFromPreset('youtube-main');
  assert.equal(main.width, 1920);
  assert.equal(main.height, 1080);
  assert.equal(getAspectRatio(main), '16:9');

  const shorts = createSettingsFromPreset('youtube-shorts');
  assert.equal(shorts.width, 1080);
  assert.equal(shorts.height, 1920);
  assert.equal(getAspectRatio(shorts), '9:16');

  const square = createSettingsFromPreset('square');
  assert.equal(square.width, 1080);
  assert.equal(square.height, 1080);
  assert.equal(getAspectRatio(square), '1:1');

  const master = createSettingsFromPreset('archive-master');
  assert.equal(master.width, 3840);
  assert.equal(master.height, 2160);
  assert.equal(master.codec, 'prores');
  assert.equal(master.container, 'mov');
  assert.equal(getAspectRatio(master), '16:9');
});

test('createSettingsFromPreset keeps provided duration and lock flag', () => {
  const settings = createSettingsFromPreset('square', {
    durationSec: 12.5,
    aspectRatioLocked: false,
  });
  assert.equal(settings.durationSec, 12.5);
  assert.equal(settings.aspectRatioLocked, false);
});

test('unknown preset ids are rejected', () => {
  assert.throws(() => createSettingsFromPreset('nope'), RangeError);
  const store = createOutputFormatStore('youtube-main');
  assert.throws(() => store.selectPreset('nope'), RangeError);
});

test('store selects presets and reports custom when a field deviates', () => {
  const store = createOutputFormatStore('youtube-main');
  assert.equal(store.getSnapshot().presetId, 'youtube-main');

  store.selectPreset('square');
  assert.equal(store.getSnapshot().presetId, 'square');
  assert.equal(store.getSnapshot().aspectRatio, '1:1');

  store.setFps(60);
  assert.equal(store.getSnapshot().presetId, 'custom');

  store.setFps(30);
  assert.equal(store.getSnapshot().presetId, 'square');

  store.setBitrateKbps(9000);
  assert.equal(store.getSnapshot().presetId, 'custom');
});

test('aspect ratio lock toggle alone does not change preset identity', () => {
  const store = createOutputFormatStore('youtube-main');
  store.setAspectRatioLocked(false);
  assert.equal(store.getSnapshot().presetId, 'youtube-main');
  assert.equal(store.getSnapshot().settings.aspectRatioLocked, false);
});

test('selectPreset preserves current duration and lock preference', () => {
  const store = createOutputFormatStore('youtube-main');
  store.setDurationSec(42);
  store.setAspectRatioLocked(false);
  store.selectPreset('youtube-shorts');
  const settings = store.getSettings();
  assert.equal(settings.durationSec, 42);
  assert.equal(settings.aspectRatioLocked, false);
  assert.equal(settings.width, 1080);
  assert.equal(settings.height, 1920);
});

// ---------------------------------------------------------------------------
// Aspect ratio lock + resolution clamping
// ---------------------------------------------------------------------------

test('locked width change computes matching height', () => {
  const store = createOutputFormatStore('youtube-main');
  store.setWidth(1280);
  assert.deepEqual(
    { width: store.getSettings().width, height: store.getSettings().height },
    { width: 1280, height: 720 },
  );
});

test('locked height change computes matching width', () => {
  const store = createOutputFormatStore('youtube-main');
  store.setHeight(540);
  assert.deepEqual(
    { width: store.getSettings().width, height: store.getSettings().height },
    { width: 960, height: 540 },
  );
});

test('locked resize rounds both dimensions to even pixels', () => {
  const store = createOutputFormatStore('youtube-main');
  store.setWidth(1001);
  const { width, height } = store.getSettings();
  assert.equal(width % 2, 0);
  assert.equal(height % 2, 0);
  assert.equal(width, 1002);
  assert.equal(height, 564);
});

test('locked resize clamps to minimum resolution and keeps even dimensions', () => {
  const store = createOutputFormatStore('youtube-main');
  store.setWidth(10);
  const { width, height } = store.getSettings();
  assert.equal(width, 228);
  assert.equal(height, MIN_DIMENSION);
  assert.ok(width >= MIN_DIMENSION && height >= MIN_DIMENSION);
  assert.equal(width % 2, 0);
  assert.equal(height % 2, 0);
});

test('locked resize clamps to maximum resolution on wide and tall ratios', () => {
  const wide = createOutputFormatStore('youtube-main');
  wide.setWidth(MAX_DIMENSION * 2);
  assert.deepEqual(
    { width: wide.getSettings().width, height: wide.getSettings().height },
    { width: MAX_DIMENSION, height: Math.round((MAX_DIMENSION * 9) / 16 / 2) * 2 },
  );

  const tall = createOutputFormatStore('youtube-shorts');
  tall.setWidth(MAX_DIMENSION * 2);
  assert.deepEqual(
    { width: tall.getSettings().width, height: tall.getSettings().height },
    { width: Math.round((MAX_DIMENSION * 9) / 16 / 2) * 2, height: MAX_DIMENSION },
  );
});

test('unlocked resize changes only the edited dimension', () => {
  const store = createOutputFormatStore('youtube-main');
  store.setAspectRatioLocked(false);
  store.setWidth(1000);
  assert.deepEqual(
    { width: store.getSettings().width, height: store.getSettings().height },
    { width: 1000, height: 1080 },
  );
  store.setHeight(500);
  assert.deepEqual(
    { width: store.getSettings().width, height: store.getSettings().height },
    { width: 1000, height: 500 },
  );
});

test('re-locking uses the current dimensions as the new ratio', () => {
  const store = createOutputFormatStore('youtube-main');
  store.setAspectRatioLocked(false);
  store.setWidth(1000);
  store.setAspectRatioLocked(true);
  store.setHeight(500);
  // 1000:1080 = 25:27 -> width = 500 * 1000 / 1080 = 462.96 -> even 462
  assert.equal(store.getSettings().width, 462);
  assert.equal(store.getSettings().height, 500);
  assert.equal(getAspectRatio(store.getSettings()), '231:250');
});

test('square and shorts presets keep their ratios under locked edits', () => {
  const square = createOutputFormatStore('square');
  square.setWidth(720);
  assert.deepEqual(
    { width: square.getSettings().width, height: square.getSettings().height },
    { width: 720, height: 720 },
  );

  const shorts = createOutputFormatStore('youtube-shorts');
  shorts.setHeight(960);
  assert.deepEqual(
    { width: shorts.getSettings().width, height: shorts.getSettings().height },
    { width: 540, height: 960 },
  );
});

test('patch with both dimensions applies both with even rounding and clamps', () => {
  const next = applySettingsPatch(baseSettings(), { width: 1279, height: 719 });
  assert.equal(next.width, 1280);
  assert.equal(next.height, 720);
});

test('getAspectRatio reduces dimensions by gcd', () => {
  assert.equal(getAspectRatio({ width: 1920, height: 1080 }), '16:9');
  assert.equal(getAspectRatio({ width: 1000, height: 500 }), '2:1');
  assert.equal(getAspectRatio({ width: 1080, height: 1920 }), '9:16');
});

// ---------------------------------------------------------------------------
// Compatibility validation + deterministic fallback
// ---------------------------------------------------------------------------

test('validateCompatibility accepts valid combinations', () => {
  assert.deepEqual(validateCompatibility({ fps: 30, codec: 'h264', container: 'mp4' }), {
    valid: true,
    issues: [],
  });
  assert.equal(
    validateCompatibility({ fps: 120, codec: 'av1', container: 'mp4' }).valid,
    true,
  );
  assert.equal(
    validateCompatibility({ fps: 60, codec: 'vp9', container: 'webm' }).valid,
    true,
  );
  assert.equal(
    validateCompatibility({ fps: 60, codec: 'prores', container: 'mov' }).valid,
    true,
  );
});

test('validateCompatibility reports codec/container mismatches', () => {
  const prores = validateCompatibility({ fps: 30, codec: 'prores', container: 'mp4' });
  assert.equal(prores.valid, false);
  assert.equal(prores.issues[0].code, 'CODEC_CONTAINER_MISMATCH');

  const h264Webm = validateCompatibility({ fps: 30, codec: 'h264', container: 'webm' });
  assert.equal(h264Webm.valid, false);
  assert.equal(h264Webm.issues[0].code, 'CODEC_CONTAINER_MISMATCH');
});

test('validateCompatibility reports fps limits across codec and container', () => {
  const h264 = validateCompatibility({ fps: 120, codec: 'h264', container: 'mp4' });
  assert.equal(h264.valid, false);
  assert.equal(h264.issues[0].code, 'FPS_EXCEEDS_LIMIT');

  const webm = validateCompatibility({ fps: 120, codec: 'av1', container: 'webm' });
  assert.equal(webm.valid, false);
  assert.equal(webm.issues[0].code, 'FPS_EXCEEDS_LIMIT');
});

test('validateCompatibility reports unknown inputs and unsupported fps', () => {
  const result = validateCompatibility({ fps: 29, codec: 'x', container: 'y' });
  assert.equal(result.valid, false);
  const codes = result.issues.map((issue) => issue.code).sort();
  assert.deepEqual(codes, ['UNKNOWN_CODEC', 'UNKNOWN_CONTAINER', 'UNSUPPORTED_FPS']);
});

test('resolveCompatibility keeps codec and picks its preferred container by default', () => {
  const prores = resolveCompatibility({ fps: 30, codec: 'prores', container: 'mp4' });
  assert.equal(prores.changed, true);
  assert.deepEqual(
    { fps: prores.fps, codec: prores.codec, container: prores.container },
    { fps: 30, codec: 'prores', container: 'mov' },
  );

  const h264 = resolveCompatibility({ fps: 30, codec: 'h264', container: 'webm' });
  assert.equal(h264.codec, 'h264');
  assert.equal(h264.container, 'mp4');
});

test('resolveCompatibility can prefer keeping the container', () => {
  const h264 = resolveCompatibility(
    { fps: 30, codec: 'h264', container: 'webm' },
    { prefer: 'container' },
  );
  assert.equal(h264.codec, 'vp9');
  assert.equal(h264.container, 'webm');

  const prores = resolveCompatibility(
    { fps: 30, codec: 'prores', container: 'mp4' },
    { prefer: 'container' },
  );
  assert.equal(prores.codec, 'h264');
  assert.equal(prores.container, 'mp4');
});

test('resolveCompatibility lowers fps to the highest allowed option', () => {
  const h264 = resolveCompatibility({ fps: 120, codec: 'h264', container: 'mp4' });
  assert.equal(h264.fps, 60);
  assert.equal(h264.codec, 'h264');
  assert.equal(h264.container, 'mp4');

  const webm = resolveCompatibility({ fps: 120, codec: 'av1', container: 'webm' });
  assert.equal(webm.fps, 60);
  assert.equal(webm.codec, 'av1');
  assert.equal(webm.container, 'webm');
});

test('resolveCompatibility snaps unsupported fps and unknown values deterministically', () => {
  const snapped = resolveCompatibility({ fps: 29, codec: 'h264', container: 'mp4' });
  assert.equal(snapped.fps, 30);

  const unknown = resolveCompatibility({ fps: 999, codec: 'weird', container: 'weird' });
  assert.deepEqual(
    { fps: unknown.fps, codec: unknown.codec, container: unknown.container },
    { fps: 60, codec: 'h264', container: 'mp4' },
  );
});

test('resolveCompatibility returns identical results for repeated calls', () => {
  const input = { fps: 120, codec: 'prores', container: 'webm' };
  const first = resolveCompatibility(input);
  const second = resolveCompatibility(input);
  assert.deepEqual(first, second);
  assert.equal(first.codec, 'prores');
  assert.equal(first.container, 'mov');
  assert.equal(first.fps, 60);
});

test('store setters resolve invalid combos while respecting user intent', () => {
  const store = createOutputFormatStore('youtube-main');

  store.setCodec('prores');
  assert.equal(store.getSettings().codec, 'prores');
  assert.equal(store.getSettings().container, 'mov');

  const webmStore = createOutputFormatStore('youtube-main');
  webmStore.setContainer('webm');
  assert.equal(webmStore.getSettings().container, 'webm');
  assert.equal(webmStore.getSettings().codec, 'vp9');

  const fpsStore = createOutputFormatStore('youtube-main');
  fpsStore.setFps(120);
  assert.equal(fpsStore.getSettings().fps, 60);

  const av1Store = createOutputFormatStore('youtube-main');
  av1Store.setCodec('av1');
  av1Store.setFps(120);
  assert.equal(av1Store.getSettings().fps, 120);
  assert.equal(av1Store.getSettings().codec, 'av1');
});

test('store set with fps and codec resolves 120fps against new codec', () => {
  const store = createOutputFormatStore('youtube-main');
  store.set({ fps: 120, codec: 'av1' });
  assert.equal(store.getSettings().fps, 120);
  assert.equal(store.getSettings().codec, 'av1');
  assert.equal(store.getSettings().container, 'mp4');
});

// ---------------------------------------------------------------------------
// File size estimation
// ---------------------------------------------------------------------------

test('estimateFileSizeBytes uses bitrate and duration', () => {
  const settings = baseSettings({ bitrateKbps: 12000, durationSec: 60 });
  assert.equal(estimateFileSizeBytes(settings), 90_000_000);
});

test('estimateFileSize handles zero duration and clamps negative values', () => {
  assert.equal(estimateFileSizeBytes(baseSettings({ durationSec: 0 })), 0);
  assert.equal(estimateFileSizeBytes(baseSettings({ durationSec: -5 })), 0);
  assert.equal(estimateFileSize(baseSettings({ durationSec: 0 })).formatted, '0 B');
});

test('estimateFileSize returns bytes, megabytes and formatted string', () => {
  const result = estimateFileSize(baseSettings({ bitrateKbps: 8000, durationSec: 30 }));
  // 8000 kbps * 30 s / 8 = 30,000,000 bytes
  assert.equal(result.bytes, 30_000_000);
  assert.equal(result.megabytes, 30);
  assert.equal(result.formatted, '30.0 MB');
  assert.equal(result.bitrateKbps, 8000);
  assert.equal(result.durationSec, 30);
});

test('formatFileSize formats common magnitudes', () => {
  assert.equal(formatFileSize(0), '0 B');
  assert.equal(formatFileSize(999), '999 B');
  assert.equal(formatFileSize(1500), '1.5 KB');
  assert.equal(formatFileSize(1_500_000), '1.5 MB');
  assert.equal(formatFileSize(2_500_000_000), '2.5 GB');
});

// ---------------------------------------------------------------------------
// Serialization / deserialization
// ---------------------------------------------------------------------------

test('serialize/deserialize round-trips settings with a version field', () => {
  const settings = baseSettings({
    width: 1280,
    height: 720,
    aspectRatioLocked: false,
    fps: 60,
    codec: 'hevc',
    container: 'mov',
    bitrateKbps: 15000,
    durationSec: 12.5,
  });
  const serialized = serializeSettings(settings);
  const parsedJson = JSON.parse(serialized);
  assert.equal(parsedJson.version, SETTINGS_VERSION);

  const parsed = parseSettings(serialized);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.version, SETTINGS_VERSION);
  assert.deepEqual(parsed.warnings, []);
  assert.deepEqual(parsed.settings, settings);
  assert.deepEqual(deserializeSettings(serialized), settings);
});

test('parseSettings defends against invalid JSON and non-object input', () => {
  const badJson = parseSettings('{not json');
  assert.equal(badJson.ok, false);
  assert.ok(badJson.warnings.includes('INVALID_JSON'));
  assert.equal(badJson.settings.width, 1920);

  for (const input of [null, 123, '[]', []]) {
    const parsed = parseSettings(input);
    assert.equal(parsed.ok, false);
    assert.ok(parsed.warnings.includes('NOT_AN_OBJECT'));
    assert.equal(parsed.settings.width, 1920);
    assert.equal(parsed.settings.height, 1080);
  }
});

test('parseSettings reports missing version and missing fields but stays usable', () => {
  const parsed = parseSettings({ width: 1280, height: 720 });
  assert.equal(parsed.ok, false);
  assert.equal(parsed.version, null);
  for (const warning of [
    'MISSING_VERSION',
    'MISSING_FPS',
    'MISSING_CODEC',
    'MISSING_CONTAINER',
    'MISSING_BITRATE',
    'MISSING_DURATION',
  ]) {
    assert.ok(parsed.warnings.includes(warning), `expected ${warning}`);
  }
  assert.equal(parsed.settings.width, 1280);
  assert.equal(parsed.settings.height, 720);
  assert.equal(parsed.settings.codec, 'h264');
  assert.equal(parsed.settings.container, 'mp4');
});

test('parseSettings accepts future versions with a warning', () => {
  const parsed = parseSettings({
    version: 99,
    width: 1080,
    height: 1920,
    aspectRatioLocked: true,
    fps: 30,
    codec: 'h264',
    container: 'mp4',
    bitrateKbps: 10000,
    durationSec: 30,
  });
  assert.equal(parsed.ok, false);
  assert.equal(parsed.version, 99);
  assert.deepEqual(parsed.warnings, ['UNSUPPORTED_VERSION']);
  assert.equal(parsed.settings.width, 1080);
});

test('parseSettings sanitizes invalid field types and values', () => {
  const parsed = parseSettings({
    version: 1,
    width: 'abc',
    height: null,
    aspectRatioLocked: 'yes',
    fps: 29,
    codec: 'xyz',
    container: 'avi',
    bitrateKbps: -5,
    durationSec: 'nope',
  });
  assert.equal(parsed.ok, false);
  assert.equal(parsed.settings.width, 1920);
  assert.equal(parsed.settings.height, 1080);
  assert.equal(parsed.settings.aspectRatioLocked, true);
  assert.equal(parsed.settings.fps, 30);
  assert.equal(parsed.settings.codec, 'h264');
  assert.equal(parsed.settings.container, 'mp4');
  assert.equal(parsed.settings.bitrateKbps, 12000);
  assert.equal(parsed.settings.durationSec, 60);
  for (const warning of [
    'INVALID_WIDTH',
    'INVALID_HEIGHT',
    'INVALID_ASPECT_LOCK',
    'INVALID_FPS',
    'INVALID_CODEC',
    'INVALID_CONTAINER',
    'INVALID_BITRATE',
    'INVALID_DURATION',
  ]) {
    assert.ok(parsed.warnings.includes(warning), `expected ${warning}`);
  }
});

test('parseSettings clamps dimensions to even values inside bounds', () => {
  const low = parseSettings({
    version: 1,
    width: 5,
    height: 7,
    aspectRatioLocked: true,
    fps: 30,
    codec: 'h264',
    container: 'mp4',
    bitrateKbps: 12000,
    durationSec: 60,
  });
  assert.equal(low.settings.width, MIN_DIMENSION);
  assert.equal(low.settings.height, MIN_DIMENSION);

  const high = parseSettings({
    version: 1,
    width: 99999,
    height: 99999,
    aspectRatioLocked: true,
    fps: 30,
    codec: 'h264',
    container: 'mp4',
    bitrateKbps: 12000,
    durationSec: 60,
  });
  assert.equal(high.settings.width, MAX_DIMENSION);
  assert.equal(high.settings.height, MAX_DIMENSION);

  const odd = parseSettings({
    version: 1,
    width: 1001,
    height: 563,
    aspectRatioLocked: true,
    fps: 30,
    codec: 'h264',
    container: 'mp4',
    bitrateKbps: 12000,
    durationSec: 60,
  });
  assert.equal(odd.settings.width % 2, 0);
  assert.equal(odd.settings.height % 2, 0);
});

test('parseSettings resolves incompatible codec/container/fps combinations', () => {
  const parsed = parseSettings({
    version: 1,
    width: 3840,
    height: 2160,
    aspectRatioLocked: true,
    fps: 120,
    codec: 'prores',
    container: 'mp4',
    bitrateKbps: 220000,
    durationSec: 60,
  });
  assert.equal(parsed.ok, false);
  assert.ok(parsed.warnings.includes('COMPATIBILITY_ADJUSTED'));
  assert.equal(parsed.settings.codec, 'prores');
  assert.equal(parsed.settings.container, 'mov');
  assert.equal(parsed.settings.fps, 60);
  assert.equal(validateCompatibility(parsed.settings).valid, true);
});

test('parseSettings clamps bitrate and duration limits', () => {
  const parsed = parseSettings({
    version: 1,
    width: 1920,
    height: 1080,
    aspectRatioLocked: true,
    fps: 30,
    codec: 'h264',
    container: 'mp4',
    bitrateKbps: 999999999,
    durationSec: 999999,
  });
  assert.equal(parsed.settings.bitrateKbps, 1_000_000);
  assert.equal(parsed.settings.durationSec, 86_400);
});

// ---------------------------------------------------------------------------
// Store history, dirty tracking, options
// ---------------------------------------------------------------------------

test('initial store snapshot is clean and matches default preset', () => {
  const store = createOutputFormatStore();
  const snapshot = store.getSnapshot();
  assert.equal(snapshot.presetId, 'youtube-main');
  assert.equal(snapshot.aspectRatio, '16:9');
  assert.equal(snapshot.dirty, false);
  assert.equal(snapshot.canUndo, false);
  assert.equal(snapshot.canRedo, false);
  assert.equal(snapshot.undoCount, 0);
  assert.equal(snapshot.settings.durationSec, 60);
});

test('undo/redo restores settings and dirty state', () => {
  const store = createOutputFormatStore('youtube-main');
  store.setWidth(1280);
  assert.equal(store.getSnapshot().dirty, true);
  assert.equal(store.getSnapshot().canUndo, true);
  assert.equal(store.getSnapshot().undoCount, 1);

  assert.equal(store.undo(), true);
  assert.deepEqual(store.getSettings(), baseSettings());
  assert.equal(store.getSnapshot().dirty, false);
  assert.equal(store.getSnapshot().canRedo, true);

  assert.equal(store.redo(), true);
  assert.equal(store.getSettings().width, 1280);
  assert.equal(store.getSettings().height, 720);
  assert.equal(store.getSnapshot().dirty, true);
  assert.equal(store.getSnapshot().canRedo, false);

  assert.equal(store.redo(), false);
});

test('undo and redo return false when stacks are empty', () => {
  const store = createOutputFormatStore('youtube-main');
  assert.equal(store.undo(), false);
  assert.equal(store.redo(), false);
});

test('a new change clears the redo stack', () => {
  const store = createOutputFormatStore('youtube-main');
  store.setWidth(1280);
  store.setWidth(1600);
  store.undo();
  assert.equal(store.getSnapshot().canRedo, true);
  store.setHeight(900);
  assert.equal(store.getSnapshot().canRedo, false);
  assert.equal(store.getSettings().width, 1600);
  assert.equal(store.getSettings().height, 900);
});

test('no-op updates do not push history', () => {
  const store = createOutputFormatStore('youtube-main');
  assert.equal(store.setWidth(1920), false);
  assert.equal(store.getSnapshot().undoCount, 0);
  assert.equal(store.setFps(30), false);
  assert.equal(store.getSnapshot().undoCount, 0);
});

test('history is capped at historyLimit', () => {
  const store = createOutputFormatStore('youtube-main', { historyLimit: 2 });
  store.setBitrateKbps(13000);
  store.setBitrateKbps(14000);
  store.setBitrateKbps(15000);
  assert.equal(store.getSnapshot().undoCount, 2);
  assert.equal(store.undo(), true);
  assert.equal(store.undo(), true);
  assert.equal(store.undo(), false);
  assert.equal(store.getSettings().bitrateKbps, 13000);
});

test('historyLimit 0 disables undo while still applying changes', () => {
  const store = createOutputFormatStore('youtube-main', { historyLimit: 0 });
  store.setWidth(1280);
  assert.equal(store.getSettings().width, 1280);
  assert.equal(store.getSnapshot().undoCount, 0);
  assert.equal(store.undo(), false);
});

test('markSaved resets dirty baseline and tracks later edits', () => {
  const store = createOutputFormatStore('youtube-main');
  store.setWidth(1280);
  assert.equal(store.getSnapshot().dirty, true);
  store.markSaved();
  assert.equal(store.getSnapshot().dirty, false);

  store.setFps(60);
  assert.equal(store.getSnapshot().dirty, true);
  store.undo();
  assert.equal(store.getSnapshot().dirty, false);
});

test('undoing past the saved baseline marks the store dirty', () => {
  const store = createOutputFormatStore('youtube-main');
  store.setWidth(1280);
  store.markSaved();
  assert.equal(store.undo(), true);
  assert.equal(store.getSettings().width, 1920);
  assert.equal(store.getSnapshot().dirty, true);
});

test('revertToSaved returns to the saved baseline and is undoable', () => {
  const store = createOutputFormatStore('youtube-main');
  store.setWidth(1280);
  store.markSaved();
  store.setFps(60);
  assert.equal(store.getSnapshot().dirty, true);
  assert.equal(store.revertToSaved(), true);
  assert.equal(store.getSnapshot().dirty, false);
  assert.equal(store.getSettings().fps, 30);
  assert.equal(store.getSettings().width, 1280);
  assert.equal(store.undo(), true);
  assert.equal(store.getSettings().fps, 60);
});

test('selectPreset is undoable and marks dirty', () => {
  const store = createOutputFormatStore('youtube-main');
  store.selectPreset('archive-master');
  assert.equal(store.getSnapshot().presetId, 'archive-master');
  assert.equal(store.getSnapshot().dirty, true);
  assert.equal(store.undo(), true);
  assert.equal(store.getSnapshot().presetId, 'youtube-main');
  assert.equal(store.getSnapshot().dirty, false);
});

test('getSettings returns a detached copy', () => {
  const store = createOutputFormatStore('youtube-main');
  const copy = store.getSettings();
  copy.width = 1234;
  assert.equal(store.getSettings().width, 1920);
});

test('serialize and loadSerialized integrate with the store history', () => {
  const store = createOutputFormatStore('youtube-main');
  store.setWidth(1280);
  store.setDurationSec(15);
  const serialized = store.serialize();

  const restored = createOutputFormatStore();
  const parsed = restored.loadSerialized(serialized);
  assert.equal(parsed.ok, true);
  assert.equal(restored.getSettings().width, 1280);
  assert.equal(restored.getSettings().height, 720);
  assert.equal(restored.getSettings().durationSec, 15);
  assert.equal(restored.getSnapshot().dirty, true);
  assert.equal(restored.undo(), true);
  assert.equal(restored.getSettings().width, 1920);
});

test('loadSerialized defends against bad input and still produces valid settings', () => {
  const store = createOutputFormatStore('youtube-main');
  const parsed = store.loadSerialized('broken');
  assert.equal(parsed.ok, false);
  assert.equal(validateCompatibility(store.getSettings()).valid, true);
  assert.equal(store.getSettings().width, 1920);
});

test('getOptions exposes presets, options and limits for API/AI callers', () => {
  const store = createOutputFormatStore('youtube-main');
  const options = store.getOptions();
  assert.equal(options.version, SETTINGS_VERSION);
  assert.equal(options.presets.length, 4);
  assert.deepEqual(options.fps, [...FPS_OPTIONS]);
  assert.deepEqual(
    options.codecs.map((codec) => codec.id),
    ['h264', 'hevc', 'vp9', 'av1', 'prores'],
  );
  assert.deepEqual(
    options.containers.map((container) => container.id),
    ['mp4', 'mov', 'webm', 'mkv'],
  );
  assert.deepEqual(options.limits, {
    minDimension: MIN_DIMENSION,
    maxDimension: MAX_DIMENSION,
    minBitrateKbps: 1,
    maxBitrateKbps: 1_000_000,
    maxDurationSec: 86_400,
  });
  const h264 = options.codecs.find((codec) => codec.id === 'h264');
  assert.deepEqual(h264.containers, [...CODEC_CONTAINERS.h264]);
});

test('store snapshot includes estimated file size for the current settings', () => {
  const store = createOutputFormatStore('youtube-main');
  store.setDurationSec(30);
  const snapshot = store.getSnapshot();
  // 12000 kbps * 30 s / 8 = 45,000,000 bytes
  assert.equal(snapshot.estimatedFileSize.bytes, 45_000_000);
  assert.equal(snapshot.estimatedFileSize.formatted, '45.0 MB');
});

test('store handles updates for bitrate and duration clamping', () => {
  const store = createOutputFormatStore('youtube-main');
  store.setBitrateKbps(0);
  assert.equal(store.getSettings().bitrateKbps, 1);
  store.setBitrateKbps(5_000_000);
  assert.equal(store.getSettings().bitrateKbps, 1_000_000);
  store.setDurationSec(-10);
  assert.equal(store.getSettings().durationSec, 0);
  store.setDurationSec(1_000_000);
  assert.equal(store.getSettings().durationSec, 86_400);
});
