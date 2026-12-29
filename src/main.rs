mod p0_check;
mod preview;
mod render;
mod speaker;
mod audio_queue;
mod surface_checks;
use slint::{ComponentHandle, Model, ModelRc, SharedString};
slint::include_modules!();

const TABLES: [&str; 3] = [
    include_str!("../i18n/ko.txt"),
    include_str!("../i18n/en.txt"),
    include_str!("../i18n/ja.txt"),
];

fn labels(index: usize) -> ModelRc<SharedString> {
    let rows = TABLES[index]
        .lines()
        .map(SharedString::from)
        .collect::<Vec<_>>();
    ModelRc::from(rows.as_slice())
}

fn apply_preview(window: &MainWindow, p: &preview::Preview) {
    window.set_preview(slint::Image::from_rgba8(p.pixels.clone()));
    window.set_status(p.status.as_str().into());
}

fn install_window_edits(
    window: &MainWindow,
    media: &std::path::Path,
    commands: [preview::Edit; 5],
) -> Result<
    (
        std::rc::Rc<std::cell::RefCell<preview::AddClipSession>>,
        std::rc::Rc<std::cell::RefCell<Option<(serde_json::Value, serde_json::Value)>>>,
    ),
    String,
> {
    install_session_edits(
        window,
        preview::AddClipSession::open(media, montacut_protocol::Source::Ui)?,
        commands,
        0,
        "c",
    )
}

fn install_session_edits(
    window: &MainWindow,
    session: preview::AddClipSession,
    commands: [preview::Edit; 5],
    timeline_start: u64,
    clip_id: &'static str,
) -> Result<
    (
        std::rc::Rc<std::cell::RefCell<preview::AddClipSession>>,
        std::rc::Rc<std::cell::RefCell<Option<(serde_json::Value, serde_json::Value)>>>,
    ),
    String,
> {
    let session = std::rc::Rc::new(std::cell::RefCell::new(session));
    let timeline = std::cell::RefCell::new(preview::Timeline::default());
    let weak = window.as_weak();
    let held = session.clone();
    let receipt = std::rc::Rc::new(std::cell::RefCell::new(None));
    let callback_receipt = receipt.clone();
    window.on_edit(move |i| {
        let Some(w) = weak.upgrade() else { return };
        w.set_failure("".into());
        let Some(command) = commands.get(i as usize) else {
            return;
        };
        if let preview::Edit::AddClip(_, start, end) = command {
            let start_frame = (*start * 30.).round() as u64;
            let end_frame = (*end * 30.).round() as u64;
            let result = (|| -> Result<preview::Timeline, String> {
                if start_frame as f64 != *start * 30. || end_frame as f64 != *end * 30. {
                    return Err("AddClip requires exact 30/1 frame boundaries".into());
                }
                let mut session = held.borrow_mut();
                let (request, reply) =
                    session.submit(clip_id, start_frame, end_frame, timeline_start)?;
                if reply["outcome"] != "Committed" || reply["changed"] != true {
                    return Err(format!("AddClip engine response {}", reply["outcome"]));
                }
                let rows = session.refresh()?;
                if rows[2]["revision"] != reply["newRevision"]
                    || !rows
                        .iter()
                        .any(|row| row["kind"] == "clips" && row["id"] == clip_id)
                {
                    return Err("AddClip committed projection mismatch".into());
                }
                let projected = session.timeline()?;
                *callback_receipt.borrow_mut() = Some((request, reply.clone()));
                eprintln!(
                    "{}",
                    serde_json::json!({"uiAddClip":"appliedAfterEngineCommit",
                    "source":"ui","role":"owner.ui","revision":reply["newRevision"],
                    "clipId":clip_id})
                );
                Ok(projected)
            })();
            match result {
                Ok(projected) => {
                    *timeline.borrow_mut() = projected;
                    timeline.borrow().bind(&w);
                    match held.borrow_mut().media_frame(0, false) {
                        Ok(frame) => apply_preview(&w, &frame),
                        Err(error) => {
                            w.set_failure(error.into());
                            return;
                        }
                    }
                }
                Err(error) => w.set_failure(error.into()),
            }
            return;
        }
        let edited = if let preview::Edit::PlaceAudio(_, at, _, _) = command {
            let mut session = held.borrow_mut();
            session
                .place(
                    std::path::Path::new(w.get_sound().as_str()),
                    (*at * 30.).round() as u64,
                )
                .and_then(|_| session.timeline())
        } else {
            held.borrow_mut().edit(command.clone())
        };
        match edited {
            Ok(projected) => {
                *timeline.borrow_mut() = projected;
                timeline.borrow().bind(&w);
                match held.borrow_mut().media_frame(0, false) {
                    Ok(frame) => apply_preview(&w, &frame),
                    Err(error) => {
                        w.set_failure(error.into());
                        return;
                    }
                }
            }
            Err(error) => w.set_failure(error.into()),
        }
    });
    Ok((session, receipt))
}

fn addclip_normalized(
    response: &serde_json::Value,
    rows: &[serde_json::Value],
) -> serde_json::Value {
    serde_json::json!({"outcome":response["outcome"],"changed":response["changed"],
        "revision":rows[2]["revision"],
        "clips":rows.iter().filter(|row| row["kind"] == "clips").collect::<Vec<_>>()})
}

