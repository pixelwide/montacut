//! Unix system calls. The runtime runs only in the dedicated, single-threaded child.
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
    #[cfg(target_os = "macos")]
    // SAFETY: the entire output array is writable for N bytes.
    unsafe {
        libc::arc4random_buf(bytes.as_mut_ptr().cast(), N)
    };
    #[cfg(target_os = "linux")]
    {
        let mut remaining = &mut bytes[..];
        while !remaining.is_empty() {
            // SAFETY: the slice is writable for the requested length.
            let n = unsafe { libc::getrandom(remaining.as_mut_ptr().cast(), remaining.len(), 0) };
            if n < 0 && io::Error::last_os_error().kind() == io::ErrorKind::Interrupted {
                continue;
            }
            assert!(n > 0, "kernel entropy unavailable");
            remaining = &mut remaining[n as usize..];
        }
    }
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
#[cfg(target_os = "linux")]
pub fn peer(stream: &UnixStream) -> Result<u32> {
    let mut cred = std::mem::MaybeUninit::<libc::ucred>::uninit();
    let mut len = size_of::<libc::ucred>() as libc::socklen_t;
    // SAFETY: require a complete kernel credential before reading the output.
    unsafe {
        if libc::getsockopt(
            stream.as_raw_fd(),
            libc::SOL_SOCKET,
            libc::SO_PEERCRED,
            cred.as_mut_ptr().cast(),
            &mut len,
        ) != 0
            || len as usize != size_of::<libc::ucred>()
        {
            return Err(Error::Io);
        }
        let peer = cred.assume_init();
        if peer.pid <= 0 || peer.uid == u32::MAX {
            return Err(Error::Io);
        }
        Ok(peer.uid)
    }
}
#[cfg(target_os = "macos")]
pub fn peer(stream: &UnixStream) -> Result<u32> {
    let (mut user, mut group) = (0, 0);
    // SAFETY: live socket and two writable outputs.
    if unsafe { libc::getpeereid(stream.as_raw_fd(), &mut user, &mut group) } != 0 {
        return Err(Error::Io);
    }
    Ok(user)
}
#[cfg(target_os = "macos")]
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
    #[cfg(target_os = "macos")]
    let limit = fd_limit()?;
    // SAFETY: end lives through spawn. Only async-signal-safe calls after fork.
    // Keep Rust's exec-error pipe usable until exec, when CLOEXEC closes it too.
    unsafe {
        command.pre_exec(move || {
            if libc::dup2(fd, 3) < 0 || libc::fcntl(3, libc::F_SETFD, 0) < 0 {
                return Err(io::Error::last_os_error());
            }
            // Cover even descriptors above a subsequently lowered RLIMIT_NOFILE.
            #[cfg(target_os = "linux")]
            if libc::syscall(
                libc::SYS_close_range,
                4u32,
                u32::MAX,
                libc::CLOSE_RANGE_CLOEXEC,
            ) != 0
            {
                return Err(io::Error::last_os_error());
            }
            #[cfg(target_os = "macos")]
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
    #[cfg(target_os = "linux")]
    {
        // ReadDir does not expose its descriptor. Keep the DIR handle until
        // all names have been copied, then close it before probing any fd.
        // SAFETY: the path is terminated. This thread exclusively owns entries
        // and reads each d_name before the next readdir call.
        unsafe {
            let entries = libc::opendir(c"/proc/self/fd".as_ptr());
            if entries.is_null() {
                return Err(io::Error::last_os_error().into());
            }
            let enumeration_fd = libc::dirfd(entries);
            let collected = (|| -> Result<()> {
                if enumeration_fd < 0 {
                    return Err(io::Error::last_os_error().into());
                }
                // Four inherited descriptors plus the directory itself.
                const MAX_ENTRIES: usize = 5;
                fds.try_reserve_exact(MAX_ENTRIES)
                    .map_err(|_| io::Error::from(io::ErrorKind::OutOfMemory))?;
                loop {
                    *libc::__errno_location() = 0;
                    let entry = libc::readdir(entries);
                    if entry.is_null() {
                        if *libc::__errno_location() != 0 {
                            return Err(io::Error::last_os_error().into());
                        }
                        return Ok(());
                    }
                    let name = CStr::from_ptr((*entry).d_name.as_ptr());
                    if name == c"." || name == c".." {
                        continue;
                    }
                    let fd = name
                        .to_str()
                        .ok()
                        .and_then(|s| s.parse::<i32>().ok())
                        .ok_or(Error::InvalidMessage)?;
                    if fds.len() >= MAX_ENTRIES {
                        return Err(Error::InvalidMessage);
                    }
                    fds.push(fd);
                }
            })();
            if libc::closedir(entries) != 0 {
                return Err(io::Error::last_os_error().into());
            }
            collected?;
            fds.retain(|&fd| fd != enumeration_fd);
        }
        for &fd in &fds {
            // SAFETY: F_GETFD only queries the descriptor number.
            if unsafe { libc::fcntl(fd, libc::F_GETFD) } < 0 {
                return Err(io::Error::last_os_error().into());
            }
        }
        fds.sort_unstable();
    }
    #[cfg(target_os = "macos")]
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
