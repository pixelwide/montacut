import test from 'node:test';
import assert from 'node:assert/strict';
import * as FX from '../src/modules/effect-stack.mjs';
import {
  applyClipFadePatch,
  findCanonicalFadeLayer,
  getClipFadeState,
  resolveFadeHandleDrag,
  upsertClipFadeLayers,
} from '../src/modules/clip-fade-handles.mjs';

const clip = (effects = []) => ({
  clip_id: 'clp1',
  tl_range: {
    start: { num: 0, timebase: 30, rate_den: 1 },
    end: { num: 60, timebase: 30, rate_den: 1 },
  },
  transition_in: null,
  transition_out: null,
  effects,
});

test('fade handles: empty clip reads zero lengths and no layers', () => {
  const state = getClipFadeState(clip());
  assert.equal(state.fadeInSeconds, 0);
  assert.equal(state.fadeOutSeconds, 0);
  assert.equal(state.curve, 'linear');
  assert.equal(state.audioLayer, null);
  assert.equal(state.videoLayer, null);
  assert.equal(state.hasAudioFade, false);
  assert.equal(state.hasVideoFade, false);
});

test('fade handles: drag quantizes to clip frames and clamps fadeIn+fadeOut <= clip', () => {
  const c = clip();
  // 60 frames @30fps = 2s. Drag 1/4 of a 400px clip = 15 frames = 0.5s.
  const inDrag = resolveFadeHandleDrag({
    clip: c, side: 'in', initialInSeconds: 0, initialOutSeconds: 0,
    deltaPx: 100, clipWidthPx: 400, fps: { num: 30, den: 1 },
  });
  assert.equal(inDrag.fadeInSeconds, 0.5);
  assert.equal(inDrag.fadeOutSeconds, 0);

  // Out handle drags inward to the left (negative dx from right edge => startX-clientX positive).
  const outDrag = resolveFadeHandleDrag({
    clip: c, side: 'out', initialInSeconds: 0.5, initialOutSeconds: 0,
    deltaPx: 100, clipWidthPx: 400, fps: 30,
  });
  assert.equal(outDrag.fadeInSeconds, 0.5);
  assert.equal(outDrag.fadeOutSeconds, 0.5);

  // Outward drag clamps to remaining clip length (2s - 0.5s = 1.5s = 45f).
  const clamped = resolveFadeHandleDrag({
    clip: c, side: 'out', initialInSeconds: 0.5, initialOutSeconds: 0,
    deltaPx: 999, clipWidthPx: 400, fps: 30,
  });
  assert.equal(clamped.fadeOutSeconds, 1.5);
  assert.equal(clamped.fadeInSeconds + clamped.fadeOutSeconds, 2);

  // Dragging back past zero clamps to 0.
  const zero = resolveFadeHandleDrag({
    clip: c, side: 'in', initialInSeconds: 0.5, initialOutSeconds: 0,
    deltaPx: -999, clipWidthPx: 400, fps: 30,
  });
  assert.equal(zero.fadeInSeconds, 0);
  assert.throws(() => resolveFadeHandleDrag({ clip: c, side: 'x', deltaPx: 1, clipWidthPx: 10 }), RangeError);
});

test('fade handles: upsert creates canonical audio+video fade layers without touching legacy transition', () => {
  const c = clip();
  c.transition_in = { kind: 'fade_in', duration: { num: 10, timebase: 30, rate_den: 1 }, spans_adjacent_frames: 10, approved: true };
  const effects = upsertClipFadeLayers(c, { fadeInSeconds: 0.5, fadeOutSeconds: 0.25, curve: 'smooth' });
  assert.equal(effects.length, 2);
  const audio = findCanonicalFadeLayer(effects, 'audio');
  const video = findCanonicalFadeLayer(effects, 'video');
  assert.ok(audio && video);
  assert.equal(audio.type, 'fade');
  assert.equal(video.type, 'fade');
  assert.equal(Number(audio.params.fadeInSeconds), 0.5);
  assert.equal(Number(audio.params.fadeOutSeconds), 0.25);
  assert.equal(audio.params.curve, 'smooth');
  assert.deepEqual(video.params, audio.params);
  assert.equal(c.effects.length, 0, 'input clip not mutated');
  assert.equal(c.transition_in.spans_adjacent_frames, 10, 'legacy transition untouched');
});

