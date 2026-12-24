//! Beat analysis, auto beat markers, and energy-aware beat-sync edit planning.
//!
//! Pure-Rust DSP (FFT spectral flux + autocorrelation/comb tempo search) fed by
//! an ffmpeg mono f32le decode. Every edit goes through the canonical
//! `ManualCommand` pipeline so markers and cuts stay undoable and persisted.

use crate::project_host::{ProjectHost, resolve_asset_abs_path};
use montacut_core::command::{CommandOutcome, ManualCommand};
use montacut_ir::model::{
    AssetRole, Beat, BeatKind, Id, MarkerSource, MediaKind, Project,
};
use montacut_ir::time::{Fps, RationalTime};
use montacut_media::path_escape::resolve_tool_bin;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::f64::consts::PI;
use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::Instant;

pub const BEAT_ALGORITHM: &str = "fft-spectral-flux+comb-v1";
const ANALYSIS_SAMPLE_RATE: u32 = 22_050;
const FFT_SIZE: usize = 1024;
const HOP_SIZE: usize = 256;
const ONSET_TIME_OFFSET_FRAMES: f64 = (FFT_SIZE as f64 / 2.0) / HOP_SIZE as f64;
const ENERGY_WINDOW_SEC: f64 = 0.5;

#[derive(Debug, Clone, Deserialize)]
pub struct BeatAnalysisOptions {
    #[serde(default, alias = "bpmMin")]
    pub bpm_min: Option<f64>,
    #[serde(default, alias = "bpmMax")]
    pub bpm_max: Option<f64>,
    #[serde(default, alias = "beatsPerBar")]
    pub beats_per_bar: Option<u32>,
}

