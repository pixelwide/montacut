import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyze, validateInput, selectLevel, checkMonotonicity, runSamples, SAMPLES, REASON,
} from './lod.mjs';

const sample = (name) => SAMPLES.find((s) => s.name === name);
const run = (name) => analyze(sample(name));

test('합성 샘플 6종이 모두 존재한다', () => {
  assert.ok(SAMPLES.length >= 6);
  for (const n of ['정상', '경계값', '낭비', '부족', '메모리 초과', '빈 입력']) {
    assert.ok(sample(n), n);
  }
});

test('정상 샘플은 오류·경고 없이 통과한다', () => {
  const r = run('정상');
  assert.equal(r.ok, true);
  assert.equal(r.errors.length, 0);
  assert.equal(r.warnings.length, 0);
  assert.equal(r.passes.length, 3);
  assert.equal(r.summary.passCount, 3);
});

test('정상 샘플은 줌별 최소 밀도 단계를 선택한다', () => {
  const r = run('정상');
  assert.deepEqual(r.selections.map((s) => s.levelId), ['L1', 'L2', 'L3']);
  assert.deepEqual(r.selections.map((s) => s.status), [REASON.PASS, REASON.PASS, REASON.PASS]);
});

test('경계값 샘플은 오류·경고 없이 통과한다', () => {
  const r = run('경계값');
  assert.equal(r.ok, true);
  assert.equal(r.errors.length, 0);
  assert.equal(r.warnings.length, 0);
  assert.equal(r.passes.length, 3);
});

test('최소 밀도와 정확히 같은 선택은 통과한다', () => {
  const r = run('경계값');
  const exact = r.selections.find((s) => s.zoomIndex === 1);
  assert.equal(exact.levelId, 'B0');
  assert.equal(exact.peaksPerPixel, 2);
  assert.equal(exact.status, REASON.PASS);
});

test('메모리 예산과 정확히 같은 단계는 초과가 아니다', () => {
  const r = run('경계값');
  const exact = r.selections.find((s) => s.zoomIndex === 2);
  assert.equal(exact.levelId, 'B1');
  assert.equal(exact.memoryBytes, 20000);
  assert.equal(exact.status, REASON.PASS);
});

test('낭비 경계(정확히 wasteFactor배)는 경고하지 않는다', () => {
  const r = run('경계값');
  const edge = r.selections.find((s) => s.zoomIndex === 0);
  assert.equal(edge.levelId, 'B0');
  assert.equal(edge.peaksPerPixel, 4);
  assert.equal(edge.status, REASON.PASS);
});

test('낭비 샘플은 과도한 해상도 경고를 낸다', () => {
  const r = run('낭비');
  assert.equal(r.ok, true);
  assert.equal(r.errors.length, 0);
  assert.equal(r.warnings.length, 1);
  assert.equal(r.warnings[0].code, REASON.WASTE);
  assert.equal(r.selections[0].status, REASON.WASTE);
  assert.equal(r.passes.length, 0);
});

test('낭비 샘플은 선택 단계와 밀도를 기록한다', () => {
  const r = run('낭비');
  assert.equal(r.selections[0].levelId, 'W0');
  assert.equal(r.selections[0].peaksPerPixel, 10);
  assert.match(r.warnings[0].message, /10배/);
});

test('부족 샘플은 해상도 부족 경고를 내고 단계를 비운다', () => {
  const r = run('부족');
  assert.equal(r.ok, true);
  assert.equal(r.errors.length, 0);
  assert.equal(r.warnings.length, 1);
  assert.equal(r.warnings[0].code, REASON.INSUFFICIENT);
  assert.equal(r.selections[0].levelId, null);
  assert.equal(r.selections[0].status, REASON.INSUFFICIENT);
});

test('부족 샘플은 통과 목록이 비어 있다', () => {
  const r = run('부족');
  assert.equal(r.passes.length, 0);
  assert.equal(r.summary.warningCount, 1);
});

