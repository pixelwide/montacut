import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectPlan, ISSUE_DEFS, DEFAULT_MAX_DEPTH } from './index.mjs';

function media(id, duration, extra = {}) {
  return { id, type: 'media', start: 0, duration, speed: 1, ...extra };
}

function ref(id, sequenceId, extra = {}) {
  return { id, type: 'sequence', sequenceId, start: 0, speed: 1, ...extra };
}

function seq(id, clips, extra = {}) {
  return { id, name: id, clips, ...extra };
}

function codes(report) {
  return report.issues.map((issue) => issue.code);
}

test('plan이 객체가 아니면 TypeError를 던진다', () => {
  assert.throws(() => inspectPlan(null), TypeError);
  assert.throws(() => inspectPlan([]), TypeError);
});

test('plan.sequences가 배열이 아니면 TypeError를 던진다', () => {
  assert.throws(() => inspectPlan({}), TypeError);
  assert.throws(() => inspectPlan({ sequences: {} }), TypeError);
});

test('정상 중첩 계획은 pass로 판정된다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [
      seq('main', [media('m1', 5), ref('r1', 'child', { start: 5 })]),
      seq('child', [media('c1', 4)]),
    ],
  });
  assert.equal(report.status, 'pass');
  assert.equal(report.issues.length, 0);
});

test('요약 카운트가 시퀀스/클립/펼친 결과를 정확히 집계한다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [
      seq('main', [media('m1', 5), ref('r1', 'child', { start: 5 }), media('m2', 2, { start: 9 })]),
      seq('child', [media('c1', 4)]),
    ],
  });
  assert.equal(report.summary.sequenceCount, 2);
  assert.equal(report.summary.rawClipCount, 4);
  assert.equal(report.summary.mediaClipCount, 3);
  assert.equal(report.summary.sequenceClipCount, 1);
  assert.equal(report.summary.flattenedClipCount, 3);
  assert.equal(report.summary.totalDuration, 11);
  assert.equal(report.summary.maxDepth, 2);
});

test('자기 참조를 직접 순환으로 검출하고 경로를 표시한다', () => {
  const report = inspectPlan({
    roots: ['loop'],
    sequences: [seq('loop', [ref('self', 'loop')])],
  });
  assert.equal(report.status, 'error');
  assert.ok(codes(report).includes('SELF_REFERENCE'));
  assert.equal(report.cycles.length, 1);
  assert.equal(report.cycles[0].type, 'direct');
  assert.deepEqual(report.cycles[0].path, ['loop', 'loop']);
});

test('자기 참조 클립을 selfReferences에 분류한다', () => {
  const report = inspectPlan({
    roots: ['loop'],
    sequences: [seq('loop', [media('m1', 1), ref('self-clip', 'loop')])],
  });
  assert.deepEqual(report.selfReferences, [{ sequenceId: 'loop', clipId: 'self-clip' }]);
  const issue = report.issues.find((item) => item.code === 'SELF_REFERENCE');
  assert.equal(issue.sequenceId, 'loop');
  assert.equal(issue.clipId, 'self-clip');
});

test('간접 순환을 검출하고 전체 경로를 표시한다', () => {
  const report = inspectPlan({
    roots: ['a'],
    sequences: [
      seq('a', [ref('ab', 'b')]),
      seq('b', [ref('bc', 'c')]),
      seq('c', [ref('ca', 'a')]),
    ],
  });
  assert.equal(report.status, 'error');
  assert.ok(codes(report).includes('CYCLE_INDIRECT'));
  assert.equal(report.cycles.length, 1);
  assert.equal(report.cycles[0].type, 'indirect');
  assert.deepEqual(report.cycles[0].path, ['a', 'b', 'c', 'a']);
});

test('간접 순환 이슈는 error 심각도와 순환 경로를 가진다', () => {
  const report = inspectPlan({
    roots: ['a'],
    sequences: [seq('a', [ref('ab', 'b')]), seq('b', [ref('ba', 'a')])],
  });
  const issue = report.issues.find((item) => item.code === 'CYCLE_INDIRECT');
  assert.equal(issue.severity, 'error');
  assert.deepEqual(issue.cycle, ['a', 'b', 'a']);
});

