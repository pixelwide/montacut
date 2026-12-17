#!/usr/bin/env node
// samples/*.json 을 평가해 out/ 에 JSON/Markdown 결과를 쓰고 expected 와 비교한다.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluatePaste } from './checker.mjs';
import { formatMarkdown } from './markdown.mjs';
import { verifyExpectation } from './expectations.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '.');
const samplesDir = path.join(root, 'samples');
const outDir = path.join(root, 'out');

fs.mkdirSync(outDir, { recursive: true });

const files = fs
  .readdirSync(samplesDir)
  .filter((name) => name.endsWith('.json'))
  .sort();

let mismatchCount = 0;
const rows = [];

for (const file of files) {
  const fullPath = path.join(samplesDir, file);
  const data = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
  const result = evaluatePaste({
    timeline: data.timeline,
    clipboard: data.clipboard,
    request: data.request,
  });
  const mismatches = verifyExpectation(result, data.expected);
  if (mismatches.length > 0) mismatchCount += 1;

  const base = file.replace(/\.json$/, '');
  fs.writeFileSync(path.join(outDir, `${base}.json`), `${JSON.stringify(result, null, 2)}\n`);
  fs.writeFileSync(path.join(outDir, `${base}.md`), `${formatMarkdown(result)}\n`);

  rows.push({
    file,
    name: data.name ?? base,
    status: result.status,
    reasonCode: result.reasonCode,
    mismatches,
  });
}

for (const row of rows) {
  const mark = row.mismatches.length === 0 ? 'OK' : 'MISMATCH';
  console.log(
    `${mark.padEnd(8)} ${row.file} | ${row.status} | ${row.reasonCode} | ${row.name}`,
  );
  for (const mismatch of row.mismatches) {
    console.log(`         - ${mismatch}`);
  }
}
console.log('');
console.log(`샘플 ${rows.length}건, 불일치 ${mismatchCount}건`);

if (mismatchCount > 0) {
  process.exit(1);
}
