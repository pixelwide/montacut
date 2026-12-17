import test from 'node:test';
import assert from 'node:assert/strict';
import { createNormalizationPlan, renderMarkdownReport } from './index.mjs';

function makePlan({ measurement = {}, profiles, policy = {} } = {}) {
  return createNormalizationPlan({
    measurement: {
      integratedLufs: -24,
      shortTermMaxLufs: -21,
      momentaryMaxLufs: -20,
      truePeakDbtp: -12,
      lra: 9,
      silenceRatio: 0.08,
      shortTermLufs: [-25, -24.5, -24, -24.2],
      ...measurement,
    },
    profiles: profiles ?? [
      { name: 'YouTube', targetLufs: -14, toleranceLufs: 1, truePeakLimitDbtp: -1 },
      { name: 'Broadcast', targetLufs: -23, toleranceLufs: 1, truePeakLimitDbtp: -1 },
    ],
    policy,
  });
}

test('마크다운 요약은 제목과 입력/정책/비교표 섹션을 포함한다', () => {
  const md = renderMarkdownReport(makePlan());
  assert.match(md, /^# 몬타컷 라우드니스 정규화 검사 요약/);
  assert.ok(md.includes('## 입력 측정값'));
  assert.ok(md.includes('## 적용 정책'));
  assert.ok(md.includes('## 플랫폼 비교표'));
  assert.ok(md.includes('## 플랫폼별 상세'));
});

test('비교표는 모든 플랫폼 행과 상태를 포함한다', () => {
  const md = renderMarkdownReport(makePlan());
  const tableLines = md.split('\n').filter((line) => line.startsWith('| YouTube') || line.startsWith('| Broadcast'));
  assert.equal(tableLines.length, 2);
  assert.ok(tableLines[0].includes('| YouTube |'));
  assert.ok(tableLines[1].includes('| Broadcast |'));
  assert.ok(tableLines[0].includes('warning'));
  assert.ok(tableLines[1].includes('pass'));
});

test('권장 게인과 편차를 부호와 소수점으로 표시한다', () => {
  const md = renderMarkdownReport(makePlan());
  assert.ok(md.includes('| +10.00 |'));
  assert.ok(md.includes('| +1.00 |'));
  assert.ok(md.includes('- 편차: +10.00 dB'));
  assert.ok(md.includes('- 권장 게인: +10.00 dB'));
});

test('리미터 필요/불필요와 클리핑 위험을 표시한다', () => {
  const md = renderMarkdownReport(
    makePlan({
      measurement: { integratedLufs: -14, truePeakDbtp: 0.5 },
      profiles: [{ name: 'YouTube', targetLufs: -14, toleranceLufs: 1, truePeakLimitDbtp: -1 }],
    }),
  );
  assert.ok(md.includes('필요 (1.50 dB)'));
  assert.ok(md.includes('리미터 후 -1.00 dBTP'));
  assert.ok(md.includes('- 클리핑 위험: 예'));
  assert.ok(md.includes('`LIMITER_REQUIRED`'));
  assert.ok(md.includes('`CLIPPING_RISK`'));
});

test('리미터 불가 플랫폼은 불가 문구와 오류를 표시한다', () => {
  const md = renderMarkdownReport(
    makePlan({
      measurement: { integratedLufs: -14, truePeakDbtp: 0.5 },
      profiles: [{ name: 'NoLimiter', targetLufs: -14, toleranceLufs: 1, truePeakLimitDbtp: -1 }],
      policy: { limiterAllowed: false },
    }),
  );
  assert.ok(md.includes('필요하지만 불가 (1.50 dB)'));
  assert.ok(md.includes('### NoLimiter (error)'));
  assert.ok(md.includes('[error] `LIMITER_NOT_ALLOWED`'));
});

test('플랫폼 이름의 파이프 문자를 마크다운 셀에서 이스케이프한다', () => {
  const md = renderMarkdownReport(
    makePlan({
      profiles: [{ name: 'A|B', targetLufs: -14, toleranceLufs: 1, truePeakLimitDbtp: -1 }],
    }),
  );
  assert.ok(md.includes('| A\\|B |'));
});

test('요약 상단에 전체 상태와 건수를 표시한다', () => {
  const md = renderMarkdownReport(makePlan());
  assert.ok(md.includes('전체 상태: **warning**'));
  assert.ok(md.includes('플랫폼 2개'));
  assert.match(md, /오류 \d+건, 경고 \d+건, 통과 \d+건/);
});

test('무음 비율은 퍼센트로, LRA는 LU로 표시한다', () => {
  const md = renderMarkdownReport(makePlan());
  assert.ok(md.includes('| 무음 비율 | 8.0% |'));
  assert.ok(md.includes('| LRA | 9.00 LU |'));
});

test('게인 제한 플랫폼은 제한 문구를 표시한다', () => {
  const md = renderMarkdownReport(
    makePlan({
      profiles: [{ name: 'QuietShort', targetLufs: -11, toleranceLufs: 1, truePeakLimitDbtp: -1 }],
    }),
  );
  assert.ok(md.includes('(최대 조정량으로 제한됨)'));
  assert.ok(md.includes('`GAIN_LIMITED`'));
});

test('잘못된 plan 입력이면 TypeError를 던진다', () => {
  assert.throws(() => renderMarkdownReport(null), /plan은/);
  assert.throws(() => renderMarkdownReport({}), /plan은/);
});
