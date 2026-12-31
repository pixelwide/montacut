use super::*;
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, AtomicU64, Ordering},
    mpsc,
};
#[derive(Clone, Copy, Debug)]
pub struct ExportSize {
    pub width: u32,
    pub height: u32,
}
impl ExportSize {
    // The encoder consumes the worker's RGBA bytes directly. Preserve the
    // bounds and revision checks without constructing a Slint preview.
    fn encoder_bytes<'a>(self, frame: &'a (Vec<u8>, Value), revision: &Value) -> Result<&'a [u8]> {
        if frame.0.len() != frame_bytes(self.width, self.height)? {
            return Err("RGBA size".into());
        }
        if frame.1["revision"] != *revision {
            return Err("export revision changed".into());
        }
        Ok(&frame.0)
    }

    pub const LANDSCAPE: Self = Self {
        width: 1920,
        height: 1080,
    };
    pub const PORTRAIT: Self = Self {
        width: 1080,
        height: 1920,
    };
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum ExportProgress {
    #[default]
    Preparing,
    Mixing(u64),
    Writing(u64),
    Finalizing,
    Verifying(u64),
    Committing,
}

#[derive(Default)]
pub struct ExportControl {
    progress: Mutex<ExportProgress>,
    cancel: AtomicBool,
    pub completed: AtomicU64,
    commit: Mutex<()>,
}
impl ExportControl {
    pub(crate) fn progress(&self) -> ExportProgress {
        *self.progress.lock().unwrap()
    }
    fn advance(&self, next: ExportProgress) {
        let mut current = self.progress.lock().unwrap();
        *current = (*current).max(next);
    }
    fn observe_mix(&self, wav: &Path) {
        if let Ok(metadata) = wav.metadata() {
            self.advance(ExportProgress::Mixing(metadata.len()));
        }
    }
    pub fn cancel(&self) {
        let _guard = self.commit.lock().unwrap();
        self.cancel.store(true, Ordering::Release);
    }
    pub fn canceled(&self) -> bool {
        self.cancel.load(Ordering::Acquire)
    }
    fn check(&self) -> Result<()> {
        if self.canceled() {
            Err("export canceled".into())
        } else {
            Ok(())
        }
    }
}
#[derive(Default)]
struct OutputProtection {
    // Keep both original identity and live path: save-as/replacement must not erase protection.
    files: Vec<(PathBuf, Option<(u64, u64)>, &'static str)>,
}
fn inode(path: &Path) -> Option<(u64, u64)> {
    use std::os::unix::fs::MetadataExt;
    path.metadata().ok().map(|m| (m.dev(), m.ino()))
}
impl OutputProtection {
    fn capture(session: &AddClipSession) -> Result<Self> {
        let mut files = Vec::new();
        if let Some(path) = &session.project_path {
            files.push((absolute_destination(path)?, inode(path), "project"));
        }
        for path in session
            .media_bindings
            .values()
            .filter_map(|m| m["sourcePath"].as_str())
        {
            let path = Path::new(path);
            files.push((absolute_destination(path)?, inode(path), "source media"));
        }
        Ok(Self { files })
    }
    fn validate(&self, target: &Path) -> Result<()> {
        let target = absolute_destination(target)?;
        let identity = inode(&target);
        for (path, original, kind) in &self.files {
            if target == *path
                || identity.is_some_and(|id| Some(id) == *original || Some(id) == inode(path))
            {
                return Err(format!("export cannot replace {kind}"));
            }
        }
        Ok(())
    }
}
struct AtomicOutput {
    temporary: PathBuf,
    target: PathBuf,
    committed: bool,
}
impl AtomicOutput {
    fn new(target: &Path) -> Result<Self> {
        let target = absolute_destination(target)?;
        let temporary = target.with_file_name(format!(".montacut-{:?}.mp4", Access::fresh_id()));
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)
            .map_err(|e| format!("export temp {e}"))?;
        Ok(Self {
            temporary,
            target,
            committed: false,
        })
    }
    fn verify_and_commit(
        &mut self,
        control: &ExportControl,
        protection: &OutputProtection,
        count: u64,
        size: ExportSize,
    ) -> Result<Value> {
        let summary = verify_streams(&self.temporary, control)?;
        validate_mp4(&summary, count, size)?;
        control.advance(ExportProgress::Committing);
        self.commit(control, protection)?;
        Ok(summary)
    }

