//! Shared MP4 export and journaled render jobs. Only the control-loop owner can publish.
use crate::conversion_service::{Identity, identity, name, open_at, parent, reference, vacant};
use montacut_protocol::{Check, ErrorCode::*, Revision, Uuid};
use serde_json::{Value, json};
use std::{
    ffi::CString,
    fs::File,
    io::{Read, Seek, Write},
    os::fd::AsRawFd,
    path::{Path, PathBuf},
};

use crate::media::ffmpeg;
use std::{
    process::{Command, Stdio},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::Duration,
};
type Result<T> = std::result::Result<T, String>;

fn ffprobe() -> PathBuf {
    let sibling = ffmpeg().with_file_name("ffprobe");
    if sibling.is_file() {
        sibling
    } else {
        "ffprobe".into()
    }
}
fn audio_probe(path: &Path) -> Result<Value> {
    let output = Command::new(ffprobe())
        .args([
            "-v",
            "error",
            "-of",
            "json",
            "-select_streams",
            "a:0",
            "-show_streams",
        ])
        .arg(path)
        .output()
        .map_err(|_| "ffprobe launch")?;
    if !output.status.success() {
        return Err("ffprobe failed".into());
    }
    serde_json::from_slice(&output.stdout).map_err(|_| "ffprobe JSON".into())
}
#[derive(Clone, Copy, Debug)]
pub struct ExportSize {
    pub width: u32,
    pub height: u32,
}
impl ExportSize {
    // The encoder consumes the worker's RGBA bytes directly. Preserve the
    // bounds and revision checks without constructing a Slint preview.
    pub fn encoder_bytes<'a>(
        self,
        frame: &'a (Vec<u8>, Value),
        revision: &Value,
    ) -> Result<&'a [u8]> {
        let pixels = u64::from(self.width) * u64::from(self.height);
        if !(1..=8192 * 8192).contains(&pixels) || frame.0.len() != pixels as usize * 4 {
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
pub enum ExportProgress {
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
    pub fn progress(&self) -> ExportProgress {
        *self.progress.lock().unwrap()
    }
    pub fn advance(&self, next: ExportProgress) {
        let mut current = self.progress.lock().unwrap();
        *current = (*current).max(next);
    }
    pub fn observe_mix(&self, wav: &Path) {
        if let Ok(metadata) = wav.metadata() {
            self.advance(ExportProgress::Mixing(metadata.len()));
        }
    }
    pub fn commit_guard(&self) -> Result<std::sync::MutexGuard<'_, ()>> {
        let guard = self.commit.lock().map_err(|_| "export commit lock")?;
        self.check()?;
        Ok(guard)
    }
    pub fn cancel(&self) {
        let _guard = self.commit.lock().unwrap();
        self.cancel.store(true, Ordering::Release);
    }
    pub fn canceled(&self) -> bool {
        self.cancel.load(Ordering::Acquire)
    }
    pub fn check(&self) -> Result<()> {
        if self.canceled() {
            Err("export canceled".into())
        } else {
            Ok(())
        }
    }
}
/// One graph builder for PCM streaming, check WAVs and export audio. Origins are samples, not rounded frames.
pub fn mix_command(doc: &Value, count: u64, offset: u64) -> Result<Command> {
    let begin = i64::try_from(offset.checked_mul(1600).ok_or("sample overflow")?)
        .map_err(|_| "sample overflow")?;
    let finish = i64::try_from(count.checked_mul(1600).ok_or("sample overflow")?)
        .map_err(|_| "sample overflow")?;
    if finish <= begin {
        return Err("empty mix interval".into());
    }
    let mut cmd = Command::new(ffmpeg());
    cmd.args([
        "-nostdin",
        "-v",
        "error",
        "-filter_complex_threads",
        "1",
        "-f",
        "lavfi",
        "-i",
        "anullsrc=r=48000:cl=stereo",
    ]);
    let tracks = doc["tracks"].as_array().ok_or("tracks")?;
    let media = doc["media"].as_array().ok_or("media")?;
    let solo = tracks.iter().any(|t| t["solo"] == true);
    struct Segment {
        path: PathBuf,
        second: u64,
        residual: u64,
        length: u64,
        delay: i64,
        gain: f64,
    }
    let mut segments = Vec::new();
    let mut audio_streams = std::collections::BTreeMap::new();
    for clip in doc["clips"].as_array().ok_or("clips")? {
        let track = tracks
            .iter()
            .find(|t| t["id"] == clip["trackId"])
            .ok_or("track")?;
        if track["mute"] == true
            || track["output"] == false
            || (solo && track["solo"] != true)
            || clip["audioMuted"] == true
        {
            continue;
        }
        let origin = montacut_protocol::clip_start_samples(
            clip["startFrame"].as_u64().ok_or("clip start")?,
            clip["startOffsetSamples"].as_i64().unwrap_or(0),
        )
        .map_err(|_| "sample origin")?;
        let lo = clip["sourceStart"]
            .as_u64()
            .unwrap_or(0)
            .checked_mul(1600)
            .ok_or("source samples")?;
        let hi = clip["sourceEnd"]
            .as_u64()
            .ok_or("source end")?
            .checked_mul(1600)
            .ok_or("source samples")?;
        let duration = i64::try_from(hi.checked_sub(lo).ok_or("source bounds")?)
            .map_err(|_| "sample duration")?;
        let end = origin.checked_add(duration).ok_or("sample end")?;
        if end <= begin || origin >= finish {
            continue;
        }
        let item = media
            .iter()
            .find(|m| m["id"] == clip["mediaId"])
            .ok_or("media reference")?;
        let path = Path::new(item["sourcePath"].as_str().ok_or("source path")?);
        let has_audio = if let Some(known) = audio_streams.get(path) {
            *known
        } else {
            let present = audio_probe(path)?["streams"]
                .as_array()
                .is_some_and(|s| !s.is_empty());
            audio_streams.insert(path.to_owned(), present);
            present
        };
        if !has_audio {
            if track["type"] == "audio" {
                return Err("missing audio".into());
            }
            continue;
        }
        let skip = (begin - origin).max(0) as u64;
        let start = lo.checked_add(skip).ok_or("source start")?;
        let length = (end.min(finish) - origin.max(begin)) as u64;
        let delay = (origin - begin).max(0);
        // Input seek starts at the requested region. Residual samples remain exact at 48 kHz.
        let seconds = start / 48000;
        let residual = start % 48000;

        let db = clip["audioGain"].as_f64().unwrap_or(0.);
        let gain = 10f64.powf(db / 20.);
        segments.push(Segment {
            path: path.to_owned(),
            second: seconds,
            residual,
            length,
            delay,
            gain,
        });
    }
    // Repeated clips share one decoder per source/seek-second; split PCM in the filter graph.
    let mut groups = std::collections::BTreeMap::<(PathBuf, u64), Vec<usize>>::new();
    for (index, segment) in segments.iter().enumerate() {
        groups
            .entry((segment.path.clone(), segment.second))
            .or_default()
            .push(index);
    }
    let mut graph = String::new();
    for (input, ((path, second), indices)) in groups.iter().enumerate() {
        cmd.args(["-ss", &second.to_string(), "-threads", "1", "-i"])
            .arg(path);
        let labels = indices
            .iter()
            .map(|n| format!("[decoded{n}]"))
            .collect::<String>();
        graph.push_str(&format!(
            "[{}:a:0]aresample=48000,aformat=channel_layouts=stereo,asplit={}{labels};",
            input + 1,
            indices.len()
        ));
    }
    let mut inputs = String::from("[0:a]");
    for (index, segment) in segments.iter().enumerate() {
        let Segment {
            residual,
            length,
            gain,
            delay,
            ..
        } = segment;
        graph.push_str(&format!("[decoded{index}]atrim=start_sample={residual}:end_sample={},asetpts=PTS-STARTPTS,volume={gain},adelay={delay}S:all=1[s{index}];",residual+length));
        inputs.push_str(&format!("[s{index}]"));
    }
    let n = segments.len() + 1;
    graph.push_str(&format!("{inputs}amix=inputs={n}:normalize=0:dropout_transition=0,atrim=end_sample={},asetpts=PTS-STARTPTS,alimiter=limit=0.98:level=0:latency=1",finish-begin));
    cmd.args(["-filter_complex", &graph]);
    Ok(cmd)
}

