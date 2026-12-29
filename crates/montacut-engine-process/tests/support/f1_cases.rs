use super::engine::frame_consumer::Discard as Reason;
use super::{
    Client,
    cases::*,
    dispatch_cases::id,
    engine::{client::FrameTicket, f1_consumer::*, frame_consumer::*},
    frame_cases::request_for,
};
use TransitionKind::*;
use montacut_protocol::*;
use serde_json::json;
use std::fs;
fn png(f: &mut Client, r: &FrameRequest) -> (serde_json::Value, Vec<u8>) {
    let start = std::time::Instant::now();
    loop {
        match f.frame_request(r) {
            Ok(v) => return v,
            Err(super::Error::Remote(ErrorCode::Busy))
                if start.elapsed() < std::time::Duration::from_secs(5) =>
            {
                std::thread::sleep(std::time::Duration::from_millis(10))
            }
            Err(e) => panic!("F0 fallback failed {e:?}"),
        }
    }
}
pub fn exercise(
    mut c: Client,
    connect: impl Fn(&FrameTicket) -> Client,
    reconnect: impl Fn(&super::Access) -> Client,
    loss: Option<fn(usize)>,
) {
    let dir = Fixture::new();
    let path = dir.0.join("pattern");
    fs::write(&path, canonical(&document()).unwrap()).unwrap();
    let stamp = || {
        (
            std::fs::metadata(&path).unwrap().modified().unwrap(),
            sha256(&fs::read(&path).unwrap()),
        )
    };
    let before = stamp();
    let mut v = open(&path);
    v["commandId"] = json!(id());
    c.request(v).unwrap();
    let mut f = connect(&c.ticket().unwrap());
    let mut r = request_for(&c, 17, 9);
    let fallback = r.clone();
    let req = json!(PoolRequest {
        width: 17,
        height: 9,
        format: PoolFormat::Rgba8
    });
    assert!(c.request(req.clone()).is_err());
    let grant = c
        .grant(
            super::Access::fresh_id(),
            Role::ToolEditor,
            &[Scope::PreviewRead],
            std::time::Duration::from_secs(120),
        )
        .unwrap();
    let mut aux = reconnect(&grant);
    let mut other = connect(&aux.ticket().unwrap());
    assert_eq!(
        other.request(req.clone()).err(),
        Some(super::Error::Remote(ErrorCode::PermissionDenied))
    );
    let png_req = request_for(&aux, 1, 1);
    let (hdr, data) = png(&mut other, &png_req);
    FrameConsumer::new(png_req).inspect(&hdr, &data, 0).unwrap();
    drop((other, aux));
    c.revoke(&grant.client_id).unwrap();
    let broken = f.offer(1, 1).unwrap();
    let mut bad = PoolAccept {
        pool_id: super::Access::fresh_id(),
        pool_generation: broken.offer().pool_generation,
    };
    assert!(f.request(json!(bad)).is_err());
    bad.pool_id = broken.offer().pool_id.clone();
    assert!(f.request(json!(bad)).is_err());
    png(&mut f, &fallback);
    let first = f.offer(3840, 2160).unwrap();
    first.bind(&mut r);
    assert!(f.frame_request(&r).is_err());
    let second = f.offer(1920, 1080).unwrap();
    assert_ne!(first.offer().pool_id, second.offer().pool_id);
    second.accept(&mut f).unwrap();
    assert!(f.frame_request(&r).is_err());
    drop((first, second));
    for (w, h) in [(1, 1), (1919, 1079), (1920, 1080), (3840, 2160)] {
        let pool = f.negotiate_pool(w, h).unwrap();
        pool.bind(&mut r);
        let mut consumer = FrameConsumer::new(r.clone());
        let ready = pool.receive(&mut f, &r).unwrap();
        let meta = ready.header();
        let stride = (w * 4).next_multiple_of(256);
        assert_eq!(meta.stride_bytes, Some(stride));
        assert_eq!(meta.valid_bytes.0, ((h - 1) * stride + w * 4) as u64);
        assert_eq!(meta.allocation_bytes.0, (stride * h) as u64);
        let v = pool.copy(&mut f, ready, &consumer, 0).unwrap().unwrap();
        assert!(matches_pattern(&r, v.pixels()));
        consumer.submit(&v, 0).unwrap();
    }
    for _ in 0..20 {
        assert!(f.negotiate_pool(4096, 4096).is_err());
        let (meta, png) = png(&mut f, &fallback);
        FrameConsumer::new(fallback.clone())
            .inspect(&meta, &png, 0)
            .unwrap();
    }
    eprintln!("D11 20");
    let offer = f.offer(1, 1).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(2050));
    assert!(offer.accept(&mut f).is_err());
    png(&mut f, &fallback);
    let p = f.negotiate_pool(17, 9).unwrap();
    p.bind(&mut r);
    let mut consumer = FrameConsumer::new(r.clone());

    if let Some(inject) = loss {
        inject(1);
        let pending = p.receive(&mut f, &r).unwrap();
        let begin = std::time::Instant::now();
        f.transition(&pending.message(Discard)).unwrap();
        assert!(begin.elapsed() >= std::time::Duration::from_millis(490));
        for _ in 0..2 {
            let q = p.receive(&mut f, &r).unwrap();
            f.transition(&q.message(Discard)).unwrap();
        }
    }
    let p = f.negotiate_pool(17, 9).unwrap();
    p.bind(&mut r);
    for i in 0..10_000 {
        r.timeline_frame = Signed(30 + i % 60);
        r.pts.value = r.timeline_frame;
        r.frame_request_id = id();
        consumer.current = r.clone();
        let pending = p.receive(&mut f, &r).unwrap();
        assert_eq!(pending.header().buffer_id, Some((i % 3) as u32));
        assert_eq!(
            pending.header().buffer_generation,
            Some(Generation((i / 3 + 1) as u64))
        );

        let v = p.copy(&mut f, pending, &consumer, 0).unwrap().unwrap();
        assert!(matches_pattern(&r, v.pixels()));
        consumer.submit(&v, 0).unwrap();
    }
    eprintln!("D01 10000 17x9 D15 1000 included");
    let held: Vec<_> = (0..3).map(|_| p.receive(&mut f, &r).unwrap()).collect();
    for _ in 0..1000 {
        assert_eq!(
            f.frame_request(&r).err(),
            Some(super::Error::Remote(ErrorCode::Busy))
        );
    }
    assert_eq!(c.request(json!({"type":"ping"})).unwrap()["type"], "pong");
    for q in held {
        let v = p.copy(&mut f, q, &consumer, 0).unwrap().unwrap();
        assert!(matches_pattern(&r, v.pixels()));
    }
    eprintln!("D02 1000");
    for _ in 0..3 {
        let q = p.receive(&mut f, &r).unwrap();
        f.transition(&q.message(Discard)).unwrap();
    }
    let cached = p.receive(&mut f, &r).unwrap();
    assert!(cached.header().cache_hit);
    f.transition(&cached.message(Discard)).unwrap();
    let wait = p.receive(&mut f, &r).unwrap();
    f.transition(&wait.message(Acquire)).unwrap();
    f.transition(&wait.message(Submitted)).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(2050));
    let a = p.receive(&mut f, &r).unwrap();
    let b = p.receive(&mut f, &r).unwrap();
    assert_eq!(a.header().warnings, vec![json!("read.delayed")]);
    assert!(f.frame_request(&r).is_err());
    for q in [a, b] {
        f.transition(&q.message(Discard)).unwrap();
    }
    f.transition(&wait.gpu_complete()).unwrap();
    for i in 0..1000 {
        let q = p.receive(&mut f, &r).unwrap();
        let a = q.message(Acquire);
        let ack = f.transition(&a).unwrap();
        assert_eq!(f.transition(&a).unwrap(), ack);
        std::thread::sleep(std::time::Duration::from_micros(50));
        let other = p.receive(&mut f, &r).unwrap();
        assert_ne!(q.header().buffer_id, other.header().buffer_id);
        f.transition(&other.message(Discard)).unwrap();

        let msg = q.message(Release);
        let reply = f.transition(&msg).unwrap();
        assert_eq!(f.transition(&msg).unwrap(), reply);
        let q = p.receive(&mut f, &r).unwrap();
        f.transition(&q.message(Acquire)).unwrap();
        f.transition(&q.message(Submitted)).unwrap();
        let mut gpu = q.gpu_complete();
        let other = p.receive(&mut f, &r).unwrap();
        assert_ne!(q.header().buffer_id, other.header().buffer_id);
        f.transition(&other.message(Discard)).unwrap();
        gpu.completion = Some((CompletionKind::Gpu, Unsigned(monotonic_ns())));
        f.transition(&gpu).unwrap();
        if i % 100 == 0 {
            assert_eq!(c.request(json!({"type":"ping"})).unwrap()["type"], "pong");
        }
    }
    eprintln!("D04 1000 ACK replay 1000");
    for i in 0..1000 {
        let q = p.receive(&mut f, &r).unwrap();
        let data = p
            .copy_delayed(
                &mut f,
                q,
                &consumer,
                0,
                std::time::Duration::from_micros(100),
            )
            .unwrap()
            .unwrap();
        assert!(matches_pattern(&r, data.pixels()));
        consumer.current.seek_generation = Generation(2);
        assert_eq!(consumer.submit(&data, 0), Err(Reason::Seek));
        consumer.current = r.clone();
        if i == 0 {
            assert!(c.request(json!({"type":"ping"})).is_ok())
        }
    }
    eprintln!("D03 1000 post-copy stale 1000");
    for i in 0..3100 {
        let mut current = r.clone();
        let expected = match i {
            0..100 => {
                current.session_id = super::Access::fresh_id();
                Reason::Session
            }
            100..1100 => {
                current.seek_generation = Generation(2);
                Reason::Seek
            }
            1100..2100 => {
                current.revision = Revision(1);
                Reason::Revision
            }
            _ => {
                current.render_mode = RenderMode::Playback;
                current.present_at_ns = Some(Unsigned(1));
                Reason::Expired
            }
        };
        let q = p
            .receive(&mut f, if i < 2100 { &r } else { &current })
            .unwrap();
        let consumer = FrameConsumer::new(current);
        assert_eq!(
            p.copy(&mut f, q, &consumer, 100_000_000).unwrap().err(),
            Some(expected)
        );
    }
    eprintln!("D07 100 D08 1000 D09 1000 D18 1000");
    r.render_mode = RenderMode::Scrub;
    for i in 0..10_000 {
        r.frame_request_id = id();
        let q = p.receive(&mut f, &r).unwrap();
        consumer.current = r.clone();
        if i < 9999 {
            consumer.current.frame_request_id = id();
        }
        let got = p.copy(&mut f, q, &consumer, 0).unwrap();
        if i < 9999 {
            assert_eq!(got.err(), Some(Reason::Scrub))
        } else {
            consumer.submit(&got.unwrap(), 0).unwrap()
        }
    }
    eprintln!("D16 10000");
    let one = p.receive(&mut f, &r).unwrap();
    let two = p.receive(&mut f, &r).unwrap();
    consumer.current = r.clone();
    let newer = p.copy(&mut f, two, &consumer, 0).unwrap().unwrap();
    consumer.submit(&newer, 0).unwrap();
    consumer.current.frame_request_id = id();
    assert_eq!(
        p.copy(&mut f, one, &consumer, 0).unwrap().err(),
        Some(Reason::Scrub)
    );
    let last = p.receive(&mut f, &r).unwrap();
    let initial = f.negotiate_pool(3, 4).unwrap();
    let mut next = r.clone();
    initial.bind(&mut next);
    let waiting = initial.receive(&mut f, &next).unwrap();
    assert_eq!(
        f.offer(3, 5).err(),
        Some(super::Error::Remote(ErrorCode::Busy))
    );
    f.transition(&waiting.message(Discard)).unwrap();
    assert!(f.frame_request(&r).is_err());
    f.transition(&last.message(Discard)).unwrap();
    for i in 0..100 {
        let replacement = f.negotiate_pool(2 + i, 4).unwrap();
        replacement.bind(&mut r);
        let q = replacement.receive(&mut f, &r).unwrap();
        f.transition(&q.message(Discard)).unwrap();
    }
    eprintln!("D10 100");
    for i in 0..100 {
        let old_id = r.pool_id.clone();
        if i < 50 && loss.is_none() {
            use std::{
                os::fd::OwnedFd,
                process::{Command, Stdio},
            };
            // The disposable process is the only remaining holder of the
            // frame socket. It never receives any credential or project data.
            let held = f.negotiate_pool(9, 1).unwrap();
            held.bind(&mut r);
            let q = held.receive(&mut f, &r).unwrap();
            f.transition(&q.message(Acquire)).unwrap();
            let sock = OwnedFd::from(f.send_frame_only(&r).unwrap());
            let mut cmd = Command::new("/bin/sleep");
            cmd.env_clear()
                .arg("30")
                .stdin(Stdio::from(sock))
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            let mut peer = cmd.spawn().unwrap();
            drop(cmd);
            peer.kill().unwrap();
            assert!(!peer.wait().unwrap().success());
        } else {
            drop(f)
        }

        f = connect(&c.ticket().unwrap());
        let replacement = f.negotiate_pool(9, 1).unwrap();
        assert_ne!(old_id.as_ref(), Some(&replacement.offer().pool_id));
        assert!(f.frame_request(&r).is_err());
        replacement.bind(&mut r);
        let _pending = replacement.receive(&mut f, &r).unwrap();
    }
    eprintln!(
        "D12 100 D13 killed socket holders {}",
        if loss.is_none() { 50 } else { 0 }
    );
    for i in 0..100 {
        let pool = f.negotiate_pool(5, 4).unwrap();
        pool.bind(&mut r);
        let q = pool.receive(&mut f, &r).unwrap();
        f.transition(&q.message(Acquire)).unwrap();
        let mut stale = q.message(Release);
        stale.id.lease.pool_id = r.pool_id.clone().unwrap();
        stale.id.lease.pool_generation = r.pool_generation.unwrap();
        stale.id.lease.buffer_id = q.header().buffer_id.unwrap();
        stale.id.operation_id = id();
        match i % 4 {
            0 => stale.id.lease.buffer_generation = Generation(0),
            1 => stale.id.lease.session_generation = Generation(0),
            2 => stale.id.lease.connection_generation = Generation(0),
            _ => stale.id.lease.lease_id = super::Access::fresh_id(),
        }
        assert!(f.request(json!(stale)).is_err());
        assert!(f.frame_request(&r).is_err());
        let pool = f.negotiate_pool(5, 4).unwrap();
        pool.bind(&mut r);
        let q = pool.receive(&mut f, &r).unwrap();
        f.transition(&q.message(Acquire)).unwrap();
        let release = q.message(Release);
        f.transition(&release).unwrap();
        assert!(f.request(json!(q.message(Release))).is_err());
        assert!(f.frame_request(&r).is_err());
    }
    eprintln!("D05 100 D06 100");
    for _ in 0..100 {
        let pool = f.negotiate_pool(1, 1).unwrap();
        let mut invalid = pool.offer().clone();
        invalid.layout.stride_bytes = 1;
        assert!(invalid.validate().is_err());
        let mut invalid = pool.offer().clone();
        invalid.layout.allocation_bytes = Unsigned(1);
        assert!(invalid.validate().is_err());
        let mut invalid = pool.offer().clone();
        invalid.layout.valid_bytes = Unsigned(999);
        assert!(invalid.validate().is_err());
    }
    eprintln!("D14 100 offer stride/length");
    for variant in 0..3 {
        let p = f.negotiate_pool(17, 9).unwrap();
        p.bind(&mut r);
        let q = p.receive(&mut f, &r).unwrap();
        let mut changed = q.message(Acquire);
        if variant == 0 {
            assert!(f.request(json!(q.gpu_complete())).is_err());
        } else if variant == 1 {
            f.transition(&changed).unwrap();
            f.transition(&q.message(Release)).unwrap();
            assert!(f.request(json!(q.gpu_complete())).is_err());
        } else {
            f.transition(&changed).unwrap();
            changed.id.kind = Submitted;
            assert!(f.request(json!(changed)).is_err());
        }
        assert!(f.frame_request(&r).is_err());
        png(&mut f, &fallback);
    }
    if let Some(inject) = loss {
        let p = f.negotiate_pool(17, 9).unwrap();
        p.bind(&mut r);
        let q = p.receive(&mut f, &r).unwrap();
        inject(2);
        let begin = std::time::Instant::now();
        assert_eq!(
            f.transition(&q.message(Acquire)).err(),
            Some(super::Error::Timeout)
        );
        assert!(begin.elapsed() >= std::time::Duration::from_millis(1900));
        assert!(f.frame_request(&r).is_err());
    }
    drop(f);
    let mut fresh = connect(&c.ticket().unwrap());
    let pool = fresh.negotiate_pool(2, 2).unwrap();
    pool.bind(&mut r);
    let held = pool.receive(&mut fresh, &r).unwrap();
    let next = c.renew().unwrap();
    c.confirm(next).unwrap();
    assert!(fresh.request(json!(held.message(Discard))).is_err());
    let mut f = connect(&c.ticket().unwrap());
    assert!(f.frame_request(&r).is_err());
    let _new = f.negotiate_pool(1, 1).unwrap();
    assert_eq!(before, stamp());
}
