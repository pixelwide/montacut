mod common;

use common::{assert_6state_immutable, frames, frames_t, load_project};
use montacut_core::{
    CommandOutcome, ManualCommand, ProjectStore, Session, SessionViewIntent, StoreError,
    TransportAction, session_snapshot_hash,
};
use montacut_ir::canon::{sha256_hex, state_hash};
use montacut_ir::framemap::frame_map_hash;
use serde_json::Value;
use std::fs;
use std::path::PathBuf;

fn runtime_tmp_dir(name: &str) -> PathBuf {
    let base = common::repo_root()
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join(".build-cache/montacut-runtime-cache/u04/tmp");
    let dir = base.join(name);
    if dir.exists() {
        fs::remove_dir_all(&dir).expect("clean prior test dir");
    }
    fs::create_dir_all(&dir).expect("create tmp test dir");
    dir
}

#[test]
fn store_multigen_oplog_tail_idempotence_and_lock_contention() {
    let dir = runtime_tmp_dir("store_multigen_and_lock");
    let store_dir = dir.join("proj_store");

    let mut prep = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    prep.lock_table
        .retain(|l| l.lock_id != "lck_expr_F" && l.lock_id != "lck_expr_edges");
    prep.cumulative_protected_set
        .protected_lock_id_set
        .retain(|id| id != "lck_expr_F" && id != "lck_expr_edges");
    prep.cumulative_protected_set
        .entries
        .retain(|e| e.lock_id != "lck_expr_F" && e.lock_id != "lck_expr_edges");

    let mut session = Session::new(prep);
    let (mut store, meta1) = ProjectStore::init_handle(&store_dir, &session).expect("init store");
    assert_eq!(meta1.generation, 1);

    // Commit op1 WITHOUT writing a snapshot (lives in op_log tail)
    let out1 = store
        .commit_manual(
            &mut session,
            ManualCommand::RollEdit {
                left_clip_id: "clp_expr_F".into(),
                right_clip_id: "clp_dance_D".into(),
                new_boundary_time: frames_t(298),
            },
            false,
        )
        .expect("commit op1");
    assert!(matches!(out1, CommandOutcome::Committed { .. }));

    // Save generation 2 explicitly
    let meta2 = store.save_generation(&session).expect("save gen 2");
    assert_eq!(meta2.generation, 2);

    // Commit op2 WITHOUT snapshot (op_log tail beyond gen 2)
    let out2 = store
        .commit_manual(
            &mut session,
            ManualCommand::SplitClip {
                clip_id: "clp_dance_D".into(),
                split_time: frames_t(360),
                left_clip_id: "clp_dance_D_l".into(),
                right_clip_id: "clp_dance_D_r".into(),
            },
            false,
        )
        .expect("commit op2 tail");
    assert!(matches!(out2, CommandOutcome::Committed { .. }));

    // Writer lock contention while store handle is alive
    let blocked = ProjectStore::open_store(&store_dir);
    assert!(
        matches!(blocked, Err(StoreError::LockContention(_))),
        "expected LockContention while live handle holds lock"
    );

    let expected_hashes = session.four_state_hashes().expect("four state hashes");
    let expected_snap_hash = session_snapshot_hash(&session.export_snapshot()).expect("snap hash");

    drop(store);

    // Open #1 replays tail (1 entry) cleanly
    let (s_reopen1, report1) = ProjectStore::open(&store_dir).expect("open #1");
    assert_eq!(report1.active_generation, 2);
    assert!(!report1.fallback_used);
    assert_eq!(report1.replayed_tail_entries, 1);
    assert_eq!(s_reopen1.four_state_hashes().unwrap(), expected_hashes);
    assert_eq!(
        session_snapshot_hash(&s_reopen1.export_snapshot()).unwrap(),
        expected_snap_hash
    );

    // Open #2 must be completely idempotent (0 mutations, 0 extra bytes appended)
    let oplog_len_before = fs::metadata(store_dir.join("op_log.jsonl"))
        .expect("oplog meta")
        .len();
    let (s_reopen2, report2) = ProjectStore::open(&store_dir).expect("open #2");
    let oplog_len_after = fs::metadata(store_dir.join("op_log.jsonl"))
        .expect("oplog meta 2")
        .len();
    assert_eq!(oplog_len_before, oplog_len_after);
    assert_6state_immutable(&s_reopen1, &s_reopen2);
    assert_eq!(report2.replayed_tail_entries, 1);

    // Also test rejected command does not pollute op_log
    let (mut store3, mut s3, _) = ProjectStore::open_store(&store_dir).expect("open_store #3");
    let bad_out = store3
        .commit_manual(
            &mut s3,
            ManualCommand::RollEdit {
                left_clip_id: "clp_vocal_S".into(),
                right_clip_id: "clp_end_E".into(),
                new_boundary_time: frames_t(835),
            },
            false,
        )
        .expect("rejected edit returns Ok(Rejected)");
    assert!(matches!(bad_out, CommandOutcome::Rejected { .. }));
    assert_eq!(
        fs::metadata(store_dir.join("op_log.jsonl")).unwrap().len(),
        oplog_len_after
    );

    // Avoid unused warning on frames helper in this module
    let _ = frames(0, 1);
    let _ = dir;
}

