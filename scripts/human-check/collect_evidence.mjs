#!/usr/bin/env node
/**
 * Montacut human-check evidence collector (23 items, H-01..L2-04).
 *
 * Usage:
 *   node scripts/human-check/collect_evidence.mjs [results.json] [options]
 *
 * Input (optional):
 *   A JSON file describing human check results. If omitted, an empty template
 *   is generated (all 23 items remain PENDING).
 *
 * Accepted input shapes:
 *   - [{ id, status|verdict|result, memo|note|notes, timestamp|checked_at }]
 *   - { items: [...] } (also checks / human_checks / results / entries)
 *   - { "H-01": { status, memo, timestamp }, ... } keyed by item id
 *   - { "H-01": "PASS", ... }
 *   - A single item object with an id.
 *
 * Status normalization:
 *   PASS | PASSED | 합격 | OK            -> PASS
 *   FAIL | FAILED | 불합격 | NG          -> FAIL
 *   PENDING | PENDING_HUMAN_CHECK | 미검증... -> PENDING
 *
 * Missing items are NEVER auto-passed: they stay PENDING.
 *
 * Options:
 *   --out-dir <dir>   Write human-check-evidence.json and .txt into <dir>
 *   --format <mode>   stdout format: both (default) | text | json
 *   --json            Alias for --format json
 *   --text            Alias for --format text
 *   --help, -h        Show help
 *
 * Exit code: 0 when final sign-off is possible (all 23 PASS with memo and
 * timestamp, valid IDs, no validation errors), otherwise 1.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCHEMA = 'montacut.human-check-evidence.v1';

export const GROUPS = [
  { key: 'H', label: 'U07 표면·입력·재생' },
  { key: 'M', label: 'U08 HTP 30초 후렴' },
  { key: 'C', label: 'U09/U10 후보 검토' },
  { key: 'R', label: 'U10 검토/복귀' },
  { key: 'S', label: 'U11b 낙원 쇼츠' },
  { key: 'L2', label: 'U12 Level 2' },
];

export const CANONICAL_ITEMS = [
  { id: 'H-01', group: 'H', title: '한글 IME 실입력 (조합·확정·취소·삭제·명령 누수)' },
  { id: 'H-02', group: 'H', title: '물리 모니터 드래그·배율·Safe Area (5K 2x ↔ QHD 1x)' },
  { id: 'H-03', group: 'H', title: '60초 실제 재생·A/V 동기·스크럽/트림 손맛' },
  { id: 'H-04', group: 'H', title: 'ADR-05 최종 잠금 서명' },

  { id: 'M-01', group: 'M', title: '30초 후렴 비트 마커 청취·수동 정정 (B01~B12)' },
  { id: 'M-02', group: 'M', title: '가창 입모양 앵커 확인 (A01~A10, ±2f)' },
  { id: 'M-03', group: 'M', title: 'Montacut 실창만으로 2회 수정·저장·재열기·Undo/Redo·로컬 출력 수동 완주' },
  { id: 'M-04', group: 'M', title: '최종 출력 30.00초 전편 시청·청취' },
  { id: 'M-05', group: 'M', title: 'Level 1 알파 서명' },

  { id: 'C-01', group: 'C', title: '후보 A/B 비교 효용' },
  { id: 'C-02', group: 'C', title: '원안 대비 개선 체감 / 불능·0-해·단일해 안내 활용성' },

  { id: 'R-01', group: 'R', title: '동일 헤드 원안/A/B 즉각 전환 체감 / 부분 채택 직관성' },
  { id: 'R-02', group: 'R', title: '차이·종속·플래시·자동잠금 표시 및 충돌 모달 후 즉시 복귀 조작감' },
  { id: 'R-03', group: 'R', title: '실제 HTP 후렴 2차 수정 결과물 전편 시청·청취 (비파괴 확인)' },

  { id: 'S-01', group: 'S', title: '화자 구간·대사 끝 자연스러움 (실제 시청)' },
  { id: 'S-02', group: 'S', title: '웃음/침묵 정지(pause) 타이밍 체감' },
  { id: 'S-03', group: 'S', title: '반전 첫 프레임 임팩트·9:16 구도 안정성' },
  { id: 'S-04', group: 'S', title: '한글 자막 줄바꿈·안전영역·가독성 (모바일 비율)' },
  { id: 'S-05', group: 'S', title: '대사·SFX·BGM 밸런스 및 페이드 자연스러움' },

  { id: 'L2-01', group: 'L2', title: '전곡 MV·실제 쇼츠 최종 출력물 전편 시청·청취' },
  { id: 'L2-02', group: 'L2', title: '400~500컷 장시간 편집·스크롤·줌·재생 체감' },
  { id: 'L2-03', group: 'L2', title: '저장·강제종료·별도 재열기·Undo/Redo·충돌 복귀 신뢰감' },
  { id: 'L2-04', group: 'L2', title: '타 곡/타 에피소드 규칙 이식 시 NEEDS_HUMAN_PICK·오프라인 재출력 실무 활용성' },
];

export const CANONICAL_IDS = CANONICAL_ITEMS.map((item) => item.id);
const ITEM_BY_ID = new Map(CANONICAL_ITEMS.map((item) => [item.id, item]));

const STATUS_FIELDS = ['status', 'verdict', 'result', 'judgment', 'state', '판정'];
const MEMO_FIELDS = ['memo', 'note', 'notes', 'observation', 'observations', 'comment', 'evidence', '메모', '관찰', '비고'];
const TIMESTAMP_FIELDS = ['timestamp', 'checked_at', 'checkedAt', 'checked_at_iso', 'checkedAtIso', 'date', 'time', 'at', '일시'];
const COLLECTION_FIELDS = ['items', 'checks', 'human_checks', 'humanChecks', 'results', 'entries'];

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function toText(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    return value.map(toText).filter(Boolean).join('; ');
  }
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value).trim();
}

function firstField(record, fields) {
  if (!isPlainObject(record)) return '';
  for (const field of fields) {
    if (Object.prototype.hasOwnProperty.call(record, field)) {
      const value = toText(record[field]);
      if (value) return value;
    }
  }
  return '';
}

export function normalizeId(value) {
  return toText(value).toUpperCase().replace(/\s+/g, '');
}

export function normalizeStatus(value) {
  const raw = toText(value);
  if (!raw) return { status: 'PENDING', recognized: true, raw };
  const upper = raw.toUpperCase().replace(/\s+/g, '_');
  if (['PASS', 'PASSED', '합격', 'OK'].includes(upper)) {
    return { status: 'PASS', recognized: true, raw };
  }
  if (['FAIL', 'FAILED', '불합격', 'NG'].includes(upper)) {
    return { status: 'FAIL', recognized: true, raw };
  }
  if (
    ['PENDING', 'PENDING_HUMAN_CHECK', 'UNVERIFIED', 'BLOCKED', 'TODO', '미검증', '미확인'].includes(upper) ||
    upper.startsWith('PENDING') ||
    raw.startsWith('미검증')
  ) {
    return { status: 'PENDING', recognized: true, raw };
  }
  return { status: 'PENDING', recognized: false, raw };
}

function extractEntries(document) {
  if (Array.isArray(document)) {
    return { entries: document, error: null };
  }
  if (!isPlainObject(document)) {
    return {
      entries: [],
      error: { code: 'unsupported-input-shape', message: 'Input JSON must be an array, an object with an items array, or an id-keyed object.' },
    };
  }
  for (const field of COLLECTION_FIELDS) {
    if (Array.isArray(document[field])) {
      return { entries: document[field], error: null };
    }
  }
  if (typeof document.id === 'string' && document.id.trim()) {
    return { entries: [document], error: null };
  }
  for (const field of COLLECTION_FIELDS) {
    if (isPlainObject(document[field])) {
      const entries = Object.entries(document[field]).map(([key, value]) =>
        isPlainObject(value) ? { ...value, id: value.id ?? key } : { id: key, status: value },
      );
      return { entries, error: null };
    }
  }
  const keyedEntries = Object.entries(document).filter(([key]) => /^(?:H|M|C|R|S|L2)-\d+$/i.test(key.trim()));
  if (keyedEntries.length > 0) {
    const entries = keyedEntries.map(([key, value]) =>
      isPlainObject(value) ? { ...value, id: value.id ?? key } : { id: key, status: value },
    );
    return { entries, error: null };
  }
  return {
    entries: [],
    error: {
      code: 'unsupported-input-shape',
      message: 'Input JSON has no recognizable item list or id-keyed entries.',
    },
  };
}

function percent(part, total) {
  if (!total) return 0;
  return Math.round((part / total) * 1000) / 10;
}

/**
 * Evaluate an input document (parsed JSON) against the 23 canonical checks.
 * A missing document (undefined/null) produces the empty template report.
 */
