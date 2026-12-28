use crate::overlay::{
    OverlayOptions, RgbaImage, blend_rgba_frames, composite_canvas_frame, draw_canvas_overlays,
    render_clip_canvas,
};
use crate::subtitle_raster::SubtitleRasterCache;
use montacut_core::overlap::{collect_overlap_transitions, is_overlap_layer};
use crate::{
    PlaybackManifest, PoolAssetEntry, format_timecode, frames_to_seconds, project_canvas,
};
use montacut_ir::framemap::is_audio_kind;
use montacut_ir::model::{MediaAsset, MediaKind, Project, TrackKind};
use montacut_ir::time::Fps;
use montacut_media::path_escape::resolve_tool_bin;
use montacut_media::fade::{fade_frame_count, fade_layer_params, fade_video_gain};
use montacut_media::probe::probe_video_info;
use montacut_media::proxy::ProxyMapSidecar;
use std::collections::{HashMap, VecDeque};
use std::fs::File;
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Instant;
#[cfg(target_os = "macos")]
use std::ffi::CString;
#[cfg(target_os = "macos")]
use std::os::raw::c_char;
#[cfg(target_os = "macos")]
use std::os::unix::ffi::OsStrExt;

#[cfg(target_os = "macos")]
unsafe extern "C" {
    fn montacut_av_warm(path: *const c_char) -> i32;
    fn montacut_av_extract_rgb(
        path: *const c_char,
        seconds: f64,
        target_w: u32,
        target_h: u32,
        out_rgb: *mut u8,
        out_cap: usize,
    ) -> i32;
}

#[cfg(target_os = "macos")]
fn av_path_cstring(path: &Path) -> Option<CString> {
    CString::new(path.as_os_str().as_bytes()).ok()
}

pub const DEFAULT_SCRUB_CACHE_CAPACITY: usize = 256;
pub const ADJACENT_GOP_WINDOW_FRAMES: i64 = 15;

#[derive(Debug, Clone)]
pub struct ProxyFileSpec {
    pub asset_id: String,
    pub path: PathBuf,
    pub width: u32,
    pub height: u32,
    pub nb_frames: i64,
    pub fps: Fps,
    pub is_image: bool,
}

#[derive(Debug, Clone)]
pub struct DecodedRgbFrame {
    pub width: u32,
    pub height: u32,
    pub data: Arc<Vec<u8>>, // RGB24
}

fn effect_param_f64(params: &std::collections::BTreeMap<String, serde_json::Value>, keys: &[&str], default: f64) -> f64 {
    for key in keys {
        if let Some(v) = params.get(*key) {
            if let Some(n) = v.as_f64() {
                return n;
            }
            if let Some(s) = v.as_str() {
                if let Ok(n) = s.trim().parse::<f64>() {
                    return n;
                }
            }
        }
    }
    default
}

fn effect_param_str(params: &std::collections::BTreeMap<String, serde_json::Value>, keys: &[&str], default: &str) -> String {
    for key in keys {
        if let Some(v) = params.get(*key) {
            if let Some(s) = v.as_str() {
                return s.to_string();
            }
        }
    }
    default.to_string()
}

fn effect_param_bool(params: &std::collections::BTreeMap<String, serde_json::Value>, keys: &[&str], default: bool) -> bool {
    for key in keys {
        if let Some(v) = params.get(*key) {
            if let Some(b) = v.as_bool() {
                return b;
            }
        }
    }
    default
}


fn effect_param_has_any(params: &std::collections::BTreeMap<String, serde_json::Value>, keys: &[&str]) -> bool {
    keys.iter().any(|k| params.contains_key(*k))
}

fn effect_param_seed(params: &std::collections::BTreeMap<String, serde_json::Value>) -> u32 {
    let read = |v: &serde_json::Value| -> Option<u32> {
        if let Some(n) = v.as_f64() {
            if n.is_finite() && n >= 0.0 { return Some(n.round() as u32); }
        }
        v.as_str().and_then(|s| s.trim().parse::<f64>().ok()).and_then(|n| if n.is_finite() && n >= 0.0 { Some(n.round() as u32) } else { None })
    };
    if let Some(direct) = params.get("seed").and_then(read) {
        return direct;
    }
    if let Some(meta) = params.get("__fx01").and_then(|m| m.get("seed")).and_then(read) {
        if meta != 0 { return meta; }
    }
    1
}

fn parse_curve_value(v: &serde_json::Value, fallback: &[(f64, f64)]) -> Vec<(f64, f64)> {
    let mut pts: Vec<(f64, f64)> = Vec::new();
    let coord = |v: &serde_json::Value| -> Option<f64> {
        if let Some(n) = v.as_f64() {
            return Some(n);
        }
        v.as_str().and_then(|s| s.trim().parse::<f64>().ok())
    };
    match v {
        serde_json::Value::String(s) => {
            for tok in s.split_whitespace() {
                let mut it = tok.split('/');
                let x = it.next().and_then(|v| v.parse::<f64>().ok());
                let y = it.next().and_then(|v| v.parse::<f64>().ok());
                if let (Some(x), Some(y)) = (x, y) {
                    if x.is_finite() && y.is_finite() { pts.push((x.clamp(0.0, 1.0), y.clamp(0.0, 1.0))); }
                }
            }
        }
        serde_json::Value::Array(items) => {
            for item in items {
                let pair = match item {
                    serde_json::Value::Array(a) => {
                        let x = a.first().and_then(coord);
                        let y = a.get(1).and_then(coord);
                        match (x, y) { (Some(x), Some(y)) => Some((x, y)), _ => None }
                    }
                    serde_json::Value::Object(o) => {
                        let x = o.get("x").and_then(coord);
                        let y = o.get("y").and_then(coord);
                        match (x, y) { (Some(x), Some(y)) => Some((x, y)), _ => None }
                    }
                    _ => None,
                };
                if let Some((x, y)) = pair {
                    if x.is_finite() && y.is_finite() { pts.push((x.clamp(0.0, 1.0), y.clamp(0.0, 1.0))); }
                }
            }
        }
        _ => {}
    }
    pts.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    let mut dedup: Vec<(f64, f64)> = Vec::new();
    for p in pts {
        if let Some(last) = dedup.last_mut() {
            if (last.0 - p.0).abs() < 1e-9 { *last = p; continue; }
        }
        dedup.push(p);
    }
    if dedup.is_empty() { fallback.to_vec() } else { dedup }
}

fn curve_from_params(params: &std::collections::BTreeMap<String, serde_json::Value>, key: &str) -> Vec<(f64, f64)> {
    let aliases: &[&str] = match key {
        "master" => &["master", "masterPoints", "master_curve"],
        "red" => &["red", "redPoints", "r"],
        "green" => &["green", "greenPoints", "g"],
        "blue" => &["blue", "bluePoints", "b"],
        _ => &[key],
    };
    let fallback: &[(f64, f64)] = if key == "master" { &[(0.0, 0.0), (0.5, 0.5), (1.0, 1.0)] } else { &[(0.0, 0.0), (1.0, 1.0)] };
    for alias in aliases {
        if let Some(v) = params.get(*alias) {
            return parse_curve_value(v, fallback);
        }
    }
    fallback.to_vec()
}

fn lift_gamma_gain_from_params(params: &std::collections::BTreeMap<String, serde_json::Value>) -> ([f64; 3], [f64; 3], [f64; 3]) {
    let read_triple = |base: &str, scalar_default: f64, array_key: &str| -> [f64; 3] {
        let arr = params.get(array_key).and_then(|v| v.as_array());
        let scalar = effect_param_f64(params, &[base, &format!("{base}_master")], scalar_default);
        let mut out = [scalar; 3];
        for (i, ch) in ["R", "G", "B"].iter().enumerate() {
            let mut found = false;
            if let Some(a) = arr {
                if let Some(n) = a.get(i).and_then(|v| v.as_f64()) { out[i] = n; found = true; }
            }
            if !found {
                let flat_upper = format!("{base}{ch}");
                let flat_lower = format!("{base}_{}", ch.to_ascii_lowercase());
                for key in [flat_upper.as_str(), flat_lower.as_str()] {
                    if params.contains_key(key) {
                        out[i] = effect_param_f64(params, &[key], scalar);
                        break;
                    }
                }
            }
        }
        out
    };
    let lift = read_triple("lift", 0.0, "lift").map(|v| v.clamp(-1.0, 1.0));
    let gamma = read_triple("gamma", 1.0, "gamma").map(|v| v.clamp(0.1, 3.0));
    let gain = read_triple("gain", 1.0, "gain").map(|v| v.clamp(0.0, 3.0));
    (lift, gamma, gain)
}

fn apply_color_layer(rgb: &mut [u8], brightness: f64, contrast: f64, saturation: f64, temperature: f64, tint: f64) {
    let brightness = brightness.clamp(-1.0, 1.0);
    let contrast = (1.0 + contrast.clamp(-1.0, 1.0)).max(0.0);
    let sat = (1.0 + saturation.clamp(-2.0, 2.0)).max(0.0);
    let temp = temperature.clamp(-1.0, 1.0) * 0.18;
    let tint = tint.clamp(-1.0, 1.0) * 0.18;
    for px in rgb.chunks_exact_mut(3) {
        let r = px[0] as f64 / 255.0;
        let g = px[1] as f64 / 255.0;
        let b = px[2] as f64 / 255.0;
        let luma = 0.299 * r + 0.587 * g + 0.114 * b;
        let mut nr = luma + (r - luma) * sat;
        let mut ng = luma + (g - luma) * sat;
        let mut nb = luma + (b - luma) * sat;
        nr = (nr - 0.5) * contrast + 0.5 + brightness + temp;
        ng = (ng - 0.5) * contrast + 0.5 + brightness + tint;
        nb = (nb - 0.5) * contrast + 0.5 + brightness - temp;
        px[0] = (nr.clamp(0.0, 1.0) * 255.0).round() as u8;
        px[1] = (ng.clamp(0.0, 1.0) * 255.0).round() as u8;
        px[2] = (nb.clamp(0.0, 1.0) * 255.0).round() as u8;
    }
}

fn apply_style_layer(rgb: &mut [u8], style: &str, strength: f64) {
    let k = strength.clamp(0.0, 1.0);
    if k <= 0.0 {
        return;
    }
    match style {
        "흑백" => {
            for px in rgb.chunks_exact_mut(3) {
                let l = (0.299 * px[0] as f64 + 0.587 * px[1] as f64 + 0.114 * px[2] as f64) as f64;
                for c in px.iter_mut() {
                    *c = ((*c as f64) * (1.0 - k) + l * k).clamp(0.0, 255.0) as u8;
                }
            }
        }
        "빈티지" | "필름" | "90년대" => {
            let sepia = 0.45 * k;
            for px in rgb.chunks_exact_mut(3) {
                let r = px[0] as f64;
                let g = px[1] as f64;
                let b = px[2] as f64;
                let sr = (0.393 * r + 0.769 * g + 0.189 * b).min(255.0);
                let sg = (0.349 * r + 0.686 * g + 0.168 * b).min(255.0);
                let sb = (0.272 * r + 0.534 * g + 0.131 * b).min(255.0);
                px[0] = (r * (1.0 - sepia) + sr * sepia).clamp(0.0, 255.0) as u8;
                px[1] = (g * (1.0 - sepia) + sg * sepia).clamp(0.0, 255.0) as u8;
                px[2] = (b * (1.0 - sepia) + sb * sepia).clamp(0.0, 255.0) as u8;
            }
        }
        "네온" => apply_color_layer(rgb, 0.0, 0.1 * k, 0.5 * k, 0.0, 0.0),
        "텔레비전" => apply_color_layer(rgb, 0.0, 0.12 * k, 0.0, 0.0, 0.0),
        _ => {}
    }
}

fn apply_preview_skin_guard_layer(rgb: &mut [u8], enabled: bool, level: &str, strength: f64) {
    if !enabled {
        return;
    }
    let s = if strength > 0.0 {
        strength
    } else if level == "strong" {
        0.65
    } else {
        0.35
    };
    let temp = (s * 0.10 * 255.0) as f64;
    for px in rgb.chunks_exact_mut(3) {
        px[0] = ((px[0] as f64 + temp).clamp(0.0, 255.0)).round() as u8;
        px[2] = ((px[2] as f64 - temp * 0.6).clamp(0.0, 255.0)).round() as u8;
    }
}

fn apply_preview_grain_layer(rgb: &mut [u8], strength: f64, local_frame: i64) {
    if strength <= 0.0 {
        return;
    }
    let amp = (strength * 60.0).clamp(0.0, 60.0);
    let seed = (local_frame as u64).wrapping_mul(0x9E3779B97F4A7C15);
    for (i, px) in rgb.chunks_exact_mut(3).enumerate() {
        let mut h = seed ^ (i as u64).wrapping_mul(0xBF58476D1CE4E5B9);
        h ^= h >> 27;
        h = h.wrapping_mul(0x94D049BB133111EB);
        h ^= h >> 31;
        let delta = ((h % 2001) as f64 / 1000.0 - 1.0) * amp;
        for c in px.iter_mut() {
            *c = ((*c as f64 + delta).clamp(0.0, 255.0)).round() as u8;
        }
    }
}

fn apply_preview_vignette_layer(rgb: &mut [u8], angle: f64, width: u32, height: u32) {
    if angle <= 0.0 || width == 0 || height == 0 {
        return;
    }
    let cx = width as f64 / 2.0;
    let cy = height as f64 / 2.0;
    let max_r = (cx * cx + cy * cy).sqrt().max(1.0);
    let k = (angle.clamp(0.0, 1.5) * 0.55) as f64;
    for (i, px) in rgb.chunks_exact_mut(3).enumerate() {
        let x = (i as u32 % width) as f64 - cx;
        let y = (i as u32 / width) as f64 - cy;
        let d = ((x * x + y * y).sqrt() / max_r).clamp(0.0, 1.0);
        let f = 1.0 - k * d * d;
        for c in px.iter_mut() {
            *c = ((*c as f64) * f).clamp(0.0, 255.0).round() as u8;
        }
    }
}

fn apply_preview_beat_punch_layer(
    rgb: &mut [u8],
    params: &std::collections::BTreeMap<String, serde_json::Value>,
    local_frame: i64,
    width: u32,
    height: u32,
) {
    if width < 2 || height < 2 || rgb.len() < (width as usize) * (height as usize) * 3 {
        return;
    }
    let Some(events) = params.get("events").and_then(|v| v.as_array()) else {
        return;
    };
    if events.is_empty() {
        return;
    }
    let on = local_frame as f64;
    let mut zoom = 1.0f64;
    for event in events {
        let number = |key: &str, default: f64| {
            event
                .get(key)
                .and_then(|v| {
                    v.as_f64().or_else(|| {
                        v.as_str().and_then(|s| s.trim().parse::<f64>().ok())
                    })
                })
                .unwrap_or(default)
        };
        let frame = number("frame", 0.0).max(0.0).round();
        let attack = number("attackFrames", 1.0).max(1.0).round();
        let release = number("releaseFrames", attack + 1.0)
            .max(attack + 1.0)
            .round();
        let peak = number("peakScale", 1.0).clamp(1.0, 1.1);
        let start = frame - attack;
        let end = frame + release;
        let term = if on >= start && on <= frame {
            1.0 + (peak - 1.0) * (on - start) / attack
        } else if on >= frame && on <= end {
            1.0 + (peak - 1.0) * (end - on) / release
        } else {
            1.0
        };
        zoom *= term;
    }
    if zoom <= 1.000001 {
        return;
    }
    // Matches the export zoompan center crop: x='iw/2-(iw/zoom/2)',
    // y='ih/2-(ih/zoom/2)' with bilinear sampling back to the project canvas.
    let src = rgb.to_vec();
    let sw = width as f64;
    let sh = height as f64;
    let crop_w = sw / zoom;
    let crop_h = sh / zoom;
    let x0 = (sw - crop_w) / 2.0;
    let y0 = (sh - crop_h) / 2.0;
    let sample = |fx: f64, fy: f64, c: usize| -> f64 {
        let cx = fx.clamp(0.0, sw - 1.0);
        let cy = fy.clamp(0.0, sh - 1.0);
        let ix = cx.floor() as usize;
        let iy = cy.floor() as usize;
        let ix1 = (ix + 1).min(width as usize - 1);
        let iy1 = (iy + 1).min(height as usize - 1);
        let tx = cx - ix as f64;
        let ty = cy - iy as f64;
        let p00 = src[(iy * width as usize + ix) * 3 + c] as f64;
        let p10 = src[(iy * width as usize + ix1) * 3 + c] as f64;
        let p01 = src[(iy1 * width as usize + ix) * 3 + c] as f64;
        let p11 = src[(iy1 * width as usize + ix1) * 3 + c] as f64;
        let top = p00 + (p10 - p00) * tx;
        let bottom = p01 + (p11 - p01) * tx;
        top + (bottom - top) * ty
    };
    for y in 0..height as usize {
        let fy = y0 + ((y as f64 + 0.5) / zoom) - 0.5;
        for x in 0..width as usize {
            let fx = x0 + ((x as f64 + 0.5) / zoom) - 0.5;
            let o = (y * width as usize + x) * 3;
            for c in 0..3 {
                rgb[o + c] = sample(fx, fy, c).round().clamp(0.0, 255.0) as u8;
            }
        }
    }
}

fn parse_key_color(raw: &str) -> (u8, u8, u8) {
    let key = raw.trim();
    let key = key.strip_prefix('#').unwrap_or(key);
    if key.len() != 6 || !key.bytes().all(|b| b.is_ascii_hexdigit()) {
        return (0, 255, 0);
    }
    let [_, r, g, b] = u32::from_str_radix(key, 16).unwrap_or(0x00ff00).to_be_bytes();
    (r, g, b)
}

