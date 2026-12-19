// 몬타컷 클립 속도 변경 시 오디오 피치 보존 계획 정합 검사기 (의존성 없는 순수 모듈)

export const DEFAULT_POLICY = Object.freeze({
  minSpeed: 0.5,
  maxSpeed: 2.0,
  extremeSpeedThreshold: 1.75,
  lengthToleranceSec: 0.001,
});

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function fail(code, message) {
  return { level: '오류', code, message };
}
function warn(code, message) {
  return { level: '경고', code, message };
}

export function validateInput(input) {
  const issues = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { issues: [fail('빈_입력', '입력이 비어 있거나 객체가 아닙니다.')] };
  }
  const { clip, speed, preservePitch, policy } = input;
  if (!clip || typeof clip !== 'object' || Array.isArray(clip)) {
    issues.push(fail('클립_누락', '클립 정보가 없습니다.'));
  } else {
    if (!isNum(clip.durationSec) || clip.durationSec <= 0) {
      issues.push(fail('클립_길이_오류', '클립 원본 길이는 0보다 큰 숫자여야 합니다.'));
    }
    if (!isNum(clip.sampleRate) || clip.sampleRate <= 0) {
      issues.push(fail('샘플레이트_오류', '샘플레이트는 0보다 큰 숫자여야 합니다.'));
    }
    if (!Number.isInteger(clip.channels) || clip.channels <= 0) {
      issues.push(fail('채널_오류', '채널 수는 1 이상의 정수여야 합니다.'));
    }
    if (clip.outputDurationSec !== undefined && (!isNum(clip.outputDurationSec) || clip.outputDurationSec < 0)) {
      issues.push(fail('측정_길이_오류', '측정 출력 길이는 0 이상의 숫자여야 합니다.'));
    }
  }
  if (!isNum(speed) || speed <= 0) {
    issues.push(fail('배율_오류', '속도 배율은 0보다 큰 숫자여야 합니다.'));
  }
  if (typeof preservePitch !== 'boolean') {
    issues.push(fail('피치보존_설정_오류', '피치 보존 여부는 true/false여야 합니다.'));
  }
  if (policy !== undefined) {
    if (!policy || typeof policy !== 'object' || Array.isArray(policy)) {
      issues.push(fail('정책_설정_오류', '정책은 객체여야 합니다.'));
    } else {
      const p = { ...DEFAULT_POLICY, ...policy };
      if (!isNum(p.minSpeed) || !isNum(p.maxSpeed) || p.minSpeed <= 0 || p.minSpeed > p.maxSpeed) {
        issues.push(fail('정책_설정_오류', '허용 배율 범위가 올바르지 않습니다.'));
      }
      if (!isNum(p.extremeSpeedThreshold) || p.extremeSpeedThreshold < 1) {
        issues.push(fail('정책_설정_오류', '극단 배율 임계값은 1 이상이어야 합니다.'));
      }
      if (!isNum(p.lengthToleranceSec) || p.lengthToleranceSec < 0) {
        issues.push(fail('정책_설정_오류', '출력 길이 허용 오차는 0 이상이어야 합니다.'));
      }
    }
  }
  return { issues };
}

