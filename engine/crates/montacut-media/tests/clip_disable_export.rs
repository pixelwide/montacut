mod common;

use common::{ensure_clean_dir, u05_cache_root};
use montacut_ir::model::{
    AssetRole, AudioLink, Clip, ClipOrigin, CreatedBy, Markers, MediaAsset, MediaKind,
    OutputPolicy, PoolStatus, Project, SCHEMA_VERSION, Sequence, SequenceKind, SyncParent,
    TimelineState, Track, TrackKind, Transform,
};
use montacut_ir::time::{Fps, RationalTime, Speed, TimeRange};
use montacut_media::probe::{IngestManifest, IngestManifestEntry, ingest_manifest};
use montacut_media::recipe::{CompareMode, build_render_plan, build_render_recipe};
use montacut_media::render::{EncodePreset, RenderOptions, render_project_local};
use montacut_media::synthetic::generate_solid_testsrc_mp4;
use montacut_media::verify::{
    decode_frame_rect_rgb24, extract_wav_pcm_bytes, measure_goertzel_amplitude,
    measure_wav_rms_and_peak,
};
use std::fs;

fn frames30(a: i64, b: i64) -> TimeRange {
    TimeRange::new(RationalTime::frames(a, 30), RationalTime::frames(b, 30)).unwrap()
}

fn mk_clip(clip_id: &str, track_id: &str, asset: &MediaAsset, enabled: bool) -> Clip {
    Clip {
        clip_id: clip_id.into(),
        track_id: track_id.into(),
        asset_id: asset.asset_id.clone(),
        role_hint: Some(asset.role),
        sub_role_hint: None,
        src_range: frames30(0, 60),
        tl_range: frames30(0, 60),
        speed: Speed::ONE,
        speed_approved: true,
        freeze_pad_frames: 0,
        freeze_pad_approved: false,
        enabled,
        transform: Transform::identity(),
        audio_link: AudioLink {
            linked_audio_clip_id: None,
            gain_milli_db: 0,
            muted: false,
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
            created_at_rev: 0,
            split_from_clip_id: None,
        },
        effects: Vec::new(),
    }
}

fn avg_rgb(px: &[u8]) -> (u32, u32, u32) {
    let n = (px.len() / 3).max(1) as u32;
    let r = px.iter().step_by(3).map(|&b| b as u32).sum::<u32>() / n;
    let g = px.iter().skip(1).step_by(3).map(|&b| b as u32).sum::<u32>() / n;
    let b = px.iter().skip(2).step_by(3).map(|&b| b as u32).sum::<u32>() / n;
    (r, g, b)
}

