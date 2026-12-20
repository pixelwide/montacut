import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

function findRepoRoot() {
  const candidates = [
    process.env.MONTACUT_REPO,
    path.resolve(HERE, '..', '..'),
    path.resolve(HERE, '..'),
    path.resolve(HERE, '..', '..', 'repo'),
    path.join(HERE, 'repo'),
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'desktop', 'Cargo.toml'))) return c;
  }
  throw new Error('montacut repo root not found (set MONTACUT_REPO)');
}

const REPO = findRepoRoot();
const DESKTOP_BIN =
  process.env.MONTACUT_DESKTOP_BIN ||
  path.join(REPO, 'desktop', 'target', 'release', 'montacut_desktop');

function resolveTool(name) {
  const envKey = name === 'ffmpeg' ? 'MONTACUT_FFMPEG_BIN' : 'MONTACUT_FFPROBE_BIN';
  const explicit = process.env[envKey];
  if (explicit && fs.existsSync(explicit)) return explicit;
  const probe = spawnSync(name, ['-version'], { encoding: 'utf8' });
  if (probe.status === 0) return name;
  for (const p of [`/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`]) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error(`${name} not found (set ${envKey})`);
}

const FFMPEG = resolveTool('ffmpeg');
const FFPROBE = resolveTool('ffprobe');

function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  assert.equal(
    r.status,
    0,
    `${cmd} ${args.join(' ')} failed (${r.status})\n--- stderr ---\n${r.stderr}`
  );
  return r.stdout;
}

