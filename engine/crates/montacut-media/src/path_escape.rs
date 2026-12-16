//! External tool path resolution and FFmpeg filtergraph path escaping (U13-P2).

use std::path::PathBuf;

pub const ENV_FFMPEG_BIN: &str = "MONTACUT_FFMPEG_BIN";
pub const ENV_FFPROBE_BIN: &str = "MONTACUT_FFPROBE_BIN";

fn tool_base_name(tool: &str) -> String {
    let file = tool.rsplit(['/', '\\']).next().unwrap_or(tool);
    let lower = file.to_ascii_lowercase();
    lower.strip_suffix(".exe").unwrap_or(&lower).to_string()
}

fn env_key_for_tool(tool: &str) -> Option<&'static str> {
    match tool_base_name(tool).as_str() {
        "ffmpeg" => Some(ENV_FFMPEG_BIN),
        "ffprobe" => Some(ENV_FFPROBE_BIN),
        _ => None,
    }
}

/// Executable name for the target OS (`.exe` on Windows).
pub fn tool_bin_name(tool: &str, target_os: &str) -> String {
    let base = tool_base_name(tool);
    if target_os == "windows" {
        format!("{base}.exe")
    } else {
        base
    }
}

/// Resolves `ffmpeg`/`ffprobe` with env override priority and PATH fallback.
pub fn resolve_tool_bin_for_os<F>(tool: &str, target_os: &str, get_env: F) -> PathBuf
where
    F: Fn(&str) -> Option<String>,
{
    if let Some(key) = env_key_for_tool(tool) {
        if let Some(val) = get_env(key) {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                return PathBuf::from(trimmed);
            }
        }
    }
    PathBuf::from(tool_bin_name(tool, target_os))
}

/// Resolves `ffmpeg`/`ffprobe` for the current host.
pub fn resolve_tool_bin(tool: &str) -> PathBuf {
    resolve_tool_bin_for_os(tool, std::env::consts::OS, |k| std::env::var(k).ok())
}

/// Escapes a filesystem path for embedding in an FFmpeg filtergraph option.
///
/// Windows backslashes become forward slashes, and a leading drive colon is
/// escaped (`C:/dir/file.png` -> `C\:/dir/file.png`). Non-drive Unix paths are
/// returned unchanged.
pub fn escape_ffmpeg_filter_path(path: &str) -> String {
    let normalized = path.replace('\\', "/");
    let bytes = normalized.as_bytes();
    if bytes.len() >= 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && bytes[2] == b'/' {
        let mut out = String::with_capacity(normalized.len() + 1);
        out.push(bytes[0] as char);
        out.push_str("\\:");
        out.push_str(&normalized[2..]);
        out
    } else {
        normalized
    }
}
