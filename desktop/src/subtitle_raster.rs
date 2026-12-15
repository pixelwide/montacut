//! Cached Korean/Unicode subtitle PNG/RGBA rasterizer for Desktop preview.
//! Delegates directly to `montacut_media::subtitle_png` so preview pixels match FFmpeg export.

use crate::overlay::RgbaImage;
use montacut_media::subtitle_png::{
    SubtitleCheckMetrics, inspect_subtitle_layout, rasterize_subtitle_png,
};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

pub struct SubtitleRasterCache {
    entries: Mutex<HashMap<(String, u32, u32), Arc<RgbaImage>>>,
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
        let key = (text.to_string(), width, height);
        if let Ok(guard) = self.entries.lock()
            && let Some(cached) = guard.get(&key)
        {
            return Ok(Arc::clone(cached));
        }

        let raster = rasterize_subtitle_png(text, width, height)?;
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
