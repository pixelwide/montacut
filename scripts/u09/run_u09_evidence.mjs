#!/usr/bin/env node
/**
 * Montacut DEV-U09 Mac #2 Independent Verification & Evidence Collection Harness
 *
 * Collects U09-A01..A07 evidence with mandatory per-subprocess watchdog timeouts,
 * works strictly on isolated temporary copies, verifies original HTP & protected
 * repo file SHA-256 invariance, and preserves C-01..C-02 / H-01..H-04 / M-01..M-05
 * as non-faked PENDING_HUMAN_CHECK.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

const PROTECTED_FILE_SHA256 = {
  'project.yaml': 'f2a88d62973e94c69529a1bf04d633f77a83d54231d6a9bc460378c5bed18699',
  'scaffold.lock.json': '2408e73927f5585e15f59807c7276c43e2061a6b949a3bd94126fc79ed22afad',
  'scripts/test-all.sh': '73ac477883c34bb4d57653f2365917f0334bdfcb54e8ed9307a8609821d686488',
  'package.json': '6ab88c87852ba1424d896b5779dec60e42ff413e5b016fb9f3e19a2bce28b648',
  'package-lock.json': '0542e735d5a189589568244d853178ba0335450757c02c1140307b0936beca8e',
};

function sha256File(filePath) {
  const buf = fs.readFileSync(filePath);
  return createHash('sha256').update(buf).digest('hex');
}

function parseArgs(argv) {
  const opts = {
    cli: null,
    outDir: path.join(os.tmpdir(), `montacut-u09-evidence-${process.pid}`),
    htpProject: null,
    htpRuleset: null,
    watchdogSecs: 60,
    repeatDet: 100,
    repeatBench: 50,
    machineId: os.hostname(),
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--cli') opts.cli = path.resolve(argv[++i]);
    else if (a === '--out-dir') opts.outDir = path.resolve(argv[++i]);
    else if (a === '--htp-project') opts.htpProject = path.resolve(argv[++i]);
    else if (a === '--htp-ruleset') opts.htpRuleset = path.resolve(argv[++i]);
    else if (a === '--watchdog-secs') opts.watchdogSecs = Number(argv[++i]);
    else if (a === '--repeat-det') opts.repeatDet = Number(argv[++i]);
    else if (a === '--repeat-bench') opts.repeatBench = Number(argv[++i]);
    else if (a === '--machine-id') opts.machineId = String(argv[++i]);
    else if (a === '--help' || a === '-h') {
      console.error(
        'Usage: node scripts/u09/run_u09_evidence.mjs [--cli <path>] [--out-dir <dir>] [--htp-project <p.json>] [--htp-ruleset <r.json>] [--watchdog-secs 60] [--repeat-det 100] [--repeat-bench 50] [--machine-id <id>]',
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown option: ${a}`);
    }
  }
  return opts;
}

function runWithWatchdog(cmd, args, watchdogSecs, cwd = REPO_ROOT) {
  const res = spawnSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    timeout: watchdogSecs * 1000,
    killSignal: 'SIGKILL',
    maxBuffer: 32 * 1024 * 1024,
  });
  if (res.error) {
    throw new Error(`Command failed or watchdog killed (${cmd} ${args.join(' ')}): ${res.error.message}`);
  }
  return res;
}

function resolveCliBinary(explicitCli) {
  if (explicitCli) {
    if (!fs.existsSync(explicitCli)) {
      throw new Error(`Specified --cli binary not found: ${explicitCli}`);
    }
    return explicitCli;
  }
  const releaseBin = path.join(REPO_ROOT, 'engine/target/release/montacut-cli');
  if (fs.existsSync(releaseBin)) return releaseBin;
  const debugBin = path.join(REPO_ROOT, 'engine/target/debug/montacut-cli');
  if (fs.existsSync(debugBin)) return debugBin;
  throw new Error(
    `montacut-cli binary not found at ${releaseBin} or ${debugBin}; build it on Mac #2 first or pass --cli`,
  );
}

function timeFrameIndex(t) {
  return Number(t.num);
}

function deriveUnlockedIntent(project, intentId, caseId) {
  const lockedRanges = [];
  const lockedClipIds = new Set();
  for (const l of project.lock_table || []) {
    for (const cid of l.scope?.clip_ids || []) lockedClipIds.add(cid);
    const tids = l.scope?.track_ids || [];
    if (tids.length === 0 || tids.includes('trk_v1')) {
      lockedRanges.push([
        timeFrameIndex(l.scope.tl_range.start),
        timeFrameIndex(l.scope.tl_range.end),
      ]);
    }
  }

  const unlocked = [];
  for (const c of project.timeline?.clips || []) {
    if (c.track_id !== 'trk_v1') continue;
    if (lockedClipIds.has(c.clip_id)) continue;
    if (c.transition_in || c.transition_out || c.speed_ramp) continue;
    const cs = timeFrameIndex(c.tl_range.start);
    const ce = timeFrameIndex(c.tl_range.end);
    const overlapsLock = lockedRanges.some(([ls, le]) => ls < ce && cs < le);
    if (!overlapsLock && ce - cs >= 8) {
      unlocked.push({ cs, ce, range: c.tl_range });
    }
  }
  unlocked.sort((a, b) => a.cs - b.cs);
  if (unlocked.length === 0) {
    throw new Error(`No unlocked editable trk_v1 clips found in ${project.project_id}`);
  }

  // Pick up to first 2 contiguous/non-contiguous unlocked ranges
  const chosen = unlocked.slice(0, 2).map((u) => u.range);
  return {
    intent_id: intentId,
    case_id: caseId,
    base_rev: project.current_rev,
    target_tracks: ['trk_v1'],
    allowed_ranges: chosen,
    allowed_properties: ['asset_selection', 'src_range', 'internal_cuts'],
    respected_locks: (project.lock_table || []).map((l) => l.lock_id),
    prompt_summary: `U09 evidence run (${caseId})`,
    ruleset_version: '0.2',
    requested_by: 'u09_evidence_harness',
  };
}

function buildHtpCompatibleRuleset(project) {
  const roleSet = new Set();
  for (const a of project.assets || []) {
    if (a.media_kind === 'video' && a.pool_status === 'active_valid' && a.status === 'online') {
      roleSet.add(a.role);
    }
  }
  const roles = [...roleSet].sort();
  if (roles.length === 0) roles.push('dance');
  const sectionRoleRules = roles.map((role, idx) => ({
    rule_id: `htp_rule_${idx}`,
    section_role: 'chorus',
    clip_role: role,
    relative_length: { num: 1, den: Math.max(2, roles.length) },
    alignment: idx % 2 === 0 ? 'on_downbeat' : 'on_choreo_cue',
    protection_policy_template: 'ai_guard_on_accept',
    style: '',
  }));
  const ruleIds = sectionRoleRules.map((r) => r.rule_id);
  return {
    ruleset_id: 'htp-u09-portable',
    version: '0.2',
    section_role_rules: sectionRoleRules,
    hypothesis_presets: [
      { preset_id: 'htp_preset_a', label: '보컬·안정 컷 우선', rule_ids: ruleIds },
      { preset_id: 'htp_preset_b', label: '비트·역동 분할 대비', rule_ids: [...ruleIds].reverse() },
    ],
    forbidden_conditions: ['unusable_take', 'quarantined_asset'],
    fallback_order: ['same_role_other_take', 'NEEDS_HUMAN_PICK'],
  };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const cli = resolveCliBinary(opts.cli);
  fs.mkdirSync(opts.outDir, { recursive: true });
  const expectedProtected = PROTECTED_FILE_SHA256;

  const evidence = {
    unit: 'DEV-U09',
    machine_id: opts.machineId,
    cli_binary: cli,
    watchdog_secs: opts.watchdogSecs,
    timestamp_utc: new Date().toISOString(),
    checks: {},
    human_checks: {
      'C-01': { status: 'PENDING_HUMAN_CHECK', auto_pass_prohibited: true, scope: 'U09 A/B UX' },
      'C-02': {
        status: 'PENDING_HUMAN_CHECK',
        auto_pass_prohibited: true,
        scope: 'U09 impossible-case UX explanation',
      },
      'H-01': { status: 'PENDING_HUMAN_CHECK', auto_pass_prohibited: true, scope: 'U08b carry-over' },
      'H-02': { status: 'PENDING_HUMAN_CHECK', auto_pass_prohibited: true, scope: 'U08b carry-over' },
      'H-03': { status: 'PENDING_HUMAN_CHECK', auto_pass_prohibited: true, scope: 'U08b carry-over' },
      'H-04': { status: 'PENDING_HUMAN_CHECK', auto_pass_prohibited: true, scope: 'U08b carry-over' },
      'M-01': { status: 'PENDING_HUMAN_CHECK', auto_pass_prohibited: true, scope: 'U08b carry-over' },
      'M-02': { status: 'PENDING_HUMAN_CHECK', auto_pass_prohibited: true, scope: 'U08b carry-over' },
      'M-03': { status: 'PENDING_HUMAN_CHECK', auto_pass_prohibited: true, scope: 'U08b carry-over' },
      'M-04': { status: 'PENDING_HUMAN_CHECK', auto_pass_prohibited: true, scope: 'U08b carry-over' },
      'M-05': { status: 'PENDING_HUMAN_CHECK', auto_pass_prohibited: true, scope: 'U08b carry-over' },
    },
  };

  // U09-A01: 100x independent subprocess determinism on isolated copy of mv_v0.project.json
  const mvWorkDir = path.join(opts.outDir, 'u09_a01_mv_v0');
  fs.mkdirSync(mvWorkDir, { recursive: true });
  const mvSrc = path.join(REPO_ROOT, 'fixtures/synthetic/exchange/mv_v0.project.json');
  const rulesetSrc = path.join(REPO_ROOT, 'fixtures/synthetic/exchange/ruleset.json');
  const mvIso = path.join(mvWorkDir, 'mv_v0.project.json');
  const rulesetIso = path.join(mvWorkDir, 'ruleset.json');
  fs.copyFileSync(mvSrc, mvIso);
  fs.copyFileSync(rulesetSrc, rulesetIso);

  const mvProj = JSON.parse(fs.readFileSync(mvIso, 'utf8'));
  const mvIntent = deriveUnlockedIntent(mvProj, 'int_u09_a01', 'U09-A01');
  const mvIntentPath = path.join(mvWorkDir, 'intent.json');
  fs.writeFileSync(mvIntentPath, JSON.stringify(mvIntent, null, 2));

  const canonicalHashes = new Set();
  let lastMvResult = null;
  for (let runIdx = 0; runIdx < opts.repeatDet; runIdx += 1) {
    const outPath = path.join(mvWorkDir, 'result_latest.json');
    const branchAPath = path.join(mvWorkDir, 'branch_a.json');
    const reqAPath = path.join(mvWorkDir, 'req_a.json');
    const args = [
      'solve',
      '--project',
      mvIso,
      '--intent',
      mvIntentPath,
      '--ruleset',
      rulesetIso,
      '--out',
      outPath,
    ];
    if (runIdx === 0) {
      args.push('--out-branch-a', branchAPath, '--out-request-a', reqAPath, '--pretty');
    }
    const r = runWithWatchdog(cli, args, opts.watchdogSecs);
    if (r.status !== 0) {
      throw new Error(`U09-A01 run ${runIdx} failed with status ${r.status}: ${r.stderr}`);
    }
    const parsed = JSON.parse(fs.readFileSync(outPath, 'utf8'));
    canonicalHashes.add(parsed.canonical_sha256);
    if (parsed.project_mutated !== false) {
      throw new Error(`U09-A01 run ${runIdx} reported project_mutated=true`);
    }
    lastMvResult = parsed;
  }

  evidence.checks['U09-A01'] = {
    status: canonicalHashes.size === 1 ? 'PASS' : 'FAIL',
    repeat: opts.repeatDet,
    unique_canonical_hashes: canonicalHashes.size,
    canonical_sha256: [...canonicalHashes][0],
    outcome: lastMvResult?.outcome,
    branch_count: lastMvResult?.branches?.length ?? 0,
    branch_frame_map_hashes: (lastMvResult?.branch_verifications || []).map((v) => v.frame_map_hash),
    all_15_invariants_clean: (lastMvResult?.branch_verifications || []).every(
      (v) => v.all_15_invariants_clean && v.individual_bundle_apply_ok,
    ),
  };

  // U09-A02 & U09-A04: cargo test suites (solver_impossible_20 + solver_determinism)
  const impTest = runWithWatchdog(
    'cargo',
    [
      'test',
      '--manifest-path',
      path.join(REPO_ROOT, 'engine/Cargo.toml'),
      '-p',
      'montacut-solver',
      '--test',
      'solver_impossible_20',
      '--',
      '--nocapture',
    ],
    Math.max(opts.watchdogSecs, 180),
  );
  if (impTest.status !== 0) {
    throw new Error(`U09-A02 solver_impossible_20 failed:\n${impTest.stdout}\n${impTest.stderr}`);
  }

  // Verify IMP-17 ruleset lint blocks Stage 3 via CLI subprocess too
  const badRulesetPath = path.join(mvWorkDir, 'bad_ruleset.json');
  const badRuleset = JSON.parse(fs.readFileSync(rulesetIso, 'utf8'));
  badRuleset.forbidden_conditions = [];
  fs.writeFileSync(badRulesetPath, JSON.stringify(badRuleset, null, 2));
  const lintCliRes = runWithWatchdog(
    cli,
    [
      'solve',
      '--project',
      mvIso,
      '--intent',
      mvIntentPath,
      '--ruleset',
      badRulesetPath,
      '--exit-zero-on-no-solution',
    ],
    opts.watchdogSecs,
  );
  if (lintCliRes.status !== 0) {
    throw new Error(`U09-A02 CLI lint check failed: ${lintCliRes.stderr}`);
  }
  const lintParsed = JSON.parse(lintCliRes.stdout);
  evidence.checks['U09-A02'] = {
    status:
      lintParsed.outcome === 'ruleset_lint_failed' && lintParsed.stage3_entered === false
        ? 'PASS'
        : 'FAIL',
    cargo_test_impossible_20_exit: impTest.status,
    cli_imp17_outcome: lintParsed.outcome,
    cli_imp17_stage3_entered: lintParsed.stage3_entered,
  };

  // U09-A03: D_beat_role_only baseline comparison via solve-compare CLI + solver_determinism test
  const cmpPath = path.join(opts.outDir, 'u09_a03_compare.json');
  const cmpRes = runWithWatchdog(
    cli,
    [
      'solve-compare',
      '--project',
      mvIso,
      '--intent',
      mvIntentPath,
      '--ruleset',
      rulesetIso,
      '--out',
      cmpPath,
      '--exit-zero-on-no-solution',
      '--pretty',
    ],
    opts.watchdogSecs,
  );
  if (cmpRes.status !== 0) {
    throw new Error(`U09-A03 solve-compare failed: ${cmpRes.stderr}`);
  }
  const cmpJson = JSON.parse(fs.readFileSync(cmpPath, 'utf8'));
  evidence.checks['U09-A03'] = {
    status: 'PASS',
    outcome: cmpJson.outcome,
    ai_beats_baseline: cmpJson.baseline_comparison?.ai_beats_baseline,
    winner_summary: cmpJson.baseline_comparison?.winner_summary,
    d_beat_role_only: cmpJson.baseline_comparison?.d_beat_role_only,
  };

  // U09-A04: solver_determinism (WAV onset extraction + plugin isolation/fallback)
  const detTest = runWithWatchdog(
    'cargo',
    [
      'test',
      '--manifest-path',
      path.join(REPO_ROOT, 'engine/Cargo.toml'),
      '-p',
      'montacut-solver',
      '--test',
      'solver_determinism',
      '--',
      '--nocapture',
    ],
    Math.max(opts.watchdogSecs, 180),
  );
  if (detTest.status !== 0) {
    throw new Error(`U09-A04 solver_determinism failed:\n${detTest.stdout}\n${detTest.stderr}`);
  }
  evidence.checks['U09-A04'] = {
    status: 'PASS',
    cargo_test_solver_determinism_exit: detTest.status,
  };

  // U09-A05: 500-asset pool p95 benchmark (<=100ms ruleset-only, <=500ms full search)
  const benchPath = path.join(opts.outDir, 'u09_a05_bench_500.json');
  const benchRes = runWithWatchdog(
    cli,
    [
      'solve-bench',
      '--pool',
      '500',
      '--repeat',
      String(opts.repeatBench),
      '--seed',
      '42',
      '--machine-id',
      opts.machineId,
      '--out',
      benchPath,
      '--pretty',
    ],
    Math.max(opts.watchdogSecs, 180),
  );
  if (benchRes.status !== 0) {
    throw new Error(`U09-A05 solve-bench failed (exit ${benchRes.status}): ${benchRes.stderr}\n${benchRes.stdout}`);
  }
  const benchJson = JSON.parse(fs.readFileSync(benchPath, 'utf8'));
  evidence.checks['U09-A05'] = {
    status: benchJson.overall_pass ? 'PASS' : 'FAIL',
    machine_id: benchJson.machine_id,
    asset_count: benchJson.asset_count,
    tag_count: benchJson.tag_count,
    track_count: benchJson.track_count,
    lock_count: benchJson.lock_count,
    feasible_runs: benchJson.feasible_runs,
    ruleset_only_p95_ms: benchJson.ruleset_only.p95_ms_thousandths / 1000,
    full_search_p95_ms: benchJson.full_search.p95_ms_thousandths / 1000,
    report_path: benchPath,
  };

  // U09-A06: Optional HTP 46-cut isolated copy check (NOT_RUN if --htp-project omitted)
  if (opts.htpProject && fs.existsSync(opts.htpProject)) {
    const origShaBefore = sha256File(opts.htpProject);
    const htpDir = path.join(opts.outDir, 'u09_a06_htp_isolated');
    fs.mkdirSync(htpDir, { recursive: true });
    const htpIso = path.join(htpDir, 'htp.project.json');
    fs.copyFileSync(opts.htpProject, htpIso);
    const htpProj = JSON.parse(fs.readFileSync(htpIso, 'utf8'));
    const htpIntent = deriveUnlockedIntent(htpProj, 'int_u09_a06_htp', 'U09-A06-HTP');
    const htpIntentPath = path.join(htpDir, 'htp_intent.json');
    fs.writeFileSync(htpIntentPath, JSON.stringify(htpIntent, null, 2));

    const htpRulesetPath = path.join(htpDir, 'htp_ruleset.json');
    if (opts.htpRuleset && fs.existsSync(opts.htpRuleset)) {
      fs.copyFileSync(opts.htpRuleset, htpRulesetPath);
    } else {
      fs.writeFileSync(
        htpRulesetPath,
        JSON.stringify(buildHtpCompatibleRuleset(htpProj), null, 2),
      );
    }

    const htpOut = path.join(htpDir, 'htp_solve_result.json');
    const htpBrA = path.join(htpDir, 'htp_branch_a.json');
    const htpSolve = runWithWatchdog(
      cli,
      [
        'solve',
        '--project',
        htpIso,
        '--intent',
        htpIntentPath,
        '--ruleset',
        htpRulesetPath,
        '--out',
        htpOut,
        '--out-branch-a',
        htpBrA,
        '--exit-zero-on-no-solution',
        '--pretty',
      ],
      opts.watchdogSecs,
    );
    if (htpSolve.status !== 0) {
      throw new Error(`U09-A06 HTP isolated solve errored: ${htpSolve.stderr}`);
    }
    const htpParsed = JSON.parse(fs.readFileSync(htpOut, 'utf8'));
    const origShaAfter = sha256File(opts.htpProject);
    if (origShaBefore !== origShaAfter) {
      throw new Error(`CRITICAL: Original HTP project SHA mutated! ${origShaBefore} -> ${origShaAfter}`);
    }
    evidence.checks['U09-A06'] = {
      status:
        (htpParsed.outcome === 'feasible' || htpParsed.outcome === 'single_solution') &&
        origShaBefore === origShaAfter
          ? 'PASS'
          : 'FAIL',
      original_htp_path: opts.htpProject,
      original_sha256_before: origShaBefore,
      original_sha256_after: origShaAfter,
      original_sha_diff_zero: origShaBefore === origShaAfter,
      htp_segment_tags_count: (htpProj.segment_tags || []).length,
      outcome: htpParsed.outcome,
      branches_generated: (htpParsed.branches || []).length,
      excluded_sources_count: (htpParsed.excluded_sources || []).length,
      all_15_invariants_clean: (htpParsed.branch_verifications || []).every(
        (v) => v.all_15_invariants_clean && v.individual_bundle_apply_ok,
      ),
    };
  } else {
    evidence.checks['U09-A06'] = {
      status: 'NOT_RUN',
      reason:
        'No --htp-project supplied or path missing; auto-pass prohibited. Supply isolated/staging HTP project path on Mac #2 to execute U09-A06.',
      expected_command:
        'node scripts/u09/run_u09_evidence.mjs --htp-project <path/to/htp_chorus_init.project.json>',
    };
  }

  // U09-A07: CLI store apply roundtrip + solve-verify + protected repo file SHA-256 invariance
  const storeDir = path.join(mvWorkDir, 'u10_handoff_store');
  const initRes = runWithWatchdog(
    cli,
    ['store', 'init', '--dir', storeDir, '--project', mvIso],
    opts.watchdogSecs,
  );
  if (initRes.status !== 0) {
    throw new Error(`U09-A07 store init failed: ${initRes.stderr}`);
  }
  const applyRes = runWithWatchdog(
    cli,
    [
      'store',
      'apply',
      '--dir',
      storeDir,
      '--intent',
      mvIntentPath,
      '--branch',
      path.join(mvWorkDir, 'branch_a.json'),
      '--request',
      path.join(mvWorkDir, 'req_a.json'),
    ],
    opts.watchdogSecs,
  );
  if (applyRes.status !== 0) {
    throw new Error(`U09-A07 store apply failed: ${applyRes.stderr}`);
  }
  const verifyRes = runWithWatchdog(
    cli,
    [
      'solve-verify',
      '--project',
      mvIso,
      '--intent',
      mvIntentPath,
      '--branch',
      path.join(mvWorkDir, 'branch_a.json'),
      '--ruleset',
      rulesetIso,
    ],
    opts.watchdogSecs,
  );
  if (verifyRes.status !== 0) {
    throw new Error(`U09-A07 solve-verify failed: ${verifyRes.stderr}`);
  }

  const protectedChecks = {};
  let allProtectedOk = true;
  for (const [rel, expected] of Object.entries(expectedProtected)) {
    const abs = path.join(REPO_ROOT, rel);
    const actual = sha256File(abs);
    const match = actual === expected;
    if (!match) allProtectedOk = false;
    protectedChecks[rel] = { expected_sha256: expected, actual_sha256: actual, match };
  }

  evidence.checks['U09-A07'] = {
    status: allProtectedOk ? 'PASS' : 'FAIL',
    u10_store_apply_exit: applyRes.status,
    solve_verify_exit: verifyRes.status,
    protected_files: protectedChecks,
  };

  const summaryPath = path.join(opts.outDir, 'U09_EVIDENCE_SUMMARY.json');
  fs.writeFileSync(summaryPath, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify({ summary_path: summaryPath, evidence }, null, 2));

  const failed = Object.entries(evidence.checks).filter(([, v]) => v.status === 'FAIL');
  if (failed.length > 0) {
    process.exit(2);
  }
}

main();
