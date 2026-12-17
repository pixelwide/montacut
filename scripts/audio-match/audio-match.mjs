// audio-match: 클립 오디오가 사운드트랙의 어느 구간인지 자동 매칭.
// 순수 모듈(DOM/파일 의존 없음). 입력은 PCM 샘플 배열 또는 에너지 엔벨로프.
// AI/API 호출: matchClipToSoundtrack / batchAlignClips 한 번으로 결정적 결과 반환.
// 같은 입력 = 같은 결과(난수·시간 의존 없음).

export class AudioMatchError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// PCM(Float32/Int16/일반 배열) -> RMS 엔벨로프. hopSec 간격.
export function envelopeFromPcm(samples, sampleRate, hopSec = 0.01) {
  if (!samples || samples.length === 0) throw new AudioMatchError('EMPTY_AUDIO', 'samples empty');
  if (!(sampleRate > 0)) throw new AudioMatchError('INVALID_RATE', 'sampleRate must be > 0');
  const hop = Math.max(1, Math.round(sampleRate * hopSec));
  const scale = samples instanceof Int16Array ? 1 / 32768 : 1;
  const out = [];
  for (let i = 0; i + hop <= samples.length; i += hop) {
    let sum = 0;
    for (let j = i; j < i + hop; j++) { const v = samples[j] * scale; sum += v * v; }
    out.push(Math.sqrt(sum / hop));
  }
  return { values: out, hopSec: hop / sampleRate };
}

function stats(values) {
  let mean = 0; for (const v of values) mean += v;
  mean /= values.length;
  let varSum = 0; for (const v of values) varSum += (v - mean) ** 2;
  return { mean, std: Math.sqrt(varSum / values.length) };
}

// 정규화 상호상관(NCC) 전 구간. clip 길이에 제한 없음.
export function matchEnvelope(clipEnv, trackEnv, options = {}) {
  const clip = clipEnv.values ?? clipEnv;
  const track = trackEnv.values ?? trackEnv;
  const hopSec = clipEnv.hopSec ?? trackEnv.hopSec ?? options.hopSec ?? 0.01;
  if (!clip?.length || !track?.length) throw new AudioMatchError('EMPTY_AUDIO', 'envelope empty');
  if (clip.length > track.length) throw new AudioMatchError('CLIP_LONGER_THAN_TRACK', 'clip longer than soundtrack');
  const cs = stats(clip);
  if (cs.std < 1e-9) throw new AudioMatchError('SILENT_CLIP', 'clip envelope has no variation');
  const n = clip.length;
  const scores = new Float64Array(track.length - n + 1);
  // 누적합으로 구간 평균/분산 O(1)
  const prefix = new Float64Array(track.length + 1);
  const prefixSq = new Float64Array(track.length + 1);
  for (let i = 0; i < track.length; i++) {
    prefix[i + 1] = prefix[i] + track[i];
    prefixSq[i + 1] = prefixSq[i] + track[i] * track[i];
  }
  for (let offset = 0; offset < scores.length; offset++) {
    const sum = prefix[offset + n] - prefix[offset];
    const mean = sum / n;
    const varSum = Math.max(0, (prefixSq[offset + n] - prefixSq[offset]) - n * mean * mean);
    const std = Math.sqrt(varSum / n);
    if (std < 1e-9) { scores[offset] = -1; continue; }
    let cov = 0;
    for (let j = 0; j < n; j++) cov += (clip[j] - cs.mean) * (track[offset + j] - mean);
    scores[offset] = cov / (n * cs.std * std);
  }
  // 후보: 비최대 억제(클립 길이의 절반 이내 피크는 하나로)
  const minDist = Math.max(1, Math.floor(n / 2));
  const order = [...scores.keys()].sort((a, b) => scores[b] - scores[a]);
  const picked = [];
  for (const idx of order) {
    if (picked.length >= (options.maxCandidates ?? 5)) break;
    if (picked.some((p) => Math.abs(p.offsetFrames - idx) < minDist)) continue;
    picked.push({ offsetFrames: idx, startSec: +(idx * hopSec).toFixed(4), score: +scores[idx].toFixed(6) });
  }
  const best = picked[0];
  const second = picked[1]?.score ?? -1;
  const clipSec = n * hopSec;
  // 짧은 클립일수록 엄격: 2초 미만 0.9, 5초 미만 0.8, 그 외 0.7 기본
  const threshold = options.threshold ?? (clipSec < 2 ? 0.9 : clipSec < 5 ? 0.8 : 0.7);
  const margin = best.score - second;
  const ambiguousRepeat = best.score >= threshold && margin < 0.05;
  const confidence = best.score >= threshold && !ambiguousRepeat ? 'high'
    : best.score >= threshold - 0.15 ? 'medium' : 'low';
  const fps = options.fps ?? null;
  const frameSnap = fps ? {
    startFrame: Math.round(best.startSec * fps),
    endFrame: Math.round(best.startSec * fps) + Math.max(1, Math.round(clipSec * fps)),
    fps,
  } : null;
  return {
    clipDurationSec: +clipSec.toFixed(4),
    hopSec,
    threshold,
    confidence,
    placed: confidence === 'high',
    best: { ...best, endSec: +(best.startSec + clipSec).toFixed(4) },
    margin: +margin.toFixed(6),
    candidates: picked.map((p) => ({ ...p, endSec: +(p.startSec + clipSec).toFixed(4) })),
    method: 'envelope-ncc',
    ambiguousRepeat,
    reason: ambiguousRepeat ? 'AMBIGUOUS_REPEAT' : confidence === 'high' ? null : 'LOW_CONFIDENCE',
    frameSnap,
  };
}

