import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validateBatch,
  planBatch,
  inspectGraph,
  checkConcurrency,
  REASON,
  SEVERITY,
  STATUS,
} from '../../src/modules/monta-prep-batchexport/scripts/export/graph-validator.mjs';
import * as publicApi from '../../src/modules/monta-prep-batchexport/scripts/export/graph-validator-index.mjs';

const decisionOf = (result, id) => result.decisions.find((d) => d.id === id);

test('1. 정상 DAG: 오류 없이 모든 작업이 실행 가능 상태가 된다', () => {
  const result = validateBatch({
    maxConcurrency: 2,
    jobs: [
      { id: 'export-a', deps: [] },
      { id: 'export-b', deps: ['export-a'] },
      { id: 'export-c', deps: ['export-a', 'export-b'] },
    ],
    trace: [
      { seq: 1, type: 'start', jobId: 'export-a' },
      { seq: 2, type: 'finish', jobId: 'export-a' },
      { seq: 3, type: 'start', jobId: 'export-b' },
      { seq: 4, type: 'finish', jobId: 'export-b' },
    ],
  });

  assert.equal(result.ok, true);
  assert.equal(result.errors.length, 0);
  assert.deepEqual(result.toRun, ['export-a', 'export-b', 'export-c']);
  assert.ok(result.decisions.every((d) => d.status === STATUS.RUN && d.reasonCode === REASON.READY));
});

test('2. 직접 순환 의존성 탐지: E_DEPENDENCY_CYCLE 오류와 사유 코드 반환', () => {
  const result = validateBatch({
    maxConcurrency: 2,
    jobs: [
      { id: 'a', deps: ['b'] },
      { id: 'b', deps: ['a'] },
      { id: 'c', deps: [] },
    ],
  });

  const cycles = result.errors.filter((f) => f.code === REASON.DEPENDENCY_CYCLE);
  assert.equal(cycles.length, 1);
  assert.deepEqual(cycles[0].cycle, ['a', 'b']);
  assert.equal(result.ok, false);
  assert.equal(decisionOf(result, 'a').status, STATUS.ISOLATED);
  assert.equal(decisionOf(result, 'a').reasonCode, REASON.ISOLATED_BY_CYCLE);
  assert.equal(decisionOf(result, 'b').reasonCode, REASON.ISOLATED_BY_CYCLE);
  assert.equal(decisionOf(result, 'c').status, STATUS.RUN);
});

test('3. 자기 의존성(a -> a)도 순환으로 탐지한다', () => {
  const { findings, cycles } = inspectGraph([{ id: 'a', deps: ['a'] }]);
  assert.deepEqual(cycles, [['a']]);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].code, REASON.DEPENDENCY_CYCLE);
  assert.deepEqual(findings[0].jobIds, ['a']);
});

test('4. 3개 노드 간접 순환을 중복 없이 한 번만 보고한다', () => {
  const { findings, cycles } = inspectGraph([
    { id: 'a', deps: ['b'] },
    { id: 'b', deps: ['c'] },
    { id: 'c', deps: ['a'] },
  ]);
  assert.equal(cycles.length, 1);
  assert.equal(findings.filter((f) => f.code === REASON.DEPENDENCY_CYCLE).length, 1);
  assert.deepEqual(cycles[0], ['a', 'b', 'c']);
});

test('5. 알 수 없는 의존성: 오류 + 해당 작업과 하위 작업 격리', () => {
  const result = validateBatch({
    maxConcurrency: 2,
    jobs: [
      { id: 'a', deps: ['missing'] },
      { id: 'b', deps: ['a'] },
      { id: 'c', deps: [] },
    ],
  });

  const unknown = result.errors.find((f) => f.code === REASON.UNKNOWN_DEPENDENCY);
  assert.ok(unknown);
  assert.equal(unknown.jobId, 'a');
  assert.equal(unknown.dependencyId, 'missing');
  assert.equal(decisionOf(result, 'a').reasonCode, REASON.ISOLATED_BY_UNKNOWN_DEPENDENCY);
  assert.equal(decisionOf(result, 'b').reasonCode, REASON.ISOLATED_BY_UNKNOWN_DEPENDENCY);
  assert.equal(decisionOf(result, 'c').status, STATUS.RUN);
});

