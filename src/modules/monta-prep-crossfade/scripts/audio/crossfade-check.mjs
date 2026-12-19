// Pure crossfade curve / equal-power / region / gain-range checker.
// 본체 통합 준비본: 원본 ~/cb-work/montacut-audio-crossfade-curve-20261217/src/crossfade-check.mjs
// 판정 로직과 임계값은 원본과 동일하게 유지하고, 버그 수정 내역은 INTEGRATION.md 참고.
// No I/O, no network, no mutation of inputs.

export const DEFAULT_OPTIONS = Object.freeze({
  equalPowerWarnTolerance: 0.005,
  equalPowerErrorTolerance: 0.02,
  gainMin: 0,
  gainMax: 1,
  gainTolerance: 1e-9,
  endpointTolerance: 0.02,
  regionToleranceSec: 1e-9,
});

export const CODES = Object.freeze({
  // plan level
  INVALID_PLAN: 'INVALID_PLAN',
  INVALID_SAMPLE_RATE: 'INVALID_SAMPLE_RATE',
  INVALID_CLIPS: 'INVALID_CLIPS',
  INVALID_CLIP: 'INVALID_CLIP',
  DUPLICATE_CLIP_ID: 'DUPLICATE_CLIP_ID',
  INVALID_CROSSFADES: 'INVALID_CROSSFADES',
  NO_CROSSFADES: 'NO_CROSSFADES',
  DUPLICATE_CROSSFADE_ID: 'DUPLICATE_CROSSFADE_ID',
  // item level
  INVALID_ID: 'INVALID_ID',
  UNKNOWN_CLIP: 'UNKNOWN_CLIP',
  SAME_CLIP: 'SAME_CLIP',
  INVALID_REGION: 'INVALID_REGION',
  INVALID_DURATION: 'INVALID_DURATION',
  CURVE_MISSING: 'CURVE_MISSING',
  CURVE_EMPTY: 'CURVE_EMPTY',
  CURVE_NON_FINITE: 'CURVE_NON_FINITE',
  CURVE_LENGTH_MISMATCH: 'CURVE_LENGTH_MISMATCH',
  CURVE_DURATION_MISMATCH: 'CURVE_DURATION_MISMATCH',
  CLIPS_NOT_OVERLAPPING: 'CLIPS_NOT_OVERLAPPING',
  OVERLAP_OUT_OF_CLIP: 'OVERLAP_OUT_OF_CLIP',
  CROSSFADE_REGION_OVERLAP: 'CROSSFADE_REGION_OVERLAP',
  INVALID_GAIN: 'INVALID_GAIN',
  GAIN_OUT_OF_RANGE: 'GAIN_OUT_OF_RANGE',
  EQUAL_POWER_EXCEEDED: 'EQUAL_POWER_EXCEEDED',
  EQUAL_POWER_DRIFT: 'EQUAL_POWER_DRIFT',
  FADE_ENDPOINT_OFF: 'FADE_ENDPOINT_OFF',
});

/**
 * Generate a synthetic fade-in / fade-out curve pair.
 * fadeIn rises 0 -> 1 (incoming clip), fadeOut falls 1 -> 0 (outgoing clip).
 * @param {'equalPower'|'linear'|'smoothstep'} type
 * @param {number} sampleCount
 * @returns {{fadeIn: number[], fadeOut: number[]}}
 */
export function generateCurvePair(type, sampleCount) {
  if (!Number.isInteger(sampleCount) || sampleCount <= 0) {
    throw new RangeError('sampleCount must be a positive integer');
  }
  const fadeIn = new Array(sampleCount);
  const fadeOut = new Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const t = sampleCount === 1 ? 0.5 : i / (sampleCount - 1);
    let a;
    let b;
    switch (type) {
      case 'equalPower':
        a = Math.sin((t * Math.PI) / 2);
        b = Math.cos((t * Math.PI) / 2);
        break;
      case 'linear':
        a = t;
        b = 1 - t;
        break;
      case 'smoothstep': {
        const s = t * t * (3 - 2 * t);
        a = s;
        b = 1 - s;
        break;
      }
      default:
        throw new RangeError(`unknown curve type: ${String(type)}`);
    }
    fadeIn[i] = a;
    fadeOut[i] = b;
  }
  return { fadeIn, fadeOut };
}

