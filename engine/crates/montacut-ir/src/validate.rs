//! Declarative validator: INV-01~04, source length, grids and output policy.
//! It reads no files and renders nothing; it checks declared references only.

use crate::canon::{SET_KEYS, to_value};
use crate::framemap::is_video_kind;
use crate::model::*;
use crate::time::{RationalTime, TimeError, TimeRange};
use serde_json::Value;
use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum ViolationKind {
    SchemaVersion,
    DuplicateId,
    ZeroDenominator,
    TimeOverflow,
    ZeroLengthRange,
    ReversedRange,
    SourceOverrun,
    SourceLengthMismatch,
    OffGrid,
    OutsideSequence,
    TrackOverlap,
    UnknownReference,
    TrackKindMismatch,
    UnusableOrIsolated,
    AssetOffline,
    GuideAudioLeak,
    AudioSourceNotAllowed,
    UnapprovedSpeed,
    InvalidSpeed,
    FreezePadUnapproved,
    LockShape,
    ProtectedSetMismatch,
    AllowedRangesNotDisjoint,
    RecipeMismatch,
}

impl ViolationKind {
    pub fn as_str(&self) -> &'static str {
        use ViolationKind::*;
        match self {
            SchemaVersion => "SCHEMA_VERSION",
            DuplicateId => "DUPLICATE_ID",
            ZeroDenominator => "ZERO_DENOMINATOR",
            TimeOverflow => "TIME_OVERFLOW",
            ZeroLengthRange => "ZERO_LENGTH_RANGE",
            ReversedRange => "REVERSED_RANGE",
            SourceOverrun => "SOURCE_OVERRUN",
            SourceLengthMismatch => "SOURCE_LENGTH_MISMATCH",
            OffGrid => "OFF_GRID",
            OutsideSequence => "OUTSIDE_SEQUENCE",
            TrackOverlap => "TRACK_OVERLAP",
            UnknownReference => "UNKNOWN_REFERENCE",
            TrackKindMismatch => "TRACK_KIND_MISMATCH",
            UnusableOrIsolated => "CONFLICT_UNUSABLE_OR_ISOLATED",
            AssetOffline => "CONFLICT_ASSET_OFFLINE",
            GuideAudioLeak => "CONFLICT_GUIDE_AUDIO_LEAK",
            AudioSourceNotAllowed => "AUDIO_SOURCE_NOT_ALLOWED",
            UnapprovedSpeed => "CONFLICT_UNAPPROVED_SPEED",
            InvalidSpeed => "INVALID_SPEED",
            FreezePadUnapproved => "FREEZE_PAD_UNAPPROVED",
            LockShape => "LOCK_SHAPE",
            ProtectedSetMismatch => "PROTECTED_SET_MISMATCH",
            AllowedRangesNotDisjoint => "ALLOWED_RANGES_NOT_DISJOINT",
            RecipeMismatch => "RECIPE_MISMATCH",
        }
    }

    /// IR §5.3 code when the violation is one of the 13 diagnostics.
    pub fn conflict_code(&self) -> Option<ConflictCode> {
        match self {
            ViolationKind::UnusableOrIsolated => Some(ConflictCode::UnusableOrIsolated),
            ViolationKind::AssetOffline => Some(ConflictCode::AssetOffline),
            ViolationKind::GuideAudioLeak => Some(ConflictCode::GuideAudioLeak),
            ViolationKind::UnapprovedSpeed => Some(ConflictCode::UnapprovedSpeed),
            ViolationKind::TrackOverlap => Some(ConflictCode::GapOrDuration),
            _ => None,
        }
    }

    /// Output-policy diagnostics are enforced by the pre-render gate at render
    /// time; they are not structural corruption when a project is loaded or replayed.
    pub fn is_output_gate_only(self) -> bool {
        matches!(
            self,
            ViolationKind::AudioSourceNotAllowed | ViolationKind::GuideAudioLeak
        )
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Violation {
    pub kind: ViolationKind,
    /// JSON path with ids instead of positions, e.g. `/timeline/clips/clp_D/tl_range`.
    pub path: String,
    pub detail: String,
}

struct Ctx {
    out: Vec<Violation>,
}

impl Ctx {
    fn push(&mut self, kind: ViolationKind, path: impl Into<String>, detail: impl Into<String>) {
        self.out.push(Violation {
            kind,
            path: path.into(),
            detail: detail.into(),
        });
    }

    /// Report a time error; zero denominators are reported once by the JSON walk.
    fn time_err(&mut self, path: &str, e: TimeError) {
        match e {
            TimeError::ZeroDenominator => {}
            TimeError::Overflow => self.push(
                ViolationKind::TimeOverflow,
                path,
                "time arithmetic overflow",
            ),
            TimeError::EmptyRange => self.push(
                ViolationKind::ZeroLengthRange,
                path,
                "range has zero length",
            ),
            TimeError::ReversedRange => self.push(
                ViolationKind::ReversedRange,
                path,
                "range end precedes start",
            ),
            TimeError::NotRepresentable => self.push(
                ViolationKind::OffGrid,
                path,
                "value is not exactly representable",
            ),
            TimeError::BadDecimal => self.push(ViolationKind::OffGrid, path, "malformed decimal"),
        }
    }

    /// Checked range with positive duration. `false` means the range is unusable.
    fn range_ok(&mut self, path: &str, r: &TimeRange) -> bool {
        if let Err(e) = r.check() {
            self.time_err(path, e);
            return false;
        }
        if let Err(e) = r.duration() {
            self.time_err(path, e);
            return false;
        }
        true
    }
}

fn seg(map_key: &str, item: &Value, index: usize) -> String {
    if let Some((_, id)) = SET_KEYS.iter().find(|(k, _)| *k == map_key) {
        if let Some(s) = item.get(*id).and_then(Value::as_str) {
            return s.to_string();
        }
    }
    index.to_string()
}

fn walk_denominators(v: &Value, path: &str, key: &str, ctx: &mut Ctx) {
    match v {
        Value::Object(map) => {
            let zero = |k: &str| map.get(k).and_then(Value::as_u64) == Some(0);
            if map.contains_key("num") && map.contains_key("timebase") {
                if zero("timebase") {
                    ctx.push(
                        ViolationKind::ZeroDenominator,
                        format!("{path}/timebase"),
                        "timebase is zero",
                    );
                }
                if zero("rate_den") {
                    ctx.push(
                        ViolationKind::ZeroDenominator,
                        format!("{path}/rate_den"),
                        "rate_den is zero",
                    );
                }
            } else if map.len() == 2
                && map.contains_key("num")
                && map.contains_key("den")
                && zero("den")
            {
                ctx.push(
                    ViolationKind::ZeroDenominator,
                    format!("{path}/den"),
                    "denominator is zero",
                );
            }
            for (k, child) in map {
                walk_denominators(child, &format!("{path}/{k}"), k, ctx);
            }
        }
        Value::Array(items) => {
            for (i, it) in items.iter().enumerate() {
                walk_denominators(it, &format!("{path}/{}", seg(key, it, i)), key, ctx);
            }
        }
        _ => {}
    }
}

fn dup_check<'a>(ids: impl Iterator<Item = &'a String>, base: &str, ctx: &mut Ctx) {
    let mut seen = BTreeSet::new();
    for id in ids {
        if !seen.insert(id.clone()) {
            ctx.push(
                ViolationKind::DuplicateId,
                format!("{base}/{id}"),
                "duplicate id",
            );
        }
    }
}

