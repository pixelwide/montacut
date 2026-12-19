import { RecentRecoveryError } from './errors.mjs';
import { getPlatformAdapter } from './platform.mjs';
import { parseTimestampMs, toIsoString } from './time.mjs';

export const MAX_RECENT_PROJECTS = 10;

export const RECENT_ICONS = Object.freeze({
  RECENT: 'history',
  PROJECT: 'film',
  MISSING: 'file-warning',
  OPEN: 'folder-open',
  REVEAL: 'folder-search',
});

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;
const isPositiveInt = (value) => Number.isInteger(value) && value > 0;

function baseNameOf(value) {
  const normalized = value.normalize('NFC').replace(/\\/g, '/');
  const parts = normalized.split('/');
  return parts[parts.length - 1] ?? '';
}

function normalizeEntry(entry, adapter, index) {
  if (!isObject(entry)) {
    throw new RecentRecoveryError('INVALID_INPUT', `recent entry #${index} must be an object`);
  }
  if (!isNonEmptyString(entry.path)) {
    throw new RecentRecoveryError(
      'INVALID_INPUT',
      `recent entry #${index} path must be a non-empty string`,
    );
  }
  if (entry.exists !== undefined && typeof entry.exists !== 'boolean') {
    throw new RecentRecoveryError(
      'INVALID_INPUT',
      `recent entry #${index} exists must be a boolean`,
    );
  }
  if (entry.missing !== undefined && typeof entry.missing !== 'boolean') {
    throw new RecentRecoveryError(
      'INVALID_INPUT',
      `recent entry #${index} missing must be a boolean`,
    );
  }
  if (entry.name !== undefined && entry.name !== null && typeof entry.name !== 'string') {
    throw new RecentRecoveryError('INVALID_INPUT', `recent entry #${index} name must be a string`);
  }

  const path = adapter.normalizePath(entry.path);
  const pathKey = adapter.pathKey(path);
  const name = isNonEmptyString(entry.name) ? entry.name.trim() : baseNameOf(path) || path;
  const lastOpenedAtMs = parseTimestampMs(
    entry.lastOpenedAt,
    `recent entry #${index} lastOpenedAt`,
  );
  const missing = entry.missing === true || entry.exists === false;
  const id = isNonEmptyString(entry.id) ? entry.id.trim() : pathKey;

  return {
    id,
    name,
    path,
    pathKey,
    lastOpenedAt: toIsoString(lastOpenedAtMs),
    lastOpenedAtMs,
    missing,
    icon: RECENT_ICONS.PROJECT,
    statusIcon: missing ? RECENT_ICONS.MISSING : null,
  };
}

function shouldReplace(existing, candidate) {
  if (candidate.lastOpenedAtMs !== existing.lastOpenedAtMs) {
    return candidate.lastOpenedAtMs > existing.lastOpenedAtMs;
  }
  if (existing.missing !== candidate.missing) return !candidate.missing;
  return false;
}

function compareRecents(a, b) {
  if (b.lastOpenedAtMs !== a.lastOpenedAtMs) return b.lastOpenedAtMs - a.lastOpenedAtMs;
  if (a.name !== b.name) return a.name < b.name ? -1 : 1;
  if (a.pathKey !== b.pathKey) return a.pathKey < b.pathKey ? -1 : 1;
  return 0;
}

/**
 * 최근 프로젝트 목록을 정규화·중복 제거·정렬한다.
 * - 같은 경로(맥 대소문자 무시·NFC 정규화)는 가장 최근 lastOpenedAt 항목 하나만 남긴다.
 * - 없는 파일(exists:false 또는 missing:true)도 제거하지 않고 missing:true로 표시한다.
 * - 정렬은 lastOpenedAt 내림차순, 동률이면 이름·경로 오름차순(결정적).
 */
export function buildRecentProjectList(
  entries,
  { platform = 'darwin', limit = MAX_RECENT_PROJECTS } = {},
) {
  if (!Array.isArray(entries)) {
    throw new RecentRecoveryError('INVALID_INPUT', 'recent entries must be an array');
  }
  if (!isPositiveInt(limit)) {
    throw new RecentRecoveryError('INVALID_INPUT', 'recent limit must be a positive integer');
  }
  const adapter = getPlatformAdapter(platform);
  const byKey = new Map();

  for (let index = 0; index < entries.length; index += 1) {
    const item = normalizeEntry(entries[index], adapter, index);
    const existing = byKey.get(item.pathKey);
    if (!existing || shouldReplace(existing, item)) {
      byKey.set(item.pathKey, item);
    }
  }

  return [...byKey.values()].sort(compareRecents).slice(0, limit);
}

export function recordRecentProject(
  entries,
  project,
  { platform = 'darwin', limit = MAX_RECENT_PROJECTS } = {},
) {
  if (!Array.isArray(entries)) {
    throw new RecentRecoveryError('INVALID_INPUT', 'recent entries must be an array');
  }
  return buildRecentProjectList([...entries, project], { platform, limit });
}
