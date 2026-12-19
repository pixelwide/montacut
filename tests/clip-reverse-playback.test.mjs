import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REVERSE_PLAYBACK_AUDIO_MODES,
  normalizeReverseClipSettings,
  decideReverseAudio,
  buildReverseClipPlan,
  toggleReversePlayback,
  mapReverseTimelineToSource,
  evaluateReversePlayback,
  serializeReversePlaybackState,
  deserializeReversePlaybackState,
} from '../src/modules/clip-reverse-playback.mjs';

const base = { startMs: 0, endMs: 1000, frameRate: 30 };
const fiveFrames = { startMs: 0, endMs: (5 * 1000) / 30, frameRate: 30 };

const framesAt = (plan, stepMs = 1000 / plan.frameRate) =>
  Array.from({ length: plan.outputFrameCount }, (_, i) =>
    mapReverseTimelineToSource(plan, plan.timelineStartMs + i * stepMs).sourceFrame,
  );

test('audio mode list is frozen and canonical defaults apply', () => {
  assert.deepEqual(REVERSE_PLAYBACK_AUDIO_MODES, ['mute', 'reverse']);
  assert.ok(Object.isFrozen(REVERSE_PLAYBACK_AUDIO_MODES));
  assert.deepEqual(normalizeReverseClipSettings(base), {
    startMs: 0,
    endMs: 1000,
    speed: 1,
    frameRate: 30,
    audio: 'mute',
    reversed: false,
    timelineStartMs: 0,
  });
});

test('normalize rejects malformed input (empty range, bad speed/audio/keys)', () => {
  const bad = [
    null,
    [],
    { ...base, startMs: -1 },
    { ...base, endMs: 0 },
    { ...base, endMs: -5 },
    { ...base, startMs: 100, endMs: 100 },
    { ...base, startMs: 200, endMs: 100 },
    { ...base, speed: 0 },
    { ...base, speed: -1 },
    { ...base, speed: NaN },
    { ...base, speed: Infinity },
    { ...base, frameRate: 0 },
    { ...base, frameRate: -30 },
    { ...base, audio: 'forward' },
    { ...base, reversed: 'yes' },
    { ...base, timelineStartMs: -1 },
    { ...base, extra: true },
  ];
  for (const input of bad) {
    assert.throws(() => normalizeReverseClipSettings(input), undefined, JSON.stringify(input));
  }
  // Range smaller than one frame after frame snapping is also rejected.
  assert.throws(
    () => buildReverseClipPlan({ startMs: 10, endMs: 15, frameRate: 30 }),
    RangeError,
  );
});

test('forward plan maps timeline positions to ascending source frames', () => {
  const plan = buildReverseClipPlan(base);
  assert.equal(plan.type, 'reverse-clip-plan');
  assert.equal(plan.reversed, false);
  assert.equal(plan.sourceFrameCount, 30);
  assert.equal(plan.outputFrameCount, 30);
  assert.equal(plan.durationMs, 1000);
  assert.equal(plan.indicator, null);
  assert.equal(plan.excludeFromSoundAlignment, false);
  assert.deepEqual(framesAt(plan), Array.from({ length: 30 }, (_, i) => i));
  const first = mapReverseTimelineToSource(plan, 0);
  assert.equal(first.direction, 'forward');
  assert.equal(first.audio.mode, 'original');
  assert.equal(first.audio.gain, 1);
});

test('reverse toggle reverses source mapping and boundaries at speed 1', () => {
  const forward = buildReverseClipPlan(base);
  const reversedSettings = toggleReversePlayback(base);
  assert.equal(reversedSettings.reversed, true);
  assert.equal(reversedSettings.startMs, base.startMs);
  assert.equal(reversedSettings.endMs, base.endMs);
  const plan = buildReverseClipPlan(reversedSettings);
  assert.equal(plan.reversed, true);
  assert.equal(plan.outputFrameCount, forward.outputFrameCount);
  assert.equal(plan.durationMs, forward.durationMs);
  assert.deepEqual(framesAt(plan), Array.from({ length: 30 }, (_, i) => 29 - i));
  assert.equal(mapReverseTimelineToSource(plan, 0).sourceFrame, 29);
  assert.equal(mapReverseTimelineToSource(plan, 0).direction, 'reverse');
  const last = mapReverseTimelineToSource(plan, plan.durationMs - 1000 / 30);
  assert.equal(last.outputFrame, 29);
  assert.equal(last.sourceFrame, 0);
  assert.equal(last.sourceTimeMs, 0);
  assert.deepEqual(plan.indicator, { icon: 'reverse', labelKey: 'clip.reverse' });
});

