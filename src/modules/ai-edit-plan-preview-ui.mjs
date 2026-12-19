/**
 * MontaCut AI 자율 편집 계획 미리보기·단계별 승인 UI 상태 모듈.
 * Pure ESM, DOM/framework/platform independent.
 *
 * 실제 렌더·미디어 처리 없이 계획 상태 전이만 다룬다:
 *  - 단계 상태: pending / approved / excluded / executed / failed
 *  - 단계별 승인/제외, 전체 승인/전체 제외
 *  - 의존 단계가 제외되면 후속 단계 자동 제외(의존성 역전 시 pending 복원)
 *  - 승인된 단계만 실행 순서로 추리는 순수 함수
 *  - 실행 전 체크포인트(되돌리기 지점) 생성 요청 액션 객체
 *  - 단계 설명·대상 클립·예상 변경 요약 표시용 뷰 데이터
 *  - AI 레시피/MCP가 같은 조회·승인 판정을 호출하는 순수 경계
 *
 * 재사용(중복 구현 없음):
 *  - 체크포인트 historyCommand 검증/기본 kind: ./history-panel.mjs
 *    (본체 scripts/history-panel/history-panel.mjs 스냅샷, 바이트 동일)
 */

import {
  DEFAULT_KIND as HISTORY_DEFAULT_KIND,
  createHistoryState,
  pushCommand,
} from './history-panel.mjs';

export const AI_EDIT_PLAN_VERSION = 1;
export const AI_EDIT_PLAN_KIND = 'ai-edit-plan';
export const AI_EDIT_PLAN_VIEW_KIND = 'ai-edit-plan-view';
export const AI_EDIT_PLAN_QUERY_KIND = 'ai-edit-plan-query';
export const AI_EDIT_PLAN_APPROVAL_KIND = 'ai-edit-plan-approval';
export const AI_EDIT_PLAN_CHECKPOINT_KIND = 'ai-edit-plan-checkpoint-request';
export const AI_EDIT_PLAN_OPERATION_ID = 'montacut.ai.editPlan';
export const AI_EDIT_PLAN_CHECKPOINT_ACTION_TYPE = 'history.checkpoint';

export const AI_EDIT_PLAN_STEP_STATUSES = Object.freeze([
  'pending',
  'approved',
  'excluded',
  'executed',
  'failed',
]);

export const AI_EDIT_PLAN_STEP_TYPES = Object.freeze([
  'trim',
  'move',
  'sound-align',
  'subtitle',
  'effect',
]);

export const AI_EDIT_PLAN_TYPE_LABELS = Object.freeze({
  trim: '자르기',
  move: '이동',
  'sound-align': '사운드 위치 정렬',
  subtitle: '자막',
  effect: '효과',
});

export const AI_EDIT_PLAN_TYPE_ICONS = Object.freeze({
  trim: 'scissors',
  move: 'move',
  'sound-align': 'audio-lines',
  subtitle: 'captions',
  effect: 'sparkles',
});

export const AI_EDIT_PLAN_STATUS_LABELS = Object.freeze({
  pending: '대기',
  approved: '승인',
  excluded: '제외',
  executed: '실행됨',
  failed: '실패',
});

export const AI_EDIT_PLAN_STATUS_ICONS = Object.freeze({
  pending: 'circle',
  approved: 'check',
  excluded: 'x',
  executed: 'check-check',
  failed: 'alert-triangle',
});

export const AI_EDIT_PLAN_EXCLUSION_REASONS = Object.freeze({
  MANUAL: 'manual',
  DEPENDENCY: 'dependency',
});

export const AI_EDIT_PLAN_ERROR_CODES = Object.freeze({
  INVALID_PLAN: 'INVALID_PLAN',
  INVALID_STEP: 'INVALID_STEP',
  INVALID_STEP_TYPE: 'INVALID_STEP_TYPE',
  INVALID_STEP_STATUS: 'INVALID_STEP_STATUS',
  DUPLICATE_STEP_ID: 'DUPLICATE_STEP_ID',
  UNKNOWN_STEP: 'UNKNOWN_STEP',
  INVALID_DEPENDENCY: 'INVALID_DEPENDENCY',
  DEPENDENCY_ORDER: 'DEPENDENCY_ORDER',
  INVALID_PARAMS: 'INVALID_PARAMS',
  INVALID_CHANGES: 'INVALID_CHANGES',
  INVALID_SERIALIZATION: 'INVALID_SERIALIZATION',
  UNSUPPORTED_VERSION: 'UNSUPPORTED_VERSION',
  INVALID_TRANSITION: 'INVALID_TRANSITION',
  DEPENDENCY_EXCLUDED: 'DEPENDENCY_EXCLUDED',
  DEPENDENCY_NOT_EXECUTED: 'DEPENDENCY_NOT_EXECUTED',
  STEP_ALREADY_EXECUTED: 'STEP_ALREADY_EXECUTED',
  INVALID_COMMAND: 'INVALID_COMMAND',
  UNKNOWN_COMMAND: 'UNKNOWN_COMMAND',
  INVALID_RECIPE: 'INVALID_RECIPE',
  INVALID_QUERY: 'INVALID_QUERY',
  INVALID_OPTIONS: 'INVALID_OPTIONS',
  UNKNOWN_INTENT: 'UNKNOWN_INTENT',
});

export class AiEditPlanError extends Error {
  constructor(code, message, detail = null) {
    super(message);
    this.name = 'AiEditPlanError';
    this.code = code;
    if (detail) this.detail = detail;
  }
}

const fail = (code, message, detail) => {
  throw new AiEditPlanError(code, message, detail);
};

const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isFiniteNumber = (value) =>
  typeof value === 'number' && Number.isFinite(value);

const isNonEmptyString = (value) =>
  typeof value === 'string' && value.trim() !== '';

const freeze = (value) => deepFreeze(value);

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (!Object.isFrozen(value)) {
    if (Array.isArray(value)) {
      for (const item of value) deepFreeze(item);
      Object.freeze(value);
    } else {
      for (const key of Object.keys(value)) deepFreeze(value[key]);
      Object.freeze(value);
    }
  }
  return value;
}

const NORMALIZED_STATES = new WeakSet();
function freezeState(state) {
  deepFreeze(state);
  NORMALIZED_STATES.add(state);
  return state;
}

