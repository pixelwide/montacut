#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildRecoveryPlan } from './planner.mjs';
import { renderMarkdown } from './markdown.mjs';

const USAGE = `사용법: node scripts/autosave/cli.mjs <input.json | -> [--format json|markdown] [--out <file>]

옵션:
  --format json|markdown   출력 형식 (기본값: json)
  --out <file>             출력 파일 경로 (미지정 시 표준출력)
  --help                   도움말 표시`;

export function parseArgs(argv) {
  const options = { input: null, format: 'json', out: null, help: false };
  const args = [...argv];
  while (args.length > 0) {
    const arg = args.shift();
    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--format') {
      if (args.length === 0) throw new Error('--format 값이 필요합니다.');
      options.format = args.shift();
    } else if (arg.startsWith('--format=')) {
      options.format = arg.slice('--format='.length);
    } else if (arg === '--out') {
      if (args.length === 0) throw new Error('--out 값이 필요합니다.');
      options.out = args.shift();
    } else if (arg.startsWith('--out=')) {
      options.out = arg.slice('--out='.length);
    } else if (arg.startsWith('-') && arg !== '-') {
      throw new Error(`알 수 없는 옵션: ${arg}`);
    } else if (options.input === null) {
      options.input = arg;
    } else {
      throw new Error(`입력 파일은 하나만 지정할 수 있습니다: ${arg}`);
    }
  }

  if (options.help) return options;
  if (!options.input) throw new Error('입력 파일 경로(또는 -)가 필요합니다.');
  if (options.format !== 'json' && options.format !== 'markdown') {
    throw new Error(`지원하지 않는 출력 형식입니다: ${options.format}`);
  }
  if (options.out === '') {
    throw new Error('--out 경로가 비어 있습니다.');
  }
  return options;
}

export function runCli(argv, io = {}) {
  const stdout = io.stdout ?? ((text) => process.stdout.write(text));
  const stderr = io.stderr ?? ((text) => process.stderr.write(text));
  const readStdin =
    io.readStdin ?? (() => fs.readFileSync(0, 'utf8'));

  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    stderr(`${error.message}\n${USAGE}\n`);
    return 1;
  }

  if (options.help) {
    stdout(`${USAGE}\n`);
    return 0;
  }

  let text;
  try {
    text =
      options.input === '-'
        ? readStdin()
        : fs.readFileSync(path.resolve(options.input), 'utf8');
  } catch (error) {
    stderr(`입력 파일을 읽을 수 없습니다: ${error.message}\n`);
    return 1;
  }

  let rawInput;
  try {
    rawInput = JSON.parse(text);
  } catch (error) {
    stderr(`입력 JSON을 파싱할 수 없습니다: ${error.message}\n`);
    return 1;
  }

  let plan;
  try {
    plan = buildRecoveryPlan(rawInput);
  } catch (error) {
    stderr(`입력 검증 실패: ${error.message}\n`);
    return 1;
  }

  const output =
    options.format === 'markdown'
      ? renderMarkdown(plan)
      : `${JSON.stringify(plan, null, 2)}\n`;

  if (options.out) {
    try {
      fs.writeFileSync(path.resolve(options.out), output, 'utf8');
    } catch (error) {
      stderr(`출력 파일을 쓸 수 없습니다: ${error.message}\n`);
      return 1;
    }
  } else {
    stdout(output);
  }
  return 0;
}

function isDirectRun() {
  if (!process.argv[1]) return false;
  return import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
}

if (isDirectRun()) {
  process.exitCode = runCli(process.argv.slice(2));
}
