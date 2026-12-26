//! Deterministic Korean/Unicode PNG subtitle rasterizer and safe-area inspector.
//! Shared by `montacut-media` FFmpeg render (`overlay=0:0:enable='between(n,...)'`)
//! and `desktop` preview compositor so preview and export subtitles stay pixel-identical.

use montacut_ir::model::{TextClipPosition, TextClipStyle};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::{Mutex, OnceLock};

use crate::font_resolve::{self, ResolvedFont};
pub use crate::font_resolve::{
    DEFAULT_MACOS_SUBTITLE_FONT_ID, DEFAULT_MACOS_SUBTITLE_FONT_PATH, FALLBACK_BITMAP_FONT_ID,
    WIN_LINUX_SUBTITLE_RASTER_UNVERIFIED,
};

pub const SAFE_LEFT_PCT: i32 = 6;
pub const SAFE_RIGHT_PCT: i32 = 94;
pub const SAFE_TOP_PCT: i32 = 12;
pub const SAFE_BOTTOM_PCT: i32 = 82;
pub const MAX_SUBTITLE_LINES: usize = 3;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SubtitleStyle {
    pub font_size_px: f64,
    pub line_spacing_px: f64,
    pub padding_x_px: i32,
    pub padding_y_px: i32,
    pub radius_px: i32,
    pub bg_color: [u8; 3],
    pub bg_alpha: u8,
    pub text_color: [u8; 3],
    pub outline_color: [u8; 3],
    pub outline_width_px: f64,
    pub outline_alpha: f64,
    pub position: TextClipPosition,
    pub font_family: Option<String>,
    pub max_lines: usize,
    pub shadow_alpha: u8,
    pub shadow_blur_px: f64,
    pub shadow_offset_y: f64,
}

impl SubtitleStyle {
    pub fn shorts_default(width: u32, height: u32) -> Self {
        let h = height.max(320) as f64;
        let w = width.max(240) as f64;
        let font_size_px = (h * 0.0285).round().clamp(20.0, 68.0);
        let line_spacing_px = (font_size_px * 0.28).round().max(6.0);
        let pad_x = ((w * 0.022).round() as i32).max(12);
        let pad_y = ((h * 0.010).round() as i32).max(8);
        Self {
            font_size_px,
            line_spacing_px,
            padding_x_px: pad_x,
            padding_y_px: pad_y,
            radius_px: 14,
            bg_color: [0, 0, 0],
            bg_alpha: 176,
            text_color: [255, 255, 255],
            outline_color: [0, 0, 0],
            outline_width_px: (font_size_px * 0.08).clamp(2.5, 5.0),
            outline_alpha: 0.95,
            position: TextClipPosition::BottomCenter,
            font_family: None,
            max_lines: MAX_SUBTITLE_LINES,
            shadow_alpha: 0,
            shadow_blur_px: 0.0,
            shadow_offset_y: 0.0,
        }
    }

    pub fn wedding_default(width: u32, height: u32) -> Self {
        let mut style = Self::shorts_default(width, height);
        style.bg_alpha = 0;
        style.font_family = Some("Noto Serif KR".into());
        style.outline_width_px = 0.8;
        style.outline_color = [0, 0, 0];
        style.outline_alpha = 0.22;
        style.shadow_alpha = 115;
        style.shadow_blur_px = 8.0;
        style.shadow_offset_y = 2.0;
        style
    }
}

fn parse_hex_rgb(raw: &str, fallback: [u8; 3]) -> [u8; 3] {
    let s = raw.trim().trim_start_matches('#');
    if !s.is_ascii() || (s.len() != 6 && s.len() != 8) {
        return fallback;
    }
    let parse = |i: usize| u8::from_str_radix(&s[i..i + 2], 16).ok();
    match (parse(0), parse(2), parse(4)) {
        (Some(r), Some(g), Some(b)) => [r, g, b],
        _ => fallback,
    }
}

/// Converts persisted text-clip style into concrete pixel layout for a canvas.
/// `None` keeps the legacy subtitle look and layout exactly.
pub fn subtitle_style_for_text_clip(
    width: u32,
    height: u32,
    clip_style: Option<&TextClipStyle>,
) -> SubtitleStyle {
    let mut style = SubtitleStyle::shorts_default(width, height);
    if let Some(cs) = clip_style {
        let font_size = cs.font_size_px.clamp(8, 400) as f64;
        style.font_size_px = font_size;
        style.line_spacing_px = (font_size * 0.28).round().max(6.0);
        style.padding_x_px = ((font_size * 0.55).round() as i32).max(8);
        style.padding_y_px = ((font_size * 0.28).round() as i32).max(6);
        style.radius_px = ((font_size * 0.28).round() as i32).max(0);
        style.bg_color = parse_hex_rgb(&cs.background_color, [0, 0, 0]);
        style.bg_alpha = cs.background_alpha.min(255) as u8;
        style.text_color = parse_hex_rgb(&cs.color, [255, 255, 255]);
        style.outline_color = parse_hex_rgb(&cs.outline_color, [0, 0, 0]);
        style.outline_width_px = cs.outline_width_px.min(20) as f64;
        style.position = cs.position;
        let fam = cs.font_family.trim();
        style.font_family = if fam.is_empty() {
            None
        } else {
            Some(fam.to_string())
        };
        if style
            .font_family
            .as_deref()
            .is_some_and(font_resolve::is_wedding_serif)
        {
            style.bg_alpha = 0;
            style.outline_width_px = style.outline_width_px.min(0.8);
            style.outline_alpha = 0.22;
            style.shadow_alpha = 115;
            style.shadow_blur_px = 8.0;
            style.shadow_offset_y = 2.0;
        }
    }
    style
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SubtitleCheckMetrics {
    pub width: u32,
    pub height: u32,
    pub font_id: String,
    pub font_path: String,
    pub font_sha256: String,
    pub lines: Vec<String>,
    pub line_count: usize,
    pub max_line_width_px: u32,
    pub safe_width_px: u32,
    pub box_x: i32,
    pub box_y: i32,
    pub box_w: i32,
    pub box_h: i32,
    pub clipped: bool,
    pub out_of_safe_area: bool,
    pub missing_glyph_count: usize,
    pub missing_glyphs: Vec<char>,
    #[serde(default)]
    pub font_fallback_unverified: bool,
}

#[derive(Debug, Clone)]
pub struct SubtitleRasterResult {
    pub metrics: SubtitleCheckMetrics,
    pub rgba: Vec<u8>,
    pub png_bytes: Vec<u8>,
    pub png_sha256: String,
}

fn resolved_font() -> &'static ResolvedFont {
    static CACHE: OnceLock<ResolvedFont> = OnceLock::new();
    CACHE.get_or_init(font_resolve::resolve_subtitle_font)
}

