import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  analyzeSubtitle,
  countVisibleChars,
  normalizeText,
  SCORE_WEIGHTS,
} from './qc.mjs';

const BASE_SETTINGS = {
  minDurationMs: 800,
  maxCps: 17,
  minGapMs: 100,
  corrections: {},
  bannedPhrases: [],
  requireSpeaker: false,
};

function cue(overrides = {}) {
  return {
    id: 'c1',
    startMs: 0,
    endMs: 2000,
    text: '안녕하세요 반갑습니다',
    speaker: '진행자',
    ...overrides,
  };
}

function analyze(cues, settings = {}) {
  return analyzeSubtitle({
    cues,
    settings: { ...BASE_SETTINGS, ...settings },
  });
}

function codes(result, cueId) {
  const target = cueId
    ? result.cues.find((c) => c.id === cueId)
    : null;
  const issues = target ? target.issues : result.issues;
  return issues.map((issue) => issue.code);
}

// ---------- 시작 >= 끝 ----------

test('규칙: 시작==끝이면 차단', () => {
  const result = analyze([cue({ startMs: 1000, endMs: 1000 })]);
  assert.deepEqual(codes(result), ['START_NOT_BEFORE_END']);
  assert.equal(result.issues[0].severity, 'blocking');
  assert.equal(result.issues[0].cueId, 'c1');
});

test('규칙: 시작>끝이면 차단', () => {
  const result = analyze([cue({ startMs: 3000, endMs: 2000 })]);
  assert.ok(codes(result).includes('START_NOT_BEFORE_END'));
});

test('규칙: 시작<끝이면 정상', () => {
  const result = analyze([cue()]);
  assert.equal(result.issues.length, 0);
  assert.equal(result.score, 100);
});

// ---------- 겹침 ----------

test('규칙: 인접 큐 겹침은 차단이고 겹침 시간을 보고한다', () => {
  const result = analyze([
    cue({ id: 'a', startMs: 0, endMs: 2000, text: '첫 번째 큐입니다' }),
    cue({ id: 'b', startMs: 1900, endMs: 4000, text: '두 번째 큐입니다' }),
  ]);
  const issue = result.cues[1].issues.find((i) => i.code === 'OVERLAP');
  assert.ok(issue);
  assert.equal(issue.severity, 'blocking');
  assert.equal(issue.relatedCueId, 'a');
  assert.equal(issue.overlapMs, 100);
});

test('규칙: 큐가 맞닿으면(start==prevEnd) 겹침 아님', () => {
  const result = analyze([
    cue({ id: 'a', startMs: 0, endMs: 2000, text: '첫 번째 큐입니다' }),
    cue({ id: 'b', startMs: 2000, endMs: 4000, text: '두 번째 큐입니다' }),
  ], { minGapMs: 0 });
  assert.ok(!codes(result).includes('OVERLAP'));
  assert.equal(result.score, 100);
});

test('규칙: 입력 순서가 뒤바뀌어도 겹침을 찾는다', () => {
  const result = analyze([
    cue({ id: 'later', startMs: 1000, endMs: 3000, text: '늦게 시작하는 큐' }),
    cue({ id: 'earlier', startMs: 0, endMs: 2000, text: '먼저 시작하는 큐' }),
  ]);
  assert.ok(codes(result, 'later').includes('OVERLAP'));
  assert.ok(!codes(result, 'earlier').includes('OVERLAP'));
});

test('규칙: 중첩 큐도 가장 늦게 끝나는 큐와 겹침을 보고한다', () => {
  const result = analyze([
    cue({ id: 'a', startMs: 0, endMs: 5000, text: '가나다라마바사아자차카타파하' }),
    cue({ id: 'b', startMs: 1000, endMs: 2000, text: '짧은 큐' }),
    cue({ id: 'c', startMs: 2500, endMs: 3000, text: '또 짧은 큐' }),
  ]);
  const issue = result.cues.find((c) => c.id === 'c').issues.find(
    (i) => i.code === 'OVERLAP',
  );
  assert.ok(issue);
  assert.equal(issue.relatedCueId, 'a');
  assert.equal(issue.overlapMs, 2500);
});

// ---------- 빈 텍스트 ----------

test('규칙: 빈 문자열 텍스트는 차단', () => {
  const result = analyze([cue({ text: '' })]);
  assert.deepEqual(codes(result), ['EMPTY_TEXT']);
  assert.equal(result.issues[0].severity, 'blocking');
});

