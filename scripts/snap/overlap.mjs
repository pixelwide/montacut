import { MIN_CLIP_DURATION_MS, POLICIES } from './constants.mjs';
import { ValidationError } from './validate.mjs';

function cloneClips(clips) {
  return clips.map((clip) => ({ ...clip }));
}

export function intervalsOverlap(aStartMs, aDurationMs, bStartMs, bDurationMs) {
  const aEndMs = aStartMs + aDurationMs;
  const bEndMs = bStartMs + bDurationMs;
  return aStartMs < bEndMs && bStartMs < aEndMs;
}

export function findOverlappingClipIds(clips, trackId, excludeClipId, startMs, durationMs) {
  return clips
    .filter(
      (clip) =>
        clip.trackId === trackId &&
        clip.id !== excludeClipId &&
        intervalsOverlap(startMs, durationMs, clip.startMs, clip.durationMs),
    )
    .sort((a, b) => a.startMs - b.startMs || a.id.localeCompare(b.id))
    .map((clip) => clip.id);
}

function findAnyTrackOverlap(clips, trackId) {
  const sameTrack = clips
    .filter((clip) => clip.trackId === trackId)
    .sort((a, b) => a.startMs - b.startMs || a.id.localeCompare(b.id));
  for (let i = 1; i < sameTrack.length; i += 1) {
    const prev = sameTrack[i - 1];
    const curr = sameTrack[i];
    if (curr.startMs < prev.startMs + prev.durationMs) {
      return [prev.id, curr.id];
    }
  }
  return null;
}

function computeChanges(originalClips, finalClips) {
  const finalById = new Map(finalClips.map((clip) => [clip.id, clip]));
  const changes = [];
  for (const original of originalClips) {
    const final = finalById.get(original.id);
    if (!final) continue;
    if (final.startMs === original.startMs && final.durationMs === original.durationMs) {
      continue;
    }
    let type = 'move';
    if (final.durationMs !== original.durationMs) {
      type = final.startMs === original.startMs ? 'trim-end' : 'trim-start';
    }
    changes.push({
      clipId: original.id,
      type,
      fromStartMs: original.startMs,
      toStartMs: final.startMs,
      fromDurationMs: original.durationMs,
      toDurationMs: final.durationMs,
      deltaMs: final.startMs - original.startMs,
    });
  }
  return changes;
}

function failure(clips, policy, reason, message, extra = {}) {
  return {
    ok: false,
    policy,
    reason,
    message,
    overlappingClipIds: [],
    lockedClipId: null,
    changes: [],
    clips: cloneClips(clips),
    ...extra,
  };
}

function resolveReject({ clips, movingClipId, startMs, durationMs, policy }) {
  const work = cloneClips(clips);
  const moving = work.find((clip) => clip.id === movingClipId);
  moving.startMs = startMs;
  const overlappingClipIds = findOverlappingClipIds(
    work,
    moving.trackId,
    moving.id,
    startMs,
    durationMs,
  );
  if (overlappingClipIds.length > 0) {
    return failure(
      clips,
      policy,
      'overlap',
      `이동 후 같은 트랙 클립과 겹칩니다: ${overlappingClipIds.join(', ')}`,
      { overlappingClipIds },
    );
  }
  return {
    ok: true,
    policy,
    reason: null,
    message: '겹침 없이 이동할 수 있습니다.',
    overlappingClipIds: [],
    lockedClipId: null,
    changes: computeChanges(clips, work),
    clips: work,
  };
}

function resolvePush({ clips, movingClipId, startMs, durationMs, policy }) {
  const work = cloneClips(clips);
  const moving = work.find((clip) => clip.id === movingClipId);
  moving.startMs = startMs;
  const movingEndMs = startMs + durationMs;
  const movingTrackId = moving.trackId;

  const sameTrackOthers = work
    .filter((clip) => clip.trackId === movingTrackId && clip.id !== moving.id)
    .sort((a, b) => a.startMs - b.startMs || a.id.localeCompare(b.id));

  const overlappingMoving = sameTrackOthers.filter((clip) =>
    intervalsOverlap(startMs, durationMs, clip.startMs, clip.durationMs),
  );

  for (const clip of overlappingMoving) {
    if (clip.locked) {
      return failure(
        clips,
        policy,
        'locked-obstacle',
        `밀어낼 클립이 잠겨 있습니다: ${clip.id}`,
        {
          lockedClipId: clip.id,
          overlappingClipIds: overlappingMoving.map((item) => item.id),
        },
      );
    }
    clip.startMs = movingEndMs;
  }

  // 왼쪽에서 오른쪽으로 스윕하며 밀려난 클립이 다음 클립을 연쇄적으로 밀어낸다.
  const sorted = work
    .filter((clip) => clip.trackId === movingTrackId)
    .sort((a, b) => a.startMs - b.startMs || a.id.localeCompare(b.id));

  let prevEndMs = -Infinity;
  for (const clip of sorted) {
    if (clip.id === moving.id) {
      prevEndMs = Math.max(prevEndMs, clip.startMs + clip.durationMs);
      continue;
    }
    if (clip.startMs < prevEndMs) {
      if (clip.locked) {
        return failure(
          clips,
          policy,
          'locked-obstacle',
          `밀어낼 클립이 잠겨 있습니다: ${clip.id}`,
          {
            lockedClipId: clip.id,
            overlappingClipIds: [clip.id],
          },
        );
      }
      clip.startMs = prevEndMs;
    }
    prevEndMs = Math.max(prevEndMs, clip.startMs + clip.durationMs);
  }

  return {
    ok: true,
    policy,
    reason: null,
    message: '겹치는 클립을 최소 이동으로 밀어냈습니다.',
    overlappingClipIds: [],
    lockedClipId: null,
    changes: computeChanges(clips, work),
    clips: work,
  };
}

