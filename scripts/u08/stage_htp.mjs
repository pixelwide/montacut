#!/usr/bin/env node
/**
 * DEV-U08 HTP Chorus Read-Only Audit & Isolated Copy Staging Script
 *
 * Strictly read-only on all Mac 1 MV originals:
 *   - audit-mac1 [--baseline <sha256>] [--out <sha256>]
 *   - stage-copy --copy-root <dir> [--baseline <sha256>]
 *   - audit-copy --copy-root <dir> [--out <sha256>]
 *   - verify-diff <before.sha256> <after.sha256>
 *   - init-project --copy-root <dir> [--out <path>]
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const DEFAULT_SOURCE_ROOT = process.env.MONTACUT_HTP_SOURCE_ROOT || '';
const DEFAULT_AUDIO_DIR = process.env.MONTACUT_HTP_AUDIO_DIR || '';
const DEFAULT_REF_MP4 = process.env.MONTACUT_HTP_REF_MP4 || '';
const DEFAULT_BASELINE_SHA = process.env.MONTACUT_HTP_BASELINE_SHA || '';

/** Canonical 46 cuts matching UNIT02-TUNING-PACK.md §1.4A & htp_46cuts_readonly.rs */
export const HTP_46_CUTS = [
  // 노래1 (7)
  ['htp_s1_c10', 'singer1', 'yaw-9c0ad99a-bdce-42a4-808f-b3a0b39fe85f-9rl9KU/review.mp4'],
  ['htp_s1_c11', 'singer1', 'yaw-e5a7a36b-a097-4046-8c59-3de55552eace-JnaXz2/review.mp4'],
  ['htp_s1_c12', 'singer1', 'yaw-6cb142e3-2b4d-4d69-b594-faa449e79a1f-mxb6jT/review.mp4'],
  ['htp_s1_c13', 'singer1', 'yaw-010d0fa7-cec5-4f7e-8588-738e86979b01-92wLlg/review.mp4'],
  ['htp_s1_c14', 'singer1', 'yaw-4febbda6-9881-49d3-aacc-97dd1370690f-ZkhZts/review.mp4'],
  ['htp_s1_c15', 'singer1', 'yaw-4a7764fe-8c56-4a42-a1f9-5433e3049cc3-eOdq78/review.mp4'],
  ['htp_s1_c16', 'singer1', 'yaw-6280c220-020e-45a8-aa5c-236541727160-4jkaMP/review.mp4'],
  // 노래2 (7)
  ['htp_s2_c10', 'singer2', 'yaw-ba6a05c6-bf72-459a-b29e-ec9f438ea696-qxlPck/review.mp4'],
  ['htp_s2_c11', 'singer2', 'yaw-104ff5d4-f107-47f3-b34b-6f4f1dfaf4f0-3mq6Sk/review.mp4'],
  ['htp_s2_c12', 'singer2', 'yaw-e0e788fc-2453-479e-90ee-f2721246cc35-Mg08Am/review.mp4'],
  ['htp_s2_c13', 'singer2', 'yaw-fd18a67a-2b7c-4243-bd38-e02fd2174997-RMHQMH/review.mp4'],
  ['htp_s2_c14', 'singer2', 'yaw-0f667c26-5f51-4616-926d-054ba61fcaa8-rGQoLx/review.mp4'],
  ['htp_s2_c15', 'singer2', 'yaw-8a7726e0-4f6e-4dbc-9f0e-809c0d8218d6-6P1bi8/review.mp4'],
  ['htp_s2_c16', 'singer2', 'yaw-c3907847-f1c5-4468-bc9e-2a378c62ba44-WfEqvz/review.mp4'],
  // 댄스1 (8)
  ['htp_d1_c09', 'dance', 'yaw-b891c7f7-8865-402a-a62f-4e9ccf6fa40f-98vs8Z/review.mp4'],
  ['htp_d1_c10', 'dance', 'yaw-8aadba69-45f9-4852-9a26-ff545927191f-vRlh8H/review.mp4'],
  ['htp_d1_c11', 'dance', 'yaw-cf06e09d-a492-4c23-8c14-687fd57eaf8b-ti2xu7/review.mp4'],
  ['htp_d1_c12', 'dance', 'yaw-47384b28-fc15-4f89-b9bb-1ac2d5bbd376-816BNh/review.mp4'],
  ['htp_d1_c13', 'dance', 'yaw-c8de5cfb-5222-4366-b420-9d372e7d3709-bWnwFO/review.mp4'],
  ['htp_d1_c14', 'dance', 'yaw-1895a80b-1ccc-4f73-9fbc-10829b78e976-UxZMXn/review.mp4'],
  ['htp_d1_c15', 'dance', 'yaw-867c2b15-dee0-426e-a77c-8c255aacdc20-TswPxJ/review.mp4'],
  ['htp_d1_c16', 'dance', 'yaw-dcdd2a1a-55e1-49ad-af95-70502e1f6696-f4RR8R/review.mp4'],
  // 댄스2 (8)
  ['htp_d2_c09', 'dance', 'yaw-08c09d05-ad72-43c2-b523-f61db4bd7bb2-9mMHRB/review.mp4'],
  ['htp_d2_c10', 'dance', 'yaw-bddf536a-ee02-437d-9545-d30eb97004a7-kvL0uk/review.mp4'],
  ['htp_d2_c11', 'dance', 'yaw-dc6a128b-1a4b-4b3e-88be-d7871eda30f2-0J3wZc/review.mp4'],
  ['htp_d2_c12', 'dance', 'yaw-45e4f8b5-afc6-49a4-8787-a96eb570d90f-Y0APAO/review.mp4'],
  ['htp_d2_c13', 'dance', 'yaw-25a30145-1e2b-4163-bec1-f43bf9df9997-BlToFn/review.mp4'],
  ['htp_d2_c14', 'dance', 'yaw-b9ed3fd0-8592-48c4-987b-8bc91711a20a-63w2EH/review.mp4'],
  ['htp_d2_c15', 'dance', 'yaw-48779cb9-6471-4dff-a781-8054a2adbec1-xBxaGu/review.mp4'],
  ['htp_d2_c16', 'dance', 'yaw-0400d2d3-f990-4dd2-bb8f-2308ef910f6e-wfTSpi/review.mp4'],
  // 드라마1 (8)
  ['htp_dr1_c09', 'drama', 'yaw-2d7015db-cb18-43c2-a63a-3dc39cb81919-517MVv/review.mp4'],
  ['htp_dr1_c10', 'drama', 'yaw-b3ef32d0-01bc-4e6c-9f7c-53519c70f59f-NAxfne/review.mp4'],
  ['htp_dr1_c11', 'drama', 'yaw-f46b76ee-8999-4c9f-87a6-c4b1e6678fea-8katkG/review.mp4'],
  ['htp_dr1_c12', 'drama', 'yaw-884f200b-53dd-4cd5-8b7d-a27d36444dae-WBLFD0/review.mp4'],
  ['htp_dr1_c13', 'drama', 'yaw-9015ac91-440b-447e-bad5-49f1072c429c-l3Gmak/review.mp4'],
  ['htp_dr1_c14', 'drama', 'yaw-e1c45fc1-7d2d-4e78-ae13-c849a8b4d985-a9Hlxw/review.mp4'],
  ['htp_dr1_c15', 'drama', 'yaw-78a5c6b6-c0c7-4ca0-8dd3-914a4112307b-tPdi1c/review.mp4'],
  ['htp_dr1_c16', 'drama', 'yaw-1919c180-4e60-4f49-a532-f45a0aa6ffd2-lAu7aa/review.mp4'],
  // 댄스3 sel=1 (8)
  ['htp_d3_c09', 'dance', 'yaw-88b66d29-b24e-48b1-aef3-a8d1651ef4f8-nyPFdd/review.mp4'],
  ['htp_d3_c10', 'dance', 'yaw-f0805183-998d-48ae-963e-f306e4b98e77-ORMdx9/review.mp4'],
  ['htp_d3_c11', 'dance', 'yaw-e103ad5b-c5a6-4be8-9486-7db8abf208cf-YmsWNE/review.mp4'],
  ['htp_d3_c12', 'dance', 'yaw-6d7765eb-726d-422a-8477-fae57722dc10-htJKwq/review.mp4'],
  ['htp_d3_c13', 'dance', 'yaw-b8010938-f06f-495a-a0b4-4cbecbd1e755-Wg6a5X/review.mp4'],
  ['htp_d3_c14', 'dance', 'yaw-4fa489f3-d170-4b24-9cd5-e073c62138fb-0e3tHF/review.mp4'],
  ['htp_d3_c15', 'dance', 'yaw-18571a3e-af05-4403-94c4-9fece0056ae0-PFdFJU/review.mp4'],
  ['htp_d3_c16', 'dance', 'yaw-0e107c47-add7-484a-b6c2-5caac248812d-OzC0Zq/review.mp4'],
];

