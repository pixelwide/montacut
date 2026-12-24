//! In-memory `HistoryFrame`, `UndoPayload` builder, and serializable snapshot/log types for U04.

use crate::command::{CommandOutcome, CoreError, ManualCommand, SessionViewState};
use montacut_ir::canon::{canonical_text, hash_value, to_value};
use montacut_ir::framemap::frame_map_hash;
use montacut_ir::model::{
    ApplyRequest, BranchStatus, CandidateBranch, CumulativeProtectedSet, EditIntent, Id, LockEntry,
    MediaAsset, Project, RevisionRecord, TimelineState, UndoOp, UndoOpKind, UndoPayload,
    UndoTarget,
};
use montacut_ir::time::RationalTime;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};

/// The four hashed core states of `Project` (plus `assets` so `PromoteAsset` is cleanly reversible).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CoreFourStates {
    pub timeline: TimelineState,
    pub lock_table: Vec<LockEntry>,
    pub cumulative_protected_set: CumulativeProtectedSet,
    pub active_branch_id: Option<Id>,
    pub assets: Vec<MediaAsset>,
    /// Editor-only user marker layer; default keeps older snapshots loadable.
    #[serde(default)]
    pub marker_layer: montacut_ir::model::MarkerLayer,
}

impl CoreFourStates {
    pub fn capture(p: &Project) -> Self {
        Self {
            timeline: p.timeline.clone(),
            lock_table: p.lock_table.clone(),
            cumulative_protected_set: p.cumulative_protected_set.clone(),
            active_branch_id: p.active_branch_id.clone(),
            assets: p.assets.clone(),
            marker_layer: p.marker_layer.clone(),
        }
    }

    pub fn restore_into(&self, p: &mut Project) {
        p.timeline = self.timeline.clone();
        p.lock_table = self.lock_table.clone();
        p.cumulative_protected_set = self.cumulative_protected_set.clone();
        p.active_branch_id = self.active_branch_id.clone();
        p.assets = self.assets.clone();
        p.marker_layer = self.marker_layer.clone();
    }
}

/// Atomic undo/redo history frame.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HistoryFrame {
    pub rev: i64,
    pub parent_rev: i64,
    pub before: CoreFourStates,
    pub after: CoreFourStates,
    pub revision_record: RevisionRecord,
    pub source_branch_id: Option<Id>,
    pub applied_branch_status: Option<BranchStatus>,
}

/// Stored idempotent outcome for `(idempotency_key, payload_hash)`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IdempotentReceipt {
    pub idempotency_key: String,
    pub payload_hash: String,
    pub outcome: CommandOutcome,
}

/// Serializable log entry for U04 `op_log.jsonl` replay.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum PersistedEntryKind {
    Manual(ManualCommand),
    /// Multiple manual commands committed as one atomic revision/undo step.
    ManualBatch(Vec<ManualCommand>),
    Apply {
        intent: EditIntent,
        branch: CandidateBranch,
        request: ApplyRequest,
    },
    Undo,
    Redo,
    RegisterBranch(CandidateBranch),
    RelinkAsset {
        asset_id: Id,
        new_rel_path: String,
        content_sha256: String,
        verified_duration: RationalTime,
        #[serde(default)]
        hash_updated: bool,
        /// Candidate container stream timebase; absent in older logs.
        #[serde(default)]
        stream_timebase: Option<u32>,
        #[serde(default)]
        timebase_updated: bool,
    },
}

/// Individual hashes for the 4 core states plus combined `state_hash` and `frame_map_hash`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FourStateHashes {
    pub timeline_state_hash: String,
    pub lock_table_hash: String,
    pub cumulative_protected_set_hash: String,
    pub active_branch_pointer_hash: String,
    pub state_hash: String,
    pub frame_map_hash: String,
}

