use crate::{
    auth::{Active, State},
    bootstrap::Status,
    sys,
};
use montacut_protocol::*;
use serde_json::{Value, json};
#[cfg(test)]
use std::io::Read;
use std::{
    io::{ErrorKind, Write},
    os::unix::net::{UnixListener, UnixStream},
    time::Instant,
};

/// Control starts with length. Frame adds a type before it and payload length after it.
pub(crate) fn header_length(header: &[u8]) -> usize {
    let start = usize::from(header.len() == 9);
    u32::from_be_bytes(header[start..start + 4].try_into().unwrap()) as usize
}
pub(crate) fn packet(v: &Value, frame: bool) -> Vec<u8> {
    let body = serde_json::to_vec(v).unwrap();
    let mut bytes = Vec::with_capacity(body.len() + 9);
    if frame {
        bytes.push(if v.get("error").is_some() { 4 } else { 1 })
    }
    bytes.extend((body.len() as u32).to_be_bytes());
    if frame {
        bytes.extend([0; 4])
    }
    bytes.extend(body);
    bytes
}
fn error(code: ErrorCode) -> Value {
    json!({"type":"error","error":{"code":code}})
}
struct Peer {
    pools: crate::frame_pool::Pools,
    bound: Generation,
    job: Option<crate::frame_channel::Job>,
    cached: Option<crate::frame_channel::Entry>,
    deadline: Option<Instant>,
    socket: UnixStream,
    frame: bool,
    active: Option<Active>,
    end: Instant,
    input: Vec<u8>,
    expected: usize,
    output: Vec<u8>,
    sending_png: bool,
    sent: usize,
    streaming: bool,
    pushes: u64,
    beat: Instant,
    closing: bool,
}
impl Peer {
    fn new(socket: UnixStream, frame: bool, state: &State) -> Self {
        Self {
            pools: Default::default(),
            bound: state.identity.session_generation,
            job: None,
            cached: None,
            deadline: None,
            socket,
            frame,
            active: None,
            end: Instant::now() + state.policy.authentication,
            input: vec![],
            expected: if frame { 9 } else { 4 },
            output: vec![],
            sending_png: false,
            sent: 0,
            streaming: false,
            pushes: 0,
            beat: Instant::now() + std::time::Duration::from_secs(5),
            closing: false,
        }
    }
    fn read_one(&mut self, state: &State) -> std::io::Result<Option<Check<Value>>> {
        let prefix = if self.frame { 9 } else { 4 };
        let mut buf = [0; 8192];
        let n = self.expected - self.input.len();
        let count = crate::fd_transport::recv(&self.socket, &mut buf[..n.min(8192)], false)?.0;
        if count == 0 {
            return Err(ErrorKind::UnexpectedEof.into());
        }
        if self.active.is_some() {
            self.end = Instant::now() + state.policy.idle
        }
        if self.frame && self.active.is_some() && self.input.is_empty() {
            self.deadline = Some(Instant::now() + std::time::Duration::from_secs(15));
        }
        self.input.extend_from_slice(&buf[..count]);
        if self.input.len() != self.expected {
            return Ok(None);
        }
        if self.expected == prefix {
            if self.frame
                && self.input[0] == 3
                && self.active.is_some()
                && frame_header(&self.input).is_ok()
            {
                self.closing = true;
                self.output = packet(&error(ErrorCode::CapabilityUnavailable), true);
                return Ok(None);
            }
            if self.frame && (self.input[0] != 1 || self.input[5..9] != [0; 4]) {
                return Err(ErrorKind::InvalidData.into());
            }
            let len = header_length(&self.input[..prefix]);
            let kind = if self.active.is_none() {
                MessageKind::PreAuth
            } else if self.frame {
                MessageKind::Header
            } else {
                MessageKind::Request
            };
            if len == 0 || kind.check(len).is_err() {
                return Err(ErrorKind::InvalidData.into());
            }
            self.expected += len;
            return Ok(None);
        }
        let value = decode(&self.input[prefix..]);
        self.expected = prefix;
        self.input.clear();
        Ok(Some(value))
    }
    fn handle(&mut self, state: &mut State, input: Check<Value>) -> Check<Value> {
        if let Some(a) = &mut self.active {
            let v = input?;
            a.sequence += 1;
            let proof: Credential =
                crate::auth::field(&v, "proofMac").map_err(|_| ErrorCode::AuthFailed)?;
            let body = crate::auth::unsigned(&v, "proofMac");
            canonical(&body)?;
            if !a
                .key
                .matches("request", (&a.connection, a.sequence, &body), &proof)
            {
                return Err(ErrorCode::AuthFailed);
            }
            let mut result = if self.frame
                && (body["type"].as_str().is_some_and(|k| {
                    k.starts_with("frame.pool.")
                        || matches!(
                            k,
                            "frame.acquire" | "frame.submitted" | "frame.discard" | "frame.release"
                        )
                }) || body["transport"] == "f1")
            {
                let result = self.pools.handle(state, a, &body).unwrap_or_else(error);
                if self.pools.rendering() {
                    return Ok(Value::Null);
                }
                result
            } else if self.frame {
                match crate::frame_channel::validate(state, a, &body).and_then(|(r, d)| {
                    crate::frame_channel::start(
                        r,
                        d,
                        &mut self.cached,
                        state.stream.document.as_ref().unwrap().raw.clone(),
                    )
                }) {
                    Ok(job) => {
                        self.job = Some(job);
                        return Ok(Value::Null);
                    }
                    Err(code) => error(code),
                }
            } else if body["type"]
                .as_str()
                .is_some_and(|t| t.starts_with("frame.") && t != "frame.channel.issue")
            {
                error(ErrorCode::InvalidArgument)
            } else {
                state.command(a, body).unwrap_or_else(error)
            };
            result["proofMac"] = json!(a.key.mac("response", (&a.connection, a.sequence, &result)));
            return Ok(result);
        }
        if state.stats.limited {
            return Err(ErrorCode::RateLimited);
        }
        let v = input.map_err(|_| ErrorCode::AuthFailed)?;
        canonical(&v).map_err(|_| ErrorCode::AuthFailed)?;
        let (active, response) = if self.frame {
            if v["type"].as_str().is_none_or(str::is_empty) {
                return Err(ErrorCode::AuthFailed);
            }
            if v["type"] != "frame.hello" {
                return Err(ErrorCode::AuthRequired);
            }
            state.frame_login(v)?
        } else {
            if v["type"] != "client.hello" {
                return Err(ErrorCode::AuthRequired);
            }
            if v["credential"].is_null() {
                return Err(ErrorCode::AuthFailed);
            }
            let hello: ClientHello =
                serde_json::from_value(v.clone()).map_err(|_| ErrorCode::AuthFailed)?;
            if serde_json::to_value(&hello).unwrap() != v {
                return Err(ErrorCode::AuthFailed);
            }
            state.login(hello)?
        };
        self.beat = Instant::now() + std::time::Duration::from_secs(5);
        self.bound = state.identity.session_generation;
        self.active = Some(active);
        Ok(response)
    }
    fn step(&mut self, state: &mut State) -> std::io::Result<bool> {
        let now = Instant::now();
        if self.frame {
            if self.bound != state.identity.session_generation {
                self.pools = Default::default();
                self.bound = state.identity.session_generation;
            }
            if self.sent == 0
                && self.output.first() == Some(&3)
                && self.pools.negotiation_expired(now)
            {
                return Ok(false);
            }
            self.pools.expire(now);
        }
        if !self.closing
            && let Some(a) = &self.active
            && !state.valid(a)
        {
            // Invalidate authority immediately. Drain only the signed lifecycle event,
            // through the normal partial-write path, before closing the control socket.
            if self.frame || !self.output.is_empty() {
                return Ok(false);
            }
            let Some(mut msg) = state.stream.terminal(&a.connection) else {
                return Ok(false);
            };
            self.pushes += 1;
            msg["pushSequence"] = json!(Unsigned(self.pushes));
            msg["proofMac"] = json!(a.key.mac("push", (&a.connection, self.pushes, &msg)));
            self.output = packet(&msg, false);
            self.closing = true;
            self.end = now + state.policy.idle;
        }
        // The cache doubles as the immutable send buffer until its final byte.
        if self.frame
            && self.output.is_empty()
            && self
                .cached
                .as_ref()
                .is_some_and(|entry| entry.revision != state.stream.revision)
        {
            self.cached = None;
        }
        if self.deadline.is_some_and(|d| now >= d) {
            return Ok(false);
        }
        if self.pools.rendering() {
            let Some(mut v) = self.pools.advance(state) else {
                return Ok(true);
            };
            let a = self.active.as_ref().unwrap();
            v["proofMac"] = json!(a.key.mac("response", (&a.connection, a.sequence, &v)));
            self.output = packet(&v, true);
        }
        if let Some(job) = &self.job {
            if now >= self.end {
                return Ok(false);
            }
            if !job.is_finished() {
                return Ok(true);
            }
            let Ok(rendered) = self.job.take().unwrap().join() else {
                return Ok(false);
            };
            let a = self.active.as_ref().unwrap();
            let mut h = if let Err(code) = rendered {
                error(code)
            } else {
                let rendered = rendered.unwrap();
                if rendered.header["revision"] != json!(Revision(state.stream.revision)) {
                    error(ErrorCode::RevisionConflict)
                } else {
                    self.cached = Some(rendered.entry);
                    rendered.header
                }
            };
            if h["type"] == "frame.ready" {
                h["readySentAtNs"] = json!(crate::frame_channel::now())
            }
            h["proofMac"] = json!(a.key.mac("response", (&a.connection, a.sequence, &h)));
            self.output = packet(&h, true);
            if h["type"] == "frame.ready" {
                self.output[0] = 2;
                let bytes = &self.cached.as_ref().unwrap().bytes;
                self.output[5..9].copy_from_slice(&(bytes.len() as u32).to_be_bytes());
                self.sending_png = true;
            }
            self.end = Instant::now() + state.policy.idle;
        }
        // An authenticated control push may be blocked across several idle windows.
        // Keep its exact byte offset and let the bounded subscription queue invalidate.
        if (self.active.is_none()
            || !self.input.is_empty()
            || (!self.output.is_empty() && !self.streaming))
            && now >= self.end
        {
            return Ok(false);
        }
        if !self.output.is_empty() {
            let bytes = if self.sending_png && self.sent >= self.output.len() {
                &self.cached.as_ref().unwrap().bytes[self.sent - self.output.len()..]
            } else {
                &self.output[self.sent..]
            };
            let n = if self.sent == 0 && self.output[0] == 3 {
                let n = crate::fd_transport::send(&self.socket, bytes, &self.pools.rights)?;
                if n > 0 {
                    self.pools.rights.clear()
                }
                n
            } else {
                self.socket.write(&bytes[..bytes.len().min(65536)])?
            };
            if n > 0 && self.active.is_some() {
                self.end = Instant::now() + state.policy.idle
            }
            if n == 0 {
                return Ok(false);
            }
            self.sent += n;
            let total = self.output.len()
                + if self.sending_png {
                    self.cached.as_ref().unwrap().bytes.len()
                } else {
                    0
                };
            if self.sent == total {
                self.sending_png = false;
                self.deadline = None;
                self.output = Vec::new();
                self.streaming = false;
                self.sent = 0;
                if self.closing {
                    let _ = self.socket.shutdown(std::net::Shutdown::Write);
                }
                return Ok(!self.closing);
            }
            return Ok(true);
        }
        if let Some(a) = &self.active {
            if !self.frame && self.input.is_empty() {
                let push = if now >= self.beat {
                    self.beat = now + std::time::Duration::from_secs(5);
                    Some(state.heartbeat())
                } else {
                    state
                        .jobs
                        .pop(&a.connection)
                        .or_else(|| state.stream.next(&a.connection, &state.identity))
                };
                if let Some(mut v) = push {
                    self.pushes += 1;
                    v["pushSequence"] = json!(Unsigned(self.pushes));
                    v["proofMac"] = json!(a.key.mac("push", (&a.connection, self.pushes, &v)));
                    self.output = packet(&v, false);
                    self.streaming = true;
                    self.end = now + state.policy.idle;
                    return Ok(true);
                }
            }
        }
        let input = match self.read_one(state) {
            Err(e) if e.kind() == ErrorKind::InvalidData => {
                self.closing = true;
                self.output = packet(&error(ErrorCode::MessageTooLarge), self.frame);
                return Ok(true);
            }
            other => other?,
        };
        if let Some(input) = input {
            if (self.active.is_none() || self.frame) && Instant::now() >= self.end {
                return Ok(false);
            }
            let response = match self.handle(state, input) {
                Ok(value) => value,
                Err(code) => {
                    if self.active.is_none()
                        && matches!(
                            code,
                            ErrorCode::AuthFailed
                                | ErrorCode::AuthExpired
                                | ErrorCode::AuthRequired
                        )
                    {
                        state.failed(now)
                    }
                    self.closing = true;
                    error(code)
                }
            };
            if self.job.is_some() || self.pools.rendering() {
                return Ok(true);
            }
            self.output = packet(&response, self.frame);
            #[cfg(test)]
            if response["type"] == "frame.ack"
                && DROP_ACK
                    .fetch_update(
                        std::sync::atomic::Ordering::Relaxed,
                        std::sync::atomic::Ordering::Relaxed,
                        |n| n.checked_sub(1),
                    )
                    .is_ok()
            {
                self.output.clear();
                self.deadline = None;
                return Ok(true);
            }
            if self.frame && response["type"] == "frame.pool.offer" {
                self.output[0] = 3;
            }
            if self.active.is_some() {
                self.end = Instant::now() + state.policy.idle
            }
        }
        Ok(true)
    }
}
#[derive(Default)]
pub(crate) struct Connections(Vec<Peer>);
// Wake on PNG writability even when a partial write filled the socket.
// Bound the wait so control, lifecycle and deadlines still get a turn.
fn wait_for_output<'a>(peers: impl Iterator<Item = &'a Peer>) {
    use std::os::fd::AsRawFd;

    let mut sockets: Vec<_> = peers
        .map(|p| libc::pollfd {
            fd: p.socket.as_raw_fd(),
            events: if !p.output.is_empty() || p.pools.rendering() {
                libc::POLLOUT
            } else {
                libc::POLLIN
            },
            revents: 0,
        })
        .collect();
    if sockets.is_empty() {
        std::thread::sleep(std::time::Duration::from_millis(3));
        return;
    }
    // SAFETY: the vector holds exactly len initialized descriptors for this call.
    unsafe { libc::poll(sockets.as_mut_ptr(), sockets.len() as libc::nfds_t, 3) };
}
impl Connections {
    pub fn wait(&self) {
        wait_for_output(self.0.iter());
    }

