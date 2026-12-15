//! Exchange documents for the Rust -> TS -> Rust round trip and their hash manifests.
//!
//! Documents are written as canonical JSON (sorted keys, integers only, explicit
//! nulls). Both sides recompute the same hashes from the parsed documents.

use crate::canon::{
    canonical_normalized, hash_value, payload_hash, recipe_hash, state_hash, to_value,
};
use crate::framemap::frame_map_hash;
use crate::lint::lint_ruleset;
use crate::model::*;
use crate::synthetic::{
    SpecimenSpec, build_mv, build_mv_history, build_recipe, build_ruleset, build_shorts,
    sample_diagnostics,
};
use crate::validate::{validate_branch, validate_intent, validate_project, validate_recipe};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::path::Path;

pub const KIND_PROJECT: &str = "project";
pub const KIND_HISTORY: &str = "edit_history";
pub const KIND_DIAGNOSTICS: &str = "diagnostics";
pub const KIND_RECIPE: &str = "recipe";
pub const KIND_RULESET: &str = "ruleset";

#[derive(Debug, Clone)]
pub struct ExchangeDoc {
    pub name: String,
    pub kind: &'static str,
    pub value: Value,
}

impl ExchangeDoc {
    pub fn file_name(&self) -> String {
        format!("{}.json", self.name)
    }
}

fn doc<T: serde::Serialize>(name: &str, kind: &'static str, v: &T) -> ExchangeDoc {
    let mut value = to_value(v).expect("serializable document");
    crate::canon::normalize_sets(&mut value);
    ExchangeDoc {
        name: name.into(),
        kind,
        value,
    }
}

/// All documents of the specimens, in a fixed order.
pub fn documents(mv: &SpecimenSpec, shorts: &SpecimenSpec) -> Vec<ExchangeDoc> {
    let v0 = build_mv(mv, 0);
    let v2 = build_mv(mv, 2);
    vec![
        doc("mv_v0.project", KIND_PROJECT, &v0),
        doc("mv_v1.project", KIND_PROJECT, &build_mv(mv, 1)),
        doc("mv_v2.project", KIND_PROJECT, &v2),
        doc("shorts.project", KIND_PROJECT, &build_shorts(shorts)),
        doc("mv_history", KIND_HISTORY, &build_mv_history(mv)),
        doc("diagnostics", KIND_DIAGNOSTICS, &sample_diagnostics()),
        doc("mv_v2.recipe", KIND_RECIPE, &build_recipe(&v2)),
        doc("ruleset", KIND_RULESET, &build_ruleset()),
    ]
}

fn parse<T: serde::de::DeserializeOwned>(v: &Value) -> Result<T, String> {
    serde_json::from_value(v.clone()).map_err(|e| e.to_string())
}

/// Typed parse, semantic checks and hash recomputation for one document.
pub fn hashes_for(kind: &str, value: &Value) -> Result<BTreeMap<String, String>, String> {
    let mut out = BTreeMap::new();
    out.insert(
        "semantic_sha256".to_string(),
        hash_value(value).map_err(|e| e.to_string())?,
    );
    match kind {
        KIND_PROJECT => {
            let p: Project = parse(value)?;
            let v = validate_project(&p);
            if !v.is_empty() {
                return Err(format!("project violations: {v:?}"));
            }
            out.insert(
                "state_hash".into(),
                state_hash(&p).map_err(|e| e.to_string())?,
            );
            out.insert(
                "frame_map_hash".into(),
                frame_map_hash(&p).map_err(|e| e.to_string())?,
            );
        }
        KIND_HISTORY => {
            let h: EditHistory = parse(value)?;
            let v = validate_intent(&h.edit_intent);
            if !v.is_empty() {
                return Err(format!("intent violations: {v:?}"));
            }
            let ph = payload_hash(
                &h.candidate_branch,
                &h.apply_request.selected_bundle_ids,
                &h.apply_request.explicit_flash_confirm_ranges,
            )
            .map_err(|e| e.to_string())?;
            if ph != h.apply_request.payload_hash {
                return Err("apply_request.payload_hash does not match its bundles".into());
            }
            out.insert("payload_hash".into(), ph);
        }
        KIND_DIAGNOSTICS => {
            let d: Vec<DiagnosticEnvelope> = parse(value)?;
            if d.is_empty() {
                return Err("no diagnostics".into());
            }
        }
        KIND_RECIPE => {
            let r: RenderRecipe = parse(value)?;
            let rh = recipe_hash(&r).map_err(|e| e.to_string())?;
            if rh != r.recipe_hash {
                return Err("recipe_hash does not match content".into());
            }
            out.insert("recipe_hash".into(), rh);
        }
        KIND_RULESET => {
            let r: MontageRuleset = parse(value)?;
            let l = lint_ruleset(&r);
            if !l.is_empty() {
                return Err(format!("ruleset lint violations: {l:?}"));
            }
        }
        other => return Err(format!("unknown document kind {other}")),
    }
    Ok(out)
}

