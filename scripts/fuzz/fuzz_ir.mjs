#!/usr/bin/env node
/**
 * CLI for the Montacut IR command fuzz harness.
 *
 * Examples:
 *   node scripts/fuzz/fuzz_ir.mjs --seed 20261215 --steps 80 --runs 5
 *   node scripts/fuzz/fuzz_ir.mjs --seed 20261215 --steps 60 --runs 1 \
 *     --fault overlap --json --out /tmp/cb-fuzz-report.json
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FAULT_KINDS, formatReportText, runFuzz } from './runner.mjs';

const SCRIPT = fileURLToPath(import.meta.url);

export function parseArgs(argv) {
  const args = argv.slice(2);
  const opts = {
    seed: 20261215,
    steps: 80,
    runs: 5,
    fault: null,
    out: null,
    json: false,
    shrink: true,
    help: false,
  };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--seed' && i + 1 < args.length) {
      const raw = args[++i];
      opts.seed = /^-?\d+$/.test(raw) ? Number(raw) : raw;
    } else if (arg === '--steps' && i + 1 < args.length) {
      opts.steps = Number(args[++i]);
    } else if (arg === '--runs' && i + 1 < args.length) {
      opts.runs = Number(args[++i]);
    } else if (arg === '--fault' && i + 1 < args.length) {
      opts.fault = args[++i];
    } else if (arg === '--out' && i + 1 < args.length) {
      opts.out = path.resolve(args[++i]);
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--no-shrink') {
      opts.shrink = false;
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }
  return opts;
}

export function main(argv = process.argv) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    console.error(String(err.message ?? err));
    return 2;
  }
  if (opts.help) {
    console.log(
      [
        'Usage: node scripts/fuzz/fuzz_ir.mjs [options]',
        '  --seed <int|string>   deterministic seed (default 20261215)',
        '  --steps <n>           commands per run (default 80)',
        '  --runs <n>            independent runs (default 5)',
        `  --fault <kind>        inject one CorruptState fault (${FAULT_KINDS.join('|')})`,
        '  --out <file>          write JSON report',
        '  --json                print JSON report to stdout',
        '  --no-shrink           disable failure shrinking',
        '  --help                show this help',
      ].join('\n')
    );
    return 0;
  }
  if (!Number.isInteger(opts.steps) || opts.steps < 0 || !Number.isInteger(opts.runs) || opts.runs < 1) {
    console.error('steps must be >= 0 and runs must be >= 1');
    return 2;
  }
  if (opts.fault !== null && !FAULT_KINDS.includes(opts.fault)) {
    console.error(`unknown fault kind: ${opts.fault} (expected ${FAULT_KINDS.join('|')})`);
    return 2;
  }

  const report = runFuzz({
    seed: opts.seed,
    steps: opts.steps,
    runs: opts.runs,
    fault: opts.fault,
    shrink: opts.shrink,
  });

  if (opts.out) {
    fs.mkdirSync(path.dirname(opts.out), { recursive: true });
    fs.writeFileSync(opts.out, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }
  if (opts.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    console.log(formatReportText(report));
    if (opts.out) console.log(`report: ${opts.out}`);
  }
  return report.ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(SCRIPT)) {
  process.exitCode = main();
}
