/**
 * 입력 스키마 정규화·정책 검증·사유 코드 정의.
 * 의존성 없는 순수 모듈. 합성 데이터만 다룬다.
 */

export const SCHEMA_VERSION = 1;

export const DEFAULT_POLICY = Object.freeze({
  minClipsPerSentence: 1,
  maxClipsPerSentence: 3,
  lengthToleranceRatio: 0.1,
  minTagScore: 0.5,
  preferLocked: true,
});

/** 사유 코드별 한국어 라벨. 코드는 안정적인 ASCII, 사유는 한국어. */
export const REASON_TEXT = Object.freeze({
  INPUT_ZERO_LENGTH: '길이 0 이하',
  INPUT_DUPLICATE_ID: '중복 id',
  INPUT_UNKNOWN_ID: '존재하지 않는 id',
  INPUT_INVALID: '입력 형식 오류',
  DUPLICATE_CLIP_ASSIGNMENT: '클립 중복 배정',
  UNCOVERED_SENTENCE: '미커버 문장',
  LENGTH_SHORTAGE: '길이 부족',
  LENGTH_EXCESS: '길이 초과',
  TOLERANCE_BOUNDARY: '허용 오차 근접',
  TOO_FEW_CLIPS: '최소 클립 수 미달',
  TOO_MANY_CLIPS: '최대 클립 수 초과',
  TAG_MISMATCH: '태그 불일치',
  LOCKED_CLIP_NOT_PRESERVED: '잠금 클립 미보존',
});

export const SEVERITY_RANK = Object.freeze({ error: 0, warning: 1 });

export class SchemaError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SchemaError';
  }
}

export function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

export function round6(value) {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round((value + Number.EPSILON) * 1e6) / 1e6;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function makeIssue(code, severity, message, extra = {}) {
  return {
    code,
    reason: REASON_TEXT[code] ?? code,
    severity,
    message,
    sentenceId: extra.sentenceId ?? null,
    clipId: extra.clipId ?? null,
  };
}

function normalizeTags(rawTags, label, issues) {
  if (rawTags === undefined || rawTags === null) return [];
  if (!Array.isArray(rawTags)) {
    issues.push(
      makeIssue('INPUT_INVALID', 'error', `${label}의 tags는 문자열 배열이어야 합니다.`),
    );
    return [];
  }
  const seen = new Set();
  const tags = [];
  for (const tag of rawTags) {
    if (typeof tag !== 'string' || tag.trim() === '') {
      issues.push(
        makeIssue('INPUT_INVALID', 'error', `${label}의 tags 항목은 비어 있지 않은 문자열이어야 합니다.`),
      );
      continue;
    }
    const trimmed = tag.trim();
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      tags.push(trimmed);
    }
  }
  return tags;
}

function normalizeDuration(rawDuration, label, issues, extra = {}) {
  if (!isFiniteNumber(rawDuration)) {
    issues.push(
      makeIssue('INPUT_INVALID', 'error', `${label}의 durationSec은 유한한 숫자여야 합니다.`, extra),
    );
    return 0;
  }
  if (rawDuration <= 0) {
    issues.push(
      makeIssue(
        'INPUT_ZERO_LENGTH',
        'error',
        `${label}의 durationSec은 0보다 커야 합니다(현재 ${rawDuration}).`,
        extra,
      ),
    );
    return 0;
  }
  return rawDuration;
}