fn addclip_p99_check(args: &[String]) -> Result<serde_json::Value, String> {
    if args.len() != 4 || args[0] != "--media" || args[2] != "--project" {
        return Err("usage: --addclip-p99-check --media FILE --project tmp/RUN/report.json".into());
    }
    let media = std::path::Path::new(&args[1]);
    let output = std::path::Path::new(&args[3]);
    let parent = output
        .parent()
        .ok_or("report parent")?
        .canonicalize()
        .map_err(|_| "report parent")?;
    let tmp = std::env::current_dir()
        .map_err(|_| "cwd")?
        .join("tmp")
        .canonicalize()
        .map_err(|_| "tmp")?;
    if !parent.starts_with(tmp)
        || output.exists()
        || output.file_name().and_then(|name| name.to_str()) != Some("report.json")
    {
        return Err("report must be new report.json under isolated tmp".into());
    }

    // Exercise the actual on_edit callback installed by the normal application.
    let canvas = render::Canvas::new()?;
    let window = canvas.window();
    let steps = preview::steps(media, std::path::Path::new("fixture.wav"))?;
    let (ui_session, ui_receipt) = install_window_edits(window, media, steps)?;
    let ui_before = ui_session.borrow().rows()?;
    let ui_blocks_before = window.get_video_blocks().row_count();
    window.invoke_edit(0);
    if !window.get_failure().is_empty() {
        return Err(format!(
            "UI AddClip callback failed: {}",
            window.get_failure()
        ));
    }
    let ui_after = ui_session.borrow().rows()?;
    let ui_blocks_after = window.get_video_blocks().row_count();
    if ui_blocks_before != 0 || ui_blocks_after != 1 || ui_after[2]["revision"] != "1" {
        return Err("UI projection was not published after engine commit".into());
    }
    let (ui_request, ui_response) = ui_receipt
        .borrow()
        .clone()
        .ok_or("UI callback did not record a committed request")?;
    let ui_normalized = addclip_normalized(&ui_response, &ui_after);
    let ui = serde_json::json!({"source":"ui","role":ui_session.borrow().role(),
        "beforeRevision":ui_before[2]["revision"],"afterRevision":ui_after[2]["revision"],
        "blocksBefore":ui_blocks_before,"blocksAfter":ui_blocks_after,
        "callbackCommitted":ui_response["outcome"] == "Committed","request":ui_request,"response":ui_response,
        "normalized":ui_normalized});
    drop(canvas);
    drop(ui_session);

    let mut cli_session = preview::AddClipSession::open(media, montacut_protocol::Source::Tool)?;
    let cli_before = cli_session.rows()?;
    let (cli_request, cli_response) = cli_session.submit("c", 60, 420, 0)?;
    let cli_after = cli_session.rows()?;
    let cli_normalized = addclip_normalized(&cli_response, &cli_after);
    let first_id =
        serde_json::from_value(cli_request["commandId"].clone()).map_err(|_| "command ID")?;
    cli_session.mark_pending_for_status_check(first_id)?;
    let blocked = cli_session
        .submit("c2", 0, 30, 360)
        .err()
        .ok_or("pending submission was not blocked")?;
    let pending_rows = cli_session.rows()?;
    let status = cli_session.resolve_pending()?;
    if status["outcome"] != "Committed"
        || pending_rows != cli_after
        || !blocked.contains("pending command")
    {
        return Err("pending status recovery mismatch".into());
    }
    let (rejected_request, rejected_response) = cli_session.submit("c", 60, 420, 0)?;
    let rejected_rows = cli_session.rows()?;
    if rejected_response["outcome"] != "Rejected"
        || rejected_response["changed"] != false
        || rejected_rows != cli_after
    {
        return Err("rejected duplicate changed projection".into());
    }
    let (retry_request, retry_response) = cli_session.submit("c2", 0, 30, 360)?;
    let second = cli_session.refresh()?;
    if retry_response["outcome"] != "Committed"
        || second[2]["revision"] != "2"
        || second.iter().filter(|row| row["kind"] == "clips").count() != 2
    {
        return Err("continuing session second AddClip failed".into());
    }
    let cli = serde_json::json!({"source":"tool","role":cli_session.role(),
        "beforeRevision":cli_before[2]["revision"],"request":cli_request,"response":cli_response,
        "normalized":cli_normalized,"rejectedRequest":rejected_request,
        "rejectedResponse":rejected_response,"rejectedUnchanged":true,
        "pendingBlocked":blocked,"pendingStatus":status,
        "pendingUnchanged":true,"retryRequest":retry_request,"retryResponse":retry_response,
        "secondRevision":second[2]["revision"],
        "secondClips":second.iter().filter(|row| row["kind"] == "clips").collect::<Vec<_>>()});
    cli_session.close()?;

    let mut ai_session = preview::AddClipSession::open(media, montacut_protocol::Source::Ai)?;
    let ai_before = ai_session.rows()?;
    let (ai_request, ai_response) = ai_session.submit("c", 60, 420, 0)?;
    let ai_after = ai_session.refresh()?;
    let ai = serde_json::json!({"source":"ai","role":ai_session.role(),
        "beforeRevision":ai_before[2]["revision"],"request":ai_request,
        "response":ai_response,"normalized":addclip_normalized(&ai_response, &ai_after)});
    ai_session.close()?;

    let equal = ui_normalized == cli_normalized && cli_normalized == ai["normalized"];
    if !equal
        || ui_before[2]["revision"] != "0"
        || cli_before[2]["revision"] != "0"
        || ai_before[2]["revision"] != "0"
        || ui["role"] != "owner.ui"
        || ui["request"]["source"] != "ui"
        || ai["role"] != "agent.ai"
        || ai["request"]["source"] != "ai"
        || cli["role"] != "tool.editor"
        || cli["request"]["source"] != "tool"
    {
        return Err("three-role normalized comparison or authentication mismatch".into());
    }
    let report = serde_json::json!({"ok":true,"threeOfThreeEqual":equal,
        "engineMedia":false,"screenCapture":false,"speakerOutput":false,
        "ui":ui,"cli":cli,"ai":ai});
    std::fs::write(output, report.to_string()).map_err(|_| "report write")?;
    Ok(report)
}

fn check_split(rows: &[serde_json::Value], last: bool) -> Result<preview::Edit, String> {
    let mut clips = rows
        .iter()
        .filter(|row| {
            row["kind"] == "clips"
                && row["refs"].as_array().is_some_and(|refs| {
                    refs.iter().any(|link| {
                        link["kind"] == "tracks"
                            && rows.iter().any(|track| {
                                track["kind"] == "tracks"
                                    && track["type"] == "video"
                                    && track["id"] == link["id"]
                            })
                    })
                })
        })
        .collect::<Vec<_>>();
    clips.sort_by_key(|row| row["startFrame"].as_u64().unwrap_or(u64::MAX));
    let clip = if last { clips.last() } else { clips.first() }.ok_or("check clip")?;
    let id = clip["id"]
        .as_str()
        .and_then(|s| {
            if s == "c" {
                Some(1)
            } else {
                s.strip_prefix("c").and_then(|v| v.parse().ok())
            }
        })
        .unwrap_or(1);
    let start = clip["sourceStart"].as_u64().ok_or("clip source start")?;
    let end = clip["sourceEnd"].as_u64().ok_or("clip source end")?;
    Ok(preview::Edit::Split(id, ((start + end) / 2) as f64 / 30.0))
}

