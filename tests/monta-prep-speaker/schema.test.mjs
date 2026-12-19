import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_POLICY,
  SchemaError,
  normalizeInput,
} from '../../src/modules/monta-prep-speaker/scripts/speaker/index.mjs';
import { baseInput, makeSegment, makeWord } from './helpers.mjs';

test('normalizeInput: policy 생략 시 기본 정책을 채운다', () => {
  const normalized = normalizeInput(baseInput({ policy: undefined }));
  assert.deepEqual(normalized.policy, DEFAULT_POLICY);
});

test('normalizeInput: policy 일부만 지정하면 나머지는 기본값을 유지한다', () => {
  const normalized = normalizeInput(
    baseInput({ policy: { minSegmentMs: 500, overlapToleranceMs: 0 } }),
  );
  assert.equal(normalized.policy.minSegmentMs, 500);
  assert.equal(normalized.policy.overlapToleranceMs, 0);
  assert.equal(normalized.policy.maxSpeakers, DEFAULT_POLICY.maxSpeakers);
});

test('normalizeInput: id/title 이 없으면 기본값을 채운다', () => {
  const input = baseInput();
  delete input.id;
  delete input.title;
  const normalized = normalizeInput(input);
  assert.equal(normalized.id, 'unnamed');
  assert.equal(normalized.title, '자동자막 화자·타임스탬프 검사');
});

test('normalizeInput: 컷 경계를 정렬하고 원본 배열을 변경하지 않는다', () => {
  const boundaries = [7000, 2000, 5000];
  const normalized = normalizeInput(
    baseInput({ timeline: { durationMs: 10000, cutBoundariesMs: boundaries } }),
  );
  assert.deepEqual(normalized.timeline.cutBoundariesMs, [2000, 5000, 7000]);
  assert.deepEqual(boundaries, [7000, 2000, 5000]);
});

test('normalizeInput: 단어 confidence 생략 시 1, text 생략 시 빈 문자열로 채운다', () => {
  const input = baseInput({
    segments: [
      makeSegment('seg-001', 1000, 3000, 'S1', '테스트', [
        { startMs: 1000, endMs: 2000 },
      ]),
    ],
  });
  const normalized = normalizeInput(input);
  assert.equal(normalized.segments[0].words[0].confidence, 1);
  assert.equal(normalized.segments[0].words[0].text, '');
});

test('normalizeInput: 시간 역전 세그먼트를 오류로 던지지 않고 통과시킨다', () => {
  const input = baseInput({
    segments: [makeSegment('seg-001', 3000, 2000, 'S1', '역전')],
  });
  const normalized = normalizeInput(input);
  assert.equal(normalized.segments[0].startMs, 3000);
  assert.equal(normalized.segments[0].endMs, 2000);
});

test('normalizeInput: 객체가 아닌 입력은 SchemaError 를 던진다', () => {
  assert.throws(() => normalizeInput(null), SchemaError);
  assert.throws(() => normalizeInput([]), SchemaError);
});

test('normalizeInput: timeline 이 없거나 durationMs 가 0 이하면 SchemaError', () => {
  assert.throws(() => normalizeInput(baseInput({ timeline: undefined })), SchemaError);
  assert.throws(
    () => normalizeInput(baseInput({ timeline: { durationMs: 0 } })),
    SchemaError,
  );
  assert.throws(
    () => normalizeInput(baseInput({ timeline: { durationMs: '1000' } })),
    SchemaError,
  );
});

test('normalizeInput: 컷 경계가 타임라인 범위를 벗어나면 SchemaError', () => {
  assert.throws(
    () =>
      normalizeInput(
        baseInput({ timeline: { durationMs: 10000, cutBoundariesMs: [12000] } }),
      ),
    SchemaError,
  );
  assert.throws(
    () =>
      normalizeInput(
        baseInput({ timeline: { durationMs: 10000, cutBoundariesMs: [-1] } }),
      ),
    SchemaError,
  );
});

test('normalizeInput: segments 가 배열이 아니면 SchemaError', () => {
  assert.throws(() => normalizeInput(baseInput({ segments: {} })), SchemaError);
});

