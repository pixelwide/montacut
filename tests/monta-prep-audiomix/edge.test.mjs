import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_RULES,
  EPSILON,
  SCHEMA_VERSION,
  STATUS_LABELS,
  TRACKS,
  ValidationError,
  analyzeMix,
  assertValidInput,
  normalizeInput,
  toJSON,
  toMarkdown,
  validateInput,
} from "../../src/modules/monta-prep-audiomix/scripts/audio/mix-plan.mjs";
import { codesOf, makeClip, makeInput } from "./helpers.mjs";

const cliPath = fileURLToPath(new URL("../../src/modules/monta-prep-audiomix/scripts/audio/mix-plan.mjs", import.meta.url));

function deepFreeze(value) {
  if (value && typeof value === "object") {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

// ---------------------------------------------------------------------------
// constants / public API
// ---------------------------------------------------------------------------

test("공개 상수는 원본 값과 동일하다", () => {
  assert.deepEqual(TRACKS, ["dialogue", "music", "effect"]);
  assert.equal(SCHEMA_VERSION, 1);
  assert.equal(EPSILON, 1e-9);
  assert.deepEqual({ ...DEFAULT_RULES }, {
    lufsToleranceLu: 1.0,
    silenceThresholdSec: 2.0,
    gainJumpThresholdDb: 6.0,
  });
  assert.deepEqual({ ...STATUS_LABELS }, { ok: "정상", caution: "주의", blocked: "차단" });
  assert.ok(Object.isFrozen(DEFAULT_RULES));
  assert.ok(Object.isFrozen(STATUS_LABELS));
});

test("analyzeMix는 입력 객체를 변경하지 않는다(깊은 동결 입력)", () => {
  const input = deepFreeze(
    makeInput({
      clips: [
        makeClip({ id: "music-1", track: "music", start: 0, duration: 3 }),
        makeClip({ id: "dlg-1", track: "dialogue", start: 1, duration: 1 }),
      ],
      ducking: [{ id: "duck-1", musicClipId: "music-1", dialogueClipId: "dlg-1", amountDb: -6 }],
    }),
  );
  assert.doesNotThrow(() => analyzeMix(input));
});

// ---------------------------------------------------------------------------
// validation 경계·오류
// ---------------------------------------------------------------------------

test("클립 start + duration 합이 유한 범위를 넘으면 검증 오류를 반환한다", () => {
  const input = makeInput({
    clips: [makeClip({ id: "huge", start: 1e308, duration: 1e308 })],
  });
  const errors = validateInput(input);
  assert.ok(errors.some((e) => e.path === "clips[0].duration" && /유한/.test(e.message)));
  assert.throws(() => analyzeMix(input), ValidationError);
});

test("유한한 큰 값이지만 합이 유한하면 통과한다", () => {
  const input = makeInput({
    clips: [makeClip({ id: "ok", start: 1000, duration: 1 })],
    rules: { lufsToleranceLu: 100 },
  });
  assert.deepEqual(validateInput(input), []);
  assert.doesNotThrow(() => analyzeMix(input));
});

test("입력이 배열이거나 원시값이면 한국어 오류를 반환한다", () => {
  for (const bad of [[], "text", 42, true]) {
    const errors = validateInput(bad);
    assert.equal(errors.length, 1);
    assert.equal(errors[0].path, "");
    assert.match(errors[0].message, /JSON 객체/);
  }
});

test("project가 객체가 아니거나 id/name이 빈 문자열이면 오류를 반환한다", () => {
  const notObject = validateInput(makeInput({ project: [], clips: [makeClip()] }));
  assert.ok(notObject.some((e) => e.path === "project"));

  const empty = validateInput(
    makeInput({ project: { id: "  ", name: "" }, clips: [makeClip()] }),
  );
  assert.ok(empty.some((e) => e.path === "project.id"));
  assert.ok(empty.some((e) => e.path === "project.name"));
});

test("project가 없어도 검증을 통과한다", () => {
  const input = makeInput({ clips: [makeClip()] });
  delete input.project;
  assert.deepEqual(validateInput(input), []);
});

test("clips 배열 원소가 객체가 아니면 오류를 반환한다", () => {
  const errors = validateInput(makeInput({ clips: [null, "clip", 3] }));
  for (const index of [0, 1, 2]) {
    assert.ok(errors.some((e) => e.path === `clips[${index}]` && /객체/.test(e.message)));
  }
});

test("클립 id가 비어 있으면 오류를 반환한다", () => {
  const errors = validateInput(makeInput({ clips: [makeClip({ id: "   " })] }));
  assert.ok(errors.some((e) => e.path === "clips[0].id"));
});

test("클립 필드 범위 밖 값은 모두 오류를 반환한다", () => {
  const errors = validateInput(
    makeInput({
      clips: [
        makeClip({
          id: "bad",
          gainDb: 121,
          fadeOut: -0.5,
          peakDbfs: 7,
          rmsDbfs: -121,
        }),
      ],
    }),
  );
  assert.ok(errors.some((e) => e.path === "clips[0].gainDb"));
  assert.ok(errors.some((e) => e.path === "clips[0].fadeOut"));
  assert.ok(errors.some((e) => e.path === "clips[0].peakDbfs"));
  assert.ok(errors.some((e) => e.path === "clips[0].rmsDbfs"));
});

test("rules가 객체가 아니거나 음수/비숫자이면 오류를 반환한다", () => {
  const notObject = validateInput(makeInput({ rules: [], clips: [makeClip()] }));
  assert.ok(notObject.some((e) => e.path === "rules"));

  const badValues = validateInput(
    makeInput({
      rules: { lufsToleranceLu: -1, silenceThresholdSec: "2", gainJumpThresholdDb: Number.NaN },
      clips: [makeClip()],
    }),
  );
  assert.ok(badValues.some((e) => e.path === "rules.lufsToleranceLu"));
  assert.ok(badValues.some((e) => e.path === "rules.silenceThresholdSec"));
  assert.ok(badValues.some((e) => e.path === "rules.gainJumpThresholdDb"));
});

test("rules 값이 명시적 undefined여도 기본값으로 채워 판정이 비활성화되지 않는다", () => {
  // 원본 버그: spread 병합으로 기본값이 undefined 로 덮여 임계값 판정이 조용히 꺼졌다.
  const result = analyzeMix(
    makeInput({
      targetLufs: -16,
      rules: {
        lufsToleranceLu: undefined,
        silenceThresholdSec: undefined,
        gainJumpThresholdDb: undefined,
      },
      clips: [
        makeClip({ id: "a", start: 0, duration: 1, gainDb: 0, rmsDbfs: -24 }),
        makeClip({ id: "b", start: 5, duration: 1, gainDb: -20, rmsDbfs: -24 }),
      ],
    }),
  );
  const codes = codesOf(result);
  assert.ok(codes.includes("LOUDNESS_DEVIATION"));
  assert.ok(codes.includes("SILENCE_GAP"));
  assert.ok(codes.includes("GAIN_JUMP"));
  assert.equal(result.findings.find((f) => f.code === "LOUDNESS_DEVIATION").details.toleranceLu, 1);
  assert.equal(result.findings.find((f) => f.code === "SILENCE_GAP").details.thresholdSec, 2);
  assert.equal(result.findings.find((f) => f.code === "GAIN_JUMP").details.thresholdDb, 6);
});

test("rules에 0을 명시하면 기본값이 아니라 0이 적용된다", () => {
  const normalized = normalizeInput(
    makeInput({
      rules: { lufsToleranceLu: 0, silenceThresholdSec: 0, gainJumpThresholdDb: 0 },
      clips: [makeClip()],
    }),
  );
  assert.deepEqual(normalized.rules, {
    lufsToleranceLu: 0,
    silenceThresholdSec: 0,
    gainJumpThresholdDb: 0,
  });
  const result = analyzeMix(
    makeInput({
      rules: { lufsToleranceLu: 0, silenceThresholdSec: 0, gainJumpThresholdDb: 0 },
      clips: [
        makeClip({ id: "a", start: 0, duration: 1, gainDb: 0 }),
        makeClip({ id: "b", start: 1.01, duration: 1, gainDb: -1 }),
      ],
    }),
  );
  assert.ok(codesOf(result).includes("SILENCE_GAP"));
  assert.ok(codesOf(result).includes("GAIN_JUMP"));
});

test("rules의 알 수 없는 키는 검증에서 무시된다", () => {
  const errors = validateInput(
    makeInput({ rules: { lufsToleranceLu: 1, extraRule: "x" }, clips: [makeClip()] }),
  );
  assert.deepEqual(errors, []);
});

test("ducking이 배열이 아니면 오류를 반환한다", () => {
  const errors = validateInput(makeInput({ clips: [makeClip()], ducking: {} }));
  assert.ok(errors.some((e) => e.path === "ducking"));
});

test("ducking 원소가 객체가 아니면 오류를 반환한다", () => {
  const errors = validateInput(makeInput({ clips: [makeClip()], ducking: [null] }));
  assert.ok(errors.some((e) => e.path === "ducking[0]" && /객체/.test(e.message)));
});

test("덕킹 attackSec/releaseSec 음수·비숫자와 amountDb 경계를 검증한다", () => {
  const baseClips = [
    makeClip({ id: "music-1", track: "music" }),
    makeClip({ id: "dlg-1", track: "dialogue" }),
  ];
  const invalid = validateInput(
    makeInput({
      clips: baseClips,
      ducking: [
        {
          id: "duck-1",
          musicClipId: "music-1",
          dialogueClipId: "dlg-1",
          amountDb: -60.1,
          attackSec: -0.1,
          releaseSec: "0.3",
        },
      ],
    }),
  );
  assert.ok(invalid.some((e) => e.path === "ducking[0].amountDb"));
  assert.ok(invalid.some((e) => e.path === "ducking[0].attackSec"));
  assert.ok(invalid.some((e) => e.path === "ducking[0].releaseSec"));

  const lower = validateInput(
    makeInput({
      clips: baseClips,
      ducking: [
        {
          id: "duck-min",
          musicClipId: "music-1",
          dialogueClipId: "dlg-1",
          amountDb: -60,
          attackSec: 0,
          releaseSec: 0,
        },
      ],
    }),
  );
  assert.deepEqual(lower, []);
});

test("덕킹 dialogueClipId가 null이면 검증을 통과하고 null로 정규화된다", () => {
  const input = makeInput({
    clips: [
      makeClip({ id: "music-1", track: "music", start: 0, duration: 3 }),
      makeClip({ id: "dlg-1", track: "dialogue", start: 1, duration: 1 }),
    ],
    ducking: [
      { id: "duck-all", musicClipId: "music-1", dialogueClipId: null, amountDb: -6 },
    ],
  });
  assert.deepEqual(validateInput(input), []);
  const normalized = normalizeInput(input);
  assert.equal(normalized.ducking[0].dialogueClipId, null);
  assert.equal(normalized.ducking[0].attackSec, 0);
  assert.equal(normalized.ducking[0].releaseSec, 0);
});

test("덕킹 dialogueClipId가 존재하지 않거나 다른 트랙이면 오류를 반환한다", () => {
  const input = makeInput({
    clips: [
      makeClip({ id: "music-1", track: "music" }),
      makeClip({ id: "music-2", track: "music", start: 1 }),
    ],
    ducking: [
      { id: "d1", musicClipId: "music-1", dialogueClipId: "missing", amountDb: -6 },
      { id: "d2", musicClipId: "music-1", dialogueClipId: "music-2", amountDb: -6 },
    ],
  });
  const errors = validateInput(input);
  assert.ok(errors.some((e) => e.path === "ducking[0].dialogueClipId" && /존재하지 않는/.test(e.message)));
  assert.ok(errors.some((e) => e.path === "ducking[1].dialogueClipId" && /대사\(dialogue\)/.test(e.message)));
});

test("normalizeInput은 project 생략 시 id/name을 null로, rules 생략 시 기본값으로 채운다", () => {
  const input = makeInput({ clips: [makeClip()] });
  delete input.project;
  delete input.rules;
  delete input.ducking;
  const normalized = normalizeInput(input);
  assert.deepEqual(normalized.project, { id: null, name: null });
  assert.deepEqual(normalized.rules, { ...DEFAULT_RULES });
  assert.equal(normalized.ducking.length, 0);
  assert.equal(normalized.clips[0].end, normalized.clips[0].start + normalized.clips[0].duration);
});

test("ValidationError는 첫 오류 경로와 메시지를 요약에 담는다", () => {
  const error = new ValidationError([
    { path: "clips[0].start", message: "시작 시간은 0 이상의 유한한 숫자여야 합니다." },
    { path: "clips[0].duration", message: "길이는 0보다 큰 유한한 숫자여야 합니다." },
  ]);
  assert.match(error.message, /2개 오류/);
  assert.match(error.message, /clips\[0\]\.start/);
  assert.equal(error.name, "ValidationError");
  assert.equal(error.errors.length, 2);
});

// ---------------------------------------------------------------------------
// 규칙 경계
// ---------------------------------------------------------------------------

test("단일 피크가 트루피크 상한과 정확히 같으면 차단하지 않는다", () => {
  const result = analyzeMix(
    makeInput({
      truePeakCeilingDb: -1,
      clips: [makeClip({ id: "edge", peakDbfs: -1, rmsDbfs: -16 })],
    }),
  );
  assert.ok(!codesOf(result).includes("TRUE_PEAK_EXCEEDED"));
  assert.ok(!codesOf(result).includes("OVERLAP_PEAK_EXCEEDED"));
});

test("단일 피크가 트루피크 상한을 아주 조금만 넘어도 차단한다", () => {
  const result = analyzeMix(
    makeInput({
      truePeakCeilingDb: -1,
      clips: [makeClip({ id: "over", peakDbfs: -1 + 1e-6, rmsDbfs: -16 })],
    }),
  );
  const finding = result.findings.find((f) => f.code === "TRUE_PEAK_EXCEEDED");
  assert.ok(finding);
  assert.deepEqual(finding.ids, ["over"]);
});

test("페이드 구간에서도 램프 정점(게인 1)의 피크가 상한을 넘으면 차단한다", () => {
  // 원본 추정 방식: 구간 피크 게인은 구간 양끝/중앙의 최댓값 → 페이드가 있어도 정점 게인 1을 포함한다.
  const result = analyzeMix(
    makeInput({
      truePeakCeilingDb: -1,
      clips: [
        makeClip({ id: "faded", duration: 1, fadeIn: 0.5, fadeOut: 0.5, peakDbfs: 0, rmsDbfs: -16 }),
      ],
    }),
  );
  assert.ok(codesOf(result).includes("TRUE_PEAK_EXCEEDED"));
  assert.equal(result.summary.maxPeakDbfs, 0);
});

test("라우드니스 편차가 허용 LU와 정확히 같으면 차단하지 않는다", () => {
  const result = analyzeMix(
    makeInput({
      targetLufs: -16,
      rules: { lufsToleranceLu: 6 },
      clips: [makeClip({ id: "hot", peakDbfs: -6, rmsDbfs: -10 })],
    }),
  );
  assert.ok(!codesOf(result).includes("LOUDNESS_DEVIATION"));
  assert.equal(result.summary.loudnessDeviationLu, 6);
});

test("페이드 인 길이가 클립 길이와 정확히 같으면 허용한다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [makeClip({ id: "fade-full", duration: 1, fadeIn: 1, fadeOut: 0 })],
    }),
  );
  assert.ok(!codesOf(result).includes("FADE_REVERSED"));
  assert.ok(!codesOf(result).includes("FADE_OVERLAP"));
});