/// Computes individual hashes for the 4 core states plus `state_hash` and `frame_map_hash`.
/// When the caller already holds the exact `state_hash`/`frame_map_hash` for this
/// project revision (for example from the committed RevisionRecord), those two
/// expensive canonical hashes are reused instead of recomputed.
pub fn four_state_hashes_reusing(
    p: &Project,
    known_state_hash: Option<&str>,
    known_frame_map_hash: Option<&str>,
) -> Result<FourStateHashes, CoreError> {
    let timeline_val = to_value(&p.timeline)?;
    let lock_val = to_value(&p.lock_table)?;
    let cps_val = to_value(&p.cumulative_protected_set)?;
    let active_val = serde_json::json!({ "active_branch_id": p.active_branch_id });
    let timeline_state_hash = hash_value(&timeline_val)?;
    let lock_table_hash = hash_value(&lock_val)?;
    let cumulative_protected_set_hash = hash_value(&cps_val)?;
    let active_branch_pointer_hash = hash_value(&active_val)?;
    let state_hash = match known_state_hash {
        Some(h) => h.to_string(),
        None => {
            let mut state_map = serde_json::Map::new();
            state_map.insert("timeline_state".into(), timeline_val);
            state_map.insert("lock_table".into(), lock_val);
            state_map.insert("cumulative_protected_set".into(), cps_val);
            state_map.insert("active_branch_pointer".into(), active_val);
            hash_value(&Value::Object(state_map))?
        }
    };
    let frame_map_hash = match known_frame_map_hash {
        Some(h) => h.to_string(),
        None => frame_map_hash(p)?,
    };
    Ok(FourStateHashes {
        timeline_state_hash,
        lock_table_hash,
        cumulative_protected_set_hash,
        active_branch_pointer_hash,
        state_hash,
        frame_map_hash,
    })
}

pub fn four_state_hashes(p: &Project) -> Result<FourStateHashes, CoreError> {
    four_state_hashes_reusing(p, None, None)
}

/// IR canonical JSON accepts integers only. Snapshot view state may carry a fractional
/// preview-split ratio, so canonicalize finite fractions as decimal strings (the same
/// wire form manual effect params use). Non-view snapshot numbers stay integers.
pub fn normalize_canonical_numbers(value: &mut Value) {
    match value {
        Value::Number(n) => {
            if n.as_i64().is_none() && n.as_u64().is_none() {
                if let Some(f) = n.as_f64() {
                    if f.is_finite() {
                        let text = if f.fract() == 0.0 && f >= i64::MIN as f64 && f <= i64::MAX as f64 {
                            (f as i64).to_string()
                        } else {
                            format!("{f}")
                        };
                        *value = Value::String(text);
                    }
                }
            }
        }
        Value::Array(items) => items.iter_mut().for_each(normalize_canonical_numbers),
        Value::Object(map) => map.values_mut().for_each(normalize_canonical_numbers),
        _ => {}
    }
}

/// Computes exact canonical SHA-256 over a `SessionStateSnapshot` (preserving stack order).
pub fn session_snapshot_hash(snap: &SessionStateSnapshot) -> Result<String, CoreError> {
    let mut val = to_value(snap)?;
    normalize_canonical_numbers(&mut val);
    let txt = canonical_text(&val)?;
    let digest = Sha256::digest(txt.as_bytes());
    let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
    Ok(format!("sha256:{hex}"))
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PersistedLogEntry {
    pub audit_seq: i64,
    pub kind: PersistedEntryKind,
}

/// Full serializable session snapshot for U04 `snapshot.json` / `MV-X4-PROD`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionStateSnapshot {
    pub project: Project,
    pub max_issued_rev: i64,
    pub candidate_store: BTreeMap<Id, CandidateBranch>,
    pub undo_stack: Vec<HistoryFrame>,
    pub redo_stack: Vec<HistoryFrame>,
    pub revision_log: Vec<RevisionRecord>,
    pub applied_idempotency_keys: BTreeMap<String, IdempotentReceipt>,
    /// Non-hashed view/navigation state (playhead, selection, in/out points).
    /// Optional so pre-existing snapshots without this field keep their exact
    /// canonical `session_snapshot_hash`; new snapshots persist the live view.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view: Option<SessionViewState>,
}