/// Encode to an already exclusively created, seekable file. Publication belongs
/// to the caller and is permitted only after both streams pass verification.
pub fn encode_mp4(
    doc: &Value,
    count: u64,
    size: ExportSize,
    control: &ExportControl,
    file: &File,
    wav: &Path,
    frames: impl FnOnce(&mut std::process::ChildStdin) -> Result<()>,
) -> Result<Value> {
    control.check()?;
    if count == 0 || ![(1920, 1080), (1080, 1920)].contains(&(size.width, size.height)) {
        return Err("export bounds/dimensions".into());
    }
    // Mix encoding is bounded by this export's interval; playback never uses this file path.
    let mut mix = mix_command(doc, count, 0)?;
    let mut mixer = mix
        .args(["-f", "wav", "-n"])
        .arg(wav)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("export mix {e}"))?;
    control.advance(ExportProgress::Mixing(0));
    let mix_result = loop {
        control.observe_mix(wav);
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
        .arg(wav)
        .args(MP4_OUTPUT_ARGS)
        .args(["-f", "mp4", "fd:"])
        .stdin(Stdio::piped())
        .stdout(file.try_clone().map_err(|_| "export descriptor")?)
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("MP4 encoder {e}"))?;
    control.advance(ExportProgress::Writing(0));
    let result = (|| {
        let mut input = child.stdin.take().ok_or("encoder stdin")?;
        frames(&mut input)
    })();
    if result.is_err() {
        let _ = child.kill();
    }
    control.advance(ExportProgress::Finalizing);
    let status = child.wait().map_err(|e| format!("encoder wait {e}"))?;
    result?;
    if !status.success() {
        return Err("MP4 encode failed".into());
    }
    control.check()?;
    verify_mp4(file, control, count, size)
}

