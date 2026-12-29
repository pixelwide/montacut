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
        let (mut raw, _) = read_document(&file)?;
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
        // Respect another session's lock on an existing save-as destination too.
        let _destination_lock = if existing.is_some() && !same {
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
        let backup = parent.join(format!(
            ".{name}.montacut-backup-{:?}",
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
            let _ = std::fs::remove_file(&temp);
            return Err(io_code(&e));
        }
        if existing.is_some() {
            if let Err(e) = std::fs::hard_link(&target, &backup) {
                let _ = std::fs::remove_file(&temp);
                return Err(io_code(&e));
            }
        }
        if let Err(e) = std::fs::rename(&temp, &target) {
            let _ = std::fs::remove_file(&temp);
            let _ = std::fs::remove_file(&backup);
            return Err(io_code(&e));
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
                self.file = file;
                self.path = target;
                self.saved_hash = saved_hash;
                let _ = std::fs::remove_file(&backup);
                let _ = directory.sync_all();
                Ok(())
            }
            Err(code) => {
                if existing.is_some() {
                    let _ = std::fs::rename(&backup, &target);
                } else {
                    let _ = std::fs::remove_file(&target);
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

pub fn heartbeat(identity: &crate::Identity, seq: u64, revision: u64, blocked: bool) -> Value {
    json!({"type":"session.heartbeat","sessionId":identity.session_id,"sessionGeneration":identity.session_generation,"latestSequence":Sequence(seq),"revision":Revision(revision),"changesBlocked":blocked})
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::connection::cases::{Fixture, document};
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
        let target = dir.0.join("copy.json");
        let mut raw = document();
        raw["mediaPipeline"] = json!("cpu-mp4-v1");
        raw["media"][0] = json!({"id":"m","name":"movie.mp4","type":"video",
            "durationFrames":90,"sourcePath":"video/movie.mp4","frameRateNum":30,"frameRateDen":1});
        raw["clips"][0] = json!({"id":"c","trackId":"t","mediaId":"m","startFrame":0,
            "durationFrames":60,"sourceStart":0,"sourceEnd":60});
        let original = canonical(&raw).unwrap();
        std::fs::write(&source, &original).unwrap();
        let mut doc = Document::open(source.to_str().unwrap(), None)
            .unwrap()
            .unwrap();
        assert_eq!(
            doc.raw["media"][0]["sourcePath"],
            json!(dir.0.join("video/movie.mp4"))
        );
        assert!(!doc.is_dirty(&doc.raw).unwrap());
        assert_eq!(doc.view.0[0]["dirty"], false);
        let saved = doc.raw.clone();
        doc.save_as(&target).unwrap();
        assert_eq!(std::fs::read(&source).unwrap(), original);
        let disk: Value = serde_json::from_slice(&std::fs::read(&target).unwrap()).unwrap();
        assert_eq!(disk["media"][0]["sourcePath"], "video/movie.mp4");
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
