use montacut_engine_process::{EngineProcess, Error, Options};
use montacut_protocol::Generation;
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    fs,
    io::{Read, Write},
    os::{
        fd::AsRawFd,
        unix::{
            fs::{FileTypeExt, PermissionsExt, symlink},
            net::{UnixListener, UnixStream},
            process::CommandExt,
        },
    },
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::Duration,
};
const BIN: &str = env!("CARGO_BIN_EXE_montacut-engine");
struct Base(PathBuf);
impl Base {
    fn new() -> Self {
        // SAFETY: arc4random requires no arguments or writable buffers.
        // Fixtures double as engine runtime bases, so they must satisfy
        // the socket-path limit regardless of checkout path length.
        let base = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("t{:08x}", unsafe { libc::arc4random() }));
        fs::create_dir(&base).unwrap();
        fs::set_permissions(&base, fs::Permissions::from_mode(0o700)).unwrap();
        Self(base)
    }
    fn start(&self) -> EngineProcess {
        EngineProcess::start_in(Path::new(BIN), &self.0, Options::default()).unwrap()
    }
    fn empty(&self) {
        assert_eq!(fs::read_dir(&self.0).unwrap().count(), 0)
    }
}
impl Drop for Base {
    fn drop(&mut self) {
        let _ = fs::remove_dir(&self.0);
    }
}
fn gone(pid: u32) {
    // SAFETY: signal zero checks only existence.
    assert_eq!(unsafe { libc::kill(pid as i32, 0) }, -1);
    assert_eq!(
        std::io::Error::last_os_error().raw_os_error(),
        Some(libc::ESRCH)
    );
}
#[test]
fn a01() {
    let base = Base::new();
    let mut ids = HashSet::new();
    let mut failures = Vec::new();
    for _ in 0..20 {
        let mut p = match EngineProcess::start_in(Path::new(BIN), &base.0, Options::default()) {
            Ok(p) => p,
            Err(e) => {
                failures.push(e);
                base.empty();
                continue;
            }
        };
        let s = p.status().unwrap();
        assert_eq!(s.identity.session_generation, Generation(1));
        assert!(ids.insert(s.identity.engine_instance_id));
        assert!(ids.insert(s.identity.session_id));
        let pid = p.pid().unwrap();
        p.shutdown().unwrap();
        gone(pid);
        base.empty();
    }
    eprintln!(
        "A01 {}/20 completed, unique IDs={}, residual entries=0, launch errors={failures:?}",
        20 - failures.len(),
        ids.len()
    );
    assert!(failures.is_empty());
}
#[test]
fn sockets_and_inheritance() {
    let base = Base::new();
    let file = fs::File::open(&base.0).unwrap();
    // SAFETY: clear close-on-exec on a live descriptor for the inheritance test.
    assert_eq!(
        unsafe { libc::fcntl(file.as_raw_fd(), libc::F_SETFD, 0) },
        0
    );
    let mut p = base.start();
    assert_eq!(p.inherited_fds(), [0, 1, 2, 3]);
    assert_eq!(
        p.directory().metadata().unwrap().permissions().mode() & 0o7777,
        0o700
    );
    assert_eq!(fs::read_dir(p.directory()).unwrap().count(), 2);
    for name in ["control.sock", "control.sock", "frame.sock"] {
        let path = p.directory().join(name);
        let meta = path.symlink_metadata().unwrap();
        assert!(meta.file_type().is_socket());
        assert_eq!(meta.permissions().mode() & 0o7777, 0o600);
        let mut stream = UnixStream::connect(path).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        assert_eq!(stream.read(&mut [0; 1]).unwrap(), 0);
    }
    let s = p.status().unwrap();
    assert_eq!(s.identity, *p.identity());
    assert_eq!(
        (
            s.connection_generation.0,
            s.frame_connections.0,
            s.rejected_peers.0
        ),
        (2, 1, 0)
    );
    // SAFETY: getuid takes no arguments.
    assert_eq!(s.last_peer_uid, Some(unsafe { libc::getuid() }));
    let pid = p.pid().unwrap().to_string();
    if Path::new("/usr/sbin/lsof").exists() {
        let run = |args: &[&str]| Command::new("/usr/sbin/lsof").args(args).output().unwrap();
        let all = run(&["-nP", "-p", &pid]);
        assert!(all.status.success() && !all.stdout.is_empty());
        let tcp = run(&["-nP", "-a", "-p", &pid, "-iTCP", "-sTCP:LISTEN"]);
        assert_eq!(tcp.status.code(), Some(1));
        assert!(tcp.stdout.is_empty() && tcp.stderr.is_empty());
        eprintln!("lsof child TCP LISTEN=0");
    } else {
        eprintln!("lsof absent; source inspection only")
    }
    p.shutdown().unwrap();
    base.empty();
}
#[test]
fn independent_and_eof() {
    let base = Base::new();
    let mut a = base.start();
    let mut b = base.start();
    assert_ne!(a.directory(), b.directory());
    assert_ne!(a.identity().session_id, b.identity().session_id);
    let old = a.directory().to_owned();
    a.disconnect().unwrap();
    assert!(!old.exists());
    b.status().unwrap();
    drop(b);
    base.empty();
}
#[test]
fn recover() {
    let base = Base::new();
    let mut p = base.start();
    let old = p.identity().clone();
    let pid = p.pid().unwrap();
    // SAFETY: target is our own live child.
    assert_eq!(unsafe { libc::kill(pid as i32, libc::SIGKILL) }, 0);
    assert!(p.status().is_err());
    gone(pid);
    base.empty();
    let mut next = base.start();
    assert_ne!(old.engine_instance_id, next.identity().engine_instance_id);
    assert_ne!(old.session_id, next.identity().session_id);
    assert_eq!(next.identity().session_generation, Generation(1));
    next.shutdown().unwrap();
    base.empty();
}
#[test]
fn direct() {
    let base = Base::new();
    for args in [vec![], vec!["--inherited"]] {
        let s = Command::new(BIN)
            .args(args)
            .current_dir(&base.0)
            .status()
            .unwrap();
        assert!(!s.success());
        base.empty();
    }
}
#[test]
fn paths() {
    let base = Base::new();
    let existing = base.0.join("keep");
    fs::create_dir(&existing).unwrap();
    let target = existing.join("data");
    fs::write(&target, b"kept").unwrap();
    let link = existing.join("link");
    symlink(&target, &link).unwrap();
    let opts = Options {
        fixed_name: Some("keep".into()),
        ..Options::default()
    };
    assert_eq!(
        EngineProcess::start_in(Path::new(BIN), &base.0, opts).err(),
        Some(Error::Collision)
    );
    assert_eq!(fs::read(&target).unwrap(), b"kept");
    assert_eq!(fs::read_link(&link).unwrap(), target);
    let alias = base.0.join("alias");
    symlink(&existing, &alias).unwrap();
    let long = base.0.join("x".repeat(100));
    fs::create_dir(&long).unwrap();
    for path in [&alias, &long] {
        assert_eq!(
            EngineProcess::start_in(Path::new("/missing"), path, Options::default()).err(),
            Some(Error::UnsafePath)
        )
    }
    // A startup duration that overflows the deadline is rejected before
    // allocating a runtime directory, leaving the base empty.
    let opts = Options {
        startup: Duration::MAX,
        ..Options::default()
    };
    assert_eq!(
        EngineProcess::start_in(Path::new(BIN), &base.0, opts).err(),
        Some(Error::Timeout)
    );
    assert_eq!(fs::read_dir(&base.0).unwrap().count(), 3);
    for path in [alias, link, target] {
        fs::remove_file(path).unwrap()
    }
    for path in [existing, long] {
        fs::remove_dir(path).unwrap()
    }
}
fn fake(base: &Base, body: &str) -> PathBuf {
    let script = base.0.join("child");
    fs::write(
        &script,
        format!(
            r#"#!/usr/bin/perl
use strict;
use warnings;
use JSON::PP;
open(my $out, ">", "$0.pid") or die;
print $out $$;
close $out;
open(my $channel, "+<&=3") or die;
sub send_msg {{
 my $data=shift;
 syswrite($channel,pack("N",length($data)).$data);
}}
{body}
"#
        ),
    )
    .unwrap();
    fs::set_permissions(&script, fs::Permissions::from_mode(0o700)).unwrap();
    script
}
fn failure(base: &Base, body: &str, expected: Error) {
    let script = fake(base, body);
    let opts = Options {
        startup: Duration::from_secs(2),
        grace: Duration::from_millis(100),
        ..Options::default()
    };
    let err = EngineProcess::start_in(&script, &base.0, opts).err().unwrap();
    assert_eq!(err, expected);
    let pidfile = script.with_extension("pid");
    gone(fs::read_to_string(&pidfile).unwrap().parse().unwrap());
    fs::remove_file(pidfile).unwrap();
    fs::remove_file(script).unwrap();
}
const BAD: &str = r#"
my $id="00000000-0000-4000-8000-000000000000";
my $ready={identity=>{engineInstanceId=>$id,sessionId=>$id,sessionGeneration=>"1"},
 owner=>("A"x43),childNonce=>[(0)x32],sockets=>[[0,0],[0,0]],inheritedFds=>[0,1,2,3]};
