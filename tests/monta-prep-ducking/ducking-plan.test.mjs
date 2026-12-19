import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  CODES,
  SEVERITY,
  STATUS,
  DEFAULT_POLICY,
  SAMPLES,
  getSample,
  runSamples,
  validateDuckingPlan,
  reportToMarkdown,
  toMarkdown,
  normalizeInput,
  normalizePolicy,
  mergeSpeechRegions,
  round3,
  overlaps,
  computeRegionRamps,
  buildKeyframes,
  musicOverlapStats,
  evaluateRegions,
  evaluatePolicy,
  buildReport,
} from "../../src/modules/monta-prep-ducking/scripts/audio/ducking-plan.mjs";

const CLI_PATH = fileURLToPath(new URL("../../src/modules/monta-prep-ducking/scripts/audio/ducking-plan.mjs", import.meta.url));

const base = () => ({
  timeline: { durationSec: 30 },
  speech: [],
  music: [],
  policy: { ...DEFAULT_POLICY },
});

function makeInput(overrides = {}) {
  return {
    timeline: { durationSec: 30 },
    speech: [{ id: "s1", startSec: 5, endSec: 10, avgLevelDb: -12 }],
    music: [{ id: "m1", startSec: 0, endSec: 30, baseLevelDb: -18 }],
    policy: { ...DEFAULT_POLICY },
    ...overrides,
  };
}

// ===========================================================================
// 원본 input.test.js (14건)
// ===========================================================================

test("normalizeInput: 정책 기본값을 채운다", () => {
  const { policy } = normalizeInput({ timeline: { durationSec: 10 } });
  assert.equal(policy.duckingTargetDb, DEFAULT_POLICY.duckingTargetDb);
  assert.equal(policy.mergeGapSec, DEFAULT_POLICY.mergeGapSec);
  assert.equal(policy.minSpeechMusicMarginDb, DEFAULT_POLICY.minSpeechMusicMarginDb);
});

test("normalizeInput: 대사 구간이 타임라인을 벗어나면 오류", () => {
  const input = base();
  input.speech = [{ id: "s1", startSec: 25, endSec: 35, avgLevelDb: -12 }];
  const { speech, issues } = normalizeInput(input);
  assert.equal(speech.length, 0);
  assert.ok(issues.some((i) => i.code === CODES.OUT_OF_RANGE && i.severity === SEVERITY.ERROR));
});

test("normalizeInput: 음수 시작 시각은 범위 벗어남 오류", () => {
  const input = base();
  input.speech = [{ id: "s1", startSec: -1, endSec: 5, avgLevelDb: -12 }];
  const { issues } = normalizeInput(input);
  assert.ok(issues.some((i) => i.code === CODES.OUT_OF_RANGE));
});

test("normalizeInput: 시작이 끝보다 크면 역전 오류", () => {
  const input = base();
  input.speech = [{ id: "s1", startSec: 8, endSec: 4, avgLevelDb: -12 }];
  const { issues } = normalizeInput(input);
  assert.ok(issues.some((i) => i.code === CODES.REVERSED_RANGE));
});

test("normalizeInput: 길이가 0인 구간은 역전 오류", () => {
  const input = base();
  input.speech = [{ id: "s1", startSec: 5, endSec: 5, avgLevelDb: -12 }];
  const { issues } = normalizeInput(input);
  assert.ok(issues.some((i) => i.code === CODES.REVERSED_RANGE));
});

test("normalizeInput: 타임라인 길이가 0 이하면 입력 오류", () => {
  const input = base();
  input.timeline.durationSec = 0;
  const { issues } = normalizeInput(input);
  assert.ok(issues.some((i) => i.code === CODES.INVALID_INPUT));
});

test("normalizeInput: 음수 어택 정책은 입력 오류", () => {
  const input = base();
  input.policy.attackSec = -0.2;
  const { issues } = normalizeInput(input);
  assert.ok(issues.some((i) => i.code === CODES.INVALID_INPUT && i.ref?.field === "policy.attackSec"));
});

test("normalizeInput: 음악 구간 범위 오류도 검출한다", () => {
  const input = base();
  input.music = [{ id: "m1", startSec: 0, endSec: 40, baseLevelDb: -18 }];
  const { music, issues } = normalizeInput(input);
  assert.equal(music.length, 0);
  assert.ok(issues.some((i) => i.code === CODES.OUT_OF_RANGE && i.ref?.field === "music[0]"));
});

test("mergeSpeechRegions: 겹치는 대사 구간을 병합한다", () => {
  const regions = mergeSpeechRegions(
    [
      { id: "a", startSec: 1, endSec: 5, avgLevelDb: -12 },
      { id: "b", startSec: 4, endSec: 8, avgLevelDb: -12 },
    ],
    0.5,
  );
  assert.equal(regions.length, 1);
  assert.equal(regions[0].startSec, 1);
  assert.equal(regions[0].endSec, 8);
  assert.equal(regions[0].mergedByOverlap, true);
  assert.deepEqual(regions[0].sourceIds, ["a", "b"]);
});

test("mergeSpeechRegions: 병합 간격 이내 근접 구간을 통합한다", () => {
  const regions = mergeSpeechRegions(
    [
      { id: "a", startSec: 1, endSec: 3, avgLevelDb: -12 },
      { id: "b", startSec: 3.4, endSec: 5, avgLevelDb: -12 },
    ],
    0.5,
  );
  assert.equal(regions.length, 1);
  assert.equal(regions[0].mergedByGap, true);
  assert.equal(regions[0].mergedByOverlap, false);
});

