import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeTimeline, renderMarkdown } from '../../src/modules/monta-prep-timecode/scripts/edl/timecode-index.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..', 'src/modules/monta-prep-timecode');
const samplesDir = join(root, 'samples');
const examplesDir = join(root, 'examples');

function loadSample(file) {
  return JSON.parse(readFileSync(join(samplesDir, file), 'utf8'));
}

const sampleFiles = readdirSync(samplesDir)
  .filter((name) => name.endsWith('.json'))
  .sort();

test('합성 샘플은 5건이며 필수 3개 시나리오를 포함한다', () => {
  assert.ok(sampleFiles.length >= 5);
  assert.deepEqual(sampleFiles, [
    '01-same-fps-25.json',
    '02-23976-to-2997df.json',
    '03-invalid-dropframe-tc.json',
    '04-mixed-multiclip.json',
    '05-strict-policy.json',
  ]);
});

test('모든 샘플이 분석되고 예제 JSON/마크다운과 일치한다', () => {
  for (const file of sampleFiles) {
    const input = loadSample(file);
    const report = analyzeTimeline(input);
    const base = file.replace(/\.json$/, '');
    const savedPlan = JSON.parse(
      readFileSync(join(examplesDir, `${base}.plan.json`), 'utf8'),
    );
    const savedSummary = readFileSync(
      join(examplesDir, `${base}.summary.md`),
      'utf8',
    );
    assert.deepEqual(report, savedPlan, `${base} plan`);
    assert.equal(renderMarkdown(report), savedSummary, `${base} summary`);
  }
});

test('샘플 01: 동일 fps 정상 사례는 전체 통과다', () => {
  const report = analyzeTimeline(loadSample('01-same-fps-25.json'));
  assert.equal(report.summary.overallStatus, 'pass');
  assert.equal(report.summary.totalClips, 2);
  assert.equal(report.summary.totalDuplicates, 0);
  assert.equal(report.summary.totalDrops, 0);
  assert.deepEqual(
    report.clips.map((c) => [c.id, c.status, c.mapping.mode]),
    [
      ['A', 'pass', 'nearest'],
      ['B', 'pass', 'nearest'],
    ],
  );
});

test('샘플 02: 23.976→29.97 DF 변환은 경고와 중복 60개를 보고한다', () => {
  const report = analyzeTimeline(loadSample('02-23976-to-2997df.json'));
  assert.equal(report.timeline.fps.id, '29.97');
  assert.equal(report.timeline.dropFrame, true);
  assert.equal(report.summary.overallStatus, 'warning');
  const [a, b] = report.clips;
  assert.equal(a.source.fps.id, '23.976');
  assert.equal(a.mapping.duplicates.count, 60);
  assert.equal(a.status, 'warning');
  assert.equal(a.audio.endSampleMismatch, 0);
  assert.equal(b.source.startFrame, 17982);
  assert.equal(b.status, 'pass');
});

test('샘플 03: 잘못된 드롭프레임 타임코드는 오류로 검출된다', () => {
  const report = analyzeTimeline(loadSample('03-invalid-dropframe-tc.json'));
  assert.equal(report.summary.overallStatus, 'error');
  const byId = Object.fromEntries(report.clips.map((c) => [c.id, c]));
  assert.equal(byId.A.status, 'error');
  assert.equal(byId.A.timecode.errors[0].code, 'DROPPED_FRAME_NUMBER');
  assert.equal(byId.B.status, 'pass');
  assert.equal(byId.B.timecode.frame, 1800);
  assert.equal(byId.C.status, 'error');
  assert.equal(byId.C.timecode.errors[0].code, 'DROPPED_FRAME_NUMBER');
  assert.equal(byId.D.status, 'error');
  assert.ok(byId.D.timecode.errors.some((e) => e.code === 'SEPARATOR_MISMATCH'));
});

test('샘플 04: 혼합 멀티클립은 중복 20·누락 400을 집계한다', () => {
  const report = analyzeTimeline(loadSample('04-mixed-multiclip.json'));
  assert.equal(report.summary.overallStatus, 'warning');
  assert.equal(report.summary.totalClips, 5);
  assert.equal(report.summary.totalDuplicates, 20);
  assert.equal(report.summary.totalDrops, 400);
  const byId = Object.fromEntries(report.clips.map((c) => [c.id, c]));
  assert.equal(byId.A.mapping.duplicates.count, 10);
  assert.equal(byId.B.mapping.drops.count, 50);
  assert.equal(byId.C.mapping.drops.count, 350);
  assert.equal(byId.D.mapping.duplicates.count, 10);
  assert.equal(byId.E.status, 'pass');
  assert.equal(byId.B.audio.endSampleMismatch, 480);
});

test('샘플 05: 엄격 정책은 중복 불허와 좁은 허용 오차를 오류로 만든다', () => {
  const report = analyzeTimeline(loadSample('05-strict-policy.json'));
  assert.equal(report.summary.overallStatus, 'error');
  assert.equal(report.policy.allowDuplicates, false);
  assert.equal(report.policy.audioToleranceSamples, 0);
  const [a, b] = report.clips;
  assert.equal(a.status, 'error');
  assert.ok(a.checks.some((c) => c.id === 'mapping.duplicates' && c.status === 'error'));
  assert.ok(a.checks.some((c) => c.id === 'drift' && c.status === 'error'));
  assert.equal(b.status, 'pass');
});

test('모든 예제 마크다운은 클립 비교표를 포함한다', () => {
  for (const file of sampleFiles) {
    const base = file.replace(/\.json$/, '');
    const md = readFileSync(join(examplesDir, `${base}.summary.md`), 'utf8');
    assert.ok(md.includes('## 클립 비교표'), base);
    assert.ok(md.includes('| 클립 | 소스 fps | DF |'), base);
  }
});
