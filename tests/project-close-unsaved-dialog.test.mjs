import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLOSE_PHASES,
  CLOSE_CHOICES,
  CLOSE_VERDICTS,
  CLOSE_INTENTS,
  CLOSE_ACTIVE_WORK,
  CLOSE_DIALOG_VARIANTS,
  CLOSE_ICONS,
  CLOSE_MESSAGE_KEYS,
  CLOSE_ERROR_CODES,
  createProjectCloseState,
  evaluateCloseRequest,
  requestProjectClose,
  resolveCloseInterrupt,
  applyCloseChoice,
  completeProjectCloseSave,
  buildCloseDialogModel,
  serializeCloseState,
  deserializeCloseState,
  executeCloseOperation,
  runCloseRecipe,
} from '../src/modules/project-close-unsaved-dialog.mjs';

const SAMPLE_SELECTION = {
  clipIds: ['clip-1', 'clip-2'],
  trackId: 'trk_v1',
  subtitleId: 'sub-7',
  beatId: 'beat-3',
};

function dirtyState(extra = {}) {
  return createProjectCloseState({
    projectId: 'proj-1',
    dirty: true,
    selection: SAMPLE_SELECTION,
    playheadFrame: 420,
    ...extra,
  });
}

test('상수: 문구 키·아이콘·판정 값이 서로 겹치지 않는다', () => {
  const values = (obj) => Object.values(obj);
  assert.equal(new Set(values(CLOSE_MESSAGE_KEYS)).size, values(CLOSE_MESSAGE_KEYS).length);
  assert.equal(new Set(values(CLOSE_ICONS)).size, values(CLOSE_ICONS).length);
  assert.equal(new Set(values(CLOSE_VERDICTS)).size, values(CLOSE_VERDICTS).length);
  assert.equal(new Set(values(CLOSE_PHASES)).size, values(CLOSE_PHASES).length);
  for (const key of values(CLOSE_MESSAGE_KEYS)) assert.match(key, /^project\.close\./);
});

test('createProjectCloseState: 기본값과 정규화', () => {
  const state = createProjectCloseState();
  assert.equal(state.version, 1);
  assert.equal(state.open, true);
  assert.equal(state.dirty, false);
  assert.equal(state.phase, CLOSE_PHASES.EDITING);
  assert.equal(state.activeWork, CLOSE_ACTIVE_WORK.NONE);
  assert.deepEqual(state.selection, {
    clipIds: [],
    trackId: null,
    subtitleId: null,
    beatId: null,
  });
  assert.equal(state.playheadFrame, 0);
  assert.deepEqual(state.autosave, {
    available: false,
    isLatest: false,
    revision: null,
    savedAt: null,
  });
  assert.equal(state.pendingIntent, CLOSE_INTENTS.CLOSE);
  assert.equal(Object.isFrozen(state), true);
  assert.equal(Object.isFrozen(state.selection), true);
});

test('createProjectCloseState: 선택 영역 중복 제거·재생 위치·활성 작업 정규화', () => {
  const state = createProjectCloseState({
    selection: { clipIds: ['a', 'b', 'a'], trackId: 'trk', subtitleId: null, beatId: null },
    playheadFrame: 120,
    activeWork: { rendering: true, exporting: true },
  });
  assert.deepEqual(state.selection.clipIds, ['a', 'b']);
  assert.equal(state.playheadFrame, 120);
  assert.equal(state.activeWork, CLOSE_ACTIVE_WORK.RENDER);

  const exportState = createProjectCloseState({ activeWork: { exporting: true } });
  assert.equal(exportState.activeWork, CLOSE_ACTIVE_WORK.EXPORT);
});

