//! One authenticated owner per engine. No path is serialized into a result or ledger entry.
use crate::{
    auth::field, bootstrap::uuid, command_ledger::Ledger, project_session::read_document,
    projection::Projection,
};
use ErrorCode::*;
use montacut_protocol::*;
use serde_json::{Value, json};
use std::{
    ffi::{CStr, CString},
    fs::File,
    io::{self, Write},
    os::unix::{
        fs::{MetadataExt, OpenOptionsExt},
        io::{AsRawFd, FromRawFd},
    },
    path::{Path, PathBuf},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

fn require(ok: bool) -> Check {
    if ok { Ok(()) } else { Err(InvalidArgument) }
}
const TTL: Duration = Duration::from_secs(300);
pub(crate) type Identity = (u64, u64);
pub(crate) fn identity(file: &File) -> Check<Identity> {
    let m = file.metadata().map_err(|_| ConsentInvalidated)?;
    Ok((m.dev(), m.ino()))
}
pub(crate) fn reference(s: &str) -> Check<&Path> {
    let p = Path::new(s);
    require(
        p.is_absolute()
            && s.len() <= 4096
            && !s.contains(['\0', '\\'])
            && !s.ends_with('/')
            && !s.split('/').skip(1).any(|x| matches!(x, "" | "." | "..")),
    )?;
    Ok(p)
}
fn binding(v: &Value) -> Check<(&str, &Path)> {
    let hash = v["sourceDigest"].as_str().ok_or(InvalidArgument)?;
    require(
        hash.len() == 64
            && hash
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)),
    )?;
    Ok((
        hash,
        reference(v["destinationRef"].as_str().ok_or(InvalidArgument)?)?,
    ))
}
pub(crate) fn parent(p: &Path) -> Check<File> {
    let dir = p.parent().ok_or(InvalidArgument)?;
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tmp");
    require(root.symlink_metadata().is_ok_and(|m| m.is_dir()))?;
    let root = root.canonicalize().map_err(|_| PermissionDenied)?;
    let relative = dir.strip_prefix(&root).map_err(|_| PermissionDenied)?;
    let mut current = File::options()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
        .open(root)
        .map_err(|_| InvalidArgument)?;
    for part in relative.iter() {
        let n = CString::new(part.as_encoded_bytes()).map_err(|_| InvalidArgument)?;
        current = open_at(&current, &n, libc::O_RDONLY | libc::O_DIRECTORY)
            .map_err(|_| InvalidArgument)?;
    }
    Ok(current)
}
pub(crate) fn name(p: &Path) -> Check<CString> {
    let n = p
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or(InvalidArgument)?;
    require(n.len() <= 255 && !n.contains(".."))?;
    CString::new(n).map_err(|_| InvalidArgument)
}
pub(crate) fn open_at(dir: &File, n: &CStr, flags: i32) -> Check<File> {
    // SAFETY: live directory and NUL-terminated single component. Mode is promoted for varargs.
    let fd = unsafe {
        libc::openat(
            dir.as_raw_fd(),
            n.as_ptr(),
            flags | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC,
            0o600 as libc::c_int,
        )
    };
    if fd < 0 {
        return Err(if flags & libc::O_CREAT != 0 {
            SaveFailed
        } else {
            ConsentInvalidated
        });
    }
    // SAFETY: openat returned a new owned descriptor.
    Ok(unsafe { File::from_raw_fd(fd) })
}
pub(crate) fn vacant(dir: &File, n: &CStr) -> Check {
    match crate::sys::stat(dir, n) {
        Ok(_) => return Err(DestinationExists),
        Err(e) if e.kind() == io::ErrorKind::NotFound => (),
        Err(_) => return Err(SaveFailed),
    }
    Ok(())
}
struct Source {
    path: PathBuf,
    file: File,
    digest: String,
    generations: Vec<String>,
    project: String,
}
impl Source {
    fn inspect(path: &Path) -> Check<Self> {
        let dir = parent(path)?;
        let file = open_at(&dir, &name(path)?, libc::O_RDONLY)?;
        let meta = file.metadata().map_err(|_| InvalidArgument)?;
        require(meta.is_file() && meta.nlink() == 1)?;
        let (raw, bytes) = read_document(&file)?;
        match Projection::new(&raw) {
            Err(SchemaConversionRequired) => (),
            Ok(_) => return Err(InvalidArgument),
            Err(e) => return Err(e),
        }
        require(
            raw["syntheticFixture"] == true
                && raw.get("sourceProjectId").is_none()
                && raw.get("requiredFeatures").is_none(),
        )?;
        let project = raw["projectId"]
            .as_str()
            .filter(|s| {
                !s.is_empty()
                    && s.len() <= 256
                    && !s.contains(['/', '\\'])
                    && !s.starts_with("file:")
            })
            .ok_or(InvalidArgument)?
            .to_owned();
        let digest = sha256(&bytes);
        Ok(Self {
            path: path.into(),
            file,
            digest,
            generations: vec![],
            project,
        })
    }
    fn verify(&self) -> Check<Vec<u8>> {
        let check = || -> Check<Vec<u8>> {
            let dir = parent(&self.path)?;
            let file = open_at(&dir, &name(&self.path)?, libc::O_RDONLY)?;
            require(file.metadata().map_err(|_| ConsentInvalidated)?.nlink() == 1)?;
            require(identity(&self.file)? == identity(&file)?)?;
            let (_, bytes) = read_document(&file)?;
            require(sha256(&bytes) == self.digest && self.generations.is_empty())?;
            Ok(bytes)
        };
        check().map_err(|_| ConsentInvalidated)
    }
}
struct Destination {
    path: PathBuf,
    dir: File,
    leaf: CString,
    id: Uuid,
}
impl Destination {
    fn bind(path: &Path) -> Check<Self> {
        let dir = parent(path)?;
        let leaf = name(path)?;
        vacant(&dir, &leaf)?;
        Ok(Self {
            path: path.into(),
            dir,
            leaf,
            id: uuid(),
        })
    }
    fn verify(&self) -> Check {
        if parent(&self.path).and_then(|f| identity(&f)).ok() != Some(identity(&self.dir)?) {
            return Err(ConsentInvalidated);
        }
        vacant(&self.dir, &self.leaf)
    }
}
struct Proposal {
    owner: Uuid,
    id: Uuid,
    source: Source,
    until: Instant,
    consent: Option<Destination>,
}
#[derive(Default)]
pub(crate) struct Service {
    active: Option<Proposal>,
    #[cfg(test)]
    offset: Duration,
    #[cfg(test)]
    hook: Option<Box<dyn FnMut(Stage) -> Check + Send>>,
    #[cfg(test)]
    limit: Option<u64>,
    #[cfg(test)]
    calls: usize,
}
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
enum Stage {
    Inspected,
    Approved,
    Writing,
    Validating,
    BeforeLink,
    Published,
}
impl Service {
    fn now(&self) -> Instant {
        #[cfg(test)]
        return Instant::now() + self.offset;
        #[cfg(not(test))]
        Instant::now()
    }
    fn stage(&mut self, _stage: Stage) -> Check {
        #[cfg(test)]
        if let Some(h) = &mut self.hook {
            h(_stage)?
        }
        Ok(())
    }
    fn take(&mut self, owner: &Uuid, v: &Value) -> Check<Proposal> {
        let id: Uuid = field(v, "conversionId")?;
        let p = self.active.take().ok_or(ConsentInvalidated)?;
        if &p.owner != owner || p.id != id || self.now() >= p.until {
            return Err(ConsentInvalidated);
        }
        Ok(p)
    }
    pub(crate) fn handle(
        &mut self,
        owner: &Uuid,
        v: &Value,
        ledger: &mut Ledger,
        busy: bool,
    ) -> Check<Value> {
        let request: UuidV7 = field(v, "requestId")?;
        let size = v.as_object().ok_or(InvalidArgument)?.len();
        let expires = || -> Check<String> {
            Ok((SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_err(|_| InternalError)?
                .as_millis()
                + TTL.as_millis())
            .to_string())
        };
        match v["type"].as_str() {
            Some("project.inspect") => {
                require(size == 3)?;
                self.active = None;
                let source =
                    Source::inspect(reference(v["sourceRef"].as_str().ok_or(InvalidArgument)?)?)?;
                let id = uuid();
                let out = json!({"type":"conversion.proposed","requestId":request,"code":SchemaConversionRequired,"conversionId":id,"sourceProjectId":source.project,"sourceSchemaVersion":"0.2.0","targetSchemaVersion":"0.2.1","sourceDigest":source.digest,"expiresAt":expires()?});
                self.stage(Stage::Inspected)?;
                self.active = Some(Proposal {
                    owner: owner.clone(),
                    id,
                    source,
                    until: self.now() + TTL,
                    consent: None,
                });
                Ok(out)
            }
            Some("conversion.decline") => {
                require(size == 3)?;
                self.take(owner, v)?;
                Ok(json!({"type":"conversion.declined","requestId":request}))
            }
            Some("conversion.consent") => {
                require(size == 5)?;
                let mut p = self.take(owner, v)?;
                let (hash, path) = binding(v)?;
                if p.consent.is_some() || hash != p.source.digest {
                    return Err(ConsentInvalidated);
                }
                p.source.verify()?;
                let d = Destination::bind(path)?;
                let out = json!({"type":"conversion.consented","requestId":request,"consentId":d.id,"expiresAt":expires()?});
                self.stage(Stage::Approved)?;
                p.until = self.now() + TTL;
                p.consent = Some(d);
                self.active = Some(p);
                Ok(out)
            }
            Some("conversion.apply") => {
                let id: UuidV7 = field(v, "commandId")?;
                let mut body = v.clone();
                body.as_object_mut().unwrap().remove("requestId");
                // Use the full wire semantics, even for a malformed first delivery.
                let hash = digest(&body)?;
                if let Some(mut old) = ledger.reserve(&id, owner, &hash)? {
                    old["requestId"] = json!(request);
                    old["replayed"] = json!(true);
                    return Ok(old);
                }
                let result = (|| -> Check<Value> {
                    let p = self.take(owner, v)?;
                    require(size == 7)?;
                    let consent: Uuid = field(v, "consentId")?;
                    let d = p.consent.ok_or(ConsentInvalidated)?;
                    let (bound, path) = binding(v)?;
                    if d.id != consent
                        || bound != p.source.digest
                        || path.as_os_str() != d.path.as_os_str()
                    {
                        return Err(ConsentInvalidated);
                    }
                    if busy {
                        return Err(Busy);
                    }
                    let project = self.publish(&p.source, &d, p.until)?;
                    Ok(
                        json!({"type":"conversion.applied","projectId":project,"targetSchemaVersion":"0.2.1"}),
                    )
                })();
                let mut reply = result.unwrap_or_else(
                    |code| json!({"type":"error","error":StructuredError::for_code(code,uuid())}),
                );
                reply["requestId"] = json!(request);
                reply["commandId"] = json!(id);
                reply["replayed"] = json!(false);
                ledger.complete(&id, &reply);
                Ok(reply)
            }
            _ => Err(InvalidArgument),
        }
    }
}

