use crate::{NORMALIZED_H, NORMALIZED_W, SUBTITLE_TEST_TEXT};
use std::fs::File;
use std::io::BufWriter;
use std::path::Path;
use std::process::Command;

pub const SAFE_X: u32 = 67;
pub const SAFE_Y: u32 = 38;
pub const SAFE_W: u32 = 1210;
pub const SAFE_H: u32 = 692;

pub const TC_X: u32 = 16;
pub const TC_Y: u32 = 16;
pub const TC_W: u32 = 276;
pub const TC_H: u32 = 30;

pub const PIP_X: u32 = 992;
pub const PIP_Y: u32 = 16;
pub const PIP_W: u32 = 336;
pub const PIP_H: u32 = 192;

pub const SUB_X: u32 = 272;
pub const SUB_Y: u32 = 668;
pub const SUB_W: u32 = 800;
pub const SUB_H: u32 = 56;

#[derive(Debug, Clone)]
pub struct RgbaImage {
    pub width: u32,
    pub height: u32,
    pub data: Vec<u8>, // RGBA8, length = width * height * 4
}

impl RgbaImage {
    pub fn new(width: u32, height: u32, fill: [u8; 4]) -> Self {
        let mut data = Vec::with_capacity((width * height * 4) as usize);
        for _ in 0..(width * height) {
            data.extend_from_slice(&fill);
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
                for c in raw.chunks_exact(3) {
                    out.extend_from_slice(&[c[0], c[1], c[2], 255]);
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
        if let Some(p) = path.parent() {
            std::fs::create_dir_all(p).map_err(|e| format!("mkdir {}: {e}", p.display()))?;
        }
        let file = File::create(path).map_err(|e| format!("create png {}: {e}", path.display()))?;
        let writer = BufWriter::new(file);
        let mut encoder = png::Encoder::new(writer, self.width, self.height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut png_writer = encoder
            .write_header()
            .map_err(|e| format!("write png header {}: {e}", path.display()))?;
        png_writer
            .write_image_data(&self.data)
            .map_err(|e| format!("write png data {}: {e}", path.display()))?;
        Ok(())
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
        let x_end = (x + w).min(self.width);
        let y_end = (y + h).min(self.height);
        for py in y..y_end {
            for px in x..x_end {
                self.blend_pixel(px, py, rgba);
            }
        }
    }

    pub fn stroke_rect_1px(&mut self, x: u32, y: u32, w: u32, h: u32, rgba: [u8; 4]) {
        if w == 0 || h == 0 {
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
        for dy in 0..dst_h {
            let py = dst_y + dy;
            if py >= self.height {
                break;
            }
            let sy = ((dy as u64 * src_h as u64) / dst_h as u64) as u32;
            for dx in 0..dst_w {
                let px = dst_x + dx;
                if px >= self.width {
                    break;
                }
                let sx = ((dx as u64 * src_w as u64) / dst_w as u64) as u32;
                let s_idx = ((sy * src_w + sx) * 3) as usize;
                let d_idx = ((py * self.width + px) * 4) as usize;
                self.data[d_idx] = src[s_idx];
                self.data[d_idx + 1] = src[s_idx + 1];
                self.data[d_idx + 2] = src[s_idx + 2];
                self.data[d_idx + 3] = 255;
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

/// Generates a deterministic 800x56 RGBA Korean subtitle tile using macOS AppKit/CoreGraphics via swift.
pub fn generate_subtitle_tile_png(out_png: &Path) -> Result<(), String> {
    if out_png.exists() {
        return Ok(());
    }
    if let Some(parent) = out_png.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("mkdir {}: {e}", parent.display()))?;
    }
    let swift_src = format!(
        r#"import AppKit
import Foundation

let width = {SUB_W}
let height = {SUB_H}
let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil,
    pixelsWide: width,
    pixelsHigh: height,
    bitsPerSample: 8,
    samplesPerPixel: 4,
    hasAlpha: true,
    isPlanar: false,
    colorSpaceName: .deviceRGB,
    bytesPerRow: width * 4,
    bitsPerPixel: 32
)!
NSGraphicsContext.saveGraphicsState()
let ctx = NSGraphicsContext(bitmapImageRep: rep)!
NSGraphicsContext.current = ctx
NSColor(calibratedRed: 0.04, green: 0.05, blue: 0.08, alpha: 0.78).setFill()
NSBezierPath(roundedRect: NSRect(x: 0, y: 0, width: width, height: height), xRadius: 8, yRadius: 8).fill()
let para = NSMutableParagraphStyle()
para.alignment = .center
let attrs: [NSAttributedString.Key: Any] = [
    .font: NSFont.systemFont(ofSize: 26, weight: .semibold),
    .foregroundColor: NSColor.white,
    .paragraphStyle: para
]
let str = "{SUBTITLE_TEST_TEXT}" as NSString
str.draw(in: NSRect(x: 12, y: 12, width: width - 24, height: height - 18), withAttributes: attrs)
NSGraphicsContext.restoreGraphicsState()
let data = rep.representation(using: .png, properties: [:])!
try data.write(to: URL(fileURLWithPath: "{path}"))
"#,
        path = out_png.to_string_lossy().replace('"', "\\\"")
    );
    let output = Command::new("/usr/bin/swift")
        .arg("-e")
        .arg(swift_src)
        .output()
        .map_err(|e| format!("spawn swift for subtitle tile: {e}"))?;
    if !output.status.success() {
        return Err(format!(
            "swift subtitle tile failed: {}",
            String::from_utf8_lossy(&output.stderr)
        ));
    }
    Ok(())
}

fn glyph_5x7(ch: char) -> [u8; 7] {
    match ch {
        '0' => [
            0b01110, 0b10001, 0b10011, 0b10101, 0b11001, 0b10001, 0b01110,
        ],
        '1' => [
            0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110,
        ],
        '2' => [
            0b01110, 0b10001, 0b00001, 0b00110, 0b01000, 0b10000, 0b11111,
        ],
        '3' => [
            0b11110, 0b00001, 0b00001, 0b01110, 0b00001, 0b00001, 0b11110,
        ],
        '4' => [
            0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010,
        ],
        '5' => [
            0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110,
        ],
        '6' => [
            0b01110, 0b10000, 0b11110, 0b10001, 0b10001, 0b10001, 0b01110,
        ],
        '7' => [
            0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000,
        ],
        '8' => [
            0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110,
        ],
        '9' => [
            0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00001, 0b01110,
        ],
        'F' => [
            0b11111, 0b10000, 0b10000, 0b11110, 0b10000, 0b10000, 0b10000,
        ],
        ':' => [
            0b00000, 0b00100, 0b00100, 0b00000, 0b00100, 0b00100, 0b00000,
        ],
        '|' => [
            0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100,
        ],
        _ => [0; 7],
    }
}

pub fn draw_timecode_box(canvas: &mut RgbaImage, timecode: &str) {
    canvas.fill_rect(TC_X, TC_Y, TC_W, TC_H, [12, 16, 24, 215]);
    canvas.stroke_rect_1px(TC_X, TC_Y, TC_W, TC_H, [96, 165, 250, 255]);
    let mut cursor_x = TC_X + 10;
    let base_y = TC_Y + 8;
    for ch in timecode.chars() {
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

pub fn composite_normalized_frame(
    v1_rgb: &[u8],
    v1_w: u32,
    v1_h: u32,
    v2_rgb: Option<(&[u8], u32, u32)>,
    timecode: &str,
    subtitle_tile: &RgbaImage,
) -> RgbaImage {
    let mut out = RgbaImage::new(NORMALIZED_W, NORMALIZED_H, [10, 12, 16, 255]);
    out.blit_scaled_rgb_into(v1_rgb, v1_w, v1_h, [0, 0, NORMALIZED_W, NORMALIZED_H]);
    if let Some((v2, vw, vh)) = v2_rgb {
        out.blit_scaled_rgb_into(v2, vw, vh, [PIP_X, PIP_Y, PIP_W, PIP_H]);
        out.stroke_rect_1px(PIP_X, PIP_Y, PIP_W, PIP_H, [245, 158, 11, 255]);
    }
    // 90% Safe Area 1px guide
    out.stroke_rect_1px(SAFE_X, SAFE_Y, SAFE_W, SAFE_H, [56, 189, 248, 220]);
    // Top-left timecode box at (16, 16)
    draw_timecode_box(&mut out, timecode);
    // Bottom-center pre-rasterized Korean subtitle tile
    out.blit_rgba_over(subtitle_tile, SUB_X, SUB_Y);
    out
}
