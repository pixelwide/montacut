import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createMapper,
  editedToSource,
  planCut,
  renderMarkdown,
  sourceToEdited,
} from './index.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)));

function loadSample(name) {
  return JSON.parse(readFileSync(resolve(root, 'samples', name), 'utf8'));
}

function approx(actual, expected, epsilon = 1e-9) {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `expected ${actual} to be within ${epsilon} of ${expected}`,
  );
}

test('정상 샘플: 모든 무음이 컷으로 수락된다', () => {
  const plan = planCut(loadSample('normal.json'));
  assert.equal(plan.validation.errors.length, 0);
  assert.equal(plan.validation.warnings.length, 0);
  assert.equal(plan.skipped.length, 0);
  assert.equal(plan.cuts.length, 6);
  assert.equal(plan.keepSegments.length, 7);
  approx(plan.totals.removedDuration, 6);
  approx(plan.totals.savedRatio, 0.2);
  approx(plan.totals.keptDuration, 24);
});

test('겹침+짧은 무음 샘플: 병합·제외·소멸 사유가 기록된다', () => {
  const plan = planCut(loadSample('overlap-short.json'));
  assert.equal(plan.validation.errors.length, 0);
  assert.equal(plan.cuts.length, 2);
  approx(plan.cuts[0].silenceStart, 2);
  approx(plan.cuts[0].silenceEnd, 5);
  assert.deepEqual(plan.cuts[0].sourceIndices, [0, 1]);
  assert.equal(plan.validation.warnings.filter((w) => w.code === 'overlap').length, 1);
  assert.equal(plan.validation.warnings.filter((w) => w.code === 'zero_length').length, 1);
  const reasons = plan.skipped.map((item) => item.reason).sort();
  assert.deepEqual(reasons, [
    'too_short',
    'too_short',
    'vanished_after_padding',
  ]);
  approx(plan.totals.removedDuration, 3);
  approx(plan.totals.savedRatio, 0.15);
});

test('과도한 컷 비율 샘플: 비율 예산 안에서만 컷을 수락한다', () => {
  const plan = planCut(loadSample('excessive-cut.json'));
  assert.equal(plan.validation.errors.length, 0);
  assert.equal(plan.cuts.length, 2);
  assert.equal(plan.skipped.length, 4);
  assert.ok(plan.skipped.every((item) => item.reason === 'max_cut_ratio_exceeded'));
  approx(plan.totals.removedDuration, 3.2);
  approx(plan.totals.savedRatio, 0.16);
  assert.ok(plan.totals.savedRatio <= plan.policy.maxCutRatio + 1e-9);
});

test('세 샘플 모두 경계 매핑이 일관된다', () => {
  for (const file of ['normal.json', 'overlap-short.json', 'excessive-cut.json']) {
    const plan = planCut(loadSample(file));
    approx(sourceToEdited(plan, 0), 0);
    approx(sourceToEdited(plan, plan.duration), plan.totals.keptDuration);
    approx(editedToSource(plan, 0), 0);
    approx(editedToSource(plan, plan.totals.keptDuration), plan.duration);
    const mapper = createMapper(plan);
    approx(mapper.sourceToEdited(plan.duration), plan.totals.keptDuration);
  }
});

test('세 샘플 모두 마크다운 요약을 생성한다', () => {
  for (const file of ['normal.json', 'overlap-short.json', 'excessive-cut.json']) {
    const plan = planCut(loadSample(file));
    const markdown = renderMarkdown(plan);
    assert.ok(markdown.includes('# 컷 계획 검사 요약'));
    assert.ok(markdown.includes('## 요약'));
    assert.ok(markdown.includes('## 컷 목록'));
  }
});

test('세 샘플의 계획은 JSON 직렬화 가능하고 모든 숫자가 유한하다', () => {
  const check = (value, path) => {
    if (typeof value === 'number') {
      assert.ok(Number.isFinite(value), `${path} is not finite: ${value}`);
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => check(item, `${path}[${index}]`));
    } else if (value && typeof value === 'object') {
      for (const [key, item] of Object.entries(value)) check(item, `${path}.${key}`);
    }
  };
  for (const file of ['normal.json', 'overlap-short.json', 'excessive-cut.json']) {
    const plan = planCut(loadSample(file));
    check(plan, file);
    const roundTrip = JSON.parse(JSON.stringify(plan));
    assert.deepEqual(roundTrip, plan);
  }
});

test('CLI가 샘플을 JSON과 마크다운으로 출력한다', () => {
  const script = resolve(root, 'inspect.mjs');
  const sample = resolve(root, 'samples', 'normal.json');
  const jsonOut = execFileSync(process.execPath, [script, sample, '--format', 'json'], {
    encoding: 'utf8',
  });
  const parsed = JSON.parse(jsonOut);
  assert.equal(parsed.cuts.length, 6);
  const markdownOut = execFileSync(process.execPath, [script, sample], {
    encoding: 'utf8',
  });
  assert.ok(markdownOut.includes('# 컷 계획 검사 요약'));
  assert.ok(markdownOut.includes('cut-6'));
});
