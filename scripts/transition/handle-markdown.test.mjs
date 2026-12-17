import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { planTransitions, renderMarkdown } from './handle-index.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const sampleDir = join(here, 'samples-handle');

function loadSample(name) {
  return JSON.parse(readFileSync(join(sampleDir, name), 'utf8'));
}

test('마크다운: 정상 계획 요약에 상태·정책·이슈 없음 포함', () => {
  const plan = planTransitions(loadSample('01-normal-dissolve.json'));
  const md = renderMarkdown(plan);
  assert.ok(md.includes('# 몬타컷 트랜지션 계획 검사 요약'));
  assert.ok(md.includes('**통과**'));
  assert.ok(md.includes('## 트랜지션 계획'));
  assert.ok(md.includes('## 클립 핸들 사용량'));
  assert.ok(md.includes('이슈가 없습니다.'));
  assert.ok(md.includes('핸들 부족 제안 없음.'));
});

test('마크다운: 핸들 부족·겹침 샘플의 이슈와 제안 표시', () => {
  const plan = planTransitions(loadSample('02-handle-shortage-overlap.json'));
  const md = renderMarkdown(plan);
  assert.ok(md.includes('**오류 있음**'));
  assert.ok(md.includes('HANDLE_SHORTAGE'));
  assert.ok(md.includes('TRANSITION_OVERLAP'));
  assert.ok(md.includes('겹침 0.5s'));
  assert.ok(md.includes('제안 최대 0.133s'));
  assert.ok(md.includes('트랜지션 #0'));
  assert.ok(md.includes('트랜지션 #1'));
});

test('마크다운: 오디오 불일치 샘플의 상세 표시', () => {
  const plan = planTransitions(loadSample('03-audio-mismatch.json'));
  const md = renderMarkdown(plan);
  assert.ok(md.includes('AUDIO_VIDEO_LENGTH_MISMATCH'));
  assert.ok(md.includes('오디오 0.2s / 비디오 0.4s'));
});

test('마크다운: 클립 ID의 파이프 문자를 이스케이프', () => {
  const plan = planTransitions({
    clips: [
      { id: 'a|b', start: 0, duration: 3, handleBefore: 0.5, handleAfter: 0.5 },
      { id: 'c', start: 3, duration: 3, handleBefore: 0.5, handleAfter: 0.5 },
    ],
    transitions: [{ boundary: 0, type: 'dissolve', duration: 0.4, alignment: 'center' }],
  });
  const md = renderMarkdown(plan);
  assert.ok(md.includes('a\\|b'));
});
