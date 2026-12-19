// export-snapshot-edit-lock/platform.mjs
// 플랫폼 경계(2026-12-18 원칙): 개발 기준은 맥(darwin).
// 경로 구분자·인코더·단축키 차이는 모두 이 파일의 교체 가능한 어댑터 뒤에 둔다.
// Windows/Linux 빌드·테스트는 지금 하지 않는다(순수 어댑터만 준비).

import { EXPORT_SNAPSHOT_ERROR_CODES } from './constants.mjs';
import { failExportSnapshot } from './errors.mjs';

export const EXPORT_SNAPSHOT_PLATFORM = Object.freeze({
  target: 'darwin',
  pathStyle: 'posix',
  pathSeparator: '/',
  pathBoundary: 'createExportSnapshotPathAdapter',
  encoderBoundary: 'createExportSnapshotEncoderAdapter',
  shortcutBoundary: 'createExportSnapshotShortcutAdapter',
  buildTargets: Object.freeze(['darwin']),
  windowsLinuxBuildTest: false,
});

// 맥 전용으로 표시·목록화하는 부분.
export const EXPORT_SNAPSHOT_MAC_ONLY = Object.freeze([
  '기본 경로 어댑터: posix (/ 구분자, /Volumes/<name> 외장 볼륨 경로)',
  '기본 인코더 어댑터: h264_videotoolbox (macOS VideoToolbox H.264)',
  '기본 단축키 어댑터: Command(⌘) 표기 및 ⌘E / ⇧⌘D 바인딩',
  '기본 빌드/테스트 대상: darwin (Windows/Linux 빌드·테스트는 범위 밖)',
]);

export const EXPORT_SNAPSHOT_PATH_STYLES = Object.freeze({
  POSIX: 'posix',
  WIN32: 'win32',
});

export const EXPORT_SNAPSHOT_ENCODER_PROFILES = Object.freeze({
  macos: Object.freeze({
    profile: 'macos',
    container: 'mp4',
    codec: 'h264_videotoolbox',
    hardwareAccelerated: true,
    label: 'macOS VideoToolbox H.264',
    macOnly: true,
  }),
  neutral: Object.freeze({
    profile: 'neutral',
    container: 'mp4',
    codec: 'libx264',
    hardwareAccelerated: false,
    label: 'Software H.264 (neutral)',
    macOnly: false,
  }),
});

export const EXPORT_SNAPSHOT_SHORTCUT_PROFILES = Object.freeze({
  macos: Object.freeze({
    profile: 'macos',
    modifier: 'Cmd',
    macOnly: true,
    keys: Object.freeze({
      startExport: 'Cmd+E',
      cancelExport: 'Escape',
      showDiff: 'Cmd+Shift+D',
    }),
    labels: Object.freeze({
      startExport: '⌘E',
      cancelExport: 'Esc',
      showDiff: '⇧⌘D',
    }),
  }),
  neutral: Object.freeze({
    profile: 'neutral',
    modifier: 'Ctrl',
    macOnly: false,
    keys: Object.freeze({
      startExport: 'Ctrl+E',
      cancelExport: 'Escape',
      showDiff: 'Ctrl+Shift+D',
    }),
    labels: Object.freeze({
      startExport: 'Ctrl+E',
      cancelExport: 'Esc',
      showDiff: 'Ctrl+Shift+D',
    }),
  }),
});

function normalizeSegments(rawSegments, absolute) {
  const stack = [];
  for (const raw of rawSegments) {
    const seg = String(raw);
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (stack.length > 0 && stack[stack.length - 1] !== '..') {
        stack.pop();
      } else if (!absolute) {
        stack.push('..');
      }
      continue;
    }
    stack.push(seg);
  }
  return stack;
}

function normalizePosix(value) {
  const slashed = value.trim().replace(/\\/g, '/');
  const absolute = slashed.startsWith('/');
  const segments = normalizeSegments(slashed.split('/'), absolute);
  if (absolute) return `/${segments.join('/')}`.replace(/\/+$/, '') || '/';
  return segments.join('/');
}

