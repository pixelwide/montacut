// 연산 평가기: 그룹 이동/트림, 클립 삭제, 잠금 토글, 그룹 해제, 개별 클립 이동.
// 연산은 원자적으로 평가된다. 오류가 하나라도 있으면 타임라인을 변경하지 않는다.

import { issue, reasonMessage } from './reasons.mjs';
import {
  normalizeTimeline,
  validateTimeline,
  checkLayout,
  cloneClip,
  cloneTimeline,
  deriveGroups,
} from './model.mjs';

function clipSignature(clip) {
  return JSON.stringify([
    clip.trackId,
    clip.start,
    clip.duration,
    clip.groupId,
    clip.locked,
    clip.linkedAudioId,
  ]);
}

function computeChangedClipIds(before, after) {
  const beforeMap = new Map(before.clips.map((c) => [c.id, c]));
  const afterMap = new Map(after.clips.map((c) => [c.id, c]));
  const ids = new Set([...beforeMap.keys(), ...afterMap.keys()]);
  const changed = [];
  for (const id of ids) {
    const b = beforeMap.get(id);
    const a = afterMap.get(id);
    if (!b || !a || clipSignature(b) !== clipSignature(a)) changed.push(id);
  }
  return changed;
}

function buildResult({ operation, before, after, errors, warnings, applied }) {
  const status = errors.length > 0 ? 'error' : warnings.length > 0 ? 'warning' : 'pass';
  const primary =
    errors[0] ?? warnings[0] ?? { code: 'PASS', message: reasonMessage('PASS') };
  return {
    operation: operation ?? null,
    status,
    applied: Boolean(applied),
    reasonCode: primary.code,
    message: primary.message,
    errors,
    warnings,
    before,
    after,
    changedClipIds: computeChangedClipIds(before, after),
    summary: {
      errorCount: errors.length,
      warningCount: warnings.length,
      beforeClipCount: before.clips.length,
      afterClipCount: after.clips.length,
      beforeGroupCount: before.groups.length,
      afterGroupCount: after.groups.length,
    },
  };
}

function resolveGroup(timeline, groupId) {
  if (groupId == null || groupId === '') {
    return { error: issue('UNKNOWN_GROUP', '(그룹 ID 없음)', { groupId: groupId ?? null }) };
  }
  const group = timeline.groups.find((g) => g.id === groupId);
  if (!group) {
    return { error: issue('UNKNOWN_GROUP', `(그룹: ${groupId})`, { groupId }) };
  }
  if (group.clipIds.length === 0) {
    return { error: issue('EMPTY_GROUP', `(그룹: ${groupId})`, { groupId }) };
  }
  return { group };
}

function lockedGroupError(baseClips, group) {
  const clipMap = new Map(baseClips.map((c) => [c.id, c]));
  const lockedIds = group.clipIds.filter((id) => clipMap.get(id)?.locked === true);
  if (lockedIds.length === 0) return null;
  return issue(
    'LOCKED_CLIP_BLOCKS_GROUP',
    `(그룹: ${group.id}, 잠긴 클립: ${lockedIds.join(', ')})`,
    { groupId: group.id, clipIds: lockedIds },
  );
}

function applyDeltas({ timeline, baseClips, deltas }) {
  const errors = [];
  const trackIndex = new Map(timeline.tracks.map((t, i) => [t.id, i]));
  const nextClips = baseClips.map(cloneClip);
  for (const clip of nextClips) {
    const d = deltas.get(clip.id);
    if (!d) continue;
    const idx = trackIndex.get(clip.trackId);
    const nextIdx = idx + d.deltaTrack;
    if (nextIdx < 0 || nextIdx >= timeline.tracks.length) {
      errors.push(
        issue(
          'TRACK_SHIFT_OUT_OF_RANGE',
          `(클립: ${clip.id}, 트랙 인덱스: ${idx} → ${nextIdx})`,
          { clipId: clip.id, clipIds: [clip.id] },
        ),
      );
    } else {
      clip.trackId = timeline.tracks[nextIdx].id;
    }
    clip.start += d.deltaStart;
  }
  return { errors, nextClips };
}

