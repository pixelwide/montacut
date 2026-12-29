use slint::{
    ComponentHandle, PhysicalSize, Rgb8Pixel, SharedPixelBuffer,
    platform::{
        Platform, WindowAdapter,
        software_renderer::{MinimalSoftwareWindow, RepaintBufferType},
    },
};
use std::{fs::File, io::Write, path::Path, rc::Rc};

struct Offscreen(Rc<MinimalSoftwareWindow>);

impl Platform for Offscreen {
    fn create_window_adapter(&self) -> Result<Rc<dyn WindowAdapter>, slint::PlatformError> {
        Ok(self.0.clone())
    }
}


use slint::{ModelRc, SharedString};
use serde_json::json;
use montacut_protocol::sha256;
slint::include_modules!();
const TABLES: [&str; 3] = [
    include_str!("../i18n/ko.txt"),
    include_str!("../i18n/en.txt"),
    include_str!("../i18n/ja.txt"),
];
fn labels(index: usize) -> ModelRc<SharedString> {
    let rows = TABLES[index]
        .lines()
        .map(SharedString::from)
        .collect::<Vec<_>>();
    ModelRc::from(rows.as_slice())
}
fn encoder() -> &'static str {
    if Path::new("/opt/homebrew/bin/ffmpeg").is_file() {"/opt/homebrew/bin/ffmpeg"} else {"ffmpeg"}
}

struct Capture {
    pixels: SharedPixelBuffer<Rgb8Pixel>,
}
impl Capture {
    pub fn png(&self, path: &Path) -> Result<serde_json::Value, String> {
        use std::process::{Command, Stdio};
        let size = format!("{}x{}", self.pixels.width(), self.pixels.height());
        let mut child = Command::new(encoder())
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

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let dir=Path::new("integration-evidence/dynamic-qa");
    std::fs::create_dir_all(dir)?;
    let adapter=MinimalSoftwareWindow::new(RepaintBufferType::NewBuffer);
    slint::platform::set_platform(Box::new(Offscreen(adapter.clone())))?;
    let window=MainWindow::new()?;
    let mut rows=vec![];
    let mut hashes=vec![];
    for (w,h,index,playing,progress) in [
        (1040,700,0,false,0.),(1040,700,1,false,0.),(1040,700,2,false,0.),
        (1200,780,1,true,0.5),(1200,780,1,false,0.5),(1200,780,1,false,0.),(1200,780,2,false,0.),(1040,700,1,true,0.5)
    ] {
        let lang=["ko","en","ja"][index];
        window.set_active_lang(index as i32);
        window.set_words(labels(index));
        window.set_progress(progress);
        window.set_playing(playing);
        window.window().set_size(PhysicalSize::new(w,h));
        window.show()?;
        slint::platform::update_timers_and_animations();
        assert_eq!(window.window().size(),PhysicalSize::new(w,h));
        let mut capture=Capture{pixels:SharedPixelBuffer::new(w,h)};
        window.window().request_redraw();
        assert!(adapter.draw_if_needed(|r| {r.render(capture.pixels.make_mut_slice(),w as usize);}));
        let bytes=capture.pixels.as_bytes();
        let fraction=bytes.chunks_exact(3).filter(|p| *p!=[0,0,0]).count() as f64 / f64::from(w*h);
        assert!(fraction>0.1);
        let name=format!("{w}x{h}-{lang}-{playing}-{progress}.png");
        let path=dir.join(&name);
        let _=std::fs::remove_file(&path);
        capture.png(&path)?;
        hashes.push(sha256(bytes));
        rows.push(json!({"file":name,"width":w,"height":h,"language":lang,"playing":playing,"progress":progress,"sha256":sha256(&std::fs::read(path)?),"nonBlack":fraction,"pixelHash":hashes.last()}));
    }
    assert_ne!(hashes[3],hashes[4]);
    assert_ne!(hashes[4],hashes[5]);
    assert_ne!(hashes[0],hashes[1]);
    assert_ne!(hashes[1],hashes[2]);
    std::fs::write(dir.join("summary.json"),serde_json::to_vec_pretty(&rows)?)?;
    Ok(())
}
