import test from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from '../../src/modules/monta-prep-archive/scripts/archive/inspect.mjs';
import { baseInput, entry, sha, snap } from './fixtures.mjs';

function codes(result) {
  return result.issues.map((i) => i.code);
}

test('필수 파일이 누락되면 차단한다', () => {
  const r = inspect(baseInput({ snapshots: [] }));
  assert.equal(r.restorable, false);
  assert.equal(r.status, 'blocked');
  assert.equal(codes(r)[0], 'MISSING_REQUIRED');
  assert.equal(r.counts.block, 1);
  assert.equal(r.missing.length, 1);
  assert.equal(r.missing[0].required, true);
  assert.equal(r.missing[0].severity, 'block');
});

test('선택 파일이 누락되면 경고한다', () => {
  const input = baseInput({
    manifest: [entry({ required: false })],
    snapshots: [],
  });
  const r = inspect(input);
  assert.equal(r.restorable, true);
  assert.equal(r.status, 'restorable_with_warnings');
  assert.equal(codes(r)[0], 'MISSING_OPTIONAL');
  assert.equal(r.missing[0].severity, 'warn');
});

test('캐시 누락은 기본 설정에서 허용된다', () => {
  const input = {
    manifest: [entry({ path: 'cache/thumb.jpg', kind: 'cache', required: false })],
    snapshots: [],
  };
  const r = inspect(input);
  assert.equal(r.restorable, true);
  assert.equal(r.status, 'restorable');
  assert.deepEqual(r.issues, []);
  assert.equal(r.missing[0].allowed, true);
  assert.equal(r.missing[0].severity, 'none');
  assert.equal(r.summaryByKind.cache.missingAllowed, 1);
});

test('allowMissingCache=false이면 캐시 누락을 경고한다', () => {
  const input = baseInput({
    manifest: [entry({ path: 'cache/thumb.jpg', kind: 'cache', required: false })],
    snapshots: [],
    config: { allowMissingCache: false },
  });
  const r = inspect(input);
  assert.equal(codes(r)[0], 'MISSING_OPTIONAL');
  assert.equal(r.status, 'restorable_with_warnings');
});

test('필수 캐시는 allowMissingCache=true여도 누락 시 차단한다', () => {
  const input = baseInput({
    manifest: [entry({ path: 'cache/thumb.jpg', kind: 'cache', required: true })],
    snapshots: [],
  });
  const r = inspect(input);
  assert.equal(r.restorable, false);
  assert.equal(codes(r)[0], 'MISSING_REQUIRED');
  assert.equal(r.summaryByKind.cache.missing, 1);
});

test('체크섬 불일치는 차단하고 손상 목록에 기록한다', () => {
  const input = baseInput({
    snapshots: [snap({ sha256: sha('tampered') })],
  });
  const r = inspect(input);
  assert.equal(r.restorable, false);
  assert.equal(codes(r)[0], 'CHECKSUM_MISMATCH');
  assert.equal(r.corrupted.length, 1);
  assert.deepEqual(r.corrupted[0].reasons, ['checksum']);
  assert.equal(r.summaryByKind.project.corrupted, 1);
});

test('대문자 sha256은 소문자와 동일하게 취급한다', () => {
  const input = baseInput({
    manifest: [entry({ sha256: sha('projects/main.montacut.json').toUpperCase() })],
    snapshots: [snap()],
  });
  const r = inspect(input);
  assert.deepEqual(r.issues, []);
  assert.equal(r.restorable, true);
});

test('크기 불일치는 기본 설정에서 경고한다', () => {
  const input = baseInput({
    snapshots: [snap({ size: 101 })],
  });
  const r = inspect(input);
  assert.equal(r.restorable, true);
  assert.equal(r.status, 'restorable_with_warnings');
  assert.equal(codes(r)[0], 'SIZE_MISMATCH');
  assert.equal(r.issues[0].severity, 'warn');
  assert.deepEqual(r.corrupted[0].reasons, ['size']);
  assert.equal(r.corrupted[0].expectedSize, 100);
  assert.equal(r.corrupted[0].actualSize, 101);
});

test('크기 차이가 허용 오차 이내면 통과한다', () => {
  const input = baseInput({
    snapshots: [snap({ size: 105 })],
    config: { sizeTolerance: 5 },
  });
  const r = inspect(input);
  assert.deepEqual(r.issues, []);
  assert.equal(r.restorable, true);
});

