// Slint 1.19 exposes logical text only. Normalize layout-dependent keys before
// the backend converts them, keeping the command table in MainWindow.
use crate::MainWindow;
use slint::ComponentHandle;
use slint::winit_030::{EventResult, WinitWindowAccessor, winit};
use winit::event::{ElementState, WindowEvent};
use winit::keyboard::{KeyCode, ModifiersState, PhysicalKey};

fn editor_key(key: PhysicalKey) -> Option<&'static str> {
    use KeyCode::*;
    Some(match key {
        PhysicalKey::Code(KeyS) => "s",
        PhysicalKey::Code(KeyM) => "m",
        PhysicalKey::Code(KeyN) => "n",
        PhysicalKey::Code(KeyZ) => "z",
        PhysicalKey::Code(KeyY) => "y",
        PhysicalKey::Code(BracketLeft) => "[",
        PhysicalKey::Code(BracketRight) => "]",
        PhysicalKey::Code(Comma) => ",",
        PhysicalKey::Code(Period) => ".",
        _ => return None,
    })
}

pub fn install(w: &MainWindow) {
    let weak = w.as_weak();
    let mut modifiers = ModifiersState::empty();
    let mut cursor = None;
    w.window().on_winit_window_event(move |window, event| {
        let Some(w) = weak.upgrade() else {
            return EventResult::Propagate;
        };
        match event {
            WindowEvent::ModifiersChanged(state) => modifiers = state.state(),
            WindowEvent::Focused(false) => {
                cursor = None;
                modifiers = ModifiersState::empty();
            }
            WindowEvent::Focused(true) if !w.get_editing_seconds() => w.invoke_focus_editor(),
            WindowEvent::CursorMoved { position, .. } => {
                cursor = Some(position.to_logical::<f32>(window.scale_factor() as f64));
            }
            // Run before hit testing, without consuming the press or interrupting
            // selection/dragging inside the text field.
            WindowEvent::MouseInput {
                state: ElementState::Pressed,
                ..
            } => {
                if cursor.is_some_and(|p| !w.invoke_inside_seconds(p.x, p.y)) {
                    w.invoke_focus_editor();
                }
            }
            WindowEvent::KeyboardInput {
                event,
                is_synthetic: false,
                ..
            } if event.state.is_pressed() && !w.get_editing_seconds() && !w.get_modal_open() => {
                if let Some(code) = editor_key(event.physical_key) {
                    let command = modifiers.super_key() || modifiers.control_key();
                    if command && !matches!(code, "s" | "z" | "y") {
                        return EventResult::Propagate;
                    }
                    w.invoke_shortcut(
                        code.into(),
                        command,
                        modifiers.shift_key(),
                        modifiers.alt_key(),
                    );
                    return EventResult::PreventDefault;
                }
            }
            _ => {}
        }
        EventResult::Propagate
    });
}

#[test]
fn physical_shortcut_positions() {
    use KeyCode::*;
    for (key, text) in [
        (KeyS, "s"),
        (KeyM, "m"),
        (KeyN, "n"),
        (KeyZ, "z"),
        (KeyY, "y"),
        (BracketLeft, "["),
        (BracketRight, "]"),
        (Comma, ","),
        (Period, "."),
    ] {
        assert_eq!(editor_key(PhysicalKey::Code(key)), Some(text));
    }
    assert_eq!(editor_key(PhysicalKey::Code(KeyA)), None);
}
