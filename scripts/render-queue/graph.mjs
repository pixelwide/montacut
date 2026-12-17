import { REASON_CODES as C, makeIssue } from "./constants.mjs";
import { compareJobs } from "./deadline.mjs";

function findCycleGroups(jobs) {
  const byId = new Map(jobs.map((j) => [j.id, j]));
  const index = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  const groups = [];
  let counter = 0;

  function strongConnect(id) {
    index.set(id, counter);
    low.set(id, counter);
    counter += 1;
    stack.push(id);
    onStack.add(id);

    const job = byId.get(id);
    for (const dep of job.dependencies) {
      if (!byId.has(dep)) continue;
      if (!index.has(dep)) {
        strongConnect(dep);
        low.set(id, Math.min(low.get(id), low.get(dep)));
      } else if (onStack.has(dep)) {
        low.set(id, Math.min(low.get(id), index.get(dep)));
      }
    }

    if (low.get(id) === index.get(id)) {
      const component = [];
      while (true) {
        const member = stack.pop();
        onStack.delete(member);
        component.push(member);
        if (member === id) break;
      }
      const jobObj = byId.get(id);
      const selfLoop = component.length === 1 && jobObj.dependencies.includes(id);
      if (component.length > 1 || selfLoop) {
        component.sort();
        groups.push(component);
      }
    }
  }

  for (const job of jobs) {
    if (!index.has(job.id)) strongConnect(job.id);
  }

  groups.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return groups;
}

/**
 * 의존성 그래프를 분석한다: 누락 의존, 순환 그룹, 위상 정렬 순서.
 */
export function analyzeGraph(jobs, nowMs, options = {}) {
  const issues = [];
  const byId = new Map(jobs.map((j) => [j.id, j]));
  const dependents = new Map(jobs.map((j) => [j.id, []]));
  const missing = [];
  const missingJobIds = new Set();

  for (const job of jobs) {
    for (const dep of job.dependencies) {
      if (!byId.has(dep)) {
        missing.push({ jobId: job.id, dependencyId: dep });
        missingJobIds.add(job.id);
        issues.push(
          makeIssue(
            "error",
            C.MISSING_DEPENDENCY,
            `작업 "${job.id}"이(가) 존재하지 않는 작업 "${dep}"에 의존합니다.`,
            [job.id],
            { missingDependencyId: dep },
          ),
        );
      } else {
        dependents.get(dep).push(job.id);
      }
    }
  }

  const cycleGroups = findCycleGroups(jobs);
  const cycleNodes = new Set();
  for (const group of cycleGroups) {
    for (const id of group) cycleNodes.add(id);
    issues.push(
      makeIssue(
        "error",
        C.CYCLE_DETECTED,
        `순환 의존이 감지되었습니다: ${group.join(" → ")} → ${group[0]}`,
        group,
        { cycle: [...group, group[0]] },
      ),
    );
  }

  // Kahn 위상 정렬: 준비된 노드 중 우선순위(마감 승격 반영) 순으로 선택.
  const indegree = new Map();
  for (const job of jobs) {
    let count = 0;
    for (const dep of job.dependencies) {
      if (byId.has(dep)) count += 1;
    }
    indegree.set(job.id, count);
  }

  let ready = jobs.filter(
    (j) =>
      indegree.get(j.id) === 0 &&
      !cycleNodes.has(j.id) &&
      !missingJobIds.has(j.id),
  );
  const ordered = [];
  while (ready.length > 0) {
    ready.sort((a, b) => compareJobs(a, b, nowMs, options));
    const current = ready.shift();
    ordered.push(current.id);
    for (const dependentId of dependents.get(current.id)) {
      if (cycleNodes.has(dependentId) || missingJobIds.has(dependentId)) continue;
      const next = indegree.get(dependentId) - 1;
      indegree.set(dependentId, next);
      if (next === 0) {
        ready.push(byId.get(dependentId));
      }
    }
  }

  return {
    byId,
    dependents,
    missing,
    missingJobIds,
    cycleGroups,
    cycleNodes,
    topologicalOrder: ordered,
    issues,
  };
}
