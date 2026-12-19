import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_POLICY,
  SEVERITY,
  checkDuplicateIds,
  checkSameSpeakerOverlaps,
  checkSegmentBasics,
  checkSimultaneousSpeech,
  checkSpeakersAndTransitions,
  checkWords,
  makeIssue,
  segmentDuration,
} from '../../src/modules/monta-prep-speaker/scripts/speaker/index.mjs';
import { makeSegment, makeWord } from './helpers.mjs';

const timeline = { durationMs: 10000, cutBoundariesMs: [] };
const policy = { ...DEFAULT_POLICY };

function codes(issues) {
  return issues.map((issue) => issue.code);
}

test('checkSegmentBasics: 종료가 시작보다 빠르면 SEGMENT_TIME_INVERTED 오류', () => {
  const issues = checkSegmentBasics(
    makeSegment('seg-001', 3000, 2000, 'S1', '역전'),
    timeline,
    policy,
  );
  assert.deepEqual(codes(issues), ['SEGMENT_TIME_INVERTED']);
  assert.equal(issues[0].severity, SEVERITY.ERROR);
});

test('checkSegmentBasics: 길이가 0이면 SEGMENT_NONPOSITIVE_DURATION 오류', () => {
  const issues = checkSegmentBasics(
    makeSegment('seg-001', 2000, 2000, 'S1', '영길이'),
    timeline,
    policy,
  );
  assert.deepEqual(codes(issues), ['SEGMENT_NONPOSITIVE_DURATION']);
  assert.equal(issues[0].severity, SEVERITY.ERROR);
});

test('checkSegmentBasics: 시작이 음수면 SEGMENT_OUT_OF_TIMELINE 오류', () => {
  const issues = checkSegmentBasics(
    makeSegment('seg-001', -100, 1000, 'S1', '음수'),
    timeline,
    policy,
  );
  assert.ok(codes(issues).includes('SEGMENT_OUT_OF_TIMELINE'));
});

test('checkSegmentBasics: 종료가 타임라인 길이를 넘으면 SEGMENT_OUT_OF_TIMELINE 오류', () => {
  const issues = checkSegmentBasics(
    makeSegment('seg-001', 9000, 10500, 'S1', '초과'),
    timeline,
    policy,
  );
  assert.ok(codes(issues).includes('SEGMENT_OUT_OF_TIMELINE'));
});

test('checkSegmentBasics: 빈 문자열과 공백만 있는 텍스트는 EMPTY_TEXT 오류', () => {
  const empty = checkSegmentBasics(
    makeSegment('seg-001', 1000, 2000, 'S1', ''),
    timeline,
    policy,
  );
  const spaces = checkSegmentBasics(
    makeSegment('seg-002', 1000, 2000, 'S1', '   \n\t '),
    timeline,
    policy,
  );
  assert.deepEqual(codes(empty), ['EMPTY_TEXT']);
  assert.deepEqual(codes(spaces), ['EMPTY_TEXT']);
});

test('checkSegmentBasics: 최소 길이 미만은 SEGMENT_TOO_SHORT 경고', () => {
  const issues = checkSegmentBasics(
    makeSegment('seg-001', 1000, 1200, 'S1', '짧음'),
    timeline,
    policy,
  );
  assert.deepEqual(codes(issues), ['SEGMENT_TOO_SHORT']);
  assert.equal(issues[0].severity, SEVERITY.WARNING);
});

test('checkSegmentBasics: 컷 경계를 내부에서 걸치면 경고를 낸다', () => {
  const issues = checkSegmentBasics(
    makeSegment('seg-001', 4000, 6000, 'S1', '걸침'),
    { durationMs: 10000, cutBoundariesMs: [5000] },
    policy,
  );
  assert.deepEqual(codes(issues), ['SEGMENT_CROSSES_CUT_BOUNDARY']);
  assert.deepEqual(issues[0].details.boundariesMs, [5000]);
});

test('checkSegmentBasics: 세그먼트가 컷 경계에서 시작/종료하면 걸침이 아니다', () => {
  const timelineWithCut = { durationMs: 10000, cutBoundariesMs: [5000] };
  const startsAt = checkSegmentBasics(
    makeSegment('seg-001', 5000, 7000, 'S1', '시작'),
    timelineWithCut,
    policy,
  );
  const endsAt = checkSegmentBasics(
    makeSegment('seg-002', 3000, 5000, 'S1', '종료'),
    timelineWithCut,
    policy,
  );
  assert.deepEqual(codes(startsAt), []);
  assert.deepEqual(codes(endsAt), []);
});

