// 인덱스 갱신(삭제/이름 변경) 및 원본 대비 정합성 검사

import { cloneIndex, makeIssue, computeVerdict, validateClip } from './validate.mjs';
import { normalizeText } from './normalize.mjs';

export function findIndexEntry(index, id) {
  const entries = Array.isArray(index?.entries) ? index.entries : [];
  return entries.find((e) => e.id === id) ?? null;
}

/**
 * 인덱스에서 클립을 제거한다. 없는 id면 경고 이슈를 반환한다.
 */
export function removeClipFromIndex(index, id) {
  const next = cloneIndex(index);
  const before = next.entries.length;
  next.entries = next.entries.filter((e) => e.id !== id);
  const issues = [];
  if (next.entries.length === before) {
    issues.push(makeIssue('INDEX_ENTRY_NOT_FOUND', 'warning', `삭제할 클립 id가 인덱스에 없습니다: "${id}".`, { clipId: id }));
  }
  return { index: next, issues };
}

/**
 * 인덱스에서 클립 이름을 변경한다. 없는 id면 경고, 빈 이름이면 오류.
 */
export function renameClipInIndex(index, id, newName) {
  const next = cloneIndex(index);
  const issues = [];
  const target = next.entries.find((e) => e.id === id);
  if (!target) {
    issues.push(makeIssue('INDEX_ENTRY_NOT_FOUND', 'warning', `이름을 변경할 클립 id가 인덱스에 없습니다: "${id}".`, { clipId: id }));
    return { index: next, issues };
  }
  if (typeof newName !== 'string' || newName.trim() === '') {
    issues.push(makeIssue('INVALID_NAME', 'error', `변경할 이름이 비어 있거나 문자열이 아닙니다 (id: ${id}).`, { clipId: id, field: 'name' }));
    return { index: next, issues };
  }
  target.name = newName.trim();
  target.nameNormalized = normalizeText(target.name);
  return { index: next, issues };
}

const COMPARE_FIELDS = ['name', 'tags', 'rating', 'colorLabel', 'shotDate', 'durationSec', 'used'];

function sameTags(a, b) {
  const x = Array.isArray(a) ? a : [];
  const y = Array.isArray(b) ? b : [];
  if (x.length !== y.length) return false;
  for (let i = 0; i < x.length; i += 1) {
    if (x[i] !== y[i]) return false;
  }
  return true;
}

function fieldEqual(field, a, b) {
  if (field === 'tags') return sameTags(a, b);
  return a === b;
}

/**
 * 인덱스와 원본 클립 목록을 비교하여 오래된 항목 잔존/누락/필드 불일치를 검출한다.
 */
export function checkIndexFreshness(index, clips) {
  const issues = [];
  const indexEntries = Array.isArray(index?.entries) ? index.entries : [];

  // 인덱스 중복 id 검사
  const indexMap = new Map();
  for (const entry of indexEntries) {
    if (indexMap.has(entry.id)) {
      issues.push(makeIssue('DUPLICATE_INDEX_ENTRY', 'error', `인덱스에 중복된 클립 id가 있습니다: "${entry.id}".`, { clipId: entry.id }));
      continue;
    }
    indexMap.set(entry.id, entry);
  }

  // 원본 클립 검증 및 기대 항목 구성
  const sourceMap = new Map();
  const clipResults = Array.isArray(clips) ? clips.map((c, i) => validateClip(c, i)) : [];
  for (const result of clipResults) {
    if (!result.entry) continue;
    if (sourceMap.has(result.entry.id)) continue; // 중복 id는 buildIndex 단계 이슈
    sourceMap.set(result.entry.id, result.entry);
  }

  // 삭제된 클립이 인덱스에 남아 있는 경우
  for (const [id, entry] of indexMap.entries()) {
    if (!sourceMap.has(id)) {
      issues.push(makeIssue('STALE_INDEX_ENTRY', 'error', `삭제된 클립이 인덱스에 남아 있습니다: "${id}" (${entry.name || '이름 없음'}).`, { clipId: id }));
    }
  }

  // 원본에 있으나 인덱스에 없는 경우
  for (const [id] of sourceMap.entries()) {
    if (!indexMap.has(id)) {
      issues.push(makeIssue('MISSING_INDEX_ENTRY', 'error', `원본 클립이 인덱스에 없습니다: "${id}".`, { clipId: id }));
    }
  }

  // 공통 항목 필드 불일치
  for (const [id, source] of sourceMap.entries()) {
    const indexed = indexMap.get(id);
    if (!indexed) continue;
    const staleFields = [];
    for (const field of COMPARE_FIELDS) {
      if (!fieldEqual(field, indexed[field], source[field])) staleFields.push(field);
    }
    // 이름 정규화 캐시도 검사
    if (!staleFields.includes('name') && indexed.nameNormalized !== source.nameNormalized) {
      staleFields.push('nameNormalized');
    }
    if (staleFields.length > 0) {
      issues.push(makeIssue(
        'INDEX_FIELD_MISMATCH',
        'warning',
        `인덱스 항목이 원본과 다릅니다: "${id}" (필드: ${staleFields.join(', ')}).`,
        { clipId: id, fields: staleFields },
      ));
    }
  }

  const verdict = computeVerdict(issues, 0);
  return { issues, verdict, checkedClips: sourceMap.size, checkedEntries: indexMap.size };
}
