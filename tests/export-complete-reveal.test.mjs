import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessExportCompletion, applyExportCompleteEvent, createExportCompleteState, planRevealActions,
  summarizeExportCompletion, serializeExportCompleteState, deserializeExportCompleteState,
  runExportCompleteOperation, describeExportCompleteOperations, listRevealPlatforms,
  formatExportBytes, formatExportDuration, validateExportCompleteState,
  EXPORT_COMPLETE_STATUSES, EXPORT_COMPLETE_STATUS_LABELS, FAILURE_KINDS, EXPORT_COMPLETE_OPERATIONS,
  REVEAL_PLATFORMS, REVEAL_PLATFORM_ORDER, REVEAL_ACTION_IDS, EXPORT_COMPLETE_SCHEMA_VERSION,
} from '../src/modules/export-complete-reveal.mjs';

const outPath = '/out/final.mp4';
const successEvent = {
  exportId: 'sunday-export-1',
  outcome: 'success',
  outputPath: outPath,
  file: { exists: true, sizeBytes: 1572864, durationSec: 65.4 },
};
const failureEvent = (kind, extra = {}) => ({
  exportId: `sunday-export-${kind}`,
  outcome: 'failure',
  outputPath: outPath,
  failureKind: kind,
  ...extra,
});
const byId = (actions) => Object.fromEntries(actions.map((a) => [a.id, a]));

test('success -> completed with path/size/duration summary and open actions', () => {
  const s = assessExportCompletion(successEvent);
  assert.equal(s.status, 'completed');
  assert.equal(s.statusLabel, EXPORT_COMPLETE_STATUS_LABELS.completed);
  assert.equal(s.file.path, outPath);
  assert.equal(s.file.sizeBytes, 1572864);
  assert.equal(s.file.durationSec, 65.4);
  assert.deepEqual(s.summary, {
    path: outPath,
    name: 'final.mp4',
    sizeText: '1.5MB',
    durationText: '1:05',
    line: 'final.mp4 · 1.5MB · 1:05',
  });
  assert.equal(s.canOpenFile, true);
  assert.equal(s.canRevealFolder, true);
  assert.equal(s.canReexport, true);
  assert.equal(s.primaryActionId, 'openFile');
  assert.equal(s.retryable, false);
  assert.equal(s.notice.code, 'EXPORT_COMPLETE');
  assert.equal(s.notice.tone, 'success');
  assert.equal(s.notice.show, true);
  const a = byId(s.actions);
  assert.equal(a.openFile.icon, 'play');
  assert.equal(a.openFile.label, '열기');
  assert.equal(a.openFile.command, 'open');
  assert.deepEqual(a.openFile.args, [outPath]);
  assert.equal(a.revealFolder.icon, 'folder');
  assert.equal(a.revealFolder.command, 'open');
  assert.deepEqual(a.revealFolder.args, ['-R', outPath]);
  assert.equal(a.reexport.icon, 'refresh');
  assert.equal(a.reexport.available, true);
  assert.equal(a.reexport.primary, false);
});

test('missing deleted file -> notice and reexport primary, open actions unavailable', () => {
  const s = assessExportCompletion({
    ...successEvent,
    file: { exists: false },
  });
  assert.equal(s.status, 'missing');
  assert.equal(s.file.missingReason, 'deleted');
  assert.equal(s.summary, null);
  assert.equal(s.canOpenFile, false);
  assert.equal(s.canRevealFolder, false);
  assert.equal(s.canReexport, true);
  assert.equal(s.primaryActionId, 'reexport');
  assert.equal(s.notice.code, 'EXPORT_FILE_DELETED');
  assert.equal(s.notice.title, '파일 삭제됨');
  assert.equal(s.notice.message, '다시 내보내기');
  const a = byId(s.actions);
  assert.equal(a.openFile.available, false);
  assert.equal(a.openFile.reason, '파일 없음');
  assert.equal(a.revealFolder.available, false);
  assert.equal(a.reexport.primary, true);
  assert.equal(a.reexport.available, true);
});