export function normalizePolicy(rawPolicy, issues) {
  const policy = { ...DEFAULT_POLICY };
  if (rawPolicy === undefined || rawPolicy === null) return policy;
  if (typeof rawPolicy !== 'object' || Array.isArray(rawPolicy)) {
    issues.push(
      makeIssue('INPUT_INVALID', 'error', 'policy는 객체여야 합니다. 기본 정책을 사용합니다.'),
    );
    return policy;
  }

  const checkInt = (key, min) => {
    if (rawPolicy[key] === undefined) return;
    const value = rawPolicy[key];
    if (!Number.isInteger(value) || value < min) {
      issues.push(
        makeIssue(
          'INPUT_INVALID',
          'error',
          `policy.${key}는 ${min} 이상의 정수여야 합니다. 기본값 ${DEFAULT_POLICY[key]}을 사용합니다.`,
        ),
      );
      return;
    }
    policy[key] = value;
  };

  checkInt('minClipsPerSentence', 0);
  checkInt('maxClipsPerSentence', 1);

  if (policy.maxClipsPerSentence < policy.minClipsPerSentence) {
    issues.push(
      makeIssue(
        'INPUT_INVALID',
        'error',
        `policy.maxClipsPerSentence(${policy.maxClipsPerSentence})는 minClipsPerSentence(${policy.minClipsPerSentence}) 이상이어야 합니다.`,
      ),
    );
    policy.maxClipsPerSentence = policy.minClipsPerSentence;
  }

  if (rawPolicy.lengthToleranceRatio !== undefined) {
    const value = rawPolicy.lengthToleranceRatio;
    if (!isFiniteNumber(value) || value < 0 || value > 1) {
      issues.push(
        makeIssue(
          'INPUT_INVALID',
          'error',
          'policy.lengthToleranceRatio는 0 이상 1 이하의 숫자여야 합니다. 기본값을 사용합니다.',
        ),
      );
    } else {
      policy.lengthToleranceRatio = value;
    }
  }

  if (rawPolicy.minTagScore !== undefined) {
    const value = rawPolicy.minTagScore;
    if (!isFiniteNumber(value) || value < 0 || value > 1) {
      issues.push(
        makeIssue(
          'INPUT_INVALID',
          'error',
          'policy.minTagScore는 0 이상 1 이하의 숫자여야 합니다. 기본값을 사용합니다.',
        ),
      );
    } else {
      policy.minTagScore = value;
    }
  }

  if (rawPolicy.preferLocked !== undefined) {
    if (typeof rawPolicy.preferLocked !== 'boolean') {
      issues.push(
        makeIssue(
          'INPUT_INVALID',
          'error',
          'policy.preferLocked는 boolean이어야 합니다. 기본값 true를 사용합니다.',
        ),
      );
    } else {
      policy.preferLocked = rawPolicy.preferLocked;
    }
  }

  return policy;
}

function normalizePlan(rawPlan, issues) {
  if (rawPlan === undefined || rawPlan === null) {
    return { mode: 'auto', entries: [] };
  }
  const entries = [];
  if (Array.isArray(rawPlan)) {
    for (let i = 0; i < rawPlan.length; i += 1) {
      const entry = rawPlan[i];
      if (
        !entry ||
        typeof entry !== 'object' ||
        typeof entry.sentenceId !== 'string' ||
        entry.sentenceId.trim() === '' ||
        !Array.isArray(entry.clipIds) ||
        entry.clipIds.some((id) => typeof id !== 'string' || id.trim() === '')
      ) {
        issues.push(
          makeIssue(
            'INPUT_INVALID',
            'error',
            `plan[${i}]는 { sentenceId: 문자열, clipIds: 문자열 배열 } 형식이어야 합니다.`,
          ),
        );
        continue;
      }
      entries.push({
        sentenceId: entry.sentenceId.trim(),
        clipIds: entry.clipIds.map((id) => id.trim()),
      });
    }
    return { mode: 'plan', entries };
  }
  if (typeof rawPlan === 'object') {
    const keys = Object.keys(rawPlan).sort();
    for (const key of keys) {
      const clipIds = rawPlan[key];
      if (
        typeof key !== 'string' ||
        key.trim() === '' ||
        !Array.isArray(clipIds) ||
        clipIds.some((id) => typeof id !== 'string' || id.trim() === '')
      ) {
        issues.push(
          makeIssue(
            'INPUT_INVALID',
            'error',
            `plan["${key}"]는 문자열 배열이어야 합니다.`,
          ),
        );
        continue;
      }
      entries.push({ sentenceId: key.trim(), clipIds: clipIds.map((id) => id.trim()) });
    }
    return { mode: 'plan', entries };
  }
  issues.push(
    makeIssue(
      'INPUT_INVALID',
      'error',
      'plan은 배열 또는 { sentenceId: clipIds[] } 객체여야 합니다. 자동 배정을 사용합니다.',
    ),
  );
  return { mode: 'auto', entries: [] };
}

/**
 * 원시 입력을 정규화한다. 루트가 객체가 아니면 SchemaError를 던진다.
 * 그 외 입력 오류는 issues 배열에 수집하고 분석을 계속한다.
 */
