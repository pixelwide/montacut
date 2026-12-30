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
}

impl Drop for Stream {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

static STREAM: std::sync::Mutex<Option<Stream>> = std::sync::Mutex::new(None);

pub(crate) fn stop_decoder() {
    STREAM.lock().unwrap_or_else(|error| error.into_inner()).take();
}

fn sequential(
    cache: &std::sync::Mutex<Option<Stream>>,
    path: &std::path::Path,
    source: u64,
    width: u32,
    height: u32,
    bytes: usize,
) -> Check<(u32, Vec<u8>)> {
    use ErrorCode::*;
    let mut slot = cache.lock().map_err(|_| InternalError)?;
    let mut stream = match slot.take() {
        Some(current)
            if current.path == path
                && current.next == source
                && current.size == (width, height) =>
        {
            current
        }
        previous => {
            drop(previous);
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
    let pid = stream.child.id();
    *slot = Some(stream);
    Ok((pid, data))
}

pub(crate) fn render(doc: &Value, r: &FrameRequest) -> Check<Vec<u8>> {
    use ErrorCode::*;
    if !enabled(doc)
        || r.branch_id.is_some()
        || r.source_mode != SourceMode::Original
        || doc["effects"].as_array().is_none_or(|v| !v.is_empty())
        || doc["subtitles"].as_array().is_none_or(|v| !v.is_empty())
    {
        return Err(CapabilityUnavailable);
    }
    let bytes = (r.width as usize)
        .checked_mul(r.height as usize)
        .and_then(|v| v.checked_mul(4))
        .ok_or(InvalidArgument)?;
    layout(r.width, r.height)?;
    let mut composed = vec![0; bytes];
    for p in composed.chunks_exact_mut(4) {
        p[3] = 255;
    }
    let n = u64::try_from(r.timeline_frame.0).map_err(|_| InvalidTime)?;
    let media = doc["media"].as_array().ok_or(InvalidArgument)?;
    let mut tracks: Vec<_> = doc["tracks"]
        .as_array()
        .ok_or(InvalidArgument)?
        .iter()
        .enumerate()
        .collect();
    tracks.sort_by_key(|(i, t)| t["order"].as_u64().unwrap_or(*i as u64));
    let solo = tracks.iter().any(|(_, t)| t["solo"] == true);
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
            let (decoder_pid, data) = sequential(&STREAM, path, source, r.width, r.height, bytes)?;
            over(&mut composed, &data);
            decoded += 1;
            eprintln!(
                "{}",
                json!({"event":"engine.media.decode","pid":std::process::id(),"decoder":"ffmpeg-cpu-original","decoderPid":decoder_pid,"clipId":clip["id"],"mediaId":m["id"],"sourceFrame":source,"timelineFrame":n,"revision":r.revision,"bytes":bytes,"decodeMs":begin.elapsed().as_secs_f64()*1000.})
            );
        }
    }
    eprintln!(
        "{}",
        json!({"event":"engine.media.compose","pid":std::process::id(),"graph":GRAPH,"revision":r.revision,"timelineFrame":n,"layers":decoded,"sha256":sha256(&composed),"fallbackCount":0})
    );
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

fn ffmpeg() -> std::path::PathBuf {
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
        let cache = std::sync::Mutex::new(None);
        assert!(path.is_file(), "astra117 clip-a fixture required");
        let (first, _) = sequential(&cache, &path, 15, 320, 180, 320*180*4).unwrap();
        let (second, next) = sequential(&cache, &path, 16, 320, 180, 320*180*4).unwrap();
        assert_eq!(first, second);
        let (fresh, reference) = sequential(&cache, &path, 16, 320, 180, 320*180*4).unwrap();
        assert_ne!(fresh, second);
        assert_eq!(next, reference);
        let other = path.with_file_name("clip-b.mp4");
        let (switched, frame) = sequential(&cache, &other, 17, 320, 180, 320*180*4).unwrap();
        assert_ne!(fresh, switched);
        let independent = std::sync::Mutex::new(None);
        assert_eq!(frame, sequential(&independent, &other, 17, 320, 180, 320*180*4).unwrap().1);
        let broken = std::env::temp_dir().join(format!("broken-{:?}.mp4", Access::fresh_id()));
        std::fs::write(&broken, b"invalid").unwrap();
        assert!(sequential(&cache, &broken, 18, 320, 180, 320*180*4).is_err());
        std::fs::remove_file(broken).unwrap();
        assert!(cache.lock().unwrap().is_none());
        assert_eq!(reference, sequential(&cache, &path, 16, 320, 180, 320*180*4).unwrap().1);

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
        let cache = std::sync::Mutex::new(None);
        let mut frame30 = Vec::new();
        for n in 0..=30 {
            frame30 = sequential(&cache, &path, n, 64, 64, 64*64*4).unwrap().1;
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
        let seek60 = sequential(&cache, &path, 60, 64, 64, 64*64*4).unwrap().1;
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
}
