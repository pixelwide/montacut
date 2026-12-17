import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { buildReport, runScenario, formatMarkdown, formatJson } from './report.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '.');
const samplesPath = path.join(root, 'data', 'samples.json');
const samples = JSON.parse(readFileSync(samplesPath, 'utf8')).samples;

test('샘플: 합성 샘플 8건 이상, 고유 id, 필수 시나리오 포함', () => {
  assert.ok(samples.length >= 8, `샘플 수 ${samples.length}`);
  const ids = samples.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const required of [
    'basic-keyword', 'tag-and', 'tag-or', 'rating-label', 'date-range',
    'unused-only', 'normalized-tag', 'index-stale-mismatch',
  ]) {
    assert.ok(ids.includes(required), `누락된 샘플: ${required}`);
  }
});

test('샘플: 모든 시나리오의 검색 결과 id가 기대값과 일치', () => {
  const report = buildReport(samples);
  for (const sample of samples) {
    const scenario = report.scenarios.find((s) => s.scenarioId === sample.id);
    assert.deepEqual(scenario.resultIds, sample.expectResultIds, sample.id);
  }
});

test('샘플: 모든 시나리오의 종합 판정이 기대 상태와 일치', () => {
  const report = buildReport(samples);
  for (const sample of samples) {
    const scenario = report.scenarios.find((s) => s.scenarioId === sample.id);
    assert.equal(scenario.overallVerdict.status, sample.expectOverallStatus, sample.id);
  }
});

test('샘플: 인덱스/정합성/질의 기대 사유 코드 포함', () => {
  const report = buildReport(samples);
  for (const sample of samples) {
    const scenario = report.scenarios.find((s) => s.scenarioId === sample.id);
    const indexCodes = scenario.index.issues.map((i) => i.code);
    const freshnessCodes = scenario.freshness.issues.map((i) => i.code);
    const queryCodes = scenario.query.issues.map((i) => i.code);
    for (const code of sample.expectIndexCodes ?? []) {
      assert.ok(indexCodes.includes(code), `${sample.id}: 인덱스 코드 ${code}`);
    }
    for (const code of sample.expectFreshnessCodes ?? []) {
      assert.ok(freshnessCodes.includes(code), `${sample.id}: 정합성 코드 ${code}`);
    }
    for (const code of sample.expectQueryCodes ?? []) {
      assert.ok(queryCodes.includes(code), `${sample.id}: 질의 코드 ${code}`);
    }
  }
});

test('시나리오: 인덱스 갱신 불일치는 오래된 항목과 이름 불일치를 상세히 보고', () => {
  const sample = samples.find((s) => s.id === 'index-stale-mismatch');
  const scenario = runScenario(sample);
  const stale = scenario.freshness.issues.find((i) => i.code === 'STALE_INDEX_ENTRY');
  assert.ok(stale);
  assert.equal(stale.clipId, 'c3');
  assert.equal(stale.severity, 'error');
  const mismatch = scenario.freshness.issues.find((i) => i.code === 'INDEX_FIELD_MISMATCH');
  assert.ok(mismatch);
  assert.equal(mismatch.clipId, 'c1');
  assert.deepEqual(mismatch.fields, ['name']);
  assert.match(stale.message, /삭제된 클립/);
});

test('시나리오: 인덱스 동기화 시나리오는 정합성 통과', () => {
  const sample = samples.find((s) => s.id === 'index-sync-ok');
  const scenario = runScenario(sample);
  assert.deepEqual(scenario.freshness.issues, []);
  assert.equal(scenario.freshness.verdict.status, 'pass');
  assert.equal(scenario.index.entries.length, 1);
  assert.equal(scenario.index.entries[0].name, '여행 브이로그 최종');
});

test('리포트: 요약 카운트와 시나리오 구조', () => {
  const report = buildReport(samples);
  assert.equal(report.summary.scenarioCount, samples.length);
  assert.equal(report.summary.pass + report.summary.warning + report.summary.error, samples.length);
  assert.equal(report.summary.error, 3);
  assert.equal(report.summary.warning, 0);
  for (const scenario of report.scenarios) {
    assert.ok(Array.isArray(scenario.results));
    assert.ok(Array.isArray(scenario.resultIds));
    assert.ok(scenario.index.verdict.status);
    assert.ok(scenario.freshness.verdict.status);
    assert.ok(scenario.query.verdict.status);
  }
});

test('formatMarkdown: 요약 표, 한국어 판정, 결과 id, 사유 코드 포함', () => {
  const report = buildReport(samples);
  const md = formatMarkdown(report);
  assert.match(md, /^# 몬타컷 클립 메타데이터·태그 검색 인덱스 검사 요약/);
  assert.match(md, /\| 시나리오 \| 제목 \| 종합 판정 \|/);
  assert.match(md, /## index-stale-mismatch — 인덱스 갱신 불일치/);
  assert.match(md, /STALE_INDEX_ENTRY/);
  assert.match(md, /INDEX_FIELD_MISMATCH/);
  assert.match(md, /통과/);
  assert.match(md, /오류/);
  assert.match(md, /이슈 없음/);
  assert.match(md, /c1, c2, c5, c9/);
});

test('formatJson: 유효한 JSON으로 직렬화 및 라운드트립', () => {
  const report = buildReport(samples);
  const text = formatJson(report);
  const parsed = JSON.parse(text);
  assert.deepEqual(parsed.summary, report.summary);
  assert.equal(parsed.scenarios.length, samples.length);
});

test('runScenario: 비정상 입력도 안전하게 처리', () => {
  const scenario = runScenario({ id: 'empty', clips: null, query: null });
  assert.equal(scenario.scenarioId, 'empty');
  assert.equal(scenario.index.verdict.status, 'error');
  assert.deepEqual(scenario.resultIds, []);
});

test('CLI: --format json --sample basic-keyword 출력', () => {
  const out = execFileSync(
    process.execPath,
    [path.join(root, 'cli.mjs'), '--format', 'json', '--sample', 'basic-keyword'],
    { encoding: 'utf8' },
  );
  const report = JSON.parse(out);
  assert.equal(report.scenarios.length, 1);
  assert.deepEqual(report.scenarios[0].resultIds, ['c7', 'c2']);
  assert.equal(report.scenarios[0].overallVerdict.status, 'pass');
});

test('CLI: --format md 출력에 마크다운 요약 포함', () => {
  const out = execFileSync(
    process.execPath,
    [path.join(root, 'cli.mjs'), '--format', 'md', '--sample', 'validation-errors'],
    { encoding: 'utf8' },
  );
  assert.match(out, /# 몬타컷 클립 메타데이터/);
  assert.match(out, /DUPLICATE_ID/);
  assert.match(out, /EMPTY_TAG/);
  assert.match(out, /INVALID_RATING/);
  assert.match(out, /INVALID_DATE/);
});
