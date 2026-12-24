mod common;

use common::{load_mv_spec, load_shorts_spec, u05_cache_root};
use montacut_ir::model::{
    AssetRole, AssetStatus, AudioLink, BeatGridStatus, Clip, ClipOrigin, CreatedBy,
    CumulativeProtectedSet, LockEntry, Markers, MediaAsset, MediaKind, OutputPolicy, PoolStatus,
    Project, SCHEMA_VERSION, Sequence, SequenceKind, SyncParent, TimelineState, Track, TrackKind,
    Transform,
};
use montacut_ir::time::{Fps, RationalTime, Speed, TimeRange};
use montacut_ir::validate::validate_project;
use montacut_media::probe::{hash_file_streaming, probe_media_file};
use montacut_media::proxy::{
    WAVEFORM_LOD_SAMPLES, generate_proxy, generate_proxy_with_options, generate_waveform,
    load_waveform_lod,
};
use montacut_media::recipe::{CompareMode, build_render_recipe};
use montacut_media::render::{EncodePreset, RenderOptions, render_project_local};
use montacut_media::synthetic::{
    build_real_mv_v2_project, build_real_shorts_project, generate_mv_fixtures,
    generate_shorts_fixtures, generate_vfr_sample,
};
use montacut_media::verify::{VerifyRenderConfig, verify_render_pair};
use montacut_media::vfr::{frame_index_for_cfr_time, source_pts_for_frame};
use std::fs;
use std::process::Command;

