//! Overlap-mode crossfade transitions represented as non-destructive fade layers.
//!
//! Protocol (shared with `src/modules/overlap-fade.mjs` and docs/EFFECT-STACK-API.md):
//! - Each overlap transition is stored as ordinary `kind: video|audio, type: "fade"`
//!   layers on both clips. The layer params carry:
//!   `overlapCrossfade: true`, `overlapRole: "out"|"in"`,
//!   `overlapPartnerClipId`, `transition: "crossDissolve"|"crossfade"`.
//! - Canonical fade lengths stay in `fadeInSeconds` / `fadeOutSeconds` so the
//!   existing fade-handle / effects API can remove or shorten the transition.
//! - The actual transition interval is derived from the two clips' current
//!   timeline ranges, so moving/trimming clips keeps preview and MP4 aligned.

use montacut_ir::framemap::is_audio_kind;
use montacut_ir::model::{
    Clip, EffectKind, EffectLayer, MediaKind, Project, TrackKind,
};
use montacut_ir::time::{Fps, RationalTime};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

pub const OVERLAP_FLAG_KEY: &str = "overlapCrossfade";
pub const OVERLAP_ROLE_KEY: &str = "overlapRole";
pub const OVERLAP_PARTNER_KEY: &str = "overlapPartnerClipId";
pub const OVERLAP_TRANSITION_KEY: &str = "transition";
pub const OVERLAP_START_KEY: &str = "overlapStartSeconds";
pub const OVERLAP_DURATION_KEY: &str = "overlapDurationSeconds";

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OverlapRole {
    In,
    Out,
}

impl OverlapRole {
    pub fn as_str(self) -> &'static str {
        match self {
            OverlapRole::In => "in",
            OverlapRole::Out => "out",
        }
    }
}

/// One resolved crossfade interval in project timeline frames.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OverlapTransition {
    pub outgoing_clip_id: String,
    pub incoming_clip_id: String,
    pub kind: EffectKind,
    pub start_frame: i64,
    pub end_frame: i64,
    pub duration_frames: i64,
}

fn param_bool(params: &BTreeMap<String, serde_json::Value>, key: &str) -> Option<bool> {
    let v = params.get(key)?;
    if let Some(b) = v.as_bool() {
        return Some(b);
    }
    if let Some(n) = v.as_f64() {
        return Some(n != 0.0);
    }
    if let Some(s) = v.as_str() {
        return match s.trim().to_ascii_lowercase().as_str() {
            "true" | "1" | "on" | "yes" => Some(true),
            "false" | "0" | "off" | "no" => Some(false),
            _ => None,
        };
    }
    None
}

fn param_str<'a>(params: &'a BTreeMap<String, serde_json::Value>, key: &str) -> Option<&'a str> {
    params.get(key).and_then(|v| v.as_str())
}

fn param_f64(params: &BTreeMap<String, serde_json::Value>, keys: &[&str], default: f64) -> f64 {
    for key in keys {
        if let Some(v) = params.get(*key) {
            if let Some(n) = v.as_f64() {
                return n;
            }
            if let Some(s) = v.as_str() {
                if let Ok(n) = s.trim().parse::<f64>() {
                    return n;
                }
            }
        }
    }
    default
}

/// Param-level overlap detection shared with `effect_render.rs`/desktop preview.
pub fn is_overlap_params(params: &BTreeMap<String, serde_json::Value>) -> bool {
    if param_bool(params, OVERLAP_FLAG_KEY) == Some(true) {
        return true;
    }
    param_str(params, OVERLAP_TRANSITION_KEY).is_some_and(|t| {
        let t = t.trim();
        t.eq_ignore_ascii_case("crossDissolve") || t.eq_ignore_ascii_case("crossfade")
    })
}

pub fn role_from_params(params: &BTreeMap<String, serde_json::Value>) -> Option<OverlapRole> {
    match param_str(params, OVERLAP_ROLE_KEY)?.trim().to_ascii_lowercase().as_str() {
        "in" => Some(OverlapRole::In),
        "out" => Some(OverlapRole::Out),
        _ => None,
    }
}

