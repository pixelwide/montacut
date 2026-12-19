import test from "node:test";
import assert from "node:assert/strict";
import {
  AUDIO_SYNC_OFFSET_NUDGE_VERSION,
  OFFSET_MIN_MS,
  OFFSET_MAX_MS,
  OFFSET_STEPS,
  DEFAULT_STEP_MS,
  SUPPORTED_FPS,
  BATCH_MODES,
  validateFps,
  validateStepMs,
  clampOffsetMs,
  msToFrames,
  framesToMs,
  snapOffsetToFrame,
  createOffsetNudgeState,
  nudgeOffset,
  setOffset,
  resetOffset,
  setStep,
  setFps,
  formatOffsetMs,
  getNudgeView,
  applyBatchOffset,
  nudgeBatchOffset,
  executeOffsetNudgeCommand,
  runOffsetNudgeRecipe,
  executeBatchOffsetCommand,
  runBatchOffsetRecipe,
  serializeOffsetNudgeState,
  deserializeOffsetNudgeState,
} from "../src/modules/audio-sync-offset-nudge.mjs";

test("constants match contract", () => {
  assert.equal(AUDIO_SYNC_OFFSET_NUDGE_VERSION, 1);
  assert.equal(OFFSET_MIN_MS, -2000);
  assert.equal(OFFSET_MAX_MS, 2000);
  assert.deepEqual([...OFFSET_STEPS], [1, 5, 10, 50]);
  assert.equal(DEFAULT_STEP_MS, 10);
  assert.deepEqual([...SUPPORTED_FPS], [24, 25, 30, 60]);
  assert.deepEqual(BATCH_MODES, { RELATIVE: "relative", ABSOLUTE: "absolute" });
  assert.ok(Object.isFrozen(OFFSET_STEPS));
  assert.ok(Object.isFrozen(SUPPORTED_FPS));
});

test("createOffsetNudgeState defaults and clamps", () => {
  const s = createOffsetNudgeState();
  assert.deepEqual(s, { version: 1, offsetMs: 0, fps: null, stepMs: 10 });
  assert.ok(Object.isFrozen(s));

  assert.equal(createOffsetNudgeState({ offsetMs: 2500 }).offsetMs, 2000);
  assert.equal(createOffsetNudgeState({ offsetMs: -9999 }).offsetMs, -2000);
  assert.equal(createOffsetNudgeState({ offsetMs: 125.5, fps: 30, stepMs: 5 }).offsetMs, 125.5);
  assert.equal(createOffsetNudgeState({ fps: 60 }).fps, 60);
});

test("createOffsetNudgeState rejects invalid input types and values", () => {
  assert.throws(() => createOffsetNudgeState(null), TypeError);
  assert.throws(() => createOffsetNudgeState({ offsetMs: NaN }), TypeError);
  assert.throws(() => createOffsetNudgeState({ offsetMs: "10" }), TypeError);
  assert.throws(() => createOffsetNudgeState({ offsetMs: null }), TypeError);
  assert.throws(() => createOffsetNudgeState({ offsetMs: Infinity }), TypeError);
  assert.throws(() => createOffsetNudgeState({ fps: "30" }), TypeError);
  assert.throws(() => createOffsetNudgeState({ fps: 29.97 }), RangeError);
  assert.throws(() => createOffsetNudgeState({ stepMs: 2 }), RangeError);
  assert.throws(() => createOffsetNudgeState({ stepMs: null }), TypeError);
});

test("clampOffsetMs bounds and invalid input", () => {
  assert.equal(clampOffsetMs(-2000), -2000);
  assert.equal(clampOffsetMs(2000), 2000);
  assert.equal(clampOffsetMs(2001), 2000);
  assert.equal(clampOffsetMs(-2001), -2000);
  assert.equal(clampOffsetMs(12.34567), 12.346);
  assert.throws(() => clampOffsetMs(NaN), TypeError);
  assert.throws(() => clampOffsetMs("0"), TypeError);
  assert.throws(() => clampOffsetMs(null), TypeError);
});

test("nudgeOffset supports 1/5/10/50ms steps both directions", () => {
  let s = createOffsetNudgeState({ stepMs: 1 });
  for (const step of OFFSET_STEPS) {
    s = nudgeOffset(s, step, 1);
    const afterPlus = s.offsetMs;
    s = nudgeOffset(s, step, -1);
    assert.equal(s.offsetMs, afterPlus - step);
  }
  s = resetOffset(s);
  assert.equal(nudgeOffset(s, 1, 1).offsetMs, 1);
  assert.equal(nudgeOffset(s, 5, -1).offsetMs, -5);
  assert.equal(nudgeOffset(s, 10).offsetMs, 10);
  assert.equal(nudgeOffset(s, 50, -1).offsetMs, -50);
});

