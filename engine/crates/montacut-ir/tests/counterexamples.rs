//! Counterexamples (one injection each, kind and path compared) and positive controls.

mod common;

use common::*;
use montacut_ir::canon::to_value;
use montacut_ir::model::*;
use montacut_ir::synthetic::{build_mv, build_mv_history, build_recipe, build_shorts};
use montacut_ir::validate::*;
use serde_json::{Value, json};

fn find_mut<'a>(arr: &'a mut Value, key: &str, id: &str) -> &'a mut Value {
    arr.as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|x| x[key] == id)
        .unwrap_or_else(|| panic!("no {key}={id}"))
}

fn clip<'a>(j: &'a mut Value, id: &str) -> &'a mut Value {
    find_mut(&mut j["timeline"]["clips"], "clip_id", id)
}
fn track<'a>(j: &'a mut Value, id: &str) -> &'a mut Value {
    find_mut(&mut j["timeline"]["tracks"], "track_id", id)
}
fn lock<'a>(j: &'a mut Value, id: &str) -> &'a mut Value {
    find_mut(&mut j["lock_table"], "lock_id", id)
}

fn mutated(p: &Project, f: impl Fn(&mut Value)) -> Project {
    let mut j = to_value(p).unwrap();
    f(&mut j);
    serde_json::from_value(j).expect("mutated project still parses")
}

fn has(v: &[Violation], kind: ViolationKind, path: &str) -> bool {
    v.iter().any(|x| x.kind == kind && x.path == path)
}

struct Case {
    name: &'static str,
    kind: ViolationKind,
    path: &'static str,
    m: Box<dyn Fn(&mut Value)>,
}

fn case(
    name: &'static str,
    kind: ViolationKind,
    path: &'static str,
    m: impl Fn(&mut Value) + 'static,
) -> Case {
    Case {
        name,
        kind,
        path,
        m: Box::new(m),
    }
}

fn run_cases(p: &Project, cases: Vec<Case>) -> usize {
    assert!(
        validate_project(p).is_empty(),
        "positive control must be clean"
    );
    let n = cases.len();
    for c in cases {
        let bad = mutated(p, &c.m);
        let v = validate_project(&bad);
        assert!(
            has(&v, c.kind, c.path),
            "{}: expected {} at {}; got {:?}",
            c.name,
            c.kind.as_str(),
            c.path,
            v.iter()
                .map(|x| format!("{} {}", x.kind.as_str(), x.path))
                .collect::<Vec<_>>()
        );
        println!("CASE {} | {} | {}", c.name, c.kind.as_str(), c.path);
    }
    n
}

