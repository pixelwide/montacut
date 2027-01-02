use crate::projection::Projection;
use ErrorCode::*;
use montacut_protocol::*;
use serde_json::{Value, json};
use std::{
    fs::File,
    io::Read,
    os::unix::{
        fs::{MetadataExt, OpenOptionsExt},
        io::AsRawFd,
    },
    path::{Path, PathBuf},
    sync::Arc,
};

pub struct Document {
    file: File,
    path: PathBuf,
    disk_hash: [u8; 32],
    disk_len: u64,
    saved_hash: [u8; 32],
    pub(crate) raw: Value,
    pub view: Arc<Projection>,
}
impl Document {
    pub fn open(path: &str, current: Option<&Self>) -> Check<Option<Self>> {
        let path = Path::new(path);
        if !path.is_absolute() {
            return Err(InvalidArgument);
        }
        let resolved = path.canonicalize().map_err(|e| match e.kind() {
            std::io::ErrorKind::NotFound => EntityNotFound,
            std::io::ErrorKind::PermissionDenied => PermissionDenied,
            _ => InvalidArgument,
        })?;
        let file = File::options()
            .read(true)
            .custom_flags(libc::O_NONBLOCK | libc::O_NOFOLLOW)
            .open(&resolved)
            .map_err(|e| match e.kind() {
                std::io::ErrorKind::NotFound => EntityNotFound,
                std::io::ErrorKind::PermissionDenied => PermissionDenied,
                _ => InvalidArgument,
            })?;
        let meta = file.metadata().map_err(|_| InternalError)?;
        if !meta.is_file() {
            return Err(InvalidArgument);
        }
        if let Some(old) = current {
            let m = old.file.metadata().map_err(|_| InternalError)?;
            return if (m.dev(), m.ino()) == (meta.dev(), meta.ino()) {
                let (mut raw, _) = read_document(&file)?;
                resolve_sources(&mut raw, &resolved)?;
                Projection::new(&raw)?;
                Ok(None)
            } else {
                Err(Busy)
            };
        }
        let (mut raw, bytes) = read_document(&file)?;
        resolve_sources(&mut raw, &resolved)?;
        let view = Arc::new(Projection::new(&raw)?);
        // SAFETY: the descriptor stays open throughout the session.
        if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
            return Err(match std::io::Error::last_os_error().kind() {
                std::io::ErrorKind::WouldBlock => Busy,
                std::io::ErrorKind::PermissionDenied => PermissionDenied,
                _ => ProjectLocked,
            });
        }
        let locked = file.metadata().map_err(|_| InternalError)?;
        if (locked.len(), locked.mtime(), locked.mtime_nsec())
            != (meta.len(), meta.mtime(), meta.mtime_nsec())
        {
            return Err(Busy);
        }
        let saved_hash = sha256_bytes(&canonical(&raw)?);
        Ok(Some(Self {
            file,
            path: resolved,
            disk_hash: sha256_bytes(&bytes),
            disk_len: bytes.len() as u64,
            saved_hash,
            raw,
            view,
        }))
    }
    pub(crate) fn is_dirty(&self, raw: &Value) -> Check<bool> {
        Ok(sha256_bytes(&canonical(raw)?) != self.saved_hash)
    }

    pub(crate) fn save(&mut self) -> Check {
        self.write_to(self.path.clone())
    }

    pub(crate) fn save_as(&mut self, path: &Path) -> Check {
        if !path.is_absolute()
            || path
                .to_str()
                .is_none_or(|s| s.chars().any(char::is_control))
        {
            return Err(InvalidArgument);
        }
        if let Ok(meta) = std::fs::metadata(path) {
            let current = self.file.metadata().map_err(|_| InternalError)?;
            if (meta.dev(), meta.ino()) == (current.dev(), current.ino()) {
                return self.save();
            }
        }
        let parent = path
            .parent()
            .ok_or(InvalidArgument)?
            .canonicalize()
            .map_err(|e| io_code(&e))?;
        let target = parent.join(path.file_name().ok_or(InvalidArgument)?);
        self.write_to(target)
    }

    // Length and bytes are verified together, then length is rechecked, so a
    // file that grew after the metadata read cannot pass on a prefix hash.
    fn disk_unchanged(&self) -> bool {
        use std::os::unix::fs::FileExt;
        let Ok(meta) = self.file.metadata() else {
            return false;
        };
        if meta.len() != self.disk_len {
            return false;
        }
        let mut prior = vec![0; self.disk_len as usize];
        self.file.read_exact_at(&mut prior, 0).is_ok()
            && sha256_bytes(&prior) == self.disk_hash
            && self
                .file
                .metadata()
                .is_ok_and(|m| m.len() == self.disk_len)
    }

    // A single replacement path serves save and save-as. Keep the old descriptor
    // and saved hash until the new bytes, inode and exclusive lock are verified.
    fn write_to(&mut self, target: PathBuf) -> Check {
        use std::io::Write;
        let parent = target.parent().ok_or(InvalidArgument)?;
        let directory = File::open(parent).map_err(|e| io_code(&e))?;
        let saved_hash = sha256_bytes(&canonical(&self.raw)?);
        let mut disk = self.raw.clone();
        if let Some(media) = disk["media"].as_array_mut() {
            for item in media {
                if let Some(relative) = item["sourcePath"]
                    .as_str()
                    .and_then(|s| Path::new(s).strip_prefix(parent).ok())
                    .filter(|p| !p.as_os_str().is_empty())
                    .map(Path::to_owned)
                {
                    item["sourcePath"] = json!(relative);
                }
            }
        }
        let bytes = canonical(&disk)?;
        if bytes.len() > BOOTSTRAP_BYTES {
            return Err(BootstrapTooLarge);
        }
        let existing = match std::fs::symlink_metadata(&target) {
            Ok(meta) if meta.is_file() => Some(meta),
            Ok(_) => return Err(InvalidArgument),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
            Err(e) => return Err(io_code(&e)),
        };
        let current = self.file.metadata().map_err(|_| InternalError)?;
        let same = existing
            .as_ref()
            .is_some_and(|m| (m.dev(), m.ino()) == (current.dev(), current.ino()));
        if target == self.path && !same {
            return Err(Busy);
        }
        // Advisory locks do not prevent edits by other applications.
        if same && !self.disk_unchanged() {
            return Err(Busy);
        }
        // Respect another session's lock on an existing save-as destination too.
        let destination_lock = if existing.is_some() && !same {
            let file = File::options()
                .read(true)
                .custom_flags(libc::O_NONBLOCK | libc::O_NOFOLLOW)
                .open(&target)
                .map_err(|e| io_code(&e))?;
            lock(&file)?;
            let meta = file.metadata().map_err(|_| InternalError)?;
            let old = existing.as_ref().unwrap();
            if (meta.dev(), meta.ino()) != (old.dev(), old.ino()) {
                return Err(Busy);
            }
            Some(file)
        } else {
            None
        };
        let name = target.file_name().ok_or(InvalidArgument)?.to_string_lossy();
        let temp = parent.join(format!(
            ".{name}.montacut-save-{:?}",
            crate::bootstrap::uuid()
        ));
        let mut out = File::options()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&temp)
            .map_err(|e| io_code(&e))?;
        let written = out.write_all(&bytes).and_then(|_| out.sync_all());
        drop(out);
        if let Err(e) = written {
            discard_own_temp(&temp, parent, &name, &bytes);
            return Err(io_code(&e));
        }
        if same && !self.disk_unchanged() {
            discard_own_temp(&temp, parent, &name, &bytes);
            return Err(Busy);
        }
        // Fingerprint an explicit save-as destination under its lock, so
        // bytes changed by another application after this point are kept
        // as a conflict copy instead of being deleted with the displaced
        // file. Oversized or unreadable destinations get no fingerprint
        // and are always preserved.
        let destination_fingerprint = if existing.is_some() && !same {
            destination_lock.as_ref().and_then(|file| {
                use std::os::unix::fs::FileExt;
                let len = file.metadata().ok()?.len();
                if len > BOOTSTRAP_BYTES as u64 {
                    return None;
                }
                let mut content = vec![0; len as usize];
                file.read_exact_at(&mut content, 0).ok()?;
                Some((sha256_bytes(&content), len))
            })
        } else {
            None
        };
        // Swap, never overwrite: whatever sits at the target in the final
        // window lands at the temp path, where it is verified below and
        // restored if it is not the file this save expected. A new target
        // uses RENAME_EXCL so a file created in that window is preserved.
        let expected_inode = existing.as_ref().map(|m| (m.dev(), m.ino()));
        let placed = if existing.is_some() {
            rename_exchange(&temp, &target, RENAME_SWAP)
        } else {
            rename_exchange(&temp, &target, RENAME_EXCL)
        };
        if let Err(e) = placed {
            discard_own_temp(&temp, parent, &name, &bytes);
            return Err(if e.kind() == std::io::ErrorKind::AlreadyExists {
                Busy
            } else {
                io_code(&e)
            });
        }
        if let Some(expected) = expected_inode {
            let displaced_ok = std::fs::metadata(&temp)
                .map(|m| (m.dev(), m.ino()) == expected)
                .unwrap_or(false)
                && (!same || self.disk_unchanged());
            if !displaced_ok {
                let _ = rename_exchange(&temp, &target, RENAME_SWAP);
                discard_own_temp(&temp, parent, &name, &bytes);
                let _ = directory.sync_all();
                return Err(Busy);
            }
        }
        let replacement = (|| -> Check<File> {
            directory.sync_all().map_err(|e| io_code(&e))?;
            let file = File::options()
                .read(true)
                .write(true)
                .custom_flags(libc::O_NOFOLLOW)
                .open(&target)
                .map_err(|e| io_code(&e))?;
            lock(&file)?;
            let meta = file.metadata().map_err(|_| InternalError)?;
            let (_, readback) = read_document(&file)?;
            if readback != bytes
                || std::fs::metadata(&target).map(|m| (m.dev(), m.ino())).ok()
                    != Some((meta.dev(), meta.ino()))
            {
                return Err(Busy);
            }
            Ok(file)
        })();
        match replacement {
            Ok(file) => {
                if same {
                    retire_backup(&temp, parent, &name, self.disk_hash, self.disk_len);
                } else if existing.is_some() {
                    match destination_fingerprint {
                        Some((hash, len)) => {
                            retire_backup(&temp, parent, &name, hash, len)
                        }
                        None => discard_own_temp(&temp, parent, &name, &bytes),
                    }
                }
                self.file = file;
                self.path = target;
                self.disk_hash = sha256_bytes(&bytes);
                self.disk_len = bytes.len() as u64;
                self.saved_hash = saved_hash;
                let _ = directory.sync_all();
                Ok(())
            }
            Err(code) => {
                if existing.is_some() {
                    // Swap the displaced file back; if that fails it stays
                    // preserved at the temp path rather than being deleted.
                    if rename_exchange(&temp, &target, RENAME_SWAP).is_ok() {
                        discard_own_temp(&temp, parent, &name, &bytes);
                    }
                } else {
                    discard_own_temp(&target, parent, &name, &bytes);
                }
                let _ = directory.sync_all();
                Err(code)
            }
        }
    }

    pub fn rebuild(&mut self) -> Check {
        let mut rebuilt = Projection::new(&self.raw)?;
        rebuilt.0[0]["dirty"] = self.view.0[0]["dirty"].clone();
        self.view = Arc::new(rebuilt);
        Ok(())
    }
    pub fn media_generation(&self) -> Generation {
        Generation(
            self.raw["media"]
                .as_array()
                .unwrap()
                .iter()
                .filter_map(|m| m["generation"].as_u64())
                .max()
                .unwrap_or(0),
        )
    }
    pub fn id(&self) -> &Value {
        &self.raw["projectId"]
    }
}
fn lock(file: &File) -> Check {
    // SAFETY: the caller retains this descriptor for the lifetime of the lock.
    if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
        return Err(match std::io::Error::last_os_error().kind() {
            std::io::ErrorKind::WouldBlock => Busy,
            _ => ProjectLocked,
        });
    }
    Ok(())
}

