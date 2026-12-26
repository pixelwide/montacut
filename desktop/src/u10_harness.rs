//! Automated verification harness for DEV-U10a (`U10-A01` .. `U10-A08`).
//!
//! Covers:
//! - U10-A01: Read-only Orig/Opt A/Opt B preview + Compositor render + zero base mutation
//! - U10-A02: Partial bundle selection preview_diff, 360f split, SingleSolution Slot B disable, 0 leaks
//! - U10-A03: V0 -> V1 -> V2 partial apply, rejection_log, idempotency, explicit reject, MV-R1b, PRESERVED_BY_SPLIT, 900f spots
//! - U10-A04: StaleRevision rejection + recompare regeneration (no auto-rebase)
//! - U10-A05: Negative counterexamples (DependentBundle, ReviewPending <=3f flash + confirm, LockConflict)
//! - U10-A06: IR-09 6-state invariance + post-close immediate trim + Undo
//! - U10-A07: Separate-process store + sidecar reopen & Undo/Redo V2 -> V1 -> V0 -> V1 -> V2
//! - U10-A08: Real HTP chorus 2nd edit gate (`NOT_RUN` / `MISSING_APPROVED_HTP_COPY` when absent)

use crate::decoder::{CompositorContext, PreviewRenderFlags, ProxyDecoderPool};
use crate::project_host::ProjectHost;
use crate::render_host::sha256_of_file;
use crate::review_host::{
    ApplyReviewRequest, BundleDecisionRequest, PreviewDiffRequest, PreviewProjectCache,
    RecompareRequest, RejectBranchRequest, ReviewSidecarFile, SolveReviewRequest,
    U10HumanCheckItemDto, default_u10_human_checks, execute_apply_review,
    execute_bundle_decision, execute_load_pack, execute_preview_diff, execute_recompare,
    execute_reject_branch, execute_solve_review, LoadPackRequest, resolve_preview_project,
    unlocked_video_ranges_for_project,
};
use crate::u08_harness::{
    NegativeCaseResult, ReopenUndoRedoResult, assemble_htp_chorus_v0_project,
    verify_reopen_store_sequence,
};
use montacut_core::FourStateHashes;
use montacut_core::command::{
    ClipEdge, CommandOutcome, KeyboardIntent, ManualCommand, SessionViewIntent,
};
use montacut_core::diff::check_preserved_by_split;
use montacut_core::session::Session;
use montacut_core::store::ProjectStore;
use montacut_ir::canon::{payload_hash, state_hash};
use montacut_ir::framemap::{frame_map_hash, video_source_frame};
use montacut_ir::model::{
    ApplyRequest, ApprovalSource, AutoLock, BranchStatus, CandidateBranch, ConflictCode,
    Decision, Dependency, DependencyKind, EditIntent, EditOp, LockCode, LockStrength, LockType,
    MontageRuleset, OpType, Project, ReviewBundle, Track, TrackKind,
};
use montacut_ir::time::{RationalTime, Speed, TimeRange};
use montacut_media::probe::{IngestManifest, ingest_manifest};
use montacut_solver::SolverOutcomeKind;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct U10CaseResult {
    pub case_id: String,
    pub ok: bool,
    pub status: String, // PASS | FAIL | NOT_RUN
    pub reason: Option<String>,
    pub detail: String,
    pub metrics: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct U10ReopenReport {
    pub ok: bool,
    pub store_reopen: ReopenUndoRedoResult,
    pub sidecar_present: bool,
    pub sidecar_intent_count: usize,
    pub sidecar_solver_count: usize,
    pub sidecar_schema_version: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct U10ReviewE2eReport {
    pub ok: bool,
    pub out_dir: String,
    pub cases: Vec<U10CaseResult>,
    pub v0_hashes: FourStateHashes,
    pub v1_hashes: FourStateHashes,
    pub v2_hashes: FourStateHashes,
    pub reopen_check: U10ReopenReport,
    pub negative_cases: Vec<NegativeCaseResult>,
    pub human_checks: Vec<U10HumanCheckItemDto>,
}

/// Builds the persisted U10 human-check package JSON while enforcing `PENDING_HUMAN_CHECK`
/// so automated harnesses never fabricate `PASS`.
pub fn build_u10_human_check_template(
    machine_tag: &str,
    items: &[U10HumanCheckItemDto],
    notes: Option<&str>,
) -> Value {
    let ts_unix = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let base = if items.is_empty() {
        default_u10_human_checks()
    } else {
        items.to_vec()
    };
    let sanitized: Vec<U10HumanCheckItemDto> = base
        .into_iter()
        .map(|it| U10HumanCheckItemDto {
            id: it.id,
            title: it.title,
            status: "PENDING_HUMAN_CHECK".to_string(),
        })
        .collect();
    json!({
        "schema_version": "montacut-u10-human-check/1.0",
        "generated_at_unix": ts_unix,
        "machine_tag": machine_tag,
        "overall_status": "PENDING_HUMAN_CHECK",
        "notes": notes.unwrap_or(""),
        "items": sanitized,
    })
}

fn resolve_exchange_fixture(rel: &str) -> Result<PathBuf, String> {
    let direct = Path::new("fixtures/synthetic/exchange").join(rel);
    if direct.exists() {
        return Ok(direct);
    }
    let parent = Path::new("../fixtures/synthetic/exchange").join(rel);
    if parent.exists() {
        return Ok(parent);
    }
    let manifest_rel = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../fixtures/synthetic/exchange")
        .join(rel);
    if manifest_rel.exists() {
        return Ok(manifest_rel);
    }
    Err(format!("cannot locate fixture fixtures/synthetic/exchange/{rel}"))
}

fn load_fixture_project(rel: &str) -> Result<Project, String> {
    let path = resolve_exchange_fixture(rel)?;
    let raw = fs::read(&path).map_err(|e| format!("read {}: {e}", path.display()))?;
    serde_json::from_slice(&raw).map_err(|e| format!("parse {}: {e}", path.display()))
}

fn load_fixture_value(rel: &str) -> Result<Value, String> {
    let path = resolve_exchange_fixture(rel)?;
    let raw = fs::read(&path).map_err(|e| format!("read {}: {e}", path.display()))?;
    serde_json::from_slice(&raw).map_err(|e| format!("parse {}: {e}", path.display()))
}

fn load_fixture_ruleset() -> Result<MontageRuleset, String> {
    let path = resolve_exchange_fixture("ruleset.json")?;
    let raw = fs::read(&path).map_err(|e| format!("read {}: {e}", path.display()))?;
    serde_json::from_slice(&raw).map_err(|e| format!("parse {}: {e}", path.display()))
}

fn t30(n: i64) -> RationalTime {
    RationalTime::new(n, 30, 1)
}

fn r30(a: i64, b: i64) -> TimeRange {
    TimeRange {
        start: t30(a),
        end: t30(b),
    }
}

/// Normalizes ONLY canonical `AutoLock.reason` strings on golden fixtures to match
/// `apply.rs`'s `format!("auto_lock:{}:{}", intent.case_id, b.bundle_id)` format
/// (matching `mv_normal_flow.rs` lock/CPS comparison semantics).
fn canonicalize_fixture_autolocks(
    gold: &Project,
    updates: &[(&str, &str)],
) -> Result<Project, String> {
    let mut normalized = gold.clone();
    for &(lock_id, canonical_reason) in updates {
        let entry = normalized
            .lock_table
            .iter_mut()
            .find(|l| l.lock_id == lock_id)
            .ok_or_else(|| format!("fixture missing expected AutoLock {lock_id}"))?;
        entry.reason = canonical_reason.to_string();
    }
    Ok(normalized)
}

/// Adds an unlocked `VideoOverlay` (`trk_v2`) clip cloned from `clp_conn_B` (matching
/// `u07_harness::with_overlay_track`) so non-ripple `NudgeTrimEdge` keeps `VideoPrimary` gapless.
fn with_overlay_track_for_u10(base: &Project) -> Result<Project, String> {
    let mut p = base.clone();
    let next_order = p
        .timeline
        .tracks
        .iter()
        .map(|t| t.order)
        .max()
        .unwrap_or(0)
        + 1;
    p.timeline.tracks.push(Track {
        track_id: "trk_v2".into(),
        kind: TrackKind::VideoOverlay,
        order: next_order,
        magnetic_mode: false,
        muted: false,
        solo: false,
        export_enabled: true,
    });
    let mut ovl_b = p
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_conn_B")
        .cloned()
        .ok_or_else(|| "fixture missing clp_conn_B".to_string())?;
    ovl_b.clip_id = "clp_ovl_B".into();
    ovl_b.track_id = "trk_v2".into();
    ovl_b.src_range = r30(10, 70);
    ovl_b.tl_range = r30(60, 120);
    ovl_b.audio_link.muted = true;
    ovl_b.sync_parent.parent_clip_id = None;
    p.timeline.clips.push(ovl_b);
    Ok(p)
}

/// Builds an MV-R2 candidate pack targeting unlocked [840, 900) on `mv_v1`.
fn build_mv_r2_pack(project: &Project) -> (EditIntent, CandidateBranch) {
    let intent = EditIntent {
        intent_id: "int_mv_r2".into(),
        case_id: "MV-R2".into(),
        base_rev: project.current_rev,
        target_tracks: vec!["trk_v1".into()],
        allowed_ranges: vec![r30(840, 900)],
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
        prompt_summary: "[840,900) L[5,65) 단일 클립 병합 교체".into(),
        ruleset_version: "mv-chorus-rule/0.2".into(),
        requested_by: "human".into(),
    };
    let branch = CandidateBranch {
        branch_id: "br_r2_L".into(),
        intent_id: intent.intent_id.clone(),
        parent_rev: project.current_rev,
        hypothesis_label: "L[5,65) 끝 두 박 단일 클립".into(),
        status: BranchStatus::Ready,
        available_for_redo: false,
        bundles: vec![ReviewBundle {
            bundle_id: "bnd_r2_end".into(),
            tl_range: r30(840, 900),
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
                    reason: "870 경계 제거를 위한 G 제거".into(),
                },
                EditOp {
                    op_id: "op_r2_rep_e".into(),
                    op_type: OpType::ReplaceClip,
                    target_clip_id: "clp_end_E".into(),
                    split_time: None,
                    resulting_clip_ids: vec![],
                    new_clip_id: Some("clp_end_L".into()),
                    new_asset_id: Some("ast_end_L".into()),
                    new_src_range: Some(r30(5, 65)),
                    new_speed: Some(Speed::ONE),
                    new_audio_muted: Some(true),
                    reason: "L[5,65) 단일 60f 교체".into(),
                },
            ],
            auto_locks_on_accept: vec![AutoLock {
                lock_id: "lck_end_L".into(),
                lock_code: LockCode::L03,
                lock_type: LockType::VisualSelection,
                strength: LockStrength::AiGuard,
                tl_range: r30(840, 900),
                guard_adjacent_transition: true,
                guard_audio_overlap: true,
                guard_speed_ramp: true,
            }],
            dependencies: vec![],
            decision: Decision::Accept,
        }],
        rejection_log: vec![],
    };
    (intent, branch)
}