#[test]
fn disabled_clip_is_excluded_from_recipe_plan_video_and_audio_output() {
    let cache = u05_cache_root();
    let root = cache.join("clip-disable-export");
    ensure_clean_dir(&root);
    let media_root = root.join("media");
    fs::create_dir_all(media_root.join("src")).unwrap();

    generate_solid_testsrc_mp4(
        &media_root.join("src/top_red_440.mp4"),
        320,
        180,
        30,
        60,
        15360,
        [220, 40, 40],
        Some(440),
        true,
    )
    .expect("generate red top clip");
    generate_solid_testsrc_mp4(
        &media_root.join("src/lower_blue_880.mp4"),
        320,
        180,
        30,
        60,
        15360,
        [30, 60, 220],
        Some(880),
        true,
    )
    .expect("generate blue lower clip");

    let fps = Fps { num: 30, den: 1 };
    let sequence = Sequence {
        sequence_id: "seq_clip_disable".into(),
        name: "clip disable export".into(),
        kind: SequenceKind::Mv,
        width: 320,
        height: 180,
        aspect_ratio: "16:9".into(),
        fps,
        audio_sample_rate: 48_000,
        color_space: "bt709".into(),
        target_duration: RationalTime::new(60, 30, 1),
        origin_binding: None,
        template_version: None,
        output_policy: OutputPolicy {
            allowed_audio_roles: vec![AssetRole::MasterAudio],
            embedded_audio_allowed: true,
        },
    };
    let manifest = IngestManifest {
        project_id: "proj_clip_disable".into(),
        media_root: media_root.clone(),
        sequence: sequence.clone(),
        entries: vec![
            IngestManifestEntry {
                asset_id: "ast_top".into(),
                rel_path: "src/top_red_440.mp4".into(),
                media_kind: MediaKind::Video,
                role: AssetRole::Drama,
                sub_role: None,
                source_part_id: None,
                pool_status: PoolStatus::ActiveValid,
                quarantine_reason: None,
                rights_note: "test".into(),
            },
            IngestManifestEntry {
                asset_id: "ast_lower".into(),
                rel_path: "src/lower_blue_880.mp4".into(),
                media_kind: MediaKind::Video,
                role: AssetRole::Drama,
                sub_role: None,
                source_part_id: None,
                pool_status: PoolStatus::ActiveValid,
                quarantine_reason: None,
                rights_note: "test".into(),
            },
        ],
    };
    let ingest = ingest_manifest(&manifest).expect("ingest clips");
    let asset = |id: &str| -> MediaAsset {
        ingest
            .assets
            .iter()
            .find(|a| a.asset_id == id)
            .unwrap()
            .clone()
    };
    let top = asset("ast_top");
    let lower = asset("ast_lower");

    let mut project = Project {
        schema_version: SCHEMA_VERSION.into(),
        project_id: "proj_clip_disable".into(),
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
                    track_id: "trk_v2".into(),
                    kind: TrackKind::VideoOverlay,
                    order: 1,
                    magnetic_mode: false,
                    muted: false,
                    solo: false,
                    export_enabled: true,
                },
            ],
            clips: vec![
                mk_clip("clp_top", "trk_v1", &top, true),
                mk_clip("clp_lower", "trk_v2", &lower, true),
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

    let recipe_all = build_render_recipe(&project).expect("recipe all");
    assert_eq!(recipe_all.boundaries.len(), 2);

    // Disable the top clip: recipe/plan exclude it; the lower clip remains audible/visible.
    project
        .timeline
        .clips
        .iter_mut()
        .find(|c| c.clip_id == "clp_top")
        .unwrap()
        .enabled = false;
    let recipe_lower = build_render_recipe(&project).expect("recipe lower only");
    assert_eq!(recipe_lower.boundaries.len(), 1);
    assert_eq!(recipe_lower.boundaries[0].clip_id, "clp_lower");
    assert_ne!(recipe_lower.recipe_hash, recipe_all.recipe_hash);
    let plan_lower = build_render_plan(&project, &recipe_lower, &media_root, CompareMode::SwBitExact)
        .expect("plan lower only");
    assert_eq!(plan_lower.video_segments.len(), 1);
    assert_eq!(plan_lower.video_segments[0].clip_id, "clp_lower");
    assert_eq!(plan_lower.audio_segments.len(), 1);
    assert_eq!(plan_lower.audio_segments[0].clip_id, "clp_lower");

    let lower_mp4 = root.join("lower_only.mp4");
    let lower_wav = root.join("lower_only.wav");
    render_project_local(
        &project,
        &media_root,
        &lower_mp4,
        &lower_wav,
        None,
        RenderOptions {
            compare_mode: CompareMode::SwBitExact,
            preset: EncodePreset::Veryfast,
        },
    )
    .expect("render lower-only output");
    let frame = decode_frame_rect_rgb24(&lower_mp4, 10, 160, 90, 40, 40).unwrap();
    let (r, g, b) = avg_rgb(&frame);
    assert!(b > r + 60, "lower blue clip must be visible, got rgb=({r},{g},{b})");
    let (sr, _, wav_pcm) = extract_wav_pcm_bytes(&lower_wav).unwrap();
    let amp_880 = measure_goertzel_amplitude(&wav_pcm, sr, 880.0);
    let amp_440 = measure_goertzel_amplitude(&wav_pcm, sr, 440.0);
    assert!(amp_880 > 0.02, "lower clip 880Hz audio missing: {amp_880}");
    assert!(amp_440 < 0.002, "disabled top clip 440Hz leaked: {amp_440}");

    // Disable both clips: export falls back to black video and silent audio.
    project
        .timeline
        .clips
        .iter_mut()
        .find(|c| c.clip_id == "clp_lower")
        .unwrap()
        .enabled = false;
    let recipe_none = build_render_recipe(&project).expect("recipe none");
    assert!(recipe_none.boundaries.is_empty());
    assert!(recipe_none.assets.is_empty());
    let plan_none = build_render_plan(&project, &recipe_none, &media_root, CompareMode::SwBitExact)
        .expect("plan none");
    assert!(plan_none.video_segments.is_empty());
    assert!(plan_none.audio_segments.is_empty());
    let none_mp4 = root.join("all_disabled.mp4");
    let none_wav = root.join("all_disabled.wav");
    render_project_local(
        &project,
        &media_root,
        &none_mp4,
        &none_wav,
        None,
        RenderOptions {
            compare_mode: CompareMode::SwBitExact,
            preset: EncodePreset::Veryfast,
        },
    )
    .expect("render all-disabled output");
    let black = decode_frame_rect_rgb24(&none_mp4, 10, 160, 90, 40, 40).unwrap();
    let (r, g, b) = avg_rgb(&black);
    assert!(r < 8 && g < 8 && b < 8, "disabled gap must be black, got rgb=({r},{g},{b})");
    let (_, _, silent_pcm) = extract_wav_pcm_bytes(&none_wav).unwrap();
    let (rms, _peak) = measure_wav_rms_and_peak(&none_wav).unwrap();
    assert!(rms < 0.0001, "disabled audio must be silent, rms={rms}");
    assert!(
        silent_pcm.iter().all(|&b| b == 0),
        "disabled audio WAV must be zero PCM"
    );
}