export function evaluateEvidence(document, options = {}) {
  const generatedAt = options.now ?? new Date().toISOString();
  const sourceFile = options.sourceFile ? path.basename(options.sourceFile) : null;
  const isTemplate = document === undefined || document === null;

  const errors = [];
  const warnings = [];
  const providedById = new Map();
  const unknownIds = [];
  const duplicateIds = [];

  if (!isTemplate) {
    const { entries, error } = extractEntries(document);
    if (error) errors.push(error);
    entries.forEach((entry, index) => {
      if (!isPlainObject(entry)) {
        errors.push({ code: 'invalid-item', message: `Entry #${index + 1} is not an object.` });
        return;
      }
      const id = normalizeId(entry.id ?? entry.check_id ?? entry.checkId);
      if (!id) {
        errors.push({ code: 'missing-id', message: `Entry #${index + 1} has no id.` });
        return;
      }
      if (!ITEM_BY_ID.has(id)) {
        unknownIds.push(id);
        errors.push({ code: 'unknown-id', id, message: `Unknown human-check id: ${id}` });
        return;
      }
      if (providedById.has(id)) {
        duplicateIds.push(id);
        errors.push({ code: 'duplicate-id', id, message: `Duplicate human-check id: ${id}` });
        return;
      }
      providedById.set(id, entry);
    });
  }

  const items = CANONICAL_ITEMS.map((canonical) => {
    const provided = providedById.has(canonical.id);
    const entry = provided ? providedById.get(canonical.id) : null;
    const rawStatus = entry ? firstField(entry, STATUS_FIELDS) : '';
    const statusInfo = normalizeStatus(rawStatus);
    const memo = entry ? firstField(entry, MEMO_FIELDS) : '';
    const timestamp = entry ? firstField(entry, TIMESTAMP_FIELDS) : '';
    const issues = [];

    if (entry && !statusInfo.recognized) {
      errors.push({
        code: 'invalid-status',
        id: canonical.id,
        message: `Unrecognized status "${statusInfo.raw}" for ${canonical.id}; treated as PENDING.`,
      });
    }

    const confirmed = statusInfo.status === 'PASS' || statusInfo.status === 'FAIL';
    if (confirmed) {
      if (!memo) {
        issues.push({ code: 'missing-memo', message: `${canonical.id} is ${statusInfo.status} but has no memo/evidence.` });
      }
      if (!timestamp) {
        issues.push({ code: 'missing-timestamp', message: `${canonical.id} is ${statusInfo.status} but has no timestamp.` });
      }
    }

    return {
      id: canonical.id,
      group: canonical.group,
      title: canonical.title,
      status: statusInfo.status,
      provided,
      memo,
      timestamp,
      evidence_complete: confirmed && issues.length === 0,
      issues,
    };
  });

  const missingIds = items.filter((item) => !item.provided).map((item) => item.id);
  const pendingIds = items.filter((item) => item.status === 'PENDING').map((item) => item.id);
  const passedIds = items.filter((item) => item.status === 'PASS').map((item) => item.id);
  const failedIds = items.filter((item) => item.status === 'FAIL').map((item) => item.id);
  const incompleteEvidenceIds = items
    .filter((item) => (item.status === 'PASS' || item.status === 'FAIL') && !item.evidence_complete)
    .map((item) => item.id);
  const unconfirmedIds = items
    .filter((item) => item.status === 'PENDING' || !item.evidence_complete)
    .map((item) => item.id);

  const counts = {
    total: items.length,
    pass: passedIds.length,
    fail: failedIds.length,
    pending: pendingIds.length,
    confirmed: passedIds.length + failedIds.length,
    evidence_complete: items.filter((item) => item.evidence_complete).length,
    missing: missingIds.length,
    incomplete_evidence: incompleteEvidenceIds.length,
    unconfirmed: unconfirmedIds.length,
  };

  const groups = GROUPS.map((group) => {
    const groupItems = items.filter((item) => item.group === group.key);
    const pass = groupItems.filter((item) => item.status === 'PASS').length;
    const fail = groupItems.filter((item) => item.status === 'FAIL').length;
    const pending = groupItems.filter((item) => item.status === 'PENDING').length;
    const confirmed = pass + fail;
    const evidenceComplete = groupItems.filter((item) => item.evidence_complete).length;
    const missing = groupItems.filter((item) => !item.provided).length;
    return {
      key: group.key,
      label: group.label,
      total: groupItems.length,
      pass,
      fail,
      pending,
      confirmed,
      evidence_complete: evidenceComplete,
      missing,
      progress_percent: percent(confirmed, groupItems.length),
      pass_percent: percent(pass, groupItems.length),
    };
  });

  const validation = { valid: errors.length === 0, errors, warnings };

  const signableReasons = [];
  if (!validation.valid) {
    signableReasons.push({
      code: 'validation-errors',
      message: `${errors.length} validation error(s) in input.`,
      ids: [...new Set(errors.map((error) => error.id).filter(Boolean))],
    });
  }
  if (missingIds.length > 0) {
    signableReasons.push({
      code: 'missing-input-items',
      message: `${missingIds.length} item(s) absent from input (kept PENDING).`,
      ids: missingIds,
    });
  }
  if (pendingIds.length > 0) {
    signableReasons.push({
      code: 'pending-items',
      message: `${pendingIds.length} item(s) are PENDING.`,
      ids: pendingIds,
    });
  }
  if (failedIds.length > 0) {
    signableReasons.push({
      code: 'failed-items',
      message: `${failedIds.length} item(s) are FAIL.`,
      ids: failedIds,
    });
  }
  if (incompleteEvidenceIds.length > 0) {
    signableReasons.push({
      code: 'incomplete-evidence',
      message: `${incompleteEvidenceIds.length} confirmed item(s) lack memo or timestamp.`,
      ids: incompleteEvidenceIds,
    });
  }
  if (counts.pass !== counts.total && pendingIds.length === 0 && failedIds.length === 0) {
    signableReasons.push({
      code: 'not-all-pass',
      message: `${counts.pass}/${counts.total} items are PASS.`,
      ids: [],
    });
  }

  const signable = signableReasons.length === 0;

  return {
    schema: SCHEMA,
    generated_at: generatedAt,
    mode: isTemplate ? 'template' : 'input',
    source_file: isTemplate ? null : sourceFile,
    total_items: items.length,
    signable,
    signable_reasons: signableReasons,
    counts,
    progress_percent: percent(counts.confirmed, counts.total),
    pass_percent: percent(counts.pass, counts.total),
    groups,
    missing_ids: missingIds,
    pending_ids: pendingIds,
    passed_ids: passedIds,
    failed_ids: failedIds,
    incomplete_evidence_ids: incompleteEvidenceIds,
    unconfirmed_ids: unconfirmedIds,
    unknown_ids: unknownIds,
    duplicate_ids: duplicateIds,
    validation,
    items,
  };
}

