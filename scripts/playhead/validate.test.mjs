import test from "node:test";
import assert from "node:assert/strict";
import { checkTimeline } from "./checker.mjs";
import { baseInput, codesOf, hasCode } from "./helpers.mjs";

test("타임라인과 기본 입력이 유효하면 통과한다", () => {
  const result = checkTimeline(baseInput());
  assert.equal(result.status, "pass");
  assert.equal(hasCode(result, "TIMELINE_OK"), true);
  assert.equal(hasCode(result, "RANGE_OK"), true);
  assert.equal(hasCode(result, "SPEED_OK"), true);
});

test("타임라인 누락은 TIMELINE_MISSING 오류", () => {
  const result = checkTimeline(baseInput({ timeline: undefined }));
  assert.equal(result.status, "error");
  assert.equal(hasCode(result, "TIMELINE_MISSING"), true);
});

test("총 길이 프레임이 0이거나 정수가 아니면 TIMELINE_TOTAL_INVALID", () => {
  for (const totalFrames of [0, -10, 12.5, "300", null]) {
    const result = checkTimeline(
      baseInput({ timeline: { totalFrames, fps: 30, clips: [] } })
    );
    assert.equal(hasCode(result, "TIMELINE_TOTAL_INVALID"), true, `totalFrames=${totalFrames}`);
  }
});

test("fps가 0 이하이거나 비유한값이면 TIMELINE_FPS_INVALID", () => {
  for (const fps of [0, -30, Number.NaN, Number.POSITIVE_INFINITY, "30"]) {
    const result = checkTimeline(
      baseInput({ timeline: { totalFrames: 300, fps, clips: [] } })
    );
    assert.equal(hasCode(result, "TIMELINE_FPS_INVALID"), true, `fps=${fps}`);
  }
});

test("클립 범위가 음수이거나 역전되거나 총 길이를 넘으면 CLIP_RANGE_INVALID", () => {
  const cases = [
    [{ id: "a", startFrame: -1, endFrame: 10 }],
    [{ id: "b", startFrame: 50, endFrame: 50 }],
    [{ id: "c", startFrame: 80, endFrame: 40 }],
    [{ id: "d", startFrame: 0, endFrame: 301 }],
    [{ id: "e", startFrame: 0.5, endFrame: 10 }]
  ];
  for (const clips of cases) {
    const result = checkTimeline(
      baseInput({ timeline: { totalFrames: 300, fps: 30, clips } })
    );
    assert.equal(hasCode(result, "CLIP_RANGE_INVALID"), true, JSON.stringify(clips));
  }
});

test("겹치는 클립은 CLIP_OVERLAP 경고를 낸다", () => {
  const result = checkTimeline(
    baseInput({
      timeline: {
        totalFrames: 300,
        fps: 30,
        clips: [
          { id: "a", startFrame: 0, endFrame: 100 },
          { id: "b", startFrame: 90, endFrame: 200 }
        ]
      }
    })
  );
  assert.equal(result.status, "warning");
  assert.equal(hasCode(result, "CLIP_OVERLAP"), true);
});

test("인아웃 구간 누락은 RANGE_MISSING 오류", () => {
  const result = checkTimeline(baseInput({ range: undefined }));
  assert.equal(hasCode(result, "RANGE_MISSING"), true);
  assert.equal(result.status, "error");
});

test("인아웃 값이 수가 아니면 RANGE_INVALID_NUMBER", () => {
  const result = checkTimeline(baseInput({ range: { in: "0", out: null } }));
  assert.equal(hasCode(result, "RANGE_INVALID_NUMBER"), true);
});

test("인아웃 음수와 총 길이 초과와 역전을 각각 검출한다", () => {
  const negIn = checkTimeline(baseInput({ range: { in: -1, out: 100 } }));
  assert.equal(hasCode(negIn, "RANGE_IN_NEGATIVE"), true);

  const over = checkTimeline(baseInput({ range: { in: 0, out: 301 } }));
  assert.equal(hasCode(over, "RANGE_OUT_EXCEEDS_TOTAL"), true);

  const reversed = checkTimeline(baseInput({ range: { in: 200, out: 100 } }));
  assert.equal(hasCode(reversed, "RANGE_IN_GE_OUT"), true);

  const equal = checkTimeline(baseInput({ range: { in: 100, out: 100 } }));
  assert.equal(hasCode(equal, "RANGE_IN_GE_OUT"), true);
});

