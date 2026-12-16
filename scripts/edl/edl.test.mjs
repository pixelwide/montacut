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
} from './timecode.mjs';
import {
  FCM_NON_DROP,
  FCM_DROP,
  EdlParseError,
  EdlValidationError,
  parseEdl,
  generateEdl,
} from './edl.mjs';

function expectTimecodeError(fn, code) {
  assert.throws(fn, (err) => {
    assert.ok(err instanceof TimecodeError, `expected TimecodeError, got ${err}`);
    if (code !== undefined) assert.equal(err.code, code);
    return true;
  });
}

function expectParseError(fn, { line, code, includes } = {}) {
  assert.throws(fn, (err) => {
    assert.ok(err instanceof EdlParseError, `expected EdlParseError, got ${err}`);
    if (line !== undefined) {
      assert.equal(err.line, line);
      assert.ok(err.message.includes(`line ${line}:`), err.message);
    }
    if (code !== undefined) assert.equal(err.code, code);
    if (includes !== undefined) assert.ok(err.message.includes(includes), err.message);
    return true;
  });
}

function expectValidationError(fn, code) {
  assert.throws(fn, (err) => {
    assert.ok(err instanceof EdlValidationError, `expected EdlValidationError, got ${err}`);
    if (code !== undefined) assert.equal(err.code, code);
    return true;
  });
}

function cutEvent(number, overrides = {}) {
  return {
    number,
    reel: 'AX',
    track: 'V',
    editType: 'C',
    transitionDuration: null,
    wipePattern: null,
    srcIn: 0,
    srcOut: 30,
    recIn: 0,
    recOut: 30,
    comments: [],
    ...overrides,
  };
}

// ---------------------------------------------------------------- timecode

test('timecode: non-drop 24fps parse and format boundaries', () => {
  assert.equal(parseTimecode('00:00:00:00', { fps: 24 }), 0);
  assert.equal(parseTimecode('00:00:00:23', { fps: 24 }), 23);
  assert.equal(parseTimecode('00:00:01:00', { fps: 24 }), 24);
  const last = framesPerDay(24, false) - 1;
  assert.equal(parseTimecode('23:59:59:23', { fps: 24 }), last);
  assert.equal(formatTimecode(0, { fps: 24 }), '00:00:00:00');
  assert.equal(formatTimecode(24, { fps: 24 }), '00:00:01:00');
  assert.equal(formatTimecode(last, { fps: 24 }), '23:59:59:23');
});

test('timecode: non-drop 25/30/50/60 fps conversions', () => {
  assert.equal(parseTimecode('01:00:00:00', { fps: 25 }), 90000);
  assert.equal(formatTimecode(90000, { fps: 25 }), '01:00:00:00');
  assert.equal(parseTimecode('01:00:00:00', { fps: 30 }), 108000);
  assert.equal(formatTimecode(108000, { fps: 30 }), '01:00:00:00');
  assert.equal(parseTimecode('01:00:00:00', { fps: 50 }), 180000);
  assert.equal(formatTimecode(180000, { fps: 50 }), '01:00:00:00');
  assert.equal(parseTimecode('00:00:01:59', { fps: 60 }), 119);
  assert.equal(formatTimecode(119, { fps: 60 }), '00:00:01:59');
  assert.equal(parseTimecode('01:00:00:00', { fps: 60 }), 216000);
});

test('timecode: 29.97 drop-frame known boundary values', () => {
  const opts = { fps: 29.97, dropFrame: true };
  assert.equal(parseTimecode('00:00:00;00', opts), 0);
  assert.equal(parseTimecode('00:00:59;29', opts), 1799);
  assert.equal(parseTimecode('00:01:00;02', opts), 1800);
  assert.equal(parseTimecode('00:10:00;00', opts), 17982);
  assert.equal(parseTimecode('01:00:00;00', opts), 107892);
  assert.equal(formatTimecode(1799, opts), '00:00:59;29');
  assert.equal(formatTimecode(1800, opts), '00:01:00;02');
  assert.equal(formatTimecode(17982, opts), '00:10:00;00');
  assert.equal(formatTimecode(107892, opts), '01:00:00;00');
  assert.equal(formatTimecode(framesPerDay(29.97, true) - 1, opts), '23:59:59;29');
});

