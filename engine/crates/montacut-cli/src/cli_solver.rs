use montacut_core::ProjectStore;
use montacut_ir::canon::{payload_hash, state_hash};
use montacut_ir::model::{
    ApplyRequest, ApprovalSource, CandidateBranch, EditIntent, MontageRuleset, Project,
};
use montacut_solver::{
    DEFAULT_SEARCH_NODE_BUDGET, SolverOutcomeKind, Stage1Overrides, run_benchmark,
    run_solver_with_budget, validate_ruleset_gate, verify_branch_on_clone,
};
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::json;
use std::fs;
use std::path::{Path, PathBuf};

fn read_json_file<T: DeserializeOwned>(path: &Path, label: &str) -> Result<T, String> {
    let raw = fs::read_to_string(path)
        .map_err(|e| format!("failed to read {label} {}: {e}", path.display()))?;
    serde_json::from_str(&raw)
        .map_err(|e| format!("failed to parse {label} {}: {e}", path.display()))
}

fn write_json_file<T: Serialize>(path: &Path, value: &T, pretty: bool, label: &str) -> Result<(), String> {
    if let Some(parent) = path.parent()
        && !parent.as_os_str().is_empty()
    {
        fs::create_dir_all(parent)
            .map_err(|e| format!("failed to create dir for {label} {}: {e}", path.display()))?;
    }
    let text = if pretty {
        serde_json::to_string_pretty(value)
    } else {
        serde_json::to_string(value)
    }
    .map_err(|e| format!("failed to serialize {label}: {e}"))?;
    fs::write(path, format!("{text}\n"))
        .map_err(|e| format!("failed to write {label} {}: {e}", path.display()))
}

fn print_json_stdout<T: Serialize>(value: &T, pretty: bool) -> Result<(), String> {
    let text = if pretty {
        serde_json::to_string_pretty(value)
    } else {
        serde_json::to_string(value)
    }
    .map_err(|e| format!("failed to serialize output JSON: {e}"))?;
    println!("{text}");
    Ok(())
}

fn load_project_from_source(
    project_path: Option<&Path>,
    store_dir: Option<&Path>,
) -> Result<Project, String> {
    match (project_path, store_dir) {
        (Some(p), None) => read_json_file(p, "project"),
        (None, Some(dir)) => {
            let (_store, session, _) =
                ProjectStore::open_store(dir).map_err(|e| format!("open store {}: {e}", dir.display()))?;
            Ok(session.project().clone())
        }
        (Some(_), Some(_)) => Err("specify either --project or --store, not both".into()),
        (None, None) => Err("requires either --project <p> or --store <dir>".into()),
    }
}

fn build_apply_request_for_branch(
    project: &Project,
    intent: &EditIntent,
    branch: &CandidateBranch,
) -> Result<ApplyRequest, String> {
    let selected: Vec<String> = branch.bundles.iter().map(|b| b.bundle_id.clone()).collect();
    let ph = payload_hash(branch, &selected, &[])
        .map_err(|e| format!("payload_hash failed: {e}"))?;
    Ok(ApplyRequest {
        request_id: format!("req_{}", branch.branch_id),
        idempotency_key: format!("idem_{}", branch.branch_id),
        project_id: project.project_id.clone(),
        intent_id: intent.intent_id.clone(),
        base_rev: project.current_rev,
        branch_id: branch.branch_id.clone(),
        selected_bundle_ids: selected,
        explicit_flash_confirm_ranges: Vec::new(),
        payload_hash: ph,
        approval_source: ApprovalSource::CliHuman,
    })
}

