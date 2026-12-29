use crate::*;

message!(FrameRequest, "frame.request", {
    pub frame_request_id: UuidV7,
    pub session_id: Uuid,
    pub session_generation: Generation,
    pub connection_generation: Generation,
    pub revision: Revision,
    pub seek_generation: Generation,
    pub clock_generation: Generation,
    pub media_generation: Generation,
    pub view_id: Uuid,
    pub view_generation: Generation,
    pub timeline_frame: Signed,
    pub pts: RationalTime,
    pub present_at_ns: Option<Unsigned>,
    pub width: u32,
    pub height: u32,
    pub quality: Quality,
    pub source_mode: SourceMode,
    pub render_mode: RenderMode,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch_id: Option<String>,
    pub display_options_hash: String,
    pub transport: Transport,
    pub pool_id: Option<Uuid>,
    pub pool_generation: Option<Generation>,
});

message!(FrameReady, "frame.ready", {
    pub frame_id: Uuid,
    pub frame_request_id: UuidV7,
    pub session_id: Uuid,
    pub session_generation: Generation,
    pub connection_generation: Generation,
    pub revision: Revision,
    pub seek_generation: Generation,
    pub clock_generation: Generation,
    pub media_generation: Generation,
    pub view_id: Uuid,
    pub view_generation: Generation,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch_id: Option<String>,
    pub display_options_hash: String,
    pub timeline_frame: Signed,
    pub pts: RationalTime,
    pub duration: RationalTime,
    pub present_at_ns: Option<Unsigned>,
    pub render_started_at_ns: Unsigned,
    pub write_completed_at_ns: Unsigned,
    pub ready_sent_at_ns: Unsigned,
    pub clock_id: String,
    pub width: u32,
    pub height: u32,
    pub stride_bytes: Option<u32>,
    pub pixel_format: PixelFormat,
    pub valid_bytes: Unsigned,
    pub allocation_bytes: Unsigned,
    pub orientation: Orientation,
    pub color_primaries: String,
    pub transfer_function: String,
    pub matrix_coefficients: String,
    pub color_range: String,
    pub alpha_mode: AlphaMode,
    pub color_transform_id: String,
    pub transport: Transport,
    pub pool_id: Option<Uuid>,
    pub pool_generation: Option<Generation>,
    pub buffer_id: Option<u32>,
    pub buffer_generation: Option<Generation>,
    pub lease_id: Option<Uuid>,
    pub ownership: Ownership,
    pub write_complete: bool,
    pub write_signal: Option<Unsigned>,
    pub release_required: bool,
    pub read_completion_mode: ReadCompletionMode,
    pub source_mode_requested: SourceMode,
    pub source_mode_actual: SourceMode,
    pub source_width: u32,
    pub source_height: u32,
    pub render_mode: RenderMode,
    pub quality: Quality,
    pub proxy_generation: Option<Generation>,
    pub render_graph_version: String,
    pub cache_hit: bool,
    pub warnings: Vec<Value>,
});

choices!(Quality {
    Draft = "draft",
    Interactive = "interactive",
    Full = "full",
});

choices!(SourceMode {
    Original = "original",
    Proxy = "proxy",
    Auto = "auto",
});

choices!(RenderMode {
    Still = "still",
    Scrub = "scrub",
    Playback = "playback",
    Diagnostic = "diagnostic",
});

choices!(Transport {
    F0 = "f0",
    F1 = "f1",
});

choices!(PixelFormat {
    Rgba = "RGBA8_UNORM",
    Png = "PNG",
});

choices!(Orientation {
    TopLeft = "top_left",
});

choices!(AlphaMode {
    Straight = "straight",
});

choices!(Ownership {
    Ready = "READY",
    Inline = "INLINE",
});

choices!(ReadCompletionMode {
    CpuCopy = "cpu_copy",
    CpuBorrow = "cpu_borrow",
    GpuFence = "gpu_fence",
    Inline = "inline",
});

