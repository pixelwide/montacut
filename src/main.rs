mod p0_check;
mod preview;
mod render;
mod speaker;
mod audio_queue;
mod surface_checks;
use slint::{ComponentHandle, Model, ModelRc, SharedString};
slint::include_modules!();
mod shortcuts;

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
    // Preview frames never overwrite the status line or clear on error;
    // engine state lives in engine-status, actions own status/failure.
    window.set_preview(slint::Image::from_rgba8(p.pixels.clone()));
}

fn word(window: &MainWindow, index: usize) -> String {
    window.get_words().row_data(index).unwrap_or_default().to_string()
}

/// The single position format used by the viewer timecode everywhere.
fn format_position(frame: u64) -> String {
    let ms = frame * 1000 / 30;
    format!("{:02}:{:02}:{:02}.{:03}", ms / 3_600_000, ms / 60_000 % 60, ms / 1000 % 60, ms % 1000)
}

/// Core engine/dialog errors are raised as stable English keys; the UI
/// shows them in the active language. Unknown errors pass through.
fn localize_error(window: &MainWindow, error: &str) -> String {
    match error {
        "media file unavailable" | "media file needs relinking" => word(window, 66),
        "select a clip" | "select a video clip" | "select an audio clip"
        | "select a media asset" => word(window, 67),
        "sound alignment" => word(window, 76),
        "select an audio asset" => word(window, 70),
        "seek range" | "seconds" => word(window, 68),
        _ if error.starts_with("file dialog") => {
            let detail = error.trim_start_matches("file dialog").trim_start_matches(':').trim();
            if detail.is_empty() { word(window, 69) } else { format!("{} · {detail}", word(window, 69)) }
        }
        _ => error.to_owned(),
    }
}

/// Native macOS file dialogs via osascript (the same mechanism the surface
/// already used). Cancellation is distinct from failure and changes nothing.
enum Dialog {
    Cancelled,
    Paths(Vec<std::path::PathBuf>),
    Failed(String),
}

fn osascript(script: &str) -> Dialog {
    let output = match std::process::Command::new("/usr/bin/osascript")
        .args(["-e", script])
        .output()
    {
        Ok(output) => output,
        Err(error) => return Dialog::Failed(format!("file dialog: {error}")),
    };
    if output.status.success() {
        // osascript appends one newline. POSIX paths can contain newlines
        // and trailing whitespace, but never NUL.
        let Ok(text) = std::str::from_utf8(&output.stdout) else {
            return Dialog::Failed("file dialog: invalid UTF-8".into());
        };
        return Dialog::Paths(
            text.strip_suffix('\n').unwrap_or(text).split('\0')
                .filter(|line| !line.is_empty())
                .map(std::path::PathBuf::from)
                .collect(),
        );
    }
    let stderr = String::from_utf8_lossy(&output.stderr);
    if stderr.contains("-128") || stderr.contains("User canceled") {
        Dialog::Cancelled
    } else {
        Dialog::Failed(format!("file dialog: {}", stderr.trim()))
    }
}

fn quoted(text: &str) -> String {
    format!("\"{}\"", text.replace('\\', "\\\\").replace('"', "\\\""))
}

fn choose_files(prompt: &str, multiple: bool) -> Dialog {
    let multiple = if multiple { " with multiple selections allowed" } else { "" };
    osascript(&format!(
        "set chosen to choose file with prompt {}{multiple}\n\
         set out to \"\"\n\
         if class of chosen is list then\n\
         repeat with f in chosen\n\
         set out to out & POSIX path of f & (character id 0)\n\
         end repeat\n\
         else\n\
         set out to POSIX path of chosen & (character id 0)\n\
         end if\n\
         return out",
        quoted(prompt)
    ))
}

