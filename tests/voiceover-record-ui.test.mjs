import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SESSION_STATUS,
  TAKE_STATUS,
  PLACEMENT_MODES,
  LEVEL_CATEGORIES,
  DEFAULT_SAMPLE_RATE,
  DEFAULT_CHANNELS,
  DEFAULT_COUNTDOWN_SEC,
  DEFAULT_FPS,
  DEFAULT_LEVEL_THRESHOLDS,
  REASONS,
  createSession,
  getElapsedMs,
  getCountdownRemainingMs,
  getCountdownDisplay,
  getCurrentSentence,
  setSentenceIndex,
  nextSentence,
  prevSentence,
  startCountdown,
  tick,
  beginRecording,
  pauseRecording,
  resumeRecording,
  endRecording,
  cancelSession,
  startRerecord,
  classifyInputLevels,
  computeClipPlacement,
  resolveSessionOutput,
} from '../src/modules/voiceover-record-ui.mjs';

/* ------------------------------------------------------------------ */
/* Helpers                                                            */
/* ------------------------------------------------------------------ */

const baseConfig = (overrides = {}) => ({
  id: 'vo-session-1',
  targetTrackId: 'audio-1',
  startFrame: 30,
  inputDeviceId: 'mic-usb-1',
  sampleRate: 48000,
  channels: 1,
  countdownSec: 3,
  fps: 30,
  script: '첫 문장입니다. 두 번째 문장입니다!',
  ...overrides,
});

const makeIdle = (overrides = {}) => {
  const res = createSession(baseConfig(overrides));
  assert.equal(res.ok, true);
  return res.state;
};

const toRecording = (overrides = {}, atMs = 1000) => {
  const idle = makeIdle(overrides);
  const started = startCountdown(idle, { atMs });
  assert.equal(started.ok, true);
  const countdownMs = (overrides.countdownSec ?? DEFAULT_COUNTDOWN_SEC) * 1000;
  const ticked = tick(started.state, { atMs: atMs + countdownMs });
  assert.equal(ticked.ok, true);
  assert.equal(ticked.state.status, SESSION_STATUS.RECORDING);
  return ticked.state;
};

const toEnded = (durationMs = 1000, overrides = {}, endOptions = {}) => {
  const recording = toRecording(overrides, 1000);
  const countdownMs = (overrides.countdownSec ?? DEFAULT_COUNTDOWN_SEC) * 1000;
  const recStart = 1000 + countdownMs;
  const ended = endRecording(recording, {
    atMs: recStart + durationMs,
    ...endOptions,
  });
  assert.equal(ended.ok, true);
  return ended.state;
};

/* ------------------------------------------------------------------ */
/* Session creation                                                   */
/* ------------------------------------------------------------------ */

test('createSession: defaults are applied and session starts idle', () => {
  const res = createSession({
    targetTrackId: 'audio-1',
    inputDeviceId: 'mic-1',
  });
  assert.equal(res.ok, true);
  const s = res.state;
  assert.equal(s.status, SESSION_STATUS.IDLE);
  assert.equal(s.startFrame, 0);
  assert.equal(s.fps, DEFAULT_FPS);
  assert.equal(s.sampleRate, DEFAULT_SAMPLE_RATE);
  assert.equal(s.channels, DEFAULT_CHANNELS);
  assert.equal(s.countdownSec, DEFAULT_COUNTDOWN_SEC);
  assert.deepEqual(s.script.sentences, []);
  assert.equal(s.script.currentSentenceIndex, 0);
  assert.equal(s.takes.length, 0);
  assert.equal(s.placement, null);
  assert.equal(s.id, 'vo-audio-1-0');
});

test('createSession: stores target track, playhead, device, audio format and script', () => {
  const s = makeIdle();
  assert.equal(s.id, 'vo-session-1');
  assert.equal(s.targetTrackId, 'audio-1');
  assert.equal(s.startFrame, 30);
  assert.equal(s.inputDeviceId, 'mic-usb-1');
  assert.equal(s.sampleRate, 48000);
  assert.equal(s.channels, 1);
  assert.equal(s.countdownSec, 3);
  assert.equal(s.fps, 30);
  assert.deepEqual(s.script.sentences, ['첫 문장입니다.', '두 번째 문장입니다!']);
  assert.equal(s.script.currentSentenceIndex, 0);
});

test('createSession: accepts stereo and custom sample rate', () => {
  const res = createSession(
    baseConfig({ sampleRate: 44100, channels: 2, fps: 24, countdownSec: 0 })
  );
  assert.equal(res.ok, true);
  assert.equal(res.state.sampleRate, 44100);
  assert.equal(res.state.channels, 2);
  assert.equal(res.state.fps, 24);
  assert.equal(res.state.countdownSec, 0);
});

test('createSession: rejects non-object config', () => {
  for (const bad of [null, undefined, 42, 'x', []]) {
    const res = createSession(bad);
    assert.equal(res.ok, false);
    assert.equal(res.reason, REASONS.INVALID_CONFIG);
    assert.equal(res.state, null);
  }
});

test('createSession: rejects missing/blank target track and device', () => {
  assert.equal(createSession(baseConfig({ targetTrackId: '' })).reason, REASONS.INVALID_TRACK);
  assert.equal(createSession(baseConfig({ targetTrackId: '   ' })).reason, REASONS.INVALID_TRACK);
  assert.equal(createSession(baseConfig({ targetTrackId: null })).reason, REASONS.INVALID_TRACK);
  assert.equal(createSession(baseConfig({ inputDeviceId: '' })).reason, REASONS.INVALID_DEVICE);
  assert.equal(createSession(baseConfig({ inputDeviceId: 5 })).reason, REASONS.INVALID_DEVICE);
});

