import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TEMPLATE_VERSION, TRACK_KINDS, FPS_VALUES, DEFAULTS, PLATFORMS, MAC_ONLY, OPERATIONS,
  normalizeTemplate, extractTemplate, applyTemplate, uniqueName, saveTemplate,
  serializeTemplate, deserializeTemplate, runOperation, runInstruction,
} from '../src/modules/monta-project-template-save-apply-ui-prep.mjs';
const project = {
  name: 'My Project',
  canvas: { width: 1920, height: 1080, fps: 60, aspectRatio: '16:9', colorSpace: 'bt709', extra: 'keep' },
  tracks: [
    { id: 'v1', kind: 'video', role: 'main', locked: true, status: 'ready', clips: [{ mediaId: 'm1' }] },
    { id: 'a1', kind: 'audio', role: 'voice', locked: false, status: 'ready', clips: [] },
    { id: 'x9', kind: 'overlay', role: 'extra', locked: false, status: 'ready' }],
  textStyle: { fontId: 'pretendard', fontSizePx: 52, color: '#fff000', outlineColor: '#111111', maxLines: 1, maxCps: 15, position: 'top-center', extraText: true },
  export: { presetId: 'youtube-1080p', format: 'mov', codec: 'prores', bitrateKbps: 20000, outputPath: '/Users/me/out/final.mov' },
  media: [{ id: 'm1', path: '/Users/me/video.mp4' }], notes: 'private project note', paths: ['/Users/me/video.mp4'] };
const tpl = normalizeTemplate({
  name: 'Shorts', version: 1,
  canvas: { width: 1080, height: 1920, fps: 30, aspectRatio: '9:16', colorSpace: 'bt709' },
  tracks: [{ id: 'v1', kind: 'video', role: 'main', locked: true }, { id: 't1', kind: 'subtitle', role: 'main-subtitle', locked: false }],
  textStyle: { fontId: 'noto', fontSizePx: 44, color: '#ffffff', outlineColor: '#000000', maxLines: 2, maxCps: 17, position: 'bottom-center' },
  export: { presetId: 'youtube-shorts-vertical', format: 'mp4', codec: 'h264', bitrateKbps: 12000 } });
