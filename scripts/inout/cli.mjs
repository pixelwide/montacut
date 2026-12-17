#!/usr/bin/env node
import {
  SAMPLES,
  SAMPLE_IDS,
  checkExport,
  formatPlanJson,
  formatPlanMarkdown,
  getSample,
} from './index.mjs';

function printUsage() {
  const lines = [
    '사용법:',
    '  node cli.mjs [--sample <id>] [--json] [--markdown] [--list]',
    '',
    '옵션:',
    '  --sample <id>  지정한 합성 샘플 검사 (생략 시 전체 샘플)',
    '  --json         내보내기 계획 JSON 출력',
    '  --markdown     마크다운 요약 출력 (기본값)',
    '  --list         샘플 ID 목록 출력',
    '  --help         도움말 출력',
    '',
    `샘플 ID: ${SAMPLE_IDS.join(', ')}`,
  ];
  console.log(lines.join('\n'));
}

function main(argv) {
  let sampleId = null;
  let format = 'markdown';
  let list = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      printUsage();
      return 0;
    }
    if (arg === '--list') {
      list = true;
      continue;
    }
    if (arg === '--json') {
      format = 'json';
      continue;
    }
    if (arg === '--markdown') {
      format = 'markdown';
      continue;
    }
    if (arg === '--sample') {
      sampleId = argv[i + 1] ?? null;
      i += 1;
      continue;
    }
    if (arg.startsWith('--sample=')) {
      sampleId = arg.slice('--sample='.length);
      continue;
    }
    console.error(`알 수 없는 인자: ${arg}`);
    return 2;
  }

  if (list) {
    for (const sample of SAMPLES) {
      console.log(`${sample.id}\t${sample.description}`);
    }
    return 0;
  }

  let samples;
  if (sampleId) {
    try {
      samples = [getSample(sampleId)];
    } catch (error) {
      console.error(error.message);
      return 1;
    }
  } else {
    samples = SAMPLES;
  }

  const plans = samples.map((sample) => checkExport(sample));

  if (format === 'json') {
    if (sampleId) {
      console.log(formatPlanJson(plans[0]));
    } else {
      console.log(JSON.stringify(plans, null, 2));
    }
  } else {
    const chunks = plans.map((plan) => formatPlanMarkdown(plan));
    console.log(chunks.join('\n\n---\n\n'));
  }

  return 0;
}

process.exitCode = main(process.argv.slice(2));
