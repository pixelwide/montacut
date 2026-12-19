import test from "node:test";
import assert from "node:assert/strict";
import { analyzeMix } from "../../src/modules/monta-prep-audiomix/scripts/audio/mix-plan.mjs";
import { codesOf, makeClip, makeInput } from "./helpers.mjs";

test("기본 대사 클립 하나는 정상 판정이다", () => {
  const result = analyzeMix(
    makeInput({
      targetLufs: -16,
      rules: { lufsToleranceLu: 1 },
      clips: [
        makeClip({
          id: "dlg-1",
          track: "dialogue",
          peakDbfs: -6,
          rmsDbfs: -16,
        }),
      ],
    }),
  );
  assert.equal(result.verdict, "정상");
  assert.equal(result.status, "ok");
  assert.deepEqual(result.findings, []);
});

test("겹침 구간 합산 피크가 트루피크 상한을 초과하면 차단한다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "fx-a", start: 0, duration: 2, peakDbfs: -3, rmsDbfs: -16 }),
        makeClip({ id: "fx-b", start: 0, duration: 2, peakDbfs: -3, rmsDbfs: -16 }),
      ],
    }),
  );
  const overlap = result.findings.find((f) => f.code === "OVERLAP_PEAK_EXCEEDED");
  assert.ok(overlap);
  assert.equal(overlap.severity, "block");
  assert.deepEqual(overlap.ids, ["fx-a", "fx-b"]);
  assert.equal(result.verdict, "차단");
});

test("겹침 구간 합산 피크가 상한 이하이면 피크 차단이 없다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "fx-a", start: 0, duration: 2, peakDbfs: -10, rmsDbfs: -18 }),
        makeClip({ id: "fx-b", start: 0, duration: 2, peakDbfs: -10, rmsDbfs: -18 }),
      ],
    }),
  );
  assert.ok(!codesOf(result).includes("OVERLAP_PEAK_EXCEEDED"));
  assert.ok(!codesOf(result).includes("TRUE_PEAK_EXCEEDED"));
  assert.equal(result.verdict, "정상");
});

test("단일 클립 피크가 트루피크 상한을 초과하면 차단한다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [makeClip({ id: "loud-1", peakDbfs: 0, rmsDbfs: -16 })],
    }),
  );
  const finding = result.findings.find((f) => f.code === "TRUE_PEAK_EXCEEDED");
  assert.ok(finding);
  assert.equal(finding.severity, "block");
  assert.deepEqual(finding.ids, ["loud-1"]);
  assert.ok(!codesOf(result).includes("OVERLAP_PEAK_EXCEEDED"));
});

test("대사 구간에 음악 덕킹이 없으면 경고한다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "music-1", track: "music", start: 0, duration: 3, peakDbfs: -12, rmsDbfs: -18 }),
        makeClip({ id: "dlg-1", track: "dialogue", start: 1, duration: 1, peakDbfs: -10, rmsDbfs: -16 }),
      ],
      ducking: [],
    }),
  );
  const finding = result.findings.find((f) => f.code === "DUCKING_MISSING");
  assert.ok(finding);
  assert.equal(finding.severity, "warn");
  assert.deepEqual(finding.ids, ["music-1", "dlg-1"]);
  assert.equal(result.verdict, "주의");
});

test("대사 구간에 덕킹이 적용되면 경고가 없고 적용 목록에 기록된다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "music-1", track: "music", start: 0, duration: 3, peakDbfs: -12, rmsDbfs: -18 }),
        makeClip({ id: "dlg-1", track: "dialogue", start: 1, duration: 1, peakDbfs: -10, rmsDbfs: -16 }),
      ],
      ducking: [
        { id: "duck-1", musicClipId: "music-1", dialogueClipId: "dlg-1", amountDb: -6 },
      ],
    }),
  );
  assert.ok(!codesOf(result).includes("DUCKING_MISSING"));
  assert.equal(result.duckingApplied.length, 1);
  assert.equal(result.duckingApplied[0].ruleId, "duck-1");
  assert.equal(result.duckingApplied[0].musicClipId, "music-1");
  assert.equal(result.duckingApplied[0].dialogueClipId, "dlg-1");
  assert.equal(result.duckingApplied[0].amountDb, -6);
  assert.equal(result.duckingApplied[0].start, 1);
  assert.equal(result.duckingApplied[0].end, 2);
  assert.equal(result.duckingApplied[0].durationSec, 1);
  assert.equal(result.verdict, "정상");
});

