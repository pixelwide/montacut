use crate::*;
pub const MIB: usize = 1024 * 1024;
pub const MAX_DEPTH: usize = 64;
pub const MAX_BATCH: usize = 1024;
pub const MAX_PIXELS: u64 = 8_847_360;
pub const SLOT_BYTES: u64 = 36 * 1024 * 1024;
pub const MAX_DIMENSION: u32 = 4096;
pub const LEDGER_ENTRIES: usize = 65536;
pub const LEDGER_BYTES: usize = 128 * MIB;
pub const LEDGER_SECONDS: u32 = 86400;
pub const RECOVERY_QUEUE: (usize, usize, u32) = (1024, 8 * MIB, 3);
pub const POOL_SLOTS: usize = 3;
pub const MAX_POOL_BYTES: usize = 256 * MIB;
pub const BOOTSTRAP_BYTES: usize = 128 * MIB;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MessageKind {
    PreAuth,
    Request,
    Response,
    Event,
    Chunk,
    Snapshot,
    Header,
    Png,
}

impl MessageKind {
    pub const fn max(self) -> usize {
        match self {
            Self::PreAuth => 16384,
            Self::Request | Self::Chunk => MIB,
            Self::Response => 4 * MIB,
            Self::Event => 256 * 1024,
            Self::Snapshot => BOOTSTRAP_BYTES,
            Self::Header => 65536,
            Self::Png => 64 * MIB,
        }
    }
    pub fn check(self, len: usize) -> Check {
        if len == 0 {
            return Err(ErrorCode::InvalidArgument);
        }
        if len > self.max() {
            return Err(if matches!(self, Self::Chunk | Self::Snapshot) {
                ErrorCode::BootstrapTooLarge
            } else {
                ErrorCode::MessageTooLarge
            });
        }
        Ok(())
    }
}

wire!(Limits {
    pub pre_auth_bytes: u32,
    pub request_bytes: u32,
    pub response_bytes: u32,
    pub event_bytes: u32,
    pub chunk_bytes: u32,
    pub bootstrap_bytes: u32,
    pub frame_header_bytes: u32,
    pub png_bytes: u32,
    pub max_depth: u32,
    pub batch_count: u32,
    pub queries: u32,
    pub pending_edits: u32,
    pub queue: u32,
    pub clients: u32,
    pub max_dimension: u32,
    pub max_pixels: u32,
    pub slot_bytes: u32,
    pub ledger_entries: u32,
    pub ledger_bytes: u32,
    pub ledger_ttl_seconds: u32,
    pub startup_seconds: u32,
    pub auth_seconds: u32,
    pub query_seconds: u32,
    pub edit_seconds: u32,
    pub bootstrap_seconds: u32,
    pub job_seconds: u32,
    pub heartbeat_seconds: u32,
    pub silence_seconds: u32,
    pub idle_seconds: u32,
    pub control_seconds: u32,
    pub png_seconds: u32,
});
pub const LIMITS: Limits = Limits {
    pre_auth_bytes: 16384,
    request_bytes: MIB as u32,
    response_bytes: 4 * MIB as u32,
    event_bytes: 262144,
    chunk_bytes: MIB as u32,
    bootstrap_bytes: BOOTSTRAP_BYTES as u32,
    frame_header_bytes: 65536,
    png_bytes: 64 * MIB as u32,
    max_depth: 64,
    batch_count: 1024,
    queries: 16,
    pending_edits: 1,
    queue: 32,
    clients: 8,
    max_dimension: MAX_DIMENSION,
    max_pixels: MAX_PIXELS as u32,
    slot_bytes: SLOT_BYTES as u32,
    ledger_entries: 65536,
    ledger_bytes: LEDGER_BYTES as u32,
    ledger_ttl_seconds: LEDGER_SECONDS,
    startup_seconds: 10,
    auth_seconds: 3,
    query_seconds: 5,
    edit_seconds: 10,
    bootstrap_seconds: 30,
    job_seconds: 5,
    heartbeat_seconds: 5,
    silence_seconds: 15,
    idle_seconds: 5,
    control_seconds: 10,
    png_seconds: 15,
};

pub fn encode_control(kind: MessageKind, data: &[u8]) -> Check<Vec<u8>> {
    kind.check(data.len())?;
    decode::<Object>(data)?;
    let mut out = (data.len() as u32).to_be_bytes().to_vec();
    out.extend(data);
    Ok(out)
}
/// Incremental control decoder. Each emitted item is one verified object.
pub struct Decoder {
    kind: MessageKind,
    buf: Vec<u8>,
    expected: usize,
    body: bool,
}

impl Decoder {
    pub fn new(kind: MessageKind) -> Self {
        Self {
            kind,
            buf: vec![],
            expected: 4,
            body: false,
        }
    }
    pub fn finish(&self) -> Check {
        require(self.buf.is_empty() && !self.body)
    }
    /// Drop the decoder on any error. A rejected length is never reserved.
    pub fn feed(&mut self, mut bytes: &[u8]) -> Check<Vec<Vec<u8>>> {
        let mut out = vec![];
        while !bytes.is_empty() {
            let n = (self.expected - self.buf.len()).min(bytes.len());
            self.buf.extend(&bytes[..n]);
            bytes = &bytes[n..];
            if self.buf.len() == self.expected {
                if !self.body {
                    let len = u32::from_be_bytes(self.buf[..].try_into().unwrap()) as usize;
                    self.buf.clear();
                    self.kind.check(len)?;
                    self.expected = len;
                    self.body = true;
                } else {
                    decode::<Object>(&self.buf)?;
                    out.push(std::mem::take(&mut self.buf));
                    self.expected = 4;
                    self.body = false;
                }
            }
        }
        Ok(out)
    }
}

#[derive(Debug, PartialEq)]
pub struct FrameHeader {
    pub kind: u8,
    pub header_len: u32,
    pub payload_len: u32,
}

pub fn frame_header(b: &[u8]) -> Check<FrameHeader> {
    require(b.len() >= 9 && (1..=4).contains(&b[0]))?;
    let header_len = u32::from_be_bytes(b[1..5].try_into().unwrap());
    let payload_len = u32::from_be_bytes(b[5..9].try_into().unwrap());
    MessageKind::Header.check(header_len as usize)?;
    if b[0] == 2 {
        MessageKind::Png.check(payload_len as usize)?
    } else {
        require(payload_len == 0)?
    }
    Ok(FrameHeader {
        kind: b[0],
        header_len,
        payload_len,
    })
}
pub const MAX_UNAUTHORIZED: usize = 16;
pub const AUTH_FAILURES: (u32, u32, u32) = (5, 10, 30);
pub const RESULT_RESERVATION: usize = 256 * 1024;
pub const REVIEW_BUDGET: (u32, usize, usize) = (600, 128, 16 * MIB);
pub const POOL_BUDGET: (usize, usize) = (1, 1);
pub const RESIZE_MS: u32 = 150;
pub const POOL_TIMEOUT_MS: u32 = 2000;
pub const READ_WARNING_MS: u32 = 2000;
pub const ACK_RETRY_MS: u32 = 500;
pub const ACK_RETRIES: u32 = 1;
pub const ACK_DEADLINE_MS: u32 = 2000;
pub const RENDER_BUDGET: (usize, usize, usize, u32) = (1, 4, 256, 86400);
pub const CONVERSION_TTL_SECONDS: u32 = 300;
pub const MAX_ACTIVE_CONVERSIONS: usize = 1;
pub const MAX_CONCURRENT_BOOTSTRAPS: usize = 1;