#[test]
fn schema_compat_020_migration_and_unsupported_fail_closed() {
    let dir = runtime_tmp_dir("schema_compat_test");
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let v0_020_path = manifest_dir.join("tests/fixtures/mv_v0_schema_0_2_0.json");
    let raw_020_bytes = fs::read(&v0_020_path).expect("read 0.2.0 fixture");
    let raw_020_sha = format!("sha256:{}", sha256_hex(&raw_020_bytes));

    let v0_golden = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let expected_fm = frame_map_hash(&v0_golden).unwrap();
    let expected_st = state_hash(&v0_golden).unwrap();

    // SCHEMA-MIGRATE-020: init_from_project_file preserves raw 0.2.0 in backups/ and produces clean 0.2.1
    let migrated_store_dir = dir.join("migrated_020");
    let (mut store, session, report) =
        ProjectStore::init_from_project_file(&migrated_store_dir, &v0_020_path)
            .expect("init from 0.2.0 project");
    assert_eq!(report.migrated_from.as_deref(), Some("montacut-ir/0.2.0"));
    assert_eq!(report.backup_files.len(), 1);
    assert_eq!(
        session.project().schema_version,
        montacut_ir::model::SCHEMA_VERSION
    );
    assert_eq!(session.frame_map_hash().unwrap(), expected_fm);
    assert_eq!(session.state_hash().unwrap(), expected_st);

    let backup_bytes = fs::read(&report.backup_files[0]).expect("read backup file");
    assert_eq!(format!("sha256:{}", sha256_hex(&backup_bytes)), raw_020_sha);

    // Save next generation -> persisted snapshot is 0.2.1; reopen has migrated_from = None
    let _ = store
        .save_generation(&session)
        .expect("save upgraded 0.2.1");
    drop(store);
    let (reopened_s, reopen_report) =
        ProjectStore::open(&migrated_store_dir).expect("reopen upgraded 0.2.1 store");
    assert_eq!(reopen_report.migrated_from, None);
    assert_eq!(reopened_s.frame_map_hash().unwrap(), expected_fm);
    assert_eq!(
        reopened_s.project().schema_version,
        montacut_ir::model::SCHEMA_VERSION
    );

    // Check backups dir retained original 0.2.0 untouched
    let backups_count = fs::read_dir(migrated_store_dir.join("backups"))
        .unwrap()
        .count();
    assert_eq!(backups_count, 1);

    // SCHEMA-REJECT-UNSUP: 0.1.0, 0.3.0, 1.0.0, unknown/9.9.9 must fail closed with 0 bytes written
    let v0_raw_json = fs::read_to_string(
        common::repo_root().join("fixtures/synthetic/exchange/mv_v0.project.json"),
    )
    .expect("read v0 json");
    for (idx, bad_ver) in [
        "montacut-ir/0.1.0",
        "montacut-ir/0.3.0",
        "montacut-ir/1.0.0",
        "unknown/9.9.9",
    ]
    .iter()
    .enumerate()
    {
        let mut v: Value = serde_json::from_str(&v0_raw_json).unwrap();
        v["schema_version"] = Value::String((*bad_ver).to_string());
        let bad_file = dir.join(format!("unsupported_{idx}.json"));
        let serialized = serde_json::to_string_pretty(&v).unwrap();
        fs::write(&bad_file, &serialized).unwrap();
        let before_sha = sha256_hex(fs::read(&bad_file).unwrap().as_slice());

        let target_store_dir = dir.join(format!("unsup_store_{idx}"));
        let target_backup_dir = dir.join(format!("unsup_backup_{idx}"));
        let res_load =
            ProjectStore::load_project_file_with_migration(&bad_file, Some(&target_backup_dir));
        assert!(
            matches!(res_load, Err(StoreError::SchemaVersionUnsupported { .. })),
            "load_project_file must fail closed for {bad_ver}, got {res_load:?}"
        );
        assert!(!target_backup_dir.exists(), "0 backup bytes allowed");

        let res_init = ProjectStore::init_from_project_file(&target_store_dir, &bad_file);
        assert!(
            matches!(res_init, Err(StoreError::SchemaVersionUnsupported { .. })),
            "init_from_project_file must fail closed for {bad_ver}"
        );
        assert!(!target_store_dir.exists(), "0 store bytes allowed");
        assert_eq!(
            sha256_hex(fs::read(&bad_file).unwrap().as_slice()),
            before_sha
        );
    }

    // Snapshot from a future/unsupported writer (schema_version 9.9.0 with matching CURRENT sha) fails closed
    let snap2_path = migrated_store_dir.join("generations/gen-000002/snapshot.json");
    let mut snap_val: Value =
        serde_json::from_slice(&fs::read(&snap2_path).expect("read snap2")).unwrap();
    snap_val["schema_version"] = Value::String("montacut-ir/9.9.0".to_string());
    let fut_bytes = serde_json::to_vec(&snap_val).unwrap();
    let fut_sha = format!("sha256:{}", sha256_hex(&fut_bytes));
    fs::write(&snap2_path, &fut_bytes).unwrap();
    let cur_path = migrated_store_dir.join("CURRENT");
    let mut cur_val: Value =
        serde_json::from_slice(&fs::read(&cur_path).expect("read CURRENT")).unwrap();
    cur_val["snapshot_sha256"] = Value::String(fut_sha);
    fs::write(&cur_path, serde_json::to_vec(&cur_val).unwrap()).unwrap();
    let reopen_tampered = ProjectStore::open(&migrated_store_dir);
    assert!(
        matches!(
            reopen_tampered,
            Err(StoreError::SchemaVersionUnsupported { .. })
        ),
        "unsupported future store snapshot schema version must fail closed, got {reopen_tampered:?}"
    );

    println!("SCHEMA_COMPAT: 0.2.0->0.2.1 PASS, unsupported=[0.1.0,0.3.0,1.0.0,unknown] REJECT");
}

