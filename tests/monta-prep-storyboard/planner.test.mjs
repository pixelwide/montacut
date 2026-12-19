import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_OPTIONS,
  parseTimecode,
  formatTimecode,
  planStoryboard,
  validatePlan,
  summarizeIssues,
} from '../../src/modules/monta-prep-storyboard/scripts/storyboard/planner.mjs';
import * as publicApi from '../../src/modules/monta-prep-storyboard/scripts/storyboard/index.mjs';

const tc = (id, startTimecode, durationSec, sceneTag = 'scene') => ({ id, startTimecode, durationSec, sceneTag });
const codes = (issues, severity) =>
  issues.filter((i) => !severity || i.severity === severity).map((i) => i.code);

test('timecode parse/format roundtrip', () => {
  assert.equal(parseTimecode('00:00:10:15', 30), 315);
  assert.equal(formatTimecode(315, 30), '00:00:10:15');
  assert.equal(parseTimecode('01:02:03:04', 25), ((3600 + 120 + 3) * 25) + 4);
  assert.equal(formatTimecode(parseTimecode('01:02:03:04', 25), 25), '01:02:03:04');
});

test('timecode rejects malformed or out-of-range values', () => {
  assert.equal(parseTimecode('00:00:10', 30), null);
  assert.equal(parseTimecode('00:60:00:00', 30), null);
  assert.equal(parseTimecode('00:00:00:30', 30), null);
  assert.equal(parseTimecode(123, 30), null);
  assert.equal(formatTimecode(-1, 30), null);
});

test('timecode helpers reject invalid fps and non-integer frames', () => {
  assert.equal(parseTimecode('00:00:00:00', 0), null);
  assert.equal(parseTimecode('00:00:00:00', -30), null);
  assert.equal(parseTimecode('00:00:00:00', Number.NaN), null);
  assert.equal(parseTimecode('00:00:00:00', Infinity), null);
  assert.equal(parseTimecode('00:00:00:00', '30'), null);
  assert.equal(formatTimecode(0, 0), null);
  assert.equal(formatTimecode(1.5, 30), null);
  assert.equal(formatTimecode(Number.NaN, 30), null);
  assert.equal(formatTimecode(30, -1), null);
  assert.equal(parseTimecode('00:00:00:00', 30), 0);
  assert.equal(parseTimecode(' 00:00:01:00 ', 30), 30);
});

test('timecode roundtrip supports 3+ digit hours', () => {
  const frames = parseTimecode('100:00:00:00', 30);
  assert.equal(frames, 100 * 3600 * 30);
  assert.equal(formatTimecode(frames, 30), '100:00:00:00');
});

test('timecode and clip start/duration reject overflowing values', () => {
  assert.equal(parseTimecode(`${'9'.repeat(400)}:00:00:00`, 30), null);
  const plan = planStoryboard({
    options: { minClipSec: 0 },
    clips: [
      { id: 'tc-overflow', startTimecode: `${'9'.repeat(400)}:00:00:00`, durationSec: 2, sceneTag: 's' },
      { id: 'start-overflow', startSec: 1e308, durationSec: 2, sceneTag: 's' },
      { id: 'dur-overflow', startTimecode: '00:00:00:00', durationSec: 1e308, sceneTag: 's' },
      { id: 'end-overflow', startSec: 3e306, durationSec: 3e306, sceneTag: 's' },
      { id: 'ok', startTimecode: '00:00:00:00', durationSec: 4, sceneTag: 's' },
    ],
  });
  const errors = plan.issues.filter((i) => i.severity === 'error');
  assert.deepEqual(errors.map((i) => i.clipId), [
    'tc-overflow', 'start-overflow', 'dur-overflow', 'end-overflow',
  ]);
  assert.equal(errors.filter((i) => i.code === 'ERR_INVALID_TIMECODE').length, 2);
  assert.equal(errors.filter((i) => i.code === 'ERR_INVALID_DURATION').length, 2);
  assert.equal(plan.clips.length, 1);
  assert.equal(plan.clips[0].clipId, 'ok');
  assert.equal(plan.thumbnails.length, 3);
  assert.equal(validatePlan(plan).ok, true);
});

