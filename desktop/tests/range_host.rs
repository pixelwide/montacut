use montacut_core::session::Session;
use montacut_desktop_lib::project_host::ProjectHost;
use montacut_desktop_lib::range_host::{
    RangeEditReq, RangeOperation, execute_range_edit, trim_project_to_range,
};
use montacut_ir::model::Project;
use std::path::Path;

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

fn req(start: i64, end: i64, ops: Vec<RangeOperation>) -> RangeEditReq {
    RangeEditReq {
        range: None,
        start_frame: Some(start),
        end_frame: Some(end),
        operations: ops,
        clipboard: None,
        paste_at_frame: None,
        target_track_id: None,
    }
}

#[test]
fn range_split_and_delete_isolate_exact_range() {
    let mut host = fixture_host();
    let res = execute_range_edit(&mut host, &req(330, 390, vec![RangeOperation::Split])).unwrap();
    assert!(res.applied.iter().any(|a| a.starts_with("split:clp_dance_D@390")));
    assert!(res.applied.iter().any(|a| a.starts_with("split:clp_dance_D@330")));
    let clips = &host.session.project().timeline.clips;
    let left = clips.iter().find(|c| c.clip_id == "clp_dance_D").unwrap();
    assert_eq!(left.tl_range.start.num, 300);
    assert_eq!(left.tl_range.end.num, 330);
    let right = clips.iter().find(|c| c.clip_id == "clp_dance_D__r390").unwrap();
    assert_eq!(right.tl_range.start.num, 390);
    assert_eq!(right.tl_range.end.num, 420);

    let mut host2 = fixture_host();
    let res2 = execute_range_edit(
        &mut host2,
        &req(330, 390, vec![RangeOperation::Delete { ripple: false }]),
    )
    .unwrap();
    assert!(res2.applied.iter().any(|a| a.starts_with("delete:")));
    let clips2 = &host2.session.project().timeline.clips;
    assert_eq!(clips2.len(), 14);
    assert!(clips2.iter().all(|c| c.clip_id != "clp_dance_D__r330"));
}

#[test]
fn range_batch_applies_speed_volume_effect_and_marks_export() {
    let mut host = fixture_host();
    let res = execute_range_edit(
        &mut host,
        &req(
            300,
            420,
            vec![
                RangeOperation::Batch {
                    speed: Some(2.0),
                    speed_ripple: Some(true),
                    volume_milli_db: Some(-600),
                    gain_milli_db: None,
                    muted: None,
                    opacity_micro: Some(800_000),
                    style: Some("필름".into()),
                    style_strength: Some(0.8),
                    preset: None,
                    preset_strength: None,
                },
                RangeOperation::Export,
            ],
        ),
    )
    .unwrap();
    let c = host
        .session
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_dance_D")
        .unwrap();
    assert_eq!(c.tl_range.start.num, 300);
    assert_eq!(c.tl_range.end.num, 360);
    assert_eq!(c.speed.num, 2);
    assert_eq!(c.speed_approved, true);
    assert_eq!(c.audio_link.gain_milli_db, -600);
    assert_eq!(c.transform.opacity_micro, 800_000);
    assert!(res.effect_recipes.len() >= 1);
    assert!(res.effect_recipes.iter().all(|e| e.style.as_deref() == Some("필름")));
    assert!(res
        .effect_recipes
        .iter()
        .any(|e| e.clip_id == "clp_dance_D"));
    assert_eq!(res.export_range.unwrap().duration_frames, 120);
    assert!(res.applied.iter().any(|a| a.starts_with("speed:clp_dance_D")));
    assert!(res.applied.iter().any(|a| a.starts_with("volume:clp_dance_D")));
}

#[test]
fn range_copy_paste_and_trim_for_export() {
    let mut host = fixture_host();
    let copy = execute_range_edit(&mut host, &req(300, 420, vec![RangeOperation::Copy])).unwrap();
    let cb = copy.clipboard.expect("clipboard");
    assert!(cb.len() >= 1);
    assert!(cb.iter().any(|c| c.asset_id == "ast_dance_D" && c.tl_duration.num == 120));

    let mut host2 = fixture_host();
    let paste = execute_range_edit(
        &mut host2,
        &req(
            300,
            420,
            vec![
                RangeOperation::Copy,
                RangeOperation::Paste {
                    at_frame: Some(0),
                    track_id: None,
                },
            ],
        ),
    )
    .unwrap();
    assert!(paste.applied.iter().any(|a| a.starts_with("paste:")));
    assert!(host2
        .session
        .project()
        .timeline
        .clips
        .iter()
        .any(|c| c.clip_id.starts_with("clp_range_")));

    let trimmed = trim_project_to_range(host.session.project(), 300, 420).unwrap();
    assert_eq!(trimmed.timeline.sequence.target_duration.num, 120);
    assert!(trimmed
        .timeline
        .clips
        .iter()
        .all(|c| c.tl_range.start.num >= 0 && c.tl_range.end.num <= 120));
}

#[test]
fn range_multi_operation_failure_rolls_back_to_pre_state_hash() {
    let mut host = fixture_host();
    let before_hash = host.session.state_hash().unwrap();
    let before_rev = host.session.project().current_rev;
    let before_clips = host.session.project().timeline.clips.len();
    let err = execute_range_edit(
        &mut host,
        &req(
            300,
            420,
            vec![
                RangeOperation::Batch {
                    speed: Some(2.0),
                    speed_ripple: Some(true),
                    volume_milli_db: Some(-600),
                    gain_milli_db: None,
                    muted: None,
                    opacity_micro: None,
                    style: None,
                    style_strength: None,
                    preset: None,
                    preset_strength: None,
                },
                RangeOperation::Batch {
                    speed: Some(0.0),
                    speed_ripple: Some(true),
                    volume_milli_db: None,
                    gain_milli_db: None,
                    muted: None,
                    opacity_micro: None,
                    style: None,
                    style_strength: None,
                    preset: None,
                    preset_strength: None,
                },
            ],
        ),
    );
    assert!(err.unwrap_err().contains("speed"));
    assert_eq!(host.session.state_hash().unwrap(), before_hash);
    assert_eq!(host.session.project().current_rev, before_rev);
    assert_eq!(host.session.project().timeline.clips.len(), before_clips);
    assert!(host.session.undo_stack().is_empty());
}
