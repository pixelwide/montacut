//! Deterministic effect + export-settings render plan.
//!
//! The editor UI effect recipe (color / style / chroma / sticker / text) and
//! the export settings (format / aspect / resolution / fps / bitrate) are
//! plain JSON, so an AI caller can build the exact same plan through the API
//! without the UI. Same recipe + same settings => same plan and same
//! `plan_hash` (fixed field order, clips sorted by id, fixed decimal
//! formatting). The plan is consumed by `render.rs`: per-clip filters are
//! inserted into each video segment chain and the output stage/encode args
//! are appended to the final graph.

use crate::fade::{fade_frame_count, fade_layer_params, FadeCurve};
use montacut_core::overlap::{
    is_overlap_params, partner_from_params, role_from_params, OverlapRole, OVERLAP_DURATION_KEY,
    OVERLAP_START_KEY,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSettingsInput {
    pub format: String, // "mp4" | "mov" | "gif"
    #[serde(default)]
    pub aspect: Option<String>, // "16:9" | "9:16" | "1:1"
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    /// Optional rational fps override (e.g. 30000/1001). `fps` remains the
    /// integer fallback for legacy callers.
    #[serde(default, alias = "fps_num")]
    pub fps_num: Option<u32>,
    #[serde(default, alias = "fps_den")]
    pub fps_den: Option<u32>,
    #[serde(alias = "bitrate_mbps")]
    pub bitrate_mbps: f64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ColorGradeInput {
    #[serde(default)]
    pub brightness: f64,
    #[serde(default)]
    pub contrast: f64,
    #[serde(default)]
    pub saturation: f64,
    #[serde(default)]
    pub temperature: f64,
    #[serde(default)]
    pub tint: f64,
    #[serde(default)]
    pub lut: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChromaInput {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_key_color")]
    pub key_color: String,
    #[serde(default = "default_tolerance")]
    pub tolerance: f64,
    #[serde(default = "default_edge")]
    pub edge_softness: f64,
    #[serde(default = "default_spill")]
    pub spill: f64,
}
fn default_key_color() -> String {
    "#00ff00".into()
}
fn default_tolerance() -> f64 {
    0.35
}
fn default_edge() -> f64 {
    0.2
}
fn default_spill() -> f64 {
    0.5
}
impl Default for ChromaInput {
    fn default() -> Self {
        Self {
            enabled: false,
            key_color: default_key_color(),
            tolerance: default_tolerance(),
            edge_softness: default_edge(),
            spill: default_spill(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StickerInput {
    #[serde(default)]
    pub label: String,
    #[serde(default = "default_sticker_x")]
    pub x_pct: f64,
    #[serde(default = "default_sticker_y")]
    pub y_pct: f64,
    #[serde(default = "default_one")]
    pub scale: f64,
    #[serde(default)]
    pub rotation: f64,
    #[serde(default = "default_one")]
    pub opacity: f64,
}
fn default_sticker_x() -> f64 {
    82.0
}
fn default_sticker_y() -> f64 {
    16.0
}
fn default_one() -> f64 {
    1.0
}
impl Default for StickerInput {
    fn default() -> Self {
        Self {
            label: String::new(),
            x_pct: default_sticker_x(),
            y_pct: default_sticker_y(),
            scale: 1.0,
            rotation: 0.0,
            opacity: 1.0,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextOverlayInput {
    #[serde(default)]
    pub text: String,
    #[serde(default = "default_text_x")]
    pub x_pct: f64,
    #[serde(default = "default_text_y")]
    pub y_pct: f64,
    #[serde(default = "default_text_size")]
    pub size_px: f64,
    #[serde(default = "default_text_color")]
    pub color: String,
    #[serde(default)]
    pub font: String,
}
fn default_text_x() -> f64 {
    50.0
}
fn default_text_y() -> f64 {
    82.0
}
fn default_text_size() -> f64 {
    42.0
}
fn default_text_color() -> String {
    "#ffffff".into()
}
impl Default for TextOverlayInput {
    fn default() -> Self {
        Self {
            text: String::new(),
            x_pct: default_text_x(),
            y_pct: default_text_y(),
            size_px: default_text_size(),
            color: default_text_color(),
            font: String::new(),
        }
    }
}

/// One clip's effect recipe, byte-compatible with the editor UI JSON
/// (`src/lib/editor/effectPlan.ts` `EffectRecipe`).
/// One non-destructive effect layer (mirrors `montacut_ir::model::EffectLayer`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EffectLayerInput {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub kind: String, // "video" | "audio"
    #[serde(rename = "type", default)]
    pub effect_type: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub bypass: bool,
    #[serde(default)]
    pub params: BTreeMap<String, Value>,
}
fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EffectRecipeInput {
    pub clip_id: String,
    #[serde(default)]
    pub color: ColorGradeInput,
    #[serde(default)]
    pub preset: String,
    #[serde(default)]
    pub preset_strength: f64,
    #[serde(default)]
    pub style: String,
    #[serde(default)]
    pub style_strength: f64,
    #[serde(default)]
    pub chroma: ChromaInput,
    #[serde(default)]
    pub sticker: StickerInput,
    #[serde(default)]
    pub text_overlay: TextOverlayInput,
    /// Ordered non-destructive effect stack. Empty for legacy recipe JSON.
    #[serde(default)]
    pub effect_stack: Vec<EffectLayerInput>,
    /// Clip timeline duration in project frames (filled by the server from
    /// the project clip; needed for video fade-out placement).
    #[serde(default)]
    pub clip_frames: Option<i64>,
    /// Project sequence fps numerator/denominator for video fade frame math.
    #[serde(default)]
    pub fps_num: Option<u32>,
    #[serde(default)]
    pub fps_den: Option<u32>,
    /// Clip timeline range in project frames (filled by the server/project
    /// builder; lets overlap crossfade layers resolve their overlap interval).
    #[serde(default)]
    pub clip_start_frame: Option<i64>,
    #[serde(default)]
    pub clip_end_frame: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ClipEffectFilters {
    pub clip_id: String,
    pub filters: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ClipAudioFilters {
    pub clip_id: String,
    pub filters: Vec<String>,
}

/// Text/sticker overlay rasterized to PNG by the render path (the local
/// ffmpeg build has no drawtext filter; subtitles use the same PNG overlay).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ClipTextOverlay {
    pub clip_id: String,
    pub kind: String, // "text" | "sticker"
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OverlapTransitionPlan {
    pub outgoing_clip_id: String,
    pub incoming_clip_id: String,
    pub kind: String,
    pub start_frame: i64,
    pub end_frame: i64,
    pub duration_frames: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EffectRenderPlan {
    pub format: String,
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    #[serde(default)]
    pub fps_num: u32,
    #[serde(default)]
    pub fps_den: u32,
    pub bitrate_kbps: u32,
    /// Final output filter stage (scale/fps), applied after concat.
    pub output_filter: String,
    /// Encode args appended after the codec args (bitrate cap + container).
    pub encode_args: Vec<String>,
    /// Per-clip filters sorted by clip_id.
    pub clip_filters: Vec<ClipEffectFilters>,
    /// Per-clip audio filters (from audio effect stack layers) sorted by clip_id.
    pub audio_filters: Vec<ClipAudioFilters>,
    /// Text/sticker PNG overlays sorted by (clip_id, kind).
    pub text_overlays: Vec<ClipTextOverlay>,
    /// Resolved overlap-mode crossfade intervals (video/audio).
    #[serde(default)]
    pub overlap_transitions: Vec<OverlapTransitionPlan>,
    /// True when the MP4 video graph must use the overlapping-clip overlay
    /// layout (cross dissolve) instead of the legacy topmost concat layout.
    #[serde(default)]
    pub overlap_video_graph: bool,
    /// PT01 data-driven title plate layers. Empty keeps legacy output identical.
    #[serde(default)]
    pub title_plates: Vec<crate::title_plate::TitlePlatePlate>,
    pub plan_hash: String,
}

impl EffectRenderPlan {
    /// Attaches PT01 title plates and folds their canonical JSON into `plan_hash`.
    /// Empty input leaves the legacy plan hash byte-identical.
    pub fn with_title_plates(
        mut self,
        plates: Vec<crate::title_plate::TitlePlatePlate>,
    ) -> Self {
        if !plates.is_empty() {
            let mut canonical = self.plan_hash.clone();
            canonical.push_str("|tp:");
            if let Ok(json) = serde_json::to_string(&plates) {
                canonical.push_str(&json);
            }
            self.plan_hash = fnv1a_hex(canonical.as_bytes());
        }
        self.title_plates = plates;
        self
    }

    pub fn filters_for_clip(&self, clip_id: &str) -> Option<&[String]> {
        self.clip_filters
            .iter()
            .find(|c| c.clip_id == clip_id)
            .map(|c| c.filters.as_slice())
    }

    pub fn audio_filters_for_clip(&self, clip_id: &str) -> Option<&[String]> {
        self.audio_filters
            .iter()
            .find(|c| c.clip_id == clip_id)
            .map(|c| c.filters.as_slice())
    }
}

fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v.is_finite() {
        v.clamp(lo, hi)
    } else {
        0.0
    }
}

fn f3(v: f64) -> String {
    format!("{:.3}", v)
}

/// Escape a value for an ffmpeg filter argument (drawtext text / lut path).
fn escape_filter_value(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '\\' | '\'' | ':' | ',' | ';' | '[' | ']' | '=' | '%' => {
                out.push('\\');
                out.push(ch);
            }
            _ => out.push(ch),
        }
    }
    out
}

fn preset_grade(preset: &str) -> (f64, f64, f64, f64, f64) {
    // brightness, contrast, saturation, temperature, tint — mirrors effectPlan.ts COLOR_PRESETS
    match preset {
        "따뜻하게" => (0.03, 0.03, 0.08, 0.35, 0.05),
        "차갑게" => (0.0, 0.06, 0.02, -0.35, -0.03),
        "영화처럼" => (-0.03, 0.18, -0.12, -0.08, 0.04),
        "쇼츠용 쨍하게" => (0.05, 0.16, 0.28, 0.05, 0.0),
        "자연스럽게" => (0.02, 0.05, 0.05, 0.0, 0.0),
        _ => (0.0, 0.0, 0.0, 0.0, 0.0),
    }
}

fn style_filters(style: &str, strength: f64) -> Vec<String> {
    let k = clamp(strength, 0.0, 1.0);
    if k <= 0.0 {
        return Vec::new();
    }
    match style {
        "흑백" => vec![format!("hue=s={}", f3(1.0 - k))],
        "빈티지" => vec![
            format!(
                "colorchannelmixer=rr={}:rg={}:rb={}:gr={}:gg={}:gb={}:br={}:bg={}:bb={}",
                f3(1.0 - 0.107 * k),
                f3(0.769 * k),
                f3(0.189 * k),
                f3(0.349 * k),
                f3(1.0 - 0.314 * k),
                f3(0.168 * k),
                f3(0.272 * k),
                f3(0.534 * k),
                f3(1.0 - 0.869 * k)
            ),
            format!("vignette=angle={}", f3(0.6 * k)),
        ],
        "필름" => vec![
            format!("noise=alls={}:allf=t", (18.0 * k).round() as i64),
            format!("vignette=angle={}", f3(0.45 * k)),
        ],
        "90년대" => vec![
            format!("noise=alls={}:allf=t+u", (26.0 * k).round() as i64),
            format!("eq=saturation={}", f3(1.0 - 0.25 * k)),
        ],
        "텔레비전" => vec![
            format!("hue=h={}", f3(8.0 * k)),
            format!("eq=contrast={}", f3(1.0 + 0.12 * k)),
        ],
        "네온" => vec![
            format!("eq=saturation={}:contrast={}", f3(1.0 + 0.5 * k), f3(1.0 + 0.1 * k)),
            format!("unsharp=5:5:{}", f3(0.8 * k)),
        ],
        _ => Vec::new(),
    }
}

fn param_f64(params: &BTreeMap<String, Value>, keys: &[&str], default: f64) -> f64 {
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

fn param_str(params: &BTreeMap<String, Value>, keys: &[&str], default: &str) -> String {
    for key in keys {
        if let Some(v) = params.get(*key) {
            if let Some(s) = v.as_str() {
                return s.to_string();
            }
            if let Some(n) = v.as_f64() {
                return format!("{n}");
            }
            if let Some(b) = v.as_bool() {
                return if b { "true".into() } else { "false".into() };
            }
        }
    }
    default.to_string()
}

fn param_bool(params: &BTreeMap<String, Value>, keys: &[&str], default: bool) -> bool {
    for key in keys {
        if let Some(v) = params.get(*key) {
            if let Some(b) = v.as_bool() {
                return b;
            }
            if let Some(s) = v.as_str() {
                match s.trim().to_ascii_lowercase().as_str() {
                    "true" | "1" | "on" | "yes" => return true,
                    "false" | "0" | "off" | "no" => return false,
                    _ => {}
                }
            }
            if let Some(n) = v.as_f64() {
                return n != 0.0;
            }
        }
    }
    default
}

fn layer_active(layer: &EffectLayerInput) -> bool {
    layer.enabled && !layer.bypass
}

fn layer_kind_is_audio(layer: &EffectLayerInput) -> bool {
    layer.kind.eq_ignore_ascii_case("audio")
}

fn color_filters(
    brightness: f64,
    contrast: f64,
    saturation: f64,
    temperature: f64,
    tint: f64,
    lut: &str,
) -> Vec<String> {
    let brightness = clamp(brightness, -1.0, 1.0);
    let contrast = clamp(contrast, -1.0, 1.0);
    let saturation = clamp(saturation, -2.0, 2.0);
    let temperature = clamp(temperature, -1.0, 1.0);
    let tint = clamp(tint, -1.0, 1.0);
    let mut plan = vec![format!(
        "eq=brightness={}:contrast={}:saturation={}",
        f3(brightness),
        f3(1.0 + contrast),
        f3((1.0 + saturation).max(0.0))
    )];
    if temperature != 0.0 {
        plan.push(format!(
            "colortemperature=temperature={}",
            (6500.0 - temperature * 2500.0).round() as i64
        ));
    }
    if tint != 0.0 {
        plan.push(format!("hue=h={}", f3(tint * 12.0)));
    }
    if !lut.trim().is_empty() {
        plan.push(format!("lut3d=file={}", escape_filter_value(lut.trim())));
    }
    plan
}

/// Deterministic ffmpeg filter list for one legacy recipe (render path).
pub fn base_recipe_filters(r: &EffectRecipeInput) -> Vec<String> {
    let (pb, pc, ps, pt, ptint) = preset_grade(&r.preset);
    let k = clamp(r.preset_strength, 0.0, 1.0);
    let mut plan = color_filters(
        r.color.brightness + pb * k,
        r.color.contrast + pc * k,
        r.color.saturation + ps * k,
        r.color.temperature + pt * k,
        r.color.tint + ptint * k,
        &r.color.lut,
    );
    if r.chroma.enabled {
        let key = r.chroma.key_color.trim().trim_start_matches('#');
        plan.push(format!(
            "chromakey=0x{}:{}:{}",
            if key.is_empty() { "00ff00" } else { key },
            f3(clamp(r.chroma.tolerance, 0.0, 1.0)),
            f3(clamp(r.chroma.edge_softness, 0.0, 1.0))
        ));
        let spill = clamp(r.chroma.spill, 0.0, 1.0);
        if spill > 0.0 {
            plan.push(format!("despill=type=green:mix={}:expand=0", f3(spill)));
        }
    }
    plan.extend(style_filters(&r.style, r.style_strength));
    plan
}


fn fmt_fixed(v: f64, digits: usize) -> String {
    let v = if v == 0.0 { 0.0 } else { v };
    format!("{:.*}", digits, v)
}

fn value_u32(v: &Value) -> Option<u32> {
    if let Some(n) = v.as_f64() {
        if n.is_finite() && n >= 0.0 { return Some(n.round() as u32); }
    }
    if let Some(s) = v.as_str() {
        if let Ok(n) = s.trim().parse::<f64>() {
            if n.is_finite() && n >= 0.0 { return Some(n.round() as u32); }
        }
    }
    None
}

const DEFAULT_GRAIN_SEED: u32 = 1;

fn layer_seed(params: &BTreeMap<String, Value>) -> u32 {
    if let Some(v) = params.get("seed") {
        if let Some(d) = value_u32(v) { return d; }
    }
    if let Some(meta) = params.get("__fx01").and_then(|m| m.get("seed")).and_then(value_u32) {
        if meta != 0 { return meta; }
    }
    DEFAULT_GRAIN_SEED
}

fn normalize_curve_points(raw: &Value, fallback: &[(f64, f64)]) -> Vec<(f64, f64)> {
    let mut pts: Vec<(f64, f64)> = Vec::new();
    match raw {
        Value::String(s) => {
            for tok in s.split_whitespace() {
                let mut it = tok.split('/');
                let x = it.next().and_then(|v| v.parse::<f64>().ok());
                let y = it.next().and_then(|v| v.parse::<f64>().ok());
                if let (Some(x), Some(y)) = (x, y) {
                    if x.is_finite() && y.is_finite() {
                        pts.push((x.clamp(0.0, 1.0), y.clamp(0.0, 1.0)));
                    }
                }
            }
        }
        Value::Array(items) => {
            for item in items {
                let pair = match item {
                    Value::Array(a) => {
                        let x = a.first().and_then(value_f64);
                        let y = a.get(1).and_then(value_f64);
                        match (x, y) { (Some(x), Some(y)) => Some((x, y)), _ => None }
                    }
                    Value::Object(o) => {
                        let x = o.get("x").and_then(value_f64);
                        let y = o.get("y").and_then(value_f64);
                        match (x, y) { (Some(x), Some(y)) => Some((x, y)), _ => None }
                    }
                    _ => None,
                };
                if let Some((x, y)) = pair {
                    if x.is_finite() && y.is_finite() {
                        pts.push((x.clamp(0.0, 1.0), y.clamp(0.0, 1.0)));
                    }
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

fn curve_param(params: &BTreeMap<String, Value>, key: &str) -> Vec<(f64, f64)> {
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
            return normalize_curve_points(v, fallback);
        }
    }
    fallback.to_vec()
}

fn curve_coord_string(v: f64) -> String {
    let v = if v == 0.0 { 0.0 } else { v };
    format!("{}", v)
}

fn curve_points_string(points: &[(f64, f64)]) -> String {
    points.iter().map(|(x, y)| format!("{}/{}", curve_coord_string(*x), curve_coord_string(*y))).collect::<Vec<_>>().join(" ")
}

fn curves_filter(params: &BTreeMap<String, Value>) -> String {
    let master = curve_param(params, "master");
    let red = curve_param(params, "red");
    let green = curve_param(params, "green");
    let blue = curve_param(params, "blue");
    format!(
        "curves=master='{}':red='{}':green='{}':blue='{}':interp=pchip",
        curve_points_string(&master),
        curve_points_string(&red),
        curve_points_string(&green),
        curve_points_string(&blue)
    )
}

fn lift_gamma_gain_values(params: &BTreeMap<String, Value>) -> ([f64; 3], [f64; 3], [f64; 3]) {
    let read_triple = |base: &str, scalar_default: f64, array_key: &str| -> [f64; 3] {
        let arr = params.get(array_key).and_then(|v| v.as_array());
        let scalar = param_f64(params, &[base, &format!("{base}_master")], scalar_default);
        let mut out = [scalar; 3];
        for (i, ch) in ["R", "G", "B"].iter().enumerate() {
            let mut found = false;
            if let Some(a) = arr {
                if let Some(n) = a.get(i).and_then(value_f64) { out[i] = n; found = true; }
            }
            if !found {
                let flat_keys = [format!("{base}{ch}"), format!("{base}_{}", ch.to_ascii_lowercase())];
                for k in flat_keys.iter().map(String::as_str) {
                    if let Some(v) = params.get(k) {
                        if let Some(n) = value_f64(v) { out[i] = n; break; }
                    }
                }
            }
        }
        out
    };
    let lift = read_triple("lift", 0.0, "lift").map(|v| clamp(v, -1.0, 1.0));
    let gamma = read_triple("gamma", 1.0, "gamma").map(|v| clamp(v, 0.1, 3.0));
    let gain = read_triple("gain", 1.0, "gain").map(|v| clamp(v, 0.0, 3.0));
    (lift, gamma, gain)
}

fn lift_gamma_gain_filter(params: &BTreeMap<String, Value>) -> String {
    let (lift, gamma, gain) = lift_gamma_gain_values(params);
    let mid = gamma.map(|v| clamp(v - 1.0, -1.0, 1.0));
    let high = gain.map(|v| clamp(v - 1.0, -1.0, 1.0));
    format!(
        "colorbalance=rs={}:gs={}:bs={}:rm={}:gm={}:bm={}:rh={}:gh={}:bh={}",
        f3(lift[0]), f3(lift[1]), f3(lift[2]),
        f3(mid[0]), f3(mid[1]), f3(mid[2]),
        f3(high[0]), f3(high[1]), f3(high[2])
    )
}

fn normalize_hex_rgb(raw: &str, fallback: [f64; 3]) -> [f64; 3] {
    let s = raw.trim().trim_start_matches('#');
    if s.len() != 6 || !s.bytes().all(|b| b.is_ascii_hexdigit()) {
        return fallback;
    }
    let n = u32::from_str_radix(s, 16).unwrap_or(0);
    [((n >> 16) & 255) as f64, ((n >> 8) & 255) as f64, (n & 255) as f64]
}

fn glow_like_filter(kind: &str, params: &BTreeMap<String, Value>) -> Option<String> {
    let (def_thr, def_radius, def_strength) = if kind == "halation" { (0.65, 12.0, 0.35) } else { (0.6, 16.0, 0.4) };
    let threshold = clamp(param_f64(params, &["threshold"], def_thr), 0.0, 0.99);
    let radius = clamp(param_f64(params, &["radius"], def_radius), 0.0, 100.0);
    let strength = clamp(param_f64(params, &["strength"], def_strength), 0.0, 1.0);
    if strength <= 0.0 { return None; }
    let tint = if kind == "halation" {
        normalize_hex_rgb(&param_str(params, &["color"], "#ff5a2e"), [255.0, 90.0, 46.0])
    } else {
        [255.0, 255.0, 255.0]
    };
    let denom = ((1.0 - threshold) * 255.0).max(1e-6);
    let thr255 = threshold * 255.0;
    let expr = |k: usize| -> String {
        format!("clip((val-{})/{},0,1)*{}", fmt_fixed(thr255, 6), fmt_fixed(denom, 6), fmt_fixed(tint[k], 6))
    };
    Some(format!(
        "format=gbrp,split=2[fx3_a][fx3_b];[fx3_b]lutrgb=r='{}':g='{}':b='{}',gblur=sigma={}[fx3_g];[fx3_a][fx3_g]blend=all_mode=screen:all_opacity={}[fx3_out]",
        expr(0), expr(1), expr(2), fmt_fixed(radius, 6), fmt_fixed(strength, 6)
    ))
}

fn grain_noise_expr(cell: usize, seed: u32, phase: usize) -> String {
    let gx = if cell == 1 { "X".to_string() } else { format!("floor(X/{cell})") };
    let gy = if cell == 1 { "Y".to_string() } else { format!("floor(Y/{cell})") };
    format!(
        "mod(abs(sin(({}+{}*0.017+{}*7.13)*12.9898+({}+{}*0.013+N*0.371)*78.233)*43758.5453),1)*2-1",
        gx, seed, phase, gy, seed
    )
}

fn grain_shaped_expr(cell: usize, seed: u32, phase: usize, roughness: f64, slot: usize) -> String {
    let n = grain_noise_expr(cell, seed, phase);
    format!("st({},{})*(1+{}*(abs(ld({}))-0.5))", slot, n, fmt_fixed(roughness, 6), slot)
}

fn join_grain_terms(terms: &[String]) -> String {
    let joined = terms.iter().filter(|t| !t.is_empty()).cloned().collect::<Vec<_>>().join("+");
    joined.replace("+-", "-")
}

fn grain_filters(params: &BTreeMap<String, Value>) -> Vec<String> {
    // FX03 schema default strength is 0.2 (fx03-primitives.mjs). A legacy
    // preset layer keeps its preset strength, and an explicit preset
    // (including "off") without strength stays off.
    let preset = param_str(params, &["preset"], "");
    let default_strength = match preset.as_str() {
        "editorial" => 0.34,
        "subtle" => 0.18,
        "" if !params.contains_key("preset") => 0.2,
        _ => 0.0,
    };
    let strength = clamp(param_f64(params, &["strength", "amount"], default_strength), 0.0, 1.0);
    let extended = ["size", "roughness", "luma", "chroma", "seed"].iter().any(|k| params.contains_key(*k));
    if !extended {
        if strength <= 0.0 { return Vec::new(); }
        return vec![format!("noise=alls={}:allf=t", (strength * 60.0).round() as i64)];
    }
    let size = clamp(param_f64(params, &["size"], 0.35), 0.0, 1.0);
    let roughness = clamp(param_f64(params, &["roughness"], 0.5), 0.0, 1.0);
    let luma = clamp(param_f64(params, &["luma"], 1.0), 0.0, 1.0);
    let chroma = clamp(param_f64(params, &["chroma"], 0.0), 0.0, 1.0);
    let seed = layer_seed(params);
    let amp = strength * 60.0;
    let luma_amp = amp * luma;
    let chroma_amp = amp * chroma;
    if amp <= 0.0 || (luma_amp <= 0.0 && chroma_amp <= 0.0) { return Vec::new(); }
    let cell = (size * 4.0).round().clamp(1.0, 4.0) as usize;
    let shaped = |phase: usize, slot: usize| grain_shaped_expr(cell, seed, phase, roughness, slot);
    let luma_term = if luma_amp > 0.0 { format!("{}*{}", fmt_fixed(luma_amp, 6), shaped(0, 0)) } else { String::new() };
    let red_chroma = if chroma_amp > 0.0 { format!("{}*{}", fmt_fixed(chroma_amp * 0.5, 6), shaped(1, 1)) } else { String::new() };
    let blue_chroma = if chroma_amp > 0.0 { format!("{}*{}", fmt_fixed(chroma_amp * 0.5, 6), shaped(2, 1)) } else { String::new() };
    let green_chroma = if chroma_amp > 0.0 {
        format!("-{}*({}+{})", fmt_fixed(chroma_amp * 0.5, 6), shaped(1, 1), shaped(2, 2))
    } else { String::new() };
    let r_expr = format!("clip(r(X,Y)+{},0,255)", join_grain_terms(&[luma_term.clone(), red_chroma]));
    let g_expr = format!("clip(g(X,Y)+{},0,255)", join_grain_terms(&[luma_term.clone(), green_chroma]));
    let b_expr = format!("clip(b(X,Y)+{},0,255)", join_grain_terms(&[luma_term, blue_chroma]));
    vec![format!("geq=r='{r_expr}':g='{g_expr}':b='{b_expr}'")]
}

fn vignette_filters(params: &BTreeMap<String, Value>) -> Vec<String> {
    let extended = ["amount", "midpoint", "roundness", "feather"].iter().any(|k| params.contains_key(*k));
    if !extended {
        let angle = clamp(param_f64(params, &["angle", "strength"], 0.5), 0.0, 1.5);
        return vec![format!("vignette=angle={}", f3(angle))];
    }
    let amount = clamp(param_f64(params, &["amount", "angle", "strength"], 0.5), 0.0, 1.5);
    if amount <= 0.0 { return Vec::new(); }
    let midpoint = clamp(param_f64(params, &["midpoint"], 0.5), 0.0, 1.0);
    let roundness = clamp(param_f64(params, &["roundness"], 0.0), -1.0, 1.0);
    let feather = clamp(param_f64(params, &["feather"], 0.5), 0.0, 1.0);
    let exponent = 2.0 - roundness;
    let inner = midpoint * 0.9;
    let span = ((1.0 - inner) * feather).max(0.001);
    let k = amount * 0.55;
    let nx = "(2*X/W-1)";
    let ny = "(2*Y/H-1)";
    let d = format!(
        "pow((pow(abs({}),{})+pow(abs({}),{}))/2,{})",
        nx, fmt_fixed(exponent, 6), ny, fmt_fixed(exponent, 6), fmt_fixed(1.0 / exponent, 6)
    );
    let t = format!("st(0,clip(({}-{})/{},0,1))", d, fmt_fixed(inner, 6), fmt_fixed(span, 6));
    let factor = format!("(1-{}*({}*ld(0)*(3-2*ld(0))))", fmt_fixed(k, 6), t);
    let expr = |c: &str| format!("clip({}(X,Y)*{},0,255)", c, factor);
    vec![format!("geq=r='{}':g='{}':b='{}'", expr("r"), expr("g"), expr("b"))]
}

fn scanlines_filters(params: &BTreeMap<String, Value>) -> Vec<String> {
    let spacing = param_f64(params, &["spacing"], 4.0).round().clamp(2.0, 16.0) as i64;
    let darkness = clamp(param_f64(params, &["darkness"], 0.35), 0.0, 1.0);
    let softness = clamp(param_f64(params, &["softness"], 0.25), 0.0, 1.0);
    if darkness <= 0.0 { return Vec::new(); }
    let half_span = 0.5 + softness * 1.5;
    let mod_y = format!("mod(Y,{spacing})");
    let mask = format!("clip(1-min({mod_y},{spacing}-{mod_y})/{},0,1)", fmt_fixed(half_span, 6));
    let factor = format!("(1-{}*{})", fmt_fixed(darkness, 6), mask);
    let expr = |c: &str| format!("clip({c}(X,Y)*{factor},0,255)");
    vec![format!("geq=r='{}':g='{}':b='{}'", expr("r"), expr("g"), expr("b"))]
}

fn rgb_shift_filters(params: &BTreeMap<String, Value>) -> Vec<String> {
    let read = |key: &str, default: f64| -> i64 {
        clamp(param_f64(params, &[key], default), -50.0, 50.0).round() as i64
    };
    let rx = read("redX", 2.0);
    let ry = read("redY", 0.0);
    let gx = read("greenX", 0.0);
    let gy = read("greenY", 0.0);
    let bx = read("blueX", -2.0);
    let by = read("blueY", 0.0);
    if rx == 0 && ry == 0 && gx == 0 && gy == 0 && bx == 0 && by == 0 {
        return Vec::new();
    }
    vec![format!("rgbashift=rh={rx}:rv={ry}:gh={gx}:gv={gy}:bh={bx}:bv={by}:edge=smear")]
}

fn color_bleed_filters(params: &BTreeMap<String, Value>) -> Vec<String> {
    let blur = clamp(param_f64(params, &["blur"], 4.0), 0.0, 12.0);
    let delay = clamp(param_f64(params, &["delay"], 2.0), -24.0, 24.0).round() as i64;
    let radius = blur.round() as i64;
    if radius <= 0 && delay == 0 { return Vec::new(); }
    let mut terms: Vec<(i64, String)> = Vec::new();
    let mut total = 0i64;
    for k in -radius..=radius {
        let weight = radius + 1 - k.abs();
        total += weight;
        let offset = k - delay;
        let x = if offset == 0 {
            "X".to_string()
        } else if offset > 0 {
            format!("X+{offset}")
        } else {
            format!("X-{}", -offset)
        };
        terms.push((weight, format!("clip({x},0,W-1)")));
    }
    let sum = |ch: &str| -> String {
        terms.iter().map(|(w, q)| format!("{w}*{ch}({q},Y)")).collect::<Vec<_>>().join("+")
    };
    let sr = sum("r");
    let sg = sum("g");
    let sb = sum("b");
    let y0 = "(0.2126*r(X,Y)+0.7152*g(X,Y)+0.0722*b(X,Y))";
    let ysum = format!("(0.2126*({sr})+0.7152*({sg})+0.0722*({sb}))");
    let expr = |s: &str| format!("clip({y0}+(({s})-{ysum})/{total},0,255)");
    vec![format!("geq=r='{}':g='{}':b='{}'", expr(&sr), expr(&sg), expr(&sb))]
}

fn pixelate_filters(params: &BTreeMap<String, Value>) -> Vec<String> {
    let block_size = clamp(param_f64(params, &["blockSize"], 8.0), 1.0, 64.0).round() as i64;
    if block_size <= 1 { return Vec::new(); }
    vec![format!("pixelize=w={block_size}:h={block_size}:mode=avg")]
}

fn fx04_temporal_value_expr(
    seed: u32,
    phase_id: i32,
    frequency: f64,
    fps: f64,
    waveform: &str,
    frame_expr: &str,
) -> String {
    let freq = clamp(frequency, 0.1, 30.0);
    let rate = if fps.is_finite() && fps > 0.0 { fps } else { 30.0 };
    let s = (seed % 65537) as f64;
    let raw_phase = crate::fx04::seeded_phase(seed, phase_id);
    let w = format!("(2*PI*{}*{}/{})", fmt_fixed(freq, 6), frame_expr, fmt_fixed(rate, 6));
    match waveform {
        "square" => format!("if(gte(sin({w}+{}),0),1,-1)", fmt_fixed(raw_phase, 6)),
        "random" => {
            let bucket = format!("floor({frame_expr}*{}/{})", fmt_fixed(freq, 6), fmt_fixed(rate, 6));
            let seed_term = fmt_fixed(s * 0.017 + phase_id as f64 * 7.13, 6);
            format!("mod(abs(sin(({bucket}+{seed_term})*12.9898)*43758.5453),1)*2-1")
        }
        _ => format!(
            "0.6*sin({w}+{})+0.3*sin(2*{w}+{})+0.1*sin(3*{w}+{})",
            fmt_fixed(raw_phase, 6),
            fmt_fixed(raw_phase * 0.7, 6),
            fmt_fixed(raw_phase * 1.3, 6)
        ),
    }
}

fn brightness_flicker_filters(params: &BTreeMap<String, Value>, fps: f64) -> Vec<String> {
    let amount = clamp(param_f64(params, &["amount"], 0.15), 0.0, 1.0);
    let frequency = clamp(param_f64(params, &["frequency"], 4.0), 0.1, 30.0);
    let raw_waveform = param_str(params, &["waveform"], "sine");
    let waveform = if matches!(raw_waveform.as_str(), "sine" | "square" | "random") {
        raw_waveform
    } else {
        "sine".to_string()
    };
    if amount <= 0.0 { return Vec::new(); }
    let seed = layer_seed(params);
    let temp = fx04_temporal_value_expr(seed, 1, frequency, fps, &waveform, "N");
    let factor = format!("(1+{}*({temp}))", fmt_fixed(amount, 6));
    let expr = |c: &str| format!("clip({c}(X,Y)*{factor},0,255)");
    vec![format!("geq=r='{}':g='{}':b='{}'", expr("r"), expr("g"), expr("b"))]
}

fn jitter_filters(params: &BTreeMap<String, Value>, fps: f64) -> Vec<String> {
    let amp_x = clamp(param_f64(params, &["amplitudeX"], 4.0), 0.0, 50.0);
    let amp_y = clamp(param_f64(params, &["amplitudeY"], 3.0), 0.0, 50.0);
    let frequency = clamp(param_f64(params, &["frequency"], 4.0), 0.1, 30.0);
    if amp_x <= 0.0 && amp_y <= 0.0 { return Vec::new(); }
    let seed = layer_seed(params);
    let dx = if amp_x > 0.0 {
        format!(
            "floor({}*({})+0.5)",
            fmt_fixed(amp_x, 6),
            fx04_temporal_value_expr(seed, 2, frequency, fps, "sine", "N")
        )
    } else {
        "0".to_string()
    };
    let dy = if amp_y > 0.0 {
        format!(
            "floor({}*({})+0.5)",
            fmt_fixed(amp_y, 6),
            fx04_temporal_value_expr(seed, 3, frequency, fps, "sine", "N")
        )
    } else {
        "0".to_string()
    };
    let x_expr = if dx == "0" { "X".to_string() } else { format!("clip(X-({dx}),0,W-1)") };
    let y_expr = if dy == "0" { "Y".to_string() } else { format!("clip(Y-({dy}),0,H-1)") };
    let expr = |c: &str| format!("{c}({x_expr},{y_expr})");
    vec![format!("geq=r='{}':g='{}':b='{}'", expr("r"), expr("g"), expr("b"))]
}

fn stack_video_layer_filters(layer: &EffectLayerInput, clip_frames: usize, fps: f64) -> Result<Vec<String>, String> {
    if layer_kind_is_audio(layer) || !layer_active(layer) {
        return Ok(Vec::new());
    }
    let ty = layer.effect_type.trim();
    let p = &layer.params;
    if ty == "fade" && is_overlap_params(p) {
        // Overlap cross dissolve is composited by the video graph / preview
        // blender, not as a black fade on each clip.
        return Ok(Vec::new());
    }
    let out = match ty {
        "color" | "colorCorrect" | "colorGrade" | "colorAdjust" => color_filters(
            param_f64(p, &["brightness"], 0.0),
            param_f64(p, &["contrast"], 0.0),
            param_f64(p, &["saturation"], 0.0),
            param_f64(p, &["temperature"], 0.0),
            param_f64(p, &["tint"], 0.0),
            &param_str(p, &["lut"], ""),
        ),
        "brightness" => color_filters(param_f64(p, &["value", "brightness"], 0.0), 0.0, 0.0, 0.0, 0.0, ""),
        "contrast" => color_filters(0.0, param_f64(p, &["value", "contrast"], 0.0), 0.0, 0.0, 0.0, ""),
        "saturation" => color_filters(0.0, 0.0, param_f64(p, &["value", "saturation"], 0.0), 0.0, 0.0, ""),
        "temperature" => color_filters(0.0, 0.0, 0.0, param_f64(p, &["value", "temperature"], 0.0), 0.0, ""),
        "lut" => crate::lut::lut_filters_for_params(p, None).map_err(|e| e.to_string())?,
        "skinGuard" => {
            if !param_bool(p, &["enabled"], true) {
                return Ok(Vec::new());
            }
            let level = param_str(p, &["level"], "standard");
            let default_strength = if level == "strong" { 0.65 } else { 0.35 };
            let strength = clamp(param_f64(p, &["strength"], default_strength), 0.0, 1.0);
            if strength > 0.0 {
                vec![format!(
                    "colortemperature=temperature={}",
                    (6500.0 - strength * 0.10 * 2500.0).round() as i64
                )]
            } else {
                Vec::new()
            }
        }
        "grain" => grain_filters(p),
        "liftGammaGain" | "liftGammaGainCurves" => vec![lift_gamma_gain_filter(p)],
        "curves" => vec![curves_filter(p)],
        "halation" | "glow" => glow_like_filter(ty, p).into_iter().collect(),
        "scanlines" => scanlines_filters(p),
        "rgbShift" => rgb_shift_filters(p),
        "colorBleed" => color_bleed_filters(p),
        "brightnessFlicker" => brightness_flicker_filters(p, fps),
        "jitter" => jitter_filters(p, fps),
        "pixelate" => pixelate_filters(p),
        "style" | "look" => {
            let style = param_str(p, &["style", "name", "look"], "");
            let strength = param_f64(p, &["strength", "styleStrength", "style_strength"], 1.0);
            style_filters(&style, strength)
        }
        "chromaKey" | "chroma" => {
            if !param_bool(p, &["enabled"], true) {
                return Ok(Vec::new());
            }
            let key = param_str(p, &["keyColor", "key_color", "color"], "#00ff00");
            let key = key.trim().trim_start_matches('#');
            let tolerance = param_f64(p, &["tolerance"], 0.35);
            let edge = param_f64(p, &["edgeSoftness", "edge_softness"], 0.2);
            let spill = param_f64(p, &["spill"], 0.5);
            let mut out = vec![format!(
                "chromakey=0x{}:{}:{}",
                if key.is_empty() { "00ff00" } else { key },
                f3(clamp(tolerance, 0.0, 1.0)),
                f3(clamp(edge, 0.0, 1.0))
            )];
            if spill > 0.0 {
                out.push(format!("despill=type=green:mix={}:expand=0", f3(clamp(spill, 0.0, 1.0))));
            }
            out
        }
        "sharpen" => {
            let amount = clamp(param_f64(p, &["amount", "strength"], 0.4), 0.0, 5.0);
            vec![format!("unsharp=5:5:{}", f3(amount))]
        }
        "blur" => {
            let radius = clamp(param_f64(p, &["radius", "strength", "sigma"], 5.0), 0.0, 100.0);
            vec![format!("gblur=sigma={}", f3(radius))]
        }
        "noiseReduce" | "denoise" => {
            let strength = clamp(param_f64(p, &["strength"], 0.3), 0.0, 1.0);
            vec![format!(
                "hqdn3d={}:{}:{}:{}",
                f3(1.0 + strength * 4.0),
                f3(1.0 + strength * 3.0),
                f3(2.0 + strength * 6.0),
                f3(2.0 + strength * 5.0)
            )]
        }
        "vignette" => vignette_filters(p),
        "mvBeatPunch" => {
            // Stable zoom envelope: one zoompan output frame for each input
            // frame. The persisted clip-local event plan is shared by preview
            // and export, so no beat analysis is repeated during rendering.
            let events = param_array(p, &["events"]).map(Vec::as_slice).unwrap_or(&[]);
            if events.is_empty() {
                return Ok(Vec::new());
            }
            let width = param_f64(p, &["width"], 1920.0).clamp(16.0, 16384.0).round() as u32;
            let height = param_f64(p, &["height"], 1080.0).clamp(16.0, 16384.0).round() as u32;
            let render_fps = param_f64(p, &["fps"], fps).clamp(1.0, 240.0);
            let mut terms = Vec::with_capacity(events.len());
            for event in events {
                let number = |key: &str, default: f64| event.get(key).and_then(value_f64).unwrap_or(default);
                let frame = number("frame", 0.0).max(0.0).round() as i64;
                let attack = number("attackFrames", 1.0).max(1.0).round() as i64;
                let release = number("releaseFrames", (attack + 1) as f64)
                    .max((attack + 1) as f64).round() as i64;
                let peak = number("peakScale", 1.0).clamp(1.0, 1.1);
                let start = frame - attack;
                let end = frame + release;
                terms.push(format!(
                    "if(between(on,{start},{frame}),1+({})*(on-{start})/{attack},if(between(on,{frame},{end}),1+({})*({end}-on)/{release},1))",
                    f3(peak - 1.0), f3(peak - 1.0)
                ));
            }
            let zoom = terms.join("*");
            vec![format!(
                "zoompan=z='{zoom}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s={width}x{height}:fps={}",
                f3(render_fps)
            )]
        }
        "fade" => {
            if clip_frames == 0 || fps <= 0.0 {
                return Ok(Vec::new());
            }
            let (in_sec, out_sec, curve) = fade_layer_params(p);
            let in_frames = fade_frame_count(in_sec, fps, clip_frames);
            let out_frames = fade_frame_count(out_sec, fps, clip_frames);
            if in_frames == 0 && out_frames == 0 {
                return Ok(Vec::new());
            }
            match curve {
                FadeCurve::Linear => {
                    let mut out = Vec::new();
                    if in_frames > 0 {
                        out.push(format!(
                            "fade=t=in:start_frame=0:nb_frames={in_frames}:color=black"
                        ));
                    }
                    if out_frames > 0 {
                        let start = clip_frames.saturating_sub(out_frames);
                        out.push(format!(
                            "fade=t=out:start_frame={start}:nb_frames={out_frames}:color=black"
                        ));
                    }
                    out
                }
                FadeCurve::Smooth => {
                    let mut factor = String::from("1");
                    if in_frames > 0 {
                        factor.push_str(&format!(
                            "*if(lt(N,{in_frames}),sin(PI/2*N/{in_frames}),1)"
                        ));
                    }
                    if out_frames > 0 {
                        let start = clip_frames.saturating_sub(out_frames);
                        factor.push_str(&format!(
                            "*if(gte(N,{start}),sin(PI/2*({clip_frames}-N)/{out_frames}),1)"
                        ));
                    }
                    let lum = format!("16+(lum(X,Y)-16)*{factor}");
                    let cb = format!("128+(cb(X,Y)-128)*{factor}");
                    let cr = format!("128+(cr(X,Y)-128)*{factor}");
                    vec![format!("geq=lum='{lum}':cb='{cb}':cr='{cr}'")]
                }
            }
        }
        "overlay" => Vec::new(),
        // sticker/text render as PNG overlays in build_effect_render_plan
        _ => Vec::new(),
    };
    Ok(out)
}

fn param_array<'a>(
    params: &'a BTreeMap<String, Value>,
    keys: &[&str],
) -> Option<&'a Vec<Value>> {
    for key in keys {
        if let Some(Value::Array(items)) = params.get(*key) {
            return Some(items);
        }
    }
    None
}

fn value_f64(v: &Value) -> Option<f64> {
    if let Some(n) = v.as_f64() {
        return Some(n);
    }
    v.as_str().and_then(|s| s.trim().parse::<f64>().ok())
}

fn value_f64_key(obj: &serde_json::Map<String, Value>, keys: &[&str], default: f64) -> f64 {
    for key in keys {
        if let Some(v) = obj.get(*key) {
            if let Some(n) = value_f64(v) {
                return n;
            }
        }
    }
    default
}

fn normalize_volume_keyframes(items: &[Value]) -> Vec<(f64, f64, bool)> {
    let mut out: Vec<(f64, f64, bool)> = Vec::new();
    for item in items {
        let Some(obj) = item.as_object() else { continue };
        let time_ms = value_f64_key(obj, &["timeMs", "time_ms", "time"], 0.0).max(0.0);
        let db = value_f64_key(obj, &["db", "gainDb", "gain_db", "gain"], 0.0).clamp(-60.0, 12.0);
        let smooth = obj
            .get("easing")
            .and_then(|v| v.as_str())
            .is_some_and(|s| s.eq_ignore_ascii_case("smooth"));
        out.push((time_ms, db, smooth));
    }
    out.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    let mut dedup: Vec<(f64, f64, bool)> = Vec::new();
    for kf in out {
        if let Some(last) = dedup.last_mut() {
            if (last.0 - kf.0).abs() < 1e-9 {
                *last = kf;
                continue;
            }
        }
        dedup.push(kf);
    }
    dedup
}

fn volume_keyframe_expression(items: &[Value]) -> Option<String> {
    let ks = normalize_volume_keyframes(items);
    if ks.is_empty() {
        return None;
    }
    if ks.len() == 1 {
        return Some(format!("pow(10,0.05*{})", f3(ks[0].1)));
    }
    let mut expr = f3(ks[ks.len() - 1].1);
    for i in (0..ks.len() - 1).rev() {
        let (t0, db0, smooth) = ks[i];
        let (t1, db1, _) = ks[i + 1];
        let dt = (t1 - t0).max(1e-9);
        let u = format!("((t*1000-{})/{})", f3(t0), f3(dt));
        let u_expr = if smooth {
            format!("({u}*{u}*(3-2*{u}))")
        } else {
            u
        };
        let seg = format!("{}+({}-{})*{}", f3(db0), f3(db1), f3(db0), u_expr);
        expr = format!("if(lt(t*1000,{}),{},{})", f3(t1), seg, expr);
    }
    expr = format!("if(lt(t*1000,{}),{},{})", f3(ks[0].0), f3(ks[0].1), expr);
    Some(format!("pow(10,0.05*({expr}))"))
}

fn atempo_chain(tempo: f64) -> Vec<String> {
    let mut out = Vec::new();
    let mut t = tempo;
    while t > 2.0 + 1e-9 {
        out.push("atempo=2.000".to_string());
        t /= 2.0;
    }
    while t < 0.5 - 1e-9 {
        out.push("atempo=0.500".to_string());
        t /= 0.5;
    }
    if (t - 1.0).abs() > 1e-6 {
        out.push(format!("atempo={}", f3(t)));
    }
    out
}

/// Audio stack layer -> ffmpeg audio filters. Fade-out is implemented with a
/// reverse/fade/reverse chain so no clip duration is needed here.
fn stack_audio_layer_filters(layer: &EffectLayerInput, sample_rate: u32) -> Vec<String> {
    stack_audio_layer_filters_with_overlap(layer, sample_rate, None)
}

fn stack_audio_layer_filters_with_overlap(
    layer: &EffectLayerInput,
    sample_rate: u32,
    overlap: Option<(OverlapRole, f64, f64)>,
) -> Vec<String> {
    if !layer_kind_is_audio(layer) || !layer_active(layer) {
        return Vec::new();
    }
    let ty = layer.effect_type.trim();
    let p = &layer.params;
    if ty == "fade" && is_overlap_params(p) {
        if let Some((role, start_sec, dur_sec)) = overlap {
            let curve = fade_layer_params(p).2.as_ffmpeg_afade();
            let start = f3(start_sec.max(0.0));
            let dur = f3(dur_sec.max(0.0));
            return match role {
                OverlapRole::In => vec![format!("afade=t=in:st={start}:d={dur}:curve={curve}")],
                OverlapRole::Out => vec![format!("afade=t=out:st={start}:d={dur}:curve={curve}")],
            };
        }
    }
    match ty {
        "gain" | "volume" => {
            let db = param_f64(p, &["gainDb", "gain_db", "db", "gain"], 0.0);
            if db == 0.0 {
                Vec::new()
            } else {
                vec![format!("volume={}dB", f3(db))]
            }
        }
        "fade" => {
            let mut out = Vec::new();
            let (in_sec, out_sec, curve) = fade_layer_params(p);
            let curve = curve.as_ffmpeg_afade();
            if in_sec > 0.0 {
                out.push(format!("afade=t=in:st=0:d={}:curve={}", f3(in_sec), curve));
            }
            if out_sec > 0.0 {
                out.push("areverse".into());
                out.push(format!("afade=t=in:st=0:d={}:curve={}", f3(out_sec), curve));
                out.push("areverse".into());
            }
            out
        }
        "volumeKeyframes" | "volumeEnvelope" => param_array(p, &["keyframes", "points"])
            .and_then(|items| volume_keyframe_expression(items))
            .map(|expr| vec![format!("volume='{expr}':eval=frame")])
            .unwrap_or_default(),
        "eq" | "equalizer" => {
            let mut out = Vec::new();
            let low_db = param_f64(p, &["lowDb", "low_db", "bassDb", "bass"], 0.0).clamp(-20.0, 20.0);
            let high_db =
                param_f64(p, &["highDb", "high_db", "trebleDb", "treble"], 0.0).clamp(-20.0, 20.0);
            let low_f = param_f64(
                p,
                &["lowFreqHz", "low_freq_hz", "lowFreq", "low_freq"],
                120.0,
            )
            .clamp(20.0, 20000.0)
            .round() as i64;
            let high_f = param_f64(
                p,
                &["highFreqHz", "high_freq_hz", "highFreq", "high_freq"],
                8000.0,
            )
            .clamp(20.0, 20000.0)
            .round() as i64;
            if low_db != 0.0 {
                out.push(format!("bass=g={}:f={low_f}", f3(low_db)));
            }
            if high_db != 0.0 {
                out.push(format!("treble=g={}:f={high_f}", f3(high_db)));
            }
            out
        }
        "noiseReduction" | "denoise" => {
            let strength = param_f64(p, &["strength", "amount", "nr"], 0.5).clamp(0.0, 1.0);
            if strength > 0.0 {
                vec![format!("afftdn=nr={}:nf=-50", f3(1.0 + strength * 24.0))]
            } else {
                Vec::new()
            }
        }
        "pitchSpeed" | "pitch" => {
            let speed = param_f64(p, &["speed", "tempo", "rate"], 1.0).clamp(0.25, 4.0);
            let semis = param_f64(
                p,
                &["pitchSemitones", "pitch_semitones", "pitch", "semitones"],
                0.0,
            )
            .clamp(-12.0, 12.0);
            let preserve = param_bool(p, &["preservePitch", "preserve_pitch"], true);
            let p_semi = 2.0_f64.powf(semis / 12.0);
            let rate = if preserve { p_semi } else { speed * p_semi };
            let tempo = if preserve { speed / rate } else { 1.0 / p_semi };
            let mut out = Vec::new();
            if (rate - 1.0).abs() > 1e-6 {
                let sample_rate = match sample_rate {
                    8_000..=384_000 => sample_rate,
                    _ => 48_000,
                };
                out.push(format!("asetrate={sample_rate}*{rate:.6}"));
                out.push(format!("aresample={sample_rate}"));
            }
            if (tempo - 1.0).abs() > 1e-6 {
                out.extend(atempo_chain(tempo));
            }
            out
        }
        "highpass" => {
            let f = param_f64(p, &["frequency", "freq", "hz"], 80.0).max(1.0);
            vec![format!("highpass=f={}", f.round() as i64)]
        }
        "lowpass" => {
            let f = param_f64(p, &["frequency", "freq", "hz"], 12000.0).max(1.0);
            vec![format!("lowpass=f={}", f.round() as i64)]
        }
        "compressor" => {
            let threshold_db = param_f64(p, &["thresholdDb", "threshold_db", "threshold"], -18.0);
            let threshold = 10f64.powf(threshold_db / 20.0).clamp(0.000976, 1.0);
            let ratio = param_f64(p, &["ratio"], 4.0).clamp(1.0, 20.0);
            let attack = param_f64(p, &["attackMs", "attack_ms", "attack"], 20.0).max(0.01);
            let release = param_f64(p, &["releaseMs", "release_ms", "release"], 250.0).max(0.01);
            vec![format!(
                "acompressor=threshold={}:ratio={}:attack={}:release={}",
                f3(threshold),
                f3(ratio),
                f3(attack),
                f3(release)
            )]
        }
        "limiter" => {
            let limit_db = param_f64(p, &["limitDb", "limit_db", "limit"], -1.0);
            let limit = 10f64.powf(limit_db / 20.0).clamp(0.001, 1.0);
            vec![format!("alimiter=limit={}", f3(limit))]
        }
        "noiseGate" | "gate" => {
            let threshold_db = param_f64(p, &["thresholdDb", "threshold_db", "threshold"], -40.0);
            let threshold = 10f64.powf(threshold_db / 20.0).clamp(0.000976, 1.0);
            let ratio = param_f64(p, &["ratio"], 2.0).clamp(1.0, 20.0);
            let attack = param_f64(p, &["attackMs", "attack_ms", "attack"], 10.0).max(0.01);
            let release = param_f64(p, &["releaseMs", "release_ms", "release"], 100.0).max(0.01);
            vec![format!(
                "agate=threshold={}:ratio={}:attack={}:release={}",
                f3(threshold),
                f3(ratio),
                f3(attack),
                f3(release)
            )]
        }
        "echo" | "reverb" => {
            let delay = param_f64(p, &["delayMs", "delay_ms", "delay"], 120.0).clamp(1.0, 900.0);
            let decay = param_f64(p, &["decay"], 0.4).clamp(0.0, 0.95);
            vec![format!("aecho=1.0:1.0:{}:{}", f3(delay), f3(decay))]
        }
        "pan" => {
            let pan = param_f64(p, &["pan"], 0.0).clamp(-1.0, 1.0);
            let l = ((1.0 - pan) / 2.0).sqrt();
            let r = ((1.0 + pan) / 2.0).sqrt();
            vec![format!(
                "pan=stereo|c0={}*c0|c1={}*c1",
                f3(l),
                f3(r)
            )]
        }
        _ => Vec::new(),
    }
}

fn recipe_clip_bounds(r: &EffectRecipeInput) -> Option<(i64, i64)> {
    match (r.clip_start_frame, r.clip_end_frame) {
        (Some(s), Some(e)) if e > s => Some((s, e)),
        _ => r.clip_frames.filter(|&f| f > 0).map(|f| (0, f)),
    }
}

fn recipe_fps(r: &EffectRecipeInput) -> f64 {
    match (r.fps_num, r.fps_den) {
        (Some(n), Some(d)) if n > 0 && d > 0 => n as f64 / d as f64,
        _ => 30.0,
    }
}

fn layer_is_overlap(layer: &EffectLayerInput) -> bool {
    layer.effect_type.trim() == "fade" && is_overlap_params(&layer.params)
}

fn layer_fade_seconds(layer: &EffectLayerInput, role: OverlapRole) -> f64 {
    let keys: &[&str] = match role {
        OverlapRole::Out => &["fadeOutSeconds", "fade_out_seconds", "fadeOut"],
        OverlapRole::In => &["fadeInSeconds", "fade_in_seconds", "fadeIn"],
    };
    param_f64(&layer.params, keys, 0.0).max(0.0)
}

/// Resolves paired overlap-mode fade layers into concrete transition intervals.
fn collect_recipe_overlap_transitions(
    recipes: &[EffectRecipeInput],
    settings_fps: f64,
) -> Vec<OverlapTransitionPlan> {
    let by_id: BTreeMap<&str, &EffectRecipeInput> =
        recipes.iter().map(|r| (r.clip_id.as_str(), r)).collect();
    let mut out: Vec<OverlapTransitionPlan> = Vec::new();
    for r in recipes {
        let Some((a_start, a_end)) = recipe_clip_bounds(r) else {
            continue;
        };
        for layer in &r.effect_stack {
            if !layer_active(layer) || !layer_is_overlap(layer) {
                continue;
            }
            if role_from_params(&layer.params) != Some(OverlapRole::Out) {
                continue;
            }
            let Some(partner_id) = partner_from_params(&layer.params) else {
                continue;
            };
            let Some(partner) = by_id.get(partner_id.as_str()).copied() else {
                continue;
            };
            let Some((b_start, b_end)) = recipe_clip_bounds(partner) else {
                continue;
            };
            let Some(in_layer) = partner.effect_stack.iter().find(|l| {
                layer_active(l)
                    && layer_is_overlap(l)
                    && l.kind == layer.kind
                    && role_from_params(&l.params) == Some(OverlapRole::In)
                    && partner_from_params(&l.params).as_deref() == Some(r.clip_id.as_str())
            }) else {
                continue;
            };
            let fps = match (r.fps_num, r.fps_den) {
                (Some(n), Some(d)) if n > 0 && d > 0 => n as f64 / d as f64,
                _ => settings_fps,
            };
            let mut overlap_start = a_start.max(b_start);
            let mut overlap_end = a_end.min(b_end);
            if overlap_end <= overlap_start {
                let start_sec = param_f64(&layer.params, &[OVERLAP_START_KEY], -1.0);
                let dur_sec = param_f64(&layer.params, &[OVERLAP_DURATION_KEY], -1.0);
                if start_sec >= 0.0 && dur_sec > 0.0 {
                    overlap_start = a_start + (start_sec * fps).round() as i64;
                    overlap_end = overlap_start + (dur_sec * fps).round().max(1.0) as i64;
                }
            }
            let overlap_len = overlap_end - overlap_start;
            if overlap_len <= 0 {
                continue;
            }
            let out_frames = (layer_fade_seconds(layer, OverlapRole::Out) * fps).round() as i64;
            let in_frames = (layer_fade_seconds(in_layer, OverlapRole::In) * fps).round() as i64;
            let requested = match (out_frames > 0, in_frames > 0) {
                (true, true) => out_frames.min(in_frames),
                (true, false) => out_frames,
                (false, true) => in_frames,
                (false, false) => overlap_len,
            };
            let duration_frames = requested.clamp(1, overlap_len);
            let kind = if layer_kind_is_audio(layer) { "audio" } else { "video" };
            out.push(OverlapTransitionPlan {
                outgoing_clip_id: r.clip_id.clone(),
                incoming_clip_id: partner.clip_id.clone(),
                kind: kind.to_string(),
                start_frame: overlap_start,
                end_frame: overlap_start + duration_frames,
                duration_frames,
            });
        }
    }
    out.sort_by(|a, b| {
        a.start_frame
            .cmp(&b.start_frame)
            .then(a.end_frame.cmp(&b.end_frame))
            .then(a.outgoing_clip_id.cmp(&b.outgoing_clip_id))
            .then(a.incoming_clip_id.cmp(&b.incoming_clip_id))
            .then(a.kind.cmp(&b.kind))
    });
    out.dedup();
    out
}

fn clip_audio_filters_with_transitions(
    r: &EffectRecipeInput,
    sample_rate: u32,
    transitions: &[OverlapTransitionPlan],
) -> Vec<String> {
    let mut plan = Vec::new();
    let bounds = recipe_clip_bounds(r);
    let fps = recipe_fps(r);
    for layer in &r.effect_stack {
        if !layer_active(layer) || !layer_kind_is_audio(layer) {
            continue;
        }
        if layer_is_overlap(layer) {
            let role = role_from_params(&layer.params);
            let partner = partner_from_params(&layer.params);
            let tr = transitions.iter().find(|t| {
                t.kind == "audio"
                    && t.outgoing_clip_id == r.clip_id
                    && role == Some(OverlapRole::Out)
                    && partner.as_deref() == Some(t.incoming_clip_id.as_str())
            }).or_else(|| {
                transitions.iter().find(|t| {
                    t.kind == "audio"
                        && t.incoming_clip_id == r.clip_id
                        && role == Some(OverlapRole::In)
                        && partner.as_deref() == Some(t.outgoing_clip_id.as_str())
                })
            });
            if let Some(tr) = tr {
                let clip_start = bounds.map(|(s, _)| s).unwrap_or(0);
                let local_start = (tr.start_frame - clip_start).max(0) as f64 / fps;
                let dur = tr.duration_frames as f64 / fps;
                plan.extend(stack_audio_layer_filters_with_overlap(
                    layer,
                    sample_rate,
                    role.map(|role| (role, local_start, dur)),
                ));
            }
            // No resolved pair => transition was removed/incomplete: skip the layer.
            continue;
        }
        plan.extend(stack_audio_layer_filters(layer, sample_rate));
    }
    plan
}

/// Deterministic ffmpeg filter list for one clip recipe + effect stack.
pub fn try_clip_effect_filters(r: &EffectRecipeInput) -> Result<Vec<String>, String> {
    let mut plan = base_recipe_filters(r);
    let clip_frames = r.clip_frames.unwrap_or(0).max(0) as usize;
    let fps = match (r.fps_num, r.fps_den) {
        (Some(num), Some(den)) if num > 0 && den > 0 => num as f64 / den as f64,
        _ => 0.0,
    };
    for layer in &r.effect_stack {
        plan.extend(stack_video_layer_filters(layer, clip_frames, fps)?);
    }
    Ok(plan)
}

/// Infallible wrapper kept for existing callers/tests.
pub fn clip_effect_filters(r: &EffectRecipeInput) -> Vec<String> {
    try_clip_effect_filters(r).unwrap_or_default()
}

pub fn clip_audio_filters(r: &EffectRecipeInput, sample_rate: u32) -> Vec<String> {
    let mut plan = Vec::new();
    for layer in &r.effect_stack {
        plan.extend(stack_audio_layer_filters(layer, sample_rate));
    }
    plan
}

fn fnv1a_hex(bytes: &[u8]) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for b in bytes {
        hash ^= *b as u64;
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{hash:016x}")
}

/// Build the deterministic plan from export settings + clip recipes.
/// Input order does not matter: recipes are sorted by clip_id.
pub fn build_effect_render_plan(
    audio_sample_rate: u32,
    settings: &ExportSettingsInput,
    recipes: &[EffectRecipeInput],
) -> Result<EffectRenderPlan, String> {
    let format = settings.format.trim().to_ascii_lowercase();
    if !matches!(format.as_str(), "mp4" | "mov" | "gif") {
        return Err(format!(
            "unknown export format '{}' (expected mp4, mov or gif)",
            settings.format
        ));
    }
    let width = settings.width.clamp(16, 16384) & !1;
    let height = settings.height.clamp(16, 16384) & !1;
    let (fps_num_raw, fps_den_raw) = match (settings.fps_num, settings.fps_den) {
        (Some(n), Some(d)) if n > 0 && d > 0 => (n, d),
        _ => (settings.fps.max(1), 1),
    };
    let mut g = fps_num_raw.max(1);
    let mut b = fps_den_raw.max(1);
    while b != 0 {
        let t = g % b;
        g = b;
        b = t;
    }
    let fps_num = (fps_num_raw / g.max(1)).clamp(1, 1_000_000);
    let fps_den = (fps_den_raw / g.max(1)).clamp(1, 1_000_000);
    let fps = if fps_den == 1 {
        fps_num.clamp(1, 120)
    } else {
        ((fps_num as f64 / fps_den as f64).round() as u32).clamp(1, 120)
    };
    let fps_f64 = fps_num as f64 / fps_den as f64;
    let bitrate_mbps = clamp(settings.bitrate_mbps, 0.1, 200.0);
    let bitrate_kbps = (bitrate_mbps * 1000.0).round() as u32;

    let mut by_clip: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut audio_by_clip: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut text_overlays: Vec<ClipTextOverlay> = Vec::new();
    let overlap_transitions = collect_recipe_overlap_transitions(recipes, fps_f64);
    let overlap_video_graph = overlap_transitions.iter().any(|t| t.kind == "video");
    for r in recipes {
        by_clip.insert(r.clip_id.clone(), try_clip_effect_filters(r)?);
        let audio_filters = clip_audio_filters_with_transitions(r, audio_sample_rate, &overlap_transitions);
        if !audio_filters.is_empty() {
            audio_by_clip.insert(r.clip_id.clone(), audio_filters);
        }
        if !r.text_overlay.text.trim().is_empty() {
            text_overlays.push(ClipTextOverlay {
                clip_id: r.clip_id.clone(),
                kind: "text".into(),
                text: r.text_overlay.text.trim().to_string(),
            });
        }
        if !r.sticker.label.trim().is_empty() {
            text_overlays.push(ClipTextOverlay {
                clip_id: r.clip_id.clone(),
                kind: "sticker".into(),
                text: r.sticker.label.trim().to_string(),
            });
        }
        for layer in &r.effect_stack {
            if !layer_active(layer) || layer_kind_is_audio(layer) {
                continue;
            }
            let ty = layer.effect_type.trim();
            if ty == "text" || ty == "textOverlay" {
                let text = param_str(&layer.params, &["text"], "");
                if !text.trim().is_empty() {
                    text_overlays.push(ClipTextOverlay {
                        clip_id: r.clip_id.clone(),
                        kind: "text".into(),
                        text: text.trim().to_string(),
                    });
                }
            } else if ty == "sticker" {
                let label = param_str(&layer.params, &["label", "text", "sticker"], "");
                if !label.trim().is_empty() {
                    text_overlays.push(ClipTextOverlay {
                        clip_id: r.clip_id.clone(),
                        kind: "sticker".into(),
                        text: label.trim().to_string(),
                    });
                }
            }
        }
    }
    text_overlays.sort_by(|a, b| a.clip_id.cmp(&b.clip_id).then(a.kind.cmp(&b.kind)));
    text_overlays.dedup();
    let clip_filters: Vec<ClipEffectFilters> = by_clip
        .into_iter()
        .map(|(clip_id, filters)| ClipEffectFilters { clip_id, filters })
        .collect();
    let audio_filters: Vec<ClipAudioFilters> = audio_by_clip
        .into_iter()
        .map(|(clip_id, filters)| ClipAudioFilters { clip_id, filters })
        .collect();

    let fps_filter = if fps_den == 1 {
        format!("fps={fps}:round=near")
    } else {
        format!("fps={fps_num}/{fps_den}:round=near")
    };
    let output_filter = format!(
        "scale=w={width}:h={height}:flags=bicubic+accurate_rnd+bitexact,setsar=1,{fps_filter}"
    );
    let fps_arg = if fps_den == 1 {
        fps.to_string()
    } else {
        format!("{fps_num}/{fps_den}")
    };
    let mut encode_args = vec![
        "-r".to_string(),
        fps_arg,
        "-b:v".to_string(),
        format!("{bitrate_kbps}k"),
        "-maxrate".to_string(),
        format!("{bitrate_kbps}k"),
        "-bufsize".to_string(),
        format!("{}k", bitrate_kbps * 2),
    ];
    match format.as_str() {
        "mov" => encode_args.extend(["-f".into(), "mov".into()]),
        "gif" => encode_args.extend(["-an".into(), "-f".into(), "gif".into()]),
        _ => encode_args.extend(["-movflags".into(), "+faststart".into(), "-f".into(), "mp4".into()]),
    }

    let mut canonical = format!("{format}|{width}x{height}|{fps_num}/{fps_den}|{bitrate_kbps}|{output_filter}");
    for c in &clip_filters {
        canonical.push('|');
        canonical.push_str(&c.clip_id);
        canonical.push('=');
        canonical.push_str(&c.filters.join(","));
    }
    for c in &audio_filters {
        canonical.push_str("|a:");
        canonical.push_str(&c.clip_id);
        canonical.push('=');
        canonical.push_str(&c.filters.join(","));
    }
    for o in &text_overlays {
        canonical.push('|');
        canonical.push_str(&o.clip_id);
        canonical.push(':');
        canonical.push_str(&o.kind);
        canonical.push('=');
        canonical.push_str(&o.text);
    }
    for t in &overlap_transitions {
        canonical.push_str(&format!(
            "|ov:{}:{}>{}:{}:{}-{}",
            t.kind, t.outgoing_clip_id, t.incoming_clip_id, t.start_frame, t.end_frame, t.duration_frames
        ));
    }
    // Title plates are appended after construction by the desktop host; the
    // canonical hash of a plate-less plan stays byte-identical to the legacy plan.
    let plan_hash = fnv1a_hex(canonical.as_bytes());

    Ok(EffectRenderPlan {
        format,
        width,
        height,
        fps,
        fps_num,
        fps_den,
        bitrate_kbps,
        output_filter,
        encode_args,
        clip_filters,
        audio_filters,
        text_overlays,
        overlap_transitions,
        overlap_video_graph,
        title_plates: Vec::new(),
        plan_hash,
    })
}

fn project_layer_to_input(layer: &montacut_ir::model::EffectLayer) -> EffectLayerInput {
    EffectLayerInput {
        id: layer.id.clone(),
        kind: match layer.kind {
            montacut_ir::model::EffectKind::Video => "video".into(),
            montacut_ir::model::EffectKind::Audio => "audio".into(),
        },
        effect_type: layer.effect_type.clone(),
        enabled: layer.enabled,
        bypass: layer.bypass,
        params: layer.params.clone(),
    }
}

/// Builds a deterministic effect plan directly from persisted project clip
/// stacks (used by direct engine renders and as the server baseline).
pub fn build_project_effect_render_plan(project: &montacut_ir::model::Project) -> Option<EffectRenderPlan> {
    let recipes: Vec<EffectRecipeInput> = project
        .timeline
        .clips
        .iter()
        .filter(|c| !c.effects.is_empty())
        .map(|c| {
            let seq = &project.timeline.sequence;
            let clip_frames = match (
                c.tl_range.start.frame_index_rounded(seq.fps.num, seq.fps.den),
                c.tl_range.end.frame_index_rounded(seq.fps.num, seq.fps.den),
            ) {
                (Ok(start), Ok(end)) => Some((end - start).max(0)),
                _ => None,
            };
            EffectRecipeInput {
                clip_id: c.clip_id.clone(),
                color: ColorGradeInput::default(),
                preset: String::new(),
                preset_strength: 0.0,
                style: String::new(),
                style_strength: 0.0,
                chroma: ChromaInput::default(),
                sticker: StickerInput::default(),
                text_overlay: TextOverlayInput::default(),
                effect_stack: c.effects.iter().map(project_layer_to_input).collect(),
                clip_frames,
                fps_num: Some(seq.fps.num),
                fps_den: Some(seq.fps.den),
                clip_start_frame: c
                    .tl_range
                    .start
                    .frame_index_rounded(seq.fps.num, seq.fps.den)
                    .ok(),
                clip_end_frame: c
                    .tl_range
                    .end
                    .frame_index_rounded(seq.fps.num, seq.fps.den)
                    .ok(),
            }
        })
        .collect();
    if recipes.is_empty() && !project.timeline.overlap_mode {
        return None;
    }
    let seq = &project.timeline.sequence;
    let settings = ExportSettingsInput {
        format: "mp4".into(),
        aspect: None,
        width: seq.width,
        height: seq.height,
        fps: seq.fps.num,
        fps_num: Some(seq.fps.num),
        fps_den: Some(seq.fps.den),
        bitrate_mbps: 8.0,
    };
    let mut plan = build_effect_render_plan(seq.audio_sample_rate, &settings, &recipes).ok()?;
    if project.timeline.overlap_mode {
        plan.overlap_video_graph = true;
    }
    Some(plan)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings() -> ExportSettingsInput {
        ExportSettingsInput {
            format: "mp4".into(),
            aspect: Some("9:16".into()),
            width: 1080,
            height: 1920,
            fps: 30,
            fps_num: None,
            fps_den: None,
            bitrate_mbps: 16.0,
        }
    }

    fn recipe(clip: &str) -> EffectRecipeInput {
        let mut r: EffectRecipeInput = serde_json::from_value(serde_json::json!({
            "clipId": clip,
            "color": {"brightness": 0.1, "contrast": 0.0, "saturation": 0.0,
                      "temperature": 0.2, "tint": 0.0, "lut": ""},
            "preset": "쇼츠용 쨍하게", "presetStrength": 0.8,
            "style": "필름", "styleStrength": 0.5,
            "chroma": {"enabled": true, "keyColor": "#00ff00", "tolerance": 0.35,
                       "edgeSoftness": 0.2, "spill": 0.5},
            "sticker": {"label": "⭐", "xPct": 82, "yPct": 16, "scale": 1,
                        "rotation": 0, "opacity": 1},
            "textOverlay": {"text": "안녕: 세상", "xPct": 50, "yPct": 82,
                            "sizePx": 42, "color": "#ffffff", "font": "sans-serif"}
        }))
        .unwrap();
        r.clip_id = clip.into();
        r
    }

    #[test]
    fn rational_export_fps_preserves_fraction_in_filter_and_encode_args() {
        let mut s = settings();
        s.fps = 30;
        s.fps_num = Some(30000);
        s.fps_den = Some(1001);
        let plan = build_effect_render_plan(48_000, &s, &[]).unwrap();
        assert_eq!(plan.fps_num, 30000);
        assert_eq!(plan.fps_den, 1001);
        assert!(plan.output_filter.contains("fps=30000/1001:round=near"), "{}", plan.output_filter);
        assert!(plan.encode_args.windows(2).any(|w| w[0] == "-r" && w[1] == "30000/1001"));
        let mut s2 = settings();
        s2.fps = 30;
        s2.fps_num = Some(60);
        s2.fps_den = Some(2);
        let reduced = build_effect_render_plan(48_000, &s2, &[]).unwrap();
        assert_eq!((reduced.fps_num, reduced.fps_den), (30, 1));
        assert_eq!(reduced.plan_hash, build_effect_render_plan(48_000, &settings(), &[]).unwrap().plan_hash);
    }

    #[test]
    fn title_plates_change_plan_hash_deterministically() {
        let base = build_effect_render_plan(48_000, &settings(), &[]).unwrap();
        let plate = crate::title_plate::TitlePlatePlate {
            id: "pt_plan".into(),
            fields: crate::title_plate::TitlePlateFields {
                groom_name: "김민준".into(),
                bride_name: "이서연".into(),
                date: "2027-05-22".into(),
            },
            ..Default::default()
        };
        let a = base.clone().with_title_plates(vec![plate.clone()]);
        let b = base.clone().with_title_plates(vec![plate]);
        let c = base.clone().with_title_plates(Vec::new());
        assert_eq!(a.plan_hash, b.plan_hash);
        assert_ne!(a.plan_hash, base.plan_hash);
        assert_eq!(c.plan_hash, base.plan_hash);
    }

    #[test]
    fn same_recipe_same_plan_regardless_of_input_order() {
        let a = build_effect_render_plan(48_000, &settings(), &[recipe("c2"), recipe("c1")]).unwrap();
        let b = build_effect_render_plan(48_000, &settings(), &[recipe("c1"), recipe("c2")]).unwrap();
        assert_eq!(a, b);
        assert_eq!(a.plan_hash, b.plan_hash);
        assert_eq!(a.clip_filters[0].clip_id, "c1");
    }

    #[test]
    fn filters_cover_color_style_chroma_sticker_text() {
        let plan = build_effect_render_plan(48_000, &settings(), &[recipe("c1")]).unwrap();
        let joined = plan.clip_filters[0].filters.join(",");
        assert!(joined.contains("eq=brightness="), "{joined}");
        assert!(joined.contains("colortemperature=temperature="), "{joined}");
        assert!(joined.contains("chromakey=0x00ff00:0.350:0.200"), "{joined}");
        assert!(joined.contains("despill="), "{joined}");
        assert!(joined.contains("noise=alls=9"), "{joined}");
        assert!(!joined.contains("drawtext"), "no drawtext (absent in local ffmpeg): {joined}");
        assert_eq!(plan.text_overlays.len(), 2);
        assert!(plan.text_overlays.iter().any(|o| o.kind == "text" && o.text == "안녕: 세상"));
        assert!(plan.text_overlays.iter().any(|o| o.kind == "sticker" && o.text == "⭐"));
        assert!(!joined.contains("style:"), "no placeholder filters: {joined}");
    }

    #[test]
    fn export_settings_reach_output_stage_and_encode_args() {
        let mut s = settings();
        s.format = "mov".into();
        s.fps = 60;
        s.bitrate_mbps = 8.0;
        let plan = build_effect_render_plan(48_000, &s, &[]).unwrap();
        assert!(plan.output_filter.contains("scale=w=1080:h=1920"));
        assert!(plan.output_filter.contains("fps=60"));
        assert!(plan.encode_args.windows(2).any(|w| w == ["-b:v", "8000k"]));
        assert!(plan.encode_args.windows(2).any(|w| w == ["-f", "mov"]));
        let other = build_effect_render_plan(48_000, &settings(), &[]).unwrap();
        assert_ne!(plan.plan_hash, other.plan_hash);
    }

    #[test]
    fn effect_stack_layers_generate_ordered_video_and_audio_filters() {
        let mut r: EffectRecipeInput = serde_json::from_value(serde_json::json!({
            "clipId": "c1",
            "effectStack": [
                {"id": "fx-color-1", "kind": "video", "type": "color",
                 "enabled": true, "params": {"brightness": "0.25", "saturation": "0.2"}},
                {"id": "fx-style-1", "kind": "video", "type": "style",
                 "enabled": true, "params": {"style": "필름", "strength": "0.5"}},
                {"id": "fx-text-1", "kind": "video", "type": "text",
                 "enabled": true, "params": {"text": "효과 스택"}},
                {"id": "fx-gain-1", "kind": "audio", "type": "gain",
                 "enabled": true, "params": {"gainDb": "-6"}},
                {"id": "fx-gate-1", "kind": "audio", "type": "noiseGate",
                 "enabled": true, "params": {"thresholdDb": "-40", "ratio": "2"}},
                {"id": "fx-off", "kind": "audio", "type": "gain",
                 "enabled": false, "params": {"gainDb": "6"}}
            ]
        }))
        .unwrap();
        r.clip_id = "c1".into();
        let plan = build_effect_render_plan(48_000, &settings(), &[r]).unwrap();
        let video = plan.clip_filters[0].filters.join(",");
        assert!(video.contains("eq=brightness=0.250:contrast=1.000:saturation=1.200"), "{video}");
        assert!(video.contains("noise=alls=9"), "{video}");
        assert!(plan.text_overlays.iter().any(|o| o.kind == "text" && o.text == "효과 스택"));
        let audio = plan.audio_filters[0].filters.join(",");
        assert!(audio.contains("volume=-6.000dB"), "{audio}");
        assert!(audio.contains("agate="), "{audio}");
        assert!(!audio.contains("volume=6.000dB"), "disabled layer excluded: {audio}");
    }

    #[test]
    fn mv_beat_punch_layer_builds_stable_clip_local_zoom_filter() {
        let recipe: EffectRecipeInput = serde_json::from_value(serde_json::json!({
            "clipId": "mv01",
            "effectStack": [{
                "id": "mv-beat-punch-mv01", "kind": "video", "type": "mvBeatPunch",
                "enabled": true, "params": {"fps": 30, "events": [
                    {"frame": 45, "peakScale": 1.055, "attackFrames": 2, "releaseFrames": 6}
                ]}
            }]
        })).unwrap();
        let plan = build_effect_render_plan(48_000, &settings(), &[recipe]).unwrap();
        let filters = plan.clip_filters[0].filters.join(",");
        assert!(filters.contains("zoompan="), "{filters}");
        assert!(filters.contains("between(on,43,45)"), "{filters}");
        assert!(filters.contains(":d=1:s=1920x1080:fps=30.000"), "{filters}");
    }

    #[test]
    fn pan_and_pitch_use_sequence_audio_settings() {
        let r: EffectRecipeInput = serde_json::from_value(serde_json::json!({
            "clipId": "c1",
            "effectStack": [
                {"id":"pan", "kind":"audio", "type":"pan", "params":{"pan":0}},
                {"id":"pitch", "kind":"audio", "type":"pitchSpeed",
                 "params":{"pitchSemitones":12,"speed":1,"preservePitch":true}}
            ]
        })).unwrap();
        let plan = build_effect_render_plan(44100, &settings(), std::slice::from_ref(&r)).unwrap();
        assert_eq!(plan.audio_filters[0].filters.join(","),
            "pan=stereo|c0=0.707*c0|c1=0.707*c1,asetrate=44100*2.000000,aresample=44100,atempo=0.500");
        assert_eq!(clip_audio_filters(&r, 0)[1], "asetrate=48000*2.000000");
    }

    #[test]
    fn audio_editing_effects_generate_expected_filters() {
        let mut r: EffectRecipeInput = serde_json::from_value(serde_json::json!({
            "clipId": "c1",
            "effectStack": [
                {"id": "fx-fade", "kind": "audio", "type": "fade",
                 "params": {"fadeInSeconds": "0.5", "fadeOutSeconds": "0.25", "curve": "smooth"}},
                {"id": "fx-vol", "kind": "audio", "type": "volumeKeyframes",
                 "params": {"keyframes": [{"timeMs": 0, "db": 0}, {"timeMs": 1000, "db": -12}]}},
                {"id": "fx-eq", "kind": "audio", "type": "eq",
                 "params": {"lowDb": "6", "highDb": "-3", "lowFreqHz": 100, "highFreqHz": 9000}},
                {"id": "fx-nr", "kind": "audio", "type": "noiseReduction",
                 "params": {"strength": "0.75"}},
                {"id": "fx-rev", "kind": "audio", "type": "reverb",
                 "params": {"delayMs": 180, "decay": "0.35"}},
                {"id": "fx-pitch", "kind": "audio", "type": "pitchSpeed",
                 "params": {"speed": "1.5", "pitchSemitones": "2", "preservePitch": true}}
            ]
        }))
        .unwrap();
        r.clip_id = "c1".into();
        let plan = build_effect_render_plan(48_000, &settings(), &[r]).unwrap();
        let audio = plan.audio_filters[0].filters.join(",");
        assert!(audio.contains("afade=t=in:st=0:d=0.500:curve=qsin"), "{audio}");
        assert!(audio.contains("volume='pow(10,0.05*("), "{audio}");
        assert!(audio.contains("bass=g=6.000:f=100"), "{audio}");
        assert!(audio.contains("treble=g=-3.000:f=9000"), "{audio}");
        assert!(audio.contains("afftdn=nr=19.000:nf=-50"), "{audio}");
        assert!(audio.contains("aecho=1.0:1.0:180.000:0.350"), "{audio}");
        assert!(audio.contains("asetrate=48000*"), "{audio}");
        assert!(audio.contains("atempo="), "{audio}");
    }

    #[test]
    fn video_fade_layer_uses_shared_frame_math_for_linear_and_smooth() {
        let mut r: EffectRecipeInput = serde_json::from_value(serde_json::json!({
            "clipId": "c1",
            "clipFrames": 60,
            "fpsNum": 30,
            "fpsDen": 1,
            "effectStack": [
                {"id": "fx-fade-video", "kind": "video", "type": "fade",
                 "params": {"fadeInSeconds": "0.5", "fadeOutSeconds": "0.25", "curve": "linear"}}
            ]
        }))
        .unwrap();
        r.clip_id = "c1".into();
        let plan = build_effect_render_plan(48_000, &settings(), &[r]).unwrap();
        let video = plan.clip_filters[0].filters.join(",");
        assert!(video.contains("fade=t=in:start_frame=0:nb_frames=15:color=black"), "{video}");
        assert!(video.contains("fade=t=out:start_frame=52:nb_frames=8:color=black"), "{video}");

        let mut smooth: EffectRecipeInput = serde_json::from_value(serde_json::json!({
            "clipId": "c1",
            "clipFrames": 60,
            "fpsNum": 30,
            "fpsDen": 1,
            "effectStack": [
                {"id": "fx-fade-video", "kind": "video", "type": "fade",
                 "params": {"fadeInSeconds": "0.5", "fadeOutSeconds": "0.25", "curve": "smooth"}}
            ]
        }))
        .unwrap();
        smooth.clip_id = "c1".into();
        let plan = build_effect_render_plan(48_000, &settings(), &[smooth]).unwrap();
        let video = plan.clip_filters[0].filters.join(",");
        assert!(video.contains("geq=lum='16+(lum(X,Y)-16)*1*if(lt(N,15),sin(PI/2*N/15),1)*if(gte(N,52),sin(PI/2*(60-N)/8),1)'"), "{video}");
        assert!(video.contains(":cb='128+(cb(X,Y)-128)*1*if(lt(N,15)"), "{video}");
        assert!(video.contains(":cr='128+(cr(X,Y)-128)*1*if(lt(N,15)"), "{video}");
    }

    #[test]
    fn locked_lut_layer_bakes_strength_and_materializes_content_addressed_file() {
        let cube_text = "TITLE \"swap\"\nLUT_3D_SIZE 2\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 1 1 1\n0 0 0\n0 0 1\n0 1 0\n0 1 1\n1 0 0\n1 0 1\n1 1 0\n1 1 1\n";
        let hash = crate::lut::sha256_hex(cube_text.as_bytes());
        let r: EffectRecipeInput = serde_json::from_value(serde_json::json!({
            "clipId": "c1",
            "effectStack": [{
                "id": "fx-lut-1", "kind": "video", "type": "lut", "enabled": true,
                "params": {
                    "file": "cool.cube",
                    "hash": hash,
                    "cube": cube_text,
                    "strength": "0.5",
                    "dimension": 3,
                    "size": 2
                }
            }]
        })).unwrap();
        let plan = build_effect_render_plan(48_000, &settings(), &[r.clone()]).unwrap();
        let joined = plan.clip_filters[0].filters.join(",");
        let strength_key = format!("{:016x}", 0.5f64.to_bits());
        assert!(joined.contains(&format!("{hash}-s{strength_key}.cube")), "{joined}");
        assert!(joined.contains("lut3d=file="), "{joined}");
        assert!(joined.contains("interp=trilinear"), "{joined}");
        let materialized = std::env::temp_dir().join("montacut-lut").join(format!("{hash}-s{strength_key}.cube"));
        assert!(materialized.is_file(), "materialized LUT cache file exists");

        let mut off = r.clone();
        off.effect_stack[0].params.insert("strength".into(), serde_json::Value::String("0".into()));
        let off_plan = build_effect_render_plan(48_000, &settings(), &[off]).unwrap();
        assert!(!off_plan.clip_filters[0].filters.join(",").contains("lut3d"));

        let mut bad = r;
        bad.effect_stack[0].params.insert("hash".into(), serde_json::Value::String("0".repeat(64)));
        let err = build_effect_render_plan(48_000, &settings(), &[bad]).unwrap_err();
        assert!(err.contains("LUT_LOCK_HASH_MISMATCH"), "{err}");
    }

    #[test]
    fn mv_beat_punch_locked_lut_and_fx01_layer_coexist() {
        let cube_text = "TITLE \"swap\"\nLUT_3D_SIZE 2\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 1 1 1\n0 0 0\n0 0 1\n0 1 0\n0 1 1\n1 0 0\n1 0 1\n1 1 0\n1 1 1\n";
        let hash = crate::lut::sha256_hex(cube_text.as_bytes());
        let recipe: EffectRecipeInput = serde_json::from_value(serde_json::json!({
            "clipId": "c1",
            "effectStack": [
                {
                    "id": "mv-beat-punch-mv01", "kind": "video", "type": "mvBeatPunch",
                    "enabled": true, "params": {"fps": 30, "events": [
                        {"frame": 45, "peakScale": 1.055, "attackFrames": 2, "releaseFrames": 6}
                    ]}
                },
                {
                    "id": "fx-lut-locked", "kind": "video", "type": "lut", "enabled": true,
                    "params": {
                        "file": "warm.cube", "hash": hash, "cube": cube_text,
                        "strength": "0.75", "dimension": 3, "size": 2
                    }
                },
                {
                    "id": "fx-color-e2e-1", "kind": "video", "type": "color", "enabled": true,
                    "params": {
                        "brightness": "0.15", "contrast": 0, "saturation": 0, "temperature": 0, "tint": 0,
                        "__fx01": {"effectId": "montacut.primitive.color", "instanceId": "fx-color-e2e"}
                    }
                }
            ]
        })).unwrap();
        let plan = build_effect_render_plan(48_000, &settings(), &[recipe]).unwrap();
        let filters = plan.clip_filters[0].filters.join(",");
        assert!(filters.contains("zoompan="), "{filters}");
        assert!(filters.contains(&format!("{hash}-s")), "{filters}");
        assert!(filters.contains("lut3d=file="), "{filters}");
        assert!(filters.contains("eq="), "{filters}");

        let empty_beat: EffectRecipeInput = serde_json::from_value(serde_json::json!({
            "clipId": "c2",
            "effectStack": [{
                "id": "mv-empty", "kind": "video", "type": "mvBeatPunch",
                "enabled": true, "params": {"fps": 30, "events": []}
            }]
        })).unwrap();
        let empty_plan = build_effect_render_plan(48_000, &settings(), &[empty_beat]).unwrap();
        assert!(!empty_plan.clip_filters[0].filters.join(",").contains("zoompan"));
    }

    #[test]
    fn fx03_p0a_layers_generate_expected_filters_and_seeded_plan_hash() {
        let recipe = |seed: u32| -> EffectRecipeInput {
            serde_json::from_value(serde_json::json!({
                "clipId": "c1",
                "effectStack": [
                    {"id": "fx-grain", "kind": "video", "type": "grain", "enabled": true,
                     "params": {"strength": 0.5, "size": 0.35, "roughness": 0.5, "luma": 1, "chroma": 0.25, "seed": seed}},
                    {"id": "fx-lgg", "kind": "video", "type": "liftGammaGain", "enabled": true,
                     "params": {"liftR": 0.1, "gammaG": 1.2, "gainB": 0.9}},
                    {"id": "fx-curves", "kind": "video", "type": "curves", "enabled": true,
                     "params": {"master": [[0,0],[0.5,0.6],[1,1]], "red": [[0,0],[1,1]], "green": [[0,0],[1,1]], "blue": [[0,0],[1,1]]}},
                    {"id": "fx-hal", "kind": "video", "type": "halation", "enabled": true,
                     "params": {"threshold": 0.6, "radius": 6, "strength": 0.5, "color": "#ff5a2e"}},
                    {"id": "fx-glow", "kind": "video", "type": "glow", "enabled": true,
                     "params": {"threshold": 0.5, "radius": 8, "strength": 0.4}},
                    {"id": "fx-vig", "kind": "video", "type": "vignette", "enabled": true,
                     "params": {"amount": 0.7, "midpoint": 0.4, "roundness": 0.3, "feather": 0.6}}
                ]
            })).unwrap()
        };
        let plan = build_effect_render_plan(48_000, &settings(), &[recipe(9)]).unwrap();
        let joined = plan.clip_filters[0].filters.join(",");
        assert!(joined.contains("geq=r='clip(r(X,Y)+30.000000*st(0,mod(abs(sin((X+9*0.017"), "{joined}"); // size 0.35 is per-pixel grain
        assert!(joined.contains("colorbalance=rs=0.100:gs=0.000:bs=0.000:rm=0.000:gm=0.200:bm=0.000:rh=0.000:gh=0.000:bh=-0.100"), "{joined}");
        assert!(joined.contains("curves=master='0/0 0.5/0.6 1/1'"), "{joined}");
        assert!(joined.contains("format=gbrp,split=2[fx3_a][fx3_b]"), "{joined}");
        assert!(joined.contains("blend=all_mode=screen:all_opacity=0.500000"), "{joined}");
        assert!(joined.contains("blend=all_mode=screen:all_opacity=0.400000"), "{joined}");
        assert!(joined.contains("vignette") || joined.contains("pow((pow(abs((2*X/W-1))"), "{joined}");
        let plan_other = build_effect_render_plan(48_000, &settings(), &[recipe(10)]).unwrap();
        assert_ne!(plan.plan_hash, plan_other.plan_hash, "grain seed must affect the plan hash");
    }

    #[test]
    fn fx03_grain_seed_and_vignette_defaults_match_shared_schema() {
        let filters_for = |layer: serde_json::Value| -> Vec<String> {
            let recipe: EffectRecipeInput = serde_json::from_value(serde_json::json!({
                "clipId": "c1",
                "effectStack": [layer]
            })).unwrap();
            let plan = build_effect_render_plan(48_000, &settings(), &[recipe]).unwrap();
            plan.clip_filters[0]
                .filters
                .iter()
                .filter(|f| f.as_str() != "eq=brightness=0.000:contrast=1.000:saturation=1.000")
                .cloned()
                .collect()
        };
        let grain_filters = |params: serde_json::Value| -> Vec<String> {
            filters_for(serde_json::json!({
                "id": "fx-grain", "kind": "video", "type": "grain", "enabled": true, "params": params
            }))
        };
        let default_grain = grain_filters(serde_json::json!({"strength": 0.5, "size": 0.35}));
        assert!(default_grain.iter().any(|f| f.contains("+1*0.017")), "{:?}", default_grain);
        let zero_grain = grain_filters(serde_json::json!({"strength": 0.5, "size": 0.35, "seed": 0}));
        assert!(zero_grain.iter().any(|f| f.contains("+0*0.017")), "{:?}", zero_grain);
        let meta_grain = grain_filters(serde_json::json!({"strength": 0.5, "size": 0.35, "__fx01": {"seed": 33}}));
        assert!(meta_grain.iter().any(|f| f.contains("+33*0.017")), "{:?}", meta_grain);
        let explicit_zero_grain = grain_filters(serde_json::json!({"strength": 0.5, "size": 0.35, "seed": 0, "__fx01": {"seed": 33}}));
        assert!(explicit_zero_grain.iter().any(|f| f.contains("+0*0.017")), "{:?}", explicit_zero_grain);
        // Missing strength without a preset uses the FX03 schema default
        // (0.2 -> noise amplitude 12); an explicit preset stays in charge.
        let missing_strength = grain_filters(serde_json::json!({}));
        assert_eq!(missing_strength, vec!["noise=alls=12:allf=t".to_string()]);
        let missing_strength_ext = grain_filters(serde_json::json!({"size": 0.35}));
        assert!(missing_strength_ext.iter().any(|f| f.contains("12.000000*")), "{:?}", missing_strength_ext);
        assert!(grain_filters(serde_json::json!({"preset": "off"})).is_empty());
        assert_eq!(
            grain_filters(serde_json::json!({"preset": "subtle"})),
            vec!["noise=alls=11:allf=t".to_string()]
        );

        let vig_filters = |params: serde_json::Value| -> Vec<String> {
            filters_for(serde_json::json!({
                "id": "fx-vig", "kind": "video", "type": "vignette", "enabled": true, "params": params
            }))
        };
        let default_vig = vig_filters(serde_json::json!({"midpoint": 0.5}));
        assert!(default_vig.iter().any(|f| f.contains("(1-0.275000*")), "{:?}", default_vig);
        let explicit_vig = vig_filters(serde_json::json!({"amount": 0.45, "midpoint": 0.5}));
        assert!(explicit_vig.iter().any(|f| f.contains("(1-0.247500*")), "{:?}", explicit_vig);
    }

    #[test]
    fn fx03_curve_filter_preserves_micro_point_precision() {
        let recipe: EffectRecipeInput = serde_json::from_value(serde_json::json!({
            "clipId": "c1",
            "effectStack": [{
                "id": "fx-curves", "kind": "video", "type": "curves", "enabled": true,
                "params": {
                    "master": [[0, 0], [0.333333333333, 0.123456789012], [1, 1]],
                    "red": [[0, 0], [1, 1]],
                    "green": [[0, 0], [1, 1]],
                    "blue": [[0, 0], [1, 1]]
                }
            }]
        })).unwrap();
        let plan = build_effect_render_plan(48_000, &settings(), &[recipe]).unwrap();
        let joined = plan.clip_filters[0].filters.join(",");
        assert!(joined.contains("curves=master='0/0 0.333333333333/0.123456789012 1/1'"), "{joined}");
        assert!(!joined.contains("0.3333/0.1235"), "{joined}");
    }

    #[test]
    fn fx04_p0b_layers_generate_expected_filters_and_seeded_plan_hash() {
        let recipe = |seed: u32, waveform: &str| -> EffectRecipeInput {
            serde_json::from_value(serde_json::json!({
                "clipId": "c1",
                "fpsNum": 30,
                "fpsDen": 1,
                "effectStack": [
                    {"id": "fx-scan", "kind": "video", "type": "scanlines", "enabled": true,
                     "params": {"spacing": 5, "darkness": 0.4, "softness": 0.3}},
                    {"id": "fx-shift", "kind": "video", "type": "rgbShift", "enabled": true,
                     "params": {"redX": 3, "redY": 1, "greenX": 0, "greenY": 0, "blueX": -3, "blueY": -1}},
                    {"id": "fx-bleed", "kind": "video", "type": "colorBleed", "enabled": true,
                     "params": {"blur": 2, "delay": 1}},
                    {"id": "fx-flicker", "kind": "video", "type": "brightnessFlicker", "enabled": true,
                     "params": {"amount": 0.25, "frequency": 5, "waveform": waveform, "seed": seed}},
                    {"id": "fx-jitter", "kind": "video", "type": "jitter", "enabled": true,
                     "params": {"amplitudeX": 5, "amplitudeY": 3, "frequency": 4, "seed": seed}},
                    {"id": "fx-pixel", "kind": "video", "type": "pixelate", "enabled": true,
                     "params": {"blockSize": 8}}
                ]
            })).unwrap()
        };
        let plan = build_effect_render_plan(48_000, &settings(), &[recipe(9, "sine")]).unwrap();
        let joined = plan.clip_filters[0].filters.join(",");
        assert!(joined.contains("mod(Y,5)"), "{joined}");
        assert!(joined.contains("rgbashift=rh=3:rv=1:gh=0:gv=0:bh=-3:bv=-1:edge=smear"), "{joined}");
        assert!(joined.contains("0.2126*r(X,Y)+0.7152*g(X,Y)+0.0722*b(X,Y)"), "{joined}");
        assert!(joined.contains("/9,0,255)"), "{joined}");
        assert!(joined.contains("1+0.250000*(0.6*sin((2*PI*5.000000*N/30.000000)"), "{joined}");
        assert!(joined.contains("floor(5.000000*(") && joined.contains("clip(X-("), "{joined}");
        assert!(joined.contains("pixelize=w=8:h=8:mode=avg"), "{joined}");
        let plan_other_seed = build_effect_render_plan(48_000, &settings(), &[recipe(10, "sine")]).unwrap();
        assert_ne!(plan.plan_hash, plan_other_seed.plan_hash, "temporal seed must affect plan hash");
        let plan_square = build_effect_render_plan(48_000, &settings(), &[recipe(9, "square")]).unwrap();
        assert_ne!(plan.plan_hash, plan_square.plan_hash, "waveform must affect plan hash");
        let square_joined = plan_square.clip_filters[0].filters.join(",");
        assert!(square_joined.contains("if(gte(sin("), "{square_joined}");
        let plan_random = build_effect_render_plan(48_000, &settings(), &[recipe(9, "random")]).unwrap();
        let random_joined = plan_random.clip_filters[0].filters.join(",");
        assert!(random_joined.contains("floor(N*5.000000/30.000000)"), "{random_joined}");
    }

    #[test]
    fn fx04_defaults_match_shared_schema_and_seed_priority() {
        let filters_for = |layer: serde_json::Value| -> Vec<String> {
            let recipe: EffectRecipeInput = serde_json::from_value(serde_json::json!({
                "clipId": "c1",
                "effectStack": [layer]
            })).unwrap();
            let plan = build_effect_render_plan(48_000, &settings(), &[recipe]).unwrap();
            plan.clip_filters[0]
                .filters
                .iter()
                .filter(|f| f.as_str() != "eq=brightness=0.000:contrast=1.000:saturation=1.000")
                .cloned()
                .collect()
        };
        let scan = filters_for(serde_json::json!({
            "id": "fx-scan", "kind": "video", "type": "scanlines", "enabled": true, "params": {}
        }));
        assert!(scan.iter().any(|f| f.contains("mod(Y,4)") && f.contains("1-0.350000*")), "{:?}", scan);
        let shift = filters_for(serde_json::json!({
            "id": "fx-shift", "kind": "video", "type": "rgbShift", "enabled": true, "params": {}
        }));
        assert_eq!(shift, vec!["rgbashift=rh=2:rv=0:gh=0:gv=0:bh=-2:bv=0:edge=smear".to_string()]);
        let bleed = filters_for(serde_json::json!({
            "id": "fx-bleed", "kind": "video", "type": "colorBleed", "enabled": true, "params": {}
        }));
        assert!(bleed.iter().any(|f| f.contains("/25,0,255)")), "{:?}", bleed);
        let pixel = filters_for(serde_json::json!({
            "id": "fx-pixel", "kind": "video", "type": "pixelate", "enabled": true, "params": {}
        }));
        assert_eq!(pixel, vec!["pixelize=w=8:h=8:mode=avg".to_string()]);

        let flicker = |params: serde_json::Value| -> Vec<String> {
            filters_for(serde_json::json!({
                "id": "fx-flicker", "kind": "video", "type": "brightnessFlicker", "enabled": true, "params": params
            }))
        };
        let default_flicker = flicker(serde_json::json!({"amount": 0.2}));
        assert!(default_flicker.iter().any(|f| f.contains("1+0.200000*(0.6*sin(")), "{:?}", default_flicker);
        let seed_zero = flicker(serde_json::json!({"amount": 0.2, "seed": 0}));
        let meta_seed = flicker(serde_json::json!({"amount": 0.2, "__fx01": {"seed": 33}}));
        let explicit_zero_meta = flicker(serde_json::json!({"amount": 0.2, "seed": 0, "__fx01": {"seed": 33}}));
        assert_ne!(default_flicker, seed_zero);
        assert_eq!(explicit_zero_meta, seed_zero, "explicit seed 0 wins over FX01 seed");
        assert_ne!(meta_seed, default_flicker, "FX01 instance seed applies when omitted");

        let jitter = |params: serde_json::Value| -> Vec<String> {
            filters_for(serde_json::json!({
                "id": "fx-jitter", "kind": "video", "type": "jitter", "enabled": true, "params": params
            }))
        };
        let default_jitter = jitter(serde_json::json!({}));
        assert!(default_jitter.iter().any(|f| f.contains("floor(4.000000*(")), "{:?}", default_jitter);
        let jitter_meta = jitter(serde_json::json!({"__fx01": {"seed": 44}}));
        let jitter_zero = jitter(serde_json::json!({"seed": 0, "__fx01": {"seed": 44}}));
        assert_ne!(jitter_meta, default_jitter);
        assert_eq!(jitter_zero, jitter(serde_json::json!({"seed": 0})));
    }

    #[test]
    fn unknown_format_is_rejected() {
        let mut s = settings();
        s.format = "avi".into();
        assert!(build_effect_render_plan(48_000, &s, &[]).is_err());
    }
}