test("mergeSpeechRegions: 병합 간격 경계값(정확히 같음)은 통합한다", () => {
  const regions = mergeSpeechRegions(
    [
      { id: "a", startSec: 1, endSec: 3, avgLevelDb: -12 },
      { id: "b", startSec: 3.5, endSec: 5, avgLevelDb: -12 },
    ],
    0.5,
  );
  assert.equal(regions.length, 1);
  assert.equal(regions[0].endSec, 5);
});

test("mergeSpeechRegions: 병합 간격을 넘으면 분리한다", () => {
  const regions = mergeSpeechRegions(
    [
      { id: "a", startSec: 1, endSec: 3, avgLevelDb: -12 },
      { id: "b", startSec: 3.6, endSec: 5, avgLevelDb: -12 },
    ],
    0.5,
  );
  assert.equal(regions.length, 2);
});

test("mergeSpeechRegions: 병합 시 길이 가중 평균 레벨을 계산한다", () => {
  const regions = mergeSpeechRegions(
    [
      { id: "a", startSec: 0, endSec: 2, avgLevelDb: -10 },
      { id: "b", startSec: 2, endSec: 6, avgLevelDb: -20 },
    ],
    0,
  );
  assert.equal(regions.length, 1);
  // (2*-10 + 4*-20) / 6 = -16.667 -> -16.667 반올림
  assert.equal(regions[0].avgLevelDb, -16.667);
  assert.equal(regions[0].mergedCount, 2);
});

test("mergeSpeechRegions: 입력 순서가 뒤섞여도 시작 시각 순으로 정렬한다", () => {
  const regions = mergeSpeechRegions(
    [
      { id: "b", startSec: 10, endSec: 12, avgLevelDb: -12 },
      { id: "a", startSec: 1, endSec: 2, avgLevelDb: -12 },
    ],
    0.5,
  );
  assert.deepEqual(
    regions.map((r) => r.id),
    ["region-1", "region-2"],
  );
  assert.equal(regions[0].startSec, 1);
});

// ===========================================================================
// 원본 plan.test.js (19건)
// ===========================================================================

test("정상 입력은 통과 상태와 키프레임 4개를 만든다", () => {
  const report = validateDuckingPlan(makeInput());
  assert.equal(report.status, STATUS.PASS);
  assert.equal(report.keyframes.length, 4);
  assert.deepEqual(
    report.keyframes.map((k) => [k.timeSec, k.gainDb, k.kind]),
    [
      [5, 0, "start"],
      [5.4, -8, "attack_end"],
      [9.2, -8, "hold_end"],
      [10, 0, "release_end"],
    ],
  );
});

test("어택·릴리스 램프 시각과 게인이 정책과 일치한다", () => {
  const input = makeInput({ policy: { ...DEFAULT_POLICY, attackSec: 0.5, releaseSec: 1.5 } });
  const report = validateDuckingPlan(input);
  const [start, attackEnd, holdEnd, end] = report.keyframes;
  assert.equal(start.timeSec, 5);
  assert.equal(attackEnd.timeSec, 5.5);
  assert.equal(attackEnd.gainDb, -8);
  assert.equal(holdEnd.timeSec, 8.5);
  assert.equal(holdEnd.gainDb, -8);
  assert.equal(end.timeSec, 10);
  assert.equal(end.gainDb, 0);
});

test("어택+릴리스가 구간보다 길면 도달 가능한 감쇠로 줄이고 경고한다", () => {
  const input = makeInput({
    speech: [{ id: "s1", startSec: 5, endSec: 5.6, avgLevelDb: -12 }],
    policy: { ...DEFAULT_POLICY, minHoldSec: 0.5 },
  });
  const report = validateDuckingPlan(input);
  assert.equal(report.status, STATUS.WARNING);
  assert.ok(report.warnings.some((w) => w.code === CODES.ATTACK_RELEASE_TOO_LONG));
  assert.equal(report.regions[0].ramp.reachableDepthDb, 4);
  assert.equal(report.regions[0].ramp.reachesTarget, false);
  assert.ok(report.keyframes.every((k) => k.gainDb >= -4));
});

test("짧은 대사 구간은 최소 유지 미달 경고를 낸다", () => {
  const input = makeInput({
    speech: [{ id: "s1", startSec: 5, endSec: 5.6, avgLevelDb: -12 }],
    policy: { ...DEFAULT_POLICY, attackSec: 0.1, releaseSec: 0.1 },
  });
  const report = validateDuckingPlan(input);
  assert.equal(report.status, STATUS.WARNING);
  assert.ok(report.warnings.some((w) => w.code === CODES.SHORT_SPEECH));
  assert.ok(!report.warnings.some((w) => w.code === CODES.ATTACK_RELEASE_TOO_LONG));
});

test("최소 유지 길이와 정확히 같은 구간은 경고하지 않는다", () => {
  const input = makeInput({
    speech: [{ id: "s1", startSec: 5, endSec: 6, avgLevelDb: -12 }],
    policy: { ...DEFAULT_POLICY, attackSec: 0.2, releaseSec: 0.2, minHoldSec: 1 },
  });
  const report = validateDuckingPlan(input);
  assert.equal(report.status, STATUS.PASS);
  assert.equal(report.warnings.length, 0);
});

test("감쇠가 최대 한계를 초과하면 오류", () => {
  const input = makeInput({ policy: { ...DEFAULT_POLICY, duckingTargetDb: -14, maxDuckDb: 12 } });
  const report = validateDuckingPlan(input);
  assert.equal(report.status, STATUS.ERROR);
  assert.ok(report.errors.some((e) => e.code === CODES.DUCK_LIMIT_EXCEEDED));
});