    fn commit(&mut self, control: &ExportControl, protection: &OutputProtection) -> Result<()> {
        let _guard = control.commit.lock().map_err(|_| "export commit lock")?;
        control.check()?;
        fs::File::open(&self.temporary)
            .and_then(|f| f.sync_all())
            .map_err(|e| format!("export sync {e}"))?;
        protection.validate(&self.target)?;
        fs::rename(&self.temporary, &self.target)
            .map_err(|e| format!("atomic export rename {e}"))?;
        self.committed = true;
        Ok(())
    }
}
impl Drop for AtomicOutput {
    fn drop(&mut self) {
        if !self.committed {
            let _ = fs::remove_file(&self.temporary);
        }
    }
}
pub struct ExportJob {
    pub control: Arc<ExportControl>,
    result: mpsc::Receiver<Result<Value>>,
    worker: Option<std::thread::JoinHandle<()>>,
}
impl ExportJob {
    pub fn poll(&mut self) -> Option<Result<Value>> {
        let result = self.result.try_recv().ok()?;
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
        Some(result)
    }
}
impl Drop for ExportJob {
    fn drop(&mut self) {
        self.control.cancel();
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}
impl AddClipSession {
    pub fn start_export(&self, path: PathBuf, count: u64, size: ExportSize) -> Result<ExportJob> {
        let protection = OutputProtection::capture(self)?;
        protection.validate(&path)?;
        let project_path = self.project_path.clone();
        let doc = self.snapshot()?;
        let control = Arc::new(ExportControl::default());
        let held = control.clone();
        let (tx, result) = mpsc::channel();
        let worker = std::thread::spawn(move || {
            let run = (|| {
                let mut session = Self::open_document(doc, Source::Ui)?;
                session.project_path = project_path;
                let result = session.export_protected(&path, count, size, &held, &protection);
                let close = session.close();
                match (result, close) {
                    (Ok(report), Ok(())) => Ok(report),
                    (Err(e), _) | (_, Err(e)) => Err(e),
                }
            })();
            let _ = tx.send(run);
        });
        Ok(ExportJob {
            control,
            result,
            worker: Some(worker),
        })
    }
    pub fn export_media(&mut self, path: &Path, count: u64) -> Result<Value> {
        self.export_sized(
            path,
            count,
            ExportSize::LANDSCAPE,
            &ExportControl::default(),
        )
    }
    pub fn export_sized(
        &mut self,
        path: &Path,
        count: u64,
        size: ExportSize,
        control: &ExportControl,
    ) -> Result<Value> {
        let protection = OutputProtection::capture(self)?;
        self.export_protected(path, count, size, control, &protection)
    }
    fn export_protected(
        &mut self,
        path: &Path,
        count: u64,
        size: ExportSize,
        control: &ExportControl,
        protection: &OutputProtection,
    ) -> Result<Value> {
        control.check()?;
        if count == 0
            || count > self.length()?
            || ![(1920, 1080), (1080, 1920)].contains(&(size.width, size.height))
        {
            return Err("export bounds/dimensions".into());
        }
        protection.validate(path)?;
        let revision = self.rows()?[2]["revision"].clone();
        let mut output = AtomicOutput::new(path)?;
        let scratch = scratch()?;
        let wav = scratch.0.join("mix.wav");
        // Mix encoding is bounded by this export's interval; playback never uses this file path.
        let mut mix = mix_command(&self.snapshot()?, count, 0)?;
        let mut mixer = mix
            .args(["-f", "wav", "-n"])
            .arg(&wav)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("export mix {e}"))?;
        control.advance(ExportProgress::Mixing(0));
        let mix_result = loop {
            control.observe_mix(&wav);
            if control.canceled() {
                let _ = mixer.kill();
                let _ = mixer.wait();
                break Err("export canceled".into());
            }
            match mixer.try_wait() {
                Ok(Some(status)) => {
                    break if status.success() {
                        Ok(())
                    } else {
                        Err("export audio mix".into())
                    };
                }
                Ok(None) => std::thread::sleep(Duration::from_millis(3)),
                Err(e) => break Err(format!("export mixer wait {e}")),
            }
        };
        mix_result?;
        control.check()?;
        let mut child = Command::new(ffmpeg())
            .args([
                "-nostdin",
                "-v",
                "error",
                "-f",
                "rawvideo",
                "-pix_fmt",
                "rgba",
                "-s",
                &format!("{}x{}", size.width, size.height),
                "-r",
                "30",
                "-i",
                "pipe:0",
                "-i",
            ])
            .arg(&wav)
            .args(MP4_OUTPUT_ARGS)
            .arg(&output.temporary)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("MP4 encoder {e}"))?;
        control.advance(ExportProgress::Writing(0));
        let result = (|| {
            let mut input = child.stdin.take().ok_or("encoder stdin")?;
            // One generation keeps the worker decoding while the pipe drains.
            // Evidence carries the revision checked before each write.
            write_export_frames(
                count,
                control,
                |start, end| {
                    self.request_range(
                        start, false, size.width, size.height, Some(end),
                        frame_worker::Evidence::Revision,
                    )
                },
                |generation| {
                    let decoded = self.frame_io.wait(generation)?;
                    Ok((decoded.frame, decoded.result?))
                },
                |frame| {
                    let bytes = size.encoder_bytes(&frame, &revision)?;
                    control.check()?;
                    input.write_all(bytes).map_err(|_| "encoder pipe".into())
                },
            )
        })();
        if result.is_err() {
            self.cancel_frames();
            let _ = child.kill();
        }
        control.advance(ExportProgress::Finalizing);
        let status = child.wait().map_err(|e| format!("encoder wait {e}"))?;
        result?;
        if !status.success() {
            return Err("MP4 encode failed".into());
        }
        control.check()?;
        let streams = output.verify_and_commit(control, protection, count, size)?;
        Ok(
            json!({"engineMedia":true,"revision":revision,"ffprobe":streams,"frames":count,"fps":30,"width":size.width,"height":size.height,
            "fallbackCount":0,"file":filename(path)?,"atomicReplace":true,"outputPath":output.target,"bytes":fs::metadata(&output.target).map_err(|_|"export stat")?.len(),"frameTransport":self.frame_counters()}),
        )
    }
}
fn write_export_frames<T>(
    count: u64,
    control: &ExportControl,
    mut request: impl FnMut(u64, u64) -> Result<u64>,
    mut wait: impl FnMut(u64) -> Result<(u64, T)>,
    mut write: impl FnMut(T) -> Result<()>,
) -> Result<()> {
    control.check()?;
    let generation = request(0, count)?;
    for n in 0..count {
        control.check()?;
        let (index, frame) = wait(generation)?;
        if index != n {
            return Err("export frame out of order".into());
        }
        control.check()?;
        write(frame)?;
        control.advance(ExportProgress::Writing(n + 1));
        control.completed.store(n + 1, Ordering::Release);
    }
    Ok(())
}

