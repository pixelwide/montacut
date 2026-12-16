import { pathToFileURL } from 'node:url';

export const REASON = {
  EMPTY: '빈 입력',
  INVALID: '잘못된 입력',
  INSUFFICIENT: '해상도 부족',
  WASTE: '과도한 해상도 낭비',
  MEMORY: '메모리 예산 초과',
  MONOTONIC: '단조성 위반',
  PASS: '통과',
};

const EPS = 1e-9;
const DEFAULT_WASTE_FACTOR = 4;

const isPos = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
const isNonNeg = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const round = (v) => Math.round(v * 1e6) / 1e6;

export function validateInput(input = {}) {
  const { clip, zooms, levels, policy } = input;
  const errors = [];
  if (!clip || !isPos(clip.durationSec) || !isPos(clip.sampleRate) ||
      !Number.isInteger(clip.channels) || clip.channels < 1) {
    errors.push({ code: REASON.INVALID, message: '클립 정보가 올바르지 않습니다(길이·샘플레이트·채널).' });
  }
  if (!Array.isArray(levels) || levels.length === 0) {
    errors.push({ code: REASON.INVALID, message: '피크 피라미드 단계가 없습니다.' });
  } else {
    levels.forEach((lv, i) => {
      if (!lv || !isPos(lv.peaksPerSample) || !isNonNeg(lv.memoryBytes)) {
        errors.push({
          code: REASON.INVALID,
          message: `피라미드 단계 ${lv?.id ?? i} 값이 올바르지 않습니다.`,
          level: lv?.id ?? i,
        });
      }
    });
  }
  if (!policy || !isNonNeg(policy.maxMemoryBytes) || !isPos(policy.minPeaksPerPixel)) {
    errors.push({ code: REASON.INVALID, message: '정책 값이 올바르지 않습니다(최대 메모리·최소 밀도).' });
  }
  if (!Array.isArray(zooms)) {
    errors.push({ code: REASON.INVALID, message: '줌 목록이 배열이 아닙니다.' });
  }
  return errors;
}

export function selectLevel({ samplesPerPixel, levels, minPeaksPerPixel }) {
  const candidates = levels
    .map((lv, index) => ({
      id: lv.id ?? `L${index}`,
      index,
      peaksPerSample: lv.peaksPerSample,
      memoryBytes: lv.memoryBytes,
      peaksPerPixel: lv.peaksPerSample * samplesPerPixel,
    }))
    .filter((c) => c.peaksPerPixel + EPS >= minPeaksPerPixel);
  if (candidates.length === 0) return null;
  candidates.sort((a, b) =>
    a.peaksPerPixel - b.peaksPerPixel ||
    a.memoryBytes - b.memoryBytes ||
    a.peaksPerSample - b.peaksPerSample ||
    a.index - b.index);
  return candidates[0];
}

// 줌인(픽셀당 초 감소) 방향으로 선택 단계 해상도(peaksPerSample)가 비감소인지 검사.
export function checkMonotonicity(selections = []) {
  const valid = selections.filter((s) =>
    typeof s?.peaksPerSample === 'number' && Number.isFinite(s.peaksPerSample) && isPos(s.secPerPixel));
  const ordered = [...valid].sort((a, b) => b.secPerPixel - a.secPerPixel || (a.zoomIndex ?? 0) - (b.zoomIndex ?? 0));
  const violations = [];
  for (let i = 1; i < ordered.length; i++) {
    if (ordered[i].peaksPerSample + EPS < ordered[i - 1].peaksPerSample) {
      violations.push({ from: ordered[i - 1], to: ordered[i] });
    }
  }
  return violations;
}

