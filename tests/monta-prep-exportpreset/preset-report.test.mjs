import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectTimeline } from '../../src/modules/monta-prep-exportpreset/scripts/export/preset-inspect.mjs';
import { renderMarkdown } from '../../src/modules/monta-prep-exportpreset/scripts/export/preset-report.mjs';

const timeline = {
  width: 1080,
  height: 1920,
  fps: 30,
  durationSec: 30,
  audioSampleRate: 48000,
  channels: 2,
  colorSpace: 'bt709',
  isHdr: false,
};

const policy = { allowUpscale: false, minBitrate: 3000, sizeHeadroomRatio: 0.1 };

const presets = [
  {
    name: 'ok-preset',
    container: 'mp4',
    videoCodec: 'h264',
    audioCodec: 'aac',
    maxWidth: 1080,
    maxHeight: 1920,
    maxFps: 30,
    bitrate: { mode: 'fixed', bitrateKbps: 10000 },
    pixelFormat: 'yuv420p',
    colorSpace: 'bt709',
    platform: { maxSizeBytes: 512 * 1024 * 1024, maxDurationSec: 120 },
  },
  {
    name: 'bad-preset',
    container: 'webm',
    videoCodec: 'h264',
    audioCodec: 'opus',
    maxWidth: 720,
    maxHeight: 1280,
    maxFps: 30,
    bitrate: { mode: 'fixed', bitrateKbps: 5000 },
    pixelFormat: 'yuv420p',
    colorSpace: 'bt709',
    platform: { maxSizeBytes: 50 * 1024 * 1024, maxDurationSec: 20 },
  },
];

test('renderMarkdown: 제목·타임라인·정책·비교표를 포함한다', () => {
  const plan = inspectTimeline({ timeline, policy, presets });
  const md = renderMarkdown(plan);
  assert.ok(md.startsWith('# 몬타컷 내보내기 검사 요약'));
  assert.ok(md.includes('## 타임라인 사양'));
  assert.ok(md.includes('| 해상도 | 1080x1920 |'));
  assert.ok(md.includes('## 정책'));
  assert.ok(md.includes('## 프리셋 비교표'));
  assert.ok(
    md.includes('| 프리셋 | 컨테이너/코덱 | 출력 | FPS | 상태 | 오류 | 경고 | 예상 용량 | 인코딩 시간 |'),
  );
});

test('renderMarkdown: 프리셋 이름과 상태, 오류 코드를 표시한다', () => {
  const plan = inspectTimeline({ timeline, policy, presets });
  const md = renderMarkdown(plan);
  assert.ok(md.includes('ok-preset'));
  assert.ok(md.includes('bad-preset'));
  assert.ok(md.includes('정상'));
  assert.ok(md.includes('오류'));
  assert.ok(md.includes('container_video_codec_incompatible'));
  assert.ok(md.includes('resolution_exceeds_cap'));
  assert.ok(md.includes('upload_duration_exceeded'));
});

test('renderMarkdown: 공통 가정과 면책 문구를 포함하고 미정의 값을 남기지 않는다', () => {
  const plan = inspectTimeline({ timeline, policy, presets });
  const md = renderMarkdown(plan);
  assert.ok(md.includes('## 공통 가정'));
  assert.ok(md.includes('제안'));
  assert.ok(md.includes('컨테이너 오버헤드'));
  assert.ok(!md.includes('undefined'));
  assert.ok(!md.includes('NaN'));
  assert.ok(md.endsWith('\n'));
});

test('renderMarkdown: 잘못된 입력은 예외를 던진다', () => {
  assert.throws(() => renderMarkdown(null), /inspectTimeline/);
  assert.throws(() => renderMarkdown({ timeline, presets: 'nope' }), /inspectTimeline/);
});

test('검사 계획은 JSON 직렬화/역직렬화가 가능하다', () => {
  const plan = inspectTimeline({ timeline, policy, presets });
  const roundtrip = JSON.parse(JSON.stringify(plan));
  assert.deepEqual(roundtrip, plan);
  assert.equal(roundtrip.presets[0].estimate.encodingTimeSec.low > 0, true);
  assert.equal(roundtrip.presets[0].estimate.assumptions.length > 0, true);
});