#[test]
fn syn_mv_ingest_proxy_waveform_idempotent() {
    let cache = u05_cache_root();
    let media_root = cache.join("synthetic-media/mv");
    let spec = load_mv_spec();

    let (_manifest, ingest) =
        generate_mv_fixtures(&media_root, &spec, true).expect("generate + ingest MV fixtures");
    assert_eq!(ingest.assets.len(), spec.sources.len());

    let project = build_real_mv_v2_project(&spec, &ingest);
    let violations = validate_project(&project);
    assert!(
        violations.is_empty(),
        "MV V2 project failed validate_project: {violations:?}"
    );

    // Confirm all 13 video assets have embedded audio detected and are CFR.
    let video_assets: Vec<&MediaAsset> = project
        .assets
        .iter()
        .filter(|a| a.media_kind == MediaKind::Video)
        .collect();
    assert_eq!(video_assets.len(), 13);
    for va in &video_assets {
        assert!(
            va.embedded_audio_present,
            "video {} should have embedded audio",
            va.asset_id
        );
        assert!(
            va.vfr_pts_map.is_none(),
            "synthetic MV {} should be CFR",
            va.asset_id
        );
        assert_eq!(va.status, AssetStatus::Online);
    }

    // Proxy + waveform generation & 2nd-run byte-identical cache reuse.
    let target_fps = project.timeline.sequence.fps;
    let mut checked_preset_proxy = false;
    for asset in &project.assets {
        let abs = media_root.join(&asset.rel_path);
        match asset.media_kind {
            MediaKind::Video => {
                let (p1, s1) = generate_proxy(&abs, asset, target_fps, &cache).expect("proxy 1");
                assert!(s1.width.max(s1.height) <= 640);
                let sha1 = hash_file_streaming(&p1).unwrap();
                let (p2, s2) = generate_proxy(&abs, asset, target_fps, &cache).expect("proxy 2");
                assert_eq!(p1, p2);
                assert_eq!(s1, s2);
                assert_eq!(sha1, hash_file_streaming(&p2).unwrap());

                if !checked_preset_proxy {
                    let (p540, sc540) = generate_proxy_with_options(
                        &abs, asset, target_fps, &cache, "540p",
                    )
                    .expect("540p proxy");
                    assert_eq!(sc540.preset.as_deref(), Some("540p"));
                    assert!(sc540.width <= 960 && sc540.height <= 540);
                    let (p540b, sc540b) = generate_proxy_with_options(
                        &abs, asset, target_fps, &cache, "540p",
                    )
                    .expect("540p proxy cached");
                    assert_eq!(p540, p540b);
                    assert_eq!(sc540, sc540b);
                    checked_preset_proxy = true;
                }

                // Video has embedded 1760Hz audio -> generate waveform too.
                let (w1, i1) = generate_waveform(&abs, asset, &cache).expect("video wf 1");
                assert_eq!(i1.lods.len(), WAVEFORM_LOD_SAMPLES.len());
                let wsha1 = hash_file_streaming(&w1).unwrap();
                let (w2, i2) = generate_waveform(&abs, asset, &cache).expect("video wf 2");
                assert_eq!(i1, i2);
                assert_eq!(wsha1, hash_file_streaming(&w2).unwrap());
            }
            MediaKind::Audio => {
                let (w1, i1) = generate_waveform(&abs, asset, &cache).expect("audio wf 1");
                assert_eq!(i1.sample_rate, 48000);
                assert_eq!(i1.total_samples, 1_440_000);
                let bins_256 = load_waveform_lod(&w1, &i1, 256).unwrap();
                assert_eq!(bins_256.len(), 1_440_000_usize.div_ceil(256));
                let bins_4096 = load_waveform_lod(&w1, &i1, 4096).unwrap();
                assert_eq!(bins_4096.len(), 1_440_000_usize.div_ceil(4096));
                let wsha1 = hash_file_streaming(&w1).unwrap();
                let (w2, _) = generate_waveform(&abs, asset, &cache).expect("audio wf 2");
                assert_eq!(wsha1, hash_file_streaming(&w2).unwrap());
            }
            _ => {}
        }
    }

    // Verify real FFmpeg out-of-phase L/R stereo WAV does NOT cancel to 0 in .wfpeaks.
    let oop_dir = cache.join("synthetic-media/oop_check");
    fs::create_dir_all(&oop_dir).unwrap();
    let oop_wav = oop_dir.join("out_of_phase_stereo.wav");
    let status = Command::new("ffmpeg")
        .args([
            "-y",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "sine=f=440:r=48000:d=0.5",
            "-af",
            "pan=stereo|c0=c0|c1=-1*c0",
            "-c:a",
            "pcm_s16le",
            "-fflags",
            "+bitexact",
            "-map_metadata",
            "-1",
            oop_wav.to_str().unwrap(),
        ])
        .status()
        .expect("spawn ffmpeg oop stereo");
    assert!(status.success());
    let probe_oop = probe_media_file(&oop_wav).unwrap();
    let oop_asset = MediaAsset {
        asset_id: "ast_oop_check".into(),
        rel_path: "out_of_phase_stereo.wav".into(),
        content_sha256: probe_oop.content_sha256,
        media_kind: MediaKind::Audio,
        role: AssetRole::MasterAudio,
        sub_role: None,
        source_part_id: None,
        pool_status: PoolStatus::ActiveValid,
        quarantine_reason: None,
        stream_timebase: 48000,
        source_start: RationalTime::new(0, 48000, 1),
        duration: RationalTime::new(24000, 48000, 1),
        embedded_audio_present: false,
        proxy_map_ref: None,
        vfr_pts_map: None,
        status: AssetStatus::Online,
        rights_note: "test".into(),
    };
    let (wf_oop, idx_oop) = generate_waveform(&oop_wav, &oop_asset, &cache).unwrap();
    let bins_oop = load_waveform_lod(&wf_oop, &idx_oop, 256).unwrap();
    let max_rms = bins_oop.iter().map(|b| b.rms).max().unwrap_or(0);
    assert!(
        max_rms > 1000,
        "out-of-phase L/R stereo canceled in waveform! max_rms={max_rms}"
    );

    // Also verify Shorts ingest + proxy + waveform idempotence.
    let shorts_root = cache.join("synthetic-media/shorts");
    let shorts_spec = load_shorts_spec();
    let (_s_manifest, s_ingest) =
        generate_shorts_fixtures(&shorts_root, &shorts_spec, true).expect("Shorts ingest");
    let shorts_proj = build_real_shorts_project(&shorts_spec, &s_ingest);
    assert!(validate_project(&shorts_proj).is_empty());
    let s_fps = shorts_proj.timeline.sequence.fps;
    for asset in &shorts_proj.assets {
        let abs = shorts_root.join(&asset.rel_path);
        match asset.media_kind {
            MediaKind::Video => {
                let (p1, sc1) = generate_proxy(&abs, asset, s_fps, &cache).unwrap();
                assert!(sc1.width.max(sc1.height) <= 640);
                let (p2, _) = generate_proxy(&abs, asset, s_fps, &cache).unwrap();
                assert_eq!(
                    hash_file_streaming(&p1).unwrap(),
                    hash_file_streaming(&p2).unwrap()
                );
            }
            MediaKind::Audio => {
                let (w1, _) = generate_waveform(&abs, asset, &cache).unwrap();
                let (w2, _) = generate_waveform(&abs, asset, &cache).unwrap();
                assert_eq!(
                    hash_file_streaming(&w1).unwrap(),
                    hash_file_streaming(&w2).unwrap()
                );
            }
            _ => {}
        }
    }

    println!("SYN_INGEST_PROXY_WAVEFORM: MV + 쇼츠 + VFR 인제스트·캐시 멱등성 PASS");
}

