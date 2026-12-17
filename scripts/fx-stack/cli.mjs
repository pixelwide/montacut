#!/usr/bin/env node
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { analyzePlan } from "./analyzer.mjs";
import { renderJson, renderMarkdown } from "./render.mjs";

function parseArgs(argv) {
  const options = { format: "md", out: null, input: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--format" || arg === "-f") {
      options.format = argv[++i] ?? "md";
    } else if (arg === "--out" || arg === "-o") {
      options.out = argv[++i] ?? null;
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (!arg.startsWith("-") && options.input === null) {
      options.input = arg;
    }
  }
  return options;
}

function usage() {
  return [
    "사용법: node cli.mjs <plan.json> [--format md|json|both] [--out <디렉터리>]",
    "  --format md     마크다운 요약 출력 (기본값)",
    "  --format json   계획 JSON 출력",
    "  --format both   마크다운과 JSON을 순서대로 출력",
    "  --out <dir>     <basename>.plan.json 과 <basename>.summary.md 파일로 저장",
  ].join("\n");
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(usage() + "\n");
    return;
  }
  if (!options.input) {
    process.stderr.write(usage() + "\n");
    process.exitCode = 1;
    return;
  }
  const inputPath = path.resolve(options.input);
  let raw;
  try {
    raw = await readFile(inputPath, "utf8");
  } catch (error) {
    process.stderr.write(`입력 파일을 읽지 못했습니다: ${inputPath} (${error.message})\n`);
    process.exitCode = 1;
    return;
  }
  let plan;
  try {
    plan = JSON.parse(raw);
  } catch (error) {
    process.stderr.write(`JSON 파싱 실패: ${error.message}\n`);
    process.exitCode = 1;
    return;
  }

  const result = analyzePlan(plan);
  const markdown = renderMarkdown(result);
  const json = renderJson(result);

  if (options.out) {
    const outDir = path.resolve(options.out);
    await mkdir(outDir, { recursive: true });
    const base = path.basename(inputPath, path.extname(inputPath));
    const jsonPath = path.join(outDir, `${base}.plan.json`);
    const mdPath = path.join(outDir, `${base}.summary.md`);
    await writeFile(jsonPath, json, "utf8");
    await writeFile(mdPath, markdown, "utf8");
    process.stdout.write(`저장 완료: ${jsonPath}\n저장 완료: ${mdPath}\n`);
    return;
  }

  if (options.format === "json") {
    process.stdout.write(json);
  } else if (options.format === "both") {
    process.stdout.write(markdown);
    process.stdout.write("\n---\n\n");
    process.stdout.write(json);
  } else {
    process.stdout.write(markdown);
  }
}

main().catch((error) => {
  process.stderr.write(`검사기 실행 중 오류: ${error.stack ?? error.message}\n`);
  process.exitCode = 1;
});
