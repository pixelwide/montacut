use crate::{Error, Result, sys};

use std::{
    ffi::{CStr, CString},
    fs::{self, File},
    os::unix::{
        fs::{MetadataExt, OpenOptionsExt, PermissionsExt},
        net::UnixListener,
    },
    path::{Path, PathBuf},
};

pub const NAMES: [&CStr; 2] = [c"control.sock", c"frame.sock"];
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Identity(pub u64, pub u64);
fn inspect(dir: &File, name: &CStr, kind: u16) -> Result<Identity> {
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
        .any(|p| p.as_os_str().len() >= 104 || p.to_str().is_none())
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
impl Runtime {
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
        let base = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../tmp")
            .canonicalize()
            .unwrap();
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
}