#[test]
fn vfr_pts_map_proxy_and_cfr_render_roundtrip() {
    let cache = u05_cache_root();
    let vfr_root = cache.join("synthetic-media/vfr");
    fs::create_dir_all(&vfr_root).unwrap();
    let vfr_rel = "vfr_sample.mp4";
    let vfr_abs = vfr_root.join(vfr_rel);

    let probe = generate_vfr_sample(&vfr_abs, 640, 360).expect("generate VFR sample");
    let v = probe.video.as_ref().expect("video stream");
    assert!(
        v.is_vfr,
        "expected generated 15/30/24fps sample to detect VFR"
    );
    assert_eq!(v.nb_frames, 69);
    assert_eq!(v.stream_timebase, 12000);
    assert_eq!(v.vfr_inspection.vfr_pts_map.len(), 69);

    let map = &v.vfr_inspection.vfr_pts_map;
    for w in map.windows(2) {
        assert!(w[0].pts.num < w[1].pts.num, "PTS must strictly increase");
    }

    // Validate exact rational PTS mapping across all 3 segments:
    // Segment 1 (0..1s, 15fps -> step 800/12000): 30fps step is 400, so CFR f0->0, f1->0, f2->1, f3->1.
    let fps30 = Fps { num: 30, den: 1 };
    assert_eq!(frame_index_for_cfr_time(map, 0, fps30).unwrap(), 0);
    assert_eq!(frame_index_for_cfr_time(map, 1, fps30).unwrap(), 0);
    assert_eq!(frame_index_for_cfr_time(map, 2, fps30).unwrap(), 1);
    assert_eq!(frame_index_for_cfr_time(map, 3, fps30).unwrap(), 1);
    // At t=1.0s (cfr_frame=30, PTS=12000), 15fps produced 15 frames (0..14), so frame 15 starts at PTS=12000.
    assert_eq!(source_pts_for_frame(map, 15).unwrap().num, 12000);
    assert_eq!(frame_index_for_cfr_time(map, 30, fps30).unwrap(), 15);
    assert_eq!(frame_index_for_cfr_time(map, 31, fps30).unwrap(), 16);
    // At t=2.0s (cfr_frame=60, PTS=24000), 15+30 = 45 frames prior -> frame 45 at PTS=24000.
    assert_eq!(source_pts_for_frame(map, 45).unwrap().num, 24000);
    assert_eq!(frame_index_for_cfr_time(map, 60, fps30).unwrap(), 45);

    // Build a 3-second (90-frame) 30fps project referencing this VFR asset.
    let vfr_asset = MediaAsset {
        asset_id: "ast_vfr".into(),
        rel_path: vfr_rel.into(),
        content_sha256: probe.content_sha256.clone(),
        media_kind: MediaKind::Video,
        role: AssetRole::Dance,
        sub_role: None,
        source_part_id: None,
        pool_status: PoolStatus::ActiveValid,
        quarantine_reason: None,
        stream_timebase: v.stream_timebase,
        source_start: RationalTime::new(0, 12000, 1),
        duration: RationalTime::new(90, 30, 1),
        embedded_audio_present: false,
        proxy_map_ref: None,
        vfr_pts_map: Some(map.clone()),
        status: AssetStatus::Online,
        rights_note: "vfr_synthetic".into(),
    };

    let proj = Project {
        schema_version: SCHEMA_VERSION.into(),
        project_id: "vfr-roundtrip-proj".into(),
        current_rev: 1,
        audit_seq: 1,
        active_branch_id: None,
        assets: vec![vfr_asset.clone()],
        segment_tags: Vec::new(),
        timeline: TimelineState {
            overlap_mode: false,
            sequence: Sequence {
                sequence_id: "seq_vfr".into(),
                name: "VFR Check".into(),
                kind: SequenceKind::Mv,
                width: 640,
                height: 360,
                aspect_ratio: "16:9".into(),
                fps: fps30,
                audio_sample_rate: 48000,
                color_space: "bt709".into(),
                target_duration: RationalTime::new(90, 30, 1),
                origin_binding: None,
                template_version: None,
                output_policy: OutputPolicy {
                    allowed_audio_roles: vec![AssetRole::MasterAudio],
                    embedded_audio_allowed: false,
                },
            },
            tracks: vec![Track {
                track_id: "trk_v1".into(),
                kind: TrackKind::VideoPrimary,
                order: 0,
                magnetic_mode: true,
                muted: false,
                solo: false,
                export_enabled: true,
            }],
            clips: vec![Clip {
                clip_id: "clp_vfr_1".into(),
                track_id: "trk_v1".into(),
                asset_id: "ast_vfr".into(),
                role_hint: Some(AssetRole::Dance),
                sub_role_hint: None,
                src_range: TimeRange {
                    start: RationalTime::new(0, 30, 1),
                    end: RationalTime::new(90, 30, 1),
                },
                tl_range: TimeRange {
                    start: RationalTime::new(0, 30, 1),
                    end: RationalTime::new(90, 30, 1),
                },
                speed: Speed::ONE,
                speed_approved: true,
                freeze_pad_frames: 0,
                freeze_pad_approved: true,
                enabled: true,
                transform: Transform::identity(),
                audio_link: AudioLink {
                    linked_audio_clip_id: None,
                    muted: true,
                    gain_milli_db: 0,
                    l_cut_offset: RationalTime::new(0, 30, 1),
                    audio_tail_range: None,
                },
                sync_parent: SyncParent {
                    parent_clip_id: None,
                    offset: RationalTime::new(0, 30, 1),
                },
                transition_in: None,
                transition_out: None,
                speed_ramp: None,
                origin: ClipOrigin {
                    created_by: CreatedBy::Human,
                    created_at_rev: 1,
                    split_from_clip_id: None,
                },
                effects: Vec::new(),
            }],
            subtitles: Vec::new(),
            markers: Markers {
                beat_grid_status: BeatGridStatus::Missing,
                beats: Vec::new(),
                song_sections: Vec::new(),
                vocal_sync_anchors: Vec::new(),
                dialogue_segments: Vec::new(),
                dialogue_pauses: Vec::new(),
                reversal_points: Vec::new(),
            },
        },
        lock_table: Vec::<LockEntry>::new(),
        cumulative_protected_set: CumulativeProtectedSet {
            as_of_rev: 1,
            protected_lock_id_set: Vec::new(),
            entries: Vec::new(),
        },
        marker_layer: Default::default(),
    };
    assert!(validate_project(&proj).is_empty());

    // Generate proxy for VFR asset -> must produce exact 90 CFR frames using `fps=30/1:round=up`.
    let (proxy_path, sidecar) = generate_proxy(&vfr_abs, &vfr_asset, fps30, &cache).unwrap();
    assert_eq!(sidecar.nb_frames, 90);
    assert_eq!(sidecar.vfr_to_cfr_mode.as_deref(), Some("fps_round_up"));
    let proxy_probe = probe_media_file(&proxy_path).unwrap();
    assert_eq!(proxy_probe.video.unwrap().nb_frames, 90);

    // Render original VFR timeline twice and verify 90-frame deterministic output.
    let render_dir = cache.join("renders/vfr_test");
    fs::create_dir_all(&render_dir).unwrap();
    let opts = RenderOptions {
        compare_mode: CompareMode::SwBitExact,
        preset: EncodePreset::Veryfast,
    };
    let a = render_project_local(
        &proj,
        &vfr_root,
        &render_dir.join("vfr_a.mp4"),
        &render_dir.join("vfr_a.wav"),
        None,
        opts.clone(),
    )
    .unwrap();
    let b = render_project_local(
        &proj,
        &vfr_root,
        &render_dir.join("vfr_b.mp4"),
        &render_dir.join("vfr_b.wav"),
        None,
        opts,
    )
    .unwrap();
    let recipe = build_render_recipe(&proj).unwrap();
    let rep = verify_render_pair(
        &a.out_mp4,
        &a.out_wav,
        &b.out_mp4,
        &b.out_wav,
        &proj,
        &recipe,
        &vfr_root,
        &VerifyRenderConfig {
            mode: Some(CompareMode::SwBitExact),
            ..Default::default()
        },
    )
    .unwrap();
    assert!(rep.passed, "VFR verify failed: {:?}", rep.failure_reasons);
    assert_eq!(rep.run_a.video_stream_meta.nb_frames, 90);
    println!("VFR_PTS_MAP: is_vfr=true, 단조 PTS, 프록시/렌더 프레임 대응 일치 PASS");
}
