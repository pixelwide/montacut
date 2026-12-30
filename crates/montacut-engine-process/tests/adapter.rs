use montacut_engine_process::{
    self as engine, EngineProcess, Error, Options,
    client::{Access, Client},
    http_adapter::{Endpoint, OptIn},
    sync::{Mode, Replica},
};
use montacut_protocol::*;
use serde_json::{Value, json};
use std::{
    fs,
    io::{Read, Write},
    net::TcpStream,
    path::Path,
    time::Duration,
};
#[allow(dead_code)]
#[path = "support/cases.rs"]
mod cases;
#[allow(dead_code)]
#[path = "support/dispatch_cases.rs"]
mod dispatch_cases;
#[allow(dead_code)]
#[path = "support/frame_cases.rs"]
mod frame_cases;
use dispatch_cases::{beat, edit};
fn launch(dir: &cases::Fixture) -> (EngineProcess, Client) {
    let mut p = EngineProcess::start_with_state(
        Path::new(env!("CARGO_BIN_EXE_montacut-engine")),
        &dir.0,
        Options::default(),
    )
    .unwrap();
    let owner = p.owner();
    let mut hello = owner.hello();
    hello.resume_generation = None;
    hello.optional_capabilities = KNOWN_CAPABILITIES
        .iter()
        .map(|name| name.parse().unwrap())
        .collect();
    owner.sign(&mut hello);
    let mut c = owner.connect_with(hello).unwrap();
    assert_eq!(p.status().unwrap().auth.http_listeners, 0);
    assert!(c.http_ticket().is_err());
    assert_eq!(c.hello.capabilities.len(), 12);
    for name in ["render.mp4.v1"] {
        assert!(!c.hello.capabilities.contains(&name.parse().unwrap()));
    }
    let save: Capability = "project.save.v1".parse().unwrap();
    assert!(c.hello.capabilities.contains(&save));
    assert!(
        c.hello
            .disabled_capabilities
            .iter()
            .all(|disabled| disabled.capability != save)
    );
    let path = dir.0.join("sample");
    let mut doc = cases::document();
    doc["clips"][0]["durationFrames"] = json!(4);
    doc["media"][0]["generation"] = json!(7);
    fs::write(&path, canonical(&doc).unwrap()).unwrap();
    c.request(cases::open(&path)).unwrap();
    (p, c)
}
fn start(c: &mut Client) -> Endpoint {
    c.enable_http(OptIn::new("127.0.0.1:0".parse().unwrap()).unwrap())
        .unwrap()
}
fn request(e: &Endpoint, method: &str, path: &str, v: &Value) -> String {
    let body = if method == "GET" {
        String::new()
    } else {
        v.to_string()
    };
    format!(
        "{method} {path} HTTP/1.1\r\nHost: {}\r\nAuthorization: Bearer {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
        e.address,
        e.bearer(),
        body.len()
    )
}
fn send(e: &Endpoint, msg: &str) -> (u16, Vec<u8>) {
    let mut socket = TcpStream::connect_timeout(&e.address, Duration::from_secs(2)).unwrap();
    socket
        .set_read_timeout(Some(Duration::from_secs(7)))
        .unwrap();
    socket.write_all(msg.as_bytes()).unwrap();
    let mut data = vec![];
    socket.read_to_end(&mut data).unwrap();
    assert!(!data.windows(43).any(|w| w == e.bearer().as_bytes()));
    let split = data.windows(4).position(|b| b == b"\r\n\r\n").unwrap();
    let head = std::str::from_utf8(&data[..split]).unwrap();
    assert!(!head.to_ascii_lowercase().contains("access-control-allow"));
    assert!(!head.contains("Location:"));
    (head[9..12].parse().unwrap(), data[split + 4..].to_vec())
}
fn http(e: &Endpoint, path: &str, v: &Value) -> Value {
    let (status, data) = send(
        e,
        &request(
            e,
            if path == "/api/bootstrap" {
                "GET"
            } else {
                "POST"
            },
            path,
            v,
        ),
    );
    assert!(matches!(status, 200 | 403));
    decode(&data).unwrap()
}
fn mcp(c: &mut Client, req: Value) -> Value {
    c.request(json!({"type":"adapter.mcp","request":req}))
        .unwrap()["result"]
        .clone()
}
fn call(c: &mut Client, v: &Value) -> Value {
    mcp(c,json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"command.execute","arguments":v}}))["result"]["structuredContent"].clone()
}
fn run(c: &mut Client, e: &Endpoint, via: usize, v: &Value, p: &Value) -> Value {
    match via {
        0 => c.request_raw(v.clone()).unwrap(),
        1 => http(e, "/api/command/execute", v),
        2 => call(c, v),
        _ => http(e, "/api/recipe/apply", p),
    }
}
#[test]
fn security_and_lifetime() {
    let dir = cases::Fixture::new();
    let (mut p, mut c) = launch(&dir);
    let path = dir.0.join("sample");
    let fingerprint = || {
        (
            sha256(&fs::read(&path).unwrap()),
            fs::metadata(&path).unwrap().modified().unwrap(),
        )
    };
    let before = fingerprint();
    let e = start(&mut c);
    assert_eq!(p.status().unwrap().auth.http_listeners, 1);
    assert_eq!(e.address.ip(), std::net::Ipv4Addr::LOCALHOST);
    assert_ne!(e.address.port(), 0);
    let preview = json!(frame_cases::request_for(&c, 8, 8));
    let (code, png) = send(&e, &request(&e, "POST", "/api/preview/frame.png", &preview));
    assert_eq!(code, 200);
    assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"));
    let cmd = edit(&c, 0);
    let msg = request(&e, "POST", "/api/command/execute", &cmd);
    let token = e.bearer();
    let mut matrix = vec![
        (msg.replace("127.0.0.1", "localhost"), 403),
        (msg.replace(&e.address.to_string(), "127.0.0.1"), 403),
        (msg.replace("Host:", "Host: x\r\nhOst:"), 400),
        (msg.replace("Host:", "Origin: null\r\nHost:"), 403),
        (msg.replace("Authorization:", "Cookie:"), 403),
        (msg.replace("Authorization:", "X:"), 401),
        (msg.replace(&token, &"A".repeat(43)), 401),
        (msg.replace("execute", "execute?token=x"), 400),
        (msg.replacen("POST", "OPTIONS", 1), 403),
        (msg.replacen("POST", "GET", 1), 405),
        (msg.replace("application/json", "text/plain"), 415),
        (
            msg.replace("Host:", &format!("X: {}\r\nHost:", "a".repeat(66000))),
            431,
        ),
        (
            msg.replace("Content-Length: ", "Content-Length: 1048577"),
            413,
        ),
        (msg.replace("/api/", "/api/%2f"), 400),
        (msg.replace("/api/", "/api/%2e"), 400),
        (msg.replace("/api/", "/api/../"), 400),
        (msg.replace("/api/", "/api//"), 400),
        (msg.replace("/api/", "https://example.invalid/api/"), 400),
        (
            msg.replace("/api/command/execute", "/api/unregistered"),
            404,
        ),
    ];
    let segment = String::from_utf8(vec![119, 101, 100, 100, 105, 110, 103]).unwrap();
    matrix.push((
        request(&e, "POST", &format!("/api/{segment}/action"), &cmd),
        404,
    ));
    for (method, path) in engine::public_boundary::ROUTES {
        matrix.push((
            request(&e, method, path, &cmd).replace("Authorization:", "X:"),
            401,
        ))
    }
    let baseline = http(&e, "/api/bootstrap", &Value::Null);
    assert_eq!(baseline["revision"], "0");
    assert!(!baseline.to_string().contains("hidden-value"));
    for (index, (msg, expected)) in matrix.into_iter().enumerate() {
        eprintln!(
            "security case {index} expected={expected} request_bytes={}",
            msg.len()
        );
        let (status, bytes) = send(&e, &msg);
        assert_eq!(status, expected);
        let err: Value = decode(&bytes).unwrap();
        assert!(err["error"]["code"].is_string());
        assert!(!err.to_string().contains("session"));
        assert_eq!(http(&e, "/api/bootstrap", &Value::Null), baseline);
    }
    beat(&mut c, 0, 0);
    assert_eq!(fingerprint(), before);
    let next = c.renew().unwrap();
    c.confirm(next).unwrap();
    for _ in 0..50 {
        if p.status().unwrap().auth.http_listeners == 0 {
            break;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    assert!(TcpStream::connect_timeout(&e.address, Duration::from_secs(1)).is_err());
    let next = start(&mut c);
    assert_eq!(
        send(
            &next,
            &request(&next, "GET", "/api/bootstrap", &Value::Null)
                .replace(&next.bearer(), &e.bearer())
        )
        .0,
        401
    );
    p.shutdown().unwrap();
    assert!(TcpStream::connect(next.address).is_err());
    assert!(p.stderr().unwrap().is_empty());
    assert_eq!(fingerprint(), before);
}
#[test]
fn four_transports() {
    for first in 0..4 {
        let dir = cases::Fixture::new();
        let (mut p, mut c) = launch(&dir);
        let e = start(&mut c);
        let cmd = edit(&c, 0);
        let mut stale = edit(&c, 0);
        stale["args"]["muted"] = json!(false);
        let stale_plan = http(&e, "/api/recipe/plan", &stale);
        let mut review = edit(&c, 1);
        review["kind"] = json!("clip.trim_edge");
        review["args"] = json!({"clipId":"c","edge":"end","deltaFrames":"-2"});
        for (msg, outcome) in [(cmd, "Committed"), (review, "ReviewPending")] {
            let plan = http(&e, "/api/recipe/plan", &msg);
            assert_eq!(plan["projectId"], "p");
            let mut initial = Value::Null;
            for n in 0..4 {
                let result = run(&mut c, &e, (first + n) % 4, &msg, &plan);
                assert_eq!(result["outcome"], outcome);
                assert_eq!(result["replayed"], n != 0);
                if n == 0 {
                    initial = result.clone();
                    if outcome == "Committed" {
                        assert!(result["undoUnitId"].is_string());
                        assert_eq!(result["newRevision"], "1")
                    }
                }
                for k in ["newRevision", "undoUnitId", "review", "changed"] {
                    assert_eq!(result[k], initial[k])
                }
            }
            let query = json!({"type":"command.status","requestId":dispatch_cases::id(),"commandId":msg["commandId"],"sessionId":msg["sessionId"],"sessionGeneration":msg["sessionGeneration"]});
            assert_eq!(http(&e, "/api/command/status", &query)["outcome"], outcome);
            let mut collision = edit(&c, 1);
            collision["commandId"] = msg["commandId"].clone();
            collision["args"]["muted"] = json!(false);
            let plan = http(&e, "/api/recipe/plan", &collision);
            for via in 0..4 {
                assert_eq!(
                    run(&mut c, &e, via, &collision, &plan)["error"]["code"],
                    json!(ErrorCode::CommandIdReused)
                )
            }
        }
        let mut batch = edit(&c, 1);
        batch["kind"] = json!("command.batch");
        batch["args"] = json!({"commands":[{"kind":"track.mute","args":{"trackId":"t","muted":false}},{"kind":"project.save","args":{"destinationRef":"invalid"}}]});
        assert!(http(&e, "/api/recipe/plan", &batch)["error"].is_object());
        for via in 0..3 {
            assert!(run(&mut c, &e, via, &batch, &Value::Null)["error"].is_object())
        }
        beat(&mut c, 1, 1);
        for via in 0..4 {
            assert_eq!(
                run(&mut c, &e, via, &stale, &stale_plan)["error"]["code"],
                json!(ErrorCode::RevisionConflict)
            )
        }
        assert_eq!(
            http(&e, "/api/recipe/plan", &stale)["error"]["code"],
            json!(ErrorCode::RevisionConflict)
        );
        beat(&mut c, 1, 1);
        p.shutdown().unwrap();
    }
}
#[test]
fn grants_and_rpc() {
    let dir = cases::Fixture::new();
    let (mut p, mut c) = launch(&dir);
    let e = start(&mut c);
    let list = json!({"jsonrpc":"2.0","id":1,"method":"tools/list"});
    assert_eq!(
        mcp(&mut c, list.clone())["result"]["tools"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    let user = Access::fresh_id();
    let mut observer = c
        .grant(
            user.clone(),
            Role::Observer,
            &[Scope::ProjectRead],
            Duration::from_secs(30),
        )
        .unwrap()
        .connect()
        .unwrap();
    let read = observer.http_ticket().unwrap();
    assert_eq!(
        mcp(&mut observer, list)["result"]["tools"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    let mut cmd = edit(&observer, 0);
    for via in 0..3 {
        assert_eq!(
            run(&mut observer, &read, via, &cmd, &Value::Null)["error"]["code"],
            json!(ErrorCode::PermissionDenied)
        )
    }
    cmd["clientId"] = json!(c.access().client_id);
    for via in 0..3 {
        assert_eq!(
            run(&mut observer, &read, via, &cmd, &Value::Null)["error"]["code"],
            json!(ErrorCode::PermissionDenied)
        )
    }
    assert_eq!(
        http(&read, "/api/recipe/plan", &cmd)["error"]["code"],
        json!(ErrorCode::PermissionDenied)
    );
    assert!(http(&read, "/api/bootstrap", &Value::Null)["rows"].is_array());
    for op in [
        "auth.grant.create",
        "project.save",
        "project.open",
        "auth.renew",
    ] {
        assert!(http(&e, "/api/command/execute", &json!({"type":op}))["error"].is_object());
    }
    for req in [
        json!([]),
        json!({}),
        json!({"jsonrpc":"2.0","id":1,"method":"unknown"}),
        json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"none","arguments":{}}}),
    ] {
        assert!(mcp(&mut c, req)["error"].is_object())
    }
    let odd = String::from_utf8(vec![119, 101, 100, 100, 105, 110, 103]).unwrap();
    assert_eq!(
        mcp(
            &mut c,
            json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":format!("montacut.{odd}"),"arguments":{}}})
        )["error"]["code"],
        -32602
    );
    let mut queued = TcpStream::connect(read.address).unwrap();
    let bytes = request(&read, "POST", "/api/command/execute", &cmd);
    queued
        .write_all(&bytes.as_bytes()[..bytes.len() - 1])
        .unwrap();
    c.revoke(&user).unwrap();
    queued
        .write_all(&bytes.as_bytes()[bytes.len() - 1..])
        .unwrap();
    queued
        .set_read_timeout(Some(Duration::from_secs(4)))
        .unwrap();
    let mut failure = vec![];
    queued.read_to_end(&mut failure).unwrap();
    assert!(failure.starts_with(b"HTTP/1.1 401 "));
    assert_eq!(
        send(
            &read,
            &request(&read, "GET", "/api/bootstrap", &Value::Null)
        )
        .0,
        401
    );
    beat(&mut c, 0, 0);
    p.shutdown().unwrap();
}

#[test]
fn conversion_control_only() {
    let dir = cases::Fixture::new();
    let (mut engine, mut client) = launch(&dir);
    let endpoint = start(&mut client);
    let mut old = cases::document();
    old["schemaVersion"] = json!("0.2.0");
    old["syntheticFixture"] = json!(true);
    let source = dir.0.join("old");
    let dest = dir.0.join("new");
    let bytes = canonical(&old).unwrap();
    fs::write(&source, &bytes).unwrap();
    for op in [
        "project.open",
        "project.save",
        "project.inspect",
        "conversion.consent",
        "conversion.apply",
    ] {
        let raw = json!({"type":op,"requestId":dispatch_cases::id(),"sourceRef":source,"destinationRef":dest,"role":"owner.ui"});
        for path in [
            "/api/command/execute",
            "/api/recipe/plan",
            "/api/recipe/apply",
        ] {
            let (status, data) = send(&endpoint, &request(&endpoint, "POST", path, &raw));
            assert!(
                matches!(status, 400 | 403 | 404 | 405)
                    || decode::<Value>(&data).unwrap()["error"].is_object()
            );
            assert!(!String::from_utf8_lossy(&data).contains(dir.0.to_str().unwrap()));
        }
        let mut batch = edit(&client, 0);
        batch["kind"] = json!("command.batch");
        batch["args"] = json!({"commands":[{"kind":op,"args":{"path":source}}]});
        assert!(http(&endpoint, "/api/command/execute", &batch)["error"].is_object());
        assert!(http(&endpoint, "/api/recipe/plan", &batch)["error"].is_object());
        assert!(call(&mut client, &batch)["error"].is_object());
        assert!(!dest.exists());
        assert_eq!(fs::read(&source).unwrap(), bytes);
    }
    engine.shutdown().unwrap();
}
