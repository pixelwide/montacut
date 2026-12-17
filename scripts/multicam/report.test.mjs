import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeMulticam } from './multicam.mjs';
import { renderMarkdown, toJsonReport } from './report.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = __dirname;

async function loadSample(name) {
  const text = await readFile(path.join(root, 'samples', `${name}.json`), 'utf8');
  return JSON.parse(text);
}

function candidate(overrides = {}) {
  return {
    id: 'cam-b',
    fps: 30,
    startTimecodeFrame: 0,
    lengthFrames: 300,
    sampleRate: 48000,
    locked: false,
    markers: [
      [1, 1.002],
      [3, 3.003],
      [5, 5.001],
      [7, 7.002],
    ],
    ...overrides,
  };
}

function input(candidates, overrides = {}) {
  return {
    toleranceMs: 10,
    driftTolerancePpm: 500,
    reference: {
      id: 'cam-a',
      fps: 30,
      startTimecodeFrame: 0,
      lengthFrames: 300,
      sampleRate: 48000,
    },
    candidates,
    ...overrides,
  };
}

test('샘플 normal: 정상 통과', async () => {
  const result = analyzeMulticam(await loadSample('normal'));
  assert.equal(result.clips[0].status, 'pass');
  assert.equal(result.clips[0].verdictKo, '통과');
  assert.equal(result.summary.passed, 1);
});

test('샘플 drift-warning: 드리프트 경고', async () => {
  const result = analyzeMulticam(await loadSample('drift-warning'));
  const clip = result.clips[0];
  assert.equal(clip.status, 'warning');
  assert.equal(clip.verdictKo, '경고');
  assert.ok(clip.reasons.some((r) => r.code === 'DRIFT_CORRECTION_NEEDED'));
});

test('샘플 residual-block: 마커 잔차 차단', async () => {
  const result = analyzeMulticam(await loadSample('residual-block'));
  const clip = result.clips[0];
  assert.equal(clip.status, 'blocked');
  assert.equal(clip.verdictKo, '차단');
  assert.ok(clip.reasons.some((r) => r.code === 'RESIDUAL_EXCEEDS_TOLERANCE'));
  assert.equal(clip.metrics.driftPpm, 0);
});

test('toJsonReport: 유효한 JSON 문자열', () => {
  const result = analyzeMulticam(input([candidate()]));
  const json = toJsonReport(result);
  const parsed = JSON.parse(json);
  assert.equal(parsed.clips[0].status, 'pass');
  assert.equal(parsed.reference.id, 'cam-a');
  assert.match(json, /\n  "clips"/);
});

test('renderMarkdown: 요약 표와 한국어 판정 포함', () => {
  const result = analyzeMulticam(input([candidate()]));
  const md = renderMarkdown(result);
  assert.match(md, /# 멀티캠 동기화 검사 요약/);
  assert.match(md, /\| 클립 \| 판정 \|/);
  assert.match(md, /통과/);
  assert.match(md, /허용 오차: 10 ms/);
  assert.match(md, /결과: 총 1개 · 통과 1 · 경고 0 · 차단 0/);
});

test('renderMarkdown: 차단 사유와 코드 표시', () => {
  const result = analyzeMulticam(
    input([
      candidate({
        markers: [
          [1, 1.002],
          [3, 3.02],
          [5, 5.002],
        ],
      }),
    ], { toleranceMs: 5 }),
  );
  const md = renderMarkdown(result);
  assert.match(md, /차단/);
  assert.match(md, /RESIDUAL_EXCEEDS_TOLERANCE/);
  assert.match(md, /허용 오차 5 ms를 초과/);
});

test('renderMarkdown: 파이프 문자가 있는 id 이스케이프', () => {
  const result = analyzeMulticam(input([candidate({ id: 'cam|b' })]));
  const md = renderMarkdown(result);
  assert.match(md, /cam\\\|b/);
  assert.match(md, /### cam\|b — 통과/);
});

test('renderMarkdown: 겹침 정보 표시', () => {
  const result = analyzeMulticam(
    input([candidate({ id: 'cam-b' }), candidate({ id: 'cam-c' })]),
  );
  const md = renderMarkdown(result);
  assert.match(md, /OVERLAP_WARNING/);
  assert.match(md, /겹침: cam-c와 300프레임/);
});

test('renderMarkdown: 사유 없음 표시', () => {
  const result = analyzeMulticam(input([candidate()]));
  const md = renderMarkdown(result);
  assert.match(md, /사유: 없음 \(허용 오차 이내 통과\)/);
});

test('renderMarkdown: 마지막 줄바꿈으로 끝남', () => {
  const result = analyzeMulticam(input([candidate()]));
  const md = renderMarkdown(result);
  assert.equal(md.endsWith('\n'), true);
  assert.equal(md.endsWith('\n\n'), false);
});