test("nudgeOffset clamps at ±2000ms", () => {
  const high = createOffsetNudgeState({ offsetMs: 1990 });
  assert.equal(nudgeOffset(high, 50, 1).offsetMs, 2000);
  assert.equal(nudgeOffset(high, 1, 1).offsetMs, 1991);
  const atHigh = createOffsetNudgeState({ offsetMs: 2000 });
  assert.equal(nudgeOffset(atHigh, 1, 1).offsetMs, 2000);
  const low = createOffsetNudgeState({ offsetMs: -1990 });
  assert.equal(nudgeOffset(low, 50, -1).offsetMs, -2000);
  const atLow = createOffsetNudgeState({ offsetMs: -2000 });
  assert.equal(nudgeOffset(atLow, 5, -1).offsetMs, -2000);
});

test("nudgeOffset rejects invalid step, direction, and state", () => {
  const s = createOffsetNudgeState();
  for (const bad of [0, 2, 20, 100, -5, "5", null, undefined, NaN]) {
    assert.throws(() => nudgeOffset(s, bad, 1), (err) => err instanceof TypeError || err instanceof RangeError);
  }
  for (const bad of [0, 2, -2, "1", null, NaN]) {
    assert.throws(() => nudgeOffset(s, 5, bad), (err) => err instanceof TypeError || err instanceof RangeError);
  }
  assert.throws(() => nudgeOffset(null, 5, 1), TypeError);
  assert.throws(() => nudgeOffset({ offsetMs: "0" }, 5, 1), TypeError);
});

test("setOffset clamps and rejects NaN/string/null", () => {
  const s = createOffsetNudgeState();
  assert.equal(setOffset(s, 2500).offsetMs, 2000);
  assert.equal(setOffset(s, -2500).offsetMs, -2000);
  assert.equal(setOffset(s, 0.1234).offsetMs, 0.123);
  for (const bad of [NaN, "12", null, undefined, Infinity, -Infinity, true, {}]) {
    assert.throws(() => setOffset(s, bad), TypeError);
  }
  assert.equal(s.offsetMs, 0, "input state must not mutate");
});

test("resetOffset returns to 0 and keeps fps/step", () => {
  const s = createOffsetNudgeState({ offsetMs: -850, fps: 30, stepMs: 5 });
  const r = resetOffset(s);
  assert.equal(r.offsetMs, 0);
  assert.equal(r.fps, 30);
  assert.equal(r.stepMs, 5);
  assert.equal(s.offsetMs, -850);
});

test("setStep and setFps validate and are immutable", () => {
  const s = createOffsetNudgeState({ fps: 24, stepMs: 1 });
  const stepped = setStep(s, 50);
  assert.equal(stepped.stepMs, 50);
  assert.equal(s.stepMs, 1);
  assert.throws(() => setStep(s, 25), RangeError);
  assert.throws(() => setStep(s, null), TypeError);

  const reframed = setFps(s, 60);
  assert.equal(reframed.fps, 60);
  assert.equal(s.fps, 24);
  assert.throws(() => setFps(s, 29.97), RangeError);
  assert.throws(() => setFps(s, "30"), TypeError);
  assert.throws(() => setFps(s, null), TypeError);
});

test("validateFps accepts only 24/25/30/60", () => {
  for (const fps of SUPPORTED_FPS) assert.equal(validateFps(fps), fps);
  for (const bad of [0, -30, 29.97, 23.976, 50, 120, 240]) {
    assert.throws(() => validateFps(bad), RangeError);
  }
  for (const bad of ["30", null, undefined, NaN, Infinity]) {
    assert.throws(() => validateFps(bad), TypeError);
  }
});

test("validateStepMs accepts only 1/5/10/50", () => {
  for (const step of OFFSET_STEPS) assert.equal(validateStepMs(step), step);
  for (const bad of [0, 2, 20, 100, -1]) assert.throws(() => validateStepMs(bad), RangeError);
  for (const bad of ["1", null, undefined, NaN]) assert.throws(() => validateStepMs(bad), TypeError);
});

