//! Exchange documents: tracked golden files, Rust-side verification of a re-serialized copy
//! (the TS side does the real second implementation in `src/lib/ir/roundtrip.test.ts`).

mod common;

use common::*;
use montacut_ir::canon::{canonical_normalized, state_hash};
use montacut_ir::exchange::*;
use montacut_ir::framemap::frame_map_hash;
use montacut_ir::model::*;
use montacut_ir::synthetic::build_mv;
use serde_json::Value;
use std::path::PathBuf;

fn out_dir(tag: &str) -> PathBuf {
    run_dir(&format!("exchange/{tag}"))
}

fn docs() -> Vec<ExchangeDoc> {
    documents(&mv_spec(), &shorts_spec())
}

#[test]
fn golden_exchange_files_equal_a_fresh_export() {
    let dir = out_dir("fresh");
    write_dir(&docs(), &dir).unwrap();
    let golden = fixtures().join("exchange");
    let mut names: Vec<_> = std::fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .filter(|n| n.ends_with(".json"))
        .collect();
    names.sort();
    assert_eq!(names.len(), 9, "8 documents + manifest: {names:?}");
    for n in &names {
        let fresh = std::fs::read_to_string(dir.join(n)).unwrap();
        let tracked = std::fs::read_to_string(golden.join(n)).unwrap_or_else(|_| {
            panic!("golden file {n} missing; run ir_tool export fixtures/synthetic/exchange")
        });
        assert_eq!(fresh, tracked, "{n} drifted from the tracked golden copy");
    }
    println!("GOLDEN_EXCHANGE files={}", names.len());
}

#[test]
fn history_agrees_with_the_projects() {
    let spec = mv_spec();
    let h: EditHistory = serde_json::from_value(
        docs()
            .into_iter()
            .find(|d| d.name == "mv_history")
            .unwrap()
            .value,
    )
    .unwrap();
    let (v0, v1) = (build_mv(&spec, 0), build_mv(&spec, 1));
    assert!(check_history_against_project(&h, &v0).is_empty());
    assert_eq!(h.revision_record.state_hash, state_hash(&v1).unwrap());
    assert_eq!(
        h.revision_record.frame_map_hash,
        frame_map_hash(&v1).unwrap()
    );
    assert_eq!(h.revision_record.parent_rev, 0);
    assert_eq!(h.revision_record.rev, 1);
    assert_eq!(h.revision_record.prev_active_branch_id, None);
    assert_eq!(h.edit_intent.base_rev, 0);
    assert_eq!(h.apply_request.base_rev, 0);
    assert_eq!(h.snapshot_meta.snapshot_rev, 1);
    // The ledger separates the audit sequence from the revision.
    assert_eq!(h.revision_record.audit_seq, 1);
}

#[test]
fn second_implementation_copy_verifies_and_tampering_is_caught() {
    let rust_dir = out_dir("rt-rust");
    let ts_dir = out_dir("rt-copy");
    std::fs::create_dir_all(&ts_dir).unwrap();
    write_dir(&docs(), &rust_dir).unwrap();

    // A faithful copy: parse every document and write canonical text again.
    let manifest: Value =
        serde_json::from_str(&std::fs::read_to_string(rust_dir.join("manifest.json")).unwrap())
            .unwrap();
    for e in manifest["documents"].as_array().unwrap() {
        let f = e["file"].as_str().unwrap();
        let v: Value =
            serde_json::from_str(&std::fs::read_to_string(rust_dir.join(f)).unwrap()).unwrap();
        std::fs::write(
            ts_dir.join(f),
            format!("{}\n", canonical_normalized(&v).unwrap()),
        )
        .unwrap();
    }
    std::fs::copy(rust_dir.join("manifest.json"), ts_dir.join("manifest.json")).unwrap();
    assert_eq!(verify_dirs(&rust_dir, &ts_dir).unwrap(), 8);

    // 1. A changed value in a document is a byte difference.
    let p = ts_dir.join("mv_v1.project.json");
    let good = std::fs::read_to_string(&p).unwrap();
    std::fs::write(
        &p,
        good.replacen("\"clp_dance_A_front\"", "\"clp_dance_A_fronx\"", 1),
    )
    .unwrap();
    let e = verify_dirs(&rust_dir, &ts_dir).unwrap_err();
    assert!(e.contains("mv_v1.project.json"), "{e}");
    std::fs::write(&p, &good).unwrap();

    // 2. Same bytes but a wrong hash in the second manifest.
    let mpath = ts_dir.join("manifest.json");
    let m = std::fs::read_to_string(&mpath).unwrap();
    let h = manifest["documents"][0]["hashes"]["state_hash"]
        .as_str()
        .unwrap()
        .to_string();
    std::fs::write(
        &mpath,
        m.replacen(&h, &format!("sha256:{}", "0".repeat(64)), 1),
    )
    .unwrap();
    assert!(
        verify_dirs(&rust_dir, &ts_dir)
            .unwrap_err()
            .contains("hashes")
    );
    std::fs::write(&mpath, &m).unwrap();

    // 3. Restored files verify again.
    assert_eq!(verify_dirs(&rust_dir, &ts_dir).unwrap(), 8);
}

#[test]
fn every_document_kind_is_exchanged_and_hashed() {
    let docs = docs();
    let kinds: std::collections::BTreeSet<&str> = docs.iter().map(|d| d.kind).collect();
    assert_eq!(
        kinds.into_iter().collect::<Vec<_>>(),
        [
            "diagnostics",
            "edit_history",
            "project",
            "recipe",
            "ruleset"
        ]
    );
    for d in &docs {
        let h = hashes_for(d.kind, &d.value).unwrap();
        assert!(h.contains_key("semantic_sha256"), "{}", d.name);
        match d.kind {
            "project" => assert!(h.contains_key("state_hash") && h.contains_key("frame_map_hash")),
            "edit_history" => assert!(h.contains_key("payload_hash")),
            "recipe" => assert!(h.contains_key("recipe_hash")),
            _ => {}
        }
    }
    // A document that does not satisfy the schema or the validator is refused.
    let mut v = docs[0].value.clone();
    v["timeline"]["clips"][0]["tl_range"]["end"]["num"] = 0.into();
    assert!(hashes_for("project", &v).is_err());
    let mut v = docs[0].value.clone();
    v["unknown_member"] = 1.into();
    assert!(hashes_for("project", &v).is_err());
}
