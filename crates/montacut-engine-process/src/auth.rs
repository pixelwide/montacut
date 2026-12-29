use crate::{
    Identity,
    bootstrap::{AuthStatus, hmac, uuid, verify},
    frame_ticket::Ticket,
    require, sys,
};
use ErrorCode::*;
use montacut_protocol::*;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet, VecDeque},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Policy {
    pub owner: Duration,
    pub auxiliary: Duration,
    pub grant: Duration,
    pub ticket: Duration,
    pub rotation: Duration,
    pub grace: Duration,
    pub authentication: Duration,
    pub window: Duration,
    pub penalty: Duration,
    pub attempts: usize,
    pub idle: Duration,
}
impl Default for Policy {
    fn default() -> Self {
        let d = Duration::from_secs;
        Self {
            owner: d(28800),
            auxiliary: d(1800),
            grant: d(60),
            ticket: d(10),
            rotation: d(30),
            grace: d(30),
            authentication: d(3),
            window: d(10),
            penalty: d(30),
            attempts: 5,
            idle: d(5),
        }
    }
}
impl Policy {
    pub(crate) fn validate(self) -> crate::Result<()> {
        let max = Self::default();
        let values = |p: Self| {
            [
                p.owner,
                p.auxiliary,
                p.grant,
                p.ticket,
                p.rotation,
                p.grace,
                p.authentication,
                p.window,
                p.penalty,
                p.idle,
            ]
        };
        require(
            self.attempts > 0
                && self.attempts <= 5
                && values(self)
                    .into_iter()
                    .zip(values(max))
                    .all(|(x, y)| !x.is_zero() && x <= y),
        )
    }
}
pub(crate) fn nonce() -> Credential {
    let mut bytes = sys::random();
    let value = Credential::encode(&bytes);
    sys::wipe(&mut bytes);
    value
}
#[derive(Clone)]
pub(crate) struct Key(pub(crate) [u8; 32]);
impl Drop for Key {
    fn drop(&mut self) {
        sys::wipe(&mut self.0)
    }
}
impl Key {
    pub fn derive(c: &Credential) -> Self {
        let mut b = c.decode();
        let key = hmac(&b, b"montacut/v1/key");
        sys::wipe(&mut b);
        Self(key)
    }
    pub fn mac(&self, label: &str, body: impl Serialize) -> Credential {
        let data = canonical(&("montacut/v1", label, body)).expect("typed transcript");
        Credential::encode(&hmac(&self.0, &data))
    }
    pub fn matches(&self, label: &str, body: impl Serialize, proof: &Credential) -> bool {
        verify(&self.mac(label, body).decode(), &proof.decode()).is_ok()
    }
    pub fn wrap(&self, label: &str, context: impl Serialize, value: &Credential) -> Credential {
        let mut bytes = value.decode();
        let mut pad = self.mac(label, context).decode();
        for (b, p) in bytes.iter_mut().zip(&pad) {
            *b ^= p
        }
        let result = Credential::encode(&bytes);
        sys::wipe(&mut bytes);
        sys::wipe(&mut pad);
        result
    }
}
pub(crate) fn unsigned<T: Serialize>(msg: &T, field: &str) -> Value {
    let mut v = serde_json::to_value(msg).unwrap();
    v.as_object_mut().unwrap().remove(field);
    v
}
pub(crate) fn client_mac(k: &Key, h: &ClientHello, socket: [u64; 2]) -> Credential {
    k.mac("client", (unsigned(h, "credential"), socket))
}
pub(crate) fn server_mac(k: &Key, h: &ClientHello, r: &ServerHello) -> Credential {
    k.mac("server", (h, unsigned(r, "serverProof")))
}
pub(crate) fn expiry(ttl: Duration) -> String {
    let seconds = (SystemTime::now() + ttl)
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs() as libc::time_t;
    // SAFETY: gmtime_r initializes the supplied tm for this bounded timestamp.
    unsafe {
        let mut tm = std::mem::zeroed();
        libc::gmtime_r(&seconds, &mut tm);
        format!(
            "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z",
            tm.tm_year + 1900,
            tm.tm_mon + 1,
            tm.tm_mday,
            tm.tm_hour,
            tm.tm_min,
            tm.tm_sec
        )
    }
}
fn ceiling(role: Role) -> Vec<Scope> {
    use Scope::*;
    let mut list = vec![ProjectRead];
    if role != Role::Observer {
        list.extend([
            ProjectEdit,
            HistoryWrite,
            MediaRead,
            MediaImport,
            AnalysisRun,
            RenderStart,
            JobCancelOwn,
        ]);
    }
    if matches!(role, Role::OwnerUi | Role::ToolEditor | Role::AgentAi) {
        list.push(PreviewRead)
    }
    if matches!(role, Role::OwnerUi | Role::ToolEditor) {
        list.push(ProjectSave)
    }
    if role == Role::OwnerUi {
        list.extend([ProjectLifecycle, JobCancelAny, AuthManage])
    }
    list
}
struct Token {
    key: Key,
    end: Instant,
    seen: HashSet<Credential>,
}
impl Token {
    fn new(raw: &Credential, ttl: Duration) -> Self {
        Self {
            key: Key::derive(raw),
            end: Instant::now() + ttl,
            seen: HashSet::new(),
        }
    }
    fn check(&mut self, n: &Credential, now: Instant) -> Check {
        if self.seen.contains(n) {
            return Err(AuthFailed);
        }
        if now >= self.end {
            return Err(AuthExpired);
        }
        if self.seen.len() >= 16384 {
            return Err(Busy);
        }
        self.seen.insert(n.clone());
        Ok(())
    }
}
struct Record {
    role: Role,
    scopes: Vec<Scope>,
    ttl: Duration,
    token: Token,
    previous: Option<Token>,
    grant: Option<Token>,
    generation: u64,
    live: Option<Uuid>,
    ticket: Option<Ticket>,
    frame: Option<Uuid>,
}
impl Record {
    fn new(role: Role, scopes: Vec<Scope>, ttl: Duration, token: Token) -> Self {
        Self {
            role,
            scopes,
            ttl,
            token,
            previous: None,
            grant: None,
            generation: 0,
            live: None,
            ticket: None,
            frame: None,
        }
    }
    fn disconnect(&mut self) {
        self.live = None;
        self.frame = None;
        self.ticket = None
    }
}
pub(crate) struct State {
    pub http: Option<crate::http_adapter::Server>,
    pub recipe_key: Key,
    pub policy: Policy,
    pub stream: crate::event_stream::Stream,
    pub identity: Identity,
    pub sockets: [[u64; 2]; 2],
    pub(crate) commands: crate::command_ledger::Ledger,
    pub(crate) opens: crate::command_ledger::Ledger,
    pub(crate) jobs: crate::job_registry::Registry,
    conversion: crate::conversion_service::Service,
    records: HashMap<Uuid, Record>,
    owner: Uuid,
    grace: Option<Instant>,
    failures: VecDeque<Instant>,
    limited: Option<Instant>,
    pub stats: AuthStatus,
}
#[derive(Clone)]
pub(crate) struct Active {
    pub id: Uuid,
    pub connection: Uuid,
    pub key: Key,
    pub frame: Option<Uuid>,
    pub sequence: u64,
    pub jobs_enabled: bool,
}
impl State {
    pub fn new(
        identity: Identity,
        sockets: [[u64; 2]; 2],
        owner: &Credential,
        policy: Policy,
    ) -> Self {
        let id = identity.engine_instance_id.clone();
        let record = Record::new(
            Role::OwnerUi,
            ceiling(Role::OwnerUi),
            policy.owner,
            Token::new(owner, policy.owner),
        );
        Self {
            http: None,
            recipe_key: Key::derive(&nonce()),
            policy,
            identity,
            sockets,
            stream: Default::default(),
            commands: Default::default(),
            opens: Default::default(),
            jobs: Default::default(),
            conversion: Default::default(),
            records: HashMap::from([(id.clone(), record)]),
            owner: id,
            grace: None,
            failures: VecDeque::new(),
            limited: None,
            stats: Default::default(),
        }
    }
    pub fn tick(&mut self, now: Instant) {
        if self.limited.is_some_and(|t| now >= t) {
            self.limited = None;
            self.failures.clear()
        }
        self.stats.limited = self.limited.is_some();
        let owner = self.records.get_mut(&self.owner).unwrap();
        if owner.live.is_some() && owner.token.end <= now {
            owner.disconnect();
            self.grace = Some(now + self.policy.grace)
        }
        let revoke = self.grace.is_some_and(|t| now >= t);
        if revoke {
            self.grace = None
        }
        self.records.retain(|id, r| {
            if r.previous.as_ref().is_some_and(|t| t.end <= now) {
                r.previous = None
            }
            if r.ticket.as_ref().is_some_and(|t| t.end <= now) {
                r.ticket = None
            }
            if r.token.end <= now {
                r.disconnect();
                r.token.seen.clear()
            }
            if let Some(g) = &mut r.grant {
                if g.end <= now {
                    g.seen.clear()
                }
            }
            *id == self.owner
                || (!revoke
                    && (r.token.end + Duration::from_secs(30) > now
                        || r.grant
                            .as_ref()
                            .is_some_and(|g| g.end + Duration::from_secs(30) > now)))
        });
        self.jobs
            .retain_live(|id| self.records.values().any(|r| r.live.as_ref() == Some(id)));
        if revoke {
            self.jobs.abort_all(now, &mut self.commands)
        }
        self.jobs.tick(now, &mut self.commands);
        self.stats.owner_connected = self.records[&self.owner].live.is_some();
        self.stats.changes_blocked = !self.stats.owner_connected;
        self.stats.authenticated = self.records.values().filter(|r| r.live.is_some()).count();
        self.stats.auxiliary = self.stats.authenticated - usize::from(self.stats.owner_connected);
        self.stats.frames = self.records.values().filter(|r| r.frame.is_some()).count();
    }
    pub fn failed(&mut self, now: Instant) {
        self.stats.failures += 1;
        self.failures
            .retain(|t| now.saturating_duration_since(*t) < self.policy.window);
        self.failures.push_back(now);
        if self.failures.len() >= self.policy.attempts {
            self.limited = Some(now + self.policy.penalty);
            self.failures.clear();
            self.stats.limited = true
        }
    }
    pub(crate) fn current(&self, a: &Active) -> bool {
        self.valid(a)
            && a.frame.is_none()
            && verify(&a.key.0, &self.records[&a.id].token.key.0).is_ok()
    }
    pub fn valid(&self, a: &Active) -> bool {
        self.records.get(&a.id).is_some_and(|r| {
            let now = Instant::now();
            if r.live.as_ref() != Some(&a.connection) || r.token.end <= now {
                return false;
            }
            if a.frame.is_some() {
                return a.frame == r.frame;
            }
            // The grace credential may also have opened this control stream.
            verify(&a.key.0, &r.token.key.0).is_ok()
                || r.previous
                    .as_ref()
                    .is_some_and(|old| old.end > now && verify(&a.key.0, &old.key.0).is_ok())
        })
    }
    pub fn closed(&mut self, a: &Active) {
        if a.frame.is_none() {
            self.stream.remove(&a.connection)
        }
        // Closing an expired rotation key must release the live slot, but
        // a delayed EOF from a superseded stream must not affect its successor.
        let Some(r) = self.records.get_mut(&a.id) else {
            return;
        };
        if r.live.as_ref() != Some(&a.connection) || (a.frame.is_some() && r.frame != a.frame) {
            return;
        }
        if a.frame.is_some() {
            r.frame = None;
            return;
        }
        self.jobs.forget(&a.connection);
        r.disconnect();
        if a.id == self.owner {
            self.grace = Some(Instant::now() + self.policy.grace);
            self.stats.changes_blocked = true
        }
    }
    pub fn login(&mut self, h: ClientHello) -> Check<(Active, Value)> {
        let now = Instant::now();
        self.tick(now);
        if h.expected_engine_instance_id != self.identity.engine_instance_id
            || h.resume_session_id
                .as_ref()
                .is_some_and(|id| *id != self.identity.session_id)
            || h.resume_generation
                .is_some_and(|g| g != self.identity.session_generation)
        {
            return Err(AuthFailed);
        }
        let grant = h.auth_kind == AuthKind::Grant;
        let full = grant
            && self
                .records
                .values()
                .filter(|r| r.role != Role::OwnerUi && r.generation > 0 && r.token.end > now)
                .count()
                >= 7;
        let dummy = Key([0; 32]);
        let valid = |key: &Key| {
            verify(
                &client_mac(key, &h, self.sockets[0]).decode(),
                &h.credential.decode(),
            )
            .is_ok()
        };
        let record = self.records.get_mut(&h.client_id);
        let current = record.as_ref().and_then(|r| {
            if grant {
                r.grant.as_ref()
            } else {
                Some(&r.token)
            }
        });
        let old = record.as_ref().and_then(|r| r.previous.as_ref());
        let primary = valid(current.map_or(&dummy, |t| &t.key));
        let fallback = valid(old.map_or(&dummy, |t| &t.key));
        let r = record.ok_or(AuthFailed)?;
        let token = if grant {
            r.grant.as_mut().filter(|_| primary)
        } else if primary {
            Some(&mut r.token)
        } else {
            r.previous.as_mut().filter(|_| fallback)
        }
        .ok_or(AuthFailed)?;
        token.check(&h.client_nonce, now)?;
        let key = token.key.clone();
        let expires = token.end;
        let role = r.role;
        let (version, enabled, disabled) = h.negotiate(
            PROTOCOL_VERSION,
            PROTOCOL_VERSION,
            &crate::dispatcher::ENABLED
                .iter()
                .filter(|name| {
                    role == Role::OwnerUi
                        || !matches!(**name, "preview.shm_rgba8.v1" | "schema.convert_copy.v1")
                })
                .map(|name| name.parse().unwrap())
                .collect::<Vec<_>>(),
        )?;
        // Budget the complete typed reply before consuming a one-time grant.
        let disabled_size = canonical(&disabled)?.len();
        if disabled_size + 4096 > MessageKind::PreAuth.max() {
            return Err(MessageTooLarge);
        }
        if full {
            return Err(Busy);
        }
        if grant && self.stats.changes_blocked && self.grace.is_none() {
            return Err(AuthFailed);
        }
        let server_nonce = nonce();
        let mut session_key = key.clone();
        let issued = if grant {
            let raw = nonce();
            let sealed = key.wrap("exchange", (&h, &server_nonce), &raw);
            r.token = Token::new(&raw, r.ttl);
            session_key = r.token.key.clone();
            r.grant = None;
            Some(sealed)
        } else {
            None
        };
        r.disconnect();
        r.generation += 1;
        let connection = uuid();
        r.live = Some(connection.clone());
        if h.client_id == self.owner {
            self.grace = None;
            self.stats.changes_blocked = false
        }
        let mut limits = LIMITS;
        limits.auth_seconds = self.policy.authentication.as_secs().max(1) as u32;
        let mut response = ServerHello {
            request_id: h.request_id.clone(),
            protocol_version: version,
            engine_version: env!("CARGO_PKG_VERSION").parse().unwrap(),
            engine_instance_id: self.identity.engine_instance_id.clone(),
            connection_id: connection.clone(),
            connection_generation: Generation(r.generation),
            session_id: Some(self.identity.session_id.clone()),
            session_generation: Some(self.identity.session_generation),
            capabilities: enabled,
            disabled_capabilities: disabled,
            granted_scopes: r.scopes.clone(),
            limits,
            clock: Object::from_iter([("unit".into(), json!("ns"))]),
            requires_bootstrap: true,
            token_expires_at: expiry(
                (if grant { r.token.end } else { expires }).saturating_duration_since(now),
            ),
            role: r.role,
            server_nonce,
            server_proof: nonce(),
            issued_credential: issued,
        };
        let jobs_enabled = ["job.progress.v1", "job.cancel.v1"]
            .iter()
            .all(|n| response.capabilities.contains(&n.parse().unwrap()));
        if jobs_enabled
            && r.role != Role::McpBridge
            && (r.scopes.contains(&Scope::ProjectRead) || r.scopes.contains(&Scope::RenderStart))
        {
            self.jobs.listen(
                connection.clone(),
                h.client_id.clone(),
                h.client_id == self.owner,
            );
        }
        response.server_proof = server_mac(&key, &h, &response);
        Ok((
            Active {
                jobs_enabled,
                id: h.client_id,
                connection,
                key: session_key,
                frame: None,
                sequence: 0,
            },
            serde_json::to_value(response).unwrap(),
        ))
    }

