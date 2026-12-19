import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTimeline,
  cursorStateAt,
  deserializeTimeline,
  frameAt,
  lineStatesAt,
  resolveRevealMode,
  serializeTimeline,
  splitGraphemes,
  visibleStepCountAt,
  visibleTextAt,
} from '../src/modules/text-typing-anim-ui.mjs';

test('syllable mode reveals one grapheme per charDelayMs', () => {
  const tl = buildTimeline({ text: '안녕하세요', mode: 'syllable', charDelayMs: 100 });
  assert.equal(tl.totalSteps, 5);
  assert.equal(tl.durationMs, 500);
  assert.equal(visibleTextAt(tl, 0), '안');
  assert.equal(visibleTextAt(tl, 99), '안');
  assert.equal(visibleTextAt(tl, 100), '안녕');
  assert.equal(visibleTextAt(tl, 350), '안녕하세');
  assert.equal(visibleTextAt(tl, 999), '안녕하세요');
  assert.equal(visibleStepCountAt(tl, 250), 3);
});

test('totalDurationMs scales the typing timeline', () => {
  const tl = buildTimeline({ text: 'abcdef', mode: 'syllable', totalDurationMs: 300 });
  assert.equal(tl.stepDelayMs, 50);
  assert.equal(tl.durationMs, 300);
  assert.equal(visibleTextAt(tl, 149), 'abc');
  assert.equal(visibleTextAt(tl, 150), 'abcd');
  assert.equal(frameAt(tl, 300).visibleText, 'abcdef');
});

test('jamo mode composes Hangul in L -> LV -> LVT steps', () => {
  const tl = buildTimeline({ text: '각', mode: 'jamo', charDelayMs: 100 });
  assert.equal(tl.totalSteps, 3);
  assert.equal(visibleTextAt(tl, 0), 'ㄱ');
  assert.equal(visibleTextAt(tl, 100), '가');
  assert.equal(visibleTextAt(tl, 200), '각');
  const lv = buildTimeline({ text: '가', mode: 'jamo', charDelayMs: 100 });
  assert.equal(lv.totalSteps, 2);
  assert.equal(visibleTextAt(lv, 0), 'ㄱ');
  assert.equal(visibleTextAt(lv, 100), '가');
});

test('auto mode picks jamo for Hangul and syllable otherwise', () => {
  assert.equal(resolveRevealMode('한글', 'auto'), 'jamo');
  assert.equal(resolveRevealMode('hello 123', 'auto'), 'syllable');
  assert.equal(resolveRevealMode('한글', 'syllable'), 'syllable');
  assert.equal(buildTimeline({ text: 'hi', mode: 'auto' }).resolvedMode, 'syllable');
});

test('emoji ZWJ and combining marks stay single graphemes', () => {
  const family = '👨‍👩‍👧‍👦';
  const accented = 'e\u0301';
  assert.deepEqual(splitGraphemes(family + accented), [family, accented]);
  const tl = buildTimeline({ text: family + accented, mode: 'syllable', charDelayMs: 100 });
  assert.equal(tl.totalSteps, 2);
  assert.equal(visibleTextAt(tl, 0), family);
  assert.equal(visibleTextAt(tl, 100), family + accented);
});

test('empty text and zero delay boundaries', () => {
  const empty = buildTimeline({ text: '', charDelayMs: 100 });
  assert.equal(empty.totalSteps, 0);
  assert.equal(empty.durationMs, 0);
  assert.equal(visibleTextAt(empty, 0), '');
  assert.equal(frameAt(empty, 0).state, 'done');
  const held = buildTimeline({ text: '', holdMs: 500 });
  assert.equal(frameAt(held, 0).state, 'holding');
  assert.equal(frameAt(held, 500).state, 'done');

  const instant = buildTimeline({ text: 'abc', charDelayMs: 0 });
  assert.equal(visibleTextAt(instant, 0), 'abc');
  assert.equal(instant.durationMs, 0);
  const zeroTotal = buildTimeline({ text: 'abc', totalDurationMs: 0 });
  assert.equal(visibleTextAt(zeroTotal, 0), 'abc');
});

