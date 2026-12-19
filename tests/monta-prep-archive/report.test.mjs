import test from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from '../../src/modules/monta-prep-archive/scripts/archive/inspect.mjs';
import { toJson, toMarkdown } from '../../src/modules/monta-prep-archive/scripts/archive/report.mjs';
import { baseInput, entry, sha, snap } from './fixtures.mjs';

test('정상 결과 마크다운은 복원 가능 판정과 이슈 없음을 표시한다', () => {
  const md = toMarkdown(inspect(baseInput()));
  assert.match(md, /# 몬타컷 아카이브 무결성 검사 리포트/);
  assert.match(md, /\*\*복원 가능\*\*/);
  assert.match(md, /이슈가 없습니다/);
  assert.match(md, /스키마 오류 0건/);
});

test('차단 결과 마크다운은 복원 불가와 이슈 코드·경로를 표시한다', () => {
  const r = inspect(baseInput({
    manifest: [entry({ refs: ['media/none.mp4'] })],
    snapshots: [snap()],
  }));
  const md = toMarkdown(r);
  assert.match(md, /\*\*복원 불가\*\*/);
  assert.match(md, /BROKEN_REF/);
  assert.match(md, /projects\/main\.montacut\.json/);
});

test('누락·손상·고아 섹션이 각 목록을 렌더링한다', () => {
  const r = inspect(baseInput({
    manifest: [
      entry({ path: 'media/a.mp4', kind: 'media', required: true }),
      entry({ path: 'renders/b.mp4', kind: 'render', refs: ['media/a.mp4'], required: false }),
    ],
    snapshots: [
      snap({ path: 'renders/b.mp4', size: 999, sha256: sha('other') }),
      snap({ path: 'extras/orphan.bin', size: 5, sha256: sha('orphan') }),
    ],
  }));
  const md = toMarkdown(r);
  assert.match(md, /## 누락 파일/);
  assert.match(md, /## 손상 파일/);
  assert.match(md, /## 고아 파일/);
  assert.match(md, /media\/a\.mp4/);
  assert.match(md, /renders\/b\.mp4/);
  assert.match(md, /extras\/orphan\.bin/);
  assert.match(md, /checksum, size/);
});

test('스키마 오류 마크다운은 오류 코드와 메시지를 나열한다', () => {
  const r = inspect({ manifest: [entry({ size: -1 })], snapshots: [] });
  const md = toMarkdown(r);
  assert.match(md, /## 스키마 오류/);
  assert.match(md, /\[INVALID_SIZE\]/);
  assert.match(md, /크기\(size\)/);
});

test('마크다운은 경로의 파이프 문자를 이스케이프한다', () => {
  const path = 'media/a|b.mp4';
  const r = inspect(baseInput({
    manifest: [entry({ path, kind: 'media', sha256: sha(path) })],
    snapshots: [snap({ path, sha256: sha('tampered') })],
  }));
  const md = toMarkdown(r);
  assert.match(md, /media\/a\\\|b\.mp4/);
});

test('JSON 결과는 직렬화 후 원래 결과와 동일하다', () => {
  const r = inspect(baseInput());
  const json = toJson(r);
  assert.deepEqual(JSON.parse(json), r);
  assert.match(json, /"restorable": true/);
});

test('JSON 결과는 압축 옵션을 지원한다', () => {
  const r = inspect(baseInput());
  const compact = toJson(r, false);
  assert.equal(compact.includes('\n'), false);
  assert.deepEqual(JSON.parse(compact), r);
});

test('마크다운은 제외된 고아 파일 섹션을 렌더링한다', () => {
  const r = inspect(baseInput({
    snapshots: [
      snap(),
      snap({ path: 'cache/tmp.bin', size: 1, sha256: sha('tmp') }),
    ],
  }));
  const md = toMarkdown(r);
  assert.match(md, /제외된 고아 파일\(무시 접두사\): 1건/);
  assert.match(md, /cache\/tmp\.bin/);
});

test('차단·경고 결과의 JSON 도 원본과 동일하게 라운드트립된다', () => {
  const r = inspect(baseInput({
    manifest: [entry({ refs: ['media/none.mp4'] })],
    snapshots: [snap(), snap({ path: 'extras/orphan.bin', size: 1, sha256: sha('o') })],
  }));
  const parsed = JSON.parse(toJson(r, false));
  assert.deepEqual(parsed, r);
  assert.equal(parsed.status, 'blocked');
  assert.equal(parsed.counts.block, 1);
  assert.equal(parsed.counts.warn, 1);
});
