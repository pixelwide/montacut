//! Canonical JSON and the four hashes.

mod common;

use common::*;
use montacut_ir::canon::*;
use montacut_ir::framemap::frame_map_hash;
use montacut_ir::model::*;
use montacut_ir::synthetic::{build_mv, build_mv_history, build_recipe, build_shorts};
use montacut_ir::time::{RationalTime, TimeRange};
use serde_json::{Value, json};

fn project() -> Project {
    build_mv(&mv_spec(), 1)
}

fn edit(p: &Project, f: impl Fn(&mut Value)) -> Project {
    let mut j = to_value(p).unwrap();
    f(&mut j);
    serde_json::from_value(j).unwrap()
}

fn clip<'a>(j: &'a mut Value, id: &str) -> &'a mut Value {
    j["timeline"]["clips"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|c| c["clip_id"] == id)
        .unwrap()
}

/// Same JSON written with the object keys in descending order.
fn reversed_key_text(v: &Value) -> String {
    match v {
        Value::Object(m) => {
            let mut keys: Vec<&String> = m.keys().collect();
            keys.sort();
            keys.reverse();
            let parts: Vec<String> = keys
                .iter()
                .map(|k| {
                    format!(
                        "{}:{}",
                        serde_json::to_string(k).unwrap(),
                        reversed_key_text(&m[*k])
                    )
                })
                .collect();
            format!("{{{}}}", parts.join(","))
        }
        Value::Array(a) => format!(
            "[{}]",
            a.iter()
                .map(reversed_key_text)
                .collect::<Vec<_>>()
                .join(",")
        ),
        other => other.to_string(),
    }
}

#[test]
fn canonical_text_rules() {
    assert_eq!(
        canonical_text(&json!({"b": 1, "a": null, "c": [2, {"z": 1, "y": 2}]})).unwrap(),
        r#"{"a":null,"b":1,"c":[2,{"y":2,"z":1}]}"#
    );
    assert_eq!(
        canonical_text(&json!("한글 \"q\" \n")).unwrap(),
        "\"한글 \\\"q\\\" \\n\""
    );
    // Keys sort by UTF-8 bytes (code points), not by UTF-16 units.
    assert_eq!(
        canonical_text(&json!({"\u{1F600}": 1, "\u{FF5E}": 2})).unwrap(),
        "{\"\u{FF5E}\":2,\"\u{1F600}\":1}"
    );
    // Floats and exponents are rejected, never rounded.
    assert!(
        matches!(canonical_text(&json!({"a": 1.5})), Err(CanonError::NonInteger(p)) if p == "/a")
    );
    assert!(canonical_text(&serde_json::from_str::<Value>("{\"a\":1e3}").unwrap()).is_err());
    // Set arrays sort by id, ordered arrays keep their order.
    let t = canonical_normalized(
        &json!({"clips": [{"clip_id": "b"}, {"clip_id": "a"}], "effect_order": ["z", "a"]}),
    )
    .unwrap();
    assert_eq!(
        t,
        r#"{"clips":[{"clip_id":"a"},{"clip_id":"b"}],"effect_order":["z","a"]}"#
    );
}

#[test]
fn hash_text_has_the_sha256_prefix() {
    let h = state_hash(&project()).unwrap();
    assert!(h.starts_with("sha256:") && h.len() == 7 + 64);
    // Known vector: SHA-256 of the empty string.
    assert_eq!(
        sha256_hex(b""),
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    );
    assert_eq!(
        hash_value(&json!({})).unwrap(),
        format!("sha256:{}", sha256_hex(b"{}"))
    );
}

#[test]
fn state_hash_ignores_key_order_set_order_and_audit_data() {
    let p = project();
    let base = state_hash(&p).unwrap();

    // Key re-ordering in the text.
    let text = reversed_key_text(&to_value(&p).unwrap());
    let shuffled: Project = serde_json::from_str(&text).unwrap();
    assert_eq!(state_hash(&shuffled).unwrap(), base);

    // Reordered set arrays.
    let reordered = edit(&p, |j| {
        for k in ["clips", "tracks", "subtitles"] {
            j["timeline"][k].as_array_mut().unwrap().reverse();
        }
        j["lock_table"].as_array_mut().unwrap().reverse();
        j["cumulative_protected_set"]["entries"]
            .as_array_mut()
            .unwrap()
            .reverse();
        j["cumulative_protected_set"]["protected_lock_id_set"]
            .as_array_mut()
            .unwrap()
            .reverse();
        j["assets"].as_array_mut().unwrap().reverse();
    });
    assert_eq!(state_hash(&reordered).unwrap(), base);

    // Audit and bookkeeping data are outside the four inputs.
    let audited = edit(&p, |j| {
        j["audit_seq"] = 99.into();
        j["current_rev"] = 7.into();
        j["segment_tags"] = json!([]);
        j["assets"][0]["rights_note"] = "changed".into();
    });
    assert_eq!(state_hash(&audited).unwrap(), base);

    // Absent optional members read as null.
    let mut j = to_value(&p).unwrap();
    j["timeline"]["sequence"]
        .as_object_mut()
        .unwrap()
        .remove("origin_binding");
    j["timeline"]["sequence"]
        .as_object_mut()
        .unwrap()
        .remove("template_version");
    let absent: Project = serde_json::from_value(j).unwrap();
    assert_eq!(state_hash(&absent).unwrap(), base);

    // The hash input is exactly the four states.
    let input = state_input(&p).unwrap();
    let keys: Vec<&String> = input.as_object().unwrap().keys().collect();
    assert_eq!(
        keys,
        [
            "active_branch_pointer",
            "cumulative_protected_set",
            "lock_table",
            "timeline_state"
        ]
    );
}

