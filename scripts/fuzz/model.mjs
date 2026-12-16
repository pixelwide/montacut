/**
 * IR 0.2.1 project model helpers and invariant checks for the command fuzz harness.
 * The harness operates on real synthetic IR documents (default: mv_v0.project.json)
 * and mirrors the invariants enforced by montacut-ir/validate + montacut-core/lock.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const BASE_PROJECT_REL = 'fixtures/synthetic/exchange/mv_v0.project.json';
export const BASE_PROJECT_PATH = path.join(REPO_ROOT, BASE_PROJECT_REL);

export const INVARIANT_KINDS = [
  'time_overlap',
  'lock_violation',
  'total_length',
  'reference_integrity',
  'range_validity',
  'asset_policy',
  'output_policy',
];

export function loadBaseProject(filePath = BASE_PROJECT_PATH) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

export function cloneProject(project) {
  return structuredClone(project);
}

export function fpsOf(project) {
  return project.timeline.sequence.fps;
}

export function targetFramesOf(project) {
  return frameOfTime(project.timeline.sequence.target_duration, fpsOf(project));
}

// ---------------------------------------------------------------- exact frame/time helpers

/**
 * Convert a RationalTime to an exact frame index at `fps`.
 * Returns null when the value is not on the frame grid or is not finite.
 */
export function frameOfTime(t, fps) {
  if (!t || typeof t !== 'object') return null;
  const numRaw = t.num;
  const timebaseRaw = t.timebase;
  const rateDenRaw = t.rate_den ?? 1;
  if (!Number.isInteger(numRaw) || !Number.isInteger(timebaseRaw) || !Number.isInteger(rateDenRaw)) {
    return null;
  }
  if (!Number.isInteger(fps?.num) || !Number.isInteger(fps?.den) || fps.num <= 0 || fps.den <= 0) {
    return null;
  }
  if (timebaseRaw === 0 || rateDenRaw === 0) return null;
  const num = BigInt(numRaw) * BigInt(rateDenRaw) * BigInt(fps.num);
  const den = BigInt(timebaseRaw) * BigInt(fps.den);
  if (den === 0n) return null;
  if (num % den !== 0n) return null;
  const value = num / den;
  const limit = BigInt(Number.MAX_SAFE_INTEGER);
  if (value > limit || value < -limit) return null;
  return Number(value);
}

/** RationalTime for an exact frame index at `fps`. */
export function timeOfFrame(frame, fps) {
  return { num: frame, timebase: fps.num, rate_den: fps.den };
}

export function rangeOfFrames(start, end, fps) {
  return {
    start: timeOfFrame(start, fps),
    end: timeOfFrame(end, fps),
  };
}

export function frameRangeOfTimeRange(range, fps) {
  if (!range) return null;
  const start = frameOfTime(range.start, fps);
  const end = frameOfTime(range.end, fps);
  if (start === null || end === null) return null;
  return { start, end };
}

export function clipTlFrames(project, clip) {
  return frameRangeOfTimeRange(clip.tl_range, fpsOf(project));
}

export function clipSrcFrames(project, clip) {
  return frameRangeOfTimeRange(clip.src_range, fpsOf(project));
}

export function assetWindowFrames(project, asset) {
  const fps = fpsOf(project);
  const start = frameOfTime(asset.source_start, fps);
  const duration = frameOfTime(asset.duration, fps);
  if (start === null || duration === null) return null;
  return { start, end: start + duration };
}

/** Multiply an integer frame delta by speed (num/den); null when not exact. */
export function scaleFramesExact(deltaFrames, speed) {
  const num = BigInt(deltaFrames) * BigInt(speed.num);
  const den = BigInt(speed.den);
  if (den === 0n) return null;
  if (num % den !== 0n) return null;
  const value = num / den;
  const limit = BigInt(Number.MAX_SAFE_INTEGER);
  if (value > limit || value < -limit) return null;
  return Number(value);
}

