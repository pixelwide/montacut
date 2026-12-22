#!/usr/bin/env node
// Builds a 120-clip MV project by repeating the 30 real test clips 4x.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const outPath = args[0];
const mediaRoot = args[1];
const clipDirRel = 'clips/part-167';

if (!outPath || !mediaRoot) {
  console.error('usage: generate_project.mjs <out.json> <media_root>');
  process.exit(2);
}

const clipNames = fs.readdirSync(path.join(mediaRoot, clipDirRel))
  .filter((n) => n.endsWith('.mp4'))
  .sort((a, b) => a.localeCompare(b, 'ko'));
if (clipNames.length !== 30) {
  throw new Error(`expected 30 clips, found ${clipNames.length}`);
}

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
const clipCount = clipNames.length * repeats; // 120 video clips
const framesPerClip = 195; // 156f@24 == 195f@30 == 6.5s
const srcFramesPerClip = 156;
const totalFrames = clipCount * framesPerClip; // 23400f == 780s
const sampleRate = 48000;
const masterSamples = 8676480; // 180.76s @48k from ffprobe
const totalSamples = 780 * sampleRate;
// Audio clip ranges must align to both 48kHz samples and the 30fps frame grid
// (1600 samples = 1/30s), so each repeated clip uses 5422 frames.
const masterClipSamples = 5422 * 1600;
const masterClips = Math.ceil(totalSamples / masterClipSamples); // 5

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

for (let i = 0; i < clipCount; i++) {
  const assetIdx = i % clipNames.length;
  const tlStart = i * framesPerClip;
  const tlEnd = tlStart + framesPerClip;
  clips.push({
    clip_id: `clp_v_${String(i).padStart(3, '0')}`,
    track_id: 'trk_v1',
    asset_id: `ast_v_${String(assetIdx).padStart(2, '0')}`,
    role_hint: roles[assetIdx % roles.length],
    sub_role_hint: null,
    src_range: rng(0, srcFramesPerClip, 24),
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

const project = {
  schema_version: 'montacut-ir/0.2.1',
  project_id: 'proj_long_clip_mv_120',
  current_rev: 0,
  audit_seq: 0,
  active_branch_id: null,
  assets,
  segment_tags: [],
  timeline: {
    sequence: {
      sequence_id: 'seq_long_clip_mv',
      name: 'MV Long Clip 120 Cuts (30x4)',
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
      output_policy: {
        allowed_audio_roles: ['master_audio'],
        embedded_audio_allowed: false,
      },
    },
    tracks: [
      {
        track_id: 'trk_a_master',
        kind: 'audio_master',
        order: 0,
        magnetic_mode: false,
        muted: false,
        export_enabled: true,
      },
      {
        track_id: 'trk_v1',
        kind: 'video_primary',
        order: 1,
        magnetic_mode: true,
        muted: false,
        export_enabled: true,
      },
    ],
    clips,
    subtitles: [],
    markers: {
      beat_grid_status: 'MISSING',
      beats: [],
      song_sections: [],
      vocal_sync_anchors: [],
      dialogue_segments: [],
      dialogue_pauses: [],
      reversal_points: [],
    },
  },
  lock_table: [],
  cumulative_protected_set: {
    as_of_rev: 0,
    protected_lock_id_set: [],
    entries: [],
  },
};

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(project));
console.log(JSON.stringify({
  project: outPath,
  video_clips: clipCount,
  audio_clips: masterClips,
  total_clips: clips.length,
  total_frames: totalFrames,
  duration_s: totalFrames / 30,
}));