fn apply_preview_video_effect_stack(
    rgb: &mut [u8],
    effects: &[montacut_ir::model::EffectLayer],
    local_frame: i64,
    total_frames: usize,
    fps: f64,
    width: u32,
    height: u32,
    lut_root: Option<&Path>,
) -> Result<(), String> {
    for layer in effects {
        if !layer.enabled || layer.bypass {
            continue;
        }
        if layer.kind != montacut_ir::model::EffectKind::Video {
            continue;
        }
        let ty = layer.effect_type.trim();
        let p = &layer.params;
        if ty == "fade" && is_overlap_layer(layer) {
            // Cross dissolve is blended by render_timeline_frame, not black-faded.
            continue;
        }
        match ty {
            "color" | "colorCorrect" | "colorGrade" | "colorAdjust" => apply_color_layer(
                rgb,
                effect_param_f64(p, &["brightness"], 0.0),
                effect_param_f64(p, &["contrast"], 0.0),
                effect_param_f64(p, &["saturation"], 0.0),
                effect_param_f64(p, &["temperature"], 0.0),
                effect_param_f64(p, &["tint"], 0.0),
            ),
            "brightness" => apply_color_layer(rgb, effect_param_f64(p, &["value", "brightness"], 0.0), 0.0, 0.0, 0.0, 0.0),
            "contrast" => apply_color_layer(rgb, 0.0, effect_param_f64(p, &["value", "contrast"], 0.0), 0.0, 0.0, 0.0),
            "saturation" => apply_color_layer(rgb, 0.0, 0.0, effect_param_f64(p, &["value", "saturation"], 0.0), 0.0, 0.0),
            "temperature" => apply_color_layer(rgb, 0.0, 0.0, 0.0, effect_param_f64(p, &["value", "temperature"], 0.0), 0.0),
            "style" | "look" => apply_style_layer(
                rgb,
                &effect_param_str(p, &["style", "name", "look"], ""),
                effect_param_f64(p, &["strength", "styleStrength", "style_strength"], 1.0),
            ),
            "fade" => {
                if total_frames == 0 || fps <= 0.0 {
                    continue;
                }
                let (in_sec, out_sec, curve) = fade_layer_params(p);
                let in_frames = fade_frame_count(in_sec, fps, total_frames);
                let out_frames = fade_frame_count(out_sec, fps, total_frames);
                if in_frames == 0 && out_frames == 0 {
                    continue;
                }
                let gain = fade_video_gain(
                    curve,
                    local_frame,
                    total_frames,
                    in_frames,
                    out_frames,
                );
                if (gain - 1.0).abs() > 1e-9 {
                    // LUT lookup instead of per-channel f64 math: the fade
                    // region must keep playing at full frame rate, only the
                    // brightness changes.
                    let mut lut = [0u8; 256];
                    for (i, v) in lut.iter_mut().enumerate() {
                        *v = ((i as f64) * gain).round().clamp(0.0, 255.0) as u8;
                    }
                    for px in rgb.iter_mut() {
                        *px = lut[*px as usize];
                    }
                }
            }
            "lut" => {
                montacut_media::lut::apply_lut_params_to_rgb(rgb, p, lut_root)
                    .map_err(|e| e.to_string())?;
            }
            "skinGuard" => {
                let enabled = effect_param_bool(p, &["enabled"], true);
                let level = effect_param_str(p, &["level"], "standard");
                let strength = effect_param_f64(p, &["strength"], 0.0);
                apply_preview_skin_guard_layer(rgb, enabled, &level, strength);
            }
            "grain" => {
                // FX03 schema default strength is 0.2; an explicit preset
                // (including "off") without strength stays off.
                let preset = effect_param_str(p, &["preset"], "");
                let default_strength = match preset.as_str() {
                    "editorial" => 0.34,
                    "subtle" => 0.18,
                    "" if !effect_param_has_any(p, &["preset"]) => 0.2,
                    _ => 0.0,
                };
                let strength = effect_param_f64(p, &["strength", "amount"], default_strength);
                if effect_param_has_any(p, &["size", "roughness", "luma", "chroma", "seed"]) {
                    let size = effect_param_f64(p, &["size"], 0.35);
                    let roughness = effect_param_f64(p, &["roughness"], 0.5);
                    let luma = effect_param_f64(p, &["luma"], 1.0);
                    let chroma = effect_param_f64(p, &["chroma"], 0.0);
                    let seed = effect_param_seed(p);
                    montacut_media::fx03::apply_grain_ext_rgb(
                        rgb, width as usize, height as usize, strength, size, roughness, luma, chroma, seed, local_frame,
                    );
                } else {
                    apply_preview_grain_layer(rgb, strength, local_frame);
                }
            }
            "vignette" => {
                if effect_param_has_any(p, &["amount", "midpoint", "roundness", "feather"]) {
                    let amount = effect_param_f64(p, &["amount", "angle", "strength"], 0.5);
                    let midpoint = effect_param_f64(p, &["midpoint"], 0.5);
                    let roundness = effect_param_f64(p, &["roundness"], 0.0);
                    let feather = effect_param_f64(p, &["feather"], 0.5);
                    montacut_media::fx03::apply_vignette_ext_rgb(rgb, width, height, amount, midpoint, roundness, feather);
                } else {
                    let angle = effect_param_f64(p, &["angle", "strength"], 0.5);
                    apply_preview_vignette_layer(rgb, angle, width, height);
                }
            }
            "liftGammaGain" | "liftGammaGainCurves" => {
                let (lift, gamma, gain) = lift_gamma_gain_from_params(p);
                montacut_media::fx03::apply_lift_gamma_gain_rgb(rgb, lift, gamma, gain);
            }
            "curves" => {
                let master = curve_from_params(p, "master");
                let red = curve_from_params(p, "red");
                let green = curve_from_params(p, "green");
                let blue = curve_from_params(p, "blue");
                montacut_media::fx03::apply_curves_rgb(rgb, &master, &red, &green, &blue);
            }
            "halation" => {
                let threshold = effect_param_f64(p, &["threshold"], 0.65);
                let radius = effect_param_f64(p, &["radius"], 12.0);
                let strength = effect_param_f64(p, &["strength"], 0.35);
                let color = effect_param_str(p, &["color"], "#ff5a2e");
                montacut_media::fx03::apply_halation_glow_rgb(
                    rgb, width as usize, height as usize, threshold, radius, strength, Some(&color),
                );
            }
            "glow" => {
                let threshold = effect_param_f64(p, &["threshold"], 0.6);
                let radius = effect_param_f64(p, &["radius"], 16.0);
                let strength = effect_param_f64(p, &["strength"], 0.4);
                montacut_media::fx03::apply_halation_glow_rgb(
                    rgb, width as usize, height as usize, threshold, radius, strength, None,
                );
            }
            "scanlines" => {
                let spacing = effect_param_f64(p, &["spacing"], 4.0);
                let darkness = effect_param_f64(p, &["darkness"], 0.35);
                let softness = effect_param_f64(p, &["softness"], 0.25);
                montacut_media::fx04::apply_scanlines_rgb(
                    rgb, width as usize, height as usize, spacing, darkness, softness,
                );
            }
            "rgbShift" => {
                let offsets = [
                    effect_param_f64(p, &["redX"], 2.0),
                    effect_param_f64(p, &["redY"], 0.0),
                    effect_param_f64(p, &["greenX"], 0.0),
                    effect_param_f64(p, &["greenY"], 0.0),
                    effect_param_f64(p, &["blueX"], -2.0),
                    effect_param_f64(p, &["blueY"], 0.0),
                ];
                montacut_media::fx04::apply_rgb_shift_rgb(rgb, width as usize, height as usize, offsets);
            }
            "colorBleed" => {
                let blur = effect_param_f64(p, &["blur"], 4.0);
                let delay = effect_param_f64(p, &["delay"], 2.0);
                montacut_media::fx04::apply_color_bleed_rgb(
                    rgb, width as usize, height as usize, blur, delay,
                );
            }
            "brightnessFlicker" => {
                let amount = effect_param_f64(p, &["amount"], 0.15);
                let frequency = effect_param_f64(p, &["frequency"], 4.0);
                let raw_waveform = effect_param_str(p, &["waveform"], "sine");
                let waveform = if matches!(raw_waveform.as_str(), "sine" | "square" | "random") {
                    raw_waveform
                } else {
                    "sine".to_string()
                };
                let seed = effect_param_seed(p);
                montacut_media::fx04::apply_brightness_flicker_rgb(
                    rgb, width as usize, height as usize, amount, frequency, &waveform, seed, local_frame, fps,
                );
            }
            "jitter" => {
                let amp_x = effect_param_f64(p, &["amplitudeX"], 4.0);
                let amp_y = effect_param_f64(p, &["amplitudeY"], 3.0);
                let frequency = effect_param_f64(p, &["frequency"], 4.0);
                let seed = effect_param_seed(p);
                montacut_media::fx04::apply_jitter_rgb(
                    rgb, width as usize, height as usize, amp_x, amp_y, frequency, seed, local_frame, fps,
                );
            }
            "pixelate" => {
                let block_size = effect_param_f64(p, &["blockSize"], 8.0);
                montacut_media::fx04::apply_pixelate_rgb(
                    rgb, width as usize, height as usize, block_size,
                );
            }
            "mvBeatPunch" => {
                apply_preview_beat_punch_layer(rgb, p, local_frame, width, height);
            }
            "chromaKey" | "chroma" => {
                if !effect_param_bool(p, &["enabled"], true) {
                    continue;
                }
                let key = effect_param_str(p, &["keyColor", "key_color", "color"], "#00ff00");
                let (kr, kg, kb) = parse_key_color(&key);
                let tol = effect_param_f64(p, &["tolerance"], 0.35).clamp(0.0, 1.0) * 255.0;
                for px in rgb.chunks_exact_mut(3) {
                    let dr = (px[0] as f64 - kr as f64).abs();
                    let dg = (px[1] as f64 - kg as f64).abs();
                    let db = (px[2] as f64 - kb as f64).abs();
                    if (dr + dg + db) / 3.0 <= tol {
                        px[0] = 0;
                        px[1] = 0;
                        px[2] = 0;
                    }
                }
            }
            _ => {}
        }
    }
    Ok(())
}

#[derive(Debug, Clone, Copy, Default)]
pub struct CacheLookupStats {
    pub hits: u64,
    pub misses: u64,
    pub gop_pipe_hits: u64,
    pub cache_enabled: bool,
    pub entries: usize,
    pub capacity: usize,
}

const SEQUENTIAL_QUEUE_FRAMES: usize = 8;

struct SequentialFrameQueue {
    frames: VecDeque<(i64, DecodedRgbFrame)>,
    finished: bool,
    error: Option<String>,
}

struct ClipSequentialPipe {
    path: PathBuf,
    next_source_frame: i64,
    last_frame: Option<(i64, DecodedRgbFrame)>,
    width: u32,
    height: u32,
    child: Child,
    queue: Arc<(Mutex<SequentialFrameQueue>, Condvar)>,
    stop: Arc<AtomicBool>,
    reader: Option<std::thread::JoinHandle<()>>,
}

impl Drop for ClipSequentialPipe {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        {
            let (lock, cvar) = &*self.queue;
            if let Ok(_guard) = lock.lock() {
                cvar.notify_all();
            }
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
        if let Some(handle) = self.reader.take() {
            let _ = handle.join();
        }
    }
}

impl ClipSequentialPipe {
    fn open(spec: &ProxyFileSpec, start_frame: i64) -> Result<Self, String> {
        let clamped = start_frame.clamp(0, (spec.nb_frames - 1).max(0));
        let start_sec = frames_to_seconds(clamped, spec.fps);
        let width = spec.width.max(2);
        let height = spec.height.max(2);
        let mut cmd = Command::new(resolve_tool_bin("ffmpeg"));
        cmd.arg("-v")
            .arg("error")
            .arg("-ss")
            .arg(format!("{start_sec:.6}"))
            .arg("-i")
            .arg(&spec.path)
            .arg("-vf")
            .arg(format!("scale={width}:{height}:flags=bilinear"))
            .arg("-f")
            .arg("rawvideo")
            .arg("-pix_fmt")
            .arg("rgb24")
            .arg("-")
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        let mut child = cmd
            .spawn()
            .map_err(|e| format!("spawn ffmpeg pipe {}: {e}", spec.path.display()))?;
        let mut stdout = child
            .stdout
            .take()
            .ok_or_else(|| "missing ffmpeg stdout".to_string())?;
        let queue = Arc::new((
            Mutex::new(SequentialFrameQueue {
                frames: VecDeque::with_capacity(SEQUENTIAL_QUEUE_FRAMES),
                finished: false,
                error: None,
            }),
            Condvar::new(),
        ));
        let stop = Arc::new(AtomicBool::new(false));
        let reader_queue = Arc::clone(&queue);
        let reader_stop = Arc::clone(&stop);
        let reader_path = spec.path.clone();
        let frame_bytes = (width * height * 3) as usize;
        let reader = std::thread::spawn(move || {
            let mut idx = clamped;
            loop {
                if reader_stop.load(Ordering::Acquire) {
                    break;
                }
                let mut buf = vec![0u8; frame_bytes];
                match stdout.read_exact(&mut buf) {
                    Ok(()) => {
                        let frame = DecodedRgbFrame {
                            width,
                            height,
                            data: Arc::new(buf),
                        };
                        let (lock, cvar) = &*reader_queue;
                        let mut q = match lock.lock() {
                            Ok(g) => g,
                            Err(_) => break,
                        };
                        while q.frames.len() >= SEQUENTIAL_QUEUE_FRAMES
                            && !reader_stop.load(Ordering::Acquire)
                        {
                            q = match cvar.wait(q) {
                                Ok(g) => g,
                                Err(_) => return,
                            };
                        }
                        if reader_stop.load(Ordering::Acquire) {
                            break;
                        }
                        q.frames.push_back((idx, frame));
                        cvar.notify_all();
                        idx += 1;
                    }
                    Err(e) => {
                        let (lock, cvar) = &*reader_queue;
                        if let Ok(mut q) = lock.lock() {
                            q.error = Some(format!(
                                "read pipe frame {} from {}: {e}",
                                idx,
                                reader_path.display()
                            ));
                            q.finished = true;
                            cvar.notify_all();
                        }
                        break;
                    }
                }
            }
        });
        Ok(Self {
            path: spec.path.clone(),
            next_source_frame: clamped,
            last_frame: None,
            width,
            height,
            child,
            queue,
            stop,
            reader: Some(reader),
        })
    }

    fn read_frame_at(&mut self, target_frame: i64) -> Result<DecodedRgbFrame, String> {
        if let Some((last_idx, ref frame)) = self.last_frame
            && last_idx == target_frame
        {
            return Ok(frame.clone());
        }
        if target_frame < self.next_source_frame {
            return Err("backward seek on sequential pipe".to_string());
        }
        let (lock, cvar) = &*self.queue;
        let mut q = lock
            .lock()
            .map_err(|_| "sequential queue poisoned".to_string())?;
        loop {
            if let Some(pos) = q.frames.iter().position(|(idx, _)| *idx == target_frame) {
                for _ in 0..pos {
                    q.frames.pop_front();
                }
                let (_, frame) = q
                    .frames
                    .pop_front()
                    .ok_or_else(|| "sequential queue pop".to_string())?;
                self.next_source_frame = target_frame + 1;
                self.last_frame = Some((target_frame, frame.clone()));
                cvar.notify_all();
                return Ok(frame);
            }
            if q
                .frames
                .front()
                .is_some_and(|(idx, _)| *idx > target_frame)
            {
                return Err(format!(
                    "sequential pipe skipped target frame {target_frame} from {}",
                    self.path.display()
                ));
            }
            if q.finished {
                return Err(q.error.take().unwrap_or_else(|| {
                    format!(
                        "sequential pipe ended before frame {target_frame} from {}",
                        self.path.display()
                    )
                }));
            }
            q = cvar
                .wait(q)
                .map_err(|_| "sequential queue poisoned".to_string())?;
        }
    }
}

/// Bounded LRU frame cache keyed by `(proxy_asset_id, src_frame)`.
/// Promoted to back on hit so recently scrubbed frames stay warm while
/// memory stays bounded at `capacity` frames.
struct LruFrameStore {
    map: HashMap<(String, i64), DecodedRgbFrame>,
    order: VecDeque<(String, i64)>,
    capacity: usize,
    max_bytes: usize,
    bytes: usize,
    hits: u64,
    misses: u64,
    gop_pipe_hits: u64,
}

const SCRUB_CACHE_MAX_BYTES: usize = 192 * 1024 * 1024;

impl LruFrameStore {
    fn new(capacity: usize) -> Self {
        Self {
            map: HashMap::new(),
            order: VecDeque::new(),
            capacity: capacity.max(1),
            max_bytes: SCRUB_CACHE_MAX_BYTES,
            bytes: 0,
            hits: 0,
            misses: 0,
            gop_pipe_hits: 0,
        }
    }

    fn frame_bytes(frame: &DecodedRgbFrame) -> usize {
        frame.data.len()
    }

    fn get_and_promote(&mut self, key: &(String, i64)) -> Option<DecodedRgbFrame> {
        let hit = self.map.get(key).cloned();
        if hit.is_some() {
            self.hits += 1;
            if let Some(pos) = self.order.iter().position(|k| k == key) {
                self.order.remove(pos);
            }
            self.order.push_back(key.clone());
        } else {
            self.misses += 1;
        }
        hit
    }

    fn insert(&mut self, key: (String, i64), frame: DecodedRgbFrame) {
        let new_bytes = Self::frame_bytes(&frame);
        if let Some(old) = self.map.get(&key) {
            self.bytes = self.bytes.saturating_sub(Self::frame_bytes(old));
        }
        if self.map.contains_key(&key) {
            if let Some(pos) = self.order.iter().position(|k| k == &key) {
                self.order.remove(pos);
            }
        } else {
            while self.order.len() >= self.capacity {
                if let Some(oldest) = self.order.pop_front() {
                    if let Some(old) = self.map.remove(&oldest) {
                        self.bytes = self.bytes.saturating_sub(Self::frame_bytes(&old));
                    }
                } else {
                    break;
                }
            }
        }
        while self.bytes.saturating_add(new_bytes) > self.max_bytes && !self.order.is_empty() {
            if let Some(oldest) = self.order.pop_front() {
                if let Some(old) = self.map.remove(&oldest) {
                    self.bytes = self.bytes.saturating_sub(Self::frame_bytes(&old));
                }
            } else {
                break;
            }
        }
        self.order.push_back(key.clone());
        self.bytes = self.bytes.saturating_add(new_bytes);
        self.map.insert(key, frame);
    }