fn print_solve_help() {
    eprintln!(
        "Usage: montacut-cli solve (--project <p> | --store <dir>) --intent <i.json> --ruleset <r.json> [options]
Options:
  --overrides <o.json>          Stage 1 beat/offset/tag overrides JSON
  --master-wav <m.wav>          16-bit PCM WAV for Stage 1 onset extraction when BeatGridStatus::Missing
  --node-budget <n>             Stage 3 search node budget (default: {DEFAULT_SEARCH_NODE_BUDGET})
  --out <res.json>              Write full SolverResult JSON to path
  --out-branch-a <a.json>       Write CandidateBranch A JSON to path (if feasible)
  --out-branch-b <b.json>       Write CandidateBranch B JSON to path (if feasible)
  --out-request-a <ra.json>     Write ApplyRequest JSON for branch A (U10 store apply compatible)
  --out-request-b <rb.json>     Write ApplyRequest JSON for branch B (U10 store apply compatible)
  --no-baseline                 Skip D_beat_role_only baseline comparison pass
  --exit-zero-on-no-solution    Return exit code 0 even on no_solution / ruleset_lint_failed
  --pretty                      Pretty-print JSON output"
    );
}

pub fn run_solve(args: &[String]) -> Result<i32, String> {
    let mut project_p: Option<PathBuf> = None;
    let mut store_dir: Option<PathBuf> = None;
    let mut intent_p: Option<PathBuf> = None;
    let mut ruleset_p: Option<PathBuf> = None;
    let mut overrides_p: Option<PathBuf> = None;
    let mut master_wav_p: Option<PathBuf> = None;
    let mut out_p: Option<PathBuf> = None;
    let mut out_br_a: Option<PathBuf> = None;
    let mut out_br_b: Option<PathBuf> = None;
    let mut out_req_a: Option<PathBuf> = None;
    let mut out_req_b: Option<PathBuf> = None;
    let mut node_budget = DEFAULT_SEARCH_NODE_BUDGET;
    let mut include_baseline = true;
    let mut exit_zero = false;
    let mut pretty = false;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--help" | "-h" => {
                print_solve_help();
                return Ok(0);
            }
            "--project" => {
                i += 1;
                project_p = Some(PathBuf::from(args.get(i).ok_or("--project needs path")?));
            }
            "--store" => {
                i += 1;
                store_dir = Some(PathBuf::from(args.get(i).ok_or("--store needs path")?));
            }
            "--intent" => {
                i += 1;
                intent_p = Some(PathBuf::from(args.get(i).ok_or("--intent needs path")?));
            }
            "--ruleset" => {
                i += 1;
                ruleset_p = Some(PathBuf::from(args.get(i).ok_or("--ruleset needs path")?));
            }
            "--overrides" => {
                i += 1;
                overrides_p = Some(PathBuf::from(args.get(i).ok_or("--overrides needs path")?));
            }
            "--master-wav" => {
                i += 1;
                master_wav_p = Some(PathBuf::from(args.get(i).ok_or("--master-wav needs path")?));
            }
            "--node-budget" => {
                i += 1;
                node_budget = args
                    .get(i)
                    .ok_or("--node-budget needs integer")?
                    .parse::<usize>()
                    .map_err(|e| format!("invalid --node-budget: {e}"))?;
            }
            "--out" => {
                i += 1;
                out_p = Some(PathBuf::from(args.get(i).ok_or("--out needs path")?));
            }
            "--out-branch-a" => {
                i += 1;
                out_br_a = Some(PathBuf::from(args.get(i).ok_or("--out-branch-a needs path")?));
            }
            "--out-branch-b" => {
                i += 1;
                out_br_b = Some(PathBuf::from(args.get(i).ok_or("--out-branch-b needs path")?));
            }
            "--out-request-a" => {
                i += 1;
                out_req_a = Some(PathBuf::from(args.get(i).ok_or("--out-request-a needs path")?));
            }
            "--out-request-b" => {
                i += 1;
                out_req_b = Some(PathBuf::from(args.get(i).ok_or("--out-request-b needs path")?));
            }
            "--no-baseline" => include_baseline = false,
            "--exit-zero-on-no-solution" => exit_zero = true,
            "--pretty" => pretty = true,
            other => return Err(format!("unknown flag for solve: {other}")),
        }
        i += 1;
    }

    let project = load_project_from_source(project_p.as_deref(), store_dir.as_deref())?;
    let intent: EditIntent =
        read_json_file(&intent_p.ok_or("solve requires --intent")?, "intent")?;
    let ruleset: MontageRuleset =
        read_json_file(&ruleset_p.ok_or("solve requires --ruleset")?, "ruleset")?;
    let overrides: Stage1Overrides = match overrides_p {
        Some(ref p) => read_json_file(p, "overrides")?,
        None => Stage1Overrides::default(),
    };

    let result = run_solver_with_budget(
        &project,
        &intent,
        &ruleset,
        master_wav_p.as_deref(),
        &overrides,
        None,
        node_budget,
        include_baseline,
    )
    .map_err(|e| e.to_string())?;

    if let Some(branch_a) = result.branches.first() {
        if let Some(ref p) = out_br_a {
            write_json_file(p, branch_a, pretty, "branch_a")?;
        }
        if let Some(ref p) = out_req_a {
            let req = build_apply_request_for_branch(&project, &intent, branch_a)?;
            write_json_file(p, &req, pretty, "request_a")?;
        }
    }
    if let Some(branch_b) = result.branches.get(1) {
        if let Some(ref p) = out_br_b {
            write_json_file(p, branch_b, pretty, "branch_b")?;
        }
        if let Some(ref p) = out_req_b {
            let req = build_apply_request_for_branch(&project, &intent, branch_b)?;
            write_json_file(p, &req, pretty, "request_b")?;
        }
    }

    if let Some(ref p) = out_p {
        write_json_file(p, &result, pretty, "solver_result")?;
    }
    print_json_stdout(&result, pretty)?;

    let ok_outcome = matches!(
        result.outcome,
        SolverOutcomeKind::Feasible | SolverOutcomeKind::SingleSolution
    );
    Ok(if ok_outcome || exit_zero { 0 } else { 2 })
}

