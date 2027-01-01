use montacut_engine_process::{
    EngineProcess, Options,
    client::{Access, Client},
    f1_consumer::{ReadPool, matches_pattern, monotonic_ns},
    frame_consumer::FrameConsumer,
};
use montacut_protocol::{
    CommandEnvelope, CommandResult, FrameRequest, Role, Scope, Source, UuidV7, sha256,
};
use serde_json::{Value, json};
use slint::{Rgba8Pixel, SharedPixelBuffer};
use std::{
    env, fs,
    io::{Read, Write},
    os::unix::fs::DirBuilderExt,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

#[path = "engine_media.rs"]
pub mod engine_media;
pub use engine_media::verify as engine_media_check;

type Result<T> = std::result::Result<T, String>;
type Pixels = SharedPixelBuffer<Rgba8Pixel>;
const W: u32 = 960;
const H: u32 = 540;

#[derive(Debug, PartialEq)]
pub enum Transport {
    Auto,
    F1,
    F0,
}
pub struct Args {
    pub playback: bool,
    pub check: bool,
    pub window: Option<PathBuf>,
    frame: u64,
    transport: Transport,
    project: Option<PathBuf>,
    media: Option<PathBuf>,
}
pub fn parse(mut args: impl Iterator<Item = String>) -> Result<Args> {
    let mut opts = Args {
        playback: false,
        check: false,
        window: None,
        frame: 45,
        transport: Transport::Auto,
        project: None,
        media: None,
    };
    let mut standalone = true;
    while let Some(flag) = args.next() {
        standalone &= matches!(flag.as_str(), "--media" | "--playback-check");
        let mut next = || args.next().ok_or("missing argument");
        match flag.as_str() {
            "--playback-check" if !opts.playback => opts.playback = true,
            "--render-window" => {
                let path = next()?;
                if path.starts_with("--") || !path.ends_with(".ppm") || opts.window.is_some() {
                    return Err("invalid window output".into());
                }
                opts.window = Some(path.into());
            }
            "--engine-frame-check" => opts.check = true,
            "--frame" => opts.frame = next()?.parse().map_err(|_| "invalid frame")?,
            "--transport" => {
                opts.transport = match next()?.as_str() {
                    "auto" => Transport::Auto,
                    "f1" => Transport::F1,
                    "f0" => Transport::F0,
                    _ => return Err("invalid transport".into()),
                }
            }
            "--capture-id" => {
                if next()?.parse::<u64>().is_err() {
                    return Err("invalid capture ID".into());
                }
            }
            "--media" => {
                let path = next()?;
                if opts.media.is_some() || path.is_empty() || path.starts_with("--") {
                    return Err("invalid media".into());
                }
                opts.media = Some(path.into());
            }
            "--project" => opts.project = Some(next()?.into()),
            _ => return Err("unknown option".into()),
        }
    }
    if opts.playback && (!standalone || opts.media.is_none()) {
        return Err("playback requires --media alone".into());
    }
    if opts.window.is_some() && (opts.project.is_some() || opts.check) {
        return Err("window render requires isolated fixture and standalone mode".into());
    }
    if opts.media.is_some() && opts.project.is_some() {
        return Err("media requires isolated fixture".into());
    }
    if opts.frame >= i64::MAX as u64 {
        return Err("frame overflow".into());
    }
    Ok(opts)
}

fn random_bytes() -> Result<[u8; 10]> {
    let mut bytes = [0; 10];
    fs::File::open("/dev/urandom")
        .and_then(|mut f| f.read_exact(&mut bytes))
        .map_err(|_| "random")?;
    Ok(bytes)
}

fn id() -> Result<UuidV7> {
    let bytes = random_bytes()?;
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "clock")?
        .as_millis();
    UuidV7::from_parts(ms as u64, bytes).map_err(|_| "request ID".into())
}

fn binary() -> Result<PathBuf> {
    if let Some(path) = env::var_os("MONTACUT_ENGINE_BIN") {
        return fs::canonicalize(path).map_err(|_| "engine override".into());
    }
    let exe = env::current_exe().map_err(|_| "app location")?;
    let profile = if cfg!(debug_assertions) {
        "debug"
    } else {
        "release"
    };
    binary_from(
        &exe,
        &Path::new("target").join(profile).join("montacut-engine"),
    )
}

fn binary_from(exe: &Path, fallback: &Path) -> Result<PathBuf> {
    let beside = exe.with_file_name("montacut-engine");
    if beside.is_file() {
        return Ok(beside);
    }
    // Cargo test executables live in {profile}/deps; the engine lives in {profile}.
    // Limit the extra search to this directory; do not walk ancestors or search PATH.
    if let Some(parent) = exe.parent().and_then(Path::parent) {
        let above = parent.join("montacut-engine");
        if above.is_file() {
            return Ok(above);
        }
    }
    fallback
        .canonicalize()
        .map_err(|_| "engine missing".into())
}

pub(crate) struct Scratch(pub(crate) PathBuf);
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_file(self.0.join("fixture.json"));
        let _ = fs::remove_file(self.0.join("engine-input.json"));
        let _ = fs::remove_file(self.0.join("mix.wav"));
        let _ = fs::remove_dir(&self.0);
    }
}
pub(crate) static SCRATCH_ROOT: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();
fn output_dir() -> Result<PathBuf> {
    if let Some(root)=SCRATCH_ROOT.get(){return Ok(root.clone());}
    // LaunchServices can start the bundle with / as its working directory.
    let exe = env::current_exe().map_err(|_| "app location")?;
    let tmp = exe
        .ancestors()
        .find(|p| p.ends_with("target") || p.ends_with("Montacut.app"))
        .and_then(Path::parent)
        .unwrap_or(Path::new("."))
        .join("tmp");
    Ok(tmp)
}
// Runtime scratch (engine state, mix files, fixtures) must not live under
// the install path: a bundle on an external volume or in a read-only
// location can stall or fail directory creation before the first window
// appears, the same failure class the engine socket allocation fixed by
// moving to the OS temporary directory. Explicit evidence/report
// directories (output_dir) keep their caller-chosen location.
fn scratch_root() -> Result<PathBuf> {
    if let Some(root) = SCRATCH_ROOT.get() {
        return Ok(root.clone());
    }
    let root = env::temp_dir().join("montacut-runtime");
    match fs::DirBuilder::new().mode(0o700).create(&root) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            let meta = fs::symlink_metadata(&root).map_err(|_| "runtime directory")?;
            if !meta.is_dir() || meta.file_type().is_symlink() {
                return Err("runtime directory".into());
            }
        }
        Err(_) => return Err("runtime directory".into()),
    }
    root.canonicalize().map_err(|_| "runtime directory".into())
}
fn scratch() -> Result<Scratch> {
    let tmp = scratch_root()?;
    let base = tmp.join(format!(
        "p{:08x}",
        u32::from_be_bytes(random_bytes()?[..4].try_into().unwrap())
    ));
    fs::DirBuilder::new()
        .mode(0o700)
        .create(&base)
        .map_err(|_| "runtime directory")?;
    Ok(Scratch(base))
}

fn project(dir: &Path, provided: Option<&Path>) -> Result<(PathBuf, Value)> {
    let path = if let Some(path) = provided {
        path.canonicalize().map_err(|_| "project path")?
    } else {
        let path = dir.join("fixture.json");
        let doc = json!({"schemaVersion":"0.2.1","projectId":"p","name":"preview",
            "timeline":{"frameRateNum":30,"frameRateDen":1,"durationFrames":120,"width":1920,"height":1080,"audioSampleRate":48000},
            "tracks":[],"media":[],"clips":[],"effects":[],"subtitles":[],"markers":[],
            "history":{"canUndo":false,"canRedo":false},"playback":{"position":0,"playing":false}});
        fs::write(&path, doc.to_string()).map_err(|_| "fixture")?;
        path
    };
    if !path
        .metadata()
        .is_ok_and(|m| m.is_file() && m.len() <= montacut_protocol::BOOTSTRAP_BYTES as u64)
    {
        return Err("project file or size".into());
    }
    let file = fs::File::options()
        .read(true)
        .open(&path)
        .map_err(|_| "project read")?;
    if !file.metadata().is_ok_and(|m| m.is_file()) {
        return Err("project file".into());
    }
    let doc: Value =
        serde_json::from_reader(file.take(montacut_protocol::BOOTSTRAP_BYTES as u64 + 1))
            .map_err(|_| "project JSON")?;
    Ok((path, doc["timeline"].clone()))
}

pub struct Preview {
    pub pixels: Pixels,
    pub evidence: Value,
    // Internal transport description for evidence; never shown as UI status.
    #[allow(dead_code)]
    pub status: String,
}

fn buffer(rgba: &[u8], width: u32, height: u32) -> Result<Pixels> {
    if rgba.len() != frame_bytes(width, height)? {
        return Err("RGBA size".into());
    }
    Ok(Pixels::clone_from_slice(rgba, width, height))
}

fn frame_bytes(w: u32, h: u32) -> Result<usize> {
    let size = u64::from(w) * u64::from(h);
    if size == 0 || size > 8192 * 8192 {
        return Err("unsupported media dimensions".into());
    }
    Ok(size as usize * 4)
}

pub(super) fn ffmpeg() -> std::path::PathBuf {
    use std::{env, path::PathBuf};
    env::var_os("MONTACUT_FFMPEG")
        .or_else(|| env::var_os("FFMPEG_BIN"))
        .map(PathBuf::from)
        .or_else(|| env::current_exe().ok().map(|p| p.with_file_name("ffmpeg")).filter(|p| p.is_file()))
        .or_else(|| Some(PathBuf::from("/opt/homebrew/bin/ffmpeg")).filter(|p| p.is_file()))
        .unwrap_or_else(|| "ffmpeg".into())
}

fn ffprobe() -> PathBuf {
    let sibling = ffmpeg().with_file_name("ffprobe");
    if sibling.is_file() { sibling } else { "ffprobe".into() }
}

fn fps(rate: &str) -> Option<f64> {
    let (a, b) = rate.split_once('/')?;
    let value = a.parse::<f64>().ok()? / b.parse::<f64>().ok()?;
    (value.is_finite() && value > 0.).then_some(value)
}