fn check_mv_spot(proj: &Project, frame: i64, expected_asset: &str, expected_src: i64) -> bool {
    matches!(
        video_source_frame(proj, "trk_v1", frame),
        Ok(Some((asset, sf))) if asset == expected_asset && sf == expected_src
    )
}

fn clip_boundaries(proj: &Project, track_id: &str) -> Vec<i64> {
    let mut pts = Vec::new();
    for c in proj.timeline.clips.iter().filter(|c| c.track_id == track_id) {
        pts.push(c.tl_range.start.num);
        pts.push(c.tl_range.end.num);
    }
    pts.sort_unstable();
    pts.dedup();
    pts
}

/// Separate-process U10 reopen check (`--verify-reopen-u10 <store_dir> <report_json>`).
pub fn verify_reopen_u10_sequence(
    store_dir: &Path,
    subprocess_used: bool,
) -> Result<U10ReopenReport, String> {
    let store_reopen = verify_reopen_store_sequence(store_dir, subprocess_used)?;
    let sidecar_path = store_dir.join("review_intents.json");
    let sidecar_present = sidecar_path.exists();
    let sidecar = ReviewSidecarFile::load_from_store_dir(Some(store_dir));
    let v1_gold = load_fixture_project("mv_v1.project.json")?;
    let v2_gold = load_fixture_project("mv_v2.project.json")?;
    let v0_gold = load_fixture_project("mv_v0.project.json")?;
    let v1_expected = canonicalize_fixture_autolocks(
        &v1_gold,
        &[("lck_dance_A_front", "auto_lock:MV-R1:bnd_r1_front")],
    )?;
    let v2_expected = canonicalize_fixture_autolocks(
        &v2_gold,
        &[
            ("lck_dance_A_front", "auto_lock:MV-R1:bnd_r1_front"),
            ("lck_end_L", "auto_lock:MV-R2:bnd_r2_end"),
        ],
    )?;

    let hashes_match_fixtures = store_reopen.v2_open.state_hash == state_hash(&v2_expected).map_err(|e| e.to_string())?
        && store_reopen.v2_open.frame_map_hash == frame_map_hash(&v2_gold).map_err(|e| e.to_string())?
        && store_reopen.v1_after_undo.state_hash == state_hash(&v1_expected).map_err(|e| e.to_string())?
        && store_reopen.v1_after_undo.frame_map_hash == frame_map_hash(&v1_gold).map_err(|e| e.to_string())?
        && store_reopen.v0_after_undo.state_hash == state_hash(&v0_gold).map_err(|e| e.to_string())?
        && store_reopen.v2_after_redo.state_hash == state_hash(&v2_expected).map_err(|e| e.to_string())?
        && store_reopen.v2_after_redo.frame_map_hash == frame_map_hash(&v2_gold).map_err(|e| e.to_string())?;

    let ok = store_reopen.ok
        && sidecar_present
        && !sidecar.intents.is_empty()
        && hashes_match_fixtures;

    Ok(U10ReopenReport {
        ok,
        store_reopen,
        sidecar_present,
        sidecar_intent_count: sidecar.intents.len(),
        sidecar_solver_count: sidecar.solver_results.len(),
        sidecar_schema_version: sidecar.schema_version,
    })
}

fn spawn_u10_reopen_subprocess(
    desktop_bin: &Path,
    store_dir: &Path,
    report_path: &Path,
) -> Result<U10ReopenReport, String> {
    let out = Command::new(desktop_bin)
        .arg("--verify-reopen-u10")
        .arg(store_dir)
        .arg(report_path)
        .output()
        .map_err(|e| format!("spawn --verify-reopen-u10: {e}"))?;
    if !out.status.success() {
        return Err(format!(
            "--verify-reopen-u10 exited {:?}: {}",
            out.status.code(),
            String::from_utf8_lossy(&out.stderr)
        ));
    }
    let bytes = fs::read(report_path).map_err(|e| format!("read reopen report: {e}"))?;
    serde_json::from_slice(&bytes).map_err(|e| format!("parse reopen report: {e}"))
}

/// Optional synthetic color proxy builder using ffmpeg for real pixel A/B verification in headless E2E.
fn build_synthetic_color_compositor(
    v0: &Project,
    work_root: &Path,
) -> CompositorContext {
    let proxy_dir = work_root.join("u10_proxies");
    let _ = fs::create_dir_all(&proxy_dir);
    let colors = [
        ("ast_intro_I", "0x204080"),
        ("ast_expr_F", "0x208040"),
        ("ast_dance_D", "0xd03030"),
        ("ast_dance_A", "0x3080f0"),
        ("ast_conn_B", "0x806020"),
        ("ast_vocal_S", "0x703090"),
        ("ast_end_E", "0x407070"),
        ("ast_end_G", "0x506060"),
        ("ast_end_L", "0xe0a020"),
    ];
    let mut created = 0usize;
    for (aid, color) in colors {
        if let Some(asset) = v0.assets.iter().find(|a| a.asset_id == aid) {
            let out_mp4 = proxy_dir.join(&asset.rel_path);
            if let Some(parent) = out_mp4.parent() {
                let _ = fs::create_dir_all(parent);
            }
            if !out_mp4.exists() {
                let frames = asset.duration.num.max(30);
                let dur_secs = (frames as f64 / 30.0).max(1.0);
                let status = Command::new("ffmpeg")
                    .args([
                        "-y",
                        "-f",
                        "lavfi",
                        "-i",
                        &format!("color=c={color}:s=320x180:r=30:d={dur_secs:.2}"),
                        "-pix_fmt",
                        "yuv420p",
                        "-c:v",
                        "libx264",
                        "-f",
                        "mp4",
                        "-t",
                        &format!("{dur_secs:.2}"),
                    ])
                    .arg(&out_mp4)
                    .output();
                if matches!(status, Ok(o) if o.status.success()) {
                    created += 1;
                }
            } else {
                created += 1;
            }
        }
    }
    let pool = Arc::new(ProxyDecoderPool::empty(false));
    if created > 0 {
        pool.register_project_assets_with_roots(v0, Some(&proxy_dir), &[proxy_dir.clone()]);
    }
    CompositorContext::from_decoders(pool)
}

fn max_rgba_diff(a: &[u8], b: &[u8]) -> u8 {
    if a.len() != b.len() {
        return 255;
    }
    a.iter()
        .zip(b.iter())
        .map(|(&x, &y)| x.abs_diff(y))
        .max()
        .unwrap_or(0)
}

