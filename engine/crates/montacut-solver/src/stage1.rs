//! Stage 1: Deterministic local beat/offset/tag preparation, PCM WAV onset extraction,
//! and quarantine/minimum-tag qualification gate.

use montacut_ir::model::{
    AssetRole, AssetStatus, Beat, BeatGridStatus, BeatKind, Id, MarkerSource, MediaAsset,
    MediaKind, PoolStatus, Project, SegmentTag, Usability, VocalSyncAnchor,
};
use montacut_ir::time::{Fps, RationalTime, TimeRange};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as FmtWrite;
use std::fs;
use std::path::Path;

use crate::SolverError;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct EnergyPoint {
    pub frame: i64,
    pub energy_milli: u16,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Stage1Overrides {
    #[serde(default)]
    pub beat_offset_frames: i64,
    #[serde(default)]
    pub manual_beats: Vec<Beat>,
    #[serde(default)]
    pub delete_beat_ids: Vec<Id>,
    #[serde(default)]
    pub vocal_anchor_overrides: Vec<VocalSyncAnchor>,
    #[serde(default)]
    pub segment_tag_overrides: Vec<SegmentTag>,
    #[serde(default)]
    pub require_explicit_tags: bool,
    /// Optional energy curve (integer-normalized) used by the solver to make
    /// high-energy sections cut shorter and low-energy sections cut longer.
    #[serde(default)]
    pub energy_curve: Vec<EnergyPoint>,
    /// 0..=1000 strength for energy-aware cut duration adjustment.
    #[serde(default)]
    pub energy_strength_milli: u16,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExcludedSourceReason {
    QuarantinedAsset,
    UnusableTag,
    MissingAsset,
    PoolExcluded,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExcludedSourceRecord {
    pub asset_id: Id,
    pub tag_id: Option<Id>,
    pub reason: ExcludedSourceReason,
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EligibleSegment {
    pub segment_key: String,
    pub asset_id: Id,
    pub tag_id: Option<Id>,
    pub role: AssetRole,
    pub sub_role: Option<String>,
    pub src_range: TimeRange,
    pub src_start_frame: i64,
    pub src_end_frame: i64,
    pub duration_frames: i64,
    pub confidence_ppm: i64,
    pub human_verified: bool,
    pub embedded_audio_present: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Stage1Context {
    pub prepared_project: Project,
    pub eligible_segments: Vec<EligibleSegment>,
    pub excluded_sources: Vec<ExcludedSourceRecord>,
    pub wav_beats_generated: usize,
    pub beat_grid_unverified: bool,
    pub stage1_sha256: String,
    pub energy_curve: Vec<EnergyPoint>,
    pub energy_strength_milli: u16,
}

fn to_frame(t: &RationalTime, fps: Fps) -> Result<i64, SolverError> {
    t.frame_index(fps.num, fps.den)
        .map_err(|e| SolverError::InvalidInput(format!("time conversion error: {e}")))
}

fn frames_t(frame: i64, fps: Fps) -> RationalTime {
    RationalTime::new(frame, fps.num, fps.den)
}

/// Deterministic pure-Rust 16-bit PCM WAV parser and integer energy-flux beat candidate extractor.
fn extract_beats_from_pcm_wav(
    wav_path: &Path,
    fps: Fps,
    target_duration_frames: i64,
) -> Result<Vec<Beat>, SolverError> {
    let bytes = fs::read(wav_path)
        .map_err(|e| SolverError::Io(format!("read wav {}: {e}", wav_path.display())))?;
    if bytes.len() < 44 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err(SolverError::InvalidInput(format!(
            "unsupported WAV header in {}",
            wav_path.display()
        )));
    }

    let mut pos = 12usize;
    let mut audio_format: Option<u16> = None;
    let mut channels: Option<u16> = None;
    let mut sample_rate: Option<u32> = None;
    let mut bits_per_sample: Option<u16> = None;
    let mut pcm_data: Option<&[u8]> = None;

    while pos + 8 <= bytes.len() {
        let chunk_id = &bytes[pos..pos + 4];
        let chunk_size = u32::from_le_bytes([
            bytes[pos + 4],
            bytes[pos + 5],
            bytes[pos + 6],
            bytes[pos + 7],
        ]) as usize;
        let data_start = pos + 8;
        let data_end = data_start.saturating_add(chunk_size).min(bytes.len());
        if chunk_id == b"fmt " && data_start + 16 <= data_end {
            audio_format = Some(u16::from_le_bytes([bytes[data_start], bytes[data_start + 1]]));
            channels = Some(u16::from_le_bytes([
                bytes[data_start + 2],
                bytes[data_start + 3],
            ]));
            sample_rate = Some(u32::from_le_bytes([
                bytes[data_start + 4],
                bytes[data_start + 5],
                bytes[data_start + 6],
                bytes[data_start + 7],
            ]));
            bits_per_sample = Some(u16::from_le_bytes([
                bytes[data_start + 14],
                bytes[data_start + 15],
            ]));
        } else if chunk_id == b"data" {
            pcm_data = Some(&bytes[data_start..data_end]);
        }
        // Chunks are word-aligned (even byte boundary)
        let advance = chunk_size + (chunk_size & 1);
        pos = data_start.saturating_add(advance);
    }

    let fmt = audio_format.ok_or_else(|| SolverError::InvalidInput("WAV missing fmt chunk".into()))?;
    let ch = channels.unwrap_or(1).max(1) as usize;
    let sr = sample_rate.unwrap_or(48_000).max(1) as i128;
    let bps = bits_per_sample.unwrap_or(16);
    let data = pcm_data.ok_or_else(|| SolverError::InvalidInput("WAV missing data chunk".into()))?;

    if fmt != 1 || bps != 16 {
        return Err(SolverError::InvalidInput(format!(
            "WAV must be 16-bit PCM (got fmt={fmt}, bps={bps})"
        )));
    }
    if target_duration_frames <= 0 || fps.num == 0 || fps.den == 0 {
        return Ok(Vec::new());
    }

    let bytes_per_sample_frame = ch * 2;
    let total_audio_frames = data.len() / bytes_per_sample_frame;
    if total_audio_frames == 0 {
        return Ok(Vec::new());
    }

    let frame_count = target_duration_frames as usize;
    let mut frame_energy = vec![0u64; frame_count];
    for (sample_idx, chunk) in data.chunks_exact(bytes_per_sample_frame).enumerate() {
        let video_f = ((sample_idx as i128) * (fps.num as i128)) / (sr * (fps.den as i128));
        if video_f < 0 || video_f >= target_duration_frames as i128 {
            continue;
        }
        let mut amp_sum = 0u64;
        for c in 0..ch {
            let s = i16::from_le_bytes([chunk[c * 2], chunk[c * 2 + 1]]);
            amp_sum += (s as i32).unsigned_abs() as u64;
        }
        frame_energy[video_f as usize] = frame_energy[video_f as usize].saturating_add(amp_sum);
    }

    if frame_count < 3 {
        return Ok(Vec::new());
    }

    let mut flux = vec![0u64; frame_count];
    for i in 1..frame_count {
        flux[i] = frame_energy[i].saturating_sub(frame_energy[i - 1]);
    }

    let total_flux: u64 = flux.iter().copied().sum();
    if total_flux == 0 {
        return Ok(Vec::new());
    }

    let min_gap_frames = (((fps.num as i64) * 120) / (1000 * (fps.den as i64))).max(3) as usize;
    let global_floor = (total_flux / (frame_count as u64)).max(1);
    let mut beats = Vec::new();
    let mut last_beat_f: Option<usize> = None;

    for f in 1..(frame_count - 1) {
        if flux[f] < flux[f - 1] || flux[f] < flux[f + 1] || flux[f] == 0 {
            continue;
        }
        let w_start = f.saturating_sub(6);
        let w_end = (f + 7).min(frame_count);
        let w_len = (w_end - w_start) as u64;
        let w_sum: u64 = flux[w_start..w_end].iter().copied().sum();
        let local_mean = w_sum / w_len.max(1);

        // Peak must exceed 1.5x local mean and global floor (pure integer math)
        if flux[f].saturating_mul(2) > local_mean.saturating_mul(3).saturating_add(global_floor) {
            if let Some(prev) = last_beat_f
                && f.saturating_sub(prev) < min_gap_frames
            {
                continue;
            }
            last_beat_f = Some(f);
            beats.push(Beat {
                beat_id: format!("beat_auto_{f:06}"),
                kind: BeatKind::DownbeatGrid,
                time: frames_t(f as i64, fps),
                bar_index: None,
                beat_in_bar: None,
                is_downbeat: Some(true),
                cut_intent: true,
                source: MarkerSource::Auto,
                human_verified: false,
            });
        }
    }

    Ok(beats)
}

/// Buffered length-prefixed canonical SHA-256 hasher for Stage 1 inputs/outputs.
/// Streams directly into SHA-256 in 8 KiB chunks without allocating a `serde_json::Value` DOM
/// or issuing per-token unbuffered hash updates.
struct CanonHasher {
    hasher: Sha256,
    buf: [u8; 8192],
    len: usize,
}

impl CanonHasher {
    fn new(domain: &[u8]) -> Self {
        let mut h = Self {
            hasher: Sha256::new(),
            buf: [0u8; 8192],
            len: 0,
        };
        h.bytes(domain);
        h
    }

    #[inline]
    fn flush_buf(&mut self) {
        if self.len > 0 {
            self.hasher.update(&self.buf[..self.len]);
            self.len = 0;
        }
    }

    #[inline]
    fn raw(&mut self, data: &[u8]) {
        if data.len() > self.buf.len() - self.len {
            self.flush_buf();
            if data.len() >= self.buf.len() {
                self.hasher.update(data);
                return;
            }
        }
        self.buf[self.len..self.len + data.len()].copy_from_slice(data);
        self.len += data.len();
    }

    #[inline]
    fn u8(&mut self, v: u8) {
        self.raw(&[v]);
    }

    #[inline]
    fn bool(&mut self, v: bool) {
        self.u8(u8::from(v));
    }

    #[inline]
    fn u32(&mut self, v: u32) {
        self.raw(&v.to_le_bytes());
    }

    #[inline]
    fn i64(&mut self, v: i64) {
        self.raw(&v.to_le_bytes());
    }

    #[inline]
    fn usize(&mut self, v: usize) {
        self.raw(&(v as u64).to_le_bytes());
    }

    #[inline]
    fn bytes(&mut self, b: &[u8]) {
        self.usize(b.len());
        self.raw(b);
    }

    #[inline]
    fn str(&mut self, s: &str) {
        self.bytes(s.as_bytes());
    }

    #[inline]
    fn opt_str(&mut self, s: Option<&str>) {
        match s {
            Some(v) => {
                self.u8(1);
                self.str(v);
            }
            None => self.u8(0),
        }
    }

    #[inline]
    fn opt_i64(&mut self, v: Option<i64>) {
        match v {
            Some(x) => {
                self.u8(1);
                self.i64(x);
            }
            None => self.u8(0),
        }
    }

    #[inline]
    fn opt_bool(&mut self, v: Option<bool>) {
        match v {
            Some(x) => {
                self.u8(1);
                self.bool(x);
            }
            None => self.u8(0),
        }
    }

    #[inline]
    fn rtime(&mut self, t: &RationalTime) {
        self.i64(t.num);
        self.u32(t.timebase);
        self.u32(t.rate_den);
    }

    #[inline]
    fn trange(&mut self, r: &TimeRange) {
        self.rtime(&r.start);
        self.rtime(&r.end);
    }

    fn finalize_prefixed_hex(mut self) -> String {
        self.flush_buf();
        let digest = self.hasher.finalize();
        const HEX: &[u8; 16] = b"0123456789abcdef";
        let mut out = String::with_capacity(7 + 64);
        out.push_str("sha256:");
        for &b in digest.as_slice() {
            out.push(HEX[(b >> 4) as usize] as char);
            out.push(HEX[(b & 0x0f) as usize] as char);
        }
        out
    }
}

fn compute_stage1_sha256(
    prepared: &Project,
    sorted_assets: &[&MediaAsset],
    eligible_segments: &[EligibleSegment],
    excluded_sources: &[ExcludedSourceRecord],
) -> String {
    let mut h = CanonHasher::new(b"montacut-stage1-canon-v2");
    h.str(&prepared.schema_version);
    h.str(&prepared.project_id);
    h.i64(prepared.current_rev);
    h.i64(prepared.audit_seq);
    h.opt_str(prepared.active_branch_id.as_deref());

    let seq = &prepared.timeline.sequence;
    h.str(&seq.sequence_id);
    h.str(&seq.name);
    h.str(seq.kind.as_str());
    h.u32(seq.width);
    h.u32(seq.height);
    h.str(&seq.aspect_ratio);
    h.u32(seq.fps.num);
    h.u32(seq.fps.den);
    h.u32(seq.audio_sample_rate);
    h.str(&seq.color_space);
    h.rtime(&seq.target_duration);
    h.bool(seq.output_policy.embedded_audio_allowed);
    let mut allowed_roles: Vec<&str> = seq
        .output_policy
        .allowed_audio_roles
        .iter()
        .map(AssetRole::as_str)
        .collect();
    allowed_roles.sort_unstable();
    h.usize(allowed_roles.len());
    for role in allowed_roles {
        h.str(role);
    }

    let mut tracks: Vec<&_> = prepared.timeline.tracks.iter().collect();
    tracks.sort_by(|a, b| a.track_id.as_bytes().cmp(b.track_id.as_bytes()));
    h.usize(tracks.len());
    for t in tracks {
        h.str(&t.track_id);
        h.str(t.kind.as_str());
        h.u32(t.order);
        h.bool(t.magnetic_mode);
        h.bool(t.muted);
        h.bool(t.export_enabled);
    }

    let mut clips: Vec<&_> = prepared.timeline.clips.iter().collect();
    clips.sort_by(|a, b| a.clip_id.as_bytes().cmp(b.clip_id.as_bytes()));
    h.usize(clips.len());
    for c in clips {
        h.str(&c.clip_id);
        h.str(&c.track_id);
        h.str(&c.asset_id);
        h.opt_str(c.role_hint.as_ref().map(AssetRole::as_str));
        h.opt_str(c.sub_role_hint.as_deref());
        h.trange(&c.src_range);
        h.trange(&c.tl_range);
        h.i64(c.speed.num);
        h.u32(c.speed.den);
        h.bool(c.speed_approved);
        h.u32(c.freeze_pad_frames);
        h.bool(c.freeze_pad_approved);
        h.bool(c.audio_link.muted);
        h.i64(c.audio_link.gain_milli_db);
        h.rtime(&c.audio_link.l_cut_offset);
        h.opt_str(c.audio_link.linked_audio_clip_id.as_deref());
        h.opt_str(c.sync_parent.parent_clip_id.as_deref());
        h.rtime(&c.sync_parent.offset);
        h.bool(c.transition_in.is_some());
        h.bool(c.transition_out.is_some());
        h.bool(c.speed_ramp.is_some());
    }

    let mut subs: Vec<&_> = prepared.timeline.subtitles.iter().collect();
    subs.sort_by(|a, b| a.subtitle_id.as_bytes().cmp(b.subtitle_id.as_bytes()));
    h.usize(subs.len());
    for s in subs {
        h.str(&s.subtitle_id);
        h.str(&s.track_id);
        h.trange(&s.tl_range);
        h.str(&s.text);
        h.str(&s.language);
        h.opt_str(s.font_sha256.as_deref());
    }

    let m = &prepared.timeline.markers;
    h.str(m.beat_grid_status.as_str());
    h.usize(m.beats.len());
    for b in &m.beats {
        h.str(&b.beat_id);
        h.str(b.kind.as_str());
        h.rtime(&b.time);
        h.opt_i64(b.bar_index);
        h.opt_i64(b.beat_in_bar);
        h.opt_bool(b.is_downbeat);
        h.bool(b.cut_intent);
        h.str(b.source.as_str());
        h.bool(b.human_verified);
    }

    let mut sections: Vec<&_> = m.song_sections.iter().collect();
    sections.sort_by(|a, b| a.section_id.as_bytes().cmp(b.section_id.as_bytes()));
    h.usize(sections.len());
    for s in sections {
        h.str(&s.section_id);
        h.str(&s.label);
        h.trange(&s.tl_range);
        h.str(&s.evidence_source);
    }

    let mut anchors: Vec<&_> = m.vocal_sync_anchors.iter().collect();
    anchors.sort_by(|a, b| a.anchor_id.as_bytes().cmp(b.anchor_id.as_bytes()));
    h.usize(anchors.len());
    for a in anchors {
        h.str(&a.anchor_id);
        h.str(&a.asset_id);
        h.rtime(&a.src_time);
        h.rtime(&a.song_time);
        h.str(&a.phoneme_or_lyric);
        h.u32(a.quality_tolerance_frames);
        h.str(a.verified_by.as_str());
        h.str(&a.verification_note);
    }

    let mut dialogues: Vec<&_> = m.dialogue_segments.iter().collect();
    dialogues.sort_by(|a, b| a.segment_id.as_bytes().cmp(b.segment_id.as_bytes()));
    h.usize(dialogues.len());
    for d in dialogues {
        h.str(&d.segment_id);
        h.str(&d.speaker_id);
        h.trange(&d.tl_range);
    }

    let mut pauses: Vec<&_> = m.dialogue_pauses.iter().collect();
    pauses.sort_by(|a, b| a.pause_id.as_bytes().cmp(b.pause_id.as_bytes()));
    h.usize(pauses.len());
    for d in pauses {
        h.str(&d.pause_id);
        h.trange(&d.tl_range);
        h.u32(d.min_frames);
    }

    let mut reversals: Vec<&_> = m.reversal_points.iter().collect();
    reversals.sort_by(|a, b| a.point_id.as_bytes().cmp(b.point_id.as_bytes()));
    h.usize(reversals.len());
    for r in reversals {
        h.str(&r.point_id);
        h.rtime(&r.first_frame_time);
    }

    let mut locks: Vec<&_> = prepared.lock_table.iter().collect();
    locks.sort_by(|a, b| a.lock_id.as_bytes().cmp(b.lock_id.as_bytes()));
    h.usize(locks.len());
    for l in locks {
        h.str(&l.lock_id);
        h.str(l.lock_code.as_str());
        h.str(l.lock_type.as_str());
        h.str(l.strength.as_str());
        h.trange(&l.scope.tl_range);
        let mut lock_tracks: Vec<&str> = l.scope.track_ids.iter().map(String::as_str).collect();
        lock_tracks.sort_unstable();
        h.usize(lock_tracks.len());
        for tid in lock_tracks {
            h.str(tid);
        }
        let mut lock_clips: Vec<&str> = l.scope.clip_ids.iter().map(String::as_str).collect();
        lock_clips.sort_unstable();
        h.usize(lock_clips.len());
        for cid in lock_clips {
            h.str(cid);
        }
        h.u32(l.constraints.tolerance_frames);
        h.bool(l.constraints.preserve_clip_id);
        h.opt_str(l.constraints.sync_policy.as_ref().map(|s| s.as_str()));
    }

    let cps = &prepared.cumulative_protected_set;
    h.i64(cps.as_of_rev);
    let mut cps_entries: Vec<&_> = cps.entries.iter().collect();
    cps_entries.sort_by(|a, b| a.lock_id.as_bytes().cmp(b.lock_id.as_bytes()));
    h.usize(cps_entries.len());
    for e in cps_entries {
        h.str(&e.lock_id);
        h.i64(e.since_rev);
        h.str(e.strength.as_str());
        h.str(&e.frame_fingerprint);
    }

    h.usize(sorted_assets.len());
    for a in sorted_assets {
        h.str(&a.asset_id);
        h.str(&a.rel_path);
        h.str(&a.content_sha256);
        h.str(a.media_kind.as_str());
        h.str(a.role.as_str());
        h.opt_str(a.sub_role.as_deref());
        h.opt_str(a.source_part_id.as_deref());
        h.str(a.pool_status.as_str());
        h.opt_str(a.quarantine_reason.as_ref().map(|q| q.as_str()));
        h.u32(a.stream_timebase);
        h.rtime(&a.source_start);
        h.rtime(&a.duration);
        h.bool(a.embedded_audio_present);
        h.str(a.status.as_str());
    }

    let mut sorted_tags: Vec<&SegmentTag> = prepared.segment_tags.iter().collect();
    sorted_tags.sort_by(|a, b| a.tag_id.as_bytes().cmp(b.tag_id.as_bytes()));
    h.usize(sorted_tags.len());
    for t in sorted_tags {
        h.str(&t.tag_id);
        h.str(&t.asset_id);
        h.trange(&t.src_range);
        h.str(t.tier.as_str());
        h.str(t.role.as_str());
        h.opt_str(t.sub_role.as_deref());
        h.str(t.usability.as_str());
        h.opt_str(t.unusable_reason.as_ref().map(|q| q.as_str()));
        h.str(&t.category);
        h.str(&t.value);
        h.rtime(&t.evidence_time);
        h.i64(t.confidence_ppm);
        h.bool(t.human_verified);
    }

    h.usize(eligible_segments.len());
    for s in eligible_segments {
        h.str(&s.segment_key);
        h.str(&s.asset_id);
        h.opt_str(s.tag_id.as_deref());
        h.str(s.role.as_str());
        h.opt_str(s.sub_role.as_deref());
        h.i64(s.src_start_frame);
        h.i64(s.src_end_frame);
        h.i64(s.duration_frames);
        h.i64(s.confidence_ppm);
        h.bool(s.human_verified);
        h.bool(s.embedded_audio_present);
    }

    h.usize(excluded_sources.len());
    for e in excluded_sources {
        h.str(&e.asset_id);
        h.opt_str(e.tag_id.as_deref());
        let reason_code = match e.reason {
            ExcludedSourceReason::QuarantinedAsset => 1u8,
            ExcludedSourceReason::UnusableTag => 2u8,
            ExcludedSourceReason::MissingAsset => 3u8,
            ExcludedSourceReason::PoolExcluded => 4u8,
        };
        h.u8(reason_code);
        h.str(&e.detail);
    }

    h.finalize_prefixed_hex()
}

/// Executes Stage 1 preparation on a clone of `project`, returning `Stage1Context`.
/// The caller's `project` is never mutated.
pub fn prepare_stage1(
    project: &Project,
    master_wav_path: Option<&Path>,
    overrides: &Stage1Overrides,
) -> Result<Stage1Context, SolverError> {
    let mut prepared = project.clone();
    let fps = prepared.timeline.sequence.fps;
    if fps.num == 0 || fps.den == 0 {
        return Err(SolverError::InvalidInput("sequence fps has zero component".into()));
    }
    let target_frames = to_frame(&prepared.timeline.sequence.target_duration, fps)?;

    // 1. Delete requested beats
    if !overrides.delete_beat_ids.is_empty() {
        let del_set: BTreeSet<&str> = overrides.delete_beat_ids.iter().map(String::as_str).collect();
        prepared
            .timeline
            .markers
            .beats
            .retain(|b| !del_set.contains(b.beat_id.as_str()));
    }

    // 2. Apply beat offset frames deterministically
    if overrides.beat_offset_frames != 0 {
        let mut shifted = Vec::with_capacity(prepared.timeline.markers.beats.len());
        for mut b in prepared.timeline.markers.beats.drain(..) {
            if let Ok(cur_f) = to_frame(&b.time, fps) {
                let nf = cur_f + overrides.beat_offset_frames;
                if nf >= 0 && nf <= target_frames {
                    b.time = frames_t(nf, fps);
                    shifted.push(b);
                }
            }
        }
        prepared.timeline.markers.beats = shifted;
    }

    // 3. Local WAV onset extraction when beat_grid_status == Missing
    let mut wav_beats_generated = 0usize;
    let mut beat_grid_unverified =
        prepared.timeline.markers.beat_grid_status != BeatGridStatus::CompleteFrozen;
    if let Some(wav_p) = master_wav_path
        && prepared.timeline.markers.beat_grid_status == BeatGridStatus::Missing
    {
        let extracted = extract_beats_from_pcm_wav(wav_p, fps, target_frames)?;
        wav_beats_generated = extracted.len();
        if !extracted.is_empty() {
            prepared.timeline.markers.beats.extend(extracted);
            prepared.timeline.markers.beat_grid_status = BeatGridStatus::PartialCuesOnly;
            beat_grid_unverified = true;
        }
    }

    // 4. Upsert beat overrides (keep each beat's human_verified flag so
    // auto-injected analysis beats stay unverified).
    if !overrides.manual_beats.is_empty() {
        let mut by_id: BTreeMap<String, Beat> = prepared
            .timeline
            .markers
            .beats
            .drain(..)
            .map(|b| (b.beat_id.clone(), b))
            .collect();
        for mb in overrides.manual_beats.clone() {
            by_id.insert(mb.beat_id.clone(), mb);
        }
        prepared.timeline.markers.beats = by_id.into_values().collect();
    }

    prepared.timeline.markers.beats.sort_by(|a, b| {
        let af = to_frame(&a.time, fps).unwrap_or(i64::MAX);
        let bf = to_frame(&b.time, fps).unwrap_or(i64::MAX);
        af.cmp(&bf).then_with(|| a.beat_id.cmp(&b.beat_id))
    });

    // 5. Upsert vocal anchor overrides
    if !overrides.vocal_anchor_overrides.is_empty() {
        let mut by_id: BTreeMap<String, VocalSyncAnchor> = prepared
            .timeline
            .markers
            .vocal_sync_anchors
            .drain(..)
            .map(|a| (a.anchor_id.clone(), a))
            .collect();
        for anc in overrides.vocal_anchor_overrides.clone() {
            by_id.insert(anc.anchor_id.clone(), anc);
        }
        prepared.timeline.markers.vocal_sync_anchors = by_id.into_values().collect();
        prepared
            .timeline
            .markers
            .vocal_sync_anchors
            .sort_by(|a, b| {
                let af = to_frame(&a.song_time, fps).unwrap_or(i64::MAX);
                let bf = to_frame(&b.song_time, fps).unwrap_or(i64::MAX);
                af.cmp(&bf).then_with(|| a.anchor_id.cmp(&b.anchor_id))
            });
    }

    // 6. Upsert segment tag overrides
    if !overrides.segment_tag_overrides.is_empty() {
        let mut by_id: BTreeMap<String, SegmentTag> = prepared
            .segment_tags
            .drain(..)
            .map(|t| (t.tag_id.clone(), t))
            .collect();
        for tag in overrides.segment_tag_overrides.clone() {
            by_id.insert(tag.tag_id.clone(), tag);
        }
        prepared.segment_tags = by_id.into_values().collect();
        prepared
            .segment_tags
            .sort_by(|a, b| a.asset_id.cmp(&b.asset_id).then_with(|| a.tag_id.cmp(&b.tag_id)));
    }

    // 7. Quarantine & Minimum-Tag Qualification Gate
    // Sort assets once and index tags by sorted asset slot to eliminate dual BTreeMaps and Vec clones.
    let mut sorted_assets: Vec<&MediaAsset> = prepared.assets.iter().collect();
    sorted_assets.sort_by(|a, b| a.asset_id.cmp(&b.asset_id));

    let mut tags_by_asset: Vec<Vec<&SegmentTag>> = vec![Vec::new(); sorted_assets.len()];
    let mut excluded_sources = Vec::new();

    for tag in &prepared.segment_tags {
        let idx = sorted_assets.partition_point(|a| a.asset_id.as_str() < tag.asset_id.as_str());
        if idx >= sorted_assets.len() || sorted_assets[idx].asset_id != tag.asset_id {
            excluded_sources.push(ExcludedSourceRecord {
                asset_id: tag.asset_id.clone(),
                tag_id: Some(tag.tag_id.clone()),
                reason: ExcludedSourceReason::MissingAsset,
                detail: "segment tag references unknown asset_id".into(),
            });
            continue;
        }
        tags_by_asset[idx].push(tag);
    }

    let mut eligible_segments = Vec::with_capacity(prepared.segment_tags.len());

    for (asset_idx, &asset) in sorted_assets.iter().enumerate() {
        if asset.media_kind != MediaKind::Video {
            continue;
        }
        if asset.status != AssetStatus::Online {
            excluded_sources.push(ExcludedSourceRecord {
                asset_id: asset.asset_id.clone(),
                tag_id: None,
                reason: ExcludedSourceReason::MissingAsset,
                detail: format!("asset status is {}", asset.status.as_str()),
            });
            continue;
        }
        if asset.pool_status != PoolStatus::ActiveValid {
            let reason = match asset.pool_status {
                PoolStatus::UnusableQuarantined | PoolStatus::ReferenceIsolated => {
                    ExcludedSourceReason::QuarantinedAsset
                }
                PoolStatus::ReserveUnselected => ExcludedSourceReason::PoolExcluded,
                PoolStatus::ActiveValid => unreachable!(),
            };
            excluded_sources.push(ExcludedSourceRecord {
                asset_id: asset.asset_id.clone(),
                tag_id: None,
                reason,
                detail: format!("pool_status is {}", asset.pool_status.as_str()),
            });
            continue;
        }

        let asset_start_f = match to_frame(&asset.source_start, fps) {
            Ok(f) => f,
            Err(_) => {
                excluded_sources.push(ExcludedSourceRecord {
                    asset_id: asset.asset_id.clone(),
                    tag_id: None,
                    reason: ExcludedSourceReason::PoolExcluded,
                    detail: "asset source_start not aligned to sequence fps".into(),
                });
                continue;
            }
        };
        let asset_dur_f = match to_frame(&asset.duration, fps) {
            Ok(f) if f > 0 => f,
            _ => {
                excluded_sources.push(ExcludedSourceRecord {
                    asset_id: asset.asset_id.clone(),
                    tag_id: None,
                    reason: ExcludedSourceReason::PoolExcluded,
                    detail: "asset duration invalid or non-positive".into(),
                });
                continue;
            }
        };
        let asset_end_f = asset_start_f + asset_dur_f;

        let asset_seg_start = eligible_segments.len();
        let asset_tags = &mut tags_by_asset[asset_idx];
        if !asset_tags.is_empty() {
            if asset_tags.len() > 1 {
                asset_tags.sort_by(|a, b| a.tag_id.cmp(&b.tag_id));
            }
            for &tag in asset_tags.iter() {
                if tag.usability == Usability::Unusable {
                    excluded_sources.push(ExcludedSourceRecord {
                        asset_id: asset.asset_id.clone(),
                        tag_id: Some(tag.tag_id.clone()),
                        reason: ExcludedSourceReason::UnusableTag,
                        detail: format!(
                            "tag usability=unusable ({})",
                            tag.unusable_reason
                                .map(|r| r.as_str())
                                .unwrap_or("unspecified")
                        ),
                    });
                    continue;
                }
                if tag.src_range.check().is_err() {
                    excluded_sources.push(ExcludedSourceRecord {
                        asset_id: asset.asset_id.clone(),
                        tag_id: Some(tag.tag_id.clone()),
                        reason: ExcludedSourceReason::PoolExcluded,
                        detail: "tag src_range is empty or reversed".into(),
                    });
                    continue;
                }
                let (Ok(ts), Ok(te)) = (
                    to_frame(&tag.src_range.start, fps),
                    to_frame(&tag.src_range.end, fps),
                ) else {
                    excluded_sources.push(ExcludedSourceRecord {
                        asset_id: asset.asset_id.clone(),
                        tag_id: Some(tag.tag_id.clone()),
                        reason: ExcludedSourceReason::PoolExcluded,
                        detail: "tag src_range not aligned to sequence fps".into(),
                    });
                    continue;
                };
                if ts < asset_start_f || te > asset_end_f || te <= ts {
                    excluded_sources.push(ExcludedSourceRecord {
                        asset_id: asset.asset_id.clone(),
                        tag_id: Some(tag.tag_id.clone()),
                        reason: ExcludedSourceReason::PoolExcluded,
                        detail: format!(
                            "tag src_range [{ts},{te}) exceeds asset bounds [{asset_start_f},{asset_end_f})"
                        ),
                    });
                    continue;
                }
                let mut segment_key =
                    String::with_capacity(asset.asset_id.len() + tag.tag_id.len() + 20);
                let _ = write!(&mut segment_key, "{}:{ts}..{te}:{}", asset.asset_id, tag.tag_id);
                eligible_segments.push(EligibleSegment {
                    segment_key,
                    asset_id: asset.asset_id.clone(),
                    tag_id: Some(tag.tag_id.clone()),
                    role: tag.role,
                    sub_role: tag.sub_role.clone().or_else(|| asset.sub_role.clone()),
                    src_range: TimeRange {
                        start: frames_t(ts, fps),
                        end: frames_t(te, fps),
                    },
                    src_start_frame: ts,
                    src_end_frame: te,
                    duration_frames: te - ts,
                    confidence_ppm: tag.confidence_ppm,
                    human_verified: tag.human_verified,
                    embedded_audio_present: asset.embedded_audio_present,
                });
            }
            if eligible_segments.len() - asset_seg_start > 1 {
                eligible_segments[asset_seg_start..].sort_by(|a, b| {
                    a.src_start_frame
                        .cmp(&b.src_start_frame)
                        .then_with(|| a.src_end_frame.cmp(&b.src_end_frame))
                        .then_with(|| a.segment_key.cmp(&b.segment_key))
                });
            }
        } else if !overrides.require_explicit_tags {
            let mut segment_key = String::with_capacity(asset.asset_id.len() + 26);
            let _ = write!(
                &mut segment_key,
                "{}:{asset_start_f}..{asset_end_f}:asset",
                asset.asset_id
            );
            eligible_segments.push(EligibleSegment {
                segment_key,
                asset_id: asset.asset_id.clone(),
                tag_id: None,
                role: asset.role,
                sub_role: asset.sub_role.clone(),
                src_range: TimeRange {
                    start: frames_t(asset_start_f, fps),
                    end: frames_t(asset_end_f, fps),
                },
                src_start_frame: asset_start_f,
                src_end_frame: asset_end_f,
                duration_frames: asset_dur_f,
                confidence_ppm: 500_000,
                human_verified: false,
                embedded_audio_present: asset.embedded_audio_present,
            });
        } else {
            excluded_sources.push(ExcludedSourceRecord {
                asset_id: asset.asset_id.clone(),
                tag_id: None,
                reason: ExcludedSourceReason::PoolExcluded,
                detail: "require_explicit_tags enabled and asset has 0 segment tags".into(),
            });
        }
    }

    let eligible_is_sorted = eligible_segments.windows(2).all(|w| {
        w[0].asset_id
            .cmp(&w[1].asset_id)
            .then_with(|| w[0].src_start_frame.cmp(&w[1].src_start_frame))
            .then_with(|| w[0].src_end_frame.cmp(&w[1].src_end_frame))
            .then_with(|| w[0].segment_key.cmp(&w[1].segment_key))
            != std::cmp::Ordering::Greater
    });
    if !eligible_is_sorted {
        eligible_segments.sort_by(|a, b| {
            a.asset_id
                .cmp(&b.asset_id)
                .then_with(|| a.src_start_frame.cmp(&b.src_start_frame))
                .then_with(|| a.src_end_frame.cmp(&b.src_end_frame))
                .then_with(|| a.segment_key.cmp(&b.segment_key))
        });
    }
    excluded_sources.sort_by(|a, b| {
        a.asset_id
            .cmp(&b.asset_id)
            .then_with(|| a.tag_id.cmp(&b.tag_id))
            .then_with(|| a.reason.cmp(&b.reason))
    });

    let stage1_sha256 = compute_stage1_sha256(
        &prepared,
        &sorted_assets,
        &eligible_segments,
        &excluded_sources,
    );

    let mut energy_curve = overrides.energy_curve.clone();
    energy_curve.sort_by_key(|p| p.frame);
    energy_curve.dedup_by_key(|p| p.frame);

    Ok(Stage1Context {
        prepared_project: prepared,
        eligible_segments,
        excluded_sources,
        wav_beats_generated,
        beat_grid_unverified,
        stage1_sha256,
        energy_curve,
        energy_strength_milli: overrides.energy_strength_milli.min(1000),
    })
}
