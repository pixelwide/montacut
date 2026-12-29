use crate::*;

choices!(ClientKind {
    Ui = "ui",
    Tool = "tool",
    Ai = "ai",
    Mcp = "mcp",
    Observer = "observer",
});

choices!(Source {
    Ui = "ui",
    Ai = "ai",
    Mcp = "mcp",
    Tool = "tool",
});

choices!(Platform {
    Macos = "macos",
});

choices!(AuthKind {
    Token = "token",
    Grant = "grant",
});

message!(ClientHello, "client.hello", {
    pub request_id: UuidV7,
    pub protocol_version: ProtocolVersion,
    pub min_protocol_version: ProtocolVersion,
    pub client_id: Uuid,
    /// A requested client kind carries no authority.
    pub client_kind: ClientKind,
    pub client_version: SemVer,
    pub platform: Platform,
    pub required_capabilities: Vec<Capability>,
    pub optional_capabilities: Vec<Capability>,
    pub auth_kind: AuthKind,
    pub client_nonce: Credential,
    pub expected_engine_instance_id: Uuid,
    pub credential: Credential,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resume_session_id: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resume_generation: Option<Generation>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_sequence: Option<Sequence>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_revision: Option<Revision>,
});

message!(ServerHello, "server.hello", {
    pub request_id: UuidV7,
    pub protocol_version: ProtocolVersion,
    pub engine_version: SemVer,
    pub engine_instance_id: Uuid,
    pub connection_id: Uuid,
    pub connection_generation: Generation,
    #[serde(deserialize_with = "nullable")]
    pub session_id: Option<Uuid>,
    #[serde(deserialize_with = "nullable")]
    pub session_generation: Option<Generation>,
    pub capabilities: Vec<Capability>,
    pub disabled_capabilities: Vec<DisabledCapability>,
    pub granted_scopes: Vec<Scope>,
    pub limits: Limits,
    pub clock: Object,
    pub requires_bootstrap: bool,
    pub token_expires_at: String,
    pub role: Role,
    pub server_nonce: Credential,
    pub server_proof: Credential,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub issued_credential: Option<Credential>,
});

message!(CommandEnvelope, "command.execute", {
    pub protocol_version: ProtocolVersion,
    pub request_id: UuidV7,
    pub command_id: UuidV7,
    #[serde(deserialize_with = "nullable")]
    pub session_id: Option<Uuid>,
    #[serde(deserialize_with = "nullable")]
    pub session_generation: Option<Generation>,
    pub client_id: Uuid,
    #[serde(deserialize_with = "nullable")]
    pub base_revision: Option<Revision>,
    pub kind: String,
    pub args: Object,
    pub source: Source,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gesture_id: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub correlation_id: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expected_media_generation: Option<Generation>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub submitted_at: Option<String>,
});

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Category {
    Query,
    Preview,
    Mutation,
    Batch,
    History,
    Persistence,
    Lifecycle,
    JobStart,
    JobCancel,
    SessionControl,
}
/// Common command registry. Only explicitly registered effects are allowed.

pub fn category(kind: &str) -> Check<Category> {
    use Category::*;
    Ok(match kind {
        "media.add"
        | "clip.insert"
        | "clip.overwrite"
        | "clip.move"
        | "clip.move_many"
        | "clip.duplicate"
        | "clip.trim_edge"
        | "clip.roll"
        | "clip.split"
        | "clip.delete"
        | "timeline.range_delete"
        | "track.add"
        | "track.mute"
        | "track.solo"
        | "track.export_enabled"
        | "marker.add"
        | "marker.remove"
        | "clip.audio_mix"
        | "subtitle.update"
        | "review.apply"
        | "effect.add"
        | "effect.update"
        | "effect.remove" => Mutation,
        "history.undo" | "history.redo" => History,
        "command.batch" | "alignment.apply" => Batch,
        "project.open" | "project.close" | "project.recover" => Lifecycle,
        "project.save" | "project.save_as" => Persistence,
        "analysis.sound_alignment" | "render.start" | "proxy.start" => JobStart,
        "job.cancel" => JobCancel,
        "session.heartbeat" | "auth.renew" => SessionControl,
        "frame.request" | "preview.evaluate" => Preview,
        "session.bootstrap" | "command.status" | "project.get" | "job.list" | "job.get"
        | "effect.catalog" => Query,
        _ => return Err(ErrorCode::InvalidArgument),
    })
}