test('createSession: validates numeric config fields', () => {
  assert.equal(createSession(baseConfig({ startFrame: -1 })).reason, REASONS.INVALID_VALUE);
  assert.equal(createSession(baseConfig({ startFrame: 1.5 })).reason, REASONS.INVALID_VALUE);
  assert.equal(createSession(baseConfig({ fps: 0 })).reason, REASONS.INVALID_FPS);
  assert.equal(createSession(baseConfig({ fps: NaN })).reason, REASONS.INVALID_FPS);
  assert.equal(createSession(baseConfig({ fps: 1000 })).reason, REASONS.INVALID_FPS);
  assert.equal(createSession(baseConfig({ sampleRate: 0 })).reason, REASONS.INVALID_VALUE);
  assert.equal(createSession(baseConfig({ sampleRate: 48000.5 })).reason, REASONS.INVALID_VALUE);
  assert.equal(createSession(baseConfig({ channels: 0 })).reason, REASONS.INVALID_VALUE);
  assert.equal(createSession(baseConfig({ channels: 9 })).reason, REASONS.INVALID_VALUE);
  assert.equal(createSession(baseConfig({ countdownSec: -1 })).reason, REASONS.INVALID_VALUE);
  assert.equal(createSession(baseConfig({ countdownSec: Infinity })).reason, REASONS.INVALID_VALUE);
});

test('createSession: empty/blank script yields no sentences', () => {
  for (const script of ['', '   ', '\n\n', undefined, null]) {
    const res = createSession(baseConfig({ script }));
    assert.equal(res.ok, true);
    assert.deepEqual(res.state.script.sentences, []);
    assert.equal(res.state.script.currentSentenceIndex, 0);
  }
});

test('createSession: rejects invalid script object and sentence index', () => {
  assert.equal(createSession(baseConfig({ script: 123 })).reason, REASONS.INVALID_SCRIPT);
  assert.equal(createSession(baseConfig({ script: { text: 5 } })).reason, REASONS.INVALID_SCRIPT);
  assert.equal(
    createSession(baseConfig({ script: { text: 'a. b.', currentSentenceIndex: 2 } })).reason,
    REASONS.INVALID_SENTENCE_INDEX
  );
  assert.equal(
    createSession(baseConfig({ script: { text: 'a. b.', currentSentenceIndex: -1 } })).reason,
    REASONS.INVALID_SENTENCE_INDEX
  );
  assert.equal(
    createSession(baseConfig({ script: { text: '', currentSentenceIndex: 1 } })).reason,
    REASONS.INVALID_SENTENCE_INDEX
  );
});

test('createSession: script object sets initial sentence index', () => {
  const res = createSession(
    baseConfig({ script: { text: 'one. two. three.', currentSentenceIndex: 1 } })
  );
  assert.equal(res.ok, true);
  assert.equal(res.state.script.currentSentenceIndex, 1);
  assert.equal(getCurrentSentence(res.state), 'two.');
});

test('createSession: sentence parser handles newlines and mixed punctuation', () => {
  const res = createSession(
    baseConfig({ script: '첫 줄\n둘째 문장? 셋째 문장...\n\n마지막!' })
  );
  assert.equal(res.ok, true);
  assert.deepEqual(res.state.script.sentences, [
    '첫 줄',
    '둘째 문장?',
    '셋째 문장...',
    '마지막!',
  ]);
});

/* ------------------------------------------------------------------ */
/* Sentence navigation                                                */
/* ------------------------------------------------------------------ */

test('sentence navigation: next/prev and boundaries', () => {
  const s = makeIdle();
  const next1 = nextSentence(s);
  assert.equal(next1.ok, true);
  assert.equal(next1.changed, true);
  assert.equal(next1.state.script.currentSentenceIndex, 1);
  assert.equal(getCurrentSentence(next1.state), '두 번째 문장입니다!');

  const next2 = nextSentence(next1.state);
  assert.equal(next2.ok, true);
  assert.equal(next2.changed, false);
  assert.equal(next2.atEnd, true);
  assert.equal(next2.state.script.currentSentenceIndex, 1);

  const prev1 = prevSentence(next1.state);
  assert.equal(prev1.ok, true);
  assert.equal(prev1.changed, true);
  assert.equal(prev1.state.script.currentSentenceIndex, 0);

  const prev2 = prevSentence(prev1.state);
  assert.equal(prev2.changed, false);
  assert.equal(prev2.atStart, true);
});

test('sentence navigation: empty script is a safe no-op', () => {
  const s = makeIdle({ script: '' });
  const next = nextSentence(s);
  assert.equal(next.ok, true);
  assert.equal(next.changed, false);
  assert.equal(next.atEnd, true);
  const prev = prevSentence(s);
  assert.equal(prev.ok, true);
  assert.equal(prev.changed, false);
  assert.equal(prev.atStart, true);
  assert.equal(getCurrentSentence(s), null);
});

test('setSentenceIndex: valid, invalid and empty script', () => {
  const s = makeIdle();
  const set1 = setSentenceIndex(s, 1);
  assert.equal(set1.ok, true);
  assert.equal(set1.state.script.currentSentenceIndex, 1);
  assert.equal(setSentenceIndex(s, 2).reason, REASONS.INVALID_SENTENCE_INDEX);
  assert.equal(setSentenceIndex(s, -1).reason, REASONS.INVALID_SENTENCE_INDEX);
  assert.equal(setSentenceIndex(s, 0.5).reason, REASONS.INVALID_SENTENCE_INDEX);
  assert.equal(setSentenceIndex(s, '0').reason, REASONS.INVALID_SENTENCE_INDEX);
  const empty = makeIdle({ script: '' });
  assert.equal(setSentenceIndex(empty, 0).reason, REASONS.INVALID_SENTENCE_INDEX);
  assert.equal(setSentenceIndex(null, 0).reason, REASONS.INVALID_SESSION);
});

/* ------------------------------------------------------------------ */
/* State transitions: happy path                                      */
/* ------------------------------------------------------------------ */

test('transition: idle -> countdown -> recording -> ended', () => {
  const idle = makeIdle();
  assert.equal(idle.status, SESSION_STATUS.IDLE);

  const cd = startCountdown(idle, { atMs: 1000 });
  assert.equal(cd.ok, true);
  assert.equal(cd.event, 'countdown-started');
  assert.equal(cd.state.status, SESSION_STATUS.COUNTDOWN);
  assert.equal(cd.state.countdownStartedAtMs, 1000);
  assert.equal(cd.state.countdownEndsAtMs, 4000);

  const early = tick(cd.state, { atMs: 3999 });
  assert.equal(early.ok, true);
  assert.equal(early.transitioned, false);
  assert.equal(early.state.status, SESSION_STATUS.COUNTDOWN);
  assert.equal(early.remainingMs, 1);

  const rec = tick(cd.state, { atMs: 4000 });
  assert.equal(rec.ok, true);
  assert.equal(rec.transitioned, true);
  assert.equal(rec.event, 'recording-started');
  assert.equal(rec.state.status, SESSION_STATUS.RECORDING);
  assert.equal(rec.state.recordingStartedAtMs, 4000);

  const ended = endRecording(rec.state, { atMs: 6000 });
  assert.equal(ended.ok, true);
  assert.equal(ended.event, 'ended');
  assert.equal(ended.state.status, SESSION_STATUS.ENDED);
  assert.equal(ended.state.durationMs, 2000);
  assert.equal(ended.state.endedAtMs, 6000);
  assert.equal(ended.take.durationMs, 2000);
  assert.equal(ended.take.audioFrames, 96000);
});

