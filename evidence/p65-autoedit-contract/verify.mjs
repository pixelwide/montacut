import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  buildAutoEditCall,
  invokeAutoEditCall,
  normalizeAutoEditRecipe,
  normalizeP65Layout,
} from '../../src/modules/p65-batch-command-contract.mjs';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(OUT, '..', '..');
const BIN_CANDIDATES = [
  process.env.MONTACUT_BIN,
  '/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-cargo-target/debug/montacut_desktop',
  path.resolve(ROOT, 'desktop', 'target', 'debug', 'montacut_desktop'),
].filter(Boolean);
const BIN = BIN_CANDIDATES.find((p) => fs.existsSync(p));
if (!BIN) throw new Error('montacut_desktop binary not found');
const FFMPEG = process.env.MONTACUT_FFMPEG_BIN || (fs.existsSync('/opt/homebrew/bin/ffmpeg') ? '/opt/homebrew/bin/ffmpeg' : 'ffmpeg');
const FFPROBE = process.env.MONTACUT_FFPROBE_BIN || (fs.existsSync('/opt/homebrew/bin/ffprobe') ? '/opt/homebrew/bin/ffprobe' : 'ffprobe');
const RUN = path.join(OUT, 'run');
const MEDIA = path.join(RUN, 'media');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256File = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const relHome = (p) => (p.startsWith(os.homedir()) ? `~${p.slice(os.homedir().length)}` : p);
const canon = (v) => {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])]));
  return v;
};
const sameJson = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

fs.rmSync(RUN, { recursive: true, force: true });
for (const d of ['media/src', 'cache', 'out', 'store', 'frames']) fs.mkdirSync(path.join(RUN, d), { recursive: true });