pub fn partner_from_params(params: &BTreeMap<String, serde_json::Value>) -> Option<String> {
    param_str(params, OVERLAP_PARTNER_KEY)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

/// True when a fade layer belongs to the overlap-mode crossfade protocol.
pub fn is_overlap_layer(layer: &EffectLayer) -> bool {
    if !layer.effect_type.eq_ignore_ascii_case("fade") {
        return false;
    }
    is_overlap_params(&layer.params)
}

pub fn layer_role(layer: &EffectLayer) -> Option<OverlapRole> {
    role_from_params(&layer.params)
}

pub fn layer_partner(layer: &EffectLayer) -> Option<String> {
    partner_from_params(&layer.params)
}

pub fn clip_frame_range(clip: &Clip, fps: Fps) -> Option<(i64, i64)> {
    let start = clip
        .tl_range
        .start
        .frame_index_rounded(fps.num, fps.den)
        .ok()?;
    let end = clip
        .tl_range
        .end
        .frame_index_rounded(fps.num, fps.den)
        .ok()?;
    if end <= start {
        return None;
    }
    Some((start, end))
}

fn round6(v: f64) -> f64 {
    if !v.is_finite() {
        return 0.0;
    }
    (v * 1_000_000.0).round() / 1_000_000.0
}

fn fade_value(seconds: f64) -> serde_json::Value {
    let v = round6(seconds.max(0.0));
    if (v.fract()).abs() < 1e-9 {
        serde_json::Value::from(v as i64)
    } else {
        serde_json::Value::String(format!("{v}"))
    }
}

fn seconds_to_frames(sec: f64, fps: Fps) -> i64 {
    if !sec.is_finite() || sec <= 0.0 || fps.num == 0 {
        return 0;
    }
    let f = sec * (fps.num as f64) / (fps.den.max(1) as f64);
    f.round().max(0.0) as i64
}

fn layer_duration_frames(layer: &EffectLayer, role: OverlapRole, fps: Fps) -> i64 {
    let sec = match role {
        OverlapRole::Out => param_f64(
            &layer.params,
            &["fadeOutSeconds", "fade_out_seconds", "fadeOut"],
            0.0,
        ),
        OverlapRole::In => param_f64(
            &layer.params,
            &["fadeInSeconds", "fade_in_seconds", "fadeIn"],
            0.0,
        ),
    };
    seconds_to_frames(sec, fps)
}

/// Resolves every active paired video/audio crossfade in the project.
pub fn collect_overlap_transitions(project: &Project) -> Vec<OverlapTransition> {
    let fps = project.timeline.sequence.fps;
    let clips_by_id: BTreeMap<&str, &Clip> = project
        .timeline
        .clips
        .iter()
        .map(|c| (c.clip_id.as_str(), c))
        .collect();
    let mut out: Vec<OverlapTransition> = Vec::new();
    for clip in &project.timeline.clips {
        if !clip.enabled {
            continue;
        }
        let Some((a_start, a_end)) = clip_frame_range(clip, fps) else {
            continue;
        };
        for layer in &clip.effects {
            if !layer.enabled || layer.bypass || !is_overlap_layer(layer) {
                continue;
            }
            if layer_role(layer) != Some(OverlapRole::Out) {
                continue;
            }
            let Some(partner_id) = layer_partner(layer) else {
                continue;
            };
            let Some(partner) = clips_by_id.get(partner_id.as_str()).copied() else {
                continue;
            };
            if !partner.enabled {
                continue;
            }
            let Some((b_start, b_end)) = clip_frame_range(partner, fps) else {
                continue;
            };
            let Some(in_layer) = partner.effects.iter().find(|l| {
                l.enabled
                    && !l.bypass
                    && l.kind == layer.kind
                    && is_overlap_layer(l)
                    && layer_role(l) == Some(OverlapRole::In)
                    && layer_partner(l).as_deref() == Some(clip.clip_id.as_str())
            }) else {
                continue;
            };
            let overlap_start = a_start.max(b_start);
            let overlap_end = a_end.min(b_end);
            let overlap_len = overlap_end - overlap_start;
            if overlap_len <= 0 {
                continue;
            }
            let out_frames = layer_duration_frames(layer, OverlapRole::Out, fps);
            let in_frames = layer_duration_frames(in_layer, OverlapRole::In, fps);
            let requested = match (out_frames > 0, in_frames > 0) {
                (true, true) => out_frames.min(in_frames),
                (true, false) => out_frames,
                (false, true) => in_frames,
                (false, false) => overlap_len,
            };
            let duration_frames = requested.clamp(1, overlap_len);
            out.push(OverlapTransition {
                outgoing_clip_id: clip.clip_id.clone(),
                incoming_clip_id: partner.clip_id.clone(),
                kind: layer.kind,
                start_frame: overlap_start,
                end_frame: overlap_start + duration_frames,
                duration_frames,
            });
        }
    }
    out.sort_by(|a, b| {
        a.start_frame
            .cmp(&b.start_frame)
            .then(a.end_frame.cmp(&b.end_frame))
            .then(a.outgoing_clip_id.cmp(&b.outgoing_clip_id))
            .then(a.incoming_clip_id.cmp(&b.incoming_clip_id))
            .then((a.kind == EffectKind::Video).cmp(&(b.kind == EffectKind::Video)))
    });
    out.dedup();
    out
}

fn is_visual_clip(project: &Project, clip: &Clip) -> bool {
    let Some(track) = project
        .timeline
        .tracks
        .iter()
        .find(|t| t.track_id == clip.track_id)
    else {
        return false;
    };
    if track.kind == TrackKind::Subtitle || !project.is_track_output_active(track) {
        return false;
    }
    let Some(asset) = project.assets.iter().find(|a| a.asset_id == clip.asset_id) else {
        return false;
    };
    if !matches!(asset.media_kind, MediaKind::Video | MediaKind::Image) {
        return false;
    }
    if asset.media_kind == MediaKind::Video
        && is_audio_kind(track.kind)
        && clip.audio_link.linked_audio_clip_id.is_some()
    {
        return false;
    }
    true
}

fn is_audio_only_clip(project: &Project, clip: &Clip) -> bool {
    let Some(track) = project
        .timeline
        .tracks
        .iter()
        .find(|t| t.track_id == clip.track_id)
    else {
        return false;
    };
    if track.kind == TrackKind::Subtitle || !project.is_track_output_active(track) {
        return false;
    }
    project
        .assets
        .iter()
        .find(|a| a.asset_id == clip.asset_id)
        .is_some_and(|a| a.media_kind == MediaKind::Audio)
}

fn unique_layer_id(base: &str, used: &mut BTreeSet<String>) -> String {
    if used.insert(base.to_string()) {
        return base.to_string();
    }
    let mut n = 2usize;
    loop {
        let candidate = format!("{base}-{n}");
        if used.insert(candidate.clone()) {
            return candidate;
        }
        n += 1;
    }
}

fn make_overlap_layer(
    id: String,
    kind: EffectKind,
    role: OverlapRole,
    partner_id: &str,
    duration_seconds: f64,
) -> EffectLayer {
    let mut params: BTreeMap<String, serde_json::Value> = BTreeMap::new();
    let (fade_in, fade_out) = match role {
        OverlapRole::In => (fade_value(duration_seconds), serde_json::Value::from(0)),
        OverlapRole::Out => (serde_json::Value::from(0), fade_value(duration_seconds)),
    };
    params.insert("fadeInSeconds".into(), fade_in);
    params.insert("fadeOutSeconds".into(), fade_out);
    params.insert("curve".into(), serde_json::Value::String("linear".into()));
    params.insert(OVERLAP_FLAG_KEY.into(), serde_json::Value::Bool(true));
    params.insert(
        OVERLAP_ROLE_KEY.into(),
        serde_json::Value::String(role.as_str().into()),
    );
    params.insert(
        OVERLAP_PARTNER_KEY.into(),
        serde_json::Value::String(partner_id.to_string()),
    );
    params.insert(
        OVERLAP_TRANSITION_KEY.into(),
        serde_json::Value::String(
            if kind == EffectKind::Video {
                "crossDissolve".into()
            } else {
                "crossfade".into()
            },
        ),
    );
    params.insert(
        OVERLAP_DURATION_KEY.into(),
        fade_value(duration_seconds),
    );
    EffectLayer {
        id,
        kind,
        effect_type: "fade".into(),
        enabled: true,
        bypass: false,
        params,
    }
}

fn pair_overlaps(project: &Project) -> Vec<(usize, usize, i64, i64, i64)> {
    // (outgoing_idx, incoming_idx, overlap_start, overlap_end, overlap_frames)
    let fps = project.timeline.sequence.fps;
    let mut clips: Vec<(usize, i64, i64)> = project
        .timeline
        .clips
        .iter()
        .enumerate()
        .filter(|(_, c)| c.enabled)
        .filter_map(|(i, c)| clip_frame_range(c, fps).map(|(s, e)| (i, s, e)))
        .collect();
    clips.sort_by(|a, b| {
        a.1.cmp(&b.1)
            .then(a.2.cmp(&b.2))
            .then(project.timeline.clips[a.0].clip_id.cmp(&project.timeline.clips[b.0].clip_id))
    });
    let mut out = Vec::new();
    for i in 0..clips.len() {
        for j in (i + 1)..clips.len() {
            let (ai, a_s, a_e) = clips[i];
            let (bi, b_s, b_e) = clips[j];
            let start = a_s.max(b_s);
            let end = a_e.min(b_e);
            if end <= start {
                continue;
            }
            let a = &project.timeline.clips[ai];
            let b = &project.timeline.clips[bi];
            let a_visual = is_visual_clip(project, a);
            let b_visual = is_visual_clip(project, b);
            let visual_pair = a_visual && b_visual;
            // Audio-only stems on different tracks (e.g. master + guide) are
            // independent layers, not edits to the same clip row; only pair
            // overlapping audio-only clips on the same track.
            let audio_pair = !visual_pair
                && a.track_id == b.track_id
                && is_audio_only_clip(project, a)
                && is_audio_only_clip(project, b);
            if !visual_pair && !audio_pair {
                continue;
            }
            // Keep a deterministic chronological order; same-start ties fall back to clip id.
            let (out_idx, in_idx) = if (a.tl_range.start.num, &a.clip_id)
                <= (b.tl_range.start.num, &b.clip_id)
            {
                (ai, bi)
            } else {
                (bi, ai)
            };
            out.push((out_idx, in_idx, start, end, end - start));
        }
    }
    out
}

/// Rebuilds all overlap-mode crossfade layers from the current clip ranges.
/// Non-overlap layers are preserved in their existing order; overlap layers are
/// appended deterministically. No source media or clip ranges are modified.
pub fn sync_overlap_layers(project: &mut Project) {
    let fps = project.timeline.sequence.fps;
    let pairs = pair_overlaps(project);

    // Remove existing overlap layers while preserving all other layers/order.
    let mut used: Vec<BTreeSet<String>> = Vec::with_capacity(project.timeline.clips.len());
    for clip in &mut project.timeline.clips {
        clip.effects.retain(|l| !is_overlap_layer(l));
        used.push(clip.effects.iter().map(|l| l.id.clone()).collect());
    }

    for (out_idx, in_idx, _start, _end, overlap_frames) in pairs {
        let duration_seconds =
            round6(overlap_frames as f64 * fps.den as f64 / fps.num.max(1) as f64);
        if duration_seconds <= 0.0 {
            continue;
        }
        let out_id = project.timeline.clips[out_idx].clip_id.clone();
        let in_id = project.timeline.clips[in_idx].clip_id.clone();
        let out_visual = is_visual_clip(project, &project.timeline.clips[out_idx]);
        let in_visual = is_visual_clip(project, &project.timeline.clips[in_idx]);
        let mut kinds: Vec<EffectKind> = Vec::new();
        if out_visual && in_visual {
            kinds.push(EffectKind::Video);
            kinds.push(EffectKind::Audio);
        } else {
            kinds.push(EffectKind::Audio);
        }
        for kind in kinds {
            let kind_tag = if kind == EffectKind::Video { "v" } else { "a" };
            let out_layer_id = unique_layer_id(
                &format!("fx-ovl-{kind_tag}-out-{}", sanitize_id(&in_id)),
                &mut used[out_idx],
            );
            let in_layer_id = unique_layer_id(
                &format!("fx-ovl-{kind_tag}-in-{}", sanitize_id(&out_id)),
                &mut used[in_idx],
            );
            let out_layer =
                make_overlap_layer(out_layer_id, kind, OverlapRole::Out, &in_id, duration_seconds);
            let in_layer =
                make_overlap_layer(in_layer_id, kind, OverlapRole::In, &out_id, duration_seconds);
            project.timeline.clips[out_idx].effects.push(out_layer);
            project.timeline.clips[in_idx].effects.push(in_layer);
        }
    }
}

fn sanitize_id(raw: &str) -> String {
    let out: String = raw
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' })
        .collect();
    if out.is_empty() { "clip".into() } else { out }
}

/// Sets overlap mode and syncs (on) or disables (off) overlap crossfade layers.
/// Disabling keeps the layers/params in place so re-enabling is non-destructive.
pub fn set_overlap_mode(project: &mut Project, enabled: bool) {
    project.timeline.overlap_mode = enabled;
    if enabled {
        for clip in &mut project.timeline.clips {
            for layer in &mut clip.effects {
                if is_overlap_layer(layer) {
                    layer.enabled = true;
                }
            }
        }
        sync_overlap_layers(project);
    } else {
        for clip in &mut project.timeline.clips {
            for layer in &mut clip.effects {
                if is_overlap_layer(layer) {
                    layer.enabled = false;
                }
            }
        }
    }
}

/// Removes overlap crossfade layers from selected clips (or all clips when empty).
pub fn clear_overlap_layers(project: &mut Project, clip_ids: &[String]) {
    for clip in &mut project.timeline.clips {
        if clip_ids.is_empty() || clip_ids.iter().any(|id| id == &clip.clip_id) {
            clip.effects.retain(|l| !is_overlap_layer(l));
        }
    }
}

/// Re-enables and syncs overlap layers when the project is in overlap mode.
pub fn sync_if_overlap_mode(project: &mut Project) {
    if project.timeline.overlap_mode {
        sync_overlap_layers(project);
    }
}

/// Helper used by preview/export to check whether a clip has an active overlap
/// layer of the given kind and role.
pub fn find_overlap_layer<'a>(
    clip: &'a Clip,
    kind: EffectKind,
    role: OverlapRole,
) -> Option<&'a EffectLayer> {
    clip.effects.iter().find(|l| {
        l.enabled
            && !l.bypass
            && l.kind == kind
            && is_overlap_layer(l)
            && layer_role(l) == Some(role)
    })
}

