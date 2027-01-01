use super::{Access, Client, cases::*, dispatch_cases::*};
use ErrorCode::*;
use montacut_protocol::*;
use serde_json::{Value, json};
use std::{fs, time::Duration};
fn msg(c: &Client, n: u64, k: &str, args: Value) -> Value {
    let mut v = edit(c, n);
    v["kind"] = json!(k);
    v["args"] = args;
    if c.hello.role == Role::ToolEditor {
        v["source"] = json!("tool");
    }
    v
}
fn send(c: &mut Client, n: u64, k: &str, a: Value) -> Value {
    let v = msg(c, n, k, a);
    submit(c, &v)
}
fn change(c: &mut Client, n: &mut u64, k: &str, a: Value) -> Value {
    let mut replica = super::Replica::new(
        c.hello.session_id.clone().unwrap(),
        c.access().identity.session_generation,
    );
    replica.refresh(c).unwrap();
    let r = send(c, *n, k, a);
    assert_eq!(r["outcome"], "Committed", "{k} {:?}", r["error"]["code"]);
    *n += 1;
    let event = next_event(c, "project.changed", *n, *n - 1);
    assert!(
        replica
            .apply(serde_json::from_value(event).unwrap())
            .unwrap()
    );
    let (start, _, end, _) = snapshot(c);
    assert!(replica.matches_snapshot(&start, &end).unwrap(), "{k}");
    assert_eq!(r["newRevision"], json!(Revision(*n)));
    assert_eq!(r["sequence"], json!(Sequence(*n)));
    assert!(r["undoUnitId"].is_string());
    r
}
fn rows(c: &mut Client, n: u64) -> Vec<Value> {
    let (b, parts, _, _) = snapshot(c);
    assert_eq!(b["revision"], json!(Revision(n)));
    let rows: Vec<_> = parts
        .into_iter()
        .flat_map(|p| p.data)
        .map(Value::Object)
        .collect();
    assert_eq!(rows[2]["revision"], b["revision"]);
    rows
}
fn item<'a>(rows: &'a [Value], id: &str) -> &'a Value {
    rows.iter().find(|v| v["id"] == id).unwrap()
}
fn flags(c: &mut Client, n: u64, u: bool, r: bool, dirty: bool) {
    let data = rows(c, n);
    let h = data.iter().find(|x| x["kind"] == "history").unwrap();
    assert_eq!(
        data.iter().find(|x| x["kind"] == "project").unwrap()["dirty"],
        dirty
    );
    assert_eq!(h["canUndo"], u);
    assert_eq!(h["canRedo"], r);
}
fn approve(v: &Value) -> Value {
    json!({"reviewId":v["review"]["reviewId"],"planHash":v["review"]["planHash"]})
}
fn trim() -> Value {
    json!({"clipId":"c","edge":"end","deltaFrames":"-2"})
}
pub fn exercise(connect: impl Fn(&Access) -> Client, owner: Access) {
    let dir = Fixture::new();
    let path = dir.0.join("private-fixture");
    let mut doc = document();
    doc["tracks"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id":"locked","locked":true}));
    doc["clips"][0]["durationFrames"] = json!(4);
    doc["history"]["canUndo"] = json!(true);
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
    let initial = rows(&mut c, 0);
    let caps = initial
        .iter()
        .find(|r| r["kind"] == "capabilities")
        .unwrap();
    assert_eq!(caps["enabled"].as_array().unwrap().len(), 14);
    assert!(
        caps["enabled"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v == "project.save.v1")
    );
    let mut n = 0;
    flags(&mut c, n, false, false, false);
    let mut observer = connect(
        &c.grant(
            Access::fresh_id(),
            Role::Observer,
            &[Scope::ProjectRead],
            Duration::from_secs(30),
        )
        .unwrap(),
    );
    let _ = rows(&mut observer, n);
    let grant = |c: &mut Client, scopes: &[Scope]| {
        connect(
            &c.grant(
                Access::fresh_id(),
                Role::ToolEditor,
                scopes,
                Duration::from_secs(30),
            )
            .unwrap(),
        )
    };
    let mut tool = grant(
        &mut c,
        &[Scope::ProjectRead, Scope::ProjectEdit, Scope::HistoryWrite],
    );
    let mut limited = grant(&mut c, &[Scope::ProjectRead, Scope::ProjectEdit]);
    let private_media = json!({"mediaId":"private","name":"private.mp4","type":"video",
        "durationFrames":30,"sourcePath":"/private/media.mp4"});
    for (kind, args) in [
        ("media.add", private_media.clone()),
        (
            "command.batch",
            json!({"commands":[{"kind":"media.add","args":private_media}]}),
        ),
    ] {
        check_error(&send(&mut tool, n, kind, args), PermissionDenied);
    }
    let mut saver = grant(&mut c, &[Scope::ProjectRead, Scope::ProjectSave]);
    let existing = dir.0.join("save-as-existing.json");
    let absent = dir.0.join("save-as-absent.json");
    fs::write(&existing, b"must remain unchanged").unwrap();
    for target in [&existing, &absent] {
        check_error(
            &send(&mut saver, n, "project.save_as", json!({"path":target})),
            PermissionDenied,
        );
    }
    assert_eq!(fs::read(&existing).unwrap(), b"must remain unchanged");
    assert!(!absent.exists());
    assert_eq!(fingerprint(), original);
    flags(&mut c, n, false, false, false);

    for k in ["history.undo", "history.redo"] {
        check_error(&send(&mut c, n, k, json!({})), CommandRejected);
    }
    for (k, a, code) in [
        (
            "clip.move",
            json!({"clipId":"c","startFrame":5,"trackId":"locked"}),
            CommandRejected,
        ),
        ("clip.delete", json!({"clipId":"missing"}), EntityNotFound),
        (
            "clip.move",
            json!({"clipId":"c","startFrame":u64::MAX}),
            CommandRejected,
        ),
        ("track.add", json!({"trackId":"t"}), CommandRejected),
        (
            "clip.audio_mix",
            json!({"clipId":"c","gain":13}),
            InvalidArgument,
        ),
        (
            "clip.trim_edge",
            json!({"clipId":"c","edge":"end","deltaFrames":-1}),
            InvalidArgument,
        ),
        (
            "clip.move_many",
            json!({"moves":[{"clipId":"c","startFrame":2},{"clipId":"c","startFrame":3}]}),
            InvalidArgument,
        ),
        (
            "subtitle.update",
            json!({"subtitleId":"s","text":"/hidden-value"}),
            InvalidArgument,
        ),
        (
            "effect.add",
            json!({"effectId":"file:hidden-value","clipId":"c","type":"a"}),
            InvalidArgument,
        ),
        ("clip.roll", json!({}), CapabilityUnavailable),
    ] {
        let v = msg(&c, n, k, a);
        let r = submit(&mut c, &v);
        check_error(&r, code);
        assert!(!r.to_string().contains(path.to_str().unwrap()));
        assert!(!r.to_string().contains("hidden-value"));
        if code == InvalidArgument {
            assert!(r["error"]["fieldPath"].is_string());
        }
        assert_eq!(submit(&mut c, &v)["replayed"], true);
    }
    for bad in [
        json!([]),
        json!(vec![
            json!({"kind":"track.mute","args":{"trackId":"t","muted":false}});
            MAX_BATCH + 1
        ]),
    ] {
        check_error(
            &send(&mut c, n, "command.batch", json!({"commands":bad})),
            InvalidArgument,
        );
    }
    for (k, a, code) in [
        ("command.batch", json!({}), InvalidArgument),
        ("history.undo", json!({}), InvalidArgument),
        ("review.apply", json!({}), InvalidArgument),
        ("clip.overwrite", json!({}), CapabilityUnavailable),
        ("frame.request", json!({}), InvalidArgument),
    ] {
        let b = send(
            &mut c,
            n,
            "command.batch",
            json!({"commands":[{"kind":k,"args":a}]}),
        );
        check_error(&b, code);
        assert_eq!(b["error"]["failedIndex"], 0);
    }
    let commands: Vec<_> = (0..100)
        .map(|i| json!({"kind":"track.add","args":{"trackId":format!("x{i}")}}))
        .collect();
    let mut bad = commands.clone();
    bad[49] = json!({"kind":"track.mute","args":{"trackId":"absent","muted":true}});
    let fail = msg(&c, n, "command.batch", json!({"commands":bad}));
    let r = submit(&mut c, &fail);
    check_error(&r, EntityNotFound);
    assert_eq!(r["error"]["failedIndex"], 49);
    assert!(
        r["error"]["fieldPath"]
            .as_str()
            .unwrap()
            .starts_with("args.commands[49]")
    );
    assert_eq!(submit(&mut c, &fail)["replayed"], true);
    flags(&mut c, n, false, false, false);
    beat(&mut c, n, n);
    let mut locked = commands.clone();
    locked[49] = json!({"kind":"track.solo","args":{"trackId":"locked","solo":true}});
    check_error(
        &send(&mut c, n, "command.batch", json!({"commands":locked})),
        CommandRejected,
    );
    eprintln!("B08 two batches rejected at item 50");
    let b = msg(&c, n, "command.batch", json!({"commands":commands}));
    for i in 0..100 {
        let r = submit(&mut c, &b);
        assert_eq!(r["replayed"], i != 0);
        assert_eq!(r["newRevision"], "1");
        assert_eq!(r["createdIds"]["trackIds"].as_array().unwrap().len(), 100);
    }
    n += 1;
    beat(&mut c, n, n);
    next_event(&mut c, "project.changed", n, 0);
    let event = next_event(&mut observer, "project.changed", 1, 0);
    assert_eq!(event["sequence"], "1");
    assert_eq!(event["eventKind"], "project.changed");
    assert_eq!(event["delta"]["history"]["canUndo"], true);
    let count = |c: &mut Client, n| rows(c, n).iter().filter(|x| x["kind"] == "tracks").count();
    assert_eq!(count(&mut c, n), 102);
    check_error(
        &send(&mut limited, n, "history.undo", json!({})),
        PermissionDenied,
    );
    check_error(
        &send(&mut c, 0, "history.undo", json!({})),
        RevisionConflict,
    );
    let undo = msg(&tool, n, "history.undo", json!({}));
    assert_eq!(submit(&mut tool, &undo)["newRevision"], "2");
    n += 1;
    assert_eq!(
        next_event(&mut c, "project.changed", n, n - 1)["delta"]["history"]["canRedo"],
        true
    );
    assert_eq!(submit(&mut tool, &undo)["replayed"], true);
    assert_eq!(count(&mut c, n), 2);
    flags(&mut c, n, false, true, false);
    change(&mut c, &mut n, "history.redo", json!({}));
    assert_eq!(count(&mut c, n), 102);
    eprintln!("B07 100 edits, 100 deliveries, 1 commit, shared undo and redo verified");
    for cmds in [
        json!([{"kind":"track.mute","args":{"trackId":"t","muted":false}}]),
        json!([{"kind":"track.mute","args":{"trackId":"t","muted":true}},{"kind":"track.mute","args":{"trackId":"t","muted":false}}]),
    ] {
        let r = send(&mut c, n, "command.batch", json!({"commands":cmds}));
        assert_eq!(r["changed"], false);
        assert!(r["undoUnitId"].is_null());
    }
    let mut apply = |k: &str, a: Value, key: &str, expected: Value| {
        change(&mut c, &mut n, k, a);
        let data = rows(&mut c, n);
        let (id, f) = key.split_once('.').unwrap();
        assert_eq!(item(&data, id)[f], expected, "{k}");
    };
    apply(
        "track.add",
        json!({"trackId":"new","name":"N","type":"video"}),
        "new.name",
        json!("N"),
    );
    apply(
        "track.mute",
        json!({"trackId":"new","muted":true}),
        "new.mute",
        json!(true),
    );
    apply(
        "track.solo",
        json!({"trackId":"new","solo":true}),
        "new.solo",
        json!(true),
    );
    apply(
        "track.export_enabled",
        json!({"trackId":"new","enabled":false}),
        "new.output",
        json!(false),
    );
    apply(
        "clip.insert",
        json!({"clipId":"b","trackId":"t","mediaId":"m","startFrame":1,"durationFrames":10}),
        "b.sourceEnd",
        json!(10),
    );
    apply(
        "clip.move",
        json!({"clipId":"b","trackId":"new","startFrame":10}),
        "b.startFrame",
        json!(10),
    );
    apply(
        "clip.move_many",
        json!({"moves":[{"clipId":"b","startFrame":12}]}),
        "b.startFrame",
        json!(12),
    );
    apply(
        "clip.duplicate",
        json!({"clipId":"b","newClipId":"d"}),
        "d.startFrame",
        json!(12),
    );
    apply(
        "clip.trim_edge",
        json!({"clipId":"b","edge":"start","deltaFrames":"1"}),
        "b.sourceStart",
        json!(1),
    );
    apply(
        "clip.split",
        json!({"clipId":"b","atFrame":16,"newClipId":"tail"}),
        "tail.sourceStart",
        json!(4),
    );
    apply(
        "clip.audio_mix",
        json!({"clipId":"b","muted":true,"gain":-2.5}),
        "b.audioGain",
        json!(-2.5),
    );
    apply(
        "subtitle.update",
        json!({"subtitleId":"s","text":"수정","startFrame":3,"endFrame":9}),
        "s.text",
        json!("수정"),
    );
    apply(
        "effect.add",
        json!({"effectId":"fx","clipId":"b","type":"level"}),
        "fx.enabled",
        json!(true),
    );
    apply(
        "effect.update",
        json!({"effectId":"fx","enabled":false,"value":2}),
        "fx.value",
        json!(2),
    );
    change(&mut c, &mut n, "effect.remove", json!({"effectId":"fx"}));
    assert!(rows(&mut c, n).iter().all(|x| x["id"] != "fx"));
    let unit = change(
        &mut c,
        &mut n,
        "track.mute",
        json!({"trackId":"t","muted":true}),
    );
    let repeated = send(&mut c, n, "track.mute", json!({"trackId":"t","muted":true}));
    assert_eq!(repeated["changed"], false);
    assert!(repeated["undoUnitId"].is_null());
    check_error(
        &send(&mut c, n - 1, "history.redo", json!({})),
        RevisionConflict,
    );
    for k in ["history.undo", "history.redo"] {
        let action = change(&mut c, &mut n, k, json!({}));
        assert_eq!(action["undoUnitId"], unit["undoUnitId"]);
        flags(&mut c, n, true, k == "history.undo", true);
    }
    let v = msg(&c, n, "clip.trim_edge", trim());
    let pending = submit(&mut c, &v);
    assert_eq!(pending["outcome"], "ReviewPending");
    assert_eq!(submit(&mut c, &v)["review"], pending["review"]);
    let status = query(&mut c, &v);
    assert_eq!(status["review"], pending["review"]);
    serde_json::from_value::<CommandResult>(status.clone())
        .unwrap()
        .validate()
        .unwrap();
    assert!(!c.access().contains_secret(&canonical(&status).unwrap()));
    assert!(!status.to_string().contains("hidden-value"));
    assert!(!status.to_string().contains(path.to_str().unwrap()));
    beat(&mut c, n, n);
    let args = approve(&pending);
    let mut collision = v.clone();
    collision["kind"] = json!("review.apply");
    collision["args"] = args.clone();
    check_error(&submit(&mut c, &collision), CommandIdReused);
    let r = submit(&mut c, &v);
    assert_eq!(r["review"], pending["review"]);
    let mut wrong = args.clone();
    wrong["planHash"] = json!("wrong");
    check_error(&send(&mut c, n, "review.apply", wrong), CommandRejected);
    check_error(
        &send(&mut tool, n, "review.apply", args.clone()),
        PermissionDenied,
    );
    let r = change(&mut c, &mut n, "clip.delete", json!({"clipId":"c"}));
    assert_eq!(r["affected"]["effectIds"], json!(["e"]));
    assert!(
        rows(&mut c, n)
            .iter()
            .all(|x| x["id"] != "c" && x["id"] != "e")
    );
    check_error(&send(&mut c, n, "review.apply", args), RevisionConflict);
    change(&mut c, &mut n, "history.undo", json!({}));
    let p = send(&mut c, n, "clip.trim_edge", trim());
    let approved = approve(&p);
    change(&mut c, &mut n, "review.apply", approved.clone());
    assert_eq!(item(&rows(&mut c, n), "c")["durationFrames"], 2);
    check_error(&send(&mut c, n, "review.apply", approved), EntityNotFound);
    check_error(&send(&mut c, n, "history.redo", json!({})), CommandRejected);
    change(&mut c, &mut n, "history.undo", json!({}));
    let batch = json!({"commands":[{"kind":"track.add","args":{"trackId":"reviewed"}},{"kind":"clip.trim_edge","args":trim()}]});
    let p = send(&mut c, n, "command.batch", batch);
    assert_eq!(p["outcome"], "ReviewPending");
    assert!(rows(&mut c, n).iter().all(|x| x["id"] != "reviewed"));
    change(&mut c, &mut n, "review.apply", approve(&p));
    let data = rows(&mut c, n);
    assert_eq!(item(&data, "reviewed")["locked"], false);
    assert_eq!(item(&data, "c")["durationFrames"], 2);
    change(&mut c, &mut n, "history.undo", json!({}));
    beat(&mut c, n, n);
    let restored = rows(&mut c, n);
    assert!(restored.iter().all(|x| x["id"] != "reviewed"));
    assert_eq!(item(&restored, "c")["durationFrames"], 4);
    let pending = send(&mut c, n, "clip.trim_edge", trim());
    for i in 2..=n {
        let e = next_event(&mut observer, "project.changed", i, i - 1);
        assert_eq!(e["eventKind"], "project.changed");
        assert_eq!(e["sequence"], json!(Sequence(i)));
    }
    eprintln!("B16 replay and status, stale plan, single and batch approval; {n} exact events");
    c.request(request("session.reset")).unwrap();
    next_event(&mut c, "session.reset", 0, n);
    flags(&mut c, 0, false, false, true);
    check_error(
        &send(&mut c, 0, "review.apply", approve(&pending)),
        EntityNotFound,
    );
    c.request(request("project.close")).unwrap();
    next_event(&mut c, "session.closing", 1, 0);
    c.request(open(&path)).unwrap();
    flags(&mut c, 0, false, false, false);
    assert_eq!(count(&mut c, 0), 2);
    let reopened = rows(&mut c, 0);
    assert_eq!(item(&reopened, "c")["durationFrames"], 4);
    assert!(item(&reopened, "t")["mute"].is_null());
    assert_eq!(fingerprint(), original);
}
