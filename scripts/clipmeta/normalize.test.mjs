import test from 'node:test';
import assert from 'node:assert/strict';
import {
  composeHangulJamo,
  normalizeText,
  normalizeTag,
  normalizeTags,
  normalizeColorLabel,
} from './normalize.mjs';

test('normalizeText: NFC, 소문자, 공백 축소 및 앞뒤 제거', () => {
  const nfd = 'Cafe\u0301'.normalize('NFD');
  assert.equal(normalizeText(`  ${nfd}   LATTE  `), 'café latte');
});

test('normalizeText: 문자열이 아니면 빈 문자열', () => {
  assert.equal(normalizeText(null), '');
  assert.equal(normalizeText(undefined), '');
  assert.equal(normalizeText(123), '');
});

test('normalizeTag: 선행 # 제거 및 공백 정리', () => {
  assert.equal(normalizeTag('  #한글   자막 '), '한글 자막');
  assert.equal(normalizeTag('##  Travel  Vlog '), 'travel vlog');
});

test('normalizeTag: NFD 분해 한글을 NFC로 합성', () => {
  const nfd = '한글 자막'.normalize('NFD');
  assert.notEqual(nfd, '한글 자막');
  assert.equal(normalizeTag(nfd), '한글 자막');
});

test('normalizeTag: 호환 자모 분리 입력을 음절로 합성', () => {
  assert.equal(normalizeTag('ㅎㅏㄴㄱㅡㄹ ㅈㅏㅁㅏㄱ'), '한글 자막');
  assert.equal(normalizeTag('ㅋㅏㅍㅔ'), '카페');
});

test('normalizeTag: 자모와 완성형 음절 혼합 입력 처리', () => {
  assert.equal(normalizeTag('ㅎㅏㄴ글'), '한글');
  assert.equal(composeHangulJamo('ㅂㅏㄷㅏ'), '바다');
});

test('normalizeTag: 빈 값/비문자열은 빈 문자열', () => {
  assert.equal(normalizeTag(''), '');
  assert.equal(normalizeTag('   '), '');
  assert.equal(normalizeTag('#'), '');
  assert.equal(normalizeTag(null), '');
  assert.equal(normalizeTag(42), '');
});

test('normalizeTag: 대소문자와 연속 공백을 동일하게 정규화', () => {
  assert.equal(normalizeTag('  VACATION   Sunset '), normalizeTag('vacation sunset'));
});

test('normalizeTags: 빈 태그/비문자열 제거 및 정규화 중복 제거(순서 유지)', () => {
  const result = normalizeTags(['  #여행 ', '', '여행', 12, 'Vlog', 'vlog', '  바다  ']);
  assert.deepEqual(result, ['여행', 'vlog', '바다']);
});

test('normalizeTags: 배열이 아니면 빈 배열', () => {
  assert.deepEqual(normalizeTags(null), []);
  assert.deepEqual(normalizeTags('여행'), []);
});

test('normalizeColorLabel: 소문자/공백 정규화', () => {
  assert.equal(normalizeColorLabel('  BLUE '), 'blue');
  assert.equal(normalizeColorLabel(null), '');
});
