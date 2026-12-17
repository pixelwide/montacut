import test from 'node:test';
import assert from 'node:assert/strict';
import { planTransitions, normalizePolicy, ISSUE_CODES } from './handle-index.mjs';

function clip(start, duration, handleBefore = 1, handleAfter = 1, id) {
  return { id: id ?? `clip-${start}`, start, duration, handleBefore, handleAfter };
}

function codes(plan) {
  return plan.issues.map((item) => item.code);
}

function twoClips({ duration = 4, handleBefore = 1, handleAfter = 1 } = {}) {
  return [
    clip(0, duration, handleBefore, handleAfter, 'a'),
    clip(duration, duration, handleBefore, handleAfter, 'b'),
  ];
}

test('정상 디졸브: 이슈 없이 통과하고 계획 구조를 반환', () => {
  const plan = planTransitions({
    clips: [clip(0, 4, 0.5, 0.5), clip(4, 4, 0.5, 0.5), clip(8, 4, 0.5, 0.5)],
    transitions: [
      { boundary: 0, type: 'dissolve', duration: 0.6, alignment: 'center', audioCrossfade: 0.6 },
      { boundary: 1, type: 'dissolve', duration: 0.6, alignment: 'center', audioCrossfade: 0.6 },
    ],
  });
  assert.equal(plan.summary.ok, true);
  assert.equal(plan.summary.errorCount, 0);
  assert.equal(plan.summary.warningCount, 0);
  assert.equal(plan.transitions.length, 2);
  assert.equal(plan.clips.length, 3);
  assert.equal(plan.clipUsage.length, 3);
  assert.equal(plan.version, '1.0');
  assert.equal(plan.policy.fps, 30);
});

test('center 정렬: 소비량 D/2, 구간, 유효 컷 계산', () => {
  const plan = planTransitions({
    clips: twoClips(),
    transitions: [{ boundary: 0, type: 'dissolve', duration: 0.6, alignment: 'center' }],
  });
  const t = plan.transitions[0];
  assert.deepEqual(t.consumes, {
    left: { clipIndex: 0, handle: 'handleAfter', amount: 0.3 },
    right: { clipIndex: 1, handle: 'handleBefore', amount: 0.3 },
  });
  assert.deepEqual(t.interval, { start: 3.7, end: 4.3 });
  assert.equal(t.effectiveCut, 4);
  assert.equal(t.valid, true);
  assert.equal(t.audioCrossfade, 0.6);
});

test('start 정렬: 왼쪽 핸들 D 소비, 구간 [b, b+D], 유효 컷 b+D/2', () => {
  const plan = planTransitions({
    clips: twoClips(),
    transitions: [{ boundary: 0, type: 'wipe', duration: 0.6, alignment: 'start' }],
  });
  const t = plan.transitions[0];
  assert.equal(t.consumes.left.amount, 0.6);
  assert.equal(t.consumes.right.amount, 0);
  assert.deepEqual(t.interval, { start: 4, end: 4.6 });
  assert.equal(t.effectiveCut, 4.3);
  assert.equal(plan.clipUsage[0].tailConsumed, 0.6);
  assert.equal(plan.clipUsage[1].headConsumed, 0);
});

test('end 정렬: 오른쪽 핸들 D 소비, 구간 [b-D, b], 유효 컷 b-D/2', () => {
  const plan = planTransitions({
    clips: twoClips(),
    transitions: [{ boundary: 0, type: 'dip', duration: 0.6, alignment: 'end' }],
  });
  const t = plan.transitions[0];
  assert.equal(t.consumes.left.amount, 0);
  assert.equal(t.consumes.right.amount, 0.6);
  assert.deepEqual(t.interval, { start: 3.4, end: 4 });
  assert.equal(t.effectiveCut, 3.7);
  assert.equal(plan.clipUsage[0].tailConsumed, 0);
  assert.equal(plan.clipUsage[1].headConsumed, 0.6);
});

