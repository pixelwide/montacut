import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(OUT, '..', '..');
const binary = path.resolve(process.argv[2] || '/Volumes/montacut-vol/cargo-target/release/montacut_desktop');
const distDir = path.join(ROOT, 'dist/web');
const ffmpeg = '/opt/homebrew/bin/ffmpeg';
const runDir = path.join(OUT, 'run-export');
const mediaRoot = path.join(runDir, 'media');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256File = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

fs.rmSync(runDir, { recursive: true, force: true });
for (const d of ['media/src', 'cache', 'out', 'store']) fs.mkdirSync(path.join(runDir, d), { recursive: true });

function makeClip(file, color, freq, frames) {
  const out = path.join(mediaRoot, 'src', file);
  execFileSync(ffmpeg, [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', `color=c=${color}:s=320x180:r=30:d=${frames / 30}`,
    '-f', 'lavfi', '-i', `sine=frequency=${freq}:sample_rate=48000:duration=${frames / 30}`,
    '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', out,
  ]);
  return out;
}
const topAbs = makeClip('top_red_440.mp4', '0xDC2828', 440, 60);
const lowerAbs = makeClip('lower_blue_880.mp4', '0x1E3CDC', 880, 90);

const rt = (num, timebase, rate_den = 1) => ({ num, timebase, rate_den });
const rng = (s, e, timebase) => ({ start: rt(s, timebase), end: rt(e, timebase) });
const identityTransform = () => ({
  x_micro: 0, y_micro: 0, scale_x_micro: 1000000, scale_y_micro: 1000000,
  crop: { top_micro: 0, right_micro: 0, bottom_micro: 0, left_micro: 0 },
  opacity_micro: 1000000, keyframes: [],
});
const asset = (id, rel, abs, frames) => ({
  asset_id: id, rel_path: rel, content_sha256: sha256File(abs), media_kind: 'video', role: 'drama',
  sub_role: null, source_part_id: null, pool_status: 'active_valid', quarantine_reason: null,
  stream_timebase: 30, source_start: rt(0, 30), duration: rt(frames, 30),
  embedded_audio_present: true, proxy_map_ref: null, status: 'online', rights_note: 'synthetic',
});
const clip = (clipId, trackId, assetId, frames) => ({
  clip_id: clipId, track_id: trackId, asset_id: assetId, role_hint: 'drama', sub_role_hint: null,
  src_range: rng(0, frames, 30), tl_range: rng(0, frames, 30), speed: { num: 1, den: 1 },
  speed_approved: false, freeze_pad_frames: 0, freeze_pad_approved: false, enabled: true,
  transform: identityTransform(),
  audio_link: { linked_audio_clip_id: null, gain_milli_db: 0, muted: false, l_cut_offset: rt(0, 30), audio_tail_range: null },
  sync_parent: { parent_clip_id: null, offset: rt(0, 30) },
  transition_in: null, transition_out: null, speed_ramp: null,
  origin: { created_by: 'human', created_at_rev: 0, split_from_clip_id: null },
});
const project = {
  schema_version: 'montacut-ir/0.2.1', project_id: 'proj_no_pip_export', current_rev: 0, audit_seq: 0,
  active_branch_id: null,
  assets: [
    asset('ast_top', 'src/top_red_440.mp4', topAbs, 60),
    asset('ast_lower', 'src/lower_blue_880.mp4', lowerAbs, 90),
  ],
  segment_tags: [],
  timeline: {
    sequence: {
      sequence_id: 'seq_no_pip_export', name: 'No PIP export fixture', kind: 'mv', width: 320, height: 180,
      aspect_ratio: '16:9', fps: { num: 30, den: 1 }, audio_sample_rate: 48000, color_space: 'bt709',
      target_duration: rt(90, 30), origin_binding: null, template_version: null,
      output_policy: { allowed_audio_roles: ['master_audio'], embedded_audio_allowed: true },
    },
    tracks: [
      { track_id: 'trk_v1', kind: 'video_primary', order: 0, magnetic_mode: false, muted: false, export_enabled: true },
      { track_id: 'trk_v2', kind: 'video_overlay', order: 1, magnetic_mode: false, muted: false, export_enabled: true },
    ],
    clips: [
      clip('clp_top', 'trk_v1', 'ast_top', 60),
      clip('clp_lower', 'trk_v2', 'ast_lower', 90),
    ],
    subtitles: [],
    markers: {
      beat_grid_status: 'MISSING', beats: [], song_sections: [], vocal_sync_anchors: [],
      dialogue_segments: [], dialogue_pauses: [], reversal_points: [],
    },
  },
  lock_table: [],
  cumulative_protected_set: { as_of_rev: 0, protected_lock_id_set: [], entries: [] },
};
const projectPath = path.join(runDir, 'project.json');
fs.writeFileSync(projectPath, JSON.stringify(project));

