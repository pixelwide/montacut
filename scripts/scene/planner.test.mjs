import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  analyzeMontage,
  renderMarkdown,
  normalizeSettings,
  cutThreshold,
  weakThreshold,
  normalizeFrames,
  computeSignals,
  medianFrameStep,
  DEFAULT_SETTINGS,
  REASON_CATALOG,
  makeReason,
} from './index.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)));
const sampleDir = path.join(root, 'samples');
const EPS = 1e-9;

function loadSample(id) {
  return JSON.parse(fs.readFileSync(path.join(sampleDir, `${id}.json`), 'utf8'));
}

function listSampleFiles() {
  return fs
    .readdirSync(sampleDir)
    .filter((name) => name.endsWith('.json'))
    .sort();
}

function makeFrames(duration, { step = 0.25, audioBase = 0.3, face = true, object = false } = {}) {
  const frames = [];
  for (let i = 0; i * step <= duration + EPS; i += 1) {
    const t = Math.round(i * step * 1000) / 1000;
    const wobble = Math.sin((i + 1) * 1.7) * 0.02;
    frames.push({
      t,
      hist: Math.round((0.055 + Math.abs(wobble)) * 1000) / 1000,
      audio: Math.round((audioBase + wobble) * 1000) / 1000,
      motion: Math.round((0.07 + Math.abs(wobble)) * 1000) / 1000,
      face,
      object,
    });
  }
  return frames;
}

function indexAt(frames, t) {
  const idx = frames.findIndex((f) => Math.abs(f.t - t) <= 1e-6);
  if (idx === -1) throw new Error(`프레임 없음: ${t}`);
  return idx;
}

function setCut(frames, t, opts = {}) {
  const idx = indexAt(frames, t);
  if (opts.audioBase !== undefined) {
    for (let i = idx; i < frames.length; i += 1) {
      frames[i].audio = opts.audioBase;
    }
  }
  if (opts.hist !== undefined) frames[idx].hist = opts.hist;
  if (opts.motion !== undefined) frames[idx].motion = opts.motion;
  if (opts.face !== undefined || opts.object !== undefined) {
    for (let i = idx; i < frames.length; i += 1) {
      if (opts.face !== undefined) frames[i].face = opts.face;
      if (opts.object !== undefined) frames[i].object = opts.object;
    }
  }
  return idx;
}

function acceptedCandidates(result) {
  return result.candidates.filter((c) => c.status === 'accepted');
}

function candidateAt(result, t) {
  return result.candidates.find((c) => Math.abs(c.t - t) <= 1e-6);
}

// --- 설정/정규화/사유 카탈로그 ---

test('normalizeSettings는 기본값을 채우고 검증한다', () => {
  const s = normalizeSettings({});
  assert.deepEqual(s, { ...DEFAULT_SETTINGS });
  const custom = normalizeSettings({ minSceneSec: 2, maxSceneSec: 20, sensitivity: 0.8 });
  assert.equal(custom.minSceneSec, 2);
  assert.equal(custom.maxSceneSec, 20);
  assert.equal(custom.sensitivity, 0.8);
  assert.equal(custom.mergeGapSec, DEFAULT_SETTINGS.mergeGapSec);
});

test('normalizeSettings는 잘못된 범위를 거부한다', () => {
  assert.throws(() => normalizeSettings({ minSceneSec: 0 }), RangeError);
  assert.throws(() => normalizeSettings({ minSceneSec: 5, maxSceneSec: 3 }), RangeError);
  assert.throws(() => normalizeSettings({ sensitivity: 1.2 }), RangeError);
  assert.throws(() => normalizeSettings({ transitionMinFrames: 1 }), RangeError);
  assert.throws(() => normalizeSettings({ transitionMinFrames: 2.5 }), RangeError);
  assert.throws(() => normalizeSettings({ silenceThreshold: 2 }), RangeError);
  assert.throws(() => normalizeSettings(null), TypeError);
});

test('민감도가 높을수록 컷 임계값이 낮아지고 weak는 절반이다', () => {
  const low = normalizeSettings({ sensitivity: 0 });
  const mid = normalizeSettings({ sensitivity: 0.5 });
  const high = normalizeSettings({ sensitivity: 1 });
  assert.ok(cutThreshold(low) > cutThreshold(mid));
  assert.ok(cutThreshold(mid) > cutThreshold(high));
  for (const s of [low, mid, high]) {
    assert.ok(Math.abs(weakThreshold(s) - cutThreshold(s) * 0.5) < EPS);
  }
});

