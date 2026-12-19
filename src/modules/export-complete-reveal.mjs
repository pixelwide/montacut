// Pure export-complete / failure / reveal UI model for MontaCut.
// No DOM, fs, timers or platform APIs. Platform-dependent commands live only in REVEAL_PLATFORMS (mac first).
export const EXPORT_COMPLETE_SCHEMA_VERSION = 1;
export const EXPORT_COMPLETE_STATUSES = Object.freeze([
  'completed', 'missing', 'failed_encode', 'failed_disk_full', 'cancelled',
]);
export const EXPORT_COMPLETE_STATUS_LABELS = Object.freeze({
  completed: '완료',
  missing: '파일 없음',
  failed_encode: '인코딩 실패',
  failed_disk_full: '디스크 부족',
  cancelled: '취소됨',
});
export const FAILURE_KINDS = Object.freeze(['encode_failed', 'disk_full', 'cancelled']);
export const EXPORT_COMPLETE_OPERATIONS = Object.freeze([
  'assess', 'notify', 'plan', 'summarize', 'serialize', 'deserialize',
]);
export const REVEAL_ACTION_IDS = Object.freeze(['openFile', 'revealFolder', 'reexport']);
const ACTION_META = Object.freeze({
  openFile: { icon: 'play', label: '열기' },
  revealFolder: { icon: 'folder', label: '폴더 보기' },
  reexport: { icon: 'refresh', label: '다시 내보내기' },
});
// Platform-dependent reveal/open commands, one place. Mac (darwin) is the dev baseline and listed first.
export const REVEAL_PLATFORMS = Object.freeze({
  darwin: {
    label: 'macOS',
    openFile: (p) => ({ command: 'open', args: [p] }),
    revealFolder: (p) => ({ command: 'open', args: ['-R', p] }),
  },
  win32: {
    label: 'Windows',
    openFile: (p) => ({ command: 'cmd', args: ['/c', 'start', '', p] }),
    revealFolder: (p) => ({ command: 'explorer', args: [`/select,${p}`] }),
  },
  linux: {
    label: 'Linux',
    openFile: (p) => ({ command: 'xdg-open', args: [p] }),
    revealFolder: (p) => ({ command: 'xdg-open', args: [dirOf(p)] }),
  },
});
export const REVEAL_PLATFORM_ORDER = Object.freeze(['darwin', 'win32', 'linux']);

const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.trim().length > 0;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const fail = (msg) => { throw new TypeError(msg); };
const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) || '/' : '.');
const baseName = (p) => p.split(/[\\/]/).pop() || p;
const statusSet = new Set(EXPORT_COMPLETE_STATUSES);
const failureSet = new Set(FAILURE_KINDS);
const opSet = new Set(EXPORT_COMPLETE_OPERATIONS);

export function listRevealPlatforms() {
  return REVEAL_PLATFORM_ORDER.map((id) => ({
    id,
    label: REVEAL_PLATFORMS[id].label,
    primary: id === 'darwin',
  }));
}

export function formatExportBytes(bytes) {
  if (!isNum(bytes) || bytes < 0) fail('bytes: non-negative number required');
  if (bytes < 1024) return `${bytes}B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(1)}${units[index]}`;
}