test("msToFrames uses half-away-from-zero rounding at all supported fps", () => {
  assert.equal(msToFrames(1000, 24), 24);
  assert.equal(msToFrames(1000, 25), 25);
  assert.equal(msToFrames(1000, 30), 30);
  assert.equal(msToFrames(1000, 60), 60);

  // 24fps: 41.666...ms per frame
  assert.equal(msToFrames(20, 24), 0);
  assert.equal(msToFrames(21, 24), 1); // 0.504 -> 1
  // 25fps: 40ms per frame, exact half goes away from zero
  assert.equal(msToFrames(20, 25), 1);
  assert.equal(msToFrames(-20, 25), -1);
  assert.equal(msToFrames(19.9, 25), 0);
  // 30fps: 33.333...ms per frame
  assert.equal(msToFrames(17, 30), 1); // 0.51 -> 1
  assert.equal(msToFrames(16, 30), 0); // 0.48 -> 0
  assert.equal(msToFrames(-17, 30), -1);
  // 60fps: 16.666...ms per frame
  assert.equal(msToFrames(8, 60), 0);
  assert.equal(msToFrames(9, 60), 1);
  assert.equal(msToFrames(-9, 60), -1);
});

test("framesToMs rounds to 3 decimals at all supported fps", () => {
  assert.equal(framesToMs(24, 24), 1000);
  assert.equal(framesToMs(25, 25), 1000);
  assert.equal(framesToMs(30, 30), 1000);
  assert.equal(framesToMs(60, 60), 1000);
  assert.equal(framesToMs(1, 24), 41.667);
  assert.equal(framesToMs(-1, 24), -41.667);
  assert.equal(framesToMs(1, 25), 40);
  assert.equal(framesToMs(1, 30), 33.333);
  assert.equal(framesToMs(1, 60), 16.667);
  assert.equal(framesToMs(3, 30), 100);
});

test("frame conversion rejects invalid fps and invalid numbers", () => {
  assert.throws(() => msToFrames(100, 29.97), RangeError);
  assert.throws(() => msToFrames(100, 0), RangeError);
  assert.throws(() => msToFrames(100, "30"), TypeError);
  assert.throws(() => msToFrames(100, null), TypeError);
  assert.throws(() => msToFrames(NaN, 30), TypeError);
  assert.throws(() => msToFrames("100", 30), TypeError);
  assert.throws(() => msToFrames(null, 30), TypeError);
  assert.throws(() => framesToMs(1, 120), RangeError);
  assert.throws(() => framesToMs(NaN, 24), TypeError);
  assert.throws(() => framesToMs("1", 24), TypeError);
  assert.throws(() => framesToMs(null, 24), TypeError);
});

test("snapOffsetToFrame snaps and clamps", () => {
  assert.equal(snapOffsetToFrame(100, 30), 100);
  assert.equal(snapOffsetToFrame(50, 30), 66.667); // 1.5 frames -> 2 frames
  assert.equal(snapOffsetToFrame(-50, 30), -66.667);
  assert.equal(snapOffsetToFrame(20, 24), 0);
  assert.equal(snapOffsetToFrame(1999, 24), 2000);
  assert.equal(snapOffsetToFrame(-1999, 24), -2000);
  assert.equal(snapOffsetToFrame(3000, 60), 2000);
  assert.throws(() => snapOffsetToFrame(100, 50), RangeError);
});

test("formatOffsetMs and getNudgeView for icon UI", () => {
  assert.equal(formatOffsetMs(0), "0 ms");
  assert.equal(formatOffsetMs(12), "+12 ms");
  assert.equal(formatOffsetMs(-12), "-12 ms");
  assert.equal(formatOffsetMs(12.3456), "+12.346 ms");
  assert.throws(() => formatOffsetMs(NaN), TypeError);
  assert.throws(() => formatOffsetMs("0"), TypeError);
  assert.throws(() => formatOffsetMs(null), TypeError);

  const s = createOffsetNudgeState({ offsetMs: -50, fps: 30, stepMs: 5 });
  const view = getNudgeView(s);
  assert.equal(view.offsetMs, -50);
  assert.equal(view.label, "-50 ms");
  assert.equal(view.stepMs, 5);
  assert.equal(view.fps, 30);
  assert.equal(view.frames, -2); // -50ms * 30/1000 = -1.5 -> -2
  assert.equal(view.canIncrease, true);
  assert.equal(view.canDecrease, true);
  assert.ok(Object.isFrozen(view));

  const noFps = getNudgeView(createOffsetNudgeState());
  assert.equal(noFps.frames, null);

  assert.equal(getNudgeView(createOffsetNudgeState({ offsetMs: 2000 })).canIncrease, false);
  assert.equal(getNudgeView(createOffsetNudgeState({ offsetMs: -2000 })).canDecrease, false);
});

