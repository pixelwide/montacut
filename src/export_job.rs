use super::*;
use std::sync::{Arc, atomic::Ordering, mpsc};
pub use montacut_engine_process::render_job::{ExportControl, ExportProgress, ExportSize};
use montacut_engine_process::render_job::encode_mp4;
#[cfg(test)]
use montacut_engine_process::render_job::{MP4_OUTPUT_ARGS, validate_mp4, verify_streams, verify_mp4};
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
    file: fs::File,
    temporary: PathBuf,
    target: PathBuf,
    committed: bool,
}
impl AtomicOutput {
    fn new(target: &Path) -> Result<Self> {
        let target = absolute_destination(target)?;
        // The completion report must be able to represent the full published path.
        target.to_str().ok_or("invalid export path")?;
        let temporary = target.with_file_name(format!(".montacut-{:?}.mp4", Access::fresh_id()));
        use std::os::unix::fs::OpenOptionsExt;
        let file = fs::OpenOptions::new()
            .mode(0o600)
            .read(true)
            .write(true)
            .create_new(true)
            .open(&temporary)
            .map_err(|e| format!("export temp {e}"))?;
        Ok(Self {
            file,
            temporary,
            target,
            committed: false,
        })
    }
    fn owns_temporary(&self) -> bool {
        use std::os::unix::fs::MetadataExt;
        let (Ok(held), Ok(live)) = (self.file.metadata(), self.temporary.symlink_metadata()) else {
            return false;
        };
        live.is_file() && (held.dev(), held.ino()) == (live.dev(), live.ino())
    }

