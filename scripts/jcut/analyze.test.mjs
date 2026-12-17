import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeTimeline } from './analyze.mjs';

function clip(overrides = {}) {
  return {
    id: 'c1',
    track: 'V1',
    videoStartMs: 0,
    videoEndMs: 4000,
    audioStartMs: 0,
    audioEndMs: 4000,
    locked: false,
    ...overrides,
  };
}

function policy(overrides = {}) {
  return {
    maxOffsetMs: 300,
    minClipLengthMs: 500,
    allowAudioOverlap: false,
    lockedClipsImmobile: true,
    ...overrides,
  };
}

function codes(result) {
  return result.issues.map((i) => i.code);
}

test('동기 타임라인은 통과 상태와 OK_SYNC 코드를 반환한다', () => {
  const result = analyzeTimeline({ policy: policy(), clips: [clip()] });
  assert.equal(result.status, 'pass');
  assert.equal(result.ok, true);
  assert.equal(result.clips[0].classification, 'sync');
  assert.equal(result.clips[0].status, 'pass');
  assert.equal(result.clips[0].resultCode, 'OK_SYNC');
  assert.equal(result.summary.syncCount, 1);
  assert.equal(result.summary.errorCount, 0);
  assert.equal(result.summary.warningCount, 0);
});

test('한도 이내 J컷은 통과하고 OK_J_CUT 코드를 반환한다', () => {
  const result = analyzeTimeline({
    policy: policy(),
    clips: [clip({ videoStartMs: 200, videoEndMs: 4200, audioStartMs: 0, audioEndMs: 4200 })],
  });
  const c = result.clips[0];
  assert.equal(c.classification, 'j_cut');
  assert.equal(c.leadMs, 200);
  assert.equal(c.status, 'pass');
  assert.equal(c.resultCode, 'OK_J_CUT');
  assert.equal(result.summary.jCutCount, 1);
});

test('한도 이내 L컷은 통과하고 OK_L_CUT 코드를 반환한다', () => {
  const result = analyzeTimeline({
    policy: policy(),
    clips: [clip({ audioEndMs: 4300 })],
  });
  const c = result.clips[0];
  assert.equal(c.classification, 'l_cut');
  assert.equal(c.tailMs, 300);
  assert.equal(c.status, 'pass');
  assert.equal(c.resultCode, 'OK_L_CUT');
  assert.equal(result.summary.lCutCount, 1);
});

test('오프셋이 최대치를 초과하면 WARN_OFFSET_EXCEEDED 경고를 낸다', () => {
  const result = analyzeTimeline({
    policy: policy(),
    clips: [clip({ videoStartMs: 4400, videoEndMs: 8400, audioStartMs: 4000, audioEndMs: 8400 })],
  });
  const c = result.clips[0];
  assert.equal(result.status, 'warning');
  assert.equal(c.status, 'warning');
  assert.equal(c.resultCode, 'WARN_OFFSET_EXCEEDED');
  const issue = c.issues.find((i) => i.code === 'WARN_OFFSET_EXCEEDED');
  assert.equal(issue.severity, 'warning');
  assert.equal(issue.details.side, 'lead');
  assert.equal(issue.details.offsetMs, 400);
  assert.equal(issue.details.maxOffsetMs, 300);
  assert.equal(result.summary.offsetExceededCount, 1);
});

test('L컷 후행 오프셋 초과도 경고로 탐지한다', () => {
  const result = analyzeTimeline({
    policy: policy(),
    clips: [clip({ audioEndMs: 4500 })],
  });
  const issue = result.clips[0].issues.find((i) => i.code === 'WARN_OFFSET_EXCEEDED');
  assert.equal(issue.details.side, 'tail');
  assert.equal(issue.details.offsetMs, 500);
});

test('양쪽 오프셋이 모두 초과하면 경고를 두 번 낸다', () => {
  const result = analyzeTimeline({
    policy: policy(),
    clips: [clip({
      videoStartMs: 500,
      videoEndMs: 4500,
      audioStartMs: 0,
      audioEndMs: 5000,
    })],
  });
  const exceeded = result.clips[0].issues.filter((i) => i.code === 'WARN_OFFSET_EXCEEDED');
  assert.equal(exceeded.length, 2);
  assert.deepEqual(exceeded.map((i) => i.details.side).sort(), ['lead', 'tail']);
  assert.equal(result.clips[0].classification, 'j_l_cut');
});

