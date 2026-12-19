import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_RECENT_PROJECTS, PLATFORM, mergeRecentProjects, addRecentProject, setFavorite,
  toggleFavorite, removeRecentProject, sortRecentProjects, listRecentProjects,
  pruneMissingProjects, serializeRecentProjects, deserializeRecentProjects,
  loadRecentProjects, runRecentProjectsCommand,
} from '../src/modules/monta-recent-projects-ui-prep.mjs';

const paths = (list) => list.map((i) => i.path);
const favs = (list) => list.map((i) => [i.path, i.favorite]);
const existsIn = (arr) => { const set = new Set(arr); return (p) => set.has(p); };

test('경로 정규화·중복 병합(고정 OR, 첫 항목 유지)', () => {
  assert.equal(PLATFORM.normalize('  /a/b/  '), '/a/b');
  assert.equal(PLATFORM.normalize('   '), null);
  assert.equal(PLATFORM.normalize(42), null);
  const list = mergeRecentProjects([' /a ', { path: '/a', favorite: true }, { path: '/b' }, null, 5, '']);
  assert.deepEqual(favs(list), [['/a', true], ['/b', false]]);
  assert.deepEqual(mergeRecentProjects('nope'), []);
});

test('열기 기록: 맨 앞 추가, 중복 시 맨 앞 이동(고정 유지), 빈 경로 무시', () => {
  let list = [];
  for (const p of ['/a', '/b', '/c']) list = addRecentProject(list, p);
  assert.deepEqual(paths(list), ['/c', '/b', '/a']);
  list = toggleFavorite(list, '/a');
  list = addRecentProject(list, '  /a  ');
  assert.deepEqual(favs(list), [['/a', true], ['/c', false], ['/b', false]]);
  const before = addRecentProject(list, '   ');
  assert.deepEqual(before, list);
  assert.notEqual(before, list);
});

test('최대 개수 초과: 오래된 비고정부터 제거, 모두 고정이면 가장 오래된 항목 제거', () => {
  let list = [];
  for (let i = 0; i < MAX_RECENT_PROJECTS; i += 1) list = addRecentProject(list, `/p${i}`);
  list = addRecentProject(toggleFavorite(list, '/p0'), '/new');
  assert.equal(list.length, MAX_RECENT_PROJECTS);
  assert.equal(list[0].path, '/new');
  assert.ok(paths(list).includes('/p0'));
  assert.ok(!paths(list).includes('/p1'));

  let full = [];
  for (let i = 0; i < MAX_RECENT_PROJECTS + 3; i += 1) {
    full = setFavorite(addRecentProject(full, `/f${i}`), `/f${i}`, true);
  }
  assert.equal(full.length, MAX_RECENT_PROJECTS);
  assert.equal(full[0].path, `/f${MAX_RECENT_PROJECTS + 2}`);
  assert.ok(!paths(full).includes('/f0'));
});

test('고정 지정/토글/제거, 없는 경로는 변경 없음', () => {
  let list = addRecentProject(addRecentProject([], '/a'), '/b');
  list = setFavorite(list, '/a', true);
  assert.equal(list.find((i) => i.path === '/a').favorite, true);
  list = toggleFavorite(list, '/a');
  assert.equal(list.find((i) => i.path === '/a').favorite, false);
  assert.equal(toggleFavorite(list, '/missing').length, 2);
  assert.deepEqual(paths(removeRecentProject(list, '/a')), ['/b']);
  assert.deepEqual(paths(removeRecentProject(list, '/missing')), ['/b', '/a']);
});

test('정렬: 고정 항목 상단 유지, 각 그룹 최근순, 원본 불변', () => {
  let list = [];
  for (const p of ['/old', '/mid', '/new']) list = addRecentProject(list, p);
  list = toggleFavorite(toggleFavorite(list, '/old'), '/mid');
  assert.deepEqual(paths(sortRecentProjects(list)), ['/mid', '/old', '/new']);
  assert.deepEqual(paths(list), ['/new', '/mid', '/old']);
});

