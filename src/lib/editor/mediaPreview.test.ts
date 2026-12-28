import { describe, expect, it } from 'vitest';
import {
  assetPoolStatusLabel,
  assetPreviewKey,
  assetRoleLabel,
  buildAssetDisplayNames,
  buildAssetPreviewMeta,
  buildAssetPreviewUrl,
  buildAssetThumbnailUrl,
  buildClipDisplayNames,
  buildMediaCardSummary,
  buildTrackDisplayNames,
  canHoverPreview,
  fallbackAssetDurationLabel,
  formatPreviewAudioLabel,
  formatPreviewDuration,
  formatPreviewFps,
  formatPreviewResolution,
  mediaFilenameLabel,
  mediaKindLabel,
  pathBasename,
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

  it('keeps media cards to filename + duration and pushes the rest into a tooltip', () => {
    const summary = buildMediaCardSummary(
      { asset_id: 'ast_video', rel_path: 'clips/part-167/모라 가창3.mp4' },
      baseInfo(),
      '0:00'
    );
    expect(summary.filename).toBe('모라 가창3.mp4');
    expect(summary.duration).toBe('2:05');
    expect(summary.detailTitle).toContain('1920×1080');
    expect(summary.detailTitle).toContain('24fps');
    expect(summary.detailTitle).toContain('clips/part-167/모라 가창3.mp4');
    // Without preview info the fallback duration label is used and no detail leaks.
    const pending = buildMediaCardSummary({ asset_id: 'ast_x', rel_path: '' }, undefined, '1:30');
    expect(pending.filename).toBe('이름 없는 미디어');
    expect(pending.duration).toBe('1:30');
    expect(pending.detailTitle).toBe('');
  });

  it('keeps the card surface to filename + duration only (no resolution/audio/fps leaks)', () => {
    const summary = buildMediaCardSummary(
      { asset_id: 'ast_video', rel_path: 'clips/part-167/모라 가창3.mp4' },
      baseInfo(),
      '0:00'
    );
    // Only two visible fields exist; the detailed metadata must not be a visible label.
    expect(Object.keys(summary).sort()).toEqual(['detailTitle', 'duration', 'filename']);
    expect(summary.filename).toBe('모라 가창3.mp4');
    expect(summary.duration).toBe('2:05');
    expect(summary.filename).not.toContain('1920');
    expect(summary.duration).not.toContain('fps');
    expect(summary.detailTitle).toContain('오디오 있음');
    expect(summary.detailTitle).toContain('2:05');
    // Audio assets get no fps segment in the tooltip, but still keep the duration/resolution.
    const audio = buildMediaCardSummary(
      { asset_id: 'ast_audio', rel_path: 'audio/가창 테이크.wav' },
      baseInfo({ media_kind: 'audio', width: null, height: null, fps_num: 0, fps_den: 0 }),
      '0:00'
    );
    expect(audio.filename).toBe('가창 테이크.wav');
    expect(audio.detailTitle).toContain('48.0kHz 스테레오');
    expect(audio.detailTitle).not.toContain('fps');
    // A zero/invalid duration from the API collapses to a safe label instead of "NaN".
    expect(
      buildMediaCardSummary({ asset_id: 'ast_video', rel_path: 'a.mp4' }, baseInfo({ duration_seconds: 0 }), '0:30')
        .duration
    ).toBe('0:00');
    expect(
      buildMediaCardSummary(
        { asset_id: 'ast_video', rel_path: 'a.mp4' },
        baseInfo({ duration_seconds: Number.NaN }),
        '0:30'
      ).duration
    ).toBe('0:00');
  });

  it('derives the media card filename from the basename and falls back to the asset id', () => {
    expect(mediaFilenameLabel({ asset_id: 'ast_a', rel_path: 'clips\\part-167\\가창3.mp4' })).toBe('가창3.mp4');
    expect(mediaFilenameLabel({ asset_id: 'ast_b', rel_path: '/clips//take 2.wav' })).toBe('take 2.wav');
    expect(mediaFilenameLabel({ asset_id: 'ast_c', rel_path: '' })).toBe('이름 없는 미디어');
    expect(mediaFilenameLabel({ asset_id: 'ast_d', rel_path: '  ' })).toBe('이름 없는 미디어');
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


describe('editor display names', () => {
  it('derives file basenames and never falls back to internal asset ids', () => {
    const names = buildAssetDisplayNames([
      { asset_id: 'ast_hidden_a', rel_path: 'clips/part-1/신부 입장.mp4' },
      { asset_id: 'ast_hidden_b', rel_path: 'audio\\bgm\\웨딩송.wav' },
      { asset_id: 'ast_hidden_c', rel_path: '' },
    ]);
    expect(names.get('ast_hidden_a')).toBe('신부 입장.mp4');
    expect(names.get('ast_hidden_b')).toBe('웨딩송.wav');
    expect(names.get('ast_hidden_c')).toBe('미디어 3');
    expect([...names.values()].join(' ')).not.toContain('ast_hidden');
  });

  it('disambiguates duplicate asset names and duplicate clips from the same asset', () => {
    const assets = [
      { asset_id: 'ast_1', rel_path: 'a/같은이름.mp4' },
      { asset_id: 'ast_2', rel_path: 'b/같은이름.mp4' },
    ];
    const assetNames = buildAssetDisplayNames(assets);
    expect(assetNames.get('ast_1')).toBe('같은이름.mp4');
    expect(assetNames.get('ast_2')).toBe('같은이름.mp4 (2)');

    const clipNames = buildClipDisplayNames(
      [
        { clip_id: 'clp_1', asset_id: 'ast_1' },
        { clip_id: 'clp_2', asset_id: 'ast_1' },
        { clip_id: 'clp_3', asset_id: 'ast_missing' },
      ],
      assets,
    );
    expect(clipNames.get('clp_1')).toBe('같은이름.mp4');
    expect(clipNames.get('clp_2')).toBe('같은이름.mp4 (2)');
    expect(clipNames.get('clp_3')).toBe('클립 3');
    expect([...clipNames.values()].join(' ')).not.toMatch(/clp_|ast_/);
  });

  it('labels tracks by human kind and disambiguates duplicates', () => {
    const labels = buildTrackDisplayNames([
      { track_id: 'trk_v1', kind: 'video_primary' },
      { track_id: 'trk_v2', kind: 'video_primary' },
      { track_id: 'trk_a1', kind: 'audio_master' },
    ]);
    expect(labels.get('trk_v1')).toBe('비디오');
    expect(labels.get('trk_v2')).toBe('비디오 (2)');
    expect(labels.get('trk_a1')).toBe('마스터 오디오');
  });

  it('labels asset roles, media kinds and pool status without raw enum values', () => {
    expect(assetRoleLabel('drama')).toBe('드라마');
    expect(assetRoleLabel('other')).toBe('기타');
    expect(assetRoleLabel('master_audio')).toBe('마스터 음원');
    expect(assetRoleLabel('bgm')).toBe('배경음악');
    expect(assetRoleLabel('bgm', 'en')).toBe('Background music');
    expect(assetRoleLabel('drama', 'ja')).toBe('ドラマ');
    expect(assetRoleLabel('unknown_role')).toBe('미디어');
    expect(mediaKindLabel('video')).toBe('영상');
    expect(mediaKindLabel('audio')).toBe('음원');
    expect(mediaKindLabel('image', 'en')).toBe('Image');
    expect(mediaKindLabel('subtitle', 'ja')).toBe('字幕');
    expect(assetPoolStatusLabel('unusable_quarantined')).toBe('사용 불가');
    expect(assetPoolStatusLabel('whatever')).toBe('미디어');
  });

  it('handles basename edge cases', () => {
    expect(pathBasename('clips//take 2.wav')).toBe('take 2.wav');
    expect(pathBasename('/clips/a.mp4')).toBe('a.mp4');
    expect(pathBasename('')).toBe('');
  });
});
