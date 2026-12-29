//! P0 persistence, media registration and duration growth regressions.
use crate::{
    auth::{Active, State},
    client::Access,
    connection::{cases::*, tests::setup},
};
use montacut_protocol::*;
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};

struct Session {
    owner: Access,
    active: Active,
    state: Arc<Mutex<State>>,
    fixture: Fixture,
    serial: u64,
}
impl Session {
    fn new() -> Self {
        let (owner, state) = setup();
        let fixture = Fixture::new();
        let path = fixture.0.join("original.json");
        std::fs::write(&path, canonical(&document()).unwrap()).unwrap();
        let active = {
            let mut s = state.lock().unwrap();
            let (mut a, _) = s.login(owner.hello()).unwrap();
            s.command(&mut a, open(&path)).unwrap();
            a
        };
        Self {
            owner,
            active,
            state,
            fixture,
            serial: 0,
        }
    }
    fn run(&mut self, kind: &str, args: Value) -> Value {
        self.serial += 1;
        let mut s = self.state.lock().unwrap();
        let c = json!({"type":"command.execute","protocolVersion":PROTOCOL_VERSION,
            "requestId":self.owner.hello().request_id,
            "commandId":UuidV7::from_parts(1790000000000+self.serial,[self.serial as u8;10]).unwrap(),
            "sessionId":s.identity.session_id,"sessionGeneration":s.identity.session_generation,
            "clientId":self.owner.client_id,"source":"ui","baseRevision":Revision(s.stream.revision),
            "kind":kind,"args":args});
        s.dispatch(&self.active, &c)
    }
    fn commit(&mut self, kind: &str, args: Value) -> Value {
        let result = self.run(kind, args);
        assert_eq!(result["outcome"], "Committed", "{kind}: {result}");
        result
    }
    fn raw(&self) -> Value {
        self.state
            .lock()
            .unwrap()
            .stream
            .document
            .as_ref()
            .unwrap()
            .raw
            .clone()
    }
    fn dirty(&self) -> bool {
        self.state
            .lock()
            .unwrap()
            .stream
            .document
            .as_ref()
            .unwrap()
            .view
            .0[0]["dirty"]
            .as_bool()
            .unwrap()
    }
}
fn registration() -> Value {
    json!({"mediaId":"new","name":"movie.mp4","type":"video","durationFrames":300,
        "sourcePath":"/private/movie.mp4"})
}
#[test]
fn media_registration_is_private_and_undoable_with_insert() {
    let mut s = Session::new();
    let initial = s.raw();
    let result = s.commit("media.add", registration());
    assert_eq!(result["affected"]["mediaIds"], json!(["new"]));
    assert_eq!(result["createdIds"]["mediaIds"], json!(["new"]));
    assert!(!result.to_string().contains("sourcePath"));
    assert!(!result.to_string().contains("/private/movie.mp4"));
    let view = json!(
        s.state
            .lock()
            .unwrap()
            .stream
            .document
            .as_ref()
            .unwrap()
            .view
            .0
    );
    assert!(!view.to_string().contains("sourcePath"));
    let registered = s.raw();
    assert_eq!(s.run("media.add", registration())["outcome"], "Rejected");
    assert_eq!(s.raw(), registered);
    s.commit(
        "clip.insert",
        json!({"clipId":"new-clip","trackId":"t","mediaId":"new",
        "startFrame":120,"durationFrames":30,"sourceStart":0,"sourceEnd":30}),
    );
    assert_eq!(s.raw()["timeline"]["durationFrames"], 150);
    s.commit("history.undo", json!({}));
    assert_eq!(s.raw(), registered);
    s.commit("history.undo", json!({}));
    assert_eq!(s.raw(), initial);
    s.commit("history.redo", json!({}));
    s.commit("history.redo", json!({}));
    assert_eq!(s.raw()["clips"].as_array().unwrap().len(), 2);
    assert_eq!(s.raw()["media"].as_array().unwrap().len(), 2);
}
#[test]
fn media_registration_validates_all_fields_atomically() {
    let mut s = Session::new();
    for (key, value) in [
        ("mediaId", json!("bad/id")),
        ("name", json!("/bad")),
        ("type", json!("image")),
        ("durationFrames", json!(0)),
        ("sourcePath", json!("relative.mp4")),
        ("sourcePath", json!("/bad\npath")),
    ] {
        let mut args = registration();
        args[key] = value;
        let before = s.raw();
        assert_eq!(s.run("media.add", args)["outcome"], "Rejected");
        assert_eq!(s.raw(), before);
    }
    let mut extra = registration();
    extra["extra"] = json!(true);
    assert_eq!(
        s.run("media.add", extra)["error"]["code"],
        json!(ErrorCode::InvalidArgument)
    );
    let before = s.raw();
    let result = s.run(
        "command.batch",
        json!({"commands":[
        {"kind":"media.add","args":registration()},
        {"kind":"clip.insert","args":{"clipId":"bad","trackId":"missing","mediaId":"new",
            "startFrame":0,"durationFrames":30}}]}),
    );
    assert_eq!(result["outcome"], "Rejected");
    assert_eq!(s.raw(), before);
}
#[test]
fn clip_commands_grow_duration_and_reject_overflow() {
    let mut s = Session::new();
    s.commit(
        "clip.insert",
        json!({"clipId":"new","trackId":"t","mediaId":"m",
        "startFrame":118,"durationFrames":10}),
    );
    assert_eq!(s.raw()["timeline"]["durationFrames"], 128);
    s.commit("clip.move", json!({"clipId":"new","startFrame":140}));
    assert_eq!(s.raw()["timeline"]["durationFrames"], 150);
    s.commit(
        "clip.move_many",
        json!({"moves":[{"clipId":"new","startFrame":160}]}),
    );
    assert_eq!(s.raw()["timeline"]["durationFrames"], 170);
    s.commit(
        "clip.duplicate",
        json!({"clipId":"new","newClipId":"copy","startFrame":175}),
    );
    assert_eq!(s.raw()["timeline"]["durationFrames"], 185);
    s.commit(
        "clip.trim_edge",
        json!({"clipId":"copy","edge":"end","deltaFrames":"5"}),
    );
    assert_eq!(s.raw()["timeline"]["durationFrames"], 190);
    s.commit("clip.delete", json!({"clipId":"copy"}));
    assert_eq!(s.raw()["timeline"]["durationFrames"], 190);
    let before = s.raw();
    assert_eq!(
        s.run("clip.move", json!({"clipId":"new","startFrame":u64::MAX}))["outcome"],
        "Rejected"
    );
    assert_eq!(s.raw(), before);
}

