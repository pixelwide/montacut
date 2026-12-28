//! Local media ingest, VFR PTS mapping, proxy/waveform caches, filesystem relink,
//! `RenderRecipe` pre-render gates, deterministic FFmpeg local rendering, and verification (U05).

#![allow(
    clippy::collapsible_if,
    clippy::too_many_arguments,
    clippy::result_large_err
)]

pub mod codec_profile;
pub mod effect_render;
pub mod fade;
pub mod font_resolve;
pub mod fx03;
pub mod fx04;
pub mod lut;
pub mod path_escape;
pub mod probe;
pub mod proxy;
pub mod recipe;
pub mod relink_fs;
pub mod render;
pub mod subtitle_png;
pub mod title_plate;
pub mod synthetic;
pub mod verify;
pub mod vfr;

use montacut_core::{CoreError, RelinkError, StoreError};
use montacut_ir::canon::CanonError;
use montacut_ir::model::{DiagnosticEnvelope, ToolVersion};
use montacut_ir::time::TimeError;
use std::fmt;
use std::fs::{self, File};
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};

/// Cooperative render cancellation flag shared by the desktop render host and ffmpeg runner.
static RENDER_CANCEL: AtomicBool = AtomicBool::new(false);

pub fn request_render_cancel() {
    RENDER_CANCEL.store(true, Ordering::SeqCst);
}

pub fn clear_render_cancel() {
    RENDER_CANCEL.store(false, Ordering::SeqCst);
}

pub fn render_cancel_requested() -> bool {
    RENDER_CANCEL.load(Ordering::SeqCst)
}

/// Crate version for recipe metadata and smoke verification.
pub fn crate_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

/// Errors returned across the U05 local media and render pipeline.
#[derive(Debug)]
pub enum MediaError {
    Io(String),
    FileNotFound(PathBuf),
    PathEscape(String),
    EmptyFile(PathBuf),
    ToolMissing(String),
    HwEncoderUnavailable(String),
    ToolFailed {
        tool: String,
        code: Option<i32>,
        stderr: String,
    },
    ProbeParse(String),
    PtsInvalid(String),
    PreRenderBlocked(Vec<DiagnosticEnvelope>),
    SourceChanged(String),
    RecipeMismatch(String),
    Core(CoreError),
    Relink(RelinkError),
    Store(StoreError),
    VerifyMismatch(String),
}

impl fmt::Display for MediaError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            MediaError::Io(m) => write!(f, "media I/O error: {m}"),
            MediaError::FileNotFound(p) => write!(f, "file not found: {}", p.display()),
            MediaError::PathEscape(m) => write!(f, "unsafe path rejected: {m}"),
            MediaError::EmptyFile(p) => write!(f, "empty media file: {}", p.display()),
            MediaError::ToolMissing(t) => write!(f, "required tool not found: {t}"),
            MediaError::HwEncoderUnavailable(m) => write!(f, "hardware encoder unavailable: {m}"),
            MediaError::ToolFailed { tool, code, stderr } => write!(
                f,
                "{tool} failed (exit {}): {}",
                code.map_or_else(|| "signal".into(), |c| c.to_string()),
                stderr.trim()
            ),
            MediaError::ProbeParse(m) => write!(f, "ffprobe parse error: {m}"),
            MediaError::PtsInvalid(m) => write!(f, "PTS_INVALID: {m}"),
            MediaError::PreRenderBlocked(diags) => {
                let codes: Vec<&str> = diags
                    .iter()
                    .map(|d| d.diagnostic.primary_code.as_str())
                    .collect();
                write!(f, "pre-render blocked: [{}]", codes.join(", "))
            }
            MediaError::SourceChanged(m) => write!(f, "SOURCE_CHANGED: {m}"),
            MediaError::RecipeMismatch(m) => write!(f, "RECIPE_MISMATCH: {m}"),
            MediaError::Core(e) => write!(f, "core error: {e}"),
            MediaError::Relink(e) => write!(f, "relink error: {e}"),
            MediaError::Store(e) => write!(f, "store error: {e}"),
            MediaError::VerifyMismatch(m) => write!(f, "verification mismatch: {m}"),
        }
    }
}

impl std::error::Error for MediaError {}

impl From<std::io::Error> for MediaError {
    fn from(e: std::io::Error) -> Self {
        MediaError::Io(e.to_string())
    }
}

impl From<CoreError> for MediaError {
    fn from(e: CoreError) -> Self {
        MediaError::Core(e)
    }
}

impl From<RelinkError> for MediaError {
    fn from(e: RelinkError) -> Self {
        MediaError::Relink(e)
    }
}

