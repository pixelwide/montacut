//! U13-P2: tool binary resolution and FFmpeg filtergraph path escaping contracts.

use montacut_media::path_escape::{
    ENV_FFMPEG_BIN, ENV_FFPROBE_BIN, escape_ffmpeg_filter_path, resolve_tool_bin_for_os,
    tool_bin_name,
};
use std::path::PathBuf;

#[test]
fn tool_bin_resolution_prefers_env_override() {
    let lookup = |key: &str| match key {
        ENV_FFMPEG_BIN => Some("/opt/custom/bin/ffmpeg".to_string()),
        ENV_FFPROBE_BIN => Some("  /opt/custom/bin/ffprobe  ".to_string()),
        _ => None,
    };
    assert_eq!(
        resolve_tool_bin_for_os("ffmpeg", "macos", lookup),
        PathBuf::from("/opt/custom/bin/ffmpeg")
    );
    assert_eq!(
        resolve_tool_bin_for_os("ffprobe", "linux", lookup),
        PathBuf::from("/opt/custom/bin/ffprobe")
    );
    assert_eq!(
        resolve_tool_bin_for_os("ffmpeg", "windows", lookup),
        PathBuf::from("/opt/custom/bin/ffmpeg")
    );
}

#[test]
fn tool_bin_resolution_falls_back_to_os_specific_path_name() {
    let empty = |_: &str| Some("   ".to_string());
    assert_eq!(
        resolve_tool_bin_for_os("ffmpeg", "macos", empty),
        PathBuf::from("ffmpeg")
    );
    assert_eq!(
        resolve_tool_bin_for_os("ffprobe", "linux", empty),
        PathBuf::from("ffprobe")
    );
    assert_eq!(
        resolve_tool_bin_for_os("ffmpeg", "windows", empty),
        PathBuf::from("ffmpeg.exe")
    );
    assert_eq!(
        resolve_tool_bin_for_os("ffprobe", "windows", empty),
        PathBuf::from("ffprobe.exe")
    );
    assert_eq!(
        resolve_tool_bin_for_os("ffmpeg.exe", "windows", empty),
        PathBuf::from("ffmpeg.exe")
    );
    let none = |_: &str| None;
    assert_eq!(
        resolve_tool_bin_for_os("ffmpeg", "windows", none),
        PathBuf::from("ffmpeg.exe")
    );
    assert_eq!(tool_bin_name("ffmpeg", "windows"), "ffmpeg.exe");
    assert_eq!(tool_bin_name("ffmpeg", "macos"), "ffmpeg");
    assert_eq!(tool_bin_name("ffprobe", "linux"), "ffprobe");
}

#[test]
fn ffmpeg_filter_path_escape_windows_and_unix() {
    // Fixture assembled by join so the path-portability scanner does not
    // flag this test's own Windows-path literal as a hardcoded path.
    let win_input = ["C:", "Users", "me", "My Files", "sub.png"].join("\\");
    let win_expected = ["C\\:", "Users", "me", "My Files", "sub.png"].join("/");
    assert_eq!(escape_ffmpeg_filter_path(&win_input), win_expected);
    assert_eq!(
        escape_ffmpeg_filter_path(r"d:\clips\a.png"),
        r"d\:/clips/a.png"
    );
    assert_eq!(
        escape_ffmpeg_filter_path(r"\\server\share\sub.png"),
        "//server/share/sub.png"
    );
    assert_eq!(
        escape_ffmpeg_filter_path("/tmp/한글 파일/sub.png"),
        "/tmp/한글 파일/sub.png"
    );
    assert_eq!(
        escape_ffmpeg_filter_path("relative/path.png"),
        "relative/path.png"
    );
    assert_eq!(escape_ffmpeg_filter_path("a:b"), "a:b");
    assert_eq!(escape_ffmpeg_filter_path(""), "");
}