test('checkSegmentBasics: 컷 경계 허용 오차 안쪽은 걸침으로 보지 않는다', () => {
  const issues = checkSegmentBasics(
    makeSegment('seg-001', 4000, 5100, 'S1', '허용'),
    { durationMs: 10000, cutBoundariesMs: [5000] },
    { ...policy, cutBoundaryToleranceMs: 150 },
  );
  assert.deepEqual(codes(issues), []);
});

test('checkSegmentBasics: 컷 경계 여유가 허용 오차와 정확히 같으면 걸침이 아니다', () => {
  const issues = checkSegmentBasics(
    makeSegment('seg-001', 4000, 5100, 'S1', '경계값'),
    { durationMs: 10000, cutBoundariesMs: [5000] },
    { ...policy, cutBoundaryToleranceMs: 100 },
  );
  assert.deepEqual(codes(issues), []);
});

test('checkSegmentBasics: 타임라인 양끝에 정확히 맞는 세그먼트는 범위 초과가 아니다', () => {
  const issues = checkSegmentBasics(
    makeSegment('seg-001', 0, 10000, 'S1', '전체 구간'),
    timeline,
    policy,
  );
  assert.deepEqual(codes(issues), []);
});

test('checkSegmentBasics: 시간 역전 세그먼트도 타임라인 밖이면 범위 초과를 함께 낸다', () => {
  const issues = checkSegmentBasics(
    makeSegment('seg-001', 12000, 11000, 'S1', '역전+초과'),
    timeline,
    policy,
  );
  assert.ok(codes(issues).includes('SEGMENT_TIME_INVERTED'));
  assert.ok(codes(issues).includes('SEGMENT_OUT_OF_TIMELINE'));
});

test('checkWords: 단어가 세그먼트 범위를 벗어나면 WORD_TIMESTAMP_OUT_OF_RANGE', () => {
  const segment = makeSegment('seg-001', 1000, 3000, 'S1', '범위', [
    makeWord('범위', 1000, 2000),
    makeWord('초과', 2500, 3400),
  ]);
  const { issues, metrics } = checkWords(segment, policy);
  assert.deepEqual(codes(issues), ['WORD_TIMESTAMP_OUT_OF_RANGE']);
  assert.equal(issues[0].details.wordIndex, 1);
  assert.equal(metrics.wordCount, 2);
});

test('checkWords: 단어 종료가 시작보다 빠르면 WORD_TIMESTAMP_REVERSED', () => {
  const segment = makeSegment('seg-001', 1000, 3000, 'S1', '역순', [
    makeWord('역순', 2200, 1800),
  ]);
  const { issues } = checkWords(segment, policy);
  assert.deepEqual(codes(issues), ['WORD_TIMESTAMP_REVERSED']);
  assert.equal(issues[0].severity, SEVERITY.ERROR);
});

test('checkWords: 단어 시작 시간이 이전 단어보다 빠르면 역순으로 본다', () => {
  const segment = makeSegment('seg-001', 1000, 3000, 'S1', '순서', [
    makeWord('하나', 2000, 2200),
    makeWord('둘', 1500, 1800),
  ]);
  const { issues } = checkWords(segment, policy);
  assert.deepEqual(codes(issues), ['WORD_TIMESTAMP_REVERSED']);
  assert.equal(issues[0].details.wordIndex, 1);
});

test('checkWords: 저신뢰 단어 비율이 기준 이상이면 LOW_CONFIDENCE_REVIEW 경고', () => {
  const segment = makeSegment('seg-001', 1000, 3000, 'S1', '저신뢰', [
    makeWord('저신뢰', 1000, 1500, 0.2),
    makeWord('단어', 1600, 2100, 0.5),
    makeWord('많음', 2200, 2800, 0.9),
  ]);
  const { issues, metrics } = checkWords(segment, {
    ...policy,
    lowConfidenceThreshold: 0.6,
    lowConfidenceRatioThreshold: 0.5,
  });
  assert.deepEqual(codes(issues), ['LOW_CONFIDENCE_REVIEW']);
  assert.equal(metrics.lowConfidenceWordCount, 2);
  assert.ok(Math.abs(metrics.lowConfidenceRatio - 2 / 3) < 1e-9);
  assert.equal(issues[0].severity, SEVERITY.WARNING);
});