fn save_resume_check(args: &[String]) -> Result<serde_json::Value, String> {
    if args.len() != 4 || args[0] != "--save-resume-check" {
        return Err("usage: --save-resume-check MEDIA PROJECT.json save|resume".into());
    }
    let media = std::path::Path::new(&args[1]);
    let project = std::path::Path::new(&args[2]);
    let phase = args[3].as_str();
    if !project.is_absolute() || !project.parent().is_some_and(std::path::Path::is_dir) {
        return Err("project path must be absolute with existing parent".into());
    }
    let marker = project.with_extension("resume-check.json");
    if phase == "save" {
        let mut session = preview::AddClipSession::import(media)?;
        let split = check_split(&session.rows()?, false)?;
        session.edit(split)?;
        let saved_hash = session.hash()?;
        let before_save_dirty = session.rows()?[3]["dirty"].clone();
        let file_hash = session.save_media(project)?;
        let marker_value = serde_json::json!({"timelineHash":saved_hash,"fileHash":file_hash});
        std::fs::write(&marker, marker_value.to_string())
            .map_err(|e| format!("marker write {e}"))?;
        let report = serde_json::json!({"phase":"save","timelineHash":saved_hash,
            "fileHash":file_hash,"beforeSaveDirty":before_save_dirty,
            "afterSaveDirty":session.rows()?[3]["dirty"],"fileBytes":std::fs::metadata(project).map_err(|e|format!("project stat {e}"))?.len()});
        session.close()?;
        return Ok(report);
    }
    if phase != "resume" {
        return Err("phase must be save or resume".into());
    }
    let expected: serde_json::Value =
        serde_json::from_slice(&std::fs::read(&marker).map_err(|e| format!("resume marker {e}"))?)
            .map_err(|e| format!("resume marker JSON {e}"))?;
    let mut session = preview::AddClipSession::restore(project)?;
    let resumed_hash = session.hash()?;
    let resumed_dirty = session.rows()?[3]["dirty"].clone();
    if expected["timelineHash"] != resumed_hash {
        return Err(format!(
            "resume timeline hash mismatch expected={} actual={resumed_hash}",
            expected["timelineHash"]
        ));
    }
    let split = check_split(&session.rows()?, true)?;
    session.edit(split)?;
    let edited_hash = session.hash()?;
    let edited_dirty = session.rows()?[3]["dirty"].clone();
    // A regular file cannot serve as the parent of a temporary save.
    if session.save_media(&project.join("blocked")).is_ok()
        || montacut_protocol::sha256(&std::fs::read(project).map_err(|e| e.to_string())?)
            != expected["fileHash"]
        || session.rows()?[3]["dirty"] != true
    {
        return Err("failed save lost original or unsaved changes".into());
    }
    session.command("history.undo", serde_json::json!({}))?;
    let undo_dirty = session.rows()?[3]["dirty"].clone();
    if session.hash()? != resumed_hash || undo_dirty != false || edited_dirty != true {
        return Err("undo did not return to clean save point".into());
    }
    session.edit(check_split(&session.rows()?, true)?)?;
    if session.hash()? != edited_hash || session.rows()?[3]["dirty"] != true {
        return Err("re-edit mismatch".into());
    }
    let second_file_hash = session.save_media(project)?;
    let report = serde_json::json!({"phase":"resume","expectedTimelineHash":expected["timelineHash"],
        "resumedTimelineHash":resumed_hash,"editedTimelineHash":edited_hash,
        "secondFileHash":second_file_hash,"secondSaveBytes":std::fs::metadata(project).map_err(|e|format!("project stat {e}"))?.len(),
        "resumedDirty":resumed_dirty,"editedDirty":edited_dirty,"failedSavePreserved":true,"undoDirty":undo_dirty,"dirtyAfterSecondSave":session.rows()?[3]["dirty"]});
    session.close()?;
    Ok(report)
}