test('메모리 초과 샘플은 오류로 분류된다', () => {
  const r = run('메모리 초과');
  assert.equal(r.ok, false);
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].code, REASON.MEMORY);
  assert.equal(r.selections[0].status, REASON.MEMORY);
  assert.equal(r.selections[0].levelId, 'L1');
  assert.equal(r.summary.errorCount, 1);
});

test('빈 입력 샘플은 빈 입력 경고만 낸다', () => {
  const r = run('빈 입력');
  assert.equal(r.ok, true);
  assert.equal(r.errors.length, 0);
  assert.equal(r.warnings.length, 1);
  assert.equal(r.warnings[0].code, REASON.EMPTY);
  assert.equal(r.selections.length, 0);
  assert.equal(r.summary.zoomCount, 0);
  assert.equal(r.summary.totalSamples, 10000);
});

test('결과는 JSON 직렬화 가능하다', () => {
  const results = runSamples();
  const parsed = JSON.parse(JSON.stringify(results));
  assert.equal(parsed.length, SAMPLES.length);
  assert.equal(parsed[0].name, '정상');
});

test('잘못된 클립은 오류를 반환한다', () => {
  const r = analyze({ ...sample('정상'), clip: { durationSec: 0, sampleRate: 1000, channels: 1 } });
  assert.equal(r.ok, false);
  assert.equal(r.errors[0].code, REASON.INVALID);
  assert.equal(r.summary, null);
  assert.equal(validateInput({ ...sample('정상'), clip: { durationSec: 1, sampleRate: 1000, channels: 0 } }).length, 1);
});

test('빈 피라미드 단계는 오류다', () => {
  const r = analyze({ ...sample('정상'), levels: [] });
  assert.equal(r.ok, false);
  assert.equal(r.errors[0].code, REASON.INVALID);
});

test('단계 값이 잘못되면 오류다', () => {
  const r = analyze({ ...sample('정상'), levels: [{ id: 'X', peaksPerSample: 0, memoryBytes: 10 }] });
  assert.equal(r.ok, false);
  assert.equal(r.errors[0].code, REASON.INVALID);
});

test('정책 값이 잘못되면 오류다', () => {
  const r = analyze({ ...sample('정상'), policy: { maxMemoryBytes: -1, minPeaksPerPixel: 2 } });
  assert.equal(r.ok, false);
  assert.equal(r.errors[0].code, REASON.INVALID);
  assert.equal(analyze({ ...sample('정상'), policy: { maxMemoryBytes: 1000, minPeaksPerPixel: 0 } }).ok, false);
});

test('줌 목록이 배열이 아니면 오류다', () => {
  const r = analyze({ ...sample('정상'), zooms: null });
  assert.equal(r.ok, false);
  assert.equal(r.errors[0].code, REASON.INVALID);
});

test('잘못된 줌 항목은 해당 항목만 오류로 표시한다', () => {
  const r = analyze({ ...sample('정상'), zooms: [{ secPerPixel: 1 }, { secPerPixel: 0 }] });
  assert.equal(r.ok, false);
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].zoomIndex, 1);
  assert.equal(r.selections[1].status, REASON.INVALID);
  assert.equal(r.selections[0].status, REASON.PASS);
});

test('selectLevel은 최소 밀도 이상 중 가장 낮은 밀도를 고른다', () => {
  const levels = [
    { id: 'A', peaksPerSample: 0.001, memoryBytes: 10 },
    { id: 'B', peaksPerSample: 0.004, memoryBytes: 40 },
    { id: 'C', peaksPerSample: 0.016, memoryBytes: 160 },
  ];
  const chosen = selectLevel({ samplesPerPixel: 1000, levels, minPeaksPerPixel: 2 });
  assert.equal(chosen.id, 'B');
  assert.equal(chosen.peaksPerPixel, 4);
});

