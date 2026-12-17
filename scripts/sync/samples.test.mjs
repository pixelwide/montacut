import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { analyzeSyncPlan, validateInput } from './index.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const samplesDir = resolve(here, './samples');

function loadSample(name) {
  return JSON.parse(readFileSync(join(samplesDir, name), 'utf8'));
}

const sampleFiles = readdirSync(samplesDir).filter((name) => name.endsWith('.json')).sort();

test('samples: 합성 샘플 JSON이 3건 이상 존재하고 모두 유효하다', () => {
  assert.ok(sampleFiles.length >= 3);
  for (const file of sampleFiles) {
    const sample = loadSample(file);
    const validation = validateInput(sample);
    assert.deepEqual(validation.errors, [], `${file} 검증 실패`);
  }
});

test('samples: 모든 샘플이 직렬화 가능한 계획과 마크다운 표를 만든다', () => {
  for (const file of sampleFiles) {
    const result = analyzeSyncPlan(loadSample(file));
    assert.equal(typeof result.markdown, 'string');
    assert.match(result.markdown, /## 구간 비교표/);
    assert.match(result.markdown, /## 포인트별 잔차/);
    const serialized = JSON.parse(JSON.stringify(result.plan));
    assert.deepEqual(serialized, result.plan);
  }
});

test('samples: 01 정상 오프셋만 샘플은 offset-only 통과', () => {
  const result = analyzeSyncPlan(loadSample('01-offset-only.json'));
  assert.equal(result.status, 'pass');
  assert.equal(result.mode, 'offset-only');
  assert.equal(result.analysis.outlierCount, 0);
  assert.deepEqual(result.issues, []);
  assert.equal(result.segments.length, 1);
  assert.ok(result.segments[0].expectedResidualOffsetMs <= 40);
});

test('samples: 02 일정 드리프트 샘플은 단일 스트레치로 통과', () => {
  const input = loadSample('02-steady-drift.json');
  const result = analyzeSyncPlan(input);
  assert.equal(result.status, 'pass');
  assert.equal(result.mode, 'stretch');
  assert.equal(result.analysis.outlierCount, 0);
  assert.ok(Math.abs(result.analysis.driftPpm - 200) < 5);
  assert.ok(Math.abs(result.segments[0].stretchPercent) <= input.policy.maxStretchPercent);
  assert.ok(result.segments[0].expectedResidualOffsetMs <= input.policy.allowedOffsetMs);
  assert.match(result.plan.method, /pitch-preserving/);
});

test('samples: 03 아웃라이어·구간 분할 샘플은 경고와 다중 구간을 낸다', () => {
  const input = loadSample('03-outliers-segmented.json');
  const result = analyzeSyncPlan(input);
  assert.equal(result.status, 'warning');
  assert.equal(result.mode, 'segmented');
  assert.equal(result.analysis.outlierCount, 1);
  assert.deepEqual(result.outliers.map((outlier) => outlier.index), [7]);
  assert.ok(result.segments.length >= 2);
  for (const segment of result.segments) {
    assert.ok(segment.lengthSec >= input.policy.minSegmentLengthSec - 1e-9);
    assert.ok(Math.abs(segment.stretchPercent) <= input.policy.maxStretchPercent + 1e-9);
    assert.ok(segment.expectedResidualOffsetMs <= input.policy.allowedOffsetMs + 1e-9);
  }
  const codes = result.issues.map((issue) => issue.code);
  assert.ok(codes.includes('OUTLIERS_DETECTED'));
  assert.ok(codes.includes('SEGMENTATION_REQUIRED'));
});

test('samples: 04 분할 불가 샘플은 오류 상태와 오류 이슈를 낸다', () => {
  const result = analyzeSyncPlan(loadSample('04-infeasible-error.json'));
  assert.equal(result.status, 'error');
  assert.equal(result.mode, 'segmented');
  assert.ok(result.issues.some((issue) => issue.code === 'SEGMENTATION_INFEASIBLE'));
  assert.equal(result.plan.status, 'error');
  assert.match(result.markdown, /SEGMENTATION_INFEASIBLE/);
});
