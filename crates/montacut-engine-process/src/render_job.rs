//! Synthetic, bounded output. Only the control-loop owner can publish.
use crate::conversion_service::{Identity, identity, name, open_at, parent, reference, vacant};
use montacut_protocol::{Check, ErrorCode::*, Uuid, sha256};
use serde_json::{Value, json};
use std::{
    ffi::CString,
    fs::File,
    io::{Read, Write},
    os::fd::AsRawFd,
    path::{Path, PathBuf},
};

pub const MAX_UNITS: u64 = 65536;
pub const UNIT: u64 = 32;
pub const CHUNK: u64 = 128;
const MARGIN: u64 = 1024 * 1024;

fn space(dir: &File, bytes: u64, available: Option<u64>) -> Check {
    let free = if let Some(n) = available {
        n
    } else {
        let mut stat = std::mem::MaybeUninit::uninit();
        // SAFETY: the held descriptor and output storage are live.
        if unsafe { libc::fstatvfs(dir.as_raw_fd(), stat.as_mut_ptr()) } != 0 {
            return Err(SaveFailed);
        }
        let s = unsafe { stat.assume_init() };
        (s.f_bavail as u64).saturating_mul(s.f_frsize as u64)
    };
    if free < bytes + MARGIN {
        return Err(SaveFailed);
    }
    Ok(())
}
fn locked(file: &File) -> bool {
    // SAFETY: nonblocking advisory lock on an owned descriptor.
    unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) == 0 }
}
// Publish only a locked inode. Closing an unpublished descriptor reclaims it
// even on lock failure, without ever unlinking a competing creator's record.
#[cfg(target_os = "linux")]
fn create_journal(dir: &File, record: &CString, acquire: impl FnOnce(&File) -> bool) -> Check<File> {
    use std::os::fd::FromRawFd;

    // SAFETY: the directory is held and O_TMPFILE receives a creation mode.
    let fd = unsafe {
        libc::openat(
            dir.as_raw_fd(),
            c".".as_ptr(),
            libc::O_TMPFILE | libc::O_RDWR | libc::O_CLOEXEC,
            0o600 as libc::mode_t,
        )
    };
    if fd < 0 {
        return Err(SaveFailed);
    }
    // SAFETY: openat returned a fresh owned descriptor.
    let file = unsafe { File::from_raw_fd(fd) };
    if !acquire(&file) {
        return Err(SaveFailed);
    }
    let source = CString::new(format!("/proc/self/fd/{fd}")).unwrap();
    // SAFETY: both descriptors and names remain live. linkat never replaces a record.
    if unsafe {
        libc::linkat(
            libc::AT_FDCWD,
            source.as_ptr(),
            dir.as_raw_fd(),
            record.as_ptr(),
            libc::AT_SYMLINK_FOLLOW,
        )
    } != 0 {
        return Err(SaveFailed);
    }
    Ok(file)
}

fn remove_owned(dir: &File, n: &CString, id: Identity) -> Check {
    let st = crate::sys::stat(dir, n).map_err(|_| SaveFailed)?;
    if (st.st_dev as u64, st.st_ino) != id || st.st_mode & libc::S_IFMT != libc::S_IFREG {
        return Err(SaveFailed);
    }
    crate::sys::remove(dir, n, false).map_err(|_| SaveFailed)
}

