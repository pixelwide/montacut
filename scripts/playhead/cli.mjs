#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { checkTimeline } from "./checker.mjs";
import { toMarkdown } from "./format.mjs";

function usage() {
  console.log(
    [
      "사용법: node cli.mjs [--json|--markdown] <파일 또는 폴더> [...]",
      "",
      "옵션:",
      "  --json      판정 JSON만 출력",
      "  --markdown  마크다운 요약만 출력 (기본값)",
      "  --help      이 도움말 출력"
    ].join("\n")
  );
}

function collectJsonFiles(targets) {
  const files = [];
  for (const target of targets) {
    const stat = fs.statSync(target);
    if (stat.isDirectory()) {
      const names = fs
        .readdirSync(target)
        .filter((name) => name.endsWith(".json"))
        .sort();
      for (const name of names) files.push(path.join(target, name));
    } else {
      files.push(target);
    }
  }
  return files;
}

function main(argv) {
  let mode = "markdown";
  const targets = [];

  for (const arg of argv) {
    if (arg === "--json") mode = "json";
    else if (arg === "--markdown") mode = "markdown";
    else if (arg === "--help" || arg === "-h") {
      usage();
      return 0;
    } else if (arg.startsWith("--")) {
      console.error(`알 수 없는 옵션: ${arg}`);
      usage();
      return 2;
    } else {
      targets.push(arg);
    }
  }

  if (targets.length === 0) targets.push("samples");

  let files;
  try {
    files = collectJsonFiles(targets);
  } catch (error) {
    console.error(`입력 경로를 읽지 못했습니다: ${error.message}`);
    return 1;
  }

  if (files.length === 0) {
    console.error("검사할 JSON 파일이 없습니다.");
    return 1;
  }

  let hasError = false;
  const outputs = [];

  for (const file of files) {
    let input;
    try {
      input = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (error) {
      console.error(`${file}: JSON 파싱 실패: ${error.message}`);
      hasError = true;
      continue;
    }
    const result = checkTimeline(input);
    if (result.status === "error") hasError = true;
    if (mode === "json") {
      outputs.push(JSON.stringify(result, null, 2));
    } else {
      outputs.push(toMarkdown(result));
    }
  }

  console.log(outputs.join("\n\n---\n\n"));
  return hasError ? 1 : 0;
}

process.exitCode = main(process.argv.slice(2));
