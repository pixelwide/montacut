import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACT_DEFS,
  CARD_SLOT_IDS,
  MARKER_COLORS,
  MARKER_LEGEND,
  MOODS,
  SNAP_TOLERANCE_FRAMES,
  STRUCTURAL_TRANSITION_SLOTS,
  WEDDING_ERROR_CODES,
  WEDDING_KIND,
  WEDDING_OUTPUT,
  WEDDING_TRANSPORTS,
  adjustFineTune,
  analyzeWeddingBeats,
  applyWeddingAction,
  applyWeddingRecipe,
  buildWeddingCall,
  buildWeddingSkeleton,
  buildWeddingWorkflowCuts,
  createWeddingProject,
  createWeddingState,
  getMood,
  invokeWeddingCall,
  markerCounts,
  normalizeWeddingState,
  placeManifestSlots,
  runWeddingRecipe,
  selectMood,
  snapCutPoint,
  snapCutPointToBeat,
  syntheticWeddingManifest,
  weddingSummary,
} from '../src/modules/montacut-wedding.mjs';
import {
  createWorkflowState,
  requestGeneration,
  completeGeneration,
  approveCut,
  finalizeWorkflow,
  deliverWorkflow,
  WORKFLOW_ERROR_CODES,
} from '../src/modules/montacut-workflow.mjs';

test('mood lookbook: 4 fixed specs M1..M4 with exact average cut seconds and M1 full implementation', () => {
  assert.equal(MOODS.length, 4);
  assert.deepEqual(
    MOODS.map((m) => [m.id, m.name, m.avgCutSeconds]),
    [
      ['M1', '에디토리얼 클래식', 5.2],
      ['M2', '필름 시네마틱', 4.8],
      ['M3', '미니멀 모던', 4.3],
      ['M4', '웜 보태니컬', 4.0],
    ]
  );
  assert.equal(getMood('M1').implemented, true);
  for (const id of ['M2', 'M3', 'M4']) {
    assert.equal(getMood(id).implemented, false);
    assert.equal(getMood(id).statusLabel, '규격 데이터');
    assert.ok(getMood(id).spec && getMood(id).palette.length === 4);
  }
  assert.throws(() => getMood('M9'), (e) => e.code === WEDDING_ERROR_CODES.MOOD_INVALID);
});

test('mood selection locks 80% spec and allows only 20% fine tune', () => {
  let state = createWeddingState();
  assert.equal(state.moodId, 'M1');
  assert.equal(state.specLock.lockedRatio, 0.8);
  assert.equal(state.specLock.adjustableRatio, 0.2);
  assert.equal(state.specLock.locked, true);
  assert.equal(state.specLock.badge, '규격 80% 잠금 · 미세조정 20%');
  assert.deepEqual(state.specLock.adjustableKeys, ['warmth', 'contrast', 'grain', 'transitionSoftness']);
  for (const mood of MOODS) {
    const selected = selectMood(state, mood.id);
    assert.equal(selected.moodId, mood.id);
    assert.equal(selected.specLock.badge, '규격 80% 잠금 · 미세조정 20%');
    assert.equal(selected.specLock.lockedSpec.avgCutSeconds, mood.avgCutSeconds);
  }
  const tuned = adjustFineTune(state, { warmth: 0.8, grain: 0.15 });
  assert.equal(tuned.fineTune.warmth, 0.8);
  assert.equal(tuned.fineTune.grain, 0.15);
  assert.equal(tuned.specLock.lockedSpec.avgCutSeconds, 5.2);
  assert.throws(
    () => adjustFineTune(state, { avgCutSeconds: 9 }),
    (e) => e.code === WEDDING_ERROR_CODES.SPEC_LOCKED
  );
  assert.throws(
    () => adjustFineTune(state, { fps: 30 }),
    (e) => e.code === WEDDING_ERROR_CODES.SPEC_LOCKED
  );
  assert.throws(
    () => adjustFineTune(state, { warmth: 1.4 }),
    (e) => e.code === WEDDING_ERROR_CODES.FINE_TUNE_INVALID
  );
  assert.throws(
    () => adjustFineTune(state, { nope: 0.5 }),
    (e) => e.code === WEDDING_ERROR_CODES.FINE_TUNE_INVALID
  );
  assert.throws(
    () => adjustFineTune(state, {}),
    (e) => e.code === WEDDING_ERROR_CODES.FINE_TUNE_INVALID
  );
});

