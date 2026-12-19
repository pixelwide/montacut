/**
 * monta-cut media relink UI core (pure, DOM-free, AI/API friendly)
 *
 * 오프라인 미디어 재연결 화면이 필요로 하는 상태 계산과 연산을
 * 부수효과 없는 순수 함수로 제공한다. 파일 시스템/네트워크/DOM 의존 없음.
 */

export const ITEM_STATUS = Object.freeze({
  OFFLINE: 'offline',
  SEARCHING: 'searching',
  CONNECTED: 'connected',
  SKIPPED: 'skipped',
});

export const REASONS = Object.freeze({
  LOCKED_PROJECT: 'LOCKED_PROJECT',
  READ_ONLY: 'READ_ONLY',
  NO_CANDIDATE: 'NO_CANDIDATE',
  BELOW_THRESHOLD: 'BELOW_THRESHOLD',
  SIZE_MISMATCH_REQUIRES_FORCE: 'SIZE_MISMATCH_REQUIRES_FORCE',
  HASH_MISMATCH_REQUIRES_FORCE: 'HASH_MISMATCH_REQUIRES_FORCE',
  FORCE_NOT_ALLOWED: 'FORCE_NOT_ALLOWED',
  NO_FOLDER_MAPPING: 'NO_FOLDER_MAPPING',
  ALREADY_CONNECTED: 'ALREADY_CONNECTED',
  SKIPPED: 'SKIPPED',
});

export const WARNINGS = Object.freeze({
  SIZE_MISMATCH: 'SIZE_MISMATCH',
  HASH_MISMATCH: 'HASH_MISMATCH',
  DURATION_MISMATCH: 'DURATION_MISMATCH',
  DUPLICATE_CANDIDATE: 'DUPLICATE_CANDIDATE',
  AMBIGUOUS_TOP: 'AMBIGUOUS_TOP',
});

export const SCORE = Object.freeze({
  HASH_MATCH: 100,
  HASH_MISMATCH: -15,
  FILENAME_EXACT: 40,
  FILENAME_CASE_INSENSITIVE: 35,
  FILENAME_NORMALIZED: 30,
  FILENAME_SIMILAR_MAX: 20,
  SIZE_MATCH: 30,
  SIZE_MISMATCH: 0,
  DURATION_MATCH: 5,
  DURATION_MISMATCH: -5,
  DEFAULT_THRESHOLD: 40,
});

export const DISPLAY_STATUS = Object.freeze({
  CONNECTED: 'connected',
  SKIPPED: 'skipped',
  SEARCHING: 'searching',
  OFFLINE_READY: 'offline_ready',
  OFFLINE_REQUIRES_FORCE: 'offline_requires_force',
  OFFLINE_NO_CANDIDATE: 'offline_no_candidate',
  OFFLINE_BELOW_THRESHOLD: 'offline_below_threshold',
  OFFLINE_FORCE_NOT_ALLOWED: 'offline_force_not_allowed',
  OFFLINE_BLOCKED: 'offline_blocked',
});

const DISPLAY_LABELS = Object.freeze({
  [DISPLAY_STATUS.CONNECTED]: '연결됨',
  [DISPLAY_STATUS.SKIPPED]: '건너뜀',
  [DISPLAY_STATUS.SEARCHING]: '후보검색중',
  [DISPLAY_STATUS.OFFLINE_READY]: '오프라인 (연결 가능)',
  [DISPLAY_STATUS.OFFLINE_REQUIRES_FORCE]: '오프라인 (크기 불일치 · 강제 연결 필요)',
  [DISPLAY_STATUS.OFFLINE_NO_CANDIDATE]: '오프라인 (후보 없음)',
  [DISPLAY_STATUS.OFFLINE_BELOW_THRESHOLD]: '오프라인 (일치 점수 부족)',
  [DISPLAY_STATUS.OFFLINE_FORCE_NOT_ALLOWED]: '오프라인 (강제 연결 불가)',
  [DISPLAY_STATUS.OFFLINE_BLOCKED]: '오프라인 (편집 잠김/읽기 전용)',
});

const FILENAME_MATCH_RANK = Object.freeze({
  exact: 0,
  case_insensitive: 1,
  normalized: 2,
  similar: 3,
  none: 4,
});

const VALID_STATUSES = new Set(Object.values(ITEM_STATUS));

// ---------------------------------------------------------------------------
// small pure helpers
// ---------------------------------------------------------------------------

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

