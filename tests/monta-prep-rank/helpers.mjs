import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const rootDir = path.resolve(__dirname, "..", "..", "src/modules/monta-prep-rank");
export const samplesDir = path.join(rootDir, "samples");

export function listSampleFiles() {
  return fs
    .readdirSync(samplesDir)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => path.join(samplesDir, name));
}

export function loadSample(fileName) {
  const file = fileName.endsWith(".json")
    ? path.join(samplesDir, fileName)
    : path.join(samplesDir, `${fileName}.json`);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

export function makeClip(overrides = {}) {
  return {
    id: "clip-1",
    startMs: 0,
    endMs: 4000,
    tags: ["바다"],
    quality: 0.8,
    people: ["민수"],
    place: "해변",
    ...overrides,
  };
}

export function makeSegment(overrides = {}) {
  return {
    id: "seg-1",
    requiredTags: ["바다"],
    desiredDurationMs: 4000,
    ...overrides,
  };
}

export function makeTarget(overrides = {}) {
  return {
    targetDurationMs: 12000,
    segments: [makeSegment()],
    ...overrides,
  };
}

export function makeLock(overrides = {}) {
  return {
    id: "lock-1",
    clipId: "clip-lock",
    startMs: 4000,
    endMs: 8000,
    reason: "수동 확정",
    ...overrides,
  };
}
