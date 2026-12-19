// 몬타컷 미디어 가져오기 진행률·취소·실패 재시도 순수 모듈
// DOM/브라우저/Node I/O에 의존하지 않는다. UI·API·AI 레시피가 같은 판정 함수를 호출한다.

export const MEDIA_IMPORT_VERSION = 1;

export const MEDIA_IMPORT_FILE_STATUS = Object.freeze({
  PENDING: 'pending',
  COPYING: 'copying',
  ANALYZING: 'analyzing',
  DONE: 'done',
  FAILED: 'failed',
  CANCELED: 'canceled',
});

export const MEDIA_IMPORT_FILE_STATUSES = Object.freeze([
  MEDIA_IMPORT_FILE_STATUS.PENDING,
  MEDIA_IMPORT_FILE_STATUS.COPYING,
  MEDIA_IMPORT_FILE_STATUS.ANALYZING,
  MEDIA_IMPORT_FILE_STATUS.DONE,
  MEDIA_IMPORT_FILE_STATUS.FAILED,
  MEDIA_IMPORT_FILE_STATUS.CANCELED,
]);

export const MEDIA_IMPORT_FAILURE_CATEGORY = Object.freeze({
  UNREADABLE: 'unreadable',
  UNSUPPORTED: 'unsupported',
  DISK_FULL: 'disk_full',
  UNKNOWN: 'unknown',
});

export const MEDIA_IMPORT_PHASES = Object.freeze({
  EMPTY: 'empty',
  READY: 'ready',
  RUNNING: 'running',
  CANCELING: 'canceling',
  CANCELED: 'canceled',
  COMPLETED: 'completed',
  NEEDS_ATTENTION: 'needs-attention',
});

export const MEDIA_IMPORT_COMMANDS = Object.freeze([
  'start',
  'progress',
  'safePoint',
  'advance',
  'fail',
  'retry',
  'cancel',
  'resume',
]);

/** 아이콘 중심 심플 UI용 상태 메타 (짧은 문구 + 아이콘 이름) */
export const MEDIA_IMPORT_FILE_STATUS_META = Object.freeze({
  [MEDIA_IMPORT_FILE_STATUS.PENDING]: Object.freeze({
    icon: 'clock',
    shortLabel: '대기',
    tone: 'muted',
  }),
  [MEDIA_IMPORT_FILE_STATUS.COPYING]: Object.freeze({
    icon: 'copy',
    shortLabel: '복사',
    tone: 'active',
  }),
  [MEDIA_IMPORT_FILE_STATUS.ANALYZING]: Object.freeze({
    icon: 'waveform',
    shortLabel: '분석',
    tone: 'active',
  }),
  [MEDIA_IMPORT_FILE_STATUS.DONE]: Object.freeze({
    icon: 'check',
    shortLabel: '완료',
    tone: 'success',
  }),
  [MEDIA_IMPORT_FILE_STATUS.FAILED]: Object.freeze({
    icon: 'alert',
    shortLabel: '실패',
    tone: 'danger',
  }),
  [MEDIA_IMPORT_FILE_STATUS.CANCELED]: Object.freeze({
    icon: 'x',
    shortLabel: '취소',
    tone: 'muted',
  }),
});

export const MEDIA_IMPORT_FAILURE_GUIDANCE = Object.freeze({
  [MEDIA_IMPORT_FAILURE_CATEGORY.UNREADABLE]: Object.freeze({
    category: MEDIA_IMPORT_FAILURE_CATEGORY.UNREADABLE,
    retryable: true,
    icon: 'eye-off',
    shortLabel: '읽기 불가',
    label: '파일을 읽을 수 없음',
    hint: '위치·권한 확인',
    messageKey: 'import.failure.unreadable',
    actionKey: 'import.action.checkAccess',
    tone: 'amber',
  }),
  [MEDIA_IMPORT_FAILURE_CATEGORY.UNSUPPORTED]: Object.freeze({
    category: MEDIA_IMPORT_FAILURE_CATEGORY.UNSUPPORTED,
    retryable: false,
    icon: 'file-x',
    shortLabel: '지원 안 함',
    label: '지원하지 않는 형식',
    hint: '형식 확인',
    messageKey: 'import.failure.unsupported',
    actionKey: 'import.action.chooseOther',
    tone: 'red',
  }),
  [MEDIA_IMPORT_FAILURE_CATEGORY.DISK_FULL]: Object.freeze({
    category: MEDIA_IMPORT_FAILURE_CATEGORY.DISK_FULL,
    retryable: true,
    icon: 'hard-drive',
    shortLabel: '공간 부족',
    label: '저장 공간 부족',
    hint: '공간 확보 후 재시도',
    messageKey: 'import.failure.diskFull',
    actionKey: 'import.action.freeSpace',
    tone: 'amber',
  }),
  [MEDIA_IMPORT_FAILURE_CATEGORY.UNKNOWN]: Object.freeze({
    category: MEDIA_IMPORT_FAILURE_CATEGORY.UNKNOWN,
    retryable: true,
    icon: 'alert',
    shortLabel: '실패',
    label: '가져오기 실패',
    hint: '다시 시도',
    messageKey: 'import.failure.unknown',
    actionKey: 'import.action.retry',
    tone: 'red',
  }),
});