export function checkPitchPlan(input) {
  const { issues } = validateInput(input);
  const base = {
    speed: input && isNum(input.speed) ? input.speed : null,
    preservePitch: input && typeof input.preservePitch === 'boolean' ? input.preservePitch : null,
    outputDurationSec: null,
    outputSamples: null,
    pitchShiftSemitones: null,
  };
  if (issues.length > 0) {
    return finalize({ ...base, issues });
  }

  const { clip, speed, preservePitch } = input;
  const p = { ...DEFAULT_POLICY, ...(input.policy || {}) };

  if (speed < p.minSpeed || speed > p.maxSpeed) {
    issues.push(fail('배율_범위_초과', `배율 ${speed}이(가) 허용 범위 ${p.minSpeed}~${p.maxSpeed} 밖입니다.`));
  }

  const outputDurationSec = clip.durationSec / speed;
  const pitchShiftSemitones = preservePitch ? 0 : 12 * Math.log2(speed);

  // durationSec / speed 가 유한 범위를 넘으면(예: 아주 작은 배율) NaN 오차 비교로
  // 잘못 통과하지 않도록 명시적 오류로 처리한다.
  if (!isNum(outputDurationSec)) {
    issues.push(fail('출력_길이_오류', '계산된 출력 길이가 유한한 숫자가 아닙니다.'));
    return finalize({ ...base, pitchShiftSemitones, issues });
  }

  const outputSamples = Math.max(1, Math.round(outputDurationSec * clip.sampleRate));
  const quantizedSec = outputSamples / clip.sampleRate;
  const expectedSec = clip.outputDurationSec !== undefined ? clip.outputDurationSec : quantizedSec;
  const lengthErrorSec = Math.abs(expectedSec - outputDurationSec);

  if (lengthErrorSec > p.lengthToleranceSec) {
    issues.push(fail(
      '출력_길이_오차_초과',
      `출력 길이 오차 ${lengthErrorSec.toFixed(6)}초가 허용 오차 ${p.lengthToleranceSec}초를 넘습니다.`,
    ));
  }

  const extreme = speed >= p.extremeSpeedThreshold || speed <= 1 / p.extremeSpeedThreshold;
  if (extreme) {
    issues.push(warn('극단_배율', `배율 ${speed}이(가) 극단 배율 임계값 ${p.extremeSpeedThreshold}에 해당합니다.`));
  }

  if (preservePitch && speed === 1) {
    issues.push(warn('불필요_피치보존', '배율이 1.0이므로 피치 보존 처리가 불필요합니다.'));
  }

  return finalize({
    ...base,
    outputDurationSec,
    outputSamples,
    lengthErrorSec,
    pitchShiftSemitones,
    issues,
  });
}

function finalize(result) {
  const hasError = result.issues.some((i) => i.level === '오류');
  const hasWarning = result.issues.some((i) => i.level === '경고');
  return {
    ...result,
    status: hasError ? '오류' : hasWarning ? '경고' : '통과',
    ok: !hasError,
    reasonCodes: result.issues.map((i) => i.code),
  };
}

export const SYNTHETIC_SAMPLES = Object.freeze([
  {
    name: '정상',
    input: {
      clip: { durationSec: 10, sampleRate: 48000, channels: 2 },
      speed: 1.25,
      preservePitch: true,
      policy: { minSpeed: 0.5, maxSpeed: 2, extremeSpeedThreshold: 1.75, lengthToleranceSec: 0.001 },
    },
  },
  {
    name: '경계값_허용최소',
    input: {
      clip: { durationSec: 8, sampleRate: 44100, channels: 1 },
      speed: 0.5,
      preservePitch: true,
      policy: { minSpeed: 0.5, maxSpeed: 2, extremeSpeedThreshold: 2.5, lengthToleranceSec: 0.001 },
    },
  },
  {
    name: '극단_배율',
    input: {
      clip: { durationSec: 4, sampleRate: 48000, channels: 2 },
      speed: 1.8,
      preservePitch: true,
      policy: { minSpeed: 0.5, maxSpeed: 2, extremeSpeedThreshold: 1.75, lengthToleranceSec: 0.001 },
    },
  },
  {
    name: '범위_밖',
    input: {
      clip: { durationSec: 5, sampleRate: 48000, channels: 2 },
      speed: 3.0,
      preservePitch: true,
      policy: { minSpeed: 0.5, maxSpeed: 2, extremeSpeedThreshold: 1.75, lengthToleranceSec: 0.001 },
    },
  },
  {
    name: '보존_꺼짐',
    input: {
      clip: { durationSec: 6, sampleRate: 48000, channels: 2 },
      speed: 1.5,
      preservePitch: false,
      policy: { minSpeed: 0.5, maxSpeed: 2, extremeSpeedThreshold: 1.75, lengthToleranceSec: 0.001 },
    },
  },
  {
    name: '보존_켜짐_배율1',
    input: {
      clip: { durationSec: 3, sampleRate: 48000, channels: 1 },
      speed: 1.0,
      preservePitch: true,
      policy: { minSpeed: 0.5, maxSpeed: 2, extremeSpeedThreshold: 1.75, lengthToleranceSec: 0.001 },
    },
  },
  {
    name: '빈_입력',
    input: {},
  },
]);

export function runSamples() {
  return SYNTHETIC_SAMPLES.map((s) => ({ name: s.name, result: checkPitchPlan(s.input) }));
}

import { pathToFileURL } from 'node:url';
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(runSamples(), null, 2));
}
