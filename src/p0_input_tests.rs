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
    actions.borrow_mut().clear();
    w.set_source("clip.mp4".into());
    pointer(&w, 45., 74., 45.);
    dispatch(&w, "s".into());
    dispatch(&w, " ".into());
    dispatch(&w, Key::Backspace.into());
    assert!(actions.borrow().is_empty());
    assert_ne!(w.get_source(), "clip.mp4");
}
