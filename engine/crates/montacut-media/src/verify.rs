//! Independent render pair verifier, §3 comparison report, PCM bit-exactness, and Goertzel tone checks.

use crate::probe::{hash_file_streaming, probe_media_file};
use crate::recipe::CompareMode;
use crate::{MediaError, run_tool};
use montacut_ir::framemap::is_video_kind;
use montacut_ir::model::{Project, RenderRecipe};
use montacut_ir::time::Fps;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VerifiedVideoMeta {
    pub width: u32,
    pub height: u32,
    pub color_space: Option<String>,
    pub color_primaries: Option<String>,
    pub color_transfer: Option<String>,
    pub r_frame_rate: Fps,
    pub nb_frames: i64,
    pub pts_list_sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VerifiedAudioMeta {
    pub sample_rate: u32,
    pub channels: u32,
    pub wav_sample_count: u64,
    pub mp4_decoded_sample_count: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RunStreamReport {
    pub mp4_sha256: String,
    pub wav_sha256: String,
    pub raw_pcm_sha256: String,
    pub decoded_video_framemd5_sha256: String,
    pub decoded_audio_pcm_sha256: String,
    pub video_stream_meta: VerifiedVideoMeta,
    pub audio_stream_meta: VerifiedAudioMeta,
    pub mp4_audio_peak_abs: i32,
    pub mp4_audio_clipped_samples: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ForbiddenToneCheck {
    pub freq_hz: f64,
    pub wav_max_amplitude_ratio: f64,
    pub mp4_max_amplitude_ratio: f64,
    pub clean: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CutBoundaryCheck {
    pub boundary_frame: i64,
    pub left_asset_id: String,
    pub right_asset_id: String,
    pub frame_diff_at_boundary: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct VerifyRenderReport {
    pub mode: CompareMode,
    pub run_a: RunStreamReport,
    pub run_b: RunStreamReport,
    pub mp4_bytes_equal: bool,
    pub wav_bytes_equal: bool,
    pub raw_pcm_equal: bool,
    pub decoded_video_framemd5_equal: bool,
    pub decoded_audio_pcm_equal: bool,
    pub meta_equal: bool,
    pub master_pcm_max_abs_diff: Option<i32>,
    pub cut_boundary_max_frame_diff: i64,
    pub cut_boundaries: Vec<CutBoundaryCheck>,
    pub forbidden_tones_hz: Vec<ForbiddenToneCheck>,
    pub passed: bool,
    pub failure_reasons: Vec<String>,
}

#[derive(Debug, Clone, Default)]
pub struct VerifyRenderConfig {
    pub mode: Option<CompareMode>,
    pub master_wav: Option<PathBuf>,
    pub forbidden_tones_hz: Vec<f64>,
    pub check_synthetic_cuts: bool,
}

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

const WAVE_FORMAT_PCM: u16 = 0x0001;
const WAVE_FORMAT_EXTENSIBLE: u16 = 0xFFFE;
/// KSDATAFORMAT_SUBTYPE_PCM GUID (`00000001-0000-0010-8000-00aa00389b71`) in WAVE little-endian layout.
const WAVE_SUBFORMAT_PCM_GUID: [u8; 16] = [
    0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71,
];

fn parse_wav_fmt_chunk(fmt_buf: &[u8]) -> Result<(u16, u32, u16), MediaError> {
    if fmt_buf.len() < 16 {
        return Err(MediaError::VerifyMismatch("WAV fmt chunk too short".into()));
    }
    let audio_fmt = u16::from_le_bytes([fmt_buf[0], fmt_buf[1]]);
    let channels = u16::from_le_bytes([fmt_buf[2], fmt_buf[3]]);
    let sample_rate = u32::from_le_bytes([fmt_buf[4], fmt_buf[5], fmt_buf[6], fmt_buf[7]]);
    let bits_per_sample = u16::from_le_bytes([fmt_buf[14], fmt_buf[15]]);

    match audio_fmt {
        WAVE_FORMAT_PCM => {}
        WAVE_FORMAT_EXTENSIBLE => {
            if fmt_buf.len() < 40 {
                return Err(MediaError::VerifyMismatch(format!(
                    "WAVE_FORMAT_EXTENSIBLE fmt chunk too short: {} bytes (need 40)",
                    fmt_buf.len()
                )));
            }
            let cb_size = u16::from_le_bytes([fmt_buf[16], fmt_buf[17]]);
            if cb_size < 22 || fmt_buf.len() < 18 + cb_size as usize {
                return Err(MediaError::VerifyMismatch(format!(
                    "invalid WAVE_FORMAT_EXTENSIBLE cbSize={cb_size} (fmt chunk {} bytes)",
                    fmt_buf.len()
                )));
            }
            let valid_bits_per_sample = u16::from_le_bytes([fmt_buf[18], fmt_buf[19]]);
            if valid_bits_per_sample != 0 && valid_bits_per_sample != bits_per_sample {
                return Err(MediaError::VerifyMismatch(format!(
                    "WAVE_FORMAT_EXTENSIBLE valid bits mismatch: valid={valid_bits_per_sample}, container={bits_per_sample}"
                )));
            }
            let subformat = &fmt_buf[24..40];
            if subformat != WAVE_SUBFORMAT_PCM_GUID {
                return Err(MediaError::VerifyMismatch(format!(
                    "WAVE_FORMAT_EXTENSIBLE subformat is not PCM: {}",
                    subformat
                        .iter()
                        .map(|b| format!("{b:02x}"))
                        .collect::<String>()
                )));
            }
        }
        other => {
            return Err(MediaError::VerifyMismatch(format!(
                "expected PCM fmt=1 (or WAVE_FORMAT_EXTENSIBLE fmt=65534), got {other}"
            )));
        }
    }

    Ok((channels, sample_rate, bits_per_sample))
}

/// Parses a RIFF/WAVE file, validates a 16-bit or 24-bit PCM header (standard `fmt=1` or
/// `WAVE_FORMAT_EXTENSIBLE` `fmt=65534` with the PCM subformat GUID),
/// and returns `(sample_rate, channels, pcm_s16le_bytes)`.
///
/// 24-bit PCM is converted to canonical 16-bit LE PCM by keeping the high two bytes of
/// each sample (`s24 >> 8`), matching FFmpeg's `pcm_s24le -> pcm_s16le` conversion used
/// by the deterministic renderer.
pub fn extract_wav_pcm_bytes(wav_path: &Path) -> Result<(u32, u16, Vec<u8>), MediaError> {
    let mut f = File::open(wav_path)?;
    let mut header12 = [0u8; 12];
    f.read_exact(&mut header12)?;
    if &header12[0..4] != b"RIFF" || &header12[8..12] != b"WAVE" {
        return Err(MediaError::VerifyMismatch(format!(
            "invalid RIFF/WAVE header in {}",
            wav_path.display()
        )));
    }

    let mut sample_rate = 0u32;
    let mut channels = 0u16;
    let mut bits_per_sample = 0u16;
    let mut data_bytes: Option<Vec<u8>> = None;

    loop {
        let mut chunk_hdr = [0u8; 8];
        match f.read_exact(&mut chunk_hdr) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => break,
            Err(e) => return Err(e.into()),
        }
        let id = &chunk_hdr[0..4];
        let size = u32::from_le_bytes([chunk_hdr[4], chunk_hdr[5], chunk_hdr[6], chunk_hdr[7]]);

        if id == b"fmt " {
            let mut fmt_buf = vec![0u8; size as usize];
            f.read_exact(&mut fmt_buf)?;
            (channels, sample_rate, bits_per_sample) = parse_wav_fmt_chunk(&fmt_buf)?;
            if size % 2 == 1 {
                let _ = f.seek(SeekFrom::Current(1));
            }
        } else if id == b"data" {
            let mut buf = vec![0u8; size as usize];
            f.read_exact(&mut buf)?;
            data_bytes = Some(buf);
            if size % 2 == 1 {
                let _ = f.seek(SeekFrom::Current(1));
            }
        } else {
            let skip = size as i64 + (size % 2) as i64;
            f.seek(SeekFrom::Current(skip))?;
        }
    }

    let pcm = data_bytes.ok_or_else(|| {
        MediaError::VerifyMismatch(format!("WAV missing data chunk: {}", wav_path.display()))
    })?;
    if channels == 0 || sample_rate == 0 || !matches!(bits_per_sample, 16 | 24) {
        return Err(MediaError::VerifyMismatch(format!(
            "unsupported WAV fmt: {sample_rate} Hz, {channels} ch, {bits_per_sample}-bit"
        )));
    }
    let pcm16 = if bits_per_sample == 24 {
        if pcm.len() % 3 != 0 {
            return Err(MediaError::VerifyMismatch(format!(
                "24-bit WAV data length {} is not a multiple of 3",
                pcm.len()
            )));
        }
        let mut converted = Vec::with_capacity(pcm.len() / 3 * 2);
        for sample in pcm.chunks_exact(3) {
            // Little-endian signed 24-bit: dropping the low byte is arithmetic >> 8.
            converted.push(sample[1]);
            converted.push(sample[2]);
        }
        converted
    } else {
        pcm
    };
    Ok((sample_rate, channels, pcm16))
}

/// Slices the master PCM buffer to the rendered timeline output length before comparison.
/// A master longer than the timeline output (for example a 180s song rendered into a
/// 30s timeline) is truncated to the output length; a shorter master remains an error.
fn master_pcm_for_output<'a>(
    master_pcm: &'a [u8],
    output_pcm: &[u8],
) -> Result<&'a [u8], MediaError> {
    if master_pcm.len() < output_pcm.len() {
        return Err(MediaError::VerifyMismatch(format!(
            "master PCM shorter than rendered output: {} vs {} bytes",
            master_pcm.len(),
            output_pcm.len()
        )));
    }
    Ok(&master_pcm[..output_pcm.len()])
}

/// Computes `max |a[i] - b[i]|` across two 16-bit signed PCM buffers.
pub fn compute_pcm_max_abs_diff(a_pcm: &[u8], b_pcm: &[u8]) -> Result<i32, MediaError> {
    if a_pcm.len() != b_pcm.len() {
        return Err(MediaError::VerifyMismatch(format!(
            "PCM byte length mismatch: {} vs {}",
            a_pcm.len(),
            b_pcm.len()
        )));
    }
    let mut max_diff = 0i32;
    for (ca, cb) in a_pcm.chunks_exact(2).zip(b_pcm.chunks_exact(2)) {
        let sa = i16::from_le_bytes([ca[0], ca[1]]) as i32;
        let sb = i16::from_le_bytes([cb[0], cb[1]]) as i32;
        let d = (sa - sb).abs();
        if d > max_diff {
            max_diff = d;
        }
    }
    Ok(max_diff)
}

/// Measures normalized peak Goertzel tone amplitude at `target_hz` over 1-second windows.
/// Computes L and R channels independently and takes `max(L, R)` so out-of-phase leakage never cancels.
pub fn measure_goertzel_amplitude(pcm_bytes: &[u8], sample_rate: u32, target_hz: f64) -> f64 {
    if pcm_bytes.len() < 4 || sample_rate == 0 {
        return 0.0;
    }
    let mut left: Vec<f64> = Vec::with_capacity(pcm_bytes.len() / 4);
    let mut right: Vec<f64> = Vec::with_capacity(pcm_bytes.len() / 4);
    for frame in pcm_bytes.chunks_exact(4) {
        let l = i16::from_le_bytes([frame[0], frame[1]]) as f64 / 32768.0;
        let r = i16::from_le_bytes([frame[2], frame[3]]) as f64 / 32768.0;
        left.push(l);
        right.push(r);
    }

    let win = (sample_rate as usize).min(left.len()).max(64);
    let omega = 2.0 * std::f64::consts::PI * target_hz / (sample_rate as f64);
    let coeff = 2.0 * omega.cos();

    let scan_channel = |samples: &[f64]| -> f64 {
        let mut peak = 0.0f64;
        for chunk in samples.chunks(win) {
            if chunk.len() < 64 {
                continue;
            }
            let mut q1 = 0.0f64;
            let mut q2 = 0.0f64;
            for &x in chunk {
                let q0 = coeff * q1 - q2 + x;
                q2 = q1;
                q1 = q0;
            }
            let power = q1 * q1 + q2 * q2 - q1 * q2 * coeff;
            let amp = (2.0 * power.max(0.0).sqrt()) / (chunk.len() as f64);
            if amp > peak {
                peak = amp;
            }
        }
        peak
    };

    scan_channel(&left).max(scan_channel(&right))
}

/// Computes normalized RMS `[0.0..1.0]` and max absolute `i16` sample magnitude from 16-bit LE PCM bytes.
pub fn measure_pcm_rms_and_peak(pcm_bytes: &[u8]) -> (f64, i32) {
    if pcm_bytes.len() < 2 {
        return (0.0, 0);
    }
    let mut sum_sq = 0.0f64;
    let mut count = 0usize;
    let mut peak = 0i32;
    for chunk in pcm_bytes.chunks_exact(2) {
        let s = i16::from_le_bytes([chunk[0], chunk[1]]) as i32;
        let abs_s = s.abs();
        if abs_s > peak {
            peak = abs_s;
        }
        let norm = (s as f64) / 32768.0;
        sum_sq += norm * norm;
        count += 1;
    }
    let rms = if count > 0 {
        (sum_sq / (count as f64)).sqrt()
    } else {
        0.0
    };
    (rms, peak)
}

pub fn measure_wav_rms_and_peak(wav_path: &Path) -> Result<(f64, i32), MediaError> {
    let (_, _, pcm) = extract_wav_pcm_bytes(wav_path)?;
    Ok(measure_pcm_rms_and_peak(&pcm))
}

/// Decodes exact RGB pixels (`rgb24`) of a single rectangular region `[x..x+w, y..y+h]` at `frame_idx`.
pub fn decode_frame_rect_rgb24(
    mp4_path: &Path,
    frame_idx: i64,
    x: u32,
    y: u32,
    w: u32,
    h: u32,
) -> Result<Vec<u8>, MediaError> {
    let mp4_str = mp4_path
        .to_str()
        .ok_or_else(|| MediaError::Io(format!("non-UTF8 path: {}", mp4_path.display())))?;
    let vf = format!("select='eq(n,{frame_idx})',crop={w}:{h}:{x}:{y}");
    let out = run_tool(
        "ffmpeg",
        &[
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-i",
            mp4_str,
            "-vf",
            &vf,
            "-frames:v",
            "1",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "-threads",
            "1",
            "-",
        ],
    )?;
    let expected = (w as usize) * (h as usize) * 3;
    if out.stdout.len() != expected {
        return Err(MediaError::VerifyMismatch(format!(
            "decode_frame_rect_rgb24 expected {expected} bytes at frame {frame_idx}, got {}",
            out.stdout.len()
        )));
    }
    Ok(out.stdout)
}

fn decode_framemd5(mp4_path: &Path) -> Result<(String, Vec<String>), MediaError> {
    let mp4_str = mp4_path
        .to_str()
        .ok_or_else(|| MediaError::Io(format!("non-UTF8 path: {}", mp4_path.display())))?;
    let out = run_tool(
        "ffmpeg",
        &[
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-i",
            mp4_str,
            "-map",
            "0:v:0",
            "-f",
            "framemd5",
            "-threads",
            "1",
            "-",
        ],
    )?;
    let full_sha = sha256_hex(&out.stdout);
    let text = String::from_utf8_lossy(&out.stdout);
    let per_frame: Vec<String> = text
        .lines()
        .filter(|l| !l.trim_start().starts_with('#') && !l.trim().is_empty())
        .filter_map(|l| l.split(',').next_back().map(|h| h.trim().to_string()))
        .collect();
    Ok((full_sha, per_frame))
}

fn decode_mp4_audio_s16le(mp4_path: &Path) -> Result<(Vec<u8>, String, i32, u64), MediaError> {
    let mp4_str = mp4_path
        .to_str()
        .ok_or_else(|| MediaError::Io(format!("non-UTF8 path: {}", mp4_path.display())))?;
    let out = run_tool(
        "ffmpeg",
        &[
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-i",
            mp4_str,
            "-vn",
            "-ac",
            "2",
            "-ar",
            "48000",
            "-f",
            "s16le",
            "-c:a",
            "pcm_s16le",
            "-threads",
            "1",
            "pipe:1",
        ],
    )?;
    let bytes = out.stdout;
    let sha = sha256_hex(&bytes);
    let mut peak = 0i32;
    let mut clipped = 0u64;
    for s in bytes.chunks_exact(2) {
        let v = i16::from_le_bytes([s[0], s[1]]);
        let abs = (v as i32).abs();
        if abs > peak {
            peak = abs;
        }
        if v == i16::MAX || v == i16::MIN {
            clipped += 1;
        }
    }
    Ok((bytes, sha, peak, clipped))
}

fn decode_center_patch_rgb(mp4_path: &Path) -> Result<Vec<[u8; 3]>, MediaError> {
    let mp4_str = mp4_path
        .to_str()
        .ok_or_else(|| MediaError::Io(format!("non-UTF8 path: {}", mp4_path.display())))?;
    let out = run_tool(
        "ffmpeg",
        &[
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-i",
            mp4_str,
            "-map",
            "0:v:0",
            "-vf",
            "crop=16:16:iw/2-8:ih/2-8",
            "-pix_fmt",
            "rgb24",
            "-f",
            "rawvideo",
            "-threads",
            "1",
            "pipe:1",
        ],
    )?;
    const PATCH_BYTES: usize = 16 * 16 * 3;
    let mut frames = Vec::with_capacity(out.stdout.len() / PATCH_BYTES);
    for chunk in out.stdout.chunks_exact(PATCH_BYTES) {
        let mut r_sum = 0u32;
        let mut g_sum = 0u32;
        let mut b_sum = 0u32;
        for px in chunk.chunks_exact(3) {
            r_sum += px[0] as u32;
            g_sum += px[1] as u32;
            b_sum += px[2] as u32;
        }
        frames.push([
            (r_sum / 256) as u8,
            (g_sum / 256) as u8,
            (b_sum / 256) as u8,
        ]);
    }
    Ok(frames)
}

fn rgb_dist(a: [u8; 3], b: [u8; 3]) -> i32 {
    (a[0] as i32 - b[0] as i32).abs()
        + (a[1] as i32 - b[1] as i32).abs()
        + (a[2] as i32 - b[2] as i32).abs()
}

type SingleRunDecoded = (RunStreamReport, Vec<u8>, Vec<u8>, Vec<String>);

fn inspect_single_run(mp4_path: &Path, wav_path: &Path) -> Result<SingleRunDecoded, MediaError> {
    let mp4_sha256 = hash_file_streaming(mp4_path)?;
    let wav_sha256 = hash_file_streaming(wav_path)?;
    let (wav_sr, wav_ch, wav_pcm) = extract_wav_pcm_bytes(wav_path)?;
    let raw_pcm_sha256 = sha256_hex(&wav_pcm);

    let probe = probe_media_file(mp4_path)?;
    let v = probe.video.ok_or_else(|| {
        MediaError::VerifyMismatch(format!("MP4 missing video stream: {}", mp4_path.display()))
    })?;
    let a = probe.audio.ok_or_else(|| {
        MediaError::VerifyMismatch(format!("MP4 missing audio stream: {}", mp4_path.display()))
    })?;

    let pts_bytes: Vec<u8> = v
        .vfr_inspection
        .packets
        .iter()
        .flat_map(|p| p.pts.to_le_bytes())
        .collect();
    let pts_list_sha256 = sha256_hex(&pts_bytes);

    let (decoded_video_framemd5_sha256, frame_md5s) = decode_framemd5(mp4_path)?;
    let (mp4_audio_pcm, decoded_audio_pcm_sha256, peak_abs, clipped) =
        decode_mp4_audio_s16le(mp4_path)?;

    let report = RunStreamReport {
        mp4_sha256,
        wav_sha256,
        raw_pcm_sha256,
        decoded_video_framemd5_sha256,
        decoded_audio_pcm_sha256,
        video_stream_meta: VerifiedVideoMeta {
            width: v.width,
            height: v.height,
            color_space: v.color_space,
            color_primaries: v.color_primaries,
            color_transfer: v.color_transfer,
            r_frame_rate: v.r_frame_rate,
            nb_frames: v.nb_frames,
            pts_list_sha256,
        },
        audio_stream_meta: VerifiedAudioMeta {
            sample_rate: wav_sr.max(a.sample_rate),
            channels: (wav_ch as u32).max(a.channels),
            wav_sample_count: (wav_pcm.len() / 4) as u64,
            mp4_decoded_sample_count: (mp4_audio_pcm.len() / 4) as u64,
        },
        mp4_audio_peak_abs: peak_abs,
        mp4_audio_clipped_samples: clipped,
    };

    Ok((report, wav_pcm, mp4_audio_pcm, frame_md5s))
}

/// Independently verifies two rendered MP4+WAV runs (`run_a` vs `run_b`) against
/// `project`, `recipe`, and `VerifyRenderConfig`, returning a complete §3 report.
pub fn verify_render_pair(
    run_a_mp4: &Path,
    run_a_wav: &Path,
    run_b_mp4: &Path,
    run_b_wav: &Path,
    project: &Project,
    recipe: &RenderRecipe,
    _media_root: &Path,
    config: &VerifyRenderConfig,
) -> Result<VerifyRenderReport, MediaError> {
    let mode = config.mode.unwrap_or(CompareMode::SwBitExact);
    let (run_a, wav_pcm_a, mp4_pcm_a, md5s_a) = inspect_single_run(run_a_mp4, run_a_wav)?;
    let (run_b, wav_pcm_b, _mp4_pcm_b, md5s_b) = inspect_single_run(run_b_mp4, run_b_wav)?;

    let mp4_bytes_equal = run_a.mp4_sha256 == run_b.mp4_sha256;
    let wav_bytes_equal = run_a.wav_sha256 == run_b.wav_sha256;
    let raw_pcm_equal = run_a.raw_pcm_sha256 == run_b.raw_pcm_sha256;
    let decoded_video_framemd5_equal =
        run_a.decoded_video_framemd5_sha256 == run_b.decoded_video_framemd5_sha256;
    let decoded_audio_pcm_equal = run_a.decoded_audio_pcm_sha256 == run_b.decoded_audio_pcm_sha256;

    let seq = &project.timeline.sequence;
    // Export settings may resample the sequence onto a different output fps grid;
    // FFmpeg's `fps=...:round=near` rounds the frame count to the nearest frame.
    let expected_frames = seq.target_duration.frame_index_rounded(seq.fps.num, seq.fps.den)?;
    let expected_samples = seq
        .target_duration
        .samples_rounded(seq.audio_sample_rate)? as u64;
    let fps_equal = |a: Fps, b: Fps| -> bool {
        (a.num as u128) * (b.den as u128) == (b.num as u128) * (a.den as u128)
    };

    let meta_equal = run_a.video_stream_meta == run_b.video_stream_meta
        && run_a.audio_stream_meta == run_b.audio_stream_meta
        && run_a.video_stream_meta.width == seq.width
        && run_a.video_stream_meta.height == seq.height
        && run_a.video_stream_meta.nb_frames == expected_frames
        && fps_equal(run_a.video_stream_meta.r_frame_rate, seq.fps)
        && run_a.video_stream_meta.color_space.as_deref() == Some("bt709")
        && run_a.audio_stream_meta.sample_rate == seq.audio_sample_rate
        && run_a.audio_stream_meta.wav_sample_count == expected_samples;

    let master_pcm_max_abs_diff = if let Some(master_path) = &config.master_wav {
        let (_, _, master_pcm) = extract_wav_pcm_bytes(master_path)?;
        let master_a = master_pcm_for_output(&master_pcm, &wav_pcm_a)?;
        let master_b = master_pcm_for_output(&master_pcm, &wav_pcm_b)?;
        let diff_a = compute_pcm_max_abs_diff(&wav_pcm_a, master_a)?;
        let diff_b = compute_pcm_max_abs_diff(&wav_pcm_b, master_b)?;
        Some(diff_a.max(diff_b))
    } else {
        None
    };

    // Check cut boundaries between primary video clips.
    let any_solo = project.timeline.any_solo();
    let video_track_ids: BTreeSet<&str> = project
        .timeline
        .tracks
        .iter()
        .filter(|t| is_video_kind(t.kind) && t.export_enabled && t.is_output_active(any_solo))
        .map(|t| t.track_id.as_str())
        .collect();
    let clip_to_asset: BTreeMap<&str, &str> = project
        .timeline
        .clips
        .iter()
        .map(|c| (c.clip_id.as_str(), c.asset_id.as_str()))
        .collect();

    let mut v_bounds: Vec<&montacut_ir::model::RecipeBoundary> = recipe
        .boundaries
        .iter()
        .filter(|b| video_track_ids.contains(b.track_id.as_str()))
        .collect();
    v_bounds.sort_by_key(|b| (b.tl_start_frame, &b.clip_id));

    let mut cut_boundary_max_frame_diff = 0i64;
    if md5s_a.len() != md5s_b.len() {
        cut_boundary_max_frame_diff = (md5s_a.len() as i64 - md5s_b.len() as i64).abs().max(1);
    } else if !decoded_video_framemd5_equal {
        for (i, (ha, hb)) in md5s_a.iter().zip(md5s_b.iter()).enumerate() {
            if ha != hb {
                cut_boundary_max_frame_diff = (i as i64 + 1).max(cut_boundary_max_frame_diff);
                break;
            }
        }
    }

    let mut cut_boundaries = Vec::new();
    let patch_colors_a = if config.check_synthetic_cuts {
        Some(decode_center_patch_rgb(run_a_mp4)?)
    } else {
        None
    };

    for w in v_bounds.windows(2) {
        let left = w[0];
        let right = w[1];
        let left_asset = clip_to_asset
            .get(left.clip_id.as_str())
            .copied()
            .unwrap_or("unknown");
        let right_asset = clip_to_asset
            .get(right.clip_id.as_str())
            .copied()
            .unwrap_or("unknown");
        let boundary_frame = right.tl_start_frame;

        let mut frame_diff = 0i64;
        if let Some(colors) = &patch_colors_a {
            let b_idx = boundary_frame as usize;
            let l_start = left.tl_start_frame as usize;
            let r_end = (right.tl_end_frame - 1) as usize;
            if b_idx == 0 || r_end >= colors.len() || l_start >= colors.len() {
                frame_diff = 1;
            } else {
                // Within the left clip, start frame and last frame (b_idx - 1) must share solid color.
                if rgb_dist(colors[l_start], colors[b_idx - 1]) > 18 {
                    frame_diff = 1;
                }
                // Within the right clip, first frame (b_idx) and end frame must share solid color.
                if rgb_dist(colors[b_idx], colors[r_end]) > 18 {
                    frame_diff = 1;
                }
                // Across distinct assets, the cut boundary must transition cleanly on exact frame `b_idx`.
                if left_asset != right_asset && rgb_dist(colors[b_idx - 1], colors[b_idx]) < 20 {
                    frame_diff = 1;
                }
            }
        }
        if frame_diff > cut_boundary_max_frame_diff {
            cut_boundary_max_frame_diff = frame_diff;
        }
        cut_boundaries.push(CutBoundaryCheck {
            boundary_frame,
            left_asset_id: left_asset.to_string(),
            right_asset_id: right_asset.to_string(),
            frame_diff_at_boundary: frame_diff,
        });
    }

    let mut forbidden_tones_hz = Vec::with_capacity(config.forbidden_tones_hz.len());
    for &freq in &config.forbidden_tones_hz {
        let wav_amp = measure_goertzel_amplitude(&wav_pcm_a, seq.audio_sample_rate, freq);
        let mp4_amp = measure_goertzel_amplitude(&mp4_pcm_a, seq.audio_sample_rate, freq);
        let clean = wav_amp < 0.002 && mp4_amp < 0.015;
        forbidden_tones_hz.push(ForbiddenToneCheck {
            freq_hz: freq,
            wav_max_amplitude_ratio: wav_amp,
            mp4_max_amplitude_ratio: mp4_amp,
            clean,
        });
    }

    let mut failure_reasons = Vec::new();
    if mode == CompareMode::SwBitExact && !mp4_bytes_equal {
        failure_reasons.push(format!(
            "SwBitExact mp4_sha256 mismatch: {} != {}",
            run_a.mp4_sha256, run_b.mp4_sha256
        ));
    }
    if !wav_bytes_equal {
        failure_reasons.push(format!(
            "wav_sha256 mismatch: {} != {}",
            run_a.wav_sha256, run_b.wav_sha256
        ));
    }
    if !raw_pcm_equal {
        failure_reasons.push("raw_pcm_sha256 mismatch between Run A and Run B".into());
    }
    if !decoded_video_framemd5_equal {
        failure_reasons.push("decoded_video_framemd5_sha256 mismatch".into());
    }
    if !decoded_audio_pcm_equal {
        failure_reasons.push("decoded_audio_pcm_sha256 mismatch".into());
    }
    if !meta_equal {
        failure_reasons.push(format!(
            "stream metadata mismatch vs sequence ({}x{} @ {}/{}, {} frames, {} Hz)",
            seq.width, seq.height, seq.fps.num, seq.fps.den, expected_frames, seq.audio_sample_rate
        ));
    }
    if let Some(diff) = master_pcm_max_abs_diff {
        if diff != 0 {
            failure_reasons.push(format!("master_pcm_max_abs_diff == {diff} (expected 0)"));
        }
    }
    if cut_boundary_max_frame_diff != 0 {
        failure_reasons.push(format!(
            "cut_boundary_max_frame_diff == {cut_boundary_max_frame_diff} (expected 0)"
        ));
    }
    for ft in &forbidden_tones_hz {
        if !ft.clean {
            failure_reasons.push(format!(
                "forbidden tone {:.1} Hz leaked (wav_amp={:.6}, mp4_amp={:.6})",
                ft.freq_hz, ft.wav_max_amplitude_ratio, ft.mp4_max_amplitude_ratio
            ));
        }
    }

    let passed = failure_reasons.is_empty();

    Ok(VerifyRenderReport {
        mode,
        run_a,
        run_b,
        mp4_bytes_equal,
        wav_bytes_equal,
        raw_pcm_equal,
        decoded_video_framemd5_equal,
        decoded_audio_pcm_equal,
        meta_equal,
        master_pcm_max_abs_diff,
        cut_boundary_max_frame_diff,
        cut_boundaries,
        forbidden_tones_hz,
        passed,
        failure_reasons,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn temp_wav_path(name: &str) -> PathBuf {
        let mut p = std::env::temp_dir();
        p.push(format!(
            "montacut-verify-{}-{}-{}.wav",
            name,
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        p
    }

    fn write_test_wav(
        path: &Path,
        fmt_chunk: &[u8],
        channels: u16,
        sample_rate: u32,
        bits_per_sample: u16,
        data: &[u8],
    ) {
        let block_align = channels * bits_per_sample / 8;
        let byte_rate = sample_rate * block_align as u32;
        let fmt_pad = fmt_chunk.len() % 2;
        let data_pad = data.len() % 2;
        let riff_size = 4 + 8 + fmt_chunk.len() + fmt_pad + 8 + data.len() + data_pad;
        let mut wav = Vec::new();
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&(riff_size as u32).to_le_bytes());
        wav.extend_from_slice(b"WAVE");
        wav.extend_from_slice(b"fmt ");
        wav.extend_from_slice(&(fmt_chunk.len() as u32).to_le_bytes());
        wav.extend_from_slice(fmt_chunk);
        if fmt_chunk.len() % 2 == 1 {
            wav.push(0);
        }
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&(data.len() as u32).to_le_bytes());
        wav.extend_from_slice(data);
        if data.len() % 2 == 1 {
            wav.push(0);
        }
        // Patch byte_rate/block_align fields in fmt chunk if the caller passed the base 16 bytes.
        let fmt_start = 20usize;
        if fmt_chunk.len() >= 16 {
            wav[fmt_start + 8..fmt_start + 12].copy_from_slice(&byte_rate.to_le_bytes());
            wav[fmt_start + 12..fmt_start + 14].copy_from_slice(&block_align.to_le_bytes());
        }
        fs::write(path, wav).unwrap();
    }

    fn pcm_fmt_chunk(fmt_tag: u16, channels: u16, sample_rate: u32, bits: u16) -> Vec<u8> {
        let block_align = channels * bits / 8;
        let byte_rate = sample_rate * block_align as u32;
        let mut fmt = Vec::with_capacity(16);
        fmt.extend_from_slice(&fmt_tag.to_le_bytes());
        fmt.extend_from_slice(&channels.to_le_bytes());
        fmt.extend_from_slice(&sample_rate.to_le_bytes());
        fmt.extend_from_slice(&byte_rate.to_le_bytes());
        fmt.extend_from_slice(&block_align.to_le_bytes());
        fmt.extend_from_slice(&bits.to_le_bytes());
        fmt
    }

    fn extensible_fmt_chunk(
        valid_bits: u16,
        subformat_guid: [u8; 16],
        channels: u16,
        sample_rate: u32,
        bits: u16,
    ) -> Vec<u8> {
        let mut fmt = pcm_fmt_chunk(WAVE_FORMAT_EXTENSIBLE, channels, sample_rate, bits);
        fmt.extend_from_slice(&22u16.to_le_bytes()); // cbSize
        fmt.extend_from_slice(&valid_bits.to_le_bytes());
        fmt.extend_from_slice(&3u32.to_le_bytes()); // stereo channel mask
        fmt.extend_from_slice(&subformat_guid);
        assert_eq!(fmt.len(), 40);
        fmt
    }

    #[test]
    fn extract_wav_accepts_standard_and_extensible_pcm_fmt() {
        let pcm: Vec<u8> = [100i16, -100, 200, -200]
            .iter()
            .flat_map(|s| s.to_le_bytes())
            .collect();

        let standard = temp_wav_path("standard");
        write_test_wav(
            &standard,
            &pcm_fmt_chunk(WAVE_FORMAT_PCM, 2, 48000, 16),
            2,
            48000,
            16,
            &pcm,
        );
        let (sr, ch, bytes) = extract_wav_pcm_bytes(&standard).expect("standard PCM fmt=1");
        assert_eq!((sr, ch), (48000, 2));
        assert_eq!(bytes, pcm);
        fs::remove_file(&standard).unwrap();

        // Reproduces Mac1 failure: WAVE_FORMAT_EXTENSIBLE (fmt=65534) with PCM subformat.
        let extensible = temp_wav_path("extensible");
        write_test_wav(
            &extensible,
            &extensible_fmt_chunk(16, WAVE_SUBFORMAT_PCM_GUID, 2, 48000, 16),
            2,
            48000,
            16,
            &pcm,
        );
        let (sr, ch, bytes) = extract_wav_pcm_bytes(&extensible).expect("extensible PCM fmt=65534");
        assert_eq!((sr, ch), (48000, 2));
        assert_eq!(bytes, pcm);
        fs::remove_file(&extensible).unwrap();

        // validBitsPerSample=0 is defined as "same as container bits".
        let extensible_zero_valid = temp_wav_path("extensible-zero-valid");
        write_test_wav(
            &extensible_zero_valid,
            &extensible_fmt_chunk(0, WAVE_SUBFORMAT_PCM_GUID, 2, 48000, 16),
            2,
            48000,
            16,
            &pcm,
        );
        let (_, _, bytes) = extract_wav_pcm_bytes(&extensible_zero_valid)
            .expect("extensible PCM fmt=65534 with validBits=0");
        assert_eq!(bytes, pcm);
        fs::remove_file(&extensible_zero_valid).unwrap();
    }

    #[test]
    fn extract_wav_rejects_malformed_or_non_pcm_extensible_fmt() {
        let pcm = vec![0u8; 16];

        // IEEE float subformat GUID (3) must not be accepted as 16-bit PCM.
        let mut ieee_float_guid = WAVE_SUBFORMAT_PCM_GUID;
        ieee_float_guid[0] = 0x03;
        let float_wav = temp_wav_path("extensible-float");
        write_test_wav(
            &float_wav,
            &extensible_fmt_chunk(16, ieee_float_guid, 2, 48000, 16),
            2,
            48000,
            16,
            &pcm,
        );
        let err = extract_wav_pcm_bytes(&float_wav).unwrap_err().to_string();
        assert!(err.contains("subformat is not PCM"), "err={err}");
        fs::remove_file(&float_wav).unwrap();

        // Extensible tag with a 16-byte (non-extensible) fmt chunk is malformed.
        let short_wav = temp_wav_path("extensible-short");
        write_test_wav(
            &short_wav,
            &pcm_fmt_chunk(WAVE_FORMAT_EXTENSIBLE, 2, 48000, 16),
            2,
            48000,
            16,
            &pcm,
        );
        let err = extract_wav_pcm_bytes(&short_wav).unwrap_err().to_string();
        assert!(err.contains("fmt chunk too short"), "err={err}");
        fs::remove_file(&short_wav).unwrap();

        // validBitsPerSample inconsistent with 16-bit container is rejected.
        let bad_valid_wav = temp_wav_path("extensible-bad-valid");
        write_test_wav(
            &bad_valid_wav,
            &extensible_fmt_chunk(24, WAVE_SUBFORMAT_PCM_GUID, 2, 48000, 16),
            2,
            48000,
            16,
            &pcm,
        );
        let err = extract_wav_pcm_bytes(&bad_valid_wav)
            .unwrap_err()
            .to_string();
        assert!(err.contains("valid bits mismatch"), "err={err}");
        fs::remove_file(&bad_valid_wav).unwrap();
    }

    #[test]
    fn extract_wav_converts_24bit_pcm_to_16bit_high_bytes() {
        // Includes values where naive rounding would differ from FFmpeg's s24 -> s16 shift.
        let samples: [i32; 8] = [0, 1, -1, 127, -129, 1_234_567, -1_234_567, -8_388_608];
        let mut pcm24 = Vec::with_capacity(samples.len() * 3);
        for s in samples {
            let raw = (s as u32) & 0x00ff_ffff;
            pcm24.push((raw & 0xff) as u8);
            pcm24.push(((raw >> 8) & 0xff) as u8);
            pcm24.push(((raw >> 16) & 0xff) as u8);
        }
        let expected: Vec<i16> = samples.iter().map(|s| (*s >> 8) as i16).collect();

        let standard = temp_wav_path("24bit-standard");
        write_test_wav(
            &standard,
            &pcm_fmt_chunk(WAVE_FORMAT_PCM, 1, 48000, 24),
            1,
            48000,
            24,
            &pcm24,
        );
        let (sr, ch, bytes) = extract_wav_pcm_bytes(&standard).expect("24-bit PCM fmt=1");
        assert_eq!((sr, ch), (48000, 1));
        let got: Vec<i16> = bytes
            .chunks_exact(2)
            .map(|c| i16::from_le_bytes([c[0], c[1]]))
            .collect();
        assert_eq!(got, expected);
        fs::remove_file(&standard).unwrap();

        let extensible = temp_wav_path("24bit-extensible");
        write_test_wav(
            &extensible,
            &extensible_fmt_chunk(24, WAVE_SUBFORMAT_PCM_GUID, 1, 48000, 24),
            1,
            48000,
            24,
            &pcm24,
        );
        let (_, _, bytes) =
            extract_wav_pcm_bytes(&extensible).expect("24-bit WAV_FORMAT_EXTENSIBLE fmt=65534");
        let got: Vec<i16> = bytes
            .chunks_exact(2)
            .map(|c| i16::from_le_bytes([c[0], c[1]]))
            .collect();
        assert_eq!(got, expected);
        fs::remove_file(&extensible).unwrap();
    }

    #[test]
    fn master_pcm_slices_longer_master_to_output_length_and_detects_in_range_diff() {
        let output: Vec<u8> = [100i16, -100, 200, -200]
            .iter()
            .flat_map(|s| s.to_le_bytes())
            .collect();
        // Simulates a 180s master compared against a 30s timeline output.
        let mut master = output.clone();
        master.extend_from_slice(&[7u8; 64]);
        let slice = master_pcm_for_output(&master, &output).expect("longer master slices");
        assert_eq!(slice.len(), output.len());
        assert_eq!(compute_pcm_max_abs_diff(&output, slice).unwrap(), 0);

        // An actual mismatch inside the output range must still be detected.
        let mut changed = master.clone();
        changed[0] = changed[0].wrapping_add(1);
        let changed_slice = master_pcm_for_output(&changed, &output).unwrap();
        assert_eq!(compute_pcm_max_abs_diff(&output, changed_slice).unwrap(), 1);

        // Tail-only changes beyond the output range are outside the compared slice.
        let mut tail_changed = output.clone();
        tail_changed.extend_from_slice(&[9u8; 64]);
        let tail_slice = master_pcm_for_output(&tail_changed, &output).unwrap();
        assert_eq!(compute_pcm_max_abs_diff(&output, tail_slice).unwrap(), 0);

        // A master shorter than the rendered output still fails verification.
        let err = master_pcm_for_output(&output[..output.len() - 2], &output)
            .unwrap_err()
            .to_string();
        assert!(err.contains("master PCM shorter"), "err={err}");
    }

    #[test]
    fn goertzel_separates_orthogonal_220_and_1760_hz() {
        let sr = 48000usize;
        let mut pcm = Vec::with_capacity(sr * 4);
        for n in 0..sr {
            let t = (n as f64) / (sr as f64);
            let sample = ((2.0 * std::f64::consts::PI * 220.0 * t).sin() * 16000.0).round() as i16;
            pcm.extend_from_slice(&sample.to_le_bytes());
            pcm.extend_from_slice(&sample.to_le_bytes());
        }
        let amp_220 = measure_goertzel_amplitude(&pcm, 48000, 220.0);
        let amp_1760 = measure_goertzel_amplitude(&pcm, 48000, 1760.0);
        assert!(amp_220 > 0.45 && amp_220 < 0.55, "amp_220={amp_220}");
        assert!(amp_1760 < 0.0005, "amp_1760={amp_1760}");
    }
}
