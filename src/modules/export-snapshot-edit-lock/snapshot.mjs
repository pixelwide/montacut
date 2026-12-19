// export-snapshot-edit-lock/snapshot.mjs
// 내보내기 시작 시점 프로젝트 스냅샷 캡처: 버전·시작 시각·딥클론·지문·통계.
// 순수 함수(입력 불변). 시각은 호출자가 now로 주입할 수 있다.

import {
  EXPORT_SNAPSHOT_ERROR_CODES,
  EXPORT_SNAPSHOT_VERSION,
  EXPORT_SNAPSHOT_VOLATILE_KEYS,
} from './constants.mjs';
import { failExportSnapshot } from './errors.mjs';
import {
  countExportSnapshotMarkerGroups,
  countExportSnapshotMarkers,
  computeExportSnapshotDurationFrames,
  extractExportSnapshotProjectShape,
  getExportSnapshotProjectId,
  getExportSnapshotProjectRevision,
  isExportSnapshotPlainObject,
} from './project-shape.mjs';

export function resolveExportSnapshotTime(value) {
  let atMs;
  if (value === undefined || value === null) {
    atMs = Date.now();
  } else if (value instanceof Date) {
    atMs = value.getTime();
  } else if (typeof value === 'number') {
    atMs = value;
  } else if (typeof value === 'string') {
    if (!value.trim()) {
      failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_TIME, 'time string must not be empty');
    }
    atMs = Date.parse(value);
  } else {
    failExportSnapshot(
      EXPORT_SNAPSHOT_ERROR_CODES.INVALID_TIME,
      'time must be a Date, epoch milliseconds, or ISO string',
    );
  }
  if (typeof atMs !== 'number' || !Number.isFinite(atMs) || atMs < 0) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_TIME, 'time must be a valid non-negative timestamp');
  }
  return { atMs, iso: new Date(atMs).toISOString() };
}

function cloneExportSnapshotValue(value, seen) {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint') {
      failExportSnapshot(
        EXPORT_SNAPSHOT_ERROR_CODES.INVALID_PROJECT,
        'project must be JSON-serializable (no function/symbol/bigint values)',
      );
    }
    return value;
  }
  if (seen.has(value)) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_PROJECT, 'project must not contain cycles');
  }
  seen.add(value);
  let out;
  if (Array.isArray(value)) {
    out = value.map((item) => cloneExportSnapshotValue(item, seen));
  } else {
    out = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = cloneExportSnapshotValue(item, seen);
    }
  }
  seen.delete(value);
  return out;
}

export function assertExportSnapshotProject(project) {
  if (!isExportSnapshotPlainObject(project)) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_PROJECT, 'project must be a plain object');
  }
  return cloneExportSnapshotProject(project);
}

export function cloneExportSnapshotProject(project) {
  return cloneExportSnapshotValue(project, new Set());
}

export function stripExportSnapshotVolatileKeys(project) {
  if (!isExportSnapshotPlainObject(project)) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_PROJECT, 'project must be a plain object');
  }
  const volatile = new Set(EXPORT_SNAPSHOT_VOLATILE_KEYS);
  const out = {};
  for (const [key, value] of Object.entries(project)) {
    if (volatile.has(key)) continue;
    out[key] = value;
  }
  return out;
}

function canonicalizeExportSnapshotValue(value) {
  if (Array.isArray(value)) return value.map(canonicalizeExportSnapshotValue);
  if (isExportSnapshotPlainObject(value)) {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      const item = value[key];
      if (item === undefined) continue;
      out[key] = canonicalizeExportSnapshotValue(item);
    }
    return out;
  }
  return value;
}

export function stableStringifyExportSnapshot(value) {
  return JSON.stringify(canonicalizeExportSnapshotValue(value));
}

// 안정적 64-bit FNV-1a 지문. 휘발성 키를 제외한 프로젝트 내용만 반영한다.
export function fingerprintExportSnapshotProject(project) {
  const normalized = stripExportSnapshotVolatileKeys(project);
  const text = stableStringifyExportSnapshot(normalized) ?? '';
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= BigInt(text.charCodeAt(i));
    hash = (hash * prime) & mask;
  }
  return `fnv1a64:${hash.toString(16).padStart(16, '0')}`;
}