function groupMove(timeline, baseClips, op) {
  const errors = [];
  const warnings = [];
  const resolved = resolveGroup(timeline, op.groupId);
  if (resolved.error) return { errors: [resolved.error], warnings, clips: baseClips };
  const { group } = resolved;

  const deltaStart = op.deltaStart ?? 0;
  const deltaTrack = op.deltaTrack ?? 0;
  if (!Number.isFinite(deltaStart)) {
    errors.push(issue('INVALID_DELTA', `(deltaStart: ${deltaStart})`));
  }
  if (!Number.isInteger(deltaTrack)) {
    errors.push(issue('INVALID_DELTA', `(deltaTrack: ${deltaTrack})`));
  }
  const lockError = lockedGroupError(baseClips, group);
  if (lockError) errors.push(lockError);
  if (errors.length > 0) return { errors, warnings, clips: baseClips };

  if (deltaStart === 0 && deltaTrack === 0) {
    return { errors: [], warnings: [issue('NO_CHANGE')], clips: baseClips };
  }

  const clipMap = new Map(baseClips.map((c) => [c.id, c]));
  const deltas = new Map();
  for (const cid of group.clipIds) {
    deltas.set(cid, { deltaStart, deltaTrack });
  }

  const linkedIds = [];
  if (deltaStart !== 0) {
    for (const cid of group.clipIds) {
      const clip = clipMap.get(cid);
      const audioId = clip.linkedAudioId;
      if (audioId == null || deltas.has(audioId)) continue;
      const audio = clipMap.get(audioId);
      if (audio.locked) {
        errors.push(
          issue('LOCKED_LINKED_AUDIO', `(클립: ${audioId})`, {
            clipId: audioId,
            clipIds: [audioId],
          }),
        );
      } else {
        deltas.set(audioId, { deltaStart, deltaTrack: 0 });
        linkedIds.push(audioId);
      }
    }
  }
  if (errors.length > 0) return { errors, warnings, clips: baseClips };

  const applied = applyDeltas({ timeline, baseClips, deltas });
  if (applied.errors.length > 0) {
    return { errors: applied.errors, warnings, clips: baseClips };
  }
  const layoutErrors = checkLayout(applied.nextClips, timeline.tracks);
  if (layoutErrors.length > 0) {
    return { errors: layoutErrors, warnings, clips: baseClips };
  }
  if (linkedIds.length > 0) {
    const unique = [...new Set(linkedIds)];
    warnings.push(
      issue('LINKED_AUDIO_MOVED', `(클립: ${unique.join(', ')})`, { clipIds: unique }),
    );
  }
  return { errors: [], warnings, clips: applied.nextClips };
}