test('createProjectCloseState: 자동저장 최신 여부를 리비전으로 계산하고 명시값을 존중한다', () => {
  const derivedLatest = createProjectCloseState({
    dirty: true,
    projectRevision: 12,
    lastManualSaveRevision: 10,
    autosave: { revision: 12, savedAt: '2026-12-19T10:00:00Z' },
  });
  assert.equal(derivedLatest.autosave.available, true);
  assert.equal(derivedLatest.autosave.isLatest, true);

  const sameAsManual = createProjectCloseState({
    dirty: true,
    projectRevision: 12,
    lastManualSaveRevision: 12,
    autosave: { revision: 12 },
  });
  assert.equal(sameAsManual.autosave.isLatest, false);

  const stale = createProjectCloseState({
    dirty: true,
    projectRevision: 12,
    lastManualSaveRevision: 10,
    autosave: { revision: 11 },
  });
  assert.equal(stale.autosave.isLatest, false);

  const explicit = createProjectCloseState({
    dirty: true,
    autosave: { available: true, isLatest: true, savedAt: '2026-12-19T10:00:00Z' },
  });
  assert.equal(explicit.autosave.isLatest, true);

  const unavailable = createProjectCloseState({
    dirty: true,
    autosave: { available: false, isLatest: true },
  });
  assert.equal(unavailable.autosave.isLatest, false);
});

test('createProjectCloseState: 잘못된 입력 방어', () => {
  assert.throws(() => createProjectCloseState(null), TypeError);
  assert.throws(() => createProjectCloseState({ dirty: 'yes' }), TypeError);
  assert.throws(() => createProjectCloseState({ open: 1 }), TypeError);
  assert.throws(() => createProjectCloseState({ playheadFrame: -1 }), RangeError);
  assert.throws(() => createProjectCloseState({ playheadFrame: 1.5 }), RangeError);
  assert.throws(() => createProjectCloseState({ playheadFrame: Number.NaN }), RangeError);
  assert.throws(() => createProjectCloseState({ selection: [] }), TypeError);
  assert.throws(() => createProjectCloseState({ selection: { clipIds: [''] } }), TypeError);
  assert.throws(() => createProjectCloseState({ activeWork: 'transcode' }), RangeError);
  assert.throws(() => createProjectCloseState({ activeWork: { exporting: 'yes' } }), TypeError);
  assert.throws(() => createProjectCloseState({ pendingIntent: 'quit' }), RangeError);
  assert.throws(() => createProjectCloseState({ autosave: { revision: -1 } }), RangeError);
  assert.throws(() => createProjectCloseState({ autosave: { savedAt: '' } }), TypeError);
  assert.throws(
    () => createProjectCloseState({ projectRevision: 1.2, autosave: { revision: 1 } }),
    RangeError
  );
});

test('requestProjectClose: 변경 없음이면 즉시 닫힌다', () => {
  const state = createProjectCloseState({ projectId: 'clean' });
  const decision = evaluateCloseRequest(state);
  assert.equal(decision.verdict, CLOSE_VERDICTS.CLOSED_IMMEDIATELY);
  assert.equal(decision.phase, CLOSE_PHASES.CLOSED);

  const closed = requestProjectClose(state);
  assert.equal(closed.phase, CLOSE_PHASES.CLOSED);
  assert.equal(closed.open, false);
  assert.equal(closed.lastVerdict, CLOSE_VERDICTS.CLOSED_IMMEDIATELY);
  assert.equal(closed.pendingView, null);
  assert.equal(buildCloseDialogModel(closed).visible, false);
  assert.equal(state.phase, CLOSE_PHASES.EDITING, '원본 상태는 변경되지 않는다');
});

