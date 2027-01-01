//! Frozen, project-local audio inputs. No paths or caller-supplied offsets on the wire.
use montacut_protocol::{Check, ErrorCode::*, Object, clip_start_samples};
use serde_json::{Value, json};
use std::{
    collections::BTreeSet,
    io::Read,
    path::PathBuf,
    process::{Command, Stdio},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

const RATE: usize = 2000;
const STEP: i64 = 48000 / RATE as i64;

fn row<'a>(doc: &'a Value, key: &str, id: &Value) -> Check<&'a Value> {
    doc[key]
        .as_array()
        .ok_or(InvalidArgument)?
        .iter()
        .find(|v| v["id"] == *id && id.is_string())
        .ok_or(EntityNotFound)
}
fn origin(c: &Value) -> Check<i64> {
    clip_start_samples(
        c["startFrame"].as_u64().ok_or(InvalidTime)?,
        c["startOffsetSamples"].as_i64().unwrap_or(0),
    )
}
fn locked(doc: &Value, c: &Value) -> Check<bool> {
    Ok(c["locked"] == true || row(doc, "tracks", &c["trackId"])?["locked"] == true)
}

struct Input {
    path: PathBuf,
    start: u64,
    frames: u64,
}
impl Input {
    fn new(doc: &Value, c: &Value) -> Check<Self> {
        let m = row(doc, "media", &c["mediaId"])?;
        let frames = c["durationFrames"].as_u64().ok_or(InvalidTime)?;
        if !(15..=18000).contains(&frames) || m["available"] == false {
            return Err(CommandRejected);
        }
        Ok(Self {
            path: m["sourcePath"].as_str().ok_or(InvalidArgument)?.into(),
            start: c["sourceStart"].as_u64().ok_or(InvalidTime)?,
            frames,
        })
    }
    fn pcm(&self, stop: &AtomicBool) -> Check<Vec<f64>> {
        if stop.load(Ordering::Relaxed) || !self.path.is_file() {
            return Err(CommandRejected);
        }
        let count = (self.frames as usize * RATE + 15) / 30;
        let mut child = Command::new(crate::media::ffmpeg())
            .args([
                "-nostdin",
                "-v",
                "error",
                "-threads",
                "1",
                "-filter_threads",
                "1",
                "-protocol_whitelist",
                "file,pipe",
                "-ss",
                &format!("{:.9}", self.start as f64 / 30.),
                "-i",
            ])
            .arg(&self.path)
            .args([
                "-map",
                "0:a:0",
                "-vn",
                "-ac",
                "1",
                "-af",
                "lowpass=f=300:p=2,lowpass=f=300:p=2",
                "-ar",
                &RATE.to_string(),
                "-t",
                &format!("{:.9}", self.frames as f64 / 30.),
                "-f",
                "s16le",
                "pipe:1",
            ])
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| CommandRejected)?;
        let stdout = child.stdout.take().unwrap();
        let reader = thread::Builder::new()
            .spawn(move || {
                let mut bytes = Vec::new();
                stdout
                    .take((count * 2 + 8) as u64)
                    .read_to_end(&mut bytes)
                    .map(|_| bytes)
            })
            .map_err(|_| {
                let _ = child.kill();
                let _ = child.wait();
                Busy
            })?;
        let deadline = Instant::now() + Duration::from_secs(45);
        let success = loop {
            match child.try_wait() {
                Ok(Some(status)) => break status.success(),
                Ok(None) if !stop.load(Ordering::Relaxed) && Instant::now() < deadline => {
                    thread::sleep(Duration::from_millis(10))
                }
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    break false;
                }
            }
        };
        let bytes = reader
            .join()
            .map_err(|_| CommandRejected)?
            .map_err(|_| CommandRejected)?;
        if !success || bytes.len().abs_diff(count * 2) > 2 {
            return Err(CommandRejected);
        }
        Ok(bytes
            .chunks_exact(2)
            .map(|b| i16::from_le_bytes([b[0], b[1]]) as f64)
            .collect())
    }
}

