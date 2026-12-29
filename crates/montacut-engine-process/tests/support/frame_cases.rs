use super::engine::{
    client::FrameTicket,
    frame_consumer::{Discard, FrameConsumer},
};
use super::{Access, Client, cases::*, dispatch_cases::*};
use montacut_protocol::*;
use serde_json::json;
use std::fs;

fn fixture_crc(data: &[u8]) -> u32 {
    let mut c = !0u32;
    for b in data {
        c ^= *b as u32;
        for _ in 0..8 {
            c = (c >> 1) ^ if c & 1 != 0 { 0xedb88320 } else { 0 }
        }
    }
    !c
}
pub fn request_for(c: &Client, w: u32, h: u32) -> FrameRequest {
    serde_json::from_value(json!({"type":"frame.request","frameRequestId":id(),"sessionId":c.hello.session_id,
 "sessionGeneration":c.hello.session_generation,"connectionGeneration":c.hello.connection_generation,"revision":"0",
 "seekGeneration":"1","clockGeneration":"1","mediaGeneration":"7","viewId":Access::fresh_id(),"viewGeneration":"1",
 "timelineFrame":"30","pts":{"value":"30","rateNum":30,"rateDen":1},"presentAtNs":null,"width":w,"height":h,
 "quality":"full","sourceMode":"original","renderMode":"still","displayOptionsHash":sha256(b"default"),"transport":"f0","poolId":null,"poolGeneration":null})).unwrap()
}
pub fn exercise(
    mut c: Client,
    connect: impl Fn(&FrameTicket) -> Client,
    reconnect: impl Fn(&Access) -> Client,
) {
    let dir = Fixture::new();
    let path = dir.0.join("isolated");
    let mut doc = document();
    doc["tracks"] = json!([{"id":"t","mute":false,"solo":false,"output":true}]);
    fs::write(&path, canonical(&doc).unwrap()).unwrap();
    let fingerprint = || {
        (
            sha256(&fs::read(&path).unwrap()),
            fs::metadata(&path).unwrap().modified().unwrap(),
        )
    };
    let before = fingerprint();
    let mut v = open(&path);
    v["commandId"] = json!(id());
    let opened = c.request(v).unwrap();
    assert_eq!(opened["sessionGeneration"], "2");
    let mut f = connect(&c.ticket().unwrap());
    let mut r = request_for(&c, 16, 9);
    let mut bad = json!(r);
    let mut stale_request = json!(r);
    stale_request["revision"] = json!(Revision(99));
    assert_eq!(
        f.request(stale_request).err(),
        Some(super::Error::Remote(ErrorCode::RevisionConflict))
    );
    let mut wrong_time = json!(r);
    wrong_time["pts"]["value"] = json!(Signed(0));
    assert_eq!(
        f.request(wrong_time).err(),
        Some(super::Error::Remote(ErrorCode::InvalidTime))
    );
    let grant = c
        .grant(
            Access::fresh_id(),
            Role::Observer,
            &[Scope::ProjectRead],
            std::time::Duration::from_secs(20),
        )
        .unwrap();
    let mut observer = reconnect(&grant);
    assert_eq!(
        observer.ticket().err(),
        Some(super::Error::Remote(ErrorCode::PermissionDenied))
    );
    drop(observer);
    for (field, value) in [
        ("width", json!(4097)),
        ("width", json!(4294967295u32)),
        ("height", json!(0)),
        ("revision", json!("1")),
        ("sessionId", json!(Access::fresh_id())),
        ("connectionGeneration", json!("43")),
        ("sessionGeneration", json!("99")),
        ("transport", json!("f1")),
        ("timelineFrame", json!("31")),
        ("displayOptionsHash", json!("")),
        ("branchId", json!("../")),
        ("renderMode", json!("playback")),
        ("extra", json!(true)),
        ("width", json!("100")),
    ] {
        let mut q = json!(r);
        q[field] = value;
        let err = f.request_raw(q).unwrap();
        assert!(err["error"].is_object(), "{field}");
        assert!(err.get("frameId").is_none());
    }
    bad["width"] = json!(4096);
    bad["height"] = json!(2161);
    assert!(f.request(bad).is_err());
    assert!(f.request(edit(&c, 0)).is_err());
    assert!(c.request(json!(r)).is_err());
    let (h, p) = f.frame_request(&r).unwrap();
    let mut wrong_id = h.clone();
    wrong_id["frameRequestId"] = json!(id());
    assert_eq!(
        FrameConsumer::new(r.clone())
            .inspect(&wrong_id, &p, 0)
            .err(),
        Some(Discard::Superseded)
    );
    let mut scrub = r.clone();
    scrub.render_mode = RenderMode::Scrub;
    let (s, sp) = f.frame_request(&scrub).unwrap();
    scrub.frame_request_id = id();
    assert_eq!(
        FrameConsumer::new(scrub).inspect(&s, &sp, 0).err(),
        Some(Discard::Scrub)
    );
    let mut diagnostic = r.clone();
    diagnostic.render_mode = RenderMode::Diagnostic;
    let (d, dp) = f.frame_request(&diagnostic).unwrap();
    diagnostic.width += 1;
    assert_eq!(
        FrameConsumer::new(diagnostic).inspect(&d, &dp, 0).err(),
        Some(Discard::Diagnostic)
    );
    assert_eq!(h["cacheHit"], false);
    assert_eq!(h["payloadDigest"], sha256(&p));
    assert!(!h.to_string().contains("hidden-value"));
    let mut oversized = p.clone();
    oversized[43..45].copy_from_slice(&65535u16.to_le_bytes());
    oversized[45..47].copy_from_slice(&0u16.to_le_bytes());
    let end = 41 + u32::from_be_bytes(oversized[33..37].try_into().unwrap()) as usize;
    let crc = fixture_crc(&oversized[37..end]);
    oversized[end..end + 4].copy_from_slice(&crc.to_be_bytes());
    let mut bomb = h.clone();
    bomb["payloadDigest"] = json!(sha256(&oversized));
    assert_eq!(
        FrameConsumer::new(r.clone())
            .inspect(&bomb, &oversized, 0)
            .err(),
        Some(Discard::Png)
    );
    let mut forged = p.clone();
    forged[49] ^= 1;
    let data_end = 41 + u32::from_be_bytes(forged[33..37].try_into().unwrap()) as usize;
    let mut a1 = 1u32;
    let mut a2 = 0u32;
    for b in &forged[48..data_end - 4] {
        a1 = (a1 + u32::from(*b)) % 65521;
        a2 = (a2 + a1) % 65521
    }
    forged[data_end - 4..data_end].copy_from_slice(&((a2 << 16) | a1).to_be_bytes());
    let crc = fixture_crc(&forged[37..data_end]);
    forged[data_end..data_end + 4].copy_from_slice(&crc.to_be_bytes());
    let mut forged_header = h.clone();
    forged_header["payloadDigest"] = json!(sha256(&forged));
    assert_eq!(
        FrameConsumer::new(r.clone())
            .inspect(&forged_header, &forged, 0)
            .err(),
        Some(Discard::Pixels)
    );
    assert!(!h.to_string().contains(path.to_str().unwrap()));
    assert!(!c.access().contains_secret(&canonical(&h).unwrap()));
    let mut consumer = FrameConsumer::new(r.clone());
    let a = consumer.inspect(&h, &p, 0).unwrap();
    consumer.submit(&a, 0).unwrap();
    assert_eq!(a.pixels().len(), 16 * 9 * 4);
    let (again, same) = f.frame_request(&r).unwrap();
    assert_eq!(again["cacheHit"], true);
    assert_eq!(p, same);
    assert_ne!(h["frameId"], again["frameId"]);
    for mut png in [p[..p.len() - 1].to_vec(), p.clone(), p.clone(), p.clone()]
        .into_iter()
        .enumerate()
    {
        let mut meta = h.clone();
        match png.0 {
            0 => {}
            1 => png.1[50] ^= 1,
            2 => png.1[16..20].copy_from_slice(&u32::MAX.to_be_bytes()),
            _ => png.1[16..20].copy_from_slice(&15u32.to_be_bytes()),
        }
        if png.0 >= 2 {
            let check = fixture_crc(&png.1[12..29]);
            png.1[29..33].copy_from_slice(&check.to_be_bytes());
        }
        meta["validBytes"] = json!(Unsigned(png.1.len() as u64));
        meta["allocationBytes"] = meta["validBytes"].clone();
        meta["payloadDigest"] = json!(sha256(&png.1));
        assert!(consumer.inspect(&meta, &png.1, 0).is_err())
    }
    let mut corrupt = p.clone();
    corrupt[50] ^= 1;
    assert_eq!(
        consumer.inspect(&h, &corrupt, 0).err(),
        Some(Discard::Digest)
    );
    let mut other = h.clone();
    other["width"] = json!(10);
    assert!(consumer.inspect(&other, &p, 0).is_err());
    macro_rules! stale {
        ($field:ident,$reason:ident) => {{
            consumer.current = r.clone();
            consumer.current.$field.0 += 1;
            assert_eq!(consumer.submit(&a, 0), Err(Discard::$reason));
            assert_eq!(consumer.inspect(&h, &p, 0).err(), Some(Discard::$reason));
        }};
    }
    stale!(seek_generation, Seek);
    stale!(view_generation, View);
    stale!(clock_generation, Clock);
    stale!(media_generation, Media);
    stale!(session_generation, Session);
    stale!(connection_generation, Connection);
    stale!(revision, Revision);
    stale!(timeline_frame, Target);
    for i in 1..=1000 {
        consumer.current = r.clone();
        consumer.current.seek_generation.0 += i;
        assert_eq!(consumer.submit(&a, 0), Err(Discard::Seek));
        consumer.current = r.clone();
        consumer.current.revision.0 += i;
        assert_eq!(consumer.submit(&a, 0), Err(Discard::Revision));
        if i <= 100 {
            consumer.current = r.clone();
            consumer.current.session_id = Access::fresh_id();
            assert_eq!(consumer.submit(&a, 0), Err(Discard::Session))
        }
    }
    consumer.current = r.clone();
    consumer.current.frame_request_id = id();
    let (b, bytes) = f.frame_request(&consumer.current).unwrap();
    let accepted = consumer.inspect(&b, &bytes, 0).unwrap();
    consumer.submit(&accepted, 0).unwrap();
    assert_eq!(consumer.inspect(&h, &p, 0).err(), Some(Discard::Superseded));
    for _ in 0..10000 {
        consumer.current.frame_request_id = id();
        assert_eq!(consumer.submit(&a, 0), Err(Discard::Superseded))
    }
    let mut delivery = r.clone();
    delivery.seek_generation.0 += 1;
    delivery.clock_generation.0 += 1;
    delivery.view_generation.0 += 1;
    let (hit, repeat) = f.frame_request(&delivery).unwrap();
    assert_eq!(hit["cacheHit"], true);
    assert_eq!(repeat, p);
    for mut variant in [r.clone(), r.clone(), r.clone()].into_iter().enumerate() {
        match variant.0 {
            0 => variant.1.branch_id = Some("alt".into()),
            1 => variant.1.width += 1,
            _ => variant.1.media_generation.0 += 1,
        }
        let (m, bytes) = f.frame_request(&variant.1).unwrap();
        assert_eq!(m["cacheHit"], false);
        let tested = FrameConsumer::new(variant.1)
            .inspect(&m, &bytes, 0)
            .unwrap();
        assert_ne!(a.pixels(), tested.pixels());
    }
    r.render_mode = RenderMode::Playback;
    r.present_at_ns = Some(Unsigned(100));
    let (m, png) = f.frame_request(&r).unwrap();
    let mut play = FrameConsumer::new(r.clone());
    assert_eq!(play.inspect(&m, &png, 99).err(), Some(Discard::Early));
    let verified = play.inspect(&m, &png, 100).unwrap();
    for i in 0..1000 {
        assert_eq!(play.submit(&verified, 33333434 + i), Err(Discard::Expired));
    }
    play.submit(&verified, 100).unwrap();
    play.current.timeline_frame.0 -= 1;
    play.current.pts.value.0 -= 1;
    play.current.frame_request_id = id();
    let (m, png) = f.frame_request(&play.current).unwrap();
    assert_eq!(play.inspect(&m, &png, 100).err(), Some(Discard::Late));
    for (w, y) in [(1, 1), (320, 180), (1920, 1080), (4096, 2160)] {
        let req = request_for(&c, w, y);
        let started = std::time::Instant::now();
        let (h, png) = f.frame_request(&req).unwrap_or_else(|e| {
            panic!("frame.request {w}x{y} after {:?}: {e:?}", started.elapsed())
        });
        eprintln!("frame.request {w}x{y} received in {:?}", started.elapsed());
        let mut consumer = FrameConsumer::new(req);
        let v = consumer.inspect(&h, &png, 0).unwrap();
        consumer.submit(&v, 0).unwrap();
        assert_eq!(v.pixels().len(), (w * y * 4) as usize);
    }
    drop(f);
    for _ in 0..100 {
        let channel = connect(&c.ticket().unwrap());
        drop(channel);
        beat(&mut c, 0, 0);
    }
    let fresh = connect(&c.ticket().unwrap());
    let observer = c
        .grant(
            Access::fresh_id(),
            Role::Observer,
            &[Scope::ProjectRead],
            std::time::Duration::from_secs(120),
        )
        .unwrap();
    let mut second = reconnect(&observer);
    let mut replica = super::Replica::new(r.session_id.clone(), r.session_generation);
    replica.refresh(&mut c).unwrap();
    let stalled = fresh.send_frame_only(&request_for(&c, 1280, 720)).unwrap();
    use std::io::Read;
    let mut blocked = stalled;
    let mut first = [0; 9];
    blocked.read_exact(&mut first).unwrap();
    assert_eq!(first[0], 2);
    // Keep the F0 send buffer occupied over twelve heartbeat periods.
    let until = std::time::Instant::now() + std::time::Duration::from_secs(60);
    while std::time::Instant::now() < until {
        let left = until.saturating_duration_since(std::time::Instant::now());
        if left < std::time::Duration::from_millis(600) {
            std::thread::sleep(left);
            break;
        }
        std::thread::sleep(std::time::Duration::from_secs(3).min(left));
        beat(&mut c, 0, 0);
        beat(&mut second, 0, 0);
        if std::time::Instant::now() >= until {
            break;
        }
        let next = connect(&c.ticket().unwrap());
        blocked = next.send_frame_only(&request_for(&c, 1280, 720)).unwrap();
        blocked.read_exact(&mut first).unwrap();
        assert_eq!(first[0], 2);
    }
    let start = std::time::Instant::now();
    let cmd = edit(&c, 0);
    assert_eq!(submit(&mut c, &cmd)["newRevision"], "1");
    let event = next_event(&mut c, "project.changed", 1, 0);
    assert!(
        !canonical(&event)
            .unwrap()
            .windows(8)
            .any(|v| v == b"\x89PNG\r\n\x1a\n")
    );
    assert!(start.elapsed() < std::time::Duration::from_secs(5));
    beat(&mut second, 1, 1);
    drop(second);
    drop(blocked);
    beat(&mut c, 1, 1);
    let mut fresh = connect(&c.ticket().unwrap());
    assert!(fresh.frame_request(&r).is_err());
    r.revision = Revision(1);
    let (m, bytes) = fresh.frame_request(&r).unwrap();
    assert!(
        FrameConsumer::new(r.clone())
            .inspect(&m, &bytes, 100)
            .is_ok()
    );
    let old_frame = m;
    let old_png = bytes;
    assert_eq!(before, fingerprint());
    let old_gen = c.hello.connection_generation;
    let owner = c.access();
    drop(c);
    let mut renewed = reconnect(&owner);
    assert!(renewed.hello.connection_generation > old_gen);
    assert!(fresh.frame_request(&r).is_err());
    let mut fresh = connect(&renewed.ticket().unwrap());
    let mut current = request_for(&renewed, 16, 9);
    current.revision = Revision(1);
    let live = FrameConsumer::new(current.clone());
    assert_eq!(live.inspect(&h, &p, 0).err(), Some(Discard::Connection));
    assert_eq!(
        live.inspect(&old_frame, &old_png, 100).err(),
        Some(Discard::Connection)
    );
    let (out, bytes) = fresh.frame_request(&current).unwrap();
    live.inspect(&out, &bytes, 0).unwrap();
    assert_eq!(before, fingerprint());
}
