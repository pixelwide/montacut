//! Multi-selection (drag-select) edit recipe host.
//!
//! One HTTP recipe can select clips and apply atomic multi-clip move, delete,
//! enable/disable toggle (V) and duplicate commands through the canonical
//! `ManualCommand` pipeline so each edit is a single undo/redo unit.

use crate::project_host::ProjectHost;
use montacut_core::command::{
    ClipMoveSpec, CommandOutcome, ManualCommand, SessionViewIntent,
};
use montacut_ir::model::{Id, Project};
use montacut_ir::time::{Fps, RationalTime};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

#[derive(Debug, Clone, Deserialize)]
pub struct SelectionMoveSpec {
    #[serde(alias = "clipId")]
    pub clip_id: Id,
    #[serde(default, alias = "newStartFrame")]
    pub new_start_frame: Option<i64>,
    #[serde(default, alias = "newStart")]
    pub new_start: Option<RationalTime>,
    #[serde(default, alias = "targetTrackId")]
    pub target_track_id: Option<Id>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum SelectionOperation {
    Select {
        #[serde(default, alias = "clipIds", alias = "selected_ids", alias = "selectedIds")]
        clip_ids: Vec<Id>,
        #[serde(default)]
        mode: Option<String>,
    },
    Move {
        #[serde(default, alias = "clipIds")]
        clip_ids: Vec<Id>,
        #[serde(default, alias = "deltaFrames")]
        delta_frames: Option<i64>,
        #[serde(default, alias = "targetTrackId")]
        target_track_id: Option<Id>,
        #[serde(default)]
        moves: Option<Vec<SelectionMoveSpec>>,
    },
    Delete {
        #[serde(default, alias = "clipIds")]
        clip_ids: Vec<Id>,
        #[serde(default)]
        ripple: bool,
    },
    Toggle {
        #[serde(default, alias = "clipIds")]
        clip_ids: Vec<Id>,
        #[serde(default)]
        enabled: Option<bool>,
    },
    Duplicate {
        #[serde(default, alias = "clipIds")]
        clip_ids: Vec<Id>,
        #[serde(default, alias = "offsetFrames")]
        offset_frames: Option<i64>,
    },
}

#[derive(Debug, Clone, Deserialize, Default)]
pub struct SelectionEditReq {
    #[serde(default, alias = "ops", alias = "steps")]
    pub operations: Vec<SelectionOperation>,
    #[serde(default, alias = "selectedClipIds")]
    pub selected_clip_ids: Vec<Id>,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct SelectionEditResult {
    pub applied: Vec<String>,
    pub selected_clip_ids: Vec<Id>,
    pub new_clip_ids: Vec<Id>,
}

fn frames_t(frame: i64, fps: Fps) -> RationalTime {
    RationalTime::new(frame, fps.num, fps.den)
}

fn frame_of(t: &RationalTime, fps: Fps) -> Result<i64, String> {
    t.frame_index(fps.num, fps.den).map_err(|e| e.to_string())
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

fn unique_ids(ids: &[Id]) -> Vec<Id> {
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    for id in ids {
        if seen.insert(id.clone()) {
            out.push(id.clone());
        }
    }
    out
}

fn existing_ids(project: &Project, ids: &[Id]) -> Vec<Id> {
    unique_ids(ids)
        .into_iter()
        .filter(|id| project.timeline.clips.iter().any(|c| c.clip_id == *id))
        .collect()
}

pub fn execute_selection_edit(
    host: &mut ProjectHost,
    req: &SelectionEditReq,
) -> Result<SelectionEditResult, String> {
    if req.operations.is_empty() {
        return Err("recipe needs at least one operation".into());
    }
    let mut result = SelectionEditResult::default();
    let mut selected: Vec<Id> = if req.selected_clip_ids.is_empty() {
        host.session.view_state().selected_clip_ids.clone()
    } else {
        req.selected_clip_ids.clone()
    };
    selected = existing_ids(host.session.project(), &selected);
    let mut selection_touched = false;

    for op in &req.operations {
        let fps = host.session.project().timeline.sequence.fps;
        match op {
            SelectionOperation::Select { clip_ids, mode } => {
                let hits = existing_ids(host.session.project(), clip_ids);
                match mode.as_deref().unwrap_or("replace") {
                    "add" => {
                        for id in hits {
                            if !selected.contains(&id) {
                                selected.push(id);
                            }
                        }
                    }
                    "subtract" => {
                        let remove: BTreeSet<&str> =
                            hits.iter().map(String::as_str).collect();
                        selected.retain(|id| !remove.contains(id.as_str()));
                    }
                    "replace" => selected = hits,
                    other => return Err(format!("unknown select mode: {other}")),
                }
                selection_touched = true;
                result
                    .applied
                    .push(format!("select:{}clips:{}", mode.as_deref().unwrap_or("replace"), selected.len()));
            }
            SelectionOperation::Move {
                clip_ids,
                delta_frames,
                target_track_id,
                moves,
            } => {
                let mut specs: Vec<ClipMoveSpec> = Vec::new();
                if let Some(explicit) = moves {
                    if explicit.is_empty() {
                        return Err("move needs clip_ids or moves".into());
                    }
                    for m in explicit {
                        let Some(clip) = host
                            .session
                            .project()
                            .timeline
                            .clips
                            .iter()
                            .find(|c| c.clip_id == m.clip_id)
                            .cloned()
                        else {
                            return Err(format!("unknown clip: {}", m.clip_id));
                        };
                        let new_start = if let Some(t) = m.new_start {
                            t
                        } else if let Some(f) = m.new_start_frame {
                            frames_t(f, fps)
                        } else {
                            let cur = frame_of(&clip.tl_range.start, fps)?;
                            frames_t(cur, fps)
                        };
                        specs.push(ClipMoveSpec {
                            clip_id: m.clip_id.clone(),
                            new_start,
                            target_track_id: m.target_track_id.clone(),
                        });
                    }
                } else {
                    let ids = existing_ids(host.session.project(), clip_ids);
                    if ids.is_empty() {
                        return Err("move needs clip_ids or moves".into());
                    }
                    let Some(delta) = delta_frames else {
                        return Err("move.delta_frames required".into());
                    };
                    for id in ids {
                        let clip = host
                            .session
                            .project()
                            .timeline
                            .clips
                            .iter()
                            .find(|c| c.clip_id == id)
                            .cloned()
                            .expect("validated clip exists");
                        let cur = frame_of(&clip.tl_range.start, fps)?;
                        specs.push(ClipMoveSpec {
                            clip_id: id,
                            new_start: frames_t(cur + *delta, fps),
                            target_track_id: target_track_id.clone(),
                        });
                    }
                }
                let count = specs.len();
                commit_checked(host, ManualCommand::MoveClips { moves: specs })?;
                for id in clip_ids {
                    result.applied.push(format!("move:{id}"));
                }
                result.applied.push(format!("move_total:{count}clips"));
            }
            SelectionOperation::Delete { clip_ids, ripple } => {
                let ids = existing_ids(host.session.project(), clip_ids);
                if ids.is_empty() {
                    return Err("delete needs clip_ids".into());
                }
                commit_checked(
                    host,
                    ManualCommand::RangeDelete {
                        clip_ids: ids.clone(),
                        ripple: *ripple,
                    },
                )?;
                for id in &ids {
                    result
                        .applied
                        .push(format!("delete:{id}:ripple={ripple}"));
                }
                let removed: BTreeSet<&str> = ids.iter().map(String::as_str).collect();
                selected.retain(|id| !removed.contains(id.as_str()));
                selection_touched = true;
            }
            SelectionOperation::Toggle { clip_ids, enabled } => {
                let ids = existing_ids(host.session.project(), clip_ids);
                if ids.is_empty() {
                    return Err("toggle needs clip_ids".into());
                }
                commit_checked(
                    host,
                    ManualCommand::SetClipEnabled {
                        clip_ids: ids.clone(),
                        enabled: *enabled,
                    },
                )?;
                let next = enabled.unwrap_or_else(|| {
                    let all_enabled = ids.iter().all(|id| {
                        host.session
                            .project()
                            .timeline
                            .clips
                            .iter()
                            .find(|c| c.clip_id == *id)
                            .is_some_and(|c| c.enabled)
                    });
                    !all_enabled
                });
                for id in &ids {
                    result
                        .applied
                        .push(format!("toggle:{id}:enabled={next}"));
                }
            }
            SelectionOperation::Duplicate {
                clip_ids,
                offset_frames,
            } => {
                let ids = existing_ids(host.session.project(), clip_ids);
                if ids.is_empty() {
                    return Err("duplicate needs clip_ids".into());
                }
                let before: BTreeSet<Id> = host
                    .session
                    .project()
                    .timeline
                    .clips
                    .iter()
                    .map(|c| c.clip_id.clone())
                    .collect();
                commit_checked(
                    host,
                    ManualCommand::DuplicateClips {
                        clip_ids: ids.clone(),
                        offset_frames: *offset_frames,
                    },
                )?;
                let created: Vec<Id> = host
                    .session
                    .project()
                    .timeline
                    .clips
                    .iter()
                    .filter(|c| !before.contains(&c.clip_id))
                    .map(|c| c.clip_id.clone())
                    .collect();
                result.new_clip_ids.extend(created.iter().cloned());
                for id in created {
                    result.applied.push(format!("duplicate:{id}"));
                }
                selected = result.new_clip_ids.clone();
                selection_touched = true;
            }
        }
    }

    if selection_touched || !selected.is_empty() {
        host.apply_view_intent(SessionViewIntent::SelectClips(selected.clone()))
            .map_err(|e| e.to_string())?;
    }
    result.selected_clip_ids = selected;
    Ok(result)
}