fn main() -> Result<(), slint::PlatformError> {
    if std::env::args().nth(1).as_deref() == Some("--smoke-test") {
        println!(
            "Montacut P0 | free editing toolbar | media | engine preview offline | inspector | static timeline V1/V2/A1 | status | AboutSlint"
        );
        for (lang, table) in ["KO", "EN", "JA"].iter().zip(TABLES) {
            let rows: Vec<_> = table.lines().collect();
            assert_eq!(rows.len(), 42);
            assert!(rows.iter().all(|s| !s.trim().is_empty()));
            println!("{lang} {}", rows.join(" / "));
        }
        println!("Engine offline | no connection attempted | default KO | no window created");
        return Ok(());
    }
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    if matches!(args.first().map(String::as_str),Some("--surface-check"|"--run-through-check"|"--run-through-resume")) {
        match surface_checks::run(&args){Ok(report)=>println!("{report}"),Err(error)=>{println!("{}",serde_json::json!({"ok":false,"error":error}));std::process::exit(1);}}
        return Ok(());
    }
    if args.first().map(String::as_str)==Some("--commercial-check") {
        match preview::engine_media::commercial_check::run(&args[1..]) {
            Ok(report)=>println!("{report}"),Err(error)=>{println!("{}",serde_json::json!({"ok":false,"error":error}));std::process::exit(1);}
        }return Ok(());
    }
    if args.first().map(String::as_str) == Some("--p0-check") {
        match p0_check::run(&args) {
            Ok(report) => println!("{report}"),
            Err(error) => { println!("{}", serde_json::json!({"ok":false,"error":error})); std::process::exit(1); }
        }
        return Ok(());
    }
    if args.first().map(String::as_str) == Some("--speaker-latency-check") {
        match speaker::check_json() {
            Ok(report) => println!("{report}"),
            Err(error) => {
                println!("{}", serde_json::json!({"ok":false,"error":error}));
                std::process::exit(1);
            }
        }
        return Ok(());
    }
    if args.first().map(String::as_str) == Some("--save-resume-check") {
        match save_resume_check(&args) {
            Ok(report) => println!("{report}"),
            Err(error) => {
                println!("{}", serde_json::json!({"ok":false,"error":error}));
                std::process::exit(1);
            }
        }
        return Ok(());
    }
    if args.first().map(String::as_str) == Some("--r109-p003") {
        match preview::r109_p003::run(&args[1..]) {
            Ok(report) => println!("{report}"),
            Err(error) => {
                println!("{}", serde_json::json!({"ok":false,"error":error}));
                std::process::exit(1);
            }
        }
        return Ok(());
    }
    if args.first().map(String::as_str) == Some("--engine-media-check") {
        match preview::engine_media_check(&args[1..]) {
            Ok(report) => println!("{report}"),
            Err(error) => {
                println!("{}", serde_json::json!({"ok":false,"error":error}));
                std::process::exit(1);
            }
        }
        return Ok(());
    }
    if args.first().map(String::as_str) == Some("--addclip-p99-check") {
        match addclip_p99_check(&args[1..]) {
            Ok(report) => println!("{report}"),
            Err(error) => {
                println!("{}", serde_json::json!({"ok":false,"error":error}));
                std::process::exit(1)
            }
        }
        return Ok(());
    }
    if args.first().map(String::as_str) == Some("--addclip-check") {
        match preview::addclip_check(&args[1..]) {
            Ok(report) => println!("{report}"),
            Err(error) => {
                println!("{}", serde_json::json!({"ok":false,"error":error}));
                std::process::exit(1)
            }
        }
        return Ok(());
    }
    if matches!(
        args.first().map(String::as_str),
        Some("--edit-check" | "--resume-check")
    ) {
        match preview::edit_check(&args) {
            Ok(report) => println!("{report}"),
            Err(error) => {
                println!("{}", serde_json::json!({"ok":false,"error":error}));
                std::process::exit(1)
            }
        }
        return Ok(());
    }
    if matches!(
        args.first().map(String::as_str),
        Some("--repeat-edit-check" | "--repeat-resume-check")
    ) {
        match preview::repeat_check(&args) {
            Ok(report) => println!("{report}"),
            Err(error) => {
                println!("{}", serde_json::json!({"ok":false,"error":error}));
                std::process::exit(1)
            }
        }
        return Ok(());
    }
    let mut opts = preview::parse(args.clone().into_iter());
    let window_edits = preview::window_steps(&args);
    if let Ok((media, _)) = &window_edits {
        opts = preview::parse(["--media".into(), media.clone()].into_iter());
    }
    if std::env::args().any(|s| {
        matches!(
            s.as_str(),
            "--engine-frame-check" | "--render-window" | "--playback-check"
        )
    }) {
        match opts.and_then(|args| {
            if args.playback {
                return preview::playback(args);
            }
            let output = args.window.clone();
            let mut p = preview::run(args)?;
            if let Some(path) = output {
                let frame = format!("p100-{}.ppm", std::process::id());
                p.save(&frame)?;
                p.evidence["window"] = render::save(&p, &path)?;
                p.evidence["frameFile"] = frame.into();
            } else {
                p.save("p100-frame.ppm")?;
            }
            Ok(p.evidence)
        }) {
            Ok(report) => println!("{report}"),
            Err(error) => {
                println!("{}", serde_json::json!({"ok":false,"error":error}));
                std::process::exit(1)
            }
        }
        return Ok(());
    }
    if args.first().is_some_and(|s| s == "--surface-offscreen") {
        let mut canvas = render::Canvas::new().expect("canvas");
        let w = canvas.window().clone_strong();
        let _state = install_surface(&w);
        canvas.draw().unwrap();
        if std::path::Path::new("gui-surface-evidence-20261229/project.json").is_file() {
            w.set_project("gui-surface-evidence-20261229/project.json".into());
            pointer(&w, 6);
        } else {
            pointer(&w, 0);
        }
        let failed = !w.get_failure().is_empty();
        canvas.draw().unwrap();
        let evidence = canvas
            .png(std::path::Path::new(
                "gui-surface-evidence-20261229/offscreen.png",
            ))
            .unwrap();
        eprintln!(
            "{}",
            serde_json::json!({"event":"offscreen","render":evidence,"screenCapture":false})
        );
        if failed {
            std::process::exit(1)
        }
        return Ok(());
    }
    let window = MainWindow::new()?;
    window.set_words(labels(0));
    let weak = window.as_weak();
    window.on_language(move |index| {
        if let Some(window) = weak.upgrade() {
            window.set_words(labels(index as usize));
        }
    });
    if matches!(
        args.first().map(String::as_str),
        Some("--run-through-check" | "--run-through-resume")
    ) {
        return surface(&window, false, Some(args));
    }
    if args.is_empty() || args.first().is_some_and(|s| s == "--surface-check") {
        return surface(&window, !args.is_empty(), None);
    }
    if let Ok((media, commands)) = window_edits {
        if let Some(pair) = args.windows(2).find(|p| p[0] == "--audio") {
            window.set_sound(pair[1].as_str().into())
        }
        if let Err(error) = install_window_edits(&window, std::path::Path::new(&media), commands) {
            window.set_failure(error.into());
        }
    }
    let ui = window.as_weak();
    let capture = std::env::var_os("MONTACUT_P100_CAPTURE").is_some();
    let worker = std::thread::spawn(move || {
        let result = opts.and_then(preview::run).and_then(|p| {
            if capture {
                p.save(&format!("p100-{}.ppm", std::process::id()))?;
                println!("{}", p.evidence);
            }
            Ok(p)
        });
        let _ = ui.upgrade_in_event_loop(move |window| {
            match result {
                Ok(p) => {
                    apply_preview(&window, &p);
                }
                Err(reason) => {
                    window.set_status("Preview failed".into());
                    window.set_failure(reason.into());
                }
            }
            if capture {
                slint::Timer::single_shot(std::time::Duration::from_secs(12), || {
                    let _ = slint::quit_event_loop();
                });
            }
        });
    });
    let result = window.run();
    let _ = worker.join();
    result
}

#[derive(Default)]
struct Surface {
    session: Option<preview::AddClipSession>,
    player: Option<preview::engine_media::Player>,
    frame: u64,
    displayed_frame: Option<u64>,
    frame_pending: Option<u64>,
    export: Option<preview::engine_media::ExportJob>,
    export_count: u64,
    last_export: Option<serde_json::Value>,
    wave_worker: preview::engine_media::waveform::WaveWorker,
    wave_cache: std::collections::BTreeMap<String,preview::engine_media::waveform::Peaks>,
    f0: bool,
    last: Option<i32>,
    playing_hashes: std::collections::HashSet<String>,
    saved: Option<(String, String)>,
    selected_clip_id: Option<String>,
}

