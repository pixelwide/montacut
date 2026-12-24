//! Shared fade parameter normalization and curve math for preview and MP4 export.
//!
//! Both the desktop preview (`render_host.rs` audio PCM, `decoder.rs` video
//! frames) and the export filter planner (`effect_render.rs`) call these
//! functions so a `type: "fade"` effect layer renders identically in preview
//! and MP4.

use serde_json::Value;
use std::collections::BTreeMap;

pub const FADE_SECONDS_DECIMALS: i32 = 3;
pub const FADE_STORED_SECONDS_DECIMALS: i32 = 6;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FadeCurve {
    Linear,
    Smooth,
}

impl FadeCurve {
    pub fn parse(raw: &str) -> FadeCurve {
        if raw.trim().eq_ignore_ascii_case("smooth") {
            FadeCurve::Smooth
        } else {
            FadeCurve::Linear
        }
    }

    pub fn as_ffmpeg_afade(self) -> &'static str {
        match self {
            FadeCurve::Linear => "tri",
            FadeCurve::Smooth => "qsin",
        }
    }

    /// Normalized curve gain for progress x in [0, 1].
    pub fn gain(self, x: f64) -> f64 {
        let x = if x.is_finite() { x.clamp(0.0, 1.0) } else { 0.0 };
        match self {
            FadeCurve::Linear => x,
            FadeCurve::Smooth => (x * std::f64::consts::FRAC_PI_2).sin(),
        }
    }
}

fn round_decimals(v: f64, decimals: i32) -> f64 {
    if !v.is_finite() {
        return 0.0;
    }
    let scale = 10_f64.powi(decimals);
    (v * scale).round() / scale
}

/// Canonical fade length in seconds: finite, >= 0, rounded to 3 decimals
/// (matches the `{:.3}` filter argument written by MP4 export).
pub fn normalize_fade_seconds(raw: f64) -> f64 {
    if !raw.is_finite() || raw <= 0.0 {
        return 0.0;
    }
    round_decimals(raw.min(86_400.0), FADE_SECONDS_DECIMALS)
}

/// Stored handle length in seconds: 6 decimals (frame boundary quantization).
pub fn normalize_stored_seconds(raw: f64) -> f64 {
    if !raw.is_finite() || raw <= 0.0 {
        return 0.0;
    }
    round_decimals(raw.min(86_400.0), FADE_STORED_SECONDS_DECIMALS)
}

/// Video fade length converted to project frames, clamped to clip frames.
pub fn fade_frame_count(seconds: f64, fps: f64, total_frames: usize) -> usize {
    if total_frames == 0 || !seconds.is_finite() || seconds <= 0.0 || !fps.is_finite() || fps <= 0.0 {
        return 0;
    }
    let frames = (seconds * fps).round().max(0.0);
    if frames >= total_frames as f64 {
        total_frames
    } else {
        frames as usize
    }
}

/// Video fade gain at local frame N (0-based) of a clip with `total_frames`.
/// Matches ffmpeg `fade=t=in:start_frame=0:nb_frames=in_frames` and
/// `fade=t=out:start_frame=total-out_frames:nb_frames=out_frames` (linear),
/// and the same formula for smooth (quarter-sine) in preview/geq.
pub fn fade_video_gain(
    curve: FadeCurve,
    local_frame: i64,
    total_frames: usize,
    in_frames: usize,
    out_frames: usize,
) -> f64 {
    if total_frames == 0 || local_frame < 0 {
        return 1.0;
    }
    let n = local_frame as usize;
    if n >= total_frames {
        return 1.0;
    }
    let mut gain = 1.0;
    if in_frames > 0 && n < in_frames {
        gain *= curve.gain(n as f64 / in_frames as f64);
    }
    if out_frames > 0 && n + out_frames >= total_frames {
        gain *= curve.gain((total_frames - n) as f64 / out_frames as f64);
    }
    gain
}

/// Audio fade gain at sample offset `i` (0-based from clip start) for a clip
/// with `total_samples`. Fade-in covers the first `in_seconds`, fade-out
/// covers the last `out_seconds` measured from the clip end (last sample = 0).
pub fn fade_audio_gain(
    curve: FadeCurve,
    sample_index: usize,
    total_samples: usize,
    sample_rate: f64,
    in_seconds: f64,
    out_seconds: f64,
) -> f64 {
    if total_samples == 0 || sample_rate <= 0.0 {
        return 1.0;
    }
    let sr = sample_rate;
    let mut gain = 1.0;
    if in_seconds > 0.0 {
        let t = sample_index as f64 / sr;
        if t < in_seconds {
            gain *= curve.gain(t / in_seconds);
        }
    }
    if out_seconds > 0.0 {
        let remaining = (total_samples - 1 - sample_index) as f64 / sr;
        if remaining < out_seconds {
            gain *= curve.gain(remaining / out_seconds);
        }
    }
    gain
}