/// Fallback overlap interval from layer params (used by external recipes that
/// only pass clip_frames without timeline start/end context).
pub fn layer_overlap_span_seconds(layer: &EffectLayer) -> Option<(f64, f64)> {
    let start = params_f64(&layer.params, &[OVERLAP_START_KEY], -1.0);
    let dur = params_f64(&layer.params, &[OVERLAP_DURATION_KEY], -1.0);
    if start >= 0.0 && dur > 0.0 {
        Some((start, dur))
    } else {
        None
    }
}

fn params_f64(params: &BTreeMap<String, serde_json::Value>, keys: &[&str], default: f64) -> f64 {
    param_f64(params, keys, default)
}

/// Parses canonical fade length seconds from a layer's role-specific key.
pub fn overlap_layer_seconds(layer: &EffectLayer, role: OverlapRole) -> f64 {
    match role {
        OverlapRole::Out => param_f64(
            &layer.params,
            &["fadeOutSeconds", "fade_out_seconds", "fadeOut"],
            0.0,
        ),
        OverlapRole::In => param_f64(
            &layer.params,
            &["fadeInSeconds", "fade_in_seconds", "fadeIn"],
            0.0,
        ),
    }
    .max(0.0)
}

/// Converts a rational timeline time to rounded project frames (utility for tests).
pub fn time_to_frame(t: RationalTime, fps: Fps) -> i64 {
    t.frame_index_rounded(fps.num, fps.den).unwrap_or(t.num)
}

