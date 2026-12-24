//! Clip audio detach / re-attach recipe host.
//!
//! AI callers and the UI can detach a video clip's embedded audio onto an
//! audio track or re-attach it through the canonical `ManualCommand` pipeline
//! (`DetachAudio` / `ReattachAudio`) so every edit is one persisted,
//! undoable/redoable revision.

use crate::project_host::ProjectHost;
use montacut_core::command::{CommandOutcome, ManualCommand, SessionViewIntent};
use montacut_ir::framemap::is_audio_kind;
use montacut_ir::model::{Id, Project};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum AudioDetachOperation {
    Detach {
        #[serde(default, alias = "clipIds", alias = "ids")]
        clip_ids: Vec<Id>,
        #[serde(default, alias = "clipId")]
        clip_id: Option<Id>,
        #[serde(default, alias = "targetTrackId")]
        target_track_id: Option<Id>,
    },
    Reattach {
        #[serde(default, alias = "clipIds", alias = "ids")]
        clip_ids: Vec<Id>,
        #[serde(default, alias = "clipId")]
        clip_id: Option<Id>,
    },
    List,
}

#[derive(Debug, Clone, Deserialize, Default)]
pub struct AudioDetachReq {
    #[serde(default, alias = "ops", alias = "steps")]
    pub operations: Vec<AudioDetachOperation>,
    #[serde(default, alias = "selectedClipIds")]
    pub selected_clip_ids: Vec<Id>,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct DetachedPairInfo {
    pub original_clip_id: Id,
    pub audio_clip_id: Id,
    pub original_track_id: Id,
    pub audio_track_id: Id,
    pub aligned: bool,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct AudioDetachResult {
    pub applied: Vec<String>,
    pub selected_clip_ids: Vec<Id>,
    pub new_clip_ids: Vec<Id>,
    pub removed_clip_ids: Vec<Id>,
    pub pairs: Vec<DetachedPairInfo>,
}

fn operation_ids(clip_ids: &[Id], clip_id: &Option<Id>) -> Vec<Id> {
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    for id in clip_ids.iter().chain(clip_id.iter()) {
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

/// Lists detached original/audio clip pairs from the current project.
pub fn detached_pairs(project: &Project) -> Vec<DetachedPairInfo> {
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    for clip in &project.timeline.clips {
        let Some(link) = &clip.audio_link.linked_audio_clip_id else {
            continue;
        };
        let Some(other) = project.timeline.clips.iter().find(|c| c.clip_id == *link) else {
            continue;
        };
        let clip_is_audio = project
            .timeline
            .tracks
            .iter()
            .find(|t| t.track_id == clip.track_id)
            .is_some_and(|t| is_audio_kind(t.kind));
        let other_is_audio = project
            .timeline
            .tracks
            .iter()
            .find(|t| t.track_id == other.track_id)
            .is_some_and(|t| is_audio_kind(t.kind));
        let (original, audio) = if clip_is_audio && !other_is_audio {
            (other, clip)
        } else if !clip_is_audio && other_is_audio {
            (clip, other)
        } else if clip.audio_link.muted && !other.audio_link.muted {
            (clip, other)
        } else {
            (other, clip)
        };
        if !seen.insert(original.clip_id.clone()) {
            continue;
        }
        let aligned = original.tl_range == audio.tl_range && original.src_range == audio.src_range;
        out.push(DetachedPairInfo {
            original_clip_id: original.clip_id.clone(),
            audio_clip_id: audio.clip_id.clone(),
            original_track_id: original.track_id.clone(),
            audio_track_id: audio.track_id.clone(),
            aligned,
        });
    }
    out
}

fn resolve_original_ids(project: &Project, ids: &[Id]) -> Vec<Id> {
    let mut out = Vec::new();
    for id in ids {
        let Some(clip) = project.timeline.clips.iter().find(|c| c.clip_id == *id) else {
            continue;
        };
        let Some(link) = &clip.audio_link.linked_audio_clip_id else {
            if !out.contains(id) {
                out.push(id.clone());
            }
            continue;
        };
        let clip_is_audio = project
            .timeline
            .tracks
            .iter()
            .find(|t| t.track_id == clip.track_id)
            .is_some_and(|t| is_audio_kind(t.kind));
        let other = project.timeline.clips.iter().find(|c| c.clip_id == *link);
        let other_is_audio = other.is_some_and(|o| {
            project
                .timeline
                .tracks
                .iter()
                .find(|t| t.track_id == o.track_id)
                .is_some_and(|t| is_audio_kind(t.kind))
        });
        let orig = if clip_is_audio && !other_is_audio {
            link.clone()
        } else if !clip_is_audio && other_is_audio {
            clip.clip_id.clone()
        } else if clip.audio_link.muted {
            clip.clip_id.clone()
        } else {
            link.clone()
        };
        if !out.contains(&orig) {
            out.push(orig);
        }
    }
    out
}

pub fn execute_audio_detach(
    host: &mut ProjectHost,
    req: &AudioDetachReq,
) -> Result<AudioDetachResult, String> {
    if req.operations.is_empty() {
        return Err("recipe needs at least one operation".into());
    }
    let mut result = AudioDetachResult::default();
    let mut selected: Vec<Id> = if req.selected_clip_ids.is_empty() {
        host.session.view_state().selected_clip_ids.clone()
    } else {
        req.selected_clip_ids.clone()
    };
    let mut selection_touched = false;

    for op in &req.operations {
        match op {
            AudioDetachOperation::Detach {
                clip_ids,
                clip_id,
                target_track_id,
            } => {
                let mut ids = operation_ids(clip_ids, clip_id);
                if ids.is_empty() {
                    ids = selected.clone();
                }
                if ids.is_empty() {
                    return Err("detach needs clip_ids".into());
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
                    ManualCommand::DetachAudio {
                        clip_ids: ids.clone(),
                        target_track_id: target_track_id.clone(),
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
                for id in &ids {
                    result.applied.push(format!("detach:{id}"));
                }
                for id in &created {
                    result.applied.push(format!("detach_audio:{id}"));
                }
                result.new_clip_ids.extend(created.iter().cloned());
                if !created.is_empty() {
                    selected = created.clone();
                    selection_touched = true;
                }
            }
            AudioDetachOperation::Reattach { clip_ids, clip_id } => {
                let mut ids = operation_ids(clip_ids, clip_id);
                if ids.is_empty() {
                    ids = selected.clone();
                }
                if ids.is_empty() {
                    return Err("reattach needs clip_ids".into());
                }
                let original_ids = resolve_original_ids(host.session.project(), &ids);
                let before: BTreeSet<Id> = host
                    .session
                    .project()
                    .timeline
                    .clips
                    .iter()
                    .map(|c| c.clip_id.clone())
                    .collect();
                commit_checked(host, ManualCommand::ReattachAudio { clip_ids: ids.clone() })?;
                let after_ids: BTreeSet<Id> = host
                    .session
                    .project()
                    .timeline
                    .clips
                    .iter()
                    .map(|c| c.clip_id.clone())
                    .collect();
                let removed: Vec<Id> = before
                    .iter()
                    .filter(|id| !after_ids.contains(*id))
                    .cloned()
                    .collect();
                for id in &ids {
                    result.applied.push(format!("reattach:{id}"));
                }
                for id in &removed {
                    result.applied.push(format!("reattach_remove:{id}"));
                }
                result.removed_clip_ids.extend(removed);
                selected = original_ids;
                selection_touched = true;
            }
            AudioDetachOperation::List => {
                result.applied.push("list".into());
            }
        }
    }

    result.pairs = detached_pairs(host.session.project());
    if selection_touched || !selected.is_empty() {
        host.apply_view_intent(SessionViewIntent::SelectClips(selected.clone()))
            .map_err(|e| e.to_string())?;
    }
    result.selected_clip_ids = selected;
    Ok(result)
}
