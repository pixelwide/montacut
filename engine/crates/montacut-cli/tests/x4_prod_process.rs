use montacut_ir::canon::payload_hash;
use montacut_ir::model::{
    ApplyRequest, ApprovalSource, AutoLock, BranchStatus, CandidateBranch, Decision, EditHistory,
    EditIntent, EditOp, LockCode, LockStrength, LockType, OpType, Project, ReviewBundle,
};
use montacut_ir::time::{RationalTime, Speed, TimeRange};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

struct ScopedTempDir(PathBuf);

impl std::ops::Deref for ScopedTempDir {
    type Target = Path;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

impl Drop for ScopedTempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn temp_dir(name: &str) -> ScopedTempDir {
    let dir = std::env::temp_dir().join(format!("montacut_cli_{name}_{}", std::process::id()));
    if dir.exists() {
        fs::remove_dir_all(&dir).expect("clean prior cli tmp");
    }
    fs::create_dir_all(&dir).expect("create cli tmp");
    ScopedTempDir(dir)
}

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .to_path_buf()
}

fn cli_bin() -> &'static str {
    env!("CARGO_BIN_EXE_montacut-cli")
}

fn run_cli(args: &[&str]) -> (i32, String, String) {
    let out = Command::new(cli_bin())
        .args(args)
        .output()
        .expect("spawn montacut-cli");
    let code = out.status.code().unwrap_or(-1);
    let stdout = String::from_utf8_lossy(&out.stdout).into_owned();
    let stderr = String::from_utf8_lossy(&out.stderr).into_owned();
    (code, stdout, stderr)
}

fn frames_t(n: i64) -> RationalTime {
    RationalTime::new(n, 30, 1)
}

fn frames(a: i64, b: i64) -> TimeRange {
    TimeRange {
        start: frames_t(a),
        end: frames_t(b),
    }
}

fn write_mv_r2_files(dir: &Path, project: &Project, base_rev: i64) -> (PathBuf, PathBuf, PathBuf) {
    let intent = EditIntent {
        intent_id: "int_mv_r2".into(),
        case_id: "MV-R2".into(),
        base_rev,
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
        prompt_summary: "[840,900) L[5,65)".into(),
        ruleset_version: "mv-chorus-rule/0.2".into(),
        requested_by: "human".into(),
    };
    let branch = CandidateBranch {
        branch_id: "br_r2_L".into(),
        intent_id: intent.intent_id.clone(),
        parent_rev: base_rev,
        hypothesis_label: "L[5,65)".into(),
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
                    reason: "delete G".into(),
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
                    reason: "replace E with L".into(),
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
        request_id: "req_r2_cli".into(),
        idempotency_key: "idem_proj_mv_r2_cli".into(),
        project_id: project.project_id.clone(),
        intent_id: intent.intent_id.clone(),
        base_rev,
        branch_id: branch.branch_id.clone(),
        selected_bundle_ids: selected,
        explicit_flash_confirm_ranges: vec![],
        payload_hash: ph,
        approval_source: ApprovalSource::CliHuman,
    };

    let ip = dir.join("r2_intent.json");
    let bp = dir.join("r2_branch.json");
    let rp = dir.join("r2_req.json");
    fs::write(&ip, serde_json::to_vec_pretty(&intent).unwrap()).unwrap();
    fs::write(&bp, serde_json::to_vec_pretty(&branch).unwrap()).unwrap();
    fs::write(&rp, serde_json::to_vec_pretty(&req).unwrap()).unwrap();
    (ip, bp, rp)
}