    fn clear(&mut self) {
        self.map.clear();
        self.order.clear();
        self.bytes = 0;
    }
}

fn decoder_frame_cache_key(asset_key: &str, frame: i64, generation: u64) -> (String, i64) {
    (format!("{asset_key}@{generation}"), frame)
}

pub struct ProxyDecoderPool {
    specs: Mutex<HashMap<String, ProxyFileSpec>>,
    source_to_proxy: Mutex<HashMap<String, String>>,
    registration_errors: Mutex<HashMap<String, String>>,
    lru: Mutex<LruFrameStore>,
    rgba_lru: Mutex<LruFrameStore>,
    default_use_cache: AtomicBool,
    media_generation: AtomicU64,
    active_pipes: Mutex<HashMap<String, Arc<Mutex<ClipSequentialPipe>>>>,
    active_pipe_order: Mutex<VecDeque<String>>,
    prewarmed_pipes: Mutex<HashMap<(String, i64), Arc<Mutex<ClipSequentialPipe>>>>,
}

impl ProxyDecoderPool {
    pub fn empty(enable_scrub_cache: bool) -> Self {
        Self {
            specs: Mutex::new(HashMap::new()),
            source_to_proxy: Mutex::new(HashMap::new()),
            registration_errors: Mutex::new(HashMap::new()),
            lru: Mutex::new(LruFrameStore::new(DEFAULT_SCRUB_CACHE_CAPACITY)),
            rgba_lru: Mutex::new(LruFrameStore::new(DEFAULT_SCRUB_CACHE_CAPACITY)),
            default_use_cache: AtomicBool::new(enable_scrub_cache),
            media_generation: AtomicU64::new(0),
            active_pipes: Mutex::new(HashMap::new()),
            active_pipe_order: Mutex::new(VecDeque::new()),
            prewarmed_pipes: Mutex::new(HashMap::new()),
        }
    }

    pub fn from_manifest(
        u06_inputs_dir: &Path,
        manifest: &PlaybackManifest,
        enable_scrub_cache: bool,
    ) -> Result<Self, String> {
        let pool = Self::empty(enable_scrub_cache);
        let u05_root = Path::new(&manifest.u05_cache_root);
        let fps = Fps {
            num: manifest.playback_window.fps_num.max(1),
            den: manifest.playback_window.fps_den.max(1),
        };
        {
            let mut specs = pool.specs.lock().map_err(|_| "specs lock".to_string())?;
            let mut s2p = pool
                .source_to_proxy
                .lock()
                .map_err(|_| "s2p lock".to_string())?;
            for binding in &manifest.proxy_bindings {
                let candidate = u05_root.join(&binding.proxy_rel_path);
                let path = if candidate.exists() {
                    candidate
                } else {
                    u06_inputs_dir.join(&binding.proxy_rel_path)
                };
                specs.insert(
                    binding.asset_id.clone(),
                    ProxyFileSpec {
                        asset_id: binding.asset_id.clone(),
                        path,
                        width: binding.width,
                        height: binding.height,
                        nb_frames: binding.nb_frames,
                        fps,
                        is_image: false,
                    },
                );
                s2p.insert(binding.source_asset_id.clone(), binding.asset_id.clone());
            }

            let catalog_path = u06_inputs_dir.join(&manifest.pool500_catalog_rel_path);
            if catalog_path.exists()
                && let Ok(bytes) = std::fs::read(&catalog_path)
                && let Ok(entries) = serde_json::from_slice::<Vec<PoolAssetEntry>>(&bytes)
            {
                for e in entries {
                    specs.insert(
                        e.asset_id.clone(),
                        ProxyFileSpec {
                            asset_id: e.asset_id.clone(),
                            path: u06_inputs_dir.join(&e.proxy_rel_path),
                            width: e.width,
                            height: e.height,
                            nb_frames: e.nb_frames,
                            fps,
                            is_image: false,
                        },
                    );
                }
            }
        }
        Ok(pool)
    }

    /// Registers proxy/media video assets referenced in a `Project` so standalone `--project`
    /// and `--store-dir` sessions decode with true proxy dimensions instead of assuming sequence dims.
    pub fn register_project_assets(&self, project: &Project, media_root: Option<&Path>) {
        self.register_project_assets_with_roots(project, media_root, &[]);
    }

    pub fn register_project_assets_with_roots(
        &self,
        project: &Project,
        media_root: Option<&Path>,
        extra_roots: &[PathBuf],
    ) {
        let fps = project.timeline.sequence.fps;
        let seq_w = project.timeline.sequence.width;
        let seq_h = project.timeline.sequence.height;
        let video_assets: Vec<&MediaAsset> = project
            .assets
            .iter()
            .filter(|a| matches!(a.media_kind, MediaKind::Video | MediaKind::Image))
            .collect();
        let mut resolved_list: Vec<Option<ProxyFileSpec>> = (0..video_assets.len())
            .map(|_| None)
            .collect();
        if !video_assets.is_empty() {
            let workers = std::thread::available_parallelism()
                .map(|n| n.get())
                .unwrap_or(4)
                .clamp(1, 8)
                .min(video_assets.len());
            if workers <= 1 {
                for (idx, asset) in video_assets.iter().enumerate() {
                    resolved_list[idx] = resolve_video_spec_for_asset(
                        asset, media_root, extra_roots, seq_w, seq_h, fps,
                    );
                }
            } else {
                let next = std::sync::atomic::AtomicUsize::new(0);
                let results = std::sync::Mutex::new(&mut resolved_list);
                std::thread::scope(|scope| {
                    for _ in 0..workers {
                        scope.spawn(|| loop {
                            let idx = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                            if idx >= video_assets.len() {
                                break;
                            }
                            let spec = resolve_video_spec_for_asset(
                                video_assets[idx],
                                media_root,
                                extra_roots,
                                seq_w,
                                seq_h,
                                fps,
                            );
                            if let Ok(mut guard) = results.lock() {
                                guard[idx] = spec;
                            }
                        });
                    }
                });
            }
        }
        let Ok(mut specs) = self.specs.lock() else {
            return;
        };
        let Ok(mut s2p) = self.source_to_proxy.lock() else {
            return;
        };
        let Ok(mut errors) = self.registration_errors.lock() else {
            return;
        };
        for (asset, resolved) in video_assets.iter().zip(resolved_list.into_iter()) {
            match resolved {
                Some(spec) => {
                    specs.insert(asset.asset_id.clone(), spec);
                    s2p.insert(asset.asset_id.clone(), asset.asset_id.clone());
                    errors.remove(&asset.asset_id);
                }
                None => {
                    let existing_valid = specs
                        .get(&asset.asset_id)
                        .is_some_and(|spec| spec.path.is_file());
                    if existing_valid {
                        errors.remove(&asset.asset_id);
                    } else {
                        specs.remove(&asset.asset_id);
                        s2p.remove(&asset.asset_id);
                        let root_note = media_root
                            .map(|p| p.display().to_string())
                            .unwrap_or_else(|| "<none>".to_string());
                        errors.insert(
                            asset.asset_id.clone(),
                            format!(
                                "asset '{}' file not found: rel_path='{}' (media_root={})",
                                asset.asset_id, asset.rel_path, root_note
                            ),
                        );
                    }
                }
            }
        }
        let mut warm_paths: Vec<PathBuf> = specs
            .values()
            .filter(|spec| !spec.is_image && spec.path.is_file())
            .map(|spec| spec.path.clone())
            .collect();
        drop(specs);
        drop(s2p);
        drop(errors);
        self.close_pipes();
        self.clear_frame_cache();
        warm_paths.sort();
        warm_paths.dedup();
        #[cfg(target_os = "macos")]
        if !warm_paths.is_empty() {
            let workers = 4usize.min(warm_paths.len());
            for w in 0..workers {
                let chunk: Vec<PathBuf> = warm_paths
                    .iter()
                    .enumerate()
                    .filter(|(i, _)| i % workers == w)
                    .map(|(_, p)| p.clone())
                    .collect();
                std::thread::spawn(move || {
                    for path in chunk {
                        if let Some(c) = av_path_cstring(&path) {
                            unsafe {
                                let _ = montacut_av_warm(c.as_ptr());
                            }
                        }
                    }
                });
            }
        }
        let _ = warm_paths;
    }

    pub fn registration_error(&self, asset_id: &str) -> Option<String> {
        self.registration_errors
            .lock()
            .ok()
            .and_then(|errors| errors.get(asset_id).cloned())
    }

    pub fn spec_for(&self, asset_id: &str) -> Option<ProxyFileSpec> {
        let specs = self.specs.lock().ok()?;
        let target = self
            .source_to_proxy
            .lock()
            .ok()
            .and_then(|s2p| s2p.get(asset_id).cloned())
            .unwrap_or_else(|| asset_id.to_string());
        specs.get(&target).cloned()
    }

    pub fn set_scrub_cache_enabled(&self, enabled: bool) {
        self.default_use_cache.store(enabled, Ordering::Release);
        if !enabled && let Ok(mut lru) = self.lru.lock() {
            lru.clear();
        }
    }

    pub fn scrub_cache_enabled(&self) -> bool {
        self.default_use_cache.load(Ordering::Acquire)
    }

    pub fn cache_stats(&self) -> CacheLookupStats {
        let enabled = self.scrub_cache_enabled();
        if let Ok(lru) = self.lru.lock() {
            CacheLookupStats {
                hits: lru.hits,
                misses: lru.misses,
                gop_pipe_hits: lru.gop_pipe_hits,
                cache_enabled: enabled,
                entries: lru.map.len(),
                capacity: lru.capacity,
            }
        } else {
            CacheLookupStats {
                cache_enabled: enabled,
                capacity: DEFAULT_SCRUB_CACHE_CAPACITY,
                ..Default::default()
            }
        }
    }

    pub fn proxy_id_for_source(&self, source_asset_id: &str) -> Option<String> {
        if let Ok(specs) = self.specs.lock()
            && specs.contains_key(source_asset_id)
        {
            return Some(source_asset_id.to_string());
        }
        self.source_to_proxy
            .lock()
            .ok()
            .and_then(|s2p| s2p.get(source_asset_id).cloned())
    }

    pub fn get_spec(&self, proxy_asset_id: &str) -> Option<ProxyFileSpec> {
        self.specs
            .lock()
            .ok()
            .and_then(|specs| specs.get(proxy_asset_id).cloned())
    }

    pub fn close_pipes(&self) {
        if let Ok(mut pipes) = self.active_pipes.lock() {
            pipes.clear();
        }
        if let Ok(mut order) = self.active_pipe_order.lock() {
            order.clear();
        }
        if let Ok(mut pw) = self.prewarmed_pipes.lock() {
            pw.clear();
        }
    }

    pub fn clear_frame_cache(&self) {
        self.media_generation.fetch_add(1, Ordering::AcqRel);
        if let Ok(mut lru) = self.lru.lock() {
            lru.clear();
        }
        if let Ok(mut rgba_lru) = self.rgba_lru.lock() {
            rgba_lru.clear();
        }
    }

    pub fn current_media_generation(&self) -> u64 {
        self.media_generation.load(Ordering::Acquire)
    }

    fn store_cached_frame_if_current(
        &self,
        lru: &Mutex<LruFrameStore>,
        key: (String, i64),
        generation: u64,
        frame: DecodedRgbFrame,
        gop_hit: bool,
    ) -> bool {
        if self.current_media_generation() != generation {
            return false;
        }
        if let Ok(mut store) = lru.lock() {
            if gop_hit {
                store.gop_pipe_hits += 1;
            }
            store.insert(key, frame);
            true
        } else {
            false
        }
    }

    pub fn prewarm_clip_pipe(&self, proxy_asset_id: &str, frame_idx: i64) -> Result<(), String> {
        let Some(spec) = self.get_spec(proxy_asset_id) else {
            return Ok(());
        };
        let clamped = frame_idx.clamp(0, (spec.nb_frames - 1).max(0));
        let key = (proxy_asset_id.to_string(), clamped);
        if let Ok(pw) = self.prewarmed_pipes.lock()
            && pw.contains_key(&key)
        {
            return Ok(());
        }
        let mut pipe = ClipSequentialPipe::open(&spec, clamped)?;
        let _ = pipe.read_frame_at(clamped)?;
        let pipe = Arc::new(Mutex::new(pipe));
        if let Ok(mut pw) = self.prewarmed_pipes.lock() {
            if pw.len() >= 24
                && let Some(old_key) = pw.keys().next().cloned()
            {
                pw.remove(&old_key);
            }
            pw.insert(key, pipe);
        }
        Ok(())
    }

    pub fn decode_sequential(
        &self,
        proxy_asset_id: &str,
        frame_idx: i64,
    ) -> Result<(DecodedRgbFrame, f64), String> {
        let t0 = Instant::now();
        let spec = self
            .get_spec(proxy_asset_id)
            .ok_or_else(|| format!("unknown proxy asset {proxy_asset_id}"))?;
        let clamped = frame_idx.clamp(0, (spec.nb_frames - 1).max(0));

        // Clone the pipe handle and release the map lock before doing any blocking
        // ffmpeg I/O so playback control APIs (stop/play) never wait on decode.
        let existing = self
            .active_pipes
            .lock()
            .map_err(|_| "pipes mutex poisoned".to_string())?
            .get(proxy_asset_id)
            .cloned();
        let need_reopen = match existing.as_ref() {
            Some(pipe_arc) => {
                let p = pipe_arc
                    .lock()
                    .map_err(|_| "pipe mutex poisoned".to_string())?;
                let is_repeat = p.last_frame.as_ref().is_some_and(|(f, _)| *f == clamped);
                !is_repeat && (clamped < p.next_source_frame || (clamped - p.next_source_frame) > 8)
            }
            None => true,
        };
        let pipe_arc = if need_reopen {
            let promoted = if let Ok(mut pw) = self.prewarmed_pipes.lock() {
                pw.remove(&(proxy_asset_id.to_string(), clamped))
                    .or_else(|| {
                        let near_key = pw
                            .iter()
                            .find(|((pid, _), p)| {
                                pid == proxy_asset_id
                                    && p.lock()
                                        .map(|g| {
                                            clamped >= g.next_source_frame
                                                && (clamped - g.next_source_frame) <= 8
                                        })
                                        .unwrap_or(false)
                            })
                            .map(|(k, _)| k.clone());
                        near_key.and_then(|k| pw.remove(&k))
                    })
            } else {
                None
            };
            let new_pipe = match promoted {
                Some(p) => p,
                None => Arc::new(Mutex::new(ClipSequentialPipe::open(&spec, clamped)?)),
            };
            let evicted = {
                let mut pipes = self
                    .active_pipes
                    .lock()
                    .map_err(|_| "pipes mutex poisoned".to_string())?;
                let mut order = self
                    .active_pipe_order
                    .lock()
                    .map_err(|_| "pipe order mutex poisoned".to_string())?;
                const MAX_ACTIVE_SEQUENTIAL_PIPES: usize = 16;
                order.retain(|k| k != proxy_asset_id);
                order.push_back(proxy_asset_id.to_string());
                let mut evicted = Vec::new();
                while pipes.len() >= MAX_ACTIVE_SEQUENTIAL_PIPES
                    && !pipes.contains_key(proxy_asset_id)
                {
                    let Some(old_key) = order.pop_front() else {
                        break;
                    };
                    if old_key != proxy_asset_id
                        && let Some(old_pipe) = pipes.remove(&old_key)
                    {
                        evicted.push(old_pipe);
                    }
                }
                pipes.insert(proxy_asset_id.to_string(), Arc::clone(&new_pipe));
                evicted
            };
            if !evicted.is_empty() {
                std::thread::spawn(move || drop(evicted));
            }
            new_pipe
        } else {
            existing.ok_or_else(|| "missing pipe".to_string())?
        };
        let mut pipe = pipe_arc
            .lock()
            .map_err(|_| "pipe mutex poisoned".to_string())?;
        let frame = match pipe.read_frame_at(clamped) {
            Ok(f) => f,
            Err(_) => {
                let mut reopened = ClipSequentialPipe::open(&spec, clamped)?;
                let f = reopened.read_frame_at(clamped)?;
                *pipe = reopened;
                f
            }
        };
        Ok((frame, t0.elapsed().as_secs_f64() * 1000.0))
    }

