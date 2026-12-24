mod common;

use common::load_project;
use montacut_core::{CommandOutcome, ManualCommand, ProjectStore, Session};
use montacut_ir::canon::state_hash;
use montacut_ir::model::{EffectApplyMode, EffectKind, EffectLayer};
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;

fn runtime_tmp_dir(name: &str) -> PathBuf {
    let base = common::repo_root()
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join(".build-cache/montacut-runtime-cache/fx-stack");
    let dir = base.join(name);
    if dir.exists() {
        fs::remove_dir_all(&dir).expect("clean prior test dir");
    }
    fs::create_dir_all(&dir).expect("create tmp test dir");
    dir
}

fn layer(id: &str, kind: EffectKind, ty: &str, params: &[(&str, serde_json::Value)]) -> EffectLayer {
    let mut map = BTreeMap::new();
    for (k, v) in params {
        map.insert((*k).to_string(), v.clone());
    }
    EffectLayer {
        id: id.into(),
        kind,
        effect_type: ty.into(),
        enabled: true,
        bypass: false,
        params: map,
    }
}

fn clip_effects(session: &Session, clip_id: &str) -> Vec<EffectLayer> {
    session
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == clip_id)
        .expect("clip exists")
        .effects
        .clone()
}

#[test]
fn effect_stack_is_non_destructive_multi_layer_and_undoable() {
    let project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let clip_ids: Vec<String> = project
        .timeline
        .clips
        .iter()
        .map(|c| c.clip_id.clone())
        .collect();
    assert!(clip_ids.len() >= 2, "fixture needs multiple clips");
    let first = clip_ids[0].clone();
    let second = clip_ids[1].clone();
    let original_clip = project
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == first)
        .unwrap()
        .clone();
    let h0 = state_hash(&project).unwrap();

    let mut session = Session::new(project);
    // Multi-apply: stack a video color layer then an audio gain layer in order.
    let out = session
        .execute_manual(ManualCommand::AddClipEffect {
            clip_id: first.clone(),
            effect: layer(
                "fx-color-1",
                EffectKind::Video,
                "color",
                &[
                    ("brightness", serde_json::json!(0.25)),
                    ("contrast", serde_json::json!(0.1)),
                ],
            ),
            index: None,
        })
        .unwrap();
    assert!(matches!(out, CommandOutcome::Committed { rev: 1, .. }));
    let out = session
        .execute_manual(ManualCommand::AddClipEffect {
            clip_id: first.clone(),
            effect: layer(
                "fx-gain-1",
                EffectKind::Audio,
                "gain",
                &[("gainDb", serde_json::json!(-6.0))],
            ),
            index: None,
        })
        .unwrap();
    assert!(matches!(out, CommandOutcome::Committed { rev: 2, .. }));
    assert_eq!(clip_effects(&session, &first).len(), 2);
    assert_eq!(clip_effects(&session, &first)[0].effect_type, "color");
    assert_eq!(clip_effects(&session, &first)[1].effect_type, "gain");
    assert_ne!(state_hash(session.project()).unwrap(), h0);

    // Original clip source/timing/transform data are untouched (non-destructive).
    let after_clip = session
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == first)
        .unwrap();
    assert_eq!(after_clip.src_range, original_clip.src_range);
    assert_eq!(after_clip.tl_range, original_clip.tl_range);
    assert_eq!(after_clip.transform, original_clip.transform);
    assert_eq!(after_clip.asset_id, original_clip.asset_id);

    // Reorder, toggle off, toggle on, and delete a layer.
    session
        .execute_manual(ManualCommand::MoveClipEffect {
            clip_id: first.clone(),
            effect_id: "fx-gain-1".into(),
            to_index: 0,
        })
        .unwrap();
    assert_eq!(clip_effects(&session, &first)[0].effect_type, "gain");
    session
        .execute_manual(ManualCommand::SetClipEffectEnabled {
            clip_id: first.clone(),
            effect_id: "fx-gain-1".into(),
            enabled: false,
        })
        .unwrap();
    assert!(!clip_effects(&session, &first)[0].enabled);
    session
        .execute_manual(ManualCommand::SetClipEffectEnabled {
            clip_id: first.clone(),
            effect_id: "fx-gain-1".into(),
            enabled: true,
        })
        .unwrap();
    session
        .execute_manual(ManualCommand::SetClipEffectParams {
            clip_id: first.clone(),
            effect_id: "fx-gain-1".into(),
            params: BTreeMap::from([("gainDb".to_string(), serde_json::json!(-3.0))]),
        })
        .unwrap();
    assert_eq!(
        clip_effects(&session, &first)[0].params.get("gainDb"),
        Some(&serde_json::json!(-3))
    );

    // Apply the first clip's stack to all clips (append, fresh ids).
    let out = session
        .execute_manual(ManualCommand::ApplyClipEffects {
            source_clip_id: first.clone(),
            target_clip_ids: vec![],
            mode: EffectApplyMode::Append,
        })
        .unwrap();
    assert!(matches!(out, CommandOutcome::Committed { .. }));
    for cid in &clip_ids {
        let stack = clip_effects(&session, cid);
        assert_eq!(stack.len(), 2, "clip {cid} should have the applied stack");
        assert!(stack.iter().any(|l| l.effect_type == "color"));
        assert!(stack.iter().any(|l| l.effect_type == "gain"));
    }
    // Source clip was not duplicated onto itself.
    assert_eq!(clip_effects(&session, &first).len(), 2);

    // Remove one layer from the source; other clips keep their stacks.
    session
        .execute_manual(ManualCommand::RemoveClipEffect {
            clip_id: first.clone(),
            effect_id: "fx-gain-1".into(),
        })
        .unwrap();
    assert_eq!(clip_effects(&session, &first).len(), 1);
    assert_eq!(clip_effects(&session, &second).len(), 2);

    // Remove a layer type from every clip at once.
    session
        .execute_manual(ManualCommand::RemoveEffectFromClips {
            effect_id: None,
            effect_type: Some("color".into()),
            kind: None,
            clip_ids: vec![],
        })
        .unwrap();
    assert!(clip_effects(&session, &first).is_empty());
    assert!(
        clip_effects(&session, &second)
            .iter()
            .all(|l| l.effect_type != "color")
    );

    // Undo/redo target the effect stack as a normal project revision.
    let before_undo = clip_effects(&session, &second);
    session.undo().unwrap().expect("undo remove-all");
    assert_eq!(clip_effects(&session, &second).len(), 2);
    session.redo().unwrap().expect("redo remove-all");
    assert_eq!(clip_effects(&session, &second), before_undo);

    // Clear all stacks -> original clip output restored (no effect layers).
    session
        .execute_manual(ManualCommand::ClearClipEffects { clip_ids: vec![] })
        .unwrap();
    for cid in &clip_ids {
        assert!(clip_effects(&session, cid).is_empty());
    }
}