#[test]
fn append_batch_delta_updates_replica_timeline_through_dispatcher() {
    use crate::{
        connection::{dispatch_cases::*, tests::pair},
        sync::Replica,
    };
    let (owner, state) = setup();
    let fixture = Fixture::new();
    let path = fixture.0.join("append.json");
    let mut doc = document();
    doc["playback"] = json!({"position":37,"playing":true});
    std::fs::write(&path, canonical(&doc).unwrap()).unwrap();
    let mut hello = owner.hello();
    hello.resume_generation = None;
    owner.sign(&mut hello);
    let mut client = owner.handshake(pair(&state, false), hello).unwrap();
    client.request(open(&path)).unwrap();
    let mut replica = Replica::new(
        client.hello.session_id.clone().unwrap(),
        client.hello.session_generation.unwrap(),
    );
    replica.refresh(&mut client).unwrap();
    let commands = [
        (
            "command.batch",
            json!({"commands":[
                {"kind":"media.add","args":registration()},
                {"kind":"clip.insert","args":{"clipId":"appended","trackId":"t",
                    "mediaId":"new","startFrame":120,"durationFrames":30,
                    "sourceStart":0,"sourceEnd":30}}
            ]}),
            150,
        ),
        ("history.undo", json!({}), 120),
        ("history.redo", json!({}), 150),
        (
            "clip.insert",
            json!({"clipId":"later","trackId":"t","mediaId":"m",
                "startFrame":178,"durationFrames":10}),
            188,
        ),
    ];
    for (revision, (kind, args, duration)) in commands.into_iter().enumerate() {
        let mut command = edit(&client, revision as u64);
        command["kind"] = json!(kind);
        command["args"] = args;
        let result = submit(&mut client, &command);
        assert_eq!(result["outcome"], "Committed", "{result}");
        assert_eq!(result["changed"], true);
        let event: StateEvent = serde_json::from_value(next_event(
            &mut client,
            "project.changed",
            revision as u64 + 1,
            revision as u64,
        ))
        .unwrap();
        let timeline = event.delta.as_ref().unwrap().get("timeline").cloned();
        assert!(replica.apply(event).unwrap(), "{kind}");
        assert_eq!(timeline.unwrap()["durationFrames"], duration);
        let rows: Vec<Value> = serde_json::from_slice(replica.bytes()).unwrap();
        assert_eq!(rows[4]["durationFrames"], duration, "{kind}");
        let playback = rows.iter().find(|row| row["kind"] == "playback").unwrap();
        assert_eq!(
            playback,
            &json!({"kind":"playback","position":37,"playing":true})
        );
        // Compare every projection row against a fresh authoritative snapshot
        // without refreshing the replica under test.
        let (begin, _, end, _) = snapshot(&mut client);
        assert!(replica.matches_snapshot(&begin, &end).unwrap(), "{kind}");
        assert!(replica.can_submit());
    }
}