#[test]
fn each_of_the_four_states_changes_the_state_hash() {
    let p = project();
    let base = state_hash(&p).unwrap();
    let variants: Vec<(&str, Project)> = vec![
        (
            "timeline state",
            edit(&p, |j| {
                clip(j, "clp_conn_B")["src_range"]["start"]["num"] = 3.into()
            }),
        ),
        (
            "lock table",
            edit(&p, |j| {
                j["lock_table"].as_array_mut().unwrap()[0]["strength"] = "AI_GUARD".into()
            }),
        ),
        (
            "cumulative protected set",
            edit(&p, |j| {
                j["cumulative_protected_set"]["entries"]
                    .as_array_mut()
                    .unwrap()[0]["since_rev"] = 5.into()
            }),
        ),
        (
            "active branch pointer",
            edit(&p, |j| j["active_branch_id"] = Value::Null),
        ),
    ];
    let mut seen = std::collections::BTreeSet::new();
    seen.insert(base.clone());
    for (name, v) in &variants {
        let h = state_hash(v).unwrap();
        assert_ne!(h, base, "{name} must change the state hash");
        assert!(seen.insert(h), "{name} collides with another variant");
    }
    println!("STATE_HASH_SENSITIVITY changed={}/4", variants.len());
}

#[test]
fn frame_map_hash_follows_output_not_bookkeeping() {
    let p = project();
    let base = frame_map_hash(&p).unwrap();
    // Output-relevant changes.
    for (name, v) in [
        (
            "source range",
            edit(&p, |j| {
                let c = clip(j, "clp_conn_B");
                c["src_range"]["start"]["num"] = 3.into();
                c["src_range"]["end"]["num"] = 183.into();
            }),
        ),
        (
            "asset",
            edit(&p, |j| {
                clip(j, "clp_end_E")["asset_id"] = "ast_end_G".into()
            }),
        ),
        (
            "audio gain",
            edit(&p, |j| {
                clip(j, "clp_conn_B")["audio_link"]["gain_milli_db"] = (-3000).into()
            }),
        ),
        (
            "track export",
            edit(&p, |j| {
                j["timeline"]["tracks"][0]["export_enabled"] = false.into()
            }),
        ),
    ] {
        assert_ne!(frame_map_hash(&v).unwrap(), base, "{name}");
    }
    // Locks and audit data do not change what is output.
    let locks = edit(&p, |j| {
        j["lock_table"].as_array_mut().unwrap()[0]["strength"] = "AI_GUARD".into()
    });
    assert_eq!(frame_map_hash(&locks).unwrap(), base);
    assert_ne!(state_hash(&locks).unwrap(), state_hash(&p).unwrap());
    // Splitting a clip without changing a frame keeps the map; the state hash changes.
    let split = edit(&p, |j| {
        let mut right = clip(j, "clp_conn_B").clone();
        right["clip_id"] = "clp_conn_B_R".into();
        right["tl_range"]["start"]["num"] = 500.into();
        right["src_range"]["start"]["num"] = 80.into();
        let left = clip(j, "clp_conn_B");
        left["tl_range"]["end"]["num"] = 500.into();
        left["src_range"]["end"]["num"] = 80.into();
        j["timeline"]["clips"].as_array_mut().unwrap().push(right);
    });
    assert_eq!(frame_map_hash(&split).unwrap(), base);
    assert_ne!(state_hash(&split).unwrap(), state_hash(&p).unwrap());
    // Specimens differ.
    assert_ne!(frame_map_hash(&build_mv(&mv_spec(), 0)).unwrap(), base);
    assert_ne!(frame_map_hash(&build_shorts(&shorts_spec())).unwrap(), base);
}

