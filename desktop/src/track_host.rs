//! Track solo/mute control recipe host.
//!
//! AI callers and the UI can toggle track solo/mute through the canonical
//! `ManualCommand` pipeline (`SetTrackMuted` / `SetTrackSolo`) so every change
//! is a persisted, undoable/redoable revision.

use crate::project_host::ProjectHost;
use montacut_core::command::{CommandOutcome, ManualCommand};
use montacut_ir::model::{Id, Project};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum TrackControlOperation {
    Mute {
        #[serde(default, alias = "trackIds", alias = "ids")]
        track_ids: Vec<Id>,
        #[serde(default, alias = "trackId")]
        track_id: Option<Id>,
    },
    Unmute {
        #[serde(default, alias = "trackIds", alias = "ids")]
        track_ids: Vec<Id>,
        #[serde(default, alias = "trackId")]
        track_id: Option<Id>,
    },
    Solo {
        #[serde(default, alias = "trackIds", alias = "ids")]
        track_ids: Vec<Id>,
        #[serde(default, alias = "trackId")]
        track_id: Option<Id>,
    },
    Unsolo {
        #[serde(default, alias = "trackIds", alias = "ids")]
        track_ids: Vec<Id>,
        #[serde(default, alias = "trackId")]
        track_id: Option<Id>,
    },
    ToggleMute {
        #[serde(default, alias = "trackIds", alias = "ids")]
        track_ids: Vec<Id>,
        #[serde(default, alias = "trackId")]
        track_id: Option<Id>,
    },
    ToggleSolo {
        #[serde(default, alias = "trackIds", alias = "ids")]
        track_ids: Vec<Id>,
        #[serde(default, alias = "trackId")]
        track_id: Option<Id>,
    },
    Set {
        #[serde(default, alias = "trackIds", alias = "ids")]
        track_ids: Vec<Id>,
        #[serde(default, alias = "trackId")]
        track_id: Option<Id>,
        #[serde(default)]
        muted: Option<bool>,
        #[serde(default)]
        solo: Option<bool>,
    },
}

#[derive(Debug, Clone, Deserialize, Default)]
pub struct TrackControlReq {
    #[serde(default, alias = "ops", alias = "steps")]
    pub operations: Vec<TrackControlOperation>,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct TrackControlResult {
    pub applied: Vec<String>,
}

fn operation_ids(
    track_ids: &[Id],
    track_id: &Option<Id>,
) -> Vec<Id> {
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    for id in track_ids.iter().chain(track_id.iter()) {
        if seen.insert(id.clone()) {
            out.push(id.clone());
        }
    }
    out
}

fn outcome_error(out: CommandOutcome) -> String {
    match out {
        CommandOutcome::Committed { .. } => String::new(),
        CommandOutcome::ReviewPending { reason, .. } => format!("review pending: {reason:?}"),
        CommandOutcome::Rejected { diagnostics, .. } => diagnostics
            .first()
            .map(|d| {
                format!(
                    "{}:{}",
                    d.diagnostic.primary_code.as_str(),
                    d.detail.suggested_resolutions.join(",")
                )
            })
            .unwrap_or_else(|| "REJECTED".into()),
    }
}

fn commit_checked(host: &mut ProjectHost, cmd: ManualCommand) -> Result<(), String> {
    let out = host.commit_manual(cmd)?;
    if matches!(out, CommandOutcome::Committed { .. }) {
        Ok(())
    } else {
        Err(outcome_error(out))
    }
}

fn track_flags(host: &ProjectHost, id: &Id) -> Result<(bool, bool), String> {
    host.session
        .project()
        .timeline
        .tracks
        .iter()
        .find(|t| t.track_id == *id)
        .map(|t| (t.muted, t.solo))
        .ok_or_else(|| format!("unknown track: {id}"))
}

pub fn execute_track_control(
    host: &mut ProjectHost,
    req: &TrackControlReq,
) -> Result<TrackControlResult, String> {
    if req.operations.is_empty() {
        return Err("recipe needs at least one operation".into());
    }
    let mut result = TrackControlResult::default();
    for op in &req.operations {
        let (ids, muted, solo, is_toggle_mute, is_toggle_solo) = match op {
            TrackControlOperation::Mute {
                track_ids,
                track_id,
            } => (operation_ids(track_ids, track_id), Some(true), None, false, false),
            TrackControlOperation::Unmute {
                track_ids,
                track_id,
            } => (operation_ids(track_ids, track_id), Some(false), None, false, false),
            TrackControlOperation::Solo {
                track_ids,
                track_id,
            } => (operation_ids(track_ids, track_id), None, Some(true), false, false),
            TrackControlOperation::Unsolo {
                track_ids,
                track_id,
            } => (operation_ids(track_ids, track_id), None, Some(false), false, false),
            TrackControlOperation::ToggleMute {
                track_ids,
                track_id,
            } => (operation_ids(track_ids, track_id), None, None, true, false),
            TrackControlOperation::ToggleSolo {
                track_ids,
                track_id,
            } => (operation_ids(track_ids, track_id), None, None, false, true),
            TrackControlOperation::Set {
                track_ids,
                track_id,
                muted,
                solo,
            } => (
                operation_ids(track_ids, track_id),
                *muted,
                *solo,
                false,
                false,
            ),
        };
        if ids.is_empty() {
            return Err("track control operation needs track_ids".into());
        }
        for id in ids {
            let (cur_muted, cur_solo) = track_flags(host, &id)?;
            if let Some(value) = muted.or_else(|| is_toggle_mute.then_some(!cur_muted)) {
                commit_checked(
                    host,
                    ManualCommand::SetTrackMuted {
                        track_id: id.clone(),
                        enabled: value,
                    },
                )?;
                result
                    .applied
                    .push(format!("mute:{id}:enabled={value}"));
            }
            if let Some(value) = solo.or_else(|| is_toggle_solo.then_some(!cur_solo)) {
                commit_checked(
                    host,
                    ManualCommand::SetTrackSolo {
                        track_id: id.clone(),
                        enabled: value,
                    },
                )?;
                result.applied.push(format!("solo:{id}:enabled={value}"));
            }
        }
    }
    Ok(result)
}

/// Snapshot of effective output inclusion for a project, useful for API/AI verification.
pub fn track_output_state(project: &Project) -> Vec<serde_json::Value> {
    let any_solo = project.timeline.any_solo();
    project
        .timeline
        .tracks
        .iter()
        .map(|t| {
            serde_json::json!({
                "track_id": t.track_id,
                "kind": t.kind.as_str(),
                "muted": t.muted,
                "solo": t.solo,
                "export_enabled": t.export_enabled,
                "output_active": t.export_enabled && t.is_output_active(any_solo),
            })
        })
        .collect()
}