// ---------------------------------------------------------------- deterministic deep compare/hash

export function canonicalStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalStringify(value[k])}`).join(',')}}`;
}

export function sameValue(a, b) {
  return canonicalStringify(a) === canonicalStringify(b);
}

export function fingerprintFor(project, lock) {
  const scoped = project.timeline.clips.filter((c) => lock.scope.clip_ids.includes(c.clip_id));
  const payload = canonicalStringify({ tl_range: lock.scope.tl_range, clips: scoped });
  return `sha256:${crypto.createHash('sha256').update(payload).digest('hex')}`;
}

// ---------------------------------------------------------------- invariant checker

function pushViolation(out, kind, violationPath, detail) {
  out.push({ kind, path: violationPath, detail });
}

function mapBy(items, key) {
  const map = new Map();
  for (const item of items ?? []) {
    if (item && typeof item[key] === 'string') map.set(item[key], item);
  }
  return map;
}

function isVideoTrackKind(kind) {
  return kind === 'video_primary' || kind === 'video_overlay';
}

function isAudioTrackKind(kind) {
  return typeof kind === 'string' && kind.startsWith('audio_');
}

function isGuideTrackKind(kind) {
  return kind === 'audio_vocal_guide' || kind === 'audio_mr_guide';
}

function assetFitsTrack(asset, track) {
  if (!asset || !track) return false;
  if (isVideoTrackKind(track.kind)) {
    return asset.media_kind === 'video' || asset.media_kind === 'image';
  }
  if (track.kind === 'subtitle') return asset.media_kind === 'subtitle';
  if (isAudioTrackKind(track.kind)) return asset.media_kind === 'audio';
  return false;
}

/**
 * Check all IR command invariants on a project.
 * `options.before` + `options.command`/`options.directClipIds` enable the
 * lock immutability checks (HARD_LOCK cannot change; AI_GUARD only direct edits).
 */
export function checkInvariants(project, options = {}) {
  const out = [];
  checkReferenceIntegrity(project, out);
  checkRangeValidity(project, out);
  checkAssetPolicy(project, out);
  checkTimeOverlap(project, out);
  checkTotalLength(project, out);
  checkOutputPolicy(project, out);
  checkLocks(project, options, out);
  return { ok: out.length === 0, violations: out };
}

