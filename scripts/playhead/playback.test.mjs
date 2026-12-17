import test from "node:test";
import assert from "node:assert/strict";
import {
  wrapFrame,
  snapFrame,
  computeNextFrame,
  computeStep,
  collectClipBoundaryEvents,
  DEFAULT_SNAP_TOLERANCE_FRAMES
} from "./playback.mjs";

function makeCtx(options = {}) {
  const {
    rangeIn = 0,
    rangeOut = 300,
    loopEnabled = false,
    loopIn = null,
    loopOut = null,
    speed = 1,
    start = 30,
    fps = 30,
    snapTolerance = DEFAULT_SNAP_TOLERANCE_FRAMES
  } = options;
  return {
    timelineInfo: { valid: true, totalFrames: 300, fps, clips: [] },
    rangeInfo: { valid: true, in: rangeIn, out: rangeOut },
    loopInfo: { enabled: loopEnabled, valid: loopEnabled, in: loopIn, out: loopOut },
    speedInfo: {
      valid: true,
      speed,
      direction: speed > 0 ? "forward" : speed < 0 ? "reverse" : null
    },
    playheadInfo: { valid: true, frame: start },
    snapTolerance
  };
}

test("wrapFrame: 정방향으로 루프 아웃에 도달하면 루프 인으로 감싼다", () => {
  assert.equal(wrapFrame(100, 10, 100), 10);
  assert.equal(wrapFrame(101, 10, 100), 11);
  assert.equal(wrapFrame(105, 10, 100), 15);
});

test("wrapFrame: 역방향으로 루프 인 아래로 가면 루프 아웃 직전으로 감싼다", () => {
  assert.equal(wrapFrame(9, 10, 100), 99);
  assert.equal(wrapFrame(8, 10, 100), 98);
  assert.equal(wrapFrame(10, 10, 100), 10);
});

test("wrapFrame: 여러 바퀴와 음수 위치도 모듈로로 처리한다", () => {
  assert.equal(wrapFrame(190, 10, 100), 10);
  assert.equal(wrapFrame(-5, 10, 100), 85);
  assert.equal(wrapFrame(10, 10, 10), 10);
});

test("snapFrame: 양수/음수 소수 오차를 반올림하고 -0을 정규화한다", () => {
  const up = snapFrame(30.7);
  assert.equal(up.snapped, 31);
  assert.ok(Math.abs(up.errorFrames - 0.3) < 1e-9);

  const down = snapFrame(30.3);
  assert.equal(down.snapped, 30);
  assert.ok(Math.abs(down.errorFrames + 0.3) < 1e-9);

  const half = snapFrame(-0.5);
  assert.equal(half.snapped, 0);
  assert.ok(Object.is(half.snapped, 0));
  assert.equal(half.errorFrames, 0.5);
});

test("computeNextFrame: 정방향 루프 랩어라운드", () => {
  const next = computeNextFrame(
    {},
    makeCtx({ start: 98, speed: 3, loopEnabled: true, loopIn: 10, loopOut: 100 })
  );
  assert.equal(next.rawFrame, 101);
  assert.equal(next.snappedFrame, 101);
  assert.equal(next.finalFrame, 11);
  assert.equal(next.loopWrapped, true);
  assert.equal(next.wrapDirection, "forward");
  assert.equal(next.direction, "forward");
  assert.equal(next.clamped, false);
  assert.equal(next.snapErrorFrames, 0);
});

test("computeNextFrame: 역방향 루프 랩어라운드", () => {
  const next = computeNextFrame(
    {},
    makeCtx({ start: 12, speed: -3, loopEnabled: true, loopIn: 10, loopOut: 100 })
  );
  assert.equal(next.rawFrame, 9);
  assert.equal(next.finalFrame, 99);
  assert.equal(next.loopWrapped, true);
  assert.equal(next.wrapDirection, "reverse");
  assert.equal(next.direction, "reverse");
});

test("computeNextFrame: 루프 아웃 경계에 정확히 닿으면 랩어라운드", () => {
  const next = computeNextFrame(
    {},
    makeCtx({ start: 99, speed: 1, loopEnabled: true, loopIn: 10, loopOut: 100 })
  );
  assert.equal(next.finalFrame, 10);
  assert.equal(next.loopWrapped, true);
  assert.equal(next.wrapDirection, "forward");
});

