use super::*;
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering},
};
use std::time::Instant;
static ACTIVE: AtomicUsize = AtomicUsize::new(0);
static MAX_ACTIVE: AtomicUsize = AtomicUsize::new(0);
static NEXT: AtomicU64 = AtomicU64::new(0);
static CURRENT: AtomicU64 = AtomicU64::new(0);
struct State {
    queue: Mutex<Option<crate::audio_queue::Queue>>,
    child: Mutex<Option<std::process::Child>>,
    cancel: AtomicBool,
    sample: AtomicU64,
    ready: AtomicBool,
    mode: Mutex<String>,
    error: Mutex<Option<String>>,
    start_ms: Mutex<Option<f64>>,
    first_pcm_ms: Mutex<Option<f64>>,
}
impl State {
    fn observe_sample(&self, sample: u64, started: Instant) {
        self.sample.store(sample, Ordering::Release);
        if sample > 0 && !self.ready.load(Ordering::Acquire) {
            *self.start_ms.lock().unwrap() = Some(started.elapsed().as_secs_f64() * 1000.);
            self.ready.store(true, Ordering::Release);
        }
    }
}
pub struct Player {
    state: Arc<State>,
    worker: Option<std::thread::JoinHandle<()>>,
    pub offset: u64,
    generation: u64,
}
impl Player {
    pub fn start(doc: Value, offset: u64, end: u64) -> Result<Self> {
        Self::start_inner(doc, offset, end, None)
    }
    #[cfg(test)]
    pub(crate) fn decoder_for_test(command: Command, frames: u64) -> Result<Self> {
        Self::start_inner(json!({}), 0, frames, Some(command))
    }
    fn start_inner(doc: Value, offset: u64, end: u64, decoder: Option<Command>) -> Result<Self> {
        // A live player is never implicitly replaced: callers stop/drop before starting another.
        ACTIVE
            .compare_exchange(0, 1, Ordering::AcqRel, Ordering::Acquire)
            .map_err(|_| "another player is active")?;
        MAX_ACTIVE.fetch_max(1, Ordering::Relaxed);
        let generation = NEXT.fetch_add(1, Ordering::AcqRel) + 1;
        CURRENT.store(generation, Ordering::Release);
        let state = Arc::new(State {
            queue: Mutex::new(None),
            child: Mutex::new(None),
            cancel: AtomicBool::new(false),
            sample: AtomicU64::new(0),
            ready: AtomicBool::new(false),
            mode: Mutex::new("starting".into()),
            error: Mutex::new(None),
            start_ms: Mutex::new(None),
            first_pcm_ms: Mutex::new(None),
        });
        let held = state.clone();
        let started = Instant::now();
        let worker = std::thread::spawn(move || {
            let run = (|| -> Result<()> {
                if offset >= end {
                    return Err("play offset outside timeline".into());
                }
                let queue = if env::var_os("MONTACUT_AUDIO_SINK").is_some_and(|s| s == "null") {
                    None
                } else {
                    match crate::audio_queue::Queue::new() {
                        Ok(q) => Some(q),
                        Err(e) => {
                            eprintln!("{}", json!({"event":"audio.null.fallback","reason":e}));
                            None
                        }
                    }
                };
                let mut null = queue.is_none();
                *held.mode.lock().unwrap() = if null {
                    "null-monotonic"
                } else {
                    "audioqueue-sample-time"
                }
                .into();
                *held.queue.lock().unwrap() = queue;
                let mut cmd = if let Some(command) = decoder {
                    command
                } else {
                    mix_command(&doc, end, offset)?
                };
                cmd.args([
                    "-f",
                    "s16le",
                    "-acodec",
                    "pcm_s16le",
                    "-ar",
                    "48000",
                    "-ac",
                    "2",
                    "pipe:1",
                ])
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::null());
                if held.cancel.load(Ordering::Acquire) {
                    return Ok(());
                }
                let mut child = cmd.spawn().map_err(|e| format!("stream mixer {e}"))?;
                let mut pipe = child.stdout.take().ok_or("stream pipe")?;
                *held.child.lock().unwrap() = Some(child);
                let mut consumed = 0u64;
                let mut clock = None;
                let alive = || {
                    !held.cancel.load(Ordering::Acquire)
                        && CURRENT.load(Ordering::Acquire) == generation
                };
                while alive() {
                    let mut pcm = [0u8; 3840];
                    let mut len = 0;
                    while len < pcm.len() {
                        let n = pipe
                            .read(&mut pcm[len..])
                            .map_err(|e| format!("PCM read {e}"))?;
                        if n == 0 {
                            break;
                        }
                        len += n;
                    }
                    if len == 0 {
                        break;
                    }
                    if len % 4 != 0 {
                        return Err("partial PCM sample".into());
                    }
                    if !alive() {
                        break;
                    }
                    if null {
                        let origin = *clock.get_or_insert_with(Instant::now);
                        while alive() && origin.elapsed().as_secs_f64() < consumed as f64 / 48000. {
                            held.observe_sample(
                                (origin.elapsed().as_secs_f64() * 48000.) as u64,
                                started,
                            );
                            std::thread::sleep(Duration::from_millis(1));
                        }
                        if !alive() {
                            break;
                        }
                        held.observe_sample(consumed, started);
                    } else {
                        loop {
                            if !alive() {
                                break;
                            }
                            let mut guard = held.queue.lock().unwrap();
                            let Some(q) = guard.as_mut() else { break };
                            if let Some(sample) = q.sample_time() {
                                held.observe_sample(sample, started);
                            }
                            let result = q.enqueue(&pcm[..len]);
                            let stalled = held.first_pcm_ms.lock().unwrap().is_some_and(|first| {
                                !held.ready.load(Ordering::Acquire)
                                    && started.elapsed().as_secs_f64() * 1000. - first > 2000.
                            });
                            match result {
                                Ok(true) => break,
                                Ok(false) if !stalled => (),
                                error => {
                                    if held.ready.load(Ordering::Acquire) {
                                        return Err(format!("AudioQueue output failed: {error:?}"));
                                    }
                                    drop(guard);
                                    held.queue.lock().unwrap().take();
                                    *held.mode.lock().unwrap() = "null-monotonic".into();
                                    eprintln!(
                                        "{}",
                                        json!({"event":"audio.null.fallback","reason":format!("initial queue/clock unavailable: {error:?}"),"clockStalled":stalled})
                                    );
                                    null = true;
                                    clock = Some(Instant::now());
                                    break;
                                }
                            }
                            drop(guard);
                            std::thread::sleep(Duration::from_millis(2));
                        }
                    }
                    if !alive() {
                        break;
                    }
                    if held.first_pcm_ms.lock().unwrap().is_none() {
                        *held.first_pcm_ms.lock().unwrap() =
                            Some(started.elapsed().as_secs_f64() * 1000.);
                    }
                    consumed += len as u64 / 4;
                }
                // A closed pipe alone is not successful completion. Reap the decoder and
                // require the entire requested interval before accepting natural EOF.
                while alive() {
                    let status = held
                        .child
                        .lock()
                        .unwrap()
                        .as_mut()
                        .ok_or("PCM decoder missing")?
                        .try_wait()
                        .map_err(|e| format!("PCM decoder wait {e}"))?;
                    if let Some(status) = status {
                        let expected = (end - offset)
                            .checked_mul(1600)
                            .ok_or("PCM length overflow")?;
                        if !status.success() || consumed != expected {
                            return Err(format!(
                                "PCM decoder failed: status={status}, samples={consumed}, expected={expected}"
                            ));
                        }
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(2));
                }
                // Keep the final queued buffers alive until their sample deadline, unless canceled.
                while alive() && held.sample.load(Ordering::Acquire) < consumed {
                    if null {
                        if let Some(t) = clock {
                            held.observe_sample(
                                ((t.elapsed().as_secs_f64() * 48000.) as u64).min(consumed),
                                started,
                            );
                        }
                    } else if let Some(q) = held.queue.lock().unwrap().as_ref() {
                        if let Some(sample) = q.sample_time() {
                            held.observe_sample(sample.min(consumed), started);
                        } else {
                            return Err("AudioQueue sample clock unavailable".into());
                        }
                    }
                    std::thread::sleep(Duration::from_millis(2));
                }
                Ok(())
            })();
            if let Err(error) = run {
                held.ready.store(false, Ordering::Release);
                *held.mode.lock().unwrap() = "failed".into();
                *held.error.lock().unwrap() = Some(error);
            }
            held.queue.lock().unwrap().take();
            if let Some(mut child) = held.child.lock().unwrap().take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        });
        Ok(Self {
            state,
            worker: Some(worker),
            offset,
            generation,
        })
    }
    pub fn position_samples(&self) -> u64 {
        self.offset * 1600 + self.state.sample.load(Ordering::Acquire)
    }
    pub fn position_frame(&self) -> u64 {
        self.position_samples() / 1600
    }
    pub fn ready(&self) -> Result<bool> {
        if let Some(e) = self.state.error.lock().unwrap().clone() {
            return Err(e);
        }
        Ok(self.state.ready.load(Ordering::Acquire))
    }
    pub fn evidence(&self) -> Value {
        json!({"outputMode":*self.state.mode.lock().unwrap(),"startMs":*self.state.start_ms.lock().unwrap(),
        "positionSamples":self.position_samples(),"maxActivePlayers":MAX_ACTIVE.load(Ordering::Relaxed),"generation":self.generation,
        "firstPcmMs":*self.state.first_pcm_ms.lock().unwrap(),"startupMeasurement":"first advancing sink sample clock; not acoustic output", "format":"s16le-48000-stereo"})
    }
}
impl Drop for Player {
    fn drop(&mut self) {
        self.state.cancel.store(true, Ordering::Release);
        if CURRENT.load(Ordering::Acquire) == self.generation {
            CURRENT.store(0, Ordering::Release);
        }
        self.state.queue.lock().unwrap().take();
        if let Some(child) = self.state.child.lock().unwrap().as_mut() {
            let _ = child.kill();
        }
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
        ACTIVE.store(0, Ordering::Release);
    }
}