pub fn verify_mp4(
    file: &File,
    control: &ExportControl,
    count: u64,
    size: ExportSize,
) -> Result<Value> {
    let summary = verify_streams(file.try_clone().map_err(|_| "export descriptor")?, control)?;
    validate_mp4(&summary, count, size)?;
    Ok(summary)
}

// Represent every 30 fps boundary exactly in the MP4 edit list.
pub const MP4_OUTPUT_ARGS: &[&str] = &[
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
    // Raw RGBA frames carry no pixel aspect ratio. The canvas uses square pixels.
    "-vf",
    "setsar=1/1",
    "-pix_fmt",
    "yuv420p",
    "-movie_timescale",
    "48000",
    "-y",
];

// Compare presentation intervals in integer ticks. Decoded AAC may include
// padding in the final 1024-sample block, so it cannot define the endpoint.
pub fn validate_mp4(summary: &Value, count: u64, size: ExportSize) -> Result<()> {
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
    if video["sample_aspect_ratio"] != "1:1" {
        return Err("MP4 expected square pixels".into());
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
pub fn verify_streams(mut file: File, control: &ExportControl) -> Result<Value> {
    use std::io::{BufRead, BufReader};
    control.advance(ExportProgress::Verifying(0));
    file.rewind().map_err(|_| "export rewind")?;
    let mut child = Command::new(ffprobe())
        .args(["-v", "error", "-of", "flat", "-count_frames", "-show_frames", "-show_entries",
            "frame=media_type:stream=codec_type,codec_name,width,height,sample_aspect_ratio,nb_frames,nb_read_frames,duration,sample_rate,channels,time_base,start_pts,duration_ts"])
        .arg("fd:").stdin(file)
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
            let Some((key, value)) = line.split_once('=') else {
                continue;
            };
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

const MAX_UNITS: u64 = 65536;

const MARGIN: u64 = 1024 * 1024;

fn space(dir: &File, bytes: u64, available: Option<u64>) -> Check {
    let free = if let Some(n) = available {
        n
    } else {
        let mut stat = std::mem::MaybeUninit::uninit();
        // SAFETY: the held descriptor and output storage are live.
        if unsafe { libc::fstatvfs(dir.as_raw_fd(), stat.as_mut_ptr()) } != 0 {
            return Err(SaveFailed);
        }
        let s = unsafe { stat.assume_init() };
        (s.f_bavail as u64).saturating_mul(s.f_frsize as u64)
    };
    if free < bytes + MARGIN {
        return Err(SaveFailed);
    }
    Ok(())
}
fn locked(file: &File) -> bool {
    // SAFETY: nonblocking advisory lock on an owned descriptor.
    unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) == 0 }
}
// Publish only a locked inode. Closing an unpublished descriptor reclaims it
// even on lock failure, without ever unlinking a competing creator's record.
#[cfg(target_os = "linux")]
fn create_journal(
    dir: &File,
    record: &CString,
    acquire: impl FnOnce(&File) -> bool,
) -> Check<File> {
    use std::os::fd::FromRawFd;

    // SAFETY: the directory is held and O_TMPFILE receives a creation mode.
    let fd = unsafe {
        libc::openat(
            dir.as_raw_fd(),
            c".".as_ptr(),
            libc::O_TMPFILE | libc::O_RDWR | libc::O_CLOEXEC,
            0o600 as libc::mode_t,
        )
    };
    if fd < 0 {
        return Err(SaveFailed);
    }
    // SAFETY: openat returned a fresh owned descriptor.
    let file = unsafe { File::from_raw_fd(fd) };
    if !acquire(&file) {
        return Err(SaveFailed);
    }
    let source = CString::new(format!("/proc/self/fd/{fd}")).unwrap();
    // SAFETY: both descriptors and names remain live. linkat never replaces a record.
    if unsafe {
        libc::linkat(
            libc::AT_FDCWD,
            source.as_ptr(),
            dir.as_raw_fd(),
            record.as_ptr(),
            libc::AT_SYMLINK_FOLLOW,
        )
    } != 0
    {
        return Err(SaveFailed);
    }
    Ok(file)
}

fn remove_owned(dir: &File, n: &CString, id: Identity) -> Check {
    let st = crate::sys::stat(dir, n).map_err(|_| SaveFailed)?;
    if (st.st_dev as u64, st.st_ino) != id || st.st_mode & libc::S_IFMT != libc::S_IFREG {
        return Err(SaveFailed);
    }
    crate::sys::remove(dir, n, false).map_err(|_| SaveFailed)
}

type Prepared = Check<(u64, String)>;

struct MixDirectory(PathBuf);
impl Drop for MixDirectory {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(self.0.join("mix.wav"));
        let _ = std::fs::remove_dir(&self.0);
    }
}