const TYPE_ALIASES = Object.freeze({
  trim: 'trim',
  cut: 'trim',
  'clip.trim': 'trim',
  'clip trim': 'trim',
  'clip_trim': 'trim',
  'clip-trim': 'trim',
  '자르기': 'trim',
  '트림': 'trim',
  move: 'move',
  'clip.move': 'move',
  'clip move': 'move',
  '이동': 'move',
  'sound-align': 'sound-align',
  'sound_align': 'sound-align',
  'sound align': 'sound-align',
  soundalign: 'sound-align',
  'audio-align': 'sound-align',
  'audio_align': 'sound-align',
  'audio align': 'sound-align',
  '사운드 위치 정렬': 'sound-align',
  '사운드 정렬': 'sound-align',
  '사운드위치정렬': 'sound-align',
  subtitle: 'subtitle',
  sub: 'subtitle',
  caption: 'subtitle',
  captions: 'subtitle',
  '자막': 'subtitle',
  effect: 'effect',
  fx: 'effect',
  'clip.effect': 'effect',
  '효과': 'effect',
  '이펙트': 'effect',
});

export function normalizeEditPlanStepType(type) {
  if (!isNonEmptyString(type)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_STEP_TYPE, 'step type must be a non-empty string');
  }
  const key = type.trim().toLowerCase();
  const canonical = TYPE_ALIASES[key];
  if (!canonical) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_STEP_TYPE, `unknown step type: ${type}`, { type });
  }
  return canonical;
}

function normalizeJsonValue(value, path, code) {
  if (value === null) return null;
  const t = typeof value;
  if (t === 'string' || t === 'boolean') return value;
  if (t === 'number') {
    if (!Number.isFinite(value)) fail(code, `${path} must be a finite number`);
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item, i) => normalizeJsonValue(item, `${path}[${i}]`, code));
  }
  if (isPlainObject(value)) {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (item === undefined) fail(code, `${path}.${key} must be JSON-serializable`);
      out[key] = normalizeJsonValue(item, `${path}.${key}`, code);
    }
    return out;
  }
  fail(code, `${path} must be JSON-serializable`);
}

function defaultDescription(type, clipLabel) {
  switch (type) {
    case 'trim': return `${clipLabel} 자르기`;
    case 'move': return `${clipLabel} 이동`;
    case 'sound-align': return `${clipLabel} 사운드 위치 정렬`;
    case 'subtitle': return `${clipLabel} 자막`;
    case 'effect': return `${clipLabel} 효과 적용`;
    default: return `${clipLabel} ${AI_EDIT_PLAN_TYPE_LABELS[type] ?? type}`;
  }
}

function normalizeChanges(input) {
  if (input === undefined) return [];
  if (!Array.isArray(input)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_CHANGES, 'changes must be an array');
  }
  return input.map((change, i) => {
    if (!isPlainObject(change)) {
      fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_CHANGES, `changes[${i}] must be an object`);
    }
    const field = change.field ?? change.key;
    if (!isNonEmptyString(field)) {
      fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_CHANGES, `changes[${i}].field required`);
    }
    const label = change.label === undefined ? field : change.label;
    if (!isNonEmptyString(label)) {
      fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_CHANGES, `changes[${i}].label must be a non-empty string`);
    }
    const hasBefore =
      Object.prototype.hasOwnProperty.call(change, 'before') && change.before !== undefined;
    const hasAfter =
      Object.prototype.hasOwnProperty.call(change, 'after') && change.after !== undefined;
    if (!hasBefore && !hasAfter) {
      fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_CHANGES, `changes[${i}] must include before or after`);
    }
    return {
      field,
      label,
      before: hasBefore
        ? normalizeJsonValue(change.before, `changes[${i}].before`, AI_EDIT_PLAN_ERROR_CODES.INVALID_CHANGES)
        : null,
      after: hasAfter
        ? normalizeJsonValue(change.after, `changes[${i}].after`, AI_EDIT_PLAN_ERROR_CODES.INVALID_CHANGES)
        : null,
      hasBefore,
      hasAfter,
    };
  });
}

function normalizeDependsOn(input, id) {
  if (input === undefined) return [];
  if (!Array.isArray(input)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_DEPENDENCY, 'dependsOn must be an array');
  }
  const seen = new Set();
  const out = [];
  for (const dep of input) {
    if (!isNonEmptyString(dep)) {
      fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_DEPENDENCY, 'dependsOn entries must be non-empty strings');
    }
    if (dep === id) {
      fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_DEPENDENCY, `step ${id} cannot depend on itself`);
    }
    if (!seen.has(dep)) {
      seen.add(dep);
      out.push(dep);
    }
  }
  return out;
}

export function normalizeEditPlanStep(input, index = 0, options = {}) {
  const preserveStatus = options.preserveStatus === true;
  if (!isPlainObject(input)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_STEP, `steps[${index}] must be an object`);
  }
  const id = input.id;
  if (!isNonEmptyString(id)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_STEP, `steps[${index}].id must be a non-empty string`);
  }
  const type = normalizeEditPlanStepType(input.type);
  const clipId = input.clipId ?? input.targetClipId ?? input.clip_id;
  if (!isNonEmptyString(clipId)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_STEP, `steps[${index}].clipId must be a non-empty string`);
  }
  const rawClipLabel = input.clipLabel ?? input.clipName ?? clipId;
  if (!isNonEmptyString(rawClipLabel)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_STEP, `steps[${index}].clipLabel must be a non-empty string`);
  }
  const clipLabel = rawClipLabel;

  const rawDescription = input.description ?? input.label;
  if (rawDescription !== undefined && !isNonEmptyString(rawDescription)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_STEP, `steps[${index}].description must be a non-empty string`);
  }
  const description = rawDescription === undefined
    ? defaultDescription(type, clipLabel)
    : rawDescription.trim();

  let params = {};
  if (input.params !== undefined) {
    if (!isPlainObject(input.params)) {
      fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_PARAMS, `steps[${index}].params must be an object`);
    }
    params = normalizeJsonValue(input.params, `steps[${index}].params`, AI_EDIT_PLAN_ERROR_CODES.INVALID_PARAMS);
  }

  const changes = normalizeChanges(input.changes);
  const dependsOn = normalizeDependsOn(input.dependsOn, id);

  let status = 'pending';
  let exclusionReason = null;
  let excludedBy = null;
  let executedAt = null;
  let failedAt = null;
  let error = null;

  if (preserveStatus) {
    status = input.status === undefined ? 'pending' : input.status;
    if (!AI_EDIT_PLAN_STEP_STATUSES.includes(status)) {
      fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_STEP_STATUS, `steps[${index}].status invalid: ${status}`);
    }
    if (status === 'excluded') {
      exclusionReason = input.exclusionReason === undefined ? 'manual' : input.exclusionReason;
      if (exclusionReason !== 'manual' && exclusionReason !== 'dependency') {
        fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_STEP, `steps[${index}].exclusionReason invalid`);
      }
      if (exclusionReason === 'manual') {
        excludedBy = null;
      } else {
        excludedBy = input.excludedBy;
        if (!isNonEmptyString(excludedBy)) {
          fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_STEP, `steps[${index}].excludedBy required for dependency exclusion`);
        }
      }
    }
    if (status === 'executed') {
      const at = input.executedAt;
      if (at !== undefined && at !== null) {
        if (!isFiniteNumber(at)) {
          fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_STEP, `steps[${index}].executedAt must be a finite number`);
        }
        executedAt = at;
      }
    }
    if (status === 'failed') {
      const at = input.failedAt;
      if (at !== undefined && at !== null) {
        if (!isFiniteNumber(at)) {
          fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_STEP, `steps[${index}].failedAt must be a finite number`);
        }
        failedAt = at;
      }
      const err = input.error;
      if (err !== undefined && err !== null) {
        if (typeof err !== 'string') {
          fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_STEP, `steps[${index}].error must be a string or null`);
        }
        error = err;
      }
    }
  }

  return {
    id,
    order: index + 1,
    type,
    clipId,
    clipLabel,
    description,
    params,
    changes,
    dependsOn,
    status,
    exclusionReason,
    excludedBy,
    executedAt,
    failedAt,
    error,
  };
}