function sha256Hex(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function readWavLayout(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.equal(buf.subarray(0, 4).toString('latin1'), 'RIFF');
  assert.equal(buf.subarray(8, 12).toString('latin1'), 'WAVE');
  const out = { fileBytes: buf.length };
  let pos = 12;
  while (pos + 8 <= buf.length) {
    const id = buf.subarray(pos, pos + 4).toString('latin1');
    const size = buf.readUInt32LE(pos + 4);
    const start = pos + 8;
    if (id === 'fmt ') {
      out.fmtTag = buf.readUInt16LE(start);
      out.channels = buf.readUInt16LE(start + 2);
      out.sampleRate = buf.readUInt32LE(start + 4);
      out.bitsPerSample = buf.readUInt16LE(start + 14);
    } else if (id === 'data') {
      out.dataOffset = start;
      out.dataSize = size;
    }
    pos = start + size + (size % 2);
  }
  assert.ok(out.fmtTag, `fmt chunk not found in ${filePath}`);
  assert.ok(out.dataOffset, `data chunk not found in ${filePath}`);
  return out;
}

function rt(num, timebase) {
  return { num, timebase, rate_den: 1 };
}
function range(start, end, timebase) {
  return { start: rt(start, timebase), end: rt(end, timebase) };
}

const TIMELINE_FRAMES = 900; // 30s @ 30fps
const TIMELINE_SAMPLES = 30 * 48000; // 1,440,000 samples -> 5,760,000 PCM bytes
const MASTER_SAMPLES = 180 * 48000; // 8,640,000 samples -> 34,560,000 16-bit-equivalent bytes

function buildProject({ videoRel, audioRel, videoTb, videoSha, audioSha }) {
  const transform = {
    x_micro: 0,
    y_micro: 0,
    scale_x_micro: 1000000,
    scale_y_micro: 1000000,
    crop: { top_micro: 0, right_micro: 0, bottom_micro: 0, left_micro: 0 },
    opacity_micro: 1000000,
    keyframes: [],
  };
  const audioLink = {
    audio_tail_range: null,
    gain_milli_db: 0,
    l_cut_offset: rt(0, 30),
    linked_audio_clip_id: null,
    muted: true,
  };
  const syncParent = { offset: rt(0, 30), parent_clip_id: null };
  const origin = { created_by: 'human', created_at_rev: 0, split_from_clip_id: null };
  return {
    schema_version: 'montacut-ir/0.2.1',
    project_id: 'proj_render_verify_pcm_length_test',
    current_rev: 0,
    audit_seq: 0,
    active_branch_id: null,
    assets: [
      {
        asset_id: 'ast_scene01',
        content_sha256: videoSha,
        duration: rt(TIMELINE_FRAMES, 30),
        embedded_audio_present: false,
        media_kind: 'video',
        pool_status: 'active_valid',
        proxy_map_ref: null,
        quarantine_reason: null,
        rel_path: videoRel,
        rights_note: 'e2e_generated',
        role: 'dance',
        source_part_id: null,
        source_start: rt(0, 30),
        status: 'online',
        stream_timebase: videoTb,
        sub_role: null,
        vfr_pts_map: null,
      },
      {
        asset_id: 'ast_master_audio',
        content_sha256: audioSha,
        duration: rt(MASTER_SAMPLES, 48000),
        embedded_audio_present: false,
        media_kind: 'audio',
        pool_status: 'active_valid',
        proxy_map_ref: null,
        quarantine_reason: null,
        rel_path: audioRel,
        rights_note: 'e2e_generated',
        role: 'master_audio',
        source_part_id: null,
        source_start: rt(0, 48000),
        status: 'online',
        stream_timebase: 48000,
        sub_role: null,
        vfr_pts_map: null,
      },
    ],
    segment_tags: [],
    timeline: {
      sequence: {
        sequence_id: 'seq_render_verify_pcm_length',
        name: 'Render Verify PCM Length E2E',
        kind: 'mv',
        width: 320,
        height: 180,
        aspect_ratio: '16:9',
        fps: { num: 30, den: 1 },
        audio_sample_rate: 48000,
        color_space: 'BT.709_SDR',
        target_duration: rt(TIMELINE_FRAMES, 30),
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
          magnetic_mode: false,
          muted: false,
          export_enabled: true,
        },
      ],
      clips: [
        {
          clip_id: 'clp_scene01',
          track_id: 'trk_v1',
          asset_id: 'ast_scene01',
          role_hint: 'dance',
          sub_role_hint: null,
          src_range: range(0, TIMELINE_FRAMES, 30),
          tl_range: range(0, TIMELINE_FRAMES, 30),
          speed: { num: 1, den: 1 },
          speed_approved: false,
          freeze_pad_frames: 0,
          freeze_pad_approved: false,
          transform,
          audio_link: audioLink,
          sync_parent: syncParent,
          transition_in: null,
          transition_out: null,
          speed_ramp: null,
          origin,
        },
        {
          clip_id: 'clp_master_audio',
          track_id: 'trk_a_master',
          asset_id: 'ast_master_audio',
          role_hint: 'master_audio',
          sub_role_hint: null,
          src_range: range(0, TIMELINE_SAMPLES, 48000),
          tl_range: range(0, TIMELINE_FRAMES, 30),
          speed: { num: 1, den: 1 },
          speed_approved: false,
          freeze_pad_frames: 0,
          freeze_pad_approved: false,
          transform,
          audio_link: audioLink,
          sync_parent: syncParent,
          transition_in: null,
          transition_out: null,
          speed_ramp: null,
          origin,
        },
      ],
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
}

async function startServer(root, projectPath, mediaRoot) {
  const child = spawn(
    DESKTOP_BIN,
    [
      '--headless-server',
      '--project',
      projectPath,
      '--media-root',
      mediaRoot,
      '--cache-dir',
      path.join(root, 'cache'),
      '--out-dir',
      path.join(root, 'out'),
      '--dist-dir',
      path.join(REPO, 'dist', 'web'),
    ],
    {
      cwd: REPO,
      env: {
        ...process.env,
        MONTACUT_FFMPEG_BIN: FFMPEG,
        MONTACUT_FFPROBE_BIN: FFPROBE,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  let logs = '';
  child.stdout.on('data', (d) => (logs += d));
  child.stderr.on('data', (d) => (logs += d));
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`headless server start timeout\n${logs}`)),
      30_000
    );
    const check = () => {
      const m = logs.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    };
    child.stdout.on('data', check);
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`headless server exited early (${code})\n${logs}`));
    });
  });
  return { child, url };
}

