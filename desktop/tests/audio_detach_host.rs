use montacut_core::session::Session;
use montacut_desktop_lib::audio_detach_host::{
    AudioDetachOperation, AudioDetachReq, detached_pairs, execute_audio_detach,
};
use montacut_desktop_lib::project_host::ProjectHost;
use montacut_desktop_lib::render_host::resolve_preview_audio_wav;
use montacut_ir::model::{
    AssetRole, AssetStatus, AudioLink, Clip, ClipOrigin, CreatedBy, Markers, MediaAsset,
    MediaKind, OutputPolicy, PoolStatus, Project, SCHEMA_VERSION, Sequence, SequenceKind,
    SyncParent, TimelineState, Track, TrackKind, Transform,
};
use montacut_ir::time::{Fps, RationalTime, Speed, TimeRange};
use std::path::{Path, PathBuf};

fn fixture_host() -> ProjectHost {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../fixtures/synthetic/exchange/mv_v0.project.json");
    let raw = std::fs::read(&path).expect("fixture readable");
    let mut project: Project = serde_json::from_slice(&raw).expect("fixture parses");
    project.lock_table.clear();
    project.cumulative_protected_set.entries.clear();
    project.cumulative_protected_set.protected_lock_id_set.clear();
    let session = Session::new(project);
    let last_saved_view = session.view_state().clone();
    ProjectHost {
        session,
        store: None,
        store_dir: None,
        media_root: None,
        project_root: None,
        open_report: None,
        last_saved_rev: 0,
        last_saved_view,
        review_sidecar: Default::default(),
        workflow_sidecar: montacut_desktop_lib::workflow_host::WorkflowState::default(),
        wedding_sidecar: montacut_desktop_lib::wedding_host::WeddingState::default(),
        title_plate: montacut_desktop_lib::title_plate_host::TitlePlateState::default(),
        preview_cache: Default::default(),
    }
}

#[test]
fn audio_detach_recipe_detaches_lists_and_reattaches() {
    let mut host = fixture_host();
    let res = execute_audio_detach(
        &mut host,
        &AudioDetachReq {
            operations: vec![AudioDetachOperation::Detach {
                clip_ids: vec!["clp_intro_I".into()],
                clip_id: None,
                target_track_id: None,
            }],
            selected_clip_ids: vec![],
        },
    )
    .unwrap();
    assert_eq!(res.new_clip_ids.len(), 1);
    assert_eq!(res.selected_clip_ids, res.new_clip_ids);
    assert_eq!(res.pairs.len(), 1);
    let audio_id = res.new_clip_ids[0].clone();
    assert_eq!(res.pairs[0].original_clip_id, "clp_intro_I");
    assert_eq!(res.pairs[0].audio_clip_id, audio_id);
    assert!(res.pairs[0].aligned);
    let video = host
        .session
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_intro_I")
        .unwrap();
    assert!(video.audio_link.muted);
    assert_eq!(video.audio_link.linked_audio_clip_id.as_deref(), Some(audio_id.as_str()));
    assert_eq!(host.session.undo_stack().len(), 1);

    let list = execute_audio_detach(
        &mut host,
        &AudioDetachReq {
            operations: vec![AudioDetachOperation::List],
            selected_clip_ids: vec![],
        },
    )
    .unwrap();
    assert_eq!(list.pairs.len(), 1);
    assert_eq!(list.pairs[0].audio_clip_id, audio_id);

    let re = execute_audio_detach(
        &mut host,
        &AudioDetachReq {
            operations: vec![AudioDetachOperation::Reattach {
                clip_ids: vec![audio_id.clone()],
                clip_id: None,
            }],
            selected_clip_ids: vec![],
        },
    )
    .unwrap();
    assert_eq!(re.removed_clip_ids, vec![audio_id.clone()]);
    assert_eq!(re.selected_clip_ids, vec!["clp_intro_I".to_string()]);
    assert!(detached_pairs(host.session.project()).is_empty());
    let video = host
        .session
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_intro_I")
        .unwrap();
    assert!(!video.audio_link.muted);
    assert_eq!(video.audio_link.linked_audio_clip_id, None);

    host.session.undo().unwrap().expect("undo reattach");
    assert!(detached_pairs(host.session.project()).len() == 1);
    host.session.undo().unwrap().expect("undo detach");
    assert!(detached_pairs(host.session.project()).is_empty());
}

fn write_tone_wav(path: &Path, hz: f64, seconds: f64) {
    let sr = 48_000u32;
    let frames = (seconds * sr as f64).round() as usize;
    let mut data = Vec::with_capacity(frames * 4);
    for i in 0..frames {
        let t = i as f64 / sr as f64;
        let s = ((2.0 * std::f64::consts::PI * hz * t).sin() * 0.4 * 32767.0) as i16;
        data.extend_from_slice(&s.to_le_bytes());
        data.extend_from_slice(&s.to_le_bytes());
    }
    let mut wav = Vec::with_capacity(44 + data.len());
    wav.extend_from_slice(b"RIFF");
    wav.extend_from_slice(&((36 + data.len()) as u32).to_le_bytes());
    wav.extend_from_slice(b"WAVEfmt ");
    wav.extend_from_slice(&16u32.to_le_bytes());
    wav.extend_from_slice(&1u16.to_le_bytes());
    wav.extend_from_slice(&2u16.to_le_bytes());
    wav.extend_from_slice(&sr.to_le_bytes());
    wav.extend_from_slice(&(sr * 4).to_le_bytes());
    wav.extend_from_slice(&4u16.to_le_bytes());
    wav.extend_from_slice(&16u16.to_le_bytes());
    wav.extend_from_slice(b"data");
    wav.extend_from_slice(&(data.len() as u32).to_le_bytes());
    wav.extend_from_slice(&data);
    std::fs::write(path, wav).unwrap();
}