export function normalizeInput(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new SchemaError('입력 최상위는 JSON 객체여야 합니다.');
  }
  const issues = [];

  const inputId =
    typeof raw.id === 'string' && raw.id.trim() !== '' ? raw.id.trim() : 'unnamed';
  const title =
    typeof raw.title === 'string' && raw.title.trim() !== '' ? raw.title.trim() : '';

  // --- sentences ---
  const sentences = [];
  const sentenceIds = new Set();
  if (!Array.isArray(raw.sentences)) {
    issues.push(
      makeIssue('INPUT_INVALID', 'error', 'sentences는 배열이어야 합니다.'),
    );
  } else {
    for (let i = 0; i < raw.sentences.length; i += 1) {
      const item = raw.sentences[i];
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        issues.push(
          makeIssue('INPUT_INVALID', 'error', `sentences[${i}]는 객체여야 합니다.`),
        );
        continue;
      }
      if (typeof item.id !== 'string' || item.id.trim() === '') {
        issues.push(
          makeIssue('INPUT_INVALID', 'error', `sentences[${i}].id는 비어 있지 않은 문자열이어야 합니다.`),
        );
        continue;
      }
      const id = item.id.trim();
      if (sentenceIds.has(id)) {
        issues.push(
          makeIssue('INPUT_DUPLICATE_ID', 'error', `문장 id가 중복되었습니다: ${id}`, {
            sentenceId: id,
          }),
        );
        continue;
      }
      sentenceIds.add(id);

      const durationSec = normalizeDuration(
        item.durationSec,
        `문장 ${id}`,
        issues,
        { sentenceId: id },
      );

      let startSec = 0;
      if (item.startSec !== undefined) {
        if (!isFiniteNumber(item.startSec) || item.startSec < 0) {
          issues.push(
            makeIssue(
              'INPUT_INVALID',
              'error',
              `문장 ${id}의 startSec은 0 이상의 숫자여야 합니다. 0으로 처리합니다.`,
              { sentenceId: id },
            ),
          );
        } else {
          startSec = item.startSec;
        }
      }

      let speaker = '';
      if (item.speaker !== undefined && item.speaker !== null) {
        if (typeof item.speaker !== 'string') {
          issues.push(
            makeIssue('INPUT_INVALID', 'error', `문장 ${id}의 speaker는 문자열이어야 합니다.`, {
              sentenceId: id,
            }),
          );
        } else {
          speaker = item.speaker.trim();
        }
      }

      const tags = normalizeTags(item.tags, `문장 ${id}`, issues);
      sentences.push({ id, startSec, durationSec, tags, speaker });
    }
  }

  // --- clips ---
  const clips = [];
  const clipIds = new Set();
  if (!Array.isArray(raw.clips)) {
    issues.push(makeIssue('INPUT_INVALID', 'error', 'clips는 배열이어야 합니다.'));
  } else {
    for (let i = 0; i < raw.clips.length; i += 1) {
      const item = raw.clips[i];
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        issues.push(
          makeIssue('INPUT_INVALID', 'error', `clips[${i}]는 객체여야 합니다.`),
        );
        continue;
      }
      if (typeof item.id !== 'string' || item.id.trim() === '') {
        issues.push(
          makeIssue('INPUT_INVALID', 'error', `clips[${i}].id는 비어 있지 않은 문자열이어야 합니다.`),
        );
        continue;
      }
      const id = item.id.trim();
      if (clipIds.has(id)) {
        issues.push(
          makeIssue('INPUT_DUPLICATE_ID', 'error', `클립 id가 중복되었습니다: ${id}`, {
            clipId: id,
          }),
        );
        continue;
      }
      clipIds.add(id);

      const durationSec = normalizeDuration(
        item.durationSec,
        `클립 ${id}`,
        issues,
        { clipId: id },
      );

      let quality = 0.5;
      if (item.quality !== undefined) {
        if (!isFiniteNumber(item.quality) || item.quality < 0 || item.quality > 1) {
          issues.push(
            makeIssue(
              'INPUT_INVALID',
              'error',
              `클립 ${id}의 quality는 0 이상 1 이하의 숫자여야 합니다. 0.5로 처리합니다.`,
              { clipId: id },
            ),
          );
        } else {
          quality = item.quality;
        }
      }

      let locked = false;
      if (item.locked !== undefined) {
        if (typeof item.locked !== 'boolean') {
          issues.push(
            makeIssue('INPUT_INVALID', 'error', `클립 ${id}의 locked는 boolean이어야 합니다.`, {
              clipId: id,
            }),
          );
        } else {
          locked = item.locked;
        }
      }

      const tags = normalizeTags(item.tags, `클립 ${id}`, issues);
      clips.push({ id, durationSec, tags, quality, locked });
    }
  }

  const policy = normalizePolicy(raw.policy, issues);
  const plan = normalizePlan(raw.plan ?? raw.assignments, issues);

  return {
    inputId,
    title,
    sentences,
    clips,
    policy,
    plan,
    inputIssues: issues,
  };
}
