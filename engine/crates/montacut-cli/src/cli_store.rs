use montacut_core::{
    CommandOutcome, ManualCommand, ProjectStore, RelinkCandidate, StoreError, VirtualMediaCatalog,
    session_snapshot_hash,
};
use montacut_ir::model::{ApplyRequest, CandidateBranch, EditIntent, MediaKind};
use montacut_ir::time::RationalTime;
use serde_json::json;
use std::fs;
use std::path::PathBuf;

fn print_json(val: &serde_json::Value, pretty: bool) {
    println!(
        "{}",
        if pretty {
            serde_json::to_string_pretty(val).unwrap()
        } else {
            val.to_string()
        }
    );
}

fn outcome_to_json(
    outcome: &CommandOutcome,
    session: &montacut_core::Session,
) -> Result<serde_json::Value, String> {
    let hashes = session.four_state_hashes().map_err(|e| e.to_string())?;
    let snap_hash = session_snapshot_hash(&session.export_snapshot()).map_err(|e| e.to_string())?;
    let (status, diagnostics) = match outcome {
        CommandOutcome::Committed { warnings, .. } => ("COMMITTED", warnings.clone()),
        CommandOutcome::ReviewPending { diagnostics, .. } => {
            ("REVIEW_PENDING", diagnostics.clone())
        }
        CommandOutcome::Rejected { diagnostics, .. } => ("REJECTED", diagnostics.clone()),
    };
    Ok(json!({
        "status": status,
        "current_rev": session.project().current_rev,
        "audit_seq": session.project().audit_seq,
        "active_branch_id": session.project().active_branch_id,
        "four_state_hashes": hashes,
        "session_hash": snap_hash,
        "candidate_store": session.candidate_store(),
        "revision_log": session.revision_log(),
        "diagnostics": diagnostics,
    }))
}

fn store_err_exit_code(e: &StoreError) -> i32 {
    match e {
        StoreError::SchemaVersionUnsupported { .. }
        | StoreError::UnrecoverableCorruption(_)
        | StoreError::CorruptLog(_)
        | StoreError::Relink(_) => 2,
        _ => 1,
    }
}

pub fn run_store(args: &[String]) -> Result<i32, String> {
    let Some((sub, rest)) = args.split_first() else {
        return Err(
            "store requires subcommand: init|apply|manual|undo|redo|save|relink|status".into(),
        );
    };

    match sub.as_str() {
        "init" => cmd_init(rest),
        "apply" => cmd_apply(rest),
        "manual" => cmd_manual(rest),
        "undo" => cmd_undo(rest),
        "redo" => cmd_redo(rest),
        "save" => cmd_save(rest),
        "relink" => cmd_relink(rest),
        "status" => cmd_status(rest),
        other => Err(format!("unknown store subcommand: {other}")),
    }
}

fn cmd_init(args: &[String]) -> Result<i32, String> {
    let mut dir: Option<PathBuf> = None;
    let mut project: Option<PathBuf> = None;
    let mut pretty = false;
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--dir" => {
                i += 1;
                dir = Some(PathBuf::from(args.get(i).ok_or("--dir needs path")?));
            }
            "--project" => {
                i += 1;
                project = Some(PathBuf::from(args.get(i).ok_or("--project needs path")?));
            }
            "--pretty" => pretty = true,
            other => return Err(format!("unknown flag for store init: {other}")),
        }
        i += 1;
    }
    let dir = dir.ok_or("store init requires --dir")?;
    let project = project.ok_or("store init requires --project")?;
    let (_store, session, report) = match ProjectStore::init_from_project_file(&dir, &project) {
        Ok(ok) => ok,
        Err(e) => {
            eprintln!("{}", json!({ "error": e.to_string() }));
            return Ok(store_err_exit_code(&e));
        }
    };
    let hashes = session.four_state_hashes().map_err(|e| e.to_string())?;
    let snap_hash = session_snapshot_hash(&session.export_snapshot()).map_err(|e| e.to_string())?;
    print_json(
        &json!({
            "status": "OK",
            "current_rev": session.project().current_rev,
            "audit_seq": session.project().audit_seq,
            "four_state_hashes": hashes,
            "session_hash": snap_hash,
            "open_report": report,
        }),
        pretty,
    );
    Ok(0)
}

