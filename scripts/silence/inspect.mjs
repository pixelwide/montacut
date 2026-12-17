#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { planCut, renderMarkdown } from './index.mjs';

const args = process.argv.slice(2);
const formatIndex = args.indexOf('--format');
const format = formatIndex >= 0 ? args[formatIndex + 1] : 'markdown';
const file = args.find((arg, index) => {
  if (arg.startsWith('--')) return false;
  if (formatIndex >= 0 && index === formatIndex + 1) return false;
  return true;
});

if (!file) {
  console.error('사용법: node bin/inspect.js <sample.json> [--format json|markdown]');
  process.exit(2);
}

let raw;
try {
  raw = await readFile(resolve(process.cwd(), file), 'utf8');
} catch (error) {
  console.error(`파일을 읽을 수 없습니다: ${file} (${error.message})`);
  process.exit(1);
}

let input;
try {
  input = JSON.parse(raw);
} catch (error) {
  console.error(`JSON 파싱 실패: ${error.message}`);
  process.exit(1);
}

const plan = planCut(input);
if (format === 'json') {
  console.log(JSON.stringify(plan, null, 2));
} else if (format === 'markdown') {
  console.log(renderMarkdown(plan));
} else {
  console.error(`지원하지 않는 형식: ${format} (json 또는 markdown)`);
  process.exit(2);
}