export function createTemplate(options = {}) {
  return evaluateEvidence(undefined, options);
}

export function formatSummaryText(report) {
  const lines = [];
  lines.push('Montacut 사람 확인 증거 수집 요약');
  lines.push(`생성: ${report.generated_at}`);
  lines.push(`모드: ${report.mode === 'template' ? '빈 템플릿 (입력 없음)' : `입력 결과 (${report.source_file ?? '이름 없음'})`}`);
  lines.push(`스키마: ${report.schema}`);
  lines.push('');
  lines.push(
    `전체 ${report.counts.total}건 | PASS ${report.counts.pass} | FAIL ${report.counts.fail} | PENDING ${report.counts.pending} | 확인됨 ${report.counts.confirmed}/${report.counts.total} (${report.progress_percent}%) | 증거완비 ${report.counts.evidence_complete}`,
  );
  lines.push(`최종 서명 가능: ${report.signable ? 'YES' : 'NO'}`);
  if (!report.signable) {
    for (const reason of report.signable_reasons) {
      lines.push(`  - [${reason.code}] ${reason.message}`);
    }
  }
  lines.push('');
  lines.push('묶음별 진행률:');
  for (const group of report.groups) {
    lines.push(
      `  - ${group.key} ${group.label}: PASS ${group.pass}/${group.total}, FAIL ${group.fail}, PENDING ${group.pending}, 확인 ${group.confirmed}/${group.total} (${group.progress_percent}%, PASS ${group.pass_percent}%)${group.missing ? `, 입력누락 ${group.missing}` : ''}`,
    );
  }
  lines.push('');
  lines.push(`입력 누락 (${report.missing_ids.length}): ${report.missing_ids.join(', ') || '없음'}`);
  lines.push(`미확인/증거미비 (${report.unconfirmed_ids.length}): ${report.unconfirmed_ids.join(', ') || '없음'}`);
  lines.push(`PENDING (${report.pending_ids.length}): ${report.pending_ids.join(', ') || '없음'}`);
  if (report.incomplete_evidence_ids.length > 0) {
    lines.push(`증거 불충분 (${report.incomplete_evidence_ids.length}): ${report.incomplete_evidence_ids.join(', ')}`);
  }
  lines.push(`FAIL (${report.failed_ids.length}): ${report.failed_ids.join(', ') || '없음'}`);
  if (report.unknown_ids.length > 0) {
    lines.push(`알 수 없는 ID (${report.unknown_ids.length}): ${report.unknown_ids.join(', ')}`);
  }
  if (report.duplicate_ids.length > 0) {
    lines.push(`중복 ID (${report.duplicate_ids.length}): ${report.duplicate_ids.join(', ')}`);
  }
  if (!report.validation.valid) {
    lines.push('');
    lines.push(`검증 오류 (${report.validation.errors.length}):`);
    for (const error of report.validation.errors) {
      lines.push(`  - [${error.code}]${error.id ? ` ${error.id}:` : ''} ${error.message}`);
    }
  }
  const incompleteItems = report.items.filter((item) => item.issues.length > 0);
  if (incompleteItems.length > 0) {
    lines.push('');
    lines.push('항목별 증거 누락:');
    for (const item of incompleteItems) {
      lines.push(`  - ${item.id} (${item.status}): ${item.issues.map((issue) => issue.code).join(', ')}`);
    }
  }
  lines.push('');
  lines.push('항목 상태:');
  for (const item of report.items) {
    const memo = item.memo ? ` | 메모: ${item.memo}` : '';
    const timestamp = item.timestamp ? ` | 일시: ${item.timestamp}` : '';
    lines.push(`  - ${item.id} [${item.status}] ${item.title}${memo}${timestamp}`);
  }
  return `${lines.join('\n')}\n`;
}

