import test from 'node:test';
import assert from 'node:assert/strict';
import { syntheticCases } from './samples/cases.mjs';
import { evaluateCase, renderMarkdown } from './index.mjs';

function findCase(id) {
  const item = syntheticCases.find((entry) => entry.id === id);
  assert.ok(item, `missing synthetic case: ${id}`);
  return item;
}

test('합성 샘플은 최소 6건 이상 제공된다', () => {
  assert.ok(syntheticCases.length >= 6, `only ${syntheticCases.length} cases`);
});

test('합성 샘플은 필수 유형(선형·hold·ease-in-out·베지어·중복 키·외삽)을 포함한다', () => {
  const ids = syntheticCases.map((item) => item.id);
  assert.ok(ids.includes('linear-opacity'));
  assert.ok(ids.includes('hold-opacity'));
  assert.ok(ids.includes('ease-in-out-scale'));
  assert.ok(ids.includes('cubic-bezier-position'));
  assert.ok(ids.includes('duplicate-key-later-wins'));
  assert.ok(ids.includes('extrapolation-hold'));
});

test('모든 합성 샘플이 평가되고 마크다운으로 렌더링된다', () => {
  for (const item of syntheticCases) {
    const result = evaluateCase(item);
    assert.equal(result.samples.length, item.sampleTimes.length, item.id);
    assert.equal(result.property, item.property, item.id);
    const markdown = renderMarkdown(result, { title: item.title });
    assert.ok(markdown.startsWith(`# ${item.title}`), item.id);
    assert.ok(markdown.includes('## 샘플별 계산값'), item.id);
  }
});

test('선형 합성 샘플은 중간값 0.5를 계산한다', () => {
  const result = evaluateCase(findCase('linear-opacity'));
  assert.equal(result.samples[0].value, 0.2);
  assert.equal(result.samples[2].value, 0.5);
  assert.equal(result.samples[4].value, 0.8);
  assert.equal(result.warnings.length, 0);
});

test('hold 합성 샘플은 다음 키 전까지 이전 값을 유지한다', () => {
  const result = evaluateCase(findCase('hold-opacity'));
  assert.equal(result.samples[1].value, 0.1);
  assert.equal(result.samples[2].value, 1);
  assert.equal(result.samples[3].value, 1);
  assert.equal(result.samples[4].value, 0.4);
});

test('ease-in-out 합성 샘플은 중앙에서 1.5를 계산한다', () => {
  const result = evaluateCase(findCase('ease-in-out-scale'));
  const middle = result.samples.find((sample) => sample.time === 1);
  assert.ok(Math.abs(middle.value - 1.5) < 1e-9);
  assert.equal(middle.segment.easing.type, 'ease-in-out');
});

test('cubic-bezier 합성 샘플은 양 끝점과 베지어 중간값을 가진다', () => {
  const result = evaluateCase(findCase('cubic-bezier-position'));
  assert.equal(result.samples[0].value, -100);
  assert.equal(result.samples[result.samples.length - 1].value, 200);
  const middle = result.samples.find((sample) => sample.time === 0.6);
  assert.ok(middle.value > -100 && middle.value < 200);
  assert.equal(middle.segment.easing.type, 'cubic-bezier');
});

test('중복 키 합성 샘플은 뒤 키 우선 경고와 값 0.9를 사용한다', () => {
  const result = evaluateCase(findCase('duplicate-key-later-wins'));
  assert.equal(result.summary.duplicateKeyCount, 1);
  assert.ok(result.warnings.some((warning) => warning.code === 'DUPLICATE_KEY_TIME'));
  const atOne = result.samples.find((sample) => sample.time === 1);
  assert.equal(atOne.value, 0.9);
  assert.equal(result.keys.find((key) => key.time === 1).value, 0.9);
});

test('외삽 합성 샘플은 앞뒤 고정값과 외삽 경고를 가진다', () => {
  const result = evaluateCase(findCase('extrapolation-hold'));
  assert.equal(result.samples[0].value, 0.25);
  assert.equal(result.samples[0].extrapolated, true);
  assert.equal(result.samples[result.samples.length - 1].value, 0.75);
  assert.ok(result.warnings.some((warning) => warning.code === 'EXTRAPOLATION_BEFORE'));
  assert.ok(result.warnings.some((warning) => warning.code === 'EXTRAPOLATION_AFTER'));
});

test('잘못된 베지어 제어점 합성 샘플은 대체 경고를 남긴다', () => {
  const result = evaluateCase(findCase('bezier-fallback-and-clamp'));
  const warning = result.warnings.find((item) => item.code === 'INVALID_BEZIER_CONTROL_POINT');
  assert.ok(warning);
  assert.equal(result.keys[0].easing.type, 'linear');
  assert.equal(result.keys[0].easing.fallback, true);
  assert.ok(Math.abs(result.samples[1].value - 0.5) < 1e-9);
});

test('베지어 오버슈트 합성 샘플은 클램프 경고를 남긴다', () => {
  const result = evaluateCase(findCase('bezier-overshoot-clamp'));
  assert.ok(result.samples.some((sample) => sample.clamped));
  assert.ok(result.warnings.some((warning) => warning.code === 'VALUE_CLAMPED'));
  assert.ok(result.samples.every((sample) => sample.value >= -50 && sample.value <= 50));
});