test('표시 목록: 누락 표시와 이름·경로 검색 필터', () => {
  const list = [
    { path: '/work/alpha/app', favorite: true },
    { path: '/work/beta/tool', favorite: false },
    { path: '/gone/alpha-old', favorite: false },
  ];
  const exists = existsIn(['/work/alpha/app', '/work/beta/tool']);
  const view = listRecentProjects(list, { exists });
  assert.deepEqual(view.map((i) => [i.name, i.missing]), [['app', false], ['tool', false], ['alpha-old', true]]);
  assert.deepEqual(paths(listRecentProjects(list, { exists, query: 'ALPHA' })), ['/work/alpha/app', '/gone/alpha-old']);
  assert.deepEqual(paths(listRecentProjects(list, { exists, query: 'tool' })), ['/work/beta/tool']);
  assert.deepEqual(paths(listRecentProjects(list, { exists, query: '/work/beta' })), ['/work/beta/tool']);
  assert.deepEqual(listRecentProjects(list, { exists, query: 'zzz' }), []);
  assert.equal(listRecentProjects(list, { exists: false })[2].missing, false);
});

test('누락 경로 일괄 정리 명령', () => {
  const list = [
    { path: '/keep', favorite: true },
    { path: '/gone1', favorite: false },
    { path: '/gone2', favorite: true },
  ];
  const { list: kept, removed } = pruneMissingProjects(list, { exists: existsIn(['/keep']) });
  assert.deepEqual(paths(kept), ['/keep']);
  assert.deepEqual(removed, ['/gone1', '/gone2']);
});

test('직렬화 왕복과 잘못된 입력 거부', () => {
  const list = toggleFavorite(addRecentProject(addRecentProject([], '/a'), '/b'), '/a');
  assert.deepEqual(deserializeRecentProjects(serializeRecentProjects(list)), list);
  assert.throws(() => deserializeRecentProjects(null), TypeError);
  assert.throws(() => deserializeRecentProjects('{oops'), SyntaxError);
  assert.throws(() => deserializeRecentProjects('{"a":1}'), TypeError);
  assert.throws(() => deserializeRecentProjects('[null]'), TypeError);
  assert.throws(() => deserializeRecentProjects('["  "]'), TypeError);
  assert.throws(() => deserializeRecentProjects('[{"path":"/a","favorite":"yes"}]'), TypeError);
  assert.deepEqual(deserializeRecentProjects('[]'), []);
  assert.deepEqual(loadRecentProjects('{oops'), []);
  assert.deepEqual(loadRecentProjects('123'), []);
});

test('명령 실행: 열기·고정·해제·제거·검색·정리 및 잘못된 명령 거부', () => {
  const exists = existsIn(['/a', '/b']);
  const run = (state, command) => runRecentProjectsCommand(state, command, { exists });
  let state = run([], { type: 'open', path: '/a' }).list;
  state = run(state, { type: 'open', path: '/b' }).list;
  state = run(state, { type: 'favorite', path: '/a' }).list;
  assert.deepEqual(favs(state), [['/b', false], ['/a', true]]);
  let res = run(state, { type: 'search', query: 'b' });
  assert.equal(res.ok, true);
  assert.deepEqual(paths(res.result), ['/b']);
  state = run(state, { type: 'open', path: '/gone' }).list;
  res = run(state, { type: 'pruneMissing' });
  assert.deepEqual(res.result.removed, ['/gone']);
  assert.deepEqual(paths(res.list), ['/b', '/a']);
  state = run(res.list, { type: 'unfavorite', path: '/a' }).list;
  assert.deepEqual(favs(state), [['/b', false], ['/a', false]]);
  state = run(state, { type: 'remove', path: '/b' }).list;
  assert.deepEqual(paths(state), ['/a']);

  assert.equal(run(state, null).ok, false);
  assert.equal(run(state, { type: 'open' }).ok, false);
  assert.equal(run(state, { type: 'bogus' }).ok, false);
  assert.equal(run(state, { type: 'search', query: 7 }).ok, false);
});