// Replace only top-level tokens. Unknown nested metadata, including decimal literals,
// survives byte for byte. Input has already passed the protocol's unique-key decoder.
fn convert(bytes: &[u8], project: &str, new_id: &Uuid) -> Check<Vec<u8>> {
    let mut out = Vec::new();
    let mut start = 0;
    let mut i = 1 + bytes
        .iter()
        .position(|b| *b == b'{')
        .ok_or(InvalidArgument)?;
    let skip = |i: &mut usize| {
        while bytes.get(*i).is_some_and(u8::is_ascii_whitespace) {
            *i += 1
        }
    };
    loop {
        skip(&mut i);
        let mut keys = serde_json::Deserializer::from_slice(&bytes[i..]).into_iter::<String>();
        let key = keys
            .next()
            .ok_or(InvalidArgument)?
            .map_err(|_| InvalidArgument)?;
        i += keys.byte_offset();
        skip(&mut i);
        require(bytes.get(i) == Some(&b':'))?;
        i += 1;
        skip(&mut i);
        let mut values = serde_json::Deserializer::from_slice(&bytes[i..]).into_iter::<Value>();
        values
            .next()
            .ok_or(InvalidArgument)?
            .map_err(|_| InvalidArgument)?;
        let end = i + values.byte_offset();
        if matches!(key.as_str(), "schemaVersion" | "projectId") {
            out.extend_from_slice(&bytes[start..i]);
            out.extend(
                if key == "schemaVersion" {
                    json!("0.2.1")
                } else {
                    json!(new_id)
                }
                .to_string()
                .bytes(),
            );
            start = end;
        }
        i = end;
        skip(&mut i);
        if bytes.get(i) == Some(&b'}') {
            out.extend_from_slice(&bytes[start..i]);
            out.extend(format!(",\"sourceProjectId\":{}", json!(project)).bytes());
            out.extend_from_slice(&bytes[i..]);
            MessageKind::Snapshot.check(out.len())?;
            return Ok(out);
        }
        require(bytes.get(i) == Some(&b','))?;
        i += 1;
    }
}
struct Temporary<'a> {
    dir: &'a File,
    n: CString,
    file: File,
}
impl Temporary<'_> {
    fn verify(&self) -> Check {
        if identity(&open_at(self.dir, &self.n, libc::O_RDONLY)?)? != identity(&self.file)? {
            return Err(SaveFailed);
        }
        Ok(())
    }
    fn remove(&self) -> Check {
        self.verify()?;
        crate::sys::remove(self.dir, &self.n, false).map_err(|_| SaveFailed)
    }
}
impl Drop for Temporary<'_> {
    fn drop(&mut self) {
        let _ = self.remove();
    }
}
fn validate(dir: &File, n: &CStr, expected: &[u8], inode: Identity) -> Check {
    let f = open_at(dir, n, libc::O_RDONLY)?;
    require(identity(&f)? == inode)?;
    let (v, bytes) = read_document(&f)?;
    require(bytes == expected)?;
    Projection::new(&v)?;
    Ok(())
}
impl Service {
    fn publish(&mut self, s: &Source, d: &Destination, until: Instant) -> Check<Uuid> {
        let bytes = s.verify()?;
        d.verify()?;
        #[cfg(test)]
        {
            self.calls += 1;
        }
        let mut id = uuid();
        while json!(id) == s.project {
            id = uuid()
        }
        let out = convert(&bytes, &s.project, &id)?;
        let mut stats = std::mem::MaybeUninit::uninit();
        // SAFETY: fstatvfs initializes stats on success.
        if unsafe { libc::fstatvfs(d.dir.as_raw_fd(), stats.as_mut_ptr()) } != 0 {
            return Err(SaveFailed);
        }
        // SAFETY: checked successful return.
        let stats = unsafe { stats.assume_init() };
        let available = (stats.f_bavail as u64).saturating_mul(stats.f_frsize as u64);
        #[cfg(test)]
        let available = available.min(self.limit.unwrap_or(u64::MAX));
        if available < out.len() as u64 + 65536 {
            return Err(SaveFailed);
        }
        let n = CString::new(format!(".conversion-{}", json!(uuid()).as_str().unwrap())).unwrap();
        s.verify()?;
        d.verify()?;
        let mut tmp = Temporary {
            dir: &d.dir,
            file: open_at(&d.dir, &n, libc::O_CREAT | libc::O_EXCL | libc::O_WRONLY)?,
            n,
        };
        let (first, last) = out.split_at(out.len() / 2);
        tmp.file.write_all(first).map_err(|_| SaveFailed)?;
        self.stage(Stage::Writing)?;
        tmp.file
            .write_all(last)
            .and_then(|_| tmp.file.sync_all())
            .map_err(|_| SaveFailed)?;
        self.stage(Stage::Validating)?;
        let inode = identity(&tmp.file)?;
        validate(&d.dir, &tmp.n, &out, inode)?;
        self.stage(Stage::BeforeLink)?;
        validate(&d.dir, &tmp.n, &out, inode)?;
        s.verify()?;
        d.verify()?;
        if self.now() >= until {
            return Err(ConsentInvalidated);
        }
        let fd = d.dir.as_raw_fd();
        // SAFETY: both names are single components relative to the same held directory.
        // linkat creates a new entry exclusively, including when another writer races us.
        if unsafe { libc::linkat(fd, tmp.n.as_ptr(), fd, d.leaf.as_ptr(), 0) } != 0 {
            return Err(
                if io::Error::last_os_error().kind() == io::ErrorKind::AlreadyExists {
                    DestinationExists
                } else {
                    SaveFailed
                },
            );
        }
        let post = self.stage(Stage::Published);
        tmp.remove()?;
        d.dir.sync_all().map_err(|_| SaveFailed)?;
        // A lost acknowledgement is decided by rereading the published inode, never by retrying link.
        validate(&d.dir, &d.leaf, &out, inode)?;
        s.verify()?;
        if parent(&d.path).and_then(|f| identity(&f)).ok() != Some(identity(&d.dir)?) {
            return Err(ConsentInvalidated);
        }
        if post.is_err() {
            d.dir.sync_all().map_err(|_| SaveFailed)?
        }
        Ok(id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::connection::{
        cases::{Fixture, document, request},
        dispatch_cases::id,
    };
    use std::{fs, os::unix::fs::symlink};

    struct Run {
        dir: Fixture,
        service: Service,
        owner: Uuid,
        ledger: Ledger,
    }
    impl Run {
        fn new() -> Self {
            Self::at(Fixture::new())
        }
        fn at(dir: Fixture) -> Self {
            let mut v = document();
            v["schemaVersion"] = json!("0.2.0");
            v["syntheticFixture"] = json!(true);
            fs::write(dir.0.join("old"), canonical(&v).unwrap()).unwrap();
            fs::write(dir.0.join("generation"), b"last good").unwrap();
            Self {
                dir,
                service: Service::default(),
                owner: uuid(),
                ledger: Ledger::default(),
            }
        }
        fn call(&mut self, v: &Value) -> Check<Value> {
            self.service.handle(&self.owner, v, &mut self.ledger, false)
        }
        fn offer(&mut self) -> Check<Value> {
            let mut v = request("project.inspect");
            v["sourceRef"] = json!(self.dir.0.join("old"));
            let p = self.call(&v)?;
            Ok(
                json!({"type":"conversion.consent","requestId":id(),"conversionId":p["conversionId"],"sourceDigest":p["sourceDigest"],"destinationRef":self.dir.0.join("new")}),
            )
        }
        fn approve(&mut self) -> Check<Value> {
            let mut v = self.offer()?;
            let result = self.call(&v)?;
            v["type"] = json!("conversion.apply");
            v["consentId"] = result["consentId"].clone();
            v["commandId"] = json!(id());
            Ok(v)
        }
        fn intact(&self, original: &[u8]) {
            assert_eq!(fs::read(self.dir.0.join("old")).unwrap(), original);
            assert_eq!(
                fs::read(self.dir.0.join("generation")).unwrap(),
                b"last good"
            );
            assert_eq!(fs::read_dir(&self.dir.0).unwrap().count(), 2);
        }
    }
    #[test]
    fn crash_stages() {
        use std::os::unix::process::ExitStatusExt;
        use std::process::{Command, Stdio};
        let stages = [
            Stage::Inspected,
            Stage::Approved,
            Stage::Writing,
            Stage::Validating,
            Stage::BeforeLink,
            Stage::Published,
        ];
        if let Ok(index) = std::env::var("M06_TEST_STAGE") {
            let mut token = String::new();
            std::io::stdin().read_line(&mut token).unwrap();
            let stage = stages[index.parse::<usize>().unwrap()];
            let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../../tmp")
                .canonicalize()
                .unwrap()
                .join(token.trim());
            assert!(
                token.trim().starts_with('m')
                    && token.trim().len() == 9
                    && token.trim()[1..].bytes().all(|b| b.is_ascii_hexdigit())
            );
            assert!(dir.symlink_metadata().unwrap().is_dir());
            let sub = dir.join("child");
            fs::create_dir(&sub).unwrap();
            let mut r = Run::at(Fixture(sub));
            r.service.hook = Some(Box::new(move |step| {
                if step == stage {
                    // SAFETY: the child targets only itself and cannot run Drop after this point.
                    unsafe {
                        assert_eq!(libc::kill(libc::getpid(), libc::SIGKILL), 0);
                    }
                    loop {
                        std::thread::park()
                    }
                }
                Ok(())
            }));
            let v = r.approve().unwrap();
            r.call(&v).unwrap();
            panic!("stage not reached")
        }
        for (i, stage) in stages.into_iter().enumerate() {
            let dir = Fixture::new();
            let mut child = Command::new(std::env::current_exe().unwrap())
                .args(["--exact", "conversion_service::tests::crash_stages"])
                .env("M06_TEST_STAGE", i.to_string())
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .spawn()
                .unwrap();
            writeln!(
                child.stdin.take().unwrap(),
                "{}",
                dir.0.file_name().unwrap().to_str().unwrap()
            )
            .unwrap();
            assert_eq!(child.wait().unwrap().signal(), Some(libc::SIGKILL));
            let base = dir.0.join("child");
            let mut expected = document();
            expected["schemaVersion"] = json!("0.2.0");
            expected["syntheticFixture"] = json!(true);
            assert_eq!(
                fs::read(base.join("old")).unwrap(),
                canonical(&expected).unwrap()
            );
            assert_eq!(fs::read(base.join("generation")).unwrap(), b"last good");
            let dest = base.join("new");
            assert_eq!(dest.exists(), stage == Stage::Published);
            if dest.exists() {
                let doc = crate::project_session::Document::open(dest.to_str().unwrap(), None)
                    .unwrap()
                    .unwrap();
                assert_eq!(doc.raw["sourceProjectId"], "p");
                assert_eq!(doc.raw["extra"], expected["extra"]);
            }
            let count = fs::read_dir(&base)
                .unwrap()
                .filter(|e| {
                    e.as_ref()
                        .unwrap()
                        .file_name()
                        .to_string_lossy()
                        .starts_with(".conversion-")
                })
                .count();
            assert!(count <= 1);
            if i < 2 {
                assert_eq!(count, 0)
            }
            eprintln!(
                "{stage:?} SIGKILL orphan names={count} verified copies={}",
                usize::from(dest.exists())
            );
        }
    }
    #[test]
    fn http_and_adapter_denials() {
        let (access, state) = crate::connection::tests::setup();
        let mut state = state.lock().unwrap();
        let (a, _) = state.login(access.hello()).unwrap();
        let mut r = Run::new();
        let offer = r.offer().unwrap();
        let cmd = r.approve().unwrap();
        for op in [offer, cmd, request("project.open"), request("project.save")] {
            for route in [
                "/api/command/execute",
                "/api/recipe/plan",
                "/api/recipe/apply",
                "/api/conversion/apply",
            ] {
                assert!(crate::http_adapter::route(&mut state, &a, route, op.clone()).is_err());
            }
            assert!(crate::recipe_adapter::execute(&mut state, &a, &op).is_err());
            assert!(crate::recipe_adapter::plan(&state, &a, &op).is_err());
            assert!(crate::recipe_adapter::apply(&mut state, &a, op.clone()).is_err());
        }
        assert!(state.stream.document.is_none());
        assert!(!r.dir.0.join("new").exists());
    }
    #[test]
    fn exact_versions_and_malformed() {
        let r = Run::new();
        let path = r.dir.0.join("old");
        for version in [
            "0.2.1", "0.2.0", "0.1", "0.1.9", "0.2.2", "0.2.10", "0.2", "v0.2.1", "unknown", "",
            "0.2.1 ",
        ] {
            let mut v = document();
            v["schemaVersion"] = json!(version);
            let raw = canonical(&v).unwrap();
            fs::write(&path, &raw).unwrap();
            let time = fs::metadata(&path).unwrap().modified().unwrap();
            let result = crate::project_session::Document::open(path.to_str().unwrap(), None);
            assert_eq!(
                result.err(),
                match version {
                    "0.2.1" => None,
                    "0.2.0" => Some(SchemaConversionRequired),
                    "" => Some(InvalidArgument),
                    _ => Some(SchemaUnsupported),
                }
            );
            assert_eq!(fs::metadata(&path).unwrap().modified().unwrap(), time);
            r.intact(&raw)
        }
        for raw in [
            "{}",
            "{",
            "{\"schemaVersion\":null}",
            "{\"schemaVersion\":\"0.2.0\",\"schemaVersion\":\"0.2.1\"}",
            "{\"schemaVersion\":\"0.2.0\",\"x\":{\"a\":1,\"a\":2}}",
        ] {
            fs::write(&path, raw).unwrap();
            assert_eq!(
                crate::project_session::Document::open(path.to_str().unwrap(), None).err(),
                Some(InvalidArgument)
            );
            r.intact(raw.as_bytes())
        }
    }
    #[test]
    fn clock_and_decline() {
        let mut r = Run::new();
        let old = fs::read(r.dir.0.join("old")).unwrap();
        let mtime = fs::metadata(r.dir.0.join("old"))
            .unwrap()
            .modified()
            .unwrap();
        let v = r.offer().unwrap();
        let mut decline = request("conversion.decline");
        decline["conversionId"] = v["conversionId"].clone();
        r.call(&decline).unwrap();
        r.service.offset += Duration::from_secs(31);
        assert_eq!(r.call(&v), Err(ConsentInvalidated));
        let v = r.offer().unwrap();
        r.service.offset += TTL;
        assert_eq!(r.call(&v), Err(ConsentInvalidated));
        let v = r.approve().unwrap();
        r.service.offset += TTL;
        assert_eq!(
            r.call(&v).unwrap()["error"]["code"],
            json!(ConsentInvalidated)
        );
        let v = r.approve().unwrap();
        let _ = r.offer().unwrap();
        assert_eq!(
            r.call(&v).unwrap()["error"]["code"],
            json!(ConsentInvalidated)
        );
        r.intact(&old);
        assert_eq!(r.service.calls, 0);
        assert_eq!(
            fs::metadata(r.dir.0.join("old"))
                .unwrap()
                .modified()
                .unwrap(),
            mtime
        );
        eprintln!("decline +31s simulated, conversions=0 writes=0 new generations=0");
    }
    #[test]
    fn invalid_destinations_and_binding() {
        let mut r = Run::new();
        let dir = r.dir.0.clone();
        let old = dir.join("old");
        let no_marker = document();
        let mut test = no_marker.clone();
        test["schemaVersion"] = json!("0.2.0");
        fs::write(&old, canonical(&test).unwrap()).unwrap();
        assert!(r.offer().is_err());
        test["syntheticFixture"] = json!(true);
        test["requiredFeatures"] = json!(["future"]);
        fs::write(&old, canonical(&test).unwrap()).unwrap();
        assert!(r.offer().is_err());
        test.as_object_mut().unwrap().remove("requiredFeatures");
        fs::write(&old, canonical(&test).unwrap()).unwrap();

        symlink(&old, dir.join("alias")).unwrap();
        symlink(dir.join("absent"), dir.join("dangling")).unwrap();
        for path in [
            PathBuf::from("relative"),
            old.clone(),
            dir.join("alias"),
            dir.join("dangling"),
            dir.clone(),
            dir.join("absent/new"),
            dir.join("old/new"),
            dir.join(".."),
            dir.join("a..b"),
            dir.join("bad\\name"),
        ] {
            let mut v = r.offer().unwrap();
            v["destinationRef"] = json!(path);
            assert!(r.call(&v).is_err())
        }
        let v = r.offer().unwrap();
        fs::hard_link(&old, dir.join("hard")).unwrap();
        let mut link = v.clone();
        link["destinationRef"] = json!(dir.join("hard"));
        assert!(r.call(&link).is_err());
        fs::remove_file(dir.join("hard")).unwrap();
        for k in [
            "sourceDigest",
            "destinationRef",
            "consentId",
            "conversionId",
            "extra",
        ] {
            let mut v = r.approve().unwrap();
            let original = v.clone();
            v[k] = match k {
                "sourceDigest" => json!("a".repeat(64)),
                "destinationRef" => json!(dir.join("other")),
                "extra" => json!(true),
                _ => json!(uuid()),
            };
            assert!(r.call(&v).unwrap()["error"].is_object());
            let mut retry = original;
            retry["commandId"] = json!(id());
            assert_eq!(
                r.call(&retry).unwrap()["error"]["code"],
                json!(ConsentInvalidated)
            );
        }
        assert!(!dir.join("new").exists());
        assert_eq!(r.service.calls, 0);
    }
    #[test]
    fn failures_and_recovery() {
        for stage in [
            Stage::Inspected,
            Stage::Approved,
            Stage::Writing,
            Stage::Validating,
            Stage::BeforeLink,
            Stage::Published,
        ] {
            let mut r = Run::new();
            let bytes = fs::read(r.dir.0.join("old")).unwrap();
            r.service.hook = Some(Box::new(move |step| {
                if stage == step {
                    Err(SaveFailed)
                } else {
                    Ok(())
                }
            }));
            let result = r.approve().and_then(|v| r.call(&v));
            if stage == Stage::Published {
                let copy = r.dir.0.join("new");
                let doc = crate::project_session::Document::open(copy.to_str().unwrap(), None)
                    .unwrap()
                    .unwrap();
                assert_eq!(result.unwrap()["projectId"], *doc.id());
                drop(doc);
                fs::remove_file(copy).unwrap();
            } else {
                assert!(result.is_err() || result.unwrap()["error"]["code"] == json!(SaveFailed))
            }
            r.intact(&bytes);
        }
        let mut r = Run::new();
        let bytes = fs::read(r.dir.0.join("old")).unwrap();
        r.service.limit = Some(0);
        let v = r.approve().unwrap();
        let e = r.call(&v).unwrap();
        assert_eq!(e["error"]["code"], json!(SaveFailed));
        assert_eq!(r.call(&v).unwrap()["replayed"], true);
        r.intact(&bytes);
    }
    #[test]
    fn before_link_races() {
        for case in 0..5 {
            let mut r = Run::new();
            let dir = r.dir.0.clone();
            let sub = dir.join("out");
            fs::create_dir(&sub).unwrap();
            let mut v = r.offer().unwrap();
            v["destinationRef"] = json!(sub.join("new"));
            let yes = r.call(&v).unwrap();
            v["consentId"] = yes["consentId"].clone();
            v["type"] = json!("conversion.apply");
            v["commandId"] = json!(id());
            let original = fs::read(dir.join("old")).unwrap();
            r.service.hook = Some(Box::new(move |stage| {
                if stage == Stage::BeforeLink {
                    match case {
                        0 => fs::write(dir.join("old"), b"changed").unwrap(),
                        1 => fs::write(sub.join("new"), b"other").unwrap(),
                        2 => {
                            fs::rename(&sub, dir.join("moved")).unwrap();
                            fs::create_dir(&sub).unwrap()
                        }
                        3 => {
                            fs::rename(dir.join("old"), dir.join("kept")).unwrap();
                            fs::write(dir.join("old"), &original).unwrap()
                        }
                        _ => {
                            let tmp = fs::read_dir(&sub).unwrap().next().unwrap().unwrap().path();
                            fs::rename(&tmp, dir.join("held")).unwrap();
                            fs::write(tmp, b"foreign").unwrap()
                        }
                    }
                }
                Ok(())
            }));
            assert!(r.call(&v).unwrap()["error"].is_object());
            if case == 1 {
                assert_eq!(fs::read(r.dir.0.join("out/new")).unwrap(), b"other")
            } else {
                assert!(!r.dir.0.join("out/new").exists())
            }
            if case == 4 {
                assert_eq!(
                    fs::read(
                        fs::read_dir(r.dir.0.join("out"))
                            .unwrap()
                            .next()
                            .unwrap()
                            .unwrap()
                            .path()
                    )
                    .unwrap(),
                    b"foreign"
                )
            }
        }
    }
    #[test]
    fn invalid_references_and_lossless_tokens() {
        let mut r = Run::new();
        let path = r.dir.0.join("old");
        let mut v: Value = decode(&fs::read(&path).unwrap()).unwrap();
        let mut bad = v.clone();
        bad["clips"][0]["trackId"] = json!("missing");
        fs::write(&path, canonical(&bad).unwrap()).unwrap();
        let cmd = r.approve().unwrap();
        assert!(r.call(&cmd).unwrap()["error"].is_object());
        r.intact(&canonical(&bad).unwrap());
        v["extra"]["schemaVersion"] = json!("0.2.0");
        let raw = v
            .to_string()
            .replacen('{', "{\"unknown\":1.234567890123456789012345,", 1);
        fs::write(&path, raw).unwrap();
        let cmd = r.approve().unwrap();
        assert_eq!(r.call(&cmd).unwrap()["type"], "conversion.applied");
        let s = fs::read_to_string(r.dir.0.join("new")).unwrap();
        assert!(s.contains("1.234567890123456789012345"));
        assert_eq!(decode::<Value>(s.as_bytes()).unwrap()["extra"], v["extra"]);
    }
}
