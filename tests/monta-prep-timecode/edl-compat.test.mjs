import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TimecodeError,
  resolveTimecodeRate,
  dropFramesPerMinute,
  framesPerDay,
  parseTimecode,
  formatTimecode,
  timecodeToFrames,
  framesToTimecode,
  isValidTimecode,
} from '../../src/modules/monta-prep-timecode/scripts/edl/timecode-index.mjs';

function expectTimecodeError(fn, code) {
  assert.throws(fn, (err) => {
    assert.ok(err instanceof TimecodeError, `expected TimecodeError, got ${err}`);
    if (code !== undefined) assert.equal(err.code, code);
    return true;
  });
}

test('EDL 호환: parse/format 옵션 객체 시그니처와 TC_* 오류 코드를 유지한다', () => {
  const df30 = { fps: 29.97, dropFrame: true };
  assert.equal(parseTimecode('00:01:00;02', df30), 1800);
  assert.equal(parseTimecode('00:01:00:02', df30), 1800); // EDL 입력은 ':'도 허용
  assert.equal(formatTimecode(1800, df30), '00:01:00;02');
  assert.equal(parseTimecode('00:00:00:00', { fps: 30, dropFrame: true }), 0);
  assert.equal(formatTimecode(0, { fps: 30, dropFrame: true }), '00:00:00;00');
  assert.equal(parseTimecode('00:00:01:00', { fps: 30 }), 30);
  assert.equal(formatTimecode(30, { fps: 30 }), '00:00:01:00');
});

test('EDL 호환: 23.976/50/60 및 유리수 fps를 처리한다', () => {
  assert.equal(parseTimecode('01:00:00:00', { fps: 25 }), 90000);
  assert.equal(parseTimecode('01:00:00:00', { fps: 50 }), 180000);
  assert.equal(parseTimecode('00:00:01:59', { fps: 60 }), 119);
  assert.equal(
    parseTimecode('01:00:00:00', { fps: { num: 24000, den: 1001 }, dropFrame: false }),
    86400
  );
  assert.equal(
    formatTimecode(86400, { fps: { num: 24000, den: 1001 }, dropFrame: false }),
    '01:00:00:00'
  );
  assert.deepEqual(resolveTimecodeRate({ num: 30000, den: 1001 }), {
    fpsValue: 30000 / 1001,
    nominalFps: 30,
    dropFrameAllowed: true,
  });
});

test('EDL 호환: framesPerDay/dropFramesPerMinute의 기존 시그니처를 유지한다', () => {
  assert.equal(framesPerDay(24, false), 24 * 3600 * 24);
  assert.equal(framesPerDay(29.97, true), 2589408);
  assert.equal(framesPerDay(59.94, true), 5178816);
  assert.equal(dropFramesPerMinute(30), 2);
  assert.equal(dropFramesPerMinute(60), 4);
  assert.equal(dropFramesPerMinute(25), 0);
  expectTimecodeError(() => framesPerDay(25, true), 'TC_DROP_UNSUPPORTED');
});

test('EDL 호환: 별칭 동일성과 오류 코드 계약을 유지한다', () => {
  assert.equal(timecodeToFrames, parseTimecode);
  assert.equal(framesToTimecode, formatTimecode);
  const df30 = { fps: 29.97, dropFrame: true };
  expectTimecodeError(() => parseTimecode('00:01:00;00', df30), 'TC_DROPPED');
  expectTimecodeError(() => parseTimecode('00:00:00;00', { fps: 30, dropFrame: false }), 'TC_SEPARATOR');
  expectTimecodeError(() => parseTimecode('00:00:00:00', { fps: 25, dropFrame: true }), 'TC_DROP_UNSUPPORTED');
  expectTimecodeError(() => parseTimecode('00:00:00:30', { fps: 30 }), 'TC_RANGE');
  expectTimecodeError(() => parseTimecode(123, { fps: 30 }), 'TC_BAD_SYNTAX');
  expectTimecodeError(() => formatTimecode(-1, { fps: 30 }), 'TC_BAD_FRAMES');
  expectTimecodeError(() => formatTimecode(framesPerDay(24, false), { fps: 24 }), 'TC_OVERFLOW');
  assert.equal(isValidTimecode('00:01:00;02', df30), true);
  assert.equal(isValidTimecode('00:01:00;00', df30), false);
});
