import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPreviewFailures,
  CUT_STATES,
  DEFECT_CHIPS,
  DEFECT_CHIP_IDS,
  MAX_REGENERATIONS,
  WORKFLOW_ERROR_CODES,
  WORKFLOW_KIND,
  WORKFLOW_SCHEMA,
  WORKFLOW_STAGES,
  applyWorkflowAction,
  applyWorkflowRecipe,
  approveCut,
  buildHandoffManifest,
  buildTimelineSlots,
  buildWorkflowCall,
  canDeliver,
  canFinalize,
  canInsertCut,
  canRegenerate,
  chooseFallback,
  completeGeneration,
  createWorkflowState,
  fallbackBarVisible,
  finalizeWorkflow,
  invokeWorkflowCall,
  isCutPassed,
  normalizeWorkflowState,
  placeCut,
  requestGeneration,
  requestRevision,
  resolveSlotAtFrame,
  runWorkflowRecipe,
  seedSyntheticWorkflow,
  setStage,
  syntheticCuts,
  workflowCounts,
} from '../src/modules/montacut-workflow.mjs';

function oneCut(overrides = {}) {
  const state = createWorkflowState({
    cuts: [{ slotId: 'W01', title: '합성 컷', beatIndex: 2, durationFrames: 45, ...overrides }],
  });
  return state;
}
function toReviewPending(overrides = {}) {
  let s = oneCut(overrides);
  s = requestGeneration(s, 'W01');
  s = completeGeneration(s, 'W01', { file: 'generated/W01_v1.mp4', thumbnail: 'data:image/svg+xml,thumb' });
  return s;
}
function allApproved(count = 2) {
  let s = createWorkflowState({
    cuts: Array.from({ length: count }, (_, i) => ({
      slotId: `W0${i + 1}`,
      title: `컷 ${i + 1}`,
      beatIndex: i * 4,
      durationFrames: 30 + i * 15,
    })),
  });
  for (let i = 0; i < count; i += 1) {
    const id = `W0${i + 1}`;
    s = requestGeneration(s, id);
    s = completeGeneration(s, id);
    s = approveCut(s, id, { actor: 'human' });
  }
  return s;
}

test('workflow stage ribbon: 4 stages and transition actions', () => {
  assert.deepEqual([...WORKFLOW_STAGES], ['brief', 'slate', 'edit', 'deliver']);
  let s = createWorkflowState();
  assert.equal(s.stage, 'brief');
  for (const stage of WORKFLOW_STAGES) {
    s = applyWorkflowAction(s, { action: 'set_stage', stage });
    assert.equal(s.stage, stage);
  }
  assert.throws(
    () => setStage(s, 'unknown'),
    (e) => e.code === WORKFLOW_ERROR_CODES.STAGE_INVALID
  );
});

