//! Legacy surface/run-through scenarios now drive the same async callbacks offscreen.
use crate::*;
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    time::{Duration, Instant},
};
type Check<T> = Result<T, String>;
fn require(ok: bool, message: &str) -> Check<()> {
    if ok { Ok(()) } else { Err(message.into()) }
}
fn marker_path(project: &Path) -> PathBuf {
    let mut name = project.as_os_str().to_owned();
    name.push(".run-through.json");
    name.into()
}

// Publish the pair together, including after edits made in a resumed session.
fn write_save_marker(project: &Path, snapshot: &str, timeline: &str) -> Check<()> {
    use std::{fs, io::Write};
    let path = marker_path(project);
    let temporary = path.with_extension(format!("{}.tmp", std::process::id()));
    let mut file = fs::File::create_new(&temporary).map_err(|e| format!("marker create {e}"))?;
    let data = json!({"snapshot": snapshot, "timelineHash": timeline}).to_string();
    file.write_all(data.as_bytes())
        .and_then(|_| file.sync_all())
        .and_then(|_| fs::rename(&temporary, path))
        .map_err(|e| {
            let _ = fs::remove_file(temporary);
            format!("marker publish {e}")
        })
}

fn read_save_marker(project: &Path) -> Check<(Option<String>, String)> {
    use std::{fs, io::ErrorKind};
    let (snapshot, hash) = match fs::read(marker_path(project)) {
        Ok(bytes) => {
            let data: Value = serde_json::from_slice(&bytes).map_err(|e| format!("marker JSON {e}"))?;
            let snapshot = data["snapshot"].as_str().ok_or("missing snapshot")?;
            let timeline = data["timelineHash"].as_str().ok_or("missing timeline hash")?;
            (Some(snapshot.to_owned()), timeline.to_owned())
        }
        Err(e) if e.kind() == ErrorKind::NotFound => {
            // Pre-watch130 runs only recorded the timeline. Never downgrade
            // malformed or unreadable evidence to this legacy check.
            let hash = fs::read_to_string(project.with_extension("run-through.sha256"))
                .map_err(|e| format!("saved run-through marker {e}"))?;
            let snapshot = match fs::read_to_string(project.with_extension("run-through.snapshot")) {
                Ok(value) => Some(value),
                Err(e) if e.kind() == ErrorKind::NotFound => None,
                Err(e) => return Err(format!("saved snapshot {e}")),
            };
            (snapshot, hash)
        }
        Err(e) => return Err(format!("saved run-through marker {e}")),
    };
    if let Some(expected) = &snapshot {
        let bytes = fs::read(project).map_err(|e| format!("resume project {e}"))?;
        require(montacut_protocol::sha256(&bytes) == *expected, "resume snapshot mismatch")?;
    }
    Ok((snapshot, hash))
}

