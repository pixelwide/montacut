//! CPU original-media compositor. Paths stay in the engine document, never the projection.
use montacut_protocol::*;
use serde_json::{Value, json};
use std::{
    io::Read,
    process::{Command, Stdio},
    time::{Duration, Instant},
};

pub(crate) const GRAPH: &str = "cpu-mp4-v1";
pub(crate) fn enabled(doc: &Value) -> bool {
    doc["mediaPipeline"] == GRAPH
}

struct Stream {
    child: std::process::Child,
    path: std::path::PathBuf,
    next: u64,
    size: (u32, u32),
    last_tick: u64,
    /// Ticks that have decoded from this stream. A stream reused by a
    /// newer tick stays protected while any owner tick is compositing.
    owners: Vec<u64>,
}

impl Drop for Stream {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// Decoder pool, least-recently-used first.
///
/// One timeline frame can decode several overlapping clips, and preview
/// (960x540) and export (1920x1080) interleave sizes. A single cached
/// stream made every overlapping layer kill and respawn ffmpeg with a
/// fresh seek on every frame (measured 120 spawns for 120 calls,
/// 220-400 ms per FHD timeline frame vs 3.4 ms single-layer). The pool
/// keeps one sequential stream per active (path, size, next-frame)
/// position instead, so overlapping layers each advance their own
/// decoder, however many layers the frame has.
///
/// Retention follows the working set, not a fixed count: a parked FHD
/// ffmpeg measures ~170 MB RSS, so idle streams are expensive, while
/// evicting an active layer reintroduces the respawn thrash. Streams
/// used in the current or previous render tick for their frame size
/// stay (preview and export alternate sizes); older ones are evicted
/// on insert. MAX_DECODER_STREAMS caps idle parked streams
/// once no tick is compositing; an active working set larger than the
/// cap is retained whole during its frame rather than thrashing.
const MAX_DECODER_STREAMS: usize = 64;

#[derive(Default)]
struct Pool {
    streams: Vec<Stream>,
    /// Render ticks currently compositing. Their streams are never
    /// evicted as stale, however ticks interleave across renders.
    active: Vec<u64>,
    /// Set by stop_pool; when the last active tick ends, its retained
    /// streams are cleared instead of staying parked after shutdown.
    stopping: bool,
    /// Last two render ticks seen per frame size. Preview and export
    /// alternate sizes, so retention is judged per size: a preview
    /// stream is stale only once preview itself has moved two ticks
    /// past it, however many export ticks interleaved.
    recent: Vec<((u32, u32), u64)>,
}
type StreamCache = std::sync::Mutex<Pool>;

static STREAMS: StreamCache = std::sync::Mutex::new(Pool { streams: Vec::new(), active: Vec::new(), stopping: false, recent: Vec::new() });
static RENDER_TICK: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

pub(crate) fn stop_decoder() {
    stop_pool(&STREAMS);
}

/// Shutdown cleanup. Streams belonging to a tick still compositing are
/// retained, so a stop racing an in-progress render cannot kill its
/// decoders between layers; they drop with the process or a later stop.
fn stop_pool(cache: &StreamCache) {
    let mut pool = cache.lock().unwrap_or_else(|error| error.into_inner());
    pool.stopping = true;
    let active = pool.active.clone();
    pool.streams.retain(|parked| {
        parked
            .owners
            .iter()
            .any(|owner| active.contains(owner))
    });
}

fn begin_tick(cache: &StreamCache, tick: u64) {
    // Recover a poisoned lock like stop_pool: the registry must stay
    // accurate, and sequential() refuses to decode on poison anyway.
    let mut pool = cache.lock().unwrap_or_else(|error| error.into_inner());
    pool.active.push(tick);
}

fn end_tick(cache: &StreamCache, tick: u64) {
    let mut pool = cache.lock().unwrap_or_else(|error| error.into_inner());
    if let Some(index) = pool.active.iter().position(|active| *active == tick) {
        pool.active.remove(index);
    }
    if pool.stopping && pool.active.is_empty() {
        pool.streams.clear();
        pool.stopping = false;
    } else if pool.active.is_empty() {
        // Idle retention is exactly the last working set, capped:
        // anything older than the latest tick is dropped now, and
        // parked streams beyond the cap evict least-recently-used.
        let recent = pool.recent.clone();
        pool.streams
            .retain(|parked| recent.contains(&(parked.size, parked.last_tick)));
        while pool.streams.len() > MAX_DECODER_STREAMS {
            pool.streams.remove(0);
        }
    }
}

/// Marks a render tick active for its whole compositing pass, so a
/// concurrent render with a newer tick cannot evict its streams.
struct TickGuard(u64);

impl Drop for TickGuard {
    fn drop(&mut self) {
        end_tick(&STREAMS, self.0);
    }
}

fn sequential(
    cache: &StreamCache,
    path: &std::path::Path,
    source: u64,
    width: u32,
    height: u32,
    bytes: usize,
    tick: u64,
) -> Check<(u32, Vec<u8>)> {
    use ErrorCode::*;
    let mut guard = cache.lock().map_err(|_| InternalError)?;
    let Pool { streams: pool, active, stopping: _, recent } = &mut *guard;
    if !recent.contains(&((width, height), tick)) {
        recent.push(((width, height), tick));
        while recent.iter().filter(|(size, _)| *size == (width, height)).count() > 2 {
            let oldest = recent
                .iter()
                .position(|(size, _)| *size == (width, height))
                .unwrap();
            recent.remove(oldest);
        }
        // Bound tracked sizes too: abandoned sizes drop out of recent,
        // which makes their parked streams stale and evictable.
        loop {
            let mut sizes: Vec<(u32, u32)> = Vec::new();
            for (size, _) in recent.iter() {
                if !sizes.contains(size) {
                    sizes.push(*size);
                }
            }
            if sizes.len() <= 4 {
                break;
            }
            let abandoned = sizes[0];
            recent.retain(|(size, _)| *size != abandoned);
        }
    }
    let recent = recent.clone();
    let active = active.clone();
    // Exact-position reuse only: a stream is sequential, so it can serve
    // just the frame it is parked on. Other parked positions (other
    // overlapping layers, the other render size) stay in the pool.
    let parked = pool.iter().position(|current| {
        current.path == path && current.next == source && current.size == (width, height)
    });
    let mut stream = match parked {
        Some(index) => pool.remove(index),
        None => {
            let at = format!("{:.9}", source as f64 / 30.);
            // fps=30 converts any source rate (24, 29.97, 60, VFR) to the
            // 30 fps timeline by timestamp, so sequential output frames
            // stay 1:1 with timeline frames after a time seek.
            let filter = format!(
                "fps=30,scale={}:{}:force_original_aspect_ratio=decrease,format=rgba,pad={}:{}:(ow-iw)/2:(oh-ih)/2:color=black@0,setsar=1",
                width, height, width, height
            );
            let child = Command::new(ffmpeg())
                .args([
                    "-nostdin",
                    "-v",
                    "error",
                    "-threads",
                    "1",
                    "-noautorotate",
                    "-ss",
                    &at,
                    "-i",
                ])
                .arg(path)
                .args([
                    "-map", "0:v:0", "-an", "-vf", &filter, "-threads", "1", "-pix_fmt", "rgba",
                    "-f", "rawvideo", "pipe:1",
                ])
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|_| CapabilityUnavailable)?;

            Stream {
                child,
                path: path.into(),
                next: source,
                size: (width, height),
                last_tick: tick,
                owners: vec![tick],
            }
        }
    };
    let stdout = stream.child.stdout.as_mut().ok_or(InternalError)?;
    use std::os::fd::AsRawFd;
    let fd = stdout.as_raw_fd();
    let mut data = vec![0; bytes];
    let mut filled = 0;
    let start = Instant::now();
    while filled < bytes {
        let mut descriptor = libc::pollfd {
            fd,
            events: libc::POLLIN,
            revents: 0,
        };
        let remaining = Duration::from_secs(5).saturating_sub(start.elapsed());
        // The child pipe has one reader and remains owned throughout poll.
        if remaining.is_zero()
            || unsafe { libc::poll(&mut descriptor, 1, remaining.as_millis() as i32) } <= 0
        {
            return Err(Timeout);
        }
        let count = stdout
            .read(&mut data[filled..])
            .map_err(|_| InternalError)?;
        if count == 0 {
            return Err(InternalError);
        }
        filled += count;
    }
    stream.next = source + 1;
    stream.last_tick = tick;
    if !stream.owners.contains(&tick) {
        stream.owners.push(tick);
    }
    let pid = stream.child.id();
    // Most-recently-used goes last. Evict streams idle since before the
    // previous render tick (stale seek positions, ended clips), then
    // enforce the safety bound. Dropping a stream kills its ffmpeg.
    pool.push(stream);
    for parked in pool.iter_mut() {
        parked.owners.retain(|owner| active.contains(owner) || *owner == tick);
    }
    while let Some(stale) = pool.iter().position(|parked| {
        !recent.contains(&(parked.size, parked.last_tick))
            && !parked.owners.iter().any(|owner| active.contains(owner))
    }) {
        pool.remove(stale);
    }
    Ok((pid, data))
}