test('cursor blink phase and visibility', () => {
  const tl = buildTimeline({ text: 'a', cursor: { blinkPeriodMs: 1000, visibleRatio: 0.5, startVisible: true } });
  const t0 = cursorStateAt(tl, 0);
  assert.equal(t0.visible, true);
  assert.equal(t0.phase, 0);
  assert.equal(cursorStateAt(tl, 499).visible, true);
  assert.equal(cursorStateAt(tl, 500).visible, false);
  const t1000 = cursorStateAt(tl, 1000);
  assert.equal(t1000.visible, true);
  assert.equal(t1000.blinkCount, 1);
  assert.ok(Math.abs(cursorStateAt(tl, 1250).phase - 0.25) < 1e-9);
  const inverted = buildTimeline({ text: 'a', cursor: { blinkPeriodMs: 1000, visibleRatio: 0.5, startVisible: false } });
  assert.equal(cursorStateAt(inverted, 0).visible, false);
  assert.equal(cursorStateAt(inverted, 600).visible, true);
  const off = buildTimeline({ text: 'a', cursor: { enabled: false } });
  assert.equal(cursorStateAt(off, 0).visible, false);
  const noBlink = buildTimeline({ text: 'a', cursor: { blinkPeriodMs: 0 } });
  assert.equal(cursorStateAt(noBlink, 1234).visible, true);
});

test('lineReveal all starts lines together; sequential staggers with gap', () => {
  const all = buildTimeline({ text: 'ab\ncd', mode: 'syllable', charDelayMs: 100, lineReveal: 'all' });
  assert.deepEqual(all.lines.map((l) => l.startAt), [0, 0]);
  assert.equal(all.durationMs, 200);
  assert.equal(visibleTextAt(all, 100), 'ab\ncd');

  const seq = buildTimeline({
    text: 'ab\ncd',
    mode: 'syllable',
    charDelayMs: 100,
    lineReveal: 'sequential',
    lineGapMs: 50,
  });
  assert.deepEqual(seq.lines.map((l) => l.startAt), [0, 250]);
  assert.equal(seq.durationMs, 450);
  assert.equal(visibleTextAt(seq, 50), 'a\n');
  assert.equal(visibleTextAt(seq, 150), 'ab\n');
  assert.equal(visibleTextAt(seq, 250), 'ab\nc');
  const states = lineStatesAt(seq, 200);
  assert.equal(states[0].state, 'complete');
  assert.equal(states[1].state, 'pending');
  assert.equal(visibleTextAt(seq, 450), 'ab\ncd');
});

test('sequential totalDurationMs includes line gaps in the budget', () => {
  const tl = buildTimeline({
    text: 'ab\ncd',
    mode: 'syllable',
    lineReveal: 'sequential',
    lineGapMs: 100,
    totalDurationMs: 600,
  });
  assert.equal(tl.stepDelayMs, 125);
  assert.equal(tl.durationMs, 600);
  assert.equal(visibleTextAt(tl, 600), 'ab\ncd');
});

test('holdMs produces typing -> holding -> done', () => {
  const tl = buildTimeline({ text: 'ab', charDelayMs: 100, holdMs: 300 });
  assert.equal(tl.durationMs, 200);
  assert.equal(tl.holdEndMs, 500);
  assert.equal(frameAt(tl, 100).state, 'typing');
  assert.equal(frameAt(tl, 200).state, 'holding');
  assert.equal(frameAt(tl, 499).state, 'holding');
  assert.equal(frameAt(tl, 500).state, 'done');
  assert.equal(frameAt(tl, -50).timeMs, 0);
  assert.equal(frameAt(tl, 500).progress, 1);
});

test('serialize/deserialize roundtrip preserves timeline and frames', () => {
  const tl = buildTimeline({
    text: '한글\nabc',
    mode: 'auto',
    charDelayMs: 70,
    lineReveal: 'sequential',
    lineGapMs: 30,
    holdMs: 200,
  });
  const restored = deserializeTimeline(serializeTimeline(tl));
  assert.deepEqual(restored, tl);
  assert.deepEqual(frameAt(restored, 180), frameAt(tl, 180));
  assert.throws(() => deserializeTimeline('{"version":99}'), /Invalid/);
  assert.throws(() => deserializeTimeline('not json'), SyntaxError);
});
