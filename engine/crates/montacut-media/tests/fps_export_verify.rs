use montacut_ir::model::{
    AssetRole, AudioLink, Clip, ClipOrigin, CreatedBy, Markers, MediaAsset, MediaKind,
    OutputPolicy, PoolStatus, Project, SCHEMA_VERSION, Sequence, SequenceKind, SyncParent,
    TimelineState, Track, TrackKind, Transform,
};
use montacut_ir::time::{Fps, RationalTime, Speed, TimeRange};
use montacut_media::effect_render::{ExportSettingsInput, build_effect_render_plan};
use montacut_media::probe::{IngestManifest, IngestManifestEntry, ingest_manifest};
use montacut_media::recipe::{CompareMode, build_render_recipe};
use montacut_media::render::{
    EncodePreset, RenderOptions, render_project_local_with_effects,
};
use montacut_media::synthetic::generate_solid_testsrc_mp4;
use montacut_media::verify::{VerifyRenderConfig, verify_render_pair};
use std::fs;
use std::io::Write;
use std::path::Path;

fn write_sine_wav(path: &Path, hz: f64, samples: usize, sr: u32) {
    let mut data = Vec::with_capacity(samples * 4);
    for i in 0..samples {
        let t = i as f64 / sr as f64;
        let s = ((2.0 * std::f64::consts::PI * hz * t).sin() * 0.4 * 32767.0) as i16;
        data.extend_from_slice(&s.to_le_bytes());
        data.extend_from_slice(&s.to_le_bytes());
    }
    let mut f = fs::File::create(path).unwrap();
    f.write_all(b"RIFF").unwrap();
    f.write_all(&((36 + data.len()) as u32).to_le_bytes()).unwrap();
    f.write_all(b"WAVEfmt ").unwrap();
    f.write_all(&16u32.to_le_bytes()).unwrap();
    f.write_all(&1u16.to_le_bytes()).unwrap();
    f.write_all(&2u16.to_le_bytes()).unwrap();
    f.write_all(&sr.to_le_bytes()).unwrap();
    f.write_all(&(sr * 4).to_le_bytes()).unwrap();
    f.write_all(&4u16.to_le_bytes()).unwrap();
    f.write_all(&16u16.to_le_bytes()).unwrap();
    f.write_all(b"data").unwrap();
    f.write_all(&(data.len() as u32).to_le_bytes()).unwrap();
    f.write_all(&data).unwrap();
}

fn frames24(a: i64, b: i64) -> TimeRange {
    TimeRange::new(RationalTime::new(a, 24, 1), RationalTime::new(b, 24, 1)).unwrap()
}

fn samples48(a: i64, b: i64) -> TimeRange {
    TimeRange::new(
        RationalTime::new(a, 48_000, 1),
        RationalTime::new(b, 48_000, 1),
    )
    .unwrap()
}

fn mk_clip(
    clip_id: &str,
    track_id: &str,
    asset: &MediaAsset,
    src_range: TimeRange,
    tl_range: TimeRange,
    muted: bool,
) -> Clip {
    Clip {
        clip_id: clip_id.into(),
        track_id: track_id.into(),
        asset_id: asset.asset_id.clone(),
        role_hint: Some(asset.role),
        sub_role_hint: None,
        src_range,
        tl_range,
        speed: Speed::ONE,
        speed_approved: true,
        freeze_pad_frames: 0,
        freeze_pad_approved: false,
        enabled: true,
        transform: Transform::identity(),
        audio_link: AudioLink {
            linked_audio_clip_id: None,
            gain_milli_db: 0,
            muted,
            l_cut_offset: RationalTime::new(0, 24, 1),
            audio_tail_range: None,
        },
        sync_parent: SyncParent {
            parent_clip_id: None,
            offset: RationalTime::new(0, 24, 1),
        },
        transition_in: None,
        transition_out: None,
        speed_ramp: None,
        origin: ClipOrigin {
            created_by: CreatedBy::Human,
            created_at_rev: 0,
            split_from_clip_id: None,
        },
        effects: Vec::new(),
    }
}

