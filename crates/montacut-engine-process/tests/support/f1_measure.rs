use super::{Client, cases, dispatch_cases, engine, frame_cases};
use engine::{
    f1_consumer::{matches_pattern, monotonic_ns},
    frame_consumer::FrameConsumer,
};
use montacut_protocol::*;
use serde_json::json;
use std::{path::Path, time::Instant};

fn report(label: &str, mut samples: Vec<u64>) -> f64 {
    assert_eq!(samples.len(), 1000);
    samples.sort_unstable();
    let ms = |i: usize| samples[i] as f64 / 1e6;
    println!(
        "{label} ms median={:.3} p95={:.3} p99={:.3} max={:.3}",
        (ms(499) + ms(500)) / 2.,
        ms(949),
        ms(989),
        ms(999)
    );
    ms(949)
}
pub fn open(c: &mut Client) -> std::path::PathBuf {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("examples/pattern.json")
        .canonicalize()
        .unwrap();
    let expected = std::fs::read(&path).unwrap();
    assert_eq!(
        canonical(&cases::document()).unwrap(),
        canonical(&serde_json::from_slice::<serde_json::Value>(&expected).unwrap()).unwrap()
    );
    let mut v = cases::open(&path);
    v["commandId"] = json!(dispatch_cases::id());
    c.request(v).unwrap();
    path
}
pub fn measure(mut c: Client, mut f: Client, path: std::path::PathBuf) {
    let expected = std::fs::read(&path).unwrap();
    let mut p95 = [0.; 2];
    let mut supply = 0.;
    for (index, kind) in [Transport::F0, Transport::F1].into_iter().enumerate() {
        let mut r = frame_cases::request_for(&c, 1920, 1080);
        let pool = (kind == Transport::F1).then(|| f.negotiate_pool(1920, 1080).unwrap());
        if let Some(p) = &pool {
            p.bind(&mut r)
        }
        let mut consumer = FrameConsumer::new(r.clone());
        let mut transfer = vec![];
        let mut total = vec![];
        let mut elapsed = std::time::Duration::ZERO;
        for i in 0..1100 {
            if i % 50 == 0 {
                c.request(json!({"type":"ping"})).unwrap();
            }
            let start = Instant::now();
            r.frame_request_id = dispatch_cases::id();
            r.timeline_frame = Signed(1 + i % 100);
            r.pts.value = r.timeline_frame;
            consumer.current = r.clone();
            let (origin, verified) = if let Some(p) = &pool {
                let ready = p.receive(&mut f, &r).unwrap();
                assert!(!ready.header().cache_hit);
                let t = ready.header().write_completed_at_ns.0;
                (t, p.copy(&mut f, ready, &consumer, 0).unwrap().unwrap())
            } else {
                let (h, payload) = f.frame_request(&r).unwrap();
                let header: FrameReady = serde_json::from_value(h.clone()).unwrap();
                assert!(!header.cache_hit);
                (
                    header.render_started_at_ns.0,
                    consumer.inspect(&h, &payload, 0).unwrap(),
                )
            };
            consumer.submit(&verified, 0).unwrap();
            let took = start.elapsed();
            let copy = verified.copied_ns().checked_sub(origin).unwrap();
            assert!(verified.copied_ns() <= monotonic_ns());
            if i >= 100 {
                transfer.push(copy);
                total.push(took.as_nanos() as u64);
                elapsed += took;
            }
            if i % 100 == 0 {
                assert!(matches_pattern(&r, verified.pixels()))
            }
        }
        let label = if index == 0 {
            "F0 render start incl. pattern, PNG encode, decode, verify and copy"
        } else {
            "F1 write complete to private copy incl. acquire RTT"
        };
        let transfer_p95 = report(label, transfer);
        if index == 1 {
            println!("F1 T4 to simulated T6 p95 <=8ms {}", transfer_p95 <= 8.);
        }
        p95[index] = report(
            &format!("{kind:?} request to simulated submit incl. release"),
            total,
        );
        if index == 1 {
            supply = 1000. / elapsed.as_secs_f64();
        }
    }
    let improvement = (1. - p95[1] / p95[0]) * 100.;
    println!(
        "F1 sequential fps {supply:.2} >=33 {}. Same-boundary total p95 improvement {improvement:.2}% >=50 {}.",
        supply >= 33.,
        improvement >= 50.
    );
    assert_eq!(std::fs::read(&path).unwrap(), expected);
}