test('timecode: 59.94 drop-frame drops four frames per minute', () => {
  const opts = { fps: 59.94, dropFrame: true };
  assert.equal(dropFramesPerMinute(60), 4);
  assert.equal(parseTimecode('00:00:59;59', opts), 3599);
  assert.equal(parseTimecode('00:01:00;04', opts), 3600);
  assert.equal(formatTimecode(3600, opts), '00:01:00;04');
  assert.equal(parseTimecode('00:10:00;00', opts), 35964);
  assert.equal(formatTimecode(35964, opts), '00:10:00;00');
  assert.equal(parseTimecode('01:00:00;00', opts), 215784);
  assert.equal(formatTimecode(215784, opts), '01:00:00;00');
  assert.equal(formatTimecode(framesPerDay(59.94, true) - 1, opts), '23:59:59;59');
});

test('timecode: rational NTSC rates resolve to the right nominal base', () => {
  assert.deepEqual(resolveTimecodeRate({ num: 30000, den: 1001 }), {
    fpsValue: 30000 / 1001,
    nominalFps: 30,
    dropFrameAllowed: true,
  });
  assert.equal(resolveTimecodeRate({ num: 24000, den: 1001 }).nominalFps, 24);
  assert.equal(resolveTimecodeRate({ num: 24000, den: 1001 }).dropFrameAllowed, false);
  assert.equal(resolveTimecodeRate({ num: 60000, den: 1001 }).nominalFps, 60);
  assert.equal(resolveTimecodeRate({ num: 60000, den: 1001 }).dropFrameAllowed, true);
  assert.equal(
    parseTimecode('01:00:00;00', { fps: { num: 30000, den: 1001 }, dropFrame: true }),
    107892
  );
  assert.equal(
    parseTimecode('01:00:00:00', { fps: { num: 24000, den: 1001 }, dropFrame: false }),
    86400
  );
  assert.equal(
    formatTimecode(86400, { fps: { num: 24000, den: 1001 }, dropFrame: false }),
    '01:00:00:00'
  );
});

test('timecode: drop-frame rejects labels that name dropped frames', () => {
  const df30 = { fps: 29.97, dropFrame: true };
  for (const bad of ['00:01:00;00', '00:01:00;01', '00:11:00;00', '01:59:00;01']) {
    expectTimecodeError(() => parseTimecode(bad, df30), 'TC_DROPPED');
  }
  assert.equal(isValidTimecode('00:10:00;00', df30), true);
  assert.equal(isValidTimecode('00:01:00;02', df30), true);
  const df60 = { fps: 59.94, dropFrame: true };
  for (const bad of ['00:01:00;00', '00:01:00;03', '00:21:00;02']) {
    expectTimecodeError(() => parseTimecode(bad, df60), 'TC_DROPPED');
  }
  assert.equal(isValidTimecode('00:01:00;04', df60), true);
});

test('timecode: rejects malformed and out-of-range labels', () => {
  const bad = [
    '',
    '00:00:00',
    '0:00:00:00',
    '00:60:00:00',
    '00:00:60:00',
    '00:00:00:24',
    '24:00:00:00',
    '00:00:00:30',
    'aa:00:00:00',
    '00:00:00:00:00',
    '00:00:00:-1',
    ' 00:00:00:00',
  ];
  for (const text of bad) {
    expectTimecodeError(() => parseTimecode(text, { fps: 24 }));
  }
  expectTimecodeError(() => parseTimecode('00:00:00:30', { fps: 30 }), 'TC_RANGE');
  expectTimecodeError(() => parseTimecode(123, { fps: 30 }), 'TC_BAD_SYNTAX');
});

test('timecode: separator and drop-frame rate validation', () => {
  expectTimecodeError(
    () => parseTimecode('00:00:00;00', { fps: 30, dropFrame: false }),
    'TC_SEPARATOR'
  );
  expectTimecodeError(
    () => parseTimecode('00:00:00:00', { fps: 25, dropFrame: true }),
    'TC_DROP_UNSUPPORTED'
  );
  assert.equal(parseTimecode('00:00:00:00', { fps: 30, dropFrame: true }), 0);
  assert.equal(formatTimecode(0, { fps: 30, dropFrame: true }), '00:00:00;00');
  expectTimecodeError(() => framesPerDay(25, true), 'TC_DROP_UNSUPPORTED');
});

