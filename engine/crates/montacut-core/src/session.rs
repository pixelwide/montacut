//! `Session` state machine integrating commands, impact analysis, lock enforcement,
//! bundle application, diff reporting, undo/redo history, and U04 persistence/replay hooks.

use crate::apply::{ApplySimOutcome, apply_bundles_on_clone};
use crate::command::{
    CommandOutcome, CoreError, KeyboardIntent, ManualCommand, PendingReason, PlaybackDirection,
    PointerIntent, PreviewSplitMode, PreviewSplitState, SessionViewIntent, SessionViewState,
    TransportAction, UndoRedoOutcome,
    empty_detail, make_diagnostic, normalize_keyboard, normalize_pointer,
};
use crate::diff::DiffEngine;
use crate::history::{
    CoreFourStates, FourStateHashes, HistoryFrame, IdempotentReceipt, PersistedEntryKind,
    PersistedLogEntry, SessionStateSnapshot, build_undo_payload, four_state_hashes,
    four_state_hashes_reusing,
};
use crate::impact::{ImpactPlan, compute_apply_impact, floor_to_frame, frames_t, to_frame};
use crate::manual::{ManualSimOutcome, execute_manual_on_clone};
use crate::relink::{
    MediaScanEntry, RelinkCandidate, RelinkError, RelinkHashPolicy, RelinkReport,
    VirtualMediaCatalog,
    relink_asset_with_policy as relink_project_asset_with_policy, scan_virtual_media_status,
};
use montacut_ir::canon::state_hash;
use montacut_ir::framemap::frame_map_hash;
use montacut_ir::model::{
    ActionKind, ApplyRequest, AssetStatus, BranchStatus, CandidateBranch, ConflictCode, Decision,
    DiagnosticEnvelope, EditIntent, Id, Project, RejectionEntry, RevisionRecord, SnapshotMeta,
    UndoPayload,
};
use montacut_ir::time::TimeRange;
use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet};

/// Separate non-hashed attempt log entry for rejected or review-pending attempts.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AttemptLogEntry {
    pub at_audit_seq: i64,
    pub at_rev: i64,
    pub pending_reason: Option<PendingReason>,
    pub diagnostics: Vec<DiagnosticEnvelope>,
}

/// Deterministic in-memory editing session.
#[derive(Debug, Clone)]
pub struct Session {
    project: Project,
    max_issued_rev: i64,
    view: SessionViewState,
    candidate_store: BTreeMap<Id, CandidateBranch>,
    undo_stack: Vec<HistoryFrame>,
    redo_stack: Vec<HistoryFrame>,
    revision_log: Vec<RevisionRecord>,
    applied_idempotency_keys: BTreeMap<String, IdempotentReceipt>,
    attempt_log: Vec<AttemptLogEntry>,
    /// Last committed four-state hashes keyed by (rev, audit_seq); not part of snapshots.
    hashes_cache: Option<(i64, i64, FourStateHashes)>,
}

impl Session {
    pub fn new(project: Project) -> Self {
        let max_issued_rev = project.current_rev;
        let view = SessionViewState::for_project(&project);
        Self {
            project,
            max_issued_rev,
            view,
            candidate_store: BTreeMap::new(),
            undo_stack: Vec::new(),
            redo_stack: Vec::new(),
            revision_log: Vec::new(),
            applied_idempotency_keys: BTreeMap::new(),
            attempt_log: Vec::new(),
            hashes_cache: None,
        }
    }

    /// Reconstructs a `Session` from persisted U04 snapshot state.
    pub fn from_persisted(
        project: Project,
        candidate_store: BTreeMap<Id, CandidateBranch>,
        undo_stack: Vec<HistoryFrame>,
        redo_stack: Vec<HistoryFrame>,
        revision_log: Vec<RevisionRecord>,
    ) -> Result<Self, CoreError> {
        let mut max_issued_rev = project.current_rev;
        for f in undo_stack.iter().chain(redo_stack.iter()) {
            max_issued_rev = max_issued_rev.max(f.rev);
        }
        for r in &revision_log {
            max_issued_rev = max_issued_rev.max(r.rev);
        }
        let view = SessionViewState::for_project(&project);
        Ok(Self {
            project,
            max_issued_rev,
            view,
            candidate_store,
            undo_stack,
            redo_stack,
            revision_log,
            applied_idempotency_keys: BTreeMap::new(),
            attempt_log: Vec::new(),
            hashes_cache: None,
        })
    }

    pub fn from_snapshot(snap: SessionStateSnapshot) -> Result<Self, CoreError> {
        let view = snap
            .view
            .unwrap_or_else(|| SessionViewState::for_project(&snap.project));
        Ok(Self {
            project: snap.project,
            max_issued_rev: snap.max_issued_rev,
            view,
            candidate_store: snap.candidate_store,
            undo_stack: snap.undo_stack,
            redo_stack: snap.redo_stack,
            revision_log: snap.revision_log,
            applied_idempotency_keys: snap.applied_idempotency_keys,
            attempt_log: Vec::new(),
            hashes_cache: None,
        })
    }

    pub fn project(&self) -> &Project {
        &self.project
    }

    /// Canonicalizes the sequence canvas to even pixels (4:2:0 encoder safe),
    /// matching the aspect popup's normalizeProjectResolution rounding.
    /// Returns true when the canvas changed. Does not touch rev/audit_seq.
    pub fn normalize_sequence_canvas_even(&mut self) -> bool {
        let seq = &mut self.project.timeline.sequence;
        let nw = if seq.width % 2 == 0 {
            seq.width
        } else {
            seq.width.saturating_add(1).min(16384)
        };
        let nh = if seq.height % 2 == 0 {
            seq.height
        } else {
            seq.height.saturating_add(1).min(16384)
        };
        if nw != seq.width || nh != seq.height {
            seq.width = nw;
            seq.height = nh;
            self.hashes_cache = None;
            true
        } else {
            false
        }
    }

    pub fn view_state(&self) -> &SessionViewState {
        &self.view
    }

    pub fn candidate_store(&self) -> &BTreeMap<Id, CandidateBranch> {
        &self.candidate_store
    }