function checkReferenceIntegrity(project, out) {
  if (!project || typeof project !== 'object') {
    pushViolation(out, 'reference_integrity', '/', 'project is not an object');
    return;
  }
  const assets = project.assets ?? [];
  const tracks = project.timeline?.tracks ?? [];
  const clips = project.timeline?.clips ?? [];
  const subtitles = project.timeline?.subtitles ?? [];
  const locks = project.lock_table ?? [];
  const beats = project.timeline?.markers?.beats ?? [];

  const assetMap = mapBy(assets, 'asset_id');
  const trackMap = mapBy(tracks, 'track_id');
  const clipMap = mapBy(clips, 'clip_id');
  const subtitleMap = mapBy(subtitles, 'subtitle_id');
  const anchorMap = mapBy(project.timeline?.markers?.vocal_sync_anchors ?? [], 'anchor_id');

  const dupCheck = (items, key, base) => {
    const seen = new Set();
    for (const item of items) {
      const id = item?.[key];
      if (typeof id !== 'string' || id.length === 0) {
        pushViolation(out, 'reference_integrity', `${base}`, `missing ${key}`);
      } else if (seen.has(id)) {
        pushViolation(out, 'reference_integrity', `${base}/${id}`, 'duplicate id');
      } else {
        seen.add(id);
      }
    }
  };
  dupCheck(assets, 'asset_id', '/assets');
  dupCheck(tracks, 'track_id', '/timeline/tracks');
  dupCheck(clips, 'clip_id', '/timeline/clips');
  dupCheck(subtitles, 'subtitle_id', '/timeline/subtitles');
  dupCheck(locks, 'lock_id', '/lock_table');
  dupCheck(beats, 'beat_id', '/timeline/markers/beats');

  const seq = project.timeline?.sequence;
  if (!seq || !seq.fps || seq.fps.num === 0 || seq.fps.den === 0 || seq.audio_sample_rate === 0) {
    pushViolation(out, 'reference_integrity', '/timeline/sequence', 'fps/sample rate is zero or missing');
  }

  for (const clip of clips) {
    const base = `/timeline/clips/${clip.clip_id}`;
    if (!trackMap.has(clip.track_id)) {
      pushViolation(out, 'reference_integrity', `${base}/track_id`, `unknown track ${clip.track_id}`);
    }
    if (!assetMap.has(clip.asset_id)) {
      pushViolation(out, 'reference_integrity', `${base}/asset_id`, `unknown asset ${clip.asset_id}`);
    }
    const linked = clip.audio_link?.linked_audio_clip_id;
    if (linked !== null && linked !== undefined && !clipMap.has(linked)) {
      pushViolation(out, 'reference_integrity', `${base}/audio_link/linked_audio_clip_id`, `unknown clip ${linked}`);
    }
    const parent = clip.sync_parent?.parent_clip_id;
    if (parent !== null && parent !== undefined && !clipMap.has(parent)) {
      pushViolation(out, 'reference_integrity', `${base}/sync_parent/parent_clip_id`, `unknown clip ${parent}`);
    }
  }

  for (const subtitle of subtitles) {
    const base = `/timeline/subtitles/${subtitle.subtitle_id}`;
    const track = trackMap.get(subtitle.track_id);
    if (!track) {
      pushViolation(out, 'reference_integrity', `${base}/track_id`, `unknown track ${subtitle.track_id}`);
    } else if (track.kind !== 'subtitle') {
      pushViolation(out, 'reference_integrity', `${base}/track_id`, `track ${track.track_id} is not subtitle`);
    }
  }

  for (const lock of locks) {
    const base = `/lock_table/${lock.lock_id}`;
    for (const trackId of lock.scope?.track_ids ?? []) {
      if (!trackMap.has(trackId)) {
        pushViolation(out, 'reference_integrity', `${base}/scope/track_ids`, `unknown track ${trackId}`);
      }
    }
    for (const clipId of lock.scope?.clip_ids ?? []) {
      if (!clipMap.has(clipId)) {
        pushViolation(out, 'reference_integrity', `${base}/scope/clip_ids`, `unknown clip ${clipId}`);
      }
    }
    for (const anchorId of lock.constraints?.anchor_ids ?? []) {
      if (!anchorMap.has(anchorId)) {
        pushViolation(out, 'reference_integrity', `${base}/constraints/anchor_ids`, `unknown anchor ${anchorId}`);
      }
    }
  }

  const cps = project.cumulative_protected_set;
  if (!cps) {
    pushViolation(out, 'reference_integrity', '/cumulative_protected_set', 'missing cumulative protected set');
  } else {
    const inSet = [...(cps.protected_lock_id_set ?? [])].sort();
    const inEntries = (cps.entries ?? []).map((e) => e.lock_id).sort();
    if (canonicalStringify(inSet) !== canonicalStringify(inEntries)) {
      pushViolation(
        out,
        'reference_integrity',
        '/cumulative_protected_set/protected_lock_id_set',
        'protected_lock_id_set and entries differ'
      );
    }
    const lockMap = mapBy(locks, 'lock_id');
    for (const entry of cps.entries ?? []) {
      const lock = lockMap.get(entry.lock_id);
      if (!lock) {
        pushViolation(
          out,
          'reference_integrity',
          `/cumulative_protected_set/entries/${entry.lock_id}`,
          'lock is not in the lock table'
        );
      } else if (lock.strength !== entry.strength) {
        pushViolation(
          out,
          'reference_integrity',
          `/cumulative_protected_set/entries/${entry.lock_id}/strength`,
          'strength differs from lock table'
        );
      }
    }
  }

  const markers = project.timeline?.markers;
  for (const anchor of markers?.vocal_sync_anchors ?? []) {
    if (!assetMap.has(anchor.asset_id)) {
      pushViolation(
        out,
        'reference_integrity',
        `/timeline/markers/vocal_sync_anchors/${anchor.anchor_id}/asset_id`,
        `unknown asset ${anchor.asset_id}`
      );
    }
  }
  void subtitleMap;
}

