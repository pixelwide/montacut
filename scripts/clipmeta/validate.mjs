// 클립 메타데이터 검증 및 검색 인덱스 구축

import { normalizeTag, normalizeText, normalizeColorLabel } from './normalize.mjs';

export const ALLOWED_COLOR_LABELS = Object.freeze([
  'none', 'red', 'orange', 'yellow', 'green', 'blue', 'purple',
]);

export const SORT_KEYS = Object.freeze(['name', 'rating', 'shotDate', 'durationSec', 'id']);

export function makeIssue(code, severity, message, extra = {}) {
  return { code, severity, message, ...extra };
}

export function computeVerdict(issues, passCount = 0) {
  let errors = 0;
  let warnings = 0;
  for (const issue of issues) {
    if (issue.severity === 'error') errors += 1;
    else if (issue.severity === 'warning') warnings += 1;
  }
  const status = errors > 0 ? 'error' : warnings > 0 ? 'warning' : 'pass';
  return { status, counts: { pass: passCount, warning: warnings, error: errors } };
}

/**
 * YYYY-MM-DD 형식 및 실제 달력 날짜인지 검증.
 */
export function isValidIsoDate(value) {
  if (typeof value !== 'string') return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * 단일 클립 검증 후 인덱스 항목(정규화 포함)과 이슈를 반환.
 */
export function validateClip(clip, indexPosition = 0) {
  const issues = [];

  if (clip === null || typeof clip !== 'object' || Array.isArray(clip)) {
    issues.push(makeIssue('INVALID_CLIP', 'error', `클립 항목이 객체가 아닙니다 (위치 ${indexPosition}).`, { index: indexPosition }));
    return { entry: null, issues, status: 'error' };
  }

  const rawId = clip.id;
  const idValid = typeof rawId === 'string' && rawId.trim() !== '';
  const id = idValid ? rawId.trim() : null;
  if (!idValid) {
    issues.push(makeIssue('MISSING_ID', 'error', `클립 id가 비어 있거나 문자열이 아닙니다 (위치 ${indexPosition}).`, { index: indexPosition }));
  }

  // 이름
  let name = '';
  if (typeof clip.name !== 'string' || clip.name.trim() === '') {
    issues.push(makeIssue('INVALID_NAME', 'warning', `클립 이름이 비어 있거나 문자열이 아닙니다 (id: ${id ?? '없음'}).`, { clipId: id, field: 'name' }));
  } else {
    name = clip.name.trim();
  }

  // 태그
  const tags = [];
  if (!Array.isArray(clip.tags)) {
    issues.push(makeIssue('INVALID_TAGS', 'warning', `태그가 배열이 아닙니다 (id: ${id ?? '없음'}).`, { clipId: id, field: 'tags' }));
  } else {
    const seen = new Set();
    clip.tags.forEach((raw, tagIndex) => {
      if (typeof raw !== 'string' || normalizeTag(raw) === '') {
        issues.push(makeIssue('EMPTY_TAG', 'warning', `빈 태그가 포함되어 있습니다 (id: ${id ?? '없음'}, 태그 위치 ${tagIndex}).`, { clipId: id, field: 'tags', tagIndex }));
        return;
      }
      const normalized = normalizeTag(raw);
      if (seen.has(normalized)) {
        issues.push(makeIssue('DUPLICATE_TAG', 'warning', `정규화 후 중복된 태그입니다: "${normalized}" (id: ${id ?? '없음'}).`, { clipId: id, field: 'tags', tag: normalized }));
        return;
      }
      seen.add(normalized);
      tags.push(normalized);
    });
  }

  // 평점 (0 이상 5 이하 유한수)
  let rating = null;
  if (typeof clip.rating !== 'number' || !Number.isFinite(clip.rating) || clip.rating < 0 || clip.rating > 5) {
    issues.push(makeIssue('INVALID_RATING', 'error', `평점이 0~5 범위의 숫자가 아닙니다: ${JSON.stringify(clip.rating)} (id: ${id ?? '없음'}).`, { clipId: id, field: 'rating' }));
  } else {
    rating = clip.rating;
  }

  // 색상 라벨
  let colorLabel = 'none';
  if (clip.colorLabel === undefined || clip.colorLabel === null) {
    colorLabel = 'none';
  } else if (typeof clip.colorLabel !== 'string') {
    issues.push(makeIssue('INVALID_COLOR_LABEL', 'warning', `색상 라벨이 문자열이 아닙니다 (id: ${id ?? '없음'}).`, { clipId: id, field: 'colorLabel' }));
  } else {
    const normalizedLabel = normalizeColorLabel(clip.colorLabel);
    if (!ALLOWED_COLOR_LABELS.includes(normalizedLabel)) {
      issues.push(makeIssue('UNKNOWN_COLOR_LABEL', 'warning', `알 수 없는 색상 라벨입니다: "${clip.colorLabel}" (id: ${id ?? '없음'}).`, { clipId: id, field: 'colorLabel' }));
    } else {
      colorLabel = normalizedLabel;
    }
  }

  // 촬영일
  let shotDate = null;
  if (!isValidIsoDate(clip.shotDate)) {
    issues.push(makeIssue('INVALID_DATE', 'error', `촬영일이 올바른 YYYY-MM-DD 날짜가 아닙니다: ${JSON.stringify(clip.shotDate)} (id: ${id ?? '없음'}).`, { clipId: id, field: 'shotDate' }));
  } else {
    shotDate = clip.shotDate;
  }

  // 길이(초)
  let durationSec = null;
  if (typeof clip.durationSec !== 'number' || !Number.isFinite(clip.durationSec) || clip.durationSec < 0) {
    issues.push(makeIssue('INVALID_DURATION', 'error', `길이(초)가 0 이상의 숫자가 아닙니다: ${JSON.stringify(clip.durationSec)} (id: ${id ?? '없음'}).`, { clipId: id, field: 'durationSec' }));
  } else {
    durationSec = clip.durationSec;
  }

  // 사용 여부
  let used = false;
  if (typeof clip.used !== 'boolean') {
    issues.push(makeIssue('INVALID_USED', 'warning', `사용 여부가 불리언이 아닙니다: ${JSON.stringify(clip.used)} (id: ${id ?? '없음'}).`, { clipId: id, field: 'used' }));
  } else {
    used = clip.used;
  }

  if (!idValid) {
    const status = issues.some((i) => i.severity === 'error') ? 'error' : 'warning';
    return { entry: null, issues, status };
  }

  const entry = {
    id,
    name,
    nameNormalized: normalizeText(name),
    tags,
    rating,
    colorLabel,
    shotDate,
    durationSec,
    used,
  };

  const status = issues.some((i) => i.severity === 'error')
    ? 'error'
    : issues.some((i) => i.severity === 'warning')
      ? 'warning'
      : 'pass';

  return { entry, issues, status };
}

/**
 * 클립 목록으로부터 검색 인덱스를 구축한다.
 * 중복 id는 첫 번째 항목만 인덱스에 넣고 오류로 기록한다.
 */
export function buildIndex(clips) {
  const issues = [];
  const entries = [];
  const clipResults = [];
  const seenIds = new Set();

  if (!Array.isArray(clips)) {
    issues.push(makeIssue('INVALID_CLIPS', 'error', '클립 목록이 배열이 아닙니다.'));
    const verdict = computeVerdict(issues, 0);
    return { entries, issues, clipResults, verdict };
  }

  clips.forEach((clip, index) => {
    const result = validateClip(clip, index);
    let { entry, issues: clipIssues, status } = result;

    if (entry && seenIds.has(entry.id)) {
      const dupIssue = makeIssue('DUPLICATE_ID', 'error', `중복된 클립 id입니다: "${entry.id}" (위치 ${index}).`, { clipId: entry.id, field: 'id', index });
      clipIssues = [...clipIssues, dupIssue];
      status = 'error';
      entry = null;
    }

    if (entry) {
      seenIds.add(entry.id);
      entries.push(entry);
    }

    issues.push(...clipIssues);
    clipResults.push({
      clipId: entry ? entry.id : (typeof clip?.id === 'string' ? clip.id.trim() : null),
      index,
      status,
      issues: clipIssues,
    });
  });

  const passCount = clipResults.filter((r) => r.status === 'pass').length;
  const verdict = computeVerdict(issues, passCount);
  return { entries, issues, clipResults, verdict };
}

/**
 * 인덱스 내부 항목 복사 (불변 갱신용).
 */
export function cloneIndex(index) {
  const entries = Array.isArray(index?.entries) ? index.entries : [];
  return {
    entries: entries.map((e) => ({
      ...e,
      tags: Array.isArray(e.tags) ? [...e.tags] : [],
    })),
  };
}