pub fn run_solve_compare(args: &[String]) -> Result<i32, String> {
    let mut project_p: Option<PathBuf> = None;
    let mut store_dir: Option<PathBuf> = None;
    let mut intent_p: Option<PathBuf> = None;
    let mut ruleset_p: Option<PathBuf> = None;
    let mut overrides_p: Option<PathBuf> = None;
    let mut master_wav_p: Option<PathBuf> = None;
    let mut out_p: Option<PathBuf> = None;
    let mut exit_zero = false;
    let mut pretty = false;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--help" | "-h" => {
                eprintln!("Usage: montacut-cli solve-compare (--project <p> | --store <dir>) --intent <i.json> --ruleset <r.json> [--overrides <o.json>] [--master-wav <w>] [--out <p>] [--exit-zero-on-no-solution] [--pretty]");
                return Ok(0);
            }
            "--project" => {
                i += 1;
                project_p = Some(PathBuf::from(args.get(i).ok_or("--project needs path")?));
            }
            "--store" => {
                i += 1;
                store_dir = Some(PathBuf::from(args.get(i).ok_or("--store needs path")?));
            }
            "--intent" => {
                i += 1;
                intent_p = Some(PathBuf::from(args.get(i).ok_or("--intent needs path")?));
            }
            "--ruleset" => {
                i += 1;
                ruleset_p = Some(PathBuf::from(args.get(i).ok_or("--ruleset needs path")?));
            }
            "--overrides" => {
                i += 1;
                overrides_p = Some(PathBuf::from(args.get(i).ok_or("--overrides needs path")?));
            }
            "--master-wav" => {
                i += 1;
                master_wav_p = Some(PathBuf::from(args.get(i).ok_or("--master-wav needs path")?));
            }
            "--out" => {
                i += 1;
                out_p = Some(PathBuf::from(args.get(i).ok_or("--out needs path")?));
            }
            "--exit-zero-on-no-solution" => exit_zero = true,
            "--pretty" => pretty = true,
            other => return Err(format!("unknown flag for solve-compare: {other}")),
        }
        i += 1;
    }

    let project = load_project_from_source(project_p.as_deref(), store_dir.as_deref())?;
    let intent: EditIntent = read_json_file(
        &intent_p.ok_or("solve-compare requires --intent")?,
        "intent",
    )?;
    let ruleset: MontageRuleset = read_json_file(
        &ruleset_p.ok_or("solve-compare requires --ruleset")?,
        "ruleset",
    )?;
    let overrides: Stage1Overrides = match overrides_p {
        Some(ref p) => read_json_file(p, "overrides")?,
        None => Stage1Overrides::default(),
    };

    let result = run_solver_with_budget(
        &project,
        &intent,
        &ruleset,
        master_wav_p.as_deref(),
        &overrides,
        None,
        DEFAULT_SEARCH_NODE_BUDGET,
        true,
    )
    .map_err(|e| e.to_string())?;

    let ai_beats = result
        .baseline_comparison
        .as_ref()
        .is_some_and(|c| c.ai_beats_baseline);
    let summary = json!({
        "solver_version": result.solver_version,
        "outcome": result.outcome,
        "canonical_sha256": result.canonical_sha256,
        "project_mutated": result.project_mutated,
        "baseline_comparison": result.baseline_comparison,
    });

    if let Some(ref p) = out_p {
        write_json_file(p, &summary, pretty, "compare_report")?;
    }
    print_json_stdout(&summary, pretty)?;
    Ok(if ai_beats || exit_zero { 0 } else { 2 })
}

