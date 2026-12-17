#!/usr/bin/env node
/**
 * 간단한 CLI 데모.
 * 사용법:
 *   node cli.mjs --sample gap --format md
 *   node cli.mjs --list-samples
 *   node cli.mjs input.json --format json
 */

import { readFile } from 'node:fs/promises';
import process from 'node:process';
import { analyzeTimeline } from './detector.mjs';
import { toJSON, toMarkdown } from './report.mjs';
import { getSample, listSamples } from './samples/synthetic.mjs';

function parseArgs(argv) {
  const options = { format: 'json', sample: null, list: false, file: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--sample') {
      options.sample = argv[i + 1] ?? null;
      i += 1;
    } else if (arg === '--format') {
      options.format = argv[i + 1] ?? 'json';
      i += 1;
    } else if (arg === '--list-samples') {
      options.list = true;
    } else if (!arg.startsWith('--') && options.file === null) {
      options.file = arg;
    }
  }
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));

  if (options.list) {
    for (const sample of listSamples()) {
      console.log(`${sample.name}: ${sample.title}`);
    }
    return;
  }

  if (options.format !== 'json' && options.format !== 'md') {
    console.error('지원 형식: json, md');
    process.exitCode = 2;
    return;
  }

  let input;
  if (options.sample) {
    input = getSample(options.sample).input;
  } else if (options.file) {
    input = JSON.parse(await readFile(options.file, 'utf8'));
  } else {
    console.error(
      '사용법: node cli.mjs --sample <이름> [--format json|md] 또는 node cli.mjs <input.json> [--format json|md]',
    );
    process.exitCode = 2;
    return;
  }

  const result = analyzeTimeline(input);
  console.log(options.format === 'md' ? toMarkdown(result) : toJSON(result));
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
