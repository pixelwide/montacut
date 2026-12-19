/**
 * 몬타컷 아카이브 매니페스트 입력 스키마 검증.
 * 의존성 없는 순수 ESM 모듈.
 */

export const KINDS = Object.freeze(['project', 'media', 'proxy', 'render', 'cache']);

export const SHA256_RE = /^[0-9a-fA-F]{64}$/;

export const DEFAULT_CONFIG = Object.freeze({
  allowMissingCache: true,
  sizeTolerance: 0,
  strictSize: false,
  ignoreOrphanPrefixes: Object.freeze(['cache/']),
});

function err(code, message, extra = {}) {
  return { code, message, ...extra };
}

/**
 * 상대 경로 검증. POSIX 스타일 '/' 구분자만 허용한다.
 * @returns {{ok: true, value: string} | {ok: false, code: string, message: string}}
 */
export function validatePath(value, label = '경로') {
  if (typeof value !== 'string') {
    return { ok: false, code: 'INVALID_PATH', message: `${label}는 문자열이어야 합니다.` };
  }
  if (value.length === 0) {
    return { ok: false, code: 'INVALID_PATH', message: `${label}가 비어 있습니다.` };
  }
  if (/[\u0000-\u001f\u007f]/.test(value)) {
    return { ok: false, code: 'INVALID_PATH', message: `${label}에 제어 문자를 사용할 수 없습니다: ${JSON.stringify(value)}` };
  }
  if (value.includes('\\')) {
    return { ok: false, code: 'INVALID_PATH', message: `${label}에 역슬래시를 사용할 수 없습니다(슬래시 '/' 사용): ${value}` };
  }
  if (value.startsWith('/') || /^[A-Za-z]:/.test(value)) {
    return { ok: false, code: 'ABSOLUTE_PATH', message: `${label}는 상대 경로여야 합니다(절대 경로 금지): ${value}` };
  }
  const segments = value.split('/');
  for (const seg of segments) {
    if (seg === '..') {
      return { ok: false, code: 'PARENT_ESCAPE', message: `${label}에 상위 디렉토리 탈출(..)이 있습니다: ${value}` };
    }
    if (seg === '.') {
      return { ok: false, code: 'INVALID_PATH', message: `${label}에 현재 디렉토리 표기(.)를 사용할 수 없습니다: ${value}` };
    }
    if (seg === '') {
      return { ok: false, code: 'INVALID_PATH', message: `${label}에 빈 경로 구간이 있습니다(앞/뒤/연속 슬래시 금지): ${value}` };
    }
  }
  return { ok: true, value };
}

function validateSha256(value, label, errors, extra) {
  if (typeof value !== 'string' || !SHA256_RE.test(value)) {
    errors.push(err(
      'INVALID_SHA256',
      `${label}: sha256은 64자리 16진수 문자열이어야 합니다.`,
      extra,
    ));
    return false;
  }
  return true;
}

function validateSize(value, label, errors, extra) {
  if (!Number.isSafeInteger(value) || value < 0) {
    errors.push(err(
      'INVALID_SIZE',
      `${label}: 크기(size)는 0 이상의 정수(바이트)여야 합니다.`,
      extra,
    ));
    return false;
  }
  return true;
}

/**
 * 매니페스트 항목 배열 검증.
 * @returns {Array<{code: string, message: string, path?: string, index?: number, field?: string}>}
 */
export function validateManifest(manifest) {
  const errors = [];
  if (!Array.isArray(manifest)) {
    errors.push(err('INVALID_MANIFEST', '매니페스트는 항목 배열이어야 합니다.'));
    return errors;
  }
  const seen = new Map();
  for (let index = 0; index < manifest.length; index += 1) {
    const entry = manifest[index];
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push(err('INVALID_ENTRY', `매니페스트 ${index}번 항목은 객체여야 합니다.`, { index }));
      continue;
    }
    const pathResult = validatePath(entry.path, `매니페스트 ${index}번 항목의 경로`);
    let entryPath;
    if (pathResult.ok) {
      entryPath = pathResult.value;
      if (seen.has(entryPath)) {
        errors.push(err(
          'DUPLICATE_PATH',
          `매니페스트에 중복 경로가 있습니다: ${entryPath} (${seen.get(entryPath)}번, ${index}번 항목)`,
          { path: entryPath, index },
        ));
      } else {
        seen.set(entryPath, index);
      }
    } else {
      errors.push(err(pathResult.code, pathResult.message, {
        path: typeof entry.path === 'string' ? entry.path : undefined,
        index,
        field: 'path',
      }));
    }
    const label = entryPath !== undefined ? `매니페스트 항목 ${entryPath}` : `매니페스트 ${index}번 항목`;

    if (!KINDS.includes(entry.kind)) {
      errors.push(err(
        'INVALID_KIND',
        `${label}: 종류(kind)는 ${KINDS.join('/')} 중 하나여야 합니다. (받음: ${JSON.stringify(entry.kind)})`,
        { path: entryPath, index, field: 'kind' },
      ));
    }
    validateSize(entry.size, label, errors, { path: entryPath, index, field: 'size' });
    validateSha256(entry.sha256, label, errors, { path: entryPath, index, field: 'sha256' });

    if (!Array.isArray(entry.refs)) {
      errors.push(err(
        'INVALID_REFS',
        `${label}: 참조 목록(refs)은 배열이어야 합니다.`,
        { path: entryPath, index, field: 'refs' },
      ));
    } else {
      for (let refIndex = 0; refIndex < entry.refs.length; refIndex += 1) {
        const refResult = validatePath(entry.refs[refIndex], `${label}의 참조 경로(${refIndex}번)`);
        if (!refResult.ok) {
          errors.push(err(refResult.code, refResult.message, {
            path: entryPath,
            index,
            field: `refs[${refIndex}]`,
          }));
        }
      }
    }

    if (typeof entry.required !== 'boolean') {
      errors.push(err(
        'INVALID_REQUIRED',
        `${label}: 필수 여부(required)는 불리언이어야 합니다.`,
        { path: entryPath, index, field: 'required' },
      ));
    }
  }
  return errors;
}

