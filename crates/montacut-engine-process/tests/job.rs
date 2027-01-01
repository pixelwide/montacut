use montacut_engine_process::{
    EngineProcess, Error, Options,
    client::{Access, Client, Mode, Replica},
};

use serde_json::json;
use std::{fs, path::Path};
#[allow(dead_code)]
#[path = "support/cases.rs"]
mod cases;
#[allow(dead_code)]
#[path = "support/dispatch_cases.rs"]
mod dispatch_cases;
#[path = "support/job_cases.rs"]
mod job_cases;
use job_cases::*;
fn launch(dir: &cases::Fixture) -> EngineProcess {
    EngineProcess::start_with_state(
        Path::new(env!("CARGO_BIN_EXE_montacut-engine")),
        &dir.0,
        Options::default(),
    )
    .unwrap()
}
fn connect(a: &Access) -> Client {
    a.connect().unwrap()
}
#[test]
fn vector_21() {
    let dir = cases::Fixture::new();
    let mut p = launch(&dir);
    vector21(connect, p.owner(), &dir);
    use montacut_engine_process::render_job::{ExportControl, ExportSize, validate_mp4, verify_streams};
    let mut summary = verify_streams(
        fs::File::open(dir.0.join("sample.mp4")).unwrap(),
        &ExportControl::default(),
    ).unwrap();
    let size = ExportSize::LANDSCAPE;
    validate_mp4(&summary, 12, size).unwrap();
    for sar in [json!("4:3"), serde_json::Value::Null] {
        summary["streams"][0]["sample_aspect_ratio"] = sar;
        assert_eq!(validate_mp4(&summary, 12, size).unwrap_err(), "MP4 expected square pixels");
    }
    p.shutdown().unwrap()
}
#[test]
fn vector_22() {
    let dir = cases::Fixture::new();
    let mut p = launch(&dir);
    vector22(connect, p.owner(), &dir);
    p.shutdown().unwrap()
}
#[test]
fn fifo_and_busy() {
    let dir = cases::Fixture::new();
    let mut p = launch(&dir);
    queue(&mut connect(&p.owner()), &dir);
    p.shutdown().unwrap()
}
#[test]
fn shutdown_and_crash() {
    for crash in [false, true] {
        let dir = cases::Fixture::new();
        let mut p = launch(&dir);
        let mut c = connect(&p.owner());
        open(&mut c, &dir, 32768);
        let dest = dir.0.join("final");
        let cmd = start(&c, &dest);
        let id = dispatch_cases::submit(&mut c, &cmd)["jobId"].clone();
        wait(&mut c, &id, "RUNNING");
        for _ in 0..200 {
            if get(&mut c, &id)["completedUnits"] != "0" {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(5))
        }
        assert_ne!(get(&mut c, &id)["completedUnits"], "0");
        drop(c);
        if crash {
            // SAFETY: the process handle still owns this unreaped child.
            assert_eq!(
                unsafe { libc::kill(p.pid().unwrap() as i32, libc::SIGKILL) },
                0
            );
            let _ = p.disconnect();
            let mut next = launch(&dir);
            let mut c = connect(&next.owner());
            let job = get(&mut c, &id);
            assert_eq!(job["state"], "INTERRUPTED");
            assert_eq!(job["error"]["temporaryCleaned"], true);
            let mut old = cmd;
            old["clientId"] = json!(c.access().client_id);
            assert!(c.request_raw(old).unwrap()["error"].is_object());
            assert_eq!(list(&mut c).len(), 1);
            next.shutdown().unwrap()
        } else {
            p.shutdown().unwrap()
        }
        assert!(!dest.exists());
        clean(&dir);
        assert_eq!(
            fs::read_dir(&dir.0)
                .unwrap()
                .filter_map(Result::ok)
                .filter(|e| e.file_name() == "final")
                .count(),
            0
        );
    }
}
#[test]
fn authority_and_bootstrap() {
    let dir = cases::Fixture::new();
    let mut p = launch(&dir);
    privacy(connect, p.owner(), &dir);
    p.shutdown().unwrap()
}
#[test]
fn publication_failure_and_new_command() {
    let dir = cases::Fixture::new();
    let mut p = launch(&dir);
    failure_and_retry(&mut connect(&p.owner()), &dir);
    p.shutdown().unwrap()
}
#[test]
fn live_peer_keeps_journal() {
    let dir = cases::Fixture::new();
    let mut p = launch(&dir);
    let mut c = connect(&p.owner());
    open(&mut c, &dir, 32768);
    let cmd = start(&c, &dir.0.join("held"));
    let job = dispatch_cases::submit(&mut c, &cmd)["jobId"].clone();
    wait(&mut c, &job, "RUNNING");
    let mut next = launch(&dir);
    assert!(list(&mut connect(&next.owner())).is_empty());
    next.shutdown().unwrap();
    assert_eq!(get(&mut c, &job)["state"], "RUNNING");
    let stop = cancel(&c, &job);
    dispatch_cases::submit(&mut c, &stop);
    wait(&mut c, &job, "CANCELLED");
    clean(&dir);
    p.shutdown().unwrap()
}