wire!(Layout {
    pub stride_bytes: u32,
    pub allocation_bytes: Unsigned,
    pub valid_bytes: Unsigned,
});

pub fn layout(w: u32, h: u32) -> Check<Layout> {
    require(
        (1..=MAX_DIMENSION).contains(&w)
            && (1..=MAX_DIMENSION).contains(&h)
            && u64::from(w) * u64::from(h) <= MAX_PIXELS,
    )?;
    let row = w * 4;
    let stride_bytes = row.next_multiple_of(256);
    let size = u64::from(stride_bytes) * u64::from(h);
    require(size <= SLOT_BYTES)?;
    Ok(Layout {
        stride_bytes,
        allocation_bytes: Unsigned(size),
        valid_bytes: Unsigned(size - u64::from(stride_bytes - row)),
    })
}

impl Layout {
    pub fn check_region(&self, offset: u64, size: u64) -> Check {
        require(
            self.valid_bytes.0 > 0
                && self.valid_bytes <= self.allocation_bytes
                && self.allocation_bytes.0 <= SLOT_BYTES,
        )?;
        require(
            offset
                .checked_add(self.allocation_bytes.0)
                .is_some_and(|end| end <= size),
        )
    }
}

impl FrameRequest {
    pub fn validate(&self, num: u32, den: u32) -> Check<Layout> {
        let l = layout(self.width, self.height)?;
        let shared = self.transport == Transport::F1;
        require(self.pool_id.is_some() == shared && self.pool_generation.is_some() == shared)?;
        require(self.render_mode != RenderMode::Playback || self.present_at_ns.is_some())?;
        if !self
            .pts
            .compare(&RationalTime::new(self.timeline_frame.0, num, den)?)
            .is_eq()
        {
            return Err(ErrorCode::InvalidTime);
        }
        Ok(l)
    }
}

impl FrameReady {
    pub fn validate(&self) -> Check {
        let l = layout(self.width, self.height)?;
        require(
            self.write_complete
                && self.duration.value.0 > 0
                && self.render_started_at_ns <= self.write_completed_at_ns
                && self.write_completed_at_ns <= self.ready_sent_at_ns,
        )?;
        require(self.render_mode != RenderMode::Playback || self.present_at_ns.is_some())?;
        match self.transport {
            Transport::F1 => require(
                self.pixel_format == PixelFormat::Rgba
                    && self.stride_bytes == Some(l.stride_bytes)
                    && self.valid_bytes == l.valid_bytes
                    && self.allocation_bytes == l.allocation_bytes
                    && self.pool_id.is_some()
                    && self.pool_generation.is_some()
                    && self.buffer_id.is_some_and(|b| b < 3)
                    && self.buffer_generation.is_some()
                    && self.lease_id.is_some()
                    && self.release_required
                    && self.ownership == Ownership::Ready
                    && self.read_completion_mode != ReadCompletionMode::Inline,
            ),
            Transport::F0 => require(
                self.pixel_format == PixelFormat::Png
                    && self.stride_bytes.is_none()
                    && self.pool_id.is_none()
                    && self.pool_generation.is_none()
                    && self.buffer_id.is_none()
                    && self.buffer_generation.is_none()
                    && self.lease_id.is_none()
                    && !self.release_required
                    && self.write_signal.is_none()
                    && self.ownership == Ownership::Inline
                    && self.read_completion_mode == ReadCompletionMode::Inline
                    && self.valid_bytes.0 > 0
                    && self.valid_bytes <= self.allocation_bytes
                    && self.allocation_bytes.0 <= MessageKind::Png.max() as u64,
            ),
        }
    }
}

message!(PoolRequest, "frame.pool.request", {
    pub width: u32,
    pub height: u32,
    pub format: PoolFormat,
});

message!(PoolOffer, "frame.pool.offer", {
    pub pool_id: Uuid,
    pub pool_generation: Generation,
    pub width: u32,
    pub height: u32,
    pub format: PoolFormat,
    #[serde(flatten)]
    pub layout: Layout,
    pub pixel_handle_indices: [u32;3],
    pub sync_handle_index: u32,
});

