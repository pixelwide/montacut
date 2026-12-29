use crate::auth::{Active, State};
use montacut_protocol::*;
use serde_json::{Value, json};
use std::{
    sync::{
        OnceLock,
        atomic::{AtomicBool, Ordering},
    },
    thread::JoinHandle,
};

pub(crate) fn validate(
    state: &State,
    a: &Active,
    v: &Value,
) -> Check<(FrameRequest, RationalTime)> {
    use ErrorCode::*;
    if v["type"] != "frame.request" {
        return Err(CapabilityUnavailable);
    }
    let r: FrameRequest = serde_json::from_value(v.clone()).map_err(|_| InvalidArgument)?;
    if json!(r) != *v
        || r.display_options_hash.is_empty()
        || r.display_options_hash.len() > 128
        || !r
            .display_options_hash
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        || r.branch_id.as_ref().is_some_and(|s| {
            matches!(s.as_str(), "" | "." | "..")
                || s.len() > 128
                || !s
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        })
    {
        return Err(InvalidArgument);
    }
    if r.session_id != state.identity.session_id
        || r.session_generation != state.identity.session_generation
        || r.connection_generation != state.generation(a)
    {
        return Err(SessionGenerationMismatch);
    }
    if !state.authority(a).1.contains(&Scope::PreviewRead) {
        return Err(PermissionDenied);
    }
    let doc = state.stream.document.as_ref().ok_or(SessionNotOpen)?;
    if r.revision.0 != state.stream.revision {
        return Err(RevisionConflict);
    }
    if crate::media::enabled(&doc.raw) && r.media_generation != doc.media_generation() {
        return Err(SessionGenerationMismatch);
    }
    let timeline = &doc.raw["timeline"];
    let rate = |k: &str| {
        timeline[k]
            .as_u64()
            .and_then(|n| u32::try_from(n).ok())
            .ok_or(InvalidTime)
    };
    let (num, den) = (rate("frameRateNum")?, rate("frameRateDen")?);
    r.validate(num, den)?;
    if r.timeline_frame.0 < 0
        || r.timeline_frame.0 as u64 >= timeline["durationFrames"].as_u64().ok_or(InvalidTime)?
    {
        return Err(InvalidTime);
    }

    Ok((r, RationalTime::new(1, num, den)?))
}

// Delivery identity deliberately stays out of the pattern and the one-entry cache.
pub(crate) fn seed(r: &FrameRequest) -> [u8; 32] {
    sha256_bytes(
        &canonical(&(
            &r.session_id,
            r.session_generation,
            r.revision,
            &r.branch_id,
            r.media_generation,
            r.timeline_frame,
            r.width,
            r.height,
            r.quality,
            r.source_mode,
            &r.display_options_hash,
            "srgb-v1",
        ))
        .unwrap(),
    )
}
fn table() -> [u32; 256] {
    std::array::from_fn(|i| {
        let mut c = i as u32;
        for _ in 0..8 {
            c = (c >> 1) ^ if c & 1 != 0 { 0xedb88320 } else { 0 }
        }
        c
    })
}
pub(crate) fn crc(bytes: &[u8]) -> u32 {
    static TABLE: OnceLock<[u32; 256]> = OnceLock::new();
    let t = TABLE.get_or_init(table);
    !bytes
        .iter()
        .fold(!0u32, |c, b| (c >> 8) ^ t[((c as u8) ^ b) as usize])
}
pub(crate) fn adler(data: &[u8]) -> u32 {
    let (mut a, mut b) = (1u32, 0u32);
    for block in data.chunks(5552) {
        for &x in block {
            a += x as u32;
            b += a
        }
        a %= 65521;
        b %= 65521
    }
    (b << 16) | a
}
fn chunk(out: &mut Vec<u8>, tag: &[u8; 4], data: &[u8]) {
    out.extend((data.len() as u32).to_be_bytes());
    let start = out.len();
    out.extend(tag);
    out.extend(data);
    out.extend(crc(&out[start..]).to_be_bytes());
}
pub(crate) fn pixel(key: &[u8; 32], x: u32, y: u32) -> [u8; 4] {
    let offset = (x as usize % 10) * 3;
    [
        key[offset].wrapping_add(x as u8),
        key[offset + 1].wrapping_add(y as u8),
        key[offset + 2] ^ ((x ^ y) as u8),
        255,
    ]
}
pub(crate) fn encode(r: &FrameRequest, key: &[u8; 32]) -> Vec<u8> {
    // layout() and the request time checks precede all dimension-based allocations.
    let mut raw = Vec::with_capacity(((4 * r.width + 1) * r.height) as usize);
    for y in 0..r.height {
        raw.push(0);
        for x in 0..r.width {
            raw.extend_from_slice(&pixel(key, x, y))
        }
    }
    encode_raw(r, &raw)
}
pub(crate) fn encode_rgba(r: &FrameRequest, rgba: &[u8]) -> Vec<u8> {
    let mut raw = Vec::with_capacity(rgba.len() + r.height as usize);
    for line in rgba.chunks_exact(r.width as usize * 4) {
        raw.push(0);
        raw.extend_from_slice(line);
    }
    encode_raw(r, &raw)
}
fn encode_raw(r: &FrameRequest, raw: &[u8]) -> Vec<u8> {
    let mut z = Vec::with_capacity(raw.len() + 6 + 5 * raw.len().div_ceil(65535));
    z.extend([0x78, 1]);
    for (index, block) in raw.chunks(65535).enumerate() {
        let n = block.len() as u16;
        z.push(u8::from(index + 1 == raw.len().div_ceil(65535)));
        z.extend(n.to_le_bytes());
        z.extend((!n).to_le_bytes());
        z.extend_from_slice(block)
    }
    z.extend(adler(&raw).to_be_bytes());
    let mut png = Vec::with_capacity(z.len() + 57);
    png.extend(b"\x89PNG\r\n\x1a\n");
    let mut ihdr = r.width.to_be_bytes().to_vec();
    ihdr.extend(r.height.to_be_bytes());
    ihdr.extend([8, 6, 0, 0, 0]);
    chunk(&mut png, b"IHDR", &ihdr);
    chunk(&mut png, b"IDAT", &z);
    chunk(&mut png, b"IEND", &[]);
    png
}
pub(crate) struct Entry {
    pub revision: u64,
    key: [u8; 32],
    pub bytes: Vec<u8>,
    digest: String,
}
pub(crate) struct Output {
    pub entry: Entry,
    pub header: Value,
}
pub(crate) type Job = JoinHandle<Check<Output>>;
pub(crate) fn now() -> Unsigned {
    // SAFETY: this Darwin monotonic clock has a common origin across processes.
    unsafe {
        let mut ts: libc::timespec = std::mem::zeroed();
        assert_eq!(libc::clock_gettime(libc::CLOCK_MONOTONIC_RAW, &mut ts), 0);
        Unsigned(ts.tv_sec as u64 * 1_000_000_000 + ts.tv_nsec as u64)
    }
}
// One global renderer. The event loop only polls completion and writes bounded slices.
pub(crate) fn start(
    r: FrameRequest,
    duration: RationalTime,
    old: &mut Option<Entry>,
    doc: Value,
) -> Check<Job> {
    static BUSY: AtomicBool = AtomicBool::new(false);
    if BUSY.swap(true, Ordering::AcqRel) {
        return Err(ErrorCode::Busy);
    }
    let cached = old.take();
    // Capturing the permit also releases it if thread creation fails.
    struct Permit;
    impl Drop for Permit {
        fn drop(&mut self) {
            BUSY.store(false, Ordering::Release);
        }
    }
    let permit = Permit;
    std::thread::Builder::new()
        .spawn(move || {
            let _permit = permit;
            render(r, duration, cached, doc)
        })
        .map_err(|_| ErrorCode::Busy)
}