test('clean plan: 3 clips in a 3x3 grid fit one page', () => {
  const input = {
    options: { cols: 3, rows: 3, thumbsPerClip: 3, minGapSec: 0.5 },
    clips: [
      tc('a', '00:00:00:00', 10, 'intro'),
      tc('b', '00:00:10:00', 10, 'body'),
      tc('c', '00:00:20:00', 10, 'outro'),
    ],
  };
  const plan = planStoryboard(input);
  assert.equal(plan.issues.length, 0);
  assert.equal(plan.thumbnails.length, 9);
  assert.equal(plan.pages.length, 1);
  assert.equal(plan.pages[0].usedCells, 9);
  assert.equal(plan.pages[0].emptyCells, 0);
  assert.equal(plan.stats.errorCount, 0);
  assert.equal(plan.stats.warningCount, 0);
  // 등간격: 10초 클립의 3개 -> 2.5, 5, 7.5초
  assert.deepEqual(plan.thumbnails.slice(0, 3).map((t) => t.relSec), [2.5, 5, 7.5]);
  assert.equal(plan.thumbnails[0].timecode, '00:00:02:15');
  assert.equal(plan.thumbnails[0].sceneTag, 'intro');
  const v = validatePlan(plan);
  assert.equal(v.ok, true);
  assert.equal(v.errorCount, 0);
  assert.equal(v.warningCount, 0);
});

test('page split and cell coordinates across pages', () => {
  const input = {
    options: { cols: 2, rows: 2, thumbsPerClip: 3, minGapSec: 0.5 },
    clips: [
      tc('a', '00:00:00:00', 10),
      tc('b', '00:00:10:00', 10),
      tc('c', '00:00:20:00', 10),
    ],
  };
  const plan = planStoryboard(input);
  assert.equal(plan.thumbnails.length, 9);
  assert.equal(plan.pages.length, 3);
  assert.deepEqual(plan.pages.map((p) => p.usedCells), [4, 4, 1]);
  assert.equal(plan.pages[2].isPartial, true);
  // 6번째 썸네일(index 5): page 1, cellInPage 1 -> row 0, col 1
  const t5 = plan.thumbnails[5];
  assert.equal(t5.page, 1);
  assert.equal(t5.cellInPage, 1);
  assert.equal(t5.row, 0);
  assert.equal(t5.col, 1);
  // 클립이 페이지 경계를 넘으면 경고
  assert.ok(codes(plan.issues, 'warning').includes('WARN_CLIP_SPLIT_PAGE'));
  assert.equal(plan.stats.errorCount, 0);
  assert.equal(validatePlan(plan).ok, true);
});

test('too-short clip is an error and yields no thumbnails; others continue', () => {
  const plan = planStoryboard({
    options: { minClipSec: 1 },
    clips: [tc('short', '00:00:00:00', 0.5), tc('ok', '00:00:01:00', 4)],
  });
  assert.ok(codes(plan.issues, 'error').includes('ERR_CLIP_TOO_SHORT'));
  assert.equal(plan.clips.find((c) => c.clipId === 'short').status, 'too_short');
  assert.equal(plan.thumbnails.filter((t) => t.clipId === 'short').length, 0);
  assert.equal(plan.thumbnails.filter((t) => t.clipId === 'ok').length, 3);
  assert.equal(validatePlan(plan).ok, true);
});

