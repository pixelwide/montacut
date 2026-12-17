#!/usr/bin/env node
// samples/*.json 을 모두 평가해 콘솔 요약과 out/ 결과 파일을 만든다.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateOperation } from './checker.mjs';
import { formatMarkdown } from './markdown.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '.');
const samplesDir = path.join(root, 'samples');
const outDir = path.join(root, 'out');

const files = fs
  .readdirSync(samplesDir)
  .filter((name) => name.endsWith('.json'))
  .sort();

fs.mkdirSync(outDir, { recursive: true });

const results = [];
const markdownParts = [];
let mismatches = 0;

for (const file of files) {
  const sample = JSON.parse(fs.readFileSync(path.join(samplesDir, file), 'utf8'));
  const result = evaluateOperation(sample.timeline, sample.operation);
  const expected = sample.expected ?? null;
  const matched =
    !expected ||
    ((expected.status === undefined || expected.status === result.status) &&
      (expected.reasonCode === undefined || expected.reasonCode === result.reasonCode));
  if (!matched) mismatches += 1;

  results.push({
    file,
    name: sample.name ?? file,
    expected,
    status: result.status,
    reasonCode: result.reasonCode,
    applied: result.applied,
    matched,
  });
  markdownParts.push(`# ${file} — ${sample.name ?? ''}\n\n${formatMarkdown(result)}\n`);
  fs.writeFileSync(
    path.join(outDir, file.replace(/\.json$/, '.result.json')),
    `${JSON.stringify(result, null, 2)}\n`,
  );

  const mark = matched ? 'OK' : 'MISMATCH';
  console.log(
    `${mark.padEnd(8)} ${file.padEnd(34)} status=${result.status.padEnd(7)} reason=${result.reasonCode}`,
  );
}

fs.writeFileSync(
  path.join(outDir, 'results.json'),
  `${JSON.stringify(results, null, 2)}\n`,
);
fs.writeFileSync(path.join(outDir, 'summary.md'), `${markdownParts.join('\n---\n\n')}`);

console.log(`\n샘플 ${results.length}건, 불일치 ${mismatches}건`);
if (mismatches > 0) process.exitCode = 1;
