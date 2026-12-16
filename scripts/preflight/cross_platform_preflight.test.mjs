import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  analyzeDirectory,
  detectCaseCollisions,
  formatTextReport,
  parseArgs,
} from './cross_platform_preflight.mjs';

const SCRIPT = fileURLToPath(new URL('./cross_platform_preflight.mjs', import.meta.url));

async function withFixture(fn) {
  const dir = await mkdtemp(path.join(tmpdir(), 'cb-preflight-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('detectCaseCollisions finds case-insensitive duplicates', () => {
  const collisions = detectCaseCollisions(['README.md', 'readme.md', 'src', 'SRC', 'unique.txt']);
  assert.equal(collisions.length, 2);
  assert.deepEqual(collisions.map((c) => c.key).sort(), ['readme.md', 'src']);
});

test('analyzeDirectory reports all issue categories and excludes ignored dirs', async () => {
  await withFixture(async (dir) => {
    await writeFile(path.join(dir, 'abs.js'), 'const p = "/Users/dev/project";\n');
    await writeFile(path.join(dir, 'win.js'), 'const p = "C:\\\\Users\\\\dev";\n');
    await writeFile(path.join(dir, 'sep.js'), "const parts = dir.split('/');\n");
    await writeFile(path.join(dir, 'mixed.txt'), 'line1\r\nline2\n');
    await writeFile(path.join(dir, 'mac.sh'), "osascript -e 'beep'\npbcopy < in.txt\nhdiutil attach disk.dmg\nopen -a Preview file.png\n");
    await writeFile(path.join(dir, 'clean.txt'), 'hello world\n');
    const scriptPath = path.join(dir, 'script.sh');
    await writeFile(scriptPath, '#!/bin/sh\necho hi\n');
    await chmod(scriptPath, 0o644);

    for (const ignored of ['node_modules', '.git', 'target']) {
      await mkdir(path.join(dir, ignored));
      await writeFile(path.join(dir, ignored, 'bad.js'), 'const p = "/Volumes/External/x";\n');
    }

    const report = await analyzeDirectory(dir);
    const types = new Set(report.issues.map((i) => i.type));
    assert.ok(types.has('absolute-path'), 'absolute-path');
    assert.ok(types.has('separator-assumption'), 'separator-assumption');
    assert.ok(types.has('line-ending'), 'line-ending');
    assert.ok(types.has('macos-tool'), 'macos-tool');
    assert.ok(types.has('exec-permission'), 'exec-permission');

    const files = new Set(report.issues.map((i) => i.file));
    assert.ok(files.has('abs.js'));
    assert.ok(files.has('win.js'));
    assert.ok(files.has('sep.js'));
    assert.ok(files.has('mixed.txt'));
    assert.ok(files.has('mac.sh'));
    assert.ok(files.has('script.sh'));
    assert.ok(!files.has('clean.txt'));
    assert.ok(![...files].some((f) => f.startsWith('node_modules/') || f.startsWith('.git/') || f.startsWith('target/')));
    assert.equal(report.summary.ok, false);
    assert.equal(report.summary.issueCount, report.issues.length);

    const text = formatTextReport(report);
    assert.match(text, /Found \d+ issue\(s\)/);
    assert.match(text, /\[absolute-path\]/);
  });
});

test('clean directory produces no issues and CLI exits 0 with JSON', async () => {
  await withFixture(async (dir) => {
    await writeFile(path.join(dir, 'a.txt'), 'plain text\n');
    await writeFile(path.join(dir, 'b.js'), 'export const x = 1;\n');
    await mkdir(path.join(dir, 'sub'));
    await writeFile(path.join(dir, 'sub', 'c.txt'), 'more text\r\n');

    const res = spawnSync(process.execPath, [SCRIPT, dir, '--json'], { encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.summary.ok, true);
    assert.equal(parsed.issues.length, 0);
  });
});

test('CLI exits 1 on issues and default output includes text and JSON', async () => {
  await withFixture(async (dir) => {
    await writeFile(path.join(dir, 'bad.sh'), 'pbcopy < file\n');

    const res = spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' });
    assert.equal(res.status, 1);
    assert.match(res.stdout, /Found 1 issue/);
    const marker = '--- JSON ---';
    const idx = res.stdout.indexOf(marker);
    assert.ok(idx >= 0);
    const parsed = JSON.parse(res.stdout.slice(idx + marker.length));
    assert.equal(parsed.summary.issueCount, 1);
    assert.equal(parsed.issues[0].type, 'macos-tool');
  });
});

test('parseArgs handles target and format flags', () => {
  assert.deepEqual(parseArgs([]), { target: process.cwd(), format: 'both' });
  assert.deepEqual(parseArgs(['/tmp/x', '--json']), { target: '/tmp/x', format: 'json' });
  assert.deepEqual(parseArgs(['--text', 'rel/dir']), { target: 'rel/dir', format: 'text' });
  assert.throws(() => parseArgs(['--nope']), /unknown option/);
});

test('CLI rejects missing target', () => {
  const res = spawnSync(process.execPath, [SCRIPT, '/definitely/not/a/real/dir/xyz'], { encoding: 'utf8' });
  assert.equal(res.status, 1);
  assert.match(res.stderr, /Target not found/);
});
