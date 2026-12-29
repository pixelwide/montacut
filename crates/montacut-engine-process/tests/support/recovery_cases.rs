use super::{Access, Client, Mode, Replica, cases::*, dispatch_cases::*};
use montacut_protocol::*;
use serde_json::{Value, json};
use std::{fs, time::Duration};

pub fn compare(r: &Replica, c: &mut Client) {
    let (start, parts, end, _) = snapshot(c);
    let rows: Vec<Value> = parts
        .into_iter()
        .flat_map(|p| p.data)
        .map(Value::Object)
        .collect();
    assert_eq!(sha256(&canonical(&rows).unwrap()), end.digest);
    assert!(r.matches_snapshot(&start, &end).unwrap());
    assert!(r.can_submit());
}
fn receive(c: &mut Client) -> StateEvent {
    loop {
        let v = c.push().unwrap();
        if v["type"] == "session.heartbeat" {
            continue;
        }
        assert!(!c.access().contains_secret(&canonical(&v).unwrap()));
        assert!(!v.to_string().contains("hidden-value"));
        return serde_json::from_value(v).unwrap();
    }
}
fn toggle(c: &mut Client, n: u64) -> Value {
    let mut cmd = edit(c, n);
    cmd["args"]["muted"] = json!(n % 2 == 0);
    let result = submit(c, &cmd);
    assert_eq!(result["sequence"], json!(Sequence(n + 1)));
    result
}
pub fn exercise(connect: impl Fn(&Access) -> Client, owner: Access) {
    let dir = Fixture::new();
    let path = dir.0.join("sample.json");
    let mut doc = document();
    doc["tracks"][0]["mute"] = json!(false);
    fs::write(&path, canonical(&doc).unwrap()).unwrap();
    let fingerprint = || {
        (
            sha256(&fs::read(&path).unwrap()),
            fs::metadata(&path).unwrap().modified().unwrap(),
        )
    };
    let original = fingerprint();
    let mut c = connect(&owner);
    c.request(open(&path)).unwrap();
    let mut r = Replica::new(c.hello.session_id.clone().unwrap(), Generation(2));
    let mut observer = connect(
        &c.grant(
            Access::fresh_id(),
            Role::Observer,
            &[Scope::ProjectRead],
            Duration::from_secs(120),
        )
        .unwrap(),
    );
    let mut o = Replica::new(r_id(&observer), Generation(2));
    r.refresh(&mut c).unwrap();
    o.refresh(&mut observer).unwrap();
    for n in 0..100 {
        let reply = toggle(&mut c, n);
        let event = receive(&mut c);
        assert_eq!(reply["sequence"], json!(event.sequence));
        if n == 0 {
            r.begin_command(event.command_id.clone().unwrap()).unwrap();
            assert!(r.apply(event.clone()).unwrap());
            r.acknowledge(&reply).unwrap();
            assert!(!r.apply(event).unwrap());
        } else {
            assert!(r.apply(event).unwrap());
        }
        assert!(o.apply(receive(&mut observer)).unwrap());
    }
    beat(&mut c, 100, 100);
    compare(&r, &mut c);
    compare(&o, &mut observer);
    eprintln!("incremental 100/100 without refresh, C12 and observer verified");

    let mut n = 100;
    // A single over-limit record must still consume exactly one sequence.
    let mut huge = edit(&c, n);
    huge["kind"] = json!("effect.update");
    huge["args"] = json!({"effectId":"e","value":"z".repeat(270_000)});
    assert_eq!(submit(&mut c, &huge)["changed"], true);
    n += 1;
    for (client, replica) in [(&mut c, &mut r), (&mut observer, &mut o)] {
        let marker = receive(client);
        assert_eq!(marker.sequence, Sequence(n));
        assert!(marker.requires_bootstrap && marker.delta.is_none());
        assert!(replica.apply(marker).is_err());
        replica.refresh(client).unwrap();
        compare(replica, client);
    }
    let mut restore = edit(&c, n);
    restore["kind"] = json!("history.undo");
    restore["args"] = json!({});
    assert_eq!(submit(&mut c, &restore)["changed"], true);
    n += 1;
    for (client, replica) in [(&mut c, &mut r), (&mut observer, &mut o)] {
        assert!(replica.apply(receive(client)).unwrap());
    }
    for (kind, args) in [
        (
            "track.add",
            json!({"trackId":"new","name":"N","type":"video"}),
        ),
        (
            "clip.insert",
            json!({"clipId":"b","trackId":"t","mediaId":"m","startFrame":1,"durationFrames":10}),
        ),
        (
            "clip.move",
            json!({"clipId":"b","trackId":"new","startFrame":10}),
        ),
        (
            "clip.split",
            json!({"clipId":"b","atFrame":16,"newClipId":"tail"}),
        ),
        (
            "subtitle.update",
            json!({"subtitleId":"s","text":"test","startFrame":3,"endFrame":9}),
        ),
        (
            "effect.add",
            json!({"effectId":"fx","clipId":"b","type":"level"}),
        ),
        (
            "effect.update",
            json!({"effectId":"fx","enabled":false,"value":2}),
        ),
        ("effect.remove", json!({"effectId":"fx"})),
        (
            "command.batch",
            json!({"commands":[{"kind":"track.solo","args":{"trackId":"new","solo":true}},{"kind":"clip.delete","args":{"clipId":"tail"}}]}),
        ),
        ("history.undo", json!({})),
        ("history.redo", json!({})),
    ] {
        let mut cmd = edit(&c, n);
        cmd["kind"] = json!(kind);
        cmd["args"] = args;
        assert_eq!(submit(&mut c, &cmd)["changed"], true, "{kind}");
        n += 1;
        assert!(r.apply(receive(&mut c)).unwrap());
        assert!(o.apply(receive(&mut observer)).unwrap());
        compare(&o, &mut observer);
    }

    let mut undo = edit(&c, n);
    undo["kind"] = json!("history.undo");
    undo["args"] = json!({});
    assert_eq!(submit(&mut c, &undo)["changed"], true);
    n += 1;
    r.apply(receive(&mut c)).unwrap();
    for fault in 0..17 {
        let before = r.bytes().to_vec();
        toggle(&mut c, n);
        n += 1;
        let mut e = receive(&mut c);
        match fault {
            0 => r.heartbeat(&c.request(json!({"type":"session.heartbeat"})).unwrap()),
            1 => {
                toggle(&mut c, n);
                n += 1;
                assert!(r.apply(receive(&mut c)).is_err());
            }
            2 => {
                e.from_revision = Revision(0);
                assert!(r.apply(e).is_err());
            }
            3 => {
                e.delta.as_mut().unwrap()["upserts"][0]["record"]["id"] = json!("wrong");
                assert!(r.apply(e).is_err());
            }
            4 => {
                e.session_generation = Generation(1);
                assert!(r.apply(e).is_err());
            }
            6 => {
                let d = e.delta.as_mut().unwrap();
                let op = d["upserts"][0].clone();
                d["upserts"].as_array_mut().unwrap().push(op);
                assert!(r.apply(e).is_err());
            }
            7 => {
                e.delta.as_mut().unwrap()["upserts"][0]["record"]["refs"] =
                    json!([{"kind":"tracks","id":"missing"}]);
                assert!(r.apply(e).is_err());
            }
            8 => {
                e.delta.as_mut().unwrap()["history"]["canUndo"] = json!("invalid");
                assert!(r.apply(e).is_err());
            }
            9 => {
                e.delta.as_mut().unwrap().remove("timeline");
                assert!(r.apply(e).is_err());
            }
            10 => {
                e.delta.as_mut().unwrap()["timeline"] = Value::Null;
                assert!(r.apply(e).is_err());
            }
            11 => {
                e.delta.as_mut().unwrap()["timeline"]["kind"] = json!("playback");
                assert!(r.apply(e).is_err());
            }
            12 => {
                e.delta.as_mut().unwrap()["timeline"]["durationFrames"] = json!("120");
                assert!(r.apply(e).is_err());
            }
            13 => {
                e.delta.as_mut().unwrap()["timeline"]["width"] = json!(0);
                assert!(r.apply(e).is_err());
            }
            14 => {
                e.delta.as_mut().unwrap()["timeline"]
                    .as_object_mut()
                    .unwrap()
                    .remove("height");
                assert!(r.apply(e).is_err());
            }
            15 => {
                e.delta.as_mut().unwrap()["timeline"]["extra"] = json!(true);
                assert!(r.apply(e).is_err());
            }
            16 => {
                e.delta.as_mut().unwrap()["timeline"]["durationFrames"] = json!(0);
                assert!(r.apply(e).is_err());
            }
            _ => {
                assert!(r.apply(e.clone()).unwrap());
                assert!(!r.apply(e.clone()).unwrap());
                e.emitted_at_ns = Unsigned(0);
                assert!(r.apply(e).is_err());
            }
        }
        if fault != 5 {
            assert!(r.bytes() == before);
        }
        assert!(!r.can_submit());
        assert!(r.begin_command(c.access().hello().request_id).is_err());
        let refused = edit(&c, n);
        assert!(r.submit_command(&mut c, refused).is_err());
        r.refresh(&mut c).unwrap();
        compare(&r, &mut c);
    }
    let (b, parts, end, bar) = snapshot(&mut c);
    let original_view = r.bytes().to_vec();
    for invalid in [
        json!({"sessionGeneration":"3"}),
        json!({"totalBytes":Unsigned(BOOTSTRAP_BYTES as u64+1)}),
    ] {
        let mut modified = b.clone();
        modified
            .as_object_mut()
            .unwrap()
            .extend(invalid.as_object().unwrap().clone());
        assert!(r.install(&modified, &parts, &end, &[], &bar).is_err());
        assert!(r.bytes() == original_view);
    }
    r.install(&b, &parts, &end, &[], &bar).unwrap();
    let original_view = r.bytes().to_vec();
    let mut damaged = end.clone();
    damaged.digest = "0".repeat(64);
    let mut duplicate = parts.clone();
    let repeated = duplicate[0].data[5].clone();
    duplicate[0].data.insert(6, repeated);
    let mut missing_ref = parts.clone();
    let clip = missing_ref[0]
        .data
        .iter_mut()
        .find(|v| v["kind"] == "clips")
        .unwrap();
    clip["refs"][0]["id"] = json!("absent");
    for modified in [duplicate, missing_ref] {
        let bytes = canonical(&modified[0].data).unwrap();
        let mut b2 = b.clone();
        let mut end2 = end.clone();
        end2.digest = sha256(&bytes);
        end2.total_bytes = Unsigned(bytes.len() as u64);
        b2["totalBytes"] = json!(end2.total_bytes);
        assert!(r.install(&b2, &modified, &end2, &[], &bar).is_err());
        assert!(r.bytes() == original_view);
    }
    r.install(&b, &parts, &end, &[], &bar).unwrap();
    let original_view = r.bytes().to_vec();
    let mut broken = parts.clone();
    broken[0].data[3]["name"] = json!("corrupt");
    for (chunks, last) in [
        (&parts[1..], &end),
        (&broken[..], &end),
        (&parts[..], &damaged),
    ] {
        assert!(r.install(&b, chunks, last, &[], &bar).is_err());
        assert!(r.bytes() == original_view);
        assert!(!r.can_submit());
    }
    assert_eq!(r.mode(), Mode::ReadOnly);
    assert!(r.submit_command(&mut c, edit(&observer, n)).is_err());
    r.refresh(&mut c).unwrap();
    compare(&r, &mut c);
    drop(observer);
    let mut cmd = edit(&c, n);
    cmd["args"]["muted"] = json!(n % 2 == 0);
    // Drop the authenticated answer at the harness boundary.
    assert_eq!(r.submit_command(&mut c, cmd).unwrap()["changed"], true);
    n += 1;
    let stale = receive(&mut c);
    let mut generation = c.hello.connection_generation;
    drop(c);
    for i in 1..=100 {
        r.reconnect(Generation(2));
        assert!(!r.can_submit());
        assert!(r.apply(stale.clone()).is_err());
        let mut peer = connect(&owner);
        assert!(peer.hello.connection_generation.0 > generation.0);
        generation = peer.hello.connection_generation;
        r.refresh(&mut peer).unwrap();
        if i == 1 {
            assert!(!r.can_submit());
            assert_eq!(
                r.resolve_pending(&mut peer).unwrap()["newRevision"],
                json!(Revision(n))
            );
        }
        compare(&r, &mut peer);
        beat(&mut peer, n, n);
        if (60..80).contains(&i) {
            toggle(&mut peer, n);
            n += 1;
            drop(receive(&mut peer));
            r.heartbeat(&peer.request(json!({"type":"session.heartbeat"})).unwrap());
            assert!(!r.can_submit());
        }
    }
    let mut last = connect(&owner);
    r.refresh(&mut last).unwrap();
    last.request(request("session.reset")).unwrap();
    let reset = receive(&mut last);
    assert_eq!(reset.event_kind, "session.reset");
    assert!(r.apply(reset).is_err());
    assert!(!r.can_submit());
    r.refresh(&mut last).unwrap();
    last.request(request("project.close")).unwrap();
    assert!(r.apply(receive(&mut last)).is_err());
    assert!(!r.can_submit());
    last.request(open(&path)).unwrap();
    r.refresh(&mut last).unwrap();
    assert!(r.apply(stale).is_err());
    r.refresh(&mut last).unwrap();
    beat(&mut last, 0, 0);
    assert_eq!(fingerprint(), original);
    eprintln!("A02 100/100 reconnect bootstrap, 20 dropped tails, C08 one status lookup");
}
fn r_id(c: &Client) -> Uuid {
    c.hello.session_id.clone().unwrap()
}