    pub fn poll(
        &mut self,
        listeners: &[UnixListener; 2],
        state: &mut State,
        status: &mut Status,
    ) -> crate::Result<()> {
        state.tick(Instant::now());
        let mut pending = self.0.iter().filter(|c| c.active.is_none()).count();
        for (i, listener) in listeners.iter().enumerate() {
            for _ in 0..32 {
                match listener.accept() {
                    Ok((socket, _)) => {
                        let uid = sys::peer(&socket).ok();
                        crate::engine_runtime::account(status, i, uid);
                        if uid != Some(sys::uid()) {
                            state.failed(Instant::now());
                            continue;
                        }
                        if pending >= MAX_UNAUTHORIZED || self.0.len() >= 32 {
                            status.rejected_peers.0 += 1;
                            continue;
                        }
                        if socket.set_nonblocking(true).is_err() {
                            status.rejected_peers.0 += 1;
                            continue;
                        }
                        self.0.push(Peer::new(socket, i == 1, state));
                        pending += 1;
                    }
                    Err(e) if e.kind() == ErrorKind::WouldBlock => break,
                    Err(e)
                        if matches!(
                            e.kind(),
                            ErrorKind::Interrupted | ErrorKind::ConnectionAborted
                        ) =>
                    {
                        continue;
                    }
                    Err(e) => return Err(e.into()),
                }
            }
        }
        self.0.retain_mut(|peer| {
            match peer.step(state) {
                Ok(true) => return true,
                Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::Interrupted) => {
                    return true;
                }
                _ => (),
            }
            if let Some(a) = &peer.active {
                state.closed(a)
            }
            false
        });
        state.tick(Instant::now());
        state.stats.pending = self.0.iter().filter(|p| p.active.is_none()).count();
        status.auth = state.stats.clone();
        Ok(())
    }
}

