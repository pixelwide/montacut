// 몬타컷 오디오 덕킹·사이드체인 게인 자동화 계획 검사기 (의존성 없는 Node ESM)
// 원본: ~/cb-work/cb-montaducking/src/*.js + scripts/run-sample.js
// 판정 로직과 임계값은 원본과 동일하게 유지하고, 버그 수정 내역은 INTEGRATION.md 참고.

// ---------------------------------------------------------------------------
// constants
// ---------------------------------------------------------------------------

// 판정 사유 코드(한국어)와 기본 정책값
export const CODES = Object.freeze({
  PASS: "정상",
  EMPTY_INPUT: "빈_입력",
  INVALID_INPUT: "입력_오류",
  OUT_OF_RANGE: "구간_범위_벗어남",
  REVERSED_RANGE: "구간_역전",
  DUCK_LIMIT_EXCEEDED: "감쇠_한계_초과",
  ATTACK_RELEASE_TOO_LONG: "어택_릴리스_과다",
  MUSIC_MARGIN_INSUFFICIENT: "음악_대사_레벨차_부족",
  SHORT_SPEECH: "짧은_대사_구간",
  NO_MUSIC_UNDER_SPEECH: "대사_구간_음악_없음",
});

export const SEVERITY = Object.freeze({
  ERROR: "error",
  WARNING: "warning",
  PASS: "pass",
});

export const STATUS = Object.freeze({
  ERROR: "error",
  WARNING: "warning",
  PASS: "pass",
});

export const DEFAULT_POLICY = Object.freeze({
  duckingTargetDb: -8,
  attackSec: 0.4,
  releaseSec: 0.8,
  minHoldSec: 1.0,
  mergeGapSec: 0.5,
  maxDuckDb: 12,
  minSpeechMusicMarginDb: 6,
});

export const DEFAULT_TOLERANCE = 1e-9;

// ---------------------------------------------------------------------------
// input
// ---------------------------------------------------------------------------

const isFiniteNumber = (v) => typeof v === "number" && Number.isFinite(v);

export function isFiniteNum(v) {
  return isFiniteNumber(v);
}

function issue(severity, code, message, ref) {
  const item = { severity, code, message };
  if (ref !== undefined) item.ref = ref;
  return item;
}

export function normalizePolicy(raw) {
  const issues = [];
  let source = {};
  if (raw === undefined || raw === null) {
    source = {};
  } else if (typeof raw === "object" && !Array.isArray(raw)) {
    source = raw;
  } else {
    issues.push(issue(SEVERITY.ERROR, CODES.INVALID_INPUT, "policy는 객체여야 합니다.", { field: "policy" }));
  }
  const policy = { ...DEFAULT_POLICY, ...source };
  const numericKeys = [
    "duckingTargetDb",
    "attackSec",
    "releaseSec",
    "minHoldSec",
    "mergeGapSec",
    "maxDuckDb",
    "minSpeechMusicMarginDb",
  ];
  for (const key of numericKeys) {
    if (!isFiniteNumber(policy[key])) {
      issues.push(
        issue(SEVERITY.ERROR, CODES.INVALID_INPUT, `정책 값 ${key}가 유한한 숫자가 아닙니다.`, {
          field: `policy.${key}`,
          value: policy[key],
        }),
      );
    }
  }
  for (const key of ["attackSec", "releaseSec", "minHoldSec", "mergeGapSec"]) {
    if (isFiniteNumber(policy[key]) && policy[key] < 0) {
      issues.push(
        issue(SEVERITY.ERROR, CODES.INVALID_INPUT, `정책 값 ${key}는 0 이상이어야 합니다.`, {
          field: `policy.${key}`,
          value: policy[key],
        }),
      );
    }
  }
  if (isFiniteNumber(policy.maxDuckDb) && Math.abs(policy.maxDuckDb) <= 0) {
    issues.push(
      issue(SEVERITY.ERROR, CODES.INVALID_INPUT, "정책 값 maxDuckDb는 0보다 커야 합니다.", {
        field: "policy.maxDuckDb",
        value: policy.maxDuckDb,
      }),
    );
  }
  return { policy, issues };
}