impl From<StoreError> for MediaError {
    fn from(e: StoreError) -> Self {
        MediaError::Store(e)
    }
}

impl From<TimeError> for MediaError {
    fn from(e: TimeError) -> Self {
        MediaError::Core(CoreError::Time(e))
    }
}

impl From<CanonError> for MediaError {
    fn from(e: CanonError) -> Self {
        MediaError::Core(CoreError::Canon(e))
    }
}

/// Resolves a media asset path under `media_root`.
///
/// Relative paths reject `..`, NUL bytes, and symlinks that escape `media_root`.
/// Absolute `rel_path` values (used by projects that reference media in place)
/// are accepted when they point at an existing regular file.
pub fn resolve_safe_media_path(media_root: &Path, rel_path: &str) -> Result<PathBuf, MediaError> {
    if rel_path.is_empty() || rel_path.contains('\0') {
        return Err(MediaError::PathEscape(format!(
            "invalid relative path '{rel_path}'"
        )));
    }
    let rel = Path::new(rel_path);
    if rel.is_absolute() {
        if !rel.exists() {
            return Err(MediaError::FileNotFound(rel.to_path_buf()));
        }
        let meta = fs::symlink_metadata(rel)?;
        if meta.file_type().is_symlink() || !meta.is_file() {
            return Err(MediaError::PathEscape(format!(
                "absolute media path is not a regular file: {}",
                rel.display()
            )));
        }
        return fs::canonicalize(rel).map_err(MediaError::from);
    }
    for comp in rel.components() {
        match comp {
            Component::Normal(_) | Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(MediaError::PathEscape(format!(
                    "path traversal component in '{rel_path}'"
                )));
            }
        }
    }
    let root_canon = fs::canonicalize(media_root).map_err(|e| {
        MediaError::Io(format!(
            "canonicalize media_root {}: {e}",
            media_root.display()
        ))
    })?;
    let joined = root_canon.join(rel);
    if !joined.exists() {
        return Err(MediaError::FileNotFound(joined));
    }
    let file_meta = fs::symlink_metadata(&joined)?;
    if file_meta.file_type().is_symlink() {
        return Err(MediaError::PathEscape(format!(
            "symlinks are not permitted in media root: {}",
            joined.display()
        )));
    }
    let file_canon = fs::canonicalize(&joined)?;
    if !file_canon.starts_with(&root_canon) {
        return Err(MediaError::PathEscape(format!(
            "resolved path {} escapes media_root {}",
            file_canon.display(),
            root_canon.display()
        )));
    }
    if !file_canon.is_file() {
        return Err(MediaError::PathEscape(format!(
            "media target is not a regular file: {}",
            file_canon.display()
        )));
    }
    Ok(file_canon)
}

/// Checks if a relative path is syntactically safe without requiring the file to exist on disk.
pub fn validate_rel_path_syntax(rel_path: &str) -> Result<(), MediaError> {
    if rel_path.is_empty() || rel_path.contains('\0') {
        return Err(MediaError::PathEscape(format!(
            "invalid relative path '{rel_path}'"
        )));
    }
    let rel = Path::new(rel_path);
    if rel.is_absolute() {
        return Err(MediaError::PathEscape(format!(
            "absolute path not allowed: '{rel_path}'"
        )));
    }
    for comp in rel.components() {
        match comp {
            Component::Normal(_) | Component::CurDir => {}
            _ => {
                return Err(MediaError::PathEscape(format!(
                    "disallowed component in '{rel_path}'"
                )));
            }
        }
    }
    Ok(())
}

/// Generates a unique temporary path beside `target` safe across parallel threads & processes.
pub(crate) fn unique_tmp_path(target: &Path, extra_suffix: &str) -> Result<PathBuf, MediaError> {
    static SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let parent = target
        .parent()
        .ok_or_else(|| MediaError::Io(format!("path has no parent: {}", target.display())))?;
    let name = target
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| MediaError::Io(format!("invalid filename: {}", target.display())))?;
    let id = SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    Ok(parent.join(format!(
        ".{name}.tmp.{}.{id}{extra_suffix}",
        std::process::id()
    )))
}

/// Writes `bytes` atomically via `<target>.tmp.<pid>.<seq>` + `sync_all()` + `rename`.
pub fn atomic_write_bytes(target: &Path, bytes: &[u8]) -> Result<(), MediaError> {
    let parent = target
        .parent()
        .ok_or_else(|| MediaError::Io(format!("path has no parent: {}", target.display())))?;
    fs::create_dir_all(parent)?;
    let tmp = unique_tmp_path(target, "")?;
    {
        let mut f = File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
    }
    fs::rename(&tmp, target)?;
    if let Ok(dir) = File::open(parent) {
        let _ = dir.sync_all();
    }
    Ok(())
}