test('missing moved file -> distinct moved notice with destination', () => {
  const s = assessExportCompletion({
    ...successEvent,
    file: { exists: false, movedTo: '/archive/final.mp4' },
  });
  assert.equal(s.status, 'missing');
  assert.equal(s.file.missingReason, 'moved');
  assert.equal(s.file.movedTo, '/archive/final.mp4');
  assert.equal(s.notice.code, 'EXPORT_FILE_MOVED');
  assert.equal(s.notice.title, '파일 이동됨');
  assert.equal(s.primaryActionId, 'reexport');
});

test('failure kinds map to distinct retry/partial states', () => {
  const enc = assessExportCompletion(failureEvent('encode_failed', {
    partialFile: { exists: true, sizeBytes: 512 },
  }));
  assert.equal(enc.status, 'failed_encode');
  assert.deepEqual(enc.failure, { kind: 'encode_failed', retryable: true, requires: 'retry' });
  assert.equal(enc.retryable, true);
  assert.deepEqual(enc.partial, {
    exists: true,
    path: outPath,
    sizeBytes: 512,
    handling: 'delete_before_retry',
    notice: '부분 파일을 정리한 뒤 다시 내보내세요',
  });
  assert.equal(enc.notice.code, 'EXPORT_FAILED_ENCODE');
  assert.equal(enc.canOpenFile, false);
  assert.equal(enc.canReexport, true);
  assert.equal(enc.primaryActionId, 'reexport');

  const disk = assessExportCompletion(failureEvent('disk_full', {
    partialFile: { exists: true, path: '/out/final.part.mp4', sizeBytes: 1048576 },
  }));
  assert.equal(disk.status, 'failed_disk_full');
  assert.equal(disk.failure.requires, 'free_space');
  assert.equal(disk.notice.code, 'EXPORT_FAILED_DISK');
  assert.equal(disk.notice.message, '공간 확보 후 다시 시도');
  assert.equal(disk.partial.path, '/out/final.part.mp4');

  const cancelled = assessExportCompletion(failureEvent('cancelled'));
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.failure.requires, 'restart');
  assert.equal(cancelled.partial, null);
  assert.equal(cancelled.notice.code, 'EXPORT_CANCELLED');
  assert.equal(cancelled.retryable, true);
});

test('byte and duration formatters handle boundaries', () => {
  assert.equal(formatExportBytes(0), '0B');
  assert.equal(formatExportBytes(1023), '1023B');
  assert.equal(formatExportBytes(1024), '1.0KB');
  assert.equal(formatExportBytes(1572864), '1.5MB');
  assert.equal(formatExportBytes(1073741824), '1.0GB');
  assert.equal(formatExportDuration(0), '0:00');
  assert.equal(formatExportDuration(65.9), '1:05');
  assert.equal(formatExportDuration(3661), '1:01:01');
});

test('duplicate completion notification is suppressed per notice key', () => {
  let state = createExportCompleteState();
  const first = applyExportCompleteEvent(state, successEvent);
  assert.equal(first.notice.show, true);
  assert.equal(first.notice.duplicate, false);
  assert.deepEqual(first.shownNoticeKeys, [`${successEvent.exportId}:completed:${outPath}`]);
  const second = applyExportCompleteEvent(first, successEvent);
  assert.equal(second.notice.show, false);
  assert.equal(second.notice.duplicate, true);
  assert.deepEqual(second.shownNoticeKeys, first.shownNoticeKeys);
  const otherStatus = applyExportCompleteEvent(second, { ...successEvent, file: { exists: false } });
  assert.equal(otherStatus.notice.show, true);
  assert.equal(otherStatus.shownNoticeKeys.length, 2);
  const otherExport = applyExportCompleteEvent(otherStatus, { ...successEvent, exportId: 'sunday-export-2' });
  assert.equal(otherExport.notice.show, true);
  assert.equal(otherExport.shownNoticeKeys.length, 3);
});

