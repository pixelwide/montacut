/**
 * IR edit command executor for the fuzz harness.
 *
 * Command names and fields mirror montacut-core ManualCommand / ReviewBundle
 * operations, with frame-indexed time fields for compact, deterministic fuzzing:
 * InsertClip, OverwriteClip, SplitClip, TrimEdge, RollEdit, ReplaceSameLength,
 * DeleteClip, MoveClip, SetClipAttachment, UpdateSubtitle, SetClipTransform,
 * SetClipAudioMix, AddSubtitle, DeleteSubtitle, LockHard, UnlockHard,
 * SetAiGuard, PromoteAsset, VerifyVocalAnchor, SetTrackMagneticMode,
 * SetTrackExportEnabled, UpsertBeatMarker, DeleteBeatMarker, and
 * ApplyCandidateBundle (SPLIT_CLIP / REPLACE_CLIP / TRIM_EDGE / MOVE_CLIP / DELETE_CLIP).
 */

import {
  assetWindowFrames,
  checkInvariants,
  cloneProject,
  clipSrcFrames,
  clipTlFrames,
  fingerprintFor,
  fpsOf,
  frameOfTime,
  rangeOfFrames,
  scaleFramesExact,
  targetFramesOf,
  timeOfFrame,
} from './model.mjs';

const IDENTITY_TRANSFORM = () => ({
  x_micro: 0,
  y_micro: 0,
  scale_x_micro: 1_000_000,
  scale_y_micro: 1_000_000,
  crop: { top_micro: 0, right_micro: 0, bottom_micro: 0, left_micro: 0 },
  opacity_micro: 1_000_000,
  keyframes: [],
});

function reject(code, message) {
  return { ok: false, code, message };
}

function findTrack(project, trackId) {
  return project.timeline.tracks.find((t) => t.track_id === trackId);
}

function findClip(project, clipId) {
  return project.timeline.clips.find((c) => c.clip_id === clipId);
}

function findAsset(project, assetId) {
  return project.assets.find((a) => a.asset_id === assetId);
}

function findLock(project, lockId) {
  return project.lock_table.find((l) => l.lock_id === lockId);
}

function isVideoTrackKind(kind) {
  return kind === 'video_primary' || kind === 'video_overlay';
}

function isAudioTrackKind(kind) {
  return typeof kind === 'string' && kind.startsWith('audio_');
}

function assetFitsTrack(asset, track) {
  if (isVideoTrackKind(track.kind)) return asset.media_kind === 'video' || asset.media_kind === 'image';
  if (track.kind === 'subtitle') return asset.media_kind === 'subtitle';
  if (isAudioTrackKind(track.kind)) return asset.media_kind === 'audio';
  return false;
}

function assetUsable(asset) {
  return (
    asset &&
    asset.pool_status === 'active_valid' &&
    asset.status !== 'offline' &&
    asset.status !== 'hash_mismatch'
  );
}

function clipDefaultAudioMuted(project) {
  return !project.timeline.sequence.output_policy.embedded_audio_allowed;
}

function makeClip(project, opts, newRev) {
  const fps = fpsOf(project);
  const asset = findAsset(project, opts.asset_id);
  const roleHint = opts.role_hint ?? asset?.role ?? null;
  return {
    clip_id: opts.clip_id,
    track_id: opts.track_id,
    asset_id: opts.asset_id,
    role_hint: roleHint,
    sub_role_hint: opts.sub_role_hint ?? null,
    src_range: opts.src_range,
    tl_range: opts.tl_range,
    speed: opts.speed ?? { num: 1, den: 1 },
    speed_approved: opts.speed_approved ?? false,
    freeze_pad_frames: opts.freeze_pad_frames ?? 0,
    freeze_pad_approved: opts.freeze_pad_approved ?? false,
    transform: opts.transform ?? IDENTITY_TRANSFORM(),
    audio_link: {
      linked_audio_clip_id: null,
      gain_milli_db: 0,
      muted: opts.audio_muted ?? clipDefaultAudioMuted(project),
      l_cut_offset: timeOfFrame(0, fps),
      audio_tail_range: null,
    },
    sync_parent: {
      parent_clip_id: null,
      offset: timeOfFrame(0, fps),
    },
    transition_in: null,
    transition_out: null,
    speed_ramp: null,
    origin: {
      created_by: opts.created_by ?? 'human',
      created_at_rev: newRev,
      split_from_clip_id: opts.split_from_clip_id ?? null,
    },
  };
}

function ensureUniqueClipId(project, clipId) {
  return typeof clipId === 'string' && clipId.length > 0 && !findClip(project, clipId);
}

function clipFramesOrReject(project, clip) {
  const tl = clipTlFrames(project, clip);
  const src = clipSrcFrames(project, clip);
  if (!tl || !src) return null;
  return { tl, src };
}

function ensureSourceWithinAsset(project, asset, srcFrames) {
  const window = assetWindowFrames(project, asset);
  if (!window) return false;
  return srcFrames.start >= window.start && srcFrames.end <= window.end;
}

function defaultLockEntry(lock, newRev) {
  return {
    ...lock,
    created_at_rev: newRev,
    scope: {
      ...lock.scope,
      track_ids: [...(lock.scope?.track_ids ?? [])],
      clip_ids: [...(lock.scope?.clip_ids ?? [])],
      edge_times: [...(lock.scope?.edge_times ?? [])],
    },
    constraints: {
      sync_policy: lock.constraints?.sync_policy ?? null,
      anchor_ids: [...(lock.constraints?.anchor_ids ?? [])],
      tolerance_frames: lock.constraints?.tolerance_frames ?? 0,
      allow_speed_change: lock.constraints?.allow_speed_change ?? false,
      allow_ripple_shift: lock.constraints?.allow_ripple_shift ?? false,
      guard_adjacent_transition: lock.constraints?.guard_adjacent_transition ?? true,
      guard_audio_overlap: lock.constraints?.guard_audio_overlap ?? true,
      guard_speed_ramp: lock.constraints?.guard_speed_ramp ?? true,
      preserve_clip_id: lock.constraints?.preserve_clip_id ?? true,
      relative_anchor: lock.constraints?.relative_anchor ?? null,
    },
  };
}

function addLockToProject(project, rawLock, newRev, originCase) {
  const lock = defaultLockEntry(rawLock, newRev);
  project.lock_table.push(lock);
  project.cumulative_protected_set.protected_lock_id_set.push(lock.lock_id);
  project.cumulative_protected_set.entries.push({
    lock_id: lock.lock_id,
    since_rev: newRev,
    origin_case: originCase ?? 'FUZZ',
    strength: lock.strength,
    frame_fingerprint: fingerprintFor(project, lock),
  });
  project.cumulative_protected_set.as_of_rev = newRev;
}

