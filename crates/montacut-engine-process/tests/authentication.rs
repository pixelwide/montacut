#[path = "support/edit_probe.rs"]
mod edit_probe;
use montacut_engine_process::{
    EngineProcess, Error, Options, Policy,
    client::{Access, Client},
};
use montacut_protocol::*;
use serde_json::{Value, json};
use std::{
    fs,
    io::{Read, Write},
    os::unix::{
        fs::{MetadataExt, PermissionsExt, symlink},
        net::{UnixListener, UnixStream},
    },
    path::{Path, PathBuf},
    process::Command,
    thread,
    time::Duration,
};
const BIN: &str = env!("CARGO_BIN_EXE_montacut-engine");
struct Base(PathBuf);
impl Base {
    fn new() -> Self {
        // SAFETY: arc4random requires no arguments or writable buffers.
        // Fixtures double as engine runtime bases, so they must satisfy
        // the socket-path limit regardless of checkout path length.
        let base = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("t{:08x}", unsafe { libc::arc4random() }));
        fs::create_dir(&base).unwrap();
        fs::set_permissions(&base, fs::Permissions::from_mode(0o700)).unwrap();
        Self(base)
    }
    fn launch(&self, policy: Policy) -> EngineProcess {
        EngineProcess::start_in(
            Path::new(BIN),
            &self.0,
            Options {
                policy,
                ..Default::default()
            },
        )
        .unwrap()
    }
}
impl Drop for Base {
    fn drop(&mut self) {
        let _ = fs::remove_dir(&self.0);
    }
}

