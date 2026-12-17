#!/usr/bin/env node
/**
 * CLI: 합성 타임라인 JSON을 읽어 JSON 또는 마크다운 요약을 출력한다.
 * 사용법:
 *   node cli.mjs <input.json> [--format json|markdown] [--strict]
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { analyzeTimeline } from './analyze.mjs';

function parseArgs(argv) {
  const args = { file: null, format: 'markdown', strict: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--format') {
      args.format = argv[i + 1];
      i += 1;
    } else if (token.startsWith('--format=')) {
      args.format = token.slice('--format='.length);
    } else if (token === '--json') {
      args.format = 'json';
    } else if (token === '--markdown') {
      args.format = 'markdown';
    } else if (token === '--strict') {
      args.strict = true;
    } else if (token === '--help' || token === '-h') {
      args.help = true;
    } else if (!args.file) {
      args.file = token;
    } else {
      throw new Error(`알 수 없는 인자입니다: ${token}`);
    }
  }
  return args;
}

function usage() {
  return [
    '사용법: node cli.mjs <input.json> [--format json|markdown] [--strict]',
    '',
    '  --format json       분석 결과 JSON 전체 출력',
    '  --format markdown   마크다운 요약 출력 (기본값)',
    '  --strict            전체 상태가 pass가 아니면 종료 코드 1',
  ].join('\n');
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n${usage()}\n`);
    process.exitCode = 1;
    return;
  }

  if (args.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  if (!args.file) {
    process.stderr.write(`입력 파일이 필요합니다.\n${usage()}\n`);
    process.exitCode = 1;
    return;
  }
  if (args.format !== 'json' && args.format !== 'markdown') {
    process.stderr.write(`지원하지 않는 형식입니다: ${args.format}\n`);
    process.exitCode = 1;
    return;
  }

  let input;
  try {
    const raw = readFileSync(resolve(args.file), 'utf8');
    input = JSON.parse(raw);
  } catch (error) {
    process.stderr.write(`입력 파일을 읽거나 파싱하지 못했습니다: ${error.message}\n`);
    process.exitCode = 1;
    return;
  }

  let result;
  try {
    result = analyzeTimeline(input);
  } catch (error) {
    process.stderr.write(`분석 중 오류가 발생했습니다: ${error.message}\n`);
    process.exitCode = 1;
    return;
  }

  if (args.format === 'json') {
    const { markdown, ...jsonResult } = result;
    process.stdout.write(`${JSON.stringify(jsonResult, null, 2)}\n`);
  } else {
    process.stdout.write(result.markdown);
  }

  if (args.strict && result.status !== 'pass') {
    process.exitCode = 1;
  }
}

main();
