// 타임라인 정규화, 구조 검증, 레이아웃 불변식 검사.
// 모든 함수는 순수 함수이며 입력 객체를 변경하지 않는다.

import { issue } from './reasons.mjs';

export function normalizeClip(raw) {
  if (!raw || typeof raw !== 'object') {
    return {
      id: null,
      trackId: null,
      start: NaN,
      duration: NaN,
      groupId: null,
      locked: false,
      linkedAudioId: null,
    };
  }
  return {
    id: raw.id ?? null,
    trackId: raw.trackId ?? raw.track ?? null,
    start: raw.start,
    duration: raw.duration,
    groupId: raw.groupId ?? null,
    locked: raw.locked === true,
    linkedAudioId: raw.linkedAudioId ?? null,
  };
}

export function normalizeTrack(raw) {
  if (!raw || typeof raw !== 'object') {
    return { id: null, name: '', length: NaN };
  }
  return {
    id: raw.id ?? null,
    name: raw.name ?? raw.id ?? '',
    length: raw.length ?? raw.duration ?? raw.end,
  };
}

export function cloneClip(clip) {
  return {
    id: clip.id,
    trackId: clip.trackId,
    start: clip.start,
    duration: clip.duration,
    groupId: clip.groupId,
    locked: clip.locked,
    linkedAudioId: clip.linkedAudioId,
  };
}

export function cloneTimeline(timeline) {
  return {
    tracks: timeline.tracks.map((t) => ({ id: t.id, name: t.name, length: t.length })),
    clips: timeline.clips.map(cloneClip),
    groups: timeline.groups.map((g) => ({ id: g.id, clipIds: [...g.clipIds] })),
  };
}

/**
 * 클립의 groupId 로부터 그룹 목록을 도출한다.
 * order 에 지정된 그룹 ID 순서를 먼저 유지하고, 나머지는 등장 순으로 덧붙인다.
 */
export function deriveGroups(clips, order = []) {
  const map = new Map();
  for (const id of order) {
    if (!map.has(id)) map.set(id, []);
  }
  for (const clip of clips) {
    if (clip.groupId == null) continue;
    if (!map.has(clip.groupId)) map.set(clip.groupId, []);
    map.get(clip.groupId).push(clip.id);
  }
  return [...map.entries()].map(([id, clipIds]) => ({ id, clipIds }));
}

/**
 * 원시 입력을 정규 타임라인으로 변환한다.
 * groups 가 명시되면 그대로 보존하고(빈 그룹 검출 가능), 없으면 클립에서 도출한다.
 * @returns {{ timeline: {tracks: object[], clips: object[], groups: object[]}, errors: object[] }}
 */
export function normalizeTimeline(input) {
  const errors = [];
  if (!input || typeof input !== 'object') {
    return {
      timeline: { tracks: [], clips: [], groups: [] },
      errors: [issue('INVALID_TIMELINE', '입력이 객체가 아닙니다.')],
    };
  }
  if (!Array.isArray(input.tracks)) {
    errors.push(issue('INVALID_TIMELINE', 'tracks 배열이 없습니다.'));
  }
  if (!Array.isArray(input.clips)) {
    errors.push(issue('INVALID_TIMELINE', 'clips 배열이 없습니다.'));
  }
  if (input.groups !== undefined && !Array.isArray(input.groups)) {
    errors.push(issue('INVALID_TIMELINE', 'groups 는 배열이어야 합니다.'));
  }

  const tracks = (Array.isArray(input.tracks) ? input.tracks : []).map(normalizeTrack);
  const clips = (Array.isArray(input.clips) ? input.clips : []).map(normalizeClip);

  let groups;
  if (Array.isArray(input.groups)) {
    groups = input.groups.map((g) => ({
      id: g && typeof g === 'object' ? g.id ?? null : null,
      clipIds: Array.isArray(g?.clipIds) ? [...g.clipIds] : [],
    }));
  } else {
    groups = deriveGroups(clips);
  }

  return { timeline: { tracks, clips, groups }, errors };
}