function resolveTrimNeighbor({
  clips,
  movingClipId,
  startMs,
  durationMs,
  policy,
  minClipDurationMs,
}) {
  const work = cloneClips(clips);
  const moving = work.find((clip) => clip.id === movingClipId);
  moving.startMs = startMs;
  const movingEndMs = startMs + durationMs;
  const movingTrackId = moving.trackId;

  const sameTrackOthers = work
    .filter((clip) => clip.trackId === movingTrackId && clip.id !== moving.id)
    .sort((a, b) => a.startMs - b.startMs || a.id.localeCompare(b.id));

  for (const clip of sameTrackOthers) {
    const clipStartMs = clip.startMs;
    const clipEndMs = clip.startMs + clip.durationMs;
    const overlapsMoving = intervalsOverlap(startMs, durationMs, clipStartMs, clip.durationMs);
    if (!overlapsMoving) continue;

    if (clipStartMs < startMs) {
      // 왼쪽 이웃: 끝을 이동 클립 시작에 맞춰 자른다.
      if (clip.locked) {
        return failure(
          clips,
          policy,
          'locked-obstacle',
          `자를 이웃 클립이 잠겨 있습니다: ${clip.id}`,
          { lockedClipId: clip.id, overlappingClipIds: [clip.id] },
        );
      }
      const newDurationMs = startMs - clipStartMs;
      if (newDurationMs < minClipDurationMs) {
        return failure(
          clips,
          policy,
          'min-duration',
          `이웃 클립을 자르면 최소 길이 ${minClipDurationMs}ms 미만이 됩니다: ${clip.id} (${newDurationMs}ms)`,
          { overlappingClipIds: [clip.id] },
        );
      }
      clip.durationMs = newDurationMs;
    } else {
      // 오른쪽 이웃: 시작을 이동 클립 끝에 맞춰 앞부분을 잘라낸다.
      if (clip.locked) {
        return failure(
          clips,
          policy,
          'locked-obstacle',
          `자를 이웃 클립이 잠겨 있습니다: ${clip.id}`,
          { lockedClipId: clip.id, overlappingClipIds: [clip.id] },
        );
      }
      const newStartMs = movingEndMs;
      const newDurationMs = clipEndMs - newStartMs;
      if (newDurationMs < minClipDurationMs) {
        return failure(
          clips,
          policy,
          'min-duration',
          `이웃 클립을 자르면 최소 길이 ${minClipDurationMs}ms 미만이 됩니다: ${clip.id} (${newDurationMs}ms)`,
          { overlappingClipIds: [clip.id] },
        );
      }
      clip.startMs = newStartMs;
      clip.durationMs = newDurationMs;
    }
  }

  const remainingOverlap = findAnyTrackOverlap(work, movingTrackId);
  if (remainingOverlap) {
    return failure(
      clips,
      policy,
      'unresolved-overlap',
      `트림 후에도 같은 트랙에 겹침이 남아 있습니다: ${remainingOverlap.join(', ')}`,
      { overlappingClipIds: remainingOverlap },
    );
  }

  return {
    ok: true,
    policy,
    reason: null,
    message: '겹치는 이웃 클립의 끝을 잘라 맞췄습니다.',
    overlappingClipIds: [],
    lockedClipId: null,
    changes: computeChanges(clips, work),
    clips: work,
  };
}

export function resolvePolicy({
  clips,
  movingClipId,
  startMs,
  durationMs,
  policy,
  minClipDurationMs = MIN_CLIP_DURATION_MS,
}) {
  if (!POLICIES.includes(policy)) {
    throw new ValidationError(
      'INVALID_POLICY',
      `정책은 reject, push, trim-neighbor 중 하나여야 합니다: ${String(policy)}`,
    );
  }
  if (policy === 'reject') {
    return resolveReject({ clips, movingClipId, startMs, durationMs, policy });
  }
  if (policy === 'push') {
    return resolvePush({ clips, movingClipId, startMs, durationMs, policy });
  }
  return resolveTrimNeighbor({
    clips,
    movingClipId,
    startMs,
    durationMs,
    policy,
    minClipDurationMs,
  });
}