test('normalizeFrames는 정렬하고 지표를 0~1로 제한한다', () => {
  const frames = normalizeFrames([
    { t: 1, hist: 2, audio: -1, motion: 0.5, face: 0.6, object: 0.2 },
    { t: 0, hist: 0.1, audio: 0.2, motion: 0.3, face: true, object: false },
  ]);
  assert.equal(frames[0].t, 0);
  assert.equal(frames[1].t, 1);
  assert.equal(frames[1].hist, 1);
  assert.equal(frames[1].audio, 0);
  assert.equal(frames[1].face, true);
  assert.equal(frames[1].object, false);
});

test('normalizeFrames는 빈 입력·중복 시각·비유한 값을 거부한다', () => {
  assert.throws(() => normalizeFrames([]), TypeError);
  assert.throws(
    () =>
      normalizeFrames([
        { t: 0, hist: 0, audio: 0, motion: 0, face: false, object: false },
        { t: 0, hist: 0, audio: 0, motion: 0, face: false, object: false },
      ]),
    RangeError,
  );
  assert.throws(
    () => normalizeFrames([{ t: 0, hist: NaN, audio: 0, motion: 0, face: false, object: false }]),
    TypeError,
  );
  assert.throws(() => normalizeFrames(null), TypeError);
});

test('computeSignals는 직전 프레임 대비 오디오/존재 변화를 반영한다', () => {
  const frames = normalizeFrames([
    { t: 0, hist: 0.1, audio: 0.2, motion: 0.1, face: true, object: false },
    { t: 0.5, hist: 0.8, audio: 0.7, motion: 0.6, face: false, object: true },
  ]);
  const sig = computeSignals(frames);
  assert.equal(sig.score[0], 0);
  assert.ok(Math.abs(sig.audioStep[1] - 0.5) < EPS);
  assert.equal(sig.presenceChange[1], 1);
  assert.equal(sig.faceFlip[1], true);
  assert.equal(sig.objectFlip[1], true);
  assert.ok(sig.score[1] > 0.5);
  assert.equal(medianFrameStep(frames), 0.5);
});

test('사유 카탈로그는 한국어 라벨을 갖고 알 수 없는 코드를 거부한다', () => {
  for (const [code, entry] of Object.entries(REASON_CATALOG)) {
    assert.equal(typeof entry.label, 'string');
    assert.ok(entry.label.length > 0, `${code} 라벨 없음`);
    assert.equal(typeof entry.description, 'string');
  }
  const r = makeReason('CUT_HIST_SPIKE', '상세');
  assert.deepEqual(r, {
    code: 'CUT_HIST_SPIKE',
    label: '히스토그램 급변',
    detail: '상세',
  });
  assert.throws(() => makeReason('UNKNOWN_CODE'), Error);
});

test('analyzeMontage와 renderMarkdown은 잘못된 입력을 거부한다', () => {
  assert.throws(() => analyzeMontage(null), TypeError);
  assert.throws(() => analyzeMontage({}), TypeError);
  assert.throws(() => renderMarkdown(null), TypeError);
});

// --- 샘플 파일 기본 검증 ---

test('합성 샘플은 최소 12건이고 ID가 고유하다', () => {
  const files = listSampleFiles();
  assert.ok(files.length >= 12, `샘플 ${files.length}건`);
  const ids = files.map((file) => {
    const s = JSON.parse(fs.readFileSync(path.join(sampleDir, file), 'utf8'));
    assert.equal(file, `${s.id}.json`);
    assert.ok(s.frames.length > 0);
    return s.id;
  });
  assert.equal(new Set(ids).size, ids.length);
});