/// Runs the complete U10a automated suite (`U10-A01` .. `U10-A08`).
pub fn run_u10_review_e2e(
    work_root: &Path,
    _cache_dir: &Path,
    out_dir: &Path,
    desktop_bin: Option<&Path>,
    u10_htp_copy: Option<&Path>,
) -> Result<U10ReviewE2eReport, String> {
    fs::create_dir_all(work_root).map_err(|e| e.to_string())?;
    fs::create_dir_all(out_dir).map_err(|e| e.to_string())?;

    let v0 = load_fixture_project("mv_v0.project.json")?;
    let v1_gold = load_fixture_project("mv_v1.project.json")?;
    let v2_gold = load_fixture_project("mv_v2.project.json")?;
    let ruleset = load_fixture_ruleset()?;
    let mv_hist_val = load_fixture_value("mv_history.json")?;

    let v1_expected = canonicalize_fixture_autolocks(
        &v1_gold,
        &[("lck_dance_A_front", "auto_lock:MV-R1:bnd_r1_front")],
    )?;
    let v2_expected = canonicalize_fixture_autolocks(
        &v2_gold,
        &[
            ("lck_dance_A_front", "auto_lock:MV-R1:bnd_r1_front"),
            ("lck_end_L", "auto_lock:MV-R2:bnd_r2_end"),
        ],
    )?;
    let v1_gold_state_hash = state_hash(&v1_expected).map_err(|e| e.to_string())?;
    let v1_gold_fm_hash = frame_map_hash(&v1_gold).map_err(|e| e.to_string())?;
    let v2_gold_state_hash = state_hash(&v2_expected).map_err(|e| e.to_string())?;
    let v2_gold_fm_hash = frame_map_hash(&v2_gold).map_err(|e| e.to_string())?;

    let compositor = if desktop_bin.is_some() {
        build_synthetic_color_compositor(&v0, work_root)
    } else {
        CompositorContext::empty(false)
    };
    let has_proxies = compositor.decoders.proxy_id_for_source("ast_dance_D").is_some()
        && compositor.decoders.proxy_id_for_source("ast_dance_A").is_some();

    let mut cases: Vec<U10CaseResult> = Vec::new();
    let mut negative_cases: Vec<NegativeCaseResult> = Vec::new();

    // ------------------------------------------------------------------
    // U10-A01: Read-only A/B solver preview + 24 rapid toggles + 0 mutation
    // ------------------------------------------------------------------
    let mut a01_ok = false;
    let mut a01_detail = String::new();
    let mut a01_metrics = json!({});
    {
        let a01_store = out_dir.join("u10_a01_store");
        if a01_store.exists() {
            let _ = fs::remove_dir_all(&a01_store);
        }
        let (store, session, _) =
            ProjectStore::init_handle(&a01_store, &Session::new(v0.clone()))
                .map(|(st, _)| (st, Session::new(v0.clone()), ()))
                .map_err(|e| format!("a01 init_handle: {e}"))?;
        let last_saved_view = session.view_state().clone();
        let mut host = ProjectHost {
            session,
            store: Some(store),
            store_dir: Some(a01_store),
            media_root: None,
            project_root: None,
            open_report: None,
            last_saved_rev: 0,
            last_saved_view,
            review_sidecar: ReviewSidecarFile::default(),
            workflow_sidecar: crate::workflow_host::WorkflowState::default(),
            wedding_sidecar: crate::wedding_host::WeddingState::default(),
            title_plate: crate::title_plate_host::TitlePlateState::default(),
            preview_cache: PreviewProjectCache::default(),
        };
        let initial_hashes = host.session.four_state_hashes().map_err(|e| e.to_string())?;
        let summary = execute_solve_review(
            &mut host.store,
            &mut host.session,
            &mut host.review_sidecar,
            host.store_dir.as_deref(),
            &mut host.preview_cache,
            SolveReviewRequest {
                allowed_ranges: Some(vec![r30(300, 420)]),
                ruleset_json: Some(ruleset.clone()),
                prompt_summary: Some("[300,420) 2개 후보 Read-Only A/B 비교".into()),
                ..Default::default()
            },
        )?;
        let slots = host.preview_branch_slots();
        let slot2_id = slots.get(1).and_then(|s| s.branch_id.clone());
        let slot3_id = slots.get(2).and_then(|s| s.branch_id.clone());
        let no_u07_shadow = slot2_id.as_deref().is_some_and(|id| !id.starts_with("ab_readonly_"))
            && slot3_id.as_deref().is_some_and(|id| !id.starts_with("ab_readonly_"));

        let mut base_diffs_330 = 0usize;
        let mut outside_diffs = 0usize;
        let mut toggles_ok = 0usize;

        let base_100 = compositor.render_timeline_frame(&v0, 100, PreviewRenderFlags::default()).ok();
        let base_330 = compositor.render_timeline_frame(&v0, 330, PreviewRenderFlags::default()).ok();
        let base_600 = compositor.render_timeline_frame(&v0, 600, PreviewRenderFlags::default()).ok();

        let sequence_ids = [None, slot2_id.clone(), slot3_id.clone()];
        for idx in 0..24usize {
            let target = sequence_ids[idx % 3].clone();
            host.apply_view_intent(SessionViewIntent::SelectPreviewBranch(target.clone()))?;
            let resolved = host.resolved_preview(None, None);
            if target.is_some() {
                if resolved.simulated {
                    let s330 = video_source_frame(&resolved.project, "trk_v1", 330).ok().flatten();
                    let b330 = video_source_frame(&v0, "trk_v1", 330).ok().flatten();
                    let s100 = video_source_frame(&resolved.project, "trk_v1", 100).ok().flatten();
                    let b100 = video_source_frame(&v0, "trk_v1", 100).ok().flatten();
                    if s330 != b330 {
                        base_diffs_330 += 1;
                    }
                    if s100 != b100 {
                        outside_diffs += 1;
                    }
                    if has_proxies
                        && let (Some((r330, _, _)), Some((ref330, _, _)), Some((r100, _, _)), Some((ref100, _, _)), Some((r600, _, _)), Some((ref600, _, _))) = (
                            compositor.render_timeline_frame(&resolved.project, 330, PreviewRenderFlags::default()).ok(),
                            base_330.as_ref(),
                            compositor.render_timeline_frame(&resolved.project, 100, PreviewRenderFlags::default()).ok(),
                            base_100.as_ref(),
                            compositor.render_timeline_frame(&resolved.project, 600, PreviewRenderFlags::default()).ok(),
                            base_600.as_ref(),
                        )
                    {
                        if max_rgba_diff(&r100.data, &ref100.data) > 0 || max_rgba_diff(&r600.data, &ref600.data) > 0 {
                            outside_diffs += 1;
                        }
                        if max_rgba_diff(&r330.data, &ref330.data) > 0 {
                            toggles_ok += 1;
                        }
                    } else if s330 != b330 {
                        toggles_ok += 1;
                    }
                }
            } else if !resolved.simulated {
                toggles_ok += 1;
            }
        }
        let after_hashes = host.session.four_state_hashes().map_err(|e| e.to_string())?;
        let zero_mutation = after_hashes == initial_hashes
            && host.session.project().current_rev == 0
            && host.session.project().audit_seq == 0;
        a01_ok = matches!(summary.outcome, SolverOutcomeKind::Feasible | SolverOutcomeKind::SingleSolution)
            && no_u07_shadow
            && base_diffs_330 > 0
            && outside_diffs == 0
            && zero_mutation
            && toggles_ok >= 16;
        a01_detail = format!(
            "outcome={:?}, slot2={:?}, slot3={:?}, no_shadow={}, toggles_ok={}, outside_diffs={}, zero_mut={}",
            summary.outcome, slot2_id, slot3_id, no_u07_shadow, toggles_ok, outside_diffs, zero_mutation
        );
        a01_metrics = json!({
            "outcome": summary.outcome,
            "branches": summary.branch_ids.len(),
            "slot2": slot2_id,
            "slot3": slot3_id,
            "no_u07_shadow": no_u07_shadow,
            "toggles_ok": toggles_ok,
            "outside_diffs": outside_diffs,
            "proxies_rendered": has_proxies,
        });
    }
    cases.push(U10CaseResult {
        case_id: "U10-A01".into(),
        ok: a01_ok,
        status: if a01_ok { "PASS" } else { "FAIL" }.into(),
        reason: None,
        detail: a01_detail,
        metrics: a01_metrics,
    });

    // ------------------------------------------------------------------
    // U10-A02 + U10-A03 + U10-A07: mv_history normalized -> V1 -> MV-R1b -> V2 -> Reopen
    // ------------------------------------------------------------------
    let store_dir = out_dir.join("u10_main_store");
    if store_dir.exists() {
        let _ = fs::remove_dir_all(&store_dir);
    }
    let init_sess = Session::new(v0.clone());
    let (store, _meta) = ProjectStore::init_handle(&store_dir, &init_sess)
        .map_err(|e| format!("main init_handle: {e}"))?;
    let last_saved_view = init_sess.view_state().clone();
    let mut main_host = ProjectHost {
        session: init_sess,
        store: Some(store),
        store_dir: Some(store_dir.clone()),
        media_root: None,
        project_root: None,
        open_report: None,
        last_saved_rev: 0,
        last_saved_view,
        review_sidecar: ReviewSidecarFile::default(),
        workflow_sidecar: crate::workflow_host::WorkflowState::default(),
        wedding_sidecar: crate::wedding_host::WeddingState::default(),
        title_plate: crate::title_plate_host::TitlePlateState::default(),
        preview_cache: PreviewProjectCache::default(),
    };
    let v0_hashes = main_host.session.four_state_hashes().map_err(|e| e.to_string())?;

    execute_load_pack(
        &mut main_host.store,
        &mut main_host.session,
        &mut main_host.review_sidecar,
        main_host.store_dir.as_deref(),
        &mut main_host.preview_cache,
        LoadPackRequest {
            pack_json: Some(mv_hist_val),
            path: None,
            normalize_initial: true,
        },
    )?;

    // Check SingleSolution Slot B disable on 1-branch pack
    let pack_slots = main_host.preview_branch_slots();
    let single_slot_disabled = pack_slots
        .get(2)
        .is_some_and(|s| s.branch_id.is_none() && s.status == "disabled_single_solution");

    // U10-A02: preview_diff for bnd_r1_front only
    let preview_a02 = execute_preview_diff(
        &main_host.session,
        &mut main_host.review_sidecar,
        main_host.store_dir.as_deref(),
        PreviewDiffRequest {
            branch_id: "br_r1_A".into(),
            selected_bundle_ids: vec!["bnd_r1_front".into()],
            explicit_flash_confirm_ranges: vec![],
        },
    )?;
    let diff_ok = preview_a02.outcome_kind == "Ready"
        && preview_a02.diff_report.as_ref().is_some_and(|d| {
            d.invariants_check.outside_allowed_range_frame_diffs == 0
                && d.invariants_check.all_tracks_outside_allowed_hash_equal
                && d.invariants_check.gap_frames_introduced == 0
                && d.invariants_check.overlap_frames_introduced == 0
                && d.invariants_check.freeze_pad_frames_introduced == 0
                && d.invariants_check.unapproved_speed_changes == 0
                && d.invariants_check.embedded_video_audio_unmuted == 0
                && d.invariants_check.guide_audio_export_leaks == 0
        });
    let a02_ok = diff_ok && single_slot_disabled && !preview_a02.stale;
    cases.push(U10CaseResult {
        case_id: "U10-A02".into(),
        ok: a02_ok,
        status: if a02_ok { "PASS" } else { "FAIL" }.into(),
        reason: None,
        detail: format!(
            "outcome={}, diff_ok={}, single_slot_b_disabled={}, payload_hash={}",
            preview_a02.outcome_kind, diff_ok, single_slot_disabled, preview_a02.payload_hash
        ),
        metrics: json!({
            "outside_allowed_range_frame_diffs": preview_a02.diff_report.as_ref().map(|d| d.invariants_check.outside_allowed_range_frame_diffs),
            "single_slot_disabled": single_slot_disabled,
        }),
    });

    // U10-A03.1: Explicit reject on clone leaves state_hash unchanged & records rejection_log
    let reject_unchanged = {
        let mut rej_sess = main_host.session.clone();
        let mut rej_store = None;
        let mut rej_sidecar = main_host.review_sidecar.clone();
        let mut rej_cache = PreviewProjectCache::default();
        let h0 = rej_sess.state_hash().map_err(|e| e.to_string())?;
        execute_reject_branch(
            &mut rej_store,
            &mut rej_sess,
            &mut rej_sidecar,
            None,
            &mut rej_cache,
            RejectBranchRequest {
                branch_id: "br_r1_A".into(),
                reason: Some("U10_EXPLICIT_REJECT_CHECK".into()),
            },
        )?;
        let h1 = rej_sess.state_hash().map_err(|e| e.to_string())?;
        let br = rej_sess.candidate_store().get("br_r1_A").unwrap();
        h0 == h1 && br.status == BranchStatus::Rejected && br.rejection_log.len() == 2
    };

    // U10-A03.2: Partial Apply V0 -> V1 (`bnd_r1_front`) + Idempotency + Undo/Redo + MV-R1b
    execute_bundle_decision(
        &mut main_host.store,
        &mut main_host.session,
        &mut main_host.review_sidecar,
        main_host.store_dir.as_deref(),
        &mut main_host.preview_cache,
        BundleDecisionRequest {
            branch_id: "br_r1_A".into(),
            bundle_id: "bnd_r1_back".into(),
            decision: Decision::Reject,
        },
    )?;
    execute_bundle_decision(
        &mut main_host.store,
        &mut main_host.session,
        &mut main_host.review_sidecar,
        main_host.store_dir.as_deref(),
        &mut main_host.preview_cache,
        BundleDecisionRequest {
            branch_id: "br_r1_A".into(),
            bundle_id: "bnd_r1_front".into(),
            decision: Decision::Accept,
        },
    )?;
    let (v1_out, _) = execute_apply_review(
        &mut main_host.store,
        &mut main_host.session,
        &mut main_host.review_sidecar,
        main_host.store_dir.as_deref(),
        &mut main_host.preview_cache,
        ApplyReviewRequest {
            branch_id: "br_r1_A".into(),
            selected_bundle_ids: vec!["bnd_r1_front".into()],
            explicit_flash_confirm_ranges: vec![],
            payload_hash: None,
            idempotency_key: Some("u10_mv_r1_idem_01".into()),
            request_id: Some("u10_mv_r1_req_01".into()),
            mark_unselected_rejected: false,
        },
    )?;
    let v1_committed = matches!(v1_out, CommandOutcome::Committed { .. });
    let v1_hashes = main_host.session.four_state_hashes().map_err(|e| e.to_string())?;
    let v1_lock_ok = main_host
        .session
        .project()
        .lock_table
        .iter()
        .find(|l| l.lock_id == "lck_dance_A_front")
        .is_some_and(|l| l.reason == "auto_lock:MV-R1:bnd_r1_front");
    let v1_hash_match = v1_hashes.state_hash == v1_gold_state_hash
        && v1_hashes.frame_map_hash == v1_gold_fm_hash
        && v1_lock_ok;

    // Idempotency replay test (same key + same payload_hash -> no rev bump)
    let br_v1_snap = main_host.session.candidate_store().get("br_r1_A").cloned().unwrap();
    let v1_ph = payload_hash(&br_v1_snap, &["bnd_r1_front".into()], &[]).map_err(|e| e.to_string())?;
    let (idem_out, _) = execute_apply_review(
        &mut main_host.store,
        &mut main_host.session,
        &mut main_host.review_sidecar,
        main_host.store_dir.as_deref(),
        &mut main_host.preview_cache,
        ApplyReviewRequest {
            branch_id: "br_r1_A".into(),
            selected_bundle_ids: vec!["bnd_r1_front".into()],
            explicit_flash_confirm_ranges: vec![],
            payload_hash: Some(v1_ph),
            idempotency_key: Some("u10_mv_r1_idem_01".into()),
            request_id: Some("u10_mv_r1_req_replay".into()),
            mark_unselected_rejected: false,
        },
    )?;
    let idem_ok = matches!(idem_out, CommandOutcome::Committed { rev: 1, .. })
        && main_host.session.project().current_rev == 1;

    // PRESERVED_BY_SPLIT 8 conditions on unaccepted tail clp_dance_D_R
    let split_preserve_ok = check_preserved_by_split(&v0, main_host.session.project(), "clp_dance_D", "clp_dance_D_R")
        .map(|chk| chk.all_preserved())
        .unwrap_or(false);

    // V1 Spot table check
    let v1_spots_ok = check_mv_spot(main_host.session.project(), 359, "ast_dance_A", 79)
        && check_mv_spot(main_host.session.project(), 360, "ast_dance_D", 160)
        && check_mv_spot(main_host.session.project(), 419, "ast_dance_D", 219)
        && clip_boundaries(main_host.session.project(), "trk_v1") == vec![0, 240, 300, 360, 420, 600, 840, 870, 900];

    // Undo(V1 -> V0) + Redo(V0 -> V1)
    let _u = main_host.commit_undo()?;
    let undo_v0_ok = main_host.session.four_state_hashes().map_err(|e| e.to_string())? == v0_hashes
        && !clip_boundaries(main_host.session.project(), "trk_v1").contains(&360);
    let _r = main_host.commit_redo()?;
    let redo_v1_ok = main_host.session.four_state_hashes().map_err(|e| e.to_string())? == v1_hashes;

    // MV-R1b on independent V1 clone (AI_GUARD RollEdit -> Undo)
    let mv_r1b_ok = {
        let mut r1b = Session::new(main_host.session.project().clone());
        let h_before = r1b.state_hash().map_err(|e| e.to_string())?;
        let out = r1b
            .execute_manual(ManualCommand::RollEdit {
                left_clip_id: "clp_dance_A_front".into(),
                right_clip_id: "clp_dance_D_R".into(),
                new_boundary_time: t30(359),
            })
            .map_err(|e| e.to_string())?;
        let roll_ok = matches!(out, CommandOutcome::Committed { .. })
            && check_mv_spot(r1b.project(), 358, "ast_dance_A", 78)
            && check_mv_spot(r1b.project(), 359, "ast_dance_D", 159)
            && r1b
                .project()
                .lock_table
                .iter()
                .find(|l| l.lock_id == "lck_dance_A_front")
                .is_some_and(|l| l.scope.tl_range == r30(300, 359));
        let u = r1b.undo().map_err(|e| e.to_string())?.ok_or("undo r1b")?;
        roll_ok && u.state_hash == h_before
    };

    // MV-R2: V1 -> V2 via execute_load_pack/apply
    let (r2_intent, r2_branch) = build_mv_r2_pack(main_host.session.project());
    main_host
        .review_sidecar
        .intents
        .insert(r2_intent.intent_id.clone(), r2_intent);
    main_host.review_sidecar.active_intent_id = Some("int_mv_r2".into());
    if let Some(ref mut st) = main_host.store {
        st.commit_register_branch(&mut main_host.session, r2_branch, false)
            .map_err(|e| format!("register br_r2_L: {e}"))?;
    }
    main_host.review_sidecar.save_atomic(main_host.store_dir.as_deref())?;

    let (v2_out, _) = execute_apply_review(
        &mut main_host.store,
        &mut main_host.session,
        &mut main_host.review_sidecar,
        main_host.store_dir.as_deref(),
        &mut main_host.preview_cache,
        ApplyReviewRequest {
            branch_id: "br_r2_L".into(),
            selected_bundle_ids: vec!["bnd_r2_end".into()],
            explicit_flash_confirm_ranges: vec![],
            payload_hash: None,
            idempotency_key: Some("u10_mv_r2_idem_01".into()),
            request_id: Some("u10_mv_r2_req_01".into()),
            mark_unselected_rejected: false,
        },
    )?;
    let v2_committed = matches!(v2_out, CommandOutcome::Committed { .. });
    let v2_hashes = main_host.session.four_state_hashes().map_err(|e| e.to_string())?;
    let v2_lock_ok = main_host
        .session
        .project()
        .lock_table
        .iter()
        .find(|l| l.lock_id == "lck_end_L")
        .is_some_and(|l| l.reason == "auto_lock:MV-R2:bnd_r2_end");
    let v2_hash_match = v2_hashes.state_hash == v2_gold_state_hash
        && v2_hashes.frame_map_hash == v2_gold_fm_hash
        && v2_lock_ok;
    let v2_spots_ok = check_mv_spot(main_host.session.project(), 839, "ast_vocal_S", 239)
        && check_mv_spot(main_host.session.project(), 840, "ast_end_L", 5)
        && check_mv_spot(main_host.session.project(), 899, "ast_end_L", 64)
        && clip_boundaries(main_host.session.project(), "trk_v1") == vec![0, 240, 300, 360, 420, 600, 840, 900]
        && !clip_boundaries(main_host.session.project(), "trk_v1").contains(&870);

    let a03_ok = reject_unchanged
        && v1_committed
        && v1_hash_match
        && idem_ok
        && split_preserve_ok
        && v1_spots_ok
        && undo_v0_ok
        && redo_v1_ok
        && mv_r1b_ok
        && v2_committed
        && v2_hash_match
        && v2_spots_ok;
    cases.push(U10CaseResult {
        case_id: "U10-A03".into(),
        ok: a03_ok,
        status: if a03_ok { "PASS" } else { "FAIL" }.into(),
        reason: None,
        detail: format!(
            "rej={}, v1_match={}, idem={}, split_pres={}, v1_spots={}, undo_redo={}/{}, r1b={}, v2_match={}, v2_spots={}",
            reject_unchanged,
            v1_hash_match,
            idem_ok,
            split_preserve_ok,
            v1_spots_ok,
            undo_v0_ok,
            redo_v1_ok,
            mv_r1b_ok,
            v2_hash_match,
            v2_spots_ok
        ),
        metrics: json!({
            "v0_state_hash": v0_hashes.state_hash,
            "v1_state_hash": v1_hashes.state_hash,
            "v2_state_hash": v2_hashes.state_hash,
        }),
    });

    // ------------------------------------------------------------------
    // U10-A04: StaleRevision + Recompare without auto-rebase
    // ------------------------------------------------------------------
    let mut a04_ok = false;
    let mut a04_detail = String::new();
    {
        let mut stale_sess = Session::new(v0.clone());
        let mut stale_store = None;
        let mut stale_sidecar = ReviewSidecarFile::default();
        let mut stale_cache = PreviewProjectCache::default();
        execute_load_pack(
            &mut stale_store,
            &mut stale_sess,
            &mut stale_sidecar,
            None,
            &mut stale_cache,
            LoadPackRequest {
                pack_json: Some(load_fixture_value("mv_history.json")?),
                path: None,
                normalize_initial: true,
            },
        )?;
        // Perform a valid manual split outside br_r1_A's [300,420) range advancing rev 0 -> 1
        // (non-ripple TrimEdge on VideoPrimary creates a gap and is rejected by LockEngine)
        let manual_out = stale_sess
            .execute_manual(ManualCommand::SplitClip {
                clip_id: "clp_conn_B".into(),
                split_time: t30(510),
                left_clip_id: "clp_conn_B_L".into(),
                right_clip_id: "clp_conn_B_R".into(),
            })
            .map_err(|e| e.to_string())?;
        let advanced = matches!(manual_out, CommandOutcome::Committed { rev: 1, .. });
        let h_at_rev1 = stale_sess.state_hash().map_err(|e| e.to_string())?;
        let (stale_apply_out, _) = execute_apply_review(
            &mut stale_store,
            &mut stale_sess,
            &mut stale_sidecar,
            None,
            &mut stale_cache,
            ApplyReviewRequest {
                branch_id: "br_r1_A".into(),
                selected_bundle_ids: vec!["bnd_r1_front".into()],
                explicit_flash_confirm_ranges: vec![],
                payload_hash: None,
                idempotency_key: Some("stale_apply_1".into()),
                request_id: Some("stale_req_1".into()),
                mark_unselected_rejected: false,
            },
        )?;
        let stale_rejected = matches!(
            stale_apply_out,
            CommandOutcome::Rejected { ref diagnostics, .. }
            if diagnostics.iter().any(|d| d.diagnostic.primary_code == ConflictCode::StaleRevision)
        ) && stale_sess.state_hash().map_err(|e| e.to_string())? == h_at_rev1;

        let preview_stale = resolve_preview_project(
            &stale_sess,
            &stale_sidecar,
            &mut stale_cache,
            Some(Some("br_r1_A")),
            None,
        );
        let preview_flagged = preview_stale.stale
            && !preview_stale.simulated
            && preview_stale
                .preview_warning
                .as_deref()
                .is_some_and(|w| w.contains("CONFLICT_STALE_REVISION"));

        let recompare_summary = execute_recompare(
            &mut stale_store,
            &mut stale_sess,
            &mut stale_sidecar,
            None,
            &mut stale_cache,
            RecompareRequest {
                stale_branch_id: Some("br_r1_A".into()),
                allowed_ranges: Some(vec![r30(300, 420)]),
                ruleset_json: Some(ruleset.clone()),
                ..Default::default()
            },
        )?;
        let old_marked_stale = stale_sess
            .candidate_store()
            .get("br_r1_A")
            .is_some_and(|b| b.status == BranchStatus::Stale);
        let new_branch_id = recompare_summary.branch_ids.first().cloned();
        let new_parent_rev_ok = new_branch_id
            .as_deref()
            .and_then(|id| stale_sess.candidate_store().get(id))
            .is_some_and(|b| b.parent_rev == 1 && b.status == BranchStatus::Ready);

        negative_cases.push(NegativeCaseResult {
            case_id: "U10-NEG-STALE".into(),
            ok: stale_rejected,
            expected_code: ConflictCode::StaleRevision.as_str().into(),
            observed_codes: match &stale_apply_out {
                CommandOutcome::Rejected { diagnostics, .. } => diagnostics
                    .iter()
                    .map(|d| d.diagnostic.primary_code.as_str().into())
                    .collect(),
                _ => vec![],
            },
            state_unchanged: stale_sess.state_hash().map_err(|e| e.to_string())? == h_at_rev1,
            detail: "StaleRevision rejected old branch after rev advance".into(),
        });

        a04_ok = advanced && stale_rejected && preview_flagged && old_marked_stale && new_parent_rev_ok;
        a04_detail = format!(
            "adv={}, stale_rej={}, preview_flag={}, old_stale={}, new_rev1={}",
            advanced, stale_rejected, preview_flagged, old_marked_stale, new_parent_rev_ok
        );
    }
    cases.push(U10CaseResult {
        case_id: "U10-A04".into(),
        ok: a04_ok,
        status: if a04_ok { "PASS" } else { "FAIL" }.into(),
        reason: None,
        detail: a04_detail,
        metrics: json!({}),
    });

    // ------------------------------------------------------------------
    // U10-A05: Negative counterexamples (DependentBundle, Flash <=3f ReviewPending -> confirm, LockConflict)
    // ------------------------------------------------------------------
    // 1) DependentBundle
    let dep_neg = {
        let mut s = Session::new(v0.clone());
        let h0 = s.state_hash().map_err(|e| e.to_string())?;
        let intent = EditIntent {
            intent_id: "int_dep_neg".into(),
            case_id: "NEG-DEP".into(),
            base_rev: 0,
            target_tracks: vec!["trk_v1".into()],
            allowed_ranges: vec![r30(300, 420)],
            allowed_properties: vec!["asset_selection".into()],
            respected_locks: vec![],
            prompt_summary: "dep check".into(),
            ruleset_version: "mv-chorus-rule/0.2".into(),
            requested_by: "human".into(),
        };
        let branch = CandidateBranch {
            branch_id: "br_dep_neg".into(),
            intent_id: intent.intent_id.clone(),
            parent_rev: 0,
            hypothesis_label: "dep test".into(),
            status: BranchStatus::Ready,
            available_for_redo: false,
            bundles: vec![ReviewBundle {
                bundle_id: "bnd_dep_1".into(),
                tl_range: r30(300, 360),
                requires_split_at: vec![t30(360)],
                cross_boundary_dependencies: vec![Dependency {
                    kind: DependencyKind::Transition,
                    at_time: t30(360),
                    detail: "requires partner [360,420)".into(),
                }],
                new_short_fragments_le_3f: vec![],
                ops: vec![EditOp {
                    op_id: "op_split_dep".into(),
                    op_type: OpType::SplitClip,
                    target_clip_id: "clp_dance_D".into(),
                    split_time: Some(t30(360)),
                    resulting_clip_ids: vec!["clp_d_l".into(), "clp_d_r".into()],
                    new_clip_id: None,
                    new_asset_id: None,
                    new_src_range: None,
                    new_speed: None,
                    new_audio_muted: None,
                    reason: "split".into(),
                }],
                auto_locks_on_accept: vec![],
                dependencies: vec![],
                decision: Decision::Accept,
            }],
            rejection_log: vec![],
        };
        let sel = vec!["bnd_dep_1".into()];
        let ph = payload_hash(&branch, &sel, &[]).map_err(|e| e.to_string())?;
        let out = s
            .apply_bundles(
                &intent,
                &branch,
                &ApplyRequest {
                    request_id: "req_dep".into(),
                    idempotency_key: "idem_dep".into(),
                    project_id: v0.project_id.clone(),
                    intent_id: intent.intent_id.clone(),
                    base_rev: 0,
                    branch_id: branch.branch_id.clone(),
                    selected_bundle_ids: sel,
                    explicit_flash_confirm_ranges: vec![],
                    payload_hash: ph,
                    approval_source: ApprovalSource::GuiHuman,
                },
            )
            .map_err(|e| e.to_string())?;
        let h1 = s.state_hash().map_err(|e| e.to_string())?;
        let ok = matches!(
            &out,
            CommandOutcome::Rejected { diagnostics, .. }
            if diagnostics.iter().any(|d| d.diagnostic.primary_code == ConflictCode::DependentBundle)
        ) && h0 == h1;
        NegativeCaseResult {
            case_id: "U10-NEG-DEPENDENT".into(),
            ok,
            expected_code: ConflictCode::DependentBundle.as_str().into(),
            observed_codes: match out {
                CommandOutcome::Rejected { diagnostics, .. } => diagnostics
                    .iter()
                    .map(|d| d.diagnostic.primary_code.as_str().into())
                    .collect(),
                _ => vec![],
            },
            state_unchanged: h0 == h1,
            detail: "Cross-boundary dependent bundle rejected with 0 mutation".into(),
        }
    };

    // 2) Flash <=3f ReviewPending -> Preview still works with warning -> Explicit confirm commits
    let (flash_neg, flash_confirm_ok, flash_preview_warn_ok) = {
        let mut s = Session::new(v0.clone());
        let h0 = s.state_hash().map_err(|e| e.to_string())?;
        let intent = EditIntent {
            intent_id: "int_flash".into(),
            case_id: "NEG-FLASH".into(),
            base_rev: 0,
            target_tracks: vec!["trk_v1".into()],
            allowed_ranges: vec![r30(300, 420)],
            allowed_properties: vec!["asset_selection".into(), "internal_cuts".into(), "src_range".into()],
            respected_locks: vec![],
            prompt_summary: "3f flash fragment gate".into(),
            ruleset_version: "mv-chorus-rule/0.2".into(),
            requested_by: "human".into(),
        };
        let flash_range = r30(300, 303);
        let branch = CandidateBranch {
            branch_id: "br_flash_3f".into(),
            intent_id: intent.intent_id.clone(),
            parent_rev: 0,
            hypothesis_label: "3f flash candidate".into(),
            status: BranchStatus::Ready,
            available_for_redo: false,
            bundles: vec![ReviewBundle {
                bundle_id: "bnd_flash_1".into(),
                tl_range: r30(300, 420),
                requires_split_at: vec![t30(303)],
                cross_boundary_dependencies: vec![],
                new_short_fragments_le_3f: vec![flash_range],
                ops: vec![
                    EditOp {
                        op_id: "op_f_split".into(),
                        op_type: OpType::SplitClip,
                        target_clip_id: "clp_dance_D".into(),
                        split_time: Some(t30(303)),
                        resulting_clip_ids: vec!["clp_f_3".into(), "clp_f_tail".into()],
                        new_clip_id: None,
                        new_asset_id: None,
                        new_src_range: None,
                        new_speed: None,
                        new_audio_muted: None,
                        reason: "3f split".into(),
                    },
                    EditOp {
                        op_id: "op_f_rep".into(),
                        op_type: OpType::ReplaceClip,
                        target_clip_id: "clp_f_3".into(),
                        split_time: None,
                        resulting_clip_ids: vec![],
                        new_clip_id: Some("clp_a_3f".into()),
                        new_asset_id: Some("ast_dance_A".into()),
                        new_src_range: Some(r30(20, 23)),
                        new_speed: Some(Speed::ONE),
                        new_audio_muted: Some(true),
                        reason: "3f replacement".into(),
                    },
                ],
                auto_locks_on_accept: vec![],
                dependencies: vec![],
                decision: Decision::Accept,
            }],
            rejection_log: vec![],
        };
        let mut sc = ReviewSidecarFile::default();
        sc.intents.insert(intent.intent_id.clone(), intent.clone());
        let mut cache = PreviewProjectCache::default();
        s.register_branch(branch.clone());
        let resolved_flash = resolve_preview_project(
            &s,
            &sc,
            &mut cache,
            Some(Some("br_flash_3f")),
            Some(&["bnd_flash_1".into()]),
        );
        let warn_ok = resolved_flash.simulated
            && resolved_flash
                .preview_warning
                .as_deref()
                .is_some_and(|w| w.contains("플래시 확인 필요"));

        let sel = vec!["bnd_flash_1".into()];
        let ph_pend = payload_hash(&branch, &sel, &[]).map_err(|e| e.to_string())?;
        let out_pend = s
            .apply_bundles(
                &intent,
                &branch,
                &ApplyRequest {
                    request_id: "req_f1".into(),
                    idempotency_key: "idem_f1".into(),
                    project_id: v0.project_id.clone(),
                    intent_id: intent.intent_id.clone(),
                    base_rev: 0,
                    branch_id: branch.branch_id.clone(),
                    selected_bundle_ids: sel.clone(),
                    explicit_flash_confirm_ranges: vec![],
                    payload_hash: ph_pend,
                    approval_source: ApprovalSource::GuiHuman,
                },
            )
            .map_err(|e| e.to_string())?;
        let h1 = s.state_hash().map_err(|e| e.to_string())?;
        let pend_ok = matches!(
            &out_pend,
            CommandOutcome::ReviewPending { diagnostics, .. }
            if diagnostics.iter().any(|d| d.diagnostic.primary_code == ConflictCode::FlashFrame)
        ) && h0 == h1;

        let ph_ok = payload_hash(&branch, &sel, &[flash_range]).map_err(|e| e.to_string())?;
        let out_commit = s
            .apply_bundles(
                &intent,
                &branch,
                &ApplyRequest {
                    request_id: "req_f2".into(),
                    idempotency_key: "idem_f2".into(),
                    project_id: v0.project_id.clone(),
                    intent_id: intent.intent_id.clone(),
                    base_rev: 0,
                    branch_id: branch.branch_id.clone(),
                    selected_bundle_ids: sel,
                    explicit_flash_confirm_ranges: vec![flash_range],
                    payload_hash: ph_ok,
                    approval_source: ApprovalSource::GuiHuman,
                },
            )
            .map_err(|e| e.to_string())?;
        let confirmed_ok = matches!(out_commit, CommandOutcome::Committed { rev: 1, .. });
        let neg = NegativeCaseResult {
            case_id: "U10-NEG-FLASH-3F".into(),
            ok: pend_ok,
            expected_code: ConflictCode::FlashFrame.as_str().into(),
            observed_codes: match out_pend {
                CommandOutcome::ReviewPending { diagnostics, .. } => diagnostics
                    .iter()
                    .map(|d| d.diagnostic.primary_code.as_str().into())
                    .collect(),
                _ => vec![],
            },
            state_unchanged: h0 == h1,
            detail: "Unconfirmed <=3f paused as ReviewPending; confirmed committed cleanly".into(),
        };
        (neg, confirmed_ok, warn_ok)
    };

    // 3) LockViolation (`HARD_LOCK` on `clp_expr_F` `[240, 300)`)
    let lock_neg = {
        let mut s = Session::new(v0.clone());
        let h0 = s.state_hash().map_err(|e| e.to_string())?;
        let intent = EditIntent {
            intent_id: "int_lock_neg".into(),
            case_id: "NEG-LOCK".into(),
            base_rev: 0,
            target_tracks: vec!["trk_v1".into()],
            allowed_ranges: vec![r30(240, 300)],
            allowed_properties: vec!["asset_selection".into()],
            respected_locks: vec![],
            prompt_summary: "hard lock check".into(),
            ruleset_version: "mv-chorus-rule/0.2".into(),
            requested_by: "human".into(),
        };
        let branch = CandidateBranch {
            branch_id: "br_lock_neg".into(),
            intent_id: intent.intent_id.clone(),
            parent_rev: 0,
            hypothesis_label: "hard lock neg".into(),
            status: BranchStatus::Ready,
            available_for_redo: false,
            bundles: vec![ReviewBundle {
                bundle_id: "bnd_lock_1".into(),
                tl_range: r30(240, 300),
                requires_split_at: vec![],
                cross_boundary_dependencies: vec![],
                new_short_fragments_le_3f: vec![],
                ops: vec![EditOp {
                    op_id: "op_lock_rep".into(),
                    op_type: OpType::ReplaceClip,
                    target_clip_id: "clp_expr_F".into(),
                    split_time: None,
                    resulting_clip_ids: vec![],
                    new_clip_id: Some("clp_bad_f".into()),
                    new_asset_id: Some("ast_dance_A".into()),
                    new_src_range: Some(r30(20, 80)),
                    new_speed: Some(Speed::ONE),
                    new_audio_muted: Some(true),
                    reason: "intrude hard lock".into(),
                }],
                auto_locks_on_accept: vec![],
                dependencies: vec![],
                decision: Decision::Accept,
            }],
            rejection_log: vec![],
        };
        let sel = vec!["bnd_lock_1".into()];
        let ph = payload_hash(&branch, &sel, &[]).map_err(|e| e.to_string())?;
        let out = s
            .apply_bundles(
                &intent,
                &branch,
                &ApplyRequest {
                    request_id: "req_lck".into(),
                    idempotency_key: "idem_lck".into(),
                    project_id: v0.project_id.clone(),
                    intent_id: intent.intent_id.clone(),
                    base_rev: 0,
                    branch_id: branch.branch_id.clone(),
                    selected_bundle_ids: sel,
                    explicit_flash_confirm_ranges: vec![],
                    payload_hash: ph,
                    approval_source: ApprovalSource::GuiHuman,
                },
            )
            .map_err(|e| e.to_string())?;
        let h1 = s.state_hash().map_err(|e| e.to_string())?;
        let ok = matches!(
            &out,
            CommandOutcome::Rejected { diagnostics, .. }
            if diagnostics.iter().any(|d| d.diagnostic.primary_code == ConflictCode::LockViolation)
        ) && h0 == h1;
        NegativeCaseResult {
            case_id: "U10-NEG-LOCK".into(),
            ok,
            expected_code: ConflictCode::LockViolation.as_str().into(),
            observed_codes: match out {
                CommandOutcome::Rejected { diagnostics, .. } => diagnostics
                    .iter()
                    .map(|d| d.diagnostic.primary_code.as_str().into())
                    .collect(),
                _ => vec![],
            },
            state_unchanged: h0 == h1,
            detail: "HARD_LOCK intrusion rejected cleanly with 0 mutation".into(),
        }
    };

    let a05_ok = dep_neg.ok && flash_neg.ok && flash_confirm_ok && flash_preview_warn_ok && lock_neg.ok;
    negative_cases.push(dep_neg);
    negative_cases.push(flash_neg);
    negative_cases.push(lock_neg);
    cases.push(U10CaseResult {
        case_id: "U10-A05".into(),
        ok: a05_ok,
        status: if a05_ok { "PASS" } else { "FAIL" }.into(),
        reason: None,
        detail: format!(
            "negatives_ok={}, flash_confirm_ok={}, flash_preview_warn={}",
            negative_cases.iter().all(|n| n.ok),
            flash_confirm_ok,
            flash_preview_warn_ok
        ),
        metrics: json!({
            "negative_count": negative_cases.len(),
            "flash_confirm_ok": flash_confirm_ok,
            "flash_preview_warn_ok": flash_preview_warn_ok,
        }),
    });

    // ------------------------------------------------------------------
    // U10-A06: IR-09 6-state invariance + post-close immediate B-trim & Undo
    // ------------------------------------------------------------------
    let a06_ok = {
        let mut s = Session::new(with_overlay_track_for_u10(&v1_gold)?);
        let _ = s.apply_view_intent(SessionViewIntent::SelectClips(vec!["clp_ovl_B".into()]));
        let _ = s.apply_view_intent(SessionViewIntent::SetTimelineFocus(true));
        let h0 = s.four_state_hashes().map_err(|e| e.to_string())?;
        let undo0 = s.undo_stack().to_vec();
        let redo0 = s.redo_stack().to_vec();
        // A transition bleed into the protected boundary still rejects without mutating state.
        let conflict_out = s
            .execute_manual(ManualCommand::SetClipAttachment {
                clip_id: "clp_dance_D_R".into(),
                transition_in: Some(montacut_ir::model::Transition {
                    kind: montacut_ir::model::TransitionKind::Dissolve,
                    duration: RationalTime::new(2, 30, 1),
                    spans_adjacent_frames: 1,
                    approved: true,
                }),
                transition_out: None,
                l_cut_offset: None,
                audio_tail_range: None,
                speed_ramp: None,
                audio_muted: None,
            })
            .map_err(|e| e.to_string())?;
        let conflict_rejected = matches!(
            conflict_out,
            CommandOutcome::Rejected { ref diagnostics, .. }
            if diagnostics.iter().any(|d| {
                d.diagnostic.primary_code == ConflictCode::BoundaryIntrusion
                    || d.diagnostic.primary_code == ConflictCode::LockViolation
            })
        );
        // View/dialog open/close/selection/focus intents do not alter 6-state hashes/stacks
        let _ = s.apply_view_intent(SessionViewIntent::SetTimelineFocus(false));
        let _ = s.apply_view_intent(SessionViewIntent::SelectPreviewBranch(Some("br_r1_A".into())));
        let _ = s.apply_view_intent(SessionViewIntent::SelectPreviewBranch(None));
        let _ = s.apply_view_intent(SessionViewIntent::SetTimelineFocus(true));
        let h1 = s.four_state_hashes().map_err(|e| e.to_string())?;
        let six_state_unchanged = h0 == h1 && s.undo_stack() == undo0.as_slice() && s.redo_stack() == redo0.as_slice();
        let trim_out = s
            .execute_keyboard(KeyboardIntent::NudgeTrimEdge {
                clip_id: "clp_ovl_B".into(),
                edge: ClipEdge::End,
                delta_frames: -3,
                ripple: false,
            })
            .map_err(|e| e.to_string())?;
        let undo_out = s.undo().map_err(|e| e.to_string())?;
        let h2 = s.four_state_hashes().map_err(|e| e.to_string())?;
        conflict_rejected
            && six_state_unchanged
            && matches!(trim_out, CommandOutcome::Committed { .. })
            && undo_out.is_some()
            && h2.state_hash == h0.state_hash
            && h2.frame_map_hash == h0.frame_map_hash
            && s.undo_stack() == undo0.as_slice()
            && s.view_state().selected_clip_ids == vec!["clp_ovl_B".to_string()]
            && s.view_state().timeline_focus
    };
    cases.push(U10CaseResult {
        case_id: "U10-A06".into(),
        ok: a06_ok,
        status: if a06_ok { "PASS" } else { "FAIL" }.into(),
        reason: None,
        detail: "IR-09 6-state invariant across review/modal open-close + immediate B-trim & Undo".into(),
        metrics: json!({ "ir09_invariance_ok": a06_ok }),
    });

    // ------------------------------------------------------------------
    // U10-A07: Separate-process reopen (`V2 -> V1 -> V0 -> V1 -> V2`) + sidecar
    // ------------------------------------------------------------------
    drop(main_host.store.take());
    let reopen_check = if let Some(bin) = desktop_bin {
        let rep_path = out_dir.join("u10_reopen_report.json");
        spawn_u10_reopen_subprocess(bin, &store_dir, &rep_path)?
    } else {
        verify_reopen_u10_sequence(&store_dir, false)?
    };
    cases.push(U10CaseResult {
        case_id: "U10-A07".into(),
        ok: reopen_check.ok,
        status: if reopen_check.ok { "PASS" } else { "FAIL" }.into(),
        reason: None,
        detail: format!(
            "subprocess={}, sidecar_present={}, intents={}",
            reopen_check.store_reopen.subprocess_used,
            reopen_check.sidecar_present,
            reopen_check.sidecar_intent_count
        ),
        metrics: json!({
            "subprocess_used": reopen_check.store_reopen.subprocess_used,
            "sidecar_intent_count": reopen_check.sidecar_intent_count,
        }),
    });

    // ------------------------------------------------------------------
    // U10-A08: Real HTP chorus 2nd edit gate (NOT_RUN unless --u10-htp-copy given)
    // ------------------------------------------------------------------
    let a08_case = if let Some(htp_path) = u10_htp_copy
        && htp_path.exists()
    {
        run_u10_a08_htp_chorus_2nd_edit(htp_path, _cache_dir, out_dir, &ruleset)?
    } else {
        U10CaseResult {
            case_id: "U10-A08".into(),
            ok: true,
            status: "NOT_RUN".into(),
            reason: Some("MISSING_APPROVED_HTP_COPY".into()),
            detail: "--u10-htp-copy 미지정 또는 미확보 — 실곡 후렴 2차 수정 E2E는 승인 사본 확보 후 Mac 2에서 수행".into(),
            metrics: json!({}),
        }
    };
    cases.push(a08_case);

    let all_ok = cases.iter().all(|c| c.ok);
    Ok(U10ReviewE2eReport {
        ok: all_ok,
        out_dir: out_dir.display().to_string(),
        cases,
        v0_hashes,
        v1_hashes,
        v2_hashes,
        reopen_check,
        negative_cases,
        human_checks: default_u10_human_checks(),
    })
}