test('cut state machine: all 6 states reachable and invalid transitions rejected', () => {
  // 1 unborn
  let s = oneCut();
  assert.equal(s.cuts[0].state, 'unborn');
  // 2 generating
  s = requestGeneration(s, 'W01');
  assert.equal(s.cuts[0].state, 'generating');
  assert.equal(s.queue.length, 1);
  assert.equal(s.queue[0].kind, 'initial');
  assert.throws(() => requestGeneration(s, 'W01'), (e) => e.code === WORKFLOW_ERROR_CODES.TRANSITION_INVALID);
  // 3 review_pending
  s = completeGeneration(s, 'W01', { file: 'generated/W01_v1.mp4', thumbnail: 'thumb://W01' });
  assert.equal(s.cuts[0].state, 'review_pending');
  assert.equal(s.cuts[0].version, 1);
  assert.equal(s.queue.length, 0);
  // 4 regenerating
  s = requestRevision(s, 'W01', { defects: ['face_off'], memo: '얼굴 중앙' });
  assert.equal(s.cuts[0].state, 'regenerating');
  assert.equal(s.cuts[0].revisionCount, 1);
  assert.equal(s.queue.length, 1);
  assert.equal(s.queue[0].kind, 'revision');
  assert.equal(s.queue[0].slotId, 'W01');
  // back to review_pending with new version same slot
  s = completeGeneration(s, 'W01');
  assert.equal(s.cuts[0].state, 'review_pending');
  assert.equal(s.cuts[0].version, 2);
  assert.equal(s.cuts[0].slotId, 'W01');
  assert.equal(s.cuts[0].cutId, 'W01');
  assert.equal(s.cuts[0].versions.length, 2);
  assert.equal(s.cuts[0].versions[1].kind, 'revision');
  assert.deepEqual(s.cuts[0].versions[1].defectChips, ['face_off']);
  // 5 approved
  const approved = approveCut(s, 'W01', { actor: 'human' });
  assert.equal(approved.cuts[0].state, 'approved');
  assert.equal(approved.cuts[0].approvedBy, 'human');
  assert.equal(isCutPassed(approved.cuts[0]), true);
  // 6 fallback via exhausted regenerations
  let f = toReviewPending();
  for (let i = 0; i < MAX_REGENERATIONS; i += 1) {
    f = requestRevision(f, 'W01', { defects: [DEFECT_CHIP_IDS[i]], memo: `수정 ${i + 1}` });
    f = completeGeneration(f, 'W01');
  }
  assert.equal(f.cuts[0].revisionCount, 3);
  assert.equal(canRegenerate(f.cuts[0], f.maxRegenerations), false);
  assert.equal(fallbackBarVisible(f.cuts[0], f.maxRegenerations), true);
  assert.throws(
    () => requestRevision(f, 'W01', { memo: '4번째' }),
    (e) => e.code === WORKFLOW_ERROR_CODES.REGEN_LIMIT
  );
  assert.throws(
    () => chooseFallback(f, 'W01', { actor: 'ai' }),
    (e) => e.code === WORKFLOW_ERROR_CODES.HUMAN_APPROVAL_REQUIRED
  );
  const fallback = chooseFallback(f, 'W01', { actor: 'human' });
  assert.equal(fallback.cuts[0].state, 'fallback');
  assert.equal(fallback.cuts[0].fallbackSelected, true);
  assert.equal(isCutPassed(fallback.cuts[0]), true);
  assert.equal(fallback.queue.length, 0);
  // invalid transitions
  assert.throws(() => completeGeneration(oneCut(), 'W01'), (e) => e.code === WORKFLOW_ERROR_CODES.TRANSITION_INVALID);
  assert.throws(() => requestRevision(oneCut(), 'W01', { memo: 'x' }), (e) => e.code === WORKFLOW_ERROR_CODES.TRANSITION_INVALID);
  assert.throws(() => requestRevision(toReviewPending(), 'W01', {}), (e) => e.code === WORKFLOW_ERROR_CODES.REVISION_EMPTY);
  assert.throws(
    () => requestRevision(toReviewPending(), 'W01', { defects: ['not_a_chip'] }),
    (e) => e.code === WORKFLOW_ERROR_CODES.DEFECT_INVALID
  );
  assert.throws(
    () => chooseFallback(toReviewPending(), 'W01', { actor: 'human' }),
    (e) => e.code === WORKFLOW_ERROR_CODES.FALLBACK_NOT_EXHAUSTED
  );
  assert.throws(() => requestGeneration(oneCut(), 'NOPE'), (e) => e.code === WORKFLOW_ERROR_CODES.SLOT_INVALID);
});

test('defect chips: exactly 5 required categories and memo loop metadata', () => {
  assert.equal(DEFECT_CHIPS.length, 5);
  assert.deepEqual(DEFECT_CHIPS.map((c) => c.label), [
    '얼굴 이탈',
    '표정 경직',
    '손·의상 오류',
    '구도·여백',
    '움직임 과다',
  ]);
  const s = requestRevision(toReviewPending(), 'W01', {
    defects: ['face_off', 'hand_costume_error'],
    memo: '손 위치가 프레임 밖',
  });
  assert.deepEqual(s.cuts[0].defectChips, ['face_off', 'hand_costume_error']);
  assert.equal(s.cuts[0].memo, '손 위치가 프레임 밖');
  assert.deepEqual(s.queue[0].defectChips, ['face_off', 'hand_costume_error']);
  assert.equal(s.queue[0].memo, '손 위치가 프레임 밖');
  const done = completeGeneration(s, 'W01');
  assert.equal(done.cuts[0].versions.at(-1).memo, '손 위치가 프레임 밖');
});

