#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { inspectTimeline } from './inspect.mjs';
import { formatMarkdown } from './markdown.mjs';

function usage() {
  return [
    '사용법: node cli.mjs <input.json | -> [--format json|markdown] [--out <file>]',
    '',
    '  <input.json>  합성 입력 JSON 파일 경로. "-"이면 표준 입력을 읽습니다.',
    '  --format      출력 형식 (기본: json). markdown 또는 md 별칭 지원.',
    '  --out         결과를 표준 출력 대신 파일에 저장합니다.',
    '  --help        이 도움말을 출력합니다.',
    '',
    '종료 코드: 0 = 통과/경고, 2 = 오류 판정, 1 = 사용법/입력 오류',
  ].join('\n');
}

function parseArgs(argv) {
  const options = { input: null, format: 'json', out: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--format') {
      options.format = argv[++i] ?? '';
    } else if (arg.startsWith('--format=')) {
      options.format = arg.slice('--format='.length);
    } else if (arg === '--out') {
      options.out = argv[++i] ?? '';
    } else if (arg.startsWith('--out=')) {
      options.out = arg.slice('--out='.length);
    } else if (arg.startsWith('-') && arg !== '-') {
      throw new Error(`알 수 없는 옵션입니다: ${arg}`);
    } else if (options.input === null) {
      options.input = arg;
    } else {
      throw new Error(`입력 경로가 여러 개입니다: ${arg}`);
    }
  }
  return options;
}

function normalizeFormat(format) {
  const value = String(format).toLowerCase();
  if (value === 'json') return 'json';
  if (value === 'markdown' || value === 'md') return 'markdown';
  return null;
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n${usage()}\n`);
    process.exitCode = 1;
    return;
  }

  if (options.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }

  const format = normalizeFormat(options.format);
  if (!format) {
    process.stderr.write(`지원하지 않는 출력 형식입니다: ${options.format}\n${usage()}\n`);
    process.exitCode = 1;
    return;
  }

  if (options.input === null) {
    process.stderr.write(`입력 경로가 필요합니다.\n${usage()}\n`);
    process.exitCode = 1;
    return;
  }

  let raw;
  try {
    raw = options.input === '-' ? readFileSync(0, 'utf8') : readFileSync(options.input, 'utf8');
  } catch (error) {
    process.stderr.write(`입력을 읽을 수 없습니다: ${error.message}\n`);
    process.exitCode = 1;
    return;
  }

  let input;
  try {
    const parsed = JSON.parse(raw);
    // 샘플 래퍼({ id, input: {...} })로 감싼 파일도 그대로 받아들인다.
    input =
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      parsed.sequence === undefined &&
      parsed.input &&
      typeof parsed.input === 'object'
        ? parsed.input
        : parsed;
  } catch (error) {
    process.stderr.write(`JSON 파싱에 실패했습니다: ${error.message}\n`);
    process.exitCode = 1;
    return;
  }

  const result = inspectTimeline(input);
  const output = format === 'markdown' ? formatMarkdown(result) : `${JSON.stringify(result, null, 2)}\n`;

  if (options.out) {
    try {
      writeFileSync(options.out, output, 'utf8');
    } catch (error) {
      process.stderr.write(`출력 파일을 쓸 수 없습니다: ${error.message}\n`);
      process.exitCode = 1;
      return;
    }
  } else {
    process.stdout.write(output);
  }

  if (result.summary.status === 'error') {
    process.exitCode = 2;
  }
}

main();
