import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  analyzeSubtitle,
  formatMarkdownReport,
  serializeResult,
} from './qc.mjs';

function loadSample(name) {
  const url = new URL(`./samples-qc/${name}`, import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8'));
}

test('리포트: 정상 결과 마크다운은 점수와 통과 문구를 포함한다', () => {
  const result = analyzeSubtitle(loadSample('normal.json'));
  const md = formatMarkdownReport(result);
  assert.match(md, /# 자막 품질 검사 리포트/);
  assert.match(md, /100 \/ 100 \(양호\)/);
  assert.match(md, /모든 큐가 규칙을 통과했습니다/);
  assert.match(md, /교정 제안이 없습니다/);
});

test('리포트: 문제 결과 마크다운은 큐 ID·규칙·메시지를 포함한다', () => {
  const result = analyzeSubtitle(loadSample('typos-repeats.json'));
  const md = formatMarkdownReport(result);
  assert.match(md, /cue-201/);
  assert.match(md, /cue-203/);
  assert.match(md, /CORRECTION_SUGGESTED/);
  assert.match(md, /BANNED_PHRASE/);
  assert.match(md, /REPEATED_TEXT/);
  assert.match(md, /MISSING_SPEAKER/);
  assert.match(md, /EMPTY_TEXT/);
  assert.match(md, /\[차단\]/);
  assert.match(md, /\[경고\]/);
});

test('리포트: 교정 제안 표에 틀린 표현·올바른 표현·제안 텍스트가 나온다', () => {
  const result = analyzeSubtitle(loadSample('typos-repeats.json'));
  const md = formatMarkdownReport(result);
  assert.match(md, /## 교정 제안 표/);
  assert.match(md, /\| 큐 ID \| 틀린 표현 \| 올바른 표현 \| 횟수 \| 교정 제안 텍스트 \|/);
  assert.match(md, /\| cue-201 \| 몬타켓 \| 몬타컷 \| 1 \| 몬타컷 자막 기능을 소개합니다\. \|/);
  assert.match(md, /\| cue-205 \| 되요 \| 돼요 \| 1 \| 돼요, 이렇게 하면 됩니다\. \|/);
});

test('리포트: 마크다운 셀의 파이프 문자를 이스케이프한다', () => {
  const result = analyzeSubtitle({
    cues: [
      {
        id: 'c1',
        startMs: 0,
        endMs: 2000,
        text: '몬타켓 | 자막',
        speaker: '진행자',
      },
    ],
    settings: { corrections: { 몬타켓: '몬타컷' } },
  });
  const md = formatMarkdownReport(result);
  assert.match(md, /몬타컷 \\\| 자막/);
});

test('리포트: JSON 직렬화 결과를 다시 파싱하면 동일하다', () => {
  const result = analyzeSubtitle(loadSample('sync-problems.json'));
  const json = serializeResult(result);
  const parsed = JSON.parse(json);
  assert.deepEqual(parsed, result);
  assert.equal(parsed.tool, 'montacut-subtitle-qc');
  assert.ok(Array.isArray(parsed.cues));
  assert.ok(Array.isArray(parsed.issues));
  assert.ok(Array.isArray(parsed.corrections));
  assert.equal(parsed.summary.score, parsed.score);
});

test('리포트: 큐별 문제 목록은 문제 있는 큐만 표시한다', () => {
  const result = analyzeSubtitle({
    cues: [
      { id: 'ok-cue', startMs: 0, endMs: 2000, text: '정상 큐', speaker: '진행자' },
      { id: 'bad-cue', startMs: 3000, endMs: 3000, text: '나쁜 큐', speaker: '진행자' },
    ],
    settings: {},
  });
  const md = formatMarkdownReport(result);
  assert.match(md, /### bad-cue \(차단\)/);
  assert.ok(!md.includes('### ok-cue'));
});
