// 몬타컷 오디오 믹스·라우드니스 정규화 검사기 (의존성 없는 Node ESM)
// 원본: ~/cb-work/cb-montaaudio/src/{constants,validation,analyzer,report,cli,index}.js
// 판정 로직과 임계값은 원본과 동일하게 유지하고, 버그 수정 내역은 INTEGRATION.md 참고.

import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

// ---------------------------------------------------------------------------
// constants
// ---------------------------------------------------------------------------

export const TRACKS = ["dialogue", "music", "effect"];

export const EPSILON = 1e-9;

export const DEFAULT_RULES = Object.freeze({
  lufsToleranceLu: 1.0,
  silenceThresholdSec: 2.0,
  gainJumpThresholdDb: 6.0,
});

export const SCHEMA_VERSION = 1;

export const STATUS_LABELS = Object.freeze({
  ok: "정상",
  caution: "주의",
  blocked: "차단",
});

// ---------------------------------------------------------------------------
// validation
// ---------------------------------------------------------------------------

export class ValidationError extends Error {
  constructor(errors) {
    const count = errors.length;
    const first = errors[0];
    const suffix = first
      ? ` (${first.path ? `${first.path}: ` : ""}${first.message})`
      : "";
    super(`입력 스키마 검증 실패: ${count}개 오류${suffix}`);
    this.name = "ValidationError";
    this.errors = errors;
  }
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function isPositiveInteger(value) {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

/**
 * 입력 스키마를 검증하고 한국어 오류 목록을 반환한다.
 * @param {unknown} input
 * @returns {{ path: string, message: string }[]}
 */
export function validateInput(input) {
  const errors = [];
  const add = (path, message) => errors.push({ path, message });

  if (!isPlainObject(input)) {
    add("", "입력은 JSON 객체여야 합니다.");
    return errors;
  }

  if (input.project !== undefined) {
    if (!isPlainObject(input.project)) {
      add("project", "project는 객체여야 합니다.");
    } else {
      if (input.project.id !== undefined && !isNonEmptyString(input.project.id)) {
        add("project.id", "project.id는 비어 있지 않은 문자열이어야 합니다.");
      }
      if (input.project.name !== undefined && !isNonEmptyString(input.project.name)) {
        add("project.name", "project.name은 비어 있지 않은 문자열이어야 합니다.");
      }
    }
  }

  if (input.targetLufs === undefined) {
    add("targetLufs", "targetLufs는 필수 숫자입니다.");
  } else if (!isFiniteNumber(input.targetLufs)) {
    add("targetLufs", "targetLufs는 유한한 숫자여야 합니다.");
  } else if (input.targetLufs < -70 || input.targetLufs > 0) {
    add("targetLufs", "targetLufs는 -70 이상 0 이하의 LUFS여야 합니다.");
  }

  if (input.truePeakCeilingDb === undefined) {
    add("truePeakCeilingDb", "truePeakCeilingDb는 필수 숫자입니다.");
  } else if (!isFiniteNumber(input.truePeakCeilingDb)) {
    add("truePeakCeilingDb", "truePeakCeilingDb는 유한한 숫자여야 합니다.");
  } else if (input.truePeakCeilingDb > 0) {
    add("truePeakCeilingDb", "truePeakCeilingDb는 0 이하여야 합니다.");
  } else if (input.truePeakCeilingDb < -60) {
    add("truePeakCeilingDb", "truePeakCeilingDb는 -60 이상이어야 합니다.");
  }

  if (!isPositiveInteger(input.sampleRate) || input.sampleRate < 8000 || input.sampleRate > 384000) {
    add("sampleRate", "sampleRate는 8000 이상 384000 이하의 정수여야 합니다.");
  }

  if (!isPositiveInteger(input.channels) || input.channels < 1 || input.channels > 32) {
    add("channels", "channels는 1 이상 32 이하의 정수여야 합니다.");
  }

  if (input.rules !== undefined) {
    if (!isPlainObject(input.rules)) {
      add("rules", "rules는 객체여야 합니다.");
    } else {
      for (const key of Object.keys(DEFAULT_RULES)) {
        if (input.rules[key] !== undefined) {
          if (!isFiniteNumber(input.rules[key]) || input.rules[key] < 0) {
            add(`rules.${key}`, `rules.${key}는 0 이상의 유한한 숫자여야 합니다.`);
          }
        }
      }
    }
  }

  const clipMap = new Map();
  const seenClipIds = new Set();

  if (!Array.isArray(input.clips)) {
    add("clips", "clips는 클립 배열이어야 합니다.");
  } else if (input.clips.length === 0) {
    add("clips", "clips는 하나 이상의 클립을 포함해야 합니다.");
  } else {
    input.clips.forEach((clip, index) => {
      const path = `clips[${index}]`;
      if (!isPlainObject(clip)) {
        add(path, "클립은 객체여야 합니다.");
        return;
      }

      if (!isNonEmptyString(clip.id)) {
        add(`${path}.id`, "클립 id는 비어 있지 않은 문자열이어야 합니다.");
      } else if (seenClipIds.has(clip.id)) {
        add(`${path}.id`, `클립 id가 중복되었습니다: ${clip.id}`);
      } else {
        seenClipIds.add(clip.id);
        clipMap.set(clip.id, clip);
      }

      if (!TRACKS.includes(clip.track)) {
        add(`${path}.track`, "트랙 종류는 dialogue, music, effect 중 하나여야 합니다.");
      }

      if (!isFiniteNumber(clip.start) || clip.start < 0) {
        add(`${path}.start`, "시작 시간은 0 이상의 유한한 숫자여야 합니다.");
      }

      if (!isFiniteNumber(clip.duration) || clip.duration <= 0) {
        add(`${path}.duration`, "길이는 0보다 큰 유한한 숫자여야 합니다.");
      }

      // 버그 수정(원본과 달라진 점): start + duration 이 유한 범위를 넘으면
      // 타임라인 종료가 Infinity 가 되어 구간 계산이 무의미해진다.
      if (
        isFiniteNumber(clip.start) &&
        clip.start >= 0 &&
        isFiniteNumber(clip.duration) &&
        clip.duration > 0 &&
        !Number.isFinite(clip.start + clip.duration)
      ) {
        add(`${path}.duration`, "시작 시간과 길이의 합은 유한한 숫자여야 합니다.");
      }

      if (!isFiniteNumber(clip.gainDb) || clip.gainDb < -120 || clip.gainDb > 120) {
        add(`${path}.gainDb`, "게인은 -120 이상 120 이하의 dB 숫자여야 합니다.");
      }

      for (const fadeKey of ["fadeIn", "fadeOut"]) {
        const fadeValue = clip[fadeKey];
        if (fadeValue !== undefined && (!isFiniteNumber(fadeValue) || fadeValue < 0)) {
          add(`${path}.${fadeKey}`, "페이드 길이는 0 이상의 유한한 숫자여야 합니다.");
        }
      }

      if (!isFiniteNumber(clip.peakDbfs) || clip.peakDbfs < -120 || clip.peakDbfs > 6) {
        add(`${path}.peakDbfs`, "피크는 -120 이상 6 이하의 dBFS 숫자여야 합니다.");
      }

      if (!isFiniteNumber(clip.rmsDbfs) || clip.rmsDbfs < -120 || clip.rmsDbfs > 6) {
        add(`${path}.rmsDbfs`, "RMS는 -120 이상 6 이하의 dBFS 숫자여야 합니다.");
      }

      if (
        isFiniteNumber(clip.peakDbfs) &&
        isFiniteNumber(clip.rmsDbfs) &&
        clip.rmsDbfs > clip.peakDbfs + EPSILON
      ) {
        add(`${path}.rmsDbfs`, "RMS는 피크보다 클 수 없습니다.");
      }

      if (
        clip.sampleRate !== undefined &&
        (!isPositiveInteger(clip.sampleRate) || clip.sampleRate < 8000 || clip.sampleRate > 384000)
      ) {
        add(`${path}.sampleRate`, "샘플레이트는 8000 이상 384000 이하의 정수여야 합니다.");
      }

      if (
        clip.channels !== undefined &&
        (!isPositiveInteger(clip.channels) || clip.channels < 1 || clip.channels > 32)
      ) {
        add(`${path}.channels`, "채널 수는 1 이상 32 이하의 정수여야 합니다.");
      }
    });
  }

  if (input.ducking !== undefined) {
    if (!Array.isArray(input.ducking)) {
      add("ducking", "ducking은 덕킹 규칙 배열이어야 합니다.");
    } else {
      const seenRuleIds = new Set();
      input.ducking.forEach((rule, index) => {
        const path = `ducking[${index}]`;
        if (!isPlainObject(rule)) {
          add(path, "덕킹 규칙은 객체여야 합니다.");
          return;
        }

        if (!isNonEmptyString(rule.id)) {
          add(`${path}.id`, "덕킹 규칙 id는 비어 있지 않은 문자열이어야 합니다.");
        } else if (seenRuleIds.has(rule.id)) {
          add(`${path}.id`, `덕킹 규칙 id가 중복되었습니다: ${rule.id}`);
        } else {
          seenRuleIds.add(rule.id);
        }

        if (!isNonEmptyString(rule.musicClipId)) {
          add(`${path}.musicClipId`, "musicClipId는 비어 있지 않은 문자열이어야 합니다.");
        } else {
          const musicClip = clipMap.get(rule.musicClipId);
          if (!musicClip) {
            add(`${path}.musicClipId`, `존재하지 않는 클립 id입니다: ${rule.musicClipId}`);
          } else if (musicClip.track !== "music") {
            add(`${path}.musicClipId`, `음악(music) 클립을 참조해야 합니다: ${rule.musicClipId}`);
          }
        }

        if (rule.dialogueClipId !== undefined && rule.dialogueClipId !== null) {
          if (!isNonEmptyString(rule.dialogueClipId)) {
            add(`${path}.dialogueClipId`, "dialogueClipId는 비어 있지 않은 문자열이어야 합니다.");
          } else {
            const dialogueClip = clipMap.get(rule.dialogueClipId);
            if (!dialogueClip) {
              add(`${path}.dialogueClipId`, `존재하지 않는 클립 id입니다: ${rule.dialogueClipId}`);
            } else if (dialogueClip.track !== "dialogue") {
              add(
                `${path}.dialogueClipId`,
                `대사(dialogue) 클립을 참조해야 합니다: ${rule.dialogueClipId}`,
              );
            }
          }
        }

        if (
          !isFiniteNumber(rule.amountDb) ||
          rule.amountDb > 0 ||
          rule.amountDb < -60
        ) {
          add(`${path}.amountDb`, "덕킹 감쇠량은 -60 이상 0 이하의 dB 숫자여야 합니다.");
        }

        for (const timeKey of ["attackSec", "releaseSec"]) {
          if (
            rule[timeKey] !== undefined &&
            (!isFiniteNumber(rule[timeKey]) || rule[timeKey] < 0)
          ) {
            add(`${path}.${timeKey}`, "덕킹 시간은 0 이상의 유한한 숫자여야 합니다.");
          }
        }
      });
    }
  }

  return errors;
}

/**
 * 검증을 통과하지 못하면 ValidationError를 던진다.
 * @param {unknown} input
 */
export function assertValidInput(input) {
  const errors = validateInput(input);
  if (errors.length > 0) {
    throw new ValidationError(errors);
  }
  return input;
}

/**
 * 검증된 입력을 기본값이 채워진 불변 객체로 정규화한다.
 * @param {any} input
 */
export function normalizeInput(input) {
  const project = {
    id: input.project?.id ?? null,
    name: input.project?.name ?? null,
  };

  const clips = input.clips.map((clip) => ({
    id: clip.id,
    track: clip.track,
    start: clip.start,
    duration: clip.duration,
    end: clip.start + clip.duration,
    gainDb: clip.gainDb,
    fadeIn: clip.fadeIn ?? 0,
    fadeOut: clip.fadeOut ?? 0,
    peakDbfs: clip.peakDbfs,
    rmsDbfs: clip.rmsDbfs,
    sampleRate: clip.sampleRate ?? input.sampleRate,
    channels: clip.channels ?? input.channels,
  }));

  const ducking = (input.ducking ?? []).map((rule) => ({
    id: rule.id,
    musicClipId: rule.musicClipId,
    dialogueClipId: rule.dialogueClipId ?? null,
    amountDb: rule.amountDb,
    attackSec: rule.attackSec ?? 0,
    releaseSec: rule.releaseSec ?? 0,
  }));

  return {
    project,
    targetLufs: input.targetLufs,
    truePeakCeilingDb: input.truePeakCeilingDb,
    sampleRate: input.sampleRate,
    channels: input.channels,
    clips,
    ducking,
    // 버그 수정(원본과 달라진 점): rules 에 명시적 undefined 가 들어오면
    // 기본값을 undefined 로 덮어써 임계값 판정이 조용히 비활성화되던 문제를 막는다.
    rules: {
      lufsToleranceLu: input.rules?.lufsToleranceLu ?? DEFAULT_RULES.lufsToleranceLu,
      silenceThresholdSec: input.rules?.silenceThresholdSec ?? DEFAULT_RULES.silenceThresholdSec,
      gainJumpThresholdDb: input.rules?.gainJumpThresholdDb ?? DEFAULT_RULES.gainJumpThresholdDb,
    },
  };
}

// ---------------------------------------------------------------------------
// analyzer
// ---------------------------------------------------------------------------

function round(value, digits) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function dbToAmp(db) {
  return 10 ** (db / 20);
}

function ampToDb(amp) {
  return amp > 0 ? 20 * Math.log10(amp) : null;
}

/**
 * 페이드 인/아웃 선형 게인(0~1)을 시간 t에서 계산한다.
 */
function fadeGainAt(clip, t) {
  const rel = t - clip.start;
  if (rel < -EPSILON || rel > clip.duration + EPSILON) return 0;
  let gain = 1;
  if (clip.fadeIn > 0 && rel < clip.fadeIn) {
    gain = Math.min(gain, Math.max(0, rel / clip.fadeIn));
  }
  const remaining = clip.duration - rel;
  if (clip.fadeOut > 0 && remaining < clip.fadeOut) {
    gain = Math.min(gain, Math.max(0, remaining / clip.fadeOut));
  }
  return Math.max(0, Math.min(1, gain));
}

/**
 * 구간 [s, e]에서 선형 페이드 램프의 평균 제곱 게인을 근사한다.
 * 램프가 구간 내에서 선형이면 (a^2 + a*b + b^2) / 3 로 정확하다.
 */
function fadeRmsGain(clip, s, e) {
  const a = fadeGainAt(clip, s);
  const b = fadeGainAt(clip, e);
  return Math.sqrt((a * a + a * b + b * b) / 3);
}

function buildDuckIntervals(model) {
  const clipById = new Map(model.clips.map((clip) => [clip.id, clip]));
  const dialogueClips = model.clips.filter((clip) => clip.track === "dialogue");
  const intervals = [];

  for (const rule of model.ducking) {
    const music = clipById.get(rule.musicClipId);
    const targets = rule.dialogueClipId
      ? [clipById.get(rule.dialogueClipId)].filter(Boolean)
      : dialogueClips;

    for (const dialogue of targets) {
      const start = Math.max(music.start, dialogue.start);
      const end = Math.min(music.end, dialogue.end);
      if (end - start > EPSILON) {
        intervals.push({
          ruleId: rule.id,
          musicClipId: music.id,
          dialogueClipId: dialogue.id,
          amountDb: rule.amountDb,
          start,
          end,
          duration: end - start,
          attackSec: rule.attackSec,
          releaseSec: rule.releaseSec,
        });
      }
    }
  }

  intervals.sort(
    (a, b) =>
      a.start - b.start ||
      a.musicClipId.localeCompare(b.musicClipId) ||
      a.dialogueClipId.localeCompare(b.dialogueClipId) ||
      a.ruleId.localeCompare(b.ruleId),
  );
  return intervals;
}

function duckingDbAt(intervals, musicClipId, t) {
  let reduction = 0;
  for (const interval of intervals) {
    if (interval.musicClipId !== musicClipId) continue;
    if (t >= interval.start - EPSILON && t < interval.end + EPSILON) {
      if (interval.amountDb < reduction) reduction = interval.amountDb;
    }
  }
  return reduction;
}

function buildSegments(model, duckIntervals) {
  const boundarySet = new Set();
  const timelineStart = Math.min(...model.clips.map((clip) => clip.start));
  const timelineEnd = Math.max(...model.clips.map((clip) => clip.end));

  boundarySet.add(timelineStart);
  boundarySet.add(timelineEnd);

  for (const clip of model.clips) {
    boundarySet.add(clip.start);
    boundarySet.add(clip.end);
    if (clip.fadeIn > EPSILON) {
      const fadeInEnd = clip.start + Math.min(clip.fadeIn, clip.duration);
      if (fadeInEnd > clip.start + EPSILON && fadeInEnd < clip.end - EPSILON) {
        boundarySet.add(fadeInEnd);
      }
    }
    if (clip.fadeOut > EPSILON) {
      const fadeOutStart = clip.end - Math.min(clip.fadeOut, clip.duration);
      if (fadeOutStart > clip.start + EPSILON && fadeOutStart < clip.end - EPSILON) {
        boundarySet.add(fadeOutStart);
      }
    }
  }

  const sortedBoundaries = [...boundarySet].sort((a, b) => a - b);
  const boundaries = [];
  for (const t of sortedBoundaries) {
    if (boundaries.length === 0 || t - boundaries[boundaries.length - 1] > EPSILON) {
      boundaries.push(t);
    }
  }

  const segments = [];
  for (let i = 0; i < boundaries.length - 1; i += 1) {
    const start = boundaries[i];
    const end = boundaries[i + 1];
    const duration = end - start;
    if (duration <= EPSILON) continue;
    const mid = (start + end) / 2;

    const activeClips = model.clips.filter(
      (clip) => clip.start <= mid && mid < clip.end,
    );

    let peakAmpSum = 0;
    let powerSum = 0;
    const activeClipIds = [];
    const duckedClipIds = [];

    for (const clip of activeClips) {
      const duckDb =
        clip.track === "music"
          ? duckingDbAt(duckIntervals, clip.id, mid)
          : 0;
      if (duckDb < -EPSILON) duckedClipIds.push(clip.id);

      const fadePeak = Math.max(
        fadeGainAt(clip, start),
        fadeGainAt(clip, mid),
        fadeGainAt(clip, end),
      );
      const fadeRms = fadeRmsGain(clip, start, end);

      let peakAmp = 0;
      if (fadePeak > EPSILON) {
        const peakDb = clip.peakDbfs + clip.gainDb + duckDb + 20 * Math.log10(fadePeak);
        peakAmp = dbToAmp(peakDb);
      }

      let rmsAmp = 0;
      if (fadeRms > EPSILON) {
        const rmsDb = clip.rmsDbfs + clip.gainDb + duckDb + 20 * Math.log10(fadeRms);
        rmsAmp = dbToAmp(rmsDb);
      }

      peakAmpSum += peakAmp;
      powerSum += rmsAmp * rmsAmp;
      activeClipIds.push(clip.id);
    }

    const peakDbfs = activeClips.length > 0 ? ampToDb(peakAmpSum) : null;
    const estimatedLufs =
      activeClips.length > 0 && powerSum > 0 ? 10 * Math.log10(powerSum) : null;

    segments.push({
      index: segments.length,
      start,
      end,
      duration,
      activeClipIds,
      duckedClipIds,
      peakDbfs,
      estimatedLufs,
      powerSum,
    });
  }

  return { segments, timelineStart, timelineEnd };
}

function finding(severity, code, message, ids, extra = {}) {
  return {
    severity,
    code,
    message,
    ids,
    ...extra,
  };
}

function checkFades(model) {
  const findings = [];
  for (const clip of model.clips) {
    const fadeTotal = clip.fadeIn + clip.fadeOut;
    if (clip.fadeIn > clip.duration + EPSILON || clip.fadeOut > clip.duration + EPSILON) {
      findings.push(
        finding(
          "block",
          "FADE_REVERSED",
          `클립 ${clip.id}의 페이드 길이가 클립 길이를 초과했습니다(역전). (fadeIn=${clip.fadeIn}s, fadeOut=${clip.fadeOut}s, duration=${clip.duration}s)`,
          [clip.id],
          {
            start: round(clip.start, 3),
            end: round(clip.end, 3),
            details: {
              fadeInSec: clip.fadeIn,
              fadeOutSec: clip.fadeOut,
              durationSec: clip.duration,
            },
          },
        ),
      );
    } else if (fadeTotal > clip.duration + EPSILON) {
      findings.push(
        finding(
          "block",
          "FADE_OVERLAP",
          `클립 ${clip.id}의 페이드 인/아웃이 서로 겹칩니다. (fadeIn+fadeOut=${round(fadeTotal, 3)}s > duration=${clip.duration}s)`,
          [clip.id],
          {
            start: round(clip.start, 3),
            end: round(clip.end, 3),
            details: {
              fadeInSec: clip.fadeIn,
              fadeOutSec: clip.fadeOut,
              durationSec: clip.duration,
            },
          },
        ),
      );
    }
  }
  return findings;
}

function checkDuckingMissing(model) {
  const findings = [];
  const musicClips = model.clips.filter((clip) => clip.track === "music");
  const dialogueClips = model.clips.filter((clip) => clip.track === "dialogue");

  for (const music of musicClips) {
    for (const dialogue of dialogueClips) {
      const start = Math.max(music.start, dialogue.start);
      const end = Math.min(music.end, dialogue.end);
      if (end - start <= EPSILON) continue;

      const matching = model.ducking.filter(
        (rule) =>
          rule.musicClipId === music.id &&
          (rule.dialogueClipId === null || rule.dialogueClipId === dialogue.id),
      );
      const hasEffectiveRule = matching.some((rule) => rule.amountDb < -EPSILON);
      if (!hasEffectiveRule) {
        const hasZeroRule = matching.length > 0;
        findings.push(
          finding(
            "warn",
            "DUCKING_MISSING",
            hasZeroRule
              ? `대사 구간의 음악 덕킹 감쇠량이 0 dB여서 실질적으로 적용되지 않았습니다. (music: ${music.id}, dialogue: ${dialogue.id})`
              : `대사 구간에 음악 덕킹 규칙이 적용되지 않았습니다. (music: ${music.id}, dialogue: ${dialogue.id})`,
            [music.id, dialogue.id],
            {
              start: round(start, 3),
              end: round(end, 3),
              details: {
                musicClipId: music.id,
                dialogueClipId: dialogue.id,
                overlapSec: round(end - start, 3),
                ruleIds: matching.map((rule) => rule.id),
                amountDb: matching.length > 0 ? matching[matching.length - 1].amountDb : null,
              },
            },
          ),
        );
      }
    }
  }
  return findings;
}

function checkSilenceGaps(model, thresholdSec) {
  const findings = [];
  const sorted = [...model.clips].sort(
    (a, b) => a.start - b.start || a.end - b.end || a.id.localeCompare(b.id),
  );
  if (sorted.length === 0) return findings;

  let coverageEnd = sorted[0].end;
  let endClipId = sorted[0].id;

  for (let i = 1; i < sorted.length; i += 1) {
    const clip = sorted[i];
    if (clip.start > coverageEnd + EPSILON) {
      const gap = clip.start - coverageEnd;
      if (gap > thresholdSec + EPSILON) {
        findings.push(
          finding(
            "warn",
            "SILENCE_GAP",
            `무음 구간이 ${round(gap, 2)}s로 기준 ${thresholdSec}s를 초과했습니다. (${endClipId} 이후 ~ ${clip.id} 이전)`,
            [endClipId, clip.id],
            {
              start: round(coverageEnd, 3),
              end: round(clip.start, 3),
              details: {
                gapSec: round(gap, 3),
                thresholdSec,
              },
            },
          ),
        );
      }
      coverageEnd = clip.end;
      endClipId = clip.id;
    } else if (clip.end > coverageEnd + EPSILON) {
      coverageEnd = clip.end;
      endClipId = clip.id;
    }
  }
  return findings;
}

function checkGainJumps(model, thresholdDb) {
  const findings = [];
  const byTrack = new Map();
  for (const clip of model.clips) {
    if (!byTrack.has(clip.track)) byTrack.set(clip.track, []);
    byTrack.get(clip.track).push(clip);
  }

  for (const [track, clips] of byTrack.entries()) {
    const sorted = [...clips].sort(
      (a, b) => a.start - b.start || a.id.localeCompare(b.id),
    );
    for (let i = 1; i < sorted.length; i += 1) {
      const previous = sorted[i - 1];
      const next = sorted[i];
      const difference = Math.abs(next.gainDb - previous.gainDb);
      if (difference > thresholdDb + EPSILON) {
        findings.push(
          finding(
            "warn",
            "GAIN_JUMP",
            `같은 트랙(${track})에서 인접한 클립 ${previous.id}와 ${next.id}의 게인 차이가 ${round(difference, 2)} dB로 기준 ${thresholdDb} dB를 초과했습니다.`,
            [previous.id, next.id],
            {
              details: {
                track,
                previousClipId: previous.id,
                nextClipId: next.id,
                previousGainDb: previous.gainDb,
                nextGainDb: next.gainDb,
                differenceDb: round(difference, 2),
                thresholdDb,
              },
            },
          ),
        );
      }
    }
  }
  return findings;
}

function checkFormatMismatch(model) {
  const findings = [];
  for (const clip of model.clips) {
    if (clip.sampleRate !== model.sampleRate) {
      findings.push(
        finding(
          "warn",
          "SAMPLE_RATE_MISMATCH",
          `클립 ${clip.id}의 샘플레이트(${clip.sampleRate} Hz)가 프로젝트(${model.sampleRate} Hz)와 다릅니다.`,
          [clip.id],
          {
            details: {
              expectedSampleRate: model.sampleRate,
              actualSampleRate: clip.sampleRate,
            },
          },
        ),
      );
    }
    if (clip.channels !== model.channels) {
      findings.push(
        finding(
          "warn",
          "CHANNEL_MISMATCH",
          `클립 ${clip.id}의 채널 수(${clip.channels})가 프로젝트(${model.channels})와 다릅니다.`,
          [clip.id],
          {
            details: {
              expectedChannels: model.channels,
              actualChannels: clip.channels,
            },
          },
        ),
      );
    }
  }
  return findings;
}

function sortFindings(findings) {
  const severityRank = { block: 0, warn: 1 };
  return findings.sort((a, b) => {
    const bySeverity = severityRank[a.severity] - severityRank[b.severity];
    if (bySeverity !== 0) return bySeverity;
    const aStart = a.start ?? Number.POSITIVE_INFINITY;
    const bStart = b.start ?? Number.POSITIVE_INFINITY;
    if (aStart !== bStart) return aStart - bStart;
    const byCode = a.code.localeCompare(b.code);
    if (byCode !== 0) return byCode;
    return (a.ids[0] ?? "").localeCompare(b.ids[0] ?? "");
  });
}

function analyzeModel(model) {
  const duckIntervals = buildDuckIntervals(model);
  const { segments, timelineStart, timelineEnd } = buildSegments(model, duckIntervals);
  const totalDuration = timelineEnd - timelineStart;

  let integratedEnergy = 0;
  let maxPeakDbfs = null;
  let maxPeakSegment = null;
  const overlapGroups = new Map();

  for (const segment of segments) {
    integratedEnergy += segment.powerSum * segment.duration;

    if (
      segment.peakDbfs !== null &&
      (maxPeakDbfs === null || segment.peakDbfs > maxPeakDbfs)
    ) {
      maxPeakDbfs = segment.peakDbfs;
      maxPeakSegment = segment;
    }

    if (segment.activeClipIds.length >= 2 && segment.peakDbfs !== null) {
      const ids = [...segment.activeClipIds].sort();
      const key = ids.join("\u0001");
      const existing = overlapGroups.get(key);
      if (!existing) {
        overlapGroups.set(key, {
          ids,
          maxPeakDbfs: segment.peakDbfs,
          start: segment.start,
          end: segment.end,
        });
      } else {
        existing.maxPeakDbfs = Math.max(existing.maxPeakDbfs, segment.peakDbfs);
        existing.start = Math.min(existing.start, segment.start);
        existing.end = Math.max(existing.end, segment.end);
      }
    }
  }

  const averagePower = totalDuration > EPSILON ? integratedEnergy / totalDuration : 0;
  const integratedLufs = averagePower > 0 ? 10 * Math.log10(averagePower) : null;

  const findings = [];
  const ceiling = model.truePeakCeilingDb;

  // 1) 구간 겹침 합산 피크 초과 (차단)
  for (const group of overlapGroups.values()) {
    if (group.maxPeakDbfs > ceiling + EPSILON) {
      findings.push(
        finding(
          "block",
          "OVERLAP_PEAK_EXCEEDED",
          `겹침 구간의 합산 피크 추정값 ${round(group.maxPeakDbfs, 2)} dBFS가 트루피크 상한 ${ceiling} dBFS를 초과했습니다. (${group.ids.join(", ")})`,
          group.ids,
          {
            start: round(group.start, 3),
            end: round(group.end, 3),
            details: {
              combinedPeakDbfs: round(group.maxPeakDbfs, 2),
              truePeakCeilingDb: ceiling,
            },
          },
        ),
      );
    }
  }

  // 2) 전체 트루피크 상한 초과 (차단)
  if (maxPeakDbfs !== null && maxPeakDbfs > ceiling + EPSILON) {
    findings.push(
      finding(
        "block",
        "TRUE_PEAK_EXCEEDED",
        `최대 피크 추정값 ${round(maxPeakDbfs, 2)} dBFS가 트루피크 상한 ${ceiling} dBFS를 초과했습니다. (${maxPeakSegment.activeClipIds.join(", ")})`,
        [...maxPeakSegment.activeClipIds],
        {
          start: round(maxPeakSegment.start, 3),
          end: round(maxPeakSegment.end, 3),
          details: {
            maxPeakDbfs: round(maxPeakDbfs, 2),
            truePeakCeilingDb: ceiling,
          },
        },
      ),
    );
  }

  // 3) 목표 라우드니스 편차 초과 (차단)
  const toleranceLu = model.rules.lufsToleranceLu;
  const deviationLu =
    integratedLufs === null ? null : Math.abs(integratedLufs - model.targetLufs);
  if (
    integratedLufs === null ||
    (deviationLu !== null && deviationLu > toleranceLu + EPSILON)
  ) {
    findings.push(
      finding(
        "block",
        "LOUDNESS_DEVIATION",
        integratedLufs === null
          ? `추정 라우드니스를 계산할 수 없습니다. (목표 ${model.targetLufs} LUFS)`
          : `추정 라우드니스 ${round(integratedLufs, 2)} LUFS가 목표 ${model.targetLufs} LUFS에서 ${round(deviationLu, 2)} LU 벗어났습니다. (허용 ${toleranceLu} LU)`,
        model.clips.map((clip) => clip.id),
        {
          details: {
            integratedLufs: round(integratedLufs, 2),
            targetLufs: model.targetLufs,
            deviationLu: round(deviationLu, 2),
            toleranceLu,
          },
        },
      ),
    );
  }

  // 4) 페이드 겹침/역전 (차단)
  findings.push(...checkFades(model));

  // 5) 대사 구간 음악 덕킹 미적용 (경고)
  findings.push(...checkDuckingMissing(model));

  // 6) 무음 구간 과다 (경고)
  findings.push(...checkSilenceGaps(model, model.rules.silenceThresholdSec));

  // 7) 게인 급변 (경고)
  findings.push(...checkGainJumps(model, model.rules.gainJumpThresholdDb));

  // 8) 샘플레이트/채널 불일치 (경고)
  findings.push(...checkFormatMismatch(model));

  sortFindings(findings);

  const blockCount = findings.filter((item) => item.severity === "block").length;
  const warnCount = findings.filter((item) => item.severity === "warn").length;
  const status = blockCount > 0 ? "blocked" : warnCount > 0 ? "caution" : "ok";
  const verdict = STATUS_LABELS[status];

  const duckingApplied = duckIntervals
    .filter((interval) => interval.amountDb < -EPSILON)
    .map((interval) => ({
      ruleId: interval.ruleId,
      musicClipId: interval.musicClipId,
      dialogueClipId: interval.dialogueClipId,
      amountDb: interval.amountDb,
      start: round(interval.start, 3),
      end: round(interval.end, 3),
      durationSec: round(interval.duration, 3),
      attackSec: interval.attackSec,
      releaseSec: interval.releaseSec,
    }));

  const trackCounts = { dialogue: 0, music: 0, effect: 0 };
  for (const clip of model.clips) trackCounts[clip.track] += 1;

  return {
    schemaVersion: SCHEMA_VERSION,
    project: model.project,
    status,
    verdict,
    summary: {
      clipCount: model.clips.length,
      trackCounts,
      durationSec: round(totalDuration, 3),
      targetLufs: model.targetLufs,
      integratedLufs: round(integratedLufs, 2),
      loudnessDeviationLu: round(deviationLu, 2),
      maxPeakDbfs: round(maxPeakDbfs, 2),
      truePeakCeilingDb: ceiling,
      blockCount,
      warnCount,
      duckingAppliedCount: duckingApplied.length,
      segmentCount: segments.length,
    },
    findings,
    segments: segments.map((segment) => ({
      index: segment.index,
      start: round(segment.start, 3),
      end: round(segment.end, 3),
      durationSec: round(segment.duration, 3),
      activeClipIds: segment.activeClipIds,
      duckedClipIds: segment.duckedClipIds,
      peakDbfs: round(segment.peakDbfs, 2),
      estimatedLufs: round(segment.estimatedLufs, 2),
    })),
    duckingApplied,
  };
}

/**
 * 합성 타임라인 메타데이터를 검사해 판정, 구간 요약, 덕킹 적용 목록을 반환한다.
 * @param {any} input
 */
export function analyzeMix(input) {
  assertValidInput(input);
  const model = normalizeInput(input);
  return analyzeModel(model);
}

// ---------------------------------------------------------------------------
// report
// ---------------------------------------------------------------------------

function formatNumber(value, digits = 2) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "-";
  return value.toFixed(digits);
}

function escapeCell(value) {
  return String(value ?? "")
    .replaceAll("\\", "\\\\")
    .replaceAll("|", "\\|")
    .replaceAll("\r", " ")
    .replaceAll("\n", " ");
}

/**
 * 검사 결과를 JSON 문자열로 직렬화한다.
 * @param {any} result
 */
export function toJSON(result) {
  return `${JSON.stringify(result, null, 2)}\n`;
}

/**
 * 검사 결과를 한국어 마크다운 리포트로 변환한다.
 * @param {any} result
 */
export function toMarkdown(result) {
  const { summary, project } = result;
  const lines = [];

  lines.push("# 몬타컷 오디오 믹스 검사 리포트");
  lines.push("");
  if (project?.name || project?.id) {
    const projectLabel = project.name ?? project.id;
    lines.push(`- 프로젝트: ${projectLabel}${project.id && project.name ? ` (${project.id})` : ""}`);
  } else {
    lines.push("- 프로젝트: (이름 없음)");
  }
  lines.push(`- 판정: **${result.verdict}**`);
  lines.push(`- 클립 수: ${summary.clipCount} (대사 ${summary.trackCounts.dialogue}, 음악 ${summary.trackCounts.music}, 효과 ${summary.trackCounts.effect})`);
  lines.push(`- 전체 길이: ${formatNumber(summary.durationSec, 3)}s`);
  lines.push(
    `- 추정 라우드니스: ${formatNumber(summary.integratedLufs)} LUFS (목표 ${formatNumber(summary.targetLufs)} LUFS, 편차 ${formatNumber(summary.loudnessDeviationLu)} LU)`,
  );
  lines.push(
    `- 최대 피크: ${formatNumber(summary.maxPeakDbfs)} dBFS (트루피크 상한 ${formatNumber(summary.truePeakCeilingDb)} dBFS)`,
  );
  lines.push(`- 차단 ${summary.blockCount}건, 경고 ${summary.warnCount}건`);
  lines.push("");

  lines.push("## 규칙 판정");
  lines.push("");
  if (result.findings.length === 0) {
    lines.push("판정된 규칙이 없습니다.");
  } else {
    lines.push("| 심각도 | 코드 | 관련 ID | 구간(s) | 메시지 |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const item of result.findings) {
      const severity = item.severity === "block" ? "차단" : "경고";
      const range =
        item.start !== undefined && item.end !== undefined
          ? `${formatNumber(item.start, 3)} ~ ${formatNumber(item.end, 3)}`
          : "-";
      lines.push(
        `| ${severity} | ${escapeCell(item.code)} | ${escapeCell(item.ids.join(", "))} | ${range} | ${escapeCell(item.message)} |`,
      );
    }
  }
  lines.push("");

  lines.push("## 구간별 피크·추정 라우드니스");
  lines.push("");
  if (result.segments.length === 0) {
    lines.push("계산된 구간이 없습니다.");
  } else {
    lines.push("| # | 시작(s) | 종료(s) | 활성 클립 | 피크(dBFS) | 추정 LUFS |");
    lines.push("| --- | --- | --- | --- | --- | --- |");
    for (const segment of result.segments) {
      lines.push(
        `| ${segment.index} | ${formatNumber(segment.start, 3)} | ${formatNumber(segment.end, 3)} | ${escapeCell(segment.activeClipIds.join(", ") || "-")} | ${formatNumber(segment.peakDbfs)} | ${formatNumber(segment.estimatedLufs)} |`,
      );
    }
  }
  lines.push("");

  lines.push("## 덕킹 적용 목록");
  lines.push("");
  if (result.duckingApplied.length === 0) {
    lines.push("적용된 덕킹이 없습니다.");
  } else {
    lines.push("| 규칙 ID | 음악 클립 | 대사 클립 | 감쇠(dB) | 시작(s) | 종료(s) | 길이(s) |");
    lines.push("| --- | --- | --- | --- | --- | --- | --- |");
    for (const item of result.duckingApplied) {
      lines.push(
        `| ${escapeCell(item.ruleId)} | ${escapeCell(item.musicClipId)} | ${escapeCell(item.dialogueClipId)} | ${formatNumber(item.amountDb)} | ${formatNumber(item.start, 3)} | ${formatNumber(item.end, 3)} | ${formatNumber(item.durationSec, 3)} |`,
      );
    }
  }
  lines.push("");

  return `${lines.join("\n")}`;
}

// ---------------------------------------------------------------------------
// cli
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  let format = "markdown";
  let file = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--format" || arg === "-f") {
      format = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--format=")) {
      format = arg.slice("--format=".length);
    } else if (!arg.startsWith("-") && file === null) {
      file = arg;
    }
  }
  return { file, format };
}

async function runCli(argv) {
  const { file, format } = parseArgs(argv);

  if (!file || !["markdown", "json"].includes(format)) {
    console.error("사용법: node scripts/audio/mix-plan.mjs <input.json> [--format markdown|json]");
    process.exit(2);
  }

  try {
    const raw = await readFile(file, "utf8");
    let input;
    try {
      input = JSON.parse(raw);
    } catch (error) {
      console.error(`JSON 파싱 실패: ${error.message}`);
      process.exit(1);
    }
    const result = analyzeMix(input);
    process.stdout.write(format === "json" ? toJSON(result) : toMarkdown(result));
  } catch (error) {
    if (error instanceof ValidationError) {
      console.error("입력 검증 오류:");
      for (const item of error.errors) {
        console.error(`- ${item.path ? `${item.path}: ` : ""}${item.message}`);
      }
      process.exit(1);
    }
    console.error(error?.message ?? String(error));
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runCli(process.argv.slice(2));
}