test('cut: 길이 0, 핸들 소비 0, 유효 컷은 경계 그대로', () => {
  const plan = planTransitions({
    clips: twoClips(),
    transitions: [{ boundary: 0, type: 'cut', duration: 0, alignment: 'center' }],
  });
  const t = plan.transitions[0];
  assert.equal(plan.summary.ok, true);
  assert.equal(t.duration, 0);
  assert.equal(t.audioCrossfade, 0);
  assert.equal(t.interval.start, 4);
  assert.equal(t.interval.end, 4);
  assert.equal(t.effectiveCut, 4);
  assert.equal(t.consumes.left.amount, 0);
  assert.equal(t.consumes.right.amount, 0);
  assert.equal(t.suggestedMaxDuration, null);
});

test('클립 사용량: 가운데 클립의 앞/뒤 소비를 합산', () => {
  const plan = planTransitions({
    clips: [clip(0, 4, 0.5, 0.5), clip(4, 4, 0.5, 0.5), clip(8, 4, 0.5, 0.5)],
    transitions: [
      { boundary: 0, type: 'dissolve', duration: 0.6, alignment: 'center' },
      { boundary: 1, type: 'dissolve', duration: 0.6, alignment: 'center' },
    ],
  });
  const middle = plan.clipUsage[1];
  assert.equal(middle.headConsumed, 0.3);
  assert.equal(middle.tailConsumed, 0.3);
  assert.equal(middle.headRemaining, 0.2);
  assert.equal(middle.tailRemaining, 0.2);
  assert.equal(middle.headMarginOk, true);
  assert.equal(middle.tailMarginOk, true);
  assert.equal(plan.clipUsage[0].tailConsumed, 0.3);
  assert.equal(plan.clipUsage[2].headConsumed, 0.3);
});

test('핸들 부족: 필요량·가용량·부족량과 최대 길이 제안을 기록', () => {
  const plan = planTransitions({
    clips: [clip(0, 2, 0.5, 0.2), clip(2, 2, 0.3, 0.1), clip(4, 2, 0.2, 0.5)],
    transitions: [{ boundary: 0, type: 'dissolve', duration: 1.5, alignment: 'start' }],
  });
  const issue = plan.issues.find((item) => item.code === ISSUE_CODES.HANDLE_SHORTAGE);
  assert.ok(issue);
  assert.equal(issue.severity, 'error');
  assert.equal(issue.clipIndex, 0);
  assert.equal(issue.side, 'after');
  assert.equal(issue.needed, 1.5);
  assert.equal(issue.available, 0.2);
  assert.equal(issue.shortfall, 1.3);
  assert.equal(issue.requiredWithMargin, 1.55);
  // (0.2 - 0.05) = 0.15 -> 30fps에서 4프레임 = 0.133333333
  assert.ok(Math.abs(issue.suggestedMaxDuration - 4 / 30) < 1e-9);
  assert.equal(plan.transitions[0].valid, false);
  assert.equal(plan.summary.ok, false);
});

test('최소 핸들 여유 미달: 오류가 아닌 경고 HANDLE_MARGIN_LOW', () => {
  const plan = planTransitions({
    clips: [clip(0, 4, 0.5, 0.32), clip(4, 4, 0.5, 0.5)],
    transitions: [{ boundary: 0, type: 'dissolve', duration: 0.6, alignment: 'center' }],
  });
  const issue = plan.issues.find((item) => item.code === ISSUE_CODES.HANDLE_MARGIN_LOW);
  assert.ok(issue);
  assert.equal(issue.severity, 'warning');
  assert.equal(issue.clipIndex, 0);
  assert.equal(issue.consumed, 0.3);
  assert.equal(issue.remaining, 0.02);
  assert.equal(plan.summary.ok, true);
  assert.equal(plan.summary.errorCount, 0);
  assert.equal(plan.summary.warningCount, 1);
  assert.equal(plan.clipUsage[0].tailMarginOk, false);
});

test('핸들 소비가 0인 쪽은 여유 부족 경고를 내지 않음', () => {
  const plan = planTransitions({
    clips: [clip(0, 4, 0.5, 1), clip(4, 4, 0.01, 0.5)],
    transitions: [{ boundary: 0, type: 'dissolve', duration: 0.6, alignment: 'start' }],
  });
  assert.equal(plan.summary.warningCount, 0);
  assert.equal(plan.clipUsage[1].headMarginOk, true);
});

