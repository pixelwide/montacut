use super::{
    Access, Client,
    cases::{self, Fixture},
    dispatch_cases::{beat, check_error, edit, id, query, submit},
};
use montacut_protocol::*;
use serde_json::{Value, json};
use std::{
    fs,
    path::Path,
    thread,
    time::{Duration, Instant},
};

fn ffmpeg() -> std::process::Command {
    let homebrew = Path::new("/opt/homebrew/bin/ffmpeg");
    let exe = std::env::var_os("MONTACUT_FFMPEG")
        .or_else(|| std::env::var_os("FFMPEG_BIN"))
        .or_else(|| homebrew.is_file().then(|| homebrew.as_os_str().to_owned()))
        .unwrap_or_else(|| "ffmpeg".into());
    std::process::Command::new(exe)
}

pub fn render_document(dir: &Fixture, n: u64) -> Value {
    let source = dir.0.join("source.mp4");
    assert!(
        ffmpeg()
            .args([
                "-nostdin",
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=red:s=64x64:r=30",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=440:sample_rate=48000",
                "-t",
                "0.2",
                "-c:v",
                "libx264",
                "-threads",
                "1",
                "-c:a",
                "aac"
            ])
            .arg(&source)
            .status()
            .unwrap()
            .success()
    );
    let mut doc = cases::document();
    doc["timeline"]["durationFrames"] = json!(n);
    doc["mediaPipeline"] = json!("cpu-mp4-v1");
    doc["tracks"][0]["type"] = json!("video");
    doc["media"][0] = json!({"id":"m","available":true,"sourcePath":source,"durationFrames":6,"frameRateNum":30,"frameRateDen":1,"generation":7});
    doc["clips"][0] = json!({"id":"c","trackId":"t","mediaId":"m","startFrame":0,"sourceStart":0,"sourceEnd":4,"durationFrames":4});
    for key in ["effects", "subtitles", "markers"] {
        doc[key] = json!([]);
    }
    doc
}
pub fn open(c: &mut Client, dir: &Fixture, n: u64) {
    let p = dir.0.join("input");
    let doc = render_document(dir, n);
    fs::write(&p, canonical(&doc).unwrap()).unwrap();
    c.request(cases::open(&p)).unwrap();
}
pub fn start(c: &Client, path: &Path) -> Value {
    let mut cmd = edit(c, 0);
    cmd["kind"] = json!("render.start");
    cmd["args"] = json!({"destinationRef":path});
    cmd
}
pub fn cancel(c: &Client, job: &Value) -> Value {
    let mut cmd = edit(c, 0);
    cmd["baseRevision"] = Value::Null;
    cmd["kind"] = json!("job.cancel");
    cmd["args"] = json!({"jobId":job});
    cmd
}
pub fn get(c: &mut Client, job: &Value) -> Value {
    c.request(json!({"type":"job.get","requestId":id(),"jobId":job}))
        .unwrap()["job"]
        .clone()
}
pub fn list(c: &mut Client) -> Vec<Value> {
    c.request(cases::request("job.list")).unwrap()["jobs"]
        .as_array()
        .unwrap()
        .clone()
}
pub fn wait(c: &mut Client, job: &Value, state: &str) -> Value {
    let end = Instant::now() + Duration::from_secs(10);
    loop {
        let v = get(c, job);
        if v["state"] == state {
            return v;
        }
        assert!(
            Instant::now() < end
                && matches!(
                    v["state"].as_str(),
                    Some("QUEUED" | "RUNNING" | "CANCEL_REQUESTED")
                ),
            "{v}"
        );
        thread::sleep(Duration::from_millis(10))
    }
}
pub fn clean(dir: &Fixture) {
    assert!(
        fs::read_dir(&dir.0)
            .unwrap()
            .flatten()
            .all(|e| !e.file_name().to_string_lossy().starts_with(".m06-"))
    );
}
pub fn vector21(connect: impl Fn(&Access) -> Client, owner: Access, dir: &Fixture) {
    let mut c = connect(&owner);
    open(&mut c, dir, 12);
    let path = dir.0.join("sample.mp4");
    let cmd = start(&c, &path);
    let access = c.access();
    let before = Instant::now();
    // Discard the acknowledgement and reconnect using only the logical command.
    drop(submit(&mut c, &cmd));
    assert!(before.elapsed() < Duration::from_secs(5));
    drop(c);
    let mut c = connect(&access);
    let status = query(&mut c, &cmd);
    let job = &status["jobId"];
    assert!(job.is_string());
    assert_eq!(status["changed"], false);
    assert!(status["sequence"].is_null());
    assert_eq!(list(&mut c).len(), 1);
    assert_eq!(get(&mut c, job)["sourceRevision"], "0");
    assert!(!path.exists());
    beat(&mut c, 0, 0);
    let change = edit(&c, 0);
    assert_eq!(submit(&mut c, &change)["changed"], true);
    let replay = submit(&mut c, &cmd);
    assert_eq!(replay["jobId"], *job);
    assert_eq!(replay["replayed"], true);
    let mut conflict = cmd.clone();
    conflict["args"]["destinationRef"] = json!(dir.0.join("other"));
    check_error(&submit(&mut c, &conflict), ErrorCode::CommandIdReused);
    conflict["commandId"] = json!(id());
    check_error(&submit(&mut c, &conflict), ErrorCode::RevisionConflict);
    let v = wait(&mut c, job, "SUCCEEDED");
    assert_eq!(v["sourceRevision"], "0");
    assert_eq!(v["resultRef"]["digest"], sha256(&fs::read(&path).unwrap()));
    // The first frame must still be red despite the later mute edit.
    let decoded = ffmpeg()
        .args(["-v", "error", "-i"])
        .arg(&path)
        .args([
            "-frames:v",
            "1",
            "-vf",
            "scale=1:1",
            "-pix_fmt",
            "rgb24",
            "-f",
            "rawvideo",
            "pipe:1",
        ])
        .output()
        .unwrap();
    assert!(decoded.status.success());
    assert!(decoded.stdout[0] > 150 && decoded.stdout[1] < 30 && decoded.stdout[2] < 30);
    let audio = ffmpeg()
        .args(["-v", "error", "-i"])
        .arg(&path)
        .args(["-map", "0:a:0", "-ac", "1", "-f", "s16le", "pipe:1"])
        .output()
        .unwrap();
    assert!(audio.status.success());
    assert!(
        audio
            .stdout
            .chunks_exact(2)
            .any(|sample| i16::from_le_bytes([sample[0], sample[1]]).unsigned_abs() > 500)
    );
    assert_eq!(
        v["resultRef"]["size"],
        fs::metadata(&path).unwrap().len().to_string()
    );
    assert_eq!(list(&mut c).len(), 1);
    assert_eq!(query(&mut c, &cmd)["affected"]["jobState"], "SUCCEEDED");
    let mut seq = 0;
    loop {
        let m = c.push().unwrap();
        if m["type"] != "job.progress" {
            continue;
        }
        assert_eq!(m["jobId"], *job);
        let n: Unsigned = serde_json::from_value(m["jobSequence"].clone()).unwrap();
        assert!(n.0 > seq);
        seq = n.0;
        if m["state"] == "SUCCEEDED" {
            assert_eq!(v, m);
            break;
        }
    }
    assert!(!v.to_string().contains(dir.0.to_str().unwrap()));
    clean(dir)
}
pub fn vector22(connect: impl Fn(&Access) -> Client, owner: Access, dir: &Fixture) {
    let mut c = connect(&owner);
    open(&mut c, dir, 16);
    let a = start(&c, &dir.0.join("a"));
    let b = start(&c, &dir.0.join("b"));
    let first = submit(&mut c, &a)["jobId"].clone();
    let second = submit(&mut c, &b)["jobId"].clone();
    wait(&mut c, &first, "RUNNING");
    let queued = cancel(&c, &second);
    assert_eq!(
        submit(&mut c, &queued)["affected"]["jobState"],
        "CANCEL_REQUESTED"
    );
    wait(&mut c, &second, "CANCELLED");
    let stop = cancel(&c, &first);
    assert_eq!(
        submit(&mut c, &stop)["affected"]["jobState"],
        "CANCEL_REQUESTED"
    );
    let access = c.access();
    drop(c);
    let mut c = connect(&access);
    wait(&mut c, &first, "CANCELLED");
    assert_eq!(submit(&mut c, &stop)["replayed"], true);
    let late = cancel(&c, &first);
    check_error(&submit(&mut c, &late), ErrorCode::JobNotCancellable);
    let absent = cancel(&c, &json!(Access::fresh_id()));
    check_error(&submit(&mut c, &absent), ErrorCode::JobNotFound);
    assert!(!dir.0.join("a").exists() && !dir.0.join("b").exists());
    clean(dir);
    let retry = start(&c, &dir.0.join("a"));
    let last = submit(&mut c, &retry)["jobId"].clone();
    wait(&mut c, &last, "SUCCEEDED");
    let late = cancel(&c, &last);
    check_error(&submit(&mut c, &late), ErrorCode::JobNotCancellable);
    assert!(dir.0.join("a").is_file());
    clean(dir)
}
pub fn queue(c: &mut Client, dir: &Fixture) {
    open(c, dir, 8);
    let mut ids = vec![];
    for i in 0..5 {
        let cmd = start(c, &dir.0.join(format!("out{i}")));
        let r = submit(c, &cmd);
        assert!(r["jobId"].is_string(), "{r}");
        ids.push(r["jobId"].clone());
    }
    let extra = start(c, &dir.0.join("full"));
    check_error(&submit(c, &extra), ErrorCode::Busy);
    let stop = cancel(c, &ids[1]);
    submit(c, &stop);
    wait(c, &ids[1], "CANCELLED");
    for i in [0, 2, 3, 4] {
        wait(c, &ids[i], "SUCCEEDED");
        assert_eq!(
            fs::read(dir.0.join(format!("out{i}"))).unwrap(),
            fs::read(dir.0.join("out0")).unwrap()
        );
    }
    let mut order = vec![];
    while order.len() < 4 {
        let e = c.push().unwrap();
        if e["type"] == "job.progress" && e["state"] == "SUCCEEDED" {
            order.push(e["jobId"].clone())
        }
    }
    ids.remove(1);
    assert_eq!(order, ids);
    check_error(&submit(c, &extra), ErrorCode::Busy);
    clean(dir)
}