test('reverse combines with speed > 1 (skips frames, halves duration)', () => {
  const plan = buildReverseClipPlan({ ...base, reversed: true, speed: 2 });
  assert.equal(plan.outputFrameCount, 15);
  assert.equal(plan.durationMs, 500);
  assert.deepEqual(framesAt(plan), Array.from({ length: 15 }, (_, i) => 29 - i * 2));
  const frames = framesAt(plan);
  assert.ok(frames.every((frame) => frame >= 0 && frame < 30));
});

test('reverse combines with speed < 1 (duplicates frames, doubles duration)', () => {
  const plan = buildReverseClipPlan({ ...base, reversed: true, speed: 0.5 });
  assert.equal(plan.outputFrameCount, 60);
  assert.equal(plan.durationMs, 2000);
  assert.equal(mapReverseTimelineToSource(plan, 0).sourceFrame, 29);
  assert.equal(mapReverseTimelineToSource(plan, 1000 / 30).sourceFrame, 29);
  assert.equal(mapReverseTimelineToSource(plan, 2000 / 30).sourceFrame, 28);
  assert.equal(mapReverseTimelineToSource(plan, plan.durationMs - 1).sourceFrame, 0);
});

test('single-frame reverse clip keeps a valid boundary frame', () => {
  const plan = buildReverseClipPlan({ startMs: 0, endMs: 20, frameRate: 30, reversed: true });
  assert.equal(plan.sourceFrameCount, 1);
  assert.equal(plan.outputFrameCount, 1);
  const point = mapReverseTimelineToSource(plan, 0);
  assert.equal(point.sourceFrame, 0);
  assert.equal(point.outputFrame, 0);
});

test('non-divisible speed keeps all reverse frames inside source bounds', () => {
  const plan = buildReverseClipPlan({ ...fiveFrames, reversed: true, speed: 2 });
  assert.equal(plan.outputFrameCount, 3);
  assert.deepEqual(framesAt(plan), [4, 2, 0]);
  for (let i = 0; i < plan.outputFrameCount; i += 1) {
    const point = mapReverseTimelineToSource(plan, plan.timelineStartMs + (i * 1000) / plan.frameRate);
    assert.ok(point.sourceFrame >= plan.startFrame && point.sourceFrame < plan.endFrame);
  }
});

test('timeline positions outside the clip are rejected', () => {
  const plan = buildReverseClipPlan({ ...base, reversed: true, timelineStartMs: 5000 });
  assert.equal(mapReverseTimelineToSource(plan, 5000).sourceFrame, 29);
  assert.equal(mapReverseTimelineToSource(plan, 5999).sourceFrame, 0);
  for (const bad of [4999.999, 6000, 7000, NaN, Infinity, '5000']) {
    assert.throws(() => mapReverseTimelineToSource(plan, bad), undefined, String(bad));
  }
  assert.throws(() => mapReverseTimelineToSource(null, 0), TypeError);
});

test('audio decision: reverse+mute, reverse+reverse, forward, and no-audio', () => {
  assert.deepEqual(decideReverseAudio({ reversed: true, audio: 'mute' }), {
    mode: 'mute',
    gain: 0,
    reversed: false,
    excludeFromSoundAlignment: true,
    reason: 'reverse-audio-muted',
  });
  assert.deepEqual(decideReverseAudio({ reversed: true, audio: 'reverse' }), {
    mode: 'reverse',
    gain: 1,
    reversed: true,
    excludeFromSoundAlignment: true,
    reason: 'reverse-audio-reversed',
  });
  assert.deepEqual(decideReverseAudio({ reversed: false, audio: 'reverse' }), {
    mode: 'original',
    gain: 1,
    reversed: false,
    excludeFromSoundAlignment: false,
    reason: 'not-reversed',
  });
  assert.deepEqual(decideReverseAudio({ reversed: true, audio: 'reverse', hasAudio: false }), {
    mode: 'mute',
    gain: 0,
    reversed: false,
    excludeFromSoundAlignment: true,
    reason: 'no-audio',
  });
  assert.throws(() => decideReverseAudio({ reversed: true, audio: 'boost' }), RangeError);
  assert.throws(() => decideReverseAudio({ reversed: 'yes' }), TypeError);
  assert.throws(() => decideReverseAudio({ reversed: true, nope: 1 }), TypeError);
});