pub(crate) fn render(doc: &Value, r: &FrameRequest) -> Check<Vec<u8>> {
    use ErrorCode::*;
    if r.branch_id.is_some() || r.source_mode != SourceMode::Original {
        return Err(ErrorCode::CapabilityUnavailable);
    }
    compose(doc, r.revision, u64::try_from(r.timeline_frame.0).map_err(|_| InvalidTime)?, r.width, r.height)
}

pub(crate) fn supported(doc: &Value) -> Check {
    if !enabled(doc)
        || doc["effects"].as_array().is_none_or(|v| !v.is_empty())
        || doc["subtitles"].as_array().is_none_or(|v| !v.is_empty())
    {
        return Err(ErrorCode::CapabilityUnavailable);
    }
    Ok(())
}

pub(crate) fn compose(doc: &Value, revision: Revision, n: u64, width: u32, height: u32) -> Check<Vec<u8>> {
    use ErrorCode::*;
    supported(doc)?;
    let bytes = (width as usize)
        .checked_mul(height as usize)
        .and_then(|v| v.checked_mul(4))
        .ok_or(InvalidArgument)?;
    layout(width, height)?;
    let mut composed = vec![0; bytes];
    for p in composed.chunks_exact_mut(4) {
        p[3] = 255;
    }
    let tick = RENDER_TICK.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
    begin_tick(&STREAMS, tick);
    let _tick_guard = TickGuard(tick);
    let media = doc["media"].as_array().ok_or(InvalidArgument)?;
    let mut tracks: Vec<_> = doc["tracks"]
        .as_array()
        .ok_or(InvalidArgument)?
        .iter()
        .enumerate()
        .collect();
    tracks.sort_by_key(|(i, t)| t["order"].as_u64().unwrap_or(*i as u64));
    let solo = tracks.iter().any(|(_, t)| t["solo"] == true);
    let evidence = std::env::var_os("MONTACUT_FRAME_EVIDENCE").is_some();
    let mut decoded = 0;
    for (_, track) in tracks {
        if track["type"] != "video"
            || track["mute"] == true
            || track["output"] == false
            || solo && track["solo"] != true
        {
            continue;
        }
        for clip in doc["clips"].as_array().ok_or(InvalidArgument)? {
            if clip["trackId"] != track["id"] {
                continue;
            }
            let start = clip["startFrame"].as_u64().ok_or(InvalidTime)?;
            let length = clip["durationFrames"].as_u64().ok_or(InvalidTime)?;
            let origin=clip_start_samples(start,clip["startOffsetSamples"].as_i64().unwrap_or(0))?;
            let relative=i128::from(n)*1600-i128::from(origin);
            if relative<0 || relative>=i128::from(length)*1600 {continue;}
            let relative_frame=u64::try_from(relative/1600).map_err(|_|InvalidTime)?;
            let m = media
                .iter()
                .find(|m| m["id"] == clip["mediaId"])
                .ok_or(EntityNotFound)?;
            let lo = clip["sourceStart"].as_u64().unwrap_or(0);
            let hi = clip["sourceEnd"].as_u64().ok_or(InvalidTime)?;
            let source = lo.checked_add(relative_frame).ok_or(InvalidTime)?;
            if hi.checked_sub(lo) != Some(length)
                || hi > m["durationFrames"].as_u64().ok_or(InvalidTime)?
                || source >= hi
                || m["available"] != true
            {
                return Err(InvalidTime);
            }
            // Media rows are timeline-normalized: frameRate 30/1 is the
            // timeline rate, whatever the source file rate was.
            if m["frameRateNum"] != 30
                || m["frameRateDen"] != 1
                || doc["timeline"]["frameRateNum"] != 30
                || doc["timeline"]["frameRateDen"] != 1
            {
                return Err(CapabilityUnavailable);
            }
            let path = std::path::Path::new(m["sourcePath"].as_str().ok_or(EntityNotFound)?);
            if !path.is_absolute() || !path.is_file() {
                return Err(EntityNotFound);
            }
            let begin = Instant::now();
            let (decoder_pid, data) = sequential(&STREAMS, path, source, width, height, bytes, tick)?;
            over(&mut composed, &data);
            decoded += 1;
            if evidence {
                eprintln!(
                    "{}",
                    json!({"event":"engine.media.decode","pid":std::process::id(),"decoder":"ffmpeg-cpu-original","decoderPid":decoder_pid,"clipId":clip["id"],"mediaId":m["id"],"sourceFrame":source,"timelineFrame":n,"revision":revision,"bytes":bytes,"decodeMs":begin.elapsed().as_secs_f64()*1000.})
                );
            }
        }
    }
    if evidence {
        eprintln!(
            "{}",
            json!({"event":"engine.media.compose","pid":std::process::id(),"graph":GRAPH,"revision":revision,"timelineFrame":n,"layers":decoded,"sha256":sha256(&composed),"fallbackCount":0})
        );
    }
    Ok(composed)
}

