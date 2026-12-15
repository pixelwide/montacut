use montacut_core::{
    DiffEngine, ProjectStore, four_state_hashes, parse_project_bytes_with_version_gate,
    session_snapshot_hash,
};
use montacut_ir::framemap::video_source_frame;
use montacut_ir::model::{DiffReport, Id, InvariantsCheck, Project, SCHEMA_VERSION};
use montacut_ir::time::{Fps, RationalTime, TimeRange};
use montacut_ir::validate::validate_project;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Default, Deserialize)]
struct ScopeFile {
    #[serde(default)]
    grants: Vec<TimeRange>,
    #[serde(default)]
    directly_edited_lock_ids: Vec<Id>,
    #[serde(default)]
    confirmed_flash_ranges: Vec<TimeRange>,
}

#[derive(Debug, Serialize)]
struct DiffCliOutput {
    status: &'static str,
    all_15_invariants_clean: bool,
    diff_report: DiffReport,
    before_hashes: montacut_core::FourStateHashes,
    after_hashes: montacut_core::FourStateHashes,
    expected_match: Option<bool>,
    expected_mismatches: Vec<String>,
}

fn parse_frame_range(spec: &str, fps: Fps) -> Result<TimeRange, String> {
    let (s_str, e_str) = spec
        .split_once(':')
        .or_else(|| spec.split_once(".."))
        .ok_or_else(|| format!("invalid range '{spec}', expected start:end"))?;
    let start: i64 = s_str
        .trim()
        .parse()
        .map_err(|_| format!("invalid start frame in '{spec}'"))?;
    let end: i64 = e_str
        .trim()
        .parse()
        .map_err(|_| format!("invalid end frame in '{spec}'"))?;
    if end <= start {
        return Err(format!("range end must exceed start in '{spec}'"));
    }
    Ok(TimeRange {
        start: RationalTime::new(start, fps.num, fps.den),
        end: RationalTime::new(end, fps.num, fps.den),
    })
}

fn check_15_invariants_clean(inv: &InvariantsCheck) -> bool {
    inv.outside_allowed_range_frame_diffs == 0
        && inv.cumulative_lock_violations == 0
        && inv.locked_clip_id_changes == 0
        && inv.gap_frames_introduced == 0
        && inv.overlap_frames_introduced == 0
        && inv.freeze_pad_frames_introduced == 0
        && inv.reverse_ripple_events == 0
        && inv.duration_delta_frames == 0
        && inv.unapproved_speed_changes == 0
        && inv.unconfirmed_new_flash_frames_detected == 0
        && inv.unusable_take_selected == 0
        && inv.embedded_video_audio_unmuted == 0
        && inv.guide_audio_export_leaks == 0
        && inv.master_audio_integrity_equal
        && inv.all_tracks_outside_allowed_hash_equal
}

