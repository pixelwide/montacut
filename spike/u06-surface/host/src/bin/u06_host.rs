use objc2::runtime::AnyObject;
use objc2_foundation::NSString;
use std::env;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::process;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tao::dpi::{LogicalPosition, LogicalSize};
use tao::event::{Event, StartCause, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder};
use tao::platform::macos::WindowExtMacOS;
use tao::window::{Window, WindowBuilder};
use tokio::net::TcpListener;
use u06_host_lib::metal_preview::DetachedMetalSurface;
use u06_host_lib::server::{HostEvent, HostRuntimeConfig, ServerState, WindowActionReport, router};
use wry::{WebView, WebViewBuilder};

fn disable_macos_app_nap() {
    // NSActivityUserInitiated (0x00FFFFFF) | NSActivityLatencyCritical (0xFF00000000) |
    // NSActivityIdleDisplaySleepDisabled (1 << 40)
    // Retain the activity token for process lifetime and disable App Nap + WebKit throttling via NSUserDefaults.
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
                let reason = NSString::from_str("Montacut U06 Surface Benchmark Execution");
                let token: *mut AnyObject = objc2::msg_send![
                    info,
                    beginActivityWithOptions: options,
                    reason: &*reason
                ];
                if !token.is_null() {
                    let _: *mut AnyObject = objc2::msg_send![token, retain];
                }
                println!("[u06_host] macOS App Nap & WebKit page throttling disabled.");
            }
        }
    }
}

