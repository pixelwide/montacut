use montacut_engine_process::{
    EngineProcess, Error, Options,
    client::{Access, Client},
    sync::{Mode, Replica},
};
use montacut_protocol::*;
use serde_json::json;
use std::path::Path;
#[path = "support/cases.rs"]
#[allow(dead_code)]
mod cases;
#[path = "support/dispatch_cases.rs"]
mod dispatch_cases;
fn start(dir: &cases::Fixture) -> EngineProcess {
    EngineProcess::start_with_state(
        Path::new(env!("CARGO_BIN_EXE_montacut-engine")),
        &dir.0,
        Options::default(),
    )
    .unwrap()
}
#[test]
fn authenticated_dispatch() {
    let dir = cases::Fixture::new();
    let mut p = start(&dir);
    dispatch_cases::exercise_commands(|a| a.connect().unwrap(), p.owner());
    p.shutdown().unwrap();
    assert!(p.stderr().unwrap().is_empty());
}
#[test]
fn previous_engine_is_gone() {
    let dir = cases::Fixture::new();
    let path = dir.0.join("fixture");
    std::fs::write(&path, canonical(&cases::document()).unwrap()).unwrap();
    let mut p = start(&dir);
    let mut c = p.owner().connect().unwrap();
    c.request(cases::open(&path)).unwrap();
    let tool_id = Access::fresh_id();
    let issue = |owner: &mut Client| {
        owner
            .grant(
                tool_id.clone(),
                Role::ToolEditor,
                &[Scope::ProjectRead, Scope::ProjectEdit],
                std::time::Duration::from_secs(30),
            )
            .unwrap()
            .connect()
            .unwrap()
    };
    let mut tool = issue(&mut c);
    let mut cmd = dispatch_cases::edit(&tool, 0);
    cmd["source"] = json!("tool");
    assert_eq!(tool.request(cmd.clone()).unwrap()["changed"], true);
    drop(tool);
    drop(c);
    p.shutdown().unwrap();
    let mut p = start(&dir);
    let mut c = p.owner().connect().unwrap();
    c.request(cases::open(&path)).unwrap();
    let mut c = issue(&mut c);
    assert_eq!(
        c.request(cmd).unwrap()["error"]["code"],
        json!(ErrorCode::SessionGone)
    );
    assert_eq!(
        c.request(json!({"type":"session.heartbeat"})).unwrap()["revision"],
        "0"
    );
    p.shutdown().unwrap();
}
