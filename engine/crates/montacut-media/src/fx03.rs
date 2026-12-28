//! FX03 P0-A color/texture primitive pixel implementations shared by the
//! desktop preview decoder and FFmpeg-parity tests. Algorithms mirror the
//! FFmpeg filters emitted by `effect_render.rs` (colorbalance, curves pchip,
//! gblur, blend screen, geq) so preview and output agree frame by frame.

use std::f64::consts::PI;

pub fn clamp_f64(v: f64, lo: f64, hi: f64) -> f64 {
    if v.is_finite() { v.clamp(lo, hi) } else { lo }
}

/// FFmpeg colorbalance `get_component` for one channel (8-bit RGB path uses
/// float math with l = max + min). `lift` maps to shadows, `gamma-1` to
/// midtones, `gain-1` to highlights.
pub fn apply_lift_gamma_gain_rgb(rgb: &mut [u8], lift: [f64; 3], gamma: [f64; 3], gain: [f64; 3]) {
    let shadows: [f32; 3] = [lift[0].clamp(-1.0, 1.0) as f32, lift[1].clamp(-1.0, 1.0) as f32, lift[2].clamp(-1.0, 1.0) as f32];
    let midtones: [f32; 3] = [
        (gamma[0] - 1.0).clamp(-1.0, 1.0) as f32,
        (gamma[1] - 1.0).clamp(-1.0, 1.0) as f32,
        (gamma[2] - 1.0).clamp(-1.0, 1.0) as f32,
    ];
    let highlights: [f32; 3] = [
        (gain[0] - 1.0).clamp(-1.0, 1.0) as f32,
        (gain[1] - 1.0).clamp(-1.0, 1.0) as f32,
        (gain[2] - 1.0).clamp(-1.0, 1.0) as f32,
    ];
    if shadows == [0.0; 3] && midtones == [0.0; 3] && highlights == [0.0; 3] {
        return;
    }
    let get_component = |v: f32, l: f32, s: f32, m: f32, h: f32| -> f32 {
        let a = 4.0f32;
        let b = 0.333f32;
        let scale = 0.7f32;
        let s = s * ((b - l) * a + 0.5).clamp(0.0, 1.0) * scale;
        let m = m * ((l - b) * a + 0.5).clamp(0.0, 1.0) * ((1.0 - l - b) * a + 0.5).clamp(0.0, 1.0) * scale;
        let h = h * ((l + b - 1.0) * a + 0.5).clamp(0.0, 1.0) * scale;
        (v + s + m + h).clamp(0.0, 1.0)
    };
    for px in rgb.chunks_exact_mut(3) {
        let r = px[0] as f32 / 255.0;
        let g = px[1] as f32 / 255.0;
        let b = px[2] as f32 / 255.0;
        let l = r.max(g).max(b) + r.min(g).min(b);
        let nr = get_component(r, l, shadows[0], midtones[0], highlights[0]);
        let ng = get_component(g, l, shadows[1], midtones[1], highlights[1]);
        let nb = get_component(b, l, shadows[2], midtones[2], highlights[2]);
        px[0] = (nr * 255.0).round().clamp(0.0, 255.0) as u8;
        px[1] = (ng * 255.0).round().clamp(0.0, 255.0) as u8;
        px[2] = (nb * 255.0).round().clamp(0.0, 255.0) as u8;
    }
}

fn pchip_edge_case(h0: f64, h1: f64, m0: f64, m1: f64) -> f64 {
    let mut d = ((2.0 * h0 + h1) * m0 - h0 * m1) / (h0 + h1);
    let sign = |v: f64| if v > 0.0 { 1 } else if v < 0.0 { -1 } else { 0 };
    if sign(d) != sign(m0) {
        d = 0.0;
    } else if sign(m0) != sign(m1) && d.abs() > 3.0 * m0.abs() {
        d = 3.0 * m0;
    }
    d
}