function groupTrim(timeline, baseClips, op) {
  const errors = [];
  const warnings = [];
  const resolved = resolveGroup(timeline, op.groupId);
  if (resolved.error) return { errors: [resolved.error], warnings, clips: baseClips };
  const { group } = resolved;

  const edge = op.edge;
  const delta = op.delta;
  if (edge !== 'start' && edge !== 'end') {
    errors.push(issue('INVALID_OPERATION', `(edge: ${edge})`));
  }
  if (!Number.isFinite(delta) || delta === 0) {
    errors.push(issue('INVALID_DELTA', `(delta: ${delta})`));
  }
  const lockError = lockedGroupError(baseClips, group);
  if (lockError) errors.push(lockError);
  if (errors.length > 0) return { errors, warnings, clips: baseClips };

  const clipMap = new Map(baseClips.map((c) => [c.id, c]));
  const members = group.clipIds.map((id) => clipMap.get(id));
  const nextClips = baseClips.map(cloneClip);
  const nextMap = new Map(nextClips.map((c) => [c.id, c]));
  const deltas = new Map();
  const trimIds = new Set();
  const linkedIds = [];

  if (edge === 'start') {
    const minStart = Math.min(...members.map((c) => c.start));
    for (const cid of group.clipIds) deltas.set(cid, delta);
    for (const member of members) {
      if (member.start === minStart) trimIds.add(member.id);
    }
    for (const cid of group.clipIds) {
      const member = clipMap.get(cid);
      const audioId = member.linkedAudioId;
      if (audioId == null || deltas.has(audioId)) continue;
      const audio = clipMap.get(audioId);
      if (audio.locked) {
        errors.push(
          issue('LOCKED_LINKED_AUDIO', `(클립: ${audioId})`, {
            clipId: audioId,
            clipIds: [audioId],
          }),
        );
      } else {
        deltas.set(audioId, delta);
        linkedIds.push(audioId);
      }
    }
    if (errors.length > 0) return { errors, warnings, clips: baseClips };

    for (const id of trimIds) {
      const clip = nextMap.get(id);
      clip.duration -= delta;
    }
    for (const [id, d] of deltas) {
      const clip = nextMap.get(id);
      clip.start += d;
    }
  } else {
    const maxEnd = Math.max(...members.map((c) => c.start + c.duration));
    for (const member of members) {
      if (member.start + member.duration === maxEnd) trimIds.add(member.id);
    }
    for (const id of trimIds) {
      const clip = nextMap.get(id);
      clip.duration += delta;
    }
  }

  const invalidIds = [...trimIds].filter((id) => !(nextMap.get(id).duration > 0));
  if (invalidIds.length > 0) {
    return {
      errors: [
        issue('TRIM_INVALID_DURATION', `(클립: ${invalidIds.join(', ')})`, {
          clipIds: invalidIds,
        }),
      ],
      warnings,
      clips: baseClips,
    };
  }

  const layoutErrors = checkLayout(nextClips, timeline.tracks, { trimClipIds: trimIds });
  if (layoutErrors.length > 0) {
    return { errors: layoutErrors, warnings, clips: baseClips };
  }
  if (linkedIds.length > 0) {
    const unique = [...new Set(linkedIds)];
    warnings.push(
      issue('LINKED_AUDIO_MOVED', `(클립: ${unique.join(', ')})`, { clipIds: unique }),
    );
  }
  return { errors: [], warnings, clips: nextClips };
}

function clipDelete(timeline, baseClips, op) {
  const target = baseClips.find((c) => c.id === op.clipId);
  if (!target) {
    return {
      errors: [
        issue('UNKNOWN_CLIP_REF', `(클립: ${op.clipId})`, {
          clipId: op.clipId ?? null,
          clipIds: [op.clipId],
        }),
      ],
      warnings: [],
      clips: baseClips,
    };
  }
  if (target.locked) {
    return {
      errors: [
        issue('LOCKED_CLIP', `(클립: ${target.id})`, {
          clipId: target.id,
          clipIds: [target.id],
        }),
      ],
      warnings: [],
      clips: baseClips,
    };
  }

  const warnings = [
    issue('CLIP_DELETED', `(클립: ${target.id})`, {
      clipId: target.id,
      clipIds: [target.id],
    }),
  ];
  const nextClips = baseClips.filter((c) => c.id !== target.id).map(cloneClip);

  const detached = [];
  for (const clip of nextClips) {
    if (clip.linkedAudioId === target.id) {
      clip.linkedAudioId = null;
      detached.push(clip.id);
    }
  }
  if (target.linkedAudioId != null) {
    warnings.push(
      issue(
        'LINKED_AUDIO_DETACHED',
        `(삭제된 클립: ${target.id}, 남은 오디오: ${target.linkedAudioId})`,
        { clipIds: [target.id, target.linkedAudioId] },
      ),
    );
  }
  if (detached.length > 0) {
    warnings.push(
      issue('LINKED_AUDIO_DETACHED', `(연결 해제된 클립: ${detached.join(', ')})`, {
        clipIds: detached,
      }),
    );
  }
  if (target.groupId != null) {
    const remaining = nextClips.some((c) => c.groupId === target.groupId);
    if (!remaining) {
      warnings.push(
        issue('GROUP_REMOVED_EMPTY', `(그룹: ${target.groupId})`, {
          groupId: target.groupId,
        }),
      );
    }
  }

  const layoutErrors = checkLayout(nextClips, timeline.tracks);
  if (layoutErrors.length > 0) {
    return { errors: layoutErrors, warnings: [], clips: baseClips };
  }
  return { errors: [], warnings, clips: nextClips };
}

