import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeBusMatrix } from './analyzer.mjs';
import { SAMPLES, getSample } from './samples.mjs';

const EXPECTED_IDS = [
  'normal',
  'cycle',
  'master-unreachable',
  'channel-mismatch',
  'solo-priority',
  'mute-prefader',
  'clipping-risk',
  'empty-routing',
];

function findingsByCode(result) {
  return new Set(result.findings.map((finding) => finding.code));
}

test('합성 샘플은 최소 8건이고 ID가 중복되지 않는다', () => {
  assert.ok(SAMPLES.length >= 8);
  assert.equal(new Set(SAMPLES.map((sample) => sample.id)).size, SAMPLES.length);
});

test('필수 8개 시나리오 샘플이 모두 존재한다', () => {
  assert.deepEqual(SAMPLES.map((sample) => sample.id).sort(), [...EXPECTED_IDS].sort());
});

test('모든 샘플은 필수 배열과 설명을 가진다', () => {
  for (const sample of SAMPLES) {
    assert.equal(typeof sample.name, 'string');
    assert.ok(sample.description.length > 0);
    assert.ok(Array.isArray(sample.tracks));
    assert.ok(Array.isArray(sample.buses));
    assert.ok(Array.isArray(sample.routes));
    assert.deepEqual(JSON.parse(JSON.stringify(sample)), sample);
  }
});

test('샘플 판정 상태가 시나리오 기대와 일치한다', () => {
  const expected = {
    normal: 'pass',
    cycle: 'error',
    'master-unreachable': 'error',
    'channel-mismatch': 'error',
    'solo-priority': 'pass',
    'mute-prefader': 'pass',
    'clipping-risk': 'warning',
    'empty-routing': 'error',
  };
  for (const [id, status] of Object.entries(expected)) {
    const result = analyzeBusMatrix(getSample(id));
    assert.equal(result.status, status, `${id} 상태 불일치`);
  }
});

test('각 샘플의 핵심 사유 코드가 포함된다', () => {
  const expectations = {
    normal: ['NO_CYCLE', 'MASTER_REACHABLE', 'CHANNEL_MATCH', 'NO_CLIPPING'],
    cycle: ['CYCLE_ROUTING'],
    'master-unreachable': ['MASTER_UNREACHABLE', 'BUS_UNREACHABLE'],
    'channel-mismatch': ['CHANNEL_MISMATCH', 'CHANNEL_UP_MIX'],
    'solo-priority': ['SOLO_PRIORITY'],
    'mute-prefader': ['PRE_FADER_INDEPENDENT'],
    'clipping-risk': ['CLIPPING_RISK'],
    'empty-routing': ['EMPTY_ROUTING', 'MASTER_UNREACHABLE'],
  };
  for (const [id, requiredCodes] of Object.entries(expectations)) {
    const result = analyzeBusMatrix(getSample(id));
    const present = findingsByCode(result);
    for (const code of requiredCodes) {
      assert.ok(present.has(code), `${id}에 ${code} 없음`);
    }
  }
});

test('각 샘플 분석 결과는 결정적이다', () => {
  for (const sample of SAMPLES) {
    const first = analyzeBusMatrix(sample);
    const second = analyzeBusMatrix(sample);
    assert.deepEqual(first, second);
  }
});

test('getSample은 존재하지 않는 ID에 null을 반환한다', () => {
  assert.equal(getSample('normal').id, 'normal');
  assert.equal(getSample('no-such-sample'), null);
});
