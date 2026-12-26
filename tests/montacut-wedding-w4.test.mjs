import test from 'node:test';
import assert from 'node:assert/strict';
import {
  W4_OUTPUT_PRESET,
  W4_PENDING_APPROVAL,
  W4_ERROR_CODES,
  buildOutputPrecheck,
  createDefaultW4State,
  normalizeW4State,
  normalizeLoudnessReport,
  verifyOutputReport,
  buildDeliverGate,
  w4Summary,
  applyWeddingAction,
  createWeddingState,
  weddingSummary,
  buildWeddingCall,
  runWeddingRecipe,
  applyWeddingRecipe,
  WEDDING_TRANSPORTS,
  resolveWeddingGradeTarget,
  weddingGateState,
  buildWeddingExportPlan,
  resolveWeddingStageForAction,
} from '../src/modules/montacut-wedding.mjs';

test('wedding grade target redirects audio selection to nearest video clip', () => {
  const clips = [
    { clip_id: 'v1', track_id: 't1', tl_range: { start: { frame: 10 } } },
    { clip_id: 'a1', track_id: 'ta', tl_range: { start: { frame: 25 } } },
    { clip_id: 'v2', track_id: 't2', tl_range: { start: { frame: 31 } } },
  ];
  const result = resolveWeddingGradeTarget(clips, [{ track_id: 't1', kind: 'video' }, { track_id: 'ta', kind: 'audio' }, { track_id: 't2', kind: 'video' }], 'a1');
  assert.equal(result.status, 'audio-redirect');
  assert.equal(result.targetClipId, 'v2');
  assert.equal(result.selectedClipId, 'a1');
  assert.match(result.notice, /a1|v2/);
  assert.deepEqual(resolveWeddingGradeTarget(clips, [{ track_id: 't1', kind: 'video' }, { track_id: 'ta', kind: 'audio' }, { track_id: 't2', kind: 'video' }], 'v1'), { status: 'video', targetClipId: 'v1', notice: null });
  assert.equal(resolveWeddingGradeTarget([{ clip_id: 'a1', track_id: 'ta' }], [{ track_id: 'ta', kind: 'audio' }], 'a1').status, 'none');
});

test('wedding gate, export plan, and stage helpers expose locked W4 behavior', () => {
  assert.equal(weddingGateState({ ok: true }), 'READY');
  assert.equal(weddingGateState({ ok: false }), 'BLOCKED');
  const plan = buildWeddingExportPlan();
  assert.match(plan.summary, /18Mbps/);
  assert.match(plan.summary, /-14 LUFS/);
  assert.doesNotMatch(JSON.stringify(plan), /sw-bitexact/);
  assert.ok(plan.encoderArgs.includes('18M'));
  assert.ok(plan.encoderArgs.includes('320k'));
  assert.ok(plan.encoderArgs.includes('+faststart'));
  assert.equal(resolveWeddingStageForAction('apply_grade'), 'edit');
  assert.equal(resolveWeddingStageForAction('set_subtitle_editing'), 'edit');
  assert.equal(resolveWeddingStageForAction('run_output'), null);
});

function approvedWorkflow() {
  return {
    cuts: Array.from({ length: 26 }, (_, i) => ({
      slotId: `S${String(i + 1).padStart(2, '0')}`,
      state: i === 3 ? 'fallback' : 'approved',
    })),
  };
}

function weddingWithSubtitles(count = 8) {
  let state = createWeddingState();
  for (let i = 1; i <= count; i += 1) {
    state = applyWeddingAction(state, { action: 'add_subtitle', id: `s${i}`, text: `자막 ${i}`, slotId: 'S02' });
  }
  return state;
}

function goodLoudness(overrides = {}) {
  return {
    source: 'ebur128',
    input: { integratedLufs: -24.2, truePeakDbtp: -12.0 },
    output: { integratedLufs: -14.1, truePeakDbtp: -3.2, lra: 2.0 },
    integratedLufs: -14.1,
    truePeakDbtp: -3.2,
    target: { integratedLufs: -14, toleranceLufs: 1.0, truePeakMaxDbtp: -1.0 },
    pass: true,
    normalizedWav: 'store/wedding_w4_master_norm.wav',
    ...overrides,
  };
}