function validateDependencies(steps) {
  const byId = new Map();
  const indexById = new Map();
  steps.forEach((step, i) => {
    if (byId.has(step.id)) {
      fail(AI_EDIT_PLAN_ERROR_CODES.DUPLICATE_STEP_ID, `duplicate step id: ${step.id}`);
    }
    byId.set(step.id, step);
    indexById.set(step.id, i);
  });
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    for (const dep of step.dependsOn) {
      if (!byId.has(dep)) {
        fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_DEPENDENCY, `step ${step.id} depends on unknown step: ${dep}`);
      }
      const depIndex = indexById.get(dep);
      if (depIndex >= i) {
        fail(
          AI_EDIT_PLAN_ERROR_CODES.DEPENDENCY_ORDER,
          `step ${step.id} depends on ${dep}, which must appear earlier in execution order`,
        );
      }
    }
  }
  return byId;
}

function recomputeDependencyExclusions(steps) {
  const working = new Map();
  let changed = false;
  const nextSteps = steps.map((step) => {
    let next = step;
    if (step.status === 'executed' || step.status === 'failed') {
      next = step;
    } else if (step.status === 'excluded' && step.exclusionReason === 'manual') {
      if (step.excludedBy !== null) next = { ...step, excludedBy: null };
    } else {
      const excludedDep = step.dependsOn.find((id) => working.get(id).status === 'excluded');
      if (excludedDep) {
        if (
          step.status !== 'excluded' ||
          step.exclusionReason !== 'dependency' ||
          step.excludedBy !== excludedDep
        ) {
          next = {
            ...step,
            status: 'excluded',
            exclusionReason: 'dependency',
            excludedBy: excludedDep,
          };
        }
      } else if (step.status === 'excluded' && step.exclusionReason === 'dependency') {
        next = {
          ...step,
          status: 'pending',
          exclusionReason: null,
          excludedBy: null,
        };
      }
    }
    if (next !== step) changed = true;
    working.set(step.id, next);
    return next;
  });
  return { steps: changed ? nextSteps : steps, changed };
}

export function createEditPlan(input) {
  if (!isPlainObject(input)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_PLAN, 'plan input must be an object');
  }
  const planId = input.planId ?? input.id;
  if (!isNonEmptyString(planId)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_PLAN, 'planId must be a non-empty string');
  }
  const title = input.title === undefined ? planId : input.title;
  if (!isNonEmptyString(title)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_PLAN, 'title must be a non-empty string');
  }
  const source = input.source === undefined ? 'ai-recipe' : input.source;
  if (!isNonEmptyString(source)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_PLAN, 'source must be a non-empty string');
  }
  const createdAt = input.createdAt === undefined ? 0 : input.createdAt;
  if (!isFiniteNumber(createdAt)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_PLAN, 'createdAt must be a finite number');
  }
  if (!Array.isArray(input.steps)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_PLAN, 'steps must be an array');
  }
  const steps = input.steps.map((step, i) => normalizeEditPlanStep(step, i));
  validateDependencies(steps);
  const rec = recomputeDependencyExclusions(steps);
  return freezeState({
    version: AI_EDIT_PLAN_VERSION,
    kind: AI_EDIT_PLAN_KIND,
    planId,
    title,
    source,
    createdAt,
    revision: 0,
    steps: rec.steps,
  });
}

function normalizePlanState(raw) {
  if (isPlainObject(raw) && NORMALIZED_STATES.has(raw)) return raw;
  if (!isPlainObject(raw)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_PLAN, 'plan state must be an object');
  }
  if (raw.version !== AI_EDIT_PLAN_VERSION) {
    fail(AI_EDIT_PLAN_ERROR_CODES.UNSUPPORTED_VERSION, `unsupported plan version: ${raw.version}`);
  }
  if (raw.kind !== AI_EDIT_PLAN_KIND) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_PLAN, `invalid plan kind: ${raw.kind}`);
  }
  const planId = raw.planId ?? raw.id;
  if (!isNonEmptyString(planId)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_PLAN, 'planId must be a non-empty string');
  }
  const title = raw.title === undefined ? planId : raw.title;
  if (!isNonEmptyString(title)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_PLAN, 'title must be a non-empty string');
  }
  const source = raw.source === undefined ? 'ai-recipe' : raw.source;
  if (!isNonEmptyString(source)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_PLAN, 'source must be a non-empty string');
  }
  const createdAt = raw.createdAt === undefined ? 0 : raw.createdAt;
  if (!isFiniteNumber(createdAt)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_PLAN, 'createdAt must be a finite number');
  }
  const revision = raw.revision === undefined ? 0 : raw.revision;
  if (!Number.isInteger(revision) || revision < 0) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_PLAN, 'revision must be a non-negative integer');
  }
  if (!Array.isArray(raw.steps)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_PLAN, 'steps must be an array');
  }
  const steps = raw.steps.map((step, i) =>
    normalizeEditPlanStep(step, i, { preserveStatus: true }));
  validateDependencies(steps);
  const rec = recomputeDependencyExclusions(steps);
  return freezeState({
    version: AI_EDIT_PLAN_VERSION,
    kind: AI_EDIT_PLAN_KIND,
    planId,
    title,
    source,
    createdAt,
    revision,
    steps: rec.steps,
  });
}

