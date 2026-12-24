//! `montacut-solver`: 3-Stage Deterministic Candidate Generation Solver (DEV-U09).
//!
//! Pipeline architecture:
//! - Stage 1 (`stage1`): Local beat/offset/tag overrides, pure-Rust 16-bit PCM WAV onset extraction,
//!   and quarantine/unusable-tag qualification gate.
//! - Stage 2 (`stage2`): Offline ruleset portability lint gate (`lint_ruleset`) + timestamp/frame-free
//!   `IntentPlannerPlugin` + deterministic A/B hypothesis rules.
//! - Stage 3 (`stage3`): Non-mutating deterministic constraint verification and bounded DFS search
//!   verified end-to-end on cloned `Project` via `apply_bundles_on_clone` + `DiffEngine` (15 invariants).
//! - Baseline (`baseline`): `D_beat_role_only` greedy beat+role baseline & comparison report.
//! - Bench (`bench`): 500-asset pool deterministic project generator + `p95` latency harness.

pub mod baseline;
pub mod bench;
pub mod stage1;
pub mod stage2;
pub mod stage3;

use montacut_ir::canon::{hash_value, state_hash, to_value};
use montacut_ir::model::{CandidateBranch, ConflictCode, EditIntent, MontageRuleset, Project};
use serde::{Deserialize, Serialize};
use std::fmt;
use std::path::Path;

pub use baseline::{BaselineComparisonReport, BranchQualityMetrics, compare_branches_with_baseline};
pub use bench::{
    BenchReport, DEFAULT_RULESET_TARGET_P95_MS, DEFAULT_SEARCH_TARGET_P95_MS, LatencySummary,
    build_synthetic_500_pool_project, run_benchmark,
};
pub use stage1::{
    EligibleSegment, EnergyPoint, ExcludedSourceReason, ExcludedSourceRecord, Stage1Context,
    Stage1Overrides, prepare_stage1,
};
pub use stage2::{
    AbstractHypothesisPlan, AlignmentPolicy, HypothesisPriorityMode, IntentPlannerPlugin,
    OfflineRulePlanner, PlannedSlotIntent, PlannerError, RulesetDiagnostic, Stage1Summary,
    Stage2Outcome, plan_stage2, validate_ruleset_gate,
};
pub use stage3::{
    BranchVerificationSummary, DEFAULT_SEARCH_NODE_BUDGET, ManualAlternative, NoSolutionReport,
    RejectedCandidateTrace, Stage3Outcome, all_15_invariants_clean, solve_stage3,
    verify_branch_on_clone,
};

pub const SOLVER_VERSION: &str = "montacut-solver/0.1.0";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SolverError {
    Io(String),
    Serialization(String),
    InvalidInput(String),
    Core(String),
}

impl fmt::Display for SolverError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            SolverError::Io(msg) => write!(f, "solver I/O error: {msg}"),
            SolverError::Serialization(msg) => write!(f, "solver serialization error: {msg}"),
            SolverError::InvalidInput(msg) => write!(f, "solver invalid input: {msg}"),
            SolverError::Core(msg) => write!(f, "solver core verification error: {msg}"),
        }
    }
}

