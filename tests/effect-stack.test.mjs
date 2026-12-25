import test from 'node:test';
import assert from 'node:assert/strict';
import * as FX from '../src/modules/effect-stack.mjs';

const clips = () => [
  { clip_id: 'c1', effects: [] },
  { clip_id: 'c2', effects: [] },
  { clip_id: 'c3', effects: [] },
];

test('effect stack: multi-layer add keeps order and original clip data untouched', () => {
  let stack = [];
  stack = FX.addEffectLayer(stack, FX.createEffectLayer({ type: 'color', params: { brightness: 0.2 } }));
  stack = FX.addEffectLayer(stack, FX.createEffectLayer({ type: 'gain', kind: 'audio', params: { gainDb: -6 } }));
  stack = FX.addEffectLayer(stack, FX.createEffectLayer({ type: 'style', params: { style: '필름', strength: 0.5 } }));
  assert.deepEqual(stack.map((l) => `${l.kind}:${l.type}`), ['video:color', 'audio:gain', 'video:style']);
  assert.equal(new Set(stack.map((l) => l.id)).size, 3);

  const before = structuredClone(stack);
  const moved = FX.moveEffectLayer(stack, stack[2].id, 0);
  assert.deepEqual(moved.map((l) => l.type), ['style', 'color', 'gain']);
  assert.deepEqual(stack, before, 'input stack is not mutated');

  const off = FX.setEffectLayerEnabled(stack, stack[0].id, false);
  assert.equal(off[0].enabled, false);
  assert.equal(FX.effectiveEffectLayers(off).length, 2);
  const params = FX.setEffectLayerParams(stack, stack[0].id, { brightness: 0.4 });
  assert.equal(params[0].params.brightness, 0.4);
  assert.equal(params[0].params.contrast, 0.1, 'existing params preserved');

  const removed = FX.removeEffectLayer(stack, stack[1].id);
  assert.deepEqual(removed.map((l) => l.type), ['color', 'style']);
});

test('effect stack: copy/paste and apply-to-all/selected use fresh ids', () => {
  const list = clips();
  const stack = [
    FX.createEffectLayer({ id: 'fx-color-1', type: 'color', params: { brightness: 0.25 } }),
    FX.createEffectLayer({ id: 'fx-gain-1', type: 'gain', kind: 'audio', params: { gainDb: -3 } }),
  ];
  list[0].effects = stack;
  const all = FX.applyEffectStackToClips(list, { sourceClipId: 'c1', mode: 'append' });
  assert.deepEqual(all.appliedClipIds.sort(), ['c1', 'c2', 'c3']);
  assert.equal(all.clips[0].effects.length, 2, 'source not duplicated onto itself');
  assert.equal(all.clips[1].effects.length, 2);
  assert.equal(all.clips[2].effects.length, 2);
  assert.notEqual(all.clips[1].effects[0].id, 'fx-color-1');
  assert.equal(all.clips[1].effects[0].type, 'color');

  // Applying twice keeps both layers (multi-apply), then removing by type clears all.
  const twice = FX.applyEffectStackToClips(all.clips, { sourceClipId: 'c1', mode: 'append' });
  assert.equal(twice.clips[1].effects.length, 4);
  const removed = FX.removeEffectFromClips(twice.clips, { effectType: 'color' });
  assert.ok(removed.clips.every((c) => c.effects.every((l) => l.type !== 'color')));

  const selected = FX.applyEffectStackToClips(list, { sourceClipId: 'c1', targetClipIds: ['c2'], mode: 'append' });
  assert.deepEqual(selected.appliedClipIds, ['c2']);
  assert.equal(selected.clips[2].effects.length, 0);

  const clipboard = FX.copyEffectStack(stack);
  const pasted = FX.pasteEffectStackToClips(clips(), { clipboard, targetClipIds: ['c3'], mode: 'append' });
  assert.equal(pasted.clips[2].effects.length, 2);
  assert.equal(clipboard.length, 2);
  const replaced = FX.pasteEffectStackToClips(list, { clipboard, targetClipIds: ['c1'], mode: 'replace' });
  assert.equal(replaced.clips[0].effects.length, 2);

  const cleared = FX.clearEffectsFromClips(pasted.clips, { clipIds: [] });
  assert.ok(cleared.clips.every((c) => c.effects.length === 0));
});

