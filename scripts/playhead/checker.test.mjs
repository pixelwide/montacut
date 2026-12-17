import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { checkTimeline } from "./checker.mjs";
import { toMarkdown } from "./format.mjs";
import { ROOT, loadSample, listSamples, baseInput, codesOf, hasCode } from "./helpers.mjs";

const EXPECTED_STATUS = {
  "01-normal-loop.json": "pass",
  "02-reverse-wrap.json": "pass",
  "03-range-exceeds.json": "error",
  "04-empty-loop.json": "error",
  "05-speed-snap.json": "warning",
  "06-state-transition-error.json": "error",
  "07-clip-crossing.json": "pass",
  "08-playhead-fractional.json": "warning",
  "09-step-clamp.json": "warning",
  "10-loop-outside-inout.json": "error",
  "11-forward-loop-wrap.json": "pass",
  "12-shuttle-valid.json": "pass"
};

test("합성 샘플이 최소 8건 존재한다", () => {
  const samples = listSamples();
  assert.ok(samples.length >= 8, `샘플 수 ${samples.length}`);
  assert.equal(samples.length, Object.keys(EXPECTED_STATUS).length);
});

test("모든 샘플이 예상 판정 상태와 일치한다", () => {
  for (const name of listSamples()) {
    const input = loadSample(name);
    const result = checkTimeline(input);
    assert.equal(result.status, EXPECTED_STATUS[name], `${name}: ${JSON.stringify(result.findings)}`);
    assert.equal(result.id, input.id);
    assert.equal(result.title, input.title);
  }
});

test("정상 루프 샘플은 다음 프레임을 31로 계산한다", () => {
  const result = checkTimeline(loadSample("01-normal-loop.json"));
  assert.equal(result.computed.nextFrame.finalFrame, 31);
  assert.equal(result.computed.nextFrame.loopWrapped, false);
  assert.equal(result.computed.nextFrame.snapErrorFrames, 0);
  assert.equal(result.computed.step, null);
  assert.equal(hasCode(result, "NEXT_FRAME_OK"), true);
  assert.equal(hasCode(result, "FRAME_SNAP_OK"), true);
});

test("역방향 랩 샘플은 99로 감싸고 역방향 랩 이벤트를 남긴다", () => {
  const result = checkTimeline(loadSample("02-reverse-wrap.json"));
  const next = result.computed.nextFrame;
  assert.equal(next.rawFrame, 9);
  assert.equal(next.finalFrame, 99);
  assert.equal(next.loopWrapped, true);
  assert.equal(next.wrapDirection, "reverse");
  assert.equal(hasCode(result, "LOOP_WRAP_REVERSE"), true);

  const wrapEvent = result.events.find((e) => e.type === "loop-wrap");
  assert.equal(wrapEvent.source, "speed");
  assert.equal(wrapEvent.direction, "reverse");

  const clipFrames = result.events
    .filter((e) => e.type === "clip-boundary")
    .map((e) => e.frame);
  assert.ok(clipFrames.includes(10));
  assert.ok(clipFrames.includes(99));
});

test("정방향 랩 샘플은 11로 감싸고 경계 통과 이벤트를 남긴다", () => {
  const result = checkTimeline(loadSample("11-forward-loop-wrap.json"));
  const next = result.computed.nextFrame;
  assert.equal(next.rawFrame, 101);
  assert.equal(next.finalFrame, 11);
  assert.equal(next.loopWrapped, true);
  assert.equal(next.wrapDirection, "forward");
  assert.equal(hasCode(result, "LOOP_WRAP_FORWARD"), true);

  const clipFrames = result.events
    .filter((e) => e.type === "clip-boundary")
    .map((e) => e.frame);
  assert.ok(clipFrames.includes(100));
  assert.ok(clipFrames.includes(10));
});

test("속도 스냅 샘플은 FRAME_SNAP_DRIFT 경고와 오차 상세를 남긴다", () => {
  const result = checkTimeline(loadSample("05-speed-snap.json"));
  const finding = result.findings.find((f) => f.code === "FRAME_SNAP_DRIFT");
  assert.ok(finding);
  assert.equal(finding.severity, "warning");
  assert.ok(Math.abs(finding.detail.snapErrorFrames + 0.3) < 1e-9);
  assert.equal(finding.detail.toleranceFrames, 0.25);
});

