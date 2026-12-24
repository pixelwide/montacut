import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PREVIEW_VISUAL_FRAME_VERSION,
  PREVIEW_VISUAL_TRACK_KINDS,
  PREVIEW_VISUAL_TRACK_KINDS_IR,
  PREVIEW_TEXT_TRACK_KINDS,
  PREVIEW_VISUAL_GAP_REASON,
  isPreviewVisualTrackKind,
  visualTrackIds,
  subtitleTrackIds,
  projectHasPreviewVisualAtFrame,
  projectHasPreviewContentAtFrame,
  resolvePreviewUrlFrame,
  describePreviewGap,
} from '../src/modules/preview-visual-frame.mjs';

function range(start, end) {
  return { start: { num: start, den: 1 }, end: { num: end, den: 1 } };
}

const PROJECT = {
  timeline: {
    tracks: [
      { track_id: 'trk_v1', kind: 'video_primary' },
      { track_id: 'trk_v2', kind: 'video_overlay' },
      { track_id: 'trk_a1', kind: 'audio_bgm' },
      { track_id: 'trk_s1', kind: 'subtitle' },
    ],
    clips: [
      { clip_id: 'c1', track_id: 'trk_v1', enabled: true, tl_range: range(0, 30) },
      { clip_id: 'c2', track_id: 'trk_v1', enabled: false, tl_range: range(60, 90) },
      { clip_id: 'c3', track_id: 'trk_v2', enabled: true, tl_range: range(30, 60) },
      { clip_id: 'c4', track_id: 'trk_a1', enabled: true, tl_range: range(0, 90) },
      { clip_id: 'c5', track_id: 'trk_s1', enabled: true, tl_range: range(100, 120) },
    ],
  },
};

test('module surface is stable', () => {
  assert.equal(PREVIEW_VISUAL_FRAME_VERSION, 1);
  assert.deepEqual(PREVIEW_VISUAL_TRACK_KINDS, ['video_primary', 'video_overlay']);
  assert.deepEqual(PREVIEW_VISUAL_TRACK_KINDS_IR, ['VideoPrimary', 'VideoOverlay']);
  assert.deepEqual(PREVIEW_TEXT_TRACK_KINDS, ['subtitle']);
  assert.equal(PREVIEW_VISUAL_GAP_REASON.NO_VISUAL_CLIP, 'gap');
});

test('visual track kind accepts json and IR enum spellings', () => {
  for (const kind of ['video_primary', 'video_overlay', 'VideoPrimary', 'VideoOverlay']) {
    assert.equal(isPreviewVisualTrackKind(kind), true, kind);
  }
  for (const kind of ['audio_bgm', 'subtitle', 'AudioMaster', null, undefined, '']) {
    assert.equal(isPreviewVisualTrackKind(kind), false, String(kind));
  }
});

test('track id helpers split visual, audio and subtitle tracks', () => {
  assert.deepEqual(visualTrackIds(PROJECT), ['trk_v1', 'trk_v2']);
  assert.deepEqual(subtitleTrackIds(PROJECT), ['trk_s1']);
  assert.deepEqual(visualTrackIds({ timeline: { tracks: [] } }), []);
  assert.deepEqual(subtitleTrackIds(null), []);
});

test('visual coverage ignores disabled clips and non-visual tracks', () => {
  assert.equal(projectHasPreviewVisualAtFrame(PROJECT, 0), true);
  assert.equal(projectHasPreviewVisualAtFrame(PROJECT, 29), true);
  assert.equal(projectHasPreviewVisualAtFrame(PROJECT, 30), true, 'overlay clip');
  assert.equal(projectHasPreviewVisualAtFrame(PROJECT, 59), true, 'overlay end-1');
  assert.equal(projectHasPreviewVisualAtFrame(PROJECT, 60), false, 'disabled clip');
  assert.equal(projectHasPreviewVisualAtFrame(PROJECT, 70), false, 'disabled clip only');
  assert.equal(projectHasPreviewVisualAtFrame(PROJECT, 15), true, 'audio-only frame still covered by video');
});

test('audio-only project has no visual frame', () => {
  const audioOnly = {
    timeline: {
      tracks: [{ track_id: 'trk_a1', kind: 'audio_bgm' }],
      clips: [{ clip_id: 'c1', track_id: 'trk_a1', enabled: true, tl_range: range(0, 60) }],
    },
  };
  assert.equal(projectHasPreviewVisualAtFrame(audioOnly, 10), false);
  assert.equal(projectHasPreviewContentAtFrame(audioOnly, 10), false);
});