#[test]
fn verify_render_pair_passes_for_24fps_project_exported_to_30fps() {
    let root = std::env::temp_dir().join(format!(
        "montacut-fps-export-verify-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let media_root = root.join("media");
    fs::create_dir_all(media_root.join("src")).unwrap();

    // 150 frames @24fps = 6.25s -> 187.5 frames @30fps -> FFmpeg round=near yields 188.
    let video_frames = 150i64;
    let audio_samples = 300_000usize; // 6.25s @48kHz
    generate_solid_testsrc_mp4(
        &media_root.join("src/video.mp4"),
        320,
        180,
        24,
        video_frames,
        12288,
        [40, 90, 180],
        None,
        true,
    )
    .expect("generate 24fps video");
    write_sine_wav(&media_root.join("src/master.wav"), 440.0, audio_samples, 48_000);

    let sequence = Sequence {
        sequence_id: "seq_fps24".into(),
        name: "24fps project".into(),
        kind: SequenceKind::Mv,
        width: 320,
        height: 180,
        aspect_ratio: "16:9".into(),
        fps: Fps { num: 24, den: 1 },
        audio_sample_rate: 48_000,
        color_space: "bt709".into(),
        target_duration: RationalTime::new(video_frames, 24, 1),
        origin_binding: None,
        template_version: None,
        output_policy: OutputPolicy {
            allowed_audio_roles: vec![AssetRole::MasterAudio],
            embedded_audio_allowed: false,
        },
    };
    let manifest = IngestManifest {
        project_id: "proj_fps24".into(),
        media_root: media_root.clone(),
        sequence: sequence.clone(),
        entries: vec![
            IngestManifestEntry {
                asset_id: "ast_video".into(),
                rel_path: "src/video.mp4".into(),
                media_kind: MediaKind::Video,
                role: AssetRole::Dance,
                sub_role: None,
                source_part_id: None,
                pool_status: PoolStatus::ActiveValid,
                quarantine_reason: None,
                rights_note: "test".into(),
            },
            IngestManifestEntry {
                asset_id: "ast_master".into(),
                rel_path: "src/master.wav".into(),
                media_kind: MediaKind::Audio,
                role: AssetRole::MasterAudio,
                sub_role: None,
                source_part_id: None,
                pool_status: PoolStatus::ActiveValid,
                quarantine_reason: None,
                rights_note: "test".into(),
            },
        ],
    };
    let ingest = ingest_manifest(&manifest).expect("ingest fps fixtures");
    let asset = |id: &str| -> MediaAsset {
        ingest
            .assets
            .iter()
            .find(|a| a.asset_id == id)
            .unwrap()
            .clone()
    };
    let video = asset("ast_video");
    let master = asset("ast_master");
    let project = Project {
        schema_version: SCHEMA_VERSION.into(),
        project_id: "proj_fps24".into(),
        current_rev: 0,
        audit_seq: 0,
        active_branch_id: None,
        assets: ingest.assets,
        segment_tags: Vec::new(),
        timeline: TimelineState {
            overlap_mode: false,
            sequence,
            tracks: vec![
                Track {
                    track_id: "trk_v1".into(),
                    kind: TrackKind::VideoPrimary,
                    order: 0,
                    magnetic_mode: false,
                    muted: false,
                    solo: false,
                    export_enabled: true,
                },
                Track {
                    track_id: "trk_a_master".into(),
                    kind: TrackKind::AudioMaster,
                    order: 1,
                    magnetic_mode: false,
                    muted: false,
                    solo: false,
                    export_enabled: true,
                },
            ],
            clips: vec![
                mk_clip(
                    "clp_video",
                    "trk_v1",
                    &video,
                    frames24(0, video_frames),
                    frames24(0, video_frames),
                    true,
                ),
                mk_clip(
                    "clp_master",
                    "trk_a_master",
                    &master,
                    samples48(0, audio_samples as i64),
                    frames24(0, video_frames),
                    false,
                ),
            ],
            subtitles: Vec::new(),
            markers: Markers {
                beat_grid_status: montacut_ir::model::BeatGridStatus::Missing,
                beats: Vec::new(),
                song_sections: Vec::new(),
                vocal_sync_anchors: Vec::new(),
                dialogue_segments: Vec::new(),
                dialogue_pauses: Vec::new(),
                reversal_points: Vec::new(),
            },
        },
        lock_table: Vec::new(),
        cumulative_protected_set: montacut_ir::model::CumulativeProtectedSet {
            as_of_rev: 0,
            protected_lock_id_set: Vec::new(),
            entries: Vec::new(),
        },
        marker_layer: Default::default(),
    };

    let settings = ExportSettingsInput {
        format: "mp4".into(),
        aspect: Some("16:9".into()),
        width: 320,
        height: 180,
        fps: 30,
        fps_num: None,
        fps_den: None,
        bitrate_mbps: 2.0,
    };
    let effect_plan = build_effect_render_plan(48_000, &settings, &[]).expect("effect plan");
    let opts = RenderOptions {
        compare_mode: CompareMode::SwBitExact,
        preset: EncodePreset::Veryfast,
    };
    let out_dir = root.join("out");
    let a = render_project_local_with_effects(
        &project,
        &media_root,
        &out_dir.join("a.mp4"),
        &out_dir.join("a.wav"),
        None,
        opts.clone(),
        Some(&effect_plan),
    )
    .expect("render A 24->30");
    let b = render_project_local_with_effects(
        &project,
        &media_root,
        &out_dir.join("b.mp4"),
        &out_dir.join("b.wav"),
        None,
        opts,
        Some(&effect_plan),
    )
    .expect("render B 24->30");

    let recipe = build_render_recipe(&project).expect("recipe");
    // Same effective export sequence metadata render_host passes to verification.
    let mut verify_project = project.clone();
    verify_project.timeline.sequence.fps = Fps { num: 30, den: 1 };
    let report = verify_render_pair(
        &a.out_mp4,
        &a.out_wav,
        &b.out_mp4,
        &b.out_wav,
        &verify_project,
        &recipe,
        &media_root,
        &VerifyRenderConfig {
            mode: Some(CompareMode::SwBitExact),
            master_wav: Some(media_root.join("src/master.wav")),
            forbidden_tones_hz: Vec::new(),
            check_synthetic_cuts: false,
        },
    )
    .expect("verify 24->30 render pair must not fail on time representation");
    assert!(
        report.passed,
        "24->30 verification failed: {:?}",
        report.failure_reasons
    );
    assert!(report.meta_equal);
    assert_eq!(report.run_a.video_stream_meta.nb_frames, 188);
    assert_eq!(report.run_a.video_stream_meta.r_frame_rate, Fps { num: 30, den: 1 });
    assert_eq!(report.run_a.audio_stream_meta.wav_sample_count, audio_samples as u64);
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn verify_render_pair_accepts_2997_fractional_fps_and_rounds_samples() {
    let root = std::env::temp_dir().join(format!(
        "montacut-fps-2997-verify-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let media_root = root.join("media");
    fs::create_dir_all(media_root.join("src")).unwrap();

    // 999 frames @ 30000/1001 = 33.333s; audio samples = 1,599,998.4 -> rounded 1,599,998.
    let video_frames = 999i64;
    let fps = Fps { num: 30000, den: 1001 };
    let video_path = media_root.join("src/video2997.mp4");
    let ffmpeg = montacut_media::path_escape::resolve_tool_bin("ffmpeg");
    let status = std::process::Command::new(ffmpeg)
        .args([
            "-y",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=c=0x2864b4:s=160x90:r=30000/1001",
            "-frames:v",
            "999",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-pix_fmt",
            "yuv420p",
            "-threads",
            "1",
        ])
        .arg(&video_path)
        .status()
        .expect("spawn ffmpeg 29.97 fixture");
    assert!(status.success(), "generate 29.97 video fixture");
    let total_samples = fps_samples_rounded_for_test(video_frames, 30000, 1001, 48_000);
    write_sine_wav(
        &media_root.join("src/master.wav"),
        440.0,
        total_samples as usize,
        48_000,
    );

    let sequence = Sequence {
        sequence_id: "seq_2997".into(),
        name: "29.97 project".into(),
        kind: SequenceKind::Mv,
        width: 160,
        height: 90,
        aspect_ratio: "16:9".into(),
        fps,
        audio_sample_rate: 48_000,
        color_space: "bt709".into(),
        target_duration: RationalTime::new(video_frames, fps.num, fps.den),
        origin_binding: None,
        template_version: None,
        output_policy: OutputPolicy {
            allowed_audio_roles: vec![AssetRole::MasterAudio],
            embedded_audio_allowed: false,
        },
    };
    let manifest = IngestManifest {
        project_id: "proj_2997".into(),
        media_root: media_root.clone(),
        sequence: sequence.clone(),
        entries: vec![
            IngestManifestEntry {
                asset_id: "ast_video".into(),
                rel_path: "src/video2997.mp4".into(),
                media_kind: MediaKind::Video,
                role: AssetRole::Dance,
                sub_role: None,
                source_part_id: None,
                pool_status: PoolStatus::ActiveValid,
                quarantine_reason: None,
                rights_note: "test".into(),
            },
            IngestManifestEntry {
                asset_id: "ast_master".into(),
                rel_path: "src/master.wav".into(),
                media_kind: MediaKind::Audio,
                role: AssetRole::MasterAudio,
                sub_role: None,
                source_part_id: None,
                pool_status: PoolStatus::ActiveValid,
                quarantine_reason: None,
                rights_note: "test".into(),
            },
        ],
    };
    let ingest = ingest_manifest(&manifest).expect("ingest 29.97 fixtures");
    let asset = |id: &str| -> MediaAsset {
        ingest
            .assets
            .iter()
            .find(|a| a.asset_id == id)
            .unwrap()
            .clone()
    };
    let video = asset("ast_video");
    let master = asset("ast_master");
    let tl_frames = |a: i64, b: i64| {
        TimeRange::new(
            RationalTime::new(a, fps.num, fps.den),
            RationalTime::new(b, fps.num, fps.den),
        )
        .unwrap()
    };
    let project = Project {
        schema_version: SCHEMA_VERSION.into(),
        project_id: "proj_2997".into(),
        current_rev: 0,
        audit_seq: 0,
        active_branch_id: None,
        assets: ingest.assets,
        segment_tags: Vec::new(),
        timeline: TimelineState {
            overlap_mode: false,
            sequence,
            tracks: vec![
                Track {
                    track_id: "trk_v1".into(),
                    kind: TrackKind::VideoPrimary,
                    order: 0,
                    magnetic_mode: false,
                    muted: false,
                    solo: false,
                    export_enabled: true,
                },
                Track {
                    track_id: "trk_a_master".into(),
                    kind: TrackKind::AudioMaster,
                    order: 1,
                    magnetic_mode: false,
                    muted: false,
                    solo: false,
                    export_enabled: true,
                },
            ],
            clips: vec![
                mk_clip(
                    "clp_video",
                    "trk_v1",
                    &video,
                    tl_frames(0, video_frames),
                    tl_frames(0, video_frames),
                    true,
                ),
                mk_clip(
                    "clp_master",
                    "trk_a_master",
                    &master,
                    samples48(0, total_samples),
                    samples48(0, total_samples),
                    false,
                ),
            ],
            subtitles: Vec::new(),
            markers: Markers {
                beat_grid_status: montacut_ir::model::BeatGridStatus::Missing,
                beats: Vec::new(),
                song_sections: Vec::new(),
                vocal_sync_anchors: Vec::new(),
                dialogue_segments: Vec::new(),
                dialogue_pauses: Vec::new(),
                reversal_points: Vec::new(),
            },
        },
        lock_table: Vec::new(),
        cumulative_protected_set: montacut_ir::model::CumulativeProtectedSet {
            as_of_rev: 0,
            protected_lock_id_set: Vec::new(),
            entries: Vec::new(),
        },
        marker_layer: Default::default(),
    };
    let opts = RenderOptions {
        compare_mode: CompareMode::SwBitExact,
        preset: EncodePreset::Veryfast,
    };
    let out_dir = root.join("out");
    let a = render_project_local_with_effects(
        &project,
        &media_root,
        &out_dir.join("a.mp4"),
        &out_dir.join("a.wav"),
        None,
        opts.clone(),
        None,
    )
    .expect("render 29.97 run A");
    let b = render_project_local_with_effects(
        &project,
        &media_root,
        &out_dir.join("b.mp4"),
        &out_dir.join("b.wav"),
        None,
        opts,
        None,
    )
    .expect("render 29.97 run B");
    let recipe = build_render_recipe(&project).expect("recipe");
    let report = verify_render_pair(
        &a.out_mp4,
        &a.out_wav,
        &b.out_mp4,
        &b.out_wav,
        &project,
        &recipe,
        &media_root,
        &VerifyRenderConfig {
            mode: Some(CompareMode::SwBitExact),
            master_wav: Some(media_root.join("src/master.wav")),
            forbidden_tones_hz: Vec::new(),
            check_synthetic_cuts: false,
        },
    )
    .expect("29.97 verify must not error on fractional samples");
    assert!(
        report.passed,
        "29.97 verification failed: {:?}",
        report.failure_reasons
    );
    assert!(report.meta_equal);
    assert_eq!(report.run_a.video_stream_meta.nb_frames, video_frames);
    assert_eq!(report.run_a.audio_stream_meta.wav_sample_count, total_samples as u64);
    let _ = fs::remove_dir_all(&root);
}

fn fps_samples_rounded_for_test(frames: i64, fps_num: u32, fps_den: u32, sr: u32) -> i64 {
    let num = (frames as i128) * (fps_den as i128) * (sr as i128);
    let den = fps_num as i128;
    let q = num.div_euclid(den);
    let r = num.rem_euclid(den);
    (q + if r * 2 >= den { 1 } else { 0 }) as i64
}