#[cfg(test)]
#[path = "../tests/support/dispatch_cases.rs"]
pub(crate) mod dispatch_cases;
#[cfg(test)]
#[path = "../tests/support/manual_cases.rs"]
mod manual_cases;
#[cfg(test)]
#[path = "../tests/support/recovery_cases.rs"]
mod recovery_cases;
#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::{Error, Identity, Policy, auth::nonce, client::Access};
    use std::{
        sync::{Arc, Mutex},
        thread,
        time::Duration,
    };
    pub(crate) fn setup() -> (Access, Arc<Mutex<State>>) {
        let id = Identity::fresh();
        let sockets = [[1, 2], [1, 3]];
        let raw = nonce();
        let state = State::new(id.clone(), sockets, &raw, Policy::default());
        (
            Access::owner(Default::default(), sockets, id, raw),
            Arc::new(Mutex::new(state)),
        )
    }
    pub(crate) fn pair(state: &Arc<Mutex<State>>, frame: bool) -> UnixStream {
        pair_with_worker(state, frame).0
    }

    pub(crate) fn pair_with_worker(
        state: &Arc<Mutex<State>>,
        frame: bool,
    ) -> (UnixStream, thread::JoinHandle<()>) {
        let (client, server) = UnixStream::pair().unwrap();
        server.set_nonblocking(true).unwrap();
        client
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        let state = state.clone();
        let worker = thread::spawn(move || {
            let mut peer = Peer::new(server, frame, &state.lock().unwrap());
            loop {
                let mut s = state.lock().unwrap();
                s.tick(Instant::now());
                match peer.step(&mut s) {
                    Ok(true) => (),
                    Err(e) if e.kind() == ErrorKind::WouldBlock => (),
                    _ => {
                        if let Some(a) = &peer.active {
                            s.closed(a)
                        }
                        break;
                    }
                }
                drop(s);
                if frame {
                    wait_for_output(std::iter::once(&peer));
                } else {
                    thread::sleep(Duration::from_micros(200));
                }
            }
        });
        (client, worker)
    }
    #[test]
    fn periodic_and_capabilities() {
        let (owner, state) = setup();
        let mut h = owner.hello();
        h.required_capabilities = vec![
            "session.bootstrap.v1".parse().unwrap(),
            "session.events.v1".parse().unwrap(),
            "command.execute.v1".parse().unwrap(),
            "command.dedup.v1".parse().unwrap(),
        ];
        h.optional_capabilities = vec![
            "preview.shm_rgba8.v1".parse().unwrap(),
            "command.batch.v1".parse().unwrap(),
            "history.undo_redo.v1".parse().unwrap(),
            "preview.png.v1".parse().unwrap(),
            "job.progress.v1".parse().unwrap(),
            "job.cancel.v1".parse().unwrap(),
            "schema.convert_copy.v1".parse().unwrap(),
            "project.save.v1".parse().unwrap(),
        ];
        owner.sign(&mut h);
        let mut c = owner.handshake(pair(&state, false), h.clone()).unwrap();
        assert_eq!(c.hello.capabilities.len(), 12);
        assert_eq!(c.hello.disabled_capabilities.len(), 0);
        assert!(
            c.hello
                .disabled_capabilities
                .iter()
                .all(|d| !d.reason.is_empty())
        );
        let begin = Instant::now();
        let beat = c.push().unwrap();
        assert!(begin.elapsed() >= Duration::from_secs(4));
        assert_eq!(beat["type"], "session.heartbeat");
        assert_eq!(beat["latestSequence"], "0");
        assert_eq!(c.request(json!({"type":"ping"})).unwrap()["type"], "pong");
    }
    #[test]
    fn reconnect_pair_100() {
        use super::cases::*;
        let (owner, state) = setup();
        let base = Fixture::new();
        let path = base.0.join("sample.json");
        std::fs::write(&path, canonical(&document()).unwrap()).unwrap();
        let connect = || owner.handshake(pair(&state, false), owner.hello()).unwrap();
        let mut c = connect();
        c.request(open(&path)).unwrap();
        let owner = c.access();
        let mut replica =
            crate::sync::Replica::new(owner.identity.session_id.clone(), Generation(2));
        for n in 1..=100 {
            c = owner.handshake(pair(&state, false), owner.hello()).unwrap();
            replica.reconnect(Generation(2));
            assert!(!replica.can_submit());
            let (b, ch, e, bar) = snapshot(&mut c);
            replica.install(&b, &ch, &e, &[], &bar).unwrap();
            assert_eq!(sha256(replica.bytes()), e.digest);
            eprintln!("socketpair reconnect {n} verified");
        }
    }
    #[test]
    fn stalled_push_resumes_at_exact_offset_but_response_expires() {
        let (owner, state) = setup();
        let mut state = state.lock().unwrap();
        let (mut reader, server) = UnixStream::pair().unwrap();
        reader
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        let mut peer = Peer::new(server, false, &state);
        peer.handle(&mut state, Ok(json!(owner.hello()))).unwrap();

        for offset in [0, 17] {
            peer.beat = Instant::now();
            assert!(peer.step(&mut state).unwrap());
            let expected = peer.output.clone();
            peer.socket.write_all(&expected[..offset]).unwrap();
            peer.sent = offset;
            peer.end = Instant::now();
            assert!(peer.step(&mut state).unwrap());
            let mut received = vec![0; expected.len()];
            reader.read_exact(&mut received).unwrap();
            assert_eq!(received, expected);
        }

        peer.output = packet(&json!({"type":"pong"}), false);
        peer.end = Instant::now();
        assert!(!peer.step(&mut state).unwrap());
    }
    #[test]
    fn manual_wire_pair() {
        let (owner, state) = setup();
        super::manual_cases::exercise(
            |a| {
                let mut h = a.hello();
                h.resume_generation = None;
                a.sign(&mut h);
                a.handshake(pair(&state, false), h).unwrap()
            },
            owner,
        );
    }
    #[test]
    fn recovery_wire_pair() {
        let (owner, state) = setup();
        super::recovery_cases::exercise(
            |a| {
                let mut h = a.hello();
                h.resume_generation = None;
                a.sign(&mut h);
                a.handshake(pair(&state, false), h).unwrap()
            },
            owner,
        );
    }
    #[test]
    fn slow_wire_pair() {
        let (owner, state) = setup();
        super::recovery_cases::slow(
            |a| {
                let mut h = a.hello();
                h.resume_generation = None;
                a.sign(&mut h);
                a.handshake(pair(&state, false), h).unwrap()
            },
            owner,
        );
    }
    #[test]
    fn window_wire_pair() {
        let (owner, state) = setup();
        super::recovery_cases::window(
            |a| {
                let mut h = a.hello();
                h.resume_generation = None;
                a.sign(&mut h);
                a.handshake(pair(&state, false), h).unwrap()
            },
            owner,
        );
    }
    #[test]
    fn dispatcher_wire_pair() {
        let (owner, state) = setup();
        super::dispatch_cases::exercise_commands(
            |a| {
                let mut h = a.hello();
                h.optional_capabilities = vec![
                    "job.progress.v1".parse().unwrap(),
                    "job.cancel.v1".parse().unwrap(),
                ];
                h.resume_generation = None;
                a.sign(&mut h);
                a.handshake(pair(&state, false), h).unwrap()
            },
            owner,
        );
    }
    #[test]
    fn previous_engine_wire_pair() {
        use super::cases::*;
        let dir = Fixture::new();
        let path = dir.0.join("restart-fixture");
        std::fs::write(&path, canonical(&document()).unwrap()).unwrap();
        let issuer = Access::fresh_id();
        let mut saved = None;
        for _ in 0..2 {
            let (owner, state) = setup();
            let mut c = owner.handshake(pair(&state, false), owner.hello()).unwrap();
            c.request(open(&path)).unwrap();
            let token = c
                .grant(
                    issuer.clone(),
                    Role::ToolEditor,
                    &[Scope::ProjectRead, Scope::ProjectEdit],
                    Duration::from_secs(30),
                )
                .unwrap();
            let mut tool = token.handshake(pair(&state, false), token.hello()).unwrap();
            if let Some(msg) = saved.take() {
                let result = tool.request(msg).unwrap();
                assert_eq!(result["error"]["code"], json!(ErrorCode::SessionGone));
                assert_eq!(state.lock().unwrap().stream.revision, 0);
            } else {
                let mut msg = super::dispatch_cases::edit(&tool, 0);
                msg["source"] = json!("tool");
                assert_eq!(tool.request(msg.clone()).unwrap()["changed"], true);
                saved = Some(msg);
            }
            c.request(request("project.close")).unwrap();
        }
    }
    #[test]
    fn session_wire_pair() {
        let (owner, state) = setup();
        super::cases::exercise(
            |a| a.handshake(pair(&state, false), a.hello()).unwrap(),
            |a| a.handshake(pair(&state, false), a.hello()).is_err(),
            owner,
        );
    }
    #[test]
    fn pair_exchange_scope_rotation_and_frame() {
        let (owner, state) = setup();
        let login = |access: &Access| access.handshake(pair(&state, false), access.hello());
        let mut c = login(&owner).unwrap();
        assert_eq!(c.request(json!({"type":"ping"})).unwrap()["type"], "pong");
        let grant = c
            .grant(
                Access::fresh_id(),
                Role::Observer,
                &[Scope::ProjectRead],
                Duration::from_secs(10),
            )
            .unwrap();
        let mut observer = login(&grant).unwrap();
        assert!(!grant.same_secret(&observer.access()));
        assert_eq!(
            login(&grant).err(),
            Some(Error::Remote(ErrorCode::AuthFailed))
        );
        assert_eq!(
            observer.request(json!({"type":"auth.grant.create"})).err(),
            Some(Error::Remote(ErrorCode::PermissionDenied))
        );
        assert_eq!(
            observer
                .request(json!({"type":"session.heartbeat"}))
                .unwrap()["latestSequence"],
            "0"
        );
        let ticket = c.ticket().unwrap();
        let mut f = ticket.handshake(pair(&state, true)).unwrap();
        assert_eq!(
            ticket.handshake(pair(&state, true)).err(),
            Some(Error::Remote(ErrorCode::AuthFailed))
        );
        assert_eq!(
            f.request(json!({"type":"frame.pool"})).err(),
            Some(Error::Remote(ErrorCode::CapabilityUnavailable))
        );
        c.revoke(&grant.client_id).unwrap();
        assert!(observer.request(json!({"type":"ping"})).is_err());
        let next = c.renew().unwrap();
        c.confirm(next.clone()).unwrap();
        assert_eq!(
            login(&owner).err(),
            Some(Error::Remote(ErrorCode::AuthFailed))
        );
        assert!(login(&next).is_ok());
    }
    #[test]
    fn rate_limit_preserves_existing_stream() {
        let (owner, state) = setup();
        let login = |h| owner.handshake(pair(&state, false), h);
        let mut c = login(owner.hello()).unwrap();
        for _ in 0..5 {
            let mut h = owner.hello();
            h.credential = nonce();
            assert_eq!(login(h).err(), Some(Error::Remote(ErrorCode::AuthFailed)));
        }
        assert_eq!(
            login(owner.hello()).err(),
            Some(Error::Remote(ErrorCode::RateLimited))
        );
        assert_eq!(c.request(json!({"type":"ping"})).unwrap()["type"], "pong");
        let mut s = state.lock().unwrap();
        assert_eq!(s.stats.failures, 5);
        let deadline = Instant::now() + s.policy.penalty;
        s.tick(deadline);
        drop(s);
        assert!(login(owner.hello()).is_ok())
    }

    #[test]
    fn frame_key_is_bound_to_control_and_single_use() {
        let (owner, state) = setup();
        let mut c = owner.handshake(pair(&state, false), owner.hello()).unwrap();
        let t = c.ticket().unwrap();
        let mut wrong = t.clone();
        wrong.hello.connection_generation.0 += 1;
        assert_eq!(
            wrong.handshake(pair(&state, true)).err(),
            Some(Error::Remote(ErrorCode::AuthFailed))
        );
        let mut f = t.handshake(pair(&state, true)).unwrap();
        let stale = c.ticket().unwrap();
        let _new = owner.handshake(pair(&state, false), owner.hello()).unwrap();
        assert_eq!(
            stale.handshake(pair(&state, true)).err(),
            Some(Error::Remote(ErrorCode::AuthFailed))
        );
        assert!(f.request(json!({"type":"ping"})).is_err())
    }

    #[test]
    fn session_binding_and_authenticated_error_do_not_echo_data() {
        let (owner, state) = setup();
        let hello = owner.hello();
        let mut s = state.lock().unwrap();
        let (_, reply) = s.login(hello.clone()).unwrap();
        let bytes = serde_json::to_vec(&reply).unwrap();
        assert!(!owner.contains_secret(&bytes));
        let mut tampered = hello.clone();
        tampered.client_kind = ClientKind::Observer;
        assert_eq!(s.login(tampered).err(), Some(ErrorCode::AuthFailed));
        drop(s);
        let mut c = owner.handshake(pair(&state, false), owner.hello()).unwrap();
        assert_eq!(
            c.request(json!({"type":"command.execute","opaque":"private-marker"}))
                .err(),
            Some(Error::Remote(ErrorCode::InvalidArgument))
        );
        assert_eq!(c.request(json!({"type":"ping"})).unwrap()["type"], "pong")
    }

    #[test]
    fn proof_replay_and_fake_server() {
        let (owner, state) = setup();
        let h = owner.hello();
        let (mut fake, client) = UnixStream::pair().unwrap();
        let mut actual = state.lock().unwrap();
        let (_, mut response) = actual.login(h.clone()).unwrap();
        assert_eq!(actual.login(h.clone()).err(), Some(ErrorCode::AuthFailed));
        response["serverProof"] = json!(nonce());
        fake.write_all(&packet(&response, false)).unwrap();
        assert_eq!(owner.handshake(client, h).err(), Some(Error::ProofMismatch));
        let mut data = Vec::new();
        fake.read_to_end(&mut data).unwrap();
        assert!(!owner.contains_secret(&data));
        assert_eq!(
            data.len(),
            4 + u32::from_be_bytes(data[..4].try_into().unwrap()) as usize
        )
    }
    #[test]
    fn one_grant_has_one_winner_and_capacity_counts_credentials() {
        let (access, state) = setup();
        let mut c = access
            .handshake(pair(&state, false), access.hello())
            .unwrap();
        let create = |c: &mut crate::client::Client| {
            c.grant(
                Access::fresh_id(),
                Role::Observer,
                &[Scope::ProjectRead],
                Duration::from_secs(15),
            )
            .unwrap()
        };
        let grant = create(&mut c);
        let mut sockets: Vec<_> = (0..8).map(|_| pair(&state, false)).collect();
        let gate = std::sync::Barrier::new(8);
        state.lock().unwrap().policy.window = Duration::from_nanos(1);
        let results = thread::scope(|s| {
            let gate = &gate;
            let grant = &grant;
            let jobs: Vec<_> = sockets
                .drain(..)
                .map(|socket| {
                    s.spawn(move || {
                        gate.wait();
                        grant.handshake(socket, grant.hello())
                    })
                })
                .collect();
            jobs.into_iter()
                .map(|j| j.join().unwrap())
                .collect::<Vec<_>>()
        });
        assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1);
        assert_eq!(
            results
                .iter()
                .filter(|r| r.as_ref().err() == Some(&Error::Remote(ErrorCode::AuthFailed)))
                .count(),
            7
        );
        for _ in 0..6 {
            let g = create(&mut c);
            let mut h = g.hello();
            h.client_kind = ClientKind::Ui;
            g.sign(&mut h);
            let mut aux = g.handshake(pair(&state, false), h).unwrap();
            assert_eq!(aux.hello.role, Role::Observer);
            super::cases::edit_probe::expect_denial(&mut aux, ErrorCode::PermissionDenied);
        }
        let extra = create(&mut c);
        assert_eq!(
            extra.handshake(pair(&state, false), extra.hello()).err(),
            Some(Error::Remote(ErrorCode::Busy))
        );
        c.revoke(&grant.client_id).unwrap();
        assert!(extra.handshake(pair(&state, false), extra.hello()).is_ok());
    }

    #[test]
    fn programmatic_grace_and_auxiliary_revocation() {
        let (access, state) = setup();
        let mut c = access
            .handshake(pair(&state, false), access.hello())
            .unwrap();
        let grant = c
            .grant(
                Access::fresh_id(),
                Role::ToolEditor,
                &[Scope::ProjectEdit],
                Duration::from_secs(15),
            )
            .unwrap();
        let mut aux = grant.handshake(pair(&state, false), grant.hello()).unwrap();
        let token = aux.access();
        super::cases::edit_probe::expect_denial(&mut aux, ErrorCode::SessionNotOpen);
        drop(c);
        let end = Instant::now() + Duration::from_secs(1);
        while !state.lock().unwrap().stats.changes_blocked {
            assert!(Instant::now() < end);
            thread::yield_now()
        }
        super::cases::edit_probe::expect_denial(&mut aux, ErrorCode::PermissionDenied);
        let mut s = state.lock().unwrap();
        let grace = s.policy.grace;
        s.tick(Instant::now() + grace);
        assert_eq!(s.login(token.hello()).err(), Some(ErrorCode::AuthFailed));
    }

    #[test]
    fn handshake_grant_expiry_and_unconfirmed_rotation() {
        let (owner, state) = setup();
        {
            let mut s = state.lock().unwrap();
            s.policy.grant = Duration::from_millis(40);
            s.policy.rotation = Duration::from_millis(40)
        }
        let login = |a: &Access| a.handshake(pair(&state, false), a.hello());
        let mut c = login(&owner).unwrap();
        let grant = c
            .grant(
                Access::fresh_id(),
                Role::Observer,
                &[Scope::ProjectRead],
                Duration::from_secs(5),
            )
            .unwrap();
        let next = c.renew().unwrap();
        thread::sleep(Duration::from_millis(60));
        assert_eq!(
            login(&grant).err(),
            Some(Error::Remote(ErrorCode::AuthExpired))
        );
        assert_eq!(
            login(&owner).err(),
            Some(Error::Remote(ErrorCode::AuthFailed))
        );
        assert!(c.request(json!({"type":"ping"})).is_err());
        assert!(login(&next).is_ok());
    }

    #[test]
    fn grant_negotiation_and_replay() {
        let (owner, state) = setup();
        let mut c = owner.handshake(pair(&state, false), owner.hello()).unwrap();
        let grant = c
            .grant(
                Access::fresh_id(),
                Role::Observer,
                &[Scope::ProjectRead],
                Duration::from_secs(10),
            )
            .unwrap();
        let mut h = grant.hello();
        h.required_capabilities
            .push("preview.shm_rgba8.v1".parse().unwrap());
        grant.sign(&mut h);
        let mut s = state.lock().unwrap();
        assert_eq!(
            s.login(h.clone()).err(),
            Some(ErrorCode::RequiredCapabilityMissing)
        );
        assert_eq!(s.login(h).err(), Some(ErrorCode::AuthFailed));
        assert!(s.login(grant.hello()).is_ok());
    }
    #[test]
    fn frame_split_coalesced_and_duplicate_keys() {
        let (_, state) = setup();
        let s = state.lock().unwrap();
        let (mut c, server) = UnixStream::pair().unwrap();
        let mut peer = Peer::new(server, true, &s);
        let one = packet(&json!({"type":"frame.request"}), true);
        for b in &one[..8] {
            c.write_all(&[*b]).unwrap();
            assert!(peer.read_one(&s).unwrap().is_none());
        }
        c.write_all(&[&one[8..], &one].concat()).unwrap();
        for _ in 0..2 {
            assert!(peer.read_one(&s).unwrap().is_none());
            assert_eq!(
                peer.read_one(&s).unwrap().unwrap().unwrap()["type"],
                "frame.request"
            );
        }
        let duplicate = br#"{"width":1,"width":2}"#;
        let mut prefix = vec![1];
        prefix.extend((duplicate.len() as u32).to_be_bytes());
        prefix.extend([0; 4]);
        prefix.extend(duplicate);
        c.write_all(&prefix).unwrap();
        assert!(peer.read_one(&s).unwrap().is_none());
        assert!(peer.read_one(&s).unwrap().unwrap().is_err());
    }
    #[test]
    fn frame_rejects_declarations_before_reserve() {
        for (kind, len, payload) in [
            (1u8, 65537u32, 0u32),
            (1, 3, 1),
            (2, 3, 67108865),
            (2, 5, 1),
            (5, 1, 0),
            (255, 1024, 0),
            (1, 0, 0),
        ] {
            let mut s = state_for_timeout();
            let (mut c, server) = UnixStream::pair().unwrap();
            let mut peer = Peer::new(server, true, &s);
            let mut header = vec![kind];
            header.extend(len.to_be_bytes());
            header.extend(payload.to_be_bytes());
            c.write_all(&header).unwrap();
            assert!(peer.step(&mut s).unwrap());
            assert_eq!(peer.output[0], 4);
            assert!(peer.closing);
            assert!(peer.input.capacity() < 16384);
        }
    }
    #[test]
    fn frame_before_login_and_disabled_registration() {
        let (owner, state) = setup();
        let mut c = owner.handshake(pair(&state, false), owner.hello()).unwrap();
        let mut prefix = [0; 9];
        for (message, expected) in [
            (json!({}), ErrorCode::AuthFailed),
            (json!({"type":"frame.hello"}), ErrorCode::AuthFailed),
            (json!({"type":"frame.request"}), ErrorCode::AuthRequired),
        ] {
            let mut raw = pair(&state, true);
            raw.write_all(&packet(&message, true)).unwrap();
            raw.read_exact(&mut prefix).unwrap();
            assert_eq!(prefix[0], 4);
            let mut body = vec![0; header_length(&prefix)];
            raw.read_exact(&mut body).unwrap();
            assert_eq!(decode::<Value>(&body).unwrap(), error(expected));
            assert_eq!(raw.read(&mut prefix).unwrap(), 0);
        }
        let ticket = c.ticket().unwrap();
        let socket = pair(&state, true);
        let mut writer = socket.try_clone().unwrap();
        let _logged = ticket.handshake(socket).unwrap();
        writer.write_all(&[3, 0, 0, 0, 2, 0, 0, 0, 0]).unwrap();
        writer.read_exact(&mut prefix).unwrap();
        assert_eq!(prefix[0], 4);
        let mut body = vec![0; header_length(&prefix)];
        writer.read_exact(&mut body).unwrap();
        assert_eq!(
            decode::<Value>(&body).unwrap(),
            error(ErrorCode::CapabilityUnavailable)
        );
        assert_eq!(c.request(json!({"type":"ping"})).unwrap()["type"], "pong");
    }
    #[test]
    fn pair_deadline_and_declared_length() {
        let (_, state) = setup();
        let s = state.lock().unwrap();
        for frame in [false, true] {
            let (mut c, server) = UnixStream::pair().unwrap();
            let mut p = Peer::new(server, frame, &s);
            if frame {
                c.write_all(&[1]).unwrap()
            }
            c.write_all(&16385u32.to_be_bytes()).unwrap();
            if frame {
                c.write_all(&[0; 4]).unwrap()
            }
            assert_eq!(p.read_one(&s).unwrap_err().kind(), ErrorKind::InvalidData);
            assert!(p.input.capacity() < 16384);
            p.end = Instant::now();
            assert!(!p.step(&mut state_for_timeout()).unwrap());
        }
    }
    fn state_for_timeout() -> State {
        State::new(Identity::fresh(), [[0; 2]; 2], &nonce(), Policy::default())
    }
}

