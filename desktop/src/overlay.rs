use crate::{CanvasSpec, compute_fit_rect};
use montacut_ir::model::Transform;
use montacut_media::recipe::{compute_transform_layout, is_identity_transform};
use std::fs::File;
use std::io::BufWriter;
use std::path::Path;

#[derive(Debug, Clone)]
pub struct RgbaImage {
    pub width: u32,
    pub height: u32,
    pub data: Vec<u8>,
}

impl RgbaImage {
    pub fn new(width: u32, height: u32, fill: [u8; 4]) -> Self {
        let pixels = (width as usize).saturating_mul(height as usize);
        let mut data = vec![0u8; pixels.saturating_mul(4)];
        if fill != [0, 0, 0, 0] {
            for chunk in data.chunks_exact_mut(4) {
                chunk.copy_from_slice(&fill);
            }
        }
        Self {
            width,
            height,
            data,
        }
    }

    pub fn from_png(path: &Path) -> Result<Self, String> {
        let file = File::open(path).map_err(|e| format!("open png {}: {e}", path.display()))?;
        let decoder = png::Decoder::new(file);
        let mut reader = decoder
            .read_info()
            .map_err(|e| format!("decode png header {}: {e}", path.display()))?;
        let mut buf = vec![0u8; reader.output_buffer_size()];
        let info = reader
            .next_frame(&mut buf)
            .map_err(|e| format!("decode png frame {}: {e}", path.display()))?;
        let raw = &buf[..info.buffer_size()];
        let data = match info.color_type {
            png::ColorType::Rgba => raw.to_vec(),
            png::ColorType::Rgb => {
                let mut out = Vec::with_capacity((info.width * info.height * 4) as usize);
                for px in raw.chunks_exact(3) {
                    out.extend_from_slice(&[px[0], px[1], px[2], 255]);
                }
                out
            }
            other => return Err(format!("unsupported png color type {other:?}")),
        };
        Ok(Self {
            width: info.width,
            height: info.height,
            data,
        })
    }

    pub fn save_png(&self, path: &Path) -> Result<(), String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let file = File::create(path).map_err(|e| format!("create png {}: {e}", path.display()))?;
        let w = BufWriter::new(file);
        let mut encoder = png::Encoder::new(w, self.width, self.height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().map_err(|e| e.to_string())?;
        writer
            .write_image_data(&self.data)
            .map_err(|e| e.to_string())
    }

    #[inline]
    pub fn blend_pixel(&mut self, x: u32, y: u32, rgba: [u8; 4]) {
        if x >= self.width || y >= self.height || rgba[3] == 0 {
            return;
        }
        let idx = ((y * self.width + x) * 4) as usize;
        if rgba[3] == 255 {
            self.data[idx..idx + 4].copy_from_slice(&rgba);
            return;
        }
        let a = rgba[3] as u32;
        let inv = 255 - a;
        for (c, &src_ch) in rgba.iter().enumerate().take(3) {
            let dst = self.data[idx + c] as u32;
            let src = src_ch as u32;
            self.data[idx + c] = ((src * a + dst * inv + 127) / 255) as u8;
        }
        self.data[idx + 3] = 255;
    }

    pub fn fill_rect(&mut self, x: u32, y: u32, w: u32, h: u32, rgba: [u8; 4]) {
        let x_end = x.saturating_add(w).min(self.width);
        let y_end = y.saturating_add(h).min(self.height);
        for py in y..y_end {
            for px in x..x_end {
                self.blend_pixel(px, py, rgba);
            }
        }
    }

    pub fn stroke_rect_1px(&mut self, x: u32, y: u32, w: u32, h: u32, rgba: [u8; 4]) {
        if w == 0 || h == 0 || x >= self.width || y >= self.height {
            return;
        }
        let x2 = (x + w - 1).min(self.width.saturating_sub(1));
        let y2 = (y + h - 1).min(self.height.saturating_sub(1));
        for px in x..=x2 {
            self.blend_pixel(px, y, rgba);
            self.blend_pixel(px, y2, rgba);
        }
        for py in y..=y2 {
            self.blend_pixel(x, py, rgba);
            self.blend_pixel(x2, py, rgba);
        }
    }

