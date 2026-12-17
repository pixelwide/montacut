import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_RECENT_PROJECTS,
  normalizePath,
  sanitizeRecentProjects,
  addRecentProject,
  toggleFavorite,
  removeRecentProject,
  sortRecentProjects,
  serializeRecentProjects,
  deserializeRecentProjects,
  getVisibleRecentProjects,
} from './recent-projects-ui.mjs';

const paths = (list) => list.map((item) => item.path);

test('경로 정규화: 공백 제거, 빈 경로 무시', () => {
  assert.equal(normalizePath('  /a/b  '), '/a/b');
  assert.equal(normalizePath('   '), null);
  assert.equal(normalizePath(''), null);
  assert.equal(normalizePath(null), null);
  assert.equal(normalizePath(42), null);
});

test('열기 기록 추가: 맨 앞 추가 및 중복 시 맨 앞 이동', () => {
  let list = addRecentProject([], '/a');
  list = addRecentProject(list, '/b');
  list = addRecentProject(list, '/c');
  assert.deepEqual(paths(list), ['/c', '/b', '/a']);

  list = addRecentProject(list, '/a');
  assert.deepEqual(paths(list), ['/a', '/c', '/b']);
  assert.equal(list.length, 3);
});

test('중복 이동 시 즐겨찾기 유지, 빈 경로는 무시', () => {
  let list = addRecentProject([], '/a');
  list = addRecentProject(list, '/b');
  list = toggleFavorite(list, '/a');
  list = addRecentProject(list, '  /a  ');
  assert.deepEqual(list, [
    { path: '/a', favorite: true },
    { path: '/b', favorite: false },
  ]);

  const before = addRecentProject(list, '   ');
  assert.deepEqual(before, list);
  assert.notEqual(before, list);
});

test('최대 개수 초과 시 오래된 비즐겨찾기부터 제거', () => {
  let list = [];
  for (let i = 0; i < MAX_RECENT_PROJECTS; i += 1) {
    list = addRecentProject(list, `/p${i}`);
  }
  // 가장 오래된 항목(/p0)을 즐겨찾기로 고정
  list = toggleFavorite(list, '/p0');
  list = addRecentProject(list, '/new');

  assert.equal(list.length, MAX_RECENT_PROJECTS);
  assert.equal(list[0].path, '/new');
  assert.ok(paths(list).includes('/p0'));
  assert.ok(!paths(list).includes('/p1')); // 가장 오래된 비즐겨찾기 제거
});

test('모두 즐겨찾기여도 최대 개수를 넘지 않는다', () => {
  let list = [];
  for (let i = 0; i < MAX_RECENT_PROJECTS + 3; i += 1) {
    list = addRecentProject(list, `/f${i}`);
    list = toggleFavorite(list, `/f${i}`);
  }
  assert.equal(list.length, MAX_RECENT_PROJECTS);
  assert.ok(!paths(list).includes('/f0'));
  assert.equal(list[0].path, `/f${MAX_RECENT_PROJECTS + 2}`);
});

test('즐겨찾기 토글 및 항목 제거', () => {
  let list = addRecentProject([], '/a');
  list = addRecentProject(list, '/b');
  list = toggleFavorite(list, '/a');
  assert.equal(list.find((i) => i.path === '/a').favorite, true);
  list = toggleFavorite(list, '/a');
  assert.equal(list.find((i) => i.path === '/a').favorite, false);
  list = toggleFavorite(list, '/missing');
  assert.equal(list.length, 2);

  list = removeRecentProject(list, '/a');
  assert.deepEqual(paths(list), ['/b']);
  list = removeRecentProject(list, '/missing');
  assert.deepEqual(paths(list), ['/b']);
});

test('정렬: 즐겨찾기 먼저, 각 그룹은 최근순 유지', () => {
  let list = [];
  list = addRecentProject(list, '/old');
  list = addRecentProject(list, '/mid');
  list = addRecentProject(list, '/new');
  list = toggleFavorite(list, '/old');
  list = toggleFavorite(list, '/mid');

  const sorted = sortRecentProjects(list);
  assert.deepEqual(paths(sorted), ['/mid', '/old', '/new']);
  // 원본 불변
  assert.deepEqual(paths(list), ['/new', '/mid', '/old']);
});

test('직렬화 왕복 및 순서·즐겨찾기 보존', () => {
  let list = [];
  list = addRecentProject(list, '/a');
  list = addRecentProject(list, '/b');
  list = toggleFavorite(list, '/a');
  const json = serializeRecentProjects(list);
  assert.deepEqual(deserializeRecentProjects(json), list);
});

test('잘못된 데이터 폴백 및 중복·빈 경로 정리', () => {
  assert.deepEqual(deserializeRecentProjects(null), []);
  assert.deepEqual(deserializeRecentProjects(''), []);
  assert.deepEqual(deserializeRecentProjects('{oops'), []);
  assert.deepEqual(deserializeRecentProjects('{"a":1}'), []);
  assert.deepEqual(deserializeRecentProjects('123'), []);
  assert.deepEqual(deserializeRecentProjects('[null, 5, "", "  ", {"path": ""}]'), []);
});

test('레거시 문자열 배열 및 중복 favorite 병합', () => {
  const raw = JSON.stringify([
    ' /a ',
    { path: '/a', favorite: true },
    { path: '/b', favorite: 'yes' },
    { path: '/c', favorite: true },
  ]);
  const list = deserializeRecentProjects(raw);
  assert.deepEqual(list, [
    { path: '/a', favorite: true },
    { path: '/b', favorite: false },
    { path: '/c', favorite: true },
  ]);
});

test('getVisibleRecentProjects: 역직렬화 후 즐겨찾기 우선 정렬', () => {
  const raw = serializeRecentProjects([
    { path: '/a', favorite: false },
    { path: '/b', favorite: true },
    { path: '/c', favorite: false },
  ]);
  assert.deepEqual(paths(getVisibleRecentProjects(raw)), ['/b', '/a', '/c']);
  assert.deepEqual(getVisibleRecentProjects('broken'), []);
});

test('sanitizeRecentProjects: 비배열 입력 및 최대 개수 제한', () => {
  assert.deepEqual(sanitizeRecentProjects(undefined), []);
  assert.deepEqual(sanitizeRecentProjects('nope'), []);
  const many = Array.from({ length: 30 }, (_, i) => ({ path: `/x${i}`, favorite: false }));
  const list = sanitizeRecentProjects(many);
  assert.equal(list.length, MAX_RECENT_PROJECTS);
  assert.equal(list[0].path, '/x0');
});
