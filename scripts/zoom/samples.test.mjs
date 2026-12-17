import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectTimeline, formatMarkdown } from './index.mjs';
import { loadSamples } from './samples/index.mjs';

const samples = loadSamples();

function getSample(id) {
  const sample = samples.find((item) => item.id === id);
  assert.ok(sample, `샘플을 찾을 수 없습니다: ${id}`);
  return sample;
}

test('합성 샘플은 최소 8건이며 id가 중복되지 않는다', () => {
  assert.ok(samples.length >= 8, `샘플 수 ${samples.length}`);
  const ids = samples.map((sample) => sample.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('모든 합성 샘플의 판정이 기대 상태와 일치한다', () => {
  for (const sample of samples) {
    const result = inspectTimeline(sample.input);
    assert.equal(result.summary.status, sample.expectedStatus, `${sample.id} 상태 불일치`);
  }
});

test('모든 합성 샘플에 기대 사유 코드가 포함된다', () => {
  for (const sample of samples) {
    const result = inspectTimeline(sample.input);
    const codes = result.summary.checks.map((item) => item.code);
    for (const expected of sample.expectedCodes) {
      assert.ok(codes.includes(expected), `${sample.id}에 ${expected} 코드가 없습니다`);
    }
  }
});

test('모든 합성 샘플은 JSON 직렬화 가능하고 마크다운으로 변환된다', () => {
  for (const sample of samples) {
    const result = inspectTimeline(sample.input);
    assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
    const md = formatMarkdown(result);
    assert.ok(md.includes('# 몬타컷 타임라인 가상화 범위 검사 결과'));
    assert.ok(md.includes('판정: **'));
    for (const code of sample.expectedCodes) {
      assert.ok(md.includes(code), `${sample.id} 마크다운에 ${code} 없음`);
    }
  }
});

test('02 부분 겹침 샘플은 경계에 닿는 클립을 제외하고 부분 겹침만 선별한다', () => {
  const result = inspectTimeline(getSample('02-partial-overlap').input);
  assert.deepEqual(
    result.clips.selected.map((clip) => clip.id),
    ['p1', 'p2'],
  );
  assert.deepEqual(
    result.clips.skipped.map((clip) => clip.id),
    ['p3', 'p4'],
  );
});

test('03 오버스캔 경계 샘플은 오버스캔 안 클립만 선별한다', () => {
  const result = inspectTimeline(getSample('03-overscan-boundary').input);
  assert.deepEqual(
    result.clips.selected.map((clip) => clip.id),
    ['o1', 'o3', 'o5'],
  );
  assert.deepEqual(
    result.clips.skipped.map((clip) => clip.id),
    ['o2', 'o4'],
  );
  assert.ok(Math.abs(result.viewport.renderStart - 18) < 1e-9);
  assert.ok(Math.abs(result.viewport.renderEnd - 32) < 1e-9);
});

test('05 끝 클램프 샘플은 최대 스크롤로 보정한다', () => {
  const result = inspectTimeline(getSample('05-scroll-end-clamp').input);
  assert.equal(result.viewport.scrollClamp, 'end');
  assert.equal(result.viewport.effectiveScrollOffset, result.viewport.maxScrollOffset);
  assert.ok(Math.abs(result.viewport.visibleStart - 10) < 1e-9);
  assert.ok(Math.abs(result.viewport.visibleEnd - 30) < 1e-9);
});

test('06 음수 클램프 샘플은 스크롤을 0으로 보정한다', () => {
  const result = inspectTimeline(getSample('06-scroll-negative-clamp').input);
  assert.equal(result.viewport.scrollClamp, 'negative');
  assert.equal(result.viewport.effectiveScrollOffset, 0);
  assert.equal(result.viewport.visibleStart, 0);
});

test('07 축약 표시 샘플은 최소 너비 미만 클립만 축약으로 기록한다', () => {
  const result = inspectTimeline(getSample('07-collapsed-clip').input);
  assert.deepEqual(result.clips.collapsedIds, ['s1', 's3']);
  assert.equal(result.clips.selected.length, 4);
});

test('08 프레임 스냅 샘플은 시작 내림·끝 올림으로 스냅한다', () => {
  const result = inspectTimeline(getSample('08-frame-snap').input);
  assert.equal(result.frames.visible.startFrame, 78);
  assert.equal(result.frames.visible.endFrame, 528);
  assert.equal(result.frames.visible.startAdjusted, true);
  assert.equal(result.frames.visible.endAdjusted, true);
  assert.ok(Math.abs(result.frames.visible.snappedStart - 3.25) < 1e-9);
  assert.ok(Math.abs(result.frames.visible.snappedEnd - 22) < 1e-9);
});

test('11 앵커 클램프 샘플은 앵커 이탈을 기록한다', () => {
  const result = inspectTimeline(getSample('11-anchor-clamped').input);
  assert.equal(result.anchor.preserved, false);
  assert.equal(result.anchor.offsetClampKind, 'negative');
  assert.ok(Math.abs(result.anchor.driftPx - -25) < 1e-9);
  assert.ok(Math.abs(result.anchor.driftSec - -1) < 1e-9);
});