fn verify_expected_json(after: &Project, exp: &Value, report: &DiffReport) -> Vec<String> {
    let mut errs = Vec::new();
    let fps = after.timeline.sequence.fps;

    if let Some(total_frames) = exp.get("total_frames").and_then(Value::as_i64)
        && after.timeline.sequence.target_duration.num != total_frames
    {
        errs.push(format!(
            "total_frames: expected {total_frames}, got {}",
            after.timeline.sequence.target_duration.num
        ));
    }

    if let Some(spots) = exp.get("spot").and_then(Value::as_array) {
        for sp in spots {
            if let (Some(f), Some(asset), Some(src_f)) = (
                sp.get("frame").and_then(Value::as_i64),
                sp.get("asset").and_then(Value::as_str),
                sp.get("src_frame").and_then(Value::as_i64),
            ) {
                match video_source_frame(after, "trk_v1", f) {
                    Ok(Some((got_a, got_src))) => {
                        if got_a != asset || got_src != src_f {
                            errs.push(format!(
                                "spot@{f}: expected ({asset}, {src_f}), got ({got_a}, {got_src})"
                            ));
                        }
                    }
                    other => errs.push(format!("spot@{f}: lookup failed: {other:?}")),
                }
            }
        }
    }

    if let Some(boundaries) = exp.get("boundaries").and_then(Value::as_array) {
        let mut actual_bounds: Vec<i64> = Vec::new();
        for c in &after.timeline.clips {
            if c.track_id == "trk_v1" {
                let s = c.tl_range.start.num * fps.num as i64 / c.tl_range.start.timebase as i64;
                let e = c.tl_range.end.num * fps.num as i64 / c.tl_range.end.timebase as i64;
                actual_bounds.push(s);
                actual_bounds.push(e);
            }
        }
        actual_bounds.sort_unstable();
        actual_bounds.dedup();
        let expected_bounds: Vec<i64> = boundaries.iter().filter_map(Value::as_i64).collect();
        if actual_bounds != expected_bounds {
            errs.push(format!(
                "boundaries: expected {expected_bounds:?}, got {actual_bounds:?}"
            ));
        }
    }

    if let Some(new_locks) = exp.get("new_locks").and_then(Value::as_array) {
        for nl in new_locks {
            if let Some(id) = nl.get("id").and_then(Value::as_str)
                && !after.lock_table.iter().any(|l| l.lock_id == id)
            {
                errs.push(format!("missing expected new lock '{id}'"));
            }
        }
    }

    if let Some(exp_inv) = exp.get("invariants_check")
        && let Ok(parsed) = serde_json::from_value::<InvariantsCheck>(exp_inv.clone())
        && parsed != report.invariants_check
    {
        errs.push("invariants_check mismatch against expected DiffReport".into());
    }

    errs
}

