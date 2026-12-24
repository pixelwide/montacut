use montacut_ir::model::{Beat, BeatKind, MarkerSource};
use montacut_ir::time::RationalTime;
use montacut_solver::{Stage1Overrides, prepare_stage1};

#[test]
fn stage1_preserves_beat_human_verified_flag() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../fixtures/synthetic/exchange/mv_v0.project.json");
    let project: montacut_ir::model::Project =
        serde_json::from_slice(&std::fs::read(path).expect("fixture readable"))
            .expect("fixture parses");
    let auto_beat = Beat {
        beat_id: "beat_auto_verify_test".into(),
        kind: BeatKind::DownbeatGrid,
        time: RationalTime::new(30, 30, 1),
        bar_index: Some(0),
        beat_in_bar: Some(0),
        is_downbeat: Some(true),
        cut_intent: true,
        source: MarkerSource::Auto,
        human_verified: false,
    };
    let overrides = Stage1Overrides {
        manual_beats: vec![auto_beat.clone()],
        ..Default::default()
    };
    let ctx = prepare_stage1(&project, None, &overrides).expect("stage1");
    let got = ctx
        .prepared_project
        .timeline
        .markers
        .beats
        .iter()
        .find(|b| b.beat_id == auto_beat.beat_id)
        .expect("injected beat present");
    assert!(!got.human_verified, "auto injected beat must stay unverified");

    let mut manual = auto_beat;
    manual.beat_id = "beat_manual_verify_test".into();
    manual.source = MarkerSource::Manual;
    manual.human_verified = true;
    let overrides = Stage1Overrides {
        manual_beats: vec![manual.clone()],
        ..Default::default()
    };
    let ctx = prepare_stage1(&project, None, &overrides).expect("stage1");
    let got = ctx
        .prepared_project
        .timeline
        .markers
        .beats
        .iter()
        .find(|b| b.beat_id == manual.beat_id)
        .expect("manual beat present");
    assert!(got.human_verified);
}
