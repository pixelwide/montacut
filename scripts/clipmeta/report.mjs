// 시나리오 실행 및 JSON/마크다운 리포트 생성

import { buildIndex, computeVerdict } from './validate.mjs';
import {
  removeClipFromIndex,
  renameClipInIndex,
  checkIndexFreshness,
} from './index-ops.mjs';
import { searchClips } from './query.mjs';

export function applyOpsToIndex(index, ops) {
  let current = index;
  const issues = [];
  if (!Array.isArray(ops)) return { index: current, issues };
  for (const op of ops) {
    if (!op || typeof op !== 'object') continue;
    if (op.op === 'remove') {
      const result = removeClipFromIndex(current, op.id);
      current = result.index;
      issues.push(...result.issues);
    } else if (op.op === 'rename') {
      const result = renameClipInIndex(current, op.id, op.name);
      current = result.index;
      issues.push(...result.issues);
    }
  }
  return { index: current, issues };
}

export function applyOpsToClips(clips, ops) {
  let current = Array.isArray(clips)
    ? clips.map((c) => ({ ...c, tags: Array.isArray(c?.tags) ? [...c.tags] : c?.tags }))
    : [];
  if (!Array.isArray(ops)) return current;
  for (const op of ops) {
    if (!op || typeof op !== 'object') continue;
    if (op.op === 'remove') {
      current = current.filter((c) => c?.id !== op.id);
    } else if (op.op === 'rename') {
      current = current.map((c) => (c?.id === op.id ? { ...c, name: op.name } : c));
    }
  }
  return current;
}

export function toPublicEntry(entry) {
  return {
    id: entry.id,
    name: entry.name,
    tags: [...(entry.tags ?? [])],
    rating: entry.rating,
    colorLabel: entry.colorLabel,
    shotDate: entry.shotDate,
    durationSec: entry.durationSec,
    used: entry.used,
  };
}

export function runScenario(sample) {
  const clips = sample?.clips === undefined ? [] : sample.clips;
  const built = buildIndex(clips);
  const { index: updatedIndex, issues: indexOpsIssues } = applyOpsToIndex(built, sample?.indexOps);
  const sourceClips = applyOpsToClips(clips, sample?.sourceOps);
  const freshness = checkIndexFreshness(updatedIndex, sourceClips);
  const search = searchClips(updatedIndex, sample?.query ?? {});

  const allIssues = [
    ...built.issues,
    ...indexOpsIssues,
    ...freshness.issues,
    ...search.issues,
  ];
  const passCount =
    built.verdict.counts.pass + freshness.verdict.counts.pass + search.results.length;
  const overallVerdict = computeVerdict(allIssues, passCount);

  return {
    scenarioId: sample?.id ?? 'unnamed',
    title: sample?.title ?? '',
    description: sample?.description ?? '',
    index: {
      entryCount: updatedIndex.entries.length,
      entries: updatedIndex.entries.map(toPublicEntry),
      issues: built.issues,
      clipResults: built.clipResults,
      verdict: built.verdict,
    },
    indexOpsIssues,
    freshness: {
      issues: freshness.issues,
      verdict: freshness.verdict,
      checkedClips: freshness.checkedClips,
      checkedEntries: freshness.checkedEntries,
    },
    query: {
      normalized: search.query,
      issues: search.issues,
      verdict: search.verdict,
      totalIndexed: search.totalIndexed,
    },
    results: search.results.map(toPublicEntry),
    resultIds: search.results.map((e) => e.id),
    overallVerdict,
  };
}

export function buildReport(samples) {
  const list = Array.isArray(samples) ? samples : [];
  const scenarios = list.map(runScenario);
  const summary = {
    scenarioCount: scenarios.length,
    pass: scenarios.filter((s) => s.overallVerdict.status === 'pass').length,
    warning: scenarios.filter((s) => s.overallVerdict.status === 'warning').length,
    error: scenarios.filter((s) => s.overallVerdict.status === 'error').length,
  };
  return { summary, scenarios };
}

const STATUS_LABEL = {
  pass: '통과',
  warning: '경고',
  error: '오류',
};

export function formatMarkdown(report) {
  const lines = [];
  lines.push('# 몬타컷 클립 메타데이터·태그 검색 인덱스 검사 요약');
  lines.push('');
  const s = report?.summary ?? { scenarioCount: 0, pass: 0, warning: 0, error: 0 };
  lines.push(`- 시나리오: ${s.scenarioCount}건 (통과 ${s.pass} / 경고 ${s.warning} / 오류 ${s.error})`);
  lines.push('');

  lines.push('| 시나리오 | 제목 | 종합 판정 | 인덱스 항목 | 검색 결과 | 결과 id |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  for (const sc of report?.scenarios ?? []) {
    lines.push(
      `| ${sc.scenarioId} | ${sc.title} | ${STATUS_LABEL[sc.overallVerdict.status] ?? sc.overallVerdict.status} | ${sc.index.entryCount} | ${sc.results.length} | ${sc.resultIds.join(', ') || '-'} |`,
    );
  }
  lines.push('');

  for (const sc of report?.scenarios ?? []) {
    lines.push(`## ${sc.scenarioId} — ${sc.title}`);
    if (sc.description) lines.push('', sc.description);
    lines.push('');
    lines.push(`- 종합 판정: **${STATUS_LABEL[sc.overallVerdict.status] ?? sc.overallVerdict.status}** (오류 ${sc.overallVerdict.counts.error}, 경고 ${sc.overallVerdict.counts.warning}, 통과 항목 ${sc.overallVerdict.counts.pass})`);
    lines.push(`- 검색 결과(${sc.results.length}건): ${sc.resultIds.join(', ') || '없음'}`);

    const issueGroups = [
      ['인덱스 구축', sc.index.issues],
      ['인덱스 갱신', sc.indexOpsIssues],
      ['정합성 검사', sc.freshness.issues],
      ['질의', sc.query.issues],
    ];
    const anyIssues = issueGroups.some(([, issues]) => issues.length > 0);
    if (!anyIssues) {
      lines.push('- 이슈 없음');
    } else {
      for (const [label, issues] of issueGroups) {
        for (const issue of issues) {
          lines.push(`- [${label}] (${STATUS_LABEL[issue.severity] ?? issue.severity}) ${issue.code}: ${issue.message}`);
        }
      }
    }
    lines.push('');
  }

  return lines.join('\n').trimEnd() + '\n';
}

export function formatJson(report) {
  return JSON.stringify(report, null, 2) + '\n';
}