    /// Scrub / random seek decode with bounded 256-frame LRU + adjacent forward GOP pipe reuse.
    /// Pass `cache_override = Some(false)` or run host with `--no-scrub-cache` for uncached baseline.
    pub fn decode_scrub(
        &self,
        proxy_asset_id: &str,
        frame_idx: i64,
        cache_override: Option<bool>,
    ) -> Result<(DecodedRgbFrame, f64, bool), String> {
        let t0 = Instant::now();
        let generation = self.current_media_generation();
        let spec = self
            .get_spec(proxy_asset_id)
            .ok_or_else(|| format!("unknown proxy asset {proxy_asset_id}"))?;
        let clamped = frame_idx.clamp(0, (spec.nb_frames - 1).max(0));
        let key = decoder_frame_cache_key(proxy_asset_id, clamped, generation);
        let use_cache = cache_override.unwrap_or_else(|| self.scrub_cache_enabled());

        if use_cache
            && let Ok(mut lru) = self.lru.lock()
            && let Some(hit) = lru.get_and_promote(&key)
        {
            return Ok((hit, t0.elapsed().as_secs_f64() * 1000.0, true));
        }

        // Adjacent forward GOP window reuse via existing active pipe when cache is enabled.
        // Lock only the pipe handle during the blocking read, not the active_pipes map.
        if use_cache {
            let pipe_arc = self
                .active_pipes
                .lock()
                .ok()
                .and_then(|pipes| pipes.get(proxy_asset_id).cloned());
            if let Some(pipe_arc) = pipe_arc
                && let Ok(mut pipe) = pipe_arc.lock()
                && clamped >= pipe.next_source_frame
                && (clamped - pipe.next_source_frame) <= ADJACENT_GOP_WINDOW_FRAMES
                && let Ok(f) = pipe.read_frame_at(clamped)
            {
                self.store_cached_frame_if_current(
                    &self.lru,
                    key,
                    generation,
                    f.clone(),
                    true,
                );
                return Ok((f, t0.elapsed().as_secs_f64() * 1000.0, false));
            }
        }

        let seek_sec = frames_to_seconds(clamped, spec.fps);
        #[cfg(target_os = "macos")]
        if let Some(path_c) = av_path_cstring(&spec.path) {
            let w = spec.width.max(2);
            let h = spec.height.max(2);
            let expected = (w * h * 3) as usize;
            let mut buf = vec![0u8; expected];
            let rc = unsafe {
                montacut_av_extract_rgb(
                    path_c.as_ptr(),
                    seek_sec,
                    w,
                    h,
                    buf.as_mut_ptr(),
                    buf.len(),
                )
            };
            if rc == 0 {
                let frame = DecodedRgbFrame {
                    width: w,
                    height: h,
                    data: Arc::new(buf),
                };
                if use_cache {
                    self.store_cached_frame_if_current(
                        &self.lru,
                        key,
                        generation,
                        frame.clone(),
                        false,
                    );
                }
                return Ok((frame, t0.elapsed().as_secs_f64() * 1000.0, false));
            }
        }
        let mut ffmpeg_cmd = Command::new(resolve_tool_bin("ffmpeg"));
        ffmpeg_cmd.arg("-v").arg("error");
        // Still images (and frame 0) fail on some ffmpeg builds when `-ss 0` is
        // placed before `-i` (0-byte stdout). Only seek when actually seeking.
        if seek_sec > 0.0 {
            ffmpeg_cmd.arg("-ss").arg(format!("{seek_sec:.6}"));
        }
        let out = ffmpeg_cmd
            .arg("-i")
            .arg(&spec.path)
            .arg("-frames:v")
            .arg("1")
            .arg("-vf")
            .arg(format!(
                "scale={}:{}:flags=bilinear",
                spec.width.max(2),
                spec.height.max(2)
            ))
            .arg("-f")
            .arg("rawvideo")
            .arg("-pix_fmt")
            .arg("rgb24")
            .arg("-")
            .output()
            .map_err(|e| format!("ffmpeg seek {}: {e}", spec.path.display()))?;
        let expected = (spec.width * spec.height * 3) as usize;
        if !out.status.success() || out.stdout.len() != expected {
            return Err(format!(
                "ffmpeg seek failed {} ({}) @ {}f: got {} bytes (expected {}), err={}",
                proxy_asset_id,
                spec.path.display(),
                clamped,
                out.stdout.len(),
                expected,
                String::from_utf8_lossy(&out.stderr)
            ));
        }
        let frame = DecodedRgbFrame {
            width: spec.width,
            height: spec.height,
            data: Arc::new(out.stdout),
        };
        if use_cache {
            self.store_cached_frame_if_current(&self.lru, key, generation, frame.clone(), false);
        }
        Ok((frame, t0.elapsed().as_secs_f64() * 1000.0, false))
    }

    /// Decode a frame as RGBA (alpha preserved) for transparent overlay clips
    /// such as generated visualizer WebM files. Uses ffmpeg so VP9 alpha is kept.
    pub fn decode_rgba_scrub(
        &self,
        proxy_asset_id: &str,
        frame_idx: i64,
    ) -> Result<(DecodedRgbFrame, f64, bool), String> {
        let t0 = Instant::now();
        let generation = self.current_media_generation();
        let spec = self
            .get_spec(proxy_asset_id)
            .ok_or_else(|| format!("unknown proxy asset {proxy_asset_id}"))?;
        let clamped = frame_idx.clamp(0, (spec.nb_frames - 1).max(0));
        let key = decoder_frame_cache_key(&format!("rgba:{proxy_asset_id}"), clamped, generation);
        if let Ok(mut lru) = self.rgba_lru.lock()
            && let Some(hit) = lru.get_and_promote(&key)
        {
            return Ok((hit, t0.elapsed().as_secs_f64() * 1000.0, true));
        }
        let seek_sec = frames_to_seconds(clamped, spec.fps);
        let w = spec.width.max(2);
        let h = spec.height.max(2);
        let mut cmd = Command::new(resolve_tool_bin("ffmpeg"));
        cmd.arg("-v").arg("error");
        if spec
            .path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("webm"))
        {
            // The native VP9 decoder drops WebM alpha; libvpx-vp9 keeps it.
            cmd.arg("-c:v").arg("libvpx-vp9");
        }
        let out = cmd
            .arg("-ss")
            .arg(format!("{seek_sec:.6}"))
            .arg("-i")
            .arg(&spec.path)
            .arg("-frames:v")
            .arg("1")
            .arg("-vf")
            .arg(format!("scale={w}:{h}:flags=bilinear,format=rgba"))
            .arg("-f")
            .arg("rawvideo")
            .arg("-pix_fmt")
            .arg("rgba")
            .arg("-")
            .output()
            .map_err(|e| format!("ffmpeg rgba seek {}: {e}", spec.path.display()))?;
        let expected = (w * h * 4) as usize;
        if !out.status.success() || out.stdout.len() != expected {
            return Err(format!(
                "ffmpeg rgba seek failed {} @ {}f: got {} bytes (expected {}), err={}",
                spec.path.display(),
                clamped,
                out.stdout.len(),
                expected,
                String::from_utf8_lossy(&out.stderr)
            ));
        }
        let frame = DecodedRgbFrame {
            width: w,
            height: h,
            data: Arc::new(out.stdout),
        };
        self.store_cached_frame_if_current(&self.rgba_lru, key, generation, frame.clone(), false);
        Ok((frame, t0.elapsed().as_secs_f64() * 1000.0, false))
    }
}

/// Active video/image clips across every combined (non-subtitle) track,
/// ordered from the topmost timeline track (lowest `order`) downward.
fn active_visual_clips<'a>(
    project: &'a Project,
    timeline_frame: i64,
) -> Vec<&'a montacut_ir::model::Clip> {
    let any_solo = project.timeline.any_solo();
    let mut rows: Vec<(&montacut_ir::model::Clip, u32, u8)> = project
        .timeline
        .clips
        .iter()
        .filter_map(|c| {
            let track = project.timeline.tracks.iter().find(|t| t.track_id == c.track_id)?;
            if !c.enabled
                || track.kind == TrackKind::Subtitle
                || !track.is_output_active(any_solo)
            {
                return None;
            }
            let asset = project.assets.iter().find(|a| a.asset_id == c.asset_id)?;
            if !matches!(asset.media_kind, MediaKind::Video | MediaKind::Image) {
                return None;
            }
            // A detached audio clip references the video asset but lives on an
            // audio track; it must not be drawn as a second visual clip.
            if asset.media_kind == MediaKind::Video
                && is_audio_kind(track.kind)
                && c.audio_link.linked_audio_clip_id.is_some()
            {
                return None;
            }
            let dur = c.tl_range.duration().ok()?.num;
            if timeline_frame < c.tl_range.start.num
                || timeline_frame >= c.tl_range.start.num + dur
            {
                return None;
            }
            let kind_priority = match track.kind {
                TrackKind::VideoPrimary => 0,
                TrackKind::VideoOverlay => 1,
                _ => 2,
            };
            Some((c, track.order, kind_priority))
        })
        .collect();
    rows.sort_by(|a, b| {
        a.1.cmp(&b.1)
            .then(a.2.cmp(&b.2))
            .then(a.0.tl_range.start.num.cmp(&b.0.tl_range.start.num))
            .then(a.0.clip_id.cmp(&b.0.clip_id))
    });
    rows.into_iter().map(|(c, _, _)| c).collect()
}

/// True for generated transparent visualizer clips on overlay tracks.
fn is_alpha_overlay_clip(project: &Project, clip: &montacut_ir::model::Clip) -> bool {
    let Some(track) = project.timeline.tracks.iter().find(|t| t.track_id == clip.track_id) else {
        return false;
    };
    if track.kind != TrackKind::VideoOverlay {
        return false;
    }
    let Some(asset) = project.assets.iter().find(|a| a.asset_id == clip.asset_id) else {
        return false;
    };
    crate::visualizer_host::is_alpha_overlay_asset(asset)
}

/// The single topmost active visual clip shown full-screen in preview.
/// Lower overlapping tracks are neither decoded nor composited. Transparent
/// visualizer overlay clips are excluded here and alpha-blended afterwards.
fn active_visual_clip<'a>(
    project: &'a Project,
    timeline_frame: i64,
) -> Option<&'a montacut_ir::model::Clip> {
    active_visual_clips(project, timeline_frame)
        .into_iter()
        .find(|c| !is_alpha_overlay_clip(project, c))
}

fn blit_rgba_overlay(dst: &mut RgbaImage, src: &DecodedRgbFrame, opacity_micro: i64) {
    if src.width == 0 || src.height == 0 || dst.width == 0 || dst.height == 0 {
        return;
    }
    let opacity = (opacity_micro.clamp(0, 1_000_000) as f64) / 1_000_000.0;
    if opacity <= 0.0 {
        return;
    }
    for dy in 0..dst.height {
        let sy = ((dy as u64 * src.height as u64) / dst.height as u64) as usize;
        let sy = sy.min(src.height as usize - 1);
        for dx in 0..dst.width {
            let sx = ((dx as u64 * src.width as u64) / dst.width as u64) as usize;
            let sx = sx.min(src.width as usize - 1);
            let si = (sy * src.width as usize + sx) * 4;
            let sa = (src.data[si + 3] as f64 / 255.0) * opacity;
            if sa <= 0.0 {
                continue;
            }
            let di = (dy as usize * dst.width as usize + dx as usize) * 4;
            let da = dst.data[di + 3] as f64 / 255.0;
            let out_a = sa + da * (1.0 - sa);
            if out_a <= 0.0 {
                continue;
            }
            for c in 0..3 {
                let v = (src.data[si + c] as f64 * sa + dst.data[di + c] as f64 * da * (1.0 - sa)) / out_a;
                dst.data[di + c] = v.round().clamp(0.0, 255.0) as u8;
            }
            dst.data[di + 3] = (out_a * 255.0).round().clamp(0.0, 255.0) as u8;
        }
    }
}

fn select_video_tracks(project: &Project) -> (Option<String>, Option<String>) {
    let tracks = &project.timeline.tracks;
    let primary = tracks
        .iter()
        .find(|t| t.kind == TrackKind::VideoPrimary)
        .or_else(|| {
            tracks
                .iter()
                .find(|t| t.track_id == "trk_v1" || t.track_id.ends_with("v1"))
        })
        .or_else(|| {
            tracks
                .iter()
                .find(|t| matches!(t.kind, TrackKind::VideoPrimary | TrackKind::VideoOverlay))
        })
        .map(|t| t.track_id.clone());
    let overlay = tracks
        .iter()
        .find(|t| {
            t.kind == TrackKind::VideoOverlay && Some(&t.track_id) != primary.as_ref()
        })
        .or_else(|| {
            tracks.iter().find(|t| {
                (t.track_id == "trk_v2" || t.track_id.ends_with("v2"))
                    && Some(&t.track_id) != primary.as_ref()
            })
        })
        .map(|t| t.track_id.clone());
    (primary, overlay)
}

fn active_clip_on_track<'a>(
    project: &'a Project,
    timeline_frame: i64,
    track_id: Option<&str>,
) -> Option<&'a montacut_ir::model::Clip> {
    let track_id = track_id?;
    project.timeline.clips.iter().find(|c| {
        c.enabled
            && c.track_id == track_id
            && timeline_frame >= c.tl_range.start.num
            && timeline_frame
                < c.tl_range.start.num + c.tl_range.duration().map(|d| d.num).unwrap_or(0)
    })
}

fn source_frame_for_clip(
    clip: &montacut_ir::model::Clip,
    timeline_frame: i64,
    seq_fps: Fps,
    source_fps: Fps,
) -> i64 {
    let dt = timeline_frame - clip.tl_range.start.num;
    let src_start = &clip.src_range.start;
    if src_start.timebase == 0 || src_start.rate_den == 0 {
        return src_start.num + dt;
    }
    let start_secs =
        (src_start.num as f64) * (src_start.rate_den as f64) / (src_start.timebase as f64);
    let seq_f = (seq_fps.num.max(1) as f64) / (seq_fps.den.max(1) as f64);
    let src_f = (source_fps.num.max(1) as f64) / (source_fps.den.max(1) as f64);
    let secs = start_secs + (dt as f64 / seq_f);
    (secs * src_f + 1e-6).floor() as i64
}

pub struct CompositorContext {
    pub subtitle_tile: Option<RgbaImage>,
    pub subtitle_cache: Arc<SubtitleRasterCache>,
    pub decoders: Arc<ProxyDecoderPool>,
    /// Active PT01 title plate layer (shared with the host sidecar). None keeps
    /// legacy preview frames byte-identical.
    pub title_plate_layer: Arc<Mutex<Option<montacut_media::title_plate::TitlePlatePlate>>>,
    /// Media/project root used to resolve legacy unlocked relative LUT paths.
    pub lut_root: Arc<Mutex<Option<PathBuf>>>,
}

#[derive(Debug, Clone, Copy)]
pub struct PreviewRenderFlags<'a> {
    pub sequential: bool,
    pub cache_override: Option<bool>,
    pub show_safe_area: bool,
    pub show_timecode: bool,
    pub show_subtitles: bool,
    pub active_branch_badge: Option<&'a str>,
    /// 미리보기 전/후 비교 분할의 "적용 전" 렌더용. 켜지면 클립 효과 스택을
    /// 건너뛴다(원본 프레임). 미리보기 비교 전용이며 MP4 출력과 무관하다.
    pub effects_bypass: bool,
    /// PT01 타이틀 레이어 합성 포함 여부. UI가 저장된 활성 레이어 대신 실시간
    /// 편집 오버레이를 직접 합성할 때 false로 요청한다. 기본 true.
    pub include_title_plate: bool,
}

impl Default for PreviewRenderFlags<'_> {
    fn default() -> Self {
        Self {
            sequential: false,
            cache_override: None,
            show_safe_area: true,
            show_timecode: true,
            show_subtitles: true,
            active_branch_badge: None,
            effects_bypass: false,
            include_title_plate: true,
        }
    }
}

impl CompositorContext {
    pub fn empty(enable_scrub_cache: bool) -> Self {
        Self {
            subtitle_tile: None,
            subtitle_cache: Arc::new(SubtitleRasterCache::new()),
            decoders: Arc::new(ProxyDecoderPool::empty(enable_scrub_cache)),
            title_plate_layer: Arc::new(Mutex::new(None)),
            lut_root: Arc::new(Mutex::new(None)),
        }
    }

    pub fn from_decoders(decoders: Arc<ProxyDecoderPool>) -> Self {
        Self {
            subtitle_tile: None,
            subtitle_cache: Arc::new(SubtitleRasterCache::new()),
            decoders,
            title_plate_layer: Arc::new(Mutex::new(None)),
            lut_root: Arc::new(Mutex::new(None)),
        }
    }

    pub fn load(
        u06_inputs_dir: &Path,
        manifest: &PlaybackManifest,
        enable_scrub_cache: bool,
    ) -> Result<Self, String> {
        let sub_path = u06_inputs_dir.join("subtitle_tile.png");
        let subtitle_tile = if sub_path.exists() {
            RgbaImage::from_png(&sub_path).ok()
        } else {
            None
        };
        let decoders = Arc::new(ProxyDecoderPool::from_manifest(
            u06_inputs_dir,
            manifest,
            enable_scrub_cache,
        )?);
        Ok(Self {
            subtitle_tile,
            subtitle_cache: Arc::new(SubtitleRasterCache::new()),
            decoders,
            title_plate_layer: Arc::new(Mutex::new(None)),
            lut_root: Arc::new(Mutex::new(None)),
        })
    }

    fn decode_visual_clip_frame(
        &self,
        clip: &montacut_ir::model::Clip,
        timeline_frame: i64,
        fps: Fps,
        flags: PreviewRenderFlags<'_>,
    ) -> Result<(DecodedRgbFrame, f64, bool), String> {
        let proxy_id = self
            .decoders
            .proxy_id_for_source(&clip.asset_id)
            .ok_or_else(|| {
                self.decoders
                    .registration_error(&clip.asset_id)
                    .unwrap_or_else(|| {
                        format!(
                            "asset '{}' is not registered for playback (no decodable video file)",
                            clip.asset_id
                        )
                    })
            })?;
        let source_fps = self
            .decoders
            .get_spec(&proxy_id)
            .map(|spec| spec.fps)
            .unwrap_or(fps);
        let src_frame = source_frame_for_clip(clip, timeline_frame, fps, source_fps);
        let effective_frame = if self
            .decoders
            .get_spec(&proxy_id)
            .is_some_and(|spec| spec.is_image)
        {
            0
        } else {
            src_frame
        };
        let (mut f, decode_ms, cache_hit) = if flags.sequential {
            let (f, ms) = self.decoders.decode_sequential(&proxy_id, effective_frame)?;
            (f, ms, false)
        } else {
            self.decoders
                .decode_scrub(&proxy_id, effective_frame, flags.cache_override)?
        };
        if !flags.effects_bypass && clip.effects.iter().any(|l| {
            l.enabled && !l.bypass && l.kind == montacut_ir::model::EffectKind::Video
        }) {
            let clip_start_frame = clip
                .tl_range
                .start
                .frame_index_rounded(fps.num, fps.den)
                .unwrap_or(clip.tl_range.start.num);
            let clip_end_frame = clip
                .tl_range
                .end
                .frame_index_rounded(fps.num, fps.den)
                .unwrap_or(clip.tl_range.end.num);
            let total_clip_frames = (clip_end_frame - clip_start_frame).max(0) as usize;
            let local_frame = timeline_frame - clip_start_frame;
            let fps_f = fps.num as f64 / fps.den.max(1) as f64;
            let mut data = (*f.data).clone();
            let lut_root = self.lut_root.lock().ok().and_then(|g| g.clone());
            apply_preview_video_effect_stack(
                &mut data,
                &clip.effects,
                local_frame,
                total_clip_frames,
                fps_f,
                f.width,
                f.height,
                lut_root.as_deref(),
            )?;
            f.data = Arc::new(data);
        }
        Ok((f, decode_ms, cache_hit))
    }

