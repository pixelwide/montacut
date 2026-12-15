import { describe, expect, it } from 'vitest';
import {
  buildPreviewSelQueryParam,
  collectSelectedFlashRanges,
  describeConflictAction,
  findOverlappingLocks,
  isDisabledPreviewSlot,
  isStaleBranch,
  missingDependencyPartners,
  selectBundleGroupWithCompanion,
  toggleBundleSelection,
} from './u10Review';
import type { JsonLockEntry, ReviewBranchDto } from './types';

const t = (num: number) => ({ num, timebase: 30, rate_den: 1 });
const r = (a: number, b: number) => ({ start: t(a), end: t(b) });

const sampleBranch: ReviewBranchDto = {
  branch_id: 'br_r1_A',
  intent_id: 'int_mv_r1',
  parent_rev: 0,
  hypothesis_label: 'A[20,140) 후보',
  status: 'ready',
  stale: false,
  available_for_redo: false,
  rejection_log: [],
  bundles: [
    {
      bundle_id: 'bnd_r1_front',
      tl_range: r(300, 360),
      requires_split_at: [t(360)],
      cross_boundary_dependencies: [],
      new_short_fragments_le_3f: [],
      ops: [],
      auto_locks_on_accept: [],
      dependencies: [],
      decision: 'undecided',
    },
    {
      bundle_id: 'bnd_r1_back',
      tl_range: r(360, 420),
      requires_split_at: [],
      cross_boundary_dependencies: [
        { kind: 'transition', at_time: t(360), detail: '360f boundary transition' },
      ],
      new_short_fragments_le_3f: [r(417, 420)],
      ops: [],
      auto_locks_on_accept: [],
      dependencies: [],
      decision: 'undecided',
    },
  ],
};

describe('u10Review helpers', () => {
  it('recognizes disabled SingleSolution slot B while keeping Orig active', () => {
    expect(
      isDisabledPreviewSlot({
        slot: 1,
        branch_id: null,
        label: 'Orig',
        read_only: true,
        status: 'active_source',
      })
    ).toBe(false);
    expect(
      isDisabledPreviewSlot({
        slot: 3,
        branch_id: null,
        label: 'B disabled',
        read_only: true,
        status: 'disabled_single_solution',
      })
    ).toBe(true);
  });

  it('toggles bundle selection cleanly and groups cross-boundary companions', () => {
    const sel1 = toggleBundleSelection([], sampleBranch.bundles[1]);
    expect(sel1).toEqual(['bnd_r1_back']);
    expect(
      missingDependencyPartners(sampleBranch, sampleBranch.bundles[1], sel1)
    ).toEqual(['bnd_r1_front']);

    const grouped = selectBundleGroupWithCompanion(sel1, sampleBranch, 'bnd_r1_back');
    expect(grouped).toEqual(['bnd_r1_back', 'bnd_r1_front']);
    expect(
      missingDependencyPartners(sampleBranch, sampleBranch.bundles[1], grouped)
    ).toEqual([]);
  });

  it('collects <=3f flash fragment ranges and builds preview sel query', () => {
    expect(collectSelectedFlashRanges(sampleBranch, ['bnd_r1_front'])).toEqual([]);
    expect(collectSelectedFlashRanges(sampleBranch, ['bnd_r1_back'])).toEqual([r(417, 420)]);
    expect(buildPreviewSelQueryParam(['bnd_r1_front'])).toBe('bnd_r1_front');
    expect(buildPreviewSelQueryParam([])).toBe('');
  });

  it('detects stale revision and lock overlaps without mutation', () => {
    expect(isStaleBranch(sampleBranch, 0)).toBe(false);
    expect(isStaleBranch(sampleBranch, 1)).toBe(true);

    const locks: JsonLockEntry[] = [
      {
        lock_id: 'lck_dance_A_front',
        lock_code: 'LOCK-03',
        lock_type: 'VISUAL_SELECTION',
        strength: 'AI_GUARD',
        scope: {
          track_ids: ['trk_v1'],
          clip_ids: ['clp_dance_A_front'],
          tl_range: r(300, 360),
          edge_times: [],
        },
        constraints: {
          sync_policy: null,
          anchor_ids: [],
          tolerance_frames: 0,
          allow_speed_change: false,
          allow_ripple_shift: false,
          guard_adjacent_transition: true,
          guard_audio_overlap: true,
          guard_speed_ramp: true,
          preserve_clip_id: true,
        },
        created_at_rev: 1,
        created_by: 'ai_solver',
        reason: 'AI_GUARD',
      },
    ];
    expect(findOverlappingLocks(locks, r(300, 360))).toHaveLength(1);
    expect(findOverlappingLocks(locks, r(360, 420))).toHaveLength(0);
  });

  it('classifies conflict diagnostics for ConflictModal CTAs', () => {
    const stale = describeConflictAction([
      {
        diagnostic: {
          primary_code: 'CONFLICT_STALE_REVISION',
          secondary_codes: [],
          signed_drift_frames: null,
        },
        detail: {
          at_time: null,
          boundary_time: null,
          violated_lock_ids: [],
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
    ]);
    expect(stale.isStale).toBe(true);
    expect(stale.isFlash).toBe(false);
  });
});