pub fn resolve_subtitle_font_info() -> (String, String, String) {
    let cached = resolved_font();
    (
        cached.font_id.clone(),
        cached.font_path.clone(),
        cached.font_sha256.clone(),
    )
}

pub fn try_resolve_subtitle_font_info_for_family(
    family: Option<&str>,
) -> Result<(String, String, String), String> {
    let Some(family) = family.map(str::trim).filter(|f| !f.is_empty()) else {
        return Ok(resolve_subtitle_font_info());
    };
    if family == DEFAULT_MACOS_SUBTITLE_FONT_ID {
        return Ok(resolve_subtitle_font_info());
    }
    static FAMILY_CACHE: OnceLock<Mutex<HashMap<String, (String, String, String)>>> =
        OnceLock::new();
    let cache = FAMILY_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(guard) = cache.lock()
        && let Some(hit) = guard.get(family)
    {
        return Ok(hit.clone());
    }
    let resolved = font_resolve::resolve_font_family_required(family, std::env::consts::OS)?;
    let info = (resolved.font_id, resolved.font_path, resolved.font_sha256);
    if let Ok(mut guard) = cache.lock() {
        guard.insert(family.to_string(), info.clone());
    }
    Ok(info)
}

pub fn resolve_subtitle_font_info_for_family(family: Option<&str>) -> (String, String, String) {
    try_resolve_subtitle_font_info_for_family(family)
        .expect("explicit subtitle font family must resolve without silent sans fallback")
}

pub fn inspect_subtitle_layout(
    text: &str,
    width: u32,
    height: u32,
) -> Result<SubtitleCheckMetrics, String> {
    let style = SubtitleStyle::shorts_default(width, height);
    let (metrics, _) = rasterize_internal(text, width, height, &style, false)?;
    Ok(metrics)
}

pub fn rasterize_subtitle_png(
    text: &str,
    width: u32,
    height: u32,
) -> Result<SubtitleRasterResult, String> {
    let style = SubtitleStyle::shorts_default(width, height);
    rasterize_subtitle_png_with_style(text, width, height, &style)
}

pub fn rasterize_subtitle_png_with_style(
    text: &str,
    width: u32,
    height: u32,
    style: &SubtitleStyle,
) -> Result<SubtitleRasterResult, String> {
    let (metrics, rgba) = rasterize_internal(text, width, height, style, true)?;
    let png_bytes = encode_rgba_png(width, height, &rgba)?;
    let mut h = Sha256::new();
    h.update(&png_bytes);
    let png_sha256 = hex_lower(&h.finalize());
    Ok(SubtitleRasterResult {
        metrics,
        rgba,
        png_bytes,
        png_sha256,
    })
}

pub fn inspect_subtitle_layout_with_style(
    text: &str,
    width: u32,
    height: u32,
    style: &SubtitleStyle,
) -> Result<SubtitleCheckMetrics, String> {
    let (metrics, _) = rasterize_internal(text, width, height, style, false)?;
    Ok(metrics)
}

fn rasterize_internal(
    text: &str,
    width: u32,
    height: u32,
    style: &SubtitleStyle,
    render_pixels: bool,
) -> Result<(SubtitleCheckMetrics, Vec<u8>), String> {
    if width == 0 || height == 0 {
        return Err("subtitle canvas dimensions must be non-zero".into());
    }
    if let Some(family) = style
        .font_family
        .as_deref()
        .map(str::trim)
        .filter(|f| !f.is_empty() && *f != DEFAULT_MACOS_SUBTITLE_FONT_ID)
    {
        font_resolve::resolve_font_family_required(family, std::env::consts::OS)?;
    }
    let safe_left = (width as i32 * SAFE_LEFT_PCT) / 100;
    let safe_right = (width as i32 * SAFE_RIGHT_PCT) / 100;
    let safe_top = (height as i32 * SAFE_TOP_PCT) / 100;
    let safe_bottom = if style
        .font_family
        .as_deref()
        .is_some_and(font_resolve::is_wedding_serif)
    {
        (height as f64 * 0.85).floor() as i32
    } else {
        (height as i32 * SAFE_BOTTOM_PCT) / 100
    };
    let safe_width = (safe_right - safe_left).max(16) as u32;
    let max_text_width = (safe_width as i32 - style.padding_x_px * 2).max(16) as f64;

    #[cfg(target_os = "macos")]
    {
        macos_ct::rasterize_macos(
            text,
            width,
            height,
            style,
            safe_left,
            safe_right,
            safe_top,
            safe_bottom,
            safe_width,
            max_text_width,
            render_pixels,
        )
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = render_pixels;
        rasterize_fallback(
            text,
            width,
            height,
            style,
            safe_left,
            safe_right,
            safe_top,
            safe_bottom,
            safe_width,
            max_text_width,
        )
    }
}

fn wrap_paragraphs<F>(text: &str, max_text_width: f64, mut measure_width: F) -> Vec<String>
where
    F: FnMut(&str) -> f64,
{
    let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
    let mut lines = Vec::new();
    for raw_para in normalized.split('\n') {
        if raw_para.is_empty() {
            lines.push(String::new());
            continue;
        }
        if measure_width(raw_para) <= max_text_width {
            lines.push(raw_para.to_string());
            continue;
        }
        // Greedy word-aware wrap with char-level fallback for dense Korean strings.
        let mut current = String::new();
        for token in split_tokens_preserving_spaces(raw_para) {
            let candidate = format!("{current}{token}");
            if current.is_empty() || measure_width(&candidate) <= max_text_width {
                current = candidate;
            } else if measure_width(token.trim_start()) <= max_text_width {
                lines.push(current.trim_end().to_string());
                current = token.trim_start().to_string();
            } else {
                for ch in token.chars() {
                    let cand_ch = format!("{current}{ch}");
                    if current.is_empty() || measure_width(&cand_ch) <= max_text_width {
                        current = cand_ch;
                    } else {
                        lines.push(current.trim_end().to_string());
                        current = ch.to_string();
                    }
                }
            }
        }
        if !current.trim().is_empty() || lines.is_empty() {
            lines.push(current.trim_end().to_string());
        }
    }
    if lines.is_empty() {
        lines.push(String::new());
    }
    lines
}