test('requestProjectClose: 미저장 변경이면 대화상자 상태로 전이한다', () => {
  const state = dirtyState();
  const decision = evaluateCloseRequest(state);
  assert.equal(decision.verdict, CLOSE_VERDICTS.SHOW_DIALOG);
  assert.equal(decision.dialogVariant, CLOSE_DIALOG_VARIANTS.UNSAVED);
  assert.equal(decision.autosaveLatest, false);

  const opened = requestProjectClose(state);
  assert.equal(opened.phase, CLOSE_PHASES.UNSAVED);
  assert.equal(opened.open, true);
  assert.equal(opened.lastVerdict, CLOSE_VERDICTS.SHOW_DIALOG);
  assert.deepEqual(opened.pendingView.selection, SAMPLE_SELECTION);
  assert.equal(opened.pendingView.playheadFrame, 420);

  const model = buildCloseDialogModel(opened);
  assert.equal(model.visible, true);
  assert.equal(model.variant, CLOSE_DIALOG_VARIANTS.UNSAVED);
  assert.equal(model.titleKey, CLOSE_MESSAGE_KEYS.titleUnsaved);
  assert.equal(model.messageKey, CLOSE_MESSAGE_KEYS.messageUnsaved);
  assert.equal(model.noticeKey, null);
  assert.deepEqual(
    model.actions.map((a) => a.id),
    [CLOSE_CHOICES.SAVE, CLOSE_CHOICES.DISCARD, CLOSE_CHOICES.CANCEL]
  );
  assert.deepEqual(
    model.actions.map((a) => a.operation.choice),
    [CLOSE_CHOICES.SAVE, CLOSE_CHOICES.DISCARD, CLOSE_CHOICES.CANCEL]
  );
});

test('requestProjectClose: 자동저장본이 최신이면 안내 상태로 구분한다', () => {
  const state = dirtyState({
    autosave: { available: true, isLatest: true, savedAt: '2026-12-19T10:00:00Z' },
  });
  const decision = evaluateCloseRequest(state);
  assert.equal(decision.verdict, CLOSE_VERDICTS.SHOW_DIALOG);
  assert.equal(decision.autosaveLatest, true);
  assert.equal(decision.dialogVariant, CLOSE_DIALOG_VARIANTS.AUTOSAVE_LATEST);
  assert.equal(decision.messageKey, CLOSE_MESSAGE_KEYS.noticeAutosaveLatest);

  const opened = requestProjectClose(state);
  const model = buildCloseDialogModel(opened);
  assert.equal(model.variant, CLOSE_DIALOG_VARIANTS.AUTOSAVE_LATEST);
  assert.equal(model.autosaveLatest, true);
  assert.equal(model.noticeKey, CLOSE_MESSAGE_KEYS.noticeAutosaveLatest);
  assert.equal(model.icon, CLOSE_ICONS.AUTOSAVE);
  assert.equal(model.messageKey, CLOSE_MESSAGE_KEYS.messageUnsaved);
});

test('requestProjectClose: 새 프로젝트 열기 의도도 같은 대화상자를 쓴다', () => {
  const state = dirtyState();
  const opened = requestProjectClose(state, { intent: CLOSE_INTENTS.OPEN_NEW });
  assert.equal(opened.phase, CLOSE_PHASES.UNSAVED);
  assert.equal(opened.pendingIntent, CLOSE_INTENTS.OPEN_NEW);
  assert.equal(buildCloseDialogModel(opened).intent, CLOSE_INTENTS.OPEN_NEW);
});

test('선택: 저장 후 닫기 성공', () => {
  let state = requestProjectClose(dirtyState());
  state = applyCloseChoice(state, CLOSE_CHOICES.SAVE);
  assert.equal(state.phase, CLOSE_PHASES.SAVING);
  assert.equal(state.lastVerdict, CLOSE_VERDICTS.SAVING);
  const savingModel = buildCloseDialogModel(state);
  assert.equal(savingModel.busy, true);
  assert.equal(savingModel.messageKey, CLOSE_MESSAGE_KEYS.messageSaving);
  assert.equal(savingModel.actions.length, 0);

  const closed = completeProjectCloseSave(state, { ok: true });
  assert.equal(closed.phase, CLOSE_PHASES.CLOSED);
  assert.equal(closed.open, false);
  assert.equal(closed.dirty, false);
  assert.equal(closed.lastVerdict, CLOSE_VERDICTS.CLOSED_AFTER_SAVE);
  assert.equal(closed.error, null);
  assert.equal(closed.discardedChanges, false);
  assert.equal(buildCloseDialogModel(closed).visible, false);
});