impl Surface {
    fn show(&mut self,w:&MainWindow)->Result<(),String> {
        let s=self.session.as_ref().ok_or("Import first")?;let count=s.length()?;
        if count==0 {self.frame=0;s.cancel_frames();self.frame_pending=None;w.set_preview_pending(false);w.set_preview(slint::Image::default());w.set_progress(0.);w.set_position("0.00 s".into());return Ok(());}
        self.frame=self.frame.min(count.saturating_sub(1));
        let generation=s.request_media_frame(self.frame,self.f0,960,540)?;w.set_requested_generation(generation as i32);
        self.frame_pending=Some(self.frame);w.set_preview_pending(true);Ok(())
    }
    fn bind_waves(&self,w:&MainWindow)->Result<(),String>{
        let Some(s)=self.session.as_ref()else{return Ok(())};let visible=w.get_tick_seconds() as f64*10.*48000.;
        w.set_music_waves(ModelRc::from(s.wave_bars("a",&self.wave_cache,visible)?.as_slice()));
        w.set_sfx_waves(ModelRc::from(s.wave_bars("sfx",&self.wave_cache,visible)?.as_slice()));Ok(())
    }
    fn poll(&mut self,w:&MainWindow)->Result<(),String>{
        if let Some(s)=self.session.as_ref(){
            if let Some(decoded)=s.poll_media_frame(){
                let n=decoded.frame;let generation=decoded.generation;let latency=decoded.requested.elapsed().as_secs_f64()*1000.;
                let p=decoded.preview()?;apply_preview(w,&p);self.displayed_frame=Some(n);self.frame_pending=None;
                w.set_preview_pending(false);w.set_preview_frame(n as i32);w.set_displayed_generation(generation as i32);
                w.set_progress(n as f32/(w.get_tick_seconds()*300.));w.set_position(format!("{:.3} s",n as f64/30.).into());
                if self.player.is_some(){if let Some(hash)=p.evidence["sha256"].as_str(){self.playing_hashes.insert(hash.to_owned());}}
                eprintln!("{}",serde_json::json!({"event":"preview.applied","frame":n,"latencyMs":latency,"evidence":p.evidence}));
            }
        }
        if let Some(results)=self.wave_worker.poll(){
            for (id,result) in results{match result{Ok(peaks)=>{self.wave_cache.insert(id,peaks);},Err(e)=>eprintln!("{}",serde_json::json!({"event":"waveform.error","error":e}))}}
            self.bind_waves(w)?;
        }
        if let Some(job)=self.export.as_mut(){
            w.set_export_percent(((job.control.completed.load(std::sync::atomic::Ordering::Acquire)*100)/self.export_count.max(1)) as i32);
            if let Some(result)=job.poll(){
                self.export=None;w.set_export_busy(false);
                match result {
                    Ok(report)=>{
                        w.set_status(format!("{} · {}",w.get_words().row_data(41).unwrap_or_default(),report["outputPath"].as_str().unwrap_or("")).into());
                        eprintln!("{}",serde_json::json!({"event":"export.complete","detail":report}));self.last_export=Some(report);self.last=Some(4);},
                    Err(e) if e=="export canceled"=>{w.set_status(w.get_words().row_data(40).unwrap_or_default());},
                    Err(e)=>return Err(e),
                }
            }
        }
        Ok(())
    }
    fn tick(&mut self,w:&MainWindow)->Result<(),String>{
        self.poll(w)?;
        let Some(p)=self.player.as_ref()else{return Ok(())};
        if let Err(error)=p.ready(){
            self.player=None;w.set_playing(false);
            if let Some(s)=self.session.as_ref(){s.cancel_frames();}
            self.frame_pending=None;w.set_preview_pending(false);
            return Err(error);
        }
        let n=p.position_frame();let count=self.session.as_ref().ok_or("session")?.length()?;
        let range=if w.get_loop_markers(){Some(self.session.as_ref().unwrap().marker_loop(self.frame)?)}else{None};
        if range.is_some_and(|(_,end)|n>=end){
            let start=range.unwrap().0;self.player=None;self.frame=start;
            self.player=Some(self.session.as_ref().unwrap().play(start)?);self.show(w)?;
        }else if n>=count{
            self.player=None;w.set_playing(false);self.frame=count.saturating_sub(1);self.show(w)?;
        }else if n!=self.frame && self.frame_pending.is_none(){self.frame=n;self.show(w)?;}
        Ok(())
    }
    fn action(&mut self, w: &MainWindow, i: i32) -> Result<(), String> {
        use std::path::PathBuf;
        if i==35 {if let Some(job)=self.export.as_ref(){job.control.cancel();}return Ok(());}
        if i==34 {w.set_snapping(!w.get_snapping());return Ok(());}
        if i == 7 || i == 8 || i==36 {
            let chosen = std::process::Command::new("/usr/bin/osascript")
                .args(["-e", "POSIX path of (choose file)"])
                .output()
                .map_err(|_| "choose file")?;
            if chosen.status.success() {
                let path = String::from_utf8(chosen.stdout).map_err(|_| "file name")?;
                if i == 7 {
                    w.set_source(path.trim_end().into())
                } else {
                    w.set_sound(path.trim_end().into());
                    if i==36 {
                        self.player=None;w.set_playing(false);
                        let selected=self.selected_clip_id.clone();
                        let session=self.session.as_mut().ok_or("Import first")?;
                        session.place_on(std::path::Path::new(path.trim_end()),self.frame,"sfx",false)?;
                        session.bind_media_window(w,selected.as_deref())?;
                        self.wave_worker.request(session.waveform_sources()?);self.show(w)?;
                    }
                }
            }
            return Ok(());
        }
        let running = self.player.take().is_some();
        w.set_playing(false);
        w.set_failure("".into());
        let source = PathBuf::from(w.get_source().as_str());
        let project = PathBuf::from(w.get_project().as_str());
        let mut detail = serde_json::Value::Null;
        if i == 0 {
            if let Some(current) = &mut self.session { current.append(&source)?; }
            else { self.session = Some(preview::AddClipSession::import(&source)?); }
            self.frame = 0;
        } else if i == 6 {
            if self.session.as_ref().is_some_and(|s| s.is_project_path(&project)) {
                // Validate first, then hand off our own lock on the same project.
                preview::AddClipSession::validate_restore(&project)?;
                if let Some(old) = self.session.take() { old.close()?; }
                self.session = Some(preview::AddClipSession::restore(&project)?);
            } else {
                // A failed open (including another engine's lock) preserves current edits/history.
                let restored = preview::AddClipSession::restore(&project)?;
                if let Some(old) = self.session.replace(restored) { old.close()?; }
            }
            self.selected_clip_id = None;
            detail = serde_json::json!({"snapshot":montacut_protocol::sha256(&std::fs::read(&project).map_err(|_|"snapshot")?)});
            self.frame = 0;
        }
        let s = self.session.as_mut().ok_or("Import first")?;
        let count = s.length()?;
        match i {
            0 | 6 => (),
            1 | 2 => {
                if count == 0 { return Err("empty timeline cannot play or seek".into()); }
                if i == 2 {
                    let seconds = w.get_seconds().parse::<f64>().map_err(|_| "seconds")?;
                    if !(0. ..count as f64 / 30.).contains(&seconds) {
                        return Err("seek range".into());
                    }
                    self.frame = (seconds * 30.).round() as u64;
                }
                if (i == 1 && !running) || (i == 2 && running) {
                    if self.frame >= count.saturating_sub(1) {
                        self.frame = 0
                    }
                    if w.get_loop_markers(){self.frame=s.marker_loop(self.frame)?.0;}
                    self.player = Some(s.play(self.frame)?);
                    w.set_playing(true);
                }
            }
            3 => s.place(std::path::Path::new(w.get_sound().as_str()), self.frame)?,
            4 => {
                let path = PathBuf::from(w.get_output().as_str());
                if self.export.is_some(){return Err("export already running".into());}
                let size=if w.get_portrait(){preview::engine_media::ExportSize::PORTRAIT}else{preview::engine_media::ExportSize::LANDSCAPE};
                self.export=Some(s.start_export(path,count,size)?);self.export_count=count;self.last_export=None;
                w.set_export_busy(true);w.set_export_percent(0);
            }
            5 => detail = serde_json::json!({"appSnapshot":s.save_media(&project)?}),
            11 => self.selected_clip_id = Some(s.split_at(self.frame)?),
            12 | 24 | 25 => s.trim(self.selected_clip_id.as_deref().ok_or("select a clip")?, "end", if i == 12 { -30 } else if i == 24 { -1 } else { 1 })?,
            13 | 26 | 27 => {
                let id = self.selected_clip_id.as_deref().ok_or("select a video clip")?;
                let rows = s.rows()?;
                if i!=13 && rows.iter().find(|r|r["kind"]=="clips"&&r["id"]==id).is_some_and(|r|preview::engine_media::reference(r,"tracks")!=Some("t")) {
                    s.drag(id,if i==26{-1}else{1})?;
                }else{
                let clips = preview::engine_media::video_rows(&rows);
                let index = clips.iter().position(|c| c["id"] == id).ok_or("select a video clip")?;
                let slot = if i == 27 { index.checked_add(1) } else { index.checked_sub(1) }.ok_or("already first slot")?;
                s.move_to_slot(id, slot)?;
                }
            }
            14 | 15 => s.delete(self.selected_clip_id.as_deref().ok_or("select a clip")?, i == 14)?,
            16 => s.undo()?,
            17 => s.redo()?,
            18..=23 => self.frame = match i {
                18 => self.frame.saturating_sub(1), 19 => self.frame.saturating_add(1).min(count.saturating_sub(1)),
                20 => self.frame.saturating_sub(30), 21 => self.frame.saturating_add(30).min(count.saturating_sub(1)),
                22 => 0, _ => count.saturating_sub(1),
            },
            28..=31 => s.nudge_samples(self.selected_clip_id.as_deref().ok_or("select an audio clip")?,match i{28=>-480,29=>480,30=>-48,_=>48})?,
            32 => {s.marker_add(self.frame,w.get_words().row_data(39).unwrap_or_default().as_str())?;},
            33 => s.marker_remove_at(self.frame)?,
            40..=48 => {let group=(i-40)/3;let slot=(i-40)%3;let track=match group{0=>"t",1=>"a",_=>"sfx"};s.mix_track(track,if slot==0{-1.}else{1.},slot==2)?;},
            _ => return Err("unknown action".into()),
        }
        if self.selected_clip_id.as_ref().is_some_and(|id| !s.rows().unwrap_or_default().iter()
            .any(|r| r["kind"] == "clips" && r["id"] == *id)) { self.selected_clip_id = None; }
        s.bind_media_window(w, self.selected_clip_id.as_deref())?;
        self.wave_worker.request(s.waveform_sources()?);
        self.bind_waves(w)?;
        let s=self.session.as_ref().unwrap();
        let event = serde_json::json!({"event":"surface.callback","action":i,"revision":s.rows()?[2]["revision"],"timelineHash":s.hash()?,"frame":self.frame,"audioBlocks":w.get_audio_blocks().row_count(),"detail":detail});
        self.show(w)?;
        if i == 5 {
            self.saved = Some((
                detail["appSnapshot"]
                    .as_str()
                    .ok_or("snapshot hash")?
                    .to_owned(),
                event["timelineHash"]
                    .as_str()
                    .ok_or("timeline hash")?
                    .to_string(),
            ))
        }
        if i == 6 {
            let matches = self.saved.as_ref().is_some_and(|(file, t)| {
                detail["snapshot"] == *file && event["timelineHash"] == *t
            });
            eprintln!(
                "{}",
                serde_json::json!({"event":"app.resume","matchesLastSave":matches,"snapshot":detail["snapshot"],"timelineHash":event["timelineHash"]})
            );
        }

        if i == 5 || i == 6 {
            w.set_status(
                format!(
                    "{} · app snapshot · {}",
                    w.get_words().row_data(i as usize + 15).unwrap_or_default(),
                    w.get_project()
                )
                .into(),
            )
        }
        eprintln!("{event}");
        self.last = Some(i);
        Ok(())
    }
}

