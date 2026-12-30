#![allow(dead_code)]
use montacut_engine_process::{
    EngineProcess, Error, Options,
    client::{Access, Client},
    sync::{Mode, Replica},
};
#[path = "support/cases.rs"]
mod cases;
#[path = "support/conversion_cases.rs"]
mod conversion_cases;
#[path = "support/dispatch_cases.rs"]
mod dispatch_cases;

#[test]
fn process_conversion() {
    let base = cases::Fixture::new();
    let mut engine = EngineProcess::start_with_state(
        std::path::Path::new(env!("CARGO_BIN_EXE_montacut-engine")),
        &base.0,
        Options::default(),
    )
    .unwrap();
    conversion_cases::exercise(engine.owner().connect().unwrap(), |a| a.connect().unwrap());
    engine.shutdown().unwrap();
    assert!(engine.stderr().unwrap().is_empty());
}

#[test]
fn conversion_restart_requires_fresh_approval() {
    use montacut_protocol::*;
    use serde_json::json;
    let dir = cases::Fixture::new();
    let launch = || {
        EngineProcess::start_with_state(
            std::path::Path::new(env!("CARGO_BIN_EXE_montacut-engine")),
            &dir.0,
            Options::default(),
        )
        .unwrap()
    };
    let data = cases::Fixture::new();
    let path = data.0.join("old");
    let bytes = canonical(&conversion_cases::old()).unwrap();
    std::fs::write(&path, &bytes).unwrap();
    let mut engine = launch();
    let mut c = engine.owner().connect().unwrap();
    let p = c.request(conversion_cases::inspect(&data)).unwrap();
    let v = conversion_cases::consent(&data, &p);
    let yes = c.request(v.clone()).unwrap();
    let mut cmd = conversion_cases::apply(&v, &yes);
    drop(c);
    engine.shutdown().unwrap();
    let mut engine = launch();
    let mut c = engine.owner().connect().unwrap();
    cmd["requestId"] = json!(dispatch_cases::id());
    assert_eq!(
        c.request(cmd).err(),
        Some(Error::Remote(ErrorCode::ConsentInvalidated))
    );
    assert_eq!(std::fs::read(&path).unwrap(), bytes);
    assert_eq!(std::fs::read_dir(&data.0).unwrap().count(), 1);
    engine.shutdown().unwrap();
}