// Represent every 30 fps boundary exactly in the MP4 edit list.
const MP4_OUTPUT_ARGS: &[&str] = &[
    "-c:a", "aac", "-c:v", "libx264", "-threads", "2", "-preset", "ultrafast", "-crf", "16",
    "-pix_fmt", "yuv420p", "-movie_timescale", "48000", "-y",
];

// Compare presentation intervals in integer ticks. Decoded AAC may include
// padding in the final 1024-sample block, so it cannot define the endpoint.
fn validate_mp4(summary: &Value, count: u64, size: ExportSize) -> Result<()> {
    let streams = summary["streams"].as_array().ok_or("export streams")?;
    if streams.len() != 2 || count == 0 {
        return Err("MP4 expected one video and one audio stream".into());
    }
    let video = streams
        .iter()
        .find(|s| s["codec_type"] == "video")
        .ok_or("MP4 missing video")?;
    let audio = streams
        .iter()
        .find(|s| s["codec_type"] == "audio")
        .ok_or("MP4 missing audio")?;
    if video["codec_name"] != "h264"
        || video["nb_read_frames"] != count.to_string()
        || video["width"] != size.width
        || video["height"] != size.height
    {
        return Err("MP4 H.264 dimensions or decoded frame count".into());
    }
    let scale = video["time_base"]
        .as_str()
        .and_then(|v| v.strip_prefix("1/"))
        .and_then(|v| v.parse::<u64>().ok())
        .filter(|v| *v > 0)
        .ok_or("MP4 video time base")?;
    let ticks = video["duration_ts"].as_u64().ok_or("MP4 video duration")?;
    if video["start_pts"] != 0 || u128::from(ticks) * 30 != u128::from(count) * u128::from(scale) {
        return Err(format!("MP4 video interval expected 0..{count} at 30 fps"));
    }
    if audio["codec_name"] != "aac"
        || audio["sample_rate"] != "48000"
        || audio["channels"] != 2
        || audio["time_base"] != "1/48000"
    {
        return Err("MP4 expected AAC 48000 Hz stereo".into());
    }
    let samples = count.checked_mul(1600).ok_or("MP4 sample overflow")?;
    if audio["start_pts"] != 0 || audio["duration_ts"] != samples {
        return Err(format!(
            "MP4 AAC expected 0..{samples} samples, start={} duration={}",
            audio["start_pts"], audio["duration_ts"]
        ));
    }
    if audio["nb_read_frames"] != samples.div_ceil(1024).to_string() {
        return Err("MP4 AAC decoded block count".into());
    }
    Ok(())
}

