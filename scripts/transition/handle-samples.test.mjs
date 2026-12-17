import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { planTransitions, ISSUE_CODES } from './handle-index.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const sampleDir = join(here, 'samples-handle');

function loadSample(name) {
  return JSON.parse(readFileSync(join(sampleDir, name), 'utf8'));
}

test('샘플 1: 정상 디졸브는 오류·경고 없이 통과', () => {
  const plan = planTransitions(loadSample('01-normal-dissolve.json'));
  assert.equal(plan.summary.ok, true);
  assert.equal(plan.summary.errorCount, 0);
  assert.equal(plan.summary.warningCount, 0);
  assert.equal(plan.transitions.length, 2);
  assert.ok(plan.transitions.every((t) => t.valid));
  assert.ok(plan.transitions.every((t) => t.frameAlignment.aligned));
  assert.equal(plan.clipUsage[1].headConsumed, 0.3);
  assert.equal(plan.clipUsage[1].tailConsumed, 0.3);
});

test('샘플 2: 핸들 부족 2건과 인접 겹침 1건을 검출', () => {
  const plan = planTransitions(loadSample('02-handle-shortage-overlap.json'));
  assert.equal(plan.summary.ok, false);
  assert.equal(plan.summary.errorsByCode.HANDLE_SHORTAGE, 2);
  assert.equal(plan.summary.errorsByCode.TRANSITION_OVERLAP, 1);
  const overlap = plan.issues.find((item) => item.code === ISSUE_CODES.TRANSITION_OVERLAP);
  assert.equal(overlap.overlapSeconds, 0.5);
  const shortages = plan.issues.filter((item) => item.code === ISSUE_CODES.HANDLE_SHORTAGE);
  assert.deepEqual(shortages.map((item) => item.clipIndex).sort(), [0, 2]);
  for (const item of shortages) {
    assert.ok(Math.abs(item.suggestedMaxDuration - 4 / 30) < 1e-9);
  }
  assert.ok(plan.transitions.every((t) => !t.valid));
});

test('샘플 3: 오디오/비디오 길이 불일치를 검출', () => {
  const plan = planTransitions(loadSample('03-audio-mismatch.json'));
  assert.equal(plan.summary.ok, false);
  assert.equal(plan.summary.errorCount, 1);
  assert.equal(plan.summary.warningCount, 0);
  assert.equal(plan.summary.errorsByCode.AUDIO_VIDEO_LENGTH_MISMATCH, 1);
  const issue = plan.issues[0];
  assert.equal(issue.duration, 0.4);
  assert.equal(issue.audioCrossfade, 0.2);
});
