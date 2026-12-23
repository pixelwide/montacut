#!/usr/bin/env node
// Builds multi-track overlap projects (1/2/4/5/7 simultaneous video tracks) from MV clip copies.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const [outPath, mediaRoot, tracksArg = '1', framesArg = '195'] = process.argv.slice(2);
if (!outPath || !mediaRoot) {
  console.error('usage: generate_project.mjs <out.json> <media_root> [tracks] [frames_per_clip]');
  process.exit(2);
}
const trackCount = Number.parseInt(tracksArg, 10);
const framesPerClip = Number.parseInt(framesArg, 10);
if (!Number.isInteger(trackCount) || trackCount < 1 || trackCount > 7) throw new Error('tracks must be 1..7');
if (!Number.isInteger(framesPerClip) || framesPerClip < 30) throw new Error('frames per clip too small');

const clipDirRel = 'clips/part-167';
const clipNames = fs.readdirSync(path.join(mediaRoot, clipDirRel))
  .filter((n) => n.endsWith('.mp4'))
  .sort((a, b) => a.localeCompare(b, 'ko'));
if (clipNames.length !== 30) throw new Error(`expected 30 clips, found ${clipNames.length}`);

function sha256(file) {
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.allocUnsafe(1024 * 1024);
  try {
    while (true) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (n <= 0) break;
      h.update(buf.subarray(0, n));
    }
  } finally {
    fs.closeSync(fd);
  }
  return h.digest('hex');
}

const rt = (num, timebase, rate_den = 1) => ({ num, timebase, rate_den });
const rng = (s, e, timebase, rate_den = 1) => ({ start: rt(s, timebase, rate_den), end: rt(e, timebase, rate_den) });
const fps = { num: 30, den: 1 };
const repeats = 4;
const clipCount = clipNames.length * repeats;
const totalFrames = clipCount * framesPerClip;
const sampleRate = 48000;
const masterSamples = 8676480;
const totalSamples = Math.ceil((totalFrames / 30) * sampleRate);
const masterClipSamples = 5422 * 1600;
const masterClips = Math.ceil(totalSamples / masterClipSamples);

const roles = ['dance', 'singer1', 'singer2', 'drama', 'reaction'];
const assets = [];
for (let i = 0; i < clipNames.length; i++) {
  const rel = `${clipDirRel}/${clipNames[i]}`;
  assets.push({
    asset_id: `ast_v_${String(i).padStart(2, '0')}`,
    rel_path: rel,
    content_sha256: sha256(path.join(mediaRoot, rel)),
    media_kind: 'video',
    role: roles[i % roles.length],
    sub_role: null,
    source_part_id: 'part-167',
    pool_status: 'active_valid',
    quarantine_reason: null,
    stream_timebase: 24,
    source_start: rt(0, 24),
    duration: rt(159, 24),
    embedded_audio_present: true,
    proxy_map_ref: null,
    status: 'online',
    rights_note: 'mv-test-media',
  });
}
assets.push({
  asset_id: 'ast_master',
  rel_path: 'master.wav',
  content_sha256: sha256(path.join(mediaRoot, 'master.wav')),
  media_kind: 'audio',
  role: 'master_audio',
  sub_role: null,
  source_part_id: 'master',
  pool_status: 'active_valid',
  quarantine_reason: null,
  stream_timebase: 48000,
  source_start: rt(0, sampleRate),
  duration: rt(masterSamples, sampleRate),
  embedded_audio_present: false,
  proxy_map_ref: null,
  status: 'online',
  rights_note: 'mv-test-media',
});

const identityTransform = () => ({
  x_micro: 0,
  y_micro: 0,
  scale_x_micro: 1000000,
  scale_y_micro: 1000000,
  crop: { top_micro: 0, right_micro: 0, bottom_micro: 0, left_micro: 0 },
  opacity_micro: 1000000,
  keyframes: [],
});