test('6. 중복 작업 id는 오류로 보고하고 첫 항목만 사용한다', () => {
  const result = validateBatch({
    maxConcurrency: 1,
    jobs: [
      { id: 'a', deps: [] },
      { id: 'a', deps: ['b'] },
    ],
  });
  const dup = result.errors.filter((f) => f.code === REASON.DUPLICATE_JOB_ID);
  assert.equal(dup.length, 1);
  assert.equal(result.decisions.length, 1);
  assert.equal(result.decisions[0].id, 'a');
});

test('7. 실패 작업 격리: 실패 작업은 재시도, 하위는 격리, 독립 작업은 계속 실행', () => {
  const result = validateBatch({
    maxConcurrency: 2,
    jobs: [
      { id: 'root', deps: [] },
      { id: 'child', deps: ['root'] },
      { id: 'grandchild', deps: ['child'] },
      { id: 'independent', deps: [] },
    ],
    failedIds: ['root'],
  });

  assert.equal(decisionOf(result, 'root').status, STATUS.RETRY);
  assert.equal(decisionOf(result, 'root').reasonCode, REASON.RETRY_FAILED);
  assert.equal(decisionOf(result, 'child').status, STATUS.ISOLATED);
  assert.equal(decisionOf(result, 'child').reasonCode, REASON.ISOLATED_BY_FAILED_DEPENDENCY);
  assert.equal(decisionOf(result, 'grandchild').reasonCode, REASON.ISOLATED_BY_FAILED_DEPENDENCY);
  assert.equal(decisionOf(result, 'independent').status, STATUS.RUN);
  assert.deepEqual(result.toRun.sort(), ['independent', 'root']);
});

test('8. 완료 작업은 재시도 시 재실행 대상에서 제외된다', () => {
  const result = validateBatch({
    maxConcurrency: 2,
    jobs: [
      { id: 'a', deps: [] },
      { id: 'b', deps: ['a'] },
      { id: 'c', deps: ['b'] },
    ],
    completedIds: ['a', 'b'],
    failedIds: ['c'],
  });

  assert.equal(decisionOf(result, 'a').status, STATUS.COMPLETED_SKIP);
  assert.equal(decisionOf(result, 'a').reasonCode, REASON.ALREADY_COMPLETED_SKIP);
  assert.equal(decisionOf(result, 'b').status, STATUS.COMPLETED_SKIP);
  assert.equal(decisionOf(result, 'c').status, STATUS.RETRY);
  assert.deepEqual(result.toRun, ['c']);
  assert.ok(!result.toRun.includes('a'));
  assert.ok(!result.toRun.includes('b'));
});

test('9. 완료·실패 목록에 동시에 있으면 경고 후 완료를 우선한다', () => {
  const result = validateBatch({
    maxConcurrency: 1,
    jobs: [
      { id: 'a', deps: [] },
      { id: 'b', deps: ['a'] },
    ],
    completedIds: ['a'],
    failedIds: ['a'],
  });

  const warning = result.warnings.find((f) => f.code === REASON.COMPLETED_AND_FAILED);
  assert.ok(warning);
  assert.equal(warning.severity, SEVERITY.WARNING);
  assert.equal(warning.jobId, 'a');
  assert.equal(decisionOf(result, 'a').status, STATUS.COMPLETED_SKIP);
  assert.equal(decisionOf(result, 'b').status, STATUS.RUN);
  assert.equal(result.ok, true);
});

test('10. 완료/실패 목록의 알 수 없는 id는 경고만 남기고 ok는 유지된다', () => {
  const result = validateBatch({
    maxConcurrency: 1,
    jobs: [{ id: 'a', deps: [] }],
    completedIds: ['ghost-done'],
    failedIds: ['ghost-fail'],
  });

  const codes = result.warnings.map((w) => w.code);
  assert.ok(codes.includes(REASON.UNKNOWN_COMPLETED_ID));
  assert.ok(codes.includes(REASON.UNKNOWN_FAILED_ID));
  assert.equal(result.ok, true);
  assert.equal(result.errors.length, 0);
});