test('트랜지션이 클립보다 길면 TRANSITION_EXCEEDS_CLIP', () => {
  const plan = planTransitions({
    clips: [clip(0, 1, 2, 2), clip(1, 1, 2, 2)],
    transitions: [{ boundary: 0, type: 'dissolve', duration: 1.2, alignment: 'center' }],
  });
  const issue = plan.issues.find((item) => item.code === ISSUE_CODES.TRANSITION_EXCEEDS_CLIP);
  assert.ok(issue);
  assert.deepEqual(issue.sides, ['left', 'right']);
  assert.equal(issue.duration, 1.2);
});

test('정책 최대 트랜지션 길이 초과는 EXCEEDS_MAX_DURATION', () => {
  const plan = planTransitions({
    clips: twoClips(),
    transitions: [{ boundary: 0, type: 'dissolve', duration: 0.6, alignment: 'center' }],
    policy: { maxTransitionDuration: 0.5 },
  });
  assert.ok(codes(plan).includes(ISSUE_CODES.EXCEEDS_MAX_DURATION));
  assert.equal(plan.summary.errorCount, 1);
});

test('비컷 트랜지션 길이 0은 INVALID_DURATION', () => {
  const plan = planTransitions({
    clips: twoClips(),
    transitions: [{ boundary: 0, type: 'dissolve', duration: 0, alignment: 'center' }],
  });
  assert.deepEqual(codes(plan), [ISSUE_CODES.INVALID_DURATION]);
  assert.equal(plan.transitions[0].duration, 0);
});

test('음수 트랜지션 길이는 INVALID_DURATION', () => {
  const plan = planTransitions({
    clips: twoClips(),
    transitions: [{ boundary: 0, type: 'dissolve', duration: -0.2, alignment: 'center' }],
  });
  assert.deepEqual(codes(plan), [ISSUE_CODES.INVALID_DURATION]);
});

test('컷 길이가 0이 아니면 INVALID_CUT_DURATION', () => {
  const plan = planTransitions({
    clips: twoClips(),
    transitions: [{ boundary: 0, type: 'cut', duration: 0.2, alignment: 'center' }],
  });
  assert.deepEqual(codes(plan), [ISSUE_CODES.INVALID_CUT_DURATION]);
});

test('음수 컷 길이는 INVALID_DURATION', () => {
  const plan = planTransitions({
    clips: twoClips(),
    transitions: [{ boundary: 0, type: 'cut', duration: -0.2, alignment: 'center' }],
  });
  assert.ok(codes(plan).includes(ISSUE_CODES.INVALID_DURATION));
  assert.ok(!codes(plan).includes(ISSUE_CODES.INVALID_CUT_DURATION));
});

test('경계 인덱스가 음수이면 BOUNDARY_OUT_OF_RANGE', () => {
  const plan = planTransitions({
    clips: twoClips(),
    transitions: [{ boundary: -1, type: 'dissolve', duration: 0.4 }],
  });
  assert.ok(codes(plan).includes(ISSUE_CODES.BOUNDARY_OUT_OF_RANGE));
  assert.equal(plan.transitions[0].interval, null);
  assert.equal(plan.transitions[0].effectiveCut, null);
});

test('경계 인덱스가 클립 수 범위를 넘으면 BOUNDARY_OUT_OF_RANGE', () => {
  const plan = planTransitions({
    clips: twoClips(),
    transitions: [{ boundary: 1, type: 'dissolve', duration: 0.4 }],
  });
  assert.ok(codes(plan).includes(ISSUE_CODES.BOUNDARY_OUT_OF_RANGE));
  assert.equal(plan.transitions[0].consumes, null);
});

test('경계 인덱스가 정수가 아니면 BOUNDARY_OUT_OF_RANGE', () => {
  const plan = planTransitions({
    clips: twoClips(),
    transitions: [{ boundary: 0.5, type: 'dissolve', duration: 0.4 }],
  });
  assert.ok(codes(plan).includes(ISSUE_CODES.BOUNDARY_OUT_OF_RANGE));
});

