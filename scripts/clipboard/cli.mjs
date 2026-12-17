#!/usr/bin/env node
// 사용법: node cli.mjs <입력.json> [--format json|markdown]
// 입력 JSON 은 { timeline, clipboard, request } 형태여야 한다.

import fs from 'node:fs';
import { evaluatePaste } from './checker.mjs';
import { formatMarkdown } from './markdown.mjs';

function parseArgs(argv) {
  let file = null;
  let format = 'json';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--format' || arg === '-f') {
      format = argv[i + 1];
      i += 1;
    } else if (arg === '--markdown') {
      format = 'markdown';
    } else if (arg === '--json') {
      format = 'json';
    } else if (!file) {
      file = arg;
    }
  }
  return { file, format };
}

const { file, format } = parseArgs(process.argv.slice(2));
if (!file) {
  console.error('사용법: node cli.mjs <입력.json> [--format json|markdown]');
  process.exit(2);
}
if (format !== 'json' && format !== 'markdown') {
  console.error(`알 수 없는 형식: ${format} (json 또는 markdown)`);
  process.exit(2);
}

let data;
try {
  data = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch (error) {
  console.error(`입력 파일을 읽을 수 없습니다: ${file} (${error.message})`);
  process.exit(2);
}

const result = evaluatePaste({
  timeline: data.timeline,
  clipboard: data.clipboard,
  request: data.request,
});

if (format === 'markdown') {
  process.stdout.write(`${formatMarkdown(result)}\n`);
} else {
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}