test('transition: countdownSec=0 starts recording directly', () => {
  const idle = makeIdle({ countdownSec: 0 });
  const started = startCountdown(idle, { atMs: 500 });
  assert.equal(started.ok, true);
  assert.equal(started.event, 'recording-started');
  assert.equal(started.state.status, SESSION_STATUS.RECORDING);
  assert.equal(started.state.recordingStartedAtMs, 500);
});

test('transition: beginRecording succeeds only after countdown elapsed', () => {
  const idle = makeIdle();
  const cd = startCountdown(idle, { atMs: 1000 });
  const early = beginRecording(cd.state, { atMs: 2500 });
  assert.equal(early.ok, false);
  assert.equal(early.reason, REASONS.COUNTDOWN_NOT_ELAPSED);
  assert.equal(early.remainingMs, 1500);
  assert.equal(early.state, cd.state);

  const rec = beginRecording(cd.state, { atMs: 4000 });
  assert.equal(rec.ok, true);
  assert.equal(rec.state.status, SESSION_STATUS.RECORDING);
});

test('transition: pause and resume transitions', () => {
  const rec = toRecording();
  const paused = pauseRecording(rec, { atMs: 5000 });
  assert.equal(paused.ok, true);
  assert.equal(paused.event, 'paused');
  assert.equal(paused.state.status, SESSION_STATUS.PAUSED);
  assert.equal(paused.state.pauseCount, 1);
  assert.equal(paused.state.recordingElapsedMs, 1000);

  const resumed = resumeRecording(paused.state, { atMs: 8000 });
  assert.equal(resumed.ok, true);
  assert.equal(resumed.event, 'resumed');
  assert.equal(resumed.state.status, SESSION_STATUS.RECORDING);
  assert.equal(resumed.state.totalPausedMs, 3000);
  assert.equal(resumed.state.segmentStartedAtMs, 8000);
  assert.equal(resumed.state.pausedAtMs, null);
});

test('transition: pause/resume accumulate paused time and exclude it from duration', () => {
  const rec = toRecording(); // recording starts at 4000
  const p1 = pauseRecording(rec, { atMs: 5000 }); // +1000 recorded
  const r1 = resumeRecording(p1.state, { atMs: 7000 }); // paused 2000
  const p2 = pauseRecording(r1.state, { atMs: 9000 }); // +2000 recorded = 3000
  const r2 = resumeRecording(p2.state, { atMs: 11000 }); // paused 2000 => total 4000
  const ended = endRecording(r2.state, { atMs: 12000 }); // +1000 => 4000
  assert.equal(ended.ok, true);
  assert.equal(ended.state.durationMs, 4000);
  assert.equal(ended.state.totalPausedMs, 4000);
  assert.equal(ended.state.pauseCount, 2);
  assert.equal(ended.take.durationMs, 4000);
});

test('transition: end while paused excludes paused span', () => {
  const rec = toRecording(); // starts at 4000
  const paused = pauseRecording(rec, { atMs: 5500 }); // 1500 recorded
  const ended = endRecording(paused.state, { atMs: 9000 }); // paused for 3500
  assert.equal(ended.ok, true);
  assert.equal(ended.state.status, SESSION_STATUS.ENDED);
  assert.equal(ended.state.durationMs, 1500);
  assert.equal(ended.state.totalPausedMs, 3500);
});

test('transition: cancel during idle', () => {
  const idle = makeIdle();
  const cancelled = cancelSession(idle, { atMs: 100 });
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.state.status, SESSION_STATUS.CANCELLED);
  assert.equal(cancelled.state.cancelledAtMs, 100);
  assert.equal(cancelled.state.placement, null);
  assert.equal(cancelled.state.takes.length, 0);
});

test('transition: cancel during countdown produces no output', () => {
  const idle = makeIdle();
  const cd = startCountdown(idle, { atMs: 1000 });
  const cancelled = cancelSession(cd.state, { atMs: 2500 });
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.state.status, SESSION_STATUS.CANCELLED);
  assert.equal(cancelled.state.takes.length, 0);
  assert.equal(cancelled.state.placement, null);
  const output = resolveSessionOutput(cancelled.state);
  assert.equal(output.cancelled, true);
  assert.equal(output.hasOutput, false);
  assert.equal(output.clip, null);
});

test('transition: cancel during recording produces no take', () => {
  const rec = toRecording();
  const cancelled = cancelSession(rec, { atMs: 5500 });
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.state.status, SESSION_STATUS.CANCELLED);
  assert.equal(cancelled.state.takeCounter, 0);
  assert.equal(cancelled.state.takes.length, 0);
  assert.equal(cancelled.state.placement, null);
  assert.equal(resolveSessionOutput(cancelled.state).clip, null);
});

test('transition: cancel during pause produces no take', () => {
  const rec = toRecording();
  const paused = pauseRecording(rec, { atMs: 5000 });
  const cancelled = cancelSession(paused.state, { atMs: 5500 });
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.state.status, SESSION_STATUS.CANCELLED);
  assert.equal(cancelled.state.takes.length, 0);
});

