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
    pub const LANDSCAPE: Self = Self {
        width: 1920,
        height: 1080,
    };
    pub const PORTRAIT: Self = Self {
        width: 1080,
        height: 1920,
    };
}
#[derive(Default)]
pub struct ExportControl {
    cancel: AtomicBool,
    pub completed: AtomicU64,
    commit: Mutex<()>,
}
impl ExportControl {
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
        let mix_result = loop {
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
            .args([
                "-c:a",
                "aac",
                "-c:v",
                "libx264",
                "-threads",
                "2",
                "-preset",
                "ultrafast",
                "-crf",
                "16",
                "-pix_fmt",
                "yuv420p",
                "-y",
            ])
            .arg(&output.temporary)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("MP4 encoder {e}"))?;
        let result = (|| {
            let mut input = child.stdin.take().ok_or("encoder stdin")?;
            for n in 0..count {
                control.check()?;
                let frame = self.media_frame_size(n, false, size.width, size.height)?;
                if frame.evidence["revision"] != revision {
                    return Err("export revision changed".into());
                }
                control.check()?;
                input
                    .write_all(frame.pixels.as_bytes())
                    .map_err(|_| "encoder pipe")?;
                control.completed.store(n + 1, Ordering::Release);
            }
            Ok::<_, String>(())
        })();
        if result.is_err() {
            let _ = child.kill();
        }
        let status = child.wait().map_err(|e| format!("encoder wait {e}"))?;
        result?;
        if !status.success() {
            return Err("MP4 encode failed".into());
        }
        control.check()?;
        let streams = probe(
            &output.temporary,
            &[
                "-count_frames",
                "-show_entries",
                "stream=codec_type,codec_name,width,height,nb_frames,nb_read_frames,duration",
            ],
        )?;
        let list = streams["streams"].as_array().ok_or("export streams")?;
        if !list.iter().any(|x| x["codec_name"] == "aac")
            || !list.iter().any(|x| {
                x["codec_name"] == "h264"
                    && x["nb_read_frames"] == count.to_string()
                    && x["width"] == size.width
                    && x["height"] == size.height
            })
        {
            return Err("MP4 stream verification".into());
        }
        output.commit(control, protection)?;
        Ok(
            json!({"engineMedia":true,"revision":revision,"ffprobe":streams,"frames":count,"fps":30,"width":size.width,"height":size.height,
            "fallbackCount":0,"file":filename(path)?,"atomicReplace":true,"outputPath":output.target,"bytes":fs::metadata(&output.target).map_err(|_|"export stat")?.len(),"frameTransport":self.frame_counters()}),
        )
    }
}
#[cfg(test)]
mod tests {
    use super::*;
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
