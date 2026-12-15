//! Core editing, locking, apply, diff, and in-memory history engine for Montacut (`U03`).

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
pub mod session;

pub use apply::{ApplySimOutcome, apply_bundles_on_clone};
pub use command::{
    ClipEdge, CommandOutcome, CoreError, DragPreview, KeyboardIntent, ManualCommand, PendingReason,
    PlaybackDirection, PointerIntent, SessionViewIntent, SessionViewState, SnapTarget,
    TransportAction, UndoRedoOutcome, normalize_keyboard, normalize_pointer,
    project_pointer_to_frame, snap_pointer_time,
};
pub use diff::{
    DiffEngine, DiffError, PreservedSplitCheck, check_preserved_by_split, diff_projects,
    find_first_mismatch_against_expected,
};
pub use history::{
    CoreFourStates, HistoryFrame, IdempotentReceipt, PersistedEntryKind, PersistedLogEntry,
    SessionStateSnapshot, build_undo_payload,
};
pub use impact::{
    AdjacentIntrusion, ImpactPlan, LockImpact, LockImpactKind, RippleShift, compute_apply_impact,
    compute_manual_impact, detect_new_short_fragments_le_3f, detect_split_dependencies,
};
pub use lock::{LockEngine, LockEvalDecision, compute_signed_drift, ordered_codes};
pub use session::{AttemptLogEntry, Session};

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