    fn commit(&mut self, control: &ExportControl, protection: &OutputProtection) -> Result<()> {
        let _guard = control.commit_guard()?;
        if !self.owns_temporary() {
            return Err("export temporary changed".into());
        }
        self.file.sync_all()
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
        if !self.committed && self.owns_temporary() {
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
        self.worker.as_ref()?;
        let result = match self.result.try_recv() {
            Ok(result) => result,
            Err(mpsc::TryRecvError::Empty) => return None,
            Err(mpsc::TryRecvError::Disconnected) => Err("export worker disconnected".into()),
        };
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
fn finish_export(
    tx: mpsc::Sender<Result<Value>>,
    report: Result<Value>,
    close: impl FnOnce() -> Result<()>,
) {
    // Shutdown cannot undo a published output. Queue the report before cleanup.
    let _ = tx.send(report);
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(close)) {
        Ok(Ok(())) => {},
        Ok(Err(error)) => eprintln!("{}", json!({"event":"export.shutdown.error","error":error})),
        Err(_) => eprintln!("{}", json!({"event":"export.shutdown.panic"})),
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
            let mut session = match Self::open_document(doc, Source::Ui) {
                Ok(session) => session,
                Err(error) => {
                    let _ = tx.send(Err(error));
                    return;
                }
            };
            session.project_path = project_path;
            let report = session.export_protected(&path, count, size, &held, &protection);
            finish_export(tx, report, || session.close());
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
        let streams = encode_mp4(&self.snapshot()?, count, size, control, &output.file, &wav, |input| {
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
                |generation, frame| {
                    let decoded = self.frame_io.wait_for_frame(
                        generation, Some(frame), std::time::Duration::from_secs(35),
                    )?;
                    Ok((decoded.frame, decoded.result?))
                },
                |frame| {
                    let bytes = size.encoder_bytes(&frame, &revision)?;
                    control.check()?;
                    input.write_all(bytes).map_err(|_| "encoder pipe".into())
                },
            )
        }).inspect_err(|_| self.cancel_frames())?;
        control.advance(ExportProgress::Committing);
        let bytes = output.file.metadata().map_err(|_| "export stat")?.len();
        let report = json!({"engineMedia":true,"revision":revision,"ffprobe":streams,"frames":count,"fps":30,"width":size.width,"height":size.height,
            "fallbackCount":0,"file":filename(path)?,"atomicReplace":true,"outputPath":output.target,"bytes":bytes,"frameTransport":self.frame_counters()});
        output.commit(control, protection)?;
        Ok(report)
    }
}
fn write_export_frames<T>(
    count: u64,
    control: &ExportControl,
    mut request: impl FnMut(u64, u64) -> Result<u64>,
    mut wait: impl FnMut(u64, u64) -> Result<(u64, T)>,
    mut write: impl FnMut(T) -> Result<()>,
) -> Result<()> {
    control.check()?;
    let generation = request(0, count)?;
    for n in 0..count {
        control.check()?;
        let (index, frame) = wait(generation, n)?;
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

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn export_poll_distinguishes_pending_disconnect_and_completion() {
        for panic_worker in [false, true] {
            let (tx, result) = mpsc::channel();
            let (release, start) = mpsc::channel();
            let worker = std::thread::spawn(move || {
                start.recv().unwrap();
                if panic_worker {
                    panic!("simulated export panic");
                }
                tx.send(Ok(json!(42))).unwrap();
            });
            let mut job = ExportJob {
                control: Arc::default(),
                result,
                worker: Some(worker),
            };
            assert_eq!(job.poll(), None);
            release.send(()).unwrap();
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
            let result = loop {
                if let Some(result) = job.poll() {
                    break result;
                }
                assert!(std::time::Instant::now() < deadline);
                std::thread::yield_now();
            };
            if panic_worker {
                assert_eq!(result.unwrap_err(), "export worker disconnected");
            } else {
                assert_eq!(result.unwrap(), json!(42));
            }
            assert!(job.worker.is_none());
            assert_eq!(job.poll(), None);
        }
    }

    #[test]
    fn published_export_survives_cleanup_panic() {
        let dir = scratch().unwrap();
        let path = dir.0.join("published.mp4");
        let mut output = AtomicOutput::new(&path).unwrap();
        fs::write(&output.temporary, b"complete").unwrap();
        let report = json!({"path": path});
        let expected = report.clone();
        let (tx, result) = mpsc::channel();
        let worker = std::thread::spawn(move || {
            output.commit(&ExportControl::default(), &OutputProtection::default()).unwrap();
            finish_export(tx, Ok(report), || panic!("simulated shutdown panic"));
        });
        while !worker.is_finished() {
            std::thread::yield_now();
        }
        let mut job = ExportJob {
            control: Arc::default(),
            result,
            worker: Some(worker),
        };
        assert_eq!(job.poll(), Some(Ok(expected)));
        assert_eq!(job.poll(), None);
        assert_eq!(fs::read(path).unwrap(), b"complete");
    }

    #[test]
    fn export_rejects_unreportable_target_before_replacement() {
        use std::os::unix::ffi::OsStrExt;
        let dir = scratch().unwrap();
        let path = dir.0.join(std::ffi::OsStr::from_bytes(b"bad-\xff.mp4"));
        assert!(matches!(AtomicOutput::new(&path), Err(e) if e == "invalid export path"));
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 0);
    }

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
            |generation, _| {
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
                |_, _| {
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
        let summary = verify_streams(fs::File::open(&path).unwrap(), &control).unwrap();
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
            let control = ExportControl::default();
            let result = verify_mp4(&output.file, &control, 5, size).and_then(|summary| {
                output.commit(&control, &OutputProtection::default())?;
                Ok(summary)
            });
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
    fn shared_encoder_verifies_portrait_before_atomic_replace() {
        let dir = scratch().unwrap();
        let path = dir.0.join("existing.mp4");
        fs::write(&path, b"original").unwrap();
        let mut output = AtomicOutput::new(&path).unwrap();
        let control = ExportControl::default();
        let size = ExportSize::PORTRAIT;
        let summary = encode_mp4(
            &json!({"tracks":[],"media":[],"clips":[]}),
            1, size, &control, &output.file, &dir.0.join("mix.wav"),
            |input| input.write_all(&vec![127; 1080*1920*4]).map_err(|_| "pipe".into()),
        ).unwrap();
        assert_eq!(summary["streams"][0]["width"], 1080);
        assert_eq!(summary["streams"][1]["duration_ts"], 1600);
        assert_eq!(fs::read(&path).unwrap(), b"original");
        output.commit(&control, &OutputProtection::default()).unwrap();
        assert_eq!(&fs::read(&path).unwrap()[4..8], b"ftyp");
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn replaced_temporary_is_neither_published_nor_deleted() {
        let dir = scratch().unwrap();
        let path = dir.0.join("existing.mp4");
        fs::write(&path, b"original").unwrap();
        let mut output = AtomicOutput::new(&path).unwrap();
        let temp = output.temporary.clone();
        fs::rename(&temp, dir.0.join("held")).unwrap();
        fs::write(&temp, b"foreign").unwrap();
        assert!(output.commit(&ExportControl::default(), &OutputProtection::default()).is_err());
        drop(output);
        assert_eq!(fs::read(&temp).unwrap(), b"foreign");
        assert_eq!(fs::read(&path).unwrap(), b"original");
        for file in [temp, path, dir.0.join("held")] {fs::remove_file(file).unwrap();}
    }

    #[test]
    fn timeout_after_partial_write_preserves_target() {
        let dir = scratch().unwrap();
        let path = dir.0.join("existing.mp4");
        fs::write(&path, b"complete").unwrap();
        let control = ExportControl::default();
        let (worker, _sender) = frame_worker::idle_worker(7);
        let temp;
        let error = {
            let output = AtomicOutput::new(&path).unwrap();
            temp = output.temporary.clone();
            write_export_frames(
                2,
                &control,
                |_, _| Ok(7),
                |generation, frame| {
                    if frame == 0 {
                        return Ok((0, ()));
                    }
                    let decoded = worker.wait_for_frame(
                        generation, Some(frame), std::time::Duration::from_millis(5),
                    )?;
                    Ok((decoded.frame, ()))
                },
                |_| fs::write(&temp, b"partial").map_err(|e| e.to_string()),
            ).unwrap_err()
        };
        let elapsed = error.strip_prefix(
            "frame worker timeout stage=export_wait_frame frame=1 generation=7 elapsed_ms=",
        ).unwrap();
        assert!(elapsed.parse::<u128>().unwrap() >= 5);
        assert_eq!(control.completed.load(Ordering::Acquire), 1);
        assert!(!temp.exists());
        assert_eq!(fs::read(path).unwrap(), b"complete");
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
