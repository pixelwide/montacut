import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { evaluatePaste } from './checker.mjs';
import { verifyExpectation } from './expectations.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '.');
const samplesDir = path.join(root, 'samples');
const sampleFiles = fs
  .readdirSync(samplesDir)
  .filter((name) => name.endsWith('.json'))
  .sort();

test('샘플: 합성 샘플이 8건 이상 존재', () => {
  assert.ok(sampleFiles.length >= 8, `샘플 수 ${sampleFiles.length}`);
});

test('샘플: 모든 파일에 name/description/expected 메타 포함', () => {
  for (const file of sampleFiles) {
    const data = JSON.parse(fs.readFileSync(path.join(samplesDir, file), 'utf8'));
    assert.equal(typeof data.name, 'string', `${file} name`);
    assert.equal(typeof data.description, 'string', `${file} description`);
    assert.equal(typeof data.expected, 'object', `${file} expected`);
    assert.equal(typeof data.expected.status, 'string', `${file} expected.status`);
  }
});

for (const file of sampleFiles) {
  test(`샘플 판정 일치: ${file}`, () => {
    const data = JSON.parse(fs.readFileSync(path.join(samplesDir, file), 'utf8'));
    const result = evaluatePaste({
      timeline: data.timeline,
      clipboard: data.clipboard,
      request: data.request,
    });
    const mismatches = verifyExpectation(result, data.expected);
    assert.deepEqual(mismatches, []);
  });
}

test('샘플: 요구된 판정 범주를 모두 포함', () => {
  const reasonCodes = new Set();
  for (const file of sampleFiles) {
    const data = JSON.parse(fs.readFileSync(path.join(samplesDir, file), 'utf8'));
    const result = evaluatePaste({
      timeline: data.timeline,
      clipboard: data.clipboard,
      request: data.request,
    });
    reasonCodes.add(result.reasonCode);
  }
  for (const required of [
    'PASS',
    'CLIP_SPLIT',
    'OVERLAP_CONFLICT',
    'LOCKED_TRACK_INTRUSION',
    'GROUP_RELATION_BROKEN',
    'ID_COLLISION',
    'EMPTY_CLIPBOARD',
    'CLIPBOARD_EXPIRED',
    'NEGATIVE_FRAME',
    'SOURCE_RANGE_INVERTED',
  ]) {
    assert.ok(reasonCodes.has(required), `필수 판정 코드 누락: ${required}`);
  }
});

test('verifyExpectation: 불일치 항목을 보고', () => {
  const mismatches = verifyExpectation(
    {
      status: 'error',
      reasonCode: 'OVERLAP_CONFLICT',
      applied: false,
      summary: {
        pastedCount: 1,
        pastedAppliedCount: 0,
        splitCount: 0,
        trimmedCount: 0,
        removedCount: 0,
        shiftedCount: 0,
        clipCountAfter: 1,
      },
      errors: [{ code: 'OVERLAP_CONFLICT' }],
      warnings: [],
      after: { clips: [{ id: 'a1' }] },
    },
    {
      status: 'pass',
      reasonCode: 'PASS',
      applied: true,
      errorCodes: ['NEGATIVE_FRAME'],
      warningCodes: ['CLIP_SPLIT'],
      afterClipIds: ['a1', 'c1-p'],
    },
  );
  assert.ok(mismatches.length >= 6);
  assert.ok(mismatches.some((line) => line.startsWith('status:')));
  assert.ok(mismatches.some((line) => line.startsWith('errorCodes:')));
});

test('run-samples: 샘플 일괄 실행이 불일치 0건으로 종료', () => {
  const run = spawnSync(process.execPath, [path.join(root, 'run-samples.mjs')], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /샘플 12건, 불일치 0건/);
  const outFiles = fs.readdirSync(path.join(root, 'out'));
  assert.ok(outFiles.includes('01-overwrite-pass.json'));
  assert.ok(outFiles.includes('01-overwrite-pass.md'));
});