fn frames30(a: i64, b: i64) -> TimeRange {
    TimeRange::new(RationalTime::frames(a, 30), RationalTime::frames(b, 30)).unwrap()
}

fn minimal_preview_project() -> Project {
    let fps = Fps { num: 30, den: 1 };
    let asset = MediaAsset {
        asset_id: "ast_v".into(),
        rel_path: "media/tone.wav".into(),
        content_sha256: "0".repeat(64),
        media_kind: MediaKind::Video,
        role: AssetRole::Drama,
        sub_role: None,
        source_part_id: None,
        pool_status: PoolStatus::ActiveValid,
        quarantine_reason: None,
        stream_timebase: 30,
        source_start: RationalTime::new(0, 30, 1),
        duration: RationalTime::new(60, 30, 1),
        embedded_audio_present: true,
        proxy_map_ref: None,
        vfr_pts_map: None,
        status: AssetStatus::Online,
        rights_note: "test".into(),
    };
    let clip = Clip {
        clip_id: "clp_v".into(),
        track_id: "trk_v1".into(),
        asset_id: "ast_v".into(),
        role_hint: Some(AssetRole::Drama),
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
    };
    Project {
        schema_version: SCHEMA_VERSION.into(),
        project_id: "proj_preview_detach".into(),
        current_rev: 0,
        audit_seq: 0,
        active_branch_id: None,
        assets: vec![asset],
        segment_tags: Vec::new(),
        timeline: TimelineState {
            overlap_mode: false,
            sequence: Sequence {
                sequence_id: "seq".into(),
                name: "seq".into(),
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
                    allowed_audio_roles: vec![AssetRole::Drama],
                    embedded_audio_allowed: false,
                },
            },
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
    }
}

fn preview_amp(project: &Project, media_root: &Path, cache: &Path) -> Option<f64> {
    let wav = resolve_preview_audio_wav(project, Some(media_root), cache)?;
    let (sr, _ch, bytes) = montacut_media::verify::extract_wav_pcm_bytes(&wav).ok()?;
    Some(montacut_media::verify::measure_goertzel_amplitude(&bytes, sr, 660.0))
}

#[test]
fn preview_audio_plays_detached_audio_once_and_respects_mute() {
    let base: PathBuf = std::env::temp_dir().join(format!("montacut_detach_preview_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&base);
    let media = base.join("media");
    let cache = base.join("cache");
    std::fs::create_dir_all(&media).unwrap();
    std::fs::create_dir_all(&cache).unwrap();
    write_tone_wav(&media.join("tone.wav"), 660.0, 2.0);

    let project = minimal_preview_project();
    let baseline = preview_amp(&project, &base, &cache).expect("baseline preview audio");
    assert!(baseline > 0.1, "baseline preview 660Hz missing: {baseline}");

    let mut session = Session::new(project);
    session
        .execute_manual(montacut_core::ManualCommand::DetachAudio {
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
    let detached_amp = preview_amp(&detached, &base, &cache).expect("detached preview audio");
    assert!(
        (detached_amp - baseline).abs() < baseline * 0.05,
        "detached preview should match baseline once: detached={detached_amp} baseline={baseline}"
    );

    session
        .execute_manual(montacut_core::ManualCommand::SetClipAudioMix {
            clip_id: audio_id,
            gain_milli_db: 0,
            muted: true,
            fade_in_frames: 0,
            fade_out_frames: 0,
        })
        .unwrap();
    let muted = session.project().clone();
    assert!(
        preview_amp(&muted, &base, &cache).is_none(),
        "muted detached audio and muted linked video must be silent in preview"
    );
    let _ = std::fs::remove_dir_all(&base);
}

#[test]
fn audio_detach_multi_operation_failure_rolls_back_to_pre_state_hash() {
    let mut host = fixture_host();
    let before_hash = host.session.state_hash().unwrap();
    let before_rev = host.session.project().current_rev;
    let before_clips = host.session.project().timeline.clips.len();
    let err = execute_audio_detach(
        &mut host,
        &AudioDetachReq {
            operations: vec![
                AudioDetachOperation::Detach {
                    clip_ids: vec!["clp_intro_I".into()],
                    clip_id: None,
                    target_track_id: None,
                },
                AudioDetachOperation::Reattach {
                    clip_ids: vec!["clp_missing".into()],
                    clip_id: None,
                },
            ],
            selected_clip_ids: vec![],
        },
    );
    assert!(err.is_err());
    assert_eq!(host.session.state_hash().unwrap(), before_hash);
    assert_eq!(host.session.project().current_rev, before_rev);
    assert_eq!(host.session.project().timeline.clips.len(), before_clips);
    assert!(host.session.undo_stack().is_empty());
    assert!(detached_pairs(host.session.project()).is_empty());
}