test('minClipSec boundary: equal duration is accepted, just below is too short', () => {
  const plan = planStoryboard({
    options: { minClipSec: 1, minGapSec: 0.5 },
    clips: [
      tc('exact', '00:00:00:00', 1),
      tc('below', '00:00:02:00', 0.999),
    ],
  });
  const exact = plan.clips.find((c) => c.clipId === 'exact');
  const below = plan.clips.find((c) => c.clipId === 'below');
  assert.equal(exact.status, 'ok');
  assert.equal(below.status, 'too_short');
  assert.equal(plan.thumbnails.filter((t) => t.clipId === 'exact').length, 1);
  assert.equal(plan.thumbnails.filter((t) => t.clipId === 'below').length, 0);
  const shortErr = plan.issues.find((i) => i.code === 'ERR_CLIP_TOO_SHORT');
  assert.equal(shortErr.clipId, 'below');
  assert.equal(validatePlan(plan).ok, true);
});

test('all clips too short yields empty pages and error stats', () => {
  const plan = planStoryboard({
    options: { minClipSec: 1 },
    clips: [tc('a', '00:00:00:00', 0.5)],
  });
  assert.equal(plan.pages.length, 0);
  assert.equal(plan.thumbnails.length, 0);
  assert.equal(plan.stats.errorCount, 1);
  assert.equal(plan.stats.warningCount, 0);
  assert.equal(validatePlan(plan).ok, true);
});

test('thumbnail count is reduced when spacing would violate minGapSec', () => {
  const plan = planStoryboard({
    options: { thumbsPerClip: 5, minGapSec: 0.5, cols: 4, rows: 3 },
    clips: [tc('a', '00:00:00:00', 2)],
  });
  const reduced = plan.issues.find((i) => i.code === 'WARN_THUMBS_REDUCED');
  assert.ok(reduced);
  assert.equal(reduced.severity, 'warning');
  assert.equal(reduced.requested, 5);
  assert.equal(reduced.planned, 3);
  assert.equal(plan.thumbnails.length, 3);
  assert.deepEqual(plan.thumbnails.map((t) => t.relSec), [0.5, 1, 1.5]);
  assert.equal(validatePlan(plan).warningCount, 0);
});

test('duplicate timestamps across clips raise a warning', () => {
  const plan = planStoryboard({
    options: { thumbsPerClip: 1, minGapSec: 0.5, cols: 2, rows: 2 },
    clips: [
      tc('a', '00:00:00:00', 2), // 중앙 1초
      tc('b', '00:00:01:00', 2), // 중앙 = 타임라인 2초 -> a의 중앙(1초)과 다름
      tc('c', '00:00:00:00', 2), // a와 동일 시점
    ],
  });
  const dup = plan.issues.filter((i) => i.code === 'WARN_DUPLICATE_TIMESTAMP');
  assert.equal(dup.length, 1);
  assert.equal(dup[0].severity, 'warning');
  assert.equal(dup[0].otherClipId, 'a');
  assert.equal(dup[0].clipId, 'c');
  assert.equal(validatePlan(plan).ok, true);
  assert.ok(validatePlan(plan).issues.some((i) => i.code === 'WARN_DUPLICATE_TIMESTAMP'));
});

test('duplicate timestamps within one clip are removed with a warning', () => {
  const plan = planStoryboard({
    options: { thumbsPerClip: 2, minGapSec: 0, minClipSec: 0 },
    clips: [tc('tiny', '00:00:00:00', 0.05)], // 2프레임: 반올림 시 같은 프레임
  });
  assert.equal(plan.thumbnails.length, 1);
  assert.ok(plan.issues.some((i) => i.code === 'WARN_DUPLICATE_TIMESTAMP' && i.clipId === 'tiny'));
  assert.equal(validatePlan(plan).ok, true);
});

