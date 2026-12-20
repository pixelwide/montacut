import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildExternalDropPlacements } from '../../src/lib/editor/externalDrop.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));

function findRepoRoot() {
  const candidates = [
    process.env.MONTACUT_REPO,
    path.resolve(HERE, '..', '..'),
    path.resolve(HERE, '..'),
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
  if (probe.status === 0) {
    const which = spawnSync('which', [name], { encoding: 'utf8' });
    return which.status === 0 ? which.stdout.trim() : name;
  }
  for (const p of [`/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`]) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error(`${name} not found (set ${envKey})`);
}

const FFMPEG = resolveTool('ffmpeg');

function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  assert.equal(
    r.status,
    0,
    `${cmd} ${args.join(' ')} failed (${r.status})\n--- stderr ---\n${r.stderr}`
  );
  return r.stdout;
}

function rt(num, timebase, rateDen = 1) {
  return { num, timebase, rate_den: rateDen };
}

function buildEmptyTimelineProject(targetFrames = 900) {
  return {
    schema_version: 'montacut-ir/0.2.1',
    project_id: 'proj_preview_playback_test',
    current_rev: 0,
    audit_seq: 0,
    active_branch_id: null,
    assets: [],
    segment_tags: [],
    timeline: {
      sequence: {
        sequence_id: 'seq_preview_playback_30f',
        name: 'Preview Playback E2E',
        kind: 'mv',
        width: 320,
        height: 180,
        aspect_ratio: '16:9',
        fps: { num: 30, den: 1 },
        audio_sample_rate: 48000,
        color_space: 'BT.709_SDR',
        target_duration: rt(targetFrames, 30),
        origin_binding: null,
        template_version: null,
        output_policy: {
          allowed_audio_roles: ['master_audio'],
          embedded_audio_allowed: false,
        },
      },
      tracks: [
        {
          track_id: 'trk_v1',
          kind: 'video_primary',
          order: 0,
          magnetic_mode: false,
          muted: false,
          export_enabled: true,
        },
      ],
      clips: [],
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

async function startServer(root, projectPath, mediaRoot, extraEnv = {}) {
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
        ...extraEnv,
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
  return { child, url: url.replace(/\/$/, '') };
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

async function api(base, route, opts = {}) {
  const res = await fetch(`${base}${route}`, opts);
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json };
}

async function postJson(base, route, body, opts = {}) {
  return api(base, route, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
    ...opts,
  });
}

async function waitForStatus(base, predicate, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    const res = await api(base, '/api/detached/playback_status');
    last = res.json;
    if (predicate(last)) return last;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`playback_status predicate timeout; last=${JSON.stringify(last)}`);
}

test('dropped still image clip previews and plays without error', async () => {
  assert.ok(fs.existsSync(DESKTOP_BIN), `desktop binary missing: ${DESKTOP_BIN}`);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'monta-preview-image-'));
  const media = path.join(root, 'media');
  fs.mkdirSync(media, { recursive: true });
  const still = path.join(root, 'still.png');
  run(FFMPEG, [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', 'color=c=red:s=320x180',
    '-frames:v', '1',
    still,
  ]);
  const projectPath = path.join(root, 'project.json');
  fs.writeFileSync(projectPath, JSON.stringify(buildEmptyTimelineProject(), null, 2));
  const { child, url } = await startServer(root, projectPath, media);
  try {
    const imported = await postJson(url, '/api/media/import', { paths: [still] });
    assert.equal(imported.status, 200, JSON.stringify(imported.json).slice(0, 1000));
    assert.equal(imported.json.assets[0].media_kind, 'image');
    const plan = buildExternalDropPlacements({
      assets: imported.json.assets,
      target: { kind: 'timeline', trackId: null, trackKind: null },
      project: imported.json.project,
      playheadFrame: 0,
      pxPerSec: 48,
      scrollPx: 0,
      timelineLeftPx: 0,
      dropClientX: 190,
      snapEnabled: false,
      newClipIdSuffix: 'img',
    });
    assert.equal(plan.placements.length, 1);
    const placed = await postJson(url, '/api/session/pointer', plan.placements[0]);
    assert.equal(placed.status, 200, JSON.stringify(placed.json).slice(0, 1000));
    assert.ok(placed.json.outcome.Committed, JSON.stringify(placed.json.outcome));
    assert.equal(placed.json.project.timeline.clips.length, 1);

    const play = await postJson(url, '/api/detached/playback', {
      action: 'play',
      start_frame: 0,
      rate: 1.0,
    });
    assert.equal(play.status, 200);
    const status = await waitForStatus(url, (s) => s.running === true || s.error !== null);
    assert.equal(status.running, true, JSON.stringify(status));
    assert.equal(status.error, null, JSON.stringify(status));
    await new Promise((resolve) => setTimeout(resolve, 350));
    const boot = await api(url, '/api/bootstrap');
    assert.ok(boot.json.view_state.playhead.num > 0, `playhead did not advance: ${boot.json.view_state.playhead.num}`);
    const stop = await postJson(url, '/api/detached/playback', { action: 'stop' });
    assert.equal(stop.status, 200);
  } finally {
    await stopServer(child);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('render error clears running state so the next play starts a fresh thread', async () => {
  assert.ok(fs.existsSync(DESKTOP_BIN), `desktop binary missing: ${DESKTOP_BIN}`);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'monta-preview-error-'));
  const media = path.join(root, 'media');
  fs.mkdirSync(media, { recursive: true });
  const clip = path.join(media, 'clip.mp4');
  run(FFMPEG, [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30',
    '-t', '1', '-pix_fmt', 'yuv420p',
    '-c:v', 'libx264', '-preset', 'ultrafast',
    clip,
  ]);
  const projectPath = path.join(root, 'project.json');
  fs.writeFileSync(projectPath, JSON.stringify(buildEmptyTimelineProject(), null, 2));

  let placedProject;
  const first = await startServer(root, projectPath, media);
  try {
    const imported = await postJson(first.url, '/api/media/import', { paths: [clip] });
    const plan = buildExternalDropPlacements({
      assets: imported.json.assets,
      target: { kind: 'timeline', trackId: null, trackKind: null },
      project: imported.json.project,
      playheadFrame: 0,
      pxPerSec: 48,
      scrollPx: 0,
      timelineLeftPx: 0,
      dropClientX: 190,
      snapEnabled: false,
      newClipIdSuffix: 'err',
    });
    const placed = await postJson(first.url, '/api/session/pointer', plan.placements[0]);
    assert.ok(placed.json.outcome.Committed);
    placedProject = placed.json.project;
  } finally {
    await stopServer(first.child);
  }

  // Remove the media so the first playback hits a render error.
  fs.rmSync(clip);
  fs.rmSync(path.join(root, 'cache'), { recursive: true, force: true });
  const brokenProjectPath = path.join(root, 'broken.project.json');
  fs.writeFileSync(brokenProjectPath, JSON.stringify(placedProject, null, 2));
  const second = await startServer(root, brokenProjectPath, media);
  try {
    const boot = await api(second.url, '/api/bootstrap');
    assert.equal(boot.json.project.timeline.clips.length, 1);

    const play1 = await postJson(second.url, '/api/detached/playback', {
      action: 'play',
      start_frame: 0,
      rate: 1.0,
    });
    assert.equal(play1.status, 200);
    const status1 = await waitForStatus(second.url, (s) => s.running === false && Boolean(s.error));
    assert.equal(status1.running, false, JSON.stringify(status1));
    assert.ok(status1.error.includes('frame 0'), JSON.stringify(status1));

    // Regression: before the fix playback_running stayed true after a render error,
    // so this second play took the live-speed branch and never spawned a thread.
    const play2 = await postJson(second.url, '/api/detached/playback', {
      action: 'play',
      start_frame: 0,
      rate: 1.0,
    });
    assert.equal(play2.status, 200);
    const status2 = await waitForStatus(second.url, (s) => s.running === false && Boolean(s.error));
    assert.equal(status2.running, false, JSON.stringify(status2));
    assert.ok(status2.error.includes('frame 0'), JSON.stringify(status2));
  } finally {
    await stopServer(second.child);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('stop API responds while sequential decode is blocked', async () => {
  assert.ok(fs.existsSync(DESKTOP_BIN), `desktop binary missing: ${DESKTOP_BIN}`);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'monta-preview-slow-'));
  const media = path.join(root, 'media');
  fs.mkdirSync(media, { recursive: true });
  const clip = path.join(media, 'clip.mp4');
  run(FFMPEG, [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30',
    '-t', '2', '-pix_fmt', 'yuv420p',
    '-c:v', 'libx264', '-preset', 'ultrafast',
    clip,
  ]);
  const wrapper = path.join(root, 'slow-ffmpeg.sh');
  fs.writeFileSync(
    wrapper,
    `#!/bin/sh\n` +
      `has_frames=0\n` +
      `for a in "$@"; do\n` +
      `  if [ "$a" = "-frames:v" ]; then has_frames=1; fi\n` +
      `done\n` +
      `if [ "$has_frames" = "0" ]; then sleep 1.5; fi\n` +
      `exec "${FFMPEG}" "$@"\n`,
    { mode: 0o755 }
  );
  const projectPath = path.join(root, 'project.json');
  fs.writeFileSync(projectPath, JSON.stringify(buildEmptyTimelineProject(), null, 2));
  const { child, url } = await startServer(root, projectPath, media, {
    MONTACUT_FFMPEG_BIN: wrapper,
  });
  try {
    const imported = await postJson(url, '/api/media/import', { paths: [clip] });
    const plan = buildExternalDropPlacements({
      assets: imported.json.assets,
      target: { kind: 'timeline', trackId: null, trackKind: null },
      project: imported.json.project,
      playheadFrame: 0,
      pxPerSec: 48,
      scrollPx: 0,
      timelineLeftPx: 0,
      dropClientX: 190,
      snapEnabled: false,
      newClipIdSuffix: 'slow',
    });
    const placed = await postJson(url, '/api/session/pointer', plan.placements[0]);
    assert.ok(placed.json.outcome.Committed);

    const play = await postJson(url, '/api/detached/playback', {
      action: 'play',
      start_frame: 0,
      rate: 1.0,
    });
    assert.equal(play.status, 200);
    // Let the playback thread enter the delayed sequential ffmpeg pipe.
    await new Promise((resolve) => setTimeout(resolve, 150));

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 900);
    const t0 = Date.now();
    let stop;
    try {
      stop = await postJson(url, '/api/detached/playback', { action: 'stop' }, {
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    const elapsed = Date.now() - t0;
    assert.equal(stop.status, 200);
    assert.ok(elapsed < 800, `stop API blocked for ${elapsed}ms while ffmpeg decode was in flight`);
    // Allow the delayed wrapper child to finish before server shutdown.
    await new Promise((resolve) => setTimeout(resolve, 1700));
  } finally {
    await stopServer(child);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
