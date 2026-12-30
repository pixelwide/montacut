use crate::{Error, Result, require, sys};
use montacut_protocol::{
    Generation, MessageKind, PROTOCOL_VERSION, ProtocolVersion, Uuid, sha256_bytes,
};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use std::{
    io::{Read, Write},
    os::unix::net::UnixStream,
    path::PathBuf,
    time::{Duration, Instant},
};

#[derive(Serialize, Deserialize)]
#[serde(transparent)]
pub struct Secret([u8; 32]);
impl std::fmt::Debug for Secret {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str("[redacted]")
    }
}
impl Drop for Secret {
    fn drop(&mut self) {
        sys::wipe(&mut self.0)
    }
}
struct Buffer(Vec<u8>);
impl Drop for Buffer {
    fn drop(&mut self) {
        sys::wipe(&mut self.0)
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Launch {
    pub protocol_version: ProtocolVersion,
    pub runtime_dir: PathBuf,
    /// Directory for engine state (job journals). Kept separate from the
    /// socket runtime directory: sockets are length-limited by the OS and
    /// allocated by the engine, state belongs to the caller's workspace.
    #[serde(default)]
    pub state_dir: Option<PathBuf>,
    pub control: PathBuf,
    pub frame: PathBuf,
    #[serde(default)]
    pub policy: crate::Policy,
    pub parent_nonce: [u8; 32],
    pub secret: Secret,
}
impl Launch {
    pub fn new(
        runtime_dir: PathBuf,
        state_dir: Option<PathBuf>,
        [control, frame]: [PathBuf; 2],
    ) -> Self {
        Self {
            protocol_version: PROTOCOL_VERSION,
            runtime_dir,
            state_dir,
            control,
            frame,
            policy: Default::default(),
            parent_nonce: sys::random(),
            secret: Secret(sys::random()),
        }
    }
    fn proof(&self, direction: &str, ready: &Ready) -> Result<[u8; 32]> {
        let bytes = Buffer(
            serde_json::to_vec(&(direction, self.parent_nonce, self.policy, ready))
                .map_err(|_| Error::InvalidMessage)?,
        );
        Ok(hmac(&self.secret.0, &bytes.0))
    }
    pub fn sign(&self, ready: Ready) -> Result<Signed> {
        Ok(Signed {
            proof: self.proof("child", &ready)?,
            ready,
        })
    }
    pub fn confirm(&self, signed: &Signed) -> Result<Message> {
        verify(&self.proof("child", &signed.ready)?, &signed.proof)?;
        Ok(Message::Confirm {
            proof: self.proof("parent", &signed.ready)?,
        })
    }
    pub fn verify_confirm(&self, ready: &Ready, msg: Message) -> Result<()> {
        let Message::Confirm { proof } = msg else {
            return Err(Error::InvalidMessage);
        };
        verify(&self.proof("parent", ready)?, &proof)
    }
}
pub(crate) fn hmac(key: &[u8], data: &[u8]) -> [u8; 32] {
    let mut inner = Buffer(Vec::with_capacity(64 + data.len()));
    let mut outer = Buffer(Vec::with_capacity(96));
    for (buf, pad) in [(&mut inner, 0x36), (&mut outer, 0x5c)] {
        buf.0.resize(64, pad);
        for (byte, k) in buf.0.iter_mut().zip(key) {
            *byte ^= k
        }
    }
    inner.0.extend_from_slice(data);
    let mut hash = sha256_bytes(&inner.0);
    outer.0.extend_from_slice(&hash);
    sys::wipe(&mut hash);
    sha256_bytes(&outer.0)
}
pub(crate) fn verify(expected: &[u8; 32], got: &[u8; 32]) -> Result<()> {
    let mut diff = 0;
    for i in 0..32 {
        diff |= std::hint::black_box(expected[i] ^ got[i]);
    }
    if diff != 0 {
        return Err(Error::ProofMismatch);
    }
    Ok(())
}
pub(crate) fn uuid() -> Uuid {
    let mut b = sys::random::<16>();
    b[6] = (b[6] & 15) | 64;
    b[8] = (b[8] & 63) | 128;
    let hex = format!("{:032x}", u128::from_be_bytes(b));
    format!(
        "{}-{}-{}-{}-{}",
        &hex[..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..]
    )
    .parse()
    .expect("UUIDv4")
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Identity {
    pub engine_instance_id: Uuid,
    pub session_id: Uuid,
    pub session_generation: Generation,
}
impl Identity {
    pub fn fresh() -> Self {
        Self {
            engine_instance_id: uuid(),
            session_id: uuid(),
            session_generation: Generation(1),
        }
    }
    pub fn validate(&self) -> Result<()> {
        require(
            self.session_generation == Generation(1)
                && self.engine_instance_id != self.session_id
                && [&self.engine_instance_id, &self.session_id]
                    .iter()
                    .all(|id| serde_json::to_string(id).unwrap().as_bytes()[15] == b'4'),
        )
    }
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Ready {
    pub identity: Identity,
    #[serde(default)]
    pub owner: Option<montacut_protocol::Credential>,
    pub child_nonce: [u8; 32],
    pub sockets: [[u64; 2]; 2],
    pub inherited_fds: Vec<i32>,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Signed {
    pub ready: Ready,
    pub proof: [u8; 32],
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Status {
    pub identity: Identity,
    pub connection_generation: Generation,
    pub frame_connections: Generation,
    pub rejected_peers: Generation,
    #[serde(default)]
    pub auth: AuthStatus,
    pub last_peer_uid: Option<u32>,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub enum Message {
    Launch(Launch),
    Ready(Signed),
    Confirm { proof: [u8; 32] },
    Status {},
    Report(Status),
    Shutdown {},
}

pub struct Channel(pub UnixStream);
impl Channel {
    fn transfer(&self, mut bytes: &mut [u8], write: bool, end: Instant) -> Result<()> {
        let mut socket = &self.0;
        while !bytes.is_empty() {
            if Instant::now() >= end {
                return Err(Error::Timeout);
            }
            let result = if write {
                socket.write(bytes)
            } else {
                socket.read(bytes)
            };
            match result {
                Ok(0) => return Err(Error::EarlyExit),
                Ok(n) => bytes = &mut bytes[n..],
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(Duration::from_millis(2))
                }
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(e) => return Err(e.into()),
            }
        }
        Ok(())
    }
    pub fn send(&self, value: &Message, end: Instant) -> Result<()> {
        let mut buf = Buffer(Vec::with_capacity(MessageKind::PreAuth.max() + 4));
        buf.0.resize(4, 0);
        serde_json::to_writer(&mut buf.0, value).map_err(|_| Error::InvalidMessage)?;
        let n = buf.0.len() - 4;
        MessageKind::PreAuth
            .check(n)
            .map_err(|_| Error::InvalidMessage)?;
        buf.0[..4].copy_from_slice(&(n as u32).to_be_bytes());
        self.transfer(&mut buf.0, true, end)
    }
    pub fn read<T: DeserializeOwned>(&self, end: Instant) -> Result<T> {
        let mut header = [0; 4];
        self.transfer(&mut header, false, end)?;
        let len = u32::from_be_bytes(header) as usize;
        MessageKind::PreAuth
            .check(len)
            .map_err(|_| Error::InvalidMessage)?;
        let mut buf = Buffer(vec![0; len]);
        self.transfer(&mut buf.0, false, end).map_err(|e| {
            if e == Error::EarlyExit {
                Error::InvalidMessage
            } else {
                e
            }
        })?;
        serde_json::from_slice(&buf.0).map_err(|_| Error::InvalidMessage)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rfc4231() {
        let mac = hmac(&[0x0b; 20], b"Hi There");
        assert_eq!(
            mac.iter().map(|b| format!("{b:02x}")).collect::<String>(),
            "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7"
        );
    }
    #[test]
    fn length_before_payload() {
        let (mut a, b) = UnixStream::pair().unwrap();
        a.write_all(&16385u32.to_be_bytes()).unwrap();
        assert_eq!(
            Channel(b)
                .read::<Message>(Instant::now() + Duration::from_secs(1))
                .err(),
            Some(Error::InvalidMessage)
        );
    }

    fn sample() -> Ready {
        Ready {
            identity: Identity::fresh(),
            owner: None,
            child_nonce: sys::random(),
            sockets: [[1, 2], [1, 3]],
            inherited_fds: vec![0, 1, 2, 3],
        }
    }
    #[test]
    fn direction_freshness_and_identity_binding() {
        let path = PathBuf::from("/private/runtime");
        let new = || Launch::new(path.clone(), None, crate::runtime_dir::paths(&path).unwrap());
        let a = new();
        let b = new();
        assert!(!std::hint::black_box(a.secret.0 == b.secret.0));
        assert_eq!(format!("{:?}", a.secret), "[redacted]");
        let mut signed = a.sign(sample()).unwrap();
        signed.ready.identity.validate().unwrap();
        assert_eq!(b.confirm(&signed).err(), Some(Error::ProofMismatch));
        let reflected = Message::Confirm {
            proof: signed.proof,
        };
        assert_eq!(
            a.verify_confirm(&signed.ready, reflected),
            Err(Error::ProofMismatch)
        );
        a.verify_confirm(&signed.ready, a.confirm(&signed).unwrap())
            .unwrap();
        signed.ready.sockets[1][1] += 1;
        assert_eq!(a.confirm(&signed).err(), Some(Error::ProofMismatch));
    }
    #[test]
    fn actual_framed_exchange() {
        let (left, right) = UnixStream::pair().unwrap();
        let a = Channel(left);
        let b = Channel(right);
        let end = Instant::now() + Duration::from_secs(2);
        let path = PathBuf::from("/private/runtime");
        let packet = Message::Launch(Launch::new(
            path.clone(),
            None,
            crate::runtime_dir::paths(&path).unwrap(),
        ));
        a.send(&packet, end).unwrap();
        let Message::Launch(parent) = packet else {
            unreachable!()
        };
        let Message::Launch(child) = b.read(end).unwrap() else {
            unreachable!()
        };
        let reply = Message::Ready(child.sign(sample()).unwrap());
        b.send(&reply, end).unwrap();
        let Message::Ready(received) = a.read(end).unwrap() else {
            unreachable!()
        };
        a.send(&parent.confirm(&received).unwrap(), end).unwrap();
        let Message::Ready(sent) = reply else {
            unreachable!()
        };
        child
            .verify_confirm(&sent.ready, b.read(end).unwrap())
            .unwrap();
    }
    #[test]
    fn partial_header_deadline() {
        let (mut a, b) = UnixStream::pair().unwrap();
        b.set_nonblocking(true).unwrap();
        a.write_all(&[0]).unwrap();
        assert_eq!(
            Channel(b)
                .read::<Message>(Instant::now() + Duration::from_millis(20))
                .err(),
            Some(Error::Timeout)
        );
    }
}

#[derive(Default, Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AuthStatus {
    pub authenticated: usize,
    pub owner_connected: bool,
    pub auxiliary: usize,
    pub failures: u64,
    pub limited: bool,
    pub pending: usize,
    pub changes_blocked: bool,
    pub frames: usize,
    #[serde(default)]
    pub http_listeners: usize,
}