fn render_snapshot(
    doc: Value,
    revision: Revision,
    count: u64,
    mut file: File,
    control: Arc<ExportControl>,
) -> Prepared {
    use sha2::{Digest, Sha256};
    use std::os::unix::fs::DirBuilderExt;
    let path = std::env::temp_dir().join(format!("montacut-mix-{:?}", crate::bootstrap::uuid()));
    std::fs::DirBuilder::new()
        .mode(0o700)
        .create(&path)
        .map_err(|_| SaveFailed)?;
    let scratch = MixDirectory(path);
    let size = match (
        doc["timeline"]["width"].as_u64(),
        doc["timeline"]["height"].as_u64(),
    ) {
        (Some(1080), Some(1920)) => ExportSize::PORTRAIT,
        _ => ExportSize::LANDSCAPE,
    };
    encode_mp4(
        &doc,
        count,
        size,
        &control,
        &file,
        &scratch.0.join("mix.wav"),
        |input| {
            for n in 0..count {
                control.check()?;
                let bytes = crate::media::compose(&doc, revision, n, size.width, size.height)
                    .map_err(|_| "export frame")?;
                control.check()?;
                input.write_all(&bytes).map_err(|_| "encoder pipe")?;
                control.completed.store(n + 1, Ordering::Release);
                control.advance(ExportProgress::Writing(n + 1));
            }
            Ok(())
        },
    )
    .map_err(|_| SaveFailed)?;
    file.rewind().map_err(|_| SaveFailed)?;
    let mut digest = Sha256::new();
    let mut buf = [0; 65536];
    let mut size = 0;
    loop {
        if control.canceled() {
            return Err(SaveFailed);
        }
        let n = file.read(&mut buf).map_err(|_| SaveFailed)?;
        if n == 0 {
            break;
        }
        digest.update(&buf[..n]);
        size += n as u64;
    }
    Ok((size, format!("{:x}", digest.finalize())))
}

