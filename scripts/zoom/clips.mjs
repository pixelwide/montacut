import { EPS } from './range.mjs';

function compareClips(a, b) {
  if (a.track !== b.track) return a.track - b.track;
  if (a.start !== b.start) return a.start - b.start;
  return String(a.id).localeCompare(String(b.id));
}

/**
 * 클립의 현재 줌에서의 표시 너비와 축약 표시 여부를 판정한다.
 * 최소 표시 너비 "미만"일 때만 축약 표시로 본다.
 */
export function evaluateClipDisplay(clip, zoom, policy) {
  const displayWidthPx = clip.duration * zoom;
  const collapsed = displayWidthPx < policy.minClipWidthPx - EPS;
  return { displayWidthPx, collapsed };
}

/**
 * 렌더 구간과 겹치는 클립을 선별한다. 부분 겹침은 포함하고,
 * 경계에 정확히 닿기만 하는(겹침 길이 0) 클립은 제외한다.
 */
export function selectRenderClips(clips, renderStart, renderEnd, zoom, policy) {
  const selected = [];
  const skipped = [];

  for (const clip of clips) {
    const clipStart = clip.start;
    const clipEnd = clip.start + clip.duration;
    const overlapStart = Math.max(clipStart, renderStart);
    const overlapEnd = Math.min(clipEnd, renderEnd);
    const overlapSec = overlapEnd - overlapStart;
    const intersects = overlapSec > EPS;
    const { displayWidthPx, collapsed } = evaluateClipDisplay(clip, zoom, policy);

    const entry = {
      id: clip.id,
      track: clip.track,
      start: clipStart,
      end: clipEnd,
      duration: clip.duration,
      displayWidthPx,
      collapsed,
      overlapSec: intersects ? overlapSec : 0,
      overlapStart: intersects ? overlapStart : null,
      overlapEnd: intersects ? overlapEnd : null,
    };

    if (intersects) {
      selected.push(entry);
    } else {
      skipped.push(entry);
    }
  }

  selected.sort(compareClips);
  skipped.sort(compareClips);

  return { selected, skipped };
}