    /// Alpha-blends generated transparent visualizer overlay clips (WebM with
    /// alpha on video_overlay tracks) over an already composited frame.
    fn apply_alpha_overlays(
        &self,
        project: &Project,
        timeline_frame: i64,
        fps: Fps,
        img: &mut RgbaImage,
    ) -> (f64, bool) {
        let mut clips: Vec<&montacut_ir::model::Clip> = active_visual_clips(project, timeline_frame)
            .into_iter()
            .filter(|c| is_alpha_overlay_clip(project, c))
            .collect();
        if clips.is_empty() {
            return (0.0, true);
        }
        // Draw bottom-most (highest order) first so the top-most ends on top.
        clips.reverse();
        let mut total_ms = 0.0;
        let mut all_hit = true;
        for clip in clips {
            let Some(proxy_id) = self.decoders.proxy_id_for_source(&clip.asset_id) else {
                continue;
            };
            let Some(spec) = self.decoders.get_spec(&proxy_id) else {
                continue;
            };
            let src_frame = if spec.is_image {
                0
            } else {
                source_frame_for_clip(clip, timeline_frame, fps, spec.fps)
            };
            match self.decoders.decode_rgba_scrub(&proxy_id, src_frame) {
                Ok((frame, ms, hit)) => {
                    blit_rgba_overlay(img, &frame, clip.transform.opacity_micro);
                    total_ms += ms;
                    all_hit = all_hit && hit;
                }
                Err(e) => {
                    if std::env::var_os("MONTACUT_TRACE_VISUALIZER").is_some() {
                        eprintln!(
                            "[visualizer-overlay] decode failed clip={} asset={} frame={} spec={}x{} fps={}/{} path={}: {e}",
                            clip.clip_id, clip.asset_id, src_frame, spec.width, spec.height,
                            spec.fps.num, spec.fps.den, spec.path.display()
                        );
                    }
                }
            }
        }
        (total_ms, all_hit)
    }

    /// PT01 title plate overlay: calls the same `render_title_plate_frame_rgba()`
    /// used by the FFmpeg output path and alpha-blends the shared RGBA overlay.
    fn apply_title_plate(
        &self,
        timeline_frame: i64,
        fps: Fps,
        canvas: crate::CanvasSpec,
        img: &mut RgbaImage,
    ) -> Result<(), String> {
        let plate = self
            .title_plate_layer
            .lock()
            .ok()
            .and_then(|g| g.clone());
        let Some(plate) = plate else {
            return Ok(());
        };
        if !plate.enabled {
            return Ok(());
        }
        let frame = montacut_media::title_plate::render_title_plate_frame_rgba(
            &plate,
            timeline_frame,
            canvas.width,
            canvas.height,
            fps,
        )?;
        if !frame.active || frame.alpha == 0 {
            return Ok(());
        }
        let tile = RgbaImage {
            width: frame.width,
            height: frame.height,
            data: frame.rgba,
        };
        img.blit_rgba_over(&tile, 0, 0);
        Ok(())
    }

    /// Resolves the topmost active visual clip at `timeline_frame`, decodes it,
    /// and composites it full-screen. Lower overlapping tracks are skipped (no PIP)
    /// unless an active overlap-mode video crossfade blends the pair.
    pub fn render_timeline_frame(
        &self,
        project: &Project,
        timeline_frame: i64,
        flags: PreviewRenderFlags<'_>,
    ) -> Result<(RgbaImage, f64, bool), String> {
        let canvas = project_canvas(project);
        let fps = project.timeline.sequence.fps;
        let active_sub = project.timeline.subtitles.iter().find(|s| {
            timeline_frame >= s.tl_range.start.num
                && timeline_frame
                    < s.tl_range.start.num + s.tl_range.duration().map(|d| d.num).unwrap_or(0)
        });
        let dynamic_tile = if flags.show_subtitles && self.subtitle_tile.is_none() {
            match active_sub.filter(|s| !s.text.trim().is_empty()) {
                Some(s) => Some(self.subtitle_cache.get_or_rasterize_styled(
                    &s.text,
                    canvas.width,
                    canvas.height,
                    s.style.as_ref(),
                )?),
                None => None,
            }
        } else {
            None
        };
        let tc = format_timecode(timeline_frame, fps);

        // Overlap-mode video cross dissolve: blend outgoing/incoming clip canvases
        // with the exact same linear weights the MP4 alpha-fade overlay uses.
        let overlap_transitions = collect_overlap_transitions(project);
        if let Some(tr) = overlap_transitions.iter().find(|t| {
            t.kind == montacut_ir::model::EffectKind::Video
                && timeline_frame >= t.start_frame
                && timeline_frame < t.end_frame
        }) {
            let outgoing = project
                .timeline
                .clips
                .iter()
                .find(|c| c.clip_id == tr.outgoing_clip_id && c.enabled);
            let incoming = project
                .timeline
                .clips
                .iter()
                .find(|c| c.clip_id == tr.incoming_clip_id && c.enabled);
            if let (Some(out_clip), Some(in_clip)) = (outgoing, incoming) {
                let (out_f, out_ms, out_hit) =
                    self.decode_visual_clip_frame(out_clip, timeline_frame, fps, flags)?;
                let (in_f, in_ms, in_hit) =
                    self.decode_visual_clip_frame(in_clip, timeline_frame, fps, flags)?;
                let base_opts = OverlayOptions {
                    canvas,
                    timecode: &tc,
                    show_safe_area: flags.show_safe_area,
                    show_timecode: flags.show_timecode,
                    show_subtitles: flags.show_subtitles,
                    active_subtitle_text: active_sub.map(|s| s.text.as_str()),
                    active_branch_badge: flags.active_branch_badge,
                    subtitle_tile: self.subtitle_tile.as_ref().or(dynamic_tile.as_deref()),
                    v1_transform: None,
                    background_rgb: Some([0, 0, 0]),
                };
                let out_opts = OverlayOptions {
                    v1_transform: Some(&out_clip.transform),
                    ..base_opts
                };
                let in_opts = OverlayOptions {
                    v1_transform: Some(&in_clip.transform),
                    ..base_opts
                };
                let out_img = render_clip_canvas(&out_f.data, out_f.width, out_f.height, &out_opts);
                let in_img = render_clip_canvas(&in_f.data, in_f.width, in_f.height, &in_opts);
                let progress = ((timeline_frame - tr.start_frame) as f64
                    / tr.duration_frames.max(1) as f64)
                    .clamp(0.0, 1.0);
                let mut img = blend_rgba_frames(&out_img, &in_img, progress);
                let (ov_ms, ov_hit) = self.apply_alpha_overlays(project, timeline_frame, fps, &mut img);
                draw_canvas_overlays(&mut img, &base_opts);
                if flags.include_title_plate {
                    self.apply_title_plate(timeline_frame, fps, canvas, &mut img)?;
                }
                return Ok((img, out_ms + in_ms + ov_ms, out_hit && in_hit && ov_hit));
            }
        }

        let top_clip = active_visual_clip(project, timeline_frame);
        let (decode_ms, cache_hit, v1_frame) = match top_clip {
            Some(clip) => {
                let (f, ms, hit) =
                    self.decode_visual_clip_frame(clip, timeline_frame, fps, flags)?;
                (ms, hit, Some(f))
            }
            None => (0.0, false, None),
        };

        let opts = OverlayOptions {
            canvas,
            timecode: &tc,
            show_safe_area: flags.show_safe_area,
            show_timecode: flags.show_timecode,
            show_subtitles: flags.show_subtitles,
            active_subtitle_text: active_sub.map(|s| s.text.as_str()),
            active_branch_badge: flags.active_branch_badge,
            subtitle_tile: self.subtitle_tile.as_ref().or(dynamic_tile.as_deref()),
            v1_transform: top_clip.map(|c| &c.transform),
            background_rgb: if v1_frame.is_none() {
                Some([0, 0, 0])
            } else {
                None
            },
        };

        let mut img = if let Some(ref f1) = v1_frame {
            composite_canvas_frame(&f1.data, f1.width, f1.height, None, &opts)
        } else {
            let empty_rgb = [0u8, 0, 0];
            composite_canvas_frame(&empty_rgb, 1, 1, None, &opts)
        };
        let (ov_ms, ov_hit) = self.apply_alpha_overlays(project, timeline_frame, fps, &mut img);
        if flags.include_title_plate {
            self.apply_title_plate(timeline_frame, fps, canvas, &mut img)?;
        }

        Ok((img, decode_ms + ov_ms, cache_hit && ov_hit))
    }

    /// Resolves the decoder proxy id and source frame that would be decoded for
    /// `timeline_frame` on the primary video track. Used to prewarm the next
    /// clip's sequential pipe during playback so cut boundaries do not stall.
    pub fn timeline_frame_decode_target(
        &self,
        project: &Project,
        timeline_frame: i64,
    ) -> Option<(String, i64)> {
        self.timeline_frame_decode_targets(project, timeline_frame)
            .into_iter()
            .next()
    }

    /// The topmost active visual clip's decode target, used to prewarm the next
    /// cut pipe. Lower overlapping tracks are not prewarmed or decoded.
    pub fn timeline_frame_decode_targets(
        &self,
        project: &Project,
        timeline_frame: i64,
    ) -> Vec<(String, i64)> {
        let fps = project.timeline.sequence.fps;
        let mut clips: Vec<&montacut_ir::model::Clip> = Vec::new();
        let transitions = collect_overlap_transitions(project);
        if let Some(tr) = transitions.iter().find(|t| {
            t.kind == montacut_ir::model::EffectKind::Video
                && timeline_frame >= t.start_frame
                && timeline_frame < t.end_frame
        }) {
            for id in [&tr.outgoing_clip_id, &tr.incoming_clip_id] {
                if let Some(c) = project
                    .timeline
                    .clips
                    .iter()
                    .find(|c| &c.clip_id == id && c.enabled)
                {
                    clips.push(c);
                }
            }
        }
        if clips.is_empty() {
            if let Some(clip) = active_visual_clip(project, timeline_frame) {
                clips.push(clip);
            }
        }
        clips
            .into_iter()
            .filter_map(|clip| {
                let proxy_id = self.decoders.proxy_id_for_source(&clip.asset_id)?;
                let source_fps = self
                    .decoders
                    .get_spec(&proxy_id)
                    .map(|spec| spec.fps)
                    .unwrap_or(fps);
                let src_frame = source_frame_for_clip(clip, timeline_frame, fps, source_fps);
                Some((proxy_id, src_frame))
            })
            .collect()
    }
}

pub fn load_wav_pcm_f32_stereo(wav_path: &Path) -> Result<(u32, Vec<f32>), String> {
    let f = File::open(wav_path).map_err(|e| format!("open wav {}: {e}", wav_path.display()))?;
    let mut r = BufReader::new(f);
    let mut all = Vec::new();
    r.read_to_end(&mut all)
        .map_err(|e| format!("read wav {}: {e}", wav_path.display()))?;
    if all.len() < 44 || &all[0..4] != b"RIFF" || &all[8..12] != b"WAVE" {
        return Err("invalid WAV header".to_string());
    }
    let mut pos = 12usize;
    let mut sample_rate = 48000u32;
    let mut channels = 2u16;
    let mut bits_per_sample = 16u16;
    let mut audio_format = 1u16;
    let mut data_slice: Option<&[u8]> = None;

    while pos + 8 <= all.len() {
        let id = &all[pos..pos + 4];
        let size =
            u32::from_le_bytes([all[pos + 4], all[pos + 5], all[pos + 6], all[pos + 7]]) as usize;
        pos += 8;
        if pos + size > all.len() {
            break;
        }
        if id == b"fmt " && size >= 16 {
            audio_format = u16::from_le_bytes([all[pos], all[pos + 1]]);
            channels = u16::from_le_bytes([all[pos + 2], all[pos + 3]]);
            sample_rate =
                u32::from_le_bytes([all[pos + 4], all[pos + 5], all[pos + 6], all[pos + 7]]);
            bits_per_sample = u16::from_le_bytes([all[pos + 14], all[pos + 15]]);
            if audio_format == 0xFFFE && size >= 40 {
                // WAVE_FORMAT_EXTENSIBLE: read the subformat GUID's first two bytes.
                let sub = &all[pos + 24..pos + 40];
                audio_format = u16::from_le_bytes([sub[0], sub[1]]);
            }
        } else if id == b"data" {
            data_slice = Some(&all[pos..pos + size]);
            break;
        }
        pos += size + (size & 1);
    }

    let raw = data_slice.ok_or_else(|| "missing WAV data chunk".to_string())?;
    let is_float = audio_format == 3;
    let supported = match audio_format {
        1 => matches!(bits_per_sample, 16 | 24 | 32),
        3 => bits_per_sample == 32,
        _ => false,
    };
    if !supported || !matches!(channels, 1 | 2) {
        return Err(format!(
            "unexpected WAV format fmt={audio_format} channels={channels} bits={bits_per_sample}"
        ));
    }
    let bytes_per_sample = (bits_per_sample / 8) as usize;
    let frame_bytes = bytes_per_sample * channels as usize;
    if frame_bytes == 0 || raw.len() < frame_bytes {
        return Err(format!(
            "unexpected WAV format fmt={audio_format} channels={channels} bits={bits_per_sample}"
        ));
    }
    let frames = raw.len() / frame_bytes;
    let mut out = Vec::with_capacity(frames * 2);
    for frame in raw.chunks_exact(frame_bytes) {
        let mut left = 0.0_f32;
        let mut right = 0.0_f32;
        for ch_idx in 0..channels as usize {
            let off = ch_idx * bytes_per_sample;
            let sample = if is_float {
                f32::from_le_bytes([
                    frame[off],
                    frame[off + 1],
                    frame[off + 2],
                    frame[off + 3],
                ])
            } else if bits_per_sample == 16 {
                let s = i16::from_le_bytes([frame[off], frame[off + 1]]);
                (s as f32) / 32768.0
            } else if bits_per_sample == 24 {
                let v = (frame[off] as i32)
                    | ((frame[off + 1] as i32) << 8)
                    | ((frame[off + 2] as i32) << 16);
                let s = if v & 0x80_0000 != 0 { v - 0x100_0000 } else { v };
                (s as f32) / 8_388_608.0
            } else {
                let s = i32::from_le_bytes([
                    frame[off],
                    frame[off + 1],
                    frame[off + 2],
                    frame[off + 3],
                ]);
                (s as f32) / 2_147_483_648.0
            };
            if ch_idx == 0 {
                left = sample;
                right = sample;
            } else {
                right = sample;
            }
        }
        out.push(left);
        out.push(right);
    }
    Ok((sample_rate, out))
}

fn resolve_path_under_roots(rel: &str, media_root: Option<&Path>, extra_roots: &[PathBuf]) -> Option<PathBuf> {
    if rel.trim().is_empty() {
        return None;
    }
    let direct = PathBuf::from(rel);
    if direct.exists() {
        return Some(direct);
    }
    if let Some(root) = media_root {
        let p = root.join(rel);
        if p.exists() {
            return Some(p);
        }
    }
    for root in extra_roots {
        let p = root.join(rel);
        if p.exists() {
            return Some(p);
        }
        let in_proxies = root.join("proxies").join(rel);
        if in_proxies.exists() {
            return Some(in_proxies);
        }
    }
    None
}

fn load_proxy_sidecar_and_video(
    sidecar_path: &Path,
    asset_id: &str,
    media_root: Option<&Path>,
    extra_roots: &[PathBuf],
) -> Option<ProxyFileSpec> {
    let bytes = std::fs::read(sidecar_path).ok()?;
    let sidecar: ProxyMapSidecar = serde_json::from_slice(&bytes).ok()?;
    if sidecar.asset_id != asset_id {
        return None;
    }
    let mut proxy_candidates: Vec<PathBuf> = Vec::new();
    if let Some(parent) = sidecar_path.parent() {
        proxy_candidates.push(parent.join(&sidecar.proxy_rel_path));
        if let Some(fname) = Path::new(&sidecar.proxy_rel_path).file_name() {
            proxy_candidates.push(parent.join(fname));
        }
        if let Some(grandparent) = parent.parent() {
            proxy_candidates.push(grandparent.join(&sidecar.proxy_rel_path));
        }
    }
    if let Some(root) = media_root {
        proxy_candidates.push(root.join(&sidecar.proxy_rel_path));
    }
    for root in extra_roots {
        proxy_candidates.push(root.join(&sidecar.proxy_rel_path));
    }
    proxy_candidates.push(PathBuf::from(&sidecar.proxy_rel_path));

    let proxy_path = proxy_candidates.into_iter().find(|p| p.is_file())?;
    Some(ProxyFileSpec {
        asset_id: asset_id.to_string(),
        path: proxy_path,
        width: sidecar.width.max(2),
        height: sidecar.height.max(2),
        nb_frames: sidecar.nb_frames.max(1),
        fps: sidecar.fps,
        is_image: false,
    })
}

fn find_sidecar_in_roots(
    asset_id: &str,
    media_root: Option<&Path>,
    extra_roots: &[PathBuf],
) -> Option<ProxyFileSpec> {
    let prefix = format!("{asset_id}_");
    let exact = format!("{asset_id}.proxy_map.json");
    let mut dirs: Vec<PathBuf> = Vec::new();
    for root in extra_roots {
        dirs.push(root.join("proxies"));
        dirs.push(root.clone());
    }
    if let Some(root) = media_root {
        dirs.push(root.join("proxies"));
        dirs.push(root.to_path_buf());
    }
    for dir in dirs {
        let exact_path = dir.join(&exact);
        if exact_path.is_file()
            && let Some(spec) =
                load_proxy_sidecar_and_video(&exact_path, asset_id, media_root, extra_roots)
        {
            return Some(spec);
        }
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
                continue;
            };
            if name.starts_with(&prefix)
                && name.ends_with(".proxy_map.json")
                && path.is_file()
                && let Some(spec) =
                    load_proxy_sidecar_and_video(&path, asset_id, media_root, extra_roots)
            {
                return Some(spec);
            }
        }
    }
    None
}