// ---------------------------------------------------------------------------
// 플랫폼 경계 (개발 기준 macOS 전용. 경로 비교·지원 확장자만 이 한곳에 둔다.)
// ---------------------------------------------------------------------------

export const MEDIA_IMPORT_SUPPORTED_EXTENSIONS = Object.freeze([
  'mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi', 'mpg', 'mpeg', 'ts', 'mts', 'm2ts', 'mxf',
  'mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'aiff', 'aif', 'opus',
  'jpg', 'jpeg', 'png', 'webp', 'heic', 'gif', 'bmp', 'tiff', 'tif',
]);

const SUPPORTED_EXTENSION_SET = new Set(MEDIA_IMPORT_SUPPORTED_EXTENSIONS);

export const MEDIA_IMPORT_MAC_ONLY = Object.freeze([
  '대소문자 무시 경로 중복 판정 (APFS/HFS+ 기본)',
  'macOS 미디어 확장자 허용 목록',
]);

function normalizePosixPath(path) {
  let value = String(path).trim();
  while (value.length > 1 && value.endsWith('/')) value = value.slice(0, -1);
  return value;
}

function pathKeyForMac(path) {
  return normalizePosixPath(path).toLowerCase();
}

function extensionOfPath(path) {
  const clean = String(path).trim().split(/[\\/]/).pop() || '';
  const dot = clean.lastIndexOf('.');
  if (dot <= 0 || dot === clean.length - 1) return '';
  return clean.slice(dot + 1).toLowerCase();
}

function isSupportedForMac(path) {
  const ext = extensionOfPath(path);
  return ext !== '' && SUPPORTED_EXTENSION_SET.has(ext);
}

export const MEDIA_IMPORT_PLATFORM = Object.freeze({
  id: 'darwin',
  label: 'macOS',
  macOnly: true,
  supportedExtensions: MEDIA_IMPORT_SUPPORTED_EXTENSIONS,
  normalizePath: normalizePosixPath,
  pathKey: pathKeyForMac,
  extensionOf: extensionOfPath,
  isSupportedMediaPath: isSupportedForMac,
});

export const MEDIA_IMPORT_PLATFORMS = Object.freeze({
  darwin: MEDIA_IMPORT_PLATFORM,
});

export const MEDIA_IMPORT_DEFAULT_PLATFORM = MEDIA_IMPORT_PLATFORM;

export class MediaImportInputError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'MediaImportInputError';
    this.code = code;
    Object.assign(this, details);
  }
}

export class MediaImportStateError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'MediaImportStateError';
    this.code = code;
    Object.assign(this, details);
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function resolvePlatform(platform) {
  if (platform === undefined || platform === null) return MEDIA_IMPORT_PLATFORM;
  if (typeof platform === 'string') {
    const adapter = MEDIA_IMPORT_PLATFORMS[platform];
    if (!adapter) {
      throw new MediaImportStateError('UNSUPPORTED_PLATFORM', `지원하지 않는 플랫폼 어댑터: ${platform}`, {
        platform,
      });
    }
    return adapter;
  }
  if (
    isPlainObject(platform) &&
    typeof platform.normalizePath === 'function' &&
    typeof platform.pathKey === 'function' &&
    typeof platform.isSupportedMediaPath === 'function'
  ) {
    return platform;
  }
  throw new MediaImportStateError('INVALID_PLATFORM_ADAPTER', '플랫폼 어댑터 형식이 올바르지 않습니다.');
}

export function resolveImportPlatform(platform) {
  return resolvePlatform(platform);
}

export function isSupportedMediaPath(path, options = {}) {
  if (typeof path !== 'string' || path.trim() === '') return false;
  const platform = resolvePlatform(options.platform);
  return platform.isSupportedMediaPath(platform.normalizePath(path));
}

// ---------------------------------------------------------------------------
// 입력 검증/정규화
// ---------------------------------------------------------------------------

function basenameOfPath(path) {
  const parts = String(path).split(/[\\/]/);
  return parts[parts.length - 1] || String(path);
}

function inputErrorFromList(errors) {
  const first = errors[0];
  return new MediaImportInputError(first.code, first.message, {
    index: first.index ?? null,
    fileId: first.fileId ?? null,
    errors: Object.freeze(errors.map((e) => Object.freeze({ ...e }))),
  });
}

