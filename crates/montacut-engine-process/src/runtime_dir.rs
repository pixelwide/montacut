use crate::{Error, Result, sys};

use std::{
    ffi::{CStr, CString},
    fs::{self, File},
    os::unix::{
        fs::{DirBuilderExt, MetadataExt, OpenOptionsExt, PermissionsExt},
        net::UnixListener,
    },
    path::{Path, PathBuf},
};

pub const NAMES: [&CStr; 2] = [c"control.sock", c"frame.sock"];
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Identity(pub u64, pub u64);
fn inspect(dir: &File, name: &CStr, kind: libc::mode_t) -> Result<Identity> {
    let s = sys::stat(dir, name)?;
    if s.st_mode & libc::S_IFMT != kind || s.st_uid != sys::uid() {
        return Err(Error::UnsafePath);
    }
    Ok(Identity(s.st_dev as u64, s.st_ino))
}
fn open(path: &Path, private: bool) -> Result<File> {
    let meta = path.symlink_metadata()?;
    if !path.is_absolute()
        || !meta.is_dir()
        || meta.uid() != sys::uid()
        || (if private {
            meta.mode() & 0o7777 != 0o700
        } else {
            meta.mode() & 0o022 != 0
        })
        || path.canonicalize()?.as_os_str() != path.as_os_str()
    {
        return Err(Error::UnsafePath);
    }
    let file = File::options()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
        .open(path)?;
    let actual = file.metadata()?;
    if (actual.dev(), actual.ino()) != (meta.dev(), meta.ino()) {
        return Err(Error::UnsafePath);
    }
    Ok(file)
}
pub fn paths(path: &Path) -> Result<[PathBuf; 2]> {
    let paths = NAMES.map(|s| path.join(s.to_str().unwrap()));
    if paths
        .iter()
        .any(|p| p.as_os_str().len() >= SOCKET_PATH_LIMIT || p.to_str().is_none())
    {
        return Err(Error::UnsafePath);
    }
    Ok(paths)
}
pub struct Runtime {
    pub path: PathBuf,
    parent: File,
    name: CString,
    dir: File,
    id: Identity,
    pub sockets: [Option<Identity>; 2],
}
/// Longest socket path macOS accepts in `sun_path`, including the NUL.
const SOCKET_PATH_LIMIT: usize = 104;

/// A base directory is usable for sockets only if every socket path built
/// under it fits the OS limit. This is an invariant of the runtime
/// directory itself, so it is checked here rather than left to callers:
/// an app installed under a long path must not change whether the engine
/// can start.
fn fits_socket_limit(base: &Path) -> bool {
    // Worst case name is the 16-hex-digit random directory name.
    paths(&base.join("0123456789abcdef")).is_ok()
}

/// The per-user directory the engine allocates its runtime directory in.
///
/// Socket paths have a hard OS length limit and must live in a private,
/// canonical, user-owned directory. Deriving that location from the app
/// bundle or the caller's working directory makes engine startup depend
/// on the install path length, so the engine owns this choice instead:
/// the OS per-user temporary directory when it satisfies the invariants,
/// otherwise a private directory under `/private/tmp`.
pub(crate) fn default_base() -> Result<PathBuf> {
    let tmp = std::env::temp_dir();
    if let Ok(canonical) = tmp.canonicalize() {
        if fits_socket_limit(&canonical) && open(&canonical, false).is_ok() {
            return Ok(canonical);
        }
    }
    let base = PathBuf::from(format!("/private/tmp/montacut-{}", sys::uid()));
    match fs::DirBuilder::new()
        .mode(0o700)
        .create(&base)
    {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
        Err(e) => return Err(e.into()),
    }
    // Reject a pre-existing entry we do not own or that is not private:
    // `open` enforces ownership, mode, and canonical form.
    open(&base, true)?;
    if !fits_socket_limit(&base) {
        return Err(Error::UnsafePath);
    }
    Ok(base)
}

/// Whether `path` is a private (0700), user-owned, canonical directory.
/// This is the trust boundary for directories the engine writes into.
pub(crate) fn is_private_dir(path: &Path) -> bool {
    open(path, true).is_ok()
}

impl Runtime {
    /// Allocate a runtime directory in the engine-owned default location.
    /// Production callers use this so startup never depends on where the
    /// app happens to be installed or launched from.
    pub fn create_default(fixed: Option<&str>) -> Result<Self> {
        Self::create(&default_base()?, fixed)
    }

