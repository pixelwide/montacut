import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeProject } from '../../src/modules/monta-prep-colorspace/scripts/color/index.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const samplesDir = join(here, '..', '..', 'src/modules/monta-prep-colorspace', 'samples');

const sampleFiles = readdirSync(samplesDir)
  .filter((name) => name.endsWith('.json'))
  .sort();

function loadSample(fileName) {
  const input = JSON.parse(readFileSync(join(samplesDir, fileName), 'utf8'));
  return { input, report: analyzeProject(input) };
}

function codesOfClip(clip) {
  return clip.reasons.map((reason) => reason.code);
}

test('합성 샘플 파일이 8개 이상 존재한다', () => {
  assert.ok(sampleFiles.length >= 8);
});

test('01 정상 샘플은 통과한다', () => {
  const { report } = loadSample('01-normal-bt709.json');
  assert.equal(report.status, 'pass');
  for (const clip of report.clips) {
    assert.equal(clip.status, 'pass');
    assert.equal(clip.reasons.length, 0);
  }
});

test('02 로그 변환 누락 샘플은 MISSING_LOG_CONVERSION 오류다', () => {
  const { report } = loadSample('02-log-conversion-missing.json');
  assert.equal(report.status, 'error');
  assert.ok(codesOfClip(report.clips[0]).includes('MISSING_LOG_CONVERSION'));
});

test('03 범위 이중 변환 샘플은 RANGE_DOUBLE_CONVERSION 경고다', () => {
  const { report } = loadSample('03-range-double-conversion.json');
  assert.equal(report.status, 'warning');
  assert.ok(codesOfClip(report.clips[0]).includes('RANGE_DOUBLE_CONVERSION'));
});

test('04 톤매핑 누락 샘플은 MISSING_TONEMAPPING_BT2020_TO_BT709 오류다', () => {
  const { report } = loadSample('04-tonemapping-missing.json');
  assert.equal(report.status, 'error');
  assert.ok(
    codesOfClip(report.clips[0]).includes('MISSING_TONEMAPPING_BT2020_TO_BT709'),
  );
});

test('05 디더링 누락 샘플은 DITHERING_MISSING 경고다', () => {
  const { report } = loadSample('05-dithering-missing.json');
  assert.equal(report.status, 'warning');
  assert.ok(codesOfClip(report.clips[0]).includes('DITHERING_MISSING'));
});

test('06 알 수 없는 값 샘플은 UNKNOWN_COLORSPACE 오류다', () => {
  const { report } = loadSample('06-unknown-value.json');
  assert.equal(report.status, 'error');
  assert.ok(codesOfClip(report.clips[0]).includes('UNKNOWN_COLORSPACE'));
});

test('07 HDR에서 SDR 샘플은 톤매핑 누락 오류다', () => {
  const { report } = loadSample('07-hdr-to-sdr.json');
  assert.equal(report.status, 'error');
  const codes = codesOfClip(report.clips[0]);
  assert.ok(codes.includes('MISSING_TONEMAPPING_HDR_TO_SDR'));
  assert.ok(codes.includes('MISSING_TONEMAPPING_BT2020_TO_BT709'));
});

test('08 혼합 색공간 정상 샘플은 모든 클립이 통과한다', () => {
  const { report } = loadSample('08-mixed-colorspace-normal.json');
  assert.equal(report.status, 'pass');
  assert.equal(report.clips.length, 4);
  for (const clip of report.clips) {
    assert.equal(clip.status, 'pass');
    assert.equal(clip.reasons.length, 0);
  }
});

test('모든 샘플 클립은 판정 사유와 변환 계획 구조를 갖춘다', () => {
  for (const fileName of sampleFiles) {
    const { report } = loadSample(fileName);
    for (const clip of report.clips) {
      assert.equal(typeof clip.id, 'string');
      assert.ok(clip.id.length > 0);
      assert.ok(['pass', 'warning', 'error'].includes(clip.status));
      assert.ok(Array.isArray(clip.reasons));
      assert.ok(Array.isArray(clip.plan.steps));
      assert.ok(clip.plan.source);
      assert.ok(clip.plan.target);
      for (const reason of clip.reasons) {
        assert.equal(typeof reason.code, 'string');
        assert.ok(['error', 'warning'].includes(reason.severity));
        assert.match(reason.message, /[가-힣]/);
      }
    }
  }
});