test('effect stack: video/audio filter plans are deterministic and ordered', () => {
  const stack = [
    FX.createEffectLayer({ id: 'fx-color-1', type: 'color', params: { brightness: 0.25, contrast: 0, saturation: 0.2 } }),
    FX.createEffectLayer({ id: 'fx-style-1', type: 'style', params: { style: '필름', strength: 0.5 } }),
    FX.createEffectLayer({ id: 'fx-text-1', type: 'text', params: { text: '효과 스택' } }),
    FX.createEffectLayer({ id: 'fx-gain-1', type: 'gain', kind: 'audio', params: { gainDb: '-6' } }),
    FX.createEffectLayer({ id: 'fx-gate-1', type: 'noiseGate', kind: 'audio', params: { thresholdDb: '-40', ratio: '2' } }),
    FX.createEffectLayer({ id: 'fx-off', type: 'gain', kind: 'audio', params: { gainDb: '6' }, enabled: false }),
  ];
  const video = FX.effectStackVideoFilters(stack);
  assert.ok(video.some((f) => f.startsWith('eq=brightness=0.250:contrast=1.000:saturation=1.200')));
  assert.ok(video.some((f) => f.includes('noise=alls=9')));
  const audio = FX.effectStackAudioFilters(stack);
  assert.ok(audio.includes('volume=-6.000dB'));
  assert.ok(audio.some((f) => f.startsWith('agate=')));
  assert.ok(!audio.includes('volume=6.000dB'));
  assert.deepEqual(FX.effectStackVideoFilters(structuredClone(stack)), video);
  assert.deepEqual(FX.effectStackAudioFilters(structuredClone(stack)), audio);
  assert.match(FX.effectStackCssFilter(stack), /brightness\(1\.250\)/);
  const summary = FX.stackSummary(stack);
  assert.equal(summary.count, 6);
  assert.equal(summary.active, 5);
  assert.equal(summary.video, 3);
  assert.equal(summary.audio, 3);
});

test('effect stack: invalid inputs are rejected with stable error codes', () => {
  assert.throws(() => FX.normalizeEffectStack('bad'), /Effect stack must be an array/);
  assert.throws(() => FX.normalizeEffectStack([{ id: 'a', type: 'color' }, { id: 'a', type: 'gain' }]), (e) => e.code === 'DUPLICATE_ID');
  assert.throws(() => FX.removeEffectLayer([], 'missing'), (e) => e.code === 'NOT_FOUND');
  assert.throws(() => FX.applyEffectStackToClips(clips(), { sourceClipId: 'nope' }), (e) => e.code === 'UNKNOWN_CLIP');
  assert.throws(() => FX.pasteEffectStackToClips(clips(), { clipboard: [] }), (e) => e.code === 'EMPTY_CLIPBOARD');
  assert.throws(() => FX.removeEffectFromClips(clips(), {}), (e) => e.code === 'INVALID_FILTER');
});