// ── synthetic material: 9s unique-envelope master + two 2.5s excerpt clips ──
const sr = 48000;
const seconds = 9.0;
const n = Math.round(seconds * sr);
const pcm = new Int16Array(n);
let seed = 0x51f15e;
const nextRand = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 0xffffffff;
};
const segmentSamples = Math.round(0.1 * sr);
let amp = 0.5;
let freq = 440;
for (let i = 0; i < n; i++) {
  if (i % segmentSamples === 0) {
    amp = 0.18 + nextRand() * 0.78;
    freq = 220 + Math.floor(nextRand() * 1400);
  }
  const t = i / sr;
  const v = amp * (0.72 * Math.sin(2 * Math.PI * freq * t) + 0.28 * Math.sin(2 * Math.PI * (freq * 1.5) * t));
  pcm[i] = Math.max(-32767, Math.min(32767, Math.round(v * 32767)));
}
const wav = Buffer.alloc(44 + n * 2);
wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(sr, 24); wav.writeUInt32LE(sr * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
Buffer.from(pcm.buffer).copy(wav, 44);
const masterWav = path.join(MEDIA, 'src', 'master.wav');
fs.writeFileSync(masterWav, wav);

const clipSpecs = [
  { id: 'a', color: '0xB43C3C', fromSec: 2.5 },
  { id: 'b', color: '0x3C5FB4', fromSec: 6.0 },
];
const clipFiles = {};
for (const spec of clipSpecs) {
  const file = path.join(MEDIA, 'src', `clip_${spec.id}.mp4`);
  execFileSync(FFMPEG, [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', `color=c=${spec.color}:s=320x180:r=30:d=2.5`,
    '-ss', String(spec.fromSec), '-t', '2.5', '-i', masterWav,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '192k', '-shortest', file,
  ]);
  clipFiles[spec.id] = file;
}

const rt = (num, timebase = 30) => ({ num, timebase, rate_den: 1 });
const rng = (s, e) => ({ start: rt(s), end: rt(e) });
const project = {
  schema_version: 'montacut-ir/0.2.1', project_id: 'proj_p65_autoedit_evidence', current_rev: 0, audit_seq: 0,
  active_branch_id: null,
  assets: [
    {
      asset_id: 'ast_master', rel_path: 'src/master.wav', content_sha256: sha256File(masterWav), media_kind: 'audio', role: 'master_audio',
      sub_role: null, source_part_id: null, pool_status: 'active_valid', quarantine_reason: null,
      stream_timebase: 30, source_start: rt(0), duration: rt(270), embedded_audio_present: true,
      proxy_map_ref: null, status: 'online', rights_note: 'synthetic',
    },
    ...clipSpecs.map((spec) => ({
      asset_id: `ast_clip_${spec.id}`, rel_path: `src/clip_${spec.id}.mp4`, content_sha256: sha256File(clipFiles[spec.id]),
      media_kind: 'video', role: 'drama', sub_role: null, source_part_id: null, pool_status: 'active_valid', quarantine_reason: null,
      stream_timebase: 30, source_start: rt(0), duration: rt(75), embedded_audio_present: true,
      proxy_map_ref: null, status: 'online', rights_note: 'synthetic',
    })),
  ],
  segment_tags: [],
  timeline: {
    sequence: {
      sequence_id: 'seq_p65_autoedit', name: 'p65 autoedit evidence', kind: 'mv', width: 320, height: 180,
      aspect_ratio: '16:9', fps: { num: 30, den: 1 }, audio_sample_rate: 48000, color_space: 'bt709',
      target_duration: rt(270), origin_binding: null, template_version: null,
      output_policy: { allowed_audio_roles: ['master_audio'], embedded_audio_allowed: true },
    },
    tracks: [
      { track_id: 'trk_v1', kind: 'video_primary', order: 0, magnetic_mode: false, muted: false, solo: false, export_enabled: true },
      { track_id: 'trk_a1', kind: 'audio_master', order: 1, magnetic_mode: false, muted: false, solo: false, export_enabled: true },
    ],
    clips: [], subtitles: [],
    markers: { beat_grid_status: 'MISSING', beats: [], song_sections: [], vocal_sync_anchors: [], dialogue_segments: [], dialogue_pauses: [], reversal_points: [] },
  },
  lock_table: [], cumulative_protected_set: { as_of_rev: 0, protected_lock_id_set: [], entries: [] },
};
const projectPath = path.join(RUN, 'project.json');
fs.writeFileSync(projectPath, JSON.stringify(project, null, 2));

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(BIN, [
      '--headless-server', '--project', projectPath, '--media-root', MEDIA,
      '--cache-dir', path.join(RUN, 'cache'), '--out-dir', path.join(RUN, 'out'),
      '--store-dir', path.join(RUN, 'store'), '--dist-dir', path.join(ROOT, 'dist/web'),
    ], {
      cwd: ROOT,
      env: { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH || ''}`, MONTACUT_FFMPEG_BIN: FFMPEG, MONTACUT_FFPROBE_BIN: FFPROBE },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let log = '';
    const logFile = path.join(RUN, 'server.log');
    const timer = setTimeout(() => reject(new Error('server timeout\n' + log)), 30000);
    const check = () => {
      const m = log.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve({ child, base: m[1].replace(/\/$/, '') }); }
    };
    child.stdout.on('data', (d) => { log += d.toString(); fs.appendFileSync(logFile, d); check(); });
    child.stderr.on('data', (d) => { log += d.toString(); fs.appendFileSync(logFile, d); check(); });
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server exit ${code}\n${log}`)); });
  });
}
async function api(base, method, p, body) {
  const res = await fetch(`${base}${p}`, {
    method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  if (!res.ok) {
    const err = new Error(`${method} ${p} -> ${res.status}: ${text}`);
    err.status = res.status; err.json = json;
    throw err;
  }
  return json;
}
function probe(file) {
  const r = spawnSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height,nb_frames,r_frame_rate,sample_rate,channels', '-of', 'json', file]);
  if (r.status !== 0) throw new Error(r.stderr?.toString());
  return JSON.parse(r.stdout.toString());
}

const fullLayout = normalizeP65Layout(undefined);
const recipe = normalizeAutoEditRecipe({
  recipeId: 'autoedit_synth_1',
  clips: [
    { clipId: 'clp_a', assetId: 'ast_clip_a', srcRange: { start: 0, end: 75 } },
    { clipId: 'clp_b', assetId: 'ast_clip_b', srcRange: { start: 0, end: 75 } },
  ],
  sound: { assetId: 'ast_master', role: 'master_audio' },
  rules: { placement: 'sequential', startFrame: 0, gapFrames: 0, soundAlign: true, layout: fullLayout },
  render: { enabled: true, preset: 'medium' },
});

const report = {
  generatedAt: new Date().toISOString(),
  binary: relHome(BIN), binarySha256: sha256File(BIN),
  recipe: { kind: recipe.kind, recipeId: recipe.recipeId, layout: recipe.rules.layout, clips: recipe.clips, sound: recipe.sound, rules: { placement: recipe.rules.placement, startFrame: recipe.rules.startFrame, gapFrames: recipe.rules.gapFrames, soundAlign: recipe.rules.soundAlign } },
  checks: {}, evidence: {},
};
const check = (name, pass, detail) => {
  report.checks[name] = { pass: Boolean(pass), detail };
  if (!pass) throw new Error(`check failed: ${name} ${JSON.stringify(detail)}`);
};

const server = await startServer();
try {
  const base = server.base;
  const t0 = Date.now();
  const apiCall = buildAutoEditCall('api', recipe);
  const apiRes = await invokeAutoEditCall('api', recipe, async (call) => api(base, call.method, call.path, call.payload));
  const elapsedMs = Date.now() - t0;
  const resp = apiRes.response;
  report.evidence.elapsedMs = elapsedMs;
  report.evidence.applied = resp.applied;
  report.evidence.placements = resp.placements;
  report.evidence.soundAlign = {
    applied: resp.soundAlign.applied,
    moved: resp.soundAlign.moved,
    unplaced: resp.soundAlign.unplaced,
    mainClipId: resp.soundAlign.mainClipId,
    assignments: resp.soundAlign.assignments?.map((a) => ({ clipId: a.clipId, startFrame: a.startFrame, endFrame: a.endFrame, score: a.score, trackIndex: a.trackIndex })),
  };
  report.evidence.render = resp.render ? {
    ok: resp.render.ok, run_a_mp4: relHome(resp.render.run_a_mp4), mp4_sha256: resp.render.mp4_sha256,
    nb_frames: resp.render.nb_frames, elapsed_ms: resp.render.elapsed_ms,
  } : null;
  report.evidence.recipeEcho = resp.recipe;

  const byId = Object.fromEntries(resp.placements.map((p) => [p.clipId, p]));
  check('recipe_contract_normalized', resp.recipeId === 'autoedit_synth_1' && resp.recipe.kind === 'montacut.auto-edit', resp.recipeId);
  check('shared_layout_roundtrip', sameJson(resp.recipe.rules.layout, fullLayout), resp.recipe.rules.layout);
  check('api_envelope', apiCall.method === 'POST' && apiCall.path === '/api/autoedit/recipe', { method: apiCall.method, path: apiCall.path });
  check('clip_a_placed_aligned_75', byId.clp_a?.startFrame === 75 && byId.clp_a?.endFrame === 150 && byId.clp_a?.aligned === true, byId.clp_a);
  check('clip_b_placed_aligned_180', byId.clp_b?.startFrame === 180 && byId.clp_b?.endFrame === 255 && byId.clp_b?.aligned === true, byId.clp_b);
  check('sound_align_applied', resp.soundAlign.applied === true && resp.soundAlign.moved === 2 && resp.soundAlign.unplaced === 0, resp.soundAlign);
  const projectClips = resp.project.timeline.clips;
  const soundClip = projectClips.find((c) => c.clip_id === resp.soundAlign.mainClipId);
  check('master_sound_on_audio_track', Boolean(soundClip) && soundClip.track_id === 'trk_a1' && soundClip.tl_range.start.num === 0 && soundClip.tl_range.end.num === 270, soundClip ? { track: soundClip.track_id, start: soundClip.tl_range.start.num, end: soundClip.tl_range.end.num } : null);

  const mp4 = resp.render?.run_a_mp4;
  check('mp4_rendered', Boolean(mp4) && fs.existsSync(mp4) && fs.statSync(mp4).size > 0, relHome(mp4));
  const meta = probe(mp4);
  report.evidence.mp4 = { bytes: fs.statSync(mp4).size, sha256: sha256File(mp4), meta };
  const v = meta.streams.find((s) => s.codec_type === 'video');
  const a = meta.streams.find((s) => s.codec_type === 'audio');
  check('mp4_video_320x180', v?.width === 320 && v?.height === 180 && v?.codec_name === 'h264', v);
  check('mp4_audio_present', Boolean(a) && a.codec_name === 'aac', a);
  check('mp4_frames_270', Number(v?.nb_frames) === 270, v?.nb_frames);
  check('mp4_duration_9s', Math.abs(Number(meta.format?.duration) - 9.0) < 0.25, meta.format?.duration);

  // MCP common payload path: undo twice, then call /api/mcp/tools/call with the MCP envelope.
  await api(base, 'POST', '/api/session/undo', {});
  await api(base, 'POST', '/api/session/undo', {});
  const mcpCall = buildAutoEditCall('mcp', { ...recipe, render: { enabled: false, preset: 'medium' } });
  const mcpRaw = await api(base, 'POST', '/api/mcp/tools/call', { name: mcpCall.tool, arguments: mcpCall.payload });
  const mcpBy = Object.fromEntries(mcpRaw.placements.map((p) => [p.clipId, p]));
  report.evidence.mcp = { tool: mcpCall.tool, placements: mcpRaw.placements, soundAlign: { applied: mcpRaw.soundAlign.applied, moved: mcpRaw.soundAlign.moved } };
  check('mcp_envelope_same_payload', sameJson({ ...mcpCall.payload, render: null }, { ...apiCall.payload, render: null }) && mcpCall.tool === 'montacut.auto_edit', { tool: mcpCall.tool });
  check('mcp_route_same_placement', mcpBy.clp_a?.startFrame === 75 && mcpBy.clp_b?.startFrame === 180 && mcpRaw.soundAlign.moved === 2, mcpRaw.placements);

  // Error contract: invalid recipe returns JSON code/path.
  let errJson = null;
  try {
    await api(base, 'POST', '/api/autoedit/recipe', { clips: [], sound: { assetId: 'ast_master' } });
  } catch (e) {
    errJson = { status: e.status, body: e.json };
  }
  report.evidence.errorContract = errJson;
  check('error_contract_json', errJson?.status === 400 && errJson?.body?.ok === false && errJson?.body?.code === 'AUTO_EDIT_CLIP_INVALID' && errJson?.body?.path === '$.clips', errJson);

  // Shared-layout and error-contract parity checks between JS contract and server adapter.
  const errorCases = [
    ['layout_area_partial', { ...recipe, rules: { ...recipe.rules, layout: { ...recipe.rules.layout, area: { w: 1, h: 1 } } } }, 'P65_AREA_INVALID', '$.rules.layout.area.x'],
    ['layout_crop_partial', { ...recipe, rules: { ...recipe.rules, layout: { ...recipe.rules.layout, crop: { top: 0.1 } } } }, 'P65_CROP_INVALID', '$.rules.layout.crop.right'],
    ['layout_layer_params', { ...recipe, rules: { ...recipe.rules, layout: { ...recipe.rules.layout, layers: [{ id: 'video', type: 'video', order: 0, params: 3 }] } } }, 'P65_LAYER_INVALID', '$.rules.layout.layers[0].params'],
    ['rules_sound_align_type', { ...recipe, rules: { ...recipe.rules, soundAlign: 'yes' } }, 'AUTO_EDIT_RULES_INVALID', '$.rules.soundAlign'],
    ['render_enabled_type', { ...recipe, render: { enabled: 'yes' } }, 'AUTO_EDIT_RENDER_INVALID', '$.render.enabled'],
  ];
  report.evidence.errorParity = {};
  for (const [name, body, code, p] of errorCases) {
    let got = null;
    try {
      await api(base, 'POST', '/api/autoedit/recipe', body);
    } catch (e) {
      got = { status: e.status, body: e.json };
    }
    report.evidence.errorParity[name] = got;
    check(`error_parity_${name}`, got?.status === 400 && got?.body?.ok === false && got?.body?.code === code && got?.body?.path === p, got);
  }

  report.ok = Object.values(report.checks).every((c) => c.pass);
  report.passed = Object.values(report.checks).filter((c) => c.pass).length;
  report.total = Object.keys(report.checks).length;
  fs.writeFileSync(path.join(OUT, 'verify.json'), JSON.stringify(report, null, 2));
  console.log(`PASS ${report.passed}/${report.total}`);
} finally {
  server.child.kill('SIGTERM');
  await sleep(150);
}