function lockToggle(timeline, baseClips, op) {
  const clip = baseClips.find((c) => c.id === op.clipId);
  if (!clip) {
    return {
      errors: [
        issue('UNKNOWN_CLIP_REF', `(클립: ${op.clipId})`, {
          clipId: op.clipId ?? null,
          clipIds: [op.clipId],
        }),
      ],
      warnings: [],
      clips: baseClips,
    };
  }
  if (op.locked !== undefined && typeof op.locked !== 'boolean') {
    return {
      errors: [issue('INVALID_OPERATION', '(locked 는 불리언이어야 합니다.)')],
      warnings: [],
      clips: baseClips,
    };
  }

  const nextLocked = typeof op.locked === 'boolean' ? op.locked : !clip.locked;
  const nextClips = baseClips.map(cloneClip);
  const next = nextClips.find((c) => c.id === clip.id);
  if (next.locked === nextLocked) {
    return {
      errors: [],
      warnings: [
        issue('NO_CHANGE', `(클립: ${clip.id})`, { clipId: clip.id, clipIds: [clip.id] }),
      ],
      clips: nextClips,
    };
  }
  next.locked = nextLocked;
  const warnings = [];
  if (nextLocked && next.groupId != null) {
    warnings.push(
      issue('GROUP_LOCK_IMPACT', `(클립: ${clip.id}, 그룹: ${next.groupId})`, {
        clipId: clip.id,
        groupId: next.groupId,
      }),
    );
  }
  return { errors: [], warnings, clips: nextClips };
}

function groupUngroup(timeline, baseClips, op) {
  const resolved = resolveGroup(timeline, op.groupId);
  if (resolved.error) {
    return { errors: [resolved.error], warnings: [], clips: baseClips };
  }
  const { group } = resolved;
  const nextClips = baseClips.map(cloneClip);
  for (const clip of nextClips) {
    if (clip.groupId === group.id) clip.groupId = null;
  }
  return {
    errors: [],
    warnings: [
      issue('GROUP_DISSOLVED', `(그룹: ${group.id})`, {
        groupId: group.id,
        clipIds: [...group.clipIds],
      }),
    ],
    clips: nextClips,
  };
}

function clipMove(timeline, baseClips, op) {
  const errors = [];
  const warnings = [];
  const target = baseClips.find((c) => c.id === op.clipId);
  if (!target) {
    errors.push(
      issue('UNKNOWN_CLIP_REF', `(클립: ${op.clipId})`, {
        clipId: op.clipId ?? null,
        clipIds: [op.clipId],
      }),
    );
  }
  if (target && target.groupId != null) {
    errors.push(
      issue('CLIP_IN_GROUP', `(클립: ${target.id}, 그룹: ${target.groupId})`, {
        clipId: target.id,
        groupId: target.groupId,
        clipIds: [target.id],
      }),
    );
  }
  if (target && target.locked) {
    errors.push(
      issue('LOCKED_CLIP', `(클립: ${target.id})`, {
        clipId: target.id,
        clipIds: [target.id],
      }),
    );
  }
  const deltaStart = op.deltaStart ?? 0;
  const deltaTrack = op.deltaTrack ?? 0;
  if (!Number.isFinite(deltaStart)) {
    errors.push(issue('INVALID_DELTA', `(deltaStart: ${deltaStart})`));
  }
  if (!Number.isInteger(deltaTrack)) {
    errors.push(issue('INVALID_DELTA', `(deltaTrack: ${deltaTrack})`));
  }
  if (errors.length > 0) return { errors, warnings, clips: baseClips };

  if (deltaStart === 0 && deltaTrack === 0) {
    return { errors: [], warnings: [issue('NO_CHANGE')], clips: baseClips };
  }

  const clipMap = new Map(baseClips.map((c) => [c.id, c]));
  const deltas = new Map([[target.id, { deltaStart, deltaTrack }]]);
  const linkedIds = [];
  if (deltaStart !== 0 && target.linkedAudioId != null) {
    const audioId = target.linkedAudioId;
    if (!deltas.has(audioId)) {
      const audio = clipMap.get(audioId);
      if (audio.locked) {
        errors.push(
          issue('LOCKED_LINKED_AUDIO', `(클립: ${audioId})`, {
            clipId: audioId,
            clipIds: [audioId],
          }),
        );
      } else {
        deltas.set(audioId, { deltaStart, deltaTrack: 0 });
        linkedIds.push(audioId);
      }
    }
  }
  if (errors.length > 0) return { errors, warnings, clips: baseClips };

  const applied = applyDeltas({ timeline, baseClips, deltas });
  if (applied.errors.length > 0) {
    return { errors: applied.errors, warnings, clips: baseClips };
  }
  const layoutErrors = checkLayout(applied.nextClips, timeline.tracks);
  if (layoutErrors.length > 0) {
    return { errors: layoutErrors, warnings, clips: baseClips };
  }
  if (linkedIds.length > 0) {
    const unique = [...new Set(linkedIds)];
    warnings.push(
      issue('LINKED_AUDIO_MOVED', `(클립: ${unique.join(', ')})`, { clipIds: unique }),
    );
  }
  return { errors: [], warnings, clips: applied.nextClips };
}