test("경계 초과 샘플은 인아웃/루프 오류를 함께 보고한다", () => {
  const result = checkTimeline(loadSample("03-range-exceeds.json"));
  assert.equal(hasCode(result, "RANGE_IN_NEGATIVE"), true);
  assert.equal(hasCode(result, "RANGE_OUT_EXCEEDS_TOTAL"), true);
  assert.equal(hasCode(result, "LOOP_OUT_EXCEEDS_TOTAL"), true);
  assert.equal(hasCode(result, "NEXT_FRAME_SKIPPED"), true);
  assert.equal(result.computed.nextFrame, null);
});

test("빈 루프 샘플은 LOOP_LENGTH_ZERO 오류를 낸다", () => {
  const result = checkTimeline(loadSample("04-empty-loop.json"));
  assert.equal(hasCode(result, "LOOP_LENGTH_ZERO"), true);
  assert.equal(result.loop.valid, false);
  assert.equal(result.status, "error");
});

test("상태 전이 오류 샘플은 셔틀 방향 충돌을 보고한다", () => {
  const result = checkTimeline(loadSample("06-state-transition-error.json"));
  const conflict = result.findings.find((f) => f.code === "SHUTTLE_DIRECTION_CONFLICT");
  assert.ok(conflict);
  assert.equal(conflict.detail.direction, -1);
  assert.equal(conflict.detail.speed, 2);
  assert.equal(result.computed.state.changed, false);
});

test("클립 경계 샘플은 40프레임 경계 통과 2건을 기록한다", () => {
  const result = checkTimeline(loadSample("07-clip-crossing.json"));
  const clipEvents = result.events.filter((e) => e.type === "clip-boundary");
  assert.equal(clipEvents.length, 2);
  assert.deepEqual(
    clipEvents.map((e) => [e.frame, e.clipId, e.edge, e.direction]),
    [
      [40, "c1", "end", "forward"],
      [40, "c2", "start", "forward"]
    ]
  );
  assert.equal(hasCode(result, "CLIP_BOUNDARIES_CHECKED"), true);
});

test("스텝 클램프 샘플은 100프레임으로 고정하고 경고를 남긴다", () => {
  const result = checkTimeline(loadSample("09-step-clamp.json"));
  assert.equal(result.computed.nextFrame, null);
  assert.equal(result.computed.step.finalFrame, 100);
  assert.equal(result.computed.step.clamped, true);
  assert.equal(hasCode(result, "STEP_CLAMPED"), true);
  const clampEvent = result.events.find((e) => e.type === "range-clamp");
  assert.equal(clampEvent.source, "step");
  assert.equal(clampEvent.to, 100);
});

test("정상 셔틀 샘플은 상태 전이와 다음 프레임을 함께 계산한다", () => {
  const result = checkTimeline(loadSample("12-shuttle-valid.json"));
  assert.equal(hasCode(result, "TRANSITION_OK"), true);
  assert.equal(result.computed.state.next, "shuttle");
  assert.equal(result.computed.state.changed, true);
  assert.equal(result.computed.nextFrame.finalFrame, 48);
  assert.equal(result.computed.nextFrame.direction, "reverse");
});

test("모든 샘플의 집계와 상태가 일관된다", () => {
  for (const name of listSamples()) {
    const result = checkTimeline(loadSample(name));
    const s = result.summary;
    assert.equal(s.total, result.findings.length, name);
    assert.equal(s.error + s.warning + s.pass, s.total, name);
    assert.equal(s.error, codesOf(result, "error").length, name);
    assert.equal(s.warning, codesOf(result, "warning").length, name);
    assert.equal(s.pass, codesOf(result, "pass").length, name);
    const expected = s.error > 0 ? "error" : s.warning > 0 ? "warning" : "pass";
    assert.equal(result.status, expected, name);
  }
});

test("판정 JSON은 그대로 직렬화/역직렬화할 수 있다", () => {
  const result = checkTimeline(loadSample("07-clip-crossing.json"));
  const roundTrip = JSON.parse(JSON.stringify(result));
  assert.deepEqual(roundTrip, result);
  assert.equal(roundTrip.schemaVersion, "1.0");
});

