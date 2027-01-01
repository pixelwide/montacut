use crate::auth::{Active, State};
use ErrorCode::*;
use montacut_protocol::*;
use serde_json::{Value, json};

// Only public command kinds reach the authenticated dispatcher.
fn supported(v: &Value) -> bool {
    let kind = v["kind"].as_str().unwrap_or("");
    v["type"] == "command.execute" && crate::public_boundary::KINDS.contains(&kind)
}
pub(crate) fn execute(s: &mut State, a: &Active, v: &Value) -> Check<Value> {
    if !supported(v) {
        return Err(CapabilityUnavailable);
    }
    Ok(s.dispatch(a, v))
}
pub(crate) fn plan(s: &State, a: &Active, v: &Value) -> Check<Value> {
    if !supported(v) {
        return Err(CapabilityUnavailable);
    }
    let c: CommandEnvelope = serde_json::from_value(v.clone()).map_err(|_| InvalidArgument)?;
    if !s.authority(a).1.contains(&Scope::ProjectRead) {
        return Err(PermissionDenied);
    }
    if !matches!(c.kind.as_str(), "render.start" | "analysis.sound_alignment")
        && !matches!(category(&c.kind)?, Category::Mutation | Category::Batch)
        || c.kind == "review.apply"
    {
        return Err(InvalidArgument);
    }
    s.authorize(a, &c)?;
    let doc = s.stream.document.as_ref().ok_or(SessionNotOpen)?;
    if c.base_revision != Some(Revision(s.stream.revision)) {
        return Err(RevisionConflict);
    }
    if c.expected_media_generation
        .is_some_and(|g| g != doc.media_generation())
    {
        return Err(RevisionConflict);
    }
    if !s.current(a) {
        return Err(AuthFailed);
    }
    let affected = if matches!(c.kind.as_str(), "render.start" | "analysis.sound_alignment") {
        if !a.jobs_enabled {
            return Err(CapabilityUnavailable);
        }
        if c.kind == "analysis.sound_alignment" {
            crate::sound_alignment::Plan::new(&doc.raw, &c.args)?.affected()
        } else {
            s.jobs.plan_render(&c, doc)?
        }
    } else {
        let mut candidate = doc.raw.clone();
        let edit = s.jobs.simulate(&mut candidate, &c).map_err(|e| e.0)?;
        crate::manual::restore_defaults(&doc.raw, &mut candidate);
        if c.kind == "alignment.apply" && candidate != doc.raw {
            s.stream.history.ensure_undoable(&doc.raw, &candidate)?;
        }
        crate::projection::Projection::new(&candidate)?;
        MessageKind::Snapshot.check(canonical(&candidate)?.len())?;
        edit.affected
    };
    let mut p = json!({"projectId":doc.id(),"mediaGeneration":doc.media_generation(),"sessionGeneration":s.identity.session_generation,"baseRevision":c.base_revision,"command":v,"affected":affected});
    p["binding"] = json!(s.recipe_key.mac("recipe", (&a.connection, &p)));
    Ok(p)
}
pub(crate) fn apply(s: &mut State, a: &Active, mut p: Value) -> Check<Value> {
    if !s.current(a) {
        return Err(AuthFailed);
    }
    let tag: Credential = crate::auth::field(&p, "binding")?;
    p.as_object_mut().ok_or(InvalidArgument)?.remove("binding");
    if !s.recipe_key.matches("recipe", (&a.connection, &p), &tag) {
        return Err(PermissionDenied);
    }
    if p["projectId"] != *s.stream.document.as_ref().ok_or(SessionNotOpen)?.id()
        || p["sessionGeneration"] != json!(s.identity.session_generation)
    {
        return Err(SessionGenerationMismatch);
    }
    // Dispatcher rechecks authority and simulates every child on a private candidate.
    // Replays must reach the ledger before checking the current revision.
    if p["mediaGeneration"] != json!(s.stream.document.as_ref().unwrap().media_generation())
        && p["baseRevision"] == json!(Revision(s.stream.revision))
    {
        return Err(RevisionConflict);
    }
    execute(s, a, &p["command"])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        connection::{cases::*, tests::setup},
        http_adapter::route,
        mcp_adapter,
    };
    fn rpc(s: &mut State, a: &Active, v: &Value) -> Value {
        mcp_adapter::call(s,a,&json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"command.execute","arguments":v}}))["result"]["structuredContent"].clone()
    }
    #[test]
    fn registry_and_invalid_rpc() {
        let (access, state) = setup();
        let mut s = state.lock().unwrap();
        let (a, _) = s.login(access.hello()).unwrap();
        let list = mcp_adapter::call(
            &mut s,
            &a,
            &json!({"jsonrpc":"2.0","id":1,"method":"tools/list"}),
        );
        assert_eq!(list["result"]["tools"].as_array().unwrap().len(), 2);
        let name = String::from_utf8(vec![119, 101, 100, 100, 105, 110, 103]).unwrap();
        for (request, code) in [
            (json!([]), -32600),
            (json!({"id":1,"method":"tools/list"}), -32600),
            (json!({"jsonrpc":"2.0","id":1,"method":"unknown"}), -32601),
            (
                json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":format!("montacut.{name}"),"arguments":{}}}),
                -32602,
            ),
        ] {
            assert_eq!(
                mcp_adapter::call(&mut s, &a, &request)["error"]["code"],
                code
            );
        }
        assert_eq!(s.stream.revision, 0);
    }
    fn wav(path: &std::path::Path, samples: &[i16]) {
        let size = (samples.len() * 2) as u32;
        let mut bytes = b"RIFF".to_vec();
        bytes.extend((size + 36).to_le_bytes());
        bytes.extend(b"WAVEfmt ");
        bytes.extend(16u32.to_le_bytes());
        bytes.extend([1, 0, 1, 0]);
        bytes.extend(48000u32.to_le_bytes());
        bytes.extend(96000u32.to_le_bytes());
        bytes.extend([2, 0, 16, 0]);
        bytes.extend(b"data");
        bytes.extend(size.to_le_bytes());
        for sample in samples {
            bytes.extend(sample.to_le_bytes());
        }
        std::fs::write(path, bytes).unwrap();
    }
    fn sound_fixture() -> (Fixture, Value, usize) {
        let dir = Fixture::new();
        let base = dir.0.join("base.wav");
        let cut = dir.0.join("cut.wav");
        let mut seed = 17u32;
        let samples: Vec<i16> = (0..48000 * 6)
            .map(|_| {
                seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                (seed >> 16) as i16
            })
            .collect();
        wav(&base, &samples);
        let offset = 73320;
        wav(&cut, &samples[offset..offset + 48000]);
        let mut data = document();
        data["mediaPipeline"] = json!("cpu-mp4-v1");
        data["timeline"]["durationFrames"] = json!(300);
        data["media"] = json!([{"id":"m","type":"audio","sourcePath":base,"durationFrames":180,"frameRateNum":30,"frameRateDen":1},
            {"id":"excerpt","type":"audio","sourcePath":cut,"durationFrames":30,"frameRateNum":30,"frameRateDen":1}]);
        data["tracks"] = json!([{"id":"t","type":"audio"},{"id":"fixed","locked":true}]);
        data["clips"] = json!([
            {"id":"c","mediaId":"m","trackId":"t","sourceStart":15,"sourceEnd":165,"durationFrames":150,"startFrame":7,"startOffsetSamples":101},
            {"id":"moved","mediaId":"excerpt","trackId":"t","sourceStart":0,"sourceEnd":30,"durationFrames":30,"startFrame":180},
            {"id":"pinned","mediaId":"excerpt","trackId":"t","locked":true,"sourceStart":0,"sourceEnd":30,"durationFrames":30,"startFrame":210},
            {"id":"fixed-track","mediaId":"excerpt","trackId":"fixed","sourceStart":0,"sourceEnd":30,"durationFrames":30,"startFrame":240}]);
        let path = dir.0.join("input");
        std::fs::write(&path, canonical(&data).unwrap()).unwrap();
        (dir, data, offset)
    }

    #[test]
    fn sound_alignment_multiple_cuts_include_subframe_and_trimmed_source() {
        let (dir, mut data, _) = sound_fixture();
        let base = std::fs::read(dir.0.join("base.wav")).unwrap();
        let samples: Vec<_> = base[44..]
            .chunks_exact(2)
            .map(|v| i16::from_le_bytes([v[0], v[1]]))
            .collect();
        let mut ids = Vec::new();
        let offsets = [0, 24719, 60011, 125052, 191976];
        for (i, offset) in offsets.iter().copied().enumerate() {
            let id = format!("cut-{i}");
            let path = dir.0.join(format!("{id}.wav"));
            let start = 24000 + offset - 1600;
            wav(&path, &samples[start..start + 49600]);
            data["media"]
                .as_array_mut()
                .unwrap()
                .push(json!({"id":id,"type":"audio","sourcePath":path,
                "durationFrames":31,"frameRateNum":30,"frameRateDen":1}));
            data["clips"]
                .as_array_mut()
                .unwrap()
                .push(json!({"id":id,"mediaId":id,"trackId":"t",
                "sourceStart":1,"sourceEnd":31,"durationFrames":30,"startFrame":0}));
            ids.push(id);
        }
        let args = json!({"referenceClipId":"c","clipIds":ids});
        let mut worker = crate::sound_alignment::Worker::new(
            crate::sound_alignment::Plan::new(&data, args.as_object().unwrap()).unwrap(),
        );
        let result = loop {
            if let Some(result) = worker.poll().unwrap() {
                break result;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        };
        let matches = result["matches"].as_array().unwrap();
        assert_eq!(matches.len(), offsets.len());
        for (m, offset) in matches.iter().zip(offsets) {
            let detected = m["offsetSamples"].as_u64().unwrap() as usize;
            eprintln!(
                "expected={offset} detected={detected} error={} samples",
                offset.abs_diff(detected)
            );
            assert!(offset.abs_diff(detected) <= 12);
        }
    }

    #[test]
    fn sound_alignment_cut_adapter_parity_and_atomic_undo() {
        let (dir, data, offset) = sound_fixture();
        let path = dir.0.join("input");
        for lane in 0..4 {
            let (owner, state) = setup();
            let mut s = state.lock().unwrap();
            let mut h = owner.hello();
            h.optional_capabilities = vec![
                "job.progress.v1".parse().unwrap(),
                "job.cancel.v1".parse().unwrap(),
            ];
            owner.sign(&mut h);
            let (mut a, _) = s.login(h).unwrap();
            s.command(&mut a, open(&path)).unwrap();
            let session = s.identity.session_id.clone();
            let command = |k: &str, args: Value, rev: u64| {
                json!({"type":"command.execute","protocolVersion":PROTOCOL_VERSION,
                "requestId":owner.hello().request_id,"commandId":owner.hello().request_id,"sessionId":session,
                "sessionGeneration":"2","clientId":owner.client_id,"source":"ui","baseRevision":Revision(rev),"kind":k,"args":args})
            };
            let send = |s: &mut State, a: &mut Active, v: Value| match lane {
                0 => s.command(a, v).unwrap(),
                1 => route(s, a, "/api/command/execute", v).unwrap(),
                2 => rpc(s, a, &v),
                _ => {
                    let p = plan(s, a, &v).unwrap();
                    apply(s, a, p).unwrap()
                }
            };
            let analyze = command(
                "analysis.sound_alignment",
                json!({"referenceClipId":"c","clipIds":["pinned","fixed-track","moved"]}),
                0,
            );
            if lane == 0 {
                let queued = s.dispatch(
                    &a,
                    &command("analysis.sound_alignment", analyze["args"].clone(), 0),
                );
                let stop = json!({"jobId":queued["jobId"]});
                assert_eq!(
                    s.dispatch(&a, &command("job.cancel", stop.clone(), 0))["affected"]["jobState"],
                    "CANCEL_REQUESTED"
                );
                s.tick(std::time::Instant::now() + std::time::Duration::from_millis(25));
                assert_eq!(s.jobs.list(&a.id, false, false)[0]["state"], "CANCELLED");
                assert_eq!(
                    s.dispatch(&a, &command("alignment.apply", stop, 0))["error"]["code"],
                    json!(CommandRejected)
                );
            }
            let ack = send(&mut s, &mut a, analyze.clone());
            assert!(ack["jobId"].is_string(), "{ack}");
            assert_eq!(s.dispatch(&a, &analyze)["jobId"], ack["jobId"]);
            let args = json!({"jobId":ack["jobId"]});
            assert_eq!(
                s.dispatch(&a, &command("alignment.apply", args.clone(), 0))["error"]["code"],
                json!(CommandRejected)
            );
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
            let job = loop {
                s.tick(std::time::Instant::now());
                let j = s.jobs.list(&a.id, false, false).pop().unwrap();
                if !matches!(j["state"].as_str(), Some("QUEUED" | "RUNNING")) {
                    break j;
                }
                assert!(std::time::Instant::now() < deadline);
                std::thread::sleep(std::time::Duration::from_millis(10));
            };
            assert_eq!(job["state"], "SUCCEEDED", "{job}");
            assert!(!job.to_string().contains("wav"));
            let matches = &job["resultRef"]["matches"];
            assert_eq!(matches.as_array().unwrap().len(), 1);
            assert_eq!(matches[0]["offsetSamples"], offset - 15 * 1600);
            eprintln!("lane {lane} {matches}");
            let edit = command("alignment.apply", args.clone(), 0);
            if lane == 0 {
                s.stream.history.set_limits(0, 0);
                assert_eq!(plan(&s, &a, &edit), Err(CommandRejected));
                assert_eq!(
                    s.dispatch(&a, &command("alignment.apply", args.clone(), 0))["error"]["code"],
                    json!(CommandRejected)
                );
                assert_eq!(s.stream.revision, 0);
                s.stream.history.set_limits(128, 64 * MIB);
            }
            let result = send(&mut s, &mut a, edit.clone());
            assert_eq!(result["newRevision"], "1", "{result}");
            assert!(result["undoUnitId"].is_string());
            assert_eq!(s.dispatch(&a, &edit)["replayed"], true);
            let doc = &s.stream.document.as_ref().unwrap().raw;
            assert_eq!(doc["tracks"].as_array().unwrap().len(), 3);
            assert_eq!(doc["clips"][1]["trackId"], doc["tracks"][2]["id"]);
            let moved = &doc["clips"][1];
            assert_eq!(
                clip_start_samples(
                    moved["startFrame"].as_u64().unwrap(),
                    moved["startOffsetSamples"].as_i64().unwrap()
                )
                .unwrap(),
                60621
            );
            assert_eq!(doc["clips"][2], data["clips"][2]);
            assert_eq!(doc["clips"][3], data["clips"][3]);
            for rev in [0, 1] {
                let stale = command("alignment.apply", args.clone(), rev);
                assert_eq!(plan(&s, &a, &stale), Err(RevisionConflict));
                assert_eq!(
                    s.dispatch(&a, &stale)["error"]["code"],
                    json!(RevisionConflict)
                );
            }
            assert_eq!(
                s.dispatch(&a, &command("history.undo", json!({}), 1))["newRevision"],
                "2"
            );
            let doc = &s.stream.document.as_ref().unwrap().raw;
            assert_eq!(doc["clips"], data["clips"]);
            assert_eq!(doc["tracks"], data["tracks"]);
        }
    }
    #[test]
    fn sound_alignment_mcp_bridge_owns_result_and_polls_status() {
        use crate::{
            client::{Access, Client},
            connection::{dispatch_cases::edit, tests::pair},
        };
        use std::time::{Duration, Instant};
        let (dir, _, _) = sound_fixture();
        let (owner, state) = setup();
        let login = |access: &Access| {
            let mut h = access.hello();
            h.resume_generation = None;
            h.optional_capabilities = vec![
                "job.progress.v1".parse().unwrap(),
                "job.cancel.v1".parse().unwrap(),
                "analysis.sound_alignment.v1".parse().unwrap(),
                "command.sound_alignment.v1".parse().unwrap(),
            ];
            access.sign(&mut h);
            access.handshake(pair(&state, false), h).unwrap()
        };
        let mut ui = login(&owner);
        ui.request(open(&dir.0.join("input"))).unwrap();
        let access = ui
            .grant(
                Access::fresh_id(),
                Role::McpBridge,
                &[Scope::ProjectRead, Scope::ProjectEdit, Scope::AnalysisRun],
                Duration::from_secs(30),
            )
            .unwrap();
        let mut peer = login(&access);
        let call = |client: &mut Client, args: Value| {
            let reply=client.request(json!({"type":"adapter.mcp","request":{"jsonrpc":"2.0","id":1,"method":"tools/call",
                "params":{"name":args["type"],"arguments":args}}})).unwrap();
            let bytes = canonical(&reply).unwrap();
            assert!(!access.contains_secret(&bytes));
            assert!(!reply.to_string().contains(".wav"));
            reply["result"]["result"]["structuredContent"].clone()
        };
        let mut command = edit(&peer, 0);
        command["source"] = json!("mcp");
        command["kind"] = json!("analysis.sound_alignment");
        command["args"] = json!({"referenceClipId":"c","clipIds":["moved"]});
        let ack = call(&mut peer, command.clone());
        assert!(ack["jobId"].is_string(), "{ack}");
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            let status = call(
                &mut peer,
                json!({"type":"command.status","requestId":access.hello().request_id,
                "commandId":command["commandId"],"sessionId":command["sessionId"],"sessionGeneration":command["sessionGeneration"]}),
            );
            if status["affected"]["jobState"] == "SUCCEEDED" {
                break;
            }
            assert!(
                status["affected"]["jobState"] == "QUEUED" && Instant::now() < deadline,
                "{status}"
            );
            std::thread::sleep(Duration::from_millis(25));
        }
        let mut apply = edit(&ui, 0);
        apply["kind"] = json!("alignment.apply");
        apply["args"] = json!({"jobId":ack["jobId"]});
        assert_eq!(
            ui.request_raw(apply.clone()).unwrap()["error"]["code"],
            json!(JobNotFound)
        );
        apply["source"] = json!("mcp");
        apply["clientId"] = json!(access.client_id);
        apply["commandId"] = json!(access.hello().request_id);
        assert_eq!(call(&mut peer, apply)["newRevision"], "1");
    }

    #[test]
    fn delegated_alignment_checks_public_support_and_direct_authority() {
        use crate::{
            client::Access,
            connection::{dispatch_cases::edit, tests::pair},
        };
        let (owner, state) = setup();
        let mut ui = owner.handshake(pair(&state, false), owner.hello()).unwrap();
        let dir = Fixture::new();
        let path = dir.0.join("input");
        std::fs::write(&path, canonical(&document()).unwrap()).unwrap();
        ui.request(open(&path)).unwrap();
        assert_eq!(ui.request(edit(&ui, 0)).unwrap()["changed"], true);
        let before = {
            let s = state.lock().unwrap();
            assert_eq!(s.stream.revision, 1);
            canonical(&s.stream.document.as_ref().unwrap().raw).unwrap()
        };
        for (role, source) in [(Role::AgentAi, "ai"), (Role::McpBridge, "mcp")] {
            let access = ui
                .grant(
                    Access::fresh_id(),
                    role,
                    &[Scope::ProjectRead, Scope::ProjectEdit, Scope::AnalysisRun],
                    std::time::Duration::from_secs(30),
                )
                .unwrap();
            let mut h = access.hello();
            h.resume_generation = None;
            h.optional_capabilities = vec![
                "job.progress.v1".parse().unwrap(),
                "job.cancel.v1".parse().unwrap(),
            ];
            access.sign(&mut h);
            let mut peer = access.handshake(pair(&state, false), h).unwrap();
            for kind in ["analysis.sound_alignment", "alignment.apply"] {
                for revision in [1, 0] {
                    let direct = if revision == 0 {
                        RevisionConflict
                    } else {
                        InvalidArgument
                    };
                    let mut v = edit(&peer, revision);
                    v["requestId"] = json!(access.hello().request_id);
                    v["commandId"] = json!(access.hello().request_id);
                    v["source"] = json!(source);
                    v["kind"] = json!(kind);
                    v["args"] = json!({});
                    // Both paths reach the same authenticated validation.
                    let reply = peer
                        .request(json!({"type":"adapter.mcp","request":{
                            "jsonrpc":"2.0","id":access.hello().request_id,"method":"tools/call",
                            "params":{"name":"command.execute","arguments":v}}}))
                        .unwrap();
                    assert_eq!(
                        reply["result"]["result"]["structuredContent"]["error"]["code"],
                        json!(direct),
                        "MCP {source} {kind} at {revision}"
                    );
                    assert!(!access.contains_secret(&canonical(&reply).unwrap()));
                    v["requestId"] = json!(access.hello().request_id);
                    v["commandId"] = json!(access.hello().request_id);
                    let result = peer.request_raw(v).unwrap();
                    assert_eq!(
                        result["error"]["code"],
                        json!(direct),
                        "direct {source} {kind} at {revision}"
                    );
                    assert!(!access.contains_secret(&canonical(&result).unwrap()));
                    let s = state.lock().unwrap();
                    assert_eq!(s.stream.revision, 1);
                    assert_eq!(
                        canonical(&s.stream.document.as_ref().unwrap().raw).unwrap(),
                        before
                    );
                }
            }
        }
    }

    #[test]
    fn independent_marker_and_sample_edits_match() {
        let mut baseline = None;
        for path_index in 0..4 {
            let (access, state) = setup();
            let mut s = state.lock().unwrap();
            let (mut a, _) = s.login(access.hello()).unwrap();
            let dir = Fixture::new();
            let path = dir.0.join("test");
            let mut data = document();
            data["clips"][0]["durationFrames"] = json!(4);
            std::fs::write(&path, canonical(&data).unwrap()).unwrap();
            s.command(&mut a, open(&path)).unwrap();
            let session = s.identity.session_id.clone();
            let cmd = |n: u64, kind: &str, args: Value| json!({"type":"command.execute","protocolVersion":PROTOCOL_VERSION,"requestId":access.hello().request_id,"commandId":access.hello().request_id,"sessionId":session,"sessionGeneration":"2","clientId":access.client_id,"source":"ui","baseRevision":Revision(n),"kind":kind,"args":args});
            let edits = [
                (
                    "marker.add",
                    json!({"markerId":"beat","frame":12,"label":"Kick"}),
                ),
                ("clip.move", sample_nudge_args("c", 0, 0, 480).unwrap()),
                ("marker.remove", json!({"markerId":"beat"})),
            ];
            let mut states = Vec::new();
            for (index, (kind, args)) in edits.into_iter().enumerate() {
                let v = cmd(index as u64, kind, args);
                let result = match path_index {
                    0 => s.command(&mut a, v.clone()).unwrap(),
                    1 => route(&mut s, &a, "/api/command/execute", v.clone()).unwrap(),
                    2 => rpc(&mut s, &a, &v),
                    _ => {
                        let p = plan(&s, &a, &v).unwrap();
                        assert_eq!(p, plan(&s, &a, &v).unwrap());
                        apply(&mut s, &a, p).unwrap()
                    }
                };
                assert_eq!(result["outcome"], "Committed", "{result}");
                assert_eq!(s.stream.revision, index as u64 + 1);
                let raw = &s.stream.document.as_ref().unwrap().raw;
                if index == 1 {
                    assert_eq!(raw["clips"][0]["startOffsetSamples"], 480);
                }
                states.push(canonical(raw).unwrap());
            }
            assert_eq!(baseline.get_or_insert(states.clone()), &states);
        }
    }

    #[test]
    fn equivalent_paths() {
        for first in 0..4 {
            let (access, state) = setup();
            let mut s = state.lock().unwrap();
            let (mut a, _) = s.login(access.hello()).unwrap();
            let dir = Fixture::new();
            let path = dir.0.join("test");
            let mut data = document();
            data["clips"][0]["durationFrames"] = json!(4);
            std::fs::write(&path, canonical(&data).unwrap()).unwrap();
            s.command(&mut a, open(&path)).unwrap();
            let session = s.identity.session_id.clone();
            let cmd = |n: u64, kind: &str, args: Value| json!({"type":"command.execute","protocolVersion":PROTOCOL_VERSION,"requestId":access.hello().request_id,"commandId":access.hello().request_id,"sessionId":session,"sessionGeneration":"2","clientId":access.client_id,"source":"ui","baseRevision":Revision(n),"kind":kind,"args":args});
            let edit = cmd(0, "track.mute", json!({"trackId":"t","muted":true}));
            let pending = cmd(
                1,
                "clip.trim_edge",
                json!({"clipId":"c","edge":"end","deltaFrames":"-2"}),
            );
            let mut bad = cmd(
                0,
                "command.batch",
                json!({"commands":[{"kind":"track.mute","args":{"trackId":"t","muted":true}},{"kind":"project.save","args":{"destinationRef":"invalid"}}]}),
            );
            assert!(plan(&s, &a, &bad).is_err());
            assert!(execute(&mut s, &a, &bad).unwrap()["error"].is_object());
            assert!(rpc(&mut s, &a, &bad)["error"].is_object());
            assert_eq!(s.stream.revision, 0);
            assert_eq!(s.stream.history.flags()["canUndo"], false);
            let mut outside = bad.clone();
            outside["commandId"] = json!(access.hello().request_id);
            outside["args"]["commands"][1] = json!({"kind":"auth.grant.create","args":{}});
            assert!(plan(&s, &a, &outside).is_err());
            assert!(execute(&mut s, &a, &outside).unwrap()["error"].is_object());
            assert_eq!(s.stream.revision, 0);
            bad = edit.clone();
            bad["source"] = json!("mcp");
            assert_eq!(
                rpc(&mut s, &a, &bad)["error"]["code"],
                json!(PermissionDenied)
            );
            assert!(matches!(plan(&s, &a, &bad), Err(PermissionDenied)));
            let stale = plan(
                &s,
                &a,
                &cmd(0, "track.solo", json!({"trackId":"t","solo":true})),
            )
            .unwrap();
            for (v, outcome) in [(edit, "Committed"), (pending, "ReviewPending")] {
                let p = plan(&s, &a, &v).unwrap();
                let mut tampered = p.clone();
                tampered["command"]["args"] = json!({});
                assert!(matches!(apply(&mut s, &a, tampered), Err(PermissionDenied)));
                let mut old = Value::Null;
                for i in 0..4 {
                    let result = match (first + i) % 4 {
                        0 => s.command(&mut a, v.clone()).unwrap(),
                        1 => route(&mut s, &a, "/api/command/execute", v.clone()).unwrap(),
                        2 => rpc(&mut s, &a, &v),
                        _ => apply(&mut s, &a, p.clone()).unwrap(),
                    };
                    assert_eq!(result["outcome"], outcome, "{result}");
                    assert_eq!(result["replayed"], i != 0);
                    if i == 0 {
                        if outcome == "Committed" {
                            assert!(result["undoUnitId"].is_string());
                            assert_eq!(result["newRevision"], "1")
                        }
                        old = result.clone()
                    }
                    for k in ["undoUnitId", "newRevision", "review", "changed"] {
                        assert_eq!(result[k], old[k])
                    }
                }
            }
            assert_eq!(
                apply(&mut s, &a, stale).unwrap()["error"]["code"],
                json!(RevisionConflict)
            );
            let mut rejected = cmd(1, "track.mute", json!({"trackId":"missing","muted":true}));
            for via in 0..3 {
                let result = match via {
                    0 => s.command(&mut a, rejected.clone()).unwrap(),
                    1 => execute(&mut s, &a, &rejected).unwrap(),
                    _ => rpc(&mut s, &a, &rejected),
                };
                assert_eq!(result["outcome"], "Rejected");
                assert_eq!(result["error"]["code"], json!(EntityNotFound));
            }
            assert_eq!(plan(&s, &a, &rejected).unwrap_err(), EntityNotFound);
            rejected["commandId"] = json!(access.hello().request_id);
            rejected["args"] = json!({"trackId":"t","muted":false});
            rejected["clientId"] = json!(crate::bootstrap::uuid());
            assert!(matches!(plan(&s, &a, &rejected), Err(PermissionDenied)));
            assert_eq!(s.stream.revision, 1);
            assert_eq!(s.stream.history.flags()["canUndo"], true);
        }
    }
}
