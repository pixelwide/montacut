/**
 * 몬타컷 아카이브 매니페스트 무결성 검사 규칙.
 */

import { KINDS, validateInput } from './schema.mjs';

function emptyKindSummary() {
  const summary = {};
  for (const kind of KINDS) {
    summary[kind] = {
      manifestCount: 0,
      present: 0,
      missing: 0,
      missingAllowed: 0,
      corrupted: 0,
      bytesExpected: 0,
      bytesActual: 0,
    };
  }
  return summary;
}

function makeIssue(severity, code, path, message, extra = {}) {
  return { severity, code, path, message, ...extra };
}

/**
 * 아카이브 입력을 검사한다.
 * @param {{manifest: Array, snapshots: Array, config?: object}} input
 */
export function inspect(input) {
  const validation = validateInput(input);
  const { config } = validation;

  if (!validation.ok) {
    const issues = validation.errors.map((e) =>
      makeIssue('block', e.code, e.path ?? null, e.message),
    );
    return {
      ok: false,
      restorable: false,
      status: 'blocked',
      counts: { block: issues.length, warn: 0 },
      issues,
      missing: [],
      corrupted: [],
      orphans: [],
      ignoredOrphans: [],
      summaryByKind: emptyKindSummary(),
      schemaErrors: validation.errors,
      config,
    };
  }

  const { manifest, snapshots } = validation;
  const manifestMap = new Map(manifest.map((entry) => [entry.path, entry]));
  const snapshotMap = new Map(snapshots.map((snap) => [snap.path, snap]));

  const issues = [];
  const missing = [];
  const corruptedMap = new Map();
  const orphans = [];
  const ignoredOrphans = [];
  const summary = emptyKindSummary();

  function markCorrupted(entry, snap, reason) {
    let record = corruptedMap.get(entry.path);
    if (!record) {
      record = {
        path: entry.path,
        kind: entry.kind,
        reasons: [],
        expectedSize: entry.size,
        actualSize: snap.size,
        expectedSha256: entry.sha256.toLowerCase(),
        actualSha256: snap.sha256.toLowerCase(),
      };
      corruptedMap.set(entry.path, record);
    }
    if (!record.reasons.includes(reason)) record.reasons.push(reason);
  }

  for (const entry of manifest) {
    const kindSummary = summary[entry.kind];
    kindSummary.manifestCount += 1;
    kindSummary.bytesExpected += entry.size;

    const snap = snapshotMap.get(entry.path);

    if (!snap) {
      if (entry.required) {
        missing.push({ path: entry.path, kind: entry.kind, required: true, severity: 'block', allowed: false });
        kindSummary.missing += 1;
        issues.push(makeIssue(
          'block',
          'MISSING_REQUIRED',
          entry.path,
          `필수 파일 누락: ${entry.path} (${entry.kind})`,
          { kind: entry.kind },
        ));
      } else if (entry.kind === 'cache' && config.allowMissingCache) {
        missing.push({ path: entry.path, kind: entry.kind, required: false, severity: 'none', allowed: true });
        kindSummary.missingAllowed += 1;
      } else {
        missing.push({ path: entry.path, kind: entry.kind, required: false, severity: 'warn', allowed: false });
        kindSummary.missing += 1;
        issues.push(makeIssue(
          'warn',
          'MISSING_OPTIONAL',
          entry.path,
          `선택 파일 누락: ${entry.path} (${entry.kind})`,
          { kind: entry.kind },
        ));
      }
    } else {
      kindSummary.present += 1;
      kindSummary.bytesActual += snap.size;

      const expectedSha = entry.sha256.toLowerCase();
      const actualSha = snap.sha256.toLowerCase();
      if (expectedSha !== actualSha) {
        markCorrupted(entry, snap, 'checksum');
        issues.push(makeIssue(
          'block',
          'CHECKSUM_MISMATCH',
          entry.path,
          `체크섬 불일치: ${entry.path} (기대 ${expectedSha}, 실제 ${actualSha})`,
          { kind: entry.kind },
        ));
      }

      const diff = snap.size - entry.size;
      if (Math.abs(diff) > config.sizeTolerance) {
        const severity = config.strictSize ? 'block' : 'warn';
        markCorrupted(entry, snap, 'size');
        issues.push(makeIssue(
          severity,
          'SIZE_MISMATCH',
          entry.path,
          `크기 불일치: ${entry.path} (기대 ${entry.size}바이트, 실제 ${snap.size}바이트, 차이 ${diff}바이트, 허용 오차 ${config.sizeTolerance}바이트)`,
          { kind: entry.kind },
        ));
      }
    }

    for (const ref of entry.refs) {
      if (!manifestMap.has(ref)) {
        issues.push(makeIssue(
          'block',
          'BROKEN_REF',
          entry.path,
          `참조 대상이 매니페스트에 없습니다: ${entry.path} -> ${ref}`,
          { kind: entry.kind, relatedPath: ref },
        ));
      }
    }

    if (entry.kind === 'proxy') {
      const hasMediaRef = entry.refs.some((ref) => manifestMap.get(ref)?.kind === 'media');
      if (!hasMediaRef) {
        issues.push(makeIssue(
          'warn',
          'PROXY_NO_MEDIA_REF',
          entry.path,
          `프록시 항목에 원본 미디어 참조가 없습니다: ${entry.path}`,
          { kind: entry.kind },
        ));
      }
    }

    if (entry.kind === 'render') {
      const hasProjectRef = entry.refs.some((ref) => manifestMap.get(ref)?.kind === 'project');
      if (!hasProjectRef) {
        issues.push(makeIssue(
          'warn',
          'RENDER_NO_PROJECT_REF',
          entry.path,
          `렌더 산출물에 프로젝트 참조가 없습니다: ${entry.path}`,
          { kind: entry.kind },
        ));
      }
    }
  }

  for (const snap of snapshots) {
    if (manifestMap.has(snap.path)) continue;
    if (config.ignoreOrphanPrefixes.some((prefix) => snap.path.startsWith(prefix))) {
      ignoredOrphans.push(snap.path);
      continue;
    }
    orphans.push(snap.path);
    issues.push(makeIssue(
      'warn',
      'ORPHAN_FILE',
      snap.path,
      `매니페스트에 없는 고아 파일: ${snap.path}`,
    ));
  }

  const corrupted = [...corruptedMap.values()];
  for (const record of corrupted) {
    summary[record.kind].corrupted += 1;
  }

  const blockCount = issues.filter((i) => i.severity === 'block').length;
  const warnCount = issues.filter((i) => i.severity === 'warn').length;
  const restorable = blockCount === 0;
  const status = !restorable
    ? 'blocked'
    : warnCount > 0
      ? 'restorable_with_warnings'
      : 'restorable';

  return {
    ok: true,
    restorable,
    status,
    counts: { block: blockCount, warn: warnCount },
    issues,
    missing,
    corrupted,
    orphans,
    ignoredOrphans,
    summaryByKind: summary,
    schemaErrors: [],
    config,
  };
}