// Pearson correlation rejects DC and is insensitive to gain. First scan a
// deterministic spread of samples, then verify the winner on the entire cut.
fn correlation(a: &[f64], b: &[f64], indices: impl Iterator<Item = usize>) -> f64 {
    let (mut x, mut y, mut xx, mut yy, mut xy, mut n) = (0., 0., 0., 0., 0., 0.);
    for i in indices {
        x += a[i];
        y += b[i];
        xx += a[i] * a[i];
        yy += b[i] * b[i];
        xy += a[i] * b[i];
        n += 1.;
    }
    let (vx, vy) = (xx - x * x / n, yy - y * y / n);
    if vx < n * 64. || vy < n * 64. {
        return 0.;
    }
    (xy - x * y / n) / (vx * vy).sqrt()
}
fn locate(reference: &[f64], cut: &[f64], stop: &AtomicBool) -> Check<(i64, f64)> {
    let len = cut.len();
    if len < RATE / 2 || len > reference.len() {
        return Err(CommandRejected);
    }
    let indices: Vec<_> = (0..128usize)
        .map(|i| (i * len + (i * 73 % 128) * len / 128) / 128)
        .collect();
    let mut scores = Vec::with_capacity(reference.len() - len + 1);
    let mut best = 0;
    for (i, window) in reference.windows(len).enumerate() {
        if i % 4096 == 0 && stop.load(Ordering::Relaxed) {
            return Err(CommandRejected);
        }
        let score = correlation(window, cut, indices.iter().copied());
        scores.push(score);
        if score > scores[best] {
            best = i;
        }
    }
    let rival = scores
        .iter()
        .enumerate()
        .filter(|(i, _)| i.abs_diff(best) > RATE / 100)
        .map(|(_, s)| *s)
        .fold(0., f64::max);
    let score = correlation(&reference[best..], cut, 0..len);
    let (minimum, margin) = if len < 2 * RATE {
        (0.94, 0.15)
    } else {
        (0.80, 0.10)
    };
    if score < minimum || scores[best] - rival < margin {
        return Err(CommandRejected);
    }
    Ok((best as i64 * STEP, score))
}

pub(crate) struct Plan {
    reference: Input,
    anchor: i64,
    targets: Vec<(String, Input)>,
}
impl Plan {
    pub fn new(doc: &Value, args: &Object) -> Check<Self> {
        if args.len() != 2 {
            return Err(InvalidArgument);
        }
        let reference = args
            .get("referenceClipId")
            .filter(|v| v.is_string())
            .ok_or(InvalidArgument)?;
        let ids = args
            .get("clipIds")
            .and_then(Value::as_array)
            .filter(|v| (1..=8).contains(&v.len()))
            .ok_or(InvalidArgument)?;
        if !crate::media::enabled(doc) || doc["timeline"]["audioSampleRate"] != 48000 {
            return Err(CapabilityUnavailable);
        }
        // Project projection already validated the 30/1 timebase and source bounds.
        let base = row(doc, "clips", reference)?;
        let mut seen = BTreeSet::new();
        let mut targets = Vec::new();
        for id in ids {
            let key = id.as_str().ok_or(InvalidArgument)?;
            if id == reference || !seen.insert(key) {
                return Err(InvalidArgument);
            }
            let c = row(doc, "clips", id)?;
            if !locked(doc, c)? {
                targets.push((key.to_owned(), Input::new(doc, c)?));
            }
        }
        if targets.is_empty() {
            return Err(CommandRejected);
        }
        Ok(Self {
            reference: Input::new(doc, base)?,
            anchor: origin(base)?,
            targets,
        })
    }
    pub fn affected(&self) -> Object {
        Object::from_iter([(
            "clipIds".into(),
            json!(self.targets.iter().map(|x| &x.0).collect::<Vec<_>>()),
        )])
    }
    fn run(self, stop: &AtomicBool) -> Check<Value> {
        let reference = self.reference.pcm(stop)?;
        let mut matches = Vec::new();
        for (id, input) in self.targets {
            let (offset, score) = locate(&reference, &input.pcm(stop)?, stop)?;
            let start = self
                .anchor
                .checked_add(offset)
                .filter(|v| *v >= 0)
                .ok_or(InvalidTime)?;
            matches.push(
                json!({"clipId":id,"startSamples":start,"offsetSamples":offset,"confidence":score}),
            );
        }
        Ok(json!({"matches":matches}))
    }
}