test('모든 샘플이 유효한 장면·후보·마크다운 결과를 만든다', () => {
  for (const file of listSampleFiles()) {
    const input = JSON.parse(fs.readFileSync(path.join(sampleDir, file), 'utf8'));
    const result = analyzeMontage(input);
    assert.equal(result.id, input.id);
    assert.ok(result.scenes.length >= 1, `${input.id}: 장면 없음`);
    assert.ok(Math.abs(result.scenes[0].start - 0) < EPS, `${input.id}: 시작 0 아님`);
    assert.ok(
      Math.abs(result.scenes[result.scenes.length - 1].end - result.duration) < EPS,
      `${input.id}: 끝 duration 불일치`,
    );
    for (let i = 0; i < result.scenes.length; i += 1) {
      const scene = result.scenes[i];
      assert.ok(scene.end > scene.start || result.duration === 0, `${input.id}: 장면 길이 0`);
      assert.ok(scene.confidence >= 0 && scene.confidence <= 1);
      assert.ok(scene.duration >= 0);
      if (i > 0) {
        assert.ok(Math.abs(scene.start - result.scenes[i - 1].end) < EPS);
      }
      const rep = scene.representativeFrame;
      assert.ok(rep.index >= scene.startFrame && rep.index <= scene.endFrame);
      assert.ok(rep.t >= scene.start - EPS && rep.t <= scene.end + EPS);
      for (const reason of scene.reasons) {
        assert.ok(reason.code && reason.label && reason.detail);
      }
    }
    for (const cand of result.candidates) {
      assert.ok(cand.reasons.length > 0, `${input.id}: 후보 사유 없음`);
      for (const reason of cand.reasons) {
        assert.ok(reason.code && reason.label && reason.detail);
        assert.match(reason.label, /[가-힣]/);
      }
      assert.ok(cand.confidence >= 0 && cand.confidence <= 1);
      assert.ok(['accepted', 'merged', 'rejected'].includes(cand.status));
    }
    const md = renderMarkdown(result);
    assert.match(md, /## 장면 목록/);
    assert.match(md, /## 컷 후보/);
    assert.match(md, /## 경고/);
    assert.ok(md.includes(input.title));
  }
});

// --- 개별 샘플 시나리오 ---

test('깨끗한 하드 컷: 3장면과 한국어 사유 코드', () => {
  const result = analyzeMontage(loadSample('clean-hard-cuts'));
  assert.equal(result.scenes.length, 3);
  assert.deepEqual(
    result.scenes.map((s) => [s.start, s.end]),
    [
      [0, 3],
      [3, 6],
      [6, 9],
    ],
  );
  assert.equal(result.warnings.length, 0);
  assert.equal(result.stats.acceptedCandidateCount, 2);
  for (const cand of acceptedCandidates(result)) {
    assert.ok(cand.reasonCodes.includes('CUT_HIST_SPIKE'));
    assert.ok(cand.reasonCodes.includes('CUT_MOTION_SPIKE'));
    assert.equal(
      cand.reasons.find((r) => r.code === 'CUT_HIST_SPIKE').label,
      '히스토그램 급변',
    );
  }
});

test('깨끗한 하드 컷: 대표 프레임이 장면 프레임 범위 안에 있다', () => {
  const result = analyzeMontage(loadSample('clean-hard-cuts'));
  for (const scene of result.scenes) {
    assert.ok(scene.representativeFrame.index >= scene.startFrame);
    assert.ok(scene.representativeFrame.index <= scene.endFrame);
    assert.ok(scene.confidence > 0.5);
  }
});

test('깨끗한 하드 컷: 마크다운 요약에 제목·장면·사유가 포함된다', () => {
  const input = loadSample('clean-hard-cuts');
  const result = analyzeMontage(input);
  const md = renderMarkdown(result);
  assert.ok(md.includes('# 몬타컷 장면 분할 계획: 깨끗한 하드 컷 3장면'));
  assert.match(md, /\| 1 \| 0\.00s \| 3\.00s \|/);
  assert.ok(md.includes('CUT_HIST_SPIKE(히스토그램 급변)'));
  assert.ok(md.includes('경고 없음'));
});

test('디졸브: 내부 피크를 억제하고 전환 종료 지점에 단일 컷을 만든다', () => {
  const result = analyzeMontage(loadSample('dissolve-transition'));
  assert.equal(result.scenes.length, 2);
  assert.equal(result.scenes[1].start, 5);
  const accepted = acceptedCandidates(result);
  assert.equal(accepted.length, 1);
  assert.equal(accepted[0].kind, 'transition');
  assert.equal(accepted[0].t, 5);
  assert.ok(accepted[0].reasonCodes.includes('TRANSITION_DISSOLVE'));
  assert.equal(result.stats.transitionCount, 1);
  assert.deepEqual(result.stats.transitionKinds, ['dissolve']);
});

test('디졸브: 구간 내부 약한 피크는 오검출 제외 사유로 기록된다', () => {
  const result = analyzeMontage(loadSample('dissolve-transition'));
  const suppressed = result.candidates.filter((c) =>
    c.reasonCodes.includes('TRANSITION_FALSE_POSITIVE'),
  );
  assert.ok(suppressed.length >= 1);
  for (const cand of suppressed) {
    assert.equal(cand.status, 'rejected');
    assert.ok(cand.t >= 4 && cand.t <= 5);
  }
});

test('페이드: 페이드 아웃/인을 하나의 전환으로 병합하고 무음 경계에 둔다', () => {
  const result = analyzeMontage(loadSample('fade-out-in-silence'));
  assert.equal(result.scenes.length, 2);
  assert.equal(result.scenes[1].start, 3);
  const accepted = acceptedCandidates(result);
  assert.equal(accepted.length, 1);
  assert.equal(accepted[0].kind, 'transition');
  assert.ok(accepted[0].reasonCodes.includes('TRANSITION_FADE'));
  assert.ok(accepted[0].reasonCodes.includes('SILENCE_ALIGNED'));
  assert.deepEqual(result.stats.transitionKinds, ['fade']);
  assert.equal(result.stats.silenceRegionCount, 1);
});

test('무음 정렬: 컷이 가까운 무음 경계로 스냅된다', () => {
  const result = analyzeMontage(loadSample('silence-aligned-cut'));
  assert.equal(result.scenes.length, 2);
  assert.equal(result.scenes[1].start, 4.25);
  const accepted = acceptedCandidates(result);
  assert.equal(accepted.length, 1);
  assert.equal(accepted[0].t, 4.25);
  assert.ok(accepted[0].reasonCodes.includes('SILENCE_ALIGNED'));
  assert.equal(accepted[0].snappedFrom.t, 4);
  assert.equal(result.stats.silenceRegionCount, 1);
  assert.equal(result.stats.silenceRegions[0].start, 3.5);
  assert.equal(result.stats.silenceRegions[0].end, 4.25);
});

test('과분할: 경고와 최소 길이 병합 통계가 기록된다', () => {
  const result = analyzeMontage(loadSample('oversegmented-fast-cuts'));
  assert.equal(result.stats.initialAcceptedCount, 7);
  assert.equal(result.stats.oversegmented, true);
  assert.ok(result.warnings.some((w) => w.code === 'OVERSEGMENTATION'));
  assert.ok(result.stats.shortMergedCount >= 2);
  for (const scene of result.scenes) {
    assert.ok(scene.duration >= 1.5 - EPS);
  }
  assert.ok(result.scenes.length < 8);
});

test('과분할: 마크다운에 경고와 과분할 문구가 표시된다', () => {
  const result = analyzeMontage(loadSample('oversegmented-fast-cuts'));
  const md = renderMarkdown(result);
  assert.ok(md.includes('과분할'));
  assert.ok(md.includes('OVERSEGMENTATION'));
  assert.ok(md.includes('과분할 여부: 예'));
});

test('최소 길이 미만 장면: 약한 경계를 제거해 인접 장면과 병합한다', () => {
  const result = analyzeMontage(loadSample('short-scene-merge'));
  assert.equal(result.scenes.length, 3);
  assert.deepEqual(
    result.scenes.map((s) => s.duration),
    [3, 3.5, 3.5],
  );
  const weak = candidateAt(result, 3.75);
  assert.equal(weak.status, 'merged');
  assert.ok(weak.reasonCodes.includes('SHORT_SCENE_MERGED'));
  assert.equal(candidateAt(result, 3).status, 'accepted');
  assert.equal(candidateAt(result, 6.5).status, 'accepted');
  assert.equal(result.stats.shortMergedCount, 1);
  for (const scene of result.scenes) {
    assert.ok(scene.duration >= 1.5 - EPS);
  }
});

test('최대 길이 초과: 중앙 강제 분할 후보를 만들고 모든 장면을 최대 이하로 유지한다', () => {
  const result = analyzeMontage(loadSample('max-length-split'));
  assert.equal(result.scenes.length, 3);
  assert.deepEqual(
    result.scenes.map((s) => [s.start, s.end]),
    [
      [0, 8],
      [8, 14],
      [14, 20],
    ],
  );
  for (const scene of result.scenes) {
    assert.ok(scene.duration <= 10 + EPS);
  }
  const forced = candidateAt(result, 14);
  assert.equal(forced.status, 'accepted');
  assert.equal(forced.kind, 'forced_split');
  assert.equal(forced.synthetic, true);
  assert.ok(forced.reasonCodes.includes('MAX_LENGTH_SPLIT'));
  assert.equal(result.stats.forcedSplitCount, 1);
});

test('존재 변화 컷: 얼굴/객체 변화만으로 수용되고 사유가 기록된다', () => {
  const result = analyzeMontage(loadSample('presence-change-cut'));
  assert.equal(result.scenes.length, 2);
  const accepted = acceptedCandidates(result);
  assert.equal(accepted.length, 1);
  assert.equal(accepted[0].t, 4);
  assert.ok(accepted[0].reasonCodes.includes('CUT_PRESENCE_CHANGE'));
  assert.ok(!accepted[0].reasonCodes.includes('CUT_HIST_SPIKE'));
  assert.ok(!accepted[0].reasonCodes.includes('CUT_MOTION_SPIKE'));
});

test('모션 급증 컷: 모션 사유로 수용된다', () => {
  const result = analyzeMontage(loadSample('motion-spike-cut'));
  assert.equal(result.scenes.length, 2);
  const accepted = acceptedCandidates(result);
  assert.equal(accepted.length, 1);
  assert.ok(accepted[0].reasonCodes.includes('CUT_MOTION_SPIKE'));
  assert.ok(!accepted[0].reasonCodes.includes('CUT_HIST_SPIKE'));
});

test('오디오 급변 컷: 오디오 사유로 수용된다', () => {
  const result = analyzeMontage(loadSample('audio-transient-cut'));
  assert.equal(result.scenes.length, 2);
  const accepted = acceptedCandidates(result);
  assert.equal(accepted.length, 1);
  assert.ok(accepted[0].reasonCodes.includes('CUT_AUDIO_TRANSIENT'));
  assert.ok(!accepted[0].reasonCodes.includes('CUT_MOTION_SPIKE'));
});

test('저신뢰 노이즈: 임계값 미달 피크는 제외되고 장면은 분할되지 않는다', () => {
  const result = analyzeMontage(loadSample('noisy-low-confidence'));
  assert.equal(result.scenes.length, 1);
  assert.equal(acceptedCandidates(result).length, 0);
  assert.equal(result.candidates.length, 3);
  for (const cand of result.candidates) {
    assert.equal(cand.status, 'rejected');
    assert.ok(cand.reasonCodes.includes('BELOW_THRESHOLD'));
  }
  assert.equal(result.warnings.length, 0);
});

test('근접 이중 컷: 더 높은 점수 컷만 남기고 병합 사유를 기록한다', () => {
  const result = analyzeMontage(loadSample('close-double-cut'));
  assert.equal(result.scenes.length, 2);
  assert.equal(result.scenes[1].start, 4);
  assert.equal(result.stats.closeMergedCount, 1);
  const kept = candidateAt(result, 4);
  const merged = candidateAt(result, 4.3);
  assert.equal(kept.status, 'accepted');
  assert.equal(merged.status, 'merged');
  assert.ok(merged.reasonCodes.includes('MERGED_CLOSE_CUTS'));
  assert.equal(merged.mergedInto.t, 4);
});

test('정적 블립: 약한 피크 1개만 제외되고 단일 장면으로 유지된다', () => {
  const result = analyzeMontage(loadSample('static-blip'));
  assert.equal(result.scenes.length, 1);
  assert.equal(result.scenes[0].duration, 15);
  assert.equal(acceptedCandidates(result).length, 0);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].status, 'rejected');
  assert.ok(result.candidates[0].reasonCodes.includes('BELOW_THRESHOLD'));
  assert.equal(result.stats.forcedSplitCount, 0);
  assert.equal(result.warnings.length, 0);
});

test('민감도 낮음/높음: 동일 프레임에서 중간 컷 수용 여부가 달라진다', () => {
  const low = analyzeMontage(loadSample('sensitivity-low'));
  const high = analyzeMontage(loadSample('sensitivity-high'));
  assert.equal(low.scenes.length, 2);
  assert.equal(high.scenes.length, 3);
  assert.equal(acceptedCandidates(low).length, 1);
  assert.equal(acceptedCandidates(high).length, 2);
  assert.equal(candidateAt(low, 5).status, 'rejected');
  assert.ok(candidateAt(low, 5).reasonCodes.includes('BELOW_THRESHOLD'));
  assert.equal(candidateAt(high, 5).status, 'accepted');
  assert.equal(candidateAt(high, 5).kind, 'hard_cut');
});

test('조용한 환경: 무음 구간을 보고하면서도 시각 신호로 컷을 검출한다', () => {
  const result = analyzeMontage(loadSample('quiet-ambient-cut'));
  assert.equal(result.scenes.length, 2);
  assert.equal(result.scenes[1].start, 4);
  assert.equal(result.stats.silenceRegionCount, 1);
  assert.equal(result.stats.silenceRegions[0].duration, 8);
  const accepted = acceptedCandidates(result);
  assert.equal(accepted.length, 1);
  assert.ok(accepted[0].reasonCodes.includes('CUT_HIST_SPIKE'));
  assert.ok(!accepted[0].reasonCodes.includes('SILENCE_ALIGNED'));
});

// --- 커스텀 합성 입력 엣지 케이스 ---

test('복합 신호만으로 임계값을 넘으면 CUT_COMBINED_SIGNAL 사유가 붙는다', () => {
  const frames = makeFrames(8, { audioBase: 0.25 });
  setCut(frames, 4.0, { hist: 0.42, motion: 0.5, audioBase: 0.5 });
  const result = analyzeMontage({
    id: 'combined',
    frames,
    settings: { minSceneSec: 1.5, maxSceneSec: 12, sensitivity: 0.5 },
  });
  const accepted = acceptedCandidates(result);
  assert.equal(accepted.length, 1);
  assert.deepEqual(accepted[0].reasonCodes, ['CUT_COMBINED_SIGNAL']);
  assert.equal(result.scenes.length, 2);
});

test('최대 길이 분할은 중앙 영역의 기존 저신뢰 피크를 승격한다', () => {
  const frames = makeFrames(20, { audioBase: 0.3 });
  const idx = indexAt(frames, 10.0);
  frames[idx].hist = 0.35;
  frames[idx].motion = 0.25;
  const result = analyzeMontage({
    id: 'promote',
    frames,
    settings: { minSceneSec: 1.5, maxSceneSec: 10, sensitivity: 0.5 },
  });
  assert.equal(result.scenes.length, 2);
  assert.deepEqual(
    result.scenes.map((s) => [s.start, s.end]),
    [
      [0, 10],
      [10, 20],
    ],
  );
  const split = candidateAt(result, 10);
  assert.equal(split.status, 'accepted');
  assert.equal(split.kind, 'forced_split');
  assert.equal(split.promotedByMaxLength, true);
  assert.equal(split.synthetic, false);
  assert.ok(split.reasonCodes.includes('BELOW_THRESHOLD'));
  assert.ok(split.reasonCodes.includes('MAX_LENGTH_SPLIT'));
});

test('최대 길이 분할 결과가 최소 길이보다 짧으면 경고와 사유를 남긴다', () => {
  const frames = makeFrames(12, { audioBase: 0.3 });
  const result = analyzeMontage({
    id: 'under-min-split',
    frames,
    settings: { minSceneSec: 4, maxSceneSec: 5, sensitivity: 0.5 },
  });
  assert.ok(result.scenes.length >= 3);
  assert.ok(result.warnings.some((w) => w.code === 'UNDER_MIN_AFTER_MAX_SPLIT'));
  for (const scene of result.scenes) {
    assert.ok(scene.reasonCodes.includes('UNDER_MIN_AFTER_MAX_SPLIT'));
    assert.ok(scene.duration < 4);
  }
});

test('클립 전체가 최소 길이보다 짧으면 단일 장면과 SHORT_CLIP 경고를 남긴다', () => {
  const frames = makeFrames(1.0, { audioBase: 0.3 });
  const result = analyzeMontage({
    id: 'short-clip',
    frames,
    settings: { minSceneSec: 1.5, maxSceneSec: 12, sensitivity: 0.5 },
  });
  assert.equal(result.scenes.length, 1);
  assert.ok(result.scenes[0].reasonCodes.includes('SHORT_CLIP'));
  assert.ok(result.warnings.some((w) => w.code === 'SHORT_CLIP'));
});

test('프레임이 1개인 입력도 예외 없이 단일 장면을 만든다', () => {
  const result = analyzeMontage({
    id: 'single-frame',
    frames: [{ t: 0, hist: 0, audio: 0, motion: 0, face: false, object: false }],
    settings: { minSceneSec: 1.5 },
  });
  assert.equal(result.scenes.length, 1);
  assert.equal(result.duration, 0);
  assert.equal(result.candidates.length, 0);
  assert.equal(result.scenes[0].representativeFrame.index, 0);
  assert.ok(result.warnings.some((w) => w.code === 'SHORT_CLIP'));
});

test('마지막 프레임 피크는 CLIP_EDGE 사유로 제외된다', () => {
  const frames = makeFrames(8, { audioBase: 0.3 });
  const last = frames[frames.length - 1];
  last.hist = 0.85;
  last.motion = 0.7;
  const result = analyzeMontage({
    id: 'edge',
    frames,
    settings: { minSceneSec: 1.5, maxSceneSec: 12, sensitivity: 0.5 },
  });
  assert.equal(result.scenes.length, 1);
  const edge = result.candidates.find((c) => c.frameIndex === frames.length - 1);
  assert.ok(edge);
  assert.equal(edge.status, 'rejected');
  assert.ok(edge.reasonCodes.includes('CLIP_EDGE'));
});

test('무음 경계가 정렬 허용 거리보다 멀면 컷을 스냅하지 않는다', () => {
  const frames = makeFrames(8, { audioBase: 0.3 });
  for (const f of frames) {
    if (f.t >= 1.0 - EPS && f.t <= 1.5 + EPS) f.audio = 0.02;
  }
  setCut(frames, 4.0, {
    hist: 0.85,
    motion: 0.7,
    face: false,
    object: true,
  });
  const result = analyzeMontage({
    id: 'far-silence',
    frames,
    settings: { minSceneSec: 1.5, maxSceneSec: 12, sensitivity: 0.5 },
  });
  assert.equal(result.stats.silenceRegionCount, 1);
  const accepted = acceptedCandidates(result);
  assert.equal(accepted.length, 1);
  assert.equal(accepted[0].t, 4);
  assert.ok(!accepted[0].reasonCodes.includes('SILENCE_ALIGNED'));
  assert.equal(accepted[0].snappedFrom, undefined);
});

test('대표 프레임은 얼굴·객체가 함께 있는 안정 프레임을 고른다', () => {
  const frames = makeFrames(6, { audioBase: 0.3, face: false, object: false });
  const target = indexAt(frames, 3.0);
  frames[target].face = true;
  frames[target].object = true;
  frames[target].motion = 0.03;
  frames[target].audio = 0.55;
  const result = analyzeMontage({
    id: 'rep',
    frames,
    settings: { minSceneSec: 1.5, maxSceneSec: 12, sensitivity: 0.5 },
  });
  assert.equal(result.scenes.length, 1);
  assert.equal(result.scenes[0].representativeFrame.index, target);
  assert.equal(result.scenes[0].representativeFrame.face, true);
  assert.equal(result.scenes[0].representativeFrame.object, true);
});

test('동일 입력에 대한 분석 결과는 결정적이다', () => {
  const input = loadSample('clean-hard-cuts');
  const a = analyzeMontage(input);
  const b = analyzeMontage(input);
  assert.deepEqual(a, b);
  const mdA = renderMarkdown(a);
  const mdB = renderMarkdown(b);
  assert.equal(mdA, mdB);
});

test('설정 override는 입력 settings보다 우선한다', () => {
  const input = loadSample('sensitivity-low');
  const result = analyzeMontage(input, { sensitivity: 0.9 });
  assert.equal(result.settings.sensitivity, 0.9);
  assert.equal(result.scenes.length, 3);
});