test("applyBatchOffset relative mode adds to existing clip offsets", () => {
  const clips = [
    { id: "a", offsetMs: 100, trackId: "t1" },
    { id: "b", offsetMs: -40 },
    { id: "c", offsetMs: 0 },
  ];
  const result = applyBatchOffset(clips, 50, { mode: BATCH_MODES.RELATIVE });
  assert.equal(result.mode, "relative");
  assert.equal(result.appliedMs, 50);
  assert.equal(result.changedCount, 3);
  assert.deepEqual(result.outOfRange, []);
  assert.deepEqual(
    result.clips.map((c) => [c.id, c.offsetMs]),
    [
      ["a", 150],
      ["b", 10],
      ["c", 50],
    ],
  );
  assert.equal(result.clips[0].trackId, "t1");
  assert.equal(clips[0].offsetMs, 100, "input clips must not mutate");
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.clips));
});

test("applyBatchOffset relative mode clamps and reports out-of-range clips", () => {
  const clips = [
    { id: "a", offsetMs: 1900 },
    { id: "b", offsetMs: -1900 },
    { id: "c", offsetMs: 100 },
  ];
  const result = applyBatchOffset(clips, 200);
  assert.equal(result.mode, "relative");
  assert.equal(result.clips[0].offsetMs, 2000);
  assert.equal(result.clips[1].offsetMs, -1700);
  assert.equal(result.clips[2].offsetMs, 300);
  assert.deepEqual(result.outOfRange, [
    { id: "a", requestedMs: 2100, clampedMs: 2000 },
  ]);

  const negative = applyBatchOffset(clips, -200);
  assert.equal(negative.clips[0].offsetMs, 1700);
  assert.equal(negative.clips[1].offsetMs, -2000);
  assert.deepEqual(negative.outOfRange, [
    { id: "b", requestedMs: -2100, clampedMs: -2000 },
  ]);
});

test("applyBatchOffset absolute mode sets the same value on every clip", () => {
  const clips = [
    { id: "a", offsetMs: 100 },
    { id: "b", offsetMs: -40 },
    { id: "c", offsetMs: 300 },
  ];
  const result = applyBatchOffset(clips, 75, { mode: BATCH_MODES.ABSOLUTE });
  assert.equal(result.mode, "absolute");
  assert.deepEqual(result.clips.map((c) => c.offsetMs), [75, 75, 75]);
  assert.equal(result.changedCount, 3);
  assert.deepEqual(result.outOfRange, []);

  const tooHigh = applyBatchOffset(clips, 2500, { mode: "absolute" });
  assert.deepEqual(tooHigh.clips.map((c) => c.offsetMs), [2000, 2000, 2000]);
  assert.deepEqual(
    tooHigh.outOfRange.map((o) => [o.id, o.requestedMs, o.clampedMs]),
    [
      ["a", 2500, 2000],
      ["b", 2500, 2000],
      ["c", 2500, 2000],
    ],
  );
});

test("applyBatchOffset supports custom bounds and missing clip offset defaults to 0", () => {
  const clips = [{ id: 1 }, { id: "two", offsetMs: 90 }];
  const result = applyBatchOffset(clips, 20, { mode: "relative", minMs: -100, maxMs: 100 });
  assert.equal(result.clips[0].offsetMs, 20);
  assert.equal(result.clips[1].offsetMs, 100);
  assert.deepEqual(result.outOfRange, [{ id: "two", requestedMs: 110, clampedMs: 100 }]);

  assert.throws(() => applyBatchOffset(clips, 10, { minMs: 100, maxMs: -100 }), RangeError);
  assert.throws(() => applyBatchOffset(clips, 10, { minMs: "0" }), TypeError);
});

test("applyBatchOffset rejects invalid inputs", () => {
  const clips = [{ id: "a", offsetMs: 0 }];
  assert.throws(() => applyBatchOffset(null, 10), TypeError);
  assert.throws(() => applyBatchOffset(clips, NaN), TypeError);
  assert.throws(() => applyBatchOffset(clips, "10"), TypeError);
  assert.throws(() => applyBatchOffset(clips, null), TypeError);
  assert.throws(() => applyBatchOffset(clips, 10, { mode: "weird" }), RangeError);
  assert.throws(() => applyBatchOffset(clips, 10, null), TypeError);
  assert.throws(() => applyBatchOffset([null], 10), TypeError);
  assert.throws(() => applyBatchOffset([{ offsetMs: 0 }], 10), TypeError);
  assert.throws(() => applyBatchOffset([{ id: "a", offsetMs: NaN }], 10), TypeError);
  assert.throws(() => applyBatchOffset([{ id: "a", offsetMs: "0" }], 10), TypeError);
  assert.throws(() => applyBatchOffset([{ id: "a", offsetMs: null }], 10), TypeError);
});

