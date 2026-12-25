//! Multi-generation atomic persistence, `fsync` 5-step durability (`P1-R1`),
//! `op_log.jsonl` hash-chained tail replay (`P1-R2`), corruption quarantine & fallback (`P1-R3`),
//! and schema version gating/migration integration (`P1-R4`).

use crate::command::{CommandOutcome, CoreError, ManualCommand, UndoRedoOutcome};
use crate::history::{
    FourStateHashes, PersistedEntryKind, PersistedLogEntry, SessionStateSnapshot,
    four_state_hashes, normalize_canonical_numbers, session_snapshot_hash,
};
use crate::migrate::{
    MigrateError, check_ir_schema_version, migrate_session_snapshot_fields_0_2_0,
    parse_project_bytes_with_version_gate,
};
use crate::relink::{RelinkCandidate, RelinkError, RelinkHashPolicy, RelinkReport};
use crate::session::Session;
use montacut_ir::canon::{canonical_text, sha256_hex, to_value};
use montacut_ir::model::{
    ApplyRequest, CandidateBranch, EditIntent, Project, SCHEMA_VERSION, SnapshotMeta,
};
use montacut_ir::validate::validate_project;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeSet;
use std::fmt;
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

fn validate_persisted_entry(entry: &PersistedLogEntry) -> Result<(), StoreError> {
    let value = to_value(entry).map_err(CoreError::from)?;
    canonical_text(&value).map_err(CoreError::from)?;
    Ok(())
}

pub const STORE_FORMAT_VERSION: &str = "montacut-store/1";
pub const GENESIS_ENTRY_SHA256: &str = "sha256:genesis";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StoreError {
    Io(String),
    Core(CoreError),
    Migrate(MigrateError),
    SchemaVersionUnsupported { found: String, supported: String },
    UnrecoverableCorruption(String),
    CorruptLog(String),
    LockContention(String),
    SimulatedCrash(String),
    Relink(RelinkError),
}

impl fmt::Display for StoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            StoreError::Io(m) => write!(f, "store I/O error: {m}"),
            StoreError::Core(e) => write!(f, "core error: {e}"),
            StoreError::Migrate(e) => write!(f, "migrate error: {e}"),
            StoreError::SchemaVersionUnsupported { found, supported } => write!(
                f,
                "SCHEMA_VERSION_UNSUPPORTED: found '{found}', supported '{supported}'"
            ),
            StoreError::UnrecoverableCorruption(m) => write!(f, "unrecoverable corruption: {m}"),
            StoreError::CorruptLog(m) => write!(f, "corrupt op_log: {m}"),
            StoreError::LockContention(m) => write!(f, "writer lock contention: {m}"),
            StoreError::SimulatedCrash(m) => write!(f, "simulated crash: {m}"),
            StoreError::Relink(e) => write!(f, "relink error: {e}"),
        }
    }
}

impl std::error::Error for StoreError {}

impl From<std::io::Error> for StoreError {
    fn from(e: std::io::Error) -> Self {
        StoreError::Io(e.to_string())
    }
}

impl From<CoreError> for StoreError {
    fn from(e: CoreError) -> Self {
        StoreError::Core(e)
    }
}

impl From<MigrateError> for StoreError {
    fn from(e: MigrateError) -> Self {
        match e {
            MigrateError::SchemaVersionUnsupported { found, supported } => {
                StoreError::SchemaVersionUnsupported { found, supported }
            }
            other => StoreError::Migrate(other),
        }
    }
}

impl From<RelinkError> for StoreError {
    fn from(e: RelinkError) -> Self {
        StoreError::Relink(e)
    }
}

