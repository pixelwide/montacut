import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeClip,
  REASON_CODES,
  normalizeColorspace,
  normalizeProject,
  normalizeTransfer,
} from '../../src/modules/monta-prep-colorspace/scripts/color/index.mjs';
import { makeProject, makeClip, checkClip, codesOf } from './helpers.mjs';

test('정상 bt709 클립은 통과한다', () => {
  const result = checkClip();
  assert.equal(result.status, 'pass');
  assert.equal(result.reasons.length, 0);
});

test('알 수 없는 색공간은 UNKNOWN_COLORSPACE 오류다', () => {
  const result = checkClip({ colorspace: 'rec2100-pq' });
  assert.equal(result.status, 'error');
  assert.ok(codesOf(result).includes(REASON_CODES.UNKNOWN_COLORSPACE));
});

test('알 수 없는 전송함수는 UNKNOWN_TRANSFER 오류다', () => {
  const result = checkClip({ transfer: 'mystery-gamma' });
  assert.equal(result.status, 'error');
  assert.ok(codesOf(result).includes(REASON_CODES.UNKNOWN_TRANSFER));
});

test('알 수 없는 범위는 UNKNOWN_RANGE 오류다', () => {
  const result = checkClip({ range: 'auto' });
  assert.equal(result.status, 'error');
  assert.ok(codesOf(result).includes(REASON_CODES.UNKNOWN_RANGE));
});

test('지원하지 않는 비트심도는 INVALID_BIT_DEPTH 오류다', () => {
  const result = checkClip({ bitDepth: 9 });
  assert.equal(result.status, 'error');
  assert.ok(codesOf(result).includes(REASON_CODES.INVALID_BIT_DEPTH));
});

test('클립 ID가 없으면 INVALID_CLIP 오류와 대체 ID를 만든다', () => {
  const project = makeProject();
  const result = analyzeClip({ ...makeClip(), id: '' }, project, 2);
  assert.equal(result.status, 'error');
  assert.equal(result.id, 'clip-3');
  assert.ok(codesOf(result).includes(REASON_CODES.INVALID_CLIP));
});

test('log 클립에 로그 변환 정책이 없으면 MISSING_LOG_CONVERSION 오류다', () => {
  const result = checkClip({ colorspace: 'log', transfer: 'log', bitDepth: 8 });
  assert.equal(result.status, 'error');
  assert.ok(codesOf(result).includes(REASON_CODES.MISSING_LOG_CONVERSION));
});

test('프로젝트 로그 변환 정책이 있으면 log 클립이 통과한다', () => {
  const result = checkClip(
    { colorspace: 'log', transfer: 'log' },
    { logConversion: 'log-to-bt709' },
  );
  assert.equal(result.status, 'pass');
  assert.equal(result.reasons.length, 0);
});

test('클립별 로그 변환 정책 none이 프로젝트 정책을 대체한다', () => {
  const result = checkClip(
    { colorspace: 'log', transfer: 'log', logConversion: 'none' },
    { logConversion: 'log-to-bt709' },
  );
  assert.equal(result.status, 'error');
  assert.ok(codesOf(result).includes(REASON_CODES.MISSING_LOG_CONVERSION));
});

test('전송함수가 log이면 색공간이 bt709여도 로그 클립으로 판정한다', () => {
  const result = checkClip({ colorspace: 'bt709', transfer: 'log' });
  assert.equal(result.status, 'error');
  assert.ok(codesOf(result).includes(REASON_CODES.MISSING_LOG_CONVERSION));
});

test('full에서 limited 범위 불일치는 RANGE_DOUBLE_CONVERSION 경고다', () => {
  const result = checkClip({ range: 'full' }, { export: { range: 'limited' } });
  assert.equal(result.status, 'warning');
  assert.deepEqual(codesOf(result), [REASON_CODES.RANGE_DOUBLE_CONVERSION]);
});