    pub fn undo_stack(&self) -> &[HistoryFrame] {
        &self.undo_stack
    }

    pub fn redo_stack(&self) -> &[HistoryFrame] {
        &self.redo_stack
    }

    pub fn revision_log(&self) -> &[RevisionRecord] {
        &self.revision_log
    }

    pub fn attempt_log(&self) -> &[AttemptLogEntry] {
        &self.attempt_log
    }

    pub fn max_issued_rev(&self) -> i64 {
        self.max_issued_rev
    }

    pub fn state_hash(&self) -> Result<String, CoreError> {
        Ok(state_hash(&self.project)?)
    }

    pub fn frame_map_hash(&self) -> Result<String, CoreError> {
        Ok(frame_map_hash(&self.project)?)
    }

    pub fn four_state_hashes(&self) -> Result<FourStateHashes, CoreError> {
        four_state_hashes(&self.project)
    }

    /// Reuses the committed RevisionRecord's state/frame-map hashes when they
    /// belong to the current rev+audit_seq, avoiding duplicate full-project
    /// canonical hashing in store append and HTTP response paths.
    pub fn four_state_hashes_cached(&self) -> Result<FourStateHashes, CoreError> {
        if let Some((rev, audit, hashes)) = &self.hashes_cache
            && *rev == self.project.current_rev
            && *audit == self.project.audit_seq
        {
            return Ok(hashes.clone());
        }
        let known = self.revision_log.last().filter(|r| {
            r.rev == self.project.current_rev && r.audit_seq == self.project.audit_seq
        });
        four_state_hashes_reusing(
            &self.project,
            known.map(|r| r.state_hash.as_str()),
            known.map(|r| r.frame_map_hash.as_str()),
        )
    }

    /// Scans `ActiveValid` assets against `catalog` and updates `AssetStatus`
    /// (`Offline` / `HashMismatch` / `Online`) in `project` and history frames
    /// without changing `pool_status`, hashes, locks, or `rev`/`audit_seq`.
    pub fn sync_virtual_media_status(
        &mut self,
        catalog: &VirtualMediaCatalog,
    ) -> Result<Vec<MediaScanEntry>, CoreError> {
        let report = scan_virtual_media_status(&mut self.project, catalog)?;
        for entry in &report {
            self.propagate_asset_runtime_binding(&entry.asset_id, None, None, None, entry.new_status);
        }
        Ok(report)
    }

    /// Validates and applies a virtual/real media relink to `asset_id`,
    /// preserving `LockTable`, `CPS`, `state_hash`, `frame_map_hash`, and `pool_status`.
    pub fn relink_asset(
        &mut self,
        asset_id: &str,
        candidate: &RelinkCandidate,
    ) -> Result<RelinkReport, RelinkError> {
        self.relink_asset_with_policy(asset_id, candidate, RelinkHashPolicy::Verify)
    }

    /// Explicit relink with hash policy (`AcceptMismatchAndUpdate` refreshes the
    /// project JSON content hash to the actual file hash).
    pub fn relink_asset_with_policy(
        &mut self,
        asset_id: &str,
        candidate: &RelinkCandidate,
        policy: RelinkHashPolicy,
    ) -> Result<RelinkReport, RelinkError> {
        let report = relink_project_asset_with_policy(&mut self.project, asset_id, candidate, policy)?;
        self.propagate_asset_runtime_binding(
            asset_id,
            Some(&report.new_rel_path),
            if report.hash_updated {
                Some(&report.new_content_sha256)
            } else {
                None
            },
            if report.timebase_updated {
                Some(report.new_stream_timebase)
            } else {
                None
            },
            AssetStatus::Online,
        );
        Ok(report)
    }

    fn propagate_asset_runtime_binding(
        &mut self,
        asset_id: &str,
        new_rel_path: Option<&str>,
        new_content_sha256: Option<&str>,
        new_stream_timebase: Option<u32>,
        status: AssetStatus,
    ) {
        for frame in self.undo_stack.iter_mut().chain(self.redo_stack.iter_mut()) {
            for asset in frame
                .before
                .assets
                .iter_mut()
                .chain(frame.after.assets.iter_mut())
            {
                if asset.asset_id == asset_id {
                    if let Some(p) = new_rel_path {
                        asset.rel_path = p.to_string();
                    }
                    if let Some(sha) = new_content_sha256 {
                        asset.content_sha256 = sha.to_string();
                    }
                    if let Some(tb) = new_stream_timebase {
                        asset.stream_timebase = tb;
                    }
                    asset.status = status;
                }
            }
        }
    }

    pub fn export_snapshot_meta(&self) -> Result<SnapshotMeta, CoreError> {
        Ok(SnapshotMeta {
            snapshot_audit_seq: self.project.audit_seq,
            snapshot_rev: self.project.current_rev,
            active_branch_id: self.project.active_branch_id.clone(),
            state_hash: self.state_hash()?,
            frame_map_hash: self.frame_map_hash()?,
        })
    }

    pub fn export_snapshot(&self) -> SessionStateSnapshot {
        SessionStateSnapshot {
            project: self.project.clone(),
            max_issued_rev: self.max_issued_rev,
            candidate_store: self.candidate_store.clone(),
            undo_stack: self.undo_stack.clone(),
            redo_stack: self.redo_stack.clone(),
            revision_log: self.revision_log.clone(),
            applied_idempotency_keys: self.applied_idempotency_keys.clone(),
            view: Some(self.view.clone()),
        }
    }

    pub fn register_branch(&mut self, branch: CandidateBranch) {
        self.candidate_store
            .insert(branch.branch_id.clone(), branch);
    }

    /// Non-revising preview branch pointer update (`state_hash` & `current_rev` unchanged).
    pub fn select_preview_branch(&mut self, branch_id: Option<Id>) {
        self.view.preview_branch_id = branch_id;
    }

    /// Non-revising preview-compare split update (preview-only: no hash/rev/audit impact).
    pub fn set_preview_split(&mut self, split: PreviewSplitState) {
        self.view.preview_split = PreviewSplitState::normalized(split.mode, split.ratio);
    }

