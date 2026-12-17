import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = dirname(fileURLToPath(import.meta.url));
import { analyze } from './index.mjs';
import { loadSample } from './helpers.mjs';

const EXPECTED = {
  'normal.json': { status: 'pass', mode: 'auto', codes: [] },
  'shortage.json': { status: 'error', mode: 'auto', codes: ['LENGTH_SHORTAGE'] },
  'excess.json': { status: 'error', mode: 'plan', codes: ['LENGTH_EXCESS'] },
  'uncovered.json': { status: 'error', mode: 'plan', codes: ['UNCOVERED_SENTENCE'] },
  'duplicate-assignment.json': {
    status: 'error',
    mode: 'plan',
    codes: ['DUPLICATE_CLIP_ASSIGNMENT'],
  },
  'locked-preservation.json': { status: 'pass', mode: 'auto', codes: [] },
  'tag-mismatch.json': { status: 'error', mode: 'auto', codes: ['TAG_MISMATCH'] },
  'tie-determinism.json': { status: 'pass', mode: 'auto', codes: [] },
  'warning-boundary.json': {
    status: 'warning',
    mode: 'auto',
    codes: ['TOLERANCE_BOUNDARY'],
  },
  'input-errors.json': {
    status: 'error',
    mode: 'plan',
    codes: ['INPUT_ZERO_LENGTH', 'INPUT_DUPLICATE_ID', 'INPUT_UNKNOWN_ID'],
  },
};

const SAMPLE_NAMES = Object.keys(EXPECTED);

test('samples: 합성 샘플이 최소 8건 존재한다', () => {
  const files = readdirSync(join(HERE, 'samples')).filter((f) =>
    f.endsWith('.json'),
  );
  assert.ok(files.length >= 8);
  for (const name of SAMPLE_NAMES) {
    assert.ok(files.includes(name), `샘플 누락: ${name}`);
  }
});

for (const name of SAMPLE_NAMES) {
  test(`samples: ${name} 판정 상태와 사유 코드가 기대와 일치한다`, () => {
    const expected = EXPECTED[name];
    const report = analyze(loadSample(name));
    assert.equal(report.status, expected.status);
    assert.equal(report.meta.assignmentMode, expected.mode);
    const codes = new Set(report.issues.map((i) => i.code));
    for (const code of expected.codes) {
      assert.ok(codes.has(code), `${name}에 ${code} 사유가 없습니다`);
    }
  });
}

test('samples: locked-preservation 은 잠금 클립을 보존한다', () => {
  const report = analyze(loadSample('locked-preservation.json'));
  const s1 = report.sentences[0];
  assert.deepEqual(s1.clipIds, ['c-locked']);
  assert.ok(report.unassignedClipIds.includes('c-best'));
  assert.equal(report.status, 'pass');
});

test('samples: tie-determinism 은 동점에서 id 오름차순으로 고른다', () => {
  const input = loadSample('tie-determinism.json');
  const report = analyze(input);
  assert.deepEqual(report.sentences[0].clipIds, ['c-a']);
  assert.deepEqual(report.unassignedClipIds, ['c-b']);
  const reversed = analyze({ ...input, clips: [...input.clips].reverse() });
  assert.deepEqual(reversed.sentences[0].clipIds, ['c-a']);
});

test('samples: 모든 샘플은 반복 실행 시 동일한 보고서를 낸다', () => {
  for (const name of SAMPLE_NAMES) {
    const input = loadSample(name);
    assert.deepEqual(analyze(input), analyze(input));
  }
});

test('samples: 모든 샘플 보고서가 필수 구조를 갖춘다', () => {
  for (const name of SAMPLE_NAMES) {
    const report = analyze(loadSample(name));
    assert.equal(typeof report.schemaVersion, 'number');
    assert.ok(report.meta && typeof report.meta.inputId === 'string');
    assert.ok(['pass', 'warning', 'error'].includes(report.status));
    assert.ok(Array.isArray(report.sentences));
    assert.ok(Array.isArray(report.issues));
    assert.ok(Array.isArray(report.reasonSummary));
    assert.ok(report.summary && typeof report.summary.coverageRatio === 'number');
  }
});

test('samples: input-errors 는 길이 0·중복 id·없는 id 오류를 모두 포함한다', () => {
  const report = analyze(loadSample('input-errors.json'));
  const byCode = new Map();
  for (const issue of report.issues) {
    byCode.set(issue.code, (byCode.get(issue.code) ?? 0) + 1);
  }
  assert.equal(byCode.get('INPUT_ZERO_LENGTH'), 2);
  assert.equal(byCode.get('INPUT_DUPLICATE_ID'), 2);
  assert.equal(byCode.get('INPUT_UNKNOWN_ID'), 1);
});