test('limited에서 full 범위 불일치는 RANGE_DOUBLE_CONVERSION 경고다', () => {
  const result = checkClip({ range: 'limited' }, { export: { range: 'full' } });
  assert.equal(result.status, 'warning');
  assert.ok(codesOf(result).includes(REASON_CODES.RANGE_DOUBLE_CONVERSION));
});

test('범위가 같으면 경고가 없다', () => {
  const result = checkClip({ range: 'limited' }, { export: { range: 'limited' } });
  assert.equal(result.status, 'pass');
  assert.equal(result.reasons.length, 0);
});

test('bt2020에서 bt709로 축소할 때 톤매핑이 없으면 오류다', () => {
  const result = checkClip(
    { colorspace: 'bt2020', transfer: 'gamma', bitDepth: 8 },
    { export: { colorspace: 'bt709', bitDepth: 8 } },
  );
  assert.equal(result.status, 'error');
  assert.ok(codesOf(result).includes(REASON_CODES.MISSING_TONEMAPPING_BT2020_TO_BT709));
});

test('bt2020에서 bt709로 축소할 때 톤매핑이 있으면 통과한다', () => {
  const result = checkClip(
    { colorspace: 'bt2020', transfer: 'gamma' },
    { tonemapping: 'hable' },
  );
  assert.equal(result.status, 'pass');
  assert.equal(result.reasons.length, 0);
});

test('bt2020에서 bt2020으로 내보낼 때 톤매핑이 없어도 통과한다', () => {
  const result = checkClip(
    { colorspace: 'bt2020', transfer: 'pq' },
    { export: { colorspace: 'bt2020', transfer: 'pq' } },
  );
  assert.equal(result.status, 'pass');
  assert.equal(result.reasons.length, 0);
});

test('bt709에서 bt709으로 내보낼 때 톤매핑이 없어도 통과한다', () => {
  const result = checkClip({}, { tonemapping: 'none' });
  assert.equal(result.status, 'pass');
});

test('HDR 메타 true와 SDR 내보내기에 톤매핑이 없으면 오류다', () => {
  const result = checkClip(
    { colorspace: 'srgb', transfer: 'srgb', hdrMetadata: true },
    { export: { colorspace: 'bt709', transfer: 'gamma' }, tonemapping: 'none' },
  );
  assert.equal(result.status, 'error');
  assert.ok(codesOf(result).includes(REASON_CODES.MISSING_TONEMAPPING_HDR_TO_SDR));
});

test('HDR 메타 객체와 SDR 내보내기에 톤매핑이 없으면 오류다', () => {
  const result = checkClip(
    { colorspace: 'bt2020', transfer: 'pq', hdrMetadata: { maxCLL: 1000 } },
    { tonemapping: 'none' },
  );
  assert.equal(result.status, 'error');
  assert.ok(codesOf(result).includes(REASON_CODES.MISSING_TONEMAPPING_HDR_TO_SDR));
});

test('HDR 메타 false와 SDR 내보내기에 톤매핑이 없어도 통과한다', () => {
  const result = checkClip(
    { colorspace: 'bt709', transfer: 'gamma', hdrMetadata: false },
    { tonemapping: 'none' },
  );
  assert.equal(result.status, 'pass');
});

test('HDR 메타 true와 HDR 내보내기에 톤매핑이 없어도 통과한다', () => {
  const result = checkClip(
    { colorspace: 'bt2020', transfer: 'pq', hdrMetadata: true },
    { export: { colorspace: 'bt2020', transfer: 'pq' }, tonemapping: 'none' },
  );
  assert.equal(result.status, 'pass');
});

test('HDR 메타 true와 SDR 내보내기에 톤매핑이 있으면 통과한다', () => {
  const result = checkClip(
    { colorspace: 'bt2020', transfer: 'pq', hdrMetadata: true },
    { tonemapping: 'reinhard' },
  );
  assert.equal(result.status, 'pass');
});