#[cfg(test)]
mod policy_tests {
    use super::*;
    use crate::{Identity, Policy, auth::nonce, client::Access};
    use std::time::Duration;
    fn fixture() -> (State, Access) {
        let id = Identity::fresh();
        let sockets = [[30, 1], [30, 2]];
        let owner = nonce();
        let state = State::new(id.clone(), sockets, &owner, Policy::default());
        (state, Access::owner(Default::default(), sockets, id, owner))
    }
    #[test]
    fn authentication_before_negotiation_and_replacement() {
        let (mut s, a) = fixture();
        let (old, r) = s.login(a.hello()).unwrap();
        let mut h = a.hello();
        h.protocol_version = ProtocolVersion(2, 0);
        h.min_protocol_version = h.protocol_version;
        assert_eq!(s.login(h.clone()).err(), Some(ErrorCode::AuthFailed));
        a.sign(&mut h);
        assert_eq!(s.login(h).err(), Some(ErrorCode::ProtocolIncompatible));
        assert!(s.valid(&old));
        let mut h = a.hello();
        h.resume_session_id = Some(Access::fresh_id());
        a.sign(&mut h);
        assert_eq!(s.login(h).err(), Some(ErrorCode::AuthFailed));
        let mut h = a.hello();
        h.optional_capabilities
            .push("preview.shm_rgba8.v1".parse().unwrap());
        a.sign(&mut h);
        let (new, res) = s.login(h).unwrap();
        assert!(!s.valid(&old) && s.valid(&new));
        assert_eq!(r["sessionId"], res["sessionId"]);
        assert_eq!(res["connectionGeneration"], "2");
        assert_eq!(res["capabilities"], json!(["preview.shm_rgba8.v1"]));
        assert_eq!(res["disabledCapabilities"].as_array().unwrap().len(), 0);
        s.closed(&old);
        assert!(s.valid(&new));
    }
    #[test]
    fn window_expiry_and_owner_path() {
        let (mut s, a) = fixture();
        let (owner, _) = s.login(a.hello()).unwrap();
        let now = Instant::now();
        for i in 0..5 {
            s.failed(now);
            assert_eq!(i == 4, s.stats.limited)
        }
        assert!(s.valid(&owner));
        s.tick(now + Duration::from_secs(30));
        assert!(!s.stats.limited);
        s.closed(&owner);
        assert!(s.stats.changes_blocked);
    }
    #[test]
    fn expiry_matches_only_valid_proof() {
        let id = Identity::fresh();
        let sockets = [[0; 2]; 2];
        let raw = nonce();
        let mut s = State::new(
            id.clone(),
            sockets,
            &raw,
            Policy {
                owner: Duration::from_millis(10),
                ..Default::default()
            },
        );
        let a = Access::owner(Default::default(), sockets, id, raw);
        std::thread::sleep(Duration::from_millis(20));
        let mut bad = a.hello();
        bad.credential = nonce();
        assert_eq!(s.login(bad).err(), Some(ErrorCode::AuthFailed));
        assert_eq!(s.login(a.hello()).err(), Some(ErrorCode::AuthExpired));
    }
    #[test]
    fn wrong_path_and_nonce_tampering() {
        let (mut s, a) = fixture();
        let mut other = a.clone();
        other.sockets[0][1] += 1;
        assert_eq!(s.login(other.hello()).err(), Some(ErrorCode::AuthFailed));
        let mut h = a.hello();
        h.client_nonce = nonce();
        assert_eq!(s.login(h).err(), Some(ErrorCode::AuthFailed));
        let mut h = a.hello();
        h.optional_capabilities
            .push("preview.shm_rgba8.v1".parse().unwrap());
        assert_eq!(s.login(h).err(), Some(ErrorCode::AuthFailed));
        let h = a.hello();
        let (mut a1, b) = UnixStream::pair().unwrap();
        let mut p = Peer::new(b, false, &s);
        let mut invalid = json!(h);
        invalid["credential"] = "invalid-fixture".into();
        let response = p.handle(&mut s, Ok(invalid)).unwrap_err();
        assert_eq!(response, ErrorCode::AuthFailed);
        let response = p
            .handle(&mut s, Ok(json!({"type":"project.read"})))
            .unwrap_err();
        assert_eq!(response, ErrorCode::AuthRequired);
        a1.write_all(&packet(&json!(h), false)).unwrap();
        assert!(p.read_one(&s).unwrap().is_none());
        let input = p.read_one(&s).unwrap().unwrap();
        assert!(p.handle(&mut s, input).is_ok())
    }
}