fn choose_save(prompt: &str, default_name: &str, extension: &str) -> Dialog {
    match osascript(&format!(
        "POSIX path of (choose file name with prompt {} default name {})",
        quoted(prompt),
        quoted(default_name)
    )) {
        Dialog::Paths(mut paths) => {
            if let Some(path) = paths.first_mut() {
                if path.extension().is_none_or(|ext| ext != extension) {
                    path.set_extension(extension);
                }
            }
            Dialog::Paths(paths)
        }
        other => other,
    }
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

#[test]
fn resume_evidence_is_unique_per_project() {
    let project = std::path::Path::new("/tmp/song.json");
    assert_ne!(resume_evidence(project), project);
    assert_ne!(resume_evidence(project), resume_evidence(&project.with_extension("mcut")));
}

fn resume_evidence(project: &std::path::Path) -> std::path::PathBuf {
    let mut name = project.as_os_str().to_owned();
    name.push(".resume-check.json");
    name.into()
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
    let marker = resume_evidence(project);
    if phase == "save" {
        let mut session = preview::AddClipSession::import(media)?;
        let split = check_split(&session.rows()?, false)?;
        session.edit(split)?;
        let marker_id = session.marker_add(0, "HEVC check")?;
        let saved_hash = session.hash()?;
        let before_save_dirty = session.rows()?[3]["dirty"].clone();
        let file_hash = session.save_media(project)?;
        let marker_value = serde_json::json!({"timelineHash":saved_hash,"fileHash":file_hash,"markerId":marker_id});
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
    // Evidence written before the unique-path fix used with_extension and
    // has no markerId; resume must still accept that save.
    let evidence = std::fs::read(&marker)
        .or_else(|_| std::fs::read(project.with_extension("resume-check.json")))
        .map_err(|e| format!("resume marker {e}"))?;
    let expected: serde_json::Value =
        serde_json::from_slice(&evidence).map_err(|e| format!("resume marker JSON {e}"))?;
    let mut session = preview::AddClipSession::restore(project)?;
    let resumed_hash = session.hash()?;
    let resumed_dirty = session.rows()?[3]["dirty"].clone();
    if expected["timelineHash"] != resumed_hash {
        return Err(format!(
            "resume timeline hash mismatch expected={} actual={resumed_hash}",
            expected["timelineHash"]
        ));
    }
    let marker_id = expected["markerId"].as_str();
    let verify_marker = |session: &preview::AddClipSession| -> Result<(), String> {
        if let Some(marker_id) = marker_id {
            if !session.rows()?.iter().any(|r| r["kind"] == "markers"
                && r["id"] == marker_id && r["frame"] == 0 && r["label"] == "HEVC check") {
                return Err("saved marker mismatch".into());
            }
        }
        Ok(())
    };
    verify_marker(&session)?;
    if marker_id.is_some() {
        session.marker_remove_at(0)?;
        session.undo()?;
        verify_marker(&session)?;
        if session.rows()?[3]["dirty"] != false {
            return Err("marker undo remained dirty".into());
        }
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
    session.undo()?;
    verify_marker(&session)?;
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
            assert_eq!(rows.len(), 77);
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
            w.invoke_action(6);
        } else if std::path::Path::new("gui-surface-evidence-20261229/input.mp4").is_file() {
            w.set_source("gui-surface-evidence-20261229/input.mp4".into());
            pointer(&w, 0);
        }
        // Otherwise capture the clean empty state: connected engine, empty
        // bin, no error banner.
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
    #[cfg(test)] bench_latency: f64,
    #[cfg(test)] bench_service: f64,
    frame_pending: Option<u64>,
    playback_count: u64,
    playback_loop: Option<(u64,u64)>,
    playback_resync_frame: u64,
    capture_frames: bool,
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
    engine_error: Option<String>,
    /// Committed project/output paths. Dialog choices and automation
    /// inputs only replace these after the operation succeeds, so a
    /// failed open/save/export never retargets the next save.
    project_path: Option<std::path::PathBuf>,
    output_path: Option<std::path::PathBuf>,
    pending_output: Option<std::path::PathBuf>,
    pending_confirm: Option<Pending>,
}

/// A destructive navigation waiting on the unsaved-changes confirm.
enum Pending {
    New,
    OpenDialog,
    OpenPath(std::path::PathBuf),
}

impl Surface {
    fn ensure_session(&mut self,w:&MainWindow)->Result<(),String> {
        if self.session.is_some() { return Ok(()); }
        match preview::AddClipSession::empty() {
            Ok(session) => {
                self.session=Some(session);
                self.engine_error=None;
                let selected=self.selected_clip_id.clone();
                self.session.as_ref().unwrap().bind_media_window(w,selected.as_deref())?;
                self.refresh_chrome(w);
                Ok(())
            }
            Err(error) => {
                self.engine_error=Some(error.clone());
                w.set_engine_connected(false);
                w.set_engine_status(word(w,10).into());
                Err(format!("{}: {error}",word(w,10)))
            }
        }
    }
    fn sync(&mut self,w:&MainWindow)->Result<(),String> {
        let selected=self.selected_clip_id.clone();
        let Some(session)=self.session.as_ref() else { return Ok(()); };
        session.bind_media_window(w,selected.as_deref())?;
        self.refresh_chrome(w);
        self.wave_worker.request(session.waveform_sources()?);
        self.bind_waves(w)
    }
    /// Unsaved = engine dirty, or content that was never saved to a file.
    fn is_dirty(&self) -> bool {
        let Some(session) = self.session.as_ref() else { return false };
        session.dirty().unwrap_or(false)
            || (self.project_path.is_none() && session.has_content().unwrap_or(false))
    }
    fn refresh_chrome(&self, w: &MainWindow) {
        let dirty = self.is_dirty();
        w.set_dirty(dirty);
        let name = self.project_path.as_ref()
            .and_then(|path| path.file_name()).and_then(|name| name.to_str())
            .map(str::to_owned).unwrap_or_else(|| word(w, 56));
        w.set_project_label(if dirty { format!("{name} \u{2022}") } else { name }.into());
    }
    fn show(&mut self,w:&MainWindow)->Result<(),String> {
        let s=self.session.as_ref().ok_or_else(|| word(w,51))?;let count=s.length()?;
        if count==0 {self.frame=0;s.cancel_frames();self.frame_pending=None;w.set_preview_pending(false);w.set_preview(slint::Image::default());w.set_progress(0.);w.set_position(format_position(0).into());return Ok(());}
        self.frame=self.frame.min(count.saturating_sub(1));
        w.set_progress(self.frame as f32/(w.get_tick_seconds()*300.));
        w.set_position(format_position(self.frame).into());
        self.playback_count=count;
        self.playback_loop=if self.player.is_some() && w.get_loop_markers() {
            Some(s.marker_loop(self.frame)?)
        } else {None};
        let end=self.player.as_ref().map(|_|self.playback_loop.map_or(count,|(_,end)|end.min(count)));
        use preview::engine_media::frame_worker::Evidence;
        let evidence = if self.capture_frames { Evidence::Full } else { Evidence::None };
        let generation=s.request_range(self.frame,self.f0,960,540,end,evidence)?;w.set_requested_generation(generation as i32);
        self.frame_pending=Some(self.frame);w.set_preview_pending(true);Ok(())
    }
    fn bind_waves(&self,w:&MainWindow)->Result<(),String>{
        let Some(s)=self.session.as_ref()else{return Ok(())};let visible=w.get_tick_seconds() as f64*10.*48000.;
        w.set_music_waves(ModelRc::from(s.wave_bars("a",&self.wave_cache,visible)?.as_slice()));
        w.set_sfx_waves(ModelRc::from(s.wave_bars("sfx",&self.wave_cache,visible)?.as_slice()));Ok(())
    }
    fn poll(&mut self,w:&MainWindow)->Result<(),String>{
        if let Some(s)=self.session.as_ref(){
            let decoded=match &self.player {
                Some(player)=>s.due_frame(player.position_frame()),
                None if self.frame_pending.is_some()=>s.poll_media_frame(),
                None=>None,
            };
            if let Some(decoded)=decoded{
                let n=decoded.frame;let generation=decoded.generation;let latency=decoded.requested.elapsed().as_secs_f64()*1000.;
                #[cfg(test)] {self.bench_latency=latency;self.bench_service=decoded.service_ms;}
                let p=decoded.preview()?;apply_preview(w,&p);self.displayed_frame=Some(n);self.frame_pending=None;
                w.set_preview_pending(false);w.set_preview_frame(n as i32);w.set_displayed_generation(generation as i32);
                w.set_progress(n as f32/(w.get_tick_seconds()*300.));w.set_position(format_position(n).into());
                if self.player.is_some() {
                    let seconds=n as f64/30.;
                    let span=w.get_tick_seconds() as f64*10./w.get_zoom() as f64;
                    if seconds < w.get_view_start() as f64 || seconds >= w.get_view_start() as f64+span {
                        w.set_view_start(seconds as f32);
                    }
                }
                if self.player.is_some(){if let Some(hash)=p.evidence["sha256"].as_str(){self.playing_hashes.insert(hash.to_owned());}}
                if self.capture_frames {eprintln!("{}",serde_json::json!({"event":"preview.applied","frame":n,"latencyMs":latency,"evidence":p.evidence}));}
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
                        // Commit the output path only on export completion.
                        if let Some(path)=self.pending_output.take(){self.output_path=Some(path.clone());w.set_output(path.to_string_lossy().as_ref().into());}
                        w.set_status(format!("{} · {}",w.get_words().row_data(41).unwrap_or_default(),report["outputPath"].as_str().unwrap_or("")).into());
                        eprintln!("{}",serde_json::json!({"event":"export.complete","detail":report}));self.last_export=Some(report);self.last=Some(4);},
                    Err(e) if e=="export canceled"=>{self.pending_output=None;w.set_output(self.output_path.as_ref().map(|p|p.to_string_lossy().into_owned()).unwrap_or_default().into());w.set_status(w.get_words().row_data(40).unwrap_or_default());},
                    Err(e)=>{self.pending_output=None;w.set_output(self.output_path.as_ref().map(|p|p.to_string_lossy().into_owned()).unwrap_or_default().into());return Err(e)},
                }
            }
        }
        Ok(())
    }
    fn tick(&mut self,w:&MainWindow)->Result<(),String>{
        self.poll(w)?;
        if let Some(s) = self.session.as_mut() {
            if s.poll_alignment()? {
                self.player = None;
                w.set_playing(false);
                self.sync(w)?;
                w.set_status(word(w, 75).into());
                return self.show(w);
            }
        }
        let Some(p)=self.player.as_ref()else{return Ok(())};
        if let Err(error)=p.ready(){
            self.player=None;w.set_playing(false);
            if let Some(s)=self.session.as_ref(){s.cancel_frames();}
            self.frame_pending=None;w.set_preview_pending(false);
            return Err(error);
        }
        let n=p.position_frame();let count=self.playback_count;
        if count==0 || w.get_loop_markers()!=self.playback_loop.is_some() {
            self.frame=n;
            return self.show(w);
        }
        let range=self.playback_loop;
        if range.is_some_and(|(_,end)|n>=end){
            let start=range.unwrap().0;self.player=None;self.frame=start;
            self.player=Some(self.session.as_ref().unwrap().play(start)?);self.show(w)?;
        }else if n>=count{
            self.player=None;w.set_playing(false);self.frame=count.saturating_sub(1);self.show(w)?;
        }else if should_resync_playback(self.displayed_frame,n,self.playback_resync_frame) {
            // Decode slower than realtime must not accumulate unbounded
            // A/V lag: restart the sequential range at the audio clock.
            // Throttled by clock frames so a slow seek cannot churn
            // generations every tick.
            self.playback_resync_frame=n;self.frame=n;self.show(w)?;
        }else {self.frame=n;}
        Ok(())
    }
    fn action(&mut self, w: &MainWindow, requested: i32) -> Result<(), String> {
        self.action_inner(w, requested, false, None)
    }

    /// Dialog import shared by the media/audio entry points: registers
    /// assets in the Media Bin only. Ok(None) means the user cancelled.
    fn dialog_import(
        &mut self,
        w: &MainWindow,
        prompt_word: usize,
    ) -> Result<Option<(serde_json::Value, Option<String>, Option<String>)>, String> {
        use std::path::PathBuf;
        let paths: Vec<PathBuf> = match choose_files(&word(w, prompt_word), true) {
            Dialog::Cancelled => return Ok(None),
            Dialog::Failed(error) => return Err(error),
            Dialog::Paths(paths) => paths,
        };
        self.ensure_session(w)?;
        let report = self.session.as_mut().unwrap().import_paths(&paths);
        if let Some((id, _, _)) = report.added.first() {
            w.set_selected_media(id.as_str().into());
        }
        let detail = serde_json::json!({"imported":report.added.len(),
            "failed":report.failures.len()});
        let status_note = (!report.added.is_empty())
            .then(|| format!("{} · {}", word(w, 44), report.added.len()));
        let failure_note = (!report.failures.is_empty()).then(|| {
            let reasons = report.failures.iter().take(3)
                .map(|(name, reason)| format!("{name} ({})", localize_error(w, reason)))
                .collect::<Vec<_>>().join("; ");
            format!("{} · {}: {}", word(w, 45), report.failures.len(), reasons)
        });
        Ok(Some((detail, status_note, failure_note)))
    }

    fn do_new(&mut self, w: &MainWindow) -> Result<(), String> {
        // Build the empty session first; only then drop the current one.
        let session = preview::AddClipSession::empty()?;
        self.player = None;
        w.set_playing(false);
        w.set_failure("".into());
        if let Some(old) = self.session.replace(session) { old.close()?; }
        self.engine_error = None;
        self.frame = 0;
        self.selected_clip_id = None;
        self.saved = None;
        self.project_path = None;
        self.output_path = None;
        self.wave_cache.clear();
        w.set_selected_media("".into());
        w.set_project("".into());
        w.set_output("".into());
        w.set_zoom(1.);
        w.set_view_start(0.);
        self.sync(w)?;
        self.show(w)?;
        w.set_status(word(w, 61).into());
        self.last = Some(58);
        Ok(())
    }

    fn action_inner(
        &mut self,
        w: &MainWindow,
        requested: i32,
        bypass_dirty: bool,
        open_override: Option<std::path::PathBuf>,
    ) -> Result<(), String> {
        use std::path::PathBuf;
        if requested == 35 {
            if let Some(job) = self.export.as_ref() { job.control.cancel(); }
            return Ok(());
        }
        if requested == 34 { w.set_snapping(!w.get_snapping()); return Ok(()); }
        if requested == 62 {
            // Confirm discarding unsaved changes, then run the pending
            // navigation with the dirty gate bypassed exactly once.
            w.set_confirm_discard(false);
            return match self.pending_confirm.take() {
                Some(Pending::New) => self.action_inner(w, 58, true, None),
                Some(Pending::OpenDialog) => self.action_inner(w, 51, true, None),
                Some(Pending::OpenPath(path)) => self.action_inner(w, 6, true, Some(path)),
                None => Ok(()),
            };
        }
        if requested == 63 {
            self.pending_confirm = None;
            w.set_confirm_discard(false);
            w.set_status(word(w, 40).into());
            self.last = Some(63);
            return Ok(());
        }
        // Timeline view transforms need no engine round-trip.
        if (54..=57).contains(&requested) {
            let span = w.get_tick_seconds() as f64 * 10. / w.get_zoom() as f64;
            match requested {
                54 => w.set_zoom((w.get_zoom() * 2.).min(16.)),
                55 => w.set_zoom((w.get_zoom() / 2.).max(0.5)),
                56 => w.set_view_start((w.get_view_start() as f64 - span / 2.).max(0.) as f32),
                _ => w.set_view_start((w.get_view_start() as f64 + span / 2.) as f32),
            }
            if requested == 54 || requested == 55 {
                let seconds = self.frame as f64 / 30.;
                let span = w.get_tick_seconds() as f64 * 10. / w.get_zoom() as f64;
                if seconds < w.get_view_start() as f64
                    || seconds >= w.get_view_start() as f64 + span
                {
                    w.set_view_start((seconds - span / 2.).max(0.) as f32);
                }
            }
            self.last = Some(requested);
            return Ok(());
        }
        // Unsaved-changes gate for destructive navigation (new/open).
        // Playback and edits stay untouched until the user confirms.
        let gate = |surface: &mut Self, pending: Pending| -> bool {
            if !bypass_dirty && surface.is_dirty() {
                surface.pending_confirm = Some(pending);
                w.set_confirm_discard(true);
                w.set_status(word(w, 62).into());
                surface.last = Some(requested);
                true
            } else {
                false
            }
        };
        if requested == 58 {
            if gate(self, Pending::New) { return Ok(()); }
            return self.do_new(w);
        }

        // Dialog-driven entry points resolve before playback is touched, so
        // cancelling a dialog leaves the project and transport unchanged.
        // Interactive import registers assets in the Media Bin only;
        // placement is the explicit bin action (60/61) or double-click.
        // The set_source/set_sound test contract keeps its legacy
        // register-and-place semantics, consumed and cleared per use.
        // File paths are transactional: dialog/automation targets live in
        // locals and only commit to project_path/output_path (and the
        // window properties) after the operation succeeds.
        let mut i = requested;
        let mut detail = serde_json::Value::Null;
        let mut status_note: Option<String> = None;
        let mut failure_note: Option<String> = None;
        let mut dialog_import = false;
        let mut open_target: Option<PathBuf> = open_override;
        let mut save_target: Option<PathBuf> = None;
        let mut output_target: Option<PathBuf> = None;
        let cancelled = |surface: &mut Self, w: &MainWindow| {
            w.set_status(word(w, 40).into());
            surface.last = Some(requested);
        };
        // Consume the test-only inputs for the actions that use them, so a
        // stale source/sound can never change a later click's meaning.
        let source_input = if matches!(requested, 0) {
            let value = w.get_source().to_string();
            w.set_source("".into());
            value
        } else { String::new() };
        let sound_input = if matches!(requested, 3 | 36) {
            let value = w.get_sound().to_string();
            w.set_sound("".into());
            value
        } else { String::new() };
        match requested {
            0 | 7 if requested == 7 || source_input.is_empty() => {
                match self.dialog_import(w, 15)? {
                    None => { cancelled(self, w); return Ok(()); }
                    Some((d, status, failure)) => {
                        detail = d; status_note = status; failure_note = failure;
                        dialog_import = true; i = 0;
                    }
                }
            }
            3 | 8 if requested == 8 || sound_input.is_empty() => {
                match self.dialog_import(w, 4)? {
                    None => { cancelled(self, w); return Ok(()); }
                    Some((d, status, failure)) => {
                        detail = d; status_note = status; failure_note = failure;
                        dialog_import = true; i = 3;
                    }
                }
            }
            51 => {
                if gate(self, Pending::OpenDialog) { return Ok(()); }
                match choose_files(&word(w, 48), false) {
                    Dialog::Cancelled => { cancelled(self, w); return Ok(()); }
                    Dialog::Failed(error) => return Err(error),
                    Dialog::Paths(paths) => {
                        let Some(path) = paths.into_iter().next() else {
                            cancelled(self, w); return Ok(());
                        };
                        open_target = Some(path);
                        i = 6;
                    }
                }
            }
            6 => {
                if open_target.is_none() && !w.get_project().is_empty() {
                    open_target = Some(PathBuf::from(w.get_project().as_str()));
                }
                match open_target.clone() {
                    Some(path) => {
                        if gate(self, Pending::OpenPath(path)) { return Ok(()); }
                    }
                    None => {
                        if gate(self, Pending::OpenDialog) { return Ok(()); }
                        match choose_files(&word(w, 48), false) {
                            Dialog::Cancelled => { cancelled(self, w); return Ok(()); }
                            Dialog::Failed(error) => return Err(error),
                            Dialog::Paths(paths) => {
                                let Some(path) = paths.into_iter().next() else {
                                    cancelled(self, w); return Ok(());
                                };
                                open_target = Some(path);
                            }
                        }
                    }
                }
            }
            52 => match choose_save(&word(w, 49), "Montacut.json", "json") {
                Dialog::Cancelled => { cancelled(self, w); return Ok(()); }
                Dialog::Failed(error) => return Err(error),
                Dialog::Paths(paths) => {
                    let Some(path) = paths.into_iter().next() else {
                        cancelled(self, w); return Ok(());
                    };
                    save_target = Some(path);
                    i = 5;
                }
            },
            53 => match choose_save(&word(w, 50), "Montacut.mp4", "mp4") {
                Dialog::Cancelled => { cancelled(self, w); return Ok(()); }
                Dialog::Failed(error) => return Err(error),
                Dialog::Paths(paths) => {
                    let Some(path) = paths.into_iter().next() else {
                        cancelled(self, w); return Ok(());
                    };
                    output_target = Some(path);
                    i = 4;
                }
            },
            5 => {
                save_target = if !w.get_project().is_empty() {
                    Some(PathBuf::from(w.get_project().as_str()))
                } else {
                    self.project_path.clone()
                };
                if save_target.is_none() {
                    match choose_save(&word(w, 49), "Montacut.json", "json") {
                        Dialog::Cancelled => { cancelled(self, w); return Ok(()); }
                        Dialog::Failed(error) => return Err(error),
                        Dialog::Paths(paths) => {
                            let Some(path) = paths.into_iter().next() else {
                                cancelled(self, w); return Ok(());
                            };
                            save_target = Some(path);
                        }
                    }
                }
            }
            4 => {
                output_target = if !w.get_output().is_empty() {
                    Some(PathBuf::from(w.get_output().as_str()))
                } else {
                    self.output_path.clone()
                };
                if output_target.is_none() {
                    match choose_save(&word(w, 50), "Montacut.mp4", "mp4") {
                        Dialog::Cancelled => { cancelled(self, w); return Ok(()); }
                        Dialog::Failed(error) => return Err(error),
                        Dialog::Paths(paths) => {
                            let Some(path) = paths.into_iter().next() else {
                                cancelled(self, w); return Ok(());
                            };
                            output_target = Some(path);
                        }
                    }
                }
            }
            _ => {}
        }

        let running = self.player.take().is_some();
        w.set_playing(false);
        w.set_failure("".into());
        self.ensure_session(w)?;
        if i == 0 && !dialog_import {
            // Legacy test contract: set_source + action(0) registers and
            // appends atomically (see AddClipSession::append).
            self.session.as_mut().unwrap().append(std::path::Path::new(&source_input))?;
            if let Some(id) = self.session.as_ref().unwrap().rows()?.iter()
                .filter(|row| row["kind"] == "media")
                .last().and_then(|row| row["id"].as_str())
            {
                w.set_selected_media(id.into());
            }
            self.frame = 0;
        } else if i == 6 {
            let project = open_target.clone().ok_or("open target")?;
            let attempt = (|| -> Result<serde_json::Value, String> {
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
                Ok(serde_json::json!({"snapshot":montacut_protocol::sha256(&std::fs::read(&project).map_err(|_|"snapshot")?)}))
            })();
            match attempt {
                Ok(opened) => {
                    detail = opened;
                    // Commit the path only now that the open succeeded.
                    self.project_path = Some(project.clone());
                    w.set_project(project.to_string_lossy().as_ref().into());
                    self.selected_clip_id = None;
                    w.set_selected_media("".into());
                    w.set_zoom(1.);
                    w.set_view_start(0.);
                    self.frame = 0;
                }
                Err(error) => {
                    // A failed open must not retarget the next save onto
                    // the file we merely tried to open.
                    w.set_project(self.project_path.as_ref()
                        .map(|path| path.to_string_lossy().into_owned())
                        .unwrap_or_default().into());
                    let _ = self.sync(w);
                    return Err(error);
                }
            }
        }
        let frame = self.frame;
        let s = self.session.as_mut().unwrap();
        let count = s.length()?;
        match i {
            0 | 6 => (),
            3 if dialog_import => (),
            1 | 2 => {
                if count == 0 { return Err(word(w, 51)); }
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
            3 => {
                if count == 0 { return Err(word(w, 51)); }
                // Legacy placement shifts existing A1 clips; never deletes.
                s.place(std::path::Path::new(&sound_input), frame)?
            }
            4 => {
                if count == 0 { return Err(word(w, 51)); }
                let path = output_target.clone().ok_or("output target")?;
                if self.export.is_some(){return Err("export already running".into());}
                let size=if w.get_portrait(){preview::engine_media::ExportSize::PORTRAIT}else{preview::engine_media::ExportSize::LANDSCAPE};
                match s.start_export(path.clone(),count,size) {
                    Ok(job) => {
                        self.export=Some(job);self.export_count=count;self.last_export=None;
                        w.set_export_busy(true);w.set_export_percent(0);
                        // Pending until the export completes (see poll).
                        self.pending_output = Some(path);
                    }
                    Err(error) => {
                        w.set_output(self.output_path.as_ref()
                            .map(|path| path.to_string_lossy().into_owned())
                            .unwrap_or_default().into());
                        return Err(error);
                    }
                }
            }
            5 => {
                let path = save_target.clone().ok_or("save target")?;
                match s.save_media(&path) {
                    Ok(hash) => {
                        detail = serde_json::json!({"appSnapshot":hash});
                        // Commit the project path only after a successful save.
                        self.project_path = Some(path.clone());
                        w.set_project(path.to_string_lossy().as_ref().into());
                    }
                    Err(error) => {
                        w.set_project(self.project_path.as_ref()
                            .map(|path| path.to_string_lossy().into_owned())
                            .unwrap_or_default().into());
                        return Err(error);
                    }
                }
            }
            11 => self.selected_clip_id = Some(s.split_at(frame)?),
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
                18 => frame.saturating_sub(1), 19 => frame.saturating_add(1).min(count.saturating_sub(1)),
                20 => frame.saturating_sub(30), 21 => frame.saturating_add(30).min(count.saturating_sub(1)),
                22 => 0, _ => count.saturating_sub(1),
            },
            28..=31 => s.nudge_samples(self.selected_clip_id.as_deref().ok_or("select an audio clip")?,match i{28=>-480,29=>480,30=>-48,_=>48})?,
            64 => {
                s.alignment_reference = Some(self.selected_clip_id.clone().ok_or("select a clip")?);
                status_note = Some(word(w, 73));
            }
            65 => {
                s.begin_alignment(self.selected_clip_id.as_deref().ok_or("select a clip")?)?;
                status_note = Some(word(w, 74));
            }
            32 => {s.marker_add(frame,word(w,39).as_str())?;},
            33 => s.marker_remove_at(frame)?,
            36 => {
                if count == 0 { return Err(word(w, 51)); }
                // SFX follows the bin rule: place the selected registered
                // audio asset. The legacy sound input registers first,
                // then places that asset; no separate dialog path.
                let media = if !sound_input.is_empty() {
                    let (id, _, _) = s.register_media(std::path::Path::new(&sound_input))?;
                    w.set_selected_media(id.as_str().into());
                    id
                } else {
                    let media = w.get_selected_media().to_string();
                    if media.is_empty() { return Err(word(w, 70)); }
                    media
                };
                self.selected_clip_id = Some(s.place_asset_track(&media, Some("sfx"), false, frame)?);
            }
            40..=48 => {let group=(i-40)/3;let slot=(i-40)%3;let track=match group{0=>"t",1=>"a",_=>"sfx"};s.mix_track(track,if slot==0{-1.}else{1.},slot==2)?;},
            60 | 61 => {
                let media = w.get_selected_media().to_string();
                if media.is_empty() { return Err(word(w, 51)); }
                self.selected_clip_id = Some(s.place_asset(&media, i == 60, frame)?);
            }
            _ => return Err("unknown action".into()),
        }
        if self.selected_clip_id.as_ref().is_some_and(|id| !s.rows().unwrap_or_default().iter()
            .any(|r| r["kind"] == "clips" && r["id"] == *id)) { self.selected_clip_id = None; }
        // Keep the Media Bin highlight on the selected clip's asset.
        if let Some(media) = self.selected_clip_id.as_deref().and_then(|id| {
            s.rows().ok()?.into_iter()
                .find(|row| row["kind"] == "clips" && row["id"] == id)
                .and_then(|clip| preview::engine_media::reference(&clip, "media").map(str::to_owned))
        }) {
            w.set_selected_media(media.into());
        }
        self.sync(w)?;
        let s=self.session.as_ref().unwrap();
        let event = serde_json::json!({"event":"surface.callback","action":requested,"revision":s.rows()?[2]["revision"],"timelineHash":s.hash()?, "frame":self.frame,"audioBlocks":w.get_audio_blocks().row_count(),"mediaAssets":w.get_media_assets().row_count(),"detail":detail});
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
                    "{} · {}",
                    word(w, if i == 5 { 20 } else { 48 }),
                    w.get_project_label()
                )
                .into(),
            )
        }
        if let Some(note) = status_note { w.set_status(note.into()); }
        if let Some(note) = failure_note { w.set_failure(note.into()); }
        eprintln!("{event}");
        self.last = Some(requested);
        Ok(())
    }
}