test('규칙: 공백·개행만 있는 텍스트는 차단', () => {
  const result = analyze([cue({ text: '  \n\t  ' })]);
  assert.deepEqual(codes(result), ['EMPTY_TEXT']);
});

test('규칙: 정상 텍스트는 EMPTY_TEXT 아님', () => {
  const result = analyze([cue({ text: '내용 있음' })]);
  assert.ok(!codes(result).includes('EMPTY_TEXT'));
});

// ---------- 표시 시간 ----------

test('규칙: 표시 시간이 최소보다 짧으면 경고', () => {
  const result = analyze([cue({ startMs: 0, endMs: 500, text: '짧음' })]);
  const issue = result.issues.find((i) => i.code === 'DURATION_TOO_SHORT');
  assert.ok(issue);
  assert.equal(issue.severity, 'warning');
  assert.equal(issue.durationMs, 500);
  assert.equal(issue.minDurationMs, 800);
});

test('규칙: 표시 시간이 최소와 같으면 경고 없음(경계값)', () => {
  const result = analyze([cue({ startMs: 0, endMs: 800, text: '경계값' })]);
  assert.ok(!codes(result).includes('DURATION_TOO_SHORT'));
  assert.equal(result.score, 100);
});

test('규칙: 시작>=끝 큐에는 표시 시간 부족 경고를 중복 부여하지 않는다', () => {
  const result = analyze([cue({ startMs: 1000, endMs: 1000 })]);
  assert.deepEqual(codes(result), ['START_NOT_BEFORE_END']);
});

// ---------- CPS ----------

test('규칙: CPS가 최대를 초과하면 경고', () => {
  const result = analyze([
    cue({ startMs: 0, endMs: 1000, text: '가나다라마바사아자차카' }), // 11자/1초
  ], { maxCps: 10 });
  const issue = result.issues.find((i) => i.code === 'CPS_TOO_HIGH');
  assert.ok(issue);
  assert.equal(issue.severity, 'warning');
  assert.equal(issue.cps, 11);
  assert.equal(issue.maxCps, 10);
});

test('규칙: CPS가 최대와 같으면 경고 없음(경계값)', () => {
  const result = analyze([
    cue({ startMs: 0, endMs: 1000, text: '가나다라마바사아자차' }), // 10자/1초
  ], { maxCps: 10 });
  assert.ok(!codes(result).includes('CPS_TOO_HIGH'));
});

test('규칙: CPS 계산에서 공백은 제외한다', () => {
  assert.equal(countVisibleChars('가 나 다'), 3);
  const result = analyze([
    cue({ startMs: 0, endMs: 1000, text: '가 나 다 라 마 바 사 아 자 차' }), // 10자
  ], { maxCps: 10 });
  assert.ok(!codes(result).includes('CPS_TOO_HIGH'));
});

test('규칙: 빈 텍스트 큐는 CPS 경고를 내지 않는다', () => {
  const result = analyze([cue({ startMs: 0, endMs: 2000, text: '' })]);
  assert.deepEqual(codes(result), ['EMPTY_TEXT']);
});

// ---------- 간격 ----------

test('규칙: 큐 간 간격이 최소보다 짧으면 경고', () => {
  const result = analyze([
    cue({ id: 'a', startMs: 0, endMs: 2000, text: '첫 번째 큐입니다' }),
    cue({ id: 'b', startMs: 2050, endMs: 4000, text: '두 번째 큐입니다' }),
  ], { minGapMs: 100 });
  const issue = result.cues[1].issues.find((i) => i.code === 'GAP_TOO_SHORT');
  assert.ok(issue);
  assert.equal(issue.severity, 'warning');
  assert.equal(issue.gapMs, 50);
  assert.equal(issue.relatedCueId, 'a');
});

test('규칙: 간격이 최소와 같으면 경고 없음(경계값)', () => {
  const result = analyze([
    cue({ id: 'a', startMs: 0, endMs: 2000, text: '첫 번째 큐입니다' }),
    cue({ id: 'b', startMs: 2100, endMs: 4000, text: '두 번째 큐입니다' }),
  ], { minGapMs: 100 });
  assert.ok(!codes(result).includes('GAP_TOO_SHORT'));
  assert.equal(result.score, 100);
});

