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
use montacut_media::verify::{extract_wav_pcm_bytes, measure_goertzel_amplitude};
use std::fs;
use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};

fn write_sine_wav(path: &Path, hz: f64, seconds: f64, sr: u32) {
    let frames = (seconds * sr as f64).round() as usize;
    let mut data = Vec::with_capacity(frames * 4);
    for i in 0..frames {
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

fn frames30(a: i64, b: i64) -> TimeRange {
    TimeRange::new(RationalTime::frames(a, 30), RationalTime::frames(b, 30)).unwrap()
}

fn samples48(a: i64, b: i64) -> TimeRange {
    TimeRange::new(
        RationalTime::new(a, 48_000, 1),
        RationalTime::new(b, 48_000, 1),
    )
    .unwrap()
}

fn mk_audio_clip(clip_id: &str, track_id: &str, asset: &MediaAsset) -> Clip {
    Clip {
        clip_id: clip_id.into(),
        track_id: track_id.into(),
        asset_id: asset.asset_id.clone(),
        role_hint: Some(asset.role),
        sub_role_hint: None,
        src_range: samples48(0, 96_000),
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
            muted: true,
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

fn mk_video_clip(clip_id: &str, track_id: &str, asset: &MediaAsset) -> Clip {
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

fn decode_mp4_audio_pcm(mp4: &Path) -> Vec<u8> {
    let child = Command::new("ffmpeg")
        .args([
            "-v",
            "error",
            "-i",
            mp4.to_str().unwrap(),
            "-vn",
            "-f",
            "s16le",
            "-ac",
            "2",
            "-ar",
            "48000",
            "pipe:1",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .expect("spawn ffmpeg");
    let out = child.wait_with_output().expect("ffmpeg output");
    assert!(out.status.success(), "ffmpeg decode mp4 audio failed");
    out.stdout
}

#[test]
fn rendered_output_excludes_guide_audio_and_keeps_master_tone() {
    let cache = u05_cache_root();
    let root = cache.join("guide-audio-exclude");
    ensure_clean_dir(&root);
    let media_root = root.join("media");
    fs::create_dir_all(media_root.join("src")).unwrap();

    write_sine_wav(&media_root.join("src/master_440.wav"), 440.0, 2.0, 48_000);
    write_sine_wav(&media_root.join("src/guide_880.wav"), 880.0, 2.0, 48_000);
    generate_solid_testsrc_mp4(
        &media_root.join("src/video_embedded_880.mp4"),
        320,
        180,
        30,
        60,
        15360,
        [40, 90, 180],
        Some(880),
        true,
    )
    .expect("generate video with embedded 880Hz guide");

    let fps = Fps { num: 30, den: 1 };
    let sequence = Sequence {
        sequence_id: "seq_guide_exclude".into(),
        name: "guide exclude".into(),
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
            allowed_audio_roles: vec![AssetRole::MasterAudio, AssetRole::Bgm],
            embedded_audio_allowed: false,
        },
    };
    let manifest = IngestManifest {
        project_id: "proj_guide_exclude".into(),
        media_root: media_root.clone(),
        sequence: sequence.clone(),
        entries: vec![
            IngestManifestEntry {
                asset_id: "ast_video".into(),
                rel_path: "src/video_embedded_880.mp4".into(),
                media_kind: MediaKind::Video,
                role: AssetRole::Drama,
                sub_role: None,
                source_part_id: None,
                pool_status: PoolStatus::ActiveValid,
                quarantine_reason: None,
                rights_note: "test".into(),
            },
            IngestManifestEntry {
                asset_id: "ast_master".into(),
                rel_path: "src/master_440.wav".into(),
                media_kind: MediaKind::Audio,
                role: AssetRole::MasterAudio,
                sub_role: None,
                source_part_id: None,
                pool_status: PoolStatus::ActiveValid,
                quarantine_reason: None,
                rights_note: "test".into(),
            },
            IngestManifestEntry {
                asset_id: "ast_guide".into(),
                rel_path: "src/guide_880.wav".into(),
                media_kind: MediaKind::Audio,
                role: AssetRole::VocalGuide,
                sub_role: None,
                source_part_id: None,
                pool_status: PoolStatus::ActiveValid,
                quarantine_reason: None,
                rights_note: "test".into(),
            },
        ],
    };
    let ingest = ingest_manifest(&manifest).expect("ingest guide fixture");
    let asset = |id: &str| -> MediaAsset {
        ingest
            .assets
            .iter()
            .find(|a| a.asset_id == id)
            .unwrap()
            .clone()
    };
    let master = asset("ast_master");
    let guide = asset("ast_guide");
    let video = asset("ast_video");

    let project = Project {
        schema_version: SCHEMA_VERSION.into(),
        project_id: "proj_guide_exclude".into(),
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
                Track {
                    track_id: "trk_a_guide".into(),
                    kind: TrackKind::AudioVocalGuide,
                    order: 2,
                    magnetic_mode: false,
                    muted: false,
                    solo: false,
                    // Even with export_enabled=true the guide must be auto-excluded.
                    export_enabled: true,
                },
                Track {
                    track_id: "trk_a_bgm".into(),
                    kind: TrackKind::AudioBgm,
                    order: 3,
                    magnetic_mode: false,
                    muted: false,
                    solo: false,
                    export_enabled: true,
                },
            ],
            clips: vec![
                mk_video_clip("clp_video", "trk_v1", &video),
                mk_audio_clip("clp_master", "trk_a_master", &master),
                mk_audio_clip("clp_guide_track", "trk_a_guide", &guide),
                mk_audio_clip("clp_guide_role_normal", "trk_a_bgm", &guide),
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

    let recipe = build_render_recipe(&project).expect("build recipe");
    assert!(
        recipe.assets.iter().all(|a| a.asset_id != "ast_guide"),
        "guide asset leaked into recipe.assets: {:?}",
        recipe.assets
    );
    assert!(
        recipe.mix_graph.iter().all(|n| n.track_id != "trk_a_guide"
            && n.track_id != "trk_a_bgm"),
        "guide tracks leaked into mix_graph: {:?}",
        recipe.mix_graph
    );
    let plan = build_render_plan(&project, &recipe, &media_root, CompareMode::SwBitExact)
        .expect("plan with guide flags enabled must pass");
    assert_eq!(plan.audio_segments.len(), 1);
    assert_eq!(plan.audio_segments[0].asset_id, "ast_master");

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
    .expect("render with guide tracks/roles must succeed");

    let (sr, _, wav_pcm) = extract_wav_pcm_bytes(&out_wav).expect("decode output wav");
    let wav_master = measure_goertzel_amplitude(&wav_pcm, sr, 440.0);
    let wav_guide = measure_goertzel_amplitude(&wav_pcm, sr, 880.0);
    assert!(wav_master > 0.02, "master 440Hz missing from WAV: {wav_master}");
    assert!(wav_guide < 0.002, "guide 880Hz leaked into WAV: {wav_guide}");

    let mp4_pcm = decode_mp4_audio_pcm(&out_mp4);
    let mp4_master = measure_goertzel_amplitude(&mp4_pcm, 48_000, 440.0);
    let mp4_guide = measure_goertzel_amplitude(&mp4_pcm, 48_000, 880.0);
    assert!(mp4_master > 0.02, "master 440Hz missing from MP4: {mp4_master}");
    assert!(mp4_guide < 0.015, "guide 880Hz leaked into MP4: {mp4_guide}");
}