#[test]
fn x4_prod_a_b_c_and_cli_relink_across_separate_processes() {
    let tmp = temp_dir("x4_prod");
    let root = repo_root();
    let ex = root.join("fixtures/synthetic/exchange");
    let manifest: Value =
        serde_json::from_slice(&fs::read(ex.join("manifest.json")).unwrap()).unwrap();
    let hash_for = |name: &str, key: &str| -> String {
        manifest["documents"]
            .as_array()
            .unwrap()
            .iter()
            .find(|d| d["name"] == name)
            .unwrap()["hashes"][key]
            .as_str()
            .unwrap()
            .to_string()
    };

    let v0_path = ex.join("mv_v0.project.json");
    let v1_proj: Project =
        serde_json::from_slice(&fs::read(ex.join("mv_v1.project.json")).unwrap()).unwrap();
    let hist: EditHistory =
        serde_json::from_slice(&fs::read(ex.join("mv_history.json")).unwrap()).unwrap();

    let v0_state = hash_for("mv_v0.project", "state_hash");
    let v1_fm = hash_for("mv_v1.project", "frame_map_hash");
    let v2_fm = hash_for("mv_v2.project", "frame_map_hash");

    let r1_intent_p = tmp.join("r1_intent.json");
    let r1_branch_p = tmp.join("r1_branch.json");
    let r1_req_p = tmp.join("r1_req.json");
    fs::write(&r1_intent_p, serde_json::to_vec(&hist.edit_intent).unwrap()).unwrap();
    fs::write(
        &r1_branch_p,
        serde_json::to_vec(&hist.candidate_branch).unwrap(),
    )
    .unwrap();
    fs::write(&r1_req_p, serde_json::to_vec(&hist.apply_request).unwrap()).unwrap();

    // ---- MV-X4-PROD-A & C: separate child OS processes ----
    let store_a = tmp.join("store_a");
    let (c, out, err) = run_cli(&[
        "store",
        "init",
        "--dir",
        store_a.to_str().unwrap(),
        "--project",
        v0_path.to_str().unwrap(),
    ]);
    assert_eq!(c, 0, "init failed: {err}");
    let init_json: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(init_json["four_state_hashes"]["state_hash"], v0_state);

    // Proc 2: MV-R1 with snapshot saved
    let (c, out, err) = run_cli(&[
        "store",
        "apply",
        "--dir",
        store_a.to_str().unwrap(),
        "--intent",
        r1_intent_p.to_str().unwrap(),
        "--branch",
        r1_branch_p.to_str().unwrap(),
        "--request",
        r1_req_p.to_str().unwrap(),
    ]);
    assert_eq!(c, 0, "apply R1 failed: {err}");
    let r1_json: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(r1_json["status"], "COMMITTED");
    assert_eq!(r1_json["current_rev"], 1);
    assert_eq!(r1_json["audit_seq"], 1);
    assert_eq!(r1_json["four_state_hashes"]["frame_map_hash"], v1_fm);
    let r1_state = r1_json["four_state_hashes"]["state_hash"]
        .as_str()
        .unwrap()
        .to_string();

    // Proc 3 (MV-X4-PROD-A): undo in separate process -> rev 0, audit_seq 2, state_hash == V0
    let (c, out, err) = run_cli(&[
        "store",
        "undo",
        "--dir",
        store_a.to_str().unwrap(),
        "--no-snapshot",
    ]);
    assert_eq!(c, 0, "undo failed: {err}");
    let u_json: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(u_json["current_rev"], 0);
    assert_eq!(u_json["audit_seq"], 2);
    assert_eq!(u_json["four_state_hashes"]["state_hash"], v0_state);

    // Proc 4 (MV-X4-PROD-A): redo --no-snapshot -> rev 1, audit_seq 3, V1 restored via tail replay
    let (c, out, err) = run_cli(&[
        "store",
        "redo",
        "--dir",
        store_a.to_str().unwrap(),
        "--no-snapshot",
    ]);
    assert_eq!(c, 0, "redo failed: {err}");
    let redo_json: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(redo_json["current_rev"], 1);
    assert_eq!(redo_json["audit_seq"], 3);
    assert_eq!(redo_json["four_state_hashes"]["state_hash"], r1_state);
    assert_eq!(redo_json["four_state_hashes"]["frame_map_hash"], v1_fm);

    // Proc 5 (MV-X4-PROD-C): apply MV-R2 with --no-snapshot (op_log tail replay only!)
    let (r2_i, r2_b, r2_r) = write_mv_r2_files(&tmp, &v1_proj, 1);
    let (c, out, err) = run_cli(&[
        "store",
        "apply",
        "--dir",
        store_a.to_str().unwrap(),
        "--intent",
        r2_i.to_str().unwrap(),
        "--branch",
        r2_b.to_str().unwrap(),
        "--request",
        r2_r.to_str().unwrap(),
        "--no-snapshot",
    ]);
    assert_eq!(c, 0, "apply R2 tail failed: {err}");
    let r2_json: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(r2_json["status"], "COMMITTED");
    assert_eq!(r2_json["current_rev"], 2);
    assert_eq!(r2_json["audit_seq"], 4);
    assert_eq!(r2_json["four_state_hashes"]["frame_map_hash"], v2_fm);
    let r2_four = r2_json["four_state_hashes"].clone();
    let r2_sess_hash = r2_json["session_hash"].clone();

    // Proc 6: fresh inspect process verifies tail replay restored all 4 individual hashes + session_hash + CandidateStore
    let (c, out, err) = run_cli(&["inspect", "--store", store_a.to_str().unwrap()]);
    assert_eq!(c, 0, "inspect tail store failed: {err}");
    let insp: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(insp["current_rev"], 2);
    assert_eq!(insp["audit_seq"], 4);
    assert_eq!(insp["active_branch_id"], "br_r2_L");
    assert_eq!(insp["four_state_hashes"], r2_four);
    assert_eq!(insp["session_hash"], r2_sess_hash);
    assert_eq!(insp["candidate_store_count"], 2);
    assert!(
        insp["open_report"]["replayed_tail_entries"]
            .as_u64()
            .unwrap()
            >= 3
    );

    // ---- MV-X4-PROD-B: Rejection branch + RejectionLog persisted across processes ----
    let mut bad_req_branch = hist.candidate_branch.clone();
    bad_req_branch.branch_id = "br_bad_locked".into();
    // Target locked clp_expr_F [240, 300) -> rejected cleanly + recorded in rejection_log
    bad_req_branch.bundles[0].tl_range = frames(240, 300);
    bad_req_branch.bundles[0].ops[0].target_clip_id = "clp_expr_F".into();
    let bad_intent = EditIntent {
        intent_id: hist.edit_intent.intent_id.clone(),
        case_id: "MV-PROD-B-REJECT".into(),
        base_rev: 1,
        target_tracks: vec!["trk_v1".into()],
        allowed_ranges: vec![frames(240, 300)],
        allowed_properties: vec!["asset_selection".into()],
        respected_locks: vec![],
        prompt_summary: "locked touch".into(),
        ruleset_version: "mv-chorus-rule/0.2".into(),
        requested_by: "human".into(),
    };
    let sel = vec![bad_req_branch.bundles[0].bundle_id.clone()];
    let bad_ph = payload_hash(&bad_req_branch, &sel, &[]).unwrap();
    let bad_req = ApplyRequest {
        request_id: "req_bad_lock".into(),
        idempotency_key: "idem_bad_lock".into(),
        project_id: v1_proj.project_id.clone(),
        intent_id: bad_intent.intent_id.clone(),
        base_rev: 1,
        branch_id: bad_req_branch.branch_id.clone(),
        selected_bundle_ids: sel,
        explicit_flash_confirm_ranges: vec![],
        payload_hash: bad_ph,
        approval_source: ApprovalSource::CliHuman,
    };
    let bi_p = tmp.join("bad_i.json");
    let bb_p = tmp.join("bad_b.json");
    let br_p = tmp.join("bad_r.json");
    fs::write(&bi_p, serde_json::to_vec(&bad_intent).unwrap()).unwrap();
    fs::write(&bb_p, serde_json::to_vec(&bad_req_branch).unwrap()).unwrap();
    fs::write(&br_p, serde_json::to_vec(&bad_req).unwrap()).unwrap();

    let (c, out, err) = run_cli(&[
        "store",
        "apply",
        "--dir",
        store_a.to_str().unwrap(),
        "--intent",
        bi_p.to_str().unwrap(),
        "--branch",
        bb_p.to_str().unwrap(),
        "--request",
        br_p.to_str().unwrap(),
    ]);
    assert_eq!(c, 0, "apply locked returned error: {err}");
    let rej_json: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(rej_json["status"], "REJECTED");
    // 6-state immutable on rejection
    assert_eq!(rej_json["four_state_hashes"], r2_four);
    assert_eq!(rej_json["audit_seq"], 4);

    // ---- CLI Relink Reject (exit 2) & Valid Relink (exit 0) ----
    let bad_sha = "sha256:bad000000000000000000000000000000000000000000000000000000000000";
    let (c, _, _) = run_cli(&[
        "store",
        "relink",
        "--dir",
        store_a.to_str().unwrap(),
        "--asset-id",
        "ast_end_L",
        "--new-rel-path",
        "relink/bad.frames",
        "--sha256",
        bad_sha,
        "--media-kind",
        "video",
        "--timebase",
        "30",
        "--duration-frames",
        "65",
    ]);
    assert_eq!(c, 2, "CLI relink mismatch must exit 2");

    let valid_sha_l = v1_proj
        .assets
        .iter()
        .find(|a| a.asset_id == "ast_end_L")
        .unwrap()
        .content_sha256
        .clone();
    let (c, out, err) = run_cli(&[
        "store",
        "relink",
        "--dir",
        store_a.to_str().unwrap(),
        "--asset-id",
        "ast_end_L",
        "--new-rel-path",
        "relink/cli_relinked_L.frames",
        "--sha256",
        &valid_sha_l,
        "--media-kind",
        "video",
        "--timebase",
        "30",
        "--duration-frames",
        "90",
        "--no-snapshot",
    ]);
    assert_eq!(c, 0, "CLI valid relink failed: {err}");
    let rel_json: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(rel_json["status"], "RELINKED");
    assert_eq!(rel_json["relink_report"]["new_status"], "online");

    // Reopen via store status and verify relinked path persisted cleanly while hashes stayed exact
    let (c, out, err) = run_cli(&["store", "status", "--dir", store_a.to_str().unwrap()]);
    assert_eq!(c, 0, "store status failed: {err}");
    let st_json: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(st_json["four_state_hashes"], r2_four);
    let assets = st_json["assets"].as_array().unwrap();
    let rel_l = assets
        .iter()
        .find(|a| a["asset_id"] == "ast_end_L")
        .unwrap();
    assert_eq!(rel_l["rel_path"], "relink/cli_relinked_L.frames");

    println!("X4_PROD_MULTIPROCESS: MV-X4-PROD-A/B/C + CLI relink reject/accept PASS");
}
