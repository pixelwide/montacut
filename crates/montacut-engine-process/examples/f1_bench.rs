use engine::{
    Error,
    sync::{Mode, Replica},
};
use montacut_engine_process as engine;
use montacut_engine_process::{
    EngineProcess, Options,
    client::{Access, Client},
};
#[path = "../tests/support/cases.rs"]
#[allow(dead_code)]
mod cases;
#[path = "../tests/support/dispatch_cases.rs"]
#[allow(dead_code)]
mod dispatch_cases;
#[path = "../tests/support/frame_cases.rs"]
#[allow(dead_code)]
mod frame_cases;

#[path = "../tests/support/f1_measure.rs"]
mod measure;
fn main() {
    println!(
        "M06 isolated pattern, simulated CPU image only, no Slint or GPU. 1920x1080, 100 warmups + 1000 misses per transport."
    );
    let executable = std::env::current_exe().unwrap();
    let bin = executable
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("montacut-engine");
    let root = cases::Fixture::new();
    let mut engine = EngineProcess::start_with_state(&bin, &root.0, Options::default()).expect("engine start");
    let mut c = engine.owner().connect().unwrap();
    let path = measure::open(&mut c);
    let f = c.ticket().unwrap().connect().unwrap();
    measure::measure(c, f, path);
    engine.shutdown().unwrap();
}