function goodReport(overrides = {}) {
  return {
    ok: true,
    pass: true,
    outputPath: 'out/renders/wedding_w4/wedding_w4_final.mp4',
    sha256: 'abc123',
    bytes: 123456,
    encode: { passes: 2, targetBitrateMbps: 18, rateControl: 'VBR', faststart: true },
    ffprobe: {
      format: { formatName: 'mov,mp4,m4a,3gp,3g2,mj2', duration: 141.0, size: 123456 },
      video: {
        codec: 'h264', profile: 'High', level: 42, width: 1920, height: 1080,
        fps: '24/1', nbFrames: 3384, bitRate: 18_100_000, pixFmt: 'yuv420p',
      },
      audio: { codec: 'aac', sampleRate: 48000, channels: 2, bitRate: 320_500 },
    },
    ebur128: { integratedLufs: -14.05, truePeakDbtp: -2.4, lra: 1.2, pass: true },
    blackLeader: { beforeFrames: 72, afterFrames: 72, beforeMaxLuma: 0.1, afterMaxLuma: 0.2, pass: true },
    faststart: true,
    reportPath: 'out/renders/wedding_w4/wedding_w4_output_report.json',
    ...overrides,
  };
}

test('W4 output preset lock matches exact screening spec and pending visual approval is separated', () => {
  assert.equal(W4_OUTPUT_PRESET.locked, true);
  assert.equal(W4_OUTPUT_PRESET.container, 'mp4');
  assert.deepEqual({ ...W4_OUTPUT_PRESET.video }, {
    codec: 'h264', profile: 'High', level: '4.2', levelNumber: 42,
    width: 1920, height: 1080, fps: 24, rateControl: 'VBR', passes: 2,
    bitrateMbps: 18, pixFmt: 'yuv420p', colorSpace: 'bt709',
    colorPrimaries: 'bt709', colorTransfer: 'bt709',
  });
  assert.deepEqual({ ...W4_OUTPUT_PRESET.audio }, {
    codec: 'aac', sampleRate: 48000, channels: 2, bitrateKbps: 320,
  });
  assert.equal(W4_OUTPUT_PRESET.faststart, true);
  assert.equal(W4_OUTPUT_PRESET.blackLeader.beforeSeconds, 3);
  assert.equal(W4_OUTPUT_PRESET.blackLeader.afterSeconds, 3);
  assert.equal(W4_OUTPUT_PRESET.blackLeader.beforeFrames, 72);
  assert.equal(W4_OUTPUT_PRESET.blackLeader.afterFrames, 72);
  assert.equal(W4_OUTPUT_PRESET.blackLeader.pendingApproval, true);
  assert.equal(W4_OUTPUT_PRESET.blackLeader.source, W4_PENDING_APPROVAL);
  assert.equal(W4_OUTPUT_PRESET.loudness.targetLufs, -14);
  assert.equal(W4_OUTPUT_PRESET.loudness.toleranceLufs, 1.0);
  assert.equal(W4_OUTPUT_PRESET.loudness.truePeakMaxDbtp, -1.0);
  assert.equal(W4_OUTPUT_PRESET.loudness.pendingApproval, true);
  assert.equal(W4_OUTPUT_PRESET.safeZone.percent, 15);
  assert.equal(W4_OUTPUT_PRESET.safeZone.width, 1344);
  assert.equal(W4_OUTPUT_PRESET.safeZone.height, 756);
  assert.equal(W4_OUTPUT_PRESET.safeZone.pendingApproval, true);
  const state = createWeddingState();
  assert.equal(state.w4.presetLocked, true);
  assert.equal(state.w4.outputPreset.video.profile, 'High');
  assert.equal(state.w4.outputPreset.video.levelNumber, 42);
  assert.equal(state.w4.loudness, null);
  assert.equal(weddingSummary(state).w4.presetLocked, true);
});

