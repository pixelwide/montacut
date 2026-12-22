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
                // macOS 14+ ignores activateIgnoringOtherApps and uses cooperative
                // activation via -[NSApplication activate]. Without this, an app
                // launched from a script/terminal can stay non-active with no key
                // window, so mouse clicks arrive while Cmd+Z/Cmd+Q go elsewhere.
                let activate_sel = objc2::sel!(activate);
                let responds: objc2::runtime::Bool =
                    objc2::msg_send![app, respondsToSelector: activate_sel];
                if responds.as_bool() {
                    let _: () = objc2::msg_send![app, activate];
                } else {
                    let _: () = objc2::msg_send![
                        app,
                        activateIgnoringOtherApps: objc2::runtime::Bool::YES
                    ];
                }
            }
        }
        if let Some(ra_cls) = objc2::runtime::AnyClass::get(c"NSRunningApplication") {
            let cur: *mut AnyObject = objc2::msg_send![ra_cls, currentApplication];
            if !cur.is_null() {
                // NSApplicationActivateAllWindows (1); the deprecated
                // IgnoringOtherApps flag (2) has no effect on macOS 14+.
                let _: objc2::runtime::Bool = objc2::msg_send![cur, activateWithOptions: 1_usize];
            }
        }
        let ns_win = window.ns_window() as *mut AnyObject;
        if !ns_win.is_null() {
            let _: () = objc2::msg_send![ns_win, orderFrontRegardless];
            let _: () =
                objc2::msg_send![ns_win, makeKeyAndOrderFront: std::ptr::null::<AnyObject>()];
            let _: () = objc2::msg_send![ns_win, makeKeyWindow];
        }
        // Keep the detached preview visible above the main editor window. Ordering it
        // after the main window (without making it key) prevents the large editor
        // window from completely covering the preview on startup or reopen.
        if detached_visible && let Some(dw) = detached {
            let d_ns = dw.ns_window() as *mut AnyObject;
            if !d_ns.is_null() {
                let _: () = objc2::msg_send![d_ns, orderFrontRegardless];
            }
        }
    }
    window.set_focus();
}

/// Non-macOS fallback: focus the main window through tao.
#[cfg(not(target_os = "macos"))]
pub fn activate_app(window: &Window, detached: Option<&Window>, detached_visible: bool) {
    window.set_focus();
    if detached_visible
        && let Some(dw) = detached
    {
        dw.set_focus();
    }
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

#[cfg(target_os = "macos")]
static DETACHED_WINDOW_NUMBER: std::sync::atomic::AtomicI64 =
    std::sync::atomic::AtomicI64::new(0);

/// Records the detached window's AppKit window number so diagnostics can
/// capture the actual composited window (including its CAMetalLayer contents).
#[cfg(target_os = "macos")]
pub fn register_detached_window(window: &Window) {
    use objc2::runtime::AnyObject;
    use tao::platform::macos::WindowExtMacOS;

    unsafe {
        let ns_win = window.ns_window() as *mut AnyObject;
        if !ns_win.is_null() {
            let number: isize = objc2::msg_send![ns_win, windowNumber];
            DETACHED_WINDOW_NUMBER.store(number as i64, std::sync::atomic::Ordering::Release);
        }
    }
}

#[cfg(not(target_os = "macos"))]
pub fn register_detached_window(_window: &Window) {}

/// Captures the actual detached window pixels (including the Metal layer) to a
/// PNG. On macOS this must be called from the same process that owns the window.
#[cfg(target_os = "macos")]
#[allow(deprecated)]
pub fn capture_detached_window_png(path: &std::path::Path) -> Result<(u32, u32), String> {
    use objc2_core_foundation::{CGPoint, CGRect, CGSize};
    use std::ffi::c_void;

    unsafe extern "C" {
        fn CGWindowListCreateImage(
            screen_bounds: CGRect,
            list_option: u32,
            window_id: u32,
            image_option: u32,
        ) -> *mut c_void;
        fn CGImageGetWidth(image: *mut c_void) -> usize;
        fn CGImageGetHeight(image: *mut c_void) -> usize;
        fn CGImageRelease(image: *mut c_void);
        fn CGColorSpaceCreateDeviceRGB() -> *mut c_void;
        fn CGColorSpaceRelease(space: *mut c_void);
        fn CGBitmapContextCreate(
            data: *mut c_void,
            width: usize,
            height: usize,
            bits_per_component: usize,
            bytes_per_row: usize,
            space: *mut c_void,
            bitmap_info: u32,
        ) -> *mut c_void;
        fn CGContextDrawImage(context: *mut c_void, rect: CGRect, image: *mut c_void);
        fn CGContextRelease(context: *mut c_void);
    }

    let window_number = DETACHED_WINDOW_NUMBER.load(std::sync::atomic::Ordering::Acquire);
    if window_number <= 0 {
        return Err("detached window number is not registered".to_string());
    }
    // kCGWindowListOptionIncludingWindow (1 << 3) + kCGWindowImageBoundsIgnoreFraming (1 << 0)
    // + kCGWindowImageBestResolution (1 << 3)
    let image = unsafe {
        CGWindowListCreateImage(
            CGRect::new(CGPoint::ZERO, CGSize::ZERO),
            1 << 3,
            window_number as u32,
            (1 << 0) | (1 << 3),
        )
    };
    if image.is_null() {
        return Err("CGWindowListCreateImage returned null".to_string());
    }
    let width = unsafe { CGImageGetWidth(image) };
    let height = unsafe { CGImageGetHeight(image) };
    if width == 0 || height == 0 {
        unsafe { CGImageRelease(image) };
        return Err("captured window image has zero size".to_string());
    }
    let mut rgba = vec![0u8; width * height * 4];
    let color_space = unsafe { CGColorSpaceCreateDeviceRGB() };
    if color_space.is_null() {
        unsafe { CGImageRelease(image) };
        return Err("CGColorSpaceCreateDeviceRGB returned null".to_string());
    }
    let context = unsafe {
        CGBitmapContextCreate(
            rgba.as_mut_ptr() as *mut c_void,
            width,
            height,
            8,
            width * 4,
            color_space,
            1, // kCGImageAlphaPremultipliedLast (RGBA)
        )
    };
    if context.is_null() {
        unsafe {
            CGColorSpaceRelease(color_space);
            CGImageRelease(image);
        }
        return Err("CGBitmapContextCreate returned null".to_string());
    }
    unsafe {
        CGContextDrawImage(
            context,
            CGRect::new(
                CGPoint::ZERO,
                CGSize::new(width as f64, height as f64),
            ),
            image,
        );
        CGContextRelease(context);
        CGColorSpaceRelease(color_space);
        CGImageRelease(image);
    }

    let mut png_bytes = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut png_bytes, width as u32, height as u32);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        let mut writer = enc
            .write_header()
            .map_err(|e| e.to_string())?;
        writer
            .write_image_data(&rgba)
            .map_err(|e| e.to_string())?;
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(path, png_bytes).map_err(|e| e.to_string())?;
    Ok((width as u32, height as u32))
}