// Temporary app-side decode. Engine pattern-v1 is connection evidence only.
// No engine media compositing or timeline-to-source time conversion yet.
pub(super) fn media_preview(path: &Path, n: u64, engine: Value) -> Result<Preview> {
    legacy_media_guard()?;
    use std::process::{Command, Stdio};
    let file = path
        .file_name()
        .and_then(|v| v.to_str())
        .ok_or("media filename")?;
    if !path.is_file() {
        return Err("media file unavailable".into());
    }
    let input = std::path::absolute(path).map_err(|_| "media location")?;
    let exe = ffmpeg();
    let probe = Command::new(ffprobe())
        .args([
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=width,height,avg_frame_rate,r_frame_rate,nb_frames",
            "-of",
            "json",
            "-i",
        ])
        .arg(&input)
        .output()
        .map_err(|_| "ffprobe launch failed")?;
    if !probe.status.success() {
        return Err("ffprobe failed".into());
    }
    let meta: Value = serde_json::from_slice(&probe.stdout).map_err(|_| "ffprobe JSON")?;
    let stream = &meta["streams"][0];
    let dimension = |key: &str| {
        stream[key]
            .as_u64()
            .and_then(|v| u32::try_from(v).ok())
            .ok_or("media dimensions")
    };
    let (w, h) = (dimension("width")?, dimension("height")?);
    let size = frame_bytes(w, h)?;
    let rate = ["avg_frame_rate", "r_frame_rate"]
        .iter()
        .find_map(|key| stream[*key].as_str().and_then(fps))
        .ok_or("media fps")?;
    let count = stream["nb_frames"]
        .as_str()
        .and_then(|s| s.parse::<u64>().ok());
    if count.is_some_and(|len| n + 1 >= len) {
        return Err("media requires frame N and N+1".into());
    }
    let start = std::time::Instant::now();
    let filter = format!("select=eq(n\\,{n})+eq(n\\,{}),format=rgba", n + 1);
    let mut child = Command::new(exe)
        .args([
            "-nostdin",
            "-v",
            "error",
            "-threads",
            "4",
            "-noautorotate",
            "-i",
        ])
        .arg(input)
        .args([
            "-map",
            "0:v:0",
            "-vf",
            &filter,
            "-fps_mode",
            "passthrough",
            "-frames:v",
            "2",
            "-threads",
            "1",
            "-pix_fmt",
            "rgba",
            "-f",
            "rawvideo",
            "pipe:1",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "ffmpeg launch failed")?;
    // Read directly into two RGBA allocations, without an intermediate stdout Vec.
    let mut first = vec![0; size];
    let mut next = vec![0; size];
    let raw = read_pair(child.stdout.take().unwrap(), &mut first, &mut next);
    let exit = child.wait().map_err(|_| "ffmpeg wait failed")?;
    if !exit.success() {
        return Err("ffmpeg decode failed".into());
    }
    raw?;
    let elapsed = start.elapsed().as_millis();
    let pixels = buffer(&first, w, h)?;
    let media = json!({"file":file,"frame":n,"width":w,"height":h,"fps":rate,"nbFrames":count,
        "sha256Prefix":prefix(pixels.as_bytes()),"samples":samples(pixels.as_bytes(),w as usize,h as usize),
        "nextFrameSha256Prefix":prefix(&next),"distinct":first!=next,"decodeMs":elapsed,
        "copies":{"stdoutToRgbaPerFrame":1,"intermediateRgbaCopies":0,"slintCopies":1}});
    let status = format!(
        "App ffmpeg · #{n} · {w}×{h} · {rate:.3} fps · Engine {} link only · no engine compositing",
        engine["transport"].as_str().unwrap_or("?")
    );
    Ok(Preview {
        pixels,
        status,
        evidence: json!({"ok":true,"source":"app-ffmpeg","engine":engine,"media":media}),
    })
}

fn read_pair(mut input: impl Read, first: &mut [u8], next: &mut [u8]) -> Result<()> {
    input
        .read_exact(first)
        .and_then(|_| input.read_exact(next))
        .map_err(|_| "short RGBA pair")?;
    match input.read(&mut [0]) {
        Ok(0) => Ok(()),
        _ => Err("unexpected RGBA output".into()),
    }
}

pub fn prefix(bytes: &[u8]) -> String {
    sha256(bytes)[..16].into()
}

fn samples(bytes: &[u8], w: usize, h: usize) -> Value {
    let sample = |x, y| {
        let i: usize = 4 * (y * w + x);
        json!(&bytes[i..i + 4])
    };
    json!({"topLeft":sample(0,0),"topRight":sample(w-1,0),"center":sample(w/2,h/2),
        "bottomLeft":sample(0,h-1),"bottomRight":sample(w-1,h-1)})
}

fn request(
    connection: montacut_protocol::Generation,
    opened: &Value,
    timeline: &Value,
    n: u64,
) -> Result<FrameRequest> {
    serde_json::from_value(json!({"type":"frame.request","frameRequestId":id()?,"sessionId":opened["sessionId"],
        "sessionGeneration":opened["sessionGeneration"],"connectionGeneration":connection,"revision":opened["revision"],
        "seekGeneration":"1","clockGeneration":"1","mediaGeneration":"0","viewId":Access::fresh_id(),"viewGeneration":"1",
        "timelineFrame":n.to_string(),"pts":{"value":n.to_string(),"rateNum":timeline["frameRateNum"],"rateDen":timeline["frameRateDen"]},
        "presentAtNs":null,"width":W,"height":H,"quality":"full","sourceMode":"original","renderMode":"still",
        "displayOptionsHash":sha256(b"default"),"transport":"f0","poolId":null,"poolGeneration":null})).map_err(|_|"request format".into())
}

// pattern-v1 is generated by the child. No media decoding or compositing yet.
fn receive(
    channel: &mut Client,
    pool: Option<&ReadPool>,
    mut req: FrameRequest,
) -> Result<(Pixels, Value)> {
    if let Some(pool) = pool {
        pool.bind(&mut req)
    }
    let mut consumer = FrameConsumer::new(req.clone());
    let start = monotonic_ns();
    let verified = if let Some(pool) = pool {
        let ready = pool
            .receive(channel, &req)
            .map_err(|e| format!("receive {e:?}"))?;
        // copy performs acquire, one packed RGBA copy, then release.
        pool.copy(channel, ready, &consumer, 0)
            .map_err(|e| format!("copy {e:?}"))?
            .map_err(|e| format!("discard {e:?}"))?
    } else {
        let (header, png) = channel
            .frame_request(&req)
            .map_err(|e| format!("PNG {e:?}"))?;
        consumer
            .inspect(&header, &png, 0)
            .map_err(|e| format!("inspect {e:?}"))?
    };
    consumer
        .submit(&verified, 0)
        .map_err(|e| format!("submit {e:?}"))?;
    let before = monotonic_ns();
    let image = buffer(verified.pixels(), W, H)?;
    let end = monotonic_ns();
    let bytes = image.as_bytes();
    if !matches_pattern(&req, bytes) {
        return Err("pattern mismatch".into());
    }
    let digest = sha256(bytes);
    let report = json!({"frame":req.timeline_frame.0,"sha256Prefix":&digest[..16],"samples":samples(bytes,W as usize,H as usize),
        "matchesPattern":true,"sharedToRgbaCopies":usize::from(pool.is_some()),"slintCopies":1,
        "requestToRgbaUs":verified.copied_ns().checked_sub(start).ok_or("clock")?/1000,
        "slintCopyUs":(end-before)/1000,"requestToBufferUs":(end-start)/1000});
    Ok((image, report))
}

fn pair(c: &mut Client, requests: [FrameRequest; 2], shared: bool) -> Result<(Pixels, [Value; 2])> {
    let mut channel = c
        .ticket()
        .and_then(|t| t.connect())
        .map_err(|e| format!("ticket {e:?}"))?;
    let pool = if shared {
        Some(
            channel
                .negotiate_pool(W, H)
                .map_err(|e| format!("pool {e:?}"))?,
        )
    } else {
        None
    };
    let [a, b] = requests;
    let (pixels, first) = receive(&mut channel, pool.as_ref(), a)?;
    let (next_pixels, second) = receive(&mut channel, pool.as_ref(), b)?;
    if pixels.as_bytes() == next_pixels.as_bytes()
        || first["sha256Prefix"] == second["sha256Prefix"]
    {
        return Err("identical frames".into());
    }
    Ok((pixels, [first, second]))
}

fn status(transport: &str, first: &Value, revision: &str, reason: Option<&str>) -> String {
    let copies = if transport == "F1" {
        "RGBA 1 + Slint 1"
    } else {
        "PNG decode + Slint 1"
    };
    let mut s = format!(
        "Engine OK · pattern-v1 (synthetic) · {transport} · #{} · rev {revision} · {W}×{H} · copies {copies} · {} µs to buffer",
        first["frame"], first["requestToBufferUs"]
    );
    if let Some(reason) = reason {
        s.push_str(&format!(" · F1 fallback ({reason})"))
    }
    s
}

fn session(engine: &EngineProcess, path: &Path, timeline: &Value, args: &Args) -> Result<Preview> {
    let mut c = engine
        .owner()
        .connect()
        .map_err(|e| format!("owner {e:?}"))?;
    let opened = c
        .request(json!({
            "type":"project.open", "requestId":id()?,
            "path":path.to_str().ok_or("project name")?
        }))
        .map_err(|e| format!("open {e:?}"))?;
    if opened["type"] != "project.opened" {
        return Err("open reply".into());
    }
    let revision = opened["revision"].as_str().ok_or("revision")?;
    // Media indices belong to the clip. The empty engine fixture only proves connectivity.
    let n = if args.media.is_some() { 45 } else { args.frame };
    let requests = [
        request(c.hello.connection_generation, &opened, timeline, n)?,
        request(c.hello.connection_generation, &opened, timeline, n + 1)?,
    ];
    let mut fallback = None;
    let (pixels, frames, transport) = if args.transport == Transport::F0 {
        let (p, f) = pair(&mut c, requests, false)?;
        (p, f, "F0")
    } else {
        match pair(&mut c, requests.clone(), true) {
            Ok((p, f)) => (p, f, "F1"),
            Err(e) if args.transport == Transport::Auto => {
                let (p, f) = pair(&mut c, requests, false)
                    .map_err(|other| format!("F1 {e} / F0 {other}"))?;
                fallback = Some(e);
                (p, f, "F0")
            }
            Err(e) => return Err(format!("F1 {e}")),
        }
    };
    let status = status(transport, &frames[0], revision, fallback.as_deref());
    let evidence = json!({"ok":true,"source":"pattern-v1","synthetic":true,"transport":transport,"fallback":fallback,
        "width":W,"height":H,"revision":revision,"distinct":true,"frames":frames});
    Ok(Preview {
        pixels,
        evidence,
        status,
    })
}

pub fn run(args: Args) -> Result<Preview> {
    if let Some(media) = &args.media {
        let mut session = AddClipSession::open(media, Source::Ui)?;
        session.submit("c", 0, session.frames, 0)?;
        let frame = session.media_frame(args.frame, args.transport == Transport::F0)?;
        session.close()?;
        return Ok(frame);
    }
    let dir = scratch()?;
    let (path, timeline) = project(&dir.0, args.project.as_deref())?;
    if args.project.is_some() {
        let document: Value = serde_json::from_slice(&fs::read(&path).map_err(|_| "project read")?)
            .map_err(|_| "project JSON")?;
        if document["mediaPipeline"] == "cpu-mp4-v1" {
            let mut session = AddClipSession::open_document(document, Source::Ui)?;
            let frame = session.media_frame(args.frame, args.transport == Transport::F0)?;
            session.close()?;
            return Ok(frame);
        }
    }
    if args.media.is_none()
        && timeline["durationFrames"]
            .as_u64()
            .is_none_or(|length| args.frame + 1 >= length)
    {
        return Err("N and N+1 must both be within timeline".into());
    }
    if args.check
        && output_dir()?
            .join("p100-frame.ppm")
            .canonicalize()
            .is_ok_and(|out| out == path)
    {
        return Err("project overlaps evidence".into());
    }
    let mut engine = EngineProcess::start_with_state(&binary()?, &dir.0, Options::default())
        .map_err(|e| format!("engine start {e:?}"))?;
    let result = session(&engine, &path, &timeline, &args);
    let shutdown = engine.shutdown().map_err(|e| format!("shutdown {e:?}"));
    let connection = match (result, shutdown) {
        (Err(reason), Err(cleanup)) => Err(format!("{reason} / {cleanup}")),
        (result, Ok(())) => result,
        (_, Err(cleanup)) => Err(cleanup),
    }?;
    Ok(connection)
}

impl Preview {
    fn ppm(&self) -> Result<Vec<u8>> {
        let (w, h) = (self.pixels.width(), self.pixels.height());
        let mut out = Vec::with_capacity((w * h * 3 + 32) as usize);
        write!(out, "P6\n{w} {h}\n255\n").map_err(|_| "PPM header")?;
        for px in self.pixels.as_bytes().chunks_exact(4) {
            out.extend_from_slice(&px[..3])
        }
        Ok(out)
    }

    pub fn save(&self, name: &str) -> Result<()> {
        let dir = output_dir()?;
        fs::create_dir_all(&dir).map_err(|_| "PPM directory")?;
        let out = self.ppm()?;
        let tmp = dir.join(format!("{}.ppm", std::process::id()));
        fs::File::create_new(&tmp)
            .and_then(|mut f| f.write_all(&out))
            .and_then(|_| fs::rename(&tmp, dir.join(name)))
            .map_err(|_| "PPM write".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn binary_fixture() -> (Scratch, PathBuf, PathBuf) {
        let dir = scratch().unwrap();
        let exe = dir.0.join("release/deps/montacut-test");
        let fallback = dir.0.join("target/release/montacut-engine");
        fs::create_dir_all(exe.parent().unwrap()).unwrap();
        fs::create_dir_all(fallback.parent().unwrap()).unwrap();
        (dir, exe, fallback)
    }

    #[test]
    fn scratch_is_allocated_in_os_temp_not_install_path() {
        // Regression: launching the bundle from an external volume stalled
        // the main thread in mkdir under the install path, so no window
        // ever appeared. Runtime scratch belongs in the OS temp area.
        if SCRATCH_ROOT.get().is_some() {
            return;
        }
        let dir = scratch().unwrap();
        let temp = env::temp_dir().canonicalize().unwrap();
        assert!(
            dir.0.starts_with(&temp),
            "scratch {} not under OS temp {}",
            dir.0.display(),
            temp.display()
        );
        assert_eq!(
            dir.0.parent().unwrap().file_name().unwrap(),
            "montacut-runtime"
        );
        fs::remove_dir_all(&dir.0).unwrap();
    }

    #[test]
    fn engine_binary_prefers_beside_then_parent_then_legacy_fallback() {
        let (dir, exe, fallback) = binary_fixture();
        let beside = exe.with_file_name("montacut-engine");
        let above = exe
            .parent()
            .unwrap()
            .parent()
            .unwrap()
            .join("montacut-engine");
        for path in [&beside, &above, &fallback] {
            fs::write(path, b"fixture only; never executed").unwrap();
        }
        assert_eq!(binary_from(&exe, &fallback).unwrap(), beside);
        fs::remove_file(&beside).unwrap();
        assert_eq!(binary_from(&exe, &fallback).unwrap(), above);
        fs::remove_file(&above).unwrap();
        assert_eq!(
            binary_from(&exe, &fallback).unwrap(),
            fallback.canonicalize().unwrap()
        );
        fs::remove_file(&fallback).unwrap();
        assert_eq!(binary_from(&exe, &fallback).unwrap_err(), "engine missing");
        fs::remove_dir_all(&dir.0).unwrap();
    }

    #[test]
    fn engine_binary_finds_packaged_sibling_without_fallback() {
        let (dir, _, fallback) = binary_fixture();
        let exe = dir.0.join("Montacut.app/Contents/MacOS/montacut");
        fs::create_dir_all(exe.parent().unwrap()).unwrap();
        let beside = exe.with_file_name("montacut-engine");
        fs::write(&beside, b"fixture only; never executed").unwrap();
        assert_eq!(binary_from(&exe, &fallback).unwrap(), beside);
        fs::remove_dir_all(&dir.0).unwrap();
    }

    #[test]
    fn engine_binary_skips_directories_and_does_not_search_more_ancestors() {
        let (dir, exe, fallback) = binary_fixture();
        fs::create_dir(exe.with_file_name("montacut-engine")).unwrap();
        fs::create_dir(
            exe.parent()
                .unwrap()
                .parent()
                .unwrap()
                .join("montacut-engine"),
        )
        .unwrap();
        // A binary another level up must not be discovered.
        fs::write(dir.0.join("montacut-engine"), b"fixture only; never executed").unwrap();
        assert_eq!(binary_from(&exe, &fallback).unwrap_err(), "engine missing");
        fs::remove_dir_all(&dir.0).unwrap();
    }

    #[test]
    fn playback_stream_boundaries() {
        assert_eq!(playback_offset_ms(181.128, 181.012, 0., true), None);
        assert_eq!(playback_offset_ms(1., 1., 0., true), None);
        assert_eq!(playback_offset_ms(1., 1.125, 0., true), Some(125.));
        assert_eq!(playback_offset_ms(1., 0.875, 0., false), Some(-125.));
        assert_eq!(playback_offset_ms(0., 0., -0.125, false), None);
        assert_eq!(playback_offset_ms(0.875, 1., 0.125, true), None);
    }

    #[test]
    fn playback_options() {
        let parse_args = |s: &str| parse(s.split_whitespace().map(str::to_owned));
        assert!(
            parse_args("--playback-check --media clip.mp4")
                .unwrap()
                .playback
        );
        for invalid in [
            "--playback-check",
            "--playback-check --media x --frame 1",
            "--media x --playback-check --engine-frame-check",
            "--playback-check --media x --project p",
            "--playback-check --media x --media y",
        ] {
            assert!(parse_args(invalid).is_err());
        }
    }

    #[test]
    fn frame_deadlines_and_losses() {
        assert_eq!(pacing(1., 0.75, 24.), (Duration::from_millis(250), false));
        assert_eq!(pacing(0., 1. / 24., 24.), (Duration::ZERO, false));
        assert_eq!(pacing(1., 1.05, 24.), (Duration::ZERO, true));
        assert_eq!(missing_rate(992, 992), 0.);
        assert_eq!(missing_rate(100, 97), 0.03);
    }

    #[test]
    fn seek_frames() {
        let pts: Vec<_> = (0..=792).map(|i| i as f64 / 24.).collect();
        assert_eq!([5., 18., 33.].map(|t| target_frame(t, &pts)), [120, 432, 792]);
        let ntsc: Vec<_> = (0..=151).map(|i| i as f64 * 1001. / 30000.).collect();
        assert_eq!(target_frame(5., &ntsc), 150);
    }

    #[test]
    fn seek_uses_local_timestamps_even_when_average_rate_drifts() {
        let pts = [0., 32.958333, 33., 33.041667, 33.125];
        assert_eq!(target_frame(33., &pts), 2);
        assert_eq!(target_frame(33.01, &pts), 2);
        assert_eq!(target_frame(33.04, &pts), 3);
        assert_eq!(target_frame(0., &pts), 0);
        assert_eq!(target_frame(34., &pts), 4);
        assert_eq!(target_frame(0.5, &[0., 1.]), 1);
    }

    #[test]
    #[ignore = "requires local clip copy and ffmpeg"]
    fn local_media_reference() {
        let preview = media_preview(Path::new("tmp/p100-media/clip.mp4"), 45, json!({})).unwrap();
        println!("{}", preview.evidence["media"]);
        assert_eq!(preview.pixels.width(), 1344);
        assert_eq!(preview.pixels.height(), 768);
        let media = &preview.evidence["media"];
        assert_eq!(media["distinct"], true);
        // Independent trim + timestamp reset + passthrough reference for this copy.
        assert_eq!(media["sha256Prefix"], "e8f2a000d8abdff7");
        assert_eq!(media["nextFrameSha256Prefix"], "cace1b93938f7221");
        assert_eq!(media["samples"]["center"], json!([102, 62, 48, 255]));
        let ppm = preview.ppm().unwrap();
        let rgb = ppm.strip_prefix(b"P6\n1344 768\n255\n").unwrap();
        assert_eq!(rgb.len(), 1344 * 768 * 3);
        println!("RGB prefix {}", prefix(rgb));
    }

    #[test]
    fn media_options_and_raw_pair() {
        let parse_args = |s: &str| parse(s.split_whitespace().map(str::to_owned));
        let args = parse_args("--media tmp/clip.mp4 --engine-frame-check").unwrap();
        assert_eq!(args.media.as_deref(), Some(Path::new("tmp/clip.mp4")));
        assert_eq!(args.frame, 45);
        assert!(parse_args("--media --frame 1").is_err());
        assert!(parse_args("--media x --project y").is_err());
        assert_eq!(fps("24000/1000"), Some(24.));
        assert_eq!(fps("0/0"), None);
        let (mut a, mut b) = ([0; 4], [0; 4]);
        let raw = [0, 1, 2, 3, 4, 5, 6, 7, 8];
        assert!(read_pair(&raw[..7], &mut a, &mut b).is_err());
        assert!(read_pair(&raw[..], &mut a, &mut b).is_err());
        read_pair(&raw[..8], &mut a, &mut b).unwrap();
        assert_eq!(prefix(&a), "054edec1d0211f62");
        assert_eq!(samples(&b, 1, 1)["center"], json!([4, 5, 6, 7]));
        assert_ne!(prefix(&a), prefix(&b));
    }
    #[test]
    fn rgba_copy_and_samples() {
        let mut source: Vec<u8> = (0..36).collect();
        let pixels = buffer(&source, 3, 3).unwrap();
        assert_eq!(pixels.as_bytes(), source);
        source[0] = 99;
        let s = samples(pixels.as_bytes(), 3, 3);
        assert_eq!(s["topLeft"], json!([0, 1, 2, 3]));
        assert_eq!(s["center"], json!([16, 17, 18, 19]));
        assert_eq!(s["bottomRight"], json!([32, 33, 34, 35]));
        assert!(buffer(&source[..35], 3, 3).is_err());
        assert_ne!(sha256(&source), sha256(pixels.as_bytes()));
    }
    #[test]
    fn options_and_status() {
        let parse_args = |s: &str| parse(s.split_whitespace().map(str::to_owned));
        let opts = parse_args("--engine-frame-check --transport f1 --frame 0").unwrap();
        assert!(opts.check);
        assert_eq!(opts.frame, 0);
        assert_eq!(opts.transport, Transport::F1);
        assert!(parse_args("--frame -1").is_err());
        assert!(parse_args("--transport bogus").is_err());
        let s = status(
            "F0",
            &json!({"frame":45,"requestToBufferUs":132}),
            "0",
            Some("pool Io"),
        );
        for part in ["F0", "#45", "rev 0", "132 µs", "pool Io", "synthetic"] {
            assert!(s.contains(part))
        }
    }
    #[test]
    fn request_matches_wire_format() {
        let opened = json!({"sessionId":Access::fresh_id(),"sessionGeneration":"2","revision":"0"});
        let timeline = json!({"frameRateNum":30,"frameRateDen":1});
        for n in [45, 46] {
            let req = request(montacut_protocol::Generation(1), &opened, &timeline, n).unwrap();
            req.validate(30, 1).unwrap();
            assert_eq!(req.timeline_frame.0, n as i64);
            assert_eq!(req.pts.value.0, n as i64);
            assert_eq!(req.session_generation.0, 2);
        }
    }

    #[test]
    fn check_rejects_last_frame_before_launch() {
        let args = parse(
            "--engine-frame-check --frame 119"
                .split_whitespace()
                .map(str::to_owned),
        )
        .unwrap();
        assert_eq!(
            run(args).err().as_deref(),
            Some("N and N+1 must both be within timeline")
        );
    }

    #[test]
    fn fixture_timeline() {
        let dir = scratch().unwrap();
        let (_, timeline) = project(&dir.0, None).unwrap();
        assert_eq!(timeline["durationFrames"], 120);
        assert_eq!(timeline["frameRateNum"], 30);
    }
}

// PCM coverage is half-open. Only a confirmed EOF can end sync sampling.
fn playback_offset_ms(t: f64, pcm: f64, offset: f64, eof: bool) -> Option<f64> {
    let audio_time = t + offset;
    if audio_time < 0. || (eof && audio_time >= pcm) {
        return None;
    }
    Some((pcm - t - offset) * 1000.)
}

fn missing_rate(expected: usize, displayed: usize) -> f64 {
    expected.saturating_sub(displayed) as f64 / expected.max(1) as f64
}

use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

// The caller validates a nonempty, strictly increasing presentation timeline.
fn target_frame(seconds: f64, pts: &[f64]) -> usize {
    let next = pts.partition_point(|&t| t < seconds);
    if next > 0 && (next == pts.len() || seconds - pts[next - 1] < pts[next] - seconds) {
        next - 1
    } else {
        next
    }
}

fn pacing(pts: f64, elapsed: f64, rate: f64) -> (Duration, bool) {
    (
        Duration::from_secs_f64((pts - elapsed).max(0.)),
        elapsed - pts > 1. / rate,
    )
}

struct Decoder(Child);
impl Drop for Decoder {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

impl Decoder {
    fn open(path: &Path, options: &[&str]) -> Result<Self> {
        Self::open_at(path, None, options)
    }
    fn open_at(path: &Path, seek_seconds: Option<f64>, options: &[&str]) -> Result<Self> {
        legacy_media_guard()?;
        let mut command = Command::new(ffmpeg());
        command.args(["-nostdin", "-v", "error", "-noautorotate"]);
        let seek = seek_seconds.map(|value| format!("{value:.9}"));
        if let Some(seek) = &seek {
            command.arg("-ss").arg(seek);
        }
        command
            .arg("-i")
            .arg(path)
            .args(options)
            .arg("pipe:1")
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map(Self)
            .map_err(|_| "decoder launch".into())
    }
    fn read(&mut self, bytes: &mut [u8]) -> Result<()> {
        self.0
            .stdout
            .as_mut()
            .unwrap()
            .read_exact(bytes)
            .map_err(|_| "incomplete decoded data".into())
    }
    fn read_pcm(&mut self, bytes: &mut [u8]) -> Result<(usize, bool)> {
        let mut filled = 0;
        while filled < bytes.len() {
            let read = self
                .0
                .stdout
                .as_mut()
                .unwrap()
                .read(&mut bytes[filled..])
                .map_err(|_| "PCM read failed")?;
            if read == 0 {
                return Ok((filled, true));
            }
            filled += read;
        }
        Ok((filled, false))
    }
    fn finish(&mut self) -> Result<()> {
        let mut extra = [0];
        if self
            .0
            .stdout
            .as_mut()
            .unwrap()
            .read(&mut extra)
            .map_err(|_| "decoder EOF")?
            != 0
            || !self.0.wait().map_err(|_| "decoder wait")?.success()
        {
            return Err("decoder count or exit".into());
        }
        Ok(())
    }
}

const VIDEO: &[&str] = &[
    "-map",
    "0:v:0",
    "-fps_mode",
    "passthrough",
    "-f",
    "rawvideo",
    "-pix_fmt",
    "rgba",
];

fn probe(path: &Path, options: &[&str]) -> Result<Value> {
    let output = Command::new(ffprobe())
        .args(["-v", "error", "-of", "json"])
        .args(options)
        .arg(path)
        .output()
        .map_err(|_| "ffprobe launch")?;
    if !output.status.success() {
        return Err("ffprobe failed".into());
    }
    serde_json::from_slice(&output.stdout).map_err(|_| "ffprobe JSON".into())
}

fn number(value: &Value) -> Result<f64> {
    value
        .as_str()
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|n| n.is_finite())
        .ok_or("invalid media time".into())
}

pub fn playback(args: Args) -> Result<Value> {
    legacy_media_guard()?;
    let path =
        std::path::absolute(args.media.ok_or("missing media")?).map_err(|_| "media location")?;
    if !path.is_file() {
        return Err("media unavailable".into());
    }
    let file = path
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or("filename")?;
    let info = probe(&path, &["-show_streams", "-show_format"])?;
    let stream = |kind: &str| {
        info["streams"]
            .as_array()
            .and_then(|a| a.iter().find(|s| s["codec_type"] == kind))
            .ok_or("missing stream")
    };
    let v = stream("video")?;
    let a = stream("audio")?;
    let dimension = |key: &str| {
        v[key]
            .as_u64()
            .and_then(|n| u32::try_from(n).ok())
            .ok_or("video size")
    };
    let (w, h) = (dimension("width")?, dimension("height")?);
    frame_bytes(w, h)?;
    let rate = fps(v["avg_frame_rate"].as_str().ok_or("rate")?).ok_or("fps")?;
    let count = v["nb_frames"]
        .as_str()
        .and_then(|s| s.parse::<usize>().ok())
        .ok_or("frame count")?;
    let duration = number(&info["format"]["duration"])?;
    let sample_rate = a["sample_rate"]
        .as_str()
        .and_then(|s| s.parse::<u32>().ok())
        .filter(|&n| n > 0)
        .ok_or("sample rate")?;
    let channels = a["channels"]
        .as_u64()
        .filter(|n| (1..=64).contains(n))
        .ok_or("channels")?;
    let codec = a["codec_name"].as_str().ok_or("audio codec")?;
    let offset = number(&v["start_time"])? - number(&a["start_time"])?;
    let times = probe(
        &path,
        &[
            "-select_streams",
            "v:0",
            "-show_entries",
            "frame=best_effort_timestamp_time",
        ],
    )?;
    let mut pts = times["frames"]
        .as_array()
        .ok_or("missing timestamps")?
        .iter()
        .map(|f| number(&f["best_effort_timestamp_time"]))
        .collect::<Result<Vec<_>>>()?;
    if pts.len() != count || count == 0 || !pts.windows(2).all(|p| p[0] < p[1]) {
        return Err("invalid frame timestamps".into());
    }
    let origin = pts[0];
    for t in &mut pts {
        *t -= origin;
    }
    if pts[count - 1] < 33. || duration <= 0. {
        return Err("media too short".into());
    }
    let status = format!(
        "{file} | {duration:.3}s | {w}x{h} | {rate:.3} fps | {count} frames | {codec} {sample_rate} Hz {channels}ch"
    );
    println!(
        "{}",
        json!({"event":"import","file":file,"duration":duration,"width":w,"height":h,"fps":rate,"frames":count,"audio":{"codec":codec,"sampleRate":sample_rate,"channels":channels},"source":"app-ffmpeg","engineMedia":false,"screenCapture":false,"speakerOutput":false})
    );
    let mut view = Preview {
        pixels: Pixels::new(w, h),
        status,
        evidence: Value::Null,
    };
    let mut canvas = crate::render::Canvas::new()?;
    let mut seek_latencies_ms = Vec::new();
    let mut hashes = std::collections::HashSet::new();
    for second in [5, 18, 33] {
        let n = target_frame(second as f64, &pts);
        if n >= count || (pts[n] - second as f64).abs() > 0.5 / rate {
            return Err("seek target mismatch".into());
        }
        let requested = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| "clock")?
            .as_millis();
        let timer = Instant::now();
        let mut options = vec!["-frames:v", "1"];
        options.extend_from_slice(VIDEO);
        let mut seek = Decoder::open_at(&path, Some(origin + pts[n]), &options)?;
        seek.read(view.pixels.make_mut_bytes())?;
        let latency = timer.elapsed().as_secs_f64() * 1000.;
        seek.finish()?;
        let timing = canvas.show(&view, pts[n], duration)?;
        seek_latencies_ms
            .push(latency + timing.slint_image_copy_ms + timing.slint_compose_display_ms);
        let png = canvas.png(Path::new(&format!("p99-seek-{second}s.png")))?;
        let bytes = view.pixels.as_bytes();
        let hash = prefix(bytes);
        hashes.insert(hash.clone());
        println!(
            "{}",
            json!({"event":"seek","requestedUnixMs":requested,"seconds":second,"frame":n,"readyMs":latency,"sha256Prefix":hash,"samples":samples(bytes,w as usize,h as usize),"window":png,"screenCapture":false})
        );
    }
    if hashes.len() != 3 {
        return Err("seek frames identical".into());
    }
    let mut video = Decoder::open(&path, VIDEO)?;
    let mut audio = Decoder::open(
        &path,
        &["-map", "0:a:0", "-f", "s16le", "-acodec", "pcm_s16le"],
    )?;
    let mut pcm = vec![0; 1024 * channels as usize * 2];
    let mut consumed = 0u64;
    let mut start = Instant::now();
    let mut paused = Duration::ZERO;
    let mut late = 0;
    let mut last_log = 0.;
    let mut displayed = 0usize;
    let mut last_frame = 0;
    let mut next_second = 1;
    let mut offsets = Vec::new();
    let mut video_only_tail = 0usize;
    let mut playing_hashes = std::collections::HashSet::new();
    let mut audio_ended = false;
    let mut decode_read_ms = Vec::with_capacity(count);
    let mut audio_read_ms = Vec::with_capacity(count);
    let mut audio_wait_ms = Vec::with_capacity(count);
    let mut presentation_wait_ms = Vec::with_capacity(count);
    let mut image_copy_ms = Vec::with_capacity(count);
    let mut compose_display_ms = Vec::with_capacity(count);
    for (n, &t) in pts.iter().enumerate() {
        let decode_started = Instant::now();
        video.read(view.pixels.make_mut_bytes())?;
        decode_read_ms.push(decode_started.elapsed().as_secs_f64() * 1000.);
        if n == 0 {
            start = Instant::now();
        }
        let elapsed = || (start.elapsed() - paused).as_secs_f64();
        // Drain PCM in small, independently wall-paced blocks up to this presentation deadline.
        let audio_started = Instant::now();
        let mut audio_read = Duration::ZERO;
        while !audio_ended && consumed as f64 / (sample_rate as f64) < t {
            let delay = consumed as f64 / sample_rate as f64 - elapsed();
            if delay > 0. {
                std::thread::sleep(Duration::from_secs_f64(delay));
            }
            let bytes = channels as usize * 2;
            let read_started = Instant::now();
            let (read, ended) = audio.read_pcm(&mut pcm[..1024 * bytes])?;
            audio_read += read_started.elapsed();
            audio_ended = ended;
            if read == 0 {
                break;
            }
            if read % bytes != 0 {
                return Err("PCM ended inside a sample frame".into());
            }
            consumed += (read / bytes) as u64;
        }
        audio_read_ms.push(audio_read.as_secs_f64() * 1000.);
        audio_wait_ms
            .push((audio_started.elapsed().saturating_sub(audio_read)).as_secs_f64() * 1000.);
        let presentation_wait = pacing(t, elapsed(), rate).0;
        std::thread::sleep(presentation_wait);
        presentation_wait_ms.push(presentation_wait.as_secs_f64() * 1000.);
        let timing = canvas.show(&view, t, duration)?;
        image_copy_ms.push(timing.slint_image_copy_ms);
        compose_display_ms.push(timing.slint_compose_display_ms);
        let pcm_time = consumed as f64 / sample_rate as f64;
        let sync_ms = playback_offset_ms(t, pcm_time, offset, audio_ended);
        if let Some(value) = sync_ms {
            offsets.push(value);
        } else if audio_ended && t + offset >= pcm_time {
            video_only_tail += 1;
        }
        displayed += 1;
        let now = elapsed();
        late += usize::from(pacing(t, now, rate).1);
        if n == 0 || n + 1 == count || t + 0.000001 >= next_second as f64 {
            let mut event = json!({"event":"play","elapsed":now,"pts":t,"frame":n,"displayed":displayed,"late":late,"fps":(n-last_frame) as f64/(now-last_log)});
            if n == 0 || n + 1 == count || next_second % 5 == 0 {
                let hash = prefix(view.pixels.as_bytes());
                playing_hashes.insert(hash.clone());
                event["sha256Prefix"] = hash.into();
                event["audioSamples"] = consumed.into();
                event["audioOffsetMs"] = sync_ms.into();
            }
            println!("{event}");
            last_log = now;
            last_frame = n;
            if n != 0 {
                next_second += 1;
            }
        }
        if t + 0.000001 >= 30. && paused.is_zero() {
            let hold = Instant::now();
            let before = prefix(view.pixels.as_bytes());
            println!(
                "{}",
                json!({"event":"pause","frame":n,"clock":t,"samples":consumed,"sha256Prefix":before})
            );
            std::thread::sleep(Duration::from_secs(2));
            if prefix(view.pixels.as_bytes()) != before {
                return Err("pause drift".into());
            }
            paused = hold.elapsed();
            println!(
                "{}",
                json!({"event":"resume","frame":n,"clock":t,"samples":consumed,"pauseSeconds":paused.as_secs_f64(),"sha256Prefix":before})
            );
        }
    }
    video.finish()?;
    // Continue pacing audio-only material after the last video presentation.
    let bytes = channels as usize * 2;
    while !audio_ended {
        let (read, ended) = audio.read_pcm(&mut pcm)?;
        if read % bytes != 0 {
            return Err("PCM ended inside a sample frame".into());
        }
        consumed += (read / bytes) as u64;
        audio_ended = ended;
        let delay = consumed as f64 / sample_rate as f64 - offset
            - (start.elapsed() - paused).as_secs_f64();
        if delay > 0. {
            std::thread::sleep(Duration::from_secs_f64(delay));
        }
    }
    let elapsed = (start.elapsed() - paused).as_secs_f64();
    audio.finish()?;
    if playing_hashes.len() < 2 || paused.is_zero() {
        return Err("insufficient playback evidence".into());
    }
    let stats = |values: &[f64]| {
        let mut sorted = values.to_vec();
        sorted.sort_by(f64::total_cmp);
        let sum = sorted.iter().sum::<f64>();
        let p95_index = ((sorted.len() as f64 * 0.95).ceil() as usize)
            .saturating_sub(1)
            .min(sorted.len().saturating_sub(1));
        json!({"samples":sorted.len(),"avg":sum / sorted.len() as f64,
            "p95":sorted[p95_index],"max":sorted.last()})
    };
    let max_abs_sync_ms = offsets.iter().map(|v| v.abs()).reduce(f64::max);
    let seek_p95_ms = {
        let mut sorted = seek_latencies_ms.clone();
        sorted.sort_by(f64::total_cmp);
        sorted[((sorted.len() as f64 * 0.95).ceil() as usize)
            .saturating_sub(1)
            .min(sorted.len().saturating_sub(1))]
    };
    Ok(
        json!({"event":"summary","ok":true,"playSeconds":elapsed,"wallSeconds":start.elapsed().as_secs_f64(),"displayed":displayed,"avgFps":displayed as f64/elapsed,"late":late,"missing":count-displayed,"missingRate":missing_rate(count,displayed),"audioOffsetMinMs":offsets.iter().copied().reduce(f64::min),"audioOffsetMaxMs":offsets.iter().copied().reduce(f64::max),"audioOffsetMaxAbsMs":max_abs_sync_ms,"pcmSamples":consumed,"audioOffsetSamples":offsets.len(),"videoOnlyTailFrames":video_only_tail,"audioEndSeconds":consumed as f64 / sample_rate as f64 - offset,"lastVideoPts":pts[count-1],"distinct":playing_hashes.len(),"decodeThreads":"FFmpeg default","speakerOutput":false,"screenCapture":false,"engineMedia":false,
            "seekFirstFrameMs":{"samples":seek_latencies_ms.len(),"p95":seek_p95_ms,"raw":seek_latencies_ms},
            "phaseMs":{"decodePipeRead":stats(&decode_read_ms),"audioPcmRead":stats(&audio_read_ms),"audioDeadlineWait":stats(&audio_wait_ms),"presentationWait":stats(&presentation_wait_ms),"slintImageCopy":stats(&image_copy_ms),"slintComposeDisplay":stats(&compose_display_ms),"mediaComposition":{"avg":0,"status":"not implemented: single-frame media path; no timeline layer composite"}},
            "measurementLimits":{"speakerClock":"unavailable; PCM is decoded and paced without speaker output","display":"Slint software offscreen render; not a live GUI presentation"}}),
    )
}

#[derive(Clone, Debug, PartialEq)]
struct Clip {
    id: usize,
    file: String,
    start: f64,
    end: f64,
    at: f64,
}

impl Clip {
    fn duration(&self) -> f64 {
        self.end - self.start
    }
    fn json(&self) -> Value {
        json!({"id":self.id,"file":self.file,"sourceIn":self.start,"sourceOut":self.end,"timelineStart":self.at})
    }
    fn valid(&self) -> bool {
        !self.file.is_empty()
            && Path::new(&self.file).file_name().and_then(|s| s.to_str()) == Some(&self.file)
            && self.start >= 0.
            && self.end.is_finite()
            && self.end > self.start
            && self.at.is_finite()
            && self.at >= 0.
    }
}

#[derive(Default, Clone, Debug, PartialEq)]
pub struct Timeline {
    video: Vec<Clip>,
    audio: Option<Clip>,
}

impl Timeline {
    fn duration(&self) -> f64 {
        self.video.iter().map(Clip::duration).sum()
    }
    fn json(&self) -> Value {
        json!({"video":self.video.iter().map(Clip::json).collect::<Vec<_>>(),"audio":self.audio.as_ref().map(Clip::json)})
    }
    fn hash(&self) -> String {
        sha256(self.json().to_string().as_bytes())[..16].to_owned()
    }
    fn validate(&self) -> Result<()> {
        let mut at = 0.;
        for (i, c) in self.video.iter().enumerate() {
            if !c.valid()
                || c.at != at
                || !(1..=self.video.len()).contains(&c.id)
                || self.video[..i].iter().any(|v| v.id == c.id)
            {
                return Err("invalid video clip".into());
            }
            at += c.duration();
        }
        if self.video.is_empty()
            || !at.is_finite()
            || self
                .audio
                .as_ref()
                .is_some_and(|a| !a.valid() || a.id != 1 || a.at + a.duration() > at)
        {
            return Err("invalid timeline".into());
        }
        Ok(())
    }
    fn project(&self) -> Value {
        json!({"version":1,"timeline":self.json(),"timelineHash":self.hash()})
    }
    fn restore(bytes: &[u8]) -> Result<Self> {
        let doc: Value = serde_json::from_slice(bytes).map_err(|_| "invalid project JSON")?;
        let data = &doc["timeline"];
        let clip = |v: &Value| -> Result<Clip> {
            Ok(Clip {
                id: usize::try_from(v["id"].as_u64().ok_or("clip id")?).map_err(|_| "clip id")?,
                file: v["file"].as_str().ok_or("filename")?.into(),
                start: v["sourceIn"].as_f64().ok_or("source in")?,
                end: v["sourceOut"].as_f64().ok_or("source out")?,
                at: v["timelineStart"].as_f64().ok_or("timeline start")?,
            })
        };
        let video = data["video"]
            .as_array()
            .ok_or("video list")?
            .iter()
            .map(clip)
            .collect::<Result<Vec<_>>>()?;
        let audio = if data["audio"].is_null() {
            None
        } else {
            Some(clip(&data["audio"])?)
        };
        let t = Self { video, audio };
        t.validate()?;
        if t.project() != doc {
            return Err("project version, schema or hash mismatch".into());
        }
        Ok(t)
    }
    pub fn bind(&self, w: &crate::MainWindow) {
        let scale = (self.duration() / 10.).ceil().max(1.);
        w.set_tick_seconds(scale as f32);
        let block = |c: &Clip| crate::Block {
            id: if c.id == 1 { "c".into() } else { format!("c{}", c.id).into() }, selected: false,
            offset: (c.at / (10. * scale)) as f32,
            span: (c.duration() / (10. * scale)) as f32,
            caption: format!("{}  {}–{}s", c.file, c.start, c.end).into(),
        };
        w.set_video_blocks(slint::ModelRc::from(
            self.video.iter().map(block).collect::<Vec<_>>().as_slice(),
        ));
        w.set_audio_blocks(slint::ModelRc::from(
            self.audio.iter().map(block).collect::<Vec<_>>().as_slice(),
        ));
        w.set_position(format!("{:.3}s", self.duration()).into());
    }
}

#[derive(Debug, Clone)]
pub enum Edit {
    AddClip(String, f64, f64),
    Split(usize, f64),
    Trim(usize, f64, f64),
    Move(usize, usize),
    PlaceAudio(String, f64, f64, f64),
}

// V1 is a ripple track. Move targets a zero-based slot after removal.
pub fn apply_command(t: &mut Timeline, command: Edit) -> Result<Value> {
    let mut next = t.clone();
    let v = &mut next.video;
    let index = |id| {
        t.video
            .iter()
            .position(|c| c.id == id)
            .ok_or("unknown clip")
    };
    let name = match command {
        Edit::AddClip(file, start, end) => {
            v.push(Clip {
                id: v.len() + 1,
                file,
                start,
                end,
                at: 0.,
            });
            "AddClip"
        }
        Edit::Split(id, at) => {
            let i = index(id)?;
            let mut right = v[i].clone();
            let cut = right.start + (at - right.at);
            if !(right.start < cut && cut < right.end) {
                return Err("split outside clip".into());
            }
            v[i].end = cut;
            right.id = v.len() + 1;
            right.start = cut;
            v.insert(i + 1, right);
            "Split"
        }
        Edit::Trim(id, start, end) => {
            let c = &mut v[index(id)?];
            if start < c.start || end > c.end {
                return Err("trim outside clip".into());
            }
            c.start = start;
            c.end = end;
            "Trim"
        }
        Edit::Move(id, slot) => {
            if slot >= v.len() {
                return Err("invalid slot".into());
            }
            let c = v.remove(index(id)?);
            v.insert(slot, c);
            "Move"
        }
        Edit::PlaceAudio(file, at, start, end) => {
            next.audio = Some(Clip {
                id: 1,
                file,
                start,
                end,
                at,
            });
            "PlaceAudio"
        }
    };
    let mut at = 0.;
    for c in v {
        c.at = at;
        at += c.duration();
    }
    next.validate()?;
    let event = json!({"command":name,"before":t.json(),"after":next.json()});
    eprintln!("{event}");
    *t = next;
    Ok(event)
}

fn filename(path: &Path) -> Result<String> {
    path.file_name()
        .and_then(|s| s.to_str())
        .map(str::to_owned)
        .ok_or_else(|| "invalid filename".into())
}

pub fn steps(media: &Path, audio: &Path) -> Result<[Edit; 5]> {
    Ok([
        Edit::AddClip(filename(media)?, 2., 14.),
        Edit::Split(1, 5.),
        Edit::Trim(2, 7., 11.),
        Edit::Move(2, 0),
        Edit::PlaceAudio(filename(audio)?, 2.5, 0., 6.),
    ])
}

pub(crate) fn options(
    args: &[String],
    allowed: &[&str],
) -> Result<std::collections::HashMap<String, PathBuf>> {
    let mut map = std::collections::HashMap::new();
    for pair in args.chunks(2) {
        if pair.len() != 2
            || !allowed.contains(&pair[0].as_str())
            || pair[1].is_empty()
            || pair[1].starts_with('-')
            || map
                .insert(pair[0].clone(), PathBuf::from(&pair[1]))
                .is_some()
        {
            return Err("invalid edit arguments".into());
        }
    }
    Ok(map)
}

pub fn window_steps(args: &[String]) -> Result<(String, [Edit; 5])> {
    let paths = options(args, &["--media", "--audio"])?;
    let media = paths.get("--media").ok_or("missing media")?;
    let audio = paths.get("--audio").ok_or("missing audio")?;
    if !media.is_file() || !audio.is_file() {
        return Err("missing input".into());
    }
    Ok((
        media.to_str().ok_or("media name")?.into(),
        steps(media, audio)?,
    ))
}

fn video_profile(info: &Value) -> Result<(u64, u64, f64)> {
    let video = info["streams"].as_array()
        .and_then(|streams| streams.iter().find(|s| s["codec_type"] == "video"))
        .ok_or("missing video stream")?;
    let width = video["width"].as_u64().filter(|&n| n > 0).ok_or("video width")?;
    let height = video["height"].as_u64().filter(|&n| n > 0).ok_or("video height")?;
    let rate = video["avg_frame_rate"].as_str().and_then(fps).ok_or("video rate")?;
    Ok((width, height, rate))
}

fn export_profile_matches(expected: (u64, u64, f64), info: &Value) -> Result<bool> {
    Ok(video_profile(info)? == expected)
}

#[test]
fn export_profile_verification_rejects_mismatched_output() {
    let source = json!({"streams":[{"codec_type":"audio"},
        {"codec_type":"video","width":1280,"height":732,"avg_frame_rate":"24/1"}]});
    let expected = video_profile(&source).unwrap();
    assert_eq!(expected, (1280, 732, 24.));
    assert!(export_profile_matches(expected, &source).unwrap());
    for (width, height, rate) in [(1344, 732, "24/1"), (1280, 768, "24/1"), (1280, 732, "30/1")] {
        let output = json!({"streams":[{"codec_type":"video","width":width,
            "height":height,"avg_frame_rate":rate}]});
        assert!(!export_profile_matches(expected, &output).unwrap());
    }
    let audio_only = json!({"streams":[{"codec_type":"audio"}]});
    assert!(export_profile_matches(expected, &audio_only).is_err());
}

fn export(t: &Timeline, media: &[&Path], audio: &Path, out: &Path) -> Result<Value> {
    legacy_media_guard()?;
    let a = t.audio.as_ref().ok_or("missing audio")?;
    let names = media
        .iter()
        .map(|path| filename(path))
        .collect::<Result<Vec<_>>>()?;
    if names.is_empty()
        || names.iter().collect::<std::collections::HashSet<_>>().len() != names.len()
        || !media.iter().all(|path| path.is_file())
        || !audio.is_file()
        || a.file != filename(audio)?
    {
        return Err("invalid export inputs".into());
    }
    let first = t.video.first().ok_or("missing video clip")?;
    let first_input = names
        .iter()
        .position(|name| name == &first.file)
        .ok_or("unresolved clip media")?;
    let expected = video_profile(&probe(media[first_input], &[
        "-show_entries", "stream=codec_type,width,height,avg_frame_rate",
    ])?)?;
    let mut graph = String::new();
    let mut inputs = String::new();
    for (i, c) in t.video.iter().enumerate() {
        let input = names
            .iter()
            .position(|name| name == &c.file)
            .ok_or("unresolved clip media")?;
        graph += &format!(
            "[{input}:v]setpts=PTS-STARTPTS,trim=start={}:end={},setpts=PTS-STARTPTS[v{i}];",
            c.start, c.end,
        );
        inputs += &format!("[v{i}]");
    }
    graph += &format!(
        "{inputs}concat=n={}:v=1:a=0[v];[{}:a]atrim=start={}:end={},asetpts=PTS-STARTPTS,aresample=48000,adelay={}S:all=1,apad,atrim=duration={}[a]",
        t.video.len(),
        media.len(),
        a.start,
        a.end,
        (a.at * 48000.).round() as u64,
        t.duration()
    );
    let mut command = Command::new(ffmpeg());
    command.args(["-nostdin", "-v", "error", "-n"]);
    for path in media {
        command.arg("-i").arg(path);
    }
    let result = command
        .arg("-i")
        .arg(audio)
        .args([
            "-filter_complex",
            &graph,
            "-map",
            "[v]",
            "-map",
            "[a]",
            "-c:v",
            "libx264",
            "-threads",
            "4",
            "-preset",
            "veryfast",
            "-crf",
            "18",
            "-c:a",
            "aac",
            "-ar",
            "48000",
            "-b:a",
            "192k",
            "-f",
            "mp4",
        ])
        .arg(out)
        .output()
        .map_err(|_| "export launch")?;
    if !result.status.success() {
        return Err("MP4 encoding failed".into());
    }
    let info = probe(
        out,
        &[
            "-show_entries",
            "format=duration:stream=codec_type,codec_name,width,height,avg_frame_rate,sample_rate,channels",
        ],
    )?;
    let duration = number(&info["format"]["duration"])?;
    let streams = &info["streams"];
    let video = &streams[0];
    let sound = &streams[1];
    if (duration - t.duration()).abs() > 0.15
        || video["codec_name"] != "h264"
        || !export_profile_matches(expected, &info)?
        || sound["codec_name"] != "aac"
        || sound["sample_rate"] != "48000"
    {
        return Err("unexpected export format".into());
    }
    Ok(json!({"file":filename(out)?,"duration":duration,"streams":streams}))
}

fn compare_frames(out: &Path, media: &Path, seconds: u64, source: u64) -> Result<Value> {
    let decode = |path: &Path, n| media_preview(path, n, Value::Null).map(|p| p.pixels);
    let x = decode(out, seconds * 24)?;
    let y = decode(media, source * 24)?;
    let (x, y) = (x.as_bytes(), y.as_bytes());
    if x.len() != y.len() || x.is_empty() {
        return Err("frame dimensions differ".into());
    }
    let mad = x
        .iter()
        .zip(y)
        .map(|(a, b)| a.abs_diff(*b) as u64)
        .sum::<u64>() as f64
        / x.len() as f64;
    Ok(
        json!({"outputSeconds":seconds,"sourceSeconds":source,"sourceFrame":source*24,"outputHash":prefix(x),"sourceHash":prefix(y),"mad":mad}),
    )
}

fn measure_audio(out: &Path, offset: f64) -> Result<Value> {
    let raw = Command::new(ffmpeg())
        .args(["-nostdin", "-v", "error", "-i"])
        .arg(out)
        .args([
            "-map", "0:a:0", "-ar", "48000", "-ac", "2", "-f", "f32le", "pipe:1",
        ])
        .output()
        .map_err(|_| "PCM launch")?;
    const BIN: usize = 4800 * 2 * 4;
    if !raw.status.success() || raw.stdout.len() < BIN * 84 {
        return Err("PCM decode failed".into());
    }
    let rms = |bytes: &[u8]| {
        let energy = bytes
            .chunks_exact(4)
            .map(|s| (f32::from_le_bytes(s.try_into().unwrap()) as f64).powi(2))
            .sum::<f64>();
        (energy / (bytes.len() / 4) as f64).sqrt()
    };
    let bins = raw.stdout.chunks_exact(BIN).map(rms).collect::<Vec<_>>();
    let threshold = 0.001;
    let measured = bins
        .iter()
        .position(|&v| v > threshold)
        .ok_or("no audio onset")? as f64
        / 10.;
    Ok(
        json!({"requested":offset,"measured":measured,"delta":measured-offset,"threshold":threshold,"binMs":100,
        "rms0to2_4":rms(&raw.stdout[..BIN*24]),"rms2_6to8_4":rms(&raw.stdout[BIN*26..BIN*84]),"rms":bins}),
    )
}

pub fn edit_check(args: &[String]) -> Result<Value> {
    let resume = args[0] == "--resume-check";
    let allowed: &[&str] = if resume {
        &["--project"]
    } else {
        &["--media", "--audio", "--project", "--export"]
    };
    let paths = options(&args[1..], allowed)?;
    let project = paths.get("--project").ok_or("missing project")?;
    let mut report = json!({"ok":true,"screenCapture":false,"speakerOutput":false,"engineMedia":false,"project":filename(project)?});
    let mut t = Timeline::default();
    if resume {
        t = Timeline::restore(&fs::read(project).map_err(|_| "project read failed")?)?;
        report["window"] =
            crate::render::Canvas::new()?.timeline(&t, Path::new("p98-resumed.png"))?;
    } else {
        let media = paths.get("--media").ok_or("missing media")?;
        let audio = paths.get("--audio").ok_or("missing audio")?;
        let out = paths.get("--export").ok_or("missing export")?;
        if project.exists() || out.exists() || project == out {
            return Err("output already exists or conflicts".into());
        }
        let mut canvas = crate::render::Canvas::new()?;
        let mut events = Vec::new();
        for command in steps(media, audio)? {
            events.push(apply_command(&mut t, command)?);
            if events.len() == 1 {
                report["before"] = t.json();
                report["beforeWindow"] = canvas.timeline(&t, Path::new("p98-before.png"))?;
            }
        }
        report["commands"] = events.into();
        report["after"] = t.json();
        report["afterWindow"] = canvas.timeline(&t, Path::new("p98-after.png"))?;
        report["export"] = export(&t, &[media], audio, out)?;
        let frames = [
            compare_frames(out, media, 1, 8)?,
            compare_frames(out, media, 6, 4)?,
        ];
        let sound = measure_audio(out, t.audio.as_ref().ok_or("missing audio")?.at)?;
        report["ok"] = json!(
            frames
                .iter()
                .all(|f| f["mad"].as_f64().is_some_and(|m| m < 10.))
                && audio_aligned(&sound)?
        );
        report["frames"] = json!(frames);
        report["audio"] = sound;
        fs::File::create_new(project)
            .and_then(|mut f| f.write_all(t.project().to_string().as_bytes()))
            .map_err(|_| "project write failed")?;
    }
    report["timelineHash"] = t.hash().into();
    report["timeline"] = t.json();
    Ok(report)
}

// An independent, two-file repetition of the P98 app path. Each stage is a
// separate process; the second stage restores the saved document before edits.
pub fn repeat_check(args: &[String]) -> Result<Value> {
    let resume = args[0] == "--repeat-resume-check";
    let allowed: &[&str] = if resume {
        &[
            "--media-a",
            "--media-b",
            "--audio",
            "--project",
            "--next-project",
            "--export",
        ]
    } else {
        &["--media-a", "--media-b", "--audio", "--project", "--export"]
    };
    let paths = options(&args[1..], allowed)?;
    let get = |key| paths.get(key).ok_or_else(|| format!("missing {key}"));
    let first = get("--media-a")?;
    let second = get("--media-b")?;
    let audio = get("--audio")?;
    let project = get("--project")?;
    let out = get("--export")?;
    let next = if resume {
        Some(get("--next-project")?)
    } else {
        None
    };
    if first == second
        || first == audio
        || second == audio
        || out.exists()
        || out == project
        || next.is_some_and(|p| p.exists() || p == project || p == out)
        || (!resume && project.exists())
        || (resume && !project.is_file())
    {
        return Err("repeat output exists or input conflicts".into());
    }
    let names = [filename(first)?, filename(second)?];
    if names[0] == names[1] {
        return Err("two distinct media filenames required".into());
    }
    let mut t = if resume {
        Timeline::restore(&fs::read(project).map_err(|_| "project read failed")?)?
    } else {
        Timeline::default()
    };
    let mut report = json!({"ok":false,"stage":if resume {"resumed-edit"} else {"first-edit"},
        "engineMedia":false,"screenCapture":false,"speakerOutput":false,
        "project":filename(project)?,"exportFile":filename(out)?});
    let mut canvas = crate::render::Canvas::new()?;
    let mut events = Vec::new();
    if resume {
        report["restoredHash"] = t.hash().into();
        report["restoredTimeline"] = t.json();
        report["restoredWindow"] = canvas.timeline(&t, Path::new("repeat-restored.png"))?;
        for command in [
            Edit::Trim(2, 2., 10.),
            Edit::Move(3, 1),
            Edit::PlaceAudio(filename(audio)?, 4., 0., 6.),
        ] {
            events.push(apply_command(&mut t, command)?);
        }
    } else {
        for command in [
            Edit::AddClip(names[0].clone(), 2., 12.),
            Edit::AddClip(names[1].clone(), 1., 11.),
            Edit::Split(1, 4.),
            Edit::Trim(3, 6., 10.),
            Edit::Move(2, 0),
            Edit::PlaceAudio(filename(audio)?, 3., 0., 6.),
        ] {
            events.push(apply_command(&mut t, command)?);
            if events.len() == 2 {
                report["importWindow"] = canvas.timeline(&t, Path::new("repeat-imported.png"))?;
            }
        }
        let media = [first, second].into_iter().map(|p| {
            let probe = probe(p, &["-show_entries", "format=duration:stream=codec_type,codec_name,width,height,avg_frame_rate,nb_frames"])?;
            Ok(json!({"file":filename(p)?,"sha256Prefix":&sha256(&fs::read(p).map_err(|_| "media read")?)[..16],
                "probe":probe}))
        }).collect::<Result<Vec<Value>>>()?;
        if media[0]["sha256Prefix"] == media[1]["sha256Prefix"] {
            return Err("media copies are identical".into());
        }
        report["imports"] = media.into();
    }
    report["commands"] = events.into();
    report["timeline"] = t.json();
    report["timelineHash"] = t.hash().into();
    report["editedWindow"] = canvas.timeline(
        &t,
        Path::new(if resume {
            "repeat-resumed-edited.png"
        } else {
            "repeat-edited.png"
        }),
    )?;
    report["export"] = export(&t, &[first, second], audio, out)?;
    let frames = if resume {
        [
            compare_frames(out, second, 1, 3)?,
            compare_frames(out, first, 9, 7)?,
        ]
    } else {
        [
            compare_frames(out, second, 1, 2)?,
            compare_frames(out, first, 11, 3)?,
        ]
    };
    let sound = measure_audio(out, t.audio.as_ref().ok_or("missing audio")?.at)?;
    report["ok"] = json!(
        frames
            .iter()
            .all(|f| f["mad"].as_f64().is_some_and(|m| m < 10.))
            && audio_aligned(&sound)?
    );
    report["frames"] = json!(frames);
    report["audio"] = sound;
    if report["ok"] != true {
        return Err("independent video or audio comparison failed".into());
    }
    let save = next.unwrap_or(project);
    fs::File::create_new(save)
        .and_then(|mut f| f.write_all(t.project().to_string().as_bytes()))
        .map_err(|_| "project write failed")?;
    report["savedProject"] = filename(save)?.into();
    Ok(report)
}

#[test]
fn audio_alignment_includes_one_measurement_bin() {
    let mut sound = json!({"requested":2.5,"measured":2.6,"rms0to2_4":0.,"rms2_6to8_4":0.05});
    assert!(audio_aligned(&sound).unwrap());
    sound["measured"] = json!(2.7);
    assert!(!audio_aligned(&sound).unwrap());
}

fn audio_aligned(sound: &Value) -> Result<bool> {
    let timestamp = |key: &str| {
        let seconds = sound[key].as_f64().ok_or("missing audio timestamp")?;
        std::time::Duration::try_from_secs_f64(seconds).map_err(|_| "invalid audio timestamp")
    };
    Ok(
        timestamp("measured")?.abs_diff(timestamp("requested")?) <= std::time::Duration::from_millis(100)
            && sound["rms0to2_4"].as_f64().ok_or("silence")? < 0.001
            && sound["rms2_6to8_4"].as_f64().ok_or("signal")? > 0.001,
    )
}

// The one command submission seam for future UI, CLI, and AI callers. The caller
// owns an authenticated, bootstrapped session and decides when to publish a view.
fn submit_addclip(
    client: &mut Client,
    replica: &mut montacut_engine_process::client::Replica,
    source: Source,
    clip_id: &str,
    media_id: &str,
    media_frames: u64,
    source_start: u64,
    source_end: u64,
    timeline_start: u64,
) -> Result<(Value, Value)> {
    if media_frames == 0 || source_start >= source_end || source_end > media_frames {
        return Err("source range exceeds confirmed media frames".into());
    }
    engine_command(
        client,
        replica,
        source,
        "clip.insert",
        json!({"clipId":clip_id,"trackId":"t","mediaId":media_id,
        "startFrame":timeline_start,"durationFrames":source_end-source_start,"sourceStart":source_start,"sourceEnd":source_end}),
    )
}
fn engine_command(
    client: &mut Client,
    replica: &mut montacut_engine_process::client::Replica,
    source: Source,
    kind: &str,
    args: Value,
) -> Result<(Value, Value)> {
    if !replica.can_submit() {
        return Err(format!(
            "pending command {:?}; resolve status before retry",
            replica.pending_command()
        ));
    }
    let command: CommandEnvelope = serde_json::from_value(json!({
        "type":"command.execute", "protocolVersion":montacut_protocol::PROTOCOL_VERSION,
        "requestId":id()?, "commandId":id()?, "clientId":client.access().client_id,
        "sessionId":client.hello.session_id, "sessionGeneration":client.hello.session_generation,
        "baseRevision":serde_json::from_slice::<Vec<Value>>(replica.bytes())
            .map_err(|_| "bootstrap rows")?[2]["revision"],
        "kind":kind, "args":args,
        "source":source
    }))
    .map_err(|_| "command envelope")?;
    command
        .validate()
        .map_err(|e| format!("command validate {e:?}"))?;
    let request = serde_json::to_value(&command).map_err(|_| "command JSON")?;
    let response = match replica.submit_command(client, request.clone()) {
        Ok(response) => response,
        Err(error) => {
            if replica.pending_command().is_none() {
                return Err(format!("command was not sent: {error:?}"));
            }
            // A transport failure is ambiguous. Reconnect and ask for this exact
            // command ID; never send a second execute with a fresh ID.
            let access = client.access();
            *client = access.connect().map_err(|e| {
                format!(
                    "command submit {error:?}; pending {command_id:?}; reconnect {e:?}",
                    command_id = command.command_id
                )
            })?;
            replica.refresh(client).map_err(|e| {
                format!(
                    "command submit {error:?}; pending {command_id:?}; bootstrap {e:?}",
                    command_id = command.command_id
                )
            })?;
            let mut status = None;
            for _ in 0..32 {
                match replica.resolve_pending(client) {
                    Ok(result) => {
                        status = Some(result);
                        break;
                    }
                    Err(montacut_engine_process::Error::Remote(
                        montacut_protocol::ErrorCode::Busy,
                    )) => {
                        replica
                            .consume(client)
                            .map_err(|e| format!("pending event {e:?}"))?;
                    }
                    Err(e) => {
                        return Err(format!(
                            "command submit {error:?}; pending {command_id:?}; status {e:?}",
                            command_id = command.command_id
                        ));
                    }
                }
            }
            return status.map(|result| (request, result)).ok_or_else(|| {
                format!(
                    "pending {:?} unresolved after event limit",
                    command.command_id
                )
            });
        }
    };
    let result: CommandResult =
        serde_json::from_value(response.clone()).map_err(|_| "command response shape")?;
    result
        .validate()
        .map_err(|e| format!("command response {e:?}"))?;
    // A committed reply is only an acknowledgement of the command. The
    // projection advances when the matching authenticated state event arrives.
    for _ in 0..32 {
        match replica.acknowledge(&response) {
            Ok(()) => return Ok((request, response)),
            Err(montacut_protocol::ErrorCode::Busy) if result.changed => {
                replica
                    .consume(client)
                    .map_err(|e| format!("command event {e:?}"))?;
            }
            Err(e) => return Err(format!("command ack {e:?}")),
        }
    }
    Err("command event sequence not received".into())
}

/// Timeline length (30 fps frames) for a probed video stream, from
/// container metadata only. Import must never decode the file: counting
/// frames with ffprobe -count_frames took ~34s on a 171s clip before
/// rejecting it for not being 30/1. Any source rate (24, 29.97, 60, VFR)
/// is accepted; the engine decoder normalizes to the 30 fps timeline by
/// timestamp, so only the duration matters here.
fn timeline_frames(stream: &Value, format_duration: Option<f64>) -> Result<u64> {
    let counted = stream["nb_frames"]
        .as_str()
        .and_then(|s| s.parse::<u64>().ok())
        .filter(|n| *n > 0);
    let sane = |key: &str| {
        stream[key]
            .as_str()
            .and_then(fps)
            .filter(|rate| (1.0..=480.0).contains(rate))
    };
    let avg_rate = sane("avg_frame_rate");
    // Exact 30/1 sources keep their counted frames bit-for-bit.
    if avg_rate == Some(30.) || sane("r_frame_rate") == Some(30.) && avg_rate.is_none() {
        if let Some(frames) = counted {
            return Ok(frames);
        }
    }
    // Counted frames over the average rate is the precise video length;
    // container durations can run past the last frame (audio tail).
    let duration = match (counted, avg_rate) {
        (Some(frames), Some(rate)) => Some(frames as f64 / rate),
        _ => number(&stream["duration"])
            .ok()
            .filter(|d| *d > 0.)
            .or_else(|| match (counted, sane("r_frame_rate")) {
                (Some(frames), Some(rate)) => Some(frames as f64 / rate),
                _ => None,
            })
            .or_else(|| format_duration.filter(|d| *d > 0.)),
    }
    .ok_or("unconfirmed source duration")?;
    let frames = (duration * 30.).round();
    if !frames.is_finite() || frames < 1. || frames > u64::MAX as f64 {
        return Err("unconfirmed source duration".into());
    }
    Ok(frames as u64)
}

fn addclip_media(path: &Path) -> Result<(String, u32, u32, u64)> {
    if !path.is_file() {
        return Err("media file unavailable".into());
    }
    let meta = probe(
        path,
        &[
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=width,height,avg_frame_rate,r_frame_rate,nb_frames,duration:format=duration",
        ],
    )?;
    let stream = meta["streams"]
        .as_array()
        .and_then(|streams| streams.first())
        .ok_or("no video stream")?;
    let frames = timeline_frames(stream, number(&meta["format"]["duration"]).ok())?;
    let width = stream["width"]
        .as_u64()
        .and_then(|n| u32::try_from(n).ok())
        .filter(|n| *n > 0)
        .ok_or("source width")?;
    let height = stream["height"]
        .as_u64()
        .and_then(|n| u32::try_from(n).ok())
        .filter(|n| *n > 0)
        .ok_or("source height")?;
    Ok((filename(path)?, width, height, frames))
}

fn addclip_rows(replica: &montacut_engine_process::client::Replica) -> Result<Vec<Value>> {
    serde_json::from_slice(replica.bytes()).map_err(|_| "engine projection".into())
}

fn addclip_document(name: &str, width: u32, height: u32, frames: u64) -> Value {
    json!({"schemaVersion":"0.2.1","projectId":"p","name":"addclip-isolated",
        "timeline":{"frameRateNum":30,"frameRateDen":1,"durationFrames":frames,"width":width,"height":height,"audioSampleRate":48000},
        "tracks":[{"id":"t","name":"Video","type":"video"}],
        "media":[{"id":"m","name":name,"type":"video","durationFrames":frames,"available":true,"generation":0}],
        "clips":[],"effects":[],"subtitles":[],"markers":[],
        "history":{"canUndo":false,"canRedo":false},"playback":{"position":0,"playing":false}})
}

pub struct AddClipSession {
    pub(crate) alignment_reference: Option<String>,
    pending_alignment: Option<(Value, std::time::Instant)>,
    _input_dir: Scratch,
    engine: EngineProcess,
    _owner: Option<Client>,
    client: std::sync::Arc<std::sync::Mutex<Client>>,
    frame_io: engine_media::frame_worker::FrameWorker,
    replica: montacut_engine_process::client::Replica,
    source: Source,
    name: String,
    frames: u64,
    document: Value,
    media_bindings: std::collections::BTreeMap<String, Value>,
    project_path: Option<PathBuf>,
    selected_media: String,
}

impl AddClipSession {
    pub fn open(media: &Path, source: Source) -> Result<Self> {
        let (name, width, height, frames) = addclip_media(media)?;
        let mut document = addclip_document(&name, width, height, frames);
        document["mediaPipeline"] = json!("cpu-mp4-v1");
        document["media"][0]["sourcePath"] = json!(media.canonicalize().map_err(|_| "media path")?);
        document["media"][0]["frameRateNum"] = json!(30);
        document["media"][0]["frameRateDen"] = json!(1);
        Self::open_document(document, source)
    }

    pub(crate) fn open_document(document: Value, source: Source) -> Result<Self> {
        Self::open_document_at(document, source, None)
    }

    fn open_document_at(document: Value, source: Source, project_path: Option<PathBuf>) -> Result<Self> {
        // An empty project (no media yet) is a first-class document: the app
        // connects to the engine before the first import. name/frames then
        // describe no asset and submit() refuses until media exists.
        let first_media = document["media"].as_array().and_then(|media| media.first());
        let name = first_media
            .and_then(|media| media["name"].as_str())
            .unwrap_or_default()
            .to_owned();
        let frames = first_media
            .and_then(|media| media["durationFrames"].as_u64())
            .unwrap_or(0);
        let selected_media = first_media
            .and_then(|media| media["id"].as_str())
            .unwrap_or_default()
            .to_owned();
        let input_dir = scratch()?;
        let input = input_dir.0.join("engine-input.json");
        fs::File::create_new(&input)
            .and_then(|mut f| f.write_all(document.to_string().as_bytes()))
            .map_err(|_| "isolated input document")?;
        let engine = EngineProcess::start_with_state(&binary()?, &input_dir.0, Options::default())
            .map_err(|e| format!("engine start {e:?}"))?;
        let mut owner = engine
            .owner()
            .connect()
            .map_err(|e| format!("owner {e:?}"))?;
        let opened = owner
            .request(json!({"type":"project.open","requestId":id()?,
            "path":project_path.as_ref().unwrap_or(&input).to_str().ok_or("input path")?}))
            .map_err(|e| format!("project open {e:?}"))?;
        if opened["type"] != "project.opened" {
            return Err("project open reply".into());
        }
        let (mut client, owner_guard) = match source {
            Source::Ui => (owner, None),
            Source::Tool | Source::Ai => {
                let role = if source == Source::Tool {
                    Role::ToolEditor
                } else {
                    Role::AgentAi
                };
                let scopes: &[Scope] = if role == Role::ToolEditor {
                    &[Scope::ProjectRead, Scope::ProjectEdit, Scope::PreviewRead]
                } else {
                    &[Scope::ProjectRead, Scope::ProjectEdit]
                };
                let access = owner
                    .grant(
                        Access::fresh_id(),
                        role,
                        scopes,
                        std::time::Duration::from_secs(300),
                    )
                    .map_err(|e| format!("role grant {e:?}"))?;
                (
                    access
                        .connect()
                        .map_err(|e| format!("role connect {e:?}"))?,
                    Some(owner),
                )
            }
            _ => return Err("unsupported AddClip role".into()),
        };
        let session_id =
            serde_json::from_value(opened["sessionId"].clone()).map_err(|_| "session ID")?;
        let generation = serde_json::from_value(opened["sessionGeneration"].clone())
            .map_err(|_| "session generation")?;
        let mut replica = montacut_engine_process::client::Replica::new(session_id, generation);
        replica
            .refresh(&mut client)
            .map_err(|e| format!("bootstrap {e:?}"))?;
        let rows = addclip_rows(&replica)?;
        // Every document asset must appear in the engine projection with its
        // confirmed duration; an empty project must project no media/clips.
        let document_media = document["media"].as_array().ok_or("media bindings")?;
        let projected_media = rows.iter().filter(|row| row["kind"] == "media").count();
        if projected_media != document_media.len()
            || document_media.iter().any(|media| {
                !rows.iter().any(|row| {
                    row["kind"] == "media"
                        && row["id"] == media["id"]
                        && row["durationFrames"] == media["durationFrames"]
                })
            })
        {
            return Err("unexpected initial engine state".into());
        }
        let client = std::sync::Arc::new(std::sync::Mutex::new(client));
        let frame_io = engine_media::frame_worker::FrameWorker::new(client.clone());
        Ok(Self {
            alignment_reference: None,
            pending_alignment: None,
            _input_dir: input_dir,
            engine,
            _owner: owner_guard,
            client,
            frame_io,
            replica,
            source,
            name,
            frames,
            media_bindings: document["media"].as_array().ok_or("media bindings")?.iter()
                .map(|m| Ok((m["id"].as_str().ok_or("media id")?.to_owned(), m.clone())))
                .collect::<Result<_>>()?,
            project_path,
            document,
            selected_media,
        })
    }

    pub fn rows(&self) -> Result<Vec<Value>> {
        addclip_rows(&self.replica)
    }

    pub fn submit(
        &mut self,
        clip_id: &str,
        source_start: u64,
        source_end: u64,
        timeline_start: u64,
    ) -> Result<(Value, Value)> {
        submit_addclip(
            &mut *self.client.lock().map_err(|_| "control lock")?,
            &mut self.replica,
            self.source,
            clip_id,
            &self.selected_media,
            self.frames,
            source_start,
            source_end,
            timeline_start,
        )
    }

    pub fn refresh(&mut self) -> Result<Vec<Value>> {
        self.replica
            .refresh(&mut *self.client.lock().map_err(|_| "control lock")?)
            .map_err(|e| format!("bootstrap {e:?}"))?;
        self.rows()
    }

    pub fn role(&self) -> Role {
        self.client.lock().unwrap().hello.role
    }

    pub fn mark_pending_for_status_check(&mut self, command_id: UuidV7) -> Result<()> {
        self.replica
            .begin_command(command_id)
            .map_err(|e| format!("pending begin {e:?}"))
    }

    pub fn resolve_pending(&mut self) -> Result<Value> {
        self.replica
            .resolve_pending(&mut *self.client.lock().map_err(|_| "control lock")?)
            .map_err(|e| format!("pending status {e:?}"))
    }

    pub fn timeline(&self) -> Result<Timeline> {
        let timeline = self.media_projection(&self.rows()?)?;
        // Engine media rendering supports gaps, overlaps, sparse IDs and an empty track.
        // The legacy concat/export fixture keeps its separate contiguous validator.
        if timeline.video.iter().any(|c| !c.valid())
            || timeline.audio.as_ref().is_some_and(|c| !c.valid()) {
            return Err("invalid engine timeline".into());
        }
        Ok(timeline)
    }

    // Engine edits can leave gaps or overlaps that the contiguous preview model rejects.
    pub(crate) fn media_projection(&self, rows: &[Value]) -> Result<Timeline> {
        let mut t = projected_video_timeline(rows)?;
        if let Some(c) = rows.iter().find(|r| r["kind"] == "clips"
            && engine_media::reference(r, "tracks") == Some("a")) {
            let time = |k: &str| c[k].as_u64().map(|n| n as f64 / 30.).ok_or("audio time");
            let media = engine_media::reference(c, "media").ok_or("audio media")?;
            t.audio = Some(Clip {
                id: 1,
                file: self.media_bindings.get(media).ok_or("audio binding")?["name"]
                    .as_str().ok_or("audio name")?.into(),
                at: time("startFrame")?, start: time("sourceStart")?, end: time("sourceEnd")?,
            });
        }
        Ok(t)
    }

    pub fn close(mut self) -> Result<()> {
        self.engine
            .shutdown()
            .map_err(|e| format!("engine shutdown {e:?}"))?;
        if let Some(log) = self.engine.stderr() {
            for line in log.split(|b| *b == b'\n') {
                if let Ok(event) = serde_json::from_slice::<Value>(line) {
                    eprintln!("{event}");
                }
            }
        }
        Ok(())
    }
}

fn projected_video_timeline(rows: &[Value]) -> Result<Timeline> {
    let mut video = rows
        .iter()
        .filter(|row| {
            row["kind"] == "clips"
                && row["refs"].as_array().is_some_and(|refs| {
                    refs.iter().any(|link| {
                        link["kind"] == "tracks"
                            && rows.iter().any(|track| {
                                track["kind"] == "tracks"
                                    && track["type"] == "video"
                                    && track["id"] == link["id"]
                            })
                    })
                })
        })
        .cloned()
        .collect::<Vec<_>>();
    video.sort_by_key(|row| row["startFrame"].as_u64().unwrap_or(u64::MAX));
    let video = video
        .iter()
        .enumerate()
        .map(|(i, row)| -> Result<Clip> {
            let frame = |key: &str| row[key].as_u64().ok_or("clip frame");
            Ok(Clip {
                id: row["id"]
                    .as_str()
                    .and_then(|s| {
                        if s == "c" {
                            Some(1)
                        } else {
                            s.strip_prefix("c").and_then(|s| s.parse().ok())
                        }
                    })
                    .unwrap_or(i + 1),
                file: row["refs"]
                    .as_array()
                    .and_then(|refs| refs.iter().find(|link| link["kind"] == "media"))
                    .and_then(|link| {
                        rows.iter()
                            .find(|media| media["kind"] == "media" && media["id"] == link["id"])
                    })
                    .and_then(|media| media["name"].as_str())
                    .ok_or("clip media name")?
                    .into(),
                start: frame("sourceStart")? as f64 / 30.,
                end: frame("sourceEnd")? as f64 / 30.,
                at: frame("startFrame")? as f64 / 30.,
            })
        })
        .collect::<Result<Vec<_>>>()?;
    let timeline = Timeline { video, audio: None };
    Ok(timeline)
}

pub fn addclip_check(args: &[String]) -> Result<Value> {
    let paths = options(args, &["--media", "--project", "--source-end"])?;
    let media = paths.get("--media").ok_or("missing media")?;
    let output = paths.get("--project").ok_or("missing project output")?;
    let parent = output
        .parent()
        .ok_or("output parent")?
        .canonicalize()
        .map_err(|_| "output parent")?;
    let tmp = output_dir()?.canonicalize().map_err(|_| "tmp")?;
    if !parent.starts_with(&tmp)
        || output.exists()
        || output.file_name().and_then(|s| s.to_str()) != Some("report.json")
    {
        return Err("output must be new report.json under isolated tmp".into());
    }
    let source_end = match paths.get("--source-end") {
        Some(p) => p
            .to_str()
            .ok_or("source end")?
            .parse::<u64>()
            .map_err(|_| "source end")?,
        None => 420,
    };
    let (name, width, height, frames) = addclip_media(media)?;
    let source_start = 60;
    if source_start >= source_end || source_end > frames {
        return Err("source range exceeds confirmed media frames".into());
    }
    let input = parent.join("engine-input.json");
    let doc = addclip_document(&name, width, height, frames);
    fs::File::create_new(&input)
        .and_then(|mut f| f.write_all(doc.to_string().as_bytes()))
        .map_err(|_| "isolated input document")?;
    let dir = scratch()?;
    let mut engine = EngineProcess::start_with_state(&binary()?, &dir.0, Options::default())
        .map_err(|e| format!("engine start {e:?}"))?;
    let run = (|| -> Result<Value> {
        let mut client = engine
            .owner()
            .connect()
            .map_err(|e| format!("owner {e:?}"))?;
        let opened = client
            .request(json!({"type":"project.open","requestId":id()?,
            "path":input.to_str().ok_or("input name")?}))
            .map_err(|e| format!("project open {e:?}"))?;
        if opened["type"] != "project.opened" {
            return Err("project open reply".into());
        }
        let session_id =
            serde_json::from_value(opened["sessionId"].clone()).map_err(|_| "session ID")?;
        let generation = serde_json::from_value(opened["sessionGeneration"].clone())
            .map_err(|_| "session generation")?;
        let mut replica = montacut_engine_process::client::Replica::new(session_id, generation);
        replica
            .refresh(&mut client)
            .map_err(|e| format!("bootstrap before {e:?}"))?;
        let before = addclip_rows(&replica)?;
        if before.iter().any(|row| row["kind"] == "clips")
            || !before.iter().any(|row| {
                row["kind"] == "media" && row["id"] == "m" && row["durationFrames"] == frames
            })
        {
            return Err("unexpected initial engine state".into());
        }
        let (request, response) = submit_addclip(
            &mut client,
            &mut replica,
            Source::Ui,
            "c",
            "m",
            frames,
            source_start,
            source_end,
            0,
        )?;
        if response["outcome"] != "Committed" || response["changed"] != true {
            return Err("clip.insert was not committed".into());
        }
        replica
            .refresh(&mut client)
            .map_err(|e| format!("bootstrap after {e:?}"))?;
        let after = addclip_rows(&replica)?;
        if after[2]["revision"] != response["newRevision"]
            || after[2]["sequence"] != response["sequence"]
            || before[2]["revision"] == after[2]["revision"]
        {
            return Err("engine state did not advance with committed response".into());
        }
        let clip = after
            .iter()
            .find(|row| row["kind"] == "clips" && row["id"] == "c")
            .ok_or("inserted clip absent from engine projection")?;
        if clip["sourceStart"] != source_start
            || clip["sourceEnd"] != source_end
            || clip["durationFrames"] != source_end - source_start
            || clip["refs"] != json!([{"kind":"tracks","id":"t"},{"kind":"media","id":"m"}])
        {
            return Err("engine clip mismatch".into());
        }
        let (rejected_request, rejected_response) = submit_addclip(
            &mut client,
            &mut replica,
            Source::Ui,
            "c",
            "m",
            frames,
            source_start,
            source_end,
            0,
        )?;
        if rejected_response["outcome"] != "Rejected" || rejected_response["changed"] != false {
            return Err("duplicate insertion was not rejected".into());
        }
        replica
            .refresh(&mut client)
            .map_err(|e| format!("bootstrap after failure {e:?}"))?;
        let after_failure = addclip_rows(&replica)?;
        let clips = |rows: &[Value]| {
            rows.iter()
                .filter(|row| row["kind"] == "clips")
                .cloned()
                .collect::<Vec<_>>()
        };
        if after[2]["revision"] != after_failure[2]["revision"]
            || after[2]["sequence"] != after_failure[2]["sequence"]
            || rejected_response["currentRevision"] != after[2]["revision"]
            || after[3..] != after_failure[3..]
        {
            return Err("engine changed after rejected insert".into());
        }
        Ok(
            json!({"ok":true,"engineMedia":false,"screenCapture":false,"speakerOutput":false,
            "media":{"file":name,"width":width,"height":height,"frameRate":"30/1","durationFrames":frames},
            "inputDocument":"engine-input.json","projectOutput":"report.json",
            "before":{"revision":before[2]["revision"],"clips":clips(&before),"media":before.iter().filter(|r|r["kind"]=="media").collect::<Vec<_>>()},
            "request":request,"response":response,
            "after":{"revision":after[2]["revision"],"clips":clips(&after)},
            "rejectedRequest":rejected_request,"rejectedResponse":rejected_response,
            "afterFailure":{"revision":after_failure[2]["revision"],"clips":clips(&after_failure)},
            "failureUnchanged":true}),
        )
    })();
    let shutdown = engine
        .shutdown()
        .map_err(|e| format!("engine shutdown {e:?}"));
    let report = run?;
    shutdown?;
    fs::File::create_new(output)
        .and_then(|mut f| f.write_all(report.to_string().as_bytes()))
        .map_err(|_| "report write")?;
    Ok(report)
}

#[cfg(test)]
mod edit_tests {
    use super::*;

    #[test]
    fn ripple_and_project_round_trip() {
        let mut t = Timeline::default();
        let commands = steps(Path::new("video.mp4"), Path::new("audio.wav")).unwrap();
        for (i, cmd) in commands.into_iter().enumerate() {
            apply_command(&mut t, cmd).unwrap();
            match i {
                0 => assert_eq!(t.duration(), 12.),
                1 => assert_eq!(
                    (
                        t.video[0].end,
                        t.video[1].start,
                        t.video[1].at,
                        t.video[1].end
                    ),
                    (7., 7., 5., 14.)
                ),
                2 => assert_eq!((t.video[1].end, t.duration()), (11., 9.)),
                3 => assert_eq!(
                    t.video
                        .iter()
                        .map(|c| (c.id, c.start, c.end, c.at))
                        .collect::<Vec<_>>(),
                    [(2, 7., 11., 0.), (1, 2., 7., 4.)]
                ),
                _ => {
                    let a = t.audio.as_ref().unwrap();
                    assert_eq!((a.at, a.start, a.end), (2.5, 0., 6.))
                }
            }
        }
        let mut doc = t.project();
        let restored = Timeline::restore(doc.to_string().as_bytes()).unwrap();
        assert_eq!(restored.hash(), t.hash());
        assert_eq!(restored, t);
        doc["timeline"]["audio"]["timelineStart"] = json!(1.);
        assert!(Timeline::restore(doc.to_string().as_bytes()).is_err());
        assert!(Timeline::restore(b"{").is_err());
    }

    #[test]
    fn timeline_frames_accepts_any_source_rate_from_metadata() {
        // The reported wedding file: 24/1 HEVC, 4098 frames, 170.75s.
        let stream = json!({"avg_frame_rate":"24/1","r_frame_rate":"24/1",
            "nb_frames":"4098","duration":"170.750000"});
        assert_eq!(timeline_frames(&stream, Some(170.75)).unwrap(), 5123);
        // 29.97 and 60 fps convert by duration, not by counted frames.
        let stream = json!({"avg_frame_rate":"30000/1001","r_frame_rate":"30000/1001",
            "nb_frames":"300","duration":"10.010000"});
        assert_eq!(timeline_frames(&stream, None).unwrap(), 300);
        let stream = json!({"avg_frame_rate":"60/1","r_frame_rate":"60/1",
            "nb_frames":"120","duration":"2.000000"});
        assert_eq!(timeline_frames(&stream, None).unwrap(), 60);
        // Exact 30/1 keeps counted frames even if container duration drifts.
        let stream = json!({"avg_frame_rate":"30/1","r_frame_rate":"30/1",
            "nb_frames":"90","duration":"3.040000"});
        assert_eq!(timeline_frames(&stream, Some(3.04)).unwrap(), 90);
        // No nb_frames (e.g. Matroska): stream/format duration is enough.
        let stream = json!({"avg_frame_rate":"25/1","r_frame_rate":"25/1"});
        assert_eq!(timeline_frames(&stream, Some(4.0)).unwrap(), 120);
        // Nothing usable is still refused.
        let stream = json!({"avg_frame_rate":"0/0","r_frame_rate":"0/0"});
        assert!(timeline_frames(&stream, None).is_err());
    }

    #[test]
    fn invalid_edits_are_atomic() {
        let mut t = Timeline::default();
        apply_command(&mut t, Edit::AddClip("a.mp4".into(), 2., 14.)).unwrap();
        let original = t.clone();
        for cmd in [
            Edit::Split(1, 0.),
            Edit::Split(1, 12.),
            Edit::Split(1, 13.),
            Edit::Split(2, 1.),
            Edit::Trim(1, 5., 4.),
            Edit::Trim(1, 1., 9.),
            Edit::Move(1, 1),
            Edit::PlaceAudio("a.wav".into(), 7., 0., 6.),
        ] {
            assert!(apply_command(&mut t, cmd).is_err());
            assert_eq!(t, original);
        }
    }
}

static LEGACY_MEDIA_CALLS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

fn legacy_media_guard() -> Result<()> {
    LEGACY_MEDIA_CALLS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    if env::var_os("MONTACUT_BLOCK_APP_MEDIA").is_some() {
        eprintln!("{}", json!({"event":"blocked.app.media","fallbackCount":0}));
        return Err("app temporary media path disabled".into());
    }
    Ok(())
}

#[path = "r109_p003.rs"]
pub mod r109_p003;
