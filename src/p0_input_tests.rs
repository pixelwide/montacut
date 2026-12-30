//! Actual Slint pointer and key dispatch without an engine listener.
use super::*;
use slint::{LogicalPosition, Model, ModelRc, platform::PointerEventButton};

fn pointer(w: &MainWindow, x: f32, y: f32, end_x: f32) {
    let position = LogicalPosition::new(x, y);
    w.window().dispatch_event(WindowEvent::PointerPressed {
        position,
        button: PointerEventButton::Left,
    });
    let position = LogicalPosition::new(end_x, y);
    w.window()
        .dispatch_event(WindowEvent::PointerMoved { position });
    w.window().dispatch_event(WindowEvent::PointerReleased {
        position,
        button: PointerEventButton::Left,
    });
}

#[test]
fn offscreen_timeline_input_contract() {
    let mut canvas = render::Canvas::new().unwrap();
    let w = canvas.window().clone_strong();
    let actions = Rc::new(RefCell::new(Vec::new()));
    let held = actions.clone();
    w.on_action(move |i| held.borrow_mut().push(i));
    let events = Rc::new(RefCell::new(Vec::<Value>::new()));
    let held = events.clone();
    let weak = w.as_weak();
    w.on_select_clip(move |id| {
        held.borrow_mut().push(json!(["select", id.as_str()]));
        if let Some(w) = weak.upgrade() {
            preview::engine_media::select_blocks(&w, Some(id.as_str()));
        }
    });
    let held = events.clone();
    w.on_seek_fraction(move |f| held.borrow_mut().push(json!(["seek", f])));
    let held = events.clone();
    w.on_move_clip(move |id, f| held.borrow_mut().push(json!(["move", id.as_str(), f])));
    let held = events.clone();
    w.on_trim_clip(move |id, edge, f| {
        held.borrow_mut()
            .push(json!(["trim", id.as_str(), edge.as_str(), f]))
    });
    w.set_video_blocks(ModelRc::from(
        [crate::Block {
            id: "test-clip".into(),
            selected: false,
            offset: 0.1,
            span: 0.2,
            caption: "test".into(),
        }]
        .as_slice(),
    ));
    canvas.draw().unwrap();
    let g = w.get_timeline_geometry();
    let x = g.row_data(0).unwrap();
    let y = g.row_data(1).unwrap();
    let width = g.row_data(2).unwrap();
    pointer(&w, x + width * 0.2, y + 20., x + width * 0.2);
    assert_eq!(
        events.borrow().as_slice(),
        &[json!(["select", "test-clip"])]
    );
    events.borrow_mut().clear();
    pointer(&w, x + width * 0.2, y + 20., x + width * 0.4);
    let got = events.borrow().clone();
    assert_eq!(got[0], json!(["select", "test-clip"]));
    assert_eq!(got[1][0], "move");
    assert!((got[1][2].as_f64().unwrap() - 0.2).abs() < 1e-5);
    events.borrow_mut().clear();
    pointer(&w, x + width * 0.1 + 2., y + 20., x + width * 0.1 + 12.);
    let got = events.borrow().clone();
    assert_eq!(got[1][0], "trim");
    assert_eq!(got[1][2], "start");
    assert!((got[1][3].as_f64().unwrap() - 10. / width as f64).abs() < 1e-5);
    events.borrow_mut().clear();
    pointer(&w, x + width * 0.3 - 2., y + 20., x + width * 0.3 - 12.);
    let got = events.borrow().clone();
    assert_eq!(got[1][0], "trim");
    assert_eq!(got[1][2], "end");
    assert!((got[1][3].as_f64().unwrap() + 10. / width as f64).abs() < 1e-5);
    // Fixed 8px handles used to consume the whole body below 17px.
    w.set_video_blocks(ModelRc::from([crate::Block {
        id: "short".into(),
        selected: false,
        offset: 0.1,
        span: 12. / width,
        caption: "short".into(),
    }].as_slice()));
    canvas.draw().unwrap();
    for (dx, action, edge) in [(2., "trim", "start"), (6., "move", ""), (10., "trim", "end")] {
        events.borrow_mut().clear();
        let at = x + width * 0.1 + dx;
        pointer(&w, at, y + 20., at + 20.);
        let got = events.borrow();
        assert_eq!(got.len(), 2, "{got:?}");
        assert_eq!(got[1][0], action);
        if action == "trim" {
            assert_eq!(got[1][2], edge);
        }
    }
    w.set_audio_blocks(ModelRc::from(
        [crate::Block {
            id: "audio-clip".into(),
            selected: false,
            offset: 0.1,
            span: 0.2,
            caption: "audio".into(),
        }]
        .as_slice(),
    ));
    canvas.draw().unwrap();
    for (start, end, kind, edge) in [
        (x + width * 0.2, x + width * 0.25, "move", None),
        (
            x + width * 0.1 + 2.,
            x + width * 0.1 + 12.,
            "trim",
            Some("start"),
        ),
        (
            x + width * 0.3 - 2.,
            x + width * 0.3 - 12.,
            "trim",
            Some("end"),
        ),
    ] {
        events.borrow_mut().clear();
        pointer(&w, start, y + 116., end);
        let got = events.borrow().clone();
        assert_eq!(got[0], json!(["select", "audio-clip"]));
        assert_eq!(got[1][0], kind);
        assert_eq!(got[1][1], "audio-clip");
        let fraction_index = if let Some(edge) = edge {
            assert_eq!(got[1][2], edge);
            3
        } else {
            2
        };
        assert!(
            (got[1][fraction_index].as_f64().unwrap() - (end - start) as f64 / width as f64).abs()
                < 1e-5
        );
    }
    events.borrow_mut().clear();
    pointer(&w, x + width * 0.75, y - 20., x + width * 0.75);
    pointer(&w, x + width * 0.9, y + 20., x + width * 0.9);
    let got = events.borrow().clone();
    assert_eq!(got.len(), 2);
    assert!((got[0][1].as_f64().unwrap() - 0.75).abs() < 1e-5);
    assert!((got[1][1].as_f64().unwrap() - 0.9).abs() < 1e-5);
    let cases = [
        ("s".into(), false, false, 11),
        (" ".into(), false, false, 1),
        (Key::Delete.into(), false, false, 14),
        (Key::Backspace.into(), false, true, 15),
        ("z".into(), true, false, 16),
        ("z".into(), true, true, 17),
        ("y".into(), true, false, 17),
        ("s".into(), true, false, 5),
        (Key::LeftArrow.into(), false, false, 18),
        (Key::RightArrow.into(), false, false, 19),
        (Key::LeftArrow.into(), false, true, 20),
        (Key::RightArrow.into(), false, true, 21),
        (Key::Home.into(), false, false, 22),
        (Key::End.into(), false, false, 23),
        ("[".into(), false, false, 24),
        ("]".into(), false, false, 25),
        (",".into(), false, false, 26),
        (".".into(), false, false, 27),
    ];
    for (text, control, shift, expected) in cases {
        actions.borrow_mut().clear();
        key(&w, text, control, shift);
        assert_eq!(actions.borrow().as_slice(), &[expected]);
    }
    for (text,shift,expected) in [(Key::LeftArrow,false,28),(Key::RightArrow,false,29),(Key::LeftArrow,true,30),(Key::RightArrow,true,31)] {
        actions.borrow_mut().clear();
        w.window().dispatch_event(WindowEvent::KeyPressed{text:Key::Alt.into()});
        key(&w,text.into(),false,shift);
        w.window().dispatch_event(WindowEvent::KeyReleased{text:Key::Alt.into()});
        assert_eq!(actions.borrow().as_slice(),&[expected]);
    }
    for (shift,expected) in [(false,32),(true,33)]{actions.borrow_mut().clear();key(&w,"m".into(),false,shift);assert_eq!(actions.borrow().as_slice(),&[expected]);}
    actions.borrow_mut().clear();key(&w,"n".into(),false,false);assert_eq!(actions.borrow().as_slice(),&[34]);
    // The only text input left is the seek-seconds field; typing there must
    // not leak into editor shortcuts. There are no path inputs anymore.
    actions.borrow_mut().clear();
    w.set_seconds("0".into());
    w.set_has_clips(true);
    canvas.draw().unwrap();
    pointer(&w, w.get_seconds_center(), w.get_seconds_center_y(), w.get_seconds_center());
    dispatch(&w, "s".into());
    dispatch(&w, " ".into());
    dispatch(&w, Key::Backspace.into());
    assert!(actions.borrow().is_empty());
    assert_ne!(w.get_seconds(), "0");
    dispatch(&w, Key::Return.into());
    dispatch(&w, " ".into());
    assert_eq!(actions.borrow().as_slice(), &[1]);
    let edit = || {
        let x = w.get_seconds_center();
        pointer(&w, x, w.get_seconds_center_y(), x);
        assert!(w.get_editing_seconds());
        actions.borrow_mut().clear();
    };
    let play = || {
        actions.borrow_mut().clear();
        dispatch(&w, " ".into());
        assert_eq!(actions.borrow().as_slice(), &[1]);
    };
    edit();
    for text in ["ㄴ", "ㅎ", "ᄉ", " ", "z"] {
        dispatch(&w, text.into());
    }
    key(&w, "s".into(), true, false);
    dispatch(&w, Key::Home.into());
    dispatch(&w, Key::Delete.into());
    assert!(actions.borrow().is_empty());
    dispatch(&w, Key::Escape.into());
    play();

    for (cx, cy) in [(120., 150.), (600., 160.), (w.get_portrait_x(), w.get_portrait_y()),
                     (w.get_centers_x().row_data(1).unwrap(), w.get_centers_y().row_data(1).unwrap()),
                     (x + width * 0.5, y + 20.)] {
        edit();
        pointer(&w, cx, cy, cx);
        assert!(!w.get_editing_seconds(), "click at {cx},{cy}");
        play();
    }
    for (text, command, shift, expected) in [
        ("ㄴ", false, false, 11), ("ᄂ", true, false, 5),
        ("ㅡ", false, false, 32), ("ㅎ", false, true, 33),
        ("ㅜ", false, false, 34), ("ᄉ", false, false, 34),
        ("ㅋ", true, false, 16), ("ᆷ", true, true, 17),
        ("ㅛ", true, false, 17), ("ㄹ", true, false, 17),
    ] {
        actions.borrow_mut().clear();
        key(&w, text.into(), command, shift);
        assert_eq!(actions.borrow().as_slice(), &[expected], "{text}");
    }
    for (letter, id) in [("z", 16), ("y", 17), ("s", 5)] {
        actions.borrow_mut().clear();
        w.window().dispatch_event(WindowEvent::KeyPressed { text: Key::Meta.into() });
        dispatch(&w, letter.into());
        w.window().dispatch_event(WindowEvent::KeyReleased { text: Key::Meta.into() });
        assert_eq!(actions.borrow().as_slice(), &[id]);
    }
    edit();
    w.set_confirm_discard(true);
    canvas.draw().unwrap();
    dispatch(&w, " ".into());
    assert!(actions.borrow().is_empty());
    w.set_confirm_discard(false);
    canvas.draw().unwrap();
    play();
    edit();
    w.set_show_about(true);
    canvas.draw().unwrap();
    dispatch(&w, "s".into());
    assert!(actions.borrow().is_empty());
    pointer(&w, 20., 20., 20.);
    canvas.draw().unwrap();
    assert!(!w.get_show_about());
    play();
    w.window().dispatch_event(WindowEvent::WindowActiveChanged(false));
    w.window().dispatch_event(WindowEvent::WindowActiveChanged(true));
    play();
}

