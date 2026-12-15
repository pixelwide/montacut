use crate::generator::generate_synthetic_project;
use montacut_core::{
    CommandOutcome, DiffEngine, ManualCommand, ProjectStore, Session, four_state_hashes,
};
use montacut_ir::canon::{payload_hash, state_hash};
use montacut_ir::framemap::frame_map_hash;
use montacut_ir::model::{
    ApplyRequest, ApprovalSource, BranchStatus, CandidateBranch, Decision, EditIntent, EditOp,
    OpType, Project, ReviewBundle,
};
use montacut_ir::time::{RationalTime, Speed, TimeRange};
use montacut_ir::validate::validate_project;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;

#[derive(Debug, Clone, Serialize)]
pub struct OpStats {
    pub operation: String,
    pub samples: usize,
    pub min_ms: f64,
    pub p50_ms: f64,
    pub p95_ms: f64,
    pub p99_ms: f64,
    pub max_ms: f64,
    pub mean_ms: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct ScaleBenchReport {
    pub cuts: usize,
    pub total_frames: i64,
    pub duration_sec: f64,
    pub track_count: usize,
    pub clip_count: usize,
    pub lock_count: usize,
    pub snapshot_bytes: u64,
    pub oplog_entry_bytes: u64,
    pub operations: Vec<OpStats>,
}

#[derive(Debug, Clone, Serialize)]
pub struct BenchEnvironment {
    pub os: String,
    pub arch: String,
    pub profile: &'static str,
    pub cpu_cores: usize,
    pub rustc_version: String,
    pub seed: u64,
    pub warmup: usize,
    pub iterations: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct AllScalesBenchReport {
    pub environment: BenchEnvironment,
    pub scales: Vec<ScaleBenchReport>,
}

struct ScopedTempDir(PathBuf);

impl Drop for ScopedTempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn compute_stats(op_name: &str, samples_ns: &[u128]) -> OpStats {
    let mut sorted: Vec<u128> = samples_ns.to_vec();
    sorted.sort_unstable();
    let n = sorted.len().max(1);
    let pct = |p: f64| -> f64 {
        let rank = ((p * n as f64).ceil() as usize).clamp(1, n);
        sorted[rank - 1] as f64 / 1_000_000.0
    };
    let sum: f64 = sorted.iter().map(|&v| v as f64 / 1_000_000.0).sum();
    OpStats {
        operation: op_name.to_string(),
        samples: n,
        min_ms: sorted[0] as f64 / 1_000_000.0,
        p50_ms: pct(0.50),
        p95_ms: pct(0.95),
        p99_ms: pct(0.99),
        max_ms: sorted[n - 1] as f64 / 1_000_000.0,
        mean_ms: sum / n as f64,
    }
}

fn dir_size_file(p: &Path) -> u64 {
    fs::metadata(p).map(|m| m.len()).unwrap_or(0)
}

fn detect_rustc_version() -> String {
    std::process::Command::new("rustc")
        .arg("--version")
        .output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|| "unknown".into())
}

fn build_apply_pack_for_cut1(
    p: &Project,
) -> (EditIntent, CandidateBranch, ApplyRequest, TimeRange) {
    let target = p
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_v1_0001")
        .expect("bench cut 1 present");
    let dur = target.tl_range.end.num - target.tl_range.start.num;
    let range = target.tl_range;
    let new_src = TimeRange {
        start: RationalTime::new(10, 30, 1),
        end: RationalTime::new(10 + dur, 30, 1),
    };
    let intent = EditIntent {
        intent_id: "int_bench_cut1".into(),
        case_id: "BENCH-APPLY".into(),
        base_rev: 0,
        target_tracks: vec!["trk_v1".into()],
        allowed_ranges: vec![range],
        allowed_properties: vec!["asset_selection".into(), "src_range".into()],
        respected_locks: p.lock_table.iter().map(|l| l.lock_id.clone()).collect(),
        prompt_summary: "bench replace cut 1".into(),
        ruleset_version: "mv-chorus-rule/0.2".into(),
        requested_by: "human".into(),
    };
    let branch = CandidateBranch {
        branch_id: "br_bench_cut1".into(),
        intent_id: intent.intent_id.clone(),
        parent_rev: 0,
        hypothesis_label: "bench".into(),
        status: BranchStatus::Ready,
        available_for_redo: false,
        bundles: vec![ReviewBundle {
            bundle_id: "bnd_bench_cut1".into(),
            tl_range: range,
            requires_split_at: vec![],
            cross_boundary_dependencies: vec![],
            new_short_fragments_le_3f: vec![],
            ops: vec![EditOp {
                op_id: "op_bench_rep".into(),
                op_type: OpType::ReplaceClip,
                target_clip_id: target.clip_id.clone(),
                split_time: None,
                resulting_clip_ids: vec![],
                new_clip_id: Some("clp_v1_0001_rep".into()),
                new_asset_id: Some("ast_take_05".into()),
                new_src_range: Some(new_src),
                new_speed: Some(Speed::ONE),
                new_audio_muted: Some(true),
                reason: "bench".into(),
            }],
            auto_locks_on_accept: vec![],
            dependencies: vec![],
            decision: Decision::Accept,
        }],
        rejection_log: vec![],
    };
    let sel = vec!["bnd_bench_cut1".to_string()];
    let ph = payload_hash(&branch, &sel, &[]).unwrap();
    let req = ApplyRequest {
        request_id: "req_bench_1".into(),
        idempotency_key: "idem_bench_1".into(),
        project_id: p.project_id.clone(),
        intent_id: intent.intent_id.clone(),
        base_rev: 0,
        branch_id: branch.branch_id.clone(),
        selected_bundle_ids: sel,
        explicit_flash_confirm_ranges: vec![],
        payload_hash: ph,
        approval_source: ApprovalSource::GuiHuman,
    };
    (intent, branch, req, range)
}

pub fn run_scale_benchmark(
    cuts: usize,
    seed: u64,
    warmup: usize,
    iterations: usize,
) -> Result<ScaleBenchReport, String> {
    let base = generate_synthetic_project(cuts, seed)?;
    let (intent, branch, req, allowed_range) = build_apply_pack_for_cut1(&base);

    // Prepare mutated `after` project once for DiffEngine benchmarking
    let mut after_proj = Session::new(base.clone());
    after_proj.register_branch(branch.clone());
    let apply_out = after_proj
        .apply_bundles(&intent, &branch, &req)
        .map_err(|e| e.to_string())?;
    assert!(matches!(apply_out, CommandOutcome::Committed { .. }));
    let mutated = after_proj.project().clone();

    let cut1 = base
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_v1_0001")
        .unwrap();
    let cut1_len = cut1.tl_range.end.num - cut1.tl_range.start.num;
    let manual_cmd = ManualCommand::ReplaceSameLength {
        target_clip_id: "clp_v1_0001".into(),
        new_clip_id: "clp_v1_0001_m".into(),
        new_asset_id: cut1.asset_id.clone(),
        new_src_range: TimeRange {
            start: RationalTime::new(cut1.src_range.start.num + 1, 30, 1),
            end: RationalTime::new(cut1.src_range.start.num + 1 + cut1_len, 30, 1),
        },
        new_speed: Some(Speed::ONE),
        speed_approved: false,
        new_audio_muted: Some(true),
    };

    let mut t_validate = Vec::with_capacity(iterations);
    let mut t_state_hash = Vec::with_capacity(iterations);
    let mut t_frame_map = Vec::with_capacity(iterations);
    let mut t_diff = Vec::with_capacity(iterations);
    let mut t_manual = Vec::with_capacity(iterations);
    let mut t_apply = Vec::with_capacity(iterations);
    let mut t_undo_redo = Vec::with_capacity(iterations);
    let mut t_store = Vec::with_capacity(iterations);

    let mut last_snapshot_bytes = 0u64;
    let mut last_oplog_bytes = 0u64;

    let scratch_root = ScopedTempDir(
        std::env::temp_dir().join(format!("montacut_bench_{cuts}_{}", std::process::id())),
    );
    if scratch_root.0.exists() {
        fs::remove_dir_all(&scratch_root.0).map_err(|e| e.to_string())?;
    }
    fs::create_dir_all(&scratch_root.0).map_err(|e| e.to_string())?;

    let total_runs = warmup + iterations;
    for r in 0..total_runs {
        let record = r >= warmup;

        let t0 = Instant::now();
        let v = validate_project(&base);
        let d_val = t0.elapsed().as_nanos();
        assert!(v.is_empty());
        if record {
            t_validate.push(d_val);
        }

        let t0 = Instant::now();
        let sh = state_hash(&base).map_err(|e| e.to_string())?;
        let d_sh = t0.elapsed().as_nanos();
        std::hint::black_box(sh);
        if record {
            t_state_hash.push(d_sh);
        }

        let t0 = Instant::now();
        let fm = frame_map_hash(&base).map_err(|e| e.to_string())?;
        let d_fm = t0.elapsed().as_nanos();
        std::hint::black_box(fm);
        if record {
            t_frame_map.push(d_fm);
        }

        let t0 = Instant::now();
        let dr =
            DiffEngine::diff(&base, &mutated, &[allowed_range], &[]).map_err(|e| e.to_string())?;
        let d_diff = t0.elapsed().as_nanos();
        std::hint::black_box(dr);
        if record {
            t_diff.push(d_diff);
        }

        let mut s_man = Session::new(base.clone());
        let t0 = Instant::now();
        let m_out = s_man
            .execute_manual(manual_cmd.clone())
            .map_err(|e| e.to_string())?;
        let d_man = t0.elapsed().as_nanos();
        assert!(matches!(m_out, CommandOutcome::Committed { .. }));
        if record {
            t_manual.push(d_man);
        }

        let mut s_app = Session::new(base.clone());
        s_app.register_branch(branch.clone());
        let t0 = Instant::now();
        let a_out = s_app
            .apply_bundles(&intent, &branch, &req)
            .map_err(|e| e.to_string())?;
        let d_app = t0.elapsed().as_nanos();
        assert!(matches!(a_out, CommandOutcome::Committed { .. }));
        if record {
            t_apply.push(d_app);
        }

        let t0 = Instant::now();
        let u_out = s_app.undo().map_err(|e| e.to_string())?;
        let r_out = s_app.redo().map_err(|e| e.to_string())?;
        let d_ur = t0.elapsed().as_nanos();
        assert!(u_out.is_some() && r_out.is_some());
        if record {
            t_undo_redo.push(d_ur);
        }

        let iter_dir = scratch_root.0.join(format!("run_{r:03}"));
        let mut s_store = Session::new(base.clone());
        let t0 = Instant::now();
        let (mut st, _) =
            ProjectStore::init_handle(&iter_dir, &s_store).map_err(|e| e.to_string())?;
        let _ = st
            .commit_manual(&mut s_store, manual_cmd.clone(), true)
            .map_err(|e| e.to_string())?;
        drop(st);
        let (reopened, _) = ProjectStore::open(&iter_dir).map_err(|e| e.to_string())?;
        let d_st = t0.elapsed().as_nanos();
        assert_eq!(
            four_state_hashes(reopened.project()).unwrap(),
            four_state_hashes(s_store.project()).unwrap()
        );
        last_snapshot_bytes = dir_size_file(&iter_dir.join("generations/gen-000002/snapshot.json"));
        last_oplog_bytes = dir_size_file(&iter_dir.join("op_log.jsonl"));
        let _ = fs::remove_dir_all(&iter_dir);
        if record {
            t_store.push(d_st);
        }
    }

    let operations = vec![
        compute_stats("validate_project", &t_validate),
        compute_stats("canonical_state_hash", &t_state_hash),
        compute_stats("frame_map_hash", &t_frame_map),
        compute_stats("diff_engine", &t_diff),
        compute_stats("manual_edit_and_lock_eval", &t_manual),
        compute_stats("apply_bundles", &t_apply),
        compute_stats("undo_redo", &t_undo_redo),
        compute_stats("store_init_commit_save_open", &t_store),
    ];

    let total_frames = base.timeline.sequence.target_duration.num;
    Ok(ScaleBenchReport {
        cuts,
        total_frames,
        duration_sec: total_frames as f64 / 30.0,
        track_count: base.timeline.tracks.len(),
        clip_count: base.timeline.clips.len(),
        lock_count: base.lock_table.len(),
        snapshot_bytes: last_snapshot_bytes,
        oplog_entry_bytes: last_oplog_bytes,
        operations,
    })
}

pub fn run_all_benchmarks(
    scales: &[usize],
    seed: u64,
    warmup: usize,
    iterations: usize,
    out_dir: &Path,
    pretty: bool,
) -> Result<AllScalesBenchReport, String> {
    fs::create_dir_all(out_dir).map_err(|e| format!("create {}: {e}", out_dir.display()))?;

    let mut scale_reports = Vec::with_capacity(scales.len());
    for &c in scales {
        let rep = run_scale_benchmark(c, seed, warmup, iterations)?;
        let single_path = out_dir.join(format!("m1-bench-{c}.json"));
        let text = if pretty {
            serde_json::to_string_pretty(&rep)
        } else {
            serde_json::to_string(&rep)
        }
        .map_err(|e| e.to_string())?;
        fs::write(&single_path, format!("{text}\n"))
            .map_err(|e| format!("write {}: {e}", single_path.display()))?;
        scale_reports.push(rep);
    }

    let env = BenchEnvironment {
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        profile: if cfg!(debug_assertions) {
            "debug"
        } else {
            "release"
        },
        cpu_cores: std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(1),
        rustc_version: detect_rustc_version(),
        seed,
        warmup,
        iterations,
    };

    let all = AllScalesBenchReport {
        environment: env,
        scales: scale_reports,
    };
    let all_path = out_dir.join("m1-bench-all.json");
    let all_text = if pretty {
        serde_json::to_string_pretty(&all)
    } else {
        serde_json::to_string(&all)
    }
    .map_err(|e| e.to_string())?;
    fs::write(&all_path, format!("{all_text}\n"))
        .map_err(|e| format!("write {}: {e}", all_path.display()))?;

    Ok(all)
}