    /// Sets the preview-compare split mode, keeping the clamped default ratio.
    pub fn set_preview_split_mode(&mut self, mode: PreviewSplitMode) {
        self.view.preview_split = PreviewSplitState::normalized(
            mode,
            self.view.preview_split.ratio,
        );
    }

    /// Applies a split recipe string (`"left_right:0.35"`, `"tb"`, `"off"`).
    pub fn apply_preview_split_recipe(&mut self, recipe: &str) {
        self.view.preview_split = PreviewSplitState::from_recipe(recipe);
    }

    /// Current preview-compare split state (preview-only, never hashed).
    pub fn preview_split(&self) -> PreviewSplitState {
        self.view.preview_split
    }

    /// Non-revising draft bundle decision update in `CandidateStore` (`state_hash` & `current_rev` unchanged).
    pub fn set_bundle_decision(
        &mut self,
        branch_id: &str,
        bundle_id: &str,
        decision: Decision,
    ) -> Result<(), CoreError> {
        let branch = self
            .candidate_store
            .get_mut(branch_id)
            .ok_or_else(|| CoreError::UnknownReference(format!("branch {branch_id}")))?;
        let bundle = branch
            .bundles
            .iter_mut()
            .find(|b| b.bundle_id == bundle_id)
            .ok_or_else(|| CoreError::UnknownReference(format!("bundle {bundle_id}")))?;
        bundle.decision = decision;
        Ok(())
    }

    /// Applies session-only view/navigation intent without modifying 6-state or rev/audit_seq.
    pub fn apply_view_intent(&mut self, intent: SessionViewIntent) -> Result<(), CoreError> {
        let fps = self.project.timeline.sequence.fps;
        let dur = self.project.timeline.sequence.target_duration;
        let dur_frames = to_frame(&dur, fps)?;
        match intent {
            SessionViewIntent::SetInPoint(opt) => {
                if let Some(t) = opt {
                    let f = to_frame(&t, fps)?;
                    if f < 0 || f > dur_frames {
                        return Err(CoreError::InvalidOperation(
                            "in_point outside sequence".into(),
                        ));
                    }
                    if let Some(out) = self.view.out_point
                        && t.cmp_time(&out)? != Ordering::Less
                    {
                        return Err(CoreError::InvalidOperation(
                            "in_point must precede exclusive out_point".into(),
                        ));
                    }
                }
                self.view.in_point = opt;
                self.view.range_selection = match (self.view.in_point, self.view.out_point) {
                    (Some(start), Some(end)) => Some(TimeRange { start, end }),
                    _ => None,
                };
            }
            SessionViewIntent::SetOutPoint(opt) => {
                if let Some(t) = opt {
                    let f = to_frame(&t, fps)?;
                    if f <= 0 || f > dur_frames {
                        return Err(CoreError::InvalidOperation(
                            "out_point outside (0, target_duration]".into(),
                        ));
                    }
                    if let Some(in_pt) = self.view.in_point
                        && in_pt.cmp_time(&t)? != Ordering::Less
                    {
                        return Err(CoreError::InvalidOperation(
                            "exclusive out_point must follow in_point".into(),
                        ));
                    }
                }
                self.view.out_point = opt;
                self.view.range_selection = match (self.view.in_point, self.view.out_point) {
                    (Some(start), Some(end)) => Some(TimeRange { start, end }),
                    _ => None,
                };
            }
            SessionViewIntent::SetRange(opt) => match opt {
                Some(range) => {
                    let sf = to_frame(&range.start, fps)?;
                    let ef = to_frame(&range.end, fps)?;
                    if sf < 0 || ef > dur_frames || ef <= sf {
                        return Err(CoreError::InvalidOperation(
                            "range selection outside sequence or empty".into(),
                        ));
                    }
                    self.view.in_point = Some(range.start);
                    self.view.out_point = Some(range.end);
                    self.view.range_selection = Some(range);
                }
                None => {
                    self.view.in_point = None;
                    self.view.out_point = None;
                    self.view.range_selection = None;
                }
            },
            SessionViewIntent::Transport(action) => match action {
                TransportAction::JReverse => {
                    self.view.playback_direction = PlaybackDirection::Reverse;
                }
                TransportAction::KStop => {
                    self.view.playback_direction = PlaybackDirection::Stop;
                }
                TransportAction::LForward => {
                    self.view.playback_direction = PlaybackDirection::Forward;
                }
                TransportAction::StepFrames(delta) => {
                    let cur = to_frame(&self.view.playhead, fps)?;
                    let next = (cur + delta).clamp(0, dur_frames);
                    self.view.playhead = frames_t(next, fps);
                }
                TransportAction::PrevCut => {
                    let cur = to_frame(&self.view.playhead, fps)?;
                    let cuts = self.collect_cut_frames()?;
                    let prev = cuts.into_iter().rev().find(|&f| f < cur).unwrap_or(0);
                    self.view.playhead = frames_t(prev, fps);
                }
                TransportAction::NextCut => {
                    let cur = to_frame(&self.view.playhead, fps)?;
                    let cuts = self.collect_cut_frames()?;
                    let next = cuts.into_iter().find(|&f| f > cur).unwrap_or(dur_frames);
                    self.view.playhead = frames_t(next, fps);
                }
            },
            SessionViewIntent::SelectClips(ids) => {
                self.view.selected_clip_ids = ids;
            }
            SessionViewIntent::SelectTrack(tid) => {
                self.view.selected_track_id = tid;
            }
            SessionViewIntent::ToggleSnap(enabled) => {
                self.view.snap_enabled = enabled;
            }
            SessionViewIntent::SetSnapTolerance(tol) => {
                self.view.snap_tolerance_frames = tol;
            }
            SessionViewIntent::UpdateDragPreview(dp) => {
                self.view.drag_preview = Some(dp);
            }
            SessionViewIntent::CancelDraft => {
                self.view.drag_preview = None;
            }
            SessionViewIntent::SelectPreviewBranch(b) => {
                self.view.preview_branch_id = b;
            }
            SessionViewIntent::SetTimelineFocus(f) => {
                self.view.timeline_focus = f;
            }
            SessionViewIntent::SetPreviewSplit(split) => {
                self.view.preview_split = PreviewSplitState::normalized(split.mode, split.ratio);
            }
        }
        Ok(())
    }

