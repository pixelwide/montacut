//! Frame correspondence table (the input of `frame_map_hash`).
//!
//! The table describes what each exported track outputs per timeline position:
//! source asset, exact source position and the properties that change output.
//! Runs that are contiguous in both time and source and carry identical
//! properties merge, so a split that preserves every frame keeps the same hash.

use crate::canon::{CanonError, hash_value, to_value};
use crate::model::{Clip, Project, Track, TrackKind};
use crate::time::{Ratio, RationalTime, TimeError};
use serde_json::{Value, json};
use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FrameMapError {
    Time(TimeError),
    Canon(CanonError),
    UnknownAsset(String),
}

impl fmt::Display for FrameMapError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            FrameMapError::Time(e) => write!(f, "time: {e}"),
            FrameMapError::Canon(e) => write!(f, "canon: {e}"),
            FrameMapError::UnknownAsset(a) => write!(f, "unknown asset {a}"),
        }
    }
}

impl std::error::Error for FrameMapError {}

impl From<TimeError> for FrameMapError {
    fn from(e: TimeError) -> Self {
        FrameMapError::Time(e)
    }
}
impl From<CanonError> for FrameMapError {
    fn from(e: CanonError) -> Self {
        FrameMapError::Canon(e)
    }
}

pub fn is_video_kind(k: TrackKind) -> bool {
    matches!(k, TrackKind::VideoPrimary | TrackKind::VideoOverlay)
}

pub fn is_audio_kind(k: TrackKind) -> bool {
    !is_video_kind(k) && k != TrackKind::Subtitle
}

fn ratio_text(r: Ratio) -> String {
    format!("{}/{}", r.n, r.d)
}

struct Run {
    start: i64,
    end: i64,
    asset_id: String,
    src_start: Ratio,
    src_next: Ratio,
    props: Value,
    src_start_sample: i64,
}

fn clip_props(c: &Clip) -> Result<Value, CanonError> {
    Ok(json!({
        "speed": format!("{}/{}", c.speed.num, c.speed.den),
        "freeze_pad_frames": c.freeze_pad_frames,
        "enabled": c.enabled,
        "transform": to_value(&c.transform)?,
        "audio_muted": c.audio_link.muted,
        "audio_gain_milli_db": c.audio_link.gain_milli_db,
        "l_cut_offset": to_value(&c.audio_link.l_cut_offset)?,
        "audio_tail_range": to_value(&c.audio_link.audio_tail_range)?,
        "transition_in": to_value(&c.transition_in)?,
        "transition_out": to_value(&c.transition_out)?,
        "speed_ramp": to_value(&c.speed_ramp)?,
    }))
}

fn track_runs(p: &Project, track: &Track) -> Result<Vec<Value>, FrameMapError> {
    let seq = &p.timeline.sequence;
    let video = is_video_kind(track.kind);
    let mut clips: Vec<&Clip> = p
        .timeline
        .clips
        .iter()
        .filter(|c| c.track_id == track.track_id)
        .collect();
    let mut keyed: Vec<(Ratio, &Clip)> = Vec::new();
    for c in clips.drain(..) {
        keyed.push((c.tl_range.start.seconds()?, c));
    }
    keyed.sort_by(|a, b| {
        a.0.cmp_exact(b.0)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then(a.1.clip_id.cmp(&b.1.clip_id))
    });

    let mut runs: Vec<Run> = Vec::new();
    for (_, c) in keyed {
        let (start, end, sample0) = if video {
            (
                c.tl_range.start.frame_index(seq.fps.num, seq.fps.den)?,
                c.tl_range.end.frame_index(seq.fps.num, seq.fps.den)?,
                0,
            )
        } else {
            (
                c.tl_range.start.samples_exact(seq.audio_sample_rate)?,
                c.tl_range.end.samples_exact(seq.audio_sample_rate)?,
                c.src_range
                    .start
                    .samples_exact(seq.audio_sample_rate)
                    .unwrap_or(0),
            )
        };
        let src_start = c.src_range.start.seconds()?;
        let tl_len = c.tl_range.end.seconds()?.sub(c.tl_range.start.seconds()?)?;
        let src_next = src_start.add(tl_len.mul(c.speed.ratio()?)?)?;
        let props = clip_props(c)?;
        if let Some(last) = runs.last_mut() {
            if last.end == start
                && last.asset_id == c.asset_id
                && last.props == props
                && last.src_next == src_start
            {
                last.end = end;
                last.src_next = src_next;
                continue;
            }
        }
        runs.push(Run {
            start,
            end,
            asset_id: c.asset_id.clone(),
            src_start,
            src_next,
            props,
            src_start_sample: sample0,
        });
    }
    Ok(runs
        .into_iter()
        .map(|r| {
            if video {
                json!({
                    "tl_start_frame": r.start, "tl_end_frame": r.end, "asset_id": r.asset_id,
                    "src_start_sec": ratio_text(r.src_start), "props": r.props,
                })
            } else {
                json!({
                    "tl_start_sample": r.start, "tl_end_sample": r.end, "asset_id": r.asset_id,
                    "src_start_sample": r.src_start_sample, "src_start_sec": ratio_text(r.src_start), "props": r.props,
                })
            }
        })
        .collect())
}

