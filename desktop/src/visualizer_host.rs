//! Sound visualizer engine (p63): shared-FFT spectrum analysis, style rendering
//! and transparent WebM clip generation.
//!
//! The FFT contract matches `src/modules/fft-analysis.mjs` (p62): 48 kHz mono,
//! 2048-point periodic Hann window, 512 hop, window-centre timestamps, log-spaced
//! bars with 30..16 kHz range and -60..-3 dB normalisation. Beat times and the
//! energy curve come from `beat_host` (shared beat analysis), never a second
//! detector.

use crate::beat_host::{self, BeatAnalysisOptions, EnergyCurvePoint};
use crate::project_host::resolve_asset_abs_path;
use montacut_ir::model::{AssetRole, MediaKind, Project, Track, TrackKind};
use montacut_ir::time::{Fps, RationalTime};
use montacut_media::path_escape::resolve_tool_bin;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::f64::consts::PI;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Instant;

pub const VISUALIZER_ALGORITHM: &str = "montacut-fft-2048-hann-spectrum-bars-v1";
pub const VISUALIZER_SAMPLE_RATE: u32 = 48_000;
pub const VISUALIZER_FFT_SIZE: usize = 2048;
pub const VISUALIZER_HOP_SIZE: usize = 512;
pub const VISUALIZER_STYLES: &[&str] = &["bars", "mirror", "waveform", "radial", "dots"];
const SPECTRUM_MIN_HZ: f64 = 30.0;
const SPECTRUM_MAX_HZ: f64 = 16_000.0;
const SPECTRUM_FLOOR_DB: f64 = -60.0;
const SPECTRUM_CEILING_DB: f64 = -3.0;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct VisualizerRect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl Default for VisualizerRect {
    fn default() -> Self {
        Self {
            x: 0.14,
            y: 0.62,
            w: 0.72,
            h: 0.26,
        }
    }
}

fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    v.max(lo).min(hi)
}

fn round6(v: f64) -> f64 {
    (v * 1_000_000.0).round() / 1_000_000.0
}

