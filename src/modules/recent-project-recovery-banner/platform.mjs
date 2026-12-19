/**
 * 플랫폼 경계.
 * 2026-12-18 사장님 확정: 개발 기준은 맥(macOS)이다.
 * 경로 정규화·대소문자·시각 표기·단축키 라벨 등 플랫폼 의존 값은 이 파일 밖으로 새지 않는다.
 * Windows/Linux 어댑터는 지금 구현·테스트하지 않으며, 필요 시 PLATFORM_RULES만 확장한다.
 */
import { RecentRecoveryError } from './errors.mjs';

export const SUPPORTED_PLATFORMS = Object.freeze(['darwin']);

export const MAC_ONLY_FEATURES = Object.freeze([
  Object.freeze({
    id: 'app-support-recents',
    label: 'macOS Application Support 최근 목록',
    detail: '최근 프로젝트 목록은 macOS Application Support 아래 앱 데이터에 저장한다.',
  }),
  Object.freeze({
    id: 'finder-reveal',
    label: 'Finder에서 보기',
    detail: '최근 프로젝트의 없는 파일·폴더를 Finder에서 확인하는 흐름을 맥 기준으로 표시한다.',
  }),
  Object.freeze({
    id: 'file-existence-check',
    label: 'macOS 파일 존재 확인',
    detail: '최근 프로젝트 파일 존재 여부는 macOS 파일 시스템 검사 결과를 exists로 전달한다.',
  }),
  Object.freeze({
    id: 'modifier-shortcut',
    label: 'macOS 단축키 표기',
    detail: '프로젝트 열기 단축키를 ⌘O처럼 macOS 수정자 기호로 표시한다.',
  }),
  Object.freeze({
    id: 'unicode-path-normalize',
    label: 'macOS 파일명 정규화',
    detail: '한글·강세 파일명의 NFD/NFC 차이를 NFC로 통일하고 대소문자를 무시한다.',
  }),
]);

export const PLATFORM_RULES = Object.freeze({
  darwin: Object.freeze({
    platform: 'darwin',
    name: 'macOS',
    baseline: true,
    macOnly: true,
    pathSeparator: '/',
    pathCaseInsensitive: true,
    openProjectShortcut: 'Mod+O',
    openProjectShortcutDisplay: '⌘O',
    missingFileLabel: '파일 없음',
    revealInFinderLabel: 'Finder에서 보기',
  }),
});

const MAC_MODIFIER_SYMBOLS = Object.freeze({
  Mod: '⌘',
  Shift: '⇧',
  Alt: '⌥',
  Ctrl: '⌃',
});

export class UnsupportedPlatformError extends RecentRecoveryError {
  constructor(platform) {
    super('UNSUPPORTED_PLATFORM', `unsupported platform: ${String(platform)}`, { platform });
    this.name = 'UnsupportedPlatformError';
  }
}

function requireNonEmptyString(value, label) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new RecentRecoveryError('INVALID_INPUT', `${label} must be a non-empty string`);
  }
  return value;
}

function formatShortcutForRule(shortcut, rule) {
  const tokens = requireNonEmptyString(shortcut, 'shortcut')
    .split('+')
    .map((token) => token.trim())
    .filter(Boolean);
  if (tokens.length === 0) {
    throw new RecentRecoveryError('INVALID_INPUT', 'shortcut must contain at least one token');
  }
  return tokens
    .map((token) => {
      if (MAC_MODIFIER_SYMBOLS[token]) return MAC_MODIFIER_SYMBOLS[token];
      return token.length === 1 ? token.toUpperCase() : token;
    })
    .join('');
}

function normalizePathForRule(path, rule) {
  requireNonEmptyString(path, 'path');
  let normalized = path.normalize('NFC').replace(/\\/g, rule.pathSeparator);
  normalized = normalized.replace(/\/{2,}/g, '/');
  if (normalized.length > 1 && normalized.endsWith('/')) {
    normalized = normalized.replace(/\/+$/g, '');
  }
  return normalized;
}

function pathKeyForRule(path, rule) {
  const normalized = normalizePathForRule(path, rule);
  return rule.pathCaseInsensitive ? normalized.toLowerCase() : normalized;
}

function formatDateTimeForRule(ms, timeZone) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) {
    throw new RecentRecoveryError('INVALID_INPUT', 'timestamp must be finite epoch milliseconds');
  }
  const options = {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  };
  if (timeZone !== undefined && timeZone !== null) {
    if (typeof timeZone !== 'string' || timeZone.trim().length === 0) {
      throw new RecentRecoveryError('INVALID_INPUT', 'timeZone must be a non-empty string');
    }
    options.timeZone = timeZone;
  }
  let parts;
  try {
    parts = new Intl.DateTimeFormat('ko-KR', options).formatToParts(new Date(ms));
  } catch (error) {
    throw new RecentRecoveryError(
      'INVALID_INPUT',
      `invalid timeZone or timestamp: ${timeZone ?? 'local'}`,
      { cause: error instanceof Error ? error.message : String(error) },
    );
  }
  const map = {};
  for (const part of parts) {
    if (part.type !== 'literal') map[part.type] = part.value;
  }
  const hour = map.hour === '24' ? '00' : map.hour;
  return `${map.year}-${map.month}-${map.day} ${hour}:${map.minute}`;
}

export function createPlatformAdapter(platform = 'darwin') {
  const rule = PLATFORM_RULES[platform];
  if (!rule) throw new UnsupportedPlatformError(platform);

  return Object.freeze({
    platform: rule.platform,
    name: rule.name,
    baseline: rule.baseline,
    macOnly: rule.macOnly,
    macOnlyFeatures: MAC_ONLY_FEATURES,
    pathSeparator: rule.pathSeparator,
    pathCaseInsensitive: rule.pathCaseInsensitive,
    openProjectShortcut: rule.openProjectShortcut,
    openProjectShortcutDisplay: rule.openProjectShortcutDisplay,
    missingFileLabel: rule.missingFileLabel,
    revealInFinderLabel: rule.revealInFinderLabel,
    formatShortcut(shortcut) {
      return formatShortcutForRule(shortcut, rule);
    },
    normalizePath(path) {
      return normalizePathForRule(path, rule);
    },
    pathKey(path) {
      return pathKeyForRule(path, rule);
    },
    formatDateTime(ms, timeZone) {
      return formatDateTimeForRule(ms, timeZone);
    },
  });
}

const adapterCache = new Map();

export function getPlatformAdapter(platform = 'darwin') {
  if (!adapterCache.has(platform)) {
    adapterCache.set(platform, createPlatformAdapter(platform));
  }
  return adapterCache.get(platform);
}