test("소수 인아웃은 RANGE_NON_INTEGER 경고지만 구간 자체는 유효하다", () => {
  const result = checkTimeline(baseInput({ range: { in: 0.5, out: 100.5 } }));
  assert.equal(hasCode(result, "RANGE_NON_INTEGER"), true);
  assert.equal(hasCode(result, "RANGE_OK"), true);
  assert.equal(result.range.valid, true);
  assert.equal(result.status, "warning");
});

test("루프가 꺼져 있으면 LOOP_DISABLED 통과로 처리한다", () => {
  const result = checkTimeline(baseInput({ loop: { enabled: false } }));
  assert.equal(hasCode(result, "LOOP_DISABLED"), true);
  assert.equal(result.loop.enabled, false);
});

test("루프가 켜졌는데 구간이 없으면 LOOP_RANGE_MISSING", () => {
  const result = checkTimeline(baseInput({ loop: { enabled: true } }));
  assert.equal(hasCode(result, "LOOP_RANGE_MISSING"), true);
  assert.equal(result.status, "error");
});

test("루프 길이가 0이거나 역전되면 LOOP_LENGTH_ZERO", () => {
  for (const loop of [
    { enabled: true, in: 50, out: 50 },
    { enabled: true, in: 80, out: 40 }
  ]) {
    const result = checkTimeline(baseInput({ loop }));
    assert.equal(hasCode(result, "LOOP_LENGTH_ZERO"), true, JSON.stringify(loop));
  }
});

test("루프 구간이 인아웃 밖이면 LOOP_OUTSIDE_INOUT", () => {
  const before = checkTimeline(
    baseInput({ range: { in: 50, out: 200 }, loop: { enabled: true, in: 40, out: 150 } })
  );
  assert.equal(hasCode(before, "LOOP_OUTSIDE_INOUT"), true);

  const after = checkTimeline(
    baseInput({ range: { in: 50, out: 200 }, loop: { enabled: true, in: 60, out: 220 } })
  );
  assert.equal(hasCode(after, "LOOP_OUTSIDE_INOUT"), true);
});

test("루프 아웃이 총 길이를 넘으면 LOOP_OUT_EXCEEDS_TOTAL", () => {
  const result = checkTimeline(
    baseInput({
      range: { in: 0, out: 300 },
      loop: { enabled: true, in: 10, out: 301 }
    })
  );
  assert.equal(hasCode(result, "LOOP_OUT_EXCEEDS_TOTAL"), true);
});

test("루프가 켜진 상태에서 루프 구간이 정수가 아니면 LOOP_NON_INTEGER 경고", () => {
  const result = checkTimeline(
    baseInput({ loop: { enabled: true, in: 10.5, out: 100 } })
  );
  assert.equal(hasCode(result, "LOOP_NON_INTEGER"), true);
  assert.equal(hasCode(result, "LOOP_OK"), true);
});

test("플레이헤드 누락/비유한/범위초과를 검출한다", () => {
  assert.equal(hasCode(checkTimeline(baseInput({ playhead: undefined })), "PLAYHEAD_MISSING"), true);
  assert.equal(
    hasCode(checkTimeline(baseInput({ playhead: { frame: "30" } })), "PLAYHEAD_INVALID"),
    true
  );
  assert.equal(
    hasCode(checkTimeline(baseInput({ playhead: { frame: -1 } })), "PLAYHEAD_OUT_OF_TOTAL"),
    true
  );
  assert.equal(
    hasCode(checkTimeline(baseInput({ playhead: { frame: 301 } })), "PLAYHEAD_OUT_OF_TOTAL"),
    true
  );
});

test("소수 플레이헤드는 PLAYHEAD_NOT_INTEGER 경고를 낸다", () => {
  const result = checkTimeline(baseInput({ playhead: { frame: 30.4 } }));
  assert.equal(hasCode(result, "PLAYHEAD_NOT_INTEGER"), true);
  assert.equal(result.playhead.valid, true);
});

test("플레이헤드가 인아웃 밖이면 PLAYHEAD_OUTSIDE_RANGE 경고", () => {
  const result = checkTimeline(
    baseInput({ playhead: { frame: 20 }, range: { in: 50, out: 200 } })
  );
  assert.equal(hasCode(result, "PLAYHEAD_OUTSIDE_RANGE"), true);
  assert.equal(result.status, "warning");
});

test("플레이헤드가 루프 밖이면 PLAYHEAD_OUTSIDE_LOOP 경고", () => {
  const result = checkTimeline(
    baseInput({ playhead: { frame: 5 }, loop: { enabled: true, in: 20, out: 100 } })
  );
  assert.equal(hasCode(result, "PLAYHEAD_OUTSIDE_LOOP"), true);
});

