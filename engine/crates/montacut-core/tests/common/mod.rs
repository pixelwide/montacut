#![allow(dead_code)]

use montacut_core::{Session, diff_projects};
use montacut_ir::canon::{payload_hash, state_hash};
use montacut_ir::framemap::{frame_map_hash, video_source_frame};
use montacut_ir::model::{
    ApplyRequest, ApprovalSource, AutoLock, BranchStatus, CandidateBranch, Decision, DiffReport,
    EditHistory, EditIntent, EditOp, LockCode, LockStrength, LockType, OpType, Project,
    ReviewBundle,
};
use montacut_ir::time::{RationalTime, Speed, TimeRange};
use serde_json::Value;
use std::path::PathBuf;

pub fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .to_path_buf()
}

pub fn load_json(rel: &str) -> Value {
    let text = std::fs::read_to_string(repo_root().join(rel)).expect("read fixture json");
    serde_json::from_str(&text).expect("parse fixture json")
}

pub fn load_project(rel: &str) -> Project {
    let text = std::fs::read_to_string(repo_root().join(rel)).expect("read project json");
    serde_json::from_str(&text).expect("parse project json")
}

pub fn load_mv_history() -> EditHistory {
    let text =
        std::fs::read_to_string(repo_root().join("fixtures/synthetic/exchange/mv_history.json"))
            .expect("read mv_history.json");
    serde_json::from_str(&text).expect("parse mv_history.json")
}

pub fn frames_t(n: i64) -> RationalTime {
    RationalTime::new(n, 30, 1)
}

pub fn frames(a: i64, b: i64) -> TimeRange {
    TimeRange {
        start: frames_t(a),
        end: frames_t(b),
    }
}

pub fn assert_6state_immutable(before: &Session, after: &Session) {
    assert_eq!(before.project().timeline, after.project().timeline);
    assert_eq!(before.project().lock_table, after.project().lock_table);
    assert_eq!(
        before.project().cumulative_protected_set,
        after.project().cumulative_protected_set
    );
    assert_eq!(
        before.project().active_branch_id,
        after.project().active_branch_id
    );
    assert_eq!(before.undo_stack(), after.undo_stack());
    assert_eq!(before.redo_stack(), after.redo_stack());
    assert_eq!(before.project().current_rev, after.project().current_rev);
    assert_eq!(before.project().audit_seq, after.project().audit_seq);
    assert_eq!(
        state_hash(before.project()).unwrap(),
        state_hash(after.project()).unwrap()
    );
    assert_eq!(
        frame_map_hash(before.project()).unwrap(),
        frame_map_hash(after.project()).unwrap()
    );
}

pub fn assert_all_15_invariants_clean(diff: &DiffReport) {
    let inv = &diff.invariants_check;
    assert_eq!(inv.outside_allowed_range_frame_diffs, 0);
    assert_eq!(inv.cumulative_lock_violations, 0);
    assert_eq!(inv.locked_clip_id_changes, 0);
    assert_eq!(inv.gap_frames_introduced, 0);
    assert_eq!(inv.overlap_frames_introduced, 0);
    assert_eq!(inv.freeze_pad_frames_introduced, 0);
    assert_eq!(inv.reverse_ripple_events, 0);
    assert_eq!(inv.duration_delta_frames, 0);
    assert_eq!(inv.unapproved_speed_changes, 0);
    assert_eq!(inv.unconfirmed_new_flash_frames_detected, 0);
    assert_eq!(inv.unusable_take_selected, 0);
    assert_eq!(inv.embedded_video_audio_unmuted, 0);
    assert_eq!(inv.guide_audio_export_leaks, 0);
    assert!(inv.master_audio_integrity_equal);
    assert!(inv.all_tracks_outside_allowed_hash_equal);
    assert!(diff.first_mismatch.is_none());
}