test('reverse plan exposes audio decision and sound-alignment exclusion', () => {
  const muted = buildReverseClipPlan({ ...base, reversed: true, audio: 'mute' });
  assert.equal(muted.audio.mode, 'mute');
  assert.equal(muted.audio.gain, 0);
  assert.equal(muted.excludeFromSoundAlignment, true);
  const reversedAudio = buildReverseClipPlan({ ...base, reversed: true, audio: 'reverse' });
  assert.equal(reversedAudio.audio.mode, 'reverse');
  assert.equal(reversedAudio.audio.reversed, true);
  assert.equal(reversedAudio.audio.gain, 1);
  assert.equal(reversedAudio.excludeFromSoundAlignment, true);
  const point = mapReverseTimelineToSource(reversedAudio, 0);
  assert.equal(point.audio.reversed, true);
  assert.equal(point.audio.excludeFromSoundAlignment, true);
});

test('repeated toggling restores original range and settings exactly', () => {
  const original = {
    startMs: 250,
    endMs: 1750,
    speed: 1.5,
    frameRate: 24,
    audio: 'reverse',
    timelineStartMs: 3000,
  };
  const normalized = normalizeReverseClipSettings(original);
  const once = toggleReversePlayback(original);
  assert.equal(once.reversed, true);
  assert.deepEqual({ ...once, reversed: false }, normalized);
  const twice = toggleReversePlayback(once);
  assert.deepEqual(twice, normalized);
  assert.equal(twice.reversed, false);
  // Odd toggles with overrides still never alter the source range.
  const odd = toggleReversePlayback(original, { audio: 'mute', speed: 2 });
  assert.equal(odd.reversed, true);
  assert.equal(odd.startMs, original.startMs);
  assert.equal(odd.endMs, original.endMs);
  assert.equal(odd.audio, 'mute');
  assert.equal(odd.speed, 2);
  // Input object is not mutated.
  assert.equal('reversed' in original, false);
  assert.throws(() => toggleReversePlayback(original, { startMs: 0 }), TypeError);
});

test('evaluateReversePlayback returns one-call bundle for UI/API/recipe', () => {
  const result = evaluateReversePlayback({ ...base, reversed: true, audio: 'reverse' });
  assert.equal(result.settings.reversed, true);
  assert.equal(result.plan.reversed, true);
  assert.equal(result.audio.mode, 'reverse');
  assert.equal(result.excludeFromSoundAlignment, true);
  assert.deepEqual(result.indicator, { icon: 'reverse', labelKey: 'clip.reverse' });
});

test('state serialization round-trips and rejects bad payloads', () => {
  const state = {
    startMs: 250,
    endMs: 1750,
    speed: 1.5,
    frameRate: 24,
    audio: 'reverse',
    reversed: true,
    timelineStartMs: 3000,
  };
  const json = serializeReversePlaybackState(state);
  assert.equal(JSON.parse(json).version, 1);
  assert.deepEqual(deserializeReversePlaybackState(json), normalizeReverseClipSettings(state));
  assert.throws(() => deserializeReversePlaybackState(42), TypeError);
  assert.throws(() => deserializeReversePlaybackState('{bad'), SyntaxError);
  assert.throws(() => deserializeReversePlaybackState('[]'), TypeError);
  assert.throws(
    () => deserializeReversePlaybackState(JSON.stringify({ version: 2, ...base })),
    RangeError,
  );
  const tampered = JSON.parse(json);
  tampered.speed = -1;
  assert.throws(() => deserializeReversePlaybackState(JSON.stringify(tampered)), RangeError);
});
