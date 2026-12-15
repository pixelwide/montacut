//! Portability linter for `MontageRuleset` (IR §6). It walks arbitrary JSON, so it
//! also covers nested objects and arrays. One violation is reported per path.

use crate::model::MontageRuleset;
use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum LintRule {
    AssetId,
    AbsolutePath,
    RelativePath,
    Filename,
    AbsoluteSeconds,
    AbsoluteFrame,
    SongBpm,
    SpecificOrigin,
    ExistingLockEntry,
    SpeakerVoicePath,
}

impl LintRule {
    pub const ALL: [LintRule; 10] = [
        LintRule::AssetId,
        LintRule::AbsolutePath,
        LintRule::RelativePath,
        LintRule::Filename,
        LintRule::AbsoluteSeconds,
        LintRule::AbsoluteFrame,
        LintRule::SongBpm,
        LintRule::SpecificOrigin,
        LintRule::ExistingLockEntry,
        LintRule::SpeakerVoicePath,
    ];

    pub fn id(&self) -> &'static str {
        match self {
            LintRule::AssetId => "PORT-01-ASSET-ID",
            LintRule::AbsolutePath => "PORT-02-ABSOLUTE-PATH",
            LintRule::RelativePath => "PORT-03-RELATIVE-PATH",
            LintRule::Filename => "PORT-04-FILENAME",
            LintRule::AbsoluteSeconds => "PORT-05-ABSOLUTE-SECONDS",
            LintRule::AbsoluteFrame => "PORT-06-ABSOLUTE-FRAME",
            LintRule::SongBpm => "PORT-07-SONG-BPM",
            LintRule::SpecificOrigin => "PORT-08-SPECIFIC-ORIGIN",
            LintRule::ExistingLockEntry => "PORT-09-EXISTING-LOCK-ENTRY",
            LintRule::SpeakerVoicePath => "PORT-10-SPEAKER-VOICE-PATH",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LintViolation {
    pub rule: LintRule,
    pub path: String,
}

const MEDIA_EXTENSIONS: &[&str] = &[
    "wav", "mp3", "m4a", "aac", "flac", "mp4", "mov", "mkv", "avi", "png", "jpg", "jpeg", "srt",
    "ass", "ttf", "otf", "json", "xml", "fcpxml", "otio",
];

fn key_rule(key: &str, value: &Value) -> Option<LintRule> {
    let k = key.to_ascii_lowercase();
    if k == "asset_id" || k == "asset_ids" || k.ends_with("_asset_id") || k.ends_with("_asset_ids")
    {
        return Some(LintRule::AssetId);
    }
    if k.contains("voice") && (k.contains("path") || k.contains("file")) {
        return Some(LintRule::SpeakerVoicePath);
    }
    if k == "lock_id"
        || k == "lock_ids"
        || k == "lock_table"
        || k == "lock_entry"
        || k == "lock_entries"
        || k == "cumulative_protected_set"
    {
        return Some(LintRule::ExistingLockEntry);
    }
    if let Value::Object(m) = value {
        if m.contains_key("lock_code") && m.contains_key("lock_type") {
            return Some(LintRule::ExistingLockEntry);
        }
        if m.contains_key("num") && m.contains_key("timebase") {
            return Some(LintRule::AbsoluteSeconds);
        }
    }
    if k == "bpm" || k == "tempo" || k.ends_with("_bpm") || k.starts_with("bpm_") {
        return Some(LintRule::SongBpm);
    }
    if k.contains("origin") {
        return Some(LintRule::SpecificOrigin);
    }
    if k == "seconds" || k == "sec" || k.ends_with("_sec") || k.ends_with("_seconds") {
        return Some(LintRule::AbsoluteSeconds);
    }
    if k == "frame"
        || k == "frame_index"
        || k == "frame_number"
        || (k.ends_with("_frame") && !k.ends_with("_frames"))
    {
        return Some(LintRule::AbsoluteFrame);
    }
    None
}

fn is_fraction_text(s: &str) -> bool {
    match s.split_once('/') {
        Some((a, b)) => {
            !a.is_empty()
                && !b.is_empty()
                && a.bytes().all(|c| c.is_ascii_digit())
                && b.bytes().all(|c| c.is_ascii_digit())
        }
        None => false,
    }
}

fn value_rule(s: &str) -> Option<LintRule> {
    let b = s.as_bytes();
    let windows_abs = b.len() >= 3
        && b[0].is_ascii_alphabetic()
        && b[1] == b':'
        && (b[2] == b'\\' || b[2] == b'/');
    if s.starts_with('/')
        || s.starts_with('~')
        || s.starts_with("file://")
        || s.starts_with("\\\\")
        || windows_abs
    {
        return Some(LintRule::AbsolutePath);
    }
    if (s.contains('/') || s.contains('\\')) && !is_fraction_text(s) {
        return Some(LintRule::RelativePath);
    }
    if let Some((stem, ext)) = s.rsplit_once('.') {
        if !stem.is_empty() && MEDIA_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str()) {
            return Some(LintRule::Filename);
        }
    }
    None
}

fn walk(v: &Value, path: &str, out: &mut Vec<LintViolation>) {
    match v {
        Value::Object(map) => {
            for (k, child) in map {
                let child_path = format!("{path}/{k}");
                if let Some(rule) = key_rule(k, child) {
                    out.push(LintViolation {
                        rule,
                        path: child_path.clone(),
                    });
                } else if let Value::String(s) = child {
                    if let Some(rule) = value_rule(s) {
                        out.push(LintViolation {
                            rule,
                            path: child_path.clone(),
                        });
                    }
                }
                walk(child, &child_path, out);
            }
        }
        Value::Array(items) => {
            for (i, it) in items.iter().enumerate() {
                let p = format!("{path}/{i}");
                if let Value::String(s) = it {
                    if let Some(rule) = value_rule(s) {
                        out.push(LintViolation { rule, path: p });
                    }
                } else {
                    walk(it, &p, out);
                }
            }
        }
        _ => {}
    }
}

/// Lint any JSON document. A valid ruleset yields no violations.
pub fn lint_value(v: &Value) -> Vec<LintViolation> {
    let mut out = Vec::new();
    walk(v, "", &mut out);
    out
}

/// Lint a typed ruleset (serialised first so nested members are covered).
pub fn lint_ruleset(r: &MontageRuleset) -> Vec<LintViolation> {
    match crate::canon::to_value(r) {
        Ok(v) => lint_value(&v),
        Err(_) => vec![],
    }
}