test('invalid inputs are rejected with TypeError', () => {
  assert.throws(() => assessExportCompletion(null), TypeError);
  assert.throws(() => assessExportCompletion({ ...successEvent, exportId: '' }), TypeError);
  assert.throws(() => assessExportCompletion({ ...successEvent, outputPath: '' }), TypeError);
  assert.throws(() => assessExportCompletion({ ...successEvent, outcome: 'unknown' }), TypeError);
  assert.throws(() => assessExportCompletion({ ...successEvent, file: null }), TypeError);
  assert.throws(() => assessExportCompletion({ ...successEvent, file: { exists: true, sizeBytes: -1, durationSec: 1 } }), TypeError);
  assert.throws(() => assessExportCompletion({ ...successEvent, file: { exists: true, sizeBytes: 1, durationSec: -1 } }), TypeError);
  assert.throws(() => assessExportCompletion({ ...successEvent, file: { exists: true, sizeBytes: NaN, durationSec: 1 } }), TypeError);
  assert.throws(() => assessExportCompletion({ ...successEvent, platform: 'beos' }), TypeError);
  assert.throws(() => assessExportCompletion({ ...successEvent, outcome: 'failure' }), TypeError);
  assert.throws(() => assessExportCompletion(failureEvent('mystery')), TypeError);
  assert.throws(() => assessExportCompletion(failureEvent('cancelled', { partialFile: { exists: true, sizeBytes: -5 } })), TypeError);
  assert.throws(() => formatExportBytes(-1), TypeError);
  assert.throws(() => formatExportDuration(-0.1), TypeError);
});

test('platforms list is mac first and commands are isolated by platform', () => {
  const list = listRevealPlatforms();
  assert.deepEqual(list.map((p) => p.id), ['darwin', 'win32', 'linux']);
  assert.equal(list[0].primary, true);
  assert.equal(list.filter((p) => p.primary).length, 1);
  assert.deepEqual(REVEAL_PLATFORM_ORDER, Object.keys(REVEAL_PLATFORMS));

  const s = assessExportCompletion(successEvent);
  const mac = planRevealActions(s, { platform: 'darwin' });
  assert.equal(mac.platformLabel, 'macOS');
  const win = planRevealActions(s, { platform: 'win32' });
  const winA = byId(win.actions);
  assert.equal(winA.openFile.command, 'cmd');
  assert.deepEqual(winA.openFile.args, ['/c', 'start', '', outPath]);
  assert.equal(winA.revealFolder.command, 'explorer');
  assert.deepEqual(winA.revealFolder.args, [`/select,${outPath}`]);
  const linux = planRevealActions(s, { platform: 'linux' });
  const linuxA = byId(linux.actions);
  assert.equal(linuxA.openFile.command, 'xdg-open');
  assert.deepEqual(linuxA.revealFolder.args, ['/out']);
  assert.throws(() => planRevealActions(s, { platform: 'beos' }), TypeError);
  assert.throws(() => planRevealActions({ status: 'weird', outputPath: outPath }), TypeError);
});

test('state serialization round-trips exactly for success and failure', () => {
  const completed = applyExportCompleteEvent(createExportCompleteState(), successEvent);
  assert.deepEqual(deserializeExportCompleteState(serializeExportCompleteState(completed)), completed);
  const failed = applyExportCompleteEvent(completed, failureEvent('disk_full', {
    partialFile: { exists: true, sizeBytes: 100 },
  }));
  assert.deepEqual(deserializeExportCompleteState(serializeExportCompleteState(failed)), failed);
  assert.deepEqual(validateExportCompleteState(failed), failed);
});

test('deserialization rejects invalid or unknown states', () => {
  const s = applyExportCompleteEvent(createExportCompleteState(), successEvent);
  const text = serializeExportCompleteState(s);
  assert.throws(() => deserializeExportCompleteState('not json'), TypeError);
  assert.throws(() => deserializeExportCompleteState(123), TypeError);
  assert.throws(() => deserializeExportCompleteState(JSON.stringify({ ...s, schemaVersion: 2 })), TypeError);
  assert.throws(() => deserializeExportCompleteState(JSON.stringify({ ...s, status: 'weird' })), TypeError);
  assert.throws(() => deserializeExportCompleteState(JSON.stringify({ ...s, statusLabel: '틀림' })), TypeError);
  assert.throws(() => deserializeExportCompleteState(JSON.stringify({ ...s, platform: 'beos' })), TypeError);
  assert.throws(() => deserializeExportCompleteState(JSON.stringify({ ...s, file: { ...s.file, sizeBytes: -1 } })), TypeError);
  assert.throws(() => deserializeExportCompleteState(JSON.stringify({ ...s, actions: [{ id: 'openFile' }] })), TypeError);
  assert.throws(() => deserializeExportCompleteState(JSON.stringify({ ...s, canOpenFile: false })), TypeError);
  assert.throws(() => deserializeExportCompleteState(JSON.stringify({ ...s, notice: { ...s.notice, show: 'yes' } })), TypeError);
});

