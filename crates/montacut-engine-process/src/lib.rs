mod auth;
mod bootstrap;
pub mod client;
mod command_ledger;
mod connection;
mod conversion_service;
mod delta;
mod dispatcher;
mod event_stream;
pub mod f1_consumer;
mod fd_transport;
mod frame_channel;
pub mod frame_consumer;
mod frame_pool;
mod frame_ticket;
mod history;
pub mod http_adapter;
mod job_registry;
mod manual;
mod mcp_adapter;
mod media;
mod project_session;
mod projection;
pub mod public_boundary;
mod recipe_adapter;
pub mod render_job;
mod review;
mod shared_memory;
mod sound_alignment;
pub mod sync;
pub use auth::Policy;
mod engine_process;
mod engine_runtime;
mod runtime_dir;
mod sys;

pub use bootstrap::{Identity, Status};
pub use engine_process::{EngineProcess, Options};
pub use engine_runtime::run;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Error {
    Remote(montacut_protocol::ErrorCode),
    Io,
    UnsafePath,
    Collision,
    EarlyExit,
    InvalidMessage,
    ProofMismatch,
    Timeout,
    Cleanup,
    AbnormalExit,
    BindDenied,
}
pub type Result<T> = std::result::Result<T, Error>;
impl From<std::io::Error> for Error {
    fn from(e: std::io::Error) -> Self {
        use std::io::ErrorKind::*;
        match e.kind() {
            TimedOut | WouldBlock => Self::Timeout,
            UnexpectedEof | BrokenPipe | ConnectionReset => Self::EarlyExit,
            AlreadyExists => Self::Collision,
            _ => Self::Io,
        }
    }
}
pub(crate) fn require(ok: bool) -> Result<()> {
    ok.then_some(()).ok_or(Error::InvalidMessage)
}

impl Error {
    pub fn protocol_code(self) -> montacut_protocol::ErrorCode {
        use montacut_protocol::ErrorCode;
        match self {
            Self::Remote(code) => code,
            Self::Timeout => ErrorCode::Timeout,
            Self::ProofMismatch => ErrorCode::AuthFailed,
            Self::InvalidMessage | Self::UnsafePath | Self::Collision => ErrorCode::InvalidArgument,
            _ => ErrorCode::InternalError,
        }
    }
}

#[cfg(test)]
#[path = "../tests/support/media_cases.rs"]
mod media_cases;

#[cfg(test)]
mod p0_tests;