use ErrorCode::*;
use std::time::Instant;
fn ms(n: u64) -> Duration {
    Duration::from_millis(n)
}
fn short() -> Policy {
    Policy {
        window: Duration::from_nanos(1),
        penalty: ms(1),
        ..Default::default()
    }
}
fn denied<T>(r: Result<T, Error>, code: ErrorCode) {
    assert_eq!(r.err(), Some(Error::Remote(code)))
}
fn ping(c: &mut Client) {
    assert_eq!(c.request(json!({"type":"ping"})).unwrap()["type"], "pong")
}
fn observer(c: &mut Client) -> Access {
    c.grant(
        Access::fresh_id(),
        Role::Observer,
        &[Scope::ProjectRead],
        Duration::from_secs(30),
    )
    .unwrap()
}
fn raw(s: &mut UnixStream, v: &Value) -> Value {
    let data = serde_json::to_vec(v).unwrap();
    s.write_all(&(data.len() as u32).to_be_bytes()).unwrap();
    s.write_all(&data).unwrap();
    let mut header = [0; 4];
    s.read_exact(&mut header).unwrap();
    let n = u32::from_be_bytes(header) as usize;
    assert!(n <= 16384);
    let mut body = vec![0; n];
    s.read_exact(&mut body).unwrap();
    decode(&body).unwrap()
}
fn closed(s: &mut UnixStream) {
    match s.read(&mut [0; 1]) {
        Ok(0) => (),
        Err(e) if e.kind() == std::io::ErrorKind::ConnectionReset => (),
        _ => panic!("peer remained open"),
    }
}
fn wait_for(p: &mut EngineProcess, condition: impl Fn(&montacut_engine_process::Status) -> bool) {
    let end = Instant::now() + Duration::from_secs(3);
    loop {
        if condition(&p.status().unwrap()) {
            return;
        }
        assert!(Instant::now() < end);
        thread::sleep(ms(5))
    }
}
fn count(id: &str, i: usize) {
    eprintln!("M06-03 measured {id}={i}")
}
#[test]
fn reconnect_and_rotation() {
    let base = Base::new();
    let mut p = base.launch(short());
    let mut a = p.owner();
    let mut c = a.connect().unwrap();
    let session = c.hello.session_id.clone();
    let g = c.hello.session_generation;
    for i in 1..=100 {
        let mut next = a.connect().unwrap();
        assert_eq!(next.hello.session_id, session);
        assert_eq!(next.hello.session_generation, g);
        assert_eq!(
            next.hello.connection_generation.0,
            c.hello.connection_generation.0 + 1
        );
        assert!(c.request(json!({"type":"ping"})).is_err());
        ping(&mut next);
        c = next;
        count("A02", i)
    }
    for i in 1..=20 {
        let next = c.renew().unwrap();
        c.confirm(next.clone()).unwrap();
        denied(a.connect(), AuthFailed);
        a = next;
        c = a.connect().unwrap();
        ping(&mut c);
        count("A14", i)
    }
    let mut h = a.hello();
    a.sign(&mut h);
    let _keep = a.connect_with(h.clone()).unwrap();
    denied(a.connect_with(h), AuthFailed);
    p.shutdown().unwrap();
    let fresh = base.launch(short());
    let mut stale = a.clone();
    let new = fresh.owner();
    stale.paths = new.paths;
    stale.sockets = new.sockets;
    stale.identity = new.identity;
    stale.client_id = new.client_id;
    denied(stale.connect(), AuthFailed);
}
#[test]
fn negative_proofs_and_unauthorized() {
    let base = Base::new();
    let p = base.launch(short());
    let a = p.owner();
    for i in 1..=100 {
        let mut h = a.hello();
        h.credential = Credential::encode(&[0; 32]);
        let response = raw(&mut a.dial(false).unwrap(), &json!(h));
        assert_eq!(
            response,
            json!({"type":"error","error":{"code":AuthFailed}})
        );
        count("A03", i)
    }
    for i in 1..=20 {
        let mut h = json!(a.hello());
        h.as_object_mut().unwrap().remove("credential");
        assert_eq!(
            raw(&mut a.dial(false).unwrap(), &h)["error"]["code"],
            json!(AuthFailed)
        );
        let mut stream = a.dial(false).unwrap();
        assert_eq!(
            raw(&mut stream, &json!({"type":"command.execute"})),
            json!({"type":"error","error":{"code":AuthRequired}})
        );
        closed(&mut stream);
        count("A04", i)
    }
    for i in 1..=20 {
        let mut f = a.dial(true).unwrap();
        f.write_all(&[1, 0, 0, 0, 2, 0, 0, 0, 0, 123, 125]).unwrap();
        let mut header = [0; 9];
        f.read_exact(&mut header).unwrap();
        assert_eq!(header[0], 4);
        let mut bytes = vec![0; u32::from_be_bytes(header[1..5].try_into().unwrap()) as usize];
        f.read_exact(&mut bytes).unwrap();
        assert_eq!(
            decode::<Value>(&bytes).unwrap()["error"]["code"],
            json!(AuthFailed)
        );
        closed(&mut f);
        count("A11", i)
    }
}
#[test]
fn expiration_and_grant_reuse() {
    let base = Base::new();
    let p = base.launch(short());
    let mut c = p.owner().connect().unwrap();
    for i in 1..=20 {
        let grant = c
            .grant(
                Access::fresh_id(),
                Role::Observer,
                &[Scope::ProjectRead],
                ms(140),
            )
            .unwrap();
        let mut o = grant.connect().unwrap();
        let a = o.access();
        denied(grant.connect(), AuthFailed);
        count("A06", i);
        thread::sleep(ms(175));
        denied(a.connect(), AuthExpired);
        assert!(o.request(json!({"type":"ping"})).is_err());
        count("A05", i);
    }
}
#[test]
fn versions_and_empty_capabilities() {
    let base = Base::new();
    let p = base.launch(short());
    let a = p.owner();
    for i in 1..=10 {
        let mut h = a.hello();
        h.min_protocol_version = ProtocolVersion(2, 0);
        h.protocol_version = ProtocolVersion(2, 0);
        a.sign(&mut h);
        denied(a.connect_with(h), ProtocolIncompatible);
        count("A08", i);
        let mut h = a.hello();
        h.protocol_version = ProtocolVersion(1, 20);
        a.sign(&mut h);
        let c = a.connect_with(h).unwrap();
        assert_eq!(c.hello.protocol_version, PROTOCOL_VERSION);
        count("A09", i)
    }
    let mut owner = a.connect().unwrap();
    let g = observer(&mut owner);
    let mut h = g.hello();
    h.required_capabilities
        .push("preview.shm_rgba8.v1".parse().unwrap());
    g.sign(&mut h);
    denied(g.connect_with(h.clone()), RequiredCapabilityMissing);
    denied(g.connect_with(h), AuthFailed);
    let token = g.connect().unwrap().access();
    for i in 1..=20 {
        let mut h = token.hello();
        h.optional_capabilities
            .push("preview.shm_rgba8.v1".parse().unwrap());
        token.sign(&mut h);
        let r = token.connect_with(h).unwrap().hello;
        assert!(r.capabilities.is_empty());
        assert_eq!(r.disabled_capabilities.len(), 1);
        assert!(!r.disabled_capabilities[0].reason.is_empty());
        count("A10-disabled", i)
    }
}
#[test]
fn authority_and_revocation() {
    let base = Base::new();
    let mut p = base.launch(short());
    let mut c = p.owner().connect().unwrap();
    for (role, scope) in [
        (Role::OwnerUi, Scope::ProjectRead),
        (Role::ToolEditor, Scope::AuthManage),
        (Role::AgentAi, Scope::ProjectSave),
        (Role::McpBridge, Scope::PreviewRead),
        (Role::Observer, Scope::ProjectEdit),
    ] {
        denied(
            c.grant(
                Access::fresh_id(),
                role,
                &[Scope::ProjectRead, scope],
                ms(5000),
            ),
            PermissionDenied,
        );
    }
    let grant = observer(&mut c);
    let mut o = grant.connect().unwrap();
    let a = o.access();
    let mut h = a.hello();
    h.client_kind = ClientKind::Ui;
    a.sign(&mut h);
    o = a.connect_with(h).unwrap();
    assert_eq!(o.hello.role, Role::Observer);
    denied(
        o.request(json!({"type":"auth.grant.create","scopes":["auth.manage"]})),
        PermissionDenied,
    );
    denied(o.request(json!({"type":"auth.manage"})), PermissionDenied);
    denied(o.ticket(), PermissionDenied);
    for i in 1..=50 {
        edit_probe::expect_denial(&mut o, PermissionDenied);
        count("A07", i)
    }
    ping(&mut o);
    edit_probe::expect_denial(&mut c, SessionNotOpen);
    assert_eq!(p.status().unwrap().auth.auxiliary, 1);
    c.revoke(&a.client_id).unwrap();
    denied(a.connect(), AuthFailed);
    assert!(o.request(json!({"type":"ping"})).is_err());
    let g = observer(&mut c);
    c.revoke(&g.client_id).unwrap();
    denied(g.connect(), AuthFailed);
}
#[test]
fn parallel_exchange_and_capacity() {
    let base = Base::new();
    let mut p = base.launch(short());
    let mut c = p.owner().connect().unwrap();
    for i in 1..=10 {
        let grant = observer(&mut c);
        let gate = std::sync::Barrier::new(8);
        let mut clients = thread::scope(|s| {
            let jobs: Vec<_> = (0..8)
                .map(|_| {
                    s.spawn(|| {
                        gate.wait();
                        grant.connect()
                    })
                })
                .collect();
            jobs.into_iter()
                .filter_map(|j| match j.join().unwrap() {
                    Ok(c) => Some(c),
                    Err(e) => {
                        assert_eq!(e, Error::Remote(AuthFailed));
                        None
                    }
                })
                .collect::<Vec<_>>()
        });
        assert_eq!(clients.len(), 1);
        for _ in 1..7 {
            clients.push(observer(&mut c).connect().unwrap())
        }
        let extra = observer(&mut c);
        denied(extra.connect(), Busy);
        assert_eq!(p.status().unwrap().auth.authenticated, 8);
        for client in &mut clients {
            ping(client);
            c.revoke(&client.access().client_id).unwrap()
        }
        let last = extra.connect().unwrap();
        c.revoke(&last.access().client_id).unwrap();
        count("A13", i)
    }
}

