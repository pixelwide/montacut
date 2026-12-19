// export-snapshot-edit-lock/diff.mjs
// 완료 후(또는 렌더 중) 현재 프로젝트와 시작 시점 스냅샷의 차이 요약.
// 순수 함수: 입력 프로젝트를 변경하지 않고 결정적(deterministic) 요약을 반환한다.

import {
  EXPORT_SNAPSHOT_DIFF_CATEGORIES,
  EXPORT_SNAPSHOT_DIFF_CATEGORY_LABELS,
  EXPORT_SNAPSHOT_ERROR_CODES,
  EXPORT_SNAPSHOT_TEXT,
  EXPORT_SNAPSHOT_VOLATILE_KEYS,
} from './constants.mjs';
import { failExportSnapshot } from './errors.mjs';
import {
  extractExportSnapshotProjectShape,
  getExportSnapshotProjectRevision,
  isExportSnapshotPlainObject,
} from './project-shape.mjs';
import {
  fingerprintExportSnapshotProject,
  stableStringifyExportSnapshot,
} from './snapshot.mjs';

const ENTITY_COLLECTIONS = Object.freeze([
  Object.freeze({ key: 'clips', idFields: Object.freeze(['clip_id', 'id']) }),
  Object.freeze({ key: 'tracks', idFields: Object.freeze(['track_id', 'id']) }),
  Object.freeze({ key: 'subtitles', idFields: Object.freeze(['subtitle_id', 'id']) }),
  Object.freeze({ key: 'assets', idFields: Object.freeze(['asset_id', 'id']) }),
  Object.freeze({ key: 'locks', idFields: Object.freeze(['lock_id', 'id']) }),
]);

const HANDLED_TOP_LEVEL_KEYS = new Set([
  'timeline',
  'clips',
  'tracks',
  'subtitles',
  'assets',
  'media',
  'lock_table',
  'locks',
  'sequence',
  'markers',
  ...EXPORT_SNAPSHOT_VOLATILE_KEYS,
]);

const HANDLED_TIMELINE_KEYS = new Set(['clips', 'tracks', 'subtitles', 'sequence', 'markers']);

const MAX_CHANGED_PATHS = 24;

function entityKey(item, index, idFields) {
  if (isExportSnapshotPlainObject(item)) {
    for (const field of idFields) {
      const value = item[field];
      if (typeof value === 'string' && value.trim()) return value;
      if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    }
  }
  return `#${index}`;
}

function buildEntityMap(list, idFields) {
  const map = new Map();
  const order = [];
  list.forEach((item, index) => {
    const baseKey = entityKey(item, index, idFields);
    let key = baseKey;
    if (map.has(key)) {
      let suffix = 2;
      while (map.has(`${baseKey}#${suffix}`)) suffix += 1;
      key = `${baseKey}#${suffix}`;
    }
    map.set(key, item);
    order.push(key);
  });
  return { map, order };
}

function collectTopLevelChangedFields(before, after) {
  if (!isExportSnapshotPlainObject(before) || !isExportSnapshotPlainObject(after)) {
    return stableStringifyExportSnapshot(before) === stableStringifyExportSnapshot(after) ? [] : ['value'];
  }
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changed = [];
  for (const key of [...keys].sort()) {
    if (stableStringifyExportSnapshot(before[key]) !== stableStringifyExportSnapshot(after[key])) {
      changed.push(key);
    }
  }
  return changed;
}

function diffValuePaths(before, after, base = '', out = []) {
  if (out.length >= MAX_CHANGED_PATHS) return out;
  if (stableStringifyExportSnapshot(before) === stableStringifyExportSnapshot(after)) return out;
  if (isExportSnapshotPlainObject(before) && isExportSnapshotPlainObject(after)) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const key of [...keys].sort()) {
      const path = base ? `${base}.${key}` : key;
      if (!(key in before) || !(key in after)) {
        out.push(path);
        if (out.length >= MAX_CHANGED_PATHS) break;
        continue;
      }
      diffValuePaths(before[key], after[key], path, out);
      if (out.length >= MAX_CHANGED_PATHS) break;
    }
    return out;
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    if (before.length !== after.length) {
      out.push(base || '[]');
      return out;
    }
    for (let i = 0; i < before.length; i += 1) {
      diffValuePaths(before[i], after[i], `${base}[${i}]`, out);
      if (out.length >= MAX_CHANGED_PATHS) break;
    }
    return out;
  }
  out.push(base || 'value');
  return out;
}

