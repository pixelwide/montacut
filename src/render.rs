use crate::{MainWindow, apply_preview, labels, preview};
use slint::{
    ComponentHandle, PhysicalSize, Rgb8Pixel, SharedPixelBuffer,
    platform::{
        Platform, WindowAdapter,
        software_renderer::{MinimalSoftwareWindow, RepaintBufferType},
    },
};
use std::time::Instant;
use std::{fs::File, io::Write, path::Path, rc::Rc};

struct Offscreen(Rc<MinimalSoftwareWindow>);

impl Platform for Offscreen {
    fn create_window_adapter(&self) -> Result<Rc<dyn WindowAdapter>, slint::PlatformError> {
        Ok(self.0.clone())
    }
}

pub struct Canvas {
    adapter: Rc<MinimalSoftwareWindow>,
    window: MainWindow,
    pixels: SharedPixelBuffer<Rgb8Pixel>,
}

#[derive(Clone, Copy, Debug, Default)]
pub struct FrameTiming {
    pub slint_image_copy_ms: f64,
    pub slint_compose_display_ms: f64,
}

impl Canvas {
    pub fn window(&self) -> &MainWindow {
        &self.window
    }
    pub fn new() -> Result<Self, String> {
        let adapter = MinimalSoftwareWindow::new(RepaintBufferType::NewBuffer);
        slint::platform::set_platform(Box::new(Offscreen(adapter.clone())))
            .map_err(|_| "platform setup")?;
        let window = MainWindow::new().map_err(|_| "window creation")?;
        window.set_words(labels(0));

        window.window().set_size(PhysicalSize::new(1200, 780));
        window.show().map_err(|_| "window show")?;
        slint::platform::update_timers_and_animations();
        let size = window.window().size();
        Ok(Self {
            adapter,
            window,
            pixels: SharedPixelBuffer::new(size.width, size.height),
        })
    }

    pub fn show(
        &mut self,
        p: &preview::Preview,
        seconds: f64,
        duration: f64,
    ) -> Result<FrameTiming, String> {
        let image_copy = Instant::now();
        apply_preview(&self.window, p);
        self.window.set_progress((seconds / 50.) as f32);
        self.window
            .set_position(format!("{seconds:.3}s / {duration:.3}s").into());
        let slint_image_copy_ms = image_copy.elapsed().as_secs_f64() * 1000.;
        let compose_display = self.draw()?;
        Ok(FrameTiming {
            slint_image_copy_ms,
            slint_compose_display_ms: compose_display.as_secs_f64() * 1000.,
        })
    }

    pub fn timeline(
        &mut self,
        t: &preview::Timeline,
        path: &Path,
    ) -> Result<serde_json::Value, String> {
        t.bind(&self.window);
        self.draw()?;
        self.png(path)
    }

    pub fn draw(&mut self) -> Result<std::time::Duration, String> {
        let Self {
            adapter,
            window,
            pixels,
        } = self;
        let started = Instant::now();
        slint::platform::update_timers_and_animations();
        let size = window.window().size();
        window.window().request_redraw();
        let drawn = adapter.draw_if_needed(|renderer| {
            renderer.render(pixels.make_mut_slice(), size.width as usize);
        });

        if !drawn {
            return Err("no window redraw".into());
        }
        Ok(started.elapsed())
    }

    pub fn png(&self, path: &Path) -> Result<serde_json::Value, String> {
        use std::process::{Command, Stdio};
        let size = format!("{}x{}", self.pixels.width(), self.pixels.height());
        let mut child = Command::new(preview::ffmpeg())
            .args([
                "-v",
                "error",
                "-f",
                "rawvideo",
                "-pix_fmt",
                "rgb24",
                "-s",
                &size,
                "-i",
                "pipe:0",
                "-frames:v",
                "1",
                "-f",
                "image2pipe",
                "-c:v",
                "png",
                "pipe:1",
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::from(
                File::create_new(path).map_err(|_| "PNG output exists or unavailable")?,
            ))
            .spawn()
            .map_err(|_| "PNG encoder")?;
        let written = child
            .stdin
            .take()
            .unwrap()
            .write_all(self.pixels.as_bytes());
        if !child.wait().map_err(|_| "PNG wait")?.success() || written.is_err() {
            return Err("PNG encoding".into());
        }
        Ok(
            serde_json::json!({"file":path.file_name().and_then(|s|s.to_str()),"screenCapture":false,"source":"slint-software-offscreen"}),
        )
    }
}

fn render(p: &preview::Preview) -> Result<SharedPixelBuffer<Rgb8Pixel>, String> {
    let mut canvas = Canvas::new()?;
    apply_preview(&canvas.window, p);
    canvas.draw()?;
    canvas.window.hide().map_err(|_| "window hide")?;
    Ok(canvas.pixels)
}

pub fn save(p: &preview::Preview, path: &Path) -> Result<serde_json::Value, String> {
    let pixels = render(p)?;
    let (width, height) = (pixels.width(), pixels.height());
    let mut file = File::create_new(path).map_err(|_| "window output unavailable")?;
    write!(file, "P6\n{width} {height}\n255\n")
        .and_then(|_| file.write_all(pixels.as_bytes()))
        .map_err(|_| "window PPM write")?;
    Ok(serde_json::json!({
        "file":path.file_name().and_then(|s| s.to_str()),
        "width":width, "height":height, "sha256Prefix":preview::prefix(pixels.as_bytes()),
        "source":"slint-software-offscreen", "screenCapture":false
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn render_options() {
        let args = preview::parse(
            "--render-window tmp/window.ppm --media clip.mp4 --frame 45 --transport f1"
                .split_whitespace()
                .map(String::from),
        )
        .unwrap();
        assert_eq!(args.window.as_deref(), Some(Path::new("tmp/window.ppm")));
        for invalid in [
            "--render-window",
            "--render-window --media",
            "--render-window a.ppm --project example",
            "--render-window a.ppm --engine-frame-check",
        ] {
            assert!(preview::parse(invalid.split_whitespace().map(String::from)).is_err());
        }
    }

    #[test]
    #[ignore = "requires local clip copy and ffmpeg"]
    fn decoded_window() {
        let p = preview::media_preview(
            Path::new("tmp/p100-media/clip.mp4"),
            45,
            serde_json::json!({}),
        )
        .unwrap();
        let path = std::env::temp_dir().join(format!("p100-test-{}.ppm", std::process::id()));
        let evidence = save(&p, &path).unwrap();
        let bytes = std::fs::read(&path).unwrap();
        std::fs::remove_file(path).unwrap();
        let rgb = bytes.strip_prefix(b"P6\n1200 780\n255\n").unwrap();
        assert_eq!(rgb.len(), 1200 * 780 * 3);
        assert_eq!(evidence["sha256Prefix"], preview::prefix(rgb));
        println!("{evidence}");
        // The center of the preview must contain image detail, even without a display.
        let colors: std::collections::HashSet<_> = rgb
            .chunks_exact(1200 * 3)
            .skip(200)
            .take(100)
            .flat_map(|row| row[500 * 3..600 * 3].chunks_exact(3))
            .collect();
        assert!(colors.len() > 100);
    }
}
