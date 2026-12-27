// FX02 real headless-server E2E evidence:
// - actual LUT-applied MP4 render + full decode playback check
// - preview vs output frame parity
// - project save -> process close -> reopen with same store, LUT state persists
// - original media/cube non-destructive + SHA-256 lock survives source deletion
// - FX01 declarative effect layer coexists on the same clip/effect stack
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createEffectRegistry, effectDefinitionToLayers } from '../src/modules/effect-registry.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'evidence', 'fx02-lut');
const FFMPEG = process.env.FFMPEG || (fs.existsSync('/opt/homebrew/bin/ffmpeg') ? '/opt/homebrew/bin/ffmpeg' : 'ffmpeg');
const FFPROBE = process.env.FFPROBE || (fs.existsSync('/opt/homebrew/bin/ffprobe') ? '/opt/homebrew/bin/ffprobe' : 'ffprobe');
const BIN = process.env.MONTACUT_DESKTOP_BIN || process.argv[2] || path.join(ROOT, 'desktop', 'target', 'release', 'montacut_desktop');
const DIST = fs.existsSync(path.join(ROOT, 'dist', 'web', 'index.html')) ? path.join(ROOT, 'dist', 'web') : (() => {
  const d = path.join(os.tmpdir(), 'fx02-e2e-dist');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'index.html'), '<!doctype html><html><body></body></html>');
  return d;
})();

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (${r.status})\n${r.stderr || ''}`);
  return r.stdout;
}
const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
const sha256File = (p) => sha256(fs.readFileSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round = (n, d = 4) => Number(n.toFixed(d));

function rt(num, timebase) { return { num, timebase, rate_den: 1 }; }
function range(s, e, timebase) { return { start: rt(s, timebase), end: rt(e, timebase) }; }
function makeProject(videoAbs, videoRel, frames) {
  const transform = {
    x_micro: 0, y_micro: 0, scale_x_micro: 1000000, scale_y_micro: 1000000,
    crop: { top_micro: 0, right_micro: 0, bottom_micro: 0, left_micro: 0 },
    opacity_micro: 1000000, keyframes: [],
  };
  const asset = {
    asset_id: 'ast_lut_e2e', rel_path: videoRel, content_sha256: sha256File(videoAbs),
    media_kind: 'video', role: 'drama', sub_role: null, source_part_id: null,
    pool_status: 'active_valid', quarantine_reason: null, stream_timebase: 30,
    source_start: rt(0, 30), duration: rt(frames, 30), embedded_audio_present: true,
    proxy_map_ref: null, status: 'online', rights_note: 'synthetic_e2e',
  };
  const clip = {
    clip_id: 'clp_lut_e2e', track_id: 'trk_v1', asset_id: 'ast_lut_e2e', role_hint: 'drama',
    sub_role_hint: null, src_range: range(0, frames, 30), tl_range: range(0, frames, 30),
    speed: { num: 1, den: 1 }, speed_approved: false, freeze_pad_frames: 0,
    freeze_pad_approved: false, enabled: true, transform,
    audio_link: { linked_audio_clip_id: null, gain_milli_db: 0, muted: false, l_cut_offset: rt(0, 30), audio_tail_range: null },
    sync_parent: { parent_clip_id: null, offset: rt(0, 30) },
    transition_in: null, transition_out: null, speed_ramp: null,
    origin: { created_by: 'human', created_at_rev: 0, split_from_clip_id: null },
  };
  return {
    schema_version: 'montacut-ir/0.2.1', project_id: 'proj_fx02_lut_e2e',
    current_rev: 0, audit_seq: 0, active_branch_id: null,
    assets: [asset], segment_tags: [],
    timeline: {
      sequence: {
        sequence_id: 'seq_fx02_lut_e2e', name: 'FX02 LUT E2E', kind: 'mv',
        width: 320, height: 180, aspect_ratio: '16:9', fps: { num: 30, den: 1 },
        audio_sample_rate: 48000, color_space: 'BT.709_SDR', target_duration: rt(frames, 30),
        origin_binding: null, template_version: null,
        output_policy: { allowed_audio_roles: ['master_audio'], embedded_audio_allowed: true },
      },
      tracks: [{ track_id: 'trk_v1', kind: 'video_primary', order: 0, magnetic_mode: false, muted: false, export_enabled: true }],
      clips: [clip], subtitles: [],
      markers: {
        beat_grid_status: 'MISSING', beats: [], song_sections: [], vocal_sync_anchors: [],
        dialogue_segments: [], dialogue_pauses: [], reversal_points: [],
      },
    },
    lock_table: [],
    cumulative_protected_set: { as_of_rev: 0, protected_lock_id_set: [], entries: [] },
  };
}

async function api(base, method, route, body) {
  const res = await fetch(`${base}${route}`, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, ok: res.ok, json, text };
}

async function startServer(work, storeDir, projectPath, mediaRoot) {
  const logPath = path.join(work, `server-${Date.now()}.log`);
  const logFd = fs.openSync(logPath, 'w');
  const child = spawn(BIN, [
    '--headless-server',
    '--project', projectPath,
    '--store-dir', storeDir,
    '--media-root', mediaRoot,
    '--cache-dir', path.join(work, 'cache'),
    '--out-dir', path.join(work, 'out'),
    '--dist-dir', DIST,
  ], {
    cwd: ROOT,
    env: {
      ...process.env,
      PATH: `${path.dirname(FFMPEG)}:${process.env.PATH || ''}`,
      MONTACUT_RUNTIME_CACHE: path.join(work, 'runtime-cache'),
      MONTACUT_U05_CACHE: path.join(work, 'u05-cache'),
      MONTACUT_WEDDING_FONT_DIR: path.join(ROOT, 'assets', 'fonts'),
      MONTACUT_FFMPEG_BIN: FFMPEG,
      MONTACUT_FFPROBE_BIN: FFPROBE,
    },
    stdio: ['ignore', logFd, logFd],
  });
  const deadline = Date.now() + 60_000;
  let base = null;
  while (Date.now() < deadline) {
    const text = fs.readFileSync(logPath, 'utf8');
    const m = text.match(/MONTACUT_HEADLESS_SERVER_READY\s+(http:\/\/[^\s]+)/);
    if (m) { base = m[1].replace(/\/+$/, ''); break; }
    if (child.exitCode !== null) throw new Error(`server exited early ${child.exitCode}\n${text}`);
    await sleep(100);
  }
  if (!base) throw new Error(`server start timeout\n${fs.readFileSync(logPath, 'utf8')}`);
  return { child, base, logPath, close: async () => {
    try { child.kill('SIGTERM'); } catch {}
    await new Promise((resolve) => {
      if (child.exitCode !== null) return resolve();
      const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} resolve(); }, 3000);
      child.once('exit', () => { clearTimeout(t); resolve(); });
    });
    try { fs.closeSync(logFd); } catch {}
  } };
}

function decodeRgb(file, frame, width, height, extraArgs = []) {
  const args = ['-v', 'error', ...extraArgs, '-i', file];
  if (frame !== null) args.push('-vf', `select=eq(n\\,${frame})`, '-frames:v', '1');
  args.push('-f', 'rawvideo', '-pix_fmt', 'rgb24', '-');
  const r = spawnSync(FFMPEG, args, { maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`ffmpeg decode failed: ${r.stderr?.toString?.()}`);
  const expected = width * height * 3;
  if (r.stdout.length !== expected) throw new Error(`decoded size ${r.stdout.length} != ${expected} for ${file}`);
  return r.stdout;
}
function pngRgb(png, width, height) {
  return decodeRgb(png, null, width, height);
}
function stats(rgb) {
  let r = 0, g = 0, b = 0;
  const n = rgb.length / 3;
  for (let i = 0; i < rgb.length; i += 3) { r += rgb[i]; g += rgb[i + 1]; b += rgb[i + 2]; }
  return { r: round(r / n, 3), g: round(g / n, 3), b: round(b / n, 3), rMinusB: round((r - b) / n, 3) };
}
function compareRgb(a, b) {
  let sum = 0, max = 0, differing = 0;
  for (let i = 0; i < a.length; i += 1) {
    const d = Math.abs(a[i] - b[i]);
    sum += d;
    if (d > max) max = d;
    if (d) differing += 1;
  }
  return {
    meanAbsDiff: round(sum / a.length, 4),
    maxAbsDiff: max,
    differingChannels: differing,
    totalChannels: a.length,
  };
}
function probe(file) {
  const out = run(FFPROBE, ['-v', 'error', '-count_frames', '-show_entries',
    'format=duration,size,format_name:stream=index,codec_type,codec_name,width,height,r_frame_rate,nb_read_frames,nb_frames,duration',
    '-of', 'json', file]);
  return JSON.parse(out);
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'montacut-fx02-e2e-'));
const mediaRoot = path.join(work, 'media');
for (const d of ['src', 'cache', 'out', 'store', 'runtime-cache', 'u05-cache']) fs.mkdirSync(path.join(mediaRoot, '..', d), { recursive: true });
fs.mkdirSync(path.join(work, 'media', 'src'), { recursive: true });
const width = 320, height = 180, frames = 60;
const videoRel = 'src/lut_e2e.mp4';
const videoAbs = path.join(work, 'media', videoRel);
run(FFMPEG, [
  '-y', '-v', 'error',
  '-f', 'lavfi', '-i', `color=c=0x808080:s=${width}x${height}:r=30:d=${frames / 30}`,
  '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${frames / 30}`,
  '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', videoAbs,
]);
const project = makeProject(videoAbs, videoRel, frames);
const projectPath = path.join(work, 'project.json');
fs.writeFileSync(projectPath, JSON.stringify(project));
const mediaHashBefore = sha256File(videoAbs);
const warmSource = path.join(ROOT, 'luts', 'fx02-warm-film-17.cube');
const warmText = fs.readFileSync(warmSource, 'utf8');
const warmHash = sha256(Buffer.from(warmText, 'utf8'));
const cubeCopy = path.join(work, 'source-warm.cube');
fs.writeFileSync(cubeCopy, warmText);

