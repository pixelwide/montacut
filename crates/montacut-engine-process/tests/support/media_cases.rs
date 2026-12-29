//! Real CPU media over authenticated engine sockets. No process-bind acceptance claim.
use crate::auth::State;
use crate::{
    client::Client,
    connection::dispatch_cases::id,
    connection::tests::{pair, setup},
    frame_consumer::FrameConsumer,
};
use montacut_protocol::*;
use serde_json::{Value, json};
use std::{
    fs,
    io::Write,
    path::Path,
    process::{Command, Stdio},
    sync::{Arc, Mutex},
};

fn open(doc: &Value, path: &Path) -> (Client, Arc<Mutex<State>>) {
    fs::write(path, doc.to_string()).unwrap();
    let (access, state) = setup();
    let mut c = access
        .handshake(pair(&state, false), access.hello())
        .unwrap();
    let opened = c
        .request(json!({"type":"project.open","requestId":id(),"path":path}))
        .unwrap();
    assert_eq!(opened["type"], "project.opened");
    (c, state)
}
fn command(c: &mut Client, state: &Arc<Mutex<State>>, kind: &str, args: Value) -> Value {
    let base = state.lock().unwrap().stream.revision;
    let request = json!({"type":"command.execute","protocolVersion":PROTOCOL_VERSION,"requestId":id(),"commandId":id(),"clientId":c.access().client_id,"sessionId":c.hello.session_id,"sessionGeneration":c.hello.session_generation,"baseRevision":Revision(base),"kind":kind,"args":args,"source":"ui"});
    let result = c.request(request).unwrap();
    assert_eq!(result["outcome"], "Committed", "{result}");
    assert_eq!(result["changed"], true);
    eprintln!(
        "{}",
        json!({"event":"engine.edit.result","kind":kind,"result":result})
    );
    result
}
fn frame(
    c: &mut Client,
    state: &Arc<Mutex<State>>,
    n: u64,
    f0: bool,
) -> Result<Vec<u8>, crate::Error> {
    let ticket = c.ticket()?;
    let mut f = ticket.handshake(pair(state, true))?;
    let revision = state.lock().unwrap().stream.revision;
    let mut r:FrameRequest=serde_json::from_value(json!({"type":"frame.request","frameRequestId":id(),"sessionId":c.hello.session_id,"sessionGeneration":c.hello.session_generation,"connectionGeneration":c.hello.connection_generation,"revision":Revision(revision),"seekGeneration":"1","clockGeneration":"1","mediaGeneration":"0","viewId":crate::client::Access::fresh_id(),"viewGeneration":"1","timelineFrame":n.to_string(),"pts":{"value":n.to_string(),"rateNum":30,"rateDen":1},"presentAtNs":null,"width":320,"height":180,"quality":"full","sourceMode":"original","renderMode":"still","displayOptionsHash":sha256(b"default"),"transport":"f0","poolId":null,"poolGeneration":null})).unwrap();
    if f0 {
        let mut consumer = FrameConsumer::new(r.clone());
        let (header, png) = f.frame_request(&r)?;
        assert_eq!(header["renderGraphVersion"], "cpu-mp4-v1");
        let verified = consumer.inspect(&header, &png, 0).unwrap();
        consumer.submit(&verified, 0).unwrap();
        Ok(verified.pixels().to_vec())
    } else {
        let pool = f.negotiate_pool(320, 180)?;
        pool.bind(&mut r);
        let mut consumer = FrameConsumer::new(r.clone());
        let pending = pool.receive(&mut f, &r)?;
        assert_eq!(pending.header().render_graph_version, "cpu-mp4-v1");
        let verified = pool.copy(&mut f, pending, &consumer, 0)?.unwrap();
        consumer.submit(&verified, 0).unwrap();
        Ok(verified.pixels().to_vec())
    }
}
fn reference(path: &Path, n: u64) -> Vec<u8> {
    let filter = format!(
        "select=eq(n\\,{n}),scale=320:180:force_original_aspect_ratio=decrease,pad=320:180:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,format=rgba"
    );
    let output = Command::new("/opt/homebrew/bin/ffmpeg")
        .args([
            "-nostdin",
            "-v",
            "error",
            "-threads",
            "1",
            "-noautorotate",
            "-i",
        ])
        .arg(path)
        .args([
            "-an",
            "-vf",
            &filter,
            "-frames:v",
            "1",
            "-threads",
            "1",
            "-pix_fmt",
            "rgba",
            "-f",
            "rawvideo",
            "pipe:1",
        ])
        .output()
        .unwrap();
    assert!(output.status.success());
    assert_eq!(output.stdout.len(), 320 * 180 * 4);
    output.stdout
}
fn mad(a: &[u8], b: &[u8]) -> f64 {
    assert_eq!(a.len(), b.len());
    a.iter()
        .zip(b)
        .enumerate()
        .filter(|(i, _)| i % 4 != 3)
        .map(|(_, (&x, &y))| x.abs_diff(y) as u64)
        .sum::<u64>() as f64
        / (a.len() / 4 * 3) as f64
}
fn exercise(media: &Path, out: &Path) {
    fs::create_dir(out).unwrap();
    let copied = out.join("source.mp4");
    fs::copy(media, &copied).unwrap();
    let doc = json!({"schemaVersion":"0.2.1","projectId":"p","name":"r109-media","mediaPipeline":"cpu-mp4-v1","timeline":{"frameRateNum":30,"frameRateDen":1,"durationFrames":120,"width":320,"height":180,"audioSampleRate":48000},"tracks":[{"id":"t","type":"video"}],"media":[{"id":"m","name":"source.mp4","type":"video","durationFrames":120,"frameRateNum":30,"frameRateDen":1,"generation":0,"available":true,"sourcePath":copied}],"clips":[],"effects":[],"subtitles":[],"markers":[],"history":{"canUndo":false,"canRedo":false},"playback":{"position":0,"playing":false}});
    let (mut c, state) = open(&doc, &out.join("input.json"));
    let black = frame(&mut c, &state, 10, false).unwrap();
    let insert = command(
        &mut c,
        &state,
        "clip.insert",
        json!({"clipId":"c","mediaId":"m","trackId":"t","startFrame":0,"durationFrames":90,"sourceStart":0,"sourceEnd":90}),
    );
    let before = frame(&mut c, &state, 10, false).unwrap();
    let before_ref = reference(&copied, 10);
    let before_split = frame(&mut c, &state, 55, false).unwrap();
    let split = command(
        &mut c,
        &state,
        "clip.split",
        json!({"clipId":"c","newClipId":"c2","atFrame":45}),
    );
    let split_frame = frame(&mut c, &state, 55, false).unwrap();
    let split_mad = mad(&split_frame, &reference(&copied, 55));
    let trim = command(
        &mut c,
        &state,
        "clip.trim_edge",
        json!({"clipId":"c2","edge":"start","deltaFrames":"15"}),
    );
    let gap = frame(&mut c, &state, 55, false).unwrap();
    let gap_mad = mad(&gap, &black);
    let control = frame(&mut c, &state, 10, false).unwrap();
    let moved = command(
        &mut c,
        &state,
        "clip.move",
        json!({"clipId":"c2","startFrame":0}),
    );
    let after = frame(&mut c, &state, 10, false).unwrap();
    let expected = reference(&copied, 70);
    let f0 = frame(&mut c, &state, 10, true).unwrap();
    let control_export = frame(&mut c, &state, 35, false).unwrap();
    let black_export = frame(&mut c, &state, 55, false).unwrap();
    let saved = state
        .lock()
        .unwrap()
        .stream
        .document
        .as_ref()
        .unwrap()
        .raw
        .clone();
    fs::write(out.join("saved.json"), saved.to_string()).unwrap();
    let output = out.join("output.mp4");
    let mut encoder = Command::new("/opt/homebrew/bin/ffmpeg")
        .args([
            "-nostdin",
            "-v",
            "error",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgba",
            "-s",
            "320x180",
            "-r",
            "30",
            "-i",
            "pipe:0",
            "-an",
            "-c:v",
            "libx264",
            "-threads",
            "2",
            "-preset",
            "ultrafast",
            "-crf",
            "16",
            "-pix_fmt",
            "yuv420p",
            "-n",
        ])
        .arg(&output)
        .stdin(Stdio::piped())
        .spawn()
        .unwrap();
    let mut pipe = encoder.stdin.take().unwrap();
    for n in 0..120 {
        pipe.write_all(&frame(&mut c, &state, n, false).unwrap())
            .unwrap();
    }
    drop(pipe);
    assert!(encoder.wait().unwrap().success());
    let export_mad = mad(&after, &reference(&output, 10));
    let export_comparisons = json!([
        {"frame":10,"mad":export_mad},
        {"frame":35,"mad":mad(&control_export,&reference(&output,35))},
        {"frame":55,"mad":mad(&black_export,&reference(&output,55))}
    ]);
    fs::write(out.join("preview.rgba"), &after).unwrap();
    // A new State and newly authenticated control/frame connections reopen saved state.
    let (mut resumed, resumed_state) = open(&saved, &out.join("reopened.json"));
    let resume_mad = mad(
        &after,
        &frame(&mut resumed, &resumed_state, 10, false).unwrap(),
    );
    // Removing the sole engine source must fail in BOTH transports, never make a pattern.
    fs::rename(&copied, out.join("source-unavailable.mp4")).unwrap();
    let missing_f1 = frame(&mut c, &state, 10, false).unwrap_err();
    let missing_f0 = frame(&mut c, &state, 10, true).unwrap_err();
    assert_eq!(missing_f1, crate::Error::Remote(ErrorCode::EntityNotFound));
    assert_eq!(missing_f0, crate::Error::Remote(ErrorCode::EntityNotFound));
    fs::rename(out.join("source-unavailable.mp4"), &copied).unwrap();
    assert_eq!(frame(&mut c, &state, 10, false).unwrap(), after); // failed slot is reusable
    // A present but corrupt MP4 must fail decoding, without a pattern/app fallback.
    let original_bytes = fs::read(&copied).unwrap();
    fs::write(&copied, b"invalid mp4 test copy").unwrap();
    let corrupt_f1 = frame(&mut c, &state, 10, false).unwrap_err();
    let corrupt_f0 = frame(&mut c, &state, 10, true).unwrap_err();
    assert_eq!(corrupt_f1, crate::Error::Remote(ErrorCode::InternalError));
    assert_eq!(corrupt_f0, crate::Error::Remote(ErrorCode::InternalError));
    fs::write(&copied, original_bytes).unwrap();
    assert_eq!(frame(&mut c, &state, 10, false).unwrap(), after);
    // sourceEnd 130 exceeds media 120 while its timeline range 0..70 remains valid.
    // This must be rejected by the media invariant, not by timeline duration bounds.
    let rev = state.lock().unwrap().stream.revision;
    let mut invalid = crate::connection::dispatch_cases::edit(&c, rev);
    invalid["kind"] = json!("clip.trim_edge");
    invalid["args"] = json!({"clipId":"c2","edge":"end","deltaFrames":"40"});
    let rejected = c.request(invalid).unwrap();
    assert_eq!(rejected["outcome"], "Rejected");
    assert_eq!(state.lock().unwrap().stream.revision, rev);
    let data = json!({"ok":true,"engineMedia":true,"execution":"authenticated-socketpair-in-process-engine-state","processBindVerified":false,"sharedMemoryBacking":"explicit-test-file-fixture","sourceSha256":sha256(&fs::read(media).unwrap()),"graph":"cpu-mp4-v1","fallbackCount":0,"temporaryAppMediaCalls":0,"commands":[insert,split,trim,moved],"frames":{"addClipBlackMad":mad(&black,&before),"beforeReferenceMad":mad(&before,&before_ref),"splitReferenceMad":split_mad,"splitBeforeAfterMad":mad(&before_split,&split_frame),"trimBeforeAfterMad":mad(&split_frame,&gap),"trimGapBlackMad":gap_mad,"unchangedControlMad":mad(&control,&before),"moveReferenceMad":mad(&after,&expected),"moveWrongSourceMad":mad(&after,&before_ref),"f0F1Mad":mad(&f0,&after),"previewExportMad":export_mad,"resumeMad":resume_mad},"negative":{"missingSourceF0":format!("{missing_f0:?}"),"missingSourceF1":format!("{missing_f1:?}"),"corruptSourceF0":format!("{corrupt_f0:?}"),"corruptSourceF1":format!("{corrupt_f1:?}"),"overrunRejected":rejected["outcome"],"failedSlotReused":true},"exportFrames":120,"exportComparisons":export_comparisons});
    fs::write(out.join("report.json"), data.to_string()).unwrap();
    eprintln!("R109_MEDIA_REPORT {data}");
    assert!(mad(&black, &before) > 5.);
    assert!(mad(&before, &before_ref) <= 0.1);
    assert!(split_mad <= 0.1);
    assert_eq!(before_split, split_frame);
    assert!(mad(&split_frame, &gap) > 5.);
    assert!(
        export_comparisons
            .as_array()
            .unwrap()
            .iter()
            .all(|v| v["mad"].as_f64().unwrap() < 10.)
    );
    assert_eq!(gap_mad, 0.);
    assert_eq!(control, before);
    assert!(mad(&after, &expected) <= 0.1);
    assert!(mad(&after, &before_ref) > 5.);
    assert_eq!(f0, after);
    assert!(export_mad < 10.);
    assert_eq!(resume_mad, 0.);
}
#[test]
#[ignore = "requires two copied MP4s and local ffmpeg; explicit R109_MEDIA_DIR"]
fn real_media_authenticated_pair() {
    crate::shared_memory::FILE_FIXTURE.store(true, std::sync::atomic::Ordering::Relaxed);
    let dir = std::path::PathBuf::from(std::env::var_os("R109_MEDIA_DIR").expect("R109_MEDIA_DIR"));
    let run_id = json!(id());
    let evidence = dir.join(format!("pair-{}", run_id.as_str().unwrap()));
    fs::create_dir(&evidence).unwrap();
    exercise(&dir.join("first.mp4"), &evidence.join("first"));
    exercise(&dir.join("second.mp4"), &evidence.join("second"));
    eprintln!("R109_PAIR_RUN_DIR={}", evidence.display());
}
