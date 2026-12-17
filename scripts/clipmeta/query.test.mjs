import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIndex } from './validate.mjs';
import { normalizeQuery, searchClips, sortEntries } from './query.mjs';

function clip(overrides = {}) {
  return {
    id: 'c1',
    name: '여행 브이로그 컷',
    tags: ['여행', '브이로그', '한글 자막'],
    rating: 4.5,
    colorLabel: 'blue',
    shotDate: '2025-03-12',
    durationSec: 40,
    used: false,
    ...overrides,
  };
}

function makeIndex() {
  return buildIndex([
    clip(),
    clip({ id: 'c2', name: '카페 인트로', tags: ['카페', '인트로', '한글 자막'], rating: 3, colorLabel: 'yellow', shotDate: '2025-04-02', durationSec: 12, used: true }),
    clip({ id: 'c3', name: '제품 리뷰', tags: ['제품', '리뷰'], rating: 5, colorLabel: 'red', shotDate: '2025-02-20', durationSec: 78, used: false }),
    clip({ id: 'c4', name: '바다 풍경', tags: ['여행', '바다'], rating: 4, colorLabel: 'green', shotDate: '2025-05-18', durationSec: 95, used: false }),
    clip({ id: 'c5', name: 'Vacation Sunset', tags: ['Vacation', 'Sunset', '바다'], rating: 4.5, colorLabel: 'none', shotDate: '2025-07-04', durationSec: 33, used: true }),
  ]);
}

const ids = (result) => result.results.map((r) => r.id);

test('keyword: 이름 정규화 매칭(대소문자 무시)', () => {
  const index = makeIndex();
  assert.deepEqual(ids(searchClips(index, { keyword: '  VACATION ' })), ['c5']);
  assert.deepEqual(ids(searchClips(index, { keyword: '카페' })), ['c2']);
});

test('keyword: 태그 매칭 포함', () => {
  const index = makeIndex();
  const result = searchClips(index, { keyword: '한글', sortBy: 'id' });
  assert.deepEqual(ids(result), ['c1', 'c2']);
});

test('tagsAll: 모든 태그를 가진 항목만 반환', () => {
  const index = makeIndex();
  const result = searchClips(index, { tagsAll: ['카페', '한글 자막'] });
  assert.deepEqual(ids(result), ['c2']);
});

test('tagsAny: 하나라도 가진 항목 반환', () => {
  const index = makeIndex();
  const result = searchClips(index, { tagsAny: ['바다', '인터뷰'], sortBy: 'id' });
  assert.deepEqual(ids(result), ['c4', 'c5']);
});

test('ratingMin: 하한 포함 및 null 평점 제외', () => {
  const index = buildIndex([
    clip({ id: 'a', rating: 4.5 }),
    clip({ id: 'b', rating: 4.5 }),
    clip({ id: 'c', rating: 4.4 }),
    clip({ id: 'd', rating: 99 }),
  ]);
  const result = searchClips(index, { ratingMin: 4.5, sortBy: 'id' });
  assert.deepEqual(ids(result), ['a', 'b']);
});

test('colorLabel: 지정 라벨만 반환', () => {
  const index = makeIndex();
  const result = searchClips(index, { colorLabel: 'BLUE' });
  assert.deepEqual(ids(result), ['c1']);
});

test('기간 필터: 시작일/종료일 양끝 포함', () => {
  const index = makeIndex();
  const result = searchClips(index, {
    dateFrom: '2025-03-12',
    dateTo: '2025-04-02',
    sortBy: 'shotDate',
  });
  assert.deepEqual(ids(result), ['c1', 'c2']);
});

test('unusedOnly: 미사용 클립만 반환', () => {
  const index = makeIndex();
  const result = searchClips(index, { unusedOnly: true, sortBy: 'id' });
  assert.deepEqual(ids(result), ['c1', 'c3', 'c4']);
});

test('필터 조합: 태그 AND + 평점 + 라벨 + 미사용', () => {
  const index = makeIndex();
  const result = searchClips(index, {
    tagsAll: ['한글 자막'],
    ratingMin: 4,
    colorLabel: 'blue',
    unusedOnly: true,
  });
  assert.deepEqual(ids(result), ['c1']);
});

test('정렬: 이름 오름차순/내림차순', () => {
  const index = makeIndex();
  const asc = searchClips(index, { sortBy: 'name', sortDir: 'asc' });
  const desc = searchClips(index, { sortBy: 'name', sortDir: 'desc' });
  assert.deepEqual(ids(asc), [...ids(desc)].reverse());
});

test('정렬: 평점 내림차순에서 동률은 id 오름차순으로 안정 정렬', () => {
  const index = makeIndex();
  const result = searchClips(index, { ratingMin: 4, sortBy: 'rating', sortDir: 'desc' });
  assert.deepEqual(ids(result), ['c3', 'c1', 'c5', 'c4']);
});

test('정렬: 길이 오름차순 및 id 정렬', () => {
  const index = makeIndex();
  assert.deepEqual(ids(searchClips(index, { sortBy: 'durationSec' })), ['c2', 'c5', 'c1', 'c3', 'c4']);
  assert.deepEqual(ids(searchClips(index, { sortBy: 'id', sortDir: 'desc' })), ['c5', 'c4', 'c3', 'c2', 'c1']);
});

