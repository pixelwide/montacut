import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TimecodeError,
  framesPerDay,
  validateTimecode,
  parseTimecode,
  timecodeToFrames,
  framesToTimecode,
  frameToSeconds,
  secondsToFrame,
  framesToDurationMs,
  timecodeToSeconds,
} from '../../src/modules/monta-prep-timecode/scripts/edl/timecode-index.mjs';

test('NDF 25fps: 01:00:00:00은 프레임 90000이다', () => {
  const r = validateTimecode('01:00:00:00', '25', { dropFrame: false });
  assert.equal(r.valid, true);
  assert.equal(r.frame, 90000);
  assert.equal(r.canonical, '01:00:00:00');
  assert.equal(r.errors.length, 0);
});

test('NDF 24fps: 00:00:01:23은 프레임 47이다', () => {
  assert.equal(parseTimecode('00:00:01:23', '24', { dropFrame: false }), 47);
});

test('NDF 25fps: 프레임 90000은 01:00:00:00이다', () => {
  assert.equal(framesToTimecode(90000, '25', { dropFrame: false }), '01:00:00:00');
  assert.equal(framesToTimecode(0, '25', { dropFrame: false }), '00:00:00:00');
});

test('29.97 DF: 00:01:00;02는 프레임 1800이다', () => {
  const r = validateTimecode('00:01:00;02', '29.97', { dropFrame: true });
  assert.equal(r.valid, true);
  assert.equal(r.frame, 1800);
  assert.equal(r.canonical, '00:01:00;02');
});

test('29.97 DF: 분 시작 ;00과 ;01은 존재하지 않는 번호다', () => {
  for (const tc of ['00:01:00;00', '00:01:00;01', '00:09:00;01']) {
    const r = validateTimecode(tc, '29.97', { dropFrame: true });
    assert.equal(r.valid, false, tc);
    assert.equal(r.errors[0].code, 'DROPPED_FRAME_NUMBER', tc);
    assert.equal(r.frame, null);
  }
});

test('29.97 DF: 10분 경계 00:10:00;00은 유효하고 프레임 17982다', () => {
  const r = validateTimecode('00:10:00;00', '29.97', { dropFrame: true });
  assert.equal(r.valid, true);
  assert.equal(r.frame, 17982);
  assert.equal(r.canonical, '00:10:00;00');
});

test('59.94 DF: 분 시작 ;00~;03은 무효, ;04는 프레임 3600이다', () => {
  for (const tc of ['00:01:00;00', '00:01:00;01', '00:01:00;02', '00:01:00;03']) {
    const r = validateTimecode(tc, '59.94', { dropFrame: true });
    assert.equal(r.valid, false, tc);
    assert.equal(r.errors[0].code, 'DROPPED_FRAME_NUMBER', tc);
  }
  const ok = validateTimecode('00:01:00;04', '59.94', { dropFrame: true });
  assert.equal(ok.valid, true);
  assert.equal(ok.frame, 3600);
});

test('59.94 DF: 00:10:00;00은 프레임 35964다', () => {
  assert.equal(parseTimecode('00:10:00;00', '59.94', { dropFrame: true }), 35964);
});

test('29.97 DF: 프레임→타임코드 경계값 변환이 정확하다', () => {
  assert.equal(framesToTimecode(0, '29.97', { dropFrame: true }), '00:00:00;00');
  assert.equal(framesToTimecode(1799, '29.97', { dropFrame: true }), '00:00:59;29');
  assert.equal(framesToTimecode(1800, '29.97', { dropFrame: true }), '00:01:00;02');
  assert.equal(framesToTimecode(17981, '29.97', { dropFrame: true }), '00:09:59;29');
  assert.equal(framesToTimecode(17982, '29.97', { dropFrame: true }), '00:10:00;00');
  assert.equal(framesToTimecode(107892, '29.97', { dropFrame: true }), '01:00:00;00');
  assert.equal(framesToTimecode(2589407, '29.97', { dropFrame: true }), '23:59:59;29');
});

test('29.97 DF: 대표 프레임 번호 왕복 변환이 일치한다', () => {
  const frames = [0, 1, 29, 30, 1798, 1799, 1800, 3598, 17981, 17982, 107892, 2589407];
  for (const frame of frames) {
    const tc = framesToTimecode(frame, '29.97', { dropFrame: true });
    assert.equal(parseTimecode(tc, '29.97', { dropFrame: true }), frame, tc);
  }
});

test('59.94 DF: 프레임 35964 왕복 변환이 일치한다', () => {
  assert.equal(framesToTimecode(35964, '59.94', { dropFrame: true }), '00:10:00;00');
  assert.equal(parseTimecode('00:10:00;00', '59.94', { dropFrame: true }), 35964);
});