test('audio editing effects: fade curve, volume keyframes, EQ, noise reduction, reverb, dynamics, pitch/speed', () => {
  const stack = [
    FX.createEffectLayer({ id: 'fx-fade', type: 'fade', params: { fadeInSeconds: 0.5, fadeOutSeconds: 0.25, curve: 'smooth' } }),
    FX.createEffectLayer({ id: 'fx-vol', type: 'volumeKeyframes', params: { keyframes: [{ timeMs: 0, db: 0 }, { timeMs: 1000, db: -12 }] } }),
    FX.createEffectLayer({ id: 'fx-eq', type: 'eq', params: { lowDb: 6, highDb: -3, lowFreqHz: 100, highFreqHz: 9000 } }),
    FX.createEffectLayer({ id: 'fx-nr', type: 'noiseReduction', params: { strength: 0.75 } }),
    FX.createEffectLayer({ id: 'fx-rev', type: 'reverb', params: { delayMs: 180, decay: 0.35 } }),
    FX.createEffectLayer({ id: 'fx-comp', type: 'compressor', params: { thresholdDb: -20, ratio: 4 } }),
    FX.createEffectLayer({ id: 'fx-lim', type: 'limiter', params: { limitDb: -2 } }),
    FX.createEffectLayer({ id: 'fx-pitch', type: 'pitchSpeed', params: { speed: 1.5, pitchSemitones: 2, preservePitch: true } }),
  ];
  const audio = FX.effectStackAudioFilters(stack);
  assert.ok(audio.includes('afade=t=in:st=0:d=0.500:curve=qsin'));
  assert.ok(audio.some((f) => f.startsWith("volume='pow(10,0.05*(")));
  assert.ok(audio.includes('bass=g=6.000:f=100'));
  assert.ok(audio.includes('treble=g=-3.000:f=9000'));
  assert.ok(audio.some((f) => f.startsWith('afftdn=nr=')));
  assert.ok(audio.includes('aecho=1.0:1.0:180.000:0.350'));
  assert.ok(audio.some((f) => f.startsWith('acompressor=')));
  assert.ok(audio.some((f) => f.startsWith('alimiter=')));
  assert.ok(audio.some((f) => f.startsWith('asetrate=48000*')));
  assert.ok(audio.some((f) => f.startsWith('atempo=')));

  // Speed-only with pitch preserve uses atempo only (no asetrate).
  const speedOnly = FX.effectStackAudioFilters([
    FX.createEffectLayer({ id: 'fx-speed', type: 'pitchSpeed', params: { speed: 1.25, pitchSemitones: 0, preservePitch: true } }),
  ]);
  assert.deepEqual(speedOnly, ['atempo=1.250']);

  // Pitch-only 12 semitones doubles rate and halves tempo back to original duration.
  const pitchOnly = FX.effectStackAudioFilters([
    FX.createEffectLayer({ id: 'fx-pitch12', type: 'pitchSpeed', params: { speed: 1, pitchSemitones: 12, preservePitch: true } }),
  ]);
  assert.ok(pitchOnly.includes('asetrate=48000*2.000000'));
  assert.ok(pitchOnly.includes('atempo=0.500'));

  // Volume keyframe interpolation (linear + smooth, hold outside range).
  const kfs = [{ timeMs: 0, db: 0, easing: 'linear' }, { timeMs: 1000, db: -12, easing: 'linear' }];
  assert.equal(FX.sampleVolumeKeyframesDb(kfs, 0), 0);
  assert.equal(FX.sampleVolumeKeyframesDb(kfs, 500), -6);
  assert.equal(FX.sampleVolumeKeyframesDb(kfs, 1000), -12);
  assert.equal(FX.sampleVolumeKeyframesDb(kfs, 1500), -12);
  const smooth = [{ timeMs: 0, db: 0, easing: 'smooth' }, { timeMs: 1000, db: -12, easing: 'smooth' }];
  assert.ok(FX.sampleVolumeKeyframesDb(smooth, 500) < -5.9 && FX.sampleVolumeKeyframesDb(smooth, 500) > -6.1);

  // New priority templates exist and default to audio kind.
  for (const type of ['fade', 'volumeKeyframes', 'eq', 'noiseReduction', 'reverb', 'compressor', 'limiter', 'pitchSpeed']) {
    assert.ok(FX.AUDIO_EFFECT_TYPES.includes(type), `missing audio effect type ${type}`);
    assert.equal(FX.EFFECT_TEMPLATES[type].kind, 'audio');
  }
});

test('stereo pan maps each input channel to its output', () => {
  const pan = FX.createEffectLayer({ type: 'pan', params: { pan: 0 } });
  assert.deepEqual(FX.effectStackAudioFilters([pan]), ['pan=stereo|c0=0.707*c0|c1=0.707*c1']);
});

test('pitch uses the sequence sample rate', () => {
  const pitch = FX.createEffectLayer({
    type: 'pitchSpeed', params: { speed: 1, pitchSemitones: 12, preservePitch: true },
  });
  assert.deepEqual(FX.effectStackAudioFilters([pitch], 44100),
    ['asetrate=44100*2.000000', 'aresample=44100', 'atempo=0.500']);
  assert.deepEqual(FX.effectStackAudioFilters([pitch], 0), FX.effectStackAudioFilters([pitch]));
});