function checkRangeValidity(project, out) {
  const fps = fpsOf(project);
  const target = targetFramesOf(project);
  if (target === null || target <= 0) {
    pushViolation(out, 'range_validity', '/timeline/sequence/target_duration', 'target duration is not a positive frame count');
    return;
  }
  const assets = mapBy(project.assets, 'asset_id');
  const tracks = mapBy(project.timeline.tracks, 'track_id');

  for (const clip of project.timeline.clips) {
    const base = `/timeline/clips/${clip.clip_id}`;
    const tl = clipTlFrames(project, clip);
    const src = clipSrcFrames(project, clip);
    if (!tl) {
      pushViolation(out, 'range_validity', `${base}/tl_range`, 'timeline range is not on the frame grid');
      continue;
    }
    if (!src) {
      pushViolation(out, 'range_validity', `${base}/src_range`, 'source range is not on the frame grid');
      continue;
    }
    if (tl.start >= tl.end) {
      pushViolation(out, 'range_validity', `${base}/tl_range`, `invalid timeline range [${tl.start},${tl.end})`);
    }
    if (tl.start < 0 || tl.end > target) {
      pushViolation(out, 'range_validity', `${base}/tl_range`, `range [${tl.start},${tl.end}) outside [0,${target})`);
    }
    if (src.start >= src.end) {
      pushViolation(out, 'range_validity', `${base}/src_range`, `invalid source range [${src.start},${src.end})`);
    }
    if (src.start < 0) {
      pushViolation(out, 'range_validity', `${base}/src_range`, 'source range starts before zero');
    }
    const asset = assets.get(clip.asset_id);
    if (asset) {
      const window = assetWindowFrames(project, asset);
      if (!window) {
        pushViolation(out, 'range_validity', `/assets/${asset.asset_id}/duration`, 'asset window is not on the frame grid');
      } else if (src.start < window.start || src.end > window.end) {
        pushViolation(
          out,
          'range_validity',
          `${base}/src_range`,
          `source range [${src.start},${src.end}) outside asset window [${window.start},${window.end})`
        );
      }
    }
    const speed = clip.speed;
    if (!speed || !Number.isInteger(speed.num) || !Number.isInteger(speed.den) || speed.num <= 0 || speed.den <= 0) {
      pushViolation(out, 'range_validity', `${base}/speed`, 'speed must have positive integer num/den');
    } else if ((clip.freeze_pad_frames ?? 0) === 0) {
      const srcLen = src.end - src.start;
      const tlLen = tl.end - tl.start;
      // Exact rational equality: srcLen == tlLen * (speed.num / speed.den)
      if (BigInt(srcLen) * BigInt(speed.den) !== BigInt(tlLen) * BigInt(speed.num)) {
        pushViolation(out, 'range_validity', `${base}/src_range`, 'source length differs from timeline length x speed');
      }
    }
    if (clip.freeze_pad_frames > 0 && !clip.freeze_pad_approved) {
      pushViolation(out, 'output_policy', `${base}/freeze_pad_frames`, 'freeze padding without approval');
    }
    if (tracks.get(clip.track_id)) {
      // Video/subtitle clips are frame-gridded; audio clips are sample-gridded.
      // frameOfTime already requires exact frame alignment, which is stronger than sample
      // alignment at 30fps/48kHz (1 frame = 1600 samples).
    }
  }

  for (const subtitle of project.timeline.subtitles ?? []) {
    const range = frameRangeOfTimeRange(subtitle.tl_range, fps);
    const base = `/timeline/subtitles/${subtitle.subtitle_id}/tl_range`;
    if (!range) {
      pushViolation(out, 'range_validity', base, 'subtitle range is not on the frame grid');
    } else if (range.start < 0 || range.end > target || range.start >= range.end) {
      pushViolation(out, 'range_validity', base, `invalid subtitle range [${range.start},${range.end})`);
    }
  }

  const markers = project.timeline.markers;
  for (const beat of markers?.beats ?? []) {
    const frame = frameOfTime(beat.time, fps);
    if (frame === null || frame < 0 || frame > target) {
      pushViolation(out, 'range_validity', `/timeline/markers/beats/${beat.beat_id}/time`, 'beat time outside sequence');
    }
  }
  for (const section of markers?.song_sections ?? []) {
    const range = frameRangeOfTimeRange(section.tl_range, fps);
    if (!range || range.start >= range.end) {
      pushViolation(out, 'range_validity', `/timeline/markers/song_sections/${section.section_id}/tl_range`, 'invalid section range');
    }
  }
  for (const seg of markers?.dialogue_segments ?? []) {
    const range = frameRangeOfTimeRange(seg.tl_range, fps);
    if (!range || range.start >= range.end) {
      pushViolation(out, 'range_validity', `/timeline/markers/dialogue_segments/${seg.segment_id}/tl_range`, 'invalid dialogue range');
    }
  }
  for (const pause of markers?.dialogue_pauses ?? []) {
    const range = frameRangeOfTimeRange(pause.tl_range, fps);
    if (!range || range.start >= range.end) {
      pushViolation(out, 'range_validity', `/timeline/markers/dialogue_pauses/${pause.pause_id}/tl_range`, 'invalid pause range');
    }
  }
  for (const lock of project.lock_table) {
    const range = frameRangeOfTimeRange(lock.scope?.tl_range, fps);
    if (!range || range.start >= range.end) {
      pushViolation(out, 'range_validity', `/lock_table/${lock.lock_id}/scope/tl_range`, 'invalid lock scope range');
    }
  }
}