export function matchClipToSoundtrack(clipPcm, trackPcm, sampleRate, options = {}) {
  const hopSec = options.hopSec ?? 0.01;
  return matchEnvelope(
    envelopeFromPcm(clipPcm, sampleRate, hopSec),
    envelopeFromPcm(trackPcm, sampleRate, hopSec),
    options,
  );
}

// 일괄 정렬: 클립 20~100개. 겹치는 구간은 후보 테이크로 묶어 트랙 분리 제안,
// 신뢰도 낮은 건 미배치 목록+후보. 결정적 리포트 반환(레시피로 재현 가능).
export function batchAlignClips(clips, trackEnv, options = {}) {
  const results = clips.map((clip) => {
    if (clip.locked) return { clipId: clip.id, placed: false, confidence: 'locked', error: 'LOCKED_CLIP', candidates: [] };
    try {
      const r = matchEnvelope(clip.envelope ?? clip, trackEnv, options);
      return { clipId: clip.id, ...r };
    } catch (e) {
      return { clipId: clip.id, placed: false, confidence: 'low', error: e.code ?? 'MATCH_FAILED', candidates: [] };
    }
  });
  const placed = results.filter((r) => r.placed)
    .sort((a, b) => a.best.startSec - b.best.startSec || String(a.clipId).localeCompare(String(b.clipId)));
  const unplaced = results.filter((r) => !r.placed);
  // 겹침 그룹 -> 테이크 묶음, 그리디 트랙 배정(겹치지 않는 첫 트랙)
  const tracks = [];
  const assignments = placed.map((r) => {
    let trackIndex = tracks.findIndex((end) => end <= r.best.startSec + 1e-9);
    if (trackIndex === -1) { tracks.push(r.best.endSec); trackIndex = tracks.length - 1; }
    else tracks[trackIndex] = r.best.endSec;
    return { clipId: r.clipId, startSec: r.best.startSec, endSec: r.best.endSec, startFrame: r.frameSnap?.startFrame ?? null, endFrame: r.frameSnap?.endFrame ?? null, score: r.best.score, trackIndex, isMainTrack: trackIndex === (options.mainTrackIndex ?? 0) };
  });
  const overlapGroups = [];
  for (const a of assignments) {
    const group = overlapGroups.find((g) => a.startSec < g.endSec && g.startSec < a.endSec);
    if (group) { group.clipIds.push(a.clipId); group.endSec = Math.max(group.endSec, a.endSec); }
    else overlapGroups.push({ startSec: a.startSec, endSec: a.endSec, clipIds: [a.clipId] });
  }
  return {
    recipe: { kind: 'audio-match-batch', version: 2, method: 'envelope-ncc', hopSec: trackEnv.hopSec ?? options.hopSec ?? 0.01, fps: options.fps ?? null, fingerprint: envelopeFingerprint(clips, trackEnv) },
    summary: { total: clips.length, placed: placed.length, unplaced: unplaced.length, tracks: tracks.length },
    mainTrackIndex: options.mainTrackIndex ?? 0,
    assignments,
    takeGroups: overlapGroups.filter((g) => g.clipIds.length > 1),
    unplaced: unplaced.map((r) => ({ clipId: r.clipId, confidence: r.confidence, error: r.error ?? null, candidates: r.candidates })),
    results,
  };
}

// 마스터 오디오 트랙 선택: 핀/잠금 지정 우선, 없으면 가장 긴 오디오 자동 후보.
export function selectMasterTrack(tracks) {
  if (!tracks?.length) throw new AudioMatchError('NO_TRACKS', 'no audio tracks');
  const pinned = tracks.find((t) => t.pinned || t.locked);
  if (pinned) return { trackId: pinned.id, reason: pinned.pinned ? 'pinned' : 'locked' };
  const longest = [...tracks].sort((a, b) => (b.durationSec ?? 0) - (a.durationSec ?? 0))[0];
  return { trackId: longest.id, reason: 'longest-auto' };
}

// 실행 전 미리보기: 배치 위치·새 트랙 수·미배치 수. 적용하지 않는다.
export function previewBatchAlign(clips, trackEnv, options = {}) {
  const report = batchAlignClips(clips, trackEnv, options);
  return {
    dryRun: true,
    placedCount: report.summary.placed,
    unplacedCount: report.summary.unplaced,
    newTrackCount: report.summary.tracks,
    assignments: report.assignments,
    unplaced: report.unplaced,
    recipe: report.recipe,
  };
}

export function envelopeFingerprint(clips, trackEnv) {
  let h = 2166136261;
  const mix = (v) => { h ^= Math.round(v * 1e6) & 0xff; h = Math.imul(h, 16777619); };
  for (const v of (trackEnv.values ?? trackEnv)) mix(v);
  for (const c of [...clips].sort((a, b) => String(a.id).localeCompare(String(b.id)))) {
    for (const ch of String(c.id)) mix(ch.charCodeAt(0) / 1000);
    for (const v of (c.envelope?.values ?? c.envelope ?? c)) mix(v);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
export function verifyBatchRecipe(report, clips, trackEnv, options = {}) {
  const again = batchAlignClips(clips, trackEnv, options);
  return JSON.stringify(again.assignments) === JSON.stringify(report.assignments)
    && envelopeFingerprint(clips, trackEnv) === report.recipe.fingerprint;
}
