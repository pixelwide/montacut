import { EPSILON } from './constants.mjs';
import { trimNumber } from './format.mjs';

function combineDb(entries) {
  let weighted = 0;
  let total = 0;
  for (const entry of entries) {
    if (Number.isFinite(entry.db)) {
      const length = entry.end - entry.start;
      weighted += entry.db * length;
      total += length;
    }
  }
  return total > EPSILON ? weighted / total : null;
}

/**
 * 유효한 무음 구간을 시작 시각 기준으로 정렬하고,
 * 겹치거나 맞닿은 구간을 하나로 병합한다.
 */
export function mergeIntervals(intervals) {
  const sorted = intervals
    .map((interval) => ({ ...interval }))
    .sort((a, b) => a.start - b.start || a.end - b.end || a.index - b.index);

  const merged = [];
  const warnings = [];
  let group = null;

  const flush = () => {
    if (!group) return;
    merged.push({
      start: group.start,
      end: group.end,
      db: combineDb(group.members),
      sourceIndices: group.members.map((member) => member.index).sort((a, b) => a - b),
    });
    group = null;
  };

  for (const item of sorted) {
    if (!group) {
      group = { start: item.start, end: item.end, members: [item] };
      continue;
    }
    if (item.start < group.end - EPSILON) {
      const sourceIndices = group.members
        .map((member) => member.index)
        .concat(item.index)
        .sort((a, b) => a - b);
      warnings.push({
        code: 'overlap',
        severity: 'warning',
        message: `무음 구간 #${item.index}(${trimNumber(item.start)}~${trimNumber(item.end)}초)가 앞 구간과 겹칩니다. 합쳐서 처리합니다.`,
        index: item.index,
        sourceIndices,
        start: item.start,
        end: item.end,
      });
      group.end = Math.max(group.end, item.end);
      group.members.push(item);
    } else if (item.start <= group.end + EPSILON) {
      group.end = Math.max(group.end, item.end);
      group.members.push(item);
    } else {
      flush();
      group = { start: item.start, end: item.end, members: [item] };
    }
  }
  flush();

  return { merged, warnings };
}
