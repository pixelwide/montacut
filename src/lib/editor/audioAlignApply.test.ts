import { describe, expect, it } from 'vitest';
import {
  appliedAlignClipIds,
  buildAppliedAlignUndo,
  classifyAlignMoveException,
  classifyAlignMoveOutcome,
  filterAlignUndoForApplied,
  formatAlignApplySummary,
  formatAlignUndoSummary,
  planSoundAlign,
} from './audioAlign';
import type { AlignPlan } from './audioAlign';
import type { CommandOutcome } from './types';

const committed: CommandOutcome = {
  Committed: {
    rev: 2,
    audit_seq: 1,
    impact_plan: {
      base_rev: 1,
      base_state_hash: 'h1',
      direct_clip_ids: ['c1'],
      direct_subtitle_ids: [],
      target_tracks: ['t1'],
      affected_ranges: [],
      linked_clip_ids: [],
      sync_children_ids: [],
      ripple_shifts: [],
      lock_impacts: [],
    },
    diff_report: null,
    warnings: [],
  },
};

const rejected: CommandOutcome = {
  Rejected: {
    impact_plan: {
      base_rev: 1,
      base_state_hash: 'h1',
      direct_clip_ids: ['c2'],
      direct_subtitle_ids: [],
      target_tracks: ['t1'],
      affected_ranges: [],
      linked_clip_ids: [],
      sync_children_ids: [],
      ripple_shifts: [],
      lock_impacts: [],
    },
    diagnostics: [
      {
        diagnostic: {
          primary_code: 'CONFLICT_LOCK_VIOLATION',
          secondary_codes: [],
          signed_drift_frames: null,
        },
        detail: {
          at_time: null,
          boundary_time: null,
          violated_lock_ids: ['lock_1'],
          affected_ranges: [],
          asset_id: null,
          anchor_id: null,
          sync_policy: null,
          shortage_frames: null,
          shift_frames: null,
          first_displaced_lock_boundary: null,
          suggested_resolutions: [],
        },
      },
    ],
  },
};

const pending: CommandOutcome = {
  ReviewPending: {
    reason: '경계 침범 확인 필요',
    impact_plan: {
      base_rev: 1,
      base_state_hash: 'h1',
      direct_clip_ids: ['c3'],
      direct_subtitle_ids: [],
      target_tracks: ['t1'],
      affected_ranges: [],
      linked_clip_ids: [],
      sync_children_ids: [],
      ripple_shifts: [],
      lock_impacts: [],
    },
    diagnostics: [],
    pending_anchors: [],
    pending_flash_ranges: [],
  },
};

