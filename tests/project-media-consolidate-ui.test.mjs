import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONSOLIDATE_MODES, MEDIA_STATUS, PLAN_VERSION, allocateUniqueNames, classifyMedia,
  computeEffectiveSegments, createConsolidationPlan, deserializePlan, normalizePath,
  resolveUniqueFolderName, resolveUniqueName, runConsolidateRecipe, serializePlan,
} from '../src/modules/project-media-consolidate-ui.mjs';
const mediaFixture = () => [
  { id: 'v1', path: 'footage\\A.MP4', sizeBytes: 1000, durationMs: 10000 },
  { id: 'v1dup', path: './footage//A.MP4', sizeBytes: 1000, durationMs: 10000 },
  { id: 'v2', path: 'b-roll/a.mp4', sizeBytes: 400, durationMs: 4000 },
  { id: 'v3', path: 'unused/c.mp4', sizeBytes: 300, durationMs: 3000 },
];
test('normalizePath: separators, duplicate/trailing slashes, empty', () => {
  assert.equal(normalizePath('a\\b//c/'), 'a/b/c');
  assert.equal(normalizePath('  '), '');
  assert.equal(normalizePath(null), '');
});
test('classifyMedia: used/unused, duplicate path merge, totals', () => {
  const usages = [
    { mediaId: 'v1', startMs: 0, endMs: 1000 },
    { mediaId: 'v2', startMs: 500, endMs: 1500 },
    { mediaId: 'v1dup', startMs: 2000, endMs: 3000 },
  ];
  const result = classifyMedia({ media: mediaFixture(), usages });
  assert.equal(result.used.length, 2);
  assert.equal(result.unused.length, 1);
  assert.equal(result.duplicatesMerged, 1);
  assert.deepEqual(result.used.map((m) => m.status), [MEDIA_STATUS.USED, MEDIA_STATUS.USED]);
  const v1 = result.used.find((m) => m.id === 'v1');
  assert.deepEqual(v1.mergedIds, ['v1dup']);
  assert.equal(v1.segments.length, 2);
  assert.equal(result.totals.inputMediaCount, 4);
  assert.equal(result.totals.fileCount, 3);
  assert.equal(result.totals.usedFileCount, 2);
  assert.equal(result.totals.unusedFileCount, 1);
  assert.equal(result.totals.totalBytes, 1700);
  assert.equal(result.totals.usedBytes, 1400);
  assert.equal(result.totals.unusedBytes, 300);
});
test('classifyMedia: used flag and segments without usages', () => {
  const { used, unused } = classifyMedia({ media: [
    { id: 'a', path: 'a.mp4', used: true },
    { id: 'b', path: 'b.mp4', segments: [{ startMs: 0, endMs: 100 }] },
    { id: 'c', path: 'c.mp4', segments: [] },
  ] });
  assert.deepEqual(used.map((m) => m.id), ['a', 'b']);
  assert.deepEqual(unused.map((m) => m.id), ['c']);
});
test('classifyMedia: pathless items kept distinct, same hash merged', () => {
  const result = classifyMedia({
    media: [
      { id: 'p1', used: true },
      { id: 'p2', used: true },
      { id: 'h1', hash: 'ABC', used: true },
      { id: 'h2', hash: 'abc', used: true },
    ],
  });
  assert.equal(result.used.length, 3);
  assert.equal(result.duplicatesMerged, 1);
  const p1 = result.used.find((m) => m.id === 'p1');
  assert.equal(p1.path, '');
  assert.equal(p1.name, 'media-p1');
});
test('classifyMedia: empty input', () => {
  const result = classifyMedia({});
  assert.deepEqual(result.used, []);
  assert.deepEqual(result.unused, []);
  assert.equal(result.totals.totalBytes, 0);
  assert.equal(result.totals.fileCount, 0);
});
test('resolveUniqueName: numbering rules and case-insensitive collisions', () => {
  assert.equal(resolveUniqueName('clip.mp4', ['clip.mp4']), 'clip (1).mp4');
  assert.equal(resolveUniqueName('clip.mp4', ['clip.mp4', 'clip (1).mp4']), 'clip (2).mp4');
  assert.equal(resolveUniqueName('clip.mp4', ['CLIP.MP4']), 'clip (1).mp4');
  assert.equal(resolveUniqueName('archive.tar.gz', ['archive.tar.gz']), 'archive.tar (1).gz');
  assert.equal(resolveUniqueName('.env', ['.env']), '.env (1)');
  assert.equal(resolveUniqueName('  ', []), 'untitled');
  assert.deepEqual(allocateUniqueNames(['a.mp4', 'a.mp4', 'a (1).mp4']), [
    'a.mp4', 'a (1).mp4', 'a (1) (1).mp4',
  ]);
});
test('resolveUniqueFolderName: folder numbering without extension split', () => {
  assert.equal(resolveUniqueFolderName('media', []), 'media');
  assert.equal(resolveUniqueFolderName('media', ['media']), 'media (1)');
  assert.equal(resolveUniqueFolderName('my.folder', ['my.folder', 'my.folder (1)']), 'my.folder (2)');
});
test('computeEffectiveSegments: handle padding, clamping and overlap merge', () => {
  const out = computeEffectiveSegments(
    [
      { startMs: 500, endMs: 1000 }, { startMs: 1200, endMs: 1500 },
      { startMs: 900, endMs: 1300 }, { startMs: 2000, endMs: 2000 }, null,
    ],
    { durationMs: 4000, handleMs: 300 },
  );
  assert.deepEqual(out.segments, [{ startMs: 200, endMs: 1800 }]);
  assert.equal(out.totalMs, 1600);
  assert.equal(out.handleMs, 300);
});
test('computeEffectiveSegments: clamps to 0 and duration, merges overlap', () => {
  const out = computeEffectiveSegments(
    [
      { startMs: 100, endMs: 500 }, { startMs: 600, endMs: 900 },
      { startMs: 3800, endMs: 4000 },
    ],
    { durationMs: 4000, handleMs: 200 },
  );
  assert.deepEqual(out.segments, [{ startMs: 0, endMs: 1100 }, { startMs: 3600, endMs: 4000 }]);
  assert.equal(out.totalMs, 1500);
  assert.equal(computeEffectiveSegments([{ startMs: 0, endMs: 100 }], { handleMs: -5 }).totalMs, 100);
  assert.equal(computeEffectiveSegments([{ startMs: 0, endMs: 100 }], { handleMs: 50 }).totalMs, 150);
  assert.equal(computeEffectiveSegments([], { handleMs: 50 }).totalMs, 0);
});
test('createConsolidationPlan: copy mode, collisions, folder numbering, totals', () => {
  const input = mediaFixture();
  const snapshot = JSON.stringify(input);
  const plan = createConsolidationPlan({
    media: input,
    usages: [{ mediaId: 'v1', startMs: 0, endMs: 1000 }, { mediaId: 'v2', startMs: 0, endMs: 1000 }],
    options: { targetFolder: 'used-media', existingFolders: ['used-media'] },
  });
  assert.equal(plan.targetFolder, 'used-media (1)');
  assert.equal(plan.mode, CONSOLIDATE_MODES.COPY);
  assert.equal(plan.files.length, 2);
  assert.deepEqual(plan.files.map((f) => f.targetName), ['a.mp4', 'A (1).MP4']);
  assert.equal(plan.files[0].includedBytes, 400);
  assert.equal(plan.unused.length, 1);
  assert.equal(plan.totals.usedFileCount, 2);
  assert.equal(plan.totals.includedBytes, 1400);
  assert.equal(plan.totals.unusedBytes, 300);
  assert.equal(JSON.stringify(input), snapshot);
});
test('createConsolidationPlan: same filename in different folders gets numbered target', () => {
  const plan = createConsolidationPlan({ media: [
    { id: 'a', path: 'day1/clip.mp4', sizeBytes: 10, used: true },
    { id: 'b', path: 'day2/clip.mp4', sizeBytes: 20, used: true },
  ] });
  assert.equal(plan.totals.usedFileCount, 2);
  assert.deepEqual(plan.files.map((f) => f.targetName), ['clip.mp4', 'clip (1).mp4']);
  assert.deepEqual(plan.files.map((f) => f.sourcePath), ['day1/clip.mp4', 'day2/clip.mp4']);
});
test('createConsolidationPlan: trim mode with handle and byte estimate', () => {
  const plan = createConsolidationPlan({
    media: [
      { id: 'v1', path: 'a.mp4', sizeBytes: 1000, durationMs: 10000 },
      { id: 'v2', path: 'b.mp4', sizeBytes: 400, durationMs: 4000, used: true },
    ],
    usages: [
      { mediaId: 'v1', startMs: 4000, endMs: 6000 },
      { mediaId: 'v1', startMs: 5500, endMs: 6000 },
    ],
    options: { mode: 'trim', handleMs: 500 },
  });
  assert.equal(plan.mode, CONSOLIDATE_MODES.TRIM);
  const v1 = plan.files.find((f) => f.id === 'v1');
  assert.deepEqual(v1.segments, [{ startMs: 3500, endMs: 6500 }]);
  assert.equal(v1.includedMs, 3000);
  assert.equal(v1.includedBytes, 300);
  const v2 = plan.files.find((f) => f.id === 'v2');
  assert.equal(v2.includedMs, 4000);
  assert.equal(v2.includedBytes, 400);
  assert.equal(plan.totals.includedMs, 7000);
  assert.equal(plan.totals.includedBytes, 700);
});
test('createConsolidationPlan: empty project', () => {
  const plan = createConsolidationPlan({ media: [], usages: [] });
  assert.equal(plan.targetFolder, 'consolidated-media');
  assert.deepEqual(plan.files, []);
  assert.deepEqual(plan.unused, []);
  assert.equal(plan.totals.fileCount, 0);
  assert.equal(plan.totals.includedBytes, 0);
});
test('serializePlan/deserializePlan: roundtrip and version check', () => {
  const plan = createConsolidationPlan({ media: [{ id: 'v1', path: 'a.mp4', sizeBytes: 100, durationMs: 1000 }],
    usages: [{ mediaId: 'v1', startMs: 0, endMs: 500 }], options: { mode: 'trim', handleMs: 100 } });
  const json = serializePlan(plan);
  assert.equal(JSON.parse(json).version, PLAN_VERSION);
  assert.deepEqual(deserializePlan(json), plan);
  assert.deepEqual(deserializePlan({ version: PLAN_VERSION, ...plan }), plan);
  assert.throws(() => deserializePlan('{"version":99}'), /UNSUPPORTED_PLAN_VERSION/);
});
test('runConsolidateRecipe: plan/classify/names/trim/serialize/deserialize', () => {
  const plan = runConsolidateRecipe({
    action: 'plan',
    media: [{ id: 'v1', path: 'a.mp4', sizeBytes: 100, durationMs: 1000, used: true }],
  });
  assert.equal(plan.files.length, 1);
  assert.equal(runConsolidateRecipe({ action: 'classify', media: [] }).totals.fileCount, 0);
  assert.deepEqual(
    runConsolidateRecipe({ action: 'names', names: ['x.mp4', 'x.mp4'], folderName: 'out', existingFolders: ['out'] }),
    { names: ['x.mp4', 'x (1).mp4'], folderName: 'out (1)' },
  );
  assert.equal(runConsolidateRecipe({ action: 'trim', segments: [{ startMs: 0, endMs: 100 }], handleMs: 10 }).totalMs, 110);
  const { json } = runConsolidateRecipe({ action: 'serialize', plan });
  assert.deepEqual(runConsolidateRecipe({ action: 'deserialize', json }).plan, plan);
  assert.throws(() => runConsolidateRecipe({ action: 'nope' }), /UNKNOWN_ACTION/);
});
