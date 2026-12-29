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
        w.set_source(inputs[0].to_string_lossy().as_ref().into());
        w.set_sound(opts["--audio"].to_string_lossy().as_ref().into());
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
        w.set_sound(args[4].as_str().into());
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
    let mut saved_hash = None;
    if resume {
        let marker = Path::new(w.get_project().as_str()).with_extension("run-through.sha256");
        saved_hash = Some(
            std::fs::read_to_string(marker).map_err(|e| format!("saved run-through marker {e}"))?,
        );
    }
    for (step, action) in actions.iter().copied().enumerate() {
        if action == 0 {
            w.set_source(inputs[imports].to_string_lossy().as_ref().into());
            imports += 1;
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
        wait(&w)?;
        require(
            state.borrow().last == Some(action),
            "surface callback missing",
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
            0 => require(clips == imports, "import clip count")?,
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
            3 => require(w.get_audio_blocks().row_count() == 1, "music placement")?,
            11 => require(
                dirty && clips == initial_clips + 1,
                "split after import/resume",
            )?,
            5 => {
                require(!dirty, "save stayed dirty")?;
                saved_hash = Some(hash.clone());
                if !surface && !resume {
                    std::fs::write(
                        Path::new(w.get_project().as_str()).with_extension("run-through.sha256"),
                        &hash,
                    )
                    .map_err(|_| "run-through save marker")?;
                }
            }
            6 => require(
                !dirty && saved_hash.as_ref() == Some(&hash),
                "resume saved timeline mismatch",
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
    let mut st = state.borrow_mut();
    st.player = None;
    let connections = st.session.as_ref().ok_or("session")?.frame_counters();
    if let Some(session) = st.session.take() {
        session.close()?;
    }
    Ok(
        json!({"ok":true,"mode":mode,"steps":evidence,"frameTransport":connections,"image":image,"screenCapture":false,"display":"Slint software offscreen"}),
    )
}
