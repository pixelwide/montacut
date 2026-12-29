//! Isolated CPU consumer. Mapping access never escapes an authenticated acquire.
use crate::{
    Error, Result,
    client::Client,
    frame_consumer::{Discard, FrameConsumer, Verified},
    require,
    shared_memory::{Mapping, PAGE},
};
use montacut_protocol::*;
use serde_json::json;
use std::{
    os::fd::OwnedFd,
    sync::atomic::Ordering,
    time::{SystemTime, UNIX_EPOCH},
};

pub struct ReadPool {
    offer: PoolOffer,
    pixels: Vec<Mapping>,
    sync: Mapping,
}
impl ReadPool {
    pub(crate) fn map(offer: PoolOffer, files: Vec<OwnedFd>) -> Result<Self> {
        offer.validate().map_err(Error::Remote)?;
        require(
            files.len() == 4
                && offer.pixel_handle_indices == [0, 1, 2]
                && offer.sync_handle_index == 3,
        )?;
        let mut pixels = vec![];
        for f in &files[..3] {
            pixels.push(Mapping::readonly(
                f,
                offer.layout.allocation_bytes.0 as usize,
            )?)
        }
        let sync = Mapping::readonly(&files[3], PAGE)?;
        for i in 0..3 {
            require(sync.signal(i).load(Ordering::Acquire) == 0)?;
        }
        Ok(Self {
            offer,
            pixels,
            sync,
        })
    }
    pub fn offer(&self) -> &PoolOffer {
        &self.offer
    }
    pub fn bind(&self, r: &mut FrameRequest) {
        r.transport = Transport::F1;
        r.pool_id = Some(self.offer.pool_id.clone());
        r.pool_generation = Some(self.offer.pool_generation);
        r.width = self.offer.width;
        r.height = self.offer.height;
    }
    pub fn accept(&self, c: &mut Client) -> Result<()> {
        let a = PoolAccept {
            pool_id: self.offer.pool_id.clone(),
            pool_generation: self.offer.pool_generation,
        };
        let reply = c.request(json!(a))?;
        require(
            reply
                == json!({"type":"frame.pool.accepted","poolId":a.pool_id,"poolGeneration":a.pool_generation}),
        )
    }
    fn validate(&self, h: &FrameReady) -> Result<LeaseKey> {
        h.validate().map_err(Error::Remote)?;
        require(
            h.transport == Transport::F1
                && h.pool_id.as_ref() == Some(&self.offer.pool_id)
                && h.pool_generation == Some(self.offer.pool_generation)
                && (h.width, h.height) == (self.offer.width, self.offer.height)
                && h.read_completion_mode == ReadCompletionMode::CpuCopy
                && h.write_signal.map(|x| x.0) == h.buffer_generation.map(|g| g.0)
                && h.write_signal.is_some_and(|v| v.0 > 0),
        )?;
        Ok(LeaseKey {
            session_id: h.session_id.clone(),
            session_generation: h.session_generation,
            connection_generation: h.connection_generation,
            pool_id: self.offer.pool_id.clone(),
            pool_generation: self.offer.pool_generation,
            buffer_id: h.buffer_id.unwrap(),
            buffer_generation: h.buffer_generation.unwrap(),
            lease_id: h.lease_id.clone().unwrap(),
        })
    }
    pub fn receive(&self, c: &mut Client, r: &FrameRequest) -> Result<Pending> {
        let (v, png) = c.frame_request(r)?;
        let h: FrameReady = serde_json::from_value(v.clone()).map_err(|_| Error::InvalidMessage)?;
        require(png.is_empty() && v == json!(h))?;
        let lease = self.validate(&h)?;
        Ok(Pending { header: h, lease })
    }
    /// The second check is FrameConsumer::submit, on private bytes after release.
    pub fn copy(
        &self,
        c: &mut Client,
        p: Pending,
        consumer: &FrameConsumer,
        now: u64,
    ) -> Result<std::result::Result<Verified, Discard>> {
        self.copy_delayed(c, p, consumer, now, std::time::Duration::ZERO)
    }
    /// Exercise a slow CPU reader while holding the acquired lease.
    pub fn copy_delayed(
        &self,
        c: &mut Client,
        p: Pending,
        consumer: &FrameConsumer,
        now: u64,
        delay: std::time::Duration,
    ) -> Result<std::result::Result<Verified, Discard>> {
        let l = self.validate(&p.header)?;
        require(l == p.lease)?;
        if let Err(why) = consumer.check(&p.header, now) {
            c.transition(&p.message(TransitionKind::Discard))?;
            return Ok(Err(why));
        }
        c.transition(&p.message(TransitionKind::Acquire))?;
        if !delay.is_zero() {
            std::thread::sleep(delay)
        }
        let i = l.buffer_id as usize;
        if self.sync.signal(i).load(Ordering::Acquire) != l.buffer_generation.0 {
            c.retire_frame();
            return Err(Error::InvalidMessage);
        }
        let mut rgba = Vec::with_capacity((p.header.width * p.header.height * 4) as usize);
        let row = p.header.width as usize * 4;
        let stride = self.offer.layout.stride_bytes as usize;
        // SAFETY: exact lease granted above, validated immutable layout, no other
        // command can use this channel until all shared borrows end.
        let mut clean = true;
        for line in unsafe { self.pixels[i].reader() }.chunks_exact(stride) {
            rgba.extend_from_slice(&line[..row]);
            clean &= line[row..].iter().all(|b| *b == 0);
        }
        let copied = monotonic_ns();
        c.transition(&p.message(TransitionKind::Release))?;
        require(clean)?;
        Ok(Ok(Verified {
            header: p.header,
            rgba,
            copied_ns: copied,
        }))
    }
}
pub fn monotonic_ns() -> u64 {
    crate::frame_channel::now().0
}
pub struct Pending {
    header: FrameReady,
    lease: LeaseKey,
}
impl Pending {
    pub fn header(&self) -> &FrameReady {
        &self.header
    }
    pub fn gpu_complete(&self) -> LeaseMessage {
        let mut m = self.message(TransitionKind::Release);
        m.completion = Some((CompletionKind::Gpu, Unsigned(monotonic_ns())));
        m
    }
    pub fn message(&self, kind: TransitionKind) -> LeaseMessage {
        let ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_millis() as u64;
        let completion = match kind {
            TransitionKind::Release => Some((CompletionKind::Cpu, Unsigned(monotonic_ns()))),
            _ => None,
        };
        LeaseMessage {
            id: TransitionId {
                lease: self.lease.clone(),
                operation_id: UuidV7::from_parts(ms, crate::sys::random()).unwrap(),
                kind,
            },
            completion,
        }
    }
}
/// Full comparison is deliberately outside the timed transfer.
pub fn matches_pattern(request: &FrameRequest, rgba: &[u8]) -> bool {
    let key = crate::frame_channel::seed(request);
    rgba.len() == (request.width * request.height * 4) as usize
        && rgba.chunks_exact(4).enumerate().all(|(i, p)| {
            let w = request.width as usize;
            p == crate::frame_channel::pixel(&key, (i % w) as u32, (i / w) as u32)
        })
}
