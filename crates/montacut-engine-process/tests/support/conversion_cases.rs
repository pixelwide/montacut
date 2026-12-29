use super::{Access, Client, Error, Replica, cases::*};
use montacut_protocol::*;
use serde_json::{Value, json};
use std::{fs, time::Duration};

pub fn old() -> Value {
    let mut v = document();
    v["schemaVersion"] = json!("0.2.0");
    v["syntheticFixture"] = json!(true);
    v
}
pub fn inspect(dir: &Fixture) -> Value {
    let mut v = request("project.inspect");
    v["sourceRef"] = json!(dir.0.join("old"));
    v
}
pub fn consent(dir: &Fixture, p: &Value) -> Value {
    json!({"type":"conversion.consent","requestId":request("x")["requestId"],"conversionId":p["conversionId"],"sourceDigest":p["sourceDigest"],"destinationRef":dir.0.join("new")})
}
pub fn apply(v: &Value, c: &Value) -> Value {
    let mut a = v.clone();
    a["type"] = json!("conversion.apply");
    a["commandId"] = json!(super::dispatch_cases::id());
    a["consentId"] = c["consentId"].clone();
    a
}
pub fn exercise(mut c: Client, connect: impl Fn(&Access) -> Client) {
    let dir = Fixture::new();
    let path = dir.0.join("old");
    let dst = dir.0.join("new");
    let bytes = canonical(&old()).unwrap();
    fs::write(&path, &bytes).unwrap();
    let before = fs::metadata(&path).unwrap().modified().unwrap();
    let unchanged = || {
        assert_eq!(sha256(&fs::read(&path).unwrap()), sha256(&bytes));
        assert_eq!(fs::metadata(&path).unwrap().modified().unwrap(), before);
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 1);
    };
    assert_eq!(
        c.request(open(&path)).err(),
        Some(Error::Remote(ErrorCode::SchemaConversionRequired))
    );
    let p = c.request(inspect(&dir)).unwrap();
    assert_eq!(p["code"], "SCHEMA_CONVERSION_REQUIRED");
    assert!(!p.to_string().contains(dir.0.to_str().unwrap()));
    let v = consent(&dir, &p);
    let mut other = connect(
        &c.grant(
            Access::fresh_id(),
            Role::Observer,
            &[Scope::ProjectRead],
            Duration::from_secs(60),
        )
        .unwrap(),
    );
    for mut op in [
        v.clone(),
        apply(&v, &json!({"consentId":Access::fresh_id()})),
        open(&path),
        request("project.save"),
    ] {
        for k in ["clientKind", "source", "role"] {
            op[k] = json!("owner.ui")
        }
        assert_eq!(
            other.request(op.clone()).err(),
            Some(Error::Remote(ErrorCode::PermissionDenied))
        );
    }
    for op in [
        v.clone(),
        apply(&v, &json!({"consentId":Access::fresh_id()})),
        open(&path),
        request("project.save"),
    ] {
        let rpc = json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":op["type"],"arguments":op}});
        let r = c
            .request(json!({"type":"adapter.mcp","request":rpc}))
            .unwrap();
        assert!(r["result"]["error"].is_object());
        assert!(
            c.request(json!({"type":"recipe.plan","command":op}))
                .is_err()
        );
        let mut cmd = super::dispatch_cases::edit(&c, 0);
        cmd["kind"] = json!("command.batch");
        cmd["args"] = json!({"commands":[{"kind":op["type"],"args":op}]});
        assert!(c.request(cmd).unwrap()["error"].is_object());
    }
    let mut forged = v.clone();
    forged["role"] = json!("owner.ui");
    assert_eq!(
        c.request(forged).err(),
        Some(Error::Remote(ErrorCode::InvalidArgument))
    );
    let mut decline = request("conversion.decline");
    decline["conversionId"] = p["conversionId"].clone();
    c.request(decline).unwrap();
    std::thread::sleep(Duration::from_millis(35));
    assert_eq!(
        c.request(v).err(),
        Some(Error::Remote(ErrorCode::ConsentInvalidated))
    );
    unchanged();
    let mut helpers = Vec::new();
    for role in [Role::ToolEditor, Role::AgentAi, Role::McpBridge] {
        let a = c
            .grant(
                Access::fresh_id(),
                role,
                &[Scope::ProjectRead, Scope::ProjectEdit],
                Duration::from_secs(60),
            )
            .unwrap();
        helpers.push(connect(&a));
    }
    for race in 0..3 {
        let p = c.request(inspect(&dir)).unwrap();
        let v = consent(&dir, &p);
        for helper in &mut helpers {
            assert_eq!(
                helper.request(v.clone()).err(),
                Some(Error::Remote(ErrorCode::PermissionDenied))
            );
        }
        let yes = c.request(v.clone()).unwrap();
        let cmd = apply(&v, &yes);
        assert_eq!(
            other.request(cmd.clone()).err(),
            Some(Error::Remote(ErrorCode::PermissionDenied))
        );
        for helper in &mut helpers {
            assert_eq!(
                helper.request(cmd.clone()).err(),
                Some(Error::Remote(ErrorCode::PermissionDenied))
            );
        }
        if race == 0 {
            fs::rename(&path, dir.0.join("held")).unwrap();
            fs::write(&path, &bytes).unwrap();
            assert_eq!(
                c.request(cmd).err(),
                Some(Error::Remote(ErrorCode::ConsentInvalidated))
            );
            fs::remove_file(&path).unwrap();
            fs::rename(dir.0.join("held"), &path).unwrap();
        } else if race == 1 {
            fs::write(&dst, b"occupied").unwrap();
            assert_eq!(
                c.request(cmd).err(),
                Some(Error::Remote(ErrorCode::DestinationExists))
            );
            assert_eq!(fs::read(&dst).unwrap(), b"occupied");
            fs::remove_file(&dst).unwrap();
        } else {
            let result = c.request(cmd.clone()).unwrap();
            assert_eq!(result["replayed"], false);
            assert!(!result.to_string().contains(dir.0.to_str().unwrap()));
            assert_eq!(c.request(cmd.clone()).unwrap()["replayed"], true);
            let mut once = cmd.clone();
            once["commandId"] = json!(super::dispatch_cases::id());
            assert_eq!(
                c.request(once).err(),
                Some(Error::Remote(ErrorCode::ConsentInvalidated))
            );
            let mut changed = cmd.clone();
            changed["destinationRef"] = json!(dir.0.join("another"));
            assert_eq!(
                c.request(changed).err(),
                Some(Error::Remote(ErrorCode::CommandIdReused))
            );
            let copy: Value = decode(&fs::read(&dst).unwrap()).unwrap();
            let mut expected = old();
            expected["schemaVersion"] = json!("0.2.1");
            expected["sourceProjectId"] = json!("p");
            expected["projectId"] = result["projectId"].clone();
            assert_ne!(expected["projectId"], "p");
            assert_eq!(copy, expected);
            assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 2);
            assert_eq!(fs::read(&path).unwrap(), bytes);
            assert_eq!(fs::metadata(&path).unwrap().modified().unwrap(), before);
            assert_eq!(
                c.request(open(&path)).err(),
                Some(Error::Remote(ErrorCode::SchemaConversionRequired))
            );
            let opened = c.request(open(&dst)).unwrap();
            assert_eq!(opened["projectId"], result["projectId"]);
            for op in [
                "project.open",
                "project.save",
                "conversion.consent",
                "conversion.apply",
            ] {
                let mut batch = super::dispatch_cases::edit(&c, 0);
                batch["kind"] = json!("command.batch");
                batch["args"] = json!({"commands":[{"kind":op,"args":{"path":path}}]});
                let denial = c.request(batch).unwrap();
                assert!(denial["error"].is_object());
                assert!(!denial.to_string().contains(dir.0.to_str().unwrap()));
            }
            let (b, ch, e, bar) = snapshot(&mut c);
            let mut r = Replica::new(
                c.hello.session_id.clone().unwrap(),
                c.hello.session_generation.unwrap(),
            );
            r.install(&b, &ch, &e, &[], &bar).unwrap();
            let snapshot = String::from_utf8_lossy(r.bytes());
            assert!(snapshot.contains("0.2.1") && !snapshot.contains("hidden-value"));
            assert_eq!(c.request(cmd).unwrap()["replayed"], true);
            assert_eq!(fs::read(&path).unwrap(), bytes);
            assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 2);
        }
    }
}