test('timecode: format rejects invalid frame indices and overflow', () => {
  for (const value of [-1, 1.5, NaN, Infinity, '10']) {
    expectTimecodeError(() => formatTimecode(value, { fps: 30 }), 'TC_BAD_FRAMES');
  }
  expectTimecodeError(() => formatTimecode(framesPerDay(24, false), { fps: 24 }), 'TC_OVERFLOW');
  expectTimecodeError(
    () => formatTimecode(framesPerDay(29.97, true), { fps: 29.97, dropFrame: true }),
    'TC_OVERFLOW'
  );
});

test('timecode: framesPerDay exact values', () => {
  assert.equal(framesPerDay(24, false), 24 * 3600 * 24);
  assert.equal(framesPerDay(30, false), 24 * 3600 * 30);
  assert.equal(framesPerDay(29.97, true), 2589408);
  assert.equal(framesPerDay(59.94, true), 5178816);
});

test('timecode: 29.97 drop-frame roundtrips every frame in a 10-minute block', () => {
  const opts = { fps: 29.97, dropFrame: true };
  for (let frame = 0; frame < 17982; frame += 1) {
    const tc = formatTimecode(frame, opts);
    assert.equal(parseTimecode(tc, opts), frame, `frame ${frame} -> ${tc}`);
  }
});

test('timecode: aliases and isValidTimecode', () => {
  assert.equal(timecodeToFrames, parseTimecode);
  assert.equal(framesToTimecode, formatTimecode);
  assert.equal(isValidTimecode('00:00:01:00', { fps: 30 }), true);
  assert.equal(isValidTimecode('00:00:01;00', { fps: 30 }), false);
  assert.equal(isValidTimecode('bogus', { fps: 30 }), false);
  assert.equal(isValidTimecode('00:00:00:00', { fps: 25, dropFrame: true }), false);
});

// ---------------------------------------------------------------- EDL parse / generate

test('edl: parses title, fcm, leading comments and one cut event', () => {
  const text = [
    'TITLE: MY_SEQUENCE',
    'FCM: NON-DROP FRAME',
    '',
    '* header comment',
    '001  AX       V     C        00:00:00:00 00:00:05:00 01:00:00:00 01:00:05:00',
    '* FROM CLIP NAME: CLIP_A.MOV',
    '* note: keep me',
    '',
  ].join('\n');
  const doc = parseEdl(text, { fps: 30 });
  assert.equal(doc.title, 'MY_SEQUENCE');
  assert.equal(doc.fcm, FCM_NON_DROP);
  assert.deepEqual(doc.comments, ['header comment']);
  assert.equal(doc.events.length, 1);
  assert.deepEqual(doc.events[0], {
    number: 1,
    reel: 'AX',
    track: 'V',
    editType: 'C',
    transitionDuration: null,
    wipePattern: null,
    srcIn: 0,
    srcOut: 150,
    recIn: 108000,
    recOut: 108150,
    comments: ['FROM CLIP NAME: CLIP_A.MOV', 'note: keep me'],
  });
});

test('edl: parse -> generate -> parse roundtrips canonical output', () => {
  const text = [
    'TITLE: MY_SEQUENCE',
    'FCM: NON-DROP FRAME',
    '',
    '* header comment',
    '001  AX       V     C        00:00:00:00 00:00:05:00 01:00:00:00 01:00:05:00',
    '* FROM CLIP NAME: CLIP_A.MOV',
    '* note: keep me',
  ].join('\n');
  const doc = parseEdl(text, { fps: 30 });
  const out = generateEdl(doc, { fps: 30 });
  assert.ok(out.startsWith('TITLE: MY_SEQUENCE\nFCM: NON-DROP FRAME\n'));
  assert.ok(out.includes('001  AX       V'));
  assert.ok(out.includes('* FROM CLIP NAME: CLIP_A.MOV'));
  assert.deepEqual(parseEdl(out, { fps: 30 }), doc);
});