function checkSegment(seg, index, kind, durationSec) {
  const issues = [];
  const field = `${kind}[${index}]`;
  if (!seg || typeof seg !== "object") {
    issues.push(issue(SEVERITY.ERROR, CODES.INVALID_INPUT, `${field} 항목이 객체가 아닙니다.`, { field }));
    return { valid: false, issues };
  }
  const start = seg.startSec;
  const end = seg.endSec;
  const levelKey = kind === "speech" ? "avgLevelDb" : "baseLevelDb";
  const level = seg[levelKey];

  if (!isFiniteNumber(start) || !isFiniteNumber(end)) {
    issues.push(
      issue(SEVERITY.ERROR, CODES.INVALID_INPUT, `${field}의 시작/끝 시각이 유한한 숫자가 아닙니다.`, { field }),
    );
    return { valid: false, issues };
  }
  if (!isFiniteNumber(level)) {
    issues.push(
      issue(SEVERITY.ERROR, CODES.INVALID_INPUT, `${field}의 레벨(${levelKey})이 유한한 숫자가 아닙니다.`, {
        field,
        value: level,
      }),
    );
    return { valid: false, issues };
  }
  if (end <= start + DEFAULT_TOLERANCE) {
    issues.push(
      issue(SEVERITY.ERROR, CODES.REVERSED_RANGE, `${field} 구간이 역전되었거나 길이가 0 이하입니다. (${start} → ${end})`, {
        field,
        startSec: start,
        endSec: end,
      }),
    );
    return { valid: false, issues };
  }
  if (start < -DEFAULT_TOLERANCE || end > durationSec + DEFAULT_TOLERANCE) {
    issues.push(
      issue(SEVERITY.ERROR, CODES.OUT_OF_RANGE, `${field} 구간이 타임라인(0~${durationSec}초) 범위를 벗어났습니다. (${start} → ${end})`, {
        field,
        startSec: start,
        endSec: end,
        durationSec,
      }),
    );
    return { valid: false, issues };
  }
  return { valid: true, issues };
}

export function normalizeInput(input) {
  const raw = input && typeof input === "object" ? input : {};
  const issues = [];
  const timeline = raw.timeline && typeof raw.timeline === "object" ? raw.timeline : {};
  const durationSec = timeline.durationSec;

  if (!isFiniteNumber(durationSec) || durationSec <= 0) {
    issues.push(
      issue(SEVERITY.ERROR, CODES.INVALID_INPUT, "timeline.durationSec는 0보다 큰 유한한 숫자여야 합니다.", {
        field: "timeline.durationSec",
        value: durationSec,
      }),
    );
  }

  const { policy, issues: policyIssues } = normalizePolicy(raw.policy);
  issues.push(...policyIssues);

  const speechRaw = Array.isArray(raw.speech) ? raw.speech : [];
  const musicRaw = Array.isArray(raw.music) ? raw.music : [];

  if (raw.speech !== undefined && !Array.isArray(raw.speech)) {
    issues.push(issue(SEVERITY.ERROR, CODES.INVALID_INPUT, "speech는 배열이어야 합니다.", { field: "speech" }));
  }
  if (raw.music !== undefined && !Array.isArray(raw.music)) {
    issues.push(issue(SEVERITY.ERROR, CODES.INVALID_INPUT, "music은 배열이어야 합니다.", { field: "music" }));
  }

  const validDuration = isFiniteNumber(durationSec) && durationSec > 0 ? durationSec : 0;

  const speech = [];
  speechRaw.forEach((seg, i) => {
    const { valid, issues: segIssues } = checkSegment(seg, i, "speech", validDuration);
    issues.push(...segIssues);
    if (valid) {
      speech.push({
        id: seg.id ?? `speech-${i + 1}`,
        startSec: seg.startSec,
        endSec: seg.endSec,
        avgLevelDb: seg.avgLevelDb,
      });
    }
  });

  const music = [];
  musicRaw.forEach((seg, i) => {
    const { valid, issues: segIssues } = checkSegment(seg, i, "music", validDuration);
    issues.push(...segIssues);
    if (valid) {
      music.push({
        id: seg.id ?? `music-${i + 1}`,
        startSec: seg.startSec,
        endSec: seg.endSec,
        baseLevelDb: seg.baseLevelDb,
      });
    }
  });

  return { durationSec: validDuration, speech, music, policy, issues };
}