test("페이드 인과 아웃이 모두 클립 길이를 넘으면 FADE_REVERSED 한 건만 낸다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [makeClip({ id: "both", duration: 1, fadeIn: 1.2, fadeOut: 1.3 })],
    }),
  );
  const fades = result.findings.filter((f) => f.code.startsWith("FADE_"));
  assert.equal(fades.length, 1);
  assert.equal(fades[0].code, "FADE_REVERSED");
});

test("무음 구간이 기준과 정확히 같으면 경고하지 않는다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "a", start: 0, duration: 1 }),
        makeClip({ id: "b", start: 3, duration: 1 }),
      ],
      rules: { lufsToleranceLu: 100, silenceThresholdSec: 2 },
    }),
  );
  assert.ok(!codesOf(result).includes("SILENCE_GAP"));
});

test("무음 구간이 기준을 아주 조금만 넘어도 경고한다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "a", start: 0, duration: 1 }),
        makeClip({ id: "b", start: 3.001, duration: 1 }),
      ],
      rules: { lufsToleranceLu: 100, silenceThresholdSec: 2 },
    }),
  );
  assert.ok(codesOf(result).includes("SILENCE_GAP"));
});

test("안쪽에 완전히 포함된 클립은 무음 구간 판정을 방해하지 않는다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "long", start: 0, duration: 10 }),
        makeClip({ id: "inner", start: 2, duration: 1 }),
        makeClip({ id: "after", start: 13, duration: 1 }),
      ],
      rules: { lufsToleranceLu: 100, silenceThresholdSec: 2 },
    }),
  );
  const gaps = result.findings.filter((f) => f.code === "SILENCE_GAP");
  assert.equal(gaps.length, 1);
  assert.deepEqual(gaps[0].ids, ["long", "after"]);
  assert.equal(gaps[0].start, 10);
  assert.equal(gaps[0].end, 13);
});

