import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { main } from "../../src/modules/monta-prep-subtrans/scripts/subtitle/index.mjs";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const CLI_PATH = join(TEST_DIR, "..", "..", "src", "modules", "monta-prep-subtrans", "scripts", "subtitle", "cli.mjs");

function makeCapture() {
  let out = "";
  let err = "";
  return {
    stdout: { write: (s) => { out += s; } },
    stderr: { write: (s) => { err += s; } },
    get out() { return out; },
    get err() { return err; },
  };
}

function writeTempJson(payload) {
  const dir = mkdtempSync(join(tmpdir(), "monta-subtrans-"));
  const path = join(dir, "cues.json");
  writeFileSync(path, typeof payload === "string" ? payload : JSON.stringify(payload), "utf-8");
  return { dir, path };
}

test("test_cli_main_exit_codes", () => {
  const payloadOk = {
    cues: [
      { id: "c1", start: 0, end: 2.0, source: "안녕하세요", target: "Hello" },
    ],
  };
  const payloadBad = {
    cues: [
      { id: "c1", start: 0, end: 2.0, source: "안녕하세요", target: "Hello" },
      { id: "c2", start: 1.0, end: 3.0, source: "안녕하세요", target: "Hello" },
    ],
  };
  for (const [payload, expected] of [[payloadOk, 0], [payloadBad, 1]]) {
    const { dir, path } = writeTempJson(payload);
    try {
      const cap = makeCapture();
      const rc = main([path], cap);
      assert.equal(rc, expected);
      const parsed = JSON.parse(cap.out);
      assert.ok("findings" in parsed);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

// --- 보강: CLI 오류·종료 코드 ---

test("cli with no args prints usage to stderr and returns 2", () => {
  const cap = makeCapture();
  const rc = main([], cap);
  assert.equal(rc, 2);
  assert.match(cap.err, /usage: node scripts\/subtitle\/cli\.mjs <cues\.json>/);
  assert.equal(cap.out, "");
});

test("cli with missing file or invalid JSON returns 2", () => {
  const missing = makeCapture();
  assert.equal(main(["/nonexistent/path/cues.json"], missing), 2);
  assert.match(missing.err, /error:/);

  const { dir, path } = writeTempJson("{not json");
  try {
    const cap = makeCapture();
    assert.equal(main([path], cap), 2);
    assert.match(cap.err, /error:/);
    assert.equal(cap.out, "");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("cli rejects non-object JSON and invalid rules with exit code 2", () => {
  const { dir, path } = writeTempJson([1, 2, 3]);
  try {
    const cap = makeCapture();
    assert.equal(main([path], cap), 2);
    assert.match(cap.err, /input JSON must be an object/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const badRules = writeTempJson({ rules: { cps_limit: 0 }, cues: [] });
  try {
    const cap = makeCapture();
    assert.equal(main([badRules.path], cap), 2);
    assert.match(cap.err, /cps_limit must be > 0/);
  } finally {
    rmSync(badRules.dir, { recursive: true, force: true });
  }
});

test("cli returns 0 for warning-only findings and reports ok true", () => {
  // min_duration 0.833 보다 짧은 0.5초 큐 -> DURATION_TOO_SHORT(warning)만 발생
  const payload = {
    rules: { cps_limit: 100, min_duration: 0.833 },
    cues: [
      { id: "c1", start: 0, end: 0.5, source: "안녕하세요", target: "Hello" },
    ],
  };
  const { dir, path } = writeTempJson(payload);
  try {
    const cap = makeCapture();
    const rc = main([path], cap);
    assert.equal(rc, 0);
    const parsed = JSON.parse(cap.out);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.error_count, 0);
    assert.ok(parsed.warning_count >= 1);
    assert.equal(parsed.findings[0].code, "DURATION_TOO_SHORT");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("cli executable subprocess matches exit codes and JSON output", () => {
  const ok = writeTempJson({
    cues: [
      { id: "c1", start: 0, end: 2.0, source: "안녕하세요", target: "Hello" },
    ],
  });
  const bad = writeTempJson({
    cues: [
      { id: "c1", start: 0, end: 2.0, source: "안녕하세요", target: "Hello" },
      { id: "c2", start: 1.0, end: 3.0, source: "안녕하세요", target: "Hello" },
    ],
  });
  try {
    const outOk = execFileSync(process.execPath, [CLI_PATH, ok.path], {
      encoding: "utf-8",
    });
    const parsedOk = JSON.parse(outOk);
    assert.equal(parsedOk.ok, true);
    assert.equal(parsedOk.findings.length, 0);

    let rcBad = 0;
    let outBad = "";
    try {
      outBad = execFileSync(process.execPath, [CLI_PATH, bad.path], {
        encoding: "utf-8",
      });
    } catch (err) {
      rcBad = err.status;
      outBad = err.stdout;
    }
    assert.equal(rcBad, 1);
    const parsedBad = JSON.parse(outBad);
    assert.equal(parsedBad.ok, false);
    assert.equal(parsedBad.findings[0].code, "TIMELINE_OVERLAP");
  } finally {
    rmSync(ok.dir, { recursive: true, force: true });
    rmSync(bad.dir, { recursive: true, force: true });
  }
});