fn cmd_apply(args: &[String]) -> Result<i32, String> {
    let mut dir: Option<PathBuf> = None;
    let mut intent_p: Option<PathBuf> = None;
    let mut branch_p: Option<PathBuf> = None;
    let mut req_p: Option<PathBuf> = None;
    let mut no_snapshot = false;
    let mut pretty = false;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--dir" => {
                i += 1;
                dir = Some(PathBuf::from(args.get(i).ok_or("--dir needs path")?));
            }
            "--intent" => {
                i += 1;
                intent_p = Some(PathBuf::from(args.get(i).ok_or("--intent needs path")?));
            }
            "--branch" => {
                i += 1;
                branch_p = Some(PathBuf::from(args.get(i).ok_or("--branch needs path")?));
            }
            "--request" => {
                i += 1;
                req_p = Some(PathBuf::from(args.get(i).ok_or("--request needs path")?));
            }
            "--no-snapshot" => no_snapshot = true,
            "--pretty" => pretty = true,
            other => return Err(format!("unknown flag for store apply: {other}")),
        }
        i += 1;
    }

    let dir = dir.ok_or("store apply requires --dir")?;
    let intent_p = intent_p.ok_or("store apply requires --intent")?;
    let branch_p = branch_p.ok_or("store apply requires --branch")?;
    let req_p = req_p.ok_or("store apply requires --request")?;

    let intent: EditIntent = serde_json::from_slice(
        &fs::read(&intent_p).map_err(|e| format!("read {}: {e}", intent_p.display()))?,
    )
    .map_err(|e| format!("parse intent: {e}"))?;
    let branch: CandidateBranch = serde_json::from_slice(
        &fs::read(&branch_p).map_err(|e| format!("read {}: {e}", branch_p.display()))?,
    )
    .map_err(|e| format!("parse branch: {e}"))?;
    let req: ApplyRequest = serde_json::from_slice(
        &fs::read(&req_p).map_err(|e| format!("read {}: {e}", req_p.display()))?,
    )
    .map_err(|e| format!("parse request: {e}"))?;

    let (mut store, mut session, _) = match ProjectStore::open_store(&dir) {
        Ok(ok) => ok,
        Err(e) => {
            eprintln!("{}", json!({ "error": e.to_string() }));
            return Ok(store_err_exit_code(&e));
        }
    };
    if !session.candidate_store().contains_key(&branch.branch_id) {
        store
            .commit_register_branch(&mut session, branch.clone(), false)
            .map_err(|e| e.to_string())?;
    }
    let outcome = store
        .commit_apply(&mut session, &intent, &branch, &req, !no_snapshot)
        .map_err(|e| e.to_string())?;
    let val = outcome_to_json(&outcome, &session)?;
    print_json(&val, pretty);
    Ok(0)
}

fn cmd_manual(args: &[String]) -> Result<i32, String> {
    let mut dir: Option<PathBuf> = None;
    let mut cmd_p: Option<PathBuf> = None;
    let mut no_snapshot = false;
    let mut pretty = false;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--dir" => {
                i += 1;
                dir = Some(PathBuf::from(args.get(i).ok_or("--dir needs path")?));
            }
            "--command" => {
                i += 1;
                cmd_p = Some(PathBuf::from(args.get(i).ok_or("--command needs path")?));
            }
            "--no-snapshot" => no_snapshot = true,
            "--pretty" => pretty = true,
            other => return Err(format!("unknown flag for store manual: {other}")),
        }
        i += 1;
    }

    let dir = dir.ok_or("store manual requires --dir")?;
    let cmd_p = cmd_p.ok_or("store manual requires --command")?;
    let cmd: ManualCommand = serde_json::from_slice(
        &fs::read(&cmd_p).map_err(|e| format!("read {}: {e}", cmd_p.display()))?,
    )
    .map_err(|e| format!("parse manual command: {e}"))?;

    let (mut store, mut session, _) = ProjectStore::open_store(&dir).map_err(|e| e.to_string())?;
    let outcome = store
        .commit_manual(&mut session, cmd, !no_snapshot)
        .map_err(|e| e.to_string())?;
    let val = outcome_to_json(&outcome, &session)?;
    print_json(&val, pretty);
    Ok(0)
}

