#!/usr/bin/env node
/**
 * U13-P6 offline rights / SBOM auditor.
 *
 * Reads package.json, package-lock.json, Cargo.toml, Cargo.lock (engine/ and
 * desktop/), optionally local cargo registry Cargo.toml metadata already on
 * disk, probes local `ffmpeg -version` / `ffmpeg -buildconf`, and records
 * system font references. Performs zero network calls.
 *
 * D10 non-decision invariant: `decision_status` is always
 * `OPEN-BOSS_UNDECIDED`; this script never adopts a license or declares a
 * distribution decision.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(SCRIPT_DIR, '..', '..');
export const DECISION_STATUS = 'OPEN-BOSS_UNDECIDED';

export const KNOWN_FONT_CANDIDATES = [
  {
    os: 'macos',
    path: '/System/Library/Fonts/AppleSDGothicNeo.ttc',
    note: 'macOS system font (OS reference only; not redistributable)',
  },
  {
    os: 'windows',
    path: 'C:\\Windows\\Fonts\\malgun.ttf',
    note: 'Windows system font candidate (OS reference only)',
  },
  {
    os: 'windows',
    path: 'C:\\Windows\\Fonts\\malgunbd.ttf',
    note: 'Windows system font candidate (OS reference only)',
  },
  {
    os: 'linux',
    path: '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
    note: 'Linux system font candidate (OS reference only)',
  },
  {
    os: 'linux',
    path: '/usr/share/fonts/truetype/nanum/NanumGothic.ttf',
    note: 'Linux system font candidate (OS reference only)',
  },
  {
    os: 'linux',
    path: '/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc',
    note: 'Linux system font candidate (OS reference only)',
  },
];

export const D10_ITEMS = [
  {
    id: 'D10-1',
    title: '명칭 (`Montacut` 가칭)',
    facts:
      '2026-12-15 1차 DB 조회: KIPRIS(`MONTACUT`·`몬타컷`·`MONTA CUT`) 0건, USPTO(`MONTACUT`) 0건, WIPO Global Brand Database(`MONTACUT`) 0건 (`BOSS-DECISIONS.md`).',
    risks:
      '유사 표장·도형 표장·미공개 출원·국가별 9류/42류 충돌을 보장하는 법률 의견이 아님; `.io` 등 도메인 일부 미확인.',
    options:
      '(a) 내부 가칭 `Montacut` 유지 (비용 0, 외부 공개 전까지 유예) vs (b) 변리사 공식 상표 조사·출원 착수 (유료, 대외 브랜드 선점) vs (c) 대체 후보명 병행 검토',
  },
  {
    id: 'D10-2',
    title: '공개 범위',
    facts:
      '현재 제품 저장소 원격 `0` (완전 로컬 비공개), 외부 발송·공개 0건.',
    risks:
      '공개 시 소스·의존성·자산·이력 전체의 권리·보안·비밀정보 전수 감사 선행 필수.',
    options:
      '(a) 내부 비공개 전용 유지 vs (b) 제한된 외부 테스트(비공개 바이너리) vs (c) 오픈소스 공개',
  },
  {
    id: 'D10-3',
    title: '라이선스 및 서드파티 권리 확인 목록',
    facts:
      '코드 실측: (1) `engine/Cargo.toml` 현행 `license = "UNLICENSED"`, `engine/` 의존성 3종(`serde`/`serde_json`/`sha2`, MIT/Apache-2.0) (2) `montacut-media`는 외부 `ffmpeg` 실행기를 호출하되 `SwBitExact`·`proxy`에서 `libx264`(GPL) 사용 (3) `subtitle_png.rs`는 macOS 시스템 폰트 `AppleSDGothicNeo.ttc`(재배포 불가, OS 참조만 허용) 사용 (4) `package.json`에 앱공장 스캐폴드 잔존 `@apps-in-toss/web-framework`, `@capacitor/*` 의존성 포함 (5) AI 모델 가중치 현 시점 0건. 본 감사 상세 수치는 `docs/U13-RIGHTS-AUDIT.md` 및 `sbom_summary.json` 참조.',
    risks:
      '외부 사용자 설치 FFmpeg 호출 vs LGPL-only FFmpeg+OpenH264/HW 번들 vs GPL 배포별 법무 검토 미완료; `desktop/Cargo.lock`·`package-lock.json` 전체 SBOM 원문 고지 의무 미확정; 향후 Phase B 모델 채택 시 개별 가중치 라이선스.',
    options:
      '(a) 내부 전용 `UNLICENSED` + 사용자 설치 FFmpeg 호출 유지 vs (b) 배포 시 FFmpeg 미번들(사용자 설치 안내) + 자체 코드 라이선스(독점/Apache-2.0/MIT/AGPL-3.0) 선택 vs (c) LGPL FFmpeg + OpenH264/OS HW 전용 빌드 검증 후 번들 검토 *(법률 검토 필요)*',
  },
  {
    id: 'D10-4',
    title: '비용 집행 (실기 장비 · 서명 · 공증)',
    facts:
      '현재 보유 검증기: Apple Silicon macOS(맥 2호기 `mac2-muse`) 1종. Windows/Linux/Intel Mac/2소켓 CPU/2+ GPU 실기 미보유. 코드 서명·공증 미수행.',
    risks:
      'Windows/Linux/다중 GPU 실기 구매 또는 클라우드 단기 대여 비용 미산정; Apple Developer ID(연 $99)·Windows 코드 서명 인증서(EV/OV 또는 Azure Trusted Signing)·공증 비용 미승인; 상표 변리사 비용 미산정.',
    options:
      '항목별 개별 예산 승인 상정: (1) Win/Linux/멀티GPU 실기 확보 방식(보유 장비 투입 vs 단기 클라우드 대여 vs 미검증 유지) (2) macOS/Windows 서명·공증 집행 시점 (3) 상표 법률 조사 집행 여부',
  },
  {
    id: 'D10-5',
    title: '배포 · 외부 발송 · 원격 저장소',
    facts:
      '로컬 Git 전용(`git remote | wc -l` = `0`), 패키징(`.dmg`/`.msi`/`.AppImage`) 미생성.',
    risks:
      '서명·공증 없는 바이너리는 macOS Gatekeeper / Windows SmartScreen 경고 발생; 원격 저장소 생성 전 비밀정보·경로 감사 필수.',
    options:
      '(a) 로컬 전용·내부 `git archive` 인계 유지 vs (b) 비공개 사내 원격 저장소·서명 없는 사내 배포 vs (c) 정식 서명·공증·외부 배포 파이프라인 승인',
  },
];

export function parseArgs(argv) {
  const args = argv.slice(2);
  const opts = {
    root: DEFAULT_ROOT,
    outDir: null,
    writeDocs: false,
    json: false,
    ffmpegBin: 'ffmpeg',
    cargoHome: process.env.CARGO_HOME || path.join(os.homedir(), '.cargo'),
  };
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--root' && i + 1 < args.length) opts.root = path.resolve(args[++i]);
    else if (a === '--out-dir' && i + 1 < args.length) opts.outDir = path.resolve(args[++i]);
    else if (a === '--write-docs') opts.writeDocs = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--ffmpeg-bin' && i + 1 < args.length) opts.ffmpegBin = args[++i];
    else if (a === '--cargo-home' && i + 1 < args.length) opts.cargoHome = path.resolve(args[++i]);
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown or incomplete argument: ${a}`);
  }
  return opts;
}

export function defaultRunner(cmd, args, options = {}) {
  try {
    const stdout = execFileSync(cmd, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      ...options,
    });
    return { ok: true, stdout: stdout ?? '', stderr: '', status: 0 };
  } catch (err) {
    return {
      ok: false,
      stdout: typeof err.stdout === 'string' ? err.stdout : '',
      stderr: typeof err.stderr === 'string' ? err.stderr : String(err.message ?? err),
      status: typeof err.status === 'number' ? err.status : 1,
    };
  }
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function licenseFromNpmPackage(pkg) {
  if (typeof pkg?.license === 'string' && pkg.license.trim()) return pkg.license.trim();
  if (pkg?.license && typeof pkg.license.type === 'string' && pkg.license.type.trim()) {
    return pkg.license.type.trim();
  }
  if (Array.isArray(pkg?.licenses)) {
    const types = pkg.licenses
      .map((l) => (typeof l === 'string' ? l : l?.type))
      .filter((v) => typeof v === 'string' && v.trim());
    if (types.length > 0) return types.join(' OR ');
  }
  return null;
}

function sortObject(obj) {
  return Object.fromEntries(Object.entries(obj).sort(([a], [b]) => a.localeCompare(b)));
}

function distribution(items) {
  const counts = {};
  for (const item of items) {
    const key = item.license ?? 'UNKNOWN';
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return sortObject(counts);
}

function parsePackageNameFromLockKey(key) {
  const idx = key.lastIndexOf('node_modules/');
  return idx >= 0 ? key.slice(idx + 'node_modules/'.length) : key;
}

export function collectNodeSbom(root) {
  const packageJsonPath = path.join(root, 'package.json');
  const packageLockPath = path.join(root, 'package-lock.json');
  const packageJson = fs.existsSync(packageJsonPath) ? readJson(packageJsonPath) : null;
  const lock = fs.existsSync(packageLockPath) ? readJson(packageLockPath) : null;

  const direct = new Set([
    ...Object.keys(packageJson?.dependencies ?? {}),
    ...Object.keys(packageJson?.devDependencies ?? {}),
  ]);

  const packages = [];
  for (const [key, pkg] of Object.entries(lock?.packages ?? {})) {
    if (!key) continue;
    const name = typeof pkg.name === 'string' ? pkg.name : parsePackageNameFromLockKey(key);
    packages.push({
      name,
      version: pkg.version ?? null,
      license: licenseFromNpmPackage(pkg),
      dev: Boolean(pkg.dev),
      optional: Boolean(pkg.optional),
      direct: direct.has(name),
      source: 'package-lock.json',
    });
  }
  packages.sort((a, b) => `${a.name}@${a.version}`.localeCompare(`${b.name}@${b.version}`));

  return {
    package_json_present: Boolean(packageJson),
    package_lock_present: Boolean(lock),
    root: {
      name: packageJson?.name ?? null,
      version: packageJson?.version ?? null,
      license: typeof packageJson?.license === 'string' ? packageJson.license : null,
      dependencies: sortObject(packageJson?.dependencies ?? {}),
      devDependencies: sortObject(packageJson?.devDependencies ?? {}),
    },
    package_count: packages.length,
    direct_dependencies: [...direct].sort(),
    license_distribution: distribution(packages),
    missing_license: packages
      .filter((p) => p.license === null)
      .map((p) => `${p.name}@${p.version}`)
      .sort(),
    packages,
  };
}

export function parseCargoLock(text) {
  const packages = [];
  const blocks = String(text).split(/^\[\[package\]\]\s*$/m).slice(1);
  for (const block of blocks) {
    const name = block.match(/^name\s*=\s*"([^"]+)"/m)?.[1];
    const version = block.match(/^version\s*=\s*"([^"]+)"/m)?.[1];
    const source = block.match(/^source\s*=\s*"([^"]+)"/m)?.[1] ?? null;
    const checksum = block.match(/^checksum\s*=\s*"([^"]+)"/m)?.[1] ?? null;
    if (name && version) packages.push({ name, version, source, checksum });
  }
  return packages;
}

export function parseCargoManifestLicense(text) {
  const source = String(text);
  const workspaceMatch = source.match(
    /\[workspace\.package\][\s\S]*?^license\s*=\s*"([^"]+)"/m,
  );
  const packageMatch = source.match(/\[package\][\s\S]*?^license\s*=\s*"([^"]+)"/m);
  const inherited = /\[package\][\s\S]*?^license\.workspace\s*=\s*true\s*$/m.test(source);
  const licenseFile =
    source.match(/\[package\][\s\S]*?^license-file\s*=\s*"([^"]+)"/m)?.[1] ?? null;
  return {
    workspace_license: workspaceMatch?.[1] ?? null,
    package_license: packageMatch?.[1] ?? null,
    inherited_workspace_license: inherited,
    license_file: licenseFile,
  };
}

function readRegistryCrateLicense(cargoHome, name, version, cache) {
  const key = `${name}@${version}`;
  if (cache.has(key)) return cache.get(key);
  const srcRoot = path.join(cargoHome, 'registry', 'src');
  let found = null;
  if (fs.existsSync(srcRoot)) {
    for (const registryDir of fs.readdirSync(srcRoot).sort()) {
      const manifestPath = path.join(srcRoot, registryDir, `${name}-${version}`, 'Cargo.toml');
      if (!fs.existsSync(manifestPath)) continue;
      const parsed = parseCargoManifestLicense(fs.readFileSync(manifestPath, 'utf8'));
      found = {
        license: parsed.package_license ?? parsed.workspace_license ?? null,
        license_file: parsed.license_file,
        metadata_source: 'local_cargo_registry_src_cargo_toml',
        metadata_path: path.relative(cargoHome, manifestPath),
      };
      break;
    }
  }
  if (!found) {
    found = {
      license: null,
      license_file: null,
      metadata_source: 'UNKNOWN_OFFLINE_NO_LOCAL_REGISTRY_METADATA',
      metadata_path: null,
    };
  }
  cache.set(key, found);
  return found;
}

export function collectRustWorkspace(root, workspaceDir, cargoHome) {
  const workspacePath = path.join(root, workspaceDir);
  const cargoTomlPath = path.join(workspacePath, 'Cargo.toml');
  const cargoLockPath = path.join(workspacePath, 'Cargo.lock');
  const cargoToml = fs.existsSync(cargoTomlPath) ? fs.readFileSync(cargoTomlPath, 'utf8') : '';
  const parsedWorkspace = parseCargoManifestLicense(cargoToml);
  const lockPackages = fs.existsSync(cargoLockPath)
    ? parseCargoLock(fs.readFileSync(cargoLockPath, 'utf8'))
    : [];

  const localCrateManifests = new Map();
  if (workspaceDir === 'engine') {
    const cratesDir = path.join(workspacePath, 'crates');
    if (fs.existsSync(cratesDir)) {
      for (const crateName of fs.readdirSync(cratesDir).sort()) {
        const manifestPath = path.join(cratesDir, crateName, 'Cargo.toml');
        if (!fs.existsSync(manifestPath)) continue;
        const parsed = parseCargoManifestLicense(fs.readFileSync(manifestPath, 'utf8'));
        const name = fs
          .readFileSync(manifestPath, 'utf8')
          .match(/\[package\][\s\S]*?^name\s*=\s*"([^"]+)"/m)?.[1];
        if (name) localCrateManifests.set(name, parsed);
      }
    }
  }

  const registryCache = new Map();
  const packages = lockPackages.map((pkg) => {
    if (pkg.source === null) {
      const localManifest = localCrateManifests.get(pkg.name);
      const inherited = localManifest?.inherited_workspace_license ?? false;
      let license = null;
      if (inherited) license = parsedWorkspace.workspace_license ?? null;
      else if (localManifest?.package_license) license = localManifest.package_license;
      else if (workspaceDir === 'desktop' && pkg.name === 'montacut-desktop') {
        license = parsedWorkspace.package_license ?? null;
      }
      return {
        name: pkg.name,
        version: pkg.version,
        license,
        license_status: license ? 'DECLARED_IN_MANIFEST' : 'UNSPECIFIED_IN_MANIFEST',
        source: 'local_workspace',
        checksum: pkg.checksum,
      };
    }
    const meta = readRegistryCrateLicense(cargoHome, pkg.name, pkg.version, registryCache);
    return {
      name: pkg.name,
      version: pkg.version,
      license: meta.license,
      license_status: meta.license ? 'DECLARED_IN_LOCAL_REGISTRY_MANIFEST' : 'UNKNOWN_OFFLINE',
      source: pkg.source,
      checksum: pkg.checksum,
      metadata_source: meta.metadata_source,
    };
  });
  packages.sort((a, b) => `${a.name}@${a.version}`.localeCompare(`${b.name}@${b.version}`));

  return {
    workspace: workspaceDir,
    cargo_toml_present: fs.existsSync(cargoTomlPath),
    cargo_lock_present: fs.existsSync(cargoLockPath),
    workspace_license: parsedWorkspace.workspace_license,
    package_license: parsedWorkspace.package_license,
    lock_package_count: packages.length,
    registry_package_count: packages.filter((p) => p.source !== 'local_workspace').length,
    local_package_count: packages.filter((p) => p.source === 'local_workspace').length,
    license_distribution: distribution(packages),
    missing_license: packages
      .filter((p) => p.license === null)
      .map((p) => `${p.name}@${p.version}`)
      .sort(),
    packages,
  };
}

export function collectFfmpegInfo({ ffmpegBin = 'ffmpeg', run = defaultRunner } = {}) {
  const version = run(ffmpegBin, ['-version']);
  const buildconf = version.ok ? run(ffmpegBin, ['-buildconf']) : { ok: false, stdout: '', stderr: '' };
  const combined = `${version.stdout ?? ''}\n${buildconf.stdout ?? ''}`;
  const flagSet = new Set(combined.match(/--enable-[a-z0-9-]+(?:=[^\s]+)?/g) ?? []);
  const flags = [...flagSet].sort();
  const hasFlag = (name) => flags.includes(name);
  return {
    available: version.ok,
    binary: ffmpegBin,
    version: version.ok ? (version.stdout.split(/\r?\n/)[0] ?? '').trim() : null,
    buildconf_available: buildconf.ok,
    flags,
    signals: {
      gpl_enabled: hasFlag('--enable-gpl'),
      libx264_enabled: hasFlag('--enable-libx264'),
      version3_enabled: hasFlag('--enable-version3'),
      nonfree_enabled: hasFlag('--enable-nonfree'),
      libx265_enabled: hasFlag('--enable-libx265'),
      videotoolbox_enabled: hasFlag('--enable-videotoolbox'),
    },
    error: version.ok ? null : (version.stderr || version.stdout || 'ffmpeg unavailable').trim().split('\n')[0],
    network_used: false,
  };
}

function scanFontPathsInFile(filePath, root) {
  const text = fs.readFileSync(filePath, 'utf8');
  const lines = text.split(/\r?\n/);
  const results = [];
  const patterns = [
    /\/System\/Library\/Fonts\/[A-Za-z0-9._-]+/g,
    /C:\\\\Windows\\\\Fonts\\\\[A-Za-z0-9._-]+/g,
    /\/usr\/share\/fonts\/[A-Za-z0-9._\/-]+/g,
  ];
  lines.forEach((line, idx) => {
    for (const pattern of patterns) {
      for (const match of line.matchAll(pattern)) {
        results.push({
          path: match[0].replace(/\\\\/g, '\\'),
          source: `${path.relative(root, filePath)}:${idx + 1}`,
        });
      }
    }
  });
  return results;
}

export function collectFontReferences(root) {
  const references = [];
  const seen = new Set();
  const add = (entry) => {
    const key = `${entry.os}:${entry.path}`;
    if (seen.has(key)) return;
    seen.add(key);
    references.push(entry);
  };

  for (const candidate of KNOWN_FONT_CANDIDATES) {
    add({
      ...candidate,
      source: 'spec_candidate_list',
      host_file_exists: candidate.path.startsWith('/')
        ? fs.existsSync(candidate.path)
        : false,
    });
  }

  const mediaSrc = path.join(root, 'engine', 'crates', 'montacut-media', 'src');
  if (fs.existsSync(mediaSrc)) {
    for (const file of fs.readdirSync(mediaSrc).sort()) {
      if (!file.endsWith('.rs')) continue;
      const filePath = path.join(mediaSrc, file);
      for (const found of scanFontPathsInFile(filePath, root)) {
        const osHint = found.path.startsWith('/System/')
          ? 'macos'
          : found.path.startsWith('C:')
            ? 'windows'
            : 'linux';
        add({
          os: osHint,
          path: found.path,
          note: 'Referenced in source scan (OS reference only)',
          source: found.source,
          host_file_exists: found.path.startsWith('/') ? fs.existsSync(found.path) : false,
        });
      }
    }
  }
  references.sort((a, b) => `${a.os}:${a.path}`.localeCompare(`${b.os}:${b.path}`));
  return references;
}

export function buildAuditSummary(options = {}) {
  const {
    root = DEFAULT_ROOT,
    cargoHome = process.env.CARGO_HOME || path.join(os.homedir(), '.cargo'),
    ffmpegBin = 'ffmpeg',
    run = defaultRunner,
  } = options;

  const nodeSbom = collectNodeSbom(root);
  const engine = collectRustWorkspace(root, 'engine', cargoHome);
  const desktop = collectRustWorkspace(root, 'desktop', cargoHome);
  const ffmpeg = collectFfmpegInfo({ ffmpegBin, run });
  const fonts = collectFontReferences(root);

  const unverified = [
    'RUNTIME_LICENSE_OBLIGATIONS_NOT_LEGALLY_REVIEWED (SBOM metadata collection only)',
    'FFMPEG_BUNDLE_LICENSE_DECISION_OPEN_BOSS_UNDECIDED',
    'WINDOWS_LINUX_SYSTEM_FONT_PIXEL_RASTER_UNVERIFIED',
  ];
  if (engine.missing_license.length > 0 || desktop.missing_license.length > 0) {
    unverified.push(
      'RUST_CRATE_LICENSE_METADATA_MISSING_IN_LOCAL_OFFLINE_CACHE (see missing_license lists; network not queried)',
    );
  }
  if (!ffmpeg.available) {
    unverified.push('FFMPEG_PROBE_UNAVAILABLE_ON_THIS_MACHINE');
  }

  return {
    schema_version: 1,
    unit: 'U13-P6',
    decision_status: DECISION_STATUS,
    network_used: false,
    offline_only: true,
    inputs: [
      'package.json',
      'package-lock.json',
      'engine/Cargo.toml',
      'engine/Cargo.lock',
      'desktop/Cargo.toml',
      'desktop/Cargo.lock',
      'local cargo registry src Cargo.toml (read-only, if present)',
      'ffmpeg -version / ffmpeg -buildconf (local executable, no network)',
      'system font path references',
    ],
    node: nodeSbom,
    rust: { engine, desktop },
    ffmpeg,
    fonts,
    unverified,
  };
}

export function renderRightsAuditMarkdown(summary) {
  const { node, rust, ffmpeg, fonts } = summary;
  const lines = [];
  lines.push('# U13 권리·SBOM 감사 결과 (오프라인)');
  lines.push('');
  lines.push(`- 단위: \`U13-P6\``);
  lines.push(`- decision_status: \`${summary.decision_status}\``);
  lines.push('- 네트워크 호출: 0건 (`network_used: false`)');
  lines.push('- 생성기: `scripts/u13/audit_licenses_sbom.mjs`');
  lines.push('- 주의: 본 문서는 의존성·라이선스 표기 수집 결과이며, 어떤 라이선스 채택·배포 결정도 하지 않는다.');
  lines.push('');
  lines.push('## 1. 입력');
  lines.push('');
  for (const input of summary.inputs) lines.push(`- ${input}`);
  lines.push('');
  lines.push('## 2. Node / npm 의존성');
  lines.push('');
  lines.push(`- \`package.json\` license: \`${node.root.license ?? '(미기재)'}\``);
  lines.push(`- \`package-lock.json\` 패키지 수: ${node.package_count}`);
  lines.push(`- 직접 의존성(${node.direct_dependencies.length}): ${node.direct_dependencies.map((d) => `\`${d}\``).join(', ')}`);
  lines.push(`- 라이선스 분포: ${Object.entries(node.license_distribution).map(([k, v]) => `\`${k}\` ${v}`).join(', ')}`);
  lines.push(`- 라이선스 미기재 패키지: ${node.missing_license.length}건`);
  lines.push('');
  lines.push('## 3. Rust 의존성 (engine/)');
  lines.push('');
  lines.push(`- workspace license: \`${rust.engine.workspace_license ?? '(미기재)'}\``);
  lines.push(`- \`engine/Cargo.lock\` 패키지 수: ${rust.engine.lock_package_count} (registry ${rust.engine.registry_package_count}, local ${rust.engine.local_package_count})`);
  lines.push(`- 라이선스 분포: ${Object.entries(rust.engine.license_distribution).map(([k, v]) => `\`${k}\` ${v}`).join(', ')}`);
  lines.push(`- 라이선스 미확인 패키지: ${rust.engine.missing_license.length}건`);
  lines.push('');
  lines.push('## 4. Rust 의존성 (desktop/)');
  lines.push('');
  lines.push(`- package license: \`${rust.desktop.package_license ?? '(미기재)'}\``);
  lines.push(`- \`desktop/Cargo.lock\` 패키지 수: ${rust.desktop.lock_package_count} (registry ${rust.desktop.registry_package_count}, local ${rust.desktop.local_package_count})`);
  lines.push(`- 라이선스 분포: ${Object.entries(rust.desktop.license_distribution).map(([k, v]) => `\`${k}\` ${v}`).join(', ')}`);
  lines.push(`- 라이선스 미확인 패키지: ${rust.desktop.missing_license.length}건`);
  lines.push('');
  lines.push('## 5. FFmpeg 실행기 실측 (로컬)');
  lines.push('');
  if (ffmpeg.available) {
    lines.push(`- 버전: \`${ffmpeg.version}\``);
    lines.push(`- \`--enable-gpl\`: ${ffmpeg.signals.gpl_enabled ? '예' : '아니오'}`);
    lines.push(`- \`--enable-libx264\`: ${ffmpeg.signals.libx264_enabled ? '예' : '아니오'}`);
    lines.push(`- \`--enable-version3\`: ${ffmpeg.signals.version3_enabled ? '예' : '아니오'}`);
    lines.push(`- \`--enable-nonfree\`: ${ffmpeg.signals.nonfree_enabled ? '예' : '아니오'}`);
    lines.push(`- 추출 플래그 수: ${ffmpeg.flags.length}`);
  } else {
    lines.push(`- 로컬 ffmpeg 실행 불가: \`${ffmpeg.error}\``);
  }
  lines.push('');
  lines.push('## 6. 시스템 폰트 참조');
  lines.push('');
  for (const font of fonts) {
    lines.push(`- [${font.os}] \`${font.path}\` — ${font.note} (출처: ${font.source})`);
  }
  lines.push('');
  lines.push('## 7. 미검증 / UNVERIFIED');
  lines.push('');
  for (const item of summary.unverified) lines.push(`- \`${item}\``);
  return `${lines.join('\n')}\n`;
}

export function renderD10DocketMarkdown(summary) {
  const lines = [];
  lines.push('# U13 D10 사장님 상정 목록 (결정 금지)');
  lines.push('');
  lines.push(`- decision_status: \`${summary.decision_status}\``);
  lines.push('- 원칙: 이름·공개·라이선스·비용·배포(D10)는 사장님 결정 사항이며, 워커·Muse·Neon은 결정하거나 선집행하지 않는다.');
  lines.push('- 근거: `DEV-U13-SPEC-NEON.md` §7 + `scripts/u13/audit_licenses_sbom.mjs` 오프라인 감사 결과.');
  lines.push('');
  lines.push('## 실측 참고 수치 (감사 결과)');
  lines.push('');
  lines.push(`- npm 패키지 수: ${summary.node.package_count}`);
  lines.push(`- \`engine/Cargo.lock\` 패키지 수: ${summary.rust.engine.lock_package_count}`);
  lines.push(`- \`desktop/Cargo.lock\` 패키지 수: ${summary.rust.desktop.lock_package_count}`);
  lines.push(`- FFmpeg \`--enable-gpl\`: ${summary.ffmpeg.available ? (summary.ffmpeg.signals.gpl_enabled ? '예' : '아니오') : 'UNVERIFIED (ffmpeg 미실행)'}`);
  lines.push(`- FFmpeg \`--enable-libx264\`: ${summary.ffmpeg.available ? (summary.ffmpeg.signals.libx264_enabled ? '예' : '아니오') : 'UNVERIFIED (ffmpeg 미실행)'}`);
  lines.push('');
  lines.push('## 상정 목록 (D10-1 ~ D10-5)');
  lines.push('');
  for (const item of D10_ITEMS) {
    lines.push(`### ${item.id} — ${item.title}`);
    lines.push('');
    lines.push(`- **객관 사실**: ${item.facts}`);
    lines.push(`- **미확인 / 리스크**: ${item.risks}`);
    lines.push(`- **사장님 상정 선택지 (결정 대기)**: ${item.options}`);
    lines.push('');
  }
  lines.push('## 비결정 확인');
  lines.push('');
  lines.push('- 상태: `OPEN-BOSS_UNDECIDED` (모든 D10 항목 미결정)');
  lines.push('- 라이선스 채택·배포 가능 선언 문구 없음.');
  return `${lines.join('\n')}\n`;
}

export function writeAuditOutputs(summary, { outDir = null, root = DEFAULT_ROOT, writeDocs = false } = {}) {
  const written = {};
  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    const jsonPath = path.join(outDir, 'sbom_summary.json');
    fs.writeFileSync(jsonPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
    written.jsonPath = jsonPath;
  }
  if (writeDocs) {
    const docsDir = path.join(root, 'docs');
    fs.mkdirSync(docsDir, { recursive: true });
    const rightsPath = path.join(docsDir, 'U13-RIGHTS-AUDIT.md');
    const docketPath = path.join(docsDir, 'U13-D10-BOSS-DOCKET.md');
    fs.writeFileSync(rightsPath, renderRightsAuditMarkdown(summary), 'utf8');
    fs.writeFileSync(docketPath, renderD10DocketMarkdown(summary), 'utf8');
    written.rightsAuditPath = rightsPath;
    written.docketPath = docketPath;
  }
  return written;
}

export function renderAuditText(summary) {
  const lines = [];
  lines.push('U13-P6 offline rights / SBOM audit');
  lines.push(`decision_status=${summary.decision_status}`);
  lines.push(`network_used=${summary.network_used}`);
  lines.push(
    `npm packages=${summary.node.package_count} licenses=${JSON.stringify(summary.node.license_distribution)}`,
  );
  lines.push(
    `engine rust packages=${summary.rust.engine.lock_package_count} licenses=${JSON.stringify(summary.rust.engine.license_distribution)}`,
  );
  lines.push(
    `desktop rust packages=${summary.rust.desktop.lock_package_count} licenses=${JSON.stringify(summary.rust.desktop.license_distribution)}`,
  );
  if (summary.ffmpeg.available) {
    lines.push(
      `ffmpeg=${summary.ffmpeg.version} gpl=${summary.ffmpeg.signals.gpl_enabled} libx264=${summary.ffmpeg.signals.libx264_enabled}`,
    );
  } else {
    lines.push(`ffmpeg=UNAVAILABLE (${summary.ffmpeg.error})`);
  }
  lines.push(`fonts=${summary.fonts.length}`);
  lines.push(`unverified=${summary.unverified.length}`);
  return `${lines.join('\n')}\n`;
}

export function main(argv = process.argv) {
  const opts = parseArgs(argv);
  if (opts.help) {
    process.stdout.write(
      'usage: node scripts/u13/audit_licenses_sbom.mjs [--root DIR] [--out-dir DIR] ' +
        '[--write-docs] [--ffmpeg-bin PATH] [--cargo-home DIR] [--json]\n',
    );
    return 0;
  }
  const summary = buildAuditSummary({
    root: opts.root,
    cargoHome: opts.cargoHome,
    ffmpegBin: opts.ffmpegBin,
  });
  const written = writeAuditOutputs(summary, {
    outDir: opts.outDir,
    root: opts.root,
    writeDocs: opts.writeDocs,
  });
  if (opts.json) {
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } else {
    process.stdout.write(renderAuditText(summary));
    if (written.jsonPath) process.stdout.write(`json: ${written.jsonPath}\n`);
    if (written.rightsAuditPath) process.stdout.write(`docs: ${written.rightsAuditPath}\n`);
    if (written.docketPath) process.stdout.write(`docs: ${written.docketPath}\n`);
  }
  return 0;
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  try {
    process.exitCode = main();
  } catch (err) {
    process.stderr.write(`audit_licenses_sbom: ${err.message}\n`);
    process.exitCode = 1;
  }
}