#[test]
fn tail_replay_restores_non_logged_host_defaults_before_session_hash_check() {
    use montacut_core::ManualCommand;
    use montacut_ir::model::{BranchStatus, CandidateBranch};

    fn add_default_branch(session: &mut Session) {
        if !session.candidate_store().is_empty() {
            return;
        }
        session.register_branch(CandidateBranch {
            branch_id: "ab_readonly_opt_a".into(),
            intent_id: "u07_fixed_ab".into(),
            parent_rev: session.project().current_rev,
            hypothesis_label: "Option A (Read-Only Preview)".into(),
            status: BranchStatus::Ready,
            available_for_redo: false,
            bundles: Vec::new(),
            rejection_log: Vec::new(),
        });
    }

    let dir = runtime_tmp_dir("non_logged_default_branch_replay");
    let store_dir = dir.join("proj_store");
    let mut prep = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    prep.lock_table
        .retain(|l| l.lock_id != "lck_expr_F" && l.lock_id != "lck_expr_edges");
    prep.cumulative_protected_set
        .protected_lock_id_set
        .retain(|id| id != "lck_expr_F" && id != "lck_expr_edges");
    prep.cumulative_protected_set
        .entries
        .retain(|e| e.lock_id != "lck_expr_F" && e.lock_id != "lck_expr_edges");

    let mut session = Session::new(prep);
    let (mut store, _) = ProjectStore::init_handle(&store_dir, &session).expect("init store");
    // Mimic ProjectHost: defaults are registered after the initial gen-1 snapshot.
    add_default_branch(&mut session);
    let out = store
        .commit_manual(
            &mut session,
            ManualCommand::RollEdit {
                left_clip_id: "clp_expr_F".into(),
                right_clip_id: "clp_dance_D".into(),
                new_boundary_time: frames_t(298),
            },
            false,
        )
        .expect("commit tail op");
    assert!(matches!(out, CommandOutcome::Committed { .. }));
    let expected_hashes = session.four_state_hashes().expect("hashes");
    drop(store);

    // Without restoring the host default, replay from gen-1 fails the session_hash check.
    let no_defaults = ProjectStore::open(&store_dir);
    assert!(
        matches!(no_defaults, Err(StoreError::CorruptLog(_))),
        "expected session_hash mismatch without host defaults, got {no_defaults:?}"
    );
    // Reopen with the host init callback restores defaults before replay and succeeds.
    let (mut reopened_store, reopened, report) =
        ProjectStore::open_store_with_session_init(&store_dir, add_default_branch)
            .expect("reopen with host defaults");
    assert_eq!(report.replayed_tail_entries, 1);
    assert_eq!(reopened.four_state_hashes().unwrap(), expected_hashes);
    assert_eq!(reopened.candidate_store().len(), 1);
    let _ = reopened_store.save_generation(&reopened);
}

