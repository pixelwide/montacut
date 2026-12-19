import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MEDIA_IMPORT_VERSION,
  MEDIA_IMPORT_FILE_STATUS,
  MEDIA_IMPORT_FILE_STATUSES,
  MEDIA_IMPORT_FAILURE_CATEGORY,
  MEDIA_IMPORT_FAILURE_GUIDANCE,
  MEDIA_IMPORT_FILE_STATUS_META,
  MEDIA_IMPORT_PHASES,
  MEDIA_IMPORT_MAC_ONLY,
  MEDIA_IMPORT_PLATFORM,
  MEDIA_IMPORT_PLATFORMS,
  MEDIA_IMPORT_DEFAULT_PLATFORM,
  MEDIA_IMPORT_COMMANDS,
  MediaImportInputError,
  MediaImportStateError,
  resolveImportPlatform,
  isSupportedMediaPath,
  validateImportFiles,
  normalizeImportFiles,
  createImportState,
  classifyImportFailure,
  getFailureGuidance,
  startFileImport,
  updateFileImportProgress,
  markImportSafePoint,
  advanceFileImport,
  failFileImport,
  retryFileImport,
  requestImportCancel,
  buildResumePlan,
  resumeImport,
  computeImportProgress,
  buildImportView,
  applyImportCommand,
  runImportRecipe,
} from '../src/modules/media-import-progress-cancel.mjs';

const FILES = [
  { id: 'a', path: '/media/clip-a.mov', sizeBytes: 1000 },
  { id: 'b', path: '/media/clip-b.mp4', sizeBytes: 3000 },
];

function assertInputCode(fn, code) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof MediaImportInputError);
    assert.equal(error.code, code);
    return true;
  });
}

function assertStateCode(fn, code) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof MediaImportStateError);
    assert.equal(error.code, code);
    return true;
  });
}

test('상수와 상태 메타는 아이콘 중심 짧은 문구를 제공한다', () => {
  assert.equal(MEDIA_IMPORT_VERSION, 1);
  assert.deepEqual(MEDIA_IMPORT_FILE_STATUSES, [
    'pending',
    'copying',
    'analyzing',
    'done',
    'failed',
    'canceled',
  ]);
  for (const status of MEDIA_IMPORT_FILE_STATUSES) {
    const meta = MEDIA_IMPORT_FILE_STATUS_META[status];
    assert.equal(typeof meta.icon, 'string');
    assert.ok(meta.icon.length > 0);
    assert.equal(typeof meta.shortLabel, 'string');
    assert.ok(meta.shortLabel.length > 0);
  }
  for (const category of Object.values(MEDIA_IMPORT_FAILURE_CATEGORY)) {
    const guidance = MEDIA_IMPORT_FAILURE_GUIDANCE[category];
    assert.equal(guidance.category, category);
    assert.equal(typeof guidance.retryable, 'boolean');
    assert.ok(guidance.messageKey.startsWith('import.failure.'));
    assert.ok(guidance.shortLabel.length > 0);
  }
  assert.equal(MEDIA_IMPORT_COMMANDS.includes('safePoint'), true);
  assert.equal(MEDIA_IMPORT_PHASES.CANCELING, 'canceling');
});

test('플랫폼 경계: macOS 어댑터만 노출하고 맥 전용 규칙을 목록화한다', () => {
  assert.equal(MEDIA_IMPORT_DEFAULT_PLATFORM, MEDIA_IMPORT_PLATFORM);
  assert.equal(MEDIA_IMPORT_PLATFORMS.darwin, MEDIA_IMPORT_PLATFORM);
  assert.equal(resolveImportPlatform('darwin'), MEDIA_IMPORT_PLATFORM);
  assert.equal(MEDIA_IMPORT_PLATFORM.macOnly, true);
  assert.ok(MEDIA_IMPORT_MAC_ONLY.length > 0);
  assert.equal(isSupportedMediaPath('/media/a.MOV'), true);
  assert.equal(isSupportedMediaPath('/media/a.txt'), false);
  assert.equal(isSupportedMediaPath(''), false);
  assertStateCode(() => resolveImportPlatform('win32'), 'UNSUPPORTED_PLATFORM');
  assertStateCode(() => resolveImportPlatform({}), 'INVALID_PLATFORM_ADAPTER');
});