test('validatePlan detects page boundary omission (tampered page)', () => {
  const plan = planStoryboard({
    options: { cols: 2, rows: 2, thumbsPerClip: 3 },
    clips: [tc('a', '00:00:00:00', 10), tc('b', '00:00:10:00', 10)],
  });
  assert.equal(plan.pages.length, 2);
  // 페이지 1의 첫 셀을 누락시킨다
  plan.pages[1].cells.splice(0, 1);
  plan.pages[1].usedCells = plan.pages[1].cells.length;
  const v = validatePlan(plan);
  assert.equal(v.ok, false);
  assert.ok(v.issues.some((i) => i.code === 'ERR_PAGE_BOUNDARY_GAP' && i.page === 1));
  assert.ok(v.issues.some((i) => i.code === 'ERR_PAGE_COVERAGE'));
});

test('validatePlan detects empty page and mismatched coordinates', () => {
  const plan = planStoryboard({
    options: { cols: 2, rows: 2, thumbsPerClip: 3 },
    clips: [tc('a', '00:00:00:00', 10), tc('b', '00:00:10:00', 10)],
  });
  plan.pages[1].cells = [];
  plan.thumbnails[5].row = 1; // 2x2에서 index 5는 page1, row0이어야 함
  const v = validatePlan(plan);
  assert.equal(v.ok, false);
  assert.ok(v.issues.some((i) => i.code === 'ERR_PAGE_EMPTY'));
  assert.ok(v.issues.some((i) => i.code === 'ERR_CELL_MISMATCH'));
});

test('validatePlan detects out-of-range thumbnail and duplicate frame', () => {
  const plan = planStoryboard({
    options: { cols: 4, rows: 3, thumbsPerClip: 3 },
    clips: [tc('a', '00:00:00:00', 10)],
  });
  plan.thumbnails[0].absFrames = plan.clips[0].startFrames + plan.clips[0].durationFrames;
  plan.thumbnails[2].absFrames = plan.thumbnails[1].absFrames;
  const v = validatePlan(plan);
  assert.equal(v.ok, false);
  assert.ok(v.issues.some((i) => i.code === 'ERR_THUMB_OUT_OF_RANGE'));
  assert.ok(v.issues.some((i) => i.code === 'WARN_DUPLICATE_TIMESTAMP'));
});

test('validatePlan detects absFrames/relFrames mismatch inside the clip range', () => {
  const plan = planStoryboard({
    options: { cols: 4, rows: 3, thumbsPerClip: 3 },
    clips: [tc('a', '00:00:00:00', 10)],
  });
  assert.equal(validatePlan(plan).ok, true);
  plan.thumbnails[0].absFrames += 1; // 클립 범위 안이지만 relFrames와 불일치
  const v = validatePlan(plan);
  assert.equal(v.ok, false);
  assert.ok(v.issues.some((i) => i.code === 'ERR_THUMB_OUT_OF_RANGE'));
});

test('validatePlan detects unknown clip reference', () => {
  const plan = planStoryboard({
    options: { cols: 4, rows: 3, thumbsPerClip: 1 },
    clips: [tc('a', '00:00:00:00', 4)],
  });
  plan.thumbnails[0].clipId = 'ghost';
  const v = validatePlan(plan);
  assert.equal(v.ok, false);
  assert.ok(v.issues.some((i) => i.code === 'ERR_UNKNOWN_CLIP'));
});

test('validatePlan detects a too_short clip that still has thumbnails', () => {
  const plan = planStoryboard({
    options: { cols: 4, rows: 3, thumbsPerClip: 1 },
    clips: [tc('a', '00:00:00:00', 4)],
  });
  plan.clips[0].status = 'too_short';
  const v = validatePlan(plan);
  assert.equal(v.ok, false);
  assert.ok(v.issues.some((i) => i.code === 'ERR_CLIP_TOO_SHORT' && i.clipId === 'a'));
});