message!(PoolAccept, "frame.pool.accept", {
    pub pool_id: Uuid,
    pub pool_generation: Generation,
});

choices!(BufferState {
    Free = "FREE",
    Writing = "WRITING",
    Ready = "READY",
    Reading = "READING",
    InFlight = "IN_FLIGHT",
    Retired = "RETIRED",
});

#[derive(Debug, Clone, Copy)]
pub enum Signal {
    Reserve,
    Publish,
    CancelWrite,
    AcquireAck,
    DiscardAck,
    SubmitAck,
    CpuComplete,
    GpuComplete,
    Retire,
}

pub fn transition(state: BufferState, signal: Signal) -> Check<BufferState> {
    use BufferState::*;
    use Signal::*;
    Ok(match (state, signal) {
        (_, Retire) => Retired,
        (Free, Reserve) => Writing,
        (Writing, Publish) => Ready,
        (Ready, AcquireAck) => Reading,
        (Reading, SubmitAck) => InFlight,
        (Ready, DiscardAck)
        | (Writing, CancelWrite)
        | (Reading, CpuComplete)
        | (InFlight, GpuComplete) => Free,
        _ => return Err(ErrorCode::BufferOwnershipError),
    })
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LeaseKey {
    pub session_id: Uuid,
    pub session_generation: Generation,
    pub connection_generation: Generation,
    pub pool_id: Uuid,
    pub pool_generation: Generation,
    pub buffer_id: u32,
    pub buffer_generation: Generation,
    pub lease_id: Uuid,
}

choices!(CompletionKind {
    Cpu = "cpu",
    Gpu = "gpu",
});

choices!(TransitionKind {
    Acquire = "frame.acquire",
    Submitted = "frame.submitted",
    Release = "frame.release",
    Discard = "frame.discard",
});

#[derive(Debug, Clone, Eq, PartialEq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransitionId {
    #[serde(flatten)]
    pub lease: LeaseKey,
    pub operation_id: UuidV7,
    #[serde(rename = "type")]
    pub kind: TransitionKind,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(try_from = "Object", into = "Object")]
pub struct LeaseMessage {
    pub id: TransitionId,
    pub completion: Option<(CompletionKind, Unsigned)>,
}
impl TryFrom<Object> for LeaseMessage {
    type Error = &'static str;
    fn try_from(mut o: Object) -> Result<Self, Self::Error> {
        let kind = o.remove("completionKind");
        let time = o.remove("readCompletedAtNs");
        let id: TransitionId = serde_json::from_value(Value::Object(o)).map_err(|_| "lease")?;
        if id.lease.buffer_id >= 3 {
            return Err("slot");
        }
        let completion = match (id.kind, kind, time) {
            (TransitionKind::Release, Some(k), Some(t)) => Some((
                serde_json::from_value(k).map_err(|_| "kind")?,
                serde_json::from_value(t).map_err(|_| "time")?,
            )),
            (TransitionKind::Release, _, _) => return Err("missing completion"),
            (_, None, None) => None,
            _ => return Err("unexpected completion"),
        };
        Ok(Self { id, completion })
    }
}
impl From<LeaseMessage> for Object {
    fn from(m: LeaseMessage) -> Object {
        let mut o = serde_json::to_value(m.id)
            .unwrap()
            .as_object()
            .unwrap()
            .clone();
        if let Some((k, t)) = m.completion {
            o.insert("completionKind".into(), serde_json::json!(k));
            o.insert("readCompletedAtNs".into(), serde_json::json!(t));
        }
        o
    }
}