#[cfg(test)]
#[path = "../tests/support/cases.rs"]
pub(crate) mod cases;
#[cfg(test)]
use crate::{
    Error,
    client::{Access, Client},
    sync::{Mode, Replica},
};

#[cfg(test)]
#[path = "../tests/support/frame_cases.rs"]
mod frame_cases;
#[test]
fn frame_wire_pair() {
    use tests::{pair, setup};
    let (owner, state) = setup();
    let c = owner.handshake(pair(&state, false), owner.hello()).unwrap();
    frame_cases::exercise(
        c,
        |t| t.handshake(pair(&state, true)).unwrap(),
        |a| {
            let mut h = a.hello();
            h.resume_generation = None;
            a.sign(&mut h);
            a.handshake(pair(&state, false), h).unwrap()
        },
    );
}
#[cfg(test)]
use crate as engine;

#[cfg(test)]
#[path = "../tests/support/f1_cases.rs"]
mod f1_cases;
#[test]
fn mapped_pair() {
    use tests::{pair, setup};
    // Test-only backing: exercise the production rights, mapping and lease paths
    // even on a host that forbids creating named POSIX objects.
    crate::shared_memory::FILE_FIXTURE.store(true, std::sync::atomic::Ordering::Relaxed);
    let (owner, state) = setup();
    let c = owner.handshake(pair(&state, false), owner.hello()).unwrap();
    f1_cases::exercise(
        c,
        |t| t.handshake(pair(&state, true)).unwrap(),
        |a| {
            let mut h = a.hello();
            h.resume_generation = None;
            a.sign(&mut h);
            a.handshake(pair(&state, false), h).unwrap()
        },
        Some(|n| DROP_ACK.store(n, std::sync::atomic::Ordering::Relaxed)),
    );
}

