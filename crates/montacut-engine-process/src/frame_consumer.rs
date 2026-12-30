//! The verified object owns its pixels. A caller must check again at submission.
use crate::frame_channel::{adler, crc, pixel, seed};
use montacut_protocol::*;
use serde_json::{Value, json};

#[derive(Debug, PartialEq, Eq)]
pub enum Discard {
    Session,
    Connection,
    Revision,
    Seek,
    Clock,
    Media,
    View,
    Display,
    Pool,
    Superseded,
    Target,
    Scrub,
    Diagnostic,
    Early,
    Expired,
    Late,
    Metadata,
    Digest,
    Png,
    Pixels,
}
use Discard::*;
type Decision<T> = Result<T, Discard>;
pub struct Verified {
    pub(crate) header: FrameReady,
    pub(crate) copied_ns: u64,
    pub(crate) rgba: Vec<u8>,
}
impl Verified {
    /// Local completion on the shared Darwin monotonic clock.
    pub fn copied_ns(&self) -> u64 {
        self.copied_ns
    }
    pub fn into_pixels(self) -> Vec<u8> {
        self.rgba
    }
    pub fn pixels(&self) -> &[u8] {
        &self.rgba
    }
}
pub struct FrameConsumer {
    pub current: FrameRequest,
    pub direction: i8,
    last: Option<(Generation, Generation, Signed)>,
}
impl FrameConsumer {
    pub fn new(current: FrameRequest) -> Self {
        Self {
            current,
            direction: 1,
            last: None,
        }
    }
    pub(crate) fn check(&self, h: &FrameReady, now: u64) -> Decision<()> {
        let r = &self.current;
        macro_rules! check {
            ($why:ident, $($field:ident),+) => {
                if $(h.$field != r.$field)||+ {
                    return Err(Discard::$why);
                }
            };
        }
        check!(Session, session_id, session_generation);
        check!(Connection, connection_generation);
        check!(Revision, revision);
        check!(Seek, seek_generation);
        check!(Clock, clock_generation);
        check!(Media, media_generation);
        check!(View, view_id, view_generation);
        check!(Display, display_options_hash);
        check!(Pool, pool_id, pool_generation, transport);

        if r.render_mode == RenderMode::Still && r.timeline_frame != h.timeline_frame {
            return Err(Target);
        }
        if r.render_mode == RenderMode::Scrub && r.frame_request_id != h.frame_request_id {
            return Err(Scrub);
        }
        if r.frame_request_id != h.frame_request_id {
            return Err(Superseded);
        }
        let reason = if r.render_mode == RenderMode::Diagnostic {
            Diagnostic
        } else {
            Metadata
        };
        if r.validate(h.duration.rate_num.get(), h.duration.rate_den.get())
            .is_err()
            || h.timeline_frame != r.timeline_frame
            || h.pts != r.pts
            || h.present_at_ns != r.present_at_ns
            || h.source_mode_actual != r.source_mode
            || h.source_width != r.width
            || h.source_height != r.height
            || h.duration.value.0 != 1
            || (h.transport == Transport::F0 && h.allocation_bytes != h.valid_bytes)
            || h.proxy_generation.is_some()
            || !matches!(h.render_graph_version.as_str(), "pattern-v1" | "cpu-mp4-v1")
            || h.clock_id != "engine-monotonic"
            || h.color_primaries != "bt709"
            || h.transfer_function != "srgb"
            || h.matrix_coefficients != "identity"
            || h.color_range != "full"
            || h.color_transform_id != "srgb-v1"
            || !(h.warnings.is_empty()
                || h.transport == Transport::F1 && h.warnings == [json!("read.delayed")])
        {
            return Err(reason);
        }
        let last = self
            .last
            .filter(|(s, c, _)| (*s, *c) == (r.seek_generation, r.clock_generation))
            .map(|(_, _, t)| t);
        if h.render_mode != r.render_mode
            || h.quality != r.quality
            || h.source_mode_requested != r.source_mode
            || h.width != r.width
            || h.height != r.height
            || h.branch_id != r.branch_id
            || h.validate().is_err()
        {
            return Err(reason);
        }
        let context = Presentation {
            request: r,
            now_ns: now,
            superseded: false,
            expired: false,
            diagnostic_match: true,
            direction: self.direction,
            last_displayed: last,
        };
        match h.disposition(&context) {
            Disposition::Display => Ok(()),
            Disposition::Hold => Err(Early),
            Disposition::Stale if r.render_mode == RenderMode::Playback => {
                if last.is_some_and(|t| {
                    if self.direction < 0 {
                        h.timeline_frame > t
                    } else {
                        h.timeline_frame < t
                    }
                }) {
                    Err(Late)
                } else {
                    Err(Expired)
                }
            }
            Disposition::Stale => Err(reason),
        }
    }
    /// Verify stale state before hashing, parsing PNG or reserving decoded rows.
    pub fn inspect(&self, header: &Value, payload: &[u8], now: u64) -> Decision<Verified> {
        if self.current.transport != Transport::F0
            || payload.is_empty()
            || payload.len() > MessageKind::Png.max()
        {
            return Err(Metadata);
        }
        if header.get("type").and_then(Value::as_str) != Some("frame.ready") {
            return Err(Metadata);
        }
        let h: FrameReady = serde_json::from_value(header.clone()).map_err(|_| Metadata)?;
        self.check(&h, now)?;
        let mut expected = json!(h);
        expected["payloadDigest"] = header["payloadDigest"].clone();
        if expected != *header || h.valid_bytes.0 != payload.len() as u64 {
            return Err(Metadata);
        }
        if header["payloadDigest"] != sha256(payload) {
            return Err(Digest);
        }
        let rgba = decode_png(
            &self.current,
            payload,
            h.render_graph_version == "pattern-v1",
        )?;
        Ok(Verified {
            header: h,
            rgba,
            copied_ns: crate::frame_channel::now().0,
        })
    }
    /// Recheck the current target and clock immediately before simulated display.
    pub fn submit(&mut self, v: &Verified, now: u64) -> Decision<()> {
        self.check(&v.header, now)?;
        if v.header.render_mode == RenderMode::Playback {
            self.last = Some((
                v.header.seek_generation,
                v.header.clock_generation,
                v.header.timeline_frame,
            ));
        }
        Ok(())
    }
}

