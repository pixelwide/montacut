import { describe, expect, it } from 'vitest';
import {
  assetPreviewKey,
  buildAssetPreviewMeta,
  buildAssetPreviewUrl,
  buildAssetThumbnailUrl,
  canHoverPreview,
  fallbackAssetDurationLabel,
  formatPreviewAudioLabel,
  formatPreviewDuration,
  formatPreviewFps,
  formatPreviewResolution,
  pauseOtherMediaPreviews,
} from './mediaPreview';
import type { AssetPreviewInfo, JsonMediaAsset } from './types';

const baseInfo = (over: Partial<AssetPreviewInfo> = {}): AssetPreviewInfo => ({
  asset_id: 'ast_video',
  media_kind: 'video',
  rel_path: 'clips/part-167/모라 가창3.mp4',
  preview_url: '/media/clips/part-167/%EB%AA%A8%EB%9D%BC%20%EA%B0%80%EC%B0%BD3.mp4',
  thumbnail_url: '/api/media/thumbnail?asset_id=ast_video',
  width: 1920,
  height: 1080,
  duration_seconds: 125.4,
  duration_frames: 3762,
  fps_num: 24,
  fps_den: 1,
  has_audio: true,
  audio_channels: 2,
  audio_sample_rate: 48000,
  stream_timebase: 24,
  thumbnail_cached: false,
  ...over,
});

const asset = (over: Partial<JsonMediaAsset> = {}): JsonMediaAsset => ({
  asset_id: 'ast_video',
  rel_path: 'clips/part-167/모라 가창3.mp4',
  content_sha256: 'a'.repeat(64),
  media_kind: 'video',
  role: 'dance',
  sub_role: null,
  source_part_id: 'part-167',
  pool_status: 'active_valid',
  quarantine_reason: null,
  stream_timebase: 24,
  source_start: { num: 0, timebase: 24, rate_den: 1 },
  duration: { num: 159, timebase: 24, rate_den: 1 },
  embedded_audio_present: true,
  proxy_map_ref: null,
  status: 'online',
  rights_note: 'mv-test-media',
  ...over,
});

describe('mediaPreview helpers', () => {
  it('encodes each path segment for browser playback without losing slashes', () => {
    expect(buildAssetPreviewUrl('clips/part-167/모라 가창3.mp4')).toBe(
      '/media/clips/part-167/%EB%AA%A8%EB%9D%BC%20%EA%B0%80%EC%B0%BD3.mp4'
    );
    expect(buildAssetPreviewUrl('/clips/a#b?.mp4')).toBe('/media/clips/a%23b%3F.mp4');
    expect(buildAssetThumbnailUrl('ast 1/2')).toBe('/api/media/thumbnail?asset_id=ast%201%2F2');
    expect(buildAssetThumbnailUrl('ast_video', 'abc123')).toBe(
      '/api/media/thumbnail?asset_id=ast_video&v=abc123'
    );
  });

  it('keys preview caches by asset id, content hash and rel path', () => {
    const a = asset();
    expect(assetPreviewKey(a)).toBe(`${a.asset_id}:${a.content_sha256}:${a.rel_path}`);
    expect(assetPreviewKey({ ...a, content_sha256: 'b'.repeat(64) })).not.toBe(assetPreviewKey(a));
    expect(assetPreviewKey({ ...a, rel_path: 'clips/other.mp4' })).not.toBe(assetPreviewKey(a));
  });

  it('formats duration, resolution, fps and audio labels for video and audio assets', () => {
    expect(formatPreviewDuration(125.4)).toBe('2:05');
    expect(formatPreviewDuration(3661)).toBe('1:01:01');
    expect(formatPreviewDuration(0)).toBe('0:00');
    const video = buildAssetPreviewMeta(baseInfo());
    expect(video).toEqual({
      duration: '2:05',
      resolution: '1920×1080',
      audio: '오디오 있음',
      fps: '24fps',
    });
    const audio = buildAssetPreviewMeta(
      baseInfo({
        media_kind: 'audio',
        width: null,
        height: null,
        has_audio: true,
        audio_channels: 2,
        audio_sample_rate: 48000,
      })
    );
    expect(audio.resolution).toBe('48.0kHz 스테레오');
    expect(audio.fps).toBe('');
    expect(formatPreviewResolution(baseInfo({ media_kind: 'audio', audio_channels: 1, audio_sample_rate: null }))).toBe('모노');
    expect(formatPreviewAudioLabel(baseInfo({ has_audio: false }))).toBe('오디오 없음');
    expect(formatPreviewFps(baseInfo({ fps_num: 30000, fps_den: 1001 }))).toBe('29.97fps');
  });

  it('provides a fallback duration label from asset rational time before API info loads', () => {
    expect(fallbackAssetDurationLabel(asset(), { num: 30, den: 1 })).toBe('0:06');
  });

  it('allows hover preview only for videos while timeline playback is stopped', () => {
    const info = baseInfo();
    expect(canHoverPreview(asset(), info, false)).toBe(true);
    expect(canHoverPreview(asset(), info, true)).toBe(false);
    expect(canHoverPreview(asset({ media_kind: 'audio' }), info, false)).toBe(false);
    expect(canHoverPreview(asset(), undefined, false)).toBe(false);
  });

  it('pauses every other preview media element for single-playback limit', () => {
    const paused: string[] = [];
    const makeEl = (id: string, isPaused: boolean) => ({
      id,
      paused: isPaused,
      pause() {
        this.paused = true;
        paused.push(id);
      },
    });
    const current = makeEl('current', false);
    const otherPlaying = makeEl('other', false);
    const otherPaused = makeEl('paused', true);
    const root = {
      querySelectorAll: () => [current, otherPlaying, otherPaused],
    } as unknown as ParentNode;
    pauseOtherMediaPreviews(current as unknown as HTMLMediaElement, root);
    expect(paused).toEqual(['other']);
    expect(otherPlaying.paused).toBe(true);
    expect(current.paused).toBe(false);
  });
});
