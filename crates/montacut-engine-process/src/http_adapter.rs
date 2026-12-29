//! Opt-in, one request per stream. Only the control loop may dispatch.
use crate::{
    auth::{Active, Key, State},
    bootstrap::verify,
    frame_channel,
    public_boundary::ROUTES,
    recipe_adapter, sys,
};
use ErrorCode::*;
use montacut_protocol::*;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    io::{ErrorKind, Read, Write},
    net::{Shutdown, SocketAddr, TcpListener, TcpStream},
    time::{Duration, Instant},
};

pub struct OptIn(SocketAddr);
impl OptIn {
    pub fn new(addr: SocketAddr) -> Check<Self> {
        if addr != "127.0.0.1:0".parse().unwrap() {
            return Err(InvalidArgument);
        }
        Ok(Self(addr))
    }
}
pub struct Endpoint {
    pub address: SocketAddr,
    pub(crate) token: Credential,
}
impl Endpoint {
    pub fn bearer(&self) -> String {
        let Value::String(raw) = json!(self.token) else {
            unreachable!()
        };
        raw
    }
}
impl crate::client::Client {
    pub fn enable_http(&mut self, opt: OptIn) -> crate::Result<Endpoint> {
        self.http_access(json!({"type":"adapter.http.start","bind":opt.0.to_string()}))
    }
    pub fn http_ticket(&mut self) -> crate::Result<Endpoint> {
        self.http_access(json!({"type":"adapter.http.ticket"}))
    }
}
struct Grant {
    principal: Active,
    secret: Key,
}
pub(crate) struct Server {
    listener: TcpListener,
    addr: SocketAddr,
    owner: Active,
    grants: Vec<Grant>,
    peers: Vec<Peer>,
}
impl Server {
    pub fn bind(config: OptIn, owner: &Active) -> Check<Self> {
        let listener = TcpListener::bind(config.0).map_err(|failure| {
            #[cfg(test)]
            eprintln!("loopback bind OS code {:?}", failure.raw_os_error());
            let _ = failure;
            CapabilityUnavailable
        })?;
        listener
            .set_nonblocking(true)
            .map_err(|_| CapabilityUnavailable)?;
        let addr = listener.local_addr().map_err(|_| CapabilityUnavailable)?;
        Ok(Self {
            listener,
            addr,
            owner: owner.clone(),
            grants: vec![],
            peers: vec![],
        })
    }
    pub fn issue(&mut self, a: &Active, token: &Credential) -> u16 {
        self.grants.retain(|g| g.principal.id != a.id);
        self.grants.push(Grant {
            principal: a.clone(),
            secret: Key::derive(token),
        });
        self.addr.port()
    }
    pub fn poll(mut self, s: &mut State) -> Option<Self> {
        if !s.current(&self.owner) {
            return None;
        }
        self.grants.retain(|g| s.current(&g.principal));
        for _ in 0..8 {
            if self.peers.len() >= 8 {
                break;
            }
            let Ok((socket, _)) = self.listener.accept() else {
                break;
            };
            if socket.set_nonblocking(true).is_ok() {
                self.peers.push(Peer {
                    socket,
                    input: Vec::with_capacity(
                        MessageKind::Header.max() + MessageKind::Request.max() + 16384,
                    ),
                    output: vec![],
                    offset: 0,
                    drain_remaining: None,
                    end: Instant::now() + Duration::from_secs(5),
                    authorization: None,
                    job: None,
                })
            }
        }
        self.peers
            .retain_mut(|p| p.step(s, self.addr, &self.grants).unwrap_or(false));
        Some(self)
    }
}
struct Request<'a> {
    path: &'a str,
    body: &'a [u8],
    token: Credential,
}
type Http<T> = Result<T, u16>;
fn parse<'a>(buf: &'a [u8], addr: SocketAddr) -> Http<Option<Request<'a>>> {
    let Some(end) = buf.windows(4).position(|b| b == b"\r\n\r\n") else {
        return if buf.len() >= MessageKind::Header.max() {
            Err(431)
        } else {
            Ok(None)
        };
    };
    if end + 4 > MessageKind::Header.max() {
        return Err(431);
    }
    let header = std::str::from_utf8(&buf[..end]).map_err(|_| 400u16)?;
    if !header
        .bytes()
        .all(|b| b.is_ascii_graphic() || b" \r\n".contains(&b))
    {
        return Err(400);
    }
    let mut lines = header.split("\r\n");
    let mut line = lines.next().unwrap().split(' ');
    let (Some(method), Some(path), Some("HTTP/1.1"), None) =
        (line.next(), line.next(), line.next(), line.next())
    else {
        return Err(400);
    };
    if !method.bytes().all(|b| b.is_ascii_uppercase())
        || method.is_empty()
        || !path.starts_with('/')
        || path.contains("..")
        || path.contains("//")
        || path.contains(['%', '?', '#', '\\'])
    {
        return Err(400);
    }
    let mut h = HashMap::new();
    for l in lines {
        let (name, v) = l.split_once(':').ok_or(400u16)?;
        if name.is_empty()
            || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            || v.contains(['\r', '\n'])
            || h.insert(name.to_ascii_lowercase(), v.trim()).is_some()
        {
            return Err(400);
        }
    }
    if h.get("host") != Some(&addr.to_string().as_str())
        || [
            "origin",
            "cookie",
            "transfer-encoding",
            "content-encoding",
            "expect",
            "upgrade",
            "access-control-request-method",
        ]
        .iter()
        .any(|k| h.contains_key(*k))
        || method == "OPTIONS"
    {
        return Err(403);
    }
    let bearer = h
        .get("authorization")
        .and_then(|s| s.strip_prefix("Bearer "))
        .ok_or(401u16)?;
    let token = Credential::try_from(bearer.to_owned()).map_err(|_| 401u16)?;
    let length = h.get("content-length").copied().unwrap_or("0");
    if !length.bytes().all(|x| x.is_ascii_digit()) {
        return Err(400);
    }
    let n = length.parse::<usize>().map_err(|_| 400u16)?;

    if n > MessageKind::Request.max() {
        return Err(413);
    }
    let body = &buf[end + 4..];
    if body.len() > n {
        return Err(400);
    }
    if body.len() < n {
        return Ok(None);
    }
    let Some((verb, _)) = ROUTES.iter().find(|r| r.1 == path) else {
        return Err(404);
    };
    if *verb != method {
        return Err(405);
    }
    if method == "POST" && n == 0 {
        return Err(400);
    }
    if method == "POST"
        && h.get("content-type")
            .is_none_or(|v| !v.eq_ignore_ascii_case("application/json"))
    {
        return Err(415);
    }
    if method == "GET" && n != 0 {
        return Err(400);
    }
    Ok(Some(Request { path, body, token }))
}
pub(crate) fn route(s: &mut State, a: &Active, path: &str, v: Value) -> Check<Value> {
    if !s.current(a) {
        return Err(AuthFailed);
    }
    match path {
        "/api/command/execute" => recipe_adapter::execute(s, a, &v),
        "/api/command/status" if v["type"] == "command.status" => Ok(s.status(a, &v)),
        "/api/recipe/plan" => recipe_adapter::plan(s, a, &v),
        "/api/recipe/apply" => recipe_adapter::apply(s, a, v),
        "/api/bootstrap" => {
            let scopes = s.authority(a).1;
            if !scopes.contains(&Scope::ProjectRead) {
                return Err(PermissionDenied);
            }
            let doc = s.stream.document.as_ref().ok_or(SessionNotOpen)?;
            Ok(
                json!({"sessionId":s.identity.session_id,"sessionGeneration":s.identity.session_generation,"revision":Revision(s.stream.revision),"sequence":Sequence(s.stream.sequence),"rows":doc.view.0}),
            )
        }
        _ => Err(InvalidArgument),
    }
}
fn response(status: u16, mime: &str, body: &[u8]) -> Vec<u8> {
    let mut out=format!("HTTP/1.1 {status} {}\r\nContent-Type: {mime}\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n\r\n",if status==200{"OK"}else{"Error"},body.len()).into_bytes();
    out.extend_from_slice(body);
    out
}
fn reply(status: u16, v: Value) -> Vec<u8> {
    let data = serde_json::to_vec(&v).unwrap();
    if data.len() > MessageKind::Response.max() {
        return reject(413);
    }
    response(status, "application/json", &data)
}
fn reject(status: u16) -> Vec<u8> {
    reply(
        status,
        json!({"error":{"code":match status{401=>"AUTH_FAILED",403=>"FORBIDDEN",404=>"NOT_FOUND",405=>"METHOD_NOT_ALLOWED",413|431=>"MESSAGE_TOO_LARGE",415=>"UNSUPPORTED_MEDIA_TYPE",_=>"INVALID_ARGUMENT"}}}),
    )
}
fn authenticate<'a>(grants: &'a [Grant], token: &Credential) -> Http<&'a Active> {
    let key = Key::derive(token);
    let mut found = None;
    for g in grants {
        if verify(&key.0, &g.secret.0).is_ok() {
            found = Some(&g.principal)
        }
    }
    found.ok_or(401)
}
fn drain_chunk(socket: &mut impl Read, remaining: &mut usize) -> std::io::Result<bool> {
    let mut buf = [0; 16384];
    let limit = buf.len().min(*remaining);
    match socket.read(&mut buf[..limit]) {
        Ok(0) => Ok(false),
        Ok(n) => {
            sys::wipe(&mut buf[..n]);
            *remaining -= n;
            Ok(*remaining > 0)
        }
        Err(e) if e.kind() == ErrorKind::WouldBlock => Ok(true),
        Err(e) => Err(e),
    }
}