test("덕킹 감쇠량이 0 dB이면 실질 미적용으로 경고한다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "music-1", track: "music", start: 0, duration: 2, peakDbfs: -12, rmsDbfs: -18 }),
        makeClip({ id: "dlg-1", track: "dialogue", start: 0, duration: 2, peakDbfs: -10, rmsDbfs: -16 }),
      ],
      ducking: [
        { id: "duck-1", musicClipId: "music-1", dialogueClipId: "dlg-1", amountDb: 0 },
      ],
    }),
  );
  const finding = result.findings.find((f) => f.code === "DUCKING_MISSING");
  assert.ok(finding);
  assert.match(finding.message, /0 dB/);
  assert.equal(result.duckingApplied.length, 0);
});

test("dialogueClipId가 없는 덕킹 규칙은 모든 대사 클립에 적용된다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "music-1", track: "music", start: 0, duration: 4, peakDbfs: -12, rmsDbfs: -18 }),
        makeClip({ id: "dlg-1", track: "dialogue", start: 0, duration: 2, peakDbfs: -10, rmsDbfs: -16 }),
        makeClip({ id: "dlg-2", track: "dialogue", start: 2, duration: 2, peakDbfs: -10, rmsDbfs: -16 }),
      ],
      ducking: [
        { id: "duck-all", musicClipId: "music-1", amountDb: -6 },
      ],
    }),
  );
  assert.ok(!codesOf(result).includes("DUCKING_MISSING"));
  assert.equal(result.duckingApplied.length, 2);
  assert.deepEqual(
    result.duckingApplied.map((item) => item.dialogueClipId),
    ["dlg-1", "dlg-2"],
  );
});

test("페이드 인과 아웃이 겹치면 차단한다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "clip-fade", duration: 1, fadeIn: 0.6, fadeOut: 0.6 }),
      ],
    }),
  );
  const finding = result.findings.find((f) => f.code === "FADE_OVERLAP");
  assert.ok(finding);
  assert.equal(finding.severity, "block");
  assert.deepEqual(finding.ids, ["clip-fade"]);
  assert.equal(result.verdict, "차단");
});

test("페이드 길이가 클립 길이를 초과하면 역전으로 차단한다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [makeClip({ id: "clip-rev", duration: 1, fadeIn: 1.5, fadeOut: 0 })],
    }),
  );
  const finding = result.findings.find((f) => f.code === "FADE_REVERSED");
  assert.ok(finding);
  assert.equal(finding.severity, "block");
  assert.deepEqual(finding.ids, ["clip-rev"]);
});

test("페이드 합이 클립 길이와 정확히 같으면 허용한다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [makeClip({ id: "clip-edge", duration: 1, fadeIn: 0.5, fadeOut: 0.5 })],
    }),
  );
  assert.ok(!codesOf(result).includes("FADE_OVERLAP"));
  assert.ok(!codesOf(result).includes("FADE_REVERSED"));
});

test("무음 구간이 기준을 초과하면 경고한다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "a", start: 0, duration: 1 }),
        makeClip({ id: "b", start: 4, duration: 1 }),
      ],
      rules: { lufsToleranceLu: 100, silenceThresholdSec: 2 },
    }),
  );
  const finding = result.findings.find((f) => f.code === "SILENCE_GAP");
  assert.ok(finding);
  assert.equal(finding.severity, "warn");
  assert.deepEqual(finding.ids, ["a", "b"]);
  assert.equal(finding.start, 1);
  assert.equal(finding.end, 4);
  assert.equal(result.verdict, "주의");
});

test("무음 구간이 기준 이하이면 경고하지 않는다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "a", start: 0, duration: 1 }),
        makeClip({ id: "b", start: 2.5, duration: 1 }),
      ],
      rules: { lufsToleranceLu: 100, silenceThresholdSec: 2 },
    }),
  );
  assert.ok(!codesOf(result).includes("SILENCE_GAP"));
});

test("같은 트랙 인접 클립의 게인 차이가 크면 경고한다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "fx-1", track: "effect", start: 0, duration: 1, gainDb: 0 }),
        makeClip({ id: "fx-2", track: "effect", start: 1, duration: 1, gainDb: -8 }),
      ],
    }),
  );
  const finding = result.findings.find((f) => f.code === "GAIN_JUMP");
  assert.ok(finding);
  assert.equal(finding.severity, "warn");
  assert.deepEqual(finding.ids, ["fx-1", "fx-2"]);
  assert.equal(finding.details.differenceDb, 8);
});

