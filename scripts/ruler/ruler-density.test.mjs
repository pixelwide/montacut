import test from 'node:test';
import assert from 'node:assert/strict';
import { formatTimecode, checkDropFrameNotation, buildRuler } from './ruler-density.mjs';

const base = Object.freeze({
  fps: 29.97,
  dropFrame: true,
  pixelsPerSecond: 200,
  viewportWidthPx: 900,
  startFrame: 0,
  majorIntervalSeconds: 1,
  minorIntervalFrames: 15,
  minMajorSpacingPx: 40,
  minMinorSpacingPx: 4,
  minLabelGapPx: 4,
  labelWidthPx: 84,
});
const withBase = (overrides = {}) => ({ ...base, ...overrides });
const codes = (report) => report.items.map((it) => it.code);

test('formatTimecode: 비드롭프레임 24fps 기본 변환', () => {
  assert.equal(formatTimecode(0, 24, false), '00:00:00:00');
  assert.equal(formatTimecode(24, 24, false), '00:00:01:00');
  assert.equal(formatTimecode(86400, 24, false), '01:00:00:00');
});

test('formatTimecode: 29.97 드롭프레임 분 경계 보정', () => {
  assert.equal(formatTimecode(1799, 29.97, true), '00:00:59;29');
  assert.equal(formatTimecode(1800, 29.97, true), '00:01:00;02');
  assert.equal(formatTimecode(17981, 29.97, true), '00:09:59;29');
  assert.equal(formatTimecode(17982, 29.97, true), '00:10:00;00');
});

test('formatTimecode: 59.94 드롭프레임 분 경계 보정', () => {
  assert.equal(formatTimecode(3599, 59.94, true), '00:00:59;59');
  assert.equal(formatTimecode(3600, 59.94, true), '00:01:00;04');
});

test('formatTimecode: 29.97 비드롭프레임은 콜론 사용', () => {
  assert.equal(formatTimecode(30, 29.97, false), '00:00:01:00');
  assert.equal(formatTimecode(30, 29.97, true), '00:00:01;00');
});

test('formatTimecode: 잘못된 입력은 사유 코드와 함께 예외', () => {
  assert.throws(() => formatTimecode(-1, 24), { code: 'INVALID_FRAME' });
  assert.throws(() => formatTimecode(1.5, 24), { code: 'INVALID_FRAME' });
  assert.throws(() => formatTimecode(0, 27), { code: 'UNSUPPORTED_FPS' });
  assert.throws(() => formatTimecode(0, 24, true), { code: 'DROPFRAME_UNSUPPORTED_FPS' });
  assert.throws(() => formatTimecode(0, 24, 'yes'), { code: 'INVALID_DROPFRAME' });
});

test('checkDropFrameNotation: 세미콜론/콜론 표기 검사', () => {
  assert.deepEqual(checkDropFrameNotation(['00:00:00;00', '00:01:00;02'], { dropFrame: true }), []);
  assert.deepEqual(checkDropFrameNotation(['00:00:00:00'], { dropFrame: false }), []);

  const missing = checkDropFrameNotation(['00:00:00:00', '00:01:00:02'], { dropFrame: true });
  assert.equal(missing[0].code, 'DROPFRAME_NOTATION_MISSING');
  assert.equal(missing[0].severity, 'error');
  assert.equal(missing[0].details.count, 2);

  const wrong = checkDropFrameNotation(['00:00:00;00'], { dropFrame: false });
  assert.equal(wrong[0].code, 'NON_DROPFRAME_NOTATION_INVALID');

  const malformed = checkDropFrameNotation(['00:00:00', 'oops'], { dropFrame: true });
  assert.equal(malformed[0].code, 'INVALID_TIMECODE_LABEL');
});

test('buildRuler: 정상 설정은 오류/경고 없이 눈금과 라벨 생성', () => {
  const r = buildRuler(base);
  assert.equal(r.ok, true);
  assert.deepEqual(r.items, []);
  assert.equal(r.spec.majorIntervalFrames, 30);
  assert.equal(r.spec.minorIntervalFrames, 15);
  assert.equal(r.spec.majorSpacingPx, 200.2);
  assert.equal(r.spec.minorSpacingPx, 100.1);
  assert.equal(r.ticks.length, 9);
  assert.equal(r.ticks.filter((t) => t.type === 'major').length, 5);
  assert.equal(r.labels.length, 5);
  assert.ok(r.labels.every((l) => /^\d{2}:\d{2}:\d{2};\d{2}$/.test(l.text)));
  assert.equal(r.labels[1].text, '00:00:01;00');
});

test('buildRuler: 라벨 겹침은 LABEL_OVERLAP 오류', () => {
  const r = buildRuler(withBase({ pixelsPerSecond: 20, viewportWidthPx: 200 }));
  assert.equal(r.ok, false);
  const overlap = r.errors.find((e) => e.code === 'LABEL_OVERLAP');
  assert.ok(overlap);
  assert.equal(overlap.details.from, '00:00:00;00');
  assert.equal(overlap.details.to, '00:00:01;00');
  assert.ok(overlap.details.gapPx < 0);
});

test('buildRuler: 최소 라벨 간격 미만은 경고, 겹치지 않으면 ok', () => {
  const r = buildRuler(withBase({
    pixelsPerSecond: 100, viewportWidthPx: 400, minLabelGapPx: 20,
  }));
  assert.equal(r.ok, true);
  assert.equal(r.warnings.length, 3);
  assert.ok(r.warnings.every((w) => w.code === 'LABEL_GAP_BELOW_MIN'));
  assert.equal(r.warnings[0].details.gapPx, 16.1);
  assert.equal(r.warnings[0].details.minLabelGapPx, 20);
});

