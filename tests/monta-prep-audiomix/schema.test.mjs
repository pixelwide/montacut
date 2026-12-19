import test from "node:test";
import assert from "node:assert/strict";
import {
  ValidationError,
  assertValidInput,
  normalizeInput,
  validateInput,
} from "../../src/modules/monta-prep-audiomix/scripts/audio/mix-plan.mjs";
import { makeClip, makeInput } from "./helpers.mjs";

test("유효한 기본 입력은 검증 오류가 없다", () => {
  const input = makeInput({ clips: [makeClip({ id: "dlg-1", track: "dialogue" })] });
  assert.deepEqual(validateInput(input), []);
});

test("입력이 객체가 아니면 한국어 오류를 반환한다", () => {
  const errors = validateInput(null);
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /JSON 객체/);
});

test("clips가 없거나 비어 있으면 오류를 반환한다", () => {
  const missing = validateInput(makeInput({ clips: undefined }));
  assert.ok(missing.some((e) => e.path === "clips" && /배열/.test(e.message)));

  const empty = validateInput(makeInput({ clips: [] }));
  assert.ok(empty.some((e) => e.path === "clips" && /하나 이상/.test(e.message)));
});

test("클립 id가 중복되면 오류를 반환한다", () => {
  const input = makeInput({
    clips: [makeClip({ id: "dup" }), makeClip({ id: "dup", start: 2 })],
  });
  const errors = validateInput(input);
  assert.ok(errors.some((e) => e.path === "clips[1].id" && /중복/.test(e.message)));
});

test("트랙 종류가 허용되지 않으면 오류를 반환한다", () => {
  const input = makeInput({ clips: [makeClip({ track: "voice" })] });
  const errors = validateInput(input);
  assert.ok(errors.some((e) => e.path === "clips[0].track" && /dialogue, music, effect/.test(e.message)));
});

test("시작 시간이 음수이거나 길이가 0 이하이면 오류를 반환한다", () => {
  const input = makeInput({
    clips: [makeClip({ start: -1, duration: 0 })],
  });
  const errors = validateInput(input);
  assert.ok(errors.some((e) => e.path === "clips[0].start"));
  assert.ok(errors.some((e) => e.path === "clips[0].duration"));
});

test("페이드 길이가 음수이면 오류를 반환한다", () => {
  const input = makeInput({ clips: [makeClip({ fadeIn: -0.1, fadeOut: 0 })] });
  const errors = validateInput(input);
  assert.ok(errors.some((e) => e.path === "clips[0].fadeIn" && /페이드/.test(e.message)));
});

test("RMS가 피크보다 크면 오류를 반환한다", () => {
  const input = makeInput({
    clips: [makeClip({ peakDbfs: -12, rmsDbfs: -6 })],
  });
  const errors = validateInput(input);
  assert.ok(errors.some((e) => e.path === "clips[0].rmsDbfs" && /RMS는 피크보다 클 수 없습니다/.test(e.message)));
});

test("targetLufs와 truePeakCeilingDb 범위를 검증한다", () => {
  const errors = validateInput(makeInput({ targetLufs: 5, truePeakCeilingDb: 2 }));
  assert.ok(errors.some((e) => e.path === "targetLufs"));
  assert.ok(errors.some((e) => e.path === "truePeakCeilingDb"));
});

test("sampleRate와 channels를 검증한다", () => {
  const errors = validateInput(makeInput({ sampleRate: 1234, channels: 0 }));
  assert.ok(errors.some((e) => e.path === "sampleRate"));
  assert.ok(errors.some((e) => e.path === "channels"));
});

test("클립 sampleRate와 channels를 검증한다", () => {
  const errors = validateInput(
    makeInput({ clips: [makeClip({ sampleRate: 44100.5, channels: 64 })] }),
  );
  assert.ok(errors.some((e) => e.path === "clips[0].sampleRate"));
  assert.ok(errors.some((e) => e.path === "clips[0].channels"));
});

test("덕킹 규칙이 없는 음악 클립을 참조하면 오류를 반환한다", () => {
  const input = makeInput({
    clips: [makeClip({ id: "dlg-1", track: "dialogue" })],
    ducking: [{ id: "duck-1", musicClipId: "missing-music", amountDb: -6 }],
  });
  const errors = validateInput(input);
  assert.ok(errors.some((e) => e.path === "ducking[0].musicClipId" && /존재하지 않는/.test(e.message)));
});

test("덕킹 규칙의 참조 트랙이 맞지 않으면 오류를 반환한다", () => {
  const input = makeInput({
    clips: [
      makeClip({ id: "dlg-1", track: "dialogue" }),
      makeClip({ id: "fx-1", track: "effect", start: 2 }),
    ],
    ducking: [
      { id: "duck-1", musicClipId: "dlg-1", dialogueClipId: "fx-1", amountDb: -6 },
    ],
  });
  const errors = validateInput(input);
  assert.ok(errors.some((e) => e.path === "ducking[0].musicClipId" && /음악\(music\)/.test(e.message)));
  assert.ok(errors.some((e) => e.path === "ducking[0].dialogueClipId" && /대사\(dialogue\)/.test(e.message)));
});

test("덕킹 규칙 id 중복과 감쇠량 범위를 검증한다", () => {
  const input = makeInput({
    clips: [
      makeClip({ id: "music-1", track: "music" }),
      makeClip({ id: "dlg-1", track: "dialogue", start: 0.5 }),
    ],
    ducking: [
      { id: "dup", musicClipId: "music-1", amountDb: 3 },
      { id: "dup", musicClipId: "music-1", amountDb: -6 },
    ],
  });
  const errors = validateInput(input);
  assert.ok(errors.some((e) => e.path === "ducking[0].amountDb"));
  assert.ok(errors.some((e) => e.path === "ducking[1].id" && /중복/.test(e.message)));
});

test("assertValidInput은 한국어 ValidationError를 던진다", () => {
  assert.throws(
    () => assertValidInput({}),
    (error) => {
      assert.ok(error instanceof ValidationError);
      assert.match(error.message, /입력 스키마 검증 실패/);
      assert.ok(error.errors.length > 0);
      assert.ok(error.errors.every((item) => /[가-힣]/.test(item.message)));
      return true;
    },
  );
});

test("normalizeInput은 기본값을 채우고 프로젝트 포맷을 상속한다", () => {
  const normalized = normalizeInput(
    makeInput({
      clips: [makeClip({ fadeIn: undefined, fadeOut: undefined })],
    }),
  );
  assert.equal(normalized.clips[0].fadeIn, 0);
  assert.equal(normalized.clips[0].fadeOut, 0);
  assert.equal(normalized.clips[0].sampleRate, 48000);
  assert.equal(normalized.clips[0].channels, 2);
  assert.equal(normalized.ducking.length, 0);
});