#[cfg(test)]
mod tests {
    use super::*;
    use montacut_ir::model::{
        AudioLink, ClipOrigin, CreatedBy, Markers, MediaAsset, OutputPolicy, PoolStatus, Project,
        SCHEMA_VERSION, Sequence, SequenceKind, SyncParent, TimelineState, Track, Transform,
    };
    use montacut_ir::time::{Speed, TimeRange};

    fn frames(a: i64, b: i64) -> TimeRange {
        TimeRange::new(
            RationalTime::frames(a, 30),
            RationalTime::frames(b, 30),
        )
        .unwrap()
    }

    fn mk_project() -> Project {
        let fps = Fps { num: 30, den: 1 };
        let sequence = Sequence {
            sequence_id: "seq".into(),
            name: "t".into(),
            kind: SequenceKind::Mv,
            width: 320,
            height: 180,
            aspect_ratio: "16:9".into(),
            fps,
            audio_sample_rate: 48_000,
            color_space: "bt709".into(),
            target_duration: RationalTime::frames(105, 30),
            origin_binding: None,
            template_version: None,
            output_policy: OutputPolicy {
                allowed_audio_roles: vec![],
                embedded_audio_allowed: true,
            },
        };
        let asset = |id: &str, rel: &str| MediaAsset {
            asset_id: id.into(),
            rel_path: rel.into(),
            content_sha256: "00".repeat(32),
            media_kind: MediaKind::Video,
            role: montacut_ir::model::AssetRole::Drama,
            sub_role: None,
            source_part_id: None,
            pool_status: PoolStatus::ActiveValid,
            quarantine_reason: None,
            stream_timebase: 30,
            source_start: RationalTime::frames(0, 30),
            duration: RationalTime::frames(60, 30),
            embedded_audio_present: true,
            vfr_pts_map: None,
            proxy_map_ref: None,
            status: montacut_ir::model::AssetStatus::Online,
            rights_note: "test".into(),
        };
        let clip = |id: &str, asset_id: &str, a: i64, b: i64| Clip {
            clip_id: id.into(),
            track_id: "trk_v1".into(),
            asset_id: asset_id.into(),
            role_hint: Some(montacut_ir::model::AssetRole::Drama),
            sub_role_hint: None,
            src_range: frames(0, b - a),
            tl_range: frames(a, b),
            speed: Speed::ONE,
            speed_approved: true,
            freeze_pad_frames: 0,
            freeze_pad_approved: false,
            enabled: true,
            transform: Transform::identity(),
            audio_link: AudioLink {
                linked_audio_clip_id: None,
                gain_milli_db: 0,
                muted: false,
                l_cut_offset: RationalTime::frames(0, 30),
                audio_tail_range: None,
            },
            sync_parent: SyncParent {
                parent_clip_id: None,
                offset: RationalTime::frames(0, 30),
            },
            transition_in: None,
            transition_out: None,
            speed_ramp: None,
            origin: ClipOrigin {
                created_by: CreatedBy::Human,
                created_at_rev: 0,
                split_from_clip_id: None,
            },
            effects: Vec::new(),
        };
        Project {
            schema_version: SCHEMA_VERSION.into(),
            project_id: "proj".into(),
            current_rev: 0,
            audit_seq: 0,
            active_branch_id: None,
            assets: vec![asset("ast_a", "a.mp4"), asset("ast_b", "b.mp4")],
            segment_tags: vec![],
            timeline: TimelineState {
                overlap_mode: false,
                sequence,
                tracks: vec![Track {
                    track_id: "trk_v1".into(),
                    kind: TrackKind::VideoPrimary,
                    order: 0,
                    magnetic_mode: false,
                    muted: false,
                    solo: false,
                    export_enabled: true,
                }],
                clips: vec![clip("clp_a", "ast_a", 0, 60), clip("clp_b", "ast_b", 45, 105)],
                subtitles: vec![],
                markers: Markers {
                    beat_grid_status: montacut_ir::model::BeatGridStatus::Missing,
                    beats: vec![],
                    song_sections: vec![],
                    vocal_sync_anchors: vec![],
                    dialogue_segments: vec![],
                    dialogue_pauses: vec![],
                    reversal_points: vec![],
                },
            },
            lock_table: vec![],
            cumulative_protected_set: montacut_ir::model::CumulativeProtectedSet {
                as_of_rev: 0,
                protected_lock_id_set: vec![],
                entries: vec![],
            },
            marker_layer: Default::default(),
        }
    }

