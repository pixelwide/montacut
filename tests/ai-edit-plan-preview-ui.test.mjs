import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_KIND as HISTORY_DEFAULT_KIND,
  createHistoryState,
  pushCommand,
} from '../src/modules/history-panel.mjs';

import {
  AI_EDIT_PLAN_VERSION,
  AI_EDIT_PLAN_KIND,
  AI_EDIT_PLAN_VIEW_KIND,
  AI_EDIT_PLAN_QUERY_KIND,
  AI_EDIT_PLAN_APPROVAL_KIND,
  AI_EDIT_PLAN_CHECKPOINT_KIND,
  AI_EDIT_PLAN_CHECKPOINT_ACTION_TYPE,
  AI_EDIT_PLAN_OPERATION_ID,
  AI_EDIT_PLAN_STEP_STATUSES,
  AI_EDIT_PLAN_STEP_TYPES,
  AI_EDIT_PLAN_TYPE_LABELS,
  AI_EDIT_PLAN_TYPE_ICONS,
  AI_EDIT_PLAN_STATUS_LABELS,
  AI_EDIT_PLAN_STATUS_ICONS,
  AI_EDIT_PLAN_EXCLUSION_REASONS,
  AI_EDIT_PLAN_ERROR_CODES,
  AI_EDIT_PLAN_API,
  AiEditPlanError,
  normalizeEditPlanStepType,
  normalizeEditPlanStep,
  createEditPlan,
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
} from '../src/modules/ai-edit-plan-preview-ui.mjs';

function step(id, overrides = {}) {
  return {
    id,
    type: 'trim',
    clipId: 'clip-a',
    params: { start: 10, end: 40 },
    ...overrides,
  };
}

function basePlan(overrides = {}) {
  return createEditPlan({
    planId: 'plan-1',
    title: '쇼츠 자동 편집',
    source: 'ai-recipe',
    createdAt: 1000,
    steps: [
      step('trim-1', {
        description: '오프닝 불필요 구간 제거',
        changes: [{ field: 'duration', label: '길이', before: 120, after: 90 }],
      }),
      step('move-1', {
        type: 'move',
        clipId: 'clip-b',
        clipLabel: '인터뷰 B',
        params: { start: 0 },
        changes: [{ field: 'start', label: '시작', before: 200, after: 0 }],
        dependsOn: ['trim-1'],
      }),
      step('align-1', {
        type: 'sound-align',
        clipId: 'audio-1',
        params: { offset: 12 },
        dependsOn: ['move-1'],
      }),
      step('sub-1', {
        type: 'subtitle',
        clipId: 'clip-a',
        params: { text: '안녕하세요', start: 0, end: 30 },
      }),
      step('fx-1', {
        type: 'effect',
        clipId: 'clip-b',
        params: { preset: 'warm' },
      }),
    ],
    ...overrides,
  });
}

function expectError(fn, code) {
  assert.throws(fn, (err) => err instanceof AiEditPlanError && err.code === code);
}

test('constants, labels, icons, and API metadata are consistent', () => {
  assert.equal(AI_EDIT_PLAN_VERSION, 1);
  assert.equal(AI_EDIT_PLAN_KIND, 'ai-edit-plan');
  assert.equal(AI_EDIT_PLAN_VIEW_KIND, 'ai-edit-plan-view');
  assert.equal(AI_EDIT_PLAN_QUERY_KIND, 'ai-edit-plan-query');
  assert.equal(AI_EDIT_PLAN_APPROVAL_KIND, 'ai-edit-plan-approval');
  assert.equal(AI_EDIT_PLAN_CHECKPOINT_KIND, 'ai-edit-plan-checkpoint-request');
  assert.equal(AI_EDIT_PLAN_CHECKPOINT_ACTION_TYPE, 'history.checkpoint');
  assert.equal(AI_EDIT_PLAN_OPERATION_ID, 'montacut.ai.editPlan');
  assert.deepEqual(AI_EDIT_PLAN_STEP_STATUSES, ['pending', 'approved', 'excluded', 'executed', 'failed']);
  assert.deepEqual(AI_EDIT_PLAN_STEP_TYPES, ['trim', 'move', 'sound-align', 'subtitle', 'effect']);
  for (const type of AI_EDIT_PLAN_STEP_TYPES) {
    assert.ok(AI_EDIT_PLAN_TYPE_LABELS[type]);
    assert.ok(AI_EDIT_PLAN_TYPE_ICONS[type]);
  }
  for (const status of AI_EDIT_PLAN_STEP_STATUSES) {
    assert.ok(AI_EDIT_PLAN_STATUS_LABELS[status]);
    assert.ok(AI_EDIT_PLAN_STATUS_ICONS[status]);
  }
  assert.deepEqual(AI_EDIT_PLAN_EXCLUSION_REASONS, { MANUAL: 'manual', DEPENDENCY: 'dependency' });
  assert.equal(AI_EDIT_PLAN_API.version, 1);
  assert.equal(AI_EDIT_PLAN_API.operationId, AI_EDIT_PLAN_OPERATION_ID);
  assert.ok(AI_EDIT_PLAN_API.intents.approve);
  assert.ok(AI_EDIT_PLAN_API.intents.checkpoint);
});