test('constants and platform boundary are exposed', () => {
  assert.equal(TEMPLATE_VERSION, 1);
  assert.deepEqual(TRACK_KINDS, ['video', 'overlay', 'audio', 'subtitle']);
  assert.deepEqual(FPS_VALUES, [24, 25, 30, 60]);
  assert.deepEqual(Object.keys(PLATFORMS), ['darwin', 'linux', 'win32']);
  assert.ok(MAC_ONLY.length > 0 && Object.isFrozen(DEFAULTS) && Object.isFrozen(PLATFORMS.darwin));
  assert.equal(PLATFORMS.darwin.isAbsolutePath('/a'), true);
  assert.equal(PLATFORMS.darwin.isAbsolutePath('a/b'), false);
  assert.equal(PLATFORMS.win32.isAbsolutePath('C:\\a'), true);
  assert.equal(PLATFORMS.win32.isAbsolutePath('a/b'), false);
  assert.throws(() => normalizeTemplate({ name: 'x' }, { platform: 'amiga' }), /platform/);
});
test('extractTemplate keeps settings only and excludes media, paths, and notes', () => {
  const t = extractTemplate(project, { name: 'My Template' });
  const json = JSON.stringify(t);
  for (const leaked of ['/Users', 'private project note', 'video.mp4', 'media', 'notes', 'outputPath', 'clips', 'extraText']) {
    assert.ok(!json.includes(leaked), `leaked: ${leaked}`);
  }
  assert.deepEqual(t.canvas, { width: 1920, height: 1080, fps: 60, aspectRatio: '16:9', colorSpace: 'bt709' });
  assert.equal(t.tracks.length, 3); assert.equal(t.export.presetId, 'youtube-1080p'); assert.equal(t.name, 'My Template');
  assert.ok(Object.isFrozen(t) && Object.isFrozen(t.canvas) && Object.isFrozen(t.tracks[0]));
  assert.throws(() => extractTemplate(null), /project/);
  assert.throws(() => extractTemplate({ ...project, name: '' }), /name/);
  assert.throws(() => extractTemplate({ ...project, tracks: 'bad' }), /tracks/);
  assert.throws(() => extractTemplate({ ...project, export: { presetId: '/tmp/abs' } }), /absolute path/);
});
test('normalizeTemplate applies defaults for missing fields and version mismatches', () => {
  const min = normalizeTemplate({ name: 'Min' });
  assert.deepEqual(min.warnings, ['missing-version']);
  assert.deepEqual(min.canvas, DEFAULTS.canvas); assert.deepEqual(min.tracks, DEFAULTS.tracks);
  assert.deepEqual(min.textStyle, DEFAULTS.textStyle); assert.deepEqual(min.export, DEFAULTS.export);
  const old = normalizeTemplate({ name: 'Old', version: 2, canvas: { width: 720, height: 1280 }, media: [{ path: '/x' }], notes: 'n' });
  assert.deepEqual(old.warnings, ['version-mismatch:2->1']);
  assert.equal(old.version, 1); assert.equal(old.canvas.width, 720); assert.equal(old.canvas.fps, DEFAULTS.canvas.fps);
  assert.equal('media' in old, false); assert.equal('notes' in old, false);
});
test('normalizeTemplate rejects invalid input', () => {
  const bad = [
    [null, /template/], [{ name: '' }, /name/], [{ name: 'x', version: -1 }, /version/],
    [{ name: 'x', canvas: 'bad' }, /canvas/], [{ name: 'x', canvas: { width: 17 } }, /even/],
    [{ name: 'x', canvas: { fps: 29 } }, /fps/], [{ name: 'x', tracks: [] }, /tracks/],
    [{ name: 'x', tracks: [{ id: 'v1' }, { id: 'v1' }] }, /duplicate track id/],
    [{ name: 'x', tracks: [{ id: 'v1', kind: 'bogus' }] }, /kind/], [{ name: 'x', tracks: [{ id: 'v1', locked: 'yes' }] }, /locked/],
    [{ name: 'x', tracks: [{ id: 'v1', status: 'nope' }] }, /status/], [{ name: 'x', textStyle: { fontSizePx: 0 } }, /fontSizePx/],
    [{ name: 'x', textStyle: { maxLines: 4 } }, /maxLines/], [{ name: 'x', export: { bitrateKbps: 0 } }, /bitrateKbps/],
    [{ name: 'x', export: { presetId: '/abs/path' } }, /absolute path/],
  ];
  for (const [input, pattern] of bad) assert.throws(() => normalizeTemplate(input), pattern);
  assert.throws(() => normalizeTemplate(tpl, null), /options/);
});
test('applyTemplate overwrites settings, merges project-only data, and does not mutate input', () => {
  const snapshot = JSON.stringify(project);
  const applied = applyTemplate(project, tpl);
  assert.equal(JSON.stringify(project), snapshot);
  assert.equal(applied.canvas.width, 1080); assert.equal(applied.canvas.extra, 'keep');
  assert.deepEqual(applied.tracks.map((t) => t.id), ['v1', 't1']);
  assert.deepEqual(applied.tracks[0].clips, [{ mediaId: 'm1' }]); assert.equal(applied.tracks[0].locked, true);
  assert.equal(applied.textStyle.fontSizePx, 44); assert.equal(applied.textStyle.extraText, true);
  assert.equal(applied.export.presetId, 'youtube-shorts-vertical'); assert.equal(applied.export.outputPath, '/Users/me/out/final.mov');
  assert.deepEqual(applied.media, project.media); assert.equal(applied.notes, 'private project note');
  assert.deepEqual(applied.template, { name: 'Shorts', version: 1 }); assert.deepEqual(applied.warnings, []);
  const partial = applyTemplate(project, { name: 'Partial' });
  assert.equal(partial.canvas.width, DEFAULTS.canvas.width);
  assert.deepEqual(partial.warnings, ['missing-version']);
  assert.throws(() => applyTemplate(null, tpl), /project/);
  assert.throws(() => applyTemplate(project, null), /template/);
});
test('uniqueName and saveTemplate handle duplicate names without mutation', () => {
  assert.equal(uniqueName('Shorts', []), 'Shorts');
  assert.equal(uniqueName('Shorts', ['shorts']), 'Shorts (2)');
  assert.equal(uniqueName('Shorts', ['Shorts', 'Shorts (2)']), 'Shorts (3)');
  assert.throws(() => uniqueName('', []), /name/);
  assert.throws(() => uniqueName('x', 'bad'), /existing/);
  assert.throws(() => uniqueName('x', ['']), /existing\[0\]/);
  const list = [tpl];
  const saved = saveTemplate(list, tpl);
  assert.equal(list.length, 1); assert.equal(saved.template.name, 'Shorts (2)');
  assert.equal(saved.templates.length, 2); assert.equal(saved.templates[1].name, 'Shorts (2)');
  assert.throws(() => saveTemplate('bad', tpl), /templates/);
  assert.throws(() => saveTemplate([null], tpl), /templates\[0\]/);
});
test('serialize/deserialize round-trip and reject malformed input', () => {
  const json = serializeTemplate(tpl);
  assert.deepEqual(deserializeTemplate(json), tpl);
  const extracted = extractTemplate(project);
  assert.deepEqual(deserializeTemplate(serializeTemplate(extracted)), extracted);
  assert.throws(() => serializeTemplate(null), /template/);
  assert.throws(() => deserializeTemplate(null), /string/);
  assert.throws(() => deserializeTemplate('{bad'), /malformed/);
  assert.throws(() => deserializeTemplate('[]'), /template/);
  assert.throws(() => deserializeTemplate('{"version":1,"name":"x","tracks":[]}'), /tracks/);
});
test('OPERATIONS and runInstruction expose the same JSON operations', () => {
  assert.deepEqual(Object.keys(OPERATIONS), ['extract', 'normalize', 'apply', 'unique-name', 'save', 'serialize', 'deserialize']);
  assert.deepEqual(runOperation('extract', { project }), extractTemplate(project));
  assert.deepEqual(runOperation('normalize', { template: tpl }), tpl);
  assert.deepEqual(runOperation('apply', { project, template: tpl }), applyTemplate(project, tpl));
  assert.equal(runOperation('unique-name', { name: 'A', existing: ['a'] }), 'A (2)');
  assert.equal(runOperation('save', { templates: [tpl], template: tpl }).template.name, 'Shorts (2)');
  const json = runOperation('serialize', { template: tpl });
  assert.deepEqual(runOperation('deserialize', { json }), tpl);
  assert.equal(runInstruction(JSON.stringify({ op: 'unique-name', payload: { name: 'A', existing: ['a'] } })), 'A (2)');
  assert.deepEqual(runInstruction(JSON.stringify({ op: 'normalize', payload: { template: tpl } })), tpl);
  assert.throws(() => runOperation('nope', {}), /unknown operation/); assert.throws(() => runOperation('apply', null), /payload/);
  assert.throws(() => runInstruction(123), /JSON string/); assert.throws(() => runInstruction('{bad'), /instruction JSON/);
  assert.throws(() => runInstruction('[]'), /object/);
});