    pub fn blit_scaled_rgb_into(&mut self, src: &[u8], src_w: u32, src_h: u32, dst_rect: [u32; 4]) {
        let [dst_x, dst_y, dst_w, dst_h] = dst_rect;
        if src_w == 0 || src_h == 0 || dst_w == 0 || dst_h == 0 {
            return;
        }
        if src_w == dst_w && src_h == dst_h {
            let row_bytes = src_w as usize * 3;
            for dy in 0..dst_h {
                let py = dst_y + dy;
                if py >= self.height {
                    break;
                }
                let sy = dy as usize;
                let src_row = &src[sy * row_bytes..(sy + 1) * row_bytes];
                let max_dx = dst_w.min(self.width.saturating_sub(dst_x)) as usize;
                let d_start = ((py * self.width + dst_x) * 4) as usize;
                let dst_row = &mut self.data[d_start..d_start + max_dx * 4];
                for (s, d) in src_row.chunks_exact(3).zip(dst_row.chunks_exact_mut(4)) {
                    d[0] = s[0];
                    d[1] = s[1];
                    d[2] = s[2];
                    d[3] = 255;
                }
            }
            return;
        }
        let xs: Vec<usize> = (0..dst_w as usize)
            .map(|dx| {
                let sx = ((dx as u64 * src_w as u64) / dst_w as u64) as usize;
                sx * 3
            })
            .collect();
        for dy in 0..dst_h {
            let py = dst_y + dy;
            if py >= self.height {
                break;
            }
            let sy = ((dy as u64 * src_h as u64) / dst_h as u64) as usize;
            let src_row = &src[sy * src_w as usize * 3..(sy + 1) * src_w as usize * 3];
            let max_dx = dst_w.min(self.width.saturating_sub(dst_x)) as usize;
            let d_start = ((py * self.width + dst_x) * 4) as usize;
            let dst_row = &mut self.data[d_start..d_start + max_dx * 4];
            for (d, &s_idx) in dst_row.chunks_exact_mut(4).zip(xs.iter().take(max_dx)) {
                d[0] = src_row[s_idx];
                d[1] = src_row[s_idx + 1];
                d[2] = src_row[s_idx + 2];
                d[3] = 255;
            }
        }
    }

    pub fn blit_transformed_rgb_into(
        &mut self,
        src: &[u8],
        src_w: u32,
        src_h: u32,
        transform: &Transform,
    ) {
        if src_w == 0 || src_h == 0 {
            return;
        }
        let layout = compute_transform_layout(src_w, src_h, self.width, self.height, transform);
        if layout.offscreen || layout.vis_w <= 0 || layout.vis_h <= 0 {
            return;
        }
        let alpha = ((transform.opacity_micro.clamp(0, 1_000_000) * 255 + 500_000) / 1_000_000) as u8;
        if alpha == 0 {
            return;
        }
        for dy in 0..layout.vis_h {
            let py = (layout.vis_dst_y + dy) as u32;
            if py >= self.height {
                break;
            }
            let sy_scaled = layout.vis_src_y + dy;
            let sy = (layout.crop_y + (sy_scaled * layout.crop_h) / layout.scaled_h.max(1))
                .clamp(0, src_h as i64 - 1) as u32;
            for dx in 0..layout.vis_w {
                let px = (layout.vis_dst_x + dx) as u32;
                if px >= self.width {
                    break;
                }
                let sx_scaled = layout.vis_src_x + dx;
                let sx = (layout.crop_x + (sx_scaled * layout.crop_w) / layout.scaled_w.max(1))
                    .clamp(0, src_w as i64 - 1) as u32;
                let s_idx = ((sy * src_w + sx) * 3) as usize;
                if alpha == 255 {
                    let d_idx = ((py * self.width + px) * 4) as usize;
                    self.data[d_idx] = src[s_idx];
                    self.data[d_idx + 1] = src[s_idx + 1];
                    self.data[d_idx + 2] = src[s_idx + 2];
                    self.data[d_idx + 3] = 255;
                } else {
                    self.blend_pixel(px, py, [src[s_idx], src[s_idx + 1], src[s_idx + 2], alpha]);
                }
            }
        }
    }