impl std::error::Error for SolverError {}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SolverOutcomeKind {
    Feasible,
    SingleSolution,
    NoSolution,
    RulesetLintFailed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SolverResult {
    pub solver_version: String,
    pub outcome: SolverOutcomeKind,
    pub intent: EditIntent,
    pub stage1_sha256: String,
    pub original_state_hash: String,
    pub prepared_state_hash: String,
    pub project_mutated: bool,
    pub stage3_entered: bool,
    pub wav_beats_generated: usize,
    pub beat_grid_unverified: bool,
    pub planner_fallback_used: bool,
    pub ruleset_diagnostics: Vec<RulesetDiagnostic>,
    pub excluded_sources: Vec<ExcludedSourceRecord>,
    pub branches: Vec<CandidateBranch>,
    pub branch_verifications: Vec<BranchVerificationSummary>,
    pub single_solution_blockers: Vec<String>,
    pub baseline_comparison: Option<BaselineComparisonReport>,
    pub no_solution: Option<NoSolutionReport>,
    pub canonical_sha256: String,
}

fn finalize_canonical_hash(mut res: SolverResult) -> Result<SolverResult, SolverError> {
    res.canonical_sha256.clear();
    let val = to_value(&res).map_err(|e| SolverError::Core(format!("canon to_value: {e}")))?;
    let hash =
        hash_value(&val).map_err(|e| SolverError::Core(format!("canon hash_value: {e}")))?;
    res.canonical_sha256 = hash;
    Ok(res)
}

/// Executes the full 3-stage solver pipeline with default search node budget (`100_000`).
pub fn run_solver_pipeline(
    project: &Project,
    intent: &EditIntent,
    ruleset: &MontageRuleset,
    master_wav_path: Option<&Path>,
    overrides: &Stage1Overrides,
    plugin: Option<&dyn IntentPlannerPlugin>,
) -> Result<SolverResult, SolverError> {
    run_solver_with_budget(
        project,
        intent,
        ruleset,
        master_wav_path,
        overrides,
        plugin,
        DEFAULT_SEARCH_NODE_BUDGET,
        true,
    )
}

/// Executes the 3-stage solver pipeline with configurable search node budget and optional
/// `D_beat_role_only` comparison pass.
#[allow(clippy::too_many_arguments)]
pub fn run_solver_with_budget(
    project: &Project,
    intent: &EditIntent,
    ruleset: &MontageRuleset,
    master_wav_path: Option<&Path>,
    overrides: &Stage1Overrides,
    plugin: Option<&dyn IntentPlannerPlugin>,
    node_budget: usize,
    include_baseline: bool,
) -> Result<SolverResult, SolverError> {
    let original_state_hash =
        state_hash(project).map_err(|e| SolverError::Core(format!("state_hash(before): {e}")))?;

    // Stage 1: prepare local beats/offsets/tags + PCM WAV onsets + quarantine gate
    let stage1_ctx = prepare_stage1(project, master_wav_path, overrides)?;
    let prepared_state_hash = state_hash(&stage1_ctx.prepared_project)
        .map_err(|e| SolverError::Core(format!("state_hash(prepared): {e}")))?;

    // Stage 2: ruleset portability lint gate (blocks Stage 3 immediately if invalid) + A/B planner
    let stage2_outcome = plan_stage2(&stage1_ctx, intent, ruleset, plugin);

    let (plans, planner_fallback_used) = match stage2_outcome {
        Stage2Outcome::LintFailed { diagnostics } => {
            let res = SolverResult {
                solver_version: SOLVER_VERSION.into(),
                outcome: SolverOutcomeKind::RulesetLintFailed,
                intent: intent.clone(),
                stage1_sha256: stage1_ctx.stage1_sha256.clone(),
                original_state_hash: original_state_hash.clone(),
                prepared_state_hash,
                project_mutated: false,
                stage3_entered: false,
                wav_beats_generated: stage1_ctx.wav_beats_generated,
                beat_grid_unverified: stage1_ctx.beat_grid_unverified,
                planner_fallback_used: false,
                ruleset_diagnostics: diagnostics,
                excluded_sources: stage1_ctx.excluded_sources,
                branches: Vec::new(),
                branch_verifications: Vec::new(),
                single_solution_blockers: Vec::new(),
                baseline_comparison: None,
                no_solution: Some(NoSolutionReport {
                    project_mutated: false,
                    original_state_hash: original_state_hash.clone(),
                    after_state_hash: original_state_hash,
                    primary_diagnostics: Vec::new(),
                    excluded_candidates: Vec::new(),
                    manual_alternatives: vec![ManualAlternative {
                        action_code: "FIX_PORTABLE_RULESET".into(),
                        description: "외부 프레임/타임스탬프/환경 의존 필드를 제거한 포터블 규칙셋을 사용하세요"
                            .into(),
                        target_ids: vec![ruleset.ruleset_id.clone()],
                    }],
                }),
                canonical_sha256: String::new(),
            };
            return finalize_canonical_hash(res);
        }
        Stage2Outcome::Planned {
            plans,
            planner_fallback_used,
            ..
        } => (plans, planner_fallback_used),
    };

    // Stage 3: deterministic constraint verification + bounded DFS + Apply/Diff verification
    let stage3_outcome = solve_stage3(&stage1_ctx, intent, &plans, node_budget)?;

    let (
        outcome,
        branches,
        branch_verifications,
        single_solution_blockers,
        no_solution,
    ) = match stage3_outcome {
        Stage3Outcome::Feasible {
            branches,
            verifications,
        } => (
            SolverOutcomeKind::Feasible,
            branches,
            verifications,
            Vec::new(),
            None,
        ),
        Stage3Outcome::SingleSolution {
            branch,
            verification,
            second_branch_blockers,
        } => (
            SolverOutcomeKind::SingleSolution,
            vec![branch],
            vec![verification],
            second_branch_blockers,
            None,
        ),
        Stage3Outcome::NoSolution { report } => (
            SolverOutcomeKind::NoSolution,
            Vec::new(),
            Vec::new(),
            Vec::new(),
            Some(report),
        ),
    };

    let baseline_comparison = if include_baseline {
        Some(compare_branches_with_baseline(
            &stage1_ctx.prepared_project,
            intent,
            ruleset,
            &branches,
        )?)
    } else {
        None
    };

    // Assert project caller immutability hash check
    let post_caller_hash =
        state_hash(project).map_err(|e| SolverError::Core(format!("state_hash(after): {e}")))?;
    let project_mutated = post_caller_hash != original_state_hash;

    let res = SolverResult {
        solver_version: SOLVER_VERSION.into(),
        outcome,
        intent: intent.clone(),
        stage1_sha256: stage1_ctx.stage1_sha256,
        original_state_hash,
        prepared_state_hash,
        project_mutated,
        stage3_entered: true,
        wav_beats_generated: stage1_ctx.wav_beats_generated,
        beat_grid_unverified: stage1_ctx.beat_grid_unverified,
        planner_fallback_used,
        ruleset_diagnostics: Vec::new(),
        excluded_sources: stage1_ctx.excluded_sources,
        branches,
        branch_verifications,
        single_solution_blockers,
        baseline_comparison,
        no_solution,
        canonical_sha256: String::new(),
    };

    finalize_canonical_hash(res)
}

/// Checks if a given `ConflictCode` matches any diagnostic or excluded candidate in a `NoSolutionReport`.
pub fn report_contains_conflict_code(report: &NoSolutionReport, code: ConflictCode) -> bool {
    report
        .primary_diagnostics
        .iter()
        .any(|d| {
            d.diagnostic.primary_code == code
                || d.diagnostic.secondary_codes.contains(&code)
        })
        || report
            .excluded_candidates
            .iter()
            .any(|c| c.conflict_code == code)
}