fn render(
    r: FrameRequest,
    duration: RationalTime,
    cached: Option<Entry>,
    doc: Value,
) -> Check<Output> {
    let begin = now();
    let key = seed(&r);
    let real = crate::media::enabled(&doc);
    let hit = !real && cached.as_ref().is_some_and(|e| e.key == key);
    let entry = if let Some(entry) = cached.filter(|_| hit) {
        entry
    } else {
        let bytes = if real {
            encode_rgba(&r, &crate::media::render(&doc, &r)?)
        } else {
            encode(&r, &key)
        };
        Entry {
            revision: r.revision.0,
            key,
            digest: sha256(&bytes),
            bytes,
        }
    };
    let written = now();
    let mut h = metadata(&r, duration, begin, written, hit);
    let size = Unsigned(entry.bytes.len() as u64);
    h["validBytes"] = json!(size);
    h["allocationBytes"] = json!(size);
    h["payloadDigest"] = json!(entry.digest);
    if real {
        h["renderGraphVersion"] = json!(crate::media::GRAPH);
    }
    Ok(Output { entry, header: h })
}
pub(crate) fn metadata(
    r: &FrameRequest,
    duration: RationalTime,
    begin: Unsigned,
    written: Unsigned,
    hit: bool,
) -> Value {
    let mut h = json!(r);
    h["type"] = json!("frame.ready");
    h.as_object_mut().unwrap().remove("sourceMode");
    let size = Unsigned(0);
    let details = json!({
        "frameId": crate::bootstrap::uuid(),
        "duration": duration, "renderStartedAtNs": begin, "writeCompletedAtNs": written, "readySentAtNs": now(),
        "clockId": "engine-monotonic",
        "strideBytes": null,
        "pixelFormat": "PNG", "validBytes": size, "allocationBytes": size, "orientation": "top_left",
        "colorPrimaries": "bt709", "transferFunction": "srgb", "matrixCoefficients": "identity",
        "colorRange": "full", "alphaMode": "straight",
        "colorTransformId": "srgb-v1",
        "bufferId": null, "bufferGeneration": null, "leaseId": null,
        "ownership": "INLINE", "writeComplete": true, "writeSignal": null,
        "releaseRequired": false, "readCompletionMode": "inline",
        "sourceModeRequested": r.source_mode, "sourceModeActual": r.source_mode,
        "sourceWidth": r.width, "sourceHeight": r.height,
        "proxyGeneration": null, "renderGraphVersion": "pattern-v1",
        "cacheHit": hit, "warnings": []
    });
    h.as_object_mut()
        .unwrap()
        .extend(details.as_object().unwrap().clone());
    h
}
