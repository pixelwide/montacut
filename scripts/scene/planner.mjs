import {
  normalizeSettings,
  cutThreshold,
  weakThreshold,
} from './settings.mjs';
import {
  normalizeFrames,
  computeSignals,
  clamp01,
  round3,
} from './metrics.mjs';
import {
  makeReason,
  reasonCodes,
  hasReason,
} from './reasons.mjs';

const EPS = 1e-9;

function confidenceForScore(score, threshold) {
  if (score >= threshold) {
    const span = Math.max(EPS, 0.85 - threshold);
    return round3(clamp01(0.55 + 0.45 * Math.min(1, (score - threshold) / span)));
  }
  return round3(0.55 * Math.min(1, score / Math.max(EPS, threshold)));
}

function addSceneReason(scene, code, detail) {
  if (!hasReason(scene.reasons, code)) {
    scene.reasons.push(makeReason(code, detail));
  }
}

function mergeReasonLists(a, b) {
  const out = [];
  for (const r of [...a, ...b]) {
    if (!hasReason(out, r.code)) out.push(r);
  }
  return out;
}

function detectTransitions(frames, signals, settings) {
  const n = frames.length;
  const raw = [];
  let i = 1;
  while (i < n) {
    const f = frames[i];
    const isTrans =
      f.hist >= settings.transitionMinHist &&
      f.hist <= settings.transitionMaxPeakHist &&
      f.motion >= settings.transitionMinMotion;
    if (!isTrans) {
      i += 1;
      continue;
    }
    let j = i;
    while (j + 1 < n) {
      const g = frames[j + 1];
      const ok =
        g.hist >= settings.transitionMinHist &&
        g.hist <= settings.transitionMaxPeakHist &&
        g.motion >= settings.transitionMinMotion;
      if (!ok) break;
      j += 1;
    }
    const length = j - i + 1;
    let totalHist = 0;
    let peakHist = 0;
    for (let k = i; k <= j; k += 1) {
      totalHist += frames[k].hist;
      peakHist = Math.max(peakHist, frames[k].hist);
    }
    if (
      length >= settings.transitionMinFrames &&
      totalHist >= settings.transitionMinTotalHist &&
      peakHist <= settings.transitionMaxPeakHist
    ) {
      raw.push({
        startFrame: i,
        endFrame: j,
        totalHist,
        peakHist,
        mergedCount: 1,
        gapStartFrame: null,
        gapEndFrame: null,
      });
    }
    i = j + 1;
  }

  // 인접한 전환 구간이 조용한 간격으로 분리되어 있으면 하나의 페이드로 병합한다.
  const merged = [];
  for (const region of raw) {
    const prev = merged[merged.length - 1];
    if (!prev) {
      merged.push({ ...region });
      continue;
    }
    const gapStart = prev.endFrame + 1;
    const gapEnd = region.startFrame - 1;
    const timeGap = frames[region.startFrame].t - frames[prev.endFrame].t;
    let gapQuiet = true;
    for (let k = gapStart; k <= gapEnd; k += 1) {
      if (
        frames[k].hist >= settings.transitionMinHist ||
        frames[k].motion >= settings.transitionMinMotion
      ) {
        gapQuiet = false;
        break;
      }
    }
    if (timeGap <= settings.transitionMergeGapSec + EPS && gapQuiet) {
      prev.endFrame = region.endFrame;
      prev.totalHist += region.totalHist;
      prev.peakHist = Math.max(prev.peakHist, region.peakHist);
      prev.mergedCount += region.mergedCount;
      prev.gapStartFrame = gapStart;
      prev.gapEndFrame = gapEnd;
      // 병합된 페이드의 경계는 조용한 간격의 가장 낮은 활동 프레임으로 둔다.
      let bestFrame = region.endFrame;
      let bestActivity = Infinity;
      for (let k = gapStart; k <= gapEnd; k += 1) {
        const activity = frames[k].audio + frames[k].hist + frames[k].motion;
        if (activity < bestActivity - EPS) {
          bestActivity = activity;
          bestFrame = k;
        }
      }
      prev.boundaryFrame = bestFrame;
    } else {
      merged.push({ ...region });
    }
  }

  for (const region of merged) {
    if (region.boundaryFrame === undefined) {
      region.boundaryFrame = region.endFrame;
    }
    let hasSilence = false;
    for (let k = region.startFrame; k <= region.endFrame; k += 1) {
      if (frames[k].audio <= settings.silenceThreshold) {
        hasSilence = true;
        break;
      }
    }
    region.kind = region.mergedCount > 1 || hasSilence ? 'fade' : 'dissolve';
    region.score = 0;
    for (let k = region.startFrame; k <= region.endFrame; k += 1) {
      region.score = Math.max(region.score, signals.score[k]);
    }
    region.confidence = round3(
      clamp01(
        0.55 +
          0.4 *
            Math.min(
              1,
              region.totalHist / Math.max(EPS, settings.transitionMinTotalHist * 2),
            ),
      ),
    );
  }
  return merged;
}