function updateAiGuardLocks(project, directClipIds, newRev) {
  if (!directClipIds || directClipIds.length === 0) return;
  const direct = new Set(directClipIds);
  const fps = fpsOf(project);
  for (const lock of project.lock_table) {
    if (lock.strength !== 'AI_GUARD') continue;
    if (!lock.scope.clip_ids.some((id) => direct.has(id))) continue;
    const scoped = project.timeline.clips.filter((c) => lock.scope.clip_ids.includes(c.clip_id));
    if (scoped.length === 0) continue;
    const ranges = scoped.map((c) => clipTlFrames(project, c)).filter(Boolean);
    if (ranges.length !== scoped.length) continue;
    const minStart = Math.min(...ranges.map((r) => r.start));
    const maxEnd = Math.max(...ranges.map((r) => r.end));
    lock.scope.tl_range = rangeOfFrames(minStart, maxEnd, fps);
    const fp = fingerprintFor(project, lock);
    const entry = project.cumulative_protected_set.entries.find((e) => e.lock_id === lock.lock_id);
    if (entry) entry.frame_fingerprint = fp;
  }
  project.cumulative_protected_set.as_of_rev = newRev;
}

// ---------------------------------------------------------------- raw command application

/**
 * Apply one command without running the invariant validator or AI_GUARD update.
 * Returns { ok: true, directClipIds } or { ok: false, code, message }.
 */