function nextPlan(plan, steps) {
  return freezeState({
    ...plan,
    revision: plan.revision + 1,
    steps,
  });
}

function findStepIndex(plan, stepId) {
  if (!isNonEmptyString(stepId)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.UNKNOWN_STEP, 'stepId must be a non-empty string');
  }
  const index = plan.steps.findIndex((step) => step.id === stepId);
  if (index < 0) {
    fail(AI_EDIT_PLAN_ERROR_CODES.UNKNOWN_STEP, `unknown step: ${stepId}`, { stepId });
  }
  return index;
}

export function getEditPlanStep(plan, stepId) {
  const s = normalizePlanState(plan);
  return s.steps[findStepIndex(s, stepId)];
}

export function approveEditPlanStep(plan, stepId) {
  const s = normalizePlanState(plan);
  const index = findStepIndex(s, stepId);
  const step = s.steps[index];
  if (step.status === 'executed') {
    fail(AI_EDIT_PLAN_ERROR_CODES.STEP_ALREADY_EXECUTED, `step already executed: ${step.id}`, { stepId: step.id });
  }
  if (step.status === 'approved') return s;
  const byId = new Map(s.steps.map((item) => [item.id, item]));
  const excludedDep = step.dependsOn.find((id) => byId.get(id).status === 'excluded');
  if (excludedDep) {
    fail(
      AI_EDIT_PLAN_ERROR_CODES.DEPENDENCY_EXCLUDED,
      `step ${step.id} depends on excluded step ${excludedDep}`,
      { stepId: step.id, dependencyId: excludedDep },
    );
  }
  const updated = {
    ...step,
    status: 'approved',
    exclusionReason: null,
    excludedBy: null,
    failedAt: null,
    error: null,
  };
  const steps = s.steps.slice();
  steps[index] = updated;
  const rec = recomputeDependencyExclusions(steps);
  return nextPlan(s, rec.steps);
}

export function excludeEditPlanStep(plan, stepId) {
  const s = normalizePlanState(plan);
  const index = findStepIndex(s, stepId);
  const step = s.steps[index];
  if (step.status === 'executed') {
    fail(AI_EDIT_PLAN_ERROR_CODES.STEP_ALREADY_EXECUTED, `step already executed: ${step.id}`, { stepId: step.id });
  }
  if (step.status === 'excluded' && step.exclusionReason === 'manual') return s;
  const updated = {
    ...step,
    status: 'excluded',
    exclusionReason: 'manual',
    excludedBy: null,
    failedAt: null,
    error: null,
  };
  const steps = s.steps.slice();
  steps[index] = updated;
  const rec = recomputeDependencyExclusions(steps);
  return nextPlan(s, rec.steps);
}

export function resetEditPlanStep(plan, stepId) {
  const s = normalizePlanState(plan);
  const index = findStepIndex(s, stepId);
  const step = s.steps[index];
  if (step.status === 'executed') {
    fail(AI_EDIT_PLAN_ERROR_CODES.STEP_ALREADY_EXECUTED, `step already executed: ${step.id}`, { stepId: step.id });
  }
  if (
    step.status === 'pending' &&
    step.exclusionReason === null &&
    step.failedAt === null &&
    step.error === null
  ) {
    return s;
  }
  const updated = {
    ...step,
    status: 'pending',
    exclusionReason: null,
    excludedBy: null,
    failedAt: null,
    error: null,
  };
  const steps = s.steps.slice();
  steps[index] = updated;
  const rec = recomputeDependencyExclusions(steps);
  return nextPlan(s, rec.steps);
}

export function approveAllEditPlanSteps(plan) {
  const s = normalizePlanState(plan);
  let changed = false;
  const steps = s.steps.map((step) => {
    if (step.status === 'executed') return step;
    if (
      step.status === 'approved' &&
      step.exclusionReason === null &&
      step.excludedBy === null &&
      step.failedAt === null &&
      step.error === null
    ) {
      return step;
    }
    changed = true;
    return {
      ...step,
      status: 'approved',
      exclusionReason: null,
      excludedBy: null,
      failedAt: null,
      error: null,
    };
  });
  if (!changed) return s;
  const rec = recomputeDependencyExclusions(steps);
  return nextPlan(s, rec.steps);
}

export function excludeAllEditPlanSteps(plan) {
  const s = normalizePlanState(plan);
  let changed = false;
  const steps = s.steps.map((step) => {
    if (step.status === 'executed') return step;
    if (
      step.status === 'excluded' &&
      step.exclusionReason === 'manual' &&
      step.excludedBy === null &&
      step.failedAt === null &&
      step.error === null
    ) {
      return step;
    }
    changed = true;
    return {
      ...step,
      status: 'excluded',
      exclusionReason: 'manual',
      excludedBy: null,
      failedAt: null,
      error: null,
    };
  });
  if (!changed) return s;
  const rec = recomputeDependencyExclusions(steps);
  return nextPlan(s, rec.steps);
}

function assertOptions(options) {
  if (!isPlainObject(options)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_OPTIONS, 'options must be an object');
  }
}

export function markEditPlanStepExecuted(plan, stepId, options = {}) {
  assertOptions(options);
  const at = options.at;
  if (at !== undefined && !isFiniteNumber(at)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_OPTIONS, 'options.at must be a finite number');
  }
  const s = normalizePlanState(plan);
  const index = findStepIndex(s, stepId);
  const step = s.steps[index];
  if (step.status === 'executed') return s;
  if (step.status !== 'approved') {
    fail(
      AI_EDIT_PLAN_ERROR_CODES.INVALID_TRANSITION,
      `step ${step.id} must be approved before executed (current: ${step.status})`,
      { stepId: step.id, status: step.status },
    );
  }
  const byId = new Map(s.steps.map((item) => [item.id, item]));
  const pendingDeps = step.dependsOn.filter((id) => byId.get(id).status !== 'executed');
  if (pendingDeps.length > 0) {
    fail(
      AI_EDIT_PLAN_ERROR_CODES.DEPENDENCY_NOT_EXECUTED,
      `step ${step.id} has unexecuted dependencies: ${pendingDeps.join(', ')}`,
      { stepId: step.id, dependencyIds: pendingDeps },
    );
  }
  const updated = {
    ...step,
    status: 'executed',
    executedAt: at === undefined ? null : at,
    exclusionReason: null,
    excludedBy: null,
    failedAt: null,
    error: null,
  };
  const steps = s.steps.slice();
  steps[index] = updated;
  return nextPlan(s, steps);
}