#[test]
fn mv_counterexamples_report_kind_and_path() {
    let p = build_mv(&mv_spec(), 0);
    use ViolationKind::*;
    let cases = vec![
        case(
            "zero-length range",
            ZeroLengthRange,
            "/timeline/clips/clp_expr_F/tl_range",
            |j| clip(j, "clp_expr_F")["tl_range"]["end"]["num"] = 240.into(),
        ),
        case(
            "reversed range",
            ReversedRange,
            "/timeline/clips/clp_expr_F/tl_range",
            |j| clip(j, "clp_expr_F")["tl_range"]["end"]["num"] = 239.into(),
        ),
        case(
            "zero-length source range",
            ZeroLengthRange,
            "/timeline/clips/clp_expr_F/src_range",
            |j| clip(j, "clp_expr_F")["src_range"]["end"]["num"] = 40.into(),
        ),
        case(
            "source overrun at the end",
            SourceOverrun,
            "/timeline/clips/clp_expr_F/src_range/end",
            |j| clip(j, "clp_expr_F")["src_range"]["end"]["num"] = 101.into(),
        ),
        case(
            "source overrun at the start",
            SourceOverrun,
            "/timeline/clips/clp_expr_F/src_range/start",
            |j| {
                let c = clip(j, "clp_expr_F");
                c["src_range"]["start"]["num"] = (-1).into();
                c["src_range"]["end"]["num"] = 59.into();
            },
        ),
        case(
            "source length differs from timeline length",
            SourceLengthMismatch,
            "/timeline/clips/clp_expr_F/src_range",
            |j| clip(j, "clp_expr_F")["src_range"]["end"]["num"] = 99.into(),
        ),
        case(
            "zero timebase",
            ZeroDenominator,
            "/timeline/clips/clp_expr_F/tl_range/start/timebase",
            |j| clip(j, "clp_expr_F")["tl_range"]["start"]["timebase"] = 0.into(),
        ),
        case(
            "zero rate_den",
            ZeroDenominator,
            "/timeline/clips/clp_expr_F/tl_range/end/rate_den",
            |j| clip(j, "clp_expr_F")["tl_range"]["end"]["rate_den"] = 0.into(),
        ),
        case(
            "zero speed denominator",
            ZeroDenominator,
            "/timeline/clips/clp_expr_F/speed/den",
            |j| clip(j, "clp_expr_F")["speed"]["den"] = 0.into(),
        ),
        case(
            "zero target duration timebase",
            ZeroDenominator,
            "/timeline/sequence/target_duration/timebase",
            |j| j["timeline"]["sequence"]["target_duration"]["timebase"] = 0.into(),
        ),
        case(
            "range arithmetic overflow",
            TimeOverflow,
            "/timeline/clips/clp_intro_I/tl_range",
            |j| {
                let c = clip(j, "clp_intro_I");
                c["tl_range"]["start"]["num"] = json!(i64::MIN + 1);
                c["tl_range"]["end"]["num"] = json!(i64::MAX);
            },
        ),
        case(
            "asset window overflow",
            TimeOverflow,
            "/assets/ast_expr_F/duration",
            |j| {
                let a = find_mut(&mut j["assets"], "asset_id", "ast_expr_F");
                a["source_start"]["num"] = json!(i64::MAX);
            },
        ),
        case(
            "unapproved overlap on one track",
            TrackOverlap,
            "/timeline/clips/clp_dance_D/tl_range",
            |j| {
                let c = clip(j, "clp_dance_D");
                c["tl_range"]["start"]["num"] = 290.into();
                c["src_range"]["start"]["num"] = 90.into();
            },
        ),
        case(
            "overlap with an unapproved transition",
            TrackOverlap,
            "/timeline/clips/clp_dance_D/tl_range",
            |j| {
                let c = clip(j, "clp_dance_D");
                c["tl_range"]["start"]["num"] = 290.into();
                c["src_range"]["start"]["num"] = 90.into();
                c["transition_in"] = json!({"kind":"dissolve","duration":{"num":10,"timebase":30,"rate_den":1},"spans_adjacent_frames":10,"approved":false});
            },
        ),
        case(
            "overlap with a transition of another length",
            TrackOverlap,
            "/timeline/clips/clp_dance_D/tl_range",
            |j| {
                let c = clip(j, "clp_dance_D");
                c["tl_range"]["start"]["num"] = 290.into();
                c["src_range"]["start"]["num"] = 90.into();
                c["transition_in"] = json!({"kind":"dissolve","duration":{"num":5,"timebase":30,"rate_den":1},"spans_adjacent_frames":5,"approved":true});
            },
        ),
        case(
            "unusable_quarantined asset",
            UnusableOrIsolated,
            "/timeline/clips/clp_dance_D/asset_id",
            |j| clip(j, "clp_dance_D")["asset_id"] = "ast_bad_take".into(),
        ),
        case(
            "reserve_unselected asset",
            UnusableOrIsolated,
            "/timeline/clips/clp_dance_D/asset_id",
            |j| clip(j, "clp_dance_D")["asset_id"] = "ast_reserve_take".into(),
        ),
        case(
            "reserve_unselected short asset",
            UnusableOrIsolated,
            "/timeline/clips/clp_end_E/asset_id",
            |j| clip(j, "clp_end_E")["asset_id"] = "ast_end_L58".into(),
        ),
        case(
            "reference_isolated asset",
            UnusableOrIsolated,
            "/timeline/clips/clp_dance_D/asset_id",
            |j| clip(j, "clp_dance_D")["asset_id"] = "ast_ref_final".into(),
        ),
        case(
            "guide track exported",
            GuideAudioLeak,
            "/timeline/tracks/trk_a_vocal_guide/export_enabled",
            |j| track(j, "trk_a_vocal_guide")["export_enabled"] = true.into(),
        ),
        case(
            "mr guide track exported",
            GuideAudioLeak,
            "/timeline/tracks/trk_a_mr_guide/export_enabled",
            |j| track(j, "trk_a_mr_guide")["export_enabled"] = true.into(),
        ),
        case(
            "embedded MV audio active",
            GuideAudioLeak,
            "/timeline/clips/clp_intro_I/audio_link/muted",
            |j| clip(j, "clp_intro_I")["audio_link"]["muted"] = false.into(),
        ),
        case(
            "guide asset on an exported track",
            GuideAudioLeak,
            "/timeline/clips/clp_master_audio/asset_id",
            |j| clip(j, "clp_master_audio")["asset_id"] = "ast_vocal_guide".into(),
        ),
        case(
            "unapproved speed",
            UnapprovedSpeed,
            "/timeline/clips/clp_expr_F/speed",
            |j| clip(j, "clp_expr_F")["speed"] = json!({"num":3,"den":2}),
        ),
        case(
            "invalid speed",
            InvalidSpeed,
            "/timeline/clips/clp_expr_F/speed",
            |j| clip(j, "clp_expr_F")["speed"] = json!({"num":0,"den":1}),
        ),
        case(
            "unapproved freeze padding",
            FreezePadUnapproved,
            "/timeline/clips/clp_expr_F/freeze_pad_frames",
            |j| clip(j, "clp_expr_F")["freeze_pad_frames"] = 2.into(),
        ),
        case(
            "unknown asset",
            UnknownReference,
            "/timeline/clips/clp_expr_F/asset_id",
            |j| clip(j, "clp_expr_F")["asset_id"] = "ast_nope".into(),
        ),
        case(
            "unknown track",
            UnknownReference,
            "/timeline/clips/clp_expr_F/track_id",
            |j| clip(j, "clp_expr_F")["track_id"] = "trk_nope".into(),
        ),
        case(
            "unknown lock scope clip",
            UnknownReference,
            "/lock_table/lck_expr_F/scope/clip_ids",
            |j| lock(j, "lck_expr_F")["scope"]["clip_ids"] = json!(["clp_nope"]),
        ),
        case(
            "unknown anchor",
            UnknownReference,
            "/lock_table/lck_vocal_S/constraints/anchor_ids",
            |j| lock(j, "lck_vocal_S")["constraints"]["anchor_ids"] = json!(["vsync_nope"]),
        ),
        case(
            "off the frame grid",
            OffGrid,
            "/timeline/clips/clp_expr_F/tl_range/start",
            |j| {
                clip(j, "clp_expr_F")["tl_range"]["start"] =
                    json!({"num":5,"timebase":24,"rate_den":1})
            },
        ),
        case(
            "clip after the sequence end",
            OutsideSequence,
            "/timeline/clips/clp_end_G/tl_range/end",
            |j| {
                clip(j, "clp_end_G")["tl_range"]["end"]["num"] = 901.into();
                clip(j, "clp_end_G")["src_range"]["end"]["num"] = 31.into();
            },
        ),
        case(
            "offline asset",
            AssetOffline,
            "/timeline/clips/clp_expr_F/asset_id",
            |j| find_mut(&mut j["assets"], "asset_id", "ast_expr_F")["status"] = "offline".into(),
        ),
        case(
            "hash mismatch asset",
            AssetOffline,
            "/timeline/clips/clp_expr_F/asset_id",
            |j| {
                find_mut(&mut j["assets"], "asset_id", "ast_expr_F")["status"] =
                    "hash_mismatch".into()
            },
        ),
        case(
            "video clip on an audio asset",
            TrackKindMismatch,
            "/timeline/clips/clp_intro_I/asset_id",
            |j| clip(j, "clp_intro_I")["asset_id"] = "ast_master_audio".into(),
        ),
        case(
            "pinned sync with tolerance",
            LockShape,
            "/lock_table/lck_vocal_S",
            |j| lock(j, "lck_vocal_S")["constraints"]["tolerance_frames"] = 1.into(),
        ),
        case(
            "protected set without entry",
            ProtectedSetMismatch,
            "/cumulative_protected_set/protected_lock_id_set",
            |j| {
                j["cumulative_protected_set"]["protected_lock_id_set"]
                    .as_array_mut()
                    .unwrap()
                    .push("lck_extra".into())
            },
        ),
        case(
            "wrong schema version",
            SchemaVersion,
            "/schema_version",
            |j| j["schema_version"] = "montacut-ir/0.2.0".into(),
        ),
        case(
            "duplicate clip id",
            DuplicateId,
            "/timeline/clips/clp_intro_I",
            |j| {
                let c = clip(j, "clp_intro_I").clone();
                j["timeline"]["clips"].as_array_mut().unwrap().push(c);
            },
        ),
    ];
    let n = run_cases(&p, cases);
    println!("COUNTEREXAMPLES specimen=mv detected={n}/{n}");
    assert!(n >= 38);
}

