import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MappingError,
  MAPPING_STRATEGIES,
  computeTimelineFrameCount,
  buildFrameMapping,
} from '../../src/modules/monta-prep-timecode/scripts/edl/timecode-index.mjs';

test('동일 fps 매핑은 중복·누락 없이 1:1이다', () => {
  const m = buildFrameMapping({ sourceFps: '25', timelineFps: '25', lengthFrames: 100 });
  assert.equal(m.timelineFrames, 100);
  assert.equal(m.mode, 'nearest');
  assert.equal(m.rateRelation, 'same');
  assert.equal(m.duplicates.count, 0);
  assert.equal(m.drops.count, 0);
  assert.deepEqual(m.timelineToSource.slice(0, 5), [0, 1, 2, 3, 4]);
  assert.equal(m.maxAbsAlignmentErrorFrames, 0);
});

test('23.976→29.97: 타임라인 300프레임, 중복 60개, 누락 0개', () => {
  const m = buildFrameMapping({ sourceFps: '23.976', timelineFps: '29.97', lengthFrames: 240 });
  assert.equal(m.timelineFrames, 300);
  assert.equal(m.mode, 'duplicate');
  assert.equal(m.rateRelation, 'faster');
  assert.equal(m.duplicates.count, 60);
  assert.equal(m.drops.count, 0);
  assert.deepEqual(m.timelineToSource.slice(0, 9), [0, 1, 2, 2, 3, 4, 5, 6, 6]);
  assert.deepEqual(m.duplicates.positions[0], { timelineFrame: 3, sourceFrame: 2 });
});

test('23.976→29.97: 최대 정렬 오차는 0.5프레임, 끝 드리프트는 0이다', () => {
  const m = buildFrameMapping({ sourceFps: '23.976', timelineFps: '29.97', lengthFrames: 240 });
  assert.ok(Math.abs(m.maxAbsAlignmentErrorFrames - 0.5) < 1e-9);
  assert.ok(Math.abs(m.maxAbsAlignmentErrorMs - 16.6833333333) < 1e-6);
  assert.ok(Math.abs(m.endDriftMs) < 1e-9);
  assert.ok(Math.abs(m.endDriftFrames) < 1e-9);
  assert.equal(m.accumulatedErrorMs, m.endDriftMs);
});

test('59.94→25: 타임라인 250프레임, 누락 350개, 중복 0개', () => {
  const m = buildFrameMapping({ sourceFps: '59.94', timelineFps: '25', lengthFrames: 600 });
  assert.equal(m.timelineFrames, 250);
  assert.equal(m.mode, 'drop');
  assert.equal(m.rateRelation, 'slower');
  assert.equal(m.duplicates.count, 0);
  assert.equal(m.drops.count, 350);
  assert.deepEqual(m.drops.positions[0], { sourceFrame: 1, timelineFrame: 1 });
});

test('24→25: 중복 10개가 발생하고 누락은 없다', () => {
  const m = buildFrameMapping({ sourceFps: '24', timelineFps: '25', lengthFrames: 240 });
  assert.equal(m.timelineFrames, 250);
  assert.equal(m.mode, 'duplicate');
  assert.equal(m.duplicates.count, 10);
  assert.equal(m.drops.count, 0);
});

test('29.97→23.976: 누락 60개가 발생한다', () => {
  const m = buildFrameMapping({ sourceFps: '29.97', timelineFps: '23.976', lengthFrames: 300 });
  assert.equal(m.timelineFrames, 240);
  assert.equal(m.mode, 'drop');
  assert.equal(m.duplicates.count, 0);
  assert.equal(m.drops.count, 60);
});

test('29.97 NDF→25: 끝 드리프트 -10ms, -0.25프레임', () => {
  const m = buildFrameMapping({ sourceFps: '29.97', timelineFps: '25', lengthFrames: 300 });
  assert.equal(m.timelineFrames, 250);
  assert.ok(Math.abs(m.endDriftMs - -10) < 1e-9);
  assert.ok(Math.abs(m.endDriftFrames - -0.25) < 1e-9);
});

test('computeTimelineFrameCount는 정확한 비율을 반올림한다', () => {
  assert.equal(computeTimelineFrameCount(240, '23.976', '29.97'), 300);
  assert.equal(computeTimelineFrameCount(10, '23.976', '29.97'), 13);
  assert.equal(computeTimelineFrameCount(600, '59.94', '25'), 250);
  assert.equal(computeTimelineFrameCount(1, '25', '25'), 1);
});

test('모든 매핑 결과는 단조 비감소이며 중복 위치가 직전 프레임과 같다', () => {
  for (const [src, tl, len] of [
    ['23.976', '29.97', 240],
    ['59.94', '25', 600],
    ['24', '25', 240],
    ['29.97', '23.976', 300],
  ]) {
    const m = buildFrameMapping({ sourceFps: src, timelineFps: tl, lengthFrames: len });
    assert.equal(m.timelineToSource.length, m.timelineFrames);
    for (let i = 1; i < m.timelineToSource.length; i += 1) {
      assert.ok(m.timelineToSource[i] >= m.timelineToSource[i - 1], `${src}->${tl} t=${i}`);
    }
    for (const pos of m.duplicates.positions) {
      assert.equal(m.timelineToSource[pos.timelineFrame], m.timelineToSource[pos.timelineFrame - 1]);
      assert.equal(m.timelineToSource[pos.timelineFrame], pos.sourceFrame);
    }
  }
});

test('floor/ceil 전략도 허용되며 유효한 인덱스를 만든다', () => {
  assert.deepEqual(MAPPING_STRATEGIES, ['nearest', 'floor', 'ceil']);
  for (const strategy of ['floor', 'ceil']) {
    const m = buildFrameMapping({
      sourceFps: '23.976',
      timelineFps: '29.97',
      lengthFrames: 240,
      strategy,
    });
    assert.equal(m.strategy, strategy);
    assert.equal(m.timelineToSource.length, m.timelineFrames);
    for (const index of m.timelineToSource) {
      assert.ok(index >= 0 && index < 240);
    }
  }
});

test('잘못된 길이/전략은 MappingError를 던진다', () => {
  assert.throws(
    () => buildFrameMapping({ sourceFps: '25', timelineFps: '25', lengthFrames: 0 }),
    (error) => error instanceof MappingError && error.code === 'INVALID_LENGTH',
  );
  assert.throws(
    () => buildFrameMapping({ sourceFps: '25', timelineFps: '25', lengthFrames: 1.5 }),
    (error) => error.code === 'INVALID_LENGTH',
  );
  assert.throws(
    () =>
      buildFrameMapping({
        sourceFps: '25',
        timelineFps: '25',
        lengthFrames: 10,
        strategy: 'linear',
      }),
    (error) => error instanceof MappingError && error.code === 'INVALID_STRATEGY',
  );
});
