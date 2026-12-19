import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCursorPlan,
  compareTasks,
  hash32,
  normalizeHexColor,
  runSamples,
  SYNTHETIC_SAMPLES,
  DEFAULT_POLICY,
  DEFAULT_PALETTE,
  MAX_CURSORS,
} from '../src/modules/ai-cursor-plan.mjs';

const approx = (actual, expected, eps = 1e-6) => {
  assert.ok(Math.abs(actual - expected) <= eps, `expected ${actual} ≈ ${expected}`);
};

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  } else if (Array.isArray(value)) {
    for (const item of value) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}

const baseInput = () => ({
  canvas: { width: 1920, height: 1080 },
  tasks: [
    { id: 't1', label: '클립 선택', atMs: 0, target: { x: 400, y: 300 } },
    { id: 't2', label: '자르기', atMs: 1000, target: { x: 1200, y: 500 } },
    { id: 't3', label: '색보정', atMs: 2400, target: { x: 1600, y: 800 }, speedPxPerSec: 1200 },
  ],
});

test('작업 단위별 커서(색·라벨·목표·경로·속도) 계획을 만든다', () => {
  const plan = buildCursorPlan(baseInput());
  assert.equal(plan.ok, true);
  assert.equal(plan.status, '통과');
  assert.deepEqual(plan.reasonCodes, []);
  assert.deepEqual(plan.canvas, { width: 1920, height: 1080 });
  assert.equal(plan.cursorCount, 3);
  assert.equal(plan.summary.taskCount, 3);
  assert.equal(plan.summary.cursorCount, 3);
  assert.equal(plan.summary.capped, false);
  assert.equal(plan.timeline.length, 3);

  const [c1, c2, c3] = plan.cursors;
  assert.equal(c1.id, 'cursor-1');
  assert.equal(c1.index, 0);
  assert.equal(c1.color, DEFAULT_PALETTE[0]);
  assert.equal(c1.label, '커서 1');
  assert.deepEqual(c1.taskIds, ['t1']);
  assert.equal(c2.color, DEFAULT_PALETTE[1]);
  assert.equal(c3.color, DEFAULT_PALETTE[2]);

  const m1 = c1.moves[0];
  assert.equal(m1.taskId, 't1');
  assert.equal(m1.label, '클립 선택');
  assert.deepEqual(m1.from, { x: 0, y: 0 });
  assert.deepEqual(m1.to, { x: 400, y: 300 });
  approx(m1.distancePx, 500);
  assert.equal(m1.speedPxPerSec, DEFAULT_POLICY.defaultSpeedPxPerSec);
  approx(m1.durationMs, 625);
  assert.equal(m1.startMs, 0);
  approx(m1.endMs, 625);
  assert.equal(m1.path.length, DEFAULT_POLICY.pathSteps + 1);
  assert.deepEqual({ x: m1.path[0].x, y: m1.path[0].y }, m1.from);
  assert.deepEqual({ x: m1.path.at(-1).x, y: m1.path.at(-1).y }, m1.to);
  assert.equal(m1.path[0].atMs, m1.startMs);
  assert.equal(m1.path.at(-1).atMs, m1.endMs);

  // 세 번째 작업은 지정 속도 1200px/s 로 계산된다.
  const m3 = c3.moves[0];
  assert.equal(m3.speedPxPerSec, 1200);
  const expected3 = (Math.hypot(1600 - 0, 800 - 0) / 1200) * 1000;
  approx(m3.durationMs, Math.round(expected3 * 1000) / 1000, 1e-3);

  // 타임라인은 시작 시각 순으로 정렬된다.
  const starts = plan.timeline.map((m) => m.startMs);
  assert.deepEqual(starts, [...starts].sort((a, b) => a - b));
});

test('입력 배열 순서를 바꿔도 결과가 완전히 동일하다(결정적 경로)', () => {
  const input = baseInput();
  const permuted = { ...input, tasks: [...input.tasks].reverse() };
  const a = buildCursorPlan(input);
  const b = buildCursorPlan(permuted);
  assert.deepEqual(a, b);
  assert.deepEqual(a, buildCursorPlan(input));
  assert.deepEqual(a.timeline.map((m) => m.path), b.timeline.map((m) => m.path));
});