test('W4 precheck: all 5 checks pass and any failure blocks output with reasons', () => {
  const workflow = approvedWorkflow();
  let state = weddingWithSubtitles(8);
  state = applyWeddingAction(state, { action: 'set_loudness_report', report: goodLoudness() });
  let precheck = buildOutputPrecheck(state, workflow);
  assert.equal(precheck.ok, true);
  assert.equal(precheck.passed, 5);
  assert.equal(precheck.total, 5);
  assert.deepEqual(precheck.checks.map((c) => c.id), [
    'cuts', 'blackLeader', 'safeZone', 'subtitleCounter', 'loudness',
  ]);
  assert.ok(precheck.checks.every((c) => c.pass === true));
  assert.deepEqual(precheck.reasons, []);

  // 1) unpassed cut
  const wfBad = approvedWorkflow();
  wfBad.cuts[2].state = 'review_pending';
  let r = buildOutputPrecheck(state, wfBad);
  assert.equal(r.ok, false);
  assert.equal(r.checks.find((c) => c.id === 'cuts').pass, false);
  assert.match(r.reasons.join(' '), /미통과 컷 1건/);

  // 2) black leader mismatch
  const badLeader = JSON.parse(JSON.stringify(state));
  badLeader.output.leaderAfterFrames = 48;
  r = buildOutputPrecheck(badLeader, workflow);
  assert.equal(r.ok, false);
  assert.equal(r.checks.find((c) => c.id === 'blackLeader').pass, false);
  assert.match(r.reasons.join(' '), /블랙리더/);

  // 3) safe zone mismatch
  const badSafe = JSON.parse(JSON.stringify(state));
  badSafe.typography.safeZone.width = 1200;
  r = buildOutputPrecheck(badSafe, workflow);
  assert.equal(r.ok, false);
  assert.equal(r.checks.find((c) => c.id === 'safeZone').pass, false);

  // 4) subtitle counter amber warning (10+)
  const tooMany = weddingWithSubtitles(10);
  const withLoud = applyWeddingAction(tooMany, { action: 'set_loudness_report', report: goodLoudness() });
  r = buildOutputPrecheck(withLoud, workflow);
  assert.equal(r.ok, false);
  assert.equal(r.checks.find((c) => c.id === 'subtitleCounter').pass, false);
  assert.match(r.reasons.join(' '), /자막 10회/);

  // 5) loudness missing or out of range
  const noLoud = weddingWithSubtitles(8);
  r = buildOutputPrecheck(noLoud, workflow);
  assert.equal(r.ok, false);
  assert.equal(r.checks.find((c) => c.id === 'loudness').pass, false);
  assert.match(r.reasons.join(' '), /라우드니스 측정·정규화 미실행/);

  const badLoud = applyWeddingAction(
    weddingWithSubtitles(8),
    { action: 'set_loudness_report', report: goodLoudness({ integratedLufs: -11.2, truePeakDbtp: -0.4 }) },
  );
  r = buildOutputPrecheck(badLoud, workflow);
  assert.equal(r.ok, false);
  assert.equal(r.checks.find((c) => c.id === 'loudness').pass, false);
  assert.match(r.reasons.join(' '), /라우드니스 기준 미달/);
});

test('wedding summary derives W4 outputBlocked from the supplied workflow precheck', () => {
  const workflow = approvedWorkflow();
  const blocked = weddingSummary(weddingWithSubtitles(8), workflow);
  assert.equal(blocked.w4.precheck.ok, false);
  assert.equal(blocked.w4.outputBlocked, true);

  const readyState = applyWeddingAction(
    weddingWithSubtitles(8),
    { action: 'set_loudness_report', report: goodLoudness() },
  );
  const ready = weddingSummary(readyState, workflow);
  assert.equal(ready.w4.precheck.ok, true);
  assert.equal(ready.w4.outputBlocked, false);
  assert.equal(w4Summary(readyState, workflow).outputBlocked, false);
});