send_msg(encode_json({ready=>{ready=>$ready,proof=>[(0)x32]}}));
"#;
#[test]
fn injected_launch_failures() {
    let base = Base::new();
    let other = base.0.join("untouched");
    fs::create_dir(&other).unwrap();
    let sentinel = other.join("sentinel");
    fs::write(&sentinel, b"ok").unwrap();
    for (body, expected) in [
        ("send_msg('garbage');", Error::InvalidMessage),
        (BAD, Error::ProofMismatch),
        ("$SIG{TERM}='IGNORE'; sleep 30;", Error::Timeout),
        ("exit 7;", Error::EarlyExit),
        ("kill 9,$$;", Error::EarlyExit),
        (
            "print STDERR 'x' x 262144; send_msg('!');",
            Error::InvalidMessage,
        ),
    ] {
        failure(&base, body, expected);
        assert_eq!(fs::read(&sentinel).unwrap(), b"ok");
        assert_eq!(fs::read_dir(&base.0).unwrap().count(), 1);
    }
    fs::remove_file(sentinel).unwrap();
    fs::remove_dir(other).unwrap();
}
fn manual(dir: &Path) -> (std::process::Child, UnixStream, Vec<u8>) {
    let (mut a, b) = UnixStream::pair().unwrap();
    a.set_read_timeout(Some(Duration::from_secs(12))).unwrap();
    let mut cmd = Command::new(BIN);
    cmd.arg("--inherited")
        .env_clear()
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let fd = b.as_raw_fd();
    // SAFETY: b remains live through spawn, only descriptor syscalls in this callback.
    unsafe {
        cmd.pre_exec(move || {
            if libc::dup2(fd, 3) < 0 || libc::fcntl(3, libc::F_SETFD, 0) < 0 {
                return Err(std::io::Error::last_os_error());
            }
            for n in 4..libc::getdtablesize() {
                libc::fcntl(n, libc::F_SETFD, libc::FD_CLOEXEC);
            }
            Ok(())
        });
    }
    let child = cmd.spawn().unwrap();
    drop(b);
    let mut secret = [0u8; 32];
    // SAFETY: random bytes fill the entire initialized array.
    unsafe { libc::arc4random_buf(secret.as_mut_ptr().cast(), secret.len()) };
    let msg = json!({"launch":{"protocolVersion":"1.0","runtimeDir":dir,"control":dir.join("control.sock"),"frame":dir.join("frame.sock"),"parentNonce":vec![1;32],"secret":secret}});
    let payload = serde_json::to_vec(&msg).unwrap();
    a.write_all(&(payload.len() as u32).to_be_bytes()).unwrap();
    a.write_all(&payload).unwrap();
    (child, a, serde_json::to_vec(&secret).unwrap())
}
#[test]
fn refuse_symlink_before_bind() {
    let base = Base::new();
    let target = base.0.join("keep");
    fs::write(&target, b"original").unwrap();
    let link = base.0.join("control.sock");
    symlink(&target, &link).unwrap();
    let (child, _socket, secret) = manual(&base.0);
    let output = child.wait_with_output().unwrap();
    assert_eq!(output.status.code(), Some(73));
    for stream in [output.stdout, output.stderr] {
        assert!(!stream.windows(secret.len()).any(|w| w == secret))
    }
    assert_eq!(fs::read_link(&link).unwrap(), target);
    assert_eq!(fs::read(&target).unwrap(), b"original");
    assert!(!base.0.join("frame.sock").exists());
    fs::remove_file(link).unwrap();
    fs::remove_file(target).unwrap();
}
#[test]
fn wrong_confirm_and_secret() {
    let base = Base::new();
    let (mut child, mut socket, secret) = manual(&base.0);
    let mut header = [0; 4];
    if let Err(e) = socket.read_exact(&mut header) {
        panic!(
            "ready header {e:?}, exit {:?}",
            child.wait().unwrap().code()
        )
    }
    let len = u32::from_be_bytes(header) as usize;
    assert!(len <= 16384);
    let mut data = vec![0; len];
    socket.read_exact(&mut data).unwrap();
    let ready: Value = serde_json::from_slice(&data).unwrap();
    assert!(ready["ready"]["proof"].is_array());
    let mut queued = UnixStream::connect(base.0.join("control.sock")).unwrap();
    queued
        .set_read_timeout(Some(Duration::from_millis(100)))
        .unwrap();
    assert!(matches!(
        queued.read(&mut [0; 1]).unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
    ));
    let ps = Command::new("/bin/ps")
        .args(["eww", "-p", &child.id().to_string(), "-o", "command="])
        .output();
    let bad = serde_json::to_vec(&json!({"confirm":{"proof":vec![0;32]}})).unwrap();
    socket.write_all(&(bad.len() as u32).to_be_bytes()).unwrap();
    socket.write_all(&bad).unwrap();
    let out = child.wait_with_output().unwrap();
    assert!(!out.status.success());
    base.empty();
    let ps = ps.unwrap();
    assert!(
        ps.status.success()
            && ps
                .stdout
                .windows(b"montacut-engine ".len())
                .any(|w| w == b"montacut-engine ")
    );
    for bytes in [ps.stdout, out.stdout, out.stderr, data] {
        assert!(!bytes.windows(secret.len()).any(|w| w == secret));
    }
}
#[test]
fn preserve_replacements() {
    let base = Base::new();
    let mut p = base.start();
    let control = p.directory().join("control.sock");
    fs::rename(&control, p.directory().join("retired")).unwrap();
    let foreign = UnixListener::bind(&control).unwrap();
    let file = p.directory().join("unexpected");
    fs::write(&file, b"retain").unwrap();
    assert_eq!(p.shutdown(), Err(Error::Cleanup));
    assert!(control.symlink_metadata().unwrap().file_type().is_socket());
    assert_eq!(fs::read(&file).unwrap(), b"retain");
    drop(p);
    drop(foreign);
    fs::remove_file(&control).unwrap();
    fs::remove_file(file).unwrap();
    fs::remove_file(control.with_file_name("retired")).unwrap();
    fs::remove_dir(control.parent().unwrap()).unwrap();
}
#[test]
fn inspect_launch_without_listeners() {
    let base = Base::new();
    let file = fs::File::open(&base.0).unwrap();
    // SAFETY: F_DUPFD returns a new owned descriptor above the socketpair.
    let probe = unsafe { libc::fcntl(file.as_raw_fd(), libc::F_DUPFD, 64) };
    assert!(probe >= 64);
    use std::os::fd::FromRawFd;
    // SAFETY: probe was just allocated and has no other owner.
    let file = unsafe { fs::File::from_raw_fd(probe) };
    let body = r#"

die unless @ARGV==1 && $ARGV[0] eq "--inherited";
die unless fileno($channel)==3;
die if open(my $other,"<&=PROBE_FD");
my $header;
sysread($channel,$header,4)==4 or die;
my $length=unpack("N",$header);
die if $length>16384;
my $buf="";
while(length($buf)<$length){
 sysread($channel,$buf,$length-length($buf),length($buf)) or die;
}
my $key=decode_json($buf)->{launch}->{secret};
die unless ref($key) eq "ARRAY" && @$key==32;
my $value=encode_json($key);
die if grep { index($_,$value)>=0 } ($0,@ARGV,values %ENV);

"#;
    let script = body.replace("PROBE_FD", &file.as_raw_fd().to_string()) + BAD;
    failure(&base, &script, Error::ProofMismatch);
    base.empty();
}
