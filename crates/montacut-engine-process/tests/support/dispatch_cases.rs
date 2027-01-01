use super::cases::{Fixture, document, open, request, snapshot};
use super::{Access, Client};
use ErrorCode::*;
use montacut_protocol::*;
use serde_json::{Value, json};
use std::{
    fs,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

pub fn id() -> UuidV7 {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis() as u64;
    let mut bytes = [0; 10];
    // SAFETY: all ten bytes are writable.
    unsafe { libc::arc4random_buf(bytes.as_mut_ptr().cast(), bytes.len()) }
    UuidV7::from_parts(now, bytes).unwrap()
}
pub fn edit(c: &Client, base: u64) -> Value {
    json!({"type":"command.execute","protocolVersion":PROTOCOL_VERSION,"requestId":id(),"commandId":id(),
    "clientId":c.access().client_id,"sessionId":c.hello.session_id,"sessionGeneration":c.hello.session_generation,
    "baseRevision":Revision(base),"source":"ui","kind":"track.mute","args":{"trackId":"t","muted":true}})
}
pub fn submit(c: &mut Client, v: &Value) -> Value {
    let mut msg = v.clone();
    msg["requestId"] = json!(id());
    let result = c.request(msg.clone()).unwrap();
    let bytes = canonical(&result).unwrap();
    assert!(!c.access().contains_secret(&bytes));
    assert_eq!(result["requestId"], msg["requestId"]);
    assert_eq!(result["commandId"], v["commandId"]);
    let typed: CommandResult = serde_json::from_value(result.clone()).unwrap();
    typed.validate().unwrap();
    result
}
pub fn check_error(v: &Value, code: ErrorCode) {
    let e: StructuredError = serde_json::from_value(v["error"].clone()).unwrap();
    assert_eq!(e.code, code);
    assert_eq!((e.retryable, e.recovery), code.defaults());
    if code == PermissionDenied {
        assert!(e.details.unwrap().required_scope.is_some())
    }
    assert!(!v.to_string().contains("hidden-value"));
}
pub fn query(c: &mut Client, cmd: &Value) -> Value {
    c.request_raw(
        json!({"type":"command.status","requestId":id(),"commandId":cmd["commandId"],
    "sessionId":cmd["sessionId"],"sessionGeneration":cmd["sessionGeneration"]}),
    )
    .unwrap()
}
// A periodic heartbeat can precede a queued event and report later commits.
pub fn next_event(c: &mut Client, kind: &str, sequence: u64, previous: u64) -> Value {
    let old_revision = match kind {
        "session.reset" | "session.closing" => Some(previous),
        "project.changed" => None,
        _ => unreachable!(),
    };
    wait_event(c, kind, sequence, previous, old_revision)
}

fn wait_event(
    c: &mut Client,
    kind: &str,
    sequence: u64,
    previous: u64,
    old_revision: Option<u64>,
) -> Value {
    let generation = c.access().identity.session_generation.0;
    loop {
        let msg = c.push().unwrap();
        if msg["type"] == "job.progress" {
            continue;
        }
        if msg["type"] != "session.heartbeat" {
            assert_eq!(msg["eventKind"], kind);
            assert_eq!(msg["sequence"], json!(Sequence(sequence)));
            return msg;
        }
        let rev: Revision = serde_json::from_value(msg["revision"].clone()).unwrap();
        let seq: Sequence = serde_json::from_value(msg["latestSequence"].clone()).unwrap();
        assert_eq!(rev.0, seq.0);
        let current = msg["sessionGeneration"] == json!(Generation(generation));
        if current {
            assert!(
                match kind {
                    "project.changed" => rev.0 >= previous,
                    "session.reset" | "session.closing" => rev.0 == 0,
                    _ => unreachable!(),
                },
                "{msg}"
            );
        } else {
            // A beat buffered before reset/close still describes the old generation.
            assert_eq!(msg["sessionGeneration"], json!(Generation(generation - 1)));
            assert_eq!(Some(rev.0), old_revision, "{msg}");
        }
    }
}
pub fn beat(c: &mut Client, rev: u64, seq: u64) {
    let b = c.request(json!({"type":"session.heartbeat"})).unwrap();
    assert_eq!(b["revision"], json!(Revision(rev)));
    assert_eq!(b["latestSequence"], json!(Sequence(seq)));
}
pub fn exercise_commands(connect: impl Fn(&Access) -> Client, owner: Access) {
    let dir = Fixture::new();
    let path = dir.0.join("private-document.json");
    let mut data = document();
    data["tracks"] =
        json!([{"id":"t","mute":false,"solo":false,"output":true},{"id":"frozen","locked":true}]);
    data["media"][0]["generation"] = json!(7);
    fs::write(&path, canonical(&data).unwrap()).unwrap();
    let fingerprint = || {
        (
            sha256(&fs::read(&path).unwrap()),
            fs::metadata(&path).unwrap().modified().unwrap(),
        )
    };
    let before = fingerprint();
    let mut c = connect(&owner);
    let malformed = c
        .request_raw(json!({"type":"command.execute","commandId":"hidden-value"}))
        .unwrap();
    check_error(&malformed, InvalidArgument);
    assert!(malformed["commandId"].is_null());
    let unopened = edit(&c, 0);
    check_error(&submit(&mut c, &unopened), SessionNotOpen);
    let mut opening = open(&path);
    opening["commandId"] = json!(id());
    let opened = c.request(opening.clone()).unwrap();
    assert_eq!(opened["sessionGeneration"], "2");
    let mut same = unopened.clone();
    same["sessionGeneration"] = opened["sessionGeneration"].clone();
    check_error(&query(&mut c, &same), CommandResultUnknown);
    let mut busy = open(&path);
    busy["commandId"] = json!("wrong");
    check_error(&c.request_raw(busy).unwrap(), InvalidArgument);
    assert!(!opened.to_string().contains(path.to_str().unwrap()));
    assert_eq!(c.request(opening.clone()).unwrap()["replayed"], true);
    let mut locked = open(&path);
    locked["path"] = json!(dir.0.join("other"));
    fs::write(dir.0.join("other"), canonical(&document()).unwrap()).unwrap();
    locked["commandId"] = json!(id());
    let refused = c.request_raw(locked.clone()).unwrap();
    check_error(&refused, Busy);
    assert!(refused["error"]["retryAfterMs"].is_number());
    assert_eq!(c.request_raw(locked.clone()).unwrap()["replayed"], true);
    let mut other = opening.clone();
    other["path"] = json!(dir.0.join("missing"));
    let reused = c.request_raw(other.clone()).unwrap();
    check_error(&reused, CommandIdReused);
    other["commandId"] = json!(id());
    let first = c.request_raw(other.clone()).unwrap();
    check_error(&first, EntityNotFound);
    assert!(!first.to_string().contains(dir.0.to_str().unwrap()));
    fs::write(dir.0.join("missing"), canonical(&document()).unwrap()).unwrap();
    let again = c.request_raw(other).unwrap();
    check_error(&again, EntityNotFound);
    assert_ne!(again["error"]["traceId"], first["error"]["traceId"]);
    drop(c);
    let mut c = connect(&owner);
    assert_eq!(c.request(opening.clone()).unwrap()["replayed"], true);
    let mut replica = super::Replica::new(owner.identity.session_id.clone(), Generation(2));
    replica.refresh(&mut c).unwrap();
    let grant = |c: &mut Client, role, scopes: &[Scope]| {
        c.grant(Access::fresh_id(), role, scopes, Duration::from_secs(30))
            .unwrap()
    };
    let mut tool = connect(&grant(
        &mut c,
        Role::ToolEditor,
        &[Scope::ProjectRead, Scope::ProjectEdit],
    ));
    let mut obs = connect(&grant(&mut c, Role::Observer, &[Scope::ProjectRead]));
    let mut restricted = connect(&grant(&mut c, Role::ToolEditor, &[Scope::ProjectEdit]));
    let mut own = edit(&restricted, 0);
    own["source"] = json!("tool");
    check_error(&query(&mut restricted, &own), PermissionDenied);
    for k in [
        "history.redo",
        "project.save",
        "project.close",
        "analysis.sound_alignment",
        "render.start",
        "job.cancel",
    ] {
        own["kind"] = json!(k);
        check_error(&submit(&mut restricted, &own), PermissionDenied);
    }
    drop(restricted);
    let mut observer_replica =
        super::Replica::new(owner.identity.session_id.clone(), Generation(2));
    observer_replica.refresh(&mut obs).unwrap();
    let cmd = edit(&c, 0);
    let mut unknown = cmd.clone();
    unknown["commandId"] = json!(id());
    let unknown_result = query(&mut c, &unknown);
    check_error(&unknown_result, CommandResultUnknown);
    assert_eq!(unknown_result["type"], "error");
    assert_eq!(unknown_result["commandId"], unknown["commandId"]);
    assert!(serde_json::from_value::<UuidV7>(unknown_result["requestId"].clone()).is_ok());
    for i in 0..100 {
        let result = submit(&mut c, &cmd);
        assert_eq!(result["changed"], true);
        assert_eq!(result["newRevision"], "1");
        assert_eq!(result["sequence"], "1");
        assert_eq!(result["replayed"], i != 0);
    }
    beat(&mut c, 1, 1);
    for (sub, replica) in [(&mut c, &mut replica), (&mut obs, &mut observer_replica)] {
        let event = next_event(sub, "project.changed", 1, 0);
        assert_eq!(event["eventKind"], "project.changed");
        assert_eq!(event["fromRevision"], "0");
        assert_eq!(event["toRevision"], "1");
        assert_eq!(event["commandId"], cmd["commandId"]);
        assert_eq!(event["originClientId"], cmd["clientId"]);
        assert_eq!(event["delta"]["affected"]["trackIds"], json!(["t"]));
        assert_eq!(event["requiresBootstrap"], false);
        assert!(
            replica
                .apply(serde_json::from_value(event).unwrap())
                .unwrap()
        );
        assert!(replica.can_submit());
    }
    let (begin, parts, _, _) = snapshot(&mut c);
    assert_eq!(begin["revision"], "1");
    let rows: Vec<_> = parts.iter().flat_map(|p| p.data.iter()).collect();
    assert_eq!(rows[2]["revision"], "1");
    assert_eq!(
        rows.iter()
            .find(|r| r.get("id") == Some(&json!("t")))
            .unwrap()["mute"],
        true
    );
    assert_eq!(
        rows.iter()
            .find(|r| r.get("kind") == Some(&json!("capabilities")))
            .unwrap()["enabled"],
        json!([
            "session.bootstrap.v1",
            "project.save.v1",
            "session.events.v1",
            "command.execute.v1",
            "command.dedup.v1",
            "command.batch.v1",
            "history.undo_redo.v1",
            "preview.png.v1",
            "preview.shm_rgba8.v1",
            "schema.convert_copy.v1",
            "job.progress.v1",
            "job.cancel.v1",
            "analysis.sound_alignment.v1",
            "command.sound_alignment.v1"
        ])
    );
    assert_eq!(query(&mut c, &cmd)["replayed"], true);
    check_error(&query(&mut tool, &cmd), PermissionDenied);
    let mut collision = cmd.clone();
    collision["args"]["muted"] = json!(false);
    check_error(&submit(&mut c, &collision), CommandIdReused);
    assert_eq!(submit(&mut c, &cmd)["newRevision"], "1");
    let mut second = cmd.clone();
    second["source"] = json!("tool");
    second["clientId"] = json!(tool.access().client_id);
    check_error(&submit(&mut tool, &second), PermissionDenied);
    second["commandId"] = json!(id());
    second["kind"] = json!("track.solo");
    second["args"] = json!({"trackId":"t","solo":true});
    let conflict = submit(&mut tool, &second);
    check_error(&conflict, RevisionConflict);
    assert_eq!(conflict["error"]["currentRevision"], "1");
    assert_eq!(conflict["baseRevision"], "0");
    let mut retry = second.clone();
    retry["commandId"] = json!(id());
    retry["baseRevision"] = json!("1");
    assert_eq!(submit(&mut tool, &retry)["newRevision"], "2");
    let replay = submit(&mut tool, &second);
    check_error(&replay, RevisionConflict);
    assert_eq!(replay["replayed"], true);
    assert_eq!(replay["currentRevision"], "2");
    assert_eq!(replay["error"]["currentRevision"], "1");
    assert_ne!(replay["error"]["traceId"], conflict["error"]["traceId"]);
    let mut noop = edit(&c, 2);
    assert_eq!(submit(&mut c, &noop)["changed"], false);
    assert_eq!(submit(&mut c, &noop)["replayed"], true);
    beat(&mut c, 2, 2);
    for (kind, args, code) in [
        (
            "track.mute",
            json!({"trackId":"frozen","muted":true}),
            CommandRejected,
        ),
        (
            "track.mute",
            json!({"trackId":"missing","muted":true}),
            EntityNotFound,
        ),
        ("track.mute", json!({"muted":true}), InvalidArgument),
        (
            "track.mute",
            json!({"trackId":9,"muted":true}),
            InvalidArgument,
        ),
        (
            "track.mute",
            json!({"trackId":"t","muted":1}),
            InvalidArgument,
        ),
        (
            "track.mute",
            json!({"trackId":"t","muted":false,"hidden-value":1}),
            InvalidArgument,
        ),
        ("track.add", json!({}), InvalidArgument),
        ("command.batch", json!({}), InvalidArgument),
        ("history.undo", json!({"extra":true}), InvalidArgument),
        ("project.open", json!({}), CapabilityUnavailable),
        ("analysis.sound_alignment", json!({}), InvalidArgument),
        ("render.start", json!({}), InvalidArgument),
        ("proxy.start", json!({}), CapabilityUnavailable),
        ("job.cancel", json!({}), InvalidArgument),
    ] {
        let mut bad = edit(&c, 2);
        bad["kind"] = json!(kind);
        bad["args"] = args;
        let r = submit(&mut c, &bad);
        check_error(&r, code);
        if code == InvalidArgument {
            assert!(r["error"]["fieldPath"].is_string())
        }
        assert_eq!(submit(&mut c, &bad)["replayed"], true);
    }
    for kind in [
        "project.get",
        "session.bootstrap",
        "command.status",
        "frame.request",
        "auth.renew",
        "track.unknown",
    ] {
        let mut wrong = edit(&c, 2);
        wrong["kind"] = json!(kind);
        check_error(&submit(&mut c, &wrong), InvalidArgument);
        check_error(&query(&mut c, &wrong), CommandResultUnknown);
    }
    noop["commandId"] = json!(id());
    noop["expectedMediaGeneration"] = json!("6");
    check_error(&submit(&mut c, &noop), RevisionConflict);
    assert_eq!(submit(&mut c, &noop)["replayed"], true);
    let mut fresh = edit(&c, 2);
    fresh["args"]["muted"] = json!(false);
    fresh["expectedMediaGeneration"] = json!("7");
    for (field, bad, code) in [
        ("clientId", json!(Access::fresh_id()), PermissionDenied),
        ("source", json!("tool"), PermissionDenied),
        ("protocolVersion", json!("1.1"), ProtocolIncompatible),
        ("baseRevision", Value::Null, InvalidArgument),
        ("sessionGeneration", json!("1"), SessionGenerationMismatch),
    ] {
        let mut forged = fresh.clone();
        forged[field] = bad;
        check_error(&submit(&mut c, &forged), code);
        check_error(&query(&mut c, &fresh), CommandResultUnknown);
    }
    let mut old = fresh.clone();
    old["sessionId"] = json!(Access::fresh_id());
    check_error(&submit(&mut c, &old), SessionGone);
    check_error(&query(&mut c, &old), SessionGone);
    let mut denied = fresh.clone();
    denied["clientId"] = json!(obs.access().client_id);
    check_error(&submit(&mut obs, &denied), PermissionDenied);
    let mut future = fresh.clone();
    future["commandId"] = json!(UuidV7::from_parts(id().unix_ms() + 360000, [1; 10]).unwrap());
    check_error(&submit(&mut c, &future), InvalidArgument);
    check_error(&query(&mut c, &future), CommandResultUnknown);
    // Submit 32 requests with independent request IDs.
    let mut commits = 0;
    for n in 0..32 {
        let r = submit(&mut c, &fresh);
        if r["replayed"] == false {
            commits += 1
        }
        assert_eq!(r["newRevision"], "3");
        assert_eq!(r["replayed"], n != 0);
    }
    assert_eq!(commits, 1);
    beat(&mut c, 3, 3);
    drop(c);
    let mut pending = retry.clone();
    pending["commandId"] = json!(id());
    pending["baseRevision"] = json!("3");
    pending["kind"] = json!("track.export_enabled");
    pending["args"] = json!({"trackId":"t","enabled":false});
    for _ in 0..100 {
        if tool.request(json!({"type":"session.heartbeat"})).unwrap()["changesBlocked"] == true {
            break;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    check_error(&submit(&mut tool, &pending), PermissionDenied);
    check_error(&submit(&mut tool, &retry), PermissionDenied);
    let mut c = connect(&owner);
    assert_eq!(submit(&mut c, &fresh)["replayed"], true);
    assert_eq!(submit(&mut tool, &pending)["newRevision"], "4");
    let mut auxiliary = pending.clone();
    auxiliary["commandId"] = json!(id());
    auxiliary["baseRevision"] = json!("4");
    auxiliary["source"] = json!("ui");
    check_error(&submit(&mut tool, &auxiliary), PermissionDenied);
    auxiliary["source"] = json!("tool");
    assert_eq!(submit(&mut tool, &auxiliary)["changed"], false);
    beat(&mut c, 4, 4);
    let saved = query(&mut c, &cmd);
    assert_eq!(saved["newRevision"], "1");
    assert_eq!(saved["currentRevision"], "4");
    let (snap, parts, _, _) = snapshot(&mut c);
    assert_eq!(snap["revision"], "4");
    let track = parts
        .iter()
        .flat_map(|p| p.data.iter())
        .find(|r| r.get("id") == Some(&json!("t")))
        .unwrap();
    assert_eq!(
        (
            track["mute"].as_bool(),
            track["solo"].as_bool(),
            track["output"].as_bool()
        ),
        (Some(false), Some(true), Some(false))
    );
    let reset = c.request(request("session.reset")).unwrap();
    let reset_event = next_event(&mut c, "session.reset", 0, 4);
    assert_eq!(reset_event["eventKind"], "session.reset");
    assert_eq!(reset_event["fromRevision"], "0");
    assert_eq!(reset_event["toRevision"], "0");
    assert_eq!(reset["revision"], "0");
    check_error(&submit(&mut c, &cmd), SessionGenerationMismatch);
    check_error(&query(&mut c, &cmd), SessionGenerationMismatch);
    let mut new = cmd.clone();
    new["sessionGeneration"] = reset["sessionGeneration"].clone();
    check_error(&query(&mut c, &new), CommandResultUnknown);
    assert_eq!(submit(&mut c, &new)["replayed"], false);
    // The last pre-reset heartbeat can arrive even after the reset event.
    wait_event(&mut c, "project.changed", 1, 0, Some(4));
    check_error(
        &c.request_raw(opening.clone()).unwrap(),
        CommandResultExpired,
    );
    snapshot(&mut c);
    let closed = c.request(request("project.close")).unwrap();
    let closing = next_event(&mut c, "session.closing", 2, 1);
    assert_eq!(closing["eventKind"], "session.closing");
    assert_eq!(closing["fromRevision"], "1");
    assert_eq!(closing["toRevision"], "1");
    assert_eq!(closed["revision"], "0");
    check_error(&c.request_raw(opening).unwrap(), CommandResultExpired);
    check_error(&c.request_raw(locked).unwrap(), Busy);
    assert_eq!(fingerprint(), before);
    c.request(open(&path)).unwrap();
    let (_, parts, _, _) = snapshot(&mut c);
    let row = parts
        .iter()
        .flat_map(|p| p.data.iter())
        .find(|r| r.get("id") == Some(&json!("t")))
        .unwrap();
    assert_eq!(row["mute"], false);
    assert_eq!(row["solo"], false);
    assert_eq!(row["output"], true);
    assert_eq!(fingerprint(), before);
    eprintln!(
        "B01 submissions=100 changes=1 replays=99 sequence=1 B04 submissions=32 changes=1 replays=31 B05 commits=1 conflicts=1"
    );
}