test('같은 경계 중복 트랜지션은 DUPLICATE_BOUNDARY', () => {
  const plan = planTransitions({
    clips: twoClips(),
    transitions: [
      { boundary: 0, type: 'dissolve', duration: 0.4, alignment: 'center' },
      { boundary: 0, type: 'wipe', duration: 0.4, alignment: 'center' },
    ],
  });
  const duplicates = plan.issues.filter((item) => item.code === ISSUE_CODES.DUPLICATE_BOUNDARY);
  assert.equal(duplicates.length, 1);
  assert.equal(duplicates[0].transitionIndex, 1);
  // 두 트랜지션 소비가 모두 누적된다.
  assert.equal(plan.clipUsage[0].tailConsumed, 0.4);
  assert.equal(plan.clipUsage[1].headConsumed, 0.4);
});

test('오디오 크로스페이드 불일치는 AUDIO_VIDEO_LENGTH_MISMATCH', () => {
  const plan = planTransitions({
    clips: twoClips({ duration: 3 }),
    transitions: [
      { boundary: 0, type: 'dissolve', duration: 0.4, alignment: 'center', audioCrossfade: 0.2 },
    ],
  });
  assert.deepEqual(codes(plan), [ISSUE_CODES.AUDIO_VIDEO_LENGTH_MISMATCH]);
  const issue = plan.issues[0];
  assert.equal(issue.severity, 'error');
  assert.equal(issue.duration, 0.4);
  assert.equal(issue.audioCrossfade, 0.2);
  assert.equal(issue.difference, -0.2);
});

test('오디오 크로스페이드 음수는 INVALID_AUDIO_CROSSFADE', () => {
  const plan = planTransitions({
    clips: twoClips(),
    transitions: [
      { boundary: 0, type: 'dissolve', duration: 0.4, alignment: 'center', audioCrossfade: -0.1 },
    ],
  });
  const found = codes(plan);
  assert.ok(found.includes(ISSUE_CODES.INVALID_AUDIO_CROSSFADE));
  assert.ok(found.includes(ISSUE_CODES.AUDIO_VIDEO_LENGTH_MISMATCH));
});

test('인접 경계 트랜지션 겹침은 TRANSITION_OVERLAP', () => {
  const plan = planTransitions({
    clips: [clip(0, 2, 2, 2), clip(2, 2, 2, 2), clip(4, 2, 2, 2)],
    transitions: [
      { boundary: 0, type: 'dissolve', duration: 1.5, alignment: 'start' },
      { boundary: 1, type: 'wipe', duration: 1.0, alignment: 'end' },
    ],
  });
  const overlap = plan.issues.filter((item) => item.code === ISSUE_CODES.TRANSITION_OVERLAP);
  assert.equal(overlap.length, 1);
  assert.equal(overlap[0].overlapSeconds, 0.5);
  assert.equal(overlap[0].clipIndex, 1);
  assert.equal(plan.transitions[0].valid, false);
  assert.equal(plan.transitions[1].valid, false);
});

test('구간이 정확히 맞닿으면 겹침으로 보지 않음', () => {
  const plan = planTransitions({
    clips: [clip(0, 2, 2, 2), clip(2, 2, 2, 2), clip(4, 2, 2, 2)],
    transitions: [
      { boundary: 0, type: 'dissolve', duration: 1.0, alignment: 'start' },
      { boundary: 1, type: 'wipe', duration: 1.0, alignment: 'end' },
    ],
  });
  assert.equal(plan.summary.errorCount, 0);
  assert.equal(plan.summary.warningCount, 0);
  assert.equal(plan.summary.ok, true);
});

test('프레임 경계 오차는 FRAME_MISALIGNMENT 경고', () => {
  const plan = planTransitions({
    clips: twoClips(),
    transitions: [{ boundary: 0, type: 'dissolve', duration: 0.25, alignment: 'center' }],
  });
  const issue = plan.issues.find((item) => item.code === ISSUE_CODES.FRAME_MISALIGNMENT);
  assert.ok(issue);
  assert.equal(issue.severity, 'warning');
  assert.equal(issue.fps, 30);
  assert.ok(issue.maxAbsOffset > 0);
  assert.equal(plan.summary.ok, true);
  assert.equal(plan.transitions[0].frameAlignment.aligned, false);
});

