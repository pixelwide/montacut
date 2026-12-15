use montacut_ir::model::Project;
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
    (
        out.status.code().unwrap_or(-1),
        String::from_utf8_lossy(&out.stdout).into_owned(),
        String::from_utf8_lossy(&out.stderr).into_owned(),
    )
}

#[test]
fn cli_diff_golden_v0_v1_v2_and_6_fault_injections() {
    let tmp = temp_dir("cli_diff_golden");
    let root = repo_root();
    let ex = root.join("fixtures/synthetic/exchange");
    let exp = root.join("fixtures/synthetic/expected");

    let v0_p = ex.join("mv_v0.project.json");
    let v1_p = ex.join("mv_v1.project.json");
    let v2_p = ex.join("mv_v2.project.json");

    // 1. V0 -> V1 --allowed 300:420 --expected mv_v1.json -> exit 0
    let (c, out, err) = run_cli(&[
        "diff",
        "--before",
        v0_p.to_str().unwrap(),
        "--after",
        v1_p.to_str().unwrap(),
        "--allowed",
        "300:420",
        "--expected",
        exp.join("mv_v1.json").to_str().unwrap(),
    ]);
    assert_eq!(c, 0, "diff V0->V1 failed: {err}\n{out}");
    let j1: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(j1["status"], "CLEAN");
    assert_eq!(j1["all_15_invariants_clean"], true);
    assert_eq!(j1["expected_match"], true);

    // 2. V1 -> V2 --allowed 840:900 --expected mv_v2.json -> exit 0
    let (c, out, err) = run_cli(&[
        "diff",
        "--before",
        v1_p.to_str().unwrap(),
        "--after",
        v2_p.to_str().unwrap(),
        "--allowed",
        "840:900",
        "--expected",
        exp.join("mv_v2.json").to_str().unwrap(),
    ]);
    assert_eq!(c, 0, "diff V1->V2 failed: {err}\n{out}");
    let j2: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(j2["status"], "CLEAN");
    assert_eq!(j2["all_15_invariants_clean"], true);
    assert_eq!(j2["expected_match"], true);

    // Check inspect & validate exit 0 on V0
    let (c, out, _) = run_cli(&["validate", "--project", v0_p.to_str().unwrap()]);
    assert_eq!(c, 0);
    assert_eq!(serde_json::from_str::<Value>(&out).unwrap()["valid"], true);

    let (c, out, _) = run_cli(&["inspect", "--project", v0_p.to_str().unwrap()]);
    assert_eq!(c, 0);
    let v0_insp: Value = serde_json::from_str(&out).unwrap();
    assert!(v0_insp["four_state_hashes"]["timeline_state_hash"].is_string());
    assert!(v0_insp["four_state_hashes"]["lock_table_hash"].is_string());
    assert!(v0_insp["four_state_hashes"]["cumulative_protected_set_hash"].is_string());
    assert!(v0_insp["four_state_hashes"]["active_branch_pointer_hash"].is_string());

    // 3. 6 fault-injection variations on V1 (all must exit 2 with non-empty violation + first_mismatch where applicable)
    let v1: Project = serde_json::from_slice(&fs::read(&v1_p).unwrap()).unwrap();

    // Fault 1: 1f shift on locked clp_vocal_S [600,840) (outside allowed [300,420))
    {
        let mut f1 = v1.clone();
        let vocal = f1
            .timeline
            .clips
            .iter_mut()
            .find(|c| c.clip_id == "clp_vocal_S")
            .unwrap();
        vocal.src_range.start.num += 1;
        vocal.src_range.end.num += 1;
        let fp = tmp.join("fault1_outside_diff.json");
        fs::write(&fp, serde_json::to_vec(&f1).unwrap()).unwrap();
        let (c, out, _) = run_cli(&[
            "diff",
            "--before",
            v0_p.to_str().unwrap(),
            "--after",
            fp.to_str().unwrap(),
            "--allowed",
            "300:420",
        ]);
        assert_eq!(c, 2);
        let j: Value = serde_json::from_str(&out).unwrap();
        assert!(
            j["diff_report"]["invariants_check"]["outside_allowed_range_frame_diffs"]
                .as_i64()
                .unwrap()
                > 0
        );
        let fm = &j["diff_report"]["first_mismatch"];
        assert_eq!(fm["track_id"], "trk_v1");
        assert_eq!(fm["at_time"]["num"], 600);
        assert!(fm["attribute"].is_string());
    }

    // Fault 2: locked_clip_id_changes on clp_expr_F
    {
        let mut f2 = v1.clone();
        let f_clip = f2
            .timeline
            .clips
            .iter_mut()
            .find(|c| c.clip_id == "clp_expr_F")
            .unwrap();
        f_clip.clip_id = "clp_expr_F_RENAMED".into();
        let fp = tmp.join("fault2_clip_id.json");
        fs::write(&fp, serde_json::to_vec(&f2).unwrap()).unwrap();
        let (c, out, _) = run_cli(&[
            "diff",
            "--before",
            v0_p.to_str().unwrap(),
            "--after",
            fp.to_str().unwrap(),
            "--allowed",
            "300:420",
        ]);
        assert_eq!(c, 2);
        let j: Value = serde_json::from_str(&out).unwrap();
        assert!(
            j["diff_report"]["invariants_check"]["locked_clip_id_changes"]
                .as_i64()
                .unwrap()
                > 0
        );
    }

    // Fault 3: guide_audio_export_leaks (trk_a_vocal_guide.export_enabled = true)
    {
        let mut f3 = v1.clone();
        let guide = f3
            .timeline
            .tracks
            .iter_mut()
            .find(|t| t.track_id == "trk_a_vocal_guide")
            .unwrap();
        guide.export_enabled = true;
        let fp = tmp.join("fault3_guide_leak.json");
        fs::write(&fp, serde_json::to_vec(&f3).unwrap()).unwrap();
        let (c, out, _) = run_cli(&[
            "diff",
            "--before",
            v0_p.to_str().unwrap(),
            "--after",
            fp.to_str().unwrap(),
            "--allowed",
            "300:420",
        ]);
        assert_eq!(c, 2);
        let j: Value = serde_json::from_str(&out).unwrap();
        assert!(
            j["diff_report"]["invariants_check"]["guide_audio_export_leaks"]
                .as_i64()
                .unwrap()
                > 0
        );
    }

    // Fault 4: embedded_video_audio_unmuted (clp_conn_B audio_muted = false)
    {
        let mut f4 = v1.clone();
        let c_b = f4
            .timeline
            .clips
            .iter_mut()
            .find(|c| c.clip_id == "clp_conn_B")
            .unwrap();
        c_b.audio_link.muted = false;
        let fp = tmp.join("fault4_unmuted.json");
        fs::write(&fp, serde_json::to_vec(&f4).unwrap()).unwrap();
        let (c, out, _) = run_cli(&[
            "diff",
            "--before",
            v0_p.to_str().unwrap(),
            "--after",
            fp.to_str().unwrap(),
            "--allowed",
            "300:420",
        ]);
        assert_eq!(c, 2);
        let j: Value = serde_json::from_str(&out).unwrap();
        assert!(
            j["diff_report"]["invariants_check"]["embedded_video_audio_unmuted"]
                .as_i64()
                .unwrap()
                > 0
        );
    }

    // Fault 5: cumulative_lock_violations (remove CPS entry without --directly-edited-lock)
    {
        let mut f5 = v1.clone();
        f5.cumulative_protected_set
            .entries
            .retain(|e| e.lock_id != "lck_expr_F");
        let fp = tmp.join("fault5_cps.json");
        fs::write(&fp, serde_json::to_vec(&f5).unwrap()).unwrap();
        let (c, out, _) = run_cli(&[
            "diff",
            "--before",
            v0_p.to_str().unwrap(),
            "--after",
            fp.to_str().unwrap(),
            "--allowed",
            "300:420",
        ]);
        assert_eq!(c, 2);
        let j: Value = serde_json::from_str(&out).unwrap();
        assert!(
            j["diff_report"]["invariants_check"]["cumulative_lock_violations"]
                .as_i64()
                .unwrap()
                > 0
        );
    }

    // Fault 6: unapproved_speed_changes (set clp_dance_A_front speed 2/1 with speed_approved=false)
    {
        let mut f6 = v1;
        let da = f6
            .timeline
            .clips
            .iter_mut()
            .find(|c| c.clip_id == "clp_dance_A_front")
            .unwrap();
        da.speed.num = 2;
        da.speed_approved = false;
        let fp = tmp.join("fault6_speed.json");
        fs::write(&fp, serde_json::to_vec(&f6).unwrap()).unwrap();
        let (c, out, _) = run_cli(&[
            "diff",
            "--before",
            v0_p.to_str().unwrap(),
            "--after",
            fp.to_str().unwrap(),
            "--allowed",
            "300:420",
        ]);
        assert_eq!(c, 2);
        let j: Value = serde_json::from_str(&out).unwrap();
        assert!(
            j["diff_report"]["invariants_check"]["unapproved_speed_changes"]
                .as_i64()
                .unwrap()
                > 0
        );
    }

    println!("CLI_DIFF_GOLDEN: V0->V1, V1->V2, 6 fault-injections PASS");
}
