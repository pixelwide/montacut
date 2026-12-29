//! Darwin system calls. The runtime runs only in the dedicated, single-threaded child.
use crate::{Error, Result};
use std::{
    ffi::CStr,
    fs::File,
    io,
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::{net::UnixStream, process::CommandExt},
    },
    process::Command,
};

pub fn random<const N: usize>() -> [u8; N] {
    let mut bytes = [0; N];
    // SAFETY: the entire output array is writable for N bytes.
    unsafe { libc::arc4random_buf(bytes.as_mut_ptr().cast(), N) };
    bytes
}
pub fn wipe(bytes: &mut [u8]) {
    for byte in bytes {
        // SAFETY: each byte is exclusively borrowed and initialized.
        unsafe { std::ptr::write_volatile(byte, 0) }
    }
}
pub fn uid() -> u32 {
    // SAFETY: getuid has no arguments or preconditions.
    unsafe { libc::getuid() }
}
pub fn peer(stream: &UnixStream) -> Result<u32> {
    let (mut user, mut group) = (0, 0);
    // SAFETY: live socket and two writable outputs.
    if unsafe { libc::getpeereid(stream.as_raw_fd(), &mut user, &mut group) } != 0 {
        return Err(Error::Io);
    }
    Ok(user)
}
fn fd_limit() -> Result<i32> {
    let mut n = 0i32;
    let mut size = size_of::<i32>();
    // SAFETY: Darwin exposes this value as an int, bounded by size.
    if unsafe {
        libc::sysctlbyname(
            c"kern.maxfilesperproc".as_ptr(),
            (&mut n as *mut i32).cast(),
            &mut size,
            std::ptr::null_mut(),
            0,
        )
    } != 0
        || n < 4
    {
        return Err(Error::Io);
    }
    Ok(n)
}
pub fn inherit(command: &mut Command, end: &UnixStream) -> Result<()> {
    let fd = end.as_raw_fd();
    let limit = fd_limit()?;
    // SAFETY: end lives through spawn. Only async-signal-safe calls after fork.
    // Keep Rust's exec-error pipe usable until exec, when CLOEXEC closes it too.
    unsafe {
        command.pre_exec(move || {
            if libc::dup2(fd, 3) < 0 || libc::fcntl(3, libc::F_SETFD, 0) < 0 {
                return Err(io::Error::last_os_error());
            }
            for i in 4..limit {
                if libc::fcntl(i, libc::F_SETFD, libc::FD_CLOEXEC) < 0
                    && *libc::__error() != libc::EBADF
                {
                    return Err(io::Error::last_os_error());
                }
            }
            Ok(())
        });
    }
    Ok(())
}
pub fn inherited() -> Result<(UnixStream, Vec<i32>)> {
    let mut fds = Vec::new();
    for i in 0..fd_limit()? {
        // SAFETY: F_GETFD only queries the descriptor number.
        if unsafe { libc::fcntl(i, libc::F_GETFD) } >= 0 {
            fds.push(i)
        }
    }
    if fds != [0, 1, 2, 3] {
        return Err(Error::InvalidMessage);
    }
    // SAFETY: FD 3 exists, belongs exclusively to this executable and is
    // validated as a connected Unix socket before any launch data is read.
    let stream = unsafe { UnixStream::from_raw_fd(3) };
    stream.peer_addr()?;
    // SAFETY: process-wide mask set before binding in this single-threaded child.
    unsafe {
        libc::umask(0o077);
    }
    Ok((stream, fds))
}
pub fn enter(dir: &File) -> Result<()> {
    // SAFETY: live directory FD, only used in the standalone child.
    if unsafe { libc::fchdir(dir.as_raw_fd()) } != 0 {
        return Err(Error::Io);
    }
    Ok(())
}
pub fn remove(dir: &File, name: &CStr, directory: bool) -> Result<()> {
    let flags = if directory { libc::AT_REMOVEDIR } else { 0 };
    // SAFETY: held directory and a single validated NUL-terminated component.
    if unsafe { libc::unlinkat(dir.as_raw_fd(), name.as_ptr(), flags) } != 0 {
        return Err(Error::Cleanup);
    }
    Ok(())
}
pub fn stat(dir: &File, name: &CStr) -> io::Result<libc::stat> {
    // SAFETY: fstatat initializes the output on success and never follows the final link.
    unsafe {
        let mut out = std::mem::zeroed();
        if libc::fstatat(
            dir.as_raw_fd(),
            name.as_ptr(),
            &mut out,
            libc::AT_SYMLINK_NOFOLLOW,
        ) != 0
        {
            return Err(io::Error::last_os_error());
        }
        Ok(out)
    }
}
pub fn terminate(pid: u32) {
    // SAFETY: the controlled child is still unreaped, so its PID is reserved.
    unsafe {
        libc::kill(pid as i32, libc::SIGTERM);
    }
}

pub fn pending(stream: &UnixStream) -> io::Result<bool> {
    let mut byte = 0u8;
    // SAFETY: MSG_PEEK reads at most one byte into the writable local.
    let n = unsafe {
        libc::recv(
            stream.as_raw_fd(),
            (&mut byte as *mut u8).cast(),
            1,
            libc::MSG_PEEK,
        )
    };
    if n < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(n > 0)
}
pub fn create(dir: &File, name: &CStr) -> io::Result<()> {
    // SAFETY: a live directory and a validated single path component.
    if unsafe { libc::mkdirat(dir.as_raw_fd(), name.as_ptr(), 0o700) } != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}
