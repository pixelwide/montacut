use montacut_protocol::*;
use serde::{Serialize, de::DeserializeOwned};
use serde_json::{Value, json};

fn fixture<T: DeserializeOwned + Serialize>(name: &str) -> T {
    let bytes = std::fs::read(format!("tests/fixtures/{name}.json")).unwrap();
    let x = decode::<T>(&bytes).unwrap_or_else(|e| panic!("{name} {e:?}"));
    assert_eq!(canonical(&x).unwrap(), bytes, "{name}");
    x
}
#[test]
fn v01_02_hello() {
    let h = fixture::<ClientHello>("client");
    let s = fixture::<ServerHello>("server");
    assert_eq!(s.limits, LIMITS);
    assert!(s.requires_bootstrap);
    assert_eq!(
        h.negotiate(PROTOCOL_VERSION, PROTOCOL_VERSION, &[])
            .unwrap()
            .0,
        s.protocol_version
    );
    let v = ProtocolVersion(2, 0);
    assert_eq!(
        h.negotiate(v, v, &[]).unwrap_err(),
        ErrorCode::ProtocolIncompatible
    );
    assert_eq!(
        negotiate_version(
            PROTOCOL_VERSION,
            ProtocolVersion(1, 4),
            ProtocolVersion(1, 2),
            ProtocolVersion(1, 3)
        ),
        Some(ProtocolVersion(1, 3))
    );
    assert_eq!(
        negotiate_version(
            PROTOCOL_VERSION,
            PROTOCOL_VERSION,
            ProtocolVersion(1, 2),
            ProtocolVersion(1, 3)
        ),
        None
    );
    assert!(!format!("{h:?}").contains("fixture-only"));
}
#[test]
fn names_and_versions() {
    for s in KNOWN_CAPABILITIES {
        assert!(s.parse::<Capability>().is_ok())
    }
    for s in ["a.b.v0", "a..v1", "a.b.v01", "a.b", "a.b.c.v1", "X.b.v1"] {
        assert!(s.parse::<Capability>().is_err())
    }
    for s in ["01.0", "v1.0", "1.0.0", "1.-1"] {
        assert!(s.parse::<ProtocolVersion>().is_err())
    }
    for s in ["1.0.0-rc.2+build.01", "1.2.3"] {
        assert!(s.parse::<SemVer>().is_ok())
    }
    for s in ["1.0.0-01", "1.0", "01.2.3", "1.0.0+", "1.0.0-x..1"] {
        assert!(s.parse::<SemVer>().is_err())
    }
    let a = KNOWN_CAPABILITIES[0].parse::<Capability>().unwrap();
    let b = KNOWN_CAPABILITIES[1].parse::<Capability>().unwrap();
    assert_eq!(
        negotiate_capabilities(&[a.clone()], &[], &[]).unwrap_err(),
        ErrorCode::RequiredCapabilityMissing
    );
    assert!(negotiate_capabilities(&[a.clone()], &[a.clone()], &[a.clone()]).is_err());
    let (ok, off) = negotiate_capabilities(&[], &[a.clone(), b.clone()], &[a.clone()]).unwrap();
    assert_eq!(ok, [a]);
    assert_eq!(off[0].capability, b);
    for s in ["", "a b", "a\n", "한글", &"x".repeat(4097)] {
        assert!(s.parse::<Credential>().is_err())
    }
}
#[test]
fn uuid_vectors() {
    let v = UuidV7::from_parts(
        0x017f22e279b0,
        [0x0c, 0xc3, 0x18, 0xc4, 0xdc, 0x0c, 0x0c, 0x07, 0x39, 0x8f],
    )
    .unwrap();
    assert_eq!(v.unix_ms(), 1645557742000);
    assert_eq!(v, "017f22e2-79b0-7cc3-98c4-dc0c0c07398f".parse().unwrap());
    let v4 = "550e8400-e29b-41d4-a716-446655440000";
    assert!(v4.parse::<Uuid>().is_ok());
    assert!(v4.parse::<UuidV7>().is_err());
    for bad in [
        v4.to_uppercase(),
        format!("{{{v4}}}"),
        format!("urn:uuid:{v4}"),
        v4.replace("-a", "-f"),
        v4.replace('-', ""),
        "00000000-0000-0000-0000-000000000000".into(),
    ] {
        assert!(bad.parse::<Uuid>().is_err())
    }
    assert!(UuidV7::from_parts(1 << 48, [0; 10]).is_err());
}
#[test]
fn integer_boundaries() {
    for x in ["0", "1", "18446744073709551615"] {
        assert!(serde_json::from_value::<Unsigned>(json!(x)).is_ok())
    }
    for x in [
        json!(0),
        json!(1),
        json!("+1"),
        json!("01"),
        json!("-0"),
        json!(" 1"),
        json!("1 "),
        json!("18446744073709551616"),
        json!(""),
    ] {
        assert!(serde_json::from_value::<Unsigned>(x).is_err())
    }
    for x in [i64::MIN, i64::MAX, 0, -1] {
        assert_eq!(
            serde_json::to_value(Signed(x)).unwrap(),
            json!(x.to_string())
        );
        assert_eq!(
            serde_json::from_value::<Signed>(json!(x.to_string()))
                .unwrap()
                .0,
            x
        )
    }
    for x in [
        json!(0),
        json!("-0"),
        json!("+1"),
        json!("-01"),
        json!("9223372036854775808"),
        json!("-9223372036854775809"),
    ] {
        assert!(serde_json::from_value::<Signed>(x).is_err())
    }
}
#[test]
fn strict_objects() {
    for s in [
        r#"{"x":1,"x":2}"#,
        r#"{"x":[{"a":1,"\u0061":0}]}"#,
        r#"{"x":18446744073709551616}"#,
        r#"{"x":-9223372036854775809}"#,
        "{}{}",
        "{} x",
        "null",
        "[]",
        "1",
        "",
    ] {
        assert!(decode::<Object>(s.as_bytes()).is_err())
    }
    assert!(decode::<Object>(b"{\"a\":\"\xff\"}").is_err());
    for n in [63, 64, 65] {
        let s = format!("{{\"x\":{}0{}}}", "[".repeat(n - 1), "]".repeat(n - 1));
        assert_eq!(decode::<Object>(s.as_bytes()).is_ok(), n <= 64)
    }
    let mut h = serde_json::to_value(fixture::<ClientHello>("client")).unwrap();
    h["future"] = json!(true);
    assert!(decode::<ClientHello>(&canonical(&h).unwrap()).is_ok());
    h["type"] = json!("unexpected");
    assert!(decode::<ClientHello>(&canonical(&h).unwrap()).is_err());
}
#[test]
fn split_coalesced_and_truncated() {
    let one = encode_control(MessageKind::Request, b"{  }").unwrap();
    let two = encode_control(MessageKind::Request, br#"{"k":1}"#).unwrap();
    let both = [one, two].concat();
    for i in 0..=both.len() {
        let mut d = Decoder::new(MessageKind::Request);
        let mut got = d.feed(&both[..i]).unwrap();
        got.extend(d.feed(&both[i..]).unwrap());
        d.finish().unwrap();
        assert_eq!(got, vec![b"{  }".to_vec(), br#"{"k":1}"#.to_vec()]);
    }
    let mut d = Decoder::new(MessageKind::Request);
    d.feed(&both[..7]).unwrap();
    assert!(d.finish().is_err());
    for n in [0, u32::MAX] {
        assert!(
            Decoder::new(MessageKind::Request)
                .feed(&n.to_be_bytes())
                .is_err()
        )
    }
}
#[test]
fn every_limit() {
    use MessageKind::*;
    for k in [
        PreAuth, Request, Response, Event, Chunk, Snapshot, Header, Png,
    ] {
        for len in [0, k.max() - 1, k.max(), k.max() + 1] {
            let ok = len > 0 && len <= k.max();
            assert_eq!(k.check(len).is_ok(), ok);
            assert_eq!(
                Decoder::new(k).feed(&(len as u32).to_be_bytes()).is_ok(),
                ok
            );
        }
    }
    for kind in 0..=5 {
        assert_eq!(
            frame_header(&[kind, 0, 0, 0, 2, 0, 0, 0, u8::from(kind == 2)]).is_ok(),
            (1..=4).contains(&kind)
        )
    }
    assert!(frame_header(&[2, 0, 1, 0, 1, 0, 0, 0, 1]).is_err());
    assert!(frame_header(&[2, 0, 0, 0, 1, 4, 0, 0, 1]).is_err());
}
#[test]
fn time_conversion() {
    let t = RationalTime::new(300, 30000, 1001).unwrap();
    assert_eq!(t.convert(1000, 1, false).unwrap().value, Signed(10010));
    for (v, floor, nearest) in [(-3, -2, -1), (-1, -1, 0), (1, 0, 1), (3, 1, 2)] {
        let t = RationalTime::new(v, 2, 1).unwrap();
        assert_eq!(t.convert(1, 1, false).unwrap().value, Signed(floor));
        assert_eq!(t.convert(1, 1, true).unwrap().value, Signed(nearest))
    }
    assert!(RationalTime::new(1, 0, 1).is_err());
    assert!(RationalTime::new(1, 1, 0).is_err());
    assert!(
        RationalTime::new(i64::MAX, 1, u32::MAX)
            .unwrap()
            .convert(u32::MAX, 1, true)
            .is_err()
    )
}
#[test]
fn standard_hashes() {
    assert_eq!(
        sha256(b""),
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    );
    assert_eq!(
        sha256(b"abc"),
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
    assert_eq!(
        sha256(&vec![97; 1000000]),
        "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0"
    );
    assert_eq!(
        canonical(&json!({"z":-0.0,"a":[1.0,1.5]})).unwrap(),
        br#"{"a":[1,1.5],"z":0}"#
    );
}
#[test]
fn command_hash_and_rules() {
    let mut c = fixture::<CommandEnvelope>("command");
    let hash = c.semantic_hash().unwrap();
    assert_eq!(
        hash,
        "2d6af47703aa38704f27f14cf0e0750f3f3504ff3eb2c99c5c029ccbf33f5405"
    );
    c.request_id = c.command_id.clone();
    c.submitted_at = Some("2026-01-01T00:00:00Z".into());
    assert_eq!(hash, c.semantic_hash().unwrap());
    c.args.insert("muted".into(), json!(false));
    assert_ne!(hash, c.semantic_hash().unwrap());
    c.base_revision = None;
    for k in [
        "track.mute",
        "command.batch",
        "history.undo",
        "project.save",
        "render.start",
        "unknown.x",
        "clip.",
    ] {
        c.kind = k.into();
        assert!(c.validate().is_err())
    }
    c.kind = "job.cancel".into();
    c.validate().unwrap();
    c.session_id = None;
    assert!(c.validate().is_err());
    c.kind = "project.open".into();
    assert!(c.validate().is_err());
    c.session_generation = None;
    c.validate().unwrap();
}
#[test]
fn v05_06_08_results() {
    let mut a = fixture::<CommandResult>("committed");
    let b = fixture::<CommandResult>("replay");
    let mut c = fixture::<CommandResult>("rejected");
    let mut d = fixture::<CommandResult>("review");
    for v in [&a, &b, &c, &d] {
        v.validate().unwrap()
    }
    assert!(b.replayed && !a.replayed);
    assert_eq!((a.new_revision, a.sequence), (b.new_revision, b.sequence));
    assert_eq!(b.current_revision, Some(Revision(106)));
    assert_eq!(c.error, Some(fixture("error")));
    a.sequence = None;
    assert!(a.validate().is_err());
    c.session_id = None;
    c.session_generation = None;
    c.current_revision = None;
    c.validate().unwrap();
    c.error = None;
    assert!(c.validate().is_err());
    d.review = None;
    assert!(d.validate().is_err())
}
#[test]
fn v14_event_order() {
    let e = fixture::<StateEvent>("event");
    for (n, r, order) in [
        (40, 104, EventOrder::Gap),
        (41, 104, EventOrder::RevisionMismatch),
        (41, 105, EventOrder::Apply),
        (42, 106, EventOrder::Duplicate),
    ] {
        assert_eq!(e.classify(Sequence(n), Revision(r)), order)
    }
}
#[test]
fn v15_snapshot() {
    let mut b = fixture::<BootstrapBegin>("begin");
    let mut c = fixture::<BootstrapChunk>("chunk");
    let mut e = fixture::<BootstrapEnd>("end");
    assert_eq!(assemble(&b, &[c.clone()], &e).unwrap(), b"[]");
    assert!(assemble(&b, &[], &e).is_err());
    c.index = 1;
    assert!(assemble(&b, &[c.clone()], &e).is_err());
    c.index = 0;
    b.total_bytes = Unsigned(3);
    assert!(assemble(&b, &[c.clone()], &e).is_err());
    b.total_bytes = Unsigned(2);
    e.digest = "0".repeat(64);
    assert!(assemble(&b, &[c], &e).is_err())
}
#[test]
fn v16_17_ownership() {
    use BufferState::*;
    let a = fixture::<LeaseMessage>("acquire");
    let r = fixture::<LeaseMessage>("release");
    let key = &r.id.lease;
    assert_eq!(a.next(key, Ready), Ok(Reading));
    assert_eq!(r.next(key, Reading), Ok(Free));
    assert_eq!(r.id, fixture::<LeaseMessage>("release").id);
    let mut old = key.clone();
    old.buffer_generation = Generation(11);
    assert!(r.next(&old, Reading).is_err());
    assert!(transition(Retired, Signal::CpuComplete).is_err());
    assert!(transition(InFlight, Signal::CpuComplete).is_err());
    let mut bad = serde_json::to_value(r).unwrap();
    bad["type"] = json!("frame.acquire");
    assert!(decode::<LeaseMessage>(&canonical(&bad).unwrap()).is_err());
    bad["type"] = json!("frame.release");
    bad["completionKind"] = Value::Null;
    assert!(decode::<LeaseMessage>(&canonical(&bad).unwrap()).is_err());
}
#[test]
fn v20_geometry() {
    let mut r = fixture::<FrameRequest>("request");
    r.validate(30, 1).unwrap();
    let l = layout(65, 2).unwrap();
    assert_eq!(
        (l.stride_bytes, l.allocation_bytes, l.valid_bytes),
        (512, Unsigned(1024), Unsigned(772))
    );
    assert!(l.check_region(u64::MAX, 100).is_err());
    for (w, h) in [
        (0, 1),
        (1, 0),
        (4097, 1),
        (4096, 2161),
        (u32::MAX, u32::MAX),
    ] {
        r.width = w;
        r.height = h;
        assert!(r.validate(30, 1).is_err())
    }
    assert!(layout(4096, 2160).is_ok());
}
#[test]
fn v28_codes() {
    for code in [
        ErrorCode::CommandResultExpired,
        ErrorCode::CommandResultUnknown,
        ErrorCode::SessionGone,
        ErrorCode::Timeout,
    ] {
        assert!(!code.defaults().0)
    }
    assert!(ErrorCode::CommandInProgress.defaults().0)
}
#[test]
fn ready_and_presentation_window() {
    let mut r = fixture::<FrameRequest>("request");
    let mut f = fixture::<FrameReady>("ready");
    f.validate().unwrap();
    let decide = |r: &FrameRequest, f: &FrameReady, now| {
        f.disposition(&Presentation {
            request: r,
            now_ns: now,
            superseded: false,
            expired: false,
            diagnostic_match: true,
            direction: 1,
            last_displayed: None,
        })
    };
    assert_eq!(decide(&r, &f, 0), Disposition::Display);
    f.stride_bytes = Some(1);
    assert!(f.validate().is_err());
    f.stride_bytes = Some(7680);
    r.view_generation = Generation(10);
    assert_eq!(decide(&r, &f, 0), Disposition::Stale);
    r.view_generation = f.view_generation;
    r.render_mode = RenderMode::Playback;
    f.render_mode = r.render_mode;
    f.present_at_ns = Some(Unsigned(100));
    f.duration = RationalTime::new(1, 10, 1).unwrap();
    for (now, expected) in [
        (99, Disposition::Hold),
        (100, Disposition::Display),
        (100000099, Disposition::Display),
        (100000100, Disposition::Stale),
    ] {
        assert_eq!(decide(&r, &f, now), expected)
    }
}
#[test]
fn invalid_lease_fields() {
    let a = serde_json::to_value(fixture::<LeaseMessage>("acquire")).unwrap();
    let r = serde_json::to_value(fixture::<LeaseMessage>("release")).unwrap();
    for field in [
        "operationId",
        "leaseId",
        "sessionGeneration",
        "bufferGeneration",
        "connectionGeneration",
        "poolGeneration",
        "readCompletedAtNs",
        "completionKind",
    ] {
        let mut bad = r.clone();
        bad.as_object_mut().unwrap().remove(field);
        assert!(
            decode::<LeaseMessage>(&canonical(&bad).unwrap()).is_err(),
            "{field}"
        )
    }
    for tag in ["frame.acquire", "frame.discard", "frame.submitted"] {
        let mut msg = a.clone();
        msg["type"] = json!(tag);
        assert!(decode::<LeaseMessage>(&canonical(&msg).unwrap()).is_ok());
        msg["completionKind"] = Value::Null;
        assert!(decode::<LeaseMessage>(&canonical(&msg).unwrap()).is_err())
    }
}
#[test]
fn batch_validation() {
    let mut c = fixture::<CommandEnvelope>("command");
    c.kind = "command.batch".into();
    for (k, n, valid) in [
        ("track.mute", 0, false),
        ("track.mute", 1024, true),
        ("track.mute", 1025, false),
        ("project.save", 1, false),
        ("command.batch", 1, false),
    ] {
        c.args.insert(
            "commands".into(),
            Value::Array(vec![json!({"kind":k,"args":{}}); n]),
        );
        assert_eq!(c.validate().is_ok(), valid)
    }
}
#[test]
fn two_chunks() {
    let mut b = fixture::<BootstrapBegin>("begin");
    let mut c = fixture::<BootstrapChunk>("chunk");
    let mut e = fixture::<BootstrapEnd>("end");
    let data = br#"[{"id":"a"},{"id":"b"}]"#;
    b.chunk_count = 2;
    b.total_bytes = Unsigned(data.len() as u64);
    e.total_bytes = b.total_bytes;
    e.digest = sha256(data);
    c.data = vec![json!({"id":"a"}).as_object().unwrap().clone()];
    let mut d = c.clone();
    d.index = 1;
    d.data[0].insert("id".into(), json!("b"));
    assert_eq!(assemble(&b, &[c.clone(), d.clone()], &e).unwrap(), data);
    assert!(assemble(&b, &[d.clone(), c.clone()], &e).is_err());
    assert!(assemble(&b, &[c.clone(), c.clone()], &e).is_err());
    e.total_bytes = Unsigned(BOOTSTRAP_BYTES as u64 + 1);
    b.total_bytes = e.total_bytes;
    assert_eq!(
        assemble(&b, &[c, d], &e).unwrap_err(),
        ErrorCode::BootstrapTooLarge
    )
}
#[test]
fn canonical_credentials() {
    for b in 0..=255 {
        let bytes = [b; 32];
        let c = Credential::encode(&bytes);
        assert_eq!(c.decode(), bytes);
        let s = serde_json::to_string(&c).unwrap();
        assert_eq!(s.len(), 45);
        assert_eq!(s[1..44].parse::<Credential>().unwrap(), c);
    }
    for c in ['B', '_', '+', '/', '='] {
        assert!(
            format!("{}{}", "A".repeat(42), c)
                .parse::<Credential>()
                .is_err()
        )
    }
    assert_eq!(
        serde_json::to_string(&Credential::encode(&[255; 32])).unwrap(),
        format!("\"{}8\"", "_".repeat(42))
    );
}
#[test]
fn validated_hello_and_redaction() {
    let h = fixture::<ClientHello>("client");
    let mut j = serde_json::to_value(&h).unwrap();
    for value in [
        "a".repeat(42),
        "a".repeat(44),
        " ".repeat(43),
        "=".repeat(43),
    ] {
        j["credential"] = json!(value);
        let error = decode::<ClientHello>(&canonical(&j).unwrap()).unwrap_err();
        assert_eq!(error, ErrorCode::InvalidArgument)
    }
    let err = StructuredError::for_code(ErrorCode::Timeout, h.client_id);
    assert!(!err.retryable && err.details.is_none());
    assert!(!format!("{err:?}").contains("fixture-only"));
}
#[test]
fn result_invariants() {
    let mut a = fixture::<CommandResult>("committed");
    a.error = Some(fixture("error"));
    assert!(a.validate().is_err());
    a.error = None;
    a.new_revision = None;
    assert!(a.validate().is_err());
    for name in ["rejected", "review"] {
        let mut r = fixture::<CommandResult>(name);
        r.changed = true;
        assert!(r.validate().is_err())
    }
}
#[test]
fn frame_prefix_and_offset() {
    let mut b = [0u8; 9];
    b[0] = 2;
    for h in [0, 65535, 65536, 65537] {
        for p in [0, 64 * MIB - 1, 64 * MIB, 64 * MIB + 1] {
            b[1..5].copy_from_slice(&(h as u32).to_be_bytes());
            b[5..].copy_from_slice(&(p as u32).to_be_bytes());
            assert_eq!(
                frame_header(&b).is_ok(),
                (1..=65536).contains(&h) && (1..=64 * MIB).contains(&p)
            )
        }
    }
    let slot = layout(1, 1).unwrap();
    slot.check_region(8, 264).unwrap();
    assert!(slot.check_region(9, 264).is_err());
}
#[test]
fn heartbeat_gap_and_conflicting_duplicate() {
    let e = fixture::<StateEvent>("event");
    let mut next = e.clone();
    assert_eq!(next.classify_after(&e), Ok(EventOrder::Duplicate));
    next.event_kind = "other".into();
    assert!(next.classify_after(&e).is_err());
    let h = Heartbeat {
        session_id: e.session_id,
        session_generation: e.session_generation,
        latest_sequence: e.sequence,
        revision: e.to_revision,
    };
    assert!(h.behind(Sequence(41)));
    assert!(!h.behind(Sequence(42)));
    assert_eq!(decode::<Heartbeat>(&canonical(&h).unwrap()).unwrap(), h);
}
#[test]
fn envelope_shape_and_source() {
    let mut c = fixture::<CommandEnvelope>("command");
    c.validate_source(ClientKind::Ui).unwrap();
    assert!(c.validate_source(ClientKind::Observer).is_err());
    for k in ["a.", ".b", "a..b", "A.b", "a.0", "a.b-1", "a. b"] {
        assert!(!CommandEnvelope::kind_syntax(k))
    }
    let mut v = serde_json::to_value(&c).unwrap();
    v.as_object_mut().unwrap().remove("sessionId");
    assert!(decode::<CommandEnvelope>(&canonical(&v).unwrap()).is_err());
    c.kind = "project.open".into();
    c.session_id = None;
    c.session_generation = None;
    c.base_revision = None;
    c.validate().unwrap();
}
#[test]
fn no_session_rejection() {
    let mut r = fixture::<CommandResult>("rejected");
    r.session_generation = None;
    r.session_id = None;
    r.current_revision = None;
    r.base_revision = None;
    r.previous_revision = None;
    r.error.as_mut().unwrap().current_revision = None;
    r.validate().unwrap();
    assert_eq!(decode::<CommandResult>(&canonical(&r).unwrap()).unwrap(), r)
}
#[test]
fn canonical_integer_overflow_and_unknown_fields() {
    for n in ["18446744073709551615", "-9223372036854775808"] {
        let text = format!("{{\"n\":{n}}}");
        assert!(decode::<Object>(text.as_bytes()).is_ok())
    }
    let mut h = canonical(&fixture::<ClientHello>("client")).unwrap();
    h.pop();
    h.extend(br#","future":{"nested":[{"x":null,"x":1}]}}"#);
    assert!(decode::<ClientHello>(&h).is_err())
}
#[test]
fn all_signals_and_ack() {
    use BufferState::*;
    let mut s = Free;
    for (sig, next) in [
        (Signal::Reserve, Writing),
        (Signal::Publish, Ready),
        (Signal::AcquireAck, Reading),
        (Signal::SubmitAck, InFlight),
        (Signal::GpuComplete, Free),
        (Signal::Reserve, Writing),
        (Signal::CancelWrite, Free),
        (Signal::Reserve, Writing),
        (Signal::Publish, Ready),
        (Signal::DiscardAck, Free),
        (Signal::Retire, Retired),
    ] {
        s = transition(s, sig).unwrap();
        assert_eq!(s, next)
    }
    let m = fixture::<LeaseMessage>("release");
    let ack = TransitionAck {
        lease: m.id.lease,
        operation_id: m.id.operation_id,
        transition: m.id.kind,
        state: Free,
        accepted: true,
    };
    assert_eq!(
        decode::<TransitionAck>(&canonical(&ack).unwrap()).unwrap(),
        ack
    );
}
#[test]
fn incremental_utf8_and_object_boundaries() {
    let msg = encode_control(MessageKind::PreAuth, "{\"이름\":\"값😀\"}".as_bytes()).unwrap();
    let mut d = Decoder::new(MessageKind::PreAuth);
    for (i, b) in msg.iter().enumerate() {
        let out = d.feed(&[*b]).unwrap();
        assert_eq!(out.len(), usize::from(i == msg.len() - 1))
    }
    d.finish().unwrap();
    for len in [16383, 16384, 16385] {
        let mut text = vec![b' '; len];
        text[..2].copy_from_slice(b"{}");
        assert_eq!(
            encode_control(MessageKind::PreAuth, &text).is_ok(),
            len <= 16384
        )
    }
}
#[test]
fn pool_types() {
    let r = fixture::<FrameRequest>("request");
    let q = PoolRequest {
        width: r.width,
        height: r.height,
        format: PoolFormat::Rgba8,
    };
    let mut o = PoolOffer {
        pool_id: r.pool_id.unwrap(),
        pool_generation: r.pool_generation.unwrap(),
        width: q.width,
        height: q.height,
        format: q.format,
        layout: q.validate().unwrap(),
        pixel_handle_indices: [0, 1, 2],
        sync_handle_index: 3,
    };
    o.validate().unwrap();
    assert_eq!(decode::<PoolOffer>(&canonical(&o).unwrap()).unwrap(), o);
    o.sync_handle_index = 1;
    assert!(o.validate().is_err());
    let a = PoolAccept {
        pool_id: o.pool_id,
        pool_generation: o.pool_generation,
    };
    assert_eq!(decode::<PoolAccept>(&canonical(&a).unwrap()).unwrap(), a);
}
#[test]
fn replay_hash_exclusions_and_media() {
    let mut c = fixture::<CommandEnvelope>("command");
    let hash = c.semantic_hash().unwrap();
    c.command_id = UuidV7::from_parts(200, [1; 10]).unwrap();
    c.source = Source::Tool;
    assert_eq!(hash, c.semantic_hash().unwrap());
    c.expected_media_generation = Some(Generation(0));
    assert_ne!(hash, c.semantic_hash().unwrap());
    c.expected_media_generation = None;
    c.base_revision = Some(Revision(105));
    assert_ne!(hash, c.semantic_hash().unwrap());
}
#[test]
fn every_kind_has_session_rules() {
    let mut c = fixture::<CommandEnvelope>("command");
    for k in [
        "history.redo",
        "project.save_as",
        "clip.insert",
        "track.solo",
        "review.apply",
        "job.cancel",
        "project.get",
        "session.heartbeat",
        "frame.request",
        "render.start",
        "project.close",
    ] {
        c.kind = k.into();
        c.validate().unwrap();
        let mut bad = c.clone();
        bad.session_generation = None;
        assert!(bad.validate().is_err());
        bad = c.clone();
        bad.session_id = None;
        assert!(bad.validate().is_err());
        bad = c.clone();
        bad.base_revision = None;
        assert_eq!(
            bad.validate().is_ok(),
            matches!(k, "project.get" | "session.heartbeat" | "job.cancel")
        );
    }
}
#[test]
fn projection_integrity() {
    let mut b = fixture::<BootstrapBegin>("begin");
    let mut c = fixture::<BootstrapChunk>("chunk");
    let mut e = fixture::<BootstrapEnd>("end");
    let obj = |v: Value| v.as_object().unwrap().clone();
    let a = obj(json!({"kind":"track","id":"a"}));
    let x = obj(json!({"id":"b","refs":[{"kind":"track","id":"a"}]}));
    for (rows, ok) in [
        (vec![x.clone(), a.clone()], true),
        (vec![a.clone(), a], false),
        (vec![x], false),
    ] {
        c.data = rows;
        let bytes = canonical(&c.data).unwrap();
        b.total_bytes = Unsigned(bytes.len() as u64);
        e.total_bytes = b.total_bytes;
        e.digest = sha256(&bytes);
        assert_eq!(
            verify_projection(
                Generation(3),
                Generation(3),
                &b,
                std::slice::from_ref(&c),
                &e
            )
            .is_ok(),
            ok
        );
        assert!(
            verify_projection(
                Generation(3),
                Generation(4),
                &b,
                std::slice::from_ref(&c),
                &e
            )
            .is_err()
        )
    }
}
#[test]
fn extended_precision_and_rounding() {
    let x = RationalTime::new(i64::MIN, u32::MAX, u32::MAX).unwrap();
    assert_eq!(
        x.compare(&RationalTime::new(i64::MIN, 1, 1).unwrap()),
        std::cmp::Ordering::Equal
    );
    assert_eq!(x.floor_at(1, 1).unwrap().value, Signed(i64::MIN));
    assert_eq!(
        RationalTime::new(1, 2, 1)
            .unwrap()
            .nearest_at(1, 1)
            .unwrap()
            .value,
        Signed(1)
    );
    let t = RationalTime::new(300, 30000, 1001).unwrap();
    assert_eq!(
        t.compare(&RationalTime::new(1001, 100, 1).unwrap()),
        std::cmp::Ordering::Equal
    )
}
#[test]
fn heartbeat_and_bootstrap_request_wire() {
    let h = fixture::<ClientHello>("client");
    let req = BootstrapRequest {
        request_id: h.request_id,
    };
    assert_eq!(
        decode::<BootstrapRequest>(&canonical(&req).unwrap()).unwrap(),
        req
    );
    let mut msg = serde_json::to_value(req).unwrap();
    msg["type"] = json!("bootstrap");
    assert!(decode::<BootstrapRequest>(&canonical(&msg).unwrap()).is_err());
}
