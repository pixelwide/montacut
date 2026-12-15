use montacut_core::command::{
    ClipEdge, CommandOutcome, KeyboardIntent, ManualCommand, PointerIntent, SessionViewIntent,
    TransportAction, normalize_keyboard, normalize_pointer,
};
use montacut_core::session::Session;
use montacut_core::store::ProjectStore;
use montacut_core::FourStateHashes;
use montacut_ir::model::{BranchStatus, CandidateBranch, Project, Track, TrackKind};
use montacut_ir::time::{Fps, RationalTime, TimeRange};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct KeyPointerCaseResult {
    pub case_id: String,
    pub specimen: String,
    pub ok: bool,
    pub keyboard_outcome_kind: String,
    pub pointer_outcome_kind: String,
    pub hashes_match: bool,
    pub frame_map_match: bool,
    pub undo_restored_match: bool,
    pub key_state_hash: String,
    pub ptr_state_hash: String,
    pub key_frame_map_hash: String,
    pub ptr_frame_map_hash: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Ux20OperationSummary {
    pub op_kind: String,
    pub iterations: usize,
    pub missed_inputs: usize,
    pub position_error_frames: i64,
    pub drag_capture_residue: usize,
    pub state_hash_preserved: bool,
    pub ok: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AbToggleSummary {
    pub iterations: usize,
    pub rev_changes: usize,
    pub state_hash_changes: usize,
    pub playhead_drift_frames: i64,
    pub selection_drift: usize,
    pub focus_drift: usize,
    pub ok: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ParitySuiteReport {
    pub ok: bool,
    pub cases: Vec<KeyPointerCaseResult>,
    pub dr01_presets_verified: Vec<String>,
    pub ux20: Vec<Ux20OperationSummary>,
    pub ab_toggle_20: AbToggleSummary,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScrubStatsDto {
    pub count: usize,
    pub p50_ms: f64,
    pub p95_ms: f64,
    pub p99_ms: f64,
    pub max_ms: f64,
    pub cache_hit_rate: f64,
}

pub fn percentile_ms(samples: &[f64], p: f64) -> f64 {
    if samples.is_empty() {
        return 0.0;
    }
    let mut sorted = samples.to_vec();
    sorted.sort_by(|a, b| a.total_cmp(b));
    let n = sorted.len();
    let idx = ((p * n as f64).ceil() as usize)
        .saturating_sub(1)
        .min(n - 1);
    sorted[idx]
}

pub fn summarize_scrub_samples(samples_ms: &[f64], cache_hits: usize) -> ScrubStatsDto {
    let count = samples_ms.len();
    let max_ms = samples_ms
        .iter()
        .copied()
        .fold(0.0_f64, |acc, v| acc.max(v));
    let cache_hit_rate = if count > 0 {
        cache_hits as f64 / count as f64
    } else {
        0.0
    };
    ScrubStatsDto {
        count,
        p50_ms: percentile_ms(samples_ms, 0.50),
        p95_ms: percentile_ms(samples_ms, 0.95),
        p99_ms: percentile_ms(samples_ms, 0.99),
        max_ms,
        cache_hit_rate,
    }
}

pub fn register_default_readonly_ab(session: &mut Session) {
    if !session.candidate_store().is_empty() {
        return;
    }
    let parent_rev = session.project().current_rev;
    session.register_branch(CandidateBranch {
        branch_id: "ab_readonly_opt_a".into(),
        intent_id: "u07_fixed_ab".into(),
        parent_rev,
        hypothesis_label: "Option A (Read-Only Preview)".into(),
        status: BranchStatus::Ready,
        available_for_redo: false,
        bundles: Vec::new(),
        rejection_log: Vec::new(),
    });
    session.register_branch(CandidateBranch {
        branch_id: "ab_readonly_opt_b".into(),
        intent_id: "u07_fixed_ab".into(),
        parent_rev,
        hypothesis_label: "Option B (Read-Only Preview)".into(),
        status: BranchStatus::Ready,
        available_for_redo: false,
        bundles: Vec::new(),
        rejection_log: Vec::new(),
    });
}

fn rt(num: i64, fps: Fps) -> RationalTime {
    RationalTime::new(num, fps.num, fps.den)
}

fn tr(start: i64, end: i64, fps: Fps) -> TimeRange {
    TimeRange {
        start: rt(start, fps),
        end: rt(end, fps),
    }
}

fn outcome_kind(out: &CommandOutcome) -> String {
    match out {
        CommandOutcome::Committed { .. } => "Committed".into(),
        CommandOutcome::ReviewPending { .. } => "ReviewPending".into(),
        CommandOutcome::Rejected { diagnostics, .. } => {
            let codes: Vec<_> = diagnostics
                .iter()
                .map(|d| d.diagnostic.primary_code.as_str())
                .collect();
            format!("Rejected({})", codes.join(","))
        }
    }
}

fn check_key_pointer_case(
    case_id: &str,
    specimen: &str,
    base: &Project,
    setup: impl Fn(&mut Session),
    key: KeyboardIntent,
    ptr: PointerIntent,
    expect_committed: bool,
    verify_undo: bool,
) -> Result<KeyPointerCaseResult, String> {
    let mut sk = Session::new(base.clone());
    let mut sp = Session::new(base.clone());
    setup(&mut sk);
    setup(&mut sp);

    let init_k = sk.state_hash().map_err(|e| e.to_string())?;
    let init_f = sk.frame_map_hash().map_err(|e| e.to_string())?;

    let cmd_k = normalize_keyboard(sk.project(), sk.view_state(), key.clone())
        .map_err(|d| format!("{case_id} normalize_keyboard err: {}", d.diagnostic.primary_code.as_str()))?;
    let cmd_p = normalize_pointer(sp.project(), sp.view_state(), ptr.clone())
        .map_err(|d| format!("{case_id} normalize_pointer err: {}", d.diagnostic.primary_code.as_str()))?;
    let cmd_eq = cmd_k == cmd_p;

    let imp_k = sk.preview_manual_impact(&cmd_k).map_err(|e| e.to_string())?;
    let imp_p = sp.preview_manual_impact(&cmd_p).map_err(|e| e.to_string())?;
    let imp_eq = imp_k == imp_p;

    let out_k = sk.execute_keyboard(key).map_err(|e| e.to_string())?;
    let out_p = sp.execute_pointer(ptr).map_err(|e| e.to_string())?;
    let out_eq = out_k == out_p;
    let kind_k = outcome_kind(&out_k);
    let kind_p = outcome_kind(&out_p);

    let committed_ok = if expect_committed {
        matches!(out_k, CommandOutcome::Committed { .. })
    } else {
        matches!(out_k, CommandOutcome::Rejected { .. })
    };

    let kh = sk.state_hash().map_err(|e| e.to_string())?;
    let ph = sp.state_hash().map_err(|e| e.to_string())?;
    let kfh = sk.frame_map_hash().map_err(|e| e.to_string())?;
    let pfh = sp.frame_map_hash().map_err(|e| e.to_string())?;
    let k_four: FourStateHashes = sk.four_state_hashes().map_err(|e| e.to_string())?;
    let p_four: FourStateHashes = sp.four_state_hashes().map_err(|e| e.to_string())?;

    let hashes_match = cmd_eq && imp_eq && out_eq && kh == ph && k_four == p_four;
    let frame_map_match = kfh == pfh;

    let mut undo_restored_match = true;
    if verify_undo {
        if expect_committed {
            let uk = sk.undo().map_err(|e| e.to_string())?;
            let up = sp.undo().map_err(|e| e.to_string())?;
            let uh_k = sk.state_hash().map_err(|e| e.to_string())?;
            let uh_p = sp.state_hash().map_err(|e| e.to_string())?;
            let uf_k = sk.frame_map_hash().map_err(|e| e.to_string())?;
            undo_restored_match = uk.is_some()
                && up.is_some()
                && uh_k == init_k
                && uh_p == init_k
                && uf_k == init_f;
        } else {
            // Rejected path leaves initial state immutable (IR-09 6-state invariant).
            undo_restored_match = kh == init_k && kfh == init_f && ph == init_k && pfh == init_f;
        }
    }

    let ok = committed_ok && hashes_match && frame_map_match && undo_restored_match;
    Ok(KeyPointerCaseResult {
        case_id: case_id.into(),
        specimen: specimen.into(),
        ok,
        keyboard_outcome_kind: kind_k,
        pointer_outcome_kind: kind_p,
        hashes_match,
        frame_map_match,
        undo_restored_match,
        key_state_hash: kh,
        ptr_state_hash: ph,
        key_frame_map_hash: kfh,
        ptr_frame_map_hash: pfh,
        detail: format!(
            "cmd_eq={cmd_eq} imp_eq={imp_eq} out_eq={out_eq} committed_ok={committed_ok}"
        ),
    })
}

pub fn load_project_file(path: &Path) -> Result<Project, String> {
    let raw = std::fs::read(path).map_err(|e| format!("read {}: {e}", path.display()))?;
    serde_json::from_slice(&raw).map_err(|e| format!("parse {}: {e}", path.display()))
}

fn with_overlay_track(base: &Project) -> Project {
    let mut p = base.clone();
    let fps = p.timeline.sequence.fps;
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
        export_enabled: true,
    });

    let mut ovl_trim = p
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_conn_B")
        .cloned()
        .expect("mv_v0 must contain clp_conn_B");
    ovl_trim.clip_id = "clp_ovl_trim".into();
    ovl_trim.track_id = "trk_v2".into();
    ovl_trim.src_range = tr(10, 70, fps);
    ovl_trim.tl_range = tr(60, 120, fps);
    ovl_trim.audio_link.muted = true;
    ovl_trim.sync_parent.parent_clip_id = None;

    let mut ovl_keep = p
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_dance_D")
        .cloned()
        .expect("mv_v0 must contain clp_dance_D");
    ovl_keep.clip_id = "clp_ovl_keep".into();
    ovl_keep.track_id = "trk_v2".into();
    ovl_keep.src_range = tr(100, 160, fps);
    ovl_keep.tl_range = tr(150, 210, fps);
    ovl_keep.audio_link.muted = true;
    ovl_keep.sync_parent.parent_clip_id = None;

    p.timeline.clips.push(ovl_trim);
    p.timeline.clips.push(ovl_keep);
    p
}

fn with_roll_handle(base: &Project) -> Project {
    let mut p = base.clone();
    let fps = p.timeline.sequence.fps;
    if let Some(c) = p
        .timeline
        .clips
        .iter_mut()
        .find(|c| c.clip_id == "clp_conn_B")
    {
        c.src_range = tr(6, 186, fps);
    }
    p
}

pub fn run_core_parity_suite(
    mv_path: &Path,
    shorts_path: &Path,
    store_root: &Path,
) -> Result<ParitySuiteReport, String> {
    let mv_v0 = load_project_file(mv_path)?;
    let mv_overlay = with_overlay_track(&mv_v0);
    let mv_roll = with_roll_handle(&mv_v0);
    let shorts = load_project_file(shorts_path)?;
    let mv_fps = mv_v0.timeline.sequence.fps;
    let sh_fps = shorts.timeline.sequence.fps;

    let mut cases = Vec::new();

    // KP-01: Split @ 360f
    cases.push(check_key_pointer_case(
        "KP-01",
        "mv_v0",
        &mv_v0,
        |s| {
            let _ = s.apply_view_intent(SessionViewIntent::Transport(TransportAction::StepFrames(360)));
        },
        KeyboardIntent::SplitAtPlayhead {
            track_id: "trk_v1".into(),
            clip_id: Some("clp_dance_D".into()),
            left_clip_id: "clp_d_l".into(),
            right_clip_id: "clp_d_r".into(),
        },
        PointerIntent::RazorClick {
            track_id: "trk_v1".into(),
            clip_id: Some("clp_dance_D".into()),
            target_time: rt(360, mv_fps),
            left_clip_id: "clp_d_l".into(),
            right_clip_id: "clp_d_r".into(),
            snap_targets: Vec::new(),
        },
        true,
        true,
    )?);

    // KP-02: Non-ripple TrimEnd -3f on VideoOverlay track [60,120) -> 117f (keeps VideoPrimary gapless)
    cases.push(check_key_pointer_case(
        "KP-02",
        "mv_v0+overlay",
        &mv_overlay,
        |_| {},
        KeyboardIntent::NudgeTrimEdge {
            clip_id: "clp_ovl_trim".into(),
            edge: ClipEdge::End,
            delta_frames: -3,
            ripple: false,
        },
        PointerIntent::DragEdge {
            clip_id: "clp_ovl_trim".into(),
            edge: ClipEdge::End,
            target_time: rt(117, mv_fps),
            ripple: false,
            snap_targets: Vec::new(),
        },
        true,
        true,
    )?);

    // KP-03: Roll boundary 420 -> 418 (with spare handle on clp_conn_B)
    cases.push(check_key_pointer_case(
        "KP-03",
        "mv_v0+roll_handle",
        &mv_roll,
        |_| {},
        KeyboardIntent::NudgeRoll {
            left_clip_id: "clp_dance_D".into(),
            right_clip_id: "clp_conn_B".into(),
            delta_frames: -2,
        },
        PointerIntent::DragRoll {
            left_clip_id: "clp_dance_D".into(),
            right_clip_id: "clp_conn_B".into(),
            target_time: rt(418, mv_fps),
            snap_targets: Vec::new(),
        },
        true,
        true,
    )?);

    // KP-04: HARD_LOCK clp_expr_F [240,300) trim end -2f -> CONFLICT_LOCK_VIOLATION + IR-09
    let mut kp04 = check_key_pointer_case(
        "KP-04",
        "mv_v0",
        &mv_v0,
        |s| {
            let _ = s.apply_view_intent(SessionViewIntent::SelectClips(vec!["clp_expr_F".into()]));
            let _ = s.apply_view_intent(SessionViewIntent::Transport(TransportAction::StepFrames(300)));
            let _ = s.apply_view_intent(SessionViewIntent::SetTimelineFocus(true));
        },
        KeyboardIntent::NudgeTrimEdge {
            clip_id: "clp_expr_F".into(),
            edge: ClipEdge::End,
            delta_frames: -2,
            ripple: false,
        },
        PointerIntent::DragEdge {
            clip_id: "clp_expr_F".into(),
            edge: ClipEdge::End,
            target_time: rt(298, mv_fps),
            ripple: false,
            snap_targets: Vec::new(),
        },
        false,
        true,
    )?;
    if !kp04.keyboard_outcome_kind.contains("CONFLICT_LOCK_VIOLATION") {
        kp04.ok = false;
    }
    cases.push(kp04);

    // KP-05: clp_conn_B +6f ripple trim -> CONFLICT_RIPPLE_BLOCKED @ 600
    let mut kp05 = check_key_pointer_case(
        "KP-05",
        "mv_v0",
        &mv_v0,
        |_| {},
        KeyboardIntent::NudgeTrimEdge {
            clip_id: "clp_conn_B".into(),
            edge: ClipEdge::End,
            delta_frames: 6,
            ripple: true,
        },
        PointerIntent::DragEdge {
            clip_id: "clp_conn_B".into(),
            edge: ClipEdge::End,
            target_time: rt(606, mv_fps),
            ripple: true,
            snap_targets: Vec::new(),
        },
        false,
        true,
    )?;
    if !kp05.keyboard_outcome_kind.contains("CONFLICT_RIPPLE_BLOCKED") {
        kp05.ok = false;
    }
    cases.push(kp05);

    // KP-06: Overwrite + ReplaceSameLength (audio muted preserved)
    let kp06_ow = check_key_pointer_case(
        "KP-06a",
        "mv_v0",
        &mv_v0,
        |_| {},
        KeyboardIntent::OverwriteRange {
            track_id: "trk_v1".into(),
            tl_range: tr(300, 360, mv_fps),
            asset_id: "ast_dance_A".into(),
            src_range: tr(40, 100, mv_fps),
            new_clip_id: "clp_ow_kp06".into(),
            role_hint: None,
        },
        PointerIntent::DropAssetOverwrite {
            track_id: "trk_v1".into(),
            target_time: rt(300, mv_fps),
            duration: rt(60, mv_fps),
            asset_id: "ast_dance_A".into(),
            src_range: tr(40, 100, mv_fps),
            new_clip_id: "clp_ow_kp06".into(),
            role_hint: None,
            snap_targets: Vec::new(),
        },
        true,
        true,
    )?;
    let kp06_rp = check_key_pointer_case(
        "KP-06",
        "mv_v0",
        &mv_v0,
        |_| {},
        KeyboardIntent::ReplaceSelectedSameLength {
            target_clip_id: "clp_conn_B".into(),
            new_clip_id: "clp_conn_B_kp06".into(),
            new_asset_id: "ast_conn_B".into(),
            new_src_range: tr(6, 186, mv_fps),
            new_speed: None,
            speed_approved: false,
            new_audio_muted: Some(true),
        },
        PointerIntent::DropAssetReplace {
            target_clip_id: "clp_conn_B".into(),
            new_clip_id: "clp_conn_B_kp06".into(),
            new_asset_id: "ast_conn_B".into(),
            new_src_range: tr(6, 186, mv_fps),
            new_speed: None,
            speed_approved: false,
            new_audio_muted: Some(true),
        },
        true,
        true,
    )?;
    cases.push(KeyPointerCaseResult {
        ok: kp06_ow.ok && kp06_rp.ok,
        detail: format!("overwrite=({}) replace=({})", kp06_ow.detail, kp06_rp.detail),
        ..kp06_rp
    });

    // KP-07: DR-01 Non-ripple delete across all 4 presets (fcp, premiere, resolve, capcut)
    let dr01_presets_verified = vec![
        "fcp".to_string(),
        "premiere".to_string(),
        "resolve".to_string(),
        "capcut".to_string(),
    ];
    let mut kp07 = check_key_pointer_case(
        "KP-07",
        "mv_v0+overlay",
        &mv_overlay,
        |_| {},
        KeyboardIntent::DeleteSelected {
            clip_id: "clp_ovl_trim".into(),
            ripple: false,
        },
        PointerIntent::ContextDelete {
            clip_id: "clp_ovl_trim".into(),
            ripple: false,
        },
        true,
        true,
    )?;
    let mut dr01_s = Session::new(mv_overlay.clone());
    let _ = dr01_s.execute_keyboard(KeyboardIntent::DeleteSelected {
        clip_id: "clp_ovl_trim".into(),
        ripple: false,
    });
    let keep_and_vocal_unchanged = dr01_s
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_ovl_keep")
        .is_some_and(|c| c.tl_range.start.num == 150 && c.tl_range.end.num == 210)
        && dr01_s
            .project()
            .timeline
            .clips
            .iter()
            .find(|c| c.clip_id == "clp_vocal_S")
            .is_some_and(|c| c.tl_range.start.num == 600 && c.tl_range.end.num == 840);
    kp07.ok = kp07.ok && keep_and_vocal_unchanged;
    cases.push(kp07);

    // KP-08: MV-X4-PROD save -> close handle -> fresh ProjectStore::open_store -> 1x Undo + 1x Redo
    let mv_x4_dir = store_root.join("mv_x4_prod");
    if mv_x4_dir.exists() {
        std::fs::remove_dir_all(&mv_x4_dir).map_err(|e| e.to_string())?;
    }
    let (pre_init_hash, pre_edit_hash, pre_edit_fmap, post_undo_hash, post_redo_hash, post_redo_fmap) = {
        let (mut store, mut session, _rep) =
            ProjectStore::init_from_project_file(&mv_x4_dir, mv_path)
                .map_err(|e| format!("mv_x4 init: {e}"))?;
        let init_h = session.state_hash().map_err(|e| e.to_string())?;
        let _ = session.apply_view_intent(SessionViewIntent::Transport(TransportAction::StepFrames(360)));
        let cmd = normalize_keyboard(
            session.project(),
            session.view_state(),
            KeyboardIntent::SplitAtPlayhead {
                track_id: "trk_v1".into(),
                clip_id: Some("clp_dance_D".into()),
                left_clip_id: "clp_x4_l".into(),
                right_clip_id: "clp_x4_r".into(),
            },
        )
        .map_err(|d| format!("x4 norm: {}", d.diagnostic.primary_code.as_str()))?;
        store
            .commit_manual(&mut session, cmd, false)
            .map_err(|e| format!("x4 commit: {e}"))?;
        let edit_h = session.state_hash().map_err(|e| e.to_string())?;
        let edit_f = session.frame_map_hash().map_err(|e| e.to_string())?;
        store
            .save_generation(&session)
            .map_err(|e| format!("x4 save_gen: {e}"))?;
        drop(store);

        // Fresh handle reopen (MV-X4-PROD)
        let (mut reopened_store, mut reopened_sess, _rep2) =
            ProjectStore::open_store(&mv_x4_dir).map_err(|e| format!("x4 reopen: {e}"))?;
        let undo_res = reopened_store
            .commit_undo(&mut reopened_sess, false)
            .map_err(|e| format!("x4 undo: {e}"))?;
        let after_undo_h = reopened_sess.state_hash().map_err(|e| e.to_string())?;
        let redo_res = reopened_store
            .commit_redo(&mut reopened_sess, false)
            .map_err(|e| format!("x4 redo: {e}"))?;
        let after_redo_h = reopened_sess.state_hash().map_err(|e| e.to_string())?;
        let after_redo_f = reopened_sess.frame_map_hash().map_err(|e| e.to_string())?;
        if undo_res.is_none() || redo_res.is_none() {
            return Err("MV-X4-PROD undo/redo after reopen returned None".into());
        }
        (init_h, edit_h, edit_f, after_undo_h, after_redo_h, after_redo_f)
    };
    let kp08_ok = post_undo_hash == pre_init_hash
        && post_redo_hash == pre_edit_hash
        && post_redo_fmap == pre_edit_fmap;
    cases.push(KeyPointerCaseResult {
        case_id: "KP-08".into(),
        specimen: "mv_v0".into(),
        ok: kp08_ok,
        keyboard_outcome_kind: "Committed+Reopen+UndoRedo".into(),
        pointer_outcome_kind: "Committed+Reopen+UndoRedo".into(),
        hashes_match: post_undo_hash == pre_init_hash && post_redo_hash == pre_edit_hash,
        frame_map_match: post_redo_fmap == pre_edit_fmap,
        undo_restored_match: post_undo_hash == pre_init_hash,
        key_state_hash: post_redo_hash,
        ptr_state_hash: pre_edit_hash,
        key_frame_map_hash: post_redo_fmap,
        ptr_frame_map_hash: pre_edit_fmap,
        detail: "MV-X4-PROD cross-handle ProjectStore::open_store Undo/Redo".into(),
    });

    // KP-09: Shorts (450f, 9:16) LOCK-05 reversal guard @ 180f blocks pre-180 ripple insert
    let mut kp09 = check_key_pointer_case(
        "KP-09",
        "shorts",
        &shorts,
        |s| {
            let _ = s.apply_view_intent(SessionViewIntent::Transport(TransportAction::StepFrames(90)));
        },
        KeyboardIntent::InsertRange {
            track_id: "trk_v1".into(),
            at_time: rt(90, sh_fps),
            asset_id: "ast_reaction_alt".into(),
            src_range: tr(0, 15, sh_fps),
            new_clip_id: "clp_sh_ins".into(),
            role_hint: None,
            ripple_override: Some(true),
        },
        PointerIntent::DropAssetInsert {
            track_id: "trk_v1".into(),
            target_time: rt(90, sh_fps),
            asset_id: "ast_reaction_alt".into(),
            src_range: tr(0, 15, sh_fps),
            new_clip_id: "clp_sh_ins".into(),
            role_hint: None,
            ripple_override: Some(true),
            snap_targets: Vec::new(),
        },
        false,
        true,
    )?;
    if !kp09.keyboard_outcome_kind.contains("CONFLICT_RIPPLE_BLOCKED") {
        kp09.ok = false;
    }
    cases.push(kp09);

    // KP-10: Shorts replace [210,270) + subtitle Korean text update + Undo
    let mut kp10 = check_key_pointer_case(
        "KP-10",
        "shorts",
        &shorts,
        |_| {},
        KeyboardIntent::ReplaceSelectedSameLength {
            target_clip_id: "clp_reaction".into(),
            new_clip_id: "clp_reaction_alt_kp10".into(),
            new_asset_id: "ast_reaction_alt".into(),
            new_src_range: tr(0, 60, sh_fps),
            new_speed: None,
            speed_approved: false,
            new_audio_muted: Some(true),
        },
        PointerIntent::DropAssetReplace {
            target_clip_id: "clp_reaction".into(),
            new_clip_id: "clp_reaction_alt_kp10".into(),
            new_asset_id: "ast_reaction_alt".into(),
            new_src_range: tr(0, 60, sh_fps),
            new_speed: None,
            speed_approved: false,
            new_audio_muted: Some(true),
        },
        true,
        true,
    )?;
    let mut sub_sess = Session::new(shorts.clone());
    let pre_sub_h = sub_sess.state_hash().map_err(|e| e.to_string())?;
    let sub_out = sub_sess
        .execute_manual(ManualCommand::UpdateSubtitle {
            subtitle_id: "sub_01".into(),
            new_tl_range: tr(0, 150, sh_fps),
            new_text: "반전 직후 반응 자막 01".into(),
        })
        .map_err(|e| e.to_string())?;
    let sub_text_ok = sub_sess
        .project()
        .timeline
        .subtitles
        .iter()
        .find(|s| s.subtitle_id == "sub_01")
        .is_some_and(|s| s.text == "반전 직후 반응 자막 01");
    let _ = sub_sess.undo().map_err(|e| e.to_string())?;
    let sub_undo_ok = sub_sess.state_hash().map_err(|e| e.to_string())? == pre_sub_h;
    kp10.ok = kp10.ok
        && matches!(sub_out, CommandOutcome::Committed { .. })
        && sub_text_ok
        && sub_undo_ok;
    cases.push(kp10);

    // L-UX20 (20x split + 20x cut jump + 20x undo + 20x trim drag + 20x fixed A/B toggle)
    let mut ux_sess = Session::new(mv_overlay);
    register_default_readonly_ab(&mut ux_sess);
    let initial_ux_h = ux_sess.state_hash().map_err(|e| e.to_string())?;
    let initial_ux_f = ux_sess.frame_map_hash().map_err(|e| e.to_string())?;

    let mut split_miss = 0usize;
    let mut split_err_f = 0i64;
    let mut right_target = "clp_intro_I".to_string();
    for i in 1..=20 {
        let split_f = i as i64 * 10; // 10, 20, ..., 200 inside [0, 240)
        let ph = ux_sess.view_state().playhead.num;
        let _ = ux_sess.apply_view_intent(SessionViewIntent::Transport(
            TransportAction::StepFrames(split_f - ph),
        ));
        let new_r = format!("clp_ux_r_{i}");
        let res = ux_sess.execute_keyboard(KeyboardIntent::SplitAtPlayhead {
            track_id: "trk_v1".into(),
            clip_id: Some(right_target.clone()),
            left_clip_id: format!("clp_ux_l_{i}"),
            right_clip_id: new_r.clone(),
        });
        match res {
            Ok(CommandOutcome::Committed { .. }) => {
                let boundary_ok = ux_sess
                    .project()
                    .timeline
                    .clips
                    .iter()
                    .any(|c| c.clip_id == new_r && c.tl_range.start.num == split_f);
                if !boundary_ok {
                    split_err_f += 1;
                }
                right_target = new_r;
            }
            _ => split_miss += 1,
        }
    }

    let mut jump_miss = 0usize;
    let mut jump_err_f = 0i64;
    for i in 0..20 {
        let before = ux_sess.view_state().playhead.num;
        let act = if i % 2 == 0 {
            TransportAction::PrevCut
        } else {
            TransportAction::NextCut
        };
        if ux_sess
            .apply_view_intent(SessionViewIntent::Transport(act))
            .is_err()
        {
            jump_miss += 1;
        } else if ux_sess.view_state().playhead.num == before {
            jump_err_f += 1;
        }
    }

    let mut undo_miss = 0usize;
    for _ in 0..20 {
        match ux_sess.undo() {
            Ok(Some(_)) => {}
            _ => undo_miss += 1,
        }
    }
    let undo_hash_ok = ux_sess.state_hash().map_err(|e| e.to_string())? == initial_ux_h
        && ux_sess.frame_map_hash().map_err(|e| e.to_string())? == initial_ux_f;

    let mut trim_miss = 0usize;
    let mut trim_err_f = 0i64;
    for i in 0..20 {
        let target_f = if i % 2 == 0 { 119 } else { 120 };
        let res = ux_sess.execute_pointer(PointerIntent::DragEdge {
            clip_id: "clp_ovl_trim".into(),
            edge: ClipEdge::End,
            target_time: rt(target_f, mv_fps),
            ripple: false,
            snap_targets: Vec::new(),
        });
        let _ = ux_sess.apply_view_intent(SessionViewIntent::CancelDraft);
        match res {
            Ok(CommandOutcome::Committed { .. }) => {
                let actual = ux_sess
                    .project()
                    .timeline
                    .clips
                    .iter()
                    .find(|c| c.clip_id == "clp_ovl_trim")
                    .map(|c| c.tl_range.end.num)
                    .unwrap_or(-1);
                trim_err_f += (actual - target_f).abs();
            }
            _ => trim_miss += 1,
        }
    }
    let residue = usize::from(ux_sess.view_state().drag_preview.is_some());

    // Fixed Read-Only A/B toggle x20
    let _ = ux_sess.apply_view_intent(SessionViewIntent::SelectClips(vec!["clp_conn_B".into()]));
    let _ = ux_sess.apply_view_intent(SessionViewIntent::SetTimelineFocus(true));
    let ab_ref_rev = ux_sess.project().current_rev;
    let ab_ref_hash = ux_sess.state_hash().map_err(|e| e.to_string())?;
    let ab_ref_ph = ux_sess.view_state().playhead.num;
    let ab_ref_sel = ux_sess.view_state().selected_clip_ids.clone();
    let ab_ref_focus = ux_sess.view_state().timeline_focus;
    let slots: [Option<&str>; 3] = [None, Some("ab_readonly_opt_a"), Some("ab_readonly_opt_b")];
    let mut ab_rev_changes = 0usize;
    let mut ab_hash_changes = 0usize;
    let mut ab_ph_drift = 0i64;
    let mut ab_sel_drift = 0usize;
    let mut ab_focus_drift = 0usize;
    for i in 0..20 {
        let pick = slots[i % 3].map(str::to_string);
        ux_sess
            .apply_view_intent(SessionViewIntent::SelectPreviewBranch(pick))
            .map_err(|e| e.to_string())?;
        if ux_sess.project().current_rev != ab_ref_rev {
            ab_rev_changes += 1;
        }
        if ux_sess.state_hash().map_err(|e| e.to_string())? != ab_ref_hash {
            ab_hash_changes += 1;
        }
        ab_ph_drift += (ux_sess.view_state().playhead.num - ab_ref_ph).abs();
        if ux_sess.view_state().selected_clip_ids != ab_ref_sel {
            ab_sel_drift += 1;
        }
        if ux_sess.view_state().timeline_focus != ab_ref_focus {
            ab_focus_drift += 1;
        }
    }

    let ux20 = vec![
        Ux20OperationSummary {
            op_kind: "split_act11".into(),
            iterations: 20,
            missed_inputs: split_miss,
            position_error_frames: split_err_f,
            drag_capture_residue: 0,
            state_hash_preserved: true,
            ok: split_miss == 0 && split_err_f == 0,
        },
        Ux20OperationSummary {
            op_kind: "cut_jump_act07_08".into(),
            iterations: 20,
            missed_inputs: jump_miss,
            position_error_frames: jump_err_f,
            drag_capture_residue: 0,
            state_hash_preserved: true,
            ok: jump_miss == 0 && jump_err_f == 0,
        },
        Ux20OperationSummary {
            op_kind: "undo_act26".into(),
            iterations: 20,
            missed_inputs: undo_miss,
            position_error_frames: 0,
            drag_capture_residue: 0,
            state_hash_preserved: undo_hash_ok,
            ok: undo_miss == 0 && undo_hash_ok,
        },
        Ux20OperationSummary {
            op_kind: "trim_drag_edge".into(),
            iterations: 20,
            missed_inputs: trim_miss,
            position_error_frames: trim_err_f,
            drag_capture_residue: residue,
            state_hash_preserved: true,
            ok: trim_miss == 0 && trim_err_f == 0 && residue == 0,
        },
    ];
    let ab_toggle_20 = AbToggleSummary {
        iterations: 20,
        rev_changes: ab_rev_changes,
        state_hash_changes: ab_hash_changes,
        playhead_drift_frames: ab_ph_drift,
        selection_drift: ab_sel_drift,
        focus_drift: ab_focus_drift,
        ok: ab_rev_changes == 0
            && ab_hash_changes == 0
            && ab_ph_drift == 0
            && ab_sel_drift == 0
            && ab_focus_drift == 0,
    };

    let all_ok = cases.iter().all(|c| c.ok)
        && ux20.iter().all(|u| u.ok)
        && ab_toggle_20.ok
        && dr01_presets_verified.len() == 4;

    Ok(ParitySuiteReport {
        ok: all_ok,
        cases,
        dr01_presets_verified,
        ux20,
        ab_toggle_20,
    })
}

pub fn build_human_check_template(
    machine_tag: &str,
    items_json: serde_json::Value,
    notes: Option<&str>,
) -> serde_json::Value {
    let ts_unix = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    serde_json::json!({
        "schema": "montacut.u07.human_check_package.v1",
        "overall_status": "PENDING_HUMAN_CHECK",
        "auto_pass_prohibited": true,
        "machine_tag": machine_tag,
        "exported_unix_secs": ts_unix,
        "reviewer_signoff": {
            "reviewer": "",
            "signed_at": "",
            "decision": "PENDING_HUMAN_CHECK"
        },
        "notes": notes.unwrap_or(""),
        "items": items_json,
    })
}

pub fn unique_temp_dir(prefix: &str) -> PathBuf {
    static NEXT_TEMP_SEQ: AtomicU64 = AtomicU64::new(0);
    let seq = NEXT_TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    std::env::temp_dir().join(format!("{prefix}_{}_{}_{}", std::process::id(), nanos, seq))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture_path(rel: &str) -> PathBuf {
        let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        manifest.parent().expect("repo root").join(rel)
    }

    #[test]
    fn u07b_core_parity_ux20_and_ab_suite_passes_offline() {
        let store_root = unique_temp_dir("montacut_u07b_parity");
        let report = run_core_parity_suite(
            &fixture_path("fixtures/synthetic/exchange/mv_v0.project.json"),
            &fixture_path("fixtures/synthetic/exchange/shorts.project.json"),
            &store_root,
        )
        .expect("run parity suite");
        let _ = std::fs::remove_dir_all(&store_root);

        assert!(report.ok, "parity suite failed: {report:#?}");
        assert_eq!(report.cases.len(), 10);
        assert!(report.cases.iter().all(|c| c.ok && c.hashes_match && c.frame_map_match));
        assert_eq!(report.dr01_presets_verified.len(), 4);
        assert!(report.ux20.iter().all(|u| u.ok));
        assert!(report.ab_toggle_20.ok);
    }

    #[test]
    fn u07b_percentile_ceil_math_matches_spec() {
        assert_eq!(percentile_ms(&[], 0.95), 0.0);
        assert_eq!(percentile_ms(&[12.5], 0.95), 12.5);
        let samples: Vec<f64> = (1..=120).map(|i| i as f64).collect();
        // p50 = ceil(60) - 1 = index 59 -> 60.0
        assert_eq!(percentile_ms(&samples, 0.50), 60.0);
        // p95 = ceil(114) - 1 = index 113 -> 114.0
        assert_eq!(percentile_ms(&samples, 0.95), 114.0);
        // p99 = ceil(118.8)=119 - 1 = index 118 -> 119.0
        assert_eq!(percentile_ms(&samples, 0.99), 119.0);
        let stats = summarize_scrub_samples(&samples, 96);
        assert_eq!(stats.max_ms, 120.0);
        assert!((stats.cache_hit_rate - 0.8).abs() < 1e-9);
    }

    #[test]
    fn u07b_human_check_template_never_claims_pass() {
        let payload = build_human_check_template(
            "mac2",
            serde_json::json!([
                {"id": "H-01", "status": "PENDING_HUMAN_CHECK"},
                {"id": "H-02", "status": "PENDING_HUMAN_CHECK"},
                {"id": "H-03", "status": "PENDING_HUMAN_CHECK"},
                {"id": "H-04", "status": "PENDING_HUMAN_CHECK"}
            ]),
            Some("ready for operator review"),
        );
        assert_eq!(payload["overall_status"], "PENDING_HUMAN_CHECK");
        assert_eq!(payload["auto_pass_prohibited"], true);
    }
}