test('checkWords: 저신뢰 단어 비율이 기준 미만이면 경고하지 않는다', () => {
  const segment = makeSegment('seg-001', 1000, 3000, 'S1', '일부', [
    makeWord('일부', 1000, 1500, 0.2),
    makeWord('정상', 1600, 2100, 0.9),
    makeWord('정상', 2200, 2800, 0.9),
  ]);
  const { issues, metrics } = checkWords(segment, {
    ...policy,
    lowConfidenceRatioThreshold: 0.5,
  });
  assert.deepEqual(codes(issues), []);
  assert.ok(Math.abs(metrics.lowConfidenceRatio - 1 / 3) < 1e-9);
});

test('checkWords: confidence 가 임계값과 같으면 저신뢰로 보지 않는다', () => {
  const segment = makeSegment('seg-001', 1000, 3000, 'S1', '경계', [
    makeWord('경계', 1000, 2000, 0.6),
  ]);
  const { issues, metrics } = checkWords(segment, {
    ...policy,
    lowConfidenceThreshold: 0.6,
  });
  assert.deepEqual(codes(issues), []);
  assert.equal(metrics.lowConfidenceWordCount, 0);
});

test('checkWords: 세그먼트 경계와 정확히 같은 단어는 범위 오류가 아니다', () => {
  const segment = makeSegment('seg-001', 1000, 3000, 'S1', '경계', [
    makeWord('전체', 1000, 3000, 0.9),
  ]);
  const { issues } = checkWords(segment, policy);
  assert.deepEqual(codes(issues), []);
});

test('checkWords: 역순 단어가 세그먼트 오른쪽 밖으로 나가면 범위 초과도 함께 낸다', () => {
  const segment = makeSegment('seg-001', 1000, 3000, 'S1', '역순+초과', [
    makeWord('역순', 4000, 2500),
  ]);
  const { issues } = checkWords(segment, policy);
  assert.ok(codes(issues).includes('WORD_TIMESTAMP_OUT_OF_RANGE'));
  assert.ok(codes(issues).includes('WORD_TIMESTAMP_REVERSED'));
});

test('checkWords: 단어가 없으면 저신뢰 경고 없이 지표가 0이다', () => {
  const segment = makeSegment('seg-001', 1000, 3000, 'S1', '단어 없음', []);
  const { issues, metrics } = checkWords(segment, policy);
  assert.deepEqual(codes(issues), []);
  assert.deepEqual(metrics, {
    wordCount: 0,
    lowConfidenceWordCount: 0,
    lowConfidenceRatio: 0,
  });
});

test('checkSameSpeakerOverlaps: 허용 오차를 넘는 같은 화자 겹침을 양쪽에 표시', () => {
  const segments = [
    makeSegment('seg-001', 1000, 4000, 'S1', '하나'),
    makeSegment('seg-002', 3700, 6000, 'S1', '둘'),
  ];
  const result = checkSameSpeakerOverlaps(segments, {
    ...policy,
    overlapToleranceMs: 100,
  });
  assert.deepEqual(codes(result.get('seg-001')), ['SAME_SPEAKER_OVERLAP']);
  assert.deepEqual(codes(result.get('seg-002')), ['SAME_SPEAKER_OVERLAP']);
  assert.equal(result.get('seg-001')[0].details.overlapMs, 300);
  assert.equal(result.get('seg-001')[0].details.otherSegmentId, 'seg-002');
});

test('checkSameSpeakerOverlaps: 허용 오차 이내 겹침은 통과시킨다', () => {
  const segments = [
    makeSegment('seg-001', 1000, 4000, 'S1', '하나'),
    makeSegment('seg-002', 3900, 6000, 'S1', '둘'),
  ];
  const result = checkSameSpeakerOverlaps(segments, {
    ...policy,
    overlapToleranceMs: 100,
  });
  assert.equal(result.size, 0);
});

test('checkSameSpeakerOverlaps: 다른 화자 겹침은 같은 화자 겹침으로 보지 않는다', () => {
  const segments = [
    makeSegment('seg-001', 1000, 4000, 'S1', '하나'),
    makeSegment('seg-002', 2000, 5000, 'S2', '둘'),
  ];
  const result = checkSameSpeakerOverlaps(segments, policy);
  assert.equal(result.size, 0);
});

