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
    if c.kind != "render.start"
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
    let affected = if c.kind == "render.start" {
        if !a.jobs_enabled {
            return Err(CapabilityUnavailable);
        }
        s.jobs.plan_render(&c, doc)?
    } else {
        let mut candidate = doc.raw.clone();
        let edit = crate::manual::simulate(&mut candidate, &c).map_err(|e| e.0)?;
        crate::manual::restore_defaults(&doc.raw, &mut candidate);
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
    #[test]
    fn unavailable_sound_alignment_precedes_revision_checks_on_owner_paths() {
        let (owner, state) = setup();
        let mut s = state.lock().unwrap();
        let (mut a, _) = s.login(owner.hello()).unwrap();
        let dir = Fixture::new();
        let path = dir.0.join("input");
        std::fs::write(&path, canonical(&document()).unwrap()).unwrap();
        s.command(&mut a, open(&path)).unwrap();
        let session = s.identity.session_id.clone();
        let command = |kind: &str, args: Value, revision: u64| {
            json!({"type":"command.execute","protocolVersion":PROTOCOL_VERSION,
                "requestId":owner.hello().request_id,"commandId":owner.hello().request_id,
                "sessionId":session,"sessionGeneration":"2","clientId":owner.client_id,
                "source":"ui","baseRevision":Revision(revision),"kind":kind,"args":args})
        };
        let edit = command("track.mute", json!({"trackId":"t","muted":true}), 0);
        // Model a previously issued plan. The current planner excludes alignment.
        let mut stale = plan(&s, &a, &edit).unwrap();
        stale.as_object_mut().unwrap().remove("binding");
        stale["command"] = command("alignment.apply", json!({}), 0);
        stale["binding"] = json!(s.recipe_key.mac("recipe", (&a.connection, &stale)));
        assert_eq!(s.command(&mut a, edit).unwrap()["changed"], true);
        let before = canonical(&s.stream.document.as_ref().unwrap().raw).unwrap();
        assert_eq!(s.stream.revision, 1);
        assert_eq!(
            route(&mut s, &a, "/api/recipe/apply", stale),
            Err(CapabilityUnavailable)
        );
        assert_eq!(s.stream.revision, 1);
        assert_eq!(
            canonical(&s.stream.document.as_ref().unwrap().raw).unwrap(),
            before
        );
        for kind in ["analysis.sound_alignment", "alignment.apply"] {
            for revision in [1, 0] {
                let v = command(kind, json!({}), revision);
                assert_eq!(plan(&s, &a, &v), Err(CapabilityUnavailable));
                assert_eq!(
                    route(&mut s, &a, "/api/command/execute", v.clone()),
                    Err(CapabilityUnavailable)
                );
                assert_eq!(
                    rpc(&mut s, &a, &v)["error"]["code"],
                    json!(CapabilityUnavailable)
                );
                let result = s.command(&mut a, v.clone()).unwrap();
                assert_eq!(
                    result["error"]["code"],
                    json!(CapabilityUnavailable),
                    "{kind} at {revision}"
                );
                assert_eq!(s.command(&mut a, v).unwrap()["replayed"], true);
                assert_eq!(s.stream.revision, 1);
                assert_eq!(
                    canonical(&s.stream.document.as_ref().unwrap().raw).unwrap(),
                    before
                );
            }
        }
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
            access.sign(&mut h);
            let mut peer = access.handshake(pair(&state, false), h).unwrap();
            for kind in ["analysis.sound_alignment", "alignment.apply"] {
                // Direct commands check role permissions before availability.
                let direct = match (role, kind) {
                    (Role::McpBridge, "analysis.sound_alignment") => PermissionDenied,
                    _ => CapabilityUnavailable,
                };
                for revision in [1, 0] {
                    let mut v = edit(&peer, revision);
                    v["requestId"] = json!(access.hello().request_id);
                    v["commandId"] = json!(access.hello().request_id);
                    v["source"] = json!(source);
                    v["kind"] = json!(kind);
                    v["args"] = json!({});
                    // Public MCP filters unsupported kinds before dispatch.
                    let reply = peer
                        .request(json!({"type":"adapter.mcp","request":{
                            "jsonrpc":"2.0","id":access.hello().request_id,"method":"tools/call",
                            "params":{"name":"command.execute","arguments":v}}}))
                        .unwrap();
                    assert_eq!(
                        reply["result"]["result"]["structuredContent"]["error"]["code"],
                        json!(CapabilityUnavailable),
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
