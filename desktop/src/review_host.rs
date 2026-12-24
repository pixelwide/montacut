//! U10a Solver + Candidate Review + Read-Only A/B Preview + Recompare host logic.
//!
//! Keeps core `ProjectStore` snapshots untouched by storing `EditIntent` and
//! `SolverSummaryDto` in an atomic sidecar (`store_dir/review_intents.json`)
//! and enforcing `ApprovalSource::GuiHuman` on all candidate applications.

use crate::project_host::PreviewBranchSlot;
use montacut_core::apply::{ApplySimOutcome, apply_bundles_on_clone};
use montacut_core::command::{CommandOutcome, PendingReason, SessionViewIntent};
use montacut_core::diff::DiffEngine;
use montacut_core::impact::ImpactPlan;
use montacut_core::session::Session;
use montacut_core::store::ProjectStore;
use montacut_ir::canon::payload_hash;
use montacut_ir::model::{
    ApplyRequest, ApprovalSource, BranchStatus, CandidateBranch, Decision, DiagnosticEnvelope,
    DiffReport, EditIntent, Id, LockEntry, MontageRuleset, Project, RejectionEntry, ReviewBundle,
    TrackKind,
};
use montacut_ir::time::TimeRange;
use montacut_solver::{
    BaselineComparisonReport, BranchVerificationSummary, DEFAULT_SEARCH_NODE_BUDGET,
    ExcludedSourceRecord, NoSolutionReport, RulesetDiagnostic, SolverOutcomeKind, SolverResult,
    Stage1Overrides, run_solver_with_budget,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::fs::{self, File};
use std::io::Write;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

pub const REVIEW_SIDECAR_FILENAME: &str = "review_intents.json";
pub const REVIEW_SIDECAR_SCHEMA: &str = "montacut-review-sidecar/0.1.0";
pub const PREVIEW_CACHE_CAP: usize = 8;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct U10HumanCheckItemDto {
    pub id: String,
    pub title: String,
    pub status: String,
}

pub fn default_u10_human_checks() -> Vec<U10HumanCheckItemDto> {
    vec![
        U10HumanCheckItemDto {
            id: "C-01".into(),
            title: "후보 비교(Orig / Option A / Option B) 전환 시 재생·오디오 드리프트 및 프리뷰 정확성 체감".into(),
            status: "PENDING_HUMAN_CHECK".into(),
        },
        U10HumanCheckItemDto {
            id: "C-02".into(),
            title: "부분 적용(번들 선택)·Undo/Redo·재열기 후 타임라인/Diff 일치 체감".into(),
            status: "PENDING_HUMAN_CHECK".into(),
        },
        U10HumanCheckItemDto {
            id: "R-01".into(),
            title: "AI_GUARD 자동 잠금 보호 및 수동 해제/재편집 UX 납득성".into(),
            status: "PENDING_HUMAN_CHECK".into(),
        },
        U10HumanCheckItemDto {
            id: "R-02".into(),
            title: "ReviewPending(<=3f 플래시 확인) 및 ConflictModal 닫힘 후 포커스/선택/B-trim/Undo 복구감".into(),
            status: "PENDING_HUMAN_CHECK".into(),
        },
        U10HumanCheckItemDto {
            id: "R-03".into(),
            title: "실제 하트투파트 후렴 2차 수정 E2E 적용·보컬/비트 싱크 체감".into(),
            status: "PENDING_HUMAN_CHECK".into(),
        },
    ]
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SolverSummaryDto {
    pub intent_id: Id,
    pub solver_version: String,
    pub outcome: SolverOutcomeKind,
    pub canonical_sha256: String,
    pub beat_grid_unverified: bool,
    pub planner_fallback_used: bool,
    pub branch_ids: Vec<Id>,
    pub single_solution_blockers: Vec<String>,
    pub branch_verifications: Vec<BranchVerificationSummary>,
    pub excluded_sources: Vec<ExcludedSourceRecord>,
    pub ruleset_diagnostics: Vec<RulesetDiagnostic>,
    pub baseline_comparison: Option<BaselineComparisonReport>,
    pub no_solution: Option<NoSolutionReport>,
}

impl SolverSummaryDto {
    pub fn from_solver_result(res: &SolverResult) -> Self {
        Self {
            intent_id: res.intent.intent_id.clone(),
            solver_version: res.solver_version.clone(),
            outcome: res.outcome,
            canonical_sha256: res.canonical_sha256.clone(),
            beat_grid_unverified: res.beat_grid_unverified,
            planner_fallback_used: res.planner_fallback_used,
            branch_ids: res.branches.iter().map(|b| b.branch_id.clone()).collect(),
            single_solution_blockers: res.single_solution_blockers.clone(),
            branch_verifications: res.branch_verifications.clone(),
            excluded_sources: res.excluded_sources.clone(),
            ruleset_diagnostics: res.ruleset_diagnostics.clone(),
            baseline_comparison: res.baseline_comparison.clone(),
            no_solution: res.no_solution.clone(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReviewSidecarFile {
    pub schema_version: String,
    #[serde(default)]
    pub active_intent_id: Option<Id>,
    #[serde(default)]
    pub intents: BTreeMap<Id, EditIntent>,
    #[serde(default)]
    pub solver_results: BTreeMap<Id, SolverSummaryDto>,
    #[serde(default)]
    pub draft_selections: BTreeMap<Id, Vec<Id>>,
}

impl Default for ReviewSidecarFile {
    fn default() -> Self {
        Self {
            schema_version: REVIEW_SIDECAR_SCHEMA.to_string(),
            active_intent_id: None,
            intents: BTreeMap::new(),
            solver_results: BTreeMap::new(),
            draft_selections: BTreeMap::new(),
        }
    }
}

impl ReviewSidecarFile {
    pub fn load_from_store_dir(store_dir: Option<&Path>) -> Self {
        let Some(dir) = store_dir else {
            return Self::default();
        };
        let path = dir.join(REVIEW_SIDECAR_FILENAME);
        if !path.exists() {
            return Self::default();
        }
        match fs::read(&path)
            .map_err(|e| e.to_string())
            .and_then(|bytes| serde_json::from_slice::<Self>(&bytes).map_err(|e| e.to_string()))
        {
            Ok(sidecar) => sidecar,
            Err(err) => {
                eprintln!(
                    "[review_host] failed to read {}: {err}; starting empty sidecar",
                    path.display()
                );
                Self::default()
            }
        }
    }

    pub fn save_atomic(&self, store_dir: Option<&Path>) -> Result<(), String> {
        let Some(dir) = store_dir else {
            return Ok(());
        };
        fs::create_dir_all(dir).map_err(|e| format!("create store_dir: {e}"))?;
        let target = dir.join(REVIEW_SIDECAR_FILENAME);
        let tmp = dir.join(format!(
            ".{REVIEW_SIDECAR_FILENAME}.tmp.{}",
            std::process::id()
        ));
        let bytes = serde_json::to_vec_pretty(self)
            .map_err(|e| format!("serialize review sidecar: {e}"))?;
        {
            let mut f = File::create(&tmp)
                .map_err(|e| format!("create tmp review sidecar {}: {e}", tmp.display()))?;
            f.write_all(&bytes)
                .map_err(|e| format!("write tmp review sidecar: {e}"))?;
            f.sync_all()
                .map_err(|e| format!("sync tmp review sidecar: {e}"))?;
        }
        fs::rename(&tmp, &target).map_err(|e| {
            format!(
                "rename {} -> {}: {e}",
                tmp.display(),
                target.display()
            )
        })?;
        Ok(())
    }
}

#[derive(Debug, Clone)]
pub struct CachedPreviewEntry {
    pub key: (i64, String, String),
    pub project: Project,
    pub branch_badge: Option<String>,
    pub preview_warning: Option<String>,
    pub simulated: bool,
    pub stale: bool,
}

#[derive(Debug, Default)]
pub struct PreviewProjectCache {
    entries: VecDeque<CachedPreviewEntry>,
}

impl PreviewProjectCache {
    pub fn invalidate(&mut self) {
        self.entries.clear();
    }

    pub fn get(&mut self, key: &(i64, String, String)) -> Option<CachedPreviewEntry> {
        let pos = self.entries.iter().position(|e| &e.key == key)?;
        let entry = self.entries.remove(pos)?;
        self.entries.push_back(entry.clone());
        Some(entry)
    }

    pub fn insert(&mut self, entry: CachedPreviewEntry) {
        if let Some(pos) = self.entries.iter().position(|e| e.key == entry.key) {
            self.entries.remove(pos);
        }
        while self.entries.len() >= PREVIEW_CACHE_CAP {
            self.entries.pop_front();
        }
        self.entries.push_back(entry);
    }
}

#[derive(Debug, Clone)]
pub struct ResolvedPreviewProject {
    pub project: Project,
    pub branch_badge: Option<String>,
    pub preview_warning: Option<String>,
    pub simulated: bool,
    pub stale: bool,
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let dig = hasher.finalize();
    let mut out = String::with_capacity(dig.len() * 2 + 7);
    out.push_str("sha256:");
    for b in dig {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

fn branch_selection_cache_hash(
    branch: &CandidateBranch,
    selected_bundle_ids: &[Id],
) -> String {
    let payload = serde_json::json!({
        "parent_rev": branch.parent_rev,
        "status": branch.status,
        "selected": selected_bundle_ids,
        "decisions": branch.bundles.iter().map(|b| (&b.bundle_id, b.decision)).collect::<Vec<_>>(),
    });
    let raw = serde_json::to_vec(&payload).unwrap_or_default();
    sha256_hex(&raw)
}

pub fn default_selected_bundles_for_branch(
    branch: &CandidateBranch,
    sidecar: &ReviewSidecarFile,
) -> Vec<Id> {
    if let Some(draft) = sidecar.draft_selections.get(&branch.branch_id) {
        let valid: BTreeSet<&str> = branch
            .bundles
            .iter()
            .filter(|b| b.decision != Decision::Reject)
            .map(|b| b.bundle_id.as_str())
            .collect();
        return draft
            .iter()
            .filter(|id| valid.contains(id.as_str()))
            .cloned()
            .collect();
    }
    let accepted: Vec<Id> = branch
        .bundles
        .iter()
        .filter(|b| b.decision == Decision::Accept)
        .map(|b| b.bundle_id.clone())
        .collect();
    if !accepted.is_empty() {
        return accepted;
    }
    branch
        .bundles
        .iter()
        .filter(|b| b.decision != Decision::Reject)
        .map(|b| b.bundle_id.clone())
        .collect()
}

pub fn resolve_or_synthesize_intent(
    sidecar: &ReviewSidecarFile,
    project: &Project,
    branch: &CandidateBranch,
) -> EditIntent {
    if let Some(intent) = sidecar.intents.get(&branch.intent_id) {
        return intent.clone();
    }
    let mut ranges: Vec<TimeRange> = branch.bundles.iter().map(|b| b.tl_range).collect();
    if ranges.is_empty() {
        let fps = project.timeline.sequence.fps;
        ranges = unlocked_video_ranges_for_project(project)
            .1
            .into_iter()
            .take(1)
            .collect();
        if ranges.is_empty() {
            ranges.push(TimeRange {
                start: montacut_ir::time::RationalTime::new(0, fps.num, fps.den),
                end: project.timeline.sequence.target_duration,
            });
        }
    }
    let track_id = project
        .timeline
        .tracks
        .iter()
        .find(|t| t.track_id == "trk_v1")
        .or_else(|| {
            project
                .timeline
                .tracks
                .iter()
                .find(|t| t.kind == TrackKind::VideoPrimary)
        })
        .map(|t| t.track_id.clone())
        .unwrap_or_else(|| "trk_v1".into());
    EditIntent {
        intent_id: branch.intent_id.clone(),
        case_id: format!("REVIEW-{}", branch.intent_id),
        base_rev: branch.parent_rev,
        target_tracks: vec![track_id],
        allowed_ranges: ranges,
        allowed_properties: vec![
            "asset_selection".into(),
            "auto_lock_on_accept".into(),
            "internal_cuts".into(),
            "src_range".into(),
        ],
        respected_locks: project
            .lock_table
            .iter()
            .map(|l| l.lock_id.clone())
            .collect(),
        prompt_summary: branch.hypothesis_label.clone(),
        ruleset_version: "mv-chorus-rule/0.2".into(),
        requested_by: "human".into(),
    }
}

pub fn first_conflict_code_str(diagnostics: &[DiagnosticEnvelope]) -> String {
    diagnostics
        .first()
        .map(|d| d.diagnostic.primary_code.as_str().to_string())
        .unwrap_or_else(|| "UNKNOWN_CONFLICT".to_string())
}

/// Resolves a read-only simulated `Project` for the requested (or active) preview branch
/// without mutating `Session::project()`, backed by an 8-entry LRU cache.
pub fn resolve_preview_project(
    session: &Session,
    sidecar: &ReviewSidecarFile,
    cache: &mut PreviewProjectCache,
    branch_override: Option<Option<&str>>,
    sel_override: Option<&[Id]>,
) -> ResolvedPreviewProject {
    let base_proj = session.project();
    let target_branch_id: Option<String> = match branch_override {
        Some(Some(id)) if !id.trim().is_empty() => Some(id.trim().to_string()),
        Some(_) => None,
        None => session.view_state().preview_branch_id.clone(),
    };

    let Some(branch_id) = target_branch_id else {
        return ResolvedPreviewProject {
            project: base_proj.clone(),
            branch_badge: None,
            preview_warning: None,
            simulated: false,
            stale: false,
        };
    };

    let Some(branch) = session.candidate_store().get(&branch_id) else {
        return ResolvedPreviewProject {
            project: base_proj.clone(),
            branch_badge: None,
            preview_warning: None,
            simulated: false,
            stale: false,
        };
    };

    let badge = Some(format!("AB:{}", branch_id.chars().take(8).collect::<String>()));
    if branch.intent_id == "u07_fixed_ab" {
        return ResolvedPreviewProject {
            project: base_proj.clone(),
            branch_badge: badge,
            preview_warning: None,
            simulated: false,
            stale: false,
        };
    }

    let selected: Vec<Id> = match sel_override {
        Some(sel) if !sel.is_empty() => sel.to_vec(),
        Some(_) => Vec::new(),
        None => default_selected_bundles_for_branch(branch, sidecar),
    };

    if selected.is_empty() {
        return ResolvedPreviewProject {
            project: base_proj.clone(),
            branch_badge: badge,
            preview_warning: Some("선택된 번들이 없어 원본을 표시합니다".into()),
            simulated: false,
            stale: branch.parent_rev != base_proj.current_rev
                || branch.status == BranchStatus::Stale,
        };
    }

    let sel_hash = branch_selection_cache_hash(branch, &selected);
    let cache_key = (base_proj.current_rev, branch_id.clone(), sel_hash);
    if let Some(hit) = cache.get(&cache_key) {
        return ResolvedPreviewProject {
            project: hit.project,
            branch_badge: hit.branch_badge,
            preview_warning: hit.preview_warning,
            simulated: hit.simulated,
            stale: hit.stale,
        };
    }

    let stale = branch.parent_rev != base_proj.current_rev
        || matches!(branch.status, BranchStatus::Stale | BranchStatus::Rejected);
    if stale {
        let code = if branch.parent_rev != base_proj.current_rev
            || branch.status == BranchStatus::Stale
        {
            "CONFLICT_STALE_REVISION"
        } else {
            "BRANCH_REJECTED"
        };
        let entry = CachedPreviewEntry {
            key: cache_key,
            project: base_proj.clone(),
            branch_badge: badge.clone(),
            preview_warning: Some(format!("미리보기 불가({code}) — 재비교 필요")),
            simulated: false,
            stale: true,
        };
        cache.insert(entry.clone());
        return ResolvedPreviewProject {
            project: entry.project,
            branch_badge: entry.branch_badge,
            preview_warning: entry.preview_warning,
            simulated: false,
            stale: true,
        };
    }

    let intent = resolve_or_synthesize_intent(sidecar, base_proj, branch);
    let ph = match payload_hash(branch, &selected, &[]) {
        Ok(h) => h,
        Err(err) => {
            return ResolvedPreviewProject {
                project: base_proj.clone(),
                branch_badge: badge,
                preview_warning: Some(format!("미리보기 해시 오류: {err}")),
                simulated: false,
                stale: false,
            };
        }
    };
    let req = ApplyRequest {
        request_id: format!("preview_sim_{}_{}", base_proj.current_rev, branch_id),
        idempotency_key: format!("preview_{}_{}", base_proj.current_rev, branch_id),
        project_id: base_proj.project_id.clone(),
        intent_id: intent.intent_id.clone(),
        base_rev: base_proj.current_rev,
        branch_id: branch_id.clone(),
        selected_bundle_ids: selected.clone(),
        explicit_flash_confirm_ranges: Vec::new(),
        payload_hash: ph,
        approval_source: ApprovalSource::GuiHuman,
    };

    let resolved = match apply_bundles_on_clone(
        base_proj,
        &intent,
        branch,
        &req,
        base_proj.current_rev + 1,
    ) {
        Ok(ApplySimOutcome::Ready { after, .. }) => ResolvedPreviewProject {
            project: after,
            branch_badge: badge,
            preview_warning: None,
            simulated: true,
            stale: false,
        },
        Ok(ApplySimOutcome::Pending {
            reason,
            diagnostics,
            pending_flash_ranges,
            ..
        }) => {
            if reason == PendingReason::UnconfirmedFlashFragment
                && !pending_flash_ranges.is_empty()
                && let Ok(ph2) = payload_hash(branch, &selected, &pending_flash_ranges)
            {
                let req2 = ApplyRequest {
                    explicit_flash_confirm_ranges: pending_flash_ranges,
                    payload_hash: ph2,
                    ..req
                };
                if let Ok(ApplySimOutcome::Ready { after, .. }) = apply_bundles_on_clone(
                    base_proj,
                    &intent,
                    branch,
                    &req2,
                    base_proj.current_rev + 1,
                ) {
                    ResolvedPreviewProject {
                        project: after,
                        branch_badge: badge,
                        preview_warning: Some("적용 시 <=3f 플래시 확인 필요".into()),
                        simulated: true,
                        stale: false,
                    }
                } else {
                    ResolvedPreviewProject {
                        project: base_proj.clone(),
                        branch_badge: badge,
                        preview_warning: Some("적용 시 <=3f 플래시 확인 필요".into()),
                        simulated: false,
                        stale: false,
                    }
                }
            } else {
                let code = first_conflict_code_str(&diagnostics);
                ResolvedPreviewProject {
                    project: base_proj.clone(),
                    branch_badge: badge,
                    preview_warning: Some(format!("적용 시 확인 필요({code})")),
                    simulated: false,
                    stale: false,
                }
            }
        }
        Ok(ApplySimOutcome::Rejected { diagnostics, .. }) => {
            let code = first_conflict_code_str(&diagnostics);
            ResolvedPreviewProject {
                project: base_proj.clone(),
                branch_badge: badge,
                preview_warning: Some(format!("미리보기 불가({code}) — 재비교 필요")),
                simulated: false,
                stale: code == "CONFLICT_STALE_REVISION",
            }
        }
        Err(err) => ResolvedPreviewProject {
            project: base_proj.clone(),
            branch_badge: badge,
            preview_warning: Some(format!("미리보기 오류: {err}")),
            simulated: false,
            stale: false,
        },
    };

    cache.insert(CachedPreviewEntry {
        key: cache_key,
        project: resolved.project.clone(),
        branch_badge: resolved.branch_badge.clone(),
        preview_warning: resolved.preview_warning.clone(),
        simulated: resolved.simulated,
        stale: resolved.stale,
    });
    resolved
}

// ---------------------------------------------------------------------------
// DTOs for /api/review/*
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
pub struct ReviewBranchDto {
    pub branch_id: Id,
    pub intent_id: Id,
    pub parent_rev: i64,
    pub hypothesis_label: String,
    pub status: BranchStatus,
    pub stale: bool,
    pub available_for_redo: bool,
    pub bundles: Vec<ReviewBundle>,
    pub rejection_log: Vec<RejectionEntry>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ReviewStateDto {
    pub project_id: Id,
    pub current_rev: i64,
    pub audit_seq: i64,
    pub active_branch_id: Option<Id>,
    pub preview_branch_id: Option<Id>,
    pub active_intent_id: Option<Id>,
    pub active_intent: Option<EditIntent>,
    pub branches: Vec<ReviewBranchDto>,
    pub branch_slots: Vec<PreviewBranchSlot>,
    pub draft_selections: BTreeMap<Id, Vec<Id>>,
    pub locks: Vec<LockEntry>,
    pub solver_summary: Option<SolverSummaryDto>,
    pub preview_warning: Option<String>,
    pub u10_human_checks: Vec<U10HumanCheckItemDto>,
}

#[derive(Debug, Clone, Deserialize, Default)]
pub struct LoadPackRequest {
    pub pack_json: Option<Value>,
    pub path: Option<String>,
    #[serde(default = "default_true_flag")]
    pub normalize_initial: bool,
}

fn default_true_flag() -> bool {
    true
}

#[derive(Debug, Clone, Deserialize, Default)]
pub struct SolveReviewRequest {
    pub intent: Option<EditIntent>,
    pub allowed_ranges: Option<Vec<TimeRange>>,
    pub prompt_summary: Option<String>,
    pub ruleset_path: Option<String>,
    pub ruleset_json: Option<MontageRuleset>,
    pub master_wav_path: Option<String>,
    pub overrides: Option<Stage1Overrides>,
    pub node_budget: Option<usize>,
    /// AI auto-edit option: analyze the song audio and cut on detected beats.
    #[serde(default)]
    pub beat_sync: bool,
    /// 0..1 strength for energy-aware cut duration adjustment.
    #[serde(default)]
    pub energy_strength: Option<f64>,
    /// Optional explicit audio asset id for beat analysis.
    #[serde(default)]
    pub beat_asset_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SolveReviewResponse {
    pub ok: bool,
    pub outcome: SolverOutcomeKind,
    pub solver_summary: SolverSummaryDto,
    pub state: ReviewStateDto,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PreviewDiffRequest {
    pub branch_id: Id,
    pub selected_bundle_ids: Vec<Id>,
    #[serde(default)]
    pub explicit_flash_confirm_ranges: Vec<TimeRange>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ReviewDiffResponse {
    pub ok: bool,
    pub outcome_kind: String, // Ready | ReviewPending | Rejected | Empty | Stale
    pub branch_id: Id,
    pub intent_id: Id,
    pub base_rev: i64,
    pub branch_parent_rev: i64,
    pub stale: bool,
    pub selected_bundle_ids: Vec<Id>,
    pub payload_hash: String,
    pub impact_plan: ImpactPlan,
    pub diff_report: Option<DiffReport>,
    pub preview_diff_report_with_flash_confirmed: Option<DiffReport>,
    pub diagnostics: Vec<DiagnosticEnvelope>,
    pub warnings: Vec<DiagnosticEnvelope>,
    pub pending_reason: Option<String>,
    pub pending_anchors: Vec<Id>,
    pub pending_flash_ranges: Vec<TimeRange>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct BundleDecisionRequest {
    pub branch_id: Id,
    pub bundle_id: Id,
    pub decision: Decision,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RejectBranchRequest {
    pub branch_id: Id,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ApplyReviewRequest {
    pub branch_id: Id,
    pub selected_bundle_ids: Vec<Id>,
    #[serde(default)]
    pub explicit_flash_confirm_ranges: Vec<TimeRange>,
    pub payload_hash: Option<String>,
    pub idempotency_key: Option<String>,
    pub request_id: Option<String>,
    #[serde(default)]
    pub mark_unselected_rejected: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct ApplyReviewResponse {
    pub ok: bool,
    pub outcome_kind: String, // Committed | ReviewPending | Rejected
    pub rev: i64,
    pub audit_seq: i64,
    pub state_hash: String,
    pub frame_map_hash: String,
    pub impact_plan: ImpactPlan,
    pub diff_report: Option<DiffReport>,
    pub diagnostics: Vec<DiagnosticEnvelope>,
    pub warnings: Vec<DiagnosticEnvelope>,
    pub pending_reason: Option<String>,
    pub pending_anchors: Vec<Id>,
    pub pending_flash_ranges: Vec<TimeRange>,
    pub state: ReviewStateDto,
}

#[derive(Debug, Clone, Deserialize, Default)]
pub struct RecompareRequest {
    pub stale_branch_id: Option<Id>,
    pub intent: Option<EditIntent>,
    pub allowed_ranges: Option<Vec<TimeRange>>,
    pub ruleset_path: Option<String>,
    pub ruleset_json: Option<MontageRuleset>,
    pub master_wav_path: Option<String>,
    pub node_budget: Option<usize>,
}

// ---------------------------------------------------------------------------
// Core helpers
// ---------------------------------------------------------------------------

pub fn unlocked_video_ranges_for_project(project: &Project) -> (Id, Vec<TimeRange>) {
    let fps = project.timeline.sequence.fps;
    let track_id = project
        .timeline
        .tracks
        .iter()
        .find(|t| t.track_id == "trk_v1")
        .or_else(|| {
            project
                .timeline
                .tracks
                .iter()
                .find(|t| t.kind == TrackKind::VideoPrimary)
        })
        .map(|t| t.track_id.clone())
        .unwrap_or_else(|| "trk_v1".into());

    let mut locked: Vec<(i64, i64)> = project
        .lock_table
        .iter()
        .filter(|l| l.scope.track_ids.is_empty() || l.scope.track_ids.contains(&track_id))
        .filter_map(|l| {
            let s = l.scope.tl_range.start.frame_index(fps.num, fps.den).ok()?;
            let e = l.scope.tl_range.end.frame_index(fps.num, fps.den).ok()?;
            (e > s).then_some((s, e))
        })
        .collect();
    locked.sort_unstable();

    let locked_clip_ids: BTreeSet<&str> = project
        .lock_table
        .iter()
        .flat_map(|l| l.scope.clip_ids.iter().map(|s| s.as_str()))
        .collect();

    let mut clips: Vec<_> = project
        .timeline
        .clips
        .iter()
        .filter(|c| c.track_id == track_id)
        .collect();
    clips.sort_by_key(|c| c.tl_range.start.frame_index(fps.num, fps.den).unwrap_or(0));

    let mut ranges = Vec::new();
    for c in clips {
        if locked_clip_ids.contains(c.clip_id.as_str())
            || c.transition_in.is_some()
            || c.transition_out.is_some()
            || c.audio_link.l_cut_offset.num != 0
            || c.speed_ramp.is_some()
        {
            continue;
        }
        let Ok(cs) = c.tl_range.start.frame_index(fps.num, fps.den) else {
            continue;
        };
        let Ok(ce) = c.tl_range.end.frame_index(fps.num, fps.den) else {
            continue;
        };
        let overlaps_lock = locked.iter().any(|&(ls, le)| ls < ce && cs < le);
        if !overlaps_lock && (ce - cs) >= 8 {
            ranges.push(c.tl_range);
        }
    }
    (track_id, ranges)
}

pub fn build_default_intent_for_project(
    project: &Project,
    allowed_ranges_override: Option<Vec<TimeRange>>,
    prompt_override: Option<String>,
) -> EditIntent {
    let (track_id, unlocked) = unlocked_video_ranges_for_project(project);
    let ranges = match allowed_ranges_override {
        Some(r) if !r.is_empty() => r,
        _ => {
            if !unlocked.is_empty() {
                unlocked.into_iter().take(1).collect()
            } else {
                let fps = project.timeline.sequence.fps;
                vec![TimeRange {
                    start: montacut_ir::time::RationalTime::new(0, fps.num, fps.den),
                    end: project.timeline.sequence.target_duration,
                }]
            }
        }
    };
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    EditIntent {
        intent_id: format!("int_u10_r{}_{}", project.current_rev, ts),
        case_id: format!("U10-REV-{}", project.current_rev),
        base_rev: project.current_rev,
        target_tracks: vec![track_id],
        allowed_ranges: ranges,
        allowed_properties: vec![
            "asset_selection".into(),
            "auto_lock_on_accept".into(),
            "internal_cuts".into(),
            "src_range".into(),
        ],
        respected_locks: project
            .lock_table
            .iter()
            .map(|l| l.lock_id.clone())
            .collect(),
        prompt_summary: prompt_override
            .unwrap_or_else(|| "비잠금 구간 2차 후보 비교 생성".into()),
        ruleset_version: "mv-chorus-rule/0.2".into(),
        requested_by: "human".into(),
    }
}

pub fn load_default_ruleset(path_opt: Option<&str>) -> Result<MontageRuleset, String> {
    let candidate = path_opt
        .filter(|s| !s.trim().is_empty())
        .map(Path::new)
        .map(Path::to_path_buf)
        .unwrap_or_else(|| Path::new("fixtures/synthetic/exchange/ruleset.json").to_path_buf());
    let raw = fs::read(&candidate)
        .map_err(|e| format!("read ruleset {}: {e}", candidate.display()))?;
    serde_json::from_slice(&raw)
        .map_err(|e| format!("parse ruleset {}: {e}", candidate.display()))
}

pub fn normalize_initial_branch(branch: &mut CandidateBranch) {
    branch.status = BranchStatus::Ready;
    branch.available_for_redo = false;
    branch.rejection_log.clear();
    for b in &mut branch.bundles {
        b.decision = Decision::Undecided;
    }
}

pub fn parse_pack_value(
    val: &Value,
    normalize_initial: bool,
) -> Result<(EditIntent, Vec<CandidateBranch>), String> {
    let intent_val = val
        .get("edit_intent")
        .or_else(|| val.get("intent"))
        .ok_or_else(|| "pack missing edit_intent / intent".to_string())?;
    let intent: EditIntent = serde_json::from_value(intent_val.clone())
        .map_err(|e| format!("parse edit_intent: {e}"))?;

    let mut branches: Vec<CandidateBranch> = Vec::new();
    if let Some(arr) = val
        .get("candidate_branches")
        .or_else(|| val.get("branches"))
        .and_then(|v| v.as_array())
    {
        for b in arr {
            let mut parsed: CandidateBranch = serde_json::from_value(b.clone())
                .map_err(|e| format!("parse candidate_branch entry: {e}"))?;
            if normalize_initial {
                normalize_initial_branch(&mut parsed);
            }
            branches.push(parsed);
        }
    } else if let Some(single) = val.get("candidate_branch") {
        let mut parsed: CandidateBranch = serde_json::from_value(single.clone())
            .map_err(|e| format!("parse candidate_branch: {e}"))?;
        if normalize_initial {
            normalize_initial_branch(&mut parsed);
        }
        branches.push(parsed);
    } else {
        return Err("pack missing candidate_branch or candidate_branches".into());
    }

    Ok((intent, branches))
}

pub fn sorted_real_branches<'a>(
    session: &'a Session,
    active_intent_id: Option<&str>,
) -> Vec<&'a CandidateBranch> {
    let mut branches: Vec<&CandidateBranch> = session
        .candidate_store()
        .values()
        .filter(|b| b.intent_id != "u07_fixed_ab")
        .collect();
    branches.sort_by(|a, b| {
        let a_active = active_intent_id.is_some_and(|id| a.intent_id == id);
        let b_active = active_intent_id.is_some_and(|id| b.intent_id == id);
        b_active
            .cmp(&a_active)
            .then_with(|| {
                let a_stale = matches!(a.status, BranchStatus::Stale | BranchStatus::Rejected)
                    || a.parent_rev != session.project().current_rev;
                let b_stale = matches!(b.status, BranchStatus::Stale | BranchStatus::Rejected)
                    || b.parent_rev != session.project().current_rev;
                a_stale.cmp(&b_stale)
            })
            .then_with(|| b.parent_rev.cmp(&a.parent_rev))
            .then_with(|| a.branch_id.cmp(&b.branch_id))
    });
    branches
}

pub fn build_review_state_dto(
    session: &Session,
    sidecar: &ReviewSidecarFile,
    branch_slots: Vec<PreviewBranchSlot>,
    preview_warning: Option<String>,
) -> ReviewStateDto {
    let proj = session.project();
    let real = sorted_real_branches(session, sidecar.active_intent_id.as_deref());
    let active_intent_id = sidecar
        .active_intent_id
        .clone()
        .or_else(|| real.first().map(|b| b.intent_id.clone()));
    let active_intent = active_intent_id
        .as_deref()
        .and_then(|id| sidecar.intents.get(id).cloned())
        .or_else(|| real.first().map(|b| resolve_or_synthesize_intent(sidecar, proj, b)));
    let solver_summary = active_intent_id
        .as_deref()
        .and_then(|id| sidecar.solver_results.get(id).cloned());

    let branches = real
        .into_iter()
        .map(|b| ReviewBranchDto {
            branch_id: b.branch_id.clone(),
            intent_id: b.intent_id.clone(),
            parent_rev: b.parent_rev,
            hypothesis_label: b.hypothesis_label.clone(),
            status: b.status,
            stale: b.parent_rev != proj.current_rev || b.status == BranchStatus::Stale,
            available_for_redo: b.available_for_redo,
            bundles: b.bundles.clone(),
            rejection_log: b.rejection_log.clone(),
        })
        .collect();

    ReviewStateDto {
        project_id: proj.project_id.clone(),
        current_rev: proj.current_rev,
        audit_seq: proj.audit_seq,
        active_branch_id: proj.active_branch_id.clone(),
        preview_branch_id: session.view_state().preview_branch_id.clone(),
        active_intent_id,
        active_intent,
        branches,
        branch_slots,
        draft_selections: sidecar.draft_selections.clone(),
        locks: proj.lock_table.clone(),
        solver_summary,
        preview_warning,
        u10_human_checks: default_u10_human_checks(),
    }
}

pub fn register_branch_persisted(
    store: &mut Option<ProjectStore>,
    session: &mut Session,
    branch: CandidateBranch,
) -> Result<(), String> {
    if let Some(st) = store.as_mut() {
        st.commit_register_branch(session, branch, false)
            .map_err(|e| format!("commit_register_branch: {e}"))
    } else {
        session.register_branch(branch);
        Ok(())
    }
}

pub fn execute_load_pack(
    store: &mut Option<ProjectStore>,
    session: &mut Session,
    sidecar: &mut ReviewSidecarFile,
    store_dir: Option<&Path>,
    cache: &mut PreviewProjectCache,
    req: LoadPackRequest,
) -> Result<(), String> {
    let val = if let Some(v) = req.pack_json {
        v
    } else {
        let path = req
            .path
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("fixtures/synthetic/exchange/mv_history.json");
        let raw = fs::read(path).map_err(|e| format!("read pack {path}: {e}"))?;
        serde_json::from_slice(&raw).map_err(|e| format!("parse pack {path}: {e}"))?
    };

    let (intent, branches) = parse_pack_value(&val, req.normalize_initial)?;
    sidecar.intents.insert(intent.intent_id.clone(), intent.clone());
    sidecar.active_intent_id = Some(intent.intent_id.clone());

    let first_branch_id = branches.first().map(|b| b.branch_id.clone());
    for branch in branches {
        let default_sel: Vec<Id> = branch
            .bundles
            .iter()
            .filter(|b| b.decision != Decision::Reject)
            .map(|b| b.bundle_id.clone())
            .collect();
        sidecar
            .draft_selections
            .insert(branch.branch_id.clone(), default_sel);
        register_branch_persisted(store, session, branch)?;
    }

    if let Some(ref fid) = first_branch_id {
        let _ = session.apply_view_intent(SessionViewIntent::SelectPreviewBranch(Some(fid.clone())));
    }
    cache.invalidate();
    sidecar.save_atomic(store_dir)?;
    Ok(())
}

pub fn execute_solve_review(
    store: &mut Option<ProjectStore>,
    session: &mut Session,
    sidecar: &mut ReviewSidecarFile,
    store_dir: Option<&Path>,
    cache: &mut PreviewProjectCache,
    req: SolveReviewRequest,
) -> Result<SolverSummaryDto, String> {
    let ruleset = match req.ruleset_json {
        Some(rs) => rs,
        None => load_default_ruleset(req.ruleset_path.as_deref())?,
    };
    let mut intent = match req.intent {
        Some(mut it) => {
            it.base_rev = session.project().current_rev;
            it
        }
        None => build_default_intent_for_project(
            session.project(),
            req.allowed_ranges,
            req.prompt_summary,
        ),
    };
    if intent.respected_locks.is_empty() && !session.project().lock_table.is_empty() {
        intent.respected_locks = session
            .project()
            .lock_table
            .iter()
            .map(|l| l.lock_id.clone())
            .collect();
    }

    let wav_path = req
        .master_wav_path
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .map(Path::new);
    let overrides = req.overrides.unwrap_or_default();
    let budget = req.node_budget.unwrap_or(DEFAULT_SEARCH_NODE_BUDGET);

    let res = run_solver_with_budget(
        session.project(),
        &intent,
        &ruleset,
        wav_path,
        &overrides,
        None,
        budget,
        true,
    )
    .map_err(|e| format!("solver pipeline error: {e}"))?;

    let summary = SolverSummaryDto::from_solver_result(&res);
    sidecar
        .intents
        .insert(res.intent.intent_id.clone(), res.intent.clone());
    sidecar
        .solver_results
        .insert(res.intent.intent_id.clone(), summary.clone());
    sidecar.active_intent_id = Some(res.intent.intent_id.clone());

    let mut first_branch: Option<Id> = None;
    for mut branch in res.branches {
        if first_branch.is_none() {
            first_branch = Some(branch.branch_id.clone());
        }
        let default_sel: Vec<Id> = branch
            .bundles
            .iter()
            .map(|b| b.bundle_id.clone())
            .collect();
        sidecar
            .draft_selections
            .insert(branch.branch_id.clone(), default_sel);
        // Ensure initial solve candidates are Ready and Undecided.
        normalize_initial_branch(&mut branch);
        register_branch_persisted(store, session, branch)?;
    }

    if let Some(fb) = first_branch {
        let _ = session.apply_view_intent(SessionViewIntent::SelectPreviewBranch(Some(fb)));
    } else {
        let _ = session.apply_view_intent(SessionViewIntent::SelectPreviewBranch(None));
    }

    cache.invalidate();
    sidecar.save_atomic(store_dir)?;
    Ok(summary)
}

pub fn execute_preview_diff(
    session: &Session,
    sidecar: &mut ReviewSidecarFile,
    store_dir: Option<&Path>,
    req: PreviewDiffRequest,
) -> Result<ReviewDiffResponse, String> {
    let branch = session
        .candidate_store()
        .get(&req.branch_id)
        .ok_or_else(|| format!("unknown candidate branch {}", req.branch_id))?;
    let base_proj = session.project();
    let intent = resolve_or_synthesize_intent(sidecar, base_proj, branch);

    sidecar
        .draft_selections
        .insert(req.branch_id.clone(), req.selected_bundle_ids.clone());
    let _ = sidecar.save_atomic(store_dir);

    let ph = payload_hash(
        branch,
        &req.selected_bundle_ids,
        &req.explicit_flash_confirm_ranges,
    )
    .map_err(|e| format!("payload_hash: {e}"))?;

    let impact_plan = if req.selected_bundle_ids.is_empty() {
        ImpactPlan::empty(base_proj).map_err(|e| format!("impact empty: {e}"))?
    } else {
        session
            .preview_apply_impact(branch, &req.selected_bundle_ids)
            .map_err(|e| format!("preview_apply_impact: {e}"))?
    };

    let stale = branch.parent_rev != base_proj.current_rev
        || branch.status == BranchStatus::Stale;

    if req.selected_bundle_ids.is_empty() {
        return Ok(ReviewDiffResponse {
            ok: true,
            outcome_kind: if stale { "Stale" } else { "Empty" }.into(),
            branch_id: req.branch_id,
            intent_id: intent.intent_id,
            base_rev: base_proj.current_rev,
            branch_parent_rev: branch.parent_rev,
            stale,
            selected_bundle_ids: Vec::new(),
            payload_hash: ph,
            impact_plan,
            diff_report: None,
            preview_diff_report_with_flash_confirmed: None,
            diagnostics: Vec::new(),
            warnings: Vec::new(),
            pending_reason: None,
            pending_anchors: Vec::new(),
            pending_flash_ranges: Vec::new(),
        });
    }

    let apply_req = ApplyRequest {
        request_id: format!("diff_sim_{}_{}", base_proj.current_rev, branch.branch_id),
        idempotency_key: format!("diff_{}_{}", base_proj.current_rev, branch.branch_id),
        project_id: base_proj.project_id.clone(),
        intent_id: intent.intent_id.clone(),
        base_rev: base_proj.current_rev,
        branch_id: branch.branch_id.clone(),
        selected_bundle_ids: req.selected_bundle_ids.clone(),
        explicit_flash_confirm_ranges: req.explicit_flash_confirm_ranges.clone(),
        payload_hash: ph.clone(),
        approval_source: ApprovalSource::GuiHuman,
    };

    match apply_bundles_on_clone(
        base_proj,
        &intent,
        branch,
        &apply_req,
        base_proj.current_rev + 1,
    )
    .map_err(|e| format!("apply_bundles_on_clone: {e}"))?
    {
        ApplySimOutcome::Ready {
            after,
            impact_plan: ready_impact,
            warnings,
            allowed_ranges,
            confirmed_flash_ranges,
            ..
        } => {
            let diff = DiffEngine::diff_with_confirmations(
                base_proj,
                &after,
                &allowed_ranges,
                &[],
                &confirmed_flash_ranges,
            )
            .map_err(|e| format!("DiffEngine: {e}"))?;
            Ok(ReviewDiffResponse {
                ok: true,
                outcome_kind: "Ready".into(),
                branch_id: req.branch_id,
                intent_id: intent.intent_id,
                base_rev: base_proj.current_rev,
                branch_parent_rev: branch.parent_rev,
                stale: false,
                selected_bundle_ids: req.selected_bundle_ids,
                payload_hash: ph,
                impact_plan: ready_impact,
                diff_report: Some(diff),
                preview_diff_report_with_flash_confirmed: None,
                diagnostics: Vec::new(),
                warnings,
                pending_reason: None,
                pending_anchors: Vec::new(),
                pending_flash_ranges: Vec::new(),
            })
        }
        ApplySimOutcome::Pending {
            reason,
            impact_plan: pend_impact,
            diagnostics,
            pending_anchors,
            pending_flash_ranges,
        } => {
            let preview_flash_diff = if reason == PendingReason::UnconfirmedFlashFragment
                && !pending_flash_ranges.is_empty()
                && let Ok(ph2) = payload_hash(branch, &req.selected_bundle_ids, &pending_flash_ranges)
            {
                let req2 = ApplyRequest {
                    explicit_flash_confirm_ranges: pending_flash_ranges.clone(),
                    payload_hash: ph2,
                    ..apply_req
                };
                if let Ok(ApplySimOutcome::Ready {
                    after,
                    allowed_ranges,
                    confirmed_flash_ranges,
                    ..
                }) = apply_bundles_on_clone(
                    base_proj,
                    &intent,
                    branch,
                    &req2,
                    base_proj.current_rev + 1,
                ) {
                    DiffEngine::diff_with_confirmations(
                        base_proj,
                        &after,
                        &allowed_ranges,
                        &[],
                        &confirmed_flash_ranges,
                    )
                    .ok()
                } else {
                    None
                }
            } else {
                None
            };
            Ok(ReviewDiffResponse {
                ok: false,
                outcome_kind: "ReviewPending".into(),
                branch_id: req.branch_id,
                intent_id: intent.intent_id,
                base_rev: base_proj.current_rev,
                branch_parent_rev: branch.parent_rev,
                stale: false,
                selected_bundle_ids: req.selected_bundle_ids,
                payload_hash: ph,
                impact_plan: pend_impact,
                diff_report: None,
                preview_diff_report_with_flash_confirmed: preview_flash_diff,
                diagnostics,
                warnings: Vec::new(),
                pending_reason: Some(format!("{reason:?}")),
                pending_anchors,
                pending_flash_ranges,
            })
        }
        ApplySimOutcome::Rejected {
            impact_plan: rej_impact,
            diagnostics,
        } => Ok(ReviewDiffResponse {
            ok: false,
            outcome_kind: "Rejected".into(),
            branch_id: req.branch_id,
            intent_id: intent.intent_id,
            base_rev: base_proj.current_rev,
            branch_parent_rev: branch.parent_rev,
            stale: stale || first_conflict_code_str(&diagnostics) == "CONFLICT_STALE_REVISION",
            selected_bundle_ids: req.selected_bundle_ids,
            payload_hash: ph,
            impact_plan: rej_impact,
            diff_report: None,
            preview_diff_report_with_flash_confirmed: None,
            diagnostics,
            warnings: Vec::new(),
            pending_reason: None,
            pending_anchors: Vec::new(),
            pending_flash_ranges: Vec::new(),
        }),
    }
}

pub fn execute_bundle_decision(
    store: &mut Option<ProjectStore>,
    session: &mut Session,
    sidecar: &mut ReviewSidecarFile,
    store_dir: Option<&Path>,
    cache: &mut PreviewProjectCache,
    req: BundleDecisionRequest,
) -> Result<(), String> {
    session
        .set_bundle_decision(&req.branch_id, &req.bundle_id, req.decision)
        .map_err(|e| format!("set_bundle_decision: {e}"))?;

    if let Some(updated_branch) = session.candidate_store().get(&req.branch_id).cloned() {
        register_branch_persisted(store, session, updated_branch.clone())?;
        let sel = sidecar
            .draft_selections
            .entry(req.branch_id.clone())
            .or_insert_with(|| {
                updated_branch
                    .bundles
                    .iter()
                    .filter(|b| b.decision != Decision::Reject)
                    .map(|b| b.bundle_id.clone())
                    .collect()
            });
        match req.decision {
            Decision::Accept => {
                if !sel.contains(&req.bundle_id) {
                    sel.push(req.bundle_id);
                }
            }
            Decision::Reject => {
                sel.retain(|id| id != &req.bundle_id);
            }
            Decision::Undecided => {}
        }
    }
    cache.invalidate();
    sidecar.save_atomic(store_dir)?;
    Ok(())
}

pub fn execute_reject_branch(
    store: &mut Option<ProjectStore>,
    session: &mut Session,
    sidecar: &mut ReviewSidecarFile,
    store_dir: Option<&Path>,
    cache: &mut PreviewProjectCache,
    req: RejectBranchRequest,
) -> Result<(), String> {
    let mut branch = session
        .candidate_store()
        .get(&req.branch_id)
        .cloned()
        .ok_or_else(|| format!("unknown candidate branch {}", req.branch_id))?;
    let rev = session.project().current_rev;
    let reason = req
        .reason
        .unwrap_or_else(|| "GUI_HUMAN_EXPLICIT_REJECT".to_string());
    branch.status = BranchStatus::Rejected;
    for b in &mut branch.bundles {
        b.decision = Decision::Reject;
        branch.rejection_log.push(RejectionEntry {
            bundle_id: b.bundle_id.clone(),
            rejected_at_rev: rev,
            reason: reason.clone(),
        });
    }
    register_branch_persisted(store, session, branch)?;
    sidecar.draft_selections.insert(req.branch_id.clone(), Vec::new());
    if session.view_state().preview_branch_id.as_deref() == Some(req.branch_id.as_str()) {
        let _ = session.apply_view_intent(SessionViewIntent::SelectPreviewBranch(None));
    }
    cache.invalidate();
    sidecar.save_atomic(store_dir)?;
    Ok(())
}

pub fn execute_apply_review(
    store: &mut Option<ProjectStore>,
    session: &mut Session,
    sidecar: &mut ReviewSidecarFile,
    store_dir: Option<&Path>,
    cache: &mut PreviewProjectCache,
    req: ApplyReviewRequest,
) -> Result<(CommandOutcome, Id), String> {
    let mut branch = session
        .candidate_store()
        .get(&req.branch_id)
        .cloned()
        .ok_or_else(|| format!("unknown candidate branch {}", req.branch_id))?;
    let intent = resolve_or_synthesize_intent(sidecar, session.project(), &branch);

    let selected_set: BTreeSet<&str> = req
        .selected_bundle_ids
        .iter()
        .map(|s| s.as_str())
        .collect();
    if req.mark_unselected_rejected {
        for b in &mut branch.bundles {
            if selected_set.contains(b.bundle_id.as_str()) {
                b.decision = Decision::Accept;
            } else if b.decision == Decision::Undecided {
                b.decision = Decision::Reject;
            }
        }
        register_branch_persisted(store, session, branch.clone())?;
    }

    let computed_ph = payload_hash(
        &branch,
        &req.selected_bundle_ids,
        &req.explicit_flash_confirm_ranges,
    )
    .map_err(|e| format!("payload_hash: {e}"))?;
    let ph = req.payload_hash.unwrap_or(computed_ph);

    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let request_id = req
        .request_id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("gui_apply_{}_{}", session.project().current_rev, ts));
    let idempotency_key = req
        .idempotency_key
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            format!(
                "gui_idem_{}_{}_{}",
                session.project().current_rev,
                branch.branch_id,
                &ph.chars().take(18).collect::<String>()
            )
        });

    let apply_req = ApplyRequest {
        request_id,
        idempotency_key,
        project_id: session.project().project_id.clone(),
        intent_id: intent.intent_id.clone(),
        base_rev: session.project().current_rev,
        branch_id: branch.branch_id.clone(),
        selected_bundle_ids: req.selected_bundle_ids.clone(),
        explicit_flash_confirm_ranges: req.explicit_flash_confirm_ranges.clone(),
        payload_hash: ph,
        // Always GUI human approval from desktop server (never bypasses approval gate).
        approval_source: ApprovalSource::GuiHuman,
    };

    let outcome = if let Some(st) = store.as_mut() {
        st.commit_apply(session, &intent, &branch, &apply_req, true)
            .map_err(|e| format!("commit_apply: {e}"))?
    } else {
        session
            .apply_bundles(&intent, &branch, &apply_req)
            .map_err(|e| format!("apply_bundles: {e}"))?
    };

    if matches!(outcome, CommandOutcome::Committed { .. }) {
        sidecar
            .draft_selections
            .insert(req.branch_id.clone(), req.selected_bundle_ids);
        let _ = session.apply_view_intent(SessionViewIntent::SelectPreviewBranch(None));
        cache.invalidate();
        sidecar.save_atomic(store_dir)?;
    }

    Ok((outcome, intent.intent_id))
}

pub fn execute_recompare(
    store: &mut Option<ProjectStore>,
    session: &mut Session,
    sidecar: &mut ReviewSidecarFile,
    store_dir: Option<&Path>,
    cache: &mut PreviewProjectCache,
    req: RecompareRequest,
) -> Result<SolverSummaryDto, String> {
    let cur_rev = session.project().current_rev;
    let to_mark_stale: Vec<CandidateBranch> = session
        .candidate_store()
        .values()
        .filter(|b| {
            b.intent_id != "u07_fixed_ab"
                && (req
                    .stale_branch_id
                    .as_deref()
                    .is_some_and(|id| id == b.branch_id)
                    || b.parent_rev != cur_rev)
        })
        .cloned()
        .collect();

    for mut b in to_mark_stale {
        if b.status != BranchStatus::Stale {
            b.status = BranchStatus::Stale;
            register_branch_persisted(store, session, b)?;
        }
    }

    let intent = if let Some(mut it) = req.intent {
        it.base_rev = cur_rev;
        Some(it)
    } else if let Some(ref sb_id) = req.stale_branch_id
        && let Some(old_br) = session.candidate_store().get(sb_id)
    {
        let mut old_intent = resolve_or_synthesize_intent(sidecar, session.project(), old_br);
        old_intent.intent_id = format!("{}_r{}", old_intent.intent_id, cur_rev);
        old_intent.base_rev = cur_rev;
        old_intent.respected_locks = session
            .project()
            .lock_table
            .iter()
            .map(|l| l.lock_id.clone())
            .collect();
        Some(old_intent)
    } else {
        None
    };

    execute_solve_review(
        store,
        session,
        sidecar,
        store_dir,
        cache,
        SolveReviewRequest {
            intent,
            allowed_ranges: req.allowed_ranges,
            prompt_summary: Some(format!("재비교(rev={cur_rev}) 후보 재생성")),
            ruleset_path: req.ruleset_path,
            ruleset_json: req.ruleset_json,
            master_wav_path: req.master_wav_path,
            overrides: None,
            node_budget: req.node_budget,
            beat_sync: false,
            energy_strength: None,
            beat_asset_id: None,
        },
    )
}