const logPath = path.join(runDir, 'server.log');
const logFd = fs.openSync(logPath, 'w');
const server = spawn(binary, [
  '--headless-server', '--project', projectPath, '--media-root', mediaRoot,
  '--cache-dir', path.join(runDir, 'cache'), '--out-dir', path.join(runDir, 'out'),
  '--store-dir', path.join(runDir, 'store'), '--dist-dir', distDir,
], {
  env: { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH || ''}`, MONTACUT_FFMPEG_BIN: ffmpeg, MONTACUT_FFPROBE_BIN: '/opt/homebrew/bin/ffprobe' },
  stdio: ['ignore', logFd, logFd],
});
async function waitReady() {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const text = fs.readFileSync(logPath, 'utf8');
    const m = text.match(/MONTACUT_HEADLESS_SERVER_READY\s+(http:\/\/[^\s]+)/);
    if (m) return m[1].replace(/\/+$/, '');
    if (server.exitCode !== null) throw new Error(`server exit ${server.exitCode}: ${text}`);
    await sleep(100);
  }
  throw new Error('server ready timeout');
}
function avgRgbFromFrame(mp4, frame) {
  const buf = execFileSync(ffmpeg, [
    '-v', 'error', '-i', mp4, '-vf', `select=eq(n\\,${frame}),scale=1:1`, '-frames:v', '1',
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
  ]);
  return [buf[0], buf[1], buf[2]];
}
function avgRgbFromPng(png) {
  const buf = execFileSync(ffmpeg, ['-v', 'error', '-i', png, '-vf', 'scale=1:1', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return [buf[0], buf[1], buf[2]];
}
const report = { binary: `~/${path.relative(process.env.HOME, binary)}`, binarySha256: sha256File(binary) };
try {
  const base = await waitReady();
  const renderRes = await fetch(`${base}/api/render/local`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      compare_mode: 'sw-bitexact', preset: 'veryfast', out_dir: path.join(runDir, 'out', 'renders'),
      dual_verify: false, verify_replay: false, compare_preview: false,
    }),
  });
  const render = await renderRes.json();
  if (!render.ok) throw new Error(`render failed: ${JSON.stringify(render)}`);
  const mp4 = render.run_a_mp4;
  report.render = {
    status: renderRes.status, ok: render.ok, nb_frames: render.nb_frames,
    mp4: path.relative(OUT, mp4), mp4_sha256: render.mp4_sha256,
  };
  report.frames = {};
  for (const frame of [10, 75]) {
    const expPng = path.join(OUT, `after-export-frame${frame}.png`);
    execFileSync(ffmpeg, ['-y', '-v', 'error', '-i', mp4, '-vf', `select=eq(n\\,${frame})`, '-frames:v', '1', expPng]);
    const prevRes = await fetch(`${base}/api/preview/frame.png?timeline_frame=${frame}&show_safe_area=false&show_timecode=false&show_subtitles=false`);
    if (!prevRes.ok) throw new Error(`preview frame ${frame}: ${prevRes.status}`);
    const prevPng = path.join(OUT, `after-export-preview-frame${frame}.png`);
    fs.writeFileSync(prevPng, Buffer.from(await prevRes.arrayBuffer()));
    const exportRgb = avgRgbFromFrame(mp4, frame);
    const previewRgb = avgRgbFromPng(prevPng);
    report.frames[`frame${frame}`] = {
      export_png: path.basename(expPng),
      preview_png: path.basename(prevPng),
      export_rgb: exportRgb,
      preview_rgb: previewRgb,
      max_channel_diff: Math.max(...exportRgb.map((v, i) => Math.abs(v - previewRgb[i]))),
    };
  }
  const f10 = report.frames.frame10;
  const f75 = report.frames.frame75;
  report.checks = {
    overlapFrameShowsTopRedFullscreen: f10.export_rgb[0] > f10.export_rgb[2] + 80 && f10.preview_rgb[0] > f10.preview_rgb[2] + 80,
    exposedFrameShowsLowerBlueAfterTopEnds: f75.export_rgb[2] > f75.export_rgb[0] + 80 && f75.preview_rgb[2] > f75.preview_rgb[0] + 80,
    mp4MatchesPreviewColors: f10.max_channel_diff <= 24 && f75.max_channel_diff <= 24,
  };
  fs.writeFileSync(path.join(OUT, 'export-verify.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  try { server.kill('SIGTERM'); } catch {}
  await sleep(300);
  try { fs.closeSync(logFd); } catch {}
}
