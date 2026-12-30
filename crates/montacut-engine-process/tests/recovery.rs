use montacut_engine_process::{
    EngineProcess, Error, Options,
    client::{Access, Client},
    sync::{Mode, Replica},
};

#[path = "support/cases.rs"]
#[allow(dead_code)]
mod cases;
#[path = "support/dispatch_cases.rs"]
#[allow(dead_code)]
mod dispatch_cases;
#[path = "support/recovery_cases.rs"]
mod recovery_cases;
#[test]
fn authenticated_recovery() {
    let dir = cases::Fixture::new();
    let mut p = EngineProcess::start_with_state(
        std::path::Path::new(env!("CARGO_BIN_EXE_montacut-engine")),
        &dir.0,
        Options::default(),
    )
    .unwrap();
    recovery_cases::exercise(|a| a.connect().unwrap(), p.owner());
    p.shutdown().unwrap();
    assert!(p.stderr().unwrap().is_empty());
}
#[test]
fn authenticated_slow() {
    let dir = cases::Fixture::new();
    let mut p = EngineProcess::start_with_state(
        std::path::Path::new(env!("CARGO_BIN_EXE_montacut-engine")),
        &dir.0,
        Options::default(),
    )
    .unwrap();
    recovery_cases::slow(|a| a.connect().unwrap(), p.owner());
    p.shutdown().unwrap();
    assert!(p.stderr().unwrap().is_empty());
}
#[test]
fn authenticated_window() {
    let dir = cases::Fixture::new();
    let mut p = EngineProcess::start_with_state(
        std::path::Path::new(env!("CARGO_BIN_EXE_montacut-engine")),
        &dir.0,
        Options::default(),
    )
    .unwrap();
    recovery_cases::window(|a| a.connect().unwrap(), p.owner());
    p.shutdown().unwrap();
    assert!(p.stderr().unwrap().is_empty());
}

#[test]
fn fresh_engine_rejects_old_view_and_event() {
    use montacut_protocol::*;
    let dir = cases::Fixture::new();
    let start = || {
        EngineProcess::start_with_state(
            std::path::Path::new(env!("CARGO_BIN_EXE_montacut-engine")),
            &dir.0,
            Options::default(),
        )
        .unwrap()
    };
    let path = dir.0.join("restart.json");
    std::fs::write(&path, canonical(&cases::document()).unwrap()).unwrap();
    let mut first = start();
    let old = first.owner();
    let mut c = old.connect().unwrap();
    c.request(cases::open(&path)).unwrap();
    let mut r = Replica::new(c.hello.session_id.clone().unwrap(), Generation(2));
    r.refresh(&mut c).unwrap();
    let cmd = dispatch_cases::edit(&c, 0);
    dispatch_cases::submit(&mut c, &cmd);
    let event: StateEvent =
        serde_json::from_value(dispatch_cases::next_event(&mut c, "project.changed", 1, 0))
            .unwrap();
    drop(c);
    first.shutdown().unwrap();
    let mut next = start();
    assert!(old.connect().is_err());
    let mut peer = next.owner().connect().unwrap();
    peer.request(cases::open(&path)).unwrap();
    r.reconnect(Generation(2));
    assert!(r.refresh(&mut peer).is_err());
    assert!(!r.can_submit());
    let mut clean = Replica::new(peer.hello.session_id.clone().unwrap(), Generation(2));
    assert!(clean.bytes().is_empty());
    clean.refresh(&mut peer).unwrap();
    assert!(clean.apply(event).is_err());
    assert!(!clean.can_submit());
    clean.refresh(&mut peer).unwrap();
    dispatch_cases::beat(&mut peer, 0, 0);
    drop(peer);
    next.shutdown().unwrap();
}