pub(crate) fn validate_document(doc: &Value) -> Check {
    use ErrorCode::*;
    if doc.get("mediaPipeline").is_none() {
        return Ok(());
    }
    if !enabled(doc)
        || doc["timeline"]["frameRateNum"] != 30
        || doc["timeline"]["frameRateDen"] != 1
    {
        return Err(CapabilityUnavailable);
    }
    for m in doc["media"].as_array().ok_or(InvalidArgument)? {
        let path = std::path::Path::new(m["sourcePath"].as_str().ok_or(InvalidArgument)?);
        if !path.is_absolute()
            || m["frameRateNum"] != 30
            || m["frameRateDen"] != 1
            || m["durationFrames"].as_u64().is_none_or(|n| n == 0)
        {
            return Err(InvalidArgument);
        }
    }
    for c in doc["clips"].as_array().ok_or(InvalidArgument)? {
        let m = doc["media"]
            .as_array()
            .unwrap()
            .iter()
            .find(|m| m["id"] == c["mediaId"])
            .ok_or(EntityNotFound)?;
        let lo = c["sourceStart"].as_u64().ok_or(InvalidTime)?;
        let hi = c["sourceEnd"].as_u64().ok_or(InvalidTime)?;
        if hi.checked_sub(lo) != c["durationFrames"].as_u64()
            || hi > m["durationFrames"].as_u64().unwrap()
        {
            return Err(InvalidTime);
        }
    }
    Ok(())
}