test('M1 timeline skeleton: 141s, 1920x1080/24fps, 4 acts, 26 slots (24 media + 2 card)', () => {
  assert.equal(WEDDING_OUTPUT.width, 1920);
  assert.equal(WEDDING_OUTPUT.height, 1080);
  assert.equal(WEDDING_OUTPUT.fps, 24);
  assert.equal(WEDDING_OUTPUT.mainSeconds, 135);
  assert.equal(WEDDING_OUTPUT.blackLeaderSecondsBefore, 3);
  assert.equal(WEDDING_OUTPUT.blackLeaderSecondsAfter, 3);
  assert.equal(WEDDING_OUTPUT.totalSeconds, 141);
  assert.equal(WEDDING_OUTPUT.mainFrames, 3240);
  assert.equal(WEDDING_OUTPUT.totalFrames, 3384);
  const sk = buildWeddingSkeleton();
  assert.equal(sk.slots.length, 26);
  assert.equal(sk.mediaSlotCount, 24);
  assert.equal(sk.cardSlotCount, 2);
  assert.equal(sk.slots.reduce((a, s) => a + s.durationFrames, 0), 3240);
  const avg = sk.slots.reduce((a, s) => a + s.durationFrames, 0) / sk.slots.length / 24;
  assert.ok(Math.abs(avg - 5.2) < 0.01, `avg=${avg}`);
  assert.deepEqual(sk.acts.map((a) => [a.id, a.slotCount]), [
    ['opening', 4],
    ['narrative', 10],
    ['climax', 8],
    ['ending', 4],
  ]);
  assert.deepEqual(ACT_DEFS.map((a) => a.slotCount), [4, 10, 8, 4]);
  // leader before 3s then main 135s then leader after 3s
  assert.equal(sk.slots[0].slotId, 'S01');
  assert.equal(sk.slots[0].startFrame, 72);
  assert.equal(sk.slots[25].slotId, 'S26');
  assert.equal(sk.slots[25].endFrame, 72 + 3240);
  assert.equal(WEDDING_OUTPUT.totalFrames - sk.slots[25].endFrame, 72);
  // structural transition slots exact
  assert.deepEqual(
    sk.slots.filter((s) => s.structuralTransition).map((s) => s.slotId),
    ['S05', 'S11', 'S15', 'S20', 'S24']
  );
  assert.deepEqual([...STRUCTURAL_TRANSITION_SLOTS], ['S05', 'S11', 'S15', 'S20', 'S24']);
  // card slots typography placeholders
  const cards = sk.slots.filter((s) => s.kind === 'card');
  assert.deepEqual(cards.map((s) => s.slotId), [...CARD_SLOT_IDS]);
  assert.deepEqual(cards.map((s) => s.role), ['opening_title', 'ending_thanks']);
  assert.ok(cards.every((s) => s.card?.placeholder === true && s.card.typography?.font && s.card.title));
  // acts frame spans are contiguous within main section
  for (let i = 1; i < sk.acts.length; i += 1) {
    assert.equal(sk.acts[i].startFrame, sk.acts[i - 1].endFrame);
  }
});