test('NDF 타임코드에 ; 구분자를 쓰면 SEPARATOR_MISMATCH다', () => {
  const r = validateTimecode('00:00:01;00', '25', { dropFrame: false });
  assert.equal(r.valid, false);
  assert.ok(r.errors.some((e) => e.code === 'SEPARATOR_MISMATCH'));
});

test('DF 타임코드에 : 구분자를 쓰면 SEPARATOR_MISMATCH다', () => {
  const r = validateTimecode('00:01:00:02', '29.97', { dropFrame: true });
  assert.equal(r.valid, false);
  assert.ok(r.errors.some((e) => e.code === 'SEPARATOR_MISMATCH'));
});

test('형식이 잘못된 타임코드는 INVALID_FORMAT 오류를 낸다', () => {
  for (const tc of ['1:00:00:00', '00:00:00', '00:00:00:0', 'aa:bb:cc:dd', '']) {
    const r = validateTimecode(tc, '25', { dropFrame: false });
    assert.equal(r.valid, false, tc);
    assert.ok(r.errors.some((e) => e.code === 'INVALID_FORMAT'), tc);
  }
});

test('문자열이 아닌 타임코드는 INVALID_FORMAT 오류를 낸다', () => {
  const r = validateTimecode(12345, '25', { dropFrame: false });
  assert.equal(r.valid, false);
  assert.equal(r.errors[0].code, 'INVALID_FORMAT');
});

test('범위를 벗어난 시/분/초/프레임을 모두 검출한다', () => {
  const r = validateTimecode('24:60:60:25', '25', { dropFrame: false });
  assert.equal(r.valid, false);
  const outOfRange = r.errors.filter((e) => e.code === 'OUT_OF_RANGE');
  assert.equal(outOfRange.length, 4);
  assert.deepEqual(
    outOfRange.map((e) => e.details.field).sort(),
    ['frames', 'hours', 'minutes', 'seconds'],
  );
});

test('드롭프레임 미지원 fps에 DF를 요청하면 DROP_FRAME_UNSUPPORTED다', () => {
  const r = validateTimecode('00:00:01;00', '25', { dropFrame: true });
  assert.equal(r.valid, false);
  assert.ok(r.errors.some((e) => e.code === 'DROP_FRAME_UNSUPPORTED'));
});

test('framesPerDay는 NDF/DF 하루 프레임 수를 정확히 계산한다', () => {
  assert.equal(framesPerDay('25', { dropFrame: false }), 25 * 86400);
  assert.equal(framesPerDay('29.97', { dropFrame: true }), 2589408);
  assert.equal(framesPerDay('59.94', { dropFrame: true }), 5178816);
  assert.throws(
    () => framesPerDay('25', { dropFrame: true }),
    (error) => error instanceof TimecodeError && error.code === 'DROP_FRAME_UNSUPPORTED',
  );
});

test('framesToTimecode는 범위 밖/비정수 프레임에 오류를 던진다', () => {
  assert.throws(
    () => framesToTimecode(-1, '25', { dropFrame: false }),
    (error) => error instanceof TimecodeError && error.code === 'FRAME_OUT_OF_RANGE',
  );
  assert.throws(
    () => framesToTimecode(25 * 86400, '25', { dropFrame: false }),
    (error) => error.code === 'FRAME_OUT_OF_RANGE',
  );
  assert.throws(
    () => framesToTimecode(1.5, '25', { dropFrame: false }),
    (error) => error.code === 'NON_INTEGER_FRAME',
  );
});

test('parseTimecode는 무효 타임코드에서 TimecodeError를 던진다', () => {
  assert.throws(
    () => parseTimecode('00:01:00;00', '29.97', { dropFrame: true }),
    (error) => error instanceof TimecodeError && error.code === 'DROPPED_FRAME_NUMBER',
  );
  assert.equal(timecodeToFrames('00:00:01:00', '25', { dropFrame: false }), 25);
});

test('초/밀리초 변환과 반올림 모드가 정확하다', () => {
  assert.ok(Math.abs(frameToSeconds(30, '29.97') - 30 * 1001 / 30000) < 1e-12);
  assert.equal(secondsToFrame(1, '29.97', 'round'), 30);
  assert.equal(secondsToFrame(1, '29.97', 'floor'), 29);
  assert.equal(secondsToFrame(1, '29.97', 'ceil'), 30);
  assert.throws(
    () => secondsToFrame(1, '25', 'nearest'),
    (error) => error.code === 'INVALID_ROUNDING',
  );
  assert.ok(Math.abs(framesToDurationMs(24, '24') - 1000) < 1e-9);
  assert.ok(Math.abs(timecodeToSeconds('00:00:10:00', '25', { dropFrame: false }) - 10) < 1e-12);
});