#[cfg(test)]
static DROP_ACK: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

#[cfg(test)]
#[path = "../tests/support/f1_measure.rs"]
mod measure;
#[test]
#[ignore = "explicit release benchmark, socketpair and test mappings only"]
fn mapped_bench() {
    use tests::{pair, setup};
    crate::shared_memory::FILE_FIXTURE.store(true, std::sync::atomic::Ordering::Relaxed);
    let (owner, state) = setup();
    let mut c = owner.handshake(pair(&state, false), owner.hello()).unwrap();
    let path = measure::open(&mut c);
    let f = c.ticket().unwrap().handshake(pair(&state, true)).unwrap();
    eprintln!(
        "Anonymous UDS and unlinked test files, same process, simulated CPU submit. No real POSIX shm or child. 1920x1080 warmup 100 measured 1000 per transport"
    );
    measure::measure(c, f, path);
}

#[cfg(test)]
#[path = "../tests/support/conversion_cases.rs"]
pub(crate) mod conversion_cases;

#[test]
fn conversion_wire_pair() {
    let (owner, state) = tests::setup();
    let connect =
        |a: &crate::client::Access| a.handshake(tests::pair(&state, false), a.hello()).unwrap();
    conversion_cases::exercise(connect(&owner), connect);
}

#[cfg(test)]
#[path = "../tests/support/job_cases.rs"]
pub(crate) mod job_cases;
#[cfg(test)]
#[test]
fn job_control_pairs() {
    for run in [0, 1, 2, 3, 4] {
        let (owner, state) = tests::setup();
        let fixture = cases::Fixture::new();
        state.lock().unwrap().jobs = crate::job_registry::Registry::recover(&fixture.0);
        let connect = |a: &crate::client::Access| {
            let mut h = a.hello();
            h.optional_capabilities = vec![
                "job.progress.v1".parse().unwrap(),
                "job.cancel.v1".parse().unwrap(),
            ];
            h.resume_generation = None;
            a.sign(&mut h);
            a.handshake(tests::pair(&state, false), h).unwrap()
        };
        match run {
            0 => job_cases::vector21(connect, owner, &fixture),
            1 => job_cases::vector22(connect, owner, &fixture),
            2 => job_cases::queue(&mut connect(&owner), &fixture),
            3 => job_cases::privacy(connect, owner, &fixture),
            _ => job_cases::failure_and_retry(&mut connect(&owner), &fixture),
        }
    }
}