#[test]
fn save_as_keeps_original_and_saved_state_through_undo() {
    let mut s = Session::new();
    let original = s.fixture.0.join("original.json");
    let original_bytes = std::fs::read(&original).unwrap();
    let target = s.fixture.0.join("copy.json");
    s.commit("track.mute", json!({"trackId":"t","muted":true}));
    assert!(s.dirty());
    let saved = s.commit("project.save_as", json!({"path":target}));
    assert_eq!(saved["changed"], false);
    assert!(!s.dirty());
    let saved_bytes = std::fs::read(&target).unwrap();
    assert_eq!(std::fs::read(&original).unwrap(), original_bytes);
    s.commit("track.mute", json!({"trackId":"t","muted":false}));
    assert!(s.dirty());
    let failed = s.run(
        "project.save_as",
        json!({"path":s.fixture.0.join("absent/copy.json")}),
    );
    assert_eq!(failed["outcome"], "Rejected");
    assert!(s.dirty());
    assert_eq!(std::fs::read(&target).unwrap(), saved_bytes);
    assert_eq!(std::fs::read(&original).unwrap(), original_bytes);
    s.commit("history.undo", json!({}));
    assert!(!s.dirty());
    for args in [
        json!({}),
        json!({"path":"relative"}),
        json!({"path":target,"extra":true}),
    ] {
        assert_eq!(
            s.run("project.save_as", args)["error"]["code"],
            json!(ErrorCode::InvalidArgument)
        );
        assert!(!s.dirty());
    }
}