test('checkSimultaneousSpeech: 다른 화자 동시 발화를 양쪽에 경고하고 구간을 병합', () => {
  const segments = [
    makeSegment('seg-001', 1000, 4000, 'S1', '하나'),
    makeSegment('seg-002', 2500, 4500, 'S2', '둘'),
    makeSegment('seg-003', 5000, 7000, 'S1', '셋'),
    makeSegment('seg-004', 6000, 8000, 'S2', '넷'),
  ];
  const { issuesBySegment, regions } = checkSimultaneousSpeech(segments);
  assert.deepEqual(codes(issuesBySegment.get('seg-001')), ['SIMULTANEOUS_SPEECH']);
  assert.deepEqual(codes(issuesBySegment.get('seg-002')), ['SIMULTANEOUS_SPEECH']);
  assert.equal(issuesBySegment.get('seg-003').length, 1);
  assert.equal(issuesBySegment.get('seg-004').length, 1);
  assert.equal(regions.length, 2);
  assert.deepEqual(regions[0], {
    startMs: 2500,
    endMs: 4000,
    durationMs: 1500,
    speakerIds: ['S1', 'S2'],
    segmentIds: ['seg-001', 'seg-002'],
  });
  assert.equal(regions[1].startMs, 6000);
});

test('checkSimultaneousSpeech: 같은 화자 겹침은 동시 발화로 보지 않는다', () => {
  const segments = [
    makeSegment('seg-001', 1000, 4000, 'S1', '하나'),
    makeSegment('seg-002', 2000, 5000, 'S1', '둘'),
  ];
  const { issuesBySegment, regions } = checkSimultaneousSpeech(segments);
  assert.equal(issuesBySegment.size, 0);
  assert.equal(regions.length, 0);
});

test('checkSimultaneousSpeech: 맞닿은 세그먼트(end == start)는 동시 발화가 아니다', () => {
  const segments = [
    makeSegment('seg-001', 1000, 3000, 'S1', '하나'),
    makeSegment('seg-002', 3000, 5000, 'S2', '둘'),
  ];
  const { regions } = checkSimultaneousSpeech(segments);
  assert.equal(regions.length, 0);
});

test('checkSimultaneousSpeech: 다른 화자 쌍이 사이에 끼어도 같은 화자 쌍 구간을 병합한다', () => {
  const segments = [
    makeSegment('seg-001', 0, 10000, 'S1', 'a'),
    makeSegment('seg-002', 0, 8000, 'S2', 'b'),
    makeSegment('seg-003', 2000, 3000, 'S3', 'c'),
    makeSegment('seg-004', 7000, 9000, 'S2', 'd'),
  ];
  const { regions } = checkSimultaneousSpeech(segments);
  assert.equal(regions.length, 3);
  assert.deepEqual(regions[0], {
    startMs: 0,
    endMs: 9000,
    durationMs: 9000,
    speakerIds: ['S1', 'S2'],
    segmentIds: ['seg-001', 'seg-002', 'seg-004'],
  });
  const s1s3 = regions.filter((r) => r.speakerIds.join('|') === 'S1|S3');
  assert.equal(s1s3.length, 1);
  assert.equal(s1s3[0].startMs, 2000);
  assert.equal(s1s3[0].endMs, 3000);
});

test('checkSpeakersAndTransitions: 화자 전환이 윈도우 내 기준 이상이면 급증 구간 경고', () => {
  const segments = [
    makeSegment('seg-001', 1000, 1600, 'S1', '1'),
    makeSegment('seg-002', 1700, 2300, 'S2', '2'),
    makeSegment('seg-003', 2400, 3000, 'S1', '3'),
    makeSegment('seg-004', 3100, 3700, 'S2', '4'),
  ];
  const result = checkSpeakersAndTransitions(segments, {
    ...policy,
    transitionWindowMs: 5000,
    maxTransitionsPerWindow: 3,
  });
  assert.equal(result.transitions.length, 3);
  assert.equal(result.rapidWindows.length, 1);
  assert.equal(result.rapidWindows[0].transitionCount, 3);
  assert.deepEqual(
    [...result.issuesBySegment.keys()].sort(),
    ['seg-001', 'seg-002', 'seg-003', 'seg-004'],
  );
});

test('checkSpeakersAndTransitions: 전환 횟수가 기준 미만이면 경고하지 않는다', () => {
  const segments = [
    makeSegment('seg-001', 1000, 1600, 'S1', '1'),
    makeSegment('seg-002', 1700, 2300, 'S2', '2'),
    makeSegment('seg-003', 2400, 3000, 'S1', '3'),
  ];
  const result = checkSpeakersAndTransitions(segments, {
    ...policy,
    transitionWindowMs: 5000,
    maxTransitionsPerWindow: 3,
  });
  assert.equal(result.transitions.length, 2);
  assert.equal(result.rapidWindows.length, 0);
  assert.equal(result.issuesBySegment.size, 0);
});