    pub fn blit_rgba_over(&mut self, overlay: &RgbaImage, dst_x: u32, dst_y: u32) {
        for sy in 0..overlay.height {
            let py = dst_y + sy;
            if py >= self.height {
                break;
            }
            for sx in 0..overlay.width {
                let px = dst_x + sx;
                if px >= self.width {
                    break;
                }
                let s_idx = ((sy * overlay.width + sx) * 4) as usize;
                self.blend_pixel(
                    px,
                    py,
                    [
                        overlay.data[s_idx],
                        overlay.data[s_idx + 1],
                        overlay.data[s_idx + 2],
                        overlay.data[s_idx + 3],
                    ],
                );
            }
        }
    }
}

fn glyph_5x7(ch: char) -> [u8; 7] {
    match ch.to_ascii_uppercase() {
        '0' => [0b01110, 0b10001, 0b10011, 0b10101, 0b11001, 0b10001, 0b01110],
        '1' => [0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110],
        '2' => [0b01110, 0b10001, 0b00001, 0b00110, 0b01000, 0b10000, 0b11111],
        '3' => [0b11110, 0b00001, 0b00001, 0b01110, 0b00001, 0b00001, 0b11110],
        '4' => [0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010],
        '5' => [0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110],
        '6' => [0b01110, 0b10000, 0b11110, 0b10001, 0b10001, 0b10001, 0b01110],
        '7' => [0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000],
        '8' => [0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110],
        '9' => [0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00001, 0b01110],
        'A' => [0b01110, 0b10001, 0b10001, 0b11111, 0b10001, 0b10001, 0b10001],
        'B' => [0b11110, 0b10001, 0b10001, 0b11110, 0b10001, 0b10001, 0b11110],
        'C' => [0b01110, 0b10001, 0b10000, 0b10000, 0b10000, 0b10001, 0b01110],
        'D' => [0b11100, 0b10010, 0b10001, 0b10001, 0b10001, 0b10010, 0b11100],
        'E' => [0b11111, 0b10000, 0b10000, 0b11110, 0b10000, 0b10000, 0b11111],
        'F' => [0b11111, 0b10000, 0b10000, 0b11110, 0b10000, 0b10000, 0b10000],
        'L' => [0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b11111],
        'P' => [0b11110, 0b10001, 0b10001, 0b11110, 0b10000, 0b10000, 0b10000],
        'R' => [0b11110, 0b10001, 0b10001, 0b11110, 0b10100, 0b10010, 0b10001],
        'S' => [0b01111, 0b10000, 0b10000, 0b01110, 0b00001, 0b00001, 0b11110],
        'T' => [0b11111, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100],
        'U' => [0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110],
        ':' => [0b00000, 0b00100, 0b00100, 0b00000, 0b00100, 0b00100, 0b00000],
        '|' => [0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100],
        '-' => [0b00000, 0b00000, 0b00000, 0b11111, 0b00000, 0b00000, 0b00000],
        ' ' => [0; 7],
        _ => [0b01110, 0b01010, 0b01010, 0b01010, 0b01010, 0b01010, 0b01110],
    }
}

pub fn draw_text_box(
    canvas: &mut RgbaImage,
    x: u32,
    y: u32,
    box_w: u32,
    box_h: u32,
    text: &str,
    border_rgba: [u8; 4],
) {
    let w = box_w.min(canvas.width.saturating_sub(x));
    let h = box_h.min(canvas.height.saturating_sub(y));
    if w < 16 || h < 16 {
        return;
    }
    canvas.fill_rect(x, y, w, h, [12, 16, 24, 215]);
    canvas.stroke_rect_1px(x, y, w, h, border_rgba);
    let mut cursor_x = x + 10;
    let base_y = y + (h.saturating_sub(14)) / 2;
    for ch in text.chars() {
        if cursor_x + 12 >= x + w {
            break;
        }
        let rows = glyph_5x7(ch);
        for (ry, row_bits) in rows.iter().enumerate() {
            for rx in 0..5 {
                if (row_bits >> (4 - rx)) & 1 == 1 {
                    canvas.fill_rect(
                        cursor_x + (rx as u32) * 2,
                        base_y + (ry as u32) * 2,
                        2,
                        2,
                        [248, 250, 252, 255],
                    );
                }
            }
        }
        cursor_x += 12;
    }
}