test("nudgeBatchOffset nudges relative and rejects absolute mode", () => {
  const clips = [{ id: "a", offsetMs: 10 }];
  const result = nudgeBatchOffset(clips, 5, -1);
  assert.equal(result.clips[0].offsetMs, 5);
  assert.equal(result.mode, "relative");
  assert.throws(() => nudgeBatchOffset(clips, 5, 1, { mode: "absolute" }), RangeError);
  assert.throws(() => nudgeBatchOffset(clips, 2, 1), RangeError);
  assert.throws(() => nudgeBatchOffset(clips, 5, 0), RangeError);
});

test("executeOffsetNudgeCommand runs pure state commands", () => {
  let s = createOffsetNudgeState({ fps: 30, stepMs: 10 });
  s = executeOffsetNudgeCommand(s, { type: "nudge", stepMs: 50, direction: -1 });
  assert.equal(s.offsetMs, -50);
  s = executeOffsetNudgeCommand(s, { type: "set", offsetMs: 120 });
  assert.equal(s.offsetMs, 120);
  s = executeOffsetNudgeCommand(s, { type: "setStep", stepMs: 5 });
  assert.equal(s.stepMs, 5);
  s = executeOffsetNudgeCommand(s, { type: "setFps", fps: 60 });
  assert.equal(s.fps, 60);
  s = executeOffsetNudgeCommand(s, { type: "reset" });
  assert.equal(s.offsetMs, 0);
  assert.equal(s.fps, 60);

  assert.throws(() => executeOffsetNudgeCommand(s, null), TypeError);
  assert.throws(() => executeOffsetNudgeCommand(s, { type: "bogus" }), RangeError);
  assert.throws(() => executeOffsetNudgeCommand(s, { type: 1 }), TypeError);
  assert.throws(() => executeOffsetNudgeCommand(s, { type: "set", offsetMs: NaN }), TypeError);
});

test("runOffsetNudgeRecipe applies object and JSON recipes in order", () => {
  const start = createOffsetNudgeState({ fps: 24 });
  const recipe = {
    version: 1,
    steps: [
      { type: "setStep", stepMs: 10 },
      { type: "nudge", stepMs: 50, direction: 1 },
      { type: "nudge", stepMs: 5, direction: -1 },
      { type: "set", offsetMs: 1999 },
      { type: "nudge", stepMs: 1, direction: 1 },
      { type: "nudge", stepMs: 1, direction: 1 },
    ],
  };
  const result = runOffsetNudgeRecipe(start, recipe);
  assert.equal(result.offsetMs, 2000);
  assert.equal(result.stepMs, 10);
  assert.equal(start.offsetMs, 0);

  const fromJson = runOffsetNudgeRecipe(
    start,
    JSON.stringify({ version: 1, steps: [{ type: "nudge", stepMs: 1, direction: -1 }] }),
  );
  assert.equal(fromJson.offsetMs, -1);

  const reset = runOffsetNudgeRecipe(start, { steps: [{ type: "set", offsetMs: 500 }, { type: "reset" }] });
  assert.equal(reset.offsetMs, 0);
});

test("runOffsetNudgeRecipe rejects malformed recipes", () => {
  const s = createOffsetNudgeState();
  assert.throws(() => runOffsetNudgeRecipe(s, null), TypeError);
  assert.throws(() => runOffsetNudgeRecipe(s, "{bad json"), RangeError);
  assert.throws(() => runOffsetNudgeRecipe(s, { version: 2, steps: [] }), RangeError);
  assert.throws(() => runOffsetNudgeRecipe(s, { steps: "nope" }), TypeError);
  assert.throws(() => runOffsetNudgeRecipe(s, { steps: [null] }), TypeError);
  assert.throws(() => runOffsetNudgeRecipe(s, { steps: [{ type: "nudge", stepMs: 7 }] }), RangeError);
});