test('buildRuler: 보조눈금 최소 픽셀 간격 미달은 오류', () => {
  const r = buildRuler(withBase({
    pixelsPerSecond: 50, viewportWidthPx: 200,
    minorIntervalFrames: 1, labelWidthPx: 8, minLabelGapPx: 0,
  }));
  assert.equal(r.ok, false);
  assert.deepEqual(codes(r), ['MINOR_SPACING_BELOW_MIN']);
  assert.ok(r.errors[0].details.minorSpacingPx < r.errors[0].details.minMinorSpacingPx);
});

test('buildRuler: 주눈금 최소 픽셀 간격 미달은 오류', () => {
  const r = buildRuler(withBase({
    pixelsPerSecond: 10, viewportWidthPx: 100, labelWidthPx: 8, minLabelGapPx: 0,
  }));
  assert.equal(r.ok, false);
  assert.deepEqual(codes(r), ['MAJOR_SPACING_BELOW_MIN']);
});

test('buildRuler: 보조/주눈금 배수 불일치는 경고', () => {
  const r = buildRuler(withBase({ minorIntervalFrames: 12 }));
  assert.equal(r.ok, true);
  assert.deepEqual(codes(r), ['TICK_INTERVAL_MISMATCH']);
  assert.equal(r.warnings[0].severity, 'warning');
});

test('buildRuler: 보조눈금이 주눈금보다 크면 오류', () => {
  const r = buildRuler(withBase({
    majorIntervalSeconds: 0.1, minorIntervalFrames: 15,
    minMajorSpacingPx: 0, minMinorSpacingPx: 0, labelWidthPx: 1, minLabelGapPx: 0,
  }));
  assert.equal(r.ok, false);
  assert.ok(codes(r).includes('MINOR_LARGER_THAN_MAJOR'));
});

test('buildRuler: 드롭프레임 미지원 fps 는 오류', () => {
  const r = buildRuler(withBase({ fps: 25, dropFrame: true }));
  assert.equal(r.ok, false);
  assert.deepEqual(codes(r), ['DROPFRAME_UNSUPPORTED_FPS']);
  assert.equal(r.spec, null);
});

test('buildRuler: 뷰포트에 라벨이 없으면 경고', () => {
  const r = buildRuler(withBase({
    startFrame: 1, viewportWidthPx: 10, pixelsPerSecond: 100,
  }));
  assert.equal(r.ok, true);
  assert.deepEqual(codes(r), ['NO_LABELS_IN_VIEWPORT']);
  assert.equal(r.labels.length, 0);
});

test('buildRuler: 오른쪽 경계를 넘는 라벨은 경고', () => {
  const r = buildRuler(withBase({ pixelsPerSecond: 100, viewportWidthPx: 350 }));
  assert.equal(r.ok, true);
  assert.deepEqual(codes(r), ['LABEL_CLIPPED_AT_EDGE']);
  assert.ok(r.warnings[0].details.rightEdgePx > 350);
});

test('buildRuler: maxTicks 초과 시 잘라내고 경고', () => {
  const r = buildRuler(withBase({
    pixelsPerSecond: 100, viewportWidthPx: 5000,
    minorIntervalFrames: 1, minMinorSpacingPx: 0, maxTicks: 5,
  }));
  assert.equal(r.ok, true);
  assert.deepEqual(codes(r), ['TICK_LIMIT_EXCEEDED']);
  assert.equal(r.ticks.length, 5);
  assert.equal(r.warnings[0].details.totalTicks, 1499);
});

test('buildRuler: 잘못된 입력은 항목별 오류 코드 반환', () => {
  assert.deepEqual(
    codes(buildRuler({})).sort(),
    ['INVALID_FPS', 'INVALID_VIEWPORT', 'INVALID_ZOOM'].sort(),
  );
  assert.equal(buildRuler({ fps: 27, pixelsPerSecond: 100, viewportWidthPx: 500 }).errors[0].code, 'UNSUPPORTED_FPS');
  assert.equal(buildRuler(withBase({ fps: -1 })).errors[0].code, 'INVALID_FPS');
  assert.equal(buildRuler(withBase({ pixelsPerSecond: 0 })).errors[0].code, 'INVALID_ZOOM');
  assert.equal(buildRuler(withBase({ viewportWidthPx: 0 })).errors[0].code, 'INVALID_VIEWPORT');
  assert.equal(buildRuler(withBase({ startFrame: -1 })).errors[0].code, 'INVALID_START_FRAME');
  assert.equal(buildRuler(withBase({ minorIntervalFrames: 0 })).errors[0].code, 'INVALID_MINOR_INTERVAL');
  assert.equal(buildRuler(withBase({ maxTicks: 0 })).errors[0].code, 'INVALID_MAX_TICKS');
  assert.equal(buildRuler(withBase({ dropFrame: 'yes' })).errors[0].code, 'INVALID_DROPFRAME');
});

test('buildRuler: 입력을 변경하지 않고 결정적으로 동일 결과 반환', () => {
  const cfg = Object.freeze(withBase({ minorIntervalFrames: 12 }));
  const a = buildRuler(cfg);
  const b = buildRuler(cfg);
  assert.deepEqual(a, b);
  assert.equal(cfg.minorIntervalFrames, 12);
});
