//! Stage 1: Deterministic local beat/offset/tag preparation, PCM WAV onset extraction,
//! and quarantine/minimum-tag qualification gate.

use montacut_ir::canon::state_hash;
use montacut_ir::model::{
    AssetRole, AssetStatus, Beat, BeatGridStatus, BeatKind, Id, MarkerSource, MediaAsset,
    MediaKind, PoolStatus, Project, SegmentTag, Usability, VocalSyncAnchor,
};
use montacut_ir::time::{Fps, RationalTime, TimeRange};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::Write;
use std::path::Path;

use crate::SolverError;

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

/// Executes Stage 1 preparation on a clone of `project`, returning `Stage1Context`.
/// The caller's `project` is never mutated.
struct Sha256Writer(Sha256);

impl Write for Sha256Writer {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0.update(buf);
        Ok(buf.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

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

    // 4. Upsert manual beats (human_verified = true)
    if !overrides.manual_beats.is_empty() {
        let mut by_id: BTreeMap<String, Beat> = prepared
            .timeline
            .markers
            .beats
            .drain(..)
            .map(|b| (b.beat_id.clone(), b))
            .collect();
        for mut mb in overrides.manual_beats.clone() {
            mb.human_verified = true;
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
    let assets_by_id: BTreeMap<&str, &MediaAsset> = prepared
        .assets
        .iter()
        .map(|a| (a.asset_id.as_str(), a))
        .collect();
    let mut tags_by_asset: BTreeMap<&str, Vec<&SegmentTag>> = BTreeMap::new();
    let mut excluded_sources = Vec::new();

    for tag in &prepared.segment_tags {
        if !assets_by_id.contains_key(tag.asset_id.as_str()) {
            excluded_sources.push(ExcludedSourceRecord {
                asset_id: tag.asset_id.clone(),
                tag_id: Some(tag.tag_id.clone()),
                reason: ExcludedSourceReason::MissingAsset,
                detail: "segment tag references unknown asset_id".into(),
            });
            continue;
        }
        tags_by_asset
            .entry(tag.asset_id.as_str())
            .or_default()
            .push(tag);
    }

    let mut eligible_segments = Vec::new();

    let mut sorted_assets: Vec<&MediaAsset> = prepared.assets.iter().collect();
    sorted_assets.sort_by(|a, b| a.asset_id.cmp(&b.asset_id));

    for asset in sorted_assets {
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

        if let Some(asset_tags) = tags_by_asset.get(asset.asset_id.as_str()) {
            let mut sorted_tags = asset_tags.clone();
            sorted_tags.sort_by(|a, b| a.tag_id.cmp(&b.tag_id));
            for tag in sorted_tags {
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
                eligible_segments.push(EligibleSegment {
                    segment_key: format!("{}:{ts}..{te}:{}", asset.asset_id, tag.tag_id),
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
        } else if !overrides.require_explicit_tags {
            eligible_segments.push(EligibleSegment {
                segment_key: format!("{}:{asset_start_f}..{asset_end_f}:asset", asset.asset_id),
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

    eligible_segments.sort_by(|a, b| {
        a.asset_id
            .cmp(&b.asset_id)
            .then_with(|| a.src_start_frame.cmp(&b.src_start_frame))
            .then_with(|| a.src_end_frame.cmp(&b.src_end_frame))
            .then_with(|| a.segment_key.cmp(&b.segment_key))
    });
    excluded_sources.sort_by(|a, b| {
        a.asset_id
            .cmp(&b.asset_id)
            .then_with(|| a.tag_id.cmp(&b.tag_id))
            .then_with(|| a.reason.cmp(&b.reason))
    });

    // Stream canonical Stage 1 hash directly into SHA-256 to avoid building/cloning ~50k Value nodes.
    let state_digest = state_hash(&prepared)
        .map_err(|e| SolverError::Serialization(format!("canonical state_hash: {e}")))?;
    let mut sorted_assets: Vec<&MediaAsset> = prepared.assets.iter().collect();
    sorted_assets.sort_by(|a, b| a.asset_id.as_bytes().cmp(b.asset_id.as_bytes()));
    let mut sorted_tags: Vec<&SegmentTag> = prepared.segment_tags.iter().collect();
    sorted_tags.sort_by(|a, b| a.tag_id.as_bytes().cmp(b.tag_id.as_bytes()));

    #[derive(Serialize)]
    struct Stage1HashView<'a> {
        schema_version: &'a str,
        project_id: &'a str,
        current_rev: i64,
        audit_seq: i64,
        state_hash: &'a str,
        assets: &'a [&'a MediaAsset],
        segment_tags: &'a [&'a SegmentTag],
        eligible_segments: &'a [EligibleSegment],
        excluded_sources: &'a [ExcludedSourceRecord],
    }

    let view = Stage1HashView {
        schema_version: &prepared.schema_version,
        project_id: &prepared.project_id,
        current_rev: prepared.current_rev,
        audit_seq: prepared.audit_seq,
        state_hash: &state_digest,
        assets: &sorted_assets,
        segment_tags: &sorted_tags,
        eligible_segments: &eligible_segments,
        excluded_sources: &excluded_sources,
    };
    let mut writer = Sha256Writer(Sha256::new());
    serde_json::to_writer(&mut writer, &view)
        .map_err(|e| SolverError::Serialization(format!("stream stage1 hash: {e}")))?;
    let digest = writer.0.finalize();
    let hex: String = digest.as_slice().iter().map(|b| format!("{b:02x}")).collect();
    let stage1_sha256 = format!("sha256:{hex}");

    Ok(Stage1Context {
        prepared_project: prepared,
        eligible_segments,
        excluded_sources,
        wav_beats_generated,
        beat_grid_unverified,
        stage1_sha256,
    })
}
