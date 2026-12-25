mod common;

use common::{ensure_clean_dir, u05_cache_root};
use montacut_ir::model::{
    AssetRole, AudioLink, Clip, ClipOrigin, CreatedBy, EffectKind, EffectLayer, Markers,
    OutputPolicy, Project, SCHEMA_VERSION, Sequence, SequenceKind, SyncParent, TimelineState,
    Track, TrackKind, Transform,
};
use montacut_ir::time::{Fps, RationalTime, Speed, TimeRange};
use montacut_media::path_escape::resolve_tool_bin;
use montacut_media::probe::{IngestManifest, IngestManifestEntry, ingest_manifest};
use montacut_media::recipe::CompareMode;
use montacut_media::render::{EncodePreset, RenderOptions, render_project_local};
use montacut_media::synthetic::generate_solid_testsrc_mp4;
use std::collections::BTreeMap;
use std::fs;
use std::process::Command;

fn frames30(a: i64, b: i64) -> TimeRange {
    TimeRange::new(RationalTime::frames(a, 30), RationalTime::frames(b, 30)).unwrap()
}

fn mean_luma_frames(mp4: &std::path::Path, width: u32, height: u32) -> Vec<f64> {
    let ffmpeg = resolve_tool_bin("ffmpeg");
    let out = Command::new(ffmpeg)
        .args(["-v", "error", "-i"])
        .arg(mp4)
        .args(["-f", "rawvideo", "-pix_fmt", "rgb24", "-"])
        .output()
        .expect("spawn ffmpeg luma decode");
    assert!(out.status.success(), "ffmpeg luma decode failed: {}", String::from_utf8_lossy(&out.stderr));
    let frame_bytes = (width * height * 3) as usize;
    assert_eq!(out.stdout.len() % frame_bytes, 0, "raw frame buffer aligns");
    let mut lumas = Vec::new();
    for frame in out.stdout.chunks_exact(frame_bytes) {
        let mut sum = 0.0f64;
        for px in frame.chunks_exact(3) {
            sum += 0.2126 * px[0] as f64 + 0.7152 * px[1] as f64 + 0.0722 * px[2] as f64;
        }
        lumas.push(sum / (width * height) as f64);
    }
    lumas
}

#[test]
fn fade_out_export_mp4_luma_has_zero_blackout_frames() {
    let cache = u05_cache_root();
    let root = cache.join("fade-out-luma");
    ensure_clean_dir(&root);
    let media_root = root.join("media");
    fs::create_dir_all(media_root.join("src")).unwrap();

    generate_solid_testsrc_mp4(
        &media_root.join("src/bright_440.mp4"),
        320,
        180,
        30,
        60,
        15360,
        [220, 220, 220],
        Some(440),
        true,
    )
    .expect("generate bright fixture");

    let sequence = Sequence {
        sequence_id: "seq_fade_luma".into(),
        name: "fade luma export".into(),
        kind: SequenceKind::Mv,
        width: 320,
        height: 180,
        aspect_ratio: "16:9".into(),
        fps: Fps { num: 30, den: 1 },
        audio_sample_rate: 48_000,
        color_space: "bt709".into(),
        target_duration: RationalTime::new(60, 30, 1),
        origin_binding: None,
        template_version: None,
        output_policy: OutputPolicy {
            allowed_audio_roles: vec![AssetRole::Drama],
            embedded_audio_allowed: true,
        },
    };
    let manifest = IngestManifest {
        project_id: "proj_fade_luma".into(),
        media_root: media_root.clone(),
        sequence: sequence.clone(),
        entries: vec![IngestManifestEntry {
            asset_id: "ast_bright".into(),
            rel_path: "src/bright_440.mp4".into(),
            media_kind: montacut_ir::model::MediaKind::Video,
            role: AssetRole::Drama,
            sub_role: None,
            source_part_id: None,
            pool_status: montacut_ir::model::PoolStatus::ActiveValid,
            quarantine_reason: None,
            rights_note: "test".into(),
        }],
    };
    let ingest = ingest_manifest(&manifest).expect("ingest fixture");
    let asset = ingest.assets[0].clone();

    let mut params = BTreeMap::new();
    params.insert("fadeInSeconds".into(), serde_json::json!("0"));
    params.insert("fadeOutSeconds".into(), serde_json::json!("0.5"));
    params.insert("curve".into(), serde_json::json!("linear"));
    let clip = Clip {
        clip_id: "clp_bright".into(),
        track_id: "trk_v1".into(),
        asset_id: asset.asset_id.clone(),
        role_hint: Some(asset.role),
        sub_role_hint: None,
        src_range: frames30(0, 60),
        tl_range: frames30(0, 60),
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
        effects: vec![EffectLayer {
            id: "fx-fade-video".into(),
            kind: EffectKind::Video,
            effect_type: "fade".into(),
            enabled: true,
            bypass: false,
            params,
        }],
    };
    let project = Project {
        schema_version: SCHEMA_VERSION.into(),
        project_id: "proj_fade_luma".into(),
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
            clips: vec![clip],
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

    let mp4 = root.join("fade_out_luma.mp4");
    let wav = root.join("fade_out_luma.wav");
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
    .expect("render fade-out mp4");

    let lumas = mean_luma_frames(&mp4, 320, 180);
    assert_eq!(lumas.len(), 60, "expected 60 output frames");
    let blackout: Vec<(usize, f64)> = lumas
        .iter()
        .enumerate()
        .filter(|(_, l)| **l < 8.0)
        .map(|(i, l)| (i, *l))
        .collect();
    assert!(blackout.is_empty(), "fade-out blackout frames: {blackout:?}");
    assert!(lumas[30] > 150.0, "mid-clip frame must stay bright: {}", lumas[30]);
    assert!(
        lumas[45] > lumas[59],
        "fade-out should dim toward the end: f45={} f59={}",
        lumas[45],
        lumas[59]
    );
    let _ = fs::remove_file(&mp4);
    let _ = fs::remove_file(&wav);
}