test('transition: invalid transitions return errors with unchanged state', () => {
  const idle = makeIdle();
  assert.equal(pauseRecording(idle, { atMs: 100 }).reason, REASONS.INVALID_STATE);
  assert.equal(resumeRecording(idle, { atMs: 100 }).reason, REASONS.INVALID_STATE);
  assert.equal(beginRecording(idle, { atMs: 100 }).reason, REASONS.INVALID_STATE);
  assert.equal(endRecording(idle, { atMs: 100 }).reason, REASONS.INVALID_STATE);
  assert.equal(startRerecord(idle, { atMs: 100 }).reason, REASONS.INVALID_STATE);

  const cd = startCountdown(idle, { atMs: 1000 });
  assert.equal(startCountdown(cd.state, { atMs: 2000 }).reason, REASONS.INVALID_STATE);
  assert.equal(pauseRecording(cd.state, { atMs: 2000 }).reason, REASONS.INVALID_STATE);
  assert.equal(endRecording(cd.state, { atMs: 2000 }).reason, REASONS.INVALID_STATE);

  const rec = toRecording();
  assert.equal(startCountdown(rec, { atMs: 5000 }).reason, REASONS.INVALID_STATE);
  assert.equal(resumeRecording(rec, { atMs: 5000 }).reason, REASONS.INVALID_STATE);
  assert.equal(beginRecording(rec, { atMs: 5000 }).reason, REASONS.INVALID_STATE);

  const paused = pauseRecording(rec, { atMs: 5000 });
  assert.equal(pauseRecording(paused.state, { atMs: 5100 }).reason, REASONS.INVALID_STATE);
  assert.equal(beginRecording(paused.state, { atMs: 5100 }).reason, REASONS.INVALID_STATE);

  const ended = endRecording(rec, { atMs: 5000 });
  assert.equal(cancelSession(ended.state, { atMs: 5100 }).reason, REASONS.INVALID_STATE);
  assert.equal(pauseRecording(ended.state, { atMs: 5100 }).reason, REASONS.INVALID_STATE);

  const cancelled = cancelSession(rec, { atMs: 5000 });
  assert.equal(cancelSession(cancelled.state, { atMs: 5100 }).reason, REASONS.INVALID_STATE);
  assert.equal(startCountdown(cancelled.state, { atMs: 5100 }).reason, REASONS.INVALID_STATE);
  assert.equal(startRerecord(cancelled.state, { atMs: 5100 }).reason, REASONS.INVALID_STATE);
});

test('transition: invalid session and invalid time errors', () => {
  assert.equal(startCountdown(null, { atMs: 0 }).reason, REASONS.INVALID_SESSION);
  assert.equal(tick(null, { atMs: 0 }).reason, REASONS.INVALID_SESSION);
  assert.equal(beginRecording(null, { atMs: 0 }).reason, REASONS.INVALID_SESSION);
  assert.equal(pauseRecording(null, { atMs: 0 }).reason, REASONS.INVALID_SESSION);
  assert.equal(resumeRecording(null, { atMs: 0 }).reason, REASONS.INVALID_SESSION);
  assert.equal(endRecording(null, { atMs: 0 }).reason, REASONS.INVALID_SESSION);
  assert.equal(cancelSession(null, { atMs: 0 }).reason, REASONS.INVALID_SESSION);
  assert.equal(startRerecord(null, { atMs: 0 }).reason, REASONS.INVALID_SESSION);

  const idle = makeIdle();
  for (const atMs of [-1, NaN, Infinity, '100', undefined]) {
    assert.equal(startCountdown(idle, { atMs }).reason, REASONS.INVALID_TIME);
  }
});

test('transition: backwards time is rejected', () => {
  const idle = makeIdle();
  const cd = startCountdown(idle, { atMs: 1000 });
  const back = tick(cd.state, { atMs: 500 });
  assert.equal(back.ok, false);
  assert.equal(back.reason, REASONS.TIME_WENT_BACKWARDS);
  const rec = beginRecording(cd.state, { atMs: 4000 });
  const backEnd = endRecording(rec.state, { atMs: 3500 });
  assert.equal(backEnd.ok, false);
  assert.equal(backEnd.reason, REASONS.TIME_WENT_BACKWARDS);
});

test('tick: no-op for non-countdown states', () => {
  const idle = makeIdle();
  const t1 = tick(idle, { atMs: 100 });
  assert.equal(t1.ok, true);
  assert.equal(t1.transitioned, false);
  assert.equal(t1.state, idle);

  const rec = toRecording();
  const t2 = tick(rec, { atMs: 9999 });
  assert.equal(t2.ok, true);
  assert.equal(t2.transitioned, false);
  assert.equal(t2.state, rec);
});

/* ------------------------------------------------------------------ */
/* Countdown display and elapsed queries                              */
/* ------------------------------------------------------------------ */

test('countdown display: remaining ms/sec and label', () => {
  const idle = makeIdle();
  const cd = startCountdown(idle, { atMs: 1000 });
  const d0 = getCountdownDisplay(cd.state, { atMs: 1000 });
  assert.equal(d0.active, true);
  assert.equal(d0.remainingMs, 3000);
  assert.equal(d0.remainingSec, 3);
  assert.equal(d0.label, '3');

  const d1 = getCountdownDisplay(cd.state, { atMs: 3001 });
  assert.equal(d1.remainingMs, 999);
  assert.equal(d1.label, '1');

  const d2 = getCountdownDisplay(cd.state, { atMs: 4000 });
  assert.equal(d2.remainingMs, 0);
  assert.equal(d2.label, '0');
  assert.equal(getCountdownRemainingMs(cd.state, { atMs: 4000 }), 0);
  assert.equal(getCountdownRemainingMs(idle, { atMs: 0 }), 0);
});

test('elapsed query: recording, paused, ended, idle and invalid input', () => {
  const idle = makeIdle();
  assert.equal(getElapsedMs(idle, { atMs: 1000 }), 0);

  const rec = toRecording(); // starts at 4000
  assert.equal(getElapsedMs(rec, { atMs: 5500 }), 1500);
  assert.equal(getElapsedMs(rec, { atMs: 4000 }), 0);

  const paused = pauseRecording(rec, { atMs: 5500 });
  assert.equal(getElapsedMs(paused.state, { atMs: 9000 }), 1500);

  const resumed = resumeRecording(paused.state, { atMs: 9000 });
  assert.equal(getElapsedMs(resumed.state, { atMs: 10000 }), 2500);

  const ended = endRecording(resumed.state, { atMs: 10000 });
  assert.equal(getElapsedMs(ended.state, { atMs: 50000 }), 2500);

  assert.equal(getElapsedMs(rec, { atMs: NaN }), 0);
  assert.equal(getElapsedMs(null, { atMs: 1000 }), 0);
});

