//! Canonical JSON and the four hashes (IR 0.2.1 §4.2 "해시").
//!
//! Rules (identical in `src/lib/ir/schema.ts`):
//! * UTF-8 text, no insignificant whitespace.
//! * Object keys are sorted by Unicode code point (UTF-8 byte order), recursively.
//! * Numbers are integers only. A float, or an integer outside `i64`, is an error.
//!   An `i64` outside `±(2^53-1)` is already a decimal string on the wire.
//! * `null` is written, never omitted. An absent optional key on input is read
//!   as `null` before hashing, so omission and `null` hash identically.
//! * Arrays are ordered unless their key is in [`SET_KEYS`]/[`STRING_SET_KEYS`];
//!   those are sets and are sorted by their unique id (or by the string itself).
//! * Self-hash fields are removed before hashing. Hash text is `sha256:` + hex.

use crate::model::{CandidateBranch, Project, RenderRecipe};
use crate::time::TimeRange;
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CanonError {
    NonInteger(String),
    Serialize(String),
}

impl fmt::Display for CanonError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            CanonError::NonInteger(p) => write!(f, "non-integer number at {p}"),
            CanonError::Serialize(m) => write!(f, "serialize: {m}"),
        }
    }
}

impl std::error::Error for CanonError {}

/// Arrays of objects that are unordered sets, keyed by their unique id member.
pub const SET_KEYS: &[(&str, &str)] = &[
    ("assets", "asset_id"),
    ("tracks", "track_id"),
    ("clips", "clip_id"),
    ("subtitles", "subtitle_id"),
    ("beats", "beat_id"),
    ("song_sections", "section_id"),
    ("vocal_sync_anchors", "anchor_id"),
    ("dialogue_segments", "segment_id"),
    ("dialogue_pauses", "pause_id"),
    ("reversal_points", "point_id"),
    ("segment_tags", "tag_id"),
    ("lock_table", "lock_id"),
    ("entries", "lock_id"),
    ("bundles", "bundle_id"),
    ("fonts", "font_id"),
    ("mix_graph", "node_id"),
    ("boundaries", "clip_id"),
    ("tool_versions", "tool"),
    ("section_role_rules", "rule_id"),
    ("hypothesis_presets", "preset_id"),
];

/// Arrays of strings that are unordered sets.
pub const STRING_SET_KEYS: &[&str] = &[
    "protected_lock_id_set",
    "track_ids",
    "clip_ids",
    "anchor_ids",
    "target_tracks",
    "respected_locks",
    "selected_bundle_ids",
    "applied_bundle_ids",
    "directly_edited_lock_ids",
    "rule_ids",
    "allowed_audio_roles",
    "allowed_properties",
    "forbidden_conditions",
];

pub fn to_value<T: Serialize>(v: &T) -> Result<Value, CanonError> {
    serde_json::to_value(v).map_err(|e| CanonError::Serialize(e.to_string()))
}

fn sort_key_of(item: &Value, id: &str) -> String {
    item.get(id)
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string()
}

/// Sort every set-valued array in place, recursively.
pub fn normalize_sets(v: &mut Value) {
    match v {
        Value::Object(map) => {
            for (key, child) in map.iter_mut() {
                normalize_sets(child);
                if let Value::Array(items) = child {
                    if let Some((_, id)) = SET_KEYS.iter().find(|(k, _)| k == key) {
                        items.sort_by_key(|it| sort_key_of(it, id));
                    } else if STRING_SET_KEYS.contains(&key.as_str()) {
                        items
                            .sort_by(|a, b| a.as_str().unwrap_or("").cmp(b.as_str().unwrap_or("")));
                    }
                }
            }
        }
        Value::Array(items) => items.iter_mut().for_each(normalize_sets),
        _ => {}
    }
}