test("감쇠가 최대 한계와 정확히 같으면 통과", () => {
  const input = makeInput({ policy: { ...DEFAULT_POLICY, duckingTargetDb: -12, maxDuckDb: 12 } });
  const report = validateDuckingPlan(input);
  assert.equal(report.status, STATUS.PASS);
  assert.ok(!report.errors.some((e) => e.code === CODES.DUCK_LIMIT_EXCEEDED));
});

test("최대 감쇠 한계는 부호와 무관하게 크기로 비교한다", () => {
  const input = makeInput({ policy: { ...DEFAULT_POLICY, duckingTargetDb: 8, maxDuckDb: -12 } });
  const report = validateDuckingPlan(input);
  assert.equal(report.status, STATUS.PASS);
  assert.equal(report.keyframes[1].gainDb, -8);
});

test("덕킹 후 대사 대비 음악 레벨 차가 부족하면 경고", () => {
  const input = makeInput({
    speech: [{ id: "s1", startSec: 5, endSec: 10, avgLevelDb: -18 }],
    music: [{ id: "m1", startSec: 0, endSec: 30, baseLevelDb: -14 }],
  });
  const report = validateDuckingPlan(input);
  assert.equal(report.status, STATUS.WARNING);
  const warning = report.warnings.find((w) => w.code === CODES.MUSIC_MARGIN_INSUFFICIENT);
  assert.ok(warning);
  assert.equal(warning.ref.marginDb, 4);
  assert.equal(report.regions[0].marginDb, 4);
});

test("레벨 차가 최소 기준과 정확히 같으면 경고하지 않는다", () => {
  const input = makeInput({
    speech: [{ id: "s1", startSec: 5, endSec: 10, avgLevelDb: -16 }],
    music: [{ id: "m1", startSec: 0, endSec: 30, baseLevelDb: -14 }],
  });
  const report = validateDuckingPlan(input);
  assert.equal(report.status, STATUS.PASS);
  assert.equal(report.regions[0].marginDb, 6);
});

test("대사 구간과 겹치는 음악이 없으면 경고한다", () => {
  const input = makeInput({ music: [{ id: "m1", startSec: 20, endSec: 30, baseLevelDb: -18 }] });
  const report = validateDuckingPlan(input);
  assert.ok(report.warnings.some((w) => w.code === CODES.NO_MUSIC_UNDER_SPEECH));
  assert.equal(report.regions[0].marginDb, null);
});

test("어택·릴리스가 0초이면 즉시 스텝 키프레임을 만든다", () => {
  const input = makeInput({
    policy: { ...DEFAULT_POLICY, attackSec: 0, releaseSec: 0 },
  });
  const report = validateDuckingPlan(input);
  assert.equal(report.status, STATUS.PASS);
  assert.deepEqual(
    report.keyframes.map((k) => [k.timeSec, k.gainDb]),
    [
      [5, -8],
      [5, 0],
      [10, -8],
      [10, 0],
    ],
  );
});

test("빈 대사 입력은 빈 입력 경고와 빈 키프레임을 낸다", () => {
  const input = makeInput({ speech: [] });
  const report = validateDuckingPlan(input);
  assert.equal(report.status, STATUS.WARNING);
  assert.ok(report.warnings.some((w) => w.code === CODES.EMPTY_INPUT));
  assert.equal(report.keyframes.length, 0);
  assert.equal(report.summary.mergedRegionCount, 0);
});

test("빈 입력에서도 오류가 있으면 오류 상태가 우선한다", () => {
  const input = makeInput({
    timeline: { durationSec: 30 },
    speech: [],
    policy: { ...DEFAULT_POLICY, duckingTargetDb: -20, maxDuckDb: 12 },
  });
  const report = validateDuckingPlan(input);
  assert.equal(report.status, STATUS.ERROR);
  assert.ok(report.errors.some((e) => e.code === CODES.DUCK_LIMIT_EXCEEDED));
  assert.ok(report.warnings.some((w) => w.code === CODES.EMPTY_INPUT));
});

test("역전 구간은 오류 상태로 분류된다", () => {
  const input = makeInput({ speech: [{ id: "s1", startSec: 8, endSec: 4, avgLevelDb: -12 }] });
  const report = validateDuckingPlan(input);
  assert.equal(report.status, STATUS.ERROR);
  assert.ok(report.errors.some((e) => e.code === CODES.REVERSED_RANGE));
  assert.equal(report.keyframes.length, 0);
});

test("병합된 대사 구간은 하나의 키프레임 묶음을 만든다", () => {
  const input = makeInput({
    speech: [
      { id: "a", startSec: 5, endSec: 7, avgLevelDb: -12 },
      { id: "b", startSec: 6.8, endSec: 10, avgLevelDb: -12 },
    ],
  });
  const report = validateDuckingPlan(input);
  assert.equal(report.regions.length, 1);
  assert.equal(report.keyframes.length, 4);
  assert.ok(report.keyframes.every((k) => k.regionId === "region-1"));
  assert.equal(report.keyframes[0].timeSec, 5);
  assert.equal(report.keyframes[3].timeSec, 10);
});

test("키프레임은 시간순으로 정렬되고 타임라인 범위를 벗어나지 않는다", () => {
  const input = makeInput({
    timeline: { durationSec: 12 },
    speech: [
      { id: "s1", startSec: 0, endSec: 2, avgLevelDb: -12 },
      { id: "s2", startSec: 8, endSec: 12, avgLevelDb: -12 },
    ],
    music: [{ id: "m1", startSec: 0, endSec: 12, baseLevelDb: -18 }],
  });
  const report = validateDuckingPlan(input);
  const times = report.keyframes.map((k) => k.timeSec);
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
  assert.ok(times.every((t) => t >= 0 && t <= 12));
  assert.equal(report.keyframes.at(-1).timeSec, 12);
});