export function computeExportSnapshotProjectStats(project) {
  const shape = extractExportSnapshotProjectShape(project);
  return {
    clips: shape.clips.length,
    tracks: shape.tracks.length,
    subtitles: shape.subtitles.length,
    assets: shape.assets.length,
    locks: shape.locks.length,
    markers: countExportSnapshotMarkers(shape.markers),
    markerGroups: countExportSnapshotMarkerGroups(shape.markers),
    durationFrames: computeExportSnapshotDurationFrames(shape.clips),
    revision: getExportSnapshotProjectRevision(project),
  };
}

function normalizeExportSnapshotId(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !value.trim()) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_EXPORT_ID, 'exportId must be a non-empty string');
  }
  return value.trim();
}

export function captureExportSnapshot({ project, exportId, now } = {}) {
  const cloned = assertExportSnapshotProject(project);
  const time = resolveExportSnapshotTime(now);
  const projectId = getExportSnapshotProjectId(cloned);
  const explicitId = normalizeExportSnapshotId(exportId);
  const resolvedExportId = explicitId ?? `export-${projectId ?? 'project'}-${time.atMs}`;
  const snapshotId = `snap-${resolvedExportId}`;
  return {
    snapshotVersion: EXPORT_SNAPSHOT_VERSION,
    snapshotId,
    exportId: resolvedExportId,
    startedAt: time.iso,
    startedAtMs: time.atMs,
    projectId,
    projectRevision: getExportSnapshotProjectRevision(cloned),
    fingerprint: fingerprintExportSnapshotProject(cloned),
    stats: computeExportSnapshotProjectStats(cloned),
    project: cloned,
  };
}

function assertNumberField(value, field) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_SNAPSHOT, `${field} must be a non-negative number`);
  }
  return value;
}

export function assertExportSnapshot(snapshot) {
  if (!isExportSnapshotPlainObject(snapshot)) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_SNAPSHOT, 'snapshot must be a plain object');
  }
  if (snapshot.snapshotVersion !== EXPORT_SNAPSHOT_VERSION) {
    failExportSnapshot(
      EXPORT_SNAPSHOT_ERROR_CODES.INVALID_VERSION,
      `snapshotVersion must be ${EXPORT_SNAPSHOT_VERSION}`,
    );
  }
  if (typeof snapshot.snapshotId !== 'string' || !snapshot.snapshotId.trim()) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_SNAPSHOT, 'snapshotId is required');
  }
  if (typeof snapshot.exportId !== 'string' || !snapshot.exportId.trim()) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_SNAPSHOT, 'snapshot.exportId is required');
  }
  if (typeof snapshot.startedAt !== 'string' || !Number.isFinite(Date.parse(snapshot.startedAt))) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_SNAPSHOT, 'snapshot.startedAt must be an ISO time string');
  }
  assertNumberField(snapshot.startedAtMs, 'snapshot.startedAtMs');
  if (snapshot.projectId !== null && typeof snapshot.projectId !== 'string') {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_SNAPSHOT, 'snapshot.projectId must be null or string');
  }
  if (
    snapshot.projectRevision !== null &&
    (typeof snapshot.projectRevision !== 'number' || !Number.isFinite(snapshot.projectRevision))
  ) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_SNAPSHOT, 'snapshot.projectRevision must be null or number');
  }
  if (typeof snapshot.fingerprint !== 'string' || !snapshot.fingerprint) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_SNAPSHOT, 'snapshot.fingerprint is required');
  }
  if (!isExportSnapshotPlainObject(snapshot.stats)) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_SNAPSHOT, 'snapshot.stats must be a plain object');
  }
  for (const key of ['clips', 'tracks', 'subtitles', 'assets', 'locks', 'markers', 'markerGroups', 'durationFrames']) {
    assertNumberField(snapshot.stats[key], `snapshot.stats.${key}`);
  }
  if (!isExportSnapshotPlainObject(snapshot.project)) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_SNAPSHOT, 'snapshot.project must be a plain object');
  }
  return {
    snapshotVersion: snapshot.snapshotVersion,
    snapshotId: snapshot.snapshotId,
    exportId: snapshot.exportId,
    startedAt: snapshot.startedAt,
    startedAtMs: snapshot.startedAtMs,
    projectId: snapshot.projectId,
    projectRevision: snapshot.projectRevision,
    fingerprint: snapshot.fingerprint,
    stats: { ...snapshot.stats },
    project: snapshot.project,
  };
}