/**
 * 레이아웃 불변식(트랙 존재, 시작 >= 0, 길이 > 0, 트랙 경계, 겹침 없음)을 검사한다.
 * @param {object[]} clips
 * @param {object[]} tracks
 * @param {{ trimClipIds?: Set<string> }} [options]
 */
export function checkLayout(clips, tracks, options = {}) {
  const errors = [];
  const trackById = new Map(tracks.map((t) => [t.id, t]));
  const trimIds = options.trimClipIds ?? new Set();
  const byTrack = new Map();

  for (const clip of clips) {
    const track = trackById.get(clip.trackId);
    if (!track) {
      errors.push(
        issue('UNKNOWN_TRACK_REF', `(클립: ${clip.id}, 트랙: ${clip.trackId})`, {
          clipId: clip.id,
          trackId: clip.trackId,
          clipIds: [clip.id],
        }),
      );
    }
    if (!Number.isFinite(clip.start)) {
      errors.push(
        issue('INVALID_CLIP', `시작 시간이 숫자가 아닙니다. (클립: ${clip.id})`, {
          clipId: clip.id,
          clipIds: [clip.id],
        }),
      );
    }
    if (!Number.isFinite(clip.duration) || clip.duration <= 0) {
      const code = trimIds.has(clip.id) ? 'TRIM_INVALID_DURATION' : 'INVALID_DURATION';
      errors.push(
        issue(code, `(클립: ${clip.id}, 길이: ${clip.duration})`, {
          clipId: clip.id,
          clipIds: [clip.id],
        }),
      );
    }
    if (Number.isFinite(clip.start) && clip.start < 0) {
      errors.push(
        issue('NEGATIVE_START', `(클립: ${clip.id}, 시작: ${clip.start})`, {
          clipId: clip.id,
          clipIds: [clip.id],
        }),
      );
    }
    if (
      track &&
      Number.isFinite(clip.start) &&
      Number.isFinite(clip.duration) &&
      clip.start + clip.duration > track.length
    ) {
      errors.push(
        issue(
          'TRACK_BOUNDARY_EXCEEDED',
          `(클립: ${clip.id}, 끝: ${clip.start + clip.duration}, 트랙 길이: ${track.length})`,
          { clipId: clip.id, trackId: track.id, clipIds: [clip.id] },
        ),
      );
    }
    if (!byTrack.has(clip.trackId)) byTrack.set(clip.trackId, []);
    byTrack.get(clip.trackId).push(clip);
  }

  for (const [trackId, list] of byTrack) {
    const sorted = [...list].sort(
      (a, b) => (Number(a.start) - Number(b.start)) || String(a.id).localeCompare(String(b.id)),
    );
    for (let i = 0; i < sorted.length; i += 1) {
      const a = sorted[i];
      if (!Number.isFinite(a.start) || !Number.isFinite(a.duration)) continue;
      const aEnd = a.start + a.duration;
      for (let j = i + 1; j < sorted.length; j += 1) {
        const b = sorted[j];
        if (!Number.isFinite(b.start)) continue;
        if (b.start < aEnd) {
          errors.push(
            issue(
              'OVERLAP_CONFLICT',
              `(트랙: ${trackId}, 클립: ${a.id} [${a.start}, ${aEnd}), ${b.id} [${b.start}, ${b.start + b.duration}))`,
              { trackId, clipIds: [a.id, b.id] },
            ),
          );
        }
      }
    }
  }

  return errors;
}

/**
 * 정규 타임라인의 구조적 정합성을 검사한다.
 */