test('beat markers: 3 colors (downbeat/structural/subtitle) and autonomous analysis', () => {
  const manifest = syntheticWeddingManifest();
  assert.equal(manifest.media.length, 24);
  assert.equal(manifest.fallbackPool.length, 6);
  let state = createWeddingProject(createWeddingState(), manifest);
  assert.equal(state.beatMarkers.length, 0);
  state = analyzeWeddingBeats(state);
  const counts = markerCounts(state);
  assert.ok(counts.downbeat > 0);
  assert.equal(counts.structural, 5);
  assert.equal(counts.subtitle, 48);
  assert.equal(MARKER_LEGEND.length, 3);
  assert.deepEqual(
    MARKER_LEGEND.map((m) => m.type),
    ['downbeat', 'structural', 'subtitle']
  );
  assert.equal(new Set(MARKER_LEGEND.map((m) => m.color)).size, 3);
  for (const m of state.beatMarkers) {
    assert.equal(m.color, MARKER_COLORS[m.type]);
  }
  const structural = state.beatMarkers.filter((m) => m.type === 'structural');
  const sk = buildWeddingSkeleton();
  for (const slotId of STRUCTURAL_TRANSITION_SLOTS) {
    const slot = sk.slots.find((s) => s.slotId === slotId);
    assert.ok(structural.some((m) => m.slotId === slotId && m.frame === slot.startFrame));
  }
  const subtitles = state.beatMarkers.filter((m) => m.type === 'subtitle');
  assert.equal(subtitles.filter((m) => m.edge === 'in').length, 24);
  assert.equal(subtitles.filter((m) => m.edge === 'out').length, 24);
  assert.ok(subtitles.every((m) => m.slotId && !CARD_SLOT_IDS.includes(m.slotId)));
  // custom beats input
  const custom = analyzeWeddingBeats(state, { beats: [72, 102, 132, 162, 192], offsetFrames: 72 });
  assert.equal(markerCounts(custom).downbeat, 2);
  assert.deepEqual(
    custom.beatMarkers.filter((m) => m.type === 'downbeat').map((m) => m.frame),
    [72, 192]
  );
  assert.throws(
    () => analyzeWeddingBeats(state, { beats: 'nope' }),
    (e) => e.code === WEDDING_ERROR_CODES.BEAT_OPTIONS_INVALID
  );
});

test('cut point ±4 frame magnetic snap and numeric error display beyond tolerance', () => {
  let state = createWeddingProject(createWeddingState());
  state = analyzeWeddingBeats(state);
  const downbeat = state.beatMarkers.find((m) => m.type === 'downbeat').frame;
  for (let d = -4; d <= 4; d += 1) {
    const res = snapCutPointToBeat(state, 'S02', downbeat + d);
    assert.equal(res.snapped, true, `delta ${d}`);
    assert.equal(res.snappedFrame, downbeat);
    assert.equal(res.errorFrames, Math.abs(d));
    assert.equal(res.overTolerance, false);
  }
  for (const d of [-7, 5, 9]) {
    const res = snapCutPointToBeat(state, 'S02', downbeat + d);
    assert.equal(res.snapped, false, `delta ${d}`);
    assert.equal(res.snappedFrame, downbeat + d);
    assert.equal(res.overTolerance, true);
    assert.equal(res.errorFrames, Math.abs(d));
    assert.ok(res.display.includes(String(Math.abs(d))));
  }
  assert.equal(SNAP_TOLERANCE_FRAMES, 4);
  const snapped = snapCutPoint(state, 'S02', downbeat + 2);
  assert.equal(snapped.lastSnap.snapped, true);
  assert.equal(snapped.slots.find((s) => s.slotId === 'S02').snap.snappedFrame, downbeat);
  const over = snapCutPoint(state, 'S02', downbeat + 6);
  assert.equal(over.lastSnap.overTolerance, true);
  assert.ok(over.lastSnap.display.includes('6'));
  // no markers => no snap, no error number
  const noMarkers = snapCutPointToBeat(createWeddingState(), 'S02', 100);
  assert.equal(noMarkers.snapped, false);
  assert.equal(noMarkers.display, '비트 마커 없음');
  assert.throws(
    () => snapCutPoint(state, 'S99', 100),
    (e) => e.code === WEDDING_ERROR_CODES.SLOT_INVALID
  );
  assert.throws(
    () => snapCutPoint(state, 'S02', NaN),
    (e) => e.code === WEDDING_ERROR_CODES.SNAP_TARGET_INVALID
  );
});