fn number(b: &[u8]) -> u32 {
    u32::from_be_bytes(b.try_into().unwrap())
}
fn take<'a>(input: &mut &'a [u8], n: usize) -> Decision<&'a [u8]> {
    let (a, b) = input.split_at_checked(n).ok_or(Png)?;
    *input = b;
    Ok(a)
}
fn chunk<'a>(data: &mut &'a [u8], tag: &[u8; 4]) -> Decision<&'a [u8]> {
    let n = number(take(data, 4)?) as usize;
    let block = take(data, n.checked_add(4).ok_or(Png)?)?;
    if &block[..4] != tag || crc(block) != number(take(data, 4)?) {
        return Err(Png);
    }
    Ok(&block[4..])
}
fn decode_png(r: &FrameRequest, mut bytes: &[u8], pattern: bool) -> Decision<Vec<u8>> {
    if take(&mut bytes, 8)? != b"\x89PNG\r\n\x1a\n" {
        return Err(Png);
    }
    let h = chunk(&mut bytes, b"IHDR")?;
    if h.len() != 13 || h[8..] != [8, 6, 0, 0, 0] {
        return Err(Png);
    }
    let (w, y) = (number(&h[..4]), number(&h[4..8]));
    layout(w, y).map_err(|_| Png)?;
    if (w, y) != (r.width, r.height) {
        return Err(Png);
    }
    let mut z = chunk(&mut bytes, b"IDAT")?;
    if !chunk(&mut bytes, b"IEND")?.is_empty() || !bytes.is_empty() || take(&mut z, 2)? != [120, 1]
    {
        return Err(Png);
    }
    let row = 1 + 4 * w as usize;
    let limit = row * y as usize;
    if z.len() != limit + 5 * limit.div_ceil(65535) + 4 {
        return Err(Png);
    }
    let mut raw = Vec::with_capacity(limit);
    while raw.len() < limit {
        let b = take(&mut z, 5)?;
        let n = u16::from_le_bytes([b[1], b[2]]);
        let left = limit - raw.len();
        if b[0] != u8::from(left <= 65535)
            || n as usize != left.min(65535)
            || !n != u16::from_le_bytes([b[3], b[4]])
        {
            return Err(Png);
        }
        raw.extend_from_slice(take(&mut z, n as usize)?)
    }
    if number(z) != adler(&raw) {
        return Err(Pixels);
    }
    let key = seed(r);
    for (y, line) in raw.chunks_exact_mut(row).enumerate() {
        if line[0] != 0 {
            return Err(Png);
        }
        for (x, p) in line[1..].chunks_exact(4).enumerate() {
            if pattern && p != pixel(&key, x as u32, y as u32) {
                return Err(Pixels);
            }
        }
    }
    for i in 0..y as usize {
        raw.copy_within(i * row + 1..(i + 1) * row, i * (row - 1))
    }
    raw.truncate(limit - y as usize);
    Ok(raw)
}