    #[test]
    fn set_overlap_mode_syncs_and_disables_without_destroying_layers() {
        let mut p = mk_project();
        set_overlap_mode(&mut p, true);
        assert!(p.timeline.overlap_mode);
        let a = &p.timeline.clips[0];
        let b = &p.timeline.clips[1];
        assert!(a.effects.iter().any(|l| l.kind == EffectKind::Video && layer_role(l) == Some(OverlapRole::Out)));
        assert!(a.effects.iter().any(|l| l.kind == EffectKind::Audio && layer_role(l) == Some(OverlapRole::Out)));
        assert!(b.effects.iter().any(|l| l.kind == EffectKind::Video && layer_role(l) == Some(OverlapRole::In)));
        let trs = collect_overlap_transitions(&p);
        assert_eq!(trs.len(), 2);
        assert_eq!(trs[0].start_frame, 45);
        assert_eq!(trs[0].end_frame, 60);
        let layer_count = a.effects.len();
        set_overlap_mode(&mut p, false);
        assert!(!p.timeline.overlap_mode);
        assert_eq!(p.timeline.clips[0].effects.len(), layer_count);
        assert!(p.timeline.clips[0].effects.iter().all(|l| !l.enabled));
        assert!(collect_overlap_transitions(&p).is_empty());
    }
}