#[test]
fn project_save_scope_allows_save_but_not_save_as() {
    use crate::connection::{dispatch_cases::*, tests::pair};
    use std::time::Duration;

    let (owner, state) = setup();
    let fixture = Fixture::new();
    let original = fixture.0.join("original.json");
    let target = fixture.0.join("protected.json");
    let absent = fixture.0.join("absent.json");
    std::fs::write(&original, canonical(&document()).unwrap()).unwrap();
    std::fs::write(&target, b"protected bytes").unwrap();
    let mut hello = owner.hello();
    hello.resume_generation = None;
    owner.sign(&mut hello);
    let mut client = owner.handshake(pair(&state, false), hello).unwrap();
    client.request(open(&original)).unwrap();
    let access = client
        .grant(
            Access::fresh_id(),
            Role::ToolEditor,
            &[Scope::ProjectRead, Scope::ProjectSave],
            Duration::from_secs(30),
        )
        .unwrap();
    let mut saver = access
        .handshake(pair(&state, false), access.hello())
        .unwrap();

    let mut edit_command = edit(&client, 0);
    edit_command["kind"] = json!("track.mute");
    edit_command["args"] = json!({"trackId":"t","muted":true});
    assert_eq!(submit(&mut client, &edit_command)["outcome"], "Committed");
    let before = state
        .lock()
        .unwrap()
        .stream
        .document
        .as_ref()
        .unwrap()
        .raw
        .clone();
    let original_bytes = std::fs::read(&original).unwrap();
    for path in [&target, &absent] {
        let mut command = edit(&saver, 1);
        command["source"] = json!("tool");
        command["kind"] = json!("project.save_as");
        command["args"] = json!({"path":path});
        check_error(&submit(&mut saver, &command), ErrorCode::PermissionDenied);
        let state = state.lock().unwrap();
        let doc = state.stream.document.as_ref().unwrap();
        assert_eq!(doc.raw, before);
        assert_eq!(doc.view.0[0]["dirty"], true);
        assert_eq!(state.stream.revision, 1);
        assert_eq!(std::fs::read(&original).unwrap(), original_bytes);
        assert_eq!(std::fs::read(&target).unwrap(), b"protected bytes");
        assert!(!absent.exists());
    }
    let mut command = edit(&saver, 1);
    command["source"] = json!("tool");
    command["kind"] = json!("project.save");
    command["args"] = json!({});
    assert_eq!(submit(&mut saver, &command)["outcome"], "Committed");
    assert_ne!(std::fs::read(&original).unwrap(), original_bytes);
    assert_eq!(std::fs::read(&target).unwrap(), b"protected bytes");
    assert_eq!(
        state
            .lock()
            .unwrap()
            .stream
            .document
            .as_ref()
            .unwrap()
            .view
            .0[0]["dirty"],
        false
    );
}

#[test]
fn sample_offsets_survive_edit_history_projection_and_save() {
    let mut s=Session::new();
    s.commit("clip.insert",json!({"clipId":"offset","trackId":"t","mediaId":"m","startFrame":20,"durationFrames":30,"sourceStart":0,"sourceEnd":30}));
    for offset in [-48000,480,48000] {
        s.commit("clip.move",json!({"clipId":"offset","startFrame":30,"offsetSamples":offset}));
        let raw=s.raw();assert_eq!(raw["clips"].as_array().unwrap().iter().find(|c|c["id"]=="offset").unwrap()["startOffsetSamples"],offset);
        let projection=crate::projection::Projection::new(&raw).unwrap();
        assert!(projection.0.iter().any(|r|r["id"]=="offset"&&r["startOffsetSamples"]==offset));
    }
    let before=s.raw();
    for offset in [json!(48001),json!(-48001),json!(0.5),json!("480")] {
        assert_eq!(s.run("clip.move",json!({"clipId":"offset","startFrame":30,"offsetSamples":offset}))["outcome"],"Rejected");assert_eq!(s.raw(),before);
    }
    s.commit("clip.split",json!({"clipId":"offset","newClipId":"right","atFrame":75}));
    s.commit("clip.trim_edge",json!({"clipId":"right","edge":"start","deltaFrames":"1"}));
    s.commit("clip.duplicate",json!({"clipId":"right","newClipId":"copy","startFrame":70}));
    for id in ["offset","right","copy"]{assert_eq!(s.raw()["clips"].as_array().unwrap().iter().find(|c|c["id"]==id).unwrap()["startOffsetSamples"],48000);}
    s.commit("history.undo",json!({}));s.commit("history.redo",json!({}));
    let path=s.fixture.0.join("samples.json");s.commit("project.save_as",json!({"path":path}));
    let saved:Value=serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    assert_eq!(saved["clips"],s.raw()["clips"]);
}