fn normalize_rect(r: VisualizerRect) -> VisualizerRect {
    let w = clamp(if r.w.is_finite() { r.w } else { 0.72 }, 0.04, 1.0);
    let h = clamp(if r.h.is_finite() { r.h } else { 0.26 }, 0.04, 1.0);
    let x = clamp(if r.x.is_finite() { r.x } else { 0.14 }, 0.0, 1.0 - w);
    let y = clamp(if r.y.is_finite() { r.y } else { 0.62 }, 0.0, 1.0 - h);
    VisualizerRect {
        x: round6(x),
        y: round6(y),
        w: round6(w),
        h: round6(h),
    }
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
pub struct VisualizerOptionsInput {
    #[serde(default)]
    pub style: Option<String>,
    #[serde(default, alias = "barCount")]
    pub bar_count: Option<u32>,
    #[serde(default, alias = "reactionSpeed")]
    pub reaction_speed: Option<f64>,
    #[serde(default)]
    pub sensitivity: Option<f64>,
    #[serde(default, alias = "peakHold")]
    pub peak_hold: Option<bool>,
    #[serde(default, alias = "peakHoldMs")]
    pub peak_hold_ms: Option<u32>,
    #[serde(default, alias = "primaryColor")]
    pub primary_color: Option<String>,
    #[serde(default, alias = "secondaryColor")]
    pub secondary_color: Option<String>,
    #[serde(default, alias = "peakColor")]
    pub peak_color: Option<String>,
    #[serde(default)]
    pub opacity: Option<f64>,
    #[serde(default)]
    pub glow: Option<f64>,
    #[serde(default)]
    pub rect: Option<VisualizerRect>,
}

impl VisualizerOptionsInput {
    fn merged_over(&self, base: &VisualizerOptionsInput) -> VisualizerOptionsInput {
        VisualizerOptionsInput {
            style: self.style.clone().or_else(|| base.style.clone()),
            bar_count: self.bar_count.or(base.bar_count),
            reaction_speed: self.reaction_speed.or(base.reaction_speed),
            sensitivity: self.sensitivity.or(base.sensitivity),
            peak_hold: self.peak_hold.or(base.peak_hold),
            peak_hold_ms: self.peak_hold_ms.or(base.peak_hold_ms),
            primary_color: self.primary_color.clone().or_else(|| base.primary_color.clone()),
            secondary_color: self.secondary_color.clone().or_else(|| base.secondary_color.clone()),
            peak_color: self.peak_color.clone().or_else(|| base.peak_color.clone()),
            opacity: self.opacity.or(base.opacity),
            glow: self.glow.or(base.glow),
            rect: self.rect.or(base.rect),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct VisualizerOptions {
    pub style: String,
    pub bar_count: usize,
    pub reaction_speed: f64,
    pub sensitivity: f64,
    pub peak_hold: bool,
    pub peak_hold_ms: u32,
    pub primary_color: String,
    pub secondary_color: String,
    pub peak_color: String,
    pub opacity: f64,
    pub glow: f64,
    pub rect: VisualizerRect,
}

fn valid_hex(raw: &str) -> Option<String> {
    let s = raw.trim().to_ascii_lowercase();
    let body = s.strip_prefix('#')?;
    if matches!(body.len(), 3 | 6 | 8) && body.chars().all(|c| c.is_ascii_hexdigit()) {
        Some(s)
    } else {
        None
    }
}

pub fn normalize_options(input: &VisualizerOptionsInput) -> VisualizerOptions {
    let style = input
        .style
        .as_deref()
        .map(str::trim)
        .filter(|s| VISUALIZER_STYLES.contains(s))
        .unwrap_or("bars")
        .to_string();
    VisualizerOptions {
        style,
        bar_count: input.bar_count.unwrap_or(48).clamp(4, 256) as usize,
        reaction_speed: round6(clamp(input.reaction_speed.unwrap_or(1.0), 0.1, 4.0)),
        sensitivity: round6(clamp(input.sensitivity.unwrap_or(1.0), 0.1, 4.0)),
        peak_hold: input.peak_hold.unwrap_or(true),
        peak_hold_ms: input.peak_hold_ms.unwrap_or(700).min(3000),
        primary_color: input
            .primary_color
            .as_deref()
            .and_then(valid_hex)
            .unwrap_or_else(|| "#22d3ee".into()),
        secondary_color: input
            .secondary_color
            .as_deref()
            .and_then(valid_hex)
            .unwrap_or_else(|| "#a855f7".into()),
        peak_color: input
            .peak_color
            .as_deref()
            .and_then(valid_hex)
            .unwrap_or_else(|| "#f8fafc".into()),
        opacity: round6(clamp(input.opacity.unwrap_or(1.0), 0.05, 1.0)),
        glow: round6(clamp(input.glow.unwrap_or(0.5), 0.0, 1.0)),
        rect: normalize_rect(input.rect.unwrap_or_default()),
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
pub struct VisualizerRenderRequest {
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default)]
    pub version: Option<u32>,
    #[serde(default, alias = "assetId")]
    pub asset_id: Option<String>,
    #[serde(default, alias = "clipId")]
    pub clip_id: Option<String>,
    #[serde(default)]
    pub options: Option<VisualizerOptionsInput>,
    #[serde(flatten)]
    pub flat: VisualizerOptionsInput,
    #[serde(default, alias = "timelineStartFrame")]
    pub timeline_start_frame: Option<i64>,
    #[serde(default, alias = "durationSec")]
    pub duration_sec: Option<f64>,
    #[serde(default, alias = "audioStartSec")]
    pub audio_start_sec: Option<f64>,
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
    #[serde(default)]
    pub fps: Option<serde_json::Value>,
    #[serde(default, alias = "addToTimeline")]
    pub add_to_timeline: Option<bool>,
    #[serde(default, alias = "multiMouse")]
    pub multi_mouse: Option<serde_json::Value>,
    #[serde(default, alias = "replaceExisting")]
    pub replace_existing: Option<bool>,
}

impl VisualizerRenderRequest {
    pub fn resolved_options(&self) -> VisualizerOptions {
        let merged = match &self.options {
            Some(nested) => nested.merged_over(&self.flat),
            None => self.flat.clone(),
        };
        normalize_options(&merged)
    }

    fn resolved_fps(&self, project_fps: Fps) -> Fps {
        match &self.fps {
            Some(serde_json::Value::Number(n)) => {
                if let Some(v) = n.as_f64().filter(|v| v.is_finite() && *v >= 1.0) {
                    return Fps {
                        num: v.round().clamp(1.0, 120.0) as u32,
                        den: 1,
                    };
                }
                project_fps
            }
            Some(serde_json::Value::Object(map)) => {
                let num = map.get("num").and_then(|v| v.as_u64()).unwrap_or(project_fps.num as u64) as u32;
                let den = map.get("den").and_then(|v| v.as_u64()).unwrap_or(project_fps.den as u64) as u32;
                if num > 0 && den > 0 {
                    Fps { num, den }
                } else {
                    project_fps
                }
            }
            _ => project_fps,
        }
    }
}

#[derive(Debug, Clone)]
pub struct SpectrumFrame {
    pub t: f64,
    pub bars: Vec<f32>,
    pub rms: f64,
    pub low: f64,
    pub mid: f64,
    pub high: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct BandShares {
    pub low: f64,
    pub mid: f64,
    pub high: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct VisualizerAnalysis {
    pub asset_id: String,
    pub algorithm: String,
    pub sample_rate: u32,
    pub fft_size: usize,
    pub hop_samples: usize,
    pub hop_sec: f64,
    pub duration_sec: f64,
    pub frame_count: usize,
    pub bar_count: usize,
    pub bpm: f64,
    pub beat_count: usize,
    pub beats: Vec<f64>,
    pub energy_curve: Vec<f64>,
    pub shares: BandShares,
    pub decode_ms: f64,
    pub analysis_ms: f64,
    pub total_ms: f64,
    #[serde(skip)]
    pub spectrum: Vec<SpectrumFrame>,
    #[serde(skip)]
    pub pcm: Vec<f32>,
}

fn decode_audio_mono_48k(path: &Path, max_sec: f64) -> Result<(Vec<f32>, f64), String> {
    let t0 = Instant::now();
    let ffmpeg = resolve_tool_bin("ffmpeg");
    let mut cmd = Command::new(&ffmpeg);
    cmd.arg("-v")
        .arg("error")
        .arg("-nostdin")
        .arg("-i")
        .arg(path)
        .arg("-vn")
        .arg("-ac")
        .arg("1")
        .arg("-ar")
        .arg(VISUALIZER_SAMPLE_RATE.to_string());
    if max_sec.is_finite() && max_sec > 0.0 {
        cmd.arg("-t").arg(format!("{max_sec:.3}"));
    }
    cmd.arg("-f").arg("f32le").arg("pipe:1");
    let output = cmd
        .output()
        .map_err(|e| format!("spawn ffmpeg visualizer decode: {e}"))?;
    if !output.status.success() {
        return Err(format!(
            "ffmpeg visualizer decode failed ({}): {}",
            output.status,
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    let mut samples = Vec::with_capacity(output.stdout.len() / 4);
    for chunk in output.stdout.chunks_exact(4) {
        let v = f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
        samples.push(if v.is_finite() { v } else { 0.0 });
    }
    Ok((samples, t0.elapsed().as_secs_f64() * 1000.0))
}

fn hann_window(n: usize) -> Vec<f64> {
    (0..n)
        .map(|i| 0.5 - 0.5 * (2.0 * PI * i as f64 / n.max(2) as f64).cos())
        .collect()
}

fn fft_in_place(re: &mut [f64], im: &mut [f64]) {
    let n = re.len();
    if n <= 1 {
        return;
    }
    let mut j = 0usize;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }
    let mut len = 2usize;
    while len <= n {
        let ang = -2.0 * PI / len as f64;
        let wlen_re = ang.cos();
        let wlen_im = ang.sin();
        let half = len >> 1;
        let mut i = 0usize;
        while i < n {
            let mut w_re = 1.0f64;
            let mut w_im = 0.0f64;
            for k in 0..half {
                let u_re = re[i + k];
                let u_im = im[i + k];
                let v_re = re[i + k + half] * w_re - im[i + k + half] * w_im;
                let v_im = re[i + k + half] * w_im + im[i + k + half] * w_re;
                re[i + k] = u_re + v_re;
                im[i + k] = u_im + v_im;
                re[i + k + half] = u_re - v_re;
                im[i + k + half] = u_im - v_im;
                let next_re = w_re * wlen_re - w_im * wlen_im;
                let next_im = w_re * wlen_im + w_im * wlen_re;
                w_re = next_re;
                w_im = next_im;
            }
            i += len;
        }
        len <<= 1;
    }
}

fn band_power(mag: &[f64], sample_rate: f64, lo: f64, hi: f64) -> f64 {
    let nyquist = sample_rate / 2.0;
    let bin_hz = sample_rate / VISUALIZER_FFT_SIZE as f64;
    let from = ((lo / bin_hz).floor() as usize).max(1);
    let to = ((hi.min(nyquist) / bin_hz).ceil() as usize).min(mag.len().saturating_sub(1));
    if to < from {
        return 0.0;
    }
    let mut sum = 0.0;
    let mut count = 0usize;
    for k in from..=to {
        sum += mag[k] * mag[k];
        count += 1;
    }
    if count > 0 { sum / count as f64 } else { 0.0 }
}

fn analyze_spectrum(samples: &[f32], bar_count: usize) -> Vec<SpectrumFrame> {
    let total = samples.len();
    if total == 0 {
        return Vec::new();
    }
    let frame_count = ((total - 1) / VISUALIZER_HOP_SIZE).max(0) + 1;
    let win = hann_window(VISUALIZER_FFT_SIZE);
    let sample_rate = VISUALIZER_SAMPLE_RATE as f64;
    let half = VISUALIZER_FFT_SIZE / 2;
    let ratio = (SPECTRUM_MAX_HZ / SPECTRUM_MIN_HZ).powf(1.0 / bar_count as f64);
    let mut ranges: Vec<(usize, usize)> = Vec::with_capacity(bar_count);
    for b in 0..bar_count {
        let lo = SPECTRUM_MIN_HZ * ratio.powi(b as i32);
        let hi = SPECTRUM_MIN_HZ * ratio.powi(b as i32 + 1);
        let bin_hz = sample_rate / VISUALIZER_FFT_SIZE as f64;
        let from = ((lo / bin_hz).floor() as usize).max(1);
        let to = ((hi / bin_hz).ceil() as usize).max(from).min(half);
        ranges.push((from, to));
    }
    let span = (SPECTRUM_CEILING_DB - SPECTRUM_FLOOR_DB).max(1e-6);
    let mut out = Vec::with_capacity(frame_count);
    let mut re = vec![0.0f64; VISUALIZER_FFT_SIZE];
    let mut im = vec![0.0f64; VISUALIZER_FFT_SIZE];
    let mut mag = vec![0.0f64; half + 1];
    for f in 0..frame_count {
        let center = (f * VISUALIZER_HOP_SIZE) as isize;
        let start = center - (half as isize);
        let mut sum_sq = 0.0f64;
        for i in 0..VISUALIZER_FFT_SIZE {
            let src = start + i as isize;
            let v = if src >= 0 && (src as usize) < total {
                samples[src as usize] as f64
            } else {
                0.0
            };
            re[i] = v * win[i];
            im[i] = 0.0;
        }
        fft_in_place(&mut re, &mut im);
        for k in 0..=half {
            mag[k] = (re[k] * re[k] + im[k] * im[k]).sqrt();
        }
        let r_start = start.max(0) as usize;
        let r_end = (start + VISUALIZER_FFT_SIZE as isize).max(0).min(total as isize) as usize;
        if r_end > r_start {
            for &s in &samples[r_start..r_end] {
                sum_sq += (s as f64) * (s as f64);
            }
        }
        let rms = if r_end > r_start {
            (sum_sq / (r_end - r_start) as f64).sqrt()
        } else {
            0.0
        };
        let low = band_power(&mag, sample_rate, 20.0, 250.0);
        let mid = band_power(&mag, sample_rate, 250.0, 4000.0);
        let high = band_power(&mag, sample_rate, 4000.0, 16000.0);
        let mut bars = Vec::with_capacity(bar_count);
        for &(from, to) in &ranges {
            let mut sum = 0.0;
            let mut count = 0usize;
            let end = to.min(mag.len().saturating_sub(1));
            for k in from..=end {
                sum += mag[k] * mag[k];
                count += 1;
            }
            let amp = if count > 0 {
                (sum / count as f64).sqrt() / half as f64
            } else {
                0.0
            };
            let db = 20.0 * amp.max(1e-7).log10();
            bars.push(clamp((db - SPECTRUM_FLOOR_DB) / span, 0.0, 1.0) as f32);
        }
        out.push(SpectrumFrame {
            t: center as f64 / sample_rate,
            bars,
            rms,
            low,
            mid,
            high,
        });
    }
    out
}

pub fn resolve_visualizer_target<'a>(
    project: &'a Project,
    asset_id: Option<&str>,
    clip_id: Option<&str>,
) -> Result<&'a montacut_ir::model::MediaAsset, String> {
    beat_host::resolve_audio_asset(project, asset_id, clip_id).map(|a| a)
}

/// Analyze a project audio target with the shared p62 FFT contract.
pub fn analyze_for_project(
    project: &Project,
    media_root: Option<&Path>,
    project_root: Option<&Path>,
    asset_id: Option<&str>,
    clip_id: Option<&str>,
    bar_count: usize,
) -> Result<VisualizerAnalysis, String> {
    let total_t0 = Instant::now();
    let (asset, map) = beat_host::resolve_audio_target(project, asset_id, clip_id)?;
    let abs = resolve_asset_abs_path(asset, media_root, project_root)
        .ok_or_else(|| format!("audio media file not found: {}", asset.rel_path))?;
    let (samples, decode_ms) = decode_audio_mono_48k(&abs, 0.0)?;
    let analysis_t0 = Instant::now();
    let spectrum = analyze_spectrum(&samples, bar_count.clamp(4, 256));
    let duration_sec = if samples.is_empty() {
        0.0
    } else {
        (samples.len() - 1) as f64 / VISUALIZER_SAMPLE_RATE as f64
    };
    let beat_analysis = beat_host::analyze_audio_file_mapped(
        &abs,
        &asset.asset_id,
        project.timeline.sequence.fps,
        project.timeline.sequence.target_duration.num,
        &BeatAnalysisOptions::default(),
        map,
    )
    .ok();
    let beats: Vec<f64> = beat_analysis
        .as_ref()
        .map(|a| a.beats.iter().map(|b| b.time_sec).collect())
        .unwrap_or_default();
    let bpm = beat_analysis.as_ref().map(|a| a.bpm).unwrap_or(0.0);
    let energy_curve: Vec<f64> = beat_analysis
        .as_ref()
        .map(|a| a.energy_curve.iter().map(|p| p.energy).collect())
        .unwrap_or_else(|| {
            let max_rms = spectrum.iter().map(|f| f.rms).fold(0.0f64, f64::max).max(1e-9);
            spectrum.iter().map(|f| f.rms / max_rms).collect()
        });
    let n = spectrum.len().max(1) as f64;
    let low = spectrum.iter().map(|f| f.low).sum::<f64>() / n;
    let mid = spectrum.iter().map(|f| f.mid).sum::<f64>() / n;
    let high = spectrum.iter().map(|f| f.high).sum::<f64>() / n;
    let total = (low + mid + high).max(1e-12);
    let analysis_ms = analysis_t0.elapsed().as_secs_f64() * 1000.0;
    Ok(VisualizerAnalysis {
        asset_id: asset.asset_id.clone(),
        algorithm: VISUALIZER_ALGORITHM.into(),
        sample_rate: VISUALIZER_SAMPLE_RATE,
        fft_size: VISUALIZER_FFT_SIZE,
        hop_samples: VISUALIZER_HOP_SIZE,
        hop_sec: VISUALIZER_HOP_SIZE as f64 / VISUALIZER_SAMPLE_RATE as f64,
        duration_sec: round6(duration_sec),
        frame_count: spectrum.len(),
        bar_count: bar_count.clamp(4, 256),
        bpm: round6(bpm),
        beat_count: beats.len(),
        beats,
        energy_curve,
        shares: BandShares {
            low: round6(low / total),
            mid: round6(mid / total),
            high: round6(high / total),
        },
        decode_ms: round6(decode_ms),
        analysis_ms: round6(analysis_ms),
        total_ms: round6(total_t0.elapsed().as_secs_f64() * 1000.0),
        spectrum,
        pcm: samples,
    })
}

#[derive(Debug, Clone)]
pub struct VisualizerFrame {
    pub t: f64,
    pub bars: Vec<f32>,
    pub peaks: Vec<f32>,
    pub energy: f32,
    pub beat_pulse: f32,
    pub waveform: Vec<f32>,
}

fn spectrum_at_time(spectrum: &[SpectrumFrame], hop_sec: f64, t: f64, bar_count: usize, out: &mut [f64]) {
    if spectrum.is_empty() {
        out.fill(0.0);
        return;
    }
    let idx = ((t / hop_sec.max(1e-6)).round() as isize).clamp(0, spectrum.len() as isize - 1) as usize;
    let a = &spectrum[idx];
    let b = &spectrum[(idx + 1).min(spectrum.len() - 1)];
    let f = if b.t > a.t + 1e-9 {
        clamp((t - a.t) / (b.t - a.t), 0.0, 1.0)
    } else {
        0.0
    };
    for i in 0..bar_count {
        let va = a.bars.get(i).copied().unwrap_or(0.0) as f64;
        let vb = b.bars.get(i).copied().unwrap_or(va as f32) as f64;
        out[i] = va * (1.0 - f) + vb * f;
    }
}

fn beat_pulse_at(beats: &[f64], t: f64) -> f32 {
    let mut best = 0.0f64;
    for &bt in beats {
        let d = t - bt;
        if d < -0.12 || d > 0.45 {
            continue;
        }
        let width = if d >= 0.0 { 0.11 } else { 0.06 };
        let v = (-(d * d) / (2.0 * width * width)).exp();
        if v > best {
            best = v;
        }
    }
    best as f32
}

fn sample_waveform(pcm: &[f32], t: f64, count: usize, sensitivity: f64) -> Vec<f32> {
    let mut out = vec![0.0f32; count];
    if pcm.is_empty() {
        return out;
    }
    let center = (t * VISUALIZER_SAMPLE_RATE as f64).round() as isize;
    let start = center - 512;
    let step = (1024.0) / (count.max(2) - 1) as f64;
    for (i, slot) in out.iter_mut().enumerate() {
        let pos = start + (i as f64 * step).round() as isize;
        let v = if pos >= 0 && (pos as usize) < pcm.len() {
            pcm[pos as usize] as f64
        } else {
            0.0
        };
        *slot = clamp(v * sensitivity * 1.6, -1.0, 1.0) as f32;
    }
    out
}

/// Build smoothed frames (attack/release + peak hold + beat pulse) at output fps.
pub fn build_frames(
    analysis: &VisualizerAnalysis,
    options: &VisualizerOptions,
    fps: f64,
    start_sec: f64,
    duration_sec: f64,
) -> Vec<VisualizerFrame> {
    let fps = clamp(fps, 1.0, 240.0);
    let frame_count = ((duration_sec * fps).round() as usize).max(1);
    let bar_count = options.bar_count;
    let dt = 1.0 / fps;
    let speed = options.reaction_speed;
    let attack = 1.0 - (-dt * 22.0 * speed).exp();
    let release = 1.0 - (-dt * 6.0 * speed).exp();
    let peak_decay = dt * 0.8 * speed.sqrt();
    let hold_frames = ((options.peak_hold_ms as f64 / 1000.0) * fps).round() as i32;
    let mut smooth = vec![0.0f64; bar_count];
    let mut peaks = vec![0.0f64; bar_count];
    let mut holds = vec![0i32; bar_count];
    let mut raw = vec![0.0f64; bar_count];
    let max_rms = analysis.spectrum.iter().map(|f| f.rms).fold(0.0f64, f64::max).max(1e-9);
    let mut frames = Vec::with_capacity(frame_count);
    for i in 0..frame_count {
        let t = start_sec + i as f64 * dt;
        spectrum_at_time(&analysis.spectrum, analysis.hop_sec, t, bar_count, &mut raw);
        let mut bars = vec![0.0f32; bar_count];
        let mut peak_out = vec![0.0f32; bar_count];
        for b in 0..bar_count {
            let target = clamp(raw[b] * options.sensitivity, 0.0, 1.0);
            if i == 0 {
                smooth[b] = target;
                peaks[b] = target;
            } else {
                let k = if target > smooth[b] { attack } else { release };
                smooth[b] += (target - smooth[b]) * k;
                if target >= peaks[b] {
                    peaks[b] = target;
                    holds[b] = hold_frames;
                } else if holds[b] > 0 {
                    holds[b] -= 1;
                } else {
                    peaks[b] = smooth[b].max(peaks[b] - peak_decay);
                }
            }
            bars[b] = round6(clamp(smooth[b], 0.0, 1.0)) as f32;
            peak_out[b] = round6(clamp(peaks[b], 0.0, 1.0)) as f32;
        }
        let idx = ((t / analysis.hop_sec.max(1e-6)).round() as isize)
            .clamp(0, analysis.spectrum.len().saturating_sub(1) as isize) as usize;
        let rms = analysis.spectrum.get(idx).map(|f| f.rms).unwrap_or(0.0);
        frames.push(VisualizerFrame {
            t: round6(t),
            bars,
            peaks: peak_out,
            energy: clamp(rms / max_rms, 0.0, 1.0) as f32,
            beat_pulse: beat_pulse_at(&analysis.beats, t),
            waveform: if options.style == "waveform" {
                sample_waveform(&analysis.pcm, t, 128, options.sensitivity)
            } else {
                Vec::new()
            },
        });
    }
    frames
}

// ── RGBA rasterizer (transparent background) ────────────────────────────────

fn parse_hex(hex: &str) -> [u8; 4] {
    let s = hex.trim().trim_start_matches('#');
    if !s.is_ascii() {
        return [255; 4];
    }
    let expanded = match s.len() {
        3 => s.chars().flat_map(|c| [c, c]).collect::<String>(),
        6 => format!("{s}ff"),
        8 => s.to_string(),
        _ => return [255, 255, 255, 255],
    };
    let p = |i: usize| u8::from_str_radix(&expanded[i..i + 2], 16).unwrap_or(255);
    [p(0), p(2), p(4), p(6)]
}

fn lerp_color(a: [u8; 4], b: [u8; 4], f: f64) -> [u8; 4] {
    let t = clamp(f, 0.0, 1.0);
    let mix = |x: u8, y: u8| (x as f64 + (y as f64 - x as f64) * t).round() as u8;
    [mix(a[0], b[0]), mix(a[1], b[1]), mix(a[2], b[2]), mix(a[3], b[3])]
}

fn blend_px(buf: &mut [u8], w: usize, h: usize, x: isize, y: isize, c: [u8; 4], alpha_scale: f64) {
    if x < 0 || y < 0 || x as usize >= w || y as usize >= h {
        return;
    }
    let sa = clamp((c[3] as f64 / 255.0) * alpha_scale, 0.0, 1.0);
    if sa <= 0.0 {
        return;
    }
    let i = (y as usize * w + x as usize) * 4;
    let da = buf[i + 3] as f64 / 255.0;
    let out_a = sa + da * (1.0 - sa);
    if out_a <= 0.0 {
        return;
    }
    for ch in 0..3 {
        let out = (c[ch] as f64 * sa + buf[i + ch] as f64 * da * (1.0 - sa)) / out_a;
        buf[i + ch] = out.round().clamp(0.0, 255.0) as u8;
    }
    buf[i + 3] = (out_a * 255.0).round().clamp(0.0, 255.0) as u8;
}

#[allow(clippy::too_many_arguments)]
fn fill_rect(
    buf: &mut [u8],
    w: usize,
    h: usize,
    x0: f64,
    y0: f64,
    rw: f64,
    rh: f64,
    c: [u8; 4],
    alpha_scale: f64,
    radius: f64,
) {
    let xa = x0.floor().max(0.0) as isize;
    let ya = y0.floor().max(0.0) as isize;
    let xb = ((x0 + rw - 1.0).ceil() as isize).min(w as isize - 1);
    let yb = ((y0 + rh - 1.0).ceil() as isize).min(h as isize - 1);
    let r = radius.max(0.0).min(rw / 2.0).min(rh / 2.0);
    for y in ya..=yb {
        for x in xa..=xb {
            if r > 0.0 {
                let px = x as f64 + 0.5;
                let py = y as f64 + 0.5;
                let xlo = x0 + r;
                let xhi = (x0 + rw - r).max(xlo);
                let ylo = y0 + r;
                let yhi = (y0 + rh - r).max(ylo);
                let cx = px.clamp(xlo, xhi);
                let cy = py.clamp(ylo, yhi);
                if (px - cx).powi(2) + (py - cy).powi(2) > r * r {
                    continue;
                }
            }
            blend_px(buf, w, h, x, y, c, alpha_scale);
        }
    }
}

fn fill_disc(buf: &mut [u8], w: usize, h: usize, cx: f64, cy: f64, radius: f64, c: [u8; 4], alpha_scale: f64) {
    let xa = (cx - radius).floor().max(0.0) as isize;
    let xb = ((cx + radius).ceil() as isize).min(w as isize - 1);
    let ya = (cy - radius).floor().max(0.0) as isize;
    let yb = ((cy + radius).ceil() as isize).min(h as isize - 1);
    let r2 = radius * radius;
    for y in ya..=yb {
        for x in xa..=xb {
            let dx = x as f64 + 0.5 - cx;
            let dy = y as f64 + 0.5 - cy;
            if dx * dx + dy * dy <= r2 {
                blend_px(buf, w, h, x, y, c, alpha_scale);
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn draw_segment(
    buf: &mut [u8],
    w: usize,
    h: usize,
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
    thickness: f64,
    c: [u8; 4],
    alpha_scale: f64,
) {
    let half = (thickness / 2.0).max(0.5);
    let xa = (x0.min(x1) - half - 1.0).floor().max(0.0) as isize;
    let xb = ((x0.max(x1) + half + 1.0).ceil() as isize).min(w as isize - 1);
    let ya = (y0.min(y1) - half - 1.0).floor().max(0.0) as isize;
    let yb = ((y0.max(y1) + half + 1.0).ceil() as isize).min(h as isize - 1);
    let vx = x1 - x0;
    let vy = y1 - y0;
    let len2 = (vx * vx + vy * vy).max(1e-12);
    for y in ya..=yb {
        for x in xa..=xb {
            let px = x as f64 + 0.5;
            let py = y as f64 + 0.5;
            let t = clamp(((px - x0) * vx + (py - y0) * vy) / len2, 0.0, 1.0);
            let dx = px - (x0 + t * vx);
            let dy = py - (y0 + t * vy);
            if dx * dx + dy * dy <= half * half {
                blend_px(buf, w, h, x, y, c, alpha_scale);
            }
        }
    }
}

pub fn rasterize_frame(frame: &VisualizerFrame, options: &VisualizerOptions, width: u32, height: u32) -> Vec<u8> {
    let w = width.max(1) as usize;
    let h = height.max(1) as usize;
    let mut buf = vec![0u8; w * h * 4];
    let rect = options.rect;
    let rx = rect.x * w as f64;
    let ry = rect.y * h as f64;
    let rw = rect.w * w as f64;
    let rh = rect.h * h as f64;
    let primary = parse_hex(&options.primary_color);
    let secondary = parse_hex(&options.secondary_color);
    let peak_color = parse_hex(&options.peak_color);
    let alpha_scale = options.opacity;
    let glow = clamp(options.glow, 0.0, 1.0);
    let pulse = frame.beat_pulse as f64;
    let energy = frame.energy as f64;
    let bars = &frame.bars;
    let peaks = &frame.peaks;
    let n = bars.len().max(1);

    match options.style.as_str() {
        "mirror" => {
            let slot = rw / n as f64;
            let gap = slot * 0.28;
            let bar_w = (slot - gap).max(1.0);
            let mid_y = ry + rh / 2.0;
            for b in 0..n {
                let x = rx + slot * b as f64 + gap / 2.0;
                let bh = ((bars[b] as f64) * (rh / 2.0)).max(1.0);
                if glow > 0.0 {
                    fill_rect(&mut buf, w, h, x - 2.0, mid_y - bh - 2.0, bar_w + 4.0, bh * 2.0 + 4.0, primary, alpha_scale * (0.12 * glow + pulse * 0.06), 3.0);
                }
                let steps = (bh * 2.0).ceil().max(1.0) as usize;
                for s in 0..steps {
                    let yy = mid_y - bh + (s as f64 / steps as f64) * bh * 2.0;
                    let f = ((yy + 0.5 - mid_y).abs() / bh.max(1.0)).clamp(0.0, 1.0);
                    let c = lerp_color(primary, secondary, f);
                    fill_rect(&mut buf, w, h, x, yy, bar_w, (bh * 2.0 / steps as f64).max(1.0), c, alpha_scale, 0.0);
                }
                if options.peak_hold {
                    let ph = ((peaks[b] as f64) * (rh / 2.0)).max(1.0);
                    fill_rect(&mut buf, w, h, x, mid_y - ph - 2.0, bar_w, 2.0, peak_color, alpha_scale, 0.0);
                    fill_rect(&mut buf, w, h, x, mid_y + ph, bar_w, 2.0, peak_color, alpha_scale, 0.0);
                }
            }
        }
        "dots" => {
            let slot = rw / n as f64;
            let gap = slot * 0.34;
            let bar_w = (slot - gap).max(1.0);
            let rows = 8usize;
            let dot_r = (bar_w.min(rh / rows as f64) * 0.32).max(1.0);
            for b in 0..n {
                let cx = rx + slot * (b as f64 + 0.5);
                let lit = bars[b] as f64 * rows as f64;
                let peak_row = peaks[b] as f64 * rows as f64;
                for r in 0..rows {
                    let cy = ry + rh - (r as f64 + 0.5) * (rh / rows as f64);
                    let on = (r as f64) < lit;
                    let is_peak = options.peak_hold
                        && ((r as f64 + 0.5) - peak_row).abs() < 0.55
                        && peak_row > lit + 0.2;
                    if !on && !is_peak {
                        continue;
                    }
                    let c = if is_peak {
                        peak_color
                    } else {
                        lerp_color(primary, secondary, r as f64 / (rows - 1) as f64)
                    };
                    if glow > 0.0 && on {
                        fill_disc(&mut buf, w, h, cx, cy, dot_r * 1.85, c, alpha_scale * (0.14 * glow + pulse * 0.08));
                    }
                    let a = if on {
                        0.55 + 0.45 * (r as f64 + 1.0) / rows as f64
                    } else {
                        0.9
                    };
                    fill_disc(&mut buf, w, h, cx, cy, dot_r, c, alpha_scale * a);
                }
            }
        }
        "waveform" => {
            let mid_y = ry + rh / 2.0;
            let amp = rh / 2.0;
            let thickness = (rh * 0.045).clamp(2.0, 5.0);
            let mut pts: Vec<(f64, f64)> = Vec::new();
            if !frame.waveform.is_empty() {
                let m = frame.waveform.len();
                for (i, &v) in frame.waveform.iter().enumerate() {
                    let x = rx + rw * i as f64 / (m.max(2) - 1) as f64;
                    pts.push((x, mid_y + v as f64 * amp));
                }
            } else {
                let cols = 64usize;
                for i in 0..cols {
                    let x = rx + rw * i as f64 / (cols - 1) as f64;
                    let v = (bars[i % n] as f64 - 0.5) * 2.0;
                    pts.push((x, mid_y + v * amp * 0.8));
                }
            }
            if glow > 0.0 {
                for pair in pts.windows(2) {
                    draw_segment(&mut buf, w, h, pair[0].0, pair[0].1, pair[1].0, pair[1].1, thickness + 5.0, primary, alpha_scale * (0.12 * glow + pulse * 0.06));
                }
            }
            for pair in pts.windows(2) {
                draw_segment(&mut buf, w, h, pair[0].0, pair[0].1, pair[1].0, pair[1].1, thickness, primary, alpha_scale);
            }
            draw_segment(&mut buf, w, h, rx, mid_y, rx + rw, mid_y, (rh * 0.012).max(1.0), secondary, alpha_scale * (0.35 + energy * 0.4));
        }
        "radial" => {
            let cx = rx + rw / 2.0;
            let cy = ry + rh / 2.0;
            let erx = rw / 2.0;
            let ery = rh / 2.0;
            let inner_rx = erx * (0.32 + pulse * 0.06);
            let inner_ry = ery * (0.32 + pulse * 0.06);
            let outer_rx = erx * 0.94;
            let outer_ry = ery * 0.94;
            let thickness = ((PI * (inner_rx + inner_ry)) / n as f64 * 0.58).max(1.5);
            for b in 0..n {
                let ang = -PI / 2.0 + (2.0 * PI * b as f64) / n as f64;
                let ca = ang.cos();
                let sa = ang.sin();
                let v = bars[b] as f64;
                let x0 = cx + ca * inner_rx;
                let y0 = cy + sa * inner_ry;
                let x1 = cx + ca * (inner_rx + v * (outer_rx - inner_rx));
                let y1 = cy + sa * (inner_ry + v * (outer_ry - inner_ry));
                let c = lerp_color(primary, secondary, v);
                if glow > 0.0 {
                    draw_segment(&mut buf, w, h, x0, y0, x1, y1, thickness + 5.0, primary, alpha_scale * (0.13 * glow + pulse * 0.06));
                }
                draw_segment(&mut buf, w, h, x0, y0, x1, y1, thickness, c, alpha_scale);
                if options.peak_hold && peaks[b] > 0.02 {
                    let pv = peaks[b] as f64;
                    let px = cx + ca * (inner_rx + pv * (outer_rx - inner_rx));
                    let py = cy + sa * (inner_ry + pv * (outer_ry - inner_ry));
                    fill_disc(&mut buf, w, h, px, py, thickness * 0.45, peak_color, alpha_scale);
                }
            }
            let seg = 48usize;
            for i in 0..seg {
                let a0 = 2.0 * PI * i as f64 / seg as f64;
                let a1 = 2.0 * PI * (i + 1) as f64 / seg as f64;
                draw_segment(
                    &mut buf, w, h,
                    cx + a0.cos() * inner_rx * 0.72, cy + a0.sin() * inner_ry * 0.72,
                    cx + a1.cos() * inner_rx * 0.72, cy + a1.sin() * inner_ry * 0.72,
                    (erx.min(ery) * 0.03).max(1.0), secondary, alpha_scale * (0.45 + energy * 0.35),
                );
            }
        }
        _ => {
            let slot = rw / n as f64;
            let gap = slot * 0.28;
            let bar_w = (slot - gap).max(1.0);
            for b in 0..n {
                let x = rx + slot * b as f64 + gap / 2.0;
                let bh = ((bars[b] as f64) * rh).max(1.0);
                let y = ry + rh - bh;
                if glow > 0.0 {
                    fill_rect(&mut buf, w, h, x - 2.0, y - 2.0, bar_w + 4.0, bh + 4.0, primary, alpha_scale * (0.13 * glow + pulse * 0.07), 4.0);
                }
                let steps = bh.ceil().max(1.0) as usize;
                for s in 0..steps {
                    let f = s as f64 / (steps.max(2) - 1) as f64;
                    let c = lerp_color(primary, secondary, f);
                    let yy = y + bh * s as f64 / steps as f64;
                    let radius = if s == steps - 1 { (bar_w / 2.0).min(3.0) } else { 0.0 };
                    fill_rect(&mut buf, w, h, x, yy, bar_w, (bh / steps as f64).max(1.0), c, alpha_scale, radius);
                }
                if options.peak_hold && peaks[b] > 0.01 {
                    let py = ry + rh - peaks[b] as f64 * rh;
                    fill_rect(&mut buf, w, h, x, py - 2.0, bar_w, 2.0, peak_color, alpha_scale, 0.0);
                }
            }
        }
    }
    buf
}

#[derive(Debug, Clone, Serialize)]
pub struct VisualizerRenderArtifact {
    pub asset_id: String,
    pub algorithm: String,
    pub style: String,
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub frame_count: usize,
    pub duration_sec: f64,
    pub timeline_start_frame: i64,
    pub audio_start_sec: f64,
    pub bar_count: usize,
    pub options: VisualizerOptions,
    pub out_path: String,
    pub webm_sha256: String,
    pub webm_bytes: u64,
    pub analysis_ms: f64,
    pub render_ms: f64,
    pub encode_ms: f64,
    pub total_ms: f64,
    pub analysis: VisualizerAnalysis,
}

/// Render a transparent WebM clip for the request and return its artifact.
/// `add_to_timeline` is handled by the server (asset import + overlay clip).
#[allow(clippy::too_many_arguments)]
pub fn render_clip(
    project: &Project,
    media_root: Option<&Path>,
    project_root: Option<&Path>,
    cache_dir: &Path,
    req: &VisualizerRenderRequest,
) -> Result<VisualizerRenderArtifact, String> {
    let total_t0 = Instant::now();
    let options = req.resolved_options();
    let analysis = analyze_for_project(
        project,
        media_root,
        project_root,
        req.asset_id.as_deref(),
        req.clip_id.as_deref(),
        options.bar_count,
    )?;
    let seq = &project.timeline.sequence;
    let fps = req.resolved_fps(seq.fps);
    let fps_f = fps.num as f64 / fps.den.max(1) as f64;
    let width = req.width.filter(|w| *w >= 16).unwrap_or(seq.width).min(16384);
    let height = req.height.filter(|h| *h >= 16).unwrap_or(seq.height).min(16384);
    let start_frame = req
        .timeline_start_frame
        .unwrap_or(0)
        .clamp(0, seq.target_duration.num.max(1) - 1);
    let remaining_frames = (seq.target_duration.num - start_frame).max(1);
    let max_dur = (remaining_frames as f64 / fps_f).max(0.1);
    let duration_sec = req
        .duration_sec
        .filter(|d| d.is_finite() && *d > 0.0)
        .map(|d| clamp(d, 0.1, max_dur))
        .unwrap_or_else(|| clamp(analysis.duration_sec, 0.1, max_dur));
    let audio_start_sec = req
        .audio_start_sec
        .filter(|v| v.is_finite() && *v >= 0.0)
        .unwrap_or(start_frame as f64 / fps_f);
    let render_t0 = Instant::now();
    let frames = build_frames(&analysis, &options, fps_f, audio_start_sec, duration_sec);
    let render_ms = render_t0.elapsed().as_secs_f64() * 1000.0;
    let frame_count = frames.len();

    let media_root_dir = media_root
        .map(Path::to_path_buf)
        .unwrap_or_else(|| cache_dir.join("media"));
    let vis_dir = media_root_dir.join("visualizer");
    fs::create_dir_all(&vis_dir).map_err(|e| format!("create visualizer dir: {e}"))?;
    let recipe_json = serde_json::to_string(&serde_json::json!({
        "algorithm": VISUALIZER_ALGORITHM,
        "asset_id": analysis.asset_id,
        "options": options,
        "width": width,
        "height": height,
        "fps": fps.num,
        "start_frame": start_frame,
        "duration_sec": duration_sec,
        "audio_start_sec": audio_start_sec,
    }))
    .unwrap_or_default();
    let mut hasher = Sha256::new();
    hasher.update(recipe_json.as_bytes());
    hasher.update(analysis.asset_id.as_bytes());
    let digest = format!("{:x}", hasher.finalize());
    let file_name = format!("vis_{}_{}.webm", analysis.asset_id.replace(|c: char| !c.is_ascii_alphanumeric() && c != '_', "_"), &digest[..10]);
    let out_path = vis_dir.join(file_name);
    let tmp_path = vis_dir.join(format!("tmp_{}.webm", &digest[..12]));

    let encode_t0 = Instant::now();
    let ffmpeg = resolve_tool_bin("ffmpeg");
    let mut child = Command::new(&ffmpeg)
        .arg("-y")
        .arg("-v")
        .arg("error")
        .arg("-f")
        .arg("rawvideo")
        .arg("-pix_fmt")
        .arg("rgba")
        .arg("-s")
        .arg(format!("{width}x{height}"))
        .arg("-r")
        .arg(format!("{}", fps_f))
        .arg("-i")
        .arg("-")
        .arg("-an")
        .arg("-c:v")
        .arg("libvpx-vp9")
        .arg("-pix_fmt")
        .arg("yuva420p")
        .arg("-b:v")
        .arg("0")
        .arg("-crf")
        .arg("28")
        .arg("-row-mt")
        .arg("1")
        .arg("-auto-alt-ref")
        .arg("0")
        .arg("-metadata:s:v:0")
        .arg("alpha_mode=1")
        .arg(&tmp_path)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("spawn ffmpeg visualizer encode: {e}"))?;
    {
        let stdin = child.stdin.as_mut().ok_or_else(|| "missing ffmpeg stdin".to_string())?;
        for frame in &frames {
            let rgba = rasterize_frame(frame, &options, width, height);
            stdin
                .write_all(&rgba)
                .map_err(|e| format!("write visualizer frame: {e}"))?;
        }
    }
    let out = child
        .wait_with_output()
        .map_err(|e| format!("wait ffmpeg visualizer encode: {e}"))?;
    if !out.status.success() {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!(
            "ffmpeg visualizer encode failed ({}): {}",
            out.status,
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    fs::rename(&tmp_path, &out_path).map_err(|e| format!("rename visualizer webm: {e}"))?;
    let encode_ms = encode_t0.elapsed().as_secs_f64() * 1000.0;
    let bytes = fs::read(&out_path).map_err(|e| format!("read visualizer webm: {e}"))?;
    let webm_sha256 = format!("{:x}", Sha256::digest(&bytes));
    Ok(VisualizerRenderArtifact {
        asset_id: analysis.asset_id.clone(),
        algorithm: VISUALIZER_ALGORITHM.into(),
        style: options.style.clone(),
        width,
        height,
        fps: (fps_f.round() as u32).max(1),
        frame_count,
        duration_sec: round6(frame_count as f64 / fps_f),
        timeline_start_frame: start_frame,
        audio_start_sec: round6(audio_start_sec),
        bar_count: options.bar_count,
        options,
        out_path: out_path.to_string_lossy().to_string(),
        webm_sha256,
        webm_bytes: bytes.len() as u64,
        analysis_ms: analysis.total_ms,
        render_ms: round6(render_ms),
        encode_ms: round6(encode_ms),
        total_ms: round6(total_t0.elapsed().as_secs_f64() * 1000.0),
        analysis,
    })
}

/// Returns true when an asset is a generated transparent visualizer clip
/// (alpha WebM overlay that must composite over the primary video).
pub fn is_alpha_overlay_asset(asset: &montacut_ir::model::MediaAsset) -> bool {
    asset.media_kind == MediaKind::Video
        && asset
            .rel_path
            .to_ascii_lowercase()
            .ends_with(".webm")
}

/// Pick or create a video_overlay track for the visualizer clip.
pub fn ensure_visualizer_track(project: &Project) -> (Option<Track>, String) {
    if let Some(track) = project
        .timeline
        .tracks
        .iter()
        .find(|t| t.kind == TrackKind::VideoOverlay && t.track_id == "trk_visualizer")
        .or_else(|| project.timeline.tracks.iter().find(|t| t.kind == TrackKind::VideoOverlay))
    {
        return (None, track.track_id.clone());
    }
    let max_order = project.timeline.tracks.iter().map(|t| t.order).max().unwrap_or(0);
    let mut n = 1u32;
    let track_id = loop {
        let id = if n == 1 {
            "trk_visualizer".to_string()
        } else {
            format!("trk_visualizer_{n}")
        };
        if !project.timeline.tracks.iter().any(|t| t.track_id == id) {
            break id;
        }
        n += 1;
    };
    (
        Some(Track {
            track_id: track_id.clone(),
            kind: TrackKind::VideoOverlay,
            order: max_order + 1,
            magnetic_mode: false,
            muted: false,
            solo: false,
            export_enabled: true,
        }),
        track_id,
    )
}

pub fn frames_t(frame: i64, fps: Fps) -> RationalTime {
    RationalTime::new(frame, fps.num, fps.den)
}

pub fn overlay_role_hint() -> AssetRole {
    AssetRole::Other
}

pub fn clip_duration_frames(artifact: &VisualizerRenderArtifact, fps: Fps) -> i64 {
    let fps_f = fps.num as f64 / fps.den.max(1) as f64;
    ((artifact.duration_sec * fps_f).round() as i64).max(1)
}

/// Parse a request's `energy_curve` shape (kept for API compatibility tests).
pub fn energy_curve_points(analysis: &VisualizerAnalysis) -> Vec<EnergyCurvePoint> {
    analysis
        .energy_curve
        .iter()
        .enumerate()
        .map(|(i, &e)| EnergyCurvePoint {
            frame: i as i64,
            time_sec: i as f64 * 0.5,
            energy: e,
            energy_milli: (e * 1000.0).round().clamp(0.0, 1000.0) as u16,
        })
        .collect()
}

/// Save the analysis JSON sidecar next to the clip for evidence/AI consumers.
pub fn write_analysis_sidecar(artifact: &VisualizerRenderArtifact) -> Result<PathBuf, String> {
    let path = PathBuf::from(&artifact.out_path).with_extension("analysis.json");
    let text = serde_json::to_string_pretty(&serde_json::json!({
        "algorithm": artifact.algorithm,
        "style": artifact.style,
        "width": artifact.width,
        "height": artifact.height,
        "fps": artifact.fps,
        "frame_count": artifact.frame_count,
        "duration_sec": artifact.duration_sec,
        "bar_count": artifact.bar_count,
        "bpm": artifact.analysis.bpm,
        "beat_count": artifact.analysis.beat_count,
        "shares": artifact.analysis.shares,
        "timings_ms": {
            "analysis": artifact.analysis_ms,
            "render": artifact.render_ms,
            "encode": artifact.encode_ms,
            "total": artifact.total_ms,
        },
        "webm_sha256": artifact.webm_sha256,
        "webm_bytes": artifact.webm_bytes,
    }))
    .map_err(|e| e.to_string())?;
    fs::write(&path, text).map_err(|e| format!("write analysis sidecar: {e}"))?;
    Ok(path)
}

#[cfg(test)]
mod tests {
    #[test]
    fn hex_color_regression() {
        let parse = |raw: &str| super::parse_hex(raw);
        for raw in ["#가나", "가나다", "#가나00", "가"] {
            assert_eq!(parse(raw), [255; 4]);
        }
        assert_eq!(parse("#00ff00"), [0, 255, 0, 255]);
        assert_eq!(parse("ff8800"), [255, 136, 0, 255]);
    }

    use super::*;

    fn sine(freq: f64, seconds: f64, rate: u32) -> Vec<f32> {
        let n = (seconds * rate as f64) as usize;
        (0..n)
            .map(|i| {
                let t = i as f64 / rate as f64;
                (0.5 * (2.0 * PI * freq * t).sin()) as f32
            })
            .collect()
    }

    #[test]
    fn spectrum_bars_separate_low_and_high_tones() {
        let low = analyze_spectrum(&sine(60.0, 0.5, VISUALIZER_SAMPLE_RATE), 32);
        let high = analyze_spectrum(&sine(9000.0, 0.5, VISUALIZER_SAMPLE_RATE), 32);
        assert!(!low.is_empty());
        let low_peak = low[8]
            .bars
            .iter()
            .enumerate()
            .max_by(|a, b| a.1.partial_cmp(b.1).unwrap())
            .unwrap()
            .0;
        let high_peak = high[8]
            .bars
            .iter()
            .enumerate()
            .max_by(|a, b| a.1.partial_cmp(b.1).unwrap())
            .unwrap()
            .0;
        assert!(low_peak < 10, "low peak idx {low_peak}");
        assert!(high_peak > 20, "high peak idx {high_peak}");
    }

    #[test]
    fn options_normalize_aliases_and_clamps() {
        let input: VisualizerOptionsInput = serde_json::from_value(serde_json::json!({
            "style": "radial",
            "barCount": 999,
            "reactionSpeed": 9.0,
            "peak_hold": false,
            "peakHoldMs": 9999,
            "primaryColor": "#0f0",
            "rect": { "x": 0.9, "y": 0.9, "w": 0.5, "h": 0.5 }
        }))
        .unwrap();
        let opts = normalize_options(&input);
        assert_eq!(opts.style, "radial");
        assert_eq!(opts.bar_count, 256);
        assert_eq!(opts.reaction_speed, 4.0);
        assert!(!opts.peak_hold);
        assert_eq!(opts.peak_hold_ms, 3000);
        assert_eq!(opts.primary_color, "#0f0");
        assert_eq!(opts.rect.x, 0.5);
    }

    #[test]
    fn frames_peak_hold_decays_and_reaction_speed_changes_rise() {
        // Spectrum with a single loud burst then silence.
        let mut spectrum = Vec::new();
        for i in 0..40 {
            let loud = (6..14).contains(&i);
            spectrum.push(SpectrumFrame {
                t: i as f64 / 60.0,
                bars: vec![if loud { 0.9 } else { 0.0 }; 8],
                rms: if loud { 0.8 } else { 0.0 },
                low: 0.0,
                mid: 0.0,
                high: 0.0,
            });
        }
        let analysis = VisualizerAnalysis {
            asset_id: "ast_t".into(),
            algorithm: VISUALIZER_ALGORITHM.into(),
            sample_rate: VISUALIZER_SAMPLE_RATE,
            fft_size: VISUALIZER_FFT_SIZE,
            hop_samples: VISUALIZER_HOP_SIZE,
            hop_sec: VISUALIZER_HOP_SIZE as f64 / VISUALIZER_SAMPLE_RATE as f64,
            duration_sec: 1.0,
            frame_count: spectrum.len(),
            bar_count: 8,
            bpm: 120.0,
            beat_count: 0,
            beats: vec![],
            energy_curve: vec![],
            shares: BandShares { low: 0.0, mid: 0.0, high: 0.0 },
            decode_ms: 0.0,
            analysis_ms: 0.0,
            total_ms: 0.0,
            spectrum,
            pcm: vec![],
        };
        let fast = normalize_options(&VisualizerOptionsInput {
            style: Some("bars".into()),
            bar_count: Some(8),
            reaction_speed: Some(4.0),
            peak_hold_ms: Some(120),
            ..Default::default()
        });
        let slow = normalize_options(&VisualizerOptionsInput {
            style: Some("bars".into()),
            bar_count: Some(8),
            reaction_speed: Some(0.25),
            peak_hold_ms: Some(120),
            ..Default::default()
        });
        let fast_frames = build_frames(&analysis, &fast, 30.0, 0.0, 1.0);
        let slow_frames = build_frames(&analysis, &slow, 30.0, 0.0, 1.0);
        assert!(
            fast_frames[4].bars[0] > slow_frames[4].bars[0] + 0.1,
            "fast reaction rises earlier: fast={} slow={}",
            fast_frames[4].bars[0],
            slow_frames[4].bars[0]
        );
        let peak_at_burst = fast_frames[4].peaks[0];
        let late_peak = fast_frames[29].peaks[0];
        assert!(peak_at_burst > 0.5);
        assert!(late_peak < peak_at_burst, "peak hold should decay after hold window");
    }

    #[test]
    fn ensure_visualizer_track_reuses_existing_overlay_or_creates_one() {
        let mut project: Project = serde_json::from_value(serde_json::json!({
            "schema_version": "montacut-ir/0.2.1", "project_id": "p", "current_rev": 0, "audit_seq": 0,
            "active_branch_id": null, "assets": [], "segment_tags": [],
            "timeline": {
                "sequence": {
                    "sequence_id": "s", "name": "n", "kind": "mv", "width": 640, "height": 360,
                    "aspect_ratio": "16:9", "fps": { "num": 30, "den": 1 }, "audio_sample_rate": 48000,
                    "color_space": "bt709", "target_duration": { "num": 30, "timebase": 30, "rate_den": 1 },
                    "origin_binding": null, "template_version": null,
                    "output_policy": { "allowed_audio_roles": ["master_audio"], "embedded_audio_allowed": true }
                },
                "tracks": [{ "track_id": "trk_v1", "kind": "video_primary", "order": 0, "magnetic_mode": false, "muted": false, "solo": false, "export_enabled": true }],
                "clips": [], "subtitles": [],
                "markers": { "beat_grid_status": "MISSING", "beats": [], "song_sections": [], "vocal_sync_anchors": [], "dialogue_segments": [], "dialogue_pauses": [], "reversal_points": [] }
            },
            "lock_table": [], "cumulative_protected_set": { "as_of_rev": 0, "protected_lock_id_set": [], "entries": [] }
        }))
        .unwrap();
        let (created, tid) = ensure_visualizer_track(&project);
        assert_eq!(tid, "trk_visualizer");
        let track = created.expect("creates overlay track when absent");
        assert_eq!(track.kind, TrackKind::VideoOverlay);
        project.timeline.tracks.push(track);
        let (again, tid2) = ensure_visualizer_track(&project);
        assert!(again.is_none());
        assert_eq!(tid2, "trk_visualizer");
    }

    #[test]
    fn rasterize_is_transparent_outside_rect() {
        let opts = normalize_options(&VisualizerOptionsInput {
            style: Some("bars".into()),
            bar_count: Some(16),
            ..Default::default()
        });
        let frame = VisualizerFrame {
            t: 0.0,
            bars: vec![0.8; 16],
            peaks: vec![0.9; 16],
            energy: 0.5,
            beat_pulse: 0.2,
            waveform: vec![],
        };
        let rgba = rasterize_frame(&frame, &opts, 160, 90);
        assert_eq!(rgba.len(), 160 * 90 * 4);
        assert_eq!(rgba[3], 0, "top-left corner must be transparent");
        let visible = rgba.chunks_exact(4).filter(|p| p[3] > 20).count();
        assert!(visible > 50, "bars should be visible: {visible}");
    }
}
