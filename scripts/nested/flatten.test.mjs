import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectPlan } from './index.mjs';

function media(id, duration, extra = {}) {
  return { id, type: 'media', start: 0, duration, speed: 1, ...extra };
}

function ref(id, sequenceId, extra = {}) {
  return { id, type: 'sequence', sequenceId, start: 0, speed: 1, ...extra };
}

function seq(id, clips, extra = {}) {
  return { id, name: id, clips, ...extra };
}

test('펼친 타임라인의 길이와 클립 수를 추정한다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [
      seq('main', [media('m1', 5), ref('r1', 'child', { start: 5 }), media('m2', 3, { start: 12 })]),
      seq('child', [media('c1', 4), media('c2', 2, { start: 4 })]),
    ],
  });
  const flat = report.flattened.main;
  assert.equal(flat.clipCount, 4);
  assert.equal(flat.duration, 15);
});

test('중첩 참조의 시간 오프셋을 누적 계산한다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [
      seq('main', [ref('r1', 'child', { start: 10 })]),
      seq('child', [media('c1', 4, { start: 3 })]),
    ],
  });
  const leaf = report.flattened.main.clips[0];
  assert.equal(leaf.start, 13);
  assert.equal(leaf.end, 17);
  assert.equal(leaf.duration, 4);
});

test('3단계 중첩에서도 오프셋이 누적된다', () => {
  const report = inspectPlan({
    roots: ['a'],
    sequences: [
      seq('a', [ref('ab', 'b', { start: 2 })]),
      seq('b', [ref('bc', 'c', { start: 3 })]),
      seq('c', [media('c1', 4, { start: 5 })]),
    ],
  });
  const leaf = report.flattened.a.clips[0];
  assert.equal(leaf.start, 10);
  assert.equal(leaf.duration, 4);
  assert.equal(leaf.end, 14);
  assert.deepEqual(
    leaf.ancestorPath.map((step) => [step.sequenceId, step.clipId]),
    [
      ['a', 'ab'],
      ['b', 'bc'],
    ],
  );
});

test('단일 클립 속도 변경은 유효 길이를 duration/speed로 줄인다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [seq('main', [media('m1', 10, { speed: 2 })])],
  });
  const leaf = report.flattened.main.clips[0];
  assert.equal(leaf.speed, 2);
  assert.equal(leaf.duration, 5);
  assert.equal(report.flattened.main.duration, 5);
});

test('속도 변경이 중첩되면 누적 곱으로 유효 길이를 계산한다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [
      seq('main', [ref('r1', 'mid', { speed: 2 })]),
      seq('mid', [ref('r2', 'leaf', { speed: 0.5 })]),
      seq('leaf', [media('m1', 12, { speed: 1.5 })]),
    ],
  });
  const leaf = report.flattened.main.clips[0];
  assert.equal(leaf.speed, 1.5);
  assert.equal(leaf.duration, 8);
  assert.equal(report.flattened.main.duration, 8);
});

test('속도와 시작 오프셋이 함께 겹쳐도 올바르게 계산한다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [
      seq('main', [ref('r-mid', 'mid', { start: 0, speed: 2 })]),
      seq('mid', [ref('r-leaf', 'leafSeq', { start: 4, speed: 0.5 })]),
      seq('leafSeq', [media('leaf-media', 12, { start: 2, speed: 1.5 })]),
    ],
  });
  const leaf = report.flattened.main.clips[0];
  assert.equal(leaf.start, 4);
  assert.equal(leaf.duration, 8);
  assert.equal(leaf.end, 12);
  assert.equal(leaf.speed, 1.5);
  assert.equal(report.flattened.main.duration, 12);
});

test('부모 속도는 자식 시퀀스 내부 오프셋도 함께 스케일한다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [
      seq('main', [ref('r1', 'child', { start: 10, speed: 2 })]),
      seq('child', [media('c1', 6, { start: 4, speed: 1 })]),
    ],
  });
  const leaf = report.flattened.main.clips[0];
  assert.equal(leaf.start, 12);
  assert.equal(leaf.duration, 3);
  assert.equal(leaf.end, 15);
});