fn split_tokens_preserving_spaces(input: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut start = 0usize;
    let mut prev_ws = None;
    for (idx, ch) in input.char_indices() {
        let is_ws = ch.is_whitespace();
        if let Some(pw) = prev_ws
            && pw != is_ws
            && idx > start
        {
            out.push(&input[start..idx]);
            start = idx;
        }
        prev_ws = Some(is_ws);
    }
    if start < input.len() {
        out.push(&input[start..]);
    }
    out
}

fn draw_rounded_pill(
    rgba: &mut [u8],
    canvas_w: u32,
    canvas_h: u32,
    x: i32,
    y: i32,
    w: i32,
    h: i32,
    radius: i32,
    alpha: u8,
    color: [u8; 3],
    premultiplied: bool,
) {
    if w <= 0 || h <= 0 || alpha == 0 {
        return;
    }
    let r = radius.min(w / 2).min(h / 2).max(0);
    let x0 = x.max(0);
    let y0 = y.max(0);
    let x1 = (x + w).min(canvas_w as i32);
    let y1 = (y + h).min(canvas_h as i32);
    for py in y0..y1 {
        let dy_top = py - y;
        let dy_bot = (y + h - 1) - py;
        let dy_edge = dy_top.min(dy_bot);
        for px in x0..x1 {
            let dx_left = px - x;
            let dx_right = (x + w - 1) - px;
            let dx_edge = dx_left.min(dx_right);
            if r > 0 && dx_edge < r && dy_edge < r {
                let cx = r - dx_edge;
                let cy = r - dy_edge;
                if cx * cx + cy * cy > r * r {
                    continue;
                }
            }
            let off = ((py as usize) * (canvas_w as usize) + (px as usize)) * 4;
            let a = rgba[off + 3].max(alpha);
            if premultiplied {
                let scale = |c: u8| ((c as u16 * a as u16) / 255) as u8;
                rgba[off] = scale(color[0]);
                rgba[off + 1] = scale(color[1]);
                rgba[off + 2] = scale(color[2]);
            } else {
                rgba[off] = color[0];
                rgba[off + 1] = color[1];
                rgba[off + 2] = color[2];
            }
            rgba[off + 3] = a;
        }
    }
}

fn compute_box_origin(
    width: u32,
    height: u32,
    box_w: i32,
    box_h: i32,
    style: &SubtitleStyle,
    safe_left: i32,
    safe_right: i32,
    safe_top: i32,
    safe_bottom: i32,
) -> (i32, i32) {
    let (hpos, vpos) = match style.position {
        TextClipPosition::TopLeft => (0, 0),
        TextClipPosition::TopCenter => (1, 0),
        TextClipPosition::TopRight => (2, 0),
        TextClipPosition::MiddleLeft => (0, 1),
        TextClipPosition::MiddleCenter => (1, 1),
        TextClipPosition::MiddleRight => (2, 1),
        TextClipPosition::BottomLeft => (0, 2),
        TextClipPosition::BottomCenter => (1, 2),
        TextClipPosition::BottomRight => (2, 2),
    };
    let x = match hpos {
        0 => safe_left,
        2 => safe_right - box_w,
        _ => (width as i32 - box_w) / 2,
    };
    let y = match vpos {
        0 => safe_top + 16,
        1 => (height as i32 - box_h) / 2,
        _ => safe_bottom - 16 - box_h,
    };
    let max_x = (width as i32 - box_w).max(0);
    let max_y = (height as i32 - box_h).max(0);
    let y = if style
        .font_family
        .as_deref()
        .is_some_and(font_resolve::is_wedding_serif)
    {
        y.min(safe_bottom - box_h)
    } else {
        y
    };
    (x.clamp(0, max_x), y.clamp(0, max_y))
}

fn text_align_offset(hpos: i32, box_x: i32, box_w: i32, pad_x: i32, line_w: f64) -> f64 {
    match hpos {
        0 => (box_x + pad_x) as f64,
        2 => (box_x + box_w - pad_x) as f64 - line_w,
        _ => box_x as f64 + (box_w as f64 - line_w) * 0.5,
    }
}

fn horizontal_position_index(pos: TextClipPosition) -> i32 {
    match pos {
        TextClipPosition::TopLeft | TextClipPosition::MiddleLeft | TextClipPosition::BottomLeft => {
            0
        }
        TextClipPosition::TopRight
        | TextClipPosition::MiddleRight
        | TextClipPosition::BottomRight => 2,
        _ => 1,
    }
}