test('createImportState는 정상 파일 목록을 대기 상태로 만든다(불변 동결)', () => {
  const state = createImportState(FILES);
  assert.equal(state.version, MEDIA_IMPORT_VERSION);
  assert.equal(state.platform, 'darwin');
  assert.equal(state.cancelRequested, false);
  assert.equal(state.files.length, 2);
  assert.deepEqual(
    state.files.map((f) => [f.id, f.name, f.status, f.bytesCopied, f.attempts, f.failure]),
    [
      ['a', 'clip-a.mov', 'pending', 0, 0, null],
      ['b', 'clip-b.mp4', 'pending', 0, 0, null],
    ],
  );
  assert.ok(Object.isFrozen(state));
  assert.ok(Object.isFrozen(state.files));
  assert.ok(Object.isFrozen(state.files[0]));
  assert.equal(state.files[0].supported, true);
});

test('경로 문자열 입력도 허용하고 기본 id와 이름을 만든다', () => {
  const state = createImportState(['/media/one.mov', '/media/two.png']);
  assert.deepEqual(
    state.files.map((f) => [f.id, f.name, f.sizeBytes]),
    [
      ['file-1', 'one.mov', null],
      ['file-2', 'two.png', null],
    ],
  );
});

test('잘못된 입력 방어: 빈 목록·비배열·경로 누락·음수/비정수 바이트', () => {
  assertInputCode(() => createImportState([]), 'EMPTY_FILE_LIST');
  assertInputCode(() => createImportState(null), 'INVALID_FILE_LIST');
  assertInputCode(() => createImportState('not-array'), 'INVALID_FILE_LIST');
  assertInputCode(() => createImportState([42]), 'INVALID_FILE_ENTRY');
  assertInputCode(() => createImportState([{ id: 'a', path: '   ' }]), 'MISSING_PATH');
  assertInputCode(() => createImportState([{ id: '', path: '/a.mov' }]), 'INVALID_FILE_ID');
  assertInputCode(
    () => createImportState([{ id: 'a', path: '/a.mov', sizeBytes: -1 }]),
    'NEGATIVE_BYTES',
  );
  assertInputCode(
    () => createImportState([{ id: 'a', path: '/a.mov', sizeBytes: 1.5 }]),
    'INVALID_BYTES',
  );
  assertInputCode(
    () => createImportState([{ id: 'a', path: '/a.mov', sizeBytes: Number.NaN }]),
    'INVALID_BYTES',
  );
  assertInputCode(
    () => createImportState([{ id: 'a', path: '/a.mov', sizeBytes: Infinity }]),
    'INVALID_BYTES',
  );
});

test('잘못된 입력 방어: 중복 id와 맥 대소문자 무시 중복 경로', () => {
  assertInputCode(
    () =>
      createImportState([
        { id: 'same', path: '/media/a.mov' },
        { id: 'same', path: '/media/b.mov' },
      ]),
    'DUPLICATE_FILE_ID',
  );
  assertInputCode(
    () =>
      createImportState([
        { id: 'a', path: '/media/Clip.MOV' },
        { id: 'b', path: '/media/clip.mov' },
      ]),
    'DUPLICATE_FILE_PATH',
  );
  assertInputCode(
    () =>
      createImportState([
        { id: 'a', path: '/media/folder/' },
        { id: 'b', path: '/media/folder' },
      ]),
    'DUPLICATE_FILE_PATH',
  );
});

test('validateImportFiles는 예외 없이 오류 목록을 모아 돌려준다', () => {
  const result = validateImportFiles([
    { id: 'a', path: '/media/a.mov', sizeBytes: -5 },
    { id: 'b', path: '/media/b.mp4' },
  ]);
  assert.equal(result.ok, false);
  assert.equal(result.files.length, 0);
  assert.equal(result.errors[0].code, 'NEGATIVE_BYTES');
  assert.equal(result.errors[0].index, 0);
  assert.equal(Object.isFrozen(result.errors), true);

  const ok = validateImportFiles(FILES);
  assert.equal(ok.ok, true);
  assert.equal(ok.errors.length, 0);
  assert.equal(ok.files.length, 2);
  assert.equal(normalizeImportFiles(FILES).length, 2);
});