#[derive(Debug, Clone, Copy)]
pub struct OverlayOptions<'a> {
    pub canvas: CanvasSpec,
    pub timecode: &'a str,
    pub show_safe_area: bool,
    pub show_timecode: bool,
    pub show_subtitles: bool,
    pub active_subtitle_text: Option<&'a str>,
    pub active_branch_badge: Option<&'a str>,
    pub subtitle_tile: Option<&'a RgbaImage>,
    pub v1_transform: Option<&'a Transform>,
    /// Optional canvas background override (used by empty gap frames to render black).
    pub background_rgb: Option<[u8; 3]>,
}

#[derive(Debug, Clone, Copy)]
pub struct OverlayLayer<'a> {
    pub rgb: &'a [u8],
    pub width: u32,
    pub height: u32,
}

/// Legacy overlay (V2+) PIP layout rectangles. Kept for API compatibility;
/// preview no longer composites overlapping tracks as PIP.
pub fn overlay_pip_rects(
    canvas_w: u32,
    canvas_h: u32,
    overlay_dims: &[(u32, u32)],
) -> Vec<[u32; 4]> {
    let cw = canvas_w.max(16);
    let ch = canvas_h.max(16);
    if overlay_dims.is_empty() {
        return Vec::new();
    }
    if overlay_dims.len() == 1 {
        let (vw, vh) = overlay_dims[0];
        let pip_w = (cw / 4).max(160).min(cw.saturating_sub(32));
        let pip_h = (pip_w * vh / vw.max(1)).clamp(90, ch / 3);
        let pip_x = cw.saturating_sub(pip_w + 16);
        return vec![[pip_x, 16, pip_w, pip_h]];
    }
    let n = overlay_dims.len();
    let cols = if n <= 2 { 2 } else { 2 };
    let rows = n.div_ceil(cols);
    let gap = 8u32;
    let max_tile_w = ((cw.saturating_sub(32 + gap * (cols as u32 - 1))) / cols as u32).max(120);
    let max_tile_h = ((ch.saturating_sub(32 + gap * (rows as u32 - 1))) / rows as u32).max(68);
    let mut rects = Vec::with_capacity(n);
    for (i, &(vw, vh)) in overlay_dims.iter().enumerate() {
        let aspect_w = max_tile_w;
        let aspect_h = (aspect_w * vh.max(1) / vw.max(1)).max(1);
        let (tw, th) = if aspect_h > max_tile_h {
            let w = (max_tile_h * vw.max(1) / vh.max(1)).max(1);
            (w, max_tile_h)
        } else {
            (aspect_w, aspect_h)
        };
        let row = i / cols;
        let col = i % cols;
        let grid_w = cols as u32 * max_tile_w + gap * (cols as u32 - 1);
        let start_x = cw.saturating_sub(16 + grid_w);
        let x = start_x + col as u32 * (max_tile_w + gap);
        let y = 16 + row as u32 * (max_tile_h + gap);
        rects.push([x, y, tw, th]);
    }
    rects
}

pub fn composite_canvas_frame(
    v1_rgb: &[u8],
    v1_w: u32,
    v1_h: u32,
    v2_rgb: Option<(&[u8], u32, u32)>,
    opts: &OverlayOptions<'_>,
) -> RgbaImage {
    match v2_rgb {
        Some((rgb, w, h)) => composite_canvas_frame_layers(
            v1_rgb,
            v1_w,
            v1_h,
            &[OverlayLayer { rgb, width: w, height: h }],
            opts,
        ),
        None => composite_canvas_frame_layers(v1_rgb, v1_w, v1_h, &[], opts),
    }
}