test('선택: 저장 실패 시 닫기를 중단하고 오류 상태를 유지한다', () => {
  let state = requestProjectClose(dirtyState());
  state = applyCloseChoice(state, CLOSE_CHOICES.SAVE);
  const failed = completeProjectCloseSave(state, {
    ok: false,
    error: { code: 'EACCES', message: 'permission denied' },
  });
  assert.equal(failed.phase, CLOSE_PHASES.SAVE_FAILED);
  assert.equal(failed.open, true);
  assert.equal(failed.dirty, true);
  assert.equal(failed.lastVerdict, CLOSE_VERDICTS.SAVE_FAILED);
  assert.equal(failed.error, 'EACCES: permission denied');
  assert.notEqual(failed.pendingView, null);

  const model = buildCloseDialogModel(failed);
  assert.equal(model.visible, true);
  assert.equal(model.variant, CLOSE_DIALOG_VARIANTS.SAVE_FAILED);
  assert.equal(model.messageKey, CLOSE_MESSAGE_KEYS.messageSaveFailed);
  assert.equal(model.error, 'EACCES: permission denied');
  assert.equal(model.actions[0].labelKey, CLOSE_MESSAGE_KEYS.actionRetry);

  const retrying = applyCloseChoice(failed, CLOSE_CHOICES.SAVE);
  assert.equal(retrying.phase, CLOSE_PHASES.SAVING);
  assert.equal(retrying.error, null);
  const retried = completeProjectCloseSave(retrying, { ok: true });
  assert.equal(retried.phase, CLOSE_PHASES.CLOSED);
  assert.equal(retried.open, false);
  assert.equal(retried.dirty, false);
});

test('선택: 저장 실패 상태에서 저장 안 함·취소도 가능하다', () => {
  let state = requestProjectClose(dirtyState());
  state = applyCloseChoice(state, CLOSE_CHOICES.SAVE);
  state = completeProjectCloseSave(state, { ok: false, error: new Error('disk full') });

  const discarded = applyCloseChoice(state, CLOSE_CHOICES.DISCARD);
  assert.equal(discarded.phase, CLOSE_PHASES.CLOSED);
  assert.equal(discarded.discardedChanges, true);
  assert.equal(discarded.lastVerdict, CLOSE_VERDICTS.CLOSED_DISCARDED);

  const cancelled = applyCloseChoice(state, CLOSE_CHOICES.CANCEL);
  assert.equal(cancelled.phase, CLOSE_PHASES.EDITING);
  assert.equal(cancelled.open, true);
  assert.equal(cancelled.dirty, true);
  assert.equal(cancelled.error, null);
  assert.deepEqual(cancelled.restorePlan.selection, SAMPLE_SELECTION);
  assert.equal(cancelled.restorePlan.playheadFrame, 420);
});

test('선택: 저장 안 함으로 닫기', () => {
  let state = requestProjectClose(dirtyState());
  state = applyCloseChoice(state, CLOSE_CHOICES.DISCARD);
  assert.equal(state.phase, CLOSE_PHASES.CLOSED);
  assert.equal(state.open, false);
  assert.equal(state.dirty, false);
  assert.equal(state.discardedChanges, true);
  assert.equal(state.lastVerdict, CLOSE_VERDICTS.CLOSED_DISCARDED);
  assert.equal(state.pendingView, null);
});