test("선행 무음(첫 클립 시작 전)은 SILENCE_GAP으로 보지 않는다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [makeClip({ id: "late", start: 5, duration: 1 })],
      rules: { lufsToleranceLu: 100, silenceThresholdSec: 2 },
    }),
  );
  assert.ok(!codesOf(result).includes("SILENCE_GAP"));
  assert.equal(result.summary.durationSec, 1);
});

test("게인 차이가 기준과 정확히 같으면 경고하지 않고, 넘으면 경고한다", () => {
  const exact = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "fx-1", track: "effect", start: 0, duration: 1, gainDb: 0 }),
        makeClip({ id: "fx-2", track: "effect", start: 1, duration: 1, gainDb: -6 }),
      ],
    }),
  );
  assert.ok(!codesOf(exact).includes("GAIN_JUMP"));

  const over = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "fx-1", track: "effect", start: 0, duration: 1, gainDb: 0 }),
        makeClip({ id: "fx-2", track: "effect", start: 1, duration: 1, gainDb: -6.01 }),
      ],
    }),
  );
  assert.ok(codesOf(over).includes("GAIN_JUMP"));
});

test("게인 급변은 시작 시간 순 인접 쌍만 비교한다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "fx-c", track: "effect", start: 4, duration: 1, gainDb: 0 }),
        makeClip({ id: "fx-a", track: "effect", start: 0, duration: 1, gainDb: 0 }),
        makeClip({ id: "fx-b", track: "effect", start: 2, duration: 1, gainDb: 0 }),
      ],
    }),
  );
  assert.ok(!codesOf(result).includes("GAIN_JUMP"));
  const active = result.segments.filter((s) => s.activeClipIds.length > 0);
  assert.deepEqual(active.map((s) => s.activeClipIds), [["fx-a"], ["fx-b"], ["fx-c"]]);
});