const clips = [];
for (let k = 0; k < masterClips; k++) {
  const tlStart = k * masterClipSamples;
  const tlEnd = Math.min(totalSamples, tlStart + masterClipSamples);
  const len = tlEnd - tlStart;
  clips.push({
    clip_id: `clp_a_${String(k).padStart(3, '0')}`,
    track_id: 'trk_a_master',
    asset_id: 'ast_master',
    role_hint: 'master_audio',
    sub_role_hint: null,
    src_range: rng(0, len, sampleRate),
    tl_range: rng(tlStart, tlEnd, sampleRate),
    speed: { num: 1, den: 1 },
    speed_approved: false,
    freeze_pad_frames: 0,
    freeze_pad_approved: false,
    transform: identityTransform(),
    audio_link: {
      linked_audio_clip_id: null,
      gain_milli_db: 0,
      muted: false,
      l_cut_offset: rt(0, 30),
      audio_tail_range: null,
    },
    sync_parent: { parent_clip_id: null, offset: rt(0, 30) },
    transition_in: null,
    transition_out: null,
    speed_ramp: null,
    origin: { created_by: 'human', created_at_rev: 0, split_from_clip_id: null },
  });
}

const tracks = [
  { track_id: 'trk_a_master', kind: 'audio_master', order: 0, magnetic_mode: false, muted: false, export_enabled: true },
];
for (let t = 0; t < trackCount; t++) {
  const trackId = `trk_v${t + 1}`;
  tracks.push({
    track_id: trackId,
    kind: t === 0 ? 'video_primary' : 'video_overlay',
    order: t + 1,
    magnetic_mode: t === 0,
    muted: false,
    export_enabled: true,
  });
  for (let i = 0; i < clipCount; i++) {
    const assetIdx = (i + t * 7) % clipNames.length;
    const tlStart = i * framesPerClip;
    const tlEnd = tlStart + framesPerClip;
    clips.push({
      clip_id: `clp_v${t + 1}_${String(i).padStart(3, '0')}`,
      track_id: trackId,
      asset_id: `ast_v_${String(assetIdx).padStart(2, '0')}`,
      role_hint: roles[assetIdx % roles.length],
      sub_role_hint: null,
      src_range: rng(0, Math.min(156, Math.round(framesPerClip * 24 / 30)), 24),
      tl_range: rng(tlStart, tlEnd, 30),
      speed: { num: 1, den: 1 },
      speed_approved: false,
      freeze_pad_frames: 0,
      freeze_pad_approved: false,
      transform: identityTransform(),
      audio_link: {
        linked_audio_clip_id: null,
        gain_milli_db: 0,
        muted: true,
        l_cut_offset: rt(0, 30),
        audio_tail_range: null,
      },
      sync_parent: { parent_clip_id: null, offset: rt(0, 30) },
      transition_in: null,
      transition_out: null,
      speed_ramp: null,
      origin: { created_by: 'human', created_at_rev: 0, split_from_clip_id: null },
    });
  }
}

const project = {
  schema_version: 'montacut-ir/0.2.1',
  project_id: `proj_overlap_${trackCount}trk`,
  current_rev: 0,
  audit_seq: 0,
  active_branch_id: null,
  assets,
  segment_tags: [],
  timeline: {
    sequence: {
      sequence_id: `seq_overlap_${trackCount}trk`,
      name: `Overlap ${trackCount} tracks`,
      kind: 'mv',
      width: 1920,
      height: 1080,
      aspect_ratio: '16:9',
      fps,
      audio_sample_rate: sampleRate,
      color_space: 'bt709',
      target_duration: rt(totalFrames, 30),
      origin_binding: null,
      template_version: null,
      output_policy: { allowed_audio_roles: ['master_audio'], embedded_audio_allowed: false },
    },
    tracks,
    clips,
    subtitles: [],
    markers: {
      beat_grid_status: 'MISSING', beats: [], song_sections: [], vocal_sync_anchors: [],
      dialogue_segments: [], dialogue_pauses: [], reversal_points: [],
    },
  },
  lock_table: [],
  cumulative_protected_set: { as_of_rev: 0, protected_lock_id_set: [], entries: [] },
};

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(project));
console.log(JSON.stringify({
  project: outPath, tracks: trackCount, clips_per_track: clipCount,
  video_clips: clipCount * trackCount, total_frames: totalFrames,
}));