/// Hand-crafted MV-R2 branch/intent/request replacing [840,900) (`clp_end_E` + `clp_end_G` -> `clp_end_L` L[5,65)).
pub fn build_mv_r2_pack(project: &Project) -> (EditIntent, CandidateBranch, ApplyRequest) {
    let intent = EditIntent {
        intent_id: "int_mv_r2".into(),
        case_id: "MV-R2".into(),
        base_rev: project.current_rev,
        target_tracks: vec!["trk_v1".into()],
        allowed_ranges: vec![frames(840, 900)],
        allowed_properties: vec![
            "asset_selection".into(),
            "src_range".into(),
            "internal_cuts".into(),
            "auto_lock_on_accept".into(),
        ],
        respected_locks: project
            .lock_table
            .iter()
            .map(|l| l.lock_id.clone())
            .collect(),
        prompt_summary: "[840,900) L[5,65) 단일 클립 병합 교체".into(),
        ruleset_version: "mv-chorus-rule/0.2".into(),
        requested_by: "human".into(),
    };
    let branch = CandidateBranch {
        branch_id: "br_r2_L".into(),
        intent_id: intent.intent_id.clone(),
        parent_rev: project.current_rev,
        hypothesis_label: "L[5,65) 끝 두 박 단일 클립".into(),
        status: BranchStatus::Ready,
        available_for_redo: false,
        bundles: vec![ReviewBundle {
            bundle_id: "bnd_r2_end".into(),
            tl_range: frames(840, 900),
            requires_split_at: vec![],
            cross_boundary_dependencies: vec![],
            new_short_fragments_le_3f: vec![],
            ops: vec![
                EditOp {
                    op_id: "op_r2_del_g".into(),
                    op_type: OpType::DeleteClip,
                    target_clip_id: "clp_end_G".into(),
                    split_time: None,
                    resulting_clip_ids: vec![],
                    new_clip_id: None,
                    new_asset_id: None,
                    new_src_range: None,
                    new_speed: None,
                    new_audio_muted: None,
                    reason: "870 경계 제거를 위한 G 제거".into(),
                },
                EditOp {
                    op_id: "op_r2_rep_e".into(),
                    op_type: OpType::ReplaceClip,
                    target_clip_id: "clp_end_E".into(),
                    split_time: None,
                    resulting_clip_ids: vec![],
                    new_clip_id: Some("clp_end_L".into()),
                    new_asset_id: Some("ast_end_L".into()),
                    new_src_range: Some(frames(5, 65)),
                    new_speed: Some(Speed::ONE),
                    new_audio_muted: Some(true),
                    reason: "L[5,65) 단일 60f 교체".into(),
                },
            ],
            auto_locks_on_accept: vec![AutoLock {
                lock_id: "lck_end_L".into(),
                lock_code: LockCode::L03,
                lock_type: LockType::VisualSelection,
                strength: LockStrength::AiGuard,
                tl_range: frames(840, 900),
                guard_adjacent_transition: true,
                guard_audio_overlap: true,
                guard_speed_ramp: true,
            }],
            dependencies: vec![],
            decision: Decision::Accept,
        }],
        rejection_log: vec![],
    };
    let selected = vec!["bnd_r2_end".to_string()];
    let ph = payload_hash(&branch, &selected, &[]).unwrap();
    let req = ApplyRequest {
        request_id: "req_r2_01".into(),
        idempotency_key: "idem_proj_mv_r2_01".into(),
        project_id: project.project_id.clone(),
        intent_id: intent.intent_id.clone(),
        base_rev: project.current_rev,
        branch_id: branch.branch_id.clone(),
        selected_bundle_ids: selected,
        explicit_flash_confirm_ranges: vec![],
        payload_hash: ph,
        approval_source: ApprovalSource::GuiHuman,
    };
    (intent, branch, req)
}

pub fn assert_spot(p: &Project, frame: i64, expected_asset: &str, expected_src_frame: i64) {
    let got = video_source_frame(p, "trk_v1", frame)
        .unwrap()
        .expect("frame present");
    assert_eq!(got.0, expected_asset, "spot frame {frame} asset");
    assert_eq!(got.1, expected_src_frame, "spot frame {frame} src_frame");
}

pub fn check_diff_clean(before: &Project, after: &Project, allowed: &[TimeRange]) -> DiffReport {
    let d = diff_projects(before, after, allowed, &[]).unwrap();
    assert_all_15_invariants_clean(&d);
    d
}
