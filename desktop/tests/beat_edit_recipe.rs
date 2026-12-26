use montacut_core::session::Session;
use montacut_desktop_lib::beat_host::{
    BeatAnalysisOptions, BeatEditOperation, BeatEditRequest, BeatPlanOptions, execute_beat_edit,
};
use montacut_desktop_lib::project_host::ProjectHost;
use montacut_ir::model::{Beat, BeatKind, MarkerSource, Project};
use montacut_ir::time::RationalTime;
use std::fs;
use std::io::Write;
use std::path::Path;

fn write_click_wav(path: &Path, seconds: f64, bpm: f64) {
    let sr = 44_100u32;
    let total = (seconds * sr as f64) as usize;
    let mut samples = vec![0.0f32; total];
    let period = 60.0 / bpm;
    let mut k = 0usize;
    while (k as f64) * period < seconds {
        let t0 = k as f64 * period;
        let amp = if k % 4 == 0 { 0.85 } else { 0.35 };
        let start = (t0 * sr as f64) as usize;
        let len = (0.04 * sr as f64) as usize;
        for i in 0..len {
            if start + i >= total {
                break;
            }
            let t = i as f32 / sr as f32;
            samples[start + i] += amp * (-t * 55.0).exp() * (2.0 * std::f32::consts::PI * 1100.0 * t).sin();
        }
        k += 1;
    }
    for (i, s) in samples.iter_mut().enumerate() {
        let t = i as f32 / sr as f32;
        let amp = if (t as f64) < seconds * 0.5 { 0.04 } else { 0.22 };
        *s += amp * (2.0 * std::f32::consts::PI * 220.0 * t).sin();
        *s = s.clamp(-1.0, 1.0);
    }
    let data_len = total * 2;
    let mut f = fs::File::create(path).unwrap();
    f.write_all(b"RIFF").unwrap();
    f.write_all(&((36 + data_len) as u32).to_le_bytes()).unwrap();
    f.write_all(b"WAVEfmt ").unwrap();
    f.write_all(&16u32.to_le_bytes()).unwrap();
    f.write_all(&1u16.to_le_bytes()).unwrap();
    f.write_all(&1u16.to_le_bytes()).unwrap();
    f.write_all(&sr.to_le_bytes()).unwrap();
    f.write_all(&(sr * 2).to_le_bytes()).unwrap();
    f.write_all(&2u16.to_le_bytes()).unwrap();
    f.write_all(&16u16.to_le_bytes()).unwrap();
    f.write_all(b"data").unwrap();
    f.write_all(&(data_len as u32).to_le_bytes()).unwrap();
    for s in &samples {
        f.write_all(&((s * 32767.0).round() as i16).to_le_bytes()).unwrap();
    }
}