test('파일 상태 전이: 대기 → 복사 → 분석 → 완료와 시도 횟수', () => {
  let state = createImportState(FILES);

  state = startFileImport(state, 'a');
  assert.equal(state.files[0].status, 'copying');
  assert.equal(state.files[0].attempts, 1);
  assert.equal(state.files[0].bytesCopied, 0);

  state = updateFileImportProgress(state, 'a', 400);
  assert.equal(state.files[0].bytesCopied, 400);

  state = advanceFileImport(state, 'a');
  assert.equal(state.files[0].status, 'analyzing');
  assert.equal(state.files[0].bytesCopied, 1000);

  state = advanceFileImport(state, 'a');
  assert.equal(state.files[0].status, 'done');
  assert.equal(state.files[0].bytesCopied, 1000);
  assert.equal(state.files[1].status, 'pending');
});

test('잘못된 전이와 범위 초과 바이트를 거부한다', () => {
  let state = createImportState(FILES);
  assertStateCode(() => advanceFileImport(state, 'a'), 'INVALID_TRANSITION');
  assertStateCode(() => updateFileImportProgress(state, 'a', 10), 'INVALID_TRANSITION');
  assertStateCode(() => startFileImport(state, 'missing'), 'UNKNOWN_FILE');

  state = startFileImport(state, 'a');
  assertStateCode(() => startFileImport(state, 'a'), 'INVALID_TRANSITION');
  assertStateCode(() => updateFileImportProgress(state, 'a', -1), 'INVALID_BYTES');
  assertStateCode(() => updateFileImportProgress(state, 'a', 1.2), 'INVALID_BYTES');
  assertStateCode(() => updateFileImportProgress(state, 'a', 1001), 'BYTES_OUT_OF_RANGE');
  assertStateCode(() => markImportSafePoint(state, 'b'), 'INVALID_TRANSITION');
  let doneState = advanceFileImport(state, 'a');
  doneState = advanceFileImport(doneState, 'a');
  assertStateCode(() => failFileImport(doneState, 'a', null), 'INVALID_TRANSITION');
});

test('전체 진행률: 크기를 모두 알면 완료 바이트 기준', () => {
  let state = createImportState(FILES);
  state = startFileImport(state, 'a');
  state = updateFileImportProgress(state, 'a', 500);
  let progress = computeImportProgress(state);
  assert.equal(progress.basis, 'bytes');
  assert.equal(progress.determinate, true);
  assert.equal(progress.percent, 12.5);
  assert.equal(progress.completedBytes, 500);
  assert.equal(progress.totalBytes, 4000);

  state = advanceFileImport(state, 'a'); // analyzing: 복사 완료 바이트 인정
  progress = computeImportProgress(state);
  assert.equal(progress.basis, 'bytes');
  assert.equal(progress.percent, 25);
  assert.equal(progress.completedBytes, 1000);

  state = advanceFileImport(state, 'a'); // done
  state = startFileImport(state, 'b');
  state = updateFileImportProgress(state, 'b', 1500);
  progress = computeImportProgress(state);
  assert.equal(progress.basis, 'bytes');
  assert.equal(progress.percent, 62.5);
  assert.equal(progress.completedFiles, 1);
  assert.equal(progress.activeFiles, 1);
});

test('전체 진행률: 크기 근거가 일부 없으면 파일 수 기준으로 전환', () => {
  let state = createImportState([
    { id: 'a', path: '/media/a.mov', sizeBytes: 1000 },
    { id: 'b', path: '/media/b.mov' },
  ]);
  state = startFileImport(state, 'a');
  state = advanceFileImport(state, 'a');
  state = advanceFileImport(state, 'a');
  const progress = computeImportProgress(state);
  assert.equal(progress.basis, 'count');
  assert.equal(progress.determinate, true);
  assert.equal(progress.indeterminate, false);
  assert.equal(progress.percent, 50);
  assert.equal(progress.completedFiles, 1);
  assert.equal(progress.totalFiles, 2);
  assert.equal(progress.totalBytes, null);
});