test('normalizeInput: 세그먼트 id/speakerId/startMs 검증', () => {
  assert.throws(
    () =>
      normalizeInput(
        baseInput({ segments: [makeSegment('', 0, 1000, 'S1', 'x')] }),
      ),
    SchemaError,
  );
  assert.throws(
    () =>
      normalizeInput(
        baseInput({ segments: [makeSegment('seg-001', 0, 1000, ' ', 'x')] }),
      ),
    SchemaError,
  );
  assert.throws(
    () =>
      normalizeInput(
        baseInput({
          segments: [{ ...makeSegment('seg-001', 0, 1000, 'S1', 'x'), startMs: '0' }],
        }),
      ),
    SchemaError,
  );
});

test('normalizeInput: 단어 confidence 범위와 words 배열 검증', () => {
  assert.throws(
    () =>
      normalizeInput(
        baseInput({
          segments: [
            makeSegment('seg-001', 1000, 3000, 'S1', 'x', [
              makeWord('x', 1000, 1500, 1.2),
            ]),
          ],
        }),
      ),
    SchemaError,
  );
  assert.throws(
    () =>
      normalizeInput(
        baseInput({
          segments: [
            { ...makeSegment('seg-001', 1000, 3000, 'S1', 'x'), words: 'nope' },
          ],
        }),
      ),
    SchemaError,
  );
});

test('normalizeInput: 정책 값 범위와 정수 여부 검증', () => {
  assert.throws(
    () => normalizeInput(baseInput({ policy: { maxSpeakers: 0 } })),
    SchemaError,
  );
  assert.throws(
    () => normalizeInput(baseInput({ policy: { maxSpeakers: 2.5 } })),
    SchemaError,
  );
  assert.throws(
    () => normalizeInput(baseInput({ policy: { lowConfidenceThreshold: 1.5 } })),
    SchemaError,
  );
  assert.throws(
    () => normalizeInput(baseInput({ policy: { transitionWindowMs: 0 } })),
    SchemaError,
  );
});

test('normalizeInput: NaN/Infinity 와 단어·텍스트 타입 오류를 거부한다', () => {
  assert.throws(
    () =>
      normalizeInput(
        baseInput({ timeline: { durationMs: Number.POSITIVE_INFINITY } }),
      ),
    SchemaError,
  );
  assert.throws(
    () =>
      normalizeInput(
        baseInput({
          segments: [
            makeSegment('seg-001', 1000, 3000, 'S1', 123),
          ],
        }),
      ),
    SchemaError,
  );
  assert.throws(
    () =>
      normalizeInput(
        baseInput({
          segments: [
            makeSegment('seg-001', 1000, 3000, 'S1', 'x', [
              { startMs: 1000, endMs: 2000, text: 5 },
            ]),
          ],
        }),
      ),
    SchemaError,
  );
  assert.throws(
    () =>
      normalizeInput(
        baseInput({
          segments: [
            makeSegment('seg-001', 1000, 3000, 'S1', 'x', [
              { startMs: 1000, endMs: 2000, confidence: Number.NaN },
            ]),
          ],
        }),
      ),
    SchemaError,
  );
  assert.throws(
    () =>
      normalizeInput(
        baseInput({
          segments: [
            makeSegment('seg-001', 1000, 3000, 'S1', 'x', [
              { startMs: 1000 },
            ]),
          ],
        }),
      ),
    SchemaError,
  );
});

test('normalizeInput: policy 의 추가 경계값을 검증한다', () => {
  assert.throws(
    () => normalizeInput(baseInput({ policy: { minSegmentMs: -1 } })),
    SchemaError,
  );
  assert.throws(
    () =>
      normalizeInput(baseInput({ policy: { lowConfidenceRatioThreshold: 1.1 } })),
    SchemaError,
  );
  assert.throws(
    () => normalizeInput(baseInput({ policy: { maxTransitionsPerWindow: 1.5 } })),
    SchemaError,
  );
  assert.throws(
    () => normalizeInput(baseInput({ policy: { cutBoundaryToleranceMs: -1 } })),
    SchemaError,
  );
});