/**
 * 파일 목록을 검증한다. 예외를 던지지 않고 오류 목록을 돌려준다.
 * @returns {{ ok: boolean, errors: Array<object>, files: Array<object> }}
 */
export function validateImportFiles(files, options = {}) {
  const platform = resolvePlatform(options.platform);
  const errors = [];

  if (!Array.isArray(files)) {
    return Object.freeze({
      ok: false,
      errors: Object.freeze([
        Object.freeze({
          code: 'INVALID_FILE_LIST',
          index: null,
          message: '파일 목록은 배열이어야 합니다.',
        }),
      ]),
      files: Object.freeze([]),
    });
  }

  if (files.length === 0) {
    return Object.freeze({
      ok: false,
      errors: Object.freeze([
        Object.freeze({
          code: 'EMPTY_FILE_LIST',
          index: null,
          message: '가져올 파일이 없습니다.',
        }),
      ]),
      files: Object.freeze([]),
    });
  }

  const normalized = [];
  const seenIds = new Map();
  const seenPaths = new Map();

  files.forEach((entry, index) => {
    const raw = typeof entry === 'string' ? { path: entry } : entry;
    if (!isPlainObject(raw)) {
      errors.push({
        code: 'INVALID_FILE_ENTRY',
        index,
        message: '파일 항목은 객체 또는 경로 문자열이어야 합니다.',
      });
      return;
    }

    const rawPath = typeof raw.path === 'string' ? platform.normalizePath(raw.path) : '';
    if (!rawPath) {
      errors.push({
        code: 'MISSING_PATH',
        index,
        message: '파일 경로가 비어 있습니다.',
      });
      return;
    }

    const rawId = raw.id === undefined || raw.id === null ? `file-${index + 1}` : raw.id;
    if (typeof rawId !== 'string' || rawId.trim() === '') {
      errors.push({
        code: 'INVALID_FILE_ID',
        index,
        message: '파일 id는 비어 있지 않은 문자열이어야 합니다.',
      });
      return;
    }
    const id = rawId.trim();

    if (seenIds.has(id)) {
      errors.push({
        code: 'DUPLICATE_FILE_ID',
        index,
        fileId: id,
        duplicateOf: seenIds.get(id),
        message: `중복된 파일 id: ${id}`,
      });
      return;
    }

    const key = platform.pathKey(rawPath);
    if (seenPaths.has(key)) {
      errors.push({
        code: 'DUPLICATE_FILE_PATH',
        index,
        fileId: id,
        duplicateOf: seenPaths.get(key),
        path: rawPath,
        message: `중복된 파일 경로: ${rawPath}`,
      });
      return;
    }

    let sizeBytes = raw.sizeBytes;
    if (sizeBytes === undefined || sizeBytes === null) {
      sizeBytes = null;
    } else if (typeof sizeBytes !== 'number' || !Number.isFinite(sizeBytes)) {
      errors.push({
        code: 'INVALID_BYTES',
        index,
        fileId: id,
        sizeBytes: raw.sizeBytes,
        message: '파일 크기는 0 이상의 정수여야 합니다.',
      });
      return;
    } else if (sizeBytes < 0) {
      errors.push({
        code: 'NEGATIVE_BYTES',
        index,
        fileId: id,
        sizeBytes,
        message: '파일 크기는 음수일 수 없습니다.',
      });
      return;
    } else if (!Number.isInteger(sizeBytes)) {
      errors.push({
        code: 'INVALID_BYTES',
        index,
        fileId: id,
        sizeBytes,
        message: '파일 크기는 0 이상의 정수여야 합니다.',
      });
      return;
    }

    const name =
      typeof raw.name === 'string' && raw.name.trim() !== ''
        ? raw.name.trim()
        : basenameOfPath(rawPath);

    seenIds.set(id, index);
    seenPaths.set(key, id);
    normalized.push({
      id,
      path: rawPath,
      name,
      sizeBytes,
      supported: platform.isSupportedMediaPath(rawPath),
    });
  });

  const frozenErrors = Object.freeze(errors.map((e) => Object.freeze({ ...e })));
  const ok = frozenErrors.length === 0;
  return Object.freeze({
    ok,
    errors: frozenErrors,
    files: ok ? Object.freeze(normalized.map((f) => Object.freeze({ ...f }))) : Object.freeze([]),
  });
}

export function normalizeImportFiles(files, options = {}) {
  const result = validateImportFiles(files, options);
  if (!result.ok) throw inputErrorFromList(result.errors);
  return result.files;
}

// ---------------------------------------------------------------------------
// 상태 생성/조회
// ---------------------------------------------------------------------------

function makeFile(file) {
  return Object.freeze({
    id: file.id,
    path: file.path,
    name: file.name,
    sizeBytes: file.sizeBytes,
    supported: file.supported,
    status: file.status,
    bytesCopied: file.bytesCopied,
    attempts: file.attempts,
    failure: file.failure ? Object.freeze({ ...file.failure }) : null,
  });
}