test('전체 진행률: 0바이트 파일만 있으면 파일 수 기준', () => {
  let state = createImportState([
    { id: 'a', path: '/media/a.mov', sizeBytes: 0 },
    { id: 'b', path: '/media/b.mov', sizeBytes: 0 },
  ]);
  let progress = computeImportProgress(state);
  assert.equal(progress.basis, 'count');
  assert.equal(progress.percent, 0);

  state = startFileImport(state, 'a');
  state = advanceFileImport(state, 'a');
  state = advanceFileImport(state, 'a');
  progress = computeImportProgress(state);
  assert.equal(progress.basis, 'count');
  assert.equal(progress.percent, 50);
});

test('전체 진행률: 파일이 없으면 불확정 상태로 구분', () => {
  const progress = computeImportProgress({ version: 1, platform: 'darwin', files: [], cancelRequested: false });
  assert.equal(progress.basis, 'indeterminate');
  assert.equal(progress.determinate, false);
  assert.equal(progress.indeterminate, true);
  assert.equal(progress.percent, null);
  assert.equal(progress.totalFiles, 0);
});

test('취소: 대기 파일은 즉시 취소, 진행 중 파일은 안전 지점에서 중단, 완료 파일 유지', () => {
  let state = createImportState([
    { id: 'done', path: '/media/done.mov', sizeBytes: 100 },
    { id: 'copy', path: '/media/copy.mov', sizeBytes: 200 },
    { id: 'wait', path: '/media/wait.mov', sizeBytes: 300 },
  ]);
  state = startFileImport(state, 'done');
  state = advanceFileImport(state, 'done');
  state = advanceFileImport(state, 'done');
  state = startFileImport(state, 'copy');
  state = updateFileImportProgress(state, 'copy', 80);

  state = requestImportCancel(state);
  assert.equal(state.cancelRequested, true);
  assert.equal(state.files[0].status, 'done');
  assert.equal(state.files[0].bytesCopied, 100);
  assert.equal(state.files[1].status, 'copying');
  assert.equal(state.files[1].bytesCopied, 80);
  assert.equal(state.files[2].status, 'canceled');

  // 안전 지점 전에는 재개 불가
  assertStateCode(() => resumeImport(state), 'IMPORT_ACTIVE');

  state = markImportSafePoint(state, 'copy', { copiedBytes: 90 });
  assert.equal(state.files[1].status, 'canceled');
  assert.equal(state.files[1].bytesCopied, 90);

  const plan = buildResumePlan(state);
  assert.deepEqual(plan.skipCompletedIds, ['done']);
  assert.deepEqual(plan.resumeIds, ['copy', 'wait']);
  assert.equal(plan.remainingCount, 2);

  state = resumeImport(state);
  assert.equal(state.cancelRequested, false);
  assert.equal(state.files[0].status, 'done');
  assert.equal(state.files[0].bytesCopied, 100);
  assert.equal(state.files[1].status, 'pending');
  assert.equal(state.files[1].bytesCopied, 0);
  assert.equal(state.files[2].status, 'pending');

  // 재개 후에도 완료 파일은 start 대상이 아니므로 건너뛴다
  assertStateCode(() => startFileImport(state, 'done'), 'INVALID_TRANSITION');
  state = startFileImport(state, 'copy');
  assert.equal(state.files[1].status, 'copying');
});

test('취소: 분석 중 파일은 다음 안전 지점(advance)에서 취소된다', () => {
  let state = createImportState([{ id: 'a', path: '/media/a.mov', sizeBytes: 500 }]);
  state = startFileImport(state, 'a');
  state = advanceFileImport(state, 'a');
  assert.equal(state.files[0].status, 'analyzing');
  state = requestImportCancel(state);
  assert.equal(state.files[0].status, 'analyzing');
  state = advanceFileImport(state, 'a');
  assert.equal(state.files[0].status, 'canceled');
  assert.equal(state.files[0].bytesCopied, 500);
});

test('취소할 대상이 없으면 상태를 바꾸지 않는다', () => {
  let state = createImportState([{ id: 'a', path: '/media/a.mov', sizeBytes: 10 }]);
  state = startFileImport(state, 'a');
  state = advanceFileImport(state, 'a');
  state = advanceFileImport(state, 'a');
  const same = requestImportCancel(state);
  assert.equal(same, state);
  assert.equal(same.cancelRequested, false);
});