test('선택: 취소 시 편집 계속·선택 영역과 재생 위치 보존 계획', () => {
  const original = dirtyState();
  let state = requestProjectClose(original);
  state = applyCloseChoice(state, CLOSE_CHOICES.CANCEL);
  assert.equal(state.phase, CLOSE_PHASES.EDITING);
  assert.equal(state.open, true);
  assert.equal(state.dirty, true);
  assert.equal(state.lastVerdict, CLOSE_VERDICTS.CANCELLED);
  assert.equal(state.pendingView, null);
  assert.deepEqual(state.selection, SAMPLE_SELECTION);
  assert.equal(state.playheadFrame, 420);
  assert.equal(state.restorePlan.resumeEditing, true);
  assert.deepEqual(state.restorePlan.selection, SAMPLE_SELECTION);
  assert.equal(state.restorePlan.playheadFrame, 420);
  assert.equal(buildCloseDialogModel(state).visible, false);
  assert.equal(Object.isFrozen(state.restorePlan), true);
});

test('우선순위: 렌더 중 닫기 요청은 중단 확인을 먼저 묻는다', () => {
  const state = createProjectCloseState({
    dirty: true,
    activeWork: 'render',
    selection: SAMPLE_SELECTION,
    playheadFrame: 99,
  });
  const decision = evaluateCloseRequest(state);
  assert.equal(decision.verdict, CLOSE_VERDICTS.CONFIRM_INTERRUPT);
  assert.equal(decision.dialogVariant, CLOSE_DIALOG_VARIANTS.INTERRUPT);
  assert.equal(decision.messageKey, CLOSE_MESSAGE_KEYS.messageInterruptRender);

  const asked = requestProjectClose(state);
  assert.equal(asked.phase, CLOSE_PHASES.CONFIRM_INTERRUPT);
  assert.equal(asked.lastVerdict, CLOSE_VERDICTS.CONFIRM_INTERRUPT);
  const model = buildCloseDialogModel(asked);
  assert.equal(model.visible, true);
  assert.equal(model.variant, CLOSE_DIALOG_VARIANTS.INTERRUPT);
  assert.equal(model.icon, CLOSE_ICONS.INTERRUPT);
  assert.equal(model.messageKey, CLOSE_MESSAGE_KEYS.messageInterruptRender);
  assert.deepEqual(
    model.actions.map((a) => a.operation),
    [
      { type: 'resolve-interrupt', confirm: true },
      { type: 'resolve-interrupt', confirm: false },
    ]
  );
});

test('우선순위: 내보내기 중이고 변경 없음이면 중단 확인 후 즉시 닫힌다', () => {
  const state = createProjectCloseState({ dirty: false, activeWork: 'export' });
  let current = requestProjectClose(state);
  assert.equal(current.phase, CLOSE_PHASES.CONFIRM_INTERRUPT);
  assert.equal(buildCloseDialogModel(current).messageKey, CLOSE_MESSAGE_KEYS.messageInterruptExport);

  current = resolveCloseInterrupt(current, true);
  assert.equal(current.phase, CLOSE_PHASES.CLOSED);
  assert.equal(current.open, false);
  assert.equal(current.activeWork, CLOSE_ACTIVE_WORK.NONE);
  assert.equal(current.interruptedWork, CLOSE_ACTIVE_WORK.EXPORT);
  assert.equal(current.lastVerdict, CLOSE_VERDICTS.CLOSED_IMMEDIATELY);
});

test('우선순위: 중단 확인 후 미저장 변경이 있으면 저장 대화상자로 이어진다', () => {
  const state = createProjectCloseState({
    dirty: true,
    activeWork: 'export',
    autosave: { available: true, isLatest: true },
    selection: SAMPLE_SELECTION,
    playheadFrame: 33,
  });
  let current = requestProjectClose(state);
  current = resolveCloseInterrupt(current, true);
  assert.equal(current.phase, CLOSE_PHASES.UNSAVED);
  assert.equal(current.activeWork, CLOSE_ACTIVE_WORK.NONE);
  assert.equal(current.interruptedWork, CLOSE_ACTIVE_WORK.EXPORT);
  assert.deepEqual(current.pendingView.selection, SAMPLE_SELECTION);
  assert.equal(current.pendingView.playheadFrame, 33);
  const model = buildCloseDialogModel(current);
  assert.equal(model.variant, CLOSE_DIALOG_VARIANTS.AUTOSAVE_LATEST);
  assert.equal(model.interruptedWork, CLOSE_ACTIVE_WORK.EXPORT);

  current = applyCloseChoice(current, CLOSE_CHOICES.DISCARD);
  assert.equal(current.phase, CLOSE_PHASES.CLOSED);
});