export function mergeSpeechRegions(speech, mergeGapSec) {
  const gap = isFiniteNumber(mergeGapSec) && mergeGapSec > 0 ? mergeGapSec : 0;
  const sorted = [...speech].sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
  const groups = [];

  for (const seg of sorted) {
    const last = groups[groups.length - 1];
    if (last && seg.startSec <= last.endSec + gap + DEFAULT_TOLERANCE) {
      const prevEnd = last.endSec;
      const isOverlap = seg.startSec < prevEnd - DEFAULT_TOLERANCE;
      last.segments.push(seg);
      last.endSec = Math.max(prevEnd, seg.endSec);
      last.hadOverlap = last.hadOverlap || isOverlap;
      last.hadGapMerge = last.hadGapMerge || !isOverlap;
    } else {
      groups.push({
        startSec: seg.startSec,
        endSec: seg.endSec,
        segments: [seg],
        hadOverlap: false,
        hadGapMerge: false,
      });
    }
  }

  return groups.map((g, idx) => {
    const totalDur = g.segments.reduce((acc, s) => acc + (s.endSec - s.startSec), 0);
    const weighted =
      totalDur > 0
        ? g.segments.reduce((acc, s) => acc + s.avgLevelDb * (s.endSec - s.startSec), 0) / totalDur
        : g.segments.reduce((acc, s) => acc + s.avgLevelDb, 0) / g.segments.length;
    return {
      id: `region-${idx + 1}`,
      startSec: g.startSec,
      endSec: g.endSec,
      durationSec: round3(g.endSec - g.startSec),
      avgLevelDb: round3(weighted),
      sourceIds: g.segments.map((s) => s.id),
      mergedCount: g.segments.length,
      mergedByOverlap: g.hadOverlap,
      mergedByGap: g.hadGapMerge,
    };
  });
}

export function round3(n) {
  const rounded = Math.round(n * 1000) / 1000;
  return rounded === 0 ? 0 : rounded;
}

export function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd - DEFAULT_TOLERANCE && bStart < aEnd - DEFAULT_TOLERANCE;
}

// ---------------------------------------------------------------------------
// plan
// ---------------------------------------------------------------------------

function item(severity, code, message, ref) {
  const out = { severity, code, message };
  if (ref !== undefined) out.ref = ref;
  return out;
}

export function computeRegionRamps(region, policy) {
  // 잘못된 정책 수치(비유한값)가 NaN 키프레임으로 번지지 않도록 방어한다.
  const durationSec =
    isFiniteNumber(region.durationSec) && region.durationSec > 0 ? region.durationSec : 0;
  const attack = isFiniteNumber(policy.attackSec) ? Math.max(0, policy.attackSec) : 0;
  const release = isFiniteNumber(policy.releaseSec) ? Math.max(0, policy.releaseSec) : 0;
  const rampTotal = attack + release;
  const targetDepth = isFiniteNumber(policy.duckingTargetDb) ? Math.abs(policy.duckingTargetDb) : 0;
  const reachableDepth =
    rampTotal > 0 ? targetDepth * Math.min(1, durationSec / rampTotal) : targetDepth;

  let attackEff;
  let releaseEff;
  if (rampTotal > 0 && durationSec < rampTotal) {
    attackEff = durationSec * (attack / rampTotal);
    releaseEff = durationSec * (release / rampTotal);
  } else {
    attackEff = Math.min(attack, durationSec);
    releaseEff = Math.min(release, Math.max(0, durationSec - attackEff));
  }

  return {
    targetDepth: round3(targetDepth),
    reachableDepth: round3(reachableDepth),
    attackEff: round3(attackEff),
    releaseEff: round3(releaseEff),
    peakStartSec: round3(region.startSec + attackEff),
    peakEndSec: round3(region.endSec - releaseEff),
    reachesTarget: reachableDepth >= targetDepth - 1e-6,
  };
}

