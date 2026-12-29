use montacut_protocol::*;
use serde_json::Value;
use std::time::{Duration, Instant};
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Mode {
    Syncing,
    Ready,
    ReadOnly,
}
pub struct Replica {
    pub(crate) mode: Mode,
    id: Uuid,
    generation: Generation,
    sequence: Sequence,
    revision: Revision,
    failures: u8,
    projection: Vec<u8>,
    previous: std::collections::BTreeMap<u64, (String, Option<UuidV7>, Revision)>,
    pending: Option<UuidV7>,
    connection: Option<Generation>,
    last: Instant,
}
impl Replica {
    pub fn new(id: Uuid, generation: Generation) -> Self {
        Self {
            mode: Mode::Syncing,
            id,
            generation,
            sequence: Sequence(0),
            revision: Revision(0),
            failures: 0,
            projection: vec![],
            previous: Default::default(),
            pending: None,
            connection: None,
            last: Instant::now(),
        }
    }
    pub fn mode(&self) -> Mode {
        self.mode
    }
    pub fn bytes(&self) -> &[u8] {
        &self.projection
    }
    /// A new bootstrap allocates a fresh transfer ID. Bind our complete
    /// canonical records to that ID before comparing the engine's wire digest.
    pub fn matches_snapshot(&self, snapshot: &Value, end: &BootstrapEnd) -> Check<bool> {
        if self.mode != Mode::Ready
            || snapshot["snapshotId"] != serde_json::json!(end.snapshot_id)
            || snapshot["sessionId"] != serde_json::json!(self.id)
            || snapshot["sessionGeneration"] != serde_json::json!(self.generation)
            || snapshot["sequence"] != serde_json::json!(self.sequence)
            || snapshot["revision"] != serde_json::json!(self.revision)
        {
            return Ok(false);
        }
        let mut rows: Vec<Value> =
            serde_json::from_slice(&self.projection).map_err(|_| ErrorCode::InvalidArgument)?;
        if rows.len() < 3 {
            return Err(ErrorCode::InvalidArgument);
        }
        rows[2]["snapshotId"] = snapshot["snapshotId"].clone();
        let bytes = canonical(&rows)?;
        Ok(bytes.len() as u64 == end.total_bytes.0 && sha256(&bytes) == end.digest)
    }
    pub fn can_submit(&self) -> bool {
        self.mode == Mode::Ready && self.pending.is_none()
    }
    /// Register before writing to the socket. A transport error leaves this ID outstanding.
    pub fn begin_command(&mut self, id: UuidV7) -> Check {
        if !self.can_submit() {
            return Err(ErrorCode::Busy);
        }
        self.pending = Some(id);
        Ok(())
    }
    /// Only the authenticated connection that supplied the last barrier may edit.
    pub fn submit_command(
        &mut self,
        c: &mut crate::client::Client,
        body: Value,
    ) -> crate::Result<Value> {
        use crate::{Error, require};
        require(
            self.can_submit()
                && self.connection == Some(c.hello.connection_generation)
                && c.hello.session_id.as_ref() == Some(&self.id)
                && body["type"] == "command.execute"
                && body["sessionId"] == serde_json::json!(self.id)
                && body["sessionGeneration"] == serde_json::json!(self.generation)
                && body["baseRevision"] == serde_json::json!(self.revision),
        )?;
        let id =
            serde_json::from_value(body["commandId"].clone()).map_err(|_| Error::InvalidMessage)?;
        self.begin_command(id).map_err(Error::Remote)?;
        let result = c.request(body);
        if result.is_err() {
            self.block()
        }
        result
    }
    pub fn pending_command(&self) -> Option<&UuidV7> {
        self.pending.as_ref()
    }
    /// Responses only acknowledge commands. The event stream owns the view.
    pub fn acknowledge(&mut self, result: &Value) -> Check {
        let id = self.pending.as_ref().ok_or(ErrorCode::InvalidArgument)?;
        if result["type"] != "command.result"
            || result["commandId"] != serde_json::json!(id)
            || result["sessionId"] != serde_json::json!(self.id)
            || result["sessionGeneration"] != serde_json::json!(self.generation)
            || result["changed"].as_bool().is_none()
        {
            self.block();
            return Err(ErrorCode::InvalidArgument);
        }
        if result["changed"] == true {
            let seq: Sequence = serde_json::from_value(result["sequence"].clone())
                .map_err(|_| ErrorCode::InvalidArgument)?;
            if seq.0 > self.sequence.0 {
                return Err(ErrorCode::Busy);
            }
            if self.previous.get(&seq.0).is_some_and(|e| {
                e.1.as_ref() != Some(id) || result["newRevision"] != serde_json::json!(e.2)
            }) {
                self.block();
                return Err(ErrorCode::RevisionConflict);
            }
        }
        self.pending = None;
        Ok(())
    }
    pub fn resolve_pending(&mut self, c: &mut crate::client::Client) -> crate::Result<Value> {
        crate::require(
            self.mode == Mode::Ready && self.connection == Some(c.hello.connection_generation),
        )?;
        let id = self.pending.as_ref().ok_or(crate::Error::InvalidMessage)?;
        let result = c.request(
            serde_json::json!({"type":"command.status","requestId":c.access().hello().request_id,
            "commandId":id,"sessionId":self.id,"sessionGeneration":self.generation}),
        )?;
        self.acknowledge(&result).map_err(crate::Error::Remote)?;
        Ok(result)
    }
    pub fn reconnect(&mut self, g: Generation) {
        if g.0 >= self.generation.0 {
            if g != self.generation {
                self.sequence = Sequence(0);
                self.pending = None;
                self.projection.clear();
                self.revision = Revision(0)
            }
            self.generation = g
        }
        self.previous.clear();
        self.block();
        self.last = Instant::now()
    }
    fn block(&mut self) {
        if self.mode != Mode::ReadOnly {
            self.mode = Mode::Syncing
        }
    }
    pub fn timeout(&mut self, now: Instant) -> bool {
        let expired = now.duration_since(self.last) >= Duration::from_secs(15);
        if expired {
            self.block()
        }
        expired
    }
    /// Dispatch an authenticated push from the connection that supplied the barrier.
    pub fn consume(&mut self, c: &mut crate::client::Client) -> crate::Result<bool> {
        if self.connection != Some(c.hello.connection_generation)
            || c.hello.session_id.as_ref() != Some(&self.id)
        {
            self.block();
            return Err(crate::Error::InvalidMessage);
        }
        let result = match c.push() {
            Ok(v) if v["type"] == "job.progress" => Ok(false),
            Ok(v) if v["type"] == "session.heartbeat" => {
                self.heartbeat(&v);
                Ok(false)
            }
            Ok(v) => serde_json::from_value(v)
                .map_err(|_| crate::Error::InvalidMessage)
                .and_then(|event| self.apply(event).map_err(crate::Error::Remote)),
            Err(e) => Err(e),
        };
        if result.is_err() {
            self.block()
        }
        result
    }
    pub fn heartbeat(&mut self, v: &Value) {
        if v["sessionId"] == serde_json::json!(self.id)
            && let Ok(g) = serde_json::from_value::<Generation>(v["sessionGeneration"].clone())
            && g.0 > self.generation.0
        {
            self.reconnect(g);
            return;
        }
        if v["type"] != "session.heartbeat" {
            self.block();
            return;
        }
        self.last = Instant::now();
        if v["sessionId"] != serde_json::json!(self.id)
            || v["sessionGeneration"] != serde_json::json!(self.generation)
            || v["latestSequence"] != serde_json::json!(self.sequence)
            || v["revision"] != serde_json::json!(self.revision)
        {
            self.block()
        }
    }
    pub fn apply(&mut self, e: StateEvent) -> Check<bool> {
        if e.session_id == self.id && e.session_generation.0 > self.generation.0 {
            self.reconnect(e.session_generation);
            return Err(ErrorCode::SessionGenerationMismatch);
        }
        if e.session_id != self.id
            || e.session_generation != self.generation
            || e.requires_bootstrap
            || matches!(
                e.event_kind.as_str(),
                "session.reset" | "session.closing" | "projection.invalidated"
            )
        {
            self.block();
            return Err(ErrorCode::SessionGenerationMismatch);
        }
        if let Some(old) = self.previous.get(&e.sequence.0) {
            if old.0 == sha256(&canonical(&e)?) {
                return Ok(false);
            }
            self.block();
            return Err(ErrorCode::InvalidArgument);
        }
        if self.mode != Mode::Ready
            || Some(e.sequence.0) != self.sequence.0.checked_add(1)
            || e.from_revision != self.revision
            || !e.invalidations.is_empty()
        {
            self.block();
            return Err(ErrorCode::RevisionConflict);
        }
        if e.event_kind == "project.changed"
            && e.command_id.is_some()
            && e.origin_client_id.is_some()
            && e.delta.is_some()
            && self.revision.0.checked_add(1) == Some(e.to_revision.0)
        {
            match crate::delta::apply(&self.projection, &e) {
                Ok(bytes) => self.projection = bytes,
                Err(err) => {
                    self.block();
                    return Err(err);
                }
            }
        } else if e.to_revision != self.revision
            || e.delta.is_some()
            || e.command_id.is_some()
            || e.event_kind != "project.saved"
        {
            self.block();
            return Err(ErrorCode::RevisionConflict);
        }
        if e.delta.is_none() && !self.projection.is_empty() {
            let mut rows: Vec<Value> =
                serde_json::from_slice(&self.projection).map_err(|_| ErrorCode::InvalidArgument)?;
            for row in &mut rows[1..3] {
                row["sequence"] = serde_json::json!(e.sequence);
            }
            if e.event_kind == "project.saved" {
                rows[3]["dirty"] = serde_json::json!(false);
            }
            self.projection = canonical(&rows)?;
        }
        self.sequence = e.sequence;
        self.revision = e.to_revision;
        self.previous.insert(
            e.sequence.0,
            (sha256(&canonical(&e)?), e.command_id, e.to_revision),
        );
        if self.previous.len() > RECOVERY_QUEUE.0 {
            self.previous.pop_first();
        }
        Ok(true)
    }
    /// Fetch a complete authenticated stream. A failed attempt never replaces the visible view.
    pub fn refresh(&mut self, client: &mut crate::client::Client) -> crate::Result<()> {
        self.block();
        crate::require(client.hello.session_id.as_ref() == Some(&self.id))?;
        let connection = client.hello.connection_generation;
        crate::require(self.connection.is_none_or(|old| connection.0 >= old.0))?;
        if self.connection != Some(connection) {
            self.previous.clear()
        }
        self.connection = Some(connection);
        let g = client.access().identity.session_generation;
        if g.0 > self.generation.0 {
            self.reconnect(g)
        }
        self.block();
        let result = self.collect(client);
        if result.is_err() {
            self.failed()
        }
        result
    }
    fn failed(&mut self) {
        self.failures = self.failures.saturating_add(1);
        if self.failures >= RECOVERY_QUEUE.2 as u8 {
            self.mode = Mode::ReadOnly
        }
    }
    fn collect(&mut self, c: &mut crate::client::Client) -> crate::Result<()> {
        use crate::{Error, require};
        let deadline = Instant::now() + Duration::from_secs(30);
        let id = c.access().hello().request_id;
        let ack = c.request(serde_json::json!({"type":"session.bootstrap","requestId":id}))?;
        require(ack["type"] == "bootstrap.accepted" && ack["requestId"] == serde_json::json!(id))?;

        let mut observed = Sequence(0);
        let mut start = None;
        let mut chunks = vec![];
        let mut end = None;
        let mut pending = vec![];
        let mut size = 0;
        let mut queued = 0;
        loop {
            if Instant::now() >= deadline {
                return Err(Error::Timeout);
            }
            let msg = c.push_before(deadline)?;
            match msg["type"].as_str() {
                Some("job.progress") => continue,
                Some("session.heartbeat") => {
                    require(
                        msg["sessionId"] == serde_json::json!(self.id)
                            && msg["sessionGeneration"] == serde_json::json!(self.generation),
                    )?;
                    let latest: Sequence = serde_json::from_value(msg["latestSequence"].clone())
                        .map_err(|_| Error::InvalidMessage)?;
                    observed = Sequence(observed.0.max(latest.0));
                    self.last = Instant::now();
                }
                Some("state.event") if start.is_none() => {
                    // The server may finish sending events from the previous subscription
                    // before it processes the new request. The new snapshot supersedes them.
                    require(
                        msg["sessionId"] == serde_json::json!(self.id)
                            && msg["sessionGeneration"] == serde_json::json!(self.generation),
                    )?;
                }
                Some("bootstrap.begin") if start.is_none() => {
                    require(msg["requestId"] == serde_json::json!(id))?;
                    start = Some(msg);
                }
                Some("bootstrap.chunk") if start.is_some() && end.is_none() => {
                    let n = canonical(&msg).map_err(Error::Remote)?.len();
                    MessageKind::Chunk.check(n + 128).map_err(Error::Remote)?;
                    size += n;
                    require(size <= BOOTSTRAP_BYTES + chunks.len() * 256)?;
                    let part: BootstrapChunk =
                        serde_json::from_value(msg).map_err(|_| Error::InvalidMessage)?;
                    require(!part.data.is_empty() && part.index as usize == chunks.len())?;
                    chunks.push(part);
                }
                Some("bootstrap.end") if start.is_some() && end.is_none() => {
                    end = Some(serde_json::from_value(msg).map_err(|_| Error::InvalidMessage)?);
                }
                Some("state.event") if end.is_some() => {
                    queued += canonical(&msg).map_err(Error::Remote)?.len() + 128;
                    require(queued <= RECOVERY_QUEUE.1 && pending.len() < RECOVERY_QUEUE.0)?;
                    pending.push(serde_json::from_value(msg).map_err(|_| Error::InvalidMessage)?)
                }
                Some("bootstrap.barrier") => {
                    let high: Sequence = serde_json::from_value(msg["sequence"].clone())
                        .map_err(|_| Error::InvalidMessage)?;
                    require(high.0 >= observed.0)?;
                    return self
                        .stage(
                            &start.ok_or(Error::InvalidMessage)?,
                            &chunks,
                            &end.ok_or(Error::InvalidMessage)?,
                            &pending,
                            &msg,
                        )
                        .map_err(Error::Remote);
                }
                Some("bootstrap.failed") => {
                    return Err(Error::Remote(
                        serde_json::from_value(msg["error"].clone())
                            .map_err(|_| Error::InvalidMessage)?,
                    ));
                }
                _ => return Err(Error::InvalidMessage),
            }
        }
    }
    pub fn install(
        &mut self,
        begin: &Value,
        chunks: &[BootstrapChunk],
        end: &BootstrapEnd,
        events: &[StateEvent],
        barrier: &Value,
    ) -> Check {
        self.block();
        let result = self.stage(begin, chunks, end, events, barrier);
        if result.is_err() {
            self.failed()
        }
        result
    }
    fn stage(
        &mut self,
        v: &Value,
        chunks: &[BootstrapChunk],
        end: &BootstrapEnd,
        events: &[StateEvent],
        barrier: &Value,
    ) -> Check {
        let parse = || ErrorCode::InvalidArgument;
        let b: BootstrapBegin = serde_json::from_value(v.clone()).map_err(|_| parse())?;
        let bound: SessionBootstrapBegin =
            serde_json::from_value(v.clone()).map_err(|_| parse())?;
        let _: BootstrapBarrier = serde_json::from_value(barrier.clone()).map_err(|_| parse())?;
        let g = bound.session_generation;
        for m in [v, barrier] {
            if m["sessionId"] != serde_json::json!(self.id)
                || m["sessionGeneration"] != serde_json::json!(self.generation)
            {
                return Err(ErrorCode::SessionGenerationMismatch);
            }
        }
        if g == self.generation
            && (b.sequence.0 < self.sequence.0 || b.revision.0 < self.revision.0)
        {
            return Err(ErrorCode::RevisionConflict);
        }
        let bytes = verify_projection(g, self.generation, &b, chunks, end)?;
        if events.len() > RECOVERY_QUEUE.0 {
            return Err(ErrorCode::Busy);
        }
        let mut budget = 0;
        for e in events {
            let n = canonical(e)?.len() + 128;
            MessageKind::Event.check(n)?;
            budget += n;
            if budget > RECOVERY_QUEUE.1 {
                return Err(ErrorCode::Busy);
            }
        }
        let meta = chunks.first().ok_or_else(parse)?;
        if meta.data.len() < 3
            || meta.data[0]["kind"] != "protocol"
            || meta.data[1]["kind"] != "session"
            || meta.data[2]["kind"] != "snapshot"
            || meta.data[2]["snapshotId"] != v["snapshotId"]
            || meta.data[2]["revision"] != v["revision"]
            || meta.data[2]["sequence"] != v["sequence"]
            || meta.data[1]["sessionId"] != v["sessionId"]
            || meta.data[1]["sessionGeneration"] != v["sessionGeneration"]
            || meta.data[1]["sequence"] != v["sequence"]
            || meta.data[1]["revision"] != v["revision"]
        {
            return Err(parse());
        }

        let mut staged = Self::new(self.id.clone(), g);

        let rows: Vec<Value> = serde_json::from_slice(&bytes).map_err(|_| parse())?;
        crate::delta::validate(&rows)?;

        staged.projection = bytes;
        staged.sequence = b.sequence;
        staged.revision = b.revision;
        staged.mode = Mode::Ready;
        for e in events {
            if !staged.apply(e.clone())? {
                return Err(ErrorCode::RevisionConflict);
            }

            if !staged.can_submit() {
                return Err(ErrorCode::RevisionConflict);
            }
        }
        if barrier["type"] != "bootstrap.barrier"
            || barrier["sequence"] != serde_json::json!(staged.sequence)
        {
            return Err(parse());
        }

        staged.pending = self.pending.clone();
        staged.connection = self.connection;
        *self = staged;
        Ok(())
    }
}