pub(crate) fn ffmpeg() -> std::path::PathBuf {
    use std::{env, path::PathBuf};
    env::var_os("MONTACUT_FFMPEG")
        .or_else(|| env::var_os("FFMPEG_BIN"))
        .map(PathBuf::from)
        .or_else(|| env::current_exe().ok().map(|p| p.with_file_name("ffmpeg")).filter(|p| p.is_file()))
        .or_else(|| Some(PathBuf::from("/opt/homebrew/bin/ffmpeg")).filter(|p| p.is_file()))
        .unwrap_or_else(|| "ffmpeg".into())
}

// Straight RGBA. Keep the alpha numerator unrounded until the final division.
fn over(dst: &mut [u8], src: &[u8]) {
    assert_eq!(dst.len(),src.len());
    for (d,s) in dst.chunks_exact_mut(4).zip(src.chunks_exact(4)) {
        match s[3] {
            0 => continue,
            255 => d.copy_from_slice(s),
            a => {
                let foreground = u32::from(a)*255;
                let background = u32::from(d[3])*u32::from(255-a);
                let alpha = foreground+background;
                for i in 0..3 {
                    d[i]=((u32::from(s[i])*foreground+u32::from(d[i])*background+alpha/2)/alpha) as u8;
                }
                d[3]=((alpha+127)/255) as u8;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::client::Access;

    #[test]
    fn straight_alpha() {
        let mut p = [10,20,30,255];
        over(&mut p,&[255,0,70,0]);
        assert_eq!(p,[10,20,30,255]);
        over(&mut p,&[210,120,230,128]);
        assert_eq!(p,[110,70,130,255]);
    }

    #[test]
    #[ignore = "requires local astra117 clip-a.mp4"]
    fn sequential_seek_matches_fresh_decode() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../astra117/data/clip-a.mp4");
        let cache: StreamCache = std::sync::Mutex::new(Pool::default());
        assert!(path.is_file(), "astra117 clip-a fixture required");
        let (first, _) = sequential(&cache, &path, 15, 320, 180, 320*180*4, 1).unwrap();
        let (second, next) = sequential(&cache, &path, 16, 320, 180, 320*180*4, 2).unwrap();
        assert_eq!(first, second);
        let (fresh, reference) = sequential(&cache, &path, 16, 320, 180, 320*180*4, 3).unwrap();
        assert_ne!(fresh, second);
        assert_eq!(next, reference);
        let other = path.with_file_name("clip-b.mp4");
        let (switched, frame) = sequential(&cache, &other, 17, 320, 180, 320*180*4, 4).unwrap();
        assert_ne!(fresh, switched);
        let independent: StreamCache = std::sync::Mutex::new(Pool::default());
        assert_eq!(frame, sequential(&independent, &other, 17, 320, 180, 320*180*4, 1).unwrap().1);
        let broken = std::env::temp_dir().join(format!("broken-{:?}.mp4", Access::fresh_id()));
        std::fs::write(&broken, b"invalid").unwrap();
        assert!(sequential(&cache, &broken, 18, 320, 180, 320*180*4, 5).is_err());
        std::fs::remove_file(&broken).unwrap();
        assert!(cache.lock().unwrap().streams.iter().all(|stream| stream.path != broken));
        assert_eq!(reference, sequential(&cache, &path, 16, 320, 180, 320*180*4, 6).unwrap().1);

    }

    #[test]
    fn sequential_normalizes_non_30fps_source_by_timestamp() {
        let dir = std::env::temp_dir().join(format!("fps24-{:?}", Access::fresh_id()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("clip24.mp4");
        assert!(Command::new(ffmpeg()).args(["-v","error","-f","lavfi","-i",
            "testsrc2=size=64x64:rate=24:duration=3","-c:v","libx264","-pix_fmt","yuv420p"])
            .arg(&path).status().unwrap().success());
        // Walk the timeline sequentially to frame 30 (t=1s); the fps=30
        // conversion must land on the source picture at t=1s, not on
        // source frame 30 (t=1.25s).
        let cache: StreamCache = std::sync::Mutex::new(Pool::default());
        let mut frame30 = Vec::new();
        for n in 0..=30 {
            frame30 = sequential(&cache, &path, n, 64, 64, 64*64*4, n + 1).unwrap().1;
        }
        let reference = Command::new(ffmpeg()).args(["-v","error","-i"])
            .arg(&path)
            .args(["-ss","1.0","-map","0:v:0","-an","-vf",
                "scale=64:64:force_original_aspect_ratio=decrease,format=rgba,pad=64:64:(ow-iw)/2:(oh-ih)/2:color=black@0,setsar=1",
                "-frames:v","1","-pix_fmt","rgba","-f","rawvideo","pipe:1"])
            .output().unwrap();
        assert!(reference.status.success());
        assert_eq!(frame30, reference.stdout);
        // A fresh seek to timeline frame 60 (t=2s) matches too.
        let seek60 = sequential(&cache, &path, 60, 64, 64, 64*64*4, 32).unwrap().1;
        let reference = Command::new(ffmpeg()).args(["-v","error","-i"])
            .arg(&path)
            .args(["-ss","2.0","-map","0:v:0","-an","-vf",
                "scale=64:64:force_original_aspect_ratio=decrease,format=rgba,pad=64:64:(ow-iw)/2:(oh-ih)/2:color=black@0,setsar=1",
                "-frames:v","1","-pix_fmt","rgba","-f","rawvideo","pipe:1"])
            .output().unwrap();
        assert!(reference.status.success());
        assert_eq!(seek60, reference.stdout);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn letterbox() {
        let id = Access::fresh_id;
        let dir = std::env::temp_dir().join(format!("layers-{:?}",id()));
        std::fs::create_dir(&dir).unwrap();
        let mut doc=json!({"mediaPipeline":GRAPH,"effects":[],"subtitles":[],"timeline":{"frameRateNum":30,"frameRateDen":1},"media":[],"tracks":[],"clips":[]});
        for (i,filter) in ["color=red:s=128x96:r=30","color=blue:s=128x48:r=30"].iter().enumerate(){
            let path=dir.join(format!("{i}.mp4"));
            assert!(Command::new(ffmpeg()).args(["-v","error","-f","lavfi","-i",filter,"-frames:v","1","-c:v","libx264"]).arg(&path).status().unwrap().success());
            doc["media"].as_array_mut().unwrap().push(json!({"id":i,"sourcePath":path,"available":true,"durationFrames":1,"frameRateNum":30,"frameRateDen":1}));
            doc["tracks"].as_array_mut().unwrap().push(json!({"id":i,"type":"video","order":i}));
            doc["clips"].as_array_mut().unwrap().push(json!({"id":i,"trackId":i,"mediaId":i,"startFrame":0,"durationFrames":1,"sourceEnd":1}));
        }
        let request=serde_json::from_value(json!({"type":"frame.request","frameRequestId":"0194dbe0-0000-7000-8000-000000000001","sessionId":id(),"sessionGeneration":"1","connectionGeneration":"1","revision":"0",
        "seekGeneration":"1","clockGeneration":"1","mediaGeneration":"7","viewId":id(),"viewGeneration":"1",
        "timelineFrame":"0","pts":{"value":"0","rateNum":30,"rateDen":1},"presentAtNs":null,"width":128,"height":96,
        "quality":"full","sourceMode":"original","renderMode":"still","displayOptionsHash":sha256(b"default"),"transport":"f0","poolId":null,"poolGeneration":null})).unwrap();
        let frame=render(&doc,&request).unwrap();
        let mut preview: FrameRequest = request.clone();
        preview.width = 960;
        preview.height = 540;
        for (field, row) in [
            ("effects", json!({"id":"fx","clipId":0,"type":"level","enabled":true,"value":2})),
            ("subtitles", json!({"id":"sub","startFrame":0,"durationFrames":1,"text":"test"})),
        ] {
            let mut blocked = doc.clone();
            blocked[field] = json!([row]);
            assert_eq!(supported(&blocked), Err(ErrorCode::CapabilityUnavailable));
            assert_eq!(render(&blocked, &preview), Err(ErrorCode::CapabilityUnavailable));
            assert_eq!(compose(&blocked, request.revision, 0, 1920, 1080), Err(ErrorCode::CapabilityUnavailable));
        }
        doc["tracks"][1]["mute"]=json!(true);
        let base=render(&doc,&request).unwrap();
        let mad=|data:&[u8], layered:bool| data.chunks_exact(4).enumerate().map(|(i,p)|{
            let expected=if layered && (24..72).contains(&(i/128)){[0,0,255,255]}else{[255,0,0,255]};
            p.iter().zip(expected).map(|(x,y)|x.abs_diff(y) as usize).sum::<usize>()
        }).sum::<usize>() as f64/data.len() as f64;
        let center=48*128*4;
        eprintln!("{}",json!({"event":"layers","bar":&frame[..4],"center":&frame[center..center+4],"mad":mad(&frame,true),"singleMad":mad(&base,false)}));
        assert_eq!(&frame[..4],&base[..4]);
        assert!(frame[0]>248 && frame[2]<5 && frame[center+2]>248 && frame[center]<5);
        assert!(mad(&frame,true)<2. && mad(&base,false)<2.);
        std::fs::remove_dir_all(dir).unwrap();
    }


    fn write_clip(path: &std::path::Path, filter: &str) {
        assert!(Command::new(ffmpeg())
            .args(["-v", "error", "-f", "lavfi", "-i", filter, "-c:v", "libx264", "-pix_fmt", "yuv420p"])
            .arg(path)
            .status()
            .unwrap()
            .success());
    }

    #[test]
    fn overlapping_layers_reuse_their_own_decoders() {
        // Regression: a single cached stream respawned ffmpeg on every
        // call when overlapping clips alternated, so FHD export of an
        // overlap cost a process spawn plus seek per layer per frame.
        let dir = std::env::temp_dir().join(format!("overlap-{:?}", Access::fresh_id()));
        std::fs::create_dir(&dir).unwrap();
        let a = dir.join("a.mp4");
        let b = dir.join("b.mp4");
        write_clip(&a, "testsrc2=size=128x96:rate=30:duration=4");
        write_clip(&b, "smptebars=size=128x96:rate=30:duration=4");
        let bytes = 128 * 96 * 4;

        // Two different files overlapping: exactly one decoder each,
        // frames identical to decoding each file on its own.
        let cache: StreamCache = std::sync::Mutex::new(Pool::default());
        let mut pids = std::collections::HashSet::new();
        let mut layered = Vec::new();
        for n in 0..30 {
            for path in [&a, &b] {
                let (pid, data) = sequential(&cache, path, n, 128, 96, bytes, n + 1).unwrap();
                pids.insert(pid);
                layered.push(data);
            }
        }
        assert_eq!(pids.len(), 2, "overlapping layers must not respawn decoders");
        let solo: StreamCache = std::sync::Mutex::new(Pool::default());
        let mut expected = Vec::new();
        for path in [&a, &b] {
            for n in 0..30 {
                expected.push(sequential(&solo, path, n, 128, 96, bytes, n + 1).unwrap().1);
            }
        }
        for n in 0..30 {
            assert_eq!(layered[n * 2], expected[n]);
            assert_eq!(layered[n * 2 + 1], expected[30 + n]);
        }

        // Same file overlapping itself at an offset (split clip moved
        // over the original) also keeps one decoder per position.
        let cache: StreamCache = std::sync::Mutex::new(Pool::default());
        let mut pids = std::collections::HashSet::new();
        for n in 0..30 {
            for source in [n, n + 60] {
                let (pid, _) = sequential(&cache, &a, source, 128, 96, bytes, n + 1).unwrap();
                pids.insert(pid);
            }
        }
        assert_eq!(pids.len(), 2, "same-file offset layers must not respawn decoders");
        std::fs::remove_dir_all(dir).unwrap();
    }


    #[test]
    fn many_overlapping_layers_keep_their_decoders() {
        // Retention follows the working set: twelve active positions
        // (more than any small fixed pool) must not evict each other
        // between frames and respawn.
        let dir = std::env::temp_dir().join(format!("many-{:?}", Access::fresh_id()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("clip.mp4");
        write_clip(&path, "testsrc2=size=64x64:rate=30:duration=10");
        let bytes = 64 * 64 * 4;
        let layers = 12u64;
        let cache: StreamCache = std::sync::Mutex::new(Pool::default());
        let mut pids = std::collections::HashSet::new();
        for n in 0..20 {
            for layer in 0..layers {
                let (pid, _) =
                    sequential(&cache, &path, n + layer * 20, 64, 64, bytes, n + 1).unwrap();
                pids.insert(pid);
            }
        }
        assert_eq!(pids.len(), layers as usize);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn decoder_pool_evicts_stale_seek_positions() {
        let dir = std::env::temp_dir().join(format!("pool-{:?}", Access::fresh_id()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("clip.mp4");
        write_clip(&path, "testsrc2=size=64x64:rate=30:duration=20");
        let bytes = 64 * 64 * 4;
        let cache: StreamCache = std::sync::Mutex::new(Pool::default());
        // Every request is a fresh seek position in its own render
        // tick, so each spawns; stale streams must be evicted instead
        // of accumulating idle ffmpeg processes (~170 MB RSS at FHD).
        let mut last_pid = 0;
        let mut source = 0;
        let mut tick = 0;
        while source < 12 * 30 {
            tick += 1;
            last_pid = sequential(&cache, &path, source, 64, 64, bytes, tick).unwrap().0;
            source += 30;
        }
        assert!(
            cache.lock().unwrap().streams.len() <= 2,
            "only current and previous tick streams stay parked"
        );
        // The most recent stream survived eviction and continues
        // sequentially without a respawn.
        let (pid, _) = sequential(&cache, &path, source - 30 + 1, 64, 64, bytes, tick + 1).unwrap();
        assert_eq!(pid, last_pid);
        std::fs::remove_dir_all(dir).unwrap();
    }


    #[test]
    fn interleaved_render_ticks_do_not_evict_each_other() {
        // Concurrent renders interleave ticks; a newer tick must not
        // evict streams belonging to a tick still compositing.
        let dir = std::env::temp_dir().join(format!("ticks-{:?}", Access::fresh_id()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("clip.mp4");
        write_clip(&path, "testsrc2=size=64x64:rate=30:duration=10");
        let bytes = 64 * 64 * 4;
        let cache: StreamCache = std::sync::Mutex::new(Pool::default());
        begin_tick(&cache, 1);
        let first = sequential(&cache, &path, 0, 64, 64, bytes, 1).unwrap().0;
        // Two newer renders run to completion while tick 1 is active.
        for tick in [2, 3] {
            begin_tick(&cache, tick);
            sequential(&cache, &path, tick * 30, 64, 64, bytes, tick).unwrap();
            end_tick(&cache, tick);
        }
        // Tick 1 continues on its original decoder, no respawn.
        let continued = sequential(&cache, &path, 1, 64, 64, bytes, 1).unwrap().0;
        assert_eq!(continued, first);
        end_tick(&cache, 1);
        std::fs::remove_dir_all(dir).unwrap();
    }


    #[test]
    fn safety_bound_caps_idle_not_the_active_working_set() {
        // More active positions than MAX_DECODER_STREAMS: during the
        // tick nothing evicts; once idle, parked streams cap at the
        // bound instead of accumulating without limit.
        let dir = std::env::temp_dir().join(format!("bound-{:?}", Access::fresh_id()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("clip.mp4");
        write_clip(&path, "testsrc2=size=64x64:rate=30:duration=10");
        let bytes = 64 * 64 * 4;
        let layers = MAX_DECODER_STREAMS as u64 + 6;
        let cache: StreamCache = std::sync::Mutex::new(Pool::default());
        begin_tick(&cache, 1);
        let mut pids = std::collections::HashSet::new();
        for layer in 0..layers {
            let (pid, _) = sequential(&cache, &path, layer * 4, 64, 64, bytes, 1).unwrap();
            pids.insert(pid);
        }
        assert_eq!(pids.len(), layers as usize);
        assert_eq!(cache.lock().unwrap().streams.len(), layers as usize);
        end_tick(&cache, 1);
        assert_eq!(cache.lock().unwrap().streams.len(), MAX_DECODER_STREAMS);
        std::fs::remove_dir_all(dir).unwrap();
    }


    #[test]
    fn stop_decoder_does_not_kill_an_active_render() {
        let dir = std::env::temp_dir().join(format!("stop-{:?}", Access::fresh_id()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("clip.mp4");
        write_clip(&path, "testsrc2=size=64x64:rate=30:duration=4");
        let bytes = 64 * 64 * 4;
        let cache: StreamCache = std::sync::Mutex::new(Pool::default());
        begin_tick(&cache, 1);
        let first = sequential(&cache, &path, 0, 64, 64, bytes, 1).unwrap().0;
        stop_pool(&cache);
        let continued = sequential(&cache, &path, 1, 64, 64, bytes, 1).unwrap().0;
        assert_eq!(continued, first);
        end_tick(&cache, 1);
        assert!(
            cache.lock().unwrap().streams.is_empty(),
            "retained streams clear when the last active tick ends"
        );
        // A render beginning after stop does not cancel the pending
        // shutdown cleanup; its streams clear when it ends too.
        stop_pool(&cache);
        begin_tick(&cache, 2);
        sequential(&cache, &path, 0, 64, 64, bytes, 2).unwrap();
        end_tick(&cache, 2);
        assert!(cache.lock().unwrap().streams.is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }


    #[test]
    fn alternating_preview_and_export_sizes_keep_decoders() {
        // Preview (small) and export (large) ticks alternate; neither
        // workload may evict the other size's parked layers.
        let dir = std::env::temp_dir().join(format!("sizes-{:?}", Access::fresh_id()));
        std::fs::create_dir(&dir).unwrap();
        let a = dir.join("a.mp4");
        let b = dir.join("b.mp4");
        write_clip(&a, "testsrc2=size=128x96:rate=30:duration=4");
        write_clip(&b, "smptebars=size=128x96:rate=30:duration=4");
        let cache: StreamCache = std::sync::Mutex::new(Pool::default());
        let mut pids = std::collections::HashSet::new();
        let mut tick = 0;
        for n in 0..20 {
            for (w, h) in [(128, 96), (64, 48)] {
                tick += 1;
                begin_tick(&cache, tick);
                for path in [&a, &b] {
                    let (pid, _) =
                        sequential(&cache, path, n, w, h, (w * h * 4) as usize, tick).unwrap();
                    pids.insert(pid);
                }
                end_tick(&cache, tick);
            }
        }
        assert_eq!(pids.len(), 4, "two layers at two sizes, no respawns");
        std::fs::remove_dir_all(dir).unwrap();
    }


    #[test]
    fn same_file_layers_one_frame_apart_stabilize() {
        // The trailing layer initially consumes the leading layer's
        // parked stream; after one transient spawn both positions
        // keep their own decoder with correct frames.
        let dir = std::env::temp_dir().join(format!("apart-{:?}", Access::fresh_id()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("clip.mp4");
        write_clip(&path, "testsrc2=size=128x96:rate=30:duration=4");
        let bytes = 128 * 96 * 4;
        let cache: StreamCache = std::sync::Mutex::new(Pool::default());
        let mut pids = std::collections::HashSet::new();
        let mut layered = Vec::new();
        for n in 0..30 {
            begin_tick(&cache, n + 1);
            for source in [n, n + 1] {
                let (pid, data) = sequential(&cache, &path, source, 128, 96, bytes, n + 1).unwrap();
                pids.insert(pid);
                layered.push(data);
            }
            end_tick(&cache, n + 1);
        }
        assert_eq!(pids.len(), 2);
        let solo: StreamCache = std::sync::Mutex::new(Pool::default());
        let solo_trailing: StreamCache = std::sync::Mutex::new(Pool::default());
        for n in 0..30 {
            assert_eq!(
                layered[n * 2],
                sequential(&solo, &path, n as u64, 128, 96, bytes, n as u64 + 1).unwrap().1
            );
            assert_eq!(
                layered[n * 2 + 1],
                sequential(&solo_trailing, &path, n as u64 + 1, 128, 96, bytes, n as u64 + 1)
                    .unwrap()
                    .1
            );
        }
        std::fs::remove_dir_all(dir).unwrap();
    }


    #[test]
    fn recent_sizes_and_parked_streams_stay_bounded() {
        let dir = std::env::temp_dir().join(format!("sizes-bound-{:?}", Access::fresh_id()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("clip.mp4");
        write_clip(&path, "testsrc2=size=128x128:rate=30:duration=4");
        let cache: StreamCache = std::sync::Mutex::new(Pool::default());
        for tick in 1..=12u64 {
            let size = 32 + tick as u32 * 8;
            begin_tick(&cache, tick);
            sequential(&cache, &path, 0, size, size, (size * size * 4) as usize, tick).unwrap();
            end_tick(&cache, tick);
        }
        let pool = cache.lock().unwrap();
        assert!(pool.recent.len() <= 8, "at most two ticks for four sizes");
        assert!(pool.streams.len() <= 4, "abandoned sizes evicted");
        std::fs::remove_dir_all(dir).unwrap();
    }


    #[test]
    fn reused_stream_stays_protected_for_its_first_tick() {
        // Tick 2 reuses tick 1's decoder and ends; later ticks must
        // not evict it while tick 1 is still compositing.
        let dir = std::env::temp_dir().join(format!("owners-{:?}", Access::fresh_id()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("clip.mp4");
        write_clip(&path, "testsrc2=size=64x64:rate=30:duration=10");
        let bytes = 64 * 64 * 4;
        let cache: StreamCache = std::sync::Mutex::new(Pool::default());
        begin_tick(&cache, 1);
        let first = sequential(&cache, &path, 0, 64, 64, bytes, 1).unwrap().0;
        begin_tick(&cache, 2);
        assert_eq!(sequential(&cache, &path, 1, 64, 64, bytes, 2).unwrap().0, first);
        end_tick(&cache, 2);
        for tick in [3, 4] {
            begin_tick(&cache, tick);
            sequential(&cache, &path, tick * 30, 64, 64, bytes, tick).unwrap();
            end_tick(&cache, tick);
        }
        assert!(
            cache
                .lock()
                .unwrap()
                .streams
                .iter()
                .any(|stream| stream.child.id() == first),
            "owner tick still active, decoder must stay parked"
        );
        end_tick(&cache, 1);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    #[ignore = "benchmark: MONTACUT_BENCH_DIR with clip-a.mp4/clip-b.mp4"]
    fn bench_overlapping_decode() {
        let dir = std::path::PathBuf::from(std::env::var("MONTACUT_BENCH_DIR").unwrap());
        let a = dir.join("clip-a.mp4");
        let b = dir.join("clip-b.mp4");
        let (w,h) = (1920u32,1080u32);
        let bytes = (w*h*4) as usize;
        let frames = 60u64;
        let run = |label:&str, mut pick: Box<dyn FnMut(u64)->Vec<(std::path::PathBuf,u64)>>| {
            let cache: StreamCache = std::sync::Mutex::new(Pool::default());
            let mut pids = std::collections::HashSet::new();
            let mut calls = 0u64;
            let start = Instant::now();
            for n in 0..frames {
                for (path, source) in pick(n) {
                    let (pid, data) = sequential(&cache, &path, source, w, h, bytes, n + 1).unwrap();
                    assert_eq!(data.len(), bytes);
                    pids.insert(pid);
                    calls += 1;
                }
            }
            let ms = start.elapsed().as_secs_f64()*1000.;
            eprintln!("BENCH {label} frames={frames} calls={calls} distinctDecoderPids={} totalMs={ms:.1} msPerTimelineFrame={:.2} msPerCall={:.2}", pids.len(), ms/frames as f64, ms/calls as f64);
        };
        let (a1,b1) = (a.clone(), b.clone());
        run("single", Box::new(move |n| vec![(a1.clone(), n)]));
        let (a2,b2) = (a.clone(), b.clone());
        run("overlap-two-files", Box::new(move |n| vec![(a2.clone(), n),(b2.clone(), n)]));
        let a3 = a.clone();
        run("overlap-same-file-offset60", Box::new(move |n| vec![(a3.clone(), n),(a3.clone(), n+60)]));
        let _ = b1;
    }
}
