import { describe, expect, it } from 'vitest';
import {
  buildPreviewSelQueryParam,
  buildTimelineCandidateOverlayModel,
  collectSelectedFlashRanges,
  defaultU10HumanChecks,
  describeConflictAction,
  describePreviewSwitch,
  revisionUnchangedByPreviewSwitch,
  findOverlappingLocks,
  isDisabledPreviewSlot,
  isStaleBranch,
  missingDependencyPartners,
  sanitizeHumanChecksPending,
  selectBundleGroupWithCompanion,
  summarizeBaselineComparison,
  summarizeNoSolution,
  toggleBundleSelection,
} from './u10Review';
import type {
  BaselineComparisonReportDto,
  JsonLockEntry,
  JsonProject,
  ReviewBranchDto,
  ReviewDiffResponse,
  ReviewStateDto,
  SolverSummaryDto,
} from './types';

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

  it('keeps all U10 human check items strictly PENDING_HUMAN_CHECK', () => {
    const defaults = defaultU10HumanChecks();
    expect(defaults.map((d) => d.id)).toEqual(['C-01', 'C-02', 'R-01', 'R-02', 'R-03']);
    expect(defaults.every((d) => d.status === 'PENDING_HUMAN_CHECK')).toBe(true);

    const sanitized = sanitizeHumanChecksPending(
      defaults.map((d) => ({ ...d, status: 'PASS' }))
    );
    expect(sanitized.every((d) => d.status === 'PENDING_HUMAN_CHECK')).toBe(true);
    expect(sanitizeHumanChecksPending([])).toHaveLength(5);
  });

  it('summarizes NoSolution reasons, lock/shortage relaxations, and manual alternatives', () => {
    const summary: SolverSummaryDto = {
      intent_id: 'int_nosol',
      solver_version: 'montacut-solver/0.1.0',
      outcome: 'no_solution',
      canonical_sha256: 'abc',
      beat_grid_unverified: false,
      planner_fallback_used: false,
      branch_ids: [],
      single_solution_blockers: [],
      branch_verifications: [],
      excluded_sources: [
        {
          asset_id: 'ast_q',
          tag_id: null,
          reason: 'QuarantinedAsset',
          detail: 'quarantined',
        },
      ],
      ruleset_diagnostics: [],
      baseline_comparison: null,
      no_solution: {
        project_mutated: false,
        original_state_hash: 'h0',
        after_state_hash: 'h0',
        primary_diagnostics: [
          {
            diagnostic: {
              primary_code: 'CONFLICT_LOCK_VIOLATION',
              secondary_codes: [],
              signed_drift_frames: null,
            },
            detail: {
              at_time: t(300),
              boundary_time: null,
              violated_lock_ids: ['lck_hard_1'],
              affected_ranges: [],
              asset_id: null,
              anchor_id: null,
              sync_policy: null,
              shortage_frames: 12,
              shift_frames: null,
              first_displaced_lock_boundary: null,
              suggested_resolutions: ['허용 범위를 잠금 이후 구간으로 이동'],
            },
          },
        ],
        excluded_candidates: [
          {
            candidate_id: 'cand_1',
            hypothesis_id: 'hyp_a',
            slot_tl_range: r(240, 300),
            asset_id: 'ast_short',
            conflict_code: 'CONFLICT_SOURCE_SHORTAGE',
            violated_lock_ids: ['lck_hard_1'],
            shortage_frames: 15,
            signed_drift_frames: null,
            reason: '소스 길이 15f 부족',
          },
        ],
        manual_alternatives: [
          {
            action_code: 'MANUAL_TRIM',
            description: '타임라인에서 직접 클립 끝점 트림',
            target_ids: ['clp_expr_F'],
          },
        ],
      },
    };

    const view = summarizeNoSolution(summary);
    expect(view).not.toBeNull();
    expect(view?.primaryCodes).toEqual(['CONFLICT_LOCK_VIOLATION']);
    expect(view?.violatedLockIds).toEqual(['lck_hard_1']);
    expect(view?.relaxationSuggestions.length).toBeGreaterThanOrEqual(3);
    expect(view?.excludedCandidates[0]?.shortageFrames).toBe(15);
    expect(view?.manualAlternatives[0]?.action_code).toBe('MANUAL_TRIM');

    expect(
      summarizeNoSolution({ ...summary, outcome: 'feasible', no_solution: null })
    ).toBeNull();
  });

  it('summarizes BaselineComparison metrics across Option A, Option B, and baseline', () => {
    const report: BaselineComparisonReportDto = {
      winner_summary: 'Option A beats D_beat_role_only on vocal sync and shot diversity',
      ai_beats_baseline: true,
      branch_a: {
        label: 'Option A',
        feasible: true,
        lock_violation_count: 0,
        infeasible_slots: 0,
        vocal_anchors_total: 4,
        vocal_anchors_within_2f: 4,
        designated_beats_total: 6,
        designated_beats_within_1f: 6,
        unique_assets_used: 3,
        total_cuts: 4,
        consecutive_same_asset_repeats: 0,
        shot_diversity_permille: 750,
        frame_map_hash: 'fm_a',
        failure_reasons: [],
      },
      branch_b: null,
      d_beat_role_only: {
        label: 'D_beat_role_only',
        feasible: false,
        lock_violation_count: 1,
        infeasible_slots: 1,
        vocal_anchors_total: 4,
        vocal_anchors_within_2f: 2,
        designated_beats_total: 6,
        designated_beats_within_1f: 4,
        unique_assets_used: 2,
        total_cuts: 4,
        consecutive_same_asset_repeats: 1,
        shot_diversity_permille: 500,
        frame_map_hash: 'fm_base',
        failure_reasons: ['lock_violation'],
      },
    };

    const view = summarizeBaselineComparison(report);
    expect(view).not.toBeNull();
    expect(view?.aiBeatsBaseline).toBe(true);
    expect(view?.rows.map((r) => r.key)).toEqual(['branch_a', 'd_beat_role_only']);
    expect(view?.rows[0]?.vocalRateLabel).toBe('4/4');
    expect(view?.rows[0]?.diversityPctLabel).toBe('75.0%');
    expect(view?.rows[1]?.metrics.failure_reasons).toEqual(['lock_violation']);
  });

  it('builds read-only TimelineDom candidate, diff, and lock overlays for Orig vs Option A', () => {
    const project = {
      schema_version: '1.0',
      project_id: 'mv_test',
      current_rev: 0,
      audit_seq: 0,
      active_branch_id: null,
      assets: [],
      segment_tags: [],
      timeline: {
        sequence: {
          sequence_id: 'seq',
          name: 'mv',
          kind: 'mv',
          width: 1344,
          height: 768,
          aspect_ratio: '7:4',
          fps: { num: 30, den: 1 },
          audio_sample_rate: 48000,
          color_space: 'bt709',
          target_duration: t(900),
        },
        tracks: [
          {
            track_id: 'trk_v1',
            kind: 'video_primary',
            order: 0,
            magnetic_mode: false,
            muted: false,
            export_enabled: true,
          },
        ],
        clips: [],
        subtitles: [],
        markers: {
          beat_grid_status: 'verified',
          beats: [],
          song_sections: [],
          vocal_sync_anchors: [],
          dialogue_segments: [],
          dialogue_pauses: [],
          reversal_points: [],
        },
      },
      lock_table: [
        {
          lock_id: 'lck_hard_vocal',
          lock_code: 'LOCK-01',
          lock_type: 'TIME_CONTENT_ABSOLUTE',
          strength: 'HARD_LOCK',
          scope: {
            track_ids: ['trk_v1'],
            clip_ids: ['clp_vocal_S'],
            tl_range: r(600, 840),
            edge_times: [],
          },
          constraints: {
            sync_policy: 'PINNED_FIXED_0F',
            anchor_ids: [],
            tolerance_frames: 0,
            allow_speed_change: false,
            allow_ripple_shift: false,
            guard_adjacent_transition: true,
            guard_audio_overlap: true,
            guard_speed_ramp: true,
            preserve_clip_id: true,
          },
          created_at_rev: 0,
          created_by: 'human',
          reason: 'HARD',
        },
      ],
      cumulative_protected_set: {
        as_of_rev: 0,
        protected_lock_id_set: [],
        entries: [],
      },
    } as unknown as JsonProject;

    const branchWithAutoLock: ReviewBranchDto = {
      ...sampleBranch,
      bundles: [
        {
          ...sampleBranch.bundles[0],
          auto_locks_on_accept: [
            {
              lock_id: 'lck_dance_A_front',
              lock_code: 'LOCK-03',
              lock_type: 'VISUAL_SELECTION',
              strength: 'AI_GUARD',
              tl_range: r(300, 360),
              guard_adjacent_transition: true,
              guard_audio_overlap: true,
              guard_speed_ramp: true,
            },
          ],
        },
        sampleBranch.bundles[1],
      ],
    };

    const reviewState: ReviewStateDto = {
      project_id: 'mv_test',
      current_rev: 0,
      audit_seq: 0,
      active_branch_id: null,
      preview_branch_id: 'br_r1_A',
      active_intent_id: 'int_mv_r1',
      active_intent: {
        intent_id: 'int_mv_r1',
        case_id: 'MV-R1',
        base_rev: 0,
        target_tracks: ['trk_v1'],
        allowed_ranges: [r(300, 420)],
        allowed_properties: ['asset_selection'],
        respected_locks: ['lck_hard_vocal'],
        prompt_summary: 'MV-R1',
        ruleset_version: '0.2',
        requested_by: 'human',
      },
      branches: [branchWithAutoLock],
      branch_slots: [],
      draft_selections: { br_r1_A: ['bnd_r1_front'] },
      locks: project.lock_table,
      solver_summary: null,
      preview_warning: null,
      u10_human_checks: defaultU10HumanChecks(),
    };

    const diffResult = {
      ok: true,
      outcome_kind: 'Ready',
      branch_id: 'br_r1_A',
      intent_id: 'int_mv_r1',
      base_rev: 0,
      branch_parent_rev: 0,
      stale: false,
      selected_bundle_ids: ['bnd_r1_front'],
      payload_hash: 'ph',
      impact_plan: {
        base_rev: 0,
        base_state_hash: 'h0',
        direct_clip_ids: [],
        direct_subtitle_ids: [],
        target_tracks: ['trk_v1'],
        affected_ranges: [],
        linked_clip_ids: [],
        sync_children_ids: [],
        ripple_shifts: [],
        lock_impacts: [],
      },
      diff_report: {
        from_rev: 0,
        to_rev: 1,
        allowed_ranges: [r(300, 420)],
        first_mismatch: null,
        diff_ops: [
          {
            op_kind: 'replace',
            track_id: 'trk_v1',
            tl_range: r(300, 360),
            before_clip_ids: ['clp_dance_D'],
            after_clip_ids: ['clp_dance_A_front'],
            boundaries_removed: [t(870)],
            boundaries_added: [t(360)],
            frame_equivalence_preserved: true,
            within_allowed_ranges: true,
          },
        ],
        invariants_check: {
          outside_allowed_range_frame_diffs: 0,
          cumulative_lock_violations: 0,
          locked_clip_id_changes: 0,
          gap_frames_introduced: 0,
          overlap_frames_introduced: 0,
          freeze_pad_frames_introduced: 0,
          reverse_ripple_events: 0,
          duration_delta_frames: 0,
          unapproved_speed_changes: 0,
          unconfirmed_new_flash_frames_detected: 0,
          unusable_take_selected: 0,
          embedded_video_audio_unmuted: 0,
          guide_audio_export_leaks: 0,
          master_audio_integrity_equal: true,
          all_tracks_outside_allowed_hash_equal: true,
        },
        quality_gate_check: {
          vocal_anchors_within_2f_count: null,
          designated_beats_within_1f_permille: null,
        },
      },
      preview_diff_report_with_flash_confirmed: null,
      diagnostics: [],
      warnings: [],
      pending_reason: null,
      pending_anchors: [],
      pending_flash_ranges: [],
    } as ReviewDiffResponse;

    const origModel = buildTimelineCandidateOverlayModel({
      project,
      reviewState,
      previewBranchId: null,
      selectedBundleIds: ['bnd_r1_front'],
      diffResult,
    });
    expect(origModel.active).toBe(false);
    expect(origModel.readOnly).toBe(true);
    expect(origModel.bundleOverlays).toHaveLength(0);
    expect(origModel.lockZones).toHaveLength(1);
    expect(origModel.summary.hardLockCount).toBe(1);

    const optAModel = buildTimelineCandidateOverlayModel({
      project,
      reviewState,
      previewBranchId: 'br_r1_A',
      selectedBundleIds: ['bnd_r1_front'],
      diffResult,
    });
    expect(optAModel.active).toBe(true);
    expect(optAModel.readOnly).toBe(true);
    expect(optAModel.allowedRanges).toEqual([{ startFrame: 300, endFrame: 420, trackIds: ['trk_v1'] }]);
    expect(optAModel.bundleOverlays).toHaveLength(2);
    expect(optAModel.bundleOverlays[0]?.selected).toBe(true);
    expect(optAModel.bundleOverlays[0]?.splitFrames).toEqual([360]);
    expect(optAModel.bundleOverlays[1]?.selected).toBe(false);
    expect(optAModel.bundleOverlays[1]?.flashRanges).toEqual([{ startFrame: 417, endFrame: 420 }]);
    expect(optAModel.diffOverlays).toHaveLength(1);
    expect(optAModel.diffOverlays[0]?.boundariesAdded).toEqual([360]);
    expect(optAModel.diffOverlays[0]?.boundariesRemoved).toEqual([870]);
    expect(optAModel.predictedAutoLocks).toHaveLength(1);
    expect(optAModel.predictedAutoLocks[0]?.strength).toBe('AI_GUARD');
    expect(optAModel.outsideAllowedDiffs).toBe(0);
  });
});

describe('Astra 04 read-only preview switch notice', () => {
  it('states switching Orig/A/B never mutates the revision', () => {
    const orig = describePreviewSwitch(null, 7);
    expect(orig.readOnly).toBe(true);
    expect(orig.mutatesRevision).toBe(false);
    expect(orig.notice).toContain('읽기 전용 미리보기 (원안)');
    expect(orig.notice).toContain('rev=7 불변');
    expect(orig.notice).toContain('명시 적용 버튼 후에만 변경');
    const cand = describePreviewSwitch('br_r1_A', 7);
    expect(cand.notice).toContain('후보 br_r1_A');
    expect(cand.currentRev).toBe(7);
  });

  it('revision guard accepts only an unchanged rev', () => {
    expect(revisionUnchangedByPreviewSwitch(7, 7)).toBe(true);
    expect(revisionUnchangedByPreviewSwitch(7, 8)).toBe(false);
  });
});
