import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIMITS, PRESETS, createState, undo, updateVideo, updateAudio, setNoiseProfile, applyPreset,
  startAnalysis, advanceAnalysis, failAnalysis, cancelAnalysis, markSourceChanged,
  setPreviewRange, setPreviewAB, togglePreviewAB, setPreviewActive,
  estimateCost, serializeState, deserializeState, STATE_VERSION,
} from '../src/modules/denoise-ui.mjs';

test('기본 상태와 프리셋 5종', () => {
  const s = createState();
  assert.equal(s.preset, 'standard');
  assert.deepEqual(Object.keys(PRESETS).sort(), ['indoorLowLight', 'standard', 'strong', 'weak', 'windNoise']);
  assert.equal(s.analysis.status, 'idle');
  assert.equal(s.preview.ab, 'A');
  assert.equal(s.audio.noiseProfile, null);
});

test('영상 파라미터 클램프·타입 거부·미지 키 거부', () => {
  let s = updateVideo(createState(), { strength: 150, temporalMix: -10, detailPreserve: 999, skinToneProtect: false });
  assert.deepEqual(s.video, { strength: 100, temporalMix: 0, detailPreserve: 100, skinToneProtect: false });
  assert.throws(() => updateVideo(s, { strength: NaN }), TypeError);
  assert.throws(() => updateVideo(s, { skinToneProtect: 'yes' }), TypeError);
  assert.throws(() => updateVideo(s, { unknown: 1 }), RangeError);
});

test('오디오 파라미터 클램프와 노이즈 프로파일 구간 제한', () => {
  let s = updateAudio(createState(), { strength: -5, gateThreshold: -99, reverbReduction: true });
  assert.equal(s.audio.strength, 0);
  assert.equal(s.audio.gateThreshold, -60);
  assert.equal(s.audio.reverbReduction, true);
  assert.throws(() => updateAudio(s, { gateThreshold: Infinity }), TypeError);

  s = setNoiseProfile(s, { startSec: -2, endSec: 50 });
  assert.deepEqual(s.audio.noiseProfile, { startSec: 0, endSec: LIMITS.audio.noiseProfileMaxSec });
  s = setNoiseProfile(s, { startSec: 5, endSec: 100 }, { durationSec: 20 });
  assert.deepEqual(s.audio.noiseProfile, { startSec: 5, endSec: 20 });
  assert.throws(() => setNoiseProfile(s, { startSec: 5, endSec: 5 }), RangeError);
  assert.throws(() => setNoiseProfile(s, { startSec: 5, endSec: 6 }, { durationSec: 0 }), RangeError);
});

test('프리셋 적용 후 수동 조정 시 custom 표시', () => {
  let s = createState();
  for (const name of Object.keys(PRESETS)) {
    s = applyPreset(s, name);
    assert.equal(s.preset, name);
    assert.deepEqual(s.video, PRESETS[name].video);
    assert.equal(s.audio.strength, PRESETS[name].audio.strength);
  }
  s = applyPreset(s, 'strong');
  s = updateVideo(s, { strength: PRESETS.strong.video.strength });
  assert.equal(s.preset, 'strong');
  s = updateVideo(s, { strength: 70 });
  assert.equal(s.preset, 'custom');
  s = updateAudio(s, { strength: 10 });
  assert.equal(s.preset, 'custom');
  assert.throws(() => applyPreset(s, 'nope'), RangeError);
});

test('분석 상태 기계: 진행률→완료, 실패, 취소, 잘못된 전이', () => {
  let s = createState();
  assert.throws(() => advanceAnalysis(s, 10), /not running/);
  assert.throws(() => failAnalysis(s), /not running/);
  s = startAnalysis(s, 'clip-1');
  assert.equal(s.analysis.status, 'analyzing');
  assert.throws(() => startAnalysis(s, 'clip-1'), /already running/);
  s = advanceAnalysis(s, 40);
  assert.equal(s.analysis.progress, 40);
  assert.equal(s.analysis.status, 'analyzing');
  s = advanceAnalysis(s, 140);
  assert.equal(s.analysis.status, 'done');
  assert.equal(s.analysis.progress, 100);

  let f = startAnalysis(s, 'clip-2');
  f = failAnalysis(f, '디코드 오류');
  assert.equal(f.analysis.status, 'failed');
  assert.equal(f.analysis.error, '디코드 오류');

  let c = startAnalysis(s, 'clip-3');
  c = cancelAnalysis(c);
  assert.equal(c.analysis.status, 'idle');
  assert.equal(c.analysis.progress, 0);
  assert.equal(c.analysis.needsReanalysis, true);
  assert.equal(cancelAnalysis(c), c);
});