function toOptionalNonNegativeNumber(value, field) {
  if (value === undefined || value === null) return null;
  assert(
    typeof value === 'number' && Number.isFinite(value) && value >= 0,
    `${field} must be a non-negative finite number`,
  );
  return value;
}

export function normalizeHash(hash) {
  if (hash === undefined || hash === null) return null;
  const text = String(hash).trim().toLowerCase();
  if (!text) return null;
  return text.replace(/^(sha-?256|sha-?1|md5|xxh64|blake2b):/, '');
}

export function normalizePath(input) {
  if (input === undefined || input === null) return '';
  let text = String(input).replace(/\\/g, '/');
  text = text.replace(/\/+/g, '/');
  if (text.length > 1 && text.endsWith('/')) text = text.slice(0, -1);
  return text;
}

export function dirnameOf(input) {
  const path = normalizePath(input);
  const index = path.lastIndexOf('/');
  if (index < 0) return '';
  if (index === 0) return '/';
  return path.slice(0, index);
}

export function basenameOf(input) {
  const path = normalizePath(input);
  const index = path.lastIndexOf('/');
  return index < 0 ? path : path.slice(index + 1);
}

function normalizeFilename(name) {
  const base = String(name).normalize('NFC').toLowerCase().trim();
  const dot = base.lastIndexOf('.');
  const withoutExt = dot > 0 ? base.slice(0, dot) : base;
  return withoutExt.replace(/[_\-\s]+/g, ' ').trim();
}

function bigrams(text) {
  if (text.length === 0) return [];
  if (text.length === 1) return [text];
  const result = [];
  for (let i = 0; i < text.length - 1; i += 1) result.push(text.slice(i, i + 2));
  return result;
}

function diceCoefficient(a, b) {
  if (!a || !b) return 0;
  const left = bigrams(a);
  const right = bigrams(b);
  if (left.length === 0 || right.length === 0) return 0;
  const counts = new Map();
  for (const gram of left) counts.set(gram, (counts.get(gram) || 0) + 1);
  let overlap = 0;
  for (const gram of right) {
    const count = counts.get(gram) || 0;
    if (count > 0) {
      overlap += 1;
      counts.set(gram, count - 1);
    }
  }
  return (2 * overlap) / (left.length + right.length);
}