pub fn run_solve_bench(args: &[String]) -> Result<i32, String> {
    let mut pool = 500usize;
    let mut repeat = 50usize;
    let mut seed = 42u64;
    let mut machine_id = std::env::var("HOSTNAME").unwrap_or_else(|_| "unknown".into());
    let mut out_p: Option<PathBuf> = None;
    let mut pretty = false;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--help" | "-h" => {
                eprintln!("Usage: montacut-cli solve-bench [--pool 500] [--repeat 50] [--seed 42] [--machine-id <id>] [--out <p>] [--pretty]");
                return Ok(0);
            }
            "--pool" => {
                i += 1;
                pool = args
                    .get(i)
                    .ok_or("--pool needs integer")?
                    .parse::<usize>()
                    .map_err(|e| format!("invalid --pool: {e}"))?;
            }
            "--repeat" => {
                i += 1;
                repeat = args
                    .get(i)
                    .ok_or("--repeat needs integer")?
                    .parse::<usize>()
                    .map_err(|e| format!("invalid --repeat: {e}"))?;
            }
            "--seed" => {
                i += 1;
                seed = args
                    .get(i)
                    .ok_or("--seed needs u64")?
                    .parse::<u64>()
                    .map_err(|e| format!("invalid --seed: {e}"))?;
            }
            "--machine-id" => {
                i += 1;
                machine_id = args.get(i).ok_or("--machine-id needs string")?.clone();
            }
            "--out" => {
                i += 1;
                out_p = Some(PathBuf::from(args.get(i).ok_or("--out needs path")?));
            }
            "--pretty" => pretty = true,
            other => return Err(format!("unknown flag for solve-bench: {other}")),
        }
        i += 1;
    }

    let report = run_benchmark(pool, repeat, seed, &machine_id).map_err(|e| e.to_string())?;
    if let Some(ref p) = out_p {
        write_json_file(p, &report, pretty, "bench_report")?;
    }
    print_json_stdout(&report, pretty)?;
    if !report.overall_pass {
        eprintln!(
            "solve-bench failed overall_pass: ruleset_only p95={}.{:03}ms (target={}ms, pass={}), full_search p95={}.{:03}ms (target={}ms, pass={}), feasible_runs={}/{}, distinct_branch_a_hashes={}",
            report.ruleset_only.p95_ms_thousandths / 1_000,
            report.ruleset_only.p95_ms_thousandths % 1_000,
            report.ruleset_only.target_p95_ms,
            report.ruleset_only.passed_target,
            report.full_search.p95_ms_thousandths / 1_000,
            report.full_search.p95_ms_thousandths % 1_000,
            report.full_search.target_p95_ms,
            report.full_search.passed_target,
            report.feasible_runs,
            repeat,
            report.distinct_branch_a_hashes,
        );
        return Ok(2);
    }
    Ok(0)
}