test('validatePlan tolerates malformed plan structures without throwing', () => {
  const nullPlan = validatePlan(null);
  assert.equal(nullPlan.ok, true);
  assert.deepEqual(nullPlan.issues, []);

  const missingOptions = validatePlan({ clips: [], thumbnails: [], pages: [] });
  assert.equal(missingOptions.ok, true);

  const malformed = validatePlan({
    options: { cols: 2, rows: 2, fps: 30, minGapSec: 0.5 },
    clips: [null],
    thumbnails: [null],
    pages: [null],
  });
  assert.equal(malformed.ok, false);
  assert.ok(malformed.issues.some((i) => i.code === 'ERR_CELL_MISMATCH'));
  assert.ok(malformed.issues.some((i) => i.code === 'ERR_PAGE_COVERAGE'));
});

test('input errors are reported with distinct reason codes', () => {
  const plan = planStoryboard({
    clips: [
      tc('a', '00:00:00:00', 0),
      tc('b', '00:00:00:30', 4), // fps 30에서 ff 범위 초과
      tc('c', '00:00:04:00', 4),
      tc('c', '00:00:08:00', 4),
      { id: 'd', startTimecode: '00:00:12:00', durationSec: 4 }, // sceneTag 없음
    ],
  });
  const found = codes(plan.issues);
  assert.ok(found.includes('ERR_INVALID_DURATION'));
  assert.ok(found.includes('ERR_INVALID_TIMECODE'));
  assert.ok(found.includes('ERR_DUPLICATE_CLIP_ID'));
  assert.ok(found.includes('WARN_MISSING_SCENE_TAG'));
  const missingTag = plan.issues.find((i) => i.code === 'WARN_MISSING_SCENE_TAG');
  assert.equal(missingTag.severity, 'warning');
  assert.equal(plan.thumbnails.find((t) => t.clipId === 'd').sceneTag, 'untagged');
});

test('invalid duration values (negative, NaN, string, missing) are rejected', () => {
  const plan = planStoryboard({
    clips: [
      { id: 'neg', startTimecode: '00:00:00:00', durationSec: -5, sceneTag: 's' },
      { id: 'nan', startTimecode: '00:00:00:00', durationSec: Number.NaN, sceneTag: 's' },
      { id: 'str', startTimecode: '00:00:00:00', durationSec: '4', sceneTag: 's' },
      { id: 'missing', startTimecode: '00:00:00:00', sceneTag: 's' },
    ],
  });
  const errors = plan.issues.filter((i) => i.severity === 'error');
  assert.equal(errors.length, 4);
  assert.ok(errors.every((i) => i.code === 'ERR_INVALID_DURATION'));
  assert.equal(plan.clips.length, 0);
  assert.equal(plan.thumbnails.length, 0);
});

test('startSec rejects negative, NaN, non-numeric, and overflow values', () => {
  const plan = planStoryboard({
    options: { minClipSec: 0 },
    clips: [
      { id: 'neg', startSec: -1, durationSec: 2, sceneTag: 's' },
      { id: 'nan', startSec: Number.NaN, durationSec: 2, sceneTag: 's' },
      { id: 'str', startSec: '1', durationSec: 2, sceneTag: 's' },
      { id: 'inf', startSec: Infinity, durationSec: 2, sceneTag: 's' },
    ],
  });
  const errors = plan.issues.filter((i) => i.severity === 'error');
  assert.deepEqual(errors.map((i) => i.code), [
    'ERR_INVALID_TIMECODE', 'ERR_INVALID_TIMECODE', 'ERR_INVALID_TIMECODE', 'ERR_INVALID_TIMECODE',
  ]);
  assert.equal(plan.clips.length, 0);
  assert.equal(plan.thumbnails.length, 0);
});

test('blank or non-string sceneTag falls back to untagged with a warning', () => {
  const plan = planStoryboard({
    clips: [
      tc('blank', '00:00:00:00', 4, '   '),
      { id: 'num', startTimecode: '00:00:04:00', durationSec: 4, sceneTag: 123 },
    ],
  });
  const missing = plan.issues.filter((i) => i.code === 'WARN_MISSING_SCENE_TAG');
  assert.equal(missing.length, 2);
  assert.ok(missing.every((i) => i.severity === 'warning'));
  assert.equal(plan.thumbnails.find((t) => t.clipId === 'blank').sceneTag, 'untagged');
  assert.equal(plan.thumbnails.find((t) => t.clipId === 'num').sceneTag, 'untagged');
  assert.equal(plan.stats.errorCount, 0);
  assert.equal(validatePlan(plan).ok, true);
});

