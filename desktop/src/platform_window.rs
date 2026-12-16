//! Platform-specific window lifecycle helpers (App Nap, activation, occlusion).
//!
//! macOS keeps the exact NSUserDefaults / NSProcessInfo / NSApplication /
//! NSRunningApplication / occlusionState behavior that the desktop binary used
//! before U13-P4. Other targets use safe, side-effect-light fallbacks so the
//! desktop crate compiles without Objective-C crates.

use tao::window::Window;

#[cfg(target_os = "macos")]
fn disable_macos_app_nap() {
    use objc2::runtime::AnyObject;
    use objc2_foundation::NSString;

    unsafe {
        if let Some(ud_cls) = objc2::runtime::AnyClass::get(c"NSUserDefaults") {
            let ud: *mut AnyObject = objc2::msg_send![ud_cls, standardUserDefaults];
            if !ud.is_null() {
                for (key_s, val) in [
                    ("NSAppSleepDisabled", objc2::runtime::Bool::YES),
                    ("WebKitProcessSuppressionEnabled", objc2::runtime::Bool::NO),
                    (
                        "WebKitHiddenPageTimerThrottlingEnabled",
                        objc2::runtime::Bool::NO,
                    ),
                ] {
                    let key = NSString::from_str(key_s);
                    let _: () = objc2::msg_send![ud, setBool: val, forKey: &*key];
                }
            }
        }
        if let Some(cls) = objc2::runtime::AnyClass::get(c"NSProcessInfo") {
            let info: *mut AnyObject = objc2::msg_send![cls, processInfo];
            if !info.is_null() {
                let options: u64 = 0x00FF_FFFF_u64 | 0xFF_0000_0000_u64 | (1_u64 << 40);
                let reason = NSString::from_str("Montacut Desktop Editor Real-Time Playback");
                let token: *mut AnyObject = objc2::msg_send![
                    info,
                    beginActivityWithOptions: options,
                    reason: &*reason
                ];
                if !token.is_null() {
                    let _: *mut AnyObject = objc2::msg_send![token, retain];
                }
            }
        }
    }
}

/// Prevents macOS App Nap / WebKit timer throttling during real-time playback.
#[cfg(target_os = "macos")]
pub fn disable_app_nap() {
    disable_macos_app_nap();
}

/// Non-macOS fallback: no OS App Nap mechanism to disable.
#[cfg(not(target_os = "macos"))]
pub fn disable_app_nap() {}

/// Activates the application and brings the main (and optionally detached)
/// window to the front. macOS keeps the previous Objective-C activation path.
#[cfg(target_os = "macos")]
pub fn activate_app(window: &Window, detached: Option<&Window>, detached_visible: bool) {
    use objc2::runtime::AnyObject;
    use tao::platform::macos::WindowExtMacOS;

    unsafe {
        if let Some(app_cls) = objc2::runtime::AnyClass::get(c"NSApplication") {
            let app: *mut AnyObject = objc2::msg_send![app_cls, sharedApplication];
            if !app.is_null() {
                let _: objc2::runtime::Bool = objc2::msg_send![app, setActivationPolicy: 0_isize];
                let _: () =
                    objc2::msg_send![app, activateIgnoringOtherApps: objc2::runtime::Bool::YES];
            }
        }
        if let Some(ra_cls) = objc2::runtime::AnyClass::get(c"NSRunningApplication") {
            let cur: *mut AnyObject = objc2::msg_send![ra_cls, currentApplication];
            if !cur.is_null() {
                let _: objc2::runtime::Bool = objc2::msg_send![cur, activateWithOptions: 3_usize];
            }
        }
        if detached_visible && let Some(dw) = detached {
            let d_ns = dw.ns_window() as *mut AnyObject;
            if !d_ns.is_null() {
                let _: () = objc2::msg_send![d_ns, orderFrontRegardless];
            }
        }
        let ns_win = window.ns_window() as *mut AnyObject;
        if !ns_win.is_null() {
            let _: () = objc2::msg_send![ns_win, orderFrontRegardless];
            let _: () =
                objc2::msg_send![ns_win, makeKeyAndOrderFront: std::ptr::null::<AnyObject>()];
        }
    }
    window.set_focus();
}

/// Non-macOS fallback: focus the main window through tao.
#[cfg(not(target_os = "macos"))]
pub fn activate_app(window: &Window, detached: Option<&Window>, detached_visible: bool) {
    if detached_visible
        && let Some(dw) = detached
    {
        dw.set_focus();
    }
    window.set_focus();
}

/// Returns whether the window is currently unoccluded (macOS checks
/// `NSWindow.occlusionState`). Non-macOS assumes visible so callers do not
/// move windows around without a real occlusion signal.
#[cfg(target_os = "macos")]
pub fn window_is_unoccluded(window: &Window) -> bool {
    use objc2::runtime::AnyObject;
    use tao::platform::macos::WindowExtMacOS;

    unsafe {
        let ns_win = window.ns_window() as *mut AnyObject;
        if ns_win.is_null() {
            return false;
        }
        let state: usize = objc2::msg_send![ns_win, occlusionState];
        (state & 2) != 0
    }
}

#[cfg(not(target_os = "macos"))]
pub fn window_is_unoccluded(window: &Window) -> bool {
    let _ = window;
    true
}

/// Brings the detached preview window to the front regardless of activation.
#[cfg(target_os = "macos")]
pub fn bring_detached_to_front(detached: &Window) {
    use objc2::runtime::AnyObject;
    use tao::platform::macos::WindowExtMacOS;

    unsafe {
        let d_ns = detached.ns_window() as *mut AnyObject;
        if !d_ns.is_null() {
            let _: () = objc2::msg_send![d_ns, orderFrontRegardless];
        }
    }
}

#[cfg(not(target_os = "macos"))]
pub fn bring_detached_to_front(detached: &Window) {
    detached.set_visible(true);
    detached.set_focus();
}

/// Backend label for window lifecycle helpers (diagnostics and seam tests).
pub fn native_window_backend() -> &'static str {
    #[cfg(target_os = "macos")]
    {
        "macos_app_kit"
    }
    #[cfg(not(target_os = "macos"))]
    {
        "portable_tao_fallback_unverified"
    }
}

/// Cross-platform simple-fullscreen query (macOS keeps tao's macOS extension).
#[cfg(target_os = "macos")]
pub fn simple_fullscreen(window: &Window) -> bool {
    use tao::platform::macos::WindowExtMacOS;
    window.simple_fullscreen()
}

#[cfg(not(target_os = "macos"))]
pub fn simple_fullscreen(window: &Window) -> bool {
    window.fullscreen().is_some()
}

/// Cross-platform simple-fullscreen toggle (macOS keeps tao's macOS extension).
#[cfg(target_os = "macos")]
pub fn set_simple_fullscreen(window: &Window, on: bool) -> bool {
    use tao::platform::macos::WindowExtMacOS;
    window.set_simple_fullscreen(on)
}

#[cfg(not(target_os = "macos"))]
pub fn set_simple_fullscreen(window: &Window, on: bool) -> bool {
    if on {
        window.set_fullscreen(Some(tao::window::Fullscreen::Borderless(None)));
    } else {
        window.set_fullscreen(None);
    }
    true
}