export function applyRawCommand(project, cmd, newRev) {
  const fps = fpsOf(project);
  const targetFrames = targetFramesOf(project);
  if (targetFrames === null) return reject('GAP_OR_DURATION', 'target duration is not on the frame grid');

  switch (cmd.type) {
    case 'InsertClip': {
      const track = findTrack(project, cmd.track_id);
      if (!track) return reject('GAP_OR_DURATION', `unknown track ${cmd.track_id}`);
      const asset = findAsset(project, cmd.asset_id);
      if (!asset) return reject('UNUSABLE_OR_ISOLATED', `unknown asset ${cmd.asset_id}`);
      if (!assetUsable(asset)) return reject('UNUSABLE_OR_ISOLATED', `asset ${cmd.asset_id} is not active/online`);
      if (!assetFitsTrack(asset, track)) return reject('TRACK_KIND_MISMATCH', 'asset kind does not fit track');
      if (!ensureUniqueClipId(project, cmd.new_clip_id)) return reject('DUPLICATE_ID', `duplicate clip id ${cmd.new_clip_id}`);
      if (!Number.isInteger(cmd.at_frame) || !Number.isInteger(cmd.src_start_frame) || !Number.isInteger(cmd.src_end_frame)) {
        return reject('GAP_OR_DURATION', 'insert fields must be integer frames');
      }
      const srcLen = cmd.src_end_frame - cmd.src_start_frame;
      if (srcLen <= 0) return reject('GAP_OR_DURATION', 'empty source range');
      const window = assetWindowFrames(project, asset);
      if (!window || cmd.src_start_frame < window.start || cmd.src_end_frame > window.end) {
        return reject('SOURCE_SHORTAGE', 'source range outside asset window');
      }
      const tlStart = cmd.at_frame;
      const tlEnd = tlStart + srcLen;
      if (tlStart < 0 || tlEnd > targetFrames) return reject('GAP_OR_DURATION', 'insert range outside sequence');
      const ripple = (cmd.ripple ?? true) || track.magnetic_mode;
      if (ripple) {
        for (const clip of project.timeline.clips) {
          if (clip.track_id !== track.track_id) continue;
          const range = clipTlFrames(project, clip);
          if (!range) return reject('GAP_OR_DURATION', 'clip off grid');
          if (range.start >= tlStart) {
            clip.tl_range = rangeOfFrames(range.start + srcLen, range.end + srcLen, fps);
          }
        }
      }
      project.timeline.clips.push(
        makeClip(
          project,
          {
            clip_id: cmd.new_clip_id,
            track_id: track.track_id,
            asset_id: asset.asset_id,
            role_hint: cmd.role_hint ?? null,
            src_range: rangeOfFrames(cmd.src_start_frame, cmd.src_end_frame, fps),
            tl_range: rangeOfFrames(tlStart, tlEnd, fps),
            audio_muted: cmd.audio_muted,
          },
          newRev
        )
      );
      return { ok: true, directClipIds: [] };
    }

    case 'OverwriteClip': {
      const track = findTrack(project, cmd.track_id);
      if (!track) return reject('GAP_OR_DURATION', `unknown track ${cmd.track_id}`);
      const asset = findAsset(project, cmd.asset_id);
      if (!asset) return reject('UNUSABLE_OR_ISOLATED', `unknown asset ${cmd.asset_id}`);
      if (!assetUsable(asset)) return reject('UNUSABLE_OR_ISOLATED', `asset ${cmd.asset_id} is not active/online`);
      if (!assetFitsTrack(asset, track)) return reject('TRACK_KIND_MISMATCH', 'asset kind does not fit track');
      if (!ensureUniqueClipId(project, cmd.new_clip_id)) return reject('DUPLICATE_ID', `duplicate clip id ${cmd.new_clip_id}`);
      const tlStart = cmd.tl_start_frame;
      const tlEnd = cmd.tl_end_frame;
      const srcStart = cmd.src_start_frame;
      const srcEnd = cmd.src_end_frame;
      if (![tlStart, tlEnd, srcStart, srcEnd].every(Number.isInteger)) {
        return reject('GAP_OR_DURATION', 'overwrite fields must be integer frames');
      }
      if (tlStart < 0 || tlEnd > targetFrames || tlStart >= tlEnd) {
        return reject('GAP_OR_DURATION', 'overwrite timeline range invalid');
      }
      if (srcStart >= srcEnd) return reject('GAP_OR_DURATION', 'overwrite source range invalid');
      if (srcEnd - srcStart !== tlEnd - tlStart) {
        return reject('GAP_OR_DURATION', 'overwrite source and timeline lengths differ');
      }
      const window = assetWindowFrames(project, asset);
      if (!window || srcStart < window.start || srcEnd > window.end) {
        return reject('SOURCE_SHORTAGE', 'source range outside asset window');
      }
      const direct = [];
      const updated = [];
      for (const clip of project.timeline.clips) {
        if (clip.track_id !== track.track_id) {
          updated.push(clip);
          continue;
        }
        const range = clipTlFrames(project, clip);
        const src = clipSrcFrames(project, clip);
        if (!range || !src) return reject('GAP_OR_DURATION', 'clip off grid');
        const overlaps = range.start < tlEnd && tlStart < range.end;
        if (!overlaps) {
          updated.push(clip);
          continue;
        }
        direct.push(clip.clip_id);
        const startsBefore = range.start < tlStart;
        const endsAfter = range.end > tlEnd;
        if (startsBefore) {
          const left = structuredClone(clip);
          const leftTl = { start: range.start, end: tlStart };
          const leftSrcLen = scaleFramesExact(leftTl.end - leftTl.start, clip.speed);
          if (leftSrcLen === null || leftSrcLen <= 0) return reject('GAP_OR_DURATION', 'speed not representable on grid');
          left.tl_range = rangeOfFrames(leftTl.start, leftTl.end, fps);
          left.src_range = rangeOfFrames(src.start, src.start + leftSrcLen, fps);
          if (endsAfter) {
            left.clip_id = `${clip.clip_id}_L`;
            left.origin = { created_by: 'split_preserve', created_at_rev: newRev, split_from_clip_id: clip.clip_id };
          }
          left.transition_out = null;
          if (findClip(project, left.clip_id) && left.clip_id !== clip.clip_id) {
            return reject('DUPLICATE_ID', `duplicate split clip id ${left.clip_id}`);
          }
          updated.push(left);
        }
        if (endsAfter) {
          const right = structuredClone(clip);
          const rightTl = { start: tlEnd, end: range.end };
          const rightSrcLen = scaleFramesExact(rightTl.end - rightTl.start, clip.speed);
          if (rightSrcLen === null || rightSrcLen <= 0) return reject('GAP_OR_DURATION', 'speed not representable on grid');
          const offset = scaleFramesExact(tlEnd - range.start, clip.speed);
          if (offset === null) return reject('GAP_OR_DURATION', 'speed not representable on grid');
          right.tl_range = rangeOfFrames(rightTl.start, rightTl.end, fps);
          right.src_range = rangeOfFrames(src.start + offset, src.start + offset + rightSrcLen, fps);
          if (startsBefore) {
            right.clip_id = `${clip.clip_id}_R`;
            right.origin = { created_by: 'split_preserve', created_at_rev: newRev, split_from_clip_id: clip.clip_id };
          }
          right.transition_in = null;
          if (startsBefore && findClip(project, right.clip_id) && right.clip_id !== clip.clip_id) {
            return reject('DUPLICATE_ID', `duplicate split clip id ${right.clip_id}`);
          }
          updated.push(right);
        }
      }
      // Check generated split ids for duplicates against each other.
      const ids = updated.map((c) => c.clip_id);
      if (new Set(ids).size !== ids.length) return reject('DUPLICATE_ID', 'overwrite produced duplicate clip ids');
      updated.push(
        makeClip(
          project,
          {
            clip_id: cmd.new_clip_id,
            track_id: track.track_id,
            asset_id: asset.asset_id,
            role_hint: cmd.role_hint ?? null,
            src_range: rangeOfFrames(srcStart, srcEnd, fps),
            tl_range: rangeOfFrames(tlStart, tlEnd, fps),
            audio_muted: cmd.audio_muted,
          },
          newRev
        )
      );
      project.timeline.clips = updated;
      return { ok: true, directClipIds: direct };
    }

    case 'SplitClip': {
      const clip = findClip(project, cmd.clip_id);
      if (!clip) return reject('GAP_OR_DURATION', `unknown clip ${cmd.clip_id}`);
      const frames = clipFramesOrReject(project, clip);
      if (!frames) return reject('GAP_OR_DURATION', 'clip off grid');
      const split = cmd.split_frame;
      if (!Number.isInteger(split) || split <= frames.tl.start || split >= frames.tl.end) {
        return reject('GAP_OR_DURATION', 'split frame must be strictly inside the clip');
      }
      const leftId = cmd.left_clip_id ?? `${clip.clip_id}_L`;
      const rightId = cmd.right_clip_id ?? `${clip.clip_id}_R`;
      if (leftId === rightId || leftId === clip.clip_id || rightId === clip.clip_id) {
        return reject('DUPLICATE_ID', 'split clip ids must be new and distinct');
      }
      if (!ensureUniqueClipId(project, leftId) || !ensureUniqueClipId(project, rightId)) {
        return reject('DUPLICATE_ID', 'split clip id already exists');
      }
      const srcSplit = frames.src.start + (scaleFramesExact(split - frames.tl.start, clip.speed) ?? NaN);
      if (!Number.isInteger(srcSplit)) return reject('GAP_OR_DURATION', 'speed not representable on grid');
      const left = structuredClone(clip);
      left.clip_id = leftId;
      left.tl_range = rangeOfFrames(frames.tl.start, split, fps);
      left.src_range = rangeOfFrames(frames.src.start, srcSplit, fps);
      left.transition_out = null;
      left.origin = { created_by: 'split_preserve', created_at_rev: newRev, split_from_clip_id: clip.clip_id };
      const right = structuredClone(clip);
      right.clip_id = rightId;
      right.tl_range = rangeOfFrames(split, frames.tl.end, fps);
      right.src_range = rangeOfFrames(srcSplit, frames.src.end, fps);
      right.transition_in = null;
      right.origin = { created_by: 'split_preserve', created_at_rev: newRev, split_from_clip_id: clip.clip_id };
      const idx = project.timeline.clips.findIndex((c) => c.clip_id === clip.clip_id);
      project.timeline.clips.splice(idx, 1, left, right);
      return { ok: true, directClipIds: [clip.clip_id] };
    }

    case 'TrimEdge': {
      const clip = findClip(project, cmd.clip_id);
      if (!clip) return reject('GAP_OR_DURATION', `unknown clip ${cmd.clip_id}`);
      const frames = clipFramesOrReject(project, clip);
      if (!frames) return reject('GAP_OR_DURATION', 'clip off grid');
      const track = findTrack(project, clip.track_id);
      if (!track) return reject('GAP_OR_DURATION', 'unknown track');
      const edge = cmd.edge;
      if (edge !== 'start' && edge !== 'end') return reject('GAP_OR_DURATION', 'unknown trim edge');
      const newFrame = cmd.new_frame;
      if (!Number.isInteger(newFrame)) return reject('GAP_OR_DURATION', 'trim frame must be an integer');
      const oldEdge = edge === 'start' ? frames.tl.start : frames.tl.end;
      if (edge === 'start') {
        if (newFrame < 0 || newFrame >= frames.tl.end) return reject('GAP_OR_DURATION', 'invalid start trim');
      } else if (newFrame <= frames.tl.start || newFrame > targetFrames) {
        return reject('GAP_OR_DURATION', 'invalid end trim');
      }
      const delta = newFrame - oldEdge;
      const srcDelta = scaleFramesExact(delta, clip.speed);
      if (srcDelta === null) return reject('GAP_OR_DURATION', 'speed not representable on grid');
      const newSrcStart = edge === 'start' ? frames.src.start + srcDelta : frames.src.start;
      const newSrcEnd = edge === 'end' ? frames.src.end + srcDelta : frames.src.end;
      if (newSrcStart >= newSrcEnd || newSrcStart < 0) return reject('GAP_OR_DURATION', 'trimmed source range invalid');
      const effectiveRipple = Boolean(cmd.ripple) || Boolean(track.magnetic_mode);
      if (effectiveRipple) {
        for (const other of project.timeline.clips) {
          if (other.clip_id === clip.clip_id || other.track_id !== clip.track_id) continue;
          const otherFrames = clipTlFrames(project, other);
          if (!otherFrames) return reject('GAP_OR_DURATION', 'clip off grid');
          if (otherFrames.start >= oldEdge) {
            other.tl_range = rangeOfFrames(otherFrames.start + delta, otherFrames.end + delta, fps);
          }
        }
      }
      clip.tl_range =
        edge === 'start'
          ? rangeOfFrames(newFrame, frames.tl.end, fps)
          : rangeOfFrames(frames.tl.start, newFrame, fps);
      clip.src_range = rangeOfFrames(newSrcStart, newSrcEnd, fps);
      return { ok: true, directClipIds: [clip.clip_id] };
    }

    case 'RollEdit': {
      const left = findClip(project, cmd.left_clip_id);
      const right = findClip(project, cmd.right_clip_id);
      if (!left || !right) return reject('GAP_OR_DURATION', 'roll clip not found');
      if (left.track_id !== right.track_id) return reject('GAP_OR_DURATION', 'roll clips on different tracks');
      const lf = clipFramesOrReject(project, left);
      const rf = clipFramesOrReject(project, right);
      if (!lf || !rf) return reject('GAP_OR_DURATION', 'clip off grid');
      if (lf.tl.end !== rf.tl.start) return reject('GAP_OR_DURATION', 'roll clips are not adjacent');
      const boundary = cmd.new_boundary_frame;
      if (!Number.isInteger(boundary) || boundary <= lf.tl.start || boundary >= rf.tl.end) {
        return reject('GAP_OR_DURATION', 'roll boundary outside adjacent clips');
      }
      const delta = boundary - lf.tl.end;
      const leftSrcDelta = scaleFramesExact(delta, left.speed);
      const rightSrcDelta = scaleFramesExact(delta, right.speed);
      if (leftSrcDelta === null || rightSrcDelta === null) {
        return reject('GAP_OR_DURATION', 'speed not representable on grid');
      }
      const newLeftSrcEnd = lf.src.end + leftSrcDelta;
      const newRightSrcStart = rf.src.start + rightSrcDelta;
      if (newLeftSrcEnd <= lf.src.start || newRightSrcStart >= rf.src.end) {
        return reject('GAP_OR_DURATION', 'roll would empty a source range');
      }
      left.tl_range = rangeOfFrames(lf.tl.start, boundary, fps);
      left.src_range = rangeOfFrames(lf.src.start, newLeftSrcEnd, fps);
      right.tl_range = rangeOfFrames(boundary, rf.tl.end, fps);
      right.src_range = rangeOfFrames(newRightSrcStart, rf.src.end, fps);
      return { ok: true, directClipIds: [left.clip_id, right.clip_id] };
    }

    case 'ReplaceSameLength': {
      const target = findClip(project, cmd.target_clip_id);
      if (!target) return reject('GAP_OR_DURATION', `unknown clip ${cmd.target_clip_id}`);
      const track = findTrack(project, target.track_id);
      if (!track) return reject('GAP_OR_DURATION', 'unknown track');
      const asset = findAsset(project, cmd.new_asset_id);
      if (!asset) return reject('UNUSABLE_OR_ISOLATED', `unknown asset ${cmd.new_asset_id}`);
      if (!assetUsable(asset)) return reject('UNUSABLE_OR_ISOLATED', `asset ${cmd.new_asset_id} is not active/online`);
      if (!assetFitsTrack(asset, track)) return reject('TRACK_KIND_MISMATCH', 'asset kind does not fit track');
      const newId = cmd.new_clip_id ?? target.clip_id;
      if (newId !== target.clip_id && !ensureUniqueClipId(project, newId)) {
        return reject('DUPLICATE_ID', `duplicate clip id ${newId}`);
      }
      const frames = clipFramesOrReject(project, target);
      if (!frames) return reject('GAP_OR_DURATION', 'target clip off grid');
      const speed = cmd.speed ?? { num: 1, den: 1 };
      if (!speed || !Number.isInteger(speed.num) || !Number.isInteger(speed.den) || speed.num <= 0 || speed.den <= 0) {
        return reject('GAP_OR_DURATION', 'invalid speed');
      }
      const srcStart = cmd.src_start_frame;
      const srcEnd = cmd.src_end_frame;
      if (!Number.isInteger(srcStart) || !Number.isInteger(srcEnd) || srcStart >= srcEnd) {
        return reject('GAP_OR_DURATION', 'invalid replacement source range');
      }
      const window = assetWindowFrames(project, asset);
      if (!window || srcStart < window.start || srcEnd > window.end) {
        return reject('SOURCE_SHORTAGE', 'replacement source outside asset window');
      }
      const srcDur = srcEnd - srcStart;
      const tlDurBig = (BigInt(srcDur) * BigInt(speed.den)) / BigInt(speed.num);
      const exactTlDur =
        (BigInt(srcDur) * BigInt(speed.den)) % BigInt(speed.num) === 0n ? Number(tlDurBig) : null;
      if (exactTlDur === null || exactTlDur <= 0) return reject('GAP_OR_DURATION', 'speed not representable on grid');
      const tlEnd = frames.tl.start + exactTlDur;
      if (tlEnd > targetFrames) return reject('GAP_OR_DURATION', 'replacement extends past sequence');
      const idx = project.timeline.clips.findIndex((c) => c.clip_id === target.clip_id);
      const replacement = makeClip(
        project,
        {
          clip_id: newId,
          track_id: target.track_id,
          asset_id: asset.asset_id,
          role_hint: asset.role,
          sub_role_hint: target.sub_role_hint,
          src_range: rangeOfFrames(srcStart, srcEnd, fps),
          tl_range: rangeOfFrames(frames.tl.start, tlEnd, fps),
          speed,
          speed_approved: Boolean(cmd.speed_approved),
          audio_muted: cmd.new_audio_muted,
        },
        newRev
      );
      project.timeline.clips.splice(idx, 1, replacement);
      return { ok: true, directClipIds: [target.clip_id] };
    }

    case 'DeleteClip': {
      const clip = findClip(project, cmd.clip_id);
      if (!clip) return reject('GAP_OR_DURATION', `unknown clip ${cmd.clip_id}`);
      const frames = clipTlFrames(project, clip);
      if (!frames) return reject('GAP_OR_DURATION', 'clip off grid');
      const track = findTrack(project, clip.track_id);
      const effectiveRipple = Boolean(cmd.ripple) || Boolean(track?.magnetic_mode);
      const idx = project.timeline.clips.findIndex((c) => c.clip_id === clip.clip_id);
      project.timeline.clips.splice(idx, 1);
      if (effectiveRipple) {
        const duration = frames.end - frames.start;
        for (const other of project.timeline.clips) {
          if (other.track_id !== clip.track_id) continue;
          const otherFrames = clipTlFrames(project, other);
          if (!otherFrames) return reject('GAP_OR_DURATION', 'clip off grid');
          if (otherFrames.start >= frames.end) {
            other.tl_range = rangeOfFrames(otherFrames.start - duration, otherFrames.end - duration, fps);
          }
        }
      }
      return { ok: true, directClipIds: [clip.clip_id] };
    }

    case 'MoveClip': {
      const clip = findClip(project, cmd.clip_id);
      if (!clip) return reject('GAP_OR_DURATION', `unknown clip ${cmd.clip_id}`);
      const frames = clipTlFrames(project, clip);
      if (!frames) return reject('GAP_OR_DURATION', 'clip off grid');
      const track = findTrack(project, clip.track_id);
      if (!track) return reject('GAP_OR_DURATION', 'unknown track');
      const duration = frames.end - frames.start;
      const toFrame = cmd.to_frame;
      if (!Number.isInteger(toFrame)) return reject('GAP_OR_DURATION', 'move target must be an integer frame');
      if (track.kind === 'video_primary') {
        const trackClips = project.timeline.clips
          .filter((c) => c.track_id === track.track_id)
          .map((c) => ({ clip: c, range: clipTlFrames(project, c) }))
          .sort((a, b) => a.range.start - b.range.start);
        if (trackClips.some((x) => !x.range)) return reject('GAP_OR_DURATION', 'clip off grid');
        const fromIndex = trackClips.findIndex((x) => x.clip.clip_id === clip.clip_id);
        const targetIndex = trackClips.findIndex(
          (x) => x.clip.clip_id !== clip.clip_id && x.range.start === toFrame
        );
        if (targetIndex === -1) return reject('GAP_OR_DURATION', 'primary MoveClip requires another clip boundary');
        const reordered = trackClips.map((x) => x.clip);
        const [moved] = reordered.splice(fromIndex, 1);
        const insertAt = fromIndex < targetIndex ? targetIndex - 1 : targetIndex;
        reordered.splice(insertAt, 0, moved);
        let cursor = 0;
        const direct = [];
        for (const c of reordered) {
          const range = clipTlFrames(project, c);
          const len = range.end - range.start;
          const nextRange = rangeOfFrames(cursor, cursor + len, fps);
          if (!sameRangeFrames(project, c, nextRange)) direct.push(c.clip_id);
          c.tl_range = nextRange;
          cursor += len;
        }
        if (cursor !== targetFrames) return reject('GAP_OR_DURATION', 'reordered track length changed');
        return { ok: true, directClipIds: direct };
      }
      if (toFrame < 0 || toFrame + duration > targetFrames) {
        return reject('GAP_OR_DURATION', 'move target outside sequence');
      }
      clip.tl_range = rangeOfFrames(toFrame, toFrame + duration, fps);
      return { ok: true, directClipIds: [clip.clip_id] };
    }

    case 'SetClipAttachment': {
      const clip = findClip(project, cmd.clip_id);
      if (!clip) return reject('GAP_OR_DURATION', `unknown clip ${cmd.clip_id}`);
      if (cmd.audio_muted !== undefined) clip.audio_link.muted = Boolean(cmd.audio_muted);
      if (cmd.l_cut_offset_frame !== undefined) {
        if (!Number.isInteger(cmd.l_cut_offset_frame) || cmd.l_cut_offset_frame < 0) {
          return reject('GAP_OR_DURATION', 'invalid l_cut_offset_frame');
        }
        clip.audio_link.l_cut_offset = timeOfFrame(cmd.l_cut_offset_frame, fps);
      }
      for (const key of ['transition_in', 'transition_out']) {
        if (cmd[key] === undefined) continue;
        if (cmd[key] === null) {
          clip[key] = null;
          continue;
        }
        const t = cmd[key];
        if (!Number.isInteger(t.duration_frames) || t.duration_frames <= 0) {
          return reject('GAP_OR_DURATION', 'transition duration must be positive frames');
        }
        clip[key] = {
          kind: t.kind ?? 'dissolve',
          duration: timeOfFrame(t.duration_frames, fps),
          spans_adjacent_frames: t.spans_adjacent_frames ?? 0,
          approved: t.approved ?? true,
        };
      }
      if (cmd.speed_ramp !== undefined) {
        if (cmd.speed_ramp === null) clip.speed_ramp = null;
        else {
          const r = cmd.speed_ramp;
          if (!Number.isInteger(r.start_frame) || !Number.isInteger(r.end_frame) || r.start_frame >= r.end_frame) {
            return reject('GAP_OR_DURATION', 'invalid speed_ramp range');
          }
          clip.speed_ramp = {
            kind: r.kind ?? 'interpolated',
            tl_range: rangeOfFrames(r.start_frame, r.end_frame, fps),
          };
        }
      }
      return { ok: true, directClipIds: [clip.clip_id] };
    }

    case 'SetClipTransform': {
      const clip = findClip(project, cmd.clip_id);
      if (!clip) return reject('GAP_OR_DURATION', `unknown clip ${cmd.clip_id}`);
      const t = cmd.transform;
      if (!t || typeof t !== 'object') return reject('GAP_OR_DURATION', 'missing transform');
      const crop = t.crop ?? {};
      const invalid =
        !Number.isInteger(t.scale_x_micro) ||
        !Number.isInteger(t.scale_y_micro) ||
        t.scale_x_micro <= 0 ||
        t.scale_y_micro <= 0 ||
        !Number.isInteger(t.opacity_micro) ||
        t.opacity_micro < 0 ||
        t.opacity_micro > 1_000_000 ||
        !Number.isInteger(crop.top_micro) ||
        !Number.isInteger(crop.right_micro) ||
        !Number.isInteger(crop.bottom_micro) ||
        !Number.isInteger(crop.left_micro) ||
        crop.top_micro < 0 ||
        crop.right_micro < 0 ||
        crop.bottom_micro < 0 ||
        crop.left_micro < 0 ||
        crop.left_micro + crop.right_micro >= 1_000_000 ||
        crop.top_micro + crop.bottom_micro >= 1_000_000 ||
        !Number.isInteger(t.x_micro) ||
        !Number.isInteger(t.y_micro);
      if (invalid) return reject('GAP_OR_DURATION', 'invalid transform');
      clip.transform = structuredClone(t);
      return { ok: true, directClipIds: [clip.clip_id] };
    }

    case 'SetClipAudioMix': {
      const clip = findClip(project, cmd.clip_id);
      if (!clip) return reject('GAP_OR_DURATION', `unknown clip ${cmd.clip_id}`);
      const track = findTrack(project, clip.track_id);
      if (!track) return reject('GAP_OR_DURATION', 'unknown track');
      if (!Number.isInteger(cmd.gain_milli_db) || cmd.gain_milli_db < -60_000 || cmd.gain_milli_db > 24_000) {
        return reject('GAP_OR_DURATION', 'gain out of range');
      }
      const frames = clipTlFrames(project, clip);
      if (!frames) return reject('GAP_OR_DURATION', 'clip off grid');
      const fadeIn = cmd.fade_in_frames ?? 0;
      const fadeOut = cmd.fade_out_frames ?? 0;
      if (!Number.isInteger(fadeIn) || !Number.isInteger(fadeOut) || fadeIn < 0 || fadeOut < 0) {
        return reject('GAP_OR_DURATION', 'invalid fade frames');
      }
      if (fadeIn + fadeOut > frames.end - frames.start) return reject('GAP_OR_DURATION', 'fades exceed clip length');
      if (track.kind === 'audio_master' || track.kind === 'subtitle') {
        return reject('LOCK_VIOLATION', 'audio mix not allowed on master/subtitle track');
      }
      const muted = Boolean(cmd.muted);
      if ((track.kind === 'audio_vocal_guide' || track.kind === 'audio_mr_guide') && !muted) {
        return reject('GUIDE_AUDIO_LEAK', 'guide track audio must stay muted');
      }
      if (isVideoTrackKind(track.kind) && !muted && !project.timeline.sequence.output_policy.embedded_audio_allowed) {
        return reject('GUIDE_AUDIO_LEAK', 'embedded video audio is not allowed');
      }
      if (!muted && isAudioTrackKind(track.kind) && track.export_enabled && !track.muted) {
        const asset = findAsset(project, clip.asset_id);
        if (asset && !project.timeline.sequence.output_policy.allowed_audio_roles.includes(asset.role)) {
          return reject('GUIDE_AUDIO_LEAK', 'audio role not allowed');
        }
      }
      clip.audio_link.gain_milli_db = cmd.gain_milli_db;
      clip.audio_link.muted = muted;
      clip.transition_in =
        fadeIn === 0
          ? null
          : {
              kind: 'fade_in',
              duration: timeOfFrame(fadeIn, fps),
              spans_adjacent_frames: fadeIn,
              approved: true,
            };
      clip.transition_out =
        fadeOut === 0
          ? null
          : {
              kind: 'fade_out',
              duration: timeOfFrame(fadeOut, fps),
              spans_adjacent_frames: fadeOut,
              approved: true,
            };
      return { ok: true, directClipIds: [clip.clip_id] };
    }

    case 'AddSubtitle': {
      const track = findTrack(project, cmd.track_id);
      if (!track) return reject('GAP_OR_DURATION', `unknown track ${cmd.track_id}`);
      if (track.kind !== 'subtitle') return reject('GAP_OR_DURATION', 'track is not a subtitle track');
      if (!cmd.subtitle_id || project.timeline.subtitles.some((s) => s.subtitle_id === cmd.subtitle_id)) {
        return reject('GAP_OR_DURATION', 'invalid or duplicate subtitle id');
      }
      const start = cmd.tl_start_frame;
      const end = cmd.tl_end_frame;
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > targetFrames || start >= end) {
        return reject('GAP_OR_DURATION', 'invalid subtitle range');
      }
      project.timeline.subtitles.push({
        subtitle_id: cmd.subtitle_id,
        track_id: track.track_id,
        tl_range: rangeOfFrames(start, end, fps),
        text: cmd.text ?? '',
        language: cmd.language ?? 'ko',
        font_sha256: cmd.font_sha256 ?? null,
      });
      return { ok: true, directClipIds: [] };
    }

    case 'UpdateSubtitle': {
      const subtitle = project.timeline.subtitles.find((s) => s.subtitle_id === cmd.subtitle_id);
      if (!subtitle) return reject('GAP_OR_DURATION', `unknown subtitle ${cmd.subtitle_id}`);
      const start = cmd.new_tl_start_frame;
      const end = cmd.new_tl_end_frame;
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > targetFrames || start >= end) {
        return reject('GAP_OR_DURATION', 'invalid subtitle range');
      }
      subtitle.tl_range = rangeOfFrames(start, end, fps);
      subtitle.text = cmd.new_text ?? subtitle.text;
      return { ok: true, directClipIds: [] };
    }

    case 'DeleteSubtitle': {
      const idx = project.timeline.subtitles.findIndex((s) => s.subtitle_id === cmd.subtitle_id);
      if (idx === -1) return reject('GAP_OR_DURATION', `unknown subtitle ${cmd.subtitle_id}`);
      project.timeline.subtitles.splice(idx, 1);
      return { ok: true, directClipIds: [] };
    }

    case 'LockHard':
    case 'SetAiGuard': {
      const raw = cmd.lock;
      if (!raw || !raw.lock_id) return reject('LOCK_VIOLATION', 'missing lock entry');
      if (findLock(project, raw.lock_id)) return reject('LOCK_VIOLATION', `duplicate lock ${raw.lock_id}`);
      if (cmd.type === 'LockHard' && raw.strength !== 'HARD_LOCK') {
        return reject('LOCK_VIOLATION', 'LockHard requires HARD_LOCK strength');
      }
      if (cmd.type === 'SetAiGuard' && raw.strength !== 'AI_GUARD') {
        return reject('LOCK_VIOLATION', 'SetAiGuard requires AI_GUARD strength');
      }
      const scope = raw.scope;
      if (!scope || !scope.tl_range) return reject('LOCK_VIOLATION', 'lock scope missing');
      for (const tid of scope.track_ids ?? []) {
        if (!findTrack(project, tid)) return reject('LOCK_VIOLATION', `unknown lock track ${tid}`);
      }
      for (const cid of scope.clip_ids ?? []) {
        if (!findClip(project, cid)) return reject('LOCK_VIOLATION', `unknown lock clip ${cid}`);
      }
      for (const aid of raw.constraints?.anchor_ids ?? []) {
        if (!project.timeline.markers.vocal_sync_anchors.some((a) => a.anchor_id === aid)) {
          return reject('LOCK_VIOLATION', `unknown lock anchor ${aid}`);
        }
      }
      addLockToProject(project, raw, newRev, cmd.origin_case);
      return { ok: true, directClipIds: [] };
    }

    case 'UnlockHard': {
      const lock = findLock(project, cmd.lock_id);
      if (!lock) return reject('LOCK_VIOLATION', `unknown lock ${cmd.lock_id}`);
      project.lock_table = project.lock_table.filter((l) => l.lock_id !== cmd.lock_id);
      project.cumulative_protected_set.protected_lock_id_set =
        project.cumulative_protected_set.protected_lock_id_set.filter((id) => id !== cmd.lock_id);
      project.cumulative_protected_set.entries = project.cumulative_protected_set.entries.filter(
        (e) => e.lock_id !== cmd.lock_id
      );
      project.cumulative_protected_set.as_of_rev = newRev;
      return { ok: true, directClipIds: [] };
    }

    case 'PromoteAsset': {
      const asset = findAsset(project, cmd.asset_id);
      if (!asset) return reject('UNUSABLE_OR_ISOLATED', `unknown asset ${cmd.asset_id}`);
      if (asset.pool_status === 'reserve_unselected') {
        asset.pool_status = 'active_valid';
      } else if (asset.pool_status !== 'active_valid') {
        return reject('UNUSABLE_OR_ISOLATED', `asset ${asset.asset_id} is ${asset.pool_status}`);
      }
      return { ok: true, directClipIds: [] };
    }

    case 'VerifyVocalAnchor': {
      const anchor = project.timeline.markers.vocal_sync_anchors.find((a) => a.anchor_id === cmd.anchor_id);
      if (!anchor) return reject('SYNC_DRIFT', `unknown anchor ${cmd.anchor_id}`);
      anchor.verified_by = 'human';
      return { ok: true, directClipIds: [] };
    }

    case 'SetTrackMagneticMode': {
      const track = findTrack(project, cmd.track_id);
      if (!track) return reject('GAP_OR_DURATION', `unknown track ${cmd.track_id}`);
      track.magnetic_mode = Boolean(cmd.enabled);
      return { ok: true, directClipIds: [] };
    }

    case 'SetTrackExportEnabled': {
      const track = findTrack(project, cmd.track_id);
      if (!track) return reject('GAP_OR_DURATION', `unknown track ${cmd.track_id}`);
      track.export_enabled = Boolean(cmd.enabled);
      return { ok: true, directClipIds: [] };
    }

    case 'UpsertBeatMarker': {
      const beat = cmd.beat;
      if (!beat || !beat.beat_id || typeof beat.beat_id !== 'string') {
        return reject('GAP_OR_DURATION', 'invalid beat');
      }
      const frame = frameOfTime(beat.time, fps);
      if (frame === null || frame < 0 || frame > targetFrames) {
        return reject('GAP_OR_DURATION', 'beat time outside sequence');
      }
      const idx = project.timeline.markers.beats.findIndex((b) => b.beat_id === beat.beat_id);
      if (idx >= 0) project.timeline.markers.beats[idx] = structuredClone(beat);
      else project.timeline.markers.beats.push(structuredClone(beat));
      project.timeline.markers.beats.sort((a, b) => {
        const fa = frameOfTime(a.time, fps) ?? 0;
        const fb = frameOfTime(b.time, fps) ?? 0;
        return fa - fb || a.beat_id.localeCompare(b.beat_id);
      });
      return { ok: true, directClipIds: [] };
    }

    case 'DeleteBeatMarker': {
      const idx = project.timeline.markers.beats.findIndex((b) => b.beat_id === cmd.beat_id);
      if (idx === -1) return reject('GAP_OR_DURATION', `unknown beat ${cmd.beat_id}`);
      project.timeline.markers.beats.splice(idx, 1);
      return { ok: true, directClipIds: [] };
    }

    case 'ApplyCandidateBundle': {
      const ops = Array.isArray(cmd.ops) ? cmd.ops : [];
      if (ops.length === 0) return reject('GAP_OR_DURATION', 'candidate bundle has no ops');
      const direct = [];
      for (const op of ops) {
        const mapped = candidateOpToCommand(op);
        if (!mapped) return reject('GAP_OR_DURATION', `unknown candidate op ${op?.op_type}`);
        const result = applyRawCommand(project, mapped, newRev);
        if (!result.ok) return result;
        direct.push(...result.directClipIds);
      }
      for (const raw of cmd.auto_locks_on_accept ?? []) {
        const lock = materializeAutoLock(project, raw, newRev);
        if (!lock) return reject('LOCK_VIOLATION', 'invalid auto lock');
        if (findLock(project, lock.lock_id)) return reject('LOCK_VIOLATION', `duplicate lock ${lock.lock_id}`);
        addLockToProject(project, lock, newRev, 'CANDIDATE_ACCEPT');
      }
      if (typeof cmd.branch_id === 'string' && cmd.branch_id.length > 0) {
        project.active_branch_id = cmd.branch_id;
      }
      return { ok: true, directClipIds: [...new Set(direct)] };
    }

    case 'CorruptState': {
      return applyCorruptState(project, cmd, newRev);
    }

    default:
      return reject('GAP_OR_DURATION', `unknown command type ${cmd?.type}`);
  }
}

