#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { analyzeProject, renderJson, renderMarkdown } from './index.mjs';

const USAGE = `사용법: node scripts/color/cli.mjs <입력.json> [--format json|markdown] [--out <파일>]

옵션:
  --format json|markdown  출력 형식 (기본값: json)
  --out <파일>            결과를 파일로 저장 (미지정 시 표준출력)
  -h, --help              도움말 출력

종료 코드:
  0  오류 없음 (통과 또는 경고만 있음)
  1  오류 판정이 하나 이상 있음
  2  사용법/입력/파싱 오류
`;

function parseArgs(argv) {
  let inputPath = null;
  let format = 'json';
  let outPath = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      return { help: true };
    }
    if (arg === '--format') {
      const value = argv[i + 1];
      if (value == null) {
        return { error: '--format 값이 필요합니다.' };
      }
      format = value;
      i += 1;
      continue;
    }
    if (arg === '--out') {
      const value = argv[i + 1];
      if (value == null) {
        return { error: '--out 경로가 필요합니다.' };
      }
      outPath = value;
      i += 1;
      continue;
    }
    if (arg.startsWith('-')) {
      return { error: `알 수 없는 옵션: ${arg}` };
    }
    if (inputPath == null) {
      inputPath = arg;
      continue;
    }
    return { error: `예상치 못한 인자: ${arg}` };
  }

  if (inputPath == null) {
    return { error: '입력 JSON 파일 경로가 필요합니다.' };
  }
  if (format !== 'json' && format !== 'markdown') {
    return { error: `지원하지 않는 출력 형식: ${format}` };
  }
  if (outPath != null && outPath === '') {
    return { error: '--out 경로가 비어 있습니다.' };
  }
  return { inputPath, format, outPath };
}

function main(argv) {
  const parsed = parseArgs(argv);
  if (parsed.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (parsed.error) {
    process.stderr.write(`${parsed.error}\n\n${USAGE}`);
    return 2;
  }

  let input;
  try {
    const text = readFileSync(parsed.inputPath, 'utf8');
    input = JSON.parse(text);
  } catch (error) {
    process.stderr.write(`입력 파일을 읽거나 파싱하지 못했습니다: ${error.message}\n`);
    return 2;
  }

  let report;
  try {
    report = analyzeProject(input);
  } catch (error) {
    process.stderr.write(`입력 구조가 올바르지 않습니다: ${error.message}\n`);
    return 2;
  }

  const output =
    parsed.format === 'markdown' ? renderMarkdown(report) : renderJson(report);

  if (parsed.outPath) {
    try {
      writeFileSync(parsed.outPath, `${output}\n`, 'utf8');
    } catch (error) {
      process.stderr.write(`출력 파일을 쓰지 못했습니다: ${error.message}\n`);
      return 2;
    }
  } else {
    process.stdout.write(`${output}\n`);
  }

  return report.status === 'error' ? 1 : 0;
}

process.exitCode = main(process.argv.slice(2));