test('step type aliases normalize to canonical types', () => {
  assert.equal(normalizeEditPlanStepType('자르기'), 'trim');
  assert.equal(normalizeEditPlanStepType('cut'), 'trim');
  assert.equal(normalizeEditPlanStepType('이동'), 'move');
  assert.equal(normalizeEditPlanStepType('사운드 위치 정렬'), 'sound-align');
  assert.equal(normalizeEditPlanStepType('audio-align'), 'sound-align');
  assert.equal(normalizeEditPlanStepType('자막'), 'subtitle');
  assert.equal(normalizeEditPlanStepType('효과'), 'effect');
  expectError(() => normalizeEditPlanStepType('unknown'), AI_EDIT_PLAN_ERROR_CODES.INVALID_STEP_TYPE);
  expectError(() => normalizeEditPlanStepType(''), AI_EDIT_PLAN_ERROR_CODES.INVALID_STEP_TYPE);
});

test('createEditPlan normalizes steps, defaults, descriptions, and freezes state', () => {
  const plan = basePlan();
  assert.equal(plan.version, 1);
  assert.equal(plan.kind, AI_EDIT_PLAN_KIND);
  assert.equal(plan.planId, 'plan-1');
  assert.equal(plan.title, '쇼츠 자동 편집');
  assert.equal(plan.source, 'ai-recipe');
  assert.equal(plan.createdAt, 1000);
  assert.equal(plan.revision, 0);
  assert.deepEqual(plan.steps.map((s) => s.order), [1, 2, 3, 4, 5]);
  assert.deepEqual(plan.steps.map((s) => s.status), ['pending', 'pending', 'pending', 'pending', 'pending']);
  assert.equal(plan.steps[0].description, '오프닝 불필요 구간 제거');
  assert.equal(plan.steps[1].clipLabel, '인터뷰 B');
  assert.equal(plan.steps[2].description, 'audio-1 사운드 위치 정렬');
  assert.deepEqual(plan.steps[1].dependsOn, ['trim-1']);
  assert.equal(Object.isFrozen(plan), true);
  assert.equal(Object.isFrozen(plan.steps), true);
  assert.equal(Object.isFrozen(plan.steps[0]), true);
  assert.equal(Object.isFrozen(plan.steps[0].params), true);
  assert.equal(Object.isFrozen(plan.steps[0].changes[0]), true);
});

test('createEditPlan supports id alias and default title/source/createdAt', () => {
  const plan = createEditPlan({ id: 'p-default', steps: [] });
  assert.equal(plan.planId, 'p-default');
  assert.equal(plan.title, 'p-default');
  assert.equal(plan.source, 'ai-recipe');
  assert.equal(plan.createdAt, 0);
  assert.deepEqual(plan.steps, []);
});

test('createEditPlan validates plan/step inputs and JSON-safe params/changes', () => {
  expectError(() => createEditPlan(null), AI_EDIT_PLAN_ERROR_CODES.INVALID_PLAN);
  expectError(() => createEditPlan({ steps: [] }), AI_EDIT_PLAN_ERROR_CODES.INVALID_PLAN);
  expectError(() => createEditPlan({ planId: 'p' }), AI_EDIT_PLAN_ERROR_CODES.INVALID_PLAN);
  expectError(() => createEditPlan({ planId: 'p', createdAt: NaN, steps: [] }), AI_EDIT_PLAN_ERROR_CODES.INVALID_PLAN);
  expectError(
    () => createEditPlan({ planId: 'p', steps: [step('a'), step('a')] }),
    AI_EDIT_PLAN_ERROR_CODES.DUPLICATE_STEP_ID,
  );
  expectError(
    () => createEditPlan({ planId: 'p', steps: [step('a', { type: 'nope' })] }),
    AI_EDIT_PLAN_ERROR_CODES.INVALID_STEP_TYPE,
  );
  expectError(
    () => createEditPlan({ planId: 'p', steps: [step('a', { clipId: '' })] }),
    AI_EDIT_PLAN_ERROR_CODES.INVALID_STEP,
  );
  expectError(
    () => createEditPlan({ planId: 'p', steps: [step('a', { params: { x: NaN } })] }),
    AI_EDIT_PLAN_ERROR_CODES.INVALID_PARAMS,
  );
  expectError(
    () => createEditPlan({ planId: 'p', steps: [step('a', { params: { fn: () => 1 } })] }),
    AI_EDIT_PLAN_ERROR_CODES.INVALID_PARAMS,
  );
  expectError(
    () => createEditPlan({ planId: 'p', steps: [step('a', { changes: [{ field: 'x' }] })] }),
    AI_EDIT_PLAN_ERROR_CODES.INVALID_CHANGES,
  );
  expectError(
    () => createEditPlan({ planId: 'p', steps: [step('a', { dependsOn: ['a'] })] }),
    AI_EDIT_PLAN_ERROR_CODES.INVALID_DEPENDENCY,
  );
  expectError(
    () => createEditPlan({ planId: 'p', steps: [step('a', { dependsOn: ['missing'] })] }),
    AI_EDIT_PLAN_ERROR_CODES.INVALID_DEPENDENCY,
  );
  expectError(
    () => createEditPlan({
      planId: 'p',
      steps: [step('a', { dependsOn: ['b'] }), step('b')],
    }),
    AI_EDIT_PLAN_ERROR_CODES.DEPENDENCY_ORDER,
  );
});