async function stopServer(child) {
  if (child.exitCode !== null) return;
  child.kill('SIGTERM');
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve();
    }, 2000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function makeFixtures(root) {
  const media = path.join(root, 'media');
  const srcDir = path.join(media, 'src');
  fs.mkdirSync(srcDir, { recursive: true });
  const videoRel = 'src/scene01.mp4';
  const audioRel = 'src/master_180s_24bit.wav';
  const videoAbs = path.join(media, videoRel);
  const audioAbs = path.join(media, audioRel);

  run(FFMPEG, [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', `color=c=red:s=320x180:r=30:d=30`,
    '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', videoAbs,
  ]);
  // 180s 24-bit master WAV (WAVE_FORMAT_EXTENSIBLE fmt=65534, bits=24).
  run(FFMPEG, [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=180',
    '-ac', '2', '-c:a', 'pcm_s24le', audioAbs,
  ]);
  const audioLayout = readWavLayout(audioAbs);
  assert.equal(audioLayout.bitsPerSample, 24, 'fixture master WAV must be 24-bit');
  assert.equal(audioLayout.dataSize, MASTER_SAMPLES * 2 * 3, '180s stereo 24-bit master size');

  const videoSha = sha256Hex(videoAbs);
  const audioSha = sha256Hex(audioAbs);
  const probe = JSON.parse(
    run(FFPROBE, [
      '-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=time_base,nb_frames',
      '-of', 'json', videoAbs,
    ])
  );
  const videoTb = Number(probe.streams[0].time_base.split('/')[1]);

  const projectPath = path.join(root, 'project.json');
  fs.writeFileSync(
    projectPath,
    JSON.stringify(
      buildProject({ videoRel, audioRel, videoTb, videoSha, audioSha }),
      null,
      2
    )
  );
  return { media, projectPath, videoAbs, audioAbs, audioLayout };
}

function mutate24BitSampleMsb(filePath, layout, frameIndex) {
  const buf = fs.readFileSync(filePath);
  const offset = layout.dataOffset + frameIndex * layout.channels * 3 + 2;
  assert.ok(offset < layout.dataOffset + layout.dataSize, `mutation offset in data: ${offset}`);
  buf[offset] = (buf[offset] + 128) & 0xff;
  fs.writeFileSync(filePath, buf);
  return offset;
}

