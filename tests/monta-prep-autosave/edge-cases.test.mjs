import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as api from '../../src/modules/monta-prep-autosave/scripts/autosave/index.mjs';
import { normalizeInput } from '../../src/modules/monta-prep-autosave/scripts/autosave/validate.mjs';
import { evaluateSnapshots, parseIsoTimestamp } from '../../src/modules/monta-prep-autosave/scripts/autosave/integrity.mjs';
import { applyRetention } from '../../src/modules/monta-prep-autosave/scripts/autosave/retention.mjs';
import { buildRecoveryPlan } from '../../src/modules/monta-prep-autosave/scripts/autosave/planner.mjs';
import { renderMarkdown } from '../../src/modules/monta-prep-autosave/scripts/autosave/markdown.mjs';
import { parseArgs, runCli } from '../../src/modules/monta-prep-autosave/scripts/autosave/cli.mjs';
import { REASON, STATUS } from '../../src/modules/monta-prep-autosave/scripts/autosave/constants.mjs';
import { snap, at } from '../../src/modules/monta-prep-autosave/helpers/fixtures.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..', 'src/modules/monta-prep-autosave');
const normalSample = path.join(root, 'samples', 'autosave', 'normal.json');

function evaluate(snapshots, options = {}) {
  return evaluateSnapshots(normalizeInput({ snapshots, ...options }));
}

test('공개 API 진입점이 모든 공개 함수와 상수를 재수출한다', () => {
  for (const name of [
    'REASON',
    'STATUS',
    'DEFAULT_POLICY',
    'DEFAULT_SUPPORTED_SCHEMA_VERSIONS',
    'MESSAGES',
    'normalizeInput',
    'evaluateSnapshots',
    'parseIsoTimestamp',
    'applyRetention',
    'compareRecency',
    'buildRecoveryPlan',
    'renderMarkdown',
  ]) {
    assert.ok(name in api, `누락된 export: ${name}`);
  }
});

test('parseIsoTimestamp는 존재하지 않는 달력 날짜와 범위 밖 시각을 거부한다', () => {
  assert.equal(parseIsoTimestamp('2026-02-30T10:00:00Z'), null);
  assert.equal(parseIsoTimestamp('2026-04-31T10:00:00Z'), null);
  assert.equal(parseIsoTimestamp('2026-02-29T10:00:00Z'), null);
  assert.equal(parseIsoTimestamp('2026-12-16T24:00:00Z'), null);
  assert.equal(parseIsoTimestamp('2026-12-16T10:60:00Z'), null);
  assert.equal(parseIsoTimestamp('2026-12-16T10:00:00+24:00'), null);
  assert.equal(parseIsoTimestamp('2026-12-16T10:00:00+09:60'), null);
});

test('parseIsoTimestamp는 윤년 2월 29일과 유효한 오프셋을 허용한다', () => {
  assert.notEqual(parseIsoTimestamp('2024-02-29T10:00:00Z'), null);
  assert.notEqual(parseIsoTimestamp('2026-12-16T10:00:00+09:00'), null);
  assert.notEqual(parseIsoTimestamp('2026-12-16T10:00:00-23:59'), null);
});

test('달력상 잘못된 createdAt은 구조 손상으로 제외된다', () => {
  const [result] = evaluate([snap({ createdAt: '2026-02-30T10:00:00Z' })]);
  assert.equal(result.healthy, false);
  assert.ok(result.exclusionCodes.includes(REASON.STRUCTURE_CORRUPT));
  assert.equal(result.createdAtMs, null);
});

test('희소 snapshots 배열의 빈 슬롯도 구조 손상 스냅샷으로 평가된다', () => {
  const snapshots = new Array(2);
  snapshots[0] = snap({ id: 'ok' });
  const normalized = normalizeInput({ snapshots });
  const evaluated = evaluateSnapshots(normalized);
  assert.equal(evaluated.length, 2);
  assert.equal(evaluated[0].healthy, true);
  assert.equal(evaluated[1].id, '스냅샷_2');
  assert.ok(evaluated[1].exclusionCodes.includes(REASON.STRUCTURE_CORRUPT));
});

