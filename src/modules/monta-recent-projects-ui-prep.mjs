// 몬타컷 최근 프로젝트 목록·고정 UI 순수 모듈 (DOM 비의존)
// 항목: { path, favorite }. 배열 순서 = 최근 열람 순(앞이 최신). 저장 형태는 JSON 배열.
import { existsSync } from 'node:fs';

export const MAX_RECENT_PROJECTS = 20;

// ── 플랫폼 경계 (경로 구분자·대소문자·존재 확인) — 다른 OS 대응 시 이 객체만 교체 ──
export const PLATFORM = {
  id: process.platform,
  caseSensitive: process.platform !== 'darwin' && process.platform !== 'win32',
  normalize(value) {
    const t = typeof value === 'string' ? value.trim() : '';
    if (!t) return null;
    const s = t.replace(/[\\/]+$/, '');
    return s || (t[0] === '\\' ? '\\' : '/');
  },
  key(path) { return PLATFORM.caseSensitive ? path : path.toLowerCase(); },
  basename(path) {
    const parts = path.split(/[\\/]/).filter(Boolean);
    return parts.pop() ?? path;
  },
  exists(path) { return existsSync(path); },
};

function toEntry(raw) {
  if (typeof raw === 'string') raw = { path: raw };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const path = PLATFORM.normalize(raw.path);
  return path ? { path, favorite: raw.favorite === true } : null;
}

/** 최대 개수 초과 시 뒤쪽(오래된) 비고정부터 제거, 없으면 맨 뒤 제거. protectFirst면 0번 보존. */
function enforceLimit(items, protectFirst = false) {
  const out = items.map((i) => ({ ...i }));
  while (out.length > MAX_RECENT_PROJECTS) {
    const stop = protectFirst ? 1 : 0;
    let at = out.length - 1;
    while (at >= stop && out[at].favorite) at -= 1;
    out.splice(at < stop ? out.length - 1 : at, 1);
  }
  return out;
}
/** 경로 정규화·중복 병합(첫 항목 유지, favorite OR)·개수 제한. 입력 불변. */
export function mergeRecentProjects(input) {
  const source = Array.isArray(input) ? input : [];
  const byKey = new Map();
  const out = [];
  for (const raw of source) {
    const entry = toEntry(raw);
    if (!entry) continue;
    const k = PLATFORM.key(entry.path);
    const prev = byKey.get(k);
    if (prev) prev.favorite ||= entry.favorite;
    else { const item = { ...entry }; byKey.set(k, item); out.push(item); }
  }
  return enforceLimit(out);
}
/** 프로젝트 열기 기록. 중복은 맨 앞으로 이동(고정 유지), 빈 경로는 무시. */
export function addRecentProject(list, path) {
  const base = mergeRecentProjects(list);
  const normalized = PLATFORM.normalize(path);
  if (!normalized) return base;
  const key = PLATFORM.key(normalized);
  const existing = base.find((i) => PLATFORM.key(i.path) === key);
  const rest = base.filter((i) => PLATFORM.key(i.path) !== key);
  return enforceLimit([{ path: normalized, favorite: !!existing && existing.favorite }, ...rest], true);
}
/** 고정 상태 지정. 없는 경로면 변경 없음. */
export function setFavorite(list, path, favorite) {
  const base = mergeRecentProjects(list);
  const normalized = PLATFORM.normalize(path);
  if (!normalized) return base;
  const key = PLATFORM.key(normalized);
  return base.map((i) => (PLATFORM.key(i.path) === key ? { ...i, favorite: favorite === true } : i));
}
/** 고정 토글. 없는 경로면 변경 없음. */
export function toggleFavorite(list, path) {
  const base = mergeRecentProjects(list);
  const normalized = PLATFORM.normalize(path);
  const target = normalized && base.find((i) => PLATFORM.key(i.path) === PLATFORM.key(normalized));
  return target ? setFavorite(base, normalized, !target.favorite) : base;
}
/** 항목 제거. 없는 경로면 변경 없음. */
export function removeRecentProject(list, path) {
  const base = mergeRecentProjects(list);
  const normalized = PLATFORM.normalize(path);
  if (!normalized) return base;
  const key = PLATFORM.key(normalized);
  return base.filter((i) => PLATFORM.key(i.path) !== key);
}
/** 표시 정렬: 고정 항목 상단, 각 그룹 내부는 최근순 유지. */
export function sortRecentProjects(list) {
  const base = mergeRecentProjects(list);
  return [...base.filter((i) => i.favorite), ...base.filter((i) => !i.favorite)];
}