test('step normalization supports legacy aliases and explicit description/label', () => {
  const normalized = normalizeEditPlanStep({
    id: 's1',
    type: '사운드 정렬',
    targetClipId: 'clip-z',
    label: '사운드 맞추기',
    params: { offset: 5 },
  }, 2);
  assert.equal(normalized.order, 3);
  assert.equal(normalized.type, 'sound-align');
  assert.equal(normalized.clipId, 'clip-z');
  assert.equal(normalized.clipLabel, 'clip-z');
  assert.equal(normalized.description, '사운드 맞추기');
  assert.equal(normalized.status, 'pending');
});

test('per-step approve/exclude transitions are immutable and idempotent', () => {
  const plan = basePlan();
  const approved = approveEditPlanStep(plan, 'fx-1');
  assert.notEqual(approved, plan);
  assert.equal(approved.revision, 1);
  assert.equal(getEditPlanStep(approved, 'fx-1').status, 'approved');
  assert.equal(approveEditPlanStep(approved, 'fx-1'), approved);

  const excluded = excludeEditPlanStep(approved, 'sub-1');
  assert.equal(getEditPlanStep(excluded, 'sub-1').status, 'excluded');
  assert.equal(getEditPlanStep(excluded, 'sub-1').exclusionReason, 'manual');
  assert.equal(excludeEditPlanStep(excluded, 'sub-1'), excluded);

  const reset = resetEditPlanStep(excluded, 'sub-1');
  assert.equal(getEditPlanStep(reset, 'sub-1').status, 'pending');
  assert.equal(resetEditPlanStep(reset, 'sub-1'), reset);

  expectError(() => approveEditPlanStep(plan, 'missing'), AI_EDIT_PLAN_ERROR_CODES.UNKNOWN_STEP);
  expectError(() => excludeEditPlanStep(plan, ''), AI_EDIT_PLAN_ERROR_CODES.UNKNOWN_STEP);
});

test('dependency exclusion auto-excludes downstream and restores pending on re-approve', () => {
  const plan = basePlan();
  let next = excludeEditPlanStep(plan, 'trim-1');
  assert.equal(getEditPlanStep(next, 'trim-1').status, 'excluded');
  assert.equal(getEditPlanStep(next, 'trim-1').exclusionReason, 'manual');
  assert.equal(getEditPlanStep(next, 'move-1').status, 'excluded');
  assert.equal(getEditPlanStep(next, 'move-1').exclusionReason, 'dependency');
  assert.equal(getEditPlanStep(next, 'move-1').excludedBy, 'trim-1');
  assert.equal(getEditPlanStep(next, 'align-1').status, 'excluded');
  assert.equal(getEditPlanStep(next, 'align-1').exclusionReason, 'dependency');
  assert.equal(getEditPlanStep(next, 'align-1').excludedBy, 'move-1');
  assert.equal(getEditPlanStep(next, 'sub-1').status, 'pending');

  expectError(
    () => approveEditPlanStep(next, 'move-1'),
    AI_EDIT_PLAN_ERROR_CODES.DEPENDENCY_EXCLUDED,
  );

  next = approveEditPlanStep(next, 'trim-1');
  assert.equal(getEditPlanStep(next, 'trim-1').status, 'approved');
  assert.equal(getEditPlanStep(next, 'move-1').status, 'pending');
  assert.equal(getEditPlanStep(next, 'move-1').exclusionReason, null);
  assert.equal(getEditPlanStep(next, 'align-1').status, 'pending');
  assert.equal(getEditPlanStep(next, 'align-1').exclusionReason, null);
});

test('manual exclusion of a dependent survives dependency restore', () => {
  let plan = basePlan();
  plan = excludeEditPlanStep(plan, 'sub-1');
  plan = excludeEditPlanStep(plan, 'trim-1');
  plan = approveEditPlanStep(plan, 'trim-1');
  assert.equal(getEditPlanStep(plan, 'sub-1').status, 'excluded');
  assert.equal(getEditPlanStep(plan, 'sub-1').exclusionReason, 'manual');
  assert.equal(getEditPlanStep(plan, 'move-1').status, 'pending');
});