#[cfg(not(target_os = "macos"))]
fn rasterize_fallback(
    text: &str,
    width: u32,
    height: u32,
    style: &SubtitleStyle,
    safe_left: i32,
    safe_right: i32,
    safe_top: i32,
    safe_bottom: i32,
    safe_width: u32,
    max_text_width: f64,
) -> Result<(SubtitleCheckMetrics, Vec<u8>), String> {
    let requested_resolved = style
        .font_family
        .as_deref()
        .map(str::trim)
        .filter(|family| !family.is_empty() && *family != DEFAULT_MACOS_SUBTITLE_FONT_ID)
        .map(|family| font_resolve::resolve_font_family_required(family, std::env::consts::OS))
        .transpose()?;
    let resolved = requested_resolved.as_ref().unwrap_or_else(|| resolved_font());
    let missing_glyphs = if resolved.is_fallback_bitmap {
        font_resolve::missing_glyphs_for_bitmap_fallback(text)
    } else {
        Vec::new()
    };
    let missing_glyph_count = missing_glyphs.len();
    let font_fallback_unverified = resolved.font_fallback_unverified;
    let char_w = (style.font_size_px * 0.55).max(8.0);
    let lines = wrap_paragraphs(text, max_text_width, |s| {
        (s.chars().count() as f64) * char_w
    });
    let line_count = lines.len();
    let line_h = (style.font_size_px * 1.15).ceil() as i32;
    let max_w = lines
        .iter()
        .map(|l| ((l.chars().count() as f64) * char_w).ceil() as i32)
        .max()
        .unwrap_or(0);
    let total_text_h = (line_count as i32) * line_h
        + ((line_count.saturating_sub(1)) as i32) * (style.line_spacing_px.round() as i32);
    let box_w = if max_w == 0 {
        0
    } else {
        (max_w + style.padding_x_px * 2).min(width as i32)
    };
    let box_h = if max_w == 0 {
        0
    } else {
        total_text_h + style.padding_y_px * 2
    };
    let (box_x, box_y) = compute_box_origin(
        width,
        height,
        box_w,
        box_h,
        style,
        safe_left,
        safe_right,
        safe_top,
        safe_bottom,
    );
    let clipped = line_count > style.max_lines || (max_w as f64) > max_text_width;
    let out_of_safe_area = box_w > 0
        && (box_x < safe_left
            || (box_x + box_w) > safe_right
            || box_y < safe_top
            || (box_y + box_h) > safe_bottom);

    let mut rgba = vec![0u8; (width as usize) * (height as usize) * 4];
    if box_w > 0 && box_h > 0 {
        draw_rounded_pill(
            &mut rgba,
            width,
            height,
            box_x,
            box_y,
            box_w,
            box_h,
            style.radius_px,
            style.bg_alpha,
            style.bg_color,
            false,
        );
    }

    Ok((
        SubtitleCheckMetrics {
            width,
            height,
            font_id: resolved.font_id.clone(),
            font_path: resolved.font_path.clone(),
            font_sha256: resolved.font_sha256.clone(),
            lines,
            line_count,
            max_line_width_px: max_w.max(0) as u32,
            safe_width_px: safe_width,
            box_x,
            box_y,
            box_w,
            box_h,
            clipped,
            out_of_safe_area,
            missing_glyph_count,
            missing_glyphs,
            font_fallback_unverified,
        },
        rgba,
    ))
}

#[cfg(target_os = "macos")]
mod macos_ct {
    use super::*;
    use std::ffi::c_void;
    use std::ptr;

    type CFIndex = isize;
    type CFAllocatorRef = *const c_void;
    type CFTypeRef = *const c_void;
    type CFStringRef = *const c_void;
    type CFURLRef = *const c_void;
    type CFArrayRef = *const c_void;
    type CFDictionaryRef = *const c_void;
    type CFMutableDictionaryRef = *mut c_void;
    type CFAttributedStringRef = *const c_void;
    type CTFontDescriptorRef = *const c_void;
    type CTFontRef = *const c_void;
    type CTLineRef = *const c_void;
    type CGColorSpaceRef = *const c_void;
    type CGContextRef = *const c_void;
    type CGColorRef = *const c_void;

    #[repr(C)]
    struct CGSize {
        width: f64,
        height: f64,
    }

    const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
    // Byte-addressed premultiplied RGBA (`[R, G, B, A]`): `kCGImageAlphaPremultipliedLast = 1`.
    const K_CG_IMAGE_ALPHA_PREMULTIPLIED_LAST: u32 = 1;
    const K_CG_TEXT_FILL: i32 = 0;
    const K_CG_TEXT_STROKE: i32 = 1;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct CGAffineTransform {
        a: f64,
        b: f64,
        c: f64,
        d: f64,
        tx: f64,
        ty: f64,
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        static kCFTypeDictionaryKeyCallBacks: c_void;
        static kCFTypeDictionaryValueCallBacks: c_void;
        static kCFBooleanTrue: CFTypeRef;

        fn CFRelease(cf: CFTypeRef);
        fn CFStringCreateWithBytes(
            alloc: CFAllocatorRef,
            bytes: *const u8,
            num_bytes: CFIndex,
            encoding: u32,
            is_external_representation: u8,
        ) -> CFStringRef;
        fn CFURLCreateFromFileSystemRepresentation(
            alloc: CFAllocatorRef,
            buffer: *const u8,
            buf_len: CFIndex,
            is_directory: u8,
        ) -> CFURLRef;
        fn CFArrayGetCount(the_array: CFArrayRef) -> CFIndex;
        fn CFArrayGetValueAtIndex(the_array: CFArrayRef, idx: CFIndex) -> *const c_void;
        fn CFDictionaryCreateMutable(
            allocator: CFAllocatorRef,
            capacity: CFIndex,
            key_callbacks: *const c_void,
            value_callbacks: *const c_void,
        ) -> CFMutableDictionaryRef;
        fn CFDictionarySetValue(
            the_dict: CFMutableDictionaryRef,
            key: *const c_void,
            value: *const c_void,
        );
        fn CFAttributedStringCreate(
            alloc: CFAllocatorRef,
            str_: CFStringRef,
            attributes: CFDictionaryRef,
        ) -> CFAttributedStringRef;
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGColorSpaceCreateDeviceRGB() -> CGColorSpaceRef;
        fn CGColorSpaceRelease(space: CGColorSpaceRef);
        fn CGBitmapContextCreate(
            data: *mut u8,
            width: usize,
            height: usize,
            bits_per_component: usize,
            bytes_per_row: usize,
            space: CGColorSpaceRef,
            bitmap_info: u32,
        ) -> CGContextRef;
        fn CGContextRelease(c: CGContextRef);
        fn CGContextSetTextMatrix(c: CGContextRef, t: CGAffineTransform);
        fn CGContextSetTextPosition(c: CGContextRef, x: f64, y: f64);
        fn CGContextSetRGBFillColor(c: CGContextRef, r: f64, g: f64, b: f64, a: f64);
        fn CGContextSetRGBStrokeColor(c: CGContextRef, r: f64, g: f64, b: f64, a: f64);
        fn CGContextSetLineWidth(c: CGContextRef, width: f64);
        fn CGContextSetTextDrawingMode(c: CGContextRef, mode: i32);
        fn CGContextSetShadowWithColor(
            c: CGContextRef,
            offset: CGSize,
            blur: f64,
            color: CGColorRef,
        );
        fn CGColorCreateGenericRGB(r: f64, g: f64, b: f64, a: f64) -> CGColorRef;
    }