function checkAssetPolicy(project, out) {
  const assets = mapBy(project.assets, 'asset_id');
  const tracks = mapBy(project.timeline.tracks, 'track_id');
  for (const clip of project.timeline.clips) {
    const base = `/timeline/clips/${clip.clip_id}`;
    const asset = assets.get(clip.asset_id);
    const track = tracks.get(clip.track_id);
    if (!asset) continue;
    if (asset.pool_status !== 'active_valid') {
      pushViolation(out, 'asset_policy', `${base}/asset_id`, `asset ${asset.asset_id} is ${asset.pool_status}`);
    }
    if (asset.status === 'offline' || asset.status === 'hash_mismatch') {
      pushViolation(out, 'asset_policy', `${base}/asset_id`, `asset ${asset.asset_id} is ${asset.status}`);
    }
    if (track && !assetFitsTrack(asset, track)) {
      pushViolation(
        out,
        'asset_policy',
        `${base}/asset_id`,
        `asset kind ${asset.media_kind} does not fit track kind ${track.kind}`
      );
    }
  }
}

function checkTimeOverlap(project, out) {
  const fps = fpsOf(project);
  const byTrack = new Map();
  for (const clip of project.timeline.clips) {
    const range = clipTlFrames(project, clip);
    if (!range || range.start >= range.end) continue;
    if (!byTrack.has(clip.track_id)) byTrack.set(clip.track_id, []);
    byTrack.get(clip.track_id).push({ clip, range });
  }
  for (const [trackId, entries] of byTrack) {
    const sorted = [...entries].sort(
      (a, b) => a.range.start - b.range.start || a.clip.clip_id.localeCompare(b.clip.clip_id)
    );
    for (let i = 0; i < sorted.length; i += 1) {
      for (let j = i + 1; j < sorted.length; j += 1) {
        const a = sorted[i];
        const b = sorted[j];
        const interStart = Math.max(a.range.start, b.range.start);
        const interEnd = Math.min(a.range.end, b.range.end);
        if (interStart >= interEnd) continue;
        const later = b.range.start >= a.range.start ? b.clip : a.clip;
        const transition = later.transition_in;
        const transitionFrames =
          transition && transition.approved ? frameOfTime(transition.duration, fps) : null;
        const covered =
          transitionFrames !== null &&
          transitionFrames !== undefined &&
          transitionFrames === interEnd - interStart;
        if (!covered) {
          pushViolation(
            out,
            'time_overlap',
            `/timeline/clips/${later.clip_id}/tl_range`,
            `overlaps ${a.clip.clip_id} on ${trackId} by ${interEnd - interStart} frame(s)`
          );
        }
      }
    }
  }
}