test('규칙: minGapMs가 0이면 맞닿은 큐도 경고 없음', () => {
  const result = analyze([
    cue({ id: 'a', startMs: 0, endMs: 2000, text: '첫 번째 큐입니다' }),
    cue({ id: 'b', startMs: 2000, endMs: 4000, text: '두 번째 큐입니다' }),
  ], { minGapMs: 0 });
  assert.equal(result.score, 100);
});

test('규칙: 겹친 큐 쌍에는 간격 부족 경고를 중복 부여하지 않는다', () => {
  const result = analyze([
    cue({ id: 'a', startMs: 0, endMs: 2000, text: '첫 번째 큐입니다' }),
    cue({ id: 'b', startMs: 1900, endMs: 4000, text: '두 번째 큐입니다' }),
  ], { minGapMs: 500 });
  assert.deepEqual(codes(result, 'b'), ['OVERLAP']);
});

// ---------- 교정 사전 ----------

test('규칙: 교정 사전 표현이 있으면 경고와 교정 제안을 낸다', () => {
  const result = analyze([
    cue({ text: '몬타켓 자막을 확인합니다' }),
  ], { corrections: { 몬타켓: '몬타컷' } });
  const issue = result.issues.find((i) => i.code === 'CORRECTION_SUGGESTED');
  assert.ok(issue);
  assert.equal(issue.severity, 'warning');
  assert.equal(issue.wrong, '몬타켓');
  assert.equal(issue.right, '몬타컷');
  assert.equal(issue.count, 1);
  assert.equal(issue.suggestion, '몬타컷 자막을 확인합니다');
});

test('규칙: 같은 틀린 표현이 여러 번 나오면 횟수를 센다', () => {
  const result = analyze([
    cue({ text: '몬타켓 그리고 몬타켓' }),
  ], { corrections: { 몬타켓: '몬타컷' } });
  const issue = result.issues.find((i) => i.code === 'CORRECTION_SUGGESTED');
  assert.equal(issue.count, 2);
  assert.equal(issue.suggestion, '몬타컷 그리고 몬타컷');
  assert.equal(result.corrections[0].count, 2);
});

test('규칙: 서로 다른 교정 표현은 각각 경고하고 제안은 합쳐 적용한다', () => {
  const result = analyze([
    cue({ text: '역활과 되요를 고칩니다' }),
  ], { corrections: { 역활: '역할', 되요: '돼요' } });
  const issues = result.issues.filter((i) => i.code === 'CORRECTION_SUGGESTED');
  assert.equal(issues.length, 2);
  for (const issue of issues) {
    assert.equal(issue.suggestion, '역할과 돼요를 고칩니다');
  }
  assert.equal(result.corrections.length, 2);
});

test('규칙: 교정 제안은 긴 키를 먼저 치환한다', () => {
  const result = analyze([
    cue({ text: '가나다' }),
  ], { corrections: { 가나: 'X', 가나다: 'Y' } });
  const issue = result.issues.find((i) => i.code === 'CORRECTION_SUGGESTED');
  assert.equal(issue.suggestion, 'Y');
});

test('규칙: 교정 사전에 없으면 경고 없음', () => {
  const result = analyze([cue({ text: '정상적인 문장입니다' })], {
    corrections: { 몬타켓: '몬타컷' },
  });
  assert.ok(!codes(result).includes('CORRECTION_SUGGESTED'));
  assert.equal(result.corrections.length, 0);
});

// ---------- 금지 표현 ----------

test('규칙: 금지 표현이 포함되면 경고', () => {
  const result = analyze([cue({ text: '음... 그렇습니다' })], {
    bannedPhrases: ['음...'],
  });
  const issue = result.issues.find((i) => i.code === 'BANNED_PHRASE');
  assert.ok(issue);
  assert.equal(issue.severity, 'warning');
  assert.equal(issue.phrase, '음...');
});

test('규칙: 금지 표현이 없으면 경고 없음', () => {
  const result = analyze([cue({ text: '깔끔한 문장입니다' })], {
    bannedPhrases: ['음...'],
  });
  assert.ok(!codes(result).includes('BANNED_PHRASE'));
});

test('규칙: 중복된 금지 표현 설정은 한 번만 경고한다', () => {
  const result = analyze([cue({ text: '어... 그러니까' })], {
    bannedPhrases: ['어...', '어...'],
  });
  assert.equal(
    result.issues.filter((i) => i.code === 'BANNED_PHRASE').length,
    1,
  );
});

// ---------- 연속 반복 ----------

