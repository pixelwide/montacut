//! Timeline track-area range selection editing host.
//!
//! One HTTP recipe can split at range boundaries, delete (ripple/non-ripple),
//! copy/paste, batch-apply speed/volume/effect/film looks, and mark an export
//! range. All project mutations go through the canonical `ManualCommand`
//! pipeline so revisions, undo/redo and lock checks stay consistent.

use crate::project_host::ProjectHost;
use montacut_core::command::{CommandOutcome, ManualCommand};
use montacut_core::impact::ImpactPlan;
use montacut_ir::model::{AssetRole, Project, TrackKind};
use montacut_ir::time::{Fps, RationalTime, Speed, TimeRange};
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;

#[derive(Debug, Clone, Deserialize, Default)]
pub struct RangeSpecReq {
    #[serde(default, alias = "start")]
    pub start_frame: Option<i64>,
    #[serde(default, alias = "end")]
    pub end_frame: Option<i64>,
}

#[derive(Debug, Clone, Deserialize, Default)]
pub struct RangeEditReq {
    #[serde(default)]
    pub range: Option<RangeSpecReq>,
    #[serde(default)]
    pub start_frame: Option<i64>,
    #[serde(default)]
    pub end_frame: Option<i64>,
    #[serde(default)]
    pub operations: Vec<RangeOperation>,
    #[serde(default)]
    pub clipboard: Option<Vec<RangeClipboardClip>>,
    #[serde(default)]
    pub paste_at_frame: Option<i64>,
    #[serde(default)]
    pub target_track_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum RangeOperation {
    Split,
    Delete {
        #[serde(default)]
        ripple: bool,
    },
    Copy,
    Paste {
        #[serde(default)]
        at_frame: Option<i64>,
        #[serde(default)]
        track_id: Option<String>,
    },
    Batch {
        #[serde(default)]
        speed: Option<f64>,
        #[serde(default)]
        speed_ripple: Option<bool>,
        #[serde(default, alias = "volume_db")]
        volume_milli_db: Option<i64>,
        #[serde(default)]
        gain_milli_db: Option<i64>,
        #[serde(default)]
        muted: Option<bool>,
        #[serde(default)]
        opacity_micro: Option<i64>,
        #[serde(default)]
        style: Option<String>,
        #[serde(default)]
        style_strength: Option<f64>,
        #[serde(default)]
        preset: Option<String>,
        #[serde(default)]
        preset_strength: Option<f64>,
    },
    Export,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RangeClipboardClip {
    pub asset_id: String,
    pub track_id: String,
    #[serde(default)]
    pub role_hint: Option<AssetRole>,
    pub src_range: TimeRange,
    pub tl_duration: RationalTime,
    pub relative_offset: RationalTime,
    pub speed: Speed,
    #[serde(default)]
    pub audio_gain_milli_db: i64,
    #[serde(default)]
    pub audio_muted: bool,
    #[serde(default = "default_opacity")]
    pub opacity_micro: i64,
}

fn default_opacity() -> i64 {
    1_000_000
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct RangeEffectAssignment {
    pub clip_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub style: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub style_strength: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preset: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preset_strength: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RangeExportInfo {
    pub start_frame: i64,
    pub end_frame: i64,
    pub duration_frames: i64,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct RangeEditResult {
    pub applied: Vec<String>,
    pub clipboard: Option<Vec<RangeClipboardClip>>,
    pub effect_recipes: Vec<RangeEffectAssignment>,
    pub export_range: Option<RangeExportInfo>,
}

fn frames_t(frame: i64, fps: Fps) -> RationalTime {
    RationalTime::new(frame, fps.num, fps.den)
}

fn frame_of(t: &RationalTime, fps: Fps) -> Result<i64, String> {
    t.frame_index(fps.num, fps.den).map_err(|e| e.to_string())
}

fn speed_from_f64(v: f64) -> Result<Speed, String> {
    if !v.is_finite() || v <= 0.0 || v > 16.0 {
        return Err("speed must be a finite number in (0, 16]".into());
    }
    let scaled = (v * 1000.0).round() as i64;
    if scaled <= 0 {
        return Err("speed is too small".into());
    }
    let mut num = scaled;
    let mut den = 1000u32;
    while num % 2 == 0 && den % 2 == 0 {
        num /= 2;
        den /= 2;
    }
    while num % 5 == 0 && den % 5 == 0 {
        num /= 5;
        den /= 5;
    }
    Ok(Speed { num, den })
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

fn resolve_range(host: &ProjectHost, req: &RangeEditReq) -> Result<(i64, i64), String> {
    let (start, end) = if let Some(r) = &req.range {
        (r.start_frame, r.end_frame)
    } else {
        (req.start_frame, req.end_frame)
    };
    let (Some(s), Some(e)) = (start, end) else {
        return Err("range start_frame/end_frame required".into());
    };
    let fps = host.session.project().timeline.sequence.fps;
    let total = frame_of(
        &host.session.project().timeline.sequence.target_duration,
        fps,
    )?;
    let s = s.max(0).min(total);
    let e = e.max(0).min(total);
    if e <= s {
        return Err(format!("invalid range [{s}, {e})"));
    }
    Ok((s, e))
}

/// Splits every clip straddling the range boundaries. Boundaries are processed
/// from high to low so the original clip id always remains the left piece.
fn split_boundaries(host: &mut ProjectHost, start: i64, end: i64) -> Result<Vec<String>, String> {
    let fps = host.session.project().timeline.sequence.fps;
    let snapshot = host.session.project().timeline.clips.clone();
    let mut targets: Vec<(i64, String)> = Vec::new();
    for c in &snapshot {
        let cs = frame_of(&c.tl_range.start, fps)?;
        let ce = frame_of(&c.tl_range.end, fps)?;
        for b in [start, end] {
            if cs < b && b < ce {
                targets.push((b, c.clip_id.clone()));
            }
        }
    }
    targets.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));
    let mut applied = Vec::new();
    for (boundary, clip_id) in targets {
        let fps = host.session.project().timeline.sequence.fps;
        let Some(clip) = host
            .session
            .project()
            .timeline
            .clips
            .iter()
            .find(|c| c.clip_id == clip_id)
            .cloned()
        else {
            continue;
        };
        let cs = frame_of(&clip.tl_range.start, fps)?;
        let ce = frame_of(&clip.tl_range.end, fps)?;
        if !(cs < boundary && boundary < ce) {
            continue;
        }
        let right_id = format!("{}__r{}", clip_id, boundary);
        let split_time = frames_t(boundary, fps);
        commit_checked(
            host,
            ManualCommand::SplitClip {
                clip_id: clip_id.clone(),
                split_time,
                left_clip_id: clip_id.clone(),
                right_clip_id: right_id,
            },
        )?;
        applied.push(format!("split:{clip_id}@{boundary}"));
    }
    Ok(applied)
}

fn clips_inside_range(host: &ProjectHost, start: i64, end: i64) -> Result<Vec<String>, String> {
    let fps = host.session.project().timeline.sequence.fps;
    let mut ids = Vec::new();
    for c in &host.session.project().timeline.clips {
        let cs = frame_of(&c.tl_range.start, fps)?;
        let ce = frame_of(&c.tl_range.end, fps)?;
        if cs >= start && ce <= end {
            ids.push(c.clip_id.clone());
        }
    }
    ids.sort();
    Ok(ids)
}

fn copy_range(host: &ProjectHost, start: i64, end: i64) -> Result<Vec<RangeClipboardClip>, String> {
    let fps = host.session.project().timeline.sequence.fps;
    let range = TimeRange {
        start: frames_t(start, fps),
        end: frames_t(end, fps),
    };
    let mut out = Vec::new();
    let mut clips = host.session.project().timeline.clips.clone();
    clips.sort_by(|a, b| {
        frame_of(&a.tl_range.start, fps)
            .unwrap_or(0)
            .cmp(&frame_of(&b.tl_range.start, fps).unwrap_or(0))
            .then(a.clip_id.cmp(&b.clip_id))
    });
    for c in clips {
        if !c.tl_range.overlaps(&range).map_err(|e| e.to_string())? {
            continue;
        }
        let cs = frame_of(&c.tl_range.start, fps)?;
        let ce = frame_of(&c.tl_range.end, fps)?;
        let os = cs.max(start);
        let oe = ce.min(end);
        if oe <= os {
            continue;
        }
        let src_offset = frames_t(os - cs, fps).scale(c.speed).map_err(|e| e.to_string())?;
        let src_start = c.src_range.start.add(&src_offset).map_err(|e| e.to_string())?;
        let tl_dur = frames_t(oe - os, fps);
        let src_dur = tl_dur.scale(c.speed).map_err(|e| e.to_string())?;
        let src_end = src_start.add(&src_dur).map_err(|e| e.to_string())?;
        out.push(RangeClipboardClip {
            asset_id: c.asset_id.clone(),
            track_id: c.track_id.clone(),
            role_hint: c.role_hint,
            src_range: TimeRange {
                start: src_start,
                end: src_end,
            },
            tl_duration: tl_dur,
            relative_offset: frames_t(os - start, fps),
            speed: c.speed,
            audio_gain_milli_db: c.audio_link.gain_milli_db,
            audio_muted: c.audio_link.muted,
            opacity_micro: c.transform.opacity_micro,
        });
    }
    Ok(out)
}

fn mixable_track(host: &ProjectHost, track_id: &str) -> bool {
    host.session
        .project()
        .timeline
        .tracks
        .iter()
        .find(|t| t.track_id == track_id)
        .map(|t| !matches!(t.kind, TrackKind::AudioMaster | TrackKind::Subtitle))
        .unwrap_or(false)
}

fn paste_clipboard(
    host: &mut ProjectHost,
    clipboard: &[RangeClipboardClip],
    at_frame: i64,
    track_override: Option<&str>,
    suffix: &str,
) -> Result<Vec<String>, String> {
    let fps = host.session.project().timeline.sequence.fps;
    let mut applied = Vec::new();
    for (idx, item) in clipboard.iter().enumerate() {
        let off = frame_of(&item.relative_offset, fps)?;
        let dur = frame_of(&item.tl_duration, fps)?;
        let s = at_frame + off;
        let e = s + dur;
        let track_id = track_override.unwrap_or(&item.track_id).to_string();
        let new_id = format!("clp_range_{suffix}_{idx}");
        commit_checked(
            host,
            ManualCommand::OverwriteClip {
                track_id: track_id.clone(),
                tl_range: TimeRange {
                    start: frames_t(s, fps),
                    end: frames_t(e, fps),
                },
                asset_id: item.asset_id.clone(),
                src_range: item.src_range,
                new_clip_id: new_id.clone(),
                role_hint: item.role_hint,
            },
        )?;
        if !item.speed.is_one() {
            commit_checked(
                host,
                ManualCommand::SetClipSpeed {
                    clip_id: new_id.clone(),
                    speed: item.speed,
                    ripple: false,
                },
            )?;
        }
        if mixable_track(host, &track_id)
            && (item.audio_gain_milli_db != 0 || item.audio_muted)
        {
            commit_checked(
                host,
                ManualCommand::SetClipAudioMix {
                    clip_id: new_id.clone(),
                    gain_milli_db: item.audio_gain_milli_db,
                    muted: item.audio_muted,
                    fade_in_frames: 0,
                    fade_out_frames: 0,
                },
            )?;
        }
        applied.push(format!("paste:{new_id}@{s}..{e}"));
    }
    Ok(applied)
}

pub fn execute_range_edit(host: &mut ProjectHost, req: &RangeEditReq) -> Result<RangeEditResult, String> {
    let (start, end) = resolve_range(host, req)?;
    let mut result = RangeEditResult {
        clipboard: req.clipboard.clone(),
        ..Default::default()
    };
    let mut clipboard = req.clipboard.clone();
    let suffix = format!("{}_{}", std::process::id(), start);
    let fps = host.session.project().timeline.sequence.fps;
    let _ = fps;

    for op in &req.operations {
        match op {
            RangeOperation::Split => {
                let mut a = split_boundaries(host, start, end)?;
                result.applied.append(&mut a);
            }
            RangeOperation::Delete { ripple } => {
                let mut a = split_boundaries(host, start, end)?;
                result.applied.append(&mut a);
                let ids = clips_inside_range(host, start, end)?;
                if !ids.is_empty() {
                    commit_checked(
                        host,
                        ManualCommand::RangeDelete {
                            clip_ids: ids.clone(),
                            ripple: *ripple,
                        },
                    )?;
                    for id in ids {
                        result.applied.push(format!("delete:{id}:ripple={ripple}"));
                    }
                }
            }
            RangeOperation::Copy => {
                let clips = copy_range(host, start, end)?;
                result.applied.push(format!("copy:{}clips", clips.len()));
                result.clipboard = Some(clips.clone());
                clipboard = Some(clips);
            }
            RangeOperation::Paste { at_frame, track_id } => {
                let Some(cb) = clipboard.as_ref() else {
                    return Err("clipboard is empty".into());
                };
                let at = at_frame
                    .or(req.paste_at_frame)
                    .unwrap_or(end);
                let track = track_id.as_deref().or(req.target_track_id.as_deref());
                let mut a = paste_clipboard(host, cb, at, track, &suffix)?;
                result.applied.append(&mut a);
            }
            RangeOperation::Batch {
                speed,
                speed_ripple,
                volume_milli_db,
                gain_milli_db,
                muted,
                opacity_micro,
                style,
                style_strength,
                preset,
                preset_strength,
            } => {
                let mut a = split_boundaries(host, start, end)?;
                result.applied.append(&mut a);
                let ids = clips_inside_range(host, start, end)?;
                let gain = volume_milli_db.or(*gain_milli_db);
                if let Some(speed_val) = speed {
                    let sp = speed_from_f64(*speed_val)?;
                    for id in &ids {
                        commit_checked(
                            host,
                            ManualCommand::SetClipSpeed {
                                clip_id: id.clone(),
                                speed: sp,
                                ripple: speed_ripple.unwrap_or(true),
                            },
                        )?;
                        result.applied.push(format!("speed:{id}={}", speed_val));
                    }
                }
                if gain.is_some() || muted.is_some() {
                    for id in &ids {
                        let Some(c) = host
                            .session
                            .project()
                            .timeline
                            .clips
                            .iter()
                            .find(|c| c.clip_id == *id)
                            .cloned()
                        else {
                            continue;
                        };
                        if !mixable_track(host, &c.track_id) {
                            continue;
                        }
                        commit_checked(
                            host,
                            ManualCommand::SetClipAudioMix {
                                clip_id: id.clone(),
                                gain_milli_db: gain.unwrap_or(c.audio_link.gain_milli_db),
                                muted: muted.unwrap_or(c.audio_link.muted),
                                fade_in_frames: 0,
                                fade_out_frames: 0,
                            },
                        )?;
                        result
                            .applied
                            .push(format!("volume:{id}={}", gain.unwrap_or(c.audio_link.gain_milli_db)));
                    }
                }
                if let Some(op_val) = opacity_micro {
                    for id in &ids {
                        let Some(c) = host
                            .session
                            .project()
                            .timeline
                            .clips
                            .iter()
                            .find(|c| c.clip_id == *id)
                            .cloned()
                        else {
                            continue;
                        };
                        let mut t = c.transform;
                        t.opacity_micro = *op_val;
                        commit_checked(
                            host,
                            ManualCommand::SetClipTransform {
                                clip_id: id.clone(),
                                transform: t,
                            },
                        )?;
                        result.applied.push(format!("opacity:{id}={op_val}"));
                    }
                }
                if style.is_some() || preset.is_some() {
                    for id in &ids {
                        result.effect_recipes.push(RangeEffectAssignment {
                            clip_id: id.clone(),
                            style: style.clone(),
                            style_strength: *style_strength,
                            preset: preset.clone(),
                            preset_strength: *preset_strength,
                        });
                        result.applied.push(format!("effect:{id}:{}", style.clone().unwrap_or_default()));
                    }
                }
            }
            RangeOperation::Export => {
                result.export_range = Some(RangeExportInfo {
                    start_frame: start,
                    end_frame: end,
                    duration_frames: end - start,
                });
                result.applied.push(format!("export:{start}..{end}"));
            }
        }
    }
    Ok(result)
}

/// Clones `project` and trims it to `[start_frame, end_frame)` for range export.
pub fn trim_project_to_range(project: &Project, start_frame: i64, end_frame: i64) -> Result<Project, String> {
    let fps = project.timeline.sequence.fps;
    let total = frame_of(&project.timeline.sequence.target_duration, fps)?;
    let s = start_frame.max(0).min(total);
    let e = end_frame.max(0).min(total);
    if e <= s {
        return Err(format!("invalid export range [{s}, {e})"));
    }
    let mut out = project.clone();
    let range = TimeRange {
        start: frames_t(s, fps),
        end: frames_t(e, fps),
    };
    let shift = frames_t(s, fps);
    let mut clips = Vec::new();
    for c in &project.timeline.clips {
        if !c.tl_range.overlaps(&range).map_err(|e| e.to_string())? {
            continue;
        }
        let mut nc = c.clone();
        let cs = frame_of(&c.tl_range.start, fps)?;
        let ce = frame_of(&c.tl_range.end, fps)?;
        let os = cs.max(s);
        let oe = ce.min(e);
        if oe <= os {
            continue;
        }
        let head = frames_t(os - cs, fps).scale(c.speed).map_err(|e| e.to_string())?;
        let dur = frames_t(oe - os, fps);
        let src_dur = dur.scale(c.speed).map_err(|e| e.to_string())?;
        let src_start = c.src_range.start.add(&head).map_err(|e| e.to_string())?;
        let src_end = src_start.add(&src_dur).map_err(|e| e.to_string())?;
        nc.src_range = TimeRange {
            start: src_start,
            end: src_end,
        };
        nc.tl_range = TimeRange {
            start: frames_t(os - s, fps),
            end: frames_t(oe - s, fps),
        };
        // Drop attachments that would spill outside the trimmed range.
        nc.transition_in = None;
        nc.transition_out = None;
        nc.speed_ramp = None;
        clips.push(nc);
    }
    out.timeline.clips = clips;
    for sub in &mut out.timeline.subtitles {
        let ss = frame_of(&sub.tl_range.start, fps).unwrap_or(0);
        let se = frame_of(&sub.tl_range.end, fps).unwrap_or(0);
        let os = ss.max(s);
        let oe = se.min(e);
        if oe > os {
            sub.tl_range = TimeRange {
                start: frames_t(os - s, fps),
                end: frames_t(oe - s, fps),
            };
        }
    }
    out.timeline.subtitles.retain(|sub| {
        frame_of(&sub.tl_range.end, fps).unwrap_or(0) > frame_of(&sub.tl_range.start, fps).unwrap_or(0)
    });
    out.timeline.sequence.target_duration = frames_t(e - s, fps);
    let _ = shift;
    Ok(out)
}