#[test]
fn beat_edit_recipe_analyzes_places_markers_and_applies_energy_cuts() {
    let dir = std::env::temp_dir().join(format!("montacut-beat-recipe-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    write_click_wav(&dir.join("click120.wav"), 20.0, 120.0);

    let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../fixtures/synthetic/exchange/mv_v0.project.json");
    let raw = fs::read(&fixture).expect("fixture readable");
    let mut project: Project = serde_json::from_slice(&raw).expect("fixture parses");
    project.lock_table.clear();
    project.cumulative_protected_set.entries.clear();
    project.cumulative_protected_set.protected_lock_id_set.clear();
    for asset in &mut project.assets {
        if asset.asset_id == "ast_master_audio" {
            asset.rel_path = "click120.wav".into();
        }
    }
    project.timeline.markers.beats.push(Beat {
        beat_id: "beat_auto_old".into(),
        kind: BeatKind::DownbeatGrid,
        time: RationalTime::new(30, 30, 1),
        bar_index: None,
        beat_in_bar: None,
        is_downbeat: Some(false),
        cut_intent: true,
        source: MarkerSource::Auto,
        human_verified: false,
    });
    let session = Session::new(project);
    let last_saved_view = session.view_state().clone();
    let mut host = ProjectHost {
        session,
        store: None,
        store_dir: None,
        media_root: Some(dir.clone()),
        project_root: Some(dir.clone()),
        open_report: None,
        last_saved_rev: 0,
        last_saved_view,
        review_sidecar: Default::default(),
        workflow_sidecar: montacut_desktop_lib::workflow_host::WorkflowState::default(),
        wedding_sidecar: montacut_desktop_lib::wedding_host::WeddingState::default(),
        title_plate: montacut_desktop_lib::title_plate_host::TitlePlateState::default(),
        preview_cache: Default::default(),
    };
    let before_clips = host.session.project().timeline.clips.len();
    let initial_hash = host.session.state_hash().expect("initial state hash");
    let req = BeatEditRequest {
        asset_id: Some("ast_master_audio".into()),
        clip_id: None,
        options: BeatAnalysisOptions::default(),
        plan_options: BeatPlanOptions {
            beat_sync: Some(true),
            energy_strength: Some(1.0),
            min_clip_sec: Some(0.5),
            max_clip_sec: Some(6.0),
            base_clip_sec: Some(2.0),
            max_cuts: Some(200),
        },
        operations: vec![
            BeatEditOperation::Analyze,
            BeatEditOperation::ApplyMarkers { replace_auto: true },
            BeatEditOperation::Plan {
                beat_sync: None,
                energy_strength: None,
                min_clip_sec: None,
                max_clip_sec: None,
                base_clip_sec: None,
            },
            BeatEditOperation::ApplyCuts {
                track_ids: vec!["trk_v1".into()],
                beat_sync: None,
                energy_strength: None,
                min_clip_sec: None,
                max_clip_sec: None,
            },
        ],
    };
    let res = execute_beat_edit(&mut host, &req).expect("beat recipe succeeds");
    let analysis = res.analysis.expect("analysis");
    assert!((analysis.bpm - 120.0).abs() <= 1.0, "bpm={}", analysis.bpm);
    assert!(res.markers_added >= 38);
    assert!(res.markers_removed >= 1);
    let beats = &host.session.project().timeline.markers.beats;
    assert!(beats.iter().any(|b| b.beat_id == "B01"), "manual/doc cue preserved");
    let auto: Vec<_> = beats.iter().filter(|b| b.source == montacut_ir::model::MarkerSource::Auto).collect();
    assert!(auto.len() >= 38);
    assert!(auto.iter().any(|b| b.is_downbeat == Some(true)));
    assert!(auto.iter().any(|b| b.is_downbeat == Some(false)));

    let plan = res.plan.expect("plan");
    assert!(plan.total_cuts > 0);
    let first = plan.cuts.iter().filter(|c| c.frame < 300).count();
    let second = plan.cuts.iter().filter(|c| c.frame >= 300).count();
    assert!(second > first, "first={first} second={second}");
    assert!(res.new_clip_ids.len() > 0);
    assert!(host.session.project().timeline.clips.len() > before_clips);

    // One recipe request is a single atomic revision/undo unit.
    assert_eq!(host.session.undo_stack().len(), 1);
    host.commit_undo().expect("undo call").expect("undo frame");
    assert_eq!(
        host.session.state_hash().expect("restored hash"),
        initial_hash
    );
    assert_eq!(host.session.project().timeline.clips.len(), before_clips);
    assert!(host
        .session
        .project()
        .timeline
        .markers
        .beats
        .iter()
        .any(|b| b.beat_id == "beat_auto_old"));
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn beat_edit_recipe_rejection_leaves_project_untouched() {
    let dir = std::env::temp_dir().join(format!("montacut-beat-reject-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    write_click_wav(&dir.join("click120.wav"), 12.0, 120.0);

    let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../fixtures/synthetic/exchange/mv_v0.project.json");
    let mut project: Project = serde_json::from_slice(&fs::read(&fixture).unwrap()).unwrap();
    project.lock_table.clear();
    project.cumulative_protected_set.entries.clear();
    project.cumulative_protected_set.protected_lock_id_set.clear();
    for asset in &mut project.assets {
        if asset.asset_id == "ast_master_audio" {
            asset.rel_path = "click120.wav".into();
        }
    }
    // Make the first video clip's asset unusable so SplitClip is rejected.
    let intro_asset = project
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_intro_I")
        .map(|c| c.asset_id.clone())
        .expect("intro clip");
    for asset in &mut project.assets {
        if asset.asset_id == intro_asset {
            asset.pool_status = montacut_ir::model::PoolStatus::UnusableQuarantined;
        }
    }
    let session = Session::new(project);
    let last_saved_view = session.view_state().clone();
    let mut host = ProjectHost {
        session,
        store: None,
        store_dir: None,
        media_root: Some(dir.clone()),
        project_root: Some(dir.clone()),
        open_report: None,
        last_saved_rev: 0,
        last_saved_view,
        review_sidecar: Default::default(),
        workflow_sidecar: montacut_desktop_lib::workflow_host::WorkflowState::default(),
        wedding_sidecar: montacut_desktop_lib::wedding_host::WeddingState::default(),
        title_plate: montacut_desktop_lib::title_plate_host::TitlePlateState::default(),
        preview_cache: Default::default(),
    };
    let before_hash = host.session.state_hash().unwrap();
    let before_markers: Vec<_> = host
        .session
        .project()
        .timeline
        .markers
        .beats
        .iter()
        .map(|b| b.beat_id.clone())
        .collect();
    let req = BeatEditRequest {
        asset_id: Some("ast_master_audio".into()),
        clip_id: None,
        options: BeatAnalysisOptions::default(),
        plan_options: BeatPlanOptions {
            beat_sync: Some(true),
            energy_strength: Some(1.0),
            min_clip_sec: Some(0.5),
            max_clip_sec: Some(6.0),
            base_clip_sec: Some(2.0),
            max_cuts: Some(20),
        },
        operations: vec![
            BeatEditOperation::Analyze,
            BeatEditOperation::ApplyMarkers { replace_auto: true },
            BeatEditOperation::Plan {
                beat_sync: None,
                energy_strength: None,
                min_clip_sec: None,
                max_clip_sec: None,
                base_clip_sec: None,
            },
            BeatEditOperation::ApplyCuts {
                track_ids: vec!["trk_v1".into()],
                beat_sync: None,
                energy_strength: None,
                min_clip_sec: None,
                max_clip_sec: None,
            },
        ],
    };
    let err = execute_beat_edit(&mut host, &req).expect_err("rejected split must surface");
    assert!(!err.is_empty());
    assert_eq!(host.session.state_hash().unwrap(), before_hash);
    assert_eq!(host.session.undo_stack().len(), 0);
    let after_markers: Vec<_> = host
        .session
        .project()
        .timeline
        .markers
        .beats
        .iter()
        .map(|b| b.beat_id.clone())
        .collect();
    assert_eq!(after_markers, before_markers);
    let _ = fs::remove_dir_all(&dir);
}