test('경로는 시작/끝점을 정확히 잇고 시각이 단조 증가하며 캔버스 안에 머문다', () => {
  const plan = buildCursorPlan({
    canvas: { width: 640, height: 480 },
    policy: { pathSteps: 16, curveStrength: 0.4 },
    tasks: [
      { id: 'edge-a', target: { x: 1, y: 1 } },
      { id: 'edge-b', target: { x: 639, y: 1 } },
      { id: 'edge-c', target: { x: 639, y: 479 } },
    ],
  });
  assert.equal(plan.ok, true);
  for (const cursor of plan.cursors) {
    for (const move of cursor.moves) {
      assert.equal(move.path.length, 17);
      assert.deepEqual({ x: move.path[0].x, y: move.path[0].y }, move.from);
      assert.deepEqual({ x: move.path.at(-1).x, y: move.path.at(-1).y }, move.to);
      assert.equal(move.path[0].t, 0);
      assert.equal(move.path.at(-1).t, 1);
      let prevAt = -Infinity;
      for (const p of move.path) {
        assert.ok(p.x >= 0 && p.x <= 640, `x 범위 초과: ${p.x}`);
        assert.ok(p.y >= 0 && p.y <= 480, `y 범위 초과: ${p.y}`);
        assert.ok(p.atMs >= prevAt, '경로 시각이 역행했습니다.');
        prevAt = p.atMs;
      }
      assert.equal(move.path[0].atMs, move.startMs);
      assert.equal(move.path.at(-1).atMs, move.endMs);
    }
  }
});

test('curveStrength가 0이면 경로가 직선 위에 놓인다', () => {
  const plan = buildCursorPlan({
    policy: { curveStrength: 0 },
    tasks: [{ id: 't1', target: { x: 300, y: 400 } }],
  });
  assert.equal(plan.ok, true);
  const move = plan.cursors[0].moves[0];
  for (const p of move.path) {
    // (0,0) → (300,400) 직선: 4x = 3y 관계를 만족해야 한다(좌표 3자리 반올림 허용).
    approx(4 * p.x, 3 * p.y, 1e-2);
  }
});

test('같은 좌표로의 이동은 거리·시간 0으로 안전하게 처리한다', () => {
  const plan = buildCursorPlan({
    policy: { startPoint: { x: 100, y: 100 } },
    tasks: [{ id: 't1', target: { x: 100, y: 100 } }],
  });
  assert.equal(plan.ok, true);
  const move = plan.cursors[0].moves[0];
  assert.equal(move.distancePx, 0);
  assert.equal(move.durationMs, 0);
  assert.equal(move.startMs, 0);
  assert.equal(move.endMs, 0);
  assert.equal(move.durationClamped, false);
  assert.ok(move.path.every((p) => p.x === 100 && p.y === 100));
  assert.ok(move.path.every((p) => p.atMs === 0));
});