function detectSilenceRegions(frames, settings) {
  const n = frames.length;
  const regions = [];
  let i = 0;
  while (i < n) {
    if (frames[i].audio > settings.silenceThreshold) {
      i += 1;
      continue;
    }
    let j = i;
    while (j + 1 < n && frames[j + 1].audio <= settings.silenceThreshold) {
      j += 1;
    }
    const startT = frames[i].t;
    const endT = frames[j].t;
    const duration = endT - startT;
    if (duration + EPS >= settings.silenceMinSec && j > i) {
      regions.push({
        startFrame: i,
        endFrame: j,
        startT,
        endT,
        duration: round3(duration),
      });
    }
    i = j + 1;
  }
  return regions;
}

function isLocalPeak(scores, i) {
  const left = i > 0 ? scores[i - 1] : -Infinity;
  const right = i + 1 < scores.length ? scores[i + 1] : -Infinity;
  return scores[i] >= left && scores[i] > right;
}

function peakReasons(frames, signals, i, score) {
  const f = frames[i];
  const reasons = [];
  if (f.hist >= 0.45) {
    reasons.push(makeReason('CUT_HIST_SPIKE', `히스토그램 거리 ${round3(f.hist)}`));
  }
  if (f.motion >= 0.55) {
    reasons.push(makeReason('CUT_MOTION_SPIKE', `모션량 ${round3(f.motion)}`));
  }
  if (signals.audioStep[i] >= 0.3) {
    reasons.push(
      makeReason(
        'CUT_AUDIO_TRANSIENT',
        `오디오 에너지 변화 ${round3(signals.audioStep[i])}`,
      ),
    );
  }
  if (signals.presenceChange[i] > 0) {
    const flips = [];
    if (signals.faceFlip[i]) flips.push('얼굴');
    if (signals.objectFlip[i]) flips.push('객체');
    reasons.push(
      makeReason(
        'CUT_PRESENCE_CHANGE',
        `${flips.join('/')} 존재 여부 변화`,
      ),
    );
  }
  if (reasons.length === 0) {
    reasons.push(makeReason('CUT_COMBINED_SIGNAL', `복합 점수 ${round3(score)}`));
  }
  return reasons;
}

function alignToSilence(candidate, silenceRegions, frames, duration, settings) {
  if (candidate.kind !== 'hard_cut') return;
  let best = null;
  for (const region of silenceRegions) {
    const boundaries = [
      { t: region.startT, frameIndex: region.startFrame, edge: '시작' },
      { t: region.endT, frameIndex: region.endFrame, edge: '끝' },
    ];
    for (const b of boundaries) {
      if (b.t <= EPS || b.t >= duration - EPS) continue;
      const dist = Math.abs(candidate.t - b.t);
      if (dist > settings.silenceAlignSec + EPS) continue;
      if (!best || dist < best.dist - EPS) {
        best = { ...b, dist };
      }
    }
  }
  if (!best) return;
  if (best.frameIndex === candidate.frameIndex) {
    candidate.reasons.push(
      makeReason('SILENCE_ALIGNED', '컷이 무음 구간 경계에 이미 정렬되어 있습니다.'),
    );
    return;
  }
  const oldFrame = candidate.frameIndex;
  const oldT = candidate.t;
  candidate.frameIndex = best.frameIndex;
  candidate.t = frames[best.frameIndex].t;
  candidate.snappedFrom = { frameIndex: oldFrame, t: oldT };
  candidate.reasons.push(
    makeReason(
      'SILENCE_ALIGNED',
      `무음 ${best.edge} 경계(${round3(best.t)}s)로 ${round3(oldT)}s 컷을 정렬했습니다.`,
    ),
  );
}

