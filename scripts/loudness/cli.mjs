#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { createNormalizationPlan } from './normalize.mjs';
import { renderMarkdownReport } from './report.mjs';

async function main() {
  const args = process.argv.slice(2);
  const jsonMode = args.includes('--json');
  const file = args.find((arg) => !arg.startsWith('--'));

  if (!file) {
    console.error('사용법: node cli.mjs <sample.json> [--json]');
    process.exitCode = 1;
    return;
  }

  const raw = await readFile(file, 'utf8');
  const input = JSON.parse(raw);
  const plan = createNormalizationPlan(input);

  if (jsonMode) {
    console.log(JSON.stringify(plan, null, 2));
  } else {
    console.log(renderMarkdownReport(plan));
  }

  if (plan.summary.overallStatus === 'error') {
    process.exitCode = 2;
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