    #[link(name = "CoreText", kind = "framework")]
    unsafe extern "C" {
        static kCTFontAttributeName: CFStringRef;
        static kCTForegroundColorFromContextAttributeName: CFStringRef;

        fn CTFontManagerCreateFontDescriptorsFromURL(file_url: CFURLRef) -> CFArrayRef;
        fn CTFontCreateWithFontDescriptor(
            descriptor: CTFontDescriptorRef,
            size: f64,
            matrix: *const CGAffineTransform,
        ) -> CTFontRef;
        fn CTFontCreateWithName(
            name: CFStringRef,
            size: f64,
            matrix: *const CGAffineTransform,
        ) -> CTFontRef;
        fn CTFontGetGlyphsForCharacters(
            font: CTFontRef,
            characters: *const u16,
            glyphs: *mut u16,
            count: CFIndex,
        ) -> u8;
        fn CTLineCreateWithAttributedString(attr_string: CFAttributedStringRef) -> CTLineRef;
        fn CTLineGetTypographicBounds(
            line: CTLineRef,
            ascent: *mut f64,
            descent: *mut f64,
            leading: *mut f64,
        ) -> f64;
        fn CTLineDraw(line: CTLineRef, context: CGContextRef);
    }

    struct CfOwned(CFTypeRef);
    impl Drop for CfOwned {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { CFRelease(self.0) };
            }
        }
    }

    unsafe fn make_cf_string(s: &str) -> Result<CfOwned, String> {
        let cf = unsafe {
            CFStringCreateWithBytes(
                ptr::null(),
                s.as_ptr(),
                s.len() as CFIndex,
                K_CF_STRING_ENCODING_UTF8,
                0,
            )
        };
        if cf.is_null() {
            return Err("CFStringCreateWithBytes failed".into());
        }
        Ok(CfOwned(cf))
    }

    unsafe fn load_subtitle_ct_font(
        font_path: &str,
        font_family: Option<&str>,
        size_px: f64,
    ) -> Result<CfOwned, String> {
        // Load the resolved font file directly. CTFontCreateWithName("AppleSDGothicNeo")
        // resolves to Helvetica on macOS (the CoreText family name is "Apple SD Gothic Neo"),
        // which silently dropped Hangul glyphs and blocked export at the pre-render gate.
        if Path::new(font_path).is_file() {
            let url = unsafe {
                CFURLCreateFromFileSystemRepresentation(
                    ptr::null(),
                    font_path.as_ptr(),
                    font_path.len() as CFIndex,
                    0,
                )
            };
            if !url.is_null() {
                let _url_guard = CfOwned(url);
                let descs = unsafe { CTFontManagerCreateFontDescriptorsFromURL(url) };
                if !descs.is_null() {
                    let _descs_guard = CfOwned(descs);
                    let count = unsafe { CFArrayGetCount(descs) };
                    // Prefer Bold/SemiBold weight if available in TTC (index > 0) or index 0 cleanly.
                    if count > 0 {
                        let pick_idx = if count > 2 { 2 } else { 0 };
                        let desc = unsafe { CFArrayGetValueAtIndex(descs, pick_idx) };
                        let font =
                            unsafe { CTFontCreateWithFontDescriptor(desc, size_px, ptr::null()) };
                        if !font.is_null() {
                            return Ok(CfOwned(font));
                        }
                    }
                }
            }
        }
        if font_family.is_some_and(font_resolve::is_wedding_serif) {
            return Err(format!(
                "unable to load requested wedding serif font '{}' from {font_path}",
                font_family.unwrap_or("unknown")
            ));
        }
        let fallback_name = unsafe { make_cf_string(DEFAULT_MACOS_SUBTITLE_FONT_ID)? };
        let font = unsafe { CTFontCreateWithName(fallback_name.0, size_px, ptr::null()) };
        if font.is_null() {
            return Err(format!("unable to load CoreText font ({font_path})"));
        }
        Ok(CfOwned(font))
    }

    unsafe fn make_attrs(font: CTFontRef) -> Result<CfOwned, String> {
        let dict = unsafe {
            CFDictionaryCreateMutable(
                ptr::null(),
                2,
                &kCFTypeDictionaryKeyCallBacks as *const c_void,
                &kCFTypeDictionaryValueCallBacks as *const c_void,
            )
        };
        if dict.is_null() {
            return Err("CFDictionaryCreateMutable failed".into());
        }
        unsafe {
            CFDictionarySetValue(dict, kCTFontAttributeName, font);
            CFDictionarySetValue(
                dict,
                kCTForegroundColorFromContextAttributeName,
                kCFBooleanTrue,
            );
        }
        Ok(CfOwned(dict as CFTypeRef))
    }

    unsafe fn make_ct_line(
        s: &str,
        attrs: CFDictionaryRef,
    ) -> Result<(CfOwned, f64, f64, f64), String> {
        let cf_str = unsafe { make_cf_string(s)? };
        let attr_str = unsafe { CFAttributedStringCreate(ptr::null(), cf_str.0, attrs) };
        if attr_str.is_null() {
            return Err("CFAttributedStringCreate failed".into());
        }
        let _attr_guard = CfOwned(attr_str);
        let line = unsafe { CTLineCreateWithAttributedString(attr_str) };
        if line.is_null() {
            return Err("CTLineCreateWithAttributedString failed".into());
        }
        let mut ascent = 0.0f64;
        let mut descent = 0.0f64;
        let mut leading = 0.0f64;
        let width =
            unsafe { CTLineGetTypographicBounds(line, &mut ascent, &mut descent, &mut leading) };
        Ok((CfOwned(line), width, ascent, descent))
    }

    unsafe fn check_missing_glyphs(font: CTFontRef, text: &str) -> Vec<char> {
        let mut missing = Vec::new();
        let mut seen = HashSet::new();
        for ch in text.chars() {
            if ch.is_whitespace() || ch.is_control() || !seen.insert(ch) {
                continue;
            }
            let mut buf = [0u16; 2];
            let units = ch.encode_utf16(&mut buf);
            let mut glyphs = [0u16; 2];
            let ok = unsafe {
                CTFontGetGlyphsForCharacters(
                    font,
                    units.as_ptr(),
                    glyphs.as_mut_ptr(),
                    units.len() as CFIndex,
                )
            };
            if ok == 0 || glyphs[0] == 0 {
                missing.push(ch);
            }
        }
        missing
    }

    #[allow(clippy::too_many_arguments)]
    pub(super) fn rasterize_macos(
        text: &str,
        width: u32,
        height: u32,
        style: &SubtitleStyle,
        safe_left: i32,
        safe_right: i32,
        safe_top: i32,
        safe_bottom: i32,
        safe_width: u32,
        max_text_width: f64,
        render_pixels: bool,
    ) -> Result<(SubtitleCheckMetrics, Vec<u8>), String> {
        let (font_id, font_path, font_sha256) =
            try_resolve_subtitle_font_info_for_family(style.font_family.as_deref())?;
        unsafe {
            let font = load_subtitle_ct_font(
                &font_path,
                style.font_family.as_deref(),
                style.font_size_px,
            )?;
            let attrs = make_attrs(font.0)?;
            let missing_glyphs = check_missing_glyphs(font.0, text);

            let wrapped = wrap_paragraphs(text, max_text_width, |cand| {
                make_ct_line(cand, attrs.0)
                    .map(|(_, w, _, _)| w)
                    .unwrap_or(0.0)
            });

            struct MeasuredLine {
                ct_line: CfOwned,
                width: f64,
                ascent: f64,
                descent: f64,
            }

            let mut measured = Vec::with_capacity(wrapped.len());
            for l in &wrapped {
                let (ct_line, w, asc, desc) = make_ct_line(l, attrs.0)?;
                measured.push(MeasuredLine {
                    ct_line,
                    width: w,
                    ascent: asc.max(style.font_size_px * 0.78),
                    descent: desc.abs().max(style.font_size_px * 0.20),
                });
            }

            let line_count = wrapped.len();
            let max_line_w = measured
                .iter()
                .map(|m| m.width.ceil() as i32)
                .max()
                .unwrap_or(0);
            let total_text_h: f64 = measured
                .iter()
                .enumerate()
                .map(|(i, m)| {
                    m.ascent
                        + m.descent
                        + if i + 1 < measured.len() {
                            style.line_spacing_px
                        } else {
                            0.0
                        }
                })
                .sum();

            let non_empty = measured.iter().any(|m| m.width > 0.5);
            let box_w = if non_empty {
                (max_line_w + style.padding_x_px * 2).max(1)
            } else {
                0
            };
            let box_h = if non_empty {
                (total_text_h.ceil() as i32 + style.padding_y_px * 2).max(1)
            } else {
                0
            };
            let (box_x, box_y) = compute_box_origin(
                width,
                height,
                box_w,
                box_h,
                style,
                safe_left,
                safe_right,
                safe_top,
                safe_bottom,
            );

            let clipped = line_count > style.max_lines
                || (max_line_w as f64) > max_text_width
                || box_h > (safe_bottom - safe_top);
            let out_of_safe_area = box_w > 0
                && (box_x < safe_left
                    || (box_x + box_w) > safe_right
                    || box_y < safe_top
                    || (box_y + box_h) > safe_bottom);

            let mut rgba = if render_pixels {
                vec![0u8; (width as usize) * (height as usize) * 4]
            } else {
                Vec::new()
            };

            if render_pixels && non_empty {
                draw_rounded_pill(
                    &mut rgba,
                    width,
                    height,
                    box_x,
                    box_y,
                    box_w,
                    box_h,
                    style.radius_px,
                    style.bg_alpha,
                    style.bg_color,
                    true,
                );

                let cs = CGColorSpaceCreateDeviceRGB();
                if cs.is_null() {
                    return Err("CGColorSpaceCreateDeviceRGB failed".into());
                }
                struct CsGuard(CGColorSpaceRef);
                impl Drop for CsGuard {
                    fn drop(&mut self) {
                        unsafe { CGColorSpaceRelease(self.0) };
                    }
                }
                let _cs_guard = CsGuard(cs);

                let ctx = CGBitmapContextCreate(
                    rgba.as_mut_ptr(),
                    width as usize,
                    height as usize,
                    8,
                    (width as usize) * 4,
                    cs,
                    K_CG_IMAGE_ALPHA_PREMULTIPLIED_LAST,
                );
                if ctx.is_null() {
                    return Err("CGBitmapContextCreate failed".into());
                }
                struct CtxGuard(CGContextRef);
                impl Drop for CtxGuard {
                    fn drop(&mut self) {
                        unsafe { CGContextRelease(self.0) };
                    }
                }
                let _ctx_guard = CtxGuard(ctx);

                let shadow_color = if style.shadow_alpha > 0 {
                    let color =
                        CGColorCreateGenericRGB(0.0, 0.0, 0.0, style.shadow_alpha as f64 / 255.0);
                    if !color.is_null() {
                        // CGContext is bottom-up; negative Y places the shadow below the glyph.
                        CGContextSetShadowWithColor(
                            ctx,
                            CGSize {
                                width: 0.0,
                                height: -style.shadow_offset_y,
                            },
                            style.shadow_blur_px.clamp(6.0, 10.0),
                            color,
                        );
                    }
                    color
                } else {
                    ptr::null()
                };

                CGContextSetTextMatrix(
                    ctx,
                    CGAffineTransform {
                        a: 1.0,
                        b: 0.0,
                        c: 0.0,
                        d: 1.0,
                        tx: 0.0,
                        ty: 0.0,
                    },
                );

                let mut top_y = (box_y + style.padding_y_px) as f64;
                let stroke_w = style.outline_width_px;
                let hpos = horizontal_position_index(style.position);
                let [or_, og, ob] = style.outline_color;
                let [tr, tg, tb] = style.text_color;
                for m in &measured {
                    let baseline_topdown = top_y + m.ascent;
                    let cg_y = (height as f64) - baseline_topdown;
                    let draw_x = text_align_offset(hpos, box_x, box_w, style.padding_x_px, m.width);

                    if stroke_w > 0.0 {
                        CGContextSetRGBStrokeColor(
                            ctx,
                            or_ as f64 / 255.0,
                            og as f64 / 255.0,
                            ob as f64 / 255.0,
                            style.outline_alpha,
                        );
                        CGContextSetLineWidth(ctx, stroke_w);
                        CGContextSetTextDrawingMode(ctx, K_CG_TEXT_STROKE);
                        CGContextSetTextPosition(ctx, draw_x, cg_y);
                        CTLineDraw(m.ct_line.0, ctx);
                    }

                    CGContextSetRGBFillColor(
                        ctx,
                        tr as f64 / 255.0,
                        tg as f64 / 255.0,
                        tb as f64 / 255.0,
                        1.0,
                    );
                    CGContextSetTextDrawingMode(ctx, K_CG_TEXT_FILL);
                    CGContextSetTextPosition(ctx, draw_x, cg_y);
                    CTLineDraw(m.ct_line.0, ctx);

                    top_y += m.ascent + m.descent + style.line_spacing_px;
                }
                if !shadow_color.is_null() {
                    CGContextSetShadowWithColor(
                        ctx,
                        CGSize {
                            width: 0.0,
                            height: 0.0,
                        },
                        0.0,
                        ptr::null(),
                    );
                    CFRelease(shadow_color);
                }
                drop(_ctx_guard);

                // Convert premultiplied RGBA output from CoreGraphics to straight RGBA for PNG/UI.
                for px in rgba.chunks_exact_mut(4) {
                    let a = px[3];
                    if a > 0 && a < 255 {
                        let a16 = a as u16;
                        px[0] = ((px[0] as u16 * 255) / a16).min(255) as u8;
                        px[1] = ((px[1] as u16 * 255) / a16).min(255) as u8;
                        px[2] = ((px[2] as u16 * 255) / a16).min(255) as u8;
                    }
                }
            }

            let metrics = SubtitleCheckMetrics {
                width,
                height,
                font_id,
                font_path,
                font_sha256,
                lines: wrapped,
                line_count,
                max_line_width_px: max_line_w.max(0) as u32,
                safe_width_px: safe_width,
                box_x,
                box_y,
                box_w,
                box_h,
                clipped,
                out_of_safe_area,
                missing_glyph_count: missing_glyphs.len(),
                missing_glyphs,
                font_fallback_unverified: false,
            };
            Ok((metrics, rgba))
        }
    }
}

