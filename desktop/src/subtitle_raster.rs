//! Cached Korean/Unicode subtitle PNG/RGBA rasterizer for Desktop preview.
//! Delegates directly to `montacut_media::subtitle_png` so preview pixels match FFmpeg export.

use crate::overlay::RgbaImage;
use montacut_ir::model::TextClipStyle;
use montacut_media::subtitle_png::{
    SubtitleCheckMetrics, SubtitleStyle, inspect_subtitle_layout,
    rasterize_subtitle_png_with_style, subtitle_style_for_text_clip,
};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

pub struct SubtitleRasterCache {
    entries: Mutex<HashMap<(String, u32, u32, String), Arc<RgbaImage>>>,
}

impl Default for SubtitleRasterCache {
    fn default() -> Self {
        Self::new()
    }
}

impl SubtitleRasterCache {
    pub fn new() -> Self {
        Self {
            entries: Mutex::new(HashMap::new()),
        }
    }

    pub fn get_or_rasterize(
        &self,
        text: &str,
        width: u32,
        height: u32,
    ) -> Result<Arc<RgbaImage>, String> {
        self.get_or_rasterize_styled(text, width, height, None)
    }

    pub fn get_or_rasterize_styled(
        &self,
        text: &str,
        width: u32,
        height: u32,
        style: Option<&TextClipStyle>,
    ) -> Result<Arc<RgbaImage>, String> {
        let style_key = style
            .and_then(|s| serde_json::to_string(s).ok())
            .unwrap_or_default();
        let key = (text.to_string(), width, height, style_key);
        if let Ok(guard) = self.entries.lock()
            && let Some(cached) = guard.get(&key)
        {
            return Ok(Arc::clone(cached));
        }

        let render_style = subtitle_style_for_text_clip(width, height, style);
        let raster = rasterize_subtitle_png_with_style(text, width, height, &render_style)?;
        let img = Arc::new(RgbaImage {
            width: raster.metrics.width,
            height: raster.metrics.height,
            data: raster.rgba,
        });
        if let Ok(mut guard) = self.entries.lock() {
            if guard.len() >= 64 {
                guard.clear();
            }
            guard.insert(key, Arc::clone(&img));
        }
        Ok(img)
    }

    pub fn get_or_rasterize_wedding(
        &self,
        text: &str,
        width: u32,
        height: u32,
    ) -> Result<Arc<RgbaImage>, String> {
        let style = SubtitleStyle::wedding_default(width, height);
        let style_key = serde_json::to_string(&style).unwrap_or_else(|_| "wedding-default".into());
        let key = (text.to_string(), width, height, style_key);
        if let Ok(guard) = self.entries.lock()
            && let Some(cached) = guard.get(&key)
        {
            return Ok(Arc::clone(cached));
        }
        let raster = rasterize_subtitle_png_with_style(text, width, height, &style)?;
        let img = Arc::new(RgbaImage {
            width: raster.metrics.width,
            height: raster.metrics.height,
            data: raster.rgba,
        });
        if let Ok(mut guard) = self.entries.lock() {
            if guard.len() >= 64 {
                guard.clear();
            }
            guard.insert(key, Arc::clone(&img));
        }
        Ok(img)
    }
}

pub fn check_subtitle_metrics(
    text: &str,
    width: u32,
    height: u32,
) -> Result<SubtitleCheckMetrics, String> {
    inspect_subtitle_layout(text, width, height)
}
