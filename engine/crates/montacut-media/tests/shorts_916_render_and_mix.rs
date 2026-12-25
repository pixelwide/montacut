mod common;

use common::{ensure_clean_dir, load_shorts_spec, u05_cache_root};
use montacut_core::{CommandOutcome, ManualCommand, Session};
use montacut_ir::model::{ConflictCode, DiffReport, Subtitle, Transform};
use montacut_ir::time::{RationalTime, TimeRange};
use montacut_media::MediaError;
use montacut_media::probe::hash_file_streaming;
use montacut_media::recipe::{CompareMode, build_render_recipe, check_pre_render_gate};
use montacut_media::render::{EncodePreset, RenderOptions, render_project_local};
use montacut_media::synthetic::{
    build_real_shorts_project, generate_shorts_fixtures, generate_solid_testsrc_mp4,
};
use montacut_media::verify::{
    VerifyRenderConfig, decode_frame_rect_rgb24, extract_wav_pcm_bytes, measure_goertzel_amplitude,
    measure_pcm_rms_and_peak, measure_wav_rms_and_peak, verify_render_pair,
};
use std::fs;

fn frames30(a: i64, b: i64) -> TimeRange {
    TimeRange::new(RationalTime::frames(a, 30), RationalTime::frames(b, 30)).unwrap()
}

fn assert_diff_report_all_pass(diff: &DiffReport, label: &str) {
    let inv = &diff.invariants_check;
    assert_eq!(inv.outside_allowed_range_frame_diffs, 0, "{label}: outside_allowed_range_frame_diffs");
    assert_eq!(inv.cumulative_lock_violations, 0, "{label}: cumulative_lock_violations");
    assert_eq!(inv.locked_clip_id_changes, 0, "{label}: locked_clip_id_changes");
    assert_eq!(inv.gap_frames_introduced, 0, "{label}: gap_frames_introduced");
    assert_eq!(inv.overlap_frames_introduced, 0, "{label}: overlap_frames_introduced");
    assert_eq!(inv.freeze_pad_frames_introduced, 0, "{label}: freeze_pad_frames_introduced");
    assert_eq!(inv.reverse_ripple_events, 0, "{label}: reverse_ripple_events");
    assert_eq!(inv.duration_delta_frames, 0, "{label}: duration_delta_frames");
    assert_eq!(inv.unapproved_speed_changes, 0, "{label}: unapproved_speed_changes");
    assert_eq!(inv.unconfirmed_new_flash_frames_detected, 0, "{label}: unconfirmed_new_flash_frames_detected");
    assert_eq!(inv.unusable_take_selected, 0, "{label}: unusable_take_selected");
    assert_eq!(inv.embedded_video_audio_unmuted, 0, "{label}: embedded_video_audio_unmuted");
    assert_eq!(inv.guide_audio_export_leaks, 0, "{label}: guide_audio_export_leaks");
    assert!(inv.master_audio_integrity_equal, "{label}: master_audio_integrity_equal");
    assert!(inv.all_tracks_outside_allowed_hash_equal, "{label}: all_tracks_outside_allowed_hash_equal");
    assert!(
        diff.first_mismatch.is_none(),
        "{label}: expected no mismatch outside allowed ranges, got {:?}",
        diff.first_mismatch
    );
}

fn commit(session: &mut Session, cmd: ManualCommand, label: &str) {
    match session.execute_manual(cmd).unwrap() {
        CommandOutcome::Committed { diff_report, .. } => {
            assert_diff_report_all_pass(&diff_report, label);
        }
        other => panic!("{label}: expected Committed, got {other:?}"),
    }
}

