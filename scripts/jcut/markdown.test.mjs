import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeTimeline } from './analyze.mjs';
import { renderMarkdown } from './markdown.mjs';

test('마크다운 요약에 상태·정책·클립 표가 포함된다', () => {
  const result = analyzeTimeline({
    policy: { maxOffsetMs: 300, minClipLengthMs: 500 },
    clips: [
      { id: 'c1', track: 'V1', videoStartMs: 0, videoEndMs: 4000, audioStartMs: 0, audioEndMs: 4000 },
    ],
  });
  const md = renderMarkdown(result);
  assert.match(md, /전체 상태: \*\*통과\*\*/);
  assert.match(md, /## 정책/);
  assert.match(md, /## 클립별 판정/);
  assert.match(md, /## 인접 오디오 경계/);
  assert.match(md, /## 정렬 제안/);
  assert.match(md, /## 발견 사항/);
  assert.match(md, /\| c1 \| V1 \| 아니오 \| 동기 \|/);
});

test('빈 타임라인 마크다운은 클립 없음 안내를 표시한다', () => {
  const result = analyzeTimeline({ policy: {}, clips: [] });
  assert.match(result.markdown, /클립이 없습니다\./);
  assert.match(result.markdown, /INFO_EMPTY_TIMELINE/);
});

test('경고 결과 마크다운에 사유 코드와 상태가 표시된다', () => {
  const result = analyzeTimeline({
    policy: { maxOffsetMs: 300, minClipLengthMs: 500 },
    clips: [
      {
        id: 'j1',
        track: 'V1',
        videoStartMs: 4400,
        videoEndMs: 8400,
        audioStartMs: 4000,
        audioEndMs: 8400,
      },
    ],
  });
  assert.match(result.markdown, /전체 상태: \*\*경고\*\*/);
  assert.match(result.markdown, /WARN_OFFSET_EXCEEDED/);
  assert.match(result.markdown, /J컷\(오디오 선행\)/);
});

test('클립 id의 파이프 문자를 이스케이프한다', () => {
  const result = analyzeTimeline({
    policy: {},
    clips: [
      { id: 'a|b', track: 'V1', videoStartMs: 0, videoEndMs: 4000, audioStartMs: 0, audioEndMs: 4000 },
    ],
  });
  assert.match(result.markdown, /a\\\|b/);
});

test('잠금 차단 제안이 마크다운에 표시된다', () => {
  const result = analyzeTimeline({
    policy: { maxOffsetMs: 300, minClipLengthMs: 500, lockedClipsImmobile: true },
    clips: [
      {
        id: 'lk',
        track: 'V1',
        locked: true,
        videoStartMs: 4400,
        videoEndMs: 8400,
        audioStartMs: 4000,
        audioEndMs: 8400,
      },
    ],
  });
  assert.match(result.markdown, /WARN_LOCKED_ALIGNMENT_BLOCKED/);
  assert.match(result.markdown, /\| lk \| 예 \| 예 \|/);
});
