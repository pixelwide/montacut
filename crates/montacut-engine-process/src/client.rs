use crate::Identity;
pub use crate::sync::{Mode, Replica};
use montacut_protocol::*;
use std::path::PathBuf;
#[derive(Clone)]
pub struct Access {
    pub paths: [PathBuf; 2],
    pub sockets: [[u64; 2]; 2],
    pub identity: Identity,
    pub client_id: Uuid,
    pub kind: AuthKind,
    raw: Credential,
}
impl Access {
    pub(crate) fn owner(
        paths: [PathBuf; 2],
        sockets: [[u64; 2]; 2],
        identity: Identity,
        raw: Credential,
    ) -> Self {
        Self {
            paths,
            sockets,
            client_id: identity.engine_instance_id.clone(),
            identity,
            kind: AuthKind::Token,
            raw,
        }
    }
}

use crate::{
    Error, Result,
    auth::{Key, client_mac, field, nonce, server_mac},
    bootstrap::{uuid, verify},
    connection::{header_length, packet},
    require, sys,
};
use serde_json::{Value, json};
use std::{
    io::{Read, Write},
    os::unix::{
        fs::{FileTypeExt, MetadataExt},
        net::UnixStream,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

/// Schedule renewal five minutes before the advertised UTC expiration.
pub fn rotation_due(expires: SystemTime) -> SystemTime {
    expires
        .checked_sub(Duration::from_secs(300))
        .unwrap_or(UNIX_EPOCH)
}
fn value<T: serde::de::DeserializeOwned>(v: &Value, k: &str) -> Result<T> {
    field(v, k).map_err(|_| Error::InvalidMessage)
}
fn exchange(s: &mut UnixStream, frame: bool, v: &Value) -> Result<Value> {
    let initial = v.get("proofMac").is_none();
    let bytes = packet(v, frame);
    let prefix = if frame { 9 } else { 4 };
    let max = if initial {
        MessageKind::PreAuth
    } else if frame {
        MessageKind::Header
    } else {
        MessageKind::Request
    };
    max.check(bytes.len() - prefix).map_err(Error::Remote)?;
    s.write_all(&bytes)?;
    receive(s, frame, initial)
}
fn plain(s: &UnixStream, mut buf: &mut [u8]) -> Result<()> {
    while !buf.is_empty() {
        let (n, _) = crate::fd_transport::recv(s, buf, false)?;
        require(n > 0)?;
        buf = &mut buf[n..];
    }
    Ok(())
}
fn receive(s: &mut UnixStream, frame: bool, initial: bool) -> Result<Value> {
    let prefix = if frame { 9 } else { 4 };
    let mut header = [0; 9];
    if frame {
        plain(s, &mut header[..prefix])?
    } else {
        s.read_exact(&mut header[..prefix])?
    }
    if frame {
        require(matches!(header[0], 1 | 4) && header[5..] == [0; 4])?
    }
    let n = header_length(&header[..prefix]);
    let inbound = if initial {
        MessageKind::PreAuth
    } else if frame {
        MessageKind::Header
    } else {
        MessageKind::Response
    };
    inbound.check(n).map_err(Error::Remote)?;
    let mut body = vec![0; n];
    if frame {
        plain(s, &mut body)?
    } else {
        s.read_exact(&mut body)?
    }
    decode(&body).map_err(Error::Remote)
}
fn checked(v: Value) -> Result<Value> {
    if let Some(err) = v.get("error").filter(|_| v["type"] != "command.result") {
        return Err(Error::Remote(value(err, "code")?));
    }
    Ok(v)
}
impl Access {
    pub fn fresh_id() -> Uuid {
        uuid()
    }
    #[cfg(test)]
    pub(crate) fn same_secret(&self, other: &Self) -> bool {
        verify(&self.raw.decode(), &other.raw.decode()).is_ok()
    }
    /// Scan local diagnostics without exposing the credential to the caller.
    pub fn contains_secret(&self, bytes: &[u8]) -> bool {
        let mut raw = serde_json::to_vec(&self.raw).unwrap();
        let mut binary = self.raw.decode();
        let found =
            bytes.windows(43).any(|b| b == &raw[1..44]) || bytes.windows(32).any(|b| b == binary);
        sys::wipe(&mut binary);
        sys::wipe(&mut raw);
        found
    }
    pub fn dial(&self, frame: bool) -> Result<UnixStream> {
        let i = usize::from(frame);
        let path = &self.paths[i];
        let check = || -> Result<()> {
            let parent = path.parent().ok_or(Error::UnsafePath)?;
            let dir = parent.symlink_metadata()?;
            if !dir.is_dir() || dir.mode() & 0o7777 != 0o700 || dir.uid() != sys::uid() {
                return Err(Error::UnsafePath);
            }
            let m = path.symlink_metadata()?;
            if !path.is_absolute()
                || path.parent().unwrap().canonicalize()? != path.parent().unwrap()
                || !m.file_type().is_socket()
                || m.uid() != sys::uid()
                || m.mode() & 0o7777 != 0o600
                || [m.dev(), m.ino()] != self.sockets[i]
            {
                return Err(Error::UnsafePath);
            }
            Ok(())
        };
        check()?;
        let s = UnixStream::connect(path)?;
        check()?;
        require(sys::peer(&s)? == sys::uid())?;
        s.set_read_timeout(Some(Duration::from_secs(5)))?;
        s.set_write_timeout(Some(Duration::from_secs(5)))?;
        Ok(s)
    }
    pub fn hello(&self) -> ClientHello {
        let ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_millis() as u64;
        let mut h = ClientHello {
            request_id: UuidV7::from_parts(ms, sys::random()).unwrap(),
            protocol_version: PROTOCOL_VERSION,
            min_protocol_version: PROTOCOL_VERSION,
            client_id: self.client_id.clone(),
            client_kind: ClientKind::Ui,
            client_version: env!("CARGO_PKG_VERSION").parse().unwrap(),
            platform: Platform::Macos,
            required_capabilities: vec![],
            optional_capabilities: vec![],
            auth_kind: self.kind,
            client_nonce: nonce(),
            expected_engine_instance_id: self.identity.engine_instance_id.clone(),
            credential: nonce(),
            resume_session_id: Some(self.identity.session_id.clone()),
            resume_generation: Some(self.identity.session_generation),
            last_sequence: None,
            last_revision: None,
        };
        self.sign(&mut h);
        h
    }
    pub fn sign(&self, h: &mut ClientHello) {
        h.credential = client_mac(&Key::derive(&self.raw), h, self.sockets[0])
    }
    pub fn connect(&self) -> Result<Client> {
        let mut h = self.hello();
        h.optional_capabilities = vec![
            "job.progress.v1".parse().unwrap(),
            "job.cancel.v1".parse().unwrap(),
            "analysis.sound_alignment.v1".parse().unwrap(),
            "command.sound_alignment.v1".parse().unwrap(),
        ];
        // A fresh connection always obtains the authoritative generation.
        h.resume_generation = None;
        self.sign(&mut h);
        self.connect_with(h)
    }
    pub fn connect_with(&self, h: ClientHello) -> Result<Client> {
        require(
            h.client_id == self.client_id
                && h.auth_kind == self.kind
                && h.expected_engine_instance_id == self.identity.engine_instance_id,
        )?;
        self.handshake(self.dial(false)?, h)
    }
    pub(crate) fn handshake(&self, mut socket: UnixStream, h: ClientHello) -> Result<Client> {
        let key = Key::derive(&self.raw);
        let v = checked(exchange(
            &mut socket,
            false,
            &serde_json::to_value(&h).unwrap(),
        )?)?;
        let r: ServerHello =
            serde_json::from_value(v.clone()).map_err(|_| Error::InvalidMessage)?;
        require(v == serde_json::to_value(&r).unwrap())?;
        verify(&server_mac(&key, &h, &r).decode(), &r.server_proof.decode())?;
        require(
            r.request_id == h.request_id
                && r.engine_instance_id == self.identity.engine_instance_id
                && r.session_id.as_ref() == Some(&self.identity.session_id)
                && r.session_generation.is_some()
                && (h.resume_generation.is_none() || r.session_generation == h.resume_generation)
                && r.capabilities.iter().all(|c| {
                    crate::dispatcher::ENABLED
                        .iter()
                        .any(|name| name.parse::<Capability>().ok().as_ref() == Some(c))
                })
                && h.client_id == self.client_id
                && h.auth_kind == self.kind,
        )?;
        let mut access = self.clone();
        access.identity.session_generation = r.session_generation.unwrap();
        if self.kind == AuthKind::Grant {
            access.raw = key.wrap(
                "exchange",
                (&h, &r.server_nonce),
                r.issued_credential.as_ref().ok_or(Error::InvalidMessage)?,
            );
            access.kind = AuthKind::Token;
        } else {
            require(r.issued_credential.is_none())?
        }
        Ok(Client {
            socket,
            hello: r,
            access,
            pushes: 0,
            inbox: Default::default(),
            inbox_bytes: 0,
            sequence: 0,
            payload: vec![],
            rights: vec![],
            frame: false,
        })
    }
}
fn verify_push(mut v: Value, key: &Key, id: &Uuid, counter: &mut u64) -> Result<Value> {
    let proof: Credential = value(&v, "proofMac")?;
    v.as_object_mut()
        .ok_or(Error::InvalidMessage)?
        .remove("proofMac");
    let n = counter.checked_add(1).ok_or(Error::InvalidMessage)?;
    require(v["pushSequence"] == json!(Unsigned(n)) && key.matches("push", (id, n, &v), &proof))?;
    *counter = n;
    v.as_object_mut().unwrap().remove("pushSequence");
    Ok(v)
}
pub struct Client {
    socket: UnixStream,
    pub hello: ServerHello,
    access: Access,
    pushes: u64,
    inbox: std::collections::VecDeque<Value>,
    inbox_bytes: usize,
    sequence: u64,
    frame: bool,
    payload: Vec<u8>,
    rights: Vec<std::os::fd::OwnedFd>,
}
impl Client {
    pub fn push(&mut self) -> Result<Value> {
        self.push_before(Instant::now() + Duration::from_secs(15))
    }
    pub(crate) fn push_before(&mut self, end: Instant) -> Result<Value> {
        let wait = end
            .saturating_duration_since(Instant::now())
            .min(Duration::from_secs(15));
        if wait.is_zero() {
            return Err(Error::Timeout);
        }
        if let Some(msg) = self.inbox.pop_front() {
            self.inbox_bytes -= canonical(&msg).map_err(Error::Remote)?.len() + 128;
            return Ok(msg);
        }
        require(!self.frame)?;
        // A revoked connection may already have its terminal event followed
        // by EOF. Do not reconfigure a disconnected macOS socket before reading it.
        use std::os::fd::AsRawFd;
        let mut fd = libc::pollfd {
            fd: self.socket.as_raw_fd(),
            events: libc::POLLIN,
            revents: 0,
        };
        // SAFETY: one initialized pollfd, borrowed socket and bounded timeout.
        let count = unsafe { libc::poll(&mut fd, 1, wait.as_millis().max(1) as i32) };
        if count == 0 {
            return Err(Error::Timeout);
        }
        if count < 0 {
            return Err(std::io::Error::last_os_error().into());
        }
        let v = receive(&mut self.socket, false, false)?;
        verify_push(
            v,
            &Key::derive(&self.access.raw),
            &self.hello.connection_id,
            &mut self.pushes,
        )
    }
    pub fn access(&self) -> Access {
        self.access.clone()
    }
    fn send(&mut self, mut body: Value, next: Option<&Access>) -> Result<Value> {
        require(body.is_object() && body.get("proofMac").is_none() && canonical(&body).is_ok())?;
        self.sequence = self.sequence.checked_add(1).ok_or(Error::InvalidMessage)?;
        let key = Key::derive(&self.access.raw);
        let connection = self.hello.connection_id.clone();
        let id = &connection;
        let mac = key.mac("request", (id, self.sequence, &body));
        body["proofMac"] = json!(mac);
        let offer_requested = body["type"] == "frame.pool.request";
        let mut response = if self.frame {
            MessageKind::Header
                .check(serde_json::to_vec(&body).unwrap().len())
                .map_err(Error::Remote)?;
            self.payload.clear();
            self.rights.clear();
            self.socket
                .set_write_timeout(Some(Duration::from_secs(5)))?;
            self.socket.write_all(&packet(&body, true))?;
            match self.read_frame(Instant::now() + Duration::from_secs(15)) {
                Ok(reply) => reply,
                Err(e) => {
                    self.rights.clear();
                    self.retire_frame();
                    return Err(e);
                }
            }
        } else {
            exchange(&mut self.socket, false, &body)?
        };
        if self.frame
            && (!self.rights.is_empty() && !offer_requested
                || response.get("pushSequence").is_some())
        {
            self.rights.clear();
            self.retire_frame();
            return Err(Error::InvalidMessage);
        }
        while response.get("pushSequence").is_some() {
            let msg = verify_push(response, &key, id, &mut self.pushes)?;
            if msg["type"] == "session.heartbeat"
                && let Some(i) = self
                    .inbox
                    .iter()
                    .position(|m| m["type"] == "session.heartbeat")
            {
                let old = self.inbox.remove(i).unwrap();
                self.inbox_bytes -= canonical(&old).map_err(Error::Remote)?.len() + 128;
            }
            let n = canonical(&msg).map_err(Error::Remote)?.len() + 128;
            if self.inbox.len() >= RECOVERY_QUEUE.0 || self.inbox_bytes + n > RECOVERY_QUEUE.1 {
                return Err(Error::InvalidMessage);
            }
            self.inbox_bytes += n;
            self.inbox.push_back(msg);
            response = receive(&mut self.socket, self.frame, false)?;
        }
        let proof: Credential = value(&response, "proofMac")?;
        response.as_object_mut().unwrap().remove("proofMac");
        let new_key = next.map(|a| Key::derive(&a.raw));
        let verifier = if response.get("error").is_some() {
            &key
        } else {
            new_key.as_ref().unwrap_or(&key)
        };
        if !verifier.matches("response", (id, self.sequence, &response), &proof) {
            self.rights.clear();
            return Err(Error::ProofMismatch);
        }
        if response["type"] != "command.result"
            && let Ok(g) = value(&response, "sessionGeneration")
        {
            self.hello.session_generation = Some(g);
            self.access.identity.session_generation = g
        }
        Ok(response)
    }
    /// Return the complete authenticated reply, including structured status errors.
    pub fn request_raw(&mut self, v: Value) -> Result<Value> {
        let result = self.send(v, None);
        self.rights.clear();
        result
    }
    pub fn request(&mut self, v: Value) -> Result<Value> {
        checked(self.request_raw(v)?)
    }
    pub(crate) fn http_access(&mut self, body: Value) -> Result<crate::http_adapter::Endpoint> {
        let reply = self.request(body.clone())?;
        let port: u16 = value(&reply, "port")?;
        let token = self.unwrap_issue(&body, &reply)?;
        Ok(crate::http_adapter::Endpoint {
            address: ([127, 0, 0, 1], port).into(),
            token,
        })
    }
    fn issue(&mut self, body: Value) -> Result<Credential> {
        let reply = self.request(body.clone())?;
        self.unwrap_issue(&body, &reply)
    }
    fn unwrap_issue(&self, body: &Value, reply: &Value) -> Result<Credential> {
        let n: Credential = value(&reply, "serverNonce")?;
        let wrapped: Credential = value(&reply, "issuedCredential")?;
        Ok(Key::derive(&self.access.raw).wrap(
            "issue",
            (&self.hello.connection_id, self.sequence, &body, &n),
            &wrapped,
        ))
    }
    pub fn grant(
        &mut self,
        id: Uuid,
        role: Role,
        scopes: &[Scope],
        ttl: Duration,
    ) -> Result<Access> {
        let raw=self.issue(json!({"type":"auth.grant.create","clientId":id,"role":role,"scopes":scopes,"ttlMs":u64::try_from(ttl.as_millis()).map_err(|_|Error::InvalidMessage)?}))?;
        Ok(Access {
            raw,
            client_id: id,
            kind: AuthKind::Grant,
            ..self.access.clone()
        })
    }
    pub fn revoke(&mut self, id: &Uuid) -> Result<()> {
        self.request(json!({"type":"auth.revoke","clientId":id}))?;
        Ok(())
    }
    pub fn renew(&mut self) -> Result<Access> {
        let raw = self.issue(json!({"type":"auth.renew"}))?;
        Ok(Access {
            raw,
            ..self.access.clone()
        })
    }
    pub fn confirm(&mut self, next: Access) -> Result<()> {
        require(
            next.client_id == self.access.client_id
                && next.identity == self.access.identity
                && next.kind == AuthKind::Token
                && next.sockets == self.access.sockets
                && next.paths == self.access.paths,
        )?;
        let proof =
            Key::derive(&next.raw).mac("confirm", (&self.hello.connection_id, self.sequence + 1));
        self.send(
            json!({"type":"auth.renew.confirm","proof":proof}),
            Some(&next),
        )
        .and_then(checked)?;
        self.access = next;
        Ok(())
    }
    fn read_frame(&mut self, end: Instant) -> Result<Value> {
        let mut first = true;
        let mut read = |mut buf: &mut [u8]| -> Result<()> {
            while !buf.is_empty() {
                let remaining = end
                    .checked_duration_since(Instant::now())
                    .ok_or(Error::Timeout)?;
                self.socket
                    .set_read_timeout(Some(remaining.min(Duration::from_secs(5))))?;
                let limit = if first { 1 } else { buf.len() };
                let (n, files) = crate::fd_transport::recv(&self.socket, &mut buf[..limit], first)?;
                if first {
                    self.rights = files;
                    first = false
                }
                require(n > 0)?;
                buf = &mut buf[n..];
            }
            Ok(())
        };
        let mut prefix = [0; 9];
        read(&mut prefix)?;
        let n = header_length(&prefix);
        let size = u32::from_be_bytes(prefix[5..].try_into().unwrap()) as usize;
        require(
            n > 0
                && n <= 65536
                && match prefix[0] {
                    2 => size > 0 && size <= 64 * 1024 * 1024,
                    1 | 3 | 4 => size == 0,
                    _ => false,
                },
        )?;
        let mut bytes = vec![0; n];
        read(&mut bytes)?;
        let h: Value = decode(&bytes).map_err(Error::Remote)?;
        require(match prefix[0] {
            2 => {
                h["type"] == "frame.ready"
                    && h["validBytes"] == json!(Unsigned(size as u64))
                    && h["allocationBytes"] == h["validBytes"]
            }
            3 => h["type"] == "frame.pool.offer",
            1 => h["type"] != "frame.pool.offer",
            4 => h["error"].is_object(),
            _ => false,
        })?;
        if size > 0 {
            let meta: FrameReady =
                serde_json::from_value(h.clone()).map_err(|_| Error::InvalidMessage)?;
            meta.validate().map_err(Error::Remote)?;
            require(meta.transport == Transport::F0)?;
            let mut expected = json!(meta);
            expected["payloadDigest"] = h["payloadDigest"].clone();
            expected["proofMac"] = h["proofMac"].clone();
            require(
                expected == h
                    && h["payloadDigest"].as_str().is_some_and(|d| {
                        d.len() == 64
                            && d.bytes()
                                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
                    }),
            )?;
            let key = Key::derive(&self.access.raw);
            let proof: Credential = value(&h, "proofMac")?;
            let body = crate::auth::unsigned(&h, "proofMac");
            require(key.matches(
                "response",
                (&self.hello.connection_id, self.sequence, &body),
                &proof,
            ))?;
            let mut block = [0; 65536];
            while self.payload.len() < size {
                let n = block.len().min(size - self.payload.len());
                read(&mut block[..n])?;
                self.payload.extend_from_slice(&block[..n]);
            }
        }
        Ok(h)
    }
    pub fn offer(&mut self, width: u32, height: u32) -> Result<crate::f1_consumer::ReadPool> {
        require(self.frame)?;
        let v = checked(self.send(
            json!(PoolRequest {
                width,
                height,
                format: PoolFormat::Rgba8
            }),
            None,
        )?)?;
        let files = std::mem::take(&mut self.rights);
        let offer: PoolOffer =
            serde_json::from_value(v.clone()).map_err(|_| Error::InvalidMessage)?;
        require(json!(offer) == v && (offer.width, offer.height) == (width, height))?;
        crate::f1_consumer::ReadPool::map(offer, files)
    }
    pub fn negotiate_pool(
        &mut self,
        width: u32,
        height: u32,
    ) -> Result<crate::f1_consumer::ReadPool> {
        let pool = self.offer(width, height)?;
        pool.accept(self)?;
        Ok(pool)
    }
    pub(crate) fn retire_frame(&self) {
        let _ = self.socket.shutdown(std::net::Shutdown::Both);
    }
    pub fn transition(&mut self, m: &LeaseMessage) -> Result<TransitionAck> {
        require(self.frame)?;
        let result = self.await_ack(m);
        // A definitive signed refusal is safe for F0. A missing or corrupt
        // approval requires channel teardown before another mapping is used.
        if !matches!(result, Ok(_) | Err(Error::Remote(_))) {
            self.rights.clear();
            self.retire_frame()
        }
        result
    }
    fn await_ack(&mut self, m: &LeaseMessage) -> Result<TransitionAck> {
        use std::os::fd::AsRawFd;
        let start = Instant::now();
        let end = start + Duration::from_secs(2);
        let key = Key::derive(&self.access.raw);
        let id = &self.hello.connection_id.clone();
        let raw = self.socket.as_raw_fd();
        self.rights.clear();
        let mut transmit = |sequence: u64| -> Result<()> {
            let mut v = json!(m);
            v["proofMac"] = json!(key.mac("request", (id, sequence, &v)));
            self.socket.set_write_timeout(Some(
                end.checked_duration_since(Instant::now())
                    .ok_or(Error::Timeout)?,
            ))?;
            self.socket.write_all(&packet(&v, true))?;
            Ok(())
        };
        self.sequence = self.sequence.checked_add(1).ok_or(Error::InvalidMessage)?;
        transmit(self.sequence)?;
        let mut fd = libc::pollfd {
            fd: raw,
            events: libc::POLLIN,
            revents: 0,
        };
        // SAFETY: one live socket, one initialized pollfd.
        let retried = unsafe { libc::poll(&mut fd, 1, 500) } == 0;
        if retried {
            self.sequence = self.sequence.checked_add(1).ok_or(Error::InvalidMessage)?;
            transmit(self.sequence)?
        }
        loop {
            let mut h = self.read_frame(end)?;
            let proof: Credential = value(&h, "proofMac")?;
            h.as_object_mut().unwrap().remove("proofMac");
            require(self.rights.is_empty())?;
            if retried && key.matches("response", (id, self.sequence - 1, &h), &proof) {
                continue;
            }
            require(key.matches("response", (id, self.sequence, &h), &proof))?;
            let v = checked(h)?;
            let ack: TransitionAck =
                serde_json::from_value(v.clone()).map_err(|_| Error::InvalidMessage)?;
            let expected = match m.id.kind {
                TransitionKind::Acquire => BufferState::Reading,
                TransitionKind::Submitted => BufferState::InFlight,
                _ => BufferState::Free,
            };
            require(
                ack.matches_request(&m.id)
                    && ack.accepted
                    && ack.state == expected
                    && json!(ack) == v
                    && Instant::now() < end,
            )?;
            return Ok(ack);
        }
    }
    /// Send one authenticated frame request without draining its response.
    /// Consumes this channel so a later call cannot misassociate the response.
    pub fn send_frame_only(mut self, r: &FrameRequest) -> Result<UnixStream> {
        require(self.frame)?;
        let mut body = json!(r);
        let key = Key::derive(&self.access.raw);
        let seq = self.sequence.checked_add(1).ok_or(Error::InvalidMessage)?;
        body["proofMac"] = json!(key.mac("request", (&self.hello.connection_id, seq, &body)));
        let bytes = packet(&body, true);
        MessageKind::Header
            .check(bytes.len() - 9)
            .map_err(Error::Remote)?;
        self.socket.write_all(&bytes)?;
        Ok(self.socket)
    }
    pub fn frame_request(&mut self, request: &FrameRequest) -> Result<(Value, Vec<u8>)> {
        require(self.frame)?;
        let h = self.request(json!(request))?;
        require(
            h["type"] == "frame.ready" && h["frameRequestId"] == json!(request.frame_request_id),
        )?;
        Ok((h, std::mem::take(&mut self.payload)))
    }
    pub fn ticket(&mut self) -> Result<FrameTicket> {
        let raw = self.issue(json!({"type":"frame.channel.issue"}))?;
        Ok(FrameTicket {
            access: Access {
                raw,
                ..self.access.clone()
            },
            hello: self.hello.clone(),
        })
    }
}
#[derive(Clone)]
pub struct FrameTicket {
    pub access: Access,
    pub hello: ServerHello,
}
impl FrameTicket {
    pub fn connect(&self) -> Result<Client> {
        self.handshake(self.access.dial(true)?)
    }
    pub(crate) fn handshake(&self, mut socket: UnixStream) -> Result<Client> {
        let key = Key::derive(&self.access.raw);
        let mut h = json!({"type":"frame.hello","clientId":self.access.client_id,"clientNonce":nonce(),"connectionId":self.hello.connection_id,"connectionGeneration":self.hello.connection_generation,"sessionId":self.hello.session_id,"sessionGeneration":self.hello.session_generation});
        let proof = key.mac("frame-client", (&h, self.access.sockets[1]));
        h["credential"] = json!(proof);
        let v = checked(exchange(&mut socket, true, &h)?)?;
        let n: Credential = value(&v, "serverNonce")?;
        if v["type"] != "frame.ready"
            || !key.matches("frame-server", (&h, n), &value(&v, "serverProof")?)
        {
            return Err(Error::ProofMismatch);
        }
        Ok(Client {
            socket,
            access: self.access.clone(),
            hello: self.hello.clone(),
            pushes: 0,
            inbox: Default::default(),
            inbox_bytes: 0,
            sequence: 0,
            payload: vec![],
            rights: vec![],
            frame: true,
        })
    }
}
#[test]
fn rotation_schedule() {
    let t = UNIX_EPOCH + Duration::from_secs(3600);
    assert_eq!(rotation_due(t), UNIX_EPOCH + Duration::from_secs(3300))
}

#[cfg(test)]
mod dispatch_tests {
    use super::*;
    use crate::connection::{
        cases::*,
        dispatch_cases::edit,
        tests::{pair, setup},
    };

    fn write_only(c: &mut Client, mut body: Value) {
        c.sequence += 1;
        let key = Key::derive(&c.access.raw);
        body["proofMac"] = json!(key.mac("request", (&c.hello.connection_id, c.sequence, &body)));
        c.socket.write_all(&packet(&body, false)).unwrap();
    }

    #[test]
    fn unread_job_acknowledgement() {
        let (owner, state) = setup();
        let dir = Fixture::new();
        state.lock().unwrap().jobs = crate::job_registry::Registry::recover(&dir.0);
        let connect = |a: &Access| {
            let mut h = a.hello();
            h.optional_capabilities = vec![
                "job.progress.v1".parse().unwrap(),
                "job.cancel.v1".parse().unwrap(),
            ];
            h.resume_generation = None;
            a.sign(&mut h);
            let (socket, worker) = crate::connection::tests::pair_with_worker(&state, false);
            (a.handshake(socket, h).unwrap(), worker)
        };
        use crate::connection::{
            dispatch_cases::{query, submit},
            job_cases::*,
        };
        let (mut c, worker) = connect(&owner);
        open(&mut c, &dir, 4096);
        let access = c.access();
        let cmd = start(&c, &dir.0.join("lost"));
        write_only(&mut c, cmd.clone());
        drop(c);
        // A successful write does not order the two independent peer threads.
        // Leave the acknowledgement unread and wait for disconnect processing.
        worker.join().unwrap();
        let (mut c, _) = connect(&access);
        let r = query(&mut c, &cmd);
        assert!(r["jobId"].is_string(), "{r}");
        assert_eq!(submit(&mut c, &cmd)["jobId"], r["jobId"]);
        assert_eq!(list(&mut c).len(), 1);
        let stop = cancel(&c, &r["jobId"]);
        submit(&mut c, &stop);
        wait(&mut c, &r["jobId"], "CANCELLED");
    }
    #[test]
    fn pipelined_duplicates_and_unread_response() {
        let (owner, state) = setup();
        let connect = || {
            let mut h = owner.hello();
            h.resume_generation = None;
            owner.sign(&mut h);
            owner.handshake(pair(&state, false), h).unwrap()
        };
        let dir = Fixture::new();
        let path = dir.0.join("pipeline.json");
        std::fs::write(&path, canonical(&document()).unwrap()).unwrap();
        let mut c = connect();
        c.request(open(&path)).unwrap();
        let mut cmd = edit(&c, 0);
        let key = Key::derive(&c.access.raw);
        let mut requests = vec![];
        for _ in 0..32 {
            let rid = owner.hello().request_id;
            cmd["requestId"] = json!(rid);
            write_only(&mut c, cmd.clone());
            requests.push(rid);
        }
        let mut count = 0;
        for (index, req) in requests.iter().enumerate() {
            let mut v = receive(&mut c.socket, false, false).unwrap();
            let mac: Credential = value(&v, "proofMac").unwrap();
            v.as_object_mut().unwrap().remove("proofMac");
            assert!(key.matches(
                "response",
                (&c.hello.connection_id, index as u64 + 2, &v),
                &mac
            ));
            let result: CommandResult = serde_json::from_value(v).unwrap();
            result.validate().unwrap();
            assert_eq!(&result.request_id, req);
            assert_eq!(result.new_revision, Some(Revision(1)));
            if !result.replayed {
                count += 1
            }
        }
        assert_eq!(count, 1);
        let mut lost = edit(&c, 1);
        lost["args"]["muted"] = json!(false);
        write_only(&mut c, lost.clone());
        let deadline = Instant::now() + Duration::from_secs(3);
        while state.lock().unwrap().stream.revision != 2 {
            assert!(Instant::now() < deadline);
            std::thread::yield_now();
        }
        // The original response is never read.
        drop(c);
        let mut c = connect();
        let r = c.request(lost).unwrap();
        assert_eq!(r["replayed"], true);
        assert_eq!(r["sequence"], "2");
        assert_eq!(state.lock().unwrap().stream.revision, 2);
        eprintln!(
            "B04 pipelined=32 committed once, replayed=31; B03 unread reply reconnect replay=1"
        );
    }
}