test("속도 0, 범위 밖, 비유한값을 검출한다", () => {
  assert.equal(hasCode(checkTimeline(baseInput({ speed: 0 })), "SPEED_ZERO"), true);
  assert.equal(hasCode(checkTimeline(baseInput({ speed: 0.24 })), "SPEED_OUT_OF_RANGE"), true);
  assert.equal(hasCode(checkTimeline(baseInput({ speed: 4.01 })), "SPEED_OUT_OF_RANGE"), true);
  assert.equal(hasCode(checkTimeline(baseInput({ speed: 8 })), "SPEED_OUT_OF_RANGE"), true);
  assert.equal(
    hasCode(checkTimeline(baseInput({ speed: Number.NaN })), "SPEED_INVALID"),
    true
  );
  assert.equal(hasCode(checkTimeline(baseInput({ speed: undefined })), "SPEED_MISSING"), true);
});

test("속도 경계값 0.25, 4, -0.25, -4는 유효하다", () => {
  for (const speed of [0.25, 4, -0.25, -4]) {
    const result = checkTimeline(baseInput({ speed }));
    assert.equal(hasCode(result, "SPEED_OK"), true, `speed=${speed}`);
    assert.equal(result.speed.valid, true, `speed=${speed}`);
  }
});

test("현재 상태가 알 수 없는 값이면 STATE_INVALID", () => {
  const result = checkTimeline(baseInput({ state: "paused" }));
  assert.equal(hasCode(result, "STATE_INVALID"), true);
  assert.equal(result.status, "error");
});

test("셔틀 상태에 방향이 없으면 SHUTTLE_DIRECTION_INVALID", () => {
  const result = checkTimeline(baseInput({ state: "shuttle", shuttle: {} }));
  assert.equal(hasCode(result, "SHUTTLE_DIRECTION_INVALID"), true);
});

test("셔틀 방향이 속도 부호와 다르면 SHUTTLE_DIRECTION_CONFLICT", () => {
  const result = checkTimeline(
    baseInput({ state: "shuttle", speed: 2, shuttle: { direction: -1 } })
  );
  assert.equal(hasCode(result, "SHUTTLE_DIRECTION_CONFLICT"), true);
  assert.equal(result.status, "error");
});

test("같은 상태로의 전이는 TRANSITION_NOOP 경고", () => {
  const result = checkTimeline(
    baseInput({ state: "playing", transition: { to: "playing" } })
  );
  assert.equal(hasCode(result, "TRANSITION_NOOP"), true);
  assert.equal(result.status, "warning");
});

test("알 수 없는 전이 대상은 TRANSITION_TARGET_INVALID", () => {
  const result = checkTimeline(
    baseInput({ state: "stopped", transition: { to: "rewind" } })
  );
  assert.equal(hasCode(result, "TRANSITION_TARGET_INVALID"), true);
});

test("재생 전이 시 속도가 유효하지 않으면 TRANSITION_SPEED_REQUIRED", () => {
  const result = checkTimeline(
    baseInput({ state: "stopped", speed: 0, transition: { to: "playing" } })
  );
  assert.equal(hasCode(result, "TRANSITION_SPEED_REQUIRED"), true);
  assert.equal(hasCode(result, "SPEED_ZERO"), true);
});

test("셔틀 전이 시 방향이 없으면 TRANSITION_SHUTTLE_DIRECTION_REQUIRED", () => {
  const result = checkTimeline(
    baseInput({ state: "stopped", speed: 2, transition: { to: "shuttle" } })
  );
  assert.equal(hasCode(result, "TRANSITION_SHUTTLE_DIRECTION_REQUIRED"), true);
});

test("유효한 상태 전이는 TRANSITION_OK와 변경 플래그를 남긴다", () => {
  const result = checkTimeline(
    baseInput({
      state: "playing",
      speed: -2,
      shuttle: { direction: -1 },
      transition: { to: "shuttle" }
    })
  );
  assert.equal(hasCode(result, "TRANSITION_OK"), true);
  assert.equal(result.computed.state.current, "playing");
  assert.equal(result.computed.state.requested, "shuttle");
  assert.equal(result.computed.state.next, "shuttle");
  assert.equal(result.computed.state.changed, true);
});

test("오류가 있으면 통과 항목이 있어도 상태는 error다", () => {
  const result = checkTimeline(baseInput({ speed: 0 }));
  assert.equal(result.status, "error");
  assert.ok(codesOf(result, "pass").length > 0);
});