test('policy의 null 필드는 기본값으로 채워지고 소수 간격은 허용된다', () => {
  const defaults = normalizeInput({
    snapshots: [],
    policy: { keepRecent: null, minIntervalMinutes: null },
  });
  assert.deepEqual(defaults.policy, { keepRecent: 5, minIntervalMinutes: 30 });
  const fractional = normalizeInput({
    snapshots: [],
    policy: { minIntervalMinutes: 0.5 },
  });
  assert.deepEqual(fractional.policy, { keepRecent: 5, minIntervalMinutes: 0.5 });
});

test('minIntervalMinutes가 NaN이면 예외를 던진다', () => {
  assert.throws(
    () => normalizeInput({ snapshots: [], policy: { minIntervalMinutes: NaN } }),
    /minIntervalMinutes/,
  );
});

test('projectId가 null이면 null로 정규화된다', () => {
  const normalized = normalizeInput({ projectId: null, snapshots: [] });
  assert.equal(normalized.projectId, null);
});

test('스냅샷별 lastManualSaveRevision이 잘못되면 구조 손상이다', () => {
  const [result] = evaluate([snap({ lastManualSaveRevision: '5' })]);
  assert.equal(result.healthy, false);
  assert.ok(result.exclusionCodes.includes(REASON.STRUCTURE_CORRUPT));
});

test('corrupted가 불리언이 아니면 구조 손상이다', () => {
  const [result] = evaluate([snap({ corrupted: 'yes' })]);
  assert.ok(result.exclusionCodes.includes(REASON.STRUCTURE_CORRUPT));
});

test('참조 미디어 수가 음수이면 구조 손상이다', () => {
  const [result] = evaluate([
    snap({ referencedMediaCount: -1, missingMediaCount: 0 }),
  ]);
  assert.ok(result.exclusionCodes.includes(REASON.STRUCTURE_CORRUPT));
});

test('공백만 다른 중복 ID도 중복 경고를 낸다', () => {
  const results = evaluate([
    snap({ id: 'dup', createdAt: at(0), projectRevision: 1 }),
    snap({ id: ' dup ', createdAt: at(10), projectRevision: 2 }),
  ]);
  assert.deepEqual(results[1].warnings.map((w) => w.code), [REASON.DUPLICATE_ID]);
});

test('제외된 스냅샷도 입력 순서 역행 비교 사슬에 포함된다', () => {
  const results = evaluate([
    snap({ id: 'a', createdAt: at(0), projectRevision: 5 }),
    snap({
      id: 'b',
      createdAt: at(10),
      projectRevision: 9,
      checksumMatches: false,
    }),
    snap({ id: 'c', createdAt: at(20), projectRevision: 8 }),
  ]);
  assert.ok(results[1].exclusionCodes.includes(REASON.CHECKSUM_MISMATCH));
  assert.ok(
    results[2].warnings.some((w) => w.code === REASON.REVISION_REGRESSION),
  );
  assert.match(results[2].warnings[0].message, /'b'/);
});

test('시각이 유효하지 않은 스냅샷은 역행 비교 사슬에서 건너뛴다', () => {
  const results = evaluate([
    snap({ id: 'a', createdAt: at(0), projectRevision: 5 }),
    snap({ id: 'b', createdAt: 'bad', projectRevision: 10 }),
    snap({ id: 'c', createdAt: at(20), projectRevision: 7 }),
  ]);
  assert.ok(results[1].exclusionCodes.includes(REASON.STRUCTURE_CORRUPT));
  assert.deepEqual(results[2].warnings, []);
});

test('보관 정책은 정상 스냅샷 수가 keepRecent 이하이면 모두 유지한다', () => {
  const normalized = normalizeInput({
    policy: { keepRecent: 5, minIntervalMinutes: 30 },
    snapshots: [
      snap({ id: 'a', createdAt: at(0) }),
      snap({ id: 'b', createdAt: at(1) }),
    ],
  });
  const retention = applyRetention(
    evaluateSnapshots(normalized),
    normalized.policy,
  );
  assert.deepEqual(retention.keep.map((e) => e.id).sort(), ['a', 'b']);
  assert.deepEqual(retention.delete, []);
  assert.ok(retention.keep.every((e) => e.reasonCodes.includes(REASON.KEEP_RECENT)));
});

