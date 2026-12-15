#!/usr/bin/env node
/**
 * DEV-U08 Automation Orchestrator (runs on Mac 2 / build target, with watchdogs & non-PII machine profile).
 *
 * Subcommands (or --run <subcommand>):
 *   prepare | e2e | render | verify | manual | summarize | all
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '../..');

function parseArgs(argv) {
  const args = argv.slice(2);
  let subcmd = 'all';
  let positionalConsumed = false;
  const opts = {
    copyRoot: process.env.MONTACUT_U08_COPY || '',
    cacheDir:
      process.env.MONTACUT_RUNTIME_CACHE ||
      '/Volumes/montacut-vol/cache/montacut-runtime-cache',
    u05Cache:
      process.env.MONTACUT_U05_CACHE ||
      '/Volumes/montacut-vol/cache/montacut-runtime-cache/u05',
    outDir: process.env.MONTACUT_U08_OUT || '',
    desktopBin: process.env.MONTACUT_DESKTOP_BIN || '',
    watchdogSecs: Number.parseInt(process.env.MONTACUT_WATCHDOG_SECS || '1500', 10),
    gui: false,
  };

  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--run' && i + 1 < args.length) {
      subcmd = args[++i];
    } else if (a === '--copy-root' && i + 1 < args.length) {
      opts.copyRoot = args[++i];
    } else if (a === '--cache-dir' && i + 1 < args.length) {
      opts.cacheDir = args[++i];
    } else if (a === '--u05-cache' && i + 1 < args.length) {
      opts.u05Cache = args[++i];
    } else if (a === '--out-dir' && i + 1 < args.length) {
      opts.outDir = args[++i];
    } else if (a === '--desktop-bin' && i + 1 < args.length) {
      opts.desktopBin = args[++i];
    } else if (a === '--watchdog-secs' && i + 1 < args.length) {
      opts.watchdogSecs = Number.parseInt(args[++i], 10);
    } else if (a === '--gui') {
      opts.gui = true;
    } else if (!a.startsWith('-') && !positionalConsumed) {
      subcmd = a;
      positionalConsumed = true;
    } else {
      throw new Error(`Unknown/incomplete argument: ${a}`);
    }
  }

  if (!opts.copyRoot) {
    const candidate = path.join(opts.u05Cache, 'htp_copy');
    if (fs.existsSync(candidate)) {
      opts.copyRoot = candidate;
    }
  }
  if (!opts.outDir) {
    opts.outDir = path.join(opts.cacheDir, 'u08');
  }
  return { subcmd, opts };
}

function collectNonPiiMachineProfile() {
  let osVersion = os.release();
  try {
    osVersion = execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim();
  } catch {
    // non-mac fallback
  }
  const cpus = os.cpus();
  return {
    platform: os.platform(),
    arch: os.arch(),
    os_product_version: osVersion,
    cpu_cores: cpus.length,
    cpu_model_class: cpus[0]?.model || 'unknown',
    mem_gb: Math.round(os.totalmem() / (1024 * 1024 * 1024)),
  };
}

function runWithWatchdog(cmd, args, { cwd = REPO_ROOT, env = process.env, timeoutSecs = 900, label = cmd }) {
  console.log(`\n>>> [${label}] ${cmd} ${args.join(' ')}`);
  const res = spawnSync(cmd, args, {
    cwd,
    env,
    stdio: 'inherit',
    timeout: timeoutSecs * 1000,
    killSignal: 'SIGKILL',
  });
  if (res.error) {
    throw new Error(`[${label}] spawn error (watchdog=${timeoutSecs}s): ${res.error.message}`);
  }
  if (res.status !== 0) {
    throw new Error(`[${label}] exited with code ${res.status} (signal=${res.signal || 'none'})`);
  }
}

function resolveDesktopBinary(opts) {
  if (opts.desktopBin && fs.existsSync(opts.desktopBin)) {
    return opts.desktopBin;
  }
  const targetRoot = process.env.CARGO_TARGET_DIR || path.join(REPO_ROOT, 'desktop/target');
  for (const cand of [
    path.join(targetRoot, 'release/montacut_desktop'),
    path.join(targetRoot, 'debug/montacut_desktop'),
  ]) {
    if (fs.existsSync(cand)) {
      return cand;
    }
  }
  return null;
}

function ensureCopyRoot(opts) {
  if (!opts.copyRoot || !fs.existsSync(opts.copyRoot)) {
    throw new Error(
      `copy-root does not exist (${opts.copyRoot || '<unset>'}). Pass --copy-root <dir> pointing to staged HTP copy.`,
    );
  }
}

function doPrepare(opts) {
  ensureCopyRoot(opts);
  fs.mkdirSync(opts.outDir, { recursive: true });
  const stageScript = path.join(SCRIPT_DIR, 'stage_htp.mjs');
  const beforeSha = path.join(opts.outDir, 'htp_copy_before.sha256');
  runWithWatchdog('node', [stageScript, 'audit-copy', '--copy-root', opts.copyRoot, '--out', beforeSha], {
    label: 'u08:audit-copy-before',
    timeoutSecs: Math.min(opts.watchdogSecs, 300),
  });
  runWithWatchdog('node', [stageScript, 'init-project', '--copy-root', opts.copyRoot], {
    label: 'u08:init-project',
    timeoutSecs: Math.min(opts.watchdogSecs, 300),
  });
}

function doE2e(opts) {
  ensureCopyRoot(opts);
  fs.mkdirSync(opts.outDir, { recursive: true });

  // 1. Offline desktop crate tests (including u08_harness, render_host, decoder, audio_out)
  runWithWatchdog(
    'cargo',
    ['test', '--manifest-path', 'desktop/Cargo.toml', '--offline', '--locked'],
    { label: 'u08:desktop-cargo-test', timeoutSecs: opts.watchdogSecs },
  );

  // 2. Build desktop release/debug binary + web assets
  runWithWatchdog('npm', ['run', 'build'], {
    label: 'u08:vite-build',
    timeoutSecs: Math.min(opts.watchdogSecs, 300),
  });
  runWithWatchdog(
    'cargo',
    ['build', '--manifest-path', 'desktop/Cargo.toml', '--offline', '--locked'],
    { label: 'u08:desktop-cargo-build', timeoutSecs: opts.watchdogSecs },
  );

  const bin = resolveDesktopBinary(opts);
  if (!bin) {
    throw new Error('Could not locate built montacut_desktop binary');
  }

  const desktopArgs = [
    '--autorun',
    'u08_chorus_e2e',
    '--u08-htp-copy',
    opts.copyRoot,
    '--media-root',
    opts.copyRoot,
    '--project',
    path.join(opts.copyRoot, 'htp_chorus_init.project.json'),
    '--cache-dir',
    opts.cacheDir,
    '--out-dir',
    opts.outDir,
    '--watchdog-secs',
    String(opts.watchdogSecs),
    '--stall-secs',
    '240',
  ];
  if (!opts.gui) {
    desktopArgs.push('--headless-u08');
  }

  runWithWatchdog(bin, desktopArgs, {
    label: opts.gui ? 'u08:desktop-gui-e2e' : 'u08:desktop-headless-e2e',
    timeoutSecs: opts.watchdogSecs,
  });
}

function doRenderCheck(opts) {
  const repPath = path.join(opts.outDir, 'u08_chorus_e2e_report.json');
  if (!fs.existsSync(repPath)) {
    throw new Error(`Missing ${repPath}; run 'e2e' first`);
  }
  const rep = JSON.parse(fs.readFileSync(repPath, 'utf8'));
  const swOk = Boolean(rep.sw_render?.ok && rep.sw_render?.mp4_bytes_equal && rep.sw_render?.master_pcm_max_abs_diff === 0);
  const hwOk = Boolean(
    rep.hw_render?.ok &&
      rep.hw_render?.decoded_video_framemd5_equal &&
      rep.hw_render?.decoded_audio_pcm_equal &&
      rep.hw_render?.master_pcm_max_abs_diff === 0,
  );
  if (!swOk || !hwOk) {
    throw new Error(`Render verification failed: swOk=${swOk}, hwOk=${hwOk}`);
  }
  console.log(
    `[u08:render] PASS sw_sha=${rep.sw_render.mp4_sha256} hw_frames=${rep.hw_render.nb_frames} offset_sw=${rep.sw_render.preview_vs_output?.max_offset_frames}f offset_hw=${rep.hw_render.preview_vs_output?.max_offset_frames}f`,
  );
}

function doVerify(opts) {
  ensureCopyRoot(opts);
  const stageScript = path.join(SCRIPT_DIR, 'stage_htp.mjs');
  const beforeSha = path.join(opts.outDir, 'htp_copy_before.sha256');
  const afterSha = path.join(opts.outDir, 'htp_copy_after.sha256');
  if (!fs.existsSync(beforeSha)) {
    throw new Error(`Missing ${beforeSha}; run 'prepare' first`);
  }
  runWithWatchdog('node', [stageScript, 'audit-copy', '--copy-root', opts.copyRoot, '--out', afterSha], {
    label: 'u08:audit-copy-after',
    timeoutSecs: Math.min(opts.watchdogSecs, 300),
  });
  runWithWatchdog('node', [stageScript, 'verify-diff', beforeSha, afterSha], {
    label: 'u08:verify-diff',
    timeoutSecs: 60,
  });
  doRenderCheck(opts);
}

function doManual(opts) {
  const sumDir = path.join(opts.outDir, 'summary');
  fs.mkdirSync(sumDir, { recursive: true });
  const items = [
    { id: 'M-01', title: '46컷 풀 인제스트·640px 이하 프록시·서브롤/블라인드 격리·무단 리타임 없음', status: 'PENDING_HUMAN_CHECK' },
    { id: 'M-02', title: '비트/보컬 앵커 립싱크·가창 체감(후렴 30초, A01~A10)', status: 'PENDING_HUMAN_CHECK' },
    { id: 'M-03', title: '2회 수정(V0→V1→V2)·재열기 Undo/Redo 조작감 및 컷 전환 자연스러움', status: 'PENDING_HUMAN_CHECK' },
    { id: 'M-04', title: 'ExportModal 실출력물(SwBitExact/HwDecodeExact) 시청·마스터 오디오 청취', status: 'PENDING_HUMAN_CHECK' },
    { id: 'M-05', title: '전곡 별지(docs/U08-FULL-SONG-LOG.md) Level 2 이관 및 원점/스토리지 확인', status: 'PENDING_HUMAN_CHECK' },
  ];
  const pkg = {
    schema: 'montacut.u08.human_check_package.v1',
    overall_status: 'PENDING_HUMAN_CHECK',
    auto_pass_prohibited: true,
    generated_at_iso: new Date().toISOString(),
    machine_profile: collectNonPiiMachineProfile(),
    items,
  };
  fs.writeFileSync(path.join(sumDir, 'u08_human_check_package.json'), `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
  const md = [
    '# Montacut U08 Human Check Package (`PENDING_HUMAN_CHECK`)',
    '',
    '- overall_status: `PENDING_HUMAN_CHECK`',
    '- Level 1 Scope: Hold That Pose Chorus 30s (46 cuts, 720f @ 24fps, origin 905/24)',
    '- Level 2 Scope (Full Song): `DEFERRED_TO_L2 / NOT_RUN` (`docs/U08-FULL-SONG-LOG.md`)',
    '',
    '| ID | 항목 | 판정 | 메모 |',
    '|---|---|---|---|',
    ...items.map((it) => `| ${it.id} | ${it.title} | PENDING_HUMAN_CHECK | |`),
    '',
  ].join('\n');
  fs.writeFileSync(path.join(sumDir, 'u08_human_check_package.md'), md, 'utf8');
  console.log(`[u08:manual] wrote PENDING_HUMAN_CHECK M-01..M-05 template in ${sumDir}`);
}

function doSummarize(opts) {
  const sumDir = path.join(opts.outDir, 'summary');
  fs.mkdirSync(sumDir, { recursive: true });
  const repPath = path.join(opts.outDir, 'u08_chorus_e2e_report.json');
  const rep = fs.existsSync(repPath) ? JSON.parse(fs.readFileSync(repPath, 'utf8')) : null;
  const profile = collectNonPiiMachineProfile();

  const summary = {
    schema: 'montacut.u08.summary.v1',
    generated_at_iso: new Date().toISOString(),
    machine_profile: profile,
    level1_auto_ok: Boolean(rep?.ok),
    level1_human_status: 'PENDING_HUMAN_CHECK',
    level2_full_song_status: 'DEFERRED_TO_L2 / NOT_RUN',
    a01_originals_diff: rep?.a01_diff_count ?? null,
    a02_proxy_count: rep?.a02_proxy_count ?? null,
    a02_sample_proxy_dims: rep?.a02_sample_proxy_dims ?? null,
    a03_master_wav: rep?.a03_master_wav ?? null,
    a04_magnetic_mode: rep?.edit_and_negatives?.magnetic_mode ?? null,
    a04_origin_audio_sample: rep?.edit_and_negatives?.origin_audio_sample ?? null,
    a05_undo_redo_ok: rep?.edit_and_negatives?.undo_redo_roundtrip_ok ?? null,
    a05_reopen_ok: rep?.edit_and_negatives?.reopen_check?.ok ?? null,
    a06_negative_cases_ok: Array.isArray(rep?.edit_and_negatives?.negative_cases)
      ? rep.edit_and_negatives.negative_cases.every((n) => n.ok)
      : null,
    a07_sw_ok: rep?.sw_render?.ok ?? null,
    a07_hw_ok: rep?.hw_render?.ok ?? null,
    a07_preview_0f_sw: rep?.sw_render?.preview_vs_output?.all_zero_frame_aligned ?? null,
    a07_preview_0f_hw: rep?.hw_render?.preview_vs_output?.all_zero_frame_aligned ?? null,
    a08_human_checks_status: 'PENDING_HUMAN_CHECK',
  };

  fs.writeFileSync(path.join(sumDir, 'u08_summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  const mdLines = [
    '# Montacut DEV-U08 Summary',
    '',
    `- generated_at: ${summary.generated_at_iso}`,
    `- machine: ${profile.platform}/${profile.arch} macOS=${profile.os_product_version} cores=${profile.cpu_cores}`,
    `- level1_auto_ok: \`${summary.level1_auto_ok}\``,
    `- level1_human_status: \`${summary.level1_human_status}\` (M-01~M-05, H-01~H-04)`,
    `- level2_full_song_status: \`${summary.level2_full_song_status}\``,
    '',
    '| Check | Status / Value |',
    '|---|---|',
    `| A-01 Originals SHA diff | ${summary.a01_originals_diff} |`,
    `| A-02 Proxy Register | count=${summary.a02_proxy_count} dims=${JSON.stringify(summary.a02_sample_proxy_dims)} |`,
    `| A-03 Master Audio | ${summary.a03_master_wav} |`,
    `| A-04 Chorus Init | magnetic=${summary.a04_magnetic_mode}, origin_sample=${summary.a04_origin_audio_sample} |`,
    `| A-05 V0->V1->V2 + Reopen | roundtrip=${summary.a05_undo_redo_ok}, reopen=${summary.a05_reopen_ok} |`,
    `| A-06 6 Negative Cases | ${summary.a06_negative_cases_ok} |`,
    `| A-07 Dual Render + 0f | sw=${summary.a07_sw_ok}(0f=${summary.a07_preview_0f_sw}), hw=${summary.a07_hw_ok}(0f=${summary.a07_preview_0f_hw}) |`,
    `| A-08 Human Checks | ${summary.a08_human_checks_status} |`,
    '',
  ].join('\n');
  fs.writeFileSync(path.join(sumDir, 'u08_summary.md'), mdLines, 'utf8');
  console.log(`[u08:summarize] wrote ${path.join(sumDir, 'u08_summary.md')}`);
}

function main() {
  const { subcmd, opts } = parseArgs(process.argv);
  if (subcmd === 'prepare') doPrepare(opts);
  else if (subcmd === 'e2e') doE2e(opts);
  else if (subcmd === 'render') doRenderCheck(opts);
  else if (subcmd === 'verify') doVerify(opts);
  else if (subcmd === 'manual') doManual(opts);
  else if (subcmd === 'summarize') doSummarize(opts);
  else if (subcmd === 'all') {
    doPrepare(opts);
    doE2e(opts);
    doVerify(opts);
    doManual(opts);
    doSummarize(opts);
  } else {
    throw new Error(`Unknown subcommand '${subcmd}' (expected prepare|e2e|render|verify|manual|summarize|all)`);
  }
}

main();