test('크기 차이가 허용 오차와 같은 경계값이면 통과한다', () => {
  const input = baseInput({
    snapshots: [snap({ size: 95 })],
    config: { sizeTolerance: 5 },
  });
  const r = inspect(input);
  assert.deepEqual(r.issues, []);
});

test('크기 차이가 허용 오차를 1바이트 초과하면 경고한다', () => {
  const input = baseInput({
    snapshots: [snap({ size: 106 })],
    config: { sizeTolerance: 5 },
  });
  const r = inspect(input);
  assert.equal(codes(r)[0], 'SIZE_MISMATCH');
  assert.equal(r.issues[0].severity, 'warn');
});

test('strictSize=true이면 크기 불일치를 차단한다', () => {
  const input = baseInput({
    snapshots: [snap({ size: 101 })],
    config: { strictSize: true },
  });
  const r = inspect(input);
  assert.equal(r.restorable, false);
  assert.equal(r.issues[0].code, 'SIZE_MISMATCH');
  assert.equal(r.issues[0].severity, 'block');
});

test('체크섬과 크기가 모두 다르면 손상 항목 하나에 두 사유를 기록한다', () => {
  const input = baseInput({
    snapshots: [snap({ size: 99, sha256: sha('tampered') })],
  });
  const r = inspect(input);
  assert.equal(r.corrupted.length, 1);
  assert.deepEqual(r.corrupted[0].reasons, ['checksum', 'size']);
  assert.deepEqual(codes(r), ['CHECKSUM_MISMATCH', 'SIZE_MISMATCH']);
});

test('매니페스트에 없는 파일은 고아 파일로 경고한다', () => {
  const input = baseInput({
    snapshots: [snap(), snap({ path: 'extras/orphan.bin', size: 10, sha256: sha('orphan') })],
  });
  const r = inspect(input);
  assert.equal(r.restorable, true);
  assert.equal(r.status, 'restorable_with_warnings');
  assert.equal(codes(r)[0], 'ORPHAN_FILE');
  assert.deepEqual(r.orphans, ['extras/orphan.bin']);
});

test('cache/ 접두사 고아 파일은 기본 설정에서 제외된다', () => {
  const input = baseInput({
    snapshots: [snap(), snap({ path: 'cache/tmp.bin', size: 10, sha256: sha('tmp') })],
  });
  const r = inspect(input);
  assert.deepEqual(r.issues, []);
  assert.deepEqual(r.orphans, []);
  assert.deepEqual(r.ignoredOrphans, ['cache/tmp.bin']);
});

test('ignoreOrphanPrefixes를 비우면 cache/ 고아 파일도 경고한다', () => {
  const input = baseInput({
    snapshots: [snap(), snap({ path: 'cache/tmp.bin', size: 10, sha256: sha('tmp') })],
    config: { ignoreOrphanPrefixes: [] },
  });
  const r = inspect(input);
  assert.equal(codes(r)[0], 'ORPHAN_FILE');
  assert.deepEqual(r.orphans, ['cache/tmp.bin']);
});

test('참조 대상이 매니페스트에 없으면 차단한다', () => {
  const input = baseInput({
    manifest: [entry({ refs: ['media/missing.mp4'] })],
  });
  const r = inspect(input);
  assert.equal(r.restorable, false);
  assert.equal(codes(r)[0], 'BROKEN_REF');
  assert.equal(r.issues[0].relatedPath, 'media/missing.mp4');
});

test('원본 미디어를 참조하지 않는 프록시는 경고한다', () => {
  const input = baseInput({
    manifest: [
      entry({ path: 'media/clip.mp4', kind: 'media' }),
      entry({ path: 'proxies/clip.proxy.mp4', kind: 'proxy', refs: [], required: false }),
    ],
    snapshots: [
      snap({ path: 'media/clip.mp4' }),
      snap({ path: 'proxies/clip.proxy.mp4' }),
    ],
  });
  const r = inspect(input);
  assert.equal(r.restorable, true);
  assert.ok(codes(r).includes('PROXY_NO_MEDIA_REF'));
  assert.equal(r.issues.find((i) => i.code === 'PROXY_NO_MEDIA_REF').severity, 'warn');
});

test('원본 미디어를 참조하는 프록시는 경고하지 않는다', () => {
  const input = baseInput({
    manifest: [
      entry({ path: 'media/clip.mp4', kind: 'media' }),
      entry({ path: 'proxies/clip.proxy.mp4', kind: 'proxy', refs: ['media/clip.mp4'], required: false }),
    ],
    snapshots: [
      snap({ path: 'media/clip.mp4' }),
      snap({ path: 'proxies/clip.proxy.mp4' }),
    ],
  });
  const r = inspect(input);
  assert.deepEqual(r.issues, []);
});

