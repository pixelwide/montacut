mod common;

use common::{ensure_clean_dir, u05_cache_root};
use montacut_core::overlap::{collect_overlap_transitions, set_overlap_mode};
use montacut_ir::model::{
    AssetRole, AudioLink, Clip, ClipOrigin, CreatedBy, EffectKind, Markers, MediaAsset, MediaKind,
    OutputPolicy, PoolStatus, Project, SCHEMA_VERSION, Sequence, SequenceKind, SyncParent,
    TimelineState, Track, TrackKind, Transform,
};
use montacut_ir::time::{Fps, RationalTime, Speed, TimeRange};
use montacut_media::effect_render::build_project_effect_render_plan;
use montacut_media::probe::{IngestManifest, IngestManifestEntry, ingest_manifest};
use montacut_media::recipe::{CompareMode, build_render_plan, build_render_recipe};
use montacut_media::render::{EncodePreset, RenderOptions, render_project_local};
use montacut_media::synthetic::generate_solid_testsrc_mp4;
use montacut_media::verify::decode_frame_rect_rgb24;
use std::fs;

fn frames30(a: i64, b: i64) -> TimeRange {
    TimeRange::new(RationalTime::frames(a, 30), RationalTime::frames(b, 30)).unwrap()
}

fn avg_rgb(px: &[u8]) -> (u32, u32, u32) {
    let n = (px.len() / 3).max(1) as u32;
    let r = px.iter().step_by(3).map(|&b| b as u32).sum::<u32>() / n;
    let g = px.iter().skip(1).step_by(3).map(|&b| b as u32).sum::<u32>() / n;
    let b = px.iter().skip(2).step_by(3).map(|&b| b as u32).sum::<u32>() / n;
    (r, g, b)
}