test('zero-second recording ends cleanly with zero duration and frames', () => {
  const rec = toRecording();
  const ended = endRecording(rec, { atMs: rec.recordingStartedAtMs });
  assert.equal(ended.ok, true);
  assert.equal(ended.state.durationMs, 0);
  assert.equal(ended.take.durationMs, 0);
  assert.equal(ended.take.audioFrames, 0);
  assert.equal(ended.take.startFrame, 30);
  assert.equal(ended.take.endFrame, 30);
  assert.equal(ended.placement.empty, true);
  assert.equal(ended.placement.durationFrames, 0);
  assert.equal(ended.placement.overlap, false);
  assert.equal(ended.placement.onNewTrack, false);
});

/* ------------------------------------------------------------------ */
/* Level classification                                               */
/* ------------------------------------------------------------------ */

test('levels: classify clip / warning / good / silence boundaries', () => {
  const res = classifyInputLevels([0, -0.5, -3, -10, -40, -40.1, -60]);
  assert.equal(res.ok, true);
  assert.deepEqual(
    res.samples.map((s) => s.category),
    [
      LEVEL_CATEGORIES.CLIP,
      LEVEL_CATEGORIES.WARNING,
      LEVEL_CATEGORIES.WARNING,
      LEVEL_CATEGORIES.GOOD,
      LEVEL_CATEGORIES.SILENCE,
      LEVEL_CATEGORIES.SILENCE,
      LEVEL_CATEGORIES.SILENCE,
    ]
  );
  assert.equal(res.samples[0].clipped, true);
  assert.equal(res.samples[1].warning, true);
  assert.equal(res.samples[4].silent, true);
});

test('levels: summary counts, peak and ratios', () => {
  const res = classifyInputLevels([-12, -6, -2, 0, -50, -12]);
  assert.equal(res.ok, true);
  const sum = res.summary;
  assert.equal(sum.totalSamples, 6);
  assert.equal(sum.validSamples, 6);
  assert.equal(sum.invalidSamples, 0);
  assert.equal(sum.goodCount, 3);
  assert.equal(sum.warningCount, 1);
  assert.equal(sum.clippedCount, 1);
  assert.equal(sum.silentCount, 1);
  assert.equal(sum.peakDb, 0);
  assert.equal(sum.minDb, -50);
  assert.equal(sum.maxDb, 0);
  assert.equal(sum.avgDb, -13.67);
  assert.equal(sum.flags.hasClipping, true);
  assert.equal(sum.flags.hasWarning, true);
  assert.equal(sum.flags.hasSilence, true);
  assert.equal(sum.flags.hasInvalid, false);
  assert.equal(sum.flags.isTooQuiet, false);
  assert.equal(sum.flags.isClipped, false);
  assert.equal(sum.ratios.clip, 0.1667);
  assert.equal(sum.ratios.good, 0.5);
});

test('levels: consecutive samples grouped into segments with stats', () => {
  const res = classifyInputLevels([-50, -50, -10, -8, -1, 0]);
  assert.equal(res.ok, true);
  assert.equal(res.segments.length, 4);
  assert.deepEqual(
    res.segments.map((seg) => [seg.category, seg.startIndex, seg.endIndex, seg.count]),
    [
      [LEVEL_CATEGORIES.SILENCE, 0, 1, 2],
      [LEVEL_CATEGORIES.GOOD, 2, 3, 2],
      [LEVEL_CATEGORIES.WARNING, 4, 4, 1],
      [LEVEL_CATEGORIES.CLIP, 5, 5, 1],
    ]
  );
  assert.equal(res.segments[0].minDb, -50);
  assert.equal(res.segments[0].maxDb, -50);
  assert.equal(res.segments[1].avgDb, -9);
  assert.equal(res.segments[2].minDb, -1);
  assert.equal(res.segments[3].maxDb, 0);
});

test('levels: segments include ms ranges when sampleIntervalMs provided', () => {
  const res = classifyInputLevels([-50, -50, -10, 0], { sampleIntervalMs: 50 });
  assert.equal(res.ok, true);
  assert.equal(res.summary.totalDurationMs, 200);
  assert.equal(res.segments[0].startMs, 0);
  assert.equal(res.segments[0].endMs, 100);
  assert.equal(res.segments[0].durationMs, 100);
  assert.equal(res.segments[2].startMs, 150);
  assert.equal(res.segments[2].endMs, 200);
});

test('levels: custom thresholds are honored', () => {
  const res = classifyInputLevels([-20, -10, -5], {
    clipDb: -5,
    warningDb: -10,
    silenceDb: -30,
  });
  assert.equal(res.ok, true);
  assert.deepEqual(res.thresholds, { clipDb: -5, warningDb: -10, silenceDb: -30 });
  assert.deepEqual(
    res.samples.map((s) => s.category),
    [LEVEL_CATEGORIES.GOOD, LEVEL_CATEGORIES.WARNING, LEVEL_CATEGORIES.CLIP]
  );
});

test('levels: empty input produces empty result', () => {
  const res = classifyInputLevels([]);
  assert.equal(res.ok, true);
  assert.deepEqual(res.samples, []);
  assert.deepEqual(res.segments, []);
  assert.equal(res.summary.totalSamples, 0);
  assert.equal(res.summary.peakDb, null);
  assert.equal(res.summary.avgDb, null);
  assert.equal(res.summary.flags.hasClipping, false);
  assert.equal(res.summary.flags.isTooQuiet, false);
  assert.equal(res.summary.flags.isClipped, false);
});

test('levels: all-silence and all-clip flags', () => {
  const quiet = classifyInputLevels([-60, -45, -Infinity]);
  assert.equal(quiet.ok, true);
  assert.equal(quiet.summary.flags.isTooQuiet, true);
  assert.equal(quiet.summary.flags.hasSilence, true);
  assert.equal(quiet.summary.silentCount, 3);

  const loud = classifyInputLevels([0, 3, Infinity]);
  assert.equal(loud.ok, true);
  assert.equal(loud.summary.flags.isClipped, true);
  assert.equal(loud.summary.clippedCount, 3);
  assert.equal(loud.summary.flags.hasClipping, true);
});