/// Cross-document check: the history branch uses only assets of the V0 project.
pub fn check_history_against_project(h: &EditHistory, v0: &Project) -> Vec<String> {
    validate_branch(v0, &h.candidate_branch)
        .into_iter()
        .map(|v| format!("{} {}", v.kind.as_str(), v.path))
        .collect()
}

pub fn recipe_problems(p: &Project, r: &RenderRecipe) -> Vec<String> {
    validate_recipe(p, r)
        .into_iter()
        .map(|v| format!("{} {}", v.kind.as_str(), v.path))
        .collect()
}

/// Write documents (canonical text) and `manifest.json` into `dir`.
pub fn write_dir(docs: &[ExchangeDoc], dir: &Path) -> Result<Value, String> {
    crate::synthetic::ensure_external(dir)?;
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let mut entries = Vec::new();
    for d in docs {
        let text = canonical_normalized(&d.value).map_err(|e| e.to_string())?;
        std::fs::write(dir.join(d.file_name()), format!("{text}\n")).map_err(|e| e.to_string())?;
        let hashes = hashes_for(d.kind, &d.value)?;
        entries.push(json!({
            "name": d.name, "kind": d.kind, "file": d.file_name(), "hashes": hashes,
        }));
    }
    let manifest = json!({ "schema_version": SCHEMA_VERSION, "documents": entries });
    let text = canonical_normalized(&manifest).map_err(|e| e.to_string())?;
    std::fs::write(dir.join("manifest.json"), format!("{text}\n")).map_err(|e| e.to_string())?;
    Ok(manifest)
}

/// Verify the documents a second implementation wrote into `ts_dir` against `rust_dir`.
/// Bytes must be identical (same semantics) and the hashes of both manifests must agree
/// with hashes recomputed here from the re-read documents.
pub fn verify_dirs(rust_dir: &Path, ts_dir: &Path) -> Result<usize, String> {
    let read = |p: &Path| std::fs::read_to_string(p).map_err(|e| format!("{}: {e}", p.display()));
    let rust_manifest: Value =
        serde_json::from_str(&read(&rust_dir.join("manifest.json"))?).map_err(|e| e.to_string())?;
    let ts_manifest: Value =
        serde_json::from_str(&read(&ts_dir.join("manifest.json"))?).map_err(|e| e.to_string())?;
    let rust_docs = rust_manifest["documents"].as_array().ok_or("manifest")?;
    let ts_docs = ts_manifest["documents"].as_array().ok_or("ts manifest")?;
    if rust_docs.len() != ts_docs.len() {
        return Err(format!(
            "document count differs: rust {} ts {}",
            rust_docs.len(),
            ts_docs.len()
        ));
    }
    let mut checked = 0;
    for (r, t) in rust_docs.iter().zip(ts_docs) {
        let file = r["file"].as_str().ok_or("file")?;
        let rust_text = read(&rust_dir.join(file))?;
        let ts_text = read(&ts_dir.join(file))?;
        if rust_text != ts_text {
            return Err(format!("{file}: re-serialized bytes differ"));
        }
        let value: Value = serde_json::from_str(&ts_text).map_err(|e| e.to_string())?;
        let kind = r["kind"].as_str().ok_or("kind")?;
        let again = hashes_for(kind, &value).map_err(|e| format!("{file}: {e}"))?;
        let again_json = serde_json::to_value(&again).map_err(|e| e.to_string())?;
        if again_json != r["hashes"] {
            return Err(format!(
                "{file}: recomputed hashes differ from the Rust manifest"
            ));
        }
        if t["hashes"] != r["hashes"] {
            return Err(format!("{file}: hashes computed by TS differ from Rust"));
        }
        checked += 1;
    }
    Ok(checked)
}
