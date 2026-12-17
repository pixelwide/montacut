import test from 'node:test';
import assert from 'node:assert/strict';
import { checkClip } from './helpers.mjs';

function stepOf(result, type) {
  return result.plan.steps.find((step) => step.type === type);
}

test('변환 계획에 소스와 대상 메타데이터가 포함된다', () => {
  const result = checkClip();
  assert.deepEqual(result.plan.source, {
    colorspace: 'bt709',
    transfer: 'gamma',
    range: 'limited',
    bitDepth: 8,
    hdrMetadata: false,
  });
  assert.equal(result.plan.target.colorspace, 'bt709');
  assert.equal(result.plan.target.range, 'limited');
  assert.equal(result.plan.target.bitDepth, 8);
  assert.equal(result.plan.workingColorspace, 'bt709');
});

test('로그 변환 누락 시 log-conversion 단계가 missing이다', () => {
  const result = checkClip({ colorspace: 'log', transfer: 'log' });
  const step = stepOf(result, 'log-conversion');
  assert.ok(step);
  assert.equal(step.status, 'missing');
  assert.equal(step.from, 'log');
  assert.equal(step.to, 'bt709');
});

test('로그 변환 정책이 있으면 log-conversion 단계가 ready이다', () => {
  const result = checkClip(
    { colorspace: 'log', transfer: 'log' },
    { logConversion: 'log-to-bt709' },
  );
  const step = stepOf(result, 'log-conversion');
  assert.ok(step);
  assert.equal(step.status, 'ready');
  assert.equal(step.policy, 'log-to-bt709');
});

test('bt2020에서 bt709로 축소할 때 tonemapping 단계가 missing이다', () => {
  const result = checkClip(
    { colorspace: 'bt2020', transfer: 'pq' },
    { export: { colorspace: 'bt709' }, tonemapping: 'none' },
  );
  const step = stepOf(result, 'tonemapping');
  assert.ok(step);
  assert.equal(step.status, 'missing');
  assert.equal(step.from, 'bt2020');
  assert.equal(step.to, 'bt709');
});

test('톤매핑 정책이 있으면 tonemapping 단계가 ready이다', () => {
  const result = checkClip(
    { colorspace: 'bt2020', transfer: 'pq' },
    { export: { colorspace: 'bt709' }, tonemapping: 'hable' },
  );
  const step = stepOf(result, 'tonemapping');
  assert.ok(step);
  assert.equal(step.status, 'ready');
  assert.equal(step.policy, 'hable');
});

test('작업 색공간과 다른 클립은 gamut-conversion 단계를 포함한다', () => {
  const result = checkClip({ colorspace: 'srgb', transfer: 'srgb' });
  const step = stepOf(result, 'gamut-conversion');
  assert.ok(step);
  assert.equal(step.from, 'srgb');
  assert.equal(step.to, 'bt709');
});

test('작업 색공간과 내보내기 색공간이 다르면 내보내기 gamut-conversion 단계를 포함한다', () => {
  const result = checkClip(
    {},
    { workingColorspace: 'bt709', export: { colorspace: 'bt2020', transfer: 'pq' } },
  );
  const gamutSteps = result.plan.steps.filter((step) => step.type === 'gamut-conversion');
  assert.equal(gamutSteps.length, 1);
  assert.equal(gamutSteps[0].from, 'bt709');
  assert.equal(gamutSteps[0].to, 'bt2020');
});

test('범위 불일치 시 range-conversion 단계를 포함한다', () => {
  const result = checkClip({ range: 'full' }, { export: { range: 'limited' } });
  const step = stepOf(result, 'range-conversion');
  assert.ok(step);
  assert.equal(step.from, 'full');
  assert.equal(step.to, 'limited');
  assert.match(step.note, /이중 변환 위험/);
});

test('비트심도 변환과 디더링 단계를 포함한다', () => {
  const result = checkClip(
    { bitDepth: 10 },
    { export: { bitDepth: 8, dithering: 'none' } },
  );
  const bitDepthStep = stepOf(result, 'bit-depth-conversion');
  assert.ok(bitDepthStep);
  assert.equal(bitDepthStep.from, 10);
  assert.equal(bitDepthStep.to, 8);
  const ditherStep = stepOf(result, 'dithering');
  assert.ok(ditherStep);
  assert.equal(ditherStep.status, 'missing');
});

test('디더링 정책이 있으면 dithering 단계가 ready이다', () => {
  const result = checkClip(
    { bitDepth: 10 },
    { export: { bitDepth: 8, dithering: 'ordered' } },
  );
  const step = stepOf(result, 'dithering');
  assert.ok(step);
  assert.equal(step.status, 'ready');
  assert.equal(step.policy, 'ordered');
});

test('변환 단계 순서는 1부터 연속 증가한다', () => {
  const result = checkClip(
    { colorspace: 'bt2020', transfer: 'pq', range: 'full', bitDepth: 10 },
    {
      export: { colorspace: 'bt709', range: 'limited', bitDepth: 8, dithering: 'none' },
      tonemapping: 'hable',
    },
  );
  const orders = result.plan.steps.map((step) => step.order);
  assert.deepEqual(
    orders,
    Array.from({ length: orders.length }, (_, index) => index + 1),
  );
});

test('색공간이 같으면 불필요한 gamut-conversion이 없다', () => {
  const result = checkClip();
  const gamutSteps = result.plan.steps.filter((step) => step.type === 'gamut-conversion');
  assert.equal(gamutSteps.length, 0);
});

test('HDR 메타데이터 유무는 불리언으로 정규화된다', () => {
  const withMeta = checkClip({ hdrMetadata: { maxCLL: 1000 } });
  assert.equal(withMeta.plan.source.hdrMetadata, true);
  const withoutMeta = checkClip({ hdrMetadata: null });
  assert.equal(withoutMeta.plan.source.hdrMetadata, false);
});
