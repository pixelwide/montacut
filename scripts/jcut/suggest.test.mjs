import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeClipGeometry } from './classify.mjs';
import { buildClipSuggestion } from './suggest.mjs';
import { normalizePolicy } from './policy.mjs';

function make(clipOverrides = {}, policyOverrides = {}) {
  const clip = {
    id: 'c1',
    track: 'V1',
    videoStartMs: 0,
    videoEndMs: 4000,
    audioStartMs: 0,
    audioEndMs: 4000,
    locked: false,
    ...clipOverrides,
  };
  const policy = normalizePolicy(policyOverrides);
  return { clip, geometry: analyzeClipGeometry(clip), policy };
}

test('동기 클립은 정렬 제안이 필요 없다', () => {
  const { clip, geometry, policy } = make();
  const s = buildClipSuggestion(clip, geometry, policy);
  assert.equal(s.required, false);
  assert.equal(s.blocked, false);
  assert.equal(s.possible, true);
  assert.equal(s.reasonCode, 'SUGGEST_NONE');
  assert.equal(s.resultingAudioDurationMs, 4000);
});

test('한도 이내 정상 J컷은 그대로 유지한다', () => {
  const { clip, geometry, policy } = make({
    videoStartMs: 4200,
    videoEndMs: 8200,
    audioStartMs: 4000,
    audioEndMs: 8200,
  });
  const s = buildClipSuggestion(clip, geometry, policy);
  assert.equal(s.required, false);
  assert.equal(s.candidate.audioStartMs, 4000);
  assert.equal(s.candidate.audioEndMs, 8200);
});

test('한도 이내 정상 L컷은 그대로 유지한다', () => {
  const { clip, geometry, policy } = make({
    videoStartMs: 0,
    videoEndMs: 4000,
    audioStartMs: 0,
    audioEndMs: 4250,
  });
  const s = buildClipSuggestion(clip, geometry, policy);
  assert.equal(s.required, false);
  assert.equal(s.candidate.audioEndMs, 4250);
});

test('J컷 오프셋 초과 시 최대 오프셋 한도로 당긴다', () => {
  const { clip, geometry, policy } = make({
    videoStartMs: 4400,
    videoEndMs: 8400,
    audioStartMs: 4000,
    audioEndMs: 8400,
  }, { maxOffsetMs: 300 });
  const s = buildClipSuggestion(clip, geometry, policy);
  assert.equal(s.required, true);
  assert.equal(s.possible, true);
  assert.equal(s.after.audioStartMs, 4100);
  assert.equal(s.after.audioEndMs, 8400);
  assert.equal(s.trimStartMs, 100);
  assert.equal(s.resultingAudioDurationMs, 4300);
  assert.equal(s.minLengthViolation, false);
  assert.equal(s.reasonCode, 'SUGGEST_ALIGN_AUDIO');
});

test('L컷 오프셋 초과 시 최대 오프셋 한도로 늘린다', () => {
  const { clip, geometry, policy } = make({
    audioEndMs: 4500,
  }, { maxOffsetMs: 300 });
  const s = buildClipSuggestion(clip, geometry, policy);
  assert.equal(s.required, true);
  assert.equal(s.after.audioEndMs, 4300);
  assert.equal(s.trimEndMs, 200);
});

test('구간 불일치 클립은 오디오 양끝을 비디오 구간에 맞춘다', () => {
  const { clip, geometry, policy } = make({
    audioStartMs: 500,
    audioEndMs: 3500,
  });
  const s = buildClipSuggestion(clip, geometry, policy);
  assert.equal(s.required, true);
  assert.deepEqual(s.after, { audioStartMs: 0, audioEndMs: 4000 });
});

test('비디오 길이가 음수이면 제안 불가로 표시한다', () => {
  const { clip, geometry, policy } = make({
    videoStartMs: 1000,
    videoEndMs: 500,
    audioStartMs: 800,
    audioEndMs: 400,
  });
  const s = buildClipSuggestion(clip, geometry, policy);
  assert.equal(s.required, true);
  assert.equal(s.possible, false);
  assert.equal(s.candidate, null);
  assert.equal(s.after, null);
  assert.equal(s.reasonCode, 'ERR_NEGATIVE_VIDEO_LENGTH');
});

test('오디오 길이만 음수이면 비디오 구간으로 정렬 제안이 가능하다', () => {
  const { clip, geometry, policy } = make({
    audioStartMs: 800,
    audioEndMs: 400,
  });
  const s = buildClipSuggestion(clip, geometry, policy);
  assert.equal(s.required, true);
  assert.equal(s.possible, true);
  assert.deepEqual(s.after, { audioStartMs: 0, audioEndMs: 4000 });
});

test('잠금 클립은 lockedClipsImmobile=true일 때 제안이 차단된다', () => {
  const { clip, geometry, policy } = make({
    locked: true,
    videoStartMs: 4400,
    videoEndMs: 8400,
    audioStartMs: 4000,
    audioEndMs: 8400,
  });
  const s = buildClipSuggestion(clip, geometry, policy);
  assert.equal(s.required, true);
  assert.equal(s.blocked, true);
  assert.deepEqual(s.after, { audioStartMs: 4000, audioEndMs: 8400 });
  assert.deepEqual(s.candidate, { audioStartMs: 4100, audioEndMs: 8400 });
  assert.equal(s.reasonCode, 'WARN_LOCKED_ALIGNMENT_BLOCKED');
});

test('잠금 클립도 lockedClipsImmobile=false이면 이동 제안한다', () => {
  const { clip, geometry, policy } = make({
    locked: true,
    videoStartMs: 4400,
    videoEndMs: 8400,
    audioStartMs: 4000,
    audioEndMs: 8400,
  }, { lockedClipsImmobile: false });
  const s = buildClipSuggestion(clip, geometry, policy);
  assert.equal(s.required, true);
  assert.equal(s.blocked, false);
  assert.equal(s.after.audioStartMs, 4100);
});

test('정렬 제안 적용 결과가 최소 길이보다 짧으면 위반으로 표시한다', () => {
  const { clip, geometry, policy } = make({
    videoStartMs: 2200,
    videoEndMs: 2700,
    audioStartMs: 1800,
    audioEndMs: 2700,
  }, { maxOffsetMs: 300, minClipLengthMs: 850 });
  const s = buildClipSuggestion(clip, geometry, policy);
  assert.equal(s.required, true);
  assert.equal(s.after.audioStartMs, 1900);
  assert.equal(s.resultingAudioDurationMs, 800);
  assert.equal(s.minLengthViolation, true);
  assert.equal(s.reasonCode, 'SUGGEST_ALIGN_AUDIO');
});

test('차단된 제안도 후보 기준 최소 길이 위반 여부를 계산한다', () => {
  const { clip, geometry, policy } = make({
    locked: true,
    videoStartMs: 2200,
    videoEndMs: 2700,
    audioStartMs: 1800,
    audioEndMs: 2700,
  }, { maxOffsetMs: 300, minClipLengthMs: 850 });
  const s = buildClipSuggestion(clip, geometry, policy);
  assert.equal(s.blocked, true);
  assert.equal(s.minLengthViolation, false);
  assert.equal(s.candidateMinLengthViolation, true);
});