fn resolve_sources(raw: &mut Value, project: &Path) -> Check {
    let parent = project.parent().ok_or(InvalidArgument)?;
    if let Some(media) = raw["media"].as_array_mut() {
        for item in media {
            if let Some(source) = item["sourcePath"].as_str() {
                if !Path::new(source).is_absolute() {
                    let absolute = parent.join(source);
                    item["sourcePath"] = json!(absolute);
                }
            }
        }
    }
    Ok(())
}

#[cfg(target_os = "linux")]
const RENAME_SWAP: u32 = libc::RENAME_EXCHANGE;
#[cfg(target_os = "linux")]
const RENAME_EXCL: u32 = libc::RENAME_NOREPLACE;
#[cfg(target_os = "macos")]
const RENAME_SWAP: u32 = 0x0000_0002;
#[cfg(target_os = "macos")]
const RENAME_EXCL: u32 = 0x0000_0004;

fn rename_exchange(from: &Path, to: &Path, flags: u32) -> std::io::Result<()> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    #[cfg(target_os = "macos")]
    unsafe extern "C" {
        #[link_name = "renameatx_np"]
        fn rename_atomic(
            fromfd: libc::c_int,
            from: *const libc::c_char,
            tofd: libc::c_int,
            to: *const libc::c_char,
            flags: u32,
        ) -> libc::c_int;
    }
    let invalid = || std::io::Error::from_raw_os_error(libc::EINVAL);
    let from = CString::new(from.as_os_str().as_bytes()).map_err(|_| invalid())?;
    let to = CString::new(to.as_os_str().as_bytes()).map_err(|_| invalid())?;
    // SAFETY: both paths are NUL-terminated C strings for the call.
    let rc = unsafe {
        #[cfg(target_os = "linux")]
        use libc::renameat2 as rename_atomic;
        rename_atomic(
            libc::AT_FDCWD,
            from.as_ptr(),
            libc::AT_FDCWD,
            to.as_ptr(),
            flags,
        )
    };
    if rc == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

