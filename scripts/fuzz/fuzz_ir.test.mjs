import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createRng, normalizeSeed } from './rng.mjs';
import {
  checkInvariants,
  cloneProject,
  clipTlFrames,
  loadBaseProject,
  timeOfFrame,
  uniqueViolationKinds,
} from './model.mjs';
import { applyCommand } from './commands.mjs';
import { shrinkCommands } from './shrink.mjs';
import { replayCommands, runFuzz } from './runner.mjs';

const SCRIPT = fileURLToPath(new URL('./fuzz_ir.mjs', import.meta.url));

function base() {
  return loadBaseProject();
}

function applyOk(project, command) {
  const result = applyCommand(project, command);
  assert.equal(result.accepted, true, `expected accepted: ${JSON.stringify(result.diagnostics)}`);
  const inv = checkInvariants(result.project, {
    before: project,
    command,
    directClipIds: result.directClipIds,
  });
  assert.equal(inv.ok, true, `invariants: ${JSON.stringify(inv.violations)}`);
  return result.project;
}

function applyRejected(project, command) {
  const result = applyCommand(project, command);
  assert.equal(result.accepted, false, `expected rejected: ${JSON.stringify(command)}`);
  assert.equal(result.project.current_rev, project.current_rev);
  return result;
}

function unlockClip(project, clipId) {
  let current = project;
  for (const lock of project.lock_table.filter((l) => l.scope.clip_ids.includes(clipId))) {
    current = applyOk(current, { type: 'UnlockHard', lock_id: lock.lock_id });
  }
  return current;
}

test('seeded RNG is reproducible and bounded', () => {
  const a = createRng('cb-fuzz-seed');
  const b = createRng('cb-fuzz-seed');
  const c = createRng('other-seed');
  const seqA = Array.from({ length: 20 }, () => a.nextUint32());
  const seqB = Array.from({ length: 20 }, () => b.nextUint32());
  const seqC = Array.from({ length: 20 }, () => c.nextUint32());
  assert.deepEqual(seqA, seqB);
  assert.notDeepEqual(seqA, seqC);
  assert.equal(normalizeSeed('cb-fuzz-seed'), normalizeSeed('cb-fuzz-seed'));
  const rng = createRng(42);
  for (let i = 0; i < 200; i += 1) {
    const value = rng.int(-3, 5);
    assert.ok(value >= -3 && value <= 5);
  }
});

test('base synthetic IR project passes all invariants', () => {
  const project = base();
  const inv = checkInvariants(project);
  assert.equal(inv.ok, true, JSON.stringify(inv.violations));
});

test('invariants detect overlap, lock violation, total length and reference corruption', () => {
  const project = base();

  const overlapResult = applyCommand(project, { type: 'CorruptState', kind: 'overlap' });
  assert.equal(overlapResult.accepted, true);
  const overlapInv = checkInvariants(overlapResult.project);
  assert.ok(uniqueViolationKinds(overlapInv.violations).includes('time_overlap'));

  const lockResult = applyCommand(project, { type: 'CorruptState', kind: 'lock' });
  const lockInv = checkInvariants(lockResult.project, {
    before: project,
    command: { type: 'CorruptState', kind: 'lock' },
    directClipIds: [],
  });
  assert.ok(uniqueViolationKinds(lockInv.violations).includes('lock_violation'));

  const lengthResult = applyCommand(project, { type: 'CorruptState', kind: 'length' });
  const lengthInv = checkInvariants(lengthResult.project);
  assert.ok(uniqueViolationKinds(lengthInv.violations).includes('total_length'));

  const referenceResult = applyCommand(project, { type: 'CorruptState', kind: 'reference' });
  const referenceInv = checkInvariants(referenceResult.project);
  assert.ok(uniqueViolationKinds(referenceInv.violations).includes('reference_integrity'));
});