fn activate_macos_app(window: &Window, detached: Option<&Window>) {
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
                // NSApplicationActivateAllWindows (1) | NSApplicationActivateIgnoringOtherApps (2)
                let _: objc2::runtime::Bool = objc2::msg_send![cur, activateWithOptions: 3_usize];
            }
        }
        if let Some(dw) = detached {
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

fn window_is_unoccluded(window: &Window) -> bool {
    unsafe {
        let ns_win = window.ns_window() as *mut AnyObject;
        if ns_win.is_null() {
            return false;
        }
        let state: usize = objc2::msg_send![ns_win, occlusionState];
        (state & 2) != 0
    }
}

fn ensure_visible_monitor(
    window: &Window,
    detached: Option<&Window>,
    monitors: &[tao::monitor::MonitorHandle],
) {
    if window_is_unoccluded(window) {
        return;
    }
    for m in monitors {
        let p = m.position();
        window.set_outer_position(tao::dpi::PhysicalPosition::new(p.x + 60, p.y + 60));
        if let Some(dw) = detached {
            dw.set_outer_position(tao::dpi::PhysicalPosition::new(p.x + 820, p.y + 90));
        }
        activate_macos_app(window, detached);
        std::thread::sleep(Duration::from_millis(80));
        if window_is_unoccluded(window) {
            println!(
                "[u06_host] Moved window to active unoccluded monitor {:?} (pos=({}, {}) scale={})",
                m.name(),
                p.x,
                p.y,
                m.scale_factor()
            );
            return;
        }
    }
}

fn build_webview(window: &Window, url: &str) -> Result<WebView, String> {
    WebViewBuilder::new()
        .with_url(url)
        .with_devtools(false)
        .with_autoplay(true)
        .build(window)
        .map_err(|e| format!("wry WebViewBuilder::build: {e}"))
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let mut combo_id = "S1-EC".to_string();
    let mut surface_mode = "embedded".to_string();
    let mut timeline_renderer = "canvas".to_string();
    let mut autorun = "all".to_string();
    let mut cold_runs = 1u32;
    let mut warm_runs = 3u32;
    let mut watchdog_secs = 1500u64;
    let mut stall_secs = 90u64;
    let mut u06_cache_dir =
        PathBuf::from("/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-runtime-cache/u06");
    let mut dist_dir = PathBuf::from(
        "/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-runtime-cache/u06/dist-spike",
    );

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--combo" => {
                i += 1;
                combo_id = args.get(i).expect("--combo value").clone();
            }
            "--surface" => {
                i += 1;
                surface_mode = args.get(i).expect("--surface value").clone();
            }
            "--timeline" => {
                i += 1;
                timeline_renderer = args.get(i).expect("--timeline value").clone();
            }
            "--autorun" => {
                i += 1;
                autorun = args.get(i).expect("--autorun value").clone();
            }
            "--cold-runs" => {
                i += 1;
                cold_runs = args
                    .get(i)
                    .expect("--cold-runs value")
                    .parse()
                    .expect("u32");
            }
            "--warm-runs" => {
                i += 1;
                warm_runs = args
                    .get(i)
                    .expect("--warm-runs value")
                    .parse()
                    .expect("u32");
            }
            "--u06-cache" | "--out-dir" => {
                i += 1;
                u06_cache_dir = PathBuf::from(args.get(i).expect("--u06-cache value"));
            }
            "--manifest" => {
                i += 1;
                let _ = args.get(i).expect("--manifest value");
            }
            "--dist-dir" => {
                i += 1;
                dist_dir = PathBuf::from(args.get(i).expect("--dist-dir value"));
            }
            "--watchdog-secs" => {
                i += 1;
                watchdog_secs = args
                    .get(i)
                    .expect("--watchdog-secs value")
                    .parse()
                    .expect("u64");
            }
            "--stall-secs" => {
                i += 1;
                stall_secs = args
                    .get(i)
                    .expect("--stall-secs value")
                    .parse()
                    .expect("u64");
            }
            other => {
                eprintln!("unknown argument: {other}");
                process::exit(2);
            }
        }
        i += 1;
    }

    let config = HostRuntimeConfig {
        combo_id: combo_id.clone(),
        surface_mode: surface_mode.clone(),
        timeline_renderer: timeline_renderer.clone(),
        autorun,
        cold_runs,
        warm_runs,
        u06_cache_dir,
        dist_dir,
    };

    disable_macos_app_nap();

    let is_autorun = config.autorun != "none";
    let event_loop = EventLoopBuilder::<HostEvent>::with_user_event().build();
    let event_proxy = event_loop.create_proxy();

    let main_window = WindowBuilder::new()
        .with_title(format!("Montacut U06 Spike [{combo_id}]"))
        .with_inner_size(LogicalSize::new(1440.0, 900.0))
        .with_position(LogicalPosition::new(60.0, 60.0))
        .build(&event_loop)
        .expect("build main tao window");

    let mut detached_window: Option<Window> = None;
    let detached_surface_arc: Arc<Mutex<Option<DetachedMetalSurface>>> = Arc::new(Mutex::new(None));

    if surface_mode == "detached" {
        let d_win = WindowBuilder::new()
            .with_title(format!("Montacut U06 Metal Preview [{combo_id}]"))
            .with_inner_size(LogicalSize::new(672.0, 384.0))
            .with_position(LogicalPosition::new(820.0, 90.0))
            .build(&event_loop)
            .expect("build detached metal preview window");
        let surf = DetachedMetalSurface::attach_to_window(&d_win)
            .expect("attach CAMetalLayer to detached window");
        println!(
            "[u06_host] Detached Metal surface active on GPU={}",
            surf.device_name()
        );
        if let Ok(mut g) = detached_surface_arc.lock() {
            *g = Some(surf);
        }
        detached_window = Some(d_win);
    }

    let state = ServerState::build(
        config,
        Arc::clone(&detached_surface_arc),
        event_proxy.clone(),
    )
    .expect("initialize ServerState");

    if is_autorun {
        let wd_state = Arc::clone(&state);
        let wd_proxy = event_proxy;
        std::thread::spawn(move || {
            loop {
                std::thread::sleep(Duration::from_secs(2));
                let elapsed_ms = wd_state.start_instant.elapsed().as_millis() as u64;
                let last_ms = wd_state.last_activity_ms.load(Ordering::Acquire);
                let idle_ms = elapsed_ms.saturating_sub(last_ms);
                if elapsed_ms >= watchdog_secs.saturating_mul(1000) {
                    eprintln!(
                        "[u06_host] WATCHDOG TIMEOUT: total elapsed {}s exceeded limit {}s",
                        elapsed_ms / 1000,
                        watchdog_secs
                    );
                    let _ = wd_proxy.send_event(HostEvent::Shutdown);
                    std::thread::sleep(Duration::from_secs(2));
                    process::exit(3);
                }
                if idle_ms >= stall_secs.saturating_mul(1000) {
                    eprintln!(
                        "[u06_host] STALL WATCHDOG TIMEOUT: no API/telemetry activity for {}s (limit {}s)",
                        idle_ms / 1000,
                        stall_secs
                    );
                    let _ = wd_proxy.send_event(HostEvent::Shutdown);
                    std::thread::sleep(Duration::from_secs(2));
                    process::exit(3);
                }
            }
        });
    }

    let (addr_tx, addr_rx) = std::sync::mpsc::sync_channel::<SocketAddr>(1);
    let server_state = Arc::clone(&state);
    std::thread::spawn(move || {
        let rt = tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
            .expect("tokio runtime");
        rt.block_on(async move {
            let listener = TcpListener::bind("127.0.0.1:0")
                .await
                .expect("bind loopback");
            let addr = listener.local_addr().unwrap();
            let _ = addr_tx.send(addr);
            let app = router(server_state);
            axum::serve(listener, app).await.expect("axum serve");
        });
    });

    let addr = addr_rx.recv().expect("loopback address");
    let app_url = format!("http://{addr}/");
    println!("[u06_host] Serving {combo_id} at {app_url}");

    let mut webview_opt: Option<WebView> =
        Some(build_webview(&main_window, &app_url).expect("build initial WKWebView"));
    if is_autorun {
        activate_macos_app(&main_window, detached_window.as_ref());
    }

    let monitors: Vec<_> = event_loop.available_monitors().collect();
    let mut monitor_toggle = 0usize;

    event_loop.run(move |event, _target, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::NewEvents(StartCause::Init) => {
                if is_autorun {
                    activate_macos_app(&main_window, detached_window.as_ref());
                    ensure_visible_monitor(&main_window, detached_window.as_ref(), &monitors);
                }
            }
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => {
                *control_flow = ControlFlow::Exit;
            }
            Event::UserEvent(HostEvent::Shutdown) => {
                println!("[u06_host] Shutdown requested cleanly.");
                *control_flow = ControlFlow::Exit;
                std::thread::spawn(|| {
                    std::thread::sleep(Duration::from_secs(2));
                    process::exit(0);
                });
            }
            Event::UserEvent(HostEvent::WindowAction {
                action,
                width,
                height,
                reply,
            }) => {
                let res: Result<WindowActionReport, String> = match action.as_str() {
                    "focus" => {
                        activate_macos_app(&main_window, detached_window.as_ref());
                        ensure_visible_monitor(&main_window, detached_window.as_ref(), &monitors);
                        let sf = main_window.scale_factor();
                        let cur = main_window.inner_size().to_logical::<u32>(sf);
                        Ok(WindowActionReport {
                            ok: true,
                            width: cur.width,
                            height: cur.height,
                            scale_factor: sf,
                            fullscreen: main_window.simple_fullscreen(),
                            focus_ok: true,
                            layout_drift_px: 0.0,
                            reopen_ms: None,
                            detail: "focused".to_string(),
                        })
                    }
                    "resize" => {
                        let w = width.unwrap_or(1440);
                        let h = height.unwrap_or(900);
                        main_window.set_inner_size(LogicalSize::new(w as f64, h as f64));
                        if let Some(ref dw) = detached_window {
                            let dw_w = ((w as f64) * 0.45).round().max(480.0);
                            let dw_h = (dw_w * 768.0 / 1344.0).round();
                            dw.set_inner_size(LogicalSize::new(dw_w, dw_h));
                        }
                        Ok(WindowActionReport {
                            ok: true,
                            width: w,
                            height: h,
                            scale_factor: main_window.scale_factor(),
                            fullscreen: main_window.simple_fullscreen(),
                            focus_ok: true,
                            layout_drift_px: 0.0,
                            reopen_ms: None,
                            detail: format!("resized {w}x{h}"),
                        })
                    }
                    "fullscreen" => {
                        let next_fs = !main_window.simple_fullscreen();
                        let ok = main_window.set_simple_fullscreen(next_fs);
                        let cur = main_window
                            .inner_size()
                            .to_logical::<u32>(main_window.scale_factor());
                        Ok(WindowActionReport {
                            ok,
                            width: cur.width,
                            height: cur.height,
                            scale_factor: main_window.scale_factor(),
                            fullscreen: main_window.simple_fullscreen(),
                            focus_ok: true,
                            layout_drift_px: 0.0,
                            reopen_ms: None,
                            detail: format!("simple_fullscreen={next_fs}"),
                        })
                    }
                    "scale_probe" => {
                        if monitors.len() > 1 {
                            monitor_toggle = (monitor_toggle + 1) % monitors.len();
                            let pos = monitors[monitor_toggle].position();
                            main_window.set_outer_position(pos);
                            if let Some(ref dw) = detached_window {
                                dw.set_outer_position(tao::dpi::PhysicalPosition::new(
                                    pos.x + 760,
                                    pos.y + 80,
                                ));
                            }
                        } else {
                            let bump = if monitor_toggle.is_multiple_of(2) {
                                16
                            } else {
                                0
                            };
                            monitor_toggle += 1;
                            main_window.set_inner_size(LogicalSize::new(
                                (1440 + bump) as f64,
                                (900 + bump) as f64,
                            ));
                        }
                        let sf = main_window.scale_factor();
                        let cur = main_window.inner_size().to_logical::<u32>(sf);
                        Ok(WindowActionReport {
                            ok: true,
                            width: cur.width,
                            height: cur.height,
                            scale_factor: sf,
                            fullscreen: main_window.simple_fullscreen(),
                            focus_ok: true,
                            layout_drift_px: 0.0,
                            reopen_ms: None,
                            detail: format!("scale_probe monitors={} sf={sf}", monitors.len()),
                        })
                    }
                    "restore" => {
                        if main_window.simple_fullscreen() {
                            let _ = main_window.set_simple_fullscreen(false);
                        }
                        main_window.set_inner_size(LogicalSize::new(1440.0, 900.0));
                        activate_macos_app(&main_window, detached_window.as_ref());
                        ensure_visible_monitor(&main_window, detached_window.as_ref(), &monitors);
                        let sf = main_window.scale_factor();
                        Ok(WindowActionReport {
                            ok: true,
                            width: 1440,
                            height: 900,
                            scale_factor: sf,
                            fullscreen: main_window.simple_fullscreen(),
                            focus_ok: true,
                            layout_drift_px: 0.0,
                            reopen_ms: None,
                            detail: "restored".to_string(),
                        })
                    }
                    "reopen_embedded" => {
                        // Measure fresh WKWebView rebuild + load readiness or URL reload
                        let t0 = Instant::now();
                        drop(webview_opt.take());
                        match build_webview(&main_window, &format!("{app_url}?warm=1")) {
                            Ok(wv) => {
                                webview_opt = Some(wv);
                                let ms = t0.elapsed().as_secs_f64() * 1000.0;
                                let sf = main_window.scale_factor();
                                let cur = main_window.inner_size().to_logical::<u32>(sf);
                                Ok(WindowActionReport {
                                    ok: true,
                                    width: cur.width,
                                    height: cur.height,
                                    scale_factor: sf,
                                    fullscreen: main_window.simple_fullscreen(),
                                    focus_ok: true,
                                    layout_drift_px: 0.0,
                                    reopen_ms: Some(ms),
                                    detail: "rebuilt webview".to_string(),
                                })
                            }
                            Err(e) => Err(e),
                        }
                    }
                    other => Err(format!("unknown window action {other}")),
                };
                let _ = reply.send(res);
            }
            _ => {}
        }
    });
}