function diffEntityCollection(beforeList, afterList, idFields) {
  const before = buildEntityMap(beforeList, idFields);
  const after = buildEntityMap(afterList, idFields);
  const added = [];
  const removed = [];
  const changed = [];
  for (const key of [...after.order].sort()) {
    if (!before.map.has(key)) added.push(key);
  }
  for (const key of [...before.order].sort()) {
    if (!after.map.has(key)) removed.push(key);
  }
  for (const key of [...after.order].sort()) {
    if (!before.map.has(key)) continue;
    const b = before.map.get(key);
    const a = after.map.get(key);
    if (stableStringifyExportSnapshot(b) !== stableStringifyExportSnapshot(a)) {
      changed.push({
        key,
        changedFields: collectTopLevelChangedFields(b, a),
        changedPaths: diffValuePaths(b, a),
      });
    }
  }
  const beforeCommon = before.order.filter((key) => after.map.has(key));
  const afterCommon = after.order.filter((key) => before.map.has(key));
  const reordered =
    beforeCommon.length === afterCommon.length &&
    beforeCommon.some((key, index) => key !== afterCommon[index]);
  return { added, removed, changed, reordered };
}

function structuralChanges(beforeValue, afterValue, category) {
  if (beforeValue === null && afterValue === null) return [];
  const before = beforeValue ?? {};
  const after = afterValue ?? {};
  const paths = diffValuePaths(before, after);
  const label = EXPORT_SNAPSHOT_DIFF_CATEGORY_LABELS[category];
  return paths.map((path) => ({
    category,
    kind: 'changed',
    id: path,
    label: `${label} ${path} 변경`,
    changedFields: [path],
    changedPaths: [path],
  }));
}

function collectOtherChanges(beforeProject, afterProject, beforeShape, afterShape) {
  const changes = [];
  const beforeTop = isExportSnapshotPlainObject(beforeProject) ? beforeProject : {};
  const afterTop = isExportSnapshotPlainObject(afterProject) ? afterProject : {};
  const topKeys = new Set([...Object.keys(beforeTop), ...Object.keys(afterTop)]);
  for (const key of [...topKeys].sort()) {
    if (HANDLED_TOP_LEVEL_KEYS.has(key)) continue;
    const paths = diffValuePaths(beforeTop[key], afterTop[key], key);
    for (const path of paths) {
      changes.push({
        category: 'other',
        kind: 'changed',
        id: path,
        label: `기타 설정 ${path} 변경`,
        changedFields: [path],
        changedPaths: [path],
      });
    }
  }
  const beforeTimeline = beforeShape.timeline;
  const afterTimeline = afterShape.timeline;
  if ((beforeTimeline === null) !== (afterTimeline === null)) {
    changes.push({
      category: 'other',
      kind: 'changed',
      id: 'timeline',
      label: '기타 설정 timeline 변경',
      changedFields: ['timeline'],
      changedPaths: ['timeline'],
    });
  } else if (beforeTimeline !== null && afterTimeline !== null) {
    const timelineKeys = new Set([...Object.keys(beforeTimeline), ...Object.keys(afterTimeline)]);
    for (const key of [...timelineKeys].sort()) {
      if (HANDLED_TIMELINE_KEYS.has(key)) continue;
      const paths = diffValuePaths(beforeTimeline[key], afterTimeline[key], `timeline.${key}`);
      for (const path of paths) {
        changes.push({
          category: 'other',
          kind: 'changed',
          id: path,
          label: `기타 설정 ${path} 변경`,
          changedFields: [path],
          changedPaths: [path],
        });
      }
    }
  }
  return changes;
}

function formatEntitySummary(counts) {
  const parts = [];
  if (counts.added) parts.push(`추가 ${counts.added}`);
  if (counts.removed) parts.push(`삭제 ${counts.removed}`);
  if (counts.changed) parts.push(`변경 ${counts.changed}`);
  if (counts.reordered) parts.push('순서 변경');
  return parts.join(', ');
}

