import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runScenario } from "./scenario.mjs";
import { renderResultMarkdown, renderResultJson } from "./report.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..", "..");
const samplesDir = path.join(rootDir, "samples");

function listSampleFiles() {
  if (!fs.existsSync(samplesDir)) return [];
  return fs
    .readdirSync(samplesDir)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => path.join(samplesDir, name));
}

function parseArgs(argv) {
  const args = { all: false, json: false, out: null, file: null, error: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--all") args.all = true;
    else if (arg === "--json") args.json = true;
    else if (arg === "--out") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) {
        args.error = "--out 뒤에 출력 경로가 필요합니다.";
        return args;
      }
      args.out = value;
      i += 1;
    } else if (!arg.startsWith("--")) {
      args.file = arg;
    }
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.error) {
    console.error(args.error);
    process.exitCode = 2;
    return;
  }

  const files = args.all || !args.file ? listSampleFiles() : [path.resolve(args.file)];

  if (files.length === 0) {
    console.error("샘플 파일이 없습니다.");
    process.exitCode = 1;
    return;
  }

  const outDir = args.out ? path.resolve(args.out) : null;
  if (outDir) fs.mkdirSync(outDir, { recursive: true });

  for (const file of files) {
    let sample;
    try {
      sample = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (error) {
      console.error(`샘플 파일을 읽을 수 없습니다: ${file} (${error.message})`);
      process.exitCode = 2;
      return;
    }
    const result = runScenario(sample);
    const markdown = renderResultMarkdown(result);
    const json = renderResultJson(result);

    if (outDir) {
      const base = path.basename(file, ".json");
      fs.writeFileSync(path.join(outDir, `${base}.json`), `${json}\n`, "utf8");
      fs.writeFileSync(path.join(outDir, `${base}.md`), markdown, "utf8");
    }

    if (args.json) {
      console.log(json);
    } else if (files.length === 1 && !args.all) {
      console.log(markdown);
    } else {
      console.log(
        `${result.scenarioId}: ${result.status} (오류 ${result.counts.error}, 경고 ${result.counts.warning})`
      );
    }
  }

  if (outDir) {
    console.log(`\n출력 위치: ${path.relative(rootDir, outDir) || "."}`);
  }
}

main();