test('10비트 소스를 8비트로 내보낼 때 디더링이 없으면 경고다', () => {
  const result = checkClip(
    { bitDepth: 10 },
    { export: { bitDepth: 8, dithering: 'none' } },
  );
  assert.equal(result.status, 'warning');
  assert.deepEqual(codesOf(result), [REASON_CODES.DITHERING_MISSING]);
});

test('10비트 소스를 8비트로 내보낼 때 디더링이 있으면 통과한다', () => {
  const result = checkClip(
    { bitDepth: 10 },
    { export: { bitDepth: 8, dithering: 'ordered' } },
  );
  assert.equal(result.status, 'pass');
  assert.equal(result.reasons.length, 0);
});

test('12비트 소스를 8비트로 내보낼 때 디더링이 없으면 경고다', () => {
  const result = checkClip(
    { bitDepth: 12 },
    { export: { bitDepth: 8, dithering: 'none' } },
  );
  assert.equal(result.status, 'warning');
  assert.ok(codesOf(result).includes(REASON_CODES.DITHERING_MISSING));
});

test('10비트에서 10비트로 내보낼 때 디더링이 없어도 통과한다', () => {
  const result = checkClip(
    { bitDepth: 10 },
    { export: { bitDepth: 10, dithering: 'none' } },
  );
  assert.equal(result.status, 'pass');
});

test('8비트에서 8비트로 내보낼 때 디더링이 없어도 통과한다', () => {
  const result = checkClip(
    { bitDepth: 8 },
    { export: { bitDepth: 8, dithering: 'none' } },
  );
  assert.equal(result.status, 'pass');
});

test('오류와 경고가 함께 있으면 클립 상태는 오류다', () => {
  const result = checkClip(
    { colorspace: 'bt2020', transfer: 'gamma', range: 'full', bitDepth: 10 },
    { export: { colorspace: 'bt709', range: 'limited', bitDepth: 8, dithering: 'none' } },
  );
  assert.equal(result.status, 'error');
  const codes = codesOf(result);
  assert.ok(codes.includes(REASON_CODES.MISSING_TONEMAPPING_BT2020_TO_BT709));
  assert.ok(codes.includes(REASON_CODES.RANGE_DOUBLE_CONVERSION));
  assert.ok(codes.includes(REASON_CODES.DITHERING_MISSING));
});

test('사유 메시지는 한국어 안내를 포함한다', () => {
  const unknown = checkClip({ colorspace: 'x-colorspace' });
  assert.match(unknown.reasons[0].message, /알 수 없는 색공간/);

  const log = checkClip({ colorspace: 'log', transfer: 'log' });
  assert.match(log.reasons[0].message, /로그 클립에 변환 경로가 없습니다/);

  const range = checkClip({ range: 'full' });
  assert.match(range.reasons[0].message, /이중 변환 위험/);
});

test('색공간 별칭 bt.709는 bt709로 정규화된다', () => {
  assert.equal(normalizeColorspace('bt.709'), 'bt709');
  const result = checkClip({ colorspace: 'bt.709' });
  assert.equal(result.status, 'pass');
  assert.equal(result.plan.source.colorspace, 'bt709');
});

test('클립별 변환 정책은 프로젝트 기본값을 대체할 수 있다', () => {
  const project = makeProject({ logConversion: 'none' });
  const clip = makeClip({ colorspace: 'log', transfer: 'log', logConversion: 'log-to-bt709' });
  const result = analyzeClip(clip, project, 0);
  assert.equal(result.status, 'pass');
});

test('객체가 아닌 클립은 INVALID_CLIP과 대체 ID로 판정한다', () => {
  const project = makeProject();
  const result = analyzeClip(null, project, 4);
  assert.equal(result.id, 'clip-5');
  assert.equal(result.status, 'error');
  const codes = codesOf(result);
  assert.ok(codes.includes(REASON_CODES.INVALID_CLIP));
  assert.ok(codes.includes(REASON_CODES.UNKNOWN_COLORSPACE));
});