/// Every track's output correspondence, ordered by track id.
pub fn frame_map(p: &Project) -> Result<Value, FrameMapError> {
    let seq = &p.timeline.sequence;
    let mut tracks = Vec::new();
    for t in &p.timeline.tracks {
        let runs = if t.kind == TrackKind::Subtitle {
            let mut subs: Vec<_> = p
                .timeline
                .subtitles
                .iter()
                .filter(|s| s.track_id == t.track_id)
                .collect();
            subs.sort_by_key(|s| s.subtitle_id.clone());
            let mut out = Vec::new();
            for s in subs {
                let mut run = json!({
                    "tl_start_frame": s.tl_range.start.frame_index(seq.fps.num, seq.fps.den)?,
                    "tl_end_frame": s.tl_range.end.frame_index(seq.fps.num, seq.fps.den)?,
                    "text": s.text, "language": s.language, "font_sha256": s.font_sha256,
                });
                if let Some(style) = &s.style {
                    run["style"] = json!(style);
                }
                out.push(run);
            }
            out
        } else {
            track_runs(p, t)?
        };
        tracks.push(json!({
            "track_id": t.track_id, "kind": t.kind.as_str(), "export_enabled": t.export_enabled,
            "muted": t.muted, "solo": t.solo, "runs": runs,
        }));
    }
    Ok(json!({ "tracks": tracks }))
}

pub fn frame_map_hash(p: &Project) -> Result<String, FrameMapError> {
    Ok(hash_value(&frame_map(p)?)?)
}

/// Source asset and exact source frame (in the asset's own frame units) shown at `tl_frame`.
pub fn video_source_frame(
    p: &Project,
    track_id: &str,
    tl_frame: i64,
) -> Result<Option<(String, i64)>, FrameMapError> {
    let seq = &p.timeline.sequence;
    let t = RationalTime {
        num: tl_frame,
        timebase: seq.fps.num,
        rate_den: seq.fps.den,
    };
    for c in p.timeline.clips.iter().filter(|c| c.track_id == track_id) {
        if !c.enabled {
            continue;
        }
        if c.tl_range.contains(&t)? {
            let offset = t.sub(&c.tl_range.start)?;
            let src_t = c.src_range.start.add(&offset.scale(c.speed)?)?;
            let asset = p
                .assets
                .iter()
                .find(|a| a.asset_id == c.asset_id)
                .ok_or_else(|| FrameMapError::UnknownAsset(c.asset_id.clone()))?;
            let idx = src_t.seconds()?.mul(Ratio::new(
                asset.duration.timebase as i128,
                asset.duration.rate_den as i128,
            )?)?;
            return Ok(Some((c.asset_id.clone(), idx.to_i64()?)));
        }
    }
    Ok(None)
}