test('approveAll and excludeAll operate on non-executed steps and preserve references', () => {
  const plan = basePlan();
  const allApproved = approveAllEditPlanSteps(plan);
  assert.deepEqual(allApproved.steps.map((s) => s.status), ['approved', 'approved', 'approved', 'approved', 'approved']);
  assert.equal(approveAllEditPlanSteps(allApproved), allApproved);

  const allExcluded = excludeAllEditPlanSteps(allApproved);
  assert.deepEqual(allExcluded.steps.map((s) => s.status), ['excluded', 'excluded', 'excluded', 'excluded', 'excluded']);
  assert.ok(allExcluded.steps.every((s) => s.exclusionReason === 'manual'));
  assert.equal(excludeAllEditPlanSteps(allExcluded), allExcluded);

  let executed = markEditPlanStepExecuted(allApproved, 'trim-1', { at: 1100 });
  const afterExcludeAll = excludeAllEditPlanSteps(executed);
  assert.equal(getEditPlanStep(afterExcludeAll, 'trim-1').status, 'executed');
  assert.equal(getEditPlanStep(afterExcludeAll, 'move-1').status, 'excluded');

  const afterApproveAll = approveAllEditPlanSteps(afterExcludeAll);
  assert.equal(getEditPlanStep(afterApproveAll, 'trim-1').status, 'executed');
  assert.equal(getEditPlanStep(afterApproveAll, 'move-1').status, 'approved');
});

test('getExecutableEditPlanSteps returns only approved steps in execution order', () => {
  let plan = basePlan();
  plan = approveEditPlanStep(plan, 'fx-1');
  plan = approveEditPlanStep(plan, 'sub-1');
  plan = approveEditPlanStep(plan, 'align-1');
  // align-1 depends on move-1 which is still pending, so it is not executable yet.
  assert.deepEqual(getExecutableEditPlanSteps(plan).map((s) => s.id), ['sub-1', 'fx-1']);
  assert.deepEqual(getExecutableEditPlanStepIds(plan), ['sub-1', 'fx-1']);

  plan = approveAllEditPlanSteps(plan);
  assert.deepEqual(
    getExecutableEditPlanSteps(plan).map((s) => s.id),
    ['trim-1', 'move-1', 'align-1', 'sub-1', 'fx-1'],
  );

  plan = excludeEditPlanStep(plan, 'trim-1');
  assert.deepEqual(getExecutableEditPlanStepIds(plan), ['sub-1', 'fx-1']);
  assert.equal(Object.isFrozen(getExecutableEditPlanSteps(plan)), true);
});

test('execution lifecycle enforces dependency execution and failure/retry', () => {
  let plan = approveAllEditPlanSteps(basePlan());
  expectError(
    () => markEditPlanStepExecuted(plan, 'move-1', { at: 1200 }),
    AI_EDIT_PLAN_ERROR_CODES.DEPENDENCY_NOT_EXECUTED,
  );
  expectError(
    () => markEditPlanStepExecuted(basePlan(), 'trim-1', { at: 1200 }),
    AI_EDIT_PLAN_ERROR_CODES.INVALID_TRANSITION,
  );

  plan = markEditPlanStepExecuted(plan, 'trim-1', { at: 1200 });
  assert.equal(getEditPlanStep(plan, 'trim-1').status, 'executed');
  assert.equal(getEditPlanStep(plan, 'trim-1').executedAt, 1200);
  assert.equal(markEditPlanStepExecuted(plan, 'trim-1'), plan);
  expectError(
    () => excludeEditPlanStep(plan, 'trim-1'),
    AI_EDIT_PLAN_ERROR_CODES.STEP_ALREADY_EXECUTED,
  );
  expectError(
    () => resetEditPlanStep(plan, 'trim-1'),
    AI_EDIT_PLAN_ERROR_CODES.STEP_ALREADY_EXECUTED,
  );

  const failed = markEditPlanStepFailed(plan, 'move-1', { at: 1300, error: 'render timeout' });
  assert.equal(getEditPlanStep(failed, 'move-1').status, 'failed');
  assert.equal(getEditPlanStep(failed, 'move-1').failedAt, 1300);
  assert.equal(getEditPlanStep(failed, 'move-1').error, 'render timeout');
  assert.equal(markEditPlanStepFailed(failed, 'move-1'), failed);
  expectError(
    () => markEditPlanStepExecuted(failed, 'move-1'),
    AI_EDIT_PLAN_ERROR_CODES.INVALID_TRANSITION,
  );
  // align-1 depends on failed move-1, so it is not executable until retry/execution.
  assert.equal(getExecutableEditPlanStepIds(failed).includes('align-1'), false);

  const retried = retryFailedEditPlanStep(failed, 'move-1');
  assert.equal(getEditPlanStep(retried, 'move-1').status, 'approved');
  assert.equal(getEditPlanStep(retried, 'move-1').error, null);
  expectError(
    () => retryFailedEditPlanStep(retried, 'move-1'),
    AI_EDIT_PLAN_ERROR_CODES.INVALID_TRANSITION,
  );
});

test('approveStep clears failed state and resetStep returns failed to pending', () => {
  let plan = approveAllEditPlanSteps(basePlan());
  const failed = markEditPlanStepFailed(plan, 'fx-1', { error: 'boom' });
  const approvedAgain = approveEditPlanStep(failed, 'fx-1');
  assert.equal(getEditPlanStep(approvedAgain, 'fx-1').status, 'approved');
  assert.equal(getEditPlanStep(approvedAgain, 'fx-1').error, null);

  const reset = resetEditPlanStep(failed, 'fx-1');
  assert.equal(getEditPlanStep(reset, 'fx-1').status, 'pending');
  assert.equal(getEditPlanStep(reset, 'fx-1').error, null);
  assert.equal(getEditPlanStep(reset, 'fx-1').failedAt, null);
});

