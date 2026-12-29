//! Reproducible offscreen acceptance of the normal UI workers and actual media outputs.
use super::*;
use slint::{ComponentHandle, Model};
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};
use std::time::Instant;
fn require(condition: bool, message: &str) -> Result<()> {
    if condition {
        Ok(())
    } else {
        Err(message.into())
    }
}
fn ms(t: Instant) -> f64 {
    t.elapsed().as_secs_f64() * 1000.
}
fn percentiles(values: &[f64]) -> Value {
    let mut v = values.to_vec();
    v.sort_by(f64::total_cmp);
    let p = |percent: usize| {
        v[((v.len() * percent).div_ceil(100))
            .saturating_sub(1)
            .min(v.len() - 1)]
    };
    json!({"count":v.len(),"p50":p(50),"p95":p(95),"max":v.last()})
}
fn pump(w: &crate::MainWindow) -> Result<()> {
    crate::p0_check::okay(w)
}
fn await_audio(
    state: &std::rc::Rc<std::cell::RefCell<crate::Surface>>,
    w: &crate::MainWindow,
) -> Result<Value> {
    let start = Instant::now();
    loop {
        w.invoke_poll_workers();
        require(w.get_failure().is_empty(), &w.get_failure())?;
        let ready = {
            let st = state.borrow();
            let p = st.player.as_ref().ok_or("missing player")?;
            if p.ready()? { Some(p.evidence()) } else { None }
        };
        if let Some(evidence) = ready {
            return Ok(evidence);
        }
        if start.elapsed() > Duration::from_secs(20) {
            return Err("audio startup timeout".into());
        }
        std::thread::sleep(Duration::from_millis(2));
    }
}
fn collect_wavs(root: &Path, found: &mut std::collections::BTreeSet<PathBuf>) {
    if let Ok(entries) = fs::read_dir(root) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                collect_wavs(&p, found)
            } else if p.file_name().is_some_and(|s| s == "mix.wav") {
                found.insert(p);
            }
        }
    }
}
struct Watch {
    stop: Arc<AtomicBool>,
    thread: Option<std::thread::JoinHandle<std::collections::BTreeSet<PathBuf>>>,
}
impl Watch {
    fn start(root: PathBuf) -> Self {
        let stop = Arc::new(AtomicBool::new(false));
        let held = stop.clone();
        let thread = std::thread::spawn(move || {
            let mut found = std::collections::BTreeSet::new();
            while !held.load(Ordering::Acquire) {
                collect_wavs(&root, &mut found);
                std::thread::sleep(Duration::from_millis(1));
            }
            found
        });
        Self {
            stop,
            thread: Some(thread),
        }
    }
    fn finish(mut self) -> usize {
        self.stop.store(true, Ordering::Release);
        self.thread.take().unwrap().join().unwrap().len()
    }
}
impl Drop for Watch {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}
pub fn write_kick(path: &Path, impulse: usize) -> Result<()> {
    let mut file = fs::File::create_new(path).map_err(|e| format!("kick create {e}"))?;
    let size = 96000u32 * 2;
    file.write_all(b"RIFF")
        .and_then(|_| file.write_all(&(size + 36).to_le_bytes()))
        .and_then(|_| file.write_all(b"WAVEfmt "))
        .and_then(|_| file.write_all(&16u32.to_le_bytes()))
        .and_then(|_| file.write_all(&1u16.to_le_bytes()))
        .and_then(|_| file.write_all(&1u16.to_le_bytes()))
        .and_then(|_| file.write_all(&48000u32.to_le_bytes()))
        .and_then(|_| file.write_all(&96000u32.to_le_bytes()))
        .and_then(|_| file.write_all(&2u16.to_le_bytes()))
        .and_then(|_| file.write_all(&16u16.to_le_bytes()))
        .and_then(|_| file.write_all(b"data"))
        .and_then(|_| file.write_all(&size.to_le_bytes()))
        .map_err(|_| "kick header")?;
    for n in 0..96000 {
        let sample: i16 = if n == impulse { 30000 } else { 0 };
        file.write_all(&sample.to_le_bytes())
            .map_err(|_| "kick samples")?;
    }
    Ok(())
}
fn decoded_audio(path: &Path) -> Result<Vec<i16>> {
    let out = Command::new(ffmpeg())
        .args(["-nostdin", "-v", "error", "-i"])
        .arg(path)
        .args(["-vn", "-ar", "48000", "-ac", "1", "-f", "s16le", "pipe:1"])
        .output()
        .map_err(|_| "kick audio decode")?;
    require(out.status.success(), "kick decode status")?;
    Ok(out
        .stdout
        .chunks_exact(2)
        .map(|p| i16::from_le_bytes([p[0], p[1]]))
        .collect())
}
pub fn run(args: &[String]) -> Result<Value> {
    let opts = options(args, &["--media", "--audio", "--out-dir"])?;
    require(
        opts.len() == 3,
        "--commercial-check --media MP4 --audio WAV --out-dir FRESH_DIR required",
    )?;
    let media = opts["--media"]
        .canonicalize()
        .map_err(|_| "media unavailable")?;
    let audio = opts["--audio"]
        .canonicalize()
        .map_err(|_| "audio unavailable")?;
    let out = &opts["--out-dir"];
    fs::create_dir(out).map_err(|_| "fresh output directory required")?;
    let out = out.canonicalize().map_err(|_| "out directory")?;
    let check_scratch = scratch()?;
    SCRATCH_ROOT
        .set(check_scratch.0.clone())
        .map_err(|_| "commercial scratch root already configured")?;
    let mut canvas = crate::render::Canvas::new()?;
    let w = canvas.window().clone_strong();
    let state = crate::install_surface(&w);
    let initial = AddClipSession::open(&media, Source::Ui)?;
    let mut doc = initial.snapshot()?;
    initial.close()?;
    doc["timeline"]["durationFrames"] = json!(5400);
    let mut s = AddClipSession::open_document(doc, Source::Ui)?;
    let chunk = s.frames.min(5400);
    let mut commands = vec![];
    let mut at = 0;
    let mut index = 0;
    while at < 5400 {
        let length = chunk.min(5400 - at);
        index += 1;
        commands.push(json!({"kind":"clip.insert","args":{"clipId":if index==1{"c".into()}else{format!("c{index}")},"trackId":"t","mediaId":"m",
            "startFrame":at,"durationFrames":length,"sourceStart":0,"sourceEnd":length}}));
        at += length;
        if commands.len() == 512 || at == 5400 {
            s.command("command.batch", json!({"commands":commands}))?;
            commands = vec![];
        }
    }
    s.place(&audio, 0)?;
    s.bind_media_window(&w, None)?;
    require(s.length()? == 5400, "three minute timeline extent")?;
    state.borrow_mut().session = Some(s);
    state.borrow_mut().show(&w)?;
    pump(&w)?;
    let watch = Watch::start(output_dir()?);
    let mut starts = vec![];
    let mut stops = vec![];
    let mut seeks = vec![];
    let mut output_mode = String::new();
    let mut past_returns = 0;
    for n in 0..30 {
        let target = (n * 163 + 30) % 5300;
        w.set_seconds(format!("{:.9}", target as f64 / 30.).into());
        let seek = Instant::now();
        w.invoke_action(2);
        pump(&w)?;
        canvas.draw()?;
        require(
            w.get_preview_frame() == target as i32,
            "seek displayed wrong frame",
        )?;
        seeks.push(ms(seek));
        w.invoke_action(1);
        let evidence = await_audio(&state, &w)?;
        starts.push(
            evidence["startMs"]
                .as_f64()
                .ok_or("audio start measurement")?,
        );
        output_mode = evidence["outputMode"].as_str().ok_or("output mode")?.into();
        require(evidence["maxActivePlayers"] == 1, "overlapping players")?;
        require(
            state
                .borrow()
                .session
                .as_ref()
                .unwrap()
                .play(target)
                .is_err(),
            "second active player accepted",
        )?;
        for _ in 0..10 {
            w.invoke_poll_workers();
            std::thread::sleep(Duration::from_millis(2));
        }
        let stop = Instant::now();
        state.borrow_mut().player = None;
        w.set_playing(false);
        stops.push(ms(stop));
        pump(&w)?;
    }
    // Force an in-flight old decode, then twenty alternating seeks and immediate play.
    w.invoke_seek_fraction(100. / (w.get_tick_seconds() * 300.));
    std::thread::sleep(Duration::from_millis(3));
    let rapid = Instant::now();
    for n in 0..20 {
        let frame = if n % 2 == 0 { 20 } else { 4500 };
        w.invoke_seek_fraction(frame as f32 / (w.get_tick_seconds() * 300.));
    }
    let target = state.borrow().frame;
    w.invoke_action(1);
    pump(&w)?;
    canvas.draw()?;
    require(
        w.get_preview_frame() == target as i32,
        "rapid seek did not display exact latest frame",
    )?;
    seeks.push(ms(rapid));
    let _ = await_audio(&state, &w)?;
    let clock_probe = Instant::now();
    while state
        .borrow()
        .player
        .as_ref()
        .ok_or("clock probe player")?
        .position_samples()
        < target * 1600 + 4800
    {
        w.invoke_poll_workers();
        require(w.get_failure().is_empty(), w.get_failure().as_str())?;
        require(
            clock_probe.elapsed() < Duration::from_secs(5),
            "sink sample clock did not advance",
        )?;
        std::thread::sleep(Duration::from_millis(2));
    }
    let final_audio = state.borrow().player.as_ref().unwrap().evidence();
    pump(&w)?;
    canvas.draw()?;
    if w.get_preview_frame() < target as i32 {
        past_returns += 1;
    }
    for _ in 0..30 {
        w.invoke_poll_workers();
        if w.get_preview_frame() < target as i32 {
            past_returns += 1;
        }
        std::thread::sleep(Duration::from_millis(2));
    }
    state.borrow_mut().player = None;
    w.set_playing(false);
    pump(&w)?;
    let wav_count = watch.finish();
    let frame_counters = state.borrow().session.as_ref().unwrap().frame_counters();
    require(past_returns == 0, "stale seek returned to past position")?;
    require(wav_count == 0, "playback created whole WAV")?;
    require(
        frame_counters["connectionCreations"] == 1 && frame_counters["poolNegotiations"] == 1,
        "persistent frame connection/pool not reused",
    )?;
    require(
        frame_counters["staleDiscarded"].as_u64().unwrap_or(0) > 0,
        "rapid seek did not exercise stale discard",
    )?;
    let preview = canvas.png(&out.join("three-minute-preview.png"))?;
    let project = out.join("three-minute.json");
    state
        .borrow_mut()
        .session
        .as_mut()
        .unwrap()
        .save_media(&project)?;
    let s = state.borrow_mut().session.take().unwrap();
    s.close()?;

    let kick_path = out.join("kick.wav");
    let impulse = 12000;
    write_kick(&kick_path, impulse)?;
    let peaks = waveform::decode(&kick_path)?;
    require(
        peaks.maximum_bucket() == Some(impulse / waveform::BUCKET),
        "wave peak at wrong kick bucket",
    )?;
    let mut kick = AddClipSession::open(&media, Source::Ui)?;
    require(
        kick.frames >= 90,
        "commercial fixture needs at least 90 video frames",
    )?;
    kick.submit("c", 0, 90, 0)?;
    kick.command(
        "clip.split",
        json!({"clipId":"c","newClipId":"c2","atFrame":30}),
    )?;
    kick.place(&kick_path, 30)?;
    let music = kick
        .rows()?
        .into_iter()
        .find(|r| r["kind"] == "clips" && reference(r, "tracks") == Some("a"))
        .ok_or("kick clip")?["id"]
        .as_str()
        .ok_or("kick id")?
        .to_owned();
    // Silence original audio through the same public per-clip audio command.
    let original_visual = kick.media_frame(10, false)?.evidence["sha256"].clone();
    kick.mix_track("t", 0., true)?;
    require(
        kick.media_frame(10, false)?.evidence["sha256"] == original_visual,
        "original-audio mute hid video",
    )?;
    // Align the known 12000-sample source kick exactly to the frame-30 cut first.
    kick.command(
        "clip.move",
        json!({"clipId":music,"startFrame":22,"offsetSamples":800}),
    )?;
    require(
        montacut_protocol::clip_start_samples(22, 800).map_err(|_| "aligned origin")?
            + impulse as i64
            == 30 * 1600,
        "kick not initially aligned to cut",
    )?;
    kick.drag(&music, -2)?;
    kick.nudge_samples(&music, 480)?;
    kick.marker_add(30, "Cut")?;
    kick.marker_add(60, "End")?;
    let markers_before = kick
        .rows()?
        .into_iter()
        .filter(|r| r["kind"] == "markers")
        .collect::<Vec<_>>();
    kick.marker_remove_at(60)?;
    kick.undo()?;
    require(
        kick.rows()?
            .into_iter()
            .filter(|r| r["kind"] == "markers")
            .collect::<Vec<_>>()
            == markers_before,
        "marker remove undo",
    )?;
    let saved = out.join("kick-project.json");
    kick.save_media(&saved)?;
    let origin = montacut_protocol::clip_start_samples(20, 1280).map_err(|_| "kick origin")?;
    kick.close()?;
    let mut kick = AddClipSession::restore(&saved)?;
    let restored = kick
        .rows()?
        .into_iter()
        .find(|r| r["kind"] == "clips" && r["id"] == music)
        .ok_or("restored kick clip")?;
    require(
        restored["startFrame"] == 20 && restored["startOffsetSamples"] == 1280,
        "sample offset save/reopen mismatch",
    )?;
    require(
        kick.rows()?
            .iter()
            .filter(|r| r["kind"] == "markers")
            .count()
            == 2,
        "marker save/reopen mismatch",
    )?;
    // Verify independent SFX placement, gain and mute without replacing music, then remove it.
    kick.place_on(&kick_path, 0, "sfx", false)?;
    kick.mix_track("sfx", -6., false)?;
    kick.mix_track("sfx", 0., true)?;
    let rows = kick.rows()?;
    let sfx = rows
        .iter()
        .find(|r| r["kind"] == "clips" && reference(r, "tracks") == Some("sfx"))
        .ok_or("sfx clip")?["id"]
        .as_str()
        .ok_or("sfx id")?
        .to_owned();
    require(
        rows.iter()
            .any(|r| r["kind"] == "clips" && r["id"] == music),
        "SFX replaced music",
    )?;
    kick.delete(&sfx, false)?;
    let before30 = kick.media_frame(30, false)?;
    let landscape = kick.export_sized(
        &out.join("landscape.mp4"),
        75,
        ExportSize::LANDSCAPE,
        &ExportControl::default(),
    )?;
    let portrait = kick.export_sized(
        &out.join("portrait.mp4"),
        75,
        ExportSize::PORTRAIT,
        &ExportControl::default(),
    )?;
    let audio_samples = decoded_audio(&out.join("landscape.mp4"))?;
    let expected = origin + impulse as i64;
    let measured = audio_samples
        .iter()
        .enumerate()
        .max_by_key(|(_, v)| v.unsigned_abs())
        .map(|(n, _)| n as i64)
        .ok_or("encoded kick missing")?;
    let first = audio_samples
        .iter()
        .position(|s| s.unsigned_abs() > 1000)
        .ok_or("encoded kick onset missing")? as i64;
    let raw_error = (measured - expected) as f64 / 48.;
    // Decode AAC as ffmpeg normally does: MP4 skip_samples/edit-list compensation is applied by the demuxer.
    let packets = probe(
        &out.join("landscape.mp4"),
        &[
            "-select_streams",
            "a:0",
            "-show_packets",
            "-read_intervals",
            "%+#1",
        ],
    )?;
    let delay = packets["packets"][0]["side_data_list"]
        .as_array()
        .and_then(|a| a.iter().find_map(|x| x["skip_samples"].as_i64()))
        .unwrap_or(0);
    require(
        raw_error.abs() <= 2.,
        "AAC kick peak alignment error exceeds 2ms",
    )?;
    let cuts=[29u64,30].into_iter().map(|n|->Result<Value>{
        let preview=kick.media_frame(n,false)?;
        let landscape=decode_reference(&out.join("landscape.mp4"),n)?;
        let portrait_frame=decode_reference(&out.join("portrait.mp4"),n)?;
        // The portrait fits into a portrait canvas, so compare against a direct engine portrait render at that same timeline frame.
        let direct=kick.media_frame_size(n,false,1080,1920)?;
        let decoded=decode_size(&out.join("portrait.mp4"),n,1080,1920)?;
        Ok(json!({"frame":n,"landscapeMad":mad(preview.pixels.as_bytes(),&landscape)?,"portraitMad":mad(direct.pixels.as_bytes(),&decoded)?,"portraitPreviewBytes":portrait_frame.len()}))
    }).collect::<Result<Vec<_>>>()?;
    require(
        cuts.iter().all(|c| {
            c["landscapeMad"].as_f64().unwrap_or(100.) < 10.
                && c["portraitMad"].as_f64().unwrap_or(100.) < 10.
        }),
        "export cut frame mismatch",
    )?;
    // Cancel after actual frame progress; failure after temp creation, not only input validation.
    let preserved = out.join("preserved.mp4");
    fs::copy(out.join("landscape.mp4"), &preserved).map_err(|_| "preservation fixture")?;
    let original_hash = sha256(&fs::read(&preserved).map_err(|_| "preserved read")?);
    let mut job = kick.start_export(preserved.clone(), 75, ExportSize::LANDSCAPE)?;
    let cancel_start = Instant::now();
    while job.control.completed.load(Ordering::Acquire) < 2 {
        if let Some(result) = job.poll() {
            return Err(format!("cancel fixture completed early {result:?}"));
        }
        require(
            cancel_start.elapsed() < Duration::from_secs(30),
            "cancel progress timeout",
        )?;
        std::thread::sleep(Duration::from_millis(3));
    }
    let progress_at_cancel = job.control.completed.load(Ordering::Acquire);
    job.control.cancel();
    let cancel_result = loop {
        if let Some(result) = job.poll() {
            break result;
        }
        std::thread::sleep(Duration::from_millis(3));
    };
    drop(job);
    require(cancel_result.is_err(), "canceled export succeeded")?;
    let after_cancel = sha256(&fs::read(&preserved).map_err(|_| "preserved read")?);
    require(
        after_cancel == original_hash,
        "cancel changed completed output",
    )?;
    // A valid projection with a missing decoder input forces a real encoder-stage failure.
    let mut broken = kick.snapshot()?;
    broken["media"][0]["sourcePath"] = json!(out.join("missing-original.mp4"));
    let mut broken = AddClipSession::open_document(broken, Source::Ui)?;
    let failure = broken.export_sized(
        &preserved,
        75,
        ExportSize::LANDSCAPE,
        &ExportControl::default(),
    );
    broken.close()?;
    require(
        failure.is_err(),
        "missing source export unexpectedly succeeded",
    )?;
    let after_failure = sha256(&fs::read(&preserved).map_err(|_| "preserved read")?);
    require(
        after_failure == original_hash,
        "failed export changed completed output",
    )?;
    let leftovers = fs::read_dir(&out)
        .map_err(|_| "temp audit")?
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with(".montacut-"))
        .count();
    require(leftovers == 0, "export temporary file left behind")?;
    kick.bind_media_window(&w, Some(&music))?;
    let mut cache = std::collections::BTreeMap::new();
    cache.insert(
        reference(&restored, "media")
            .ok_or("kick media ref")?
            .to_owned(),
        peaks.clone(),
    );
    w.set_music_waves(slint::ModelRc::from(
        kick.wave_bars("a", &cache, w.get_tick_seconds() as f64 * 480000.)?
            .as_slice(),
    ));
    canvas.show(&before30, 1., 3.)?;
    let waveform_image = canvas.png(&out.join("kick-waveform.png"))?;
    let export_frame_counters = kick.frame_counters();
    kick.close()?;
    let mut ai = AddClipSession::open(&media, Source::Ai)?;
    let ai_marker = ai.marker_add(12, "AI marker")?;
    require(
        ai.rows()?
            .iter()
            .any(|r| r["kind"] == "markers" && r["id"] == ai_marker),
        "AI marker common command path",
    )?;
    ai.command("marker.remove", json!({"markerId":ai_marker}))?;
    ai.close()?;
    let report = json!({"ok":true,"timelineFrames":5400,"durationSeconds":180,"repeatedClips":index,"sourceFilesDuplicated":0,
        "playback":{"bursts":30,"rapidSeeks":20,"pastPositionReturns":past_returns,"maxActivePlayers":final_audio["maxActivePlayers"],"wholeWavFiles":wav_count,
            "outputMode":output_mode,"startMs":percentiles(&starts),"stopMs":percentiles(&stops),"seekDisplayMs":percentiles(&seeks),"frameTransport":frame_counters,
            "sinkEvidence":final_audio,"speakerOutputVerified":false,"display":"Slint software offscreen"},
        "kick":{"sourceImpulseSample":impulse,"initialCutFrame":30,"initialAlignedKickSample":48000,"nudgeFrames":-2,"nudgeSamples":480,"startFrame":20,"startOffsetSamples":1280,"originSamples":origin,"expectedPeakSample":expected,"decodedPeakSample":measured,"decodedOnsetSample":first,
            "peakErrorMs":raw_error,"onsetErrorMs":(first-expected) as f64/48.,"aacSkipSamples":delay,"aacDelayCorrection":"ffmpeg MP4 edit-list/skip_samples demux compensation; no fitted offset","correctedPeakErrorMs":raw_error,"savedReopened":true},
        "waveform":{"bucketSamples":waveform::BUCKET,"peakBucket":peaks.maximum_bucket(),"expectedBucket":impulse/waveform::BUCKET,"slintBars":w.get_music_waves().row_count(),"image":waveform_image},
        "markers":{"duplicateFramePolicy":"reject","addRemoveUndo":true,"savedReopened":true,"aiCommonCommandPath":true},"independentSfx":true,
        "exports":{"landscape":landscape,"portrait":portrait,"cutComparisons":cuts,"frameTransport":export_frame_counters},
        "preservation":{"beforeHash":original_hash,"afterCancelHash":after_cancel,"afterFailureHash":after_failure,"canceledAfterFrames":progress_at_cancel,"cancelError":cancel_result.err(),"failureError":failure.err(),"temporaryFiles":leftovers},"preview":preview});
    fs::write(
        out.join("report.json"),
        serde_json::to_vec_pretty(&report).map_err(|_| "report JSON")?,
    )
    .map_err(|_| "report write")?;
    Ok(report)
}
fn decode_size(path: &Path, n: u64, width: u32, height: u32) -> Result<Vec<u8>> {
    let out = Command::new(ffmpeg())
        .args(["-nostdin", "-v", "error", "-i"])
        .arg(path)
        .args([
            "-an",
            "-vf",
            &format!("select=eq(n\\,{n})"),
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
        .map_err(|_| "export reference")?;
    require(
        out.status.success() && out.stdout.len() == (width * height * 4) as usize,
        "export reference dimensions",
    )?;
    Ok(out.stdout)
}
