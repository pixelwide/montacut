import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  validateConfig,
  validateInput,
  validateManifest,
  validatePath,
  validateSnapshots,
} from '../../src/modules/monta-prep-archive/scripts/archive/schema.mjs';
import { baseInput, entry, sha, snap } from './fixtures.mjs';

test('유효한 입력은 스키마 검증을 통과한다', () => {
  const result = validateInput(baseInput());
  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
});

test('매니페스트가 배열이 아니면 한국어 오류를 반환한다', () => {
  const errors = validateManifest({});
  assert.equal(errors.length, 1);
  assert.equal(errors[0].code, 'INVALID_MANIFEST');
  assert.match(errors[0].message, /배열/);
});

test('스냅샷이 배열이 아니면 오류를 반환한다', () => {
  const errors = validateSnapshots(null);
  assert.equal(errors[0].code, 'INVALID_SNAPSHOTS');
  assert.match(errors[0].message, /배열/);
});

test('매니페스트 항목이 객체가 아니면 오류를 반환한다', () => {
  const errors = validateManifest(['not-object']);
  assert.equal(errors[0].code, 'INVALID_ENTRY');
  assert.match(errors[0].message, /객체/);
});

test('허용되지 않은 kind는 오류를 반환한다', () => {
  const errors = validateManifest([entry({ kind: 'thumbnail' })]);
  assert.equal(errors[0].code, 'INVALID_KIND');
  assert.match(errors[0].message, /project\/media\/proxy\/render\/cache/);
});

test('음수 크기는 오류를 반환한다', () => {
  const errors = validateManifest([entry({ size: -1 })]);
  assert.equal(errors[0].code, 'INVALID_SIZE');
  assert.match(errors[0].message, /0 이상의 정수/);
});

test('정수가 아닌 크기는 오류를 반환한다', () => {
  const errors = validateManifest([entry({ size: 1.5 })]);
  assert.equal(errors[0].code, 'INVALID_SIZE');
});

test('sha256 길이가 64가 아니면 오류를 반환한다', () => {
  const errors = validateManifest([entry({ sha256: 'abc123' })]);
  assert.equal(errors[0].code, 'INVALID_SHA256');
  assert.match(errors[0].message, /64자리 16진수/);
});

test('sha256에 16진수가 아닌 문자가 있으면 오류를 반환한다', () => {
  const errors = validateManifest([entry({ sha256: 'z'.repeat(64) })]);
  assert.equal(errors[0].code, 'INVALID_SHA256');
});

test('refs가 배열이 아니면 오류를 반환한다', () => {
  const errors = validateManifest([entry({ refs: 'media/a.mp4' })]);
  assert.equal(errors[0].code, 'INVALID_REFS');
});

test('refs 항목이 문자열이 아니면 오류를 반환한다', () => {
  const errors = validateManifest([entry({ refs: [123] })]);
  assert.equal(errors[0].code, 'INVALID_PATH');
  assert.match(errors[0].message, /참조 경로/);
});

test('required가 불리언이 아니면 오류를 반환한다', () => {
  const errors = validateManifest([entry({ required: 'yes' })]);
  assert.equal(errors[0].code, 'INVALID_REQUIRED');
  assert.match(errors[0].message, /불리언/);
});

test('절대 경로는 ABSOLUTE_PATH 오류를 반환한다', () => {
  const posix = validatePath('/etc/passwd');
  assert.equal(posix.ok, false);
  assert.equal(posix.code, 'ABSOLUTE_PATH');
  assert.match(posix.message, /절대 경로/);

  const win = validatePath('C:/Users/clip.mp4');
  assert.equal(win.ok, false);
  assert.equal(win.code, 'ABSOLUTE_PATH');
});

test('상위 디렉토리 탈출(../)은 PARENT_ESCAPE 오류를 반환한다', () => {
  const result = validatePath('media/../../secret.mp4');
  assert.equal(result.ok, false);
  assert.equal(result.code, 'PARENT_ESCAPE');
  assert.match(result.message, /상위 디렉토리 탈출/);
});

test('역슬래시 경로는 오류를 반환한다', () => {
  const result = validatePath('media\\clip.mp4');
  assert.equal(result.ok, false);
  assert.equal(result.code, 'INVALID_PATH');
  assert.match(result.message, /역슬래시/);
});

test('빈 경로 구간과 현재 디렉토리 표기는 오류를 반환한다', () => {
  assert.equal(validatePath('media//clip.mp4').ok, false);
  assert.equal(validatePath('media/clip.mp4/').ok, false);
  assert.equal(validatePath('./clip.mp4').ok, false);
});

test('빈 문자열 경로는 오류를 반환한다', () => {
  const result = validatePath('');
  assert.equal(result.ok, false);
  assert.equal(result.code, 'INVALID_PATH');
  assert.match(result.message, /비어/);
});

test('제어 문자 경로는 오류를 반환한다', () => {
  const result = validatePath('media/clip\n.mp4');
  assert.equal(result.ok, false);
  assert.equal(result.code, 'INVALID_PATH');
});

test('매니페스트 중복 경로는 DUPLICATE_PATH 오류를 반환한다', () => {
  const errors = validateManifest([entry(), entry()]);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].code, 'DUPLICATE_PATH');
  assert.match(errors[0].message, /중복 경로/);
});

test('스냅샷 중복 경로는 DUPLICATE_SNAPSHOT_PATH 오류를 반환한다', () => {
  const errors = validateSnapshots([snap(), snap()]);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].code, 'DUPLICATE_SNAPSHOT_PATH');
});

