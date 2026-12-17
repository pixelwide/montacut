#!/usr/bin/env node
// 합성 샘플 실행 CLI: node cli.mjs [--format json|md|both] [--sample <id>] [--file <path>]

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { buildReport, formatJson, formatMarkdown } from './report.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultSamplesPath = path.join(__dirname, 'data', 'samples.json');

function parseArgs(argv) {
  const args = { format: 'both', sample: null, file: defaultSamplesPath };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--format') {
      args.format = argv[i + 1] ?? 'both';
      i += 1;
    } else if (arg === '--sample') {
      args.sample = argv[i + 1] ?? null;
      i += 1;
    } else if (arg === '--file') {
      args.file = argv[i + 1] ?? defaultSamplesPath;
      i += 1;
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const raw = await readFile(args.file, 'utf8');
  const parsed = JSON.parse(raw);
  let samples = Array.isArray(parsed) ? parsed : parsed.samples;
  if (!Array.isArray(samples)) {
    throw new Error('샘플 파일은 배열 또는 { samples: [...] } 형식이어야 합니다.');
  }
  if (args.sample) {
    samples = samples.filter((s) => s.id === args.sample);
    if (samples.length === 0) {
      throw new Error(`해당 id의 샘플이 없습니다: ${args.sample}`);
    }
  }
  const report = buildReport(samples);

  if (args.format === 'json') {
    process.stdout.write(formatJson(report));
  } else if (args.format === 'md') {
    process.stdout.write(formatMarkdown(report));
  } else {
    process.stdout.write(formatMarkdown(report));
    process.stdout.write('\n');
    process.stdout.write(formatJson(report));
  }
}

main().catch((err) => {
  process.stderr.write(`오류: ${err.message}\n`);
  process.exitCode = 1;
});