/// Port of FFmpeg vf_curves.c `interpolate_pchip` for an 8-bit LUT.
pub fn curve_lut(points: &[(f64, f64)]) -> [u8; 256] {
    let mut lut = [0u8; 256];
    let scale = 255.0f64;
    let n = points.len();
    if n == 0 {
        for (i, v) in lut.iter_mut().enumerate() { *v = i as u8; }
        return lut;
    }
    if n == 1 {
        let yval = (points[0].1 * scale).clamp(0.0, 255.0) as u8;
        lut.fill(yval);
        return lut;
    }
    let xi: Vec<f64> = points.iter().map(|p| p.0 * scale).collect();
    let fi: Vec<f64> = points.iter().map(|p| p.1 * scale).collect();
    let mut hi = vec![0.0; n - 1];
    let mut mi = vec![0.0; n - 1];
    for i in 0..n - 1 {
        let h = xi[i + 1] - xi[i];
        hi[i] = h;
        mi[i] = if h.abs() > 1e-12 { (fi[i + 1] - fi[i]) / h } else { 0.0 };
    }
    if n == 2 {
        // FFmpeg curves with interp=pchip (the filter effect_render emits)
        // extrapolates a two-point curve beyond the segment; only the
        // natural interpolation mode clamps to the endpoint values.
        // Mirror pchip so preview and output agree.
        let m = mi[0];
        let b = fi[0] - xi[0] * m;
        for i in 0..256 {
            let v = (i as f64 * m + b).clamp(0.0, 255.0);
            lut[i] = v as u8;
        }
        return lut;
    }
    let mut di = vec![0.0; n];
    for i in 0..n - 2 {
        let cond = (mi[i + 1].is_sign_positive() != mi[i].is_sign_positive())
            || mi[i + 1] == 0.0 || mi[i] == 0.0;
        if cond {
            di[i + 1] = 0.0;
        } else {
            let w1 = 2.0 * hi[i + 1] + hi[i];
            let w2 = hi[i + 1] + 2.0 * hi[i];
            di[i + 1] = (w1 + w2) / (w1 / mi[i] + w2 / mi[i + 1]);
        }
    }
    di[0] = pchip_edge_case(hi[0], hi[1], mi[0], mi[1]);
    di[n - 1] = pchip_edge_case(hi[n - 2], hi[n - 3], mi[n - 2], mi[n - 3]);
    let mut x = 0usize;
    if xi[0] > 0.0 {
        let xi0 = xi[0];
        let yval = fi[0].clamp(0.0, 255.0) as u8;
        while (x as f64) < xi0 && x < 256 {
            lut[x] = yval;
            x += 1;
        }
    }
    for i in 0..n - 1 {
        let xi0 = xi[i];
        let xi1 = xi[i + 1];
        let h = hi[i];
        let f0 = fi[i];
        let f1 = fi[i + 1];
        let d0 = di[i];
        let d1 = di[i + 1];
        while (x as f64) < xi1 && x < 256 {
            let xx = (x as f64 - xi0) / h;
            let half = |t: f64, f: f64, d: f64| -> f64 {
                let t2 = t * t;
                let t3 = t2 * t;
                f * (3.0 * t2 - 2.0 * t3) + d * (t3 - t2)
            };
            let yy = half(1.0 - xx, f0, -h * d0) + half(xx, f1, h * d1);
            lut[x] = yy.clamp(0.0, 255.0) as u8;
            x += 1;
        }
    }
    if x > 0 && x < 256 {
        let yval = fi[n - 1].clamp(0.0, 255.0) as u8;
        while x < 256 {
            lut[x] = yval;
            x += 1;
        }
    }
    lut
}

pub fn apply_curves_rgb(
    rgb: &mut [u8],
    master: &[(f64, f64)],
    red: &[(f64, f64)],
    green: &[(f64, f64)],
    blue: &[(f64, f64)],
) {
    let ml = curve_lut(master);
    let rl = curve_lut(red);
    let gl = curve_lut(green);
    let bl = curve_lut(blue);
    let identity: Vec<u8> = (0..=255).collect();
    let identity = &identity;
    let m_is_identity = ml.iter().copied().eq(identity.iter().copied());
    let r_is_identity = rl.iter().copied().eq(identity.iter().copied());
    let g_is_identity = gl.iter().copied().eq(identity.iter().copied());
    let b_is_identity = bl.iter().copied().eq(identity.iter().copied());
    if m_is_identity && r_is_identity && g_is_identity && b_is_identity {
        return;
    }
    for px in rgb.chunks_exact_mut(3) {
        let r = rl[px[0] as usize];
        let g = gl[px[1] as usize];
        let b = bl[px[2] as usize];
        px[0] = if m_is_identity { r } else { ml[r as usize] };
        px[1] = if m_is_identity { g } else { ml[g as usize] };
        px[2] = if m_is_identity { b } else { ml[b as usize] };
    }
}

