use engine::{
    Error,
    sync::{Mode, Replica},
};
use montacut_engine_process as engine;
use montacut_engine_process::{
    EngineProcess, Options,
    client::{Access, Client},
};
#[path = "support/cases.rs"]
#[allow(dead_code)]
mod cases;
#[path = "support/dispatch_cases.rs"]
#[allow(dead_code)]
mod dispatch_cases;
#[path = "support/frame_cases.rs"]
mod frame_cases;
#[test]
fn authenticated_png_channel() {
    let dir = cases::Fixture::new();
    let mut p = EngineProcess::start_with_state(
        std::path::Path::new(env!("CARGO_BIN_EXE_montacut-engine")),
        &dir.0,
        Options::default(),
    )
    .unwrap();
    frame_cases::exercise(
        p.owner().connect().unwrap(),
        |t| t.connect().unwrap(),
        |a| a.connect().unwrap(),
    );
    p.shutdown().unwrap();
    assert!(p.stderr().unwrap().is_empty())
}

#[test]
fn frame_prefix_and_authority() {
    use montacut_protocol::*;
    use serde_json::json;
    use std::io::{Read, Write};
    let dir = cases::Fixture::new();
    let mut options = Options::default();
    options.policy.ticket = std::time::Duration::from_millis(250);
    let mut p = EngineProcess::start_with_state(
        std::path::Path::new(env!("CARGO_BIN_EXE_montacut-engine")),
        &dir.0,
        options,
    )
    .unwrap();
    let owner = p.owner();
    let mut c = owner.connect().unwrap();
    for (kind, n, m) in [
        (1u8, 65537u32, 0u32),
        (1, 1, 1),
        (2, 2, 67108865),
        (7, 1, 0),
    ] {
        let mut socket = owner.dial(true).unwrap();
        let mut prefix = vec![kind];
        prefix.extend(n.to_be_bytes());
        prefix.extend(m.to_be_bytes());
        socket.write_all(&prefix).unwrap();
        let mut reply = [0; 9];
        socket.read_exact(&mut reply).unwrap();
        assert_eq!(reply[0], 4);
    }
    let mut socket = owner.dial(true).unwrap();
    let body = br#"{"type":"frame.request"}"#;
    let mut bytes = vec![1];
    bytes.extend((body.len() as u32).to_be_bytes());
    bytes.extend([0; 4]);
    bytes.extend(body);
    socket.write_all(&bytes).unwrap();
    let mut reply = [0; 9];
    socket.read_exact(&mut reply).unwrap();
    assert_eq!(reply[0], 4);
    for role in [Role::Observer, Role::ToolEditor, Role::AgentAi] {
        let grant = c
            .grant(
                Access::fresh_id(),
                role,
                &[Scope::ProjectRead],
                std::time::Duration::from_secs(10),
            )
            .unwrap();
        let mut aux = grant.connect().unwrap();
        assert_eq!(
            aux.ticket().err(),
            Some(Error::Remote(ErrorCode::PermissionDenied)),
            "{role:?}"
        );
    }
    let ticket = c.ticket().unwrap();
    let mut bad = ticket.clone();
    bad.hello.connection_id = Access::fresh_id();
    assert_eq!(
        bad.connect().err(),
        Some(Error::Remote(ErrorCode::AuthFailed))
    );
    let mut bad = ticket.clone();
    bad.hello.session_generation = Some(Generation(33));
    assert_eq!(
        bad.connect().err(),
        Some(Error::Remote(ErrorCode::AuthFailed))
    );
    let mut f = ticket.connect().unwrap();
    assert!(ticket.connect().is_err());
    assert!(
        f.request(json!({"type":"frame.request","transport":"f1"}))
            .is_err()
    );
    let expired = c.ticket().unwrap();
    std::thread::sleep(std::time::Duration::from_millis(300));
    assert!(expired.connect().is_err());
    assert_eq!(c.request(json!({"type":"ping"})).unwrap()["type"], "pong");
    p.shutdown().unwrap();
    assert!(p.stderr().unwrap().is_empty())
}