// Stream one field per decoded frame and retain only the stream summary.
fn verify_streams(path: &Path, control: &ExportControl) -> Result<Value> {
    use std::io::{BufRead, BufReader};
    control.advance(ExportProgress::Verifying(0));
    let mut child = Command::new(ffprobe())
        .args(["-v", "error", "-of", "flat", "-count_frames", "-show_frames", "-show_entries",
            "frame=media_type:stream=codec_type,codec_name,width,height,nb_frames,nb_read_frames,duration,sample_rate,channels,time_base,start_pts,duration_ts"])
        .arg(path)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("ffprobe launch {e}"))?;
    let reader = BufReader::new(child.stdout.take().unwrap());
    let result = (|| {
        let mut streams = Vec::new();
        let mut decoded = 0;
        for line in reader.lines() {
            control.check()?;
            let line = line.map_err(|e| format!("ffprobe read {e}"))?;
            let Some((key, value)) = line.split_once('=') else { continue };
            if key.starts_with("frames.frame.") && key.ends_with(".media_type") {
                decoded += 1;
                control.advance(ExportProgress::Verifying(decoded));
            } else if let Some(field) = key.strip_prefix("streams.stream.") {
                let (index, name) = field.split_once('.').ok_or("ffprobe stream field")?;
                let index = index.parse::<usize>().map_err(|_| "ffprobe stream index")?;
                if index == streams.len() {
                    streams.push(json!({}));
                }
                let stream = streams.get_mut(index).ok_or("ffprobe stream order")?;
                stream[name] = serde_json::from_str(value).map_err(|_| "ffprobe stream value")?;
            }
        }
        Ok::<_, String>(json!({"streams": streams}))
    })();
    if result.is_err() {
        let _ = child.kill();
    }
    let status = child.wait().map_err(|e| format!("ffprobe wait {e}"))?;
    let streams = result?;
    if !status.success() {
        return Err("ffprobe failed".into());
    }
    Ok(streams)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn export_prefetch_orders_one_range_and_bounds_lookahead() {
        let control = ExportControl::default();
        let mut requests = vec![];
        let mut writes = vec![];
        write_export_frames(
            12,
            &control,
            |start, end| {
                requests.push((start, end));
                Ok(7)
            },
            |generation| {
                assert_eq!(generation, 7);
                let n = control.completed.load(Ordering::Acquire);
                Ok((n, n))
            },
            |frame| {
                assert_eq!(control.completed.load(Ordering::Acquire), frame);
                writes.push(frame);
                Ok(())
            },
        )
        .unwrap();
        assert_eq!(requests, [(0, 12)]);
        assert_eq!(writes, (0..12).collect::<Vec<_>>());
        assert_eq!(control.progress(), ExportProgress::Writing(12));
        assert_eq!(frame_worker::RESULT_CAPACITY, 4);
    }

    #[test]
    fn export_prefetch_stops_before_invalid_write() {
        for error in ["cancel", "order", "decode", "pipe", "request"] {
            let control = ExportControl::default();
            let mut writes = 0;
            let result = write_export_frames(
                3,
                &control,
                |_, _| {
                    if error == "request" {
                        return Err("request".into());
                    }
                    Ok(1)
                },
                |_| {
                    match error {
                        "cancel" => control.cancel(),
                        "order" => return Ok((1, ())),
                        "decode" => return Err("decode".into()),
                        _ => {}
                    }
                    Ok((0, ()))
                },
                |_| {
                    writes += 1;
                    Err("pipe".into())
                },
            );
            assert_eq!(
                result.unwrap_err(),
                match error {
                    "cancel" => "export canceled",
                    "order" => "export frame out of order",
                    other => other,
                }
            );
            assert_eq!(writes, usize::from(error == "pipe"));
            assert_eq!(control.completed.load(Ordering::Acquire), 0);
        }
    }

    #[test]
    fn mix_only_advances_when_output_grows() {
        let dir = scratch().unwrap();
        let path = dir.0.join("mix.wav");
        let control = ExportControl::default();
        control.advance(ExportProgress::Mixing(0));
        for (size, expected) in [(16, 16), (16, 16), (8, 16), (32, 32)] {
            fs::write(&path, vec![0u8; size]).unwrap();
            control.observe_mix(&path);
            assert_eq!(control.progress(), ExportProgress::Mixing(expected));
        }
    }

    #[test]
    fn verification_counts_decoded_frames_and_preserves_summary() {
        let dir = scratch().unwrap();
        let path = dir.0.join("verify.mp4");
        assert!(Command::new(ffmpeg())
            .args(["-v", "error", "-f", "lavfi", "-i", "color=s=32x32:r=30",
                "-frames:v", "5", "-c:v", "libx264"])
            .arg(&path).status().unwrap().success());
        let control = ExportControl::default();
        let summary = verify_streams(&path, &control).unwrap();
        assert_eq!(control.progress(), ExportProgress::Verifying(5));
        assert_eq!(summary["streams"][0]["nb_read_frames"], "5");
        assert_eq!(summary["streams"][0]["width"], 32);
    }

    #[test]
    fn mp4_verifies_both_intervals_before_replacing_existing_output() {
        let dir = scratch().unwrap();
        let path = dir.0.join("existing.mp4");
        fs::write(&path, b"original").unwrap();
        let size = ExportSize {
            width: 32,
            height: 32,
        };
        // One sample short or long still decodes to the same eight AAC blocks.
        for samples in [7999, 8001, 8000] {
            let mut output = AtomicOutput::new(&path).unwrap();
            let temp = output.temporary.clone();
            assert!(
                Command::new(ffmpeg())
                    .args([
                        "-v",
                        "error",
                        "-f",
                        "lavfi",
                        "-i",
                        "color=s=32x32:r=30",
                        "-f",
                        "lavfi",
                        "-i",
                        "anullsrc=r=48000:cl=stereo",
                        "-vf",
                        "trim=end_frame=5",
                        "-af",
                        &format!("atrim=end_sample={samples}")
                    ])
                    .args(MP4_OUTPUT_ARGS)
                    .arg(&temp)
                    .status()
                    .unwrap()
                    .success()
            );
            let result = output.verify_and_commit(
                &ExportControl::default(),
                &OutputProtection::default(),
                5,
                size,
            );
            drop(output);
            assert!(!temp.exists());
            if samples != 8000 {
                assert!(result.unwrap_err().contains("AAC expected 0..8000"));
                assert_eq!(fs::read(&path).unwrap(), b"original");
                continue;
            }
            let summary = result.unwrap();
            assert!(fs::metadata(&path).unwrap().len() > 8);
            for (index, field, bad) in [
                (0, "start_pts", json!(1)),
                (0, "duration_ts", json!(2559)),
                (0, "time_base", json!("1/0")),
                (0, "nb_read_frames", json!("4")),
                (1, "sample_rate", json!("44100")),
                (1, "channels", json!(1)),
                (1, "time_base", json!("1/44100")),
                (1, "start_pts", json!(-1)),
                (1, "duration_ts", Value::Null),
                (1, "nb_read_frames", json!("7")),
            ] {
                let mut broken = summary.clone();
                broken["streams"][index][field] = bad;
                assert!(validate_mp4(&broken, 5, size).is_err(), "{index} {field}");
            }
        }
    }

    #[test]
    fn encoder_rgba_matches_preview_and_rejects_bad_frames() {
        let size = ExportSize { width: 2, height: 1 };
        let mut frame = (vec![3, 7, 11, 255, 17, 19, 23, 0], json!({"revision":"7"}));
        let bytes = size.encoder_bytes(&frame, &json!("7")).unwrap();
        assert_eq!(bytes.as_ptr(), frame.0.as_ptr());
        assert_eq!(bytes, buffer(&frame.0, 2, 1).unwrap().as_bytes());
        assert!(size.encoder_bytes(&frame, &json!("8")).is_err());
        frame.1 = Value::Null;
        assert!(size.encoder_bytes(&frame, &json!("7")).is_err());
        frame.1 = json!({"revision":"7"});
        frame.0.pop();
        assert!(size.encoder_bytes(&frame, &json!("7")).is_err());
    }

    #[test]
    fn atomic_output_failure_cancel_and_success() {
        let dir = scratch().unwrap();
        let path = dir.0.join("existing.mp4");
        fs::write(&path, b"complete").unwrap();
        {
            let output = AtomicOutput::new(&path).unwrap();
            fs::write(&output.temporary, b"partial").unwrap();
        }
        assert_eq!(fs::read(&path).unwrap(), b"complete");
        let mut output = AtomicOutput::new(&path).unwrap();
        fs::write(&output.temporary, b"new complete").unwrap();
        let cancel = ExportControl::default();
        cancel.cancel();
        assert!(
            output
                .commit(&cancel, &OutputProtection::default())
                .is_err()
        );
        assert_eq!(fs::read(&path).unwrap(), b"complete");
        output
            .commit(&ExportControl::default(), &OutputProtection::default())
            .unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"new complete");
        fs::remove_file(path).unwrap();
    }
}

