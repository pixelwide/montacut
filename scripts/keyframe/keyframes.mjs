/**
 * 키프레임 정렬·중복 병합·보간·클램프·외삽 평가.
 *
 * 규칙:
 * - 키프레임은 시각 오름차순으로 안정 정렬한다.
 * - 같은 시각의 중복 키는 기본적으로 "뒤에 입력된 키 우선"으로 병합하고 경고한다.
 * - allowDuplicateKeys: false 이면 같은 시각 중복을 키 간격 0 오류(ZERO_INTERVAL)로 거부한다.
 * - 각 키의 easing은 그 키에서 다음 키까지의 구간에 적용된다.
 * - 첫 키 이전과 마지막 키 이후는 첫/마지막 키 값을 hold로 고정하고 외삽 경고를 남긴다.
 * - 허용 범위(range)가 있으면 계산값을 범위로 클램프하고 경고한다.
 */

import { KeyframeError, isFiniteNumber } from './errors.mjs';
import { normalizeEasing, easeProgress, describeEasing } from './easing.mjs';

/**
 * 허용 범위를 검증·정규화한다.
 * @param {unknown} range
 * @returns {{ min: number, max: number } | null}
 */
export function normalizeRange(range) {
  if (range === undefined || range === null) return null;
  if (typeof range !== 'object' || Array.isArray(range)) {
    throw new KeyframeError(
      'INVALID_RANGE',
      '허용 범위는 { min, max } 객체여야 합니다.',
    );
  }
  const { min, max } = range;
  if (!isFiniteNumber(min) || !isFiniteNumber(max)) {
    throw new KeyframeError(
      'INVALID_RANGE',
      '허용 범위의 min과 max는 유한한 숫자여야 합니다.',
      { min: String(min), max: String(max) },
    );
  }
  if (min > max) {
    throw new KeyframeError(
      'INVALID_RANGE',
      '허용 범위의 min은 max보다 작거나 같아야 합니다.',
      { min, max },
    );
  }
  return { min, max };
}

/**
 * 키프레임 목록을 검증하고 정렬·중복 병합한다.
 *
 * @param {unknown} keyframes
 * @param {{ allowDuplicateKeys?: boolean }} [options]
 * @returns {{ keys: Array<Record<string, unknown>>, warnings: Array<Record<string, unknown>> }}
 */
export function normalizeKeyframes(keyframes, options = {}) {
  if (!Array.isArray(keyframes) || keyframes.length === 0) {
    throw new KeyframeError(
      'EMPTY_KEYFRAMES',
      '키프레임 목록은 최소 1개 이상의 배열이어야 합니다.',
    );
  }

  const allowDuplicateKeys = options.allowDuplicateKeys !== false;
  const warnings = [];

  const entries = keyframes.map((keyframe, index) => {
    if (!keyframe || typeof keyframe !== 'object' || Array.isArray(keyframe)) {
      throw new KeyframeError(
        'INVALID_KEYFRAME',
        `키프레임[${index}]은 { time, value, easing? } 객체여야 합니다.`,
        { keyIndex: index },
      );
    }
    if (!('time' in keyframe) || !('value' in keyframe)) {
      throw new KeyframeError(
        'INVALID_KEYFRAME',
        `키프레임[${index}]에 time 또는 value가 없습니다.`,
        { keyIndex: index },
      );
    }

    const { time, value } = keyframe;
    if (!isFiniteNumber(time)) {
      throw new KeyframeError(
        'NAN_INPUT',
        `키프레임[${index}]의 시각이 NaN이거나 유한한 숫자가 아닙니다.`,
        { keyIndex: index, value: String(time) },
      );
    }
    if (time < 0) {
      throw new KeyframeError(
        'NEGATIVE_TIME',
        `키프레임[${index}]의 시각은 0 이상이어야 합니다: ${time}`,
        { keyIndex: index, time },
      );
    }
    if (!isFiniteNumber(value)) {
      throw new KeyframeError(
        'NAN_INPUT',
        `키프레임[${index}]의 값이 NaN이거나 유한한 숫자가 아닙니다.`,
        { keyIndex: index, value: String(value) },
      );
    }

    const { easing, warning } = normalizeEasing(keyframe.easing, {
      keyIndex: index,
      keyTime: time,
    });
    if (warning) {
      warnings.push(warning);
    }

    return {
      time,
      value,
      easing,
      sourceIndex: index,
    };
  });

  // 시각 오름차순, 같은 시각이면 원본 인덱스 오름차순으로 안정 정렬.
  entries.sort((a, b) => a.time - b.time || a.sourceIndex - b.sourceIndex);

  const keys = [];
  let cursor = 0;
  while (cursor < entries.length) {
    let end = cursor + 1;
    while (end < entries.length && entries[end].time === entries[cursor].time) {
      end += 1;
    }
    const group = entries.slice(cursor, end);
    if (group.length > 1) {
      if (!allowDuplicateKeys) {
        throw new KeyframeError(
          'ZERO_INTERVAL',
          `같은 시각(${group[0].time}초)에 키프레임이 중복되어 키 간격이 0입니다.`,
          {
            time: group[0].time,
            sourceIndexes: group.map((entry) => entry.sourceIndex),
          },
        );
      }
      const kept = group[group.length - 1];
      keys.push(kept);
      warnings.push({
        code: 'DUPLICATE_KEY_TIME',
        message: '같은 시각에 중복된 키프레임이 있어 뒤에 입력된 키를 우선 적용했습니다.',
        time: kept.time,
        keptSourceIndex: kept.sourceIndex,
        droppedSourceIndexes: group.slice(0, -1).map((entry) => entry.sourceIndex),
      });
    } else {
      keys.push(group[0]);
    }
    cursor = end;
  }

  return { keys, warnings };
}

