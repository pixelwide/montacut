//! Preview surface abstraction.
//!
//! macOS delegates to the existing `DetachedMetalSurface` (CAMetalLayer) with
//! zero behavioral change. Non-macOS uses a headless RGBA frame-buffer
//! fallback that keeps the last presented frame available to the HTTP server.

use crate::overlay::RgbaImage;
use crate::CanvasSpec;
use std::sync::{Arc, Mutex};
use tao::window::Window;

pub const MACOS_METAL_BACKEND_KIND: &str = "detached_metal_cametal_layer";
pub const SOFTWARE_FALLBACK_BACKEND_KIND: &str = "unverified_software_fallback";

pub trait PreviewSurface: Send {
    fn attach_to_window(window: &Window, initial_canvas: CanvasSpec) -> Result<Self, String>
    where
        Self: Sized;
    fn device_name(&self) -> String;
    fn backend_kind(&self) -> &'static str;
    fn present_rgba(&mut self, img: &RgbaImage) -> Result<f64, String>;
    fn last_rgba_handle(&self) -> Arc<Mutex<Option<RgbaImage>>>;
}

/// Headless RGBA frame-buffer surface. Used on non-macOS targets until a real
/// GPU surface backend is implemented and verified on physical devices.
pub struct SoftwareFallbackSurface {
    canvas: CanvasSpec,
    last_rgba: Arc<Mutex<Option<RgbaImage>>>,
}

impl SoftwareFallbackSurface {
    pub fn new(initial_canvas: CanvasSpec) -> Self {
        Self {
            canvas: CanvasSpec {
                width: initial_canvas.width.max(1),
                height: initial_canvas.height.max(1),
            },
            last_rgba: Arc::new(Mutex::new(None)),
        }
    }

    pub fn canvas(&self) -> CanvasSpec {
        self.canvas
    }
}

impl PreviewSurface for SoftwareFallbackSurface {
    fn attach_to_window(_window: &Window, initial_canvas: CanvasSpec) -> Result<Self, String> {
        Ok(Self::new(initial_canvas))
    }

    fn device_name(&self) -> String {
        "software_fallback_rgba_buffer".to_string()
    }

    fn backend_kind(&self) -> &'static str {
        SOFTWARE_FALLBACK_BACKEND_KIND
    }

    fn present_rgba(&mut self, img: &RgbaImage) -> Result<f64, String> {
        let t0 = std::time::Instant::now();
        self.canvas = CanvasSpec {
            width: img.width,
            height: img.height,
        };
        if let Ok(mut guard) = self.last_rgba.lock() {
            *guard = Some(img.clone());
        }
        Ok(t0.elapsed().as_secs_f64() * 1000.0)
    }

    fn last_rgba_handle(&self) -> Arc<Mutex<Option<RgbaImage>>> {
        Arc::clone(&self.last_rgba)
    }
}

#[cfg(target_os = "macos")]
impl PreviewSurface for crate::metal_preview::DetachedMetalSurface {
    fn attach_to_window(window: &Window, initial_canvas: CanvasSpec) -> Result<Self, String> {
        crate::metal_preview::DetachedMetalSurface::attach_to_window(window, initial_canvas)
    }

    fn device_name(&self) -> String {
        crate::metal_preview::DetachedMetalSurface::device_name(self)
    }

    fn backend_kind(&self) -> &'static str {
        MACOS_METAL_BACKEND_KIND
    }

    fn present_rgba(&mut self, img: &RgbaImage) -> Result<f64, String> {
        crate::metal_preview::DetachedMetalSurface::present_rgba(self, img)
    }

    fn last_rgba_handle(&self) -> Arc<Mutex<Option<RgbaImage>>> {
        crate::metal_preview::DetachedMetalSurface::last_rgba_handle(self)
    }
}

/// Builds the platform-selected preview surface for a detached window.
#[cfg(target_os = "macos")]
pub fn create_preview_surface(
    window: &Window,
    initial_canvas: CanvasSpec,
) -> Result<Box<dyn PreviewSurface>, String> {
    let surface = crate::metal_preview::DetachedMetalSurface::attach_to_window(
        window,
        initial_canvas,
    )?;
    Ok(Box::new(surface))
}

#[cfg(not(target_os = "macos"))]
pub fn create_preview_surface(
    window: &Window,
    initial_canvas: CanvasSpec,
) -> Result<Box<dyn PreviewSurface>, String> {
    let surface = SoftwareFallbackSurface::attach_to_window(window, initial_canvas)?;
    Ok(Box::new(surface))
}

/// Builds the platform-selected preview surface without requiring a window.
/// Used by headless seam tests and future non-windowed hosts.
pub fn create_headless_preview_surface(initial_canvas: CanvasSpec) -> Box<dyn PreviewSurface> {
    Box::new(SoftwareFallbackSurface::new(initial_canvas))
}

/// The existing capture source label is preserved verbatim on macOS.
pub fn last_rgba_source_label() -> &'static str {
    #[cfg(target_os = "macos")]
    {
        "detached_metal_last_rgba"
    }
    #[cfg(not(target_os = "macos"))]
    {
        "software_fallback_last_rgba"
    }
}
