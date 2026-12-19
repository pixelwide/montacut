/**
 * 몬타컷 프로젝트 미디어 상대경로 저장 · 프로젝트 이동 후 재개 UI 준비 모듈
 *
 * - DOM · fs · 네트워크 의존 없는 순수 ESM 모듈.
 * - 실제 파일 이동/삭제/탐색은 하지 않는다. 파일 존재 여부는 호출자가 `exists(path)`로 주입한다.
 * - 플랫폼(경로 구분자 · 볼륨 판정) 차이는 `createMediaPathAdapter` 경계 뒤에 모아 둔다.
 * - 직렬화 가능한 플레인 객체 상태 모델과 AI/CLI용 레시피(`runMediaPathRecipe`)를 제공한다.
 */

export const MEDIA_PATH_STATE_VERSION = 1;

export const MEDIA_PATH_STYLES = Object.freeze({
  POSIX: 'posix',
  WIN32: 'win32',
});

export const RELATIVE_STATUS = Object.freeze({
  OK: 'ok',
  DIFFERENT_VOLUME: 'different-volume',
  NO_PATH: 'no-path',
  PROJECT_NOT_ABSOLUTE: 'project-not-absolute',
});

export const MEDIA_PATH_MODES = Object.freeze({
  RELATIVE: 'relative',
  ABSOLUTE: 'absolute',
});

export const REOPEN_STATUS = Object.freeze({
  RESOLVED: 'resolved',
  MISSING: 'missing',
});

export const RESOLVED_FROM = Object.freeze({
  RELATIVE: 'relative',
  ABSOLUTE_FALLBACK: 'absolute-fallback',
  RELINKED: 'relinked',
});

export const MEDIA_PATH_DISPLAY_STATUS = Object.freeze({
  FOUND_RELATIVE: 'found-relative',
  FOUND_ABSOLUTE_FALLBACK: 'found-absolute-fallback',
  RELINKED: 'relinked',
  MISSING: 'missing',
});

export const MISSING_REASONS = Object.freeze({
  RELATIVE_AND_ABSOLUTE_MISSING: 'RELATIVE_AND_ABSOLUTE_MISSING',
  DIFFERENT_VOLUME_ABSOLUTE_MISSING: 'DIFFERENT_VOLUME_ABSOLUTE_MISSING',
  RELATIVE_MISSING: 'RELATIVE_MISSING',
  ABSOLUTE_MISSING: 'ABSOLUTE_MISSING',
  NO_PATH: 'NO_PATH',
});

export const MISSING_REASON_LABELS = Object.freeze({
  [MISSING_REASONS.RELATIVE_AND_ABSOLUTE_MISSING]:
    '상대경로와 원래 절대경로 모두에서 파일을 찾지 못했습니다.',
  [MISSING_REASONS.DIFFERENT_VOLUME_ABSOLUTE_MISSING]:
    '다른 볼륨이라 상대경로를 만들 수 없고 원래 절대경로에서도 찾지 못했습니다.',
  [MISSING_REASONS.RELATIVE_MISSING]:
    '상대경로에서 파일을 찾지 못했고 대체할 절대경로가 없습니다.',
  [MISSING_REASONS.ABSOLUTE_MISSING]:
    '원래 절대경로에서 파일을 찾지 못했습니다.',
  [MISSING_REASONS.NO_PATH]:
    '미디어 경로 정보가 없습니다.',
});

const DISPLAY_LABELS = Object.freeze({
  [MEDIA_PATH_DISPLAY_STATUS.FOUND_RELATIVE]: '상대경로로 찾음',
  [MEDIA_PATH_DISPLAY_STATUS.FOUND_ABSOLUTE_FALLBACK]: '원래 절대경로로 찾음',
  [MEDIA_PATH_DISPLAY_STATUS.RELINKED]: '재연결됨',
  [MEDIA_PATH_DISPLAY_STATUS.MISSING]: '미디어를 찾을 수 없음',
});

/* ------------------------------------------------------------------ */
/* 플랫폼 경로 어댑터 경계 (macOS 기본 = POSIX)                        */
/* ------------------------------------------------------------------ */

function toSlashes(value) {
  return String(value).trim().replace(/\\/g, '/');
}

function normalizeSegments(rawSegments, absolute) {
  const out = [];
  for (const raw of rawSegments) {
    const seg = raw;
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (out.length > 0 && out[out.length - 1] !== '..') {
        out.pop();
      } else if (!absolute) {
        out.push('..');
      }
      continue;
    }
    out.push(seg);
  }
  return out;
}

function splitNormalized(input, style) {
  const s = toSlashes(input);

  if (style === MEDIA_PATH_STYLES.WIN32) {
    const driveMatch = /^([A-Za-z]):(?:\/(.*))?$/.exec(s);
    if (driveMatch) {
      const letter = driveMatch[1].toUpperCase();
      const rest = driveMatch[2] ?? '';
      return {
        volume: `${letter}:`,
        root: `${letter}:/`,
        absolute: true,
        segments: normalizeSegments(rest.split('/'), true),
      };
    }

    if (s.startsWith('//')) {
      const parts = s.slice(2).split('/').filter(Boolean);
      const server = parts[0] ?? '';
      const share = parts[1] ?? '';
      const root = `//${server}/${share}`;
      return {
        volume: root.toLowerCase(),
        root,
        absolute: true,
        segments: normalizeSegments(parts.slice(2), true),
      };
    }

    if (s.startsWith('/')) {
      return {
        volume: '/',
        root: '/',
        absolute: true,
        segments: normalizeSegments(s.split('/'), true),
      };
    }

    return {
      volume: null,
      root: '',
      absolute: false,
      segments: normalizeSegments(s.split('/'), false),
    };
  }

  // POSIX (macOS 기본). macOS 외장 볼륨은 /Volumes/<name>을 별도 볼륨으로 본다.
  if (s.startsWith('/')) {
    const segments = normalizeSegments(s.split('/'), true);
    if (segments[0] === 'Volumes' && segments.length >= 2) {
      const volume = `/Volumes/${segments[1]}`;
      return {
        volume,
        root: volume,
        absolute: true,
        segments: segments.slice(2),
      };
    }
    return {
      volume: '/',
      root: '/',
      absolute: true,
      segments,
    };
  }

  return {
    volume: null,
    root: '',
    absolute: false,
    segments: normalizeSegments(s.split('/'), false),
  };
}