test('levels: invalid samples are isolated and do not crash stats', () => {
  const res = classifyInputLevels([-10, NaN, 'x', null, undefined, {}, -2]);
  assert.equal(res.ok, true);
  assert.equal(res.summary.invalidSamples, 5);
  assert.equal(res.summary.validSamples, 2);
  assert.equal(res.summary.flags.hasInvalid, true);
  assert.equal(res.summary.peakDb, -2);
  assert.equal(res.summary.minDb, -10);
  assert.equal(res.samples[1].category, LEVEL_CATEGORIES.INVALID);
  assert.equal(res.samples[1].peakDb, null);
  assert.equal(res.samples[1].valid, false);
  assert.equal(res.samples[2].category, LEVEL_CATEGORIES.INVALID);
});

test('levels: negative finite dB values are valid and classified normally', () => {
  const res = classifyInputLevels([-1, -100, -0.001]);
  assert.equal(res.ok, true);
  assert.equal(res.summary.validSamples, 3);
  assert.equal(res.samples[0].category, LEVEL_CATEGORIES.WARNING);
  assert.equal(res.samples[1].category, LEVEL_CATEGORIES.SILENCE);
  assert.equal(res.samples[2].category, LEVEL_CATEGORIES.WARNING);
  assert.equal(res.summary.minDb, -100);
});

test('levels: -Infinity is silence and +Infinity is clip', () => {
  const res = classifyInputLevels([-Infinity, Infinity]);
  assert.equal(res.ok, true);
  assert.equal(res.samples[0].category, LEVEL_CATEGORIES.SILENCE);
  assert.equal(res.samples[1].category, LEVEL_CATEGORIES.CLIP);
  assert.equal(res.summary.flags.hasSilence, true);
  assert.equal(res.summary.flags.hasClipping, true);
});

test('levels: rejects invalid input and thresholds', () => {
  assert.equal(classifyInputLevels(null).reason, REASONS.INVALID_LEVELS);
  assert.equal(classifyInputLevels('abc').reason, REASONS.INVALID_LEVELS);
  assert.equal(
    classifyInputLevels([], { clipDb: -10, warningDb: -3, silenceDb: -40 }).reason,
    REASONS.INVALID_THRESHOLDS
  );
  assert.equal(
    classifyInputLevels([], { clipDb: 0, warningDb: 1, silenceDb: -40 }).reason,
    REASONS.INVALID_THRESHOLDS
  );
  assert.equal(
    classifyInputLevels([], { clipDb: 0, warningDb: -3, silenceDb: NaN }).reason,
    REASONS.INVALID_THRESHOLDS
  );
  assert.equal(
    classifyInputLevels([], { sampleIntervalMs: 0 }).reason,
    REASONS.INVALID_VALUE
  );
  assert.equal(
    classifyInputLevels([], null).reason,
    REASONS.INVALID_THRESHOLDS
  );
});

test('levels: default thresholds are exported and stable', () => {
  assert.deepEqual(DEFAULT_LEVEL_THRESHOLDS, {
    clipDb: 0,
    warningDb: -3,
    silenceDb: -40,
  });
});

/* ------------------------------------------------------------------ */
/* Placement computation                                              */
/* ------------------------------------------------------------------ */

test('placement: no overlap stays on target track', () => {
  const res = computeClipPlacement({
    startFrame: 100,
    durationMs: 1000,
    fps: 30,
    targetTrackId: 'audio-1',
    existingClips: [
      { id: 'c1', trackId: 'audio-1', startFrame: 0, endFrame: 100 },
      { id: 'c2', trackId: 'audio-1', startFrame: 130, endFrame: 200 },
    ],
  });
  assert.equal(res.ok, true);
  const p = res.placement;
  assert.equal(p.onNewTrack, false);
  assert.equal(p.overlap, false);
  assert.equal(p.mode, PLACEMENT_MODES.TARGET_TRACK);
  assert.equal(p.trackId, 'audio-1');
  assert.equal(p.startFrame, 100);
  assert.equal(p.endFrame, 130);
  assert.equal(p.durationFrames, 30);
  assert.deepEqual(p.conflicts, []);
  assert.equal(p.clip.trackId, 'audio-1');
  assert.equal(p.clip.source, 'voiceover');
});

test('placement: touching edges do not overlap (half-open interval)', () => {
  const res = computeClipPlacement({
    startFrame: 100,
    durationMs: 1000,
    fps: 30,
    targetTrackId: 'audio-1',
    existingClips: [
      { id: 'before', trackId: 'audio-1', startFrame: 70, endFrame: 100 },
      { id: 'after', trackId: 'audio-1', startFrame: 130, endFrame: 200 },
    ],
  });
  assert.equal(res.ok, true);
  assert.equal(res.placement.overlap, false);
  assert.equal(res.placement.onNewTrack, false);
});

test('placement: overlap on target track moves to new track', () => {
  const res = computeClipPlacement({
    startFrame: 100,
    durationMs: 1000,
    fps: 30,
    targetTrackId: 'audio-1',
    existingClips: [
      { id: 'c1', trackId: 'audio-1', startFrame: 90, endFrame: 120 },
      { id: 'c2', trackId: 'audio-2', startFrame: 100, endFrame: 130 },
    ],
  });
  assert.equal(res.ok, true);
  const p = res.placement;
  assert.equal(p.overlap, true);
  assert.equal(p.onNewTrack, true);
  assert.equal(p.mode, PLACEMENT_MODES.NEW_TRACK);
  assert.equal(p.trackId, 'audio-1-vo-1');
  assert.equal(p.conflicts.length, 1);
  assert.equal(p.conflicts[0].id, 'c1');
  assert.equal(p.clip.trackId, 'audio-1-vo-1');
});