fn load_approved_htp_copy_readonly(htp_path: &Path) -> Result<(PathBuf, Project), String> {
    if htp_path.is_file() {
        let copy_root = htp_path
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .to_path_buf();
        let raw = fs::read(htp_path)
            .map_err(|e| format!("read htp project {}: {e}", htp_path.display()))?;
        let proj: Project = serde_json::from_slice(&raw)
            .map_err(|e| format!("parse htp project {}: {e}", htp_path.display()))?;
        return Ok((copy_root, proj));
    }

    let copy_root = htp_path.to_path_buf();
    let init_path = copy_root.join("htp_chorus_init.project.json");
    if init_path.is_file() {
        let raw = fs::read(&init_path)
            .map_err(|e| format!("read {}: {e}", init_path.display()))?;
        let proj: Project = serde_json::from_slice(&raw)
            .map_err(|e| format!("parse {}: {e}", init_path.display()))?;
        return Ok((copy_root, proj));
    }

    let manifest_path = copy_root.join("htp_ingest_manifest.json");
    if manifest_path.is_file() {
        let raw = fs::read(&manifest_path)
            .map_err(|e| format!("read {}: {e}", manifest_path.display()))?;
        let manifest: IngestManifest = serde_json::from_slice(&raw)
            .map_err(|e| format!("parse {}: {e}", manifest_path.display()))?;
        let ingest = ingest_manifest(&manifest).map_err(|e| format!("ingest_manifest: {e}"))?;
        let proj = assemble_htp_chorus_v0_project(ingest.assets, "htp-chorus-u10");
        return Ok((copy_root, proj));
    }

    let u05_path = copy_root.join("htp_project.json");
    if u05_path.is_file() {
        let raw = fs::read(&u05_path)
            .map_err(|e| format!("read {}: {e}", u05_path.display()))?;
        let u05_proj: Project = serde_json::from_slice(&raw)
            .map_err(|e| format!("parse {}: {e}", u05_path.display()))?;
        let proj = assemble_htp_chorus_v0_project(u05_proj.assets, "htp-chorus-u10");
        return Ok((copy_root, proj));
    }

    Err(format!(
        "HTP_COPY_MANIFEST_MISSING: neither htp_chorus_init.project.json, htp_ingest_manifest.json, nor htp_project.json found in '{}'",
        copy_root.display()
    ))
}

