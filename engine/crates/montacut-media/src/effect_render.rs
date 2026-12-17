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

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ExportSettingsInput {
    pub format: String, // "mp4" | "mov" | "gif"
    #[serde(default)]
    pub aspect: Option<String>, // "16:9" | "9:16" | "1:1"
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    #[serde(alias = "bitrateMbps")]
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
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ClipEffectFilters {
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
pub struct EffectRenderPlan {
    pub format: String,
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub bitrate_kbps: u32,
    /// Final output filter stage (scale/fps), applied after concat.
    pub output_filter: String,
    /// Encode args appended after the codec args (bitrate cap + container).
    pub encode_args: Vec<String>,
    /// Per-clip filters sorted by clip_id.
    pub clip_filters: Vec<ClipEffectFilters>,
    /// Text/sticker PNG overlays sorted by (clip_id, kind).
    pub text_overlays: Vec<ClipTextOverlay>,
    pub plan_hash: String,
}

impl EffectRenderPlan {
    pub fn filters_for_clip(&self, clip_id: &str) -> Option<&[String]> {
        self.clip_filters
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

/// Deterministic ffmpeg filter list for one clip recipe (render path).
pub fn clip_effect_filters(r: &EffectRecipeInput) -> Vec<String> {
    let (pb, pc, ps, pt, ptint) = preset_grade(&r.preset);
    let k = clamp(r.preset_strength, 0.0, 1.0);
    let brightness = clamp(r.color.brightness, -1.0, 1.0) + pb * k;
    let contrast = clamp(r.color.contrast, -1.0, 1.0) + pc * k;
    let saturation = clamp(r.color.saturation, -1.0, 2.0) + ps * k;
    let temperature = clamp(r.color.temperature, -1.0, 1.0) + pt * k;
    let tint = clamp(r.color.tint, -1.0, 1.0) + ptint * k;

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
    if !r.color.lut.trim().is_empty() {
        plan.push(format!("lut3d=file={}", escape_filter_value(r.color.lut.trim())));
    }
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
    let width = settings.width.clamp(144, 7680) & !1;
    let height = settings.height.clamp(144, 7680) & !1;
    let fps = settings.fps.clamp(1, 120);
    let bitrate_mbps = clamp(settings.bitrate_mbps, 0.1, 200.0);
    let bitrate_kbps = (bitrate_mbps * 1000.0).round() as u32;

    let mut by_clip: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut text_overlays: Vec<ClipTextOverlay> = Vec::new();
    for r in recipes {
        by_clip.insert(r.clip_id.clone(), clip_effect_filters(r));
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
    }
    text_overlays.sort_by(|a, b| a.clip_id.cmp(&b.clip_id).then(a.kind.cmp(&b.kind)));
    text_overlays.dedup();
    let clip_filters: Vec<ClipEffectFilters> = by_clip
        .into_iter()
        .map(|(clip_id, filters)| ClipEffectFilters { clip_id, filters })
        .collect();

    let output_filter = format!(
        "scale=w={width}:h={height}:flags=bicubic+accurate_rnd+bitexact,setsar=1,fps={fps}:round=near"
    );
    let mut encode_args = vec![
        "-r".to_string(),
        fps.to_string(),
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

    let mut canonical = format!("{format}|{width}x{height}|{fps}|{bitrate_kbps}|{output_filter}");
    for c in &clip_filters {
        canonical.push('|');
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
    let plan_hash = fnv1a_hex(canonical.as_bytes());

    Ok(EffectRenderPlan {
        format,
        width,
        height,
        fps,
        bitrate_kbps,
        output_filter,
        encode_args,
        clip_filters,
        text_overlays,
        plan_hash,
    })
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
    fn same_recipe_same_plan_regardless_of_input_order() {
        let a = build_effect_render_plan(&settings(), &[recipe("c2"), recipe("c1")]).unwrap();
        let b = build_effect_render_plan(&settings(), &[recipe("c1"), recipe("c2")]).unwrap();
        assert_eq!(a, b);
        assert_eq!(a.plan_hash, b.plan_hash);
        assert_eq!(a.clip_filters[0].clip_id, "c1");
    }

    #[test]
    fn filters_cover_color_style_chroma_sticker_text() {
        let plan = build_effect_render_plan(&settings(), &[recipe("c1")]).unwrap();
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
        let plan = build_effect_render_plan(&s, &[]).unwrap();
        assert!(plan.output_filter.contains("scale=w=1080:h=1920"));
        assert!(plan.output_filter.contains("fps=60"));
        assert!(plan.encode_args.windows(2).any(|w| w == ["-b:v", "8000k"]));
        assert!(plan.encode_args.windows(2).any(|w| w == ["-f", "mov"]));
        let other = build_effect_render_plan(&settings(), &[]).unwrap();
        assert_ne!(plan.plan_hash, other.plan_hash);
    }

    #[test]
    fn unknown_format_is_rejected() {
        let mut s = settings();
        s.format = "avi".into();
        assert!(build_effect_render_plan(&s, &[]).is_err());
    }
}
