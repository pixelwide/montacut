import test from 'node:test';
import assert from 'node:assert/strict';
import {
  alignEvenDown,
  alignEvenNearest,
  fitWithinCaps,
  resolveGeometry,
} from '../../src/modules/monta-prep-exportpreset/scripts/export/preset-geometry.mjs';

const timeline = {
  width: 3840,
  height: 2160,
  fps: 60,
  durationSec: 30,
  audioSampleRate: 48000,
  channels: 2,
  colorSpace: 'bt709',
  isHdr: false,
};

const policy = { allowUpscale: false, minBitrate: 0, sizeHeadroomRatio: 0.1 };

const basePreset = {
  maxWidth: 1920,
  maxHeight: 1080,
  maxFps: 30,
};

test('짝수 정렬 유틸: 내림과 최근접 모두 짝수를 반환한다', () => {
  assert.equal(alignEvenDown(1919), 1918);
  assert.equal(alignEvenDown(1920), 1920);
  assert.equal(alignEvenDown(1), 2);
  assert.equal(alignEvenNearest(1919), 1920);
  assert.equal(alignEvenNearest(1917), 1918);
  assert.equal(alignEvenNearest(3), 4);
});

test('fitWithinCaps: 4K를 1080p 상한에 맞추면 1920x1080을 제안한다', () => {
  const fit = fitWithinCaps(3840, 2160, 1920, 1080);
  assert.equal(fit.width, 1920);
  assert.equal(fit.height, 1080);
  assert.equal(fit.evenAligned, true);
});

test('fitWithinCaps: 세로 영상은 비율을 유지하며 짝수로 내림 정렬된다', () => {
  const fit = fitWithinCaps(1080, 1920, 1080, 1080);
  assert.equal(fit.height, 1080);
  assert.equal(fit.width % 2, 0);
  assert.ok(fit.width <= 1080);
  assert.ok(fit.width < 1080);
  assert.equal(fit.height % 2, 0);
});

test('resolveGeometry: 상한 초과 시 다운스케일 제안과 fps 제한을 계산한다', () => {
  const geometry = resolveGeometry({ timeline, preset: basePreset, policy });
  assert.equal(geometry.capExceeded, true);
  assert.equal(geometry.suggestedWidth, 1920);
  assert.equal(geometry.suggestedHeight, 1080);
  assert.equal(geometry.width, 1920);
  assert.equal(geometry.height, 1080);
  assert.equal(geometry.fpsCapExceeded, true);
  assert.equal(geometry.suggestedFps, 30);
  assert.equal(geometry.fps, 30);
  assert.equal(geometry.downscaled, true);
  assert.equal(geometry.upscaled, false);
});

test('resolveGeometry: 상한 이내면 원본 치수를 유지한다', () => {
  const small = { ...timeline, width: 1280, height: 720, fps: 30 };
  const geometry = resolveGeometry({ timeline: small, preset: basePreset, policy });
  assert.equal(geometry.capExceeded, false);
  assert.equal(geometry.width, 1280);
  assert.equal(geometry.height, 720);
  assert.equal(geometry.fpsCapExceeded, false);
  assert.equal(geometry.downscaled, false);
});

test('resolveGeometry: 목표 해상도가 더 크면 업스케일 필요로 표시한다', () => {
  const small = { ...timeline, width: 1280, height: 720, fps: 30 };
  const preset = {
    maxWidth: 1920,
    maxHeight: 1080,
    maxFps: 30,
    targetWidth: 1920,
    targetHeight: 1080,
  };
  const geometry = resolveGeometry({ timeline: small, preset, policy });
  assert.equal(geometry.targetSpecified, true);
  assert.equal(geometry.upscaleRequired, true);
  assert.equal(geometry.upscaled, true);
  assert.equal(geometry.width, 1920);
  assert.equal(geometry.height, 1080);
  assert.equal(geometry.targetExceedsCap, false);
});

test('resolveGeometry: 목표 해상도가 상한을 넘으면 targetExceedsCap을 표시한다', () => {
  const small = { ...timeline, width: 1280, height: 720, fps: 30 };
  const preset = {
    maxWidth: 1920,
    maxHeight: 1080,
    maxFps: 30,
    targetWidth: 3840,
    targetHeight: 2160,
  };
  const geometry = resolveGeometry({ timeline: small, preset, policy });
  assert.equal(geometry.targetExceedsCap, true);
  assert.equal(geometry.width, 3840);
  assert.equal(geometry.height, 2160);
});

test('resolveGeometry: 목표 해상도가 원본보다 작으면 다운스케일로 표시한다', () => {
  const hd = { ...timeline, width: 1920, height: 1080, fps: 30 };
  const preset = {
    maxWidth: 3840,
    maxHeight: 2160,
    maxFps: 30,
    targetWidth: 1280,
    targetHeight: 720,
  };
  const geometry = resolveGeometry({ timeline: hd, preset, policy });
  assert.equal(geometry.capExceeded, false);
  assert.equal(geometry.targetSmaller, true);
  assert.equal(geometry.downscaled, true);
  assert.equal(geometry.upscaleRequired, false);
  assert.equal(geometry.width, 1280);
  assert.equal(geometry.height, 720);
});

test('resolveGeometry: 한 축 목표만 주면 비율을 유지해 다른 축을 계산한다', () => {
  const hd = { ...timeline, width: 1920, height: 1080, fps: 30 };
  const preset = {
    maxWidth: 3840,
    maxHeight: 2160,
    maxFps: 30,
    targetWidth: 1280,
  };
  const geometry = resolveGeometry({ timeline: hd, preset, policy });
  assert.equal(geometry.targetWidth, 1280);
  assert.equal(geometry.targetHeight, 720);
  assert.equal(geometry.targetSmaller, true);
});

test('resolveGeometry: 홀수 원본 치수는 짝수로 정렬하고 플래그를 남긴다', () => {
  const odd = { ...timeline, width: 1919, height: 1079, fps: 30 };
  const preset = { maxWidth: 1920, maxHeight: 1080, maxFps: 30 };
  const geometry = resolveGeometry({ timeline: odd, preset, policy });
  assert.equal(geometry.oddSourceAdjusted, true);
  assert.equal(geometry.alignedSourceWidth, 1918);
  assert.equal(geometry.alignedSourceHeight, 1078);
  assert.equal(geometry.width, 1918);
  assert.equal(geometry.height, 1078);
  assert.equal(geometry.evenAligned, true);
});