test('실패 분류: 읽기 불가·지원 안 함·디스크 부족을 구분하고 재시도 가능 여부 결정', () => {
  const unreadable = classifyImportFailure({ code: 'EACCES', message: 'permission denied' });
  assert.equal(unreadable.category, 'unreadable');
  assert.equal(unreadable.retryable, true);
  assert.equal(unreadable.icon, 'eye-off');
  assert.equal(unreadable.messageKey, 'import.failure.unreadable');

  const unsupported = classifyImportFailure({ code: 'UNSUPPORTED_FORMAT' });
  assert.equal(unsupported.category, 'unsupported');
  assert.equal(unsupported.retryable, false);
  assert.equal(unsupported.icon, 'file-x');
  assert.equal(unsupported.messageKey, 'import.failure.unsupported');

  const diskFull = classifyImportFailure(new Error('ENOSPC: no space left on device'));
  assert.equal(diskFull.category, 'disk_full');
  assert.equal(diskFull.retryable, true);
  assert.equal(diskFull.icon, 'hard-drive');
  assert.equal(diskFull.messageKey, 'import.failure.diskFull');

  const unknown = classifyImportFailure({ code: 'SOMETHING_NEW', message: 'mystery' });
  assert.equal(unknown.category, 'unknown');
  assert.equal(unknown.retryable, true);
  assert.equal(unknown.messageKey, 'import.failure.unknown');
  assert.equal(getFailureGuidance('missing-category').category, 'unknown');
});

test('실패 분류: 확장자 근거로 지원 안 함을 판정하고 한국어 메시지도 인식', () => {
  const byExtension = classifyImportFailure(new Error('generic'), { path: '/media/notes.txt' });
  assert.equal(byExtension.category, 'unsupported');
  assert.equal(byExtension.retryable, false);

  const koreanDisk = classifyImportFailure('디스크 공간이 부족합니다');
  assert.equal(koreanDisk.category, 'disk_full');

  const koreanUnreadable = classifyImportFailure('파일을 읽을 수 없습니다');
  assert.equal(koreanUnreadable.category, 'unreadable');

  const noError = classifyImportFailure(null);
  assert.equal(noError.category, 'unknown');
});

test('실패→재시도: 재시도 가능한 실패만 복사 상태로 되돌리고 시도 횟수 증가', () => {
  let state = createImportState(FILES);
  state = startFileImport(state, 'a');
  state = updateFileImportProgress(state, 'a', 300);
  state = failFileImport(state, 'a', { code: 'ENOSPC' });
  assert.equal(state.files[0].status, 'failed');
  assert.equal(state.files[0].failure.category, 'disk_full');
  assert.equal(state.files[0].failure.retryable, true);
  assert.equal(state.files[0].bytesCopied, 300);

  state = retryFileImport(state, 'a');
  assert.equal(state.files[0].status, 'copying');
  assert.equal(state.files[0].bytesCopied, 0);
  assert.equal(state.files[0].attempts, 2);
  assert.equal(state.files[0].failure, null);
});

test('실패→재시도: 지원 안 함은 재시도 불가로 거부하고 파일 확장자로 자동 분류', () => {
  let state = createImportState([{ id: 'txt', path: '/media/notes.txt', sizeBytes: 10 }]);
  state = startFileImport(state, 'txt');
  state = failFileImport(state, 'txt', new Error('generic failure'));
  assert.equal(state.files[0].failure.category, 'unsupported');
  assert.equal(state.files[0].failure.retryable, false);
  assertStateCode(() => retryFileImport(state, 'txt'), 'RETRY_NOT_ALLOWED');

  const plan = buildResumePlan(state);
  assert.deepEqual(plan.blockedFailedIds, ['txt']);
  assert.deepEqual(plan.retryableFailedIds, []);
});

test('취소 요청 중에는 시작/재시도 불가', () => {
  let state = createImportState(FILES);
  state = startFileImport(state, 'a');
  state = requestImportCancel(state);
  assertStateCode(() => startFileImport(state, 'b'), 'CANCEL_REQUESTED');
  assertStateCode(() => retryFileImport(state, 'b'), 'CANCEL_REQUESTED');
});