test('커서 개수 상한: 초과 작업은 기존 커서에 순환 배정되고 경고를 남긴다', () => {
  const tasks = [1, 2, 3, 4, 5].map((n) => ({
    id: `t${n}`,
    atMs: 0,
    target: { x: n * 100, y: n * 50 },
  }));
  const plan = buildCursorPlan({
    canvas: { width: 1280, height: 720 },
    policy: { maxCursors: 2 },
    tasks,
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.status, '경고');
  assert.deepEqual(plan.reasonCodes, ['커서_상한_적용']);
  assert.equal(plan.cursorCount, 2);
  assert.equal(plan.summary.capped, true);
  assert.deepEqual(plan.cursors[0].taskIds, ['t1', 't3', 't5']);
  assert.deepEqual(plan.cursors[1].taskIds, ['t2', 't4']);
  const assigned = plan.cursors.flatMap((c) => c.taskIds);
  assert.deepEqual([...assigned].sort(), ['t1', 't2', 't3', 't4', 't5']);
  assert.equal(new Set(assigned).size, 5);

  // 상한은 최대 8까지 허용한다.
  const badHigh = buildCursorPlan({ policy: { maxCursors: MAX_CURSORS + 1 }, tasks });
  assert.equal(badHigh.ok, false);
  assert.ok(badHigh.reasonCodes.includes('정책_설정_오류'));
  const badZero = buildCursorPlan({ policy: { maxCursors: 0 }, tasks });
  assert.equal(badZero.ok, false);
  assert.ok(badZero.reasonCodes.includes('정책_설정_오류'));
  const badFloat = buildCursorPlan({ policy: { maxCursors: 1.5 }, tasks });
  assert.equal(badFloat.ok, false);
  assert.ok(badFloat.reasonCodes.includes('정책_설정_오류'));
});

test('한 커서에 배정된 작업은 간격(taskGapMs)과 atMs를 지켜 순차 실행된다', () => {
  const plan = buildCursorPlan({
    policy: { maxCursors: 1, taskGapMs: 200, minDurationMs: 100 },
    tasks: [
      { id: 't1', atMs: 0, target: { x: 80, y: 0 } }, // 800px/s → 100ms
      { id: 't2', atMs: 50, target: { x: 160, y: 0 } }, // 이전 종료+간격(300ms) 이후
      { id: 't3', atMs: 5000, target: { x: 240, y: 0 } }, // atMs가 더 늦음
    ],
  });
  assert.equal(plan.ok, true);
  const [c] = plan.cursors;
  assert.deepEqual(c.taskIds, ['t1', 't2', 't3']);
  const [m1, m2, m3] = c.moves;
  assert.equal(m1.startMs, 0);
  assert.equal(m1.endMs, 100);
  assert.equal(m2.startMs, 300);
  assert.equal(m2.endMs, 400);
  assert.equal(m3.startMs, 5000);
  assert.equal(m3.endMs, 5100);
  assert.deepEqual(m2.from, m1.to);
  assert.deepEqual(m3.from, m2.to);
  assert.equal(c.startMs, 0);
  assert.equal(c.endMs, 5100);
});

test('작업별 속도 지정과 최소 이동 시간 보정이 동작한다', () => {
  const fast = buildCursorPlan({
    policy: { minDurationMs: 400 },
    tasks: [{ id: 't1', target: { x: 5, y: 0 }, speedPxPerSec: 200 }],
  });
  assert.equal(fast.ok, true);
  const move = fast.cursors[0].moves[0];
  approx(move.durationMs, 400);
  assert.equal(move.durationClamped, true);
  assert.equal(move.speedPxPerSec, 200);

  const tooFast = buildCursorPlan({
    tasks: [{ id: 't1', target: { x: 10, y: 10 }, speedPxPerSec: 9999 }],
  });
  assert.equal(tooFast.ok, false);
  assert.deepEqual(tooFast.reasonCodes, ['속도_범위_초과']);

  const zero = buildCursorPlan({
    tasks: [{ id: 't1', target: { x: 10, y: 10 }, speedPxPerSec: 0 }],
  });
  assert.equal(zero.ok, false);
  assert.deepEqual(zero.reasonCodes, ['속도_오류']);
});

test('색상: 기본 팔레트 순환, 사용자 팔레트, 작업 색상 덮어쓰기와 정규화', () => {
  const tasks = [1, 2, 3, 4].map((n) => ({
    id: `t${n}`,
    atMs: 0,
    target: { x: n * 50, y: 50 },
  }));
  const custom = buildCursorPlan({
    policy: { maxCursors: 4, palette: ['#111111', '#222'] },
    tasks,
  });
  assert.equal(custom.ok, true);
  assert.deepEqual(
    custom.cursors.map((c) => c.color),
    ['#111111', '#222222', '#111111', '#222222']
  );

  const overridden = buildCursorPlan({
    tasks: [{ id: 't1', color: '#ABC', target: { x: 10, y: 10 } }],
  });
  assert.equal(overridden.ok, true);
  assert.equal(overridden.cursors[0].color, '#aabbcc');
  assert.equal(overridden.cursors[0].moves[0].color, '#aabbcc');

  const bad = buildCursorPlan({
    tasks: [{ id: 't1', color: 'red', target: { x: 10, y: 10 } }],
  });
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.reasonCodes, ['색상_형식_오류']);

  const badPalette = buildCursorPlan({
    policy: { palette: ['#fff', 'nope'] },
    tasks,
  });
  assert.equal(badPalette.ok, false);
  assert.deepEqual(badPalette.reasonCodes, ['정책_설정_오류']);
});

