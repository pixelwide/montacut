#!/usr/bin/env node
import fs from "node:fs";
import process from "node:process";
import { validateMontage } from "./validator.mjs";
import { formatJson, formatMarkdown } from "./report.mjs";

const USAGE = `사용법:
  node cli.mjs <입력.json> [--format json|markdown]

옵션:
  --format, -f   출력 형식 (기본값: json)
  --markdown     마크다운 요약 출력
  --json         JSON 결과 출력
  --help, -h     도움말

종료 코드:
  0  통과 또는 경고 (오류 없음)
  1  오류 판정 있음
  2  사용법/파일/JSON 파싱 오류
`;

function parseArgs(argv) {
  let file = null;
  let format = "json";

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      return { help: true };
    }
    if (arg === "--format" || arg === "-f") {
      const value = argv[i + 1];
      if (!value) throw new Error("--format 값이 필요합니다.");
      format = value;
      i += 1;
      continue;
    }
    if (arg === "--markdown" || arg === "--md") {
      format = "markdown";
      continue;
    }
    if (arg === "--json") {
      format = "json";
      continue;
    }
    if (arg.startsWith("-")) {
      throw new Error(`알 수 없는 옵션: ${arg}`);
    }
    if (file === null) {
      file = arg;
    } else {
      throw new Error(`입력 파일은 하나만 지정할 수 있습니다: ${arg}`);
    }
  }

  if (!["json", "markdown"].includes(format)) {
    throw new Error(`지원하지 않는 출력 형식: ${format}`);
  }
  if (!file) {
    throw new Error("입력 JSON 파일 경로가 필요합니다.");
  }
  return { help: false, file, format };
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`${err.message}\n\n${USAGE}`);
    process.exitCode = 2;
    return;
  }

  if (args.help) {
    process.stdout.write(USAGE);
    return;
  }

  let input;
  try {
    const raw = fs.readFileSync(args.file, "utf8");
    input = JSON.parse(raw);
  } catch (err) {
    process.stderr.write(`입력 파일을 읽거나 JSON을 파싱하지 못했습니다: ${err.message}\n`);
    process.exitCode = 2;
    return;
  }

  const result = validateMontage(input);
  const output =
    args.format === "markdown" ? formatMarkdown(result) : formatJson(result);
  process.stdout.write(`${output}\n`);
  process.exitCode = result.ok ? 0 : 1;
}

main();
