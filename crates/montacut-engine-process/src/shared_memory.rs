use libc::*;
use std::{
    ffi::CString,
    io,
    os::fd::{AsRawFd, FromRawFd, OwnedFd},
    ptr::NonNull,
    sync::atomic::AtomicU64,
};
pub(crate) const PAGE: usize = 16384;
pub(crate) struct Mapping {
    addr: NonNull<u8>,
    len: usize,
}
impl Drop for Mapping {
    fn drop(&mut self) {
        // SAFETY: this object owns exactly one successful mapping.
        unsafe {
            munmap(self.addr.as_ptr().cast(), self.len);
        }
    }
}
fn failure() -> io::Error {
    io::ErrorKind::InvalidData.into()
}
#[cfg(test)]
pub(crate) static FILE_FIXTURE: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);
impl Mapping {
    fn map(fd: &OwnedFd, len: usize, prot: i32) -> io::Result<Self> {
        // SAFETY: descriptor remains live through mmap. Caller has sized or verified it.
        unsafe {
            let p = mmap(
                std::ptr::null_mut(),
                len,
                prot,
                MAP_SHARED,
                fd.as_raw_fd(),
                0,
            );
            if p == MAP_FAILED {
                return Err(io::Error::last_os_error());
            }
            Ok(Self {
                addr: NonNull::new(p.cast()).ok_or_else(failure)?,
                len,
            })
        }
    }
    pub fn allocate(len: usize) -> io::Result<(Self, OwnedFd)> {
        #[cfg(test)]
        if FILE_FIXTURE.load(std::sync::atomic::Ordering::Relaxed) {
            return Self::fixture(len);
        }
        Self::posix(len)
    }
    #[cfg(test)]
    fn fixture(len: usize) -> io::Result<(Self, OwnedFd)> {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../tmp")
            .join(format!(
                "f1-{:032x}",
                u128::from_be_bytes(crate::sys::random())
            ));
        use std::os::unix::fs::OpenOptionsExt;
        let f = std::fs::OpenOptions::new()
            .create_new(true)
            .mode(0o600)
            .read(true)
            .write(true)
            .open(&path)?;
        let ro = std::fs::File::open(&path);
        std::fs::remove_file(path)?;
        let ro = ro?;
        f.set_len(len as u64)?;
        return Ok((
            Self::map(&f.into(), len, PROT_READ | PROT_WRITE)?,
            ro.into(),
        ));
    }
    pub(crate) fn posix(len: usize) -> io::Result<(Self, OwnedFd)> {
        // 25 base-36 characters give >128 bits. Rejection sampling avoids modulo bias.
        let mut name = String::from("/");
        while name.len() < 26 {
            for n in crate::sys::random::<32>() {
                if n < 252 {
                    name.push(char::from_digit((n % 36) as u32, 36).unwrap())
                }
                if name.len() == 26 {
                    break;
                }
            }
        }
        let name = CString::new(name).unwrap();
        // SAFETY: short NUL-terminated exclusive name. Unlink even if the RO open fails.
        unsafe {
            let fd = shm_open(name.as_ptr(), O_CREAT | O_EXCL | O_RDWR, 0o600 as c_uint);
            if fd < 0 {
                return Err(io::Error::last_os_error());
            }
            let rw = OwnedFd::from_raw_fd(fd);
            let reader = shm_open(name.as_ptr(), O_RDONLY, 0 as c_uint);
            let failed = loop {
                if shm_unlink(name.as_ptr()) == 0 {
                    break false;
                }
                if io::Error::last_os_error().kind() != io::ErrorKind::Interrupted {
                    break true;
                }
            };
            if reader < 0 {
                return Err(failure());
            }
            let ro = OwnedFd::from_raw_fd(reader);
            if failed
                || fcntl(fd, F_SETFD, FD_CLOEXEC) < 0
                || fcntl(reader, F_SETFD, FD_CLOEXEC) < 0
                || ftruncate(fd, len as off_t) != 0
            {
                return Err(failure());
            }
            Ok((Self::map(&rw, len, PROT_READ | PROT_WRITE)?, ro))
        }
    }
    pub fn readonly(file: &OwnedFd, len: usize) -> io::Result<Self> {
        let fd = file.as_raw_fd();
        // SAFETY: fstat initializes st on success. All lengths are derived from layout().
        unsafe {
            let mut st: stat = std::mem::zeroed();
            if fstat(fd, &mut st) != 0 {
                return Err(failure());
            }
            // Darwin POSIX shm can report just permission bits and a VM-rounded length.
            let regular = st.st_mode & S_IFMT == S_IFREG
                && st.st_size == len as off_t
                && st.st_nlink == 0
                && st.st_mode & 0o077 == 0;
            let page = sysconf(_SC_PAGESIZE);
            let shm = page > 0
                && st.st_mode & S_IFMT == 0
                && st.st_mode & 0o777 == 0o600
                && (st.st_size == len as off_t
                    || st.st_size == len.next_multiple_of(page as usize) as off_t);
            let flags = fcntl(fd, F_GETFD);
            let access = fcntl(fd, F_GETFL);
            if !(regular || shm)
                || st.st_uid != crate::sys::uid()
                || access < 0
                || access & O_ACCMODE != O_RDONLY
                || flags < 0
                || flags & FD_CLOEXEC == 0
            {
                return Err(failure());
            }
        }
        Self::map(file, len, PROT_READ)
    }
    pub fn signal(&self, index: usize) -> &AtomicU64 {
        assert!(index < 3 && self.len == PAGE);
        // SAFETY: mmap is page aligned; only naturally aligned atomic words occupy this page.
        unsafe { &*self.addr.as_ptr().cast::<AtomicU64>().add(index) }
    }
    // SAFETY: caller must hold WRITING exclusively and own the engine RW mapping.
    pub unsafe fn writer(&mut self) -> &mut [u8] {
        unsafe { std::slice::from_raw_parts_mut(self.addr.as_ptr(), self.len) }
    }
    // SAFETY: caller holds the acquired lease for this exact buffer until the borrow ends.
    pub unsafe fn reader(&self) -> &[u8] {
        unsafe { std::slice::from_raw_parts(self.addr.as_ptr(), self.len) }
    }
}
#[test]
fn read_only() {
    let (mut writer, ro) = Mapping::posix(PAGE).unwrap();
    let view = Mapping::readonly(&ro, PAGE).unwrap();
    assert!(Mapping::map(&ro, PAGE, PROT_READ | PROT_WRITE).is_err());
    assert!(Mapping::readonly(&ro, PAGE + 1).is_err());
    unsafe {
        writer.writer()[3] = 55;
        assert_eq!(view.reader()[3], 55)
    }
}

#[test]
fn fixture_rights_and_lengths() {
    for _ in 0..100 {
        let (_, file) = Mapping::fixture(PAGE).unwrap();
        Mapping::readonly(&file, PAGE).unwrap();
        assert!(Mapping::readonly(&file, PAGE + 1).is_err());
        assert!(Mapping::map(&file, PAGE, PROT_READ | PROT_WRITE).is_err());
        let unrelated = std::fs::File::open("/dev/null").unwrap();
        assert!(Mapping::readonly(&unrelated.into(), PAGE).is_err());
    }
}
