use crate::{
    Error, Result,
    bootstrap::*,
    require,
    runtime_dir::{self, Runtime},
    sys,
};
use montacut_protocol::{Generation, PROTOCOL_VERSION};
use std::{
    io::ErrorKind,
    time::{Duration, Instant},
};

/// Run once at process entry.
/// # Safety
/// FD 3, if open, must be exclusively owned by this invocation. No other
/// threads may use the working directory or creation mask in this child.
pub unsafe fn run() -> Result<()> {
    let end = Instant::now() + Duration::from_secs(10);
    let (socket, fds) = sys::inherited()?;
    socket.set_nonblocking(true)?;
    let channel = Channel(socket);
    let Message::Launch(launch) = channel.read(end)? else {
        return Err(Error::InvalidMessage);
    };
    require(launch.protocol_version == PROTOCOL_VERSION)?;
    let paths = runtime_dir::paths(&launch.runtime_dir)?;
    require(
        paths[0].as_os_str() == launch.control.as_os_str()
            && paths[1].as_os_str() == launch.frame.as_os_str(),
    )?;
    launch.policy.validate()?;
    let mut dir = Runtime::attach(launch.runtime_dir.clone())?;
    let result = serve(&mut dir, channel, launch, fds, end);
    crate::media::stop_decoder();
    dir.cleanup(false)?;
    result
}
fn serve(
    dir: &mut Runtime,
    channel: Channel,
    launch: Launch,
    fds: Vec<i32>,
    end: Instant,
) -> Result<()> {
    let listeners = [dir.bind(0)?, dir.bind(1)?];
    let identity = Identity::fresh();
    let ready = Ready {
        owner: Some(crate::auth::nonce()),
        identity: identity.clone(),
        child_nonce: sys::random(),
        sockets: dir.sockets.map(|id| {
            let id = id.unwrap();
            [id.0, id.1]
        }),
        inherited_fds: fds,
    };
    let signed = launch.sign(ready)?;
    let msg = Message::Ready(signed);
    channel.send(&msg, end)?;
    let Message::Ready(signed) = msg else {
        unreachable!()
    };
    launch.verify_confirm(&signed.ready, channel.read(end)?)?;
    let mut state = crate::auth::State::new(
        identity.clone(),
        signed.ready.sockets,
        signed.ready.owner.as_ref().unwrap(),
        launch.policy,
    );
    drop(signed);
    // Job journals live in the state directory, not beside the sockets:
    // the socket directory is engine-allocated and length-limited, the
    // state directory is the caller's workspace.
    let state_dir = match &launch.state_dir {
        Some(dir) => dir.clone(),
        None => launch
            .runtime_dir
            .parent()
            .ok_or(Error::UnsafePath)?
            .to_path_buf(),
    };
    state.jobs = crate::job_registry::Registry::recover(&state_dir);
    drop(launch);
    let mut connections = crate::connection::Connections::default();
    let mut status = Status {
        identity,
        connection_generation: Generation(0),
        frame_connections: Generation(0),
        rejected_peers: Generation(0),
        last_peer_uid: None,
        auth: Default::default(),
    };
    loop {
        connections.poll(&listeners, &mut state, &mut status)?;
        if let Some(server) = state.http.take() {
            state.http = server.poll(&mut state);
        }
        status.auth.http_listeners = usize::from(state.http.is_some());
        status.identity.session_generation = state.identity.session_generation;
        match sys::pending(&channel.0) {
            Ok(false) => break,
            Ok(true) => (),
            Err(e) if e.kind() == ErrorKind::WouldBlock => {
                connections.wait();
                continue;
            }
            Err(e) if e.kind() == ErrorKind::Interrupted => continue,
            Err(e) => return Err(e.into()),
        }
        let end = Instant::now() + Duration::from_secs(10);
        match channel.read(end)? {
            Message::Status {} => channel.send(&Message::Report(status.clone()), end)?,
            Message::Shutdown {} => break,
            _ => return Err(Error::InvalidMessage),
        }
    }
    state.jobs.abort_all(Instant::now(), &mut state.commands);
    Ok(())
}
pub(crate) fn account(status: &mut Status, i: usize, uid: Option<u32>) {
    status.last_peer_uid = uid;
    if uid != Some(sys::uid()) {
        status.rejected_peers.0 += 1;
        return;
    }
    if i == 0 {
        status.connection_generation.0 += 1
    } else {
        status.frame_connections.0 += 1
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reject_foreign_and_unknown() {
        let mut s = Status {
            identity: Identity::fresh(),
            connection_generation: Generation(0),
            frame_connections: Generation(0),
            rejected_peers: Generation(0),
            last_peer_uid: None,
            auth: Default::default(),
        };
        account(&mut s, 0, Some(sys::uid() ^ 1));
        account(&mut s, 1, None);
        assert_eq!(
            (
                s.rejected_peers.0,
                s.connection_generation.0,
                s.frame_connections.0
            ),
            (2, 0, 0)
        );
    }
}
