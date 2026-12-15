use montacut_core::session::Session;
use montacut_core::store::ProjectStore;
use montacut_desktop_lib::review_host::ReviewSidecarFile;
use montacut_desktop_lib::u12_harness::{
    U12GateStatusEntry, U12RealGateStatusEntry, all_23_human_checks, build_level2_8row_matrix,
    build_long_timeline_20m_500cuts_project, build_u12_human_check_template,
    count_abs_path_leaks_in_json, resolve_repo_path, run_u12_a03_m5_recovery,
    run_u12_a05_ruleset_portability, run_u12_a06_edit_and_shorts_integration,
};
use montacut_ir::model::{
    BranchStatus, CandidateBranch, Decision, EditIntent, RejectionEntry, ReviewBundle,
};
use montacut_ir::time::{RationalTime, TimeRange};
use montacut_ir::validate::validate_project;
use serde_json::json;
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

static INTEG_CTR: AtomicU64 = AtomicU64::new(0);

fn integ_tmp_dir(tag: &str) -> PathBuf {
    let n = INTEG_CTR.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!(
        "montacut_u12_integ_{tag}_{}_{}",
        std::process::id(),
        n
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("create integration temp dir");
    dir
}

fn copy_dir_recursive(src: &Path, dst: &Path) {
    fs::create_dir_all(dst).expect("mkdir dst");
    for entry in fs::read_dir(src).expect("readdir src") {
        let entry = entry.expect("entry");
        let from = entry.path();
        let to = dst.join(entry.file_name());
        if from.is_dir() {
            copy_dir_recursive(&from, &to);
        } else {
            fs::copy(&from, &to).expect("copy file");
        }
    }
}

#[test]
fn u12_ruleset_cross_work_transfer_and_needs_human_pick() {
    let entry = run_u12_a05_ruleset_portability().expect("run U12-A05");
    assert!(entry.ok, "U12-A05 failed: {entry:?}");
    assert_eq!(entry.status, "PASS");
    assert_eq!(entry.metrics["base_ruleset_abs_path_leaks"], 0);
    assert_eq!(entry.metrics["missing_role_status"], "NEEDS_HUMAN_PICK");
    assert_eq!(entry.metrics["range_expanded_without_consent"], false);
    assert_eq!(entry.metrics["forced_role_substitution_count"], 0);
}

#[test]
fn u12_shorts_u10_candidate_reaction_and_edit_completeness() {
    let dir = integ_tmp_dir("shorts_a06");
    let entry = run_u12_a06_edit_and_shorts_integration(&dir).expect("run U12-A06");
    assert!(entry.ok, "U12-A06 failed: {entry:?}");
    assert_eq!(entry.metrics["split_preserved_8_conditions"], true);
    assert_eq!(entry.metrics["transition_lcut_speedramp_ok"], true);
    assert_eq!(entry.metrics["shorts_u10_candidate_apply_ok"], true);
    assert_eq!(entry.metrics["lock05_negative_blocked"], true);
    assert_eq!(entry.metrics["korean_subtitle_ok"], true);
    assert_eq!(entry.metrics["shorts_reopen_hash_match"], true);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn u12_offline_store_and_recipe_relocation_portability() {
    let dir = integ_tmp_dir("relocation");
    let dir_a = dir.join("work_A");
    let dir_b = dir.join("work_B");

    let sh_path = resolve_repo_path("fixtures/synthetic/exchange/shorts.project.json");
    let proj_val: serde_json::Value =
        serde_json::from_slice(&fs::read(&sh_path).expect("read shorts fixture")).expect("json");
    assert_eq!(count_abs_path_leaks_in_json(&proj_val), 0);
    let proj: montacut_ir::model::Project =
        serde_json::from_value(proj_val).expect("deserialize project");
    assert!(validate_project(&proj).is_empty());

    let store_a = dir_a.join("store");
    let mut sess_a = Session::new(proj);
    let (mut sa, _) = ProjectStore::init_handle(&store_a, &sess_a).expect("init store A");

    let intent = EditIntent {
        intent_id: "int_reloc_test".into(),
        case_id: "U12-RELOC".into(),
        base_rev: 0,
        target_tracks: vec!["trk_v1".into()],
        allowed_ranges: vec![TimeRange {
            start: RationalTime::new(210, 30, 1),
            end: RationalTime::new(270, 30, 1),
        }],
        allowed_properties: vec!["asset_selection".into()],
        respected_locks: vec![],
        prompt_summary: "Relocation check".into(),
        ruleset_version: "shorts-rule/0.1".into(),
        requested_by: "human".into(),
    };
    let branch = CandidateBranch {
        branch_id: "br_reloc_01".into(),
        intent_id: intent.intent_id.clone(),
        parent_rev: 0,
        hypothesis_label: "Reloc candidate".into(),
        status: BranchStatus::Ready,
        available_for_redo: false,
        bundles: vec![ReviewBundle {
            bundle_id: "bnd_reloc_a".into(),
            tl_range: TimeRange {
                start: RationalTime::new(210, 30, 1),
                end: RationalTime::new(270, 30, 1),
            },
            requires_split_at: vec![],
            cross_boundary_dependencies: vec![],
            new_short_fragments_le_3f: vec![],
            ops: vec![],
            auto_locks_on_accept: vec![],
            dependencies: vec![],
            decision: Decision::Undecided,
        }],
        rejection_log: vec![RejectionEntry {
            bundle_id: "bnd_reloc_rej".into(),
            rejected_at_rev: 0,
            reason: "keep_for_portability".into(),
        }],
    };
    sa.commit_register_branch(&mut sess_a, branch, true)
        .expect("register branch");

    let mut sidecar = ReviewSidecarFile::default();
    sidecar.active_intent_id = Some(intent.intent_id.clone());
    sidecar.intents.insert(intent.intent_id.clone(), intent);
    sidecar.save_atomic(Some(&store_a)).expect("save sidecar A");
    let hashes_a = sess_a.four_state_hashes().expect("hashes A");
    drop(sa);

    // Move/copy directory offline to an unrelated path DIR_B and open
    copy_dir_recursive(&dir_a, &dir_b);
    let (_sb, sess_b, _) = ProjectStore::open_store(&dir_b.join("store")).expect("open store B");
    let hashes_b = sess_b.four_state_hashes().expect("hashes B");
    assert_eq!(hashes_a, hashes_b);
    let br_b = sess_b
        .candidate_store()
        .get("br_reloc_01")
        .expect("candidate branch survived relocation");
    assert_eq!(br_b.rejection_log.len(), 1);
    let sidecar_b = ReviewSidecarFile::load_from_store_dir(Some(&dir_b.join("store")));
    assert_eq!(sidecar_b.active_intent_id.as_deref(), Some("int_reloc_test"));

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn u12_m5_100x_crash_and_0_2_0_migration_smoke() {
    let dir = integ_tmp_dir("m5_smoke");
    let entry = run_u12_a03_m5_recovery(&dir).expect("run M5 recovery");
    assert!(entry.ok, "M5 recovery failed: {entry:?}");
    assert_eq!(entry.metrics["branch_store_recoveries"], 100);
    assert_eq!(entry.metrics["autolock_recoveries"], 100);
    assert_eq!(entry.metrics["sidecar_recoveries"], 100);
    assert_eq!(entry.metrics["unsupported_version_rejected_zero_bytes"], true);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn u12_long_20m_500cuts_and_level2_8row_honesty() {
    let proj = build_long_timeline_20m_500cuts_project(
        &[
            ("src/v0.mp4".into(), "1".repeat(64)),
            ("src/v1.mp4".into(), "2".repeat(64)),
        ],
        "src/master.wav",
        &"3".repeat(64),
    );
    assert!(validate_project(&proj).is_empty());
    assert_eq!(proj.timeline.clips.len(), 501);
    assert_eq!(proj.timeline.tracks.len(), 8);

    let mut auto_gates = BTreeMap::new();
    for i in 1..=8 {
        let id = format!("U12-A{i:02}");
        auto_gates.insert(
            id.clone(),
            U12GateStatusEntry {
                case_id: id,
                status: "PASS".into(),
                ok: true,
                reason: None,
                detail: "ok".into(),
                metrics: json!({}),
            },
        );
    }
    let mut real_gates = BTreeMap::new();
    for (id, kind) in [
        ("U10-A08_htp_chorus_2nd", "MV_CHORUS_2ND"),
        ("U12-R01_htp_full_song", "MV_FULL_SONG"),
        ("U12-R02_nakwon_shorts", "SHORTS_REAL"),
        ("U12-R03_cross_work_ruleset_transfer", "CROSS_WORK"),
    ] {
        real_gates.insert(
            id.into(),
            U12RealGateStatusEntry {
                case_id: id.into(),
                work_kind: kind.into(),
                status: "NOT_RUN".into(),
                ok: false,
                reason: Some("MISSING_APPROVED_COPY".into()),
                copy_path_provided: false,
                source_immutable_ok: None,
                detail: "not run".into(),
                metrics: json!({}),
            },
        );
    }

    let checks = all_23_human_checks();
    assert_eq!(checks.len(), 23);
    let ids: BTreeSet<&str> = checks.iter().map(|c| c.id.as_str()).collect();
    assert!(ids.contains("H-01") && ids.contains("M-05") && ids.contains("C-01"));
    assert!(ids.contains("R-03") && ids.contains("S-05") && ids.contains("L2-04"));

    let matrix = build_level2_8row_matrix(&auto_gates, &real_gates, &checks);
    assert_eq!(matrix.len(), 8);
    assert!(matrix
        .iter()
        .all(|r| r.overall == "PENDING_REAL_WORKS_AND_HUMAN_CHECK"));

    let pkg = build_u12_human_check_template("mac2-muse", &checks, None);
    assert_eq!(pkg["overall_status"], "PENDING_HUMAN_CHECK");
    assert_eq!(pkg["auto_pass_prohibited"], true);
}
