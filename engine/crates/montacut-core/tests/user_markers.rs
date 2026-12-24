mod common;
use common::load_project;
use montacut_core::command::{CommandOutcome, ManualCommand};
use montacut_core::session::Session;
use montacut_ir::model::{UserMarker, UserMarkerKind};

fn marker(id: &str, kind: UserMarkerKind, start: i64, end: i64, name: &str) -> UserMarker {
    UserMarker {
        marker_id: id.into(),
        kind,
        start_frame: start,
        end_frame: end,
        name: name.into(),
        color: "yellow".into(),
        source: "user".into(),
    }
}

#[test]
fn set_user_markers_commits_undoes_and_survives_snapshot() {
    let project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let mut session = Session::new(project);
    let markers = vec![
        marker("marker-1", UserMarkerKind::Point, 30, 30, "훅 시작"),
        marker("marker-2", UserMarkerKind::Range, 60, 90, "댄스 구간"),
    ];
    let outcome = session
        .execute_manual(ManualCommand::SetUserMarkers { markers: markers.clone() })
        .unwrap();
    assert!(matches!(outcome, CommandOutcome::Committed { .. }));
    assert_eq!(session.project().marker_layer.markers, markers);

    let snap = session.export_snapshot();
    let restored = Session::from_snapshot(snap).unwrap();
    assert_eq!(restored.project().marker_layer.markers, markers);
    assert_eq!(restored.state_hash().unwrap(), session.state_hash().unwrap());

    assert!(session.undo().unwrap().is_some());
    assert!(session.project().marker_layer.markers.is_empty());
    assert!(session.redo().unwrap().is_some());
    assert_eq!(session.project().marker_layer.markers, markers);
}

#[test]
fn set_user_markers_rejects_duplicate_or_malformed_markers() {
    let mut session = Session::new(load_project("fixtures/synthetic/exchange/mv_v0.project.json"));
    let invalid_cases = vec![
        vec![
            marker("dup", UserMarkerKind::Point, 0, 0, "a"),
            marker("dup", UserMarkerKind::Point, 10, 10, "b"),
        ],
        vec![marker("m", UserMarkerKind::Point, 10, 12, "point end mismatch")],
        vec![marker("m", UserMarkerKind::Range, 20, 20, "empty range")],
        vec![marker("m", UserMarkerKind::Point, -1, -1, "negative")],
        vec![marker("", UserMarkerKind::Point, 0, 0, "empty id")],
    ];
    for markers in invalid_cases {
        let outcome = session
            .execute_manual(ManualCommand::SetUserMarkers { markers })
            .unwrap();
        assert!(matches!(outcome, CommandOutcome::Rejected { .. }));
    }
    assert!(session.project().marker_layer.markers.is_empty());
}