function dispatch(timeline, operation) {
  const baseClips = timeline.clips.map(cloneClip);
  if (!operation || typeof operation !== 'object') {
    return {
      errors: [issue('INVALID_OPERATION', '(연산이 객체가 아닙니다.)')],
      warnings: [],
      clips: baseClips,
    };
  }
  switch (operation.type) {
    case 'group.move':
      return groupMove(timeline, baseClips, operation);
    case 'group.trim':
      return groupTrim(timeline, baseClips, operation);
    case 'clip.delete':
      return clipDelete(timeline, baseClips, operation);
    case 'lock.toggle':
      return lockToggle(timeline, baseClips, operation);
    case 'group.ungroup':
      return groupUngroup(timeline, baseClips, operation);
    case 'clip.move':
      return clipMove(timeline, baseClips, operation);
    default:
      return {
        errors: [issue('INVALID_OPERATION', `(type: ${operation.type})`)],
        warnings: [],
        clips: baseClips,
      };
  }
}

/**
 * 타임라인과 연산 요청을 평가해 결과 객체를 반환한다.
 * 오류가 있으면 applied=false 이고 after 는 before 와 동일하다(부분 적용 금지).
 */
export function evaluateOperation(timelineInput, operation) {
  const { timeline: normalized, errors: normalizeErrors } = normalizeTimeline(timelineInput);
  const validationErrors = validateTimeline(normalized);
  const before = cloneTimeline(normalized);
  const inputErrors = [...normalizeErrors, ...validationErrors];

  if (inputErrors.length > 0) {
    return buildResult({
      operation,
      before,
      after: cloneTimeline(before),
      errors: inputErrors,
      warnings: [],
      applied: false,
    });
  }

  const outcome = dispatch(normalized, operation);
  if (outcome.errors.length > 0) {
    return buildResult({
      operation,
      before,
      after: cloneTimeline(before),
      errors: outcome.errors,
      warnings: [],
      applied: false,
    });
  }

  const afterClips = outcome.clips;
  const finalErrors = checkLayout(afterClips, normalized.tracks);
  if (finalErrors.length > 0) {
    return buildResult({
      operation,
      before,
      after: cloneTimeline(before),
      errors: finalErrors,
      warnings: [],
      applied: false,
    });
  }

  const after = {
    tracks: normalized.tracks.map((t) => ({ id: t.id, name: t.name, length: t.length })),
    clips: afterClips.map(cloneClip),
    groups: deriveGroups(
      afterClips,
      normalized.groups.map((g) => g.id),
    ).filter((g) => g.clipIds.length > 0),
  };

  return buildResult({
    operation,
    before,
    after,
    errors: [],
    warnings: outcome.warnings,
    applied: true,
  });
}