pub fn run_solve_verify(args: &[String]) -> Result<i32, String> {
    let mut project_p: Option<PathBuf> = None;
    let mut store_dir: Option<PathBuf> = None;
    let mut intent_p: Option<PathBuf> = None;
    let mut branch_p: Option<PathBuf> = None;
    let mut ruleset_p: Option<PathBuf> = None;
    let mut out_p: Option<PathBuf> = None;
    let mut pretty = false;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--help" | "-h" => {
                eprintln!("Usage: montacut-cli solve-verify (--project <p> | --store <dir>) --intent <i.json> --branch <b.json> [--ruleset <r.json>] [--out <p>] [--pretty]");
                return Ok(0);
            }
            "--project" => {
                i += 1;
                project_p = Some(PathBuf::from(args.get(i).ok_or("--project needs path")?));
            }
            "--store" => {
                i += 1;
                store_dir = Some(PathBuf::from(args.get(i).ok_or("--store needs path")?));
            }
            "--intent" => {
                i += 1;
                intent_p = Some(PathBuf::from(args.get(i).ok_or("--intent needs path")?));
            }
            "--branch" => {
                i += 1;
                branch_p = Some(PathBuf::from(args.get(i).ok_or("--branch needs path")?));
            }
            "--ruleset" => {
                i += 1;
                ruleset_p = Some(PathBuf::from(args.get(i).ok_or("--ruleset needs path")?));
            }
            "--out" => {
                i += 1;
                out_p = Some(PathBuf::from(args.get(i).ok_or("--out needs path")?));
            }
            "--pretty" => pretty = true,
            other => return Err(format!("unknown flag for solve-verify: {other}")),
        }
        i += 1;
    }

    let project = load_project_from_source(project_p.as_deref(), store_dir.as_deref())?;
    let intent: EditIntent =
        read_json_file(&intent_p.ok_or("solve-verify requires --intent")?, "intent")?;
    let branch: CandidateBranch =
        read_json_file(&branch_p.ok_or("solve-verify requires --branch")?, "branch")?;
    let ruleset_diags = if let Some(ref rp) = ruleset_p {
        let rs: MontageRuleset = read_json_file(rp, "ruleset")?;
        validate_ruleset_gate(&rs)
    } else {
        Vec::new()
    };

    let orig_hash = state_hash(&project).map_err(|e| format!("state_hash: {e}"))?;
    let (summary, diagnostics) =
        verify_branch_on_clone(&project, &intent, &branch).map_err(|e| e.to_string())?;
    let after_hash = state_hash(&project).map_err(|e| format!("state_hash: {e}"))?;

    let verified = ruleset_diags.is_empty()
        && diagnostics.is_none()
        && summary.all_15_invariants_clean
        && summary.individual_bundle_apply_ok
        && orig_hash == after_hash;

    let payload = json!({
        "verified": verified,
        "project_mutated": orig_hash != after_hash,
        "summary": summary,
        "diagnostics": diagnostics,
        "ruleset_diagnostics": ruleset_diags,
    });
    if let Some(ref p) = out_p {
        write_json_file(p, &payload, pretty, "verify_report")?;
    }
    print_json_stdout(&payload, pretty)?;
    Ok(if verified { 0 } else { 2 })
}