function makeState(state) {
  return Object.freeze({
    version: MEDIA_IMPORT_VERSION,
    platform: state.platform,
    files: Object.freeze(state.files.map(makeFile)),
    cancelRequested: state.cancelRequested === true,
  });
}

export function createImportState(files, options = {}) {
  const platform = resolvePlatform(options.platform);
  const normalized = normalizeImportFiles(files, { platform });
  return makeState({
    platform: platform.id || 'custom',
    cancelRequested: false,
    files: normalized.map((file) => ({
      ...file,
      status: MEDIA_IMPORT_FILE_STATUS.PENDING,
      bytesCopied: 0,
      attempts: 0,
      failure: null,
    })),
  });
}

function requireState(state) {
  if (!isPlainObject(state) || !Array.isArray(state.files)) {
    throw new MediaImportStateError('INVALID_STATE', '가져오기 상태 형식이 올바르지 않습니다.');
  }
  return state;
}

function requireFileIndex(state, fileId) {
  const index = state.files.findIndex((file) => file && file.id === fileId);
  if (index < 0) {
    throw new MediaImportStateError('UNKNOWN_FILE', `알 수 없는 파일 id: ${String(fileId)}`, { fileId });
  }
  return index;
}

function withFile(state, index, patch) {
  const nextFiles = state.files.map((file, i) =>
    i === index ? { ...file, ...patch } : { ...file },
  );
  return makeState({ ...state, files: nextFiles });
}

function isActiveStatus(status) {
  return status === MEDIA_IMPORT_FILE_STATUS.COPYING || status === MEDIA_IMPORT_FILE_STATUS.ANALYZING;
}

// ---------------------------------------------------------------------------
// 실패 분류/안내
// ---------------------------------------------------------------------------

const DISK_FULL_CODES = new Set([
  'ENOSPC', 'EDQUOT', 'DISK_FULL', 'NO_SPACE', 'INSUFFICIENT_DISK',
  'NOT_ENOUGH_SPACE', 'OUT_OF_SPACE', 'ERR_DISK_FULL',
]);
const UNSUPPORTED_CODES = new Set([
  'UNSUPPORTED', 'UNSUPPORTED_FORMAT', 'UNSUPPORTED_MEDIA', 'INVALID_FORMAT',
  'BAD_FORMAT', 'FORMAT_UNSUPPORTED', 'EXTENSION_UNSUPPORTED', 'ERR_UNSUPPORTED_FORMAT',
]);
const UNREADABLE_CODES = new Set([
  'ENOENT', 'EACCES', 'EPERM', 'EIO', 'EISDIR', 'EMFILE', 'ENFILE',
  'READ_FAILED', 'READ_ERROR', 'UNREADABLE', 'FILE_NOT_FOUND',
  'NOT_FOUND', 'PERMISSION_DENIED', 'ERR_READ_FAILED',
]);

function extractFailureInput(error) {
  if (error === undefined || error === null) {
    return { code: '', message: '', path: '' };
  }
  if (typeof error === 'string') {
    return { code: error, message: error, path: '' };
  }
  if (error instanceof Error) {
    return {
      code: typeof error.code === 'string' ? error.code : '',
      message: typeof error.message === 'string' ? error.message : '',
      path: typeof error.path === 'string' ? error.path : '',
    };
  }
  if (isPlainObject(error)) {
    return {
      code: typeof error.code === 'string' ? error.code : '',
      message: typeof error.message === 'string' ? error.message : '',
      path:
        typeof error.path === 'string'
          ? error.path
          : typeof error.fileName === 'string'
            ? error.fileName
            : '',
    };
  }
  return { code: '', message: String(error), path: '' };
}

export function getFailureGuidance(category) {
  return (
    MEDIA_IMPORT_FAILURE_GUIDANCE[category] ||
    MEDIA_IMPORT_FAILURE_GUIDANCE[MEDIA_IMPORT_FAILURE_CATEGORY.UNKNOWN]
  );
}

