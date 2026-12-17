import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIndex } from './validate.mjs';
import {
  removeClipFromIndex,
  renameClipInIndex,
  checkIndexFreshness,
} from './index-ops.mjs';

function clip(overrides = {}) {
  return {
    id: 'c1',
    name: '첫 클립',
    tags: ['여행', '브이로그'],
    rating: 4,
    colorLabel: 'blue',
    shotDate: '2025-03-12',
    durationSec: 30,
    used: false,
    ...overrides,
  };
}

function baseClips() {
  return [
    clip(),
    clip({ id: 'c2', name: '둘째 클립', tags: ['카페'], rating: 3, shotDate: '2025-04-01', used: true }),
  ];
}

test('removeClipFromIndex: 항목 제거 및 원본 인덱스 불변', () => {
  const index = buildIndex(baseClips());
  const { index: next, issues } = removeClipFromIndex(index, 'c2');
  assert.deepEqual(issues, []);
  assert.deepEqual(next.entries.map((e) => e.id), ['c1']);
  assert.deepEqual(index.entries.map((e) => e.id), ['c1', 'c2']);
});

test('removeClipFromIndex: 없는 id는 INDEX_ENTRY_NOT_FOUND 경고', () => {
  const index = buildIndex(baseClips());
  const { index: next, issues } = removeClipFromIndex(index, 'nope');
  assert.equal(next.entries.length, 2);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].code, 'INDEX_ENTRY_NOT_FOUND');
  assert.equal(issues[0].severity, 'warning');
});

test('renameClipInIndex: 이름과 정규화 이름 갱신, 원본 불변', () => {
  const index = buildIndex(baseClips());
  const { index: next, issues } = renameClipInIndex(index, 'c1', '  새   이름 ');
  assert.deepEqual(issues, []);
  assert.equal(next.entries[0].name, '새   이름');
  assert.equal(next.entries[0].nameNormalized, '새 이름');
  assert.equal(index.entries[0].name, '첫 클립');
});

test('renameClipInIndex: 없는 id는 경고, 빈 이름은 오류', () => {
  const index = buildIndex(baseClips());
  const missing = renameClipInIndex(index, 'nope', '새 이름');
  assert.equal(missing.issues[0].code, 'INDEX_ENTRY_NOT_FOUND');
  assert.equal(missing.issues[0].severity, 'warning');

  const empty = renameClipInIndex(index, 'c1', '   ');
  assert.equal(empty.issues[0].code, 'INVALID_NAME');
  assert.equal(empty.issues[0].severity, 'error');
  assert.equal(empty.index.entries[0].name, '첫 클립');
});

test('checkIndexFreshness: 동기화된 인덱스는 이슈 없이 pass', () => {
  const clips = baseClips();
  const index = buildIndex(clips);
  const result = checkIndexFreshness(index, clips);
  assert.deepEqual(result.issues, []);
  assert.equal(result.verdict.status, 'pass');
});

test('checkIndexFreshness: 삭제된 클립이 남으면 STALE_INDEX_ENTRY 오류', () => {
  const index = buildIndex(baseClips());
  const source = baseClips().filter((c) => c.id !== 'c2');
  const result = checkIndexFreshness(index, source);
  const stale = result.issues.filter((i) => i.code === 'STALE_INDEX_ENTRY');
  assert.equal(stale.length, 1);
  assert.equal(stale[0].clipId, 'c2');
  assert.equal(stale[0].severity, 'error');
});

test('checkIndexFreshness: 새 클립이 인덱스에 없으면 MISSING_INDEX_ENTRY 오류', () => {
  const clips = baseClips();
  const index = buildIndex(clips);
  const source = [...clips, clip({ id: 'c3', name: '새 클립' })];
  const result = checkIndexFreshness(index, source);
  const missing = result.issues.filter((i) => i.code === 'MISSING_INDEX_ENTRY');
  assert.equal(missing.length, 1);
  assert.equal(missing[0].clipId, 'c3');
});

test('checkIndexFreshness: 이름/태그/평점 변경 시 INDEX_FIELD_MISMATCH 경고와 필드 목록', () => {
  const clips = baseClips();
  const index = buildIndex(clips);
  const source = baseClips();
  source[0].name = '이름 변경됨';
  source[0].tags = ['여행', '수정'];
  source[0].rating = 1;
  const result = checkIndexFreshness(index, source);
  const mismatch = result.issues.find((i) => i.code === 'INDEX_FIELD_MISMATCH');
  assert.ok(mismatch);
  assert.equal(mismatch.severity, 'warning');
  assert.deepEqual(mismatch.fields.sort(), ['name', 'rating', 'tags']);
});

test('checkIndexFreshness: 삭제·이름 변경을 인덱스에 반영하면 다시 통과', () => {
  const index0 = buildIndex(baseClips());
  const source = baseClips().filter((c) => c.id !== 'c2');
  source[0].name = '최종 이름';
  let { index } = removeClipFromIndex(index0, 'c2');
  ({ index } = renameClipInIndex(index, 'c1', '최종 이름'));
  const result = checkIndexFreshness(index, source);
  assert.deepEqual(result.issues, []);
  assert.equal(result.verdict.status, 'pass');
});

test('checkIndexFreshness: 인덱스 중복 id 검출', () => {
  const clips = baseClips();
  const index = buildIndex(clips);
  index.entries.push({ ...index.entries[0], tags: [...index.entries[0].tags] });
  const result = checkIndexFreshness(index, clips);
  assert.ok(result.issues.some((i) => i.code === 'DUPLICATE_INDEX_ENTRY' && i.severity === 'error'));
});