export function formatExportDuration(durationSec) {
  if (!isNum(durationSec) || durationSec < 0) fail('durationSec: non-negative number required');
  const total = Math.floor(durationSec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

function normalizeSuccessFile(raw) {
  if (!isObj(raw)) fail('event.file: object required for success');
  if (typeof raw.exists !== 'boolean') fail('event.file.exists: boolean required');
  if (!raw.exists) {
    const movedTo = raw.movedTo ?? null;
    if (movedTo !== null && !isText(movedTo)) fail('event.file.movedTo: non-empty string or null required');
    return {
      file: {
        path: null, exists: false, sizeBytes: null, durationSec: null,
        missingReason: movedTo !== null ? 'moved' : 'deleted',
        movedTo,
      },
      missingReason: movedTo !== null ? 'moved' : 'deleted',
      movedTo,
    };
  }
  if (!isNum(raw.sizeBytes) || raw.sizeBytes < 0) fail('event.file.sizeBytes: non-negative number required');
  if (!isNum(raw.durationSec) || raw.durationSec < 0) fail('event.file.durationSec: non-negative number required');
  return {
    file: { path: null, exists: true, sizeBytes: raw.sizeBytes, durationSec: raw.durationSec },
    missingReason: null,
    movedTo: null,
  };
}

function normalizePartial(raw, outputPath) {
  if (raw === undefined || raw === null) return null;
  if (!isObj(raw)) fail('event.partialFile: object or null required');
  if (typeof raw.exists !== 'boolean') fail('event.partialFile.exists: boolean required');
  if (!raw.exists) return null;
  const sizeBytes = raw.sizeBytes ?? 0;
  if (!isNum(sizeBytes) || sizeBytes < 0) fail('event.partialFile.sizeBytes: non-negative number required');
  const path = raw.path ?? outputPath;
  if (!isText(path)) fail('event.partialFile.path: non-empty string required');
  return {
    exists: true,
    path,
    sizeBytes,
    handling: 'delete_before_retry',
    notice: '부분 파일을 정리한 뒤 다시 내보내세요',
  };
}

export function planRevealActions(assessment, options = {}) {
  if (!isObj(assessment)) fail('assessment: object required');
  if (!statusSet.has(assessment.status)) fail(`assessment.status: unknown status (${String(assessment.status)})`);
  if (!isText(assessment.outputPath)) fail('assessment.outputPath: non-empty string required');
  const platform = options.platform ?? assessment.platform ?? 'darwin';
  if (!REVEAL_PLATFORMS[platform]) fail(`platform: ${REVEAL_PLATFORM_ORDER.join('|')} required`);
  const table = REVEAL_PLATFORMS[platform];
  const hasFile = assessment.status === 'completed';
  const path = assessment.outputPath;
  const build = (id, available, primary, reason) => {
    const action = { id, icon: ACTION_META[id].icon, label: ACTION_META[id].label, available, primary };
    if (id !== 'reexport' && available) Object.assign(action, table[id](path));
    if (!available) action.reason = reason;
    return action;
  };
  return {
    platform,
    platformLabel: table.label,
    actions: [
      build('openFile', hasFile, hasFile, '파일 없음'),
      build('revealFolder', hasFile, false, '파일 없음'),
      build('reexport', true, !hasFile),
    ],
  };
}

function buildNotice(status, missingReason) {
  switch (status) {
    case 'completed':
      return { code: 'EXPORT_COMPLETE', title: '내보내기 완료', message: '열기 또는 폴더 보기', tone: 'success' };
    case 'missing':
      return missingReason === 'moved'
        ? { code: 'EXPORT_FILE_MOVED', title: '파일 이동됨', message: '다시 내보내기', tone: 'warning' }
        : { code: 'EXPORT_FILE_DELETED', title: '파일 삭제됨', message: '다시 내보내기', tone: 'warning' };
    case 'failed_encode':
      return { code: 'EXPORT_FAILED_ENCODE', title: '인코딩 실패', message: '다시 시도', tone: 'error' };
    case 'failed_disk_full':
      return { code: 'EXPORT_FAILED_DISK', title: '디스크 공간 부족', message: '공간 확보 후 다시 시도', tone: 'error' };
    case 'cancelled':
      return { code: 'EXPORT_CANCELLED', title: '내보내기 취소', message: '다시 내보내기', tone: 'neutral' };
    default:
      return fail(`unknown status: ${String(status)}`);
  }
}

export function assessExportCompletion(event) {
  if (!isObj(event)) fail('event: object required');
  if (!isText(event.exportId)) fail('event.exportId: non-empty string required');
  if (!isText(event.outputPath)) fail('event.outputPath: non-empty string required');
  if (event.outcome !== 'success' && event.outcome !== 'failure') {
    fail(`event.outcome: success|failure required (unknown state: ${String(event.outcome)})`);
  }
  const platform = event.platform ?? 'darwin';
  if (!REVEAL_PLATFORMS[platform]) fail(`event.platform: ${REVEAL_PLATFORM_ORDER.join('|')} required`);
  const outputPath = event.outputPath;
  let status;
  let file = null;
  let failure = null;
  let partial = null;
  let summary = null;
  let missingReason = null;

  if (event.outcome === 'success') {
    const norm = normalizeSuccessFile(event.file);
    missingReason = norm.missingReason;
    if (norm.file.exists) {
      status = 'completed';
      const sizeText = formatExportBytes(norm.file.sizeBytes);
      const durationText = formatExportDuration(norm.file.durationSec);
      file = { ...norm.file, path: outputPath };
      summary = {
        path: outputPath,
        name: baseName(outputPath),
        sizeText,
        durationText,
        line: `${baseName(outputPath)} · ${sizeText} · ${durationText}`,
      };
    } else {
      status = 'missing';
      file = { ...norm.file, path: outputPath, movedTo: norm.movedTo };
    }
  } else {
    if (!failureSet.has(event.failureKind)) {
      fail(`event.failureKind: ${FAILURE_KINDS.join('|')} required (unknown state: ${String(event.failureKind)})`);
    }
    const failureMap = {
      encode_failed: { status: 'failed_encode', requires: 'retry' },
      disk_full: { status: 'failed_disk_full', requires: 'free_space' },
      cancelled: { status: 'cancelled', requires: 'restart' },
    };
    const mapped = failureMap[event.failureKind];
    status = mapped.status;
    failure = { kind: event.failureKind, retryable: true, requires: mapped.requires };
    partial = normalizePartial(event.partialFile, outputPath);
  }

  const notice = buildNotice(status, missingReason);
  const base = { status, platform, outputPath };
  const plan = planRevealActions(base, { platform });
  const actionById = Object.fromEntries(plan.actions.map((a) => [a.id, a]));
  return {
    schemaVersion: EXPORT_COMPLETE_SCHEMA_VERSION,
    exportId: event.exportId,
    platform,
    status,
    statusLabel: EXPORT_COMPLETE_STATUS_LABELS[status],
    outcome: event.outcome,
    outputPath,
    file,
    failure,
    partial,
    summary,
    notice: { ...notice, show: true, duplicate: false },
    noticeKey: `${event.exportId}:${status}:${outputPath}`,
    actions: plan.actions,
    canOpenFile: actionById.openFile.available,
    canRevealFolder: actionById.revealFolder.available,
    canReexport: actionById.reexport.available,
    primaryActionId: plan.actions.find((a) => a.primary)?.id ?? 'reexport',
    retryable: Boolean(failure?.retryable),
    shownNoticeKeys: [],
  };
}

export function createExportCompleteState() {
  return { schemaVersion: EXPORT_COMPLETE_SCHEMA_VERSION, shownNoticeKeys: [] };
}

function normalizeTracker(state) {
  if (state === null || state === undefined) return createExportCompleteState();
  if (!isObj(state) || state.schemaVersion !== EXPORT_COMPLETE_SCHEMA_VERSION
    || !Array.isArray(state.shownNoticeKeys) || !state.shownNoticeKeys.every(isText)) {
    fail('state: valid export-complete state required');
  }
  return { schemaVersion: EXPORT_COMPLETE_SCHEMA_VERSION, shownNoticeKeys: [...state.shownNoticeKeys] };
}

export function applyExportCompleteEvent(state, event) {
  const prev = normalizeTracker(state);
  const assessed = assessExportCompletion(event);
  const duplicate = prev.shownNoticeKeys.includes(assessed.noticeKey);
  const shownNoticeKeys = duplicate ? prev.shownNoticeKeys : [...prev.shownNoticeKeys, assessed.noticeKey];
  return {
    ...assessed,
    notice: { ...assessed.notice, show: !duplicate, duplicate },
    shownNoticeKeys,
  };
}

export function summarizeExportCompletion(state) {
  const s = validateExportCompleteState(state);
  return {
    exportId: s.exportId,
    status: s.status,
    statusLabel: s.statusLabel,
    outputPath: s.outputPath,
    sizeText: s.summary?.sizeText ?? null,
    durationText: s.summary?.durationText ?? null,
    missingReason: s.file?.missingReason ?? null,
    canOpenFile: s.canOpenFile,
    canRevealFolder: s.canRevealFolder,
    canReexport: s.canReexport,
    primaryActionId: s.primaryActionId,
    retryable: s.retryable,
    requires: s.failure?.requires ?? null,
    partialHandling: s.partial?.handling ?? null,
    noticeTitle: s.notice.title,
    noticeMessage: s.notice.message,
  };
}

function validateCommand(raw, label) {
  if (!isObj(raw) || !isText(raw.command) || !Array.isArray(raw.args)) fail(`${label}: command/args required`);
  if (!raw.args.every((a) => typeof a === 'string')) fail(`${label}.args: string array required`);
  return { command: raw.command, args: [...raw.args] };
}

function validateAction(raw, expectedId) {
  if (!isObj(raw) || raw.id !== expectedId) fail(`actions: ${expectedId} required`);
  if (typeof raw.available !== 'boolean' || typeof raw.primary !== 'boolean') fail(`actions.${expectedId}: flags required`);
  if (raw.icon !== ACTION_META[expectedId].icon || raw.label !== ACTION_META[expectedId].label) fail(`actions.${expectedId}: meta mismatch`);
  const action = { id: raw.id, icon: raw.icon, label: raw.label, available: raw.available, primary: raw.primary };
  if (raw.available && expectedId !== 'reexport') Object.assign(action, validateCommand(raw, `actions.${expectedId}`));
  if (!raw.available) {
    if (!isText(raw.reason)) fail(`actions.${expectedId}.reason: required when unavailable`);
    action.reason = raw.reason;
  }
  return action;
}

export function validateExportCompleteState(raw) {
  if (!isObj(raw)) fail('state: object required');
  if (raw.schemaVersion !== EXPORT_COMPLETE_SCHEMA_VERSION) fail(`state.schemaVersion: ${EXPORT_COMPLETE_SCHEMA_VERSION} required`);
  if (!isText(raw.exportId)) fail('state.exportId: non-empty string required');
  if (!isText(raw.outputPath)) fail('state.outputPath: non-empty string required');
  if (!REVEAL_PLATFORMS[raw.platform]) fail(`state.platform: ${REVEAL_PLATFORM_ORDER.join('|')} required`);
  if (!statusSet.has(raw.status)) fail(`state.status: unknown status (${String(raw.status)})`);
  if (raw.statusLabel !== EXPORT_COMPLETE_STATUS_LABELS[raw.status]) fail('state.statusLabel: mismatch');
  if (raw.outcome !== 'success' && raw.outcome !== 'failure') fail('state.outcome: success|failure required');
  if (!isText(raw.noticeKey)) fail('state.noticeKey: non-empty string required');
  if (!Array.isArray(raw.shownNoticeKeys) || !raw.shownNoticeKeys.every(isText)) fail('state.shownNoticeKeys: string array required');
  if (!isObj(raw.notice) || !isText(raw.notice.code) || !isText(raw.notice.title) || !isText(raw.notice.message) || !isText(raw.notice.tone)) {
    fail('state.notice: code/title/message/tone required');
  }
  if (typeof raw.notice.show !== 'boolean' || typeof raw.notice.duplicate !== 'boolean') fail('state.notice: show/duplicate flags required');
  if (!Array.isArray(raw.actions) || raw.actions.length !== REVEAL_ACTION_IDS.length) fail('state.actions: 3 actions required');
  const actions = raw.actions.map((a, i) => validateAction(a, REVEAL_ACTION_IDS[i]));
  const actionById = Object.fromEntries(actions.map((a) => [a.id, a]));
  for (const flag of ['canOpenFile', 'canRevealFolder', 'canReexport', 'retryable']) {
    if (typeof raw[flag] !== 'boolean') fail(`state.${flag}: boolean required`);
  }
  if (raw.canOpenFile !== actionById.openFile.available) fail('state.canOpenFile: mismatch');
  if (raw.canRevealFolder !== actionById.revealFolder.available) fail('state.canRevealFolder: mismatch');
  if (raw.canReexport !== actionById.reexport.available) fail('state.canReexport: mismatch');
  if (!REVEAL_ACTION_IDS.includes(raw.primaryActionId)) fail('state.primaryActionId: unknown action');

  let file = null;
  if (raw.file !== null) {
    if (!isObj(raw.file) || !isText(raw.file.path) || typeof raw.file.exists !== 'boolean') fail('state.file: invalid');
    if (raw.file.exists) {
      if (!isNum(raw.file.sizeBytes) || raw.file.sizeBytes < 0) fail('state.file.sizeBytes: non-negative number required');
      if (!isNum(raw.file.durationSec) || raw.file.durationSec < 0) fail('state.file.durationSec: non-negative number required');
      file = { path: raw.file.path, exists: true, sizeBytes: raw.file.sizeBytes, durationSec: raw.file.durationSec };
    } else {
      if (raw.file.missingReason !== 'moved' && raw.file.missingReason !== 'deleted') fail('state.file.missingReason: moved|deleted required');
      const movedTo = raw.file.movedTo ?? null;
      if (movedTo !== null && !isText(movedTo)) fail('state.file.movedTo: non-empty string or null required');
      file = { path: raw.file.path, exists: false, sizeBytes: null, durationSec: null, missingReason: raw.file.missingReason, movedTo };
    }
  }
  let summary = null;
  if (raw.summary !== null) {
    if (!isObj(raw.summary) || !isText(raw.summary.path) || !isText(raw.summary.name) || !isText(raw.summary.sizeText)
      || !isText(raw.summary.durationText) || !isText(raw.summary.line)) fail('state.summary: invalid');
    summary = { path: raw.summary.path, name: raw.summary.name, sizeText: raw.summary.sizeText, durationText: raw.summary.durationText, line: raw.summary.line };
  }
  let failure = null;
  if (raw.failure !== null) {
    if (!isObj(raw.failure) || !failureSet.has(raw.failure.kind) || typeof raw.failure.retryable !== 'boolean' || !isText(raw.failure.requires)) {
      fail('state.failure: invalid');
    }
    failure = { kind: raw.failure.kind, retryable: raw.failure.retryable, requires: raw.failure.requires };
  }
  let partial = null;
  if (raw.partial !== null) {
    if (!isObj(raw.partial) || typeof raw.partial.exists !== 'boolean' || !isText(raw.partial.path)
      || !isNum(raw.partial.sizeBytes) || raw.partial.sizeBytes < 0 || !isText(raw.partial.handling) || !isText(raw.partial.notice)) {
      fail('state.partial: invalid');
    }
    partial = { exists: raw.partial.exists, path: raw.partial.path, sizeBytes: raw.partial.sizeBytes, handling: raw.partial.handling, notice: raw.partial.notice };
  }
  return {
    schemaVersion: EXPORT_COMPLETE_SCHEMA_VERSION,
    exportId: raw.exportId,
    platform: raw.platform,
    status: raw.status,
    statusLabel: raw.statusLabel,
    outcome: raw.outcome,
    outputPath: raw.outputPath,
    file,
    failure,
    partial,
    summary,
    notice: { code: raw.notice.code, title: raw.notice.title, message: raw.notice.message, tone: raw.notice.tone, show: raw.notice.show, duplicate: raw.notice.duplicate },
    noticeKey: raw.noticeKey,
    actions,
    canOpenFile: raw.canOpenFile,
    canRevealFolder: raw.canRevealFolder,
    canReexport: raw.canReexport,
    primaryActionId: raw.primaryActionId,
    retryable: raw.retryable,
    shownNoticeKeys: [...raw.shownNoticeKeys],
  };
}

export function serializeExportCompleteState(state) {
  return JSON.stringify(validateExportCompleteState(state));
}

export function deserializeExportCompleteState(text) {
  if (typeof text !== 'string') fail('text: JSON string required');
  let parsed;
  try { parsed = JSON.parse(text); } catch { fail('text: valid JSON required'); }
  return validateExportCompleteState(parsed);
}

export function describeExportCompleteOperations() {
  return [
    { type: 'assess', fields: ['event'], returns: 'state' },
    { type: 'notify', fields: ['event'], returns: 'state with notice.show/dedupe' },
    { type: 'plan', fields: ['platform?', 'state?'], returns: 'reveal action plan' },
    { type: 'summarize', fields: ['state?'], returns: 'summary' },
    { type: 'serialize', fields: ['state?'], returns: 'json string' },
    { type: 'deserialize', fields: ['text'], returns: 'state' },
  ];
}

// AI API / recipe entry point: JSON operations map 1:1 onto the pure functions above.
export function runExportCompleteOperation(state, op) {
  if (!isObj(op) || !isText(op.type) || !opSet.has(op.type)) {
    fail(`operation.type: ${EXPORT_COMPLETE_OPERATIONS.join('|')} required`);
  }
  const target = Object.prototype.hasOwnProperty.call(op, 'state') ? op.state : state;
  switch (op.type) {
    case 'assess':
      return assessExportCompletion(op.event);
    case 'notify':
      return applyExportCompleteEvent(state, op.event);
    case 'plan':
      if (!isObj(target)) fail('state: required for plan');
      return planRevealActions(target, { platform: op.platform ?? target.platform });
    case 'summarize':
      return summarizeExportCompletion(target);
    case 'serialize':
      return serializeExportCompleteState(target);
    case 'deserialize':
      return deserializeExportCompleteState(op.text);
    default:
      return fail(`unknown operation type: ${op.type}`);
  }
}
