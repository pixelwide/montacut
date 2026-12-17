// 타임라인 정규화, 구조 검증, 요약, 구간 연산 유틸리티.

import { makeIssue } from './reasons.mjs';

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function normalizeGroupId(value) {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function normalizeTimeline(input) {
  const tracksRaw = Array.isArray(input?.tracks) ? input.tracks : [];
  const clipsRaw = Array.isArray(input?.clips) ? input.clips : [];

  const tracks = tracksRaw.map((track) => {
    const id = typeof track?.id === 'string' ? track.id : '';
    return {
      id,
      name: typeof track?.name === 'string' ? track.name : id,
      locked: Boolean(track?.locked),
    };
  });

  const clips = clipsRaw.map((clip) => ({
    id: typeof clip?.id === 'string' ? clip.id : '',
    trackId: typeof clip?.trackId === 'string' ? clip.trackId : '',
    start: clip?.start,
    end: clip?.end,
    sourceIn: clip?.sourceIn,
    sourceOut: clip?.sourceOut,
    groupId: normalizeGroupId(clip?.groupId),
    locked: Boolean(clip?.locked),
  }));

  return { tracks, clips };
}

/**
 * 클립 한 건의 형태/수치 검증. 타임라인 클립과 클립보드 클립에 공통 사용.
 */
export function validateClipShape(clip, label = '클립') {
  const issues = [];
  if (!isPlainObject(clip)) {
    issues.push(makeIssue('INVALID_CLIP', `${label}이 객체가 아닙니다.`));
    return issues;
  }
  const clipId = typeof clip.id === 'string' && clip.id.length > 0 ? clip.id : null;
  if (!clipId) {
    issues.push(makeIssue('INVALID_CLIP', `${label} ID가 비어 있거나 문자열이 아닙니다.`, { clipId: null }));
  }
  if (typeof clip.trackId !== 'string' || clip.trackId.length === 0) {
    issues.push(
      makeIssue('INVALID_CLIP', `${label} 트랙 ID가 비어 있거나 문자열이 아닙니다.`, {
        clipId,
      }),
    );
  }

  const numericFields = ['start', 'end', 'sourceIn', 'sourceOut'];
  const badFields = numericFields.filter((field) => !Number.isInteger(clip[field]));
  if (badFields.length > 0) {
    issues.push(
      makeIssue('INVALID_CLIP_NUMBER', `${label} ${clipId ?? '?'}: ${badFields.join(', ')}`, {
        clipId,
        fields: badFields,
      }),
    );
    return issues;
  }

  const negativeFields = [];
  if (clip.start < 0) negativeFields.push('start');
  if (clip.end < 0) negativeFields.push('end');
  if (clip.sourceIn < 0) negativeFields.push('sourceIn');
  if (clip.sourceOut < 0) negativeFields.push('sourceOut');
  if (negativeFields.length > 0) {
    issues.push(
      makeIssue(
        'NEGATIVE_FRAME',
        `${label} ${clipId ?? '?'}: ${negativeFields.join(', ')}`,
        { clipId, fields: negativeFields },
      ),
    );
  }

  if (clip.end <= clip.start) {
    issues.push(
      makeIssue(
        'INVALID_CLIP_RANGE',
        `${label} ${clipId ?? '?'}: start=${clip.start}, end=${clip.end}`,
        { clipId, start: clip.start, end: clip.end },
      ),
    );
  }

  if (clip.sourceIn >= clip.sourceOut) {
    issues.push(
      makeIssue(
        'SOURCE_RANGE_INVERTED',
        `${label} ${clipId ?? '?'}: sourceIn=${clip.sourceIn}, sourceOut=${clip.sourceOut}`,
        {
          clipId,
          sourceIn: clip.sourceIn,
          sourceOut: clip.sourceOut,
        },
      ),
    );
  }

  return issues;
}

export function validateTimeline(input) {
  const issues = [];
  if (!isPlainObject(input)) {
    issues.push(makeIssue('INVALID_TIMELINE', '타임라인이 객체가 아닙니다.'));
    return issues;
  }
  if (!Array.isArray(input.tracks)) {
    issues.push(makeIssue('INVALID_TIMELINE', 'tracks 배열이 없습니다.'));
  }
  if (!Array.isArray(input.clips)) {
    issues.push(makeIssue('INVALID_TIMELINE', 'clips 배열이 없습니다.'));
  }
  if (!Array.isArray(input.tracks) || !Array.isArray(input.clips)) {
    return issues;
  }

  const trackIds = new Set();
  for (const track of input.tracks) {
    if (!isPlainObject(track) || typeof track.id !== 'string' || track.id.length === 0) {
      issues.push(makeIssue('INVALID_TRACK', '트랙 ID가 비어 있거나 문자열이 아닙니다.'));
      continue;
    }
    if (trackIds.has(track.id)) {
      issues.push(makeIssue('DUPLICATE_TRACK_ID', `트랙 ID: ${track.id}`, { trackId: track.id }));
    } else {
      trackIds.add(track.id);
    }
  }

  const clipIds = new Set();
  for (const clip of input.clips) {
    const clipIssues = validateClipShape(clip, '타임라인 클립');
    issues.push(...clipIssues);
    if (!isPlainObject(clip)) continue;

    if (typeof clip.id === 'string' && clip.id.length > 0) {
      if (clipIds.has(clip.id)) {
        issues.push(
          makeIssue('DUPLICATE_CLIP_ID', `타임라인 클립 ID: ${clip.id}`, {
            clipId: clip.id,
          }),
        );
      } else {
        clipIds.add(clip.id);
      }
    }
    if (
      typeof clip.trackId === 'string' &&
      clip.trackId.length > 0 &&
      !trackIds.has(clip.trackId)
    ) {
      issues.push(
        makeIssue('UNKNOWN_TRACK_REF', `타임라인 클립 ${clip.id ?? '?'} → ${clip.trackId}`, {
          clipId: typeof clip.id === 'string' ? clip.id : null,
          trackId: clip.trackId,
        }),
      );
    }
  }

  return issues;
}

function compareClips(trackOrder) {
  return (a, b) => {
    const ta = trackOrder.get(a.trackId) ?? Number.MAX_SAFE_INTEGER;
    const tb = trackOrder.get(b.trackId) ?? Number.MAX_SAFE_INTEGER;
    if (ta !== tb) return ta - tb;
    if (a.start !== b.start) return Number(a.start) - Number(b.start);
    if (a.end !== b.end) return Number(a.end) - Number(b.end);
    return String(a.id).localeCompare(String(b.id));
  };
}

export function summarizeTimeline(input) {
  const timeline = normalizeTimeline(input);
  const trackOrder = new Map(timeline.tracks.map((track, index) => [track.id, index]));
  const sortedClips = [...timeline.clips].sort(compareClips(trackOrder));

  const groupMap = new Map();
  for (const clip of timeline.clips) {
    if (!clip.groupId) continue;
    if (!groupMap.has(clip.groupId)) groupMap.set(clip.groupId, []);
    groupMap.get(clip.groupId).push(clip.id);
  }
  const groups = [...groupMap.entries()]
    .map(([id, clipIds]) => ({ id, clipIds: [...clipIds].sort() }))
    .sort((a, b) => a.id.localeCompare(b.id));

  return {
    clipCount: timeline.clips.length,
    trackCount: timeline.tracks.length,
    groupCount: groups.length,
    tracks: timeline.tracks.map((track) => ({
      id: track.id,
      name: track.name,
      locked: track.locked,
      clipCount: timeline.clips.filter((clip) => clip.trackId === track.id).length,
    })),
    clips: sortedClips.map((clip) => ({
      id: clip.id,
      trackId: clip.trackId,
      start: clip.start,
      end: clip.end,
      duration:
        Number.isFinite(clip.start) && Number.isFinite(clip.end)
          ? clip.end - clip.start
          : null,
      sourceIn: clip.sourceIn,
      sourceOut: clip.sourceOut,
      groupId: clip.groupId,
      locked: clip.locked,
    })),
    groups,
  };
}

/** 같은 트랙에서 겹치는 클립 쌍을 찾는다. 경계가 맞닿은 경우는 겹침이 아니다. */
export function findOverlaps(clips) {
  const byTrack = new Map();
  for (const clip of clips) {
    if (!Number.isFinite(clip.start) || !Number.isFinite(clip.end)) continue;
    if (!byTrack.has(clip.trackId)) byTrack.set(clip.trackId, []);
    byTrack.get(clip.trackId).push(clip);
  }
  const pairs = [];
  for (const [trackId, trackClips] of byTrack) {
    const sorted = [...trackClips].sort(
      (a, b) => a.start - b.start || a.end - b.end || String(a.id).localeCompare(String(b.id)),
    );
    for (let i = 0; i < sorted.length; i += 1) {
      for (let j = i + 1; j < sorted.length; j += 1) {
        const a = sorted[i];
        const b = sorted[j];
        if (a.start < b.end && b.start < a.end) {
          pairs.push({
            trackId,
            a: a.id,
            b: b.id,
            overlapStart: Math.max(a.start, b.start),
            overlapEnd: Math.min(a.end, b.end),
          });
        }
      }
    }
  }
  return pairs;
}

/** 구간 목록을 정렬·병합한다. 맞닿은 구간([0,5)와 [5,10))도 하나로 합친다. */
export function mergeIntervals(intervals) {
  const cleaned = intervals
    .filter((interval) => Array.isArray(interval) && interval[1] > interval[0])
    .map(([start, end]) => [start, end])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [];
  for (const [start, end] of cleaned) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) {
      last[1] = Math.max(last[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

/** [start, end) 에서 cuts 구간들을 제거하고 남은 구간들을 반환한다. */
export function subtractIntervals(start, end, cuts) {
  if (end <= start) return [];
  const merged = mergeIntervals(cuts ?? []);
  const segments = [];
  let cursor = start;
  for (const [cutStart, cutEnd] of merged) {
    if (cutEnd <= start || cutStart >= end) continue;
    const s = Math.max(cutStart, start);
    const e = Math.min(cutEnd, end);
    if (s > cursor) segments.push({ start: cursor, end: s });
    cursor = Math.max(cursor, e);
    if (cursor >= end) break;
  }
  if (cursor < end) segments.push({ start: cursor, end });
  return segments;
}