impl Default for BeatAnalysisOptions {
    fn default() -> Self {
        Self {
            bpm_min: None,
            bpm_max: None,
            beats_per_bar: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct EnergyCurvePoint {
    pub frame: i64,
    pub time_sec: f64,
    pub energy: f64,
    pub energy_milli: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DetectedBeat {
    pub beat_id: String,
    pub frame: i64,
    pub time_sec: f64,
    pub bar_index: i64,
    pub beat_in_bar: u32,
    pub is_downbeat: bool,
    pub strength: f64,
    pub energy: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
pub struct EnergyStats {
    pub min: f64,
    pub max: f64,
    pub mean: f64,
    pub low_ratio: f64,
    pub high_ratio: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct BeatAnalysis {
    pub asset_id: Id,
    pub algorithm: String,
    pub sample_rate: u32,
    pub duration_sec: f64,
    pub fps_num: i64,
    pub fps_den: i64,
    pub bpm: f64,
    pub bpm_confidence: f64,
    pub beats_per_bar: u32,
    pub beat_count: usize,
    pub downbeat_count: usize,
    pub weak_count: usize,
    pub decode_ms: f64,
    pub analysis_ms: f64,
    pub total_ms: f64,
    pub beats: Vec<DetectedBeat>,
    pub energy_curve: Vec<EnergyCurvePoint>,
    pub energy_stats: EnergyStats,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct BeatCutPlanEntry {
    pub frame: i64,
    pub time_sec: f64,
    pub beat_index: usize,
    pub beat_id: String,
    pub is_downbeat: bool,
    pub energy: f64,
    pub target_duration_sec: f64,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct BeatCutPlan {
    pub beat_sync: bool,
    pub energy_strength: f64,
    pub min_clip_sec: f64,
    pub max_clip_sec: f64,
    pub base_clip_sec: f64,
    pub total_cuts: usize,
    pub avg_cut_sec: f64,
    pub min_cut_sec: f64,
    pub max_cut_sec: f64,
    pub cuts: Vec<BeatCutPlanEntry>,
    pub energy_curve: Vec<EnergyCurvePoint>,
}

#[derive(Debug, Clone, Deserialize, Default)]
pub struct BeatPlanOptions {
    #[serde(default, alias = "beatSync")]
    pub beat_sync: Option<bool>,
    #[serde(default, alias = "energyStrength")]
    pub energy_strength: Option<f64>,
    #[serde(default, alias = "minClipSec")]
    pub min_clip_sec: Option<f64>,
    #[serde(default, alias = "maxClipSec")]
    pub max_clip_sec: Option<f64>,
    #[serde(default, alias = "baseClipSec")]
    pub base_clip_sec: Option<f64>,
    #[serde(default, alias = "maxCuts")]
    pub max_cuts: Option<usize>,
}

impl BeatPlanOptions {
    pub fn normalized(&self) -> NormalizedPlanOptions {
        let min_clip_sec = self.min_clip_sec.unwrap_or(0.5).clamp(0.2, 30.0);
        let max_clip_sec = self.max_clip_sec.unwrap_or(6.0).clamp(min_clip_sec, 60.0);
        let base_default = ((min_clip_sec + max_clip_sec) * 0.5).clamp(min_clip_sec, max_clip_sec);
        let base_clip_sec = self
            .base_clip_sec
            .unwrap_or(base_default)
            .clamp(min_clip_sec, max_clip_sec);
        NormalizedPlanOptions {
            beat_sync: self.beat_sync.unwrap_or(true),
            energy_strength: self.energy_strength.unwrap_or(0.6).clamp(0.0, 1.0),
            min_clip_sec,
            max_clip_sec,
            base_clip_sec,
            max_cuts: self.max_cuts.unwrap_or(500).clamp(1, 2000),
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct NormalizedPlanOptions {
    pub beat_sync: bool,
    pub energy_strength: f64,
    pub min_clip_sec: f64,
    pub max_clip_sec: f64,
    pub base_clip_sec: f64,
    pub max_cuts: usize,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum BeatEditOperation {
    Analyze,
    ApplyMarkers {
        #[serde(default = "default_true")]
        replace_auto: bool,
    },
    Plan {
        #[serde(default, alias = "beatSync")]
        beat_sync: Option<bool>,
        #[serde(default, alias = "energyStrength")]
        energy_strength: Option<f64>,
        #[serde(default, alias = "minClipSec")]
        min_clip_sec: Option<f64>,
        #[serde(default, alias = "maxClipSec")]
        max_clip_sec: Option<f64>,
        #[serde(default, alias = "baseClipSec")]
        base_clip_sec: Option<f64>,
    },
    ApplyCuts {
        #[serde(default, alias = "trackIds")]
        track_ids: Vec<Id>,
        #[serde(default, alias = "beatSync")]
        beat_sync: Option<bool>,
        #[serde(default, alias = "energyStrength")]
        energy_strength: Option<f64>,
        #[serde(default, alias = "minClipSec")]
        min_clip_sec: Option<f64>,
        #[serde(default, alias = "maxClipSec")]
        max_clip_sec: Option<f64>,
    },
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Deserialize, Default)]
pub struct BeatEditRequest {
    #[serde(default, alias = "assetId")]
    pub asset_id: Option<Id>,
    #[serde(default, alias = "clipId")]
    pub clip_id: Option<Id>,
    #[serde(default)]
    pub options: BeatAnalysisOptions,
    #[serde(default, alias = "planOptions")]
    pub plan_options: BeatPlanOptions,
    #[serde(default, alias = "ops", alias = "steps")]
    pub operations: Vec<BeatEditOperation>,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct BeatEditResult {
    pub applied: Vec<String>,
    pub analysis: Option<BeatAnalysis>,
    pub plan: Option<BeatCutPlan>,
    pub markers_added: usize,
    pub markers_removed: usize,
    pub new_clip_ids: Vec<Id>,
}

fn frames_t(frame: i64, fps: Fps) -> RationalTime {
    RationalTime::new(frame, fps.num, fps.den)
}

fn fps_to_f64(fps: Fps) -> f64 {
    (fps.num as f64) / (fps.den.max(1) as f64)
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

pub fn resolve_audio_asset<'a>(
    project: &'a Project,
    asset_id: Option<&str>,
    clip_id: Option<&str>,
) -> Result<&'a montacut_ir::model::MediaAsset, String> {
    if let Some(id) = asset_id.filter(|s| !s.trim().is_empty()) {
        return project
            .assets
            .iter()
            .find(|a| a.asset_id == id)
            .ok_or_else(|| format!("unknown asset_id: {id}"));
    }
    if let Some(cid) = clip_id.filter(|s| !s.trim().is_empty()) {
        let clip = project
            .timeline
            .clips
            .iter()
            .find(|c| c.clip_id == cid)
            .ok_or_else(|| format!("unknown clip_id: {cid}"))?;
        return project
            .assets
            .iter()
            .find(|a| a.asset_id == clip.asset_id)
            .ok_or_else(|| format!("clip asset not found: {}", clip.asset_id));
    }
    if let Some(master) = project
        .assets
        .iter()
        .find(|a| a.role == AssetRole::MasterAudio)
    {
        return Ok(master);
    }
    if let Some(bgm) = project.assets.iter().find(|a| a.role == AssetRole::Bgm) {
        return Ok(bgm);
    }
    project
        .assets
        .iter()
        .find(|a| {
            a.media_kind == MediaKind::Audio
                && !a.role.is_guide_audio()
                && a.pool_status == montacut_ir::model::PoolStatus::ActiveValid
        })
        .or_else(|| {
            project
                .assets
                .iter()
                .find(|a| a.media_kind == MediaKind::Audio || a.embedded_audio_present)
        })
        .ok_or_else(|| "no audio asset found for beat analysis".to_string())
}

fn decode_audio_mono(path: &Path, max_sec: f64) -> Result<(Vec<f32>, f64), String> {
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
        .arg(ANALYSIS_SAMPLE_RATE.to_string());
    if max_sec.is_finite() && max_sec > 0.0 {
        cmd.arg("-t").arg(format!("{:.3}", max_sec));
    }
    cmd.arg("-f").arg("f32le").arg("pipe:1");
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("spawn ffmpeg beat decode: {e}"))?;
    let mut out = Vec::new();
    if let Some(stdout) = child.stdout.as_mut() {
        stdout
            .read_to_end(&mut out)
            .map_err(|e| format!("read ffmpeg beat decode: {e}"))?;
    }
    let status = child
        .wait()
        .map_err(|e| format!("wait ffmpeg beat decode: {e}"))?;
    if !status.success() {
        let mut err = String::new();
        if let Some(mut stderr) = child.stderr.take() {
            let _ = stderr.read_to_string(&mut err);
        }
        return Err(format!("ffmpeg beat decode failed ({status}): {}", err.trim()));
    }
    let mut samples = Vec::with_capacity(out.len() / 4);
    for chunk in out.chunks_exact(4) {
        let v = f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
        samples.push(if v.is_finite() { v } else { 0.0 });
    }
    Ok((samples, t0.elapsed().as_secs_f64() * 1000.0))
}

fn hann_window(n: usize) -> Vec<f32> {
    (0..n)
        .map(|i| {
            let x = 2.0 * PI * (i as f64) / (n.max(2) as f64);
            (0.5 - 0.5 * x.cos()) as f32
        })
        .collect()
}

/// In-place iterative radix-2 FFT.
fn fft_in_place(re: &mut [f32], im: &mut [f32]) {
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
        let ang = -2.0 * PI / (len as f64);
        let wlen_re = ang.cos() as f32;
        let wlen_im = ang.sin() as f32;
        let mut i = 0usize;
        while i < n {
            let mut w_re = 1.0f32;
            let mut w_im = 0.0f32;
            let half = len >> 1;
            for k in 0..half {
                let u_re = re[i + k];
                let u_im = im[i + k];
                let v_re = re[i + k + half] * w_re - im[i + k + half] * w_im;
                let v_im = re[i + k + half] * w_im + im[i + k + half] * w_re;
                re[i + k] = u_re + v_re;
                im[i + k] = u_im + v_im;
                re[i + k + half] = u_re - v_re;
                im[i + k + half] = u_im - v_im;
                let next_w_re = w_re * wlen_re - w_im * wlen_im;
                let next_w_im = w_re * wlen_im + w_im * wlen_re;
                w_re = next_w_re;
                w_im = next_w_im;
            }
            i += len;
        }
        len <<= 1;
    }
}

struct OnsetEnvelope {
    flux: Vec<f32>,
    frame_rate: f64,
}

fn compute_onset_envelope(samples: &[f32]) -> OnsetEnvelope {
    let frame_rate = ANALYSIS_SAMPLE_RATE as f64 / HOP_SIZE as f64;
    let frames = if samples.len() <= FFT_SIZE {
        1
    } else {
        ((samples.len() - FFT_SIZE) / HOP_SIZE) + 1
    };
    let window = hann_window(FFT_SIZE);
    let mut flux = vec![0.0f32; frames];
    let mut rms = vec![0.0f32; frames];
    let mut prev_mag = vec![0.0f32; FFT_SIZE / 2 + 1];
    let mut re = vec![0.0f32; FFT_SIZE];
    let mut im = vec![0.0f32; FFT_SIZE];
    let mut mag = vec![0.0f32; FFT_SIZE / 2 + 1];
    for f in 0..frames {
        let start = f * HOP_SIZE;
        let mut sum_sq = 0.0f64;
        for i in 0..FFT_SIZE {
            let s = samples.get(start + i).copied().unwrap_or(0.0);
            sum_sq += (s as f64) * (s as f64);
            re[i] = s * window[i];
            im[i] = 0.0;
        }
        rms[f] = (sum_sq / FFT_SIZE as f64).sqrt() as f32;
        fft_in_place(&mut re, &mut im);
        let mut flux_sum = 0.0f64;
        for k in 1..=(FFT_SIZE / 2) {
            let m = (re[k] * re[k] + im[k] * im[k]).sqrt();
            mag[k] = m;
            let d = m - prev_mag[k];
            if d > 0.0 {
                flux_sum += d as f64;
            }
        }
        flux[f] = flux_sum as f32;
        prev_mag.copy_from_slice(&mag);
    }
    let _ = rms;
    OnsetEnvelope {
        flux,
        frame_rate,
    }
}

fn sample_onset(flux: &[f32], pos: f64) -> f32 {
    if flux.is_empty() || pos < 0.0 {
        return 0.0;
    }
    let i = pos.floor() as usize;
    if i >= flux.len() {
        return 0.0;
    }
    let frac = (pos - i as f64) as f32;
    let a = flux[i];
    let b = flux.get(i + 1).copied().unwrap_or(a);
    a * (1.0 - frac) + b * frac
}

fn max_onset_in_window(flux: &[f32], center: f64, radius: f64) -> (f64, f32) {
    let lo = ((center - radius).floor().max(0.0)) as usize;
    let hi = ((center + radius).ceil().max(0.0)) as usize;
    let hi = hi.min(flux.len().saturating_sub(1));
    let mut best_i = lo.min(flux.len().saturating_sub(1));
    let mut best = 0.0f32;
    for i in lo..=hi {
        if flux[i] > best {
            best = flux[i];
            best_i = i;
        }
    }
    (best_i as f64, best)
}

fn estimate_tempo_and_phase(
    env: &OnsetEnvelope,
    bpm_min: f64,
    bpm_max: f64,
) -> (f64, f64, f64) {
    let flux = &env.flux;
    let n = flux.len();
    if n < 8 {
        return (0.0, 0.0, 0.0);
    }
    let frame_rate = env.frame_rate;
    let max_onset = flux.iter().copied().fold(0.0f32, f32::max);
    if max_onset <= 0.0 {
        return (0.0, 0.0, 0.0);
    }
    let min_lag = ((frame_rate * 60.0 / bpm_max).floor() as usize).max(2);
    let max_lag = ((frame_rate * 60.0 / bpm_min).ceil() as usize).min(n.saturating_sub(1));
    if max_lag <= min_lag {
        return (0.0, 0.0, 0.0);
    }

    // Autocorrelation over integer lags to locate candidate periods.
    let mut best_lag = min_lag;
    let mut best_acf = f64::NEG_INFINITY;
    let mut acf_scores: Vec<(usize, f64)> = Vec::with_capacity(max_lag - min_lag + 1);
    for lag in min_lag..=max_lag {
        let mut sum = 0.0f64;
        for i in lag..n {
            sum += (flux[i] as f64) * (flux[i - lag] as f64);
        }
        let score = sum / ((n - lag).max(1) as f64);
        acf_scores.push((lag, score));
        if score > best_acf {
            best_acf = score;
            best_lag = lag;
        }
    }
    let _ = best_lag;

    // Refine period/phase with direct comb scoring around the top ACF peaks.
    let mut top: Vec<(usize, f64)> = acf_scores.clone();
    top.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal).then(a.0.cmp(&b.0)));
    top.truncate(6);

    let mut best_period = top[0].0 as f64;
    let mut best_phase = 0.0f64;
    let mut best_comb = -1.0f64;

    for (lag, _) in top {
        let center = lag as f64;
        // Test fractional periods around the ACF peak.
        for step in -10..=10 {
            let period = center + step as f64 * 0.1;
            if period < min_lag as f64 || period > max_lag as f64 {
                continue;
            }
            // Coarse phase scan, then local refine.
            let mut coarse_phase = 0.0f64;
            let mut coarse_score = -1.0f64;
            let phase_steps = ((period * 2.0).ceil() as usize).max(1);
            for p in 0..phase_steps {
                let phase = p as f64 * period / phase_steps as f64;
                let mut sum = 0.0f64;
                let mut t = phase;
                let mut beats = 0usize;
                while t < n as f64 {
                    sum += sample_onset(flux, t) as f64;
                    beats += 1;
                    t += period;
                }
                let score = if beats > 0 { sum } else { 0.0 };
                if score > coarse_score {
                    coarse_score = score;
                    coarse_phase = phase;
                }
            }
            for sub in -8..=8 {
                let phase = (coarse_phase + sub as f64 * 0.125).rem_euclid(period);
                let mut sum = 0.0f64;
                let mut t = phase;
                while t < n as f64 {
                    sum += sample_onset(flux, t) as f64;
                    t += period;
                }
                if sum > best_comb + 1e-9 {
                    best_comb = sum;
                    best_period = period;
                    best_phase = phase;
                }
            }
        }
    }

    // Fine period/phase refinement around the best coarse solution.
    if best_comb > 0.0 && best_period > 0.0 {
        let coarse_period = best_period;
        let coarse_phase = best_phase;
        for step in -15..=15 {
            let period = coarse_period + step as f64 * 0.01;
            if period < min_lag as f64 || period > max_lag as f64 {
                continue;
            }
            for sub in -12..=12 {
                let phase = (coarse_phase + sub as f64 * 0.025).rem_euclid(period);
                let mut sum = 0.0f64;
                let mut t = phase;
                while t < n as f64 {
                    sum += sample_onset(flux, t) as f64;
                    t += period;
                }
                if sum > best_comb + 1e-9 {
                    best_comb = sum;
                    best_period = period;
                    best_phase = phase;
                }
            }
        }
    }

    if best_comb <= 0.0 || best_period <= 0.0 {
        return (0.0, 0.0, 0.0);
    }
    let bpm = 60.0 * frame_rate / best_period;
    let total_onset: f64 = flux.iter().map(|&v| v as f64).sum();
    let beat_count = ((n as f64 - best_phase) / best_period).ceil().max(1.0);
    let avg_comb = best_comb / beat_count;
    let avg_onset = total_onset / n as f64;
    let confidence = if avg_onset > 0.0 {
        ((avg_comb / avg_onset) / 4.0).clamp(0.0, 1.0)
    } else {
        0.0
    };
    (bpm, best_phase, confidence)
}

fn compute_energy_curve(
    samples: &[f32],
    duration_sec: f64,
    fps: Fps,
) -> Vec<EnergyCurvePoint> {
    let sr = ANALYSIS_SAMPLE_RATE as f64;
    let total_sec = duration_sec.max(samples.len() as f64 / sr);
    let windows = ((total_sec / ENERGY_WINDOW_SEC).ceil() as usize).max(1);
    let window_samples = ((ENERGY_WINDOW_SEC * sr).round() as usize).max(1);
    let mut raw = Vec::with_capacity(windows);
    for w in 0..windows {
        let start = w * window_samples;
        let end = (start + window_samples).min(samples.len());
        let mut sum_sq = 0.0f64;
        for &s in &samples[start.min(samples.len())..end] {
            sum_sq += (s as f64) * (s as f64);
        }
        let count = end.saturating_sub(start).max(1);
        raw.push((sum_sq / count as f64).sqrt());
    }
    let max_rms = raw.iter().copied().fold(0.0f64, f64::max);
    let fps_val = fps_to_f64(fps);
    raw.into_iter()
        .enumerate()
        .map(|(w, rms)| {
            let energy = if max_rms > 0.0 { (rms / max_rms).clamp(0.0, 1.0) } else { 0.0 };
            let time_sec = (w as f64) * ENERGY_WINDOW_SEC + ENERGY_WINDOW_SEC * 0.5;
            EnergyCurvePoint {
                frame: (time_sec * fps_val).round() as i64,
                time_sec,
                energy,
                energy_milli: (energy * 1000.0).round().clamp(0.0, 1000.0) as u16,
            }
        })
        .collect()
}

fn energy_at_time(curve: &[EnergyCurvePoint], time_sec: f64) -> f64 {
    if curve.is_empty() {
        return 0.5;
    }
    if time_sec <= curve[0].time_sec {
        return curve[0].energy;
    }
    for pair in curve.windows(2) {
        if time_sec <= pair[1].time_sec {
            let span = pair[1].time_sec - pair[0].time_sec;
            if span <= 1e-9 {
                return pair[0].energy;
            }
            let f = ((time_sec - pair[0].time_sec) / span).clamp(0.0, 1.0);
            return pair[0].energy * (1.0 - f) + pair[1].energy * f;
        }
    }
    curve.last().map(|p| p.energy).unwrap_or(0.5)
}

fn energy_stats(curve: &[EnergyCurvePoint]) -> EnergyStats {
    if curve.is_empty() {
        return EnergyStats::default();
    }
    let mut min = f64::INFINITY;
    let mut max = f64::NEG_INFINITY;
    let mut sum = 0.0;
    let mut low = 0usize;
    let mut high = 0usize;
    for p in curve {
        min = min.min(p.energy);
        max = max.max(p.energy);
        sum += p.energy;
        if p.energy < 1.0 / 3.0 {
            low += 1;
        } else if p.energy > 2.0 / 3.0 {
            high += 1;
        }
    }
    let n = curve.len() as f64;
    EnergyStats {
        min,
        max,
        mean: sum / n,
        low_ratio: low as f64 / n,
        high_ratio: high as f64 / n,
    }
}

pub fn analyze_audio_file(
    path: &Path,
    asset_id: &str,
    fps: Fps,
    duration_frames: i64,
    options: &BeatAnalysisOptions,
) -> Result<BeatAnalysis, String> {
    let total_t0 = Instant::now();
    let fps_val = fps_to_f64(fps);
    let duration_sec = if duration_frames > 0 {
        duration_frames as f64 / fps_val
    } else {
        0.0
    };
    let (samples, decode_ms) = decode_audio_mono(path, duration_sec.max(0.001))?;
    let analysis_t0 = Instant::now();
    let sample_sec = samples.len() as f64 / ANALYSIS_SAMPLE_RATE as f64;
    let effective_duration = if duration_sec > 0.0 {
        duration_sec.min(sample_sec)
    } else {
        sample_sec
    };
    let env = compute_onset_envelope(&samples);
    let bpm_min = options.bpm_min.unwrap_or(60.0).clamp(30.0, 240.0);
    let bpm_max = options.bpm_max.unwrap_or(200.0).clamp(bpm_min + 1.0, 300.0);
    let beats_per_bar = options.beats_per_bar.unwrap_or(4).clamp(1, 12);
    let (bpm, phase, confidence) = estimate_tempo_and_phase(&env, bpm_min, bpm_max);
    let energy_curve = compute_energy_curve(&samples, effective_duration, fps);

    let mut raw_beats: Vec<(f64, f64, bool)> = Vec::new(); // (time_sec, strength, adjusted)
    let max_onset = env.flux.iter().copied().fold(0.0f32, f32::max).max(1e-9);
    if bpm > 0.0 && effective_duration > 0.0 {
        let period_sec = 60.0 / bpm;
        let period_frames = period_sec * env.frame_rate;
        let phase_sec = (phase + ONSET_TIME_OFFSET_FRAMES) / env.frame_rate;
        let mut t = phase_sec;
        // Include a beat at 0 if the grid is nearly there.
        if t > period_sec * 0.5 {
            let prev = t - period_sec;
            if prev >= -0.02 {
                t = prev.max(0.0);
            }
        }
        let mut guard = 0usize;
        while t <= effective_duration + 1e-6 && guard < 10_000 {
            guard += 1;
            if t < -0.02 {
                t += period_sec;
                continue;
            }
            let center = (t * env.frame_rate - ONSET_TIME_OFFSET_FRAMES).max(0.0);
            let (peak_i, peak_val) = max_onset_in_window(&env.flux, center, period_frames.min(5.0).max(1.0));
            let adjusted = if peak_val > max_onset * 0.08 {
                (peak_i + ONSET_TIME_OFFSET_FRAMES) / env.frame_rate
            } else {
                t
            };
            let strength = (peak_val / max_onset).clamp(0.0, 1.0) as f64;
            raw_beats.push((adjusted.max(0.0), strength, true));
            t += period_sec;
        }
    }

    // Deduplicate and clamp beat times to timeline frames.
    raw_beats.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    let mut beat_times: Vec<(f64, f64)> = Vec::new();
    for (time_sec, strength, _) in raw_beats {
        if time_sec < 0.0 || time_sec > effective_duration + 1e-6 {
            continue;
        }
        let frame = (time_sec * fps_val).round() as i64;
        if frame < 0 || (duration_frames > 0 && frame > duration_frames) {
            continue;
        }
        if let Some(last) = beat_times.last() {
            if frame == ((last.0 * fps_val).round() as i64) {
                continue;
            }
        }
        beat_times.push((time_sec, strength));
    }

    // Downbeat phase from accent strengths (stronger/louder beats are downbeats).
    let bpb = beats_per_bar as usize;
    let mut downbeat_offset = 0usize;
    if !beat_times.is_empty() && bpb > 1 {
        let mut best_score = f64::NEG_INFINITY;
        for offset in 0..bpb {
            let mut score = 0.0;
            for (idx, (_, strength)) in beat_times.iter().enumerate() {
                if idx % bpb == offset {
                    score += *strength;
                }
            }
            if score > best_score + 1e-9 {
                best_score = score;
                downbeat_offset = offset;
            }
        }
    }

    let mut beats = Vec::with_capacity(beat_times.len());
    let mut downbeat_count = 0usize;
    for (idx, (time_sec, strength)) in beat_times.iter().enumerate() {
        let frame = (time_sec * fps_val).round() as i64;
        let beat_in_bar = if idx >= downbeat_offset {
            ((idx - downbeat_offset) % bpb) as u32
        } else {
            ((idx + bpb - downbeat_offset) % bpb) as u32
        };
        let is_downbeat = beat_in_bar == 0;
        if is_downbeat {
            downbeat_count += 1;
        }
        let bar_index = if idx >= downbeat_offset {
            ((idx - downbeat_offset) / bpb) as i64
        } else {
            0
        };
        let energy = energy_at_time(&energy_curve, *time_sec);
        beats.push(DetectedBeat {
            beat_id: format!("beat_auto_{frame:06}"),
            frame,
            time_sec: *time_sec,
            bar_index,
            beat_in_bar,
            is_downbeat,
            strength: *strength,
            energy,
        });
    }

    let weak_count = beats.len().saturating_sub(downbeat_count);
    let analysis_ms = analysis_t0.elapsed().as_secs_f64() * 1000.0;
    let total_ms = total_t0.elapsed().as_secs_f64() * 1000.0;
    Ok(BeatAnalysis {
        asset_id: asset_id.to_string(),
        algorithm: BEAT_ALGORITHM.to_string(),
        sample_rate: ANALYSIS_SAMPLE_RATE,
        duration_sec: effective_duration,
        fps_num: fps.num as i64,
        fps_den: fps.den as i64,
        bpm,
        bpm_confidence: confidence,
        beats_per_bar,
        beat_count: beats.len(),
        downbeat_count,
        weak_count,
        decode_ms,
        analysis_ms,
        total_ms,
        beats,
        energy_stats: energy_stats(&energy_curve),
        energy_curve,
    })
}

pub fn beat_markers_from_analysis(analysis: &BeatAnalysis, fps: Fps) -> Vec<Beat> {
    analysis
        .beats
        .iter()
        .map(|b| Beat {
            beat_id: b.beat_id.clone(),
            kind: BeatKind::DownbeatGrid,
            time: frames_t(b.frame, fps),
            bar_index: Some(b.bar_index),
            beat_in_bar: Some(b.beat_in_bar as i64),
            is_downbeat: Some(b.is_downbeat),
            cut_intent: true,
            source: MarkerSource::Auto,
            human_verified: false,
        })
        .collect()
}

pub fn plan_energy_cuts(
    analysis: &BeatAnalysis,
    duration_frames: i64,
    fps: Fps,
    options: &BeatPlanOptions,
) -> BeatCutPlan {
    let opts = options.normalized();
    let fps_val = fps_to_f64(fps);
    let duration_sec = duration_frames.max(0) as f64 / fps_val;
    let min_frames = ((opts.min_clip_sec * fps_val).round() as i64).max(1);
    let max_cuts = opts.max_cuts;
    let mut cuts: Vec<BeatCutPlanEntry> = Vec::new();
    let mut last_cut_frame = 0i64;

    if opts.beat_sync {
        for (idx, beat) in analysis.beats.iter().enumerate() {
            if cuts.len() >= max_cuts {
                break;
            }
            if beat.frame < min_frames || duration_frames - beat.frame < min_frames {
                continue;
            }
            let energy = energy_at_time(&analysis.energy_curve, beat.time_sec);
            // High energy -> shorter target; low energy -> longer target.
            let factor = 1.0 + opts.energy_strength * (0.5 - energy) * 1.5;
            let target_sec = (opts.base_clip_sec * factor).clamp(opts.min_clip_sec, opts.max_clip_sec);
            let target_frames = (target_sec * fps_val).round().max(min_frames as f64) as i64;
            if beat.frame - last_cut_frame < target_frames {
                continue;
            }
            let remaining = duration_frames - beat.frame;
            if remaining < min_frames {
                continue;
            }
            let reason = if opts.energy_strength <= 1e-9 {
                "beat".to_string()
            } else if energy >= 0.6 {
                "energy_high".to_string()
            } else if energy <= 0.4 {
                "energy_low".to_string()
            } else {
                "energy_mid".to_string()
            };
            cuts.push(BeatCutPlanEntry {
                frame: beat.frame,
                time_sec: beat.time_sec,
                beat_index: idx,
                beat_id: beat.beat_id.clone(),
                is_downbeat: beat.is_downbeat,
                energy,
                target_duration_sec: target_sec,
                reason,
            });
            last_cut_frame = beat.frame;
        }
    }

    let mut durations: Vec<f64> = Vec::with_capacity(cuts.len());
    let mut prev = 0i64;
    for c in &cuts {
        durations.push((c.frame - prev).max(0) as f64 / fps_val);
        prev = c.frame;
    }
    if duration_frames > prev {
        durations.push((duration_frames - prev).max(0) as f64 / fps_val);
    }
    let avg_cut_sec = if durations.is_empty() {
        0.0
    } else {
        durations.iter().sum::<f64>() / durations.len() as f64
    };
    let min_cut_sec = durations.iter().copied().fold(f64::INFINITY, f64::min);
    let max_cut_sec = durations.iter().copied().fold(0.0f64, f64::max);
    let min_cut_sec = if min_cut_sec.is_finite() { min_cut_sec } else { 0.0 };
    let _ = duration_sec;
    BeatCutPlan {
        beat_sync: opts.beat_sync,
        energy_strength: opts.energy_strength,
        min_clip_sec: opts.min_clip_sec,
        max_clip_sec: opts.max_clip_sec,
        base_clip_sec: opts.base_clip_sec,
        total_cuts: cuts.len(),
        avg_cut_sec,
        min_cut_sec,
        max_cut_sec,
        cuts,
        energy_curve: analysis.energy_curve.clone(),
    }
}

fn resolve_audio_for_host(
    host: &ProjectHost,
    asset_id: Option<&str>,
    clip_id: Option<&str>,
) -> Result<(montacut_ir::model::MediaAsset, std::path::PathBuf), String> {
    let project = host.session.project();
    let asset = resolve_audio_asset(project, asset_id, clip_id)?.clone();
    let abs = resolve_asset_abs_path(
        &asset,
        host.media_root.as_deref(),
        host.project_root.as_deref(),
    )
    .ok_or_else(|| format!("audio media file not found: {}", asset.rel_path))?;
    Ok((asset, abs))
}

fn analyze_for_host(
    host: &ProjectHost,
    req: &BeatEditRequest,
) -> Result<BeatAnalysis, String> {
    let project = host.session.project();
    let fps = project.timeline.sequence.fps;
    let duration_frames = project.timeline.sequence.target_duration.num;
    let (asset, abs) = resolve_audio_for_host(host, req.asset_id.as_deref(), req.clip_id.as_deref())?;
    analyze_audio_file(&abs, &asset.asset_id, fps, duration_frames, &req.options)
}

fn apply_markers_for_host(
    host: &mut ProjectHost,
    analysis: &BeatAnalysis,
    replace_auto: bool,
) -> Result<(usize, usize), String> {
    let project = host.session.project();
    let fps = project.timeline.sequence.fps;
    let before_count = project.timeline.markers.beats.len();
    let before_auto = project
        .timeline
        .markers
        .beats
        .iter()
        .filter(|b| b.source == MarkerSource::Auto)
        .count();
    let beats = beat_markers_from_analysis(analysis, fps);
    let added = beats.len();
    commit_checked(
        host,
        ManualCommand::SyncBeatMarkers {
            beats,
            replace_auto,
        },
    )?;
    let removed = if replace_auto { before_auto } else { 0 };
    let _ = before_count;
    Ok((added, removed))
}

fn apply_cuts_for_host(
    host: &mut ProjectHost,
    plan: &BeatCutPlan,
    track_ids: &[Id],
) -> Result<Vec<Id>, String> {
    let project = host.session.project().clone();
    let fps = project.timeline.sequence.fps;
    let wanted_tracks: BTreeSet<&str> = if track_ids.is_empty() {
        project
            .timeline
            .tracks
            .iter()
            .filter(|t| {
                t.kind == montacut_ir::model::TrackKind::VideoPrimary
                    || t.kind == montacut_ir::model::TrackKind::VideoOverlay
            })
            .map(|t| t.track_id.as_str())
            .collect()
    } else {
        track_ids.iter().map(String::as_str).collect()
    };
    let locked_clip_ids: BTreeSet<&str> = project
        .lock_table
        .iter()
        .filter(|l| l.strength == montacut_ir::model::LockStrength::HardLock)
        .flat_map(|l| l.scope.clip_ids.iter().map(String::as_str))
        .collect();

    let mut created_ids = Vec::new();
    let mut seq = 0usize;
    for cut in &plan.cuts {
        let cut_time = frames_t(cut.frame, fps);
        // Re-read clips each iteration because previous splits changed ids/ranges.
        let candidates: Vec<(Id, Id)> = host
            .session
            .project()
            .timeline
            .clips
            .iter()
            .filter(|c| {
                wanted_tracks.contains(c.track_id.as_str())
                    && !locked_clip_ids.contains(c.clip_id.as_str())
                    && c.tl_range.start.num < cut.frame
                    && cut.frame < c.tl_range.end.num
            })
            .map(|c| (c.clip_id.clone(), c.track_id.clone()))
            .collect();
        for (clip_id, _) in candidates {
            seq += 1;
            let left_id = format!("clp_beat_{}_{:04}_l", cut.frame, seq);
            let right_id = format!("clp_beat_{}_{:04}_r", cut.frame, seq);
            let out = host.commit_manual(ManualCommand::SplitClip {
                clip_id,
                split_time: cut_time,
                left_clip_id: left_id,
                right_clip_id: right_id.clone(),
            })?;
            if matches!(out, CommandOutcome::Committed { .. }) {
                created_ids.push(right_id);
            }
        }
    }
    Ok(created_ids)
}

pub fn execute_beat_edit(
    host: &mut ProjectHost,
    req: &BeatEditRequest,
) -> Result<BeatEditResult, String> {
    let mut result = BeatEditResult::default();
    let mut cached_analysis: Option<BeatAnalysis> = None;
    let mut cached_plan: Option<BeatCutPlan> = None;
    let ops = if req.operations.is_empty() {
        vec![BeatEditOperation::Analyze]
    } else {
        req.operations.clone()
    };
    for op in &ops {
        match op {
            BeatEditOperation::Analyze => {
                let analysis = analyze_for_host(host, req)?;
                result.applied.push(format!(
                    "analyze:{}:bpm={:.2}:beats={}",
                    analysis.asset_id, analysis.bpm, analysis.beat_count
                ));
                cached_analysis = Some(analysis);
            }
            BeatEditOperation::ApplyMarkers { replace_auto } => {
                let analysis = match cached_analysis.clone() {
                    Some(a) => a,
                    None => analyze_for_host(host, req)?,
                };
                let (added, removed) = apply_markers_for_host(host, &analysis, *replace_auto)?;
                result.markers_added += added;
                result.markers_removed += removed;
                result
                    .applied
                    .push(format!("apply_markers:added={added}:removed={removed}"));
                cached_analysis = Some(analysis);
            }
            BeatEditOperation::Plan {
                beat_sync,
                energy_strength,
                min_clip_sec,
                max_clip_sec,
                base_clip_sec,
            } => {
                let analysis = match cached_analysis.clone() {
                    Some(a) => a,
                    None => analyze_for_host(host, req)?,
                };
                let mut plan_opts = req.plan_options.clone();
                if beat_sync.is_some() {
                    plan_opts.beat_sync = *beat_sync;
                }
                if energy_strength.is_some() {
                    plan_opts.energy_strength = *energy_strength;
                }
                if min_clip_sec.is_some() {
                    plan_opts.min_clip_sec = *min_clip_sec;
                }
                if max_clip_sec.is_some() {
                    plan_opts.max_clip_sec = *max_clip_sec;
                }
                if base_clip_sec.is_some() {
                    plan_opts.base_clip_sec = *base_clip_sec;
                }
                let project = host.session.project();
                let fps = project.timeline.sequence.fps;
                let duration_frames = project.timeline.sequence.target_duration.num;
                let plan = plan_energy_cuts(&analysis, duration_frames, fps, &plan_opts);
                result
                    .applied
                    .push(format!("plan:cuts={}:energy={:.2}", plan.total_cuts, plan.energy_strength));
                result.plan = Some(plan.clone());
                cached_plan = Some(plan);
                cached_analysis = Some(analysis);
            }
            BeatEditOperation::ApplyCuts {
                track_ids,
                beat_sync,
                energy_strength,
                min_clip_sec,
                max_clip_sec,
            } => {
                let analysis = match cached_analysis.clone() {
                    Some(a) => a,
                    None => analyze_for_host(host, req)?,
                };
                let plan = match cached_plan.clone() {
                    Some(p)
                        if beat_sync.is_none()
                            && energy_strength.is_none()
                            && min_clip_sec.is_none()
                            && max_clip_sec.is_none() =>
                    {
                        p
                    }
                    _ => {
                        let mut plan_opts = req.plan_options.clone();
                        if beat_sync.is_some() {
                            plan_opts.beat_sync = *beat_sync;
                        }
                        if energy_strength.is_some() {
                            plan_opts.energy_strength = *energy_strength;
                        }
                        if min_clip_sec.is_some() {
                            plan_opts.min_clip_sec = *min_clip_sec;
                        }
                        if max_clip_sec.is_some() {
                            plan_opts.max_clip_sec = *max_clip_sec;
                        }
                        let project = host.session.project();
                        let fps = project.timeline.sequence.fps;
                        let duration_frames = project.timeline.sequence.target_duration.num;
                        plan_energy_cuts(&analysis, duration_frames, fps, &plan_opts)
                    }
                };
                let new_ids = apply_cuts_for_host(host, &plan, track_ids)?;
                result.applied.push(format!("apply_cuts:splits={}", new_ids.len()));
                result.new_clip_ids.extend(new_ids);
                result.plan = Some(plan);
                cached_analysis = Some(analysis);
            }
        }
    }
    if result.analysis.is_none() {
        result.analysis = cached_analysis;
    }
    if result.plan.is_none() {
        result.plan = cached_plan;
    }
    Ok(result)
}


/// Converts a beat analysis into solver Stage1 overrides (manual beats + energy curve).
pub fn inject_analysis_into_overrides(
    analysis: &BeatAnalysis,
    fps: Fps,
    overrides: &mut montacut_solver::Stage1Overrides,
    energy_strength: Option<f64>,
    include_beats: bool,
) {
    if include_beats {
        let beats = beat_markers_from_analysis(analysis, fps);
        for mut b in beats {
            // Stage1 upserts overrides as human_verified; keep generated marker
            // provenance visible in the solver prepared project.
            b.human_verified = false;
            overrides.manual_beats.push(b);
        }
    }
    overrides.energy_curve = analysis
        .energy_curve
        .iter()
        .map(|p| montacut_solver::EnergyPoint {
            frame: p.frame,
            energy_milli: p.energy_milli,
        })
        .collect();
    if let Some(strength) = energy_strength {
        overrides.energy_strength_milli = (strength.clamp(0.0, 1.0) * 1000.0).round() as u16;
    }
}

/// Convenience helper used by the AI review solver host: analyze the project
/// master audio and produce beat markers + energy curve for solver overrides.
pub fn analyze_project_audio(
    project: &Project,
    media_root: Option<&Path>,
    project_root: Option<&Path>,
    asset_id: Option<&str>,
) -> Result<BeatAnalysis, String> {
    let asset = resolve_audio_asset(project, asset_id, None)?.clone();
    let abs = resolve_asset_abs_path(&asset, media_root, project_root)
        .ok_or_else(|| format!("audio media file not found: {}", asset.rel_path))?;
    let fps = project.timeline.sequence.fps;
    let duration_frames = project.timeline.sequence.target_duration.num;
    analyze_audio_file(
        &abs,
        &asset.asset_id,
        fps,
        duration_frames,
        &BeatAnalysisOptions::default(),
    )
}