test('11. 순환에 속한 작업과 그 하위 작업도 격리된다', () => {
  const result = validateBatch({
    maxConcurrency: 1,
    jobs: [
      { id: 'a', deps: ['b'] },
      { id: 'b', deps: ['a'] },
      { id: 'downstream', deps: ['b'] },
      { id: 'free', deps: [] },
    ],
  });

  assert.equal(decisionOf(result, 'downstream').status, STATUS.ISOLATED);
  assert.equal(decisionOf(result, 'downstream').reasonCode, REASON.ISOLATED_BY_CYCLE);
  assert.equal(decisionOf(result, 'free').status, STATUS.RUN);
  assert.deepEqual(result.toRun, ['free']);
});

test('12. 동시 실행 상한 이내면 위반이 없고 최대 동시 실행 수를 기록한다', () => {
  const result = validateBatch({
    maxConcurrency: 2,
    jobs: [
      { id: 'a', deps: [] },
      { id: 'b', deps: [] },
      { id: 'c', deps: [] },
    ],
    trace: [
      { seq: 1, type: 'start', jobId: 'a' },
      { seq: 2, type: 'start', jobId: 'b' },
      { seq: 3, type: 'finish', jobId: 'a' },
      { seq: 4, type: 'start', jobId: 'c' },
      { seq: 5, type: 'finish', jobId: 'b' },
      { seq: 6, type: 'finish', jobId: 'c' },
    ],
  });

  assert.equal(result.concurrency.violations, 0);
  assert.equal(result.concurrency.maxObserved, 2);
  assert.equal(result.ok, true);
});

test('13. 동시 실행 상한 초과 시 seq·실행 수·활성 작업 목록을 오류로 반환한다', () => {
  const result = validateBatch({
    maxConcurrency: 2,
    jobs: [
      { id: 'a', deps: [] },
      { id: 'b', deps: [] },
      { id: 'c', deps: [] },
    ],
    trace: [
      { seq: 1, type: 'start', jobId: 'a' },
      { seq: 2, type: 'start', jobId: 'b' },
      { seq: 3, type: 'start', jobId: 'c' },
      { seq: 4, type: 'finish', jobId: 'a' },
    ],
  });

  const violations = result.errors.filter((f) => f.code === REASON.CONCURRENCY_LIMIT_EXCEEDED);
  assert.equal(violations.length, 1);
  assert.equal(violations[0].seq, 3);
  assert.equal(violations[0].limit, 2);
  assert.equal(violations[0].activeCount, 3);
  assert.deepEqual(violations[0].activeJobIds, ['a', 'b', 'c']);
  assert.equal(result.ok, false);
});

test('14. 추적 이벤트 경고: 중복 시작, 시작 없는 종료, 미종료, 알 수 없는 작업', () => {
  const result = validateBatch({
    maxConcurrency: 5,
    jobs: [{ id: 'a', deps: [] }],
    trace: [
      { seq: 1, type: 'start', jobId: 'a' },
      { seq: 2, type: 'start', jobId: 'a' },
      { seq: 3, type: 'finish', jobId: 'ghost' },
      { seq: 4, type: 'finish', jobId: 'a' },
      { seq: 5, type: 'start', jobId: 'ghost' },
    ],
  });

  const codes = result.warnings.map((w) => w.code);
  assert.ok(codes.includes(REASON.DUPLICATE_START));
  assert.ok(codes.includes(REASON.FINISH_WITHOUT_START));
  assert.ok(codes.includes(REASON.UNKNOWN_TRACE_JOB));
  assert.ok(codes.includes(REASON.UNFINISHED_ACTIVE_JOBS));
  assert.equal(result.ok, true);
  assert.equal(result.concurrency.maxObserved, 1);
});

test('15. 추적은 seq 기준으로 정렬해 해석한다', () => {
  const { findings, maxObserved } = checkConcurrency(
    [
      { seq: 3, type: 'finish', jobId: 'a' },
      { seq: 1, type: 'start', jobId: 'a' },
      { seq: 2, type: 'start', jobId: 'b' },
    ],
    1,
    new Set(['a', 'b']),
  );
  assert.equal(maxObserved, 2);
  assert.equal(findings.filter((f) => f.code === REASON.CONCURRENCY_LIMIT_EXCEEDED).length, 1);
  assert.equal(findings.filter((f) => f.code === REASON.FINISH_WITHOUT_START).length, 0);
});