test("여러 대사 구간의 키프레임을 모두 생성한다", () => {
  const input = makeInput({
    speech: [
      { id: "s1", startSec: 2, endSec: 4, avgLevelDb: -12 },
      { id: "s2", startSec: 10, endSec: 13, avgLevelDb: -12 },
    ],
  });
  const report = validateDuckingPlan(input);
  assert.equal(report.regions.length, 2);
  assert.equal(report.keyframes.length, 8);
});

test("입력 오류와 경고가 함께 있으면 상태는 오류", () => {
  const input = makeInput({
    speech: [{ id: "s1", startSec: 5, endSec: 5.6, avgLevelDb: -12 }],
    music: [{ id: "m1", startSec: 0, endSec: 40, baseLevelDb: -18 }],
    policy: { ...DEFAULT_POLICY, attackSec: 0.1, releaseSec: 0.1 },
  });
  const report = validateDuckingPlan(input);
  assert.equal(report.status, STATUS.ERROR);
  assert.ok(report.errors.length > 0);
  assert.ok(report.warnings.length > 0);
});

// ===========================================================================
// 원본 report.test.js (6건)
// ===========================================================================

function normalInput() {
  return {
    timeline: { durationSec: 30 },
    speech: [{ id: "s1", startSec: 5, endSec: 10, avgLevelDb: -12 }],
    music: [{ id: "m1", startSec: 0, endSec: 30, baseLevelDb: -18 }],
    policy: { ...DEFAULT_POLICY },
  };
}

test("리포트 JSON은 요약 집계와 항목 목록을 포함한다", () => {
  const report = validateDuckingPlan(normalInput());
  assert.equal(report.summary.errorCount, 0);
  assert.equal(report.summary.warningCount, 0);
  assert.equal(report.summary.passCount, 1);
  assert.equal(report.summary.mergedRegionCount, 1);
  assert.equal(report.summary.keyframeCount, 4);
  assert.equal(report.items.length, 1);
  assert.equal(report.items[0].code, CODES.PASS);
  assert.equal(report.statusKo, "통과");
});

test("리포트는 JSON 직렬화 가능한 순수 객체다", () => {
  const report = validateDuckingPlan(normalInput());
  const clone = JSON.parse(JSON.stringify(report));
  assert.deepEqual(clone, report);
});

test("오류·경고별 목록과 코드 집계가 맞는다", () => {
  const input = normalInput();
  input.policy.duckingTargetDb = -14;
  input.speech[0].startSec = 8;
  input.speech[0].endSec = 4;
  const report = validateDuckingPlan(input);
  assert.equal(report.summary.errorCount, 2);
  assert.equal(report.errors.length, 2);
  assert.equal(report.summary.codeCounts[CODES.DUCK_LIMIT_EXCEEDED], 1);
  assert.equal(report.summary.codeCounts[CODES.REVERSED_RANGE], 1);
  assert.equal(report.passed.length, 0);
});

test("마크다운 요약에 상태·집계·구간·키프레임 표가 들어간다", () => {
  const report = validateDuckingPlan(normalInput());
  const md = reportToMarkdown(report);
  assert.ok(md.includes("# 몬타컷 오디오 덕킹 계획 검사 결과"));
  assert.ok(md.includes("통과"));
  assert.ok(md.includes("## 판정 항목"));
  assert.ok(md.includes("## 병합된 대사 구간"));
  assert.ok(md.includes("## 덕킹 키프레임"));
  assert.ok(md.includes("attack_end"));
  assert.ok(md.includes(CODES.PASS));
});

test("빈 입력 마크다운은 키프레임 없음으로 표시한다", () => {
  const input = normalInput();
  input.speech = [];
  const report = validateDuckingPlan(input);
  const md = reportToMarkdown(report);
  assert.ok(md.includes(CODES.EMPTY_INPUT));
  assert.ok(md.includes("- 키프레임 없음"));
});

test("리포트의 regions는 정책·램프·마진 정보를 담는다", () => {
  const report = validateDuckingPlan(normalInput());
  const r = report.regions[0];
  assert.equal(r.id, "region-1");
  assert.equal(r.durationSec, 5);
  assert.equal(r.ramp.targetDepthDb, 8);
  assert.equal(r.ramp.reachableDepthDb, 8);
  assert.equal(r.ramp.reachesTarget, true);
  assert.equal(r.marginDb, 14);
  assert.deepEqual(r.issues, []);
});

// ===========================================================================
// 원본 samples.test.js (11건)
// ===========================================================================

test("합성 샘플은 6건 이상이고 이름이 중복되지 않는다", () => {
  assert.ok(SAMPLES.length >= 6);
  const names = SAMPLES.map((s) => s.name);
  assert.equal(new Set(names).size, names.length);
});

test("정상 샘플은 통과한다", () => {
  const report = validateDuckingPlan(getSample("normal").input);
  assert.equal(report.status, STATUS.PASS);
  assert.ok(report.items.some((i) => i.code === CODES.PASS));
});

test("경계값 샘플은 통과한다", () => {
  const report = validateDuckingPlan(getSample("boundary").input);
  assert.equal(report.status, STATUS.PASS);
  assert.equal(report.regions.length, 2);
  assert.equal(report.regions[0].mergedCount, 2);
});

test("범위 벗어남 샘플은 오류를 낸다", () => {
  const report = validateDuckingPlan(getSample("out_of_range").input);
  assert.equal(report.status, STATUS.ERROR);
  assert.ok(report.errors.some((e) => e.code === CODES.OUT_OF_RANGE));
});

test("역전 샘플은 오류를 낸다", () => {
  const report = validateDuckingPlan(getSample("reversed").input);
  assert.equal(report.status, STATUS.ERROR);
  assert.ok(report.errors.some((e) => e.code === CODES.REVERSED_RANGE));
});

