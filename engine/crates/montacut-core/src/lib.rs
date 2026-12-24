//! Core editing, locking, apply, diff, persistence, migration, and relink engine for Montacut (`U03`/`U04`).

#![allow(
    clippy::collapsible_if,
    clippy::too_many_arguments,
    clippy::large_enum_variant,
    clippy::result_large_err
)]

pub mod apply;
pub mod command;
pub mod diff;
pub mod history;
pub mod impact;
pub mod lock;
pub mod manual;
pub mod migrate;
pub mod overlap;
pub mod relink;
pub mod session;
pub mod store;

pub use apply::{ApplySimOutcome, apply_bundles_on_clone};
pub use command::{
    ClipEdge, ClipMoveSpec, CommandOutcome, CoreError, DragPreview, KeyboardIntent, ManualCommand, PendingReason,
    PlaybackDirection, PointerIntent, PreviewSplitMode, PreviewSplitState, SessionViewIntent,
    SessionViewState, SnapTarget, TransportAction, UndoRedoOutcome, normalize_keyboard,
    normalize_pointer, project_pointer_to_frame, snap_pointer_time,
};
pub use diff::{
    DiffEngine, DiffError, PreservedSplitCheck, check_preserved_by_split, diff_projects,
    find_first_mismatch_against_expected,
};
pub use history::{
    CoreFourStates, FourStateHashes, HistoryFrame, IdempotentReceipt, PersistedEntryKind,
    PersistedLogEntry, SessionStateSnapshot, build_undo_payload, four_state_hashes,
    session_snapshot_hash,
};
pub use impact::{
    AdjacentIntrusion, ImpactPlan, LockImpact, LockImpactKind, RippleShift, compute_apply_impact,
    compute_manual_impact, detect_new_short_fragments_le_3f, detect_split_dependencies,
};
pub use lock::{LockEngine, LockEvalDecision, compute_signed_drift, ordered_codes};
pub use migrate::{
    MigrateError, SchemaVersion, check_ir_schema_version, migrate_0_2_0_to_0_2_1,
    parse_project_bytes_with_version_gate, parse_project_value_with_version_gate,
};
pub use relink::{
    MediaScanEntry, RelinkCandidate, RelinkError, RelinkHashPolicy, RelinkRejectReason,
    RelinkReport, VirtualMediaCatalog, VirtualMediaFile, relink_asset,
    relink_asset_with_policy, scan_virtual_media_status,
};
pub use session::{AttemptLogEntry, Session};
pub use store::{
    CrashPoint, CurrentPointer, GENESIS_ENTRY_SHA256, GenerationMeta, GenerationSnapshotFile,
    OpLogRecord, ProjectStore, QuarantineRecord, STORE_FORMAT_VERSION, StoreError, StoreOpenReport,
};

/// Verifies linkage with `montacut-ir` during M0 bootstrap.
pub fn ir_version() -> &'static str {
    montacut_ir::crate_version()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn smoke_test() {
        assert_eq!(ir_version(), env!("CARGO_PKG_VERSION"));
    }
}