test('프록시가 미디어가 아닌 항목만 참조하면 경고한다', () => {
  const input = baseInput({
    manifest: [
      entry({ path: 'projects/p.json', kind: 'project' }),
      entry({ path: 'proxies/clip.proxy.mp4', kind: 'proxy', refs: ['projects/p.json'], required: false }),
    ],
    snapshots: [
      snap({ path: 'projects/p.json' }),
      snap({ path: 'proxies/clip.proxy.mp4' }),
    ],
  });
  const r = inspect(input);
  assert.ok(codes(r).includes('PROXY_NO_MEDIA_REF'));
});

test('프로젝트를 참조하지 않는 렌더 산출물은 경고한다', () => {
  const input = baseInput({
    manifest: [
      entry({ path: 'renders/final.mp4', kind: 'render', refs: [], required: false }),
    ],
    snapshots: [snap({ path: 'renders/final.mp4' })],
  });
  const r = inspect(input);
  assert.equal(r.restorable, true);
  assert.ok(codes(r).includes('RENDER_NO_PROJECT_REF'));
  assert.equal(r.issues.find((i) => i.code === 'RENDER_NO_PROJECT_REF').severity, 'warn');
});

test('프로젝트를 참조하는 렌더 산출물은 경고하지 않는다', () => {
  const input = baseInput({
    manifest: [
      entry({ path: 'projects/p.json', kind: 'project' }),
      entry({ path: 'renders/final.mp4', kind: 'render', refs: ['projects/p.json'], required: false }),
    ],
    snapshots: [
      snap({ path: 'projects/p.json' }),
      snap({ path: 'renders/final.mp4' }),
    ],
  });
  const r = inspect(input);
  assert.deepEqual(r.issues, []);
});

test('경고만 있으면 복원 가능(경고 있음) 상태가 된다', () => {
  const input = baseInput({
    snapshots: [snap(), snap({ path: 'extras/orphan.bin', size: 1, sha256: sha('o') })],
  });
  const r = inspect(input);
  assert.equal(r.restorable, true);
  assert.equal(r.status, 'restorable_with_warnings');
  assert.equal(r.counts.block, 0);
  assert.equal(r.counts.warn, 1);
});

test('스키마 오류가 있으면 차단하고 schemaErrors와 issues에 남긴다', () => {
  const r = inspect({ manifest: [entry({ kind: 'bad' })], snapshots: [snap()] });
  assert.equal(r.ok, false);
  assert.equal(r.restorable, false);
  assert.equal(r.status, 'blocked');
  assert.equal(r.schemaErrors[0].code, 'INVALID_KIND');
  assert.equal(r.issues[0].code, 'INVALID_KIND');
  assert.equal(r.issues[0].severity, 'block');
});

test('중복 경로는 차단된다', () => {
  const r = inspect(baseInput({
    manifest: [entry(), entry()],
  }));
  assert.equal(r.restorable, false);
  assert.equal(r.issues[0].code, 'DUPLICATE_PATH');
});

test('절대 경로와 상위 디렉토리 탈출은 차단된다', () => {
  const abs = inspect(baseInput({ manifest: [entry({ path: '/abs/path.json' })] }));
  assert.equal(abs.restorable, false);
  assert.equal(abs.issues[0].code, 'ABSOLUTE_PATH');

  const esc = inspect(baseInput({ manifest: [entry({ path: '../escape.json' })] }));
  assert.equal(esc.restorable, false);
  assert.equal(esc.issues[0].code, 'PARENT_ESCAPE');
});

test('종류별 요약이 개수와 바이트를 집계한다', () => {
  const input = baseInput({
    manifest: [
      entry({ path: 'projects/p.json', kind: 'project', size: 100, sha256: sha('p') }),
      entry({ path: 'media/a.mp4', kind: 'media', size: 500, sha256: sha('m') }),
      entry({ path: 'cache/c.jpg', kind: 'cache', size: 20, sha256: sha('c'), required: false }),
    ],
    snapshots: [
      snap({ path: 'projects/p.json', size: 100, sha256: sha('p') }),
      snap({ path: 'media/a.mp4', size: 400, sha256: sha('m') }),
    ],
  });
  const r = inspect(input);
  assert.equal(r.summaryByKind.project.manifestCount, 1);
  assert.equal(r.summaryByKind.project.present, 1);
  assert.equal(r.summaryByKind.media.manifestCount, 1);
  assert.equal(r.summaryByKind.media.corrupted, 1);
  assert.equal(r.summaryByKind.media.bytesExpected, 500);
  assert.equal(r.summaryByKind.media.bytesActual, 400);
  assert.equal(r.summaryByKind.cache.missingAllowed, 1);
  assert.equal(r.summaryByKind.proxy.manifestCount, 0);
});