test('서로 다른 순환을 모두 검출한다', () => {
  const report = inspectPlan({
    roots: ['a'],
    sequences: [
      seq('a', [ref('ab', 'b')]),
      seq('b', [ref('ba', 'a'), ref('bc', 'c')]),
      seq('c', [ref('cb', 'b')]),
    ],
  });
  assert.equal(report.cycles.length, 2);
  const paths = report.cycles.map((cycle) => cycle.path.join('>')).sort();
  assert.deepEqual(paths, ['a>b>a', 'b>c>b']);
});

test('중복 엣지가 있어도 같은 순환을 중복 보고하지 않는다', () => {
  const report = inspectPlan({
    roots: ['a'],
    sequences: [
      seq('a', [ref('ab1', 'b'), ref('ab2', 'b')]),
      seq('b', [ref('ba', 'a')]),
    ],
  });
  assert.equal(report.cycles.length, 1);
});

test('존재하지 않는 시퀀스 참조를 검출한다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [seq('main', [ref('r-ghost', 'ghost')])],
  });
  assert.equal(report.status, 'error');
  assert.ok(codes(report).includes('MISSING_SEQUENCE'));
  assert.deepEqual(report.missingReferences, [
    { sequenceId: 'main', clipId: 'r-ghost', targetSequenceId: 'ghost' },
  ]);
});

test('시퀀스 참조에 sequenceId가 없어도 누락 참조로 분류한다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [seq('main', [{ id: 'bad', type: 'sequence', start: 0, speed: 1 }])],
  });
  assert.ok(codes(report).includes('MISSING_SEQUENCE'));
  assert.equal(report.missingReferences[0].targetSequenceId, null);
});

test('존재하지 않는 루트 시퀀스는 MISSING_ROOT 오류다', () => {
  const report = inspectPlan({
    roots: ['main', 'nope'],
    sequences: [seq('main', [media('m1', 1)])],
  });
  assert.equal(report.status, 'error');
  assert.ok(codes(report).includes('MISSING_ROOT'));
  assert.deepEqual(report.roots, ['main']);
});

test('같은 부모에서 같은 자식 시퀀스를 반복 참조하면 중복 참조 경고', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [
      seq('main', [ref('r1', 'child'), ref('r2', 'child', { start: 5 })]),
      seq('child', [media('c1', 4)]),
    ],
  });
  assert.equal(report.status, 'warning');
  assert.ok(codes(report).includes('DUPLICATE_REFERENCE'));
  assert.equal(report.duplicateReferences.length, 1);
  assert.equal(report.duplicateReferences[0].count, 2);
  assert.deepEqual(report.duplicateReferences[0].clipIds, ['r1', 'r2']);
});

test('서로 다른 부모가 같은 자식을 참조하는 것은 중복 참조가 아니다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [
      seq('main', [ref('r1', 'childA'), ref('r2', 'childB')]),
      seq('childA', [ref('ra', 'shared')]),
      seq('childB', [ref('rb', 'shared')]),
      seq('shared', [media('s1', 1)]),
    ],
  });
  assert.equal(report.duplicateReferences.length, 0);
  assert.ok(!codes(report).includes('DUPLICATE_REFERENCE'));
});

test('루트로 지정되지 않고 아무도 참조하지 않는 시퀀스를 고아로 분류한다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [seq('main', [media('m1', 2)]), seq('unused', [media('u1', 1)])],
  });
  assert.equal(report.status, 'warning');
  assert.deepEqual(report.orphans, ['unused']);
  assert.ok(codes(report).includes('ORPHAN_SEQUENCE'));
});

test('루트 시퀀스는 참조되지 않아도 고아가 아니다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [seq('main', [media('m1', 2)])],
  });
  assert.deepEqual(report.orphans, []);
});

test('다른 시퀀스가 참조하는 시퀀스는 고아가 아니다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [seq('main', [ref('r1', 'child')]), seq('child', [media('c1', 1)])],
  });
  assert.deepEqual(report.orphans, []);
  assert.deepEqual(report.referencedBy.child, ['main']);
});