test("executeBatchOffsetCommand and runBatchOffsetRecipe", () => {
  const clips = [
    { id: "a", offsetMs: 1900 },
    { id: "b", offsetMs: 0 },
  ];
  const applied = executeBatchOffsetCommand(clips, {
    type: "apply",
    mode: "relative",
    offsetMs: 200,
  });
  assert.equal(applied.clips[0].offsetMs, 2000);
  assert.equal(applied.clips[1].offsetMs, 200);
  assert.equal(applied.outOfRange.length, 1);

  const nudged = executeBatchOffsetCommand(clips, {
    type: "nudge",
    stepMs: 10,
    direction: -1,
  });
  assert.equal(nudged.clips[1].offsetMs, -10);

  const reset = executeBatchOffsetCommand(clips, { type: "reset" });
  assert.deepEqual(reset.clips.map((c) => c.offsetMs), [0, 0]);

  const recipeResult = runBatchOffsetRecipe(clips, {
    version: 1,
    steps: [
      { type: "apply", mode: "relative", offsetMs: 150 },
      { type: "nudge", stepMs: 50, direction: 1 },
    ],
  });
  assert.equal(recipeResult.clips[0].offsetMs, 2000);
  assert.equal(recipeResult.clips[1].offsetMs, 200);
  assert.equal(recipeResult.results.length, 2);
  assert.equal(recipeResult.outOfRange.length, 2);
  assert.deepEqual(recipeResult.outOfRange.map((o) => o.id), ["a", "a"]);

  assert.throws(() => executeBatchOffsetCommand(clips, null), TypeError);
  assert.throws(() => executeBatchOffsetCommand(clips, { type: "nope" }), RangeError);
  assert.throws(() => executeBatchOffsetCommand(clips, { type: "nudge", stepMs: 5, direction: 1, mode: "absolute" }), RangeError);
  assert.throws(() => runBatchOffsetRecipe(null, { steps: [] }), TypeError);
  assert.throws(() => runBatchOffsetRecipe(clips, { version: 3, steps: [] }), RangeError);
});

test("serialize/deserialize round-trip preserves state", () => {
  const original = createOffsetNudgeState({ offsetMs: -125, fps: 30, stepMs: 5 });
  const json = serializeOffsetNudgeState(original);
  assert.equal(typeof json, "string");
  const restored = deserializeOffsetNudgeState(json);
  assert.deepEqual(restored, original);

  const fromObject = deserializeOffsetNudgeState({
    version: 1,
    offsetMs: 400,
    fps: 60,
    stepMs: 50,
  });
  assert.equal(fromObject.offsetMs, 400);
  assert.equal(fromObject.fps, 60);
  assert.equal(fromObject.stepMs, 50);

  const noFps = deserializeOffsetNudgeState(serializeOffsetNudgeState(createOffsetNudgeState()));
  assert.equal(noFps.fps, null);
  assert.equal(noFps.offsetMs, 0);
  assert.equal(noFps.stepMs, 10);

  // Saved out-of-range offset is clamped on restore.
  assert.equal(
    deserializeOffsetNudgeState({ version: 1, offsetMs: 9999, fps: null, stepMs: 10 }).offsetMs,
    2000,
  );
});

test("deserialize rejects corrupt input (NaN/string/null/version/fps)", () => {
  assert.throws(() => deserializeOffsetNudgeState(null), TypeError);
  assert.throws(() => deserializeOffsetNudgeState("null"), TypeError);
  assert.throws(() => deserializeOffsetNudgeState("{bad"), RangeError);
  assert.throws(() => deserializeOffsetNudgeState({ version: 2, offsetMs: 0 }), RangeError);
  assert.throws(() => deserializeOffsetNudgeState({ offsetMs: 0 }), RangeError);
  assert.throws(() => deserializeOffsetNudgeState({ version: 1, offsetMs: NaN }), TypeError);
  assert.throws(() => deserializeOffsetNudgeState({ version: 1, offsetMs: "5" }), TypeError);
  assert.throws(() => deserializeOffsetNudgeState({ version: 1, offsetMs: null }), TypeError);
  assert.throws(() => deserializeOffsetNudgeState({ version: 1 }), TypeError);
  assert.throws(() => deserializeOffsetNudgeState({ version: 1, offsetMs: 0, fps: 29.97 }), RangeError);
  assert.throws(() => deserializeOffsetNudgeState({ version: 1, offsetMs: 0, fps: "30" }), TypeError);
  assert.throws(() => deserializeOffsetNudgeState({ version: 1, offsetMs: 0, stepMs: 3 }), RangeError);
  assert.throws(() => serializeOffsetNudgeState(null), TypeError);
});