fn duration_frames_at_fps(duration: &montacut_ir::time::RationalTime, fps: Fps) -> i64 {
    if duration.timebase <= 0 {
        return duration.num.max(1);
    }
    let secs = (duration.num as f64) * (duration.rate_den as f64) / (duration.timebase as f64);
    let fps_val = (fps.num.max(1) as f64) / (fps.den.max(1) as f64);
    (secs * fps_val).round().max(1.0) as i64
}

/// Fits source video dimensions into the preview canvas while preserving aspect
/// ratio, so ffmpeg downscales once during decode instead of piping full-size
/// RGB frames and rescaling them per-pixel in the compositor.
fn fit_preview_dims(src_w: u32, src_h: u32, canvas_w: u32, canvas_h: u32) -> (u32, u32) {
    let sw = src_w.max(2);
    let sh = src_h.max(2);
    let cw = canvas_w.max(2);
    let ch = canvas_h.max(2);
    if sw <= cw && sh <= ch {
        return (sw, sh);
    }
    let scale_w = cw as f64 / sw as f64;
    let scale_h = ch as f64 / sh as f64;
    let scale = scale_w.min(scale_h);
    let w = ((sw as f64 * scale).round() as u32).max(2) & !1;
    let h = ((sh as f64 * scale).round() as u32).max(2) & !1;
    (w.min(cw), h.min(ch))
}

fn resolve_video_spec_for_asset(
    asset: &MediaAsset,
    media_root: Option<&Path>,
    extra_roots: &[PathBuf],
    seq_width: u32,
    seq_height: u32,
    seq_fps: Fps,
) -> Option<ProxyFileSpec> {
    if asset.media_kind == MediaKind::Image {
        let path = asset
            .proxy_map_ref
            .as_deref()
            .and_then(|r| resolve_path_under_roots(r, media_root, extra_roots))
            .or_else(|| resolve_path_under_roots(&asset.rel_path, media_root, extra_roots))?;
        let dims = probe_video_info(&path)
            .ok()
            .map(|v| (v.width.max(2), v.height.max(2)))
            .unwrap_or((seq_width.max(2), seq_height.max(2)));
        return Some(ProxyFileSpec {
            asset_id: asset.asset_id.clone(),
            path,
            width: dims.0,
            height: dims.1,
            nb_frames: duration_frames_at_fps(&asset.duration, seq_fps),
            fps: seq_fps,
            is_image: true,
        });
    }

    let is_alpha_webm = asset.rel_path.to_ascii_lowercase().ends_with(".webm");
    if !is_alpha_webm {
        if let Some(ref map_ref) = asset.proxy_map_ref
            && let Some(resolved_ref) = resolve_path_under_roots(map_ref, media_root, extra_roots)
        {
            if resolved_ref
                .file_name()
                .and_then(|s| s.to_str())
                .is_some_and(|n| n.ends_with(".proxy_map.json"))
                && let Some(spec) =
                    load_proxy_sidecar_and_video(&resolved_ref, &asset.asset_id, media_root, extra_roots)
            {
                return Some(spec);
            }
            let sibling_sidecar = resolved_ref.with_extension("proxy_map.json");
            if sibling_sidecar.is_file()
                && let Some(spec) = load_proxy_sidecar_and_video(
                    &sibling_sidecar,
                    &asset.asset_id,
                    media_root,
                    extra_roots,
                )
            {
                return Some(spec);
            }
        }

        if let Some(spec) = find_sidecar_in_roots(&asset.asset_id, media_root, extra_roots) {
            return Some(spec);
        }
    }

    let fallback_path = asset
        .proxy_map_ref
        .as_deref()
        .and_then(|r| resolve_path_under_roots(r, media_root, extra_roots))
        .or_else(|| resolve_path_under_roots(&asset.rel_path, media_root, extra_roots))?;

    let fallback_frames = asset.duration.num.max(1);
    if let Ok(video) = probe_video_info(&fallback_path) {
        let (preview_w, preview_h) =
            fit_preview_dims(video.width, video.height, seq_width, seq_height);
        return Some(ProxyFileSpec {
            asset_id: asset.asset_id.clone(),
            path: fallback_path,
            width: preview_w,
            height: preview_h,
            nb_frames: if video.nb_frames > 0 {
                video.nb_frames
            } else {
                fallback_frames
            }
            .max(1),
            fps: video.r_frame_rate,
            is_image: false,
        });
    }

    Some(ProxyFileSpec {
        asset_id: asset.asset_id.clone(),
        path: fallback_path,
        width: seq_width.max(2),
        height: seq_height.max(2),
        nb_frames: fallback_frames,
        fps: seq_fps,
        is_image: false,
    })
}

#[cfg(test)]
mod tests {
    #[test]
    fn hex_color_regression() {
        let parse = |raw: &str| super::parse_key_color(raw);
        for raw in ["#가나", "가나다", "#가나00", "가", "ff00zz", "ff8800ff"] {
            assert_eq!(parse(raw), (0, 255, 0));
        }
        assert_eq!(parse("#00ff00"), (0, 255, 0));
        assert_eq!(parse("ff8800"), (255, 136, 0));
    }

    use super::*;
    use montacut_ir::model::{
        AssetRole, AssetStatus, AudioLink, BeatGridStatus, Clip, ClipOrigin, CreatedBy,
        CumulativeProtectedSet, Markers, OutputPolicy, PoolStatus, SCHEMA_VERSION, Sequence,
        SequenceKind, SyncParent, TimelineState, Track, Transform,
    };
    use montacut_ir::time::{RationalTime, Speed, TimeRange};

    fn dummy_project(assets: Vec<MediaAsset>) -> Project {
        let fps24 = Fps { num: 24, den: 1 };
        Project {
            schema_version: SCHEMA_VERSION.into(),
            project_id: "decoder-test".into(),
            current_rev: 1,
            audit_seq: 1,
            active_branch_id: None,
            assets,
            segment_tags: Vec::new(),
            timeline: TimelineState {
                overlap_mode: false,
                sequence: Sequence {
                    sequence_id: "seq".into(),
                    name: "seq".into(),
                    kind: SequenceKind::Mv,
                    width: 1344,
                    height: 768,
                    aspect_ratio: "7:4".into(),
                    fps: fps24,
                    audio_sample_rate: 48_000,
                    color_space: "bt709".into(),
                    target_duration: RationalTime::new(720, 24, 1),
                    origin_binding: None,
                    template_version: None,
                    output_policy: OutputPolicy {
                        allowed_audio_roles: vec![AssetRole::MasterAudio],
                        embedded_audio_allowed: false,
                    },
                },
                tracks: Vec::new(),
                clips: Vec::new(),
                subtitles: Vec::new(),
                markers: Markers {
                    beat_grid_status: BeatGridStatus::PartialCuesOnly,
                    beats: Vec::new(),
                    song_sections: Vec::new(),
                    vocal_sync_anchors: Vec::new(),
                    dialogue_segments: Vec::new(),
                    dialogue_pauses: Vec::new(),
                    reversal_points: Vec::new(),
                },
            },
            lock_table: Vec::new(),
            cumulative_protected_set: CumulativeProtectedSet {
                as_of_rev: 1,
                protected_lock_id_set: Vec::new(),
                entries: Vec::new(),
            },
            marker_layer: Default::default(),
        }
    }

    #[test]
    fn lru_eviction_and_recency_promotion_bound_at_256() {
        let mut lru = LruFrameStore::new(DEFAULT_SCRUB_CACHE_CAPACITY);
        assert_eq!(lru.capacity, 256);

        let dummy = || DecodedRgbFrame {
            width: 2,
            height: 2,
            data: Arc::new(vec![0u8; 12]),
        };

        for f in 0..256 {
            lru.insert(("asset_a".into(), f), dummy());
        }
        assert_eq!(lru.map.len(), 256);

        // Promote frame 0 to MRU
        assert!(lru.get_and_promote(&("asset_a".into(), 0)).is_some());
        // Inserting frame 256 evicts LRU (frame 1), preserving frame 0
        lru.insert(("asset_a".into(), 256), dummy());
        assert_eq!(lru.map.len(), 256);
        assert!(lru.map.contains_key(&("asset_a".into(), 0)));
        assert!(!lru.map.contains_key(&("asset_a".into(), 1)));
        assert!(lru.map.contains_key(&("asset_a".into(), 256)));
    }

    #[test]
    fn h88_decode_snapshots_generation_before_spec() {
        let src = include_str!("decoder.rs");
        for marker in ["pub fn decode_scrub(", "pub fn decode_rgba_scrub("] {
            let start = src.find(marker).expect(marker);
            let window = &src[start..(start + 900).min(src.len())];
            let generation = window
                .find("let generation = self.current_media_generation();")
                .expect("generation snapshot");
            let spec = window.find(".get_spec(proxy_asset_id)").expect("spec snapshot");
            assert!(
                generation < spec,
                "{marker} must read media generation before copying spec"
            );
        }
    }

    #[test]
    fn h88_decoder_cache_generation_blocks_stale_frame_reinsert() {
        let pool = ProxyDecoderPool::empty(false);
        let old_generation = pool.current_media_generation();
        let old_key = decoder_frame_cache_key("ast_video", 7, old_generation);
        let dummy = || DecodedRgbFrame {
            width: 2,
            height: 2,
            data: Arc::new(vec![0u8; 12]),
        };
        pool.clear_frame_cache();
        let new_generation = pool.current_media_generation();
        assert!(new_generation > old_generation);
        assert_ne!(old_key, decoder_frame_cache_key("ast_video", 7, new_generation));

        assert!(!pool.store_cached_frame_if_current(
            &pool.lru,
            old_key,
            old_generation,
            dummy(),
            false,
        ));
        assert!(pool.lru.lock().unwrap().map.is_empty());

        let new_key = decoder_frame_cache_key("ast_video", 7, new_generation);
        assert!(pool.store_cached_frame_if_current(
            &pool.lru,
            new_key,
            new_generation,
            dummy(),
            false,
        ));
        assert_eq!(pool.lru.lock().unwrap().map.len(), 1);
    }

    #[test]
    fn register_project_assets_uses_proxy_map_sidecar_dimensions() {
        static NEXT_DEC_DIR_ID: AtomicU64 = AtomicU64::new(0);
        let seq = NEXT_DEC_DIR_ID.fetch_add(1, Ordering::Relaxed);
        let base = std::env::temp_dir().join(format!(
            "montacut_decoder_proxy_test_{}_{}",
            std::process::id(),
            seq
        ));
        let _ = std::fs::remove_dir_all(&base);
        let cache = base.join("cache");
        let proxies = cache.join("proxies");
        let media = base.join("media");
        std::fs::create_dir_all(&proxies).unwrap();
        std::fs::create_dir_all(&media).unwrap();

        let proxy_file = proxies.join("htp_s1_c10_abc123.mp4");
        std::fs::write(&proxy_file, b"proxy").unwrap();
        let sidecar = ProxyMapSidecar {
            asset_id: "htp_s1_c10".into(),
            source_sha256: "a".repeat(64),
            proxy_sha256: "b".repeat(64),
            proxy_rel_path: "proxies/htp_s1_c10_abc123.mp4".into(),
            width: 640,
            height: 366,
            fps: Fps { num: 24, den: 1 },
            nb_frames: 74,
            vfr_to_cfr_mode: Some("cfr24".into()),
            preset: None,
        };
        std::fs::write(
            proxies.join("htp_s1_c10_abc123.proxy_map.json"),
            serde_json::to_vec(&sidecar).unwrap(),
        )
        .unwrap();

        let raw_file = media.join("raw_c11.mp4");
        std::fs::write(&raw_file, b"raw").unwrap();

        let mk_asset = |id: &str, rel: &str, dur: i64| MediaAsset {
            asset_id: id.into(),
            rel_path: rel.into(),
            content_sha256: "0".repeat(64),
            media_kind: MediaKind::Video,
            role: AssetRole::Singer1,
            sub_role: None,
            source_part_id: None,
            pool_status: PoolStatus::ActiveValid,
            quarantine_reason: None,
            stream_timebase: 24,
            source_start: RationalTime::new(0, 24, 1),
            duration: RationalTime::new(dur, 24, 1),
            embedded_audio_present: true,
            proxy_map_ref: None,
            vfr_pts_map: None,
            status: AssetStatus::Online,
            rights_note: "test".into(),
        };

        let proj = dummy_project(vec![
            mk_asset("htp_s1_c10", "missing_raw.mp4", 74),
            mk_asset("htp_s1_c11", "raw_c11.mp4", 89),
        ]);
        let pool = ProxyDecoderPool::empty(false);
        pool.register_project_assets_with_roots(&proj, Some(&media), &[cache]);

        let spec_proxy = pool.spec_for("htp_s1_c10").expect("proxy spec");
        assert_eq!((spec_proxy.width, spec_proxy.height), (640, 366));
        assert_eq!(spec_proxy.nb_frames, 74);
        assert_eq!(spec_proxy.path, proxy_file);

        let spec_fallback = pool.spec_for("htp_s1_c11").expect("fallback spec");
        assert_eq!((spec_fallback.width, spec_fallback.height), (1344, 768));
        assert_eq!(spec_fallback.nb_frames, 89);
        assert_eq!(spec_fallback.path, raw_file);

        let _ = std::fs::remove_dir_all(&base);
    }
    fn video_asset_for_test(id: &str, rel_path: &str, frames: i64, fps: Fps) -> MediaAsset {
        MediaAsset {
            asset_id: id.into(),
            rel_path: rel_path.into(),
            content_sha256: "0".repeat(64),
            media_kind: MediaKind::Video,
            role: AssetRole::Dance,
            sub_role: None,
            source_part_id: None,
            pool_status: PoolStatus::ActiveValid,
            quarantine_reason: None,
            stream_timebase: fps.num,
            source_start: RationalTime::new(0, fps.num, fps.den),
            duration: RationalTime::new(frames, fps.num, fps.den),
            embedded_audio_present: false,
            proxy_map_ref: None,
            vfr_pts_map: None,
            status: AssetStatus::Online,
            rights_note: "test".into(),
        }
    }

    fn real_mp4_project(
        asset_rel: &str,
        track_id: &str,
        fps: Fps,
        frames: i64,
        width: u32,
        height: u32,
    ) -> Project {
        let mut p = dummy_project(vec![video_asset_for_test("ast_real_clip", asset_rel, frames, fps)]);
        p.timeline.sequence.width = width;
        p.timeline.sequence.height = height;
        p.timeline.sequence.aspect_ratio = "16:9".into();
        p.timeline.sequence.fps = fps;
        p.timeline.sequence.target_duration = RationalTime::new(frames, fps.num, fps.den);
        p.timeline.tracks.push(Track {
            track_id: track_id.into(),
            kind: TrackKind::VideoPrimary,
            order: 0,
            magnetic_mode: false,
            muted: false,
            solo: false,
            export_enabled: true,
        });
        let range = TimeRange {
            start: RationalTime::new(0, fps.num, fps.den),
            end: RationalTime::new(frames, fps.num, fps.den),
        };
        p.timeline.clips.push(Clip {
            clip_id: "clp_real".into(),
            track_id: track_id.into(),
            asset_id: "ast_real_clip".into(),
            role_hint: Some(AssetRole::Dance),
            sub_role_hint: None,
            src_range: range,
            tl_range: range,
            speed: Speed::ONE,
            speed_approved: true,
            freeze_pad_frames: 0,
            freeze_pad_approved: false,
            enabled: true,
            transform: Transform::identity(),
            audio_link: AudioLink {
                linked_audio_clip_id: None,
                gain_milli_db: 0,
                muted: true,
                l_cut_offset: RationalTime::new(0, fps.num, fps.den),
                audio_tail_range: None,
            },
            sync_parent: SyncParent {
                parent_clip_id: None,
                offset: RationalTime::new(0, fps.num, fps.den),
            },
            transition_in: None,
            transition_out: None,
            speed_ramp: None,
            origin: ClipOrigin {
                created_by: CreatedBy::Human,
                created_at_rev: 1,
                split_from_clip_id: None,
            },
            effects: Vec::new(),
        });
        p
    }