test('placement: new track id avoids used ids and honors explicit id', () => {
  const base = {
    startFrame: 100,
    durationMs: 1000,
    fps: 30,
    targetTrackId: 'audio-1',
    existingClips: [{ id: 'c1', trackId: 'audio-1', startFrame: 90, endFrame: 120 }],
  };
  const auto = computeClipPlacement({
    ...base,
    existingTrackIds: ['audio-1', 'audio-1-vo-1', 'audio-1-vo-2'],
  });
  assert.equal(auto.ok, true);
  assert.equal(auto.placement.trackId, 'audio-1-vo-3');

  const explicit = computeClipPlacement({ ...base, newTrackId: 'vo-extra' });
  assert.equal(explicit.ok, true);
  assert.equal(explicit.placement.trackId, 'vo-extra');

  const explicitUsed = computeClipPlacement({
    ...base,
    newTrackId: 'audio-2',
    existingTrackIds: ['audio-2'],
  });
  assert.equal(explicitUsed.placement.trackId, 'audio-1-vo-1');

  const explicitSame = computeClipPlacement({
    ...base,
    newTrackId: 'audio-1',
  });
  assert.equal(explicitSame.placement.trackId, 'audio-1-vo-1');
});

test('placement: zero-length recording produces zero-length clip without overlap', () => {
  const res = computeClipPlacement({
    startFrame: 100,
    durationMs: 0,
    fps: 30,
    targetTrackId: 'audio-1',
    existingClips: [{ id: 'c1', trackId: 'audio-1', startFrame: 90, endFrame: 120 }],
  });
  assert.equal(res.ok, true);
  assert.equal(res.placement.startFrame, 100);
  assert.equal(res.placement.endFrame, 100);
  assert.equal(res.placement.durationFrames, 0);
  assert.equal(res.placement.empty, true);
  assert.equal(res.placement.overlap, false);
  assert.equal(res.placement.onNewTrack, false);
});

test('placement: frames round from duration and fps', () => {
  const res = computeClipPlacement({
    startFrame: 0,
    durationMs: 1234,
    fps: 24,
    targetTrackId: 'audio-1',
  });
  assert.equal(res.ok, true);
  // 1.234s * 24 = 29.616 -> 30 frames
  assert.equal(res.placement.durationFrames, 30);
  assert.equal(res.placement.endFrame, 30);
});

test('placement: validates inputs', () => {
  const base = { startFrame: 0, durationMs: 1000, fps: 30, targetTrackId: 'a' };
  assert.equal(computeClipPlacement({ ...base, startFrame: -1 }).reason, REASONS.INVALID_VALUE);
  assert.equal(computeClipPlacement({ ...base, startFrame: 1.5 }).reason, REASONS.INVALID_VALUE);
  assert.equal(computeClipPlacement({ ...base, durationMs: -1 }).reason, REASONS.INVALID_VALUE);
  assert.equal(computeClipPlacement({ ...base, durationMs: NaN }).reason, REASONS.INVALID_VALUE);
  assert.equal(computeClipPlacement({ ...base, fps: 0 }).reason, REASONS.INVALID_FPS);
  assert.equal(computeClipPlacement({ ...base, targetTrackId: '' }).reason, REASONS.INVALID_TRACK);
  assert.equal(computeClipPlacement({ ...base, existingClips: null }).reason, REASONS.INVALID_CLIPS);
  assert.equal(
    computeClipPlacement({
      ...base,
      existingClips: [{ trackId: 'a', startFrame: 10, endFrame: 5 }],
    }).reason,
    REASONS.INVALID_CLIPS
  );
  assert.equal(
    computeClipPlacement({
      ...base,
      existingClips: [{ trackId: '', startFrame: 0, endFrame: 5 }],
    }).reason,
    REASONS.INVALID_CLIPS
  );
  assert.equal(
    computeClipPlacement({ ...base, existingTrackIds: 'x' }).reason,
    REASONS.INVALID_CLIPS
  );
});

test('endRecording: stores placement computed from recorded duration', () => {
  const s = toEnded(1000);
  assert.equal(s.placement.startFrame, 30);
  assert.equal(s.placement.endFrame, 60); // 30fps, 1s
  assert.equal(s.placement.trackId, 'audio-1');
  assert.equal(s.placement.onNewTrack, false);
  assert.equal(s.takes.length, 1);
  assert.equal(s.takes[0].index, 0);
  assert.equal(s.takes[0].status, TAKE_STATUS.ACTIVE);
  assert.equal(s.takes[0].audioFrames, 48000);
  assert.equal(s.takes[0].placement.clip.id, 'vo-vo-session-1-take-0');
});

test('endRecording: overlapping existing clip places take on new track', () => {
  const rec = toRecording();
  const ended = endRecording(rec, {
    atMs: rec.recordingStartedAtMs + 1000,
    existingClips: [
      { id: 'existing', trackId: 'audio-1', startFrame: 30, endFrame: 90 },
    ],
  });
  assert.equal(ended.ok, true);
  assert.equal(ended.placement.onNewTrack, true);
  assert.equal(ended.placement.trackId, 'audio-1-vo-1');
  assert.equal(ended.placement.conflicts.length, 1);
  assert.equal(ended.take.placement.trackId, 'audio-1-vo-1');
});

test('endRecording: invalid existing clips fail without mutating state', () => {
  const rec = toRecording();
  const ended = endRecording(rec, {
    atMs: rec.recordingStartedAtMs + 1000,
    existingClips: 'bad',
  });
  assert.equal(ended.ok, false);
  assert.equal(ended.reason, REASONS.INVALID_CLIPS);
  assert.equal(ended.state, rec);
});

/* ------------------------------------------------------------------ */
/* Takes, re-record, replacement                                      */
/* ------------------------------------------------------------------ */

test('re-record: previous take preserved and marked replaced after new take ends', () => {
  const s1 = toEnded(1000);
  assert.equal(s1.activeTakeIndex, 0);
  assert.equal(s1.takes[0].status, TAKE_STATUS.ACTIVE);

  const re = startRerecord(s1, { atMs: 10000 });
  assert.equal(re.ok, true);
  assert.equal(re.event, 'countdown-started');
  assert.equal(re.state.status, SESSION_STATUS.COUNTDOWN);
  assert.equal(re.state.pendingReplacesIndex, 0);
  assert.equal(re.state.takes.length, 1);
  assert.equal(re.state.takes[0].status, TAKE_STATUS.ACTIVE);
  assert.equal(re.state.placement.endFrame, 60); // previous placement still visible

  const rec2 = tick(re.state, { atMs: 13000 });
  assert.equal(rec2.state.status, SESSION_STATUS.RECORDING);
  const ended2 = endRecording(rec2.state, { atMs: 14000 });
  assert.equal(ended2.ok, true);
  const s2 = ended2.state;

  assert.equal(s2.takes.length, 2);
  assert.equal(s2.activeTakeIndex, 1);
  assert.equal(s2.pendingReplacesIndex, null);
  assert.equal(s2.takes[0].status, TAKE_STATUS.REPLACED);
  assert.equal(s2.takes[0].replacedByIndex, 1);
  assert.equal(s2.takes[0].replacedAtMs, 14000);
  assert.equal(s2.takes[1].status, TAKE_STATUS.ACTIVE);
  assert.equal(s2.takes[1].replacesIndex, 0);
  assert.equal(s2.takes[1].index, 1);
  assert.equal(s2.placement.endFrame, 60);
});