test('roots 미지정 시 참조되지 않는 시퀀스를 암묵적 루트로 보고 고아 경고를 내지 않는다', () => {
  const report = inspectPlan({
    sequences: [seq('main', [ref('r1', 'child')]), seq('child', [media('c1', 1)]), seq('solo', [media('s1', 1)])],
  });
  assert.deepEqual(report.orphans, []);
  assert.ok(report.roots.includes('main'));
  assert.ok(report.roots.includes('solo'));
});

test('roots를 빈 배열로 명시하면 참조되지 않는 시퀀스가 고아가 된다', () => {
  const report = inspectPlan({
    roots: [],
    sequences: [seq('main', [media('m1', 2)])],
  });
  assert.deepEqual(report.orphans, ['main']);
});

test('빈 시퀀스는 EMPTY_SEQUENCE 경고로 분류한다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [seq('main', [ref('r1', 'empty')]), seq('empty', [])],
  });
  assert.equal(report.status, 'warning');
  assert.deepEqual(report.emptySequences, ['empty']);
  assert.ok(codes(report).includes('EMPTY_SEQUENCE'));
});

test('클립이 있는 시퀀스는 빈 시퀀스가 아니다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [seq('main', [media('m1', 2)])],
  });
  assert.deepEqual(report.emptySequences, []);
  assert.ok(!codes(report).includes('EMPTY_SEQUENCE'));
});

test('중첩 깊이를 시퀀스 단위로 계산한다', () => {
  const report = inspectPlan({
    roots: ['a'],
    sequences: [
      seq('a', [ref('ab', 'b')]),
      seq('b', [ref('bc', 'c')]),
      seq('c', [media('c1', 1)]),
    ],
  });
  assert.equal(report.depthBySequence.a, 3);
  assert.equal(report.depthBySequence.b, 2);
  assert.equal(report.depthBySequence.c, 1);
  assert.equal(report.summary.maxDepth, 3);
});

test('깊이 상한을 초과하면 DEPTH_EXCEEDED 경고를 낸다', () => {
  const report = inspectPlan({
    roots: ['a'],
    options: { maxDepth: 2 },
    sequences: [
      seq('a', [ref('ab', 'b')]),
      seq('b', [ref('bc', 'c')]),
      seq('c', [media('c1', 1)]),
    ],
  });
  assert.equal(report.status, 'warning');
  assert.ok(codes(report).includes('DEPTH_EXCEEDED'));
  const issue = report.issues.find((item) => item.code === 'DEPTH_EXCEEDED');
  assert.equal(issue.sequenceId, 'a');
  assert.equal(issue.depth, 3);
  assert.equal(issue.maxDepth, 2);
});

test('계획 options.maxDepth를 깊이 상한으로 사용한다', () => {
  const report = inspectPlan({
    roots: ['a'],
    options: { maxDepth: 1 },
    sequences: [seq('a', [ref('ab', 'b')]), seq('b', [media('b1', 1)])],
  });
  assert.equal(report.summary.maxDepthLimit, 1);
  assert.ok(codes(report).includes('DEPTH_EXCEEDED'));
});

test('함수 options.maxDepth가 계획 옵션보다 우선한다', () => {
  const plan = {
    roots: ['a'],
    options: { maxDepth: 1 },
    sequences: [seq('a', [ref('ab', 'b')]), seq('b', [media('b1', 1)])],
  };
  const report = inspectPlan(plan, { maxDepth: 5 });
  assert.equal(report.summary.maxDepthLimit, 5);
  assert.ok(!codes(report).includes('DEPTH_EXCEEDED'));
});

test('기본 깊이 상한은 3이며 4단계 중첩은 경고한다', () => {
  assert.equal(DEFAULT_MAX_DEPTH, 3);
  const report = inspectPlan({
    roots: ['a'],
    sequences: [
      seq('a', [ref('ab', 'b')]),
      seq('b', [ref('bc', 'c')]),
      seq('c', [ref('cd', 'd')]),
      seq('d', [media('d1', 1)]),
    ],
  });
  assert.equal(report.summary.maxDepthLimit, 3);
  assert.ok(codes(report).includes('DEPTH_EXCEEDED'));
});

test('순환 구조에서도 깊이 계산이 유한하다', () => {
  const report = inspectPlan({
    roots: ['a'],
    sequences: [seq('a', [ref('ab', 'b')]), seq('b', [ref('ba', 'a')])],
  });
  assert.ok(Number.isFinite(report.summary.maxDepth));
  assert.ok(report.summary.maxDepth <= 2);
});

