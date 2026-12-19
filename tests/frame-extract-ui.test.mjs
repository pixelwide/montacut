import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FORMATS,
  MAX_SCALE,
  ExtractError,
  sanitizeProjectName,
  formatTimecode,
  timelineToSourceFrame,
  createExtractRequest,
  buildFilename,
  planExtraction,
  runExtractRecipe,
  createJob,
  transitionJob,
  summarizeJob,
} from '../src/modules/frame-extract-ui.mjs';

const conversion = { timelineFps: 30, sourceFps: 60 };
const single = (extra = {}) => ({
  clipId: 'clip-1',
  mode: 'single',
  timelineFrame: 30,
  conversion,
  format: 'png',
  scale: 1,
  transparent: false,
  projectName: 'My Project',
  ...extra,
});
const range = (extra = {}) => ({
  clipId: 'clip-1',
  mode: 'range',
  range: { startFrame: 0, endFrame: 10 },
  conversion,
  format: 'png',
  projectName: 'My Project',
  ...extra,
});

test('FORMATS 상수는 png/jpg/webp만 포함한다', () => {
  assert.deepEqual([...FORMATS], ['png', 'jpg', 'webp']);
});

test('단일 요청을 정규화하고 기본값을 채운다', () => {
  const req = createExtractRequest({
    clipId: '  clip-1  ',
    timelineFrame: 15,
    conversion,
    format: 'WEBP',
  });
  assert.equal(req.mode, 'single');
  assert.equal(req.clipId, 'clip-1');
  assert.equal(req.format, 'webp');
  assert.equal(req.scale, 1);
  assert.equal(req.transparent, false);
  assert.equal(req.maxFrames, 120);
  assert.equal(req.projectName, 'project');
  assert.ok(Object.isFrozen(req));
});

test('요청 검증: 클립 ID, 형식, 배율, 투명, 프레임 오류', () => {
  assert.throws(() => createExtractRequest(single({ clipId: '   ' })), (e) => e.code === 'MISSING_CLIP_ID');
  assert.throws(() => createExtractRequest(single({ format: 'gif' })), (e) => e.code === 'INVALID_FORMAT');
  assert.throws(() => createExtractRequest(single({ scale: 0 })), (e) => e.code === 'INVALID_SCALE');
  assert.throws(() => createExtractRequest(single({ scale: -1 })), (e) => e.code === 'INVALID_SCALE');
  assert.throws(() => createExtractRequest(single({ scale: Number.NaN })), (e) => e.code === 'INVALID_SCALE');
  assert.throws(() => createExtractRequest(single({ scale: MAX_SCALE + 0.1 })), (e) => e.code === 'INVALID_SCALE');
  assert.throws(() => createExtractRequest(single({ scale: '2' })), (e) => e.code === 'INVALID_SCALE');
  assert.throws(() => createExtractRequest(single({ format: 'jpg', transparent: true })), (e) => e.code === 'TRANSPARENT_NOT_SUPPORTED');
  assert.throws(() => createExtractRequest(single({ timelineFrame: -1 })), (e) => e.code === 'NEGATIVE_FRAME');
  assert.throws(() => createExtractRequest(single({ timelineFrame: 1.5 })), (e) => e.code === 'INVALID_FRAME');
  assert.throws(() => createExtractRequest(single({ maxFrames: 0 })), (e) => e.code === 'INVALID_MAX_FRAMES');
  assert.throws(() => createExtractRequest(null), (e) => e.code === 'INVALID_REQUEST');
});

test('변환 입력값 오류를 검사한다', () => {
  assert.throws(() => createExtractRequest(single({ conversion: { timelineFps: 0, sourceFps: 30 } })), (e) => e.code === 'INVALID_FPS');
  assert.throws(() => createExtractRequest(single({ conversion: { timelineFps: 30, sourceFps: -1 } })), (e) => e.code === 'INVALID_FPS');
  assert.throws(() => createExtractRequest(single({ conversion: { timelineFps: 30, sourceFps: 60, sourceOffsetFrames: 0.5 } })), (e) => e.code === 'INVALID_OFFSET');
});

test('빈 프로젝트명은 project로 대체하고 금지 문자를 정리한다', () => {
  assert.equal(sanitizeProjectName(''), 'project');
  assert.equal(sanitizeProjectName('   '), 'project');
  assert.equal(sanitizeProjectName('///***'), 'project');
  assert.equal(sanitizeProjectName('My: Project?'), 'My-Project');
  assert.equal(sanitizeProjectName('CON'), 'CON_');
  assert.equal(createExtractRequest(single({ projectName: '' })).projectName, 'project');
});

