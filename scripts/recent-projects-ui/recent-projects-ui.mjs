// 최근 프로젝트·즐겨찾기 목록 순수 모듈 (DOM/저장소 의존 없음)
// 항목 형태: { path: string, favorite: boolean }
// 배열 순서 = 최근 사용 순(앞이 가장 최근). 직렬화도 이 순서를 유지한다.

export const MAX_RECENT_PROJECTS = 20;

/** 경로 문자열 정규화. 비어 있으면 null. */
export function normalizePath(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeEntry(entry) {
  if (typeof entry === 'string') {
    const path = normalizePath(entry);
    return path ? { path, favorite: false } : null;
  }
  if (!entry || typeof entry !== 'object') return null;
  const path = normalizePath(entry.path);
  if (!path) return null;
  return { path, favorite: entry.favorite === true };
}

function cloneEntry(entry) {
  return { path: entry.path, favorite: entry.favorite === true };
}

/** 중복 제거(첫 항목 유지, favorite는 OR 병합) + 최대 개수 제한. */
export function sanitizeRecentProjects(input) {
  const source = Array.isArray(input) ? input : [];
  const byPath = new Map();
  const order = [];
  for (const raw of source) {
    const entry = normalizeEntry(raw);
    if (!entry) continue;
    const existing = byPath.get(entry.path);
    if (existing) {
      existing.favorite = existing.favorite || entry.favorite;
      continue;
    }
    const created = { path: entry.path, favorite: entry.favorite };
    byPath.set(entry.path, created);
    order.push(created);
  }
  return enforceLimit(order);
}

/** 최대 개수 초과 시 뒤쪽(오래된)부터 비즐겨찾기 우선 제거, 없으면 즐겨찾기 제거. */
function enforceLimit(list) {
  const result = list.map(cloneEntry);
  while (result.length > MAX_RECENT_PROJECTS) {
    let removeAt = -1;
    for (let i = result.length - 1; i >= 0; i -= 1) {
      if (!result[i].favorite) {
        removeAt = i;
        break;
      }
    }
    if (removeAt === -1) removeAt = result.length - 1;
    result.splice(removeAt, 1);
  }
  return result;
}

/**
 * 프로젝트 열기 기록 추가.
 * - 빈 경로는 무시하고 기존 목록 복사본을 반환
 * - 중복 경로는 맨 앞으로 이동(즐겨찾기 유지)
 * - 최대 개수 초과 시 오래된 비즐겨찾기부터 제거
 */
export function addRecentProject(list, path) {
  const base = sanitizeRecentProjects(list);
  const normalized = normalizePath(path);
  if (!normalized) return base;
  const existing = base.find((item) => item.path === normalized);
  const moved = {
    path: normalized,
    favorite: existing ? existing.favorite : false,
  };
  const rest = base.filter((item) => item.path !== normalized);
  const next = [moved, ...rest];
  // 새로 연 항목(0번)은 유지하고, 뒤쪽(오래된) 비즐겨찾기부터 제거
  while (next.length > MAX_RECENT_PROJECTS) {
    let removeAt = -1;
    for (let i = next.length - 1; i > 0; i -= 1) {
      if (!next[i].favorite) {
        removeAt = i;
        break;
      }
    }
    if (removeAt === -1) removeAt = next.length - 1;
    next.splice(removeAt, 1);
  }
  return next;
}

/** 즐겨찾기 토글. 없는 경로면 변경 없음. */
export function toggleFavorite(list, path) {
  const base = sanitizeRecentProjects(list);
  const normalized = normalizePath(path);
  if (!normalized) return base;
  return base.map((item) =>
    item.path === normalized ? { path: item.path, favorite: !item.favorite } : item
  );
}

/** 항목 제거. 없는 경로면 변경 없음. */
export function removeRecentProject(list, path) {
  const base = sanitizeRecentProjects(list);
  const normalized = normalizePath(path);
  if (!normalized) return base;
  return base.filter((item) => item.path !== normalized);
}

/** 표시용 정렬: 즐겨찾기 먼저, 각 그룹 내부는 최근순(원래 순서 유지). */
export function sortRecentProjects(list) {
  const base = sanitizeRecentProjects(list);
  const favorites = [];
  const others = [];
  for (const item of base) {
    (item.favorite ? favorites : others).push(item);
  }
  return [...favorites, ...others];
}

/** JSON 직렬화 (최근순 + 즐겨찾기 플래그 유지). */
export function serializeRecentProjects(list) {
  return JSON.stringify(sanitizeRecentProjects(list));
}

/** JSON 역직렬화. 잘못된 데이터는 빈 배열로 폴백. */
export function deserializeRecentProjects(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return sanitizeRecentProjects(parsed);
  } catch {
    return [];
  }
}

/** UI 표시용: 역직렬화 + 정렬을 한 번에. */
export function getVisibleRecentProjects(raw) {
  return sortRecentProjects(deserializeRecentProjects(raw));
}