test('정렬: null 값은 방향과 무관하게 항상 뒤로', () => {
  const entries = [
    { id: 'b', name: 'b', nameNormalized: 'b', tags: [], rating: null, shotDate: null, durationSec: null, used: false },
    { id: 'a', name: 'a', nameNormalized: 'a', tags: [], rating: 5, shotDate: '2025-01-01', durationSec: 1, used: false },
    { id: 'c', name: 'c', nameNormalized: 'c', tags: [], rating: 1, shotDate: '2025-02-01', durationSec: 2, used: false },
  ];
  assert.deepEqual(sortEntries(entries, 'rating', 'asc').map((e) => e.id), ['c', 'a', 'b']);
  assert.deepEqual(sortEntries(entries, 'rating', 'desc').map((e) => e.id), ['a', 'c', 'b']);
  assert.deepEqual(sortEntries(entries, 'shotDate', 'desc').map((e) => e.id), ['c', 'a', 'b']);
});

test('normalizeQuery: 자모 분리/공백/대소문자 태그와 키워드 정규화', () => {
  const { query, issues } = normalizeQuery({
    keyword: '  VACATION  ',
    tagsAll: ['  #한글   자막 ', 'ㅎㅏㄴㄱㅡㄹ ㅈㅏㅁㅏㄱ'],
  });
  assert.equal(query.keyword, 'vacation');
  assert.deepEqual(query.tagsAll, ['한글 자막']);
  assert.deepEqual(issues, []);
});

test('normalizeQuery: 자모 분리 태그로 실제 매칭', () => {
  const index = makeIndex();
  const result = searchClips(index, { tagsAll: ['ㅎㅏㄴㄱㅡㄹ ㅈㅏㅁㅏㄱ'], sortBy: 'id' });
  assert.deepEqual(ids(result), ['c1', 'c2']);
});

test('normalizeQuery: 기본값 및 빈 질의', () => {
  const { query, issues } = normalizeQuery({});
  assert.deepEqual(query, {
    keyword: '',
    tagsAll: [],
    tagsAny: [],
    ratingMin: null,
    colorLabel: null,
    dateFrom: null,
    dateTo: null,
    unusedOnly: false,
    sortBy: 'name',
    sortDir: 'asc',
  });
  assert.deepEqual(issues, []);
  const all = searchClips(makeIndex(), {});
  assert.equal(all.results.length, 5);
});

test('normalizeQuery: 잘못된 평점은 INVALID_QUERY_RATING 오류', () => {
  const { query, issues } = normalizeQuery({ ratingMin: 6 });
  assert.equal(query.ratingMin, null);
  assert.equal(issues[0].code, 'INVALID_QUERY_RATING');
  assert.equal(issues[0].severity, 'error');
});

test('normalizeQuery: 잘못된 날짜 및 뒤집힌 기간은 오류이고 기간 필터 해제', () => {
  const bad = normalizeQuery({ dateFrom: '2025-02-30' });
  assert.equal(bad.query.dateFrom, null);
  assert.equal(bad.issues[0].code, 'INVALID_QUERY_DATE');

  const reversed = normalizeQuery({ dateFrom: '2025-05-01', dateTo: '2025-04-01' });
  assert.equal(reversed.query.dateFrom, null);
  assert.equal(reversed.query.dateTo, null);
  assert.equal(reversed.issues[0].code, 'INVALID_DATE_RANGE');
  assert.equal(reversed.issues[0].severity, 'error');
});

test('normalizeQuery: 알 수 없는 정렬 옵션은 경고 후 기본값', () => {
  const { query, issues } = normalizeQuery({ sortBy: 'unknown', sortDir: 'up' });
  assert.equal(query.sortBy, 'name');
  assert.equal(query.sortDir, 'asc');
  assert.deepEqual(issues.map((i) => i.code), ['UNKNOWN_SORT_KEY', 'UNKNOWN_SORT_DIR']);
  assert.ok(issues.every((i) => i.severity === 'warning'));
});

test('normalizeQuery: 잘못된 타입/빈 태그 경고', () => {
  const { query, issues } = normalizeQuery({
    keyword: 5,
    tagsAll: '여행',
    tagsAny: ['', '  '],
    colorLabel: 'mystery',
    unusedOnly: 'yes',
  });
  const codes = issues.map((i) => i.code);
  assert.ok(codes.includes('INVALID_QUERY_KEYWORD'));
  assert.ok(codes.includes('INVALID_QUERY_TAGS'));
  assert.ok(codes.includes('EMPTY_QUERY_TAG'));
  assert.ok(codes.includes('UNKNOWN_QUERY_COLOR_LABEL'));
  assert.ok(codes.includes('INVALID_QUERY_UNUSED'));
  assert.deepEqual(query.tagsAny, []);
  assert.equal(query.colorLabel, null);
  assert.equal(query.unusedOnly, false);
});

test('searchClips: 결과 항목은 원본 인덱스 항목을 변형하지 않음', () => {
  const index = makeIndex();
  const result = searchClips(index, { sortBy: 'rating', sortDir: 'desc' });
  assert.equal(index.entries[0].id, 'c1');
  assert.equal(result.results.length, 5);
});