#[test]
fn save_and_reopen_restores_persisted_view_playhead() {
    let dir = runtime_tmp_dir("view_playhead_restore");
    let store_dir = dir.join("proj_store");
    let mut session = Session::new(load_project(
        "fixtures/synthetic/exchange/mv_v0.project.json",
    ));
    let (mut store, _) = ProjectStore::init_handle(&store_dir, &session).expect("init store");
    let state_hash_before = session.state_hash().unwrap();
    let rev_before = session.project().current_rev;

    session
        .apply_view_intent(SessionViewIntent::Transport(TransportAction::StepFrames(48)))
        .expect("seek playhead");
    session
        .apply_view_intent(SessionViewIntent::SelectClips(vec!["clp_intro_I".into()]))
        .expect("select clip");
    assert_eq!(session.view_state().playhead.num, 48);
    assert_eq!(session.state_hash().unwrap(), state_hash_before);
    assert_eq!(session.project().current_rev, rev_before);

    let expected_snapshot_hash = session_snapshot_hash(&session.export_snapshot()).unwrap();
    store.save_generation(&session).expect("save generation");
    drop(store);

    let (reopened, report) = ProjectStore::open(&store_dir).expect("reopen store");
    assert_eq!(report.replayed_tail_entries, 0);
    assert_eq!(reopened.view_state().playhead.num, 48);
    assert_eq!(
        reopened.view_state().selected_clip_ids,
        vec!["clp_intro_I".to_string()]
    );
    assert_eq!(reopened.state_hash().unwrap(), state_hash_before);
    assert_eq!(reopened.project().current_rev, rev_before);
    assert_eq!(
        session_snapshot_hash(&reopened.export_snapshot()).unwrap(),
        expected_snapshot_hash
    );
}