export function markEditPlanStepFailed(plan, stepId, options = {}) {
  assertOptions(options);
  const at = options.at;
  if (at !== undefined && !isFiniteNumber(at)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_OPTIONS, 'options.at must be a finite number');
  }
  let error = null;
  if (options.error !== undefined && options.error !== null) {
    if (!isNonEmptyString(options.error)) {
      fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_OPTIONS, 'options.error must be a non-empty string');
    }
    error = options.error.trim();
  }
  const s = normalizePlanState(plan);
  const index = findStepIndex(s, stepId);
  const step = s.steps[index];
  if (step.status === 'failed') return s;
  if (step.status !== 'approved') {
    fail(
      AI_EDIT_PLAN_ERROR_CODES.INVALID_TRANSITION,
      `step ${step.id} must be approved before failed (current: ${step.status})`,
      { stepId: step.id, status: step.status },
    );
  }
  const updated = {
    ...step,
    status: 'failed',
    failedAt: at === undefined ? null : at,
    error,
    executedAt: null,
    exclusionReason: null,
    excludedBy: null,
  };
  const steps = s.steps.slice();
  steps[index] = updated;
  return nextPlan(s, steps);
}

export function retryFailedEditPlanStep(plan, stepId) {
  const s = normalizePlanState(plan);
  const index = findStepIndex(s, stepId);
  const step = s.steps[index];
  if (step.status !== 'failed') {
    fail(
      AI_EDIT_PLAN_ERROR_CODES.INVALID_TRANSITION,
      `step ${step.id} is not failed (current: ${step.status})`,
      { stepId: step.id, status: step.status },
    );
  }
  const byId = new Map(s.steps.map((item) => [item.id, item]));
  const excludedDep = step.dependsOn.find((id) => byId.get(id).status === 'excluded');
  if (excludedDep) {
    fail(
      AI_EDIT_PLAN_ERROR_CODES.DEPENDENCY_EXCLUDED,
      `step ${step.id} depends on excluded step ${excludedDep}`,
      { stepId: step.id, dependencyId: excludedDep },
    );
  }
  const updated = {
    ...step,
    status: 'approved',
    failedAt: null,
    error: null,
  };
  const steps = s.steps.slice();
  steps[index] = updated;
  const rec = recomputeDependencyExclusions(steps);
  return nextPlan(s, rec.steps);
}

export function getExecutableEditPlanSteps(plan) {
  const s = normalizePlanState(plan);
  const byId = new Map(s.steps.map((step) => [step.id, step]));
  const executable = s.steps.filter((step) => {
    if (step.status !== 'approved') return false;
    return step.dependsOn.every((id) => {
      const depStatus = byId.get(id).status;
      return depStatus === 'approved' || depStatus === 'executed';
    });
  });
  return freeze(executable);
}

export function getExecutableEditPlanStepIds(plan) {
  return freeze(getExecutableEditPlanSteps(plan).map((step) => step.id));
}

function buildStepDecision(s, step, byId) {
  const excludedDependencies = step.dependsOn.filter((id) => byId.get(id).status === 'excluded');
  const unexecutedDependencies = step.dependsOn.filter((id) => byId.get(id).status !== 'executed');
  const executable =
    step.status === 'approved' &&
    step.dependsOn.every((id) => {
      const depStatus = byId.get(id).status;
      return depStatus === 'approved' || depStatus === 'executed';
    });
  const executed = step.status === 'executed';
  const canApprove =
    !executed && step.status !== 'approved' && excludedDependencies.length === 0;
  const canExclude =
    !executed && !(step.status === 'excluded' && step.exclusionReason === 'manual');
  const canReset =
    !executed &&
    !(
      step.status === 'pending' &&
      step.exclusionReason === null &&
      step.failedAt === null &&
      step.error === null
    );
  const canExecute = executable;
  const canRetry = step.status === 'failed' && excludedDependencies.length === 0;
  const canMarkFailed = step.status === 'approved';

  let reason = null;
  if (executed) reason = AI_EDIT_PLAN_ERROR_CODES.STEP_ALREADY_EXECUTED;
  else if (step.status === 'excluded' && step.exclusionReason === 'manual') reason = 'MANUALLY_EXCLUDED';
  else if (excludedDependencies.length > 0) reason = AI_EDIT_PLAN_ERROR_CODES.DEPENDENCY_EXCLUDED;
  else if (step.status === 'approved') reason = 'ALREADY_APPROVED';
  else if (step.status === 'failed') reason = 'FAILED';

  return {
    stepId: step.id,
    status: step.status,
    canApprove,
    canExclude,
    canReset,
    canExecute,
    canRetry,
    canMarkFailed,
    executable,
    excludedDependencies,
    unexecutedDependencies,
    dependencyStates: step.dependsOn.map((id) => ({ id, status: byId.get(id).status })),
    reason,
  };
}

export function evaluateEditPlanStep(plan, stepId) {
  const s = normalizePlanState(plan);
  const index = findStepIndex(s, stepId);
  const byId = new Map(s.steps.map((step) => [step.id, step]));
  const decision = buildStepDecision(s, s.steps[index], byId);
  return freeze({ planId: s.planId, ...decision });
}

function buildSummary(s, executableIds) {
  const counts = { pending: 0, approved: 0, excluded: 0, executed: 0, failed: 0 };
  for (const step of s.steps) counts[step.status] += 1;
  return {
    total: s.steps.length,
    pending: counts.pending,
    approved: counts.approved,
    excluded: counts.excluded,
    executed: counts.executed,
    failed: counts.failed,
    executable: executableIds.length,
    canExecute: executableIds.length > 0,
    isComplete: s.steps.length > 0 && counts.executed === s.steps.length,
    allApproved:
      s.steps.length > 0 &&
      s.steps.every((step) => step.status === 'approved' || step.status === 'executed'),
    allExcluded:
      s.steps.length > 0 &&
      s.steps.every((step) => step.status === 'excluded' || step.status === 'executed'),
  };
}