export function analyze(input = {}) {
  const { clip, zooms, levels, policy } = input;
  const errors = [];
  const warnings = [];
  const passes = [];
  const selections = [];
  const inputErrors = validateInput(input);
  if (inputErrors.length > 0) {
    return { ok: false, errors: inputErrors, warnings, passes, selections, summary: null };
  }
  const wasteFactor = isPos(policy.wasteFactor) ? policy.wasteFactor : DEFAULT_WASTE_FACTOR;
  const totalSamples = round(clip.durationSec * clip.sampleRate);
  if (zooms.length === 0) {
    warnings.push({ code: REASON.EMPTY, message: '줌 목록이 비어 있습니다.' });
    return {
      ok: true, errors, warnings, passes, selections,
      summary: { zoomCount: 0, passCount: 0, warningCount: 1, errorCount: 0, totalSamples },
    };
  }
  zooms.forEach((z, i) => {
    const secPerPixel = z?.secPerPixel;
    if (!isPos(secPerPixel)) {
      errors.push({ code: REASON.INVALID, message: `줌 ${i}의 픽셀당 초 값이 올바르지 않습니다.`, zoomIndex: i });
      selections.push({
        zoomIndex: i, secPerPixel: secPerPixel ?? null, levelId: null,
        peaksPerSample: null, peaksPerPixel: null, memoryBytes: null, status: REASON.INVALID,
      });
      return;
    }
    const samplesPerPixel = clip.sampleRate * secPerPixel;
    const chosen = selectLevel({ samplesPerPixel, levels, minPeaksPerPixel: policy.minPeaksPerPixel });
    if (!chosen) {
      const maxDensity = Math.max(...levels.map((l) => l.peaksPerSample * samplesPerPixel));
      warnings.push({
        code: REASON.INSUFFICIENT,
        message: `줌 ${i}(픽셀당 ${secPerPixel}초)에서 최소 밀도 ${policy.minPeaksPerPixel}을 만족하는 단계가 없습니다(최대 ${round(maxDensity)}).`,
        zoomIndex: i,
      });
      selections.push({
        zoomIndex: i, secPerPixel, levelId: null,
        peaksPerSample: null, peaksPerPixel: null, memoryBytes: null, status: REASON.INSUFFICIENT,
      });
      return;
    }
    const sel = {
      zoomIndex: i, secPerPixel, levelId: chosen.id,
      peaksPerSample: chosen.peaksPerSample, peaksPerPixel: round(chosen.peaksPerPixel),
      memoryBytes: chosen.memoryBytes, status: REASON.PASS,
    };
    if (chosen.memoryBytes > policy.maxMemoryBytes) {
      errors.push({
        code: REASON.MEMORY,
        message: `줌 ${i} 선택 단계 ${chosen.id} 메모리 ${chosen.memoryBytes}B가 예산 ${policy.maxMemoryBytes}B를 초과합니다.`,
        zoomIndex: i, level: chosen.id,
      });
      sel.status = REASON.MEMORY;
    }
    if (chosen.peaksPerPixel > policy.minPeaksPerPixel * wasteFactor + EPS) {
      warnings.push({
        code: REASON.WASTE,
        message: `줌 ${i} 선택 단계 ${chosen.id} 밀도 ${round(chosen.peaksPerPixel)}이 최소 ${policy.minPeaksPerPixel} 대비 ${round(chosen.peaksPerPixel / policy.minPeaksPerPixel)}배로 과합니다.`,
        zoomIndex: i, level: chosen.id,
      });
      if (sel.status === REASON.PASS) sel.status = REASON.WASTE;
    }
    if (sel.status === REASON.PASS) {
      passes.push({
        code: REASON.PASS,
        message: `줌 ${i} 단계 ${chosen.id} 선택(밀도 ${round(chosen.peaksPerPixel)}, 메모리 ${chosen.memoryBytes}B).`,
        zoomIndex: i, level: chosen.id,
      });
    }
    selections.push(sel);
  });
  for (const v of checkMonotonicity(selections)) {
    errors.push({
      code: REASON.MONOTONIC,
      message: `줌 ${v.to.zoomIndex}에서 줌인 시 해상도가 ${v.from.peaksPerSample}→${v.to.peaksPerSample}로 감소했습니다.`,
      zoomIndex: v.to.zoomIndex, level: v.to.levelId,
    });
  }
  return {
    ok: errors.length === 0,
    errors, warnings, passes, selections,
    summary: {
      zoomCount: zooms.length,
      passCount: passes.length,
      warningCount: warnings.length,
      errorCount: errors.length,
      totalSamples,
    },
  };
}

const NORMAL_LEVELS = [
  { id: 'L0', peaksPerSample: 0.001, memoryBytes: 1000 },
  { id: 'L1', peaksPerSample: 0.004, memoryBytes: 4000 },
  { id: 'L2', peaksPerSample: 0.016, memoryBytes: 16000 },
  { id: 'L3', peaksPerSample: 0.064, memoryBytes: 64000 },
];

export const SAMPLES = [
  {
    name: '정상',
    clip: { durationSec: 60, sampleRate: 1000, channels: 2 },
    zooms: [{ secPerPixel: 1 }, { secPerPixel: 0.25 }, { secPerPixel: 0.0625 }],
    levels: NORMAL_LEVELS,
    policy: { maxMemoryBytes: 100000, minPeaksPerPixel: 2 },
  },
  {
    name: '경계값',
    clip: { durationSec: 10, sampleRate: 1000, channels: 1 },
    zooms: [{ secPerPixel: 2 }, { secPerPixel: 1 }, { secPerPixel: 0.25 }],
    levels: [
      { id: 'B0', peaksPerSample: 0.002, memoryBytes: 5000 },
      { id: 'B1', peaksPerSample: 0.008, memoryBytes: 20000 },
    ],
    policy: { maxMemoryBytes: 20000, minPeaksPerPixel: 1 },
  },
  {
    name: '낭비',
    clip: { durationSec: 10, sampleRate: 1000, channels: 1 },
    zooms: [{ secPerPixel: 1 }],
    levels: [{ id: 'W0', peaksPerSample: 0.01, memoryBytes: 1000 }],
    policy: { maxMemoryBytes: 100000, minPeaksPerPixel: 1 },
  },
  {
    name: '부족',
    clip: { durationSec: 10, sampleRate: 1000, channels: 1 },
    zooms: [{ secPerPixel: 1 }],
    levels: [{ id: 'S0', peaksPerSample: 0.05, memoryBytes: 1000 }],
    policy: { maxMemoryBytes: 100000, minPeaksPerPixel: 100 },
  },
  {
    name: '메모리 초과',
    clip: { durationSec: 10, sampleRate: 1000, channels: 2 },
    zooms: [{ secPerPixel: 1 }],
    levels: NORMAL_LEVELS,
    policy: { maxMemoryBytes: 3000, minPeaksPerPixel: 2 },
  },
  {
    name: '빈 입력',
    clip: { durationSec: 10, sampleRate: 1000, channels: 1 },
    zooms: [],
    levels: NORMAL_LEVELS,
    policy: { maxMemoryBytes: 100000, minPeaksPerPixel: 2 },
  },
];

export function runSamples() {
  return SAMPLES.map((s) => ({ name: s.name, ...analyze(s) }));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  console.log(JSON.stringify(runSamples(), null, 2));
}