test('프레임에 정렬되면 FRAME_MISALIGNMENT 경고 없음', () => {
  const plan = planTransitions({
    clips: twoClips(),
    transitions: [{ boundary: 0, type: 'dissolve', duration: 0.4, alignment: 'center' }],
  });
  assert.equal(plan.transitions[0].frameAlignment.aligned, true);
  assert.ok(!codes(plan).includes(ISSUE_CODES.FRAME_MISALIGNMENT));
});

test('클립 타임라인 불연속은 CLIP_TIMELINE_MISMATCH 경고', () => {
  const plan = planTransitions({
    clips: [clip(0, 3, 0.5, 0.5), clip(4, 3, 0.5, 0.5)],
    transitions: [],
  });
  const issue = plan.issues.find((item) => item.code === ISSUE_CODES.CLIP_TIMELINE_MISMATCH);
  assert.ok(issue);
  assert.equal(issue.severity, 'warning');
  assert.equal(issue.clipIndex, 1);
  assert.equal(issue.difference, 1);
  assert.equal(plan.summary.ok, true);
});

test('유효하지 않은 클립 필드는 INVALID_CLIP', () => {
  const plan = planTransitions({
    clips: [{ start: 0, duration: 0, handleBefore: 0.5, handleAfter: 0.5 }],
    transitions: [],
  });
  const issue = plan.issues.find((item) => item.code === ISSUE_CODES.INVALID_CLIP);
  assert.ok(issue);
  assert.deepEqual(issue.fields, ['duration']);
  assert.equal(plan.summary.ok, false);
});

test('알 수 없는 트랜지션 종류는 INVALID_TYPE', () => {
  const plan = planTransitions({
    clips: twoClips(),
    transitions: [{ boundary: 0, type: 'flash', duration: 0.4, alignment: 'center' }],
  });
  assert.deepEqual(codes(plan), [ISSUE_CODES.INVALID_TYPE]);
});

test('알 수 없는 정렬은 INVALID_ALIGNMENT', () => {
  const plan = planTransitions({
    clips: twoClips(),
    transitions: [{ boundary: 0, type: 'dissolve', duration: 0.4, alignment: 'left' }],
  });
  assert.deepEqual(codes(plan), [ISSUE_CODES.INVALID_ALIGNMENT]);
});

test('normalizePolicy: 기본값 병합 및 잘못된 정책 거부', () => {
  assert.deepEqual(normalizePolicy(), { minHandleMargin: 0.05, maxTransitionDuration: 2, fps: 30 });
  assert.throws(() => normalizePolicy({ fps: 0 }), RangeError);
  assert.throws(() => normalizePolicy({ minHandleMargin: -1 }), RangeError);
  assert.throws(() => normalizePolicy({ maxTransitionDuration: 0 }), RangeError);
  assert.throws(() => normalizePolicy('bad'), TypeError);
});

test('planTransitions: 잘못된 입력 구조는 TypeError', () => {
  assert.throws(() => planTransitions(null), TypeError);
  assert.throws(() => planTransitions({ clips: 'x', transitions: [] }), TypeError);
  assert.throws(() => planTransitions({ clips: [], transitions: null }), TypeError);
});

test('빈 클립/트랜지션 입력도 정상 계획을 반환', () => {
  const plan = planTransitions({ clips: [], transitions: [] });
  assert.equal(plan.summary.ok, true);
  assert.equal(plan.summary.issueCount, 0);
  assert.deepEqual(plan.transitions, []);
  assert.deepEqual(plan.clipUsage, []);
});

test('여러 이슈를 코드별로 집계', () => {
  const plan = planTransitions({
    clips: twoClips({ duration: 3, handleBefore: 0.1, handleAfter: 0.1 }),
    transitions: [
      {
        boundary: 0,
        type: 'dissolve',
        duration: 0.6,
        alignment: 'center',
        audioCrossfade: 0.3,
      },
    ],
  });
  assert.equal(plan.summary.ok, false);
  assert.ok(plan.summary.errorCount >= 3);
  assert.equal(plan.summary.errorsByCode.HANDLE_SHORTAGE, 2);
  assert.equal(plan.summary.errorsByCode.AUDIO_VIDEO_LENGTH_MISMATCH, 1);
  assert.equal(plan.summary.issueCount, plan.issues.length);
});