fn snapshot_htp_copy_hashes(copy_root: &Path, proj: &Project) -> Result<BTreeMap<String, String>, String> {
    let mut map = BTreeMap::new();
    for rel in [
        "htp_chorus_init.project.json",
        "htp_ingest_manifest.json",
        "htp_project.json",
    ] {
        let p = copy_root.join(rel);
        if p.is_file() {
            map.insert(format!("manifest:{rel}"), sha256_of_file(&p)?);
        }
    }
    for asset in &proj.assets {
        let p = copy_root.join(&asset.rel_path);
        if p.is_file() {
            map.insert(format!("asset:{}", asset.asset_id), sha256_of_file(&p)?);
        }
    }
    Ok(map)
}

fn select_partial_bundles_with_companions(
    branch: &CandidateBranch,
    fps: montacut_ir::time::Fps,
) -> Vec<String> {
    let Some(first) = branch.bundles.first() else {
        return Vec::new();
    };
    let mut selected = vec![first.bundle_id.clone()];
    for dep in first
        .cross_boundary_dependencies
        .iter()
        .chain(first.dependencies.iter())
    {
        if let Ok(dep_f) = dep.at_time.frame_index(fps.num, fps.den) {
            for candidate in &branch.bundles {
                if candidate.bundle_id == first.bundle_id
                    || candidate.decision == Decision::Reject
                {
                    continue;
                }
                if let (Ok(s), Ok(e)) = (
                    candidate.tl_range.start.frame_index(fps.num, fps.den),
                    candidate.tl_range.end.frame_index(fps.num, fps.den),
                ) && dep_f >= s
                    && dep_f <= e
                    && !selected.contains(&candidate.bundle_id)
                {
                    selected.push(candidate.bundle_id.clone());
                }
            }
        }
    }
    selected
}