/// Builds IR 0.2.1 `UndoPayload` summary between `before` and `after`.
pub fn build_undo_payload(before: &Project, after: &Project) -> Result<UndoPayload, CoreError> {
    let b_clips: BTreeMap<&str, _> = before
        .timeline
        .clips
        .iter()
        .map(|c| (c.clip_id.as_str(), c))
        .collect();
    let a_clips: BTreeMap<&str, _> = after
        .timeline
        .clips
        .iter()
        .map(|c| (c.clip_id.as_str(), c))
        .collect();

    let mut prev_timeline_delta = Vec::new();
    for ac in &after.timeline.clips {
        if !b_clips.contains_key(ac.clip_id.as_str()) {
            prev_timeline_delta.push(UndoOp {
                target: UndoTarget::Timeline,
                op: UndoOpKind::Remove,
                target_id: ac.clip_id.clone(),
                prior_hash: None,
            });
        }
    }
    for bc in &before.timeline.clips {
        match a_clips.get(bc.clip_id.as_str()) {
            None => {
                prev_timeline_delta.push(UndoOp {
                    target: UndoTarget::Timeline,
                    op: UndoOpKind::Restore,
                    target_id: bc.clip_id.clone(),
                    prior_hash: Some(hash_value(&to_value(bc)?)?),
                });
            }
            Some(ac) if *ac != bc => {
                prev_timeline_delta.push(UndoOp {
                    target: UndoTarget::Timeline,
                    op: UndoOpKind::Restore,
                    target_id: bc.clip_id.clone(),
                    prior_hash: Some(hash_value(&to_value(bc)?)?),
                });
            }
            _ => {}
        }
    }

    let b_locks: BTreeMap<&str, _> = before
        .lock_table
        .iter()
        .map(|l| (l.lock_id.as_str(), l))
        .collect();
    let a_locks: BTreeMap<&str, _> = after
        .lock_table
        .iter()
        .map(|l| (l.lock_id.as_str(), l))
        .collect();

    let mut prev_lock_table_delta = Vec::new();
    for al in &after.lock_table {
        if !b_locks.contains_key(al.lock_id.as_str()) {
            prev_lock_table_delta.push(UndoOp {
                target: UndoTarget::LockTable,
                op: UndoOpKind::Remove,
                target_id: al.lock_id.clone(),
                prior_hash: None,
            });
        }
    }
    for bl in &before.lock_table {
        match a_locks.get(bl.lock_id.as_str()) {
            None => {
                prev_lock_table_delta.push(UndoOp {
                    target: UndoTarget::LockTable,
                    op: UndoOpKind::Restore,
                    target_id: bl.lock_id.clone(),
                    prior_hash: Some(hash_value(&to_value(bl)?)?),
                });
            }
            Some(al) if *al != bl => {
                prev_lock_table_delta.push(UndoOp {
                    target: UndoTarget::LockTable,
                    op: UndoOpKind::Restore,
                    target_id: bl.lock_id.clone(),
                    prior_hash: Some(hash_value(&to_value(bl)?)?),
                });
            }
            _ => {}
        }
    }

    let b_cps: BTreeSet<&str> = before
        .cumulative_protected_set
        .entries
        .iter()
        .map(|e| e.lock_id.as_str())
        .collect();
    let a_cps: BTreeSet<&str> = after
        .cumulative_protected_set
        .entries
        .iter()
        .map(|e| e.lock_id.as_str())
        .collect();

    let mut prev_cumulative_protected_delta = Vec::new();
    for ae in &after.cumulative_protected_set.entries {
        if !b_cps.contains(ae.lock_id.as_str()) {
            prev_cumulative_protected_delta.push(UndoOp {
                target: UndoTarget::CumulativeProtected,
                op: UndoOpKind::Remove,
                target_id: ae.lock_id.clone(),
                prior_hash: None,
            });
        }
    }
    for be in &before.cumulative_protected_set.entries {
        if !a_cps.contains(be.lock_id.as_str()) {
            prev_cumulative_protected_delta.push(UndoOp {
                target: UndoTarget::CumulativeProtected,
                op: UndoOpKind::Restore,
                target_id: be.lock_id.clone(),
                prior_hash: Some(hash_value(&to_value(be)?)?),
            });
        }
    }

    Ok(UndoPayload {
        prev_timeline_delta,
        prev_lock_table_delta,
        prev_cumulative_protected_delta,
    })
}
