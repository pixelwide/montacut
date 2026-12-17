/**
 * 중첩 시퀀스(컴파운드 클립) 구조 검사기 핵심 모듈.
 * 외부 의존성 없이 순수 함수로만 동작한다.
 */

export const DEFAULT_MAX_DEPTH = 3;

export const ISSUE_DEFS = Object.freeze({
  SELF_REFERENCE: { severity: 'error', label: '자기 참조(직접 순환)' },
  CYCLE_INDIRECT: { severity: 'error', label: '간접 순환 참조' },
  MISSING_SEQUENCE: { severity: 'error', label: '존재하지 않는 시퀀스 참조' },
  MISSING_ROOT: { severity: 'error', label: '존재하지 않는 루트 시퀀스' },
  DUPLICATE_SEQUENCE_ID: { severity: 'error', label: '중복 시퀀스 ID' },
  INVALID_SEQUENCE: { severity: 'error', label: '잘못된 시퀀스 정의' },
  INVALID_CLIP: { severity: 'error', label: '잘못된 클립 정의' },
  INVALID_SPEED: { severity: 'error', label: '잘못된 속도' },
  INVALID_DURATION: { severity: 'error', label: '잘못된 길이' },
  INVALID_START: { severity: 'error', label: '잘못된 시작 오프셋' },
  DEPTH_EXCEEDED: { severity: 'warning', label: '중첩 깊이 초과' },
  DUPLICATE_REFERENCE: { severity: 'warning', label: '중복 참조' },
  ORPHAN_SEQUENCE: { severity: 'warning', label: '고아 시퀀스' },
  EMPTY_SEQUENCE: { severity: 'warning', label: '빈 시퀀스' },
});

const SEVERITY_ORDER = { error: 0, warning: 1 };

function makeIssue(code, message, extra = {}) {
  const def = ISSUE_DEFS[code] ?? { severity: 'warning', label: code };
  return {
    severity: def.severity,
    code,
    label: def.label,
    message,
    ...extra,
  };
}

function isSequenceClip(rawClip) {
  if (!rawClip || typeof rawClip !== 'object') return false;
  if (rawClip.type === 'sequence') return true;
  if (rawClip.type === 'media') return false;
  return typeof rawClip.sequenceId === 'string';
}

function compareStrings(a, b) {
  const sa = a == null ? '' : String(a);
  const sb = b == null ? '' : String(b);
  if (sa < sb) return -1;
  if (sa > sb) return 1;
  return 0;
}

function sortIssues(issues) {
  return issues.sort((a, b) => {
    const sev = (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9);
    if (sev !== 0) return sev;
    const code = compareStrings(a.code, b.code);
    if (code !== 0) return code;
    const seq = compareStrings(a.sequenceId, b.sequenceId);
    if (seq !== 0) return seq;
    const clip = compareStrings(a.clipId, b.clipId);
    if (clip !== 0) return clip;
    return compareStrings(a.targetSequenceId, b.targetSequenceId);
  });
}

/**
 * 계획 객체를 검사해 구조화된 보고서를 반환한다.
 *
 * @param {object} plan - { name?, roots?, options?: { maxDepth? }, sequences: [...] }
 * @param {object} [options] - { maxDepth? }
 * @returns {object} 보고서 (JSON 직렬화 가능)
 */
