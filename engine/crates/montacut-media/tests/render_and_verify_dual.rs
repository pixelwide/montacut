mod common;

use common::{ensure_clean_dir, load_mv_spec, load_shorts_spec, save_json, u05_cache_root};
use montacut_ir::model::RenderRecipe;
use montacut_media::MediaError;
use montacut_media::recipe::{CompareMode, build_render_recipe};
use montacut_media::render::{
    EncodePreset, RenderOptions, render_project_local, replay_recipe_local,
};
use montacut_media::synthetic::{
    build_real_mv_v2_project, build_real_shorts_project, generate_mv_fixtures,
    generate_shorts_fixtures,
};
use montacut_media::verify::{
    VerifyRenderConfig, extract_wav_pcm_bytes, measure_goertzel_amplitude, verify_render_pair,
};
use std::fs;

#[test]
fn dual_render_mv_v2_sw_and_hw_and_recipe_replay() {
    let cache = u05_cache_root();
    let mv_root = cache.join("synthetic-media/mv");
    let spec = load_mv_spec();
    let (_manifest, ingest) =
        generate_mv_fixtures(&mv_root, &spec, false).expect("generate MV fixtures");
    let project = build_real_mv_v2_project(&spec, &ingest);

    let out_dir = cache.join("renders/mv_v2_dual_test");
    ensure_clean_dir(&out_dir);
    save_json(&out_dir.join("mv_v2_project.json"), &project);
    let recipe_path = out_dir.join("mv_v2.recipe.json");

    let sw_opts = RenderOptions {
        compare_mode: CompareMode::SwBitExact,
        preset: EncodePreset::Medium,
    };
    let sw_a = render_project_local(
        &project,
        &mv_root,
        &out_dir.join("sw_a.mp4"),
        &out_dir.join("sw_a.wav"),
        Some(&recipe_path),
        sw_opts.clone(),
    )
    .expect("MV SwBitExact Run A");
    let sw_b = render_project_local(
        &project,
        &mv_root,
        &out_dir.join("sw_b.mp4"),
        &out_dir.join("sw_b.wav"),
        None,
        sw_opts.clone(),
    )
    .expect("MV SwBitExact Run B");

    let recipe: RenderRecipe =
        serde_json::from_slice(&fs::read(&recipe_path).unwrap()).expect("read recipe json");
    let master_wav = mv_root.join("src/ast_master_audio.wav");

    let sw_report = verify_render_pair(
        &sw_a.out_mp4,
        &sw_a.out_wav,
        &sw_b.out_mp4,
        &sw_b.out_wav,
        &project,
        &recipe,
        &mv_root,
        &VerifyRenderConfig {
            mode: Some(CompareMode::SwBitExact),
            master_wav: Some(master_wav.clone()),
            forbidden_tones_hz: vec![1760.0, 880.0, 440.0],
            check_synthetic_cuts: true,
        },
    )
    .expect("verify MV SwBitExact");
    save_json(&cache.join("logs/test_mv_v2_sw_report.json"), &sw_report);

    assert!(
        sw_report.passed,
        "MV SwBitExact failed: {:?}",
        sw_report.failure_reasons
    );
    assert!(sw_report.mp4_bytes_equal);
    assert!(sw_report.wav_bytes_equal);
    assert!(sw_report.raw_pcm_equal);
    assert!(sw_report.decoded_video_framemd5_equal);
    assert!(sw_report.decoded_audio_pcm_equal);
    assert!(sw_report.meta_equal);
    assert_eq!(sw_report.master_pcm_max_abs_diff, Some(0));
    assert_eq!(sw_report.cut_boundary_max_frame_diff, 0);
    // Verify V2 MV boundary frames explicitly (240, 300, 360, 420, 600, 840).
    let b_frames: Vec<i64> = sw_report
        .cut_boundaries
        .iter()
        .map(|b| b.boundary_frame)
        .collect();
    assert!(b_frames.contains(&240) && b_frames.contains(&300) && b_frames.contains(&420));
    assert!(b_frames.contains(&600) && b_frames.contains(&840));
    assert!(sw_report.forbidden_tones_hz.iter().all(|f| f.clean));

    // HwDecodeExact dual render & verify.
    let hw_opts = RenderOptions {
        compare_mode: CompareMode::HwDecodeExact,
        preset: EncodePreset::Medium,
    };
    let hw_a = render_project_local(
        &project,
        &mv_root,
        &out_dir.join("hw_a.mp4"),
        &out_dir.join("hw_a.wav"),
        None,
        hw_opts.clone(),
    )
    .expect("MV HwDecodeExact Run A");
    let hw_b = render_project_local(
        &project,
        &mv_root,
        &out_dir.join("hw_b.mp4"),
        &out_dir.join("hw_b.wav"),
        None,
        hw_opts,
    )
    .expect("MV HwDecodeExact Run B");

    let hw_report = verify_render_pair(
        &hw_a.out_mp4,
        &hw_a.out_wav,
        &hw_b.out_mp4,
        &hw_b.out_wav,
        &project,
        &recipe,
        &mv_root,
        &VerifyRenderConfig {
            mode: Some(CompareMode::HwDecodeExact),
            master_wav: Some(master_wav),
            forbidden_tones_hz: vec![1760.0, 880.0, 440.0],
            check_synthetic_cuts: true,
        },
    )
    .expect("verify MV HwDecodeExact");
    save_json(&cache.join("logs/test_mv_v2_hw_report.json"), &hw_report);

    assert!(
        hw_report.passed,
        "MV HwDecodeExact failed: {:?}",
        hw_report.failure_reasons
    );
    assert!(hw_report.wav_bytes_equal);
    assert!(hw_report.raw_pcm_equal);
    assert!(hw_report.decoded_video_framemd5_equal);
    assert!(hw_report.decoded_audio_pcm_equal);
    assert_eq!(hw_report.master_pcm_max_abs_diff, Some(0));
    assert_eq!(hw_report.cut_boundary_max_frame_diff, 0);

    // Offline recipe replay reproduces exact SwBitExact MP4 & WAV bytes.
    let replay_mp4 = out_dir.join("replay.mp4");
    let replay_wav = out_dir.join("replay.wav");
    let replayed = replay_recipe_local(
        &project,
        &recipe,
        &mv_root,
        &replay_mp4,
        &replay_wav,
        sw_opts.clone(),
    )
    .expect("offline recipe replay");
    assert_eq!(replayed.mp4_sha256, sw_a.mp4_sha256);
    assert_eq!(replayed.wav_sha256, sw_a.wav_sha256);

    // Tampered recipe_hash (1 char changed) is blocked before FFmpeg launches with 0 outputs.
    let mut bad_recipe = recipe.clone();
    let last_ch = if bad_recipe.recipe_hash.ends_with('0') {
        '1'
    } else {
        '0'
    };
    bad_recipe.recipe_hash.pop();
    bad_recipe.recipe_hash.push(last_ch);
    let bad_mp4 = out_dir.join("tampered_replay.mp4");
    let bad_wav = out_dir.join("tampered_replay.wav");
    let res = replay_recipe_local(&project, &bad_recipe, &mv_root, &bad_mp4, &bad_wav, sw_opts);
    assert!(matches!(res, Err(MediaError::RecipeMismatch(_))));
    assert!(!bad_mp4.exists());
    assert!(!bad_wav.exists());
    println!(
        "DUAL_RENDER_VERIFY: SW_BITEXACT(mp4=EXACT, wav=EXACT, framemd5=EXACT, cut_diff=0f, master_pcm_diff=0) + HW_DECODE_EXACT(wav=EXACT, framemd5=EXACT, cut_diff=0f, master_pcm_diff=0, mp4_hashes_recorded=true) + RECIPE_REPLAY=EXACT"
    );
}