test('동시각 작업은 sequence → ID 순으로 결정적으로 정렬된다', () => {
  const plan = buildCursorPlan({
    policy: { maxCursors: 4 },
    tasks: [
      { id: 'b', atMs: 100, target: { x: 10, y: 10 } },
      { id: 'a', atMs: 100, target: { x: 20, y: 20 } },
      { id: 'seq2', atMs: 100, sequence: 2, target: { x: 30, y: 30 } },
      { id: 'seq1', atMs: 100, sequence: 1, target: { x: 40, y: 40 } },
    ],
  });
  assert.equal(plan.ok, true);
  assert.deepEqual(
    plan.cursors.map((c) => c.taskIds[0]),
    ['seq1', 'seq2', 'a', 'b']
  );
  // 모두 atMs=100 에 시작한다.
  assert.ok(plan.timeline.every((m) => m.startMs === 100));

  const a = { id: 'b', atMs: 1, sequence: 2 };
  const b = { id: 'a', atMs: 1, sequence: 2 };
  assert.ok(compareTasks(a, b) > 0);
  assert.ok(compareTasks(b, a) < 0);
  assert.equal(compareTasks(a, { ...a }), 0);
});

test('입력 검증 오류를 결정적으로 보고한다', () => {
  assert.deepEqual(buildCursorPlan(null).reasonCodes, ['빈_입력']);
  assert.deepEqual(buildCursorPlan([]).reasonCodes, ['빈_입력']);

  const badCanvas = buildCursorPlan({ canvas: { width: 0, height: 100 }, tasks: [] });
  assert.equal(badCanvas.ok, false);
  assert.ok(badCanvas.reasonCodes.includes('캔버스_설정_오류'));

  const notArray = buildCursorPlan({ tasks: {} });
  assert.equal(notArray.ok, false);
  assert.deepEqual(notArray.reasonCodes, ['작업_목록_오류']);

  const missingId = buildCursorPlan({ tasks: [{ target: { x: 1, y: 1 } }] });
  assert.equal(missingId.ok, false);
  assert.deepEqual(missingId.reasonCodes, ['작업_ID_오류']);

  const duplicate = buildCursorPlan({
    tasks: [
      { id: 'dup', target: { x: 1, y: 1 } },
      { id: 'dup', target: { x: 2, y: 2 } },
    ],
  });
  assert.equal(duplicate.ok, false);
  assert.deepEqual(duplicate.reasonCodes, ['작업_ID_중복']);

  const badTarget = buildCursorPlan({
    tasks: [{ id: 't1', target: { x: 'a', y: 2 } }],
  });
  assert.equal(badTarget.ok, false);
  assert.deepEqual(badTarget.reasonCodes, ['목표_좌표_오류']);

  const outOfBounds = buildCursorPlan({
    canvas: { width: 100, height: 100 },
    tasks: [{ id: 't1', target: { x: 101, y: 50 } }],
  });
  assert.equal(outOfBounds.ok, false);
  assert.deepEqual(outOfBounds.reasonCodes, ['좌표_범위_초과']);

  const negativeAt = buildCursorPlan({
    tasks: [{ id: 't1', atMs: -1, target: { x: 10, y: 10 } }],
  });
  assert.equal(negativeAt.ok, false);
  assert.deepEqual(negativeAt.reasonCodes, ['작업_필드_오류']);

  const badSequence = buildCursorPlan({
    tasks: [{ id: 't1', sequence: 'first', target: { x: 10, y: 10 } }],
  });
  assert.equal(badSequence.ok, false);
  assert.deepEqual(badSequence.reasonCodes, ['작업_필드_오류']);

  const badLabel = buildCursorPlan({
    tasks: [{ id: 't1', label: 123, target: { x: 10, y: 10 } }],
  });
  assert.equal(badLabel.ok, false);
  assert.deepEqual(badLabel.reasonCodes, ['작업_필드_오류']);

  const badPolicyCases = [
    { minSpeedPxPerSec: 1000, maxSpeedPxPerSec: 500 },
    { defaultSpeedPxPerSec: 10 },
    { defaultSpeedPxPerSec: 5000 },
    { pathSteps: 1 },
    { pathSteps: 65 },
    { curveStrength: -0.1 },
    { curveStrength: 0.6 },
    { taskGapMs: -1 },
    { minDurationMs: -1 },
    { startPoint: { x: 5000, y: 0 } },
    { startPoint: { x: 0 } },
    { palette: [] },
  ];
  for (const policy of badPolicyCases) {
    const p = buildCursorPlan({ policy, tasks: [] });
    assert.equal(p.ok, false, `정책 오류 기대: ${JSON.stringify(policy)}`);
    assert.ok(p.reasonCodes.includes('정책_설정_오류'));
  }
});