fn asset_window_end(a: &MediaAsset) -> Result<RationalTime, TimeError> {
    a.source_start.add(&a.duration)
}

/// Validate a project against INV-01~04 and the IR 0.2.1 output policy.
pub fn validate_project(p: &Project) -> Vec<Violation> {
    let mut ctx = Ctx { out: Vec::new() };
    if p.schema_version != SCHEMA_VERSION {
        ctx.push(
            ViolationKind::SchemaVersion,
            "/schema_version",
            format!("expected {SCHEMA_VERSION}"),
        );
    }
    if let Ok(v) = to_value(p) {
        walk_denominators(&v, "", "", &mut ctx);
    }
    dup_check(p.assets.iter().map(|a| &a.asset_id), "/assets", &mut ctx);
    dup_check(
        p.timeline.tracks.iter().map(|t| &t.track_id),
        "/timeline/tracks",
        &mut ctx,
    );
    dup_check(
        p.timeline.clips.iter().map(|c| &c.clip_id),
        "/timeline/clips",
        &mut ctx,
    );
    dup_check(
        p.lock_table.iter().map(|l| &l.lock_id),
        "/lock_table",
        &mut ctx,
    );

    let assets: BTreeMap<&str, &MediaAsset> =
        p.assets.iter().map(|a| (a.asset_id.as_str(), a)).collect();
    let tracks: BTreeMap<&str, &Track> = p
        .timeline
        .tracks
        .iter()
        .map(|t| (t.track_id.as_str(), t))
        .collect();
    let any_solo = p.timeline.any_solo();
    let clip_ids: BTreeSet<&str> = p
        .timeline
        .clips
        .iter()
        .map(|c| c.clip_id.as_str())
        .collect();
    let seq = &p.timeline.sequence;
    let policy = &seq.output_policy;

    if seq.fps.num == 0 || seq.fps.den == 0 || seq.audio_sample_rate == 0 {
        ctx.push(
            ViolationKind::ZeroDenominator,
            "/timeline/sequence/fps",
            "fps or sample rate is zero",
        );
        return ctx.out;
    }
    for a in &p.assets {
        let base = format!("/assets/{}", a.asset_id);
        match asset_window_end(a) {
            Err(e) => ctx.time_err(&format!("{base}/duration"), e),
            Ok(_) => {
                if a.duration.num <= 0 {
                    ctx.push(
                        ViolationKind::ZeroLengthRange,
                        format!("{base}/duration"),
                        "asset duration must be positive",
                    );
                }
            }
        }
    }

    for c in &p.timeline.clips {
        let base = format!("/timeline/clips/{}", c.clip_id);
        let track = tracks.get(c.track_id.as_str()).copied();
        let asset = assets.get(c.asset_id.as_str()).copied();
        if track.is_none() {
            ctx.push(
                ViolationKind::UnknownReference,
                format!("{base}/track_id"),
                "unknown track",
            );
        }
        if asset.is_none() {
            ctx.push(
                ViolationKind::UnknownReference,
                format!("{base}/asset_id"),
                "unknown asset",
            );
        }
        for (field, id) in [
            (
                "audio_link/linked_audio_clip_id",
                &c.audio_link.linked_audio_clip_id,
            ),
            ("sync_parent/parent_clip_id", &c.sync_parent.parent_clip_id),
        ] {
            if let Some(id) = id {
                if !clip_ids.contains(id.as_str()) {
                    ctx.push(
                        ViolationKind::UnknownReference,
                        format!("{base}/{field}"),
                        "unknown clip",
                    );
                }
            }
        }

        if let Some(a) = asset {
            if a.pool_status != PoolStatus::ActiveValid {
                ctx.push(
                    ViolationKind::UnusableOrIsolated,
                    format!("{base}/asset_id"),
                    format!(
                        "asset {} is {}",
                        a.asset_id,
                        serde_json::to_string(&a.pool_status).unwrap_or_default()
                    ),
                );
            }
            if matches!(a.status, AssetStatus::Offline | AssetStatus::HashMismatch) {
                ctx.push(
                    ViolationKind::AssetOffline,
                    format!("{base}/asset_id"),
                    "asset is offline or hash mismatched",
                );
            }
        }
        if let (Some(t), Some(a)) = (track, asset) {
            // Every non-subtitle track is a combined audio+video track: it may
            // hold video/image clips and audio clips side by side. Only subtitle
            // tracks keep an exclusive media kind.
            let ok = match t.kind {
                TrackKind::Subtitle => a.media_kind == MediaKind::Subtitle,
                _ => matches!(
                    a.media_kind,
                    MediaKind::Video | MediaKind::Image | MediaKind::Audio
                ),
            };
            if !ok {
                ctx.push(
                    ViolationKind::TrackKindMismatch,
                    format!("{base}/asset_id"),
                    "asset kind does not fit the track",
                );
            }
            if a.media_kind == MediaKind::Audio
                && t.export_enabled
                && t.is_output_active(any_solo)
                && !t.kind.is_guide_audio()
                && !a.role.is_guide_audio()
                && !policy.allowed_audio_roles.contains(&a.role)
            {
                ctx.push(
                    ViolationKind::AudioSourceNotAllowed,
                    format!("{base}/asset_id"),
                    "audio role is not allowed for this sequence",
                );
            }
        }

        // Speed and freeze-pad approval.
        if c.speed.num <= 0 || c.speed.den == 0 {
            if c.speed.den != 0 {
                ctx.push(
                    ViolationKind::InvalidSpeed,
                    format!("{base}/speed"),
                    "speed must be positive",
                );
            }
        } else if !c.speed.is_one() && !c.speed_approved {
            ctx.push(
                ViolationKind::UnapprovedSpeed,
                format!("{base}/speed"),
                "speed differs from 1/1 without approval",
            );
        }
        if c.freeze_pad_frames > 0 && !c.freeze_pad_approved {
            ctx.push(
                ViolationKind::FreezePadUnapproved,
                format!("{base}/freeze_pad_frames"),
                "freeze padding without approval",
            );
        }

        // Time checks. A broken range stops further time checks of this clip.
        let tl_ok = ctx.range_ok(&format!("{base}/tl_range"), &c.tl_range);
        let src_ok = ctx.range_ok(&format!("{base}/src_range"), &c.src_range);
        if !(tl_ok && src_ok) {
            continue;
        }
        if let Some(a) = asset {
            let lo = a.source_start;
            match (
                c.src_range.start.cmp_time(&lo),
                asset_window_end(a).and_then(|hi| c.src_range.end.cmp_time(&hi)),
            ) {
                (Ok(lo_ord), Ok(hi_ord)) => {
                    if lo_ord == Ordering::Less {
                        ctx.push(
                            ViolationKind::SourceOverrun,
                            format!("{base}/src_range/start"),
                            "source range starts before the asset",
                        );
                    }
                    if hi_ord == Ordering::Greater {
                        ctx.push(
                            ViolationKind::SourceOverrun,
                            format!("{base}/src_range/end"),
                            "source range ends after the asset",
                        );
                    }
                }
                (Err(e), _) | (_, Err(e)) => ctx.time_err(&format!("{base}/src_range"), e),
            }
        }
        // Source length = timeline length x speed (exact, no rounding).
        if c.speed.num > 0 && c.speed.den > 0 {
            let lens = (|| -> Result<(crate::time::Ratio, crate::time::Ratio), TimeError> {
                let tl = c.tl_range.duration()?.seconds()?;
                let src = c.src_range.duration()?.seconds()?;
                Ok((src, tl.mul(c.speed.ratio()?)?))
            })();
            match lens {
                Ok((src, want)) => {
                    if src != want && c.freeze_pad_frames == 0 {
                        ctx.push(
                            ViolationKind::SourceLengthMismatch,
                            format!("{base}/src_range"),
                            "source length differs from timeline length x speed",
                        );
                    }
                }
                Err(e) => ctx.time_err(&format!("{base}/src_range"), e),
            }
        }
        // Grids and sequence bounds. The clip's asset kind decides the timeline
        // grid so combined tracks can carry both video and audio clips.
        if let Some(t) = track {
            let frame_grid = match asset {
                Some(a) => matches!(
                    a.media_kind,
                    MediaKind::Video | MediaKind::Image | MediaKind::Subtitle
                ),
                None => is_video_kind(t.kind) || t.kind == TrackKind::Subtitle,
            };
            if frame_grid {
                for (f, v) in [("start", &c.tl_range.start), ("end", &c.tl_range.end)] {
                    if let Err(e) = v.frame_index(seq.fps.num, seq.fps.den) {
                        ctx.time_err(&format!("{base}/tl_range/{f}"), e);
                    }
                }
            } else {
                for (f, v) in [("start", &c.tl_range.start), ("end", &c.tl_range.end)] {
                    if let Err(e) = v.samples_exact(seq.audio_sample_rate) {
                        ctx.time_err(&format!("{base}/tl_range/{f}"), e);
                    }
                }
            }
        }
        if let Some(a) = asset {
            if a.media_kind == MediaKind::Video {
                for (f, v) in [("start", &c.src_range.start), ("end", &c.src_range.end)] {
                    let r = v
                        .seconds()
                        .and_then(|s| {
                            s.mul(crate::time::Ratio::new(
                                a.duration.timebase as i128,
                                a.duration.rate_den as i128,
                            )?)
                        })
                        .and_then(|x| x.to_i64());
                    if let Err(e) = r {
                        ctx.time_err(&format!("{base}/src_range/{f}"), e);
                    }
                }
            }
        }
        if seq.target_duration.timebase != 0 && seq.target_duration.rate_den != 0 {
            if let Ok(Ordering::Greater) = c.tl_range.end.cmp_time(&seq.target_duration) {
                ctx.push(
                    ViolationKind::OutsideSequence,
                    format!("{base}/tl_range/end"),
                    "clip ends after the sequence",
                );
            }
        }
    }

    check_overlaps(p, &mut ctx);
    check_locks(p, &mut ctx);
    check_markers(p, &mut ctx);
    for s in &p.timeline.subtitles {
        let base = format!("/timeline/subtitles/{}", s.subtitle_id);
        if !tracks.contains_key(s.track_id.as_str()) {
            ctx.push(
                ViolationKind::UnknownReference,
                format!("{base}/track_id"),
                "unknown track",
            );
        }
        ctx.range_ok(&format!("{base}/tl_range"), &s.tl_range);
    }
    ctx.out
}