test("다른 트랙의 게인 차이는 게인 급변으로 경고하지 않는다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "dlg-1", track: "dialogue", start: 0, duration: 1, gainDb: 0 }),
        makeClip({ id: "fx-1", track: "effect", start: 0, duration: 1, gainDb: -12 }),
      ],
    }),
  );
  assert.ok(!codesOf(result).includes("GAIN_JUMP"));
});

test("게인 차이가 기준 이하이면 경고하지 않는다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "fx-1", track: "effect", start: 0, duration: 1, gainDb: 0 }),
        makeClip({ id: "fx-2", track: "effect", start: 1, duration: 1, gainDb: -3 }),
      ],
    }),
  );
  assert.ok(!codesOf(result).includes("GAIN_JUMP"));
});

test("추정 라우드니스가 목표보다 크게 높으면 차단한다", () => {
  const result = analyzeMix(
    makeInput({
      targetLufs: -16,
      rules: { lufsToleranceLu: 1 },
      clips: [makeClip({ id: "hot", peakDbfs: -6, rmsDbfs: -10 })],
    }),
  );
  const finding = result.findings.find((f) => f.code === "LOUDNESS_DEVIATION");
  assert.ok(finding);
  assert.equal(finding.severity, "block");
  assert.equal(finding.details.integratedLufs, -10);
  assert.equal(finding.details.deviationLu, 6);
  assert.equal(result.verdict, "차단");
});

test("추정 라우드니스가 목표보다 크게 낮으면 차단한다", () => {
  const result = analyzeMix(
    makeInput({
      targetLufs: -16,
      rules: { lufsToleranceLu: 1 },
      clips: [makeClip({ id: "quiet", peakDbfs: -18, rmsDbfs: -24 })],
    }),
  );
  const finding = result.findings.find((f) => f.code === "LOUDNESS_DEVIATION");
  assert.ok(finding);
  assert.equal(finding.details.integratedLufs, -24);
  assert.equal(finding.details.deviationLu, 8);
});

test("라우드니스 편차가 허용 범위 안이면 차단하지 않는다", () => {
  const result = analyzeMix(
    makeInput({
      targetLufs: -16,
      rules: { lufsToleranceLu: 1 },
      clips: [makeClip({ id: "ok", peakDbfs: -12, rmsDbfs: -16 })],
    }),
  );
  assert.ok(!codesOf(result).includes("LOUDNESS_DEVIATION"));
  assert.equal(result.verdict, "정상");
});

test("사용자 허용 LU 기준이 적용된다", () => {
  const clip = makeClip({ id: "hot", peakDbfs: -6, rmsDbfs: -10 });
  const relaxed = analyzeMix(
    makeInput({
      targetLufs: -16,
      rules: { lufsToleranceLu: 6.5 },
      clips: [clip],
    }),
  );
  const strict = analyzeMix(
    makeInput({
      targetLufs: -16,
      rules: { lufsToleranceLu: 5.5 },
      clips: [clip],
    }),
  );
  assert.ok(!codesOf(relaxed).includes("LOUDNESS_DEVIATION"));
  assert.ok(codesOf(strict).includes("LOUDNESS_DEVIATION"));
});

test("클립 샘플레이트가 프로젝트와 다르면 경고한다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "dlg-1", track: "dialogue", peakDbfs: -12, rmsDbfs: -16, sampleRate: 44100 }),
      ],
    }),
  );
  const finding = result.findings.find((f) => f.code === "SAMPLE_RATE_MISMATCH");
  assert.ok(finding);
  assert.equal(finding.severity, "warn");
  assert.deepEqual(finding.ids, ["dlg-1"]);
  assert.equal(finding.details.actualSampleRate, 44100);
  assert.equal(result.verdict, "주의");
});

test("클립 채널 수가 프로젝트와 다르면 경고한다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "dlg-1", track: "dialogue", peakDbfs: -12, rmsDbfs: -16, channels: 1 }),
      ],
    }),
  );
  const finding = result.findings.find((f) => f.code === "CHANNEL_MISMATCH");
  assert.ok(finding);
  assert.equal(finding.severity, "warn");
  assert.deepEqual(finding.ids, ["dlg-1"]);
  assert.equal(finding.details.actualChannels, 1);
});

