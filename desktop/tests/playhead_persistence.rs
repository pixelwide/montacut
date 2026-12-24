use montacut_core::command::{SessionViewIntent, TransportAction};
use montacut_desktop_lib::project_host::ProjectHost;
use std::fs;
use std::path::{Path, PathBuf};

fn fixture_project() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../fixtures/synthetic/exchange/mv_v0.project.json")
}

fn tmp_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "montacut_playhead_persistence_{tag}_{}",
        std::process::id()
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("create temp dir");
    dir
}

#[test]
fn playhead_only_change_is_dirty_and_restored_after_save_and_reopen() {
    let tmp = tmp_dir("main");
    let project_path = fixture_project();
    let store_dir = tmp.join("store");
    let cache_dir = tmp.join("cache");

    let mut host = ProjectHost::open_initial(
        Some(&store_dir),
        Some(&project_path),
        None,
        &cache_dir,
    )
    .expect("open initial host");
    assert!(!host.is_dirty(), "freshly opened store should be clean");

    let saved_rev = host.session.project().current_rev;
    let saved_state_hash = host.session.state_hash().expect("state hash");
    let saved_undo_len = host.session.undo_stack().len();
    let saved_redo_len = host.session.redo_stack().len();

    // Save once, then move only the playhead (view state; no revision bump).
    host.save_generation().expect("initial save");
    assert!(!host.is_dirty(), "save must clear dirty state");

    host.apply_view_intent(SessionViewIntent::Transport(TransportAction::StepFrames(48)))
        .expect("seek playhead");
    assert_eq!(host.session.view_state().playhead.num, 48);
    assert_eq!(host.session.project().current_rev, saved_rev);
    assert_eq!(host.session.state_hash().expect("state hash"), saved_state_hash);
    assert_eq!(host.session.undo_stack().len(), saved_undo_len);
    assert_eq!(host.session.redo_stack().len(), saved_redo_len);
    assert!(
        host.is_dirty(),
        "view-only playhead change must mark host dirty for autosave/shutdown flush"
    );

    // Mirror shutdown/autosave condition: save only when host reports dirty.
    if host.store.is_some() && host.is_dirty() {
        host.save_generation().expect("shutdown save");
    }
    assert!(!host.is_dirty(), "view save must clear dirty state");
    drop(host);

    let reopened = ProjectHost::open_initial(
        Some(&store_dir),
        Some(&project_path),
        None,
        &cache_dir,
    )
    .expect("reopen host");
    assert_eq!(
        reopened.session.view_state().playhead.num,
        48,
        "playhead moved before shutdown must restore after reopen"
    );
    assert_eq!(reopened.session.project().current_rev, saved_rev);
    assert_eq!(reopened.session.state_hash().expect("state hash"), saved_state_hash);
    assert_eq!(reopened.session.undo_stack().len(), saved_undo_len);
    assert_eq!(reopened.session.redo_stack().len(), saved_redo_len);
    assert!(!reopened.is_dirty(), "reopened store should be clean");

    let _ = fs::remove_dir_all(&tmp);
}
