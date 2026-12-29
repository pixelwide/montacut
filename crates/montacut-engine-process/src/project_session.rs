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
                let (raw, _) = read_document(&file)?;
                Projection::new(&raw)?;
                Ok(None)
            } else {
                Err(Busy)
            };
        }
        let (raw, _) = read_document(&file)?;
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
        use std::io::Write;
        let bytes = canonical(&self.raw)?;
        if bytes.len() > BOOTSTRAP_BYTES {
            return Err(BootstrapTooLarge);
        }
        let parent = self.path.parent().ok_or(InvalidArgument)?;
        let name = self
            .path
            .file_name()
            .ok_or(InvalidArgument)?
            .to_string_lossy();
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
        let write_result = out.write_all(&bytes).and_then(|_| out.sync_all());
        drop(out);
        if let Err(e) = write_result {
            let _ = std::fs::remove_file(&temp);
            return Err(io_code(&e));
        }
        if let Err(e) = std::fs::hard_link(&self.path, &backup) {
            let _ = std::fs::remove_file(&temp);
            return Err(io_code(&e));
        }
        if let Err(e) = std::fs::rename(&temp, &self.path) {
            let _ = std::fs::remove_file(&temp);
            let _ = std::fs::remove_file(&backup);
            return Err(io_code(&e));
        }
        let dir_sync = File::open(parent).and_then(|dir| dir.sync_all());
        if let Err(e) = dir_sync {
            let _ = std::fs::rename(&backup, &self.path);
            let _ = File::open(parent).and_then(|dir| dir.sync_all());
            let _ = std::fs::remove_file(&temp);
            return Err(io_code(&e));
        }
        let replacement = File::options()
            .read(true)
            .write(true)
            .custom_flags(libc::O_NOFOLLOW)
            .open(&self.path);
        let replacement = match replacement {
            Ok(file) => file,
            Err(e) => {
                let _ = std::fs::rename(&backup, &self.path);
                let _ = File::open(parent).and_then(|dir| dir.sync_all());
                return Err(io_code(&e));
            }
        };
        // SAFETY: replacement remains open while its exclusive lock is installed.
        if unsafe { libc::flock(replacement.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
            let e = std::io::Error::last_os_error();
            let _ = std::fs::rename(&backup, &self.path);
            let _ = File::open(parent).and_then(|dir| dir.sync_all());
            return Err(if e.kind() == std::io::ErrorKind::WouldBlock {
                Busy
            } else {
                ProjectLocked
            });
        }
        let meta = replacement.metadata().map_err(|_| InternalError)?;
        let (readback, _) = match read_document(&replacement) {
            Ok(readback) => readback,
            Err(code) => {
                let _ = std::fs::rename(&backup, &self.path);
                let _ = File::open(parent).and_then(|dir| dir.sync_all());
                return Err(code);
            }
        };
        if sha256_bytes(&canonical(&readback)?) != sha256_bytes(&bytes)
            || std::fs::metadata(&self.path)
                .map(|m| (m.dev(), m.ino()))
                .ok()
                != Some((meta.dev(), meta.ino()))
        {
            let _ = std::fs::rename(&backup, &self.path);
            let _ = File::open(parent).and_then(|dir| dir.sync_all());
            return Err(Busy);
        }
        self.file = replacement;
        self.saved_hash = sha256_bytes(&bytes);
        let _ = std::fs::remove_file(&backup);
        let _ = File::open(parent).and_then(|dir| dir.sync_all());
        Ok(())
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
