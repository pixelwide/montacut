//! Platform drag-and-drop seam for external files dropped onto the editor webview.
//!
//! macOS (primary target): WKWebView normally navigates to / plays the dropped
//! file when wry has no drag-drop handler. This module installs a wry handler
//! that consumes the native drop (`return true`) and forwards the file paths +
//! drop position to the Svelte editor through a `CustomEvent`.
//! Non-macOS builds use the same wry event contract as a portable fallback.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use wry::{DragDropEvent, WebViewBuilder};

pub const EXTERNAL_DROP_EVENT_NAME: &str = "montacut:external-drop";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExternalDropPayload {
    pub paths: Vec<String>,
    pub x: i32,
    pub y: i32,
}

/// Blocks the OS default drop behavior for file drags and reports dropped paths.
pub fn install_file_drag_drop<'a, F>(
    builder: WebViewBuilder<'a>,
    on_drop: F,
) -> WebViewBuilder<'a>
where
    F: Fn(ExternalDropPayload) + 'static,
{
    let active_file_drag = Arc::new(AtomicBool::new(false));
    builder.with_drag_drop_handler(move |event| match event {
        DragDropEvent::Enter { paths, .. } => {
            let has_files = !paths.is_empty();
            active_file_drag.store(has_files, Ordering::Release);
            has_files
        }
        DragDropEvent::Over { .. } => active_file_drag.load(Ordering::Acquire),
        DragDropEvent::Drop { paths, position } => {
            let was_active = active_file_drag.swap(false, Ordering::AcqRel);
            if paths.is_empty() {
                return was_active;
            }
            let payload = ExternalDropPayload {
                paths: paths
                    .iter()
                    .map(|p| p.to_string_lossy().into_owned())
                    .collect(),
                x: position.0,
                y: position.1,
            };
            on_drop(payload);
            true
        }
        DragDropEvent::Leave => active_file_drag.swap(false, Ordering::AcqRel),
        _ => false,
    })
}

/// JavaScript executed in the webview to hand the native drop to the editor.
pub fn dispatch_script(payload: &ExternalDropPayload) -> String {
    let detail = serde_json::json!({
        "paths": payload.paths,
        "position": { "x": payload.x, "y": payload.y },
    });
    let event_name = serde_json::to_string(EXTERNAL_DROP_EVENT_NAME)
        .unwrap_or_else(|_| "\"montacut:external-drop\"".into());
    format!(
        "window.dispatchEvent(new CustomEvent({event_name}, {{ detail: {detail} }}));"
    )
}