test("대사·음악이 겹치지 않으면 덕킹 규칙이 없어도 경고하지 않는다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "music-1", track: "music", start: 0, duration: 2 }),
        makeClip({ id: "dlg-1", track: "dialogue", start: 2, duration: 2 }),
      ],
      ducking: [],
    }),
  );
  assert.ok(!codesOf(result).includes("DUCKING_MISSING"));
  assert.equal(result.verdict, "정상");
});

test("대사가 없으면 음악 클립만으로는 덕킹 경고가 없다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [makeClip({ id: "music-1", track: "music", start: 0, duration: 2 })],
      ducking: [],
    }),
  );
  assert.ok(!codesOf(result).includes("DUCKING_MISSING"));
});

test("음악 2개가 같은 대사와 겹칠 때 덕킹 없는 음악만 경고한다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "music-1", track: "music", start: 0, duration: 2, peakDbfs: -12, rmsDbfs: -18 }),
        makeClip({ id: "music-2", track: "music", start: 0, duration: 2, peakDbfs: -14, rmsDbfs: -20 }),
        makeClip({ id: "dlg-1", track: "dialogue", start: 0, duration: 2, peakDbfs: -10, rmsDbfs: -16 }),
      ],
      ducking: [
        { id: "duck-1", musicClipId: "music-1", dialogueClipId: "dlg-1", amountDb: -6 },
      ],
    }),
  );
  const missing = result.findings.filter((f) => f.code === "DUCKING_MISSING");
  assert.equal(missing.length, 1);
  assert.deepEqual(missing[0].ids, ["music-2", "dlg-1"]);
});