#[derive(Default)]
pub(crate) struct Worker {
    plan: Option<Plan>,
    stop: Arc<AtomicBool>,
    handle: Option<thread::JoinHandle<Check<Value>>>,
}
impl Worker {
    pub fn new(plan: Plan) -> Self {
        let mut worker = Self::default();
        worker.plan = Some(plan);
        worker
    }
    pub fn running(&self) -> bool {
        self.handle.as_ref().is_some_and(|h| !h.is_finished())
    }
    pub fn cancel(&mut self) {
        self.plan = None;
        self.stop.store(true, Ordering::Relaxed);
    }
    pub fn poll(&mut self) -> Check<Option<Value>> {
        if let Some(plan) = self.plan.take() {
            let stop = self.stop.clone();
            self.handle = Some(
                thread::Builder::new()
                    .spawn(move || plan.run(&stop))
                    .map_err(|_| Busy)?,
            );
        }
        if self.running() {
            return Ok(None);
        }
        self.handle
            .take()
            .ok_or(CommandRejected)?
            .join()
            .map_err(|_| CommandRejected)?
            .map(Some)
    }
}
impl Drop for Worker {
    fn drop(&mut self) {
        self.cancel();
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

// Compile a trusted job result to ordinary edits, evaluated as one undo unit.
pub fn commands(doc: &Value, result: &Value, job: &str) -> Check<Object> {
    let matches = result["matches"].as_array().ok_or(CommandRejected)?;
    let mut moving = BTreeSet::new();
    for m in matches {
        let c = row(doc, "clips", &m["clipId"])?;
        if !locked(doc, c)? {
            moving.insert(m["clipId"].as_str().ok_or(InvalidArgument)?);
        }
    }
    let mut occupied = Vec::new();
    let end = |c: &Value, start: i64| {
        start
            .checked_add(
                c["durationFrames"]
                    .as_i64()
                    .and_then(|n| n.checked_mul(1600))
                    .ok_or(InvalidTime)?,
            )
            .ok_or(InvalidTime)
    };
    for c in doc["clips"].as_array().ok_or(InvalidArgument)? {
        if !moving.contains(c["id"].as_str().ok_or(InvalidArgument)?) {
            let start = origin(c)?;
            occupied.push((c["trackId"].clone(), start, end(c, start)?));
        }
    }
    let mut commands = Vec::new();
    for (i, m) in matches.iter().enumerate() {
        let c = row(doc, "clips", &m["clipId"])?;
        if locked(doc, c)? {
            continue;
        }
        let start = m["startSamples"].as_i64().ok_or(InvalidTime)?;
        let finish = end(c, start)?;
        let mut track = c["trackId"].clone();
        if occupied
            .iter()
            .any(|(t, a, b)| *t == track && start < *b && *a < finish)
        {
            let source = row(doc, "tracks", &track)?;
            let media = row(doc, "media", &c["mediaId"])?;
            let ty = source["type"]
                .as_str()
                .or(media["type"].as_str())
                .ok_or(InvalidArgument)?;
            track = json!(format!("align-{job}-{i}"));
            commands.push(json!({"kind":"track.add","args":{"trackId":track,"type":ty,"name":"Sound alignment"}}));
        }
        occupied.push((track.clone(), start, finish));
        commands.push(
            json!({"kind":"clip.move","args":{"clipId":m["clipId"],"trackId":track,
            "startFrame":start/1600,"offsetSamples":start%1600}}),
        );
    }
    if commands.is_empty() {
        return Err(CommandRejected);
    }
    Ok(Object::from_iter([(
        "commands".into(),
        Value::Array(commands),
    )]))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sound_alignment_rejects_silence_repetition_and_uncertain_short_cuts() {
        let stop = AtomicBool::new(false);
        let mut seed = 3u32;
        let noise: Vec<f64> = (0..12000)
            .map(|_| {
                seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                (seed >> 16) as f64 - 32768.
            })
            .collect();
        let cut = &noise[1000..3000];
        assert_eq!(locate(&noise, cut, &stop).unwrap().0, 24000);
        for bad in [&vec![0.; 2000][..], &cut[..999], &noise[6500..8500]] {
            assert_eq!(locate(&noise[..6000], bad, &stop), Err(CommandRejected));
        }
        assert_eq!(locate(&cut.repeat(3), cut, &stop), Err(CommandRejected));
        let noisy: Vec<_> = cut
            .iter()
            .zip(&noise[6000..])
            .map(|(a, b)| a + b * 0.5)
            .collect();
        assert_eq!(locate(&noise, &noisy, &stop), Err(CommandRejected));
    }
}