test("구간별 피크와 추정 LUFS, 무음 구간을 요약한다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "a", start: 0, duration: 1, peakDbfs: -12, rmsDbfs: -18 }),
        makeClip({ id: "b", start: 2, duration: 1, peakDbfs: -12, rmsDbfs: -18 }),
      ],
      rules: { lufsToleranceLu: 100, silenceThresholdSec: 2 },
    }),
  );
  assert.equal(result.segments.length, 3);
  const active = result.segments[0];
  assert.deepEqual(active.activeClipIds, ["a"]);
  assert.equal(active.peakDbfs, -12);
  assert.equal(active.estimatedLufs, -18);
  const silent = result.segments[1];
  assert.deepEqual(silent.activeClipIds, []);
  assert.equal(silent.peakDbfs, null);
  assert.equal(silent.estimatedLufs, null);
  assert.equal(result.summary.segmentCount, 3);
});

test("덕킹은 음악 클립의 피크와 라우드니스 추정을 낮춘다", () => {
  const clips = [
    makeClip({ id: "music-1", track: "music", start: 0, duration: 2, peakDbfs: -10, rmsDbfs: -16 }),
    makeClip({ id: "dlg-1", track: "dialogue", start: 0, duration: 2, peakDbfs: -10, rmsDbfs: -16 }),
  ];
  const withoutDuck = analyzeMix(makeInput({ clips, ducking: [] }));
  const withDuck = analyzeMix(
    makeInput({
      clips,
      ducking: [
        { id: "duck-1", musicClipId: "music-1", dialogueClipId: "dlg-1", amountDb: -6 },
      ],
    }),
  );
  assert.ok(withDuck.summary.maxPeakDbfs < withoutDuck.summary.maxPeakDbfs);
  assert.ok(withDuck.summary.integratedLufs < withoutDuck.summary.integratedLufs);
  assert.ok(withDuck.segments.some((s) => s.duckedClipIds.includes("music-1")));
  assert.equal(withDuck.summary.duckingAppliedCount, 1);
});

test("여러 덕킹 규칙이 겹치면 가장 강한 감쇠를 적용한다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "music-1", track: "music", start: 0, duration: 2, peakDbfs: -12, rmsDbfs: -18 }),
        makeClip({ id: "dlg-1", track: "dialogue", start: 0, duration: 2, peakDbfs: -12, rmsDbfs: -18 }),
      ],
      ducking: [
        { id: "duck-a", musicClipId: "music-1", dialogueClipId: "dlg-1", amountDb: -3 },
        { id: "duck-b", musicClipId: "music-1", dialogueClipId: "dlg-1", amountDb: -9 },
      ],
    }),
  );
  assert.equal(result.duckingApplied.length, 2);
  const activeSegment = result.segments.find((s) => s.activeClipIds.length === 2);
  assert.deepEqual(activeSegment.duckedClipIds, ["music-1"]);
  // 음악 피크 -12-9=-21dBFS(0.0891) + 대사 -12dBFS(0.2512) = 0.3403 -> 약 -9.36 dBFS
  assert.ok(Math.abs(activeSegment.peakDbfs - -9.36) < 0.05);
});

test("차단과 경고가 함께 있으면 판정은 차단이다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "fx-1", start: 0, duration: 1, peakDbfs: 0, rmsDbfs: -16, sampleRate: 44100 }),
      ],
    }),
  );
  assert.ok(result.summary.blockCount > 0);
  assert.ok(result.summary.warnCount > 0);
  assert.equal(result.verdict, "차단");
});

test("모든 finding은 severity, code, message, ids를 가진다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "fx-1", start: 0, duration: 1, peakDbfs: -3, rmsDbfs: -16, sampleRate: 44100 }),
        makeClip({ id: "fx-2", start: 0, duration: 1, peakDbfs: -3, rmsDbfs: -16, channels: 1 }),
      ],
    }),
  );
  assert.ok(result.findings.length > 0);
  for (const item of result.findings) {
    assert.ok(["block", "warn"].includes(item.severity));
    assert.equal(typeof item.code, "string");
    assert.ok(item.message.length > 0);
    assert.ok(Array.isArray(item.ids) && item.ids.length > 0);
  }
});