test('선택 항목 누락은 캐시가 아니면 allowMissingCache 와 무관하게 경고한다', () => {
  const input = baseInput({
    manifest: [
      entry({ path: 'projects/main.montacut.json', kind: 'project' }),
      entry({ path: 'renders/optional.mp4', kind: 'render', required: false, refs: ['projects/main.montacut.json'] }),
    ],
    snapshots: [snap()],
    config: { allowMissingCache: true },
  });
  const r = inspect(input);
  assert.equal(r.restorable, true);
  assert.equal(r.status, 'restorable_with_warnings');
  assert.equal(codes(r)[0], 'MISSING_OPTIONAL');
  assert.equal(r.missing[0].allowed, false);
  assert.equal(r.summaryByKind.render.missing, 1);
});

test('고아 무시 접두사는 정확한 접두사 일치에만 적용된다', () => {
  const input = baseInput({
    snapshots: [
      snap(),
      snap({ path: 'cache/tmp.bin', size: 1, sha256: sha('a') }),
      snap({ path: 'cache2/other.bin', size: 1, sha256: sha('b') }),
    ],
  });
  const r = inspect(input);
  assert.deepEqual(r.ignoredOrphans, ['cache/tmp.bin']);
  assert.deepEqual(r.orphans, ['cache2/other.bin']);
  assert.deepEqual(codes(r), ['ORPHAN_FILE']);
});

test('스키마 오류가 여러 개면 모두 차단 이슈로 집계한다', () => {
  const r = inspect({ manifest: [null, 'bad'], snapshots: [null] });
  assert.equal(r.ok, false);
  assert.equal(r.status, 'blocked');
  assert.equal(r.schemaErrors.length, 3);
  assert.equal(r.issues.length, 3);
  assert.equal(r.counts.block, 3);
  assert.ok(r.issues.every((i) => i.severity === 'block'));
});

test('스키마 오류 경로와 무관하게 손상·누락 목록은 빈 배열이다', () => {
  const r = inspect({ manifest: [entry({ size: -1 })], snapshots: [snap()] });
  assert.deepEqual(r.missing, []);
  assert.deepEqual(r.corrupted, []);
  assert.deepEqual(r.orphans, []);
  assert.deepEqual(r.ignoredOrphans, []);
  assert.equal(r.summaryByKind.project.manifestCount, 0);
});

test('참조 대상이 존재하지만 손상된 경우 BROKEN_REF 는 나지 않는다', () => {
  const input = baseInput({
    manifest: [
      entry({ path: 'projects/main.montacut.json', kind: 'project' }),
      entry({ path: 'renders/final.mp4', kind: 'render', refs: ['projects/main.montacut.json'], required: false }),
    ],
    snapshots: [
      snap({ path: 'projects/main.montacut.json', sha256: sha('tampered') }),
      snap({ path: 'renders/final.mp4' }),
    ],
  });
  const r = inspect(input);
  assert.equal(codes(r).includes('BROKEN_REF'), false);
  assert.ok(codes(r).includes('CHECKSUM_MISMATCH'));
});

test('깨진 미디어 참조를 가진 프록시는 BROKEN_REF 와 참조 경고를 함께 낸다', () => {
  const input = baseInput({
    manifest: [
      entry({ path: 'proxies/clip.proxy.mp4', kind: 'proxy', refs: ['media/missing.mp4'], required: false }),
    ],
    snapshots: [snap({ path: 'proxies/clip.proxy.mp4' })],
  });
  const r = inspect(input);
  assert.equal(r.restorable, false);
  assert.deepEqual(codes(r), ['BROKEN_REF', 'PROXY_NO_MEDIA_REF']);
});

test('손상 사유는 중복 기록되지 않는다', () => {
  const input = baseInput({
    manifest: [entry({ sha256: sha('expected') })],
    snapshots: [snap({ size: 1, sha256: sha('actual') })],
  });
  const r = inspect(input);
  assert.equal(r.corrupted.length, 1);
  assert.deepEqual(r.corrupted[0].reasons, ['checksum', 'size']);
  assert.equal(r.corrupted[0].expectedSha256, sha('expected'));
  assert.equal(r.corrupted[0].actualSha256, sha('actual'));
});