test('우선순위: 중단 확인을 취소하면 진행 중 작업을 유지하고 편집을 계속한다', () => {
  const state = createProjectCloseState({
    dirty: true,
    activeWork: 'render',
    selection: SAMPLE_SELECTION,
    playheadFrame: 512,
  });
  let current = requestProjectClose(state);
  current = resolveCloseInterrupt(current, false);
  assert.equal(current.phase, CLOSE_PHASES.EDITING);
  assert.equal(current.open, true);
  assert.equal(current.activeWork, CLOSE_ACTIVE_WORK.RENDER);
  assert.equal(current.interruptedWork, null);
  assert.equal(current.lastVerdict, CLOSE_VERDICTS.CANCELLED);
  assert.deepEqual(current.restorePlan.selection, SAMPLE_SELECTION);
  assert.equal(current.restorePlan.playheadFrame, 512);
});

test('방어: 알 수 없는 선택은 예외', () => {
  const state = requestProjectClose(dirtyState());
  assert.throws(() => applyCloseChoice(state, 'overwrite'), (error) => {
    assert.equal(error instanceof RangeError, true);
    assert.match(error.message, new RegExp(CLOSE_ERROR_CODES.UNKNOWN_CHOICE));
    return true;
  });
  assert.throws(() => applyCloseChoice(state, undefined), RangeError);
});

test('방어: 이미 닫힌 프로젝트에 대한 요청·선택은 already-closed로 무시', () => {
  let state = requestProjectClose(createProjectCloseState());
  assert.equal(state.phase, CLOSE_PHASES.CLOSED);

  state = requestProjectClose(state);
  assert.equal(state.lastVerdict, CLOSE_VERDICTS.ALREADY_CLOSED);
  assert.equal(state.phase, CLOSE_PHASES.CLOSED);

  state = applyCloseChoice(state, CLOSE_CHOICES.SAVE);
  assert.equal(state.lastVerdict, CLOSE_VERDICTS.ALREADY_CLOSED);
  assert.equal(state.phase, CLOSE_PHASES.CLOSED);

  state = resolveCloseInterrupt(state, true);
  assert.equal(state.lastVerdict, CLOSE_VERDICTS.ALREADY_CLOSED);

  state = completeProjectCloseSave(state, { ok: true });
  assert.equal(state.lastVerdict, CLOSE_VERDICTS.ALREADY_CLOSED);
  assert.equal(evaluateCloseRequest(state).verdict, CLOSE_VERDICTS.ALREADY_CLOSED);
});

test('방어: 저장 중 중복 닫기 요청과 중복 선택은 무시', () => {
  let state = requestProjectClose(dirtyState());
  state = applyCloseChoice(state, CLOSE_CHOICES.SAVE);
  assert.equal(state.phase, CLOSE_PHASES.SAVING);

  const duplicateRequest = requestProjectClose(state);
  assert.equal(duplicateRequest.phase, CLOSE_PHASES.SAVING);
  assert.equal(duplicateRequest.lastVerdict, CLOSE_VERDICTS.IGNORED_SAVING);
  assert.equal(duplicateRequest.pendingView.playheadFrame, 420);

  const duplicateChoice = applyCloseChoice(state, CLOSE_CHOICES.CANCEL);
  assert.equal(duplicateChoice.phase, CLOSE_PHASES.SAVING);
  assert.equal(duplicateChoice.lastVerdict, CLOSE_VERDICTS.IGNORED_SAVING);
  assert.equal(duplicateChoice.open, true);
  assert.equal(evaluateCloseRequest(state).verdict, CLOSE_VERDICTS.IGNORED_SAVING);
});