test("감쇠 한계 초과 샘플은 오류를 낸다", () => {
  const report = validateDuckingPlan(getSample("duck_limit").input);
  assert.equal(report.status, STATUS.ERROR);
  assert.ok(report.errors.some((e) => e.code === CODES.DUCK_LIMIT_EXCEEDED));
});

test("어택/릴리스 과다 샘플은 경고를 낸다", () => {
  const report = validateDuckingPlan(getSample("attack_release_too_long").input);
  assert.equal(report.status, STATUS.WARNING);
  assert.ok(report.warnings.some((w) => w.code === CODES.ATTACK_RELEASE_TOO_LONG));
});

test("음악 레벨차 부족 샘플은 경고를 낸다", () => {
  const report = validateDuckingPlan(getSample("music_margin").input);
  assert.equal(report.status, STATUS.WARNING);
  assert.ok(report.warnings.some((w) => w.code === CODES.MUSIC_MARGIN_INSUFFICIENT));
});

test("짧은 대사 구간 샘플은 경고를 낸다", () => {
  const report = validateDuckingPlan(getSample("short_speech").input);
  assert.equal(report.status, STATUS.WARNING);
  assert.ok(report.warnings.some((w) => w.code === CODES.SHORT_SPEECH));
});

test("빈 입력 샘플은 경고와 빈 키프레임을 낸다", () => {
  const report = validateDuckingPlan(getSample("empty").input);
  assert.equal(report.status, STATUS.WARNING);
  assert.ok(report.warnings.some((w) => w.code === CODES.EMPTY_INPUT));
  assert.equal(report.keyframes.length, 0);
});

test("모든 샘플의 키프레임은 유한하고 타임라인 범위 안에 있다", () => {
  for (const sample of SAMPLES) {
    const report = validateDuckingPlan(sample.input);
    const duration = sample.input.timeline.durationSec;
    for (const k of report.keyframes) {
      assert.ok(Number.isFinite(k.timeSec), sample.name);
      assert.ok(Number.isFinite(k.gainDb), sample.name);
      assert.ok(k.timeSec >= 0 && k.timeSec <= duration, sample.name);
    }
    assert.doesNotThrow(() => JSON.stringify(report), sample.name);
  }
});

// ===========================================================================
// 보강: 입력 경계·오류 케이스
// ===========================================================================

test("보강: null/원시값/배열 입력도 예외 없이 입력 오류를 낸다", () => {
  for (const input of [null, undefined, "text", 42, true, []]) {
    const report = validateDuckingPlan(input);
    assert.equal(report.status, STATUS.ERROR);
    assert.ok(report.errors.some((e) => e.code === CODES.INVALID_INPUT));
    assert.doesNotThrow(() => JSON.stringify(report));
  }
});

test("보강: 정책이 객체가 아니면 입력 오류를 내고 기본값을 쓴다", () => {
  for (const policy of [[], "policy", 12, true]) {
    const report = validateDuckingPlan(makeInput({ policy }));
    assert.equal(report.status, STATUS.ERROR);
    assert.ok(report.errors.some((e) => e.code === CODES.INVALID_INPUT && e.ref?.field === "policy"));
    assert.equal(report.input.policy.duckingTargetDb, DEFAULT_POLICY.duckingTargetDb);
  }
});

test("보강: 정책 null/누락은 오류 없이 기본값으로 채운다", () => {
  for (const policy of [undefined, null]) {
    const { policy: p, issues } = normalizePolicy(policy);
    assert.equal(issues.length, 0);
    assert.deepEqual(p, DEFAULT_POLICY);
  }
});

test("보강: 정책 수치 필드가 비유한값이거나 문자열이면 각각 입력 오류", () => {
  const keys = [
    "duckingTargetDb",
    "attackSec",
    "releaseSec",
    "minHoldSec",
    "mergeGapSec",
    "maxDuckDb",
    "minSpeechMusicMarginDb",
  ];
  for (const key of keys) {
    for (const bad of [NaN, Infinity, -Infinity, "1", null]) {
      const { issues } = normalizePolicy({ [key]: bad });
      assert.ok(
        issues.some((i) => i.code === CODES.INVALID_INPUT && i.ref?.field === `policy.${key}`),
        `${key}=${String(bad)}`,
      );
    }
  }
});

test("보강: 정책 시간 값이 음수이거나 maxDuckDb가 0이면 입력 오류", () => {
  for (const key of ["attackSec", "releaseSec", "minHoldSec", "mergeGapSec"]) {
    const { issues } = normalizePolicy({ [key]: -0.001 });
    assert.ok(issues.some((i) => i.code === CODES.INVALID_INPUT && i.ref?.field === `policy.${key}`));
  }
  const { issues } = normalizePolicy({ maxDuckDb: 0 });
  assert.ok(issues.some((i) => i.code === CODES.INVALID_INPUT && i.ref?.field === "policy.maxDuckDb"));
});

test("보강: 잘못된 정책 수치에서도 키프레임은 유한하고 JSON 직렬화와 일치한다", () => {
  const cases = [
    { attackSec: NaN },
    { releaseSec: Infinity },
    { duckingTargetDb: "8" },
    { duckingTargetDb: NaN, maxDuckDb: 12 },
    { attackSec: NaN, releaseSec: NaN, duckingTargetDb: NaN },
  ];
  for (const patch of cases) {
    const report = validateDuckingPlan(makeInput({ policy: { ...DEFAULT_POLICY, ...patch } }));
    assert.equal(report.status, STATUS.ERROR);
    for (const k of report.keyframes) {
      assert.ok(Number.isFinite(k.timeSec), JSON.stringify(patch));
      assert.ok(Number.isFinite(k.gainDb), JSON.stringify(patch));
      assert.ok(k.timeSec >= 0 && k.timeSec <= 30, JSON.stringify(patch));
    }
    const serialized = JSON.parse(JSON.stringify(report));
    assert.deepEqual(serialized.keyframes, report.keyframes, JSON.stringify(patch));
    assert.ok(
      serialized.keyframes.every((k) => k.timeSec !== null && k.gainDb !== null),
      JSON.stringify(patch),
    );
  }
});