#[test]
fn offscreen_move_and_trim_callbacks_rebind_wave_positions_and_length() {
    let mut canvas = render::Canvas::new().unwrap();
    let w = canvas.window().clone_strong();
    let state = install_surface(&w);
    let (dir, mut session) = preview::engine_media::review_fixture();
    let audio = dir.0.join("wave.wav");
    preview::engine_media::commercial_check::write_kick(&audio, 12000).unwrap();
    session.place(&audio, 0).unwrap();
    let mut cache = std::collections::BTreeMap::new();
    let peaks = preview::engine_media::waveform::decode(&audio).unwrap();
    let id = session.waveform_sources().unwrap()[0].0.clone();
    cache.insert(id, peaks);
    session.bind_media_window(&w, None).unwrap();
    {
        let mut st = state.borrow_mut();
        st.session = Some(session); st.wave_cache = cache; st.bind_waves(&w).unwrap();
    }
    w.set_snapping(false);
    let before = w.get_music_waves();
    let before_x = before.row_data(0).unwrap().offset;
    let before_end = before.row_data(before.row_count()-1).unwrap();
    w.invoke_move_clip("music".into(), 0.05); // 15 frames at the default scale.
    assert!(w.get_failure().is_empty(), "{}", w.get_failure());
    let moved = w.get_music_waves();
    assert!((moved.row_data(0).unwrap().offset - before_x - 0.05).abs() < 1e-6);
    let moved_end = moved.row_data(moved.row_count()-1).unwrap();
    assert!((moved_end.offset + moved_end.span - before_end.offset - before_end.span - 0.05).abs() < 1e-6);
    w.invoke_trim_clip("music".into(), "end".into(), -0.01); // Remove 3 frames.
    assert!(w.get_failure().is_empty(), "{}", w.get_failure());
    let trimmed = w.get_music_waves();
    assert!(trimmed.row_count() < moved.row_count());
    let end = trimmed.row_data(trimmed.row_count()-1).unwrap();
    assert!((end.offset + end.span - moved_end.offset - moved_end.span + 0.01).abs() < 1e-6);
    canvas.draw().unwrap();
    state.borrow_mut().session.take().unwrap().close().unwrap();
}

