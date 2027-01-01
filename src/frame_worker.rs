//! One decode worker and one authenticated frame connection per session.
//! Pixels cross the worker boundary as owned bytes; Slint objects stay on the UI thread.
use super::*;
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicU64, Ordering},
    mpsc,
};
use std::time::Instant;

static NEXT_GENERATION: AtomicU64 = AtomicU64::new(0);
#[derive(Default)]
pub struct Counters {
    pub connections: AtomicU64,
    pub negotiations: AtomicU64,
    pub discarded: AtomicU64,
    pub reconnects: AtomicU64,
}
pub struct Decoded {
    pub generation: u64,
    pub frame: u64,
    pub width: u32,
    pub height: u32,
    #[cfg(test)]
    pub service_ms: f64,
    pub requested: Instant,
    pub result: Result<(Vec<u8>, Value)>,
}
impl Decoded {
    pub fn preview(self) -> Result<Preview> {
        let (rgba, evidence) = self.result?;
        Ok(Preview {
            pixels: buffer(&rgba, self.width, self.height)?,
            status: format!(
                "Engine media · cpu-mp4-v1 · #{} · rev {}",
                self.frame, evidence["revision"]
            ),
            evidence,
        })
    }
}
#[derive(Clone, Copy)]
pub enum Evidence {
    None,
    Revision,
    Full,
}

struct Job {
    generation: u64,
    frame: u64,
    width: u32,
    height: u32,
    f0: bool,
    end: u64,
    evidence: Evidence,
    opened: Value,
    timeline: Value,
    requested: Instant,
}
impl Job {
    fn frames(&self) -> std::ops::Range<u64> {
        self.frame..self.end
    }
}
pub(super) const RESULT_CAPACITY: usize = 4;