test('필수 메타데이터가 모두 빠진 클립은 각각 오류를 낸다', () => {
  const result = analyzeClip({ id: 'empty-fields' }, makeProject(), 0);
  const codes = codesOf(result);
  assert.ok(codes.includes(REASON_CODES.UNKNOWN_COLORSPACE));
  assert.ok(codes.includes(REASON_CODES.UNKNOWN_TRANSFER));
  assert.ok(codes.includes(REASON_CODES.UNKNOWN_RANGE));
  assert.ok(codes.includes(REASON_CODES.INVALID_BIT_DEPTH));
});

test('색공간·전송함수 토큰은 대소문자와 공백을 정규화한다', () => {
  assert.equal(normalizeColorspace(' BT.709 '), 'bt709');
  assert.equal(normalizeTransfer(' GAMMA '), 'gamma');
  const result = checkClip({ colorspace: ' BT.709 ', transfer: ' GAMMA ' });
  assert.equal(result.status, 'pass');
});

test('Object 프로토타입 키는 색공간·전송함수 별칭으로 오인되지 않는다', () => {
  assert.equal(normalizeColorspace('constructor'), 'constructor');
  assert.equal(normalizeTransfer('toString'), 'tostring');
  const result = checkClip({ colorspace: 'constructor', transfer: 'toString' });
  assert.equal(result.status, 'error');
  const codes = codesOf(result);
  assert.ok(codes.includes(REASON_CODES.UNKNOWN_COLORSPACE));
  assert.ok(codes.includes(REASON_CODES.UNKNOWN_TRANSFER));
  assert.equal(result.plan.source.colorspace, 'constructor');
  assert.equal(result.plan.source.transfer, 'tostring');
});

test('normalizeProject는 잘못된 project/export 입력에도 기본값을 적용한다', () => {
  const fromNull = normalizeProject(null);
  assert.equal(fromNull.workingColorspace, 'bt709');
  assert.equal(fromNull.export.colorspace, 'bt709');
  assert.equal(fromNull.export.transfer, 'gamma');
  assert.equal(fromNull.export.range, 'limited');
  assert.equal(fromNull.export.bitDepth, 8);

  const fromArray = normalizeProject({ export: [] });
  assert.equal(fromArray.export.colorspace, 'bt709');
  assert.equal(fromArray.export.range, 'limited');
});

test('내보내기 전송함수 생략 시 색공간으로 추론한다', () => {
  assert.equal(normalizeProject({ export: { colorspace: 'srgb' } }).export.transfer, 'srgb');
  assert.equal(normalizeProject({ export: { colorspace: 'bt2020' } }).export.transfer, 'pq');
  assert.equal(normalizeProject({ export: { colorspace: 'log' } }).export.transfer, 'log');
  assert.equal(normalizeProject({ export: { colorspace: 'bt709' } }).export.transfer, 'gamma');
});

test('정책 off/대소문자 변형은 정책 없음으로 판정한다', () => {
  const tone = checkClip(
    { colorspace: 'bt2020', transfer: 'gamma' },
    { tonemapping: ' OFF ' },
  );
  assert.ok(codesOf(tone).includes(REASON_CODES.MISSING_TONEMAPPING_BT2020_TO_BT709));

  const dither = checkClip(
    { bitDepth: 10 },
    { export: { bitDepth: 8, dithering: 'OFF' } },
  );
  assert.ok(codesOf(dither).includes(REASON_CODES.DITHERING_MISSING));

  const log = checkClip(
    { colorspace: 'log', transfer: 'log' },
    { logConversion: ' Off ' },
  );
  assert.ok(codesOf(log).includes(REASON_CODES.MISSING_LOG_CONVERSION));
});

test('HDR 메타데이터 빈 값은 없음으로, 비어 있지 않은 문자열은 있음으로 본다', () => {
  assert.equal(checkClip({ hdrMetadata: '' }).plan.source.hdrMetadata, false);
  assert.equal(checkClip({ hdrMetadata: {} }).plan.source.hdrMetadata, false);
  assert.equal(checkClip({ hdrMetadata: 'maxCLL=1000' }).plan.source.hdrMetadata, true);
});