test('타임코드는 HH-MM-SS-FF 형식이다', () => {
  assert.equal(formatTimecode(0, 30), '00-00-00-00');
  assert.equal(formatTimecode(29, 30), '00-00-00-29');
  assert.equal(formatTimecode(30, 30), '00-00-01-00');
  assert.equal(formatTimecode(30 * 60 * 60 + 30 * 61 + 5, 30), '01-01-01-05');
});

test('소스 프레임 환산은 fps 비율과 오프셋을 반영하고 음수를 0으로 보정한다', () => {
  assert.equal(timelineToSourceFrame(30, conversion), 60);
  assert.equal(timelineToSourceFrame(15, conversion), 30);
  assert.equal(timelineToSourceFrame(10, { timelineFps: 24, sourceFps: 24, sourceOffsetFrames: 5 }), 15);
  assert.equal(timelineToSourceFrame(0, { timelineFps: 30, sourceFps: 30, sourceOffsetFrames: -10 }), 0);
});

test('단일 추출 계획은 프레임·소스 프레임·파일명을 산출한다', () => {
  const req = createExtractRequest(single());
  const plan = planExtraction(req);
  assert.equal(plan.count, 1);
  assert.equal(plan.truncated, false);
  assert.deepEqual(plan.frames, [{
    timelineFrame: 30,
    sourceFrame: 60,
    filename: 'My-Project-00-00-01-00-001.png',
  }]);
});

test('구간 계획은 간격 프레임 열을 정렬·중복 제거해 산출한다', () => {
  const req = createExtractRequest(range({ range: { startFrame: 0, endFrame: 10, intervalFrames: 3 } }));
  const plan = planExtraction(req);
  assert.deepEqual(plan.frames.map((f) => f.timelineFrame), [0, 3, 6, 9]);
  assert.equal(plan.count, 4);
  assert.equal(plan.totalCandidateFrames, 4);
  assert.equal(plan.truncated, false);
  const sorted = plan.frames.map((f) => f.timelineFrame);
  assert.deepEqual(sorted, [...sorted].sort((a, b) => a - b));
  assert.equal(new Set(plan.frames.map((f) => f.filename)).size, 4);
});

test('구간 계획은 최대 장수 상한에서 절단하고 truncated를 표시한다', () => {
  const req = createExtractRequest(range({ range: { startFrame: 0, endFrame: 100 }, maxFrames: 5 }));
  const plan = planExtraction(req);
  assert.equal(plan.count, 5);
  assert.equal(plan.totalCandidateFrames, 101);
  assert.equal(plan.truncated, true);
  assert.deepEqual(plan.frames.map((f) => f.timelineFrame), [0, 1, 2, 3, 4]);
});

test('음수 구간 시작은 0으로 보정하고 빈 구간은 오류를 반환한다', () => {
  const req = createExtractRequest(range({ range: { startFrame: -5, endFrame: 2 } }));
  assert.deepEqual(planExtraction(req).frames.map((f) => f.timelineFrame), [0, 1, 2]);
  assert.throws(() => createExtractRequest(range({ range: { startFrame: 5, endFrame: 2 } })), (e) => e.code === 'EMPTY_RANGE');
  assert.throws(() => createExtractRequest(range({ range: { startFrame: 0, endFrame: -1 } })), (e) => e.code === 'EMPTY_RANGE');
  assert.throws(() => createExtractRequest(range({ intervalFrames: 0 })), (e) => e.code === 'INVALID_INTERVAL');
});

test('시작과 끝이 같은 구간은 한 프레임을 산출한다', () => {
  const req = createExtractRequest(range({ range: { startFrame: 7, endFrame: 7 } }));
  const plan = planExtraction(req);
  assert.equal(plan.count, 1);
  assert.equal(plan.frames[0].timelineFrame, 7);
});

test('파일명은 프로젝트명·타임코드·연번 규칙을 따르고 금지 문자를 정리한다', () => {
  const name = buildFilename({
    projectName: 'A/B:C*D?',
    timelineFrame: 30,
    timelineFps: 30,
    format: 'webp',
    sequence: 7,
  });
  assert.equal(name, 'A-B-C-D-00-00-01-00-007.webp');
  assert.equal(
    buildFilename({ projectName: 'p', timelineFrame: 0, timelineFps: 30, format: 'png', sequence: 1 }),
    'p-00-00-00-00-001.png',
  );
});

