#!/usr/bin/env node
// CLI: node cli.mjs <input.json> [--format markdown|json|both] [--out <file>]

import fs from "node:fs";
import { formatJson, formatMarkdown, runSequence } from "./engine.mjs";

function parseArgs(argv) {
  const args = { input: null, format: "markdown", out: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--format") {
      args.format = argv[i + 1];
      i += 1;
    } else if (arg === "--out") {
      args.out = argv[i + 1];
      i += 1;
    } else if (arg === "--help" || arg === "-h") {
      args.help = true;
    } else if (arg.startsWith("--")) {
      throw new Error(`알 수 없는 옵션입니다: ${arg}`);
    } else if (args.input === null) {
      args.input = arg;
    } else {
      throw new Error(`입력 파일은 하나만 지정할 수 있습니다: ${arg}`);
    }
  }
  return args;
}

function usage() {
  return [
    "사용법: node cli.mjs <input.json> [--format markdown|json|both] [--out <file>]",
    "",
    "예시:",
    "  node cli.mjs samples/01-single.json",
    "  node cli.mjs samples/03-range.json --format json",
    "  node cli.mjs samples/07-group-expand.json --format both --out result.txt",
  ].join("\n");
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n${usage()}\n`);
    process.exitCode = 1;
    return;
  }

  if (args.help || !args.input) {
    process.stdout.write(`${usage()}\n`);
    process.exitCode = args.help ? 0 : 1;
    return;
  }

  if (!["markdown", "json", "both"].includes(args.format)) {
    process.stderr.write(`지원하지 않는 format입니다: ${args.format}\n${usage()}\n`);
    process.exitCode = 1;
    return;
  }

  let input;
  try {
    const raw = fs.readFileSync(args.input, "utf8");
    input = JSON.parse(raw);
  } catch (error) {
    process.stderr.write(`입력을 읽거나 JSON으로 파싱하지 못했습니다: ${error.message}\n`);
    process.exitCode = 1;
    return;
  }

  const result = runSequence(input);
  const markdown = formatMarkdown(result);
  const json = formatJson(result);

  let output;
  if (args.format === "markdown") output = markdown;
  else if (args.format === "json") output = json;
  else output = `${markdown}\n---\n\n\`\`\`json\n${json.trimEnd()}\n\`\`\`\n`;

  if (args.out) {
    fs.writeFileSync(args.out, output, "utf8");
  } else {
    process.stdout.write(output);
  }

  process.exitCode = result.status === "error" ? 2 : 0;
}

main();