/**
 * 표시용 목록: 정렬 + 누락 표시(missing) + 이름·경로 검색 필터(대소문자 무시).
 * options.exists 로 존재 확인 함수 주입(기본 PLATFORM.exists), false면 누락 확인 생략.
 */
export function listRecentProjects(list, options = {}) {
  const query = typeof options.query === 'string' ? options.query.trim().toLowerCase() : '';
  const exists = options.exists === undefined ? PLATFORM.exists : options.exists;
  const view = sortRecentProjects(list).map((item) => {
    const name = PLATFORM.basename(item.path);
    return { ...item, name, missing: exists ? !exists(item.path) : false };
  });
  return view.filter((i) => !query || i.path.toLowerCase().includes(query) || i.name.toLowerCase().includes(query));
}
/** 누락 경로 일괄 정리 명령. { list, removed } 반환(고정 항목 포함 제거). */
export function pruneMissingProjects(list, options = {}) {
  const exists = options.exists === undefined ? PLATFORM.exists : options.exists;
  const removed = [];
  const kept = mergeRecentProjects(list).filter((i) => {
    if (exists && !exists(i.path)) { removed.push(i.path); return false; }
    return true;
  });
  return { list: kept, removed };
}
/** JSON 직렬화 (최근순 + 고정 플래그 유지). */
export function serializeRecentProjects(list) {
  return JSON.stringify(mergeRecentProjects(list).map(({ path, favorite }) => ({ path, favorite })));
}

function validateEntry(raw) {
  if (typeof raw === 'string') raw = { path: raw };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new TypeError('invalid project entry');
  const path = PLATFORM.normalize(raw.path);
  if (!path) throw new TypeError('invalid project path');
  if (raw.favorite !== undefined && typeof raw.favorite !== 'boolean') throw new TypeError('invalid favorite flag');
  return { path, favorite: raw.favorite === true };
}
/** JSON 역직렬화. 잘못된 입력은 예외로 거부. */
export function deserializeRecentProjects(raw) {
  if (typeof raw !== 'string') throw new TypeError('recent projects JSON must be a string');
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new TypeError('recent projects must be an array');
  return mergeRecentProjects(parsed.map(validateEntry));
}
/** 저장소 로드용: 실패 시 빈 배열 폴백. */
export function loadRecentProjects(raw) {
  try { return deserializeRecentProjects(raw); } catch { return []; }
}

// ── AI API·레시피 공용 연산 지시(명령) ──
export const RECENT_PROJECT_COMMAND_TYPES = ['open', 'favorite', 'unfavorite', 'remove', 'pruneMissing', 'search'];
/** 명령 실행. 성공 { ok:true, list, result? }, 실패 { ok:false, error, list }. 입력 불변. */
export function runRecentProjectsCommand(state, command, options = {}) {
  const list = mergeRecentProjects(state);
  const fail = (error) => ({ ok: false, error, list });
  if (!command || typeof command !== 'object' || typeof command.type !== 'string') {
    return fail('command must be an object with string type');
  }
  const path = PLATFORM.normalize(command.path);
  const needPath = () => (path ? null : fail('path required'));
  switch (command.type) {
    case 'open':
      return needPath() || { ok: true, list: addRecentProject(list, path) };
    case 'favorite':
    case 'unfavorite':
      return needPath() || { ok: true, list: setFavorite(list, path, command.type === 'favorite') };
    case 'remove':
      return needPath() || { ok: true, list: removeRecentProject(list, path) };
    case 'pruneMissing': {
      const { list: kept, removed } = pruneMissingProjects(list, options);
      return { ok: true, list: kept, result: { removed } };
    }
    case 'search': {
      if (command.query !== undefined && typeof command.query !== 'string') return fail('query must be a string');
      const result = listRecentProjects(list, { ...options, query: command.query ?? '' });
      return { ok: true, list, result };
    }
    default:
      return fail(`unknown command: ${command.type}`);
  }
}