    pub(crate) fn authority(&self, a: &Active) -> (Role, &[Scope], bool) {
        let record = &self.records[&a.id];
        (record.role, &record.scopes, self.owner == a.id)
    }
    pub fn heartbeat(&self) -> Value {
        crate::project_session::heartbeat(
            &self.identity,
            self.stream.sequence,
            self.stream.revision,
            self.stats.changes_blocked,
        )
    }
    pub fn command(&mut self, a: &mut Active, v: Value) -> Check<Value> {
        if !self.valid(a) {
            return Err(AuthFailed);
        }
        if a.frame.is_some() {
            return Err(CapabilityUnavailable);
        }
        let op = v["type"].as_str().ok_or(InvalidArgument)?;
        // Reject unauthorized management before parsing any target-specific data.
        if op.starts_with("auth.")
            && !matches!(op, "auth.renew" | "auth.renew.confirm")
            && a.id != self.owner
        {
            return Err(PermissionDenied);
        }

        let owner = a.id == self.owner;
        let now = Instant::now();
        let r = &self.records[&a.id];
        let has = |scope| r.scopes.contains(&scope);
        match op {
            "adapter.http.start" | "adapter.http.ticket" => {
                if !self.current(a) {
                    return Err(AuthFailed);
                }
                if op == "adapter.http.start" {
                    if v.as_object().unwrap().len() != 2 {
                        return Err(InvalidArgument);
                    }
                    if !owner {
                        return Err(PermissionDenied);
                    }
                    let addr = field::<String>(&v, "bind")?
                        .parse()
                        .map_err(|_| InvalidArgument)?;
                    let opt = crate::http_adapter::OptIn::new(addr)?;
                    if self.http.is_some() {
                        return Err(Busy);
                    }
                    self.http = Some(crate::http_adapter::Server::bind(opt, a)?);
                }
                let raw = nonce();
                let port = self
                    .http
                    .as_mut()
                    .ok_or(CapabilityUnavailable)?
                    .issue(a, &raw);
                let mut reply = seal(a, &v, &raw);
                reply["port"] = json!(port);
                Ok(reply)
            }
            "adapter.mcp" | "recipe.plan" | "recipe.apply" => {
                if !self.current(a) {
                    return Err(AuthFailed);
                }
                let result = match op {
                    "adapter.mcp" => crate::mcp_adapter::call(self, a, &v["request"]),
                    "recipe.plan" => crate::recipe_adapter::plan(self, a, &v["command"])?,
                    _ => crate::recipe_adapter::apply(self, a, v["plan"].clone())?,
                };
                Ok(json!({"type":"adapter.result","result":result}))
            }
            "project.inspect" | "conversion.consent" | "conversion.decline"
            | "conversion.apply" => {
                if !owner || !has(Scope::ProjectLifecycle) || !self.current(a) {
                    return Err(PermissionDenied);
                }
                self.conversion
                    .handle(&a.id, &v, &mut self.opens, self.stream.document.is_some())
            }
            "command.execute" => Ok(self.dispatch(a, &v)),
            "job.list" | "job.get" => {
                if !a.jobs_enabled {
                    return Err(CapabilityUnavailable);
                }
                if r.role == Role::McpBridge || !has(Scope::ProjectRead) || !self.current(a) {
                    return Err(PermissionDenied);
                }
                Ok(self
                    .jobs
                    .query(&a.id, owner, &v)
                    .unwrap_or_else(|e| crate::dispatcher::failure(&v, e, Scope::ProjectRead)))
            }
            "command.status" => Ok(self.status(a, &v)),
            "project.open" if v.get("commandId").is_some() => Ok(self.open_once(a, &v)),
            "ping" => Ok(json!({"type":"pong"})),
            "session.heartbeat" => Ok(self.heartbeat()),
            "session.bootstrap" => {
                if !has(Scope::ProjectRead) {
                    return Err(PermissionDenied);
                }
                if self.stream.document.is_none() {
                    return Err(SessionNotOpen);
                }
                if v.as_object().unwrap().len() != 2 {
                    return Err(InvalidArgument);
                }
                let req: BootstrapRequest =
                    serde_json::from_value(v).map_err(|_| InvalidArgument)?;
                self.stream.subscribe(
                    &self.identity,
                    a.connection.clone(),
                    req.request_id.clone(),
                    &r.scopes,
                    if a.jobs_enabled && r.role != Role::McpBridge {
                        self.jobs.list(&a.id, owner, true)
                    } else {
                        vec![]
                    },
                )?;
                Ok(json!({"type":"bootstrap.accepted","requestId":req.request_id}))
            }
            "project.open" | "project.close" | "session.reset" => {
                if !owner || !has(Scope::ProjectLifecycle) {
                    return Err(PermissionDenied);
                }
                let request: UuidV7 = field(&v, "requestId")?;
                if op != "project.open" && v.as_object().unwrap().len() != 2 {
                    return Err(InvalidArgument);
                }
                let mut changed = true;
                let reply = match op {
                    "project.open" => {
                        if v.as_object().unwrap().len() != 3 {
                            return Err(InvalidArgument);
                        }
                        let path = v["path"].as_str().ok_or(InvalidArgument)?;
                        if let Some(doc) = crate::project_session::Document::open(
                            path,
                            self.stream.document.as_ref(),
                        )? {
                            self.stream.document = Some(doc)
                        } else {
                            changed = false
                        }
                        "project.opened"
                    }
                    "project.close" => {
                        if self.stream.document.is_none() {
                            return Err(SessionNotOpen);
                        }
                        self.stream.publish(&self.identity, "session.closing");
                        self.stream.document = None;
                        "project.closed"
                    }
                    _ => {
                        self.stream
                            .document
                            .as_mut()
                            .ok_or(SessionNotOpen)?
                            .rebuild()?;
                        "session.reset"
                    }
                };
                if changed {
                    self.identity.session_generation.0 += 1;
                    self.stream.sequence = 0;
                    self.stream.revision = 0;
                    self.jobs.reset();
                    self.commands = Default::default();
                    self.stream.history = Default::default();
                    self.stream.reviews = Default::default();
                    self.records.retain(|id, _| *id == self.owner);
                    self.stream.retire_except(&a.connection);
                    let owner = self.records.get_mut(&self.owner).unwrap();
                    owner.frame = None;
                    owner.ticket = None;
                    if op == "session.reset" {
                        self.stream.publish(&self.identity, "session.reset")
                    }
                }
                Ok(
                    json!({"type":reply,"requestId":request,"sessionId":self.identity.session_id,"sessionGeneration":self.identity.session_generation,"revision":Revision(self.stream.revision),"sequence":Sequence(self.stream.sequence),"projectId":self.stream.document.as_ref().map(|d|d.id()),"requiresBootstrap":true}),
                )
            }
            "auth.grant.create" | "auth.revoke" if !owner || !has(Scope::AuthManage) => {
                Err(PermissionDenied)
            }
            "auth.grant.create" => {
                let id: Uuid = field(&v, "clientId")?;
                if self.grace.is_some() {
                    return Err(PermissionDenied);
                }
                let role: Role = field(&v, "role").map_err(|_| PermissionDenied)?;
                let scopes: Vec<Scope> = field(&v, "scopes").map_err(|_| PermissionDenied)?;
                let ttl = Duration::from_millis(field(&v, "ttlMs")?);
                if id == self.owner
                    || role == Role::OwnerUi
                    || ttl.is_zero()
                    || ttl > self.policy.auxiliary
                    || scopes.is_empty()
                    || scopes.len() > ceiling(role).len()
                    || scopes.iter().collect::<HashSet<_>>().len() != scopes.len()
                    || scopes
                        .iter()
                        .any(|s| !ceiling(role).contains(s) || !has(*s))
                {
                    return Err(PermissionDenied);
                }
                if (self.records.len() >= 128 && !self.records.contains_key(&id))
                    || self.records.get(&id).is_some_and(|r| {
                        r.token.end > now || r.grant.as_ref().is_some_and(|g| g.end > now)
                    })
                {
                    return Err(Busy);
                }
                let raw = nonce();
                let mut rec = Record::new(role, scopes, ttl, Token::new(&nonce(), Duration::ZERO));
                rec.generation = self.records.get(&id).map_or(0, |r| r.generation);
                rec.grant = Some(Token::new(&raw, self.policy.grant));
                self.records.insert(id, rec);
                Ok(seal(a, &v, &raw))
            }
            "auth.revoke" => {
                let id: Uuid = field(&v, "clientId")?;
                if id == self.owner {
                    return Err(PermissionDenied);
                }
                if let Some(r) = self.records.get_mut(&id) {
                    r.disconnect();
                    r.previous = None;
                    r.grant = None;
                    r.token.end = now;
                    r.token.key = Key(sys::random());
                }
                Ok(json!({"type":"auth.revoked"}))
            }
            "auth.renew" => {
                let r = self.records.get_mut(&a.id).unwrap();
                if r.previous.is_some() || verify(&a.key.0, &r.token.key.0).is_err() {
                    return Err(Busy);
                }
                let raw = nonce();
                let mut old = std::mem::replace(&mut r.token, Token::new(&raw, r.ttl));
                old.end = old.end.min(now + self.policy.rotation);
                r.previous = Some(old);
                let mut response = seal(a, &v, &raw);
                response["tokenExpiresAt"] = json!(expiry(r.ttl));
                Ok(response)
            }
            "auth.renew.confirm" => {
                let proof: Credential = field(&v, "proof")?;
                let r = self.records.get_mut(&a.id).unwrap();
                if !r
                    .token
                    .key
                    .matches("confirm", (&a.connection, a.sequence), &proof)
                {
                    return Err(AuthFailed);
                }
                r.previous = None;
                r.ticket = None;
                r.frame = None;
                a.key = r.token.key.clone();
                Ok(json!({"type":"auth.renewed"}))
            }
            "frame.channel.issue" => {
                if !has(Scope::PreviewRead) {
                    return Err(PermissionDenied);
                }
                let raw = nonce();
                let r = self.records.get_mut(&a.id).unwrap();
                r.ticket = Some(Ticket::new(&raw, self.policy.ticket));
                Ok(seal(a, &v, &raw))
            }
            _ => {
                let required = match op {
                    "command.execute" | "command.batch" => Scope::ProjectEdit,
                    "project.save" => Scope::ProjectSave,
                    "render.start" => Scope::RenderStart,
                    "project.read" => Scope::ProjectRead,
                    _ => Scope::AuthManage,
                };
                if !has(required)
                    || (!owner && self.stats.changes_blocked && required != Scope::ProjectRead)
                {
                    Err(PermissionDenied)
                } else {
                    Err(if self.stream.document.is_some() {
                        CapabilityUnavailable
                    } else {
                        SessionNotOpen
                    })
                }
            }
        }
    }
    pub(crate) fn generation(&self, a: &Active) -> Generation {
        Generation(self.records[&a.id].generation)
    }
    pub fn frame_login(&mut self, v: Value) -> Check<(Active, Value)> {
        let id: Uuid = field(&v, "clientId").map_err(|_| AuthFailed)?;
        let r = self.records.get_mut(&id).ok_or(AuthFailed)?;
        let connection = r.live.clone().ok_or(AuthFailed)?;
        let t = r.ticket.as_ref().ok_or(AuthFailed)?;
        if t.end <= Instant::now()
            || r.token.end <= Instant::now()
            || v["connectionId"] != json!(connection)
            || v["connectionGeneration"] != json!(Generation(r.generation))
            || v["sessionId"] != json!(self.identity.session_id)
            || v["sessionGeneration"] != json!(self.identity.session_generation)
            || !r.scopes.contains(&Scope::PreviewRead)
        {
            return Err(AuthFailed);
        }
        let key = t.key.clone();
        let response = t.authenticate(&v, self.sockets[1])?;
        let frame = Some(uuid());
        r.ticket = None;
        r.frame = frame.clone();
        Ok((
            Active {
                id,
                connection,
                key,
                jobs_enabled: false,
                frame,
                sequence: 0,
            },
            response,
        ))
    }
}
pub(crate) fn field<T: serde::de::DeserializeOwned>(v: &Value, k: &str) -> Check<T> {
    serde_json::from_value(v[k].clone()).map_err(|_| InvalidArgument)
}
fn seal(a: &Active, v: &Value, raw: &Credential) -> Value {
    let n = nonce();
    let issued = a.key.wrap("issue", (&a.connection, a.sequence, v, &n), raw);
    json!({"type":"auth.issued","issuedCredential":issued,"serverNonce":n})
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn defaults_and_bounds() {
        let p = Policy::default();
        let d = Duration::from_secs;
        assert_eq!(
            [
                p.owner,
                p.auxiliary,
                p.grant,
                p.ticket,
                p.rotation,
                p.grace,
                p.authentication,
                p.window,
                p.penalty,
                p.idle
            ],
            [28800, 1800, 60, 10, 30, 30, 3, 10, 30, 5].map(d)
        );
        assert_eq!(p.attempts, 5);
        assert!(
            Policy {
                owner: d(28801),
                ..p
            }
            .validate()
            .is_err()
        );
        assert!(Policy { attempts: 0, ..p }.validate().is_err());
    }
    #[test]
    fn roles() {
        for role in [
            Role::AgentAi,
            Role::ToolEditor,
            Role::McpBridge,
            Role::Observer,
        ] {
            assert!(!ceiling(role).contains(&Scope::AuthManage))
        }
        assert_eq!(ceiling(Role::Observer), [Scope::ProjectRead]);
        assert!(!ceiling(Role::AgentAi).contains(&Scope::ProjectSave));
        assert!(!ceiling(Role::McpBridge).contains(&Scope::PreviewRead));
    }
}