test('buildEditPlanView composes description, target clip, and expected change summary', () => {
  const plan = basePlan();
  const view = buildEditPlanView(plan);
  assert.equal(view.version, 1);
  assert.equal(view.kind, AI_EDIT_PLAN_VIEW_KIND);
  assert.equal(view.planId, 'plan-1');
  assert.equal(view.revision, 0);
  assert.deepEqual(view.summary, {
    total: 5,
    pending: 5,
    approved: 0,
    excluded: 0,
    executed: 0,
    failed: 0,
    executable: 0,
    canExecute: false,
    isComplete: false,
    allApproved: false,
    allExcluded: false,
  });
  assert.deepEqual(view.executableStepIds, []);
  const first = view.steps[0];
  assert.equal(first.id, 'trim-1');
  assert.equal(first.order, 1);
  assert.equal(first.type, 'trim');
  assert.equal(first.typeLabel, '자르기');
  assert.equal(first.icon, 'scissors');
  assert.equal(first.status, 'pending');
  assert.equal(first.statusLabel, '대기');
  assert.equal(first.statusIcon, 'circle');
  assert.equal(first.description, '오프닝 불필요 구간 제거');
  assert.deepEqual(first.targetClip, { id: 'clip-a', label: 'clip-a' });
  assert.equal(first.expectedChange.summary, '길이: 120 → 90');
  assert.deepEqual(first.expectedChange.fields[0], {
    field: 'duration',
    label: '길이',
    before: 120,
    after: 90,
    hasBefore: true,
    hasAfter: true,
    text: '길이: 120 → 90',
  });
  const align = view.steps[2];
  assert.equal(align.expectedChange.summary, 'offset: 12');
  assert.deepEqual(align.targetClip, { id: 'audio-1', label: 'audio-1' });
  assert.deepEqual(align.dependencyStates, [{ id: 'move-1', status: 'pending' }]);
  assert.equal(align.canApprove, true);
  assert.equal(align.canExecute, false);
  assert.equal(Object.isFrozen(view), true);
  assert.equal(Object.isFrozen(view.steps[0].expectedChange), true);
  assert.equal(getEditPlanStepView(plan, 'sub-1').description, 'clip-a 자막');
  expectError(() => getEditPlanStepView(plan, 'missing'), AI_EDIT_PLAN_ERROR_CODES.UNKNOWN_STEP);
});

test('view reflects approved/excluded/failed states and decisions', () => {
  let plan = approveAllEditPlanSteps(basePlan());
  plan = markEditPlanStepExecuted(plan, 'trim-1', { at: 100 });
  plan = markEditPlanStepFailed(plan, 'move-1', { at: 200, error: 'fail' });
  plan = excludeEditPlanStep(plan, 'fx-1');
  const view = buildEditPlanView(plan);
  assert.deepEqual(view.summary, {
    total: 5,
    pending: 0,
    approved: 2,
    excluded: 1,
    executed: 1,
    failed: 1,
    executable: 1,
    canExecute: true,
    isComplete: false,
    allApproved: false,
    allExcluded: false,
  });
  // align-1 depends on failed move-1; sub-1 and align? align not executable, sub-1 executable
  assert.deepEqual(view.executableStepIds, ['sub-1']);
  const fx = view.steps[4];
  assert.equal(fx.status, 'excluded');
  assert.equal(fx.statusLabel, '제외');
  assert.equal(fx.excludedReason, 'manual');
  assert.equal(fx.canApprove, true);
  assert.equal(fx.canExclude, false);
  const move = view.steps[1];
  assert.equal(move.status, 'failed');
  assert.equal(move.statusLabel, '실패');
  assert.equal(move.error, 'fail');
  assert.equal(move.canRetry, true);
  assert.equal(move.canApprove, true);
});

test('evaluateEditPlanStep and evaluateEditPlanApproval expose approval decisions', () => {
  let plan = approveAllEditPlanSteps(basePlan());
  plan = excludeEditPlanStep(plan, 'trim-1');
  const decision = evaluateEditPlanStep(plan, 'move-1');
  assert.equal(decision.planId, 'plan-1');
  assert.equal(decision.status, 'excluded');
  assert.equal(decision.canApprove, false);
  assert.equal(decision.canExclude, true);
  assert.deepEqual(decision.excludedDependencies, ['trim-1']);
  assert.equal(decision.reason, AI_EDIT_PLAN_ERROR_CODES.DEPENDENCY_EXCLUDED);
  assert.equal(Object.isFrozen(decision), true);

  const approval = evaluateEditPlanApproval(plan);
  assert.equal(approval.kind, AI_EDIT_PLAN_APPROVAL_KIND);
  assert.equal(approval.planId, 'plan-1');
  assert.equal(approval.steps.length, 5);
  assert.equal(approval.steps[0].canApprove, true);
  assert.equal(approval.steps[1].canApprove, false);
  assert.deepEqual(approval.executableStepIds, ['sub-1', 'fx-1']);
  expectError(() => evaluateEditPlanStep(plan, 'missing'), AI_EDIT_PLAN_ERROR_CODES.UNKNOWN_STEP);
});