    fn collect_cut_frames(&self) -> Result<Vec<i64>, CoreError> {
        let fps = self.project.timeline.sequence.fps;
        let mut set = BTreeSet::new();
        set.insert(0);
        set.insert(to_frame(
            &self.project.timeline.sequence.target_duration,
            fps,
        )?);
        for c in &self.project.timeline.clips {
            if self
                .view
                .selected_track_id
                .as_ref()
                .is_none_or(|tid| *tid == c.track_id)
            {
                set.insert(floor_to_frame(&c.tl_range.start, fps)?);
                set.insert(floor_to_frame(&c.tl_range.end, fps)?);
            }
        }
        Ok(set.into_iter().collect())
    }

    /// Read-only `ImpactPlan` preview for a manual command.
    pub fn preview_manual_impact(&self, cmd: &ManualCommand) -> Result<ImpactPlan, CoreError> {
        let new_rev = self.max_issued_rev + 1;
        match execute_manual_on_clone(&self.project, cmd, new_rev)? {
            ManualSimOutcome::Ready { impact_plan, .. }
            | ManualSimOutcome::Pending { impact_plan, .. }
            | ManualSimOutcome::Rejected { impact_plan, .. } => Ok(impact_plan),
        }
    }

    /// Read-only `ImpactPlan` preview for selecting `selected_bundle_ids` in `branch`.
    pub fn preview_apply_impact(
        &self,
        branch: &CandidateBranch,
        selected_bundle_ids: &[Id],
    ) -> Result<ImpactPlan, CoreError> {
        let selected: Vec<_> = branch
            .bundles
            .iter()
            .filter(|b| selected_bundle_ids.contains(&b.bundle_id))
            .collect();
        compute_apply_impact(&self.project, branch, &selected, None)
    }

    /// Single canonical execution pipeline for keyboard intents.
    pub fn execute_keyboard(
        &mut self,
        intent: KeyboardIntent,
    ) -> Result<CommandOutcome, CoreError> {
        match normalize_keyboard(&self.project, &self.view, intent) {
            Ok(cmd) => self.execute_manual(cmd),
            Err(diag) => {
                let impact_plan = ImpactPlan::empty(&self.project)?;
                self.attempt_log.push(AttemptLogEntry {
                    at_audit_seq: self.project.audit_seq,
                    at_rev: self.project.current_rev,
                    pending_reason: None,
                    diagnostics: vec![diag.clone()],
                });
                Ok(CommandOutcome::Rejected {
                    impact_plan,
                    diagnostics: vec![diag],
                })
            }
        }
    }

    /// Single canonical execution pipeline for pointer intents.
    pub fn execute_pointer(&mut self, intent: PointerIntent) -> Result<CommandOutcome, CoreError> {
        match normalize_pointer(&self.project, &self.view, intent) {
            Ok(cmd) => {
                self.view.drag_preview = None;
                self.execute_manual(cmd)
            }
            Err(diag) => {
                self.view.drag_preview = None;
                let impact_plan = ImpactPlan::empty(&self.project)?;
                self.attempt_log.push(AttemptLogEntry {
                    at_audit_seq: self.project.audit_seq,
                    at_rev: self.project.current_rev,
                    pending_reason: None,
                    diagnostics: vec![diag.clone()],
                });
                Ok(CommandOutcome::Rejected {
                    impact_plan,
                    diagnostics: vec![diag],
                })
            }
        }
    }

    /// Executes a canonical `ManualCommand` atomically.
    pub fn execute_manual(&mut self, cmd: ManualCommand) -> Result<CommandOutcome, CoreError> {
        let new_rev = self.max_issued_rev + 1;
        match execute_manual_on_clone(&self.project, &cmd, new_rev)? {
            ManualSimOutcome::Rejected {
                impact_plan,
                diagnostics,
            } => {
                self.attempt_log.push(AttemptLogEntry {
                    at_audit_seq: self.project.audit_seq,
                    at_rev: self.project.current_rev,
                    pending_reason: None,
                    diagnostics: diagnostics.clone(),
                });
                Ok(CommandOutcome::Rejected {
                    impact_plan,
                    diagnostics,
                })
            }
            ManualSimOutcome::Pending {
                reason,
                impact_plan,
                diagnostics,
                pending_anchors,
                pending_flash_ranges,
            } => {
                self.attempt_log.push(AttemptLogEntry {
                    at_audit_seq: self.project.audit_seq,
                    at_rev: self.project.current_rev,
                    pending_reason: Some(reason),
                    diagnostics: diagnostics.clone(),
                });
                Ok(CommandOutcome::ReviewPending {
                    reason,
                    impact_plan,
                    diagnostics,
                    pending_anchors,
                    pending_flash_ranges,
                })
            }
            ManualSimOutcome::Ready {
                mut after,
                impact_plan,
                warnings,
                directly_edited_lock_ids,
                allowed_ranges,
            } => {
                let prev_rev = self.project.current_rev;
                let prev_active = self.project.active_branch_id.clone();
                let new_audit = self.project.audit_seq + 1;
                after.current_rev = new_rev;
                after.audit_seq = new_audit;

                let diff_report = DiffEngine::diff(
                    &self.project,
                    &after,
                    &allowed_ranges,
                    &directly_edited_lock_ids,
                )
                .map_err(|e| CoreError::InvalidOperation(e.to_string()))?;

                let undo_payload = build_undo_payload(&self.project, &after)?;
                let hashes = four_state_hashes(&after)?;
                let st_hash = hashes.state_hash.clone();
                let fm_hash = hashes.frame_map_hash.clone();

                let record = RevisionRecord {
                    audit_seq: new_audit,
                    rev: new_rev,
                    parent_rev: prev_rev,
                    restored_target_rev: None,
                    action_kind: ActionKind::HumanManualEdit,
                    source_branch_id: None,
                    applied_bundle_ids: Vec::new(),
                    directly_edited_lock_ids,
                    undo_payload,
                    prev_active_branch_id: prev_active,
                    state_hash: st_hash,
                    frame_map_hash: fm_hash,
                    attempt_id: None,
                };

                let frame = HistoryFrame {
                    rev: new_rev,
                    parent_rev: prev_rev,
                    before: CoreFourStates::capture(&self.project),
                    after: CoreFourStates::capture(&after),
                    revision_record: record.clone(),
                    source_branch_id: None,
                    applied_branch_status: None,
                };

                self.project = after;
                self.max_issued_rev = new_rev;
                self.undo_stack.push(frame);
                self.redo_stack.clear();
                self.revision_log.push(record.clone());
                self.hashes_cache = Some((new_rev, new_audit, hashes));

                Ok(CommandOutcome::Committed {
                    rev: new_rev,
                    audit_seq: new_audit,
                    impact_plan,
                    diff_report,
                    revision_record: record,
                    warnings,
                })
            }
        }
    }