test('edl: multiple tracks V/A/AA/AA-V/A2/V-A roundtrip', () => {
  const tracks = ['V', 'A', 'AA', 'AA/V', 'A2', 'V/A'];
  const doc = {
    title: 'MULTI_TRACK',
    fcm: FCM_NON_DROP,
    comments: ['track matrix'],
    events: tracks.map((track, index) =>
      cutEvent(index + 1, {
        reel: 'AX',
        track,
        srcIn: index * 30,
        srcOut: (index + 1) * 30,
        recIn: index * 30,
        recOut: (index + 1) * 30,
        comments: [`FROM CLIP NAME: TRACK_${index}.MOV`],
      })
    ),
  };
  const out = generateEdl(doc, { fps: 30 });
  const parsed = parseEdl(out, { fps: 30 });
  assert.deepEqual(parsed, doc);
  assert.deepEqual(parsed.events.map((event) => event.track), tracks);
});

test('edl: dissolve D event roundtrips with duration', () => {
  const doc = {
    title: 'DISSOLVE',
    fcm: FCM_NON_DROP,
    comments: [],
    events: [
      cutEvent(1, { srcIn: 0, srcOut: 150, recIn: 0, recOut: 150 }),
      cutEvent(2, {
        reel: 'AX',
        editType: 'D',
        transitionDuration: 24,
        srcIn: 150,
        srcOut: 300,
        recIn: 150,
        recOut: 300,
        comments: ['FROM CLIP NAME: CLIP_B.MOV'],
      }),
    ],
  };
  const out = generateEdl(doc, { fps: 30 });
  assert.ok(out.includes('D    024'));
  assert.deepEqual(parseEdl(out, { fps: 30 }), doc);
});

test('edl: wipe W events with and without pattern roundtrip', () => {
  const doc = {
    title: 'WIPES',
    fcm: FCM_NON_DROP,
    comments: [],
    events: [
      cutEvent(1, {
        editType: 'W',
        transitionDuration: 24,
        wipePattern: 1,
        srcIn: 0,
        srcOut: 120,
        recIn: 0,
        recOut: 120,
      }),
      cutEvent(2, {
        editType: 'W',
        transitionDuration: 12,
        wipePattern: null,
        srcIn: 120,
        srcOut: 240,
        recIn: 120,
        recOut: 240,
      }),
    ],
  };
  const out = generateEdl(doc, { fps: 30 });
  assert.ok(out.includes('W    001 024'));
  assert.ok(out.includes('W    012'));
  assert.deepEqual(parseEdl(out, { fps: 30 }), doc);
});

test('edl: preserves comments, empty comments and trailing comments', () => {
  const text = [
    'TITLE: COMMENTS',
    'FCM: NON-DROP FRAME',
    '* doc comment',
    '001  AX       V     C        00:00:00:00 00:00:01:00 00:00:00:00 00:00:01:00',
    '* FROM CLIP NAME: A.MOV',
    '*',
    '* SOURCE FILE: /media/A.MOV',
    '002  AX       V     C        00:00:01:00 00:00:02:00 00:00:01:00 00:00:02:00',
    '* FROM CLIP NAME: B.MOV',
    '* trailing note',
  ].join('\n');
  const doc = parseEdl(text, { fps: 30 });
  assert.deepEqual(doc.comments, ['doc comment']);
  assert.deepEqual(doc.events[0].comments, ['FROM CLIP NAME: A.MOV', '', 'SOURCE FILE: /media/A.MOV']);
  assert.deepEqual(doc.events[1].comments, ['FROM CLIP NAME: B.MOV', 'trailing note']);
  const out = generateEdl(doc, { fps: 30 });
  assert.ok(out.includes('\n*\n'));
  assert.deepEqual(parseEdl(out, { fps: 30 }), doc);
});