/// Syncs a temporary file and atomically renames it into `target`.
pub fn commit_temp_file(tmp_path: &Path, target: &Path) -> Result<(), MediaError> {
    let parent = target
        .parent()
        .ok_or_else(|| MediaError::Io(format!("path has no parent: {}", target.display())))?;
    fs::create_dir_all(parent)?;
    {
        let f = File::open(tmp_path)?;
        f.sync_all()?;
    }
    fs::rename(tmp_path, target)?;
    if let Ok(dir) = File::open(parent) {
        let _ = dir.sync_all();
    }
    Ok(())
}

/// Runs an external tool (`ffmpeg` or `ffprobe`) with explicit argument list (no shell).
pub(crate) fn run_tool(tool: &str, args: &[&str]) -> Result<std::process::Output, MediaError> {
    let bin = path_escape::resolve_tool_bin(tool);
    let mut child = Command::new(&bin)
        .args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                MediaError::ToolMissing(tool.to_string())
            } else {
                MediaError::Io(format!("spawn {tool}: {e}"))
            }
        })?;
    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();
    let stdout_thread = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut pipe) = stdout_pipe {
            let _ = std::io::Read::read_to_end(&mut pipe, &mut buf);
        }
        buf
    });
    let stderr_thread = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut pipe) = stderr_pipe {
            let _ = std::io::Read::read_to_end(&mut pipe, &mut buf);
        }
        buf
    });
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if render_cancel_requested() {
                    let _ = child.kill();
                    let _ = child.wait();
                    let _ = stdout_thread.join();
                    let _ = stderr_thread.join();
                    return Err(MediaError::Io("render cancelled".into()));
                }
                std::thread::sleep(std::time::Duration::from_millis(15));
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(MediaError::Io(format!("wait {tool}: {e}")));
            }
        }
    };
    let stdout = stdout_thread.join().unwrap_or_default();
    let stderr = stderr_thread.join().unwrap_or_default();
    let output = std::process::Output { status, stdout, stderr };
    if !output.status.success() {
        return Err(MediaError::ToolFailed {
            tool: tool.to_string(),
            code: output.status.code(),
            stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
        });
    }
    Ok(output)
}

/// Probes installed `ffmpeg` and `ffprobe` version lines for `RenderRecipe.tool_versions`.
pub fn detect_tool_versions() -> Result<Vec<ToolVersion>, MediaError> {
    static CACHE: std::sync::OnceLock<Vec<ToolVersion>> = std::sync::OnceLock::new();
    if let Some(cached) = CACHE.get() {
        return Ok(cached.clone());
    }
    let ffprobe_out = run_tool("ffprobe", &["-version"])?;
    let ffmpeg_out = run_tool("ffmpeg", &["-version"])?;
    let ffprobe_ver = String::from_utf8_lossy(&ffprobe_out.stdout)
        .lines()
        .next()
        .unwrap_or("ffprobe")
        .trim()
        .to_string();
    let ffmpeg_ver = String::from_utf8_lossy(&ffmpeg_out.stdout)
        .lines()
        .next()
        .unwrap_or("ffmpeg")
        .trim()
        .to_string();
    let versions = vec![
        ToolVersion {
            tool: "montacut-ir".into(),
            version: montacut_ir::crate_version().into(),
        },
        ToolVersion {
            tool: "montacut-media".into(),
            version: crate_version().into(),
        },
        ToolVersion {
            tool: "ffmpeg".into(),
            version: ffmpeg_ver,
        },
        ToolVersion {
            tool: "ffprobe".into(),
            version: ffprobe_ver,
        },
    ];
    let _ = CACHE.set(versions.clone());
    Ok(versions)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn smoke_test() {
        assert_eq!(crate_version(), "0.1.0");
    }

    #[test]
    fn absolute_media_rel_path_resolves_when_file_exists() {
        let base = std::env::temp_dir().join(format!(
            "montacut_abs_rel_path_{}_{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let media_root = base.join("media");
        std::fs::create_dir_all(&media_root).unwrap();
        let abs_file = base.join("external_clip.mp4");
        std::fs::write(&abs_file, b"test").unwrap();
        let resolved = resolve_safe_media_path(&media_root, &abs_file.to_string_lossy())
            .expect("absolute rel_path should resolve");
        assert_eq!(resolved, std::fs::canonicalize(&abs_file).unwrap());
        let _ = std::fs::remove_dir_all(&base);
    }
}