test("computeNextFrame: 루프 off에서 상한/하한으로 클램프", () => {
  const high = computeNextFrame({}, makeCtx({ start: 99, speed: 5, rangeIn: 0, rangeOut: 100 }));
  assert.equal(high.rawFrame, 104);
  assert.equal(high.finalFrame, 100);
  assert.equal(high.clamped, true);

  const low = computeNextFrame({}, makeCtx({ start: 1, speed: -5, rangeIn: 0, rangeOut: 100 }));
  assert.equal(low.rawFrame, -4);
  assert.equal(low.finalFrame, 0);
  assert.equal(low.clamped, true);
});

test("computeNextFrame: 저속 0.3배에서 스냅 오차를 프레임/ms로 보고한다", () => {
  const next = computeNextFrame({}, makeCtx({ start: 30, speed: 0.3 }));
  assert.equal(next.rawFrame, 30.3);
  assert.equal(next.snappedFrame, 30);
  assert.equal(next.finalFrame, 30);
  assert.ok(Math.abs(next.snapErrorFrames + 0.3) < 1e-9);
  assert.ok(Math.abs(next.snapErrorMs + 10) < 1e-6);
});

test("computeNextFrame: 역방향 일반 이동은 랩 없이 감소한다", () => {
  const next = computeNextFrame(
    {},
    makeCtx({ start: 50, speed: -2, loopEnabled: true, loopIn: 10, loopOut: 100 })
  );
  assert.equal(next.rawFrame, 48);
  assert.equal(next.finalFrame, 48);
  assert.equal(next.loopWrapped, false);
});

test("computeNextFrame: 스냅 후 랩어라운드되어 경계 프레임이 루프 안으로 들어간다", () => {
  const next = computeNextFrame(
    {},
    makeCtx({ start: 99.6, speed: 0.3, loopEnabled: true, loopIn: 10, loopOut: 100 })
  );
  assert.ok(Math.abs(next.rawFrame - 99.9) < 1e-9);
  assert.equal(next.snappedFrame, 100);
  assert.equal(next.finalFrame, 10);
  assert.equal(next.loopWrapped, true);
});

test("computeStep: 정방향/역방향 정수 스텝을 계산한다", () => {
  const forward = computeStep({ step: { frames: 3 } }, makeCtx({ start: 30 }));
  assert.equal(forward.finalFrame, 33);
  assert.equal(forward.loopWrapped, false);
  assert.equal(forward.clamped, false);

  const backward = computeStep({ step: { frames: -2 } }, makeCtx({ start: 30 }));
  assert.equal(backward.finalFrame, 28);
});

test("computeStep: 루프 on에서 양방향 랩어라운드", () => {
  const forward = computeStep(
    { step: { frames: 2 } },
    makeCtx({ start: 99, loopEnabled: true, loopIn: 10, loopOut: 100 })
  );
  assert.equal(forward.finalFrame, 11);
  assert.equal(forward.loopWrapped, true);
  assert.equal(forward.wrapDirection, "forward");

  const reverse = computeStep(
    { step: { frames: -1 } },
    makeCtx({ start: 10, loopEnabled: true, loopIn: 10, loopOut: 100 })
  );
  assert.equal(reverse.finalFrame, 99);
  assert.equal(reverse.loopWrapped, true);
  assert.equal(reverse.wrapDirection, "reverse");
});

test("computeStep: 루프 off에서 범위 경계로 클램프", () => {
  const high = computeStep(
    { step: { frames: 5 } },
    makeCtx({ start: 98, rangeIn: 20, rangeOut: 100 })
  );
  assert.equal(high.finalFrame, 100);
  assert.equal(high.clamped, true);

  const low = computeStep(
    { step: { frames: -30 } },
    makeCtx({ start: 25, rangeIn: 20, rangeOut: 100 })
  );
  assert.equal(low.finalFrame, 20);
  assert.equal(low.clamped, true);
});

test("computeStep: 정수가 아닌 스텝 요청은 invalid", () => {
  const step = computeStep({ step: { frames: 1.5 } }, makeCtx());
  assert.equal(step.invalid, true);
  assert.equal(step.requestFrames, 1.5);

  const missing = computeStep({ step: { frames: "1" } }, makeCtx());
  assert.equal(missing.invalid, true);
});