struct Peer {
    socket: TcpStream,
    input: Vec<u8>,
    output: Vec<u8>,
    offset: usize,
    drain_remaining: Option<usize>,
    end: Instant,
    authorization: Option<(Uuid, Generation)>,
    job: Option<(Uuid, Generation, frame_channel::Job)>,
}
impl Drop for Peer {
    fn drop(&mut self) {
        sys::wipe(&mut self.input)
    }
}
impl Peer {
    fn handle(
        input: &[u8],
        pending: &mut Option<(Uuid, Generation, frame_channel::Job)>,
        s: &mut State,
        addr: SocketAddr,
        grants: &[Grant],
    ) -> Http<Vec<u8>> {
        let Some(req) = parse(input, addr)? else {
            return Ok(vec![]);
        };
        let a = authenticate(grants, &req.token)?;
        if !s.current(a) {
            return Err(401);
        }
        let body = if req.body.is_empty() {
            Value::Null
        } else {
            decode(req.body).map_err(|_| 400u16)?
        };
        let command_evidence = json!({"commandId":body["commandId"],
            "baseRevision":body["baseRevision"],"kind":body["kind"]});
        let result = if req.path == "/api/preview/frame.png" {
            if body["transport"] != "f0" {
                return Err(400);
            }
            frame_channel::validate(s, a, &body)
                .and_then(|(r, d)| {
                    frame_channel::start(
                        r,
                        d,
                        &mut None,
                        s.stream.document.as_ref().unwrap().raw.clone(),
                    )
                })
                .map(|job| {
                    *pending = Some((a.connection.clone(), s.identity.session_generation, job));
                    Value::Null
                })
        } else {
            route(s, a, req.path, body)
        };
        // Server-side principal evidence; never log bearer credentials or source paths.
        if req.path == "/api/command/execute" || req.path == "/api/command/status" {
            let (role, _, _) = s.authority(a);
            let reply = result.as_ref().ok();
            let (undo_units, redo_units) = s.stream.history.depths();
            eprintln!(
                "{}",
                json!({"event":"http.command.observed",
                "clientId":a.id,"role":role,"path":req.path,
                "commandId":command_evidence["commandId"],"baseRevision":command_evidence["baseRevision"],
                "kind":command_evidence["kind"],"outcome":reply.map(|v| &v["outcome"]),
                "replayed":reply.map(|v| &v["replayed"]),
                "newRevision":reply.map(|v| &v["newRevision"]),
                "sequence":reply.map(|v| &v["sequence"]),
                "undoUnitId":reply.map(|v| &v["undoUnitId"]),
                "undoUnits":undo_units,"redoUnits":redo_units,
                "revision":Revision(s.stream.revision),"eventSequence":Sequence(s.stream.sequence),
                "clipCount":s.stream.document.as_ref().map(|d| d.view.0.iter().filter(|r| r["kind"] == "clips").count())})
            );
        }
        match result {
            Ok(_) if pending.is_some() => Ok(vec![]),
            Ok(value) => Ok(reply(200, value)),
            Err(code) => Ok(reply(403, json!({"error":{"code":code}}))),
        }
    }
    fn step(&mut self, s: &mut State, addr: SocketAddr, grants: &[Grant]) -> std::io::Result<bool> {
        if Instant::now() >= self.end {
            return Ok(false);
        }
        // A FIN lets the client finish reading even when it keeps its write half open.
        // Discard at most one chunk per poll under the original connection deadline.
        if let Some(remaining) = &mut self.drain_remaining {
            return drain_chunk(&mut self.socket, remaining);
        }
        if self.authorization.as_ref().is_some_and(|(id, generation)| {
            *generation != s.identity.session_generation
                || !grants.iter().any(|g| &g.principal.connection == id)
        }) {
            return Ok(false);
        }
        if let Some((id, generation, job)) = &self.job {
            if !job.is_finished() {
                return Ok(true);
            }
            if !grants.iter().any(|g| g.principal.connection == *id)
                || *generation != s.identity.session_generation
            {
                return Ok(false);
            }
            let Ok(png) = self.job.take().unwrap().2.join() else {
                return Ok(false);
            };
            self.output = match png {
                Ok(png) if png.entry.revision == s.stream.revision => {
                    response(200, "image/png", &png.entry.bytes)
                }
                Ok(_) => reply(409, json!({"error":{"code":RevisionConflict}})),
                Err(code) => reply(422, json!({"error":{"code":code}})),
            };
        }
        if self.output.is_empty() {
            let mut buf = [0; 16384];
            match self.socket.read(&mut buf) {
                Ok(0) => return Ok(false),
                Ok(n) => {
                    self.input.extend_from_slice(&buf[..n]);
                    sys::wipe(&mut buf[..n])
                }
                Err(e) if e.kind() == ErrorKind::WouldBlock => return Ok(true),
                Err(e) => return Err(e),
            }
            if let Ok(Some(r)) = parse(&self.input, addr)
                && let Ok(g) = authenticate(grants, &r.token)
            {
                self.authorization = Some((g.connection.clone(), s.identity.session_generation));
            }
            self.output =
                Self::handle(&self.input, &mut self.job, s, addr, grants).unwrap_or_else(reject);
            if self.output.is_empty() && self.job.is_none() {
                return Ok(true);
            }
            sys::wipe(&mut self.input);
            if self.job.is_some() {
                return Ok(true);
            }
        }
        match self.socket.write(&self.output[self.offset..]) {
            Ok(0) => Ok(false),
            Ok(n) => {
                self.offset += n;
                if self.offset == self.output.len() {
                    self.socket.shutdown(Shutdown::Write)?;
                    self.output = Vec::new();
                    self.drain_remaining = Some(MessageKind::Request.max());
                }
                Ok(true)
            }
            Err(e) if e.kind() == ErrorKind::WouldBlock => Ok(true),
            Err(e) => Err(e),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::connection::tests::setup;
    #[test]
    fn bind_policy() {
        for addr in [
            "0.0.0.0:0",
            "127.0.0.1:9090",
            "192.0.2.1:0",
            "[::1]:0",
            "127.0.0.2:0",
        ] {
            assert!(OptIn::new(addr.parse().unwrap()).is_err())
        }
        assert!(OptIn::new("127.0.0.1:0".parse().unwrap()).is_ok());
    }
    #[test]
    fn bounded_drain() {
        let mut remaining = 16384 + 7;
        let mut input = &[0u8; 32768][..];
        assert!(drain_chunk(&mut input, &mut remaining).unwrap());
        assert_eq!(remaining, 7);
        assert!(!drain_chunk(&mut input, &mut remaining).unwrap());
        assert_eq!(input.len(), 16384 - 7);
        let mut budget = 1024;
        assert!(!drain_chunk(&mut &[][..], &mut budget).unwrap());
        assert_eq!(budget, 1024);
    }
    #[test]
    fn strict_http() {
        let addr = "127.0.0.1:50001".parse().unwrap();
        let key = crate::auth::nonce();
        let t = json!(key);
        let token = t.as_str().unwrap();
        let valid = format!(
            "POST /api/command/execute HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{{}}"
        );
        for i in 0..valid.len() {
            assert!(parse(&valid.as_bytes()[..i], addr).unwrap().is_none())
        }
        assert!(parse(valid.as_bytes(), addr).unwrap().is_some());
        for (from, to, code) in [
            ("127.0.0.1", "localhost", 403),
            (":50001", "", 403),
            (":50001", ":50002", 403),
            ("Host:", "Origin: null\r\nHost:", 403),
            ("Authorization:", "Cookie:", 403),
            ("Authorization:", "X:", 401),
            ("POST", "OPTIONS", 403),
            ("POST", "GET", 405),
            ("POST", "POST ", 400),
            ("application/json", "text/plain", 415),
            ("Host:", "Host: a\r\nhOst:", 400),
            ("Host:", "Transfer-Encoding: chunked\r\nHost:", 403),
            ("Length: 2", "Length: 1048577", 413),
            ("/api/", "/api//", 400),
            ("/api/", "/api/../", 400),
            ("/api/", "/api/%2e/", 400),
            ("/api/", "/api%2F", 400),
            ("/api/", "http://127.0.0.1/api/", 400),
            ("execute", "execute?token=x", 400),
            ("execute", "unused", 404),
        ] {
            assert_eq!(
                parse(valid.replace(from, to).as_bytes(), addr).err(),
                Some(code),
                "{from}"
            );
            let bytes = reject(code);
            assert!(!bytes.windows(token.len()).any(|w| w == token.as_bytes()));
            assert!(!String::from_utf8_lossy(&bytes).contains("session"))
        }
        let oversized = valid.replace("Host:", &format!("X: {}\r\nHost:", "a".repeat(66000)));
        let large_length = valid.replace("Content-Length: ", "Content-Length: 1048577");
        for (request, status) in [(oversized, 431), (large_length, 413)] {
            let mut consumed = 0;
            for chunk in request.as_bytes().chunks(16384) {
                consumed += chunk.len();
                if let Err(code) = parse(&request.as_bytes()[..consumed], addr) {
                    assert_eq!(code, status);
                    break;
                }
            }
            assert_eq!(
                parse(&request.as_bytes()[..consumed], addr).err(),
                Some(status)
            );
            eprintln!("status={status} unread={}", request.len() - consumed);
            assert_eq!(consumed, if status == 431 { 65536 } else { request.len() });
        }
        assert_eq!(parse(&vec![65; 65537], addr).err(), Some(431));
        let (access, state) = setup();
        let mut s = state.lock().unwrap();
        let (a, _) = s.login(access.hello()).unwrap();
        let grants = [Grant {
            principal: a,
            secret: Key::derive(&key),
        }];
        assert!(authenticate(&grants, &key).is_ok());
        assert!(authenticate(&grants, &crate::auth::nonce()).is_err());
        assert!(s.http.is_none());
    }
    #[test]
    fn rotation_invalidates_grant_before_grace_ends() {
        let (access, state) = setup();
        let mut s = state.lock().unwrap();
        let (mut a, _) = s.login(access.hello()).unwrap();
        let pending = a.clone();
        assert!(s.current(&pending));
        s.command(&mut a, json!({"type":"auth.renew"})).unwrap();
        assert!(!s.current(&pending));
        assert!(matches!(
            route(&mut s, &pending, "/api/bootstrap", Value::Null),
            Err(AuthFailed)
        ));
    }
}

#[cfg(test)]
mod request_tests {
    use super::*;
    use crate::connection::{cases::*, dispatch_cases::id, tests::setup};
    #[test]
    fn authenticated_bytes_and_atomic_denials() {
        let (user, state) = setup();
        let mut s = state.lock().unwrap();
        let (mut a, _) = s.login(user.hello()).unwrap();
        let dir = Fixture::new();
        let path = dir.0.join("fixture");
        std::fs::write(&path, canonical(&document()).unwrap()).unwrap();
        s.command(&mut a, open(&path)).unwrap();
        let addr = "127.0.0.1:10001".parse().unwrap();
        let key = crate::auth::nonce();
        let grants = [Grant {
            principal: a.clone(),
            secret: Key::derive(&key),
        }];
        let token = json!(key);
        let header = format!(
            "Host: {addr}\r\nAuthorization: Bearer {}\r\n",
            token.as_str().unwrap()
        );
        let mut edit = json!({"type":"command.execute","protocolVersion":PROTOCOL_VERSION,"requestId":id(),"commandId":id(),"sessionId":s.identity.session_id,"sessionGeneration":"2","clientId":a.id,"source":"ui","baseRevision":"0","kind":"track.mute","args":{"trackId":"t","muted":true}});
        let packet = |v: &Value| {
            let body = v.to_string();
            format!(
                "POST /api/command/execute HTTP/1.1\r\n{header}Content-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            )
        };
        let call = |s: &mut State, msg: &str| {
            Peer::handle(msg.as_bytes(), &mut None, s, addr, &grants).unwrap_or_else(reject)
        };
        let bytes = packet(&edit);
        for (bad, code) in [
            (bytes.replace("Authorization:", "X:"), 401),
            (bytes.replace("Host:", "Origin: null\r\nHost:"), 403),
            (bytes.replace("POST", "GET"), 405),
            (bytes.replace("application/json", "text/plain"), 415),
            (bytes.replace("127.0.0.1", "localhost"), 403),
            (bytes.replace("/api/command/execute", "/api/disabled"), 404),
        ] {
            assert!(call(&mut s, &bad).starts_with(format!("HTTP/1.1 {code} ").as_bytes()));
            assert_eq!(s.stream.revision, 0);
            assert_eq!(s.stream.history.flags()["canUndo"], false);
        }
        let valid = call(&mut s, &bytes);
        assert!(valid.starts_with(b"HTTP/1.1 200 "));
        let body = |bytes: Vec<u8>| -> Value {
            let i = bytes.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
            decode(&bytes[i + 4..]).unwrap()
        };
        assert_eq!(body(valid)["outcome"], "Committed");
        assert_eq!(body(call(&mut s, &bytes))["replayed"], true);
        edit["args"]["muted"] = json!(false);
        assert_eq!(
            body(call(&mut s, &packet(&edit)))["error"]["code"],
            json!(CommandIdReused)
        );
        s.closed(&a);
        assert!(call(&mut s, &bytes).starts_with(b"HTTP/1.1 401 "));
        assert_eq!(s.stream.revision, 1);
    }
}

#[cfg(test)]
mod loopback_tests {
    use super::*;
    use crate::connection::tests::{pair, setup};
    // Keep this separate from the pure parser and dispatcher tests. A platform
    // that denies bind must report an actual failure here.
    #[test]
    fn opt_in_loopback() {
        let (user, state) = setup();
        let mut c = user.handshake(pair(&state, false), user.hello()).unwrap();
        assert!(state.lock().unwrap().http.is_none());
        let endpoint = c
            .enable_http(OptIn::new("127.0.0.1:0".parse().unwrap()).unwrap())
            .unwrap();
        let mut stream = TcpStream::connect(endpoint.address).unwrap();
        let msg = format!(
            "GET /api/bootstrap HTTP/1.1\r\nHost: {}\r\nAuthorization: Bearer {}\r\n\r\n",
            endpoint.address,
            endpoint.bearer()
        );
        stream.write_all(msg.as_bytes()).unwrap();
        for _ in 0..5 {
            let mut s = state.lock().unwrap();
            s.http = s.http.take().unwrap().poll(&mut s);
        }
        let mut response = vec![];
        stream
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        stream.read_to_end(&mut response).unwrap();
        assert!(response.starts_with(b"HTTP/1.1 403 "));
        assert!(
            response
                .ends_with(&serde_json::to_vec(&json!({"error":{"code":SessionNotOpen}})).unwrap())
        );
        let next = c.renew().unwrap();
        c.confirm(next).unwrap();
        let mut s = state.lock().unwrap();
        assert!(s.http.take().unwrap().poll(&mut s).is_none());
        assert!(TcpStream::connect(endpoint.address).is_err());
    }
}