test("snapTolerance 옵션으로 스냅 경고 판정을 조정할 수 있다", () => {
  const input = loadSample("05-speed-snap.json");
  const strict = checkTimeline(input);
  const loose = checkTimeline(input, { snapTolerance: 0.4 });
  assert.equal(hasCode(strict, "FRAME_SNAP_DRIFT"), true);
  assert.equal(hasCode(loose, "FRAME_SNAP_DRIFT"), false);
  assert.equal(loose.status, "pass");
  assert.equal(loose.computed.nextFrame.snapToleranceFrames, 0.4);
});

test("재생 중 프레임 스텝 요청은 STEP_WHILE_PLAYING 경고를 낸다", () => {
  const result = checkTimeline(
    baseInput({ state: "playing", step: { frames: 1 } })
  );
  assert.equal(hasCode(result, "STEP_WHILE_PLAYING"), true);
  assert.equal(result.computed.step.pausesPlayback, true);
  assert.equal(result.computed.step.finalFrame, 31);
});

test("플레이헤드가 인아웃 밖이면 경고하고 다음 프레임을 경계로 클램프한다", () => {
  const result = checkTimeline(
    baseInput({ playhead: { frame: 10 }, range: { in: 50, out: 200 } })
  );
  assert.equal(hasCode(result, "PLAYHEAD_OUTSIDE_RANGE"), true);
  assert.equal(result.computed.nextFrame.finalFrame, 50);
  assert.equal(result.computed.nextFrame.clamped, true);
  assert.equal(hasCode(result, "RANGE_BOUNDARY_CLAMPED"), true);
});

test("입력이 null이어도 예외 없이 오류 판정을 반환한다", () => {
  const result = checkTimeline(null);
  assert.equal(result.status, "error");
  assert.equal(hasCode(result, "TIMELINE_MISSING"), true);
  assert.equal(hasCode(result, "RANGE_MISSING"), true);
  assert.equal(hasCode(result, "PLAYHEAD_MISSING"), true);
  assert.equal(hasCode(result, "SPEED_MISSING"), true);
  assert.equal(result.computed.nextFrame, null);
});

test("마크다운 요약에 제목, 판정, 코드, 다음 프레임, 클립 이벤트가 포함된다", () => {
  const result = checkTimeline(loadSample("07-clip-crossing.json"));
  const md = toMarkdown(result);
  assert.match(md, /^# 구간 내 클립 경계 통과 — 판정 요약/m);
  assert.match(md, /판정: \*\*통과\*\*/);
  assert.match(md, /NEXT_FRAME_OK/);
  assert.match(md, /## 다음 프레임/);
  assert.match(md, /## 클립 경계 통과 이벤트/);
  assert.match(md, /`c1`/);
});

test("마크다운 요약은 오류 샘플의 상태와 코드를 표시한다", () => {
  const result = checkTimeline(loadSample("04-empty-loop.json"));
  const md = toMarkdown(result);
  assert.match(md, /판정: \*\*오류\*\*/);
  assert.match(md, /LOOP_LENGTH_ZERO/);
  assert.match(md, /오류 1 · 경고 1/);
});

test("마크다운 표 셀의 파이프 문자를 이스케이프한다", () => {
  const result = checkTimeline(loadSample("01-normal-loop.json"));
  result.findings = [
    ...result.findings,
    {
      severity: "warning",
      code: "TEST_PIPE",
      message: "파이프 | 문자",
      detail: { note: "a|b" }
    }
  ];
  const md = toMarkdown(result);
  assert.ok(md.includes("파이프 \\| 문자"));
  assert.ok(md.includes("note=a\\|b"));
});

test("CLI는 --json으로 유효한 판정 JSON을 출력한다", () => {
  const cli = path.join(ROOT, "cli.mjs");
  const sample = path.join(ROOT, "samples", "01-normal-loop.json");
  const run = spawnSync(process.execPath, [cli, "--json", sample], {
    cwd: ROOT,
    encoding: "utf8"
  });
  assert.equal(run.status, 0, run.stderr);
  const parsed = JSON.parse(run.stdout);
  assert.equal(parsed.id, "01-normal-loop");
  assert.equal(parsed.status, "pass");
});