    /// Executes multiple manual commands as one atomic revision/undo step.
    /// Every command is simulated on a clone first; if any is rejected or
    /// pending, the session is left untouched.
    pub fn execute_manual_batch(
        &mut self,
        cmds: Vec<ManualCommand>,
    ) -> Result<CommandOutcome, CoreError> {
        if cmds.is_empty() {
            let impact_plan = ImpactPlan::empty(&self.project)?;
            return Ok(CommandOutcome::Rejected {
                impact_plan,
                diagnostics: Vec::new(),
            });
        }
        let new_rev = self.max_issued_rev + 1;
        let mut working = self.project.clone();
        let mut last_impact: Option<ImpactPlan> = None;
        let mut warnings: Vec<DiagnosticEnvelope> = Vec::new();
        let mut directly_edited_lock_ids: Vec<Id> = Vec::new();
        let mut allowed_ranges: Vec<TimeRange> = Vec::new();
        for cmd in &cmds {
            match execute_manual_on_clone(&working, cmd, new_rev)? {
                ManualSimOutcome::Rejected {
                    impact_plan,
                    diagnostics,
                } => {
                    self.attempt_log.push(AttemptLogEntry {
                        at_audit_seq: self.project.audit_seq,
                        at_rev: self.project.current_rev,
                        pending_reason: None,
                        diagnostics: diagnostics.clone(),
                    });
                    return Ok(CommandOutcome::Rejected {
                        impact_plan,
                        diagnostics,
                    });
                }
                ManualSimOutcome::Pending {
                    reason,
                    impact_plan,
                    diagnostics,
                    pending_anchors,
                    pending_flash_ranges,
                } => {
                    self.attempt_log.push(AttemptLogEntry {
                        at_audit_seq: self.project.audit_seq,
                        at_rev: self.project.current_rev,
                        pending_reason: Some(reason),
                        diagnostics: diagnostics.clone(),
                    });
                    return Ok(CommandOutcome::ReviewPending {
                        reason,
                        impact_plan,
                        diagnostics,
                        pending_anchors,
                        pending_flash_ranges,
                    });
                }
                ManualSimOutcome::Ready {
                    after,
                    impact_plan,
                    warnings: cmd_warnings,
                    directly_edited_lock_ids: cmd_locks,
                    allowed_ranges: cmd_ranges,
                } => {
                    working = after;
                    last_impact = Some(impact_plan);
                    warnings.extend(cmd_warnings);
                    directly_edited_lock_ids.extend(cmd_locks);
                    allowed_ranges.extend(cmd_ranges);
                }
            }
        }
        directly_edited_lock_ids.sort();
        directly_edited_lock_ids.dedup();
        let prev_rev = self.project.current_rev;
        let prev_active = self.project.active_branch_id.clone();
        let new_audit = self.project.audit_seq + 1;
        working.current_rev = new_rev;
        working.audit_seq = new_audit;

        let diff_report = DiffEngine::diff(
            &self.project,
            &working,
            &allowed_ranges,
            &directly_edited_lock_ids,
        )
        .map_err(|e| CoreError::InvalidOperation(e.to_string()))?;

        let undo_payload = build_undo_payload(&self.project, &working)?;
        let hashes = four_state_hashes(&working)?;
        let st_hash = hashes.state_hash.clone();
        let fm_hash = hashes.frame_map_hash.clone();

        let record = RevisionRecord {
            audit_seq: new_audit,
            rev: new_rev,
            parent_rev: prev_rev,
            restored_target_rev: None,
            action_kind: ActionKind::HumanManualEdit,
            source_branch_id: None,
            applied_bundle_ids: Vec::new(),
            directly_edited_lock_ids: directly_edited_lock_ids.clone(),
            undo_payload,
            prev_active_branch_id: prev_active,
            state_hash: st_hash,
            frame_map_hash: fm_hash,
            attempt_id: None,
        };

        let frame = HistoryFrame {
            rev: new_rev,
            parent_rev: prev_rev,
            before: CoreFourStates::capture(&self.project),
            after: CoreFourStates::capture(&working),
            revision_record: record.clone(),
            source_branch_id: None,
            applied_branch_status: None,
        };

        self.project = working;
        self.max_issued_rev = new_rev;
        self.undo_stack.push(frame);
        self.redo_stack.clear();
        self.revision_log.push(record.clone());
        self.hashes_cache = Some((new_rev, new_audit, hashes));

        Ok(CommandOutcome::Committed {
            rev: new_rev,
            audit_seq: new_audit,
            impact_plan: last_impact.unwrap_or(ImpactPlan::empty(&self.project)?),
            diff_report,
            revision_record: record,
            warnings,
        })
    }

