#!/usr/bin/env node
/**
 * 사용 예:
 *   node scripts/color/legal-range-cli.mjs sample.json
 *   cat sample.json | node scripts/color/legal-range-cli.mjs
 * JSON 입력: { "clip": {...}, "preset": {...} }
 * 종료 코드: 오류(error) 있으면 1, 없으면 0. 경고는 0. 입력/사용법 오류는 2.
 */
import { readFileSync } from "node:fs";
import { inspectExport } from "./legal-range.mjs";

let input;
try {
  const file = process.argv[2];
  const text = file ? readFileSync(file, "utf8") : readFileSync(0, "utf8");
  input = JSON.parse(text);
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("입력 JSON은 객체여야 합니다");
  }
} catch (err) {
  console.error(`입력 오류: ${err.message}`);
  process.exit(2);
}

const report = inspectExport(input.clip, input.preset);
console.log(JSON.stringify(report, null, 2));
process.exitCode = report.ok ? 0 : 1;
