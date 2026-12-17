import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeMulticam } from './multicam.mjs';
import { renderMarkdown, toJsonReport } from './report.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = __dirname;
const samplesDir = path.join(root, 'samples');
const outDir = path.join(root, 'out');

await mkdir(outDir, { recursive: true });
const files = (await readdir(samplesDir)).filter((f) => f.endsWith('.json')).sort();

for (const file of files) {
  const input = JSON.parse(await readFile(path.join(samplesDir, file), 'utf8'));
  const result = analyzeMulticam(input);
  const base = file.replace(/\.json$/, '');
  await writeFile(path.join(outDir, `${base}.json`), `${toJsonReport(result)}\n`, 'utf8');
  await writeFile(path.join(outDir, `${base}.md`), renderMarkdown(result), 'utf8');
  console.log(`${file}: ${result.summary.passed} pass, ${result.summary.warnings} warning, ${result.summary.blocked} blocked`);
}