/// Renders one clip (transform/crop/scale/pad) onto a canvas without UI overlays.
pub fn render_clip_canvas(
    v1_rgb: &[u8],
    v1_w: u32,
    v1_h: u32,
    opts: &OverlayOptions<'_>,
) -> RgbaImage {
    let cw = opts.canvas.width.max(16);
    let ch = opts.canvas.height.max(16);
    let identity_transform = opts
        .v1_transform
        .map(is_identity_transform)
        .unwrap_or(true);
    let fit = compute_fit_rect(v1_w, v1_h, cw, ch);
    let v1_covers_canvas = identity_transform && fit == [0, 0, cw, ch];
    let mut out = if v1_covers_canvas {
        RgbaImage {
            width: cw,
            height: ch,
            data: vec![0u8; (cw as usize).saturating_mul(ch as usize).saturating_mul(4)],
        }
    } else {
        let bg = opts
            .background_rgb
            .map(|c| [c[0], c[1], c[2], 255])
            .unwrap_or([10, 12, 16, 255]);
        RgbaImage::new(cw, ch, bg)
    };

    if let Some(tf) = opts.v1_transform
        && !is_identity_transform(tf)
    {
        out.blit_transformed_rgb_into(v1_rgb, v1_w, v1_h, tf);
    } else {
        out.blit_scaled_rgb_into(v1_rgb, v1_w, v1_h, fit);
    }
    out
}

/// Draws safe-area/timecode/badge/subtitle overlays onto an already composited canvas.
pub fn draw_canvas_overlays(out: &mut RgbaImage, opts: &OverlayOptions<'_>) {
    let cw = out.width.max(16);
    let ch = out.height.max(16);
    if opts.show_safe_area {
        let safe_x = (cw as f64 * 0.05).round() as u32;
        let safe_y = (ch as f64 * 0.05).round() as u32;
        let safe_w = cw.saturating_sub(safe_x * 2);
        let safe_h = ch.saturating_sub(safe_y * 2);
        out.stroke_rect_1px(safe_x, safe_y, safe_w, safe_h, [56, 189, 248, 220]);
        if ch > cw {
            let sx = (cw * 6) / 100;
            let sw = cw.saturating_sub(sx * 2);
            let sy = (ch * 12) / 100;
            let sh = ((ch * 82) / 100).saturating_sub(sy);
            out.stroke_rect_1px(sx, sy, sw, sh, [34, 211, 238, 190]);
        }
    }

    if opts.show_timecode {
        let tc_w = (opts.timecode.len() as u32 * 12 + 20).clamp(180, cw.saturating_sub(32));
        draw_text_box(out, 16, 16, tc_w, 30, opts.timecode, [96, 165, 250, 255]);
    }

    if let Some(badge) = opts.active_branch_badge {
        let bw = (badge.len() as u32 * 12 + 20).clamp(96, 220);
        let bx = cw.saturating_sub(bw + 16);
        draw_text_box(out, bx, 16, bw, 30, badge, [245, 158, 11, 255]);
    }

    if opts.show_subtitles
        && let Some(sub_txt) = opts.active_subtitle_text
        && !sub_txt.trim().is_empty()
    {
        if let Some(tile) = opts.subtitle_tile
            && tile.width == cw
            && tile.height == ch
        {
            out.blit_rgba_over(tile, 0, 0);
        } else if let Some(tile) = opts.subtitle_tile
            && tile.width <= cw.saturating_sub(24)
        {
            let sx = (cw.saturating_sub(tile.width)) / 2;
            let sy = ch.saturating_sub(tile.height + (ch / 16).max(20));
            out.blit_rgba_over(tile, sx, sy);
        } else {
            let sub_w = cw.saturating_sub(64).min(760);
            let sub_x = (cw.saturating_sub(sub_w)) / 2;
            let sub_y = ch.saturating_sub(56 + (ch / 16).max(20));
            draw_text_box(
                out,
                sub_x,
                sub_y,
                sub_w,
                44,
                sub_txt,
                [148, 163, 184, 220],
            );
        }
    }
}

/// Alpha-blends two same-sized RGBA canvas frames (`weight_b` = weight of `b`).
pub fn blend_rgba_frames(a: &RgbaImage, b: &RgbaImage, weight_b: f64) -> RgbaImage {
    let w = a.width.min(b.width);
    let h = a.height.min(b.height);
    let t = if weight_b.is_finite() {
        weight_b.clamp(0.0, 1.0)
    } else {
        0.0
    };
    let inv = 1.0 - t;
    let mut data = vec![0u8; (w as usize).saturating_mul(h as usize).saturating_mul(4)];
    for y in 0..h {
        for x in 0..w {
            let ai = ((y * a.width + x) * 4) as usize;
            let bi = ((y * b.width + x) * 4) as usize;
            let di = ((y * w + x) * 4) as usize;
            for c in 0..3 {
                let av = a.data[ai + c] as f64;
                let bv = b.data[bi + c] as f64;
                data[di + c] = (av * inv + bv * t).round().clamp(0.0, 255.0) as u8;
            }
            data[di + 3] = 255;
        }
    }
    RgbaImage { width: w, height: h, data }
}