pub fn privacy(connect: impl Fn(&Access) -> Client, owner: Access, dir: &Fixture) {
    let mut c = connect(&owner);
    open(&mut c, dir, 8192);
    let grant = |c: &mut Client, role, scopes: &[Scope]| {
        c.grant(Access::fresh_id(), role, scopes, Duration::from_secs(30))
            .unwrap()
    };
    let mut other = connect(&grant(
        &mut c,
        Role::ToolEditor,
        &[Scope::ProjectRead, Scope::JobCancelOwn],
    ));
    let mut observer = connect(&grant(&mut c, Role::Observer, &[Scope::ProjectRead]));
    let mut writer = connect(&grant(
        &mut c,
        Role::ToolEditor,
        &[Scope::ProjectRead, Scope::RenderStart, Scope::JobCancelOwn],
    ));
    for peer in [&mut other, &mut observer] {
        let mut bad = start(peer, &dir.0.join("bad"));
        bad["source"] = json!("tool");
        check_error(&submit(peer, &bad), ErrorCode::PermissionDenied);
        assert!(list(peer).is_empty())
    }
    let mut cmd = start(&writer, &dir.0.join("private"));
    check_error(&submit(&mut writer, &cmd), ErrorCode::PermissionDenied);
    cmd["source"] = json!("tool");
    cmd["clientId"] = json!(c.access().client_id);
    check_error(&submit(&mut writer, &cmd), ErrorCode::PermissionDenied);
    cmd["clientId"] = json!(writer.access().client_id);
    let job = submit(&mut writer, &cmd)["jobId"].clone();
    assert!(job.is_string());
    wait(&mut c, &job, "RUNNING");
    let mut duplicate = cmd.clone();
    duplicate["source"] = json!("ui");
    duplicate["clientId"] = json!(c.access().client_id);
    check_error(&submit(&mut c, &duplicate), ErrorCode::PermissionDenied);
    let mut stop = cancel(&other, &job);
    stop["source"] = json!("tool");
    check_error(&submit(&mut other, &stop), ErrorCode::PermissionDenied);
    assert!(list(&mut other).is_empty());
    assert!(list(&mut observer).is_empty());
    assert_eq!(
        other
            .request_raw(json!({"type":"job.get","jobId":job,"requestId":id()}))
            .unwrap()["error"]["code"],
        json!(ErrorCode::JobNotFound)
    );
    for (client, visible) in [
        (&mut other, false),
        (&mut observer, false),
        (&mut writer, true),
        (&mut c, true),
    ] {
        let (_, chunks, _, _) = cases::snapshot(client);
        let row = chunks
            .into_iter()
            .flat_map(|p| p.data)
            .map(Value::Object)
            .find(|x| x["kind"] == "jobs")
            .unwrap();
        assert_eq!(row["items"].as_array().unwrap().len(), usize::from(visible));
        if visible {
            assert_eq!(row["items"][0]["jobId"], job)
        }
    }
    let stop = cancel(&c, &job);
    assert_eq!(submit(&mut c, &stop)["outcome"], "Committed");
    wait(&mut writer, &job, "CANCELLED");
    assert_eq!(list(&mut writer).len(), 1);
    assert!(!dir.0.join("private").exists());
    clean(dir)
}

