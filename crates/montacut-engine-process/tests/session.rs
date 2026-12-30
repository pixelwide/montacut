use montacut_engine_process::{
    EngineProcess, Error, Options,
    client::{Access, Client},
    sync::{Mode, Replica},
};
use montacut_protocol::*;
use serde_json::json;
use std::path::Path;
#[path = "support/cases.rs"]
mod cases;
use cases::*;
fn launch(dir: &Fixture) -> EngineProcess {
    EngineProcess::start_with_state(
        Path::new(env!("CARGO_BIN_EXE_montacut-engine")),
        &dir.0,
        Options::default(),
    )
    .unwrap()
}
#[test]
fn process_session() {
    let dir = Fixture::new();
    let mut engine = launch(&dir);
    exercise(
        |a| a.connect().unwrap(),
        |a| a.connect().is_err(),
        engine.owner(),
    );
    assert_eq!(
        engine.status().unwrap().identity.session_generation,
        Generation(6)
    );
    engine.shutdown().unwrap();
    let stderr = engine.stderr().unwrap();
    assert!(
        !stderr
            .windows(dir.0.as_os_str().len())
            .any(|s| s == dir.0.as_os_str().as_encoded_bytes())
    );
    assert!(stderr.is_empty());
}
#[test]
fn ownership_and_reconnect() {
    let dir = Fixture::new();
    let mut first = launch(&dir);
    let mut second = launch(&dir);
    let path = dir.0.join("sample.json");
    std::fs::write(&path, canonical(&document()).unwrap()).unwrap();
    let mut a = first.owner().connect().unwrap();
    let mut b = second.owner().connect().unwrap();
    a.request(open(&path)).unwrap();
    let link = dir.0.join("sym");
    std::os::unix::fs::symlink(&path, &link).unwrap();
    let hard = dir.0.join("hard");
    std::fs::hard_link(&path, &hard).unwrap();
    for alias in [&path, &link, &hard] {
        assert_eq!(
            b.request(open(alias)).err(),
            Some(Error::Remote(ErrorCode::Busy))
        )
    }
    a.request(request("project.close")).unwrap();
    b.request(open(&link)).unwrap();
    drop(b);
    for n in 1..=100 {
        let mut c = second.owner().connect().unwrap();
        let (v, parts, end, bar) = snapshot(&mut c);
        let mut replica = Replica::new(c.hello.session_id.clone().unwrap(), Generation(2));
        replica.install(&v, &parts, &end, &[], &bar).unwrap();
        assert_eq!(sha256(replica.bytes()), end.digest);
        eprintln!("verified reconnect {n}");
    }
    second.shutdown().unwrap();
    a.request(open(&hard)).unwrap();
    first.shutdown().unwrap();
}
#[test]
fn periodic() {
    let dir = Fixture::new();
    let mut engine = launch(&dir);
    let mut c = engine.owner().connect().unwrap();
    let h = c.push().unwrap();
    assert_eq!(h["type"], "session.heartbeat");
    assert_eq!(h["latestSequence"], json!("0"));
    engine.shutdown().unwrap();
}