test('규칙: 같은 텍스트가 연속되면 두 번째 큐에 경고', () => {
  const result = analyze([
    cue({ id: 'a', startMs: 0, endMs: 2000, text: '같은 문장입니다' }),
    cue({ id: 'b', startMs: 2100, endMs: 4100, text: '같은 문장입니다' }),
  ]);
  assert.deepEqual(codes(result, 'a'), []);
  const issue = result.cues[1].issues.find((i) => i.code === 'REPEATED_TEXT');
  assert.ok(issue);
  assert.equal(issue.relatedCueId, 'a');
  assert.equal(issue.severity, 'warning');
});

test('규칙: 공백 차이만 있는 연속 텍스트도 반복으로 본다', () => {
  assert.equal(normalizeText('  같은   문장 '), '같은 문장');
  const result = analyze([
    cue({ id: 'a', startMs: 0, endMs: 2000, text: '같은 문장입니다' }),
    cue({ id: 'b', startMs: 2100, endMs: 4100, text: '  같은  문장입니다 ' }),
  ]);
  assert.ok(codes(result, 'b').includes('REPEATED_TEXT'));
});

test('규칙: 떨어져 있는 같은 텍스트는 반복 경고 없음', () => {
  const result = analyze([
    cue({ id: 'a', startMs: 0, endMs: 2000, text: '같은 문장입니다' }),
    cue({ id: 'b', startMs: 2100, endMs: 4100, text: '다른 문장입니다' }),
    cue({ id: 'c', startMs: 4200, endMs: 6200, text: '같은 문장입니다' }),
  ]);
  assert.ok(!codes(result).includes('REPEATED_TEXT'));
});

test('규칙: 빈 텍스트 연속은 EMPTY_TEXT만 내고 반복 경고는 없음', () => {
  const result = analyze([
    cue({ id: 'a', startMs: 0, endMs: 2000, text: '' }),
    cue({ id: 'b', startMs: 2100, endMs: 4100, text: '   ' }),
  ]);
  assert.deepEqual(codes(result, 'b'), ['EMPTY_TEXT']);
});

// ---------- 화자 표기 ----------

test('규칙: requireSpeaker=true에서 화자 누락은 경고', () => {
  const input = cue();
  delete input.speaker;
  const result = analyze([input], { requireSpeaker: true });
  assert.deepEqual(codes(result), ['MISSING_SPEAKER']);
  assert.equal(result.issues[0].severity, 'warning');
});

test('규칙: requireSpeaker=true에서 빈/공백 화자는 경고', () => {
  for (const speaker of ['', '   ']) {
    const result = analyze([cue({ speaker })], { requireSpeaker: true });
    assert.ok(codes(result).includes('MISSING_SPEAKER'), `speaker=${JSON.stringify(speaker)}`);
  }
});

test('규칙: requireSpeaker=false면 화자 누락 경고 없음', () => {
  const input = cue();
  delete input.speaker;
  const result = analyze([input], { requireSpeaker: false });
  assert.ok(!codes(result).includes('MISSING_SPEAKER'));
  assert.equal(result.score, 100);
});

test('규칙: 화자가 있으면 requireSpeaker=true여도 경고 없음', () => {
  const result = analyze([cue({ speaker: '진행자' })], {
    requireSpeaker: true,
  });
  assert.equal(result.score, 100);
});

// ---------- 점수·판정 ----------

test('점수: 차단·경고 가중치로 감점한다', () => {
  const result = analyze([
    cue({ id: 'a', startMs: 0, endMs: 600, text: '짧음' }),
    cue({ id: 'b', startMs: 1000, endMs: 1000, text: '내용' }),
  ], { minGapMs: 100 });
  assert.equal(result.summary.blockingCount, 1);
  assert.equal(result.summary.warningCount, 1);
  assert.equal(
    result.score,
    100 -
      result.summary.blockingCount * SCORE_WEIGHTS.blocking -
      result.summary.warningCount * SCORE_WEIGHTS.warning,
  );
  assert.equal(result.score, 80);
  assert.equal(result.grade, '주의');
});

test('점수: 차단 1건은 15점 감점, 경고 1건은 5점 감점', () => {
  const blocking = analyze([cue({ startMs: 1000, endMs: 1000 })]);
  assert.equal(blocking.score, 85);

  const warning = analyze([cue({ startMs: 0, endMs: 500, text: '짧음' })]);
  assert.equal(warning.score, 95);
});