/// INV-04: no overlap on one track unless an approved transition covers it exactly.
fn check_overlaps(p: &Project, ctx: &mut Ctx) {
    let mut by_track: BTreeMap<&str, Vec<&Clip>> = BTreeMap::new();
    for c in &p.timeline.clips {
        if c.tl_range.check().is_ok() {
            by_track.entry(c.track_id.as_str()).or_default().push(c);
        }
    }
    for clips in by_track.values_mut() {
        // Sort by start time so non-overlapping clips only compare with their
        // immediate neighbor instead of all O(n^2) pairs (large timelines).
        clips.sort_by(|a, b| {
            a.tl_range
                .start
                .cmp_time(&b.tl_range.start)
                .unwrap_or(Ordering::Equal)
                .then_with(|| a.clip_id.cmp(&b.clip_id))
        });
        for (i, a) in clips.iter().enumerate() {
            for b in clips.iter().skip(i + 1) {
                match a.tl_range.end.cmp_time(&b.tl_range.start) {
                    Ok(Ordering::Less) | Ok(Ordering::Equal) => break,
                    Err(e) => {
                        ctx.time_err(&format!("/timeline/clips/{}/tl_range", a.clip_id), e);
                        break;
                    }
                    _ => {}
                }
                let inter = match a.tl_range.intersect(&b.tl_range) {
                    Ok(Some(x)) => x,
                    Ok(None) => continue,
                    Err(e) => {
                        ctx.time_err(&format!("/timeline/clips/{}/tl_range", a.clip_id), e);
                        continue;
                    }
                };
                let (earlier, later) = match a.tl_range.start.cmp_time(&b.tl_range.start) {
                    Ok(Ordering::Greater) => (*b, *a),
                    _ => (*a, *b),
                };
                let covered = later.transition_in.as_ref().is_some_and(|t| {
                    t.approved
                        && inter
                            .duration()
                            .ok()
                            .is_some_and(|d| d.cmp_time(&t.duration) == Ok(Ordering::Equal))
                });
                let overlap_mode_allowed = p.timeline.overlap_mode
                    || a.effects.iter().chain(b.effects.iter()).any(|l| {
                        l.effect_type.eq_ignore_ascii_case("fade")
                            && (l
                                .params
                                .get("overlapCrossfade")
                                .is_some_and(|v| v.as_bool() == Some(true) || v.as_str() == Some("true"))
                                || l
                                    .params
                                    .get("transition")
                                    .and_then(|v| v.as_str())
                                    .is_some_and(|t| {
                                        t.eq_ignore_ascii_case("crossDissolve")
                                            || t.eq_ignore_ascii_case("crossfade")
                                    }))
                    });
                if !covered && !overlap_mode_allowed {
                    ctx.push(
                        ViolationKind::TrackOverlap,
                        format!("/timeline/clips/{}/tl_range", later.clip_id),
                        format!(
                            "overlaps clip {} on one track without an approved transition",
                            earlier.clip_id
                        ),
                    );
                }
            }
        }
    }
}

