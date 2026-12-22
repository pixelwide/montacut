//! Deterministic `ffprobe` inspection, streaming SHA-256 hashing, and manifest ingest.

use crate::vfr::{VfrInspection, inspect_video_vfr};
use crate::{MediaError, resolve_safe_media_path, run_tool};
use montacut_ir::model::{
    AssetRole, AssetStatus, MediaAsset, MediaKind, PoolStatus, QuarantineReason, Sequence,
};
use montacut_ir::time::{Fps, RationalTime};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VideoStreamMeta {
    pub stream_index: usize,
    pub codec_name: String,
    pub width: u32,
    pub height: u32,
    pub pix_fmt: Option<String>,
    pub color_space: Option<String>,
    pub color_transfer: Option<String>,
    pub color_primaries: Option<String>,
    pub stream_timebase: u32,
    pub r_frame_rate: Fps,
    pub avg_frame_rate: Fps,
    pub nb_frames: i64,
    pub has_b_frames: u32,
    pub is_vfr: bool,
    pub vfr_inspection: VfrInspection,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AudioStreamMeta {
    pub stream_index: usize,
    pub codec_name: String,
    pub sample_rate: u32,
    pub channels: u32,
    pub stream_timebase: u32,
    pub total_samples: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MediaProbeResult {
    pub path: PathBuf,
    pub byte_len: u64,
    pub content_sha256: String,
    pub format_name: String,
    pub video: Option<VideoStreamMeta>,
    pub audio: Option<AudioStreamMeta>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IngestManifestEntry {
    pub asset_id: String,
    pub rel_path: String,
    pub media_kind: MediaKind,
    pub role: AssetRole,
    pub sub_role: Option<String>,
    pub source_part_id: Option<String>,
    pub pool_status: PoolStatus,
    pub quarantine_reason: Option<QuarantineReason>,
    pub rights_note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IngestManifest {
    pub project_id: String,
    pub media_root: PathBuf,
    pub sequence: Sequence,
    pub entries: Vec<IngestManifestEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IngestReport {
    pub project_id: String,
    pub assets: Vec<MediaAsset>,
    pub probes: Vec<MediaProbeResult>,
}

#[derive(Debug, Deserialize)]
struct FfprobeOutput {
    format: Option<FfprobeFormat>,
    #[serde(default)]
    streams: Vec<FfprobeStream>,
}

#[derive(Debug, Deserialize)]
struct FfprobeFormat {
    #[serde(default)]
    format_name: String,
    duration: Option<String>,
}

#[derive(Debug, Deserialize)]
struct FfprobeStream {
    index: usize,
    codec_type: Option<String>,
    codec_name: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
    pix_fmt: Option<String>,
    color_space: Option<String>,
    color_transfer: Option<String>,
    color_primaries: Option<String>,
    time_base: Option<String>,
    r_frame_rate: Option<String>,
    avg_frame_rate: Option<String>,
    nb_frames: Option<String>,
    duration_ts: Option<i64>,
    duration: Option<String>,
    sample_rate: Option<String>,
    channels: Option<u32>,
    has_b_frames: Option<u32>,
    disposition: Option<FfprobeDisposition>,
}

#[derive(Debug, Deserialize, Default)]
struct FfprobeDisposition {
    attached_pic: Option<u32>,
}

/// Minimal video stream metadata for decoder registration without hashing or packet inspection.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VideoProbeInfo {
    pub width: u32,
    pub height: u32,
    pub r_frame_rate: Fps,
    pub nb_frames: i64,
}

#[derive(Debug, Deserialize)]
struct FfprobeVideoInfoOutput {
    #[serde(default)]
    streams: Vec<FfprobeVideoInfoStream>,
}

#[derive(Debug, Deserialize)]
struct FfprobeVideoInfoStream {
    width: Option<u32>,
    height: Option<u32>,
    r_frame_rate: Option<String>,
    nb_frames: Option<String>,
}

/// Probes only video dimensions/fps/frame count via `ffprobe -show_streams`.
/// Used by decoder registration on the import hot path; avoids re-reading the
/// whole file for SHA-256 and per-packet VFR inspection already done at ingest.
pub fn probe_video_info(path: &Path) -> Result<VideoProbeInfo, MediaError> {
    if !path.exists() {
        return Err(MediaError::FileNotFound(path.to_path_buf()));
    }
    let path_str = path
        .to_str()
        .ok_or_else(|| MediaError::Io(format!("non-UTF8 path: {}", path.display())))?;
    let out = run_tool(
        "ffprobe",
        &[
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=width,height,r_frame_rate,nb_frames",
            "-of",
            "json",
            path_str,
        ],
    )?;
    let parsed: FfprobeVideoInfoOutput = serde_json::from_slice(&out.stdout)
        .map_err(|e| MediaError::ProbeParse(format!("ffprobe video info JSON for {path_str}: {e}")))?;
    let st = parsed.streams.into_iter().next().ok_or_else(|| {
        MediaError::ProbeParse(format!("no video stream in {}", path.display()))
    })?;
    let width = st.width.unwrap_or(0);
    let height = st.height.unwrap_or(0);
    if width == 0 || height == 0 {
        return Err(MediaError::ProbeParse(format!(
            "video dimensions are zero in {}",
            path.display()
        )));
    }
    let r_frame_rate = st
        .r_frame_rate
        .as_deref()
        .and_then(|s| parse_ratio_pair(s, "r_frame_rate").ok())
        .filter(|(n, d)| *n > 0 && *d > 0)
        .map(|(n, d)| Fps { num: n, den: d })
        .unwrap_or(Fps { num: 1, den: 1 });
    let nb_frames = st
        .nb_frames
        .as_deref()
        .and_then(|s| if s == "N/A" { None } else { s.parse::<i64>().ok() })
        .unwrap_or(0);
    Ok(VideoProbeInfo {
        width,
        height,
        r_frame_rate,
        nb_frames,
    })
}

/// Computes lowercase hex SHA-256 via buffered streaming (no full-file allocation).
pub fn hash_file_streaming(path: &Path) -> Result<String, MediaError> {
    let f = File::open(path)?;
    let mut reader = BufReader::with_capacity(64 * 1024, f);
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = reader.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let digest = hasher.finalize();
    Ok(digest.iter().map(|b| format!("{b:02x}")).collect())
}

fn parse_ratio_pair(s: &str, label: &str) -> Result<(u32, u32), MediaError> {
    let (num_s, den_s) = s
        .split_once('/')
        .ok_or_else(|| MediaError::ProbeParse(format!("invalid {label} ratio '{s}'")))?;
    let num: u32 = num_s
        .parse()
        .map_err(|e| MediaError::ProbeParse(format!("invalid {label} numerator '{num_s}': {e}")))?;
    let den: u32 = den_s.parse().map_err(|e| {
        MediaError::ProbeParse(format!("invalid {label} denominator '{den_s}': {e}"))
    })?;
    if den == 0 {
        return Err(MediaError::ProbeParse(format!(
            "zero denominator in {label}: '{s}'"
        )));
    }
    Ok((num, den))
}

fn parse_stream_timebase_den(s: &str) -> Result<u32, MediaError> {
    let (num, den) = parse_ratio_pair(s, "time_base")?;
    if num == 1 {
        Ok(den)
    } else if num > 0 && den % num == 0 {
        Ok(den / num)
    } else {
        Err(MediaError::ProbeParse(format!(
            "unsupported non-unit time_base '{s}'"
        )))
    }
}

fn parse_fps_or_zero(s: Option<&str>, label: &str) -> Result<Fps, MediaError> {
    let raw = s.ok_or_else(|| MediaError::ProbeParse(format!("missing {label}")))?;
    let (num, den) = parse_ratio_pair(raw, label)?;
    Ok(Fps { num, den })
}

fn is_image_path(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|s| s.to_str())
            .map(|s| s.to_ascii_lowercase())
            .as_deref(),
        Some("png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "tiff" | "tif" | "heic" | "svg" | "avif")
    )
}

/// Probes a real local media file with `ffprobe` + streaming SHA-256 + VFR inspection.
pub fn probe_media_file(path: &Path) -> Result<MediaProbeResult, MediaError> {
    if !path.exists() {
        return Err(MediaError::FileNotFound(path.to_path_buf()));
    }
    let meta = std::fs::metadata(path)?;
    if !meta.is_file() {
        return Err(MediaError::PathEscape(format!(
            "not a regular file: {}",
            path.display()
        )));
    }
    let byte_len = meta.len();
    if byte_len == 0 {
        return Err(MediaError::EmptyFile(path.to_path_buf()));
    }

    let content_sha256 = hash_file_streaming(path)?;
    let image_file = is_image_path(path);
    let path_str = path
        .to_str()
        .ok_or_else(|| MediaError::Io(format!("non-UTF8 path: {}", path.display())))?;

    let out = run_tool(
        "ffprobe",
        &[
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-show_format",
            "-show_streams",
            "-of",
            "json",
            path_str,
        ],
    )?;

    let parsed: FfprobeOutput = serde_json::from_slice(&out.stdout)
        .map_err(|e| MediaError::ProbeParse(format!("ffprobe JSON for {path_str}: {e}")))?;

    let format_name = parsed
        .format
        .as_ref()
        .map(|f| f.format_name.clone())
        .unwrap_or_default();
    let format_duration = parsed.format.and_then(|f| f.duration);

    let mut video: Option<VideoStreamMeta> = None;
    let mut audio: Option<AudioStreamMeta> = None;

    for st in &parsed.streams {
        let is_attached_pic = st
            .disposition
            .as_ref()
            .and_then(|d| d.attached_pic)
            .unwrap_or(0)
            != 0;
        if is_attached_pic {
            continue;
        }
        match st.codec_type.as_deref() {
            Some("video") if video.is_none() => {
                let tb_raw = st.time_base.as_deref().ok_or_else(|| {
                    MediaError::ProbeParse("video stream missing time_base".into())
                })?;
                let stream_timebase = parse_stream_timebase_den(tb_raw)?;
                let mut r_frame_rate =
                    parse_fps_or_zero(st.r_frame_rate.as_deref(), "r_frame_rate")?;
                if image_file && r_frame_rate.num == 0 {
                    r_frame_rate = Fps { num: 1, den: 1 };
                }
                if r_frame_rate.num == 0 {
                    return Err(MediaError::ProbeParse(
                        "video stream has 0/D r_frame_rate".into(),
                    ));
                }
                let avg_frame_rate = st
                    .avg_frame_rate
                    .as_deref()
                    .and_then(|s| parse_ratio_pair(s, "avg_frame_rate").ok())
                    .map(|(n, d)| Fps { num: n, den: d })
                    .unwrap_or(r_frame_rate);

                let vfr_inspection = if image_file {
                    VfrInspection {
                        stream_timebase,
                        packets: Vec::new(),
                        vfr_pts_map: Vec::new(),
                        is_vfr: false,
                        total_duration_pts: 1,
                        nominal_fps: r_frame_rate,
                    }
                } else {
                    inspect_video_vfr(
                        path,
                        st.index,
                        stream_timebase,
                        r_frame_rate,
                        avg_frame_rate,
                    )?
                };

                let nb_frames = if image_file {
                    1
                } else {
                    match st.nb_frames.as_deref() {
                        Some(s) if s != "N/A" => s.parse::<i64>().map_err(|e| {
                            MediaError::ProbeParse(format!("invalid nb_frames '{s}': {e}"))
                        })?,
                        _ => vfr_inspection.packets.len() as i64,
                    }
                };

                let width = st
                    .width
                    .ok_or_else(|| MediaError::ProbeParse("video stream missing width".into()))?;
                let height = st
                    .height
                    .ok_or_else(|| MediaError::ProbeParse("video stream missing height".into()))?;
                if width == 0 || height == 0 {
                    return Err(MediaError::ProbeParse("video dimensions are zero".into()));
                }

                video = Some(VideoStreamMeta {
                    stream_index: st.index,
                    codec_name: st.codec_name.clone().unwrap_or_default(),
                    width,
                    height,
                    pix_fmt: st.pix_fmt.clone(),
                    color_space: st.color_space.clone(),
                    color_transfer: st.color_transfer.clone(),
                    color_primaries: st.color_primaries.clone(),
                    stream_timebase,
                    r_frame_rate,
                    avg_frame_rate,
                    nb_frames,
                    has_b_frames: st.has_b_frames.unwrap_or(0),
                    is_vfr: vfr_inspection.is_vfr,
                    vfr_inspection,
                });
            }
            Some("audio") if audio.is_none() => {
                let sample_rate: u32 = st
                    .sample_rate
                    .as_deref()
                    .ok_or_else(|| {
                        MediaError::ProbeParse("audio stream missing sample_rate".into())
                    })?
                    .parse()
                    .map_err(|e| MediaError::ProbeParse(format!("invalid sample_rate: {e}")))?;
                if sample_rate == 0 {
                    return Err(MediaError::ProbeParse("audio sample_rate is 0".into()));
                }
                let channels = st.channels.unwrap_or(2);
                let stream_timebase = st
                    .time_base
                    .as_deref()
                    .and_then(|s| parse_stream_timebase_den(s).ok())
                    .unwrap_or(sample_rate);
                let total_samples = if let Some(dur_ts) = st.duration_ts {
                    if stream_timebase == sample_rate {
                        dur_ts
                    } else {
                        ((dur_ts as i128 * sample_rate as i128) + (stream_timebase as i128 / 2))
                            as i64
                            / stream_timebase as i64
                    }
                } else if let Some(dur_s) = st.duration.as_deref().or(format_duration.as_deref()) {
                    let secs: f64 = dur_s.parse().map_err(|e| {
                        MediaError::ProbeParse(format!("invalid audio duration '{dur_s}': {e}"))
                    })?;
                    (secs * sample_rate as f64).round() as i64
                } else {
                    return Err(MediaError::ProbeParse(
                        "audio stream missing both duration_ts and duration".into(),
                    ));
                };

                audio = Some(AudioStreamMeta {
                    stream_index: st.index,
                    codec_name: st.codec_name.clone().unwrap_or_default(),
                    sample_rate,
                    channels,
                    stream_timebase,
                    total_samples,
                });
            }
            _ => {}
        }
    }

    if video.is_none() && audio.is_none() {
        return Err(MediaError::ProbeParse(format!(
            "no video or audio stream in {}",
            path.display()
        )));
    }

    Ok(MediaProbeResult {
        path: path.to_path_buf(),
        byte_len,
        content_sha256,
        format_name,
        video,
        audio,
    })
}

/// Converts an `IngestManifestEntry` + `MediaProbeResult` into a valid IR `MediaAsset`.
///
/// Design note (`OPEN-R10-4` / Neon §7):
/// `stream_timebase` stores the raw container timebase denominator (`D` from `1/D`) so
/// `relink_asset` catches container timebase mismatches, while CFR `duration` uses
/// `(nb_frames, fps.num, fps.den)` so `montacut-ir::validate_project` frame ranges remain exact.
pub fn probe_to_media_asset(
    entry: &IngestManifestEntry,
    probe: &MediaProbeResult,
    sequence_fps: Fps,
    sequence_sample_rate: u32,
) -> Result<MediaAsset, MediaError> {
    match entry.media_kind {
        MediaKind::Video => {
            let v = probe.video.as_ref().ok_or_else(|| {
                MediaError::ProbeParse(format!(
                    "manifest declares video for '{}', but no video stream found",
                    entry.rel_path
                ))
            })?;
            let (source_start, duration, vfr_pts_map) = if v.is_vfr {
                let first_pts = v.vfr_inspection.packets.first().map(|p| p.pts).unwrap_or(0);
                // Express VFR duration on sequence CFR grid via ceiling so any contained
                // CFR timeline range fits safely, while preserving raw `vfr_pts_map`.
                let dur_cfr = ((v.vfr_inspection.total_duration_pts as i128)
                    * (sequence_fps.num as i128)
                    + (v.stream_timebase as i128 * sequence_fps.den as i128)
                    - 1)
                    / (v.stream_timebase as i128 * sequence_fps.den as i128);
                (
                    RationalTime::new(first_pts, v.stream_timebase, 1),
                    RationalTime::new(dur_cfr.max(1) as i64, sequence_fps.num, sequence_fps.den),
                    Some(v.vfr_inspection.vfr_pts_map.clone()),
                )
            } else {
                (
                    RationalTime::new(0, v.r_frame_rate.num, v.r_frame_rate.den),
                    RationalTime::new(v.nb_frames, v.r_frame_rate.num, v.r_frame_rate.den),
                    None,
                )
            };
            Ok(MediaAsset {
                asset_id: entry.asset_id.clone(),
                rel_path: entry.rel_path.clone(),
                content_sha256: probe.content_sha256.clone(),
                media_kind: MediaKind::Video,
                role: entry.role,
                sub_role: entry.sub_role.clone(),
                source_part_id: entry.source_part_id.clone(),
                pool_status: entry.pool_status,
                quarantine_reason: entry.quarantine_reason,
                stream_timebase: v.stream_timebase,
                source_start,
                duration,
                embedded_audio_present: probe.audio.is_some(),
                proxy_map_ref: None,
                vfr_pts_map,
                status: AssetStatus::Online,
                rights_note: entry.rights_note.clone(),
            })
        }
        MediaKind::Audio => {
            let a = probe.audio.as_ref().ok_or_else(|| {
                MediaError::ProbeParse(format!(
                    "manifest declares audio for '{}', but no audio stream found",
                    entry.rel_path
                ))
            })?;
            let sr = if a.sample_rate != sequence_sample_rate {
                a.sample_rate
            } else {
                sequence_sample_rate
            };
            Ok(MediaAsset {
                asset_id: entry.asset_id.clone(),
                rel_path: entry.rel_path.clone(),
                content_sha256: probe.content_sha256.clone(),
                media_kind: MediaKind::Audio,
                role: entry.role,
                sub_role: entry.sub_role.clone(),
                source_part_id: entry.source_part_id.clone(),
                pool_status: entry.pool_status,
                quarantine_reason: entry.quarantine_reason,
                stream_timebase: a.stream_timebase,
                source_start: RationalTime::new(0, sr, 1),
                duration: RationalTime::new(a.total_samples, sr, 1),
                embedded_audio_present: false,
                proxy_map_ref: None,
                vfr_pts_map: None,
                status: AssetStatus::Online,
                rights_note: entry.rights_note.clone(),
            })
        }
        MediaKind::Image => {
            let v = probe.video.as_ref().ok_or_else(|| {
                MediaError::ProbeParse(format!(
                    "manifest declares image for '{}', but no image stream found",
                    entry.rel_path
                ))
            })?;
            // Images are stills; a deterministic 5-second timeline duration keeps
            // dropped stills immediately usable as clips until trimmed.
            let dur = RationalTime::new(
                (sequence_fps.num as i64) * 5,
                sequence_fps.num,
                sequence_fps.den,
            );
            Ok(MediaAsset {
                asset_id: entry.asset_id.clone(),
                rel_path: entry.rel_path.clone(),
                content_sha256: probe.content_sha256.clone(),
                media_kind: MediaKind::Image,
                role: entry.role,
                sub_role: entry.sub_role.clone(),
                source_part_id: entry.source_part_id.clone(),
                pool_status: entry.pool_status,
                quarantine_reason: entry.quarantine_reason,
                stream_timebase: v.stream_timebase,
                source_start: RationalTime::new(0, sequence_fps.num, sequence_fps.den),
                duration: dur,
                embedded_audio_present: false,
                proxy_map_ref: None,
                vfr_pts_map: None,
                status: AssetStatus::Online,
                rights_note: entry.rights_note.clone(),
            })
        }
        other => Err(MediaError::ProbeParse(format!(
            "unsupported ingest media_kind '{:?}' for '{}'",
            other, entry.rel_path
        ))),
    }
}

/// Validates and ingests every asset listed in `manifest`.
pub fn ingest_manifest(manifest: &IngestManifest) -> Result<IngestReport, MediaError> {
    if !manifest.media_root.exists() {
        return Err(MediaError::FileNotFound(manifest.media_root.clone()));
    }
    let mut assets = Vec::with_capacity(manifest.entries.len());
    let mut probes = Vec::with_capacity(manifest.entries.len());
    for entry in &manifest.entries {
        let abs = resolve_safe_media_path(&manifest.media_root, &entry.rel_path)?;
        let probe = probe_media_file(&abs)?;
        let asset = probe_to_media_asset(
            entry,
            &probe,
            manifest.sequence.fps,
            manifest.sequence.audio_sample_rate,
        )?;
        assets.push(asset);
        probes.push(probe);
    }
    Ok(IngestReport {
        project_id: manifest.project_id.clone(),
        assets,
        probes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_timebase_rejects_zero() {
        assert!(parse_stream_timebase_den("1/0").is_err());
        assert_eq!(parse_stream_timebase_den("1/12288").unwrap(), 12288);
        assert_eq!(parse_stream_timebase_den("2/24576").unwrap(), 12288);
    }
}