pub(crate) struct Output {
    snapshot: Option<(Revision, Value)>,
    control: Arc<ExportControl>,
    units: u64,
    worker: Option<std::thread::JoinHandle<Prepared>>,
    digest: Option<String>,
    path: PathBuf,
    dir: File,
    leaf: CString,
    temp: CString,
    root: File,
    journal: File,
    record: CString,
    retired: bool,
    file: Option<File>,

    size: u64,
}
impl Output {
    pub fn destination(
        root: &Path,
        dest: &str,
        units: u64,
        available: Option<u64>,
    ) -> Check<(File, CString)> {
        if root.as_os_str().is_empty() {
            return Err(PermissionDenied);
        }
        if !(1..=MAX_UNITS).contains(&units) {
            return Err(InvalidArgument);
        }
        let path = reference(dest)?;
        path.strip_prefix(root).map_err(|_| PermissionDenied)?;
        let dir = parent(path)?;
        let leaf = name(path)?;
        if leaf.as_bytes().starts_with(b".m06-") {
            return Err(InvalidArgument);
        }
        vacant(&dir, &leaf)?;
        space(&dir, 0, available)?;
        Ok((dir, leaf))
    }
    pub fn bind(
        root: &Path,
        id: &Uuid,
        dest: &str,
        units: u64,
        revision: u64,
        available: Option<u64>,
    ) -> Check<Self> {
        let (dir, leaf) = Self::destination(root, dest, units, available)?;
        let path = Path::new(dest);
        let relative = path.strip_prefix(root).map_err(|_| PermissionDenied)?;
        let root = parent(&root.join("placeholder"))?;
        let tag = json!(id);
        let tag = tag.as_str().unwrap();
        let record = CString::new(format!(".m06-{tag}.journal")).unwrap();
        #[cfg(target_os = "macos")]
        let journal = open_at(
            &root,
            &record,
            libc::O_CREAT | libc::O_EXCL | libc::O_RDWR | libc::O_EXLOCK,
        )?;
        #[cfg(target_os = "linux")]
        let journal = create_journal(&root, &record, locked)?;
        let mut out = Self {
            snapshot: None,
            worker: None,
            digest: None,
            path: path.into(),
            dir,
            leaf,
            temp: CString::new(format!(".m06-{tag}.part")).unwrap(),
            root,
            journal,
            record,
            retired: false,
            file: None,
            control: Arc::default(),
            units,
            size: 0,
        };
        let data = json!({"jobId":id,"revision":revision.to_string(),"units":units.to_string(),"parent":relative.parent().ok_or(InvalidArgument)?,"dir":identity(&out.dir)?});
        writeln!(out.journal, "{data}")
            .and_then(|_| out.journal.sync_all())
            .and_then(|_| out.root.sync_all())
            .map_err(|_| SaveFailed)?;
        Ok(out)
    }
    #[cfg(test)]
    pub fn simulate_crash(mut self) {
        // Release the held files without executing normal cleanup.
        self.file = None;
        self.retired = true;
    }
    pub fn freeze(&mut self, revision: Revision, doc: &Value) -> Check {
        crate::media::supported(doc)?;
        crate::media::validate_document(doc)?;
        self.snapshot = Some((revision, doc.clone()));
        Ok(())
    }
    pub fn cancel(&self) {
        self.control.cancel();
    }
    pub fn completed(&self) -> u64 {
        self.control.completed.load(Ordering::Acquire)
    }
    pub fn prepare(&mut self) -> Check<bool> {
        if let Some((revision, doc)) = self.snapshot.take() {
            self.file = Some(open_at(
                &self.dir,
                &self.temp,
                libc::O_RDWR | libc::O_CREAT | libc::O_EXCL,
            )?);
            let file = self.file.as_ref().unwrap();
            writeln!(self.journal, "{}", json!(identity(file)?))
                .and_then(|_| self.journal.sync_all())
                .map_err(|_| SaveFailed)?;
            let held = file.try_clone().map_err(|_| SaveFailed)?;
            let control = self.control.clone();
            let count = self.units;
            self.worker = Some(
                std::thread::Builder::new()
                    .spawn(move || render_snapshot(doc, revision, count, held, control))
                    .map_err(|_| SaveFailed)?,
            );
            return Ok(false);
        }
        if self.preparing() {
            return Ok(false);
        }
        if let Some(worker) = self.worker.take() {
            let (size, digest) = worker.join().map_err(|_| SaveFailed)??;
            self.size = size;
            self.digest = Some(digest);
        }
        self.digest.as_ref().ok_or(SaveFailed)?;
        Ok(true)
    }
    pub fn preparing(&self) -> bool {
        self.worker.as_ref().is_some_and(|w| !w.is_finished())
    }
    pub fn started(&self) -> bool {
        self.file.is_some()
    }
    pub fn publish(&self) -> Check<Value> {
        let _guard = self.control.commit_guard().map_err(|_| SaveFailed)?;
        let digest = self.digest.as_ref().ok_or(SaveFailed)?;
        let result = json!({"name":self.leaf.to_str().unwrap(),"size":self.size.to_string(),"digest":digest});
        let file = self.file.as_ref().ok_or(SaveFailed)?;
        file.sync_all().map_err(|_| SaveFailed)?;
        if identity(&parent(&self.path)?)? != identity(&self.dir)?
            || identity(&open_at(&self.dir, &self.temp, libc::O_RDONLY)?)? != identity(file)?
            || file.metadata().map_err(|_| SaveFailed)?.len() != self.size
        {
            return Err(SaveFailed);
        }
        vacant(&self.dir, &self.leaf)?;
        let fd = self.dir.as_raw_fd();
        // SAFETY: held directory, two validated component names. This is the commit point.
        if unsafe { libc::linkat(fd, self.temp.as_ptr(), fd, self.leaf.as_ptr(), 0) } != 0 {
            return Err(SaveFailed);
        }
        Ok(result)
    }
    pub fn clean(&mut self) -> Check {
        if let Some(worker) = self.worker.take() {
            self.cancel();
            let _ = worker.join();
        }
        if self.retired {
            return Ok(());
        }
        if let Some(f) = &self.file {
            remove_owned(&self.dir, &self.temp, identity(f)?)?;
            self.file = None;
            self.dir.sync_all().map_err(|_| SaveFailed)?;
        }
        remove_owned(&self.root, &self.record, identity(&self.journal)?)?;
        self.retired = true;
        self.root.sync_all().map_err(|_| SaveFailed)
    }
}
impl Drop for Output {
    fn drop(&mut self) {
        let _ = self.clean();
    }
}