impl CommandEnvelope {
    pub fn validate_source(&self, kind: ClientKind) -> Check {
        require(matches!(
            (self.source, kind),
            (Source::Ui, ClientKind::Ui)
                | (Source::Tool, ClientKind::Tool)
                | (Source::Ai, ClientKind::Ai)
                | (Source::Mcp, ClientKind::Mcp)
        ))
    }
    pub fn validate(&self) -> Check<Category> {
        require(Self::kind_syntax(&self.kind))?;
        let c = category(&self.kind)?;
        if self.kind == "project.open" && self.session_id.is_none() {
            require(self.session_generation.is_none() && self.base_revision.is_none())?
        } else {
            require(self.session_id.is_some() && self.session_generation.is_some())?;
            if !matches!(
                c,
                Category::Query | Category::JobCancel | Category::SessionControl
            ) {
                require(self.base_revision.is_some())?
            }
        }
        if self.kind == "command.batch" {
            let a = self
                .args
                .get("commands")
                .and_then(Value::as_array)
                .ok_or(ErrorCode::InvalidArgument)?;
            require((1..=MAX_BATCH).contains(&a.len()))?;
            for sub in a {
                require(
                    sub["kind"].as_str().and_then(|s| category(s).ok()) == Some(Category::Mutation)
                        && sub["args"].is_object(),
                )?
            }
        }
        Ok(c)
    }
    /// Hash only validated edit semantics. The caller supplies typed defaults in args.
    pub fn semantic_hash(&self) -> Check<String> {
        self.validate()?;
        digest(&serde_json::json!({
            "sessionId": self.session_id,
            "sessionGeneration": self.session_generation,
            "clientId": self.client_id,
            "baseRevision": self.base_revision,
            "kind": self.kind,
            "args": self.args,
            "expectedMediaGeneration": self.expected_media_generation
        }))
    }
}

choices!(Outcome {
    Committed = "Committed",
    Rejected = "Rejected",
    ReviewPending = "ReviewPending",
});

wire!(ReviewInfo {
    pub review_id: Uuid,
    pub base_revision: Revision,
    pub plan_hash: String,
    pub summary: String,
    pub affected: Object,
    pub expires_at: String,
    pub required_scope: Scope,
});

message!(CommandResult, "command.result", {
    pub request_id: UuidV7,
    pub command_id: UuidV7,
    #[serde(deserialize_with = "nullable")]
    pub session_id: Option<Uuid>,
    #[serde(deserialize_with = "nullable")]
    pub session_generation: Option<Generation>,
    pub outcome: Outcome,
    #[serde(deserialize_with = "nullable")]
    pub base_revision: Option<Revision>,
    pub previous_revision: Option<Revision>,
    pub new_revision: Option<Revision>,
    #[serde(deserialize_with = "nullable")]
    pub current_revision: Option<Revision>,
    pub sequence: Option<Sequence>,
    pub changed: bool,
    pub replayed: bool,
    pub affected: Object,
    pub created_ids: Object,
    pub undo_unit_id: Option<Uuid>,
    pub review: Option<ReviewInfo>,
    pub job_id: Option<Uuid>,
    pub warnings: Vec<Value>,
    pub error: Option<StructuredError>,
});