test('파일명 충돌 시 기존 목록과 같은 배치 내에서 접미사를 붙인다', () => {
  const existing = ['p-00-00-00-00-001.png'];
  assert.equal(
    buildFilename({ projectName: 'p', timelineFrame: 0, timelineFps: 30, format: 'png', sequence: 1, existing }),
    'p-00-00-00-00-001-2.png',
  );
  const req = createExtractRequest(range({
    projectName: 'p',
    range: { startFrame: 0, endFrame: 0 },
  }));
  const p1 = planExtraction(req, { existingNames: ['P-00-00-00-00-001.PNG'] });
  assert.equal(p1.frames[0].filename, 'p-00-00-00-00-001-2.png');
  const p2 = planExtraction(req);
  assert.equal(p2.frames[0].filename, 'p-00-00-00-00-001.png');
});

test('AI 레시피 JSON으로 같은 요청과 계획을 만든다', () => {
  const recipe = {
    type: 'frame-extract',
    version: 1,
    request: range({ format: 'jpg', scale: 0.5, range: { startFrame: 30, endFrame: 60, intervalFrames: 15 } }),
  };
  const { request, plan } = runExtractRecipe(JSON.parse(JSON.stringify(recipe)));
  assert.equal(request.scale, 0.5);
  assert.equal(request.format, 'jpg');
  assert.deepEqual(plan.frames.map((f) => f.timelineFrame), [30, 45, 60]);
  assert.throws(() => runExtractRecipe({ type: 'other', request: {} }), (e) => e.code === 'INVALID_RECIPE');
});

test('작업 상태는 idle→planned→running→done으로 전이한다', () => {
  const req = createExtractRequest(range({ range: { startFrame: 0, endFrame: 1 } }));
  const plan = planExtraction(req);
  let job = createJob(req);
  assert.equal(job.status, 'idle');

  let res = transitionJob(job, { type: 'plan', plan });
  assert.equal(res.ok, true);
  job = res.job;
  assert.equal(job.status, 'planned');
  assert.equal(job.results.length, 2);

  res = transitionJob(job, { type: 'start' });
  assert.equal(res.job.status, 'running');

  res = transitionJob(res.job, { type: 'item', index: 0, ok: true });
  res = transitionJob(res.job, { type: 'item', index: 1, ok: true });
  res = transitionJob(res.job, { type: 'finish' });
  assert.equal(res.ok, true);
  assert.equal(res.job.status, 'done');
  assert.equal(res.job.error, null);
  const summary = summarizeJob(res.job);
  assert.equal(summary.succeeded, 2);
  assert.equal(summary.failed, 0);
});

test('부분 실패 시 성공분을 보존하고 failed 상태로 마감한다', () => {
  const req = createExtractRequest(range({ range: { startFrame: 0, endFrame: 1 } }));
  const plan = planExtraction(req);
  let job = transitionJob(createJob(req), { type: 'plan', plan }).job;
  job = transitionJob(job, { type: 'start' }).job;
  job = transitionJob(job, { type: 'item', index: 0, ok: true }).job;
  job = transitionJob(job, { type: 'item', index: 1, ok: false, error: 'decode failed' }).job;
  const res = transitionJob(job, { type: 'finish' });
  assert.equal(res.job.status, 'failed');
  assert.equal(res.job.error.code, 'PARTIAL_FAILURE');
  const summary = summarizeJob(res.job);
  assert.equal(summary.succeeded, 1);
  assert.equal(summary.failed, 1);
  assert.deepEqual(summary.succeededFiles, [plan.frames[0].filename]);
  assert.equal(summary.failedItems[0].error.message, 'decode failed');
});

test('모든 항목 실패는 ALL_FAILED로 마감한다', () => {
  const plan = planExtraction(createExtractRequest(single()));
  let job = transitionJob(createJob(), { type: 'plan', plan }).job;
  job = transitionJob(job, { type: 'start' }).job;
  job = transitionJob(job, { type: 'item', index: 0, ok: false }).job;
  const res = transitionJob(job, { type: 'finish' });
  assert.equal(res.job.status, 'failed');
  assert.equal(res.job.error.code, 'ALL_FAILED');
  assert.equal(summarizeJob(res.job).failed, 1);
});