export const HTP_AUDIO_FILES = [
  ['original_30s', 'htp_master_audio', 'master_audio', 'audio/original_30s.wav'],
  ['vocal_30s', 'htp_vocal_guide', 'vocal_guide', 'audio/vocal_30s.wav'],
  ['mr_30s', 'htp_mr_guide', 'mr_guide', 'audio/mr_30s.wav'],
];

export const HTP_ISOLATED_FILES = [
  [
    'quarantine_raw_c10',
    'htp_unusable_raw',
    'singer1',
    'unusable_quarantined',
    'unaligned_raw',
    'quarantine_ref/S1-C10_H3_INT8_원본_v001.mp4',
    'results/raw/S1-C10_H3_INT8_원본_v001.mp4',
  ],
  [
    'blind_ref_30s',
    'htp_blind_ref',
    'other',
    'reference_isolated',
    null,
    'quarantine_ref/baseline_finished_30s_1344x768_BLIND_ONLY.mp4',
    null,
  ],
];

function sha256FileReadonly(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(1024 * 1024);
    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function parseFlag(args, name, fallback = null) {
  const idx = args.indexOf(name);
  if (idx >= 0 && idx + 1 < args.length) return args[idx + 1];
  return fallback;
}

export function collectOriginalsManifestList() {
  const entries = [];
  for (const [id, _role, relSrc] of HTP_46_CUTS) {
    entries.push({ auditId: id, assetId: id, absPath: path.join(DEFAULT_SOURCE_ROOT, relSrc), copyRel: `videos/${id}.mp4` });
  }
  for (const [auditId, assetId, _role, copyRel] of HTP_AUDIO_FILES) {
    const baseName = path.basename(copyRel);
    entries.push({ auditId, assetId, absPath: path.join(DEFAULT_AUDIO_DIR, baseName), copyRel });
  }
  for (const [auditId, assetId, _role, _status, _qr, copyRel, srcRel] of HTP_ISOLATED_FILES) {
    const absPath = srcRel ? path.join(DEFAULT_SOURCE_ROOT, srcRel) : DEFAULT_REF_MP4;
    entries.push({ auditId, assetId, absPath, copyRel });
  }
  return entries;
}

export function buildIngestManifestJson(copyRoot) {
  const entries = [];
  for (const [id, role] of HTP_46_CUTS) {
    entries.push({
      asset_id: id,
      rel_path: `videos/${id}.mp4`,
      media_kind: 'video',
      role,
      sub_role: null,
      source_part_id: null,
      pool_status: 'active_valid',
      quarantine_reason: null,
      rights_note: 'htp_approved_readonly_copy',
    });
  }
  for (const [_auditId, assetId, role, copyRel] of HTP_AUDIO_FILES) {
    entries.push({
      asset_id: assetId,
      rel_path: copyRel,
      media_kind: 'audio',
      role,
      sub_role: null,
      source_part_id: null,
      pool_status: 'active_valid',
      quarantine_reason: null,
      rights_note: 'htp_approved_readonly_copy',
    });
  }
  for (const [_auditId, assetId, role, poolStatus, qReason, copyRel] of HTP_ISOLATED_FILES) {
    entries.push({
      asset_id: assetId,
      rel_path: copyRel,
      media_kind: 'video',
      role,
      sub_role: null,
      source_part_id: null,
      pool_status: poolStatus,
      quarantine_reason: qReason,
      rights_note: poolStatus === 'reference_isolated' ? 'htp_reference_isolated' : 'htp_quarantine_ref',
    });
  }
  return {
    project_id: 'htp-chorus-u08',
    media_root: copyRoot,
    sequence: {
      sequence_id: 'seq_htp_chorus_30s',
      name: 'Hold That Pose Chorus 30s 24fps (905/24)',
      kind: 'mv',
      width: 1344,
      height: 768,
      aspect_ratio: '7:4',
      fps: { num: 24, den: 1 },
      audio_sample_rate: 48000,
      color_space: 'bt709',
      target_duration: { num: 720, rate_den: 1, timebase: 24 },
      origin_binding: {
        source_video_origin: { num: 905, rate_den: 1, timebase: 24 },
        source_audio_origin_sample: 1810000,
        source_pts_origin: { num: 905, rate_den: 1, timebase: 24 },
        legacy_display_start_sec: null,
        rounding_residual_vs_legacy: null,
        pts_conversion_mode: 'origin_once_rational',
      },
      template_version: 'u08_htp_chorus_v0',
      output_policy: {
        allowed_audio_roles: ['master_audio'],
        embedded_audio_allowed: false,
      },
    },
    entries,
  };
}

function requireHtpSourceEnv() {
  const missing = [
    ['MONTACUT_HTP_SOURCE_ROOT', DEFAULT_SOURCE_ROOT],
    ['MONTACUT_HTP_AUDIO_DIR', DEFAULT_AUDIO_DIR],
    ['MONTACUT_HTP_REF_MP4', DEFAULT_REF_MP4],
  ]
    .filter(([, value]) => !value)
    .map(([name]) => name);
  if (missing.length > 0) {
    throw new Error(`Missing required environment variable(s): ${missing.join(', ')}`);
  }
}

function cmdAuditMac1(args) {
  requireHtpSourceEnv();
  const outPath = parseFlag(args, '--out');
  const baselinePath = parseFlag(args, '--baseline', DEFAULT_BASELINE_SHA);
  const verify = args.includes('--verify') || !outPath;
  const list = collectOriginalsManifestList();
  const lines = [];
  for (const item of list) {
    if (!fs.existsSync(item.absPath)) {
      throw new Error(`Original file missing on Mac1: ${item.absPath}`);
    }
    const sha = sha256FileReadonly(item.absPath);
    lines.push(`${sha}  ${item.auditId}  ${item.absPath}`);
  }
  const content = `${lines.join('\n')}\n`;
  if (outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, content, 'utf8');
  } else {
    process.stdout.write(content);
  }
  if (verify && baselinePath && fs.existsSync(baselinePath)) {
    const baseLines = fs.readFileSync(baselinePath, 'utf8').trim().split('\n');
    if (baseLines.length !== lines.length) {
      throw new Error(`SHA-256 line count mismatch: expected ${baseLines.length}, got ${lines.length}`);
    }
    let diffs = 0;
    for (let i = 0; i < lines.length; i += 1) {
      if (baseLines[i] !== lines[i]) {
        diffs += 1;
        console.error(`DIFF line ${i + 1}:\n  expected: ${baseLines[i]}\n  actual:   ${lines[i]}`);
      }
    }
    if (diffs > 0) {
      throw new Error(`ORIGINALS SHA-256 MISMATCH: ${diffs} file(s) changed`);
    }
    console.error(`[stage_htp] audit-mac1 PASS: 51/51 files exact match vs ${baselinePath}`);
  }
}