fn value_f64(v: &Value) -> Option<f64> {
    if let Some(n) = v.as_f64() {
        return Some(n);
    }
    v.as_str().and_then(|s| s.trim().parse::<f64>().ok())
}

pub fn fade_param_f64(params: &BTreeMap<String, Value>, keys: &[&str], default: f64) -> f64 {
    for key in keys {
        if let Some(v) = params.get(*key) {
            if let Some(n) = value_f64(v) {
                return n;
            }
        }
    }
    default
}

pub fn fade_param_str(params: &BTreeMap<String, Value>, keys: &[&str], default: &str) -> String {
    for key in keys {
        if let Some(v) = params.get(*key) {
            if let Some(s) = v.as_str() {
                return s.to_string();
            }
            if let Some(n) = v.as_f64() {
                return format!("{n}");
            }
        }
    }
    default.to_string()
}

/// Parses canonical fade layer params (`fadeInSeconds`, `fadeOutSeconds`, `curve`)
/// with legacy aliases and shared normalization.
pub fn fade_layer_params(params: &BTreeMap<String, Value>) -> (f64, f64, FadeCurve) {
    let in_sec = normalize_fade_seconds(fade_param_f64(
        params,
        &["fadeInSeconds", "fade_in_seconds", "fadeIn"],
        0.0,
    ));
    let out_sec = normalize_fade_seconds(fade_param_f64(
        params,
        &["fadeOutSeconds", "fade_out_seconds", "fadeOut"],
        0.0,
    ));
    let curve = FadeCurve::parse(&fade_param_str(
        params,
        &["curve", "fadeCurve", "fade_curve"],
        "linear",
    ));
    (in_sec, out_sec, curve)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn curve_midpoints_and_normalization() {
        assert_eq!(FadeCurve::Linear.gain(0.5), 0.5);
        assert!((FadeCurve::Smooth.gain(0.5) - std::f64::consts::FRAC_1_SQRT_2).abs() < 1e-9);
        assert_eq!(normalize_fade_seconds(-1.0), 0.0);
        assert_eq!(normalize_fade_seconds(0.12345), 0.123);
        assert_eq!(normalize_fade_seconds(f64::NAN), 0.0);
    }

    #[test]
    fn video_frames_match_ffmpeg_fade_semantics() {
        // 10 frames, 5-frame linear fade in: 0, .2, .4, .6, .8, 1...
        for n in 0..10 {
            let g = fade_video_gain(FadeCurve::Linear, n, 10, 5, 0);
            assert!((g - (n.min(5) as f64 / 5.0)).abs() < 1e-9);
        }
        // Fade out 5 frames starts at frame 5 with 1 and ends frame 9 with 1/5.
        let g5 = fade_video_gain(FadeCurve::Linear, 5, 10, 0, 5);
        let g9 = fade_video_gain(FadeCurve::Linear, 9, 10, 0, 5);
        assert!((g5 - 1.0).abs() < 1e-9);
        assert!((g9 - 0.2).abs() < 1e-9);
    }

    #[test]
    fn audio_fade_edges() {
        let sr = 48000.0;
        let total = 48000;
        assert_eq!(fade_audio_gain(FadeCurve::Linear, 0, total, sr, 0.5, 0.0), 0.0);
        assert!((fade_audio_gain(FadeCurve::Linear, 12000, total, sr, 0.5, 0.0) - 0.5).abs() < 1e-9);
        assert!((fade_audio_gain(FadeCurve::Linear, 24000, total, sr, 0.5, 0.0) - 1.0).abs() < 1e-9);
        assert_eq!(fade_audio_gain(FadeCurve::Linear, total - 1, total, sr, 0.0, 0.5), 0.0);
    }

    #[test]
    fn params_alias_and_clamp() {
        let mut p = BTreeMap::new();
        p.insert("fade_in_seconds".into(), Value::String("0.5".into()));
        p.insert("fadeOut".into(), Value::from(-2.0));
        p.insert("fadeCurve".into(), Value::String("smooth".into()));
        let (i, o, c) = fade_layer_params(&p);
        assert_eq!(i, 0.5);
        assert_eq!(o, 0.0);
        assert_eq!(c, FadeCurve::Smooth);
    }
}
