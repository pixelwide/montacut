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
use std::path::Path;

fn frames30(a: i64, b: i64) -> TimeRange {
    TimeRange::new(RationalTime::frames(a, 30), RationalTime::frames(b, 30)).unwrap()
}

fn mk_clip(clip_id: &str, track_id: &str, asset: &MediaAsset) -> Clip {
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

fn avg_rgb(px: &[u8]) -> (u32, u32, u32) {
    let n = (px.len() / 3).max(1) as u32;
    let r = px.iter().step_by(3).map(|&b| b as u32).sum::<u32>() / n;
    let g = px.iter().skip(1).step_by(3).map(|&b| b as u32).sum::<u32>() / n;
    let b = px.iter().skip(2).step_by(3).map(|&b| b as u32).sum::<u32>() / n;
    (r, g, b)
}

fn render(project: &Project, media_root: &Path, stem: &str) -> (std::path::PathBuf, std::path::PathBuf) {
    let mp4 = media_root.join(format!("{stem}.mp4"));
    let wav = media_root.join(format!("{stem}.wav"));
    render_project_local(
        project,
        media_root,
        &mp4,
        &wav,
        None,
        RenderOptions {
            compare_mode: CompareMode::SwBitExact,
            preset: EncodePreset::Veryfast,
        },
    )
    .expect("render succeeds");
    (mp4, wav)
}

fn tones(wav: &std::path::Path) -> (f64, f64) {
    let (sr, _, pcm) = extract_wav_pcm_bytes(wav).unwrap();
    (
        measure_goertzel_amplitude(&pcm, sr, 440.0),
        measure_goertzel_amplitude(&pcm, sr, 880.0),
    )
}

#[test]
fn muted_and_solo_tracks_control_mp4_video_and_audio_output() {
    let cache = u05_cache_root();
    let root = cache.join("track-solo-mute-export");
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

    let sequence = Sequence {
        sequence_id: "seq_solo_mute".into(),
        name: "solo mute export".into(),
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
        project_id: "proj_solo_mute".into(),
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
        project_id: "proj_solo_mute".into(),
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
                mk_clip("clp_top", "trk_v1", &top),
                mk_clip("clp_lower", "trk_v2", &lower),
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

    // Mute top track: its video and embedded 440Hz audio are excluded from MP4/WAV.
    project.timeline.tracks[0].muted = true;
    let recipe = build_render_recipe(&project).unwrap();
    assert_eq!(recipe.boundaries.len(), 1);
    assert_eq!(recipe.boundaries[0].clip_id, "clp_lower");
    let plan = build_render_plan(&project, &recipe, &media_root, CompareMode::SwBitExact).unwrap();
    assert_eq!(plan.video_segments.len(), 1);
    assert_eq!(plan.audio_segments.len(), 1);
    let (mp4, wav) = render(&project, &media_root, "mute_top");
    let (r, g, b) = avg_rgb(&decode_frame_rect_rgb24(&mp4, 10, 160, 90, 40, 40).unwrap());
    assert!(b > r + 60, "muted top track must reveal blue lower video: ({r},{g},{b})");
    let (a440, a880) = tones(&wav);
    assert!(a880 > 0.02, "lower 880Hz must remain audible: {a880}");
    assert!(a440 < 0.002, "muted top 440Hz leaked: {a440}");

    // Solo lower track: only the solo track is rendered (blue video + 880Hz).
    project.timeline.tracks[0].muted = false;
    project.timeline.tracks[1].solo = true;
    let recipe = build_render_recipe(&project).unwrap();
    assert_eq!(recipe.boundaries.len(), 1);
    assert_eq!(recipe.boundaries[0].clip_id, "clp_lower");
    let (mp4, wav) = render(&project, &media_root, "solo_lower");
    let (r, g, b) = avg_rgb(&decode_frame_rect_rgb24(&mp4, 10, 160, 90, 40, 40).unwrap());
    assert!(b > r + 60, "solo lower must hide non-solo top video: ({r},{g},{b})");
    let (a440, a880) = tones(&wav);
    assert!(a880 > 0.02, "solo lower 880Hz missing: {a880}");
    assert!(a440 < 0.002, "non-solo top 440Hz leaked: {a440}");

    // Solo top track: only the top track is rendered (red video + 440Hz).
    project.timeline.tracks[1].solo = false;
    project.timeline.tracks[0].solo = true;
    let (mp4, wav) = render(&project, &media_root, "solo_top");
    let (r, g, b) = avg_rgb(&decode_frame_rect_rgb24(&mp4, 10, 160, 90, 40, 40).unwrap());
    assert!(r > b + 60, "solo top red video must be output: ({r},{g},{b})");
    let (a440, a880) = tones(&wav);
    assert!(a440 > 0.02, "solo top 440Hz missing: {a440}");
    assert!(a880 < 0.002, "non-solo lower 880Hz leaked: {a880}");

    // Mute both tracks: black video and completely silent WAV.
    project.timeline.tracks[0].solo = false;
    project.timeline.tracks[0].muted = true;
    project.timeline.tracks[1].muted = true;
    let (mp4, wav) = render(&project, &media_root, "mute_all");
    let (r, g, b) = avg_rgb(&decode_frame_rect_rgb24(&mp4, 10, 160, 90, 40, 40).unwrap());
    assert!(r < 8 && g < 8 && b < 8, "muted tracks must output black: ({r},{g},{b})");
    let (rms, _peak) = measure_wav_rms_and_peak(&wav).unwrap();
    assert!(rms < 0.0001, "muted tracks must output silence, rms={rms}");
    let (_, _, pcm) = extract_wav_pcm_bytes(&wav).unwrap();
    assert!(pcm.iter().all(|&byte| byte == 0), "muted WAV must be zero PCM");
}
