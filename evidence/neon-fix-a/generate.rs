use montacut_media::subtitle_png::{SubtitleStyle, rasterize_subtitle_png_with_style};

fn main() {
    let style = SubtitleStyle::wedding_default(1920, 1080);
    let raster = rasterize_subtitle_png_with_style("우리, 결혼합니다", 1920, 1080, &style)
        .expect("wedding serif raster");
    let mut composite = vec![0u8; 1920 * 1080 * 3];
    let mut opaque_near_black = 0usize;
    let mut bright_background = 0usize;
    for (i, px) in raster.rgba.chunks_exact(4).enumerate() {
        let x = i % 1920;
        let y = i / 1920;
        let bg = [
            235 + (20 * x / 1919) as u8,
            235 + (15 * y / 1079) as u8,
            220 + (25 * x / 1919) as u8,
        ];
        let a = px[3] as u16;
        for c in 0..3 {
            composite[i * 3 + c] = ((px[c] as u16 * a + bg[c] as u16 * (255 - a)) / 255) as u8;
        }
        let out = &composite[i * 3..i * 3 + 3];
        if out.iter().all(|v| *v < 32) {
            opaque_near_black += 1;
        }
        if out.iter().all(|v| *v > 235) {
            bright_background += 1;
        }
    }
    let file = std::fs::File::create("/Users/gudossi/cb-work/neon-fix-a-20261226/evidence/neon-fix-a/wedding-subtitle-serif-nobox.png").expect("create evidence PNG");
    let mut encoder = png::Encoder::new(file, 1920, 1080);
    encoder.set_color(png::ColorType::Rgb);
    encoder.set_depth(png::BitDepth::Eight);
    encoder
        .write_header()
        .expect("PNG header")
        .write_image_data(&composite)
        .expect("PNG pixels");
    println!(
        "font_id={} font_path={} box_y={} box_h={} bottom={} bg_alpha={} outline_width={} shadow_alpha={} shadow_blur={} shadow_offset_y={}",
        raster.metrics.font_id,
        raster.metrics.font_path,
        raster.metrics.box_y,
        raster.metrics.box_h,
        raster.metrics.box_y + raster.metrics.box_h,
        style.bg_alpha,
        style.outline_width_px,
        style.shadow_alpha,
        style.shadow_blur_px,
        style.shadow_offset_y
    );
    println!(
        "opaque_near_black_pixels={} bright_background_pixels={} total_pixels={}",
        opaque_near_black,
        bright_background,
        1920 * 1080
    );
}
