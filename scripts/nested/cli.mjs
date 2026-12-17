#!/usr/bin/env node
/**
 * CLI: 계획 JSON을 읽어 JSON 보고서 또는 마크다운 요약을 출력한다.
 *
 * 사용법:
 *   node cli.mjs <plan.json> [--format json|md] [--max-depth N] [--out FILE]
 *   cat plan.json | node cli.mjs - --format md
 */
import fs from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { inspectPlan } from './inspect.mjs';
import { renderMarkdown } from './render.mjs';

function usage() {
  return [
    '사용법: node cli.mjs <plan.json|-> [옵션]',
    '',
    '옵션:',
    '  --format json|md   출력 형식 (기본값: json)',
    '  --max-depth N      중첩 깊이 상한 재정의 (기본값: 계획 옵션 또는 3)',
    '  --out FILE         결과를 파일로 저장',
    '  -h, --help         도움말',
  ].join('\n');
}

function parseArgs(argv) {
  const args = { file: null, format: 'json', maxDepth: undefined, out: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '-h' || token === '--help') {
      args.help = true;
    } else if (token === '--format') {
      args.format = argv[i + 1];
      i += 1;
    } else if (token.startsWith('--format=')) {
      args.format = token.slice('--format='.length);
    } else if (token === '--max-depth') {
      args.maxDepth = Number(argv[i + 1]);
      i += 1;
    } else if (token.startsWith('--max-depth=')) {
      args.maxDepth = Number(token.slice('--max-depth='.length));
    } else if (token === '--out') {
      args.out = argv[i + 1];
      i += 1;
    } else if (token.startsWith('--out=')) {
      args.out = token.slice('--out='.length);
    } else if (token === '-') {
      args.file = '-';
    } else if (!token.startsWith('-') && args.file === null) {
      args.file = token;
    } else {
      throw new Error(`알 수 없는 인자: ${token}`);
    }
  }
  return args;
}

function readInput(file) {
  if (!file || file === '-') {
    return fs.readFileSync(0, 'utf8');
  }
  return fs.readFileSync(file, 'utf8');
}

export function runCli(argv = process.argv.slice(2), io = { stdout: process.stdout, stderr: process.stderr }) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    io.stderr.write(`${error.message}\n${usage()}\n`);
    return 1;
  }
  if (args.help) {
    io.stdout.write(`${usage()}\n`);
    return 0;
  }
  if (!args.file) {
    io.stderr.write(`입력 파일이 필요합니다.\n${usage()}\n`);
    return 1;
  }
  if (args.format !== 'json' && args.format !== 'md') {
    io.stderr.write(`지원하지 않는 형식입니다: ${args.format} (json 또는 md)\n`);
    return 1;
  }
  if (args.maxDepth !== undefined && !Number.isFinite(args.maxDepth)) {
    io.stderr.write('--max-depth 값이 숫자가 아닙니다.\n');
    return 1;
  }

  let plan;
  try {
    plan = JSON.parse(readInput(args.file));
  } catch (error) {
    io.stderr.write(`입력 JSON을 읽지 못했습니다: ${error.message}\n`);
    return 1;
  }

  let report;
  try {
    const options = args.maxDepth !== undefined ? { maxDepth: args.maxDepth } : {};
    report = inspectPlan(plan, options);
  } catch (error) {
    io.stderr.write(`계획 검사에 실패했습니다: ${error.message}\n`);
    return 1;
  }

  const output = args.format === 'md' ? renderMarkdown(report) : `${JSON.stringify(report, null, 2)}\n`;
  if (args.out) {
    try {
      fs.writeFileSync(args.out, output, 'utf8');
    } catch (error) {
      io.stderr.write(`출력 파일을 쓰지 못했습니다: ${error.message}\n`);
      return 1;
    }
  } else {
    io.stdout.write(output);
  }
  return 0;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1]);
if (isMain) {
  process.exitCode = runCli();
}