function compareStrings(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

// ---------------------------------------------------------------------------
// models
// ---------------------------------------------------------------------------

export function createOfflineItem(input) {
  assert(isPlainObject(input), 'item must be an object');
  assert(typeof input.id === 'string' && input.id.length > 0, 'item.id is required');
  assert(
    typeof input.originalPath === 'string' && input.originalPath.length > 0,
    'item.originalPath is required',
  );
  const status = input.status === undefined ? ITEM_STATUS.OFFLINE : input.status;
  assert(VALID_STATUSES.has(status), `invalid item.status: ${status}`);
  const filename =
    typeof input.filename === 'string' && input.filename.length > 0
      ? input.filename
      : basenameOf(input.originalPath);
  return {
    id: input.id,
    originalPath: input.originalPath,
    filename,
    sizeBytes: toOptionalNonNegativeNumber(input.sizeBytes, 'item.sizeBytes'),
    durationMs: toOptionalNonNegativeNumber(input.durationMs, 'item.durationMs'),
    hash: normalizeHash(input.hash),
    status,
    connectedPath: input.connectedPath ?? null,
    connectedCandidateId: input.connectedCandidateId ?? null,
    reason: input.reason ?? null,
    warnings: Array.isArray(input.warnings) ? [...input.warnings] : [],
  };
}

function normalizeCandidate(input) {
  assert(isPlainObject(input), 'candidate must be an object');
  assert(
    typeof input.path === 'string' && input.path.length > 0,
    'candidate.path is required',
  );
  return {
    id: typeof input.id === 'string' && input.id.length > 0 ? input.id : null,
    path: input.path,
    filename:
      typeof input.filename === 'string' && input.filename.length > 0
        ? input.filename
        : basenameOf(input.path),
    sizeBytes: toOptionalNonNegativeNumber(input.sizeBytes, 'candidate.sizeBytes'),
    durationMs: toOptionalNonNegativeNumber(input.durationMs, 'candidate.durationMs'),
    hash: normalizeHash(input.hash),
  };
}

function candidateIdOf(candidate) {
  return candidate.id ?? candidate.path;
}

// ---------------------------------------------------------------------------
// matching
// ---------------------------------------------------------------------------

function evaluateFilename(itemFilename, candidateFilename) {
  if (!itemFilename || !candidateFilename) return { match: 'none', similarity: 0 };
  if (itemFilename === candidateFilename) return { match: 'exact', similarity: 1 };
  const itemLower = itemFilename.toLowerCase();
  const candidateLower = candidateFilename.toLowerCase();
  if (itemLower === candidateLower) return { match: 'case_insensitive', similarity: 1 };
  const itemNorm = normalizeFilename(itemFilename);
  const candidateNorm = normalizeFilename(candidateFilename);
  if (itemNorm && itemNorm === candidateNorm) return { match: 'normalized', similarity: 1 };
  const similarity = diceCoefficient(itemNorm, candidateNorm);
  if (similarity > 0) return { match: 'similar', similarity };
  return { match: 'none', similarity: 0 };
}

/**
 * 후보 하나에 대해 점수와 경고/강제 연결 규칙을 계산한다.
 * 규칙:
 *  - 해시 일치 +100 (양쪽 해시가 있고 다르면 -15, HASH_MISMATCH)
 *  - 파일명 exact +40 / 대소문자만 다름 +35 / 확장자·구분자 정규화 동일 +30 / 유사도*20
 *  - 길이(sizeBytes) 일치 +30, 불일치 0 및 SIZE_MISMATCH (강제 연결 필요)
 *  - 재생 길이(durationMs) 일치 +5, 불일치 -5 및 DURATION_MISMATCH
 *  - 길이 또는 해시가 불일치하면 강제 연결(force)이 필요하다.
 *  - 강제 연결은 파일명이 조금이라도 유사하거나 해시가 일치할 때만 허용한다.
 */
export function scoreCandidate(itemInput, candidateInput, options = {}) {
  const item = createOfflineItem(itemInput);
  const threshold = options.threshold ?? SCORE.DEFAULT_THRESHOLD;
  const force = options.force === true;
  const candidate = normalizeCandidate(candidateInput);
  const warnings = [];

  const filename = evaluateFilename(item.filename, candidate.filename);
  let score = 0;
  if (filename.match === 'exact') score += SCORE.FILENAME_EXACT;
  else if (filename.match === 'case_insensitive') score += SCORE.FILENAME_CASE_INSENSITIVE;
  else if (filename.match === 'normalized') score += SCORE.FILENAME_NORMALIZED;
  else if (filename.match === 'similar') {
    score += filename.similarity * SCORE.FILENAME_SIMILAR_MAX;
  }

  let hashMatch = null;
  if (item.hash && candidate.hash) {
    if (item.hash === candidate.hash) {
      hashMatch = true;
      score += SCORE.HASH_MATCH;
    } else {
      hashMatch = false;
      score += SCORE.HASH_MISMATCH;
      warnings.push(WARNINGS.HASH_MISMATCH);
    }
  }

  let sizeMatch = null;
  if (item.sizeBytes !== null && candidate.sizeBytes !== null) {
    if (item.sizeBytes === candidate.sizeBytes) {
      sizeMatch = true;
      score += SCORE.SIZE_MATCH;
    } else {
      sizeMatch = false;
      score += SCORE.SIZE_MISMATCH;
      warnings.push(WARNINGS.SIZE_MISMATCH);
    }
  }

  let durationMatch = null;
  if (item.durationMs !== null && candidate.durationMs !== null) {
    if (item.durationMs === candidate.durationMs) {
      durationMatch = true;
      score += SCORE.DURATION_MATCH;
    } else {
      durationMatch = false;
      score += SCORE.DURATION_MISMATCH;
      warnings.push(WARNINGS.DURATION_MISMATCH);
    }
  }

  score = round3(score);
  const requiresForce = sizeMatch === false || hashMatch === false;
  const forceAllowed = !requiresForce || filename.match !== 'none' || hashMatch === true;
  const passesThreshold = score >= threshold;
  const eligible = passesThreshold && forceAllowed;
  const connectable = eligible && (!requiresForce || force);

  return {
    candidate,
    candidateId: candidateIdOf(candidate),
    path: candidate.path,
    filename: candidate.filename,
    sizeBytes: candidate.sizeBytes,
    durationMs: candidate.durationMs,
    hash: candidate.hash,
    score,
    breakdown: {
      filenameMatch: filename.match,
      filenameScore:
        filename.match === 'exact'
          ? SCORE.FILENAME_EXACT
          : filename.match === 'case_insensitive'
            ? SCORE.FILENAME_CASE_INSENSITIVE
            : filename.match === 'normalized'
              ? SCORE.FILENAME_NORMALIZED
              : filename.match === 'similar'
                ? round3(filename.similarity * SCORE.FILENAME_SIMILAR_MAX)
                : 0,
      filenameSimilarity: round3(filename.similarity),
      hashMatch,
      sizeMatch,
      durationMatch,
    },
    filenameMatch: filename.match,
    filenameSimilarity: round3(filename.similarity),
    hashMatch,
    sizeMatch,
    durationMatch,
    requiresForce,
    forceAllowed,
    passesThreshold,
    eligible,
    connectable,
    duplicateCount: 1,
    duplicateHash: false,
    warnings,
  };
}

function compareScoredCandidates(a, b) {
  if (b.score !== a.score) return b.score - a.score;

  const hashRank = (value) => (value === true ? 0 : value === null ? 1 : 2);
  if (hashRank(a.hashMatch) !== hashRank(b.hashMatch)) {
    return hashRank(a.hashMatch) - hashRank(b.hashMatch);
  }

  const sizeRank = (value) => (value === true ? 0 : value === null ? 1 : 2);
  if (sizeRank(a.sizeMatch) !== sizeRank(b.sizeMatch)) {
    return sizeRank(a.sizeMatch) - sizeRank(b.sizeMatch);
  }

  const filenameRankA = FILENAME_MATCH_RANK[a.filenameMatch] ?? 9;
  const filenameRankB = FILENAME_MATCH_RANK[b.filenameMatch] ?? 9;
  if (filenameRankA !== filenameRankB) return filenameRankA - filenameRankB;

  if (a.filenameSimilarity !== b.filenameSimilarity) {
    return b.filenameSimilarity - a.filenameSimilarity;
  }

  const pathCompare = compareStrings(normalizePath(a.path), normalizePath(b.path));
  if (pathCompare !== 0) return pathCompare;

  const idCompare = compareStrings(String(a.candidateId), String(b.candidateId));
  if (idCompare !== 0) return idCompare;

  const hashCompare = compareStrings(a.hash ?? '', b.hash ?? '');
  if (hashCompare !== 0) return hashCompare;

  return compareStrings(String(a.sizeBytes), String(b.sizeBytes));
}

/**
 * 후보 목록을 점수화/중복 제거/결정적 정렬한다.
 * 동일 점수는 해시일치 > 길이일치 > 파일명 일치 등급 > 유사도 > 경로 > id 순으로 정렬한다.
 */
export function rankCandidates(itemInput, candidateInputs = [], options = {}) {
  const item = createOfflineItem(itemInput);
  assert(Array.isArray(candidateInputs), 'candidates must be an array');

  const scored = candidateInputs.map((candidate) => scoreCandidate(item, candidate, options));

  // 같은 경로의 중복 후보는 결정적 승자 하나만 남긴다.
  const byPath = new Map();
  for (const entry of scored) {
    const key = normalizePath(entry.path);
    if (!byPath.has(key)) byPath.set(key, []);
    byPath.get(key).push(entry);
  }
  const deduped = [];
  for (const group of byPath.values()) {
    const sorted = [...group].sort(compareScoredCandidates);
    const kept = { ...sorted[0], warnings: [...sorted[0].warnings] };
    if (sorted.length > 1) {
      kept.duplicateCount = sorted.length;
      if (!kept.warnings.includes(WARNINGS.DUPLICATE_CANDIDATE)) {
        kept.warnings.push(WARNINGS.DUPLICATE_CANDIDATE);
      }
    }
    deduped.push(kept);
  }

  // 서로 다른 경로지만 해시가 같은 후보도 중복으로 표시한다.
  const byHash = new Map();
  for (const entry of deduped) {
    if (!entry.hash) continue;
    if (!byHash.has(entry.hash)) byHash.set(entry.hash, []);
    byHash.get(entry.hash).push(entry);
  }
  for (const group of byHash.values()) {
    if (group.length < 2) continue;
    for (const entry of group) {
      entry.duplicateHash = true;
      if (!entry.warnings.includes(WARNINGS.DUPLICATE_CANDIDATE)) {
        entry.warnings.push(WARNINGS.DUPLICATE_CANDIDATE);
      }
    }
  }

  deduped.sort(compareScoredCandidates);

  const eligible = deduped.filter((entry) => entry.eligible);
  const excluded = deduped.filter((entry) => !entry.eligible);

  return {
    itemId: item.id,
    ranked: deduped,
    eligible,
    excluded,
    top: eligible[0] ?? null,
    duplicatePaths: deduped
      .filter((entry) => entry.duplicateCount > 1)
      .map((entry) => ({ path: entry.path, count: entry.duplicateCount })),
    duplicateHashes: deduped
      .filter((entry) => entry.duplicateHash)
      .map((entry) => ({ hash: entry.hash, path: entry.path })),
  };
}

/**
 * 단일 항목에 대한 최종 매칭 결과를 반환한다.
 * outcome: matched | requires_force | no_candidate | below_threshold |
 *          force_not_allowed | already_connected | skipped
 */
export function matchItem(itemInput, candidateInputs = [], options = {}) {
  const item = createOfflineItem(itemInput);

  if (item.status === ITEM_STATUS.CONNECTED) {
    return {
      outcome: 'already_connected',
      candidate: null,
      candidateId: item.connectedCandidateId,
      path: item.connectedPath,
      reason: REASONS.ALREADY_CONNECTED,
      warnings: [],
      ranking: null,
    };
  }
  if (item.status === ITEM_STATUS.SKIPPED) {
    return {
      outcome: 'skipped',
      candidate: null,
      candidateId: null,
      path: null,
      reason: REASONS.SKIPPED,
      warnings: [],
      ranking: null,
    };
  }

  const ranking = rankCandidates(item, candidateInputs, options);
  const eligible = ranking.eligible;

  if (eligible.length === 0) {
    if (ranking.ranked.length === 0) {
      return {
        outcome: 'no_candidate',
        candidate: null,
        candidateId: null,
        path: null,
        reason: REASONS.NO_CANDIDATE,
        warnings: [],
        ranking,
      };
    }
    const anyPassesThreshold = ranking.ranked.some((entry) => entry.passesThreshold);
    const reason = anyPassesThreshold
      ? REASONS.FORCE_NOT_ALLOWED
      : REASONS.BELOW_THRESHOLD;
    return {
      outcome: anyPassesThreshold ? 'force_not_allowed' : 'below_threshold',
      candidate: null,
      candidateId: null,
      path: null,
      reason,
      warnings: [],
      ranking,
    };
  }

  const top = eligible[0];
  const warnings = [...top.warnings];
  if (eligible.length > 1 && eligible[1].score === top.score) {
    if (!warnings.includes(WARNINGS.AMBIGUOUS_TOP)) warnings.push(WARNINGS.AMBIGUOUS_TOP);
  }

  if (top.requiresForce && options.force !== true) {
    const reason =
      top.sizeMatch === false
        ? REASONS.SIZE_MISMATCH_REQUIRES_FORCE
        : REASONS.HASH_MISMATCH_REQUIRES_FORCE;
    return {
      outcome: 'requires_force',
      candidate: top.candidate,
      candidateId: top.candidateId,
      path: top.path,
      score: top.score,
      reason,
      warnings,
      ranking,
    };
  }

  return {
    outcome: 'matched',
    candidate: top.candidate,
    candidateId: top.candidateId,
    path: top.path,
    score: top.score,
    reason: null,
    warnings,
    ranking,
  };
}

// ---------------------------------------------------------------------------
// batch / folder relink
// ---------------------------------------------------------------------------

export function getBlockedReason(project) {
  if (!isPlainObject(project)) return null;
  if (project.locked === true) return REASONS.LOCKED_PROJECT;
  if (project.readOnly === true) return REASONS.READ_ONLY;
  return null;
}

export function createUndoSnapshot(items = []) {
  assert(Array.isArray(items), 'items must be an array');
  return {
    version: 1,
    entries: items.map((raw) => {
      const item = createOfflineItem(raw);
      return {
        itemId: item.id,
        status: item.status,
        connectedPath: item.connectedPath,
        connectedCandidateId: item.connectedCandidateId,
        reason: item.reason,
      };
    }),
  };
}

export function undoRelink(items = [], snapshot) {
  assert(Array.isArray(items), 'items must be an array');
  assert(
    isPlainObject(snapshot) && Array.isArray(snapshot.entries),
    'snapshot must have entries',
  );
  const entries = new Map(snapshot.entries.map((entry) => [entry.itemId, entry]));
  return items.map((raw) => {
    const item = createOfflineItem(raw);
    const entry = entries.get(item.id);
    if (!entry) return item;
    return {
      ...item,
      status: entry.status,
      connectedPath: entry.connectedPath ?? null,
      connectedCandidateId: entry.connectedCandidateId ?? null,
      reason: entry.reason ?? null,
      warnings: [],
    };
  });
}

function resolveMappingCandidates(mapping, globalCandidates) {
  if (Array.isArray(mapping.candidates)) return mapping.candidates;
  const targetDir = normalizePath(mapping.targetDir);
  return globalCandidates.filter((candidate) => {
    const normalized = normalizeCandidate(candidate);
    return dirnameOf(normalized.path) === targetDir;
  });
}

/**
 * 폴더 매핑 단위 일괄 재연결.
 *
 * folderMappings: [{ sourceDir, targetDir, candidates? }]
 *  - sourceDir의 원본 폴더를 가진 모든 오프라인 항목이 대상이 된다.
 *  - candidates가 생략되면 전역 candidates 중 targetDir에 있는 것만 사용한다.
 *  - 같은 sourceDir 매핑에 속한 나머지 항목도 같은 규칙으로 자동 매칭된다.
 *  - project.locked / project.readOnly 이면 모든 항목이 실패 사유와 함께 차단된다.
 */
export function batchRelink({
  items = [],
  folderMappings = [],
  candidates = [],
  project = {},
  options = {},
} = {}) {
  assert(Array.isArray(items), 'items must be an array');
  assert(Array.isArray(folderMappings), 'folderMappings must be an array');
  assert(Array.isArray(candidates), 'candidates must be an array');

  const normalizedItems = items.map((raw) => createOfflineItem(raw));
  const snapshot = createUndoSnapshot(normalizedItems);
  const blockedReason = getBlockedReason(project);
  const updatedItems = normalizedItems.map((item) => ({ ...item }));
  const results = [];

  const mappingBySource = new Map();
  for (const mapping of folderMappings) {
    assert(isPlainObject(mapping), 'folderMapping must be an object');
    const sourceKey = normalizePath(mapping.sourceDir);
    assert(sourceKey.length > 0, 'folderMapping.sourceDir is required');
    if (!mappingBySource.has(sourceKey)) {
      mappingBySource.set(sourceKey, {
        ...mapping,
        sourceDir: sourceKey,
        targetDir: mapping.targetDir === undefined ? '' : normalizePath(mapping.targetDir),
      });
    }
  }

  for (let index = 0; index < updatedItems.length; index += 1) {
    const item = updatedItems[index];
    const baseResult = {
      itemId: item.id,
      originalPath: item.originalPath,
      previousStatus: item.status,
      previousPath: item.connectedPath,
      connectedPath: null,
      candidateId: null,
      score: null,
      warnings: [],
      reason: null,
    };

    if (item.status === ITEM_STATUS.CONNECTED) {
      results.push({
        ...baseResult,
        outcome: 'already_connected',
        connectedPath: item.connectedPath,
        candidateId: item.connectedCandidateId,
        reason: REASONS.ALREADY_CONNECTED,
      });
      continue;
    }
    if (item.status === ITEM_STATUS.SKIPPED) {
      results.push({
        ...baseResult,
        outcome: 'skipped',
        reason: REASONS.SKIPPED,
      });
      continue;
    }
    if (blockedReason) {
      results.push({
        ...baseResult,
        outcome: 'failed',
        reason: blockedReason,
      });
      continue;
    }

    const sourceDir = dirnameOf(item.originalPath);
    const mapping = mappingBySource.get(sourceDir);
    if (!mapping) {
      results.push({
        ...baseResult,
        outcome: 'failed',
        reason: REASONS.NO_FOLDER_MAPPING,
      });
      continue;
    }

    const mappingCandidates = resolveMappingCandidates(mapping, candidates);
    const match = matchItem(item, mappingCandidates, options);

    if (match.outcome === 'matched') {
      item.status = ITEM_STATUS.CONNECTED;
      item.connectedPath = match.path;
      item.connectedCandidateId = match.candidateId;
      item.reason = null;
      item.warnings = [...match.warnings];
      results.push({
        ...baseResult,
        outcome: 'success',
        connectedPath: match.path,
        candidateId: match.candidateId,
        score: match.score,
        warnings: match.warnings,
        reason: null,
      });
    } else if (match.outcome === 'requires_force') {
      results.push({
        ...baseResult,
        outcome: 'failed',
        candidateId: match.candidateId,
        connectedPath: null,
        score: match.score,
        warnings: match.warnings,
        reason: match.reason,
        candidatePath: match.path,
      });
    } else {
      results.push({
        ...baseResult,
        outcome: 'failed',
        warnings: match.warnings,
        reason: match.reason,
      });
    }
  }

  const summary = {
    total: results.length,
    success: results.filter((r) => r.outcome === 'success').length,
    failed: results.filter((r) => r.outcome === 'failed').length,
    skipped: results.filter((r) => r.outcome === 'skipped').length,
    alreadyConnected: results.filter((r) => r.outcome === 'already_connected').length,
    blockedReason,
  };

  return {
    results,
    items: updatedItems,
    summary,
    snapshot,
    blockedReason,
  };
}

/**
 * 폴더 선택 UI에서 호출하는 단일 폴더 일괄 적용 래퍼.
 */
export function relinkFolder({
  items = [],
  sourceDir,
  targetDir,
  candidates = [],
  project = {},
  options = {},
} = {}) {
  return batchRelink({
    items,
    folderMappings: [{ sourceDir, targetDir, candidates }],
    candidates: [],
    project,
    options,
  });
}

// ---------------------------------------------------------------------------
// screen state
// ---------------------------------------------------------------------------

function emptyActions() {
  return {
    search: false,
    connect: false,
    forceConnect: false,
    skip: false,
    undo: false,
  };
}

/**
 * 화면 상태 산출: 항목별 표시 상태/액션 가능 여부, 전체 진행률, 되돌리기 스냅샷.
 *
 * candidatesByItemId: { [itemId]: candidate[] }
 */
export function buildRelinkView({
  items = [],
  candidatesByItemId = {},
  project = {},
  options = {},
} = {}) {
  assert(Array.isArray(items), 'items must be an array');
  const normalizedItems = items.map((raw) => createOfflineItem(raw));
  const blockedReason = getBlockedReason(project);
  const blocked = blockedReason !== null;

  const viewItems = normalizedItems.map((item) => {
    const actions = emptyActions();
    const base = {
      id: item.id,
      originalPath: item.originalPath,
      filename: item.filename,
      status: item.status,
      connectedPath: item.connectedPath,
      connectedCandidateId: item.connectedCandidateId,
      reason: item.reason,
      warnings: [...item.warnings],
      displayStatus: item.status,
      displayLabel: DISPLAY_LABELS[item.status] ?? item.status,
      offlineReason: null,
      candidateCount: 0,
      eligibleCount: 0,
      topCandidate: null,
      actions,
    };

    if (item.status === ITEM_STATUS.CONNECTED) {
      base.displayStatus = DISPLAY_STATUS.CONNECTED;
      base.displayLabel = DISPLAY_LABELS[DISPLAY_STATUS.CONNECTED];
      base.warnings = [...item.warnings];
      actions.undo = !blocked;
      return base;
    }
    if (item.status === ITEM_STATUS.SKIPPED) {
      base.displayStatus = DISPLAY_STATUS.SKIPPED;
      base.displayLabel = DISPLAY_LABELS[DISPLAY_STATUS.SKIPPED];
      actions.undo = !blocked;
      return base;
    }
    if (item.status === ITEM_STATUS.SEARCHING) {
      base.displayStatus = DISPLAY_STATUS.SEARCHING;
      base.displayLabel = DISPLAY_LABELS[DISPLAY_STATUS.SEARCHING];
      actions.search = !blocked;
      actions.skip = !blocked;
      return base;
    }

    // offline
    if (blocked) {
      base.displayStatus = DISPLAY_STATUS.OFFLINE_BLOCKED;
      base.displayLabel = DISPLAY_LABELS[DISPLAY_STATUS.OFFLINE_BLOCKED];
      base.offlineReason = blockedReason;
      base.warnings = [...item.warnings, blockedReason];
      return base;
    }

    const rawCandidates = candidatesByItemId[item.id];
    const candidates = Array.isArray(rawCandidates)
      ? rawCandidates
      : Array.isArray(rawCandidates?.candidates)
        ? rawCandidates.candidates
        : [];
    const match = matchItem(item, candidates, options);
    const ranking = match.ranking;
    base.candidateCount = ranking ? ranking.ranked.length : 0;
    base.eligibleCount = ranking ? ranking.eligible.length : 0;

    if (match.outcome === 'matched') {
      base.displayStatus = DISPLAY_STATUS.OFFLINE_READY;
      base.offlineReason = null;
      base.warnings = [...match.warnings];
      base.topCandidate = {
        candidateId: match.candidateId,
        path: match.path,
        filename: match.candidate.filename,
        score: match.score,
        requiresForce: false,
        warnings: [...match.warnings],
      };
      actions.search = true;
      actions.connect = true;
      actions.skip = true;
    } else if (match.outcome === 'requires_force') {
      base.displayStatus = DISPLAY_STATUS.OFFLINE_REQUIRES_FORCE;
      base.offlineReason = match.reason;
      base.warnings = [...match.warnings];
      base.topCandidate = {
        candidateId: match.candidateId,
        path: match.path,
        filename: match.candidate.filename,
        score: match.score,
        requiresForce: true,
        warnings: [...match.warnings],
      };
      actions.search = true;
      actions.forceConnect = match.ranking.top?.forceAllowed === true;
      actions.skip = true;
    } else if (match.outcome === 'no_candidate') {
      base.displayStatus = DISPLAY_STATUS.OFFLINE_NO_CANDIDATE;
      base.offlineReason = REASONS.NO_CANDIDATE;
      actions.search = true;
      actions.skip = true;
    } else if (match.outcome === 'below_threshold') {
      base.displayStatus = DISPLAY_STATUS.OFFLINE_BELOW_THRESHOLD;
      base.offlineReason = REASONS.BELOW_THRESHOLD;
      actions.search = true;
      actions.skip = true;
    } else {
      // force_not_allowed
      base.displayStatus = DISPLAY_STATUS.OFFLINE_FORCE_NOT_ALLOWED;
      base.offlineReason = REASONS.FORCE_NOT_ALLOWED;
      actions.search = true;
      actions.skip = true;
    }
    base.displayLabel = DISPLAY_LABELS[base.displayStatus] ?? base.displayStatus;
    return base;
  });

  const total = viewItems.length;
  const connected = viewItems.filter((i) => i.status === ITEM_STATUS.CONNECTED).length;
  const skipped = viewItems.filter((i) => i.status === ITEM_STATUS.SKIPPED).length;
  const searching = viewItems.filter((i) => i.status === ITEM_STATUS.SEARCHING).length;
  const offline = viewItems.filter((i) => i.status === ITEM_STATUS.OFFLINE).length;
  const processed = connected + skipped;

  return {
    blockedReason,
    items: viewItems,
    progress: {
      total,
      connected,
      skipped,
      searching,
      offline,
      processed,
      pending: total - processed,
      ratio: total === 0 ? 0 : round3(processed / total),
      connectedRatio: total === 0 ? 0 : round3(connected / total),
    },
    snapshot: createUndoSnapshot(normalizedItems),
  };
}

// ---------------------------------------------------------------------------
// AI / API recipe runner
// ---------------------------------------------------------------------------

/**
 * 선언적 레시피(JSON)로 동일 동작을 호출한다.
 * action: 'rank' | 'match' | 'batch' | 'folder' | 'view' | 'undo'
 */
export function runRelinkRecipe(recipe) {
  assert(isPlainObject(recipe), 'recipe must be an object');
  const { action } = recipe;
  switch (action) {
    case 'rank':
      return rankCandidates(recipe.item, recipe.candidates ?? [], recipe.options ?? {});
    case 'match':
      return matchItem(recipe.item, recipe.candidates ?? [], recipe.options ?? {});
    case 'batch':
      return batchRelink({
        items: recipe.items ?? [],
        folderMappings: recipe.folderMappings ?? [],
        candidates: recipe.candidates ?? [],
        project: recipe.project ?? {},
        options: recipe.options ?? {},
      });
    case 'folder':
      return relinkFolder({
        items: recipe.items ?? [],
        sourceDir: recipe.sourceDir,
        targetDir: recipe.targetDir,
        candidates: recipe.candidates ?? [],
        project: recipe.project ?? {},
        options: recipe.options ?? {},
      });
    case 'view':
      return buildRelinkView({
        items: recipe.items ?? [],
        candidatesByItemId: recipe.candidatesByItemId ?? {},
        project: recipe.project ?? {},
        options: recipe.options ?? {},
      });
    case 'undo':
      return {
        items: undoRelink(recipe.items ?? [], recipe.snapshot),
      };
    default:
      throw new Error(`unknown recipe action: ${action}`);
  }
}
