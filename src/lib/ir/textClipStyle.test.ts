import { describe, expect, it } from 'vitest';
import { Subtitle } from './types';
import { canonicalNormalized, type Json } from './schema';

const baseSubtitle = {
  subtitle_id: 'sub_1',
  track_id: 'trk_sub',
  tl_range: {
    start: { num: 0, timebase: 30, rate_den: 1 },
    end: { num: 45, timebase: 30, rate_den: 1 }
  },
  text: '제목',
  language: 'ko',
  font_sha256: null
};

describe('text clip style IR schema', () => {
  it('omits style for legacy unstyled subtitles so canonical hashes stay stable', () => {
    const decoded = Subtitle.decode(baseSubtitle, '');
    expect(decoded.style).toBeNull();
    const encoded = Subtitle.encode(decoded) as Record<string, unknown>;
    expect('style' in encoded).toBe(false);
    expect(canonicalNormalized(encoded as Json)).not.toContain('style');
  });

  it('normalizes partial text clip style defaults and encodes full style', () => {
    const decoded = Subtitle.decode(
      { ...baseSubtitle, style: { preset: 'title', color: '#ffcc00', position: 'top_center' } },
      ''
    );
    expect(decoded.style).toEqual({
      preset: 'title',
      font_family: 'AppleSDGothicNeo',
      font_size_px: 48,
      color: '#ffcc00',
      position: 'top_center',
      background_color: '#000000',
      background_alpha: 176,
      outline_color: '#000000',
      outline_width_px: 2
    });
    const encoded = Subtitle.encode(decoded) as Record<string, unknown>;
    expect(encoded.style).toBeTruthy();
    expect(canonicalNormalized(encoded as Json)).toContain('"style"');
  });
});