test('queryEditPlan filters by status/type/clip/step/executableOnly', () => {
  let plan = approveAllEditPlanSteps(basePlan());
  plan = excludeEditPlanStep(plan, 'fx-1');
  const all = queryEditPlan(plan);
  assert.equal(all.kind, AI_EDIT_PLAN_QUERY_KIND);
  assert.equal(all.steps.length, 5);
  assert.equal(all.summary.approved, 4);
  assert.equal(all.summary.excluded, 1);
  assert.deepEqual(all.filter, {
    stepId: null,
    status: null,
    type: null,
    clipId: null,
    executableOnly: false,
  });

  assert.deepEqual(queryEditPlan(plan, { status: 'excluded' }).steps.map((s) => s.id), ['fx-1']);
  assert.deepEqual(queryEditPlan(plan, { type: '사운드 정렬' }).steps.map((s) => s.id), ['align-1']);
  assert.deepEqual(queryEditPlan(plan, { clipId: 'clip-b' }).steps.map((s) => s.id), ['move-1', 'fx-1']);
  assert.deepEqual(queryEditPlan(plan, { stepId: 'sub-1' }).steps.map((s) => s.id), ['sub-1']);
  assert.deepEqual(
    queryEditPlan(plan, { executableOnly: true }).steps.map((s) => s.id),
    ['trim-1', 'move-1', 'align-1', 'sub-1'],
  );
  expectError(() => queryEditPlan(plan, { status: 'bogus' }), AI_EDIT_PLAN_ERROR_CODES.INVALID_QUERY);
  expectError(() => queryEditPlan(plan, { stepId: 'missing' }), AI_EDIT_PLAN_ERROR_CODES.UNKNOWN_STEP);
  expectError(() => queryEditPlan(plan, { executableOnly: 'yes' }), AI_EDIT_PLAN_ERROR_CODES.INVALID_QUERY);
  expectError(() => queryEditPlan(plan, null), AI_EDIT_PLAN_ERROR_CODES.INVALID_QUERY);
});

test('checkpoint request action is compatible with history-panel pushCommand', () => {
  let plan = approveEditPlanStep(basePlan(), 'sub-1');
  plan = approveEditPlanStep(plan, 'fx-1');
  const action = createEditPlanCheckpointRequest(plan, { now: 5555 });
  assert.equal(action.version, 1);
  assert.equal(action.kind, AI_EDIT_PLAN_CHECKPOINT_KIND);
  assert.equal(action.type, AI_EDIT_PLAN_CHECKPOINT_ACTION_TYPE);
  assert.equal(action.operationId, AI_EDIT_PLAN_OPERATION_ID);
  assert.equal(action.planId, 'plan-1');
  assert.equal(action.requestedAt, 5555);
  assert.deepEqual(action.stepIds, ['sub-1', 'fx-1']);
  assert.equal(action.stepCount, 2);
  assert.equal(action.label, 'AI 편집 계획 체크포인트: 쇼츠 자동 편집');
  assert.equal(action.historyCommand.kind, HISTORY_DEFAULT_KIND);
  assert.equal(action.historyCommand.label, action.label);
  assert.deepEqual(action.historyCommand.meta.stepIds, ['sub-1', 'fx-1']);
  assert.equal(action.historyCommand.meta.checkpoint, true);
  assert.equal(Object.isFrozen(action), true);

  // 기존 history-panel 순수 검증 경로에 그대로 넣을 수 있다.
  const history = createHistoryState({ limit: 10 });
  const pushed = pushCommand(history, action.historyCommand, { now: action.requestedAt });
  assert.equal(pushed.changed, true);
  assert.equal(pushed.entry.kind, HISTORY_DEFAULT_KIND);
  assert.equal(pushed.entry.label, action.label);
  assert.equal(pushed.entry.meta.aiEditPlanId, 'plan-1');

  const custom = createEditPlanCheckpointRequest(basePlan(), {
    now: 777,
    label: '커스텀 지점',
    kind: 'edit',
  });
  assert.equal(custom.label, '커스텀 지점');
  assert.equal(custom.requestedAt, 777);
  assert.equal(custom.stepCount, 0);
  assert.deepEqual(custom.stepIds, []);

  expectError(
    () => createEditPlanCheckpointRequest(plan, { now: NaN }),
    AI_EDIT_PLAN_ERROR_CODES.INVALID_OPTIONS,
  );
  expectError(
    () => createEditPlanCheckpointRequest(plan, null),
    AI_EDIT_PLAN_ERROR_CODES.INVALID_OPTIONS,
  );
});

