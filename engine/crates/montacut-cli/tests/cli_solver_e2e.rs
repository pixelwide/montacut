use montacut_ir::model::{EditIntent, Project, TrackKind};
use montacut_solver::build_synthetic_500_pool_project;
use serde_json::Value;
use std::collections::BTreeSet;
use std::fs;
use std::path::PathBuf;
use std::process::Command;

fn cli_bin() -> &'static str {
    env!("CARGO_BIN_EXE_montacut-cli")
}

#[test]
fn cli_solve_store_apply_verify_compare_and_bench_e2e() {
    let tmp = std::env::temp_dir().join(format!("montacut_cli_u09_e2e_{}", std::process::id()));
    let _ = fs::remove_dir_all(&tmp);
    fs::create_dir_all(&tmp).unwrap();

    // Build a deterministic 20-asset valid test project via montacut-solver's generator
    let (project, ruleset, intent) = build_synthetic_500_pool_project(20, 77).unwrap();
    let proj_p = tmp.join("project.json");
    let rule_p = tmp.join("ruleset.json");
    let intent_p = tmp.join("intent.json");
    fs::write(&proj_p, serde_json::to_string_pretty(&project).unwrap()).unwrap();
    fs::write(&rule_p, serde_json::to_string_pretty(&ruleset).unwrap()).unwrap();
    fs::write(&intent_p, serde_json::to_string_pretty(&intent).unwrap()).unwrap();

    let out_res = tmp.join("solve_result.json");
    let out_br_a = tmp.join("branch_a.json");
    let out_br_b = tmp.join("branch_b.json");
    let out_req_a = tmp.join("req_a.json");
    let out_req_b = tmp.join("req_b.json");

    // 1. montacut-cli solve
    let solve_out = Command::new(cli_bin())
        .args([
            "solve",
            "--project",
            proj_p.to_str().unwrap(),
            "--intent",
            intent_p.to_str().unwrap(),
            "--ruleset",
            rule_p.to_str().unwrap(),
            "--out",
            out_res.to_str().unwrap(),
            "--out-branch-a",
            out_br_a.to_str().unwrap(),
            "--out-branch-b",
            out_br_b.to_str().unwrap(),
            "--out-request-a",
            out_req_a.to_str().unwrap(),
            "--out-request-b",
            out_req_b.to_str().unwrap(),
            "--pretty",
        ])
        .output()
        .unwrap();
    assert!(
        solve_out.status.success(),
        "solve failed: {}",
        String::from_utf8_lossy(&solve_out.stderr)
    );
    let parsed: Value = serde_json::from_str(&fs::read_to_string(&out_res).unwrap()).unwrap();
    assert_eq!(parsed["outcome"], "feasible");
    assert_eq!(parsed["project_mutated"], false);
    assert_eq!(parsed["branches"].as_array().unwrap().len(), 2);

    // 2. U10 handoff check: store init + store apply using branch_a + req_a
    let store_dir = tmp.join("store");
    let init_out = Command::new(cli_bin())
        .args([
            "store",
            "init",
            "--dir",
            store_dir.to_str().unwrap(),
            "--project",
            proj_p.to_str().unwrap(),
        ])
        .output()
        .unwrap();
    assert!(
        init_out.status.success(),
        "store init failed (status={}): stderr={} | stdout={}",
        init_out.status,
        String::from_utf8_lossy(&init_out.stderr),
        String::from_utf8_lossy(&init_out.stdout)
    );

    let apply_out = Command::new(cli_bin())
        .args([
            "store",
            "apply",
            "--dir",
            store_dir.to_str().unwrap(),
            "--intent",
            intent_p.to_str().unwrap(),
            "--branch",
            out_br_a.to_str().unwrap(),
            "--request",
            out_req_a.to_str().unwrap(),
        ])
        .output()
        .unwrap();
    assert!(
        apply_out.status.success(),
        "U10 store apply with U09 branch_a failed: {}",
        String::from_utf8_lossy(&apply_out.stderr)
    );

    // 3. solve-verify against original project
    let ver_out = Command::new(cli_bin())
        .args([
            "solve-verify",
            "--project",
            proj_p.to_str().unwrap(),
            "--intent",
            intent_p.to_str().unwrap(),
            "--branch",
            out_br_a.to_str().unwrap(),
            "--ruleset",
            rule_p.to_str().unwrap(),
        ])
        .output()
        .unwrap();
    assert!(
        ver_out.status.success(),
        "solve-verify failed (status={}): stderr={} | stdout={}",
        ver_out.status,
        String::from_utf8_lossy(&ver_out.stderr),
        String::from_utf8_lossy(&ver_out.stdout)
    );
    let ver_json: Value = serde_json::from_slice(&ver_out.stdout).unwrap();
    assert_eq!(ver_json["verified"], true);
    assert_eq!(ver_json["project_mutated"], false);

    // 4. solve-compare
    let cmp_out = Command::new(cli_bin())
        .args([
            "solve-compare",
            "--project",
            proj_p.to_str().unwrap(),
            "--intent",
            intent_p.to_str().unwrap(),
            "--ruleset",
            rule_p.to_str().unwrap(),
            "--exit-zero-on-no-solution",
        ])
        .output()
        .unwrap();
    assert!(
        cmp_out.status.success(),
        "solve-compare failed (status={}): stderr={} | stdout={}",
        cmp_out.status,
        String::from_utf8_lossy(&cmp_out.stderr),
        String::from_utf8_lossy(&cmp_out.stdout)
    );
    let cmp_json: Value = serde_json::from_slice(&cmp_out.stdout).unwrap();
    assert!(cmp_json["baseline_comparison"].is_object());

    // 5. solve-bench --pool 500 --repeat 5
    let bench_out = Command::new(cli_bin())
        .args([
            "solve-bench",
            "--pool",
            "500",
            "--repeat",
            "5",
            "--seed",
            "42",
            "--machine-id",
            "e2e-ci",
        ])
        .output()
        .unwrap();
    assert!(
        bench_out.status.success(),
        "solve-bench failed (status={}): stderr={} | stdout={}",
        bench_out.status,
        String::from_utf8_lossy(&bench_out.stderr),
        String::from_utf8_lossy(&bench_out.stdout)
    );
    let bench_json: Value = serde_json::from_slice(&bench_out.stdout).unwrap();
    assert_eq!(bench_json["asset_count"], 500);
    assert_eq!(bench_json["tag_count"], 1500);
    assert_eq!(bench_json["track_count"], 8);
    assert_eq!(bench_json["lock_count"], 20);
    assert_eq!(bench_json["overall_pass"], true);

    // 6. Smoke check solve against mv_v0.project.json
    let fixtures_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../fixtures/synthetic/exchange");
    let mv_p = fixtures_dir.join("mv_v0.project.json");
    let rs_p = fixtures_dir.join("ruleset.json");
    let mv_proj: Project = serde_json::from_str(&fs::read_to_string(&mv_p).unwrap()).unwrap();
    let locked_clips: BTreeSet<&str> = mv_proj
        .lock_table
        .iter()
        .flat_map(|l| l.scope.clip_ids.iter().map(|s| s.as_str()))
        .collect();
    let video_track = mv_proj
        .timeline
        .tracks
        .iter()
        .find(|t| t.track_id == "trk_v1")
        .or_else(|| mv_proj.timeline.tracks.iter().find(|t| t.kind == TrackKind::VideoPrimary))
        .unwrap();
    let first_unlocked = mv_proj
        .timeline
        .clips
        .iter()
        .find(|c| {
            c.track_id == video_track.track_id
                && !locked_clips.contains(c.clip_id.as_str())
                && c.transition_in.is_none()
                && c.transition_out.is_none()
        })
        .unwrap();
    let mv_intent = EditIntent {
        intent_id: "int_cli_mv_v0".into(),
        case_id: "CLI-MV-V0".into(),
        base_rev: mv_proj.current_rev,
        target_tracks: vec![video_track.track_id.clone()],
        allowed_ranges: vec![first_unlocked.tl_range],
        allowed_properties: vec![
            "asset_selection".into(),
            "src_range".into(),
            "internal_cuts".into(),
        ],
        respected_locks: mv_proj
            .lock_table
            .iter()
            .map(|l| l.lock_id.clone())
            .collect(),
        prompt_summary: "cli mv_v0 smoke".into(),
        ruleset_version: "0.2".into(),
        requested_by: "test".into(),
    };
    let mv_intent_p = tmp.join("mv_intent.json");
    fs::write(&mv_intent_p, serde_json::to_string_pretty(&mv_intent).unwrap()).unwrap();

    let mv_out = Command::new(cli_bin())
        .args([
            "solve",
            "--project",
            mv_p.to_str().unwrap(),
            "--intent",
            mv_intent_p.to_str().unwrap(),
            "--ruleset",
            rs_p.to_str().unwrap(),
        ])
        .output()
        .unwrap();
    assert!(
        mv_out.status.success(),
        "cli mv_v0 solve failed: {}",
        String::from_utf8_lossy(&mv_out.stderr)
    );

    let _ = fs::remove_dir_all(&tmp);
}