test('edl: drop-frame EDL parses and generates semicolon timecodes', () => {
  const text = [
    'TITLE: DF_SEQUENCE',
    'FCM: DROP FRAME',
    '001  AX       V     C        00:00:59;29 00:01:00;02 01:00:00;00 01:00:00;01',
  ].join('\n');
  const doc = parseEdl(text, { fps: 29.97 });
  assert.equal(doc.fcm, FCM_DROP);
  assert.equal(doc.events[0].srcIn, 1799);
  assert.equal(doc.events[0].srcOut, 1800);
  assert.equal(doc.events[0].recIn, 107892);
  assert.equal(doc.events[0].recOut, 107893);
  const out = generateEdl(doc, { fps: 29.97 });
  assert.ok(out.includes('00:00:59;29 00:01:00;02 01:00:00;00 01:00:00;01'));
  assert.deepEqual(parseEdl(out, { fps: 29.97 }), doc);
});

test('edl: drop-frame EDL accepts colon input and canonicalizes to semicolon', () => {
  const text = [
    'TITLE: DF_COLON',
    'FCM: DROP FRAME',
    '001  AX       V     C        00:01:00:02 00:01:00:03 01:00:00:00 01:00:00:01',
  ].join('\n');
  const doc = parseEdl(text, { fps: 29.97 });
  assert.equal(doc.events[0].srcIn, 1800);
  assert.equal(doc.events[0].srcOut, 1801);
  const out = generateEdl(doc, { fps: 29.97 });
  assert.ok(out.includes('00:01:00;02 00:01:00;03'));
  assert.deepEqual(parseEdl(out, { fps: 29.97 }), doc);
});

test('edl: missing FCM defaults to non-drop and missing TITLE is null', () => {
  const text = '001  AX       V     C        00:00:00:00 00:00:01:00 00:00:00:00 00:00:01:00';
  const doc = parseEdl(text, { fps: 25 });
  assert.equal(doc.title, null);
  assert.equal(doc.fcm, FCM_NON_DROP);
  const out = generateEdl(doc, { fps: 25 });
  assert.ok(!out.includes('TITLE:'));
  assert.ok(out.includes('FCM: NON-DROP FRAME'));
  assert.deepEqual(parseEdl(out, { fps: 25 }), doc);
});

test('edl: FCM aliases and case-insensitive headers normalize', () => {
  const ndf = [
    'title: lower_case',
    'fcm: ndf',
    '001  AX       V     C        00:00:00:00 00:00:01:00 00:00:00:00 00:00:01:00',
  ].join('\n');
  const docNdf = parseEdl(ndf, { fps: 30 });
  assert.equal(docNdf.title, 'lower_case');
  assert.equal(docNdf.fcm, FCM_NON_DROP);

  const df = [
    'TITLE: alias_df',
    'FCM: df',
    '001  AX       V     C        00:00:59;29 00:01:00;02 01:00:00;00 01:00:00;01',
  ].join('\n');
  const docDf = parseEdl(df, { fps: 29.97 });
  assert.equal(docDf.fcm, FCM_DROP);
});

test('edl: CRLF, BOM and blank lines are accepted', () => {
  const text =
    '\uFEFFTITLE: CRLF\r\nFCM: NON-DROP FRAME\r\n\r\n' +
    '001  AX       V     C        00:00:00:00 00:00:01:00 00:00:00:00 00:00:01:00\r\n\r\n';
  const doc = parseEdl(text, { fps: 30 });
  assert.equal(doc.title, 'CRLF');
  assert.equal(doc.events.length, 1);
  const out = generateEdl(doc, { fps: 30, lineEnding: '\r\n' });
  assert.ok(out.includes('\r\n'));
  assert.deepEqual(parseEdl(out, { fps: 30 }), doc);
});

test('edl: event numbers canonicalize padding and arbitrary order', () => {
  const text = [
    'TITLE: NUMBERS',
    'FCM: NON-DROP FRAME',
    '7  AX       V     C        00:00:00:00 00:00:01:00 00:00:00:00 00:00:01:00',
    '042  AX       V     C        00:00:01:00 00:00:02:00 00:00:01:00 00:00:02:00',
  ].join('\n');
  const doc = parseEdl(text, { fps: 30 });
  assert.deepEqual(doc.events.map((event) => event.number), [7, 42]);
  const out = generateEdl(doc, { fps: 30 });
  assert.ok(out.includes('007  AX'));
  assert.ok(out.includes('042  AX'));
  assert.deepEqual(parseEdl(out, { fps: 30 }), doc);
});