test('checkSpeakersAndTransitions: 윈도우 밖으로 벌어진 전환은 합산하지 않는다', () => {
  const segments = [
    makeSegment('seg-001', 1000, 1600, 'S1', '1'),
    makeSegment('seg-002', 1700, 2300, 'S2', '2'),
    makeSegment('seg-003', 2400, 3000, 'S1', '3'),
    makeSegment('seg-004', 9000, 9600, 'S2', '4'),
  ];
  const result = checkSpeakersAndTransitions(segments, {
    ...policy,
    transitionWindowMs: 2000,
    maxTransitionsPerWindow: 3,
  });
  assert.equal(result.transitions.length, 3);
  assert.equal(result.rapidWindows.length, 0);
});

test('checkSpeakersAndTransitions: 윈도우 경계에 정확히 걸친 전환도 포함한다', () => {
  const segments = [
    makeSegment('seg-001', 1000, 1600, 'S1', '1'),
    makeSegment('seg-002', 2000, 2600, 'S2', '2'),
    makeSegment('seg-003', 3000, 3600, 'S1', '3'),
  ];
  const result = checkSpeakersAndTransitions(segments, {
    ...policy,
    transitionWindowMs: 2000,
    maxTransitionsPerWindow: 2,
  });
  assert.equal(result.transitions.length, 2);
  assert.equal(result.rapidWindows.length, 1);
  assert.equal(result.rapidWindows[0].transitionCount, 2);
});

test('checkSpeakersAndTransitions: 길이 0 이하 세그먼트는 전환 계산에서 제외한다', () => {
  const segments = [
    makeSegment('seg-001', 1000, 1600, 'S1', '1'),
    makeSegment('seg-002', 1700, 1700, 'S2', '0길이'),
    makeSegment('seg-003', 2000, 2600, 'S1', '2'),
  ];
  const result = checkSpeakersAndTransitions(segments, {
    ...policy,
    maxTransitionsPerWindow: 1,
  });
  assert.equal(result.transitions.length, 0);
  assert.equal(result.rapidWindows.length, 0);
});

test('checkSpeakersAndTransitions: 최대 화자 수를 넘으면 TOO_MANY_SPEAKERS 전체 경고', () => {
  const segments = [
    makeSegment('seg-001', 1000, 1600, 'S1', '1'),
    makeSegment('seg-002', 1700, 2300, 'S2', '2'),
    makeSegment('seg-003', 2400, 3000, 'S3', '3'),
  ];
  const result = checkSpeakersAndTransitions(segments, {
    ...policy,
    maxSpeakers: 2,
  });
  assert.deepEqual(codes(result.globalIssues), ['TOO_MANY_SPEAKERS']);
  assert.equal(result.globalIssues[0].severity, SEVERITY.WARNING);
  assert.equal(result.globalIssues[0].details.speakerCount, 3);
});

test('checkDuplicateIds: 중복 세그먼트 ID 에 DUPLICATE_SEGMENT_ID 오류를 붙인다', () => {
  const segments = [
    makeSegment('seg-001', 1000, 2000, 'S1', '하나'),
    makeSegment('seg-001', 3000, 4000, 'S1', '둘'),
  ];
  const result = checkDuplicateIds(segments);
  assert.deepEqual(codes(result.get('seg-001')), ['DUPLICATE_SEGMENT_ID']);
  assert.equal(result.get('seg-001')[0].details.count, 2);
});

test('checkDuplicateIds: 중복이 없으면 이슈 맵이 비어 있다', () => {
  const segments = [
    makeSegment('seg-001', 1000, 2000, 'S1', '하나'),
    makeSegment('seg-002', 3000, 4000, 'S1', '둘'),
  ];
  const result = checkDuplicateIds(segments);
  assert.equal(result.size, 0);
});

test('makeIssue: 알 수 없는 사유 코드는 예외를 던진다', () => {
  assert.throws(() => makeIssue('NOPE', '메시지'), /알 수 없는 사유 코드/);
});

test('segmentDuration: 종료-시작 차이를 반환한다', () => {
  assert.equal(segmentDuration(makeSegment('seg-001', 1000, 3500, 'S1', 'x')), 2500);
  assert.equal(segmentDuration(makeSegment('seg-001', 3500, 1000, 'S1', 'x')), -2500);
});