function sameRangeFrames(project, clip, nextRange) {
  const current = clipTlFrames(project, clip);
  return current && current.start === nextRange.start && current.end === nextRange.end;
}

function candidateOpToCommand(op) {
  if (!op || typeof op !== 'object') return null;
  switch (op.op_type) {
    case 'SPLIT_CLIP': {
      const ids = op.resulting_clip_ids ?? [];
      if (ids.length !== 2) return null;
      return {
        type: 'SplitClip',
        clip_id: op.target_clip_id,
        split_frame: op.split_frame,
        left_clip_id: ids[0],
        right_clip_id: ids[1],
      };
    }
    case 'REPLACE_CLIP':
      return {
        type: 'ReplaceSameLength',
        target_clip_id: op.target_clip_id,
        new_clip_id: op.new_clip_id,
        new_asset_id: op.new_asset_id,
        src_start_frame: op.src_start_frame,
        src_end_frame: op.src_end_frame,
        speed: op.new_speed ?? { num: 1, den: 1 },
        speed_approved: op.speed_approved ?? false,
        new_audio_muted: op.new_audio_muted,
      };
    case 'TRIM_EDGE':
      return {
        type: 'TrimEdge',
        clip_id: op.target_clip_id,
        edge: op.edge,
        new_frame: op.new_frame,
        ripple: op.ripple ?? false,
      };
    case 'MOVE_CLIP':
      return {
        type: 'MoveClip',
        clip_id: op.target_clip_id,
        to_frame: op.to_frame,
      };
    case 'DELETE_CLIP':
      return {
        type: 'DeleteClip',
        clip_id: op.target_clip_id,
        ripple: op.ripple ?? false,
      };
    default:
      return null;
  }
}

