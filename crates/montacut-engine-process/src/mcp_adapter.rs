use crate::{
    auth::{Active, State},
    public_boundary::TOOLS,
    recipe_adapter,
};
use montacut_protocol::*;
use serde_json::{Value, json};

pub(crate) fn call(s: &mut State, a: &Active, v: &Value) -> Value {
    let id = &v["id"];
    if !s.current(a) {
        return json!({"jsonrpc":"2.0","id":null,"error":{"code":-32001,"message":"Authentication required"}});
    }
    let error = |code: i32, message: &str| json!({"jsonrpc":"2.0","id":if id.is_string()||id.is_i64(){id.clone()}else{Value::Null},"error":{"code":code,"message":message}});
    if v["jsonrpc"] != "2.0"
        || !(id.is_string() || id.is_i64())
        || !v["method"].is_string()
        || v.as_object().is_none_or(|m| {
            m.keys()
                .any(|k| !matches!(k.as_str(), "jsonrpc" | "id" | "method" | "params"))
        })
    {
        return error(-32600, "Invalid Request");
    }
    let allowed = |scope| {
        s.authority(a).1.contains(&scope)
            && (scope != Scope::ProjectEdit || !s.stats.changes_blocked || s.authority(a).2)
    };
    let params = &v["params"];
    if v.get("params").is_some_and(|p| !p.is_object()) {
        return error(-32602, "Invalid params");
    }
    let result = match v["method"].as_str().unwrap() {
        "tools/list" if v.get("params").is_none() || params == &json!({}) => {
            let can_submit_job = a.jobs_enabled
                && [
                    Scope::AnalysisRun,
                    Scope::RenderStart,
                    Scope::JobCancelOwn,
                    Scope::JobCancelAny,
                ]
                .into_iter()
                .any(allowed);
            let tools = TOOLS.iter().filter(|(name,scope)| allowed(*scope) || (*name == "command.execute" && can_submit_job))
                .map(|(name,_)| json!({"name":name,"inputSchema":{"type":"object","required":["type"]}}))
                .collect::<Vec<_>>();
            json!({"tools":tools})
        }
        "tools/list" => return error(-32602, "Invalid params"),
        "tools/call" => {
            let Some(name) = params["name"].as_str() else {
                return error(-32602, "Invalid params");
            };
            let Some((_, scope)) = TOOLS.iter().find(|t| t.0 == name) else {
                return error(-32602, "Unknown tool");
            };
            let args = &params["arguments"];
            if params.as_object().is_none_or(|p| p.len() != 2) || args["type"] != name {
                return error(-32602, "Invalid params");
            }
            let reply = if name == "command.execute" {
                recipe_adapter::execute(s, a, args)
            } else if allowed(*scope) {
                Ok(s.status(a, args))
            } else {
                Err(ErrorCode::PermissionDenied)
            };
            let value = reply.unwrap_or_else(|code| json!({"error":{"code":code}}));
            json!({"structuredContent":value,"isError":value["error"].is_object(),"content":[{"type":"text","text":value.to_string()}]})
        }
        _ => return error(-32601, "Method not found"),
    };
    json!({"jsonrpc":"2.0","id":id,"result":result})
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        client::Access,
        connection::tests::{pair, setup},
    };
    use std::time::Duration;

    #[test]
    fn negotiated_render_and_cancel_enforce_principal_and_scope() {
        use crate::{
            connection::{cases::Fixture, job_cases},
            job_registry::Registry,
        };
        let (owner, state) = setup();
        let dir = Fixture::new();
        state.lock().unwrap().jobs = Registry::recover(&dir.0);
        let login = |access: &Access| {
            let mut h = access.hello();
            h.optional_capabilities = vec![
                "job.progress.v1".parse().unwrap(),
                "job.cancel.v1".parse().unwrap(),
            ];
            h.resume_generation = None;
            access.sign(&mut h);
            access.handshake(pair(&state, false), h).unwrap()
        };
        let mut c = login(&owner);
        job_cases::open(&mut c, &dir, 12);
        let rpc = |client: &mut crate::client::Client, args: Value| {
            let result = client.request(json!({"type":"adapter.mcp","request":{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"command.execute","arguments":args}}})).unwrap();
            result["result"]["result"]["structuredContent"].clone()
        };
        for (role, source) in [(Role::McpBridge, "mcp"), (Role::AgentAi, "ai")] {
            let access = c
                .grant(
                    Access::fresh_id(),
                    role,
                    &[Scope::ProjectRead, Scope::RenderStart, Scope::JobCancelOwn],
                    Duration::from_secs(30),
                )
                .unwrap();
            let mut peer = login(&access);
            let target = dir.0.join(format!("{source}.mp4"));
            let mut cmd = job_cases::start(&peer, &target);
            assert_eq!(
                rpc(&mut peer, cmd.clone())["error"]["code"],
                json!(ErrorCode::PermissionDenied)
            );
            cmd["source"] = json!(source);
            let job = rpc(&mut peer, cmd)["jobId"].clone();
            assert!(job.is_string());
            let mut stop = job_cases::cancel(&peer, &job);
            stop["source"] = json!(source);
            assert_eq!(
                rpc(&mut peer, stop)["affected"]["jobState"],
                "CANCEL_REQUESTED"
            );
            job_cases::wait(&mut c, &job, "CANCELLED");
            assert!(!target.exists());
            let mut retry = job_cases::start(&peer, &target);
            retry["source"] = json!(source);
            let job = rpc(&mut peer, retry.clone())["jobId"].clone();
            let summary = job_cases::wait(&mut c, &job, "SUCCEEDED");
            assert_eq!(
                summary["resultRef"]["digest"],
                sha256(&std::fs::read(&target).unwrap())
            );
            let status = json!({"type":"command.status","requestId":crate::connection::dispatch_cases::id(),
                "commandId":retry["commandId"],"sessionId":retry["sessionId"],"sessionGeneration":retry["sessionGeneration"]});
            let result = peer.request(json!({"type":"adapter.mcp","request":{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"command.status","arguments":status}}})).unwrap();
            assert_eq!(
                result["result"]["result"]["structuredContent"]["affected"]["jobState"],
                "SUCCEEDED"
            );
        }
    }

    #[test]
    fn authenticated_bridge_and_scope_filter() {
        let (owner, state) = setup();
        let mut c = owner.handshake(pair(&state, false), owner.hello()).unwrap();
        let observer = c
            .grant(
                Access::fresh_id(),
                Role::Observer,
                &[Scope::ProjectRead],
                Duration::from_secs(30),
            )
            .unwrap();
        let mut reader = observer
            .handshake(pair(&state, false), observer.hello())
            .unwrap();
        let list =
            json!({"type":"adapter.mcp","request":{"jsonrpc":"2.0","id":1,"method":"tools/list"}});
        let result = reader.request(list.clone()).unwrap();
        assert_eq!(
            result["result"]["result"]["tools"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            result["result"]["result"]["tools"][0]["name"],
            "command.status"
        );
        assert_eq!(
            c.request(list).unwrap()["result"]["result"]["tools"]
                .as_array()
                .unwrap()
                .len(),
            2
        );
        assert!(
            reader
                .enable_http(
                    crate::http_adapter::OptIn::new("127.0.0.1:0".parse().unwrap()).unwrap()
                )
                .is_err()
        );
        let cmd = crate::connection::dispatch_cases::edit(&reader, 0);
        let rpc = json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"command.execute","arguments":cmd}});
        let blocked = reader
            .request(json!({"type":"adapter.mcp","request":rpc}))
            .unwrap();
        assert_eq!(
            blocked["result"]["result"]["structuredContent"]["error"]["code"],
            json!(ErrorCode::PermissionDenied)
        );
        c.revoke(&observer.client_id).unwrap();
        assert!(
            reader
                .request(json!({"type":"adapter.mcp","request":rpc}))
                .is_err()
        );
    }
}