export function validateTimeline(timeline) {
  const errors = [];
  const tracks = timeline.tracks;

  if (tracks.length === 0) {
    errors.push(issue('INVALID_TIMELINE', '트랙이 하나 이상 필요합니다.'));
  }

  const trackIds = new Set();
  for (const track of tracks) {
    if (track.id == null || track.id === '') {
      errors.push(issue('INVALID_TIMELINE', '트랙 ID가 비어 있습니다.'));
    } else if (trackIds.has(track.id)) {
      errors.push(issue('DUPLICATE_TRACK_ID', `(트랙: ${track.id})`, { trackId: track.id }));
    } else {
      trackIds.add(track.id);
    }
    if (!Number.isFinite(track.length) || track.length <= 0) {
      errors.push(
        issue('INVALID_TIMELINE', `트랙 길이가 유효하지 않습니다. (트랙: ${track.id})`, {
          trackId: track.id,
        }),
      );
    }
  }

  const clipById = new Map();
  for (const clip of timeline.clips) {
    if (clip.id == null || clip.id === '') {
      errors.push(issue('INVALID_CLIP', '클립 ID가 비어 있습니다.'));
      continue;
    }
    if (clipById.has(clip.id)) {
      errors.push(
        issue('DUPLICATE_CLIP_ID', `(클립: ${clip.id})`, {
          clipId: clip.id,
          clipIds: [clip.id],
        }),
      );
      continue;
    }
    clipById.set(clip.id, clip);
  }

  for (const clip of timeline.clips) {
    if (clip.linkedAudioId == null) continue;
    if (clip.linkedAudioId === clip.id) {
      errors.push(
        issue('SELF_LINKED_AUDIO', `(클립: ${clip.id})`, {
          clipId: clip.id,
          clipIds: [clip.id],
        }),
      );
    } else if (!clipById.has(clip.linkedAudioId)) {
      errors.push(
        issue('UNKNOWN_LINKED_AUDIO', `(클립: ${clip.id} → ${clip.linkedAudioId})`, {
          clipId: clip.id,
          clipIds: [clip.id, clip.linkedAudioId],
        }),
      );
    }
  }

  const groupIds = new Set();
  const clipGroupSeen = new Map();
  for (const group of timeline.groups) {
    if (group.id == null || group.id === '') {
      errors.push(issue('INVALID_TIMELINE', '그룹 ID가 비어 있습니다.'));
    } else if (groupIds.has(group.id)) {
      errors.push(issue('DUPLICATE_GROUP_ID', `(그룹: ${group.id})`, { groupId: group.id }));
    } else {
      groupIds.add(group.id);
    }

    if (group.clipIds.length === 0) {
      errors.push(issue('EMPTY_GROUP', `(그룹: ${group.id})`, { groupId: group.id }));
    }

    const seenInThisGroup = new Set();
    for (const clipId of group.clipIds) {
      if (seenInThisGroup.has(clipId)) {
        errors.push(
          issue('DUPLICATE_MEMBERSHIP', `(그룹: ${group.id}, 클립: ${clipId})`, {
            groupId: group.id,
            clipId,
            clipIds: [clipId],
          }),
        );
      }
      seenInThisGroup.add(clipId);

      if (!clipById.has(clipId)) {
        errors.push(
          issue('UNKNOWN_CLIP_REF', `(그룹: ${group.id}, 클립: ${clipId})`, {
            groupId: group.id,
            clipId,
            clipIds: [clipId],
          }),
        );
        continue;
      }

      const prevGroup = clipGroupSeen.get(clipId);
      if (prevGroup !== undefined && prevGroup !== group.id) {
        errors.push(
          issue(
            'DUPLICATE_MEMBERSHIP',
            `(클립: ${clipId}, 그룹: ${prevGroup}, ${group.id})`,
            { groupId: group.id, clipId, clipIds: [clipId] },
          ),
        );
      } else {
        clipGroupSeen.set(clipId, group.id);
      }

      const clip = clipById.get(clipId);
      if (clip && clip.groupId !== group.id) {
        errors.push(
          issue(
            'GROUP_MEMBERSHIP_MISMATCH',
            `(클립: ${clipId}, 클립 그룹: ${clip.groupId}, 그룹: ${group.id})`,
            { groupId: group.id, clipId, clipIds: [clipId] },
          ),
        );
      }
    }
  }

  for (const clip of timeline.clips) {
    if (clip.groupId != null && !groupIds.has(clip.groupId)) {
      errors.push(
        issue('UNKNOWN_GROUP_REF', `(클립: ${clip.id}, 그룹: ${clip.groupId})`, {
          groupId: clip.groupId,
          clipId: clip.id,
          clipIds: [clip.id],
        }),
      );
    }
  }

  errors.push(...checkLayout(timeline.clips, tracks));
  return errors;
}