test('re-record: new take duration and placement replace active output', () => {
  const s1 = toEnded(1000);
  const re = startRerecord(s1, { atMs: 10000 });
  const rec2 = tick(re.state, { atMs: 13000 });
  const ended2 = endRecording(rec2.state, { atMs: 15000 }); // 2s => 60 frames
  const out = resolveSessionOutput(ended2.state);
  assert.equal(out.hasOutput, true);
  assert.equal(out.clip.startFrame, 30);
  assert.equal(out.clip.endFrame, 90);
  assert.equal(out.takes.length, 2);
  assert.equal(out.takes[0].status, TAKE_STATUS.REPLACED);
  assert.equal(out.takes[1].status, TAKE_STATUS.ACTIVE);
});

test('re-record: cancel mid-way keeps previous active take', () => {
  const s1 = toEnded(1000);
  const re = startRerecord(s1, { atMs: 10000 });
  const cancelled = cancelSession(re.state, { atMs: 11000 });
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.state.status, SESSION_STATUS.CANCELLED);
  assert.equal(cancelled.state.takes.length, 1);
  assert.equal(cancelled.state.takes[0].status, TAKE_STATUS.ACTIVE);
  assert.equal(cancelled.state.activeTakeIndex, 0);
  assert.equal(cancelled.state.placement.endFrame, 60);
  assert.equal(resolveSessionOutput(cancelled.state).clip.endFrame, 60);
});

test('re-record: countdownSec=0 goes straight to recording with replacement pending', () => {
  const s1 = toEnded(1000, { countdownSec: 0 });
  const re = startRerecord(s1, { atMs: 10000 });
  assert.equal(re.ok, true);
  assert.equal(re.event, 'recording-started');
  assert.equal(re.state.status, SESSION_STATUS.RECORDING);
  assert.equal(re.state.pendingReplacesIndex, 0);
});

test('re-record: third take replaces second and keeps full history', () => {
  const s1 = toEnded(1000);
  const r1 = startRerecord(s1, { atMs: 10000 });
  const rec1 = tick(r1.state, { atMs: 13000 });
  const s2 = endRecording(rec1.state, { atMs: 14000 }).state;
  const r2 = startRerecord(s2, { atMs: 20000 });
  const rec2 = tick(r2.state, { atMs: 23000 });
  const s3 = endRecording(rec2.state, { atMs: 24000 }).state;
  assert.equal(s3.takes.length, 3);
  assert.equal(s3.takes[0].status, TAKE_STATUS.REPLACED);
  assert.equal(s3.takes[1].status, TAKE_STATUS.REPLACED);
  assert.equal(s3.takes[1].replacedByIndex, 2);
  assert.equal(s3.takes[2].status, TAKE_STATUS.ACTIVE);
  assert.equal(s3.takes[2].replacesIndex, 1);
  assert.equal(s3.activeTakeIndex, 2);
});

test('resolveSessionOutput: idle/cancelled have no output, ended exposes clip', () => {
  const idle = makeIdle();
  const idleOut = resolveSessionOutput(idle);
  assert.equal(idleOut.ok, true);
  assert.equal(idleOut.hasOutput, false);
  assert.equal(idleOut.clip, null);

  const ended = toEnded(500);
  const endedOut = resolveSessionOutput(ended);
  assert.equal(endedOut.ok, true);
  assert.equal(endedOut.hasOutput, true);
  assert.equal(endedOut.clip.source, 'voiceover');
  assert.equal(endedOut.clip.startFrame, 30);
  assert.equal(endedOut.clip.endFrame, 45);
  assert.equal(resolveSessionOutput(null).ok, false);
  assert.equal(resolveSessionOutput(null).reason, REASONS.INVALID_SESSION);
});

/* ------------------------------------------------------------------ */
/* Immutability and JSON serializability                              */
/* ------------------------------------------------------------------ */

test('immutability: transitions never mutate the input state', () => {
  const idle = makeIdle();
  const idleSnapshot = JSON.stringify(idle);
  const cd = startCountdown(idle, { atMs: 1000 });
  assert.equal(JSON.stringify(idle), idleSnapshot);

  const cdSnapshot = JSON.stringify(cd.state);
  const rec = tick(cd.state, { atMs: 4000 });
  assert.equal(JSON.stringify(cd.state), cdSnapshot);

  const recSnapshot = JSON.stringify(rec.state);
  pauseRecording(rec.state, { atMs: 5000 });
  endRecording(rec.state, { atMs: 5000 });
  cancelSession(rec.state, { atMs: 5000 });
  assert.equal(JSON.stringify(rec.state), recSnapshot);

  const s1 = toEnded(1000);
  const s1Snapshot = JSON.stringify(s1);
  startRerecord(s1, { atMs: 10000 });
  assert.equal(JSON.stringify(s1), s1Snapshot);
});

test('immutability: sentence updates do not mutate original script', () => {
  const s = makeIdle();
  const next = nextSentence(s);
  assert.equal(s.script.currentSentenceIndex, 0);
  assert.equal(next.state.script.currentSentenceIndex, 1);
  const set = setSentenceIndex(next.state, 0);
  assert.equal(next.state.script.currentSentenceIndex, 1);
  assert.equal(set.state.script.currentSentenceIndex, 0);
});

test('state is JSON-serializable round-trip safe', () => {
  const ended = toEnded(1000);
  const roundTripped = JSON.parse(JSON.stringify(ended));
  assert.deepEqual(roundTripped, ended);
  const re = startRerecord(roundTripped, { atMs: 10000 });
  assert.equal(re.ok, true);
  assert.equal(re.state.status, SESSION_STATUS.COUNTDOWN);
});
