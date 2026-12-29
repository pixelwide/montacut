use crate::auth::{Key, field, nonce, unsigned};
use montacut_protocol::{Check, Credential, ErrorCode::AuthFailed};
use serde_json::{Value, json};
use std::time::{Duration, Instant};

pub(crate) struct Ticket {
    pub key: Key,
    pub end: Instant,
}
impl Ticket {
    pub fn new(raw: &Credential, ttl: Duration) -> Self {
        Self {
            key: Key::derive(raw),
            end: Instant::now() + ttl,
        }
    }
    pub fn authenticate(&self, v: &Value, socket: [u64; 2]) -> Check<Value> {
        let _: Credential = field(v, "clientNonce").map_err(|_| AuthFailed)?;
        let proof: Credential = field(v, "credential").map_err(|_| AuthFailed)?;
        if v["type"] != "frame.hello"
            || !self
                .key
                .matches("frame-client", (unsigned(v, "credential"), socket), &proof)
        {
            return Err(AuthFailed);
        }
        let n = nonce();
        Ok(
            json!({"type":"frame.ready","serverNonce":n,"serverProof":self.key.mac("frame-server",(v,&n))}),
        )
    }
}
