use montacut_desktop_lib::platform_drag_drop;
use montacut_desktop_lib::platform_window;
use montacut_desktop_lib::preview_surface::{PreviewSurface, create_preview_surface};
use montacut_desktop_lib::project_canvas;
use montacut_desktop_lib::server::{
    HostEvent, HostRuntimeConfig, ServerState, WindowActionReport, load_saved_surface_mode,
    normalize_surface_mode, router,
};
use std::env;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::process;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tao::dpi::{LogicalPosition, LogicalSize};
use tao::event::{ElementState, Event, StartCause, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder};
use tao::keyboard::ModifiersState;
use tao::window::{Window, WindowBuilder};
use tokio::net::TcpListener;
use wry::{WebView, WebViewBuilder};

fn ensure_visible_monitor(
    window: &Window,
    detached: Option<&Window>,
    detached_visible: bool,
    monitors: &[tao::monitor::MonitorHandle],
) {
    if platform_window::window_is_unoccluded(window) {
        return;
    }
    for m in monitors {
        let p = m.position();
        window.set_outer_position(tao::dpi::PhysicalPosition::new(p.x + 60, p.y + 60));
        if detached_visible && let Some(dw) = detached {
            platform_window::place_detached_beside_main(window, dw);
        }
        platform_window::activate_app(window, detached, detached_visible);
        std::thread::sleep(Duration::from_millis(80));
        if platform_window::window_is_unoccluded(window) {
            return;
        }
    }
}

fn build_webview(
    window: &Window,
    url: &str,
    event_proxy: tao::event_loop::EventLoopProxy<HostEvent>,
) -> Result<WebView, String> {
    let builder = WebViewBuilder::new()
        .with_url(url)
        .with_background_color((11, 15, 23, 255))
        .with_devtools(false)
        .with_autoplay(true);
    let builder = platform_drag_drop::install_file_drag_drop(builder, move |payload| {
        let _ = event_proxy.send_event(HostEvent::ExternalFilesDropped(payload));
    });
    builder
        .build(window)
        .map_err(|e| format!("wry WebViewBuilder::build: {e}"))
}

fn key_code_string(code: tao::keyboard::KeyCode) -> String {
    format!("{code:?}")
}