test('작업이 없으면 빈 계획을 정상 반환한다', () => {
  const plan = buildCursorPlan({ tasks: [] });
  assert.equal(plan.ok, true);
  assert.equal(plan.status, '통과');
  assert.equal(plan.cursorCount, 0);
  assert.deepEqual(plan.cursors, []);
  assert.deepEqual(plan.timeline, []);
  assert.equal(plan.summary.taskCount, 0);
  assert.equal(plan.summary.makespanMs, 0);

  const noTasks = buildCursorPlan({});
  assert.equal(noTasks.ok, true);
  assert.equal(noTasks.cursorCount, 0);
});

test('startPoint와 pathSteps 정책이 계획에 반영된다', () => {
  const plan = buildCursorPlan({
    canvas: { width: 800, height: 600 },
    policy: { startPoint: { x: 200, y: 150 }, pathSteps: 4 },
    tasks: [{ id: 't1', target: { x: 600, y: 450 } }],
  });
  assert.equal(plan.ok, true);
  const move = plan.cursors[0].moves[0];
  assert.deepEqual(move.from, { x: 200, y: 150 });
  assert.equal(move.path.length, 5);
  assert.equal(plan.summary.pathSteps, 4);
});

test('입력을 변경하지 않고 결과는 JSON 직렬화 가능하다', () => {
  const input = deepFreeze(baseInput());
  const plan = buildCursorPlan(input);
  assert.equal(plan.ok, true);
  const roundTrip = JSON.parse(JSON.stringify(plan));
  assert.deepEqual(roundTrip, plan);
  assert.equal(input.tasks[0].id, 't1');
  assert.equal(input.tasks[0].target.x, 400);
});

test('보조 함수(hash32, normalizeHexColor)가 결정적이다', () => {
  assert.equal(hash32('abc'), hash32('abc'));
  assert.notEqual(hash32('abc'), hash32('abd'));
  assert.ok(Number.isInteger(hash32('abc')) && hash32('abc') >= 0);
  assert.equal(normalizeHexColor('#ABC'), '#aabbcc');
  assert.equal(normalizeHexColor(' #123456 '), '#123456');
  assert.equal(normalizeHexColor('#12345'), null);
  assert.equal(normalizeHexColor('blue'), null);
  assert.equal(normalizeHexColor(123), null);
});

test('정책 기본값과 합성 샘플이 기대대로 동작한다', () => {
  assert.equal(DEFAULT_POLICY.maxCursors, 4);
  assert.equal(MAX_CURSORS, 8);
  assert.equal(DEFAULT_PALETTE.length, MAX_CURSORS);
  assert.ok(DEFAULT_POLICY.minSpeedPxPerSec < DEFAULT_POLICY.defaultSpeedPxPerSec);
  assert.ok(DEFAULT_POLICY.defaultSpeedPxPerSec < DEFAULT_POLICY.maxSpeedPxPerSec);

  const results = runSamples();
  assert.equal(results.length, SYNTHETIC_SAMPLES.length);
  const byName = Object.fromEntries(results.map((r) => [r.name, r]));
  assert.equal(byName['작업-3건-기본'].ok, true);
  assert.equal(byName['작업-3건-기본'].status, '통과');
  assert.equal(byName['작업-3건-기본'].cursorCount, 3);
  assert.equal(byName['커서-상한-재사용'].status, '경고');
  assert.deepEqual(byName['커서-상한-재사용'].reasonCodes, ['커서_상한_적용']);
  assert.equal(byName['커서-상한-재사용'].cursorCount, 2);
  assert.deepEqual(byName['커서-상한-재사용'].cursorTaskIds, [
    ['t1', 't3', 't5'],
    ['t2', 't4'],
  ]);
  assert.equal(byName['동시각-정렬'].ok, true);
  assert.deepEqual(
    byName['동시각-정렬'].cursorTaskIds.map((ids) => ids[0]),
    ['m-task', 'm-task-2', 'a-task', 'z-task']
  );
  assert.equal(byName['속도-하한-보정'].ok, true);
  assert.equal(byName['속도-하한-보정'].makespanMs, 400);
  assert.equal(byName['좌표-오류'].ok, false);
  assert.deepEqual(byName['좌표-오류'].reasonCodes, ['좌표_범위_초과']);

  assert.deepEqual(runSamples(), results);
});