export function classifyImportFailure(error, options = {}) {
  const platform = resolvePlatform(options.platform);
  const extracted = extractFailureInput(error);
  const code = extracted.code.trim().toUpperCase();
  const message = extracted.message || '';
  const path = extracted.path || (typeof options.path === 'string' ? options.path : '');

  let category = MEDIA_IMPORT_FAILURE_CATEGORY.UNKNOWN;

  if (DISK_FULL_CODES.has(code) || /ENOSPC|DISK_FULL|NO_SPACE|OUT_OF_SPACE/i.test(code)) {
    category = MEDIA_IMPORT_FAILURE_CATEGORY.DISK_FULL;
  } else if (
    UNSUPPORTED_CODES.has(code) ||
    /UNSUPPORTED|INVALID_FORMAT|BAD_FORMAT/i.test(code)
  ) {
    category = MEDIA_IMPORT_FAILURE_CATEGORY.UNSUPPORTED;
  } else if (UNREADABLE_CODES.has(code)) {
    category = MEDIA_IMPORT_FAILURE_CATEGORY.UNREADABLE;
  } else if (path && !platform.isSupportedMediaPath(path)) {
    category = MEDIA_IMPORT_FAILURE_CATEGORY.UNSUPPORTED;
  } else if (/no space|disk full|not enough space|enospc|공간|용량|디스크/i.test(message)) {
    category = MEDIA_IMPORT_FAILURE_CATEGORY.DISK_FULL;
  } else if (/unsupported|not supported|invalid format|지원.*않|형식/i.test(message)) {
    category = MEDIA_IMPORT_FAILURE_CATEGORY.UNSUPPORTED;
  } else if (/permission|unreadable|no such file|not found|cannot read|읽을 수|권한|없는 파일/i.test(message)) {
    category = MEDIA_IMPORT_FAILURE_CATEGORY.UNREADABLE;
  } else if (code === 'ENOENT' || code === 'EACCES' || code === 'EPERM' || code === 'EIO') {
    category = MEDIA_IMPORT_FAILURE_CATEGORY.UNREADABLE;
  }

  const guidance = getFailureGuidance(category);
  return Object.freeze({
    category,
    retryable: guidance.retryable,
    icon: guidance.icon,
    shortLabel: guidance.shortLabel,
    label: guidance.label,
    hint: guidance.hint,
    messageKey: guidance.messageKey,
    actionKey: guidance.actionKey,
    tone: guidance.tone,
    code: code || null,
    message: String(message),
  });
}

// ---------------------------------------------------------------------------
// 파일 상태 전이
// ---------------------------------------------------------------------------

export function startFileImport(state, fileId, options = {}) {
  requireState(state);
  if (state.cancelRequested) {
    throw new MediaImportStateError('CANCEL_REQUESTED', '취소 요청 중에는 새 파일을 시작할 수 없습니다.', {
      fileId,
    });
  }
  const index = requireFileIndex(state, fileId);
  const file = state.files[index];
  if (file.status !== MEDIA_IMPORT_FILE_STATUS.PENDING) {
    throw new MediaImportStateError(
      'INVALID_TRANSITION',
      `${file.status} 상태에서는 시작할 수 없습니다.`,
      { fileId, from: file.status, to: MEDIA_IMPORT_FILE_STATUS.COPYING },
    );
  }
  void options;
  return withFile(state, index, {
    status: MEDIA_IMPORT_FILE_STATUS.COPYING,
    bytesCopied: 0,
    attempts: file.attempts + 1,
    failure: null,
  });
}

function assertByteCount(value, file, fileId) {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
    throw new MediaImportStateError('INVALID_BYTES', '진행 바이트는 0 이상의 정수여야 합니다.', {
      fileId,
      copiedBytes: value,
    });
  }
  if (file.sizeBytes !== null && value > file.sizeBytes) {
    throw new MediaImportStateError('BYTES_OUT_OF_RANGE', '진행 바이트가 파일 크기를 넘었습니다.', {
      fileId,
      copiedBytes: value,
      sizeBytes: file.sizeBytes,
    });
  }
}

export function updateFileImportProgress(state, fileId, copiedBytes) {
  requireState(state);
  const index = requireFileIndex(state, fileId);
  const file = state.files[index];
  if (file.status !== MEDIA_IMPORT_FILE_STATUS.COPYING) {
    throw new MediaImportStateError(
      'INVALID_TRANSITION',
      `${file.status} 상태에서는 복사 진행률을 갱신할 수 없습니다.`,
      { fileId, from: file.status },
    );
  }
  assertByteCount(copiedBytes, file, fileId);
  return withFile(state, index, { bytesCopied: copiedBytes });
}

export function markImportSafePoint(state, fileId, options = {}) {
  requireState(state);
  const index = requireFileIndex(state, fileId);
  const file = state.files[index];
  if (!isActiveStatus(file.status)) {
    throw new MediaImportStateError(
      'INVALID_TRANSITION',
      `${file.status} 상태는 안전 지점 대상이 아닙니다.`,
      { fileId, from: file.status },
    );
  }

  let bytesCopied = file.bytesCopied;
  if (options.copiedBytes !== undefined) {
    assertByteCount(options.copiedBytes, file, fileId);
    bytesCopied = options.copiedBytes;
  }

  if (state.cancelRequested) {
    return withFile(state, index, {
      status: MEDIA_IMPORT_FILE_STATUS.CANCELED,
      bytesCopied,
      failure: null,
    });
  }
  return withFile(state, index, { bytesCopied });
}