#[test]
fn overlapping_lower_clip_is_hidden_behind_topmost_in_plan_and_mp4() {
    let cache = u05_cache_root();
    let root = cache.join("no-pip-overlap-export");
    ensure_clean_dir(&root);
    let media_root = root.join("media");
    fs::create_dir_all(media_root.join("src")).unwrap();

    generate_solid_testsrc_mp4(
        &media_root.join("src/top_red_440.mp4"),
        320,
        180,
        30,
        60,
        15360,
        [220, 40, 40],
        Some(440),
        true,
    )
    .expect("generate red top clip");
    generate_solid_testsrc_mp4(
        &media_root.join("src/lower_blue_880.mp4"),
        320,
        180,
        30,
        90,
        15360,
        [30, 60, 220],
        Some(880),
        true,
    )
    .expect("generate blue lower clip");

    let fps = Fps { num: 30, den: 1 };
    let sequence = Sequence {
        sequence_id: "seq_no_pip_overlap".into(),
        name: "no pip overlap export".into(),
        kind: SequenceKind::Mv,
        width: 320,
        height: 180,
        aspect_ratio: "16:9".into(),
        fps,
        audio_sample_rate: 48_000,
        color_space: "bt709".into(),
        target_duration: RationalTime::new(90, 30, 1),
        origin_binding: None,
        template_version: None,
        output_policy: OutputPolicy {
            allowed_audio_roles: vec![AssetRole::MasterAudio],
            embedded_audio_allowed: true,
        },
    };
    let manifest = IngestManifest {
        project_id: "proj_no_pip_overlap".into(),
        media_root: media_root.clone(),
        sequence: sequence.clone(),
        entries: vec![
            IngestManifestEntry {
                asset_id: "ast_top".into(),
                rel_path: "src/top_red_440.mp4".into(),
                media_kind: MediaKind::Video,
                role: AssetRole::Drama,
                sub_role: None,
                source_part_id: None,
                pool_status: PoolStatus::ActiveValid,
                quarantine_reason: None,
                rights_note: "test".into(),
            },
            IngestManifestEntry {
                asset_id: "ast_lower".into(),
                rel_path: "src/lower_blue_880.mp4".into(),
                media_kind: MediaKind::Video,
                role: AssetRole::Drama,
                sub_role: None,
                source_part_id: None,
                pool_status: PoolStatus::ActiveValid,
                quarantine_reason: None,
                rights_note: "test".into(),
            },
        ],
    };
    let ingest = ingest_manifest(&manifest).expect("ingest clips");
    let asset = |id: &str| -> MediaAsset {
        ingest
            .assets
            .iter()
            .find(|a| a.asset_id == id)
            .unwrap()
            .clone()
    };
    let top = asset("ast_top");
    let lower = asset("ast_lower");
    let mut top_clip = mk_clip("clp_top", "trk_v1", &top, true);
    top_clip.tl_range = frames30(0, 60);
    let mut lower_clip = mk_clip("clp_lower", "trk_v2", &lower, true);
    lower_clip.src_range = frames30(0, 90);
    lower_clip.tl_range = frames30(0, 90);

    let project = Project {
        schema_version: SCHEMA_VERSION.into(),
        project_id: "proj_no_pip_overlap".into(),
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
                    track_id: "trk_v2".into(),
                    kind: TrackKind::VideoOverlay,
                    order: 1,
                    magnetic_mode: false,
                    muted: false,
                    solo: false,
                    export_enabled: true,
                },
            ],
            clips: vec![top_clip, lower_clip],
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

    let recipe = build_render_recipe(&project).expect("recipe");
    let plan = build_render_plan(&project, &recipe, &media_root, CompareMode::SwBitExact)
        .expect("plan");
    assert_eq!(plan.video_segments.len(), 2, "top [0,60) then exposed lower [60,90)");
    assert_eq!(plan.video_segments[0].clip_id, "clp_top");
    assert_eq!(
        (plan.video_segments[0].tl_start_frame, plan.video_segments[0].tl_end_frame),
        (0, 60)
    );
    assert_eq!(plan.video_segments[1].clip_id, "clp_lower");
    assert_eq!(
        (plan.video_segments[1].tl_start_frame, plan.video_segments[1].tl_end_frame),
        (60, 90)
    );
    assert_eq!(
        (plan.video_segments[1].src_start_unit, plan.video_segments[1].src_end_unit),
        (60, 90)
    );

    let out_mp4 = root.join("out.mp4");
    let out_wav = root.join("out.wav");
    render_project_local(
        &project,
        &media_root,
        &out_mp4,
        &out_wav,
        None,
        RenderOptions {
            compare_mode: CompareMode::SwBitExact,
            preset: EncodePreset::Veryfast,
        },
    )
    .expect("render overlapping output");

    let center = decode_frame_rect_rgb24(&out_mp4, 10, 160, 90, 40, 40).unwrap();
    let (r, g, b) = avg_rgb(&center);
    assert!(r > b + 80, "top red must fill overlapping frame, got rgb=({r},{g},{b})");
    let corner = decode_frame_rect_rgb24(&out_mp4, 10, 270, 30, 30, 30).unwrap();
    let (cr, cg, cb) = avg_rgb(&corner);
    assert!(
        cr > cb + 80,
        "lower blue must not appear as a PIP corner, got rgb=({cr},{cg},{cb})"
    );
    let exposed = decode_frame_rect_rgb24(&out_mp4, 75, 160, 90, 40, 40).unwrap();
    let (er, eg, eb) = avg_rgb(&exposed);
    assert!(
        eb > er + 80,
        "lower blue must appear after top clip ends, got rgb=({er},{eg},{eb})"
    );
}
