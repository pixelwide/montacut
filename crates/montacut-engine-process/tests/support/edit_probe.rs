//! Exercise real typed commands in the authentication regression loops.
use super::Client;
use montacut_protocol::*;
use serde_json::json;
pub fn expect_denial(c: &mut Client, expected: ErrorCode) {
    let hello = c.access().hello();
    let source = if c.hello.role == Role::ToolEditor {
        Source::Tool
    } else {
        Source::Ui
    };
    let envelope = json!({
        "type":"command.execute","protocolVersion":PROTOCOL_VERSION,
        "requestId":hello.request_id,"commandId":c.access().hello().request_id,
        "clientId":hello.client_id,"source":source,
        "sessionId":c.hello.session_id,"sessionGeneration":c.hello.session_generation,
        "baseRevision":"0","kind":"track.mute","args":{"trackId":"t","muted":true}
    });
    let r: CommandResult = serde_json::from_value(c.request(envelope).unwrap()).unwrap();
    r.validate().unwrap();
    assert_eq!(r.error.unwrap().code, expected);
}