test('방어: 잘못된 단계 전이', () => {
  const editing = createProjectCloseState();
  assert.throws(
    () => applyCloseChoice(editing, CLOSE_CHOICES.SAVE),
    new RegExp(CLOSE_ERROR_CODES.NO_PENDING_CLOSE)
  );
  assert.throws(
    () => resolveCloseInterrupt(editing, true),
    new RegExp(CLOSE_ERROR_CODES.INVALID_PHASE)
  );
  assert.throws(
    () => completeProjectCloseSave(editing, { ok: true }),
    new RegExp(CLOSE_ERROR_CODES.INVALID_PHASE)
  );

  const interrupt = requestProjectClose(createProjectCloseState({ activeWork: 'render' }));
  assert.throws(
    () => applyCloseChoice(interrupt, CLOSE_CHOICES.SAVE),
    new RegExp(CLOSE_ERROR_CODES.INTERRUPT_CONFIRMATION_REQUIRED)
  );
  assert.throws(() => resolveCloseInterrupt(interrupt, 'yes'), TypeError);
  assert.throws(() => completeProjectCloseSave(interrupt, { ok: true }), /INVALID_PHASE/);
});

test('방어: 저장 결과 형식 검증', () => {
  let state = requestProjectClose(dirtyState());
  state = applyCloseChoice(state, CLOSE_CHOICES.SAVE);
  assert.throws(() => completeProjectCloseSave(state, null), TypeError);
  assert.throws(() => completeProjectCloseSave(state, { ok: 'yes' }), TypeError);
  assert.throws(() => completeProjectCloseSave(state, { ok: false, error: '   ' }), TypeError);
  const failed = completeProjectCloseSave(state, { ok: false, error: { code: 'ENOSPC' } });
  assert.equal(failed.error, 'ENOSPC');
});

test('방어: 대화상자가 이미 열린 상태의 중복 닫기 요청은 상태를 유지한다', () => {
  const opened = requestProjectClose(dirtyState());
  const duplicate = requestProjectClose(opened);
  assert.equal(duplicate.phase, CLOSE_PHASES.UNSAVED);
  assert.equal(duplicate.lastVerdict, CLOSE_VERDICTS.IGNORED_DIALOG_OPEN);
  assert.deepEqual(duplicate.pendingView.selection, SAMPLE_SELECTION);
  assert.equal(duplicate.pendingView.playheadFrame, 420);
});

test('AI API·레시피: 대화상자 액션 operation을 그대로 실행해 같은 판정을 얻는다', () => {
  let state = dirtyState();
  state = requestProjectClose(state);
  const model = buildCloseDialogModel(state);
  const saveAction = model.actions.find((a) => a.id === CLOSE_CHOICES.SAVE);
  state = executeCloseOperation(state, saveAction.operation);
  assert.equal(state.phase, CLOSE_PHASES.SAVING);
  state = executeCloseOperation(state, { type: 'complete-save', ok: true });
  assert.equal(state.phase, CLOSE_PHASES.CLOSED);
  assert.equal(state.open, false);
});