fn gblur_params(sigma: f32, steps: i32) -> (f32, f32, f32) {
    if sigma <= 0.0 || steps <= 0 {
        return (1.0, 1.0, 0.0);
    }
    let lambda = (sigma as f64 * sigma as f64) / (2.0 * steps as f64);
    let dnu = (1.0 + 2.0 * lambda - (1.0 + 4.0 * lambda).sqrt()) / (2.0 * lambda);
    let mut postscale = (dnu / lambda).powi(steps) as f32;
    let mut boundaryscale = (1.0 / (1.0 - dnu)) as f32;
    let mut nu = dnu as f32;
    if !postscale.is_normal() { postscale = 1.0; }
    if !boundaryscale.is_normal() { boundaryscale = 1.0; }
    if !nu.is_normal() { nu = 0.0; }
    (postscale, boundaryscale, nu)
}

/// Exact port of FFmpeg vf_gblur.c gaussianiir2d (default steps=1) on one
/// float plane.
pub fn gaussian_blur_plane(plane: &mut [f32], width: usize, height: usize, sigma: f32) {
    if width == 0 || height == 0 || sigma <= 0.0 {
        return;
    }
    let (postscale, boundaryscale, nu) = gblur_params(sigma, 1);
    for y in 0..height {
        let row = &mut plane[y * width..(y + 1) * width];
        row[0] *= boundaryscale;
        for x in 1..width {
            row[x] += nu * row[x - 1];
        }
        row[width - 1] *= boundaryscale;
        for x in (1..width).rev() {
            row[x - 1] += nu * row[x];
        }
    }
    for x in 0..width {
        plane[x] *= boundaryscale;
        for y in 1..height {
            plane[y * width + x] += nu * plane[(y - 1) * width + x];
        }
        let last = (height - 1) * width + x;
        plane[last] *= boundaryscale;
        for y in (1..height).rev() {
            plane[(y - 1) * width + x] += nu * plane[y * width + x];
        }
    }
    let combined_postscale = postscale * postscale;
    for v in plane.iter_mut() {
        *v = (*v * combined_postscale).clamp(0.0, 255.0);
    }
}

fn parse_hex_rgb(raw: &str, fallback: [f64; 3]) -> [f64; 3] {
    let s = raw.trim().trim_start_matches('#');
    if s.len() != 6 || !s.bytes().all(|b| b.is_ascii_hexdigit()) {
        return fallback;
    }
    let n = u32::from_str_radix(s, 16).unwrap_or(0);
    [((n >> 16) & 255) as f64, ((n >> 8) & 255) as f64, (n & 255) as f64]
}

pub fn apply_halation_glow_rgb(
    rgb: &mut [u8],
    width: usize,
    height: usize,
    threshold: f64,
    radius: f64,
    strength: f64,
    color: Option<&str>,
) {
    if width == 0 || height == 0 || strength <= 0.0 {
        return;
    }
    let threshold = threshold.clamp(0.0, 0.99);
    let strength = strength.clamp(0.0, 1.0);
    let radius = radius.clamp(0.0, 100.0);
    let tint = color.map(|c| parse_hex_rgb(c, [255.0, 90.0, 46.0])).unwrap_or([255.0, 255.0, 255.0]);
    let denom = ((1.0 - threshold) * 255.0).max(1e-6);
    let thr255 = threshold * 255.0;
    let mut planes: [Vec<f32>; 3] = [
        vec![0.0; width * height],
        vec![0.0; width * height],
        vec![0.0; width * height],
    ];
    for (i, px) in rgb.chunks_exact(3).enumerate() {
        for c in 0..3 {
            let v = ((px[c] as f64 - thr255) / denom).clamp(0.0, 1.0) * tint[c];
            planes[c][i] = (v as u8) as f32;
        }
    }
    if radius > 0.0 {
        for plane in planes.iter_mut() {
            gaussian_blur_plane(plane, width, height, radius as f32);
        }
    }
    for (i, px) in rgb.chunks_exact_mut(3).enumerate() {
        for c in 0..3 {
            let base = px[c] as f64;
            let glow = planes[c][i].round().clamp(0.0, 255.0) as f64;
            let screen = 255.0 - (((255.0 - base) * (255.0 - glow)) / 255.0).floor();
            let out = base + (screen - base) * strength;
            px[c] = out.clamp(0.0, 255.0) as u8;
        }
    }
}