/**
 * 샘플 시각 목록을 검증한다.
 * @param {unknown} sampleTimes
 * @returns {number[]}
 */
export function normalizeSampleTimes(sampleTimes) {
  if (!Array.isArray(sampleTimes)) {
    throw new KeyframeError(
      'INVALID_SAMPLES',
      '샘플 시각 목록은 숫자 배열이어야 합니다.',
    );
  }
  return sampleTimes.map((time, sampleIndex) => {
    if (!isFiniteNumber(time)) {
      throw new KeyframeError(
        'NAN_INPUT',
        `샘플 시각[${sampleIndex}]이 NaN이거나 유한한 숫자가 아닙니다.`,
        { sampleIndex, value: String(time) },
      );
    }
    if (time < 0) {
      throw new KeyframeError(
        'NEGATIVE_TIME',
        `샘플 시각[${sampleIndex}]은 0 이상이어야 합니다: ${time}`,
        { sampleIndex, time },
      );
    }
    return time;
  });
}

function makeSampleWarning(warning, sampleIndex, time) {
  return { ...warning, sampleIndex, time };
}

/**
 * 키프레임 목록과 샘플 시각 목록으로 샘플별 값을 계산한다.
 *
 * @param {unknown} keyframes
 * @param {unknown} sampleTimes
 * @param {{
 *   range?: { min: number, max: number } | null,
 *   property?: string | null,
 *   allowDuplicateKeys?: boolean
 * }} [options]
 * @returns {Record<string, unknown>}
 */