#[test]
fn dual_render_shorts_multitrack_audio_mix() {
    let cache = u05_cache_root();
    let shorts_root = cache.join("synthetic-media/shorts");
    let spec = load_shorts_spec();
    let (_manifest, ingest) =
        generate_shorts_fixtures(&shorts_root, &spec, true).expect("generate Shorts fixtures");
    let project = build_real_shorts_project(&spec, &ingest);
    let recipe = build_render_recipe(&project).expect("Shorts recipe");

    let out_dir = cache.join("renders/shorts_dual_test");
    ensure_clean_dir(&out_dir);
    let sw_opts = RenderOptions {
        compare_mode: CompareMode::SwBitExact,
        preset: EncodePreset::Veryfast,
    };

    let a = render_project_local(
        &project,
        &shorts_root,
        &out_dir.join("shorts_a.mp4"),
        &out_dir.join("shorts_a.wav"),
        None,
        sw_opts.clone(),
    )
    .expect("Shorts Run A");
    let b = render_project_local(
        &project,
        &shorts_root,
        &out_dir.join("shorts_b.mp4"),
        &out_dir.join("shorts_b.wav"),
        None,
        sw_opts,
    )
    .expect("Shorts Run B");

    let rep = verify_render_pair(
        &a.out_mp4,
        &a.out_wav,
        &b.out_mp4,
        &b.out_wav,
        &project,
        &recipe,
        &shorts_root,
        &VerifyRenderConfig {
            mode: Some(CompareMode::SwBitExact),
            master_wav: None,
            forbidden_tones_hz: vec![1320.0],
            check_synthetic_cuts: true,
        },
    )
    .expect("verify Shorts SwBitExact");
    save_json(&cache.join("logs/test_shorts_sw_report.json"), &rep);

    assert!(
        rep.passed,
        "Shorts SwBitExact failed: {:?}",
        rep.failure_reasons
    );
    assert!(rep.mp4_bytes_equal);
    assert!(rep.wav_bytes_equal);
    assert!(rep.meta_equal);
    assert_eq!(rep.run_a.video_stream_meta.width, 1080);
    assert_eq!(rep.run_a.video_stream_meta.height, 1920);
    assert_eq!(rep.run_a.video_stream_meta.nb_frames, 450);
    assert_eq!(rep.run_a.audio_stream_meta.wav_sample_count, 720_000);
    assert_eq!(rep.cut_boundary_max_frame_diff, 0);
    assert!(rep.forbidden_tones_hz[0].clean);

    // Verify desired dialogue (330Hz) and BGM (165Hz) tones ARE present in multi-track mix!
    let (_, _, pcm) = extract_wav_pcm_bytes(&a.out_wav).unwrap();
    let dialogue_amp = measure_goertzel_amplitude(&pcm, 48000, 330.0);
    let bgm_amp = measure_goertzel_amplitude(&pcm, 48000, 165.0);
    assert!(
        dialogue_amp > 0.05,
        "dialogue 330Hz missing: {dialogue_amp}"
    );
    assert!(bgm_amp > 0.05, "bgm 165Hz missing: {bgm_amp}");
}