test('split, roll and replace respect HARD_LOCK until unlocked', () => {
  let project = base();
  const lockedSplit = applyRejected(project, {
    type: 'SplitClip',
    clip_id: 'clp_expr_F',
    split_frame: 270,
    left_clip_id: 'clp_expr_F_l',
    right_clip_id: 'clp_expr_F_r',
  });
  assert.ok(uniqueViolationKinds(lockedSplit.violations).includes('lock_violation'));

  const lockedRoll = applyRejected(project, {
    type: 'RollEdit',
    left_clip_id: 'clp_expr_F',
    right_clip_id: 'clp_dance_D',
    new_boundary_frame: 298,
  });
  assert.ok(uniqueViolationKinds(lockedRoll.violations).includes('lock_violation'));

  project = unlockClip(project, 'clp_expr_F');
  const beforeClips = project.timeline.clips.length;
  project = applyOk(project, {
    type: 'SplitClip',
    clip_id: 'clp_expr_F',
    split_frame: 270,
    left_clip_id: 'clp_expr_F_l',
    right_clip_id: 'clp_expr_F_r',
  });
  assert.equal(project.timeline.clips.length, beforeClips + 1);
  assert.equal(project.timeline.clips.find((c) => c.clip_id === 'clp_expr_F_l').origin.created_by, 'split_preserve');

  project = applyOk(project, {
    type: 'RollEdit',
    left_clip_id: 'clp_expr_F_l',
    right_clip_id: 'clp_expr_F_r',
    new_boundary_frame: 268,
  });
  assert.equal(clipTlFrames(project, project.timeline.clips.find((c) => c.clip_id === 'clp_expr_F_l')).end, 268);

  const replace = applyOk(project, {
    type: 'ReplaceSameLength',
    target_clip_id: 'clp_intro_I',
    new_clip_id: 'clp_intro_replaced',
    new_asset_id: 'ast_vocal_S',
    src_start_frame: 0,
    src_end_frame: 240,
    speed: { num: 1, den: 1 },
    speed_approved: false,
    new_audio_muted: true,
  });
  assert.equal(replace.timeline.clips.find((c) => c.clip_id === 'clp_intro_replaced').asset_id, 'ast_vocal_S');

  const quarantined = applyRejected(project, {
    type: 'ReplaceSameLength',
    target_clip_id: 'clp_intro_I',
    new_clip_id: 'clp_bad_replace',
    new_asset_id: 'ast_bad_take',
    src_start_frame: 0,
    src_end_frame: 60,
    speed: { num: 1, den: 1 },
    speed_approved: false,
    new_audio_muted: true,
  });
  assert.ok(quarantined.diagnostics.some((d) => d.kind === 'asset_policy' || d.primary_code === 'UNUSABLE_OR_ISOLATED'));
});

test('guide/disallowed audio role output policy does not reject edit commands', () => {
  const shorts = loadBaseProject(path.resolve('fixtures/synthetic/exchange/shorts.project.json'));
  const project = cloneProject(shorts);
  // Keep the pre-existing shorts lock scope consistent with its speaker clip [0,180).
  const pauseLock = project.lock_table.find((l) => l.lock_id === 'lck_pause');
  pauseLock.scope.tl_range = {
    start: timeOfFrame(0, project.timeline.sequence.fps),
    end: timeOfFrame(180, project.timeline.sequence.fps),
  };
  project.assets.find((a) => a.asset_id === 'ast_bgm').role = 'master_audio';
  const edited = applyOk(project, {
    type: 'SetClipAudioMix',
    clip_id: 'clp_bgm',
    gain_milli_db: -600,
    muted: false,
    fade_in_frames: 0,
    fade_out_frames: 0,
  });
  const bgm = edited.timeline.clips.find((c) => c.clip_id === 'clp_bgm');
  assert.equal(bgm.audio_link.muted, false);
  assert.equal(bgm.audio_link.gain_milli_db, -600);
});

test('trim/delete on an unlocked guide clip then insert accepts and stays invariant-clean', () => {
  let project = base();
  project = applyOk(project, {
    type: 'TrimEdge',
    clip_id: 'clp_vocal_guide',
    edge: 'end',
    new_frame: 860,
    ripple: false,
  });
  const guide = project.timeline.clips.find((c) => c.clip_id === 'clp_vocal_guide');
  assert.equal(clipTlFrames(project, guide).end, 860);

  project = applyOk(project, {
    type: 'InsertClip',
    track_id: 'trk_a_vocal_guide',
    at_frame: 860,
    asset_id: 'ast_vocal_guide',
    src_start_frame: 0,
    src_end_frame: 40,
    new_clip_id: 'clp_guide_insert',
    ripple: false,
  });
  assert.ok(project.timeline.clips.some((c) => c.clip_id === 'clp_guide_insert'));

  project = applyOk(project, {
    type: 'DeleteClip',
    clip_id: 'clp_vocal_guide',
    ripple: false,
  });
  assert.equal(project.timeline.clips.some((c) => c.clip_id === 'clp_vocal_guide'), false);
});