test("겹치지 않는 대사 클립을 가리키는 덕킹 규칙은 적용 목록에 오르지 않는다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "music-1", track: "music", start: 0, duration: 2 }),
        makeClip({ id: "dlg-1", track: "dialogue", start: 2, duration: 2 }),
      ],
      ducking: [
        { id: "duck-1", musicClipId: "music-1", dialogueClipId: "dlg-1", amountDb: -6 },
      ],
    }),
  );
  assert.equal(result.duckingApplied.length, 0);
  assert.equal(result.summary.duckingAppliedCount, 0);
  assert.ok(!codesOf(result).includes("DUCKING_MISSING"));
});

test("차단 finding은 경고보다 먼저, 같은 심각도는 시작 시간 순으로 정렬된다", () => {
  const result = analyzeMix(
    makeInput({
      targetLufs: -16,
      rules: { lufsToleranceLu: 100, silenceThresholdSec: 1 },
      clips: [
        makeClip({ id: "a", start: 0, duration: 1, fadeIn: 0.6, fadeOut: 0.6 }),
        makeClip({ id: "b", start: 5, duration: 1, sampleRate: 44100 }),
      ],
    }),
  );
  const severities = result.findings.map((f) => f.severity);
  const firstWarn = severities.indexOf("warn");
  assert.ok(firstWarn > 0);
  assert.ok(severities.slice(firstWarn).every((s) => s === "warn"));
  const warns = result.findings.filter((f) => f.severity === "warn");
  const starts = warns.map((f) => f.start ?? Number.POSITIVE_INFINITY);
  assert.deepEqual(starts, [...starts].sort((x, y) => x - y));
});