function formatChangeValue(value) {
  if (typeof value === 'string') return value;
  if (value === null) return 'null';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

function buildExpectedChange(step) {
  const changeFields = step.changes.map((change) => {
    let text;
    if (change.hasBefore && change.hasAfter) {
      text = `${change.label}: ${formatChangeValue(change.before)} → ${formatChangeValue(change.after)}`;
    } else if (change.hasAfter) {
      text = `${change.label}: ${formatChangeValue(change.after)}`;
    } else {
      text = `${change.label}: ${formatChangeValue(change.before)}`;
    }
    return {
      field: change.field,
      label: change.label,
      before: change.before,
      after: change.after,
      hasBefore: change.hasBefore,
      hasAfter: change.hasAfter,
      text,
    };
  });
  const paramFields = Object.entries(step.params).map(([key, value]) => ({
    field: key,
    label: key,
    before: null,
    after: value,
    hasBefore: false,
    hasAfter: true,
    text: `${key}: ${formatChangeValue(value)}`,
  }));
  const fields = changeFields.length > 0 ? changeFields : paramFields;
  return {
    summary:
      fields.length > 0
        ? fields.map((field) => field.text).join(', ')
        : step.description,
    fields,
  };
}

function buildStepView(s, step, byId, executableIdSet) {
  const decision = buildStepDecision(s, step, byId);
  const expectedChange = buildExpectedChange(step);
  return {
    id: step.id,
    order: step.order,
    type: step.type,
    typeLabel: AI_EDIT_PLAN_TYPE_LABELS[step.type],
    icon: AI_EDIT_PLAN_TYPE_ICONS[step.type],
    status: step.status,
    statusLabel: AI_EDIT_PLAN_STATUS_LABELS[step.status],
    statusIcon: AI_EDIT_PLAN_STATUS_ICONS[step.status],
    description: step.description,
    targetClip: { id: step.clipId, label: step.clipLabel },
    targetClipId: step.clipId,
    expectedChange,
    params: step.params,
    dependsOn: step.dependsOn,
    dependencyStates: decision.dependencyStates,
    excludedReason: step.exclusionReason,
    excludedBy: step.excludedBy,
    executedAt: step.executedAt,
    failedAt: step.failedAt,
    error: step.error,
    canApprove: decision.canApprove,
    canExclude: decision.canExclude,
    canReset: decision.canReset,
    canExecute: decision.canExecute,
    canRetry: decision.canRetry,
    executable: executableIdSet.has(step.id),
    reason: decision.reason,
  };
}

export function buildEditPlanView(plan) {
  const s = normalizePlanState(plan);
  const byId = new Map(s.steps.map((step) => [step.id, step]));
  const executableIds = getExecutableEditPlanStepIds(s);
  const executableIdSet = new Set(executableIds);
  const steps = s.steps.map((step) => buildStepView(s, step, byId, executableIdSet));
  return freeze({
    version: AI_EDIT_PLAN_VERSION,
    kind: AI_EDIT_PLAN_VIEW_KIND,
    operationId: AI_EDIT_PLAN_OPERATION_ID,
    planId: s.planId,
    title: s.title,
    source: s.source,
    createdAt: s.createdAt,
    revision: s.revision,
    summary: buildSummary(s, executableIds),
    executableStepIds: executableIds,
    steps,
  });
}

export function getEditPlanStepView(plan, stepId) {
  const view = buildEditPlanView(plan);
  const index = view.steps.findIndex((step) => step.id === stepId);
  if (index < 0) {
    fail(AI_EDIT_PLAN_ERROR_CODES.UNKNOWN_STEP, `unknown step: ${stepId}`, { stepId });
  }
  return view.steps[index];
}

export function evaluateEditPlanApproval(plan) {
  const s = normalizePlanState(plan);
  const byId = new Map(s.steps.map((step) => [step.id, step]));
  const executableIds = getExecutableEditPlanStepIds(s);
  const steps = s.steps.map((step) => ({
    planId: s.planId,
    ...buildStepDecision(s, step, byId),
  }));
  return freeze({
    version: AI_EDIT_PLAN_VERSION,
    kind: AI_EDIT_PLAN_APPROVAL_KIND,
    operationId: AI_EDIT_PLAN_OPERATION_ID,
    planId: s.planId,
    summary: buildSummary(s, executableIds),
    executableStepIds: executableIds,
    steps,
  });
}

export function queryEditPlan(plan, query = {}) {
  const s = normalizePlanState(plan);
  if (!isPlainObject(query)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_QUERY, 'query must be an object');
  }
  const filter = {
    stepId: null,
    status: null,
    type: null,
    clipId: null,
    executableOnly: false,
  };
  if (query.stepId !== undefined) {
    if (!isNonEmptyString(query.stepId)) {
      fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_QUERY, 'query.stepId must be a non-empty string');
    }
    findStepIndex(s, query.stepId);
    filter.stepId = query.stepId;
  }
  if (query.status !== undefined) {
    if (!AI_EDIT_PLAN_STEP_STATUSES.includes(query.status)) {
      fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_QUERY, `query.status invalid: ${query.status}`);
    }
    filter.status = query.status;
  }
  if (query.type !== undefined) {
    try {
      filter.type = normalizeEditPlanStepType(query.type);
    } catch (error) {
      fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_QUERY, `query.type invalid: ${query.type}`);
    }
  }
  if (query.clipId !== undefined) {
    if (!isNonEmptyString(query.clipId)) {
      fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_QUERY, 'query.clipId must be a non-empty string');
    }
    filter.clipId = query.clipId;
  }
  if (query.executableOnly !== undefined) {
    if (typeof query.executableOnly !== 'boolean') {
      fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_QUERY, 'query.executableOnly must be a boolean');
    }
    filter.executableOnly = query.executableOnly;
  }

  const view = buildEditPlanView(s);
  let steps = view.steps;
  if (filter.stepId !== null) steps = steps.filter((step) => step.id === filter.stepId);
  if (filter.status !== null) steps = steps.filter((step) => step.status === filter.status);
  if (filter.type !== null) steps = steps.filter((step) => step.type === filter.type);
  if (filter.clipId !== null) steps = steps.filter((step) => step.targetClipId === filter.clipId);
  if (filter.executableOnly) steps = steps.filter((step) => step.executable);

  return freeze({
    version: AI_EDIT_PLAN_VERSION,
    kind: AI_EDIT_PLAN_QUERY_KIND,
    operationId: AI_EDIT_PLAN_OPERATION_ID,
    planId: s.planId,
    title: s.title,
    source: s.source,
    filter,
    summary: view.summary,
    executableStepIds: view.executableStepIds,
    steps,
  });
}