// Only delete the temp path when it still holds our own bytes. If a race
// put someone else's file there, preserve it as a conflict copy instead.
fn discard_own_temp(temp: &Path, parent: &Path, name: &str, bytes: &[u8]) {
    match std::fs::read(temp) {
        Ok(content) if content == bytes => {
            let _ = std::fs::remove_file(temp);
        }
        Ok(_) => {
            let conflict = parent.join(format!(
                ".{name}.montacut-conflict-{:?}",
                crate::bootstrap::uuid()
            ));
            let _ = std::fs::rename(temp, conflict);
        }
        Err(_) => {}
    }
}

// A writer holding the replaced inode can still change it after the
// post-replacement check. Never delete a backup whose bytes moved: keep it
// beside the project as a conflict copy instead of losing those bytes.
fn retire_backup(backup: &Path, parent: &Path, name: &str, hash: [u8; 32], len: u64) {
    match std::fs::read(backup) {
        Ok(prior) if prior.len() as u64 == len && sha256_bytes(&prior) == hash => {
            let _ = std::fs::remove_file(backup);
        }
        Ok(_) => {
            let conflict = parent.join(format!(
                ".{name}.montacut-conflict-{:?}",
                crate::bootstrap::uuid()
            ));
            let _ = std::fs::rename(backup, conflict);
        }
        Err(_) => {}
    }
}