    /// Validates and atomically applies selected `ReviewBundle`s from `branch`.
    pub fn apply_bundles(
        &mut self,
        intent: &EditIntent,
        branch: &CandidateBranch,
        request: &ApplyRequest,
    ) -> Result<CommandOutcome, CoreError> {
        // Idempotency check (Astra §4 & Neon §3.4.1)
        if let Some(receipt) = self.applied_idempotency_keys.get(&request.idempotency_key) {
            if receipt.payload_hash == request.payload_hash {
                return Ok(receipt.outcome.clone());
            } else {
                let impact_plan = ImpactPlan::empty(&self.project)?;
                let mut d = empty_detail();
                d.suggested_resolutions = vec!["IDEMPOTENCY_KEY_PAYLOAD_MISMATCH".into()];
                let diag = make_diagnostic(ConflictCode::StaleRevision, vec![], None, d);
                self.attempt_log.push(AttemptLogEntry {
                    at_audit_seq: self.project.audit_seq,
                    at_rev: self.project.current_rev,
                    pending_reason: None,
                    diagnostics: vec![diag.clone()],
                });
                return Ok(CommandOutcome::Rejected {
                    impact_plan,
                    diagnostics: vec![diag],
                });
            }
        }

        let new_rev = self.max_issued_rev + 1;
        match apply_bundles_on_clone(&self.project, intent, branch, request, new_rev)? {
            ApplySimOutcome::Rejected {
                impact_plan,
                diagnostics,
            } => {
                self.attempt_log.push(AttemptLogEntry {
                    at_audit_seq: self.project.audit_seq,
                    at_rev: self.project.current_rev,
                    pending_reason: None,
                    diagnostics: diagnostics.clone(),
                });
                Ok(CommandOutcome::Rejected {
                    impact_plan,
                    diagnostics,
                })
            }
            ApplySimOutcome::Pending {
                reason,
                impact_plan,
                diagnostics,
                pending_anchors,
                pending_flash_ranges,
            } => {
                self.attempt_log.push(AttemptLogEntry {
                    at_audit_seq: self.project.audit_seq,
                    at_rev: self.project.current_rev,
                    pending_reason: Some(reason),
                    diagnostics: diagnostics.clone(),
                });
                Ok(CommandOutcome::ReviewPending {
                    reason,
                    impact_plan,
                    diagnostics,
                    pending_anchors,
                    pending_flash_ranges,
                })
            }
            ApplySimOutcome::Ready {
                mut after,
                impact_plan,
                warnings,
                allowed_ranges,
                confirmed_flash_ranges,
                applied_bundle_ids,
                rejected_bundle_ids,
            } => {
                let prev_rev = self.project.current_rev;
                let prev_active = self.project.active_branch_id.clone();
                let new_audit = self.project.audit_seq + 1;
                after.current_rev = new_rev;
                after.audit_seq = new_audit;

                let diff_report = DiffEngine::diff_with_confirmations(
                    &self.project,
                    &after,
                    &allowed_ranges,
                    &[],
                    &confirmed_flash_ranges,
                )
                .map_err(|e| CoreError::InvalidOperation(e.to_string()))?;

                let undo_payload = build_undo_payload(&self.project, &after)?;
                let hashes = four_state_hashes(&after)?;
                let st_hash = hashes.state_hash.clone();
                let fm_hash = hashes.frame_map_hash.clone();

                let record = RevisionRecord {
                    audit_seq: new_audit,
                    rev: new_rev,
                    parent_rev: prev_rev,
                    restored_target_rev: None,
                    action_kind: ActionKind::ApplyBundles,
                    source_branch_id: Some(branch.branch_id.clone()),
                    applied_bundle_ids: applied_bundle_ids.clone(),
                    directly_edited_lock_ids: Vec::new(),
                    undo_payload,
                    prev_active_branch_id: prev_active,
                    state_hash: st_hash,
                    frame_map_hash: fm_hash,
                    attempt_id: Some(request.request_id.clone()),
                };

                // Update CandidateStore without deleting existing branches or rejection_log
                let mut stored_branch = self
                    .candidate_store
                    .get(&branch.branch_id)
                    .cloned()
                    .unwrap_or_else(|| branch.clone());
                let applied_status = if rejected_bundle_ids.is_empty() {
                    BranchStatus::Applied
                } else {
                    BranchStatus::PartiallyApplied
                };
                stored_branch.status = applied_status;
                stored_branch.available_for_redo = false;
                for r_bid in &rejected_bundle_ids {
                    if !stored_branch
                        .rejection_log
                        .iter()
                        .any(|re| re.bundle_id == *r_bid)
                    {
                        stored_branch.rejection_log.push(RejectionEntry {
                            bundle_id: r_bid.clone(),
                            rejected_at_rev: new_rev,
                            reason: "unselected_on_apply".into(),
                        });
                    }
                }
                self.candidate_store
                    .insert(stored_branch.branch_id.clone(), stored_branch);

                let frame = HistoryFrame {
                    rev: new_rev,
                    parent_rev: prev_rev,
                    before: CoreFourStates::capture(&self.project),
                    after: CoreFourStates::capture(&after),
                    revision_record: record.clone(),
                    source_branch_id: Some(branch.branch_id.clone()),
                    applied_branch_status: Some(applied_status),
                };

                let outcome = CommandOutcome::Committed {
                    rev: new_rev,
                    audit_seq: new_audit,
                    impact_plan,
                    diff_report,
                    revision_record: record.clone(),
                    warnings,
                };

                self.applied_idempotency_keys.insert(
                    request.idempotency_key.clone(),
                    IdempotentReceipt {
                        idempotency_key: request.idempotency_key.clone(),
                        payload_hash: request.payload_hash.clone(),
                        outcome: outcome.clone(),
                    },
                );

                self.project = after;
                self.max_issued_rev = new_rev;
                self.undo_stack.push(frame);
                self.redo_stack.clear();
                self.revision_log.push(record);
                self.hashes_cache = Some((new_rev, new_audit, hashes));

                Ok(outcome)
            }
        }
    }