pub struct FrameWorker {
    jobs: Option<mpsc::Sender<Job>>,
    results: Option<mpsc::Receiver<Decoded>>,
    future: std::cell::RefCell<Option<Decoded>>,
    latest: Arc<AtomicU64>,
    pub counters: Arc<Counters>,
    thread: Option<std::thread::JoinHandle<()>>,
}
impl FrameWorker {
    pub fn new(control: Arc<Mutex<Client>>) -> Self {
        let (tx, rx) = mpsc::channel::<Job>();
        // Four queued frames, one held for its clock deadline and one producer
        // blocked on send. Drop disconnects the receiver before joining.
        let (done, results) = mpsc::sync_channel(RESULT_CAPACITY);
        let latest = Arc::new(AtomicU64::new(0));
        let counters = Arc::new(Counters::default());
        let epoch = latest.clone();
        let metrics = counters.clone();
        let thread = std::thread::spawn(move || {
            // Mappings are created, read and dropped on this worker only.
            let mut channel: Option<Client> = None;
            let mut pools = std::collections::BTreeMap::<(u32, u32), ReadPool>::new();
            'jobs: while let Ok(mut job) = rx.recv() {
                for frame in job.frames() {
                    if frame != job.frame {
                        job.requested = Instant::now();
                    }
                    job.frame = frame;
                    if job.generation != epoch.load(Ordering::Acquire) {
                        metrics.discarded.fetch_add(1, Ordering::Relaxed);
                        continue 'jobs;
                    }
                    let result = (|| {
                        let mut last = String::new();
                        for attempt in 0..2 {
                            let attempt_result = (|| {
                                if channel.is_none() {
                                    let ticket = control
                                        .lock()
                                        .map_err(|_| "control lock")?
                                        .ticket()
                                        .map_err(|e| format!("frame ticket {e:?}"))?;
                                    metrics.connections.fetch_add(1, Ordering::Relaxed);
                                    channel = Some(
                                        ticket
                                            .connect()
                                            .map_err(|e| format!("frame connect {e:?}"))?,
                                    );
                                }
                                let c = channel.as_mut().unwrap();
                                let mut req = request(
                                    c.hello.connection_generation,
                                    &job.opened,
                                    &job.timeline,
                                    job.frame,
                                )?;
                                req.width = job.width;
                                req.height = job.height;
                                req.seek_generation = montacut_protocol::Generation(job.generation);
                                let mut consumer;
                                let (pixels, graph) = if job.f0 {
                                    consumer = FrameConsumer::new(req.clone());
                                    let (header, png) = c
                                        .frame_request(&req)
                                        .map_err(|e| format!("frame F0 {e:?}"))?;
                                    let verified = consumer
                                        .inspect(&header, &png, 0)
                                        .map_err(|e| format!("frame inspect {e:?}"))?;
                                    consumer
                                        .submit(&verified, 0)
                                        .map_err(|e| format!("frame submit {e:?}"))?;
                                    (verified.into_pixels(), header["renderGraphVersion"].clone())
                                } else {
                                    let size = (job.width, job.height);
                                    if !pools.contains_key(&size) {
                                        // Engine retains three idle sizes under its 256 MiB budget.
                                        if pools.len() == 3 {
                                            return Err("frame size cache limit".into());
                                        }
                                        let pool = c
                                            .negotiate_pool(size.0, size.1)
                                            .map_err(|e| format!("frame pool {e:?}"))?;
                                        metrics.negotiations.fetch_add(1, Ordering::Relaxed);
                                        pools.insert(size, pool);
                                    }
                                    let pool = &pools[&size];
                                    pool.bind(&mut req);
                                    consumer = FrameConsumer::new(req.clone());
                                    let pending = pool
                                        .receive(c, &req)
                                        .map_err(|e| format!("frame receive {e:?}"))?;
                                    let graph = json!(pending.header().render_graph_version);
                                    let verified = pool
                                        .copy(c, pending, &consumer, 0)
                                        .map_err(|e| format!("frame copy {e:?}"))?
                                        .map_err(|e| format!("frame discard {e:?}"))?;
                                    consumer
                                        .submit(&verified, 0)
                                        .map_err(|e| format!("frame submit {e:?}"))?;
                                    (verified.into_pixels(), graph)
                                };
                                if graph != "cpu-mp4-v1" {
                                    return Err("real engine compositor required".into());
                                }
                                match job.evidence {
                                    Evidence::None => return Ok((pixels, Value::Null)),
                                    // Export checks revision, but never consumes a pixel digest.
                                    Evidence::Revision => {
                                        return Ok((pixels, json!({"revision":job.opened["revision"]})));
                                    }
                                    Evidence::Full => {}
                                }
                                let evidence = json!({"engineMedia":true,"graph":graph,"frame":job.frame,
                                "revision":job.opened["revision"],"sha256":sha256(&pixels),"width":job.width,"height":job.height,
                                "generation":job.generation,"transport":if job.f0 {"F0"}else{"F1"},"fallbackCount":0,
                                "connectionCreations":metrics.connections.load(Ordering::Relaxed),
                                "poolNegotiations":metrics.negotiations.load(Ordering::Relaxed),
                                "staleDiscarded":metrics.discarded.load(Ordering::Relaxed),
                                "requestMs":job.requested.elapsed().as_secs_f64()*1000.});
                                Ok((pixels, evidence))
                            })();
                            match attempt_result {
                                Ok(frame) => return Ok(frame),
                                Err(error) => {
                                    if job.generation != epoch.load(Ordering::Acquire) {
                                        return Err("superseded frame".into());
                                    }
                                    last = error;
                                    channel = None;
                                    pools.clear();
                                    if attempt == 0 {
                                        metrics.reconnects.fetch_add(1, Ordering::Relaxed);
                                    }
                                }
                            }
                        }
                        Err(format!("frame failed after one reconnect: {last}"))
                    })();
                    if job.generation != epoch.load(Ordering::Acquire) {
                        metrics.discarded.fetch_add(1, Ordering::Relaxed);
                        continue 'jobs;
                    }
                    let failed = result.is_err();
                    if done
                        .send(Decoded {
                            generation: job.generation,
                            frame: job.frame,
                            width: job.width,
                            height: job.height,
                            #[cfg(test)]
                            service_ms: job.requested.elapsed().as_secs_f64()*1000.,
                            requested: job.requested,
                            result,
                        })
                        .is_err()
                    {
                        break 'jobs;
                    }
                    if failed {
                        break;
                    }
                }
            }
        });
        Self {
            jobs: Some(tx),
            results: Some(results),
            future: Default::default(),
            latest,
            counters,
            thread: Some(thread),
        }
    }
    pub fn request(
        &self,
        frame: u64,
        width: u32,
        height: u32,
        f0: bool,
        opened: Value,
        timeline: Value,
    ) -> Result<u64> {
        self.stream(frame, width, height, f0, opened, timeline, frame + 1, Evidence::Full)
    }
    pub fn stream(
        &self,
        frame: u64,
        width: u32,
        height: u32,
        f0: bool,
        opened: Value,
        timeline: Value,
        end: u64,
        evidence: Evidence,
    ) -> Result<u64> {
        let generation = NEXT_GENERATION.fetch_add(1, Ordering::AcqRel) + 1;
        self.latest.store(generation, Ordering::Release);
        self.jobs
            .as_ref()
            .ok_or("frame worker stopped")?
            .send(Job {
                generation,
                frame,
                width,
                height,
                f0,
                end,
                evidence,
                opened,
                timeline,
                requested: Instant::now(),
            })
            .map_err(|_| "frame worker stopped")?;
        Ok(generation)
    }
    pub fn cancel(&self) {
        self.latest.store(0, Ordering::Release);
    }
    pub fn poll(&self) -> Option<Decoded> {
        self.due(u64::MAX)
    }
    pub fn due(&self, clock: u64) -> Option<Decoded> {
        let mut future = self.future.borrow_mut();
        let mut due = None;
        while let Some(frame) = future
            .take()
            .or_else(|| self.results.as_ref()?.try_recv().ok())
        {
            if frame.generation == self.latest.load(Ordering::Acquire) {
                if frame.frame > clock {
                    *future = Some(frame);
                    break;
                }
                if due.replace(frame).is_some() {
                    self.counters.discarded.fetch_add(1, Ordering::Relaxed);
                }
                if clock == u64::MAX {
                    break;
                }
                continue;
            }
            self.counters.discarded.fetch_add(1, Ordering::Relaxed);
        }
        due
    }
    pub fn wait(&self, generation: u64) -> Result<Decoded> {
        self.wait_for_frame(generation, None, Duration::from_secs(35))
    }

    pub(super) fn wait_for_frame(
        &self,
        generation: u64,
        export_frame: Option<u64>,
        limit: Duration,
    ) -> Result<Decoded> {
        loop {
            let started = Instant::now();
            let frame = self.results.as_ref().unwrap().recv_timeout(limit).map_err(|error| {
                let Some(frame) = export_frame else {
                    return "frame worker timeout".to_owned();
                };
                let reason = match error {
                    mpsc::RecvTimeoutError::Timeout => "frame worker timeout",
                    mpsc::RecvTimeoutError::Disconnected => "frame worker stopped",
                };
                format!(
                    "{reason} stage=export_wait_frame frame={frame} generation={generation} elapsed_ms={}",
                    started.elapsed().as_millis()
                )
            })?;
            if frame.generation == generation && generation == self.latest.load(Ordering::Acquire) {
                return Ok(frame);
            }
            self.counters.discarded.fetch_add(1, Ordering::Relaxed);
        }
    }
}
impl Drop for FrameWorker {
    fn drop(&mut self) {
        self.cancel();
        self.jobs.take();
        self.results.take();
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}
#[cfg(test)]
pub(super) fn idle_worker(generation: u64) -> (FrameWorker, mpsc::Sender<Decoded>) {
    let (tx, results) = mpsc::channel();
    let worker = FrameWorker {
        jobs: None,
        results: Some(results),
        future: Default::default(),
        latest: Arc::new(AtomicU64::new(generation)),
        counters: Arc::new(Counters::default()),
        thread: None,
    };
    (worker, tx)
}

#[test]
fn cancel_invalidates_generation() {
    let (worker, _sender) = idle_worker(3);
    worker.cancel();
    assert_eq!(worker.latest.load(Ordering::Acquire), 0);
}

#[test]
fn stale_generation_never_applies() {
    let (worker, tx) = idle_worker(3);
    for generation in [1, 3, 2] {
        tx.send(Decoded {
            generation,
            frame: generation,
            width: 1,
            height: 1,
            service_ms: 0.,
            requested: Instant::now(),
            result: Ok((vec![0; 4], json!({}))),
        })
        .unwrap();
    }
    assert_eq!(worker.poll().unwrap().frame, 3);
    assert!(worker.poll().is_none());
    assert_eq!(worker.counters.discarded.load(Ordering::Relaxed), 2);
}

#[test]
fn due_keeps_future_and_drops_obsolete_frames() {
    let (tx, results) = mpsc::sync_channel(RESULT_CAPACITY);
    let worker = FrameWorker {
        jobs: None,
        results: Some(results),
        future: Default::default(),
        latest: Arc::new(AtomicU64::new(7)),
        counters: Arc::new(Counters::default()),
        thread: None,
    };
    let send = |generation, frame| {
        tx.send(Decoded {
            generation,
            frame,
            width: 1,
            height: 1,
            service_ms: 0.,
            requested: Instant::now(),
            result: Ok((vec![0; 4], Value::Null)),
        })
        .unwrap()
    };
    for n in 10..14 {
        send(7, n);
    }
    assert!(worker.due(9).is_none());
    assert_eq!(worker.due(12).unwrap().frame, 12);
    assert!(worker.due(12).is_none());
    worker.cancel();
    worker.latest.store(8, Ordering::Release);
    send(8, 2);
    assert_eq!(worker.due(2).unwrap().frame, 2);
    assert!(worker.due(13).is_none());
}

#[test]
fn sequential_requests_do_not_follow_ui_skips() {
    let (tx, rx) = mpsc::channel();
    let worker = FrameWorker {
        jobs: Some(tx),
        results: None,
        future: Default::default(),
        latest: Arc::new(AtomicU64::new(0)),
        counters: Default::default(),
        thread: None,
    };
    let generation = worker
        .stream(30, 960, 540, false, Value::Null, Value::Null, 35, Evidence::None)
        .unwrap();
    let job = rx.recv().unwrap();
    assert_eq!(job.generation, generation);
    assert_eq!(job.frames().collect::<Vec<_>>(), [30, 31, 32, 33, 34]);
    assert!(rx.try_recv().is_err());
}