/**
 * 실제 파일 스냅샷 배열 검증.
 */
export function validateSnapshots(snapshots) {
  const errors = [];
  if (!Array.isArray(snapshots)) {
    errors.push(err('INVALID_SNAPSHOTS', '파일 스냅샷은 배열이어야 합니다.'));
    return errors;
  }
  const seen = new Map();
  for (let index = 0; index < snapshots.length; index += 1) {
    const snap = snapshots[index];
    if (snap === null || typeof snap !== 'object' || Array.isArray(snap)) {
      errors.push(err('INVALID_SNAPSHOT', `스냅샷 ${index}번 항목은 객체여야 합니다.`, { index }));
      continue;
    }
    const pathResult = validatePath(snap.path, `스냅샷 ${index}번 항목의 경로`);
    let snapPath;
    if (pathResult.ok) {
      snapPath = pathResult.value;
      if (seen.has(snapPath)) {
        errors.push(err(
          'DUPLICATE_SNAPSHOT_PATH',
          `스냅샷에 중복 경로가 있습니다: ${snapPath} (${seen.get(snapPath)}번, ${index}번 항목)`,
          { path: snapPath, index },
        ));
      } else {
        seen.set(snapPath, index);
      }
    } else {
      errors.push(err(pathResult.code, pathResult.message, {
        path: typeof snap.path === 'string' ? snap.path : undefined,
        index,
        field: 'path',
      }));
    }
    const label = snapPath !== undefined ? `스냅샷 항목 ${snapPath}` : `스냅샷 ${index}번 항목`;
    validateSize(snap.size, label, errors, { path: snapPath, index, field: 'size' });
    validateSha256(snap.sha256, label, errors, { path: snapPath, index, field: 'sha256' });
  }
  return errors;
}

/**
 * 설정 검증 및 기본값 병합.
 */
export function validateConfig(config) {
  const errors = [];
  const normalized = {
    allowMissingCache: DEFAULT_CONFIG.allowMissingCache,
    sizeTolerance: DEFAULT_CONFIG.sizeTolerance,
    strictSize: DEFAULT_CONFIG.strictSize,
    ignoreOrphanPrefixes: [...DEFAULT_CONFIG.ignoreOrphanPrefixes],
  };
  if (config === undefined) {
    return { errors, config: normalized };
  }
  if (config === null || typeof config !== 'object' || Array.isArray(config)) {
    errors.push(err('INVALID_CONFIG', '설정(config)은 객체여야 합니다.'));
    return { errors, config: normalized };
  }
  if (config.allowMissingCache !== undefined) {
    if (typeof config.allowMissingCache !== 'boolean') {
      errors.push(err('INVALID_CONFIG', '설정 allowMissingCache는 불리언이어야 합니다.', { field: 'config.allowMissingCache' }));
    } else {
      normalized.allowMissingCache = config.allowMissingCache;
    }
  }
  if (config.sizeTolerance !== undefined) {
    if (!Number.isSafeInteger(config.sizeTolerance) || config.sizeTolerance < 0) {
      errors.push(err('INVALID_CONFIG', '설정 sizeTolerance는 0 이상의 정수(바이트)여야 합니다.', { field: 'config.sizeTolerance' }));
    } else {
      normalized.sizeTolerance = config.sizeTolerance;
    }
  }
  if (config.strictSize !== undefined) {
    if (typeof config.strictSize !== 'boolean') {
      errors.push(err('INVALID_CONFIG', '설정 strictSize는 불리언이어야 합니다.', { field: 'config.strictSize' }));
    } else {
      normalized.strictSize = config.strictSize;
    }
  }
  if (config.ignoreOrphanPrefixes !== undefined) {
    if (!Array.isArray(config.ignoreOrphanPrefixes)) {
      errors.push(err('INVALID_CONFIG', '설정 ignoreOrphanPrefixes는 문자열 배열이어야 합니다.', { field: 'config.ignoreOrphanPrefixes' }));
    } else if (config.ignoreOrphanPrefixes.some((p) => typeof p !== 'string' || p.length === 0)) {
      errors.push(err('INVALID_CONFIG', '설정 ignoreOrphanPrefixes의 각 항목은 비어 있지 않은 문자열이어야 합니다.', { field: 'config.ignoreOrphanPrefixes' }));
    } else {
      normalized.ignoreOrphanPrefixes = [...config.ignoreOrphanPrefixes];
    }
  }
  return { errors, config: normalized };
}

/**
 * 전체 입력({manifest, snapshots, config}) 검증.
 * @returns {{ok: boolean, errors: Array<object>, manifest: any, snapshots: any, config: object}}
 */
export function validateInput(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    const errors = [err('INVALID_INPUT', '입력은 {manifest, snapshots, config} 형태의 객체여야 합니다.')];
    return { ok: false, errors, manifest: input?.manifest, snapshots: input?.snapshots, config: { ...DEFAULT_CONFIG, ignoreOrphanPrefixes: [...DEFAULT_CONFIG.ignoreOrphanPrefixes] } };
  }
  const manifestErrors = validateManifest(input.manifest);
  const snapshotErrors = validateSnapshots(input.snapshots);
  const { errors: configErrors, config } = validateConfig(input.config);
  const errors = [...manifestErrors, ...snapshotErrors, ...configErrors];
  return {
    ok: errors.length === 0,
    errors,
    manifest: input.manifest,
    snapshots: input.snapshots,
    config,
  };
}