function joinRootAndSegments(root, segments, style) {
  if (!root) return segments.join('/');
  if (root === '/') return `/${segments.join('/')}`;
  if (style === MEDIA_PATH_STYLES.WIN32 && /^[A-Z]:\/$/.test(root)) {
    return `${root}${segments.join('/')}`;
  }
  if (segments.length === 0) return root;
  return `${root}/${segments.join('/')}`;
}

function normalizeWithStyle(input, style) {
  if (typeof input !== 'string') return '';
  if (input.trim() === '') return '';
  const parsed = splitNormalized(input, style);
  return joinRootAndSegments(parsed.root, parsed.segments, style);
}

function makeAdapter(style) {
  const normalize = (value) => normalizeWithStyle(value, style);

  const parse = (value) => splitNormalized(normalize(value), style);

  const isAbsolute = (value) => {
    if (typeof value !== 'string' || value.trim() === '') return false;
    return splitNormalized(value, style).absolute;
  };

  const volumeOf = (value) => {
    if (typeof value !== 'string' || value.trim() === '') return null;
    const parsed = splitNormalized(value, style);
    return parsed.absolute ? parsed.volume : null;
  };

  const dirname = (value) => {
    const normalized = normalize(value);
    if (!normalized) return '';
    const parsed = splitNormalized(normalized, style);
    if (!parsed.absolute) {
      if (parsed.segments.length <= 1) return '';
      return parsed.segments.slice(0, -1).join('/');
    }
    if (parsed.segments.length === 0) return normalized;
    const parentSegments = parsed.segments.slice(0, -1);
    return joinRootAndSegments(parsed.root, parentSegments, style);
  };

  const basename = (value) => {
    const normalized = normalize(value);
    if (!normalized) return '';
    const parsed = splitNormalized(normalized, style);
    if (parsed.segments.length > 0) {
      return parsed.segments[parsed.segments.length - 1];
    }
    if (!parsed.absolute) return '';
    if (parsed.root === '/') return '';
    const parts = parsed.root.split('/').filter(Boolean);
    return parts[parts.length - 1] ?? '';
  };

  const join = (dir, rel) => {
    const normalizedRel = normalize(rel);
    if (!normalizedRel) return normalize(dir);
    if (isAbsolute(normalizedRel)) return normalizedRel;
    const normalizedDir = normalize(dir);
    if (!normalizedDir) return normalizedRel;
    return normalize(`${normalizedDir}/${normalizedRel}`);
  };

  const toNative = (value) => {
    const normalized = normalize(value);
    if (style !== MEDIA_PATH_STYLES.WIN32) return normalized;
    return normalized.replace(/\//g, '\\');
  };

  return Object.freeze({
    style,
    separator: style === MEDIA_PATH_STYLES.WIN32 ? '\\' : '/',
    normalize,
    parse,
    isAbsolute,
    volumeOf,
    dirname,
    basename,
    join,
    toNative,
  });
}

const POSIX_ADAPTER = makeAdapter(MEDIA_PATH_STYLES.POSIX);
const WIN32_ADAPTER = makeAdapter(MEDIA_PATH_STYLES.WIN32);

export const MEDIA_PATH_ADAPTERS = Object.freeze({
  [MEDIA_PATH_STYLES.POSIX]: POSIX_ADAPTER,
  [MEDIA_PATH_STYLES.WIN32]: WIN32_ADAPTER,
});

export function createMediaPathAdapter(style = MEDIA_PATH_STYLES.POSIX) {
  if (style === MEDIA_PATH_STYLES.POSIX) return POSIX_ADAPTER;
  if (style === MEDIA_PATH_STYLES.WIN32) return WIN32_ADAPTER;
  throw new Error(`UNSUPPORTED_MEDIA_PATH_STYLE: ${style}`);
}

function resolveAdapter({ adapter, pathStyle } = {}) {
  if (adapter) return adapter;
  return createMediaPathAdapter(pathStyle ?? MEDIA_PATH_STYLES.POSIX);
}

export function normalizeProjectMediaPath(value, options = {}) {
  return resolveAdapter(options).normalize(value);
}

export function getProjectMediaVolumeKey(value, options = {}) {
  return resolveAdapter(options).volumeOf(value);
}

export function isAbsoluteProjectMediaPath(value, options = {}) {
  return resolveAdapter(options).isAbsolute(value);
}

export function dirnameProjectMediaPath(value, options = {}) {
  return resolveAdapter(options).dirname(value);
}

export function basenameProjectMediaPath(value, options = {}) {
  return resolveAdapter(options).basename(value);
}

export function joinProjectMediaPath(dir, rel, options = {}) {
  return resolveAdapter(options).join(dir, rel);
}

function resolveProjectDir({ projectFilePath, projectDir, adapter }) {
  if (typeof projectDir === 'string' && projectDir.trim() !== '') {
    return adapter.normalize(projectDir);
  }
  if (typeof projectFilePath === 'string' && projectFilePath.trim() !== '') {
    return adapter.dirname(adapter.normalize(projectFilePath));
  }
  throw new TypeError('projectFilePath 또는 projectDir가 필요합니다.');
}

function resolveProjectFilePath({ projectFilePath, projectDir, adapter }) {
  if (typeof projectFilePath === 'string' && projectFilePath.trim() !== '') {
    return adapter.normalize(projectFilePath);
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* 상대경로 계산                                                       */
/* ------------------------------------------------------------------ */

function relativeBetweenParsed(projectParsed, mediaParsed, caseInsensitive = false) {
  const projectSegs = projectParsed.segments;
  const mediaSegs = mediaParsed.segments;
  let common = 0;
  while (common < projectSegs.length && common < mediaSegs.length) {
    const left = caseInsensitive ? projectSegs[common].toLowerCase() : projectSegs[common];
    const right = caseInsensitive ? mediaSegs[common].toLowerCase() : mediaSegs[common];
    if (left !== right) break;
    common += 1;
  }
  const up = projectSegs.length - common;
  const down = mediaSegs.slice(common);
  const relativeSegments = [];
  for (let i = 0; i < up; i += 1) relativeSegments.push('..');
  for (const seg of down) relativeSegments.push(seg);
  if (relativeSegments.length === 0) return '.';
  return relativeSegments.join('/');
}

/**
 * 프로젝트 파일(폴더) 기준으로 미디어 경로의 상대경로를 계산한다.
 * 같은 볼륨이면 항상 상대경로를 만들고, 볼륨이 다르면 ok:false / DIFFERENT_VOLUME.
 */
export function computeMediaRelativePath({
  projectFilePath,
  projectDir,
  mediaPath,
  adapter,
  pathStyle,
} = {}) {
  const pathAdapter = resolveAdapter({ adapter, pathStyle });
  const resolvedProjectDir = resolveProjectDir({
    projectFilePath,
    projectDir,
    adapter: pathAdapter,
  });

  if (typeof mediaPath !== 'string' || mediaPath.trim() === '') {
    return {
      ok: false,
      relativePath: null,
      reason: RELATIVE_STATUS.NO_PATH,
      relativizable: false,
      pathMode: null,
      mediaPath: null,
      projectDir: resolvedProjectDir,
      mediaVolume: null,
      projectVolume: pathAdapter.volumeOf(resolvedProjectDir),
    };
  }

  const normalizedMedia = pathAdapter.normalize(mediaPath);
  const mediaAbsolute = pathAdapter.isAbsolute(normalizedMedia);
  const projectAbsolute = pathAdapter.isAbsolute(resolvedProjectDir);

  if (!mediaAbsolute) {
    // 이미 상대경로로 저장된 값은 그대로 정규화해 유지한다.
    return {
      ok: true,
      relativePath: normalizedMedia,
      reason: null,
      relativizable: true,
      pathMode: MEDIA_PATH_MODES.RELATIVE,
      mediaPath: normalizedMedia,
      projectDir: resolvedProjectDir,
      mediaVolume: null,
      projectVolume: pathAdapter.volumeOf(resolvedProjectDir),
      alreadyRelative: true,
    };
  }

  if (!projectAbsolute) {
    return {
      ok: false,
      relativePath: null,
      reason: RELATIVE_STATUS.PROJECT_NOT_ABSOLUTE,
      relativizable: false,
      pathMode: MEDIA_PATH_MODES.ABSOLUTE,
      mediaPath: normalizedMedia,
      projectDir: resolvedProjectDir,
      mediaVolume: pathAdapter.volumeOf(normalizedMedia),
      projectVolume: null,
    };
  }

  const projectVolume = pathAdapter.volumeOf(resolvedProjectDir);
  const mediaVolume = pathAdapter.volumeOf(normalizedMedia);
  const volumeComparable = pathAdapter.style === MEDIA_PATH_STYLES.WIN32
    ? String(projectVolume).toLowerCase() === String(mediaVolume).toLowerCase()
    : projectVolume === mediaVolume;

  if (!volumeComparable) {
    return {
      ok: false,
      relativePath: null,
      reason: RELATIVE_STATUS.DIFFERENT_VOLUME,
      relativizable: false,
      pathMode: MEDIA_PATH_MODES.ABSOLUTE,
      mediaPath: normalizedMedia,
      projectDir: resolvedProjectDir,
      mediaVolume,
      projectVolume,
    };
  }

  const projectParsed = pathAdapter.parse(resolvedProjectDir);
  const mediaParsed = pathAdapter.parse(normalizedMedia);
  const relativePath = relativeBetweenParsed(
    projectParsed,
    mediaParsed,
    pathAdapter.style === MEDIA_PATH_STYLES.WIN32,
  );

  return {
    ok: true,
    relativePath,
    reason: null,
    relativizable: true,
    pathMode: MEDIA_PATH_MODES.RELATIVE,
    mediaPath: normalizedMedia,
    projectDir: resolvedProjectDir,
    mediaVolume,
    projectVolume,
  };
}

/* ------------------------------------------------------------------ */
/* 저장 준비                                                           */
/* ------------------------------------------------------------------ */

function prepareMediaRecordInternal(media, projectContext, pathAdapter) {
  const source = media && typeof media === 'object' ? media : {};
  const rawPath = typeof source.path === 'string' ? source.path : '';
  const rawRelative =
    typeof source.relativePath === 'string' && source.relativePath.trim() !== ''
      ? source.relativePath
      : '';
  const rawAbsolute =
    typeof source.savedAbsolutePath === 'string' && source.savedAbsolutePath.trim() !== ''
      ? source.savedAbsolutePath
      : typeof source.absolutePath === 'string' && source.absolutePath.trim() !== ''
        ? source.absolutePath
        : rawPath && pathAdapter.isAbsolute(rawPath)
          ? rawPath
          : '';

  const normalizedRawPath = rawPath ? pathAdapter.normalize(rawPath) : '';
  const normalizedRawRelative = rawRelative ? pathAdapter.normalize(rawRelative) : '';
  const normalizedAbsolute = rawAbsolute ? pathAdapter.normalize(rawAbsolute) : null;

  let relativeResult;
  if (normalizedRawPath && !pathAdapter.isAbsolute(normalizedRawPath)) {
    relativeResult = {
      ok: true,
      relativePath: normalizedRawPath,
      reason: null,
      relativizable: true,
      pathMode: MEDIA_PATH_MODES.RELATIVE,
      alreadyRelative: true,
    };
  } else if (!normalizedAbsolute && normalizedRawRelative) {
    relativeResult = {
      ok: true,
      relativePath: normalizedRawRelative,
      reason: null,
      relativizable: true,
      pathMode: MEDIA_PATH_MODES.RELATIVE,
      alreadyRelative: true,
    };
  } else if (normalizedAbsolute) {
    relativeResult = computeMediaRelativePath({
      ...projectContext,
      mediaPath: normalizedAbsolute,
      adapter: pathAdapter,
    });
  } else {
    relativeResult = {
      ok: false,
      relativePath: null,
      reason: RELATIVE_STATUS.NO_PATH,
      relativizable: false,
      pathMode: null,
    };
  }

  const relativePath = relativeResult.ok ? relativeResult.relativePath : null;
  const relativeStatus = relativeResult.ok
    ? RELATIVE_STATUS.OK
    : relativeResult.reason ?? RELATIVE_STATUS.NO_PATH;
  const pathMode = relativePath
    ? MEDIA_PATH_MODES.RELATIVE
    : normalizedAbsolute
      ? MEDIA_PATH_MODES.ABSOLUTE
      : null;

  const fallbackName =
    normalizedAbsolute || relativePath || normalizedRawPath || '';
  const name =
    typeof source.name === 'string' && source.name.trim() !== ''
      ? source.name
      : pathAdapter.basename(fallbackName);

  return {
    ...source,
    id: source.id ?? null,
    name,
    path: normalizedAbsolute ?? (normalizedRawPath || null),
    savedAbsolutePath: normalizedAbsolute,
    relativePath,
    pathMode,
    relativizable: Boolean(relativePath),
    relativeStatus,
  };
}

/**
 * 미디어 1건을 프로젝트 저장용 레코드로 변환한다(입력 불변).
 */
export function prepareMediaForSave({
  media,
  projectFilePath,
  projectDir,
  adapter,
  pathStyle,
} = {}) {
  const pathAdapter = resolveAdapter({ adapter, pathStyle });
  const resolvedProjectDir = resolveProjectDir({
    projectFilePath,
    projectDir,
    adapter: pathAdapter,
  });
  const projectContext = { projectDir: resolvedProjectDir };
  return prepareMediaRecordInternal(media, projectContext, pathAdapter);
}

/**
 * 프로젝트 전체를 저장용으로 변환한다. 각 미디어에 relativePath/pathMode를 기록한다.
 */
export function buildSavedProject({
  project = {},
  projectFilePath,
  projectDir,
  adapter,
  pathStyle,
} = {}) {
  const pathAdapter = resolveAdapter({ adapter, pathStyle });
  const hasExplicitDir = typeof projectDir === 'string' && projectDir.trim() !== '';
  const hasExplicitFile = typeof projectFilePath === 'string' && projectFilePath.trim() !== '';
  const effectiveProjectFilePath =
    projectFilePath ?? (hasExplicitDir ? undefined : project.projectFilePath);
  const effectiveProjectDir =
    projectDir ?? (hasExplicitFile ? undefined : project.projectDir);
  const resolvedProjectDir = resolveProjectDir({
    projectFilePath: effectiveProjectFilePath,
    projectDir: effectiveProjectDir,
    adapter: pathAdapter,
  });
  const resolvedProjectFilePath = resolveProjectFilePath({
    projectFilePath: effectiveProjectFilePath,
    projectDir: resolvedProjectDir,
    adapter: pathAdapter,
  });
  const mediaList = Array.isArray(project.media) ? project.media : [];
  const projectContext = { projectDir: resolvedProjectDir };

  return {
    ...project,
    projectFilePath: resolvedProjectFilePath ?? project.projectFilePath ?? null,
    projectDir: resolvedProjectDir,
    mediaPathVersion: MEDIA_PATH_STATE_VERSION,
    media: mediaList.map((media) =>
      prepareMediaRecordInternal(media, projectContext, pathAdapter),
    ),
  };
}

/* ------------------------------------------------------------------ */
/* 재개(재오픈) 탐색                                                   */
/* ------------------------------------------------------------------ */

function deriveSavedFields(item, pathAdapter) {
  const source = item && typeof item === 'object' ? item : {};
  const rawPath = typeof source.path === 'string' ? source.path : '';

  let savedAbsolutePath = null;
  if (
    typeof source.savedAbsolutePath === 'string' &&
    source.savedAbsolutePath.trim() !== ''
  ) {
    savedAbsolutePath = pathAdapter.normalize(source.savedAbsolutePath);
  } else if (
    typeof source.absolutePath === 'string' &&
    source.absolutePath.trim() !== ''
  ) {
    savedAbsolutePath = pathAdapter.normalize(source.absolutePath);
  } else if (rawPath && pathAdapter.isAbsolute(rawPath)) {
    savedAbsolutePath = pathAdapter.normalize(rawPath);
  }

  let relativePath = null;
  if (typeof source.relativePath === 'string' && source.relativePath.trim() !== '') {
    relativePath = pathAdapter.normalize(source.relativePath);
    if (pathAdapter.isAbsolute(relativePath)) relativePath = null;
  } else if (rawPath && !pathAdapter.isAbsolute(rawPath)) {
    relativePath = pathAdapter.normalize(rawPath);
  }

  const pathMode =
    relativePath
      ? MEDIA_PATH_MODES.RELATIVE
      : savedAbsolutePath
        ? MEDIA_PATH_MODES.ABSOLUTE
        : null;

  const relativeStatus =
    source.relativeStatus ??
    (relativePath ? RELATIVE_STATUS.OK : RELATIVE_STATUS.NO_PATH);

  const fallbackName = savedAbsolutePath || relativePath || rawPath || '';
  const name =
    typeof source.name === 'string' && source.name.trim() !== ''
      ? source.name
      : pathAdapter.basename(fallbackName);

  return {
    savedAbsolutePath,
    relativePath,
    pathMode,
    relativeStatus,
    name,
  };
}

function classifyMissingReason({ relativePath, savedAbsolutePath, relativeStatus }) {
  if (!relativePath && !savedAbsolutePath) return MISSING_REASONS.NO_PATH;
  if (relativePath && savedAbsolutePath) {
    return relativeStatus === RELATIVE_STATUS.DIFFERENT_VOLUME
      ? MISSING_REASONS.DIFFERENT_VOLUME_ABSOLUTE_MISSING
      : MISSING_REASONS.RELATIVE_AND_ABSOLUTE_MISSING;
  }
  if (relativePath) return MISSING_REASONS.RELATIVE_MISSING;
  if (relativeStatus === RELATIVE_STATUS.DIFFERENT_VOLUME) {
    return MISSING_REASONS.DIFFERENT_VOLUME_ABSOLUTE_MISSING;
  }
  return MISSING_REASONS.ABSOLUTE_MISSING;
}

function buildResolutionDisplay(resolution) {
  if (resolution.status === REOPEN_STATUS.RESOLVED) {
    const displayStatus =
      resolution.resolvedFrom === RESOLVED_FROM.RELATIVE
        ? MEDIA_PATH_DISPLAY_STATUS.FOUND_RELATIVE
        : resolution.resolvedFrom === RESOLVED_FROM.RELINKED
          ? MEDIA_PATH_DISPLAY_STATUS.RELINKED
          : MEDIA_PATH_DISPLAY_STATUS.FOUND_ABSOLUTE_FALLBACK;
    return {
      displayStatus,
      displayLabel: DISPLAY_LABELS[displayStatus],
      reasonLabel: null,
      actions: {
        relink: true,
        reveal: true,
        removeFromProject: false,
      },
    };
  }
  return {
    displayStatus: MEDIA_PATH_DISPLAY_STATUS.MISSING,
    displayLabel: DISPLAY_LABELS[MEDIA_PATH_DISPLAY_STATUS.MISSING],
    reasonLabel: MISSING_REASON_LABELS[resolution.reason] ?? resolution.reason,
    actions: {
      relink: true,
      reveal: false,
      removeFromProject: true,
    },
  };
}

function makeResolution({
  id,
  mediaIndex,
  savedFields,
  status,
  resolvedFrom = null,
  resolvedPath = null,
  attempts = [],
  reason = null,
  relinked = false,
  decision = null,
}) {
  const savedAbsolutePath = savedFields.savedAbsolutePath;
  const resolution = {
    id,
    mediaIndex,
    name: savedFields.name,
    status,
    resolvedFrom,
    resolvedPath,
    savedAbsolutePath,
    relativePath: savedFields.relativePath,
    pathMode: savedFields.pathMode,
    relativeStatus: savedFields.relativeStatus,
    changed: Boolean(
      status === REOPEN_STATUS.RESOLVED &&
        resolvedPath &&
        savedAbsolutePath &&
        resolvedPath !== savedAbsolutePath,
    ),
    relinked,
    decision,
    attempts,
    reason,
  };
  return {
    ...resolution,
    ...buildResolutionDisplay(resolution),
  };
}

/**
 * 미디어 1건을 재개한다. 상대경로 우선 → 실패 시 저장된 절대경로 폴백 → 누락 판정.
 * `exists(path)`는 호출자가 주입하는 순수 존재 판정 함수다.
 */
export function resolveMediaForReopen({
  item,
  projectFilePath,
  projectDir,
  exists,
  adapter,
  pathStyle,
} = {}) {
  const pathAdapter = resolveAdapter({ adapter, pathStyle });
  const resolvedProjectDir = resolveProjectDir({
    projectFilePath,
    projectDir,
    adapter: pathAdapter,
  });
  const hasFile = typeof exists === 'function' ? exists : () => false;
  const source = item && typeof item === 'object' ? item : {};
  const savedFields = deriveSavedFields(source, pathAdapter);
  const id = source.id ?? null;
  const mediaIndex = Number.isInteger(source.mediaIndex) ? source.mediaIndex : null;

  const attempts = [];
  const checkedPaths = new Set();

  const tryCandidate = (sourceName, candidatePath) => {
    if (!candidatePath) return null;
    const key = candidatePath;
    if (checkedPaths.has(key)) return null;
    checkedPaths.add(key);
    const found = Boolean(hasFile(candidatePath));
    attempts.push({ source: sourceName, path: candidatePath, exists: found });
    return found ? candidatePath : null;
  };

  let resolvedPath = null;
  let resolvedFrom = null;

  if (savedFields.relativePath) {
    const relativeCandidate = pathAdapter.join(
      resolvedProjectDir,
      savedFields.relativePath,
    );
    const foundRelative = tryCandidate('relative', relativeCandidate);
    if (foundRelative) {
      resolvedPath = foundRelative;
      resolvedFrom = RESOLVED_FROM.RELATIVE;
    }
  }

  if (!resolvedPath && savedFields.savedAbsolutePath) {
    const foundAbsolute = tryCandidate('absolute', savedFields.savedAbsolutePath);
    if (foundAbsolute) {
      resolvedPath = foundAbsolute;
      resolvedFrom = RESOLVED_FROM.ABSOLUTE_FALLBACK;
    }
  }

  if (resolvedPath) {
    return makeResolution({
      id,
      mediaIndex,
      savedFields,
      status: REOPEN_STATUS.RESOLVED,
      resolvedFrom,
      resolvedPath,
      attempts,
    });
  }

  const reason = classifyMissingReason(savedFields);
  return makeResolution({
    id,
    mediaIndex,
    savedFields,
    status: REOPEN_STATUS.MISSING,
    attempts,
    reason,
  });
}

function summarizeItems(items) {
  let fromRelative = 0;
  let fromAbsoluteFallback = 0;
  let relinked = 0;
  let changedPaths = 0;
  let missing = 0;
  let resolved = 0;

  for (const item of items) {
    if (item.status === REOPEN_STATUS.RESOLVED) {
      resolved += 1;
      if (item.resolvedFrom === RESOLVED_FROM.RELATIVE) fromRelative += 1;
      else if (item.resolvedFrom === RESOLVED_FROM.ABSOLUTE_FALLBACK) {
        fromAbsoluteFallback += 1;
      } else if (item.resolvedFrom === RESOLVED_FROM.RELINKED) relinked += 1;
      if (item.changed) changedPaths += 1;
    } else {
      missing += 1;
    }
  }

  return {
    total: items.length,
    resolved,
    missing,
    fromRelative,
    fromAbsoluteFallback,
    relinked,
    changedPaths,
  };
}

function buildMissingList(items) {
  return items
    .filter((item) => item.status === REOPEN_STATUS.MISSING)
    .map((item) => ({
      id: item.id,
      mediaIndex: item.mediaIndex,
      name: item.name,
      savedAbsolutePath: item.savedAbsolutePath,
      relativePath: item.relativePath,
      reason: item.reason,
      reasonLabel: item.reasonLabel,
      displayStatus: item.displayStatus,
      displayLabel: item.displayLabel,
      attempts: item.attempts.map((attempt) => ({ ...attempt })),
      actions: { ...item.actions },
    }));
}

function buildSession({ projectFilePath, projectDir, project, items, updatedMediaIds, projectDirty }) {
  const missing = buildMissingList(items);
  return {
    version: MEDIA_PATH_STATE_VERSION,
    projectFilePath,
    projectDir,
    project,
    items,
    missing,
    summary: summarizeItems(items),
    projectDirty: Boolean(projectDirty),
    updatedMediaIds: [...updatedMediaIds],
    ui: {
      hasMissing: missing.length > 0,
      allResolved: missing.length === 0,
      missingList: missing,
    },
  };
}

/**
 * 프로젝트를 재개한다. 미디어별 상대경로 우선 탐색 결과, 누락 목록, UI 표시 모델을 만든다.
 * 입력 프로젝트는 변경하지 않는다.
 */
export function reopenProject({
  project = {},
  projectFilePath,
  projectDir,
  exists,
  adapter,
  pathStyle,
} = {}) {
  const pathAdapter = resolveAdapter({ adapter, pathStyle });
  const hasExplicitDir = typeof projectDir === 'string' && projectDir.trim() !== '';
  const hasExplicitFile = typeof projectFilePath === 'string' && projectFilePath.trim() !== '';
  const effectiveProjectFilePath =
    projectFilePath ?? (hasExplicitDir ? undefined : project.projectFilePath);
  const effectiveProjectDir =
    projectDir ?? (hasExplicitFile ? undefined : project.projectDir);
  const resolvedProjectDir = resolveProjectDir({
    projectFilePath: effectiveProjectFilePath,
    projectDir: effectiveProjectDir,
    adapter: pathAdapter,
  });
  const resolvedProjectFilePath = resolveProjectFilePath({
    projectFilePath: effectiveProjectFilePath,
    projectDir: resolvedProjectDir,
    adapter: pathAdapter,
  });
  const mediaList = Array.isArray(project.media) ? project.media : [];

  const items = mediaList.map((media, index) =>
    resolveMediaForReopen({
      item: { ...media, mediaIndex: index },
      projectDir: resolvedProjectDir,
      exists,
      adapter: pathAdapter,
    }),
  );

  const projectCopy = {
    ...project,
    projectFilePath: resolvedProjectFilePath ?? project.projectFilePath ?? null,
    projectDir: resolvedProjectDir,
    media: mediaList.map((media) => ({ ...media })),
  };

  return buildSession({
    projectFilePath: resolvedProjectFilePath,
    projectDir: resolvedProjectDir,
    project: projectCopy,
    items,
    updatedMediaIds: [],
    projectDirty: false,
  });
}

/* ------------------------------------------------------------------ */
/* 재연결 및 프로젝트 반영 여부 선택                                   */
/* ------------------------------------------------------------------ */

function throwWithCode(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/**
 * 재개 세션에서 미디어를 새 경로로 재연결한다.
 * `applyToProject: true`면 프로젝트 저장 레코드(path/relativePath)를 갱신하고,
 * `false`면 이번 세션의 resolvedPath만 바꾸고 프로젝트는 그대로 둔다.
 */
export function relinkInSession(
  session,
  {
    mediaId,
    newPath,
    applyToProject = false,
    exists,
    adapter,
    pathStyle,
  } = {},
) {
  if (!session || typeof session !== 'object' || !Array.isArray(session.items)) {
    throw new TypeError('재개 세션이 필요합니다.');
  }
  if (typeof newPath !== 'string' || newPath.trim() === '') {
    throw new TypeError('newPath가 필요합니다.');
  }

  const itemIndex = session.items.findIndex((item) => item.id === mediaId);
  if (itemIndex < 0) {
    throw throwWithCode(`미디어를 찾을 수 없습니다: ${mediaId}`, 'MEDIA_NOT_FOUND');
  }

  const pathAdapter = resolveAdapter({ adapter, pathStyle });
  const normalizedNewPath = pathAdapter.isAbsolute(newPath)
    ? pathAdapter.normalize(newPath)
    : pathAdapter.join(session.projectDir, newPath);

  if (typeof exists === 'function' && !exists(normalizedNewPath)) {
    throw throwWithCode(
      `재연결 경로에 파일이 없습니다: ${normalizedNewPath}`,
      'RELINK_PATH_NOT_FOUND',
    );
  }

  const relativeResult = computeMediaRelativePath({
    projectDir: session.projectDir,
    mediaPath: normalizedNewPath,
    adapter: pathAdapter,
  });
  const relativePath = relativeResult.ok ? relativeResult.relativePath : null;
  const relativeStatus = relativeResult.ok
    ? RELATIVE_STATUS.OK
    : relativeResult.reason ?? RELATIVE_STATUS.NO_PATH;
  const pathMode = relativePath
    ? MEDIA_PATH_MODES.RELATIVE
    : MEDIA_PATH_MODES.ABSOLUTE;

  const currentItem = session.items[itemIndex];
  const savedFields = applyToProject
    ? {
        name: currentItem.name,
        savedAbsolutePath: normalizedNewPath,
        relativePath,
        pathMode,
        relativeStatus,
      }
    : {
        name: currentItem.name,
        savedAbsolutePath: currentItem.savedAbsolutePath,
        relativePath: currentItem.relativePath,
        pathMode: currentItem.pathMode,
        relativeStatus: currentItem.relativeStatus,
      };

  const attempts = [
    ...currentItem.attempts.map((attempt) => ({ ...attempt })),
    { source: 'relinked', path: normalizedNewPath, exists: true },
  ];

  const updatedItem = makeResolution({
    id: currentItem.id,
    mediaIndex: currentItem.mediaIndex,
    savedFields,
    status: REOPEN_STATUS.RESOLVED,
    resolvedFrom: RESOLVED_FROM.RELINKED,
    resolvedPath: normalizedNewPath,
    attempts,
    relinked: true,
    decision: {
      applyToProject: Boolean(applyToProject),
      newPath: normalizedNewPath,
      relativePath,
      pathMode,
      relativizable: Boolean(relativePath),
      relativeStatus,
    },
  });

  const items = session.items.map((item, index) =>
    index === itemIndex ? updatedItem : item,
  );

  let project = session.project;
  let updatedMediaIds = [...(session.updatedMediaIds ?? [])];
  let projectDirty = Boolean(session.projectDirty);

  if (applyToProject) {
    const media = Array.isArray(session.project?.media)
      ? session.project.media.map((entry) => ({ ...entry }))
      : [];
    const targetIndex = Number.isInteger(currentItem.mediaIndex)
      ? currentItem.mediaIndex
      : media.findIndex((entry) => entry?.id === currentItem.id);

    if (targetIndex >= 0) {
      const existing = media[targetIndex] ?? {};
      media[targetIndex] = {
        ...existing,
        id: existing.id ?? currentItem.id,
        name: existing.name ?? currentItem.name,
        path: normalizedNewPath,
        savedAbsolutePath: normalizedNewPath,
        relativePath,
        pathMode,
        relativizable: Boolean(relativePath),
        relativeStatus,
      };
      project = { ...session.project, media };
      projectDirty = true;
      if (!updatedMediaIds.includes(currentItem.id)) {
        updatedMediaIds.push(currentItem.id);
      }
    }
  }

  return buildSession({
    projectFilePath: session.projectFilePath,
    projectDir: session.projectDir,
    project,
    items,
    updatedMediaIds,
    projectDirty,
  });
}

/**
 * 세션 종료 시 저장할 프로젝트와 변경 요약을 반환한다.
 */
export function finalizeReopenSession(session) {
  if (!session || typeof session !== 'object') {
    throw new TypeError('재개 세션이 필요합니다.');
  }
  return {
    project: session.project,
    projectChanged: Boolean(session.projectDirty),
    updatedMediaIds: [...(session.updatedMediaIds ?? [])],
    missing: session.missing,
    summary: session.summary,
  };
}

/* ------------------------------------------------------------------ */
/* 존재 판정 헬퍼(파일시스템 접근 없음)                                */
/* ------------------------------------------------------------------ */

/**
 * 합성/수집된 경로 목록으로 `exists(path)` 판정 함수를 만든다.
 * macOS 기본 볼륨은 대소문자 무시가 일반적이지만, 옵션으로 명시한다.
 */
export function createMediaFileIndex(paths = [], options = {}) {
  const pathAdapter = resolveAdapter(options);
  const caseInsensitive = Boolean(options.caseInsensitive);
  const index = new Set();

  for (const candidate of Array.isArray(paths) ? paths : []) {
    if (typeof candidate !== 'string' || candidate.trim() === '') continue;
    const normalized = pathAdapter.normalize(candidate);
    index.add(caseInsensitive ? normalized.toLowerCase() : normalized);
  }

  const exists = (candidate) => {
    if (typeof candidate !== 'string' || candidate.trim() === '') return false;
    const normalized = pathAdapter.normalize(candidate);
    return index.has(caseInsensitive ? normalized.toLowerCase() : normalized);
  };
  exists.paths = Object.freeze([...index]);
  return exists;
}

/* ------------------------------------------------------------------ */
/* 직렬화                                                              */
/* ------------------------------------------------------------------ */

export function serializeMediaPathState(state) {
  if (!state || typeof state !== 'object') {
    throw new TypeError('직렬화할 상태가 필요합니다.');
  }
  return JSON.stringify({ ...state, version: MEDIA_PATH_STATE_VERSION });
}

export function deserializeMediaPathState(input) {
  const parsed = typeof input === 'string' ? JSON.parse(input) : input;
  if (!parsed || typeof parsed !== 'object') {
    throw new TypeError('역직렬화할 상태가 필요합니다.');
  }
  if (parsed.version !== MEDIA_PATH_STATE_VERSION) {
    throw throwWithCode(
      `지원하지 않는 상태 버전입니다: ${parsed.version}`,
      'UNSUPPORTED_MEDIA_PATH_VERSION',
    );
  }
  return parsed;
}

/* ------------------------------------------------------------------ */
/* AI/CLI 레시피 (API와 동일한 순수 함수 호출)                         */
/* ------------------------------------------------------------------ */

function recipeExists(recipe, pathAdapter) {
  if (typeof recipe.exists === 'function') return recipe.exists;
  const files = recipe.files ?? recipe.existingPaths ?? [];
  return createMediaFileIndex(files, {
    adapter: pathAdapter,
    caseInsensitive: recipe.caseInsensitive,
  });
}

/**
 * 레시피 액션: relative | prepare-media | save-project | resolve-media |
 * reopen | relink | finalize
 */
export function runMediaPathRecipe(recipe = {}) {
  if (!recipe || typeof recipe !== 'object') {
    throw new TypeError('레시피 객체가 필요합니다.');
  }
  const pathAdapter = resolveAdapter({ pathStyle: recipe.pathStyle });
  const action = recipe.action;

  if (action === 'relative') {
    return computeMediaRelativePath({
      projectFilePath: recipe.projectFilePath,
      projectDir: recipe.projectDir,
      mediaPath: recipe.mediaPath,
      adapter: pathAdapter,
    });
  }

  if (action === 'prepare-media') {
    return prepareMediaForSave({
      media: recipe.media,
      projectFilePath: recipe.projectFilePath,
      projectDir: recipe.projectDir,
      adapter: pathAdapter,
    });
  }

  if (action === 'save-project') {
    return buildSavedProject({
      project: recipe.project,
      projectFilePath: recipe.projectFilePath,
      projectDir: recipe.projectDir,
      adapter: pathAdapter,
    });
  }

  if (action === 'resolve-media') {
    return resolveMediaForReopen({
      item: recipe.item,
      projectFilePath: recipe.projectFilePath,
      projectDir: recipe.projectDir,
      exists: recipeExists(recipe, pathAdapter),
      adapter: pathAdapter,
    });
  }

  if (action === 'reopen') {
    return reopenProject({
      project: recipe.project,
      projectFilePath: recipe.projectFilePath,
      projectDir: recipe.projectDir,
      exists: recipeExists(recipe, pathAdapter),
      adapter: pathAdapter,
    });
  }

  if (action === 'relink') {
    const session = reopenProject({
      project: recipe.project,
      projectFilePath: recipe.projectFilePath,
      projectDir: recipe.projectDir,
      exists: recipeExists(recipe, pathAdapter),
      adapter: pathAdapter,
    });
    return relinkInSession(session, {
      mediaId: recipe.mediaId,
      newPath: recipe.newPath,
      applyToProject: recipe.applyToProject,
      exists: recipe.verifyNewPath ? recipeExists(recipe, pathAdapter) : undefined,
      adapter: pathAdapter,
    });
  }

  if (action === 'finalize') {
    return finalizeReopenSession(recipe.session);
  }

  throw throwWithCode(
    `알 수 없는 레시피 액션입니다: ${action}`,
    'UNKNOWN_MEDIA_PATH_ACTION',
  );
}
