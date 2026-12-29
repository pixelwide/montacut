use crate::*;

choices!(Scope {
    ProjectRead = "project.read",
    ProjectEdit = "project.edit",
    ProjectSave = "project.save",
    ProjectLifecycle = "project.lifecycle",
    HistoryWrite = "history.write",
    MediaRead = "media.read",
    MediaImport = "media.import",
    PreviewRead = "preview.read",
    AnalysisRun = "analysis.run",
    RenderStart = "render.start",
    JobCancelOwn = "job.cancel.own",
    JobCancelAny = "job.cancel.any",
    AuthManage = "auth.manage",
});

choices!(Role {
    OwnerUi = "owner.ui",
    ToolEditor = "tool.editor",
    AgentAi = "agent.ai",
    McpBridge = "mcp.bridge",
    Observer = "observer",
});
pub const KNOWN_CAPABILITIES: &[&str] = &[
    "session.bootstrap.v1",
    "session.events.v1",
    "command.execute.v1",
    "command.batch.v1",
    "command.dedup.v1",
    "history.undo_redo.v1",
    "project.save.v1",
    "project.recovery.v1",
    "preview.png.v1",
    "preview.shm_rgba8.v1",
    "preview.wgpu.v1",
    "preview.iosurface.v1",
    "preview.audio_clock.v1",
    "media.waveform.v1",
    "media.thumbnail.v1",
    "effect.catalog.v1",
    "effect.stack.v1",
    "effect.lut.v1",
    "analysis.sound_alignment.v1",
    "command.sound_alignment.v1",
    "recipe.execute.v1",
    "render.mp4.v1",
    "job.progress.v1",
    "job.cancel.v1",
    "schema.convert_copy.v1",
];
pub const PROTOCOL_VERSION: ProtocolVersion = ProtocolVersion(1, 0);
pub const PROJECTION_VERSION: ProtocolVersion = PROTOCOL_VERSION;
pub const FRAME_PROTOCOL_VERSION: ProtocolVersion = PROTOCOL_VERSION;

#[derive(Debug, Clone, Copy, Eq, PartialEq, Ord, PartialOrd, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct ProtocolVersion(pub u32, pub u32);
impl From<ProtocolVersion> for String {
    fn from(v: ProtocolVersion) -> String {
        format!("{}.{}", v.0, v.1)
    }
}
impl TryFrom<String> for ProtocolVersion {
    type Error = &'static str;
    fn try_from(s: String) -> Result<Self, Self::Error> {
        let (a, b) = s.split_once('.').ok_or("version")?;
        let v = Self(
            a.parse().map_err(|_| "major")?,
            b.parse().map_err(|_| "minor")?,
        );
        if String::from(v) == s {
            Ok(v)
        } else {
            Err("version")
        }
    }
}
impl std::str::FromStr for ProtocolVersion {
    type Err = &'static str;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        s.to_owned().try_into()
    }
}

pub fn negotiate_version(
    a: ProtocolVersion,
    b: ProtocolVersion,
    c: ProtocolVersion,
    d: ProtocolVersion,
) -> Option<ProtocolVersion> {
    (a.0 == b.0 && b.0 == c.0 && c.0 == d.0 && a.max(c) <= b.min(d)).then_some(b.min(d))
}
fn digits(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()) && (s == "0" || !s.starts_with('0'))
}
fn identifiers(s: &str, pre: bool) -> bool {
    s.split('.').all(|x| {
        !x.is_empty()
            && x.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            && (!pre || digits(x) || x.bytes().any(|b| !b.is_ascii_digit()))
    })
}
fn semver(s: &str) -> bool {
    let base = match s.split_once('+') {
        Some((base, build)) if identifiers(build, false) => base,
        Some(_) => return false,
        None => s,
    };
    let core = match base.split_once('-') {
        Some((core, pre)) if identifiers(pre, true) => core,
        Some(_) => return false,
        None => base,
    };
    core.split('.').count() == 3 && core.split('.').all(digits)
}
string_type!(SemVer, semver);
fn capability(s: &str) -> bool {
    let mut parts = s.split('.');
    for _ in 0..2 {
        let p = parts.next().unwrap_or("");
        if !p.starts_with(|c: char| c.is_ascii_lowercase())
            || !p
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
        {
            return false;
        }
    }
    parts
        .next()
        .and_then(|x| x.strip_prefix('v'))
        .is_some_and(|n| digits(n) && n != "0")
        && parts.next().is_none()
}
string_type!(Capability, capability);
const URL: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
string_type!(Credential, |s: &str| s.len() == 43
    && s.bytes().all(|b| URL.contains(&b))
    && URL.iter().position(|&b| b == s.as_bytes()[42]).unwrap() % 4 == 0);
impl Credential {
    pub fn encode(bytes: &[u8; 32]) -> Self {
        let mut out = String::with_capacity(43);
        let mut bits = 0u32;
        let mut n = 0;
        for &b in bytes {
            bits = (bits << 8) | b as u32;
            n += 8;
            while n >= 6 {
                n -= 6;
                out.push(URL[((bits >> n) & 63) as usize] as char);
            }
        }
        out.push(URL[((bits << 2) & 63) as usize] as char);
        Self(out)
    }
    pub fn decode(&self) -> [u8; 32] {
        let mut out = [0; 32];
        let mut bits = 0u32;
        let mut n = 0;
        let mut i = 0;
        for b in self.0.bytes() {
            bits = (bits << 6) | URL.iter().position(|&c| c == b).unwrap() as u32;
            n += 6;
            if n >= 8 {
                n -= 8;
                out[i] = (bits >> n) as u8;
                i += 1;
            }
        }
        out
    }
}
impl Drop for Credential {
    fn drop(&mut self) {
        self.0.replace_range(.., &"0".repeat(43));
        std::hint::black_box(&self.0);
    }
}
impl std::fmt::Debug for Credential {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str("[redacted]")
    }
}
macro_rules! printable {
    ($($t:ty),*) => {$(
        impl std::fmt::Debug for $t {
            fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                self.0.fmt(f)
            }
        }
    )*}
}
printable!(SemVer, Capability);

wire!(DisabledCapability {
    pub capability: Capability,
    pub reason: String,
});

pub fn negotiate_capabilities(
    required: &[Capability],
    optional: &[Capability],
    available: &[Capability],
) -> Check<(Vec<Capability>, Vec<DisabledCapability>)> {
    let mut seen = std::collections::HashSet::new();
    require(required.iter().chain(optional).all(|x| seen.insert(x)))?;
    seen.clear();
    require(available.iter().all(|x| seen.insert(x)))?;
    if !required.iter().all(|x| seen.contains(x)) {
        return Err(ErrorCode::RequiredCapabilityMissing);
    }
    let mut enabled = required.to_vec();
    let mut disabled = vec![];
    for x in optional {
        if seen.contains(x) {
            enabled.push(x.clone())
        } else {
            disabled.push(DisabledCapability {
                capability: x.clone(),
                reason: "unavailable".into(),
            })
        }
    }
    Ok((enabled, disabled))
}