type Prepared = Check<([u8; 32], String)>;
pub struct Output {
    snapshot: Option<(
        montacut_protocol::Revision,
        std::sync::Arc<crate::projection::Projection>,
    )>,
    worker: Option<std::thread::JoinHandle<Prepared>>,
    digest: Option<String>,
    path: PathBuf,
    dir: File,
    leaf: CString,
    temp: CString,
    root: File,
    journal: File,
    record: CString,
    retired: bool,
    file: Option<File>,
    seed: [u8; 32],
    pub size: u64,
}
impl Output {
    pub fn bind(
        root: &Path,
        id: &Uuid,
        dest: &str,
        units: u64,
        revision: u64,
        available: Option<u64>,
    ) -> Check<Self> {
        if !(1..=MAX_UNITS).contains(&units) {
            return Err(InvalidArgument);
        }
        let path = reference(dest)?;
        let relative = path.strip_prefix(root).map_err(|_| PermissionDenied)?;
        let dir = parent(path)?;
        let leaf = name(path)?;
        if leaf.as_bytes().starts_with(b".m06-") {
            return Err(InvalidArgument);
        }
        vacant(&dir, &leaf)?;
        space(&dir, units * UNIT, available)?;
        let root = parent(&root.join("placeholder"))?;
        let tag = json!(id);
        let tag = tag.as_str().unwrap();
        let record = CString::new(format!(".m06-{tag}.journal")).unwrap();
        #[cfg(target_os = "macos")]
        let journal = open_at(
            &root,
            &record,
            libc::O_CREAT | libc::O_EXCL | libc::O_RDWR | libc::O_EXLOCK,
        )?;
        #[cfg(target_os = "linux")]
        let journal = create_journal(&root, &record, locked)?;
        let mut out = Self {
            snapshot: None,
            worker: None,
            digest: None,
            path: path.into(),
            dir,
            leaf,
            temp: CString::new(format!(".m06-{tag}.part")).unwrap(),
            root,
            journal,
            record,
            retired: false,
            file: None,
            seed: [0; 32],
            size: units * UNIT,
        };
        let data = json!({"jobId":id,"revision":revision.to_string(),"units":units.to_string(),"parent":relative.parent().ok_or(InvalidArgument)?,"dir":identity(&out.dir)?});
        writeln!(out.journal, "{data}")
            .and_then(|_| out.journal.sync_all())
            .and_then(|_| out.root.sync_all())
            .map_err(|_| SaveFailed)?;
        Ok(out)
    }
    #[cfg(test)]
    pub fn simulate_crash(mut self) {
        // Release the held files without executing normal cleanup.
        self.file = None;
        self.retired = true;
    }
    #[cfg(test)]
    pub fn fixture_seed(&mut self) {
        self.seed = [17; 32]
    }
    pub fn freeze(
        &mut self,
        revision: montacut_protocol::Revision,
        view: std::sync::Arc<crate::projection::Projection>,
    ) {
        self.snapshot = Some((revision, view));
    }
    // The worker receives immutable data only. File ownership and publication
    // stay on the control thread, including when a cancellation is pending.
    pub fn prepare(&mut self) -> Check<bool> {
        if let Some((revision, view)) = self.snapshot.take() {
            let frames = (self.size / UNIT) as usize;
            self.worker = Some(
                std::thread::Builder::new()
                    .spawn(move || {
                        let seed = montacut_protocol::sha256_bytes(&montacut_protocol::canonical(
                            &(revision, &view.0),
                        )?);
                        Ok((seed, sha256(&seed.repeat(frames))))
                    })
                    .map_err(|_| SaveFailed)?,
            );
            return Ok(false);
        }
        if let Some(worker) = &self.worker {
            if !worker.is_finished() {
                return Ok(false);
            }
            let (seed, digest) = self
                .worker
                .take()
                .unwrap()
                .join()
                .map_err(|_| SaveFailed)??;
            self.seed = seed;
            self.digest = Some(digest);
        }
        Ok(true)
    }
    pub fn preparing(&self) -> bool {
        self.worker.as_ref().is_some_and(|w| !w.is_finished())
    }
    pub fn started(&self) -> bool {
        self.file.is_some()
    }
    pub fn write_chunk(&mut self, n: u64) -> Check {
        if self.file.is_none() {
            self.file = Some(open_at(
                &self.dir,
                &self.temp,
                libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL,
            )?);
            let inode = identity(self.file.as_ref().unwrap())?;
            writeln!(self.journal, "{}", json!(inode))
                .and_then(|_| self.journal.sync_all())
                .map_err(|_| SaveFailed)?;
        }
        let f = self.file.as_mut().unwrap();
        space(&self.dir, n * UNIT, None)?;
        f.write_all(&self.seed.repeat(n as usize))
            .map_err(|_| SaveFailed)
    }
    pub fn publish(&self) -> Check<Value> {
        // Prepare the reply before linkat. Nothing fallible can reclassify
        // a visible, complete file as a failed or cancelled publication.
        #[cfg(test)]
        let digest = self
            .digest
            .clone()
            .unwrap_or_else(|| sha256(&self.seed.repeat((self.size / UNIT) as usize)));
        #[cfg(not(test))]
        let digest = self.digest.as_ref().ok_or(SaveFailed)?;
        let result = json!({"name":self.leaf.to_str().unwrap(),"size":self.size.to_string(),"digest":digest});
        let file = self.file.as_ref().ok_or(SaveFailed)?;
        file.sync_all().map_err(|_| SaveFailed)?;
        if identity(&parent(&self.path)?)? != identity(&self.dir)?
            || identity(&open_at(&self.dir, &self.temp, libc::O_RDONLY)?)? != identity(file)?
            || file.metadata().map_err(|_| SaveFailed)?.len() != self.size
        {
            return Err(SaveFailed);
        }
        vacant(&self.dir, &self.leaf)?;
        let fd = self.dir.as_raw_fd();
        // SAFETY: held directory, two validated component names. This is the commit point.
        if unsafe { libc::linkat(fd, self.temp.as_ptr(), fd, self.leaf.as_ptr(), 0) } != 0 {
            return Err(SaveFailed);
        }
        Ok(result)
    }
    pub fn clean(&mut self) -> Check {
        if self.retired {
            return Ok(());
        }
        if let Some(f) = &self.file {
            remove_owned(&self.dir, &self.temp, identity(f)?)?;
            self.file = None;
            self.dir.sync_all().map_err(|_| SaveFailed)?;
        }
        remove_owned(&self.root, &self.record, identity(&self.journal)?)?;
        self.retired = true;
        self.root.sync_all().map_err(|_| SaveFailed)
    }
}
impl Drop for Output {
    fn drop(&mut self) {
        let _ = self.clean();
    }
}

