import test from 'node:test';
import assert from 'node:assert/strict';

import {
  REASON_CODES,
  REASON_TEXT,
  analyzeTimeline,
  toJSON,
  toMarkdown,
} from './index.mjs';
import samples, { SAMPLE_NAMES, getSample } from './samples/synthetic.mjs';

function makePolicy(overrides = {}) {
  return {
    allowedGap: 1,
    blackBrightness: 0.1,
    freezeDiff: 0.05,
    minDuration: 2,
    ...overrides,
  };
}

function makeInput(overrides = {}) {
  return {
    policy: makePolicy(),
    clips: [],
    samples: [],
    ...overrides,
  };
}

function brightSamples(times) {
  return times.map((time) => ({ time, brightness: 0.6, diff: 0.3 }));
}

function range(start, end) {
  const out = [];
  for (let t = start; t <= end; t += 1) out.push(t);
  return out;
}

function codesOf(result) {
  return result.errors.map((error) => error.code);
}

// ---------- 입력 검증 ----------

test('중복 ID는 ERR_DUPLICATE_ID 오류를 만든다', () => {
  const result = analyzeTimeline(
    makeInput({
      clips: [
        { id: 'a', track: 'main', start: 0, duration: 2 },
        { id: 'a', track: 'sub', start: 0, duration: 2 },
      ],
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(codesOf(result).includes(REASON_CODES.ERR_DUPLICATE_ID));
  const issue = result.errors.find((e) => e.code === REASON_CODES.ERR_DUPLICATE_ID);
  assert.equal(issue.id, 'a');
  assert.equal(issue.count, 2);
  assert.match(issue.reason, /중복/);
});

test('길이 0 클립은 ERR_INVALID_DURATION 오류를 만든다', () => {
  const result = analyzeTimeline(
    makeInput({
      clips: [{ id: 'a', track: 'main', start: 0, duration: 0 }],
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(codesOf(result).includes(REASON_CODES.ERR_INVALID_DURATION));
});

test('음수 길이도 ERR_INVALID_DURATION 오류를 만든다', () => {
  const result = analyzeTimeline(
    makeInput({
      clips: [{ id: 'a', track: 'main', start: 0, duration: -3 }],
    }),
  );
  assert.ok(codesOf(result).includes(REASON_CODES.ERR_INVALID_DURATION));
});

test('음수 시작 시각은 ERR_INVALID_START 오류를 만든다', () => {
  const result = analyzeTimeline(
    makeInput({
      clips: [{ id: 'a', track: 'main', start: -1, duration: 2 }],
    }),
  );
  assert.ok(codesOf(result).includes(REASON_CODES.ERR_INVALID_START));
});

test('같은 트랙 겹침은 ERR_OVERLAP 오류와 겹침 구간을 만든다', () => {
  const result = analyzeTimeline(
    makeInput({
      clips: [
        { id: 'a', track: 'main', start: 0, duration: 5 },
        { id: 'b', track: 'main', start: 4, duration: 3 },
      ],
    }),
  );
  assert.equal(result.status, 'error');
  const issue = result.errors.find((e) => e.code === REASON_CODES.ERR_OVERLAP);
  assert.ok(issue);
  assert.equal(issue.track, 'main');
  assert.deepEqual(issue.clipIds, ['a', 'b']);
  assert.equal(issue.start, 4);
  assert.equal(issue.end, 5);
  assert.equal(issue.duration, 1);
});

test('다른 트랙의 같은 시간 구간은 겹침 오류가 아니다', () => {
  const result = analyzeTimeline(
    makeInput({
      clips: [
        { id: 'a', track: 'main', start: 0, duration: 5 },
        { id: 'b', track: 'sub', start: 0, duration: 5 },
      ],
    }),
  );
  assert.equal(result.status, 'pass');
  assert.equal(result.errors.length, 0);
});

test('잘못된 정책 값은 ERR_INVALID_POLICY 오류를 만든다', () => {
  const result = analyzeTimeline(
    makeInput({
      policy: makePolicy({ blackBrightness: 2 }),
      clips: [{ id: 'a', track: 'main', start: 0, duration: 5 }],
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(codesOf(result).includes(REASON_CODES.ERR_INVALID_POLICY));
  assert.equal(result.policy, null);
  assert.equal(result.detections.length, 0);
});

test('샘플 밝기 범위 초과는 ERR_INVALID_SAMPLE 오류를 만든다', () => {
  const result = analyzeTimeline(
    makeInput({
      samples: [{ time: 0, brightness: 1.2, diff: 0.1 }],
    }),
  );
  const issue = result.errors.find((e) => e.code === REASON_CODES.ERR_INVALID_SAMPLE);
  assert.ok(issue);
  assert.equal(issue.field, 'brightness');
});

test('샘플 차이 음수는 ERR_INVALID_SAMPLE 오류를 만든다', () => {
  const result = analyzeTimeline(
    makeInput({
      samples: [{ time: 0, brightness: 0.5, diff: -0.1 }],
    }),
  );
  const issue = result.errors.find((e) => e.code === REASON_CODES.ERR_INVALID_SAMPLE);
  assert.ok(issue);
  assert.equal(issue.field, 'diff');
});

test('샘플 시각 음수는 ERR_INVALID_SAMPLE 오류를 만든다', () => {
  const result = analyzeTimeline(
    makeInput({
      samples: [{ time: -1, brightness: 0.5, diff: 0.1 }],
    }),
  );
  const issue = result.errors.find((e) => e.code === REASON_CODES.ERR_INVALID_SAMPLE);
  assert.ok(issue);
  assert.equal(issue.field, 'time');
});

test('중복 샘플 시각은 ERR_DUPLICATE_SAMPLE_TIME 오류를 만든다', () => {
  const result = analyzeTimeline(
    makeInput({
      samples: [
        { time: 1, brightness: 0.5, diff: 0.1 },
        { time: 1, brightness: 0.6, diff: 0.2 },
      ],
    }),
  );
  assert.ok(codesOf(result).includes(REASON_CODES.ERR_DUPLICATE_SAMPLE_TIME));
});

test('빈 클립 ID는 ERR_INVALID_ID 오류를 만든다', () => {
  const result = analyzeTimeline(
    makeInput({
      clips: [{ id: '   ', track: 'main', start: 0, duration: 2 }],
    }),
  );
  assert.ok(codesOf(result).includes(REASON_CODES.ERR_INVALID_ID));
});

test('빈 트랙은 ERR_INVALID_TRACK 오류를 만든다', () => {
  const result = analyzeTimeline(
    makeInput({
      clips: [{ id: 'a', track: '', start: 0, duration: 2 }],
    }),
  );
  assert.ok(codesOf(result).includes(REASON_CODES.ERR_INVALID_TRACK));
});

test('clips가 배열이 아니면 ERR_INVALID_INPUT 오류를 만든다', () => {
  const result = analyzeTimeline(makeInput({ clips: 'nope' }));
  const issue = result.errors.find((e) => e.code === REASON_CODES.ERR_INVALID_INPUT);
  assert.ok(issue);
  assert.equal(issue.field, 'clips');
});

test('samples가 배열이 아니면 ERR_INVALID_INPUT 오류를 만든다', () => {
  const result = analyzeTimeline(makeInput({ samples: null }));
  const issue = result.errors.find((e) => e.code === REASON_CODES.ERR_INVALID_INPUT);
  assert.ok(issue);
  assert.equal(issue.field, 'samples');
});

test('입력 자체가 객체가 아니면 ERR_INVALID_INPUT 오류를 만든다', () => {
  const result = analyzeTimeline(null);
  assert.equal(result.status, 'error');
  assert.ok(codesOf(result).includes(REASON_CODES.ERR_INVALID_INPUT));
});

// ---------- 갭 탐지 ----------

test('허용 갭을 초과한 같은 트랙 클립 사이 구간을 탐지한다', () => {
  const result = analyzeTimeline(
    makeInput({
      clips: [
        { id: 'a', track: 'main', start: 0, duration: 4 },
        { id: 'b', track: 'main', start: 6, duration: 4 },
      ],
    }),
  );
  assert.equal(result.status, 'warning');
  assert.equal(result.detections.length, 1);
  const gap = result.detections[0];
  assert.equal(gap.kind, 'gap');
  assert.equal(gap.code, REASON_CODES.WARN_GAP);
  assert.equal(gap.track, 'main');
  assert.equal(gap.start, 4);
  assert.equal(gap.end, 6);
  assert.equal(gap.duration, 2);
  assert.deepEqual(gap.clipIds, ['a', 'b']);
  assert.match(gap.reason, /갭/);
});

test('갭이 허용 갭과 정확히 같으면 탐지하지 않는다', () => {
  const result = analyzeTimeline(
    makeInput({
      clips: [
        { id: 'a', track: 'main', start: 0, duration: 4 },
        { id: 'b', track: 'main', start: 5, duration: 4 },
      ],
    }),
  );
  assert.equal(result.status, 'pass');
  assert.equal(result.detections.length, 0);
});

test('갭은 트랙별로 독립 계산한다', () => {
  const result = analyzeTimeline(
    makeInput({
      clips: [
        { id: 'a', track: 'main', start: 0, duration: 2 },
        { id: 'b', track: 'main', start: 4, duration: 2 },
        { id: 'c', track: 'sub', start: 0, duration: 2 },
        { id: 'd', track: 'sub', start: 3, duration: 2 },
      ],
    }),
  );
  assert.equal(result.detections.length, 1);
  assert.equal(result.detections[0].track, 'main');
  assert.equal(result.detections[0].start, 2);
  assert.equal(result.detections[0].end, 4);
});

test('여러 갭은 시작 시각 순으로 정렬된다', () => {
  const result = analyzeTimeline(
    makeInput({
      clips: [
        { id: 'a', track: 'main', start: 0, duration: 2 },
        { id: 'b', track: 'main', start: 4, duration: 2 },
        { id: 'c', track: 'main', start: 8, duration: 2 },
      ],
    }),
  );
  assert.equal(result.detections.length, 2);
  assert.equal(result.detections[0].start, 2);
  assert.equal(result.detections[1].start, 6);
});

test('클립이 하나면 갭이 없다', () => {
  const result = analyzeTimeline(
    makeInput({
      clips: [{ id: 'a', track: 'main', start: 0, duration: 10 }],
    }),
  );
  assert.equal(result.status, 'pass');
  assert.equal(result.summary.gapCount, 0);
});

// ---------- 블랙·프리즈 탐지 ----------

test('블랙 프레임이 최소 지속 이상 이어지면 탐지한다', () => {
  const result = analyzeTimeline(
    makeInput({
      samples: range(0, 6).map((time) => ({
        time,
        brightness: time >= 2 && time <= 5 ? 0.05 : 0.8,
        diff: 0.4,
      })),
    }),
  );
  assert.equal(result.status, 'warning');
  assert.equal(result.detections.length, 1);
  const black = result.detections[0];
  assert.equal(black.kind, 'black');
  assert.equal(black.code, REASON_CODES.WARN_BLACK);
  assert.equal(black.start, 2);
  assert.equal(black.end, 5);
  assert.equal(black.duration, 3);
  assert.equal(black.sampleCount, 4);
  assert.match(black.reason, /블랙/);
});

test('밝기가 블랙 임계값과 정확히 같으면 블랙으로 본다', () => {
  const result = analyzeTimeline(
    makeInput({
      samples: range(0, 3).map((time) => ({
        time,
        brightness: 0.1,
        diff: 0.4,
      })),
    }),
  );
  assert.equal(result.summary.blackCount, 1);
  assert.equal(result.detections[0].start, 0);
  assert.equal(result.detections[0].end, 3);
});

test('최소 지속보다 짧은 블랙은 무시한다', () => {
  const result = analyzeTimeline(
    makeInput({
      samples: range(0, 3).map((time) => ({
        time,
        brightness: time === 1 || time === 2 ? 0.05 : 0.8,
        diff: 0.4,
      })),
    }),
  );
  assert.equal(result.status, 'pass');
  assert.equal(result.detections.length, 0);
});

test('최소 지속과 정확히 같은 블랙은 탐지한다', () => {
  const result = analyzeTimeline(
    makeInput({
      samples: range(0, 2).map((time) => ({
        time,
        brightness: 0.05,
        diff: 0.4,
      })),
    }),
  );
  assert.equal(result.summary.blackCount, 1);
  assert.equal(result.detections[0].start, 0);
  assert.equal(result.detections[0].end, 2);
});

test('중간에 밝은 샘플이 끼면 블랙 구간이 분리된다', () => {
  const result = analyzeTimeline(
    makeInput({
      samples: range(0, 5).map((time) => ({
        time,
        brightness: time === 2 ? 0.8 : 0.05,
        diff: 0.4,
      })),
    }),
  );
  assert.equal(result.summary.blackCount, 1);
  assert.equal(result.detections[0].start, 3);
  assert.equal(result.detections[0].end, 5);
  assert.equal(result.detections[0].duration, 2);
});

test('프리즈 프레임이 최소 지속 이상 이어지면 탐지한다', () => {
  const result = analyzeTimeline(
    makeInput({
      samples: range(0, 8).map((time) => ({
        time,
        brightness: 0.7,
        diff: time >= 3 && time <= 7 ? 0.01 : 0.4,
      })),
    }),
  );
  assert.equal(result.status, 'warning');
  assert.equal(result.detections.length, 1);
  const freeze = result.detections[0];
  assert.equal(freeze.kind, 'freeze');
  assert.equal(freeze.code, REASON_CODES.WARN_FREEZE);
  assert.equal(freeze.start, 3);
  assert.equal(freeze.end, 7);
  assert.equal(freeze.duration, 4);
  assert.equal(freeze.sampleCount, 5);
  assert.match(freeze.reason, /프리즈/);
});

test('차이가 프리즈 임계값과 정확히 같으면 프리즈로 본다', () => {
  const result = analyzeTimeline(
    makeInput({
      samples: range(0, 2).map((time) => ({
        time,
        brightness: 0.7,
        diff: 0.05,
      })),
    }),
  );
  assert.equal(result.summary.freezeCount, 1);
});

test('최소 지속보다 짧은 프리즈는 무시한다', () => {
  const result = analyzeTimeline(
    makeInput({
      samples: range(0, 3).map((time) => ({
        time,
        brightness: 0.7,
        diff: time === 1 || time === 2 ? 0.01 : 0.4,
      })),
    }),
  );
  assert.equal(result.status, 'pass');
  assert.equal(result.summary.freezeCount, 0);
});

test('최소 지속과 정확히 같은 프리즈는 탐지한다', () => {
  const result = analyzeTimeline(
    makeInput({
      samples: range(0, 2).map((time) => ({
        time,
        brightness: 0.7,
        diff: 0.01,
      })),
    }),
  );
  assert.equal(result.summary.freezeCount, 1);
  assert.equal(result.detections[0].start, 0);
  assert.equal(result.detections[0].end, 2);
});

test('샘플이 뒤섞여 있어도 시각 순으로 처리한다', () => {
  const ordered = range(0, 8).map((time) => ({
    time,
    brightness: 0.7,
    diff: time >= 3 && time <= 7 ? 0.01 : 0.4,
  }));
  const shuffled = ordered.slice().reverse();
  const a = analyzeTimeline(makeInput({ samples: ordered }));
  const b = analyzeTimeline(makeInput({ samples: shuffled }));
  assert.deepEqual(b.detections, a.detections);
  assert.equal(b.detections[0].start, 3);
  assert.equal(b.detections[0].end, 7);
});

// ---------- 정렬·판정 ----------

test('같은 시작 시각의 탐지 구간은 갭·블랙·프리즈 순으로 정렬한다', () => {
  const result = analyzeTimeline(
    makeInput({
      policy: makePolicy({ allowedGap: 0, minDuration: 2 }),
      clips: [
        { id: 'a', track: 'main', start: 0, duration: 4 },
        { id: 'b', track: 'main', start: 5, duration: 4 },
      ],
      samples: [4, 5, 6].map((time) => ({
        time,
        brightness: 0.05,
        diff: 0.01,
      })),
    }),
  );
  assert.deepEqual(
    result.detections.map((d) => d.kind),
    ['gap', 'black', 'freeze'],
  );
  assert.ok(result.detections.every((d) => d.start === 4));
});

test('같은 시작·같은 종류는 트랙 이름 순으로 정렬한다', () => {
  const result = analyzeTimeline(
    makeInput({
      clips: [
        { id: 'x', track: 'b-track', start: 0, duration: 2 },
        { id: 'y', track: 'b-track', start: 4, duration: 2 },
        { id: 'u', track: 'a-track', start: 0, duration: 2 },
        { id: 'v', track: 'a-track', start: 4, duration: 2 },
      ],
    }),
  );
  assert.equal(result.detections.length, 2);
  assert.equal(result.detections[0].track, 'a-track');
  assert.equal(result.detections[1].track, 'b-track');
});

test('탐지가 없으면 pass와 PASS 사유 코드를 반환한다', () => {
  const result = analyzeTimeline(
    makeInput({
      clips: [{ id: 'a', track: 'main', start: 0, duration: 5 }],
      samples: brightSamples(range(0, 4)),
    }),
  );
  assert.equal(result.status, 'pass');
  assert.deepEqual(result.reasonCodes, [REASON_CODES.PASS]);
  assert.equal(result.summary.errorCount, 0);
  assert.equal(result.summary.warningCount, 0);
});

test('탐지가 있으면 warning 상태와 경고 사유 코드를 반환한다', () => {
  const result = analyzeTimeline(
    makeInput({
      clips: [
        { id: 'a', track: 'main', start: 0, duration: 2 },
        { id: 'b', track: 'main', start: 4, duration: 2 },
      ],
    }),
  );
  assert.equal(result.status, 'warning');
  assert.ok(result.reasonCodes.includes(REASON_CODES.WARN_GAP));
});

test('오류와 탐지가 함께 있으면 error 상태를 우선한다', () => {
  const result = analyzeTimeline(
    makeInput({
      clips: [
        { id: 'a', track: 'main', start: 0, duration: 4 },
        { id: 'b', track: 'main', start: 6, duration: 4 },
        { id: 'a', track: 'sub', start: 0, duration: 1 },
      ],
    }),
  );
  assert.equal(result.status, 'error');
  assert.ok(result.reasonCodes.includes(REASON_CODES.ERR_DUPLICATE_ID));
  assert.ok(result.reasonCodes.includes(REASON_CODES.WARN_GAP));
  assert.equal(result.summary.gapCount, 1);
});

test('모든 사유 코드에 한국어 사유 문구가 있다', () => {
  for (const code of Object.values(REASON_CODES)) {
    const text = REASON_TEXT[code];
    assert.equal(typeof text, 'string', `${code} 사유 누락`);
    assert.match(text, /[가-힣]/, `${code} 사유가 한국어가 아님`);
  }
});

test('같은 입력은 항상 같은 JSON 결과를 낸다', () => {
  const input = getSample('mixed').input;
  const a = toJSON(analyzeTimeline(input));
  const b = toJSON(analyzeTimeline(input));
  assert.equal(a, b);
});

// ---------- 리포트 ----------

test('JSON 출력은 파싱 가능하고 핵심 필드를 포함한다', () => {
  const result = analyzeTimeline(getSample('gap').input);
  const parsed = JSON.parse(toJSON(result));
  assert.equal(parsed.status, 'warning');
  assert.equal(parsed.summary.gapCount, 1);
  assert.equal(parsed.detections[0].kind, 'gap');
  assert.ok(Array.isArray(parsed.errors));
  assert.ok(Array.isArray(parsed.reasonCodes));
});

test('마크다운 요약에 상태·집계·탐지 표가 포함된다', () => {
  const md = toMarkdown(analyzeTimeline(getSample('gap').input));
  assert.match(md, /# 타임라인 검사 요약/);
  assert.match(md, /상태: \*\*경고\*\*/);
  assert.match(md, /WARN_GAP/);
  assert.match(md, /## 집계/);
  assert.match(md, /## 탐지 구간/);
  assert.match(md, /\| 갭 \| 4 \| 6 \| 2 \| main \|/);
});

test('마크다운 오류 목록에 오류 사유 코드가 표시된다', () => {
  const md = toMarkdown(analyzeTimeline(getSample('input-error').input));
  assert.match(md, /상태: \*\*오류\*\*/);
  assert.match(md, /## 오류/);
  assert.match(md, /ERR_DUPLICATE_ID/);
  assert.match(md, /ERR_OVERLAP/);
  assert.match(md, /ERR_INVALID_DURATION/);
});

test('마크다운 통과 결과는 없음으로 표시된다', () => {
  const md = toMarkdown(analyzeTimeline(getSample('normal').input));
  assert.match(md, /상태: \*\*통과\*\*/);
  assert.match(md, /## 오류\n\n없음/);
  assert.match(md, /## 탐지 구간\n\n없음/);
});

// ---------- 합성 샘플 ----------

test('합성 샘플은 최소 6건이고 이름이 중복되지 않는다', () => {
  assert.ok(samples.length >= 6);
  assert.equal(new Set(SAMPLE_NAMES).size, SAMPLE_NAMES.length);
  for (const sample of samples) {
    assert.ok(sample.name && sample.title && sample.input);
  }
});

test('normal 샘플은 통과한다', () => {
  const result = analyzeTimeline(getSample('normal').input);
  assert.equal(result.status, 'pass');
  assert.equal(result.detections.length, 0);
  assert.equal(result.errors.length, 0);
});

test('gap 샘플은 갭 경고를 낸다', () => {
  const result = analyzeTimeline(getSample('gap').input);
  assert.equal(result.status, 'warning');
  assert.equal(result.summary.gapCount, 1);
  assert.equal(result.detections[0].start, 4);
  assert.equal(result.detections[0].end, 6);
});

test('black 샘플은 블랙 경고를 낸다', () => {
  const result = analyzeTimeline(getSample('black').input);
  assert.equal(result.status, 'warning');
  assert.equal(result.summary.blackCount, 1);
  assert.equal(result.detections[0].start, 2);
  assert.equal(result.detections[0].end, 6);
});

test('freeze 샘플은 프리즈 경고를 낸다', () => {
  const result = analyzeTimeline(getSample('freeze').input);
  assert.equal(result.status, 'warning');
  assert.equal(result.summary.freezeCount, 1);
  assert.equal(result.detections[0].start, 3);
  assert.equal(result.detections[0].end, 7);
});

test('short-ignored 샘플은 짧은 구간을 무시하고 통과한다', () => {
  const result = analyzeTimeline(getSample('short-ignored').input);
  assert.equal(result.status, 'pass');
  assert.equal(result.detections.length, 0);
  assert.equal(result.errors.length, 0);
});

test('input-error 샘플은 중복 ID·겹침·길이 0 오류를 낸다', () => {
  const result = analyzeTimeline(getSample('input-error').input);
  assert.equal(result.status, 'error');
  const codes = codesOf(result);
  assert.ok(codes.includes(REASON_CODES.ERR_DUPLICATE_ID));
  assert.ok(codes.includes(REASON_CODES.ERR_OVERLAP));
  assert.ok(codes.includes(REASON_CODES.ERR_INVALID_DURATION));
  assert.ok(result.summary.errorCount >= 3);
});

test('mixed 샘플은 시작 시각 순으로 갭·블랙·프리즈를 정렬한다', () => {
  const result = analyzeTimeline(getSample('mixed').input);
  assert.equal(result.status, 'warning');
  assert.deepEqual(
    result.detections.map((d) => d.kind),
    ['black', 'gap', 'freeze'],
  );
  assert.deepEqual(
    result.detections.map((d) => d.start),
    [1, 4, 5],
  );
  assert.deepEqual(result.reasonCodes, [
    REASON_CODES.WARN_BLACK,
    REASON_CODES.WARN_GAP,
    REASON_CODES.WARN_FREEZE,
  ]);
});