test('점수: 0점 아래로 내려가지 않는다', () => {
  const result = analyze(
    Array.from({ length: 4 }, (_, i) =>
      cue({
        id: `c${i}`,
        startMs: i * 3000,
        endMs: i * 3000,
        text: '',
      }),
    ),
  );
  assert.ok(result.summary.blockingCount >= 8);
  assert.equal(result.score, 0);
  assert.equal(result.grade, '불량');
});

test('점수: 등급 경계(90 양호, 70 주의, 55 불량)', () => {
  const twoWarnings = analyze([
    cue({ id: 'a', startMs: 0, endMs: 500, text: '짧음' }),
    cue({ id: 'b', startMs: 600, endMs: 1100, text: '다른 문장' }),
  ], { minGapMs: 100 });
  assert.equal(twoWarnings.score, 90);
  assert.equal(twoWarnings.grade, '양호');

  const twoBlocking = analyze([
    cue({ id: 'a', startMs: 0, endMs: 0, text: '내용' }),
    cue({ id: 'b', startMs: 100, endMs: 100, text: '다른 내용' }),
  ]);
  assert.equal(twoBlocking.score, 70);
  assert.equal(twoBlocking.grade, '주의');

  const threeBlocking = analyze([
    cue({ id: 'a', startMs: 0, endMs: 0, text: '첫 번째 내용' }),
    cue({ id: 'b', startMs: 100, endMs: 100, text: '두 번째 내용' }),
    cue({ id: 'c', startMs: 200, endMs: 200, text: '세 번째 내용' }),
  ]);
  assert.equal(threeBlocking.score, 55);
  assert.equal(threeBlocking.grade, '불량');
});

test('결과: 큐별 필드(durationMs, charCount, cps, status)를 계산한다', () => {
  const result = analyze([cue({ startMs: 1000, endMs: 3000, text: '가 나 다 라' })]);
  const target = result.cues[0];
  assert.equal(target.durationMs, 2000);
  assert.equal(target.charCount, 4);
  assert.equal(target.cps, 2);
  assert.equal(target.status, 'ok');
  assert.equal(result.summary.cueCount, 1);
  assert.equal(result.summary.affectedCues, 0);
});

test('결과: 스키마 오류 시 한국어 메시지로 예외를 던진다', () => {
  assert.throws(
    () => analyzeSubtitle({ cues: [{ id: 'x' }] }),
    (error) => {
      assert.equal(error.name, 'SubtitleValidationError');
      assert.ok(Array.isArray(error.errors));
      assert.match(error.message, /입력 검증 실패/);
      assert.match(error.message, /startMs/);
      return true;
    },
  );
});

// ---------- 샘플 ----------

function loadSample(name) {
  const url = new URL(`./samples-qc/${name}`, import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8'));
}

test('샘플: 정상 샘플은 문제 없이 100점', () => {
  const result = analyzeSubtitle(loadSample('normal.json'));
  assert.equal(result.summary.cueCount, 4);
  assert.equal(result.summary.totalIssues, 0);
  assert.equal(result.score, 100);
  assert.equal(result.grade, '양호');
});

test('샘플: 싱크 문제 샘플은 겹침·시작>=끝 차단과 시간 경고를 포함한다', () => {
  const result = analyzeSubtitle(loadSample('sync-problems.json'));
  assert.ok(result.summary.blockingCount >= 2);
  assert.ok(codes(result).includes('OVERLAP'));
  assert.ok(codes(result).includes('START_NOT_BEFORE_END'));
  assert.ok(codes(result).includes('DURATION_TOO_SHORT'));
  assert.ok(codes(result).includes('CPS_TOO_HIGH'));
  assert.ok(codes(result).includes('GAP_TOO_SHORT'));
  assert.ok(result.score < 100);
});

test('샘플: 오탈자·반복 샘플은 교정·금지어·반복·화자·빈 텍스트를 포함한다', () => {
  const result = analyzeSubtitle(loadSample('typos-repeats.json'));
  assert.ok(codes(result).includes('CORRECTION_SUGGESTED'));
  assert.ok(codes(result).includes('BANNED_PHRASE'));
  assert.ok(codes(result).includes('REPEATED_TEXT'));
  assert.ok(codes(result).includes('MISSING_SPEAKER'));
  assert.ok(codes(result).includes('EMPTY_TEXT'));
  assert.ok(result.corrections.length >= 2);
  assert.ok(result.corrections.every((row) => row.wrong !== row.right));
});