fn install_surface(w: &MainWindow) -> std::rc::Rc<std::cell::RefCell<Surface>> {
    use std::{cell::RefCell, rc::Rc};
    w.set_words(labels(0));
    w.set_position(format_position(0).into());
    let state = Rc::new(RefCell::new(Surface::default()));
    // Connect to the engine immediately with an empty project so the status
    // line, Media Bin and timeline reflect a real session from the start.
    // A connection failure is shown honestly instead of a fake "connecting".
    {
        let mut st = state.borrow_mut();
        if let Err(error) = st.ensure_session(w) {
            w.set_failure(localize_error(w, &error).into());
        }
    }
    let weak=w.as_weak();let held=state.clone();
    w.on_language(move |index| {
        if let Some(w) = weak.upgrade() {
            w.set_words(labels(index as usize));
            let st = held.borrow();
            if st.session.is_some() {
                let selected = st.selected_clip_id.clone();
                if let Some(session) = st.session.as_ref() {
                    let _ = session.bind_media_window(&w, selected.as_deref());
                }
                st.refresh_chrome(&w);
            } else {
                w.set_engine_status(word(&w, 10).into());
                st.refresh_chrome(&w);
            }
        }
    });
    let weak=w.as_weak();let held=state.clone();
    w.on_poll_workers(move||{if let Some(w)=weak.upgrade(){if let Err(e)=held.borrow_mut().tick(&w){w.set_preview_pending(false);w.set_failure(localize_error(&w, &e).into());}}});
    let weak=w.as_weak();let held=state.clone();
    w.on_delete_marker(move|frame|{if let Some(w)=weak.upgrade(){let mut st=held.borrow_mut();let result=(|| -> Result<(),String> {
        st.player=None;w.set_playing(false);if let Some(s)=&st.session{s.cancel_frames();}let selected=st.selected_clip_id.clone();let s=st.session.as_mut().ok_or_else(|| "session".to_string())?;s.marker_remove_at(frame as u64)?;s.bind_media_window(&w,selected.as_deref())?;st.refresh_chrome(&w);Ok(())
    })();if let Err(e)=result{w.set_failure(localize_error(&w, &e).into());}}});
    let weak = w.as_weak(); let held = state.clone();
    w.on_action(move |i| {
        if let Some(w) = weak.upgrade() {
            let mut st = held.borrow_mut();
            if let Err(e) = st.action(&w, i) {
                // Resync bin/timeline/status from the engine even after a
                // partial failure, then surface the error. The preview
                // image is left untouched.
                let _ = st.sync(&w);
                w.set_failure(localize_error(&w, &e).into());
            }
            w.invoke_focus_editor();
        }
    });
    let weak = w.as_weak(); let held = state.clone();
    w.on_select_media(move |id| { if let Some(w) = weak.upgrade() {
        let st = held.borrow();
        let result = (|| -> Result<(), String> {
            let s = st.session.as_ref().ok_or_else(|| word(&w, 51))?;
            if !s.rows()?.iter().any(|r| r["kind"] == "media" && r["id"] == id.as_str()) {
                return Err("unknown media asset".into());
            }
            w.set_selected_media(id.clone());
            let assets = w.get_media_assets();
            let caption = (0..assets.row_count())
                .filter_map(|index| assets.row_data(index))
                .find(|asset| asset.id == id)
                .map(|asset| format!("{} · {}", asset.name, asset.meta))
                .unwrap_or_default();
            w.set_asset_caption(caption.into());
            st.session.as_ref().unwrap()
                .bind_media_selection(&w, st.selected_clip_id.as_deref())
        })();
        match result { Ok(()) => w.set_failure("".into()), Err(e) => w.set_failure(localize_error(&w, &e).into()) }
    }});
    let weak = w.as_weak();
    // Test-only legacy edit mapping; the product UI invokes action()
    // directly from the panel that owns each command.
    w.on_edit(move |i| { if let Some(w) = weak.upgrade() {
        w.invoke_action(match i { 0 => 0, 4 => 3, _ => i + 10 });
    }});
    let weak = w.as_weak(); let held = state.clone();
    w.on_select_clip(move |id| { if let Some(w) = weak.upgrade() {
        let mut st = held.borrow_mut();
        let result = (|| -> Result<(), String> {
            let s = st.session.as_ref().ok_or_else(|| word(&w, 51))?;
            let rows = s.rows()?;
            let clip = rows.iter().find(|r| r["kind"] == "clips" && r["id"] == id.as_str())
                .ok_or("unknown selected clip")?;
            if let Some(media) = preview::engine_media::reference(clip, "media") {
                w.set_selected_media(media.into());
            }
            st.selected_clip_id = Some(id.to_string());
            st.session.as_ref().unwrap().bind_media_selection(&w, st.selected_clip_id.as_deref())
        })();
        match result { Ok(()) => w.set_failure("".into()), Err(e) => w.set_failure(localize_error(&w, &e).into()) }
    }});
    let weak = w.as_weak(); let held = state.clone();
    w.on_seek_fraction(move |fraction| { if let Some(w) = weak.upgrade() {
        let mut st = held.borrow_mut();
        let result = (|| -> Result<(), String> {
            if !fraction.is_finite() || !(0. ..=1.).contains(&fraction) { return Err("seek fraction outside timeline".into()); }
            let count = st.session.as_ref().ok_or_else(|| word(&w, 51))?.length()?;
            if count == 0 { return Err(word(&w, 51)); }
            st.player = None; w.set_playing(false);
            let seconds = w.get_view_start() as f64
                + fraction as f64 * w.get_tick_seconds() as f64 * 10. / w.get_zoom() as f64;
            st.frame = ((seconds * 30.).round() as u64).min(count.saturating_sub(1));
            st.show(&w)
        })();
        match result { Ok(()) => w.set_failure("".into()), Err(e) => w.set_failure(localize_error(&w, &e).into()) }
    }});
    let weak = w.as_weak(); let held = state.clone();
    w.on_move_clip(move |id, fraction| { if let Some(w) = weak.upgrade() {
        let mut st = held.borrow_mut();
        let result = (|| -> Result<(), String> {
            let delta = fraction_frames(&w, fraction)?;
            let selected = st.selected_clip_id.clone();
            st.player=None;w.set_playing(false);
            let playhead=st.frame;
            let s=st.session.as_mut().ok_or_else(|| word(&w, 51))?;
            let samples = (fraction as f64 * w.get_tick_seconds() as f64 * 480000.
                / w.get_zoom() as f64).round() as i64;
            s.drag_snapped(id.as_str(), delta, samples, playhead, w.get_snapping())?;
            s.bind_media_window(&w, selected.as_deref())?;
            st.refresh_chrome(&w);
            st.bind_waves(&w)?;
            st.show(&w)
        })();
        match result { Ok(()) => w.set_failure("".into()), Err(e) => w.set_failure(localize_error(&w, &e).into()) }
    }});
    let weak = w.as_weak(); let held = state.clone();
    w.on_trim_clip(move |id, edge, fraction| { if let Some(w) = weak.upgrade() {
        let mut st = held.borrow_mut();
        let result = (|| -> Result<(), String> {
            let delta = fraction_frames(&w, fraction)?;
            let selected = st.selected_clip_id.clone();
            st.player=None;w.set_playing(false);
            let s = st.session.as_mut().ok_or_else(|| word(&w, 51))?;
            s.trim(id.as_str(), edge.as_str(), delta)?;
            s.bind_media_window(&w, selected.as_deref())?;
            st.refresh_chrome(&w);
            st.bind_waves(&w)?;
            st.show(&w)
        })();
        match result { Ok(()) => w.set_failure("".into()), Err(e) => w.set_failure(localize_error(&w, &e).into()) }
    }});
    state
}
fn fraction_frames(w: &MainWindow, fraction: f32) -> Result<i64, String> {
    let frames = fraction as f64 * w.get_tick_seconds() as f64 * 300. / w.get_zoom() as f64;
    if !frames.is_finite() || frames.abs() > i64::MAX as f64 { return Err("drag frame overflow".into()); }
    Ok(frames.round() as i64)
}

