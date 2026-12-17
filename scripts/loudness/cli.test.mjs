import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const execFileAsync = promisify(execFile);
const root = dirname(fileURLToPath(import.meta.url));
const cli = join(root, 'cli.mjs');
const sample = join(root, 'samples', 'quiet.json');

test('CLI --json 모드는 계획 JSON을 출력한다', async () => {
  const { stdout } = await execFileAsync(process.execPath, [cli, sample, '--json'], { cwd: root });
  const parsed = JSON.parse(stdout);
  assert.equal(parsed.summary.platformCount, 3);
  assert.equal(parsed.plans[0].platform.name, 'YouTube');
});

test('CLI 기본 모드는 마크다운 요약을 출력한다', async () => {
  const { stdout } = await execFileAsync(process.execPath, [cli, sample], { cwd: root });
  assert.ok(stdout.startsWith('# 몬타컷 라우드니스 정규화 검사 요약'));
  assert.ok(stdout.includes('| YouTube |'));
});

test('CLI 인자가 없으면 오류 코드로 종료한다', async () => {
  await assert.rejects(
    () => execFileAsync(process.execPath, [cli], { cwd: root }),
    (error) => error.code === 1 && /사용법/.test(error.stderr),
  );
});