export function advanceFileImport(state, fileId) {
  requireState(state);
  const index = requireFileIndex(state, fileId);
  const file = state.files[index];

  if (file.status === MEDIA_IMPORT_FILE_STATUS.COPYING) {
    if (state.cancelRequested) {
      return withFile(state, index, {
        status: MEDIA_IMPORT_FILE_STATUS.CANCELED,
        failure: null,
      });
    }
    return withFile(state, index, {
      status: MEDIA_IMPORT_FILE_STATUS.ANALYZING,
      bytesCopied: file.sizeBytes === null ? file.bytesCopied : file.sizeBytes,
      failure: null,
    });
  }

  if (file.status === MEDIA_IMPORT_FILE_STATUS.ANALYZING) {
    if (state.cancelRequested) {
      return withFile(state, index, {
        status: MEDIA_IMPORT_FILE_STATUS.CANCELED,
        failure: null,
      });
    }
    return withFile(state, index, {
      status: MEDIA_IMPORT_FILE_STATUS.DONE,
      bytesCopied: file.sizeBytes === null ? file.bytesCopied : file.sizeBytes,
      failure: null,
    });
  }

  throw new MediaImportStateError(
    'INVALID_TRANSITION',
    `${file.status} 상태에서는 다음 단계로 진행할 수 없습니다.`,
    { fileId, from: file.status },
  );
}

export function failFileImport(state, fileId, error, options = {}) {
  requireState(state);
  const index = requireFileIndex(state, fileId);
  const file = state.files[index];
  if (
    file.status === MEDIA_IMPORT_FILE_STATUS.DONE ||
    file.status === MEDIA_IMPORT_FILE_STATUS.CANCELED
  ) {
    throw new MediaImportStateError(
      'INVALID_TRANSITION',
      `${file.status} 상태는 실패로 전환할 수 없습니다.`,
      { fileId, from: file.status, to: MEDIA_IMPORT_FILE_STATUS.FAILED },
    );
  }
  const failure = classifyImportFailure(error, {
    platform: options.platform,
    path: file.path,
  });
  return withFile(state, index, {
    status: MEDIA_IMPORT_FILE_STATUS.FAILED,
    failure,
  });
}

export function retryFileImport(state, fileId) {
  requireState(state);
  if (state.cancelRequested) {
    throw new MediaImportStateError('CANCEL_REQUESTED', '취소 요청 중에는 재시도할 수 없습니다.', {
      fileId,
    });
  }
  const index = requireFileIndex(state, fileId);
  const file = state.files[index];
  if (file.status !== MEDIA_IMPORT_FILE_STATUS.FAILED) {
    throw new MediaImportStateError(
      'INVALID_TRANSITION',
      `${file.status} 상태는 재시도 대상이 아닙니다.`,
      { fileId, from: file.status },
    );
  }
  if (!file.failure || file.failure.retryable !== true) {
    throw new MediaImportStateError('RETRY_NOT_ALLOWED', '재시도할 수 없는 실패입니다.', {
      fileId,
      category: file.failure ? file.failure.category : null,
    });
  }
  return withFile(state, index, {
    status: MEDIA_IMPORT_FILE_STATUS.COPYING,
    bytesCopied: 0,
    attempts: file.attempts + 1,
    failure: null,
  });
}

// ---------------------------------------------------------------------------
// 취소/재개
// ---------------------------------------------------------------------------

export function requestImportCancel(state) {
  requireState(state);
  if (state.cancelRequested) return state;

  const hasCancelable = state.files.some(
    (file) =>
      file.status === MEDIA_IMPORT_FILE_STATUS.PENDING || isActiveStatus(file.status),
  );
  if (!hasCancelable) return state;

  const nextFiles = state.files.map((file) => {
    if (file.status === MEDIA_IMPORT_FILE_STATUS.PENDING) {
      return {
        ...file,
        status: MEDIA_IMPORT_FILE_STATUS.CANCELED,
        bytesCopied: 0,
        failure: null,
      };
    }
    return { ...file };
  });

  return makeState({
    ...state,
    files: nextFiles,
    cancelRequested: true,
  });
}

export function buildResumePlan(state) {
  requireState(state);
  const skipCompletedIds = [];
  const resumeIds = [];
  const retryableFailedIds = [];
  const blockedFailedIds = [];

  for (const file of state.files) {
    if (file.status === MEDIA_IMPORT_FILE_STATUS.DONE) {
      skipCompletedIds.push(file.id);
    } else if (
      file.status === MEDIA_IMPORT_FILE_STATUS.PENDING ||
      file.status === MEDIA_IMPORT_FILE_STATUS.CANCELED
    ) {
      resumeIds.push(file.id);
    } else if (file.status === MEDIA_IMPORT_FILE_STATUS.FAILED) {
      if (file.failure && file.failure.retryable === true) retryableFailedIds.push(file.id);
      else blockedFailedIds.push(file.id);
    }
  }

  return Object.freeze({
    skipCompletedIds: Object.freeze(skipCompletedIds),
    resumeIds: Object.freeze(resumeIds),
    retryableFailedIds: Object.freeze(retryableFailedIds),
    blockedFailedIds: Object.freeze(blockedFailedIds),
    remainingCount: state.files.length - skipCompletedIds.length,
  });
}