impl CommandResult {
    pub fn validate(&self) -> Check {
        let active = self.session_id.is_some();
        if !active {
            require(
                self.outcome == Outcome::Rejected
                    && self.new_revision.is_none()
                    && self.sequence.is_none(),
            )?
        }
        require(
            active == self.session_generation.is_some()
                && active == self.current_revision.is_some(),
        )?;
        require(
            self.error.is_some() == (self.outcome == Outcome::Rejected)
                && self.review.is_some() == (self.outcome == Outcome::ReviewPending),
        )?;
        if self.changed {
            require(
                active
                    && self.outcome == Outcome::Committed
                    && self.new_revision.is_some()
                    && self.sequence.is_some()
                    && self.new_revision <= self.current_revision,
            )?;
            let previous = self.previous_revision.ok_or(ErrorCode::InvalidArgument)?;
            require(previous.0.checked_add(1) == self.new_revision.map(|r| r.0))?;
        } else {
            require(
                self.undo_unit_id.is_none()
                    && self.new_revision.is_none()
                    && self.sequence.is_none(),
            )?
        }
        Ok(())
    }
}

message!(StateEvent, "state.event", {
    pub session_id: Uuid,
    pub session_generation: Generation,
    pub sequence: Sequence,
    pub event_kind: String,
    pub from_revision: Revision,
    pub to_revision: Revision,
    pub command_id: Option<UuidV7>,
    pub origin_client_id: Option<Uuid>,
    pub delta: Option<Object>,
    pub invalidations: Vec<Value>,
    pub requires_bootstrap: bool,
    pub emitted_at_ns: Unsigned,
});

#[derive(Debug, PartialEq, Eq)]
pub enum EventOrder {
    Apply,
    Duplicate,
    Gap,
    RevisionMismatch,
}

impl StateEvent {
    /// The caller matches session and generation before applying an event.
    pub fn classify(&self, last: Sequence, current: Revision) -> EventOrder {
        if self.sequence == last {
            EventOrder::Duplicate
        } else if last.0.checked_add(1) != Some(self.sequence.0) {
            EventOrder::Gap
        } else if self.from_revision != current
            || self.to_revision < current
            || self.to_revision.0 - current.0 > 1
        {
            EventOrder::RevisionMismatch
        } else {
            EventOrder::Apply
        }
    }
}
// Proposed message name. latestSequence is the latest confirmed event.

message!(Heartbeat, "session.heartbeat", {
    pub session_id: Uuid,
    pub session_generation: Generation,
    pub latest_sequence: Sequence,
    pub revision: Revision,
});

message!(BootstrapRequest, "session.bootstrap", {
    pub request_id: UuidV7,
});

message!(BootstrapBegin, "bootstrap.begin", {
    pub snapshot_id: Uuid,
    pub revision: Revision,
    pub sequence: Sequence,
    pub total_bytes: Unsigned,
    pub chunk_count: u32,
});

// The original BootstrapBegin remains constructible by M06-01 callers.
// Session transports require the additional correlation fields on the same wire tag.
message!(SessionBootstrapBegin, "bootstrap.begin", {
    pub request_id: UuidV7,
    pub session_id: Uuid,
    pub session_generation: Generation,
    pub snapshot_id: Uuid,
    pub revision: Revision,
    pub sequence: Sequence,
    pub total_bytes: Unsigned,
    pub chunk_count: u32,
});

message!(BootstrapBarrier, "bootstrap.barrier", {
    pub session_id: Uuid,
    pub session_generation: Generation,
    pub sequence: Sequence,
});

message!(BootstrapChunk, "bootstrap.chunk", {
    pub snapshot_id: Uuid,
    pub index: u32,
    pub data: Vec<Object>,
});

message!(BootstrapEnd, "bootstrap.end", {
    pub snapshot_id: Uuid,
    pub total_bytes: Unsigned,
    pub digest: String,
});
/// Return bytes only after verification. The caller owns session generation
/// and projection-specific reference checks.

