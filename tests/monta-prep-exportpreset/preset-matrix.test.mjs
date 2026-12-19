import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIO_CODECS,
  AUDIO_SAMPLE_RATES,
  COLOR_SPACES,
  CONTAINER_AUDIO_COMPAT,
  CONTAINER_OVERHEAD_RATIO,
  CONTAINER_VIDEO_COMPAT,
  CONTAINERS,
  CODEC_PIXEL_FORMATS,
  CODEC_TIME_FACTORS,
  DEFAULT_PIXEL_FORMAT,
  GLOBAL_ASSUMPTIONS,
  VIDEO_CODECS,
  normalizeColorSpace,
} from '../../src/modules/monta-prep-exportpreset/scripts/export/preset-matrix.mjs';

test('컨테이너/코덱 상수 목록이 기대와 일치한다', () => {
  assert.deepEqual([...CONTAINERS], ['mp4', 'mov', 'webm']);
  assert.deepEqual([...VIDEO_CODECS], ['h264', 'hevc', 'av1', 'prores']);
  assert.deepEqual([...AUDIO_CODECS], ['aac', 'opus', 'pcm']);
});

test('비디오 컨테이너 호환: mp4 prores는 비호환이고 mov prores는 호환이다', () => {
  assert.equal(CONTAINER_VIDEO_COMPAT.mp4.prores, 'incompatible');
  assert.equal(CONTAINER_VIDEO_COMPAT.mov.prores, 'ok');
  assert.equal(CONTAINER_VIDEO_COMPAT.mp4.h264, 'ok');
  assert.equal(CONTAINER_VIDEO_COMPAT.mp4.hevc, 'ok');
  assert.equal(CONTAINER_VIDEO_COMPAT.mp4.av1, 'ok');
});

test('비디오 컨테이너 호환: webm은 av1만 허용한다', () => {
  assert.equal(CONTAINER_VIDEO_COMPAT.webm.av1, 'ok');
  assert.equal(CONTAINER_VIDEO_COMPAT.webm.h264, 'incompatible');
  assert.equal(CONTAINER_VIDEO_COMPAT.webm.hevc, 'incompatible');
  assert.equal(CONTAINER_VIDEO_COMPAT.webm.prores, 'incompatible');
});

test('오디오 컨테이너 호환: mp4/mov/webm 조합이 구분된다', () => {
  assert.equal(CONTAINER_AUDIO_COMPAT.mp4.aac, 'ok');
  assert.equal(CONTAINER_AUDIO_COMPAT.mp4.opus, 'caution');
  assert.equal(CONTAINER_AUDIO_COMPAT.mp4.pcm, 'incompatible');
  assert.equal(CONTAINER_AUDIO_COMPAT.mov.pcm, 'ok');
  assert.equal(CONTAINER_AUDIO_COMPAT.mov.opus, 'caution');
  assert.equal(CONTAINER_AUDIO_COMPAT.webm.opus, 'ok');
  assert.equal(CONTAINER_AUDIO_COMPAT.webm.aac, 'incompatible');
  assert.equal(CONTAINER_AUDIO_COMPAT.webm.pcm, 'incompatible');
});

test('색공간 별칭 정규화와 미지원 값 처리', () => {
  assert.equal(normalizeColorSpace('BT.709'), 'bt709');
  assert.equal(normalizeColorSpace('rec2020'), 'bt2020');
  assert.equal(normalizeColorSpace('sRGB'), 'srgb');
  assert.equal(normalizeColorSpace('p3'), 'display-p3');
  assert.equal(normalizeColorSpace('unknown-space'), null);
  assert.equal(normalizeColorSpace(123), null);
  assert.deepEqual([...COLOR_SPACES], ['bt709', 'bt2020', 'bt601', 'srgb', 'display-p3']);
});

test('코덱별 픽셀 포맷과 기본값이 정의되어 있다', () => {
  assert.ok(CODEC_PIXEL_FORMATS.h264.includes('yuv420p'));
  assert.ok(!CODEC_PIXEL_FORMATS.h264.includes('yuv420p10le'));
  assert.ok(CODEC_PIXEL_FORMATS.hevc.includes('yuv420p10le'));
  assert.ok(CODEC_PIXEL_FORMATS.av1.includes('yuv420p10le'));
  assert.ok(CODEC_PIXEL_FORMATS.prores.includes('yuv422p10le'));
  assert.equal(DEFAULT_PIXEL_FORMAT.h264, 'yuv420p');
  assert.equal(DEFAULT_PIXEL_FORMAT.hevc, 'yuv420p');
  assert.equal(DEFAULT_PIXEL_FORMAT.av1, 'yuv420p');
  assert.equal(DEFAULT_PIXEL_FORMAT.prores, 'yuv422p10le');
});

test('오디오 샘플레이트 지원표: opus는 48kHz만 무변환이다', () => {
  assert.deepEqual([...AUDIO_SAMPLE_RATES.opus], [48000]);
  assert.ok(AUDIO_SAMPLE_RATES.aac.includes(44100));
  assert.ok(AUDIO_SAMPLE_RATES.aac.includes(48000));
  assert.ok(AUDIO_SAMPLE_RATES.pcm.includes(96000));
  assert.ok(!AUDIO_SAMPLE_RATES.pcm.includes(12345));
});

test('컨테이너 오버헤드와 코덱 시간 계수가 상수로 고정되어 있다', () => {
  assert.equal(CONTAINER_OVERHEAD_RATIO.mp4, 0.015);
  assert.equal(CONTAINER_OVERHEAD_RATIO.mov, 0.01);
  assert.equal(CONTAINER_OVERHEAD_RATIO.webm, 0.02);
  assert.ok(CODEC_TIME_FACTORS.prores.low < CODEC_TIME_FACTORS.h264.low);
  assert.ok(CODEC_TIME_FACTORS.prores.high < CODEC_TIME_FACTORS.h264.high);
  assert.ok(CODEC_TIME_FACTORS.h264.high <= CODEC_TIME_FACTORS.hevc.low);
  assert.ok(CODEC_TIME_FACTORS.hevc.high <= CODEC_TIME_FACTORS.av1.low);
});

test('전역 가정 문구에 용량/시간/제안 고지가 포함된다', () => {
  assert.ok(GLOBAL_ASSUMPTIONS.length >= 5);
  assert.ok(GLOBAL_ASSUMPTIONS.some((line) => line.includes('오버헤드')));
  assert.ok(GLOBAL_ASSUMPTIONS.some((line) => line.includes('인코딩 시간')));
  assert.ok(GLOBAL_ASSUMPTIONS.some((line) => line.includes('제안')));
});