test('겹치는 클립이 있으면 타임라인 길이는 가장 늦은 끝점이다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [
      seq('main', [
        media('m1', 10, { start: 0, speed: 1 }),
        media('m2', 3, { start: 5, speed: 2 }),
      ]),
    ],
  });
  assert.equal(report.flattened.main.clipCount, 2);
  assert.equal(report.flattened.main.duration, 10);
  assert.equal(report.flattened.main.clips[1].duration, 1.5);
});

test('자식 시퀀스만 따로 펼친 결과도 제공한다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [
      seq('main', [ref('r1', 'child', { start: 10, speed: 2 })]),
      seq('child', [media('c1', 6, { start: 4, speed: 1 })]),
    ],
  });
  const childFlat = report.flattened.child;
  assert.equal(childFlat.clipCount, 1);
  assert.equal(childFlat.clips[0].start, 4);
  assert.equal(childFlat.duration, 10);
  assert.equal(childFlat.clips[0].speed, 1);
});

test('순환 참조가 있어도 펼치기가 무한 루프 없이 종료된다', () => {
  const report = inspectPlan({
    roots: ['a'],
    sequences: [
      seq('a', [ref('ab', 'b')]),
      seq('b', [ref('ba', 'a'), media('b1', 2, { start: 1 })]),
    ],
  });
  assert.equal(report.flattened.a.clipCount, 1);
  assert.equal(report.flattened.a.duration, 3);
});

test('자기 참조만 있는 시퀀스의 펼친 결과는 비어 있다', () => {
  const report = inspectPlan({
    roots: ['loop'],
    sequences: [seq('loop', [ref('self', 'loop')])],
  });
  assert.equal(report.flattened.loop.clipCount, 0);
  assert.equal(report.flattened.loop.duration, 0);
});

test('누락된 시퀀스 참조는 펼치기에서 건너뛴다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [
      seq('main', [media('m1', 3), ref('r-ghost', 'ghost', { start: 3 })]),
    ],
  });
  assert.equal(report.flattened.main.clipCount, 1);
  assert.equal(report.flattened.main.duration, 3);
});

test('빈 시퀀스 참조는 클립 수와 길이에 기여하지 않는다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [
      seq('main', [media('m1', 3), ref('r-empty', 'empty', { start: 3 })]),
      seq('empty', []),
    ],
  });
  assert.equal(report.flattened.main.clipCount, 1);
  assert.equal(report.flattened.main.duration, 3);
  assert.equal(report.flattened.empty.clipCount, 0);
  assert.equal(report.flattened.empty.duration, 0);
});

test('여러 번 참조된 자식 시퀀스는 참조 횟수만큼 펼쳐진다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [
      seq('main', [ref('r1', 'child', { start: 0 }), ref('r2', 'child', { start: 10 })]),
      seq('child', [media('c1', 4)]),
    ],
  });
  assert.equal(report.flattened.main.clipCount, 2);
  assert.equal(report.flattened.main.duration, 14);
  assert.deepEqual(
    report.flattened.main.clips.map((leaf) => leaf.start),
    [0, 10],
  );
});

test('펼친 클립의 경로에 참조 클립 ID가 남는다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [
      seq('main', [ref('r1', 'child', { start: 1 })]),
      seq('child', [media('c1', 2, { start: 3 })]),
    ],
  });
  const leaf = report.flattened.main.clips[0];
  assert.equal(leaf.clipId, 'c1');
  assert.equal(leaf.sourceSequenceId, 'child');
  assert.deepEqual(leaf.ancestorPath, [
    { sequenceId: 'main', clipId: 'r1', start: 1, speed: 1 },
  ]);
});

test('루트가 여러 개면 루트별 펼친 길이를 합산한다', () => {
  const report = inspectPlan({
    roots: ['r1', 'r2'],
    sequences: [
      seq('r1', [media('a', 3)]),
      seq('r2', [media('b', 4)]),
    ],
  });
  assert.equal(report.summary.flattenedClipCount, 2);
  assert.equal(report.summary.totalDuration, 7);
  assert.equal(report.flattened.r1.duration, 3);
  assert.equal(report.flattened.r2.duration, 4);
});

test('type이 없는 클립도 sequenceId가 있으면 시퀀스 참조로 본다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [
      seq('main', [{ id: 'implicit', sequenceId: 'child', start: 0, speed: 1 }]),
      seq('child', [media('c1', 2)]),
    ],
  });
  assert.equal(report.summary.sequenceClipCount, 1);
  assert.equal(report.flattened.main.duration, 2);
});