/**
 * Build a synthetic plan with one crossfade per entry.
 * Clips are placed so each crossfade region sits inside the overlap of its two clips.
 * @param {Array<{id: string, sampleCount: number, type?: string, startSec?: number, durationSec?: number, gainIn?: number, gainOut?: number}>} specs
 * @param {{sampleRate?: number}} [planOptions]
 */
export function buildSyntheticPlan(specs, planOptions = {}) {
  const sampleRate = planOptions.sampleRate ?? 1000;
  const clips = [];
  const crossfades = [];
  specs.forEach((spec, index) => {
    const type = spec.type ?? 'equalPower';
    const startSec = spec.startSec ?? index * 2;
    const durationSec = spec.durationSec ?? spec.sampleCount / sampleRate;
    const { fadeIn, fadeOut } = generateCurvePair(type, spec.sampleCount);
    const fromId = `${spec.id}-from`;
    const toId = `${spec.id}-to`;
    clips.push({ id: fromId, startSec: 0, durationSec: startSec + durationSec });
    clips.push({ id: toId, startSec: startSec, durationSec: durationSec });
    const crossfade = {
      id: spec.id,
      fromClipId: fromId,
      toClipId: toId,
      startSec,
      durationSec,
      curveIn: fadeIn,
      curveOut: fadeOut,
    };
    if (spec.gainIn !== undefined) crossfade.gainIn = spec.gainIn;
    if (spec.gainOut !== undefined) crossfade.gainOut = spec.gainOut;
    crossfades.push(crossfade);
  });
  return { sampleRate, clips, crossfades };
}

function isFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function makeFinding(severity, code, message, details = {}) {
  return { severity, code, message, details };
}

/**
 * Check a crossfade plan.
 * @param {object} plan
 * @param {object} [options]
 * @returns {{ok: boolean, errorCount: number, warningCount: number, summary: object, planFindings: object[], items: object[], findings: object[]}}
 */
