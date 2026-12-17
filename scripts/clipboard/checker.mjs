// 몬타컷 타임라인 복사·붙여넣기·복제 연산 정합 검사기.
// 입력: { timeline, clipboard, request } → 판정 결과 객체.

import { makeIssue, reasonMessage } from './reasons.mjs';
import {
  findOverlaps,
  isPlainObject,
  normalizeGroupId,
  normalizeTimeline,
  subtractIntervals,
  summarizeTimeline,
  validateClipShape,
  validateTimeline,
} from './model.mjs';

export const MODES = ['overwrite', 'ripple-insert', 'duplicate'];
export const ID_STRATEGIES = ['keep', 'suffix', 'prefix', 'template'];

export function normalizeIdRule(rule) {
  if (rule == null) return { strategy: 'suffix', suffix: '-copy' };
  if (!isPlainObject(rule)) return rule;
  const strategy = rule.strategy ?? 'suffix';
  if (strategy === 'keep') return { strategy: 'keep' };
  if (strategy === 'suffix') return { strategy, suffix: rule.suffix ?? '-copy' };
  if (strategy === 'prefix') return { strategy, prefix: rule.prefix ?? 'copy-' };
  if (strategy === 'template') return { strategy, template: rule.template ?? '{id}-{index}' };
  return { strategy };
}

export function validateIdRule(rule) {
  const issues = [];
  if (rule == null) return issues;
  if (!isPlainObject(rule)) {
    issues.push(makeIssue('INVALID_ID_RULE', 'idRule 이 객체가 아닙니다.'));
    return issues;
  }
  const strategy = rule.strategy ?? 'suffix';
  if (!ID_STRATEGIES.includes(strategy)) {
    issues.push(makeIssue('INVALID_ID_RULE', `알 수 없는 전략: ${strategy}`, { strategy }));
    return issues;
  }
  if (strategy === 'suffix' && rule.suffix != null && typeof rule.suffix !== 'string') {
    issues.push(makeIssue('INVALID_ID_RULE', 'suffix 는 문자열이어야 합니다.'));
  }
  if (strategy === 'prefix' && rule.prefix != null && typeof rule.prefix !== 'string') {
    issues.push(makeIssue('INVALID_ID_RULE', 'prefix 는 문자열이어야 합니다.'));
  }
  if (strategy === 'template') {
    if (typeof rule.template !== 'string' || rule.template.length === 0) {
      issues.push(makeIssue('INVALID_ID_RULE', 'template 은 비어 있지 않은 문자열이어야 합니다.'));
    }
  }
  return issues;
}

export function generateClipId(oldId, index, idRule) {
  const rule = normalizeIdRule(idRule);
  switch (rule.strategy) {
    case 'keep':
      return oldId;
    case 'prefix':
      return `${rule.prefix}${oldId}`;
    case 'template':
      return rule.template
        .replaceAll('{id}', oldId)
        .replaceAll('{index}', String(index))
        .replaceAll('{n}', String(index));
    case 'suffix':
    default:
      return `${oldId}${rule.suffix}`;
  }
}

function validateRequest(request) {
  const issues = [];
  if (!isPlainObject(request)) {
    issues.push(makeIssue('INVALID_REQUEST', '요청이 객체가 아닙니다.'));
    return issues;
  }
  if (!Number.isInteger(request.targetFrame)) {
    issues.push(makeIssue('INVALID_REQUEST', 'targetFrame 이 정수가 아닙니다.', {
      field: 'targetFrame',
    }));
  }
  if (request.trackOffset != null && !Number.isInteger(request.trackOffset)) {
    issues.push(makeIssue('INVALID_REQUEST', 'trackOffset 이 정수가 아닙니다.', {
      field: 'trackOffset',
    }));
  }
  if (!MODES.includes(request.mode)) {
    issues.push(makeIssue('INVALID_REQUEST', `알 수 없는 모드: ${request.mode}`, {
      field: 'mode',
    }));
  }
  const nowRaw = request.now ?? request.pastedAt;
  if (nowRaw != null && !Number.isFinite(nowRaw)) {
    issues.push(makeIssue('INVALID_REQUEST', 'now/pastedAt 이 숫자가 아닙니다.', {
      field: 'now',
    }));
  }
  issues.push(...validateIdRule(request.idRule));
  return issues;
}

