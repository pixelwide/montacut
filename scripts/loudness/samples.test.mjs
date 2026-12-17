import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createNormalizationPlan, renderMarkdownReport } from './index.mjs';

async function loadSample(name) {
  const url = new URL(`./samples/${name}.json`, import.meta.url);
  return JSON.parse(await readFile(url, 'utf8'));
}

function byName(plan, name) {
  return plan.plans.find((item) => item.platform.name === name);
}

function hasCode(platformPlan, code) {
  return platformPlan.findings.some((item) => item.code === code);
}

test('정상 샘플은 모든 플랫폼에서 통과한다', async () => {
  const input = await loadSample('normal');
  const result = createNormalizationPlan(input);
  assert.equal(result.summary.overallStatus, 'pass');
  assert.equal(result.plans.length, 3);
  for (const p of result.plans) {
    assert.equal(p.status, 'pass', `${p.platform.name} 상태`);
    assert.equal(p.limiter.required, false);
    assert.equal(p.clippingRisk, false);
  }
});

test('정상 샘플의 YouTube는 허용 오차 안이라 게인 0이다', async () => {
  const input = await loadSample('normal');
  const result = createNormalizationPlan(input);
  const youtube = byName(result, 'YouTube');
  assert.equal(youtube.recommendedGainDb, 0);
  assert.equal(youtube.withinTolerance, true);
  assert.ok(hasCode(youtube, 'TARGET_WITHIN_TOLERANCE'));
});

test('조용한 샘플은 YouTube에서 양의 게인과 노이즈 플로어 경고를 낸다', async () => {
  const input = await loadSample('quiet');
  const result = createNormalizationPlan(input);
  const youtube = byName(result, 'YouTube');
  assert.equal(youtube.recommendedGainDb, 10);
  assert.equal(youtube.projected.integratedLufs, -14);
  assert.equal(youtube.projected.truePeakDbtp, -2);
  assert.equal(youtube.limiter.required, false);
  assert.ok(hasCode(youtube, 'NOISE_FLOOR_RISE'));
  assert.equal(youtube.status, 'warning');
});

test('조용한 샘플의 Broadcast는 허용 오차 안이라 게인 0으로 통과한다', async () => {
  const input = await loadSample('quiet');
  const result = createNormalizationPlan(input);
  const broadcast = byName(result, 'Broadcast');
  assert.equal(broadcast.deviationDb, 1);
  assert.equal(broadcast.recommendedGainDb, 0);
  assert.equal(broadcast.status, 'pass');
});

test('조용한 샘플의 Shorts는 최대 게인 제한과 리미터 필요를 함께 판정한다', async () => {
  const input = await loadSample('quiet');
  const result = createNormalizationPlan(input);
  const shorts = byName(result, 'Shorts');
  assert.equal(shorts.deviationDb, 13);
  assert.equal(shorts.recommendedGainDb, 12);
  assert.equal(shorts.gainLimited, true);
  assert.ok(hasCode(shorts, 'GAIN_LIMITED'));
  assert.equal(shorts.limiter.required, true);
  assert.equal(shorts.projected.truePeakDbtp, 0);
  assert.equal(shorts.projected.truePeakAfterLimiterDbtp, -1);
});

test('시끄러운 샘플은 YouTube에서 리미터 필요와 클리핑 위험을 낸다', async () => {
  const input = await loadSample('loud');
  const result = createNormalizationPlan(input);
  const youtube = byName(result, 'YouTube');
  assert.equal(youtube.recommendedGainDb, 0);
  assert.equal(youtube.limiter.required, true);
  assert.equal(youtube.limiter.reductionDb, 1.2);
  assert.equal(youtube.clippingRisk, true);
  assert.ok(hasCode(youtube, 'LIMITER_REQUIRED'));
  assert.ok(hasCode(youtube, 'CLIPPING_RISK'));
});

test('시끄러운 샘플은 구간 점프와 LRA/무음 정상 판정을 포함한다', async () => {
  const input = await loadSample('loud');
  const result = createNormalizationPlan(input);
  const youtube = byName(result, 'YouTube');
  assert.ok(hasCode(youtube, 'LOUDNESS_JUMP'));
  assert.ok(hasCode(youtube, 'LRA_OK'));
  assert.ok(hasCode(youtube, 'SILENCE_OK'));
  assert.equal(youtube.status, 'warning');
});

test('시끄러운 샘플의 Broadcast는 감쇠 게인으로 리미터 없이 처리한다', async () => {
  const input = await loadSample('loud');
  const result = createNormalizationPlan(input);
  const broadcast = byName(result, 'Broadcast');
  assert.equal(broadcast.recommendedGainDb, -10);
  assert.equal(broadcast.limiter.required, false);
  assert.equal(broadcast.projected.truePeakDbtp, -9.8);
  assert.ok(hasCode(broadcast, 'LOUDNESS_JUMP'));
  assert.equal(broadcast.status, 'warning');
});

test('시끄러운 샘플의 Shorts는 양의 게인 후 리미터 감쇠량을 계산한다', async () => {
  const input = await loadSample('loud');
  const result = createNormalizationPlan(input);
  const shorts = byName(result, 'Shorts');
  assert.equal(shorts.recommendedGainDb, 2);
  assert.equal(shorts.projected.truePeakDbtp, 2.2);
  assert.equal(shorts.limiter.reductionDb, 3.2);
  assert.equal(shorts.projected.truePeakAfterLimiterDbtp, -1);
});

test('세 샘플 모두 마크다운 요약을 렌더링한다', async () => {
  for (const name of ['normal', 'quiet', 'loud']) {
    const input = await loadSample(name);
    const result = createNormalizationPlan(input);
    const md = renderMarkdownReport(result);
    assert.ok(md.includes('## 플랫폼 비교표'));
    assert.ok(md.includes('YouTube'));
    assert.ok(md.includes('Broadcast'));
    assert.ok(md.includes('Shorts'));
  }
});