    /// Single atomic Undo: pops `undo_stack`, restores all 4 core states (`prev_active_branch_id`
    /// included), preserves `CandidateStore`/`rejection_log` (`available_for_redo = true`),
    /// monotonically advances `audit_seq`, and pushes frame to `redo_stack`.
    pub fn undo(&mut self) -> Result<Option<UndoRedoOutcome>, CoreError> {
        let Some(frame) = self.undo_stack.pop() else {
            return Ok(None);
        };
        frame.before.restore_into(&mut self.project);
        // Ensure active_branch_id matches captured prev_active_branch_id
        self.project.active_branch_id = frame.revision_record.prev_active_branch_id.clone();
        self.project.current_rev = frame.parent_rev;
        self.project.audit_seq += 1;

        if let Some(bid) = &frame.source_branch_id
            && let Some(br) = self.candidate_store.get_mut(bid)
        {
            br.status = BranchStatus::AvailableForRedo;
            br.available_for_redo = true;
        }

        let hashes = four_state_hashes(&self.project)?;
        let st_hash = hashes.state_hash.clone();
        let fm_hash = hashes.frame_map_hash.clone();
        let record = RevisionRecord {
            audit_seq: self.project.audit_seq,
            rev: frame.parent_rev,
            parent_rev: frame.rev,
            restored_target_rev: Some(frame.parent_rev),
            action_kind: ActionKind::Undo,
            source_branch_id: frame.source_branch_id.clone(),
            applied_bundle_ids: Vec::new(),
            directly_edited_lock_ids: Vec::new(),
            undo_payload: UndoPayload {
                prev_timeline_delta: Vec::new(),
                prev_lock_table_delta: Vec::new(),
                prev_cumulative_protected_delta: Vec::new(),
            },
            prev_active_branch_id: frame.after.active_branch_id.clone(),
            state_hash: st_hash.clone(),
            frame_map_hash: fm_hash.clone(),
            attempt_id: None,
        };

        self.revision_log.push(record.clone());
        self.hashes_cache = Some((self.project.current_rev, self.project.audit_seq, hashes));
        let out = UndoRedoOutcome {
            rev: self.project.current_rev,
            audit_seq: self.project.audit_seq,
            restored_target_rev: frame.parent_rev,
            active_branch_id: self.project.active_branch_id.clone(),
            state_hash: st_hash,
            frame_map_hash: fm_hash,
            revision_record: record,
        };
        self.redo_stack.push(frame);
        Ok(Some(out))
    }

    /// Single atomic Redo: pops `redo_stack`, restores `after` 4 core states byte-identically,
    /// restores branch status, monotonically advances `audit_seq`, and pushes frame to `undo_stack`.
    pub fn redo(&mut self) -> Result<Option<UndoRedoOutcome>, CoreError> {
        let Some(frame) = self.redo_stack.pop() else {
            return Ok(None);
        };
        frame.after.restore_into(&mut self.project);
        self.project.current_rev = frame.rev;
        self.project.audit_seq += 1;

        if let Some(bid) = &frame.source_branch_id
            && let Some(br) = self.candidate_store.get_mut(bid)
        {
            br.status = frame
                .applied_branch_status
                .unwrap_or(BranchStatus::PartiallyApplied);
            br.available_for_redo = false;
        }

        let hashes = four_state_hashes(&self.project)?;
        let st_hash = hashes.state_hash.clone();
        let fm_hash = hashes.frame_map_hash.clone();
        let record = RevisionRecord {
            audit_seq: self.project.audit_seq,
            rev: frame.rev,
            parent_rev: frame.parent_rev,
            restored_target_rev: Some(frame.rev),
            action_kind: ActionKind::Redo,
            source_branch_id: frame.source_branch_id.clone(),
            applied_bundle_ids: frame.revision_record.applied_bundle_ids.clone(),
            directly_edited_lock_ids: frame.revision_record.directly_edited_lock_ids.clone(),
            undo_payload: frame.revision_record.undo_payload.clone(),
            prev_active_branch_id: frame.revision_record.prev_active_branch_id.clone(),
            state_hash: st_hash.clone(),
            frame_map_hash: fm_hash.clone(),
            attempt_id: None,
        };

        self.revision_log.push(record.clone());
        self.hashes_cache = Some((self.project.current_rev, self.project.audit_seq, hashes));
        let out = UndoRedoOutcome {
            rev: self.project.current_rev,
            audit_seq: self.project.audit_seq,
            restored_target_rev: frame.rev,
            active_branch_id: self.project.active_branch_id.clone(),
            state_hash: st_hash,
            frame_map_hash: fm_hash,
            revision_record: record,
        };
        self.undo_stack.push(frame);
        Ok(Some(out))
    }