test('manifest slot placement, fallback pool 5~6 and card typography slots', () => {
  const manifest = syntheticWeddingManifest();
  assert.equal(manifest.fallbackPool.length, 6);
  let state = createWeddingProject(createWeddingState(), manifest);
  assert.equal(state.slots.filter((s) => s.assigned).length, 24);
  assert.ok(state.slots.filter((s) => s.kind !== 'card').every((s) => s.fallbackStill));
  assert.equal(state.fallbackPool.length, 6);
  const cards = state.slots.filter((s) => s.kind === 'card');
  assert.equal(cards.length, 2);
  assert.ok(cards.every((s) => s.card.placeholder && s.card.typography));
  assert.equal(state.projectId, 'wedding-synthetic-w2');

  // Manifest without explicit slotIds fills media slots in order.
  const noSlots = {
    projectId: 'wedding-auto-place',
    media: manifest.media.map(({ slotId, ...rest }) => rest),
    fallbackPool: manifest.fallbackPool.slice(0, 5),
  };
  const placed = placeManifestSlots(createWeddingState(), noSlots);
  assert.equal(placed.slots.filter((s) => s.assigned).length, 24);
  assert.equal(placed.fallbackPool.length, 5);
  assert.equal(placed.slots.find((s) => s.slotId === 'S02').assigned.kind, 'video');
  assert.equal(placed.slots.find((s) => s.slotId === 'S03').assigned.kind, 'photo');

  // Card slot rejects media; duplicate assignment rejected.
  assert.throws(
    () => placeManifestSlots(createWeddingState(), { media: [{ ...manifest.media[0], slotId: 'S01' }] }),
    (e) => e.code === WEDDING_ERROR_CODES.SLOT_TYPE_INVALID
  );
  assert.throws(
    () =>
      placeManifestSlots(createWeddingState(), {
        media: [manifest.media[0], { ...manifest.media[1], slotId: manifest.media[0].slotId }],
      }),
    (e) => e.code === WEDDING_ERROR_CODES.SLOT_INVALID
  );
  // Invalid manifest errors
  assert.throws(
    () => placeManifestSlots(createWeddingState(), { media: 'nope' }),
    (e) => e.code === WEDDING_ERROR_CODES.MANIFEST_INVALID
  );
  // Pool outside 5~6 falls back to the 6-still default pool.
  const shortPool = placeManifestSlots(createWeddingState(), {
    media: manifest.media,
    fallbackPool: manifest.fallbackPool.slice(0, 2),
  });
  assert.equal(shortPool.fallbackPool.length, 6);
});

test('actions pipeline: create -> place -> beat markers -> snap and state persistence roundtrip', () => {
  let state = createWeddingState();
  state = applyWeddingAction(state, { action: 'select_mood', moodId: 'M1' });
  state = applyWeddingAction(state, { action: 'fine_tune', patch: { contrast: 0.7 } });
  state = applyWeddingAction(state, { action: 'create_project', manifest: syntheticWeddingManifest() });
  state = applyWeddingAction(state, { action: 'analyze_beats', bpm: 96, offsetFrames: 72 });
  const downbeat = state.beatMarkers.find((m) => m.type === 'downbeat').frame;
  state = applyWeddingAction(state, { action: 'snap_cut', slotId: 'S05', targetFrame: downbeat + 3 });
  assert.equal(state.lastSnap.snapped, true);
  const summary = weddingSummary(state);
  assert.equal(summary.moodId, 'M1');
  assert.equal(summary.slotCount, 26);
  assert.equal(summary.mediaSlotCount, 24);
  assert.equal(summary.cardSlotCount, 2);
  assert.equal(summary.assignedMedia, 24);
  assert.equal(summary.fallbackPoolSize, 6);
  assert.equal(summary.cardPlaceholders, 2);
  assert.equal(summary.markers.downbeat, markerCounts(state).downbeat);
  assert.equal(summary.markers.structural, 5);
  assert.equal(summary.markers.subtitle, 48);
  const restored = normalizeWeddingState(JSON.parse(JSON.stringify(state)));
  assert.equal(restored.projectId, state.projectId);
  assert.equal(restored.slots.length, 26);
  assert.deepEqual(markerCounts(restored), markerCounts(state));
  assert.equal(restored.fineTune.contrast, 0.7);
  assert.equal(restored.lastSnap.snappedFrame, state.lastSnap.snappedFrame);
  assert.throws(
    () => applyWeddingAction(state, { action: 'unknown_thing' }),
    (e) => e.code === WEDDING_ERROR_CODES.ACTION_INVALID
  );
});