pub fn run_diff(args: &[String]) -> Result<i32, String> {
    let mut before_path: Option<PathBuf> = None;
    let mut after_path: Option<PathBuf> = None;
    let mut allowed_specs: Vec<String> = Vec::new();
    let mut scope_path: Option<PathBuf> = None;
    let mut edited_locks: Vec<Id> = Vec::new();
    let mut flash_specs: Vec<String> = Vec::new();
    let mut expected_path: Option<PathBuf> = None;
    let mut out_path: Option<PathBuf> = None;
    let mut pretty = false;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--before" => {
                i += 1;
                before_path = Some(PathBuf::from(args.get(i).ok_or("--before needs path")?));
            }
            "--after" => {
                i += 1;
                after_path = Some(PathBuf::from(args.get(i).ok_or("--after needs path")?));
            }
            "--allowed" => {
                i += 1;
                let val = args.get(i).ok_or("--allowed needs start:end")?;
                for part in val.split(',').filter(|s| !s.trim().is_empty()) {
                    allowed_specs.push(part.trim().to_string());
                }
            }
            "--scope" => {
                i += 1;
                scope_path = Some(PathBuf::from(args.get(i).ok_or("--scope needs path")?));
            }
            "--directly-edited-lock" => {
                i += 1;
                let val = args.get(i).ok_or("--directly-edited-lock needs id")?;
                for part in val.split(',').filter(|s| !s.trim().is_empty()) {
                    edited_locks.push(part.trim().to_string());
                }
            }
            "--confirm-flash" => {
                i += 1;
                let val = args.get(i).ok_or("--confirm-flash needs start:end")?;
                for part in val.split(',').filter(|s| !s.trim().is_empty()) {
                    flash_specs.push(part.trim().to_string());
                }
            }
            "--expected" => {
                i += 1;
                expected_path = Some(PathBuf::from(args.get(i).ok_or("--expected needs path")?));
            }
            "--out" => {
                i += 1;
                out_path = Some(PathBuf::from(args.get(i).ok_or("--out needs path")?));
            }
            "--pretty" => pretty = true,
            other => return Err(format!("unknown flag for diff: {other}")),
        }
        i += 1;
    }

    let before_p = before_path.ok_or("diff requires --before <path>")?;
    let after_p = after_path.ok_or("diff requires --after <path>")?;

    let (before, _) = parse_project_bytes_with_version_gate(
        &fs::read(&before_p).map_err(|e| format!("read {}: {e}", before_p.display()))?,
    )
    .map_err(|e| format!("parse {}: {e}", before_p.display()))?;
    let (after, _) = parse_project_bytes_with_version_gate(
        &fs::read(&after_p).map_err(|e| format!("read {}: {e}", after_p.display()))?,
    )
    .map_err(|e| format!("parse {}: {e}", after_p.display()))?;

    let fps = before.timeline.sequence.fps;
    let mut allowed_ranges = Vec::new();
    for spec in allowed_specs {
        allowed_ranges.push(parse_frame_range(&spec, fps)?);
    }
    let mut confirmed_flash = Vec::new();
    for spec in flash_specs {
        confirmed_flash.push(parse_frame_range(&spec, fps)?);
    }
    if let Some(sp) = scope_path {
        let sbytes = fs::read(&sp).map_err(|e| format!("read {}: {e}", sp.display()))?;
        let sf: ScopeFile =
            serde_json::from_slice(&sbytes).map_err(|e| format!("parse scope JSON: {e}"))?;
        allowed_ranges.extend(sf.grants);
        edited_locks.extend(sf.directly_edited_lock_ids);
        confirmed_flash.extend(sf.confirmed_flash_ranges);
    }

    let diff_report = DiffEngine::diff_with_confirmations(
        &before,
        &after,
        &allowed_ranges,
        &edited_locks,
        &confirmed_flash,
    )
    .map_err(|e| format!("diff error: {e}"))?;

    let clean_15 = check_15_invariants_clean(&diff_report.invariants_check)
        && diff_report.first_mismatch.is_none();

    let mut expected_match = None;
    let mut expected_mismatches = Vec::new();
    if let Some(ep) = expected_path {
        let eval: Value = serde_json::from_slice(
            &fs::read(&ep).map_err(|e| format!("read {}: {e}", ep.display()))?,
        )
        .map_err(|e| format!("parse expected JSON: {e}"))?;
        let errs = verify_expected_json(&after, &eval, &diff_report);
        expected_match = Some(errs.is_empty());
        expected_mismatches = errs;
    }

    let before_hashes = four_state_hashes(&before).map_err(|e| e.to_string())?;
    let after_hashes = four_state_hashes(&after).map_err(|e| e.to_string())?;

    let ok = clean_15 && expected_match.unwrap_or(true);
    let out = DiffCliOutput {
        status: if ok { "CLEAN" } else { "MISMATCH" },
        all_15_invariants_clean: clean_15,
        diff_report,
        before_hashes,
        after_hashes,
        expected_match,
        expected_mismatches,
    };

    let json_str = if pretty {
        serde_json::to_string_pretty(&out)
    } else {
        serde_json::to_string(&out)
    }
    .map_err(|e| e.to_string())?;

    if let Some(op) = out_path {
        fs::write(&op, format!("{json_str}\n"))
            .map_err(|e| format!("write {}: {e}", op.display()))?;
    }
    println!("{json_str}");
    Ok(if ok { 0 } else { 2 })
}