pub fn composite_canvas_frame_layers(
    v1_rgb: &[u8],
    v1_w: u32,
    v1_h: u32,
    overlays: &[OverlayLayer<'_>],
    opts: &OverlayOptions<'_>,
) -> RgbaImage {
    // Overlapping lower tracks are no longer drawn as PIP: the topmost clip
    // always fills the canvas. `overlays` is intentionally ignored here.
    let _ = overlays;
    let mut out = render_clip_canvas(v1_rgb, v1_w, v1_h, opts);
    draw_canvas_overlays(&mut out, opts);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn overlay_pip_rects_cover_single_and_seven_track_layouts_inside_canvas() {
        let one = overlay_pip_rects(1920, 1080, &[(960, 540)]);
        assert_eq!(one.len(), 1);
        assert_eq!(one[0][0] + one[0][2] <= 1920, true);
        let seven = overlay_pip_rects(1920, 1080, &vec![(960, 540); 6]);
        assert_eq!(seven.len(), 6);
        for r in &seven {
            assert!(r[2] > 0 && r[3] > 0);
            assert!(r[0] + r[2] <= 1920);
            assert!(r[1] + r[3] <= 1080);
        }
    }

    #[test]
    fn composite_handles_shorts_portrait_and_landscape_without_panic() {
        let rgb = vec![120u8; 640 * 360 * 3];
        let opts = OverlayOptions {
            canvas: CanvasSpec {
                width: 1080,
                height: 1920,
            },
            timecode: "F:00030 | 00:00:01:00",
            show_safe_area: true,
            show_timecode: true,
            show_subtitles: true,
            active_subtitle_text: Some("SUBTITLE TEST"),
            active_branch_badge: Some("AB:BASE"),
            subtitle_tile: None,
            v1_transform: None,
            background_rgb: None,
        };
        let img = composite_canvas_frame(&rgb, 640, 360, None, &opts);
        assert_eq!(img.width, 1080);
        assert_eq!(img.height, 1920);
        // Top padding bar stays letterbox background color
        assert_eq!(&img.data[0..4], &[10, 12, 16, 255]);
    }

    #[test]
    fn composite_canvas_frame_layers_does_not_draw_overlay_pip() {
        let rgb = vec![200u8; 320 * 180 * 3];
        let overlay = vec![20u8; 320 * 180 * 3];
        let opts = OverlayOptions {
            canvas: CanvasSpec {
                width: 320,
                height: 180,
            },
            timecode: "F:00000",
            show_safe_area: false,
            show_timecode: false,
            show_subtitles: false,
            active_subtitle_text: None,
            active_branch_badge: None,
            subtitle_tile: None,
            v1_transform: None,
            background_rgb: None,
        };
        let with_overlay = composite_canvas_frame(
            &rgb,
            320,
            180,
            Some((&overlay, 320, 180)),
            &opts,
        );
        let without_overlay = composite_canvas_frame(&rgb, 320, 180, None, &opts);
        assert_eq!(with_overlay.data, without_overlay.data);
        assert!(with_overlay.data.chunks_exact(4).all(|px| px[0] == 200));
    }

    #[test]
    fn empty_gap_frame_background_can_be_black() {
        let opts = OverlayOptions {
            canvas: CanvasSpec {
                width: 320,
                height: 180,
            },
            timecode: "F:00000 | 00:00:00:00",
            show_safe_area: false,
            show_timecode: false,
            show_subtitles: false,
            active_subtitle_text: None,
            active_branch_badge: None,
            subtitle_tile: None,
            v1_transform: None,
            background_rgb: Some([0, 0, 0]),
        };
        let img = composite_canvas_frame(&[0u8; 3], 1, 1, None, &opts);
        assert!(img.data.chunks_exact(4).all(|px| px == [0, 0, 0, 255]));
    }
}