test('16. 잘못된 동시성 상한·배치 구조는 오류로 보고 상한 오류는 중복되지 않는다', () => {
  const result = validateBatch({
    maxConcurrency: 0,
    jobs: [{ id: 'a', deps: [] }],
    trace: [{ seq: 1, type: 'start', jobId: 'a' }],
  });
  const limitErrors = result.errors.filter((f) => f.code === REASON.INVALID_CONCURRENCY_LIMIT);
  assert.equal(limitErrors.length, 1);
  assert.equal(result.ok, false);

  const invalid = validateBatch({ maxConcurrency: 1, jobs: 'not-an-array' });
  assert.ok(invalid.errors.some((f) => f.code === REASON.INVALID_BATCH));
});

test('17. 순수 함수: 입력을 변경하지 않고 같은 입력에 같은 결과를 반환한다', () => {
  const batch = {
    maxConcurrency: 2,
    jobs: [
      { id: 'a', deps: [] },
      { id: 'b', deps: ['a'] },
      { id: 'c', deps: ['b'] },
    ],
    completedIds: ['a'],
    failedIds: ['b'],
    trace: [
      { seq: 1, type: 'start', jobId: 'c' },
      { seq: 2, type: 'finish', jobId: 'c' },
    ],
  };
  const snapshot = structuredClone(batch);

  const first = validateBatch(batch);
  const second = validateBatch(batch);

  assert.deepEqual(first, second);
  assert.deepEqual(batch, snapshot);

  // planBatch도 입력을 변경하지 않는다.
  const plan = planBatch(batch);
  assert.deepEqual(batch, snapshot);
  assert.equal(plan.toRun.includes('a'), false);
  assert.equal(decisionOf(plan, 'c').reasonCode, REASON.ISOLATED_BY_FAILED_DEPENDENCY);
});


test('18. null·비객체 배치/그래프 입력도 예외 없이 처리한다', () => {
  const emptyPlan = planBatch(null);
  assert.deepEqual(emptyPlan.decisions, []);
  assert.deepEqual(emptyPlan.toRun, []);
  assert.deepEqual(emptyPlan.counts, {
    [STATUS.COMPLETED_SKIP]: 0,
    [STATUS.RETRY]: 0,
    [STATUS.RUN]: 0,
    [STATUS.ISOLATED]: 0,
  });

  const nullResult = validateBatch(null);
  assert.equal(nullResult.ok, false);
  assert.ok(nullResult.errors.some((f) => f.code === REASON.INVALID_BATCH));
  assert.ok(nullResult.errors.some((f) => f.code === REASON.INVALID_CONCURRENCY_LIMIT));
  assert.deepEqual(nullResult.decisions, []);

  const stringResult = validateBatch('not-an-object');
  assert.ok(stringResult.errors.some((f) => f.code === REASON.INVALID_BATCH));

  assert.deepEqual(inspectGraph(null), { findings: [], cycles: [], cycleJobIds: new Set() });
  assert.deepEqual(inspectGraph('not-an-array'), { findings: [], cycles: [], cycleJobIds: new Set() });
});

test('19. 잘못된 작업 항목과 희소 jobs 배열은 E_INVALID_JOB으로 모으고 유효 작업만 남긴다', () => {
  const jobs = [];
  jobs[0] = null;
  // index 1은 빈 슬롯(희소 배열)
  jobs[2] = { id: 'ok', deps: [] };
  jobs[3] = { id: '' };
  jobs[4] = { id: 123 };
  jobs[5] = { deps: [] };

  const result = validateBatch({ maxConcurrency: 1, jobs });
  const invalid = result.errors.filter((f) => f.code === REASON.INVALID_JOB);
  assert.equal(invalid.length, 5);
  assert.ok(invalid.every((f) => f.severity === SEVERITY.ERROR && f.jobId === null));
  assert.deepEqual(result.decisions.map((d) => d.id), ['ok']);
  assert.deepEqual(result.toRun, ['ok']);
});