test('buildImportView: 아이콘 중심 파일/전체 상태와 동작 가능 여부', () => {
  let state = createImportState([
    { id: 'a', path: '/media/a.mov', sizeBytes: 100 },
    { id: 'b', path: '/media/b.mp4', sizeBytes: 100 },
  ]);
  state = startFileImport(state, 'a');
  state = advanceFileImport(state, 'a');
  state = advanceFileImport(state, 'a');
  state = startFileImport(state, 'b');
  state = failFileImport(state, 'b', { code: 'EACCES' });

  let view = buildImportView(state);
  assert.equal(view.phase, 'needs-attention');
  assert.equal(view.progress.basis, 'bytes');
  assert.equal(view.progress.percent, 50);
  assert.equal(view.files[0].icon, 'check');
  assert.equal(view.files[0].shortLabel, '완료');
  assert.equal(view.files[1].icon, 'eye-off');
  assert.equal(view.files[1].shortLabel, '읽기 불가');
  assert.equal(view.files[1].canRetry, true);
  assert.equal(view.actions.canRetry, true);
  assert.deepEqual(view.actions.retryableFailedIds, ['b']);
  assert.equal(view.actions.canCancel, false);
  assert.equal(view.actions.canResume, false);
  assert.equal(view.summary.done, 1);
  assert.equal(view.summary.failed, 1);

  state = retryFileImport(state, 'b');
  state = requestImportCancel(state);
  view = buildImportView(state);
  assert.equal(view.phase, 'canceling');
  assert.equal(view.actions.canCancel, false);
  assert.equal(view.actions.canResume, false);

  state = markImportSafePoint(state, 'b');
  view = buildImportView(state);
  assert.equal(view.phase, 'canceled');
  assert.equal(view.actions.canResume, true);
  assert.equal(view.progress.basis, 'bytes');
  assert.equal(view.progress.percent, 50);
});

test('AI/API 레시피: applyImportCommand와 runImportRecipe가 같은 판정을 재현', () => {
  const state = createImportState(FILES);
  const recipe = [
    { op: 'start', fileId: 'a' },
    { op: 'progress', fileId: 'a', copiedBytes: 250 },
    { op: 'safePoint', fileId: 'a', copiedBytes: 300 },
    { op: 'advance', fileId: 'a' },
    { op: 'advance', fileId: 'a' },
    { op: 'start', fileId: 'b' },
    { op: 'fail', fileId: 'b', error: { code: 'ENOSPC' } },
    { op: 'retry', fileId: 'b' },
    { op: 'progress', fileId: 'b', copiedBytes: 1500 },
    { op: 'advance', fileId: 'b' },
    { op: 'advance', fileId: 'b' },
  ];
  const result = runImportRecipe(FILES, recipe);
  const manual = recipe.reduce((s, cmd) => applyImportCommand(s, cmd), state);
  assert.deepEqual(result, manual);
  assert.equal(result.files[0].status, 'done');
  assert.equal(result.files[1].status, 'done');
  assert.equal(result.files[1].attempts, 2);

  const view = buildImportView(result);
  assert.equal(view.phase, 'completed');
  assert.equal(view.progress.percent, 100);

  assertStateCode(
    () => applyImportCommand(result, { op: 'bogus' }),
    'UNKNOWN_COMMAND',
  );
  assertStateCode(() => applyImportCommand(result, null), 'INVALID_COMMAND');
  assertStateCode(() => runImportRecipe(FILES, 'nope'), 'INVALID_RECIPE');
});

test('상태 함수는 입력 상태를 변형하지 않는다', () => {
  const original = createImportState(FILES);
  const snapshot = JSON.stringify(original);
  let next = startFileImport(original, 'a');
  next = updateFileImportProgress(next, 'a', 100);
  next = advanceFileImport(next, 'a');
  next = requestImportCancel(next);
  next = markImportSafePoint(next, 'a');
  next = resumeImport(next);
  assert.equal(JSON.stringify(original), snapshot);
  assert.notEqual(next, original);
  assert.equal(original.files[0].status, 'pending');
  assert.equal(original.cancelRequested, false);
});