test('W4 loudness report normalization enforces -14 LUFS ±1.0 and TP <= -1.0 dBTP', () => {
  const ok = normalizeLoudnessReport(goodLoudness());
  assert.equal(ok.pass, true);
  assert.equal(ok.integratedLufs, -14.1);
  assert.equal(ok.truePeakDbtp, -3.2);
  assert.equal(normalizeLoudnessReport({ output: { integratedLufs: -12.5, truePeakDbtp: -2.0 } }).pass, false);
  assert.equal(normalizeLoudnessReport({ output: { integratedLufs: -14.0, truePeakDbtp: -0.5 } }).pass, false);
  assert.equal(normalizeLoudnessReport({ output: { integratedLufs: -14.0, truePeakDbtp: -1.0 } }).pass, true);
  assert.equal(normalizeLoudnessReport(null), null);
});

test('W4 output verification report checks ffprobe, 2-pass 18Mbps, AAC 320k, faststart, black leader, ebur128', () => {
  const good = verifyOutputReport(goodReport());
  assert.equal(good.ok, true);
  assert.equal(good.passed, 8);
  assert.equal(good.total, 8);
  const badProfile = verifyOutputReport(goodReport({ ffprobe: { ...goodReport().ffprobe, video: { ...goodReport().ffprobe.video, level: 41 } } }));
  assert.equal(badProfile.ok, false);
  assert.match(badProfile.reasons.join(' '), /H\.264 High@L4\.2/);
  const badAudio = verifyOutputReport(goodReport({ ffprobe: { ...goodReport().ffprobe, audio: { ...goodReport().ffprobe.audio, bitRate: 240000 } } }));
  assert.equal(badAudio.ok, false);
  assert.match(badAudio.reasons.join(' '), /AAC 48kHz 320kbps/);
  const badFaststart = verifyOutputReport(goodReport({ faststart: false }));
  assert.equal(badFaststart.ok, false);
  const badLoud = verifyOutputReport(goodReport({ ebur128: { integratedLufs: -12.8, truePeakDbtp: -0.6, pass: true } }));
  assert.equal(badLoud.ok, false);
  const noReport = verifyOutputReport(null);
  assert.equal(noReport.ok, false);
});