test('non-finite frames and malformed ranges are not covered', () => {
  assert.equal(projectHasPreviewVisualAtFrame(PROJECT, NaN), false);
  assert.equal(projectHasPreviewVisualAtFrame(PROJECT, undefined), false);
  const malformed = {
    timeline: {
      tracks: [{ track_id: 'trk_v1', kind: 'video_primary' }],
      clips: [{ clip_id: 'c1', track_id: 'trk_v1', enabled: true, tl_range: {} }],
    },
  };
  assert.equal(projectHasPreviewVisualAtFrame(malformed, 1), false);
  assert.equal(projectHasPreviewVisualAtFrame(null, 1), false);
});

test('subtitle-only frames do not count as preview content for the url frame', () => {
  assert.equal(projectHasPreviewVisualAtFrame(PROJECT, 110), false);
  assert.equal(projectHasPreviewContentAtFrame(PROJECT, 110), false);
});

test('resolvePreviewUrlFrame keeps the playhead when the draft frame is a gap', () => {
  assert.equal(resolvePreviewUrlFrame({ project: PROJECT, previewFrame: null, playheadFrame: 12 }), 12);
  assert.equal(resolvePreviewUrlFrame({ project: PROJECT, previewFrame: undefined, playheadFrame: 12 }), 12);
  assert.equal(resolvePreviewUrlFrame({ project: PROJECT, previewFrame: 12, playheadFrame: 12 }), 12);
  assert.equal(resolvePreviewUrlFrame({ project: PROJECT, previewFrame: 40, playheadFrame: 12 }), 40);
  // 70 is a disabled-clip gap in the pre-commit timeline -> fall back to playhead.
  assert.equal(resolvePreviewUrlFrame({ project: PROJECT, previewFrame: 70, playheadFrame: 12 }), 12);
  assert.equal(resolvePreviewUrlFrame({ project: PROJECT, previewFrame: 0, playheadFrame: 12 }), 0);
  // Subtitle-only draft frame is not coverage -> fall back to playhead (pre-extraction behaviour).
  assert.equal(resolvePreviewUrlFrame({ project: PROJECT, previewFrame: 110, playheadFrame: 12 }), 12);
});

test('describePreviewGap mirrors the previous ViewerPanel gap detail', () => {
  assert.equal(
    describePreviewGap({ status: 'ready', hasFrame: true, project: PROJECT, frame: 70 }),
    'gap'
  );
  assert.equal(
    describePreviewGap({ status: 'ready', hasFrame: true, project: PROJECT, frame: 12 }),
    null
  );
  assert.equal(describePreviewGap({ status: 'loading', hasFrame: true, project: PROJECT, frame: 70 }), null);
  assert.equal(describePreviewGap({ status: 'ready', hasFrame: false, project: PROJECT, frame: 70 }), null);
  assert.equal(describePreviewGap({ status: 'error', hasFrame: false, project: PROJECT, frame: 70 }), null);
});

test('host ViewerPanel delegates to the module instead of inline logic', async () => {
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(new URL('../src/components/editor/ViewerPanel.svelte', import.meta.url), 'utf8');
  assert.ok(src.includes("from '../../modules/preview-visual-frame.mjs'"));
  assert.ok(src.includes('resolvePreviewUrlFrame({'));
  assert.ok(src.includes('projectHasPreviewVisualAtFrame(project, previewUrlFrame)'));
  assert.ok(src.includes('describePreviewGap({'));
  // No duplicated visual-track decision logic left in the host.
  assert.equal(src.includes("t.kind === 'video_primary'"), false);
  assert.equal(src.includes('visualTrackIds'), false);
});

test('regression: subtitle-only frames are not draft frame coverage', () => {
  // Frame 110 is covered by an enabled subtitle clip only (no visual clip).
  assert.equal(projectHasPreviewVisualAtFrame(PROJECT, 110), false);
  assert.equal(projectHasPreviewContentAtFrame(PROJECT, 110), false);
  // Draft frame selection keeps the pre-extraction behaviour: fall back to playhead.
  assert.equal(resolvePreviewUrlFrame({ project: PROJECT, previewFrame: 110, playheadFrame: 12 }), 12);
});

test('regression: uppercase kind spellings are rejected, exact kinds pass', () => {
  for (const kind of ['VIDEO_PRIMARY', 'Video_primary', 'VIDEO_OVERLAY', 'VIDEO', 'video']) {
    assert.equal(isPreviewVisualTrackKind(kind), false, kind);
  }
  for (const kind of ['video_primary', 'video_overlay', 'VideoPrimary', 'VideoOverlay']) {
    assert.equal(isPreviewVisualTrackKind(kind), true, kind);
  }
});