/// Pure-Rust PNG encoder (RGBA8, uncompressed zlib stored DEFLATE blocks) requiring zero extra crates.
pub fn encode_rgba_png(width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, String> {
    let expected = (width as usize)
        .checked_mul(height as usize)
        .and_then(|v| v.checked_mul(4))
        .ok_or_else(|| "PNG buffer size overflow".to_string())?;
    if rgba.len() != expected {
        return Err(format!(
            "PNG buffer length mismatch: expected {expected}, got {}",
            rgba.len()
        ));
    }

    let stride = (width as usize) * 4;
    let raw_len = (stride + 1) * (height as usize);
    let mut raw = Vec::with_capacity(raw_len);
    for row in 0..height as usize {
        raw.push(0); // Filter type 0 (None)
        let start = row * stride;
        raw.extend_from_slice(&rgba[start..start + stride]);
    }

    let mut zlib = Vec::with_capacity(raw.len() + (raw.len() / 65535 + 1) * 5 + 6);
    zlib.push(0x78);
    zlib.push(0x01); // CMF/FLG valid zlib header (fastest / uncompressed store)
    let mut offset = 0usize;
    if raw.is_empty() {
        zlib.push(0x01);
        zlib.extend_from_slice(&0u16.to_le_bytes());
        zlib.extend_from_slice(&(!0u16).to_le_bytes());
    } else {
        while offset < raw.len() {
            let chunk_len = (raw.len() - offset).min(65535);
            let is_final = offset + chunk_len == raw.len();
            zlib.push(u8::from(is_final));
            let len16 = chunk_len as u16;
            zlib.extend_from_slice(&len16.to_le_bytes());
            zlib.extend_from_slice(&(!len16).to_le_bytes());
            zlib.extend_from_slice(&raw[offset..offset + chunk_len]);
            offset += chunk_len;
        }
    }
    zlib.extend_from_slice(&adler32(&raw).to_be_bytes());

    let mut out = Vec::with_capacity(8 + 25 + zlib.len() + 12 + 12);
    out.extend_from_slice(&[137, 80, 78, 71, 13, 10, 26, 10]);

    let mut ihdr = [0u8; 13];
    ihdr[0..4].copy_from_slice(&width.to_be_bytes());
    ihdr[4..8].copy_from_slice(&height.to_be_bytes());
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // color type RGBA
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;
    write_png_chunk(&mut out, b"IHDR", &ihdr);
    write_png_chunk(&mut out, b"IDAT", &zlib);
    write_png_chunk(&mut out, b"IEND", &[]);
    Ok(out)
}

fn write_png_chunk(out: &mut Vec<u8>, tag: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    out.extend_from_slice(tag);
    out.extend_from_slice(data);
    let mut crc_buf = Vec::with_capacity(4 + data.len());
    crc_buf.extend_from_slice(tag);
    crc_buf.extend_from_slice(data);
    out.extend_from_slice(&crc32(&crc_buf).to_be_bytes());
}

fn adler32(data: &[u8]) -> u32 {
    const MOD: u32 = 65521;
    let mut a: u32 = 1;
    let mut b: u32 = 0;
    for &byte in data {
        a = (a + byte as u32) % MOD;
        b = (b + a) % MOD;
    }
    (b << 16) | a
}

fn crc32(data: &[u8]) -> u32 {
    let mut crc: u32 = 0xffff_ffff;
    for &b in data {
        crc ^= b as u32;
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xedb8_8320 & mask);
        }
    }
    !crc
}

