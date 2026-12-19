import test from "node:test";
import assert from "node:assert/strict";
import { validateInput } from "../../src/modules/monta-prep-rank/scripts/rank/validate.mjs";
import { makeClip, makeSegment, makeTarget, makeLock } from "./helpers.mjs";

function baseInput(overrides = {}) {
  return {
    clips: [makeClip({ id: "clip-lock" }), makeClip({ id: "clip-x", place: "도시", people: ["지영"] })],
    target: makeTarget(),
    locks: [makeLock()],
    ...overrides,
  };
}

function codes(findings) {
  return findings.map((f) => f.code);
}

test("정상 입력은 오류 없이 통과한다", () => {
  const result = validateInput(baseInput());
  assert.equal(result.ok, true);
  assert.equal(result.findings.length, 0);
});

test("클립 ID가 중복되면 오류를 낸다", () => {
  const input = baseInput();
  input.clips.push(makeClip({ id: "clip-lock" }));
  const result = validateInput(input);
  assert.equal(result.ok, false);
  assert.ok(codes(result.findings).includes("ERR_CLIP_ID_DUPLICATE"));
});

test("클립 구간이 잘못되면 오류를 낸다", () => {
  const input = baseInput();
  input.clips[1].endMs = input.clips[1].startMs;
  const result = validateInput(input);
  assert.equal(result.ok, false);
  assert.ok(codes(result.findings).includes("ERR_CLIP_INTERVAL"));
});

test("클립 품질 점수가 범위를 벗어나면 오류를 낸다", () => {
  const input = baseInput();
  input.clips[1].quality = 1.5;
  const result = validateInput(input);
  assert.equal(result.ok, false);
  assert.ok(codes(result.findings).includes("ERR_CLIP_QUALITY"));
});

test("클립 태그·인물·장소 형식이 잘못되면 오류를 낸다", () => {
  const input = baseInput();
  input.clips[1].people = "지영";
  const result = validateInput(input);
  assert.equal(result.ok, false);
  assert.ok(codes(result.findings).includes("ERR_CLIP_SHAPE"));
});

test("목표 구성에 구간이 없으면 오류를 낸다", () => {
  const input = baseInput({ target: makeTarget({ segments: [] }) });
  const result = validateInput(input);
  assert.equal(result.ok, false);
  assert.ok(codes(result.findings).includes("ERR_TARGET_INVALID"));
});

test("잠금 구간이 목표 길이를 벗어나면 오류를 낸다", () => {
  const input = baseInput({
    locks: [makeLock({ startMs: 10000, endMs: 14000 })],
  });
  const result = validateInput(input);
  assert.equal(result.ok, false);
  assert.ok(codes(result.findings).includes("ERR_LOCK_INVALID"));
});

test("잠금 구간끼리 겹치면 오류를 낸다", () => {
  const input = baseInput({
    locks: [
      makeLock({ id: "lock-1", clipId: "clip-lock", startMs: 4000, endMs: 8000 }),
      makeLock({ id: "lock-2", clipId: "clip-x", startMs: 6000, endMs: 10000 }),
    ],
  });
  const result = validateInput(input);
  assert.equal(result.ok, false);
  assert.ok(codes(result.findings).includes("ERR_LOCK_OVERLAP"));
});

test("잠금 구간이 존재하지 않는 클립을 가리키면 오류를 낸다", () => {
  const input = baseInput({
    locks: [makeLock({ clipId: "clip-missing" })],
  });
  const result = validateInput(input);
  assert.equal(result.ok, false);
  assert.ok(codes(result.findings).includes("ERR_LOCK_INVALID"));
});

test("입력이 객체가 아니면 오류를 낸다", () => {
  const result = validateInput(null);
  assert.equal(result.ok, false);
  assert.equal(result.findings[0].code, "ERR_INPUT");
});

test("proposals가 배열이 아니면 입력 오류를 낸다", () => {
  const result = validateInput(baseInput({ proposals: {} }));
  assert.equal(result.ok, false);
  assert.ok(codes(result.findings).includes("ERR_INPUT"));
});

test("locks가 배열이 아니면 잠금 오류를 낸다", () => {
  const result = validateInput(baseInput({ locks: {} }));
  assert.equal(result.ok, false);
  assert.ok(codes(result.findings).includes("ERR_LOCK_INVALID"));
});

test("잠금 사유가 비어 있으면 오류를 낸다", () => {
  const input = baseInput({ locks: [makeLock({ reason: "   " })] });
  const result = validateInput(input);
  assert.equal(result.ok, false);
  assert.ok(codes(result.findings).includes("ERR_LOCK_INVALID"));
});

test("잠금 ID가 중복되면 오류를 낸다", () => {
  const input = baseInput({
    locks: [
      makeLock({ id: "lock-1", clipId: "clip-lock", startMs: 0, endMs: 4000 }),
      makeLock({ id: "lock-1", clipId: "clip-x", startMs: 8000, endMs: 12000 }),
    ],
  });
  const result = validateInput(input);
  assert.equal(result.ok, false);
  assert.ok(codes(result.findings).includes("ERR_LOCK_INVALID"));
});

test("잠금이 타임라인 양끝에 정확히 맞으면 통과한다", () => {
  const input = baseInput({
    locks: [
      makeLock({ id: "lock-1", clipId: "clip-lock", startMs: 0, endMs: 4000 }),
      makeLock({ id: "lock-2", clipId: "clip-x", startMs: 8000, endMs: 12000 }),
    ],
  });
  const result = validateInput(input);
  assert.equal(result.ok, true);
  assert.equal(result.findings.length, 0);
});

test("구간 ID가 중복되면 오류를 낸다", () => {
  const input = baseInput({
    target: makeTarget({
      segments: [
        makeSegment({ id: "seg-1" }),
        makeSegment({ id: "seg-1" }),
      ],
    }),
  });
  const result = validateInput(input);
  assert.equal(result.ok, false);
  assert.ok(codes(result.findings).includes("ERR_TARGET_INVALID"));
});

test("희망 길이가 0 이하면 오류를 낸다", () => {
  const input = baseInput({
    target: makeTarget({ segments: [makeSegment({ desiredDurationMs: 0 })] }),
  });
  const result = validateInput(input);
  assert.equal(result.ok, false);
  assert.ok(codes(result.findings).includes("ERR_TARGET_INVALID"));
});

test("목표 길이가 양수가 아니면 오류를 낸다", () => {
  const input = baseInput({ target: makeTarget({ targetDurationMs: 0 }) });
  const result = validateInput(input);
  assert.equal(result.ok, false);
  assert.ok(codes(result.findings).includes("ERR_TARGET_INVALID"));
});

test("클립 ID가 비어 있으면 오류를 낸다", () => {
  const input = baseInput();
  input.clips[0].id = "   ";
  const result = validateInput(input);
  assert.equal(result.ok, false);
  assert.ok(codes(result.findings).includes("ERR_INPUT"));
});

test("클립 시작이 음수면 구간 오류를 낸다", () => {
  const input = baseInput();
  input.clips[1].startMs = -1;
  const result = validateInput(input);
  assert.equal(result.ok, false);
  assert.ok(codes(result.findings).includes("ERR_CLIP_INTERVAL"));
});

test("클립 품질이 NaN이면 오류를 낸다", () => {
  const input = baseInput();
  input.clips[1].quality = Number.NaN;
  const result = validateInput(input);
  assert.equal(result.ok, false);
  assert.ok(codes(result.findings).includes("ERR_CLIP_QUALITY"));
});