test('overwrite, move and candidate bundle adoption preserve primary total length', () => {
  let project = base();
  project = applyOk(project, {
    type: 'OverwriteClip',
    track_id: 'trk_v1',
    tl_start_frame: 320,
    tl_end_frame: 380,
    asset_id: 'ast_dance_A',
    src_start_frame: 0,
    src_end_frame: 60,
    new_clip_id: 'clp_overwrite_mid',
  });
  assert.ok(project.timeline.clips.some((c) => c.clip_id === 'clp_overwrite_mid'));

  // Move the last clip before the previous clip: reorders end_G/end_E.
  project = applyOk(project, {
    type: 'MoveClip',
    clip_id: 'clp_end_G',
    to_frame: 840,
  });
  const endG = project.timeline.clips.find((c) => c.clip_id === 'clp_end_G');
  assert.equal(clipTlFrames(project, endG).start, 840);

  project = applyOk(project, {
    type: 'ApplyCandidateBundle',
    branch_id: 'br_fuzz_1',
    bundle_id: 'bnd_fuzz_1',
    ops: [
      {
        op_type: 'SPLIT_CLIP',
        target_clip_id: 'clp_intro_I',
        split_frame: 120,
        resulting_clip_ids: ['clp_bundle_intro_l', 'clp_bundle_intro_r'],
      },
      {
        op_type: 'REPLACE_CLIP',
        target_clip_id: 'clp_conn_B',
        new_clip_id: 'clp_bundle_conn',
        new_asset_id: 'ast_vocal_S',
        src_start_frame: 0,
        src_end_frame: 180,
        new_speed: { num: 1, den: 1 },
        speed_approved: false,
        new_audio_muted: true,
      },
    ],
  });
  assert.equal(project.active_branch_id, 'br_fuzz_1');
  assert.ok(project.timeline.clips.some((c) => c.clip_id === 'clp_bundle_intro_l'));
  assert.ok(project.timeline.clips.some((c) => c.clip_id === 'clp_bundle_conn'));
});

test('candidate bundle rejection is atomic', () => {
  const project = base();
  const beforeCount = project.timeline.clips.length;
  const result = applyRejected(project, {
    type: 'ApplyCandidateBundle',
    branch_id: 'br_fail',
    bundle_id: 'bnd_fail',
    ops: [
      { op_type: 'DELETE_CLIP', target_clip_id: 'clp_vocal_guide', ripple: false },
      {
        op_type: 'SPLIT_CLIP',
        target_clip_id: 'clp_expr_F',
        split_frame: 270,
        resulting_clip_ids: ['clp_fail_l', 'clp_fail_r'],
      },
    ],
  });
  assert.ok(uniqueViolationKinds(result.violations).includes('lock_violation'));
  assert.equal(project.timeline.clips.length, beforeCount);
  assert.ok(project.timeline.clips.some((c) => c.clip_id === 'clp_vocal_guide'));
});