function checkTotalLength(project, out) {
  const target = targetFramesOf(project);
  if (target === null || target <= 0) return;
  for (const track of project.timeline.tracks) {
    if (track.kind !== 'video_primary') continue;
    const ranges = project.timeline.clips
      .filter((c) => c.track_id === track.track_id)
      .map((c) => clipTlFrames(project, c))
      .filter(Boolean)
      .sort((a, b) => a.start - b.start || a.end - b.end);
    let cursor = 0;
    let total = 0;
    for (const range of ranges) {
      total += Math.max(0, range.end - range.start);
      if (range.start > cursor) {
        pushViolation(
          out,
          'total_length',
          `/timeline/tracks/${track.track_id}`,
          `gap [${cursor},${range.start}) on video_primary track`
        );
      }
      if (range.end > cursor) cursor = range.end;
    }
    if (cursor !== target) {
      pushViolation(
        out,
        'total_length',
        `/timeline/tracks/${track.track_id}`,
        `video_primary coverage ends at ${cursor}, expected ${target}`
      );
    }
    if (total !== target) {
      pushViolation(
        out,
        'total_length',
        `/timeline/tracks/${track.track_id}`,
        `video_primary clip length sum is ${total}, expected ${target}`
      );
    }
  }
}

function checkOutputPolicy(project, out) {
  const seq = project.timeline.sequence;
  const policy = seq.output_policy;
  const assets = mapBy(project.assets, 'asset_id');
  const tracks = mapBy(project.timeline.tracks, 'track_id');

  for (const track of project.timeline.tracks) {
    if (isGuideTrackKind(track.kind) && track.export_enabled) {
      pushViolation(out, 'output_policy', `/timeline/tracks/${track.track_id}/export_enabled`, 'guide track must not be exported');
    }
  }
  for (const clip of project.timeline.clips) {
    const base = `/timeline/clips/${clip.clip_id}`;
    const track = tracks.get(clip.track_id);
    const asset = assets.get(clip.asset_id);
    if (clip.speed && !(clip.speed.num === 1 && clip.speed.den === 1) && !clip.speed_approved) {
      pushViolation(out, 'output_policy', `${base}/speed`, 'unapproved speed change');
    }
    if (!track || !asset) continue;
    if (isVideoTrackKind(track.kind) && !clip.audio_link?.muted && !policy.embedded_audio_allowed) {
      pushViolation(out, 'output_policy', `${base}/audio_link/muted`, 'embedded video audio must be muted');
    }
    if (isAudioTrackKind(track.kind) && track.export_enabled && !track.muted) {
      if (asset.role === 'vocal_guide' || asset.role === 'mr_guide') {
        pushViolation(out, 'output_policy', `${base}/asset_id`, 'guide audio on exported track');
      } else if (!policy.allowed_audio_roles.includes(asset.role)) {
        pushViolation(out, 'output_policy', `${base}/asset_id`, `audio role ${asset.role} not allowed`);
      }
    }
  }
}