#[cfg(not(target_os = "macos"))]
pub fn capture_detached_window_png(_path: &std::path::Path) -> Result<(u32, u32), String> {
    Err("window capture is only available on macOS".to_string())
}

/// Computes a non-overlapping placement for the detached preview window next to
/// the main editor window, preferring the right side, then left, below, and above.
/// All coordinates are physical screen pixels. If no side fits entirely inside
/// the monitor bounds, the position is clamped to the monitor.
pub fn compute_detached_position(
    main: (i32, i32, i32, i32),
    detached: (i32, i32),
    monitor: (i32, i32, i32, i32),
    margin: i32,
) -> (i32, i32) {
    let (mx, my, mw, mh) = monitor;
    let (dx, dy) = detached;
    let (x, y, mw_main, mh_main) = main;
    let candidates = [
        (x + mw_main + margin, y),
        (x - dx - margin, y),
        (x, y + mh_main + margin),
        (x, y - dy - margin),
    ];
    for (cx, cy) in candidates {
        if cx >= mx && cy >= my && cx + dx <= mx + mw && cy + dy <= my + mh {
            return (cx, cy);
        }
    }
    let max_x = (mx + mw - dx).max(mx);
    let max_y = (my + mh - dy).max(my);
    (x.clamp(mx, max_x), y.clamp(my, max_y))
}

/// Places the detached preview window beside the main window on the main
/// window's current monitor so it is not hidden behind the editor window.
pub fn place_detached_beside_main(main: &Window, detached: &Window) {
    let Ok(main_pos) = main.outer_position() else {
        return;
    };
    let main_size = main.outer_size();
    let det_size = detached.outer_size();
    let monitor = main
        .current_monitor()
        .or_else(|| main.primary_monitor())
        .or_else(|| main.available_monitors().next());
    let Some(monitor) = monitor else {
        return;
    };
    let mp = monitor.position();
    let ms = monitor.size();
    let margin = (16.0 * main.scale_factor()).round() as i32;
    let (x, y) = compute_detached_position(
        (
            main_pos.x,
            main_pos.y,
            main_size.width as i32,
            main_size.height as i32,
        ),
        (det_size.width as i32, det_size.height as i32),
        (mp.x, mp.y, ms.width as i32, ms.height as i32),
        margin,
    );
    detached.set_outer_position(tao::dpi::PhysicalPosition::new(x, y));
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