export function inspectPlan(plan, options = {}) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) {
    throw new TypeError('plan은 객체여야 합니다.');
  }
  if (!Array.isArray(plan.sequences)) {
    throw new TypeError('plan.sequences는 배열이어야 합니다.');
  }

  const issues = [];
  const seqMap = new Map();

  // 1) 시퀀스/클립 정규화 + 클립 필드 검증
  for (let sequenceIndex = 0; sequenceIndex < plan.sequences.length; sequenceIndex += 1) {
    const rawSeq = plan.sequences[sequenceIndex];
    if (!rawSeq || typeof rawSeq !== 'object' || typeof rawSeq.id !== 'string' || rawSeq.id.length === 0) {
      issues.push(
        makeIssue('INVALID_SEQUENCE', `시퀀스 ${sequenceIndex + 1}번째 항목에 유효한 id가 없습니다.`, {
          sequenceIndex,
        }),
      );
      continue;
    }
    if (seqMap.has(rawSeq.id)) {
      issues.push(
        makeIssue('DUPLICATE_SEQUENCE_ID', `시퀀스 ID '${rawSeq.id}'가 중복 정의되었습니다. 첫 번째 정의만 사용합니다.`, {
          sequenceId: rawSeq.id,
        }),
      );
      continue;
    }

    const rawClips = Array.isArray(rawSeq.clips) ? rawSeq.clips : [];
    const clips = [];

    for (let clipIndex = 0; clipIndex < rawClips.length; clipIndex += 1) {
      const rawClip = rawClips[clipIndex];
      if (!rawClip || typeof rawClip !== 'object') {
        issues.push(
          makeIssue('INVALID_CLIP', `시퀀스 '${rawSeq.id}'의 ${clipIndex + 1}번째 클립이 객체가 아닙니다.`, {
            sequenceId: rawSeq.id,
            clipIndex,
          }),
        );
        continue;
      }

      const isSeq = isSequenceClip(rawClip);
      const clipId = typeof rawClip.id === 'string' ? rawClip.id : null;
      const clipLabel = clipId ?? `#${clipIndex + 1}`;

      let start = 0;
      if (rawClip.start !== undefined) {
        if (typeof rawClip.start === 'number' && Number.isFinite(rawClip.start)) {
          start = rawClip.start;
        } else {
          issues.push(
            makeIssue(
              'INVALID_START',
              `시퀀스 '${rawSeq.id}' 클립 '${clipLabel}'의 시작 오프셋이 유효하지 않습니다. 0으로 처리합니다.`,
              { sequenceId: rawSeq.id, clipId },
            ),
          );
        }
      }

      let speed = 1;
      if (rawClip.speed !== undefined) {
        if (typeof rawClip.speed === 'number' && Number.isFinite(rawClip.speed) && rawClip.speed > 0) {
          speed = rawClip.speed;
        } else {
          issues.push(
            makeIssue(
              'INVALID_SPEED',
              `시퀀스 '${rawSeq.id}' 클립 '${clipLabel}'의 속도가 유효하지 않습니다(0보다 큰 유한수 필요). 1로 처리합니다.`,
              { sequenceId: rawSeq.id, clipId },
            ),
          );
        }
      }

      let duration = 0;
      if (!isSeq && rawClip.duration !== undefined) {
        if (typeof rawClip.duration === 'number' && Number.isFinite(rawClip.duration) && rawClip.duration >= 0) {
          duration = rawClip.duration;
        } else {
          issues.push(
            makeIssue(
              'INVALID_DURATION',
              `시퀀스 '${rawSeq.id}' 클립 '${clipLabel}'의 길이가 유효하지 않습니다(0 이상의 유한수 필요). 0으로 처리합니다.`,
              { sequenceId: rawSeq.id, clipId },
            ),
          );
        }
      }

      clips.push({
        id: clipId,
        type: isSeq ? 'sequence' : 'media',
        sequenceId: isSeq ? rawClip.sequenceId : undefined,
        start,
        speed,
        duration,
      });
    }

    seqMap.set(rawSeq.id, {
      id: rawSeq.id,
      name: typeof rawSeq.name === 'string' && rawSeq.name.length > 0 ? rawSeq.name : rawSeq.id,
      clips,
    });
  }

  // 2) 참조 관계/누락/중복/자기 참조 분류
  const adjacency = new Map();
  const referencedBy = new Map();
  for (const id of seqMap.keys()) {
    adjacency.set(id, []);
    referencedBy.set(id, []);
  }

  const selfReferences = [];
  const missingReferences = [];
  const duplicateReferences = [];
  const duplicateGroups = new Map();

  for (const seq of seqMap.values()) {
    for (const clip of seq.clips) {
      if (clip.type !== 'sequence') continue;

      const target = clip.sequenceId;
      const targetKey = typeof target === 'string' ? target : String(target);
      adjacency.get(seq.id).push({ target: typeof target === 'string' ? target : null, clipId: clip.id });

      const groupKey = `${seq.id}\u0000${targetKey}`;
      let group = duplicateGroups.get(groupKey);
      if (!group) {
        group = {
          sequenceId: seq.id,
          targetSequenceId: typeof target === 'string' ? target : null,
          clipIds: [],
        };
        duplicateGroups.set(groupKey, group);
      }
      group.clipIds.push(clip.id);

      if (typeof target !== 'string' || !seqMap.has(target)) {
        const targetLabel = typeof target === 'string' ? target : String(target);
        const clipLabel = clip.id ?? '(id 없음)';
        missingReferences.push({
          sequenceId: seq.id,
          clipId: clip.id,
          targetSequenceId: typeof target === 'string' ? target : null,
        });
        issues.push(
          makeIssue(
            'MISSING_SEQUENCE',
            `시퀀스 '${seq.id}'의 클립 '${clipLabel}'이 존재하지 않는 시퀀스 '${targetLabel}'를 참조합니다.`,
            {
              sequenceId: seq.id,
              clipId: clip.id,
              targetSequenceId: typeof target === 'string' ? target : null,
            },
          ),
        );
      } else {
        referencedBy.get(target).push({ parentSequenceId: seq.id, clipId: clip.id });
        if (target === seq.id) {
          selfReferences.push({ sequenceId: seq.id, clipId: clip.id });
        }
      }
    }
  }

  for (const group of duplicateGroups.values()) {
    if (group.clipIds.length <= 1) continue;
    const clipList = group.clipIds.map((id) => id ?? '(id 없음)').join(', ');
    const targetLabel = group.targetSequenceId ?? '(없음)';
    duplicateReferences.push({
      sequenceId: group.sequenceId,
      targetSequenceId: group.targetSequenceId,
      clipIds: [...group.clipIds],
      count: group.clipIds.length,
    });
    issues.push(
      makeIssue(
        'DUPLICATE_REFERENCE',
        `시퀀스 '${group.sequenceId}'에서 시퀀스 '${targetLabel}'를 ${group.clipIds.length}번 참조합니다 (클립: ${clipList}).`,
        {
          sequenceId: group.sequenceId,
          targetSequenceId: group.targetSequenceId,
          clipIds: [...group.clipIds],
          count: group.clipIds.length,
        },
      ),
    );
  }

  // 3) 루트/고아/빈 시퀀스
  let roots;
  if (Array.isArray(plan.roots)) {
    roots = [];
    const seenRoots = new Set();
    for (const rawRoot of plan.roots) {
      if (typeof rawRoot !== 'string') continue;
      if (seenRoots.has(rawRoot)) continue;
      seenRoots.add(rawRoot);
      if (!seqMap.has(rawRoot)) {
        issues.push(
          makeIssue('MISSING_ROOT', `루트로 지정된 시퀀스 '${rawRoot}'가 존재하지 않습니다.`, {
            sequenceId: rawRoot,
          }),
        );
        continue;
      }
      roots.push(rawRoot);
    }
  } else {
    // roots 미지정 시: 다른 시퀀스에서 참조되지 않는 시퀀스를 암묵적 루트로 간주한다.
    roots = [...seqMap.keys()].filter((id) => referencedBy.get(id).length === 0);
  }
  const rootSet = new Set(roots);

  const orphans = [];
  for (const id of seqMap.keys()) {
    if (rootSet.has(id)) continue;
    if (referencedBy.get(id).length === 0) {
      orphans.push(id);
      issues.push(
        makeIssue(
          'ORPHAN_SEQUENCE',
          `시퀀스 '${id}'는 어떤 시퀀스에서도 참조되지 않고 루트로도 지정되지 않았습니다.`,
          { sequenceId: id },
        ),
      );
    }
  }

  const emptySequences = [];
  for (const seq of seqMap.values()) {
    if (seq.clips.length === 0) {
      emptySequences.push(seq.id);
      issues.push(makeIssue('EMPTY_SEQUENCE', `시퀀스 '${seq.id}'에 클립이 없습니다.`, { sequenceId: seq.id }));
    }
  }

  // 4) 순환 참조 검출 (직접=자기 참조, 간접=2개 이상 시퀀스 경유)
  const cycles = [];
  const cycleKeys = new Set();
  const state = new Map(); // 0/undefined=미방문, 1=방문중, 2=완료
  const stack = [];

  function canonicalCycle(nodes) {
    let best = 0;
    for (let i = 1; i < nodes.length; i += 1) {
      if (compareStrings(nodes[i], nodes[best]) < 0) best = i;
    }
    return [...nodes.slice(best), ...nodes.slice(0, best)];
  }

  function dfsCycles(u) {
    state.set(u, 1);
    stack.push(u);
    for (const edge of adjacency.get(u) ?? []) {
      const v = edge.target;
      if (typeof v !== 'string' || !seqMap.has(v)) continue;
      const st = state.get(v) ?? 0;
      if (st === 1) {
        const startIndex = stack.indexOf(v);
        const rawCycle = stack.slice(startIndex);
        const canonical = canonicalCycle(rawCycle);
        const key = JSON.stringify(canonical);
        if (!cycleKeys.has(key)) {
          cycleKeys.add(key);
          const isDirect = canonical.length === 1;
          cycles.push({
            type: isDirect ? 'direct' : 'indirect',
            sequenceIds: canonical,
            path: [...canonical, canonical[0]],
          });
        }
      } else if (st === 0) {
        dfsCycles(v);
      }
    }
    stack.pop();
    state.set(u, 2);
  }

  for (const id of seqMap.keys()) {
    if ((state.get(id) ?? 0) === 0) dfsCycles(id);
  }

  for (const cycle of cycles) {
    const pathText = cycle.path.join(' → ');
    if (cycle.type === 'direct') {
      const seqId = cycle.sequenceIds[0];
      const selfRef = selfReferences.find((ref) => ref.sequenceId === seqId);
      issues.push(
        makeIssue('SELF_REFERENCE', `시퀀스 '${seqId}'가 자기 자신을 참조합니다: ${pathText}`, {
          sequenceId: seqId,
          clipId: selfRef ? selfRef.clipId : null,
          cycleType: 'direct',
          cycle: [...cycle.path],
        }),
      );
    } else {
      issues.push(
        makeIssue('CYCLE_INDIRECT', `간접 순환 참조가 발견되었습니다: ${pathText}`, {
          cycleType: 'indirect',
          cycle: [...cycle.path],
          sequenceIds: [...cycle.sequenceIds],
        }),
      );
    }
  }

  // 5) 중첩 깊이 계산 (시퀀스 자체를 1단계로 센다)
  function computeDepth(id, visiting) {
    if (visiting.has(id)) return 0;
    visiting.add(id);
    let maxChildDepth = 0;
    const seenTargets = new Set();
    for (const edge of adjacency.get(id) ?? []) {
      const target = edge.target;
      if (typeof target !== 'string' || !seqMap.has(target)) continue;
      if (seenTargets.has(target)) continue;
      seenTargets.add(target);
      const childDepth = computeDepth(target, visiting);
      if (childDepth > maxChildDepth) maxChildDepth = childDepth;
    }
    visiting.delete(id);
    return 1 + maxChildDepth;
  }

  const depthBySequence = {};
  let maxDepth = 0;
  for (const id of seqMap.keys()) {
    const depth = computeDepth(id, new Set());
    depthBySequence[id] = depth;
    if (depth > maxDepth) maxDepth = depth;
  }

  const rawLimit = options.maxDepth ?? plan.options?.maxDepth ?? DEFAULT_MAX_DEPTH;
  const maxDepthLimit =
    typeof rawLimit === 'number' && Number.isFinite(rawLimit) && rawLimit >= 0
      ? Math.floor(rawLimit)
      : DEFAULT_MAX_DEPTH;

  for (const [id, depth] of Object.entries(depthBySequence)) {
    if (depth > maxDepthLimit) {
      issues.push(
        makeIssue(
          'DEPTH_EXCEEDED',
          `시퀀스 '${id}'의 중첩 깊이 ${depth}이(가) 상한 ${maxDepthLimit}을(를) 초과했습니다.`,
          { sequenceId: id, depth, maxDepth: maxDepthLimit },
        ),
      );
    }
  }

  // 6) 펼친 타임라인 계산 (속도 누적 곱, 시작 오프셋 누적, 순환/누락 안전 처리)
  function flattenSequence(rootId) {
    const leaves = [];

    function walk(seqId, baseStart, speedProduct, pathSet, ancestorPath) {
      const seq = seqMap.get(seqId);
      if (!seq) return;
      for (const clip of seq.clips) {
        const absStart = baseStart + clip.start / speedProduct;
        if (clip.type === 'sequence') {
          const target = clip.sequenceId;
          if (typeof target !== 'string' || !seqMap.has(target)) continue;
          if (pathSet.has(target)) continue; // 순환은 한 바퀴에서 멈춘다
          const nextSpeed = speedProduct * clip.speed;
          const nextSet = new Set(pathSet);
          nextSet.add(target);
          walk(target, absStart, nextSpeed, nextSet, [
            ...ancestorPath,
            {
              sequenceId: seqId,
              clipId: clip.id,
              start: clip.start,
              speed: clip.speed,
            },
          ]);
        } else {
          const effectiveSpeed = speedProduct * clip.speed;
          const effectiveDuration = clip.duration / effectiveSpeed;
          leaves.push({
            clipId: clip.id,
            sourceSequenceId: seqId,
            ancestorPath,
            start: absStart,
            duration: effectiveDuration,
            end: absStart + effectiveDuration,
            speed: effectiveSpeed,
          });
        }
      }
    }

    walk(rootId, 0, 1, new Set([rootId]), []);
    const duration = leaves.reduce((max, leaf) => Math.max(max, leaf.end), 0);
    return {
      sequenceId: rootId,
      clipCount: leaves.length,
      duration,
      clips: leaves,
    };
  }

  const flattened = {};
  for (const id of seqMap.keys()) {
    flattened[id] = flattenSequence(id);
  }

  // 7) 요약/상태
  sortIssues(issues);
  const errorCount = issues.filter((issue) => issue.severity === 'error').length;
  const warningCount = issues.filter((issue) => issue.severity === 'warning').length;
  const status = errorCount > 0 ? 'error' : warningCount > 0 ? 'warning' : 'pass';

  const rootFlattened = roots.map((id) => flattened[id]).filter(Boolean);
  const rootFlattenedClipCount = rootFlattened.reduce((sum, item) => sum + item.clipCount, 0);
  const rootTimelineDuration = rootFlattened.reduce((sum, item) => sum + item.duration, 0);

  let rawClipCount = 0;
  let sequenceClipCount = 0;
  let mediaClipCount = 0;
  for (const seq of seqMap.values()) {
    rawClipCount += seq.clips.length;
    for (const clip of seq.clips) {
      if (clip.type === 'sequence') sequenceClipCount += 1;
      else mediaClipCount += 1;
    }
  }

  const referencedByReport = {};
  for (const [id, refs] of referencedBy.entries()) {
    referencedByReport[id] = refs.map((ref) => ref.parentSequenceId);
  }

  return {
    schemaVersion: 1,
    name: typeof plan.name === 'string' ? plan.name : null,
    status,
    summary: {
      sequenceCount: seqMap.size,
      rawClipCount,
      sequenceClipCount,
      mediaClipCount,
      flattenedClipCount: rootFlattenedClipCount,
      totalDuration: rootTimelineDuration,
      maxDepth,
      maxDepthLimit,
      errorCount,
      warningCount,
      issueCount: issues.length,
      rootSequenceIds: [...roots],
    },
    roots: [...roots],
    issues,
    cycles,
    selfReferences,
    missingReferences,
    duplicateReferences,
    orphans,
    emptySequences,
    depthBySequence,
    referencedBy: referencedByReport,
    sequences: [...seqMap.values()].map((seq) => ({
      id: seq.id,
      name: seq.name,
      clipCount: seq.clips.length,
      depth: depthBySequence[seq.id],
      flattenedClipCount: flattened[seq.id].clipCount,
      flattenedDuration: flattened[seq.id].duration,
      referencedBy: referencedByReport[seq.id],
      orphan: orphans.includes(seq.id),
      empty: seq.clips.length === 0,
    })),
    flattened,
  };
}
