mod common;

use common::{ensure_clean_dir, u05_cache_root};
use montacut_core::{ManualCommand, Session};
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

fn amp440(wav: &std::path::Path) -> f64 {
    let (sr, _, pcm) = extract_wav_pcm_bytes(wav).unwrap();
    measure_goertzel_amplitude(&pcm, sr, 440.0)
}

#[test]
fn detach_reattach_and_volume_changes_reflect_in_mp4_export() {
    let cache = u05_cache_root();
    let root = cache.join("audio-detach-export");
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
    .expect("generate red 440 clip");

    let sequence = Sequence {
        sequence_id: "seq_detach".into(),
        name: "audio detach export".into(),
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
        project_id: "proj_detach_export".into(),
        media_root: media_root.clone(),
        sequence: sequence.clone(),
        entries: vec![IngestManifestEntry {
            asset_id: "ast_red".into(),
            rel_path: "src/red_440.mp4".into(),
            media_kind: MediaKind::Video,
            role: AssetRole::Drama,
            sub_role: None,
            source_part_id: None,
            pool_status: PoolStatus::ActiveValid,
            quarantine_reason: None,
            rights_note: "test".into(),
        }],
    };
    let ingest = ingest_manifest(&manifest).expect("ingest clip");
    let asset = ingest.assets[0].clone();
    let project = Project {
        schema_version: SCHEMA_VERSION.into(),
        project_id: "proj_detach_export".into(),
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
            clips: vec![mk_clip("clp_v", "trk_v1", &asset)],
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

    // Baseline: video + embedded 440Hz audio are exported.
    let recipe = build_render_recipe(&project).unwrap();
    let plan = build_render_plan(&project, &recipe, &media_root, CompareMode::SwBitExact).unwrap();
    assert_eq!(plan.video_segments.len(), 1);
    assert_eq!(plan.audio_segments.len(), 1);
    let (mp4, wav) = render(&project, &media_root, "baseline");
    let (r, g, b) = avg_rgb(&decode_frame_rect_rgb24(&mp4, 10, 160, 90, 40, 40).unwrap());
    assert!(r > b + 60, "red video missing: ({r},{g},{b})");
    let base_amp = amp440(&wav);
    assert!(base_amp > 0.02, "baseline 440Hz missing: {base_amp}");

    // Detach: video clip mutes, standalone audio clip on audio track carries 440Hz.
    let mut session = Session::new(project);
    session
        .execute_manual(ManualCommand::DetachAudio {
            clip_ids: vec!["clp_v".into()],
            target_track_id: None,
        })
        .unwrap();
    let detached = session.project().clone();
    let audio_id = detached
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_v")
        .unwrap()
        .audio_link
        .linked_audio_clip_id
        .clone()
        .unwrap();
    assert_eq!(detached.timeline.clips.len(), 2);
    assert_eq!(detached.timeline.tracks.len(), 2);
    let recipe = build_render_recipe(&detached).unwrap();
    let plan = build_render_plan(&detached, &recipe, &media_root, CompareMode::SwBitExact).unwrap();
    assert_eq!(plan.video_segments.len(), 1);
    assert_eq!(plan.audio_segments.len(), 1);
    assert_eq!(plan.audio_segments[0].clip_id, audio_id);
    let (mp4, wav) = render(&detached, &media_root, "detached");
    let (r, g, b) = avg_rgb(&decode_frame_rect_rgb24(&mp4, 10, 160, 90, 40, 40).unwrap());
    assert!(r > b + 60, "detached video missing: ({r},{g},{b})");
    let det_amp = amp440(&wav);
    assert!(det_amp > 0.02, "detached 440Hz missing: {det_amp}");

    // Independent volume change on detached audio affects export.
    session
        .execute_manual(ManualCommand::SetClipAudioMix {
            clip_id: audio_id.clone(),
            gain_milli_db: -12000,
            muted: false,
            fade_in_frames: 0,
            fade_out_frames: 0,
        })
        .unwrap();
    let quiet = session.project().clone();
    let (_, wav) = render(&quiet, &media_root, "detached_quiet");
    let quiet_amp = amp440(&wav);
    assert!(
        quiet_amp > 0.003 && quiet_amp < base_amp * 0.6,
        "quiet detached amp={quiet_amp} base={base_amp}"
    );

    // Muting the detached audio clip yields a silent mix while video remains.
    session
        .execute_manual(ManualCommand::SetClipAudioMix {
            clip_id: audio_id.clone(),
            gain_milli_db: 0,
            muted: true,
            fade_in_frames: 0,
            fade_out_frames: 0,
        })
        .unwrap();
    let muted = session.project().clone();
    let (mp4, wav) = render(&muted, &media_root, "detached_muted");
    let (rms, _peak) = measure_wav_rms_and_peak(&wav).unwrap();
    assert!(rms < 0.0001, "muted detached audio must be silent: rms={rms}");
    let (r, g, b) = avg_rgb(&decode_frame_rect_rgb24(&mp4, 10, 160, 90, 40, 40).unwrap());
    assert!(r > b + 60, "video must remain when detached audio is muted: ({r},{g},{b})");

    // Reattach restores the original video clip audio and removes the audio clip.
    session
        .execute_manual(ManualCommand::ReattachAudio {
            clip_ids: vec![audio_id.clone()],
        })
        .unwrap();
    let reattached = session.project().clone();
    assert_eq!(reattached.timeline.clips.len(), 1);
    assert!(!reattached.timeline.clips[0].audio_link.muted);
    assert_eq!(reattached.timeline.clips[0].audio_link.linked_audio_clip_id, None);
    let (_, wav) = render(&reattached, &media_root, "reattached");
    let re_amp = amp440(&wav);
    assert!(re_amp > 0.02, "reattached 440Hz missing: {re_amp}");
}
