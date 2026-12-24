// @ts-nocheck
// MontaCut preview visual-frame resolution module.
// No DOM, no I/O, no platform APIs. Every export is a pure function over
// JSON-serializable project data (IR `Project` / `JsonProject` shape).
//
// Host contract (see docs/modules/preview-visual-frame.md):
//   ViewerPanel.svelte keeps only call-site lines:
//     resolvePreviewUrlFrame({ project, previewFrame, playheadFrame })
//     projectHasPreviewVisualAtFrame(project, frame)
//     describePreviewGap({ status, hasFrame, project, frame })
//   All decision logic (which tracks count as visual, whether the draft target
//   frame is covered by a clip, gap handling) lives here, so the host file only
//   needs its call sites re-patched at each release.

export const PREVIEW_VISUAL_FRAME_VERSION = 1;

/** Track kinds that can paint a visible pixel in the preview stage. */
export const PREVIEW_VISUAL_TRACK_KINDS = Object.freeze(['video_primary', 'video_overlay']);

/** Track kinds that paint text/overlay only (no `previewFrameHasVisual` owner). */
export const PREVIEW_TEXT_TRACK_KINDS = Object.freeze(['subtitle']);

/** IR enum spelling (`VideoPrimary` / `VideoOverlay`) of the same kinds. */
export const PREVIEW_VISUAL_TRACK_KINDS_IR = Object.freeze(['VideoPrimary', 'VideoOverlay']);

export const PREVIEW_VISUAL_GAP_REASON = Object.freeze({
  NO_VISUAL_CLIP: 'gap',
});

function normalizeKind(kind) {
  return typeof kind === 'string' ? kind.toLowerCase() : '';
}

/**
 * Whether a track kind can render visual content in the preview stage.
 * Accepts both the JSON (`video_primary`) and IR enum (`VideoPrimary`) spelling.
 */
export function isPreviewVisualTrackKind(kind) {
  return (
    PREVIEW_VISUAL_TRACK_KINDS.includes(kind) ||
    PREVIEW_VISUAL_TRACK_KINDS_IR.includes(kind) ||
    PREVIEW_VISUAL_TRACK_KINDS.includes(normalizeKind(kind))
  );
}

/** Track ids that can render visual content in the given project. */
export function visualTrackIds(project) {
  const tracks = project?.timeline?.tracks ?? [];
  return tracks.filter((t) => isPreviewVisualTrackKind(t?.kind)).map((t) => t.track_id);
}

/** Subtitle track ids (text overlay only; not a video frame source). */
export function subtitleTrackIds(project) {
  const tracks = project?.timeline?.tracks ?? [];
  return tracks
    .filter((t) => PREVIEW_TEXT_TRACK_KINDS.includes(normalizeKind(t?.kind)))
    .map((t) => t.track_id);
}

function frameRangeOf(clip) {
  const start = clip?.tl_range?.start?.num;
  const end = clip?.tl_range?.end?.num;
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return { start, end };
}

/**
 * Whether any enabled clip on a visual track covers `frame`.
 * `frame` is a timeline frame index in the project's sequence frame space.
 */
export function projectHasPreviewVisualAtFrame(project, frame) {
  if (!Number.isFinite(frame)) return false;
  return projectHasActiveClipOnFrame(project, frame, visualTrackIds(project));
}

/**
 * Whether any enabled clip on a visual **or subtitle** track covers `frame`.
 * Subtitle-only frames still show the preview image (burned-in text), so the
 * UI overlays the draft frame instead of snapping back to the playhead.
 */
export function projectHasPreviewContentAtFrame(project, frame) {
  if (!Number.isFinite(frame)) return false;
  const ids = [...visualTrackIds(project), ...subtitleTrackIds(project)];
  return projectHasActiveClipOnFrame(project, frame, ids);
}

function projectHasActiveClipOnFrame(project, frame, trackIds) {
  if (trackIds.length === 0) return false;
  const clips = project?.timeline?.clips ?? [];
  return clips.some((clip) => {
    if (clip?.enabled === false) return false;
    if (!trackIds.includes(clip?.track_id)) return false;
    const range = frameRangeOf(clip);
    if (!range) return false;
    return range.start <= frame && frame < range.end;
  });
}

/**
 * Resolve the timeline frame the preview image request should target.
 *
 * During a clip drag the draft target frame can be an empty gap in the current
 * (pre-commit) timeline, which would render a black gap frame. Keep showing the
 * real playhead preview until the target frame has visual content.
 */
export function resolvePreviewUrlFrame({ project, previewFrame, playheadFrame }) {
  const target = previewFrame ?? playheadFrame;
  if (previewFrame === null || previewFrame === undefined) return target;
  return projectHasPreviewContentAtFrame(project, previewFrame) ? previewFrame : playheadFrame;
}

/**
 * Gap detail for the preview status callback. Returns the reason string when the
 * preview is ready but the shown frame has no visual clip, otherwise null.
 */
export function describePreviewGap({ status, hasFrame, project, frame }) {
  if (status !== 'ready' || !hasFrame) return null;
  return projectHasPreviewVisualAtFrame(project, frame)
    ? null
    : PREVIEW_VISUAL_GAP_REASON.NO_VISUAL_CLIP;
}
