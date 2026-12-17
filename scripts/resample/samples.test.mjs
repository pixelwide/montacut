import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  ACTIONS,
  REASONS,
  evaluatePlan,
  formatMarkdown,
} from './index.mjs';

const clipsUrl = new URL('./samples/clips.json', import.meta.url);
const rulesUrl = new URL('./samples/rules.json', import.meta.url);
const cliPath = fileURLToPath(new URL('./cli.mjs', import.meta.url));
const clipsPath = fileURLToPath(clipsUrl);
const rulesPath = fileURLToPath(rulesUrl);

async function loadSamples() {
  const [clipsText, rulesText] = await Promise.all([
    readFile(clipsUrl, 'utf8'),
    readFile(rulesUrl, 'utf8'),
  ]);
  return {
    clips: JSON.parse(clipsText),
    rules: JSON.parse(rulesText),
  };
}

test('합성 샘플 파일은 최소 12건 이상이다', async () => {
  const { clips } = await loadSamples();
  assert.ok(Array.isArray(clips));
  assert.ok(clips.length >= 12, `샘플 수가 부족합니다: ${clips.length}`);
});

test('합성 샘플은 18건이며 ID 가 모두 고유하다', async () => {
  const { clips } = await loadSamples();
  assert.equal(clips.length, 18);
  const ids = clips.map((clip) => clip.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('합성 샘플은 세 가지 등급을 모두 포함한다', async () => {
  const { clips, rules } = await loadSamples();
  const plan = evaluatePlan(clips, rules);
  assert.equal(plan.summary.total, 18);
  assert.deepEqual(plan.summary.counts, {
    normal: 5,
    warning: 10,
    blocked: 3,
  });
  assert.deepEqual(plan.summary.blockedIds, ['clip-08', 'clip-13', 'clip-16']);
});

test('합성 샘플은 주요 사유 코드를 모두 시연한다', async () => {
  const { clips, rules } = await loadSamples();
  const plan = evaluatePlan(clips, rules);
  const expectedCodes = [
    REASONS.IDENTICAL_RATE.code,
    REASONS.INTEGER_RATIO.code,
    REASONS.FRACTIONAL_RATIO.code,
    REASONS.UPSAMPLE_NO_GAIN.code,
    REASONS.DOWNSAMPLE.code,
    REASONS.BROADCAST_MISMATCH.code,
    REASONS.DITHER_REQUIRED.code,
    REASONS.HIGH_QUALITY_REQUIRED.code,
    REASONS.LOW_SOURCE_RATE.code,
    REASONS.RATIO_OUT_OF_RANGE.code,
    REASONS.LENGTH_ERROR_EXCEEDED.code,
    REASONS.INVALID_INPUT.code,
  ];
  for (const code of expectedCodes) {
    assert.ok(plan.summary.reasonCounts[code] >= 1, `샘플에 없는 사유 코드: ${code}`);
  }
});

test('샘플 clip-03 은 44.1k→48k 방송 불일치와 고품질 리샘플·디더 조치를 받는다', async () => {
  const { clips, rules } = await loadSamples();
  const plan = evaluatePlan(clips, rules);
  const clip = plan.clips.find((item) => item.id === 'clip-03');
  assert.ok(clip);
  assert.equal(clip.grade, 'warning');
  assert.equal(clip.broadcastMismatch, true);
  assert.equal(clip.broadcastTransition, '44.1kHz→48kHz');
  assert.equal(clip.ratioFraction.label, '160:147');
  assert.equal(clip.expectedOutputSamples, 480000);
  assert.deepEqual(clip.actions, [
    ACTIONS.HIGH_QUALITY_RESAMPLE,
    ACTIONS.DITHER,
  ]);
});

test('샘플 clip-08 은 허용 비율 초과로 차단된다', async () => {
  const { clips, rules } = await loadSamples();
  const plan = evaluatePlan(clips, rules);
  const clip = plan.clips.find((item) => item.id === 'clip-08');
  assert.equal(clip.grade, 'blocked');
  assert.equal(clip.ratio, 12);
  assert.ok(clip.reasonCodes.includes(REASONS.RATIO_OUT_OF_RANGE.code));
  assert.deepEqual(clip.actions, [ACTIONS.REQUEST_SOURCE]);
});

test('샘플 clip-13 은 반올림 길이 오차로 차단된다', async () => {
  const { clips, rules } = await loadSamples();
  const plan = evaluatePlan(clips, rules);
  const clip = plan.clips.find((item) => item.id === 'clip-13');
  assert.equal(clip.grade, 'blocked');
  assert.equal(clip.expectedOutputSamples, 480141);
  assert.ok(Math.abs(clip.lengthErrorMs - 0.0103458) < 1e-6);
  assert.ok(clip.reasonCodes.includes(REASONS.LENGTH_ERROR_EXCEEDED.code));
  assert.deepEqual(clip.actions, [ACTIONS.REQUEST_SOURCE]);
});

test('샘플 clip-15 는 정수비 다운샘플 정상 판정이다', async () => {
  const { clips, rules } = await loadSamples();
  const plan = evaluatePlan(clips, rules);
  const clip = plan.clips.find((item) => item.id === 'clip-15');
  assert.equal(clip.grade, 'normal');
  assert.equal(clip.ratioFraction.label, '1:2');
  assert.equal(clip.integerRatio, true);
  assert.equal(clip.ditherRequired, false);
  assert.deepEqual(clip.actions, [ACTIONS.INTEGER_RESAMPLE]);
});

test('샘플 clip-16 은 입력오류로 차단된다', async () => {
  const { clips, rules } = await loadSamples();
  const plan = evaluatePlan(clips, rules);
  const clip = plan.clips.find((item) => item.id === 'clip-16');
  assert.equal(clip.grade, 'blocked');
  assert.deepEqual(clip.reasonCodes, [REASONS.INVALID_INPUT.code]);
  assert.deepEqual(clip.actions, [ACTIONS.REQUEST_SOURCE]);
});

test('모든 샘플 클립은 중복 없는 권장 조치 목록을 가진다', async () => {
  const { clips, rules } = await loadSamples();
  const plan = evaluatePlan(clips, rules);
  for (const clip of plan.clips) {
    assert.ok(clip.actions.length >= 1, `${clip.id}: 조치 없음`);
    assert.equal(new Set(clip.actions).size, clip.actions.length, `${clip.id}: 중복 조치`);
  }
});

test('모든 샘플 클립의 사유 코드는 한국어이다', async () => {
  const { clips, rules } = await loadSamples();
  const plan = evaluatePlan(clips, rules);
  for (const clip of plan.clips) {
    for (const reason of clip.reasons) {
      assert.match(reason.code, /[가-힣]/, `${clip.id}: 한국어가 아닌 사유 코드 ${reason.code}`);
    }
  }
});

test('샘플 규칙으로 만든 마크다운은 모든 클립과 요약을 포함한다', async () => {
  const { clips, rules } = await loadSamples();
  const plan = evaluatePlan(clips, rules);
  const markdown = formatMarkdown(plan);
  assert.ok(markdown.includes('전체 클립: **18건**'));
  assert.ok(markdown.includes('정상: **5건** / 주의: **10건** / 차단: **3건**'));
  for (const clip of clips) {
    assert.ok(markdown.includes(`| ${clip.id} |`), `마크다운에 없는 클립: ${clip.id}`);
  }
});

test('CLI 는 JSON 모드로 평가 결과를 출력한다', () => {
  const stdout = execFileSync(
    process.execPath,
    [cliPath, clipsPath, rulesPath, '--json'],
    { encoding: 'utf8' },
  );
  const result = JSON.parse(stdout);
  assert.equal(result.summary.total, 18);
  assert.deepEqual(result.summary.counts, {
    normal: 5,
    warning: 10,
    blocked: 3,
  });
});

test('CLI 는 기본 마크다운 모드로 요약을 출력한다', () => {
  const stdout = execFileSync(
    process.execPath,
    [cliPath, clipsPath, rulesPath],
    { encoding: 'utf8' },
  );
  assert.ok(stdout.includes('# 몬타컷 오디오 리샘플 품질 검사 요약'));
  assert.ok(stdout.includes('| clip-13 |'));
});
