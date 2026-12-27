use montacut_ir::model::{
    AssetRole, AudioLink, Clip, ClipOrigin, CreatedBy, Markers, OutputPolicy, Project,
    SCHEMA_VERSION, Sequence, SequenceKind, SyncParent, TimelineState, Track, TrackKind,
    Transform,
};
use montacut_ir::time::{Fps, RationalTime, Speed, TimeRange};
use montacut_media::effect_render::{
    EffectRecipeInput, ExportSettingsInput, build_effect_render_plan,
};
use montacut_media::lut::{apply_lut_params_to_rgb, parse_cube, sha256_hex};
use montacut_media::path_escape::resolve_tool_bin;
use montacut_media::probe::{IngestManifest, IngestManifestEntry, ingest_manifest};
use montacut_media::recipe::CompareMode;
use montacut_media::render::{
    EncodePreset, RenderOptions, render_project_local, render_project_local_with_effects,
};
use montacut_media::synthetic::generate_solid_testsrc_mp4;
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::process::Command;

fn frames30(a: i64, b: i64) -> TimeRange {
    TimeRange::new(RationalTime::frames(a, 30), RationalTime::frames(b, 30)).unwrap()
}

fn first_frame_rgb(mp4: &Path, width: u32, height: u32) -> Vec<u8> {
    let ffmpeg = resolve_tool_bin("ffmpeg");
    let out = Command::new(ffmpeg)
        .args(["-v", "error", "-i"])
        .arg(mp4)
        .args([
            "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
        ])
        .output()
        .expect("spawn ffmpeg frame decode");
    assert!(
        out.status.success(),
        "ffmpeg decode failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert_eq!(out.stdout.len(), (width * height * 3) as usize);
    out.stdout
}

fn means(rgb: &[u8]) -> (f64, f64, f64) {
    let mut r = 0.0;
    let mut g = 0.0;
    let mut b = 0.0;
    for px in rgb.chunks_exact(3) {
        r += px[0] as f64;
        g += px[1] as f64;
        b += px[2] as f64;
    }
    let n = (rgb.len() / 3) as f64;
    (r / n, g / n, b / n)
}

#[test]
fn locked_lut_render_matches_preview_direction_and_tolerance() {
    let root = std::env::temp_dir().join(format!("fx02-lut-render-{}", std::process::id()));
    if root.exists() {
        let _ = fs::remove_dir_all(&root);
    }
    let media_root = root.join("media");
    fs::create_dir_all(media_root.join("src")).unwrap();
    generate_solid_testsrc_mp4(
        &media_root.join("src/gray.mp4"),
        320,
        180,
        30,
        15,
        15360,
        [128, 128, 128],
        Some(440),
        true,
    )
    .expect("generate gray fixture");

    let sequence = Sequence {
        sequence_id: "seq_lut".into(),
        name: "lut render".into(),
        kind: SequenceKind::Mv,
        width: 320,
        height: 180,
        aspect_ratio: "16:9".into(),
        fps: Fps { num: 30, den: 1 },
        audio_sample_rate: 48_000,
        color_space: "bt709".into(),
        target_duration: RationalTime::new(15, 30, 1),
        origin_binding: None,
        template_version: None,
        output_policy: OutputPolicy {
            allowed_audio_roles: vec![AssetRole::Drama],
            embedded_audio_allowed: true,
        },
    };
    let manifest = IngestManifest {
        project_id: "proj_lut".into(),
        media_root: media_root.clone(),
        sequence: sequence.clone(),
        entries: vec![IngestManifestEntry {
            asset_id: "ast_gray".into(),
            rel_path: "src/gray.mp4".into(),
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
    let clip = Clip {
        clip_id: "clp_gray".into(),
        track_id: "trk_v1".into(),
        asset_id: asset.asset_id.clone(),
        role_hint: Some(asset.role),
        sub_role_hint: None,
        src_range: frames30(0, 15),
        tl_range: frames30(0, 15),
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
    };
    let project = Project {
        schema_version: SCHEMA_VERSION.into(),
        project_id: "proj_lut".into(),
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

    let baseline_mp4 = root.join("baseline.mp4");
    let baseline_wav = root.join("baseline.wav");
    render_project_local(
        &project,
        &media_root,
        &baseline_mp4,
        &baseline_wav,
        None,
        RenderOptions {
            compare_mode: CompareMode::SwBitExact,
            preset: EncodePreset::Veryfast,
        },
    )
    .expect("render baseline");
    let baseline_rgb = first_frame_rgb(&baseline_mp4, 320, 180);
    let (br, bg, bb) = means(&baseline_rgb);
    assert!((br - 128.0).abs() < 12.0 && (bb - 128.0).abs() < 12.0, "baseline {br}/{bg}/{bb}");

    let sample_path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../luts/fx02-warm-film-17.cube");
    let cube_text = fs::read_to_string(&sample_path).expect("read warm cube sample");
    let cube = parse_cube(&cube_text).expect("parse warm cube sample");
    let hash = sha256_hex(cube_text.as_bytes());
    let recipe: EffectRecipeInput = serde_json::from_value(serde_json::json!({
        "clipId": "clp_gray",
        "effectStack": [{
            "id": "fx-lut-1", "kind": "video", "type": "lut", "enabled": true,
            "params": {
                "file": "fx02-warm-film-17.cube",
                "hash": hash,
                "cube": cube_text,
                "strength": "0.75",
                "dimension": 3,
                "size": 17
            }
        }]
    }))
    .unwrap();
    let settings = ExportSettingsInput {
        format: "mp4".into(),
        aspect: None,
        width: 320,
        height: 180,
        fps: 30,
        fps_num: Some(30),
        fps_den: Some(1),
        bitrate_mbps: 8.0,
    };
    let plan = build_effect_render_plan(48_000, &settings, &[recipe]).expect("build LUT plan");
    let strength_key = format!("{:016x}", 0.75f64.to_bits());
    assert!(
        plan.clip_filters[0]
            .filters
            .join(",")
            .contains(&format!("{hash}-s{strength_key}.cube")),
        "locked materialized cube path present"
    );
    let lut_mp4 = root.join("lut.mp4");
    let lut_wav = root.join("lut.wav");
    render_project_local_with_effects(
        &project,
        &media_root,
        &lut_mp4,
        &lut_wav,
        None,
        RenderOptions {
            compare_mode: CompareMode::SwBitExact,
            preset: EncodePreset::Veryfast,
        },
        Some(&plan),
    )
    .expect("render locked LUT");
    let lut_rgb = first_frame_rgb(&lut_mp4, 320, 180);
    let (lr, lg, lb) = means(&lut_rgb);
    assert!(
        lr > br + 6.0 && lb < bb - 4.0,
        "warm LUT should warm output: baseline {br}/{bg}/{bb}, lut {lr}/{lg}/{lb}"
    );

    // Preview pixel path (same locked params) applied to the decoded baseline
    // frame must stay close to the rendered LUT frame.
    let mut expected = baseline_rgb.clone();
    let params = BTreeMap::from([
        ("hash".to_string(), serde_json::json!(hash)),
        ("cube".to_string(), serde_json::json!(fs::read_to_string(&sample_path).unwrap())),
        ("strength".to_string(), serde_json::json!("0.75")),
    ]);
    apply_lut_params_to_rgb(&mut expected, &params, None).expect("preview LUT");
    let mut diff = 0.0;
    for (a, b) in expected.iter().zip(lut_rgb.iter()) {
        diff += (*a as f64 - *b as f64).abs();
    }
    let mean_diff = diff / expected.len() as f64;
    assert!(mean_diff < 6.0, "preview/output mean diff too large: {mean_diff}");
    let _ = cube;

    let _ = fs::remove_dir_all(&root);
}