fn check_locks(p: &Project, ctx: &mut Ctx) {
    let tracks: BTreeSet<&str> = p
        .timeline
        .tracks
        .iter()
        .map(|t| t.track_id.as_str())
        .collect();
    let clips: BTreeSet<&str> = p
        .timeline
        .clips
        .iter()
        .map(|c| c.clip_id.as_str())
        .collect();
    let anchors: BTreeSet<&str> = p
        .timeline
        .markers
        .vocal_sync_anchors
        .iter()
        .map(|a| a.anchor_id.as_str())
        .collect();
    for l in &p.lock_table {
        let base = format!("/lock_table/{}", l.lock_id);
        for t in &l.scope.track_ids {
            if !tracks.contains(t.as_str()) {
                ctx.push(
                    ViolationKind::UnknownReference,
                    format!("{base}/scope/track_ids"),
                    format!("unknown track {t}"),
                );
            }
        }
        for c in &l.scope.clip_ids {
            if !clips.contains(c.as_str()) {
                ctx.push(
                    ViolationKind::UnknownReference,
                    format!("{base}/scope/clip_ids"),
                    format!("unknown clip {c}"),
                );
            }
        }
        for a in &l.constraints.anchor_ids {
            if !anchors.contains(a.as_str()) {
                ctx.push(
                    ViolationKind::UnknownReference,
                    format!("{base}/constraints/anchor_ids"),
                    format!("unknown anchor {a}"),
                );
            }
        }
        ctx.range_ok(&format!("{base}/scope/tl_range"), &l.scope.tl_range);
        let shape_ok = match l.lock_code {
            LockCode::L05 => l.constraints.relative_anchor.is_some(),
            _ => l.constraints.relative_anchor.is_none(),
        } && (l.constraints.sync_policy != Some(SyncPolicy::PinnedFixed0f)
            || (l.constraints.tolerance_frames == 0 && l.strength == LockStrength::HardLock));
        if !shape_ok {
            ctx.push(
                ViolationKind::LockShape,
                base.clone(),
                "lock code, anchor or sync policy is inconsistent",
            );
        }
    }
    let cps = &p.cumulative_protected_set;
    let lock_by_id: BTreeMap<&str, &LockEntry> = p
        .lock_table
        .iter()
        .map(|l| (l.lock_id.as_str(), l))
        .collect();
    let in_set: BTreeSet<&str> = cps
        .protected_lock_id_set
        .iter()
        .map(String::as_str)
        .collect();
    let in_entries: BTreeSet<&str> = cps.entries.iter().map(|e| e.lock_id.as_str()).collect();
    if in_set != in_entries {
        ctx.push(
            ViolationKind::ProtectedSetMismatch,
            "/cumulative_protected_set/protected_lock_id_set",
            "id set and entries differ",
        );
    }
    for e in &cps.entries {
        match lock_by_id.get(e.lock_id.as_str()) {
            None => ctx.push(
                ViolationKind::UnknownReference,
                format!("/cumulative_protected_set/entries/{}", e.lock_id),
                "lock is not in the lock table",
            ),
            Some(l) if l.strength != e.strength => ctx.push(
                ViolationKind::ProtectedSetMismatch,
                format!("/cumulative_protected_set/entries/{}/strength", e.lock_id),
                "strength differs from lock table",
            ),
            _ => {}
        }
    }
}