test('fade handles: p85 nested fade layers are preserved in stack order; canonical first layer only edited', () => {
  const stack = [
    FX.createEffectLayer({ id: 'fx-fade-audio', kind: 'audio', type: 'fade', params: { fadeInSeconds: '0.25', fadeOutSeconds: '0.25', curve: 'linear' } }),
    FX.createEffectLayer({ id: 'fx-p85-nested-fade', kind: 'audio', type: 'fade', params: { fadeInSeconds: '0.1', fadeOutSeconds: '0.1', curve: 'smooth' } }),
    FX.createEffectLayer({ id: 'fx-color-1', kind: 'video', type: 'color', params: { brightness: '0.2' } }),
  ];
  const next = applyClipFadePatch(clip(stack), { fadeInSeconds: 0.75, fadeOutSeconds: 0.5 }, { kinds: ['audio', 'video'] });
  assert.equal(next.effects.length, 4);
  assert.equal(next.effects[0].id, 'fx-fade-audio');
  assert.equal(Number(next.effects[0].params.fadeInSeconds), 0.75);
  assert.equal(next.effects[1].id, 'fx-p85-nested-fade');
  assert.deepEqual(next.effects[1].params, { fadeInSeconds: '0.1', fadeOutSeconds: '0.1', curve: 'smooth' });
  assert.equal(next.effects[2].id, 'fx-color-1');
  assert.equal(next.effects[3].kind, 'video');
  assert.equal(next.effects[3].type, 'fade');
  assert.equal(Number(next.effects[3].params.fadeInSeconds), 0.75);
  assert.equal(stack[0].params.fadeInSeconds, '0.25', 'original stack unchanged');
});

test('fade handles: legacy alias params normalize to canonical keys', () => {
  const stack = [{
    id: 'fx-fade-audio', kind: 'audio', type: 'fade', enabled: true, bypass: false,
    params: { fade_in_seconds: '0.4', fadeOut: '0.2', fade_curve: 'smooth', custom: 'keep' },
  }];
  const next = upsertClipFadeLayers(clip(stack), { fadeInSeconds: 0.6 }, { kinds: ['audio'] });
  assert.deepEqual(next[0].params, {
    custom: 'keep',
    fadeInSeconds: '0.6',
    fadeOutSeconds: '0.2',
    curve: 'smooth',
  });
});

test('video fade filter plan mirrors engine for linear and smooth with clip context', () => {
  const linear = FX.createEffectLayer({
    id: 'fx-fade-video', kind: 'video', type: 'fade',
    params: { fadeInSeconds: 0.5, fadeOutSeconds: 0.25, curve: 'linear' },
  });
  const linearPlan = FX.effectStackVideoFilters([linear], { clipFrames: 60, fps: 30 });
  assert.deepEqual(linearPlan, [
    'fade=t=in:start_frame=0:nb_frames=15:color=black',
    'fade=t=out:start_frame=52:nb_frames=8:color=black',
  ]);

  const smooth = FX.createEffectLayer({
    id: 'fx-fade-video', kind: 'video', type: 'fade',
    params: { fadeInSeconds: 0.5, fadeOutSeconds: 0.25, curve: 'smooth' },
  });
  const smoothPlan = FX.effectStackVideoFilters([smooth], { clipFrames: 60, fps: 30 });
  assert.deepEqual(smoothPlan, [
    "geq=lum='16+(lum(X,Y)-16)*1*if(lt(N,15),sin(PI/2*N/15),1)*if(gte(N,52),sin(PI/2*(60-N)/8),1)':cb='128+(cb(X,Y)-128)*1*if(lt(N,15),sin(PI/2*N/15),1)*if(gte(N,52),sin(PI/2*(60-N)/8),1)':cr='128+(cr(X,Y)-128)*1*if(lt(N,15),sin(PI/2*N/15),1)*if(gte(N,52),sin(PI/2*(60-N)/8),1)'",
  ]);
});

test('video fade is an available video effect type; audio fade remains audio template', () => {
  assert.ok(FX.VIDEO_EFFECT_TYPES.includes('fade'));
  assert.ok(FX.AUDIO_EFFECT_TYPES.includes('fade'));
  assert.equal(FX.EFFECT_TEMPLATES.fade.kind, 'audio');
  const layer = FX.createEffectLayer({ kind: 'video', type: 'fade' }, []);
  assert.equal(layer.kind, 'video');
  assert.equal(layer.type, 'fade');
  assert.equal(layer.params.fadeInSeconds, 0.3);
});