function materializeAutoLock(project, raw, newRev) {
  if (!raw || !raw.lock_id) return null;
  const fps = fpsOf(project);
  let scope;
  if (raw.clip_id) {
    const clip = findClip(project, raw.clip_id);
    if (!clip) return null;
    const range = clipTlFrames(project, clip);
    if (!range) return null;
    scope = {
      track_ids: [clip.track_id],
      clip_ids: [clip.clip_id],
      tl_range: rangeOfFrames(range.start, range.end, fps),
      edge_times: [timeOfFrame(range.start, fps), timeOfFrame(range.end, fps)],
    };
  } else {
    const range = raw.tl_range_frames;
    if (!range || !Number.isInteger(range.start) || !Number.isInteger(range.end) || range.start >= range.end) {
      return null;
    }
    scope = {
      track_ids: raw.track_ids ?? [],
      clip_ids: raw.clip_ids ?? [],
      tl_range: rangeOfFrames(range.start, range.end, fps),
      edge_times: [],
    };
  }
  return {
    lock_id: raw.lock_id,
    lock_code: raw.lock_code ?? 'LOCK-03',
    lock_type: raw.lock_type ?? 'VISUAL_SELECTION',
    strength: raw.strength ?? 'AI_GUARD',
    scope,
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
    created_at_rev: newRev,
    created_by: 'fuzz_candidate',
    reason: raw.reason ?? 'candidate auto lock',
  };
}

