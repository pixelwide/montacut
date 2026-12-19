#!/usr/bin/env node
/**
 * CLI: 합성 입력 JSON 파일을 검사해 JSON 또는 마크다운으로 출력한다.
 *
 * 사용법:
 *   node scripts/speaker/cli.mjs <input.json> [--format md|json] [--out <path>]
 *
 * 종료 코드:
 *   0 = 통과 또는 경고
 *   1 = 오류 판정
 *   2 = 입력/사용법 오류
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { SchemaError } from './schema.mjs';
import { analyze, formatJson, formatMarkdown } from './report.mjs';

function parseArgs(argv) {
  const args = { inputPath: null, format: 'md', outPath: null };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--format') {
      const value = argv[i + 1];
      if (value !== 'md' && value !== 'json') {
        throw new SchemaError('--format 값은 md 또는 json 이어야 합니다.');
      }
      args.format = value;
      i += 1;
    } else if (token === '--out') {
      const value = argv[i + 1];
      if (!value) {
        throw new SchemaError('--out 뒤에 파일 경로가 필요합니다.');
      }
      args.outPath = value;
      i += 1;
    } else if (token.startsWith('--')) {
      throw new SchemaError(`알 수 없는 옵션: ${token}`);
    } else if (args.inputPath === null) {
      args.inputPath = token;
    } else {
      throw new SchemaError(`불필요한 인자: ${token}`);
    }
  }
  if (args.inputPath === null) {
    throw new SchemaError(
      '사용법: node scripts/speaker/cli.mjs <input.json> [--format md|json] [--out <path>]',
    );
  }
  return args;
}

export function runCli(argv) {
  const args = parseArgs(argv);
  let raw;
  try {
    raw = readFileSync(args.inputPath, 'utf8');
  } catch (error) {
    throw new SchemaError(`입력 파일을 읽을 수 없습니다: ${args.inputPath}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new SchemaError(`입력 JSON 파싱 실패: ${error.message}`);
  }
  const report = analyze(parsed);
  const output =
    args.format === 'json' ? formatJson(report) : formatMarkdown(report);
  if (args.outPath) {
    writeFileSync(args.outPath, output, 'utf8');
  } else {
    process.stdout.write(output);
  }
  return { report, output, exitCode: report.summary.status === 'error' ? 1 : 0 };
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  try {
    const { exitCode } = runCli(process.argv.slice(2));
    process.exitCode = exitCode;
  } catch (error) {
    process.stderr.write(
      `${error instanceof SchemaError ? '입력 오류' : '실행 오류'}: ${error.message}\n`,
    );
    process.exitCode = 2;
  }
}
