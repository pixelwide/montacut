//! FX04 P0-B old-TV / temporal primitive pixel implementations shared by the
//! desktop preview decoder and FFmpeg-parity tests. Algorithms mirror the
//! FFmpeg filters emitted by `effect_render.rs` (geq spatial expressions,
//! rgbashift, pixelize, seeded temporal expressions) so preview and output
//! agree frame by frame.

use std::f64::consts::PI;

fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v.is_finite() { v.clamp(lo, hi) } else { lo }
}

fn round6(v: f64) -> f64 {
    (v * 1_000_000.0).round() / 1_000_000.0
}

/// Seeded phase shared with `fx04-primitives.mjs` and the FFmpeg expression.
pub fn seeded_phase(seed: u32, phase_id: i32) -> f64 {
    let s = (seed % 65537) as f64;
    let frac = ((s * 0.61803398875 + phase_id as f64 * 0.27182818284) % 1.0 + 1.0) % 1.0;
    frac * 2.0 * PI
}

/// Deterministic temporal value in [-1, 1]. Uses the same rounded constants
/// as `fx04TemporalValueExpr` so preview integer jitter offsets match export.
pub fn temporal_value(
    seed: u32,
    phase_id: i32,
    frame: i64,
    frequency: f64,
    fps: f64,
    waveform: &str,
) -> f64 {
    let freq = round6(clamp(frequency, 0.1, 30.0));
    let rate = round6(if fps.is_finite() && fps > 0.0 { fps } else { 30.0 });
    let s = (seed % 65537) as f64;
    let raw_phase = seeded_phase(seed, phase_id);
    let w = ((2.0 * PI * freq) * frame as f64) / rate;
    match waveform {
        "square" => if (w + round6(raw_phase)).sin() >= 0.0 { 1.0 } else { -1.0 },
        "random" => {
            let bucket = ((frame as f64) * freq / rate).floor();
            let seed_term = round6(s * 0.017 + phase_id as f64 * 7.13);
            let arg = (bucket + seed_term) * 12.9898;
            let frac = (arg.sin() * 43758.5453).abs().rem_euclid(1.0);
            frac * 2.0 - 1.0
        }
        _ => {
            0.6 * (w + round6(raw_phase)).sin()
                + 0.3 * (2.0 * w + round6(raw_phase * 0.7)).sin()
                + 0.1 * (3.0 * w + round6(raw_phase * 1.3)).sin()
        }
    }
}

pub fn apply_scanlines_rgb(
    rgb: &mut [u8],
    width: usize,
    height: usize,
    spacing: f64,
    darkness: f64,
    softness: f64,
) {
    if width == 0 || height == 0 { return; }
    let spacing = spacing.round().clamp(2.0, 16.0) as i64;
    let darkness = clamp(darkness, 0.0, 1.0);
    let softness = clamp(softness, 0.0, 1.0);
    if darkness <= 0.0 { return; }
    let half_span = 0.5 + softness * 1.5;
    for y in 0..height {
        let p = (y as i64) % spacing;
        let dist = p.min(spacing - p) as f64;
        let mask = (1.0 - dist / half_span).clamp(0.0, 1.0);
        let factor = 1.0 - darkness * mask;
        for x in 0..width {
            let o = (y * width + x) * 3;
            for c in 0..3 {
                rgb[o + c] = ((rgb[o + c] as f64) * factor).clamp(0.0, 255.0) as u8;
            }
        }
    }
}

pub fn apply_rgb_shift_rgb(
    rgb: &mut [u8],
    width: usize,
    height: usize,
    offsets: [f64; 6],
) {
    if width == 0 || height == 0 { return; }
    let offsets: Vec<i64> = offsets.iter().map(|v| clamp(*v, -50.0, 50.0).round() as i64).collect();
    if offsets.iter().all(|v| *v == 0) { return; }
    let src = rgb.to_vec();
    for y in 0..height {
        for x in 0..width {
            let o = (y * width + x) * 3;
            for c in 0..3 {
                let ox = offsets[c * 2];
                let oy = offsets[c * 2 + 1];
                let sx = (x as i64 - ox).clamp(0, width as i64 - 1) as usize;
                let sy = (y as i64 - oy).clamp(0, height as i64 - 1) as usize;
                rgb[o + c] = src[(sy * width + sx) * 3 + c];
            }
        }
    }
}