#[test]
fn decoder_failure_and_short_successful_eof_reach_ui_and_stop_playback() {
    let canvas = render::Canvas::new().unwrap();
    let w = canvas.window().clone_strong();
    let state = install_surface(&w);
    let (dir, session) = preview::engine_media::review_fixture();
    state.borrow_mut().session = Some(session);
    let invalid = dir.0.join("invalid.wav");
    std::fs::write(&invalid, b"not an audio stream").unwrap();
    for short_success in [false, true] {
        let mut command = std::process::Command::new(preview::ffmpeg());
        command.args(["-nostdin", "-v", "error"]);
        if short_success {
            command.args(["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", "0.02"]);
        } else { command.arg("-i").arg(&invalid); }
        state.borrow_mut().player = Some(preview::engine_media::Player::decoder_for_test(command, 1).unwrap());
        w.set_playing(true); w.set_failure("".into());
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
        loop {
            w.invoke_poll_workers();
            if !w.get_failure().is_empty() { break; }
            assert!(std::time::Instant::now() < deadline, "decoder failure was treated as EOF");
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        assert!(w.get_failure().contains("PCM decoder failed"), "{}", w.get_failure());
        if short_success { assert!(w.get_failure().contains("samples=960, expected=1600"), "{}", w.get_failure()); }
        assert!(!w.get_playing());
        assert!(state.borrow().player.is_none());
        assert!(!w.get_preview_pending());
    }
    state.borrow_mut().session.take().unwrap().close().unwrap();
}

#[test]
fn transactional_paths_dirty_confirm_and_new_project() {
    let mut canvas = render::Canvas::new().unwrap();
    let w = canvas.window().clone_strong();
    let state = install_surface(&w);
    // Clean empty state: connected, no banner, unified position format.
    assert!(w.get_engine_connected());
    assert!(w.get_failure().is_empty(), "{}", w.get_failure());
    assert!(!w.get_dirty());
    assert_eq!(w.get_position().as_str(), "00:00:00.000");
    canvas.draw().unwrap();
    assert!(w.get_failure().is_empty(), "empty capture banner: {}", w.get_failure());

    let (dir, _fixture) = preview::engine_media::review_fixture();
    let video = dir.0.join("video.mp4");
    w.set_source(video.to_string_lossy().as_ref().into());
    w.invoke_action(0);
    assert!(w.get_failure().is_empty(), "{}", w.get_failure());
    assert!(w.get_source().is_empty(), "source not cleared after use");
    assert_eq!(w.get_video_blocks().row_count(), 1);
    assert!(w.get_dirty(), "unsaved content must be dirty");
    assert!(w.get_project_label().contains('\u{2022}'), "dirty dot: {}", w.get_project_label());

    // Legacy audio placement consumes and clears the sound input.
    let audio = dir.0.join("music.wav");
    preview::engine_media::commercial_check::write_kick(&audio, 12000).unwrap();
    w.set_sound(audio.to_string_lossy().as_ref().into());
    w.invoke_action(3);
    assert!(w.get_failure().is_empty(), "{}", w.get_failure());
    assert!(w.get_sound().is_empty(), "sound not cleared after use");
    assert_eq!(w.get_audio_blocks().row_count(), 1);

    // Save commits the project path and clears dirty.
    let project = dir.0.join("project.json");
    w.set_project(project.to_string_lossy().as_ref().into());
    w.invoke_action(5);
    assert!(w.get_failure().is_empty(), "{}", w.get_failure());
    assert!(!w.get_dirty());
    assert_eq!(state.borrow().project_path.as_deref(), Some(project.as_path()));
    let saved_bytes = std::fs::read(&project).unwrap();

    // A failed open must not retarget the next save onto the attempted file.
    let bogus = dir.0.join("bogus.json");
    std::fs::write(&bogus, b"{}").unwrap();
    w.set_project(bogus.to_string_lossy().as_ref().into());
    w.invoke_action(6);
    assert!(!w.get_failure().is_empty(), "bogus open should fail");
    assert_eq!(w.get_project().as_str(), project.to_string_lossy().as_ref());
    assert_eq!(state.borrow().project_path.as_deref(), Some(project.as_path()));
    // Edit, then save: the committed file changes, the bogus file does not.
    w.invoke_seek_fraction(0.05);
    w.invoke_action(11);
    assert!(w.get_failure().is_empty(), "{}", w.get_failure());
    assert!(w.get_dirty());
    w.invoke_action(5);
    assert!(w.get_failure().is_empty(), "{}", w.get_failure());
    assert!(!w.get_dirty());
    assert_eq!(std::fs::read(&bogus).unwrap(), b"{}");
    assert_ne!(std::fs::read(&project).unwrap(), saved_bytes);

    // A failed save keeps the committed path, the original file hash and
    // the unsaved edits; saving again writes to the committed project.
    w.invoke_seek_fraction(0.02);
    w.invoke_action(11);
    assert!(w.get_failure().is_empty(), "{}", w.get_failure());
    assert!(w.get_dirty());
    let committed_hash = montacut_protocol::sha256(&std::fs::read(&project).unwrap());
    let missing = dir.0.join("missing-dir").join("project.json");
    w.set_project(missing.to_string_lossy().as_ref().into());
    w.invoke_action(5);
    assert!(!w.get_failure().is_empty(), "save to missing folder should fail");
    assert_eq!(w.get_project().as_str(), project.to_string_lossy().as_ref());
    assert_eq!(state.borrow().project_path.as_deref(), Some(project.as_path()));
    assert_eq!(montacut_protocol::sha256(&std::fs::read(&project).unwrap()), committed_hash);
    assert!(w.get_dirty(), "failed save must keep unsaved state");
    w.invoke_action(5);
    assert!(w.get_failure().is_empty(), "{}", w.get_failure());
    assert!(!w.get_dirty());
    assert_ne!(montacut_protocol::sha256(&std::fs::read(&project).unwrap()), committed_hash);

    // Dirty navigation asks first; cancelling keeps every clip.
    w.invoke_seek_fraction(0.01);
    w.invoke_action(11);
    assert!(w.get_dirty());
    let clips = w.get_video_blocks().row_count();
    w.invoke_action(58);
    assert!(w.get_confirm_discard(), "new project must confirm while dirty");
    assert_eq!(w.get_video_blocks().row_count(), clips);
    w.invoke_action(63);
    assert!(!w.get_confirm_discard());
    assert_eq!(w.get_video_blocks().row_count(), clips);
    // Confirming discards into a clean empty project.
    w.invoke_action(58);
    assert!(w.get_confirm_discard());
    w.invoke_action(62);
    assert!(w.get_failure().is_empty(), "{}", w.get_failure());
    assert!(!w.get_confirm_discard());
    assert_eq!(w.get_video_blocks().row_count(), 0);
    assert_eq!(w.get_media_assets().row_count(), 0);
    assert!(!w.get_dirty());
    assert!(w.get_project().is_empty());
    assert!(state.borrow().project_path.is_none());
    canvas.draw().unwrap();
    assert!(w.get_failure().is_empty());
    state.borrow_mut().session.take().unwrap().close().unwrap();
}