fn push_data(c: &mut Client) -> Value {
    loop {
        let v = c.push().unwrap();
        if v["type"] != "session.heartbeat" {
            return v;
        }
    }
}

pub fn window(connect: impl Fn(&Access) -> Client, owner: Access) {
    let dir = Fixture::new();
    let path = dir.0.join("window.json");
    let mut doc = document();
    doc["tracks"][0]["mute"] = json!(false);
    // Larger than the socket buffer. The barrier cannot pass the unread chunk.
    doc["markers"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id":"large","frame":12,"label":"x".repeat(180_000)}));
    fs::write(&path, canonical(&doc).unwrap()).unwrap();
    let mut writer = connect(&owner);
    writer.request(open(&path)).unwrap();
    let mut reader = connect(
        &writer
            .grant(
                Access::fresh_id(),
                Role::Observer,
                &[Scope::ProjectRead],
                Duration::from_secs(120),
            )
            .unwrap(),
    );
    toggle(&mut writer, 0);
    reader.request(request("session.bootstrap")).unwrap();
    let start = push_data(&mut reader);
    assert_eq!(start["type"], "bootstrap.begin");
    assert_eq!(start["sequence"], "1");
    for n in 1..=100 {
        toggle(&mut writer, n);
    }
    let mut chunks = vec![];
    let mut events = vec![];
    let mut end = None;
    let bar = loop {
        let v = push_data(&mut reader);
        match v["type"].as_str().unwrap() {
            "bootstrap.chunk" => chunks.push(serde_json::from_value(v).unwrap()),
            "bootstrap.end" => end = Some(serde_json::from_value(v).unwrap()),
            "state.event" => events.push(serde_json::from_value(v).unwrap()),
            "bootstrap.barrier" => break v,
            _ => panic!("unexpected push in barrier"),
        }
    };
    assert_eq!(events.len(), 100);
    assert!(events.iter().all(|e: &StateEvent| e.delta.is_some()));
    let mut r = Replica::new(r_id(&reader), Generation(2));
    let end = end.unwrap();
    assert!(
        r.install(&start, &chunks, &end, &events[1..], &bar)
            .is_err()
    );
    let mut oversized = start.clone();
    oversized["totalBytes"] = json!(Unsigned(BOOTSTRAP_BYTES as u64 + 1));
    assert!(r.install(&oversized, &chunks, &end, &events, &bar).is_err());
    let mut wrong_generation = start.clone();
    wrong_generation["sessionGeneration"] = json!("1");
    assert!(
        r.install(&wrong_generation, &chunks, &end, &events, &bar)
            .is_err()
    );
    let too_many = vec![events[0].clone(); RECOVERY_QUEUE.0 + 1];
    assert_eq!(
        r.install(&start, &chunks, &end, &too_many, &bar),
        Err(ErrorCode::Busy)
    );
    let mut heavy = events[0].clone();
    heavy.delta.as_mut().unwrap()["affected"] = json!({"trackIds":["x".repeat(150_000)]});
    assert_eq!(
        r.install(&start, &chunks, &end, &vec![heavy; 60], &bar),
        Err(ErrorCode::Busy)
    );
    let mut reordered = chunks.clone();
    reordered[0].index = 1;
    assert!(r.install(&start, &reordered, &end, &events, &bar).is_err());
    let mut reversed = events.clone();
    reversed.swap(0, 1);
    assert!(r.install(&start, &chunks, &end, &reversed, &bar).is_err());
    assert!(r.bytes().is_empty());
    r.install(&start, &chunks, &end, &events, &bar).unwrap();
    compare(&r, &mut reader);
    eprintln!("C05 1 preceding commit, 100/100 live events before barrier");
}

pub fn slow(connect: impl Fn(&Access) -> Client, owner: Access) {
    let dir = Fixture::new();
    let path = dir.0.join("slow.json");
    fs::write(&path, canonical(&document()).unwrap()).unwrap();
    let mut c = connect(&owner);
    c.request(open(&path)).unwrap();
    let mut slow = connect(
        &c.grant(
            Access::fresh_id(),
            Role::Observer,
            &[Scope::ProjectRead],
            Duration::from_secs(120),
        )
        .unwrap(),
    );
    let mut r = Replica::new(r_id(&slow), Generation(2));

    r.refresh(&mut slow).unwrap();
    snapshot(&mut c);
    let mut delivered = 0;
    for n in 0..1200 {
        toggle(&mut c, n);
        assert_eq!(receive(&mut c).sequence, Sequence(n + 1));
        if n % 300 == 299 {
            assert!(r.apply(receive(&mut slow)).unwrap());
            delivered += 1;
        }
    }
    beat(&mut c, 1200, 1200);
    loop {
        let e = receive(&mut slow);
        if e.requires_bootstrap {
            assert!(e.delta.is_none());
            assert!(r.apply(e).is_err());
            break;
        }
        assert!(r.apply(e).unwrap());
        delivered += 1;
        assert!(delivered < 1200);
    }
    assert!(!r.can_submit());
    r.refresh(&mut slow).unwrap();
    compare(&r, &mut slow);
    eprintln!(
        "C07 stopped subscriber invalidated after {delivered} deliveries, fast peer 1200/1200"
    );
}
