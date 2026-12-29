//! Isolated acceptance harness. No new adapter, save API, or AI direct dispatch.
use super::*;
use slint::ComponentHandle;
use std::process::{Command, Stdio};

pub const INSTRUCTION: &str = "두 번째 영상을 지정한 타임라인 위치에 추가하고, 음원을 3초 위치로 이동한 뒤 프로젝트를 저장해 주세요.";

fn write_json(path: &Path, value: &Value) -> Result<()> {
    fs::write(path, serde_json::to_vec_pretty(value).map_err(|_| "JSON")?)
        .map_err(|e| format!("write {}: {e}", path.display()))
}

// Only transport/session identity is excluded. All semantic row fields and order remain.
fn semantic_rows(rows: &[Value]) -> Value {
    json!(
        rows.iter()
            .filter(|r| !matches!(
                r["kind"].as_str(),
                Some("protocol" | "session" | "snapshot")
            ))
            .collect::<Vec<_>>()
    )
}

pub fn run(args: &[String]) -> Result<Value> {
    let opts = options(args, &["--mode", "--document", "--out-dir"])?;
    let mode = opts.get("--mode").and_then(|p| p.to_str()).ok_or("mode")?;
    if !["ui", "cli", "ai", "resume"].contains(&mode) {
        return Err("mode".into());
    }
    let input = opts.get("--document").ok_or("document")?;
    let out = opts
        .get("--out-dir")
        .ok_or("out-dir")?
        .canonicalize()
        .map_err(|_| "output directory")?;
    let document: Value = serde_json::from_slice(&fs::read(input).map_err(|_| "input")?)
        .map_err(|_| "document JSON")?;
    let source = if mode == "cli" {
        Source::Tool
    } else {
        Source::Ui
    };
    let mut s = if mode == "resume" { AddClipSession::restore(input)? } else { AddClipSession::open_document(document.clone(), source)? };
    s.selected_media = "m2".into();
    let selected = document["media"]
        .as_array()
        .ok_or("media")?
        .iter()
        .find(|m| m["id"] == "m2")
        .ok_or("second media")?;
    s.frames = selected["durationFrames"].as_u64().ok_or("frames")?;
    s.name = selected["name"].as_str().ok_or("name")?.into();
    let before = s.rows()?;
    write_json(&out.join("initial-rows.json"), &json!(before))?;
    let mut receipts = json!({});
    if mode == "ui" {
        let canvas = crate::render::Canvas::new()?;
        let edits = [
            Edit::AddClip(s.name.clone(), 0., 1.),
            Edit::Move(1, 0),
            Edit::Move(1, 0),
            Edit::Move(1, 0),
            Edit::Move(1, 0),
        ];
        let (held, receipt) = crate::install_session_edits(canvas.window(), s, edits, 30, "c2")?;
        canvas.window().invoke_edit(0);
        if !canvas.window().get_failure().is_empty() {
            return Err(format!("UI callback: {}", canvas.window().get_failure()));
        }
        let pair = receipt.borrow().clone().ok_or("UI receipt")?;
        receipts = json!({"request":pair.0,"response":pair.1,"callbackCommitted":true});
        canvas.window().hide().map_err(|_| "UI hide")?;
        drop(canvas);
        s = std::rc::Rc::try_unwrap(held)
            .map_err(|_| "UI session still held")?
            .into_inner();
    } else if mode == "cli" {
        let (request, response) = s.submit("c2", 0, 30, 30)?;
        if response["outcome"] != "Committed" {
            return Err(format!("CLI refused {response}"));
        }
        receipts = json!({"request":request,"response":response});
    } else if mode == "ai" {
        // Owner starts the existing loopback adapter, then gives only an AgentAi ticket.
        let endpoint = s
            .client.lock().map_err(|_|"control lock")?
            .enable_http(
                montacut_engine_process::http_adapter::OptIn::new("127.0.0.1:0".parse().unwrap())
                    .map_err(|e| format!("HTTP opt {e:?}"))?,
            )
            .map_err(|e| format!("HTTP enable {e:?}"))?;
        let access = s
            .client.lock().map_err(|_|"control lock")?
            .grant(
                Access::fresh_id(),
                Role::AgentAi,
                &[Scope::ProjectRead, Scope::ProjectEdit],
                std::time::Duration::from_secs(900),
            )
            .map_err(|e| format!("AI grant {e:?}"))?;
        let mut ai = access.connect().map_err(|e| format!("AI login {e:?}"))?;
        let ticket = ai.http_ticket().map_err(|e| format!("AI ticket {e:?}"))?;
        if ticket.address != endpoint.address || ai.hello.role != Role::AgentAi {
            return Err("AI principal mismatch".into());
        }
        let binding = json!({"endpoint":ticket.address.to_string(),"bearer":ticket.bearer(),
            "clientId":ai.access().client_id,"role":ai.hello.role});
        use std::os::unix::fs::OpenOptionsExt;
        let binding_path = out.join("ai-connection.private.json");
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&binding_path)
            .map_err(|_| "private connection")?;
        f.write_all(binding.to_string().as_bytes())
            .map_err(|_| "private connection")?;
        drop(f);
        let prompt = format!(
            "{}\n\nYou are the external editing agent for MC109-P0-03. Work only in this test directory. Do not edit repository files, spawn agents, or use browser tools. Use the local HTTP tool described in tools.md. Read it, bootstrap independently, choose the tool and arguments yourself. Test context: second video is media m2; destination is video track t at frame 30 (1 second); take source frames 0..30, clip ID c2. Existing first clip c1 must remain. Rate is 30/1. Audio placement and engine project.save are unsupported and must be reported OPEN. Request the harness app snapshot by writing save-request.json with {{\"requested\":true}} only after committed state has been independently queried. A tool may lose a response: query original commandId status, retry identical request with the original baseRevision, verify replayed, bootstrap again. Never create a new commandId for the retry. Keep receipts. Finish with supported and OPEN results.",
            INSTRUCTION
        );
        fs::write(out.join("agent-prompt.txt"), &prompt).map_err(|_| "prompt")?;
        write_json(
            &out.join("principal.json"),
            &json!({"clientId":ai.access().client_id,"role":ai.hello.role,
            "endpoint":ticket.address.to_string(),"instruction":INSTRUCTION}),
        )?;
        let events = fs::File::create(out.join("agent-events.jsonl")).map_err(|_| "agent log")?;
        let errors = fs::File::create(out.join("agent-stderr.log")).map_err(|_| "agent stderr")?;
        let agent_result = Command::new("codex")
            .args([
                "exec",
                "--model",
                "gpt-6-luna",
                "--effort",
                "high",
                "--service-tier",
                "fast",
                "--ephemeral",
                "--no-subagents",
                "--no-read-memories",
                "--ignore-user-config",
                "--skip-git-repo-check",
                "--sandbox",
                "workspace-write",
                "-c",
                "sandbox_workspace_write.network_access=true",
                "--json",
            ])
            .arg(&prompt)
            .current_dir(&out)
            .stdin(Stdio::null())
            .stdout(events)
            .stderr(errors)
            .spawn();
        let agent_result = (|| -> Result<std::process::ExitStatus> {
            let mut child = agent_result.map_err(|e| format!("external agent launch {e}"))?;
            if let Err(error) = write_json(
                &out.join("external-process.json"),
                &json!({
                "pid":child.id(),"parentPid":std::process::id(),"executable":"codex","model":"gpt-6-luna","effort":"high",
                "serviceTier":"fast","maxSeconds":300,"instruction":INSTRUCTION}),
            ) {
                let _ = child.kill();
                let _ = child.wait();
                return Err(error);
            }
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(300);
            loop {
                match child.try_wait() {
                    Ok(Some(status)) => return Ok(status),
                    Ok(None) => (),
                    Err(error) => {
                        let _ = child.kill();
                        let _ = child.wait();
                        return Err(format!("external agent wait {error}"));
                    }
                }
                if std::time::Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("external agent exceeded 300 seconds".into());
                }
                // Keep both authenticated control channels alive and drain their pushes.
                if let Err(error) = s
                    .client.lock().map_err(|_|"control lock")?
                    .request(json!({"type":"ping"}))
                    .and_then(|_| ai.request(json!({"type":"ping"})))
                {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!("control keepalive {error:?}"));
                }
                std::thread::sleep(std::time::Duration::from_millis(1000));
            }
        })();
        // Erase the short-lived ticket file on every child completion/failure.
        let _ = fs::remove_file(&binding_path);
        let status = agent_result?;
        if !status.success() {
            return Err(format!(
                "external agent failed {status}; see agent-stderr.log"
            ));
        }
        let save: Value = serde_json::from_slice(
            &fs::read(out.join("save-request.json"))
                .map_err(|_| "agent did not request snapshot")?,
        )
        .map_err(|_| "save request")?;
        if save != json!({"requested":true}) {
            return Err("save request shape".into());
        }
        // Reconnect the SAME authenticated principal, issue a fresh ticket, query status.
        let prior = ai.access();
        drop(ai);
        let mut ai = prior.connect().map_err(|e| format!("AI reconnect {e:?}"))?;
        let _new_ticket = ai.http_ticket().map_err(|e| format!("AI reticket {e:?}"))?;
        let req: Value = serde_json::from_slice(
            &fs::read(out.join("original-command.json")).map_err(|_| "original command")?,
        )
        .map_err(|_| "original JSON")?;
        let recovered = ai
            .request(
                json!({"type":"command.status","requestId":id()?,"commandId":req["commandId"],
            "sessionId":req["sessionId"],"sessionGeneration":req["sessionGeneration"]}),
            )
            .map_err(|e| format!("reconnect status {e:?}"))?;
        if recovered["outcome"] != "Committed" || recovered["replayed"] != true {
            return Err("reconnect recovery".into());
        }
        receipts =
            json!({"request":req,"reconnectStatus":recovered,"sameClientId":ai.access().client_id});
        drop(ai);
    }
    let after = s.refresh()?; // Independent owner bootstrap after the agent's HTTP query.
    let expected_clips = 3;
    if after.iter().filter(|r| r["kind"] == "clips").count() != expected_clips
        || !after.iter().any(|r| {
            r["kind"] == "clips"
                && r["id"] == "c2"
                && r["startFrame"] == 30
                && r["sourceStart"] == 0
                && r["sourceEnd"] == 30
                && r["durationFrames"] == 30
                && r["refs"] == json!([{"kind":"tracks","id":"t"},{"kind":"media","id":"m2"}])
        })
    {
        return Err("expected second-video insertion mismatch".into());
    }
    write_json(&out.join("final-rows.json"), &json!(after))?;
    let snapshot_hash = s.save_media(&out.join("project.json"))?;
    let saved: Value =
        serde_json::from_slice(&fs::read(out.join("project.json")).map_err(|_| "saved")?)
            .map_err(|_| "saved JSON")?;
    let export = s.export_media(&out.join("output.mp4"), 120)?;
    let mut frame_hashes = Vec::new();
    for frame in [0, 29, 30, 59, 60, 89, 90, 119] {
        let p = s.media_frame(frame, false)?;
        frame_hashes.push(json!({"frame":frame,"sha256":p.evidence["sha256"]}));
    }
    let report = json!({"ok":true,"mode":mode,"instruction":INSTRUCTION,"receipts":receipts,
        "initial":semantic_rows(&before),"final":semantic_rows(&after),"revision":after[2]["revision"],
        "sequence":after[2]["sequence"],"savedDocument":saved,"savedSha256":snapshot_hash,
        "frameHashes":frame_hashes,"export":export,
        "limits":{"ui":"actual installed Slint callback, software offscreen; no live click claim",
        "save":"app snapshot, not engine project.save; dirty and history not persisted",
        "fullRawEquality":"OPEN: authoritative raw document not exposed",
        "audio":"OPEN: audio placement unsupported; export uses -an"}});
    write_json(&out.join("report.json"), &report)?;
    s.close()?;
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn multi_media_projection_uses_real_names_and_ignores_audio_clips() {
        let rows = vec![
            json!({"kind":"tracks","id":"t","type":"video"}),
            json!({"kind":"tracks","id":"a","type":"audio"}),
            json!({"kind":"media","id":"m","name":"first.mp4"}),
            json!({"kind":"media","id":"m2","name":"second.mp4"}),
            json!({"kind":"clips","id":"c1","refs":[{"kind":"tracks","id":"t"},{"kind":"media","id":"m"}],"startFrame":0,"sourceStart":0,"sourceEnd":30}),
            json!({"kind":"clips","id":"sound","refs":[{"kind":"tracks","id":"a"},{"kind":"media","id":"music"}],"startFrame":0,"sourceStart":0,"sourceEnd":30}),
            json!({"kind":"clips","id":"c2","refs":[{"kind":"tracks","id":"t"},{"kind":"media","id":"m2"}],"startFrame":30,"sourceStart":0,"sourceEnd":30}),
        ];
        let timeline = projected_video_timeline(&rows).unwrap();
        assert_eq!(timeline.video.len(), 2);
        assert_eq!(timeline.video[0].file, "first.mp4");
        assert_eq!(timeline.video[1].file, "second.mp4");
        assert_eq!(timeline.video[1].id, 2);
        assert_eq!(timeline.video[1].at, 1.);
        assert!(timeline.audio.is_none()); // Audio remains explicitly unsupported in this view.
    }

    #[test]
    fn semantic_comparison_preserves_dirty_history_and_media_fields() {
        let mut rows = vec![
            json!({"kind":"session","sessionId":"transport"}),
            json!({"kind":"project","dirty":true}),
            json!({"kind":"media","id":"m2","generation":7}),
            json!({"kind":"history","canUndo":true,"canRedo":false}),
            json!({"kind":"playback","position":90,"playing":false}),
        ];
        let before = semantic_rows(&rows);
        rows[0]["sessionId"] = json!("other transport");
        assert_eq!(before, semantic_rows(&rows));
        rows[1]["dirty"] = json!(false);
        assert_ne!(before, semantic_rows(&rows));
        rows[1]["dirty"] = json!(true);
        rows[3]["canUndo"] = json!(false);
        assert_ne!(before, semantic_rows(&rows));
    }
}
