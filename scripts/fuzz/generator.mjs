/**
 * State-aware command generator for the IR command fuzz harness.
 * Commands are shaped like montacut-core ManualCommand plus candidate bundle
 * adoption, with frame-indexed time fields for deterministic replay.
 */

import {
  assetWindowFrames,
  clipTlFrames,
  fpsOf,
  frameOfTime,
  rangeOfFrames,
  targetFramesOf,
  timeOfFrame,
} from './model.mjs';

export function createGeneratorState(project) {
  const ids = new Set();
  for (const a of project.assets ?? []) ids.add(a.asset_id);
  for (const t of project.timeline?.tracks ?? []) ids.add(t.track_id);
  for (const c of project.timeline?.clips ?? []) ids.add(c.clip_id);
  for (const s of project.timeline?.subtitles ?? []) ids.add(s.subtitle_id);
  for (const l of project.lock_table ?? []) ids.add(l.lock_id);
  for (const b of project.timeline?.markers?.beats ?? []) ids.add(b.beat_id);
  let counter = 0;
  return {
    nextId(prefix = 'fz') {
      let id;
      do {
        counter += 1;
        id = `${prefix}_${counter}`;
      } while (ids.has(id));
      ids.add(id);
      return id;
    },
    reserve(id) {
      ids.add(id);
      return id;
    },
  };
}

function fpsAndTarget(project) {
  const fps = fpsOf(project);
  const target = targetFramesOf(project);
  return { fps, target };
}

function findTrack(project, id) {
  return project.timeline.tracks.find((t) => t.track_id === id);
}

function findAsset(project, id) {
  return project.assets.find((a) => a.asset_id === id);
}

function isVideoTrack(kind) {
  return kind === 'video_primary' || kind === 'video_overlay';
}

function assetFitsTrack(asset, track) {
  if (isVideoTrack(track.kind)) return asset.media_kind === 'video' || asset.media_kind === 'image';
  if (track.kind === 'subtitle') return asset.media_kind === 'subtitle';
  if (typeof track.kind === 'string' && track.kind.startsWith('audio_')) return asset.media_kind === 'audio';
  return false;
}

function hardLockedClipIds(project) {
  const set = new Set();
  for (const lock of project.lock_table) {
    if (lock.strength === 'HARD_LOCK') {
      for (const id of lock.scope?.clip_ids ?? []) set.add(id);
    }
  }
  return set;
}

function allLockedClipIds(project) {
  const set = new Set();
  for (const lock of project.lock_table) {
    for (const id of lock.scope?.clip_ids ?? []) set.add(id);
  }
  return set;
}

function pickClip(project, rng, opts = {}) {
  const clips = project.timeline.clips.filter((c) => (opts.filter ? opts.filter(c) : true));
  if (clips.length === 0) return null;
  const locked = opts.avoidHardLocked ? hardLockedClipIds(project) : new Set();
  const unlocked = clips.filter((c) => !locked.has(c.clip_id));
  if (unlocked.length > 0 && rng.bool(opts.unlockedProbability ?? 0.75)) {
    return rng.pick(unlocked);
  }
  return rng.pick(clips);
}

function pickActiveAssetForTrack(project, track, rng, minFrames = 1, allowNonActive = false) {
  const candidates = project.assets.filter((asset) => {
    if (!assetFitsTrack(asset, track)) return false;
    if (!allowNonActive && asset.pool_status !== 'active_valid') return false;
    if (asset.status === 'offline' || asset.status === 'hash_mismatch') return false;
    const window = assetWindowFrames(project, asset);
    return window && window.end - window.start >= minFrames;
  });
  if (candidates.length === 0) return null;
  return rng.pick(candidates);
}

function randomSourceRange(project, asset, minLen, maxLen, rng) {
  const window = assetWindowFrames(project, asset);
  if (!window) return null;
  const available = window.end - window.start;
  if (available < minLen) return null;
  const upper = Math.min(maxLen, available);
  const len = rng.int(minLen, Math.max(minLen, upper));
  const start = rng.int(window.start, window.end - len);
  return { start, end: start + len };
}

