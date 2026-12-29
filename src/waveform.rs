//! Ten-millisecond peaks decoded once per source identity on a worker thread.
use super::*;
use std::sync::{
    Arc,
    atomic::{AtomicBool, AtomicU64, Ordering},
    mpsc,
};
pub const BUCKET: usize = 480;
fn peak(samples: impl Iterator<Item = i16>) -> f32 {
    samples
        .map(|s| s.unsigned_abs() as f32 / 32768.)
        .fold(0., f32::max)
}
#[derive(Clone, Debug)]
pub struct Peaks {
    pub values: Vec<f32>,
    pub samples: u64,
}
impl Peaks {
    #[cfg(test)]
    pub fn from_pcm(pcm: &[i16]) -> Self {
        Self {
            values: pcm
                .chunks(BUCKET)
                .map(|c| peak(c.iter().copied()))
                .collect(),
            samples: pcm.len() as u64,
        }
    }
    pub fn maximum_bucket(&self) -> Option<usize> {
        self.values
            .iter()
            .enumerate()
            .max_by(|a, b| a.1.total_cmp(b.1))
            .map(|(i, _)| i)
    }
}
fn decoder_command(path: &Path) -> Command {
    let mut command = Command::new(ffmpeg());
    command
        .args(["-nostdin", "-v", "error", "-i"])
        .arg(path)
        .args([
            "-vn",
            "-ar",
            "48000",
            "-ac",
            "1",
            "-acodec",
            "pcm_s16le",
            "-f",
            "s16le",
            "pipe:1",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    command
}
pub fn decode(path: &Path) -> Result<Peaks> {
    decode_cancellable(decoder_command(path), || false)
}
fn decode_cancellable(mut command: Command, canceled: impl Fn() -> bool + Sync) -> Result<Peaks> {
    if canceled() {
        return Err("wave canceled".into());
    }
    let mut child = command.spawn().map_err(|e| format!("wave decoder {e}"))?;
    let mut input = child.stdout.take().ok_or("wave pipe")?;
    let read_failed = AtomicBool::new(false);
    std::thread::scope(|scope| {
        // Own the child independently of blocking pipe reads, so cancellation also
        // interrupts ffmpeg while opening input or waiting for its first PCM byte.
        let monitor = scope.spawn(|| {
            loop {
                if canceled() || read_failed.load(Ordering::Acquire) {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("wave canceled/read failed".to_string());
                }
                match child.try_wait() {
                    Ok(Some(status)) => {
                        return if status.success() {
                            Ok(())
                        } else {
                            Err("wave decode failed".into())
                        };
                    }
                    Ok(None) => std::thread::sleep(Duration::from_millis(3)),
                    Err(e) => {
                        let _ = child.kill();
                        let _ = child.wait();
                        return Err(format!("wave wait {e}"));
                    }
                }
            }
        });
        let result = (|| {
            let mut values = Vec::new();
            let mut samples = 0;
            loop {
                let mut bytes = [0u8; BUCKET * 2];
                let mut n = 0;
                while n < bytes.len() {
                    let got = input
                        .read(&mut bytes[n..])
                        .map_err(|e| format!("wave read {e}"))?;
                    if got == 0 {
                        break;
                    }
                    n += got;
                }
                if n == 0 {
                    break;
                }
                if n % 2 != 0 {
                    return Err("wave partial sample".into());
                }
                values.push(peak(
                    bytes[..n]
                        .chunks_exact(2)
                        .map(|p| i16::from_le_bytes([p[0], p[1]])),
                ));
                samples += n as u64 / 2;
            }
            Ok(Peaks { values, samples })
        })();
        if result.is_err() {
            read_failed.store(true, Ordering::Release);
        }
        let status = monitor.join().map_err(|_| "wave monitor panicked")?;
        if canceled() {
            return Err("wave canceled".into());
        }
        status?;
        result
    })
}

pub struct WaveWorker {
    jobs: Option<mpsc::Sender<(u64, Vec<(String, PathBuf)>)>>,
    results: mpsc::Receiver<(u64, Vec<(String, Result<Peaks>)>)>,
    latest: Arc<AtomicU64>,
    thread: Option<std::thread::JoinHandle<()>>,
}
impl Default for WaveWorker {
    fn default() -> Self {
        Self::with_decoder(decoder_command)
    }
}
impl WaveWorker {
    fn with_decoder(decoder: fn(&Path) -> Command) -> Self {
        let (jobs, rx) = mpsc::channel::<(u64, Vec<(String, PathBuf)>)>();
        let (tx, results) = mpsc::channel();
        let latest = Arc::new(AtomicU64::new(0));
        let epoch = latest.clone();
        let thread = std::thread::spawn(move || {
            let mut cache = std::collections::BTreeMap::new();
            while let Ok((generation, sources)) = rx.recv() {
                if generation != epoch.load(Ordering::Acquire) {
                    continue;
                }
                let output = sources
                    .into_iter()
                    .take_while(|_| generation == epoch.load(Ordering::Acquire))
                    .map(|(id, path)| {
                        let identity = path
                            .metadata()
                            .ok()
                            .map(|m| (path.clone(), m.len(), m.modified().ok()));
                        let peaks = if let Some(key) = identity {
                            if let Some(peaks) = cache.get(&key) {
                                Ok(Peaks::clone(peaks))
                            } else {
                                let peaks = decode_cancellable(decoder(&path), || {
                                    generation != epoch.load(Ordering::Acquire)
                                });
                                if let Ok(p) = &peaks {
                                    cache.insert(key, p.clone());
                                }
                                peaks
                            }
                        } else {
                            Err("wave media missing".into())
                        };
                        (id, peaks)
                    })
                    .collect();
                if generation == epoch.load(Ordering::Acquire)
                    && tx.send((generation, output)).is_err()
                {
                    break;
                }
            }
        });
        Self {
            jobs: Some(jobs),
            results,
            latest,
            thread: Some(thread),
        }
    }
}
impl WaveWorker {
    pub fn request(&self, sources: Vec<(String, PathBuf)>) {
        if let Some(jobs) = &self.jobs {
            let generation = self.latest.fetch_add(1, Ordering::AcqRel) + 1;
            let _ = jobs.send((generation, sources));
        }
    }
    pub fn poll(&self) -> Option<Vec<(String, Result<Peaks>)>> {
        let mut latest = None;
        while let Ok((generation, done)) = self.results.try_recv() {
            if generation == self.latest.load(Ordering::Acquire) {
                latest = Some(done);
            }
        }
        latest
    }
}
impl Drop for WaveWorker {
    fn drop(&mut self) {
        self.latest.fetch_add(1, Ordering::AcqRel);
        self.jobs.take();
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}
impl AddClipSession {
    pub fn waveform_sources(&self) -> Result<Vec<(String, PathBuf)>> {
        Ok(self
            .media_bindings
            .iter()
            .filter(|(_, m)| m["type"] == "audio")
            .map(|(id, m)| {
                (
                    id.clone(),
                    PathBuf::from(m["sourcePath"].as_str().unwrap_or("")),
                )
            })
            .collect())
    }
    pub fn wave_bars(
        &self,
        track: &str,
        cache: &std::collections::BTreeMap<String, Peaks>,
        visible_samples: f64,
    ) -> Result<Vec<crate::WaveBar>> {
        let mut bars = Vec::new();
        for clip in self
            .rows()?
            .iter()
            .filter(|r| r["kind"] == "clips" && reference(r, "tracks") == Some(track))
        {
            let Some(peaks) = reference(clip, "media").and_then(|m| cache.get(m)) else {
                continue;
            };
            let start = montacut_protocol::clip_start_samples(
                field(clip, "startFrame")?,
                clip["startOffsetSamples"].as_i64().unwrap_or(0),
            )
            .map_err(|_| "wave origin")?;
            let lo = field(clip, "sourceStart")? * 1600;
            let hi = field(clip, "sourceEnd")? * 1600;
            let samples_per_bar = ((visible_samples / 900.).ceil() as u64).max(BUCKET as u64);
            let mut sample = lo;
            while sample < hi.min(peaks.samples) {
                let end = (sample + samples_per_bar).min(hi).min(peaks.samples);
                let from = (sample / BUCKET as u64) as usize;
                let to = end.div_ceil(BUCKET as u64) as usize;
                let amplitude = peaks.values[from..to.min(peaks.values.len())]
                    .iter()
                    .copied()
                    .fold(0., f32::max);
                bars.push(crate::WaveBar {
                    offset: ((start as f64 + (sample - lo) as f64) / visible_samples) as f32,
                    span: ((end - sample) as f64 / visible_samples) as f32,
                    amplitude,
                });
                sample = end;
            }
        }
        Ok(bars)
    }
}
#[test]
fn synthetic_kick_peak_is_at_known_bucket() {
    let mut pcm = vec![0; 48000];
    pcm[12345] = 30000;
    pcm[12346] = -30000;
    let peaks = Peaks::from_pcm(&pcm);
    assert_eq!(peaks.maximum_bucket(), Some(12345 / BUCKET));
    assert!(peaks.values[12345 / BUCKET] > 0.9);
    assert_eq!(peaks.values[0], 0.);
}

#[test]
fn generation_change_and_drop_kill_blocked_ffmpeg_before_join() {
    fn blocked_decoder(path: &Path) -> Command {
        let mut cmd = Command::new("/bin/sh");
        cmd.args([
            "-c",
            "echo $$ > \"$1\"; exec \"$2\" -nostdin -v error -i \"$3\" -f s16le pipe:1",
            "wave-test",
        ])
        .arg(path.with_extension("pid"))
        .arg(ffmpeg())
        .arg(path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
        cmd
    }
    let dir = scratch().unwrap();
    let fifo = dir.0.join("blocked.fifo");
    assert!(
        Command::new("mkfifo")
            .arg(&fifo)
            .status()
            .unwrap()
            .success()
    );
    let worker = WaveWorker::with_decoder(blocked_decoder);
    let pid_file = fifo.with_extension("pid");
    for drop_worker in [false, true] {
        worker.request(vec![("blocked".into(), fifo.clone())]);
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        let pid = loop {
            assert!(std::time::Instant::now() < deadline, "ffmpeg never started");
            if let Ok(pid) = fs::read_to_string(&pid_file) {
                if pid.trim().parse::<u32>().is_ok() {
                    let process = Command::new("ps")
                        .args(["-p", pid.trim(), "-o", "comm="])
                        .output()
                        .unwrap();
                    if String::from_utf8_lossy(&process.stdout)
                        .trim()
                        .ends_with("ffmpeg")
                    {
                        break pid;
                    }
                }
            }
            std::thread::sleep(Duration::from_millis(2));
        };

        let start = std::time::Instant::now();
        if drop_worker {
            drop(worker);
            assert!(
                start.elapsed() < Duration::from_secs(1),
                "drop blocked: {:?}",
                start.elapsed()
            );
            assert!(
                !Command::new("kill")
                    .args(["-0", pid.trim()])
                    .stderr(Stdio::null())
                    .status()
                    .unwrap()
                    .success()
            );
            eprintln!(
                "wave cancellation/drop join ms: {:.3}",
                start.elapsed().as_secs_f64() * 1000.
            );
            fs::remove_file(&pid_file).unwrap();
            fs::remove_file(&fifo).unwrap();
            return;
        }
        worker.request(vec![]);
        loop {
            if let Some(result) = worker.poll() {
                assert!(result.is_empty());
                break;
            }
            assert!(
                start.elapsed() < Duration::from_secs(1),
                "generation cancellation blocked"
            );
            std::thread::sleep(Duration::from_millis(2));
        }
        assert!(
            !Command::new("kill")
                .args(["-0", pid.trim()])
                .stderr(Stdio::null())
                .status()
                .unwrap()
                .success()
        );
        eprintln!(
            "wave generation cancellation ms: {:.3}",
            start.elapsed().as_secs_f64() * 1000.
        );
        fs::remove_file(&pid_file).unwrap();
    }
}