function normalizeClipboard(clipboard) {
  const clips = (Array.isArray(clipboard?.clips) ? clipboard.clips : []).map((clip) => ({
    id: typeof clip?.id === 'string' ? clip.id : '',
    trackId: typeof clip?.trackId === 'string' ? clip.trackId : '',
    start: clip?.start,
    end: clip?.end,
    sourceIn: clip?.sourceIn,
    sourceOut: clip?.sourceOut,
    groupId: normalizeGroupId(clip?.groupId),
    locked: Boolean(clip?.locked),
  }));
  return {
    clips,
    anchorFrame: clipboard?.anchorFrame,
    copiedAt: clipboard?.copiedAt,
    expiresAt: clipboard?.expiresAt ?? null,
    ttlMs: clipboard?.ttlMs ?? null,
  };
}

function validateClipboard(clipboard, trackIds, effectiveNow) {
  const issues = [];
  let expired = false;
  if (!isPlainObject(clipboard)) {
    issues.push(makeIssue('EMPTY_CLIPBOARD', '클립보드가 없습니다.'));
    return { issues, expired };
  }
  if (!Array.isArray(clipboard.clips) || clipboard.clips.length === 0) {
    issues.push(makeIssue('EMPTY_CLIPBOARD', '클립보드 clips 가 비어 있습니다.'));
  }
  if (!Number.isInteger(clipboard.anchorFrame)) {
    issues.push(makeIssue('INVALID_CLIPBOARD', 'anchorFrame 이 정수가 아닙니다.'));
  }
  if (!Number.isFinite(clipboard.copiedAt)) {
    issues.push(makeIssue('INVALID_CLIPBOARD', 'copiedAt 이 숫자가 아닙니다.'));
  }
  if (clipboard.expiresAt != null && !Number.isFinite(clipboard.expiresAt)) {
    issues.push(makeIssue('INVALID_CLIPBOARD', 'expiresAt 이 숫자가 아닙니다.'));
  }
  if (clipboard.ttlMs != null && (!Number.isFinite(clipboard.ttlMs) || clipboard.ttlMs < 0)) {
    issues.push(makeIssue('INVALID_CLIPBOARD', 'ttlMs 가 0 이상의 숫자가 아닙니다.'));
  }

  const clips = Array.isArray(clipboard.clips) ? clipboard.clips : [];
  const seenIds = new Set();
  for (const clip of clips) {
    issues.push(...validateClipShape(clip, '클립보드 클립'));
    if (!isPlainObject(clip)) continue;
    if (typeof clip.id === 'string' && clip.id.length > 0) {
      if (seenIds.has(clip.id)) {
        issues.push(
          makeIssue('DUPLICATE_CLIP_ID', `클립보드 클립 ID: ${clip.id}`, {
            clipId: clip.id,
            source: 'clipboard',
          }),
        );
      } else {
        seenIds.add(clip.id);
      }
    }
    if (
      typeof clip.trackId === 'string' &&
      clip.trackId.length > 0 &&
      !trackIds.has(clip.trackId)
    ) {
      issues.push(
        makeIssue('UNKNOWN_TRACK_REF', `클립보드 클립 ${clip.id ?? '?'} → ${clip.trackId}`, {
          clipId: typeof clip.id === 'string' ? clip.id : null,
          trackId: clip.trackId,
          source: 'clipboard',
        }),
      );
    }
  }

  if (
    clips.length > 0 &&
    Number.isFinite(clipboard.copiedAt) &&
    Number.isFinite(effectiveNow)
  ) {
    if (Number.isFinite(clipboard.expiresAt) && effectiveNow > clipboard.expiresAt) {
      expired = true;
      issues.push(
        makeIssue(
          'CLIPBOARD_EXPIRED',
          `now=${effectiveNow} > expiresAt=${clipboard.expiresAt}`,
          { now: effectiveNow, expiresAt: clipboard.expiresAt },
        ),
      );
    } else if (
      Number.isFinite(clipboard.ttlMs) &&
      effectiveNow - clipboard.copiedAt > clipboard.ttlMs
    ) {
      expired = true;
      issues.push(
        makeIssue(
          'CLIPBOARD_EXPIRED',
          `now=${effectiveNow}, copiedAt=${clipboard.copiedAt}, ttlMs=${clipboard.ttlMs}`,
          { now: effectiveNow, copiedAt: clipboard.copiedAt, ttlMs: clipboard.ttlMs },
        ),
      );
    }
  }

  return { issues, expired };
}