function normalizeWin32(value) {
  const slashed = value.trim().replace(/\\/g, '/');
  const unc = slashed.startsWith('//');
  const driveMatch = /^([A-Za-z]:)(?:\/|$)/.exec(slashed);
  if (unc) {
    const rest = slashed.replace(/^\/+/, '');
    const segments = normalizeSegments(rest.split('/'), false);
    return `//${segments.join('/')}`.replace(/\/+$/, '') || '//';
  }
  if (driveMatch) {
    const drive = driveMatch[1].toUpperCase();
    const rest = slashed.slice(driveMatch[0].length);
    const segments = normalizeSegments(rest.split('/'), true);
    return `${drive}/${segments.join('/')}`.replace(/\/+$/, '') || `${drive}/`;
  }
  const absolute = slashed.startsWith('/');
  const segments = normalizeSegments(slashed.split('/'), absolute);
  if (absolute) return `/${segments.join('/')}`.replace(/\/+$/, '') || '/';
  return segments.join('/');
}

export function normalizeExportSnapshotPath(value, { pathStyle = EXPORT_SNAPSHOT_PATH_STYLES.POSIX } = {}) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) {
    failExportSnapshot(
      EXPORT_SNAPSHOT_ERROR_CODES.INVALID_OUTPUT_PATH,
      'path must be a non-empty string without NUL',
    );
  }
  if (pathStyle === EXPORT_SNAPSHOT_PATH_STYLES.POSIX) return normalizePosix(value);
  if (pathStyle === EXPORT_SNAPSHOT_PATH_STYLES.WIN32) return normalizeWin32(value);
  failExportSnapshot(
    EXPORT_SNAPSHOT_ERROR_CODES.UNSUPPORTED_PATH_STYLE,
    `unsupported path style: ${String(pathStyle)}`,
  );
}

export function createExportSnapshotPathAdapter(style = EXPORT_SNAPSHOT_PATH_STYLES.POSIX) {
  if (style !== EXPORT_SNAPSHOT_PATH_STYLES.POSIX && style !== EXPORT_SNAPSHOT_PATH_STYLES.WIN32) {
    failExportSnapshot(
      EXPORT_SNAPSHOT_ERROR_CODES.UNSUPPORTED_PATH_STYLE,
      `unsupported path style: ${String(style)}`,
    );
  }
  return {
    style,
    separator: style === EXPORT_SNAPSHOT_PATH_STYLES.WIN32 ? '\\' : '/',
    normalize: (value) => normalizeExportSnapshotPath(value, { pathStyle: style }),
  };
}

export function createExportSnapshotEncoderAdapter(profile = 'macos') {
  const base = EXPORT_SNAPSHOT_ENCODER_PROFILES[profile];
  if (!base) {
    failExportSnapshot(
      EXPORT_SNAPSHOT_ERROR_CODES.UNSUPPORTED_ENCODER_PROFILE,
      `unsupported encoder profile: ${String(profile)}`,
    );
  }
  return {
    ...base,
    forFormat(format) {
      return {
        profile: base.profile,
        format,
        container: base.container,
        codec: base.codec,
        hardwareAccelerated: base.hardwareAccelerated,
        label: base.label,
        macOnly: base.macOnly,
      };
    },
  };
}

export function createExportSnapshotShortcutAdapter(profile = 'macos') {
  const base = EXPORT_SNAPSHOT_SHORTCUT_PROFILES[profile];
  if (!base) {
    failExportSnapshot(
      EXPORT_SNAPSHOT_ERROR_CODES.UNSUPPORTED_SHORTCUT_PROFILE,
      `unsupported shortcut profile: ${String(profile)}`,
    );
  }
  return {
    profile: base.profile,
    modifier: base.modifier,
    macOnly: base.macOnly,
    keys: { ...base.keys },
    labels: { ...base.labels },
  };
}

export function getExportSnapshotPlatformInfo() {
  return {
    platform: { ...EXPORT_SNAPSHOT_PLATFORM, buildTargets: [...EXPORT_SNAPSHOT_PLATFORM.buildTargets] },
    macOnly: [...EXPORT_SNAPSHOT_MAC_ONLY],
  };
}