pub fn failure_and_retry(c: &mut Client, dir: &Fixture) {
    open(c, dir, 8);
    let dest = dir.0.join("claimed");
    for bad in [
        json!({}),
        json!({"destinationRef":false}),
        json!({"destinationRef":"relative"}),
        json!({"destinationRef":dest,"extra":true}),
        json!({"destinationRef":dir.0.join("missing").join("file")}),
    ] {
        let mut cmd = start(c, &dest);
        cmd["args"] = bad;
        let response = submit(c, &cmd);
        assert_eq!(response["outcome"], "Rejected");
        assert!(!response.to_string().contains(dir.0.to_str().unwrap()));
    }
    let mut missing = start(c, &dest);
    missing["baseRevision"] = Value::Null;
    check_error(&submit(c, &missing), ErrorCode::InvalidArgument);
    missing.as_object_mut().unwrap().remove("commandId");
    assert_eq!(
        c.request_raw(missing).unwrap()["error"]["code"],
        json!(ErrorCode::InvalidArgument)
    );
    assert!(list(c).is_empty());
    let cmd = start(c, &dest);
    let job = submit(c, &cmd)["jobId"].clone();
    wait(c, &job, "RUNNING");
    fs::write(&dest, b"occupied").unwrap();
    let failed = wait(c, &job, "FAILED");
    assert!(failed["error"]["code"].is_string());
    assert!(failed["resultRef"].is_null());
    assert_eq!(fs::read(&dest).unwrap(), b"occupied");
    clean(dir);
    fs::remove_file(&dest).unwrap();
    let replay = submit(c, &cmd);
    assert_eq!(replay["jobId"], job);
    assert_eq!(replay["affected"]["jobState"], "FAILED");
    let retry = start(c, &dest);
    let replacement = submit(c, &retry)["jobId"].clone();
    assert_ne!(replacement, job);
    wait(c, &replacement, "SUCCEEDED");
    assert!(dest.exists());
    clean(dir)
}