test('같은 시각·같은 리비전 후보는 입력 인덱스 오름차순으로 순위를 정한다', () => {
  const plan = buildRecoveryPlan({
    snapshots: [
      snap({ id: 'first', createdAt: at(0), projectRevision: 3 }),
      snap({ id: 'second', createdAt: at(0), projectRevision: 3 }),
    ],
  });
  assert.equal(plan.recommended.id, 'first');
  assert.deepEqual(plan.candidates.map((c) => c.id), ['first', 'second']);
});

test('경고가 있는 정상 스냅샷도 복구 후보 1순위가 될 수 있다', () => {
  const plan = buildRecoveryPlan({
    lastManualSaveRevision: 10,
    snapshots: [snap({ id: 'old-but-healthy', createdAt: at(0), projectRevision: 4 })],
  });
  assert.equal(plan.recommended.id, 'old-but-healthy');
  assert.equal(plan.status, STATUS.WARNING);
  assert.deepEqual(
    plan.recommended.warningCodes,
    [REASON.OLDER_THAN_MANUAL],
  );
});

test('후보가 없으면 수동 저장이 최신이어도 비교 요약은 기본값이다', () => {
  const plan = buildRecoveryPlan({
    lastManualSaveRevision: 10,
    snapshots: [snap({ id: 'bad', checksumMatches: false })],
  });
  assert.equal(plan.recommended, null);
  assert.equal(plan.status, STATUS.ERROR);
  assert.equal(plan.summary.manualSave.manualSaveIsNewerThanRecommended, false);
  assert.equal(plan.summary.manualSave.olderCandidateCount, 0);
});

test('전부 손상이면 보관 정책 삭제 후보에 손상 사유 코드가 함께 남는다', () => {
  const plan = buildRecoveryPlan({
    snapshots: [snap({ id: 'bad', checksumMatches: false })],
  });
  assert.equal(plan.retention.keep.length, 0);
  assert.equal(plan.retention.delete.length, 1);
  assert.ok(plan.retention.delete[0].reasonCodes.includes(REASON.DELETE_INVALID));
  assert.ok(plan.retention.delete[0].reasonCodes.includes(REASON.CHECKSUM_MISMATCH));
});

test('마크다운 표 셀은 줄바꿈도 공백으로 치환한다', () => {
  const plan = buildRecoveryPlan({
    snapshots: [snap({ id: 'line1\nline2' })],
  });
  const md = renderMarkdown(plan);
  assert.ok(md.includes('line1 line2'));
  assert.equal(md.includes('line1\nline2'), false);
});

test('parseArgs는 --format 또는 --out 뒤 값이 없으면 오류를 던진다', () => {
  assert.throws(() => parseArgs(['in.json', '--format']), /--format 값이 필요/);
  assert.throws(() => parseArgs(['in.json', '--out']), /--out 값이 필요/);
  assert.throws(() => parseArgs(['in.json', '--format=']), /지원하지 않는 출력 형식/);
  assert.throws(() => parseArgs(['in.json', '--out=']), /--out 경로가 비어/);
});

test('parseArgs는 입력 파일을 두 개 받으면 오류를 던진다', () => {
  assert.throws(
    () => parseArgs(['a.json', 'b.json']),
    /입력 파일은 하나만/,
  );
});

test('runCli는 --out 값 누락 시 오류 코드 1을 반환한다', () => {
  const out = [];
  const err = [];
  const code = runCli([normalSample, '--out'], {
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
  });
  assert.equal(code, 1);
  assert.deepEqual(out, []);
  assert.match(err.join(''), /--out 값이 필요/);
});

test('runCli는 출력 파일을 쓸 수 없으면 오류 코드 1을 반환한다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'montacut-autosave-cli-'));
  const out = [];
  const err = [];
  const code = runCli(
    [normalSample, '--out', dir],
    {
      stdout: (text) => out.push(text),
      stderr: (text) => err.push(text),
    },
  );
  assert.equal(code, 1);
  assert.deepEqual(out, []);
  assert.match(err.join(''), /출력 파일을 쓸 수 없습니다/);
  fs.rmSync(dir, { recursive: true, force: true });
});
