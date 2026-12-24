import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildPreviewPngUrl, setPreviewSplit } from './api';
import {
  normalizePreviewSplit,
  previewSplitQuery,
  togglePreviewSplitMode,
  type PreviewSplitSettings,
} from './previewSplit';

const OFF: PreviewSplitSettings = { mode: 'off', ratio: 0.5 };
const ON: PreviewSplitSettings = { mode: 'left_right', ratio: 0.3 };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('preview split request wiring', () => {
  it('sends an explicit off mode so server-side split state cannot override the client', () => {
    expect(previewSplitQuery(OFF)).toBe('&split_mode=off&split_ratio=0.5');
    expect(
      buildPreviewPngUrl({ timelineFrame: 10, branch: '', split: OFF })
    ).toContain('&split_mode=off&split_ratio=0.5');
  });

  it('passes the active mode and clamped ratio into the preview URL', () => {
    const url = buildPreviewPngUrl({
      timelineFrame: 10,
      branch: '',
      split: { mode: 'top_bottom', ratio: 1.4 },
    });
    expect(url).toContain('&split_mode=top_bottom&split_ratio=0.95');
  });

  it('normalizes unknown modes and toggles off on the second press', () => {
    expect(normalizePreviewSplit({ mode: 'nope', ratio: 0 })).toEqual({ mode: 'off', ratio: 0.05 });
    expect(togglePreviewSplitMode('off', 'top_bottom')).toBe('top_bottom');
    expect(togglePreviewSplitMode('top_bottom', 'top_bottom')).toBe('off');
  });

  it('setPreviewSplit sends only provided fields so the server keeps the rest', async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body ?? '{}')));
        return new Response(
          JSON.stringify({ ok: true, split_mode: 'left_right', split_ratio: 0.3, preview_only: true }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      })
    );

    await setPreviewSplit({ ratio: 0.3 });
    await setPreviewSplit({ mode: 'left_right' });
    await setPreviewSplit({ mode: 'top_bottom', ratio: 0.2 });
    expect(bodies).toEqual([
      { ratio: 0.3 },
      { mode: 'left_right' },
      { mode: 'top_bottom', ratio: 0.2 },
    ]);
  });
});
