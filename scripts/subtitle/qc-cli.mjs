#!/usr/bin/env node
/**
 * 사용 예:
 *   node qc-cli.mjs samples-qc/normal.json
 *   node qc-cli.mjs samples-qc/sync-problems.json --json
 */
import { readFile } from 'node:fs/promises';
import {
  analyzeSubtitle,
  formatMarkdownReport,
  serializeResult,
} from './qc-index.mjs';

const args = process.argv.slice(2);
const jsonMode = args.includes('--json');
const file = args.find((arg) => !arg.startsWith('--')) ?? 'samples-qc/normal.json';

try {
  const raw = await readFile(file, 'utf8');
  const input = JSON.parse(raw);
  const result = analyzeSubtitle(input);
  if (jsonMode) {
    process.stdout.write(`${serializeResult(result)}\n`);
  } else {
    process.stdout.write(`${formatMarkdownReport(result)}\n`);
  }
} catch (error) {
  if (error instanceof SyntaxError) {
    console.error(`JSON 파싱 오류: ${error.message}`);
  } else {
    console.error(error.message);
  }
  process.exitCode = 1;
}