fn wait(w: &MainWindow) -> Check<()> {
    p0_check::okay(w)
}
fn play_frames(w: &MainWindow, state: &std::rc::Rc<std::cell::RefCell<Surface>>) -> Check<()> {
    let begin = Instant::now();
    while state.borrow().playing_hashes.len() < 2 {
        w.invoke_poll_workers();
        require(w.get_failure().is_empty(), w.get_failure().as_str())?;
        if begin.elapsed() > Duration::from_secs(8) {
            return Err("playback did not apply two distinct engine frames".into());
        }
        std::thread::sleep(Duration::from_millis(3));
    }
    Ok(())
}
pub fn run(args: &[String]) -> Check<Value> {
    let mode = args
        .first()
        .map(String::as_str)
        .ok_or("surface check mode")?;
    let resume = mode == "--run-through-resume";
    let surface = mode == "--surface-check";
    let mut canvas = render::Canvas::new()?;
    let w = canvas.window().clone_strong();
    let state = install_surface(&w);
    state.borrow_mut().capture_frames = true;
    // The surface must start connected to a real empty engine project:
    // no import has happened, yet the session, status and bin are live.
    require(state.borrow().session.is_some(), "engine session not connected at startup")?;
    require(w.get_engine_connected(), "engine status not connected at startup")?;
    require(w.get_media_assets().row_count() == 0, "media bin not empty at startup")?;
    require(w.get_failure().is_empty(), "error banner at clean startup")?;
    require(!w.get_dirty(), "empty project dirty at startup")?;
    require(w.get_position().as_str() == "00:00:00.000", "position format at startup")?;
    require(!w.get_has_clips(), "transport enabled with no clips at startup")?;
    require(
        w.get_engine_status().contains(w.get_words().row_data(42).unwrap_or_default().as_str()),
        "engine status line does not report the connection",
    )?;
    let mut inputs = Vec::new();
    let mut screenshot = None;
    if surface {
        let opts = preview::options(&args[1..], &["--media", "--audio", "--out-dir"])?;
        require(
            opts.len() == 3,
            "usage: --surface-check --media MP4 --audio WAV --out-dir FRESH_DIR",
        )?;
        let out = opts["--out-dir"].clone();
        std::fs::create_dir(&out).map_err(|_| "fresh surface output directory required")?;
        inputs.push(opts["--media"].clone());
        inputs.push(opts["--audio"].clone());
        w.set_project(out.join("project.json").to_string_lossy().as_ref().into());
        w.set_output(out.join("output.mp4").to_string_lossy().as_ref().into());
        screenshot = Some(out.join("surface.png"));
    } else if resume {
        require(
            args.len() == 3,
            "usage: --run-through-resume PROJECT OUTPUT",
        )?;
        w.set_project(args[1].as_str().into());
        w.set_output(args[2].as_str().into());
    } else {
        require(
            args.len() == 6,
            "usage: --run-through-check A B C AUDIO PROJECT",
        )?;
        inputs = args[1..4].iter().map(PathBuf::from).collect();
        inputs.push(PathBuf::from(&args[4]));
        w.set_project(args[5].as_str().into());
    }
    let actions: &[i32] = if surface {
        &[0, 1, 1, 2, 11, 12, 13, 3, 1, 1, 4, 5, 6, 11]
    } else if resume {
        &[6, 11, 5, 4]
    } else {
        &[0, 0, 0, 1, 1, 2, 11, 12, 13, 2, 3, 1, 1, 5]
    };
    let mut evidence = vec![];
    let mut imports = 0;
    let mut initial_clips = 0;
    let project = PathBuf::from(w.get_project().as_str());
    let mut saved_hash = None;
    if resume {
        let (snapshot, hash) = read_save_marker(&project)?;
        state.borrow_mut().saved = snapshot.map(|file| (file, hash.clone()));
        saved_hash = Some(hash);
    }
    for (step, action) in actions.iter().copied().enumerate() {
        if action == 0 {
            w.set_source(inputs[imports].to_string_lossy().as_ref().into());
            imports += 1;
        }
        if action == 3 {
            // Test-only legacy input, set right before its single use.
            w.set_sound(inputs[inputs.len() - 1].to_string_lossy().as_ref().into());
        }
        if action == 2 {
            w.set_seconds(
                if surface {
                    "1"
                } else if step == 5 {
                    "12"
                } else {
                    "3"
                }
                .into(),
            );
        }
        if action == 11 {
            let rows = state
                .borrow()
                .session
                .as_ref()
                .ok_or("split session")?
                .rows()?;
            let clips = preview::engine_media::video_rows(&rows);
            initial_clips = clips.len();
            let clip = clips.last().ok_or("split clip")?;
            let frame = clip["startFrame"].as_u64().ok_or("split start")?
                + clip["durationFrames"].as_u64().ok_or("split duration")? / 2;
            w.invoke_seek_fraction(frame as f32 / (w.get_tick_seconds() * 300.));
            wait(&w)?;
        }
        if action == 1 && !w.get_playing() {
            state.borrow_mut().playing_hashes.clear();
        }
        let was_playing = w.get_playing();
        w.invoke_action(action);
        p0_check::wait_for_surface(&w, || {
            state.borrow().export.as_ref().map(|job| job.control.progress()).unwrap_or_default()
        })?;
        require(
            state.borrow().last == Some(action),
            "surface callback missing",
        )?;
        require(
            w.get_source().is_empty() && w.get_sound().is_empty(),
            "test inputs not cleared after use",
        )?;
        if action == 1 {
            require(w.get_playing() != was_playing, "play/pause toggle failed")?;
            if w.get_playing() {
                play_frames(&w, &state)?;
            } else {
                require(state.borrow().player.is_none(), "stop left active player")?;
            }
        }
        let st = state.borrow();
        let session = st.session.as_ref().ok_or("surface session")?;
        let rows = session.rows()?;
        let dirty = rows[3]["dirty"].as_bool().ok_or("dirty flag")?;
        let hash = session.hash()?;
        let clips = w.get_video_blocks().row_count();
        match action {
            0 => require(
                clips == imports && w.get_media_assets().row_count() == imports,
                "import clip/media-bin count",
            )?,
            2 => require(
                st.frame
                    == if surface {
                        30
                    } else if step == 5 {
                        360
                    } else {
                        90
                    },
                "seek frame mismatch",
            )?,
            3 => require(
                w.get_audio_blocks().row_count() == 1
                    && w.get_media_assets().row_count() == imports + 1,
                "music placement/media-bin count",
            )?,
            11 => require(
                dirty && clips == initial_clips + 1,
                "split after import/resume",
            )?,
            5 => {
                require(!dirty, "save stayed dirty")?;
                saved_hash = Some(hash.clone());
                if !surface {
                    let (snapshot, timeline) = st.saved.as_ref().ok_or("missing save evidence")?;
                    require(timeline == &hash, "save timeline mismatch")?;
                    write_save_marker(&project, snapshot, timeline)?;
                }
            }
            6 => require(
                !dirty && saved_hash.as_ref() == Some(&hash)
                    && w.get_media_assets().row_count() >= 1,
                "resume saved timeline/media-bin mismatch",
            )?,
            4 => require(
                st.last_export.as_ref().is_some_and(|r| {
                    r["bytes"].as_u64().unwrap_or(0) > 0
                        && r["ffprobe"]["streams"]
                            .as_array()
                            .is_some_and(|s| s.iter().any(|r| r["codec_name"] == "h264"))
                }),
                "export not verified complete",
            )?,
            _ => (),
        }
        evidence.push(json!({"step":step,"action":action,"frame":st.frame,"displayedFrame":w.get_preview_frame(),"clips":clips,"dirty":dirty,"timelineHash":hash,"distinctFrames":st.playing_hashes.len(),"detail":if action==4{st.last_export.clone()}else{None}}));
    }
    canvas.draw()?;
    let image = screenshot.map(|p| canvas.png(&p)).transpose()?;
    // Register-only import probe: a bogus file fails with a reason, the good
    // file lands in the Media Bin, and the timeline does not change until
    // the explicit bin placement action runs.
    let probe = if surface {
        let before_assets = w.get_media_assets().row_count();
        let before_clips = w.get_video_blocks().row_count();
        let bogus = Path::new(w.get_project().as_str())
            .parent().ok_or("probe dir")?.join("bogus.txt");
        std::fs::write(&bogus, b"not media").map_err(|_| "probe file")?;
        let report = state.borrow_mut().session.as_mut().ok_or("probe session")?
            .import_paths(&[bogus, inputs[0].clone()]);
        require(report.added.len() == 1 && report.failures.len() == 1,
            "partial import report mismatch")?;
        state.borrow_mut().sync(&w)?;
        require(w.get_media_assets().row_count() == before_assets + 1,
            "bin did not gain the registered asset")?;
        require(w.get_video_blocks().row_count() == before_clips,
            "register-only import changed the timeline")?;
        w.set_selected_media(report.added[0].0.as_str().into());
        w.invoke_action(60);
        wait(&w)?;
        require(w.get_video_blocks().row_count() == before_clips + 1,
            "bin append did not place the asset")?;
        require(w.get_media_assets().row_count() == before_assets + 1,
            "placement duplicated the asset")?;
        Some(json!({"added":report.added.len(),"failed":report.failures.len(),
            "failure":report.failures[0].1,"placedClips":w.get_video_blocks().row_count()}))
    } else {
        None
    };
    let mut st = state.borrow_mut();
    st.player = None;
    let connections = st.session.as_ref().ok_or("session")?.frame_counters();
    if let Some(session) = st.session.take() {
        session.close()?;
    }
    Ok(
        json!({"ok":true,"mode":mode,"engineConnected":w.get_engine_connected(),"mediaAssets":w.get_media_assets().row_count(),"importProbe":probe,"steps":evidence,"frameTransport":connections,"image":image,"screenCapture":false,"display":"Slint software offscreen"}),
    )
}