/// Fault-injection hook for testing durability across the real write path.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum CrashPoint {
    #[default]
    None,
    TruncateOpLogMidLine(usize),
    StopAfterOpLogSyncBeforeSnapshot,
    TruncateSnapshotTmp(usize),
    StopAfterSnapshotTmpSyncBeforeRename,
    StopBeforeCurrentRename,
    CorruptSnapshotByte(usize),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CurrentPointer {
    pub store_format_version: String,
    pub active_generation: u64,
    pub snapshot_rel_path: String,
    pub snapshot_sha256: String,
    pub snapshot_audit_seq: i64,
    pub snapshot_rev: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GenerationSnapshotFile {
    pub store_format_version: String,
    pub schema_version: String,
    pub generation: u64,
    pub snapshot_meta: SnapshotMeta,
    pub four_state_hashes: FourStateHashes,
    pub log_end_bytes: u64,
    pub snapshot_log_seq: u64,
    pub last_entry_sha256: String,
    pub session_hash: String,
    pub session: SessionStateSnapshot,
    pub payload_sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OpLogRecord {
    pub store_format_version: String,
    pub log_seq: u64,
    pub audit_seq: i64,
    pub expected_rev: i64,
    pub expected_state_hash: String,
    pub expected_frame_map_hash: String,
    pub expected_session_hash: String,
    pub prev_entry_sha256: String,
    pub entry: PersistedLogEntry,
    pub entry_sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QuarantineRecord {
    pub original_path: String,
    pub quarantine_path: String,
    pub reason: String,
    pub original_sha256: String,
    pub byte_len: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GenerationMeta {
    pub generation: u64,
    pub snapshot_path: String,
    pub snapshot_sha256: String,
    pub snapshot_meta: SnapshotMeta,
    pub four_state_hashes: FourStateHashes,
    pub log_end_bytes: u64,
    pub snapshot_log_seq: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StoreOpenReport {
    pub active_generation: u64,
    pub fallback_used: bool,
    pub migrated_from: Option<String>,
    pub replayed_tail_entries: usize,
    pub truncated_corrupt_tail: bool,
    pub quarantined_files: Vec<QuarantineRecord>,
    pub backup_files: Vec<String>,
    pub warnings: Vec<String>,
}

/// Persistent multi-generation project store handle.
pub struct ProjectStore {
    root: PathBuf,
    crash_point: CrashPoint,
    last_log_seq: u64,
    last_entry_sha256: String,
    last_log_end_bytes: u64,
    next_generation: u64,
    _lock_file: File,
}

impl ProjectStore {
    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn set_crash_point(&mut self, cp: CrashPoint) {
        self.crash_point = cp;
    }

    pub fn last_log_seq(&self) -> u64 {
        self.last_log_seq
    }

    pub fn last_log_end_bytes(&self) -> u64 {
        self.last_log_end_bytes
    }

    /// Initializes a brand-new store directory with `gen-000001/snapshot.json` and `CURRENT`.
    pub fn init(dir: &Path, session: &Session) -> Result<GenerationMeta, StoreError> {
        let (_store, meta) = Self::init_handle(dir, session)?;
        Ok(meta)
    }

    /// Initializes a brand-new store directory and returns an open `ProjectStore` handle.
    pub fn init_handle(
        dir: &Path,
        session: &Session,
    ) -> Result<(Self, GenerationMeta), StoreError> {
        let violations: Vec<_> = validate_project(session.project())
            .into_iter()
            .filter(|v| !v.kind.is_output_gate_only())
            .collect();
        if !violations.is_empty() {
            return Err(StoreError::UnrecoverableCorruption(format!(
                "cannot initialize store with invalid project: {:?}",
                violations
            )));
        }

        fs::create_dir_all(dir)?;
        reject_if_symlink(dir)?;
        let gens_dir = dir.join("generations");
        let quar_dir = dir.join("quarantine");
        let back_dir = dir.join("backups");
        fs::create_dir_all(&gens_dir)?;
        fs::create_dir_all(&quar_dir)?;
        fs::create_dir_all(&back_dir)?;

        let lock_file = acquire_writer_lock(dir)?;

        let op_log_path = dir.join("op_log.jsonl");
        if !op_log_path.exists() {
            let f = OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(&op_log_path)?;
            f.sync_all()?;
        }
        sync_dir(dir)?;

        let mut store = Self {
            root: dir.to_path_buf(),
            crash_point: CrashPoint::None,
            last_log_seq: 0,
            last_entry_sha256: GENESIS_ENTRY_SHA256.to_string(),
            last_log_end_bytes: 0,
            next_generation: 1,
            _lock_file: lock_file,
        };
        let meta = store.write_generation_snapshot(session)?;
        Ok((store, meta))
    }

    /// Reads a standalone project JSON file with schema gating (`0.2.1`, or `0.2.0` -> `0.2.1`),
    /// optionally copying exact original `0.2.0` bytes into `backup_dir` before transforming.
    /// Unsupported versions fail closed with `0` bytes written anywhere.
    pub fn load_project_file_with_migration(
        project_path: &Path,
        backup_dir: Option<&Path>,
    ) -> Result<(Project, Option<String>, Option<String>), StoreError> {
        let raw_bytes = fs::read(project_path)?;
        let raw_val: Value = serde_json::from_slice(&raw_bytes)
            .map_err(|e| MigrateError::InvalidJson(e.to_string()))?;
        let ver_str = raw_val
            .get("schema_version")
            .and_then(Value::as_str)
            .unwrap_or("<missing>")
            .to_string();
        check_ir_schema_version(&ver_str)?;

        let (project, migrated_from) = parse_project_bytes_with_version_gate(&raw_bytes)?;
        let violations: Vec<_> = validate_project(&project)
            .into_iter()
            .filter(|v| !v.kind.is_output_gate_only())
            .collect();
        if !violations.is_empty() {
            return Err(StoreError::UnrecoverableCorruption(format!(
                "project validation failed: {:?}",
                violations
            )));
        }

        let mut backup_written = None;
        if let (Some(from_ver), Some(bdir)) = (&migrated_from, backup_dir)
            && from_ver == "montacut-ir/0.2.0"
        {
            fs::create_dir_all(bdir)?;
            let orig_name = project_path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("project.json");
            let seq = next_prefixed_seq(bdir, "mig-");
            let backup_name = format!("mig-{seq:04}-from-0.2.0-{orig_name}");
            let backup_path = bdir.join(&backup_name);
            let mut bf = OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(&backup_path)?;
            bf.write_all(&raw_bytes)?;
            bf.sync_all()?;
            sync_dir(bdir)?;
            backup_written = Some(backup_path.to_string_lossy().into_owned());
        }

        Ok((project, migrated_from, backup_written))
    }

    /// Initializes a store directory from an external project JSON file (`0.2.1` or `0.2.0`).
    /// If the input schema version is unsupported, fails closed without creating `dir`.
    pub fn init_from_project_file(
        dir: &Path,
        project_path: &Path,
    ) -> Result<(Self, Session, StoreOpenReport), StoreError> {
        // Gate schema version BEFORE creating any directory or writing any byte!
        let raw_bytes = fs::read(project_path)?;
        let (project, migrated_from) = parse_project_bytes_with_version_gate(&raw_bytes)?;
        let violations: Vec<_> = validate_project(&project)
            .into_iter()
            .filter(|v| !v.kind.is_output_gate_only())
            .collect();
        if !violations.is_empty() {
            return Err(StoreError::UnrecoverableCorruption(format!(
                "project validation failed: {:?}",
                violations
            )));
        }

        let session = Session::new(project);
        let (store, meta) = Self::init_handle(dir, &session)?;

        let mut backup_files = Vec::new();
        if migrated_from.as_deref() == Some("montacut-ir/0.2.0") {
            let bdir = dir.join("backups");
            let orig_name = project_path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("project.json");
            let seq = next_prefixed_seq(&bdir, "mig-");
            let backup_path = bdir.join(format!("mig-{seq:04}-from-0.2.0-{orig_name}"));
            let mut bf = OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(&backup_path)?;
            bf.write_all(&raw_bytes)?;
            bf.sync_all()?;
            sync_dir(&bdir)?;
            backup_files.push(backup_path.to_string_lossy().into_owned());
        }

        let report = StoreOpenReport {
            active_generation: meta.generation,
            fallback_used: false,
            migrated_from,
            replayed_tail_entries: 0,
            truncated_corrupt_tail: false,
            quarantined_files: Vec::new(),
            backup_files,
            warnings: Vec::new(),
        };
        Ok((store, session, report))
    }

    /// Opens an existing store directory, recovering from crash/corruption if needed (`P1-R2`, `P1-R3`).
    pub fn open(dir: &Path) -> Result<(Session, StoreOpenReport), StoreError> {
        let (_store, session, report) = Self::open_store(dir)?;
        Ok((session, report))
    }

    /// Opens an existing store directory and returns the store handle, restored `Session`, and `StoreOpenReport`.
    pub fn open_store(dir: &Path) -> Result<(Self, Session, StoreOpenReport), StoreError> {
        Self::open_store_with_session_init(dir, |_| {})
    }

    /// Same as [`Self::open_store`], but runs `init` on the restored session
    /// after snapshot load and before op_log tail replay. Hosts use this to
    /// restore non-logged in-memory defaults (for example read-only preview
    /// branches) that are included in `expected_session_hash` at append time.
    pub fn open_store_with_session_init<F>(
        dir: &Path,
        init: F,
    ) -> Result<(Self, Session, StoreOpenReport), StoreError>
    where
        F: FnOnce(&mut Session),
    {
        if !dir.exists() || !dir.is_dir() {
            return Err(StoreError::UnrecoverableCorruption(format!(
                "store directory does not exist: {}",
                dir.display()
            )));
        }
        reject_if_symlink(dir)?;
        let lock_file = acquire_writer_lock(dir)?;

        let mut report = StoreOpenReport {
            active_generation: 0,
            fallback_used: false,
            migrated_from: None,
            replayed_tail_entries: 0,
            truncated_corrupt_tail: false,
            quarantined_files: Vec::new(),
            backup_files: Vec::new(),
            warnings: Vec::new(),
        };

        // 1. Quarantine any orphan *.tmp / *.tmp.json files in root and generations/*
        quarantine_orphan_tmps(dir, &mut report)?;

        // 2. Parse op_log.jsonl first (read-only) to identify valid prefix and any corrupt tail.
        let op_log_path = dir.join("op_log.jsonl");
        let parsed_log = if op_log_path.exists() {
            reject_if_symlink(&op_log_path)?;
            Some(parse_op_log_prefix(&fs::read(&op_log_path)?)?)
        } else {
            None
        };

        // 3. Collect all generation directories and resolve active/fallback generation.
        let gens_dir = dir.join("generations");
        let mut gen_nums = list_generation_numbers(&gens_dir)?;
        let max_seen_gen = gen_nums.iter().copied().max().unwrap_or(0);
        gen_nums.sort_unstable_by(|a, b| b.cmp(a)); // descending

        let mut candidate_order: Vec<u64> = Vec::new();
        let current_path = dir.join("CURRENT");
        let mut current_ptr_opt: Option<CurrentPointer> = None;

        if current_path.exists() {
            reject_if_symlink(&current_path)?;
            let cur_bytes = fs::read(&current_path)?;
            match serde_json::from_slice::<CurrentPointer>(&cur_bytes) {
                Ok(ptr)
                    if ptr.store_format_version == STORE_FORMAT_VERSION
                        && is_safe_rel_path(&ptr.snapshot_rel_path) =>
                {
                    candidate_order.push(ptr.active_generation);
                    current_ptr_opt = Some(ptr);
                }
                _ => {
                    let rec =
                        quarantine_copy_bytes(dir, &current_path, &cur_bytes, "corrupt_current")?;
                    report.quarantined_files.push(rec);
                    report.warnings.push(
                        "CURRENT pointer corrupt; falling back to latest valid generation".into(),
                    );
                    report.fallback_used = true;
                }
            }
        } else {
            report
                .warnings
                .push("CURRENT pointer missing; scanning generations".into());
            report.fallback_used = true;
        }

        for g in &gen_nums {
            if !candidate_order.contains(g) {
                candidate_order.push(*g);
            }
        }

        let max_valid_log_seq = parsed_log
            .as_ref()
            .map(|pl| pl.valid_records.last().map(|r| r.log_seq).unwrap_or(0))
            .unwrap_or(0);

        let mut chosen: Option<(u64, GenerationSnapshotFile, Session)> = None;
        for (idx, &gen_num) in candidate_order.iter().enumerate() {
            let snap_path = gens_dir
                .join(format!("gen-{gen_num:06}"))
                .join("snapshot.json");
            if !snap_path.exists() {
                if idx == 0 && current_ptr_opt.is_some() {
                    report.fallback_used = true;
                }
                continue;
            }
            reject_if_symlink(&snap_path)?;
            let snap_bytes = fs::read(&snap_path)?;

            // Verify CURRENT snapshot_sha256 if this is the generation referenced by CURRENT
            let ptr_check_ok = if let Some(ref ptr) = current_ptr_opt
                && ptr.active_generation == gen_num
            {
                let actual_sha = format!("sha256:{}", sha256_hex(&snap_bytes));
                actual_sha == ptr.snapshot_sha256
            } else {
                true
            };

            if !ptr_check_ok {
                let rec = quarantine_copy_bytes(
                    dir,
                    &snap_path,
                    &snap_bytes,
                    &format!("snapshot_sha_mismatch_gen_{gen_num:06}"),
                )?;
                report.quarantined_files.push(rec);
                report.fallback_used = true;
                report.warnings.push(format!(
                    "generation {gen_num} snapshot_sha256 mismatch with CURRENT; falling back"
                ));
                continue;
            }

            match load_and_verify_snapshot(dir, gen_num, &snap_path, &snap_bytes, &mut report) {
                Ok((snap_file, session)) => {
                    // Ensure op_log covers at least up to snapshot_log_seq
                    if snap_file.snapshot_log_seq > max_valid_log_seq {
                        report.fallback_used = true;
                        report.warnings.push(format!(
                            "generation {gen_num} references log_seq {} beyond valid op_log prefix {}; falling back",
                            snap_file.snapshot_log_seq, max_valid_log_seq
                        ));
                        continue;
                    }
                    if let Some(ref pl) = parsed_log
                        && snap_file.snapshot_log_seq > 0
                    {
                        let log_rec = &pl.valid_records[(snap_file.snapshot_log_seq - 1) as usize];
                        if log_rec.entry_sha256 != snap_file.last_entry_sha256 {
                            report.fallback_used = true;
                            report.warnings.push(format!(
                                "generation {gen_num} last_entry_sha256 disagrees with op_log; falling back"
                            ));
                            continue;
                        }
                    }
                    if idx > 0 {
                        report.fallback_used = true;
                    }
                    chosen = Some((gen_num, snap_file, session));
                    break;
                }
                Err(StoreError::SchemaVersionUnsupported { found, supported }) => {
                    // Fail closed immediately on unsupported schema versions (never fall back silently).
                    return Err(StoreError::SchemaVersionUnsupported { found, supported });
                }
                Err(e) => {
                    let rec = quarantine_copy_bytes(
                        dir,
                        &snap_path,
                        &snap_bytes,
                        &format!("corrupt_snapshot_gen_{gen_num:06}"),
                    )?;
                    report.quarantined_files.push(rec);
                    report.fallback_used = true;
                    report
                        .warnings
                        .push(format!("generation {gen_num} corrupt ({e}); falling back"));
                }
            }
        }

        let Some((active_gen, snap_file, mut session)) = chosen else {
            return Err(StoreError::UnrecoverableCorruption(
                "no valid generation snapshot available for recovery".into(),
            ));
        };
        report.active_generation = active_gen;
        init(&mut session);

        // 4. Replay valid op_log tail entries strictly after snapshot_log_seq
        let (mut last_log_seq, mut last_entry_sha256, mut last_log_end_bytes) = (
            snap_file.snapshot_log_seq,
            snap_file.last_entry_sha256.clone(),
            snap_file.log_end_bytes,
        );

        if let Some(pl) = parsed_log {
            if pl.corrupt_tail_detected {
                let raw = fs::read(&op_log_path)?;
                let rec = quarantine_copy_bytes(dir, &op_log_path, &raw, "corrupt_oplog_tail")?;
                report.quarantined_files.push(rec);
                report.truncated_corrupt_tail = true;
                if let Some(err_msg) = &pl.corruption_reason {
                    report.warnings.push(err_msg.clone());
                }
            }

            for rec in &pl.valid_records {
                if rec.log_seq <= snap_file.snapshot_log_seq {
                    continue;
                }
                // Replay tail entry and verify post-state hashes + validation
                session.replay_log_entry_verified(
                    &rec.entry,
                    rec.expected_rev,
                    &rec.expected_state_hash,
                    &rec.expected_frame_map_hash,
                )?;
                let actual_session_hash = oplog_session_summary_hash(&session)?;
                if actual_session_hash != rec.expected_session_hash {
                    return Err(StoreError::CorruptLog(format!(
                        "post-replay session_hash mismatch at log_seq {}",
                        rec.log_seq
                    )));
                }
                last_log_seq = rec.log_seq;
                last_entry_sha256 = rec.entry_sha256.clone();
                report.replayed_tail_entries += 1;
            }
            last_log_end_bytes = pl.valid_prefix_bytes as u64;

            if pl.corrupt_tail_detected {
                // Rewrite op_log.jsonl atomically to the verified valid prefix so future appends succeed.
                let raw = fs::read(&op_log_path)?;
                atomic_write_bytes(
                    dir,
                    "op_log.tmp.jsonl",
                    &op_log_path,
                    &raw[..pl.valid_prefix_bytes],
                )?;
            }
        }

        let store = Self {
            root: dir.to_path_buf(),
            crash_point: CrashPoint::None,
            last_log_seq,
            last_entry_sha256,
            last_log_end_bytes,
            next_generation: max_seen_gen + 1,
            _lock_file: lock_file,
        };
        Ok((store, session, report))
    }

    pub fn commit_manual(
        &mut self,
        session: &mut Session,
        cmd: ManualCommand,
        save_snapshot: bool,
    ) -> Result<CommandOutcome, StoreError> {
        let before_audit = session.project().audit_seq;
        // Validate that the persisted log entry is canonical JSON before mutating
        // session state/rev. A command carrying a fractional JSON number (for
        // example SetClipEffectParams params.brightness = 0.42) would otherwise
        // fail in append_op_log after execute_manual has already bumped rev.
        validate_persisted_entry(&PersistedLogEntry {
            audit_seq: before_audit.saturating_add(1),
            kind: PersistedEntryKind::Manual(cmd.clone()),
        })?;
        let outcome = session.execute_manual(cmd.clone())?;
        if session.project().audit_seq > before_audit {
            let entry = PersistedLogEntry {
                audit_seq: session.project().audit_seq,
                kind: PersistedEntryKind::Manual(cmd),
            };
            self.persist_committed_entry(session, entry, save_snapshot)?;
        }
        Ok(outcome)
    }

    pub fn commit_manual_batch(
        &mut self,
        session: &mut Session,
        cmds: Vec<ManualCommand>,
        save_snapshot: bool,
    ) -> Result<CommandOutcome, StoreError> {
        let before_audit = session.project().audit_seq;
        validate_persisted_entry(&PersistedLogEntry {
            audit_seq: before_audit.saturating_add(1),
            kind: PersistedEntryKind::ManualBatch(cmds.clone()),
        })?;
        let before_session = session.clone();
        let before_log_seq = self.last_log_seq;
        let before_entry_sha = self.last_entry_sha256.clone();
        let before_log_end = self.last_log_end_bytes;
        let outcome = session.execute_manual_batch(cmds.clone())?;
        if session.project().audit_seq > before_audit {
            let entry = PersistedLogEntry {
                audit_seq: session.project().audit_seq,
                kind: PersistedEntryKind::ManualBatch(cmds),
            };
            if let Err(e) = self.persist_committed_entry(session, entry, save_snapshot) {
                *session = before_session;
                self.last_log_seq = before_log_seq;
                self.last_entry_sha256 = before_entry_sha;
                self.last_log_end_bytes = before_log_end;
                let op_log_path = self.root.join("op_log.jsonl");
                let rollback_err = if op_log_path.exists() {
                    match OpenOptions::new().write(true).open(&op_log_path) {
                        Ok(f) => {
                            if let Err(re) = f.set_len(before_log_end) {
                                Some(format!("op_log truncate failed: {re}"))
                            } else if let Err(re) = f.sync_all() {
                                Some(format!("op_log rollback sync failed: {re}"))
                            } else {
                                None
                            }
                        }
                        Err(re) => Some(format!("op_log rollback open failed: {re}")),
                    }
                } else {
                    None
                };
                return Err(match rollback_err {
                    Some(re) => StoreError::Io(format!("{e}; {re}")),
                    None => e,
                });
            }
        }
        Ok(outcome)
    }

    pub fn commit_apply(
        &mut self,
        session: &mut Session,
        intent: &EditIntent,
        branch: &CandidateBranch,
        request: &ApplyRequest,
        save_snapshot: bool,
    ) -> Result<CommandOutcome, StoreError> {
        let before_audit = session.project().audit_seq;
        let outcome = session.apply_bundles(intent, branch, request)?;
        if session.project().audit_seq > before_audit {
            let entry = PersistedLogEntry {
                audit_seq: session.project().audit_seq,
                kind: PersistedEntryKind::Apply {
                    intent: intent.clone(),
                    branch: branch.clone(),
                    request: request.clone(),
                },
            };
            self.persist_committed_entry(session, entry, save_snapshot)?;
        }
        Ok(outcome)
    }

    pub fn commit_undo(
        &mut self,
        session: &mut Session,
        save_snapshot: bool,
    ) -> Result<Option<UndoRedoOutcome>, StoreError> {
        let before_audit = session.project().audit_seq;
        let out = session.undo()?;
        if session.project().audit_seq > before_audit {
            let entry = PersistedLogEntry {
                audit_seq: session.project().audit_seq,
                kind: PersistedEntryKind::Undo,
            };
            self.persist_committed_entry(session, entry, save_snapshot)?;
        }
        Ok(out)
    }

    pub fn commit_redo(
        &mut self,
        session: &mut Session,
        save_snapshot: bool,
    ) -> Result<Option<UndoRedoOutcome>, StoreError> {
        let before_audit = session.project().audit_seq;
        let out = session.redo()?;
        if session.project().audit_seq > before_audit {
            let entry = PersistedLogEntry {
                audit_seq: session.project().audit_seq,
                kind: PersistedEntryKind::Redo,
            };
            self.persist_committed_entry(session, entry, save_snapshot)?;
        }
        Ok(out)
    }

    pub fn commit_register_branch(
        &mut self,
        session: &mut Session,
        branch: CandidateBranch,
        save_snapshot: bool,
    ) -> Result<(), StoreError> {
        session.register_branch(branch.clone());
        let entry = PersistedLogEntry {
            audit_seq: session.project().audit_seq,
            kind: PersistedEntryKind::RegisterBranch(branch),
        };
        self.persist_committed_entry(session, entry, save_snapshot)?;
        Ok(())
    }

    pub fn commit_relink_asset(
        &mut self,
        session: &mut Session,
        asset_id: &str,
        candidate: &RelinkCandidate,
        save_snapshot: bool,
    ) -> Result<RelinkReport, StoreError> {
        self.commit_relink_asset_with_policy(
            session,
            asset_id,
            candidate,
            RelinkHashPolicy::Verify,
            save_snapshot,
        )
    }

    pub fn commit_relink_asset_with_policy(
        &mut self,
        session: &mut Session,
        asset_id: &str,
        candidate: &RelinkCandidate,
        policy: RelinkHashPolicy,
        save_snapshot: bool,
    ) -> Result<RelinkReport, StoreError> {
        let report = session.relink_asset_with_policy(asset_id, candidate, policy)?;
        let entry = PersistedLogEntry {
            audit_seq: session.project().audit_seq,
            kind: PersistedEntryKind::RelinkAsset {
                asset_id: asset_id.to_string(),
                new_rel_path: candidate.new_rel_path.clone(),
                content_sha256: candidate.actual_sha256.clone(),
                verified_duration: candidate.duration,
                hash_updated: report.hash_updated,
                stream_timebase: Some(candidate.stream_timebase),
                timebase_updated: report.timebase_updated,
            },
        };
        self.persist_committed_entry(session, entry, save_snapshot)?;
        Ok(report)
    }

    pub fn save_generation(&mut self, session: &Session) -> Result<GenerationMeta, StoreError> {
        self.write_generation_snapshot(session)
    }

    fn persist_committed_entry(
        &mut self,
        session: &Session,
        entry: PersistedLogEntry,
        save_snapshot: bool,
    ) -> Result<(), StoreError> {
        // Step 2 (P1-R1): append 1 line to op_log.jsonl + sync_all BEFORE touching snapshot/CURRENT.
        self.append_op_log(session, entry)?;

        if matches!(
            self.crash_point,
            CrashPoint::StopAfterOpLogSyncBeforeSnapshot
        ) {
            return Err(StoreError::SimulatedCrash(
                "StopAfterOpLogSyncBeforeSnapshot".into(),
            ));
        }

        if save_snapshot {
            self.write_generation_snapshot(session)?;
        }
        Ok(())
    }

    fn append_op_log(
        &mut self,
        session: &Session,
        entry: PersistedLogEntry,
    ) -> Result<(), StoreError> {
        let next_log_seq = self.last_log_seq + 1;
        let hashes = session.four_state_hashes_cached()?;
        let expected_session_hash = oplog_session_summary_hash_with(session, &hashes)?;
        let expected_state_hash = hashes.state_hash.clone();
        let expected_frame_map_hash = hashes.frame_map_hash.clone();

        let mut rec = OpLogRecord {
            store_format_version: STORE_FORMAT_VERSION.to_string(),
            log_seq: next_log_seq,
            audit_seq: entry.audit_seq,
            expected_rev: session.project().current_rev,
            expected_state_hash,
            expected_frame_map_hash,
            expected_session_hash,
            prev_entry_sha256: self.last_entry_sha256.clone(),
            entry,
            entry_sha256: String::new(),
        };
        rec.entry_sha256 = compute_op_log_entry_sha256(&rec)?;
        let val = to_value(&rec).map_err(CoreError::from)?;
        let mut line = canonical_text(&val).map_err(CoreError::from)?;
        line.push('\n');
        let line_bytes = line.as_bytes();

        let op_log_path = self.root.join("op_log.jsonl");
        let newly_created = !op_log_path.exists();
        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&op_log_path)?;

        if let CrashPoint::TruncateOpLogMidLine(keep) = self.crash_point {
            let cut = keep.min(line_bytes.len().saturating_sub(1)).max(1);
            file.write_all(&line_bytes[..cut])?;
            file.sync_all()?;
            return Err(StoreError::SimulatedCrash(format!(
                "TruncateOpLogMidLine({cut})"
            )));
        }

        file.write_all(line_bytes)?;
        file.sync_all()?;
        if newly_created {
            sync_dir(&self.root)?;
        }

        self.last_log_seq = next_log_seq;
        self.last_entry_sha256 = rec.entry_sha256;
        self.last_log_end_bytes += line_bytes.len() as u64;
        Ok(())
    }

    fn write_generation_snapshot(
        &mut self,
        session: &Session,
    ) -> Result<GenerationMeta, StoreError> {
        let gen_num = self.next_generation;
        self.next_generation += 1;

        let gens_dir = self.root.join("generations");
        fs::create_dir_all(&gens_dir)?;
        let gen_rel_dir = format!("generations/gen-{gen_num:06}");
        let gen_dir = self.root.join(&gen_rel_dir);
        fs::create_dir_all(&gen_dir)?;
        sync_dir(&gens_dir)?;

        let snapshot_meta = session.export_snapshot_meta()?;
        let hashes = four_state_hashes(session.project())?;
        let snap = session.export_snapshot();
        let session_hash = session_snapshot_hash(&snap)?;

        let mut snap_file = GenerationSnapshotFile {
            store_format_version: STORE_FORMAT_VERSION.to_string(),
            schema_version: session.project().schema_version.clone(),
            generation: gen_num,
            snapshot_meta: snapshot_meta.clone(),
            four_state_hashes: hashes.clone(),
            log_end_bytes: self.last_log_end_bytes,
            snapshot_log_seq: self.last_log_seq,
            last_entry_sha256: self.last_entry_sha256.clone(),
            session_hash,
            session: snap,
            payload_sha256: String::new(),
        };
        snap_file.payload_sha256 = compute_snapshot_payload_sha256(&snap_file)?;

        let mut val = to_value(&snap_file).map_err(CoreError::from)?;
        normalize_canonical_numbers(&mut val);
        let json_text = canonical_text(&val).map_err(CoreError::from)?;
        let snap_bytes = json_text.as_bytes();
        let snapshot_sha256 = format!("sha256:{}", sha256_hex(snap_bytes));

        // Step 3 (P1-R1): write snapshot.tmp.json + sync_all
        let tmp_path = gen_dir.join("snapshot.tmp.json");
        {
            let mut tmp_file = OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(&tmp_path)?;
            if let CrashPoint::TruncateSnapshotTmp(keep) = self.crash_point {
                let cut = keep.min(snap_bytes.len().saturating_sub(1)).max(1);
                tmp_file.write_all(&snap_bytes[..cut])?;
                tmp_file.sync_all()?;
                return Err(StoreError::SimulatedCrash(format!(
                    "TruncateSnapshotTmp({cut})"
                )));
            }
            tmp_file.write_all(snap_bytes)?;
            tmp_file.sync_all()?;
        }

        if matches!(
            self.crash_point,
            CrashPoint::StopAfterSnapshotTmpSyncBeforeRename
        ) {
            return Err(StoreError::SimulatedCrash(
                "StopAfterSnapshotTmpSyncBeforeRename".into(),
            ));
        }

        // Step 4a: rename snapshot.tmp.json -> snapshot.json + sync_dir
        let final_snap_path = gen_dir.join("snapshot.json");
        fs::rename(&tmp_path, &final_snap_path)?;
        sync_dir(&gen_dir)?;
        sync_dir(&gens_dir)?;

        // Step 4b: write CURRENT.tmp + sync_all -> rename CURRENT.tmp -> CURRENT + sync_dir
        let cur_ptr = CurrentPointer {
            store_format_version: STORE_FORMAT_VERSION.to_string(),
            active_generation: gen_num,
            snapshot_rel_path: format!("{gen_rel_dir}/snapshot.json"),
            snapshot_sha256: snapshot_sha256.clone(),
            snapshot_audit_seq: snapshot_meta.snapshot_audit_seq,
            snapshot_rev: snapshot_meta.snapshot_rev,
        };
        let cur_val = to_value(&cur_ptr).map_err(CoreError::from)?;
        let cur_text = canonical_text(&cur_val).map_err(CoreError::from)?;
        let cur_tmp_path = self.root.join("CURRENT.tmp");
        {
            let mut cf = OpenOptions::new()
                .create(true)
                .truncate(true)
                .write(true)
                .open(&cur_tmp_path)?;
            cf.write_all(cur_text.as_bytes())?;
            cf.sync_all()?;
        }

        if matches!(self.crash_point, CrashPoint::StopBeforeCurrentRename) {
            return Err(StoreError::SimulatedCrash("StopBeforeCurrentRename".into()));
        }

        let cur_path = self.root.join("CURRENT");
        fs::rename(&cur_tmp_path, &cur_path)?;
        sync_dir(&self.root)?;

        // Fault hook #5: corrupt committed snapshot byte after publish so open() exercises quarantine + fallback
        if let CrashPoint::CorruptSnapshotByte(offset) = self.crash_point {
            let mut corrupted = snap_bytes.to_vec();
            let idx = offset.min(corrupted.len().saturating_sub(1));
            corrupted[idx] ^= 0xFF;
            let mut f = OpenOptions::new()
                .truncate(true)
                .write(true)
                .open(&final_snap_path)?;
            f.write_all(&corrupted)?;
            f.sync_all()?;
            sync_dir(&gen_dir)?;
            return Err(StoreError::SimulatedCrash(format!(
                "CorruptSnapshotByte({idx})"
            )));
        }

        Ok(GenerationMeta {
            generation: gen_num,
            snapshot_path: final_snap_path.to_string_lossy().into_owned(),
            snapshot_sha256,
            snapshot_meta,
            four_state_hashes: hashes,
            log_end_bytes: self.last_log_end_bytes,
            snapshot_log_seq: self.last_log_seq,
        })
    }
}

fn compute_snapshot_payload_sha256(snap: &GenerationSnapshotFile) -> Result<String, CoreError> {
    let mut val = to_value(snap)?;
    if let Value::Object(ref mut m) = val {
        m.remove("payload_sha256");
    }
    normalize_canonical_numbers(&mut val);
    let txt = canonical_text(&val)?;
    Ok(format!("sha256:{}", sha256_hex(txt.as_bytes())))
}

fn compute_op_log_entry_sha256(rec: &OpLogRecord) -> Result<String, CoreError> {
    let mut val = to_value(rec)?;
    if let Value::Object(ref mut m) = val {
        m.remove("entry_sha256");
    }
    let txt = canonical_text(&val)?;
    Ok(format!("sha256:{}", sha256_hex(txt.as_bytes())))
}

struct ParsedOpLog {
    valid_records: Vec<OpLogRecord>,
    valid_prefix_bytes: usize,
    corrupt_tail_detected: bool,
    corruption_reason: Option<String>,
}

fn parse_op_log_prefix(raw: &[u8]) -> Result<ParsedOpLog, StoreError> {
    let mut valid_records = Vec::new();
    let mut valid_prefix_bytes = 0usize;
    let mut corrupt_tail_detected = false;
    let mut corruption_reason = None;

    let mut pos = 0usize;
    let mut expected_log_seq = 1u64;
    let mut expected_prev_hash = GENESIS_ENTRY_SHA256.to_string();
    let mut last_audit_seq: Option<i64> = None;

    while pos < raw.len() {
        let Some(rel_nl) = raw[pos..].iter().position(|&b| b == b'\n') else {
            corrupt_tail_detected = true;
            corruption_reason = Some(format!(
                "op_log trailing incomplete line at byte offset {pos}"
            ));
            break;
        };
        let line_end = pos + rel_nl + 1;
        let line_slice = &raw[pos..(pos + rel_nl)];
        if line_slice.is_empty() {
            corrupt_tail_detected = true;
            corruption_reason = Some(format!("op_log empty line at byte offset {pos}"));
            break;
        }

        let Ok(rec) = serde_json::from_slice::<OpLogRecord>(line_slice) else {
            corrupt_tail_detected = true;
            corruption_reason = Some(format!("op_log JSON parse failure at byte offset {pos}"));
            break;
        };
        if rec.store_format_version != STORE_FORMAT_VERSION {
            corrupt_tail_detected = true;
            corruption_reason = Some(format!(
                "op_log unsupported store_format_version at byte offset {pos}"
            ));
            break;
        }
        if rec.log_seq != expected_log_seq || rec.prev_entry_sha256 != expected_prev_hash {
            corrupt_tail_detected = true;
            corruption_reason = Some(format!(
                "op_log sequence/chain mismatch at byte offset {pos}: expected log_seq={expected_log_seq}, got {}",
                rec.log_seq
            ));
            break;
        }
        if rec.audit_seq != rec.entry.audit_seq {
            corrupt_tail_detected = true;
            corruption_reason = Some(format!("op_log audit_seq mismatch at byte offset {pos}"));
            break;
        }
        if let Some(prev_a) = last_audit_seq {
            let expected_a = match &rec.entry.kind {
                PersistedEntryKind::RegisterBranch(_) | PersistedEntryKind::RelinkAsset { .. } => {
                    prev_a
                }
                _ => prev_a + 1,
            };
            if rec.audit_seq != expected_a {
                corrupt_tail_detected = true;
                corruption_reason = Some(format!(
                    "op_log audit_seq gap at byte offset {pos}: expected {expected_a}, got {}",
                    rec.audit_seq
                ));
                break;
            }
        }
        let Ok(computed_sha) = compute_op_log_entry_sha256(&rec) else {
            corrupt_tail_detected = true;
            corruption_reason = Some(format!(
                "op_log hash computation failure at byte offset {pos}"
            ));
            break;
        };
        if computed_sha != rec.entry_sha256 {
            corrupt_tail_detected = true;
            corruption_reason = Some(format!(
                "op_log line checksum mismatch at byte offset {pos} (log_seq={})",
                rec.log_seq
            ));
            break;
        }

        last_audit_seq = Some(rec.audit_seq);
        expected_log_seq += 1;
        expected_prev_hash = rec.entry_sha256.clone();
        valid_records.push(rec);
        valid_prefix_bytes = line_end;
        pos = line_end;
    }

    Ok(ParsedOpLog {
        valid_records,
        valid_prefix_bytes,
        corrupt_tail_detected,
        corruption_reason,
    })
}

fn load_and_verify_snapshot(
    root: &Path,
    expected_gen: u64,
    snap_path: &Path,
    snap_bytes: &[u8],
    report: &mut StoreOpenReport,
) -> Result<(GenerationSnapshotFile, Session), StoreError> {
    let mut raw_val: Value = serde_json::from_slice(snap_bytes)
        .map_err(|e| StoreError::UnrecoverableCorruption(format!("snapshot JSON error: {e}")))?;

    let store_ver = raw_val
        .get("store_format_version")
        .and_then(Value::as_str)
        .unwrap_or("<missing>")
        .to_string();
    if store_ver != STORE_FORMAT_VERSION {
        return Err(StoreError::SchemaVersionUnsupported {
            found: store_ver,
            supported: STORE_FORMAT_VERSION.to_string(),
        });
    }

    let ir_ver = raw_val
        .get("schema_version")
        .and_then(Value::as_str)
        .unwrap_or("<missing>")
        .to_string();
    check_ir_schema_version(&ir_ver)?;

    // Verify payload_sha256 on raw snapshot BEFORE migrating (so tampered 0.2.0 files are also caught)
    let declared_payload_sha = raw_val
        .get("payload_sha256")
        .and_then(Value::as_str)
        .ok_or_else(|| StoreError::UnrecoverableCorruption("missing payload_sha256".into()))?
        .to_string();
    {
        let mut check_val = raw_val.clone();
        if let Value::Object(ref mut m) = check_val {
            m.remove("payload_sha256");
        }
        normalize_canonical_numbers(&mut check_val);
        let canon = canonical_text(&check_val).map_err(CoreError::from)?;
        let actual_payload_sha = format!("sha256:{}", sha256_hex(canon.as_bytes()));
        if actual_payload_sha != declared_payload_sha {
            return Err(StoreError::UnrecoverableCorruption(format!(
                "snapshot payload_sha256 mismatch: expected {declared_payload_sha}, got {actual_payload_sha}"
            )));
        }
    }

    if ir_ver == "montacut-ir/0.2.0" {
        // Backup exact original bytes into backups/ before transforming in memory
        let bdir = root.join("backups");
        fs::create_dir_all(&bdir)?;
        let seq = next_prefixed_seq(&bdir, "mig-");
        let bname = format!("mig-{seq:04}-from-0.2.0-gen-{expected_gen:06}-snapshot.json");
        let bpath = bdir.join(bname);
        let mut bf = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&bpath)?;
        bf.write_all(snap_bytes)?;
        bf.sync_all()?;
        sync_dir(&bdir)?;
        report
            .backup_files
            .push(bpath.to_string_lossy().into_owned());
        report.migrated_from = Some("montacut-ir/0.2.0".to_string());

        if let Some(sess_val) = raw_val.get_mut("session") {
            migrate_session_snapshot_fields_0_2_0(sess_val)?;
        }
        if let Value::Object(ref mut m) = raw_val {
            m.insert(
                "schema_version".into(),
                Value::String(SCHEMA_VERSION.into()),
            );
        }
    }

    let snap_file: GenerationSnapshotFile = serde_json::from_value(raw_val).map_err(|e| {
        StoreError::UnrecoverableCorruption(format!(
            "snapshot {} struct parse error: {e}",
            snap_path.display()
        ))
    })?;

    if snap_file.generation != expected_gen {
        return Err(StoreError::UnrecoverableCorruption(format!(
            "generation number mismatch: dir {expected_gen}, file {}",
            snap_file.generation
        )));
    }

    let violations = validate_project(&snap_file.session.project);
    let structural: Vec<_> = violations
        .into_iter()
        .filter(|v| {
            if v.kind == montacut_ir::validate::ViolationKind::AssetOffline {
                report
                    .warnings
                    .push(format!("offline asset on open: {}: {}", v.path, v.detail));
                false
            } else if v.kind.is_output_gate_only() {
                report.warnings.push(format!(
                    "output gate diagnostic on open: {}: {}",
                    v.path, v.detail
                ));
                false
            } else {
                true
            }
        })
        .collect();
    if !structural.is_empty() {
        return Err(StoreError::UnrecoverableCorruption(format!(
            "snapshot project invalid: {:?}",
            structural
        )));
    }

    let computed_hashes = four_state_hashes(&snap_file.session.project)?;
    let computed_sess_hash = session_snapshot_hash(&snap_file.session)?;
    if ir_ver == SCHEMA_VERSION {
        if computed_hashes != snap_file.four_state_hashes {
            return Err(StoreError::UnrecoverableCorruption(
                "four_state_hashes mismatch".into(),
            ));
        }
        if computed_hashes.state_hash != snap_file.snapshot_meta.state_hash
            || computed_hashes.frame_map_hash != snap_file.snapshot_meta.frame_map_hash
            || snap_file.session.project.audit_seq != snap_file.snapshot_meta.snapshot_audit_seq
            || snap_file.session.project.current_rev != snap_file.snapshot_meta.snapshot_rev
            || snap_file.session.project.active_branch_id
                != snap_file.snapshot_meta.active_branch_id
        {
            return Err(StoreError::UnrecoverableCorruption(
                "snapshot_meta mismatch".into(),
            ));
        }
        if computed_sess_hash != snap_file.session_hash {
            return Err(StoreError::UnrecoverableCorruption(
                "session_hash mismatch".into(),
            ));
        }
    }

    let session = Session::from_snapshot(snap_file.session.clone())?;
    Ok((snap_file, session))
}

fn oplog_session_summary_hash_with(
    session: &Session,
    hashes: &FourStateHashes,
) -> Result<String, StoreError> {
    let val = serde_json::json!({
        "four_state_hashes": hashes,
        "current_rev": session.project().current_rev,
        "audit_seq": session.project().audit_seq,
        "active_branch_id": session.project().active_branch_id,
        "undo_len": session.undo_stack().len(),
        "redo_len": session.redo_stack().len(),
        "branch_count": session.candidate_store().len(),
        "revision_count": session.revision_log().len(),
    });
    let canon = canonical_text(&val).map_err(CoreError::from)?;
    Ok(format!("sha256:{}", sha256_hex(canon.as_bytes())))
}

fn oplog_session_summary_hash(session: &Session) -> Result<String, StoreError> {
    let hashes = four_state_hashes(session.project())?;
    oplog_session_summary_hash_with(session, &hashes)
}

fn acquire_writer_lock(dir: &Path) -> Result<File, StoreError> {
    let lock_path = dir.join("writer.lock");
    let file = OpenOptions::new()
        .create(true)
        .read(true)
        .write(true)
        .truncate(false)
        .open(&lock_path)?;
    file.try_lock().map_err(|e| {
        StoreError::LockContention(format!("failed to acquire {}: {e}", lock_path.display()))
    })?;
    Ok(file)
}

fn reject_if_symlink(path: &Path) -> Result<(), StoreError> {
    if let Ok(meta) = fs::symlink_metadata(path)
        && meta.file_type().is_symlink()
    {
        return Err(StoreError::UnrecoverableCorruption(format!(
            "symlinks are forbidden in store: {}",
            path.display()
        )));
    }
    Ok(())
}

fn is_safe_rel_path(rel: &str) -> bool {
    let p = Path::new(rel);
    !p.is_absolute()
        && !p.components().any(|c| {
            matches!(
                c,
                std::path::Component::ParentDir | std::path::Component::RootDir
            )
        })
}

fn sync_dir(dir: &Path) -> Result<(), StoreError> {
    let d = File::open(dir)?;
    d.sync_all()?;
    Ok(())
}

fn atomic_write_bytes(
    parent_dir: &Path,
    tmp_name: &str,
    final_path: &Path,
    bytes: &[u8],
) -> Result<(), StoreError> {
    let tmp_path = parent_dir.join(tmp_name);
    {
        let mut f = OpenOptions::new()
            .create(true)
            .truncate(true)
            .write(true)
            .open(&tmp_path)?;
        f.write_all(bytes)?;
        f.sync_all()?;
    }
    fs::rename(&tmp_path, final_path)?;
    sync_dir(parent_dir)?;
    Ok(())
}

fn next_prefixed_seq(dir: &Path, prefix: &str) -> u64 {
    let mut max_seq = 0u64;
    if let Ok(rd) = fs::read_dir(dir) {
        for ent in rd.flatten() {
            let name = ent.file_name();
            let s = name.to_string_lossy();
            if let Some(rest) = s.strip_prefix(prefix)
                && let Some(num_str) = rest.split('-').next()
                && let Ok(n) = num_str.parse::<u64>()
            {
                max_seq = max_seq.max(n);
            }
        }
    }
    max_seq + 1
}

fn quarantine_copy_bytes(
    root: &Path,
    orig_path: &Path,
    bytes: &[u8],
    reason: &str,
) -> Result<QuarantineRecord, StoreError> {
    let qdir = root.join("quarantine");
    fs::create_dir_all(&qdir)?;
    let seq = next_prefixed_seq(&qdir, "q-");
    let orig_name = orig_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("unknown");
    let q_name = format!("q-{seq:04}-{reason}-{orig_name}");
    let q_path = qdir.join(q_name);
    {
        let mut f = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&q_path)?;
        f.write_all(bytes)?;
        f.sync_all()?;
    }
    sync_dir(&qdir)?;
    Ok(QuarantineRecord {
        original_path: orig_path.to_string_lossy().into_owned(),
        quarantine_path: q_path.to_string_lossy().into_owned(),
        reason: reason.to_string(),
        original_sha256: format!("sha256:{}", sha256_hex(bytes)),
        byte_len: bytes.len() as u64,
    })
}

fn quarantine_orphan_tmps(root: &Path, report: &mut StoreOpenReport) -> Result<(), StoreError> {
    let mut dirs_to_scan = vec![root.to_path_buf()];
    let gens_dir = root.join("generations");
    if gens_dir.is_dir() {
        for ent in fs::read_dir(&gens_dir)?.flatten() {
            if ent.path().is_dir() {
                dirs_to_scan.push(ent.path());
            }
        }
    }
    let mut tmp_paths = Vec::new();
    for d in dirs_to_scan {
        if let Ok(rd) = fs::read_dir(&d) {
            for ent in rd.flatten() {
                let name = ent.file_name().to_string_lossy().into_owned();
                if name.ends_with(".tmp")
                    || name.ends_with(".tmp.json")
                    || name.ends_with(".tmp.jsonl")
                {
                    tmp_paths.push(ent.path());
                }
            }
        }
    }
    tmp_paths.sort();

    if tmp_paths.is_empty() {
        return Ok(());
    }
    let qdir = root.join("quarantine");
    fs::create_dir_all(&qdir)?;
    for p in tmp_paths {
        let bytes = fs::read(&p)?;
        let seq = next_prefixed_seq(&qdir, "q-");
        let orig_name = p.file_name().and_then(|n| n.to_str()).unwrap_or("tmp");
        let q_path = qdir.join(format!("q-{seq:04}-orphan_tmp-{orig_name}"));
        fs::rename(&p, &q_path)?;
        report.quarantined_files.push(QuarantineRecord {
            original_path: p.to_string_lossy().into_owned(),
            quarantine_path: q_path.to_string_lossy().into_owned(),
            reason: "orphan_tmp".to_string(),
            original_sha256: format!("sha256:{}", sha256_hex(&bytes)),
            byte_len: bytes.len() as u64,
        });
    }
    sync_dir(&qdir)?;
    Ok(())
}

fn list_generation_numbers(gens_dir: &Path) -> Result<Vec<u64>, StoreError> {
    if !gens_dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut set = BTreeSet::new();
    for ent in fs::read_dir(gens_dir)?.flatten() {
        let p = ent.path();
        if p.is_dir()
            && let Some(name) = ent.file_name().to_str()
            && let Some(num_str) = name.strip_prefix("gen-")
            && let Ok(n) = num_str.parse::<u64>()
        {
            set.insert(n);
        }
    }
    Ok(set.into_iter().collect())
}
