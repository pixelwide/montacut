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
#[path = "support/manual_cases.rs"]
mod manual_cases;
#[test]
fn authenticated_manual() {
    let dir = cases::Fixture::new();
    let mut p = EngineProcess::start_with_state(
        std::path::Path::new(env!("CARGO_BIN_EXE_montacut-engine")),
        &dir.0,
        Options::default(),
    )
    .unwrap();
    manual_cases::exercise(|a| a.connect().unwrap(), p.owner());
    p.shutdown().unwrap();
    assert!(p.stderr().unwrap().is_empty());
}
