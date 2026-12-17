import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_POLICY,
  SchemaError,
  normalizeInput,
  normalizePolicy,
} from './index.mjs';
import { baseInput, makeClip, makeSentence } from './helpers.mjs';

test('DEFAULT_POLICY: 기본 정책 값이 고정되어 있다', () => {
  assert.equal(DEFAULT_POLICY.minClipsPerSentence, 1);
  assert.equal(DEFAULT_POLICY.maxClipsPerSentence, 3);
  assert.equal(DEFAULT_POLICY.lengthToleranceRatio, 0.1);
  assert.equal(DEFAULT_POLICY.minTagScore, 0.5);
  assert.equal(DEFAULT_POLICY.preferLocked, true);
  assert.ok(Object.isFrozen(DEFAULT_POLICY));
});

test('normalizeInput: 정책·id·제목 생략 시 기본값을 사용한다', () => {
  const normalized = normalizeInput({
    sentences: [makeSentence('s1', 4, ['a'])],
    clips: [makeClip('c1', 4, ['a'])],
  });
  assert.equal(normalized.inputId, 'unnamed');
  assert.equal(normalized.title, '');
  assert.deepEqual(normalized.policy, { ...DEFAULT_POLICY });
  assert.equal(normalized.plan.mode, 'auto');
  assert.equal(normalized.inputIssues.length, 0);
});

test('normalizePolicy: 잘못된 정책 값은 INPUT_INVALID 후 기본값 유지', () => {
  const issues = [];
  const policy = normalizePolicy(
    {
      minClipsPerSentence: -1,
      maxClipsPerSentence: 0,
      lengthToleranceRatio: 2,
      minTagScore: -0.5,
      preferLocked: 'yes',
    },
    issues,
  );
  assert.deepEqual(policy, { ...DEFAULT_POLICY });
  assert.equal(issues.length, 5);
  assert.ok(issues.every((i) => i.code === 'INPUT_INVALID'));
});

test('normalizePolicy: max < min 이면 오류를 기록하고 max를 min으로 보정', () => {
  const issues = [];
  const policy = normalizePolicy(
    { minClipsPerSentence: 3, maxClipsPerSentence: 2 },
    issues,
  );
  assert.equal(policy.minClipsPerSentence, 3);
  assert.equal(policy.maxClipsPerSentence, 3);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].code, 'INPUT_INVALID');
});

test('normalizeInput: 길이 0 문장은 INPUT_ZERO_LENGTH 오류', () => {
  const normalized = normalizeInput(
    baseInput({ sentences: [makeSentence('s1', 0, ['a'])] }),
  );
  assert.ok(normalized.inputIssues.some((i) => i.code === 'INPUT_ZERO_LENGTH'));
  assert.equal(normalized.sentences[0].durationSec, 0);
});

test('normalizeInput: 길이 0 클립은 INPUT_ZERO_LENGTH 오류', () => {
  const normalized = normalizeInput(
    baseInput({ clips: [makeClip('c1', 0, ['a'])] }),
  );
  assert.ok(normalized.inputIssues.some((i) => i.code === 'INPUT_ZERO_LENGTH'));
  assert.equal(normalized.clips[0].durationSec, 0);
});

test('normalizeInput: 중복 문장 id는 INPUT_DUPLICATE_ID, 첫 항목만 유지', () => {
  const normalized = normalizeInput(
    baseInput({
      sentences: [
        makeSentence('s1', 4, ['a']),
        makeSentence('s1', 5, ['b'], { startSec: 4 }),
      ],
    }),
  );
  assert.equal(normalized.sentences.length, 1);
  assert.equal(normalized.sentences[0].durationSec, 4);
  const dup = normalized.inputIssues.filter((i) => i.code === 'INPUT_DUPLICATE_ID');
  assert.equal(dup.length, 1);
  assert.equal(dup[0].sentenceId, 's1');
});

test('normalizeInput: 중복 클립 id는 INPUT_DUPLICATE_ID, 첫 항목만 유지', () => {
  const normalized = normalizeInput(
    baseInput({
      clips: [makeClip('c1', 4, ['a']), makeClip('c1', 5, ['a'])],
    }),
  );
  assert.equal(normalized.clips.length, 1);
  assert.equal(normalized.clips[0].durationSec, 4);
  const dup = normalized.inputIssues.filter((i) => i.code === 'INPUT_DUPLICATE_ID');
  assert.equal(dup.length, 1);
  assert.equal(dup[0].clipId, 'c1');
});

test('normalizeInput: sentences/clips 가 배열이 아니면 INPUT_INVALID', () => {
  const normalized = normalizeInput({ sentences: 'x', clips: {} });
  const codes = normalized.inputIssues.map((i) => i.code);
  assert.equal(codes.filter((c) => c === 'INPUT_INVALID').length, 2);
  assert.deepEqual(normalized.sentences, []);
  assert.deepEqual(normalized.clips, []);
});

test('normalizeInput: quality/locked 형식 오류는 INPUT_INVALID 후 기본값', () => {
  const normalized = normalizeInput(
    baseInput({
      clips: [makeClip('c1', 4, ['a'], { quality: 1.5, locked: 'true' })],
    }),
  );
  assert.equal(normalized.clips[0].quality, 0.5);
  assert.equal(normalized.clips[0].locked, false);
  assert.equal(
    normalized.inputIssues.filter((i) => i.code === 'INPUT_INVALID').length,
    2,
  );
});

test('normalizeInput: plan 객체 맵 형식을 계획 모드로 정규화한다', () => {
  const normalized = normalizeInput(
    baseInput({ plan: { s1: ['c1'] } }),
  );
  assert.equal(normalized.plan.mode, 'plan');
  assert.deepEqual(normalized.plan.entries, [
    { sentenceId: 's1', clipIds: ['c1'] },
  ]);
});

test('normalizeInput: 잘못된 plan 형식은 INPUT_INVALID 후 자동 모드', () => {
  const normalized = normalizeInput(baseInput({ plan: 123 }));
  assert.equal(normalized.plan.mode, 'auto');
  assert.ok(normalized.inputIssues.some((i) => i.code === 'INPUT_INVALID'));
});

test('normalizeInput: 최상위가 객체가 아니면 SchemaError', () => {
  assert.throws(() => normalizeInput(null), SchemaError);
  assert.throws(() => normalizeInput([]), SchemaError);
  assert.throws(() => normalizeInput('x'), SchemaError);
});

test('normalizeInput: 태그는 trim·중복 제거, 잘못된 태그는 INPUT_INVALID', () => {
  const normalized = normalizeInput(
    baseInput({
      sentences: [makeSentence('s1', 4, [' a ', 'a', 'b', 3])],
    }),
  );
  assert.deepEqual(normalized.sentences[0].tags, ['a', 'b']);
  assert.ok(normalized.inputIssues.some((i) => i.code === 'INPUT_INVALID'));
});

test('normalizeInput: 음수 startSec 은 INPUT_INVALID 후 0 처리', () => {
  const normalized = normalizeInput(
    baseInput({ sentences: [makeSentence('s1', 4, ['a'], { startSec: -2 })] }),
  );
  assert.equal(normalized.sentences[0].startSec, 0);
  assert.ok(normalized.inputIssues.some((i) => i.code === 'INPUT_INVALID'));
});