#[test]
fn shorts_counterexamples_report_kind_and_path() {
    let p = build_shorts(&shorts_spec());
    use ViolationKind::*;
    let cases = vec![
        case(
            "audio role not allowed",
            AudioSourceNotAllowed,
            "/timeline/clips/clp_sfx_hit/asset_id",
            |j| {
                j["timeline"]["sequence"]["output_policy"]["allowed_audio_roles"] =
                    json!(["bgm", "dialogue"])
            },
        ),
        case(
            "guide track exported",
            GuideAudioLeak,
            "/timeline/tracks/trk_a_guide/export_enabled",
            |j| track(j, "trk_a_guide")["export_enabled"] = true.into(),
        ),
        case(
            "guide asset in the dialogue track",
            GuideAudioLeak,
            "/timeline/clips/clp_dialogue/asset_id",
            |j| clip(j, "clp_dialogue")["asset_id"] = "ast_vocal_guide".into(),
        ),
        case(
            "embedded speaker audio active",
            GuideAudioLeak,
            "/timeline/clips/clp_speaker/audio_link/muted",
            |j| clip(j, "clp_speaker")["audio_link"]["muted"] = false.into(),
        ),
        case(
            "dialogue source overrun",
            SourceOverrun,
            "/timeline/clips/clp_dialogue/src_range/end",
            |j| {
                let a = find_mut(&mut j["assets"], "asset_id", "ast_dialogue");
                a["duration"]["num"] = 239_999.into()
            },
        ),
        case(
            "LOCK-05 without relative anchor",
            LockShape,
            "/lock_table/lck_pause",
            |j| lock(j, "lck_pause")["constraints"]["relative_anchor"] = Value::Null,
        ),
        case(
            "subtitle on an unknown track",
            UnknownReference,
            "/timeline/subtitles/sub_01/track_id",
            |j| j["timeline"]["subtitles"][0]["track_id"] = "trk_nope".into(),
        ),
        case(
            "zero-length subtitle",
            ZeroLengthRange,
            "/timeline/subtitles/sub_01/tl_range",
            |j| j["timeline"]["subtitles"][0]["tl_range"]["end"]["num"] = 0.into(),
        ),
    ];
    let n = run_cases(&p, cases);
    println!("COUNTEREXAMPLES specimen=shorts detected={n}/{n}");
}