test('wedding workflow cuts keep W1 review/finalize/deliver human gates', () => {
  let state = createWeddingProject(createWeddingState());
  state = analyzeWeddingBeats(state);
  const cuts = buildWeddingWorkflowCuts(state);
  assert.equal(cuts.length, 26);
  assert.ok(cuts.every((c) => c.slotId.startsWith('S') && c.durationFrames > 0 && c.beatIndex >= 0));
  assert.equal(cuts.reduce((a, c) => a + c.durationFrames, 0), 3240);
  assert.ok(cuts.every((c) => c.fallbackStill));

  let wf = createWorkflowState({ cuts, projectId: state.projectId });
  // AI approval is blocked at W1 gate.
  for (const cut of cuts) {
    wf = requestGeneration(wf, cut.slotId);
    const slot = state.slots.find((s) => s.slotId === cut.slotId);
    wf = completeGeneration(wf, cut.slotId, {
      file: slot.assigned?.file ?? `cards/${cut.slotId}.png`,
      thumbnail: slot.assigned?.thumbnail ?? null,
    });
  }
  assert.throws(
    () => approveCut(wf, 'S01', { actor: 'ai' }),
    (e) => e.code === WORKFLOW_ERROR_CODES.HUMAN_APPROVAL_REQUIRED
  );
  for (const cut of cuts) wf = approveCut(wf, cut.slotId, { actor: 'human' });
  assert.throws(
    () => finalizeWorkflow(wf, { actor: 'ai' }),
    (e) => e.code === WORKFLOW_ERROR_CODES.HUMAN_FINALIZE_REQUIRED
  );
  wf = finalizeWorkflow(wf, { actor: 'human' });
  assert.throws(
    () => deliverWorkflow(wf, { actor: 'ai' }),
    (e) => e.code === WORKFLOW_ERROR_CODES.HUMAN_DELIVERY_REQUIRED
  );
  wf = deliverWorkflow(wf, { actor: 'human' });
  assert.equal(wf.finalize.done, true);
  assert.equal(wf.deliver.done, true);
});

test('API, MCP and recipe transports carry identical wedding action payloads', async () => {
  assert.deepEqual([...WEDDING_TRANSPORTS], ['api', 'mcp', 'recipe']);
  const action = { action: 'select_mood', moodId: 'M1' };
  const api = buildWeddingCall('api', action);
  const mcp = buildWeddingCall('mcp', action);
  const recipe = buildWeddingCall('recipe', action);
  assert.equal(api.path, '/api/wedding/action');
  assert.equal(mcp.tool, 'montacut.wedding');
  assert.equal(recipe.kind, WEDDING_KIND);
  assert.deepEqual(api.payload, mcp.payload);
  assert.deepEqual(mcp.payload, recipe.payload);
  assert.throws(
    () => buildWeddingCall('grpc', action),
    (e) => e.code === WEDDING_ERROR_CODES.TRANSPORT_UNSUPPORTED
  );

  const state = createWeddingState();
  const seen = [];
  const adapter = async (call) => {
    seen.push(call);
    const next = applyWeddingAction(state, call.payload);
    return { ok: true, state: next, summary: weddingSummary(next) };
  };
  const a = await invokeWeddingCall('api', action, adapter);
  const m = await invokeWeddingCall('mcp', action, adapter);
  const r = await runWeddingRecipe(action, adapter);
  assert.equal(a.response.ok, true);
  assert.equal(m.response.state.moodId, 'M1');
  assert.equal(r.response.state.moodId, 'M1');
  assert.deepEqual(seen[0].payload, seen[1].payload);
  assert.deepEqual(seen[1].payload, seen[2].payload);

  const applied = applyWeddingRecipe(state, { action: 'create_project' });
  assert.equal(applied.state.slots.filter((s) => s.assigned).length, 24);
  assert.equal(applied.workflowCuts.length, 26);
  assert.equal(applied.summary.slotCount, 26);

  await assert.rejects(
    () => invokeWeddingCall('api', action, async () => { throw new Error('ECONNREFUSED'); }),
    (e) => e.code === WEDDING_ERROR_CODES.TRANSPORT_CALL_FAILED && e.transport === 'api'
  );
  await assert.rejects(
    () => invokeWeddingCall('mcp', action, async () => ({ ok: false, code: WEDDING_ERROR_CODES.MOOD_INVALID, message: 'bad mood', path: '$.moodId' })),
    (e) => e.code === WEDDING_ERROR_CODES.MOOD_INVALID && e.path === '$.moodId'
  );
  await assert.rejects(
    () => invokeWeddingCall('recipe', action, async () => ({ ok: true, state: { kind: 'nope', slots: [] } })),
    (e) => e.code === WEDDING_ERROR_CODES.RESULT_INVALID
  );
});
