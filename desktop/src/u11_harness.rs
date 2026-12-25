//! DEV-U11a Vertical 9:16 Shorts (1080x1920, 30fps, 450f) E2E harness, LOCK-05 negative guards,
//! separate-process store reopen (`S2 -> S1 -> S0 -> S1 -> S2`), Fit vs Fill 9:16 pixel check,
//! Korean PNG subtitle verification, Dialogue/SFX/BGM multi-track mix+fade, and S-01..S-05 template.

use crate::decoder::{CompositorContext, ProxyDecoderPool};
use crate::render_host::{
    LocalRenderRequest, LocalRenderResponse, execute_local_render, resolve_master_audio_wav,
    resolve_preview_audio_wav,
};
use crate::u08_harness::{
    NegativeCaseResult, ReopenUndoRedoResult, verify_reopen_store_sequence,
};
use montacut_core::FourStateHashes;
use montacut_core::command::{ClipEdge, CommandOutcome, ManualCommand};
use montacut_core::ordered_codes;
use montacut_core::session::Session;
use montacut_core::store::ProjectStore;
use montacut_ir::model::{
    ConflictCode, Crop, DiffReport, MediaKind, PoolStatus, Project, Subtitle, Transform,
};
use montacut_ir::synthetic::SpecimenSpec;
use montacut_ir::time::{RationalTime, TimeRange};
use montacut_ir::validate::validate_project;
use montacut_media::probe::hash_file_streaming;
use montacut_media::proxy::generate_proxy;
use montacut_media::recipe::CompareMode;
use montacut_media::render::{EncodePreset, RenderOptions, render_project_local};
use montacut_media::synthetic::{
    build_real_shorts_project, generate_shorts_fixtures, generate_solid_testsrc_mp4,
};
use montacut_media::verify::{
    ForbiddenToneCheck, decode_frame_rect_rgb24, extract_wav_pcm_bytes,
    measure_goertzel_amplitude, measure_pcm_rms_and_peak, measure_wav_rms_and_peak,
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct U11HumanCheckItemDto {
    pub id: String,
    pub title: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct U11ShortsEditAndNegativeReport {
    pub ok: bool,
    pub init_valid: bool,
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub total_frames: i64,
    pub s0_hashes: FourStateHashes,
    pub s1_hashes: FourStateHashes,
    pub s2_hashes: FourStateHashes,
    pub undo_redo_roundtrip_ok: bool,
    pub reopen_check: ReopenUndoRedoResult,
    pub negative_cases: Vec<NegativeCaseResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct U11ShortsE2eReport {
    pub ok: bool,
    pub work_root: String,
    pub cache_dir: String,
    pub out_dir: String,
    pub master_wav_is_none: bool,
    pub preview_mix_wav: Option<String>,
    pub fit_top_bar_luma: u32,
    pub fill_top_bar_red: u8,
    pub fill_bottom_bar_red: u8,
    pub subtitle_white_pixels_with: usize,
    pub subtitle_white_pixels_without: usize,
    pub audio_rms: f64,
    pub audio_peak: i32,
    pub fade_in_ratio: f64,
    pub dialogue_330hz_amp: f64,
    pub sfx_1000hz_amp: f64,
    pub bgm_165hz_amp: f64,
    pub forbidden_tones_hz: Vec<ForbiddenToneCheck>,
    pub edit_and_negatives: U11ShortsEditAndNegativeReport,
    pub sw_render: LocalRenderResponse,
    pub hw_render: LocalRenderResponse,
    pub human_checks: Vec<U11HumanCheckItemDto>,
}

pub fn default_u11_human_checks() -> Vec<U11HumanCheckItemDto> {
    vec![
        U11HumanCheckItemDto {
            id: "S-01".into(),
            title: "실제 낙원당구장 쇼츠 원본 1개 스튜디오 스테이징 및 9:16 리프레임 시각 구도 확인".into(),
            status: "PENDING_HUMAN_CHECK".into(),
        },
        U11HumanCheckItemDto {
            id: "S-02".into(),
            title: "한글 자막 줄바꿈·Safe Area 여백·가독성·IME 입력 실감 확인".into(),
            status: "PENDING_HUMAN_CHECK".into(),
        },
        U11HumanCheckItemDto {
            id: "S-03".into(),
            title: "대화/효과음/BGM 다중 트랙 믹싱 밸런스·페이드 청취 및 가이드 미노출 확인".into(),
            status: "PENDING_HUMAN_CHECK".into(),
        },
        U11HumanCheckItemDto {
            id: "S-04".into(),
            title: "프리뷰 vs 실렌더 9:16 결과물(SwBitExact/HwDecodeExact) 컷 전환 0f 체감 동기 확인".into(),
            status: "PENDING_HUMAN_CHECK".into(),
        },
        U11HumanCheckItemDto {
            id: "S-05".into(),
            title: "LOCK-05 상대 타이밍 보호 규칙 체감 및 수동 Undo/Redo 복원 확인".into(),
            status: "PENDING_HUMAN_CHECK".into(),
        },
    ]
}

pub fn build_u11_human_check_template(
    machine_tag: &str,
    items: &[U11HumanCheckItemDto],
    notes: Option<&str>,
) -> serde_json::Value {
    let source = if items.is_empty() {
        default_u11_human_checks()
    } else {
        items.to_vec()
    };
    let enforced: Vec<U11HumanCheckItemDto> = source
        .into_iter()
        .map(|mut item| {
            item.status = "PENDING_HUMAN_CHECK".into();
            item
        })
        .collect();
    serde_json::json!({
        "unit": "DEV-U11a",
        "machine_tag": machine_tag,
        "overall_status": "PENDING_HUMAN_CHECK",
        "automated_replacement_prohibited": true,
        "notes": notes.unwrap_or(""),
        "items": enforced,
    })
}

fn fr30(a: i64, b: i64) -> TimeRange {
    TimeRange::new(RationalTime::frames(a, 30), RationalTime::frames(b, 30)).unwrap()
}

fn check_committed_u11(
    case_id: &str,
    base_project: &Project,
    cmd: ManualCommand,
    detail: &str,
) -> Result<NegativeCaseResult, String> {
    let mut sess = Session::new(base_project.clone());
    let before = sess.four_state_hashes().map_err(|e| e.to_string())?;
    let outcome = sess.execute_manual(cmd).map_err(|e| e.to_string())?;
    let after = sess.four_state_hashes().map_err(|e| e.to_string())?;
    match outcome {
        CommandOutcome::Committed { .. } => Ok(NegativeCaseResult {
            case_id: case_id.into(),
            ok: before != after,
            expected_code: "COMMITTED".into(),
            observed_codes: vec!["COMMITTED".into()],
            state_unchanged: false,
            detail: detail.into(),
        }),
        other => Ok(NegativeCaseResult {
            case_id: case_id.into(),
            ok: false,
            expected_code: "COMMITTED".into(),
            observed_codes: vec![format!("unexpected:{other:?}")],
            state_unchanged: before == after,
            detail: detail.into(),
        }),
    }
}

fn check_rejected_u11(
    case_id: &str,
    base_project: &Project,
    expected_code: Option<ConflictCode>,
    cmd: ManualCommand,
    detail: &str,
) -> Result<NegativeCaseResult, String> {
    let mut sess = Session::new(base_project.clone());
    let before = sess.four_state_hashes().map_err(|e| e.to_string())?;
    let outcome = sess.execute_manual(cmd).map_err(|e| e.to_string())?;
    let after = sess.four_state_hashes().map_err(|e| e.to_string())?;
    let state_unchanged = before == after;

    match outcome {
        CommandOutcome::Rejected { diagnostics, .. } => {
            let codes: Vec<String> = diagnostics
                .iter()
                .flat_map(|d| ordered_codes(&d.diagnostic))
                .map(|c| c.as_str().into())
                .collect();
            let code_ok = match expected_code {
                Some(exp) => diagnostics
                    .iter()
                    .any(|d| ordered_codes(&d.diagnostic).contains(&exp)),
                None => !codes.is_empty(),
            };
            Ok(NegativeCaseResult {
                case_id: case_id.into(),
                ok: code_ok && state_unchanged,
                expected_code: expected_code
                    .map(|c| c.as_str().into())
                    .unwrap_or_else(|| "ANY_LOCK_OR_CONFLICT".into()),
                observed_codes: codes,
                state_unchanged,
                detail: detail.into(),
            })
        }
        other => Ok(NegativeCaseResult {
            case_id: case_id.into(),
            ok: false,
            expected_code: expected_code
                .map(|c| c.as_str().into())
                .unwrap_or_else(|| "ANY_LOCK_OR_CONFLICT".into()),
            observed_codes: vec![format!("unexpected:{other:?}")],
            state_unchanged,
            detail: detail.into(),
        }),
    }
}

fn diff_report_all_pass(diff: &DiffReport) -> bool {
    let inv = &diff.invariants_check;
    diff.first_mismatch.is_none()
        && inv.outside_allowed_range_frame_diffs == 0
        && inv.cumulative_lock_violations == 0
        && inv.locked_clip_id_changes == 0
        && inv.gap_frames_introduced == 0
        && inv.overlap_frames_introduced == 0
        && inv.freeze_pad_frames_introduced == 0
        && inv.reverse_ripple_events == 0
        && inv.duration_delta_frames == 0
        && inv.unapproved_speed_changes == 0
        && inv.unconfirmed_new_flash_frames_detected == 0
        && inv.unusable_take_selected == 0
        && inv.embedded_video_audio_unmuted == 0
        && inv.guide_audio_export_leaks == 0
        && inv.master_audio_integrity_equal
        && inv.all_tracks_outside_allowed_hash_equal
}

fn verify_committed_outcome(outcome: CommandOutcome, label: &str) -> Result<(), String> {
    match outcome {
        CommandOutcome::Committed { diff_report, .. } => {
            if !diff_report_all_pass(&diff_report) {
                return Err(format!(
                    "{label}: diff invariants failed: first_mismatch={:?}, invariants={:?}",
                    diff_report.first_mismatch, diff_report.invariants_check
                ));
            }
            Ok(())
        }
        other => Err(format!("{label}: expected Committed, got {other:?}")),
    }
}

fn apply_committed(session: &mut Session, cmd: ManualCommand, label: &str) -> Result<(), String> {
    let outcome = session.execute_manual(cmd).map_err(|e| e.to_string())?;
    verify_committed_outcome(outcome, label)
}

pub fn run_shorts_s0_s2_and_negatives(
    s0_project: &Project,
    store_dir: &Path,
    desktop_bin: Option<&Path>,
) -> Result<(U11ShortsEditAndNegativeReport, Project), String> {
    let init_valid = validate_project(s0_project).is_empty();
    if store_dir.exists() {
        std::fs::remove_dir_all(store_dir).map_err(|e| e.to_string())?;
    }

    let mut session = Session::new(s0_project.clone());
    let (store, _) =
        ProjectStore::init_handle(store_dir, &session).map_err(|e| format!("init_handle: {e}"))?;

    // Build baseline S0 mix+subtitle state, then commit S1 (9:16 Fill) and S2 (subtitle update)
    // in two distinct ProjectStore generations so separate-process reopen checks S2 -> S1 -> S0.
    drop(session);
    drop(store);
    if store_dir.exists() {
        std::fs::remove_dir_all(store_dir).map_err(|e| e.to_string())?;
    }

    // Re-init fresh ProjectStore cleanly so Undo/Redo generation count is exact (`S0` rev0 -> `S1` -> `S2`).
    let mut sess_s1 = Session::new(s0_project.clone());
    apply_committed(
        &mut sess_s1,
        ManualCommand::SetClipAudioMix {
            clip_id: "clp_dialogue".into(),
            gain_milli_db: 0,
            muted: false,
            fade_in_frames: 5,
            fade_out_frames: 5,
        },
        "S0.1 dialogue",
    )?;
    apply_committed(
        &mut sess_s1,
        ManualCommand::SetClipAudioMix {
            clip_id: "clp_sfx_hit".into(),
            gain_milli_db: -3_000,
            muted: false,
            fade_in_frames: 2,
            fade_out_frames: 2,
        },
        "S0.2 sfx",
    )?;
    apply_committed(
        &mut sess_s1,
        ManualCommand::SetClipAudioMix {
            clip_id: "clp_bgm".into(),
            gain_milli_db: -6_000,
            muted: false,
            fade_in_frames: 15,
            fade_out_frames: 15,
        },
        "S0.3 bgm",
    )?;
    apply_committed(
        &mut sess_s1,
        ManualCommand::AddSubtitle {
            subtitle: Subtitle {
                subtitle_id: "sub_03_ko".into(),
                track_id: "trk_sub".into(),
                tl_range: fr30(360, 440),
                text: "세 번째 줄까지\n한글 자막이\n선명하게 들어간다".into(),
                language: "ko".into(),
                font_sha256: None,
                style: None,
            },
        },
        "S0.4 subtitle",
    )?;
    let base_s0_project = sess_s1.project().clone();
    let mut tracked_session = Session::new(base_s0_project);
    let (mut store, _) =
        ProjectStore::init_handle(store_dir, &tracked_session).map_err(|e| e.to_string())?;
    let base_hashes = tracked_session.four_state_hashes().map_err(|e| e.to_string())?;

    // Commit S1 via ProjectStore (single undo step: 9:16 Fill transform).
    let s1_outcome = store
        .commit_manual(
            &mut tracked_session,
            ManualCommand::SetClipTransform {
                clip_id: "clp_ending".into(),
                transform: Transform {
                    scale_x_micro: 3_160_494,
                    scale_y_micro: 3_160_494,
                    x_micro: -30_000,
                    ..Transform::identity()
                },
            },
            false,
        )
        .map_err(|e| format!("store commit S1 (S1_FILL_916): {e}"))?;
    verify_committed_outcome(s1_outcome, "S1_FILL_916")?;
    let s1_hashes = tracked_session.four_state_hashes().map_err(|e| e.to_string())?;

    // Commit S2 via ProjectStore (single undo step: Korean subtitle timing/text update).
    let s2_outcome = store
        .commit_manual(
            &mut tracked_session,
            ManualCommand::UpdateSubtitle {
                subtitle_id: "sub_03_ko".into(),
                new_tl_range: fr30(365, 445),
                new_text: "세 번째 줄까지\n한글 자막 세이프존\n실시간 확인 완료".into(),
                new_style: None,
            },
            false,
        )
        .map_err(|e| format!("store commit S2 (S2_SUB_UPDATE): {e}"))?;
    verify_committed_outcome(s2_outcome, "S2_SUB_UPDATE")?;
    let s2_hashes = tracked_session.four_state_hashes().map_err(|e| e.to_string())?;

    let u1 = store
        .commit_undo(&mut tracked_session, false)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "missing S2 undo".to_string())?;
    let r1 = store
        .commit_redo(&mut tracked_session, false)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "missing S2 redo".to_string())?;
    let undo_redo_roundtrip_ok = u1.state_hash == s1_hashes.state_hash && r1.state_hash == s2_hashes.state_hash;

    store
        .save_generation(&tracked_session)
        .map_err(|e| format!("save_generation: {e}"))?;
    let s2_project = tracked_session.project().clone();
    drop(store);

    let reopen_check = if let Some(bin) = desktop_bin.filter(|p| p.is_file()) {
        let rep_path = store_dir.join("u11_reopen_report.json");
        let status = Command::new(bin)
            .args([
                "--verify-reopen-store",
                &store_dir.to_string_lossy(),
                &rep_path.to_string_lossy(),
            ])
            .status()
            .map_err(|e| format!("spawn reopen subprocess: {e}"))?;
        if !status.success() {
            return Err(format!("reopen subprocess exited with {status}"));
        }
        let raw = std::fs::read(&rep_path).map_err(|e| e.to_string())?;
        serde_json::from_slice::<ReopenUndoRedoResult>(&raw).map_err(|e| e.to_string())?
    } else {
        verify_reopen_store_sequence(store_dir, false)?
    };

    let reopen_ok = reopen_check.ok
        && reopen_check.v2_open == s2_hashes
        && reopen_check.v1_after_undo == s1_hashes
        && reopen_check.v0_after_undo == base_hashes
        && reopen_check.v1_after_redo == s1_hashes
        && reopen_check.v2_after_redo == s2_hashes;

    let negative_cases = vec![
        check_rejected_u11(
            "LOCK05-1-SPEAKER",
            &s2_project,
            None,
            ManualCommand::DeleteClip {
                clip_id: "clp_speaker".into(),
                ripple: false,
            },
            "LOCK-05 protects speaker slot against deletion",
        )?,
        check_rejected_u11(
            "LOCK05-2-DIALOGUE-END",
            &s2_project,
            None,
            ManualCommand::TrimEdge {
                clip_id: "clp_dialogue".into(),
                edge: ClipEdge::End,
                new_time: RationalTime::frames(135, 30),
                ripple: false,
            },
            "LOCK-05 protects dialogue_end anchor at 150f",
        )?,
        check_rejected_u11(
            "LOCK05-3-PAUSE-GAP",
            &s2_project,
            None,
            ManualCommand::TrimEdge {
                clip_id: "clp_speaker".into(),
                edge: ClipEdge::End,
                new_time: RationalTime::frames(170, 30),
                ripple: false,
            },
            "LOCK-05 preserves min 30f pause [150, 180)",
        )?,
        check_rejected_u11(
            "LOCK05-4-REVERSAL",
            &s2_project,
            None,
            ManualCommand::DeleteClip {
                clip_id: "clp_reversal".into(),
                ripple: false,
            },
            "LOCK-05 protects reversal cut [180, 210)",
        )?,
        check_committed_u11(
            "POS-5-GUIDE-AUDIO-UNMUTE",
            &s2_project,
            ManualCommand::SetClipAudioMix {
                clip_id: "clp_vocal_guide".into(),
                gain_milli_db: 0,
                muted: false,
                fade_in_frames: 0,
                fade_out_frames: 0,
            },
            "Unmuting AudioVocalGuide commits (preview-only guide, auto-excluded from output)",
        )?,
        check_rejected_u11(
            "NEG-6-EXCESSIVE-GAIN",
            &s2_project,
            Some(ConflictCode::GapOrDuration),
            ManualCommand::SetClipAudioMix {
                clip_id: "clp_bgm".into(),
                gain_milli_db: 30_000,
                muted: false,
                fade_in_frames: 0,
                fade_out_frames: 0,
            },
            "Gain above +24dB rejected cleanly",
        )?,
        check_rejected_u11(
            "NEG-7-INVALID-CROP",
            &s2_project,
            Some(ConflictCode::GapOrDuration),
            ManualCommand::SetClipTransform {
                clip_id: "clp_ending".into(),
                transform: Transform {
                    crop: Crop {
                        top_micro: 0,
                        right_micro: 600_000,
                        bottom_micro: 0,
                        left_micro: 500_000,
                    },
                    ..Transform::identity()
                },
            },
            "Horizontal crop sum >= 1.0 rejected cleanly",
        )?,
    ];

    let all_negs_ok = negative_cases.iter().all(|n| n.ok);
    let seq = &s0_project.timeline.sequence;
    let total_frames = seq
        .target_duration
        .frame_index(seq.fps.num, seq.fps.den)
        .unwrap_or(0);

    let report = U11ShortsEditAndNegativeReport {
        ok: init_valid && undo_redo_roundtrip_ok && reopen_ok && all_negs_ok,
        init_valid,
        width: seq.width,
        height: seq.height,
        fps: seq.fps.num,
        total_frames,
        s0_hashes: base_hashes,
        s1_hashes,
        s2_hashes,
        undo_redo_roundtrip_ok,
        reopen_check,
        negative_cases,
    };

    Ok((report, s2_project))
}

pub fn run_u11_shorts_e2e(
    work_root: &Path,
    cache_dir: &Path,
    out_dir: &Path,
    desktop_bin: Option<&Path>,
) -> Result<U11ShortsE2eReport, String> {
    std::fs::create_dir_all(work_root).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(cache_dir).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(out_dir).map_err(|e| e.to_string())?;

    let spec_path = Path::new("fixtures/synthetic/spec/shorts.spec.json");
    let spec_text = std::fs::read_to_string(spec_path)
        .map_err(|e| format!("read {}: {e}", spec_path.display()))?;
    let spec = SpecimenSpec::parse(&spec_text)?;

    let media_root = work_root.join("media");
    let (_, ingest) = generate_shorts_fixtures(&media_root, &spec, true)
        .map_err(|e| format!("generate_shorts_fixtures: {e}"))?;
    let mut s0_project = build_real_shorts_project(&spec, &ingest);

    // Replace `ast_ending` with a genuine 1920x1080 (16:9) MP4 so Fit vs Fill 9:16 is measurable.
    let src_16x9_rel = "src/vid/ast_ending_16x9.mp4";
    let src_16x9_abs = media_root.join(src_16x9_rel);
    if let Some(p) = src_16x9_abs.parent() {
        std::fs::create_dir_all(p).map_err(|e| e.to_string())?;
    }
    generate_solid_testsrc_mp4(
        &src_16x9_abs,
        1920,
        1080,
        30,
        180,
        15360,
        [220, 64, 48],
        None,
        true,
    )
    .map_err(|e| format!("generate 1920x1080 MP4: {e}"))?;
    let src_16x9_sha = hash_file_streaming(&src_16x9_abs).map_err(|e| e.to_string())?;
    if let Some(a) = s0_project.assets.iter_mut().find(|a| a.asset_id == "ast_ending") {
        a.rel_path = src_16x9_rel.into();
        a.content_sha256 = src_16x9_sha;
    }

    // Fit mode render on untouched S0 (`clp_ending` identity) verifies letterbox bar at top.
    let fit_dir = out_dir.join("fit_baseline");
    std::fs::create_dir_all(&fit_dir).map_err(|e| e.to_string())?;
    let fit_art = render_project_local(
        &s0_project,
        &media_root,
        &fit_dir.join("fit.mp4"),
        &fit_dir.join("fit.wav"),
        None,
        RenderOptions {
            compare_mode: CompareMode::SwBitExact,
            preset: EncodePreset::Veryfast,
        },
    )
    .map_err(|e| format!("fit render: {e}"))?;
    let fit_top_bar = decode_frame_rect_rgb24(&fit_art.out_mp4, 300, 520, 16, 16, 16)
        .map_err(|e| e.to_string())?;
    let fit_top_bar_luma: u32 =
        fit_top_bar.iter().map(|&b| b as u32).sum::<u32>() / (fit_top_bar.len() as u32);

    let store_dir = out_dir.join("shorts_store");
    let (edit_and_negatives, s2_project) =
        run_shorts_s0_s2_and_negatives(&s0_project, &store_dir, desktop_bin)?;

    // Generate proxies for all active video assets so CompositorContext compares preview vs output 0f cuts.
    let fps = s2_project.timeline.sequence.fps;
    for asset in &s2_project.assets {
        if asset.media_kind == MediaKind::Video && asset.pool_status == PoolStatus::ActiveValid {
            let src_abs = media_root.join(&asset.rel_path);
            let _ = generate_proxy(&src_abs, asset, fps, cache_dir);
        }
    }

    let pool = Arc::new(ProxyDecoderPool::empty(false));
    pool.register_project_assets_with_roots(
        &s2_project,
        Some(&media_root),
        &[cache_dir.to_path_buf(), media_root.clone()],
    );
    let compositor = CompositorContext::from_decoders(Arc::clone(&pool));
    let allowed_roots = [cache_dir.to_path_buf(), out_dir.to_path_buf(), work_root.to_path_buf()];

    let master_wav_is_none = resolve_master_audio_wav(&s2_project, Some(&media_root)).is_none();
    let preview_mix_wav = resolve_preview_audio_wav(&s2_project, Some(&media_root), cache_dir)
        .map(|p| p.display().to_string());

    let sw_out = out_dir.join("sw_bitexact");
    let (sw_code, sw_render) = execute_local_render(
        &s2_project,
        &media_root,
        &compositor,
        &sw_out,
        &allowed_roots,
        &LocalRenderRequest {
            compare_mode: Some("sw-bitexact".into()),
            preset: Some("veryfast".into()),
            out_dir: None,
            dual_verify: Some(true),
            verify_replay: Some(true),
            compare_preview: Some(true),
        export_settings: None,
        effect_recipes: None,
        range_start_frame: None,
        range_end_frame: None,
},
    );

    let hw_out = out_dir.join("hw_decode_exact");
    let (hw_code, hw_render) = execute_local_render(
        &s2_project,
        &media_root,
        &compositor,
        &hw_out,
        &allowed_roots,
        &LocalRenderRequest {
            compare_mode: Some("hw-decode-exact".into()),
            preset: Some("medium".into()),
            out_dir: None,
            dual_verify: Some(true),
            verify_replay: Some(false),
            compare_preview: Some(true),
        export_settings: None,
        effect_recipes: None,
        range_start_frame: None,
        range_end_frame: None,
},
    );

    // Sample rendered pixels for Fill 9:16 borders and Korean subtitles.
    let sw_mp4 = PathBuf::from(&sw_render.run_a_mp4);
    let sw_wav = PathBuf::from(&sw_render.run_a_wav);

    let fill_top = decode_frame_rect_rgb24(&sw_mp4, 300, 520, 16, 16, 16).map_err(|e| e.to_string())?;
    let fill_bot = decode_frame_rect_rgb24(&sw_mp4, 300, 520, 1890, 16, 16).map_err(|e| e.to_string())?;
    let fill_top_bar_red = fill_top[0];
    let fill_bottom_bar_red = fill_bot[0];

    let no_sub = decode_frame_rect_rgb24(&sw_mp4, 240, 240, 1300, 600, 260).map_err(|e| e.to_string())?;
    let with_sub = decode_frame_rect_rgb24(&sw_mp4, 400, 240, 1300, 600, 260).map_err(|e| e.to_string())?;
    let subtitle_white_pixels_with = with_sub
        .chunks_exact(3)
        .filter(|px| px[0] > 210 && px[1] > 210 && px[2] > 210)
        .count();
    let subtitle_white_pixels_without = no_sub
        .chunks_exact(3)
        .filter(|px| px[0] > 210 && px[1] > 210 && px[2] > 210)
        .count();

    let (audio_rms, audio_peak) = measure_wav_rms_and_peak(&sw_wav).map_err(|e| e.to_string())?;
    let (sr, _, pcm) = extract_wav_pcm_bytes(&sw_wav).map_err(|e| e.to_string())?;
    let dialogue_330hz_amp = measure_goertzel_amplitude(&pcm, sr, 330.0);
    let sfx_1000hz_amp = measure_goertzel_amplitude(&pcm, sr, 1000.0);
    let bgm_165hz_amp = measure_goertzel_amplitude(&pcm, sr, 165.0);
    let (early_rms, _) = measure_pcm_rms_and_peak(&pcm[..(3200 * 4).min(pcm.len())]);
    let (mid_rms, _) = measure_pcm_rms_and_peak(&pcm[(48000 * 4).min(pcm.len())..(96000 * 4).min(pcm.len())]);
    let fade_in_ratio = if early_rms > 0.0 {
        mid_rms / early_rms
    } else {
        0.0
    };

    let forbidden_tones_hz = sw_render
        .verify_report
        .as_ref()
        .map(|r| r.forbidden_tones_hz.clone())
        .unwrap_or_default();

    let sw_ok = sw_code == 200
        && sw_render.ok
        && sw_render.mp4_bytes_equal == Some(true)
        && sw_render.decoded_video_framemd5_equal == Some(true)
        && sw_render.decoded_audio_pcm_equal == Some(true)
        && sw_render.replay_matches_run_a == Some(true)
        && sw_render
            .preview_vs_output
            .as_ref()
            .is_some_and(|p| p.all_zero_frame_aligned);
    let hw_ok = hw_code == 200
        && hw_render.ok
        && hw_render.decoded_video_framemd5_equal == Some(true)
        && hw_render.decoded_audio_pcm_equal == Some(true)
        && hw_render
            .preview_vs_output
            .as_ref()
            .is_some_and(|p| p.all_zero_frame_aligned);

    let ok = edit_and_negatives.ok
        && master_wav_is_none
        && preview_mix_wav.is_some()
        && fit_top_bar_luma < 20
        && fill_top_bar_red > 120
        && fill_bottom_bar_red > 120
        && subtitle_white_pixels_with > subtitle_white_pixels_without + 150
        && audio_rms > 0.02
        && audio_peak < 32767
        && fade_in_ratio > 1.4
        && dialogue_330hz_amp > 0.02
        && sfx_1000hz_amp > 0.01
        && bgm_165hz_amp > 0.01
        && forbidden_tones_hz.iter().all(|f| f.clean)
        && sw_ok
        && hw_ok;

    let report = U11ShortsE2eReport {
        ok,
        work_root: work_root.display().to_string(),
        cache_dir: cache_dir.display().to_string(),
        out_dir: out_dir.display().to_string(),
        master_wav_is_none,
        preview_mix_wav,
        fit_top_bar_luma,
        fill_top_bar_red,
        fill_bottom_bar_red,
        subtitle_white_pixels_with,
        subtitle_white_pixels_without,
        audio_rms,
        audio_peak,
        fade_in_ratio,
        dialogue_330hz_amp,
        sfx_1000hz_amp,
        bgm_165hz_amp,
        forbidden_tones_hz,
        edit_and_negatives,
        sw_render,
        hw_render,
        human_checks: default_u11_human_checks(),
    };

    let rep_bytes = serde_json::to_vec_pretty(&report).map_err(|e| e.to_string())?;
    std::fs::write(out_dir.join("u11_shorts_e2e_report.json"), rep_bytes).map_err(|e| e.to_string())?;
    // Hash check snapshot is written cleanly if needed; no inputs mutated outside `work_root`.
    let _ = BTreeMap::<String, String>::new();

    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use montacut_ir::synthetic::build_shorts;
    use std::sync::atomic::{AtomicU64, Ordering};

    #[test]
    fn u11_shorts_s0_s2_reopen_negatives_offline() {
        static NEXT_U11_DIR_ID: AtomicU64 = AtomicU64::new(0);
        let seq = NEXT_U11_DIR_ID.fetch_add(1, Ordering::Relaxed);
        let base = std::env::temp_dir().join(format!(
            "montacut_u11_offline_test_{}_{}",
            std::process::id(),
            seq
        ));
        let _ = std::fs::remove_dir_all(&base);
        let store = base.join("store");
        std::fs::create_dir_all(&base).unwrap();

        let spec_path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .join("fixtures/synthetic/spec/shorts.spec.json");
        let spec_text = std::fs::read_to_string(spec_path).unwrap();
        let spec = SpecimenSpec::parse(&spec_text).unwrap();
        let s0 = build_shorts(&spec);

        let (rep, _s2) =
            run_shorts_s0_s2_and_negatives(&s0, &store, None).expect("u11 s0..s2 & negatives");
        assert!(rep.ok, "unexpected u11 report failure: {rep:?}");
        assert_eq!((rep.width, rep.height, rep.fps, rep.total_frames), (1080, 1920, 30, 450));
        assert!(rep.undo_redo_roundtrip_ok);
        assert!(rep.reopen_check.ok);
        assert_eq!(rep.negative_cases.len(), 7);
        for neg in &rep.negative_cases {
            assert!(neg.ok, "negative failed: {neg:?}");
        }
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn u11_human_checks_stay_pending_human_check() {
        let checks = default_u11_human_checks();
        assert_eq!(checks.len(), 5);
        assert!(checks.iter().all(|c| c.status == "PENDING_HUMAN_CHECK"));

        let spoofed: Vec<_> = checks
            .into_iter()
            .map(|mut c| {
                c.status = "PASS".into();
                c
            })
            .collect();
        let payload = build_u11_human_check_template("mac2-muse", &spoofed, None);
        assert_eq!(payload["overall_status"], "PENDING_HUMAN_CHECK");
        for item in payload["items"].as_array().unwrap() {
            assert_eq!(item["status"], "PENDING_HUMAN_CHECK");
        }
    }
}