const report = {
  schema: 'montacut.fx02.lut-e2e.v1',
  generatedAt: new Date().toISOString(),
  binary: BIN,
  binarySha256: sha256File(BIN),
  frame: { width, height, index: 15, fps: 30, frames },
  media: { rel: videoRel, sha256Before: mediaHashBefore },
  lutSource: { file: 'luts/fx02-warm-film-17.cube', sha256: warmHash, bytes: Buffer.byteLength(warmText, 'utf8') },
};
let server = null;
try {
  server = await startServer(work, path.join(work, 'store'), projectPath, path.join(work, 'media'));
  const base1 = server.base;

  // Baseline render before LUT.
  const baselineRender = await api(base1, 'POST', '/api/render/local', {
    compare_mode: 'sw-bitexact', preset: 'veryfast', out_dir: path.join(work, 'out', 'baseline'),
    dual_verify: false, verify_replay: false, compare_preview: false,
  });
  if (baselineRender.status !== 200 || !baselineRender.json?.ok) throw new Error(`baseline render failed: ${baselineRender.text}`);
  const baselineRgb = decodeRgb(baselineRender.json.run_a_mp4, 15, width, height);
  const basePreviewRes = await fetch(`${base1}/api/preview/frame.png?timeline_frame=15&show_safe_area=false&show_timecode=false&show_subtitles=false&max_width=${width}&max_height=${height}`);
  if (!basePreviewRes.ok) throw new Error(`baseline preview failed: ${basePreviewRes.status}`);
  fs.writeFileSync(path.join(work, 'preview-baseline.png'), Buffer.from(await basePreviewRes.arrayBuffer()));
  const basePreviewRgb = pngRgb(path.join(work, 'preview-baseline.png'), width, height);
  const probeBaseline = probe(baselineRender.json.run_a_mp4);
  report.baseline = {
    mp4Sha256: baselineRender.json.mp4_sha256,
    nbFrames: Number(probeBaseline.streams.find((st) => st.codec_type === 'video')?.nb_read_frames ?? 0),
    frame15: stats(baselineRgb),
    previewFrame15: stats(basePreviewRgb),
    previewVsOutputFrame15: compareRgb(basePreviewRgb, baselineRgb),
  };

  // Apply locked LUT from an external source path, then remove source file.
  const apply = await api(base1, 'POST', '/api/lut/apply', {
    action: 'apply', clip_id: 'clp_lut_e2e', path: cubeCopy, file: 'source-warm.cube', strength: 0.75, mode: 'color',
  });
  if (apply.status !== 200 || !apply.json?.ok) throw new Error(`lut apply failed: ${apply.text}`);
  const lutEffectId = apply.json.effect_id;
  fs.rmSync(cubeCopy, { force: true });
  const state1 = await api(base1, 'GET', '/api/lut/state');
  if (state1.status !== 200 || state1.json?.luts?.length !== 1) throw new Error(`lut state1 failed: ${state1.text}`);
  const lut1 = state1.json.luts[0];
  report.apply = {
    status: apply.status,
    effectId: lutEffectId,
    locked: lut1.params.locked,
    hash: lut1.params.hash,
    strength: lut1.params.strength,
    dimension: lut1.params.dimension,
    size: lut1.params.size,
    sourceFileDeletedAfterLock: !fs.existsSync(cubeCopy),
  };
  if (lut1.params.hash !== warmHash || !lut1.params.locked) throw new Error('LUT lock hash/state mismatch');

  const boot1 = await api(base1, 'GET', '/api/bootstrap');
  const layer1 = boot1.json.project.timeline.clips[0].effects.find((l) => l.id === lutEffectId);
  if (!layer1?.params?.cube || layer1.params.hash !== warmHash) throw new Error('locked cube missing from project snapshot');
  report.apply.persistedCubeChars = layer1.params.cube.length;
  report.apply.persistedStrength = layer1.params.strength;

  const previewRes1 = await fetch(`${base1}/api/preview/frame.png?timeline_frame=15&show_safe_area=false&show_timecode=false&show_subtitles=false&max_width=${width}&max_height=${height}`);
  if (!previewRes1.ok) throw new Error(`preview1 failed: ${previewRes1.status}`);
  const previewPng1 = Buffer.from(await previewRes1.arrayBuffer());
  fs.writeFileSync(path.join(work, 'preview-before.png'), previewPng1);
  const previewRgb1 = pngRgb(path.join(work, 'preview-before.png'), width, height);

  const lutRender = await api(base1, 'POST', '/api/render/local', {
    compare_mode: 'sw-bitexact', preset: 'veryfast', out_dir: path.join(work, 'out', 'lut'),
    dual_verify: false, verify_replay: true, compare_preview: true,
  });
  if (lutRender.status !== 200 || !lutRender.json?.ok) throw new Error(`lut render failed: ${lutRender.text}`);
  const lutMp4 = lutRender.json.run_a_mp4;
  if (sha256File(lutMp4) !== lutRender.json.mp4_sha256) throw new Error('render mp4 sha256 mismatch');
  run(FFMPEG, ['-v', 'error', '-i', lutMp4, '-f', 'null', '-']);
  const probeLut = probe(lutMp4);
  const outputRgb1 = decodeRgb(lutMp4, 15, width, height);
  const previewVsOutput = compareRgb(previewRgb1, outputRgb1);
  const previewStats1 = stats(previewRgb1);
  const outputStats1 = stats(outputRgb1);
  const baselineStats = report.baseline.frame15;
  report.lutRender = {
    status: lutRender.status,
    ok: lutRender.json.ok,
    mp4: 'evidence/fx02-lut/actual-lut.mp4',
    mp4Sha256: lutRender.json.mp4_sha256,
    nbFrames: Number(probeLut.streams.find((st) => st.codec_type === 'video')?.nb_read_frames ?? 0),
    replayMatchesRunA: lutRender.json.replay_matches_run_a,
    previewVsOutputCuts: lutRender.json.preview_vs_output,
    fullDecodePlaybackOk: true,
    probe: probeLut,
    previewFrame15: previewStats1,
    outputFrame15: outputStats1,
    previewVsOutputFrame15: previewVsOutput,
  };
  if (!(previewStats1.rMinusB > baselineStats.rMinusB + 3)) throw new Error(`preview warm shift too small: ${JSON.stringify(previewStats1)} vs ${JSON.stringify(baselineStats)}`);
  if (!(outputStats1.rMinusB > baselineStats.rMinusB + 3)) throw new Error(`output warm shift too small: ${JSON.stringify(outputStats1)} vs ${JSON.stringify(baselineStats)}`);
  if (previewVsOutput.meanAbsDiff > 24 || previewVsOutput.maxAbsDiff > 40) throw new Error(`preview/output mismatch: ${JSON.stringify(previewVsOutput)} preview=${JSON.stringify(previewStats1)} output=${JSON.stringify(outputStats1)}`);

  // FX01 registry layer compatibility on the same clip.
  const registry = await createEffectRegistry();
  const fx01Instance = registry.apply('montacut.primitive.color', { amount: 0.15 }, { instanceId: 'fx-color-e2e', seed: 7 });
  const fx01Layer = effectDefinitionToLayers(fx01Instance)[0];
  const fx01Apply = await api(base1, 'POST', '/api/effects/apply', { clip_id: 'clp_lut_e2e', effect: fx01Layer });
  if (fx01Apply.status !== 200) throw new Error(`fx01 effects/apply failed: ${fx01Apply.text}`);
  const effectsState1 = await api(base1, 'GET', '/api/effects/state');
  const stack1 = effectsState1.json.stacks.clp_lut_e2e;
  if (!stack1.some((l) => l.id === lutEffectId && l.type === 'lut') || !stack1.some((l) => l.id === fx01Layer.id && l.params?.__fx01?.instanceId === 'fx-color-e2e')) {
    throw new Error(`FX01/FX02 coexistence failed: ${effectsState1.text}`);
  }
  report.fx01Compatibility = {
    effectId: fx01Layer.id,
    effectType: fx01Layer.type,
    instanceId: fx01Layer.params.__fx01.instanceId,
    stackTypes: stack1.map((l) => l.type),
    lutLayerPreserved: true,
  };

  // Save, close process, reopen with same store directory.
  const save = await api(base1, 'POST', '/api/project/save');
  if (save.status !== 200 || !save.json?.ok) throw new Error(`save failed: ${save.text}`);
  const snapshotPath = save.json.snapshot_path;
  report.saveCloseReopen = {
    saveStatus: save.status,
    generation: save.json.generation,
    dirtyAfterSave: save.json.dirty,
    snapshotExists: fs.existsSync(snapshotPath),
  };
  if (!fs.existsSync(snapshotPath)) throw new Error(`snapshot missing: ${snapshotPath}`);
  await server.close();
  server = null;

  server = await startServer(work, path.join(work, 'store'), projectPath, path.join(work, 'media'));
  const base2 = server.base;
  const state2 = await api(base2, 'GET', '/api/lut/state');
  if (state2.status !== 200 || state2.json?.luts?.length !== 1) throw new Error(`lut state2 failed: ${state2.text}`);
  const lut2 = state2.json.luts[0];
  const boot2 = await api(base2, 'GET', '/api/bootstrap');
  const clip2 = boot2.json.project.timeline.clips[0];
  const layer2 = clip2.effects.find((l) => l.id === lutEffectId);
  const fx01Layer2 = clip2.effects.find((l) => l.id === fx01Layer.id);
  if (!layer2?.params?.cube || layer2.params.hash !== warmHash || Number(layer2.params.strength) !== 0.75) throw new Error('LUT state did not persist after reopen');
  if (fx01Layer2?.params?.__fx01?.instanceId !== 'fx-color-e2e') throw new Error('FX01 layer did not persist after reopen');
  report.saveCloseReopen.afterReopen = {
    lutLayerId: lut2.effect_id,
    hash: lut2.params.hash,
    strength: lut2.params.strength,
    locked: lut2.params.locked,
    cubeChars: layer2.params.cube.length,
    cubeMatchesSource: layer2.params.cube === warmText,
    fx01LayerId: fx01Layer2.id,
    fx01InstanceId: fx01Layer2.params.__fx01.instanceId,
    clipEffectTypes: clip2.effects.map((l) => l.type),
  };

  const previewRes2 = await fetch(`${base2}/api/preview/frame.png?timeline_frame=15&show_safe_area=false&show_timecode=false&show_subtitles=false&max_width=${width}&max_height=${height}`);
  if (!previewRes2.ok) throw new Error(`preview2 failed: ${previewRes2.status}`);
  const previewPng2 = Buffer.from(await previewRes2.arrayBuffer());
  fs.writeFileSync(path.join(work, 'preview-after.png'), previewPng2);
  const previewRgb2 = pngRgb(path.join(work, 'preview-after.png'), width, height);
  // FX01 grain layer is now also active, so compare reopen LUT state via render consistency.
  const reopenRender = await api(base2, 'POST', '/api/render/local', {
    compare_mode: 'sw-bitexact', preset: 'veryfast', out_dir: path.join(work, 'out', 'reopen'),
    dual_verify: false, verify_replay: true, compare_preview: true,
  });
  if (reopenRender.status !== 200 || !reopenRender.json?.ok) throw new Error(`reopen render failed: ${reopenRender.text}`);
  const reopenMp4 = reopenRender.json.run_a_mp4;
  run(FFMPEG, ['-v', 'error', '-i', reopenMp4, '-f', 'null', '-']);
  const outputRgb2 = decodeRgb(reopenMp4, 15, width, height);
  report.saveCloseReopen.afterReopen.previewFrame15 = stats(previewRgb2);
  report.saveCloseReopen.afterReopen.outputFrame15 = stats(outputRgb2);
  report.saveCloseReopen.afterReopen.previewVsOutputFrame15 = compareRgb(previewRgb2, outputRgb2);
  report.saveCloseReopen.afterReopen.outputMp4Sha256 = reopenRender.json.mp4_sha256;
  report.saveCloseReopen.afterReopen.fullDecodePlaybackOk = true;
  if (report.saveCloseReopen.afterReopen.previewVsOutputFrame15.meanAbsDiff > 24) throw new Error(`reopen preview/output mismatch: ${JSON.stringify(report.saveCloseReopen.afterReopen.previewVsOutputFrame15)}`);

  // Original media non-destructive.
  const mediaHashAfter = sha256File(videoAbs);
  report.media.sha256After = mediaHashAfter;
  report.media.unchanged = mediaHashAfter === mediaHashBefore;
  if (!report.media.unchanged) throw new Error('original media changed');

  report.previewOutputTolerance = { meanAbsDiff: 24, maxAbsDiff: 40, note: 'existing verify-export pipeline tolerance (native preview decode vs yuv420p MP4 encode/decode)' };
  report.allPassed = true;
  fs.mkdirSync(OUT, { recursive: true });
  fs.copyFileSync(lutMp4, path.join(OUT, 'actual-lut.mp4'));
  fs.copyFileSync(path.join(work, 'preview-before.png'), path.join(OUT, 'actual-preview-frame15.png'));
  fs.writeFileSync(path.join(OUT, 'actual-output-frame15.png'), run(FFMPEG, [
    '-v', 'error', '-i', lutMp4, '-vf', 'select=eq(n\\,15)', '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-',
  ], { encoding: 'buffer' }));
  fs.writeFileSync(path.join(OUT, 'e2e.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
} finally {
  if (server) await server.close();
  fs.rmSync(work, { recursive: true, force: true });
}