pub fn run_validate(args: &[String]) -> Result<i32, String> {
    let mut project_path: Option<PathBuf> = None;
    let mut allow_migrate = false;
    let mut pretty = false;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--project" => {
                i += 1;
                project_path = Some(PathBuf::from(args.get(i).ok_or("--project needs path")?));
            }
            "--allow-migrate" => allow_migrate = true,
            "--pretty" => pretty = true,
            other => return Err(format!("unknown flag for validate: {other}")),
        }
        i += 1;
    }

    let pp = project_path.ok_or("validate requires --project <path>")?;
    let raw = fs::read(&pp).map_err(|e| format!("read {}: {e}", pp.display()))?;
    let val: Value = serde_json::from_slice(&raw).map_err(|e| format!("invalid JSON: {e}"))?;
    let raw_ver = val
        .get("schema_version")
        .and_then(Value::as_str)
        .unwrap_or("<missing>")
        .to_string();

    if !allow_migrate && raw_ver != SCHEMA_VERSION {
        let out = json!({
            "valid": false,
            "code": "SCHEMA_VERSION_UNSUPPORTED",
            "found": raw_ver,
            "supported": SCHEMA_VERSION,
            "violations": [],
        });
        println!(
            "{}",
            if pretty {
                serde_json::to_string_pretty(&out).unwrap()
            } else {
                out.to_string()
            }
        );
        return Ok(2);
    }

    let (project, migrated_from) = match parse_project_bytes_with_version_gate(&raw) {
        Ok(ok) => ok,
        Err(e) => {
            let out = json!({
                "valid": false,
                "code": "SCHEMA_OR_PARSE_REJECTED",
                "found": raw_ver,
                "error": e.to_string(),
            });
            println!(
                "{}",
                if pretty {
                    serde_json::to_string_pretty(&out).unwrap()
                } else {
                    out.to_string()
                }
            );
            return Ok(2);
        }
    };

    let violations = validate_project(&project);
    let valid = violations.is_empty();
    let v_json: Vec<Value> = violations
        .iter()
        .map(|v| {
            json!({
                "kind": format!("{:?}", v.kind),
                "path": v.path,
                "detail": v.detail,
            })
        })
        .collect();
    let out = json!({
        "valid": valid,
        "schema_version": project.schema_version,
        "migrated_from": migrated_from,
        "violation_count": v_json.len(),
        "violations": v_json,
    });
    println!(
        "{}",
        if pretty {
            serde_json::to_string_pretty(&out).unwrap()
        } else {
            out.to_string()
        }
    );
    Ok(if valid { 0 } else { 2 })
}

pub fn run_inspect(args: &[String]) -> Result<i32, String> {
    let mut project_path: Option<PathBuf> = None;
    let mut store_dir: Option<PathBuf> = None;
    let mut pretty = false;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--project" => {
                i += 1;
                project_path = Some(PathBuf::from(args.get(i).ok_or("--project needs path")?));
            }
            "--store" => {
                i += 1;
                store_dir = Some(PathBuf::from(args.get(i).ok_or("--store needs dir")?));
            }
            "--pretty" => pretty = true,
            other => return Err(format!("unknown flag for inspect: {other}")),
        }
        i += 1;
    }

    let out = match (project_path, store_dir) {
        (Some(pp), None) => {
            let bytes = fs::read(&pp).map_err(|e| format!("read {}: {e}", pp.display()))?;
            let (project, migrated_from) =
                parse_project_bytes_with_version_gate(&bytes).map_err(|e| e.to_string())?;
            let hashes = four_state_hashes(&project).map_err(|e| e.to_string())?;
            json!({
                "kind": "project",
                "schema_version": project.schema_version,
                "migrated_from": migrated_from,
                "project_id": project.project_id,
                "current_rev": project.current_rev,
                "audit_seq": project.audit_seq,
                "active_branch_id": project.active_branch_id,
                "four_state_hashes": hashes,
                "clip_count": project.timeline.clips.len(),
                "lock_count": project.lock_table.len(),
            })
        }
        (None, Some(sd)) => {
            let (session, report) = ProjectStore::open(&sd).map_err(|e| e.to_string())?;
            let hashes = session.four_state_hashes().map_err(|e| e.to_string())?;
            let snap_hash =
                session_snapshot_hash(&session.export_snapshot()).map_err(|e| e.to_string())?;
            json!({
                "kind": "store",
                "schema_version": session.project().schema_version,
                "project_id": session.project().project_id,
                "current_rev": session.project().current_rev,
                "audit_seq": session.project().audit_seq,
                "active_branch_id": session.project().active_branch_id,
                "four_state_hashes": hashes,
                "session_hash": snap_hash,
                "undo_len": session.undo_stack().len(),
                "redo_len": session.redo_stack().len(),
                "candidate_store_count": session.candidate_store().len(),
                "candidate_store": session.candidate_store(),
                "revision_log": session.revision_log(),
                "open_report": report,
            })
        }
        _ => {
            return Err("inspect requires exactly one of --project <path> or --store <dir>".into());
        }
    };

    println!(
        "{}",
        if pretty {
            serde_json::to_string_pretty(&out).unwrap()
        } else {
            out.to_string()
        }
    );
    Ok(0)
}