export function createEditPlanCheckpointRequest(plan, options = {}) {
  assertOptions(options);
  const s = normalizePlanState(plan);
  const now = options.now === undefined ? s.createdAt : options.now;
  if (!isFiniteNumber(now)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_OPTIONS, 'options.now must be a finite number');
  }
  const kind = options.kind === undefined ? HISTORY_DEFAULT_KIND : options.kind;
  if (!isNonEmptyString(kind)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_OPTIONS, 'options.kind must be a non-empty string');
  }
  const label = options.label === undefined
    ? `AI 편집 계획 체크포인트: ${s.title}`
    : options.label;
  if (!isNonEmptyString(label)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_OPTIONS, 'options.label must be a non-empty string');
  }
  const stepIds = getExecutableEditPlanStepIds(s);
  const historyCommand = {
    label,
    kind,
    meta: {
      aiEditPlanId: s.planId,
      title: s.title,
      source: s.source,
      checkpoint: true,
      stepIds: [...stepIds],
      stepCount: stepIds.length,
    },
  };
  // 기존 history-panel 명령 검증기를 그대로 통과시켜 호환성을 보장한다.
  pushCommand(createHistoryState({ limit: 1 }), historyCommand, { now });

  return freeze({
    version: AI_EDIT_PLAN_VERSION,
    kind: AI_EDIT_PLAN_CHECKPOINT_KIND,
    type: AI_EDIT_PLAN_CHECKPOINT_ACTION_TYPE,
    operationId: AI_EDIT_PLAN_OPERATION_ID,
    planId: s.planId,
    title: s.title,
    source: s.source,
    label,
    requestedAt: now,
    stepIds,
    stepCount: stepIds.length,
    historyCommand,
  });
}

export function serializeEditPlan(plan) {
  const s = normalizePlanState(plan);
  return JSON.stringify(s);
}

export function deserializeEditPlan(input) {
  let raw = input;
  if (typeof input === 'string') {
    try {
      raw = JSON.parse(input);
    } catch {
      fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_SERIALIZATION, 'invalid plan JSON');
    }
  } else if (!isPlainObject(input)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_SERIALIZATION, 'plan JSON must be a string or object');
  }
  return normalizePlanState(raw);
}

export function executeEditPlanCommand(plan, command) {
  const s = normalizePlanState(plan);
  if (!isPlainObject(command)) {
    return freeze({
      ok: false,
      status: 'blocked',
      state: s,
      result: null,
      reason: AI_EDIT_PLAN_ERROR_CODES.INVALID_COMMAND,
      error: 'command must be an object',
    });
  }
  const type = command.type ?? command.op ?? command.action;
  const stepId = command.stepId ?? command.id;
  const ok = (state, result = null) => freeze({
    ok: true,
    status: 'ok',
    state,
    result,
    reason: null,
    error: null,
  });
  const blocked = (reason, error) => freeze({
    ok: false,
    status: 'blocked',
    state: s,
    result: null,
    reason,
    error,
  });

  if (!isNonEmptyString(type)) {
    return blocked(AI_EDIT_PLAN_ERROR_CODES.INVALID_COMMAND, 'command.type required');
  }

  try {
    switch (type) {
      case 'approve':
      case 'approveStep':
      case 'step.approve':
        return ok(approveEditPlanStep(s, stepId));
      case 'exclude':
      case 'excludeStep':
      case 'step.exclude':
        return ok(excludeEditPlanStep(s, stepId));
      case 'reset':
      case 'resetStep':
      case 'step.reset':
        return ok(resetEditPlanStep(s, stepId));
      case 'approveAll':
      case 'approveAllSteps':
        return ok(approveAllEditPlanSteps(s));
      case 'excludeAll':
      case 'excludeAllSteps':
        return ok(excludeAllEditPlanSteps(s));
      case 'markExecuted':
      case 'executed':
        return ok(markEditPlanStepExecuted(s, stepId, { at: command.at }));
      case 'markFailed':
      case 'failed':
        return ok(markEditPlanStepFailed(s, stepId, { at: command.at, error: command.error }));
      case 'retry':
      case 'retryStep':
      case 'step.retry':
        return ok(retryFailedEditPlanStep(s, stepId));
      case 'query': {
        const queryArg = isPlainObject(command.query)
          ? command.query
          : {
              ...(command.stepId !== undefined ? { stepId: command.stepId } : {}),
              ...(command.status !== undefined ? { status: command.status } : {}),
              ...(command.stepType !== undefined
                ? { type: command.stepType }
                : command.filterType !== undefined
                  ? { type: command.filterType }
                  : {}),
              ...(command.clipId !== undefined ? { clipId: command.clipId } : {}),
              ...(command.executableOnly !== undefined
                ? { executableOnly: command.executableOnly }
                : {}),
            };
        return ok(s, queryEditPlan(s, queryArg));
      }
      case 'view':
        return ok(s, buildEditPlanView(s));
      case 'evaluate':
      case 'approval':
        return ok(s, evaluateEditPlanApproval(s));
      case 'execution':
      case 'executable':
        return ok(s, getExecutableEditPlanSteps(s));
      case 'checkpoint':
      case 'checkpointRequest':
        return ok(
          s,
          createEditPlanCheckpointRequest(s, {
            now: command.now,
            label: command.label,
            kind: command.kind,
          }),
        );
      case 'serialize':
        return ok(s, serializeEditPlan(s));
      case 'deserialize': {
        const next = deserializeEditPlan(command.json ?? command.text ?? command.payload);
        return ok(next, { planId: next.planId, revision: next.revision });
      }
      default:
        return blocked(
          AI_EDIT_PLAN_ERROR_CODES.UNKNOWN_COMMAND,
          `unknown command type: ${type}`,
        );
    }
  } catch (error) {
    if (error instanceof AiEditPlanError) {
      return blocked(error.code, error.message);
    }
    throw error;
  }
}