test("computeStep: 스텝 요청이 없으면 null", () => {
  assert.equal(computeStep({}, makeCtx()), null);
  assert.equal(computeStep({ step: null }, makeCtx()), null);
});

test("collectClipBoundaryEvents: 정방향 이동은 (from, to] 경계를 통과한다", () => {
  const clips = [
    { id: "c1", startFrame: 0, endFrame: 40, valid: true },
    { id: "c2", startFrame: 40, endFrame: 80, valid: true }
  ];
  const events = collectClipBoundaryEvents(
    clips,
    { startFrame: 39, finalFrame: 41, loopWrapped: false },
    { in: 0, out: 100 },
    "speed"
  );
  assert.equal(events.length, 2);
  assert.deepEqual(
    events.map((e) => [e.frame, e.clipId, e.edge, e.direction]),
    [
      [40, "c1", "end", "forward"],
      [40, "c2", "start", "forward"]
    ]
  );
});

test("collectClipBoundaryEvents: 시작점과 같은 경계는 정방향에서 중복 통과하지 않는다", () => {
  const clips = [{ id: "c1", startFrame: 0, endFrame: 40, valid: true }];
  const events = collectClipBoundaryEvents(
    clips,
    { startFrame: 40, finalFrame: 41, loopWrapped: false },
    { in: 0, out: 100 },
    "speed"
  );
  assert.equal(events.length, 0);
});

test("collectClipBoundaryEvents: 역방향 이동은 [to, from) 경계를 통과한다", () => {
  const clips = [
    { id: "c1", startFrame: 0, endFrame: 40, valid: true },
    { id: "c2", startFrame: 40, endFrame: 80, valid: true }
  ];
  const events = collectClipBoundaryEvents(
    clips,
    { startFrame: 41, finalFrame: 39, loopWrapped: false },
    { in: 0, out: 100 },
    "step"
  );
  assert.equal(events.length, 2);
  assert.ok(events.every((e) => e.direction === "reverse"));
  assert.ok(events.every((e) => e.source === "step"));
});

test("collectClipBoundaryEvents: 랩어라운드 경로의 두 세그먼트를 모두 검사한다", () => {
  const clips = [
    { id: "c1", startFrame: 10, endFrame: 60, valid: true },
    { id: "c2", startFrame: 60, endFrame: 100, valid: true }
  ];
  const events = collectClipBoundaryEvents(
    clips,
    {
      startFrame: 98,
      finalFrame: 11,
      loopWrapped: true,
      wrapDirection: "forward",
      loopIn: 10,
      loopOut: 100
    },
    { in: 10, out: 100 },
    "speed"
  );
  const frames = events.map((e) => e.frame).sort((a, b) => a - b);
  assert.deepEqual(frames, [10, 100]);
  assert.ok(events.every((e) => e.direction === "forward"));
});

test("collectClipBoundaryEvents: 역방향 랩어라운드 경로를 검사한다", () => {
  const clips = [
    { id: "c1", startFrame: 10, endFrame: 60, valid: true },
    { id: "c2", startFrame: 60, endFrame: 100, valid: true }
  ];
  const events = collectClipBoundaryEvents(
    clips,
    {
      startFrame: 12,
      finalFrame: 99,
      loopWrapped: true,
      wrapDirection: "reverse",
      loopIn: 10,
      loopOut: 100
    },
    { in: 10, out: 100 },
    "speed"
  );
  const frames = events.map((e) => e.frame).sort((a, b) => a - b);
  assert.deepEqual(frames, [10, 100]);
  assert.ok(events.every((e) => e.direction === "reverse"));
});

test("collectClipBoundaryEvents: 활성 구간 밖 클립 경계는 제외한다", () => {
  const clips = [
    { id: "c1", startFrame: 0, endFrame: 40, valid: true },
    { id: "c2", startFrame: 40, endFrame: 150, valid: true },
    { id: "c3", startFrame: 150, endFrame: 300, valid: true }
  ];
  const events = collectClipBoundaryEvents(
    clips,
    { startFrame: 35, finalFrame: 45, loopWrapped: false },
    { in: 0, out: 100 },
    "speed"
  );
  assert.deepEqual(
    events.map((e) => e.frame),
    [40, 40]
  );
});