fn check_markers(p: &Project, ctx: &mut Ctx) {
    let assets: BTreeSet<&str> = p.assets.iter().map(|a| a.asset_id.as_str()).collect();
    let m = &p.timeline.markers;
    for s in &m.song_sections {
        ctx.range_ok(
            &format!("/timeline/markers/song_sections/{}/tl_range", s.section_id),
            &s.tl_range,
        );
    }
    for a in &m.vocal_sync_anchors {
        if !assets.contains(a.asset_id.as_str()) {
            ctx.push(
                ViolationKind::UnknownReference,
                format!(
                    "/timeline/markers/vocal_sync_anchors/{}/asset_id",
                    a.anchor_id
                ),
                "unknown asset",
            );
        }
    }
    for d in &m.dialogue_segments {
        ctx.range_ok(
            &format!(
                "/timeline/markers/dialogue_segments/{}/tl_range",
                d.segment_id
            ),
            &d.tl_range,
        );
    }
    for d in &m.dialogue_pauses {
        ctx.range_ok(
            &format!("/timeline/markers/dialogue_pauses/{}/tl_range", d.pause_id),
            &d.tl_range,
        );
    }
}

/// Intent ranges must be sorted ascending and disjoint (IR §4.1).
pub fn validate_intent(intent: &EditIntent) -> Vec<Violation> {
    let mut ctx = Ctx { out: Vec::new() };
    for (i, r) in intent.allowed_ranges.iter().enumerate() {
        ctx.range_ok(&format!("/edit_intent/allowed_ranges/{i}"), r);
    }
    for (i, w) in intent.allowed_ranges.windows(2).enumerate() {
        if w[0].end.cmp_time(&w[1].start) == Ok(Ordering::Greater) {
            ctx.push(
                ViolationKind::AllowedRangesNotDisjoint,
                format!("/edit_intent/allowed_ranges/{}", i + 1),
                "ranges overlap or are out of order",
            );
        }
    }
    ctx.out
}