fn install_surface(w: &MainWindow) -> std::rc::Rc<std::cell::RefCell<Surface>> {
    use std::{cell::RefCell, rc::Rc};
    let state = Rc::new(RefCell::new(Surface::default()));
    let weak=w.as_weak();let held=state.clone();
    w.on_poll_workers(move||{if let Some(w)=weak.upgrade(){if let Err(e)=held.borrow_mut().tick(&w){w.set_preview_pending(false);w.set_failure(e.into());}}});
    let weak=w.as_weak();let held=state.clone();
    w.on_delete_marker(move|frame|{if let Some(w)=weak.upgrade(){let mut st=held.borrow_mut();let result=(||{
        st.player=None;w.set_playing(false);let selected=st.selected_clip_id.clone();let s=st.session.as_mut().ok_or("session")?;s.marker_remove_at(frame as u64)?;s.bind_media_window(&w,selected.as_deref())
    })();if let Err(e)=result{w.set_failure(e.into());}}});
    let weak = w.as_weak(); let held = state.clone();
    w.on_action(move |i| {
        if let Some(w) = weak.upgrade() {
            if let Err(e) = held.borrow_mut().action(&w, i) { w.set_failure(e.into()); }
        }
    });
    let weak = w.as_weak();
    w.on_edit(move |i| { if let Some(w) = weak.upgrade() {
        w.invoke_action(match i { 0 => 0, 4 => 3, _ => i + 10 });
    }});
    let weak = w.as_weak(); let held = state.clone();
    w.on_select_clip(move |id| { if let Some(w) = weak.upgrade() {
        let mut st = held.borrow_mut();
        let result = (|| -> Result<(), String> {
            let s = st.session.as_ref().ok_or("Import first")?;
            if !s.rows()?.iter().any(|r| r["kind"] == "clips" && r["id"] == id.as_str()) { return Err("unknown selected clip".into()); }
            st.selected_clip_id = Some(id.to_string());
            st.session.as_ref().unwrap().bind_media_selection(&w, st.selected_clip_id.as_deref())
        })();
        match result { Ok(()) => w.set_failure("".into()), Err(e) => w.set_failure(e.into()) }
    }});
    let weak = w.as_weak(); let held = state.clone();
    w.on_seek_fraction(move |fraction| { if let Some(w) = weak.upgrade() {
        let mut st = held.borrow_mut();
        let result = (|| -> Result<(), String> {
            if !fraction.is_finite() || !(0. ..=1.).contains(&fraction) { return Err("seek fraction outside timeline".into()); }
            let count = st.session.as_ref().ok_or("Import first")?.length()?;
            st.player = None; w.set_playing(false);
            st.frame = ((fraction as f64 * w.get_tick_seconds() as f64 * 300.).round() as u64).min(count.saturating_sub(1));
            st.show(&w)
        })();
        match result { Ok(()) => w.set_failure("".into()), Err(e) => w.set_failure(e.into()) }
    }});
    let weak = w.as_weak(); let held = state.clone();
    w.on_move_clip(move |id, fraction| { if let Some(w) = weak.upgrade() {
        let mut st = held.borrow_mut();
        let result = (|| -> Result<(), String> {
            let delta = fraction_frames(&w, fraction)?;
            let selected = st.selected_clip_id.clone();
            st.player=None;w.set_playing(false);
            let playhead=st.frame;
            let s=st.session.as_mut().ok_or("Import first")?;
            let audio=s.rows()?.iter().find(|r|r["kind"]=="clips"&&r["id"]==id.as_str()).is_some_and(|r|preview::engine_media::reference(r,"tracks")!=Some("t"));
            if audio {s.drag_samples_snapped(id.as_str(),(fraction as f64*w.get_tick_seconds() as f64*480000.).round() as i64,playhead,w.get_snapping())?;}
            else {s.drag_snapped(id.as_str(),delta,playhead,w.get_snapping())?;}
            s.bind_media_window(&w, selected.as_deref())?;
            st.bind_waves(&w)?;
            st.show(&w)
        })();
        match result { Ok(()) => w.set_failure("".into()), Err(e) => w.set_failure(e.into()) }
    }});
    let weak = w.as_weak(); let held = state.clone();
    w.on_trim_clip(move |id, edge, fraction| { if let Some(w) = weak.upgrade() {
        let mut st = held.borrow_mut();
        let result = (|| -> Result<(), String> {
            let delta = fraction_frames(&w, fraction)?;
            let selected = st.selected_clip_id.clone();
            st.player=None;w.set_playing(false);
            let s = st.session.as_mut().ok_or("Import first")?;
            s.trim(id.as_str(), edge.as_str(), delta)?;
            s.bind_media_window(&w, selected.as_deref())?;
            st.bind_waves(&w)?;
            st.show(&w)
        })();
        match result { Ok(()) => w.set_failure("".into()), Err(e) => w.set_failure(e.into()) }
    }});
    state
}
fn fraction_frames(w: &MainWindow, fraction: f32) -> Result<i64, String> {
    let frames = fraction as f64 * w.get_tick_seconds() as f64 * 300.;
    if !frames.is_finite() || frames.abs() > i64::MAX as f64 { return Err("drag frame overflow".into()); }
    Ok(frames.round() as i64)
}