pub fn heartbeat(identity: &crate::Identity, seq: u64, revision: u64, blocked: bool) -> Value {
    json!({"type":"session.heartbeat","sessionId":identity.session_id,"sessionGeneration":identity.session_generation,"latestSequence":Sequence(seq),"revision":Revision(revision),"changesBlocked":blocked})
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::connection::cases::{Fixture, document};
    #[test]
    fn reopen_preserves_marker_offset_and_cut() {
        let dir = Fixture::new();
        let path = dir.0.join("doc");
        std::fs::write(&path, canonical(&document()).unwrap()).unwrap();
        let mut doc = Document::open(path.to_str().unwrap(), None).unwrap().unwrap();
        doc.raw["markers"][0] = json!({"id":"a","frame":17,"label":"입장"});
        doc.raw["tracks"][0]["locked"] = json!(true);
        doc.raw["tracks"][0]["mute"] = json!(true);
        doc.raw["clips"][0] = json!({"id":"c","trackId":"t","mediaId":"m",
            "audioGain":-3.5,"audioMuted":true,"startFrame":12,"startOffsetSamples":-240,"sourceStart":7,
            "sourceEnd":37,"durationFrames":30});
        doc.rebuild().unwrap();
        doc.save().unwrap();
        let expected = doc.raw.clone();
        drop(doc);
        let resumed = Document::open(path.to_str().unwrap(), None).unwrap().unwrap();
        assert_eq!(resumed.raw, expected);
        assert_eq!(resumed.view.0[0]["dirty"], false);
        assert!(!resumed.is_dirty(&resumed.raw).unwrap());
    }

    #[test]
    fn save_rejects_external_damage_or_replacement() {
        for replace in [false, true] {
            let dir = Fixture::new();
            let path = dir.0.join("doc");
            std::fs::write(&path, canonical(&document()).unwrap()).unwrap();
            let mut doc = Document::open(path.to_str().unwrap(), None).unwrap().unwrap();
            doc.raw["name"] = json!("edited");
            if replace {
                std::fs::rename(&path, dir.0.join("prior")).unwrap();
            }
            std::fs::write(&path, b"{").unwrap();
            assert_eq!(doc.save(), Err(Busy), "replace={replace}");
            assert_eq!(std::fs::read(&path).unwrap(), b"{");
            assert!(doc.is_dirty(&doc.raw).unwrap());
            drop(doc);
            assert!(Document::open(path.to_str().unwrap(), None).is_err());
        }
    }

    #[test]
    fn save_rejects_appended_bytes_and_allows_repeated_saves() {
        use std::io::Write;
        let dir = Fixture::new();
        let path = dir.0.join("doc");
        std::fs::write(&path, canonical(&document()).unwrap()).unwrap();
        let mut doc = Document::open(path.to_str().unwrap(), None).unwrap().unwrap();
        doc.raw["name"] = json!("first");
        doc.save().unwrap();
        doc.raw["name"] = json!("second");
        doc.save().unwrap();
        let other = dir.0.join("other");
        doc.save_as(&other).unwrap();
        doc.raw["name"] = json!("third");
        doc.save().unwrap();
        let saved = std::fs::read(&other).unwrap();
        let mut external = File::options().append(true).open(&other).unwrap();
        external.write_all(b" ").unwrap();
        drop(external);
        doc.raw["name"] = json!("fourth");
        assert_eq!(doc.save(), Err(Busy));
        let mut expected = saved;
        expected.push(b' ');
        assert_eq!(std::fs::read(&other).unwrap(), expected);
        assert!(doc.is_dirty(&doc.raw).unwrap());
    }

    #[test]
    fn retire_backup_preserves_changed_bytes_as_conflict_copy() {
        let dir = Fixture::new();
        let backup = dir.0.join(".doc.montacut-backup-test");
        std::fs::write(&backup, b"original").unwrap();
        retire_backup(
            &backup,
            &dir.0,
            "doc",
            sha256_bytes(b"original"),
            b"original".len() as u64,
        );
        assert!(!backup.exists());
        std::fs::write(&backup, b"original plus external").unwrap();
        retire_backup(
            &backup,
            &dir.0,
            "doc",
            sha256_bytes(b"original"),
            b"original".len() as u64,
        );
        assert!(!backup.exists());
        let conflicts: Vec<_> = std::fs::read_dir(&dir.0)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().contains("montacut-conflict"))
            .collect();
        assert_eq!(conflicts.len(), 1);
        assert_eq!(
            std::fs::read(conflicts[0].path()).unwrap(),
            b"original plus external"
        );
    }

    #[test]
    fn rename_exchange_swaps_and_refuses_to_overwrite() {
        let dir = Fixture::new();
        let a = dir.0.join("a");
        let b = dir.0.join("b");
        std::fs::write(&a, b"aaa").unwrap();
        std::fs::write(&b, b"bbb").unwrap();
        rename_exchange(&a, &b, RENAME_SWAP).unwrap();
        assert_eq!(std::fs::read(&a).unwrap(), b"bbb");
        assert_eq!(std::fs::read(&b).unwrap(), b"aaa");
        let err = rename_exchange(&a, &b, RENAME_EXCL).unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::AlreadyExists);
        assert_eq!(std::fs::read(&a).unwrap(), b"bbb");
        assert_eq!(std::fs::read(&b).unwrap(), b"aaa");
        let c = dir.0.join("c");
        rename_exchange(&a, &c, RENAME_EXCL).unwrap();
        assert!(!a.exists());
        assert_eq!(std::fs::read(&c).unwrap(), b"bbb");
    }

    #[test]
    fn discard_own_temp_preserves_unexpected_bytes() {
        let dir = Fixture::new();
        let temp = dir.0.join(".doc.montacut-save-test");
        std::fs::write(&temp, b"ours").unwrap();
        discard_own_temp(&temp, &dir.0, "doc", b"ours");
        assert!(!temp.exists());
        std::fs::write(&temp, b"someone else").unwrap();
        discard_own_temp(&temp, &dir.0, "doc", b"ours");
        assert!(!temp.exists());
        let conflicts: Vec<_> = std::fs::read_dir(&dir.0)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().contains("montacut-conflict"))
            .collect();
        assert_eq!(conflicts.len(), 1);
        assert_eq!(std::fs::read(conflicts[0].path()).unwrap(), b"someone else");
    }

    #[test]
    fn save_as_over_existing_file_leaves_no_conflict_copy() {
        let dir = Fixture::new();
        let path = dir.0.join("doc");
        std::fs::write(&path, canonical(&document()).unwrap()).unwrap();
        let mut doc = Document::open(path.to_str().unwrap(), None).unwrap().unwrap();
        let other = dir.0.join("other");
        std::fs::write(&other, b"old destination").unwrap();
        doc.raw["name"] = json!("moved");
        doc.save_as(&other).unwrap();
        assert!(std::fs::read(&other).unwrap().windows(5).any(|w| w == b"moved"));
        doc.raw["name"] = json!("again");
        doc.save().unwrap();
        let leftovers: Vec<_> = std::fs::read_dir(&dir.0)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| {
                let n = e.file_name().to_string_lossy().into_owned();
                n.contains("montacut-conflict") || n.contains("montacut-save")
            })
            .collect();
        assert!(leftovers.is_empty(), "{leftovers:?}");
    }

    #[test]
    fn failed_save_preserves_original_and_dirty_state() {
        let mut dir = Fixture::new();
        let p = dir.0.join("doc");
        let original = canonical(&document()).unwrap();
        std::fs::write(&p, &original).unwrap();
        let mut doc = Document::open(p.to_str().unwrap(), None).unwrap().unwrap();
        doc.raw["name"] = json!("changed");
        assert!(doc.is_dirty(&doc.raw).unwrap());
        let moved = dir.0.with_extension("moved");
        std::fs::rename(&dir.0, &moved).unwrap();
        dir.0 = moved.clone();
        assert_eq!(doc.save(), Err(InternalError));
        assert!(doc.is_dirty(&doc.raw).unwrap());
        assert_eq!(std::fs::read(moved.join("doc")).unwrap(), original);
    }

    #[test]
    fn relative_sources_open_clean_and_round_trip_without_hash_drift() {
        let dir = Fixture::new();
        let source = dir.0.join("original.json");
        let folder = dir.0.join(" copy ");
        std::fs::create_dir(&folder).unwrap();
        let target = folder.join(" copy.json ");
        let mut raw = document();
        raw["mediaPipeline"] = json!("cpu-mp4-v1");
        raw["media"][0] = json!({"id":"m","name":"movie.mp4","type":"video",
            "durationFrames":90,"sourcePath":"video/ movie.mp4\n","frameRateNum":30,"frameRateDen":1});
        raw["clips"][0] = json!({"id":"c","trackId":"t","mediaId":"m","startFrame":0,
            "durationFrames":60,"sourceStart":0,"sourceEnd":60});
        let original = canonical(&raw).unwrap();
        std::fs::write(&source, &original).unwrap();
        let mut doc = Document::open(source.to_str().unwrap(), None)
            .unwrap()
            .unwrap();
        assert_eq!(
            doc.raw["media"][0]["sourcePath"],
            json!(dir.0.join("video/ movie.mp4\n"))
        );
        assert!(!doc.is_dirty(&doc.raw).unwrap());
        assert_eq!(doc.view.0[0]["dirty"], false);
        let saved = doc.raw.clone();
        let rejected = folder.join(" copy.json\n");
        assert_eq!(doc.save_as(&rejected), Err(InvalidArgument));
        assert!(!rejected.exists());
        assert_eq!(doc.raw, saved);
        doc.save_as(&target).unwrap();
        assert_eq!(std::fs::read(&source).unwrap(), original);
        let disk: Value = serde_json::from_slice(&std::fs::read(&target).unwrap()).unwrap();
        assert_eq!(disk["media"][0]["sourcePath"], saved["media"][0]["sourcePath"]);
        assert!(!doc.is_dirty(&doc.raw).unwrap());
        doc.raw["clips"][0]["durationFrames"] = json!(30);
        doc.raw["clips"][0]["sourceEnd"] = json!(30);
        assert!(doc.is_dirty(&doc.raw).unwrap());
        doc.raw = saved.clone();
        assert!(!doc.is_dirty(&doc.raw).unwrap());
        doc.save().unwrap();
        drop(doc);
        let reopened = Document::open(target.to_str().unwrap(), None)
            .unwrap()
            .unwrap();
        assert_eq!(reopened.raw, saved);
        assert!(!reopened.is_dirty(&reopened.raw).unwrap());
    }

    #[test]
    fn save_as_same_inode_and_locked_destination() {
        let dir = Fixture::new();
        let source = dir.0.join("original.json");
        let alias = dir.0.join("alias.json");
        let target = dir.0.join("target.json");
        let original = canonical(&document()).unwrap();
        std::fs::write(&source, &original).unwrap();
        std::fs::hard_link(&source, &alias).unwrap();
        std::fs::write(&target, &original).unwrap();
        let mut doc = Document::open(source.to_str().unwrap(), None)
            .unwrap()
            .unwrap();
        doc.raw["name"] = json!("edited");
        doc.save_as(&alias).unwrap();
        assert_eq!(doc.path, source);
        assert!(!doc.is_dirty(&doc.raw).unwrap());
        assert_ne!(std::fs::read(&source).unwrap(), original);
        let _locked = Document::open(target.to_str().unwrap(), None)
            .unwrap()
            .unwrap();
        doc.raw["name"] = json!("again");
        let prior_source = std::fs::read(&source).unwrap();
        assert_eq!(doc.save_as(&target), Err(Busy));
        assert!(doc.is_dirty(&doc.raw).unwrap());
        assert_eq!(std::fs::read(&target).unwrap(), original);
        assert_eq!(std::fs::read(&source).unwrap(), prior_source);
        assert_eq!(doc.path, source);
    }

    #[test]
    fn preserve_and_lock() {
        let dir = Fixture::new();
        let p = dir.0.join("doc");
        let path = p.to_str().unwrap();
        let v = document();
        std::fs::write(&p, canonical(&v).unwrap()).unwrap();
        let doc = Document::open(path, None).unwrap().unwrap();
        assert_eq!(doc.raw, v);
        assert!(!json!(doc.view.0).to_string().contains("hidden-value"));
        let alias = dir.0.join("link");
        std::os::unix::fs::symlink(&p, &alias).unwrap();
        let hard = dir.0.join("hard");
        std::fs::hard_link(&p, &hard).unwrap();
        for link in [&alias, &hard, &p] {
            assert_eq!(
                Document::open(link.to_str().unwrap(), None).err(),
                Some(Busy)
            )
        }
        drop(doc);
        assert!(Document::open(path, None).is_ok());
        for bytes in [
            br#"{"id":1,"id":2}"#.as_slice(),
            b"{}{}",
            b"{}",
            b"[]",
            &[123, 255, 125],
        ] {
            std::fs::write(&p, bytes).unwrap();
            assert!(Document::open(path, None).is_err())
        }
    }
}

pub(crate) fn read_document(file: &File) -> Check<(Value, Vec<u8>)> {
    let meta = file.metadata().map_err(|_| InternalError)?;
    if !meta.is_file() {
        return Err(InvalidArgument);
    }
    if meta.len() > BOOTSTRAP_BYTES as u64 {
        return Err(BootstrapTooLarge);
    }
    let mut bytes = Vec::new();
    (&file)
        .take(BOOTSTRAP_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| InternalError)?;
    MessageKind::Snapshot.check(bytes.len())?;
    let after = file.metadata().map_err(|_| InternalError)?;
    if meta.len() != bytes.len() as u64
        || meta.mtime() != after.mtime()
        || meta.mtime_nsec() != after.mtime_nsec()
        || after.len() != meta.len()
    {
        return Err(Busy);
    }
    let raw: Value = decode(&bytes)?;
    Ok((raw, bytes))
}

fn io_code(error: &std::io::Error) -> ErrorCode {
    match error.kind() {
        std::io::ErrorKind::PermissionDenied => PermissionDenied,
        std::io::ErrorKind::WouldBlock => Busy,
        _ => InternalError,
    }
}