test('실패·취소 전이에서도 성공분을 보존한다', () => {
  const plan = planExtraction(createExtractRequest(range({ range: { startFrame: 0, endFrame: 2 } })));
  let job = transitionJob(createJob(), { type: 'plan', plan }).job;
  job = transitionJob(job, { type: 'start' }).job;
  job = transitionJob(job, { type: 'item', index: 0, ok: true }).job;

  const failed = transitionJob(job, { type: 'fail', error: { code: 'DISK_FULL', message: 'no space' } }).job;
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error.code, 'DISK_FULL');
  assert.equal(summarizeJob(failed).succeeded, 1);

  const cancelled = transitionJob(job, { type: 'cancel' }).job;
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(summarizeJob(cancelled).succeeded, 1);
  assert.equal(summarizeJob(cancelled).pending, 2);
});

test('대기·계획 확정 상태에서도 취소할 수 있다', () => {
  assert.equal(transitionJob(createJob(), { type: 'cancel' }).job.status, 'cancelled');
  const plan = planExtraction(createExtractRequest(single()));
  const planned = transitionJob(createJob(), { type: 'plan', plan }).job;
  assert.equal(transitionJob(planned, { type: 'cancel' }).job.status, 'cancelled');
});

test('잘못된 전이는 오류를 반환하고 원본 작업을 유지한다', () => {
  const plan = planExtraction(createExtractRequest(single()));
  const idle = createJob();
  let res = transitionJob(idle, { type: 'start' });
  assert.equal(res.ok, false);
  assert.equal(res.error.code, 'INVALID_TRANSITION');
  assert.equal(res.job, idle);

  const planned = transitionJob(idle, { type: 'plan', plan }).job;
  res = transitionJob(planned, { type: 'item', index: 0, ok: true });
  assert.equal(res.error.code, 'INVALID_TRANSITION');

  const done = transitionJob(transitionJob(transitionJob(planned, { type: 'start' }).job, { type: 'item', index: 0, ok: true }).job, { type: 'finish' }).job;
  res = transitionJob(done, { type: 'cancel' });
  assert.equal(res.ok, false);
  assert.equal(res.error.code, 'INVALID_TRANSITION');
  assert.equal(done.status, 'done');

  res = transitionJob(planned, { type: 'explode' });
  assert.equal(res.error.code, 'UNKNOWN_ACTION');
});

test('항목 처리 오류: 범위 초과, 중복 처리, 미처리 마감', () => {
  const plan = planExtraction(createExtractRequest(range({ range: { startFrame: 0, endFrame: 1 } })));
  let job = transitionJob(createJob(), { type: 'plan', plan }).job;
  job = transitionJob(job, { type: 'start' }).job;

  assert.equal(transitionJob(job, { type: 'item', index: 5, ok: true }).error.code, 'INVALID_ITEM');
  assert.equal(transitionJob(job, { type: 'item', index: 0, ok: 'yes' }).error.code, 'INVALID_ITEM');

  const once = transitionJob(job, { type: 'item', index: 0, ok: true }).job;
  assert.equal(transitionJob(once, { type: 'item', index: 0, ok: true }).error.code, 'ITEM_ALREADY_SETTLED');
  assert.equal(transitionJob(once, { type: 'finish' }).error.code, 'INCOMPLETE_ITEMS');
});

test('계획 확정은 비어 있지 않은 계획만 허용한다', () => {
  const job = createJob();
  assert.equal(transitionJob(job, { type: 'plan', plan: { frames: [] } }).error.code, 'INVALID_PLAN');
  assert.equal(transitionJob(job, { type: 'plan' }).error.code, 'INVALID_PLAN');
});

test('전이는 원본 작업을 변경하지 않는다', () => {
  const plan = planExtraction(createExtractRequest(single()));
  const idle = createJob();
  const planned = transitionJob(idle, { type: 'plan', plan }).job;
  assert.equal(idle.status, 'idle');
  assert.equal(idle.results.length, 0);
  const running = transitionJob(planned, { type: 'start' }).job;
  const updated = transitionJob(running, { type: 'item', index: 0, ok: true }).job;
  assert.equal(running.results[0].status, 'pending');
  assert.equal(updated.results[0].status, 'success');
});

test('ExtractError는 코드와 메시지를 가진다', () => {
  const e = new ExtractError('X', 'msg');
  assert.equal(e instanceof Error, true);
  assert.equal(e.code, 'X');
  assert.equal(e.message, 'msg');
});