test('W4 actions persist through normalizeWeddingState and API/MCP/recipe transports support output + report', async () => {
  let state = createWeddingState();
  state = applyWeddingAction(state, { action: 'set_loudness_report', report: { ...goodLoudness(), ...goodReport().ebur128, masterSha256: 'a'.repeat(64), masterAssetId: 'selected-master', masterPath: 'audio/master.wav' } });
  state = { ...state, w4: { ...state.w4, report: goodReport() } };
  assert.equal(state.w4.loudness.pass, true);
  assert.equal(state.w4.report.pass, true);
  const restored = JSON.parse(JSON.stringify(state));
  const norm = normalizeW4State(restored.w4);
  assert.equal(norm.loudness.masterSha256, 'a'.repeat(64));
  assert.equal(norm.loudness.masterPath, 'audio/master.wav');
  assert.equal(norm.loudness.masterAssetId, 'selected-master');
  const changed = applyWeddingAction(state, { action: 'set_loudness_report', report: goodLoudness() });
  assert.equal(w4Summary(changed).outputPassed, false);
  assert.equal(changed.w4.report, null);
  assert.equal(norm.loudness.integratedLufs, -14.05);
  assert.equal(norm.loudness.truePeakDbtp, -2.4);
  assert.equal(norm.report.ffprobe.video.level, 42);
  assert.equal(normalizeW4State(null).presetLocked, true);
  assert.deepEqual(normalizeW4State(null), createDefaultW4State());
  assert.equal(w4Summary(state).outputPassed, true);
  const locked = applyWeddingAction(state, { action: 'lock_output_preset' });
  assert.equal(locked.w4.presetLocked, true);
  const cleared = applyWeddingAction(locked, { action: 'clear_output_report' });
  assert.equal(cleared.w4.report, null);
  assert.throws(
    () => applyWeddingAction(state, { action: 'set_loudness_report', report: null }),
    (e) => e.code === W4_ERROR_CODES.LOUDNESS_REPORT_INVALID,
  );
  assert.throws(
    () => applyWeddingAction(state, { action: 'set_output_report', report: goodReport() }),
  );

  assert.deepEqual([...WEDDING_TRANSPORTS], ['api', 'mcp', 'recipe']);
  const action = { action: 'get_output_report' };
  const api = buildWeddingCall('api', action);
  const mcp = buildWeddingCall('mcp', action);
  const recipe = buildWeddingCall('recipe', action);
  assert.deepEqual(api.payload, mcp.payload);
  assert.deepEqual(mcp.payload, recipe.payload);
  assert.equal(mcp.tool, 'montacut.wedding');

  const seen = [];
  const adapter = async (call) => {
    seen.push(call);
    if (call.payload.action === 'run_output') {
      return { ok: true, state: { ...state, w4: { ...state.w4, report: goodReport() } }, report: goodReport() };
    }
    return { ok: true, state, report: goodReport() };
  };
  const runResp = await runWeddingRecipe({ action: 'run_output' }, adapter);
  assert.equal(runResp.response.report.pass, true);
  assert.equal(seen[0].transport, 'recipe');
  assert.throws(() => applyWeddingRecipe(state, { action: ' set_output_report ', report: goodReport() }));
  assert.equal(w4Summary(runResp.response.state).outputPassed, true);
  const clearedRecipe = applyWeddingRecipe(runResp.response.state, { action: 'clear_output_report' });
  assert.equal(clearedRecipe.state.w4.report, null);
  assert.equal(clearedRecipe.summary.w4.outputPassed, false);
});

test('W4 report generation survives normalization and advances on report actions', () => {
  let state = createWeddingState();
  assert.equal(normalizeW4State({}).reportGeneration, 0);
  let generation = 0;
  for (const action of ['set_loudness_report', 'clear_output_report', 'clear_loudness_report']) {
    state = applyWeddingAction(state, { action, report: action === 'set_loudness_report' ? goodLoudness() : goodReport() });
    assert.equal(normalizeW4State(state.w4).reportGeneration, ++generation);
  }
  const reset = applyWeddingAction(state, { action: 'reset' });
  assert.equal(reset.w4.reportGeneration, generation + 1);
  assert.equal(reset.w4.report, null);
});

test('B3 deliver gate requires human finalize, w4Export passed, verified report PASS and matching revision', () => {
  const workflow = { finalize: { done: true, by: 'human' } };
  const report = goodReport({
    checks: [{ id: 'container', pass: true }, { id: 'ebur128', pass: true }],
  });
  const exportInfo = { status: 'passed', projectRevision: 7, verifiedReport: report };
  const state = { w4: { loudness: goodLoudness(), report, w4Export: exportInfo } };
  assert.equal(buildDeliverGate(state, workflow, 7).ok, true);
  const missingFinalize = buildDeliverGate(state, { finalize: { done: false, by: null } }, 7);
  assert.equal(missingFinalize.ok, false);
  assert.ok(missingFinalize.reasons.some((r) => r.includes('마감 확정')));
  const missingExport = buildDeliverGate({ w4: { loudness: goodLoudness(), report, w4Export: null } }, workflow, 7);
  assert.equal(missingExport.ok, false);
  assert.ok(missingExport.reasons.some((r) => r.includes('w4Export.status')));
  const badReport = buildDeliverGate({ w4: { ...state.w4, w4Export: { ...exportInfo, verifiedReport: { ...report, ebur128: { ...report.ebur128, pass: false } } } } }, workflow, 7);
  assert.equal(badReport.ok, false);
  assert.equal(badReport.verifiedReportPassed, false);
  const revMismatch = buildDeliverGate(state, workflow, 8);
  assert.equal(revMismatch.ok, false);
  assert.equal(revMismatch.revisionMatch, false);
});