fn hex_lower(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write;
        let _ = write!(&mut s, "{b:02x}");
    }
    s
}

#[cfg(test)]
mod tests {
    #[test]
    fn hex_color_regression() {
        let parse = |raw: &str| super::parse_hex_rgb(raw, [1, 2, 3]);
        for raw in ["#가나", "가나다", "#가나00", "가"] {
            assert_eq!(parse(raw), [1, 2, 3]);
        }
        assert_eq!(parse("#00ff00"), [0, 255, 0]);
        assert_eq!(parse("ff8800"), [255, 136, 0]);
    }

    use super::*;

    #[test]
    fn png_encoder_produces_valid_signature_and_chunks() {
        let rgba = vec![
            255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 255, 255, 255, 255, 255,
        ];
        let png = encode_rgba_png(2, 2, &rgba).expect("encode 2x2 png");
        assert_eq!(&png[0..8], &[137, 80, 78, 71, 13, 10, 26, 10]);
        assert_eq!(&png[12..16], b"IHDR");
        assert!(png.windows(4).any(|w| w == b"IDAT"));
        assert_eq!(&png[png.len() - 8..png.len() - 4], b"IEND");
    }

    #[test]
    fn styled_text_clip_applies_font_color_and_position() {
        let clip = TextClipStyle {
            preset: "lower_third".into(),
            font_family: "AppleMyungjo".into(),
            font_size_px: 72,
            color: "#ff0000".into(),
            position: TextClipPosition::TopLeft,
            background_color: "#0000ff".into(),
            background_alpha: 220,
            outline_color: "#000000".into(),
            outline_width_px: 0,
        };
        let style = subtitle_style_for_text_clip(1280, 720, Some(&clip));
        let res = rasterize_subtitle_png_with_style("테스트 제목", 1280, 720, &style)
            .expect("styled raster");
        assert_eq!(res.metrics.line_count, 1);
        assert!(
            res.metrics.box_x < 640,
            "top-left box should not be centered"
        );
        assert!(res.metrics.box_y < 360, "top-left box should be near top");
        assert_eq!(res.metrics.font_id, "AppleMyungjo");
        let has_blue_bg = res
            .rgba
            .chunks_exact(4)
            .any(|px| px[3] > 100 && px[2] > 180 && px[0] < 80);
        let has_red_text = res
            .rgba
            .chunks_exact(4)
            .any(|px| px[3] > 100 && px[0] > 180 && px[1] < 100 && px[2] < 100);
        assert!(has_blue_bg, "custom background color must render");
        assert!(has_red_text, "custom text color must render");
    }

