//! Portability linter: ten independent injections, positives, nested positions.

use montacut_ir::canon::to_value;
use montacut_ir::lint::*;
use montacut_ir::model::MontageRuleset;
use montacut_ir::synthetic::build_ruleset;
use serde_json::{Value, json};
use std::collections::BTreeSet;

fn base() -> Value {
    to_value(&build_ruleset()).unwrap()
}

fn found(v: &Value) -> Vec<(LintRule, String)> {
    lint_value(v)
        .into_iter()
        .map(|x| (x.rule, x.path))
        .collect()
}

#[test]
fn valid_relative_rules_pass() {
    let v = base();
    assert!(lint_value(&v).is_empty(), "{:?}", found(&v));
    assert!(lint_ruleset(&build_ruleset()).is_empty());
    // Relative lengths, roles, fractions and frame *counts* are portable.
    let mut v = base();
    v["section_role_rules"][0]["min_gap_frames"] = 12.into();
    v["section_role_rules"][0]["ratio_text"] = "1/4".into();
    v["section_role_rules"][0]["note"] = "chorus_lead then hold".into();
    v["section_role_rules"][0]["share"] = json!({"num": 1, "den": 4});
    assert!(lint_value(&v).is_empty(), "{:?}", found(&v));
}

#[test]
fn ten_injections_are_found_at_their_nested_paths() {
    type Inject = fn(&mut Value);
    let cases: [(LintRule, &str, Inject); 10] = [
        (LintRule::AssetId, "/section_role_rules/0/asset_id", |v| {
            v["section_role_rules"][0]["asset_id"] = "ast_dance_A".into()
        }),
        (LintRule::AbsolutePath, "/hypothesis_presets/0/label", |v| {
            v["hypothesis_presets"][0]["label"] = "/Volumes/HDD1/AI-Work/x".into()
        }),
        (LintRule::RelativePath, "/section_role_rules/1/style", |v| {
            v["section_role_rules"][1]["style"] = "src/clips/take".into()
        }),
        (LintRule::Filename, "/fallback_order/1", |v| {
            v["fallback_order"][1] = "take_03.wav".into()
        }),
        (
            LintRule::AbsoluteSeconds,
            "/section_role_rules/0/start_sec",
            |v| v["section_role_rules"][0]["start_sec"] = 37.into(),
        ),
        (
            LintRule::AbsoluteFrame,
            "/section_role_rules/0/start_frame",
            |v| v["section_role_rules"][0]["start_frame"] = 300.into(),
        ),
        (LintRule::SongBpm, "/song_bpm", |v| {
            v["song_bpm"] = 128.into()
        }),
        (
            LintRule::SpecificOrigin,
            "/hypothesis_presets/0/source_origin",
            |v| v["hypothesis_presets"][0]["source_origin"] = json!({"frame": 905}),
        ),
        (
            LintRule::ExistingLockEntry,
            "/section_role_rules/0/protection",
            |v| {
                v["section_role_rules"][0]["protection"] =
                    json!({"lock_code": "LOCK-03", "lock_type": "CONTENT_FRAME_HASH", "scope": {}})
            },
        ),
        (
            LintRule::SpeakerVoicePath,
            "/section_role_rules/1/speaker_voice_path",
            |v| v["section_role_rules"][1]["speaker_voice_path"] = "voices/a".into(),
        ),
    ];
    let mut rules = BTreeSet::new();
    for (rule, path, inject) in cases {
        let mut v = base();
        inject(&mut v);
        let hits = found(&v);
        assert!(
            hits.contains(&(rule, path.to_string())),
            "{}: expected {path}; got {hits:?}",
            rule.id()
        );
        // Nothing else is reported outside the injected member.
        assert!(
            hits.iter().all(|(_, p)| p.starts_with(path)),
            "{}: collateral {hits:?}",
            rule.id()
        );
        rules.insert(rule);
    }
    assert_eq!(rules.len(), 10);
    assert_eq!(LintRule::ALL.len(), 10);
    assert_eq!(rules.into_iter().collect::<Vec<_>>(), {
        let mut a = LintRule::ALL.to_vec();
        a.sort();
        a
    });
    println!("LINT_INJECTIONS detected=10/10");
}

#[test]
fn deeply_nested_objects_and_arrays_are_covered() {
    let mut v = base();
    v["hypothesis_presets"][0]["extra"] =
        json!({"deep": {"asset_ids": ["ast_a"], "files": [["clip.mp4"], ["ok_role"]]}});
    let hits = found(&v);
    assert!(hits.contains(&(
        LintRule::AssetId,
        "/hypothesis_presets/0/extra/deep/asset_ids".to_string()
    )));
    assert!(hits.contains(&(
        LintRule::Filename,
        "/hypothesis_presets/0/extra/deep/files/0/0".to_string()
    )));
    assert!(!hits.iter().any(|(_, p)| p.ends_with("files/1/0")));
}

#[test]
fn typed_ruleset_is_linted_through_its_json() {
    let mut r: MontageRuleset = build_ruleset();
    r.section_role_rules[0].style = "take01.mov".into();
    r.section_role_rules[1].alignment = "C:\\clips\\a".into();
    let hits: Vec<(LintRule, String)> = lint_ruleset(&r)
        .into_iter()
        .map(|x| (x.rule, x.path))
        .collect();
    assert!(hits.contains(&(LintRule::Filename, "/section_role_rules/0/style".into())));
    assert!(hits.contains(&(
        LintRule::AbsolutePath,
        "/section_role_rules/1/alignment".into()
    )));
}