#[test]
fn markers_validate_duplicate_frame_reject_and_undo_save() {
    let mut s=Session::new();let before=s.raw();
    s.commit("marker.add",json!({"markerId":"beat","frame":12,"label":"Kick"}));
    assert_eq!(s.run("marker.add",json!({"markerId":"same-frame","frame":12,"label":"Other"}))["outcome"],"Rejected");
    for args in [json!({"markerId":"bad","frame":-1,"label":"x"}),json!({"markerId":"bad","frame":120,"label":"x"}),json!({"markerId":"bad","frame":1,"label":""}),json!({"markerId":"bad","frame":1,"label":"\n"})]{assert_eq!(s.run("marker.add",args)["outcome"],"Rejected");}
    let added=s.raw();s.commit("marker.remove",json!({"markerId":"beat"}));assert_eq!(s.raw()["markers"],before["markers"]);
    s.commit("history.undo",json!({}));assert_eq!(s.raw()["markers"],added["markers"]);
    s.commit("history.redo",json!({}));assert_eq!(s.raw()["markers"],before["markers"]);
    s.commit("history.undo",json!({}));
    let path=s.fixture.0.join("markers.json");s.commit("project.save_as",json!({"path":path}));
    let saved:Value=serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();assert_eq!(saved["markers"],added["markers"]);
}

#[test]
fn offset_split_uses_sample_origin_and_rejects_unrepresentable_cut_atomically() {
    let mut s = Session::new();
    s.commit("clip.insert", json!({"clipId":"offset","trackId":"t","mediaId":"m","startFrame":10,"durationFrames":30,"sourceStart":0,"sourceEnd":30}));
    s.commit("clip.move", json!({"clipId":"offset","startFrame":10,"offsetSamples":4800}));
    s.commit("clip.split", json!({"clipId":"offset","newClipId":"right","atFrame":20}));
    let raw = s.raw();
    let left = raw["clips"].as_array().unwrap().iter().find(|c| c["id"]=="offset").unwrap();
    let right = raw["clips"].as_array().unwrap().iter().find(|c| c["id"]=="right").unwrap();
    assert_eq!((left["durationFrames"].as_u64(), left["sourceEnd"].as_u64()), (Some(7), Some(7)));
    assert_eq!((right["sourceStart"].as_u64(), right["durationFrames"].as_u64()), (Some(7), Some(23)));
    assert_eq!(clip_start_samples(right["startFrame"].as_u64().unwrap(), right["startOffsetSamples"].as_i64().unwrap()).unwrap(), 20*1600);
    s.commit("clip.move", json!({"clipId":"right","startFrame":20,"offsetSamples":480}));
    let before = s.raw();
    let revision = s.state.lock().unwrap().stream.revision;
    let refused = s.run("clip.split", json!({"clipId":"right","newClipId":"bad","atFrame":25}));
    assert_eq!(refused["outcome"], "Rejected");
    assert_eq!(refused["error"]["code"], "INVALID_TIME");
    assert_eq!(s.raw(), before);
    assert_eq!(s.state.lock().unwrap().stream.revision, revision);
}

#[test]
fn moving_last_clip_by_480_samples_extends_timeline_by_one_frame() {
    let mut s = Session::new();
    s.commit("clip.insert", json!({"clipId":"tail","trackId":"t","mediaId":"m","startFrame":90,"durationFrames":30,"sourceStart":0,"sourceEnd":30}));
    s.commit("clip.move", json!({"clipId":"tail","startFrame":90,"offsetSamples":480}));
    assert_eq!(s.raw()["timeline"]["durationFrames"], 121);
    assert!(crate::projection::Projection::new(&s.raw()).is_ok());
    s.commit("history.undo", json!({}));
    assert_eq!(s.raw()["timeline"]["durationFrames"], 120);
    s.commit("history.redo", json!({}));
    assert_eq!(s.raw()["timeline"]["durationFrames"], 121);
}
