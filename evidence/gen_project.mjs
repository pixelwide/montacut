#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const [outPath, mediaRoot] = process.argv.slice(2);
if (!outPath || !mediaRoot) {
  console.error('usage: gen_project.mjs <out.json> <media_root>');
  process.exit(2);
}
const ffprobe = process.env.MONTACUT_FFPROBE_BIN || '/opt/homebrew/bin/ffprobe';
const sha256 = (file) => {
  const h = crypto.createHash('sha256');
  h.update(fs.readFileSync(file));
  return h.digest('hex');
};
const probe = (file) => JSON.parse(execFileSync(ffprobe, [
  '-v', 'error', '-show_entries',
  'stream=codec_type,width,height,r_frame_rate,nb_frames,channels,sample_rate',
  '-of', 'json', file,
], { encoding: 'utf8' }));
const clipDir = path.join(mediaRoot, 'clips/part-167');
const clipNames = fs.readdirSync(clipDir)
  .filter((n) => n.endsWith('.mp4'))
  .sort((a, b) => a.localeCompare(b, 'ko'))
  .slice(0, 4);
const rt = (num, timebase, rate_den = 1) => ({ num, timebase, rate_den });
const rng = (s, e, timebase, rate_den = 1) => ({ start: rt(s, timebase, rate_den), end: rt(e, timebase, rate_den) });
const identity = () => ({
  x_micro: 0, y_micro: 0, scale_x_micro: 1000000, scale_y_micro: 1000000,
  crop: { top_micro: 0, right_micro: 0, bottom_micro: 0, left_micro: 0 },
  opacity_micro: 1000000, keyframes: [],
});
const assets = clipNames.map((name, idx) => {
  const relPath = `clips/part-167/${name}`;
  const abs = path.join(mediaRoot, relPath);
  const info = probe(abs);
  const video = info.streams.find((s) => s.codec_type === 'video');
  const audio = info.streams.find((s) => s.codec_type === 'audio');
  const [fpsNum, fpsDen] = (video.r_frame_rate || '24/1').split('/').map(Number);
  const frames = Number(video.nb_frames || 0);
  return {
    asset_id: `ast_clip_${idx + 1}`,
    rel_path: relPath,
    content_sha256: sha256(abs),
    media_kind: 'video',
    role: 'dance',
    sub_role: null,
    source_part_id: 'part-167',
    pool_status: 'active_valid',
    quarantine_reason: null,
    stream_timebase: fpsNum || 24,
    source_start: rt(0, fpsNum || 24, fpsDen || 1),
    duration: rt(frames, fpsNum || 24, fpsDen || 1),
    embedded_audio_present: Boolean(audio),
    proxy_map_ref: null,
    status: 'online',
    rights_note: 'mv-test-media',
  };
});
const masterAbs = path.join(mediaRoot, 'master.wav');
const masterInfo = probe(masterAbs);
const masterAudio = masterInfo.streams.find((s) => s.codec_type === 'audio');
const masterSamples = Math.round(180.76 * 48000);
assets.push({
  asset_id: 'ast_master',
  rel_path: 'master.wav',
  content_sha256: sha256(masterAbs),
  media_kind: 'audio',
  role: 'master_audio',
  sub_role: null,
  source_part_id: 'master',
  pool_status: 'active_valid',
  quarantine_reason: null,
  stream_timebase: Number(masterAudio?.sample_rate || 48000),
  source_start: rt(0, Number(masterAudio?.sample_rate || 48000)),
  duration: rt(masterSamples, Number(masterAudio?.sample_rate || 48000)),
  embedded_audio_present: false,
  proxy_map_ref: null,
  status: 'online',
  rights_note: 'mv-test-media',
});
const first = assets[0];
const firstFrames = first.duration.num;
const totalFrames = 30;
const tracks = [
  { track_id: 'trk_v1', kind: 'video_primary', order: 0, magnetic_mode: false, muted: false, export_enabled: true },
  { track_id: 'trk_a_master', kind: 'audio_master', order: 1, magnetic_mode: false, muted: false, export_enabled: true },
];
const clips = [
  {
    clip_id: 'clp_v1', track_id: 'trk_v1', asset_id: first.asset_id, role_hint: 'dance', sub_role_hint: null,
    src_range: rng(0, Math.round((totalFrames / 30) * (first.duration.timebase / first.duration.rate_den)), first.duration.timebase, first.duration.rate_den),
    tl_range: rng(0, totalFrames, 30),
    speed: { num: 1, den: 1 }, speed_approved: true, freeze_pad_frames: 0, freeze_pad_approved: false,
    transform: identity(),
    audio_link: { linked_audio_clip_id: null, gain_milli_db: 0, muted: true, l_cut_offset: rt(0, 30), audio_tail_range: null },
    sync_parent: { parent_clip_id: null, offset: rt(0, 30) }, transition_in: null, transition_out: null, speed_ramp: null,
    origin: { created_by: 'human', created_at_rev: 0, split_from_clip_id: null },
  },
  {
    clip_id: 'clp_master', track_id: 'trk_a_master', asset_id: 'ast_master', role_hint: 'master_audio', sub_role_hint: null,
    src_range: rng(0, 48000, 48000), tl_range: rng(0, 30, 30),
    speed: { num: 1, den: 1 }, speed_approved: true, freeze_pad_frames: 0, freeze_pad_approved: false,
    transform: identity(),
    audio_link: { linked_audio_clip_id: null, gain_milli_db: -6000, muted: false, l_cut_offset: rt(0, 30), audio_tail_range: null },
    sync_parent: { parent_clip_id: null, offset: rt(0, 30) }, transition_in: null, transition_out: null, speed_ramp: null,
    origin: { created_by: 'human', created_at_rev: 0, split_from_clip_id: null },
  },
];
const project = {
  schema_version: 'montacut-ir/0.2.1',
  project_id: 'proj_media_preview',
  current_rev: 0,
  audit_seq: 0,
  active_branch_id: null,
  assets,
  segment_tags: [],
  timeline: {
    sequence: {
      sequence_id: 'seq_media_preview', name: 'Media preview probe', kind: 'mv',
      width: 1920, height: 1080, aspect_ratio: '16:9', fps: { num: 30, den: 1 },
      audio_sample_rate: 48000, color_space: 'bt709', target_duration: rt(totalFrames, 30),
      origin_binding: null, template_version: null,
      output_policy: { allowed_audio_roles: ['master_audio', 'bgm'], embedded_audio_allowed: false },
    },
    tracks, clips, subtitles: [],
    markers: {
      beat_grid_status: 'MISSING', beats: [], song_sections: [], vocal_sync_anchors: [],
      dialogue_segments: [], dialogue_pauses: [], reversal_points: [],
    },
  },
  lock_table: [],
  cumulative_protected_set: { as_of_rev: 0, protected_lock_id_set: [], entries: [] },
};
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(project, null, 2));
console.log(JSON.stringify({ project: outPath, assets: assets.length, clips: clips.length }));