#[test]
fn shorts_916_reframe_korean_subtitles_and_multitrack_audio_mix() {
    let cache = u05_cache_root();
    let media_root = cache.join("synthetic-media/shorts_u11a_916");
    ensure_clean_dir(&media_root);
    let spec = load_shorts_spec();
    let (_, ingest) =
        generate_shorts_fixtures(&media_root, &spec, true).expect("generate isolated Shorts fixtures");
    let mut project = build_real_shorts_project(&spec, &ingest);

    // Replace isolated `ast_ending` with a genuine 1920x1080 (16:9) MP4 so Fit vs Fill 9:16 is measurable.
    let src_16x9_rel = "src/vid/ast_ending_16x9.mp4";
    let src_16x9_abs = media_root.join(src_16x9_rel);
    fs::create_dir_all(src_16x9_abs.parent().unwrap()).unwrap();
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
    .expect("generate 1920x1080 MP4");
    let src_16x9_sha = hash_file_streaming(&src_16x9_abs).unwrap();
    let ending_asset = project
        .assets
        .iter_mut()
        .find(|a| a.asset_id == "ast_ending")
        .unwrap();
    ending_asset.rel_path = src_16x9_rel.into();
    ending_asset.content_sha256 = src_16x9_sha;

    let out_dir = cache.join("renders/shorts_u11a_916");
    ensure_clean_dir(&out_dir);

    // Phase A: Fit (identity) produces black top/bottom letterbox bars on 16:9 -> 9:16 clip `[270, 450)`.
    let fit_art = render_project_local(
        &project,
        &media_root,
        &out_dir.join("fit.mp4"),
        &out_dir.join("fit.wav"),
        None,
        RenderOptions {
            compare_mode: CompareMode::SwBitExact,
            preset: EncodePreset::Veryfast,
        },
    )
    .expect("render Fit 16:9->9:16");
    let fit_top_bar = decode_frame_rect_rgb24(&fit_art.out_mp4, 300, 520, 16, 16, 16).unwrap();
    let fit_top_luma: u32 = fit_top_bar.iter().map(|&b| b as u32).sum::<u32>() / (fit_top_bar.len() as u32);
    assert!(
        fit_top_luma < 20,
        "Fit mode must keep black letterbox bar at top (avg rgb={fit_top_luma})"
    );

    // Phase B: Fill 9:16 + Dialogue/SFX/BGM mix+fade + Korean 3-line subtitle.
    let mut session = Session::new(project);
    commit(
        &mut session,
        ManualCommand::SetClipTransform {
            clip_id: "clp_ending".into(),
            transform: Transform {
                scale_x_micro: 3_160_494,
                scale_y_micro: 3_160_494,
                x_micro: -30_000,
                ..Transform::identity()
            },
        },
        "Fill 9:16 transform on clp_ending",
    );
    commit(
        &mut session,
        ManualCommand::SetClipAudioMix {
            clip_id: "clp_dialogue".into(),
            gain_milli_db: 0,
            muted: false,
            fade_in_frames: 5,
            fade_out_frames: 5,
        },
        "Dialogue mix",
    );
    commit(
        &mut session,
        ManualCommand::SetClipAudioMix {
            clip_id: "clp_sfx_hit".into(),
            gain_milli_db: -3_000,
            muted: false,
            fade_in_frames: 2,
            fade_out_frames: 2,
        },
        "SFX mix",
    );
    commit(
        &mut session,
        ManualCommand::SetClipAudioMix {
            clip_id: "clp_bgm".into(),
            gain_milli_db: -6_000,
            muted: false,
            fade_in_frames: 15,
            fade_out_frames: 15,
        },
        "BGM mix",
    );
    commit(
        &mut session,
        ManualCommand::AddSubtitle {
            subtitle: Subtitle {
                subtitle_id: "sub_03_ko".into(),
                track_id: "trk_sub".into(),
                tl_range: frames30(360, 440),
                text: "세 번째 줄까지\n한글 자막이\n선명하게 들어간다".into(),
                language: "ko".into(),
                font_sha256: None,
                style: None,
            },
        },
        "Korean 3-line subtitle",
    );

    let edited = session.project().clone();
    let recipe = build_render_recipe(&edited).expect("build Shorts recipe");
    assert!(
        !recipe.fonts.is_empty(),
        "recipe.fonts must record active subtitle font identity & sha256"
    );

    let sw_opts = RenderOptions {
        compare_mode: CompareMode::SwBitExact,
        preset: EncodePreset::Veryfast,
    };
    let run_a = render_project_local(
        &edited,
        &media_root,
        &out_dir.join("fill_sw_a.mp4"),
        &out_dir.join("fill_sw_a.wav"),
        Some(&out_dir.join("fill_sw.recipe.json")),
        sw_opts.clone(),
    )
    .expect("Fill SwBitExact A");
    let run_b = render_project_local(
        &edited,
        &media_root,
        &out_dir.join("fill_sw_b.mp4"),
        &out_dir.join("fill_sw_b.wav"),
        None,
        sw_opts,
    )
    .expect("Fill SwBitExact B");
    assert!(!run_a.plan.has_unrendered_subtitles);
    assert!(!run_a.plan.direct_audio_passthrough);

    let report = verify_render_pair(
        &run_a.out_mp4,
        &run_a.out_wav,
        &run_b.out_mp4,
        &run_b.out_wav,
        &edited,
        &recipe,
        &media_root,
        &VerifyRenderConfig {
            mode: Some(CompareMode::SwBitExact),
            master_wav: None,
            forbidden_tones_hz: vec![1320.0, 1760.0],
            check_synthetic_cuts: true,
        },
    )
    .expect("verify_render_pair SwBitExact");
    assert!(
        report.passed,
        "SwBitExact Shorts verification failed: {:?}",
        report.failure_reasons
    );

    // HwDecodeExact dual render & verify (`hw_a` vs `hw_b` under VideoToolbox; never mix SW libx264 vs HW VideoToolbox bitstreams in framemd5).
    let hw_opts = RenderOptions {
        compare_mode: CompareMode::HwDecodeExact,
        preset: EncodePreset::Medium,
    };
    let hw_a = render_project_local(
        &edited,
        &media_root,
        &out_dir.join("fill_hw_a.mp4"),
        &out_dir.join("fill_hw_a.wav"),
        None,
        hw_opts.clone(),
    )
    .expect("Fill HwDecodeExact Run A");
    let hw_b = render_project_local(
        &edited,
        &media_root,
        &out_dir.join("fill_hw_b.mp4"),
        &out_dir.join("fill_hw_b.wav"),
        None,
        hw_opts,
    )
    .expect("Fill HwDecodeExact Run B");
    let hw_rep = verify_render_pair(
        &hw_a.out_mp4,
        &hw_a.out_wav,
        &hw_b.out_mp4,
        &hw_b.out_wav,
        &edited,
        &recipe,
        &media_root,
        &VerifyRenderConfig {
            mode: Some(CompareMode::HwDecodeExact),
            master_wav: None,
            forbidden_tones_hz: vec![1320.0, 1760.0],
            check_synthetic_cuts: true,
        },
    )
    .expect("verify_render_pair HwDecodeExact");
    assert!(
        hw_rep.passed,
        "HwDecodeExact Shorts verification failed: {:?}",
        hw_rep.failure_reasons
    );
    assert!(hw_rep.wav_bytes_equal, "HwDecodeExact wav_bytes_equal");
    assert!(hw_rep.raw_pcm_equal, "HwDecodeExact raw_pcm_equal");
    assert!(
        hw_rep.decoded_video_framemd5_equal,
        "HwDecodeExact decoded_video_framemd5_equal"
    );
    assert!(
        hw_rep.decoded_audio_pcm_equal,
        "HwDecodeExact decoded_audio_pcm_equal"
    );
    assert!(hw_rep.meta_equal, "HwDecodeExact meta_equal");
    assert_eq!(
        hw_rep.cut_boundary_max_frame_diff, 0,
        "HwDecodeExact cut_boundary_max_frame_diff"
    );

    // Cross-mode SW vs HW parity checks across deterministic outputs, metadata, PTS, audio, and 0f cuts.
    assert_eq!(
        hw_rep.run_a.wav_sha256, report.run_a.wav_sha256,
        "SW and HW must produce identical lossless WAV"
    );
    assert_eq!(
        hw_rep.run_a.raw_pcm_sha256, report.run_a.raw_pcm_sha256,
        "SW and HW must produce identical raw PCM"
    );
    assert_eq!(
        hw_rep.run_a.decoded_audio_pcm_sha256, report.run_a.decoded_audio_pcm_sha256,
        "SW and HW must produce identical decoded AAC audio"
    );
    assert_eq!(
        hw_rep.run_a.video_stream_meta, report.run_a.video_stream_meta,
        "SW and HW must have identical video stream metadata & PTS list"
    );
    assert_eq!(
        hw_rep.run_a.audio_stream_meta, report.run_a.audio_stream_meta,
        "SW and HW must have identical audio stream metadata"
    );
    assert_eq!(
        hw_rep.cut_boundaries, report.cut_boundaries,
        "SW and HW must match 0f on every cut boundary"
    );

    // Verify Fill 9:16 removes top/bottom letterbox bars (`r > 120` at y=16 and y=1890)
    // and Korean subtitle renders cleanly on frame 400 vs frame 240 on both SW and HW.
    for (label, mp4_path) in [("SW", &run_a.out_mp4), ("HW", &hw_a.out_mp4)] {
        let fill_top = decode_frame_rect_rgb24(mp4_path, 300, 520, 16, 16, 16).unwrap();
        let fill_bot = decode_frame_rect_rgb24(mp4_path, 300, 520, 1890, 16, 16).unwrap();
        assert!(
            fill_top[0] > 120,
            "{label} Fill 9:16 top bar must contain scaled video, got {:?}",
            &fill_top[0..3]
        );
        assert!(
            fill_bot[0] > 120,
            "{label} Fill 9:16 bottom bar must contain scaled video, got {:?}",
            &fill_bot[0..3]
        );

        let no_sub = decode_frame_rect_rgb24(mp4_path, 240, 240, 1300, 600, 260).unwrap();
        let with_sub = decode_frame_rect_rgb24(mp4_path, 400, 240, 1300, 600, 260).unwrap();
        let bright_white_with_sub = with_sub
            .chunks_exact(3)
            .filter(|px| px[0] > 210 && px[1] > 210 && px[2] > 210)
            .count();
        let bright_white_no_sub = no_sub
            .chunks_exact(3)
            .filter(|px| px[0] > 210 && px[1] > 210 && px[2] > 210)
            .count();
        assert!(
            bright_white_with_sub > bright_white_no_sub + 150,
            "{label} Korean subtitle glyphs should render bright white pixels on frame 400 (with={bright_white_with_sub}, without={bright_white_no_sub})"
        );
    }

    // Verify audio mix non-silence, non-clipping, fade slope, and active tones (Dialogue 330Hz, Sfx 1000Hz, Bgm 165Hz).
    let (wav_rms, wav_peak) = measure_wav_rms_and_peak(&run_a.out_wav).unwrap();
    assert!(wav_rms > 0.02, "expected audible mixed audio, rms={wav_rms}");
    assert!(wav_peak < 32767, "expected non-clipping mix, peak={wav_peak}");

    let (sr, _, pcm) = extract_wav_pcm_bytes(&run_a.out_wav).unwrap();
    assert!(measure_goertzel_amplitude(&pcm, sr, 330.0) > 0.02, "Dialogue 330Hz missing");
    assert!(measure_goertzel_amplitude(&pcm, sr, 1000.0) > 0.01, "SFX 1000Hz missing");
    assert!(measure_goertzel_amplitude(&pcm, sr, 165.0) > 0.01, "BGM 165Hz missing");

    // Check fade-in ramp over first 5 frames (~8000 samples) vs settled level around frame 30.
    let early_bytes = 3200 * 4; // first ~1.3 frames stereo 16-bit
    let mid_start = 48000 * 4;
    let mid_end = 96000 * 4;
    let (early_rms, _) = measure_pcm_rms_and_peak(&pcm[..early_bytes]);
    let (mid_rms, _) = measure_pcm_rms_and_peak(&pcm[mid_start..mid_end]);
    assert!(
        mid_rms > early_rms * 1.4,
        "expected fade-in ramp from early_rms={early_rms:.5} to mid_rms={mid_rms:.5}"
    );

    // Pre-render gate blocks >3-line overflowing Korean subtitle cleanly before FFmpeg.
    let mut bad_sub_proj = edited.clone();
    bad_sub_proj.timeline.subtitles.push(Subtitle {
        subtitle_id: "sub_overflow".into(),
        track_id: "trk_sub".into(),
        tl_range: frames30(400, 450),
        text: "첫째 줄\n둘째 줄\n셋째 줄\n넷째 줄 초과".into(),
        language: "ko".into(),
        font_sha256: None,
        style: None,
    });
    let bad_recipe = build_render_recipe(&bad_sub_proj).unwrap();
    let gate_err = check_pre_render_gate(&bad_sub_proj, &bad_recipe, &media_root).unwrap_err();
    match gate_err {
        MediaError::PreRenderBlocked(diags) => {
            assert!(
                diags.iter().any(|d| {
                    d.diagnostic.primary_code == ConflictCode::GapOrDuration
                        || d.diagnostic
                            .secondary_codes
                            .contains(&ConflictCode::GapOrDuration)
                }),
                "expected GapOrDuration for overflowing subtitle, got {diags:?}"
            );
        }
        other => panic!("expected PreRenderBlocked, got {other:?}"),
    }
}
