#!/usr/bin/env node
import { readdir, readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzePlan } from "./analyzer.mjs";
import { renderJson, renderMarkdown } from "./render.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = here;
const samplesDir = path.join(root, "samples");
const outDir = path.join(root, "out");

async function main() {
  const files = (await readdir(samplesDir)).filter((name) => name.endsWith(".json")).sort();
  await mkdir(outDir, { recursive: true });
  const rows = [];
  for (const file of files) {
    const inputPath = path.join(samplesDir, file);
    const plan = JSON.parse(await readFile(inputPath, "utf8"));
    const result = analyzePlan(plan);
    const base = path.basename(file, ".json");
    await writeFile(path.join(outDir, `${base}.plan.json`), renderJson(result), "utf8");
    await writeFile(path.join(outDir, `${base}.summary.md`), renderMarkdown(result), "utf8");
    rows.push({
      sample: base,
      status: result.status,
      errors: result.summary.counts["오류"] ?? 0,
      warnings: result.summary.counts["경고"] ?? 0,
      passes: result.summary.counts["통과"] ?? 0,
      classification: result.invalidation.classification,
      reusable: result.cache.summary.reusable,
      notReusable: result.cache.summary.notReusable,
    });
  }
  for (const row of rows) {
    process.stdout.write(
      `${row.sample.padEnd(28)} ${row.status} (오류 ${row.errors}, 경고 ${row.warnings}, 통과 ${row.passes}) ` +
        `무효화=${row.classification} 캐시 재사용/불가=${row.reusable}/${row.notReusable}\n`,
    );
  }
  process.stdout.write(`\n${rows.length}개 샘플 결과를 out/ 에 저장했습니다.\n`);
}

main().catch((error) => {
  process.stderr.write(`${error.stack ?? error.message}\n`);
  process.exitCode = 1;
});