function buildInitialScenes(boundaries, frames, duration, settings) {
  const n = frames.length;
  const points = [
    { frameIndex: 0, t: frames[0].t, boundary: null },
    ...boundaries.map((b) => ({
      frameIndex: b.frameIndex,
      t: b.t,
      boundary: b,
    })),
    { frameIndex: n - 1, t: duration, boundary: null },
  ];
  const scenes = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const startPoint = points[i];
    const endPoint = points[i + 1];
    const isLast = i === points.length - 2;
    const startFrame = startPoint.frameIndex;
    const endFrame = isLast ? n - 1 : endPoint.frameIndex - 1;
    const scene = {
      startT: startPoint.t,
      endT: endPoint.t,
      startFrame,
      endFrame: Math.max(startFrame, endFrame),
      startBoundary: startPoint.boundary,
      endBoundary: endPoint.boundary,
      reasons: [],
    };
    if (
      startPoint.boundary &&
      (hasReason(startPoint.boundary.reasons, 'TRANSITION_DISSOLVE') ||
        hasReason(startPoint.boundary.reasons, 'TRANSITION_FADE'))
    ) {
      const code = hasReason(startPoint.boundary.reasons, 'TRANSITION_DISSOLVE')
        ? 'TRANSITION_DISSOLVE'
        : 'TRANSITION_FADE';
      addSceneReason(
        scene,
        code,
        `${code === 'TRANSITION_DISSOLVE' ? '디졸브' : '페이드'} 종료 지점에서 장면이 시작됩니다.`,
      );
    }
    scenes.push(scene);
  }
  if (duration < settings.minSceneSec - EPS) {
    addSceneReason(
      scenes[0],
      'SHORT_CLIP',
      `클립 길이 ${round3(duration)}s가 최소 장면 길이 ${settings.minSceneSec}s보다 짧습니다.`,
    );
  }
  return scenes;
}

function mergeShortScenes(scenes, settings) {
  let shortMergedCount = 0;
  while (scenes.length > 1) {
    const shortIdx = scenes.findIndex(
      (s) => s.endT - s.startT < settings.minSceneSec - EPS,
    );
    if (shortIdx === -1) break;
    const s = scenes[shortIdx];
    let mergeRight;
    if (shortIdx === 0) {
      mergeRight = true;
    } else if (shortIdx === scenes.length - 1) {
      mergeRight = false;
    } else {
      const leftBoundary = s.startBoundary;
      const rightBoundary = s.endBoundary;
      if (rightBoundary.score < leftBoundary.score - EPS) {
        mergeRight = true;
      } else if (leftBoundary.score < rightBoundary.score - EPS) {
        mergeRight = false;
      } else {
        // 동점이면 더 짧은 이웃 쪽으로 흡수해 균형을 맞춘다.
        const leftDur = scenes[shortIdx - 1].endT - scenes[shortIdx - 1].startT;
        const rightDur = scenes[shortIdx + 1].endT - scenes[shortIdx + 1].startT;
        mergeRight = rightDur <= leftDur;
      }
    }

    const shortDur = round3(s.endT - s.startT);
    if (mergeRight) {
      const next = scenes[shortIdx + 1];
      const boundary = s.endBoundary;
      boundary.status = 'merged';
      boundary.mergedInto = {
        frameIndex: next.endBoundary ? next.endBoundary.frameIndex : null,
        t: next.endT,
      };
      boundary.reasons.push(
        makeReason(
          'SHORT_SCENE_MERGED',
          `최소 장면 길이 ${settings.minSceneSec}s 미만 장면(${shortDur}s)을 오른쪽 인접 장면과 병합했습니다.`,
        ),
      );
      const mergedScene = {
        startT: s.startT,
        endT: next.endT,
        startFrame: s.startFrame,
        endFrame: next.endFrame,
        startBoundary: s.startBoundary,
        endBoundary: next.endBoundary,
        reasons: mergeReasonLists(s.reasons, next.reasons),
      };
      addSceneReason(
        mergedScene,
        'SHORT_SCENE_MERGED',
        `최소 장면 길이 미만 장면(${shortDur}s)을 흡수해 병합했습니다.`,
      );
      scenes.splice(shortIdx, 2, mergedScene);
    } else {
      const prev = scenes[shortIdx - 1];
      const boundary = s.startBoundary;
      boundary.status = 'merged';
      boundary.mergedInto = {
        frameIndex: prev.startBoundary ? prev.startBoundary.frameIndex : 0,
        t: prev.startT,
      };
      boundary.reasons.push(
        makeReason(
          'SHORT_SCENE_MERGED',
          `최소 장면 길이 ${settings.minSceneSec}s 미만 장면(${shortDur}s)을 왼쪽 인접 장면과 병합했습니다.`,
        ),
      );
      const mergedScene = {
        startT: prev.startT,
        endT: s.endT,
        startFrame: prev.startFrame,
        endFrame: s.endFrame,
        startBoundary: prev.startBoundary,
        endBoundary: s.endBoundary,
        reasons: mergeReasonLists(prev.reasons, s.reasons),
      };
      addSceneReason(
        mergedScene,
        'SHORT_SCENE_MERGED',
        `최소 장면 길이 미만 장면(${shortDur}s)을 흡수해 병합했습니다.`,
      );
      scenes.splice(shortIdx - 1, 2, mergedScene);
    }
    shortMergedCount += 1;
  }
  return shortMergedCount;
}

