#!/usr/bin/env node
/**
 * 사용법: node scripts/export/recovery-cli.mjs <샘플 JSON 경로> [--format=markdown|json]
 * 입력 JSON은 { "job": {...}, "policy": {...} } 형태.
 */
import { readFileSync } from 'node:fs';
import { ExportRecoveryValidationError } from './recovery-schema.mjs';
import { inspectExport, renderMarkdownReport } from './recovery-inspector.mjs';

const args = process.argv.slice(2);
const filePath = args.find((arg) => !arg.startsWith('--'));
const formatArg = args.find((arg) => arg.startsWith('--format='));
const format = formatArg ? formatArg.slice('--format='.length) : 'markdown';

if (!filePath) {
  console.error('사용법: node scripts/export/recovery-cli.mjs <샘플 JSON 경로> [--format=markdown|json]');
  process.exit(2);
}

if (format !== 'markdown' && format !== 'json') {
  console.error(`지원하지 않는 형식입니다: ${format} (markdown 또는 json)`);
  process.exit(2);
}

let input;
try {
  input = JSON.parse(readFileSync(filePath, 'utf8'));
} catch (error) {
  console.error(`입력 파일을 읽을 수 없습니다: ${filePath} (${error.message})`);
  process.exit(2);
}

try {
  const result = inspectExport(input);
  if (format === 'json') {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(renderMarkdownReport(result));
  }
} catch (error) {
  if (error instanceof ExportRecoveryValidationError) {
    console.error(error.message);
    process.exit(1);
  }
  throw error;
}