impl LeaseMessage {
    pub fn next(&self, current: &LeaseKey, state: BufferState) -> Check<BufferState> {
        require(current.buffer_id < 3)?;
        if &self.id.lease != current {
            return Err(ErrorCode::BufferOwnershipError);
        }
        transition(
            state,
            match (self.id.kind, self.completion) {
                (TransitionKind::Acquire, None) => Signal::AcquireAck,
                (TransitionKind::Submitted, None) => Signal::SubmitAck,
                (TransitionKind::Discard, None) => Signal::DiscardAck,
                (TransitionKind::Release, Some((CompletionKind::Cpu, _))) => Signal::CpuComplete,
                (TransitionKind::Release, Some((CompletionKind::Gpu, _))) => Signal::GpuComplete,
                _ => return Err(ErrorCode::BufferOwnershipError),
            },
        )
    }
}

message!(TransitionAck, "frame.ack", {
    #[serde(flatten)]
    pub lease: LeaseKey,
    pub operation_id: UuidV7,
    pub transition: TransitionKind,
    pub state: BufferState,
    pub accepted: bool,
});
pub struct Presentation<'a> {
    pub request: &'a FrameRequest,
    pub now_ns: u64,
    pub superseded: bool,
    pub expired: bool,
    pub diagnostic_match: bool,
    pub direction: i8,
    pub last_displayed: Option<Signed>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Disposition {
    Stale,
    Hold,
    Display,
}

impl FrameReady {
    /// Invoke before reading and again before presentation. Discarding a
    /// presentation never changes the lease.
    pub fn disposition(&self, c: &Presentation) -> Disposition {
        use Disposition::*;
        let r = c.request;
        if self.validate().is_err()
            || c.superseded
            || c.expired
            || self.session_id != r.session_id
            || self.session_generation != r.session_generation
            || self.connection_generation != r.connection_generation
            || self.revision != r.revision
            || self.seek_generation != r.seek_generation
            || self.clock_generation != r.clock_generation
            || self.media_generation != r.media_generation
            || self.view_id != r.view_id
            || self.view_generation != r.view_generation
            || self.display_options_hash != r.display_options_hash
            || self.pool_id != r.pool_id
            || self.pool_generation != r.pool_generation
            || self.transport != r.transport
            || self.branch_id != r.branch_id
            || self.render_mode != r.render_mode
            || self.width != r.width
            || self.height != r.height
            || self.quality != r.quality
            || self.source_mode_requested != r.source_mode
        {
            return Stale;
        }
        match r.render_mode {
            RenderMode::Still if self.timeline_frame != r.timeline_frame => Stale,
            RenderMode::Scrub if self.frame_request_id != r.frame_request_id => Stale,
            RenderMode::Diagnostic if !c.diagnostic_match => Stale,
            RenderMode::Playback => {
                let Some(start) = self.present_at_ns else {
                    return Stale;
                };
                if self.duration.value.0 <= 0
                    || c.last_displayed.is_some_and(|last| {
                        if c.direction < 0 {
                            self.timeline_frame > last
                        } else {
                            self.timeline_frame < last
                        }
                    })
                {
                    return Stale;
                }
                if c.now_ns < start.0 {
                    return Hold;
                }
                let elapsed =
                    i128::from(c.now_ns - start.0) * i128::from(self.duration.rate_num.get());
                let length = i128::from(self.duration.value.0)
                    * i128::from(self.duration.rate_den.get())
                    * 1_000_000_000;
                if elapsed >= length { Stale } else { Display }
            }
            _ => Display,
        }
    }
}

choices!(PoolFormat {
    Rgba8 = "RGBA8",
});

impl PoolRequest {
    pub fn validate(&self) -> Check<Layout> {
        layout(self.width, self.height)
    }
}

impl PoolOffer {
    pub fn validate(&self) -> Check {
        require(self.layout == layout(self.width, self.height)?)?;
        let mut handles = [
            self.pixel_handle_indices[0],
            self.pixel_handle_indices[1],
            self.pixel_handle_indices[2],
            self.sync_handle_index,
        ];
        handles.sort_unstable();
        require(handles == [0, 1, 2, 3])
    }
}

impl TransitionAck {
    pub fn matches_request(&self, id: &TransitionId) -> bool {
        self.lease == id.lease && self.operation_id == id.operation_id && self.transition == id.kind
    }
}