    fn generate_real_mp4(path: &Path, width: u32, height: u32, fps: u32, duration: &str) {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).unwrap();
        }
        let status = Command::new(resolve_tool_bin("ffmpeg"))
            .args([
                "-y",
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                &format!("testsrc2=size={width}x{height}:rate={fps}:duration={duration}"),
                "-pix_fmt",
                "yuv420p",
                "-c:v",
                "libx264",
                "-preset",
                "ultrafast",
                path.to_str().unwrap(),
            ])
            .status()
            .expect("spawn ffmpeg to generate real mp4 fixture");
        assert!(status.success(), "ffmpeg failed generating {}", path.display());
    }

    fn mean_abs_diff(a: &[u8], b: &[u8]) -> f64 {
        assert_eq!(a.len(), b.len());
        if a.is_empty() {
            return 0.0;
        }
        let sum: u64 = a
            .iter()
            .zip(b.iter())
            .map(|(x, y)| (*x as i32 - *y as i32).unsigned_abs() as u64)
            .sum();
        sum as f64 / a.len() as f64
    }

    #[test]
    fn real_mp4_asset_playback_frames_advance() {
        static NEXT_REAL_MP4_ID: AtomicU64 = AtomicU64::new(0);
        let seq = NEXT_REAL_MP4_ID.fetch_add(1, Ordering::Relaxed);
        let base = std::env::temp_dir().join(format!(
            "montacut_real_mp4_playback_{}_{}",
            std::process::id(),
            seq
        ));
        let _ = std::fs::remove_dir_all(&base);
        let media_root = base.join("media");
        let video_rel = "imported/real_clip_1920x1080_24fps.mp4";
        let video_abs = media_root.join(video_rel);
        generate_real_mp4(&video_abs, 1920, 1080, 24, "6.6");

        let fps24 = Fps { num: 24, den: 1 };
        // Deliberately use a non-legacy track id to prove compositor resolves by TrackKind.
        let project = real_mp4_project(
            video_rel,
            "trk_video_main",
            fps24,
            158,
            1920,
            1080,
        );
        let pool = ProxyDecoderPool::empty(false);
        pool.register_project_assets_with_roots(&project, Some(&media_root), &[]);
        let spec = pool.spec_for("ast_real_clip").expect("registered real mp4 spec");
        assert_eq!((spec.width, spec.height), (1920, 1080));
        assert_eq!((spec.fps.num, spec.fps.den), (24, 1));
        assert!(spec.nb_frames >= 150 && spec.nb_frames <= 160, "nb_frames={}", spec.nb_frames);

        let compositor = CompositorContext::from_decoders(Arc::new(pool));
        let seq_flags = PreviewRenderFlags {
            sequential: true,
            cache_override: None,
            show_safe_area: false,
            show_timecode: false,
            show_subtitles: false,
            active_branch_badge: None,
            effects_bypass: false,
            include_title_plate: true,
        };
        let (f0, _, _) = compositor
            .render_timeline_frame(&project, 0, seq_flags)
            .expect("sequential frame 0");
        let (f1, _, _) = compositor
            .render_timeline_frame(&project, 1, seq_flags)
            .expect("sequential frame 1");
        let (f24, _, _) = compositor
            .render_timeline_frame(&project, 24, seq_flags)
            .expect("sequential frame 24");
        assert_eq!((f0.width, f0.height), (1920, 1080));
        assert!(mean_abs_diff(&f0.data, &f1.data) > 0.01, "frames 0 and 1 should advance");
        assert!(mean_abs_diff(&f1.data, &f24.data) > 0.5, "frames 1 and 24 should differ");

        let scrub_flags = PreviewRenderFlags {
            sequential: false,
            cache_override: Some(false),
            ..seq_flags
        };
        let (s0, _, _) = compositor
            .render_timeline_frame(&project, 0, scrub_flags)
            .expect("scrub frame 0");
        let (s24, _, _) = compositor
            .render_timeline_frame(&project, 24, scrub_flags)
            .expect("scrub frame 24");
        assert!(mean_abs_diff(&s0.data, &s24.data) > 0.5, "scrub frames should advance");

        // Absolute rel_path without media_root must also register and render.
        let abs_rel = video_abs.to_string_lossy().to_string();
        let abs_project = real_mp4_project(&abs_rel, "trk_v1", fps24, 158, 1920, 1080);
        let abs_pool = ProxyDecoderPool::empty(false);
        abs_pool.register_project_assets_with_roots(&abs_project, None, &[]);
        let abs_comp = CompositorContext::from_decoders(Arc::new(abs_pool));
        let (abs_frame, _, _) = abs_comp
            .render_timeline_frame(&abs_project, 12, scrub_flags)
            .expect("absolute rel_path playback");
        assert_eq!((abs_frame.width, abs_frame.height), (1920, 1080));

        // Project-directory fallback root (media_root=None, extra_roots=[project dir]).
        let extra_pool = ProxyDecoderPool::empty(false);
        extra_pool.register_project_assets_with_roots(
            &real_mp4_project("media/imported/real_clip_1920x1080_24fps.mp4", "trk_v1", fps24, 158, 1920, 1080),
            None,
            &[base.clone()],
        );
        assert!(extra_pool.spec_for("ast_real_clip").is_some());

        // Missing asset must surface a reason instead of silently rendering a blank frame.
        let missing_project =
            real_mp4_project("imported/missing_clip.mp4", "trk_v1", fps24, 158, 1920, 1080);
        let missing_pool = ProxyDecoderPool::empty(false);
        missing_pool.register_project_assets_with_roots(&missing_project, Some(&media_root), &[]);
        let missing_comp = CompositorContext::from_decoders(Arc::new(missing_pool));
        let err = missing_comp
            .render_timeline_frame(&missing_project, 0, scrub_flags)
            .expect_err("missing asset should be reported");
        assert!(err.contains("ast_real_clip"), "reason should name asset: {err}");
        assert!(err.contains("missing_clip.mp4"), "reason should name path: {err}");

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn image_asset_registers_and_renders_static_frames() {
        let base = std::env::temp_dir().join(format!(
            "montacut_image_playback_{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&base);
        let media_root = base.join("media");
        let rel = "imported/still.png";
        let abs = media_root.join(rel);
        std::fs::create_dir_all(abs.parent().unwrap()).unwrap();
        {
            let file = std::fs::File::create(&abs).unwrap();
            let mut enc = png::Encoder::new(std::io::BufWriter::new(file), 8, 8);
            enc.set_color(png::ColorType::Rgba);
            enc.set_depth(png::BitDepth::Eight);
            let mut writer = enc.write_header().unwrap();
            writer.write_image_data(&vec![220u8; 8 * 8 * 4]).unwrap();
        }

        let fps30 = Fps { num: 30, den: 1 };
        let mut project = real_mp4_project(rel, "trk_v1", fps30, 150, 320, 180);
        project.assets[0].media_kind = MediaKind::Image;
        project.assets[0].duration = RationalTime::new(150, 30, 1);

        let pool = ProxyDecoderPool::empty(false);
        pool.register_project_assets_with_roots(&project, Some(&media_root), &[]);
        let spec = pool.spec_for("ast_real_clip").expect("image spec registered");
        assert!(spec.is_image);
        assert_eq!(spec.nb_frames, 150);
        assert_eq!((spec.fps.num, spec.fps.den), (30, 1));

        let compositor = CompositorContext::from_decoders(Arc::new(pool));
        let seq_flags = PreviewRenderFlags {
            sequential: true,
            cache_override: None,
            show_safe_area: false,
            show_timecode: false,
            show_subtitles: false,
            active_branch_badge: None,
            effects_bypass: false,
            include_title_plate: true,
        };
        let (f0, _, _) = compositor
            .render_timeline_frame(&project, 0, seq_flags)
            .expect("image sequential frame 0");
        let (f60, _, _) = compositor
            .render_timeline_frame(&project, 60, seq_flags)
            .expect("image sequential frame 60");
        assert_eq!((f0.width, f0.height), (320, 180));
        assert_eq!(f0.data, f60.data, "still image must stay static across frames");

        let scrub_flags = PreviewRenderFlags {
            sequential: false,
            cache_override: Some(true),
            ..seq_flags
        };
        let (s60, _, _) = compositor
            .render_timeline_frame(&project, 60, scrub_flags)
            .expect("image scrub frame 60");
        assert_eq!(s60.data, f0.data, "scrub and sequential image frames must match");

        let _ = std::fs::remove_dir_all(&base);
    }

    fn write_pcm_wav(path: &Path, sample_rate: u32, channels: u16, bits: u16, samples: &[i32]) {
        let bytes_per_sample = (bits / 8) as usize;
        let mut data = Vec::with_capacity(samples.len() * bytes_per_sample);
        for &s in samples {
            match bits {
                16 => data.extend_from_slice(&(s as i16).to_le_bytes()),
                24 => {
                    let b = (s as i32).to_le_bytes();
                    data.extend_from_slice(&b[0..3]);
                }
                _ => unreachable!(),
            }
        }
        let mut wav = Vec::with_capacity(44 + data.len());
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&((36 + data.len()) as u32).to_le_bytes());
        wav.extend_from_slice(b"WAVEfmt ");
        wav.extend_from_slice(&16u32.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes());
        wav.extend_from_slice(&channels.to_le_bytes());
        wav.extend_from_slice(&sample_rate.to_le_bytes());
        wav.extend_from_slice(&(sample_rate * channels as u32 * bytes_per_sample as u32).to_le_bytes());
        wav.extend_from_slice(&((channels as u16) * bits / 8).to_le_bytes());
        wav.extend_from_slice(&bits.to_le_bytes());
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&(data.len() as u32).to_le_bytes());
        wav.extend_from_slice(&data);
        std::fs::write(path, wav).unwrap();
    }

    #[test]
    fn load_wav_pcm_supports_24bit_stereo_and_16bit_mono_for_preview_audio() {
        let base = std::env::temp_dir().join(format!(
            "montacut_wav_loader_test_{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();

        // 24-bit stereo master (matches mv-test-media/master.wav).
        let stereo24 = base.join("master24.wav");
        write_pcm_wav(
            &stereo24,
            48_000,
            2,
            24,
            &[1_048_576, -524_288, 4_194_304, -2_097_152],
        );
        let (sr, pcm) = load_wav_pcm_f32_stereo(&stereo24).expect("24-bit stereo must load");
        assert_eq!(sr, 48_000);
        assert_eq!(pcm.len(), 4);
        assert!((pcm[0] - 0.125).abs() < 1e-5);
        assert!((pcm[1] + 0.0625).abs() < 1e-5);
        assert!((pcm[2] - 0.5).abs() < 1e-5);
        assert!((pcm[3] + 0.25).abs() < 1e-5);

        // 16-bit mono preview mix must be duplicated to stereo, not rejected.
        let mono16 = base.join("mix_mono16.wav");
        write_pcm_wav(&mono16, 48_000, 1, 16, &[16384, -8192]);
        let (sr, pcm) = load_wav_pcm_f32_stereo(&mono16).expect("16-bit mono must load");
        assert_eq!(sr, 48_000);
        assert_eq!(pcm.len(), 4);
        assert!((pcm[0] - 0.5).abs() < 1e-5);
        assert!((pcm[1] - 0.5).abs() < 1e-5);
        assert!((pcm[2] + 0.25).abs() < 1e-5);
        assert!((pcm[3] + 0.25).abs() < 1e-5);

        // 32-bit float stereo master (common ffmpeg export) must load too.
        let float32 = base.join("master_f32.wav");
        let mut wav = Vec::new();
        let data: Vec<u8> = [0.25f32, -0.5f32, 0.75f32, -1.0f32]
            .iter()
            .flat_map(|s| s.to_le_bytes())
            .collect();
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&((36 + data.len()) as u32).to_le_bytes());
        wav.extend_from_slice(b"WAVEfmt ");
        wav.extend_from_slice(&16u32.to_le_bytes());
        wav.extend_from_slice(&3u16.to_le_bytes());
        wav.extend_from_slice(&2u16.to_le_bytes());
        wav.extend_from_slice(&48_000u32.to_le_bytes());
        wav.extend_from_slice(&(48_000u32 * 8).to_le_bytes());
        wav.extend_from_slice(&8u16.to_le_bytes());
        wav.extend_from_slice(&32u16.to_le_bytes());
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&(data.len() as u32).to_le_bytes());
        wav.extend_from_slice(&data);
        std::fs::write(&float32, wav).unwrap();
        let (sr, pcm) = load_wav_pcm_f32_stereo(&float32).expect("32-bit float must load");
        assert_eq!(sr, 48_000);
        assert_eq!(pcm, vec![0.25, -0.5, 0.75, -1.0]);

        let _ = std::fs::remove_dir_all(&base);
    }


    #[test]
    fn overlapping_preview_renders_only_topmost_track_without_pip() {
        let base = std::env::temp_dir().join(format!(
            "montacut_no_pip_preview_{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&base);
        let media_root = base.join("media");
        let write_png = |rel: &str, rgba: [u8; 4]| {
            let abs = media_root.join(rel);
            std::fs::create_dir_all(abs.parent().unwrap()).unwrap();
            let file = std::fs::File::create(&abs).unwrap();
            let mut enc = png::Encoder::new(std::io::BufWriter::new(file), 32, 18);
            enc.set_color(png::ColorType::Rgba);
            enc.set_depth(png::BitDepth::Eight);
            let mut writer = enc.write_header().unwrap();
            writer.write_image_data(&rgba.repeat(32 * 18)).unwrap();
        };
        write_png("imported/top_red.png", [220, 30, 30, 255]);
        write_png("imported/lower_blue.png", [30, 60, 220, 255]);

        let fps30 = Fps { num: 30, den: 1 };
        let mut project = real_mp4_project("imported/top_red.png", "trk_v1", fps30, 60, 320, 180);
        project.assets[0].media_kind = MediaKind::Image;
        project.assets[0].duration = RationalTime::new(60, 30, 1);
        let mut lower_asset = project.assets[0].clone();
        lower_asset.asset_id = "ast_lower".into();
        lower_asset.rel_path = "imported/lower_blue.png".into();
        project.assets.push(lower_asset);
        project.timeline.tracks.push(Track {
            track_id: "trk_v2".into(),
            kind: TrackKind::VideoOverlay,
            order: 1,
            magnetic_mode: false,
            muted: false,
            solo: false,
            export_enabled: true,
        });
        let mut lower_clip = project.timeline.clips[0].clone();
        lower_clip.clip_id = "clp_lower".into();
        lower_clip.track_id = "trk_v2".into();
        lower_clip.asset_id = "ast_lower".into();
        project.timeline.clips.push(lower_clip);

        let pool = ProxyDecoderPool::empty(false);
        pool.register_project_assets_with_roots(&project, Some(&media_root), &[]);
        let compositor = CompositorContext::from_decoders(Arc::new(pool));
        let flags = PreviewRenderFlags {
            sequential: false,
            cache_override: Some(true),
            show_safe_area: false,
            show_timecode: false,
            show_subtitles: false,
            active_branch_badge: None,
            effects_bypass: false,
            include_title_plate: true,
        };
        let (frame, _, _) = compositor
            .render_timeline_frame(&project, 10, flags)
            .expect("topmost preview frame");
        assert_eq!((frame.width, frame.height), (320, 180));
        assert!(
            frame
                .data
                .chunks_exact(4)
                .all(|px| px[0] > 200 && px[1] < 60 && px[2] < 60),
            "top red clip must fill the whole preview without a blue PIP"
        );
        assert_eq!(compositor.timeline_frame_decode_targets(&project, 10).len(), 1);

        // If the top clip is disabled, the lower clip becomes the full-screen source.
        project.timeline.clips[0].enabled = false;
        let (lower_frame, _, _) = compositor
            .render_timeline_frame(&project, 10, flags)
            .expect("lower preview frame");
        assert!(
            lower_frame
                .data
                .chunks_exact(4)
                .all(|px| px[2] > 200 && px[0] < 60),
            "disabled top clip must reveal lower blue clip full-screen"
        );

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn disabled_clip_is_excluded_from_active_visual_clips_for_preview() {
        let fps30 = Fps { num: 30, den: 1 };
        let mut p = dummy_project(vec![
            video_asset_for_test("ast_top", "top.mp4", 60, fps30),
            video_asset_for_test("ast_lower", "lower.mp4", 60, fps30),
        ]);
        p.timeline.sequence.fps = fps30;
        p.timeline.sequence.target_duration = RationalTime::new(60, 30, 1);
        p.timeline.tracks.push(Track {
            track_id: "trk_v1".into(),
            kind: TrackKind::VideoPrimary,
            order: 0,
            magnetic_mode: false,
            muted: false,
            solo: false,
            export_enabled: true,
        });
        p.timeline.tracks.push(Track {
            track_id: "trk_v2".into(),
            kind: TrackKind::VideoOverlay,
            order: 1,
            magnetic_mode: false,
            muted: false,
            solo: false,
            export_enabled: true,
        });
        let mk = |clip_id: &str, track_id: &str, asset_id: &str, enabled: bool| Clip {
            clip_id: clip_id.into(),
            track_id: track_id.into(),
            asset_id: asset_id.into(),
            role_hint: Some(AssetRole::Dance),
            sub_role_hint: None,
            src_range: TimeRange {
                start: RationalTime::new(0, 30, 1),
                end: RationalTime::new(60, 30, 1),
            },
            tl_range: TimeRange {
                start: RationalTime::new(0, 30, 1),
                end: RationalTime::new(60, 30, 1),
            },
            speed: Speed::ONE,
            speed_approved: true,
            freeze_pad_frames: 0,
            freeze_pad_approved: false,
            enabled,
            transform: Transform::identity(),
            audio_link: AudioLink {
                linked_audio_clip_id: None,
                gain_milli_db: 0,
                muted: true,
                l_cut_offset: RationalTime::new(0, 30, 1),
                audio_tail_range: None,
            },
            sync_parent: SyncParent {
                parent_clip_id: None,
                offset: RationalTime::new(0, 30, 1),
            },
            transition_in: None,
            transition_out: None,
            speed_ramp: None,
            origin: ClipOrigin {
                created_by: CreatedBy::Human,
                created_at_rev: 1,
                split_from_clip_id: None,
            },
            effects: Vec::new(),
        };
        p.timeline.clips.push(mk("clp_top", "trk_v1", "ast_top", true));
        p.timeline.clips.push(mk("clp_lower", "trk_v2", "ast_lower", true));
        let ids = |project: &Project| -> Vec<String> {
            active_visual_clips(project, 10)
                .into_iter()
                .map(|c| c.clip_id.clone())
                .collect()
        };
        assert_eq!(ids(&p), vec!["clp_top".to_string(), "clp_lower".to_string()]);
        p.timeline.clips[0].enabled = false;
        assert_eq!(ids(&p), vec!["clp_lower".to_string()]);
        p.timeline.clips[1].enabled = false;
        assert!(ids(&p).is_empty());
    }
    #[test]
    fn overlap_mode_preview_blends_cross_dissolve_and_mode_off_restores_topmost() {
        let base = std::env::temp_dir().join(format!(
            "montacut_overlap_preview_{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&base);
        let media_root = base.join("media");
        let write_png = |rel: &str, rgba: [u8; 4]| {
            let abs = media_root.join(rel);
            std::fs::create_dir_all(abs.parent().unwrap()).unwrap();
            let file = std::fs::File::create(&abs).unwrap();
            let mut enc = png::Encoder::new(std::io::BufWriter::new(file), 32, 18);
            enc.set_color(png::ColorType::Rgba);
            enc.set_depth(png::BitDepth::Eight);
            let mut writer = enc.write_header().unwrap();
            writer.write_image_data(&rgba.repeat(32 * 18)).unwrap();
        };
        write_png("imported/red.png", [220, 30, 30, 255]);
        write_png("imported/blue.png", [30, 60, 220, 255]);

        let fps30 = Fps { num: 30, den: 1 };
        let mut project = real_mp4_project("imported/red.png", "trk_v1", fps30, 60, 320, 180);
        project.assets[0].media_kind = MediaKind::Image;
        project.assets[0].duration = RationalTime::new(60, 30, 1);
        project.timeline.sequence.target_duration = RationalTime::new(105, 30, 1);
        let mut lower_asset = project.assets[0].clone();
        lower_asset.asset_id = "ast_blue".into();
        lower_asset.rel_path = "imported/blue.png".into();
        project.assets.push(lower_asset);
        project.timeline.tracks.push(Track {
            track_id: "trk_v2".into(),
            kind: TrackKind::VideoOverlay,
            order: 1,
            magnetic_mode: false,
            muted: false,
            solo: false,
            export_enabled: true,
        });
        let mut lower_clip = project.timeline.clips[0].clone();
        lower_clip.clip_id = "clp_blue".into();
        lower_clip.track_id = "trk_v2".into();
        lower_clip.asset_id = "ast_blue".into();
        lower_clip.tl_range = TimeRange {
            start: RationalTime::new(45, 30, 1),
            end: RationalTime::new(105, 30, 1),
        };
        project.timeline.clips.push(lower_clip);
        project.timeline.overlap_mode = true;
        montacut_core::overlap::sync_overlap_layers(&mut project);

        let pool = ProxyDecoderPool::empty(false);
        pool.register_project_assets_with_roots(&project, Some(&media_root), &[]);
        let compositor = CompositorContext::from_decoders(Arc::new(pool));
        let flags = PreviewRenderFlags {
            sequential: false,
            cache_override: Some(true),
            show_safe_area: false,
            show_timecode: false,
            show_subtitles: false,
            active_branch_badge: None,
            effects_bypass: false,
            include_title_plate: true,
        };
        let mean_rgb = |img: &RgbaImage| -> (u32, u32, u32) {
            let n = (img.data.len() / 4).max(1) as u32;
            let mut r = 0u32;
            let mut g = 0u32;
            let mut b = 0u32;
            for px in img.data.chunks_exact(4) {
                r += px[0] as u32;
                g += px[1] as u32;
                b += px[2] as u32;
            }
            (r / n, g / n, b / n)
        };
        let (f44, _, _) = compositor.render_timeline_frame(&project, 44, flags).unwrap();
        let (f52, _, _) = compositor.render_timeline_frame(&project, 52, flags).unwrap();
        let (f60, _, _) = compositor.render_timeline_frame(&project, 60, flags).unwrap();
        let m44 = mean_rgb(&f44);
        let m52 = mean_rgb(&f52);
        let m60 = mean_rgb(&f60);
        assert!(m44.0 > 180 && m44.2 < 80, "frame44 red: {m44:?}");
        assert!(
            m52.0 > 100 && m52.0 < 170 && m52.2 > 90 && m52.2 < 170,
            "frame52 mid cross-dissolve: {m52:?}"
        );
        assert!(m60.2 > 190 && m60.0 < 80, "frame60 blue: {m60:?}");
        assert_eq!(compositor.timeline_frame_decode_targets(&project, 52).len(), 2);

        // Mode OFF disables overlap layers => legacy topmost-only red at frame 52.
        montacut_core::overlap::set_overlap_mode(&mut project, false);
        let (f52_off, _, _) = compositor.render_timeline_frame(&project, 52, flags).unwrap();
        let off = mean_rgb(&f52_off);
        assert!(off.0 > 180 && off.2 < 80, "mode OFF topmost red: {off:?}");
        assert_eq!(compositor.timeline_frame_decode_targets(&project, 52).len(), 1);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn preview_mv_beat_punch_matches_clip_local_peak_and_release() {
        let mut params = std::collections::BTreeMap::new();
        params.insert(
            "events".to_string(),
            serde_json::json!([{
                "frame": 10, "peakScale": 1.055, "attackFrames": 2, "releaseFrames": 6
            }]),
        );
        let (w, h) = (16u32, 12u32);
        let original: Vec<u8> = (0..(w * h) as usize)
            .flat_map(|i| [(i % 251) as u8, ((i * 3) % 251) as u8, ((i * 7) % 251) as u8])
            .collect();
        let mut off = original.clone();
        apply_preview_beat_punch_layer(&mut off, &params, 30, w, h);
        assert_eq!(off, original, "outside envelope preview must be unchanged");
        let mut attack = original.clone();
        apply_preview_beat_punch_layer(&mut attack, &params, 9, w, h);
        let mut peak = original.clone();
        apply_preview_beat_punch_layer(&mut peak, &params, 10, w, h);
        assert_ne!(peak, original, "peak frame must apply center zoom");
        assert_ne!(attack, original, "attack ramp must start before the beat");
        let peak_diff: u64 = peak.iter().zip(original.iter())
            .map(|(a, b)| (*a as i32 - *b as i32).unsigned_abs() as u64).sum();
        let attack_diff: u64 = attack.iter().zip(original.iter())
            .map(|(a, b)| (*a as i32 - *b as i32).unsigned_abs() as u64).sum();
        assert!(peak_diff > attack_diff, "peak zoom must exceed attack ramp: {peak_diff} vs {attack_diff}");
    }

    #[test]
    fn preview_fx03_primitives_are_deterministic_and_seeded() {
        use montacut_ir::model::{EffectKind, EffectLayer};
        let (w, h) = (32u32, 24u32);
        let base: Vec<u8> = (0..(w * h) as usize)
            .flat_map(|i| {
                let x = (i as u32 % w) as f64 / (w - 1) as f64;
                let y = (i as u32 / w) as f64 / (h - 1) as f64;
                [
                    (20.0 + x * 220.0) as u8,
                    (30.0 + y * 200.0) as u8,
                    (220.0 - x * 180.0) as u8,
                ]
            })
            .collect();
        let layer = |ty: &str, params: serde_json::Value| EffectLayer {
            id: format!("fx-{ty}"),
            kind: EffectKind::Video,
            effect_type: ty.to_string(),
            enabled: true,
            bypass: false,
            params: serde_json::from_value(params).unwrap(),
        };
        let apply = |layer: &EffectLayer, frame: i64, base: &[u8]| -> Vec<u8> {
            let mut rgb = base.to_vec();
            apply_preview_video_effect_stack(&mut rgb, &[layer.clone()], frame, 1, 30.0, w, h, None).unwrap();
            rgb
        };
        let cases = vec![
            layer("liftGammaGain", serde_json::json!({
                "liftR": 0.1, "gammaG": 1.2, "gainB": 0.9
            })),
            layer("curves", serde_json::json!({
                "master": [[0,0],[0.5,0.62],[1,1]], "red": [[0,0],[1,1]], "green": [[0,0],[1,1]], "blue": [[0,0],[1,1]]
            })),
            layer("halation", serde_json::json!({
                "threshold": 0.55, "radius": 5.0, "strength": 0.5, "color": "#ff5a2e"
            })),
            layer("glow", serde_json::json!({
                "threshold": 0.5, "radius": 6.0, "strength": 0.45
            })),
            layer("vignette", serde_json::json!({
                "amount": 0.7, "midpoint": 0.4, "roundness": 0.3, "feather": 0.6
            })),
        ];
        for case in &cases {
            let out = apply(case, 0, &base);
            assert_ne!(out, base, "preview must change pixels for {}", case.effect_type);
            assert_eq!(out, apply(case, 0, &base), "preview must be deterministic for {}", case.effect_type);
        }
        let grain_a = layer("grain", serde_json::json!({
            "strength": 0.5, "size": 0.35, "roughness": 0.5, "luma": 1.0, "chroma": 0.25, "seed": 7
        }));
        let out_a = apply(&grain_a, 3, &base);
        assert_eq!(out_a, apply(&grain_a, 3, &base), "same seed+frame reproduces");
        assert_ne!(out_a, apply(&grain_a, 4, &base), "frame changes temporal grain");
        let grain_b = layer("grain", serde_json::json!({
            "strength": 0.5, "size": 0.35, "roughness": 0.5, "luma": 1.0, "chroma": 0.25, "seed": 8
        }));
        assert_ne!(out_a, apply(&grain_b, 3, &base), "seed changes grain");
    }

    #[test]
    fn preview_fx04_primitives_are_deterministic_and_seeded() {
        use montacut_ir::model::{EffectKind, EffectLayer};
        let (w, h) = (32u32, 24u32);
        let base: Vec<u8> = (0..(w * h) as usize)
            .flat_map(|i| {
                let x = (i as u32 % w) as f64 / (w - 1) as f64;
                let y = (i as u32 / w) as f64 / (h - 1) as f64;
                [
                    (20.0 + x * 220.0) as u8,
                    (30.0 + y * 200.0) as u8,
                    (220.0 - x * 180.0) as u8,
                ]
            })
            .collect();
        let layer = |ty: &str, params: serde_json::Value| EffectLayer {
            id: format!("fx-{ty}"),
            kind: EffectKind::Video,
            effect_type: ty.to_string(),
            enabled: true,
            bypass: false,
            params: serde_json::from_value(params).unwrap(),
        };
        let apply = |layer: &EffectLayer, frame: i64, base: &[u8]| -> Vec<u8> {
            let mut rgb = base.to_vec();
            apply_preview_video_effect_stack(&mut rgb, &[layer.clone()], frame, 1, 30.0, w, h, None).unwrap();
            rgb
        };
        let spatial = vec![
            layer("scanlines", serde_json::json!({ "spacing": 4, "darkness": 0.35, "softness": 0.25 })),
            layer("rgbShift", serde_json::json!({ "redX": 3, "redY": 1, "greenX": 0, "greenY": 0, "blueX": -3, "blueY": -1 })),
            layer("colorBleed", serde_json::json!({ "blur": 4, "delay": 2 })),
            layer("pixelate", serde_json::json!({ "blockSize": 8 })),
        ];
        for case in &spatial {
            let out = apply(case, 0, &base);
            assert_ne!(out, base, "preview must change pixels for {}", case.effect_type);
            assert_eq!(out, apply(case, 0, &base), "preview must be deterministic for {}", case.effect_type);
        }
        let flicker_a = layer("brightnessFlicker", serde_json::json!({
            "amount": 0.4, "frequency": 6, "waveform": "sine", "seed": 7
        }));
        let flicker_out = apply(&flicker_a, 3, &base);
        assert_ne!(flicker_out, base, "flicker must change pixels");
        assert_eq!(flicker_out, apply(&flicker_a, 3, &base), "same seed+frame reproduces flicker");
        assert_ne!(flicker_out, apply(&flicker_a, 4, &base), "frame changes flicker");
        let flicker_b = layer("brightnessFlicker", serde_json::json!({
            "amount": 0.4, "frequency": 6, "waveform": "sine", "seed": 8
        }));
        assert_ne!(flicker_out, apply(&flicker_b, 3, &base), "seed changes flicker");
        for waveform in ["square", "random"] {
            let wf = layer("brightnessFlicker", serde_json::json!({
                "amount": 0.4, "frequency": 30, "waveform": waveform, "seed": 7
            }));
            let out = apply(&wf, 3, &base);
            assert_ne!(out, base, "{waveform} flicker must change pixels");
            assert_eq!(out, apply(&wf, 3, &base), "{waveform} flicker deterministic");
        }
        let jitter_a = layer("jitter", serde_json::json!({
            "amplitudeX": 6, "amplitudeY": 4, "frequency": 8, "seed": 11
        }));
        let jitter_b = layer("jitter", serde_json::json!({
            "amplitudeX": 6, "amplitudeY": 4, "frequency": 8, "seed": 12
        }));
        let frames: Vec<Vec<u8>> = (0..8).map(|f| apply(&jitter_a, f, &base)).collect();
        assert!(frames.iter().any(|out| out != &base), "jitter must change pixels over frames");
        assert_eq!(frames[2], apply(&jitter_a, 2, &base), "same seed+frame reproduces jitter");
        assert_ne!(frames[0], frames[3], "frame changes jitter");
        let other_seed: Vec<Vec<u8>> = (0..8).map(|f| apply(&jitter_b, f, &base)).collect();
        assert!(frames.iter().zip(other_seed.iter()).any(|(a, b)| a != b), "seed changes jitter");
    }

    #[test]
    fn parse_curve_value_accepts_string_elements_like_numbers_and_falls_back() {
        let fallback = [(0.0, 0.0), (0.5, 0.5), (1.0, 1.0)];
        let numeric = serde_json::json!([[0, 0], [0.333333333333, 0.123456789012], [1, 1]]);
        let strings = serde_json::json!([["0", "0"], ["0.333333333333", "0.123456789012"], ["1", "1"]]);
        let objects = serde_json::json!([
            {"x": "0", "y": "0"},
            {"x": "0.333333333333", "y": "0.123456789012"},
            {"x": "1", "y": "1"}
        ]);
        let from_num = super::parse_curve_value(&numeric, &fallback);
        let from_str = super::parse_curve_value(&strings, &fallback);
        assert_eq!(from_num, from_str, "string array must match numeric array");
        assert_eq!(from_str[1], (0.333333333333, 0.123456789012), "micro precision must be preserved");
        assert_eq!(super::parse_curve_value(&objects, &fallback), from_num, "string object coords must match");

        let invalid = serde_json::json!([["bogus", "0.5"], ["0.5", "oops"]]);
        assert_eq!(super::parse_curve_value(&invalid, &fallback), fallback.to_vec(), "invalid strings keep fallback");
        let mixed = serde_json::json!([["0", "0"], ["bogus", "0.5"], ["1", "1"]]);
        assert_eq!(super::parse_curve_value(&mixed, &fallback), vec![(0.0, 0.0), (1.0, 1.0)]);
    }

    #[test]
    fn preview_curves_string_array_matches_numeric_and_export_filter() {
        use montacut_ir::model::{EffectKind, EffectLayer};
        use montacut_media::effect_render::{build_effect_render_plan, EffectRecipeInput, ExportSettingsInput};
        let (w, h) = (64u32, 48u32);
        let base: Vec<u8> = (0..(w * h) as usize)
            .flat_map(|i| {
                let x = (i as u32 % w) as f64 / (w - 1) as f64;
                let y = (i as u32 / w) as f64 / (h - 1) as f64;
                [
                    (20.0 + x * 210.0) as u8,
                    (30.0 + y * 180.0) as u8,
                    (40.0 + (1.0 - x) * 170.0) as u8,
                ]
            })
            .collect();
        let params = serde_json::json!({
            "master": [[0, 0], [0.25, 0.18], [0.75, 0.82], [1, 1]],
            "red": [[0, 0], [0.5, 0.55], [1, 1]],
            "green": [[0, 0], [1, 1]],
            "blue": [[0, 0], [0.5, 0.45], [1, 1]]
        });
        let raw_layer = |params: &serde_json::Value| EffectLayer {
            id: "fx-curves".into(),
            kind: EffectKind::Video,
            effect_type: "curves".into(),
            enabled: true,
            bypass: false,
            params: params.as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.clone())).collect(),
        };
        let string_params: serde_json::Value = params
            .as_object()
            .unwrap()
            .iter()
            .map(|(k, v)| (k.clone(), serde_json::json!(v.as_array().unwrap().iter().map(|p| {
                serde_json::json!([p[0].to_string(), p[1].to_string()])
            }).collect::<Vec<_>>())))
            .collect::<serde_json::Map<_, _>>()
            .into();
        let normalized: EffectLayer = serde_json::from_value(serde_json::json!({
            "id": "fx-curves", "kind": "video", "type": "curves", "enabled": true,
            "params": params
        }))
        .unwrap();
        let apply = |layer: &EffectLayer| -> Vec<u8> {
            let mut rgb = base.clone();
            super::apply_preview_video_effect_stack(&mut rgb, &[layer.clone()], 0, 1, 30.0, w, h, None).unwrap();
            rgb
        };
        let numeric_preview = apply(&raw_layer(&params));
        let string_preview = apply(&raw_layer(&string_params));
        let normalized_preview = apply(&normalized);
        assert_ne!(numeric_preview, base, "numeric curves must change preview");
        assert_eq!(numeric_preview, string_preview, "string arrays must match numeric arrays in preview");
        assert_eq!(numeric_preview, normalized_preview, "normalized EffectLayer params must match raw numeric preview");

        let recipe: EffectRecipeInput = serde_json::from_value(serde_json::json!({
            "clipId": "c1",
            "effectStack": [{
                "id": "fx-curves", "kind": "video", "type": "curves", "enabled": true,
                "params": params
            }]
        }))
        .unwrap();
        let settings = ExportSettingsInput {
            format: "mp4".into(), aspect: None, width: w, height: h, fps: 30,
            fps_num: Some(30), fps_den: Some(1), bitrate_mbps: 8.0,
        };
        let plan = build_effect_render_plan(48_000, &settings, &[recipe]).expect("plan");
        let curves_filter = plan.clip_filters[0].filters.iter()
            .find(|f| f.starts_with("curves="))
            .expect("curves export filter");
        assert!(curves_filter.contains("master='0/0 0.25/0.18 0.75/0.82 1/1'"), "{curves_filter}");

        let root = std::env::temp_dir().join(format!("desktop-curves-parity-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let in_path = root.join("in.rgb");
        let out_path = root.join("out.rgb");
        std::fs::write(&in_path, &base).unwrap();
        let graph = format!("[0:v]format=gbrp,{curves_filter},format=rgb24[out]");
        let output = Command::new(resolve_tool_bin("ffmpeg"))
            .args(["-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s"])
            .arg(format!("{w}x{h}"))
            .arg("-i").arg(&in_path)
            .args(["-filter_complex", &graph, "-map", "[out]", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24"])
            .arg(&out_path)
            .output()
            .expect("spawn ffmpeg");
        assert!(output.status.success(), "ffmpeg failed: {}", String::from_utf8_lossy(&output.stderr));
        let exported = std::fs::read(&out_path).unwrap();
        let _ = std::fs::remove_dir_all(&root);
        let max = exported.iter().zip(normalized_preview.iter())
            .map(|(a, b)| (*a as i32 - *b as i32).abs()).max().unwrap_or(0);
        let mean = mean_abs_diff(&exported, &normalized_preview);
        assert!(max <= 2 && mean <= 0.8, "preview/export curves parity max={max} mean={mean:.3}");
    }

}