// Scan only the supplied fixture directory. Never trust a journal as a path.
pub(crate) fn recover(root: &Path) -> Vec<(Uuid, bool, u64, u64)> {
    let mut found = vec![];
    let Ok(dir) = parent(&root.join("placeholder")) else {
        return found;
    };
    let Ok(entries) = root.read_dir() else {
        return found;
    };
    for entry in entries.flatten() {
        let Ok(n) = entry.file_name().into_string() else {
            continue;
        };
        let Some(s) = n
            .strip_prefix(".m06-")
            .and_then(|x| x.strip_suffix(".journal"))
        else {
            continue;
        };
        let Ok(id) = serde_json::from_value::<Uuid>(json!(s)) else {
            continue;
        };
        let Ok(record) = CString::new(n.as_bytes()) else {
            continue;
        };
        if !crate::sys::stat(&dir, &record).is_ok_and(|s| {
            s.st_mode & libc::S_IFMT == libc::S_IFREG
                && s.st_uid == crate::sys::uid()
                && s.st_mode & 0o077 == 0
        }) {
            continue;
        }
        let Ok(mut f) = open_at(&dir, &record, libc::O_RDWR) else {
            continue;
        };
        if !locked(&f)
            || !f.metadata().is_ok_and(|m| {
                m.is_file() && m.len() <= 16384 && std::os::unix::fs::MetadataExt::nlink(&m) == 1
            })
        {
            continue;
        }
        let mut data = String::new();
        if (&mut f).take(16385).read_to_string(&mut data).is_err() || data.len() > 16384 {
            continue;
        }
        let mut lines = data.lines();
        let Ok(v) = serde_json::from_str::<Value>(lines.next().unwrap_or("")) else {
            continue;
        };
        if v["jobId"] != json!(id) {
            continue;
        }
        let Some(rel) = v["parent"].as_str() else {
            continue;
        };
        if Path::new(rel)
            .components()
            .any(|p| !matches!(p, std::path::Component::Normal(_)))
        {
            continue;
        }
        let mut cleanup = || -> Check {
            let d = parent(&root.join(rel).join("placeholder"))?;
            if json!(identity(&d)?) != v["dir"] {
                return Err(SaveFailed);
            }
            let tag = s;
            let temp = CString::new(format!(".m06-{tag}.part")).unwrap();
            if !crate::sys::stat(&d, &temp).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
            {
                let inode = serde_json::from_str(lines.next().ok_or(SaveFailed)?)
                    .map_err(|_| SaveFailed)?;
                remove_owned(&d, &temp, inode)?;
                d.sync_all().map_err(|_| SaveFailed)?;
            }
            remove_owned(&dir, &record, identity(&f)?)
        };
        let frames = v["units"]
            .as_str()
            .and_then(|n| n.parse::<u64>().ok())
            .filter(|n| *n <= MAX_UNITS)
            .unwrap_or(0);
        let rev = v["revision"]
            .as_str()
            .and_then(|n| n.parse::<u64>().ok())
            .unwrap_or_default();
        found.push((id, cleanup().is_ok(), rev, frames));
    }
    found
}