export function checkCrossfadePlan(plan, options = {}) {
  // undefined 옵션 값이 기본값을 덮어쓰지 않도록 정의된 항목만 병합합니다.
  const opts = { ...DEFAULT_OPTIONS };
  if (options !== null && typeof options === 'object' && !Array.isArray(options)) {
    for (const [key, value] of Object.entries(options)) {
      if (value !== undefined) opts[key] = value;
    }
  }
  const planFindings = [];
  const items = [];

  const addPlan = (severity, code, message, details = {}) => {
    planFindings.push(makeFinding(severity, code, message, details));
  };

  if (plan === null || typeof plan !== 'object' || Array.isArray(plan)) {
    addPlan('error', CODES.INVALID_PLAN, 'plan must be an object');
    return finalize(planFindings, items, { crossfadeCount: 0, clipCount: 0 });
  }

  const sampleRateValid = isFiniteNumber(plan.sampleRate) && plan.sampleRate > 0;
  if (!sampleRateValid) {
    addPlan(
      'error',
      CODES.INVALID_SAMPLE_RATE,
      'sampleRate must be a positive finite number',
      { sampleRate: plan.sampleRate },
    );
  }

  // --- clips ---
  const clipMap = new Map();
  let clipCount = 0;
  if (!Array.isArray(plan.clips)) {
    addPlan('error', CODES.INVALID_CLIPS, 'clips must be an array');
  } else {
    clipCount = plan.clips.length;
    plan.clips.forEach((clip, index) => {
      if (clip === null || typeof clip !== 'object' || Array.isArray(clip)) {
        addPlan('error', CODES.INVALID_CLIP, `clip[${index}] must be an object`, { index });
        return;
      }
      const idValid = typeof clip.id === 'string' && clip.id.length > 0;
      const boundsValid =
        isFiniteNumber(clip.startSec) &&
        clip.startSec >= 0 &&
        isFiniteNumber(clip.durationSec) &&
        clip.durationSec > 0;
      if (!idValid || !boundsValid) {
        addPlan(
          'error',
          CODES.INVALID_CLIP,
          `clip[${index}] needs a non-empty id and finite startSec >= 0 / durationSec > 0`,
          { index, id: clip.id, startSec: clip.startSec, durationSec: clip.durationSec },
        );
        return;
      }
      if (clipMap.has(clip.id)) {
        addPlan('error', CODES.DUPLICATE_CLIP_ID, `duplicate clip id: ${clip.id}`, {
          clipId: clip.id,
        });
        return;
      }
      clipMap.set(clip.id, {
        id: clip.id,
        startSec: clip.startSec,
        endSec: clip.startSec + clip.durationSec,
      });
    });
  }

  // --- crossfades ---
  const crossfades = Array.isArray(plan.crossfades) ? plan.crossfades : null;
  if (crossfades === null) {
    addPlan('error', CODES.INVALID_CROSSFADES, 'crossfades must be an array');
  } else if (crossfades.length === 0) {
    addPlan('warning', CODES.NO_CROSSFADES, 'plan contains no crossfades');
  }

  const seenIds = new Set();
  const regionRecords = []; // for overlap-conflict detection

  (crossfades ?? []).forEach((xf, index) => {
    const itemId = typeof xf?.id === 'string' && xf.id.length > 0 ? xf.id : `#${index}`;
    const findings = [];
    const add = (severity, code, message, details = {}) => {
      findings.push(makeFinding(severity, code, message, details));
    };
    let itemRegion = null;
    const metrics = {
      sampleCount: null,
      expectedSampleCount: null,
      maxEqualPowerDeviation: null,
      maxEqualPowerDeviationAt: null,
      peakEffectiveGainIn: null,
      peakEffectiveGainOut: null,
      minEffectiveGainIn: null,
      minEffectiveGainOut: null,
    };

    if (xf === null || typeof xf !== 'object' || Array.isArray(xf)) {
      add('error', CODES.INVALID_PLAN, `crossfades[${index}] must be an object`, { index });
      items.push(buildItem(itemId, index, findings, metrics, null));
      return;
    }

    const idValid = typeof xf.id === 'string' && xf.id.length > 0;
    if (!idValid) {
      add('error', CODES.INVALID_ID, 'crossfade id must be a non-empty string', { index });
    } else if (seenIds.has(xf.id)) {
      add('error', CODES.DUPLICATE_CROSSFADE_ID, `duplicate crossfade id: ${xf.id}`, {
        crossfadeId: xf.id,
      });
    } else {
      seenIds.add(xf.id);
    }

    // clips
    const fromClip = typeof xf.fromClipId === 'string' ? clipMap.get(xf.fromClipId) : undefined;
    const toClip = typeof xf.toClipId === 'string' ? clipMap.get(xf.toClipId) : undefined;
    if (typeof xf.fromClipId !== 'string' || typeof xf.toClipId !== 'string') {
      add('error', CODES.UNKNOWN_CLIP, 'fromClipId and toClipId must reference known clips', {
        fromClipId: xf.fromClipId,
        toClipId: xf.toClipId,
      });
    } else {
      if (xf.fromClipId === xf.toClipId) {
        add('error', CODES.SAME_CLIP, 'fromClipId and toClipId must differ', {
          clipId: xf.fromClipId,
        });
      }
      if (!fromClip) {
        add('error', CODES.UNKNOWN_CLIP, `unknown fromClipId: ${xf.fromClipId}`, {
          clipId: xf.fromClipId,
          role: 'from',
        });
      }
      if (!toClip) {
        add('error', CODES.UNKNOWN_CLIP, `unknown toClipId: ${xf.toClipId}`, {
          clipId: xf.toClipId,
          role: 'to',
        });
      }
    }

    // region / duration
    const startValid = isFiniteNumber(xf.startSec);
    const durationValid = isFiniteNumber(xf.durationSec) && xf.durationSec > 0;
    if (!startValid || xf.startSec < 0 || !durationValid) {
      add('error', CODES.INVALID_REGION, 'startSec must be finite >= 0 and durationSec finite > 0', {
        startSec: xf.startSec,
        durationSec: xf.durationSec,
      });
    }
    const regionValid = startValid && xf.startSec >= 0 && durationValid;
    const regionStart = regionValid ? xf.startSec : null;
    const regionEnd = regionValid ? xf.startSec + xf.durationSec : null;

    let expectedSamples = null;
    if (regionValid && sampleRateValid) {
      expectedSamples = Math.round(xf.durationSec * plan.sampleRate);
      metrics.expectedSampleCount = Number.isFinite(expectedSamples) ? expectedSamples : null;
      if (!Number.isFinite(expectedSamples) || expectedSamples <= 0) {
        add('error', CODES.INVALID_DURATION, 'durationSec is shorter than one sample', {
          durationSec: xf.durationSec,
          sampleRate: plan.sampleRate,
          expectedSamples,
        });
      }
    }

    // clip overlap region checks
    if (regionValid && fromClip && toClip) {
      const interStart = Math.max(fromClip.startSec, toClip.startSec);
      const interEnd = Math.min(fromClip.endSec, toClip.endSec);
      const tol = opts.regionToleranceSec;
      if (interEnd - interStart <= tol) {
        add('error', CODES.CLIPS_NOT_OVERLAPPING, 'from and to clips have no overlapping region', {
          fromClipId: xf.fromClipId,
          toClipId: xf.toClipId,
        });
      }
      for (const [role, clip] of [
        ['from', fromClip],
        ['to', toClip],
      ]) {
        if (regionStart < clip.startSec - tol || regionEnd > clip.endSec + tol) {
          add(
            'error',
            CODES.OVERLAP_OUT_OF_CLIP,
            `crossfade region [${regionStart}, ${regionEnd}] is outside ${role} clip ${clip.id} bounds [${clip.startSec}, ${clip.endSec}]`,
            {
              role,
              clipId: clip.id,
              regionStart,
              regionEnd,
              clipStart: clip.startSec,
              clipEnd: clip.endSec,
            },
          );
        }
      }
      itemRegion = { startSec: regionStart, endSec: regionEnd };
      regionRecords.push({
        itemId,
        index,
        clipIds: [xf.fromClipId, xf.toClipId],
        start: regionStart,
        end: regionEnd,
      });
    }

    // curves
    const curveIn = xf.curveIn;
    const curveOut = xf.curveOut;
    const inIsArray = Array.isArray(curveIn);
    const outIsArray = Array.isArray(curveOut);
    if (!inIsArray) {
      add('error', CODES.CURVE_MISSING, 'curveIn must be an array of samples', { field: 'curveIn' });
    }
    if (!outIsArray) {
      add('error', CODES.CURVE_MISSING, 'curveOut must be an array of samples', { field: 'curveOut' });
    }
    if (inIsArray && curveIn.length === 0) {
      add('error', CODES.CURVE_EMPTY, 'curveIn is empty', { field: 'curveIn' });
    }
    if (outIsArray && curveOut.length === 0) {
      add('error', CODES.CURVE_EMPTY, 'curveOut is empty', { field: 'curveOut' });
    }
    if (inIsArray && curveIn.length > 0) {
      const badIndex = curveIn.findIndex((v) => !isFiniteNumber(v));
      if (badIndex >= 0) {
        add('error', CODES.CURVE_NON_FINITE, 'curveIn contains a non-finite sample', {
          field: 'curveIn',
          index: badIndex,
          value: curveIn[badIndex],
        });
      }
    }
    if (outIsArray && curveOut.length > 0) {
      const badIndex = curveOut.findIndex((v) => !isFiniteNumber(v));
      if (badIndex >= 0) {
        add('error', CODES.CURVE_NON_FINITE, 'curveOut contains a non-finite sample', {
          field: 'curveOut',
          index: badIndex,
          value: curveOut[badIndex],
        });
      }
    }
    if (inIsArray && outIsArray && curveIn.length > 0 && curveOut.length > 0) {
      if (curveIn.length !== curveOut.length) {
        add(
          'error',
          CODES.CURVE_LENGTH_MISMATCH,
          `curveIn length ${curveIn.length} differs from curveOut length ${curveOut.length}`,
          { curveInLength: curveIn.length, curveOutLength: curveOut.length },
        );
      }
      if (expectedSamples !== null && Number.isFinite(expectedSamples) && expectedSamples > 0) {
        if (curveIn.length !== expectedSamples || curveOut.length !== expectedSamples) {
          add(
            'error',
            CODES.CURVE_DURATION_MISMATCH,
            `curve lengths (${curveIn.length}/${curveOut.length}) do not match expected ${expectedSamples} samples`,
            {
              curveInLength: curveIn.length,
              curveOutLength: curveOut.length,
              expectedSamples,
              durationSec: xf.durationSec,
              sampleRate: plan.sampleRate,
            },
          );
        }
      }
    }

    // gains
    const gainIn = xf.gainIn === undefined ? 1 : xf.gainIn;
    const gainOut = xf.gainOut === undefined ? 1 : xf.gainOut;
    const gainInValid = isFiniteNumber(gainIn) && gainIn >= 0;
    const gainOutValid = isFiniteNumber(gainOut) && gainOut >= 0;
    if (!gainInValid) {
      add('error', CODES.INVALID_GAIN, 'gainIn must be a finite number >= 0', { gainIn });
    }
    if (!gainOutValid) {
      add('error', CODES.INVALID_GAIN, 'gainOut must be a finite number >= 0', { gainOut });
    }

    // paired sample checks
    const pairedCount =
      inIsArray && outIsArray ? Math.min(curveIn.length, curveOut.length) : 0;
    if (pairedCount > 0) {
      metrics.sampleCount = pairedCount;
      const gIn = gainInValid ? gainIn : 1;
      const gOut = gainOutValid ? gainOut : 1;
      const warnTol = opts.equalPowerWarnTolerance;
      const errTol = opts.equalPowerErrorTolerance;
      const gainTol = opts.gainTolerance;

      let maxDev = 0;
      let maxDevAt = 0;
      let maxDevFinite = true;
      let rangeChecked = false;
      let maxIn = -Infinity;
      let minIn = Infinity;
      let maxOut = -Infinity;
      let minOut = Infinity;
      let maxInAt = 0;
      let minInAt = 0;
      let maxOutAt = 0;
      let minOutAt = 0;

      for (let i = 0; i < pairedCount; i++) {
        const a = curveIn[i];
        const b = curveOut[i];
        if (!isFiniteNumber(a) || !isFiniteNumber(b)) {
          maxDevFinite = false;
          continue;
        }
        const dev = Math.abs(a * a + b * b - 1);
        if (dev > maxDev) {
          maxDev = dev;
          maxDevAt = i;
        }
        const ea = a * gIn;
        const eb = b * gOut;
        if (ea > maxIn) {
          maxIn = ea;
          maxInAt = i;
        }
        if (ea < minIn) {
          minIn = ea;
          minInAt = i;
        }
        if (eb > maxOut) {
          maxOut = eb;
          maxOutAt = i;
        }
        if (eb < minOut) {
          minOut = eb;
          minOutAt = i;
        }
        rangeChecked = true;
      }

      if (maxDevFinite) {
        metrics.maxEqualPowerDeviation = maxDev;
        metrics.maxEqualPowerDeviationAt = maxDevAt;
        if (maxDev > errTol) {
          add(
            'error',
            CODES.EQUAL_POWER_EXCEEDED,
            `equal-power sum deviates by ${maxDev} (> error tolerance ${errTol})`,
            { maxDeviation: maxDev, atSample: maxDevAt, tolerance: errTol },
          );
        } else if (maxDev > warnTol) {
          add(
            'warning',
            CODES.EQUAL_POWER_DRIFT,
            `equal-power sum drifts by ${maxDev} (> warning tolerance ${warnTol})`,
            { maxDeviation: maxDev, atSample: maxDevAt, tolerance: warnTol },
          );
        }
      }
      if (rangeChecked) {
        metrics.peakEffectiveGainIn = maxIn;
        metrics.minEffectiveGainIn = minIn;
        metrics.peakEffectiveGainOut = maxOut;
        metrics.minEffectiveGainOut = minOut;
        const outOfRange = [];
        if (maxIn > opts.gainMax + gainTol) {
          outOfRange.push({
            field: 'curveIn',
            kind: 'max',
            index: maxInAt,
            value: maxIn,
            limit: opts.gainMax,
          });
        }
        if (minIn < opts.gainMin - gainTol) {
          outOfRange.push({
            field: 'curveIn',
            kind: 'min',
            index: minInAt,
            value: minIn,
            limit: opts.gainMin,
          });
        }
        if (maxOut > opts.gainMax + gainTol) {
          outOfRange.push({
            field: 'curveOut',
            kind: 'max',
            index: maxOutAt,
            value: maxOut,
            limit: opts.gainMax,
          });
        }
        if (minOut < opts.gainMin - gainTol) {
          outOfRange.push({
            field: 'curveOut',
            kind: 'min',
            index: minOutAt,
            value: minOut,
            limit: opts.gainMin,
          });
        }
        for (const issue of outOfRange) {
          add(
            'error',
            CODES.GAIN_OUT_OF_RANGE,
            `${issue.field} effective gain ${issue.value} at sample ${issue.index} is outside [${opts.gainMin}, ${opts.gainMax}]`,
            issue,
          );
        }
      }

      // endpoint warning (raw curves, only when both arrays have at least 2 samples and endpoints are finite)
      if (inIsArray && outIsArray && curveIn.length >= 2 && curveOut.length >= 2) {
        const firstIn = curveIn[0];
        const lastIn = curveIn[curveIn.length - 1];
        const firstOut = curveOut[0];
        const lastOut = curveOut[curveOut.length - 1];
        const values = [firstIn, lastIn, firstOut, lastOut];
        if (values.every(isFiniteNumber)) {
          const tol = opts.endpointTolerance;
          const off = [];
          if (Math.abs(firstIn - 0) > tol) off.push({ field: 'curveIn', end: 'first', value: firstIn, expected: 0 });
          if (Math.abs(lastIn - 1) > tol) off.push({ field: 'curveIn', end: 'last', value: lastIn, expected: 1 });
          if (Math.abs(firstOut - 1) > tol) off.push({ field: 'curveOut', end: 'first', value: firstOut, expected: 1 });
          if (Math.abs(lastOut - 0) > tol) off.push({ field: 'curveOut', end: 'last', value: lastOut, expected: 0 });
          if (off.length > 0) {
            add('warning', CODES.FADE_ENDPOINT_OFF, 'fade curve endpoints are off expected 0/1 values', {
              tolerance: tol,
              endpoints: off,
            });
          }
        }
      }
    }

    items.push(buildItem(itemId, index, findings, metrics, itemRegion));
  });

  // crossfade region overlap conflicts between crossfades sharing a clip
  const tol = opts.regionToleranceSec;
  for (let i = 0; i < regionRecords.length; i++) {
    for (let j = i + 1; j < regionRecords.length; j++) {
      const a = regionRecords[i];
      const b = regionRecords[j];
      const shared = a.clipIds.filter((id) => b.clipIds.includes(id));
      if (shared.length === 0) continue;
      const overlaps = a.start < b.end - tol && b.start < a.end - tol;
      if (!overlaps) continue;
      const details = {
        otherId: b.itemId,
        sharedClipIds: shared,
        regionA: [a.start, a.end],
        regionB: [b.start, b.end],
      };
      const itemA = items[a.index];
      itemA.findings.push(
        makeFinding(
          'error',
          CODES.CROSSFADE_REGION_OVERLAP,
          `crossfade region overlaps crossfade ${b.itemId} on shared clip(s) ${shared.join(', ')}`,
          details,
        ),
      );
      const itemB = items[b.index];
      itemB.findings.push(
        makeFinding(
          'error',
          CODES.CROSSFADE_REGION_OVERLAP,
          `crossfade region overlaps crossfade ${a.itemId} on shared clip(s) ${shared.join(', ')}`,
          { ...details, otherId: a.itemId, regionA: [b.start, b.end], regionB: [a.start, a.end] },
        ),
      );
    }
  }

  // recompute item counters after overlap findings were appended
  for (const item of items) {
    item.errorCount = item.findings.filter((f) => f.severity === 'error').length;
    item.warningCount = item.findings.filter((f) => f.severity === 'warning').length;
    item.ok = item.errorCount === 0;
  }

  return finalize(planFindings, items, {
    crossfadeCount: crossfades?.length ?? 0,
    clipCount,
  });
}

function buildItem(id, index, findings, metrics, region) {
  return {
    id,
    index,
    ok: findings.every((f) => f.severity !== 'error'),
    errorCount: findings.filter((f) => f.severity === 'error').length,
    warningCount: findings.filter((f) => f.severity === 'warning').length,
    region: region ? { startSec: region.startSec, endSec: region.endSec } : null,
    metrics,
    findings,
  };
}

function finalize(planFindings, items, summary) {
  const flat = [
    ...planFindings.map((f) => ({ ...f, itemId: null, itemIndex: null })),
    ...items.flatMap((item) =>
      item.findings.map((f) => ({ ...f, itemId: item.id, itemIndex: item.index })),
    ),
  ];
  const errorCount = flat.filter((f) => f.severity === 'error').length;
  const warningCount = flat.filter((f) => f.severity === 'warning').length;
  return {
    ok: errorCount === 0,
    errorCount,
    warningCount,
    summary: {
      ...summary,
      okItems: items.filter((i) => i.ok).length,
      failedItems: items.filter((i) => !i.ok).length,
    },
    planFindings,
    items,
    findings: flat,
  };
}