fn flush_project_on_shutdown(state: &ServerState) {
    if let Ok(mut host) = state.host.lock()
        && host.store.is_some()
        && host.is_dirty()
    {
        let _ = host.save_generation();
    }
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    // Finder/LaunchServices starts GUI launches with cwd `/`; when no explicit
    // project/store path is given, resolve relative fixture/dist/cache defaults
    // from the nearest ancestor that contains the repository fallback fixture.
    if !args
        .iter()
        .any(|a| a == "--project" || a == "--store-dir")
    {
        let fixture_rel = Path::new("fixtures/synthetic/exchange/mv_v0.project.json");
        if !fixture_rel.exists()
            && let Ok(exe) = env::current_exe()
        {
            for anc in exe.ancestors().skip(1) {
                if anc.join(fixture_rel).is_file() {
                    let _ = env::set_current_dir(anc);
                    break;
                }
            }
        }
    }
    // Separate-process reopen verification (`MV-X4-PROD`) or headless U08 CLI mode before GUI init.
    if args.first().map(String::as_str) == Some("--verify-reopen-store") {
        let store_dir = PathBuf::from(args.get(1).expect("--verify-reopen-store <store_dir>"));
        let report_path = PathBuf::from(args.get(2).expect("--verify-reopen-store <store_dir> <report_json>"));
        let rep = montacut_desktop_lib::u08_harness::verify_reopen_store_sequence(&store_dir, true)
            .unwrap_or_else(|e| {
                eprintln!("[montacut_desktop] verify-reopen-store failed: {e}");
                process::exit(1);
            });
        let ok = rep.ok;
        let json = serde_json::to_vec_pretty(&rep).expect("serialize reopen report");
        if let Some(p) = report_path.parent() {
            let _ = std::fs::create_dir_all(p);
        }
        std::fs::write(&report_path, json).expect("write reopen report");
        process::exit(if ok { 0 } else { 1 });
    }
    if args.first().map(String::as_str) == Some("--verify-reopen-u10") {
        let store_dir = PathBuf::from(args.get(1).expect("--verify-reopen-u10 <store_dir>"));
        let report_path = PathBuf::from(args.get(2).expect("--verify-reopen-u10 <store_dir> <report_json>"));
        let rep = montacut_desktop_lib::u10_harness::verify_reopen_u10_sequence(&store_dir, true)
            .unwrap_or_else(|e| {
                eprintln!("[montacut_desktop] verify-reopen-u10 failed: {e}");
                process::exit(1);
            });
        let ok = rep.ok;
        let json = serde_json::to_vec_pretty(&rep).expect("serialize u10 reopen report");
        if let Some(p) = report_path.parent() {
            let _ = std::fs::create_dir_all(p);
        }
        std::fs::write(&report_path, json).expect("write u10 reopen report");
        process::exit(if ok { 0 } else { 1 });
    }
    if args.first().map(String::as_str) == Some("--verify-reopen-u12") {
        let store_dir = PathBuf::from(args.get(1).expect("--verify-reopen-u12 <store_dir>"));
        let report_path = PathBuf::from(args.get(2).expect("--verify-reopen-u12 <store_dir> <report_json>"));
        let rep = montacut_desktop_lib::u12_harness::verify_reopen_u12_sequence(&store_dir, true)
            .unwrap_or_else(|e| {
                eprintln!("[montacut_desktop] verify-reopen-u12 failed: {e}");
                process::exit(1);
            });
        let ok = rep.ok;
        let json = serde_json::to_vec_pretty(&rep).expect("serialize u12 reopen report");
        if let Some(p) = report_path.parent() {
            let _ = std::fs::create_dir_all(p);
        }
        std::fs::write(&report_path, json).expect("write u12 reopen report");
        process::exit(if ok { 0 } else { 1 });
    }

    let mut surface_mode_arg: Option<String> = None;
    let mut autorun = "none".to_string();
    let mut enable_scrub_cache = true;
    let mut watchdog_secs = 1500u64;
    let mut stall_secs = 180u64;
    let mut cache_dir = std::env::var_os("MONTACUT_RUNTIME_CACHE")
        .map(|v| PathBuf::from(v).join("desktop"))
        .unwrap_or_else(|| PathBuf::from(".build-cache/montacut-runtime-cache/desktop"));
    let mut dist_dir = PathBuf::from("dist/web");
    let mut dist_dir_explicit = false;
    let mut project_path: Option<PathBuf> = None;
    let mut store_dir: Option<PathBuf> = None;
    let mut media_root: Option<PathBuf> = None;
    let mut manifest_dir: Option<PathBuf> = None;
    let mut keymap_file: Option<PathBuf> = None;
    let mut out_dir: Option<PathBuf> = None;
    let mut u08_htp_copy: Option<PathBuf> = None;
    let mut u10_htp_copy: Option<PathBuf> = None;
    let mut u12_mv_copy: Option<PathBuf> = None;
    let mut u12_shorts_copy: Option<PathBuf> = None;
    let mut headless_u08 = false;
    let mut headless_u10 = false;
    let mut headless_u11 = false;
    let mut headless_u12 = false;
    let mut headless_server = false;
    let mut machine_tag = "unspecified".to_string();
    let mut cold_runs = 1u32;
    let mut warm_runs = 3u32;
    let mut measure_uncached_scrub = true;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--surface" => {
                i += 1;
                surface_mode_arg = Some(args.get(i).expect("--surface value").clone());
            }
            "--autorun" => {
                i += 1;
                autorun = args.get(i).expect("--autorun value").clone();
            }
            "--no-scrub-cache" => {
                enable_scrub_cache = false;
            }
            "--cache-dir" => {
                i += 1;
                cache_dir = PathBuf::from(args.get(i).expect("--cache-dir value"));
            }
            "--dist-dir" => {
                i += 1;
                dist_dir = PathBuf::from(args.get(i).expect("--dist-dir value"));
                dist_dir_explicit = true;
            }
            "--project" => {
                i += 1;
                project_path = Some(PathBuf::from(args.get(i).expect("--project value")));
            }
            "--store-dir" => {
                i += 1;
                store_dir = Some(PathBuf::from(args.get(i).expect("--store-dir value")));
            }
            "--media-root" => {
                i += 1;
                media_root = Some(PathBuf::from(args.get(i).expect("--media-root value")));
            }
            "--manifest-dir" | "--u06-cache" => {
                i += 1;
                manifest_dir = Some(PathBuf::from(args.get(i).expect("--manifest-dir value")));
            }
            "--keymap-file" => {
                i += 1;
                keymap_file = Some(PathBuf::from(args.get(i).expect("--keymap-file value")));
            }
            "--out-dir" => {
                i += 1;
                out_dir = Some(PathBuf::from(args.get(i).expect("--out-dir value")));
            }
            "--u08-htp-copy" => {
                i += 1;
                u08_htp_copy = Some(PathBuf::from(args.get(i).expect("--u08-htp-copy value")));
            }
            "--u10-htp-copy" => {
                i += 1;
                u10_htp_copy = Some(PathBuf::from(args.get(i).expect("--u10-htp-copy value")));
            }
            "--u12-mv-copy" => {
                i += 1;
                u12_mv_copy = Some(PathBuf::from(args.get(i).expect("--u12-mv-copy value")));
            }
            "--u12-shorts-copy" => {
                i += 1;
                u12_shorts_copy = Some(PathBuf::from(args.get(i).expect("--u12-shorts-copy value")));
            }
            "--headless-u08" => {
                headless_u08 = true;
            }
            "--headless-u10" => {
                headless_u10 = true;
            }
            "--headless-u11" => {
                headless_u11 = true;
            }
            "--headless-u12" => {
                headless_u12 = true;
            }
            "--headless-server" => {
                headless_server = true;
            }
            "--machine-tag" => {
                i += 1;
                machine_tag = args.get(i).expect("--machine-tag value").clone();
            }
            "--cold-runs" => {
                i += 1;
                cold_runs = args.get(i).expect("--cold-runs value").parse().expect("u32");
            }
            "--warm-runs" => {
                i += 1;
                warm_runs = args.get(i).expect("--warm-runs value").parse().expect("u32");
            }
            "--measure-uncached-scrub" => {
                measure_uncached_scrub = true;
            }
            "--skip-uncached-scrub" => {
                measure_uncached_scrub = false;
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

    if !dist_dir_explicit {
        // Resolve a sibling/bundled dist/web when launched outside the repo cwd;
        // the embedded fallback in server.rs still serves index/assets if absent.
        let mut candidates: Vec<PathBuf> = Vec::new();
        if let Ok(cwd) = env::current_dir() {
            candidates.push(cwd.join("dist/web"));
        }
        if let Ok(exe) = env::current_exe() {
            if let Some(dir) = exe.parent() {
                candidates.push(dir.join("dist/web"));
                candidates.push(dir.join("../Resources/dist/web"));
                candidates.push(dir.join("../dist/web"));
                candidates.push(dir.join("../../dist/web"));
            }
        }
        if let Some(found) = candidates.into_iter().find(|p| p.join("index.html").is_file()) {
            dist_dir = found;
        }
    }

    let saved_surface_mode = if surface_mode_arg.is_none() {
        load_saved_surface_mode(&cache_dir)
    } else {
        None
    };
    let surface_mode = normalize_surface_mode(
        surface_mode_arg
            .as_deref()
            .or(saved_surface_mode.as_deref())
            .unwrap_or("embedded"),
    )
    .to_string();
    let initial_detached = surface_mode == "detached";

    let config = HostRuntimeConfig {
        surface_mode: surface_mode.clone(),
        autorun: autorun.clone(),
        enable_scrub_cache,
        cache_dir,
        dist_dir,
        project_path,
        store_dir,
        media_root,
        manifest_dir,
        keymap_file,
        out_dir,
        machine_tag,
        cold_runs,
        warm_runs,
        measure_uncached_scrub,
        u08_htp_copy,
        u10_htp_copy,
        u12_mv_copy,
        u12_shorts_copy,
    };

    if headless_server {
        use std::io::Write;
        let event_loop = EventLoopBuilder::<HostEvent>::with_user_event().build();
        let event_proxy = event_loop.create_proxy();
        let detached_surface_arc: Arc<Mutex<Option<Box<dyn PreviewSurface>>>> =
            Arc::new(Mutex::new(None));
        let state = ServerState::build(config, Arc::clone(&detached_surface_arc), event_proxy)
            .expect("initialize ServerState");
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
        println!("[montacut_desktop] Serving editor at http://{addr}/");
        println!("MONTACUT_HEADLESS_SERVER_READY http://{addr}/");
        let _ = std::io::stdout().flush();
        loop {
            std::thread::sleep(Duration::from_secs(3600));
        }
    }

    if headless_u08 && config.autorun == "u08_chorus_e2e" {
        let copy_root = config
            .u08_htp_copy
            .clone()
            .or_else(|| config.media_root.clone())
            .expect("--u08-htp-copy or --media-root required for --headless-u08");
        let run_out = config
            .out_dir
            .clone()
            .unwrap_or_else(|| config.cache_dir.join("u08_out"));
        let desktop_bin = env::current_exe().ok();
        let rep = montacut_desktop_lib::u08_harness::run_u08_chorus_e2e(
            &copy_root,
            &config.cache_dir,
            &run_out,
            desktop_bin.as_deref(),
        )
        .unwrap_or_else(|e| {
            eprintln!("[montacut_desktop] headless u08_chorus_e2e failed: {e}");
            process::exit(1);
        });
        println!(
            "U08_CHORUS_E2E: ok={} a01_diff={} proxy={} sw_ok={} hw_ok={}",
            rep.ok, rep.a01_diff_count, rep.a02_proxy_count, rep.sw_render.ok, rep.hw_render.ok
        );
        process::exit(if rep.ok { 0 } else { 1 });
    }

    if headless_u11 && config.autorun == "u11_shorts_e2e" {
        let work_root = config
            .media_root
            .clone()
            .unwrap_or_else(|| config.cache_dir.join("u11_work"));
        let run_out = config
            .out_dir
            .clone()
            .unwrap_or_else(|| config.cache_dir.join("u11_out"));
        let desktop_bin = env::current_exe().ok();
        let rep = montacut_desktop_lib::u11_harness::run_u11_shorts_e2e(
            &work_root,
            &config.cache_dir,
            &run_out,
            desktop_bin.as_deref(),
        )
        .unwrap_or_else(|e| {
            eprintln!("[montacut_desktop] headless u11_shorts_e2e failed: {e}");
            process::exit(1);
        });
        println!(
            "U11_SHORTS_E2E: ok={} fill_red={}/{} sub_px={}>{} sw_ok={} hw_ok={}",
            rep.ok,
            rep.fill_top_bar_red,
            rep.fill_bottom_bar_red,
            rep.subtitle_white_pixels_with,
            rep.subtitle_white_pixels_without,
            rep.sw_render.ok,
            rep.hw_render.ok
        );
        process::exit(if rep.ok { 0 } else { 1 });
    }

    if headless_u10 && (config.autorun == "u10_review_e2e" || config.autorun == "none") {
        let work_root = config
            .media_root
            .clone()
            .unwrap_or_else(|| config.cache_dir.join("u10_work"));
        let run_out = config
            .out_dir
            .clone()
            .unwrap_or_else(|| config.cache_dir.join("u10_out"));
        let desktop_bin = env::current_exe().ok();
        let rep = montacut_desktop_lib::u10_harness::run_u10_review_e2e(
            &work_root,
            &config.cache_dir,
            &run_out,
            desktop_bin.as_deref(),
            config.u10_htp_copy.as_deref(),
        )
        .unwrap_or_else(|e| {
            eprintln!("[montacut_desktop] headless u10_review_e2e failed: {e}");
            process::exit(1);
        });
        let report_path = run_out.join("u10_review_e2e_report.json");
        if let Ok(json_bytes) = serde_json::to_vec_pretty(&rep) {
            let _ = std::fs::write(&report_path, json_bytes);
        }
        let pass_count = rep.cases.iter().filter(|c| c.status == "PASS").count();
        let not_run_count = rep.cases.iter().filter(|c| c.status == "NOT_RUN").count();
        println!(
            "U10_REVIEW_E2E: ok={} pass={} not_run={} reopen_ok={} report={}",
            rep.ok,
            pass_count,
            not_run_count,
            rep.reopen_check.ok,
            report_path.display()
        );
        process::exit(if rep.ok { 0 } else { 1 });
    }

    if headless_u12 && (config.autorun == "u12_level2_e2e" || config.autorun == "none") {
        let work_root = config
            .media_root
            .clone()
            .unwrap_or_else(|| config.cache_dir.join("u12_work"));
        let run_out = config
            .out_dir
            .clone()
            .unwrap_or_else(|| config.cache_dir.join("u12_out"));
        let desktop_bin = env::current_exe().ok();
        let git_head = std::process::Command::new("git")
            .args(["rev-parse", "--short=12", "HEAD"])
            .output()
            .ok()
            .and_then(|o| String::from_utf8(o.stdout).ok())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "unknown".into());
        let rep = montacut_desktop_lib::u12_harness::run_u12_e2e(
            &work_root,
            &config.cache_dir,
            &run_out,
            desktop_bin.as_deref(),
            &config.machine_tag,
            &git_head,
            config.u10_htp_copy.as_deref(),
            config.u12_mv_copy.as_deref(),
            config.u12_shorts_copy.as_deref(),
        )
        .unwrap_or_else(|e| {
            eprintln!("[montacut_desktop] headless u12_level2_e2e failed: {e}");
            process::exit(1);
        });
        let report_path = run_out.join("u12_harness_report.json");
        if let Ok(json_bytes) = serde_json::to_vec_pretty(&rep) {
            let _ = std::fs::write(&report_path, json_bytes);
        }
        let auto_pass = rep
            .summary
            .auto_gates
            .values()
            .filter(|g| g.status == "PASS")
            .count();
        let real_not_run = rep
            .summary
            .real_work_gates
            .values()
            .filter(|g| g.status == "NOT_RUN")
            .count();
        println!(
            "U12_LEVEL2_E2E: ok={} auto_pass={} real_not_run={} status={} report={}",
            rep.ok,
            auto_pass,
            real_not_run,
            rep.summary.level2_overall_status,
            report_path.display()
        );
        process::exit(if rep.ok { 0 } else { 1 });
    }

    platform_window::disable_app_nap();

    let is_autorun = config.autorun != "none";
    let event_loop = EventLoopBuilder::<HostEvent>::with_user_event().build();
    let event_proxy = event_loop.create_proxy();

    let main_window = WindowBuilder::new()
        .with_title("Montacut Desktop Editor")
        .with_inner_size(LogicalSize::new(1480.0, 920.0))
        .with_position(LogicalPosition::new(40.0, 48.0))
        .build(&event_loop)
        .expect("build main window");

    let detached_surface_arc: Arc<Mutex<Option<Box<dyn PreviewSurface>>>> =
        Arc::new(Mutex::new(None));

    let state = ServerState::build(
        config,
        Arc::clone(&detached_surface_arc),
        event_proxy.clone(),
    )
    .expect("initialize ServerState");

    // The detached Metal window is created up-front but stays hidden while the
    // default app-integrated (embedded) preview is active. This makes the
    // integrated <-> detached toggle instant without rebuilding the surface.
    let detached_window: Option<Window> = {
        let canvas = {
            let host = state.host.lock().expect("host lock");
            project_canvas(host.session.project())
        };
        let aspect = (canvas.width as f64) / (canvas.height as f64).max(1.0);
        let init_w = if aspect < 1.0 { 360.0 } else { 640.0 };
        let init_h = (init_w / aspect).round().max(240.0);
        let d_win = WindowBuilder::new()
            .with_title("Montacut Metal Preview")
            .with_inner_size(LogicalSize::new(init_w, init_h))
            .with_position(LogicalPosition::new(860.0, 72.0))
            .with_visible(initial_detached)
            .build(&event_loop)
            .expect("build detached metal preview window");
        let surf = create_preview_surface(&d_win, canvas)
            .expect("attach preview surface to detached window");
        platform_window::register_detached_window(&d_win);
        println!(
            "[montacut_desktop] Preview surface ready mode={} backend={} device={} ({}x{})",
            surface_mode,
            surf.backend_kind(),
            surf.device_name(),
            canvas.width,
            canvas.height
        );
        if let Ok(mut g) = detached_surface_arc.lock() {
            *g = Some(surf);
        }
        Some(d_win)
    };

    if is_autorun {
        let wd_state = Arc::clone(&state);
        let wd_proxy = event_proxy.clone();
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_secs(2));
            let elapsed_ms = wd_state.start_instant.elapsed().as_millis() as u64;
            let last_ms = wd_state.last_activity_ms.load(Ordering::Acquire);
            let idle_ms = elapsed_ms.saturating_sub(last_ms);
            if elapsed_ms >= watchdog_secs.saturating_mul(1000)
                || idle_ms >= stall_secs.saturating_mul(1000)
            {
                let _ = wd_proxy.send_event(HostEvent::Shutdown);
                std::thread::sleep(Duration::from_secs(2));
                process::exit(3);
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
    println!("[montacut_desktop] Serving editor at {app_url}");

    let webview =
        build_webview(&main_window, &app_url, event_proxy.clone()).expect("build main WKWebView");
    platform_window::activate_app(
        &main_window,
        detached_window.as_ref(),
        state.detached_visible.load(Ordering::Acquire),
    );

    let monitors: Vec<_> = event_loop.available_monitors().collect();
    let mut monitor_toggle = 0usize;
    let mut detached_mods = ModifiersState::empty();
    let mut main_mods = ModifiersState::empty();

    event_loop.run(move |event, _target, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::NewEvents(StartCause::Init) => {
                let d_vis = state.detached_visible.load(Ordering::Acquire);
                if d_vis && let Some(ref dw) = detached_window {
                    platform_window::place_detached_beside_main(&main_window, dw);
                }
                platform_window::activate_app(&main_window, detached_window.as_ref(), d_vis);
                ensure_visible_monitor(&main_window, detached_window.as_ref(), d_vis, &monitors);
                if d_vis && let Some(ref dw) = detached_window {
                    platform_window::bring_detached_to_front(dw);
                }
            }
            Event::WindowEvent {
                window_id,
                event: WindowEvent::CloseRequested,
                ..
            } => {
                // Closing the detached Metal window only hides it; the editor session remains alive
                // and can reopen it without exiting the whole app.
                if let Some(ref dw) = detached_window
                    && window_id == dw.id()
                {
                    dw.set_visible(false);
                    let mode = state.apply_surface_mode("embedded");
                    let _ = state.detached_tx.send(
                        serde_json::json!({
                            "kind": "detached_visibility",
                            "detached_visible": false,
                            "surface_mode": mode
                        })
                        .to_string(),
                    );
                    main_window.set_focus();
                    return;
                }
                state.playback_running.store(false, Ordering::Release);
                state.audio_player.stop();
                flush_project_on_shutdown(&state);
                *control_flow = ControlFlow::Exit;
            }
            Event::WindowEvent {
                window_id,
                event: WindowEvent::Focused(true),
                ..
            } => {
                if window_id == main_window.id()
                    && state.detached_visible.load(Ordering::Acquire)
                    && let Some(ref dw) = detached_window
                {
                    platform_window::bring_detached_to_front(dw);
                }
            }
            Event::WindowEvent {
                window_id,
                event: WindowEvent::ModifiersChanged(mods),
                ..
            } => {
                if let Some(ref dw) = detached_window
                    && window_id == dw.id()
                {
                    detached_mods = mods;
                } else if window_id == main_window.id() {
                    main_mods = mods;
                }
            }
            Event::WindowEvent {
                window_id,
                event:
                    WindowEvent::KeyboardInput {
                        event: ref key_ev, ..
                    },
                ..
            } => {
                if key_ev.state == ElementState::Pressed
                    && key_code_string(key_ev.physical_key) == "KeyQ"
                    && ((detached_window.as_ref().is_some_and(|dw| window_id == dw.id())
                        && detached_mods.super_key())
                        || (window_id == main_window.id() && main_mods.super_key()))
                {
                    state.playback_running.store(false, Ordering::Release);
                    state.audio_player.stop();
                    flush_project_on_shutdown(&state);
                    *control_flow = ControlFlow::Exit;
                    std::thread::spawn(|| {
                        std::thread::sleep(Duration::from_secs(2));
                        process::exit(0);
                    });
                    return;
                }
                if let Some(ref dw) = detached_window
                    && window_id == dw.id()
                    && key_ev.state == ElementState::Pressed
                {
                    let code = key_code_string(key_ev.physical_key);
                    let _ = state.detached_tx.send(
                        serde_json::json!({
                            "kind": "detached_keydown",
                            "code": code,
                            "shift": detached_mods.shift_key(),
                            "ctrl": detached_mods.control_key(),
                            "meta": detached_mods.super_key(),
                            "alt": detached_mods.alt_key(),
                        })
                        .to_string(),
                    );
                    // Escape in detached viewer returns keyboard focus cleanly to main editor window
                    if code == "Escape" {
                        main_window.set_focus();
                    }
                }
            }
            Event::UserEvent(HostEvent::ExternalFilesDropped(payload)) => {
                let script = platform_drag_drop::dispatch_script(&payload);
                let _ = webview.evaluate_script(&script);
            }
            Event::UserEvent(HostEvent::Shutdown) => {
                state.playback_running.store(false, Ordering::Release);
                state.audio_player.stop();
                flush_project_on_shutdown(&state);
                *control_flow = ControlFlow::Exit;
                std::thread::spawn(|| {
                    std::thread::sleep(Duration::from_secs(2));
                    process::exit(0);
                });
            }
            Event::UserEvent(HostEvent::DetachedVisibilityChanged(vis)) => {
                state.detached_visible.store(vis, Ordering::Release);
            }
            Event::UserEvent(HostEvent::DetachedKeyInput {
                code,
                shift,
                ctrl,
                meta,
                alt,
            }) => {
                let _ = state.detached_tx.send(
                    serde_json::json!({
                        "kind": "detached_keydown",
                        "code": code,
                        "shift": shift,
                        "ctrl": ctrl,
                        "meta": meta,
                        "alt": alt,
                    })
                    .to_string(),
                );
            }
            Event::UserEvent(HostEvent::WindowAction {
                action,
                width,
                height,
                reply,
            }) => {
                let sf = main_window.scale_factor();
                let res: Result<WindowActionReport, String> = match action.as_str() {
                    "focus" | "focus_main" => {
                        let d_vis = state.detached_visible.load(Ordering::Acquire);
                        platform_window::activate_app(&main_window, detached_window.as_ref(), d_vis);
                        let cur = main_window.inner_size().to_logical::<u32>(sf);
                        Ok(WindowActionReport {
                            ok: true,
                            width: cur.width,
                            height: cur.height,
                            scale_factor: sf,
                            fullscreen: platform_window::simple_fullscreen(&main_window),
                            surface_mode: state.current_surface_mode(),
                            detached_visible: d_vis,
                            focus_ok: true,
                            reopen_ms: None,
                            detail: format!("{action} complete"),
                        })
                    }
                    "hide_detached" => {
                        if let Some(ref dw) = detached_window {
                            dw.set_visible(false);
                        }
                        let mode = state.apply_surface_mode("embedded");
                        let _ = state.detached_tx.send(
                            serde_json::json!({
                                "kind": "detached_visibility",
                                "detached_visible": false,
                                "surface_mode": mode
                            })
                            .to_string(),
                        );
                        main_window.set_focus();
                        let cur = main_window.inner_size().to_logical::<u32>(sf);
                        Ok(WindowActionReport {
                            ok: true,
                            width: cur.width,
                            height: cur.height,
                            scale_factor: sf,
                            fullscreen: platform_window::simple_fullscreen(&main_window),
                            surface_mode: state.current_surface_mode(),
                            detached_visible: false,
                            focus_ok: true,
                            reopen_ms: None,
                            detail: "detached hidden".into(),
                        })
                    }
                    "reopen_detached" => {
                        let t0 = Instant::now();
                        if let Some(ref dw) = detached_window {
                            platform_window::place_detached_beside_main(&main_window, dw);
                            dw.set_visible(true);
                            platform_window::bring_detached_to_front(dw);
                        }
                        let mode = state.apply_surface_mode(if detached_window.is_some() {
                            "detached"
                        } else {
                            "embedded"
                        });
                        let _ = state.detached_tx.send(
                            serde_json::json!({
                                "kind": "detached_visibility",
                                "detached_visible": state.detached_visible.load(Ordering::Acquire),
                                "surface_mode": mode
                            })
                            .to_string(),
                        );
                        let cur = main_window.inner_size().to_logical::<u32>(sf);
                        Ok(WindowActionReport {
                            ok: detached_window.is_some(),
                            width: cur.width,
                            height: cur.height,
                            scale_factor: sf,
                            fullscreen: platform_window::simple_fullscreen(&main_window),
                            surface_mode: state.current_surface_mode(),
                            detached_visible: state.detached_visible.load(Ordering::Acquire),
                            focus_ok: true,
                            reopen_ms: Some(t0.elapsed().as_secs_f64() * 1000.0),
                            detail: "detached reopened".into(),
                        })
                    }
                    "resize" => {
                        let w = width.unwrap_or(1480);
                        let h = height.unwrap_or(920);
                        main_window.set_inner_size(LogicalSize::new(w as f64, h as f64));
                        Ok(WindowActionReport {
                            ok: true,
                            width: w,
                            height: h,
                            scale_factor: sf,
                            fullscreen: platform_window::simple_fullscreen(&main_window),
                            surface_mode: state.current_surface_mode(),
                            detached_visible: state.detached_visible.load(Ordering::Acquire),
                            focus_ok: true,
                            reopen_ms: None,
                            detail: format!("resized {w}x{h}"),
                        })
                    }
                    "fullscreen" => {
                        let next_fs = !platform_window::simple_fullscreen(&main_window);
                        let ok = platform_window::set_simple_fullscreen(&main_window, next_fs);
                        let cur = main_window.inner_size().to_logical::<u32>(sf);
                        Ok(WindowActionReport {
                            ok,
                            width: cur.width,
                            height: cur.height,
                            scale_factor: sf,
                            fullscreen: platform_window::simple_fullscreen(&main_window),
                            surface_mode: state.current_surface_mode(),
                            detached_visible: state.detached_visible.load(Ordering::Acquire),
                            focus_ok: true,
                            reopen_ms: None,
                            detail: format!("simple_fullscreen={next_fs}"),
                        })
                    }
                    "scale_probe" | "monitor_info" => {
                        if action == "scale_probe" && monitors.len() > 1 {
                            monitor_toggle = (monitor_toggle + 1) % monitors.len();
                            let pos = monitors[monitor_toggle].position();
                            main_window.set_outer_position(pos);
                        }
                        let cur = main_window.inner_size().to_logical::<u32>(sf);
                        Ok(WindowActionReport {
                            ok: true,
                            width: cur.width,
                            height: cur.height,
                            scale_factor: main_window.scale_factor(),
                            fullscreen: platform_window::simple_fullscreen(&main_window),
                            surface_mode: state.current_surface_mode(),
                            detached_visible: state.detached_visible.load(Ordering::Acquire),
                            focus_ok: true,
                            reopen_ms: None,
                            detail: format!("monitors={} sf={:.2}", monitors.len(), sf),
                        })
                    }
                    "restore" => {
                        if platform_window::simple_fullscreen(&main_window) {
                            let _ = platform_window::set_simple_fullscreen(&main_window, false);
                        }
                        main_window.set_inner_size(LogicalSize::new(1480.0, 920.0));
                        let d_vis = state.detached_visible.load(Ordering::Acquire);
                        platform_window::activate_app(&main_window, detached_window.as_ref(), d_vis);
                        Ok(WindowActionReport {
                            ok: true,
                            width: 1480,
                            height: 920,
                            scale_factor: main_window.scale_factor(),
                            fullscreen: platform_window::simple_fullscreen(&main_window),
                            surface_mode: state.current_surface_mode(),
                            detached_visible: d_vis,
                            focus_ok: true,
                            reopen_ms: None,
                            detail: "restored".into(),
                        })
                    }
                    other => Err(format!("unknown window action {other}")),
                };
                let _ = reply.send(res);
            }
            _ => {}
        }
    });
}