#[test]
fn resume_marker_rejects_snapshot_drift_and_tracks_resaves() {
    use std::fs;
    let dir = std::env::temp_dir().join(format!("montacut-marker-{}", std::process::id()));
    fs::create_dir(&dir).unwrap();
    let project = dir.join("edit.json");
    assert_ne!(marker_path(&project), marker_path(&dir.join("edit.mcut")));
    let legacy = project.with_extension("run-through.sha256");
    fs::write(&legacy, "old").unwrap();
    assert_eq!(read_save_marker(&project).unwrap(), (None, "old".into()));
    fs::write(&project, b"first").unwrap();
    let first = montacut_protocol::sha256(b"first");
    fs::write(project.with_extension("run-through.snapshot"), &first).unwrap();
    assert_eq!(read_save_marker(&project).unwrap(), (Some(first.clone()), "old".into()));
    write_save_marker(&project, &first, "one").unwrap();
    fs::write(&project, b"second").unwrap();
    assert_eq!(read_save_marker(&project).unwrap_err(), "resume snapshot mismatch");
    let second = montacut_protocol::sha256(b"second");
    write_save_marker(&project, &second, "two").unwrap();
    assert_eq!(read_save_marker(&project).unwrap(), (Some(second), "two".into()));
    fs::write(marker_path(&project), "{}").unwrap();
    assert!(read_save_marker(&project).is_err());
    fs::remove_dir_all(dir).unwrap();
}