/// Candidate branches may reference only `active_valid` assets (INV-01).
pub fn validate_branch(p: &Project, b: &CandidateBranch) -> Vec<Violation> {
    let mut ctx = Ctx { out: Vec::new() };
    let assets: BTreeMap<&str, &MediaAsset> =
        p.assets.iter().map(|a| (a.asset_id.as_str(), a)).collect();
    for bundle in &b.bundles {
        ctx.range_ok(
            &format!("/candidate_branch/bundles/{}/tl_range", bundle.bundle_id),
            &bundle.tl_range,
        );
        for op in &bundle.ops {
            if let Some(id) = &op.new_asset_id {
                let path = format!(
                    "/candidate_branch/bundles/{}/ops/{}/new_asset_id",
                    bundle.bundle_id, op.op_id
                );
                match assets.get(id.as_str()) {
                    None => ctx.push(ViolationKind::UnknownReference, path, "unknown asset"),
                    Some(a) if a.pool_status != PoolStatus::ActiveValid => ctx.push(
                        ViolationKind::UnusableOrIsolated,
                        path,
                        "candidate uses an asset that is not active_valid",
                    ),
                    _ => {}
                }
            }
        }
    }
    ctx.out
}

/// A recipe may reference only `active_valid` assets and must match their hashes.
pub fn validate_recipe(p: &Project, r: &RenderRecipe) -> Vec<Violation> {
    let mut ctx = Ctx { out: Vec::new() };
    let assets: BTreeMap<&str, &MediaAsset> =
        p.assets.iter().map(|a| (a.asset_id.as_str(), a)).collect();
    for ra in &r.assets {
        let path = format!("/render_recipe/assets/{}", ra.asset_id);
        match assets.get(ra.asset_id.as_str()) {
            None => ctx.push(ViolationKind::UnknownReference, path, "unknown asset"),
            Some(a) => {
                if a.pool_status != PoolStatus::ActiveValid {
                    ctx.push(
                        ViolationKind::UnusableOrIsolated,
                        path.clone(),
                        "recipe uses an asset that is not active_valid",
                    );
                }
                if crate::normalize_content_hash(&a.content_sha256)
                    != crate::normalize_content_hash(&ra.content_sha256)
                {
                    ctx.push(
                        ViolationKind::RecipeMismatch,
                        format!("{path}/content_sha256"),
                        "hash differs from the asset list",
                    );
                }
            }
        }
    }
    if crate::canon::recipe_hash(r)
        .map(|h| h != r.recipe_hash)
        .unwrap_or(true)
    {
        ctx.push(
            ViolationKind::RecipeMismatch,
            "/render_recipe/recipe_hash",
            "recipe_hash does not match content",
        );
    }
    ctx.out
}