function applyCorruptState(project, cmd, newRev) {
  const fps = fpsOf(project);
  switch (cmd.kind) {
    case 'overlap': {
      const tracks = new Map();
      for (const clip of project.timeline.clips) {
        if (!tracks.has(clip.track_id)) tracks.set(clip.track_id, []);
        tracks.get(clip.track_id).push(clip);
      }
      const preferredTrack =
        project.timeline.tracks.find((t) => t.kind === 'video_primary' && (tracks.get(t.track_id)?.length ?? 0) >= 2)?.track_id ??
        [...tracks.keys()].find((tid) => (tracks.get(tid)?.length ?? 0) >= 2);
      if (!preferredTrack) return reject('GAP_OR_DURATION', 'no track with two clips to corrupt');
      const clips = tracks
        .get(preferredTrack)
        .map((c) => ({ c, range: clipTlFrames(project, c) }))
        .filter((x) => x.range)
        .sort((a, b) => a.range.start - b.range.start);
      if (clips.length < 2) return reject('GAP_OR_DURATION', 'no adjacent clips to overlap');
      const targetIndex = cmd.target_clip_id
        ? Math.max(0, clips.findIndex((x) => x.c.clip_id === cmd.target_clip_id))
        : 0;
      const left = clips[targetIndex];
      const right = clips[targetIndex + 1] ?? clips[targetIndex - 1];
      if (!left || !right) return reject('GAP_OR_DURATION', 'no pair to overlap');
      const later = left.range.start <= right.range.start ? right : left;
      const earlier = later === right ? left : right;
      later.c.tl_range = rangeOfFrames(earlier.range.end - 1, later.range.end, fps);
      return { ok: true, directClipIds: [] };
    }
    case 'lock': {
      const lock = project.lock_table.find((l) => l.strength === 'HARD_LOCK' && l.scope?.clip_ids?.length);
      if (!lock) return reject('GAP_OR_DURATION', 'no HARD_LOCK clip to corrupt');
      const clipId = lock.scope.clip_ids.find((id) => findClip(project, id));
      const clip = clipId ? findClip(project, clipId) : null;
      if (!clip) return reject('GAP_OR_DURATION', 'locked clip missing');
      if (!clip.transform) clip.transform = IDENTITY_TRANSFORM();
      clip.transform.x_micro += 1;
      return { ok: true, directClipIds: [] };
    }
    case 'length': {
      const target = targetFramesOf(project);
      if (target === null) return reject('GAP_OR_DURATION', 'target off grid');
      project.timeline.sequence.target_duration = timeOfFrame(target + 1, fps);
      return { ok: true, directClipIds: [] };
    }
    case 'reference': {
      const clip = cmd.target_clip_id ? findClip(project, cmd.target_clip_id) : project.timeline.clips[0];
      if (!clip) return reject('GAP_OR_DURATION', 'no clip to corrupt');
      clip.asset_id = 'ast_missing_fuzz_reference';
      return { ok: true, directClipIds: [] };
    }
    default:
      return reject('GAP_OR_DURATION', `unknown corrupt kind ${cmd.kind}`);
  }
}