test('edl: comments attach to the preceding event', () => {
  const text = [
    'TITLE: ATTACH',
    'FCM: NON-DROP FRAME',
    '* top',
    '001  AX       V     C        00:00:00:00 00:00:01:00 00:00:00:00 00:00:01:00',
    '* after 1',
    '002  AX       V     C        00:00:01:00 00:00:02:00 00:00:01:00 00:00:02:00',
    '* after 2',
    '* after 2b',
  ].join('\n');
  const doc = parseEdl(text, { fps: 30 });
  assert.deepEqual(doc.comments, ['top']);
  assert.deepEqual(doc.events[0].comments, ['after 1']);
  assert.deepEqual(doc.events[1].comments, ['after 2', 'after 2b']);
});

test('edl: roundtrips across supported rates and modes', () => {
  const cases = [
    { fps: 24, fcm: FCM_NON_DROP },
    { fps: 25, fcm: FCM_NON_DROP },
    { fps: 30, fcm: FCM_NON_DROP },
    { fps: 29.97, fcm: FCM_DROP },
    { fps: { num: 30000, den: 1001 }, fcm: FCM_DROP },
    { fps: 59.94, fcm: FCM_DROP },
  ];
  for (const { fps, fcm } of cases) {
    const doc = {
      title: 'RATE',
      fcm,
      comments: [],
      events: [cutEvent(1, { srcIn: 0, srcOut: 24, recIn: 0, recOut: 24 })],
    };
    const out = generateEdl(doc, { fps });
    const parsed = parseEdl(out, { fps });
    assert.deepEqual(parsed, doc, `fps=${JSON.stringify(fps)}`);
  }
});

test('edl: error malformed event line includes line number', () => {
  const text = ['TITLE: BAD', 'FCM: NON-DROP FRAME', '001  AX   V'].join('\n');
  expectParseError(() => parseEdl(text, { fps: 30 }), {
    line: 3,
    code: 'EDL_EVENT_FIELDS',
    includes: 'line 3:',
  });
});

test('edl: error invalid event number and duplicate event number', () => {
  const badNumber = [
    'FCM: NON-DROP FRAME',
    'ABC  AX       V     C        00:00:00:00 00:00:01:00 00:00:00:00 00:00:01:00',
  ].join('\n');
  expectParseError(() => parseEdl(badNumber, { fps: 30 }), {
    line: 2,
    code: 'EDL_EVENT_NUMBER',
  });

  const duplicate = [
    'FCM: NON-DROP FRAME',
    '001  AX       V     C        00:00:00:00 00:00:01:00 00:00:00:00 00:00:01:00',
    '001  AX       V     C        00:00:01:00 00:00:02:00 00:00:01:00 00:00:02:00',
  ].join('\n');
  expectParseError(() => parseEdl(duplicate, { fps: 30 }), {
    line: 3,
    code: 'EDL_DUP_EVENT',
    includes: 'first seen on line 2',
  });
});

test('edl: error invalid reel name and track', () => {
  const badReel = [
    'FCM: NON-DROP FRAME',
    '001  ABCDEFGHI V     C        00:00:00:00 00:00:01:00 00:00:00:00 00:00:01:00',
  ].join('\n');
  expectParseError(() => parseEdl(badReel, { fps: 30 }), { line: 2, code: 'EDL_REEL' });

  const badTrack = [
    'FCM: NON-DROP FRAME',
    '001  AX       VX    C        00:00:00:00 00:00:01:00 00:00:00:00 00:00:01:00',
  ].join('\n');
  expectParseError(() => parseEdl(badTrack, { fps: 30 }), { line: 2, code: 'EDL_TRACK' });
});

test('edl: error unsupported edit code', () => {
  const text = [
    'FCM: NON-DROP FRAME',
    '001  AX       V     K        00:00:00:00 00:00:01:00 00:00:00:00 00:00:01:00',
  ].join('\n');
  expectParseError(() => parseEdl(text, { fps: 30 }), {
    line: 2,
    code: 'EDL_EDIT_CODE',
    includes: 'unsupported edit code',
  });
});

