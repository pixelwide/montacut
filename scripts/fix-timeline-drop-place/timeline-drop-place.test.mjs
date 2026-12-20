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
  if (probe.status === 0) return name;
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

function buildEmptyTimelineProject() {
  return {
    schema_version: 'montacut-ir/0.2.1',
    project_id: 'proj_timeline_drop_place_test',
    current_rev: 0,
    audit_seq: 0,
    active_branch_id: null,
    assets: [],
    segment_tags: [],
    timeline: {
      sequence: {
        sequence_id: 'seq_timeline_drop_place_30f',
        name: 'Timeline Drop Place E2E',
        kind: 'mv',
        width: 320,
        height: 180,
        aspect_ratio: '16:9',
        fps: { num: 30, den: 1 },
        audio_sample_rate: 48000,
        color_space: 'BT.709_SDR',
        target_duration: rt(900, 30),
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

async function postJson(base, route, body) {
  return api(base, route, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
}

test('fractional clip dropped on empty timeline area is placed at the drop frame and plays', async () => {
  assert.ok(
    fs.existsSync(DESKTOP_BIN),
    `desktop binary missing: ${DESKTOP_BIN} (build with cargo build --release --bin montacut_desktop)`
  );
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'monta-timeline-drop-place-'));
  const media = path.join(root, 'media');
  fs.mkdirSync(media, { recursive: true });
  const sourceClip = path.join(root, 'drop-3f-25fps.mp4');

  // 3 frames at 25fps => 0.12s => 3.6 frames on the 30fps timeline.
  // Before the fix the placement rounded to 4 frames and the engine rejected
  // it with CONFLICT_SOURCE_SHORTAGE, leaving only the asset imported.
  run(FFMPEG, [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25',
    '-frames:v', '3',
    '-pix_fmt', 'yuv420p',
    '-c:v', 'libx264', '-preset', 'ultrafast',
    sourceClip,
  ]);

  const projectPath = path.join(root, 'project.json');
  fs.writeFileSync(
    projectPath,
    JSON.stringify(buildEmptyTimelineProject(), null, 2)
  );

  const { child, url } = await startServer(root, projectPath, media);
  try {
    const imported = await postJson(url, '/api/media/import', { paths: [sourceClip] });
    assert.equal(imported.status, 200, JSON.stringify(imported.json).slice(0, 1000));
    assert.equal(imported.json.ok, true);
    assert.equal(imported.json.rejected.length, 0);
    assert.equal(imported.json.assets.length, 1);
    const asset = imported.json.assets[0];
    assert.deepEqual(asset.duration, { num: 3, timebase: 25, rate_den: 1 });
    assert.equal(imported.json.project.timeline.clips.length, 0);

    // Drop on the timeline empty area below the track rows: no trackId is
    // supplied, so the planner must choose the compatible video track.
    const plan = buildExternalDropPlacements({
      assets: imported.json.assets,
      target: { kind: 'timeline', trackId: null, trackKind: null },
      project: imported.json.project,
      playheadFrame: 0,
      pxPerSec: 48,
      scrollPx: 0,
      timelineLeftPx: 0,
      dropClientX: 190 + 48 * 2, // 2 seconds => frame 60
      snapEnabled: false,
      newClipIdSuffix: 'e2e',
    });
    assert.equal(plan.skipped.length, 0);
    assert.equal(plan.placements.length, 1);
    const intent = plan.placements[0];
    assert.equal(intent.DropAssetOverwrite.track_id, 'trk_v1');
    assert.equal(intent.DropAssetOverwrite.target_time.num, 60);
    assert.equal(intent.DropAssetOverwrite.duration.num, 3);
    assert.deepEqual(
      [intent.DropAssetOverwrite.src_range.start.num, intent.DropAssetOverwrite.src_range.end.num],
      [0, 3]
    );

    const revBefore = imported.json.project.current_rev;
    const placed = await postJson(url, '/api/session/pointer', intent);
    assert.equal(placed.status, 200, JSON.stringify(placed.json).slice(0, 1000));
    assert.ok(placed.json.outcome.Committed, JSON.stringify(placed.json.outcome));
    assert.equal(placed.json.project.current_rev, revBefore + 1);
    assert.equal(placed.json.project.timeline.clips.length, 1);
    const clip = placed.json.project.timeline.clips[0];
    assert.equal(clip.track_id, 'trk_v1');
    assert.equal(clip.asset_id, asset.asset_id);
    assert.equal(clip.tl_range.start.num, 60);
    assert.equal(clip.tl_range.end.num, 63);

    const play = await postJson(url, '/api/detached/playback', {
      action: 'play',
      start_frame: 60,
      rate: 1.0,
    });
    assert.equal(play.status, 200);
    assert.equal(play.json.ok, true);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const status = await api(url, '/api/detached/playback_status');
    assert.equal(status.status, 200);
    assert.equal(status.json.running, true, JSON.stringify(status.json));
    assert.equal(status.json.error, null, JSON.stringify(status.json));
    const stop = await postJson(url, '/api/detached/playback', { action: 'stop' });
    assert.equal(stop.status, 200);

    const evidence = {
      ok: true,
      asset_id: asset.asset_id,
      asset_duration: asset.duration,
      placement: intent.DropAssetOverwrite,
      clip: {
        clip_id: clip.clip_id,
        track_id: clip.track_id,
        start_frame: clip.tl_range.start.num,
        end_frame: clip.tl_range.end.num,
      },
      playback: status.json,
    };
    const evidencePath = process.env.MONTA_TIMELINE_DROP_EVIDENCE;
    if (evidencePath) {
      fs.mkdirSync(path.dirname(evidencePath), { recursive: true });
      fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
    }
    console.log('TIMELINE_DROP_PLACE_EVIDENCE', JSON.stringify(evidence));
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