test('locks: create, AI_GUARD direct edit updates fingerprint, unlock removes CPS entry', () => {
  let project = base();
  const lock = {
    lock_id: 'lck_fuzz_ai',
    lock_code: 'LOCK-03',
    lock_type: 'VISUAL_SELECTION',
    strength: 'AI_GUARD',
    scope: {
      track_ids: ['trk_v1'],
      clip_ids: ['clp_dance_D'],
      tl_range: cloneProject(project).timeline.clips.find((c) => c.clip_id === 'clp_dance_D').tl_range,
      edge_times: [],
    },
    constraints: {
      sync_policy: null,
      anchor_ids: [],
      tolerance_frames: 0,
      allow_speed_change: false,
      allow_ripple_shift: false,
      guard_adjacent_transition: true,
      guard_audio_overlap: true,
      guard_speed_ramp: true,
      preserve_clip_id: true,
      relative_anchor: null,
    },
    created_at_rev: 0,
    created_by: 'test',
    reason: 'ai guard test',
  };
  project = applyOk(project, { type: 'SetAiGuard', lock, origin_case: 'TEST' });
  assert.ok(project.cumulative_protected_set.protected_lock_id_set.includes('lck_fuzz_ai'));
  const beforeFp = project.cumulative_protected_set.entries.find((e) => e.lock_id === 'lck_fuzz_ai').frame_fingerprint;

  project = applyOk(project, {
    type: 'SetClipTransform',
    clip_id: 'clp_dance_D',
    transform: {
      x_micro: 1234,
      y_micro: 0,
      scale_x_micro: 1_000_000,
      scale_y_micro: 1_000_000,
      crop: { top_micro: 0, right_micro: 0, bottom_micro: 0, left_micro: 0 },
      opacity_micro: 1_000_000,
      keyframes: [],
    },
  });
  const afterFp = project.cumulative_protected_set.entries.find((e) => e.lock_id === 'lck_fuzz_ai').frame_fingerprint;
  assert.notEqual(beforeFp, afterFp);

  const deleted = applyRejected(project, { type: 'DeleteClip', clip_id: 'clp_dance_D', ripple: false });
  assert.ok(uniqueViolationKinds(deleted.violations).includes('lock_violation'));

  project = applyOk(project, { type: 'UnlockHard', lock_id: 'lck_fuzz_ai' });
  assert.equal(project.lock_table.some((l) => l.lock_id === 'lck_fuzz_ai'), false);
  assert.equal(project.cumulative_protected_set.protected_lock_id_set.includes('lck_fuzz_ai'), false);
});

test('track policy, promote, markers, audio mix and subtitles are covered', () => {
  let project = base();
  project = applyOk(project, {
    type: 'SetTrackExportEnabled',
    track_id: 'trk_a_vocal_guide',
    enabled: true,
  });
  project = applyOk(project, { type: 'SetTrackExportEnabled', track_id: 'trk_a_vocal_guide', enabled: false });
  project = applyOk(project, { type: 'SetTrackMagneticMode', track_id: 'trk_a_vocal_guide', enabled: false });

  project = applyOk(project, { type: 'PromoteAsset', asset_id: 'ast_reserve_take' });
  assert.equal(project.assets.find((a) => a.asset_id === 'ast_reserve_take').pool_status, 'active_valid');
  const badPromote = applyRejected(project, { type: 'PromoteAsset', asset_id: 'ast_bad_take' });
  assert.ok(badPromote.diagnostics.length > 0);

  project = applyOk(project, {
    type: 'SetClipAudioMix',
    clip_id: 'clp_intro_I',
    gain_milli_db: -1500,
    muted: true,
    fade_in_frames: 2,
    fade_out_frames: 3,
  });
  assert.equal(project.timeline.clips.find((c) => c.clip_id === 'clp_intro_I').audio_link.gain_milli_db, -1500);

  const beat = {
    beat_id: 'beat_fuzz',
    kind: 'choreo_cue',
    time: timeOfFrame(300, project.timeline.sequence.fps),
    bar_index: null,
    beat_in_bar: null,
    is_downbeat: null,
    cut_intent: true,
    source: 'manual',
    human_verified: false,
  };
  project = applyOk(project, { type: 'UpsertBeatMarker', beat });
  assert.ok(project.timeline.markers.beats.some((b) => b.beat_id === 'beat_fuzz'));
  project = applyOk(project, { type: 'DeleteBeatMarker', beat_id: 'beat_fuzz' });
  assert.equal(project.timeline.markers.beats.some((b) => b.beat_id === 'beat_fuzz'), false);

  project = applyOk(project, { type: 'VerifyVocalAnchor', anchor_id: 'vsync_S60_660' });
  assert.equal(project.timeline.markers.vocal_sync_anchors[0].verified_by, 'human');

  // Add a subtitle track to exercise subtitle commands.
  project.timeline.tracks.push({
    track_id: 'trk_sub_test',
    kind: 'subtitle',
    order: 4,
    magnetic_mode: false,
    muted: false,
    export_enabled: true,
  });
  project = applyOk(project, {
    type: 'AddSubtitle',
    subtitle_id: 'sub_fuzz',
    track_id: 'trk_sub_test',
    tl_start_frame: 10,
    tl_end_frame: 40,
    text: 'hello',
    language: 'ko',
    font_sha256: null,
  });
  project = applyOk(project, {
    type: 'UpdateSubtitle',
    subtitle_id: 'sub_fuzz',
    new_tl_start_frame: 20,
    new_tl_end_frame: 50,
    new_text: 'updated',
  });
  assert.equal(project.timeline.subtitles[0].text, 'updated');
  project = applyOk(project, { type: 'DeleteSubtitle', subtitle_id: 'sub_fuzz' });
  assert.equal(project.timeline.subtitles.length, 0);
});

