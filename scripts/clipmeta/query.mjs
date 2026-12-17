// 검색 질의 정규화/필터/정렬

import { normalizeTag, normalizeText, normalizeColorLabel } from './normalize.mjs';
import {
  ALLOWED_COLOR_LABELS,
  SORT_KEYS,
  makeIssue,
  computeVerdict,
  isValidIsoDate,
} from './validate.mjs';

function compareStrings(a, b) {
  const x = String(a ?? '');
  const y = String(b ?? '');
  if (x === y) return 0;
  return x < y ? -1 : 1;
}

/**
 * 검색 질의를 정규화하고 질의 자체의 오류/경고를 수집한다.
 */
export function normalizeQuery(rawQuery) {
  const input = rawQuery && typeof rawQuery === 'object' && !Array.isArray(rawQuery) ? rawQuery : {};
  const issues = [];

  if (rawQuery !== undefined && (rawQuery === null || typeof rawQuery !== 'object' || Array.isArray(rawQuery))) {
    issues.push(makeIssue('INVALID_QUERY', 'warning', '검색 질의가 객체가 아닙니다. 빈 질의로 처리합니다.'));
  }

  // 키워드
  let keyword = '';
  if (input.keyword === undefined || input.keyword === null) {
    keyword = '';
  } else if (typeof input.keyword !== 'string') {
    issues.push(makeIssue('INVALID_QUERY_KEYWORD', 'warning', '검색 키워드가 문자열이 아닙니다.', { field: 'keyword' }));
  } else {
    keyword = normalizeText(input.keyword);
  }

  // 태그 AND/OR
  const normalizeQueryTags = (field) => {
    const raw = input[field];
    if (raw === undefined || raw === null) return [];
    if (!Array.isArray(raw)) {
      issues.push(makeIssue('INVALID_QUERY_TAGS', 'warning', `질의 ${field}가 배열이 아닙니다.`, { field }));
      return [];
    }
    const seen = new Set();
    const out = [];
    raw.forEach((tag, i) => {
      const normalized = normalizeTag(tag);
      if (!normalized) {
        issues.push(makeIssue('EMPTY_QUERY_TAG', 'warning', `질의 ${field}에 빈 태그가 있습니다 (위치 ${i}).`, { field, tagIndex: i }));
        return;
      }
      if (seen.has(normalized)) return;
      seen.add(normalized);
      out.push(normalized);
    });
    return out;
  };
  const tagsAll = normalizeQueryTags('tagsAll');
  const tagsAny = normalizeQueryTags('tagsAny');

  // 평점 하한
  let ratingMin = null;
  if (input.ratingMin !== undefined && input.ratingMin !== null) {
    if (typeof input.ratingMin !== 'number' || !Number.isFinite(input.ratingMin) || input.ratingMin < 0 || input.ratingMin > 5) {
      issues.push(makeIssue('INVALID_QUERY_RATING', 'error', `평점 하한이 0~5 범위의 숫자가 아닙니다: ${JSON.stringify(input.ratingMin)}.`, { field: 'ratingMin' }));
    } else {
      ratingMin = input.ratingMin;
    }
  }

  // 색상 라벨
  let colorLabel = null;
  if (input.colorLabel !== undefined && input.colorLabel !== null) {
    if (typeof input.colorLabel !== 'string') {
      issues.push(makeIssue('INVALID_QUERY_COLOR_LABEL', 'warning', '질의 색상 라벨이 문자열이 아닙니다.', { field: 'colorLabel' }));
    } else {
      const normalized = normalizeColorLabel(input.colorLabel);
      if (!ALLOWED_COLOR_LABELS.includes(normalized)) {
        issues.push(makeIssue('UNKNOWN_QUERY_COLOR_LABEL', 'warning', `질의 색상 라벨을 알 수 없습니다: "${input.colorLabel}".`, { field: 'colorLabel' }));
      } else {
        colorLabel = normalized;
      }
    }
  }

  // 기간
  let dateFrom = null;
  let dateTo = null;
  for (const field of ['dateFrom', 'dateTo']) {
    const value = input[field];
    if (value === undefined || value === null) continue;
    if (!isValidIsoDate(value)) {
      issues.push(makeIssue('INVALID_QUERY_DATE', 'error', `질의 ${field}가 올바른 YYYY-MM-DD 날짜가 아닙니다: ${JSON.stringify(value)}.`, { field }));
      continue;
    }
    if (field === 'dateFrom') dateFrom = value;
    else dateTo = value;
  }
  if (dateFrom && dateTo && dateFrom > dateTo) {
    issues.push(makeIssue('INVALID_DATE_RANGE', 'error', `기간 시작일(${dateFrom})이 종료일(${dateTo})보다 늦습니다.`, { field: 'dateRange' }));
    // 잘못된 기간은 필터를 적용하지 않는다.
    dateFrom = null;
    dateTo = null;
  }

  // 미사용만
  let unusedOnly = false;
  if (input.unusedOnly !== undefined && input.unusedOnly !== null) {
    if (typeof input.unusedOnly !== 'boolean') {
      issues.push(makeIssue('INVALID_QUERY_UNUSED', 'warning', 'unusedOnly 값이 불리언이 아닙니다.', { field: 'unusedOnly' }));
    } else {
      unusedOnly = input.unusedOnly;
    }
  }

  // 정렬 키/방향
  let sortBy = 'name';
  if (input.sortBy !== undefined && input.sortBy !== null) {
    if (!SORT_KEYS.includes(input.sortBy)) {
      issues.push(makeIssue('UNKNOWN_SORT_KEY', 'warning', `알 수 없는 정렬 키입니다: ${JSON.stringify(input.sortBy)}. 기본값 name 사용.`, { field: 'sortBy' }));
    } else {
      sortBy = input.sortBy;
    }
  }
  let sortDir = 'asc';
  if (input.sortDir !== undefined && input.sortDir !== null) {
    if (input.sortDir !== 'asc' && input.sortDir !== 'desc') {
      issues.push(makeIssue('UNKNOWN_SORT_DIR', 'warning', `알 수 없는 정렬 방향입니다: ${JSON.stringify(input.sortDir)}. 기본값 asc 사용.`, { field: 'sortDir' }));
    } else {
      sortDir = input.sortDir;
    }
  }

  return {
    query: {
      keyword,
      tagsAll,
      tagsAny,
      ratingMin,
      colorLabel,
      dateFrom,
      dateTo,
      unusedOnly,
      sortBy,
      sortDir,
    },
    issues,
  };
}

