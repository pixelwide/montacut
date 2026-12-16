#!/usr/bin/env node
/**
 * U13-P5 Level 3 physical-machine matrix collector.
 *
 * Aggregates the 7 configurations from DEV-U13-SPEC-NEON §4.3 into JSON.
 * Only the row matching the current execution machine is marked `MEASURED`;
 * every other row is recorded as `UNVERIFIED (NO_PHYSICAL_DEVICE)`.
 * Throughput multipliers stay `UNVERIFIED` until physical U13-H2 runs.
 *
 * No hostname, username, IP address, serial number, or home path is collected.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const LEVEL3_CONFIGURATIONS = [
  {
    id: 'L3-MAC-ARM',
    os_arch: 'macOS ARM64 (mac2-muse)',
    cpu_gpu: 'Apple Silicon 단일 SoC',
    gui_ime: 'WKWebView + CAMetalLayer + 2벌식',
    hw_codec: 'h264_videotoolbox + SW libx264',
    workload: 'U12a/b 기준선 실측',
    provisional_target: null,
  },
  {
    id: 'L3-MAC-X64',
    os_arch: 'macOS x86_64 (Intel)',
    cpu_gpu: 'Intel CPU + AMD/Intel GPU',
    gui_ime: 'WKWebView + Metal',
    hw_codec: 'VideoToolbox / SW',
    workload: '500컷 대조',
    provisional_target: null,
  },
  {
    id: 'L3-WIN-NV',
    os_arch: 'Windows 11 x64',
    cpu_gpu: 'x86_64 + NVIDIA GPU',
    gui_ime: 'WebView2 + MS-IME 2벌식',
    hw_codec: 'h264_nvenc + SW',
    workload: '500컷 + 100회 복구',
    provisional_target: null,
  },
  {
    id: 'L3-WIN-IA',
    os_arch: 'Windows 11 x64',
    cpu_gpu: 'x86_64 + Intel/AMD GPU',
    gui_ime: 'WebView2 + MS-IME 2벌식',
    hw_codec: 'h264_qsv / h264_amf + SW',
    workload: '500컷 + 100회 복구',
    provisional_target: null,
  },
  {
    id: 'L3-LNX-NV',
    os_arch: 'Linux x64 (Ubuntu LTS)',
    cpu_gpu: 'x86_64 + NVIDIA / VAAPI',
    gui_ime: 'WebKitGTK + IBus/Fcitx5',
    hw_codec: 'h264_nvenc / h264_vaapi + SW',
    workload: '500컷 + 100회 복구',
    provisional_target: null,
  },
  {
    id: 'L3-MULTI-GPU',
    os_arch: 'Win/Linux 멀티 GPU',
    cpu_gpu: '1CPU + 2+ GPU',
    gui_ime: '헤드리스/GUI',
    hw_codec: 'GPU 1장 vs 2장+ 대조',
    workload: '잠정 1.5x + 편집 p95<=50ms',
    provisional_target: '1.5x (UNVERIFIED)',
  },
  {
    id: 'L3-MULTI-CPU',
    os_arch: 'Win/Linux 멀티 소켓',
    cpu_gpu: '2+ CPU 소켓 (NUMA)',
    gui_ime: '헤드리스/GUI',
    hw_codec: 'SW/프록시/파형 대조',
    workload: '잠정 1.4x + 편집 p95<=50ms',
    provisional_target: '1.4x (UNVERIFIED)',
  },
];

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(SCRIPT_DIR, '..', '..');

export function parseArgs(argv) {
  const args = argv.slice(2);
  const opts = {
    machineTag: 'unknown',
    outDir: path.resolve(DEFAULT_ROOT, 'dist', 'u13-p5'),
    help: false,
  };
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--machine-tag' && i + 1 < args.length) opts.machineTag = args[++i];
    else if (a === '--out-dir' && i + 1 < args.length) opts.outDir = path.resolve(args[++i]);
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown or incomplete argument: ${a}`);
  }
  return opts;
}

export function resolveMatchedConfigurationId({
  platform = process.platform,
  arch = process.arch,
  machineTag = '',
} = {}) {
  const tag = String(machineTag ?? '').toLowerCase();

  if (platform === 'darwin') {
    if (arch === 'arm64') return 'L3-MAC-ARM';
    if (arch === 'x64') return 'L3-MAC-X64';
    return null;
  }

  if (platform === 'win32') {
    if (tag.includes('multi-gpu')) return 'L3-MULTI-GPU';
    if (tag.includes('multi-cpu')) return 'L3-MULTI-CPU';
    if (
      tag.includes('nvidia') ||
      tag.includes('win-nv') ||
      tag.includes('nv')
    ) {
      return 'L3-WIN-NV';
    }
    if (
      tag.includes('win-ia') ||
      tag.includes('intel') ||
      tag.includes('amd') ||
      tag.includes('qsv') ||
      tag.includes('amf')
    ) {
      return 'L3-WIN-IA';
    }
    return null;
  }

  if (platform === 'linux') {
    if (tag.includes('multi-gpu')) return 'L3-MULTI-GPU';
    if (tag.includes('multi-cpu')) return 'L3-MULTI-CPU';
    if (arch === 'x64') return 'L3-LNX-NV';
    return null;
  }

  return null;
}

function roundGb(bytes) {
  return Math.round((bytes / 1024 ** 3) * 100) / 100;
}

export function buildLevel3MatrixReport(options = {}) {
  const {
    machineTag = 'unknown',
    platform = process.platform,
    arch = process.arch,
    logicalCpuCores = os.cpus().length,
    memoryGb = roundGb(os.totalmem()),
    generatedAt = new Date().toISOString(),
  } = options;

  const matchedId = resolveMatchedConfigurationId({ platform, arch, machineTag });
  const configurations = LEVEL3_CONFIGURATIONS.map((config) => {
    const matched = config.id === matchedId;
    return {
      ...config,
      status: matched ? 'MEASURED' : 'UNVERIFIED',
      status_label: matched ? 'MEASURED' : 'UNVERIFIED (NO_PHYSICAL_DEVICE)',
      reason: matched ? null : 'NO_PHYSICAL_DEVICE',
      measured_on_this_machine: matched,
      throughput_multiplier: null,
      throughput_status: 'UNVERIFIED',
    };
  });

  return {
    schema: 'montacut.u13.level3-matrix.v1',
    generated_at: generatedAt,
    machine: {
      tag: machineTag,
      os: platform,
      arch,
      logical_cpu_cores: logicalCpuCores,
      memory_gb: memoryGb,
      pii_collected: false,
    },
    matched_configuration_id: matchedId,
    measured_count: matchedId ? 1 : 0,
    unverified_count: configurations.filter((c) => !c.measured_on_this_machine).length,
    throughput_multipliers_status: 'UNVERIFIED_UNTIL_U13_H2',
    note:
      'Only the row matching this execution machine is MEASURED; all other rows are UNVERIFIED (NO_PHYSICAL_DEVICE). Throughput multipliers are not recorded until U13-H2 physical runs.',
    configurations,
  };
}

export function writeReport(report, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'level3-matrix.json');
  fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return outPath;
}

export function main(argv = process.argv) {
  const opts = parseArgs(argv);
  if (opts.help) {
    console.log(
      'Usage: node scripts/u13/collect_level3_matrix.mjs --machine-tag <tag> --out-dir <dir>',
    );
    return 0;
  }
  const report = buildLevel3MatrixReport({ machineTag: opts.machineTag });
  const outPath = writeReport(report, opts.outDir);
  console.log(
    `LEVEL3_MATRIX written=${outPath} matched=${report.matched_configuration_id ?? 'NONE'} measured=${report.measured_count} unverified=${report.unverified_count}`,
  );
  for (const config of report.configurations) {
    console.log(`  ${config.id}: ${config.status_label}`);
  }
  return 0;
}

const isEntryPoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntryPoint) {
  try {
    process.exitCode = main(process.argv);
  } catch (err) {
    console.error(`collect_level3_matrix error: ${err.message ?? err}`);
    process.exitCode = 1;
  }
}