test('selectLevel은 밀도 동률 시 메모리가 작은 단계를 고른다', () => {
  const levels = [
    { id: 'BIG', peaksPerSample: 0.01, memoryBytes: 200 },
    { id: 'SMALL', peaksPerSample: 0.01, memoryBytes: 100 },
  ];
  const chosen = selectLevel({ samplesPerPixel: 1000, levels, minPeaksPerPixel: 1 });
  assert.equal(chosen.id, 'SMALL');
});

test('selectLevel은 조건을 만족하는 단계가 없으면 null을 반환한다', () => {
  const levels = [{ id: 'A', peaksPerSample: 0.01, memoryBytes: 10 }];
  assert.equal(selectLevel({ samplesPerPixel: 100, levels, minPeaksPerPixel: 5 }), null);
  assert.equal(selectLevel({ samplesPerPixel: 500, levels, minPeaksPerPixel: 5 }).id, 'A');
});

test('단조성 검사는 줌인 시 해상도 증가를 통과시킨다', () => {
  const selections = [
    { zoomIndex: 0, secPerPixel: 1, levelId: 'L1', peaksPerSample: 0.004 },
    { zoomIndex: 1, secPerPixel: 0.25, levelId: 'L2', peaksPerSample: 0.016 },
    { zoomIndex: 2, secPerPixel: 0.0625, levelId: 'L3', peaksPerSample: 0.064 },
  ];
  assert.equal(checkMonotonicity(selections).length, 0);
});

test('단조성 검사는 줌인 시 해상도 감소를 위반으로 잡는다', () => {
  const selections = [
    { zoomIndex: 0, secPerPixel: 1, levelId: 'L2', peaksPerSample: 0.016 },
    { zoomIndex: 1, secPerPixel: 0.25, levelId: 'L1', peaksPerSample: 0.004 },
  ];
  const v = checkMonotonicity(selections);
  assert.equal(v.length, 1);
  assert.equal(v[0].from.levelId, 'L2');
  assert.equal(v[0].to.levelId, 'L1');
});

test('단조성 검사는 선택 없는 줌을 건너뛴다', () => {
  const selections = [
    { zoomIndex: 0, secPerPixel: 1, levelId: 'L2', peaksPerSample: 0.016 },
    { zoomIndex: 1, secPerPixel: 0.5, levelId: null, peaksPerSample: null },
    { zoomIndex: 2, secPerPixel: 0.25, levelId: 'L3', peaksPerSample: 0.064 },
  ];
  assert.equal(checkMonotonicity(selections).length, 0);
});

test('정책의 wasteFactor로 낭비 기준을 조정한다', () => {
  const base = {
    clip: { durationSec: 5, sampleRate: 1000, channels: 1 },
    zooms: [{ secPerPixel: 1 }],
    levels: [{ id: 'W0', peaksPerSample: 0.003, memoryBytes: 1000 }],
  };
  const loose = analyze({ ...base, policy: { maxMemoryBytes: 10000, minPeaksPerPixel: 1, wasteFactor: 4 } });
  const strict = analyze({ ...base, policy: { maxMemoryBytes: 10000, minPeaksPerPixel: 1, wasteFactor: 2 } });
  assert.equal(loose.ok, true);
  assert.equal(loose.warnings.length, 0);
  assert.equal(strict.warnings.length, 1);
  assert.equal(strict.warnings[0].code, REASON.WASTE);
});

test('메모리 초과와 낭비가 겹치면 오류 상태를 우선한다', () => {
  const r = analyze({
    clip: { durationSec: 5, sampleRate: 1000, channels: 1 },
    zooms: [{ secPerPixel: 1 }],
    levels: [{ id: 'W0', peaksPerSample: 0.01, memoryBytes: 5000 }],
    policy: { maxMemoryBytes: 1000, minPeaksPerPixel: 1 },
  });
  assert.equal(r.ok, false);
  assert.equal(r.selections[0].status, REASON.MEMORY);
  assert.equal(r.errors[0].code, REASON.MEMORY);
  assert.equal(r.warnings[0].code, REASON.WASTE);
});