pub fn assemble(
    begin: &BootstrapBegin,
    chunks: &[BootstrapChunk],
    end: &BootstrapEnd,
) -> Check<Vec<u8>> {
    require(
        begin.snapshot_id == end.snapshot_id
            && begin.total_bytes == end.total_bytes
            && chunks.len() == begin.chunk_count as usize
            && !chunks.is_empty(),
    )?;
    if begin.total_bytes.0 > BOOTSTRAP_BYTES as u64 {
        return Err(ErrorCode::BootstrapTooLarge);
    }
    let mut bytes = vec![b'['];
    let mut ids = std::collections::HashSet::new();
    for (i, chunk) in chunks.iter().enumerate() {
        require(chunk.index as usize == i && chunk.snapshot_id == begin.snapshot_id)?;
        MessageKind::Chunk.check(canonical(chunk)?.len())?;
        for record in &chunk.data {
            if let Some(id) = record.get("id") {
                let id = id.as_str().ok_or(ErrorCode::InvalidArgument)?;
                require(ids.insert((record.get("kind").and_then(Value::as_str), id)))?;
            }
            let entry = canonical(record)?;
            if bytes.len() > 1 {
                bytes.push(b',')
            }
            MessageKind::Snapshot.check(bytes.len() + entry.len() + 1)?;
            bytes.extend(entry);
        }
    }
    bytes.push(b']');
    require(bytes.len() as u64 == end.total_bytes.0 && sha256(&bytes) == end.digest)?;
    Ok(bytes)
}

impl ClientHello {
    pub fn negotiate(
        &self,
        min: ProtocolVersion,
        max: ProtocolVersion,
        available: &[Capability],
    ) -> Check<(ProtocolVersion, Vec<Capability>, Vec<DisabledCapability>)> {
        let version = negotiate_version(self.min_protocol_version, self.protocol_version, min, max)
            .ok_or(ErrorCode::ProtocolIncompatible)?;
        let (enabled, disabled) = negotiate_capabilities(
            &self.required_capabilities,
            &self.optional_capabilities,
            available,
        )?;
        Ok((version, enabled, disabled))
    }
}

impl CommandEnvelope {
    /// A registry lookup is explicit: syntactically valid unknown names cannot execute.
    pub fn kind_syntax(kind: &str) -> bool {
        let mut parts = kind.split('.');
        let valid = |p: &str| {
            p.starts_with(|c: char| c.is_ascii_lowercase())
                && p.bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
        };
        valid(parts.next().unwrap_or("")) && parts.next().is_some_and(valid) && parts.all(valid)
    }
}

impl StateEvent {
    pub fn classify_after(&self, previous: &StateEvent) -> Check<EventOrder> {
        require(
            self.session_id == previous.session_id
                && self.session_generation == previous.session_generation,
        )?;
        if self.sequence == previous.sequence {
            require(self == previous)?
        }
        Ok(self.classify(previous.sequence, previous.to_revision))
    }
}

impl Heartbeat {
    pub fn behind(&self, applied: Sequence) -> bool {
        self.latest_sequence > applied
    }
}

/// Verify generation and projection references before applying a complete snapshot.
/// Records without an id carry singleton metadata. References use {kind,id}.

pub fn verify_projection(
    generation: Generation,
    current: Generation,
    begin: &BootstrapBegin,
    chunks: &[BootstrapChunk],
    end: &BootstrapEnd,
) -> Check<Vec<u8>> {
    require(generation == current)?;
    let bytes = assemble(begin, chunks, end)?;
    let records = || chunks.iter().flat_map(|c| c.data.iter());
    let ids = records()
        .filter_map(|r| {
            Some((
                r.get("kind").and_then(Value::as_str),
                r.get("id")?.as_str()?,
            ))
        })
        .collect::<std::collections::HashSet<_>>();
    for row in records() {
        if let Some(refs) = row.get("refs") {
            for item in refs.as_array().ok_or(ErrorCode::InvalidArgument)? {
                let id = item["id"].as_str().ok_or(ErrorCode::InvalidArgument)?;
                require(ids.contains(&(item["kind"].as_str(), id)))?;
            }
        }
    }
    Ok(bytes)
}
