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
#[path = "support/f1_cases.rs"]
mod f1_cases;
#[path = "support/frame_cases.rs"]
#[allow(dead_code)]
mod frame_cases;
#[test]
fn authenticated_shared_channel() {
    let dir = cases::Fixture::new();
    let mut p = EngineProcess::start_with_state(
        std::path::Path::new(env!("CARGO_BIN_EXE_montacut-engine")),
        &dir.0,
        Options::default(),
    )
    .unwrap();
    let pid = p.pid().unwrap();
    let count = || std::fs::read_dir("/dev/fd").unwrap().count();
    let before = count();
    f1_cases::exercise(
        p.owner().connect().unwrap(),
        |t| t.connect().unwrap(),
        |a| a.connect().unwrap(),
        None,
    );
    assert_eq!(count(), before);
    let listeners = std::process::Command::new("/usr/sbin/lsof")
        .args(["-nP", "-a", "-p", &pid.to_string(), "-iTCP", "-sTCP:LISTEN"])
        .output()
        .unwrap();
    assert!(
        listeners.stdout.is_empty()
            && listeners.stderr.is_empty()
            && listeners.status.code() == Some(1)
    );
    p.shutdown().unwrap();
    assert!(p.stderr().unwrap().is_empty())
}