test('AI API·레시피: 렌더 중 닫기 전체 흐름을 순수 연산으로 재생한다', () => {
  const start = createProjectCloseState({
    projectId: 'recipe-project',
    dirty: true,
    activeWork: 'render',
    selection: SAMPLE_SELECTION,
    playheadFrame: 77,
    autosave: { available: true, isLatest: true },
  });
  const finalState = runCloseRecipe(start, [
    { type: 'request-close', intent: CLOSE_INTENTS.OPEN_NEW },
    { type: 'resolve-interrupt', confirm: true },
    { type: 'choice', choice: CLOSE_CHOICES.SAVE },
    { type: 'complete-save', ok: false, error: 'permission denied' },
    { type: 'choice', choice: CLOSE_CHOICES.SAVE },
    { type: 'complete-save', ok: true },
  ]);
  assert.equal(finalState.phase, CLOSE_PHASES.CLOSED);
  assert.equal(finalState.open, false);
  assert.equal(finalState.dirty, false);
  assert.equal(finalState.interruptedWork, CLOSE_ACTIVE_WORK.RENDER);
  assert.equal(finalState.lastVerdict, CLOSE_VERDICTS.CLOSED_AFTER_SAVE);

  const cancelRecipe = runCloseRecipe(start, [
    { type: 'request-close' },
    { type: 'resolve-interrupt', confirm: true },
    { type: 'choice', choice: CLOSE_CHOICES.CANCEL },
  ]);
  assert.equal(cancelRecipe.phase, CLOSE_PHASES.EDITING);
  assert.deepEqual(cancelRecipe.restorePlan.selection, SAMPLE_SELECTION);
  assert.equal(cancelRecipe.restorePlan.playheadFrame, 77);
});

test('AI API·레시피: 잘못된 연산 타입 방어', () => {
  const state = createProjectCloseState();
  assert.throws(() => executeCloseOperation(state, null), TypeError);
  assert.throws(() => executeCloseOperation(state, { type: 'nope' }), RangeError);
  assert.throws(() => runCloseRecipe(state, 'not-array'), TypeError);
  assert.throws(() => runCloseRecipe(state, [{ type: 'choice', choice: 'bogus' }]), RangeError);
});

test('직렬화·복원: 대화상자·저장 실패·취소 복원 계획 상태 왕복', () => {
  const opened = requestProjectClose(dirtyState());
  const roundTripOpen = deserializeCloseState(serializeCloseState(opened));
  assert.deepEqual(roundTripOpen, opened);
  assert.equal(Object.isFrozen(roundTripOpen), true);

  let failed = applyCloseChoice(opened, CLOSE_CHOICES.SAVE);
  failed = completeProjectCloseSave(failed, { ok: false, error: 'disk full' });
  const roundTripFailed = deserializeCloseState(serializeCloseState(failed));
  assert.deepEqual(roundTripFailed, failed);

  const cancelled = applyCloseChoice(opened, CLOSE_CHOICES.CANCEL);
  const roundTripCancelled = deserializeCloseState(serializeCloseState(cancelled));
  assert.deepEqual(roundTripCancelled, cancelled);
  assert.deepEqual(roundTripCancelled.restorePlan.selection, SAMPLE_SELECTION);
  assert.equal(roundTripCancelled.restorePlan.playheadFrame, 420);
});

test('직렬화·복원: 잘못된 JSON·상태 방어', () => {
  assert.throws(() => serializeCloseState(null), TypeError);
  assert.throws(() => deserializeCloseState(''), TypeError);
  assert.throws(() => deserializeCloseState('{'), SyntaxError);
  assert.throws(() => deserializeCloseState('null'), TypeError);

  const valid = requestProjectClose(dirtyState());
  const tampered = JSON.parse(serializeCloseState(valid));
  tampered.version = 2;
  assert.throws(() => deserializeCloseState(JSON.stringify(tampered)), TypeError);

  const missingView = JSON.parse(serializeCloseState(valid));
  missingView.pendingView = null;
  assert.throws(() => deserializeCloseState(JSON.stringify(missingView)), TypeError);

  const badAutosave = JSON.parse(serializeCloseState(valid));
  badAutosave.autosave = { available: false, isLatest: true, revision: null, savedAt: null };
  assert.throws(() => deserializeCloseState(JSON.stringify(badAutosave)), TypeError);
});
