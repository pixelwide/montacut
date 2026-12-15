use crate::overlay::RgbaImage;
use crate::{CanvasSpec, DEFAULT_FALLBACK_HEIGHT, DEFAULT_FALLBACK_WIDTH};
use objc2::rc::Retained;
use objc2::runtime::ProtocolObject;
use objc2_app_kit::NSView;
use objc2_core_foundation::CGSize;
use objc2_metal::{
    MTLBlitCommandEncoder, MTLCommandBuffer, MTLCommandEncoder, MTLCommandQueue,
    MTLCreateSystemDefaultDevice, MTLDevice, MTLDrawable, MTLOrigin, MTLPixelFormat, MTLRegion,
    MTLSize, MTLTexture, MTLTextureDescriptor, MTLTextureUsage,
};
use objc2_quartz_core::{CAMetalDrawable, CAMetalLayer};
use std::ptr::NonNull;
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tao::platform::macos::WindowExtMacOS;
use tao::window::Window;

pub struct DetachedMetalSurface {
    device: Retained<ProtocolObject<dyn MTLDevice>>,
    queue: Retained<ProtocolObject<dyn MTLCommandQueue>>,
    layer: Retained<CAMetalLayer>,
    staging: Retained<ProtocolObject<dyn MTLTexture>>,
    canvas: CanvasSpec,
    bgra_scratch: Vec<u8>,
    last_rgba: Arc<Mutex<Option<RgbaImage>>>,
}

unsafe impl Send for DetachedMetalSurface {}

fn make_staging_texture(
    device: &ProtocolObject<dyn MTLDevice>,
    w: u32,
    h: u32,
) -> Result<Retained<ProtocolObject<dyn MTLTexture>>, String> {
    let desc = unsafe {
        MTLTextureDescriptor::texture2DDescriptorWithPixelFormat_width_height_mipmapped(
            MTLPixelFormat::BGRA8Unorm,
            w as usize,
            h as usize,
            false,
        )
    };
    desc.setUsage(MTLTextureUsage::ShaderRead);
    device
        .newTextureWithDescriptor(&desc)
        .ok_or_else(|| "newTextureWithDescriptor returned None".to_string())
}

impl DetachedMetalSurface {
    pub fn attach_to_window(window: &Window, initial_canvas: CanvasSpec) -> Result<Self, String> {
        let w = initial_canvas.width.max(DEFAULT_FALLBACK_WIDTH.min(16));
        let h = initial_canvas.height.max(DEFAULT_FALLBACK_HEIGHT.min(16));

        let device = MTLCreateSystemDefaultDevice()
            .ok_or_else(|| "MTLCreateSystemDefaultDevice returned None".to_string())?;
        let queue = device
            .newCommandQueue()
            .ok_or_else(|| "newCommandQueue returned None".to_string())?;

        let layer = CAMetalLayer::new();
        layer.setDevice(Some(&device));
        layer.setPixelFormat(MTLPixelFormat::BGRA8Unorm);
        layer.setFramebufferOnly(false);
        layer.setDrawableSize(CGSize::new(w as f64, h as f64));
        layer.setDisplaySyncEnabled(false);

        let ns_view_ptr = window.ns_view();
        if ns_view_ptr.is_null() {
            return Err("detached window ns_view is null".to_string());
        }
        unsafe {
            let ns_view = &*(ns_view_ptr as *const NSView);
            ns_view.setWantsLayer(true);
            ns_view.setLayer(Some(&layer));
        }

        let staging = make_staging_texture(&device, w, h)?;

        Ok(Self {
            device,
            queue,
            layer,
            staging,
            canvas: CanvasSpec {
                width: w,
                height: h,
            },
            bgra_scratch: vec![0u8; (w * h * 4) as usize],
            last_rgba: Arc::new(Mutex::new(None)),
        })
    }

    pub fn device_name(&self) -> String {
        self.device.name().to_string()
    }

    pub fn last_rgba_handle(&self) -> Arc<Mutex<Option<RgbaImage>>> {
        Arc::clone(&self.last_rgba)
    }

    fn ensure_canvas_size(&mut self, width: u32, height: u32) -> Result<(), String> {
        if self.canvas.width == width && self.canvas.height == height {
            return Ok(());
        }
        self.layer
            .setDrawableSize(CGSize::new(width as f64, height as f64));
        self.staging = make_staging_texture(&self.device, width, height)?;
        self.bgra_scratch.resize((width * height * 4) as usize, 0);
        self.canvas = CanvasSpec { width, height };
        Ok(())
    }

    pub fn present_rgba(&mut self, img: &RgbaImage) -> Result<f64, String> {
        self.ensure_canvas_size(img.width, img.height)?;
        if let Ok(mut guard) = self.last_rgba.lock() {
            *guard = Some(img.clone());
        }

        let t0 = Instant::now();
        for (dst, src) in self
            .bgra_scratch
            .chunks_exact_mut(4)
            .zip(img.data.chunks_exact(4))
        {
            dst[0] = src[2];
            dst[1] = src[1];
            dst[2] = src[0];
            dst[3] = src[3];
        }

        let region = MTLRegion {
            origin: MTLOrigin { x: 0, y: 0, z: 0 },
            size: MTLSize {
                width: img.width as usize,
                height: img.height as usize,
                depth: 1,
            },
        };
        unsafe {
            let ptr = NonNull::new_unchecked(self.bgra_scratch.as_mut_ptr() as *mut _);
            self.staging
                .replaceRegion_mipmapLevel_withBytes_bytesPerRow(
                    region,
                    0,
                    ptr,
                    (img.width * 4) as usize,
                );
        }

        let drawable = match self.layer.nextDrawable() {
            Some(d) => d,
            None => {
                return Ok(t0.elapsed().as_secs_f64() * 1000.0);
            }
        };

        let dst_tex = drawable.texture();
        let cmd_buf = self
            .queue
            .commandBuffer()
            .ok_or_else(|| "commandBuffer returned None".to_string())?;
        let blit = cmd_buf
            .blitCommandEncoder()
            .ok_or_else(|| "blitCommandEncoder returned None".to_string())?;
        unsafe {
            blit.copyFromTexture_toTexture(&self.staging, &dst_tex);
        }
        blit.endEncoding();

        let mtl_drawable: &ProtocolObject<dyn MTLDrawable> = ProtocolObject::from_ref(&*drawable);
        cmd_buf.presentDrawable(mtl_drawable);
        cmd_buf.commit();
        cmd_buf.waitUntilCompleted();

        Ok(t0.elapsed().as_secs_f64() * 1000.0)
    }
}