test('20. deps 비배열·비문자 항목은 무시하고 중복 의존성은 한 번만 보고한다', () => {
  const result = validateBatch({
    maxConcurrency: 1,
    jobs: [
      { id: 'a', deps: ['missing', 'missing', 42, null, {}] },
      { id: 'b', deps: 'not-an-array' },
    ],
  });
  const unknown = result.errors.filter((f) => f.code === REASON.UNKNOWN_DEPENDENCY);
  assert.equal(unknown.length, 1);
  assert.equal(unknown[0].jobId, 'a');
  assert.equal(unknown[0].dependencyId, 'missing');
  assert.equal(decisionOf(result, 'a').reasonCode, REASON.ISOLATED_BY_UNKNOWN_DEPENDENCY);
  assert.equal(decisionOf(result, 'b').status, STATUS.RUN);
});

test('21. id에 "->"가 포함돼도 서로 다른 순환을 구분해 모두 보고한다', () => {
  const jobs = [
    { id: 'a->b', deps: ['c'] },
    { id: 'c', deps: ['a->b'] },
    { id: 'a', deps: ['b->c'] },
    { id: 'b->c', deps: ['a'] },
  ];
  const { findings, cycles, cycleJobIds } = inspectGraph(jobs);
  assert.equal(cycles.length, 2);
  assert.equal(findings.filter((f) => f.code === REASON.DEPENDENCY_CYCLE).length, 2);
  assert.deepEqual([...cycleJobIds].sort(), ['a', 'a->b', 'b->c', 'c']);

  const result = validateBatch({ maxConcurrency: 1, jobs });
  assert.equal(result.counts[STATUS.ISOLATED], 4);
  assert.deepEqual(result.toRun, []);
});

test('22. 잘못된 동시성 상한은 trace가 없거나 배열이 아니어도 오류로 보고된다', () => {
  const noTrace = checkConcurrency(undefined, 0);
  assert.equal(noTrace.findings.filter((f) => f.code === REASON.INVALID_CONCURRENCY_LIMIT).length, 1);
  assert.equal(noTrace.maxObserved, 0);
  assert.equal(noTrace.violations, 0);

  const badLimit = checkConcurrency([], 1.5);
  assert.equal(badLimit.findings.filter((f) => f.code === REASON.INVALID_CONCURRENCY_LIMIT).length, 1);

  const result = validateBatch({ maxConcurrency: 2, jobs: [{ id: 'a', deps: [] }] });
  assert.equal(result.ok, true);
  const invalid = validateBatch({ maxConcurrency: 0, jobs: [{ id: 'a', deps: [] }] });
  assert.equal(invalid.errors.filter((f) => f.code === REASON.INVALID_CONCURRENCY_LIMIT).length, 1);
});

test('23. 희소 trace 배열과 null·비객체 이벤트도 예외 없이 경고로 처리한다', () => {
  const trace = [];
  trace[0] = { seq: 1, type: 'start', jobId: 'a' };
  // index 1은 빈 슬롯
  trace[2] = null;
  trace[3] = { seq: 2, type: 'finish', jobId: 'a' };

  const result = validateBatch({ maxConcurrency: 1, jobs: [{ id: 'a', deps: [] }], trace });
  assert.equal(result.ok, true);
  assert.equal(result.concurrency.maxObserved, 1);
  assert.equal(result.concurrency.violations, 0);
  const unknownEvents = result.warnings.filter((f) => f.code === REASON.UNKNOWN_TRACE_EVENT);
  assert.equal(unknownEvents.length, 2);
  assert.ok(result.warnings.some((f) => f.code === REASON.UNKNOWN_TRACE_JOB));
});

test('24. 알 수 없는 추적 이벤트 유형은 전용 경고 코드로 보고하고 활성 집합을 바꾸지 않는다', () => {
  const { findings, maxObserved, violations } = checkConcurrency(
    [
      { seq: 1, type: 'start', jobId: 'a' },
      { seq: 2, type: 'pause', jobId: 'a' },
      { seq: 3, type: 'finish', jobId: 'a' },
    ],
    1,
    new Set(['a']),
  );
  const unknown = findings.filter((f) => f.code === REASON.UNKNOWN_TRACE_EVENT);
  assert.equal(unknown.length, 1);
  assert.equal(unknown[0].severity, SEVERITY.WARNING);
  assert.equal(unknown[0].seq, 2);
  assert.equal(maxObserved, 1);
  assert.equal(violations, 0);
  assert.ok(!findings.some((f) => f.code === REASON.UNFINISHED_ACTIVE_JOBS));
});