test('only approved cuts auto-place; review-pending previews remain visible while unpassed slots stay hatched', () => {
  const state = seedSyntheticWorkflow(createWorkflowState());
  assert.equal(state.cuts.length, 6);
  assert.deepEqual(Object.keys(workflowCounts(state).byState), [...CUT_STATES]);
  for (const cutState of CUT_STATES) {
    assert.equal(workflowCounts(state).byState[cutState], 1);
  }
  const slots = buildTimelineSlots(state);
  assert.equal(slots.length, 6);
  assert.deepEqual(slots.filter((s) => s.approved).map((s) => s.slotId), ['W04', 'W06']);
  assert.deepEqual(slots.filter((s) => s.hatch).map((s) => s.slotId), ['W01', 'W02', 'W03', 'W05']);
  for (const slot of slots) {
    assert.equal(slot.slotId, slot.cutId);
    if (slot.approved) {
      assert.equal(slot.hatch, false);
      assert.equal(slot.placed, true);
      const cut = state.cuts.find((item) => item.slotId === slot.slotId);
      assert.equal(slot.previewThumbnail, cut.thumbnail ?? cut.versions.at(-1)?.thumbnail ?? null);
      assert.equal(slot.previewFile, cut.file ?? cut.versions.at(-1)?.file ?? null);
    } else {
      assert.equal(slot.hatch, true);
      assert.equal(slot.placed, false);
      assert.equal(slot.thumbnail, null);
      assert.equal(slot.file, null);
      const cut = state.cuts.find((item) => item.slotId === slot.slotId);
      if (slot.state === 'review_pending') {
        assert.equal(slot.previewThumbnail, cut.thumbnail ?? cut.versions.at(-1)?.thumbnail ?? null);
        assert.equal(slot.previewFile, cut.file ?? cut.versions.at(-1)?.file ?? null);
      } else {
        assert.equal(slot.previewThumbnail, null);
        assert.equal(slot.previewFile, null);
      }
    }
  }
  // auto placement is contiguous and deterministic
  let cursor = 0;
  for (const slot of slots) {
    assert.equal(slot.startFrame, cursor);
    assert.equal(slot.endFrame, cursor + slot.durationFrames);
    cursor = slot.endFrame;
  }
  assert.equal(resolveSlotAtFrame(state, 0)?.slotId, 'W01');
  assert.equal(resolveSlotAtFrame(state, 100000), null);
  assert.equal(Object.hasOwn(buildHandoffManifest(state).timeline[0], 'previewThumbnail'), false);
  assert.equal(Object.hasOwn(buildHandoffManifest(state).timeline[0], 'previewFile'), false);
});

test('insertion gate blocks unapproved cut and allows approved/fallback only', () => {
  const state = seedSyntheticWorkflow(createWorkflowState());
  for (const id of ['W01', 'W02', 'W03', 'W05']) {
    assert.equal(canInsertCut(state, id), false);
    assert.throws(
      () => applyWorkflowAction(state, { action: 'place', slotId: id }),
      (e) => e.code === WORKFLOW_ERROR_CODES.CUT_NOT_APPROVED
    );
  }
  for (const id of ['W04', 'W06']) {
    assert.equal(canInsertCut(state, id), true);
    const placed = placeCut(state, id);
    assert.equal(placed.cuts.find((c) => c.slotId === id).state, state.cuts.find((c) => c.slotId === id).state);
  }
});

test('handoff manifest: FCP compatible fields, fallback still, safe zone, loudness, black leader', () => {
  const state = seedSyntheticWorkflow(createWorkflowState());
  const manifest = buildHandoffManifest(state, { generatedAt: '2026-12-25T00:00:00.000Z' });
  assert.equal(manifest.schema, WORKFLOW_SCHEMA);
  assert.equal(manifest.kind, WORKFLOW_KIND);
  assert.equal(manifest.fcpCompatible, true);
  assert.equal(manifest.cuts.length, 6);
  for (const cut of manifest.cuts) {
    for (const key of [
      'cutId',
      'file',
      'beatIndex',
      'length',
      'reviewStatus',
      'fallbackStill',
      'safeZone',
      'loudness',
      'blackLeader',
    ]) {
      assert.ok(key in cut, `missing ${key}`);
    }
    assert.equal(cut.cutId, cut.slotId);
    assert.equal(cut.length.frames, cut.durationFrames);
    assert.equal(cut.safeZone.pendingApproval, true);
    assert.equal(cut.loudness.pendingApproval, true);
    assert.equal(cut.blackLeader.pendingApproval, true);
  }
  assert.deepEqual(manifest.approvedSlotIds, ['W04', 'W06']);
  assert.deepEqual(manifest.hatchSlotIds, ['W01', 'W02', 'W03', 'W05']);
  assert.equal(manifest.cuts.find((c) => c.slotId === 'W06').file, 'stills/W06_fallback.jpg');
  assert.equal(manifest.cuts.find((c) => c.slotId === 'W06').reviewStatus, 'fallback');
});

