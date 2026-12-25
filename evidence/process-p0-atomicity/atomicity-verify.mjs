import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(OUT, '..', '..');
const BIN = process.env.MONTACUT_BIN || path.join(ROOT, 'desktop/target/debug/montacut_desktop');
const RUN = path.join(OUT, 'atomicity-run');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256File = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

fs.rmSync(RUN, { recursive: true, force: true });
for (const d of ['media', 'cache', 'out', 'store']) fs.mkdirSync(path.join(RUN, d), { recursive: true });
fs.cpSync(path.join(ROOT, 'evidence/monta-visualizer/run/media'), path.join(RUN, 'media'), { recursive: true });
const projectPath = path.join(RUN, 'project.json');
fs.copyFileSync(path.join(ROOT, 'evidence/monta-visualizer/run/project.json'), projectPath);

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(BIN, [
      '--headless-server', '--project', projectPath, '--media-root', path.join(RUN, 'media'),
      '--cache-dir', path.join(RUN, 'cache'), '--out-dir', path.join(RUN, 'out'),
      '--store-dir', path.join(RUN, 'store'), '--dist-dir', path.join(ROOT, 'dist/web'),
    ], {
      cwd: ROOT,
      env: { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH || ''}` },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let log = '';
    const timer = setTimeout(() => reject(new Error('server timeout\n' + log)), 30000);
    const check = () => {
      const m = log.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve({ child, base: m[1].replace(/\/$/, '') }); }
    };
    child.stdout.on('data', (d) => { log += d.toString(); check(); });
    child.stderr.on('data', (d) => { log += d.toString(); check(); });
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server exit ${code}\n${log}`)); });
  });
}
async function request(base, method, p, body) {
  const res = await fetch(`${base}${p}`, {
    method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, ok: res.ok, json, text };
}
const boot = async (base) => (await request(base, 'GET', '/api/bootstrap')).json;
const stateOf = (b) => ({
  stateHash: b.hashes.state_hash,
  rev: b.project.current_rev,
  canUndo: b.can_undo,
  canRedo: b.can_redo,
  dirty: b.dirty,
  clips: b.project.timeline.clips.length,
  markerCount: b.project.marker_layer.markers.length,
  projectJson: JSON.stringify(b.project),
});

const report = {
  generatedAt: new Date().toISOString(),
  binary: path.relative(ROOT, BIN), binarySha256: sha256File(BIN),
  checks: {}, cases: {},
};
const server = await startServer();
try {
  const base = server.base;
  const cases = [
    {
      name: 'range_multi_operation_mid_failure',
      path: '/api/range/edit',
      body: {
        start_frame: 0, end_frame: 60,
        operations: [
          { op: 'batch', speed: 2.0, speed_ripple: true },
          { op: 'batch', speed: 0.0 },
        ],
      },
    },
    {
      name: 'selection_multi_operation_mid_failure',
      path: '/api/selection/edit',
      body: {
        selected_clip_ids: ['clp_stage'],
        operations: [
          { op: 'move', clip_ids: ['clp_stage'], delta_frames: 15 },
          { op: 'move', moves: [{ clip_id: 'clp_missing', new_start_frame: 30 }] },
        ],
      },
    },
    {
      name: 'audio_detach_multi_operation_mid_failure',
      path: '/api/audio/detach',
      body: {
        operations: [
          { op: 'detach', clip_ids: ['clp_stage'] },
          { op: 'reattach', clip_ids: ['clp_missing'] },
        ],
      },
    },
    {
      name: 'track_control_multi_operation_mid_failure',
      path: '/api/tracks/control',
      body: {
        operations: [
          { op: 'mute', track_ids: ['trk_v1'] },
          { op: 'set', track_ids: ['trk_missing'], muted: true },
        ],
      },
    },
  ];
  for (const c of cases) {
    const before = stateOf(await boot(base));
    const resp = await request(base, 'POST', c.path, c.body);
    const after = stateOf(await boot(base));
    const same = before.stateHash === after.stateHash
      && before.rev === after.rev
      && before.canUndo === after.canUndo
      && before.canRedo === after.canRedo
      && before.dirty === after.dirty
      && before.clips === after.clips
      && before.markerCount === after.markerCount
      && before.projectJson === after.projectJson;
    report.cases[c.name] = {
      httpStatus: resp.status,
      error: resp.json ?? resp.text,
      beforeHash: before.stateHash,
      afterHash: after.stateHash,
      revBefore: before.rev,
      revAfter: after.rev,
      sameStateHash: before.stateHash === after.stateHash,
      identicalProject: before.projectJson === after.projectJson,
      same,
    };
    report.checks[c.name] = resp.status === 400 && same;
  }
  // Successful multi-operation batch commits once as one undo unit.
  const beforeOk = await boot(base);
  const okResp = await request(base, 'POST', '/api/tracks/control', {
    operations: [
      { op: 'mute', track_ids: ['trk_v1'] },
      { op: 'solo', track_ids: ['trk_v1'] },
    ],
  });
  const afterOk = await boot(base);
  const undoResp = await request(base, 'POST', '/api/session/undo', {});
  const afterUndo = await boot(base);
  report.cases.track_multi_operation_success_single_undo = {
    httpStatus: okResp.status,
    revBefore: beforeOk.project.current_rev,
    revAfter: afterOk.project.current_rev,
    undoStatus: undoResp.status,
    undoHash: afterUndo.hashes.state_hash,
    beforeHash: beforeOk.hashes.state_hash,
    flagsAfterUndo: afterUndo.project.timeline.tracks.find((t) => t.track_id === 'trk_v1'),
  };
  report.checks.track_multi_operation_success_single_undo =
    okResp.status === 200 && afterOk.project.current_rev === beforeOk.project.current_rev + 1
    && undoResp.status === 200 && afterUndo.hashes.state_hash === beforeOk.hashes.state_hash;

  report.allPass = Object.values(report.checks).every(Boolean);
  fs.writeFileSync(path.join(OUT, 'atomicity-verify.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.allPass) process.exitCode = 1;
} finally {
  server.child.kill('SIGTERM');
}
