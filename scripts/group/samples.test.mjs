import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateOperation } from './checker.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '.');
const samplesDir = path.join(root, 'samples');
const files = fs
  .readdirSync(samplesDir)
  .filter((name) => name.endsWith('.json'))
  .sort();

test('샘플은 최소 8건 이상 존재한다', () => {
  assert.ok(files.length >= 8, `샘플 수: ${files.length}`);
});

test('모든 샘플은 name, timeline, operation, expected 를 가진다', () => {
  for (const file of files) {
    const sample = JSON.parse(fs.readFileSync(path.join(samplesDir, file), 'utf8'));
    assert.ok(typeof sample.name === 'string' && sample.name.length > 0, file);
    assert.ok(sample.timeline && typeof sample.timeline === 'object', file);
    assert.ok(sample.operation && typeof sample.operation === 'object', file);
    assert.ok(sample.expected && typeof sample.expected === 'object', file);
  }
});

for (const file of files) {
  test(`샘플 판정: ${file}`, () => {
    const sample = JSON.parse(fs.readFileSync(path.join(samplesDir, file), 'utf8'));
    const result = evaluateOperation(sample.timeline, sample.operation);
    assert.equal(result.status, sample.expected.status, `${file} status`);
    assert.equal(result.reasonCode, sample.expected.reasonCode, `${file} reasonCode`);
    if (sample.expected.status === 'error') {
      assert.equal(result.applied, false, `${file} applied`);
      assert.deepEqual(result.after, result.before, `${file} rollback`);
    } else {
      assert.equal(result.applied, true, `${file} applied`);
    }
  });
}

test('요구된 8개 시나리오 유형이 샘플에 모두 포함된다', () => {
  const names = files.map((file) => {
    const sample = JSON.parse(fs.readFileSync(path.join(samplesDir, file), 'utf8'));
    return sample.name;
  });
  const joined = names.join(' | ');
  for (const keyword of [
    '정상 그룹 이동',
    '잠금 차단',
    '링크 오디오',
    '겹침 충돌',
    '그룹 해제',
    '빈 그룹',
    '중복 소속',
    '경계 초과',
  ]) {
    assert.ok(joined.includes(keyword), `누락된 시나리오: ${keyword}`);
  }
});