function cmdAuditCopy(args) {
  const copyRoot = parseFlag(args, '--copy-root');
  if (!copyRoot) throw new Error('--copy-root is required');
  const outPath = parseFlag(args, '--out');
  const list = collectOriginalsManifestList();
  const lines = [];
  for (const item of list) {
    const p = path.join(copyRoot, item.copyRel);
    if (!fs.existsSync(p)) {
      throw new Error(`Staged copy file missing: ${p}`);
    }
    const sha = sha256FileReadonly(p);
    lines.push(`${sha}  ${item.auditId}  ${item.copyRel}`);
  }
  const content = `${lines.join('\n')}\n`;
  if (outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, content, 'utf8');
  } else {
    process.stdout.write(content);
  }
  console.error(`[stage_htp] audit-copy PASS: ${lines.length}/51 files hashed in ${copyRoot}`);
}

function cmdVerifyDiff(args) {
  const [beforePath, afterPath] = args;
  if (!beforePath || !afterPath) {
    throw new Error('Usage: verify-diff <before.sha256> <after.sha256>');
  }
  const a = fs.readFileSync(beforePath, 'utf8').trim().split('\n');
  const b = fs.readFileSync(afterPath, 'utf8').trim().split('\n');
  if (a.length !== b.length || a.length !== 51) {
    throw new Error(`Line count mismatch: before=${a.length}, after=${b.length} (expected 51)`);
  }
  let diffs = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      diffs += 1;
      console.error(`DIFF #${i + 1}:\n  before: ${a[i]}\n  after:  ${b[i]}`);
    }
  }
  if (diffs > 0) {
    throw new Error(`SHA-256 verify-diff FAILED (${diffs} diff(s))`);
  }
  console.log(`VERIFY_DIFF PASS: 51/51 files unchanged (diff=0)`);
}

