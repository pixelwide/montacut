#!/usr/bin/env node
/**
 * 합성 클립 JSON과 규칙 JSON을 읽어 마크다운 요약을 출력한다.
 * 사용: node cli.mjs [clips.json] [rules.json] [--json]
 */

import { readFile } from 'node:fs/promises';
import { evaluatePlan, formatMarkdown } from './index.mjs';

function parseArgs(argv) {
  const positional = [];
  let json = false;
  for (const arg of argv) {
    if (arg === '--json') {
      json = true;
    } else if (arg === '--help' || arg === '-h') {
      return { help: true };
    } else {
      positional.push(arg);
    }
  }
  return { help: false, json, positional };
}

async function readJson(path) {
  const raw = await readFile(path, 'utf8');
  return JSON.parse(raw);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('사용: node cli.mjs [clips.json] [rules.json] [--json]');
    return;
  }
  const clipsPath = args.positional[0] ?? 'samples/clips.json';
  const rulesPath = args.positional[1] ?? 'samples/rules.json';
  const clips = await readJson(clipsPath);
  const rules = await readJson(rulesPath);
  const result = evaluatePlan(clips, rules);
  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(formatMarkdown(result));
  }
}

main().catch((error) => {
  console.error(`검사 실패: ${error.message}`);
  process.exitCode = 1;
});
