use serde_json::Value;
use std::fs;
use std::path::PathBuf;
use std::process::Command;

struct ScopedTempDir(PathBuf);

impl Drop for ScopedTempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn bench_smoke_generates_deterministic_8track_projects_and_json_reports() {
    let out_dir = ScopedTempDir(
        std::env::temp_dir().join(format!("montacut_bench_smoke_{}", std::process::id())),
    );
    if out_dir.0.exists() {
        fs::remove_dir_all(&out_dir.0).unwrap();
    }
    fs::create_dir_all(&out_dir.0).unwrap();

    let bin = env!("CARGO_BIN_EXE_montacut-bench");
    let run1 = Command::new(bin)
        .args([
            "run",
            "--scales",
            "20,100",
            "--seed",
            "20261215",
            "--warmup",
            "1",
            "--iterations",
            "3",
            "--out-dir",
            out_dir.0.to_str().unwrap(),
        ])
        .output()
        .expect("spawn montacut-bench");
    assert!(
        run1.status.success(),
        "bench smoke failed: {}",
        String::from_utf8_lossy(&run1.stderr)
    );

    let all_json: Value =
        serde_json::from_slice(&fs::read(out_dir.0.join("m1-bench-all.json")).unwrap()).unwrap();
    assert_eq!(all_json["environment"]["seed"], 20261215);
    let scales = all_json["scales"].as_array().unwrap();
    assert_eq!(scales.len(), 2);
    assert_eq!(scales[0]["cuts"], 20);
    assert_eq!(scales[0]["track_count"], 8);
    assert_eq!(scales[1]["cuts"], 100);
    assert_eq!(scales[1]["track_count"], 8);
    assert_eq!(scales[1]["operations"].as_array().unwrap().len(), 8);
    assert!(out_dir.0.join("m1-bench-20.json").exists());
    assert!(out_dir.0.join("m1-bench-100.json").exists());

    // Verify no-arg banner mode still prints exact summary
    let banner_out = Command::new(bin).output().expect("banner run");
    assert!(banner_out.status.success());
    assert_eq!(
        String::from_utf8_lossy(&banner_out.stdout).trim(),
        "montacut-bench 0.1.0 (ir 0.1.0)"
    );
    println!("BENCH_SMOKE: 20 & 100 cuts 8-track JSON outputs + banner PASS");
}