fn mk_clip(clip_id: &str, track_id: &str, asset: &MediaAsset, tl: TimeRange, src: TimeRange) -> Clip {
    Clip {
        clip_id: clip_id.into(),
        track_id: track_id.into(),
        asset_id: asset.asset_id.clone(),
        role_hint: Some(asset.role),
        sub_role_hint: None,
        src_range: src,
        tl_range: tl,
        speed: Speed::ONE,
        speed_approved: true,
        freeze_pad_frames: 0,
        freeze_pad_approved: false,
        enabled: true,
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

#[test]
fn overlap_mode_renders_video_cross_dissolve_and_audio_crossfade_in_mp4() {
    let cache = u05_cache_root();
    let root = cache.join("overlap-fade-export");
    ensure_clean_dir(&root);
    let media_root = root.join("media");
    fs::create_dir_all(media_root.join("src")).unwrap();

    generate_solid_testsrc_mp4(
        &media_root.join("src/red_440.mp4"),
        320,
        180,
        30,
        60,
        15360,
        [220, 40, 40],
        Some(440),
        true,
    )
    .expect("generate red clip");
    generate_solid_testsrc_mp4(
        &media_root.join("src/blue_880.mp4"),
        320,
        180,
        30,
        60,
        15360,
        [30, 60, 220],
        Some(880),
        true,
    )
    .expect("generate blue clip");

    let fps = Fps { num: 30, den: 1 };
    let sequence = Sequence {
        sequence_id: "seq_overlap_fade".into(),
        name: "overlap fade export".into(),
        kind: SequenceKind::Mv,
        width: 320,
        height: 180,
        aspect_ratio: "16:9".into(),
        fps,
        audio_sample_rate: 48_000,
        color_space: "bt709".into(),
        target_duration: RationalTime::new(105, 30, 1),
        origin_binding: None,
        template_version: None,
        output_policy: OutputPolicy {
            allowed_audio_roles: vec![AssetRole::MasterAudio],
            embedded_audio_allowed: true,
        },
    };
    let manifest = IngestManifest {
        project_id: "proj_overlap_fade".into(),
        media_root: media_root.clone(),
        sequence: sequence.clone(),
        entries: vec![
            IngestManifestEntry {
                asset_id: "ast_red".into(),
                rel_path: "src/red_440.mp4".into(),
                media_kind: MediaKind::Video,
                role: AssetRole::Drama,
                sub_role: None,
                source_part_id: None,
                pool_status: PoolStatus::ActiveValid,
                quarantine_reason: None,
                rights_note: "test".into(),
            },
            IngestManifestEntry {
                asset_id: "ast_blue".into(),
                rel_path: "src/blue_880.mp4".into(),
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
        ingest.assets.iter().find(|a| a.asset_id == id).unwrap().clone()
    };
    let red = asset("ast_red");
    let blue = asset("ast_blue");
    // Same-track tail/head overlap: red [0,60), blue [45,105) => 15f (0.5s) transition.
    let red_clip = mk_clip("clp_red", "trk_v1", &red, frames30(0, 60), frames30(0, 60));
    let blue_clip = mk_clip("clp_blue", "trk_v1", &blue, frames30(45, 105), frames30(0, 60));

    let mut project = Project {
        schema_version: SCHEMA_VERSION.into(),
        project_id: "proj_overlap_fade".into(),
        current_rev: 0,
        audit_seq: 0,
        active_branch_id: None,
        assets: ingest.assets,
        segment_tags: Vec::new(),
        timeline: TimelineState {
            overlap_mode: false,
            sequence,
            tracks: vec![Track {
                track_id: "trk_v1".into(),
                kind: TrackKind::VideoPrimary,
                order: 0,
                magnetic_mode: false,
                muted: false,
                solo: false,
                export_enabled: true,
            }],
            clips: vec![red_clip, blue_clip],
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
    set_overlap_mode(&mut project, true);
    let trs = collect_overlap_transitions(&project);
    assert!(trs.iter().any(|t| t.kind == EffectKind::Video && t.start_frame == 45 && t.end_frame == 60));
    assert!(trs.iter().any(|t| t.kind == EffectKind::Audio && t.start_frame == 45 && t.end_frame == 60));

    // Effect render plan carries crossfade metadata + explicit overlap audio afade filters.
    let ep = build_project_effect_render_plan(&project).expect("effect plan");
    assert!(ep.overlap_video_graph);
    let red_audio = ep.audio_filters_for_clip("clp_red").expect("red audio filters").join(",");
    let blue_audio = ep.audio_filters_for_clip("clp_blue").expect("blue audio filters").join(",");
    assert!(red_audio.contains("afade=t=out:st=1.500:d=0.500"), "red={red_audio}");
    assert!(blue_audio.contains("afade=t=in:st=0.000:d=0.500"), "blue={blue_audio}");

    // Render plan keeps both overlapping clips for the cross-dissolve graph.
    let recipe = build_render_recipe(&project).expect("recipe");
    let plan = build_render_plan(&project, &recipe, &media_root, CompareMode::SwBitExact)
        .expect("plan");
    assert_eq!(plan.video_segments.len(), 2);

    let mp4 = root.join("overlap.mp4");
    let wav = root.join("overlap.wav");
    render_project_local(
        &project,
        &media_root,
        &mp4,
        &wav,
        None,
        RenderOptions {
            compare_mode: CompareMode::SwBitExact,
            preset: EncodePreset::Veryfast,
        },
    )
    .expect("render overlap mp4");

    let frame = |n: i64| {
        let px = decode_frame_rect_rgb24(&mp4, n, 160, 90, 40, 40).unwrap();
        avg_rgb(&px)
    };
    let f0 = frame(0);
    let f44 = frame(44);
    let f52 = frame(52);
    let f59 = frame(59);
    let f60 = frame(60);
    let f104 = frame(104);
    assert!(f0.0 > 180 && f0.2 < 80, "frame0 must be red: {f0:?}");
    assert!(f44.0 > 180 && f44.2 < 80, "frame44 before overlap must be red: {f44:?}");
    // Frame 52 = 7/15 progress => ~47% blue over red (red ~131, blue ~119).
    assert!(
        f52.0 > 80 && f52.0 < 180 && f52.2 > 70 && f52.2 < 180,
        "frame52 must be mid cross-dissolve, got {f52:?}"
    );
    assert!(f59.2 > 190 && f59.0 < 80, "frame59 near end of fade must be mostly blue: {f59:?}");
    assert!(f60.2 > 190 && f60.0 < 80, "frame60 after overlap must be blue: {f60:?}");
    assert!(f104.2 > 190 && f104.0 < 80, "last frame must stay blue: {f104:?}");

    // Mode OFF bypasses layers => legacy topmost-only red at frame 52.
    set_overlap_mode(&mut project, false);
    let mp4_off = root.join("overlap_off.mp4");
    let wav_off = root.join("overlap_off.wav");
    render_project_local(
        &project,
        &media_root,
        &mp4_off,
        &wav_off,
        None,
        RenderOptions {
            compare_mode: CompareMode::SwBitExact,
            preset: EncodePreset::Veryfast,
        },
    )
    .expect("render overlap off mp4");
    let px_off = decode_frame_rect_rgb24(&mp4_off, 52, 160, 90, 40, 40).unwrap();
    let f52_off = avg_rgb(&px_off);
    assert!(
        f52_off.0 > 180 && f52_off.2 < 80,
        "mode OFF must restore topmost-only red at frame52, got {f52_off:?}"
    );
}