#[test]
fn frame_binding_and_control_loss() {
    let base = Base::new();
    let mut p = base.launch(Policy {
        ticket: ms(150),
        ..short()
    });
    let a = p.owner();
    let mut c = a.connect().unwrap();
    let t = c.ticket().unwrap();
    let mut bad = t.clone();
    bad.hello.connection_generation.0 += 1;
    denied(bad.connect(), AuthFailed);
    let mut f = t.connect().unwrap();
    denied(t.connect(), AuthFailed);
    denied(
        f.request(json!({"type":"frame.pool"})),
        CapabilityUnavailable,
    );
    let expired = c.ticket().unwrap();
    thread::sleep(ms(200));
    denied(expired.connect(), AuthFailed);
    let stale = c.ticket().unwrap();
    drop(c);
    wait_for(&mut p, |s| !s.auth.owner_connected && s.auth.frames == 0);
    denied(stale.connect(), AuthFailed);
    assert!(f.request(json!({"type":"ping"})).is_err());
    let mut owner = a.connect().unwrap();
    let mut aux = owner
        .grant(
            Access::fresh_id(),
            Role::ToolEditor,
            &[Scope::PreviewRead],
            ms(5000),
        )
        .unwrap()
        .connect()
        .unwrap();
    let mut f = aux.ticket().unwrap().connect().unwrap();
    let token = aux.access();
    owner.revoke(&token.client_id).unwrap();
    assert!(f.request(json!({"type":"ping"})).is_err());
    denied(token.connect(), AuthFailed);
}
#[test]
fn grace_period_and_unconfirmed_rotation() {
    let base = Base::new();
    let mut p = base.launch(Policy {
        grace: ms(300),
        rotation: ms(160),
        ..short()
    });
    let mut c = p.owner().connect().unwrap();
    let mut o = c
        .grant(
            Access::fresh_id(),
            Role::ToolEditor,
            &[Scope::ProjectEdit],
            ms(10000),
        )
        .unwrap()
        .connect()
        .unwrap();
    let token = o.access();
    let next = c.renew().unwrap();
    thread::sleep(ms(200));
    denied(p.owner().connect(), AuthFailed);
    let c = next.connect().unwrap();
    drop(c);
    wait_for(&mut p, |s| s.auth.changes_blocked);
    edit_probe::expect_denial(&mut o, PermissionDenied);
    ping(&mut o);
    let c = next.connect().unwrap();
    edit_probe::expect_denial(&mut o, SessionNotOpen);
    drop(c);
    wait_for(&mut p, |s| s.auth.authenticated == 0);
    denied(token.connect(), AuthFailed);
    assert!(o.request(json!({"type":"ping"})).is_err())
}
#[test]
fn admission_and_timeouts() {
    let base = Base::new();
    let mut p = base.launch(Policy {
        authentication: ms(450),
        idle: ms(120),
        ..short()
    });
    let a = p.owner();
    let mut c = a.connect().unwrap();
    let mut held: Vec<_> = (0..16).map(|_| a.dial(false).unwrap()).collect();
    held[0].write_all(&[0]).unwrap();
    wait_for(&mut p, |s| s.auth.pending == 16);
    let mut extra = a.dial(false).unwrap();
    closed(&mut extra);
    ping(&mut c);
    wait_for(&mut p, |s| s.auth.pending == 0);
    for mut s in held {
        closed(&mut s)
    }
    for n in [16385, u32::MAX] {
        let mut s = a.dial(false).unwrap();
        s.write_all(&n.to_be_bytes()).unwrap();
        let mut b = vec![];
        s.read_to_end(&mut b).unwrap();
        assert!(b.len() < 512);
    }
    let mut s = a.dial(false).unwrap();
    s.write_all(&[0, 0, 0, 50]).unwrap();
    thread::sleep(ms(250));
    s.write_all(&[123]).unwrap();
    thread::sleep(ms(270));
    closed(&mut s);
    let mut s = a.dial(false).unwrap();
    let h = json!(a.hello());
    let r = raw(&mut s, &h);
    assert_eq!(r["type"], "server.hello");
    s.write_all(&1048577u32.to_be_bytes()).unwrap();
    let mut data = Vec::new();
    s.read_to_end(&mut data).unwrap();
    assert!(data.len() < 512);
    let mut s = a.dial(false).unwrap();
    assert_eq!(raw(&mut s, &json!(a.hello()))["type"], "server.hello");
    s.write_all(&[0, 0, 0, 40, 123]).unwrap();
    thread::sleep(ms(180));
    closed(&mut s);
}
#[test]
fn failure_window_and_recovery() {
    let base = Base::new();
    let mut p = base.launch(Policy {
        penalty: ms(350),
        ..Default::default()
    });
    let a = p.owner();
    let mut c = a.connect().unwrap();
    let fail = || {
        let mut h = a.hello();
        h.credential = Credential::encode(&[0; 32]);
        denied(a.connect_with(h), AuthFailed)
    };
    for _ in 0..5 {
        fail()
    }
    assert!(p.status().unwrap().auth.limited);
    denied(a.connect(), RateLimited);
    ping(&mut c);
    wait_for(&mut p, |s| !s.auth.limited);
    let mut new = a.connect().unwrap();
    ping(&mut new);
    for _ in 0..5 {
        fail()
    }
    assert!(p.status().unwrap().auth.limited);
    p.shutdown().unwrap();
}
#[test]
fn fake_listener_and_swapped_inode() {
    let base = Base::new();
    let p = base.launch(short());
    let a = p.owner();
    let mut c = a.connect().unwrap();
    let grant = observer(&mut c);
    let mut fake = a.clone();
    fake.paths[0] = base.0.join("fake");
    let listener = UnixListener::bind(&fake.paths[0]).unwrap();
    fs::set_permissions(&fake.paths[0], fs::Permissions::from_mode(0o600)).unwrap();
    assert_eq!(fake.connect().err(), Some(Error::UnsafePath));
    listener.set_nonblocking(true).unwrap();
    assert_eq!(
        listener.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
    listener.set_nonblocking(false).unwrap();
    let alias = base.0.join("alias");
    symlink(&fake.paths[0], &alias).unwrap();
    let m = fake.paths[0].symlink_metadata().unwrap();
    fake.sockets[0] = [m.dev(), m.ino()];
    let mut wrong = fake.clone();
    wrong.paths[0] = alias.clone();
    assert_eq!(wrong.connect().err(), Some(Error::UnsafePath));
    for access in [&a, &grant] {
        let mut target = (*access).clone();
        target.paths = fake.paths.clone();
        target.sockets = fake.sockets;
        let mut reply = json!(c.hello);
        reply["serverProof"] = json!(Credential::encode(&[0; 32]));
        let captured = thread::scope(|s| {
            let job = s.spawn(|| target.connect());
            let (mut peer, _) = listener.accept().unwrap();
            peer.set_read_timeout(Some(ms(2000))).unwrap();
            let mut header = [0; 4];
            peer.read_exact(&mut header).unwrap();
            let mut data = vec![0; u32::from_be_bytes(header) as usize];
            peer.read_exact(&mut data).unwrap();
            assert!(!access.contains_secret(&data));
            let response = serde_json::to_vec(&reply).unwrap();
            peer.write_all(&(response.len() as u32).to_be_bytes())
                .unwrap();
            peer.write_all(&response).unwrap();
            assert_eq!(job.join().unwrap().err(), Some(Error::ProofMismatch));
            closed(&mut peer);
            decode::<ClientHello>(&data).unwrap()
        });
        denied(access.connect_with(captured), AuthFailed)
    }
    drop(listener);
    fs::remove_file(alias).unwrap();
    fs::remove_file(&fake.paths[0]).unwrap();
}

#[test]
fn credentials_and_child_diagnostics() {
    let base = Base::new();
    let mut p = base.launch(short());
    let owner = p.owner();
    let mut c = owner.connect().unwrap();
    let grant = observer(&mut c);
    let o = grant.connect().unwrap();
    let token = o.access();
    let ticket = c.ticket().unwrap();
    let next = c.renew().unwrap();
    let secrets = [&owner, &grant, &token, &ticket.access, &next];
    let check = |data: &[u8]| {
        for a in secrets {
            assert!(!a.contains_secret(data))
        }
    };
    for a in secrets {
        check(&serde_json::to_vec(&a.hello()).unwrap())
    }
    check(&serde_json::to_vec(&p.status().unwrap()).unwrap());
    check(&serde_json::to_vec(&c.hello).unwrap());
    check(&serde_json::to_vec(&o.hello).unwrap());
    check(
        &serde_json::to_vec(&raw(
            &mut owner.dial(false).unwrap(),
            &json!({"type":"project.read"}),
        ))
        .unwrap(),
    );
    let pid = p.pid().unwrap().to_string();
    let ps = Command::new("/bin/ps")
        .args(["-Eww", "-p", &pid, "-o", "command="])
        .output()
        .unwrap();
    assert!(ps.status.success() && !ps.stdout.is_empty());
    check(&ps.stdout);
    let tcp = Command::new("/usr/sbin/lsof")
        .args(["-nP", "-a", "-p", &pid, "-iTCP", "-sTCP:LISTEN"])
        .output()
        .unwrap();
    assert_eq!(tcp.status.code(), Some(1));
    assert!(tcp.stdout.is_empty() && tcp.stderr.is_empty());
    p.shutdown().unwrap();
    check(p.stderr().unwrap());
    count("A12", 1)
}
#[test]
fn policy_rejected_before_spawn() {
    let base = Base::new();
    for policy in [
        Policy {
            authentication: ms(3001),
            ..Default::default()
        },
        Policy {
            ticket: Duration::ZERO,
            ..Default::default()
        },
    ] {
        assert_eq!(
            EngineProcess::start_in(
                Path::new(BIN),
                &base.0,
                Options {
                    policy,
                    ..Default::default()
                }
            )
            .err(),
            Some(Error::InvalidMessage)
        );
        assert_eq!(fs::read_dir(&base.0).unwrap().count(), 0)
    }
}