export function summarizeExportSnapshotDiff(beforeProject, afterProject) {
  if (!isExportSnapshotPlainObject(beforeProject) || !isExportSnapshotPlainObject(afterProject)) {
    failExportSnapshot(
      EXPORT_SNAPSHOT_ERROR_CODES.INVALID_DIFF_INPUT,
      'diff inputs must be plain project objects',
    );
  }
  // 입력 불변 검증(복사 없이 읽기만 한다).
  const beforeShape = extractExportSnapshotProjectShape(beforeProject);
  const afterShape = extractExportSnapshotProjectShape(afterProject);
  const counts = {};
  const changes = [];

  for (const { key, idFields } of ENTITY_COLLECTIONS) {
    const label = EXPORT_SNAPSHOT_DIFF_CATEGORY_LABELS[key];
    const entityDiff = diffEntityCollection(beforeShape[key], afterShape[key], idFields);
    counts[key] = {
      added: entityDiff.added.length,
      removed: entityDiff.removed.length,
      changed: entityDiff.changed.length,
      reordered: entityDiff.reordered ? 1 : 0,
    };
    for (const id of entityDiff.added) {
      changes.push({ category: key, kind: 'added', id, label: `${label} ${id} 추가`, changedFields: [], changedPaths: [] });
    }
    for (const id of entityDiff.removed) {
      changes.push({ category: key, kind: 'removed', id, label: `${label} ${id} 삭제`, changedFields: [], changedPaths: [] });
    }
    for (const item of entityDiff.changed) {
      changes.push({
        category: key,
        kind: 'changed',
        id: item.key,
        label: `${label} ${item.key} 변경`,
        changedFields: item.changedFields,
        changedPaths: item.changedPaths,
      });
    }
    if (entityDiff.reordered) {
      changes.push({ category: key, kind: 'reordered', id: null, label: `${label} 순서 변경`, changedFields: [], changedPaths: [] });
    }
  }

  const sequenceChanges = structuralChanges(beforeShape.sequence, afterShape.sequence, 'sequence');
  counts.sequence = { changed: sequenceChanges.length };
  changes.push(...sequenceChanges);

  const markerChanges = structuralChanges(beforeShape.markers, afterShape.markers, 'markers');
  counts.markers = { changed: markerChanges.length };
  changes.push(...markerChanges);

  const otherChanges = collectOtherChanges(beforeProject, afterProject, beforeShape, afterShape);
  counts.other = { changed: otherChanges.length };
  changes.push(...otherChanges);

  const beforeFingerprint = fingerprintExportSnapshotProject(beforeProject);
  const afterFingerprint = fingerprintExportSnapshotProject(afterProject);

  let totalChanges = 0;
  for (const { key } of ENTITY_COLLECTIONS) {
    totalChanges += counts[key].added + counts[key].removed + counts[key].changed + counts[key].reordered;
  }
  totalChanges += counts.sequence.changed + counts.markers.changed + counts.other.changed;

  if (totalChanges === 0 && beforeFingerprint !== afterFingerprint) {
    const fallback = {
      category: 'other',
      kind: 'changed',
      id: 'project',
      label: '기타 설정 project 변경',
      changedFields: ['project'],
      changedPaths: ['project'],
    };
    changes.push(fallback);
    counts.other.changed = 1;
    totalChanges = 1;
  }

  const summaryLines = [];
  for (const category of EXPORT_SNAPSHOT_DIFF_CATEGORIES) {
    const label = EXPORT_SNAPSHOT_DIFF_CATEGORY_LABELS[category];
    const c = counts[category];
    if (category === 'clips' || category === 'tracks' || category === 'subtitles' || category === 'assets' || category === 'locks') {
      const text = formatEntitySummary(c);
      if (text) summaryLines.push(`${label}: ${text}`);
    } else if (c && c.changed > 0) {
      summaryLines.push(`${label}: 변경 ${c.changed}`);
    }
  }
  const summaryText = summaryLines.length > 0 ? summaryLines.join(' · ') : EXPORT_SNAPSHOT_TEXT.noChanges;

  const beforeRevision = getExportSnapshotProjectRevision(beforeProject);
  const afterRevision = getExportSnapshotProjectRevision(afterProject);

  return {
    changed: totalChanges > 0,
    totalChanges,
    counts,
    changes,
    summaryLines,
    summaryText,
    revision: {
      snapshot: beforeRevision,
      current: afterRevision,
      delta:
        beforeRevision !== null && afterRevision !== null ? afterRevision - beforeRevision : null,
    },
    fingerprints: {
      snapshot: beforeFingerprint,
      current: afterFingerprint,
    },
  };
}
