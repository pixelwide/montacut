use super::{Access, Client, Error, Mode, Replica};
use montacut_protocol::*;
use serde_json::{Value, json};
use std::{fs, os::unix::fs::symlink, path::PathBuf, time::Duration};
#[path = "edit_probe.rs"]
pub mod edit_probe;
pub struct Fixture(pub PathBuf);
impl Fixture {
    pub fn new() -> Self {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../tmp")
            .canonicalize()
            .unwrap()
            .join(format!("m{:08x}", unsafe { libc::arc4random() }));
        fs::create_dir(&dir).unwrap();
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).unwrap();
        Self(dir)
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap()
    }
}
pub fn document() -> Value {
    json!({"schemaVersion":"0.2.1","projectId":"p","name":"sample","extra":{"private":"hidden-value"},
 "timeline":{"frameRateNum":30,"frameRateDen":1,"durationFrames":120,"width":1920,"height":1080,"audioSampleRate":48000},
 "tracks":[{"id":"t"}],"media":[{"id":"m","path":"hidden-value"}],"clips":[{"id":"c","trackId":"t","mediaId":"m"}],
 "effects":[{"id":"e","clipId":"c","enabled":true}],"subtitles":[{"id":"s","text":"문장"}],"markers":[{"id":"a","frame":10}],
 "history":{"canUndo":false,"canRedo":false},"playback":{"position":0,"playing":false}})
}
pub fn request(op: &str) -> Value {
    json!({"type":op,"requestId":UuidV7::from_parts(1790000000000,[1;10]).unwrap()})
}
pub fn open(path: &std::path::Path) -> Value {
    let mut v = request("project.open");
    v["path"] = json!(path);
    v
}
pub fn snapshot(c: &mut Client) -> (Value, Vec<BootstrapChunk>, BootstrapEnd, Value) {
    let mut req = request("session.bootstrap");
    let rid = req["requestId"].clone();
    let reply = c.request(req.take()).unwrap();
    assert_eq!(reply["requestId"], rid);
    let mut chunks = vec![];
    let mut begin = Value::Null;
    let mut end = None;
    loop {
        let m = c.push().unwrap();
        match m["type"].as_str().unwrap() {
            "bootstrap.begin" => {
                assert_eq!(m["requestId"], rid);
                begin = m
            }
            "bootstrap.chunk" => {
                assert!(canonical(&m).unwrap().len() + 128 <= MIB);
                chunks.push(serde_json::from_value(m).unwrap())
            }
            "bootstrap.end" => end = Some(serde_json::from_value(m).unwrap()),
            "bootstrap.barrier" => return (begin, chunks, end.unwrap(), m),
            "session.heartbeat" | "job.progress" => continue,
            _ => panic!("unexpected push"),
        }
    }
}
pub fn exercise(
    connect: impl Fn(&Access) -> Client,
    rejected: impl Fn(&Access) -> bool,
    owner: Access,
) {
    let base = Fixture::new();
    let path = base.0.join("sample.json");
    let mut c = connect(&owner);
    let relative = std::path::Path::new("relative.json");
    assert_eq!(
        c.request(open(relative)).err(),
        Some(Error::Remote(ErrorCode::InvalidArgument))
    );
    let missing = base.0.join("missing");
    assert_eq!(
        c.request(open(&missing)).err(),
        Some(Error::Remote(ErrorCode::EntityNotFound))
    );
    let invalid = base.0.join("invalid");
    fs::write(&invalid, b"{}").unwrap();
    assert_eq!(
        c.request(open(&invalid)).err(),
        Some(Error::Remote(ErrorCode::InvalidArgument))
    );
    assert_eq!(
        c.request(request("session.bootstrap")).err(),
        Some(Error::Remote(ErrorCode::SessionNotOpen))
    );
    let mut doc = document();
    let missing = base.0.join("missing.json");
    let failure = c.request(open(&missing)).err();
    assert_eq!(failure, Some(Error::Remote(ErrorCode::EntityNotFound)));
    assert!(!format!("{failure:?}").contains(missing.to_str().unwrap()));
    for (key, bad, code) in [
        ("schemaVersion", json!("0.1"), ErrorCode::SchemaUnsupported),
        (
            "tracks",
            json!([{"id":"t"},{"id":"t"}]),
            ErrorCode::InvalidArgument,
        ),
        (
            "clips",
            json!([{"id":"c","trackId":"z","mediaId":"m"}]),
            ErrorCode::InvalidArgument,
        ),
    ] {
        let mut v = doc.clone();
        v[key] = bad;
        let bytes = canonical(&v).unwrap();
        fs::write(&path, &bytes).unwrap();
        let before = fs::metadata(&path).unwrap().modified().unwrap();
        assert_eq!(c.request(open(&path)).err(), Some(Error::Remote(code)));
        assert_eq!(fs::read(&path).unwrap(), bytes);
        assert_eq!(before, fs::metadata(&path).unwrap().modified().unwrap());
    }
    fs::write(&path, canonical(&doc).unwrap()).unwrap();
    let before = fs::metadata(&path).unwrap().modified().unwrap();
    let hash = sha256(&fs::read(&path).unwrap());
    let opened = c.request(open(&path)).unwrap();
    assert_eq!(opened["sessionGeneration"], "2");
    assert!(!opened.to_string().contains(path.to_str().unwrap()));
    let alias = base.0.join("alias");
    symlink(&path, &alias).unwrap();
    assert_eq!(c.request(open(&alias)).unwrap()["sessionGeneration"], "2");
    assert_eq!(
        c.request(open(&invalid)).err(),
        Some(Error::Remote(ErrorCode::Busy))
    );
    let mut replica = Replica::new(c.hello.session_id.clone().unwrap(), Generation(2));
    let (b, ch, e, bar) = snapshot(&mut c);
    replica.install(&b, &ch, &e, &[], &bar).unwrap();
    assert!(!String::from_utf8_lossy(replica.bytes()).contains("hidden-value"));
    let original = replica.bytes().to_vec();
    assert!(!owner.contains_secret(&original));
    assert!(!String::from_utf8_lossy(&original).contains(path.to_str().unwrap()));
    let mut bad_refs = ch.clone();
    let clip = bad_refs[0]
        .data
        .iter_mut()
        .find(|r| r["kind"] == "clips")
        .unwrap();
    clip["refs"][0]["id"] = json!("absent");
    let bytes = canonical(&bad_refs[0].data).unwrap();
    let mut bad_end = e.clone();
    bad_end.digest = sha256(&bytes);
    bad_end.total_bytes = Unsigned(bytes.len() as u64);
    let mut bad_start = b.clone();
    bad_start["totalBytes"] = json!(bad_end.total_bytes);
    assert!(
        replica
            .install(&bad_start, &bad_refs, &bad_end, &[], &bar)
            .is_err()
    );
    assert_eq!(replica.bytes(), original);
    replica.install(&b, &ch, &e, &[], &bar).unwrap();
    let mut missing = bar.clone();
    missing["sequence"] = json!("1");
    assert!(replica.install(&b, &ch, &e, &[], &missing).is_err());
    assert_eq!(replica.bytes(), original);
    let mut replay:StateEvent=serde_json::from_value(json!({"type":"state.event","sessionId":b["sessionId"],"sessionGeneration":"2","sequence":"1","eventKind":"project.saved","fromRevision":"0","toRevision":"0","commandId":null,"originClientId":null,"delta":null,"invalidations":[],"requiresBootstrap":false,"emittedAtNs":"1"})).unwrap();
    // This simulated sequence belongs to a separate stream. Its applied
    // watermark must never be rolled back by a live snapshot at sequence 0.
    let mut simulated = Replica::new(c.hello.session_id.clone().unwrap(), Generation(2));
    simulated
        .install(&b, &ch, &e, &[replay.clone()], &missing)
        .unwrap();
    assert_eq!(simulated.apply(replay.clone()), Ok(false));
    replay.sequence = Sequence(3);
    assert!(simulated.apply(replay).is_err());
    assert!(simulated.install(&b, &ch, &e, &[], &bar).is_err());
    replica.install(&b, &ch, &e, &[], &bar).unwrap();
    let mut damaged = e.clone();
    damaged.digest = "0".repeat(64);
    for _ in 0..3 {
        assert!(replica.install(&b, &ch, &damaged, &[], &bar).is_err());
        assert_eq!(replica.bytes(), original)
    }
    assert_eq!(replica.mode(), Mode::ReadOnly);
    replica.install(&b, &ch, &e, &[], &bar).unwrap();
    assert!(replica.can_submit());
    let mut beat = c.request(json!({"type":"session.heartbeat"})).unwrap();
    beat["latestSequence"] = json!("1");
    replica.heartbeat(&beat);
    assert!(!replica.can_submit());
    replica.refresh(&mut c).unwrap();
    assert!(replica.can_submit());
    let grant = c
        .grant(
            Access::fresh_id(),
            Role::Observer,
            &[Scope::ProjectRead],
            Duration::from_secs(30),
        )
        .unwrap();
    let mut o = connect(&grant);
    assert_eq!(
        o.request(open(&path)).err(),
        Some(Error::Remote(ErrorCode::PermissionDenied))
    );
    let (_, _, _, _) = snapshot(&mut o);
    edit_probe::expect_denial(&mut o, ErrorCode::PermissionDenied);
    for op in [
        "project.close",
        "session.reset",
        "project.save",
        "command.batch",
    ] {
        assert_eq!(
            o.request(request(op)).err(),
            Some(Error::Remote(ErrorCode::PermissionDenied))
        )
    }
    assert_eq!(o.request(json!({"type":"ping"})).unwrap()["type"], "pong");
    assert_eq!(
        c.request(json!({"type":"project.save"})).err(),
        Some(Error::Remote(ErrorCode::CapabilityUnavailable))
    );
    let outstanding = c
        .grant(
            Access::fresh_id(),
            Role::Observer,
            &[Scope::ProjectRead],
            Duration::from_secs(30),
        )
        .unwrap();
    c.request(request("session.reset")).unwrap();
    assert_eq!(c.push().unwrap()["eventKind"], "session.reset");
    let final_event = o.push().unwrap();
    assert_eq!(final_event["eventKind"], "session.reset");
    assert!(o.request(json!({"type":"ping"})).is_err());
    assert!(rejected(&outstanding));
    assert!(rejected(&o.access()));
    replica.reconnect(Generation(3));
    assert!(replica.install(&b, &ch, &e, &[], &bar).is_err());
    let (b, ch, e, bar) = snapshot(&mut c);
    replica.install(&b, &ch, &e, &[], &bar).unwrap();
    let stale: StateEvent = serde_json::from_value(final_event).unwrap();
    assert!(replica.apply(stale).is_err());
    assert!(!replica.can_submit());
    c.request(request("project.close")).unwrap();
    assert_eq!(c.push().unwrap()["eventKind"], "session.closing");
    assert_eq!(hash, sha256(&fs::read(&path).unwrap()));
    assert_eq!(before, fs::metadata(&path).unwrap().modified().unwrap());
    doc["clips"]=Value::Array((0..6000).map(|i|json!({"id":format!("c{i}"),"trackId":"t","mediaId":"m","name":"x".repeat(110)})).collect());
    doc["effects"] = json!([]);
    fs::write(&path, canonical(&doc).unwrap()).unwrap();
    c.request(open(&path)).unwrap();
    let (b, ch, e, bar) = snapshot(&mut c);
    assert!(ch.len() > 1);
    assert_eq!(
        ch.iter()
            .flat_map(|part| &part.data)
            .filter(|row| row["kind"] == "clips")
            .count(),
        6000
    );
    replica.reconnect(Generation(5));
    replica.install(&b, &ch, &e, &[], &bar).unwrap();
    assert_eq!(sha256(replica.bytes()), e.digest);
    assert!(replica.install(&b, &ch[1..], &e, &[], &bar).is_err());
    let mut corrupt = ch.clone();
    corrupt[0].data[0].insert("version".into(), json!("bad"));
    assert!(replica.install(&b, &corrupt, &e, &[], &bar).is_err());
    c.request(request("project.close")).unwrap();
}