    /// Replays a U04 persisted log entry with strict `audit_seq` continuity verification.
    /// Revising entries (`Manual`/`Apply`/`Undo`/`Redo`) with `entry.audit_seq <= self.project.audit_seq`
    /// are skipped idempotently; gaps (`entry.audit_seq != self.project.audit_seq + 1`) fail closed.
    pub fn replay_log_entry(&mut self, entry: &PersistedLogEntry) -> Result<(), CoreError> {
        match &entry.kind {
            PersistedEntryKind::RegisterBranch(branch) => {
                if entry.audit_seq < self.project.audit_seq {
                    return Ok(());
                }
                if entry.audit_seq != self.project.audit_seq {
                    return Err(CoreError::InvalidOperation(format!(
                        "replay RegisterBranch audit_seq continuity violation: expected {}, got {}",
                        self.project.audit_seq, entry.audit_seq
                    )));
                }
                self.register_branch(branch.clone());
                Ok(())
            }
            PersistedEntryKind::RelinkAsset {
                asset_id,
                new_rel_path,
                content_sha256,
                verified_duration,
                hash_updated,
                stream_timebase,
                timebase_updated,
            } => {
                if entry.audit_seq < self.project.audit_seq {
                    return Ok(());
                }
                if entry.audit_seq != self.project.audit_seq {
                    return Err(CoreError::InvalidOperation(format!(
                        "replay RelinkAsset audit_seq continuity violation: expected {}, got {}",
                        self.project.audit_seq, entry.audit_seq
                    )));
                }
                let (media_kind, current_stream_timebase) = self
                    .project
                    .assets
                    .iter()
                    .find(|a| a.asset_id == *asset_id)
                    .map(|a| (a.media_kind, a.stream_timebase))
                    .ok_or_else(|| CoreError::UnknownReference(format!("asset {asset_id}")))?;
                let candidate = RelinkCandidate {
                    new_rel_path: new_rel_path.clone(),
                    actual_sha256: content_sha256.clone(),
                    media_kind,
                    stream_timebase: stream_timebase.unwrap_or(current_stream_timebase),
                    duration: *verified_duration,
                };
                let policy = if *hash_updated || *timebase_updated {
                    RelinkHashPolicy::AcceptMismatchAndUpdate
                } else {
                    RelinkHashPolicy::Verify
                };
                self.relink_asset_with_policy(asset_id, &candidate, policy)
                    .map_err(|e| CoreError::InvalidOperation(e.to_string()))?;
                Ok(())
            }
            PersistedEntryKind::Manual(cmd) => {
                if entry.audit_seq <= self.project.audit_seq {
                    return Ok(());
                }
                if entry.audit_seq != self.project.audit_seq + 1 {
                    return Err(CoreError::InvalidOperation(format!(
                        "replay audit_seq continuity violation: expected {}, got {}",
                        self.project.audit_seq + 1,
                        entry.audit_seq
                    )));
                }
                match self.execute_manual(cmd.clone())? {
                    CommandOutcome::Committed { .. } => Ok(()),
                    other => Err(CoreError::InvalidOperation(format!(
                        "replay manual entry audit_seq {} did not commit: {:?}",
                        entry.audit_seq, other
                    ))),
                }
            }
            PersistedEntryKind::ManualBatch(cmds) => {
                if entry.audit_seq <= self.project.audit_seq {
                    return Ok(());
                }
                if entry.audit_seq != self.project.audit_seq + 1 {
                    return Err(CoreError::InvalidOperation(format!(
                        "replay audit_seq continuity violation: expected {}, got {}",
                        self.project.audit_seq + 1,
                        entry.audit_seq
                    )));
                }
                match self.execute_manual_batch(cmds.clone())? {
                    CommandOutcome::Committed { .. } => Ok(()),
                    other => Err(CoreError::InvalidOperation(format!(
                        "replay manual batch entry audit_seq {} did not commit: {:?}",
                        entry.audit_seq, other
                    ))),
                }
            }
            PersistedEntryKind::Apply {
                intent,
                branch,
                request,
            } => {
                if entry.audit_seq <= self.project.audit_seq {
                    return Ok(());
                }
                if entry.audit_seq != self.project.audit_seq + 1 {
                    return Err(CoreError::InvalidOperation(format!(
                        "replay audit_seq continuity violation: expected {}, got {}",
                        self.project.audit_seq + 1,
                        entry.audit_seq
                    )));
                }
                match self.apply_bundles(intent, branch, request)? {
                    CommandOutcome::Committed { .. } => Ok(()),
                    other => Err(CoreError::InvalidOperation(format!(
                        "replay apply entry audit_seq {} did not commit: {:?}",
                        entry.audit_seq, other
                    ))),
                }
            }
            PersistedEntryKind::Undo => {
                if entry.audit_seq <= self.project.audit_seq {
                    return Ok(());
                }
                if entry.audit_seq != self.project.audit_seq + 1 {
                    return Err(CoreError::InvalidOperation(format!(
                        "replay audit_seq continuity violation: expected {}, got {}",
                        self.project.audit_seq + 1,
                        entry.audit_seq
                    )));
                }
                self.undo()?.ok_or_else(|| {
                    CoreError::InvalidOperation(format!(
                        "replay undo at audit_seq {} had empty undo stack",
                        entry.audit_seq
                    ))
                })?;
                Ok(())
            }
            PersistedEntryKind::Redo => {
                if entry.audit_seq <= self.project.audit_seq {
                    return Ok(());
                }
                if entry.audit_seq != self.project.audit_seq + 1 {
                    return Err(CoreError::InvalidOperation(format!(
                        "replay audit_seq continuity violation: expected {}, got {}",
                        self.project.audit_seq + 1,
                        entry.audit_seq
                    )));
                }
                self.redo()?.ok_or_else(|| {
                    CoreError::InvalidOperation(format!(
                        "replay redo at audit_seq {} had empty redo stack",
                        entry.audit_seq
                    ))
                })?;
                Ok(())
            }
        }
    }

    /// Replays `entry` unconditionally (assuming prefix entries have already been skipped by `log_seq`),
    /// and verifies post-replay `rev`, `state_hash`, `frame_map_hash`, and `validate_project`.
    pub fn replay_log_entry_verified(
        &mut self,
        entry: &PersistedLogEntry,
        expected_rev: i64,
        expected_state_hash: &str,
        expected_frame_map_hash: &str,
    ) -> Result<(), CoreError> {
        self.replay_log_entry(entry)?;
        if self.project.current_rev != expected_rev {
            return Err(CoreError::InvalidOperation(format!(
                "post-replay rev mismatch at audit_seq {}: expected {}, got {}",
                entry.audit_seq, expected_rev, self.project.current_rev
            )));
        }
        let actual_sh = self.state_hash()?;
        if actual_sh != expected_state_hash {
            return Err(CoreError::InvalidOperation(format!(
                "post-replay state_hash mismatch at audit_seq {}: expected {}, got {}",
                entry.audit_seq, expected_state_hash, actual_sh
            )));
        }
        let actual_fm = self.frame_map_hash()?;
        if actual_fm != expected_frame_map_hash {
            return Err(CoreError::InvalidOperation(format!(
                "post-replay frame_map_hash mismatch at audit_seq {}: expected {}, got {}",
                entry.audit_seq, expected_frame_map_hash, actual_fm
            )));
        }
        let structural: Vec<_> = montacut_ir::validate::validate_project(&self.project)
            .into_iter()
            .filter(|v| {
                v.kind != montacut_ir::validate::ViolationKind::AssetOffline
                    && !v.kind.is_output_gate_only()
            })
            .collect();
        if !structural.is_empty() {
            return Err(CoreError::InvalidOperation(format!(
                "post-replay validate_project failed at audit_seq {}: {:?}",
                entry.audit_seq, structural
            )));
        }
        Ok(())
    }
}