fn surface(
    w: &MainWindow,
    check: bool,
    run: Option<Vec<String>>,
) -> Result<(), slint::PlatformError> {
    use std::{rc::Rc, time::Duration};
    if !check && run.is_none() {
        if let Some(dir) = std::env::var_os("HOME").map(std::path::PathBuf::from) {
            w.set_output(
                dir.join("Movies/Montacut.mp4")
                    .to_string_lossy()
                    .as_ref()
                    .into(),
            );
            w.set_project(
                dir.join("Documents/Montacut.json")
                    .to_string_lossy()
                    .as_ref()
                    .into(),
            );
        }
    }
    let state = install_surface(w);
    let weak = w.as_weak();
    let tick = slint::Timer::default();
    let held = state.clone();
    tick.start(
        slint::TimerMode::Repeated,
        Duration::from_millis(33),
        move || {
            let Some(w) = weak.upgrade() else { return };
            let mut st = held.borrow_mut();
            if let Err(e)=st.tick(&w){st.player=None;w.set_playing(false);w.set_preview_pending(false);w.set_failure(e.into());}
        },
    );
    let driver = slint::Timer::default();
    if check {
        w.set_output("gui-surface-evidence-20261229/output.mp4".into());
        w.set_project("gui-surface-evidence-20261229/project.json".into());
        let weak = w.as_weak();
        let mut steps = [0, 1, 1, 2, 11, 12, 13, 3, 1, 1, 4, 5, 6, 11].into_iter();

        let mut expected = None;
        let held = state.clone();
        driver.start(slint::TimerMode::Repeated,Duration::from_millis(540),move ||{
            let Some(w)=weak.upgrade() else{return};
            if !w.get_failure().is_empty(){let _=w.hide();return}
            if let Some(action)=expected.take(){
                if held.borrow().last!=Some(action){w.set_failure("missing pointer callback".into());let _=w.hide();return}
            }
            let Some(i)=steps.next() else{
                eprintln!("{}",serde_json::json!({"event":"surface.end","distinctFrames":held.borrow().playing_hashes.len(),"screenCapture":false,"input":"Slint WindowEvent"}));
                let _=w.hide();return
            };
            if i==2{w.set_seconds("1".into())}
            if i==11 {
                let st = held.borrow();
                if let Some(s) = st.session.as_ref() {
                    let rows = s.rows().unwrap();
                    let clips = preview::engine_media::video_rows(&rows);
                    let c = clips.last().unwrap();
                    let frame = c["startFrame"].as_u64().unwrap() + c["durationFrames"].as_u64().unwrap()/2;
                    drop(st);
                    w.invoke_seek_fraction(frame as f32 / (w.get_tick_seconds()*300.));
                }
            }
            expected=Some(i);
            held.borrow_mut().last=None;
            pointer(&w,i);
            if i==11 && steps.len()==0 && w.get_video_blocks().row_count()!=3 {
                w.set_failure("resume split clip count".into())
            }
            if i==6 {
                let st=held.borrow();
                let same=st.saved.as_ref().is_some_and(|(hash,t)| {
                    st.session.as_ref().and_then(|s|s.hash().ok()).as_ref()==Some(t)
                    && std::fs::read(w.get_project().as_str()).is_ok_and(|b|montacut_protocol::sha256(&b)==*hash)
                });
                if !same || st.playing_hashes.len()<2{w.set_failure("snapshot or playback mismatch".into())}
            }
        });
    }
    let checking_run = run.is_some();
    let finished = Rc::new(std::cell::Cell::new(false));
    if let Some(args) = run {
        let resume = args[0] == "--run-through-resume";
        if args.len() != if resume { 3 } else { 6 } {
            eprintln!(
                "{}",
                serde_json::json!({"error":"invalid run-through arguments"})
            );
            std::process::exit(1);
        }
        w.set_project(args[if resume { 1 } else { 5 }].as_str().into());
        if resume {
            w.set_output(args[2].as_str().into());
        } else {
            w.set_sound(args[4].as_str().into());
        }
        let actions: &[i32] = if resume {
            &[6, 11, 5, 4]
        } else {
            &[0, 0, 0, 1, 1, 2, 11, 12, 13, 2, 3, 1, 1, 5]
        };
        let weak = w.as_weak();
        let done = finished.clone();
        let state = state.clone();
        let mut step = 0;
        driver.start(slint::TimerMode::Repeated, Duration::from_millis(650), move || {
            let Some(w) = weak.upgrade() else { return };
            let result = (|| -> Result<(),String> {
                if !w.get_failure().is_empty() { return Err(w.get_failure().to_string()); }
                if done.get() { return Ok(()); }
                let action = actions[step];
                if action == 0 { w.set_source(args[step+1].as_str().into()); }
                if action == 2 { w.set_seconds(if step == 5 {"12"} else {"3"}.into()); }
                if action == 1 && !w.get_playing() { state.borrow_mut().playing_hashes.clear(); }
                if action == 11 {
                    let rows = state.borrow().session.as_ref().ok_or("resume session")?.rows()?;
                    let clips = preview::engine_media::video_rows(&rows);
                    let c = clips.last().ok_or("split clip")?;
                    let frame = c["startFrame"].as_u64().ok_or("start")? + c["durationFrames"].as_u64().ok_or("duration")?/2;
                    w.invoke_seek_fraction(frame as f32 / (w.get_tick_seconds()*300.));
                }
                state.borrow_mut().last = None;
                w.invoke_action(action);
                let st = state.borrow();
                if st.last != Some(action) { return Err(format!("callback {action}: {}",w.get_failure())); }
                let session = st.session.as_ref().ok_or("missing session")?;
                let rows = session.rows()?;
                let dirty = rows[3]["dirty"].as_bool().ok_or("dirty")?;
                let hash = session.hash()?;
                let clips = w.get_video_blocks().row_count();
                let distinct = st.playing_hashes.len();
                let marker = std::path::Path::new(w.get_project().as_str()).with_extension("run-through.sha256");
                let bytes = if action == 4 { Some(std::fs::metadata(w.get_output().as_str()).map_err(|e|e.to_string())?.len()) } else { None };
                eprintln!("{}",serde_json::json!({"event":"run-through","step":step,"action":action,"revision":rows[2]["revision"],"timelineHash":hash,"frame":st.frame,"dirty":dirty,"clips":clips,"distinctFrames":distinct,"bytes":bytes,"exportComplete":bytes.is_some_and(|n|n>0)}));
                match action {
                    0 if clips != step+1 => return Err("import count".into()),
                    1 if w.get_playing() != matches!(step,3|11) || (step==12 && distinct<2) => return Err("playback".into()),
                    2 if st.frame != if step==5 {360} else {90} => return Err("seek".into()),
                    3 if st.frame != 90 || w.get_audio_blocks().row_count()!=1 => return Err("audio".into()),
                    11 if !dirty || clips != if resume {5} else {4} => return Err("split".into()),
                    5 if dirty => return Err("dirty after save".into()),
                    5 if !resume => std::fs::write(marker,hash).map_err(|e|e.to_string())?,
                    6 if dirty || std::fs::read_to_string(marker).map_err(|e|e.to_string())? != hash => return Err("resume mismatch".into()),
                    4 if bytes==Some(0) => return Err("empty export".into()),
                    _ => ()
                }
                step += 1;
                Ok(())
            })();
            if let Err(error) = result {
                eprintln!("{}",serde_json::json!({"event":"run-through.error","step":step,"error":error}));
                let _ = w.hide();
            } else if step == actions.len() {
                done.set(true);
                let _ = w.hide();
            }
        });
        std::thread::spawn(|| {
            std::thread::sleep(Duration::from_secs(179));
            std::process::exit(1);
        });
    }
    if check {
        std::thread::spawn(|| {
            std::thread::sleep(Duration::from_secs(180));
            let _ = slint::quit_event_loop();
        });
    }
    w.run()?;
    let mut st = state.borrow_mut();
    st.player = None;
    let completed =
        st.last == Some(11) && w.get_audio_blocks().row_count() == 1 && w.get_failure().is_empty();
    if let Some(s) = st.session.take() {
        let _ = s.close();
    }
    if (check && !completed) || (checking_run && !finished.get()) {
        std::process::exit(1)
    }
    Ok(())
}