test('serialize/deserialize round-trips all statuses and preserves frozen state', () => {
  let plan = approveAllEditPlanSteps(basePlan());
  plan = markEditPlanStepExecuted(plan, 'trim-1', { at: 1100 });
  plan = markEditPlanStepFailed(plan, 'move-1', { at: 1200, error: 'network' });
  plan = excludeEditPlanStep(plan, 'sub-1');
  // fx-1 has no dependency on sub-1, stays approved.
  const json = serializeEditPlan(plan);
  const restored = deserializeEditPlan(json);
  assert.deepEqual(restored, plan);
  assert.equal(Object.isFrozen(restored), true);
  assert.equal(Object.isFrozen(restored.steps[0]), true);
  assert.equal(serializeEditPlan(restored), json);

  const fromObject = deserializeEditPlan(JSON.parse(json));
  assert.deepEqual(fromObject, plan);

  expectError(() => deserializeEditPlan('{bad'), AI_EDIT_PLAN_ERROR_CODES.INVALID_SERIALIZATION);
  expectError(() => deserializeEditPlan(123), AI_EDIT_PLAN_ERROR_CODES.INVALID_SERIALIZATION);
  expectError(
    () => deserializeEditPlan(JSON.stringify({ version: 99, kind: AI_EDIT_PLAN_KIND })),
    AI_EDIT_PLAN_ERROR_CODES.UNSUPPORTED_VERSION,
  );
  expectError(
    () => deserializeEditPlan(JSON.stringify({ version: 1, kind: 'other', planId: 'p', steps: [] })),
    AI_EDIT_PLAN_ERROR_CODES.INVALID_PLAN,
  );
});

test('deserialize repairs dependency-inconsistent approval state deterministically', () => {
  const plan = basePlan();
  const raw = JSON.parse(serializeEditPlan(plan));
  raw.steps[0].status = 'excluded';
  raw.steps[0].exclusionReason = 'manual';
  raw.steps[1].status = 'approved';
  raw.steps[1].exclusionReason = null;
  raw.steps[1].excludedBy = null;
  const restored = deserializeEditPlan(JSON.stringify(raw));
  assert.equal(restored.steps[0].status, 'excluded');
  assert.equal(restored.steps[1].status, 'excluded');
  assert.equal(restored.steps[1].exclusionReason, 'dependency');
  assert.equal(restored.steps[1].excludedBy, 'trim-1');
});

test('executeEditPlanCommand drives state changes and read-only queries', () => {
  const plan = basePlan();
  const res = executeEditPlanCommand(plan, { type: 'approveAll' });
  assert.equal(res.ok, true);
  assert.equal(res.status, 'ok');
  assert.equal(res.state.revision, 1);
  assert.deepEqual(res.state.steps.map((s) => s.status), ['approved', 'approved', 'approved', 'approved', 'approved']);

  const exec = executeEditPlanCommand(res.state, { type: 'markExecuted', stepId: 'trim-1', at: 10 });
  assert.equal(exec.ok, true);
  assert.equal(getEditPlanStep(exec.state, 'trim-1').status, 'executed');

  const view = executeEditPlanCommand(exec.state, { type: 'view' });
  assert.equal(view.ok, true);
  assert.equal(view.state, exec.state);
  assert.equal(view.result.kind, AI_EDIT_PLAN_VIEW_KIND);

  const query = executeEditPlanCommand(exec.state, { type: 'query', status: 'approved' });
  assert.equal(query.ok, true);
  assert.equal(query.result.steps.length, 4);
  const queryByType = executeEditPlanCommand(exec.state, {
    type: 'query',
    query: { type: 'move' },
  });
  assert.equal(queryByType.ok, true);
  assert.deepEqual(queryByType.result.steps.map((s) => s.id), ['move-1']);

  const evalRes = executeEditPlanCommand(exec.state, { type: 'evaluate' });
  assert.equal(evalRes.ok, true);
  assert.equal(evalRes.result.kind, AI_EDIT_PLAN_APPROVAL_KIND);

  const execution = executeEditPlanCommand(exec.state, { type: 'execution' });
  assert.equal(execution.ok, true);
  assert.deepEqual(execution.result.map((s) => s.id), ['move-1', 'align-1', 'sub-1', 'fx-1']);

  const checkpoint = executeEditPlanCommand(exec.state, { type: 'checkpoint', now: 999 });
  assert.equal(checkpoint.ok, true);
  assert.equal(checkpoint.result.type, AI_EDIT_PLAN_CHECKPOINT_ACTION_TYPE);
  assert.equal(checkpoint.result.requestedAt, 999);

  const serialized = executeEditPlanCommand(exec.state, { type: 'serialize' });
  assert.equal(serialized.ok, true);
  assert.equal(typeof serialized.result, 'string');

  const deserialized = executeEditPlanCommand(exec.state, { type: 'deserialize', json: serialized.result });
  assert.equal(deserialized.ok, true);
  assert.deepEqual(deserialized.state, exec.state);

  const unknown = executeEditPlanCommand(exec.state, { type: 'bogus' });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.reason, AI_EDIT_PLAN_ERROR_CODES.UNKNOWN_COMMAND);
  assert.equal(unknown.state, exec.state);

  const blocked = executeEditPlanCommand(exec.state, { type: 'approve', stepId: 'missing' });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, AI_EDIT_PLAN_ERROR_CODES.UNKNOWN_STEP);
  assert.equal(blocked.state, exec.state);

  const invalid = executeEditPlanCommand(exec.state, null);
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, AI_EDIT_PLAN_ERROR_CODES.INVALID_COMMAND);
});