#[test]
fn payload_hash_follows_approved_bundles() {
    let h = build_mv_history(&mv_spec());
    let br = &h.candidate_branch;
    let sel = h.apply_request.selected_bundle_ids.clone();
    let flash = h.apply_request.explicit_flash_confirm_ranges.clone();
    let base = payload_hash(br, &sel, &flash).unwrap();
    assert_eq!(
        base, h.apply_request.payload_hash,
        "stored payload_hash is the recomputed one"
    );

    // Set order of the selection is irrelevant.
    let mut rev = sel.clone();
    rev.reverse();
    assert_eq!(payload_hash(br, &rev, &flash).unwrap(), base);
    // Approval scope matters.
    assert!(br.bundles.len() >= 2);
    let all: Vec<String> = br.bundles.iter().map(|b| b.bundle_id.clone()).collect();
    assert_ne!(payload_hash(br, &all, &flash).unwrap(), base);
    assert_ne!(payload_hash(br, &[], &flash).unwrap(), base);
    // Bundle content matters.
    let mut j = to_value(br).unwrap();
    let id = sel[0].clone();
    j["bundles"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|b| b["bundle_id"] == id.as_str())
        .unwrap()["ops"][0]["reason"] = "changed".into();
    let changed: CandidateBranch = serde_json::from_value(j).unwrap();
    assert_ne!(payload_hash(&changed, &sel, &flash).unwrap(), base);
    // Rejected bundles do not matter.
    let other = all.iter().find(|b| !sel.contains(b)).unwrap().clone();
    let mut j = to_value(br).unwrap();
    j["bundles"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|b| b["bundle_id"] == other.as_str())
        .unwrap()["ops"][0]["reason"] = "changed".into();
    let rejected_changed: CandidateBranch = serde_json::from_value(j).unwrap();
    assert_eq!(payload_hash(&rejected_changed, &sel, &flash).unwrap(), base);
    // Explicit flash confirmation matters.
    let more = vec![TimeRange {
        start: RationalTime::frames(358, 30),
        end: RationalTime::frames(360, 30),
    }];
    assert_ne!(payload_hash(br, &sel, &more).unwrap(), base);
    // Branch identity and parent revision matter.
    let mut j = to_value(br).unwrap();
    j["parent_rev"] = 9.into();
    let reparented: CandidateBranch = serde_json::from_value(j).unwrap();
    assert_ne!(payload_hash(&reparented, &sel, &flash).unwrap(), base);
}

#[test]
fn recipe_hash_follows_recipe_content_only() {
    let p = build_mv(&mv_spec(), 2);
    let r = build_recipe(&p);
    let base = recipe_hash(&r).unwrap();
    assert_eq!(base, r.recipe_hash);
    // Self hash excluded.
    let mut same = r.clone();
    same.recipe_hash = "sha256:ignored".into();
    assert_eq!(recipe_hash(&same).unwrap(), base);
    let mut variants: Vec<(&str, RenderRecipe)> = Vec::new();
    let mut a = r.clone();
    a.confirmed_rev += 1;
    variants.push(("confirmed revision", a));
    let mut a = r.clone();
    a.effect_order.reverse();
    variants.push(("effect order", a));
    let mut a = r.clone();
    a.color_transform.push('x');
    variants.push(("color transform", a));
    let mut a = r.clone();
    a.assets[0].content_sha256 = "sha256:00".into();
    variants.push(("source hash", a));
    let mut a = r.clone();
    a.tool_versions[0].version.push('1');
    variants.push(("tool version", a));
    let mut a = r.clone();
    a.mix_graph[0].export_enabled = !a.mix_graph[0].export_enabled;
    variants.push(("mix graph", a));
    for (name, v) in variants {
        assert!(!v.effect_order.is_empty());
        assert_ne!(recipe_hash(&v).unwrap(), base, "{name}");
    }
}

#[test]
fn recipe_carries_the_required_reproduction_fields() {
    let r = build_recipe(&build_mv(&mv_spec(), 2));
    assert_eq!(r.confirmed_rev, 2);
    assert!(!r.assets.is_empty() && !r.boundaries.is_empty());
    assert!(!r.effect_order.is_empty() && !r.mix_graph.is_empty() && !r.tool_versions.is_empty());
    assert!(!r.color_transform.is_empty());
    assert!(r.blind_normalization.is_some());
    let j = to_value(&r).unwrap();
    for key in [
        "assets",
        "fonts",
        "boundaries",
        "effect_order",
        "color_transform",
        "mix_graph",
        "tool_versions",
        "blind_normalization",
        "recipe_hash",
        "confirmed_rev",
    ] {
        assert!(j.get(key).is_some(), "recipe member {key}");
    }
    // Frame and sample boundaries are on the wire.
    let b = &j["boundaries"][0];
    assert!(b.to_string().contains("sample"), "{b}");
}
