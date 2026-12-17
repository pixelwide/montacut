#!/usr/bin/env node
/**
 * 합성 샘플을 분석해 마크다운 리포트를 표준출력으로 보여준다.
 * 사용법: node scripts/run-samples.js [샘플 JSON 경로...]
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeSyncPlan } from './index.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const samplesDir = resolve(here, './samples');

const args = process.argv.slice(2);
const files =
  args.length > 0
    ? args.map((arg) => resolve(process.cwd(), arg))
    : readdirSync(samplesDir)
        .filter((name) => name.endsWith('.json'))
        .sort()
        .map((name) => join(samplesDir, name));

for (const file of files) {
  const input = JSON.parse(readFileSync(file, 'utf8'));
  const result = analyzeSyncPlan(input);
  console.log(`\n<!-- file: ${file} -->`);
  console.log(result.markdown);
}
