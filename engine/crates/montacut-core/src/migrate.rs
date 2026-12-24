//! Schema version gating (`montacut-ir/0.2.1` & `0.2.0`) and deterministic `0.2.0 -> 0.2.1`
//! IR migrator (`P1-R4`, fail-closed on unsupported versions with 0 bytes written).

use montacut_ir::model::{Project, SCHEMA_VERSION};
use montacut_ir::validate::validate_project;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::fmt;

pub const SUPPORTED_IR_PREV_MINOR: &str = "montacut-ir/0.2.0";

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct SchemaVersion {
    pub major: u64,
    pub minor: u64,
    pub patch: u64,
}

impl SchemaVersion {
    pub fn parse(raw: &str) -> Option<Self> {
        let ver = raw.strip_prefix("montacut-ir/")?;
        let mut parts = ver.split('.');
        let major = parts.next()?.parse().ok()?;
        let minor = parts.next()?.parse().ok()?;
        let patch = parts.next()?.parse().ok()?;
        if parts.next().is_some() {
            return None;
        }
        Some(Self {
            major,
            minor,
            patch,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MigrateError {
    InvalidJson(String),
    SchemaVersionUnsupported { found: String, supported: String },
    ValidationFailed(Vec<String>),
}

impl fmt::Display for MigrateError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            MigrateError::InvalidJson(msg) => write!(f, "invalid JSON: {msg}"),
            MigrateError::SchemaVersionUnsupported { found, supported } => write!(
                f,
                "SCHEMA_VERSION_UNSUPPORTED: found '{found}', supported '{supported}'"
            ),
            MigrateError::ValidationFailed(errs) => {
                write!(f, "migrated project failed validation: {}", errs.join("; "))
            }
        }
    }
}

impl std::error::Error for MigrateError {}

/// Checks the raw JSON `schema_version` string before full struct deserialization.
pub fn check_ir_schema_version(raw: &str) -> Result<SchemaVersion, MigrateError> {
    let parsed =
        SchemaVersion::parse(raw).ok_or_else(|| MigrateError::SchemaVersionUnsupported {
            found: raw.to_string(),
            supported: "montacut-ir/0.2.1 (migrates 0.2.0)".to_string(),
        })?;
    if raw == SCHEMA_VERSION || raw == SUPPORTED_IR_PREV_MINOR {
        Ok(parsed)
    } else {
        Err(MigrateError::SchemaVersionUnsupported {
            found: raw.to_string(),
            supported: "montacut-ir/0.2.1 (migrates 0.2.0)".to_string(),
        })
    }
}

/// Inspects raw JSON bytes for `schema_version`, migrates `0.2.0 -> 0.2.1` if needed,
/// validates the resulting `Project`, and fails closed on unsupported versions.
pub fn parse_project_bytes_with_version_gate(
    bytes: &[u8],
) -> Result<(Project, Option<String>), MigrateError> {
    let val: Value =
        serde_json::from_slice(bytes).map_err(|e| MigrateError::InvalidJson(e.to_string()))?;
    parse_project_value_with_version_gate(val)
}

/// Inspects a raw `serde_json::Value` for `schema_version`, migrates `0.2.0 -> 0.2.1` if needed,
/// validates the resulting `Project`, and fails closed on unsupported versions.
pub fn parse_project_value_with_version_gate(
    val: Value,
) -> Result<(Project, Option<String>), MigrateError> {
    let ver_str = val
        .get("schema_version")
        .and_then(Value::as_str)
        .unwrap_or("<missing>")
        .to_string();
    check_ir_schema_version(&ver_str)?;

    if ver_str == SCHEMA_VERSION {
        let project: Project =
            serde_json::from_value(val).map_err(|e| MigrateError::InvalidJson(e.to_string()))?;
        return Ok((project, None));
    }

    let migrated = migrate_0_2_0_to_0_2_1(val)?;
    let project: Project =
        serde_json::from_value(migrated).map_err(|e| MigrateError::InvalidJson(e.to_string()))?;
    let violations: Vec<_> = validate_project(&project)
        .into_iter()
        .filter(|v| !v.kind.is_output_gate_only())
        .collect();
    if !violations.is_empty() {
        return Err(MigrateError::ValidationFailed(
            violations
                .into_iter()
                .map(|v| format!("{}: {}", v.path, v.detail))
                .collect(),
        ));
    }
    Ok((project, Some(SUPPORTED_IR_PREV_MINOR.to_string())))
}

fn to_scaled_i64(v: &Value, scale: f64, field: &str) -> Result<i64, MigrateError> {
    if let Some(i) = v.as_i64() {
        return i
            .checked_mul(scale as i64)
            .ok_or_else(|| MigrateError::InvalidJson(format!("overflow scaling {field}")));
    }
    if let Some(f) = v.as_f64() {
        if !f.is_finite() {
            return Err(MigrateError::InvalidJson(format!(
                "non-finite float at {field}"
            )));
        }
        return Ok((f * scale).round() as i64);
    }
    if let Some(s) = v.as_str() {
        if let Ok(i) = s.parse::<i64>() {
            return i
                .checked_mul(scale as i64)
                .ok_or_else(|| MigrateError::InvalidJson(format!("overflow scaling {field}")));
        }
        if let Ok(f) = s.parse::<f64>()
            && f.is_finite()
        {
            return Ok((f * scale).round() as i64);
        }
    }
    Err(MigrateError::InvalidJson(format!(
        "expected numeric value at {field}"
    )))
}

fn fill_rational_time_rate_den(v: &mut Value) {
    match v {
        Value::Object(map) => {
            if map.contains_key("num")
                && map.contains_key("timebase")
                && !map.contains_key("rate_den")
            {
                map.insert("rate_den".into(), json!(1));
            }
            for child in map.values_mut() {
                fill_rational_time_rate_den(child);
            }
        }
        Value::Array(items) => {
            for it in items {
                fill_rational_time_rate_den(it);
            }
        }
        _ => {}
    }
}

fn migrate_float_key_to_micro(
    map: &mut Map<String, Value>,
    old_key: &str,
    new_key: &str,
    scale: f64,
    default_micro: i64,
) -> Result<(), MigrateError> {
    if !map.contains_key(new_key) {
        if let Some(v) = map.remove(old_key) {
            let scaled = to_scaled_i64(&v, scale, old_key)?;
            map.insert(new_key.into(), json!(scaled));
        } else {
            map.insert(new_key.into(), json!(default_micro));
        }
    } else {
        map.remove(old_key);
    }
    Ok(())
}

fn migrate_transition(tr: &mut Value) {
    if let Value::Object(map) = tr {
        if !map.contains_key("spans_adjacent_frames") {
            let v = map
                .remove("spans_prev_clip_frames")
                .or_else(|| map.remove("spans_next_clip_frames"))
                .unwrap_or_else(|| json!(0));
            map.insert("spans_adjacent_frames".into(), v);
        } else {
            map.remove("spans_prev_clip_frames");
            map.remove("spans_next_clip_frames");
        }
        if !map.contains_key("approved") {
            map.insert("approved".into(), json!(false));
        }
    }
}

/// Deterministically upgrades a `montacut-ir/0.2.0` project JSON value to `montacut-ir/0.2.1`.
pub fn migrate_0_2_0_to_0_2_1(mut val: Value) -> Result<Value, MigrateError> {
    let ver = val
        .get("schema_version")
        .and_then(Value::as_str)
        .unwrap_or("<missing>")
        .to_string();
    if ver != SUPPORTED_IR_PREV_MINOR {
        return Err(MigrateError::SchemaVersionUnsupported {
            found: ver,
            supported: "montacut-ir/0.2.1 (migrates 0.2.0)".to_string(),
        });
    }

    let root = val
        .as_object_mut()
        .ok_or_else(|| MigrateError::InvalidJson("project root must be object".into()))?;
    root.insert("schema_version".into(), json!(SCHEMA_VERSION));

    // Assemble nested `timeline` from flat 0.2.0 top-level fields if needed.
    let needs_timeline_wrap = !root.get("timeline").is_some_and(Value::is_object);
    if needs_timeline_wrap {
        let sequence = root
            .remove("sequence")
            .ok_or_else(|| MigrateError::InvalidJson("0.2.0 missing sequence".into()))?;
        let tracks = root
            .remove("tracks")
            .ok_or_else(|| MigrateError::InvalidJson("0.2.0 missing tracks".into()))?;
        let clips = root
            .remove("clips")
            .ok_or_else(|| MigrateError::InvalidJson("0.2.0 missing clips".into()))?;
        let subtitles = root.remove("subtitles").unwrap_or_else(|| json!([]));
        let markers = root
            .remove("markers")
            .ok_or_else(|| MigrateError::InvalidJson("0.2.0 missing markers".into()))?;

        let mut timeline = Map::new();
        timeline.insert("sequence".into(), sequence);
        timeline.insert("tracks".into(), tracks);
        timeline.insert("clips".into(), clips);
        timeline.insert("subtitles".into(), subtitles);
        timeline.insert("markers".into(), markers);
        root.insert("timeline".into(), Value::Object(timeline));
    }

    let top_dialogue_pauses = root.remove("dialogue_pauses");
    if !root.contains_key("segment_tags") {
        root.insert("segment_tags".into(), json!([]));
    }

    // Normalize segment_tags (`confidence` -> `confidence_ppm`, drop `tagging_cost_sec`).
    if let Some(Value::Array(tags)) = root.get_mut("segment_tags") {
        for tag in tags {
            if let Value::Object(tmap) = tag {
                tmap.remove("tagging_cost_sec");
                migrate_float_key_to_micro(
                    tmap,
                    "confidence",
                    "confidence_ppm",
                    1_000_000.0,
                    1_000_000,
                )?;
            }
        }
    }

    if let Some(Value::Object(tl)) = root.get_mut("timeline") {
        if !tl.contains_key("subtitles") {
            tl.insert("subtitles".into(), json!([]));
        }

        // Sequence defaults
        if let Some(Value::Object(seq)) = tl.get_mut("sequence") {
            if !seq.contains_key("kind") {
                seq.insert("kind".into(), json!("mv"));
            }
            if !seq.contains_key("origin_binding") {
                seq.insert("origin_binding".into(), Value::Null);
            }
            if !seq.contains_key("template_version") {
                seq.insert("template_version".into(), Value::Null);
            }
            if !seq.contains_key("output_policy") {
                seq.insert(
                    "output_policy".into(),
                    json!({
                        "allowed_audio_roles": ["master_audio"],
                        "embedded_audio_allowed": false
                    }),
                );
            }
        }

        // Markers defaults
        if let Some(Value::Object(markers)) = tl.get_mut("markers") {
            if !markers.contains_key("dialogue_segments") {
                markers.insert("dialogue_segments".into(), json!([]));
            }
            if !markers.contains_key("reversal_points") {
                markers.insert("reversal_points".into(), json!([]));
            }
            if !markers.contains_key("dialogue_pauses") {
                markers.insert(
                    "dialogue_pauses".into(),
                    top_dialogue_pauses.unwrap_or_else(|| json!([])),
                );
            }
            if let Some(Value::Array(beats)) = markers.get_mut("beats") {
                for b in beats {
                    if let Value::Object(bm) = b {
                        if !bm.contains_key("bar_index") {
                            bm.insert("bar_index".into(), Value::Null);
                        }
                        if !bm.contains_key("beat_in_bar") {
                            bm.insert("beat_in_bar".into(), Value::Null);
                        }
                        if !bm.contains_key("is_downbeat") {
                            bm.insert("is_downbeat".into(), Value::Null);
                        }
                    }
                }
            }
        }

        // Track solo default (added with solo/mute header controls).
        if let Some(Value::Array(tracks)) = tl.get_mut("tracks") {
            for track in tracks {
                if let Value::Object(tm) = track
                    && !tm.contains_key("solo")
                {
                    tm.insert("solo".into(), json!(false));
                }
            }
        }

        // Clips fixed-point & boolean defaults
        if let Some(Value::Array(clips)) = tl.get_mut("clips") {
            for clip in clips {
                if let Value::Object(cm) = clip {
                    if !cm.contains_key("freeze_pad_approved") {
                        cm.insert("freeze_pad_approved".into(), json!(false));
                    }
                    if !cm.contains_key("enabled") {
                        cm.insert("enabled".into(), json!(true));
                    }
                    if !cm.contains_key("speed_approved") {
                        cm.insert("speed_approved".into(), json!(false));
                    }
                    if let Some(Value::Object(tr)) = cm.get_mut("transform") {
                        migrate_float_key_to_micro(tr, "x", "x_micro", 1_000_000.0, 0)?;
                        migrate_float_key_to_micro(tr, "y", "y_micro", 1_000_000.0, 0)?;
                        migrate_float_key_to_micro(
                            tr,
                            "scale_x",
                            "scale_x_micro",
                            1_000_000.0,
                            1_000_000,
                        )?;
                        migrate_float_key_to_micro(
                            tr,
                            "scale_y",
                            "scale_y_micro",
                            1_000_000.0,
                            1_000_000,
                        )?;
                        migrate_float_key_to_micro(
                            tr,
                            "opacity",
                            "opacity_micro",
                            1_000_000.0,
                            1_000_000,
                        )?;
                        if let Some(Value::Object(crop)) = tr.get_mut("crop") {
                            migrate_float_key_to_micro(crop, "top", "top_micro", 1_000_000.0, 0)?;
                            migrate_float_key_to_micro(
                                crop,
                                "right",
                                "right_micro",
                                1_000_000.0,
                                0,
                            )?;
                            migrate_float_key_to_micro(
                                crop,
                                "bottom",
                                "bottom_micro",
                                1_000_000.0,
                                0,
                            )?;
                            migrate_float_key_to_micro(crop, "left", "left_micro", 1_000_000.0, 0)?;
                        }
                        if let Some(Value::Array(kfs)) = tr.get_mut("keyframes") {
                            for kf in kfs {
                                if let Value::Object(km) = kf {
                                    migrate_float_key_to_micro(
                                        km,
                                        "value",
                                        "value_micro",
                                        1_000_000.0,
                                        0,
                                    )?;
                                }
                            }
                        }
                    }
                    if let Some(Value::Object(al)) = cm.get_mut("audio_link") {
                        migrate_float_key_to_micro(al, "gain_db", "gain_milli_db", 1000.0, 0)?;
                    }
                    if let Some(ti) = cm.get_mut("transition_in")
                        && !ti.is_null()
                    {
                        migrate_transition(ti);
                    }
                    if let Some(to) = cm.get_mut("transition_out")
                        && !to.is_null()
                    {
                        migrate_transition(to);
                    }
                }
            }
        }
    }

    fill_rational_time_rate_den(&mut val);
    Ok(val)
}

/// Normalizes `CandidateBranch.available_for_redo` and `RevisionRecord.prev_active_branch_id`
/// on a `0.2.0`-era `SessionStateSnapshot` JSON value when migrating.
pub fn migrate_session_snapshot_fields_0_2_0(snap: &mut Value) -> Result<(), MigrateError> {
    let Some(obj) = snap.as_object_mut() else {
        return Err(MigrateError::InvalidJson(
            "snapshot session must be object".into(),
        ));
    };
    if let Some(proj) = obj.remove("project") {
        let ver = proj
            .get("schema_version")
            .and_then(Value::as_str)
            .unwrap_or("<missing>")
            .to_string();
        if ver == SUPPORTED_IR_PREV_MINOR {
            obj.insert("project".into(), migrate_0_2_0_to_0_2_1(proj)?);
        } else {
            check_ir_schema_version(&ver)?;
            obj.insert("project".into(), proj);
        }
    }
    if let Some(Value::Object(cs)) = obj.get_mut("candidate_store") {
        for br in cs.values_mut() {
            if let Value::Object(bm) = br
                && !bm.contains_key("available_for_redo")
            {
                let avail = bm
                    .get("status")
                    .and_then(Value::as_str)
                    .is_some_and(|s| s == "available_for_redo");
                bm.insert("available_for_redo".into(), json!(avail));
            }
        }
    }
    if let Some(Value::Array(revs)) = obj.get_mut("revision_log") {
        for rev in revs {
            if let Value::Object(rm) = rev
                && !rm.contains_key("prev_active_branch_id")
            {
                let promoted = rm
                    .get_mut("undo_payload")
                    .and_then(Value::as_object_mut)
                    .and_then(|up| up.remove("prev_active_branch_id"))
                    .unwrap_or(Value::Null);
                rm.insert("prev_active_branch_id".into(), promoted);
            }
        }
    }
    Ok(())
}