describe('sound align apply outcome tracking', () => {
  it('classifies committed, rejected, and review-pending moves', () => {
    expect(classifyAlignMoveOutcome('c1', committed)).toEqual({
      clipId: 'c1',
      status: 'applied',
      reason: '',
    });
    const rej = classifyAlignMoveOutcome('c2', rejected);
    expect(rej.status).toBe('rejected');
    expect(rej.reason).toContain('잠긴 구간');
    expect(rej.reason).not.toContain('CONFLICT_LOCK_VIOLATION');
    const pend = classifyAlignMoveOutcome('c3', pending);
    expect(pend.status).toBe('pending');
    expect(pend.reason).toContain('검토 대기');
    expect(pend.reason).toContain('경계 침범 확인 필요');
  });

  it('reports only successful clips in count and undo targets', () => {
    const outcomes = [
      classifyAlignMoveOutcome('c1', committed),
      classifyAlignMoveOutcome('c2', rejected),
      classifyAlignMoveOutcome('c3', pending),
    ];
    expect(appliedAlignClipIds(outcomes)).toEqual(['c1']);
    const plan: AlignPlan = {
      recipe: { kind: 'audio-match-batch', version: 2, method: 'envelope-ncc', hopSec: 0.01, fps: 30, fingerprint: 'x' },
      assignments: [],
      unplaced: [],
      trackCount: 1,
      mainTrackIndex: 0,
      undo: [
        { clipId: 'c1', fromFrame: 0, toFrame: 60 },
        { clipId: 'c2', fromFrame: 10, toFrame: 70 },
        { clipId: 'c3', fromFrame: 20, toFrame: 80 },
      ],
    };
    expect(filterAlignUndoForApplied(plan, outcomes).map((u) => u.clipId)).toEqual(['c1']);
    const summary = formatAlignApplySummary({
      appliedCount: appliedAlignClipIds(outcomes).length,
      trackCount: 2,
      unplacedCount: 1,
      outcomes,
    });
    expect(summary).toContain('1개 배치');
    expect(summary).not.toContain('3개 배치');
    expect(summary).toContain('거절 1개');
    expect(summary).toContain('c2');
    expect(summary).toContain('잠긴 구간');
    expect(summary).toContain('검토 대기 1개');
    expect(summary).toContain('c3');
    expect(summary).toContain('경계 침범 확인 필요');
  });

  it('classifies a thrown move request as unknown without dropping earlier successes', () => {
    const outcomes = [
      classifyAlignMoveOutcome('c1', committed),
      classifyAlignMoveException('c2', new Error('network down')),
    ];
    expect(appliedAlignClipIds(outcomes)).toEqual(['c1']);
    expect(outcomes[1]).toEqual({
      clipId: 'c2',
      status: 'unknown',
      reason: '요청 오류: network down',
    });
    const summary = formatAlignApplySummary({
      appliedCount: 1,
      trackCount: 2,
      appliedTrackCount: 1,
      unplacedCount: 0,
      outcomes,
    });
    expect(summary).toContain('1개 배치');
    expect(summary).toContain('트랙 1개(계획 2개)');
    expect(summary).toContain('결과 미확인 1개');
    expect(summary).toContain('c2');
    expect(summary).toContain('network down');
  });

  it('uses the actual pre-apply start frame and track for undo, not the stale plan value', () => {
    const plan: AlignPlan = {
      recipe: { kind: 'audio-match-batch', version: 2, method: 'envelope-ncc', hopSec: 0.01, fps: 30, fingerprint: 'x' },
      assignments: [
        { clipId: 'c1', startSec: 1.6, endSec: 3.2, startFrame: 48, endFrame: 96, score: 1, trackIndex: 0, isMainTrack: true },
      ],
      unplaced: [],
      trackCount: 1,
      mainTrackIndex: 0,
      undo: [{ clipId: 'c1', fromFrame: 999, toFrame: 48 }],
    };
    const outcomes = [classifyAlignMoveOutcome('c1', committed)];
    const undo = buildAppliedAlignUndo(plan, outcomes, [
      { clipId: 'c1', fromFrame: 60, fromTrackId: 'trk_a' },
    ]);
    expect(undo).toEqual([{ clipId: 'c1', fromFrame: 60, toFrame: 48 }]);
  });

  it('keeps failed undo targets and reasons for retry', () => {
    const outcomes = [
      classifyAlignMoveOutcome('c1', rejected),
      classifyAlignMoveOutcome('c2', pending),
      classifyAlignMoveOutcome('c3', committed),
    ];
    const summary = formatAlignUndoSummary({ undoneCount: 1, remainingCount: 2, outcomes });
    expect(summary).toContain('1개 복원');
    expect(summary).toContain('남은 2개');
    expect(summary).toContain('거절 1개');
    expect(summary).toContain('검토 대기 1개');
    expect(summary).toContain('재시도 대상: c1, c2');
    expect(summary).not.toContain('되돌렸습니다');
  });

  it('uses the direct-timeline guidance for repeated-chorus unplaced clips', () => {
    const track = Array.from({ length: 300 }, (_, i) => 0.5 + 0.5 * Math.sin(i / 7));
    const repeated = [...track, ...track];
    const plan = planSoundAlign([{ clipId: 'c1', envelope: repeated.slice(50, 200) }], repeated, {});
    expect(plan.unplaced[0].reason).toBe(
      '반복 구간이라 자동 배치하지 않았습니다. 후보 시간을 참고해 타임라인에서 직접 이동하세요',
    );
  });
});