export function buildKeyframes(regions, policy, durationSec) {
  const keyframes = [];
  const clamp = (t) => Math.min(durationSec, Math.max(0, t));

  for (const region of regions) {
    const ramp = computeRegionRamps(region, policy);
    const depth = ramp.reachableDepth;
    const start = clamp(region.startSec);
    const end = clamp(region.endSec);
    const points = [
      { timeSec: start, gainDb: 0, kind: "start" },
      { timeSec: clamp(ramp.peakStartSec), gainDb: -depth, kind: "attack_end" },
      { timeSec: clamp(ramp.peakEndSec), gainDb: -depth, kind: "hold_end" },
      { timeSec: end, gainDb: 0, kind: "release_end" },
    ];
    for (const p of points) {
      keyframes.push({
        regionId: region.id,
        timeSec: round3(p.timeSec),
        gainDb: round3(p.gainDb),
        kind: p.kind,
      });
    }
  }

  keyframes.sort((a, b) => a.timeSec - b.timeSec || a.gainDb - b.gainDb);
  return keyframes;
}

export function musicOverlapStats(region, music) {
  let totalOverlap = 0;
  let weightedLevel = 0;
  for (const m of music) {
    if (!overlaps(region.startSec, region.endSec, m.startSec, m.endSec)) continue;
    const overlapStart = Math.max(region.startSec, m.startSec);
    const overlapEnd = Math.min(region.endSec, m.endSec);
    const dur = Math.max(0, overlapEnd - overlapStart);
    totalOverlap += dur;
    weightedLevel += m.baseLevelDb * dur;
  }
  if (totalOverlap <= 0) return null;
  return {
    overlapSec: round3(totalOverlap),
    avgBaseLevelDb: weightedLevel / totalOverlap,
  };
}

export function evaluateRegions(regions, music, policy) {
  const items = [];
  const regionReports = [];

  for (const region of regions) {
    const ramp = computeRegionRamps(region, policy);
    const regionIssues = [];

    if (policy.attackSec + policy.releaseSec > region.durationSec + DEFAULT_TOLERANCE) {
      regionIssues.push(
        item(
          SEVERITY.WARNING,
          CODES.ATTACK_RELEASE_TOO_LONG,
          `${region.id}: 어택(${policy.attackSec}초)+릴리스(${policy.releaseSec}초)가 구간 길이(${region.durationSec}초)보다 길어 목표 감쇠 ${ramp.targetDepth}dB 대신 ${ramp.reachableDepth}dB까지만 도달합니다.`,
          { regionId: region.id, durationSec: region.durationSec, reachableDepthDb: ramp.reachableDepth },
        ),
      );
    }

    if (region.durationSec < policy.minHoldSec - DEFAULT_TOLERANCE) {
      regionIssues.push(
        item(
          SEVERITY.WARNING,
          CODES.SHORT_SPEECH,
          `${region.id}: 대사 구간 길이 ${region.durationSec}초가 최소 유지 ${policy.minHoldSec}초보다 짧습니다.`,
          { regionId: region.id, durationSec: region.durationSec, minHoldSec: policy.minHoldSec },
        ),
      );
    }

    const stats = musicOverlapStats(region, music);
    let marginDb = null;
    if (!stats) {
      regionIssues.push(
        item(
          SEVERITY.WARNING,
          CODES.NO_MUSIC_UNDER_SPEECH,
          `${region.id}: 대사 구간과 겹치는 배경음악 구간이 없어 덕킹 대상 음악 레벨을 확인할 수 없습니다.`,
          { regionId: region.id },
        ),
      );
    } else {
      const duckedMusicDb = stats.avgBaseLevelDb - ramp.reachableDepth;
      marginDb = region.avgLevelDb - duckedMusicDb;
      if (marginDb < policy.minSpeechMusicMarginDb - DEFAULT_TOLERANCE) {
        regionIssues.push(
          item(
            SEVERITY.WARNING,
            CODES.MUSIC_MARGIN_INSUFFICIENT,
            `${region.id}: 덕킹 후 대사(${round3(region.avgLevelDb)}dB)와 음악(${round3(duckedMusicDb)}dB)의 레벨 차 ${round3(marginDb)}dB가 최소 ${policy.minSpeechMusicMarginDb}dB보다 부족합니다.`,
            {
              regionId: region.id,
              marginDb: round3(marginDb),
              speechLevelDb: round3(region.avgLevelDb),
              duckedMusicLevelDb: round3(duckedMusicDb),
            },
          ),
        );
      }
    }

    items.push(...regionIssues);
    regionReports.push({
      ...region,
      ramp: {
        targetDepthDb: ramp.targetDepth,
        reachableDepthDb: ramp.reachableDepth,
        attackEffSec: ramp.attackEff,
        releaseEffSec: ramp.releaseEff,
        reachesTarget: ramp.reachesTarget,
      },
      marginDb: marginDb === null ? null : round3(marginDb),
      issues: regionIssues.map((i) => i.code),
    });
  }

  return { items, regionReports };
}