// ---------------------------------------------------------------- validated command execution

/**
 * Apply one command transactionally:
 * - rejected commands return the original project unchanged
 * - accepted commands update AI_GUARD scopes/fingerprints and revision counters
 * - normal commands are validated against all invariants before being accepted
 * - CorruptState bypasses validation so the runner can exercise failure shrinking
 */
export function applyCommand(project, cmd, options = {}) {
  const before = project;
  const candidate = cloneProject(project);
  const newRev = (before.current_rev ?? 0) + 1;
  const raw = applyRawCommand(candidate, cmd, newRev);
  if (!raw.ok) {
    return {
      accepted: false,
      status: 'rejected',
      project: before,
      diagnostics: [{ primary_code: raw.code, message: raw.message }],
      violations: [],
      directClipIds: [],
      command: cmd,
    };
  }
  const directClipIds = raw.directClipIds ?? [];
  updateAiGuardLocks(candidate, directClipIds, newRev);
  candidate.current_rev = newRev;
  candidate.audit_seq = (before.audit_seq ?? 0) + 1;

  if (cmd.type !== 'CorruptState' && options.validate !== false) {
    const inv = checkInvariants(candidate, { before, command: cmd, directClipIds });
    if (!inv.ok) {
      return {
        accepted: false,
        status: 'rejected',
        project: before,
        diagnostics: inv.violations,
        violations: inv.violations,
        directClipIds,
        command: cmd,
      };
    }
  }
  return {
    accepted: true,
    status: 'accepted',
    project: candidate,
    diagnostics: [],
    violations: [],
    directClipIds,
    command: cmd,
  };
}
