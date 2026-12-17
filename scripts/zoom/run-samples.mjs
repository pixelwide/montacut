#!/usr/bin/env node
import { inspectTimeline } from './index.mjs';
import { loadSamples } from './samples/index.mjs';

const samples = loadSamples();
let mismatches = 0;

console.log(`합성 샘플 ${samples.length}건 검사`);
console.log('');

for (const sample of samples) {
  const result = inspectTimeline(sample.input);
  const codes = result.summary.checks.map((item) => item.code);
  const missingCodes = sample.expectedCodes.filter((code) => !codes.includes(code));
  const statusOk = result.summary.status === sample.expectedStatus;
  const ok = statusOk && missingCodes.length === 0;

  if (!ok) mismatches += 1;

  console.log(
    `${ok ? 'OK  ' : 'FAIL'} ${sample.id.padEnd(26)} ${sample.name.padEnd(14)} 판정=${result.summary.status.padEnd(7)} 기대=${sample.expectedStatus}`,
  );
  console.log(
    `     선택 ${result.clips.selected.length}개 / 제외 ${result.clips.skipped.length}개 / 축약 ${result.clips.collapsedIds.length}개 · 코드: ${codes.join(', ')}`,
  );
  if (!statusOk) {
    console.log(`     상태 불일치: 실제 ${result.summary.status}, 기대 ${sample.expectedStatus}`);
  }
  if (missingCodes.length > 0) {
    console.log(`     누락 코드: ${missingCodes.join(', ')}`);
  }
}

console.log('');
console.log(mismatches === 0 ? `전체 ${samples.length}건 기대값 일치` : `${mismatches}건 불일치`);

if (mismatches > 0) {
  process.exitCode = 1;
}
