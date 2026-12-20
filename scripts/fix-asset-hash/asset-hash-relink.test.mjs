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

function rt(num, timebase) {
  return { num, timebase, rate_den: 1 };
}
function range(start, end, timebase) {
  return { start: rt(start, timebase), end: rt(end, timebase) };
}

function buildProject({ videoRel, audioRel, videoTb, audioSha, staleVideoSha }) {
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
    project_id: 'proj_momi_hash_test',
    current_rev: 0,
    audit_seq: 0,
    active_branch_id: null,
    assets: [
      {
        asset_id: 'ast_momi_scene01',
        content_sha256: staleVideoSha,
        duration: rt(30, 30),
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
        asset_id: 'ast_momi_master',
        content_sha256: audioSha,
        duration: rt(48000, 48000),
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
        sequence_id: 'seq_momi_30f',
        name: 'Momi Asset Hash E2E',
        kind: 'mv',
        width: 320,
        height: 180,
        aspect_ratio: '16:9',
        fps: { num: 30, den: 1 },
        audio_sample_rate: 48000,
        color_space: 'BT.709_SDR',
        target_duration: rt(30, 30),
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
          clip_id: 'clp_momi_scene01',
          track_id: 'trk_v1',
          asset_id: 'ast_momi_scene01',
          role_hint: 'dance',
          sub_role_hint: null,
          src_range: range(0, 30, 30),
          tl_range: range(0, 30, 30),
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
          clip_id: 'clp_momi_master',
          track_id: 'trk_a_master',
          asset_id: 'ast_momi_master',
          role_hint: 'master_audio',
          sub_role_hint: null,
          src_range: range(0, 48000, 48000),
          tl_range: range(0, 30, 30),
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
        PATH: `${path.dirname(FFMPEG)}:${process.env.PATH ?? ''}`,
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

test('hash mismatch -> explicit relink with hash refresh -> pre-render gate passes -> MP4 output', async () => {
  assert.ok(
    fs.existsSync(DESKTOP_BIN),
    `desktop binary missing: ${DESKTOP_BIN} (build with cargo build --release --bin montacut_desktop)`
  );
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'monta-asset-hash-'));
  const media = path.join(root, 'media');
  const srcDir = path.join(media, 'src');
  fs.mkdirSync(srcDir, { recursive: true });
  const videoRel = 'src/momi_scene01.mp4';
  const audioRel = 'src/momi_master.wav';
  const videoAbs = path.join(media, videoRel);
  const audioAbs = path.join(media, audioRel);

  run(FFMPEG, [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=30:d=1',
    '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', videoAbs,
  ]);
  run(FFMPEG, [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1',
    '-ac', '2', '-c:a', 'pcm_s16le', audioAbs,
  ]);

  const actualVideoSha = sha256Hex(videoAbs);
  const actualAudioSha = sha256Hex(audioAbs);
  const probe = JSON.parse(
    run(FFPROBE, [
      '-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=time_base,nb_frames',
      '-of', 'json', videoAbs,
    ])
  );
  const videoTb = Number(probe.streams[0].time_base.split('/')[1]);
  const staleVideoSha = 'f'.repeat(64);
  assert.notEqual(staleVideoSha, actualVideoSha);

  const projectPath = path.join(root, 'project.json');
  fs.writeFileSync(
    projectPath,
    JSON.stringify(
      buildProject({ videoRel, audioRel, videoTb, audioSha: actualAudioSha, staleVideoSha }),
      null,
      2
    )
  );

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
  const post = (route, body) =>
    api(route, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  try {
    // 1) Initial state: project JSON hash differs from the real file -> blocked 409.
    const boot = await api('/api/bootstrap');
    assert.equal(boot.status, 200);
    assert.equal(boot.json.pre_render_gate.ok, false);
    const initialDiags = boot.json.pre_render_gate.diagnostics;
    assert.ok(
      initialDiags.some(
        (d) =>
          d.diagnostic.primary_code === 'CONFLICT_ASSET_OFFLINE' &&
          d.detail.asset_id === 'ast_momi_scene01'
      )
    );
    assert.ok(
      boot.json.media_scan.some(
        (e) => e.asset_id === 'ast_momi_scene01' && e.new_status === 'hash_mismatch'
      )
    );
    const initialHashes = boot.json.hashes;

    const blocked = await post('/api/render/local', {
      compare_mode: 'sw-bitexact',
      preset: 'veryfast',
    });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.json.ok, false);
    assert.equal(blocked.json.blocked, true);
    assert.ok(
      blocked.json.diagnostics.some(
        (d) =>
          d.code === 'CONFLICT_ASSET_OFFLINE' && d.asset_id === 'ast_momi_scene01'
      )
    );

    // 2) Default relink still rejects a hash mismatch (no silent auto refresh).
    const verifyOnly = await post('/api/relink', {
      asset_id: 'ast_momi_scene01',
      candidate_rel_path: videoRel,
      dry_run: true,
    });
    assert.equal(verifyOnly.status, 400);
    assert.match(String(verifyOnly.json), /content_sha256 mismatch/);

    // 3) Explicit hash refresh dry-run succeeds without mutating the project.
    const dryRefresh = await post('/api/relink', {
      asset_id: 'ast_momi_scene01',
      candidate_rel_path: videoRel,
      dry_run: true,
      accept_hash_mismatch: true,
    });
    assert.equal(dryRefresh.status, 200);
    assert.equal(dryRefresh.json.report.hash_updated, true);
    assert.equal(dryRefresh.json.report.previous_content_sha256, staleVideoSha);
    assert.equal(dryRefresh.json.report.new_content_sha256, actualVideoSha);
    assert.equal(dryRefresh.json.pre_render_gate.ok, false);
    assert.equal(
      dryRefresh.json.project.assets.find((a) => a.asset_id === 'ast_momi_scene01')
        .content_sha256,
      staleVideoSha
    );

    // 4) Integrity checks still apply in refresh mode: wrong media kind rejected.
    const wrongKind = await post('/api/relink', {
      asset_id: 'ast_momi_scene01',
      candidate_rel_path: audioRel,
      dry_run: true,
      accept_hash_mismatch: true,
    });
    assert.equal(wrongKind.status, 400);
    assert.match(String(wrongKind.json), /media_kind mismatch/);

    // 5) Explicit relink commit updates content_sha256 + status online, gate passes.
    const commit = await post('/api/relink', {
      asset_id: 'ast_momi_scene01',
      candidate_rel_path: videoRel,
      dry_run: false,
      accept_hash_mismatch: true,
    });
    assert.equal(commit.status, 200);
    assert.equal(commit.json.report.hash_updated, true);
    assert.equal(commit.json.report.new_content_sha256, actualVideoSha);
    assert.equal(commit.json.report.new_status, 'online');
    assert.equal(commit.json.report.state_hash, initialHashes.state_hash);
    assert.equal(commit.json.report.frame_map_hash, initialHashes.frame_map_hash);
    assert.equal(commit.json.pre_render_gate.ok, true);
    const relinked = commit.json.project.assets.find(
      (a) => a.asset_id === 'ast_momi_scene01'
    );
    assert.equal(relinked.content_sha256, actualVideoSha);
    assert.equal(relinked.status, 'online');

    // 6) Output is now possible: 200 + real MP4 file with expected frames.
    const rendered = await post('/api/render/local', {
      compare_mode: 'sw-bitexact',
      preset: 'veryfast',
    });
    assert.equal(rendered.status, 200);
    assert.equal(rendered.json.ok, true);
    assert.equal(rendered.json.blocked, false);
    assert.equal(rendered.json.nb_frames, 30);
    assert.ok(fs.existsSync(rendered.json.run_a_mp4));
    assert.ok(fs.statSync(rendered.json.run_a_mp4).size > 0);

    const evidence = {
      ok: true,
      project_id: 'proj_momi_hash_test',
      asset_id: 'ast_momi_scene01',
      rel_path: videoRel,
      stale_sha256: staleVideoSha,
      actual_sha256: actualVideoSha,
      blocked_render: {
        status: blocked.status,
        code: 'CONFLICT_ASSET_OFFLINE',
      },
      default_relink_verify_status: verifyOnly.status,
      explicit_relink: {
        dry_run_hash_updated: dryRefresh.json.report.hash_updated,
        hash_updated: commit.json.report.hash_updated,
        previous_content_sha256: commit.json.report.previous_content_sha256,
        new_content_sha256: commit.json.report.new_content_sha256,
        new_status: commit.json.report.new_status,
        state_hash_preserved:
          commit.json.report.state_hash === initialHashes.state_hash,
        frame_map_hash_preserved:
          commit.json.report.frame_map_hash === initialHashes.frame_map_hash,
      },
      pre_render_gate_after_relink: commit.json.pre_render_gate,
      render: {
        status: rendered.status,
        ok: rendered.json.ok,
        out_mp4: rendered.json.run_a_mp4,
        mp4_bytes: fs.statSync(rendered.json.run_a_mp4).size,
        nb_frames: rendered.json.nb_frames,
      },
    };
    const evidencePath = process.env.MONTA_ASSET_HASH_EVIDENCE;
    if (evidencePath) {
      const outCopy = path.join(path.dirname(evidencePath), 'asset-hash-relinked-output.mp4');
      fs.copyFileSync(rendered.json.run_a_mp4, outCopy);
      evidence.render.output_copy = outCopy;
      fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
    }
    console.log('ASSET_HASH_RELINK_EVIDENCE', JSON.stringify(evidence));
  } finally {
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
    fs.rmSync(root, { recursive: true, force: true });
  }
});