function makeEmptyChecks() {
  return {
    clipboard: {
      empty: false,
      expired: false,
      clipsCount: 0,
      anchorFrame: null,
      delta: null,
    },
    overlap: { ok: true, pairs: [] },
    lockedTracks: { ok: true, hits: [] },
    lockedClips: { ok: true, hits: [] },
    negativeFrames: { ok: true, hits: [] },
    sourceRange: { ok: true, hits: [] },
    groups: { ok: true, preserved: [], broken: [], merged: [] },
    ripple: {
      mode: false,
      insertionStart: null,
      insertionEnd: null,
      span: null,
      expectedShift: null,
      shifted: [],
      shiftConsistent: true,
      mismatches: [],
    },
    overwrite: {
      affected: [],
      splitCount: 0,
      trimmedCount: 0,
      removedCount: 0,
    },
    ids: { ok: true, generated: [], collisions: [] },
  };
}

/**
 * 붙여넣기 요청을 평가한다.
 * @param {{timeline: object, clipboard: object, request: object}} input
 */
export function evaluatePaste(input) {
  const rawTimeline = input?.timeline;
  const rawClipboard = input?.clipboard;
  const rawRequest = input?.request;

  const errors = [];
  const warnings = [];
  const checks = makeEmptyChecks();

  // ---- 1. 입력 검증 ----
  const timelineIssues = validateTimeline(rawTimeline);
  errors.push(...timelineIssues);

  const requestIssues = validateRequest(rawRequest);
  errors.push(...requestIssues);

  const timelineNorm = normalizeTimeline(rawTimeline);
  const originalTracks = timelineNorm.tracks;
  const originalClips = timelineNorm.clips;
  const trackIds = new Set(originalTracks.map((track) => track.id));
  const trackIndexById = new Map(originalTracks.map((track, index) => [track.id, index]));

  const clipboardNorm = normalizeClipboard(rawClipboard);
  const effectiveNow =
    Number.isFinite(rawRequest?.now)
      ? rawRequest.now
      : Number.isFinite(rawRequest?.pastedAt)
        ? rawRequest.pastedAt
        : Number.isFinite(rawClipboard?.copiedAt)
          ? rawClipboard.copiedAt
          : null;

  const clipboardCheck = validateClipboard(rawClipboard, trackIds, effectiveNow);
  errors.push(...clipboardCheck.issues);

  checks.clipboard.empty = clipboardNorm.clips.length === 0;
  checks.clipboard.expired = clipboardCheck.expired;
  checks.clipboard.clipsCount = clipboardNorm.clips.length;
  checks.clipboard.anchorFrame = Number.isInteger(clipboardNorm.anchorFrame)
    ? clipboardNorm.anchorFrame
    : null;

  const idRule = normalizeIdRule(rawRequest?.idRule);
  const trackOffset = rawRequest?.trackOffset ?? 0;
  const mode = rawRequest?.mode;

  const blockingCodes = new Set([
    'INVALID_TIMELINE',
    'INVALID_TRACK',
    'DUPLICATE_TRACK_ID',
    'INVALID_CLIP',
    'DUPLICATE_CLIP_ID',
    'UNKNOWN_TRACK_REF',
    'INVALID_CLIP_NUMBER',
    'INVALID_CLIP_RANGE',
  ]);
  const hasBlockingError = errors.some((issue) => blockingCodes.has(issue.code));

  const timelineGeometryOk = originalClips.every(
    (clip) =>
      Number.isInteger(clip.start) &&
      Number.isInteger(clip.end) &&
      clip.end > clip.start &&
      typeof clip.trackId === 'string' &&
      trackIds.has(clip.trackId),
  );
  const clipboardGeometryOk =
    clipboardNorm.clips.length > 0 &&
    clipboardNorm.clips.every(
      (clip) =>
        Number.isInteger(clip.start) &&
        Number.isInteger(clip.end) &&
        clip.end > clip.start &&
        Number.isInteger(clip.sourceIn) &&
        Number.isInteger(clip.sourceOut) &&
        typeof clip.trackId === 'string' &&
        trackIds.has(clip.trackId),
    );
  const requestGeometryOk =
    isPlainObject(rawRequest) &&
    Number.isInteger(rawRequest.targetFrame) &&
    Number.isInteger(trackOffset) &&
    MODES.includes(mode) &&
    requestIssues.length === 0;
  const computable =
    !hasBlockingError &&
    timelineGeometryOk &&
    clipboardGeometryOk &&
    requestGeometryOk &&
    Number.isInteger(clipboardNorm.anchorFrame);

  const originalIds = new Set(originalClips.map((clip) => clip.id));
  const originalClipById = new Map(originalClips.map((clip) => [clip.id, clip]));
  const existingGroups = new Map();
  for (const clip of originalClips) {
    if (!clip.groupId) continue;
    if (!existingGroups.has(clip.groupId)) existingGroups.set(clip.groupId, []);
    existingGroups.get(clip.groupId).push(clip.id);
  }

  let generatedClips = [];
  let pastedPublic = [];
  let candidateClips = null;
  let placementOk = false;
  let delta = null;

  if (computable) {
    delta = rawRequest.targetFrame - clipboardNorm.anchorFrame;
    checks.clipboard.delta = delta;
    placementOk = true;

    // ---- 2. 붙여넣을 클립 생성 (ID 규칙, 트랙 오프셋, 앵커 이동) ----
    const usedIds = new Set(originalIds);
    const seenGenerated = new Map();
    const pastedGroupMembers = new Map();

    for (let i = 0; i < clipboardNorm.clips.length; i += 1) {
      const src = clipboardNorm.clips[i];
      const newId = generateClipId(src.id, i + 1, idRule);
      const index = i + 1;

      if (originalIds.has(newId)) {
        checks.ids.collisions.push({
          id: newId,
          sourceId: src.id,
          kind: 'existing',
          index,
        });
      }
      if (seenGenerated.has(newId)) {
        checks.ids.collisions.push({
          id: newId,
          sourceId: src.id,
          kind: 'duplicate',
          index,
          firstSourceId: seenGenerated.get(newId),
        });
      } else {
        seenGenerated.set(newId, src.id);
      }
      usedIds.add(newId);
      checks.ids.generated.push({ sourceId: src.id, newId, index });

      const srcTrackIndex = trackIndexById.get(src.trackId);
      const targetTrackIndex = srcTrackIndex + trackOffset;
      let targetTrackId = null;
      if (targetTrackIndex < 0 || targetTrackIndex >= originalTracks.length) {
        placementOk = false;
        errors.push(
          makeIssue(
            'TRACK_SHIFT_OUT_OF_RANGE',
            `클립 ${newId}: 트랙 인덱스 ${targetTrackIndex} (트랙 수 ${originalTracks.length})`,
            {
              clipId: newId,
              sourceId: src.id,
              trackIndex: targetTrackIndex,
            },
          ),
        );
      } else {
        targetTrackId = originalTracks[targetTrackIndex].id;
      }

      const start = src.start + delta;
      const end = src.end + delta;
      const clip = {
        id: newId,
        trackId: targetTrackId,
        start,
        end,
        sourceIn: src.sourceIn,
        sourceOut: src.sourceOut,
        groupId: src.groupId,
        locked: src.locked,
      };
      generatedClips.push(clip);

      if (start < 0 || end < 0) {
        errors.push(
          makeIssue('NEGATIVE_FRAME', `붙여넣은 클립 ${newId}: ${start}..${end}`, {
            clipId: newId,
            sourceId: src.id,
            fields: { start, end },
          }),
        );
      }

      if (src.groupId) {
        if (!pastedGroupMembers.has(src.groupId)) pastedGroupMembers.set(src.groupId, []);
        pastedGroupMembers.get(src.groupId).push({ clip, source: src });
      }
    }

    for (const collision of checks.ids.collisions) {
      errors.push(
        makeIssue(
          'ID_COLLISION',
          `${collision.id} (${
            collision.kind === 'existing'
              ? '기존 클립과 충돌'
              : `생성 ID 중복: ${collision.firstSourceId}`
          })`,
          {
            clipId: collision.id,
            sourceId: collision.sourceId,
            kind: collision.kind,
          },
        ),
      );
    }
    checks.ids.ok = checks.ids.collisions.length === 0;

    // 잠긴 트랙 침범
    for (const clip of generatedClips) {
      if (!clip.trackId) continue;
      const track = originalTracks[trackIndexById.get(clip.trackId)];
      if (track?.locked) {
        errors.push(
          makeIssue('LOCKED_TRACK_INTRUSION', `클립 ${clip.id} → 잠긴 트랙 ${track.id}`, {
            clipId: clip.id,
            trackId: track.id,
          }),
        );
      }
    }

    // 붙여넣은 그룹의 상대 오프셋 보존 검사
    for (const [groupId, entries] of pastedGroupMembers) {
      const deltas = entries.map(({ clip, source }) => ({
        clipId: clip.id,
        sourceId: source.id,
        delta: clip.start - source.start,
      }));
      const uniqueDeltas = new Set(deltas.map((entry) => entry.delta));
      if (uniqueDeltas.size > 1) {
        errors.push(
          makeIssue(
            'GROUP_OFFSET_BROKEN',
            `그룹 ${groupId}: 이동량 ${[...uniqueDeltas].join(', ')}`,
            { groupId, deltas },
          ),
        );
      } else {
        checks.groups.preserved.push({
          groupId,
          clipIds: entries.map(({ clip }) => clip.id),
          delta: deltas[0].delta,
        });
      }
      if (existingGroups.has(groupId)) {
        const existingClipIds = existingGroups.get(groupId);
        const pastedClipIds = entries.map(({ clip }) => clip.id);
        warnings.push(
          makeIssue(
            'GROUP_MERGED',
            `그룹 ${groupId}: 기존 ${existingClipIds.join(', ')} + 붙여넣기 ${pastedClipIds.join(', ')}`,
            { groupId, existingClipIds, pastedClipIds },
          ),
        );
        checks.groups.merged.push({ groupId, existingClipIds, pastedClipIds });
      }
    }

    // ---- 3. 모드별 타임라인 후보 구성 ----
    if (placementOk) {
      const pastedForCandidate = generatedClips.map((clip) => ({ ...clip }));
      let fragmentsByOriginalId = new Map();

      if (mode === 'overwrite') {
        const pasteIntervalsByTrack = new Map();
        for (const pasted of pastedForCandidate) {
          if (!pasteIntervalsByTrack.has(pasted.trackId)) {
            pasteIntervalsByTrack.set(pasted.trackId, []);
          }
          pasteIntervalsByTrack.get(pasted.trackId).push([pasted.start, pasted.end]);
        }

        const nextClips = [];
        const usedSplitIds = new Set([
          ...originalIds,
          ...pastedForCandidate.map((clip) => clip.id),
        ]);

        for (const clip of originalClips) {
          const cuts = pasteIntervalsByTrack.get(clip.trackId) ?? [];
          const segments =
            cuts.length === 0 ? [{ start: clip.start, end: clip.end }] : subtractIntervals(clip.start, clip.end, cuts);
          const unchanged =
            segments.length === 1 &&
            segments[0].start === clip.start &&
            segments[0].end === clip.end;

          if (unchanged) {
            const copy = { ...clip };
            nextClips.push(copy);
            fragmentsByOriginalId.set(clip.id, [copy]);
            continue;
          }

          let action;
          if (segments.length === 0) action = 'removed';
          else if (segments.length === 1) action = 'trimmed';
          else action = 'split';

          if (clip.locked) {
            errors.push(
              makeIssue('LOCKED_CLIP_INTRUSION', `클립 ${clip.id} ${action}`, {
                clipId: clip.id,
                trackId: clip.trackId,
                action,
              }),
            );
          }

          const replacement = [];
          segments.forEach((segment, segmentIndex) => {
            let newId = clip.id;
            if (segmentIndex > 0) {
              let n = segmentIndex + 1;
              let candidateId = `${clip.id}__split${n}`;
              while (usedSplitIds.has(candidateId)) {
                n += 1;
                candidateId = `${clip.id}__split${n}`;
              }
              newId = candidateId;
            }
            usedSplitIds.add(newId);
            const sourceIn = clip.sourceIn + (segment.start - clip.start);
            const sourceOut = clip.sourceIn + (segment.end - clip.start);
            const fragment = {
              id: newId,
              trackId: clip.trackId,
              start: segment.start,
              end: segment.end,
              sourceIn,
              sourceOut,
              groupId: clip.groupId,
              locked: clip.locked,
            };
            replacement.push(fragment);
            nextClips.push(fragment);
          });

          fragmentsByOriginalId.set(clip.id, replacement);
          const entry = {
            clipId: clip.id,
            trackId: clip.trackId,
            action,
            splitNeeded: action === 'split',
            original: { start: clip.start, end: clip.end },
            remainingSegments: replacement.map((fragment) => ({
              clipId: fragment.id,
              start: fragment.start,
              end: fragment.end,
              sourceIn: fragment.sourceIn,
              sourceOut: fragment.sourceOut,
            })),
          };
          checks.overwrite.affected.push(entry);

          if (action === 'split') {
            warnings.push(
              makeIssue(
                'CLIP_SPLIT',
                `클립 ${clip.id}: ${replacement
                  .map((fragment) => `[${fragment.start},${fragment.end})`)
                  .join(' ')}`,
                {
                  clipId: clip.id,
                  trackId: clip.trackId,
                  segments: entry.remainingSegments,
                },
              ),
            );
          }
        }

        checks.overwrite.splitCount = checks.overwrite.affected.filter(
          (entry) => entry.action === 'split',
        ).length;
        checks.overwrite.trimmedCount = checks.overwrite.affected.filter(
          (entry) => entry.action === 'trimmed',
        ).length;
        checks.overwrite.removedCount = checks.overwrite.affected.filter(
          (entry) => entry.action === 'removed',
        ).length;

        candidateClips = [...nextClips, ...pastedForCandidate];
      } else if (mode === 'ripple-insert') {
        const insertionStart = Math.min(...pastedForCandidate.map((clip) => clip.start));
        const insertionEnd = Math.max(...pastedForCandidate.map((clip) => clip.end));
        const span = insertionEnd - insertionStart;
        const affectedTracks = new Set(pastedForCandidate.map((clip) => clip.trackId));
        const shifted = [];
        const nextClips = [];

        for (const clip of originalClips) {
          const copy = { ...clip };
          if (!affectedTracks.has(copy.trackId)) {
            nextClips.push(copy);
            fragmentsByOriginalId.set(copy.id, [copy]);
            continue;
          }
          if (copy.end <= insertionStart) {
            nextClips.push(copy);
            fragmentsByOriginalId.set(copy.id, [copy]);
            continue;
          }
          if (copy.start >= insertionStart) {
            const fromStart = copy.start;
            const fromEnd = copy.end;
            copy.start = copy.start + span;
            copy.end = copy.end + span;
            if (copy.locked) {
              errors.push(
                makeIssue('LOCKED_CLIP_INTRUSION', `클립 ${copy.id} 리플 이동`, {
                  clipId: copy.id,
                  trackId: copy.trackId,
                  action: 'shifted',
                }),
              );
            }
            shifted.push({
              clipId: copy.id,
              trackId: copy.trackId,
              fromStart,
              fromEnd,
              toStart: copy.start,
              toEnd: copy.end,
              delta: span,
            });
            nextClips.push(copy);
            fragmentsByOriginalId.set(copy.id, [copy]);
            continue;
          }
          errors.push(
            makeIssue(
              'RIPPLE_CROSSING_CLIP',
              `클립 ${copy.id} [${copy.start},${copy.end})가 삽입 지점 ${insertionStart}을 가로지릅니다.`,
              {
                clipId: copy.id,
                trackId: copy.trackId,
                insertionStart,
                clipStart: copy.start,
                clipEnd: copy.end,
              },
            ),
          );
          nextClips.push(copy);
          fragmentsByOriginalId.set(copy.id, [copy]);
        }

        const mismatches = [];
        for (const entry of shifted) {
          if (entry.delta !== span) {
            mismatches.push({
              clipId: entry.clipId,
              reason: '이동량 불일치',
              expected: span,
              actual: entry.delta,
            });
          }
          if (entry.toStart < insertionEnd) {
            mismatches.push({
              clipId: entry.clipId,
              reason: '삽입 영역과 겹침',
              toStart: entry.toStart,
              insertionEnd,
            });
          }
        }
        if (mismatches.length > 0) {
          errors.push(
            makeIssue('RIPPLE_SHIFT_MISMATCH', JSON.stringify(mismatches), { mismatches }),
          );
        }
        checks.ripple = {
          mode: true,
          insertionStart,
          insertionEnd,
          span,
          expectedShift: span,
          shifted,
          shiftConsistent: mismatches.length === 0,
          mismatches,
        };

        candidateClips = [...nextClips, ...pastedForCandidate];
      } else {
        // duplicate
        const nextClips = [];
        for (const clip of originalClips) {
          const copy = { ...clip };
          nextClips.push(copy);
          fragmentsByOriginalId.set(copy.id, [copy]);
        }
        candidateClips = [...nextClips, ...pastedForCandidate];
      }

      // ---- 4. 후보 타임라인 정합 검사 ----
      const overlaps = findOverlaps(candidateClips);
      checks.overlap.pairs = overlaps;
      checks.overlap.ok = overlaps.length === 0;
      for (const pair of overlaps) {
        errors.push(
          makeIssue(
            'OVERLAP_CONFLICT',
            `트랙 ${pair.trackId}: ${pair.a} ↔ ${pair.b} [${pair.overlapStart},${pair.overlapEnd})`,
            {
              trackId: pair.trackId,
              clipIds: [pair.a, pair.b],
              overlapStart: pair.overlapStart,
              overlapEnd: pair.overlapEnd,
            },
          ),
        );
      }

      // 분할 조각의 소스 구간 역전(원본이 유효하면 발생하지 않지만 방어적으로 확인)
      for (const clip of candidateClips) {
        if (originalIds.has(clip.id)) continue;
        if (checks.ids.generated.some((entry) => entry.newId === clip.id)) continue;
        if (clip.sourceIn >= clip.sourceOut) {
          errors.push(
            makeIssue(
              'SOURCE_RANGE_INVERTED',
              `분할 클립 ${clip.id}: sourceIn=${clip.sourceIn}, sourceOut=${clip.sourceOut}`,
              {
                clipId: clip.id,
                sourceIn: clip.sourceIn,
                sourceOut: clip.sourceOut,
              },
            ),
          );
        }
      }

      // 기존 그룹 관계 보존 검사 (구성원 삭제/분할/상대 오프셋 변화)
      for (const [groupId, memberIds] of existingGroups) {
        const brokenDetails = [];
        const memberDeltas = [];
        for (const memberId of memberIds) {
          const fragments = fragmentsByOriginalId.get(memberId) ?? [];
          const original = originalClipById.get(memberId);
          if (fragments.length === 0) {
            brokenDetails.push(`member_removed:${memberId}`);
          } else if (fragments.length > 1) {
            brokenDetails.push(`member_split:${memberId}`);
          } else {
            memberDeltas.push({
              memberId,
              clipId: fragments[0].id,
              delta: fragments[0].start - original.start,
            });
          }
        }
        if (brokenDetails.length === 0 && memberDeltas.length > 1) {
          const unique = new Set(memberDeltas.map((entry) => entry.delta));
          if (unique.size > 1) {
            brokenDetails.push(
              `offset_changed:${memberDeltas
                .map((entry) => `${entry.memberId}(${entry.delta})`)
                .join(',')}`,
            );
          }
        }
        if (brokenDetails.length > 0) {
          const reason = brokenDetails[0].split(':')[0];
          checks.groups.broken.push({
            groupId,
            reason,
            details: brokenDetails,
            clipIds: memberIds,
          });
          errors.push(
            makeIssue('GROUP_RELATION_BROKEN', `그룹 ${groupId}: ${brokenDetails.join('; ')}`, {
              groupId,
              reason,
              clipIds: memberIds,
              details: brokenDetails,
            }),
          );
        }
      }
      checks.groups.ok =
        checks.groups.broken.length === 0 &&
        !errors.some((issue) => issue.code === 'GROUP_OFFSET_BROKEN');
    }
  }

  // ---- 5. 결과 조립 ----
  const applied = errors.length === 0;
  const beforeSummary = summarizeTimeline({ tracks: originalTracks, clips: originalClips });
  const afterSummary =
    applied && candidateClips
      ? summarizeTimeline({ tracks: originalTracks, clips: candidateClips })
      : beforeSummary;

  pastedPublic = generatedClips.map((clip, index) => ({
    id: clip.id,
    sourceId: clipboardNorm.clips[index]?.id ?? null,
    trackId: clip.trackId,
    start: clip.start,
    end: clip.end,
    sourceIn: clip.sourceIn,
    sourceOut: clip.sourceOut,
    groupId: clip.groupId,
    locked: clip.locked,
  }));

  // 오류에서 검사 항목 요약 동기화
  checks.negativeFrames.hits = errors
    .filter((issue) => issue.code === 'NEGATIVE_FRAME')
    .map((issue) => ({
      clipId: issue.clipId ?? null,
      trackId: issue.trackId ?? null,
      fields: issue.fields ?? null,
      detail: issue.detail ?? null,
    }));
  checks.negativeFrames.ok = checks.negativeFrames.hits.length === 0;

  checks.sourceRange.hits = errors
    .filter((issue) => issue.code === 'SOURCE_RANGE_INVERTED')
    .map((issue) => ({
      clipId: issue.clipId ?? null,
      trackId: issue.trackId ?? null,
      detail: issue.detail ?? null,
    }));
  checks.sourceRange.ok = checks.sourceRange.hits.length === 0;

  checks.lockedTracks.hits = errors
    .filter((issue) => issue.code === 'LOCKED_TRACK_INTRUSION')
    .map((issue) => ({
      clipId: issue.clipId ?? null,
      trackId: issue.trackId ?? null,
    }));
  checks.lockedTracks.ok = checks.lockedTracks.hits.length === 0;

  checks.lockedClips.hits = errors
    .filter((issue) => issue.code === 'LOCKED_CLIP_INTRUSION')
    .map((issue) => ({
      clipId: issue.clipId ?? null,
      trackId: issue.trackId ?? null,
      action: issue.action ?? null,
    }));
  checks.lockedClips.ok = checks.lockedClips.hits.length === 0;

  checks.ids.ok = !errors.some((issue) => issue.code === 'ID_COLLISION');
  checks.groups.ok =
    checks.groups.broken.length === 0 &&
    !errors.some(
      (issue) =>
        issue.code === 'GROUP_OFFSET_BROKEN' || issue.code === 'GROUP_RELATION_BROKEN',
    );

  const primary = errors[0] ?? warnings[0] ?? null;
  const status = errors.length > 0 ? 'error' : warnings.length > 0 ? 'warning' : 'pass';
  const reasonCode = primary ? primary.code : 'PASS';
  const message = primary ? primary.message : reasonMessage('PASS');

  const operation = {
    mode: MODES.includes(mode) ? mode : (mode ?? null),
    targetFrame: Number.isInteger(rawRequest?.targetFrame) ? rawRequest.targetFrame : null,
    trackOffset: Number.isInteger(trackOffset) ? trackOffset : null,
    idRule,
    delta,
    now: effectiveNow,
  };

  const summary = {
    pastedCount: generatedClips.length,
    pastedAppliedCount: applied ? generatedClips.length : 0,
    generatedIdCount: checks.ids.generated.length,
    splitCount: checks.overwrite.splitCount,
    trimmedCount: checks.overwrite.trimmedCount,
    removedCount: checks.overwrite.removedCount,
    shiftedCount: checks.ripple.shifted.length,
    clipCountBefore: beforeSummary.clipCount,
    clipCountAfter: afterSummary.clipCount,
    errorCount: errors.length,
    warningCount: warnings.length,
  };

  return {
    status,
    reasonCode,
    message,
    applied,
    operation,
    errors,
    warnings,
    checks,
    pasted: pastedPublic,
    before: beforeSummary,
    after: afterSummary,
    summary,
  };
}

export default evaluatePaste;