test('25. seq가 없거나 비유한 값이면 입력 순서를 보조 키로 사용하고 동률은 입력 순서를 유지한다', () => {
  const { findings, maxObserved, violations } = checkConcurrency(
    [
      { type: 'start', jobId: 'a' },
      { seq: '2', type: 'start', jobId: 'b' },
      { seq: 1, type: 'finish', jobId: 'a' },
    ],
    1,
    new Set(['a', 'b']),
  );
  assert.equal(maxObserved, 2);
  assert.equal(violations, 1);
  assert.equal(findings.filter((f) => f.code === REASON.CONCURRENCY_LIMIT_EXCEEDED)[0].seq, '2');

  const tie = checkConcurrency(
    [
      { seq: 1, type: 'start', jobId: 'a' },
      { seq: 1, type: 'start', jobId: 'b' },
    ],
    1,
    new Set(['a', 'b']),
  );
  assert.equal(tie.maxObserved, 2);
  assert.equal(tie.violations, 1);
  assert.equal(tie.findings.find((f) => f.code === REASON.CONCURRENCY_LIMIT_EXCEEDED).activeJobIds[0], 'a');
});

test('26. 중복 start는 활성 수를 늘리지 않지만 상한 초과 상태의 start마다 위반을 기록한다', () => {
  const { findings, maxObserved, violations } = checkConcurrency(
    [
      { seq: 1, type: 'start', jobId: 'a' },
      { seq: 2, type: 'start', jobId: 'b' },
      { seq: 3, type: 'start', jobId: 'a' },
    ],
    1,
    new Set(['a', 'b']),
  );
  assert.equal(maxObserved, 2);
  assert.equal(violations, 2);
  assert.equal(findings.filter((f) => f.code === REASON.DUPLICATE_START).length, 1);
});

test('27. 완료 작업은 알 수 없는 의존성이 있어도 완료 건너뛰기를 우선하고 하위를 격리하지 않는다', () => {
  const result = validateBatch({
    maxConcurrency: 1,
    jobs: [
      { id: 'a', deps: ['missing'] },
      { id: 'b', deps: ['a'] },
    ],
    completedIds: ['a'],
  });
  assert.equal(decisionOf(result, 'a').status, STATUS.COMPLETED_SKIP);
  assert.equal(decisionOf(result, 'b').status, STATUS.RUN);
  assert.deepEqual(result.toRun, ['b']);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((f) => f.code === REASON.UNKNOWN_DEPENDENCY));
});

test('28. checkConcurrency는 knownJobIds로 Set·배열·null을 모두 받는다', () => {
  const trace = [
    { seq: 1, type: 'start', jobId: 'a' },
    { seq: 2, type: 'finish', jobId: 'a' },
  ];
  assert.equal(checkConcurrency(trace, 1, ['a']).findings.length, 0);
  assert.equal(checkConcurrency(trace, 1, null).findings.length, 0);
  assert.equal(checkConcurrency(trace, 1, new Set(['a'])).findings.length, 0);
  assert.ok(
    checkConcurrency(trace, 1, ['other']).findings.some((f) => f.code === REASON.UNKNOWN_TRACE_JOB),
  );
});

test('29. inspectGraph는 직접 호출 시 중복 id를 첫 항목 기준으로 정리하고 중복 의존성을 한 번만 본다', () => {
  const { findings, cycles } = inspectGraph([
    { id: 'a', deps: ['missing', 'missing'] },
    { id: 'a', deps: ['a'] },
  ]);
  assert.equal(findings.filter((f) => f.code === REASON.UNKNOWN_DEPENDENCY).length, 1);
  assert.equal(cycles.length, 0);
});

test('30. index 모듈은 구현 모듈의 공개 API를 모두 재수출한다', () => {
  for (const name of [
    'SEVERITY',
    'REASON',
    'STATUS',
    'inspectGraph',
    'planBatch',
    'checkConcurrency',
    'validateBatch',
  ]) {
    assert.ok(Object.hasOwn(publicApi, name), `missing export: ${name}`);
  }
  assert.equal(publicApi.validateBatch, validateBatch);
  assert.equal(publicApi.REASON, REASON);
});
