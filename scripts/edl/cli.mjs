#!/usr/bin/env node
/**
 * 합성 메타데이터 JSON 파일을 읽어 JSON 또는 마크다운 검사 요약을 출력한다.
 * 사용법: node scripts/edl/cli.mjs samples/01-same-fps-25.json [--format markdown|json] [--out report.md]
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { analyzeTimeline, renderMarkdown } from './timecode-index.mjs';

function requireOptionValue(argv, index, option) {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith('-')) {
    throw new Error(`${option} 옵션 값이 필요합니다.`);
  }
  return value;
}

function parseArgs(argv) {
  const args = { input: null, format: 'markdown', out: null };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--format' || token === '-f') {
      args.format = requireOptionValue(argv, i, token);
      i += 1;
    } else if (token === '--json') {
      args.format = 'json';
    } else if (token === '--markdown' || token === '--md') {
      args.format = 'markdown';
    } else if (token === '--out' || token === '-o') {
      args.out = requireOptionValue(argv, i, token);
      i += 1;
    } else if (token === '--help' || token === '-h') {
      args.help = true;
    } else if (!args.input) {
      args.input = token;
    } else {
      throw new Error(`알 수 없는 인자입니다: ${token}`);
    }
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      '사용법: node scripts/edl/cli.mjs <input.json> [--format markdown|json] [--out <file>]',
    );
    return;
  }
  if (!args.input) {
    throw new Error('입력 JSON 파일 경로가 필요합니다.');
  }
  if (args.format !== 'markdown' && args.format !== 'json') {
    throw new Error(`지원하지 않는 출력 형식입니다: ${args.format}`);
  }
  const inputPath = resolve(args.input);
  const input = JSON.parse(readFileSync(inputPath, 'utf8'));
  const report = analyzeTimeline(input);
  const output =
    args.format === 'json' ? `${JSON.stringify(report, null, 2)}\n` : renderMarkdown(report);
  if (args.out) {
    writeFileSync(resolve(args.out), output, 'utf8');
  } else {
    process.stdout.write(output);
  }
}

try {
  main();
} catch (error) {
  console.error(`[montatimecode] ${error.code ? `${error.code}: ` : ''}${error.message}`);
  process.exitCode = 1;
}