test('비디오·오디오 구간 불일치는 WARN_RANGE_MISMATCH 경고를 낸다', () => {
  const result = analyzeTimeline({
    policy: policy(),
    clips: [clip({ audioStartMs: 500, audioEndMs: 3500 })],
  });
  const c = result.clips[0];
  assert.equal(c.classification, 'mismatch');
  assert.equal(c.status, 'warning');
  const issue = c.issues.find((i) => i.code === 'WARN_RANGE_MISMATCH');
  assert.equal(issue.details.headUncoveredMs, 500);
  assert.equal(issue.details.tailUncoveredMs, 500);
});

test('음수 비디오/오디오 길이는 오류로 분류한다', () => {
  const result = analyzeTimeline({
    policy: policy(),
    clips: [clip({ videoStartMs: 1000, videoEndMs: 500, audioStartMs: 800, audioEndMs: 400 })],
  });
  assert.equal(result.status, 'error');
  assert.equal(result.clips[0].status, 'error');
  assert.deepEqual(codes(result), ['ERR_NEGATIVE_VIDEO_LENGTH', 'ERR_NEGATIVE_AUDIO_LENGTH']);
  assert.equal(result.summary.negativeLengthCount, 2);
  assert.equal(result.summary.errorClipCount, 1);
});

test('시간값이 누락된 클립은 ERR_INVALID_CLIP 오류를 낸다', () => {
  const result = analyzeTimeline({
    policy: policy(),
    clips: [{ id: 'bad', track: 'V1', videoStartMs: 0, videoEndMs: 4000, audioStartMs: 0 }],
  });
  const c = result.clips[0];
  assert.equal(c.classification, 'invalid');
  assert.equal(c.status, 'error');
  assert.equal(c.resultCode, 'ERR_INVALID_CLIP');
  assert.deepEqual(c.issues[0].details.missingFields, ['audioEndMs']);
  assert.equal(c.suggestion.possible, false);
});

test('최소 클립 길이 미만은 비디오/오디오 각각 경고한다', () => {
  const result = analyzeTimeline({
    policy: policy({ minClipLengthMs: 1000 }),
    clips: [clip({ videoEndMs: 600, audioEndMs: 700 })],
  });
  const shortIssues = result.clips[0].issues.filter((i) => i.code === 'WARN_CLIP_TOO_SHORT');
  assert.equal(shortIssues.length, 2);
  assert.deepEqual(shortIssues.map((i) => i.details.field).sort(), ['audio', 'video']);
  assert.equal(result.summary.clipTooShortCount, 2);
});

test('잠금 클립은 정렬 제안이 차단되고 경고를 낸다', () => {
  const result = analyzeTimeline({
    policy: policy(),
    clips: [clip({
      id: 'locked1',
      locked: true,
      videoStartMs: 4400,
      videoEndMs: 8400,
      audioStartMs: 4000,
      audioEndMs: 8400,
    })],
  });
  const c = result.clips[0];
  assert.equal(c.suggestion.blocked, true);
  assert.deepEqual(c.suggestion.after, { audioStartMs: 4000, audioEndMs: 8400 });
  assert.ok(c.issues.some((i) => i.code === 'WARN_LOCKED_ALIGNMENT_BLOCKED'));
  assert.equal(result.summary.lockedBlockedCount, 1);
});

test('lockedClipsImmobile=false이면 잠금 클립도 이동 제안한다', () => {
  const result = analyzeTimeline({
    policy: policy({ lockedClipsImmobile: false }),
    clips: [clip({
      id: 'locked1',
      locked: true,
      videoStartMs: 4400,
      videoEndMs: 8400,
      audioStartMs: 4000,
      audioEndMs: 8400,
    })],
  });
  const c = result.clips[0];
  assert.equal(c.suggestion.blocked, false);
  assert.equal(c.suggestion.after.audioStartMs, 4100);
  assert.ok(!c.issues.some((i) => i.code === 'WARN_LOCKED_ALIGNMENT_BLOCKED'));
});

test('정렬 제안이 최소 길이를 위반하면 경고를 낸다', () => {
  const result = analyzeTimeline({
    policy: policy({ maxOffsetMs: 300, minClipLengthMs: 850 }),
    clips: [clip({
      id: 'ml',
      videoStartMs: 2200,
      videoEndMs: 2700,
      audioStartMs: 1800,
      audioEndMs: 2700,
    })],
  });
  const c = result.clips[0];
  assert.equal(c.suggestion.minLengthViolation, true);
  assert.equal(c.suggestion.resultingAudioDurationMs, 800);
  const issue = c.issues.find((i) => i.code === 'WARN_SUGGESTION_MIN_LENGTH_VIOLATION');
  assert.equal(issue.severity, 'warning');
  assert.equal(result.summary.minLengthViolationCount, 1);
});

