#!/usr/bin/env node
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { inspectTimeline } from './preset-inspect.mjs';
import { renderMarkdown } from './preset-report.mjs';

/**
 * 샘플 JSON 파일을 읽어 계획 JSON과 마크다운 요약을 out/에 쓴다.
 * 사용법: node scripts/export/preset-cli.mjs <sample.json> [outDir]
 */
export async function runSampleFile(inputPath, outDir = 'out') {
  const raw = await readFile(inputPath, 'utf8');
  const sample = JSON.parse(raw);
  const plan = inspectTimeline(sample);
  const base = path.basename(inputPath, '.json');
  await mkdir(outDir, { recursive: true });
  const planPath = path.join(outDir, `${base}.plan.json`);
  const mdPath = path.join(outDir, `${base}.summary.md`);
  await writeFile(planPath, `${JSON.stringify(plan, null, 2)}\n`, 'utf8');
  await writeFile(mdPath, renderMarkdown(plan), 'utf8');
  return { plan, planPath, mdPath };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , inputPath, outDir] = process.argv;
  if (!inputPath) {
    console.error('사용법: node scripts/export/preset-cli.mjs <sample.json> [outDir]');
    process.exitCode = 1;
  } else {
    const { plan, planPath, mdPath } = await runSampleFile(inputPath, outDir ?? 'out');
    console.log(
      `${path.basename(inputPath)}: ${plan.summary.total}개 프리셋 (정상 ${plan.summary.ok}, 주의 ${plan.summary.warning}, 오류 ${plan.summary.error})`,
    );
    console.log(`- ${planPath}`);
    console.log(`- ${mdPath}`);
  }
}