function splitLongScenes(scenes, candidates, frames, signals, settings, warnings) {
  let forcedSplitCount = 0;
  let idx = 0;
  let guard = 0;
  while (idx < scenes.length && guard < 500) {
    guard += 1;
    const s = scenes[idx];
    const dur = s.endT - s.startT;
    if (dur <= settings.maxSceneSec + EPS) {
      idx += 1;
      continue;
    }
    const midT = (s.startT + s.endT) / 2;
    const lowerT = s.startT + dur * 0.25;
    const upperT = s.endT - dur * 0.25;

    // 중앙 영역의 기존 저신뢰 피크가 있으면 우선 승격한다.
    let promoted = null;
    for (const cand of candidates) {
      if (cand.status !== 'rejected') continue;
      if (!hasReason(cand.reasons, 'BELOW_THRESHOLD')) continue;
      if (cand.frameIndex <= s.startFrame || cand.frameIndex > s.endFrame) continue;
      if (cand.t < lowerT - EPS || cand.t > upperT + EPS) continue;
      if (!promoted || cand.score > promoted.score) promoted = cand;
    }

    let splitCand;
    if (promoted) {
      splitCand = promoted;
      splitCand.status = 'accepted';
      splitCand.kind = 'forced_split';
      splitCand.source = 'peak';
      splitCand.promotedByMaxLength = true;
      splitCand.confidence = round3(Math.max(0.45, splitCand.confidence));
      splitCand.reasons.push(
        makeReason(
          'MAX_LENGTH_SPLIT',
          `장면 길이 ${round3(dur)}s가 최대 ${settings.maxSceneSec}s를 초과해 기존 피크를 분할 경계로 승격했습니다.`,
        ),
      );
    } else {
      let splitIdx = -1;
      let bestDist = Infinity;
      for (let k = s.startFrame + 1; k <= s.endFrame; k += 1) {
        const t = frames[k].t;
        if (t <= s.startT + EPS || t >= s.endT - EPS) continue;
        const dist = Math.abs(t - midT);
        if (dist < bestDist - EPS) {
          bestDist = dist;
          splitIdx = k;
        }
      }
      if (splitIdx === -1) {
        idx += 1;
        continue;
      }
      const score = signals.score[splitIdx] ?? 0;
      splitCand = {
        frameIndex: splitIdx,
        t: frames[splitIdx].t,
        score,
        confidence: 0.5,
        status: 'accepted',
        kind: 'forced_split',
        source: 'max_length_split',
        synthetic: true,
        reasons: [
          makeReason(
            'MAX_LENGTH_SPLIT',
            `장면 길이 ${round3(dur)}s가 최대 ${settings.maxSceneSec}s를 초과해 중앙 지점에서 분할했습니다.`,
          ),
        ],
      };
      candidates.push(splitCand);
    }
    forcedSplitCount += 1;

    const left = {
      startT: s.startT,
      endT: splitCand.t,
      startFrame: s.startFrame,
      endFrame: splitCand.frameIndex - 1,
      startBoundary: s.startBoundary,
      endBoundary: splitCand,
      reasons: [...s.reasons],
    };
    const right = {
      startT: splitCand.t,
      endT: s.endT,
      startFrame: splitCand.frameIndex,
      endFrame: s.endFrame,
      startBoundary: splitCand,
      endBoundary: s.endBoundary,
      reasons: [...s.reasons],
    };
    addSceneReason(
      left,
      'MAX_LENGTH_SPLIT',
      `최대 장면 길이 ${settings.maxSceneSec}s 초과로 분할된 앞 구간입니다.`,
    );
    addSceneReason(
      right,
      'MAX_LENGTH_SPLIT',
      `최대 장면 길이 ${settings.maxSceneSec}s 초과로 분할된 뒤 구간입니다.`,
    );
    for (const piece of [left, right]) {
      const pieceDur = piece.endT - piece.startT;
      if (pieceDur < settings.minSceneSec - EPS) {
        addSceneReason(
          piece,
          'UNDER_MIN_AFTER_MAX_SPLIT',
          `분할 후 구간 길이 ${round3(pieceDur)}s가 최소 ${settings.minSceneSec}s보다 짧습니다.`,
        );
        warnings.push({
          code: 'UNDER_MIN_AFTER_MAX_SPLIT',
          label: '최대 길이 분할 후 최소 길이 미달',
          severity: 'warning',
          detail: `최대 길이 분할 후 ${round3(pieceDur)}s 구간이 최소 장면 길이 ${settings.minSceneSec}s보다 짧아졌습니다.`,
        });
      }
    }
    scenes.splice(idx, 1, left, right);
    // 왼쪽 조각을 다시 검사하고, 충분하면 다음 인덱스로 넘어간다.
  }
  return forcedSplitCount;
}