test("보강: 타임라인 길이가 잘못되면 입력 오류", () => {
  for (const durationSec of [0, -1, NaN, Infinity, "30", null]) {
    const { issues } = normalizeInput({ timeline: { durationSec } });
    assert.ok(
      issues.some((i) => i.code === CODES.INVALID_INPUT && i.ref?.field === "timeline.durationSec"),
      String(durationSec),
    );
  }
});

test("보강: speech/music이 배열이 아니면 입력 오류를 낸다", () => {
  const input = base();
  input.speech = "not-array";
  input.music = { id: "m1" };
  const report = validateDuckingPlan(input);
  assert.ok(report.errors.some((e) => e.code === CODES.INVALID_INPUT && e.ref?.field === "speech"));
  assert.ok(report.errors.some((e) => e.code === CODES.INVALID_INPUT && e.ref?.field === "music"));
  assert.equal(report.input.speechInputCount, 0);
});

test("보강: 배열이 아닌 speech는 빈 입력 경고를 중복으로 내지 않는다", () => {
  const report = validateDuckingPlan(makeInput({ speech: "not-array" }));
  assert.equal(report.status, STATUS.ERROR);
  assert.ok(report.errors.some((e) => e.code === CODES.INVALID_INPUT && e.ref?.field === "speech"));
  assert.ok(!report.warnings.some((w) => w.code === CODES.EMPTY_INPUT));
});

test("보강: speech가 누락되면 빈 입력 경고를 낸다", () => {
  const input = makeInput();
  delete input.speech;
  const report = validateDuckingPlan(input);
  assert.equal(report.status, STATUS.WARNING);
  assert.ok(report.warnings.some((w) => w.code === CODES.EMPTY_INPUT));
  assert.equal(report.keyframes.length, 0);
});

test("보강: 구간 항목이 객체가 아니거나 시각/레벨이 비유한값이면 입력 오류", () => {
  const cases = [
    null,
    "seg",
    { startSec: 1, endSec: 2 },
    { startSec: 1, endSec: 2, avgLevelDb: NaN },
    { startSec: "1", endSec: 2, avgLevelDb: -12 },
    { startSec: 1, endSec: Infinity, avgLevelDb: -12 },
    { startSec: 1, endSec: 2, baseLevelDb: -18 },
  ];
  for (const seg of cases) {
    const { issues } = normalizeInput({ timeline: { durationSec: 10 }, speech: [seg], music: [] });
    assert.ok(issues.some((i) => i.code === CODES.INVALID_INPUT), JSON.stringify(seg));
  }
  const music = normalizeInput({
    timeline: { durationSec: 10 },
    speech: [],
    music: [{ startSec: 0, endSec: 10, baseLevelDb: "x" }],
  });
  assert.ok(music.issues.some((i) => i.code === CODES.INVALID_INPUT && i.ref?.field === "music[0]"));
});

test("보강: 유효 구간과 무효 구간이 섞이면 유효 구간만 계산한다", () => {
  const input = makeInput({
    speech: [
      { id: "ok", startSec: 5, endSec: 10, avgLevelDb: -12 },
      { id: "bad", startSec: 20, endSec: 40, avgLevelDb: -12 },
    ],
  });
  const report = validateDuckingPlan(input);
  assert.equal(report.status, STATUS.ERROR);
  assert.equal(report.input.speechInputCount, 2);
  assert.equal(report.input.validSpeechCount, 1);
  assert.equal(report.regions.length, 1);
  assert.deepEqual(report.regions[0].sourceIds, ["ok"]);
  assert.equal(report.keyframes.length, 4);
});

test("보강: 역전과 범위 벗어남이 겹치면 역전 오류를 먼저 낸다", () => {
  const { issues } = normalizeInput({
    timeline: { durationSec: 10 },
    speech: [{ startSec: 12, endSec: 4, avgLevelDb: -12 }],
    music: [],
  });
  assert.ok(issues.some((i) => i.code === CODES.REVERSED_RANGE));
  assert.ok(!issues.some((i) => i.code === CODES.OUT_OF_RANGE));
});

test("보강: 허용 오차 경계의 시작/끝 시각은 통과하고 초과는 범위 오류", () => {
  const ok = normalizeInput({
    timeline: { durationSec: 30 },
    speech: [{ startSec: -5e-10, endSec: 30 + 5e-10, avgLevelDb: -12 }],
    music: [{ startSec: 0, endSec: 30, baseLevelDb: -18 }],
  });
  assert.equal(ok.issues.length, 0);
  assert.equal(ok.speech.length, 1);

  const bad = normalizeInput({
    timeline: { durationSec: 30 },
    speech: [{ startSec: -1e-8, endSec: 30, avgLevelDb: -12 }],
    music: [],
  });
  assert.ok(bad.issues.some((i) => i.code === CODES.OUT_OF_RANGE));
});

test("보강: 타임라인 시작 0/끝 정확히 일치 구간은 통과한다", () => {
  const report = validateDuckingPlan(
    makeInput({
      timeline: { durationSec: 10 },
      speech: [{ id: "s1", startSec: 0, endSec: 10, avgLevelDb: -12 }],
      music: [{ id: "m1", startSec: 0, endSec: 10, baseLevelDb: -18 }],
    }),
  );
  assert.equal(report.status, STATUS.PASS);
  assert.equal(report.keyframes[0].timeSec, 0);
  assert.equal(report.keyframes.at(-1).timeSec, 10);
});