// Scan only the supplied fixture directory. Never trust a journal as a path.
pub fn recover(root: &Path) -> Vec<(Uuid, bool, u64, u64)> {
    let mut found = vec![];
    let Ok(dir) = parent(&root.join("placeholder")) else {
        return found;
    };
    let Ok(entries) = root.read_dir() else {
        return found;
    };
    for entry in entries.flatten() {
        let Ok(n) = entry.file_name().into_string() else {
            continue;
        };
        let Some(s) = n
            .strip_prefix(".m06-")
            .and_then(|x| x.strip_suffix(".journal"))
        else {
            continue;
        };
        let Ok(id) = serde_json::from_value::<Uuid>(json!(s)) else {
            continue;
        };
        let Ok(record) = CString::new(n.as_bytes()) else {
            continue;
        };
        if !crate::sys::stat(&dir, &record).is_ok_and(|s| {
            s.st_mode & libc::S_IFMT == libc::S_IFREG
                && s.st_uid == crate::sys::uid()
                && s.st_mode & 0o077 == 0
        }) {
            continue;
        }
        let Ok(mut f) = open_at(&dir, &record, libc::O_RDWR) else {
            continue;
        };
        if !locked(&f)
            || !f.metadata().is_ok_and(|m| {
                m.is_file() && m.len() <= 16384 && std::os::unix::fs::MetadataExt::nlink(&m) == 1
            })
        {
            continue;
        }
        let mut data = String::new();
        if (&mut f).take(16385).read_to_string(&mut data).is_err() || data.len() > 16384 {
            continue;
        }
        let mut lines = data.lines();
        let Ok(v) = serde_json::from_str::<Value>(lines.next().unwrap_or("")) else {
            continue;
        };
        if v["jobId"] != json!(id) {
            continue;
        }
        let Some(rel) = v["parent"].as_str() else {
            continue;
        };
        if Path::new(rel)
            .components()
            .any(|p| !matches!(p, std::path::Component::Normal(_)))
        {
            continue;
        }
        let mut cleanup = || -> Check {
            let d = parent(&root.join(rel).join("placeholder"))?;
            if json!(identity(&d)?) != v["dir"] {
                return Err(SaveFailed);
            }
            let tag = s;
            let temp = CString::new(format!(".m06-{tag}.part")).unwrap();
            if !crate::sys::stat(&d, &temp).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
            {
                let inode = serde_json::from_str(lines.next().ok_or(SaveFailed)?)
                    .map_err(|_| SaveFailed)?;
                remove_owned(&d, &temp, inode)?;
                d.sync_all().map_err(|_| SaveFailed)?;
            }
            remove_owned(&dir, &record, identity(&f)?)
        };
        let frames = v["units"]
            .as_str()
            .and_then(|n| n.parse::<u64>().ok())
            .filter(|n| *n <= MAX_UNITS)
            .unwrap_or(0);
        let rev = v["revision"]
            .as_str()
            .and_then(|n| n.parse::<u64>().ok())
            .unwrap_or_default();
        found.push((id, cleanup().is_ok(), rev, frames));
    }
    found
}

#[cfg(all(test, target_os = "linux"))]
#[test]
fn journal_contention_leaves_no_orphan_or_replacement() {
    use std::os::unix::fs::MetadataExt;

    let path = std::env::temp_dir().join(format!("montacut-lock-{}", std::process::id()));
    std::fs::create_dir(&path).unwrap();
    let dir = File::open(&path).unwrap();
    let record = CString::new("test.journal").unwrap();
    let result = create_journal(&dir, &record, |file| {
        let rival = File::open(format!("/proc/self/fd/{}", file.as_raw_fd())).unwrap();
        assert!(locked(&rival));
        assert!(!locked(file));
        assert_eq!(file.metadata().unwrap().nlink(), 0);
        false
    });
    assert!(result.is_err());
    assert_eq!(path.read_dir().unwrap().count(), 0);

    let owner = create_journal(&dir, &record, locked).unwrap();
    assert!(create_journal(&dir, &record, locked).is_err());
    let existing = open_at(&dir, &record, libc::O_RDWR).unwrap();
    assert_eq!(identity(&owner).unwrap(), identity(&existing).unwrap());
    assert!(!locked(&existing));
    drop(owner);
    assert!(locked(&existing));
    std::fs::remove_file(path.join("test.journal")).unwrap();
    std::fs::remove_dir(path).unwrap();
}