test('인접 오디오 겹침과 빈틈을 탐지하고 클립 상태에 반영한다', () => {
  const overlapResult = analyzeTimeline({
    policy: policy(),
    clips: [
      clip({ id: 'a', videoEndMs: 4000, audioEndMs: 4100 }),
      clip({ id: 'b', videoStartMs: 4000, videoEndMs: 8000, audioStartMs: 3900, audioEndMs: 8000 }),
    ],
  });
  assert.equal(overlapResult.status, 'warning');
  assert.equal(overlapResult.summary.overlapCount, 1);
  assert.equal(overlapResult.clips[1].status, 'warning');
  assert.equal(overlapResult.clips[1].resultCode, 'WARN_AUDIO_OVERLAP');

  const gapResult = analyzeTimeline({
    policy: policy(),
    clips: [
      clip({ id: 'a' }),
      clip({ id: 'b', videoStartMs: 4500, videoEndMs: 8500, audioStartMs: 4500, audioEndMs: 8500 }),
    ],
  });
  assert.equal(gapResult.summary.gapCount, 1);
  assert.equal(gapResult.adjacency[0].suggestion.adjustedClipId, 'b');
});

test('빈 타임라인은 통과 상태와 INFO_EMPTY_TIMELINE 안내를 반환한다', () => {
  const result = analyzeTimeline({ policy: policy(), clips: [] });
  assert.equal(result.status, 'pass');
  assert.equal(result.ok, true);
  assert.equal(result.summary.clipCount, 0);
  assert.equal(result.clips.length, 0);
  assert.deepEqual(result.globalIssues.map((i) => i.code), ['INFO_EMPTY_TIMELINE']);
  assert.equal(result.globalIssues[0].severity, 'pass');
});

test('클립 배열을 직접 입력해도 기본 정책으로 분석한다', () => {
  const result = analyzeTimeline([clip()]);
  assert.equal(result.status, 'pass');
  assert.equal(result.policy.maxOffsetMs, 300);
  assert.equal(result.clips[0].id, 'c1');
});

test('id와 track이 없으면 기본값을 부여한다', () => {
  const result = analyzeTimeline({
    policy: policy(),
    clips: [{ videoStartMs: 0, videoEndMs: 4000, audioStartMs: 0, audioEndMs: 4000 }],
  });
  assert.equal(result.clips[0].id, 'clip-1');
  assert.equal(result.clips[0].track, 'V1');
  assert.equal(result.clips[0].locked, false);
});

test('분석 결과에 마크다운 요약이 포함된다', () => {
  const result = analyzeTimeline({ policy: policy(), clips: [clip()] });
  assert.equal(typeof result.markdown, 'string');
  assert.match(result.markdown, /몬타컷 J컷·L컷 오디오 오프셋 정합 검사 결과/);
  assert.match(result.markdown, /OK_SYNC/);
});

test('요약 카운트가 클립 분류와 발견 사항을 정확히 집계한다', () => {
  const result = analyzeTimeline({
    policy: policy(),
    clips: [
      clip({ id: 'a', videoStartMs: 200, videoEndMs: 4200, audioStartMs: 0, audioEndMs: 4200 }),
      clip({ id: 'b', videoStartMs: 4200, videoEndMs: 8200, audioStartMs: 4200, audioEndMs: 8600 }),
      clip({ id: 'c', videoStartMs: 9000, videoEndMs: 13000, audioStartMs: 9500, audioEndMs: 12500 }),
    ],
  });
  assert.equal(result.summary.clipCount, 3);
  assert.equal(result.summary.jCutCount, 1);
  assert.equal(result.summary.lCutCount, 1);
  assert.equal(result.summary.mismatchCount, 1);
  assert.equal(result.summary.offsetExceededCount, 1);
  assert.equal(result.summary.gapCount, 1);
  assert.equal(result.summary.rangeMismatchCount, 1);
  assert.equal(result.summary.status, 'warning');
});

test('입력 클립 객체를 변형하지 않는다', () => {
  const inputClip = clip();
  const snapshot = JSON.stringify(inputClip);
  analyzeTimeline({ policy: policy(), clips: [inputClip] });
  assert.equal(JSON.stringify(inputClip), snapshot);
});