pub fn apply_color_bleed_rgb(
    rgb: &mut [u8],
    width: usize,
    height: usize,
    blur: f64,
    delay: f64,
) {
    if width == 0 || height == 0 { return; }
    let radius = clamp(blur, 0.0, 12.0).round() as i64;
    let delay = clamp(delay, -24.0, 24.0).round() as i64;
    if radius <= 0 && delay == 0 { return; }
    let src = rgb.to_vec();
    let total = ((radius + 1) * (radius + 1)) as f64;
    for y in 0..height {
        for x in 0..width {
            let o = (y * width + x) * 3;
            let luma0 = 0.2126 * src[o] as f64 + 0.7152 * src[o + 1] as f64 + 0.0722 * src[o + 2] as f64;
            let mut sr = 0.0;
            let mut sg = 0.0;
            let mut sb = 0.0;
            for k in -radius..=radius {
                let weight = (radius + 1 - k.abs()) as f64;
                let q = (x as i64 - delay + k).clamp(0, width as i64 - 1) as usize;
                let so = (y * width + q) * 3;
                sr += weight * src[so] as f64;
                sg += weight * src[so + 1] as f64;
                sb += weight * src[so + 2] as f64;
            }
            let luma_sum = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
            rgb[o] = (luma0 + (sr - luma_sum) / total).clamp(0.0, 255.0) as u8;
            rgb[o + 1] = (luma0 + (sg - luma_sum) / total).clamp(0.0, 255.0) as u8;
            rgb[o + 2] = (luma0 + (sb - luma_sum) / total).clamp(0.0, 255.0) as u8;
        }
    }
}

pub fn apply_brightness_flicker_rgb(
    rgb: &mut [u8],
    width: usize,
    height: usize,
    amount: f64,
    frequency: f64,
    waveform: &str,
    seed: u32,
    frame: i64,
    fps: f64,
) {
    if width == 0 || height == 0 { return; }
    let amount = clamp(amount, 0.0, 1.0);
    if amount <= 0.0 { return; }
    let frequency = clamp(frequency, 0.1, 30.0);
    let value = temporal_value(seed, 1, frame, frequency, fps, waveform);
    let factor = 1.0 + round6(amount) * value;
    for y in 0..height {
        for x in 0..width {
            let o = (y * width + x) * 3;
            for c in 0..3 {
                rgb[o + c] = ((rgb[o + c] as f64) * factor).clamp(0.0, 255.0) as u8;
            }
        }
    }
}

pub fn apply_jitter_rgb(
    rgb: &mut [u8],
    width: usize,
    height: usize,
    amp_x: f64,
    amp_y: f64,
    frequency: f64,
    seed: u32,
    frame: i64,
    fps: f64,
) {
    if width == 0 || height == 0 { return; }
    let amp_x = clamp(amp_x, 0.0, 50.0);
    let amp_y = clamp(amp_y, 0.0, 50.0);
    if amp_x <= 0.0 && amp_y <= 0.0 { return; }
    let frequency = clamp(frequency, 0.1, 30.0);
    let dx = if amp_x > 0.0 {
        (round6(amp_x) * temporal_value(seed, 2, frame, frequency, fps, "sine") + 0.5).floor() as i64
    } else { 0 };
    let dy = if amp_y > 0.0 {
        (round6(amp_y) * temporal_value(seed, 3, frame, frequency, fps, "sine") + 0.5).floor() as i64
    } else { 0 };
    if dx == 0 && dy == 0 { return; }
    let src = rgb.to_vec();
    for y in 0..height {
        let sy = (y as i64 - dy).clamp(0, height as i64 - 1) as usize;
        for x in 0..width {
            let sx = (x as i64 - dx).clamp(0, width as i64 - 1) as usize;
            let o = (y * width + x) * 3;
            let so = (sy * width + sx) * 3;
            rgb[o] = src[so];
            rgb[o + 1] = src[so + 1];
            rgb[o + 2] = src[so + 2];
        }
    }
}

pub fn apply_pixelate_rgb(
    rgb: &mut [u8],
    width: usize,
    height: usize,
    block_size: f64,
) {
    if width == 0 || height == 0 { return; }
    let bs = block_size.round().clamp(1.0, 64.0) as usize;
    if bs <= 1 { return; }
    let src = rgb.to_vec();
    let mut by = 0;
    while by < height {
        let y1 = (by + bs).min(height);
        let mut bx = 0;
        while bx < width {
            let x1 = (bx + bs).min(width);
            let count = ((x1 - bx) * (y1 - by)) as u32;
            let mut sums = [0u32; 3];
            for y in by..y1 {
                for x in bx..x1 {
                    let o = (y * width + x) * 3;
                    for c in 0..3 { sums[c] += src[o + c] as u32; }
                }
            }
            let avg = [sums[0] / count, sums[1] / count, sums[2] / count];
            for y in by..y1 {
                for x in bx..x1 {
                    let o = (y * width + x) * 3;
                    rgb[o] = avg[0] as u8;
                    rgb[o + 1] = avg[1] as u8;
                    rgb[o + 2] = avg[2] as u8;
                }
            }
            bx += bs;
        }
        by += bs;
    }
}