test('human gates: approval/finalize/delivery require human and auto delivery is blocked', () => {
  const state = seedSyntheticWorkflow(createWorkflowState());
  assert.throws(
    () => approveCut(state, 'W03', { actor: 'ai' }),
    (e) => e.code === WORKFLOW_ERROR_CODES.HUMAN_APPROVAL_REQUIRED
  );
  assert.throws(
    () => finalizeWorkflow(state, { actor: 'ai' }),
    (e) => e.code === WORKFLOW_ERROR_CODES.HUMAN_FINALIZE_REQUIRED
  );
  assert.throws(
    () => finalizeWorkflow(state, { actor: 'human' }),
    (e) => e.code === WORKFLOW_ERROR_CODES.UNVERIFIED_CUTS
  );
  let approved = allApproved(2);
  assert.equal(canFinalize(approved), true);
  assert.throws(
    () => finalizeWorkflow(approved, { actor: 'ai' }),
    (e) => e.code === WORKFLOW_ERROR_CODES.HUMAN_FINALIZE_REQUIRED
  );
  const finalized = finalizeWorkflow(approved, { actor: 'human' });
  assert.equal(finalized.finalize.done, true);
  assert.equal(finalized.finalize.by, 'human');
  assert.equal(canDeliver(finalized), true);
  assert.throws(
    () => applyWorkflowAction(approved, { action: 'deliver', actor: 'human' }),
    (e) => e.code === WORKFLOW_ERROR_CODES.FINALIZE_REQUIRED
  );
  assert.throws(
    () => applyWorkflowAction(finalized, { action: 'deliver', actor: 'ai' }),
    (e) => e.code === WORKFLOW_ERROR_CODES.HUMAN_DELIVERY_REQUIRED
  );
  const delivered = applyWorkflowAction(finalized, { action: 'deliver', actor: 'human' });
  assert.equal(delivered.deliver.done, true);
  assert.equal(delivered.deliver.by, 'human');
  assert.equal(delivered.deliver.manifest.schema, WORKFLOW_SCHEMA);
  // unverified cut blocks delivery even if finalize somehow true
  const forced = { ...finalized, cuts: [...finalized.cuts, seedSyntheticWorkflow(createWorkflowState()).cuts[0]] };
  assert.throws(
    () => applyWorkflowAction(forced, { action: 'deliver', actor: 'human' }),
    (e) => e.code === WORKFLOW_ERROR_CODES.UNVERIFIED_CUTS
  );
});

test('API/MCP/recipe surfaces share identical payload and contract errors', async () => {
  const action = { action: 'set_stage', stage: 'slate' };
  const api = buildWorkflowCall('api', action);
  const mcp = buildWorkflowCall('mcp', action);
  const recipe = buildWorkflowCall('recipe', action);
  assert.equal(api.method, 'POST');
  assert.equal(api.path, '/api/workflow/action');
  assert.equal(mcp.method, 'tools/call');
  assert.equal(mcp.tool, 'montacut.workflow');
  assert.equal(recipe.method, 'apply');
  assert.equal(recipe.kind, WORKFLOW_KIND);
  assert.deepEqual(api.payload, mcp.payload);
  assert.deepEqual(mcp.payload, recipe.payload);
  assert.throws(
    () => buildWorkflowCall('grpc', action),
    (e) => e.code === WORKFLOW_ERROR_CODES.TRANSPORT_UNSUPPORTED
  );

  const state = seedSyntheticWorkflow(createWorkflowState());
  const seen = [];
  const adapter = async (call) => {
    seen.push(call);
    const next = applyWorkflowAction(state, call.payload);
    return { ok: true, state: next, handoff: buildHandoffManifest(next) };
  };
  const apiRes = await invokeWorkflowCall('api', action, adapter);
  const mcpRes = await invokeWorkflowCall('mcp', action, adapter);
  const recipeRes = await runWorkflowRecipe(action, adapter);
  assert.equal(apiRes.response.ok, true);
  assert.equal(mcpRes.response.state.stage, 'slate');
  assert.equal(recipeRes.response.state.stage, 'slate');
  assert.deepEqual(seen[0].payload, seen[1].payload);
  assert.deepEqual(seen[1].payload, seen[2].payload);
  assert.equal(applyWorkflowRecipe(state, action).state.stage, 'slate');

  await assert.rejects(
    () => invokeWorkflowCall('api', action, async () => { throw new Error('ECONNREFUSED'); }),
    (e) => e.code === WORKFLOW_ERROR_CODES.TRANSPORT_CALL_FAILED && e.transport === 'api'
  );
  await assert.rejects(
    () => invokeWorkflowCall('mcp', action, async () => ({ ok: false, code: WORKFLOW_ERROR_CODES.SLOT_INVALID, message: 'bad slot', path: '$.slotId' })),
    (e) => e.code === WORKFLOW_ERROR_CODES.SLOT_INVALID && e.path === '$.slotId'
  );
  await assert.rejects(
    () => invokeWorkflowCall('recipe', action, async () => ({ ok: true, state: { stage: 'nope', cuts: [] } })),
    (e) => e.code === WORKFLOW_ERROR_CODES.RESULT_INVALID
  );
});

