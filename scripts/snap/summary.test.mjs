import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSummary, evaluateSample, renderMarkdown } from './index.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = here;

function loadSamples() {
  const dir = join(root, 'samples');
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => JSON.parse(readFileSync(join(dir, name), 'utf8')));
}

test('합성 샘플은 3건이며 snap-success, push-chain, locked-reject를 포함한다', () => {
  const samples = loadSamples();
  assert.equal(samples.length, 3);
  assert.deepEqual(
    samples.map((s) => s.id),
    ['locked-reject', 'push-chain', 'snap-success'],
  );
});

test('buildSummary는 샘플마다 3개 정책 비교 결과를 만든다', () => {
  const summary = buildSummary(loadSamples());
  assert.equal(summary.dataKind, 'synthetic');
  assert.equal(summary.policies.length, 3);
  assert.deepEqual(
    summary.policies.map((p) => p.policy),
    ['reject', 'push', 'trim-neighbor'],
  );
  for (const sample of summary.samples) {
    assert.equal(sample.comparison.length, 3);
    assert.deepEqual(
      sample.comparison.map((c) => c.policy),
      ['reject', 'push', 'trim-neighbor'],
    );
  }
});

test('snap-success 샘플은 모든 정책에서 마커 1985ms로 스냅 성공한다', () => {
  const samples = loadSamples();
  const sample = samples.find((s) => s.id === 'snap-success');
  const evaluated = evaluateSample(sample);
  for (const row of evaluated.comparison) {
    assert.equal(row.ok, true);
    assert.equal(row.snap.snapped, true);
    assert.equal(row.snap.reason, 'marker');
    assert.equal(row.snap.distanceMs, 35);
    assert.equal(row.targetStartMs, 1985);
    assert.equal(row.finalStartMs, 1985);
  }
});

test('push-chain 샘플은 reject 거부, push 연쇄 성공, trim-neighbor 성공으로 갈린다', () => {
  const samples = loadSamples();
  const sample = samples.find((s) => s.id === 'push-chain');
  const evaluated = evaluateSample(sample);
  const byPolicy = Object.fromEntries(evaluated.comparison.map((row) => [row.policy, row]));

  assert.equal(byPolicy.reject.ok, false);
  assert.equal(byPolicy.reject.reason, 'overlap');
  assert.deepEqual(byPolicy.reject.overlappingClipIds, ['clip-b']);

  assert.equal(byPolicy.push.ok, true);
  assert.deepEqual(
    byPolicy.push.changes.map((c) => [c.clipId, c.toStartMs]),
    [
      ['clip-a', 500],
      ['clip-b', 1500],
      ['clip-c', 2500],
      ['clip-d', 3500],
    ],
  );

  assert.equal(byPolicy['trim-neighbor'].ok, true);
  assert.deepEqual(
    byPolicy['trim-neighbor'].changes.map((c) => [c.clipId, c.type, c.toStartMs, c.toDurationMs]),
    [
      ['clip-a', 'move', 500, 1000],
      ['clip-b', 'trim-start', 1500, 500],
    ],
  );
});

test('locked-reject 샘플은 모든 정책에서 거부된다', () => {
  const samples = loadSamples();
  const sample = samples.find((s) => s.id === 'locked-reject');
  const evaluated = evaluateSample(sample);
  const byPolicy = Object.fromEntries(evaluated.comparison.map((row) => [row.policy, row]));

  assert.equal(byPolicy.reject.ok, false);
  assert.equal(byPolicy.reject.reason, 'overlap');
  assert.deepEqual(byPolicy.reject.overlappingClipIds, ['clip-locked']);

  assert.equal(byPolicy.push.ok, false);
  assert.equal(byPolicy.push.reason, 'locked-obstacle');
  assert.equal(byPolicy.push.lockedClipId, 'clip-locked');

  assert.equal(byPolicy['trim-neighbor'].ok, false);
  assert.equal(byPolicy['trim-neighbor'].reason, 'locked-obstacle');
  assert.equal(byPolicy['trim-neighbor'].lockedClipId, 'clip-locked');
});

test('renderMarkdown은 정책 정의와 샘플별 비교표를 포함한다', () => {
  const summary = buildSummary(loadSamples());
  const markdown = renderMarkdown(summary);
  assert.match(markdown, /^# 몬타컷 타임라인 스냅·겹침 해결 정책 비교 요약/);
  assert.match(markdown, /\| 정책 \| 동작 \| 거부 조건 \|/);
  assert.match(markdown, /## 샘플 1: locked 거부 \(locked-reject\)/);
  assert.match(markdown, /## 샘플 2: push 연쇄 \(push-chain\)/);
  assert.match(markdown, /## 샘플 3: 스냅 성공 \(snap-success\)/);
  assert.match(markdown, /\| reject \|/);
  assert.match(markdown, /\| push \|/);
  assert.match(markdown, /\| trim-neighbor \|/);
  assert.match(markdown, /locked-obstacle/);
});

test('buildSummary 결과는 JSON 직렬화 가능하고 결정적이다', () => {
  const samples = loadSamples();
  const first = JSON.stringify(buildSummary(samples));
  const second = JSON.stringify(buildSummary(loadSamples()));
  assert.equal(first, second);
  const parsed = JSON.parse(first);
  assert.equal(parsed.samples.length, 3);
});

test('생성된 summary.json과 SUMMARY.md가 저장소에 존재하고 요약과 일치한다', () => {
  const summaryPath = join(root, 'summary.json');
  const markdownPath = join(root, 'SUMMARY.md');
  assert.equal(existsSync(summaryPath), true);
  assert.equal(existsSync(markdownPath), true);
  const expected = buildSummary(loadSamples());
  const onDisk = JSON.parse(readFileSync(summaryPath, 'utf8'));
  assert.deepEqual(onDisk, expected);
  assert.equal(readFileSync(markdownPath, 'utf8'), renderMarkdown(expected));
});
