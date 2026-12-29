//! Stream framing: only the first byte of an offer may carry rights.
use libc::*;
use std::{
    io,
    os::{
        fd::{AsRawFd, FromRawFd, OwnedFd},
        unix::net::UnixStream,
    },
};

fn invalid() -> io::Error {
    io::ErrorKind::InvalidData.into()
}

pub(crate) fn send(s: &UnixStream, bytes: &[u8], files: &[OwnedFd]) -> io::Result<usize> {
    if files.len() > 20 {
        return Err(invalid());
    }
    let mut control = [0usize; 16];
    let mut part = iovec {
        iov_base: bytes.as_ptr().cast_mut().cast(),
        iov_len: bytes.len(),
    };
    let len = std::mem::size_of_val(files) as u32;
    // SAFETY: aligned ancillary storage, one bounded rights record, live borrowed descriptors.
    unsafe {
        let mut msg: msghdr = std::mem::zeroed();
        msg.msg_iov = &mut part;
        msg.msg_iovlen = 1;
        msg.msg_control = control.as_mut_ptr().cast();
        msg.msg_controllen = CMSG_SPACE(len) as _;
        assert!(msg.msg_controllen as usize <= size_of_val(&control));
        let h = CMSG_FIRSTHDR(&msg);
        (*h).cmsg_level = SOL_SOCKET;
        (*h).cmsg_type = SCM_RIGHTS;
        (*h).cmsg_len = CMSG_LEN(len) as _;
        for (i, f) in files.iter().enumerate() {
            CMSG_DATA(h)
                .cast::<i32>()
                .add(i)
                .write_unaligned(f.as_raw_fd())
        }
        let n = sendmsg(s.as_raw_fd(), &msg, 0);
        if n < 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(n as usize)
    }
}

pub(crate) fn recv(
    s: &UnixStream,
    bytes: &mut [u8],
    offer: bool,
) -> io::Result<(usize, Vec<OwnedFd>)> {
    recv_checked(s, bytes, offer, 0)
}
fn recv_checked(
    s: &UnixStream,
    bytes: &mut [u8],
    offer: bool,
    extra_flags: i32,
) -> io::Result<(usize, Vec<OwnedFd>)> {
    // Full-size storage even on non-offers: a short control buffer can leak
    // unreported descriptors on Darwin. Adopt everything before rejecting.
    let mut control = [0usize; 512];
    let mut part = iovec {
        iov_base: bytes.as_mut_ptr().cast(),
        iov_len: bytes.len(),
    };
    let mut files = Vec::new();
    // SAFETY: recvmsg initializes control records. Adopt every delivered fd before
    // checking truncation or framing, so all error exits drop the entire set.
    unsafe {
        let mut msg: msghdr = std::mem::zeroed();
        msg.msg_iov = &mut part;
        msg.msg_iovlen = 1;
        msg.msg_control = control.as_mut_ptr().cast();
        msg.msg_controllen = size_of_val(&control) as _;
        #[cfg(target_os = "macos")]
        let flags = 0;
        #[cfg(not(target_os = "macos"))]
        let flags = MSG_CMSG_CLOEXEC;
        let n = recvmsg(s.as_raw_fd(), &mut msg, flags);
        if n < 0 {
            return Err(io::Error::last_os_error());
        }
        let mut bad = (msg.msg_flags | extra_flags) & MSG_CTRUNC != 0;
        let mut h = CMSG_FIRSTHDR(&msg);
        while !h.is_null() {
            if (*h).cmsg_level != SOL_SOCKET || (*h).cmsg_type != SCM_RIGHTS {
                bad = true
            } else {
                let available = (msg.msg_controllen as usize)
                    .saturating_sub(h as usize - msg.msg_control as usize);
                let length = (*h).cmsg_len as usize;
                bad |= length > available
                    || length < CMSG_LEN(0) as usize
                    || (length - CMSG_LEN(0) as usize) % 4 != 0;
                let len = length.min(available).saturating_sub(CMSG_LEN(0) as usize);
                for i in 0..len / 4 {
                    let fd = CMSG_DATA(h).cast::<i32>().add(i).read_unaligned();
                    files.push(OwnedFd::from_raw_fd(fd));
                    bad |= fcntl(fd, F_SETFD, FD_CLOEXEC) < 0;
                }
            }
            h = CMSG_NXTHDR(&msg, h);
        }
        if bad
            || files.len()
                != if offer && n > 0 && bytes[0] == 3 {
                    4
                } else {
                    0
                }
        {
            return Err(invalid());
        }
        Ok((n as usize, files))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    #[test]
    fn boundaries() {
        let (mut a, mut b) = UnixStream::pair().unwrap();

        let original = OwnedFd::from(
            std::fs::File::open(
                std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("examples/pattern.json"),
            )
            .unwrap(),
        );
        // Count just this probe inode so concurrently running socket tests are irrelevant.
        let references = || {
            // SAFETY: fstat fills both records before use. Invalid numbers are ignored.
            unsafe {
                let mut probe: stat = std::mem::zeroed();
                assert_eq!(fstat(original.as_raw_fd(), &mut probe), 0);
                (0..1024)
                    .filter(|n| {
                        let mut st: stat = std::mem::zeroed();
                        fstat(*n, &mut st) == 0
                            && (st.st_dev, st.st_ino) == (probe.st_dev, probe.st_ino)
                    })
                    .count()
            }
        };
        let before = references();
        let fd = || original.try_clone().unwrap();
        for _ in 0..100 {
            let too_many: Vec<_> = (0..12).map(|_| fd()).collect();
            // Never ask Darwin to truncate SCM_RIGHTS: it can install FDs
            // which cannot be discovered through the truncated cmsg. Inject
            // the kernel flag *after* receiving a complete set instead.
            send(&a, &[3], &too_many[..4]).unwrap();
            assert!(recv_checked(&b, &mut [0], true, MSG_CTRUNC).is_err());
            drop(too_many);
            for count in [0, 1, 3, 4, 5, 20] {
                let files: Vec<_> = (0..count).map(|_| fd()).collect();
                a.write_all(&[1]).unwrap();
                send(&a, &[3, 42], &files).unwrap();
                let mut byte = [0];
                assert_eq!(recv(&b, &mut byte, true).unwrap().0, 1);
                assert_eq!(byte, [1]);
                let got = recv(&b, &mut byte, true);
                assert_eq!(got.is_ok(), count == 4);
                b.read_exact(&mut byte).unwrap();
                assert_eq!(byte, [42]);
                send(&a, &[1], &files).unwrap();
                assert_eq!(recv(&b, &mut byte, true).is_ok(), count == 0);
            }
        }
        assert_eq!(references(), before);
    }
}