test('empty clip list and invalid options are errors', () => {
  const empty = planStoryboard({ clips: [] });
  assert.deepEqual(codes(empty.issues, 'error'), ['ERR_NO_CLIPS']);
  assert.equal(empty.thumbnails.length, 0);

  const badOpts = planStoryboard({ options: { cols: 0, rows: -1 }, clips: [tc('a', '00:00:00:00', 4)] });
  assert.ok(codes(badOpts.issues, 'error').filter((c) => c === 'ERR_INVALID_OPTION').length >= 2);
  assert.equal(badOpts.thumbnails.length, 0);
});

test('invalid option values are all reported', () => {
  const plan = planStoryboard({
    options: {
      fps: 0,
      cols: 2.5,
      rows: -1,
      thumbsPerClip: 0,
      minClipSec: -1,
      minGapSec: -0.5,
      maxPages: -1,
    },
    clips: [tc('a', '00:00:00:00', 4)],
  });
  const errors = plan.issues.filter((i) => i.severity === 'error');
  assert.equal(errors.length, 7);
  assert.ok(errors.every((i) => i.code === 'ERR_INVALID_OPTION'));
  assert.equal(plan.thumbnails.length, 0);
  assert.equal(plan.stats.errorCount, 7);
});

test('option grid capacity overflow is rejected', () => {
  const plan = planStoryboard({
    options: { cols: 1e308, rows: 1e308 },
    clips: [tc('a', '00:00:00:00', 4)],
  });
  assert.ok(codes(plan.issues, 'error').includes('ERR_INVALID_OPTION'));
  assert.equal(plan.thumbnails.length, 0);
});

test('null, undefined, and non-object input are handled as empty clip lists', () => {
  for (const input of [null, undefined, 'clips', 42]) {
    const plan = planStoryboard(input);
    assert.deepEqual(codes(plan.issues, 'error'), ['ERR_NO_CLIPS']);
    assert.equal(plan.thumbnails.length, 0);
    assert.equal(plan.stats.clipCount, 0);
    assert.equal(validatePlan(plan).ok, true);
  }
  const nonArrayClips = planStoryboard({ clips: { id: 'a' } });
  assert.deepEqual(codes(nonArrayClips.issues, 'error'), ['ERR_NO_CLIPS']);
});

test('sparse clip array does not silently skip missing entries', () => {
  const clips = [];
  clips[1] = tc('a', '00:00:00:00', 4, 'scene');
  const plan = planStoryboard({ clips });
  const errors = plan.issues.filter((i) => i.severity === 'error');
  assert.equal(errors.length, 1);
  assert.equal(errors[0].code, 'ERR_INVALID_DURATION');
  assert.equal(errors[0].clipId, 'clip-1');
  assert.equal(plan.clips.length, 1);
  assert.equal(plan.clips[0].clipId, 'a');
  assert.equal(plan.thumbnails.length, 3);
  assert.equal(validatePlan(plan).ok, true);
});

test('maxPages warning and summarizeIssues aggregation', () => {
  const plan = planStoryboard({
    options: { cols: 2, rows: 2, thumbsPerClip: 3, maxPages: 1 },
    clips: [tc('a', '00:00:00:00', 10), tc('b', '00:00:10:00', 10)],
  });
  assert.ok(codes(plan.issues).includes('WARN_PAGE_LIMIT_EXCEEDED'));
  const summary = summarizeIssues(plan.issues);
  assert.equal(summary.errors, 0);
  assert.equal(summary.warnings, summary.byCode.WARN_PAGE_LIMIT_EXCEEDED + (summary.byCode.WARN_CLIP_SPLIT_PAGE || 0));
  assert.equal(summary.byCode.WARN_PAGE_LIMIT_EXCEEDED, 1);
});