#[test]
fn async_export_rejects_project_and_source_inodes_without_changing_hash() {
    let (dir, mut session) = review_fixture();
    let project = dir.0.join("project.json");
    session.save_media(&project).unwrap();
    let hash = sha256(&fs::read(&project).unwrap());
    let alias = dir.0.join("project-alias.mp4");
    fs::hard_link(&project, &alias).unwrap();
    for path in [&project, &alias] {
        let error = session
            .start_export(path.clone(), 1, ExportSize::LANDSCAPE)
            .err()
            .unwrap();
        assert_eq!(error, "export cannot replace project");
        assert_eq!(sha256(&fs::read(&project).unwrap()), hash);
    }
    let media = PathBuf::from(session.media_bindings["m"]["sourcePath"].as_str().unwrap());
    let media_hash = sha256(&fs::read(&media).unwrap());
    let alias = dir.0.join("source-alias.mp4");
    fs::hard_link(&media, &alias).unwrap();
    assert_eq!(
        session
            .start_export(alias, 1, ExportSize::LANDSCAPE)
            .err()
            .unwrap(),
        "export cannot replace source media"
    );
    assert_eq!(sha256(&fs::read(&media).unwrap()), media_hash);
    session.close().unwrap();
}

#[test]
fn commit_rechecks_live_and_original_protected_inodes() {
    let (dir, mut session) = review_fixture();
    let project = dir.0.join("project.json");
    session.save_media(&project).unwrap();
    let protection = OutputProtection::capture(&session).unwrap();
    let hash = sha256(&fs::read(&project).unwrap());
    let target = dir.0.join("out.mp4");
    protection.validate(&target).unwrap();
    let mut output = AtomicOutput::new(&target).unwrap();
    fs::write(&output.temporary, b"encoded output").unwrap();
    // Destination changes after start validation, immediately before commit.
    fs::hard_link(&project, &target).unwrap();
    assert_eq!(
        output
            .commit(&ExportControl::default(), &protection)
            .unwrap_err(),
        "export cannot replace project"
    );
    assert_eq!(sha256(&fs::read(&project).unwrap()), hash);
    assert_eq!(sha256(&fs::read(&target).unwrap()), hash);
    // A project save that replaces the live path cannot remove original-inode protection.
    fs::remove_file(&project).unwrap();
    fs::write(&project, b"replacement project").unwrap();
    assert!(protection.validate(&target).is_err());
    fs::remove_file(&target).unwrap();
    fs::hard_link(&project, &target).unwrap();
    assert!(protection.validate(&target).is_err());
    // The same late-alias check protects source media, too.
    fs::remove_file(&target).unwrap();
    let media = PathBuf::from(session.media_bindings["m"]["sourcePath"].as_str().unwrap());
    let media_hash = sha256(&fs::read(&media).unwrap());
    fs::hard_link(&media, &target).unwrap();
    assert_eq!(
        output
            .commit(&ExportControl::default(), &protection)
            .unwrap_err(),
        "export cannot replace source media"
    );
    assert_eq!(sha256(&fs::read(&media).unwrap()), media_hash);
    session.close().unwrap();
}