function randomFrameRange(project, minLen, maxLen, rng) {
  const target = targetFramesOf(project);
  if (target === null || target < minLen) return null;
  const len = rng.int(minLen, Math.min(maxLen, target));
  const start = rng.int(0, target - len);
  return { start, end: start + len };
}

function makeLock(project, clip, lockId, strength, rng) {
  const fps = fpsOf(project);
  const range = clipTlFrames(project, clip);
  const lockCode = rng.bool(0.5) ? 'LOCK-03' : 'LOCK-04';
  const lockType = lockCode === 'LOCK-03' ? 'VISUAL_SELECTION' : 'BOUNDARY_MANUAL';
  return {
    lock_id: lockId,
    lock_code: lockCode,
    lock_type: lockType,
    strength,
    scope: {
      track_ids: [clip.track_id],
      clip_ids: [clip.clip_id],
      tl_range: range ? rangeOfFrames(range.start, range.end, fps) : structuredClone(clip.tl_range),
      edge_times: range ? [timeOfFrame(range.start, fps), timeOfFrame(range.end, fps)] : [],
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
    created_at_rev: project.current_rev ?? 0,
    created_by: 'fuzz',
    reason: 'fuzz generated lock',
  };
}

function makeBeat(project, beatId, frame, rng) {
  const fps = fpsOf(project);
  const kinds = ['downbeat_grid', 'choreo_cue', 'part_boundary'];
  const sources = ['manual', 'auto', 'document_cue'];
  return {
    beat_id: beatId,
    kind: rng.pick(kinds),
    time: timeOfFrame(frame, fps),
    bar_index: rng.bool(0.5) ? rng.int(0, 64) : null,
    beat_in_bar: rng.bool(0.5) ? rng.int(0, 3) : null,
    is_downbeat: rng.bool(0.5) ? rng.bool(0.5) : null,
    cut_intent: rng.bool(0.6),
    source: rng.pick(sources),
    human_verified: rng.bool(0.5),
  };
}

function randomTransform(rng) {
  const scaleX = rng.int(500_000, 1_500_000);
  const scaleY = rng.int(500_000, 1_500_000);
  const cropTop = rng.int(0, 100_000);
  const cropBottom = rng.int(0, 100_000);
  const cropLeft = rng.int(0, 100_000);
  const cropRight = rng.int(0, 100_000);
  return {
    x_micro: rng.int(-200_000, 200_000),
    y_micro: rng.int(-200_000, 200_000),
    scale_x_micro: scaleX,
    scale_y_micro: scaleY,
    crop: {
      top_micro: cropTop,
      right_micro: cropRight,
      bottom_micro: cropBottom,
      left_micro: cropLeft,
    },
    opacity_micro: rng.int(0, 1_000_000),
    keyframes: [],
  };
}

function genInsertClip(project, rng, state) {
  const { fps, target } = fpsAndTarget(project);
  const tracks = project.timeline.tracks.filter((t) => t.kind !== 'subtitle');
  if (tracks.length === 0 || target === null) return null;
  // Prefer non-primary tracks so ripple inserts can be accepted; still exercise primary.
  const nonPrimary = tracks.filter((t) => t.kind !== 'video_primary');
  const track = nonPrimary.length > 0 && rng.bool(0.75) ? rng.pick(nonPrimary) : rng.pick(tracks);
  const asset = pickActiveAssetForTrack(project, track, rng, 2, rng.bool(0.15));
  if (!asset) return null;
  const src = randomSourceRange(project, asset, 2, 30, rng);
  if (!src) return null;
  const len = src.end - src.start;
  if (len > target) return null;
  const at = rng.int(0, target - len);
  return {
    type: 'InsertClip',
    track_id: track.track_id,
    at_frame: at,
    asset_id: asset.asset_id,
    src_start_frame: src.start,
    src_end_frame: src.end,
    new_clip_id: state.nextId('clp_ins'),
    ripple: rng.bool(0.5),
  };
}

function genOverwriteClip(project, rng, state) {
  const { fps, target } = fpsAndTarget(project);
  const clips = project.timeline.clips;
  if (clips.length === 0 || target === null) return null;
  const clip = pickClip(project, rng, { avoidHardLocked: true, unlockedProbability: 0.8 });
  const track = findTrack(project, clip.track_id);
  if (!track) return null;
  const range = clipTlFrames(project, clip);
  if (!range) return null;
  const clipLen = range.end - range.start;
  const asset = pickActiveAssetForTrack(project, track, rng, 1, rng.bool(0.1));
  if (!asset) return null;
  const assetWindow = assetWindowFrames(project, asset);
  if (!assetWindow) return null;
  const maxLen = Math.min(clipLen, assetWindow.end - assetWindow.start);
  if (maxLen < 1) return null;
  const len = rng.int(1, maxLen);
  const tlStart = rng.int(range.start, range.end - len);
  const tlEnd = tlStart + len;
  const srcStart = rng.int(assetWindow.start, assetWindow.end - len);
  return {
    type: 'OverwriteClip',
    track_id: track.track_id,
    tl_start_frame: tlStart,
    tl_end_frame: tlEnd,
    asset_id: asset.asset_id,
    src_start_frame: srcStart,
    src_end_frame: srcStart + len,
    new_clip_id: state.nextId('clp_ov'),
  };
}

function genSplitClip(project, rng, state) {
  const clip = pickClip(project, rng, {
    avoidHardLocked: true,
    unlockedProbability: 0.8,
    filter: (c) => {
      const r = clipTlFrames(project, c);
      return r && r.end - r.start >= 2;
    },
  });
  if (!clip) return null;
  const range = clipTlFrames(project, clip);
  if (!range) return null;
  const split = rng.int(range.start + 1, range.end - 1);
  return {
    type: 'SplitClip',
    clip_id: clip.clip_id,
    split_frame: split,
    left_clip_id: state.nextId('clp_split_l'),
    right_clip_id: state.nextId('clp_split_r'),
  };
}

function genTrimEdge(project, rng) {
  const { target } = fpsAndTarget(project);
  if (target === null) return null;
  const clip = pickClip(project, rng, {
    avoidHardLocked: true,
    unlockedProbability: 0.85,
    filter: (c) => {
      const t = findTrack(project, c.track_id);
      // Prefer non-primary tracks for accepted trim edits, but include primary too.
      return t && (t.kind !== 'video_primary' || rng.bool(0.35));
    },
  });
  if (!clip) return null;
  const range = clipTlFrames(project, clip);
  if (!range) return null;
  const edge = rng.bool(0.5) ? 'start' : 'end';
  const delta = rng.int(1, 5) * (rng.bool(0.5) ? 1 : -1);
  const newFrame = (edge === 'start' ? range.start : range.end) + delta;
  if (newFrame < 0 || newFrame > target) return null;
  if (edge === 'start' && newFrame >= range.end) return null;
  if (edge === 'end' && newFrame <= range.start) return null;
  return {
    type: 'TrimEdge',
    clip_id: clip.clip_id,
    edge,
    new_frame: newFrame,
    ripple: rng.bool(0.5),
  };
}

function genRollEdit(project, rng) {
  const { target } = fpsAndTarget(project);
  if (target === null) return null;
  const byTrack = new Map();
  for (const clip of project.timeline.clips) {
    const range = clipTlFrames(project, clip);
    if (!range) continue;
    if (!byTrack.has(clip.track_id)) byTrack.set(clip.track_id, []);
    byTrack.get(clip.track_id).push({ clip, range });
  }
  const adjacentPairs = [];
  for (const entries of byTrack.values()) {
    entries.sort((a, b) => a.range.start - b.range.start);
    for (let i = 0; i + 1 < entries.length; i += 1) {
      if (entries[i].range.end === entries[i + 1].range.start) {
        adjacentPairs.push({ left: entries[i], right: entries[i + 1] });
      }
    }
  }
  if (adjacentPairs.length === 0) return null;
  const pair = rng.pick(adjacentPairs);
  const boundary = pair.left.range.end;
  const minBoundary = pair.left.range.start + 1;
  const maxBoundary = pair.right.range.end - 1;
  const delta = rng.int(1, 5) * (rng.bool(0.5) ? 1 : -1);
  let newBoundary = boundary + delta;
  if (newBoundary <= minBoundary) newBoundary = minBoundary + rng.int(0, Math.min(2, maxBoundary - minBoundary));
  if (newBoundary >= maxBoundary) newBoundary = maxBoundary - rng.int(0, Math.min(2, maxBoundary - minBoundary));
  if (newBoundary <= minBoundary || newBoundary >= maxBoundary) return null;
  return {
    type: 'RollEdit',
    left_clip_id: pair.left.clip.clip_id,
    right_clip_id: pair.right.clip.clip_id,
    new_boundary_frame: newBoundary,
  };
}

function genReplaceSameLength(project, rng, state) {
  const clip = pickClip(project, rng, {
    avoidHardLocked: true,
    unlockedProbability: 0.8,
  });
  if (!clip) return null;
  const track = findTrack(project, clip.track_id);
  const range = clipTlFrames(project, clip);
  if (!track || !range) return null;
  const len = range.end - range.start;
  const asset = pickActiveAssetForTrack(project, track, rng, len, rng.bool(0.1));
  if (!asset) return null;
  const window = assetWindowFrames(project, asset);
  if (!window || window.end - window.start < len) return null;
  const srcStart = rng.int(window.start, window.end - len);
  return {
    type: 'ReplaceSameLength',
    target_clip_id: clip.clip_id,
    new_clip_id: state.nextId('clp_rsl'),
    new_asset_id: asset.asset_id,
    src_start_frame: srcStart,
    src_end_frame: srcStart + len,
    speed: { num: 1, den: 1 },
    speed_approved: false,
    new_audio_muted: rng.bool(0.8) ? true : null,
  };
}

function genMoveClip(project, rng) {
  const { target } = fpsAndTarget(project);
  if (target === null) return null;
  const clip = pickClip(project, rng, { avoidHardLocked: true, unlockedProbability: 0.8 });
  if (!clip) return null;
  const track = findTrack(project, clip.track_id);
  const range = clipTlFrames(project, clip);
  if (!track || !range) return null;
  if (track.kind === 'video_primary') {
    const others = project.timeline.clips
      .filter((c) => c.track_id === track.track_id && c.clip_id !== clip.clip_id)
      .map((c) => clipTlFrames(project, c))
      .filter(Boolean);
    if (others.length === 0) return null;
    const boundary = rng.pick(others).start;
    return { type: 'MoveClip', clip_id: clip.clip_id, to_frame: boundary };
  }
  const duration = range.end - range.start;
  if (duration > target) return null;
  const to = rng.bool(0.5) ? rng.int(0, target - duration) : 0;
  return { type: 'MoveClip', clip_id: clip.clip_id, to_frame: to };
}

function genDeleteClip(project, rng) {
  const clip = pickClip(project, rng, {
    avoidHardLocked: true,
    unlockedProbability: 0.85,
    filter: (c) => {
      const t = findTrack(project, c.track_id);
      return t && (t.kind !== 'video_primary' || rng.bool(0.35));
    },
  });
  if (!clip) return null;
  return { type: 'DeleteClip', clip_id: clip.clip_id, ripple: rng.bool(0.5) };
}

function genLock(project, rng, state) {
  const clips = project.timeline.clips;
  if (clips.length === 0) return null;
  const locked = allLockedClipIds(project);
  const unlocked = clips.filter((c) => !locked.has(c.clip_id));
  const clip = unlocked.length > 0 && rng.bool(0.85) ? rng.pick(unlocked) : rng.pick(clips);
  const hard = rng.bool(0.55);
  const lock = makeLock(project, clip, state.nextId('lck'), hard ? 'HARD_LOCK' : 'AI_GUARD', rng);
  return {
    type: hard ? 'LockHard' : 'SetAiGuard',
    lock,
    origin_case: 'FUZZ',
  };
}

function genUnlock(project, rng) {
  if (project.lock_table.length === 0) return null;
  const lock = rng.pick(project.lock_table);
  return { type: 'UnlockHard', lock_id: lock.lock_id };
}

function genPromoteAsset(project, rng) {
  if (project.assets.length === 0) return null;
  const reserve = project.assets.filter((a) => a.pool_status === 'reserve_unselected');
  const pool = reserve.length > 0 && rng.bool(0.75) ? reserve : project.assets;
  return { type: 'PromoteAsset', asset_id: rng.pick(pool).asset_id };
}

function genVerifyAnchor(project, rng) {
  const anchors = project.timeline.markers.vocal_sync_anchors ?? [];
  if (anchors.length === 0) return null;
  return { type: 'VerifyVocalAnchor', anchor_id: rng.pick(anchors).anchor_id };
}

function genTrackMode(project, rng) {
  if (project.timeline.tracks.length === 0) return null;
  const track = rng.pick(project.timeline.tracks);
  return { type: 'SetTrackMagneticMode', track_id: track.track_id, enabled: rng.bool(0.5) };
}

function genTrackExport(project, rng) {
  if (project.timeline.tracks.length === 0) return null;
  const track = rng.pick(project.timeline.tracks);
  return { type: 'SetTrackExportEnabled', track_id: track.track_id, enabled: rng.bool(0.5) };
}

function genBeatUpsert(project, rng, state) {
  const { target } = fpsAndTarget(project);
  if (target === null) return null;
  const beats = project.timeline.markers.beats ?? [];
  const reuse = beats.length > 0 && rng.bool(0.35) ? rng.pick(beats).beat_id : state.nextId('beat');
  const frame = rng.int(0, target);
  return { type: 'UpsertBeatMarker', beat: makeBeat(project, reuse, frame, rng) };
}

function genBeatDelete(project, rng) {
  const beats = project.timeline.markers.beats ?? [];
  if (beats.length === 0) return null;
  return { type: 'DeleteBeatMarker', beat_id: rng.pick(beats).beat_id };
}

function genTransform(project, rng) {
  const clip = pickClip(project, rng, { avoidHardLocked: true, unlockedProbability: 0.8 });
  if (!clip) return null;
  return { type: 'SetClipTransform', clip_id: clip.clip_id, transform: randomTransform(rng) };
}

function genAudioMix(project, rng) {
  const clip = pickClip(project, rng, {
    avoidHardLocked: true,
    unlockedProbability: 0.8,
    filter: (c) => {
      const track = findTrack(project, c.track_id);
      return track && track.kind !== 'audio_master' && track.kind !== 'subtitle';
    },
  });
  if (!clip) return null;
  const range = clipTlFrames(project, clip);
  if (!range) return null;
  const len = range.end - range.start;
  const fadeIn = rng.int(0, Math.min(3, Math.max(0, len - 1)));
  const fadeOut = rng.int(0, Math.min(3, Math.max(0, len - fadeIn)));
  const track = findTrack(project, clip.track_id);
  const guideOrVideo = track && (isVideoTrack(track.kind) || track.kind === 'audio_vocal_guide' || track.kind === 'audio_mr_guide');
  return {
    type: 'SetClipAudioMix',
    clip_id: clip.clip_id,
    gain_milli_db: rng.int(-12_000, 12_000),
    muted: guideOrVideo ? true : rng.bool(0.8),
    fade_in_frames: fadeIn,
    fade_out_frames: fadeOut,
  };
}

function genAttachment(project, rng) {
  const clip = pickClip(project, rng, { avoidHardLocked: true, unlockedProbability: 0.8 });
  if (!clip) return null;
  const cmd = { type: 'SetClipAttachment', clip_id: clip.clip_id };
  if (rng.bool(0.6)) cmd.audio_muted = rng.bool(0.8) ? true : false;
  if (rng.bool(0.4)) cmd.l_cut_offset_frame = rng.int(0, 2);
  if (rng.bool(0.4)) {
    cmd.transition_in = {
      kind: rng.pick(['dissolve', 'wipe', 'fade_in']),
      duration_frames: rng.int(1, 2),
      spans_adjacent_frames: 1,
      approved: true,
    };
  }
  if (rng.bool(0.3)) {
    cmd.transition_out = {
      kind: rng.pick(['dissolve', 'wipe', 'fade_out']),
      duration_frames: rng.int(1, 2),
      spans_adjacent_frames: 1,
      approved: true,
    };
  }
  return cmd;
}

function genSubtitle(project, rng, state) {
  const subtitleTrack = project.timeline.tracks.find((t) => t.kind === 'subtitle');
  if (!subtitleTrack) return null;
  const { target } = fpsAndTarget(project);
  if (target === null) return null;
  const subtitles = project.timeline.subtitles ?? [];
  const action = subtitles.length > 0 ? rng.int(0, 2) : 0;
  if (action === 0) {
    const range = randomFrameRange(project, 1, Math.min(60, target), rng);
    if (!range) return null;
    return {
      type: 'AddSubtitle',
      subtitle_id: state.nextId('sub'),
      track_id: subtitleTrack.track_id,
      tl_start_frame: range.start,
      tl_end_frame: range.end,
      text: `fuzz subtitle ${state.nextId('txt')}`,
      language: 'ko',
      font_sha256: null,
    };
  }
  if (action === 1) {
    const subtitle = rng.pick(subtitles);
    const range = randomFrameRange(project, 1, Math.min(60, target), rng);
    if (!range) return null;
    return {
      type: 'UpdateSubtitle',
      subtitle_id: subtitle.subtitle_id,
      new_tl_start_frame: range.start,
      new_tl_end_frame: range.end,
      new_text: `updated ${state.nextId('txt')}`,
    };
  }
  return { type: 'DeleteSubtitle', subtitle_id: rng.pick(subtitles).subtitle_id };
}

function genCandidateBundle(project, rng, state) {
  const { target } = fpsAndTarget(project);
  if (target === null || project.timeline.clips.length === 0) return null;
  const opCount = project.timeline.clips.length >= 2 && rng.bool(0.25) ? 2 : 1;
  const ops = [];
  const usedTargets = new Set();

  for (let n = 0; n < opCount; n += 1) {
    const opType = rng.weighted([
      { value: 'SPLIT_CLIP', weight: 3 },
      { value: 'REPLACE_CLIP', weight: 3 },
      { value: 'TRIM_EDGE', weight: 2 },
      { value: 'MOVE_CLIP', weight: 2 },
      { value: 'DELETE_CLIP', weight: 1 },
    ]);
    let op = null;
    if (opType === 'SPLIT_CLIP') {
      const clip = pickClip(project, rng, {
        avoidHardLocked: true,
        unlockedProbability: 0.9,
        filter: (c) => {
          if (usedTargets.has(c.clip_id)) return false;
          const r = clipTlFrames(project, c);
          return r && r.end - r.start >= 2;
        },
      });
      if (!clip) continue;
      const range = clipTlFrames(project, clip);
      usedTargets.add(clip.clip_id);
      op = {
        op_type: 'SPLIT_CLIP',
        target_clip_id: clip.clip_id,
        split_frame: rng.int(range.start + 1, range.end - 1),
        resulting_clip_ids: [state.nextId('clp_b_l'), state.nextId('clp_b_r')],
      };
    } else if (opType === 'REPLACE_CLIP') {
      const clip = pickClip(project, rng, {
        avoidHardLocked: true,
        unlockedProbability: 0.9,
        filter: (c) => !usedTargets.has(c.clip_id),
      });
      if (!clip) continue;
      const track = findTrack(project, clip.track_id);
      const range = clipTlFrames(project, clip);
      if (!track || !range) continue;
      const len = range.end - range.start;
      const asset = pickActiveAssetForTrack(project, track, rng, len, false);
      if (!asset) continue;
      const window = assetWindowFrames(project, asset);
      if (!window || window.end - window.start < len) continue;
      const srcStart = rng.int(window.start, window.end - len);
      usedTargets.add(clip.clip_id);
      op = {
        op_type: 'REPLACE_CLIP',
        target_clip_id: clip.clip_id,
        new_clip_id: state.nextId('clp_b_rep'),
        new_asset_id: asset.asset_id,
        src_start_frame: srcStart,
        src_end_frame: srcStart + len,
        new_speed: { num: 1, den: 1 },
        speed_approved: false,
        new_audio_muted: true,
      };
    } else if (opType === 'TRIM_EDGE') {
      const clip = pickClip(project, rng, {
        avoidHardLocked: true,
        unlockedProbability: 0.9,
        filter: (c) => {
          if (usedTargets.has(c.clip_id)) return false;
          const t = findTrack(project, c.track_id);
          return t && (t.kind !== 'video_primary' || rng.bool(0.3));
        },
      });
      if (!clip) continue;
      const range = clipTlFrames(project, clip);
      if (!range) continue;
      const edge = rng.bool(0.5) ? 'start' : 'end';
      const delta = rng.int(1, 4) * (rng.bool(0.5) ? 1 : -1);
      const newFrame = (edge === 'start' ? range.start : range.end) + delta;
      if (newFrame < 0 || newFrame > target) continue;
      if (edge === 'start' && newFrame >= range.end) continue;
      if (edge === 'end' && newFrame <= range.start) continue;
      usedTargets.add(clip.clip_id);
      op = {
        op_type: 'TRIM_EDGE',
        target_clip_id: clip.clip_id,
        edge,
        new_frame: newFrame,
        ripple: rng.bool(0.5),
      };
    } else if (opType === 'MOVE_CLIP') {
      const clip = pickClip(project, rng, {
        avoidHardLocked: true,
        unlockedProbability: 0.9,
        filter: (c) => !usedTargets.has(c.clip_id),
      });
      if (!clip) continue;
      const track = findTrack(project, clip.track_id);
      const range = clipTlFrames(project, clip);
      if (!track || !range) continue;
      if (track.kind === 'video_primary') {
        const others = project.timeline.clips
          .filter((c) => c.track_id === track.track_id && c.clip_id !== clip.clip_id)
          .map((c) => clipTlFrames(project, c))
          .filter(Boolean);
        if (others.length === 0) continue;
        usedTargets.add(clip.clip_id);
        op = {
          op_type: 'MOVE_CLIP',
          target_clip_id: clip.clip_id,
          to_frame: rng.pick(others).start,
        };
      } else {
        const len = range.end - range.start;
        if (len > target) continue;
        usedTargets.add(clip.clip_id);
        op = {
          op_type: 'MOVE_CLIP',
          target_clip_id: clip.clip_id,
          to_frame: rng.bool(0.5) ? rng.int(0, target - len) : 0,
        };
      }
    } else {
      const clip = pickClip(project, rng, {
        avoidHardLocked: true,
        unlockedProbability: 0.9,
        filter: (c) => {
          if (usedTargets.has(c.clip_id)) return false;
          const t = findTrack(project, c.track_id);
          return t && t.kind !== 'video_primary';
        },
      });
      if (!clip) continue;
      usedTargets.add(clip.clip_id);
      op = {
        op_type: 'DELETE_CLIP',
        target_clip_id: clip.clip_id,
        ripple: rng.bool(0.5),
      };
    }
    if (op) ops.push(op);
  }
  if (ops.length === 0) return null;
  return {
    type: 'ApplyCandidateBundle',
    branch_id: state.nextId('br'),
    bundle_id: state.nextId('bnd'),
    ops,
  };
}

export function generateCommand(project, rng, state) {
  const hasSubtitleTrack = project.timeline.tracks.some((t) => t.kind === 'subtitle');
  const options = [
    { value: 'SplitClip', weight: 10 },
    { value: 'RollEdit', weight: 10 },
    { value: 'ReplaceSameLength', weight: 10 },
    { value: 'OverwriteClip', weight: 10 },
    { value: 'MoveClip', weight: 8 },
    { value: 'TrimEdge', weight: 8 },
    { value: 'DeleteClip', weight: 7 },
    { value: 'InsertClip', weight: 7 },
    { value: 'LockHard', weight: 5 },
    { value: 'SetAiGuard', weight: 4 },
    { value: 'UnlockHard', weight: 4 },
    { value: 'PromoteAsset', weight: 3 },
    { value: 'VerifyVocalAnchor', weight: 2 },
    { value: 'SetTrackMagneticMode', weight: 3 },
    { value: 'SetTrackExportEnabled', weight: 3 },
    { value: 'UpsertBeatMarker', weight: 3 },
    { value: 'DeleteBeatMarker', weight: 2 },
    { value: 'SetClipTransform', weight: 4 },
    { value: 'SetClipAudioMix', weight: 4 },
    { value: 'SetClipAttachment', weight: 3 },
    { value: 'ApplyCandidateBundle', weight: 10 },
  ];
  if (hasSubtitleTrack) {
    options.push({ value: 'Subtitle', weight: 4 });
  }
  const chosen = rng.weighted(options);
  let cmd = null;
  switch (chosen) {
    case 'InsertClip':
      cmd = genInsertClip(project, rng, state);
      break;
    case 'OverwriteClip':
      cmd = genOverwriteClip(project, rng, state);
      break;
    case 'SplitClip':
      cmd = genSplitClip(project, rng, state);
      break;
    case 'TrimEdge':
      cmd = genTrimEdge(project, rng);
      break;
    case 'RollEdit':
      cmd = genRollEdit(project, rng);
      break;
    case 'ReplaceSameLength':
      cmd = genReplaceSameLength(project, rng, state);
      break;
    case 'MoveClip':
      cmd = genMoveClip(project, rng);
      break;
    case 'DeleteClip':
      cmd = genDeleteClip(project, rng);
      break;
    case 'LockHard':
    case 'SetAiGuard':
      cmd = genLock(project, rng, state);
      break;
    case 'UnlockHard':
      cmd = genUnlock(project, rng);
      break;
    case 'PromoteAsset':
      cmd = genPromoteAsset(project, rng);
      break;
    case 'VerifyVocalAnchor':
      cmd = genVerifyAnchor(project, rng);
      break;
    case 'SetTrackMagneticMode':
      cmd = genTrackMode(project, rng);
      break;
    case 'SetTrackExportEnabled':
      cmd = genTrackExport(project, rng);
      break;
    case 'UpsertBeatMarker':
      cmd = genBeatUpsert(project, rng, state);
      break;
    case 'DeleteBeatMarker':
      cmd = genBeatDelete(project, rng);
      break;
    case 'SetClipTransform':
      cmd = genTransform(project, rng);
      break;
    case 'SetClipAudioMix':
      cmd = genAudioMix(project, rng);
      break;
    case 'SetClipAttachment':
      cmd = genAttachment(project, rng);
      break;
    case 'ApplyCandidateBundle':
      cmd = genCandidateBundle(project, rng, state);
      break;
    case 'Subtitle':
      cmd = genSubtitle(project, rng, state);
      break;
    default:
      cmd = null;
  }
  if (cmd) return cmd;
  // Safe fallback: update/upsert a beat marker or transform an existing clip.
  const beat = genBeatUpsert(project, rng, state);
  if (beat) return beat;
  const transform = genTransform(project, rng);
  if (transform) return transform;
  return { type: 'SetTrackMagneticMode', track_id: project.timeline.tracks[0]?.track_id ?? 'trk_v1', enabled: false };
}

export function makeFaultCommand(project, rng, kind) {
  if (!['overlap', 'lock', 'length', 'reference'].includes(kind)) {
    throw new Error(`unknown fault kind: ${kind}`);
  }
  if (kind === 'overlap') {
    const byTrack = new Map();
    for (const clip of project.timeline.clips) {
      if (!byTrack.has(clip.track_id)) byTrack.set(clip.track_id, []);
      byTrack.get(clip.track_id).push(clip);
    }
    const trackId =
      project.timeline.tracks.find((t) => t.kind === 'video_primary' && (byTrack.get(t.track_id)?.length ?? 0) >= 2)?.track_id ??
      [...byTrack.keys()].find((tid) => (byTrack.get(tid)?.length ?? 0) >= 2);
    const clips = (trackId ? byTrack.get(trackId) : [])
      .map((c) => ({ c, range: clipTlFrames(project, c) }))
      .filter((x) => x.range)
      .sort((a, b) => a.range.start - b.range.start);
    const target = clips.length >= 2 ? rng.pick(clips.slice(0, -1)).c.clip_id : undefined;
    return { type: 'CorruptState', kind: 'overlap', target_clip_id: target };
  }
  if (kind === 'lock') {
    return { type: 'CorruptState', kind: 'lock' };
  }
  if (kind === 'length') {
    return { type: 'CorruptState', kind: 'length' };
  }
  const clip = project.timeline.clips.length > 0 ? rng.pick(project.timeline.clips) : null;
  return { type: 'CorruptState', kind: 'reference', target_clip_id: clip?.clip_id };
}

export { findAsset };