/// Prepared execution path for `U10-A08` when an approved isolated HTP copy path is provided.
/// Never writes to `htp_path` and validates `outside_allowed_range_frame_diffs == 0`,
/// `all_tracks_outside_allowed_hash_equal == true`, `master_audio_integrity_equal == true`,
/// separate store reopen Undo/Redo roundtrip, and `copy_sha_diff_count == 0`.
pub fn run_u10_a08_htp_chorus_2nd_edit(
    htp_path: &Path,
    _cache_dir: &Path,
    out_dir: &Path,
    ruleset: &MontageRuleset,
) -> Result<U10CaseResult, String> {
    let (copy_root, v0_htp) = match load_approved_htp_copy_readonly(htp_path) {
        Ok(loaded) => loaded,
        Err(err) => {
            return Ok(U10CaseResult {
                case_id: "U10-A08".into(),
                ok: false,
                status: "FAIL".into(),
                reason: Some("HTP_COPY_MANIFEST_MISSING".into()),
                detail: err,
                metrics: json!({}),
            });
        }
    };

    let before_copy_hashes = snapshot_htp_copy_hashes(&copy_root, &v0_htp)?;
    let fps = v0_htp.timeline.sequence.fps;
    let (_track_id, unlocked) = unlocked_video_ranges_for_project(&v0_htp);
    let chosen_range = unlocked
        .iter()
        .find(|r| {
            let s = r.start.frame_index(fps.num, fps.den).unwrap_or(0);
            let e = r.end.frame_index(fps.num, fps.den).unwrap_or(0);
            e - s >= 24
        })
        .copied()
        .or_else(|| unlocked.first().copied());

    let Some(allowed_range) = chosen_range else {
        return Ok(U10CaseResult {
            case_id: "U10-A08".into(),
            ok: false,
            status: "FAIL".into(),
            reason: Some("HTP_NO_UNLOCKED_RANGE".into()),
            detail: "HTP project contains no unlocked video range for 2nd edit".into(),
            metrics: json!({}),
        });
    };

    let a08_store = out_dir.join("u10_a08_store");
    if a08_store.exists() {
        let _ = fs::remove_dir_all(&a08_store);
    }
    let (store, _) = ProjectStore::init_handle(&a08_store, &Session::new(v0_htp.clone()))
        .map_err(|e| format!("a08 init_handle: {e}"))?;
    let a08_session = Session::new(v0_htp.clone());
    let a08_saved_view = a08_session.view_state().clone();
    let mut host = ProjectHost {
        session: a08_session,
        store: Some(store),
        store_dir: Some(a08_store.clone()),
        media_root: Some(copy_root.clone()),
        project_root: None,
        open_report: None,
        last_saved_rev: v0_htp.current_rev,
        last_saved_view: a08_saved_view,
        review_sidecar: ReviewSidecarFile::default(),
        workflow_sidecar: crate::workflow_host::WorkflowState::default(),
        wedding_sidecar: crate::wedding_host::WeddingState::default(),
        title_plate: crate::title_plate_host::TitlePlateState::default(),
        preview_cache: PreviewProjectCache::default(),
    };
    let initial_hashes = host.session.four_state_hashes().map_err(|e| e.to_string())?;

    let summary = execute_solve_review(
        &mut host.store,
        &mut host.session,
        &mut host.review_sidecar,
        host.store_dir.as_deref(),
        &mut host.preview_cache,
        SolveReviewRequest {
            allowed_ranges: Some(vec![allowed_range]),
            ruleset_json: Some(ruleset.clone()),
            prompt_summary: Some("HTP 후렴 2차 수정 후보 비교".into()),
            ..Default::default()
        },
    )?;

    if !matches!(
        summary.outcome,
        SolverOutcomeKind::Feasible | SolverOutcomeKind::SingleSolution
    ) || summary.branch_ids.is_empty()
    {
        return Ok(U10CaseResult {
            case_id: "U10-A08".into(),
            ok: false,
            status: "FAIL".into(),
            reason: Some("HTP_NO_SOLUTION".into()),
            detail: format!("HTP solver outcome={:?}, branches={}", summary.outcome, summary.branch_ids.len()),
            metrics: json!({
                "outcome": format!("{:?}", summary.outcome),
                "branch_count": summary.branch_ids.len(),
            }),
        });
    }

    let slot_a = summary.branch_ids[0].clone();
    let slot_b = summary.branch_ids.get(1).cloned();
    let seq_ids = [None, Some(slot_a.clone()), slot_b.clone()];
    let mut preview_toggle_count = 0usize;
    for idx in 0..24usize {
        let target = seq_ids[idx % seq_ids.len()].clone();
        host.apply_view_intent(SessionViewIntent::SelectPreviewBranch(target))?;
        let _ = host.resolved_preview(None, None);
        preview_toggle_count += 1;
    }
    let after_preview_hashes = host.session.four_state_hashes().map_err(|e| e.to_string())?;
    let preview_zero_mutation = after_preview_hashes == initial_hashes;

    let branch = host
        .session
        .candidate_store()
        .get(&slot_a)
        .cloned()
        .ok_or_else(|| format!("missing HTP branch {slot_a}"))?;
    let selected_bundles = select_partial_bundles_with_companions(&branch, fps);

    let diff_resp = execute_preview_diff(
        &host.session,
        &mut host.review_sidecar,
        host.store_dir.as_deref(),
        PreviewDiffRequest {
            branch_id: slot_a.clone(),
            selected_bundle_ids: selected_bundles.clone(),
            explicit_flash_confirm_ranges: Vec::new(),
        },
    )?;
    let diff_inv = diff_resp
        .diff_report
        .as_ref()
        .or(diff_resp.preview_diff_report_with_flash_confirmed.as_ref())
        .map(|d| &d.invariants_check);
    let preview_outside_zero = diff_inv
        .is_some_and(|i| i.outside_allowed_range_frame_diffs == 0 && i.all_tracks_outside_allowed_hash_equal && i.master_audio_integrity_equal);

    let (mut apply_out, _) = execute_apply_review(
        &mut host.store,
        &mut host.session,
        &mut host.review_sidecar,
        host.store_dir.as_deref(),
        &mut host.preview_cache,
        ApplyReviewRequest {
            branch_id: slot_a.clone(),
            selected_bundle_ids: selected_bundles.clone(),
            explicit_flash_confirm_ranges: Vec::new(),
            payload_hash: None,
            idempotency_key: Some("u10_a08_htp_apply_01".into()),
            request_id: Some("u10_a08_htp_req_01".into()),
            mark_unselected_rejected: true,
        },
    )?;

    if let CommandOutcome::ReviewPending {
        pending_flash_ranges,
        ..
    } = apply_out
    {
        let (retried, _) = execute_apply_review(
            &mut host.store,
            &mut host.session,
            &mut host.review_sidecar,
            host.store_dir.as_deref(),
            &mut host.preview_cache,
            ApplyReviewRequest {
                branch_id: slot_a.clone(),
                selected_bundle_ids: selected_bundles.clone(),
                explicit_flash_confirm_ranges: pending_flash_ranges,
                payload_hash: None,
                idempotency_key: Some("u10_a08_htp_apply_02".into()),
                request_id: Some("u10_a08_htp_req_02".into()),
                mark_unselected_rejected: true,
            },
        )?;
        apply_out = retried;
    }

    let (committed, outside_diffs, all_tracks_equal, master_audio_equal) = match &apply_out {
        CommandOutcome::Committed { diff_report, .. } => (
            true,
            diff_report.invariants_check.outside_allowed_range_frame_diffs,
            diff_report.invariants_check.all_tracks_outside_allowed_hash_equal,
            diff_report.invariants_check.master_audio_integrity_equal,
        ),
        _ => (false, -1, false, false),
    };

    let after_apply_hashes = host.session.four_state_hashes().map_err(|e| e.to_string())?;
    drop(host);

    let (mut reopen_store, mut reopen_sess, _) =
        ProjectStore::open_store(&a08_store).map_err(|e| format!("a08 reopen: {e}"))?;
    let reopen_matches_apply =
        reopen_sess.four_state_hashes().map_err(|e| e.to_string())? == after_apply_hashes;
    let undo_matches = reopen_store
        .commit_undo(&mut reopen_sess, false)
        .map_err(|e| format!("a08 reopen undo: {e}"))?
        .is_some_and(|u| u.state_hash == initial_hashes.state_hash);
    let redo_matches = reopen_store
        .commit_redo(&mut reopen_sess, false)
        .map_err(|e| format!("a08 reopen redo: {e}"))?
        .is_some_and(|r| r.state_hash == after_apply_hashes.state_hash);
    let sidecar = ReviewSidecarFile::load_from_store_dir(Some(&a08_store));
    let reopen_roundtrip_ok =
        reopen_matches_apply && undo_matches && redo_matches && !sidecar.intents.is_empty();

    let after_copy_hashes = snapshot_htp_copy_hashes(&copy_root, &v0_htp)?;
    let copy_sha_diff_count = before_copy_hashes
        .iter()
        .filter(|(k, v)| after_copy_hashes.get(*k) != Some(*v))
        .count()
        + after_copy_hashes
            .iter()
            .filter(|(k, _)| !before_copy_hashes.contains_key(*k))
            .count();

    let ok = preview_zero_mutation
        && preview_outside_zero
        && committed
        && outside_diffs == 0
        && all_tracks_equal
        && master_audio_equal
        && reopen_roundtrip_ok
        && copy_sha_diff_count == 0;

    Ok(U10CaseResult {
        case_id: "U10-A08".into(),
        ok,
        status: if ok { "PASS" } else { "FAIL" }.into(),
        reason: if ok {
            None
        } else {
            Some("HTP_2ND_EDIT_CHECK_FAILED".into())
        },
        detail: format!(
            "preview_zero_mut={}, committed={}, outside_diffs={}, all_tracks_eq={}, master_audio_eq={}, reopen_rt={}, copy_sha_diff={}",
            preview_zero_mutation,
            committed,
            outside_diffs,
            all_tracks_equal,
            master_audio_equal,
            reopen_roundtrip_ok,
            copy_sha_diff_count
        ),
        metrics: json!({
            "outcome": format!("{:?}", summary.outcome),
            "preview_toggle_count": preview_toggle_count,
            "preview_zero_mutation": preview_zero_mutation,
            "committed": committed,
            "outside_allowed_range_frame_diffs": outside_diffs,
            "all_tracks_outside_allowed_hash_equal": all_tracks_equal,
            "master_audio_integrity_equal": master_audio_equal,
            "reopen_roundtrip_ok": reopen_roundtrip_ok,
            "copy_sha_diff_count": copy_sha_diff_count,
        }),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use montacut_ir::model::{AssetRole, AssetStatus, MediaAsset, MediaKind, PoolStatus, QuarantineReason};

    #[test]
    fn u10_suite_in_process_passes_a01_through_a07() {
        let base = std::env::temp_dir().join(format!("montacut_u10_unit_{}", std::process::id()));
        let work = base.join("work");
        let cache = base.join("cache");
        let out = base.join("out");
        let rep = run_u10_review_e2e(&work, &cache, &out, None, None).expect("run u10 suite");
        assert!(rep.ok, "U10 suite failed: {:?}", rep.cases);
        assert_eq!(
            rep.cases.iter().find(|c| c.case_id == "U10-A08").map(|c| c.status.as_str()),
            Some("NOT_RUN")
        );
        assert_eq!(
            rep.cases
                .iter()
                .find(|c| c.case_id == "U10-A08")
                .and_then(|c| c.reason.as_deref()),
            Some("MISSING_APPROVED_HTP_COPY")
        );
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn u10_a08_executes_when_isolated_htp_copy_manifest_is_supplied() {
        let base = std::env::temp_dir().join(format!("montacut_u10_a08_unit_{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let copy_dir = base.join("htp_copy");
        let cache_dir = base.join("cache");
        let out_dir = base.join("out");
        fs::create_dir_all(&copy_dir).unwrap();
        fs::create_dir_all(&cache_dir).unwrap();
        fs::create_dir_all(&out_dir).unwrap();

        let mk_video = |id: &str, role: AssetRole, frames: i64| MediaAsset {
            asset_id: id.into(),
            rel_path: format!("videos/{id}.mp4"),
            content_sha256: "a".repeat(64),
            media_kind: MediaKind::Video,
            role,
            sub_role: None,
            source_part_id: None,
            pool_status: PoolStatus::ActiveValid,
            quarantine_reason: None,
            stream_timebase: 24,
            source_start: RationalTime::new(0, 24, 1),
            duration: RationalTime::new(frames, 24, 1),
            embedded_audio_present: true,
            proxy_map_ref: None,
            vfr_pts_map: None,
            status: AssetStatus::Online,
            rights_note: "u10_a08_unit_test".into(),
        };
        let mut assets = Vec::new();
        for i in 10..=16 {
            assets.push(mk_video(&format!("htp_s1_c{i:02}"), AssetRole::Singer1, 100));
            assets.push(mk_video(&format!("htp_s2_c{i:02}"), AssetRole::Singer2, 133));
        }
        for i in 9..=16 {
            assets.push(mk_video(&format!("htp_d1_c{i:02}"), AssetRole::Dance, 112));
            assets.push(mk_video(&format!("htp_d2_c{i:02}"), AssetRole::Dance, 126));
            assets.push(mk_video(&format!("htp_dr1_c{i:02}"), AssetRole::Drama, 126));
            assets.push(mk_video(&format!("htp_d3_c{i:02}"), AssetRole::Dance, 120));
        }
        let mk_audio = |id: &str, rel: &str, role: AssetRole| MediaAsset {
            asset_id: id.into(),
            rel_path: rel.into(),
            content_sha256: "b".repeat(64),
            media_kind: MediaKind::Audio,
            role,
            sub_role: None,
            source_part_id: None,
            pool_status: PoolStatus::ActiveValid,
            quarantine_reason: None,
            stream_timebase: 48_000,
            source_start: RationalTime::new(0, 48_000, 1),
            duration: RationalTime::new(1_440_000, 48_000, 1),
            embedded_audio_present: false,
            proxy_map_ref: None,
            vfr_pts_map: None,
            status: AssetStatus::Online,
            rights_note: "u10_a08_unit_test".into(),
        };
        assets.push(mk_audio("htp_master_audio", "audio/original_30s.wav", AssetRole::MasterAudio));
        assets.push(mk_audio("htp_vocal_guide", "audio/vocal_30s.wav", AssetRole::VocalGuide));
        assets.push(mk_audio("htp_mr_guide", "audio/mr_30s.wav", AssetRole::MrGuide));
        assets.push(MediaAsset {
            pool_status: PoolStatus::UnusableQuarantined,
            quarantine_reason: Some(QuarantineReason::UnalignedRaw),
            ..mk_video("htp_unusable_raw", AssetRole::Singer1, 74)
        });
        assets.push(MediaAsset {
            pool_status: PoolStatus::ReferenceIsolated,
            ..mk_video("htp_blind_ref", AssetRole::Other, 720)
        });

        let proj = assemble_htp_chorus_v0_project(assets, "htp-u10-a08-test");
        let init_json = copy_dir.join("htp_chorus_init.project.json");
        fs::write(&init_json, serde_json::to_vec_pretty(&proj).unwrap()).unwrap();

        let ruleset = load_fixture_ruleset().expect("load ruleset");
        let a08 = run_u10_a08_htp_chorus_2nd_edit(&copy_dir, &cache_dir, &out_dir, &ruleset)
            .expect("run u10 a08");
        assert!(a08.ok, "U10-A08 failed: {:?}", a08);
        assert_eq!(a08.status, "PASS");
        assert_eq!(a08.metrics["outside_allowed_range_frame_diffs"], 0);
        assert_eq!(a08.metrics["all_tracks_outside_allowed_hash_equal"], true);
        assert_eq!(a08.metrics["master_audio_integrity_equal"], true);
        assert_eq!(a08.metrics["copy_sha_diff_count"], 0);
        assert_eq!(a08.metrics["reopen_roundtrip_ok"], true);
        let _ = fs::remove_dir_all(&base);
    }
}
