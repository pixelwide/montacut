/**
 * 같은 트랙의 인접 클립 오디오 경계 검사(겹침/빈틈) 및 경계 정렬 제안.
 */

import { hasValidTimes } from './classify.mjs';
import { messageForCode, severityForCode } from './messages.mjs';

function makeIssue(code, clipId, track, details) {
  return {
    severity: severityForCode(code),
    code,
    message: messageForCode(code),
    clipId,
    track,
    source: 'adjacency',
    details,
  };
}

function isMovable(clip, policy) {
  return !(clip.locked && policy.lockedClipsImmobile);
}

/**
 * @param {object[]} preparedClips - id/track/locked 및 원본 시간값을 가진 클립 배열
 * @param {import('./policy.mjs').DEFAULT_POLICY} policy
 */
export function analyzeAdjacency(preparedClips, policy) {
  /** @type {Map<string, object[]>} */
  const byTrack = new Map();
  for (const clip of preparedClips) {
    if (!hasValidTimes(clip)) continue;
    const track = clip.track;
    if (!byTrack.has(track)) byTrack.set(track, []);
    byTrack.get(track).push(clip);
  }

  const records = [];

  for (const [track, clips] of byTrack.entries()) {
    const sorted = [...clips].sort((a, b) => {
      if (a.videoStartMs !== b.videoStartMs) return a.videoStartMs - b.videoStartMs;
      if (a.audioStartMs !== b.audioStartMs) return a.audioStartMs - b.audioStartMs;
      return String(a.id).localeCompare(String(b.id));
    });

    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1];
      const next = sorted[i];
      const prevAudioEndMs = prev.audioEndMs;
      const nextAudioStartMs = next.audioStartMs;
      const diff = nextAudioStartMs - prevAudioEndMs;

      if (diff === 0) {
        records.push({
          track,
          prevClipId: prev.id,
          nextClipId: next.id,
          prevAudioEndMs,
          nextAudioStartMs,
          kind: 'contiguous',
          overlapMs: 0,
          gapMs: 0,
          allowedOverlap: false,
          status: 'pass',
          issues: [],
          suggestion: {
            required: false,
            blocked: false,
            adjustedClipId: null,
            before: null,
            after: null,
            resultingDurationMs: null,
            minLengthViolation: false,
            reasonCode: 'SUGGEST_NONE',
            message: messageForCode('SUGGEST_NONE'),
          },
        });
        continue;
      }

      const kind = diff < 0 ? 'overlap' : 'gap';
      const overlapMs = diff < 0 ? -diff : 0;
      const gapMs = diff > 0 ? diff : 0;
      const issues = [];

      let status = 'pass';
      if (kind === 'overlap') {
        if (!policy.allowAudioOverlap) {
          status = 'warning';
          issues.push(
            makeIssue('WARN_AUDIO_OVERLAP', next.id, track, {
              prevClipId: prev.id,
              nextClipId: next.id,
              overlapMs,
              prevAudioEndMs,
              nextAudioStartMs,
              allowAudioOverlap: policy.allowAudioOverlap,
            }),
          );
        }
      } else {
        status = 'warning';
        issues.push(
          makeIssue('WARN_AUDIO_GAP', next.id, track, {
            prevClipId: prev.id,
            nextClipId: next.id,
            gapMs,
            prevAudioEndMs,
            nextAudioStartMs,
          }),
        );
      }

      // 겹침이 허용된 경우에는 추가 정렬 제안이 필요하지 않다.
      if (kind === 'overlap' && policy.allowAudioOverlap) {
        records.push({
          track,
          prevClipId: prev.id,
          nextClipId: next.id,
          prevAudioEndMs,
          nextAudioStartMs,
          kind,
          overlapMs,
          gapMs,
          allowedOverlap: true,
          status,
          issues,
          suggestion: {
            required: false,
            blocked: false,
            adjustedClipId: null,
            before: null,
            after: null,
            resultingDurationMs: null,
            minLengthViolation: false,
            reasonCode: 'SUGGEST_NONE',
            message: messageForCode('SUGGEST_NONE'),
          },
        });
        continue;
      }

      const nextMovable = isMovable(next, policy);
      const prevMovable = isMovable(prev, policy);
      let adjusted = null;
      if (nextMovable) adjusted = next;
      else if (prevMovable) adjusted = prev;

      let suggestion;
      if (!adjusted) {
        suggestion = {
          required: true,
          blocked: true,
          adjustedClipId: null,
          before: null,
          after: null,
          resultingDurationMs: null,
          minLengthViolation: false,
          reasonCode: 'WARN_LOCKED_ALIGNMENT_BLOCKED',
          message: messageForCode('WARN_LOCKED_ALIGNMENT_BLOCKED'),
        };
        issues.push(
          makeIssue('WARN_LOCKED_ALIGNMENT_BLOCKED', next.id, track, {
            source: 'adjacency',
            prevClipId: prev.id,
            nextClipId: next.id,
            kind,
            overlapMs,
            gapMs,
          }),
        );
      } else {
        const before = {
          audioStartMs: adjusted.audioStartMs,
          audioEndMs: adjusted.audioEndMs,
        };
        let after;
        if (adjusted === next) {
          after = {
            audioStartMs: prevAudioEndMs,
            audioEndMs: next.audioEndMs,
          };
        } else {
          after = {
            audioStartMs: prev.audioStartMs,
            audioEndMs: nextAudioStartMs,
          };
        }
        const resultingDurationMs = after.audioEndMs - after.audioStartMs;
        const minLengthViolation = resultingDurationMs < policy.minClipLengthMs;

        if (minLengthViolation) {
          issues.push(
            makeIssue('WARN_SUGGESTION_MIN_LENGTH_VIOLATION', adjusted.id, track, {
              source: 'adjacency',
              adjustedClipId: adjusted.id,
              prevClipId: prev.id,
              nextClipId: next.id,
              resultingDurationMs,
              minClipLengthMs: policy.minClipLengthMs,
            }),
          );
        }

        suggestion = {
          required: true,
          blocked: false,
          adjustedClipId: adjusted.id,
          before,
          after,
          resultingDurationMs,
          minLengthViolation,
          reasonCode: minLengthViolation
            ? 'WARN_SUGGESTION_MIN_LENGTH_VIOLATION'
            : 'SUGGEST_ALIGN_AUDIO',
          message: minLengthViolation
            ? messageForCode('WARN_SUGGESTION_MIN_LENGTH_VIOLATION')
            : '인접 클립 오디오 경계를 맞추는 정렬을 제안합니다.',
        };
      }

      records.push({
        track,
        prevClipId: prev.id,
        nextClipId: next.id,
        prevAudioEndMs,
        nextAudioStartMs,
        kind,
        overlapMs,
        gapMs,
        allowedOverlap: false,
        status,
        issues,
        suggestion,
      });
    }
  }

  return records;
}
