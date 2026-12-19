/**
 * 플랫폼 경계.
 * 2026-12-18 사장님 확정: 개발 기준은 맥(macOS)이다.
 * 경로 정규화·단축키 표기·파일 선택 라벨 등 플랫폼 의존 값은 이 파일 밖으로 새지 않는다.
 * Windows/Linux 어댑터는 지금 구현하지 않으며, 필요 시 PLATFORM_RULES에 추가한다.
 */
import { ImportCtaError } from './errors.mjs';

export const SUPPORTED_PLATFORMS = Object.freeze(['darwin']);

export const MAC_ONLY_FEATURES = Object.freeze([
  Object.freeze({
    id: 'finder-drop',
    label: 'Finder 드래그앤드롭',
    detail: 'Finder에서 파일을 끌어다 놓는 흐름을 기준으로 안내 문구를 표시한다.',
  }),
  Object.freeze({
    id: 'file-picker-sheet',
    label: 'macOS 파일 선택 시트',
    detail: '파일 선택 CTA는 macOS 파일 선택 시트를 연다.',
  }),
  Object.freeze({
    id: 'modifier-shortcut',
    label: 'macOS 단축키 표기',
    detail: '파일 선택 단축키를 ⌘O처럼 macOS 수정자 기호로 표시한다.',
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
    filePickerShortcut: 'Mod+O',
    filePickerShortcutDisplay: '⌘O',
    pickerLabel: '파일 선택',
  }),
});

const MAC_MODIFIER_SYMBOLS = Object.freeze({
  Mod: '⌘',
  Shift: '⇧',
  Alt: '⌥',
  Ctrl: '⌃',
});

export class UnsupportedPlatformError extends ImportCtaError {
  constructor(platform) {
    super('UNSUPPORTED_PLATFORM', `unsupported platform: ${String(platform)}`, { platform });
    this.name = 'UnsupportedPlatformError';
  }
}

function requireNonEmptyString(value, label) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ImportCtaError('INVALID_INPUT', `${label} must be a non-empty string`);
  }
  return value;
}

function formatShortcutForRule(shortcut, rule) {
  const tokens = requireNonEmptyString(shortcut, 'shortcut')
    .split('+')
    .map((token) => token.trim())
    .filter(Boolean);
  if (tokens.length === 0) {
    throw new ImportCtaError('INVALID_INPUT', 'shortcut must contain at least one token');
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
    filePickerShortcut: rule.filePickerShortcut,
    filePickerShortcutDisplay: rule.filePickerShortcutDisplay,
    pickerLabel: rule.pickerLabel,
    formatShortcut(shortcut) {
      return formatShortcutForRule(shortcut, rule);
    },
    normalizePath(path) {
      return normalizePathForRule(path, rule);
    },
    pathKey(path) {
      return pathKeyForRule(path, rule);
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
