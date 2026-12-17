import test from 'node:test';
import assert from 'node:assert/strict';
import { canReachAny, detectCycles, findReachableTargets } from './graph.mjs';

test('detectCycles: 순환이 없으면 빈 배열', () => {
  const nodes = ['a', 'b', 'master'];
  const edges = [
    { from: 'a', to: 'b' },
    { from: 'b', to: 'master' },
  ];
  assert.deepEqual(detectCycles(nodes, edges), []);
});

test('detectCycles: 단순 순환 경로를 찾는다', () => {
  const nodes = ['a', 'b', 'master'];
  const edges = [
    { from: 'a', to: 'b' },
    { from: 'b', to: 'a' },
    { from: 'a', to: 'master' },
  ];
  const cycles = detectCycles(nodes, edges);
  assert.equal(cycles.length, 1);
  assert.deepEqual(cycles[0], ['a', 'b', 'a']);
});

test('detectCycles: 자기 순환도 탐지한다', () => {
  const cycles = detectCycles(['a'], [{ from: 'a', to: 'a' }]);
  assert.equal(cycles.length, 1);
  assert.deepEqual(cycles[0], ['a', 'a']);
});

test('detectCycles: 같은 순환의 회전 중복을 제거한다', () => {
  const nodes = ['a', 'b', 'c'];
  const edges = [
    { from: 'a', to: 'b' },
    { from: 'b', to: 'c' },
    { from: 'c', to: 'a' },
  ];
  const cycles = detectCycles(nodes, edges);
  assert.equal(cycles.length, 1);
  assert.equal(cycles[0].length, 4);
  assert.equal(cycles[0][0], cycles[0][cycles[0].length - 1]);
});

test('detectCycles: 알 수 없는 노드 엣지는 무시한다', () => {
  const cycles = detectCycles(['a'], [{ from: 'x', to: 'a' }, { from: 'a', to: 'y' }]);
  assert.deepEqual(cycles, []);
});

test('findReachableTargets: 직접 경로와 경로 배열', () => {
  const edges = [
    { from: 't1', to: 'sub' },
    { from: 'sub', to: 'master' },
  ];
  const result = findReachableTargets('t1', edges, ['master']);
  assert.equal(result.reachable, true);
  assert.deepEqual(result.path, ['t1', 'sub', 'master']);
});

test('findReachableTargets: 도달 불가능하면 false와 빈 경로', () => {
  const result = findReachableTargets('t1', [{ from: 't1', to: 'island' }], ['master']);
  assert.deepEqual(result, { reachable: false, path: [] });
});

test('findReachableTargets: 시작 노드가 대상이면 즉시 도달', () => {
  const result = findReachableTargets('master', [], ['master']);
  assert.deepEqual(result, { reachable: true, path: ['master'] });
});

test('findReachableTargets: 여러 대상 중 하나에 도달', () => {
  const edges = [
    { from: 't1', to: 'a' },
    { from: 'a', to: 'm2' },
  ];
  assert.equal(canReachAny('t1', edges, ['m1', 'm2']), true);
  assert.equal(canReachAny('t1', edges, ['m1', 'm3']), false);
});

test('findReachableTargets: 순환 그래프에서도 종료한다', () => {
  const edges = [
    { from: 'a', to: 'b' },
    { from: 'b', to: 'a' },
    { from: 'b', to: 'master' },
  ];
  const result = findReachableTargets('a', edges, ['master']);
  assert.equal(result.reachable, true);
  assert.deepEqual(result.path, ['a', 'b', 'master']);
});