#[cfg(all(test, target_os = "linux"))]
#[test]
fn journal_contention_leaves_no_orphan_or_replacement() {
    use std::os::unix::fs::MetadataExt;

    let path = std::env::temp_dir().join(format!("montacut-lock-{}", std::process::id()));
    std::fs::create_dir(&path).unwrap();
    let dir = File::open(&path).unwrap();
    let record = CString::new("test.journal").unwrap();
    let result = create_journal(&dir, &record, |file| {
        let rival = File::open(format!("/proc/self/fd/{}", file.as_raw_fd())).unwrap();
        assert!(locked(&rival));
        assert!(!locked(file));
        assert_eq!(file.metadata().unwrap().nlink(), 0);
        false
    });
    assert!(result.is_err());
    assert_eq!(path.read_dir().unwrap().count(), 0);

    let owner = create_journal(&dir, &record, locked).unwrap();
    assert!(create_journal(&dir, &record, locked).is_err());
    let existing = open_at(&dir, &record, libc::O_RDWR).unwrap();
    assert_eq!(identity(&owner).unwrap(), identity(&existing).unwrap());
    assert!(!locked(&existing));
    drop(owner);
    assert!(locked(&existing));
    std::fs::remove_file(path.join("test.journal")).unwrap();
    std::fs::remove_dir(path).unwrap();
}