function checkLocks(project, options, out) {
  const fps = fpsOf(project);
  const clips = mapBy(project.timeline.clips, 'clip_id');
  const before = options.before;
  const directClipIds = new Set(options.directClipIds ?? []);

  for (const lock of project.lock_table) {
    const base = `/lock_table/${lock.lock_id}`;
    const constraints = lock.constraints ?? {};
    const shapeOk =
      (lock.lock_code === 'LOCK-05' ? constraints.relative_anchor != null : constraints.relative_anchor == null) &&
      (constraints.sync_policy !== 'PINNED_FIXED_0F' ||
        (constraints.tolerance_frames === 0 && lock.strength === 'HARD_LOCK'));
    if (!shapeOk) {
      pushViolation(out, 'lock_violation', base, 'lock code/anchor/sync policy shape is inconsistent');
    }
    if (lock.scope?.clip_ids?.length) {
      const scoped = lock.scope.clip_ids.map((id) => clips.get(id)).filter(Boolean);
      if (scoped.length === lock.scope.clip_ids.length) {
        const ranges = scoped.map((c) => clipTlFrames(project, c)).filter(Boolean);
        if (ranges.length === scoped.length) {
          const minStart = Math.min(...ranges.map((r) => r.start));
          const maxEnd = Math.max(...ranges.map((r) => r.end));
          const scopeRange = frameRangeOfTimeRange(lock.scope.tl_range, fps);
          if (!scopeRange || scopeRange.start !== minStart || scopeRange.end !== maxEnd) {
            pushViolation(
              out,
              'lock_violation',
              `${base}/scope/tl_range`,
              `scope range does not match scoped clip bounds [${minStart},${maxEnd})`
            );
          }
        }
      }
    }
  }

  if (!before) return;
  const beforeClips = mapBy(before.timeline.clips, 'clip_id');
  const afterClips = clips;
  const afterLocks = mapBy(project.lock_table, 'lock_id');
  for (const oldLock of before.lock_table) {
    const newLock = afterLocks.get(oldLock.lock_id);
    if (!newLock) continue; // explicitly unlocked
    if (oldLock.strength === 'HARD_LOCK') {
      for (const clipId of oldLock.scope?.clip_ids ?? []) {
        const oldClip = beforeClips.get(clipId);
        const newClip = afterClips.get(clipId);
        if (!oldClip) continue;
        if (!newClip) {
          pushViolation(out, 'lock_violation', `/lock_table/${oldLock.lock_id}`, `locked clip ${clipId} disappeared`);
        } else if (!sameValue(oldClip, newClip)) {
          pushViolation(out, 'lock_violation', `/lock_table/${oldLock.lock_id}`, `HARD_LOCK clip ${clipId} changed`);
        }
      }
      if (!sameValue(oldLock.scope?.tl_range, newLock.scope?.tl_range)) {
        pushViolation(out, 'lock_violation', `/lock_table/${oldLock.lock_id}/scope/tl_range`, 'HARD_LOCK scope range changed');
      }
    } else if (oldLock.strength === 'AI_GUARD') {
      for (const clipId of oldLock.scope?.clip_ids ?? []) {
        const oldClip = beforeClips.get(clipId);
        const newClip = afterClips.get(clipId);
        if (!oldClip) continue;
        if (!newClip) {
          pushViolation(out, 'lock_violation', `/lock_table/${oldLock.lock_id}`, `AI_GUARD clip ${clipId} disappeared`);
        } else if (!sameValue(oldClip, newClip) && !directClipIds.has(clipId)) {
          pushViolation(out, 'lock_violation', `/lock_table/${oldLock.lock_id}`, `AI_GUARD clip ${clipId} changed indirectly`);
        }
      }
    }
  }
}

export function uniqueViolationKinds(violations) {
  return [...new Set(violations.map((v) => v.kind))].sort();
}
