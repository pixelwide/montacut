import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeTimeline } from './analyze.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const samplesDir = join(root, 'samples');

function loadSample(name) {
  return JSON.parse(readFileSync(join(samplesDir, name), 'utf8'));
}

function analyzeSample(name) {
  return analyzeTimeline(loadSample(name));
}

function issueCodes(result) {
  return result.issues.map((i) => i.code);
}

test('합성 샘플이 최소 8건 존재한다', () => {
  const files = readdirSync(samplesDir).filter((f) => f.endsWith('.json'));
  assert.ok(files.length >= 8, `샘플 수가 부족합니다: ${files.length}`);
});

test('샘플: 동기 타임라인은 통과한다', () => {
  const result = analyzeSample('sync.json');
  assert.equal(result.status, 'pass');
  assert.equal(result.summary.syncCount, 2);
  assert.equal(result.summary.warningCount, 0);
  assert.equal(result.summary.errorCount, 0);
});

test('샘플: 정상 J컷은 통과한다', () => {
  const result = analyzeSample('j-cut-normal.json');
  assert.equal(result.status, 'pass');
  assert.equal(result.summary.jCutCount, 1);
  const jc2 = result.clips.find((c) => c.id === 'jc2');
  assert.equal(jc2.classification, 'j_cut');
  assert.equal(jc2.leadMs, 200);
  assert.equal(jc2.resultCode, 'OK_J_CUT');
});

test('샘플: 정상 L컷은 통과한다', () => {
  const result = analyzeSample('l-cut-normal.json');
  assert.equal(result.status, 'pass');
  assert.equal(result.summary.lCutCount, 1);
  const lc1 = result.clips.find((c) => c.id === 'lc1');
  assert.equal(lc1.classification, 'l_cut');
  assert.equal(lc1.tailMs, 200);
  assert.equal(lc1.resultCode, 'OK_L_CUT');
});

test('샘플: 오프셋 초과는 경고와 한도 정렬 제안을 낸다', () => {
  const result = analyzeSample('offset-exceeded.json');
  assert.equal(result.status, 'warning');
  assert.equal(result.summary.offsetExceededCount, 1);
  const oe2 = result.clips.find((c) => c.id === 'oe2');
  assert.equal(oe2.suggestion.required, true);
  assert.equal(oe2.suggestion.after.audioStartMs, 4100);
  assert.equal(oe2.suggestion.minLengthViolation, false);
});

test('샘플: 오디오 겹침은 경고와 겹침 해소 제안을 낸다', () => {
  const result = analyzeSample('audio-overlap.json');
  assert.equal(result.status, 'warning');
  assert.equal(result.summary.overlapCount, 1);
  const record = result.adjacency[0];
  assert.equal(record.kind, 'overlap');
  assert.equal(record.overlapMs, 200);
  assert.equal(record.suggestion.after.audioStartMs, 4100);
});

test('샘플: 오디오 빈틈은 경고와 빈틈 해소 제안을 낸다', () => {
  const result = analyzeSample('audio-gap.json');
  assert.equal(result.status, 'warning');
  assert.equal(result.summary.gapCount, 1);
  const record = result.adjacency[0];
  assert.equal(record.kind, 'gap');
  assert.equal(record.gapMs, 500);
  assert.equal(record.suggestion.after.audioStartMs, 4000);
});

test('샘플: 잠금 클립은 정렬 제안이 차단된다', () => {
  const result = analyzeSample('locked-clip.json');
  assert.equal(result.status, 'warning');
  const lk2 = result.clips.find((c) => c.id === 'lk2');
  assert.equal(lk2.locked, true);
  assert.equal(lk2.suggestion.blocked, true);
  assert.equal(lk2.suggestion.reasonCode, 'WARN_LOCKED_ALIGNMENT_BLOCKED');
  assert.deepEqual(lk2.suggestion.after, { audioStartMs: 4000, audioEndMs: 8500 });
  assert.ok(issueCodes(result).includes('WARN_LOCKED_ALIGNMENT_BLOCKED'));
});

test('샘플: 빈 타임라인은 통과와 안내 코드를 반환한다', () => {
  const result = analyzeSample('empty-timeline.json');
  assert.equal(result.status, 'pass');
  assert.equal(result.summary.clipCount, 0);
  assert.ok(issueCodes(result).includes('INFO_EMPTY_TIMELINE'));
  assert.match(result.markdown, /클립이 없습니다/);
});

test('샘플: 정렬 제안 최소 길이 위반을 탐지한다', () => {
  const result = analyzeSample('min-length-violation.json');
  assert.equal(result.status, 'warning');
  const ml2 = result.clips.find((c) => c.id === 'ml2');
  assert.equal(ml2.suggestion.minLengthViolation, true);
  assert.equal(ml2.suggestion.resultingAudioDurationMs, 800);
  assert.ok(issueCodes(result).includes('WARN_SUGGESTION_MIN_LENGTH_VIOLATION'));
});

test('샘플: 음수 길이는 오류로 분류한다', () => {
  const result = analyzeSample('negative-length.json');
  assert.equal(result.status, 'error');
  assert.equal(result.summary.negativeLengthCount, 2);
  assert.deepEqual(issueCodes(result), ['ERR_NEGATIVE_VIDEO_LENGTH', 'ERR_NEGATIVE_AUDIO_LENGTH']);
});

test('샘플: 구간 불일치는 경고와 정렬 제안을 낸다', () => {
  const result = analyzeSample('range-mismatch.json');
  assert.equal(result.status, 'warning');
  const rm1 = result.clips[0];
  assert.equal(rm1.classification, 'mismatch');
  assert.equal(rm1.suggestion.required, true);
  assert.deepEqual(rm1.suggestion.after, { audioStartMs: 0, audioEndMs: 4000 });
});

test('모든 샘플이 결정론적으로 동일한 JSON 결과를 낸다', () => {
  const first = analyzeSample('locked-clip.json');
  const second = analyzeSample('locked-clip.json');
  assert.deepEqual({ ...first, markdown: undefined }, { ...second, markdown: undefined });
});
