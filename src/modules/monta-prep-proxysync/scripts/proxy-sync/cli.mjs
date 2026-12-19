#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { analyzeBatch, analyzeCase, renderMarkdownReport } from './index.mjs';
import { SAMPLES } from '../../samples/samples.mjs';

const USAGE = `사용법: node scripts/proxy-sync/cli.mjs [입력.json] [--json]

옵션:
  --json      JSON 형식으로 출력 (미지정 시 마크다운 요약)
  -h, --help  도움말 출력

입력 파일을 생략하면 내장 합성 샘플 12건을 분석합니다.
입력 파일에는 케이스 객체 1건 또는 케이스 배열을 JSON으로 넣습니다.

종료 코드:
  0  분석 완료 (판정과 무관)
  2  사용법/입력/파싱 오류
`;

function parseArgs(argv) {
  let inputPath = null;
  let asJson = false;
  for (const arg of argv) {
    if (arg === '--json') {
      asJson = true;
    } else if (arg === '-h' || arg === '--help') {
      return { help: true };
    } else if (arg.startsWith('-')) {
      return { error: `알 수 없는 옵션: ${arg}` };
    } else if (inputPath === null) {
      inputPath = arg;
    } else {
      return { error: `예상치 못한 인자: ${arg}` };
    }
  }
  return { inputPath, asJson };
}

function main(argv) {
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (args.error) {
    process.stderr.write(`${args.error}\n\n${USAGE}`);
    return 2;
  }

  let result;
  if (args.inputPath !== null) {
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(args.inputPath, 'utf8'));
    } catch (error) {
      process.stderr.write(`입력 파일을 읽거나 파싱하지 못했습니다: ${error.message}\n`);
      return 2;
    }
    result = Array.isArray(parsed) ? analyzeBatch(parsed) : analyzeCase(parsed);
  } else {
    const inputs = SAMPLES.map(({ expected, ...rest }) => rest);
    result = analyzeBatch(inputs);
  }

  if (args.asJson) {
    console.log(JSON.stringify(result, null, 2));
  } else if (Array.isArray(result.results)) {
    console.log(renderMarkdownReport(result));
  } else {
    console.log(renderMarkdownReport([result]));
  }
  return 0;
}

process.exitCode = main(process.argv.slice(2));