test('원본 구간 변경 시 재분석 필요 표시 및 분석 취소', () => {
  let s = startAnalysis(createState(), 'clip-1');
  s = advanceAnalysis(s, 50);
  const same = markSourceChanged(s, 'clip-1');
  assert.equal(same, s);
  s = markSourceChanged(s, 'clip-2');
  assert.equal(s.analysis.status, 'idle');
  assert.equal(s.analysis.needsReanalysis, true);
  assert.equal(s.analysis.sourceKey, 'clip-2');
  assert.equal(s.analysis.progress, 0);

  let d = startAnalysis(createState(), 'clip-1');
  d = advanceAnalysis(d, 100);
  d = setNoiseProfile(d, { startSec: 0, endSec: 3 });
  assert.equal(d.analysis.status, 'idle');
  assert.equal(d.analysis.needsReanalysis, true);
  assert.equal(setNoiseProfile(createState(), { startSec: 0, endSec: 3 }).analysis.needsReanalysis, false);
});

test('미리보기 A/B 토글과 구간 최대 길이 제한', () => {
  let s = createState();
  s = setPreviewRange(s, { startSec: 2, endSec: 100 });
  assert.deepEqual({ startSec: s.preview.startSec, endSec: s.preview.endSec }, { startSec: 2, endSec: 12 });
  s = setPreviewRange(s, { startSec: 1, endSec: 8 }, { maxSec: 3 });
  assert.deepEqual({ startSec: s.preview.startSec, endSec: s.preview.endSec }, { startSec: 1, endSec: 4 });
  assert.throws(() => setPreviewRange(s, { startSec: 3, endSec: 3 }), RangeError);
  assert.throws(() => setPreviewRange(s, { startSec: 0, endSec: 1 }, { maxSec: 0 }), RangeError);

  s = setPreviewActive(s, true);
  assert.equal(s.preview.active, true);
  assert.equal(togglePreviewAB(s).preview.ab, 'B');
  assert.equal(togglePreviewAB(togglePreviewAB(s)).preview.ab, 'A');
  s = setPreviewAB(s, 'B');
  assert.equal(s.preview.ab, 'B');
  assert.throws(() => setPreviewAB(s, 'C'), RangeError);
  assert.throws(() => setPreviewActive(s, 1), TypeError);
});

test('예상 처리 비용 등급·프록시 권장·디테일 손실 경고', () => {
  const low = estimateCost({ width: 1280, height: 720, durationSec: 10, strength: 30 });
  assert.equal(low.grade, 'low');
  assert.equal(low.proxyRecommended, false);
  assert.equal(low.detailLossWarning, false);

  const mid = estimateCost({ width: 1920, height: 1080, durationSec: 60, strength: 50 });
  assert.equal(mid.relativeCost, 60);
  assert.equal(mid.grade, 'medium');
  assert.equal(mid.proxyRecommended, false);

  const high = estimateCost({ width: 3840, height: 2160, durationSec: 60, strength: 90 });
  assert.equal(high.grade, 'high');
  assert.equal(high.proxyRecommended, true);
  assert.equal(high.detailLossWarning, true);
  assert.equal(estimateCost({ width: 3840, height: 2160, durationSec: 30, strength: 90 }).proxyRecommended, true);
  assert.equal(estimateCost({ width: 3840, height: 2160, durationSec: 5, strength: 90 }).proxyRecommended, false);
  assert.equal(estimateCost({ width: 1920, height: 1080, durationSec: 10, strength: 80 }).detailLossWarning, true);
  assert.throws(() => estimateCost({ width: 0, height: 1080, durationSec: 1, strength: 10 }), RangeError);
  assert.throws(() => estimateCost({ width: 1920, height: 1080, durationSec: -1, strength: 10 }), RangeError);
});

test('직렬화/역직렬화 왕복과 오류 처리', () => {
  let s = createState();
  s = applyPreset(s, 'windNoise');
  s = updateAudio(s, { strength: 55 });
  s = setNoiseProfile(s, { startSec: 1.5, endSec: 4.25 });
  s = startAnalysis(s, 'clip-9');
  s = advanceAnalysis(s, 30);
  s = setPreviewRange(s, { startSec: 0.5, endSec: 6 });
  s = setPreviewAB(s, 'B');
  s = setPreviewActive(s, true);
  const json = serializeState(s);
  assert.equal(JSON.parse(json).version, STATE_VERSION);
  assert.deepEqual(deserializeState(json), s);
  assert.throws(() => deserializeState('{oops'), SyntaxError);
  assert.throws(() => deserializeState(JSON.stringify({ version: 99, state: s })), RangeError);
  assert.throws(() => deserializeState(JSON.stringify({ version: 1, state: { ...s, analysis: { status: 'bad' } } })), RangeError);
});

test('역연산 정보로 이전 상태 복원', () => {
  const s0 = createState();
  const s1 = applyPreset(s0, 'indoorLowLight');
  const s2 = setPreviewRange(s1, { startSec: 0, endSec: 5 });
  const s3 = updateVideo(s2, { strength: 90 });
  assert.equal(s3.preset, 'custom');
  assert.deepEqual(undo(s3), s2);
  assert.deepEqual(undo(s2), s1);
  assert.deepEqual(undo(s1), s0);
  assert.equal(undo(s0), s0);
  assert.deepEqual(undo(deserializeState(serializeState(s3))), s2);
});