fn pointer(w: &MainWindow, i: i32) {
    let loc = w.window().position();
    let size = w.window().size();
    let scale = w.window().scale_factor();
    let pos = if i == 0 || i == 3 {
        let (column, path) = if i == 0 {
            (7, "gui-surface-evidence-20261229/input.mp4")
        } else {
            (8, "gui-surface-evidence-20261229/onset.wav")
        };
        pointer(w, column);
        for c in path.chars() {
            let text = slint::SharedString::from(c.to_string());
            w.window()
                .dispatch_event(slint::platform::WindowEvent::KeyPressed { text: text.clone() });
            w.window()
                .dispatch_event(slint::platform::WindowEvent::KeyReleased { text });
        }
        let typed = if i == 0 {
            w.get_source()
        } else {
            w.get_sound()
        };
        eprintln!(
            "{}",
            serde_json::json!({"event":"field.input","action":i,"matched":typed==path})
        );
        if typed != path {
            w.set_failure("typing mismatch".into());
            return;
        }
        slint::LogicalPosition::new(w.get_centers().row_data(i as usize).unwrap(), 75.)
    } else if i >= 10 {
        slint::LogicalPosition::new(148. + 56. + 118. * (i - 10) as f32, 31.)
    } else if i == 7 || i == 8 {
        let size = w.window().size();
        let x = if i == 7 {
            50.
        } else {
            size.width as f32 / scale - 240.
        };
        slint::LogicalPosition::new(x, 75.)
    } else {
        slint::LogicalPosition::new(
            w.get_centers().row_data(i as usize).unwrap(),
            if i < 4 { 75. } else { 117. },
        )
    };
    eprintln!(
        "{}",
        serde_json::json!({"event":"pointer","action":i,"origin":[loc.x,loc.y],"size":[size.width,size.height],"scale":scale,"local":[pos.x,pos.y]})
    );
    use slint::platform::{PointerEventButton, WindowEvent};
    let position = slint::LogicalPosition::new(pos.x, pos.y);
    w.window()
        .dispatch_event(WindowEvent::PointerMoved { position });
    w.window().dispatch_event(WindowEvent::PointerPressed {
        position,
        button: PointerEventButton::Left,
    });
    w.window().dispatch_event(WindowEvent::PointerReleased {
        position,
        button: PointerEventButton::Left,
    });
}
