#!/usr/bin/env node
/**
 * 몬타컷 렌더 출력 파일명 검사기 CLI.
 * 사용법:
 *   node scripts/export/cli.mjs --input samples/sample-input.json --format markdown
 *   node scripts/export/cli.mjs --input input.json --format json --output result.json
 */

import { readFile, writeFile } from "node:fs/promises";
import process from "node:process";

import { analyze, formatJson, formatMarkdown } from "./index.mjs";

class CliUsageError extends Error {
  constructor(message) {
    super(message);
    this.name = "CliUsageError";
  }
}

function takeValue(argv, index, arg) {
  const value = argv[index];
  if (value === undefined) {
    throw new CliUsageError(`옵션 ${arg}에 값이 필요합니다.`);
  }
  return value;
}

function parseArgs(argv) {
  const options = {
    input: null,
    output: null,
    format: "json",
    failOnError: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--input" || arg === "-i") {
      options.input = takeValue(argv, ++i, arg);
    } else if (arg === "--output" || arg === "-o") {
      options.output = takeValue(argv, ++i, arg);
    } else if (arg === "--format" || arg === "-f") {
      options.format = takeValue(argv, ++i, arg);
    } else if (arg === "--fail-on-error") {
      options.failOnError = true;
    } else {
      throw new CliUsageError(`알 수 없는 옵션: ${arg}`);
    }
  }
  return options;
}

function helpText() {
  return [
    "몬타컷 렌더 출력 파일명 충돌·덮어쓰기 방지 검사기",
    "",
    "옵션:",
    "  --input, -i <file>     입력 JSON 파일 (미지정 시 표준 입력)",
    "  --format, -f <format>  json | markdown (기본: json)",
    "  --output, -o <file>    출력 파일 (미지정 시 표준 출력)",
    "  --fail-on-error        오류 상태 작업이 있으면 종료 코드 1",
    "  --help, -h             도움말",
    "",
    "입력 JSON 구조: { \"jobs\": [...], \"existingFiles\": [...], \"policy\": {...} }",
    "",
  ].join("\n");
}

async function readInput(path) {
  if (path) {
    return readFile(path, "utf8");
  }
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(helpText());
    return 0;
  }

  let raw;
  try {
    raw = await readInput(options.input);
  } catch (error) {
    throw new CliUsageError(`입력 파일을 읽지 못했습니다: ${error.message}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new CliUsageError(`입력 JSON 파싱 실패: ${error.message}`);
  }

  if (!parsed || typeof parsed !== "object") {
    throw new CliUsageError("입력 JSON은 객체여야 합니다.");
  }
  const jobs = parsed.jobs;
  if (!Array.isArray(jobs)) {
    throw new CliUsageError("jobs는 배열이어야 합니다.");
  }
  const existingFiles = parsed.existingFiles ?? [];
  if (!Array.isArray(existingFiles)) {
    throw new CliUsageError("existingFiles는 배열이어야 합니다.");
  }
  const policy = parsed.policy ?? {};
  const result = analyze(jobs, existingFiles, policy);

  const format = String(options.format).toLowerCase();
  let output;
  if (format === "json") {
    output = formatJson(result) + "\n";
  } else if (format === "markdown" || format === "md") {
    output = formatMarkdown(result);
  } else {
    throw new CliUsageError(`지원하지 않는 형식: ${options.format} (json | markdown)`);
  }

  if (options.output) {
    await writeFile(options.output, output, "utf8");
  } else {
    process.stdout.write(output);
  }

  if (options.failOnError && result.summary.error > 0) {
    return 1;
  }
  return 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    process.stderr.write(`오류: ${error.message}\n`);
    process.exitCode = error instanceof CliUsageError ? 2 : 1;
  });