#[test]
fn effect_stack_persists_across_save_and_reopen() {
    let project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let first = project.timeline.clips[0].clip_id.clone();
    let mut session = Session::new(project);
    session
        .execute_manual(ManualCommand::AddClipEffect {
            clip_id: first.clone(),
            effect: layer(
                "fx-style-1",
                EffectKind::Video,
                "style",
                &[
                    ("style", serde_json::json!("필름")),
                    ("strength", serde_json::json!(0.7)),
                ],
            ),
            index: None,
        })
        .unwrap();
    session
        .execute_manual(ManualCommand::AddClipEffect {
            clip_id: first.clone(),
            effect: layer(
                "fx-fade-1",
                EffectKind::Audio,
                "fade",
                &[
                    ("fadeInSeconds", serde_json::json!(0.4)),
                    ("fadeOutSeconds", serde_json::json!(0.5)),
                ],
            ),
            index: None,
        })
        .unwrap();
    let dir = runtime_tmp_dir("persist");
    let (mut store, _meta) = ProjectStore::init_handle(&dir, &session).expect("init store");
    store.save_generation(&session).expect("save generation");
    let expected = clip_effects(&session, &first);
    drop(store);
    let (_reopened_store, session2, report) =
        ProjectStore::open_store_with_session_init(&dir, |_| {}).expect("reopen store");
    assert!(report.replayed_tail_entries == 0 || report.active_generation >= 1);
    assert_eq!(clip_effects(&session2, &first), expected);
}

#[test]
fn effect_params_fractional_json_error_is_atomic_and_decimal_string_applies() {
    let project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let first = project.timeline.clips[0].clip_id.clone();
    let mut session = Session::new(project);
    session
        .execute_manual(ManualCommand::AddClipEffect {
            clip_id: first.clone(),
            effect: layer(
                "fx-color-1",
                EffectKind::Video,
                "color",
                &[
                    ("brightness", serde_json::json!("0.35")),
                    ("contrast", serde_json::json!("0.1")),
                ],
            ),
            index: None,
        })
        .unwrap();

    let dir = runtime_tmp_dir("atomic-params");
    let (mut store, _meta) = ProjectStore::init_handle(&dir, &session).expect("init store");
    store.save_generation(&session).expect("save generation");

    let rev_before = session.project().current_rev;
    let audit_before = session.project().audit_seq;
    let hash_before = state_hash(session.project()).unwrap();
    let params_before = clip_effects(&session, &first)[0].params.clone();

    // Fractional JSON number is not canonical IR; the commit must fail before
    // mutating state/rev/audit or appending to op_log.
    let err = store
        .commit_manual(
            &mut session,
            ManualCommand::SetClipEffectParams {
                clip_id: first.clone(),
                effect_id: "fx-color-1".into(),
                params: BTreeMap::from([
                    ("brightness".to_string(), serde_json::json!(0.42)),
                    ("contrast".to_string(), serde_json::json!("0.1")),
                ]),
            },
            true,
        )
        .unwrap_err();
    assert!(matches!(err, montacut_core::StoreError::Core(_)));
    assert_eq!(session.project().current_rev, rev_before);
    assert_eq!(session.project().audit_seq, audit_before);
    assert_eq!(state_hash(session.project()).unwrap(), hash_before);
    assert_eq!(clip_effects(&session, &first)[0].params, params_before);
    assert_eq!(store.last_log_seq(), 0);

    // The normal UI path (decimal string) still commits and persists.
    let out = store
        .commit_manual(
            &mut session,
            ManualCommand::SetClipEffectParams {
                clip_id: first.clone(),
                effect_id: "fx-color-1".into(),
                params: BTreeMap::from([
                    ("brightness".to_string(), serde_json::json!("0.42")),
                    ("contrast".to_string(), serde_json::json!("0.1")),
                ]),
            },
            true,
        )
        .unwrap();
    assert!(matches!(out, CommandOutcome::Committed { rev, .. } if rev == rev_before + 1));
    assert_eq!(session.project().current_rev, rev_before + 1);
    assert_eq!(
        clip_effects(&session, &first)[0].params.get("brightness"),
        Some(&serde_json::json!("0.42"))
    );
    assert_eq!(store.last_log_seq(), 1);

    drop(store);
    let (_reopened_store, session2, _report) =
        ProjectStore::open_store_with_session_init(&dir, |_| {}).expect("reopen store");
    assert_eq!(
        clip_effects(&session2, &first)[0].params.get("brightness"),
        Some(&serde_json::json!("0.42"))
    );
}
