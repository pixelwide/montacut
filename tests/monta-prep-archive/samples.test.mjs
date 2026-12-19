import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inspect } from '../../src/modules/monta-prep-archive/scripts/archive/inspect.mjs';
import { toMarkdown } from '../../src/modules/monta-prep-archive/scripts/archive/report.mjs';
import { validateInput } from '../../src/modules/monta-prep-archive/scripts/archive/schema.mjs';

function load(name) {
  return JSON.parse(readFileSync(new URL(`../../src/modules/monta-prep-archive/samples/${name}.json`, import.meta.url), 'utf8'));
}

test('샘플 3건 모두 스키마 검증을 통과한다', () => {
  for (const name of ['normal', 'missing-corrupt', 'orphan-broken']) {
    const result = validateInput(load(name));
    assert.equal(result.ok, true, `${name}: ${JSON.stringify(result.errors)}`);
  }
});

test('정상 샘플은 이슈 없이 복원 가능하다', () => {
  const r = inspect(load('normal'));
  assert.equal(r.restorable, true);
  assert.equal(r.status, 'restorable');
  assert.deepEqual(r.issues, []);
  assert.equal(r.missing.length, 0);
  assert.equal(r.corrupted.length, 0);
  assert.equal(r.orphans.length, 0);
});

test('누락·손상 샘플은 필수 누락과 체크섬 불일치를 차단하고 크기 불일치를 경고한다', () => {
  const r = inspect(load('missing-corrupt'));
  assert.equal(r.restorable, false);
  assert.equal(r.status, 'blocked');
  assert.deepEqual(
    r.issues.map((i) => `${i.severity}:${i.code}`),
    ['block:MISSING_REQUIRED', 'block:CHECKSUM_MISMATCH', 'warn:SIZE_MISMATCH'],
  );
  assert.deepEqual(
    r.missing.map((m) => [m.path, m.severity, m.allowed]),
    [
      ['media/raw/clip-001.mp4', 'block', false],
      ['cache/thumb-001.jpg', 'none', true],
    ],
  );
  assert.deepEqual(
    r.corrupted.map((c) => [c.path, c.reasons]),
    [
      ['proxies/clip-001.proxy.mp4', ['checksum']],
      ['renders/final.mp4', ['size']],
    ],
  );
});

test('고아·참조 깨짐 샘플은 참조 오류를 차단하고 고아·프록시·렌더 경고를 낸다', () => {
  const r = inspect(load('orphan-broken'));
  assert.equal(r.restorable, false);
  assert.equal(r.status, 'blocked');
  assert.deepEqual(
    r.issues.map((i) => `${i.severity}:${i.code}`),
    [
      'block:BROKEN_REF',
      'warn:PROXY_NO_MEDIA_REF',
      'warn:RENDER_NO_PROJECT_REF',
      'warn:ORPHAN_FILE',
    ],
  );
  assert.deepEqual(r.orphans, ['extras/clip-orphan.bin']);
  assert.deepEqual(r.ignoredOrphans, ['cache/tmp.bin']);
});

test('샘플 마크다운 리포트가 생성된다', () => {
  const r = inspect(load('orphan-broken'));
  const md = toMarkdown(r);
  assert.match(md, /\*\*복원 불가\*\*/);
  assert.match(md, /extras\/clip-orphan\.bin/);
  assert.match(md, /BROKEN_REF/);
});