test('잘못된 속도는 INVALID_SPEED 오류이며 1로 보정된다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [seq('main', [media('m1', 10, { speed: 0 })])],
  });
  assert.ok(codes(report).includes('INVALID_SPEED'));
  assert.equal(report.flattened.main.duration, 10);
});

test('잘못된 길이는 INVALID_DURATION 오류이며 0으로 보정된다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [seq('main', [media('m1', -5)])],
  });
  assert.ok(codes(report).includes('INVALID_DURATION'));
  assert.equal(report.flattened.main.duration, 0);
});

test('잘못된 시작 오프셋은 INVALID_START 오류이며 0으로 보정된다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [seq('main', [media('m1', 3, { start: 'oops' })])],
  });
  assert.ok(codes(report).includes('INVALID_START'));
  assert.equal(report.flattened.main.clips[0].start, 0);
});

test('중복 시퀀스 ID는 DUPLICATE_SEQUENCE_ID 오류이고 첫 정의를 사용한다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [
      seq('main', [media('m1', 5)]),
      seq('main', [media('m2', 99)]),
    ],
  });
  assert.ok(codes(report).includes('DUPLICATE_SEQUENCE_ID'));
  assert.equal(report.summary.sequenceCount, 1);
  assert.equal(report.flattened.main.duration, 5);
});

test('유효하지 않은 시퀀스/클립 항목은 각각 오류로 보고하고 건너뛴다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [{ name: 'no-id', clips: [] }, seq('main', [null, media('m1', 2)])],
  });
  assert.ok(codes(report).includes('INVALID_SEQUENCE'));
  assert.ok(codes(report).includes('INVALID_CLIP'));
  assert.equal(report.flattened.main.clipCount, 1);
});

test('오류가 경고보다 우선해 상태가 error가 된다', () => {
  const report = inspectPlan({
    roots: ['main'],
    options: { maxDepth: 0 },
    sequences: [
      seq('main', [ref('r1', 'child'), ref('r-missing', 'ghost')]),
      seq('child', [media('c1', 1)]),
    ],
  });
  assert.equal(report.status, 'error');
  assert.ok(report.summary.errorCount > 0);
  assert.ok(report.summary.warningCount > 0);
});

test('경고만 있으면 상태가 warning이다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [seq('main', [media('m1', 1)]), seq('unused', [media('u1', 1)])],
  });
  assert.equal(report.status, 'warning');
  assert.equal(report.summary.errorCount, 0);
  assert.ok(report.summary.warningCount > 0);
});

test('모든 이슈는 한국어 사유 라벨을 가진다', () => {
  const report = inspectPlan({
    roots: ['a'],
    options: { maxDepth: 1 },
    sequences: [
      seq('a', [ref('ab', 'b'), ref('am', 'missing'), ref('aa', 'a'), ref('ab2', 'b')]),
      seq('b', [media('b1', 1)]),
      seq('empty', []),
    ],
  });
  assert.ok(report.issues.length >= 4);
  for (const issue of report.issues) {
    assert.equal(typeof issue.label, 'string');
    assert.match(issue.label, /[가-힣]/);
    assert.match(issue.message, /[가-힣]/);
    assert.ok(ISSUE_DEFS[issue.code]);
  }
});

test('보고서는 결정적이며 JSON 직렬화 가능하다', () => {
  const plan = {
    roots: ['main'],
    sequences: [
      seq('main', [ref('r1', 'child'), ref('r2', 'child'), ref('r3', 'ghost')]),
      seq('child', [media('c1', 2)]),
      seq('unused', [media('u1', 1)]),
    ],
  };
  const a = inspectPlan(plan);
  const b = inspectPlan(plan);
  assert.deepEqual(a, b);
  assert.doesNotThrow(() => JSON.stringify(a));
});

test('모든 이슈는 error 또는 warning 심각도를 가진다', () => {
  const report = inspectPlan({
    roots: ['a'],
    sequences: [seq('a', [ref('aa', 'a'), ref('am', 'missing')]), seq('empty', [])],
  });
  for (const issue of report.issues) {
    assert.ok(issue.severity === 'error' || issue.severity === 'warning');
  }
});