test('edl: error invalid transition fields', () => {
  const missingD = [
    'FCM: NON-DROP FRAME',
    '001  AX       V     D        00:00:00:00 00:00:01:00 00:00:00:00 00:00:01:00',
  ].join('\n');
  expectParseError(() => parseEdl(missingD, { fps: 30 }), {
    line: 2,
    code: 'EDL_TRANSITION',
  });

  const zeroD = [
    'FCM: NON-DROP FRAME',
    '001  AX       V     D    000 00:00:00:00 00:00:01:00 00:00:00:00 00:00:01:00',
  ].join('\n');
  expectParseError(() => parseEdl(zeroD, { fps: 30 }), {
    line: 2,
    code: 'EDL_TRANSITION',
  });

  const extraC = [
    'FCM: NON-DROP FRAME',
    '001  AX       V     C    000 00:00:00:00 00:00:01:00 00:00:00:00 00:00:01:00',
  ].join('\n');
  expectParseError(() => parseEdl(extraC, { fps: 30 }), {
    line: 2,
    code: 'EDL_TRANSITION',
  });
});

test('edl: error invalid timecode includes line number', () => {
  const text = [
    'TITLE: BAD_TC',
    'FCM: NON-DROP FRAME',
    '001  AX       V     C        00:00:00:30 00:00:01:00 00:00:00:00 00:00:01:00',
  ].join('\n');
  expectParseError(() => parseEdl(text, { fps: 30 }), {
    line: 3,
    code: 'EDL_TIMECODE',
    includes: 'source-in timecode',
  });
});

test('edl: error reversed range and source/record duration mismatch', () => {
  const reversed = [
    'FCM: NON-DROP FRAME',
    '001  AX       V     C        00:00:01:00 00:00:01:00 00:00:00:00 00:00:01:00',
  ].join('\n');
  expectParseError(() => parseEdl(reversed, { fps: 30 }), {
    line: 2,
    code: 'EDL_RANGE',
  });

  const mismatch = [
    'FCM: NON-DROP FRAME',
    '001  AX       V     C        00:00:00:00 00:00:01:00 00:00:00:00 00:00:02:00',
  ].join('\n');
  expectParseError(() => parseEdl(mismatch, { fps: 30 }), {
    line: 2,
    code: 'EDL_DURATION',
  });
});

test('edl: error invalid FCM, duplicate headers and late headers', () => {
  const badFcm = ['TITLE: X', 'FCM: PAL', '001  AX V C 00:00:00:00 00:00:01:00 00:00:00:00 00:00:01:00'].join('\n');
  expectParseError(() => parseEdl(badFcm, { fps: 30 }), { line: 2, code: 'EDL_FCM' });

  const dupTitle = [
    'TITLE: A',
    'TITLE: B',
    'FCM: NON-DROP FRAME',
    '001  AX V C 00:00:00:00 00:00:01:00 00:00:00:00 00:00:01:00',
  ].join('\n');
  expectParseError(() => parseEdl(dupTitle, { fps: 30 }), { line: 2, code: 'EDL_HEADER_DUP' });

  const lateFcm = [
    'TITLE: A',
    '001  AX V C 00:00:00:00 00:00:01:00 00:00:00:00 00:00:01:00',
    'FCM: NON-DROP FRAME',
  ].join('\n');
  expectParseError(() => parseEdl(lateFcm, { fps: 30 }), { line: 3, code: 'EDL_HEADER_ORDER' });
});

test('edl: error unknown line and empty input', () => {
  const unknown = ['FCM: NON-DROP FRAME', 'garbage'].join('\n');
  expectParseError(() => parseEdl(unknown, { fps: 30 }), {
    line: 2,
    code: 'EDL_EVENT_FIELDS',
  });
  expectParseError(() => parseEdl('', { fps: 30 }), { line: 1, code: 'EDL_NO_EVENTS' });
  expectParseError(() => parseEdl('TITLE: ONLY\nFCM: NON-DROP FRAME\n', { fps: 30 }), {
    line: 1,
    code: 'EDL_NO_EVENTS',
  });
});