fn write_canonical(v: &Value, path: &str, out: &mut String) -> Result<(), CanonError> {
    match v {
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                out.push_str(&i.to_string());
            } else if let Some(u) = n.as_u64() {
                out.push_str(&u.to_string());
            } else {
                return Err(CanonError::NonInteger(path.to_string()));
            }
        }
        Value::String(s) => out
            .push_str(&serde_json::to_string(s).map_err(|e| CanonError::Serialize(e.to_string()))?),
        Value::Array(items) => {
            out.push('[');
            for (i, it) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_canonical(it, &format!("{path}/{i}"), out)?;
            }
            out.push(']');
        }
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort_by(|a, b| a.as_bytes().cmp(b.as_bytes()));
            out.push('{');
            for (i, k) in keys.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                out.push_str(
                    &serde_json::to_string(k).map_err(|e| CanonError::Serialize(e.to_string()))?,
                );
                out.push(':');
                write_canonical(&map[*k], &format!("{path}/{k}"), out)?;
            }
            out.push('}');
        }
    }
    Ok(())
}

/// Canonical text of `v` exactly as given (no set sorting).
pub fn canonical_text(v: &Value) -> Result<String, CanonError> {
    let mut s = String::new();
    write_canonical(v, "", &mut s)?;
    Ok(s)
}

/// Canonical text after sorting all set arrays.
pub fn canonical_normalized(v: &Value) -> Result<String, CanonError> {
    let mut c = v.clone();
    normalize_sets(&mut c);
    canonical_text(&c)
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let d = Sha256::digest(bytes);
    d.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn hash_value(v: &Value) -> Result<String, CanonError> {
    Ok(format!(
        "sha256:{}",
        sha256_hex(canonical_normalized(v)?.as_bytes())
    ))
}

/// The four inputs of `state_hash` as a JSON object.
pub fn state_input(p: &Project) -> Result<Value, CanonError> {
    Ok(serde_json::json!({
        "timeline_state": to_value(&p.timeline)?,
        "lock_table": to_value(&p.lock_table)?,
        "cumulative_protected_set": to_value(&p.cumulative_protected_set)?,
        "active_branch_pointer": { "active_branch_id": p.active_branch_id },
    }))
}

/// `state_hash`: TimelineState + LockTable + CumulativeProtectedSet + ActiveBranchPointer.
/// Audit numbers, revision counters, assets, tags, previews and rejection logs are outside it.
pub fn state_hash(p: &Project) -> Result<String, CanonError> {
    hash_value(&state_input(p)?)
}

/// `payload_hash`: approved bundles (full content), their branch and confirmed fragments.
pub fn payload_hash(
    branch: &CandidateBranch,
    selected_bundle_ids: &[String],
    explicit_flash_confirm_ranges: &[TimeRange],
) -> Result<String, CanonError> {
    // A selection is a set: bundles are ordered by id so their order cannot change the hash.
    let mut chosen: Vec<_> = branch
        .bundles
        .iter()
        .filter(|b| selected_bundle_ids.contains(&b.bundle_id))
        .collect();
    chosen.sort_by(|a, b| a.bundle_id.as_bytes().cmp(b.bundle_id.as_bytes()));
    let bundles: Vec<Value> = chosen.into_iter().map(to_value).collect::<Result<_, _>>()?;
    let flash: Vec<Value> = explicit_flash_confirm_ranges
        .iter()
        .map(to_value)
        .collect::<Result<_, _>>()?;
    hash_value(&serde_json::json!({
        "branch_id": branch.branch_id,
        "intent_id": branch.intent_id,
        "parent_rev": branch.parent_rev,
        "selected_bundles": bundles,
        "explicit_flash_confirm_ranges": flash,
    }))
}

/// `recipe_hash`: the whole recipe without its own `recipe_hash`.
pub fn recipe_hash(r: &RenderRecipe) -> Result<String, CanonError> {
    let mut v = to_value(r)?;
    if let Value::Object(m) = &mut v {
        m.remove("recipe_hash");
    }
    hash_value(&v)
}