function pickRepresentative(frames, scene) {
  const start = Math.max(0, scene.startFrame);
  const end = Math.min(frames.length - 1, Math.max(start, scene.endFrame));
  let bestIdx = start;
  let bestScore = -Infinity;
  for (let i = start; i <= end; i += 1) {
    const f = frames[i];
    const salience =
      1.2 * (f.face ? 1 : 0) +
      0.8 * (f.object ? 1 : 0) +
      0.5 * (1 - f.motion) +
      0.3 * f.audio;
    if (salience > bestScore + EPS) {
      bestScore = salience;
      bestIdx = i;
    }
  }
  const f = frames[bestIdx];
  return {
    index: bestIdx,
    t: round3(f.t),
    face: f.face,
    object: f.object,
    motion: round3(f.motion),
    audio: round3(f.audio),
    hist: round3(f.hist),
    salience: round3(bestScore),
  };
}

function serializeScene(scene, index, frames) {
  const startBoundaryConf = scene.startBoundary
    ? scene.startBoundary.confidence
    : 0.95;
  const endBoundaryConf = scene.endBoundary ? scene.endBoundary.confidence : 0.95;
  return {
    index,
    start: round3(scene.startT),
    end: round3(scene.endT),
    duration: round3(scene.endT - scene.startT),
    startFrame: scene.startFrame,
    endFrame: scene.endFrame,
    representativeFrame: pickRepresentative(frames, scene),
    confidence: round3((startBoundaryConf + endBoundaryConf) / 2),
    reasons: scene.reasons,
    reasonCodes: reasonCodes(scene.reasons),
  };
}

function serializeCandidate(cand) {
  return {
    frameIndex: cand.frameIndex,
    t: round3(cand.t),
    score: round3(cand.score),
    confidence: round3(cand.confidence),
    status: cand.status,
    kind: cand.kind,
    source: cand.source,
    synthetic: Boolean(cand.synthetic),
    promotedByMaxLength: Boolean(cand.promotedByMaxLength),
    reasons: cand.reasons,
    reasonCodes: reasonCodes(cand.reasons),
    ...(cand.mergedInto ? { mergedInto: cand.mergedInto } : {}),
    ...(cand.snappedFrom ? { snappedFrom: cand.snappedFrom } : {}),
  };
}

/**
 * 합성 프레임 지표 시계열로부터 장면 분할·컷 후보 계획을 계산한다.
 */