test('edl: error drop-frame dropped timecode and unsupported fps', () => {
  const text = [
    'TITLE: DF_BAD',
    'FCM: DROP FRAME',
    '001  AX       V     C        00:01:00;00 00:01:00;02 01:00:00;00 01:00:00;02',
  ].join('\n');
  expectParseError(() => parseEdl(text, { fps: 29.97 }), {
    line: 3,
    code: 'EDL_TIMECODE',
    includes: 'dropped frame',
  });
  expectParseError(() => parseEdl(text, { fps: 25 }), {
    line: 3,
    code: 'EDL_TIMECODE',
    includes: 'drop-frame timecode requires',
  });
});

test('edl: generator rejects malformed document fields', () => {
  expectValidationError(() => generateEdl(null, { fps: 30 }), 'EDL_DOC');
  expectValidationError(
    () => generateEdl({ title: 'X', fcm: 'PAL', comments: [], events: [cutEvent(1)] }, { fps: 30 }),
    'EDL_FCM'
  );
  expectValidationError(
    () => generateEdl({ title: 'bad\nline', fcm: FCM_NON_DROP, comments: [], events: [cutEvent(1)] }, { fps: 30 }),
    'EDL_TITLE'
  );
  expectValidationError(
    () => generateEdl({ title: 'X', fcm: FCM_NON_DROP, comments: ['bad\ncomment'], events: [cutEvent(1)] }, { fps: 30 }),
    'EDL_COMMENT'
  );
  expectValidationError(
    () => generateEdl({ title: 'X', fcm: FCM_NON_DROP, comments: [], events: [] }, { fps: 30 }),
    'EDL_NO_EVENTS'
  );
  expectValidationError(
    () => generateEdl({ title: 'X', fcm: FCM_NON_DROP, comments: [], events: [cutEvent(1)] }, { fps: 30, lineEnding: '\r' }),
    'EDL_LINE_ENDING'
  );
});

test('edl: generator rejects invalid event fields and ranges', () => {
  const base = { title: 'X', fcm: FCM_NON_DROP, comments: [] };
  expectValidationError(
    () => generateEdl({ ...base, events: [cutEvent(0)] }, { fps: 30 }),
    'EDL_EVENT_NUMBER'
  );
  expectValidationError(
    () => generateEdl({ ...base, events: [cutEvent(1, { reel: 'ABCDEFGHI' })] }, { fps: 30 }),
    'EDL_REEL'
  );
  expectValidationError(
    () => generateEdl({ ...base, events: [cutEvent(1, { track: 'VX' })] }, { fps: 30 }),
    'EDL_TRACK'
  );
  expectValidationError(
    () => generateEdl({ ...base, events: [cutEvent(1, { editType: 'K' })] }, { fps: 30 }),
    'EDL_EDIT_CODE'
  );
  expectValidationError(
    () => generateEdl({ ...base, events: [cutEvent(1, { editType: 'D', transitionDuration: null })] }, { fps: 30 }),
    'EDL_TRANSITION'
  );
  expectValidationError(
    () => generateEdl({ ...base, events: [cutEvent(1, { transitionDuration: 12 })] }, { fps: 30 }),
    'EDL_TRANSITION'
  );
  expectValidationError(
    () => generateEdl({ ...base, events: [cutEvent(1, { srcIn: -1 })] }, { fps: 30 }),
    'EDL_FRAMES'
  );
  expectValidationError(
    () => generateEdl({ ...base, events: [cutEvent(1, { srcOut: 0 })] }, { fps: 30 }),
    'EDL_RANGE'
  );
  expectValidationError(
    () => generateEdl({ ...base, events: [cutEvent(1, { recOut: 60 })] }, { fps: 30 }),
    'EDL_DURATION'
  );
  expectValidationError(
    () => generateEdl({ ...base, events: [cutEvent(1), cutEvent(1)] }, { fps: 30 }),
    'EDL_DUP_EVENT'
  );
  const day = framesPerDay(24, false);
  expectValidationError(
    () => generateEdl({ ...base, events: [cutEvent(1, { srcIn: day, srcOut: day + 1, recIn: 0, recOut: 1 })] }, { fps: 24 }),
    'TC_OVERFLOW'
  );
});
