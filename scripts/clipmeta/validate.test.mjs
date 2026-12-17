import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildIndex,
  validateClip,
  computeVerdict,
  isValidIsoDate,
  cloneIndex,
} from './validate.mjs';

function makeClip(overrides = {}) {
  return {
    id: 'clip-1',
    name: '테스트 클립',
    tags: ['여행', '브이로그'],
    rating: 4,
    colorLabel: 'blue',
    shotDate: '2025-03-12',
    durationSec: 30,
    used: false,
    ...overrides,
  };
}

test('validateClip: 정상 클립은 이슈 없이 pass', () => {
  const { entry, issues, status } = validateClip(makeClip());
  assert.equal(status, 'pass');
  assert.deepEqual(issues, []);
  assert.equal(entry.id, 'clip-1');
  assert.equal(entry.nameNormalized, '테스트 클립');
  assert.deepEqual(entry.tags, ['여행', '브이로그']);
});

test('validateClip: 태그는 정규화되어 인덱스에 저장', () => {
  const { entry } = validateClip(makeClip({ tags: ['  #한글  자막', 'ㅎㅏㄴㄱㅡㄹ ㅈㅏㅁㅏㄱ', 'VLOG'] }));
  assert.deepEqual(entry.tags, ['한글 자막', 'vlog']);
});

test('validateClip: id 누락/공백은 MISSING_ID 오류이고 항목 없음', () => {
  for (const id of [undefined, '', '   ', 123]) {
    const { entry, issues, status } = validateClip(makeClip({ id }));
    assert.equal(entry, null);
    assert.equal(status, 'error');
    assert.ok(issues.some((i) => i.code === 'MISSING_ID' && i.severity === 'error'));
  }
});

test('buildIndex: 중복 id는 DUPLICATE_ID 오류이고 첫 항목만 유지', () => {
  const index = buildIndex([
    makeClip({ id: 'dup', name: '첫 번째' }),
    makeClip({ id: 'dup', name: '두 번째' }),
  ]);
  assert.equal(index.entries.length, 1);
  assert.equal(index.entries[0].name, '첫 번째');
  const dupIssues = index.issues.filter((i) => i.code === 'DUPLICATE_ID');
  assert.equal(dupIssues.length, 1);
  assert.equal(dupIssues[0].severity, 'error');
  assert.equal(index.clipResults[1].status, 'error');
});

test('buildIndex: 빈 태그/공백 태그는 EMPTY_TAG 경고 후 제거', () => {
  const index = buildIndex([makeClip({ tags: ['여행', '', '   '] })]);
  assert.equal(index.verdict.status, 'warning');
  assert.equal(index.issues.filter((i) => i.code === 'EMPTY_TAG').length, 2);
  assert.deepEqual(index.entries[0].tags, ['여행']);
});

test('buildIndex: 정규화 후 중복 태그는 DUPLICATE_TAG 경고 후 하나만 유지', () => {
  const index = buildIndex([makeClip({ tags: ['Vlog', ' vlog ', '#VLOG'] })]);
  assert.deepEqual(index.entries[0].tags, ['vlog']);
  assert.equal(index.issues.filter((i) => i.code === 'DUPLICATE_TAG').length, 2);
});

test('validateClip: 잘못된 평점은 INVALID_RATING 오류, rating null', () => {
  for (const rating of [-1, 5.1, '4', NaN, Infinity, undefined]) {
    const { entry, issues } = validateClip(makeClip({ rating }));
    assert.ok(issues.some((i) => i.code === 'INVALID_RATING' && i.severity === 'error'), `rating=${String(rating)}`);
    assert.equal(entry.rating, null);
  }
});

test('validateClip: 경계 평점 0과 5는 허용', () => {
  assert.equal(validateClip(makeClip({ rating: 0 })).status, 'pass');
  assert.equal(validateClip(makeClip({ rating: 5 })).status, 'pass');
});

test('isValidIsoDate: 형식 및 실제 달력 날짜 검증', () => {
  assert.equal(isValidIsoDate('2025-02-28'), true);
  assert.equal(isValidIsoDate('2024-02-29'), true);
  assert.equal(isValidIsoDate('2025-02-29'), false);
  assert.equal(isValidIsoDate('2025-13-01'), false);
  assert.equal(isValidIsoDate('2025-04-31'), false);
  assert.equal(isValidIsoDate('2025-1-1'), false);
  assert.equal(isValidIsoDate('2025/01/01'), false);
  assert.equal(isValidIsoDate(null), false);
});

test('validateClip: 잘못된 날짜는 INVALID_DATE 오류이고 shotDate null', () => {
  const { entry, issues } = validateClip(makeClip({ shotDate: '2025-02-30' }));
  assert.ok(issues.some((i) => i.code === 'INVALID_DATE' && i.severity === 'error'));
  assert.equal(entry.shotDate, null);
});

test('validateClip: 잘못된 길이/사용여부/색상 라벨 처리', () => {
  const { entry, issues } = validateClip(makeClip({
    durationSec: -3,
    used: 'yes',
    colorLabel: 'mystery',
  }));
  assert.ok(issues.some((i) => i.code === 'INVALID_DURATION' && i.severity === 'error'));
  assert.ok(issues.some((i) => i.code === 'INVALID_USED' && i.severity === 'warning'));
  assert.ok(issues.some((i) => i.code === 'UNKNOWN_COLOR_LABEL' && i.severity === 'warning'));
  assert.equal(entry.durationSec, null);
  assert.equal(entry.used, false);
  assert.equal(entry.colorLabel, 'none');
});

test('buildIndex: 배열이 아니면 INVALID_CLIPS 오류', () => {
  const index = buildIndex(null);
  assert.equal(index.verdict.status, 'error');
  assert.equal(index.issues[0].code, 'INVALID_CLIPS');
  assert.deepEqual(index.entries, []);
});

test('buildIndex: 비객체 클립 항목은 INVALID_CLIP 오류', () => {
  const index = buildIndex([null, 'x']);
  assert.equal(index.issues.filter((i) => i.code === 'INVALID_CLIP').length, 2);
  assert.equal(index.clipResults.every((r) => r.status === 'error'), true);
});

test('computeVerdict: 오류/경고/통과 분류와 카운트', () => {
  assert.equal(computeVerdict([], 3).status, 'pass');
  assert.deepEqual(computeVerdict([], 3).counts, { pass: 3, warning: 0, error: 0 });
  assert.equal(computeVerdict([{ severity: 'warning' }], 1).status, 'warning');
  assert.equal(computeVerdict([{ severity: 'warning' }, { severity: 'error' }], 1).status, 'error');
});

test('buildIndex: 정상/경고/오류가 섞이면 종합 error 및 통과 수 계산', () => {
  const index = buildIndex([
    makeClip({ id: 'ok' }),
    makeClip({ id: 'warn', tags: [''] }),
    makeClip({ id: 'err', rating: 99 }),
  ]);
  assert.equal(index.verdict.status, 'error');
  assert.equal(index.verdict.counts.pass, 1);
  assert.equal(index.verdict.counts.warning, 1);
  assert.equal(index.verdict.counts.error, 1);
  assert.equal(index.clipResults.find((r) => r.clipId === 'warn').status, 'warning');
});

test('cloneIndex: 깊은 복사로 원본을 변경하지 않음', () => {
  const index = buildIndex([makeClip()]);
  const copy = cloneIndex(index);
  copy.entries[0].tags.push('추가');
  copy.entries[0].name = '변경';
  assert.deepEqual(index.entries[0].tags, ['여행', '브이로그']);
  assert.equal(index.entries[0].name, '테스트 클립');
});