test("보강: 기본값 누락 시 무음 구간 없이 정책 기본값으로 판정한다", () => {
  const report = validateDuckingPlan({
    timeline: { durationSec: 20 },
    speech: [{ startSec: 5, endSec: 10, avgLevelDb: -12 }],
    music: [{ startSec: 0, endSec: 20, baseLevelDb: -18 }],
  });
  assert.equal(report.status, STATUS.PASS);
  assert.deepEqual(report.input.policy, DEFAULT_POLICY);
  assert.equal(report.regions[0].id, "region-1");
  assert.deepEqual(report.regions[0].sourceIds, ["speech-1"]);
});

// ===========================================================================
// 보강: 병합·겹침·램프·마진 경계
// ===========================================================================

test("보강: 병합 간격 0에서 맞닿은 구간은 병합되고 gap 병합으로 표시된다", () => {
  const regions = mergeSpeechRegions(
    [
      { id: "a", startSec: 0, endSec: 2, avgLevelDb: -12 },
      { id: "b", startSec: 2, endSec: 4, avgLevelDb: -12 },
    ],
    0,
  );
  assert.equal(regions.length, 1);
  assert.equal(regions[0].startSec, 0);
  assert.equal(regions[0].endSec, 4);
  assert.equal(regions[0].mergedByGap, true);
  assert.equal(regions[0].mergedByOverlap, false);
});

test("보강: 겹침 병합은 mergedByGap을 세우지 않는다", () => {
  const regions = mergeSpeechRegions(
    [
      { id: "a", startSec: 0, endSec: 3, avgLevelDb: -12 },
      { id: "b", startSec: 2, endSec: 5, avgLevelDb: -12 },
    ],
    0.5,
  );
  assert.equal(regions.length, 1);
  assert.equal(regions[0].mergedByOverlap, true);
  assert.equal(regions[0].mergedByGap, false);
});

test("보강: 3개 구간 체인 병합은 순서와 원본 ID를 보존한다", () => {
  const regions = mergeSpeechRegions(
    [
      { id: "c", startSec: 4.5, endSec: 6.5, avgLevelDb: -12 },
      { id: "a", startSec: 1, endSec: 3, avgLevelDb: -12 },
      { id: "b", startSec: 2.5, endSec: 4, avgLevelDb: -12 },
    ],
    0.5,
  );
  assert.equal(regions.length, 1);
  assert.deepEqual(regions[0].sourceIds, ["a", "b", "c"]);
  assert.equal(regions[0].mergedCount, 3);
  assert.equal(regions[0].mergedByOverlap, true);
  assert.equal(regions[0].mergedByGap, true);
});

test("보강: 음악 구간 부분 겹침은 겹침 길이 가중 평균 레벨을 쓴다", () => {
  const report = validateDuckingPlan(
    makeInput({
      speech: [{ id: "s1", startSec: 5, endSec: 10, avgLevelDb: -12 }],
      music: [
        { id: "m1", startSec: 0, endSec: 7, baseLevelDb: -20 },
        { id: "m2", startSec: 7, endSec: 30, baseLevelDb: -10 },
      ],
    }),
  );
  // 겹침 2초 * -20 + 3초 * -10 = -70 / 5 = -14dB
  const stats = musicOverlapStats(report.regions[0], [
    { startSec: 0, endSec: 7, baseLevelDb: -20 },
    { startSec: 7, endSec: 30, baseLevelDb: -10 },
  ]);
  assert.equal(stats.avgBaseLevelDb, -14);
  assert.equal(stats.overlapSec, 5);
  assert.equal(report.regions[0].marginDb, 10);
  assert.equal(report.status, STATUS.PASS);
});

test("보강: 음악이 대사 구간 경계에 맞닿기만 하면 겹침 없음으로 본다", () => {
  const report = validateDuckingPlan(
    makeInput({
      speech: [{ id: "s1", startSec: 5, endSec: 10, avgLevelDb: -12 }],
      music: [{ id: "m1", startSec: 0, endSec: 5, baseLevelDb: -18 }],
    }),
  );
  assert.ok(report.warnings.some((w) => w.code === CODES.NO_MUSIC_UNDER_SPEECH));
  assert.equal(report.regions[0].marginDb, null);
  assert.equal(overlaps(0, 5, 5, 10), false);
});

test("보강: 어택+릴리스가 구간 길이와 정확히 같으면 경고 없이 목표에 도달한다", () => {
  const report = validateDuckingPlan(
    makeInput({
      speech: [{ id: "s1", startSec: 5, endSec: 6.2, avgLevelDb: -12 }],
      policy: { ...DEFAULT_POLICY, attackSec: 0.4, releaseSec: 0.8, minHoldSec: 1 },
    }),
  );
  assert.equal(report.status, STATUS.PASS);
  assert.ok(!report.warnings.some((w) => w.code === CODES.ATTACK_RELEASE_TOO_LONG));
  assert.equal(report.regions[0].ramp.reachableDepthDb, 8);
  assert.equal(report.regions[0].ramp.reachesTarget, true);
  assert.equal(report.regions[0].ramp.attackEffSec, 0.4);
  assert.equal(report.regions[0].ramp.releaseEffSec, 0.8);
});

