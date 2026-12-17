import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { evaluateOperation } from './checker.mjs';
import { formatMarkdown } from './markdown.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '.');

function sample(name) {
  return JSON.parse(fs.readFileSync(path.join(root, 'samples', name), 'utf8'));
}

test('formatMarkdown: 통과 결과 요약을 렌더링한다', () => {
  const data = sample('01-normal-group-move.json');
  const result = evaluateOperation(data.timeline, data.operation);
  const markdown = formatMarkdown(result);
  assert.ok(markdown.includes('# 몬타컷 클립 그룹·잠금 정합 검사 결과'));
  assert.ok(markdown.includes('통과'));
  assert.ok(markdown.includes('`PASS`'));
  assert.ok(markdown.includes('적용 여부: 예'));
  assert.ok(markdown.includes('`group.move`'));
  assert.ok(markdown.includes('| 적용 전 | 2 | 1 |'));
  assert.ok(markdown.includes('| 적용 후 | 2 | 1 |'));
  assert.ok(markdown.includes('| v1 | video-1 | 7 | 4 | g1 | 아니오 |'));
});

test('formatMarkdown: 오류 결과와 미적용 상태를 렌더링한다', () => {
  const data = sample('04-overlap-conflict.json');
  const result = evaluateOperation(data.timeline, data.operation);
  const markdown = formatMarkdown(result);
  assert.ok(markdown.includes('**오류**'));
  assert.ok(markdown.includes('`OVERLAP_CONFLICT`'));
  assert.ok(markdown.includes('적용 여부: 아니오'));
  assert.ok(markdown.includes('## 오류 (1)'));
  assert.ok(markdown.includes('겹칩니다'));
});

test('formatMarkdown: 경고 목록과 빈 그룹/클립 표시를 처리한다', () => {
  const data = sample('03-linked-audio-move.json');
  const result = evaluateOperation(data.timeline, data.operation);
  const markdown = formatMarkdown(result);
  assert.ok(markdown.includes('**경고**'));
  assert.ok(markdown.includes('## 경고 (1)'));
  assert.ok(markdown.includes('`LINKED_AUDIO_MOVED`'));

  const empty = formatMarkdown({
    ...result,
    status: 'pass',
    reasonCode: 'PASS',
    message: 'ok',
    warnings: [],
    errors: [],
    changedClipIds: [],
    before: { tracks: [], clips: [], groups: [] },
    after: { tracks: [], clips: [], groups: [] },
  });
  assert.ok(empty.includes('## 적용 후 클립'));
  assert.ok(empty.includes('- 없음'));
});

test('CLI: JSON 형식으로 결과를 출력한다', () => {
  const file = path.join(root, 'samples', '01-normal-group-move.json');
  const proc = spawnSync(process.execPath, ['cli.mjs', file, '--format', 'json'], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(proc.status, 0, proc.stderr);
  const parsed = JSON.parse(proc.stdout);
  assert.equal(parsed.status, 'pass');
  assert.equal(parsed.reasonCode, 'PASS');
  assert.equal(parsed.after.clips[0].start, 7);
});

test('CLI: 마크다운 형식으로 결과를 출력한다', () => {
  const file = path.join(root, 'samples', '02-locked-group-move.json');
  const proc = spawnSync(process.execPath, ['cli.mjs', file, '--markdown'], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(proc.status, 0, proc.stderr);
  assert.ok(proc.stdout.includes('# 몬타컷 클립 그룹·잠금 정합 검사 결과'));
  assert.ok(proc.stdout.includes('`LOCKED_CLIP_BLOCKS_GROUP`'));
  assert.ok(proc.stdout.includes('적용 여부: 아니오'));
});

test('CLI: 인자가 없으면 사용법을 출력하고 종료 코드 2', () => {
  const proc = spawnSync(process.execPath, ['cli.mjs'], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(proc.status, 2);
  assert.ok(proc.stderr.includes('사용법'));
});