    #[test]
    fn styled_default_font_clip_keeps_hangul_glyphs() {
        let clip = TextClipStyle::default();
        let style = subtitle_style_for_text_clip(1920, 1080, Some(&clip));
        let res = rasterize_subtitle_png_with_style("우리, 결혼합니다", 1920, 1080, &style)
            .expect("default styled raster");
        assert_eq!(res.metrics.font_id, "AppleSDGothicNeo");
        assert_eq!(
            res.metrics.missing_glyph_count, 0,
            "missing: {:?}",
            res.metrics.missing_glyphs
        );
        assert!(!res.metrics.clipped);
        assert!(!res.metrics.out_of_safe_area);
    }

    #[test]
    fn korean_subtitle_wraps_and_stays_in_safe_zone() {
        let res = rasterize_subtitle_png("다음 날 아침,\n아무도 몰랐다", 1080, 1920)
            .expect("korean raster");
        assert_eq!(res.metrics.line_count, 2);
        assert!(!res.metrics.clipped);
        assert!(!res.metrics.out_of_safe_area);
        assert_eq!(res.metrics.missing_glyph_count, 0);
        assert!(res.rgba.iter().skip(3).step_by(4).any(|&a| a > 0));
    }

    #[test]
    fn wedding_defaults_and_clip_override_cannot_render_a_bar() {
        let style = SubtitleStyle::wedding_default(1920, 1080);
        assert_eq!(style.bg_alpha, 0);
        assert!(style.outline_width_px <= 0.8);
        assert_eq!(style.shadow_alpha, 115);
        assert_eq!(style.shadow_blur_px, 8.0);
        assert_eq!(style.shadow_offset_y, 2.0);
        let clip = TextClipStyle {
            preset: "wedding".into(),
            font_family: "Noto Serif KR".into(),
            font_size_px: 64,
            color: "#ffffff".into(),
            position: TextClipPosition::BottomCenter,
            background_color: "#000000".into(),
            background_alpha: 176,
            outline_color: "#000000".into(),
            outline_width_px: 12,
        };
        let forced = subtitle_style_for_text_clip(1920, 1080, Some(&clip));
        assert_eq!(forced.bg_alpha, 0);
        assert!(forced.outline_width_px <= 0.8);
        assert_eq!(forced.shadow_alpha, 115);
    }

    #[test]
    fn wedding_serif_file_is_resolved_and_box_stays_below_85_percent() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../assets/fonts/NotoSerifKR-Medium.ttf");
        if !path.is_file() {
            return;
        }
        let font = font_resolve::resolve_wedding_font_family("Noto Serif KR", "macos").unwrap();
        assert_eq!(font.font_id, "Noto Serif KR");
        assert!(Path::new(&font.font_path).is_absolute(), "{}", font.font_path);
        assert!(
            font.font_path.ends_with("NotoSerifKR-Medium.ttf"),
            "resolved path must be the bundled Noto Serif KR file: {}",
            font.font_path
        );
        let cormorant = font_resolve::resolve_wedding_font_family("Cormorant Garamond", "macos").unwrap();
        assert!(Path::new(&cormorant.font_path).is_absolute(), "{}", cormorant.font_path);
        assert!(cormorant.font_path.ends_with("CormorantGaramond-Medium.ttf"));
        let style = SubtitleStyle::wedding_default(1920, 1080);
        let metrics =
            inspect_subtitle_layout_with_style("우리, 결혼합니다", 1920, 1080, &style).unwrap();
        assert_eq!(metrics.font_id, "Noto Serif KR");
        assert!(Path::new(&metrics.font_path).is_absolute(), "{}", metrics.font_path);
        assert!(metrics.font_path.ends_with("NotoSerifKR-Medium.ttf"));
        assert!(metrics.box_y + metrics.box_h <= 918);
        println!(
            "F77C_FONT_EVIDENCE id={} path={} sha256={} box=({},{},{},{})",
            metrics.font_id, metrics.font_path, metrics.font_sha256,
            metrics.box_x, metrics.box_y, metrics.box_w, metrics.box_h
        );
    }

    #[test]
    fn explicit_missing_font_family_is_an_error_not_silent_fallback() {
        let style = SubtitleStyle {
            font_family: Some("Definitely Missing Font".into()),
            ..SubtitleStyle::shorts_default(1920, 1080)
        };
        let err = rasterize_subtitle_png_with_style("우리, 결혼합니다", 1920, 1080, &style)
            .unwrap_err();
        assert!(err.contains("Definitely Missing Font"), "{err}");
    }
}
