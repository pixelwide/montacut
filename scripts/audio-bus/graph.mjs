// 방향 그래프 유틸리티: 순환 탐지, 도달 가능성.

function canonicalCycleKey(cycle) {
  // cycle은 [a, b, ..., a] 형태. 마지막 반복 노드를 제거하고 회전 정규화.
  const nodes = cycle.slice(0, -1);
  if (nodes.length === 0) return '';
  let best = null;
  for (let i = 0; i < nodes.length; i += 1) {
    const rotated = [...nodes.slice(i), ...nodes.slice(0, i)].join('\u0000');
    if (best === null || rotated < best) best = rotated;
  }
  return best;
}

/**
 * edges: [{from, to}] (중복 허용)
 * 반환: 순환 경로 배열의 배열. 각 경로는 시작=끝 형태.
 */
export function detectCycles(nodeIds, edges) {
  const adjacency = new Map();
  for (const id of nodeIds) adjacency.set(id, []);
  for (const edge of edges) {
    if (!adjacency.has(edge.from) || !adjacency.has(edge.to)) continue;
    adjacency.get(edge.from).push(edge.to);
  }

  const color = new Map();
  const stack = [];
  const cycles = [];
  const seenKeys = new Set();

  const visit = (node) => {
    color.set(node, 1);
    stack.push(node);
    for (const next of adjacency.get(node) || []) {
      const state = color.get(next) || 0;
      if (state === 0) {
        visit(next);
      } else if (state === 1) {
        const startIndex = stack.lastIndexOf(next);
        if (startIndex >= 0) {
          const cycle = [...stack.slice(startIndex), next];
          const key = canonicalCycleKey(cycle);
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            cycles.push(cycle);
          }
        }
      }
    }
    stack.pop();
    color.set(node, 2);
  };

  for (const id of nodeIds) {
    if ((color.get(id) || 0) === 0) visit(id);
  }

  cycles.sort((a, b) => {
    const ka = canonicalCycleKey(a);
    const kb = canonicalCycleKey(b);
    if (ka < kb) return -1;
    if (ka > kb) return 1;
    return 0;
  });

  return cycles;
}

/**
 * start에서 targets 중 하나로 가는 경로를 BFS로 찾는다.
 * 반환: { reachable: boolean, path: string[] }
 */
export function findReachableTargets(start, edges, targets) {
  const targetSet = new Set(targets);
  if (targetSet.has(start)) return { reachable: true, path: [start] };

  const adjacency = new Map();
  for (const edge of edges) {
    if (!adjacency.has(edge.from)) adjacency.set(edge.from, []);
    adjacency.get(edge.from).push(edge.to);
  }

  const visited = new Set([start]);
  const queue = [[start, [start]]];
  let head = 0;
  while (head < queue.length) {
    const [node, path] = queue[head];
    head += 1;
    for (const next of adjacency.get(node) || []) {
      if (visited.has(next)) continue;
      const nextPath = [...path, next];
      if (targetSet.has(next)) return { reachable: true, path: nextPath };
      visited.add(next);
      queue.push([next, nextPath]);
    }
  }
  return { reachable: false, path: [] };
}

export function canReachAny(start, edges, targets) {
  return findReachableTargets(start, edges, targets).reachable;
}