export function sampleKeyframes(keyframes, sampleTimes, options = {}) {
  const range = normalizeRange(options.range);
  const property = options.property ?? null;
  const { keys, warnings: keyWarnings } = normalizeKeyframes(keyframes, options);
  const times = normalizeSampleTimes(sampleTimes);

  const warnings = keyWarnings.map((warning) => ({ ...warning }));
  const samples = [];
  let clampedCount = 0;
  let extrapolatedCount = 0;

  for (let sampleIndex = 0; sampleIndex < times.length; sampleIndex += 1) {
    const time = times[sampleIndex];
    const localWarnings = [];
    let rawValue;
    let segment;
    let extrapolated = false;

    const first = keys[0];
    const last = keys[keys.length - 1];

    if (time < first.time) {
      rawValue = first.value;
      extrapolated = true;
      segment = {
        kind: 'before',
        fromTime: first.time,
        toTime: first.time,
        fromKeyIndex: first.sourceIndex,
        toKeyIndex: first.sourceIndex,
        easing: { type: 'hold' },
        progress: 0,
      };
      localWarnings.push(makeSampleWarning({
        code: 'EXTRAPOLATION_BEFORE',
        message: '첫 키프레임 이전 시각이므로 첫 키 값을 고정(hold) 적용했습니다.',
        keyTime: first.time,
      }, sampleIndex, time));
    } else if (time > last.time) {
      rawValue = last.value;
      extrapolated = true;
      segment = {
        kind: 'after',
        fromTime: last.time,
        toTime: last.time,
        fromKeyIndex: last.sourceIndex,
        toKeyIndex: last.sourceIndex,
        easing: { type: 'hold' },
        progress: 0,
      };
      localWarnings.push(makeSampleWarning({
        code: 'EXTRAPOLATION_AFTER',
        message: '마지막 키프레임 이후 시각이므로 마지막 키 값을 고정(hold) 적용했습니다.',
        keyTime: last.time,
      }, sampleIndex, time));
    } else {
      const exactIndex = keys.findIndex((key) => key.time === time);
      if (exactIndex !== -1) {
        const key = keys[exactIndex];
        rawValue = key.value;
        segment = {
          kind: 'key',
          fromTime: key.time,
          toTime: key.time,
          fromKeyIndex: key.sourceIndex,
          toKeyIndex: key.sourceIndex,
          easing: describeEasing(key.easing),
          progress: 0,
        };
      } else {
        let leftIndex = 0;
        while (leftIndex < keys.length - 1 && keys[leftIndex + 1].time < time) {
          leftIndex += 1;
        }
        const left = keys[leftIndex];
        const right = keys[leftIndex + 1];
        const duration = right.time - left.time;
        if (!(duration > 0)) {
          throw new KeyframeError(
            'ZERO_INTERVAL',
            `키 간격이 0인 구간이 있습니다: ${left.time}초`,
            { time: left.time },
          );
        }
        const localTime = (time - left.time) / duration;
        const progress = left.easing.type === 'hold'
          ? 0
          : easeProgress(left.easing, localTime);
        rawValue = left.value + (right.value - left.value) * progress;
        segment = {
          kind: 'interpolate',
          fromTime: left.time,
          toTime: right.time,
          fromKeyIndex: left.sourceIndex,
          toKeyIndex: right.sourceIndex,
          easing: describeEasing(left.easing),
          progress,
          localTime,
        };
      }
    }

    let value = rawValue;
    let clamped = false;
    if (range && (rawValue < range.min || rawValue > range.max)) {
      value = Math.min(range.max, Math.max(range.min, rawValue));
      clamped = true;
      clampedCount += 1;
      localWarnings.push(makeSampleWarning({
        code: 'VALUE_CLAMPED',
        message: `계산값 ${rawValue}이(가) 허용 범위 ${range.min}~${range.max}를 벗어나 ${value}(으)로 클램프되었습니다.`,
        rawValue,
        clampedValue: value,
        min: range.min,
        max: range.max,
      }, sampleIndex, time));
    }

    if (extrapolated) {
      extrapolatedCount += 1;
    }

    warnings.push(...localWarnings);
    samples.push({
      index: sampleIndex,
      time,
      value,
      rawValue,
      clamped,
      extrapolated,
      segment,
      warnings: localWarnings,
    });
  }

  return {
    property,
    range,
    keys: keys.map((key) => ({
      time: key.time,
      value: key.value,
      easing: describeEasing(key.easing),
      sourceIndex: key.sourceIndex,
    })),
    samples,
    warnings,
    summary: {
      keyCount: keys.length,
      sampleCount: samples.length,
      warningCount: warnings.length,
      clampedCount,
      extrapolatedCount,
      duplicateKeyCount: warnings.filter((warning) => warning.code === 'DUPLICATE_KEY_TIME').length,
    },
  };
}

/**
 * 케이스 객체({ keyframes, sampleTimes, range, property, allowDuplicateKeys })를 평가한다.
 * sampleTimes 대신 samples 키도 허용한다.
 *
 * @param {Record<string, unknown>} input
 * @returns {Record<string, unknown>}
 */
export function evaluateCase(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new KeyframeError(
      'INVALID_INPUT',
      '평가 입력은 { keyframes, sampleTimes, range?, property? } 객체여야 합니다.',
    );
  }
  const sampleTimes = input.sampleTimes ?? input.samples;
  return sampleKeyframes(input.keyframes, sampleTimes, {
    range: input.range,
    property: input.property,
    allowDuplicateKeys: input.allowDuplicateKeys,
  });
}