export function analyzeMontage(input, overrides = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('입력은 객체여야 합니다.');
  }
  const frames = normalizeFrames(input.frames);
  const settings = normalizeSettings({
    ...(input.settings || {}),
    ...overrides,
  });
  const n = frames.length;
  const duration = round3(frames[n - 1].t);
  const threshold = cutThreshold(settings);
  const weak = weakThreshold(settings);

  const signals = computeSignals(frames);
  const transitions = detectTransitions(frames, signals, settings);
  const silenceRegions = detectSilenceRegions(frames, settings);

  const candidates = [];
  const accepted = [];

  // 1) 모든 국소 피크를 수집하고 전환 구간 내부는 오검출로 억제한다.
  for (let i = 1; i < n; i += 1) {
    if (!isLocalPeak(signals.score, i)) continue;
    if (signals.score[i] < weak - EPS) continue;

    const inTransition = transitions.find(
      (tr) => i >= tr.startFrame && i <= tr.endFrame,
    );
    if (inTransition) {
      const cand = {
        frameIndex: i,
        t: frames[i].t,
        score: signals.score[i],
        confidence: confidenceForScore(signals.score[i], threshold),
        status: 'rejected',
        kind: 'hard_cut',
        source: 'peak',
        synthetic: false,
        reasons: [
          makeReason(
            'TRANSITION_FALSE_POSITIVE',
            `${inTransition.kind === 'fade' ? '페이드' : '디졸브'} 구간(${round3(frames[inTransition.startFrame].t)}~${round3(frames[inTransition.endFrame].t)}s) 내부 피크를 컷에서 제외했습니다.`,
          ),
        ],
      };
      candidates.push(cand);
      continue;
    }

    if (i >= n - 1) {
      const cand = {
        frameIndex: i,
        t: frames[i].t,
        score: signals.score[i],
        confidence: confidenceForScore(signals.score[i], threshold),
        status: 'rejected',
        kind: 'hard_cut',
        source: 'peak',
        synthetic: false,
        reasons: [
          makeReason('CLIP_EDGE', '클립 마지막 프레임과 겹쳐 분할 경계로 쓰지 않았습니다.'),
        ],
      };
      candidates.push(cand);
      continue;
    }

    const acceptedPeak = signals.score[i] >= threshold - EPS;
    const cand = {
      frameIndex: i,
      t: frames[i].t,
      score: signals.score[i],
      confidence: confidenceForScore(signals.score[i], threshold),
      status: acceptedPeak ? 'accepted' : 'rejected',
      kind: 'hard_cut',
      source: 'peak',
      synthetic: false,
      reasons: acceptedPeak
        ? peakReasons(frames, signals, i, signals.score[i])
        : [
            makeReason(
              'BELOW_THRESHOLD',
              `컷 점수 ${round3(signals.score[i])}가 임계값 ${round3(threshold)}보다 낮습니다.`,
            ),
          ],
    };
    candidates.push(cand);
    if (acceptedPeak) accepted.push(cand);
  }

  // 2) 전환 구간은 하나의 컷 후보로 추가한다.
  for (const tr of transitions) {
    const boundaryFrame = tr.boundaryFrame;
    const cand = {
      frameIndex: boundaryFrame,
      t: frames[boundaryFrame].t,
      score: tr.score,
      confidence: tr.confidence,
      status: 'accepted',
      kind: 'transition',
      source: 'transition',
      synthetic: false,
      reasons: [
        makeReason(
          tr.kind === 'fade' ? 'TRANSITION_FADE' : 'TRANSITION_DISSOLVE',
          `${round3(frames[tr.startFrame].t)}~${round3(frames[tr.endFrame].t)}s 구간의 ${tr.kind === 'fade' ? '페이드' : '디졸브'} 변화를 하나의 컷으로 병합했습니다.`,
        ),
      ],
    };
    if (frames[boundaryFrame].audio <= settings.silenceThreshold) {
      cand.reasons.push(
        makeReason(
          'SILENCE_ALIGNED',
          `전환 경계가 무음 구간(${round3(frames[boundaryFrame].t)}s)에 정렬되어 있습니다.`,
        ),
      );
    }
    candidates.push(cand);
    accepted.push(cand);
  }

  // 3) 수용된 하드 컷을 가까운 무음 경계에 정렬한다.
  for (const cand of accepted) {
    alignToSilence(cand, silenceRegions, frames, duration, settings);
  }

  // 4) 근접 컷 후보 병합 (더 높은 점수 유지)
  accepted.sort((a, b) => a.frameIndex - b.frameIndex || a.t - b.t);
  const kept = [];
  let closeMergedCount = 0;
  for (const cand of accepted) {
    const prev = kept[kept.length - 1];
    if (prev && cand.t - prev.t <= settings.mergeGapSec + EPS) {
      const keepCand =
        cand.score > prev.score + EPS ||
        (Math.abs(cand.score - prev.score) <= EPS &&
          cand.kind === 'transition' &&
          prev.kind !== 'transition');
      if (keepCand) {
        prev.status = 'merged';
        prev.mergedInto = { frameIndex: cand.frameIndex, t: round3(cand.t) };
        prev.reasons.push(
          makeReason(
            'MERGED_CLOSE_CUTS',
            `${round3(cand.t)}s 컷과의 간격 ${round3(cand.t - prev.t)}s가 병합 기준 ${settings.mergeGapSec}s 이내여서 점수가 높은 컷으로 병합했습니다.`,
          ),
        );
        kept[kept.length - 1] = cand;
      } else {
        cand.status = 'merged';
        cand.mergedInto = { frameIndex: prev.frameIndex, t: round3(prev.t) };
        cand.reasons.push(
          makeReason(
            'MERGED_CLOSE_CUTS',
            `${round3(prev.t)}s 컷과의 간격 ${round3(cand.t - prev.t)}s가 병합 기준 ${settings.mergeGapSec}s 이내여서 점수가 높은 컷으로 병합했습니다.`,
          ),
        );
      }
      closeMergedCount += 1;
    } else {
      kept.push(cand);
    }
  }

  const initialAcceptedCount = accepted.length;

  // 5) 장면 구성 → 최소 길이 병합 → 최대 길이 분할
  const warnings = [];
  let scenes = buildInitialScenes(kept, frames, duration, settings);
  const shortMergedCount = mergeShortScenes(scenes, settings);

  if (scenes.length === 1 && duration < settings.minSceneSec - EPS) {
    warnings.push({
      code: 'SHORT_CLIP',
      label: '클립이 최소 장면 길이보다 짧음',
      severity: 'warning',
      detail: `클립 길이 ${duration}s가 최소 장면 길이 ${settings.minSceneSec}s보다 짧습니다.`,
    });
  }

  const forcedSplitCount = splitLongScenes(
    scenes,
    candidates,
    frames,
    signals,
    settings,
    warnings,
  );

  // 6) 과분할 경고
  const oversegmented =
    initialAcceptedCount >= 3 &&
    (initialAcceptedCount * settings.minSceneSec > duration * 1.1 ||
      closeMergedCount >= 2 ||
      shortMergedCount >= 2);
  if (oversegmented) {
    warnings.push({
      code: 'OVERSEGMENTATION',
      label: '과분할 경고',
      severity: 'warning',
      detail: `초기 수용 컷 ${initialAcceptedCount}개, 근접 병합 ${closeMergedCount}건, 최소 길이 병합 ${shortMergedCount}건으로 장면이 잘게 쪼개질 가능성이 있습니다.`,
      metrics: {
        initialAcceptedCount,
        closeMergedCount,
        shortMergedCount,
        minSceneSec: settings.minSceneSec,
        duration,
      },
    });
  }

  const finalScenes = scenes.map((scene, index) => serializeScene(scene, index, frames));
  const serializedCandidates = candidates
    .slice()
    .sort((a, b) => a.t - b.t || a.frameIndex - b.frameIndex)
    .map(serializeCandidate);

  const finalCutCount = Math.max(0, finalScenes.length - 1);
  const acceptedCandidates = serializedCandidates.filter(
    (c) => c.status === 'accepted',
  );

  const result = {
    id: input.id ?? null,
    title: input.title ?? input.id ?? '무제 합성 샘플',
    description: input.description ?? null,
    duration,
    settings,
    thresholds: {
      cut: round3(threshold),
      weak: round3(weak),
    },
    scenes: finalScenes,
    candidates: serializedCandidates,
    warnings,
    stats: {
      frameCount: n,
      duration,
      rawPeakCount: candidates.filter((c) => c.source === 'peak').length,
      initialAcceptedCount,
      acceptedCandidateCount: acceptedCandidates.length,
      finalCutCount,
      sceneCount: finalScenes.length,
      transitionCount: transitions.length,
      transitionKinds: transitions.map((t) => t.kind),
      silenceRegionCount: silenceRegions.length,
      silenceRegions: silenceRegions.map((r) => ({
        start: round3(r.startT),
        end: round3(r.endT),
        duration: r.duration,
      })),
      closeMergedCount,
      shortMergedCount,
      forcedSplitCount,
      oversegmented,
    },
  };

  return result;
}