test("finding details의 임계값은 사용자 rules 값을 그대로 반영한다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "a", start: 0, duration: 1, gainDb: 0 }),
        makeClip({ id: "b", start: 1, duration: 1, gainDb: -9 }),
      ],
      rules: { lufsToleranceLu: 100, gainJumpThresholdDb: 4.5 },
    }),
  );
  const finding = result.findings.find((f) => f.code === "GAIN_JUMP");
  assert.ok(finding);
  assert.equal(finding.details.thresholdDb, 4.5);
  assert.equal(finding.details.differenceDb, 9);
});

// ---------------------------------------------------------------------------
// 리포트·CLI 경계
// ---------------------------------------------------------------------------

test("toJSON은 개행으로 끝나고 스키마 버전을 포함한다", () => {
  const result = analyzeMix(makeInput({ clips: [makeClip()] }));
  const text = toJSON(result);
  assert.ok(text.endsWith("\n"));
  assert.equal(JSON.parse(text).schemaVersion, SCHEMA_VERSION);
});

test("toMarkdown은 셀 안의 파이프와 줄바꿈을 이스케이프한다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "music-1", track: "music", start: 0, duration: 2 }),
        makeClip({ id: "dlg-1", track: "dialogue", start: 0, duration: 2 }),
      ],
      ducking: [
        { id: "duck|pipe\nid", musicClipId: "music-1", dialogueClipId: "dlg-1", amountDb: -6 },
      ],
    }),
  );
  const md = toMarkdown(result);
  assert.match(md, /duck\\\|pipe id/);
});

test("프로젝트 정보가 없으면 이름 없음 문구를 출력한다", () => {
  const input = makeInput({ clips: [makeClip()] });
  delete input.project;
  const md = toMarkdown(analyzeMix(input));
  assert.match(md, /프로젝트: \(이름 없음\)/);
});

test("CLI는 --format=json 형식도 처리한다", () => {
  const sample = fileURLToPath(new URL("../../src/modules/monta-prep-audiomix/samples/peak-exceeded.json", import.meta.url));
  const run = spawnSync(process.execPath, [cliPath, sample, "--format=json"], {
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).verdict, "차단");
});

test("CLI는 잘못된 JSON 파일에 파싱 오류를 출력하고 종료 코드 1로 끝난다", () => {
  const dir = mkdtempSync(join(tmpdir(), "mix-plan-cli-"));
  const badJson = join(dir, "broken.json");
  writeFileSync(badJson, "{ not json", "utf8");
  const run = spawnSync(process.execPath, [cliPath, badJson], { encoding: "utf8" });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /JSON 파싱 실패/);
});

test("CLI는 없는 파일 경로에 오류를 출력하고 종료 코드 1로 끝난다", () => {
  const run = spawnSync(process.execPath, [cliPath, "/nonexistent/input.json"], {
    encoding: "utf8",
  });
  assert.equal(run.status, 1);
  assert.ok(run.stderr.length > 0);
});

test("CLI는 알 수 없는 포맷이면 사용법을 출력하고 종료 코드 2로 끝난다", () => {
  const sample = fileURLToPath(new URL("../../src/modules/monta-prep-audiomix/samples/normal-ducking.json", import.meta.url));
  const run = spawnSync(process.execPath, [cliPath, sample, "--format", "xml"], {
    encoding: "utf8",
  });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /사용법/);
});

test("assertValidInput은 통과한 입력을 그대로 반환한다", () => {
  const input = makeInput({ clips: [makeClip()] });
  assert.equal(assertValidInput(input), input);
});

test("estimateLufs가 null이 되는 비정상 케이스도 크래시 없이 차단된다", () => {
  // 페이드 인이 비정상적으로 길어 구간 피크/전력이 EPSILON 미만이 되는 경우
  const result = analyzeMix(
    makeInput({
      clips: [makeClip({ id: "tiny-fade", duration: 1e-6, fadeIn: 1e9 })],
    }),
  );
  assert.equal(result.status, "blocked");
  assert.ok(codesOf(result).includes("LOUDNESS_DEVIATION"));
});
