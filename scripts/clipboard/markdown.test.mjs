import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { evaluatePaste } from './checker.mjs';
import { formatMarkdown } from './markdown.mjs';
import { makeClip, makeInput, makeTrack } from './helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '.');

test('markdown: 통과 결과에 상태·판정 코드·클립 표 포함', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [makeClip('a1', 'video-1', 0, 10)],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      request: { targetFrame: 20, mode: 'duplicate' },
    }),
  );
  const md = formatMarkdown(result);
  assert.match(md, /# 몬타컷 타임라인 복사·붙여넣기 정합 검사 결과/);
  assert.match(md, /상태: \*\*통과\*\*/);
  assert.match(md, /판정 코드: `PASS`/);
  assert.match(md, /적용 여부: 예/);
  assert.match(md, /## 오류 \(0\)/);
  assert.match(md, /## 경고 \(0\)/);
  assert.match(md, /\| c1-p \|/);
  assert.match(md, /## 적용 후 클립/);
});

test('markdown: 오류 결과에 오류 코드와 적용 여부 아니오 표시', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [makeClip('a1', 'video-1', 0, 10)],
      clipboardClips: [makeClip('c1', 'video-1', 0, 10)],
      request: { targetFrame: 5, mode: 'duplicate' },
    }),
  );
  const md = formatMarkdown(result);
  assert.match(md, /상태: \*\*오류\*\*/);
  assert.match(md, /`OVERLAP_CONFLICT`/);
  assert.match(md, /적용 여부: 아니오/);
  assert.match(md, /겹침: 1건/);
});

test('markdown: 덮어쓰기 분할 구간과 경고 표시', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [makeClip('a1', 'video-1', 0, 20)],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      request: { targetFrame: 5, mode: 'overwrite' },
    }),
  );
  const md = formatMarkdown(result);
  assert.match(md, /상태: \*\*경고\*\*/);
  assert.match(md, /`CLIP_SPLIT`/);
  assert.match(md, /분할 필요/);
  assert.match(md, /a1:\[0,5\), a1__split2:\[10,20\)/);
});

test('markdown: 삽입 리플 이동량 표시', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [
        makeClip('a1', 'video-1', 0, 10),
        makeClip('a2', 'video-1', 20, 30),
      ],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      request: { targetFrame: 10, mode: 'ripple-insert' },
    }),
  );
  const md = formatMarkdown(result);
  assert.match(md, /이동량\(span\): 5/);
  assert.match(md, /이동량 정합: 예/);
  assert.match(md, /\| a2 \| video-1 \| \[20,30\) \| \[25,35\) \| 5 \|/);
});

test('markdown: 셀 안의 파이프/줄바꿈 문자 이스케이프', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [makeClip('a|b\nc', 'video-1', 0, 5)],
      clipboardClips: [makeClip('c1', 'video-1', 0, 5)],
      request: { targetFrame: 20, mode: 'duplicate' },
    }),
  );
  const md = formatMarkdown(result);
  assert.ok(md.includes('a\\|b c'));
});

test('markdown: 빈 클립보드 결과도 안전하게 렌더링', () => {
  const result = evaluatePaste(
    makeInput({
      tracks: [makeTrack('video-1')],
      clips: [],
      clipboardClips: [],
      request: { targetFrame: 0, mode: 'overwrite' },
    }),
  );
  const md = formatMarkdown(result);
  assert.match(md, /`EMPTY_CLIPBOARD`/);
  assert.match(md, /붙여넣은 클립 \(0\)/);
});

test('CLI: --format json 으로 평가 결과 JSON 출력', () => {
  const file = path.join(root, 'samples', '02-ripple-insert-pass.json');
  const run = spawnSync(process.execPath, [path.join(root, 'cli.mjs'), file, '--format', 'json'], {
    encoding: 'utf8',
  });
  assert.equal(run.status, 0);
  const parsed = JSON.parse(run.stdout);
  assert.equal(parsed.status, 'pass');
  assert.equal(parsed.reasonCode, 'PASS');
  assert.equal(parsed.checks.ripple.span, 5);
});

test('CLI: --format markdown 으로 마크다운 출력', () => {
  const file = path.join(root, 'samples', '04-overlap-error.json');
  const run = spawnSync(process.execPath, [path.join(root, 'cli.mjs'), file, '--markdown'], {
    encoding: 'utf8',
  });
  assert.equal(run.status, 0);
  assert.match(run.stdout, /# 몬타컷 타임라인 복사·붙여넣기 정합 검사 결과/);
  assert.match(run.stdout, /`OVERLAP_CONFLICT`/);
});

test('CLI: 인자가 없으면 종료 코드 2', () => {
  const run = spawnSync(process.execPath, [path.join(root, 'cli.mjs')], {
    encoding: 'utf8',
  });
  assert.equal(run.status, 2);
});