test("보강: 어택 0초 또는 릴리스 0초 램프도 유효한 키프레임을 만든다", () => {
  for (const policyPatch of [
    { attackSec: 0, releaseSec: 0.8 },
    { attackSec: 0.4, releaseSec: 0 },
  ]) {
    const report = validateDuckingPlan(makeInput({ policy: { ...DEFAULT_POLICY, ...policyPatch } }));
    assert.equal(report.status, STATUS.PASS);
    assert.equal(report.keyframes.length, 4);
    assert.ok(report.keyframes.every((k) => Number.isFinite(k.timeSec) && Number.isFinite(k.gainDb)));
    const kinds = report.keyframes.map((k) => k.kind).sort();
    assert.deepEqual(kinds, ["attack_end", "hold_end", "release_end", "start"]);
  }
});

test("보강: 최소 유지보다 살짝 짧은 구간(0.999초)은 경고한다", () => {
  const report = validateDuckingPlan(
    makeInput({
      speech: [{ id: "s1", startSec: 5, endSec: 5.999, avgLevelDb: -12 }],
      policy: { ...DEFAULT_POLICY, attackSec: 0.1, releaseSec: 0.1, minHoldSec: 1 },
    }),
  );
  assert.ok(report.warnings.some((w) => w.code === CODES.SHORT_SPEECH));
});

test("보강: 0.0004초 초소 구간도 예외 없이 유한한 키프레임과 JSON 일치를 유지한다", () => {
  const report = validateDuckingPlan(
    makeInput({
      speech: [{ id: "s1", startSec: 5, endSec: 5.0004, avgLevelDb: -12 }],
    }),
  );
  assert.equal(report.status, STATUS.WARNING);
  assert.ok(report.keyframes.every((k) => Number.isFinite(k.timeSec) && Number.isFinite(k.gainDb)));
  assert.deepEqual(JSON.parse(JSON.stringify(report)), report);
});

test("보강: round3는 -0을 0으로 정규화한다", () => {
  assert.equal(Object.is(round3(-0), 0), true);
  assert.equal(Object.is(round3(-0.0001), 0), true);
  assert.equal(round3(-16.6667), -16.667);
});

// ===========================================================================
// 보강: 공개 API·CLI
// ===========================================================================

test("보강: reportToMarkdown은 toMarkdown 별칭이다", () => {
  assert.equal(reportToMarkdown, toMarkdown);
});

test("보강: runSamples는 9개 샘플 결과를 반환한다", () => {
  const results = runSamples();
  assert.equal(results.length, SAMPLES.length);
  assert.equal(results.length, 9);
  assert.deepEqual(
    results.map((r) => r.name),
    SAMPLES.map((s) => s.name),
  );
  assert.ok(results.every((r) => typeof r.report.status === "string"));
});

test("보강: 보조 함수 export가 동작한다", () => {
  assert.equal(evaluatePolicy({ ...DEFAULT_POLICY, duckingTargetDb: -14, maxDuckDb: 12 }).length, 1);
  const regions = mergeSpeechRegions(
    [{ id: "a", startSec: 1, endSec: 5, avgLevelDb: -12 }],
    0.5,
  );
  const ramp = computeRegionRamps(regions[0], DEFAULT_POLICY);
  assert.equal(ramp.reachableDepth, 8);
  const kfs = buildKeyframes(regions, DEFAULT_POLICY, 10);
  assert.equal(kfs.length, 4);
  const evaluated = evaluateRegions(regions, [], DEFAULT_POLICY);
  assert.equal(evaluated.regionReports[0].marginDb, null);
  const report = buildReport({
    policy: DEFAULT_POLICY,
    regions: evaluated.regionReports,
    keyframes: kfs,
    items: evaluated.items,
    durationSec: 10,
    speechInputCount: 1,
    validSpeechCount: 1,
    musicCount: 0,
  });
  assert.equal(report.status, STATUS.WARNING);
});

test("보강: 마크다운 표에서 메시지의 파이프 문자를 이스케이프한다", () => {
  const report = validateDuckingPlan(normalInput());
  report.items = [{ severity: "warning", code: "테스트", message: "a|b" }];
  const md = reportToMarkdown(report);
  assert.ok(md.includes("a\\|b"));
});

test("보강: CLI 샘플 JSON 출력은 종료 코드 0과 파싱 가능한 JSON을 낸다", () => {
  const res = spawnSync(process.execPath, [CLI_PATH, "normal", "--json"], { encoding: "utf8" });
  assert.equal(res.status, 0);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.name, "normal");
  assert.equal(parsed.report.status, STATUS.PASS);
});

test("보강: CLI all --json은 9개 샘플을 출력한다", () => {
  const res = spawnSync(process.execPath, [CLI_PATH, "all", "--json"], { encoding: "utf8" });
  assert.equal(res.status, 0);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.length, 9);
});

test("보강: CLI 마크다운 출력은 종료 코드 0과 제목을 낸다", () => {
  const single = spawnSync(process.execPath, [CLI_PATH, "normal"], { encoding: "utf8" });
  assert.equal(single.status, 0);
  assert.ok(single.stdout.includes("# 몬타컷 오디오 덕킹 계획 검사 결과"));
  const all = spawnSync(process.execPath, [CLI_PATH, "all"], { encoding: "utf8" });
  assert.equal(all.status, 0);
  assert.ok(all.stdout.includes("===== 샘플: normal"));
  assert.ok(all.stdout.includes("===== 샘플: empty"));
});

test("보강: CLI 알 수 없는 샘플은 종료 코드 1과 안내를 낸다", () => {
  const res = spawnSync(process.execPath, [CLI_PATH, "nope"], { encoding: "utf8" });
  assert.equal(res.status, 1);
  assert.ok(res.stderr.includes("알 수 없는 샘플"));
});

test("보강: CLI 인자 없음은 사용법을 출력하고 종료 코드 0", () => {
  const res = spawnSync(process.execPath, [CLI_PATH], { encoding: "utf8" });
  assert.equal(res.status, 0);
  assert.ok(res.stdout.includes("사용법"));
});