test('스냅샷의 잘못된 sha256과 크기를 검증한다', () => {
  const errors = validateSnapshots([snap({ sha256: 'bad', size: -5 })]);
  const codes = errors.map((e) => e.code).sort();
  assert.deepEqual(codes, ['INVALID_SHA256', 'INVALID_SIZE']);
});

test('대문자 sha256도 유효한 형식으로 허용한다', () => {
  const errors = validateManifest([entry({ sha256: sha('x').toUpperCase() })]);
  assert.deepEqual(errors, []);
});

test('설정의 allowMissingCache 타입 오류를 반환한다', () => {
  const { errors } = validateConfig({ allowMissingCache: 'yes' });
  assert.equal(errors[0].code, 'INVALID_CONFIG');
  assert.match(errors[0].message, /allowMissingCache/);
});

test('설정의 sizeTolerance 음수/비정수 오류를 반환한다', () => {
  assert.equal(validateConfig({ sizeTolerance: -1 }).errors[0].code, 'INVALID_CONFIG');
  assert.equal(validateConfig({ sizeTolerance: 1.2 }).errors[0].code, 'INVALID_CONFIG');
  assert.equal(validateConfig({ sizeTolerance: 0 }).errors.length, 0);
});

test('설정의 strictSize 타입 오류를 반환한다', () => {
  const { errors } = validateConfig({ strictSize: 1 });
  assert.equal(errors[0].code, 'INVALID_CONFIG');
  assert.match(errors[0].message, /strictSize/);
});

test('설정의 ignoreOrphanPrefixes 타입 오류를 반환한다', () => {
  assert.equal(validateConfig({ ignoreOrphanPrefixes: 'cache/' }).errors[0].code, 'INVALID_CONFIG');
  assert.equal(validateConfig({ ignoreOrphanPrefixes: [''] }).errors[0].code, 'INVALID_CONFIG');
  assert.equal(validateConfig({ ignoreOrphanPrefixes: ['cache/', 'tmp/'] }).errors.length, 0);
});

test('설정이 없으면 기본값으로 병합된다', () => {
  const { errors, config } = validateConfig(undefined);
  assert.deepEqual(errors, []);
  assert.equal(config.allowMissingCache, DEFAULT_CONFIG.allowMissingCache);
  assert.equal(config.sizeTolerance, 0);
  assert.equal(config.strictSize, false);
  assert.deepEqual(config.ignoreOrphanPrefixes, ['cache/']);
});

test('설정이 객체가 아니면 오류를 반환한다', () => {
  assert.equal(validateConfig([]).errors[0].code, 'INVALID_CONFIG');
});

test('전체 입력이 객체가 아니면 INVALID_INPUT 오류를 반환한다', () => {
  const result = validateInput(null);
  assert.equal(result.ok, false);
  assert.equal(result.errors[0].code, 'INVALID_INPUT');
});

test('스냅샷 항목이 객체가 아니면 오류를 반환한다', () => {
  const errors = validateSnapshots([null]);
  assert.equal(errors[0].code, 'INVALID_SNAPSHOT');
  assert.match(errors[0].message, /객체/);
});

test('DEL 제어 문자(\\u007f)가 포함된 경로는 오류를 반환한다', () => {
  const result = validatePath('media/clip\u007f.mp4');
  assert.equal(result.ok, false);
  assert.equal(result.code, 'INVALID_PATH');
});

test('희소 배열(빈 슬롯) 매니페스트·스냅샷·refs 도 오류로 검출한다', () => {
  const sparseManifest = new Array(2);
  sparseManifest[1] = entry();
  const manifestErrors = validateManifest(sparseManifest);
  assert.equal(manifestErrors.length, 1);
  assert.equal(manifestErrors[0].code, 'INVALID_ENTRY');
  assert.equal(manifestErrors[0].index, 0);

  const sparseSnapshots = new Array(1);
  const snapshotErrors = validateSnapshots(sparseSnapshots);
  assert.equal(snapshotErrors.length, 1);
  assert.equal(snapshotErrors[0].code, 'INVALID_SNAPSHOT');

  const sparseRefs = new Array(1);
  const refsErrors = validateManifest([entry({ refs: sparseRefs })]);
  assert.equal(refsErrors.length, 1);
  assert.equal(refsErrors[0].code, 'INVALID_PATH');
  assert.equal(refsErrors[0].field, 'refs[0]');
});

test('매니페스트 항목이 여러 개 비객체여도 모두 오류를 모은다', () => {
  const errors = validateManifest([null, 'x', entry()]);
  assert.equal(errors.length, 2);
  assert.deepEqual(errors.map((e) => e.code), ['INVALID_ENTRY', 'INVALID_ENTRY']);
});

test('잘못된 입력의 기본 설정은 DEFAULT_CONFIG 와 독립된 배열을 반환한다', () => {
  const result = validateInput('not-an-object');
  assert.equal(result.ok, false);
  assert.equal(result.errors[0].code, 'INVALID_INPUT');
  assert.notEqual(result.config.ignoreOrphanPrefixes, DEFAULT_CONFIG.ignoreOrphanPrefixes);
  result.config.ignoreOrphanPrefixes.push('tmp/');
  assert.deepEqual(DEFAULT_CONFIG.ignoreOrphanPrefixes, ['cache/']);
});

test('ignoreOrphanPrefixes 에 비문자열 항목이 있으면 오류를 반환한다', () => {
  const { errors } = validateConfig({ ignoreOrphanPrefixes: ['cache/', 1] });
  assert.equal(errors[0].code, 'INVALID_CONFIG');
  assert.match(errors[0].message, /ignoreOrphanPrefixes/);
});