export function runEditPlanRecipe(plan, recipe) {
  const base = normalizePlanState(plan);
  let parsed = recipe;
  if (typeof recipe === 'string') {
    try {
      parsed = JSON.parse(recipe);
    } catch {
      return freeze({
        ok: false,
        status: 'blocked',
        state: base,
        reason: AI_EDIT_PLAN_ERROR_CODES.INVALID_RECIPE,
        error: 'invalid recipe JSON',
        results: freeze([]),
        failedStepIndex: null,
      });
    }
  }
  let commands;
  if (Array.isArray(parsed)) commands = parsed;
  else if (isPlainObject(parsed) && Array.isArray(parsed.commands)) commands = parsed.commands;
  else if (isPlainObject(parsed) && Array.isArray(parsed.steps)) commands = parsed.steps;
  else {
    return freeze({
      ok: false,
      status: 'blocked',
      state: base,
      reason: AI_EDIT_PLAN_ERROR_CODES.INVALID_RECIPE,
      error: 'recipe must be an array, { commands }, or { steps }',
      results: freeze([]),
      failedStepIndex: null,
    });
  }

  let current = base;
  const results = [];
  for (let i = 0; i < commands.length; i += 1) {
    const item = commands[i];
    const optional = isPlainObject(item) && item.optional === true;
    const command =
      isPlainObject(item) && isPlainObject(item.command) ? item.command : item;
    const res = executeEditPlanCommand(current, command);
    results.push(res);
    current = res.state;
    if (!res.ok && !optional) {
      return freeze({
        ok: false,
        status: 'blocked',
        state: current,
        reason: res.reason,
        error: res.error,
        results,
        failedStepIndex: i,
      });
    }
  }
  return freeze({
    ok: true,
    status: 'ok',
    state: current,
    reason: null,
    error: null,
    results,
    failedStepIndex: null,
  });
}

export const AI_EDIT_PLAN_API = freeze({
  version: AI_EDIT_PLAN_VERSION,
  operationId: AI_EDIT_PLAN_OPERATION_ID,
  kinds: freeze({
    plan: AI_EDIT_PLAN_KIND,
    view: AI_EDIT_PLAN_VIEW_KIND,
    query: AI_EDIT_PLAN_QUERY_KIND,
    approval: AI_EDIT_PLAN_APPROVAL_KIND,
    checkpoint: AI_EDIT_PLAN_CHECKPOINT_KIND,
  }),
  intents: freeze({
    create: { input: ['planId|id', 'title?', 'source?', 'createdAt?', 'steps'], output: 'plan' },
    query: { input: ['plan', 'query?'], output: 'queryView' },
    view: { input: ['plan'], output: 'view' },
    approve: { input: ['plan', 'stepId'], output: 'plan' },
    exclude: { input: ['plan', 'stepId'], output: 'plan' },
    reset: { input: ['plan', 'stepId'], output: 'plan' },
    approveAll: { input: ['plan'], output: 'plan' },
    excludeAll: { input: ['plan'], output: 'plan' },
    markExecuted: { input: ['plan', 'stepId', 'at?'], output: 'plan' },
    markFailed: { input: ['plan', 'stepId', 'at?', 'error?'], output: 'plan' },
    retry: { input: ['plan', 'stepId'], output: 'plan' },
    execution: { input: ['plan'], output: 'step[]' },
    evaluate: { input: ['plan'], output: 'approval' },
    checkpoint: { input: ['plan', 'now?', 'label?', 'kind?'], output: 'action' },
    serialize: { input: ['plan'], output: 'json' },
    deserialize: { input: ['json|text'], output: 'plan' },
    command: { input: ['plan', 'command'], output: 'commandResult' },
    recipe: { input: ['plan', 'recipe'], output: 'recipeResult' },
  }),
});

export function runEditPlanIntent(intent, payload = {}) {
  if (!isNonEmptyString(intent)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.UNKNOWN_INTENT, 'intent must be a non-empty string');
  }
  if (!isPlainObject(payload)) {
    fail(AI_EDIT_PLAN_ERROR_CODES.INVALID_COMMAND, 'payload must be an object');
  }
  const plan = payload.plan ?? payload.state;
  const stepId = payload.stepId ?? payload.id;
  switch (intent) {
    case 'create':
      return createEditPlan(payload);
    case 'query':
      return queryEditPlan(plan, payload.query ?? {});
    case 'view':
      return buildEditPlanView(plan);
    case 'approve':
      return approveEditPlanStep(plan, stepId);
    case 'exclude':
      return excludeEditPlanStep(plan, stepId);
    case 'reset':
      return resetEditPlanStep(plan, stepId);
    case 'approveAll':
      return approveAllEditPlanSteps(plan);
    case 'excludeAll':
      return excludeAllEditPlanSteps(plan);
    case 'markExecuted':
      return markEditPlanStepExecuted(plan, stepId, { at: payload.at });
    case 'markFailed':
      return markEditPlanStepFailed(plan, stepId, { at: payload.at, error: payload.error });
    case 'retry':
      return retryFailedEditPlanStep(plan, stepId);
    case 'execution':
      return getExecutableEditPlanSteps(plan);
    case 'evaluate':
      return evaluateEditPlanApproval(plan);
    case 'checkpoint':
      return createEditPlanCheckpointRequest(plan, {
        now: payload.now,
        label: payload.label,
        kind: payload.kind,
      });
    case 'serialize':
      return serializeEditPlan(plan);
    case 'deserialize':
      return deserializeEditPlan(payload.json ?? payload.text);
    case 'command':
      return executeEditPlanCommand(plan, payload.command ?? payload);
    case 'recipe':
      return runEditPlanRecipe(plan, payload.recipe ?? payload);
    default:
      fail(AI_EDIT_PLAN_ERROR_CODES.UNKNOWN_INTENT, `unknown intent: ${intent}`, { intent });
  }
}

export default {
  createEditPlan,
  normalizeEditPlanStepType,
  normalizeEditPlanStep,
  getEditPlanStep,
  approveEditPlanStep,
  excludeEditPlanStep,
  resetEditPlanStep,
  approveAllEditPlanSteps,
  excludeAllEditPlanSteps,
  markEditPlanStepExecuted,
  markEditPlanStepFailed,
  retryFailedEditPlanStep,
  getExecutableEditPlanSteps,
  getExecutableEditPlanStepIds,
  evaluateEditPlanStep,
  evaluateEditPlanApproval,
  buildEditPlanView,
  getEditPlanStepView,
  queryEditPlan,
  createEditPlanCheckpointRequest,
  serializeEditPlan,
  deserializeEditPlan,
  executeEditPlanCommand,
  runEditPlanRecipe,
  runEditPlanIntent,
};