const PLAYBACK_POLL: std::time::Duration = std::time::Duration::from_millis(8);

fn surface(
    w: &MainWindow,
    check: bool,
    run: Option<Vec<String>>,
) -> Result<(), slint::PlatformError> {
    use std::{rc::Rc, time::Duration};
    shortcuts::install(w);
    let state = install_surface(w);
    state.borrow_mut().capture_frames=check || run.is_some();
    let weak = w.as_weak();
    let tick = slint::Timer::default();
    let held = state.clone();
    tick.start(
        slint::TimerMode::Repeated,
        PLAYBACK_POLL,
        move || {
            let Some(w) = weak.upgrade() else { return };
            let mut st = held.borrow_mut();
            if let Err(e)=st.tick(&w){st.player=None;w.set_playing(false);w.set_preview_pending(false);w.set_failure(localize_error(&w, &e).into());}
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
            if i==0{w.set_source("gui-surface-evidence-20261229/input.mp4".into())}
            if i==3{w.set_sound("gui-surface-evidence-20261229/onset.wav".into())}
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
            if i==6 || i==3 { w.invoke_action(i); } else { pointer(&w,i); }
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
                if action == 3 { w.set_sound(args[4].as_str().into()); }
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
    // Slot order is documented on centers-x in ui/main.slint. Legacy
    // audio placement (3) has no product button; callers invoke it
    // through the test contract instead of clicking.
    let slot = match i {
        0 => 0, 1 => 1, 2 => 2, 5 => 3, 4 => 4, 51 => 5, 58 => 6,
        52 => 7, 53 => 8, 11 => 9, 12 => 10, 13 => 11,
        _ => panic!("no pointer slot for action {i}"),
    };
    let loc = w.window().position();
    let size = w.window().size();
    let scale = w.window().scale_factor();
    let pos = slint::LogicalPosition::new(
        w.get_centers_x().row_data(slot).unwrap(),
        w.get_centers_y().row_data(slot).unwrap(),
    );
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

/// Lag bound for playback resync: 15 frames = 0.5s at 30fps. Prefetch
/// normally keeps displayed == clock; only sustained sub-realtime decode
/// crosses this, and resyncs are at most one per bound interval.
fn should_resync_playback(displayed: Option<u64>, clock: u64, last_resync: u64) -> bool {
    const MAX_LAG_FRAMES: u64 = 15;
    displayed.is_some_and(|d| clock > d + MAX_LAG_FRAMES)
        && clock >= last_resync + MAX_LAG_FRAMES
}
#[test]
fn playback_resync_bounds_lag_without_churn() {
    assert!(!should_resync_playback(None, 100, 0));
    assert!(!should_resync_playback(Some(90), 100, 0));
    assert!(should_resync_playback(Some(80), 100, 0));
    // Immediately after a resync at 100, no churn until clock advances
    // another bound interval, even if display has not caught up yet.
    assert!(!should_resync_playback(Some(80), 110, 100));
    assert!(should_resync_playback(Some(80), 115, 100));
    // Display ahead of clock (prefetch) never resyncs.
    assert!(!should_resync_playback(Some(120), 100, 0));
}
#[test]
#[ignore = "requires 13s FHD fixture and release engine"]
fn playback_benchmark() {
    use std::time::Instant;
    let path=std::env::var("MONTACUT_BENCH_MEDIA").unwrap();
    let canvas=render::Canvas::new().unwrap();
    let w=canvas.window();
    let s=preview::AddClipSession::import(std::path::Path::new(&path)).unwrap();
    assert!(s.length().unwrap()>=360);
    let mut st=Surface::default();
    st.f0=std::env::var_os("MONTACUT_BENCH_F0").is_some();
    st.player=Some(s.play(0).unwrap());
    st.session=Some(s);
    st.show(w).unwrap();
    let start=Instant::now();
    let mut latency=Vec::new();
    let mut service=Vec::new();
    let mut sync=Vec::new();
    let mut last=None;
    loop {
        assert!(start.elapsed().as_secs()<25);
        st.tick(w).unwrap();
        let n=st.player.as_ref().unwrap().position_frame();
        if n>=330 {break}
        if n>=30 {
            sync.push(n.abs_diff(st.displayed_frame.unwrap_or(0)));
            if last!=st.displayed_frame {latency.push(st.bench_latency.round() as u64);service.push(st.bench_service.round() as u64);}
        }
        last=st.displayed_frame;
        std::thread::sleep(PLAYBACK_POLL);
    }
    latency.sort();sync.sort();service.sort();
    let displayed=latency.len();
    assert!(displayed>0);
    eprintln!("service_ms={:?}",[displayed/2,displayed*95/100,displayed-1].map(|i|service[i]));
    eprintln!("fps={} missing={} latency_ms={:?} sync_frames={:?}",displayed as f64/10.,300-displayed,
        [displayed/2,displayed*95/100,displayed-1].map(|i|latency[i]),
        [sync.len()*95/100,sync.len()-1].map(|i|sync[i]));
}

#[cfg(target_os = "macos")]
#[test]
fn dialog_preserves_exact_multiple_paths() {
    let Dialog::Paths(paths) = osascript(r#"return "/tmp/clip" & linefeed & "1.mov" & (character id 0) & "/tmp/music.wav " & (character id 0)"#) else {
        panic!("expected paths");
    };
    assert_eq!(paths, [std::path::PathBuf::from("/tmp/clip\n1.mov"), std::path::PathBuf::from("/tmp/music.wav ")]);
}