export function matchesQuery(entry, query) {
  const nameNorm = entry.nameNormalized ?? normalizeText(entry.name);
  const tags = Array.isArray(entry.tags) ? entry.tags : [];

  if (query.keyword) {
    const keywordHit = nameNorm.includes(query.keyword) || tags.some((tag) => tag.includes(query.keyword));
    if (!keywordHit) return false;
  }

  if (query.tagsAll.length > 0) {
    const tagSet = new Set(tags);
    if (!query.tagsAll.every((tag) => tagSet.has(tag))) return false;
  }

  if (query.tagsAny.length > 0) {
    const tagSet = new Set(tags);
    if (!query.tagsAny.some((tag) => tagSet.has(tag))) return false;
  }

  if (query.ratingMin !== null) {
    if (typeof entry.rating !== 'number' || entry.rating < query.ratingMin) return false;
  }

  if (query.colorLabel !== null) {
    if (entry.colorLabel !== query.colorLabel) return false;
  }

  if (query.dateFrom !== null) {
    if (typeof entry.shotDate !== 'string' || entry.shotDate < query.dateFrom) return false;
  }

  if (query.dateTo !== null) {
    if (typeof entry.shotDate !== 'string' || entry.shotDate > query.dateTo) return false;
  }

  if (query.unusedOnly && entry.used !== false) return false;

  return true;
}

function sortValue(entry, sortBy) {
  switch (sortBy) {
    case 'name':
      return entry.nameNormalized ?? normalizeText(entry.name);
    case 'rating':
      return typeof entry.rating === 'number' ? entry.rating : null;
    case 'shotDate':
      return typeof entry.shotDate === 'string' ? entry.shotDate : null;
    case 'durationSec':
      return typeof entry.durationSec === 'number' ? entry.durationSec : null;
    case 'id':
    default:
      return entry.id;
  }
}

function compareSortValues(sortBy, a, b) {
  if (sortBy === 'rating' || sortBy === 'durationSec') {
    if (a === b) return 0;
    return a < b ? -1 : 1;
  }
  return compareStrings(a, b);
}

/**
 * 필터링 후 안정적으로 정렬한다.
 * null 값은 방향과 무관하게 항상 뒤로 보내고, 동률이면 id 오름차순으로 결정한다.
 */
export function sortEntries(entries, sortBy = 'name', sortDir = 'asc') {
  const dirFactor = sortDir === 'desc' ? -1 : 1;
  return [...entries].sort((a, b) => {
    const va = sortValue(a, sortBy);
    const vb = sortValue(b, sortBy);
    const aNull = va === null || va === undefined;
    const bNull = vb === null || vb === undefined;
    if (aNull && bNull) return compareStrings(a.id, b.id);
    if (aNull) return 1;
    if (bNull) return -1;
    const primary = compareSortValues(sortBy, va, vb);
    if (primary !== 0) return primary * dirFactor;
    return compareStrings(a.id, b.id);
  });
}

/**
 * 인덱스에 검색 질의를 적용한다.
 */
export function searchClips(index, rawQuery) {
  const entries = Array.isArray(index?.entries) ? index.entries : [];
  const { query, issues } = normalizeQuery(rawQuery);
  const matched = entries.filter((entry) => matchesQuery(entry, query));
  const sorted = sortEntries(matched, query.sortBy, query.sortDir);
  const verdict = computeVerdict(issues, sorted.length);
  return {
    query,
    results: sorted,
    issues,
    verdict,
    totalIndexed: entries.length,
  };
}
