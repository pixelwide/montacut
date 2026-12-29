use crate::{
    auth::{Active, State},
    bootstrap::uuid,
    frame_channel::{self, now},
    shared_memory::{Mapping, PAGE},
};
use ErrorCode::*;
use montacut_protocol::*;
use serde_json::{Value, json};
use std::{
    collections::{HashMap, VecDeque},
    os::fd::OwnedFd,
    sync::atomic::Ordering,
    time::{Duration, Instant},
};
#[derive(Default)]
pub(crate) struct Pools {
    active: Option<Pool>,
    draining: Option<Pool>,
    cached: Vec<Pool>,
    generation: u64,
    pub rights: Vec<OwnedFd>,
    render: Option<Render>,
    order: VecDeque<UuidV7>,
    ledger: HashMap<UuidV7, (LeaseMessage, TransitionAck)>,
}
struct Render {
    request: FrameRequest,
    duration: RationalTime,
    begin: Unsigned,
    slot: usize,
    row: usize,
    key: [u8; 32],
    hit: bool,
    media_job: Option<std::thread::JoinHandle<Check<Vec<u8>>>>,
    media_pixels: Option<Vec<u8>>,
}
struct Slot {
    map: Mapping,
    state: BufferState,
    generation: u64,
    lease: Option<LeaseKey>,
    pattern: Option<[u8; 32]>,
    granted: Option<(Unsigned, Instant)>,
}
struct Pool {
    offer: PoolOffer,
    until: Option<Instant>,
    slots: Vec<Slot>,
    sync: Mapping,
    cursor: usize,
    slow: bool,
}
fn parse<T: serde::de::DeserializeOwned + serde::Serialize>(v: &Value) -> Check<T> {
    let t: T = serde_json::from_value(v.clone()).map_err(|_| InvalidArgument)?;
    if json!(t) != *v {
        return Err(InvalidArgument);
    }
    Ok(t)
}
impl Pool {
    fn busy(&self) -> bool {
        self.slots.iter().any(|s| s.state != BufferState::Free)
    }
    fn matches(&self, id: &Uuid, g: Generation) -> bool {
        self.offer.pool_id == *id && self.offer.pool_generation == g
    }
    fn reserve(&mut self, r: FrameRequest, duration: RationalTime) -> Check<Render> {
        let o = &self.offer;
        if self.until.is_some()
            || r.pool_id.as_ref() != Some(&o.pool_id)
            || r.pool_generation != Some(o.pool_generation)
            || (r.width, r.height) != (o.width, o.height)
        {
            return Err(BufferOwnershipError);
        }
        let i = (0..3)
            .map(|n| (self.cursor + n) % 3)
            .find(|&i| self.slots[i].state == BufferState::Free)
            .ok_or(Busy)?;
        let slot = &mut self.slots[i];
        slot.state = transition(slot.state, Signal::Reserve)?;
        slot.generation += 1;
        self.cursor = (i + 1) % 3;
        let key = frame_channel::seed(&r);
        Ok(Render {
            begin: now(),
            request: r,
            duration,
            slot: i,
            row: 0,
            key,
            hit: slot.pattern == Some(key),
            media_job: None,
            media_pixels: None,
        })
    }
    fn advance(&mut self, job: &mut Render) -> Option<Value> {
        let r = &job.request;
        let slot = &mut self.slots[job.slot];
        let l = &self.offer.layout;
        let stride = l.stride_bytes as usize;
        if !job.hit {
            // SAFETY: the event loop reserved this FREE slot. No acquire can succeed until publication.
            let bytes = unsafe { slot.map.writer() };
            let end = (job.row + 1_048_576 / stride).min(r.height as usize);
            for y in job.row..end {
                let line = &mut bytes[y * stride..(y + 1) * stride];
                let (pixels, padding) = line.split_at_mut(r.width as usize * 4);
                if let Some(rgba) = &job.media_pixels {
                    let offset = y * r.width as usize * 4;
                    pixels.copy_from_slice(&rgba[offset..offset + pixels.len()]);
                } else {
                    for (x, p) in pixels.chunks_exact_mut(4).enumerate() {
                        p.copy_from_slice(&frame_channel::pixel(&job.key, x as u32, y as u32))
                    }
                }
                padding.fill(0);
            }
            job.row = end;
            if end < r.height as usize {
                return None;
            }
            slot.pattern = Some(job.key);
        }
        let lease = LeaseKey {
            session_id: r.session_id.clone(),
            session_generation: r.session_generation,
            connection_generation: r.connection_generation,
            pool_id: self.offer.pool_id.clone(),
            pool_generation: self.offer.pool_generation,
            buffer_id: job.slot as u32,
            buffer_generation: Generation(slot.generation),
            lease_id: uuid(),
        };
        self.sync
            .signal(job.slot)
            .store(slot.generation, Ordering::Release);
        let written = now();
        slot.state = transition(slot.state, Signal::Publish).unwrap();
        slot.lease = Some(lease.clone());
        let mut h = frame_channel::metadata(r, job.duration.clone(), job.begin, written, job.hit);
        h.as_object_mut()
            .unwrap()
            .extend(json!(lease).as_object().unwrap().clone());
        h.as_object_mut()
            .unwrap()
            .extend(json!(l).as_object().unwrap().clone());
        h.as_object_mut().unwrap().extend(json!({"pixelFormat":PixelFormat::Rgba,"ownership":Ownership::Ready,"writeSignal":Unsigned(slot.generation),"releaseRequired":true,"readCompletionMode":ReadCompletionMode::CpuCopy,"readySentAtNs":now()}).as_object().unwrap().clone());
        if job.media_pixels.is_some() {
            h["renderGraphVersion"] = json!(crate::media::GRAPH);
        }
        if std::mem::take(&mut self.slow) {
            h["warnings"] = json!(["read.delayed"])
        }
        Some(h)
    }
    fn apply(&mut self, m: &LeaseMessage) -> Check<TransitionAck> {
        let id = &m.id;
        let slot = self
            .slots
            .get_mut(id.lease.buffer_id as usize)
            .ok_or(BufferOwnershipError)?;
        if let Some((_, time)) = m.completion {
            if time.0 == 0 || time.0 > now().0 || slot.granted.is_none_or(|(t, _)| time < t) {
                return Err(BufferOwnershipError);
            }
        }
        let state = m.next(slot.lease.as_ref().ok_or(BufferOwnershipError)?, slot.state)?;
        slot.granted = match state {
            BufferState::Reading | BufferState::InFlight => Some((now(), Instant::now())),
            _ => None,
        };
        slot.state = state;
        let ack = TransitionAck {
            lease: id.lease.clone(),
            operation_id: id.operation_id.clone(),
            transition: id.kind,
            state,
            accepted: true,
        };
        Ok(ack)
    }
}
impl Pools {
    pub fn expire(&mut self, now: Instant) {
        for pool in [&mut self.active, &mut self.draining].into_iter().flatten() {
            for slot in &mut pool.slots {
                if let Some((_, at)) = slot.granted.as_mut()
                    && now.saturating_duration_since(*at) >= Duration::from_secs(2)
                {
                    // A warning never changes the lease or makes a slot writable.
                    pool.slow = true;
                    *at = now;
                }
            }
        }
        if self.negotiation_expired(now) {
            self.active = None;
            self.rights.clear()
        }
    }
    pub fn negotiation_expired(&self, now: Instant) -> bool {
        self.active
            .as_ref()
            .and_then(|p| p.until)
            .is_some_and(|d| now >= d)
    }
    pub fn rendering(&self) -> bool {
        self.render.is_some()
    }
    /// A bounded row batch yields to lifecycle checks and other clients. Peer::step
    /// invalidates the pool on a session change before calling this method.
    pub fn advance(&mut self, state: &State) -> Option<Value> {
        let job = self.render.as_mut()?;
        let pool = self.active.as_mut().unwrap();
        if job.request.revision.0 != state.stream.revision {
            let slot = &mut pool.slots[job.slot];
            slot.state = transition(slot.state, Signal::CancelWrite).unwrap();
            slot.pattern = None;
            self.render = None;
            return Some(json!({"type":"error","error":{"code":RevisionConflict}}));
        }
        if let Some(worker) = &job.media_job {
            if !worker.is_finished() {
                return None;
            }
            match job.media_job.take().unwrap().join() {
                Ok(Ok(pixels)) => job.media_pixels = Some(pixels),
                result => {
                    let code = match result {
                        Ok(Err(code)) => code,
                        _ => InternalError,
                    };
                    let slot = &mut pool.slots[job.slot];
                    slot.state = transition(slot.state, Signal::CancelWrite).unwrap();
                    slot.pattern = None;
                    self.render = None;
                    return Some(json!({"type":"error","error":{"code":code}}));
                }
            }
        }
        let ready = pool.advance(job)?;
        self.render = None;
        Some(ready)
    }
    fn negotiate(&mut self, q: PoolRequest) -> Check<Value> {
        let layout = match q.validate() {
            Ok(layout) => layout,
            Err(code) => {
                if self.active.as_ref().is_some_and(|p| p.until.is_some()) {
                    self.active = None;
                }
                return Err(code);
            }
        };
        // A previously offered size may be superseded immediately. The only
        // old storage we keep is a pool with leases that have yet to complete.
        if self.active.as_ref().is_some_and(Pool::busy) {
            if self.draining.as_ref().is_some_and(Pool::busy) {
                return Err(Busy);
            }
            self.draining = self.active.take();
        }
        if let Some(previous) = self.active.take() {
            if previous.until.is_none() && !previous.busy() {
                if self.cached.len() == 2 { self.cached.remove(0); }
                self.cached.push(previous);
            }
        }
        self.rights.clear();
        let total = layout.allocation_bytes.0 * 3
            + PAGE as u64
            + self
                .draining
                .as_ref()
                .map_or(0, |p| p.offer.layout.allocation_bytes.0 * 3 + PAGE as u64);
        let total = total + self.cached.iter().map(|p| p.offer.layout.allocation_bytes.0 * 3 + PAGE as u64).sum::<u64>();
        if total > 256 * 1024 * 1024 {
            return Err(Busy);
        }
        self.generation += 1;
        let offer = PoolOffer {
            pool_id: uuid(),
            pool_generation: Generation(self.generation),
            width: q.width,
            height: q.height,
            format: q.format,
            layout,
            pixel_handle_indices: [0, 1, 2],
            sync_handle_index: 3,
        };
        let mut slots = Vec::new();
        let mut rights = Vec::new();
        for _ in 0..3 {
            let (map, fd) = Mapping::allocate(offer.layout.allocation_bytes.0 as usize)
                .map_err(|_| CapabilityUnavailable)?;
            slots.push(Slot {
                map,
                state: BufferState::Free,
                generation: 0,
                lease: None,
                pattern: None,
                granted: None,
            });
            rights.push(fd);
        }
        let (sync, fd) = Mapping::allocate(PAGE).map_err(|_| CapabilityUnavailable)?;
        rights.push(fd);
        self.rights = rights;
        let response = json!(offer);
        self.active = Some(Pool {
            offer,
            until: Some(Instant::now() + Duration::from_secs(2)),
            slots,
            sync,
            cursor: 0,
            slow: false,
        });
        Ok(response)
    }
    pub fn handle(&mut self, state: &State, a: &Active, v: &Value) -> Check<Value> {
        let (role, scopes, owner) = state.authority(a);
        if !owner || role != Role::OwnerUi || !scopes.contains(&Scope::PreviewRead) {
            return Err(PermissionDenied);
        }
        if state.stream.document.is_none() {
            return Err(SessionNotOpen);
        }
        self.expire(Instant::now());
        match v["type"].as_str() {
            Some("frame.pool.request") => self.negotiate(parse(v)?),
            Some("frame.pool.accept") => {
                let accept: PoolAccept = parse(v)?;
                let p = self.active.as_mut().ok_or(BufferOwnershipError)?;
                if p.until.is_none() || !p.matches(&accept.pool_id, accept.pool_generation) {
                    self.active = None;
                    return Err(BufferOwnershipError);
                }
                p.until = None;
                Ok(
                    json!({"type":"frame.pool.accepted","poolId":accept.pool_id,"poolGeneration":accept.pool_generation}),
                )
            }
            Some("frame.request") => {
                let (r, d) = frame_channel::validate(state, a, v)?;
                if let Some(index) = self.cached.iter().position(|p| r.pool_id.as_ref() == Some(&p.offer.pool_id)
                    && r.pool_generation == Some(p.offer.pool_generation)) {
                    if self.active.as_ref().is_some_and(Pool::busy) { return Err(Busy); }
                    let restored = self.cached.remove(index);
                    if let Some(previous) = self.active.replace(restored) {
                        if previous.until.is_none() { self.cached.push(previous); }
                    }
                }
                let mut render = self
                    .active
                    .as_mut()
                    .ok_or(BufferOwnershipError)?
                    .reserve(r, d)?;
                let doc = &state.stream.document.as_ref().unwrap().raw;
                if crate::media::enabled(doc) {
                    render.hit = false;
                    let doc = doc.clone();
                    let request = render.request.clone();
                    match std::thread::Builder::new()
                        .spawn(move || crate::media::render(&doc, &request))
                    {
                        Ok(worker) => render.media_job = Some(worker),
                        Err(_) => {
                            let slot = &mut self.active.as_mut().unwrap().slots[render.slot];
                            slot.state = transition(slot.state, Signal::CancelWrite)?;
                            slot.pattern = None;
                            return Err(Busy);
                        }
                    }
                }
                self.render = Some(render);
                Ok(Value::Null)
            }
            Some("frame.acquire" | "frame.release" | "frame.submitted" | "frame.discard") => {
                let m: LeaseMessage = match parse(v) {
                    Ok(m) => m,
                    Err(e) => {
                        for pool in [&mut self.active, &mut self.draining] {
                            if pool
                                .as_ref()
                                .is_some_and(|p| json!(p.offer.pool_id) == v["poolId"])
                            {
                                *pool = None
                            }
                        }
                        return Err(e);
                    }
                };
                let l = &m.id.lease;
                if self
                    .ledger
                    .get(&m.id.operation_id)
                    .is_some_and(|(old, _)| old == &m)
                {
                    return Ok(json!(self.ledger[&m.id.operation_id].1));
                }
                let target = if self
                    .active
                    .as_ref()
                    .is_some_and(|p| p.matches(&l.pool_id, l.pool_generation))
                {
                    &mut self.active
                } else {
                    &mut self.draining
                };
                let p = target
                    .as_mut()
                    .filter(|p| p.matches(&l.pool_id, l.pool_generation))
                    .ok_or(BufferOwnershipError)?;
                let result = if self.ledger.contains_key(&m.id.operation_id) {
                    Err(BufferOwnershipError)
                } else {
                    p.apply(&m).map(|ack| {
                        let id = m.id.operation_id.clone();
                        if self.order.len() == 4096 {
                            self.ledger.remove(&self.order.pop_front().unwrap());
                        }
                        self.order.push_back(id.clone());
                        self.ledger.insert(id, (m, ack.clone()));
                        json!(ack)
                    })
                };
                if result.is_err() {
                    *target = None
                }
                if self.draining.as_ref().is_some_and(|p| !p.busy()) {
                    self.draining = None
                }
                result
            }
            _ => Err(CapabilityUnavailable),
        }
    }
}