test('maxPages boundary: exact page count does not warn, 0 means unlimited', () => {
  const clips = [
    tc('a', '00:00:00:00', 10),
    tc('b', '00:00:10:00', 10),
  ];
  const exact = planStoryboard({
    options: { cols: 2, rows: 2, thumbsPerClip: 3, maxPages: 2 },
    clips,
  });
  assert.equal(exact.pages.length, 2);
  assert.equal(codes(exact.issues).includes('WARN_PAGE_LIMIT_EXCEEDED'), false);

  const unlimited = planStoryboard({
    options: { cols: 2, rows: 2, thumbsPerClip: 3, maxPages: 0 },
    clips,
  });
  assert.equal(unlimited.pages.length, 2);
  assert.equal(codes(unlimited.issues).includes('WARN_PAGE_LIMIT_EXCEEDED'), false);
  assert.equal(validatePlan(exact).ok, true);
});

test('summarizeIssues tolerates null/non-array and ignores malformed entries', () => {
  assert.deepEqual(summarizeIssues(null), { errors: 0, warnings: 0, byCode: {} });
  assert.deepEqual(summarizeIssues(undefined), { errors: 0, warnings: 0, byCode: {} });
  assert.deepEqual(summarizeIssues('not-an-array'), { errors: 0, warnings: 0, byCode: {} });
  const summary = summarizeIssues([
    { severity: 'error', code: 'ERR_A' },
    { severity: 'warning', code: 'WARN_B' },
    { severity: 'warning', code: 'WARN_B' },
    null,
    'bad',
  ]);
  assert.deepEqual(summary, {
    errors: 1,
    warnings: 2,
    byCode: { ERR_A: 1, WARN_B: 2 },
  });
});

test('pure function: deterministic and does not mutate input', () => {
  const input = {
    options: { cols: 2, rows: 2, thumbsPerClip: 2, minGapSec: 0.5 },
    clips: [tc('a', '00:00:00:00', 6, 's1'), tc('b', '00:00:06:00', 3, 's2')],
  };
  const snapshot = JSON.stringify(input);
  const p1 = planStoryboard(input);
  const p2 = planStoryboard(input);
  assert.equal(JSON.stringify(input), snapshot);
  assert.deepEqual(p1, p2);
  assert.deepEqual(DEFAULT_OPTIONS, {
    fps: 30, cols: 4, rows: 3, thumbsPerClip: 3, minClipSec: 1, minGapSec: 0.5, maxPages: 0,
  });
});

test('startSec alternative is accepted and seconds-based timestamps work', () => {
  const plan = planStoryboard({
    options: { cols: 4, rows: 3, thumbsPerClip: 1, minGapSec: 0.5 },
    clips: [{ id: 'x', startSec: 5, durationSec: 4, sceneTag: 'tag' }],
  });
  assert.equal(plan.thumbnails.length, 1);
  assert.equal(plan.thumbnails[0].absFrames, 7 * 30);
  assert.equal(plan.thumbnails[0].timecode, '00:00:07:00');
  assert.equal(plan.issues.length, 0);
});

test('index.mjs re-exports the public planner API', () => {
  assert.equal(typeof publicApi.DEFAULT_OPTIONS, 'object');
  assert.equal(typeof publicApi.parseTimecode, 'function');
  assert.equal(typeof publicApi.formatTimecode, 'function');
  assert.equal(typeof publicApi.planStoryboard, 'function');
  assert.equal(typeof publicApi.validatePlan, 'function');
  assert.equal(typeof publicApi.summarizeIssues, 'function');
  assert.equal(publicApi.planStoryboard, planStoryboard);
});