pub fn apply_vignette_ext_rgb(
    rgb: &mut [u8],
    width: u32,
    height: u32,
    amount: f64,
    midpoint: f64,
    roundness: f64,
    feather: f64,
) {
    if amount <= 0.0 || width == 0 || height == 0 {
        return;
    }
    let amount = amount.clamp(0.0, 1.5);
    let midpoint = midpoint.clamp(0.0, 1.0);
    let roundness = roundness.clamp(-1.0, 1.0);
    let feather = feather.clamp(0.0, 1.0);
    let exponent = 2.0 - roundness;
    let inner = midpoint * 0.9;
    let span = ((1.0 - inner) * feather).max(0.001);
    let k = amount * 0.55;
    let w = width as f64;
    let h = height as f64;
    for y in 0..height {
        let ny = (2.0 * y as f64 / h - 1.0).abs();
        for x in 0..width {
            let nx = (2.0 * x as f64 / w - 1.0).abs();
            let d = ((nx.powf(exponent) + ny.powf(exponent)) / 2.0).powf(1.0 / exponent);
            let t = ((d - inner) / span).clamp(0.0, 1.0);
            let smooth = t * t * (3.0 - 2.0 * t);
            let factor = 1.0 - k * smooth;
            let o = ((y as usize) * width as usize + x as usize) * 3;
            for c in 0..3 {
                rgb[o + c] = (rgb[o + c] as f64 * factor).clamp(0.0, 255.0) as u8;
            }
        }
    }
}

fn grain_noise(seed: f64, frame: f64, gx: f64, gy: f64, phase: f64) -> f64 {
    let arg = (gx + seed * 0.017 + phase * 7.13) * 12.9898
        + (gy + seed * 0.013 + frame * 0.371) * 78.233;
    let v = (arg.sin().abs() * 43758.5453).fract();
    v * 2.0 - 1.0
}

pub fn apply_grain_ext_rgb(
    rgb: &mut [u8],
    width: usize,
    height: usize,
    strength: f64,
    size: f64,
    roughness: f64,
    luma: f64,
    chroma: f64,
    seed: u32,
    frame: i64,
) {
    if width == 0 || height == 0 || strength <= 0.0 {
        return;
    }
    let strength = strength.clamp(0.0, 1.0);
    let size = size.clamp(0.0, 1.0);
    let roughness = roughness.clamp(0.0, 1.0);
    let luma = luma.clamp(0.0, 1.0);
    let chroma = chroma.clamp(0.0, 1.0);
    let amp = strength * 60.0;
    if amp <= 0.0 || (luma <= 0.0 && chroma <= 0.0) {
        return;
    }
    let cell = (size * 4.0).round().clamp(1.0, 4.0);
    let shape = |n: f64| n * (1.0 + roughness * (n.abs() - 0.5));
    for y in 0..height {
        let gy = (y as f64 / cell).floor();
        for x in 0..width {
            let gx = (x as f64 / cell).floor();
            let l = if luma > 0.0 {
                amp * luma * shape(grain_noise(seed as f64, frame as f64, gx, gy, 0.0))
            } else { 0.0 };
            let c1 = if chroma > 0.0 {
                amp * chroma * 0.5 * shape(grain_noise(seed as f64, frame as f64, gx, gy, 1.0))
            } else { 0.0 };
            let c2 = if chroma > 0.0 {
                amp * chroma * 0.5 * shape(grain_noise(seed as f64, frame as f64, gx, gy, 2.0))
            } else { 0.0 };
            let o = (y * width + x) * 3;
            rgb[o] = (rgb[o] as f64 + l + c1).clamp(0.0, 255.0) as u8;
            rgb[o + 1] = (rgb[o + 1] as f64 + l - c1 - c2).clamp(0.0, 255.0) as u8;
            rgb[o + 2] = (rgb[o + 2] as f64 + l + c2).clamp(0.0, 255.0) as u8;
        }
    }
}

// Keep PI referenced for future curve helpers without warnings in tests.
#[allow(dead_code)]
fn _pi() -> f64 { PI }
