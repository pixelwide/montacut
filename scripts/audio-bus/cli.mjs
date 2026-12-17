#!/usr/bin/env node
// CLI: 합성 샘플 또는 입력 JSON 파일을 검사해 JSON/마크다운으로 출력한다.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { analyzeBusMatrix } from './analyzer.mjs';
import { formatBatchMarkdown, formatResultJson, formatResultMarkdown } from './format.mjs';
import { SAMPLES, getSample } from './samples.mjs';

function printHelp() {
  const lines = [
    '사용법:',
    '  node cli.mjs --all [--format markdown|json]',
    '  node cli.mjs --sample <id> [--format markdown|json]',
    '  node cli.mjs --input <file.json> [--format markdown|json]',
    '  node cli.mjs --list',
    '',
    `샘플 ID: ${SAMPLES.map((s) => s.id).join(', ')}`,
  ];
  process.stdout.write(`${lines.join('\n')}\n`);
}

function parseArgs(argv) {
  const args = { all: false, list: false, sample: null, input: null, format: 'markdown', help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--all') args.all = true;
    else if (token === '--list') args.list = true;
    else if (token === '--help' || token === '-h') args.help = true;
    else if (token === '--sample') {
      i += 1;
      args.sample = argv[i] ?? null;
    } else if (token === '--input') {
      i += 1;
      args.input = argv[i] ?? null;
    } else if (token === '--format') {
      i += 1;
      const value = argv[i] ?? '';
      args.format = value === 'json' ? 'json' : value === 'md' ? 'markdown' : value;
    } else {
      throw new Error(`알 수 없는 인자: ${token}`);
    }
  }
  return args;
}

export function runCli(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    return 2;
  }

  if (args.help || (!args.all && !args.list && !args.sample && !args.input)) {
    printHelp();
    return 0;
  }
  if (args.format !== 'json' && args.format !== 'markdown') {
    process.stderr.write(`지원하지 않는 format: ${args.format}\n`);
    return 2;
  }
  if (args.list) {
    for (const sample of SAMPLES) {
      process.stdout.write(`${sample.id}\t${sample.name}\n`);
    }
    return 0;
  }

  try {
    if (args.all) {
      const results = SAMPLES.map((sample) => analyzeBusMatrix(sample));
      if (args.format === 'json') {
        process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
      } else {
        process.stdout.write(`${formatBatchMarkdown(results)}\n`);
      }
      return 0;
    }

    if (args.sample) {
      const sample = getSample(args.sample);
      if (!sample) {
        process.stderr.write(`알 수 없는 샘플 ID: ${args.sample}\n`);
        return 2;
      }
      const result = analyzeBusMatrix(sample);
      if (args.format === 'json') process.stdout.write(`${formatResultJson(result)}\n`);
      else process.stdout.write(`${formatResultMarkdown(result)}\n`);
      return 0;
    }

    if (args.input) {
      const raw = readFileSync(args.input, 'utf8');
      const input = JSON.parse(raw);
      const result = analyzeBusMatrix(input);
      if (args.format === 'json') process.stdout.write(`${formatResultJson(result)}\n`);
      else process.stdout.write(`${formatResultMarkdown(result)}\n`);
      return 0;
    }
  } catch (error) {
    process.stderr.write(`실행 오류: ${error.message}\n`);
    return 2;
  }

  return 0;
}

const isDirectRun = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isDirectRun) {
  process.exitCode = runCli();
}
