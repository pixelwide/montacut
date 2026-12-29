use crate::{
    Error, Result,
    bootstrap::*,
    require,
    runtime_dir::{self, Runtime},
    sys,
};
use std::{
    io::Read,
    net::Shutdown,
    os::unix::net::UnixStream,
    path::Path,
    process::{Child, Command, ExitStatus, Stdio},
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

pub struct Options {
    pub policy: crate::Policy,
    pub startup: Duration,
    pub grace: Duration,
    /// For collision tests only. Production callers must use None.
    pub fixed_name: Option<String>,
}
impl Default for Options {
    fn default() -> Self {
        Self {
            policy: Default::default(),
            startup: Duration::from_secs(10),
            grace: Duration::from_secs(1),
            fixed_name: None,
        }
    }
}
pub struct EngineProcess {
    owner: Option<crate::client::Access>,
    exit_code: Option<i32>,
    cleaned: bool,
    stderr_bytes: Option<Vec<u8>>,
    runtime: Runtime,
    child: Option<Child>,
    channel: Option<Channel>,
    grace: Duration,
    identity: Option<Identity>,
    fds: Vec<i32>,
    diagnostics: Vec<JoinHandle<Vec<u8>>>,
}
fn drain(mut pipe: impl Read + Send + 'static) -> Result<JoinHandle<Vec<u8>>> {
    Ok(thread::Builder::new().spawn(move || {
        let mut buf = [0; 4096];
        let mut saved = Vec::with_capacity(8192);
        loop {
            match pipe.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => saved.extend_from_slice(&buf[..n.min(8192 - saved.len())]),
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(_) => break,
            }
        }
        saved
    })?)
}
impl EngineProcess {
    pub fn start(binary: &Path, base: &Path, options: Options) -> Result<Self> {
        options.policy.validate()?;
        let end = Instant::now()
            .checked_add(options.startup)
            .ok_or(Error::Timeout)?;
        let runtime = Runtime::create(base, options.fixed_name.as_deref())?;
        let mut engine = Self {
            owner: None,
            exit_code: None,
            cleaned: false,
            stderr_bytes: None,
            runtime,
            child: None,
            channel: None,
            grace: options.grace,
            identity: None,
            fds: vec![],
            diagnostics: vec![],
        };
        if let Err(error) = engine.launch(binary, end, options.policy) {
            engine.finish(false)?;
            if error == Error::EarlyExit && engine.exit_code == Some(77) {
                return Err(Error::BindDenied);
            }
            return Err(error);
        }
        Ok(engine)
    }
    fn launch(&mut self, binary: &Path, end: Instant, policy: crate::Policy) -> Result<()> {
        let paths = runtime_dir::paths(&self.runtime.path)?;
        let (parent, child) = UnixStream::pair()?;
        parent.set_nonblocking(true)?;
        let mut cmd = Command::new(binary);
        cmd.env_clear()
            .arg("--inherited")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        sys::inherit(&mut cmd, &child)?;
        self.child = Some(cmd.spawn()?);
        drop(child);
        let process = self.child.as_mut().unwrap();
        self.diagnostics
            .push(drain(process.stdout.take().unwrap())?);
        self.diagnostics
            .push(drain(process.stderr.take().unwrap())?);
        self.channel = Some(Channel(parent));
        let channel = self.channel.as_ref().unwrap();
        let mut packet = Launch::new(self.runtime.path.clone(), paths.clone());
        packet.policy = policy;
        let request = Message::Launch(packet);
        channel.send(&request, end)?;
        let Message::Launch(launch) = request else {
            unreachable!()
        };
        let Message::Ready(signed) = channel.read(end)? else {
            return Err(Error::InvalidMessage);
        };
        let confirm = launch.confirm(&signed)?;
        let ready = signed.ready;
        ready.identity.validate()?;
        require(ready.inherited_fds == [0, 1, 2, 3])?;
        self.runtime.sockets = ready
            .sockets
            .map(|[dev, ino]| Some(runtime_dir::Identity(dev, ino)));
        for i in 0..2 {
            self.runtime.check(i)?
        }
        channel.send(&confirm, end)?;
        drop(launch);
        self.owner = Some(crate::client::Access::owner(
            paths,
            ready.sockets,
            ready.identity.clone(),
            ready.owner.ok_or(Error::InvalidMessage)?,
        ));
        self.identity = Some(ready.identity);
        self.fds = ready.inherited_fds;
        self.query(end)?;
        Ok(())
    }
    /// Snapshot the initial FD 3 credential while the child is running.
    /// Keep subsequent rotations in the caller's Access.
    pub fn owner(&self) -> crate::client::Access {
        self.owner.as_ref().expect("running child").clone()
    }
    pub fn directory(&self) -> &Path {
        &self.runtime.path
    }
    pub fn pid(&self) -> Option<u32> {
        self.child.as_ref().map(Child::id)
    }
    pub fn inherited_fds(&self) -> &[i32] {
        &self.fds
    }
    pub fn identity(&self) -> &Identity {
        self.identity.as_ref().expect("verified at startup")
    }
    fn query(&self, end: Instant) -> Result<Status> {
        let channel = self.channel.as_ref().ok_or(Error::EarlyExit)?;
        channel.send(&Message::Status {}, end)?;
        let Message::Report(status) = channel.read(end)? else {
            return Err(Error::InvalidMessage);
        };
        let mut expected = self.identity().clone();
        require(status.identity.session_generation.0 >= expected.session_generation.0)?;
        expected.session_generation = status.identity.session_generation;
        require(status.identity == expected)?;
        Ok(status)
    }
    pub fn status(&mut self) -> Result<Status> {
        let result = self.query(Instant::now() + self.grace);
        if let Ok(report) = &result {
            self.identity = Some(report.identity.clone());
            if let Some(owner) = &mut self.owner {
                owner.identity = report.identity.clone()
            }
        }
        if result.is_err() && self.child.is_some() {
            self.finish(false)?;
        }
        result
    }
    pub fn shutdown(&mut self) -> Result<()> {
        self.finish(true)
    }
    /// Close the channel without sending shutdown and observe the exit.
    pub fn disconnect(&mut self) -> Result<()> {
        self.finish(false)
    }
    pub fn stderr(&self) -> Option<&[u8]> {
        self.stderr_bytes.as_deref()
    }
    fn finish(&mut self, request: bool) -> Result<()> {
        if self.cleaned {
            return Ok(());
        }
        let mut outcome = Ok(());
        if let Some(channel) = self.channel.take() {
            if request {
                outcome = channel.send(&Message::Shutdown {}, Instant::now() + self.grace)
            }
            let _ = channel.0.shutdown(Shutdown::Both);
        }
        if let Some(child) = self.child.as_mut() {
            let status = reap(child, self.grace)?;
            self.exit_code = status.code();
            if !status.success() && self.identity.is_some() {
                outcome = Err(Error::AbnormalExit)
            }
            self.child = None;
        }
        for (i, reader) in self.diagnostics.drain(..).enumerate() {
            for _ in 0..20 {
                if reader.is_finished() {
                    break;
                }
                thread::sleep(Duration::from_millis(1));
            }
            if reader.is_finished() {
                if let Ok(data) = reader.join() {
                    if i == 1 {
                        self.stderr_bytes = Some(data)
                    }
                }
            }
        }
        self.runtime.cleanup(true)?;
        self.owner.take();
        self.cleaned = true;
        outcome
    }
}
fn wait(child: &mut Child, grace: Duration) -> Result<Option<ExitStatus>> {
    let start = Instant::now();
    loop {
        if let Some(s) = child.try_wait()? {
            return Ok(Some(s));
        }
        if start.elapsed() >= grace {
            return Ok(None);
        }
        thread::sleep(Duration::from_millis(4))
    }
}
fn reap(child: &mut Child, grace: Duration) -> Result<ExitStatus> {
    if let Some(s) = wait(child, grace)? {
        return Ok(s);
    }
    sys::terminate(child.id());
    if let Some(s) = wait(child, grace)? {
        return Ok(s);
    }
    let _ = child.kill();
    Ok(child.wait()?)
}
impl Drop for EngineProcess {
    fn drop(&mut self) {
        if !self.cleaned {
            let _ = self.finish(true);
        }
    }
}