fn cmd_undo(args: &[String]) -> Result<i32, String> {
    cmd_undo_or_redo(args, true)
}

fn cmd_redo(args: &[String]) -> Result<i32, String> {
    cmd_undo_or_redo(args, false)
}

fn cmd_undo_or_redo(args: &[String], is_undo: bool) -> Result<i32, String> {
    let mut dir: Option<PathBuf> = None;
    let mut no_snapshot = false;
    let mut pretty = false;
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--dir" => {
                i += 1;
                dir = Some(PathBuf::from(args.get(i).ok_or("--dir needs path")?));
            }
            "--no-snapshot" => no_snapshot = true,
            "--pretty" => pretty = true,
            other => return Err(format!("unknown flag: {other}")),
        }
        i += 1;
    }
    let dir = dir.ok_or("requires --dir")?;
    let (mut store, mut session, _) = ProjectStore::open_store(&dir).map_err(|e| e.to_string())?;
    let res = if is_undo {
        store.commit_undo(&mut session, !no_snapshot)
    } else {
        store.commit_redo(&mut session, !no_snapshot)
    }
    .map_err(|e| e.to_string())?;
    let hashes = session.four_state_hashes().map_err(|e| e.to_string())?;
    let snap_hash = session_snapshot_hash(&session.export_snapshot()).map_err(|e| e.to_string())?;
    print_json(
        &json!({
            "applied": res.is_some(),
            "outcome": res,
            "current_rev": session.project().current_rev,
            "audit_seq": session.project().audit_seq,
            "active_branch_id": session.project().active_branch_id,
            "four_state_hashes": hashes,
            "session_hash": snap_hash,
        }),
        pretty,
    );
    Ok(0)
}

fn cmd_save(args: &[String]) -> Result<i32, String> {
    let mut dir: Option<PathBuf> = None;
    let mut pretty = false;
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--dir" => {
                i += 1;
                dir = Some(PathBuf::from(args.get(i).ok_or("--dir needs path")?));
            }
            "--pretty" => pretty = true,
            other => return Err(format!("unknown flag for store save: {other}")),
        }
        i += 1;
    }
    let dir = dir.ok_or("store save requires --dir")?;
    let (mut store, session, _) = ProjectStore::open_store(&dir).map_err(|e| e.to_string())?;
    let meta = store.save_generation(&session).map_err(|e| e.to_string())?;
    print_json(
        &json!({ "status": "SAVED", "generation_meta": meta }),
        pretty,
    );
    Ok(0)
}

