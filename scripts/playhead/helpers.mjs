import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const SAMPLES_DIR = path.join(ROOT, "samples");

export function loadSample(name) {
  const file = path.join(SAMPLES_DIR, name);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

export function listSamples() {
  return fs
    .readdirSync(SAMPLES_DIR)
    .filter((name) => name.endsWith(".json"))
    .sort();
}

export function baseInput(overrides = {}) {
  return {
    id: "test-case",
    title: "테스트 입력",
    timeline: {
      totalFrames: 300,
      fps: 30,
      clips: [
        { id: "c1", startFrame: 0, endFrame: 150 },
        { id: "c2", startFrame: 150, endFrame: 300 }
      ]
    },
    playhead: { frame: 30 },
    range: { in: 0, out: 300 },
    loop: { enabled: false },
    speed: 1,
    state: "playing",
    ...overrides
  };
}

export function codesOf(result, severity) {
  return result.findings
    .filter((f) => (severity ? f.severity === severity : true))
    .map((f) => f.code);
}

export function hasCode(result, code) {
  return result.findings.some((f) => f.code === code);
}