test('shrink reduces a failing sequence to a 1-minimal reproducer', () => {
  const project = base();
  const fps = project.timeline.sequence.fps;
  const commands = [];
  for (let i = 0; i < 16; i += 1) {
    commands.push({
      type: 'UpsertBeatMarker',
      beat: {
        beat_id: `shrink_beat_${i}`,
        kind: 'choreo_cue',
        time: timeOfFrame(i * 10, fps),
        bar_index: null,
        beat_in_bar: null,
        is_downbeat: null,
        cut_intent: false,
        source: 'manual',
        human_verified: false,
      },
    });
  }
  commands.splice(8, 0, { type: 'CorruptState', kind: 'lock' });
  const shrunk = shrinkCommands(commands, (candidate) => replayCommands(project, candidate), {
    isFailure: (result) => result.ok === false && result.violations.some((v) => v.kind === 'lock_violation'),
  });
  assert.equal(shrunk.result.ok, false);
  assert.equal(shrunk.commands.length, 1);
  assert.equal(shrunk.commands[0].type, 'CorruptState');

  // A generic predicate requiring two commands keeps exactly those two.
  const sequence = [
    { id: 'noise1' },
    { id: 'A' },
    { id: 'noise2' },
    { id: 'noise3' },
    { id: 'B' },
    { id: 'noise4' },
  ];
  const two = shrinkCommands(
    sequence,
    (candidate) => {
      const ids = new Set(candidate.map((c) => c.id));
      const ok = !(ids.has('A') && ids.has('B'));
      return { ok, violations: ok ? [] : [{ kind: 'test' }] };
    },
    { isFailure: (result) => result.ok === false }
  );
  assert.deepEqual(two.commands.map((c) => c.id), ['A', 'B']);
});

test('fuzz campaigns are deterministic and failures shrink into JSON reports', () => {
  const a = runFuzz({ seed: 20261215, steps: 40, runs: 3 });
  const b = runFuzz({ seed: 20261215, steps: 40, runs: 3 });
  assert.deepEqual(a, b);
  assert.equal(a.ok, true, JSON.stringify(a.failures));
  assert.ok(a.stats.accepted > 0);
  assert.ok(a.stats.total_commands === 120);

  const failed = runFuzz({ seed: 20261215, steps: 30, runs: 1, fault: 'lock' });
  assert.equal(failed.ok, false);
  assert.equal(failed.failures.length, 1);
  const failure = failed.failures[0];
  assert.ok(failure.failure_kinds.includes('lock_violation'));
  assert.ok(failure.shrunk_command_count < failure.original_command_count);
  assert.equal(failure.shrunk_replay_ok, false);
  assert.ok(failure.shrunk_commands.some((c) => c.type === 'CorruptState'));
  const serialized = JSON.stringify(failed);
  assert.equal(JSON.parse(serialized).failures.length, 1);
});

test('CLI exits 0 on clean runs and 1 on injected failures, with JSON output', () => {
  const clean = spawnSync(
    process.execPath,
    [SCRIPT, '--seed', '7', '--steps', '25', '--runs', '2', '--json'],
    { encoding: 'utf8' }
  );
  assert.equal(clean.status, 0, clean.stderr);
  const cleanReport = JSON.parse(clean.stdout);
  assert.equal(cleanReport.ok, true);
  assert.equal(cleanReport.runs, 2);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-fuzz-'));
  const outPath = path.join(tempDir, 'report.json');
  try {
    const failed = spawnSync(
      process.execPath,
      [SCRIPT, '--seed', '7', '--steps', '20', '--runs', '1', '--fault', 'overlap', '--out', outPath],
      { encoding: 'utf8' }
    );
    assert.equal(failed.status, 1, failed.stderr);
    assert.match(failed.stdout, /IR_FUZZ_FAIL/);
    const report = JSON.parse(fs.readFileSync(outPath, 'utf8'));
    assert.equal(report.ok, false);
    assert.ok(report.failures[0].failure_kinds.includes('time_overlap'));
    assert.ok(report.failures[0].shrunk_command_count <= report.failures[0].original_command_count);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
