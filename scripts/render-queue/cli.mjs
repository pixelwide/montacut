#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { planQueue, renderJson, renderMarkdown } from "./index.mjs";

function usage() {
  return [
    "사용법: node cli.mjs <작업목록.json> [옵션]",
    "",
    "옵션:",
    "  --slots N                 동시 실행 슬롯 수 (기본 2)",
    "  --now ISO                 기준 시각 (기본 현재 시각)",
    "  --promote-window S        마감 임박 승격 창(초) (기본 900)",
    "  --retry-base S            재시도 기본 백오프(초) (기본 5)",
    "  --retry-cap S             재시도 백오프 상한(초) (기본 15)",
    "  --max-retries N           최대 재시도 횟수 (기본 4)",
    "  --format md|json          출력 형식 (기본 md)",
    "  --out PATH                결과를 파일로 저장",
  ].join("\n");
}

function parseArgs(argv) {
  const args = { file: null, options: {}, format: "md", out: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      i += 1;
      if (i >= argv.length) throw new Error(`${arg} 옵션에 값이 필요합니다.`);
      return argv[i];
    };
    if (arg === "--slots") args.options.slots = Number(next());
    else if (arg === "--now") args.options.now = next();
    else if (arg === "--promote-window") args.options.promotionWindowSeconds = Number(next());
    else if (arg === "--promote-boost") args.options.promotionBoost = Number(next());
    else if (arg === "--retry-base") args.options.retryBaseSeconds = Number(next());
    else if (arg === "--retry-cap") args.options.retryCapSeconds = Number(next());
    else if (arg === "--max-retries") args.options.maxRetries = Number(next());
    else if (arg === "--format") args.format = next();
    else if (arg === "--out") args.out = next();
    else if (arg === "--help" || arg === "-h") {
      args.help = true;
    } else if (arg.startsWith("-")) {
      throw new Error(`알 수 없는 옵션: ${arg}`);
    } else if (!args.file) {
      args.file = arg;
    } else {
      throw new Error(`예상치 못한 인자: ${arg}`);
    }
  }
  return args;
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    console.error(usage());
    process.exitCode = 1;
    return;
  }

  if (args.help) {
    console.log(usage());
    return;
  }
  if (!args.file) {
    console.error("작업 목록 JSON 파일을 지정하세요.");
    console.error(usage());
    process.exitCode = 1;
    return;
  }
  if (args.format !== "md" && args.format !== "json") {
    console.error("--format 은 md 또는 json 이어야 합니다.");
    process.exitCode = 1;
    return;
  }

  let input;
  try {
    input = JSON.parse(readFileSync(args.file, "utf8"));
  } catch (error) {
    console.error(`입력 파일을 읽지 못했습니다: ${error.message}`);
    process.exitCode = 1;
    return;
  }

  let rawJobs;
  let options = { ...args.options };
  if (Array.isArray(input)) {
    rawJobs = input;
  } else if (input && typeof input === "object" && Array.isArray(input.jobs)) {
    rawJobs = input.jobs;
    options = { ...(input.options ?? {}), ...options };
    if (input.now !== undefined && args.options.now === undefined) options.now = input.now;
  } else {
    console.error("입력 JSON은 작업 배열이거나 { jobs: [...] } 형태여야 합니다.");
    process.exitCode = 1;
    return;
  }

  const plan = planQueue(rawJobs, options);
  const output = args.format === "json" ? renderJson(plan) : `${renderMarkdown(plan)}\n`;

  if (args.out) {
    writeFileSync(args.out, output, "utf8");
    console.log(`저장 완료: ${args.out} (판정: ${plan.verdict})`);
  } else {
    process.stdout.write(output);
  }

  // 오류 판정은 계획 자체를 정상 출력하므로 종료 코드 0을 유지한다.
}

main();