export function resumeImport(state) {
  requireState(state);
  const active = state.files.filter((file) => isActiveStatus(file.status));
  if (active.length > 0) {
    throw new MediaImportStateError(
      'IMPORT_ACTIVE',
      '진행 중 파일이 안전 지점에서 멈춘 뒤 재개할 수 있습니다.',
      { activeFileIds: active.map((file) => file.id) },
    );
  }

  const nextFiles = state.files.map((file) => {
    if (file.status === MEDIA_IMPORT_FILE_STATUS.CANCELED) {
      return {
        ...file,
        status: MEDIA_IMPORT_FILE_STATUS.PENDING,
        bytesCopied: 0,
        failure: null,
      };
    }
    return { ...file };
  });

  return makeState({
    ...state,
    files: nextFiles,
    cancelRequested: false,
  });
}

// ---------------------------------------------------------------------------
// 전체 진행률/뷰
// ---------------------------------------------------------------------------

function roundPercent(ratio) {
  const clamped = Math.min(1, Math.max(0, ratio));
  return Math.round(clamped * 10000) / 100;
}

function fileBytesCopied(file) {
  const copied =
    typeof file.bytesCopied === 'number' && Number.isFinite(file.bytesCopied)
      ? Math.max(0, file.bytesCopied)
      : 0;
  if (typeof file.sizeBytes === 'number' && Number.isFinite(file.sizeBytes)) {
    return Math.min(file.sizeBytes, copied);
  }
  return copied;
}

function summarizeCounts(files) {
  const counts = {
    pending: 0,
    copying: 0,
    analyzing: 0,
    done: 0,
    failed: 0,
    canceled: 0,
  };
  for (const file of files) {
    if (Object.prototype.hasOwnProperty.call(counts, file.status)) counts[file.status] += 1;
  }
  return counts;
}

export function computeImportProgress(state) {
  requireState(state);
  const files = state.files;
  const totalFiles = files.length;
  const counts = summarizeCounts(files);
  const activeFiles = counts.copying + counts.analyzing;
  const completedFiles = counts.done;

  if (totalFiles === 0) {
    return Object.freeze({
      basis: 'indeterminate',
      determinate: false,
      indeterminate: true,
      percent: null,
      completedBytes: 0,
      totalBytes: null,
      completedFiles: 0,
      totalFiles: 0,
      activeFiles: 0,
      pendingFiles: 0,
      failedFiles: 0,
      canceledFiles: 0,
    });
  }

  const bytesKnown = files.every(
    (file) =>
      typeof file.sizeBytes === 'number' &&
      Number.isFinite(file.sizeBytes) &&
      file.sizeBytes >= 0,
  );
  const totalBytes = bytesKnown
    ? files.reduce((sum, file) => sum + file.sizeBytes, 0)
    : null;
  const completedBytes = files.reduce((sum, file) => sum + fileBytesCopied(file), 0);

  const common = {
    completedBytes,
    totalBytes,
    completedFiles,
    totalFiles,
    activeFiles,
    pendingFiles: counts.pending,
    failedFiles: counts.failed,
    canceledFiles: counts.canceled,
  };

  if (bytesKnown && totalBytes > 0) {
    return Object.freeze({
      ...common,
      basis: 'bytes',
      determinate: true,
      indeterminate: false,
      percent: roundPercent(completedBytes / totalBytes),
    });
  }

  return Object.freeze({
    ...common,
    basis: 'count',
    determinate: true,
    indeterminate: false,
    percent: roundPercent(completedFiles / totalFiles),
  });
}