#[test]
fn violations_map_to_the_ir_conflict_codes() {
    assert_eq!(
        ViolationKind::UnusableOrIsolated.conflict_code(),
        Some(ConflictCode::UnusableOrIsolated)
    );
    assert_eq!(
        ViolationKind::GuideAudioLeak.conflict_code(),
        Some(ConflictCode::GuideAudioLeak)
    );
    assert_eq!(
        ViolationKind::UnapprovedSpeed.conflict_code(),
        Some(ConflictCode::UnapprovedSpeed)
    );
    assert_eq!(ViolationKind::ZeroLengthRange.conflict_code(), None);
    assert_eq!(
        ConflictCode::UnusableOrIsolated.as_str(),
        "CONFLICT_UNUSABLE_OR_ISOLATED"
    );
    assert_eq!(
        ConflictCode::GuideAudioLeak.as_str(),
        "CONFLICT_GUIDE_AUDIO_LEAK"
    );
    assert_eq!(
        ViolationKind::UnusableOrIsolated.as_str(),
        "CONFLICT_UNUSABLE_OR_ISOLATED"
    );
    assert_eq!(
        ViolationKind::GuideAudioLeak.as_str(),
        "CONFLICT_GUIDE_AUDIO_LEAK"
    );
}

#[test]
fn each_non_active_pool_status_is_rejected_for_edit_branch_and_output() {
    let spec = mv_spec();
    let p = build_mv(&spec, 0);
    let history = build_mv_history(&spec);
    let recipe = build_recipe(&build_mv(&spec, 2));
    let mut n = 0;
    for (asset, status) in [
        ("ast_bad_take", "unusable_quarantined"),
        ("ast_reserve_take", "reserve_unselected"),
        ("ast_ref_final", "reference_isolated"),
    ] {
        // Edit (timeline clip).
        let bad = mutated(&p, |j| clip(j, "clp_dance_D")["asset_id"] = asset.into());
        assert!(
            has(
                &validate_project(&bad),
                ViolationKind::UnusableOrIsolated,
                "/timeline/clips/clp_dance_D/asset_id"
            ),
            "{status}: clip"
        );
        // Candidate (branch operation).
        let mut b = to_value(&history.candidate_branch).unwrap();
        b["bundles"][0]["ops"][0]["new_asset_id"] = asset.into();
        let b: CandidateBranch = serde_json::from_value(b).unwrap();
        let first_bundle = b.bundles[0].bundle_id.clone();
        let op = b.bundles[0].ops[0].op_id.clone();
        let v = validate_branch(&p, &b);
        assert!(
            has(
                &v,
                ViolationKind::UnusableOrIsolated,
                &format!("/candidate_branch/bundles/{first_bundle}/ops/{op}/new_asset_id")
            ),
            "{status}: branch {v:?}"
        );
        // Output (recipe).
        let mut r = to_value(&recipe).unwrap();
        r["assets"][0]["asset_id"] = asset.into();
        let r: RenderRecipe = serde_json::from_value(r).unwrap();
        let v = validate_recipe(&p, &r);
        assert!(
            has(
                &v,
                ViolationKind::UnusableOrIsolated,
                &format!("/render_recipe/assets/{asset}")
            ),
            "{status}: recipe {v:?}"
        );
        n += 3;
    }
    // Control: the active asset is accepted by the same checks.
    assert!(validate_branch(&p, &history.candidate_branch).is_empty());
    println!("POOL_STATUS_REJECTIONS checks={n}");
}