export function evaluatePolicy(policy) {
  const items = [];
  const depth = Math.abs(policy.duckingTargetDb);
  const limit = Math.abs(policy.maxDuckDb);
  if (depth > limit + DEFAULT_TOLERANCE) {
    items.push(
      item(
        SEVERITY.ERROR,
        CODES.DUCK_LIMIT_EXCEEDED,
        `요청 감쇠 ${round3(depth)}dB가 최대 감쇠 한계 ${round3(limit)}dB를 초과했습니다.`,
        { requestedDepthDb: round3(depth), maxDuckDb: round3(limit) },
      ),
    );
  }
  return items;
}

// ---------------------------------------------------------------------------
// report
// ---------------------------------------------------------------------------

export function buildReport({ policy, regions, keyframes, items, durationSec, speechInputCount, validSpeechCount, musicCount }) {
  const errors = items.filter((i) => i.severity === SEVERITY.ERROR);
  const warnings = items.filter((i) => i.severity === SEVERITY.WARNING);
  const passed = items.filter((i) => i.severity === SEVERITY.PASS);
  const status =
    errors.length > 0 ? STATUS.ERROR : warnings.length > 0 ? STATUS.WARNING : STATUS.PASS;

  const codeCounts = {};
  for (const i of items) {
    codeCounts[i.code] = (codeCounts[i.code] ?? 0) + 1;
  }

  return {
    status,
    statusKo: status === "error" ? "오류" : status === "warning" ? "경고" : "통과",
    input: {
      durationSec,
      speechInputCount,
      validSpeechCount,
      musicCount,
      policy,
    },
    summary: {
      errorCount: errors.length,
      warningCount: warnings.length,
      passCount: passed.length,
      mergedRegionCount: regions.length,
      keyframeCount: keyframes.length,
      codeCounts,
    },
    items,
    errors,
    warnings,
    passed,
    regions,
    keyframes,
  };
}