test('render verify slices 180s master PCM to 30s timeline output and still catches in-range mismatch', async () => {
  assert.ok(
    fs.existsSync(DESKTOP_BIN),
    `desktop binary missing: ${DESKTOP_BIN} (build with cargo build --release --bin montacut_desktop)`
  );
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'monta-render-pcm-length-'));
  const { media, projectPath, audioAbs, audioLayout } = makeFixtures(root);
  const { child, url } = await startServer(root, projectPath, media);
  const base = url.replace(/\/$/, '');
  async function api(route, opts) {
    const res = await fetch(base + route, opts);
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    return { status: res.status, json };
  }

  try {
    const rendered = await api('/api/render/local', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ compare_mode: 'sw-bitexact', preset: 'veryfast' }),
    });
    assert.equal(
      rendered.status,
      200,
      `render failed: ${JSON.stringify(rendered.json).slice(0, 2000)}`
    );
    assert.equal(rendered.json.ok, true);
    assert.equal(rendered.json.blocked, false);
    assert.equal(rendered.json.error, null);
    assert.equal(rendered.json.nb_frames, TIMELINE_FRAMES);
    assert.equal(rendered.json.wav_sample_count, TIMELINE_SAMPLES);
    assert.equal(rendered.json.master_pcm_max_abs_diff, 0);
    assert.ok(rendered.json.verify_report?.passed, 'verify_report.passed');
    assert.equal(rendered.json.verify_report.raw_pcm_equal, true);
    assert.equal(rendered.json.verify_report.wav_bytes_equal, true);
    assert.deepEqual(rendered.json.verify_report.failure_reasons, []);

    const outLayout = readWavLayout(rendered.json.run_a_wav);
    assert.equal(outLayout.bitsPerSample, 16);
    assert.equal(outLayout.channels, 2);
    assert.equal(outLayout.sampleRate, 48000);
    assert.equal(outLayout.dataSize, TIMELINE_SAMPLES * 2 * 2);
    assert.equal(outLayout.dataSize, 5760000, '30s output PCM byte length');
    const masterPcm16Len = (audioLayout.dataSize / 3) * 2;
    assert.equal(masterPcm16Len, 34560000, '180s master 16-bit-equivalent PCM byte length');
    assert.ok(masterPcm16Len > outLayout.dataSize, 'reproduction: master longer than output');

    // Mutate a sample beyond the 30s output range: comparison must ignore the tail.
    const tailMutationOffset = mutate24BitSampleMsb(audioAbs, audioLayout, 60 * 48000);
    const verifyReq = {
      run_a_mp4: rendered.json.run_a_mp4,
      run_a_wav: rendered.json.run_a_wav,
      run_b_mp4: rendered.json.run_b_mp4,
      run_b_wav: rendered.json.run_b_wav,
      compare_mode: 'sw-bitexact',
      master_wav: audioAbs,
    };
    const postVerify = () =>
      api('/api/render/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(verifyReq),
      });
    const tailCheck = await postVerify();
    assert.equal(tailCheck.status, 200, JSON.stringify(tailCheck.json).slice(0, 1000));
    assert.equal(tailCheck.json.passed, true, JSON.stringify(tailCheck.json.failure_reasons));
    assert.equal(tailCheck.json.master_pcm_max_abs_diff, 0);

    // Mutate a sample inside the 30s output range: mismatch must still fail verification.
    const inRangeMutationOffset = mutate24BitSampleMsb(audioAbs, audioLayout, 1 * 48000);
    const inRangeCheck = await postVerify();
    assert.equal(inRangeCheck.status, 200, JSON.stringify(inRangeCheck.json).slice(0, 1000));
    assert.equal(inRangeCheck.json.passed, false);
    assert.ok(
      inRangeCheck.json.master_pcm_max_abs_diff > 0,
      `expected positive diff, got ${inRangeCheck.json.master_pcm_max_abs_diff}`
    );
    assert.ok(
      inRangeCheck.json.failure_reasons.some((r) => r.includes('master_pcm_max_abs_diff')),
      `expected master_pcm_max_abs_diff failure, got ${JSON.stringify(inRangeCheck.json.failure_reasons)}`
    );

    const evidence = {
      ok: true,
      project_id: 'proj_render_verify_pcm_length_test',
      timeline_seconds: 30,
      master_seconds: 180,
      master_wav: audioLayout,
      master_pcm16_bytes: masterPcm16Len,
      render_wav: outLayout,
      render: {
        status: rendered.status,
        ok: rendered.json.ok,
        error: rendered.json.error,
        nb_frames: rendered.json.nb_frames,
        wav_sample_count: rendered.json.wav_sample_count,
        mp4_bytes: fs.statSync(rendered.json.run_a_mp4).size,
        mp4_sha256: rendered.json.mp4_sha256,
        wav_sha256: rendered.json.wav_sha256,
        master_pcm_max_abs_diff: rendered.json.master_pcm_max_abs_diff,
      },
      verify_report: {
        passed: rendered.json.verify_report.passed,
        raw_pcm_equal: rendered.json.verify_report.raw_pcm_equal,
        wav_bytes_equal: rendered.json.verify_report.wav_bytes_equal,
        decoded_video_framemd5_equal:
          rendered.json.verify_report.decoded_video_framemd5_equal,
        decoded_audio_pcm_equal: rendered.json.verify_report.decoded_audio_pcm_equal,
        meta_equal: rendered.json.verify_report.meta_equal,
        failure_reasons: rendered.json.verify_report.failure_reasons,
      },
      tail_mutation: {
        frame: 60 * 48000,
        offset: tailMutationOffset,
        passed: tailCheck.json.passed,
        master_pcm_max_abs_diff: tailCheck.json.master_pcm_max_abs_diff,
      },
      in_range_mutation: {
        frame: 1 * 48000,
        offset: inRangeMutationOffset,
        passed: inRangeCheck.json.passed,
        master_pcm_max_abs_diff: inRangeCheck.json.master_pcm_max_abs_diff,
        failure_reasons: inRangeCheck.json.failure_reasons,
      },
    };
    const evidencePath = process.env.MONTA_RENDER_PCM_LENGTH_EVIDENCE;
    if (evidencePath) {
      const outCopy = path.join(
        path.dirname(evidencePath),
        'render-pcm-length-output.mp4'
      );
      fs.copyFileSync(rendered.json.run_a_mp4, outCopy);
      evidence.render.output_copy = outCopy;
      fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
    }
    console.log('RENDER_PCM_LENGTH_EVIDENCE', JSON.stringify(evidence));
  } finally {
    await stopServer(child);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
