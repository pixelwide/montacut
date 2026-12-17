#!/usr/bin/env node
// CLI 진입점: 입력 JSON 파일을 검사해 JSON 또는 마크다운으로 출력한다.

import { readFile } from "node:fs/promises";
import process from "node:process";
import { validateEffectPreset } from "./validator.mjs";
import { formatJson, formatMarkdown } from "./report.mjs";

const HELP = `사용법: node cli.mjs <입력.json> [--format json|markdown]

옵션:
  --format json       판정 JSON 출력 (기본값)
  --format markdown   마크다운 요약 출력
  --help, -h          이 도움말 출력

종료 코드:
  0  통과 또는 경고 (오류 없음)
  1  오류 판정 있음
  2  사용법·파일 읽기·JSON 파싱 오류
`;

async function readInput(path) {
  if (path === "-") {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    return Buffer.concat(chunks).toString("utf8");
  }
  return readFile(path, "utf8");
}

async function main(argv) {
  let format = "json";
  let filePath = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      process.stdout.write(HELP);
      return 0;
    }
    if (arg === "--format") {
      const value = argv[i + 1];
      if (value === undefined) {
        process.stderr.write("--format 값이 필요합니다.\n");
        return 2;
      }
      i += 1;
      if (value !== "json" && value !== "markdown") {
        process.stderr.write(`지원하지 않는 형식: ${value}\n`);
        return 2;
      }
      format = value;
      continue;
    }
    if (arg.startsWith("--format=")) {
      const value = arg.slice("--format=".length);
      if (value !== "json" && value !== "markdown") {
        process.stderr.write(`지원하지 않는 형식: ${value}\n`);
        return 2;
      }
      format = value;
      continue;
    }
    if (arg.startsWith("-") && arg !== "-") {
      process.stderr.write(`알 수 없는 옵션: ${arg}\n`);
      return 2;
    }
    if (filePath === null) {
      filePath = arg;
      continue;
    }
    process.stderr.write("입력 파일은 하나만 지정할 수 있습니다.\n");
    return 2;
  }

  if (filePath === null) {
    process.stderr.write(HELP);
    return 2;
  }

  let raw;
  try {
    raw = await readInput(filePath);
  } catch (error) {
    process.stderr.write(`파일을 읽을 수 없습니다: ${filePath} (${error.message})\n`);
    return 2;
  }

  let input;
  try {
    input = JSON.parse(raw);
  } catch (error) {
    process.stderr.write(`JSON 파싱 오류: ${error.message}\n`);
    return 2;
  }

  const result = validateEffectPreset(input);
  const output = format === "markdown" ? formatMarkdown(result) : formatJson(result);
  process.stdout.write(output);
  return result.verdict === "error" ? 1 : 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    process.stderr.write(`예기치 않은 오류: ${error.message}\n`);
    process.exitCode = 2;
  }
);
