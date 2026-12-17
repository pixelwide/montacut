/** JSON 파일을 읽어 검사 결과를 JSON 으로 출력. error 가 있으면 1 반환. */

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { check_cues } from "./trans-checks.mjs";
import { cues_from_dicts, rules_from_dict } from "./trans-rules.mjs";

/**
 * @param {string[]} [argv] 인자 목록 (기본: process.argv.slice(2))
 * @param {{ stdout?: { write: (s: string) => unknown }, stderr?: { write: (s: string) => unknown } }} [io]
 * @returns {number} 종료 코드 (0 통과, 1 error 판정, 2 사용법/입력 오류)
 */
export function main(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const args = [...argv];
  if (args.length === 0) {
    stderr.write("usage: node scripts/subtitle/cli.mjs <cues.json>\n");
    return 2;
  }
  let data;
  try {
    data = JSON.parse(readFileSync(args[0], "utf-8"));
  } catch (err) {
    stderr.write(`error: ${err?.message ?? String(err)}\n`);
    return 2;
  }
  try {
    if (data === null || typeof data !== "object" || Array.isArray(data)) {
      throw new Error("input JSON must be an object");
    }
    const rules = rules_from_dict(data.rules ?? {});
    const cues = cues_from_dicts(data.cues ?? []);
    const report = check_cues(cues, rules);
    stdout.write(`${JSON.stringify(report.to_dict(), null, 2)}\n`);
    return report.ok ? 0 : 1;
  } catch (err) {
    stderr.write(`error: ${err?.message ?? String(err)}\n`);
    return 2;
  }
}

const isMain =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  process.exitCode = main();
}