function buildFileView(file, cancelRequested) {
  const statusMeta =
    MEDIA_IMPORT_FILE_STATUS_META[file.status] ||
    MEDIA_IMPORT_FILE_STATUS_META[MEDIA_IMPORT_FILE_STATUS.PENDING];
  const failure =
    file.status === MEDIA_IMPORT_FILE_STATUS.FAILED && file.failure
      ? getFailureGuidance(file.failure.category)
      : null;
  const retryable =
    file.status === MEDIA_IMPORT_FILE_STATUS.FAILED &&
    file.failure !== null &&
    file.failure.retryable === true;

  let percent = null;
  let indeterminate = false;
  if (file.status === MEDIA_IMPORT_FILE_STATUS.DONE) {
    percent = 100;
  } else if (file.status === MEDIA_IMPORT_FILE_STATUS.COPYING) {
    if (typeof file.sizeBytes === 'number' && file.sizeBytes > 0) {
      percent = roundPercent(fileBytesCopied(file) / file.sizeBytes);
    } else {
      indeterminate = true;
    }
  } else if (file.status === MEDIA_IMPORT_FILE_STATUS.ANALYZING) {
    indeterminate = true;
  }

  return Object.freeze({
    id: file.id,
    name: file.name,
    status: file.status,
    icon: failure ? failure.icon : statusMeta.icon,
    shortLabel: failure ? failure.shortLabel : statusMeta.shortLabel,
    tone: failure ? failure.tone : statusMeta.tone,
    percent,
    indeterminate,
    retryable,
    canRetry: retryable && !cancelRequested,
    canStart: file.status === MEDIA_IMPORT_FILE_STATUS.PENDING && !cancelRequested,
    failure: failure
      ? Object.freeze({
          category: failure.category,
          retryable: failure.retryable,
          icon: failure.icon,
          shortLabel: failure.shortLabel,
          hint: failure.hint,
          messageKey: failure.messageKey,
          actionKey: failure.actionKey,
          tone: failure.tone,
        })
      : null,
  });
}

export function buildImportView(state) {
  requireState(state);
  const files = state.files;
  const counts = summarizeCounts(files);
  const total = files.length;
  const active = counts.copying + counts.analyzing;
  const progress = computeImportProgress(state);
  const resumePlan = buildResumePlan(state);

  let phase;
  if (total === 0) phase = MEDIA_IMPORT_PHASES.EMPTY;
  else if (counts.done === total) phase = MEDIA_IMPORT_PHASES.COMPLETED;
  else if (active > 0) {
    phase = state.cancelRequested ? MEDIA_IMPORT_PHASES.CANCELING : MEDIA_IMPORT_PHASES.RUNNING;
  } else if (counts.failed > 0) phase = MEDIA_IMPORT_PHASES.NEEDS_ATTENTION;
  else if (counts.canceled > 0 && counts.pending === 0) phase = MEDIA_IMPORT_PHASES.CANCELED;
  else if (counts.pending > 0) phase = MEDIA_IMPORT_PHASES.READY;
  else phase = MEDIA_IMPORT_PHASES.CANCELED;

  const fileViews = files.map((file) => buildFileView(file, state.cancelRequested));
  const retryableFailedIds = resumePlan.retryableFailedIds;

  const actions = Object.freeze({
    canCancel: !state.cancelRequested && (counts.pending > 0 || active > 0),
    canResume: active === 0 && (counts.canceled > 0 || state.cancelRequested),
    canRetry: !state.cancelRequested && retryableFailedIds.length > 0,
    retryableFailedIds,
    blockedFailedIds: resumePlan.blockedFailedIds,
  });

  return Object.freeze({
    phase,
    cancelRequested: state.cancelRequested,
    progress,
    summary: Object.freeze({
      total,
      pending: counts.pending,
      active,
      done: counts.done,
      failed: counts.failed,
      canceled: counts.canceled,
    }),
    files: Object.freeze(fileViews),
    actions,
    resumePlan,
  });
}

// ---------------------------------------------------------------------------
// AI/API 레시피
// ---------------------------------------------------------------------------

export function applyImportCommand(state, command, options = {}) {
  requireState(state);
  if (!isPlainObject(command) || typeof command.op !== 'string') {
    throw new MediaImportStateError('INVALID_COMMAND', '가져오기 명령은 op 문자열이 필요합니다.');
  }
  switch (command.op) {
    case 'start':
      return startFileImport(state, command.fileId, options);
    case 'progress':
      return updateFileImportProgress(state, command.fileId, command.copiedBytes);
    case 'safePoint':
      return markImportSafePoint(state, command.fileId, {
        copiedBytes: command.copiedBytes,
      });
    case 'advance':
      return advanceFileImport(state, command.fileId);
    case 'fail':
      return failFileImport(state, command.fileId, command.error, options);
    case 'retry':
      return retryFileImport(state, command.fileId);
    case 'cancel':
      return requestImportCancel(state);
    case 'resume':
      return resumeImport(state);
    default:
      throw new MediaImportStateError('UNKNOWN_COMMAND', `알 수 없는 명령: ${command.op}`, {
        op: command.op,
      });
  }
}

export function runImportRecipe(input, commands, options = {}) {
  if (!Array.isArray(commands)) {
    throw new MediaImportStateError('INVALID_RECIPE', '레시피 명령 목록은 배열이어야 합니다.');
  }
  let state = Array.isArray(input) ? createImportState(input, options) : input;
  requireState(state);
  for (const command of commands) {
    state = applyImportCommand(state, command, options);
  }
  return state;
}
