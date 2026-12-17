import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectPlan, renderMarkdown } from './index.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const samplesDir = path.join(here, 'samples');

function loadSample(name) {
  const file = path.join(samplesDir, name);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function inspectSample(name, options) {
  return inspectPlan(loadSample(name), options);
}

const SAMPLE_EXPECTATIONS = [
  {
    file: 'normal-nesting.json',
    status: 'pass',
    codes: [],
    check(report) {
      assert.equal(report.summary.maxDepth, 2);
      assert.equal(report.flattened.main.clipCount, 4);
      assert.equal(report.flattened.main.duration, 15);
    },
  },
  {
    file: 'direct-cycle.json',
    status: 'error',
    codes: ['SELF_REFERENCE'],
    check(report) {
      assert.equal(report.cycles[0].type, 'direct');
      assert.deepEqual(report.cycles[0].path, ['loop', 'loop']);
    },
  },
  {
    file: 'indirect-cycle.json',
    status: 'error',
    codes: ['CYCLE_INDIRECT'],
    check(report) {
      assert.equal(report.cycles[0].type, 'indirect');
      assert.deepEqual(report.cycles[0].path, ['a', 'b', 'c', 'a']);
    },
  },
  {
    file: 'depth-exceeded.json',
    status: 'warning',
    codes: ['DEPTH_EXCEEDED'],
    check(report) {
      assert.equal(report.summary.maxDepth, 4);
      assert.equal(report.summary.maxDepthLimit, 3);
    },
  },
  {
    file: 'missing-reference.json',
    status: 'error',
    codes: ['MISSING_SEQUENCE'],
    check(report) {
      assert.equal(report.missingReferences[0].targetSequenceId, 'ghost');
      assert.equal(report.flattened.main.clipCount, 1);
    },
  },
  {
    file: 'orphan.json',
    status: 'warning',
    codes: ['ORPHAN_SEQUENCE'],
    check(report) {
      assert.deepEqual(report.orphans, ['unused']);
    },
  },
  {
    file: 'speed-overlap.json',
    status: 'pass',
    codes: [],
    check(report) {
      const leaf = report.flattened.main.clips[0];
      assert.equal(leaf.start, 4);
      assert.equal(leaf.duration, 8);
      assert.equal(leaf.end, 12);
      assert.equal(leaf.speed, 1.5);
    },
  },
  {
    file: 'empty-sequence.json',
    status: 'warning',
    codes: ['EMPTY_SEQUENCE'],
    check(report) {
      assert.deepEqual(report.emptySequences, ['empty']);
      assert.equal(report.flattened.main.duration, 3);
    },
  },
  {
    file: 'duplicate-reference.json',
    status: 'warning',
    codes: ['DUPLICATE_REFERENCE'],
    check(report) {
      assert.equal(report.duplicateReferences[0].count, 2);
      assert.equal(report.flattened.main.clipCount, 2);
    },
  },
  {
    file: 'overlapping-clips.json',
    status: 'pass',
    codes: [],
    check(report) {
      assert.equal(report.flattened.main.duration, 10);
      assert.equal(report.flattened.main.clipCount, 2);
    },
  },
];

test('합성 샘플이 최소 8건 존재한다', () => {
  const files = fs.readdirSync(samplesDir).filter((name) => name.endsWith('.json'));
  assert.ok(files.length >= 8, `샘플 수가 부족합니다: ${files.length}`);
});

for (const expectation of SAMPLE_EXPECTATIONS) {
  test(`샘플 ${expectation.file}: 상태 ${expectation.status}, 코드 ${expectation.codes.join(',') || '없음'}`, () => {
    const report = inspectSample(expectation.file);
    assert.equal(report.status, expectation.status);
    assert.deepEqual(
      report.issues.map((issue) => issue.code).sort(),
      [...expectation.codes].sort(),
    );
    expectation.check(report);
    assert.doesNotThrow(() => renderMarkdown(report));
  });
}
