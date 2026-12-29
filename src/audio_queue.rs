//! AudioToolbox PCM output. Callback only returns free buffers; it never decodes or reads pipes.
use std::{ffi::c_void, sync::mpsc};
type QueueRef = *mut c_void;
#[repr(C)]
struct Format {
    rate: f64,
    id: u32,
    flags: u32,
    bytes_packet: u32,
    frames_packet: u32,
    bytes_frame: u32,
    channels: u32,
    bits: u32,
    reserved: u32,
}
#[repr(C)]
struct Buffer {
    capacity: u32,
    data: *mut c_void,
    size: u32,
    user: *mut c_void,
    packet_capacity: u32,
    descriptions: *mut c_void,
    packet_count: u32,
}
#[repr(C)]
#[derive(Default)]
struct Smpte {
    subframes: i16,
    divisor: i16,
    counter: u32,
    kind: u32,
    flags: u32,
    hours: i16,
    minutes: i16,
    seconds: i16,
    frames: i16,
}
#[repr(C)]
#[derive(Default)]
struct Timestamp {
    sample: f64,
    host: u64,
    scalar: f64,
    word: u64,
    smpte: Smpte,
    flags: u32,
    reserved: u32,
}
#[link(name = "AudioToolbox", kind = "framework")]
unsafe extern "C" {
    fn AudioQueueNewOutput(
        format: *const Format,
        callback: unsafe extern "C" fn(*mut c_void, QueueRef, *mut Buffer),
        user: *mut c_void,
        runloop: *mut c_void,
        mode: *const c_void,
        flags: u32,
        queue: *mut QueueRef,
    ) -> i32;
    fn AudioQueueAllocateBuffer(queue: QueueRef, size: u32, buffer: *mut *mut Buffer) -> i32;
    fn AudioQueueEnqueueBuffer(
        queue: QueueRef,
        buffer: *mut Buffer,
        n: u32,
        descs: *const c_void,
    ) -> i32;
    fn AudioQueueStart(queue: QueueRef, time: *const Timestamp) -> i32;
    fn AudioQueueStop(queue: QueueRef, immediate: bool) -> i32;
    fn AudioQueueDispose(queue: QueueRef, immediate: bool) -> i32;
    fn AudioQueueGetCurrentTime(
        queue: QueueRef,
        timeline: *mut c_void,
        time: *mut Timestamp,
        discontinuity: *mut bool,
    ) -> i32;
}
struct Callback {
    free: mpsc::SyncSender<usize>,
}
unsafe extern "C" fn callback(user: *mut c_void, _queue: QueueRef, buffer: *mut Buffer) {
    // SAFETY: Callback lives until synchronous AudioQueueDispose has stopped every callback.
    let state = unsafe { &*(user as *const Callback) };
    let _ = state.free.try_send(buffer as usize);
}
pub struct Queue {
    raw: QueueRef,
    state: Box<Callback>,
    free: mpsc::Receiver<usize>,
    started: bool,
}
// All access is serialized by StreamingState.queue; callback sees only its independent sender.
unsafe impl Send for Queue {}
impl Queue {
    pub fn new() -> Result<Self, String> {
        let (tx, rx) = mpsc::sync_channel(4);
        let mut state = Box::new(Callback { free: tx });
        let format = Format {
            rate: 48000.,
            id: u32::from_be_bytes(*b"lpcm"),
            flags: 4 | 8,
            bytes_packet: 4,
            frames_packet: 1,
            bytes_frame: 4,
            channels: 2,
            bits: 16,
            reserved: 0,
        };
        let mut raw = std::ptr::null_mut();
        // SAFETY: ASBD describes packed signed native little-endian interleaved PCM; callback and user outlive queue.
        let status = unsafe {
            AudioQueueNewOutput(
                &format,
                callback,
                (&mut *state as *mut Callback).cast(),
                std::ptr::null_mut(),
                std::ptr::null(),
                0,
                &mut raw,
            )
        };
        if status != 0 {
            return Err(format!("AudioQueueNewOutput {status}"));
        }
        let q = Self {
            raw,
            state,
            free: rx,
            started: false,
        };
        for _ in 0..4 {
            let mut buffer = std::ptr::null_mut();
            let status = unsafe { AudioQueueAllocateBuffer(raw, 3840, &mut buffer) };
            if status != 0 {
                return Err(format!("AudioQueueAllocateBuffer {status}"));
            }
            q.state
                .free
                .try_send(buffer as usize)
                .map_err(|_| "audio free buffers")?;
        }
        Ok(q)
    }
    pub fn enqueue(&mut self, pcm: &[u8]) -> Result<bool, String> {
        let Ok(raw) = self.free.try_recv() else {
            return Ok(false);
        };
        let buffer = raw as *mut Buffer;
        // SAFETY: callback/initial allocation handed ownership of this free buffer to us.
        unsafe {
            if pcm.len() > (*buffer).capacity as usize {
                return Err("audio buffer capacity".into());
            }
            std::ptr::copy_nonoverlapping(pcm.as_ptr(), (*buffer).data.cast(), pcm.len());
            (*buffer).size = pcm.len() as u32;
            let status = AudioQueueEnqueueBuffer(self.raw, buffer, 0, std::ptr::null());
            if status != 0 {
                return Err(format!("AudioQueueEnqueueBuffer {status}"));
            }
            if !self.started {
                let status = AudioQueueStart(self.raw, std::ptr::null());
                if status != 0 {
                    return Err(format!("AudioQueueStart {status}"));
                }
                self.started = true;
            }
        }
        Ok(true)
    }
    pub fn sample_time(&self) -> Option<u64> {
        let mut time = Timestamp::default();
        let mut discontinuity = false;
        let status = unsafe {
            AudioQueueGetCurrentTime(
                self.raw,
                std::ptr::null_mut(),
                &mut time,
                &mut discontinuity,
            )
        };
        (status == 0 && time.flags & 1 != 0 && time.sample.is_finite() && time.sample >= 0.)
            .then_some(time.sample as u64)
    }
}
impl Drop for Queue {
    fn drop(&mut self) {
        // SAFETY: synchronous dispose joins callbacks before state is freed. Caller serializes queue access.
        unsafe {
            AudioQueueStop(self.raw, true);
            AudioQueueDispose(self.raw, true);
        }
    }
}