export function toMarkdown(report) {
  const lines = [];
  lines.push("# 몬타컷 오디오 덕킹 계획 검사 결과");
  lines.push("");
  lines.push(`- 상태: **${report.statusKo}** (\`${report.status}\`)`);
  lines.push(`- 타임라인 길이: ${report.input.durationSec}초`);
  lines.push(
    `- 대사 입력 ${report.input.speechInputCount}건 → 유효 ${report.input.validSpeechCount}건 → 병합 구간 ${report.summary.mergedRegionCount}건`,
  );
  lines.push(`- 배경음악 구간: ${report.input.musicCount}건`);
  lines.push(
    `- 집계: 오류 ${report.summary.errorCount} / 경고 ${report.summary.warningCount} / 통과 ${report.summary.passCount} / 키프레임 ${report.summary.keyframeCount}`,
  );
  lines.push("");
  lines.push("## 판정 항목");
  lines.push("");
  if (report.items.length === 0) {
    lines.push("- 항목 없음");
  } else {
    lines.push("| 구분 | 코드 | 사유 |");
    lines.push("| --- | --- | --- |");
    for (const i of report.items) {
      const label = i.severity === "error" ? "오류" : i.severity === "warning" ? "경고" : "통과";
      lines.push(`| ${label} | ${i.code} | ${String(i.message).replace(/\|/g, "\\|")} |`);
    }
  }
  lines.push("");
  lines.push("## 병합된 대사 구간");
  lines.push("");
  if (report.regions.length === 0) {
    lines.push("- 병합된 대사 구간 없음");
  } else {
    lines.push("| 구간 | 시작(초) | 끝(초) | 길이(초) | 평균 레벨(dB) | 도달 감쇠(dB) | 레벨차(dB) | 원본 |");
    lines.push("| --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const r of report.regions) {
      lines.push(
        `| ${r.id} | ${r.startSec} | ${r.endSec} | ${r.durationSec} | ${r.avgLevelDb} | ${r.ramp.reachableDepthDb} | ${
          r.marginDb === null ? "-" : r.marginDb
        } | ${r.sourceIds.join(", ")} |`,
      );
    }
  }
  lines.push("");
  lines.push("## 덕킹 키프레임");
  lines.push("");
  if (report.keyframes.length === 0) {
    lines.push("- 키프레임 없음");
  } else {
    lines.push("| 시각(초) | 게인(dB) | 종류 | 구간 |");
    lines.push("| --- | --- | --- | --- |");
    for (const k of report.keyframes) {
      lines.push(`| ${k.timeSec} | ${k.gainDb} | ${k.kind} | ${k.regionId} |`);
    }
  }
  lines.push("");
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// samples
// ---------------------------------------------------------------------------

const basePolicy = () => ({ ...DEFAULT_POLICY });

// 합성 샘플: 정상 1, 경계값 1, 위반 유형별 6, 빈 입력 1 = 총 9건
export const SAMPLES = [
  {
    name: "normal",
    description: "정상: 두 개의 대사 구간과 전체 배경음악, 정책 위반 없음",
    input: {
      timeline: { durationSec: 30 },
      speech: [
        { id: "s1", startSec: 4, endSec: 9, avgLevelDb: -12 },
        { id: "s2", startSec: 15, endSec: 22, avgLevelDb: -12 },
      ],
      music: [{ id: "m1", startSec: 0, endSec: 30, baseLevelDb: -18 }],
      policy: basePolicy(),
    },
  },
  {
    name: "boundary",
    description: "경계값: 병합 간격 정확히 0.5초, 구간 끝이 타임라인 끝과 정확히 일치",
    input: {
      timeline: { durationSec: 20 },
      speech: [
        { id: "s1", startSec: 2, endSec: 3.2, avgLevelDb: -12 },
        { id: "s2", startSec: 3.7, endSec: 5, avgLevelDb: -12 },
        { id: "s3", startSec: 18, endSec: 20, avgLevelDb: -12 },
      ],
      music: [{ id: "m1", startSec: 0, endSec: 20, baseLevelDb: -18 }],
      policy: basePolicy(),
    },
  },
  {
    name: "out_of_range",
    description: "위반: 대사 구간 끝이 타임라인 길이를 초과",
    input: {
      timeline: { durationSec: 20 },
      speech: [{ id: "s1", startSec: 5, endSec: 25, avgLevelDb: -12 }],
      music: [{ id: "m1", startSec: 0, endSec: 20, baseLevelDb: -18 }],
      policy: basePolicy(),
    },
  },
  {
    name: "reversed",
    description: "위반: 대사 구간 시작이 끝보다 큼(역전)",
    input: {
      timeline: { durationSec: 20 },
      speech: [{ id: "s1", startSec: 8, endSec: 4, avgLevelDb: -12 }],
      music: [{ id: "m1", startSec: 0, endSec: 20, baseLevelDb: -18 }],
      policy: basePolicy(),
    },
  },
  {
    name: "duck_limit",
    description: "위반: 목표 감쇠 14dB가 최대 감쇠 한계 12dB를 초과",
    input: {
      timeline: { durationSec: 20 },
      speech: [{ id: "s1", startSec: 5, endSec: 10, avgLevelDb: -12 }],
      music: [{ id: "m1", startSec: 0, endSec: 20, baseLevelDb: -18 }],
      policy: { ...basePolicy(), duckingTargetDb: -14, maxDuckDb: 12 },
    },
  },
  {
    name: "attack_release_too_long",
    description: "위반: 어택+릴리스 1.2초가 0.6초 대사 구간보다 길어 목표 감쇠에 미달",
    input: {
      timeline: { durationSec: 20 },
      speech: [{ id: "s1", startSec: 5, endSec: 5.6, avgLevelDb: -12 }],
      music: [{ id: "m1", startSec: 0, endSec: 20, baseLevelDb: -18 }],
      policy: { ...basePolicy(), minHoldSec: 0.5 },
    },
  },
  {
    name: "music_margin",
    description: "위반: 덕킹 후에도 대사 대비 음악 레벨 차가 6dB 미만",
    input: {
      timeline: { durationSec: 20 },
      speech: [{ id: "s1", startSec: 5, endSec: 10, avgLevelDb: -18 }],
      music: [{ id: "m1", startSec: 0, endSec: 20, baseLevelDb: -14 }],
      policy: basePolicy(),
    },
  },
  {
    name: "short_speech",
    description: "위반: 대사 구간 0.6초가 최소 유지 1.0초 미만",
    input: {
      timeline: { durationSec: 20 },
      speech: [{ id: "s1", startSec: 5, endSec: 5.6, avgLevelDb: -12 }],
      music: [{ id: "m1", startSec: 0, endSec: 20, baseLevelDb: -18 }],
      policy: { ...basePolicy(), attackSec: 0.1, releaseSec: 0.1 },
    },
  },
  {
    name: "empty",
    description: "빈 입력: 대사 구간이 비어 있음",
    input: {
      timeline: { durationSec: 30 },
      speech: [],
      music: [{ id: "m1", startSec: 0, endSec: 30, baseLevelDb: -18 }],
      policy: basePolicy(),
    },
  },
];

export function getSample(name) {
  return SAMPLES.find((s) => s.name === name) ?? null;
}

export function runSamples() {
  return SAMPLES.map((sample) => ({ name: sample.name, report: validateDuckingPlan(sample.input) }));
}

// ---------------------------------------------------------------------------
// index
// ---------------------------------------------------------------------------

export function validateDuckingPlan(input) {
  const { durationSec, speech, music, policy, issues } = normalizeInput(input);
  const items = [...issues];

  const speechInput = input?.speech;
  const speechIsArray = Array.isArray(speechInput);
  const rawSpeechCount = speechIsArray ? speechInput.length : 0;

  items.push(...evaluatePolicy(policy));

  const regions = mergeSpeechRegions(speech, policy.mergeGapSec);

  // speech가 아예 없거나 빈 배열일 때만 빈 입력 경고를 낸다.
  // 배열이 아닌 speech(문자열 등)는 위의 입력_오류로만 처리한다.
  if (speechInput === undefined || (speechIsArray && rawSpeechCount === 0)) {
    items.push({
      severity: SEVERITY.WARNING,
      code: CODES.EMPTY_INPUT,
      message: "대사 구간이 비어 있어 덕킹 키프레임이 생성되지 않았습니다.",
      ref: { field: "speech" },
    });
  }

  const evaluated = evaluateRegions(regions, music, policy);
  items.push(...evaluated.items);

  const keyframes = buildKeyframes(regions, policy, durationSec);

  const hasBlocking = items.some((i) => i.severity === SEVERITY.ERROR || i.severity === SEVERITY.WARNING);
  if (!hasBlocking) {
    items.push({
      severity: SEVERITY.PASS,
      code: CODES.PASS,
      message: "덕킹 게인 자동화 계획이 모든 정책 검사를 통과했습니다.",
    });
  }

  return buildReport({
    policy,
    regions: evaluated.regionReports,
    keyframes,
    items,
    durationSec,
    speechInputCount: rawSpeechCount,
    validSpeechCount: speech.length,
    musicCount: music.length,
  });
}

export { toMarkdown as reportToMarkdown };

// ---------------------------------------------------------------------------
// CLI (모듈 직접 실행 시)
// ---------------------------------------------------------------------------

import { pathToFileURL } from "node:url";

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const jsonMode = args.includes("--json");
  const name = args.find((a) => !a.startsWith("--"));
  const names = SAMPLES.map((s) => s.name).join(", ");

  if (name === "all") {
    const all = runSamples();
    if (jsonMode) {
      console.log(JSON.stringify(all, null, 2));
    } else {
      for (const { name: n, report } of all) {
        console.log(`\n===== 샘플: ${n} (${report.statusKo}) =====`);
        console.log(toMarkdown(report));
      }
    }
  } else if (name) {
    const sample = getSample(name);
    if (!sample) {
      console.error(`알 수 없는 샘플: ${name}`);
      console.error(`사용 가능: ${names}, all`);
      process.exitCode = 1;
    } else {
      const report = validateDuckingPlan(sample.input);
      if (jsonMode) {
        console.log(JSON.stringify({ name: sample.name, report }, null, 2));
      } else {
        console.log(toMarkdown(report));
      }
    }
  } else {
    console.log("사용법: node scripts/audio/ducking-plan.mjs <샘플명|all> [--json]");
    console.log(`샘플: ${names}, all`);
  }
}