    pub fn create(base: &Path, fixed: Option<&str>) -> Result<Self> {
        let parent = open(base, false)?;
        for _ in 0..16 {
            let name = fixed
                .map(str::to_owned)
                .unwrap_or_else(|| format!("{:016x}", u64::from_be_bytes(sys::random())));
            if name.is_empty() || name.contains('/') || matches!(name.as_str(), "." | "..") {
                return Err(Error::UnsafePath);
            }
            let path = base.join(&name);
            paths(&path)?;
            let name = CString::new(name).map_err(|_| Error::UnsafePath)?;
            if let Err(err) = sys::create(&parent, &name) {
                if err.kind() == std::io::ErrorKind::AlreadyExists && fixed.is_none() {
                    continue;
                }
                return Err(err.into());
            }
            let id = inspect(&parent, &name, libc::S_IFDIR)?;
            let dir = open(&path, true)?;
            let runtime = Self {
                path,
                parent,
                name,
                dir,
                id,
                sockets: [None; 2],
            };
            runtime.verify()?;
            return Ok(runtime);
        }
        Err(Error::Collision)
    }
    pub fn attach(path: PathBuf) -> Result<Self> {
        let parent = open(path.parent().ok_or(Error::UnsafePath)?, false)?;
        let name = CString::new(
            path.file_name()
                .ok_or(Error::UnsafePath)?
                .as_encoded_bytes(),
        )
        .map_err(|_| Error::UnsafePath)?;
        let dir = open(&path, true)?;
        let id = inspect(&parent, &name, libc::S_IFDIR)?;
        let runtime = Self {
            path,
            parent,
            name,
            dir,
            id,
            sockets: [None; 2],
        };
        runtime.verify()?;
        Ok(runtime)
    }
    fn verify(&self) -> Result<()> {
        let m = self.dir.metadata()?;
        if self.id != Identity(m.dev(), m.ino())
            || inspect(&self.parent, &self.name, libc::S_IFDIR)? != self.id
        {
            return Err(Error::UnsafePath);
        }
        Ok(())
    }
    pub fn bind(&mut self, i: usize) -> Result<UnixListener> {
        sys::enter(&self.dir)?;
        let name = NAMES[i];
        match sys::stat(&self.dir, name) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
            _ => return Err(Error::Collision),
        }
        let path = Path::new(name.to_str().unwrap());
        let listener = UnixListener::bind(path).map_err(|e| {
            if e.raw_os_error() == Some(libc::EPERM) {
                Error::BindDenied
            } else {
                e.into()
            }
        })?;
        self.sockets[i] = Some(inspect(&self.dir, name, libc::S_IFSOCK)?);
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
        self.check(i)?;
        listener.set_nonblocking(true)?;
        Ok(listener)
    }
    pub fn check(&self, i: usize) -> Result<()> {
        self.verify()?;
        let name = NAMES[i];
        if Some(inspect(&self.dir, name, libc::S_IFSOCK)?) != self.sockets[i]
            || sys::stat(&self.dir, name)?.st_mode & 0o7777 != 0o600
        {
            return Err(Error::UnsafePath);
        }
        Ok(())
    }
    pub fn cleanup(&mut self, parent: bool) -> Result<()> {
        self.verify().map_err(|_| Error::Cleanup)?;
        let mut result = Ok(());
        for (i, name) in NAMES.iter().enumerate() {
            if let Some(id) = self.sockets[i] {
                match inspect(&self.dir, name, libc::S_IFSOCK) {
                    Ok(actual) if id == actual => {
                        if sys::remove(&self.dir, name, false).is_err() {
                            result = Err(Error::Cleanup)
                        }
                    }
                    Err(_)
                        if sys::stat(&self.dir, name)
                            .is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound) =>
                    {
                        ()
                    }
                    _ => result = Err(Error::Cleanup),
                }
            }
        }
        if parent {
            self.verify().map_err(|_| Error::Cleanup)?;
            sys::remove(&self.parent, &self.name, true)?
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn held_directory_and_unexpected_entry() {
        let base = std::env::temp_dir().canonicalize().unwrap();
        let mut runtime = Runtime::create(&base, None).unwrap();
        let old = runtime.path.clone();
        let moved = old.with_extension("held");
        fs::rename(&old, &moved).unwrap();
        fs::create_dir(&old).unwrap();
        assert_eq!(runtime.cleanup(true), Err(Error::Cleanup));
        assert!(old.is_dir() && moved.is_dir());
        fs::remove_dir(&old).unwrap();
        fs::rename(&moved, &old).unwrap();
        let extra = old.join("keep");
        fs::write(&extra, b"keep").unwrap();
        assert_eq!(runtime.cleanup(true), Err(Error::Cleanup));
        assert_eq!(fs::read(&extra).unwrap(), b"keep");
        fs::remove_file(extra).unwrap();
        runtime.cleanup(true).unwrap();
        assert!(!old.exists());
    }

    #[test]
    fn default_base_always_fits_socket_limit() {
        // Regression: engine startup used to derive the runtime directory
        // from the app install path, so a long install path pushed socket
        // paths past the OS limit and startup failed with UnsafePath.
        let base = default_base().unwrap();
        assert!(fits_socket_limit(&base));
        let mut runtime = Runtime::create_default(None).unwrap();
        for path in paths(&runtime.path).unwrap() {
            assert!(path.as_os_str().len() < SOCKET_PATH_LIMIT);
        }
        runtime.cleanup(true).unwrap();
    }

    #[test]
    fn long_explicit_base_is_still_rejected() {
        let base = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join("x".repeat(80));
        fs::create_dir(&base).unwrap();
        assert_eq!(
            Runtime::create(&base, None).err(),
            Some(Error::UnsafePath)
        );
        fs::remove_dir(&base).unwrap();
    }
}