fn cmd_relink(args: &[String]) -> Result<i32, String> {
    let mut dir: Option<PathBuf> = None;
    let mut asset_id: Option<String> = None;
    let mut cand_path: Option<PathBuf> = None;
    let mut new_rel_path: Option<String> = None;
    let mut sha256: Option<String> = None;
    let mut media_kind: Option<MediaKind> = None;
    let mut timebase: Option<u32> = None;
    let mut duration_frames: Option<i64> = None;
    let mut no_snapshot = false;
    let mut pretty = false;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--dir" => {
                i += 1;
                dir = Some(PathBuf::from(args.get(i).ok_or("--dir needs path")?));
            }
            "--asset-id" => {
                i += 1;
                asset_id = Some(args.get(i).ok_or("--asset-id needs id")?.clone());
            }
            "--candidate" => {
                i += 1;
                cand_path = Some(PathBuf::from(args.get(i).ok_or("--candidate needs path")?));
            }
            "--new-rel-path" => {
                i += 1;
                new_rel_path = Some(args.get(i).ok_or("--new-rel-path needs str")?.clone());
            }
            "--sha256" => {
                i += 1;
                sha256 = Some(args.get(i).ok_or("--sha256 needs hash")?.clone());
            }
            "--media-kind" => {
                i += 1;
                let s = args.get(i).ok_or("--media-kind needs kind")?;
                media_kind = Some(match s.as_str() {
                    "video" => MediaKind::Video,
                    "audio" => MediaKind::Audio,
                    "image" => MediaKind::Image,
                    "subtitle" => MediaKind::Subtitle,
                    _ => return Err(format!("invalid media kind: {s}")),
                });
            }
            "--timebase" => {
                i += 1;
                timebase = Some(
                    args.get(i)
                        .ok_or("--timebase needs u32")?
                        .parse()
                        .map_err(|_| "invalid timebase")?,
                );
            }
            "--duration-frames" => {
                i += 1;
                duration_frames = Some(
                    args.get(i)
                        .ok_or("--duration-frames needs i64")?
                        .parse()
                        .map_err(|_| "invalid duration")?,
                );
            }
            "--no-snapshot" => no_snapshot = true,
            "--pretty" => pretty = true,
            other => return Err(format!("unknown flag for store relink: {other}")),
        }
        i += 1;
    }

    let dir = dir.ok_or("store relink requires --dir")?;
    let asset_id = asset_id.ok_or("store relink requires --asset-id")?;
    let candidate = if let Some(cp) = cand_path {
        serde_json::from_slice::<RelinkCandidate>(
            &fs::read(&cp).map_err(|e| format!("read {}: {e}", cp.display()))?,
        )
        .map_err(|e| format!("parse candidate: {e}"))?
    } else {
        let tb = timebase.ok_or("requires --timebase or --candidate")?;
        let dur_n = duration_frames.ok_or("requires --duration-frames or --candidate")?;
        RelinkCandidate {
            new_rel_path: new_rel_path.ok_or("requires --new-rel-path or --candidate")?,
            actual_sha256: sha256.ok_or("requires --sha256 or --candidate")?,
            media_kind: media_kind.ok_or("requires --media-kind or --candidate")?,
            stream_timebase: tb,
            duration: RationalTime::new(dur_n, tb, 1),
        }
    };

    let (mut store, mut session, _) = match ProjectStore::open_store(&dir) {
        Ok(ok) => ok,
        Err(e) => {
            eprintln!("{}", json!({ "error": e.to_string() }));
            return Ok(store_err_exit_code(&e));
        }
    };
    match store.commit_relink_asset(&mut session, &asset_id, &candidate, !no_snapshot) {
        Ok(report) => {
            print_json(
                &json!({ "status": "RELINKED", "relink_report": report }),
                pretty,
            );
            Ok(0)
        }
        Err(e) => {
            eprintln!(
                "{}",
                json!({ "status": "REJECTED", "error": e.to_string() })
            );
            Ok(store_err_exit_code(&e))
        }
    }
}

fn cmd_status(args: &[String]) -> Result<i32, String> {
    let mut dir: Option<PathBuf> = None;
    let mut catalog_p: Option<PathBuf> = None;
    let mut pretty = false;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--dir" => {
                i += 1;
                dir = Some(PathBuf::from(args.get(i).ok_or("--dir needs path")?));
            }
            "--catalog" => {
                i += 1;
                catalog_p = Some(PathBuf::from(args.get(i).ok_or("--catalog needs path")?));
            }
            "--pretty" => pretty = true,
            other => return Err(format!("unknown flag for store status: {other}")),
        }
        i += 1;
    }

    let dir = dir.ok_or("store status requires --dir")?;
    let (mut session, report) = match ProjectStore::open(&dir) {
        Ok(ok) => ok,
        Err(e) => {
            eprintln!("{}", json!({ "error": e.to_string() }));
            return Ok(store_err_exit_code(&e));
        }
    };
    let scan_entries = if let Some(cp) = catalog_p {
        let cat: VirtualMediaCatalog = serde_json::from_slice(
            &fs::read(&cp).map_err(|e| format!("read {}: {e}", cp.display()))?,
        )
        .map_err(|e| format!("parse catalog: {e}"))?;
        Some(
            session
                .sync_virtual_media_status(&cat)
                .map_err(|e| e.to_string())?,
        )
    } else {
        None
    };

    let hashes = session.four_state_hashes().map_err(|e| e.to_string())?;
    let snap_hash = session_snapshot_hash(&session.export_snapshot()).map_err(|e| e.to_string())?;
    print_json(
        &json!({
            "current_rev": session.project().current_rev,
            "audit_seq": session.project().audit_seq,
            "active_branch_id": session.project().active_branch_id,
            "four_state_hashes": hashes,
            "session_hash": snap_hash,
            "candidate_store": session.candidate_store(),
            "revision_log": session.revision_log(),
            "assets": session.project().assets,
            "scan_entries": scan_entries,
            "open_report": report,
        }),
        pretty,
    );
    Ok(0)
}
