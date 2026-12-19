#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { buildTimemapPlan, renderMarkdown } from './index.mjs';

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const file = args.find((arg) => !arg.startsWith('--'));

if (!file) {
  console.error('사용법: node scripts/speed/inspect.mjs <합성 샘플 JSON> [--json]');
  process.exit(2);
}

const input = JSON.parse(readFileSync(file, 'utf8'));
const plan = buildTimemapPlan(input);
if (asJson) {
  console.log(JSON.stringify(plan, null, 2));
} else {
  console.log(renderMarkdown(plan));
}