test('slot ID 1:1 notation, hover/playhead sync helpers, persistence roundtrip', () => {
  const state = seedSyntheticWorkflow(createWorkflowState());
  const slots = buildTimelineSlots(state);
  for (const cut of state.cuts) {
    const slot = slots.find((s) => s.slotId === cut.slotId);
    assert.ok(slot);
    assert.equal(cut.slotId, cut.cutId);
    assert.equal(slot.slotId, slot.cutId);
  }
  // playhead sync: slot at frame boundaries
  const w04 = slots.find((s) => s.slotId === 'W04');
  assert.equal(resolveSlotAtFrame(state, w04.startFrame)?.slotId, 'W04');
  assert.equal(resolveSlotAtFrame(state, w04.endFrame - 1)?.slotId, 'W04');
  assert.equal(resolveSlotAtFrame(state, w04.endFrame)?.slotId, 'W05');
  // persisted roundtrip preserves states, queue, version links
  const restored = normalizeWorkflowState(JSON.parse(JSON.stringify(state)));
  assert.deepEqual(workflowCounts(restored), workflowCounts(state));
  assert.equal(restored.queue.length, state.queue.length);
  assert.equal(restored.cuts.find((c) => c.slotId === 'W05').revisionCount, 1);
  assert.equal(restored.cuts.find((c) => c.slotId === 'W06').fallbackSelected, true);
  // add_cut normalizes slotId=cutId
  const added = applyWorkflowAction(restored, {
    action: 'add_cut',
    cut: { slotId: 'W99', title: '추가', beatIndex: 1, durationFrames: 24 },
  });
  const w99 = added.cuts.find((c) => c.slotId === 'W99');
  assert.equal(w99.cutId, 'W99');
  assert.throws(
    () => applyWorkflowAction(added, { action: 'add_cut', cut: { slotId: 'W99' } }),
    (e) => e.code === WORKFLOW_ERROR_CODES.SLOT_DUPLICATE
  );
});

test('synthetic seed resets finalize/deliver and keeps 6-state coexistence', () => {
  const state = seedSyntheticWorkflow(createWorkflowState());
  assert.equal(state.stage, 'slate');
  assert.equal(syntheticCuts().length, 6);
  assert.equal(state.finalize.done, false);
  assert.equal(state.deliver.done, false);
  assert.equal(state.queue.length, 2);
});

test('image and video failures exclude a URL until each retry expires', () => {
  const timers = [];
  const schedule = (callback, delay) => timers.push({ callback, delay });
  const caches = [new Set(), new Set()].map(set => createPreviewFailures(set, schedule));
  for (const cache of caches) {
    cache.add('/preview');
    cache.add('/preview');
    assert.ok(cache.has('/preview'));
  }
  assert.equal(timers.length, 2);
  for (const [index, cache] of caches.entries()) {
    assert.equal(timers[index].delay, 10000);
    timers[index].callback();
    assert.equal(cache.has('/preview'), false);
    cache.add('/preview');
    assert.ok(cache.has('/preview'));
  }
  assert.equal(timers.length, 4);
});