function cmdStageCopy(args) {
  requireHtpSourceEnv();
  const copyRoot = parseFlag(args, '--copy-root');
  if (!copyRoot) throw new Error('--copy-root is required');
  fs.mkdirSync(copyRoot, { recursive: true });
  const list = collectOriginalsManifestList();
  const auditLines = [];
  for (const item of list) {
    if (!fs.existsSync(item.absPath)) {
      throw new Error(`Source file missing: ${item.absPath}`);
    }
    const dst = path.join(copyRoot, item.copyRel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    if (fs.existsSync(dst)) {
      fs.chmodSync(dst, 0o644);
    }
    fs.copyFileSync(item.absPath, dst);
    fs.chmodSync(dst, 0o444);
    const srcSha = sha256FileReadonly(item.absPath);
    const dstSha = sha256FileReadonly(dst);
    if (srcSha !== dstSha) {
      throw new Error(`Copy checksum mismatch for ${item.auditId}`);
    }
    auditLines.push(`${dstSha}  ${item.auditId}  ${item.copyRel}`);
  }
  const manifest = buildIngestManifestJson(copyRoot);
  fs.writeFileSync(
    path.join(copyRoot, 'htp_ingest_manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  );
  fs.writeFileSync(path.join(copyRoot, 'htp_copy_before.sha256'), `${auditLines.join('\n')}\n`, 'utf8');
  console.log(`[stage_htp] staged 51/51 chmod 444 files in ${copyRoot}`);
}

function probeVideoFrames(filePath) {
  const out = execFileSync(
    'ffprobe',
    ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=nb_frames', '-of', 'default=nw=1:nk=1', filePath],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trim();
  const n = Number.parseInt(out, 10);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error(`Unable to determine nb_frames for ${filePath} (got '${out}')`);
  }
  return n;
}

function cmdInitProject(args) {
  const copyRoot = parseFlag(args, '--copy-root');
  if (!copyRoot) throw new Error('--copy-root is required');
  const outFile = parseFlag(args, '--out', path.join(copyRoot, 'htp_chorus_init.project.json'));

  const manifest = buildIngestManifestJson(copyRoot);
  fs.writeFileSync(
    path.join(copyRoot, 'htp_ingest_manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  );

  // Build assets list with live SHA-256 + probed duration so Montacut IR & pre-render gate accept directly.
  const assets = [];
  for (const entry of manifest.entries) {
    const abs = path.join(copyRoot, entry.rel_path);
    if (!fs.existsSync(abs)) {
      throw new Error(`Missing staged asset: ${abs}`);
    }
    const sha = sha256FileReadonly(abs);
    const isAudio = entry.media_kind === 'audio';
    const durNum = isAudio ? 1440000 : probeVideoFrames(abs);
    const tb = isAudio ? 48000 : 24;
    assets.push({
      asset_id: entry.asset_id,
      rel_path: entry.rel_path,
      content_sha256: sha,
      media_kind: entry.media_kind,
      role: entry.role,
      sub_role: entry.sub_role,
      source_part_id: entry.source_part_id,
      pool_status: entry.pool_status,
      quarantine_reason: entry.quarantine_reason,
      stream_timebase: tb,
      source_start: { num: 0, rate_den: 1, timebase: tb },
      duration: { num: durNum, rate_den: 1, timebase: tb },
      embedded_audio_present: !isAudio,
      proxy_map_ref: null,
      vfr_pts_map: null,
      status: 'online',
      rights_note: entry.rights_note,
    });
  }

  const f = (n) => ({ num: n, rate_den: 1, timebase: 24 });
  const fr = (a, b) => ({ start: f(a), end: f(b) });
  const sr = (a, b) => ({
    start: { num: a, rate_den: 1, timebase: 48000 },
    end: { num: b, rate_den: 1, timebase: 48000 },
  });
  const mkClip = (clipId, trackId, assetId, roleHint, srcRange, tlRange, muted) => ({
    clip_id: clipId,
    track_id: trackId,
    asset_id: assetId,
    role_hint: roleHint,
    sub_role_hint: null,
    src_range: srcRange,
    tl_range: tlRange,
    speed: { num: 1, den: 1 },
    speed_approved: true,
    freeze_pad_frames: 0,
    freeze_pad_approved: false,
    transform: {
      x_micro: 0,
      y_micro: 0,
      scale_x_micro: 1000000,
      scale_y_micro: 1000000,
      crop: { top_micro: 0, right_micro: 0, bottom_micro: 0, left_micro: 0 },
      opacity_micro: 1000000,
      keyframes: [],
    },
    audio_link: {
      linked_audio_clip_id: null,
      gain_milli_db: 0,
      muted,
      l_cut_offset: f(0),
      audio_tail_range: null,
    },
    sync_parent: { parent_clip_id: null, offset: f(0) },
    transition_in: null,
    transition_out: null,
    speed_ramp: null,
    origin: { created_by: 'human', created_at_rev: 1, split_from_clip_id: null },
  });

  const beatSpecs = [
    ['B01', 0, 'part_boundary', true],
    ['B02', 64, 'downbeat_grid', true],
    ['B03', 120, 'choreo_cue', false],
    ['B04', 173, 'part_boundary', true],
    ['B05', 240, 'choreo_cue', false],
    ['B06', 299, 'part_boundary', true],
    ['B07', 360, 'choreo_cue', false],
    ['B08', 432, 'part_boundary', true],
    ['B09', 480, 'downbeat_grid', true],
    ['B10', 530, 'part_boundary', true],
    ['B11', 600, 'choreo_cue', false],
    ['B12', 650, 'part_boundary', true],
  ];

  const anchorSpecs = [
    ['A01', 'htp_s1_c10', 24, 24, 'Hold'],
    ['A02', 'htp_s1_c11', 12, 76, 'That'],
    ['A03', 'htp_s1_c11', 40, 104, 'Pose'],
    ['A04', 'htp_s2_c13', 18, 317, 'Turn'],
    ['A05', 'htp_s2_c13', 60, 359, 'Up'],
    ['A06', 'htp_s2_c13', 102, 401, 'Now'],
    ['A07', 'htp_s1_c14', 16, 448, 'Keep'],
    ['A08', 'htp_s1_c14', 48, 480, 'On'],
    ['A09', 'htp_s1_c14', 74, 506, 'Shining'],
    ['A10', 'htp_s1_c16', 12, 662, 'Pose!'],
  ];

  const project = {
    schema_version: 'montacut-ir/0.2.1',
    project_id: 'htp-chorus-u08',
    current_rev: 1,
    audit_seq: 1,
    active_branch_id: null,
    assets,
    segment_tags: [],
    timeline: {
      sequence: manifest.sequence,
      tracks: [
        { track_id: 'trk_v1', kind: 'video_primary', order: 0, magnetic_mode: false, muted: false, export_enabled: true },
        { track_id: 'trk_a_master', kind: 'audio_master', order: 1, magnetic_mode: false, muted: false, export_enabled: true },
        { track_id: 'trk_a_vocal_guide', kind: 'audio_vocal_guide', order: 2, magnetic_mode: false, muted: true, export_enabled: false },
        { track_id: 'trk_a_mr_guide', kind: 'audio_mr_guide', order: 3, magnetic_mode: false, muted: true, export_enabled: false },
      ],
      clips: [
        mkClip('clp_htp_master', 'trk_a_master', 'htp_master_audio', 'master_audio', sr(0, 1440000), fr(0, 720), false),
        mkClip('clp_htp_vocal', 'trk_a_vocal_guide', 'htp_vocal_guide', 'vocal_guide', sr(0, 1440000), fr(0, 720), false),
        mkClip('clp_htp_mr', 'trk_a_mr_guide', 'htp_mr_guide', 'mr_guide', sr(0, 1440000), fr(0, 720), false),
        mkClip('clp_v0_01', 'trk_v1', 'htp_s1_c10', 'singer1', fr(0, 64), fr(0, 64), true),
        mkClip('clp_v0_02', 'trk_v1', 'htp_s1_c11', 'singer1', fr(0, 89), fr(64, 153), true),
        mkClip('clp_v0_03', 'trk_v1', 'htp_d1_c11', 'dance', fr(0, 20), fr(153, 173), true),
        mkClip('clp_v0_04', 'trk_v1', 'htp_dr1_c12', 'drama', fr(0, 126), fr(173, 299), true),
        mkClip('clp_v0_05', 'trk_v1', 'htp_s2_c13', 'singer2', fr(0, 133), fr(299, 432), true),
        mkClip('clp_v0_06', 'trk_v1', 'htp_s1_c14', 'singer1', fr(0, 98), fr(432, 530), true),
        mkClip('clp_v0_07', 'trk_v1', 'htp_d3_c15', 'dance', fr(0, 120), fr(530, 650), true),
        mkClip('clp_v0_08', 'trk_v1', 'htp_d1_c16', 'dance', fr(0, 35), fr(650, 685), true),
        mkClip('clp_v0_09', 'trk_v1', 'htp_d2_c16', 'dance', fr(0, 35), fr(685, 720), true),
      ],
      subtitles: [],
      markers: {
        beat_grid_status: 'PARTIAL_CUES_ONLY',
        beats: beatSpecs.map(([beat_id, frame, kind, is_downbeat], idx) => ({
          beat_id,
          kind,
          time: f(frame),
          bar_index: Math.floor(idx / 2) + 1,
          beat_in_bar: (idx % 2) + 1,
          is_downbeat,
          cut_intent: true,
          source: 'document_cue',
          human_verified: false,
        })),
        song_sections: [],
        vocal_sync_anchors: anchorSpecs.map(([anchor_id, asset_id, src_f, song_f, lyric]) => ({
          anchor_id,
          asset_id,
          src_time: f(src_f),
          song_time: f(song_f),
          phoneme_or_lyric: lyric,
          quality_tolerance_frames: 2,
          verified_by: 'auto',
          verification_note: 'u08_init_unverified',
        })),
        dialogue_segments: [],
        dialogue_pauses: [],
        reversal_points: [],
      },
    },
    lock_table: [
      {
        lock_id: 'lock_u08_opening_hard',
        lock_code: 'LOCK-01',
        lock_type: 'TIME_CONTENT_ABSOLUTE',
        strength: 'HARD_LOCK',
        scope: {
          track_ids: ['trk_v1'],
          clip_ids: ['clp_v0_01', 'clp_v0_02'],
          tl_range: fr(0, 153),
          edge_times: [f(0), f(64), f(153)],
        },
        constraints: {
          sync_policy: null,
          anchor_ids: ['A01', 'A02', 'A03'],
          tolerance_frames: 0,
          allow_speed_change: false,
          allow_ripple_shift: false,
          guard_adjacent_transition: false,
          guard_audio_overlap: false,
          guard_speed_ramp: false,
          preserve_clip_id: true,
          relative_anchor: null,
        },
        created_at_rev: 1,
        created_by: 'u08_init',
        reason: 'LOCK-01 chorus opening hard lock [0, 153)f',
      },
    ],
    cumulative_protected_set: {
      as_of_rev: 1,
      protected_lock_id_set: [],
      entries: [],
    },
  };

  fs.writeFileSync(outFile, `${JSON.stringify(project, null, 2)}\n`, 'utf8');
  console.log(`[stage_htp] wrote ${outFile} (51 assets, magnetic_mode=false, origin=905/24)`);
}

function main() {
  const [, , cmd, ...rest] = process.argv;
  if (!cmd) {
    console.error('Usage: stage_htp.mjs <audit-mac1|stage-copy|audit-copy|verify-diff|init-project> ...');
    process.exit(2);
  }
  if (cmd === 'audit-mac1') cmdAuditMac1(rest);
  else if (cmd === 'stage-copy') cmdStageCopy(rest);
  else if (cmd === 'audit-copy') cmdAuditCopy(rest);
  else if (cmd === 'verify-diff') cmdVerifyDiff(rest);
  else if (cmd === 'init-project') cmdInitProject(rest);
  else {
    console.error(`Unknown subcommand: ${cmd}`);
    process.exit(2);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