#[test]
fn recipe_and_intent_violations() {
    let spec = mv_spec();
    let p = build_mv(&spec, 2);
    let recipe = build_recipe(&p);
    assert!(
        validate_recipe(&p, &recipe).is_empty(),
        "{:?}",
        validate_recipe(&p, &recipe)
    );
    let mut j = to_value(&recipe).unwrap();
    j["color_transform"] = "other".into();
    let tampered: RenderRecipe = serde_json::from_value(j).unwrap();
    assert!(has(
        &validate_recipe(&p, &tampered),
        ViolationKind::RecipeMismatch,
        "/render_recipe/recipe_hash"
    ));
    let mut j = to_value(&recipe).unwrap();
    j["assets"][0]["content_sha256"] = "sha256:00".into();
    let tampered: RenderRecipe = serde_json::from_value(j).unwrap();
    let v = validate_recipe(&p, &tampered);
    assert!(v.iter().any(|x| x.kind == ViolationKind::RecipeMismatch && x.path.ends_with("/content_sha256")));

    let h = build_mv_history(&spec);
    assert!(validate_intent(&h.edit_intent).is_empty());
    let mut i = to_value(&h.edit_intent).unwrap();
    let r0 = i["allowed_ranges"][0].clone();
    i["allowed_ranges"] = json!([r0.clone(), r0]);
    let bad: EditIntent = serde_json::from_value(i).unwrap();
    assert!(has(
        &validate_intent(&bad),
        ViolationKind::AllowedRangesNotDisjoint,
        "/edit_intent/allowed_ranges/1"
    ));
}

fn with_transition(p: &Project, approved: bool, frames: i64) -> Project {
    mutated(p, move |j| {
        let c = clip(j, "clp_dance_D");
        c["tl_range"]["start"]["num"] = 290.into();
        c["src_range"]["start"]["num"] = 90.into();
        c["transition_in"] = json!({"kind":"dissolve","duration":{"num":frames,"timebase":30,"rate_den":1},"spans_adjacent_frames":frames,"approved":approved});
    })
}

#[test]
fn positive_controls_are_accepted() {
    let spec = mv_spec();
    let p = build_mv(&spec, 0);
    let mut n = 0;
    // Normal specimens.
    for rev in 0..=2 {
        assert!(validate_project(&build_mv(&spec, rev)).is_empty());
        n += 1;
    }
    assert!(validate_project(&build_shorts(&shorts_spec())).is_empty());
    n += 1;
    // An explicitly approved transition that covers the overlap exactly.
    let ok = with_transition(&p, true, 10);
    let v = validate_project(&ok);
    assert!(v.is_empty(), "{v:?}");
    n += 1;
    // The same overlap without approval or with another length stays an error.
    assert!(!validate_project(&with_transition(&p, false, 10)).is_empty());
    assert!(!validate_project(&with_transition(&p, true, 5)).is_empty());
    // Adjacent clips on one track (the specimens themselves) and overlapping clips on different
    // tracks (the master audio spans every video clip) are accepted.
    let j = to_value(&p).unwrap();
    let v1 = sorted_clips(&j, "trk_v1");
    assert!(
        v1.windows(2)
            .all(|w| range(&w[0]["tl_range"]).1 == range(&w[1]["tl_range"]).0)
    );
    let audio = sorted_clips(&j, "trk_a_master");
    assert_eq!(range(&audio[0]["tl_range"]), (0, 900));
    n += 2;
    // A guide asset on a muted, non-exported guide track is accepted (specimens carry one).
    assert!(
        j["timeline"]["clips"]
            .as_array()
            .unwrap()
            .iter()
            .any(|c| c["asset_id"] == "ast_vocal_guide")
    );
    n += 1;
    println!("POSITIVE_CONTROLS accepted={n}");
}