test('runEditPlanRecipe applies sequential commands, optional skips, and stops on failure', () => {
  const plan = basePlan();
  const recipe = {
    commands: [
      { type: 'approve', stepId: 'trim-1' },
      { type: 'approve', stepId: 'move-1' },
      { type: 'exclude', stepId: 'fx-1' },
      { type: 'approve', stepId: 'missing', optional: true },
      { type: 'approve', stepId: 'sub-1' },
    ],
  };
  const result = runEditPlanRecipe(plan, recipe);
  assert.equal(result.ok, true);
  assert.equal(result.status, 'ok');
  assert.equal(result.failedStepIndex, null);
  assert.equal(result.results.length, 5);
  assert.equal(result.results[3].ok, false);
  assert.equal(getEditPlanStep(result.state, 'trim-1').status, 'approved');
  assert.equal(getEditPlanStep(result.state, 'move-1').status, 'approved');
  assert.equal(getEditPlanStep(result.state, 'fx-1').status, 'excluded');
  assert.equal(getEditPlanStep(result.state, 'sub-1').status, 'approved');

  const jsonRecipe = JSON.stringify([{ type: 'exclude', stepId: 'trim-1' }]);
  const jsonResult = runEditPlanRecipe(plan, jsonRecipe);
  assert.equal(jsonResult.ok, true);
  assert.equal(getEditPlanStep(jsonResult.state, 'trim-1').status, 'excluded');
  assert.equal(getEditPlanStep(jsonResult.state, 'move-1').status, 'excluded');

  const stopped = runEditPlanRecipe(plan, [
    { type: 'approve', stepId: 'trim-1' },
    { type: 'approve', stepId: 'missing' },
    { type: 'approve', stepId: 'fx-1' },
  ]);
  assert.equal(stopped.ok, false);
  assert.equal(stopped.reason, AI_EDIT_PLAN_ERROR_CODES.UNKNOWN_STEP);
  assert.equal(stopped.failedStepIndex, 1);
  assert.equal(getEditPlanStep(stopped.state, 'fx-1').status, 'pending');

  const badJson = runEditPlanRecipe(plan, '{bad');
  assert.equal(badJson.ok, false);
  assert.equal(badJson.reason, AI_EDIT_PLAN_ERROR_CODES.INVALID_RECIPE);
  const badShape = runEditPlanRecipe(plan, 123);
  assert.equal(badShape.ok, false);
  assert.equal(badShape.reason, AI_EDIT_PLAN_ERROR_CODES.INVALID_RECIPE);
});

test('runEditPlanIntent exposes the same pure AI/MCP boundary', () => {
  const plan = runEditPlanIntent('create', {
    planId: 'intent-plan',
    steps: [step('a'), step('b', { dependsOn: ['a'] })],
  });
  assert.equal(plan.planId, 'intent-plan');
  const approved = runEditPlanIntent('approveAll', { plan });
  assert.deepEqual(approved.steps.map((s) => s.status), ['approved', 'approved']);
  const excluded = runEditPlanIntent('exclude', { plan: approved, stepId: 'a' });
  assert.equal(getEditPlanStep(excluded, 'b').status, 'excluded');
  const view = runEditPlanIntent('view', { plan: excluded });
  assert.equal(view.summary.excluded, 2);
  const query = runEditPlanIntent('query', { plan: excluded, query: { status: 'excluded' } });
  assert.equal(query.steps.length, 2);
  const execution = runEditPlanIntent('execution', { plan: approved });
  assert.deepEqual(execution.map((s) => s.id), ['a', 'b']);
  const evaluated = runEditPlanIntent('evaluate', { plan: excluded });
  assert.equal(evaluated.kind, AI_EDIT_PLAN_APPROVAL_KIND);
  const checkpoint = runEditPlanIntent('checkpoint', { plan: approved, now: 42 });
  assert.deepEqual(checkpoint.stepIds, ['a', 'b']);
  assert.equal(checkpoint.requestedAt, 42);
  const json = runEditPlanIntent('serialize', { plan: approved });
  const restored = runEditPlanIntent('deserialize', { json });
  assert.deepEqual(restored, approved);
  const cmd = runEditPlanIntent('command', { plan: approved, command: { type: 'markExecuted', stepId: 'a', at: 1 } });
  assert.equal(cmd.ok, true);
  const recipe = runEditPlanIntent('recipe', {
    plan: approved,
    recipe: [{ type: 'exclude', stepId: 'a' }],
  });
  assert.equal(recipe.ok, true);
  expectError(() => runEditPlanIntent('bogus', { plan }), AI_EDIT_PLAN_ERROR_CODES.UNKNOWN_INTENT);
  expectError(() => runEditPlanIntent('', { plan }), AI_EDIT_PLAN_ERROR_CODES.UNKNOWN_INTENT);
});