export function parseArgs(argv) {
  const options = { inputPath: null, outDir: null, format: 'both', help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--out-dir') {
      const value = argv[i + 1];
      if (!value) throw new Error('--out-dir requires a directory path');
      options.outDir = value;
      i += 1;
    } else if (arg.startsWith('--out-dir=')) {
      const value = arg.slice('--out-dir='.length);
      if (!value) throw new Error('--out-dir requires a directory path');
      options.outDir = value;
    } else if (arg === '--format') {
      const value = argv[i + 1];
      if (!['both', 'text', 'json'].includes(value)) {
        throw new Error('--format must be one of: both, text, json');
      }
      options.format = value;
      i += 1;
    } else if (arg.startsWith('--format=')) {
      const value = arg.slice('--format='.length);
      if (!['both', 'text', 'json'].includes(value)) {
        throw new Error('--format must be one of: both, text, json');
      }
      options.format = value;
    } else if (arg === '--json') {
      options.format = 'json';
    } else if (arg === '--text') {
      options.format = 'text';
    } else if (arg === '--both') {
      options.format = 'both';
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (!options.inputPath) {
      options.inputPath = arg;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }
  return options;
}

export const HELP_TEXT = `Montacut human-check evidence collector (23 checks: H-01..L2-04)

Usage:
  node scripts/human-check/collect_evidence.mjs [results.json] [options]

Without results.json an empty template is generated (all items PENDING).
Missing items are never auto-PASSed.

Options:
  --out-dir <dir>   Write human-check-evidence.json and .txt into <dir>
  --format <mode>   stdout format: both (default) | text | json
  --json            Alias for --format json
  --text            Alias for --format text
  --help, -h        Show this help

Exit code: 0 when final sign-off is possible, 1 when incomplete/invalid.
`;

async function readInputFile(inputPath) {
  const raw = inputPath === '-' ? await readFile(0, 'utf8') : await readFile(inputPath, 'utf8');
  return JSON.parse(raw);
}

export async function runCli(argv, io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    stderr.write(`Error: ${error.message}\n`);
    return 1;
  }
  if (options.help) {
    stdout.write(HELP_TEXT);
    return 0;
  }

  let document;
  if (options.inputPath) {
    try {
      document = await readInputFile(options.inputPath);
    } catch (error) {
      stderr.write(`Error: failed to read/parse input JSON (${options.inputPath}): ${error.message}\n`);
      return 1;
    }
  }

  const report = evaluateEvidence(document, {
    sourceFile: options.inputPath && options.inputPath !== '-' ? options.inputPath : null,
  });
  const text = formatSummaryText(report);
  const json = `${JSON.stringify(report, null, 2)}\n`;

  if (options.outDir) {
    await mkdir(options.outDir, { recursive: true });
    await writeFile(path.join(options.outDir, 'human-check-evidence.json'), json, 'utf8');
    await writeFile(path.join(options.outDir, 'human-check-evidence.txt'), text, 'utf8');
  }

  if (options.format === 'json') {
    stdout.write(json);
  } else if (options.format === 'text') {
    stdout.write(text);
  } else {
    stdout.write(text);
    stdout.write('\n--- JSON ---\n');
    stdout.write(json);
  }

  return report.signable ? 0 : 1;
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  runCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      process.stderr.write(`Error: ${error.stack ?? error.message}\n`);
      process.exitCode = 1;
    });
}