test('summary mirrors assessment fields', () => {
  const s = assessExportCompletion(successEvent);
  assert.deepEqual(summarizeExportCompletion(s), {
    exportId: 'sunday-export-1',
    status: 'completed',
    statusLabel: '완료',
    outputPath: outPath,
    sizeText: '1.5MB',
    durationText: '1:05',
    missingReason: null,
    canOpenFile: true,
    canRevealFolder: true,
    canReexport: true,
    primaryActionId: 'openFile',
    retryable: false,
    requires: null,
    partialHandling: null,
    noticeTitle: '내보내기 완료',
    noticeMessage: '열기 또는 폴더 보기',
  });
  const f = summarizeExportCompletion(assessExportCompletion(failureEvent('encode_failed', {
    partialFile: { exists: true, sizeBytes: 1 },
  })));
  assert.equal(f.retryable, true);
  assert.equal(f.requires, 'retry');
  assert.equal(f.partialHandling, 'delete_before_retry');
});

test('operation dispatch mirrors direct pure calls', () => {
  assert.deepEqual(EXPORT_COMPLETE_OPERATIONS, ['assess', 'notify', 'plan', 'summarize', 'serialize', 'deserialize']);
  assert.equal(describeExportCompleteOperations().length, EXPORT_COMPLETE_OPERATIONS.length);
  assert.deepEqual(describeExportCompleteOperations().map((o) => o.type), EXPORT_COMPLETE_OPERATIONS);
  assert.deepEqual(EXPORT_COMPLETE_STATUSES, ['completed', 'missing', 'failed_encode', 'failed_disk_full', 'cancelled']);
  assert.deepEqual(FAILURE_KINDS, ['encode_failed', 'disk_full', 'cancelled']);
  assert.deepEqual(REVEAL_ACTION_IDS, ['openFile', 'revealFolder', 'reexport']);
  assert.equal(EXPORT_COMPLETE_SCHEMA_VERSION, 1);

  const assessed = runExportCompleteOperation(null, { type: 'assess', event: successEvent });
  assert.deepEqual(assessed, assessExportCompletion(successEvent));
  const state = createExportCompleteState();
  const notified = runExportCompleteOperation(state, { type: 'notify', event: successEvent });
  assert.deepEqual(notified, applyExportCompleteEvent(state, successEvent));
  assert.deepEqual(
    runExportCompleteOperation(notified, { type: 'plan', platform: 'win32' }),
    planRevealActions(notified, { platform: 'win32' }),
  );
  assert.deepEqual(runExportCompleteOperation(notified, { type: 'summarize' }), summarizeExportCompletion(notified));
  const text = runExportCompleteOperation(notified, { type: 'serialize' });
  assert.equal(text, serializeExportCompleteState(notified));
  assert.deepEqual(runExportCompleteOperation(null, { type: 'deserialize', text }), notified);
  assert.throws(() => runExportCompleteOperation(notified, { type: 'nope' }), TypeError);
  assert.throws(() => runExportCompleteOperation(notified, null), TypeError);
  assert.throws(() => runExportCompleteOperation(notified, { type: 'plan', state: null, platform: 'darwin' }), TypeError);
});

test('assess does not mutate event and notice keys are deterministic', () => {
  const event = JSON.parse(JSON.stringify(successEvent));
  const snapshot = JSON.stringify(event);
  const a = assessExportCompletion(event);
  const b = assessExportCompletion(event);
  assert.equal(JSON.stringify(event), snapshot);
  assert.deepEqual(a, b);
  assert.equal(a.noticeKey, `${successEvent.exportId}:completed:${outPath}`);
  const missing = assessExportCompletion({ ...event, file: { exists: false } });
  assert.notEqual(missing.noticeKey, a.noticeKey);
});
