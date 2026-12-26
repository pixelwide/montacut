//! Montacut W4 wedding output: ebur128 loudness measurement/normalization and
//! locked MP4 preset output (H.264 High@L4.2, 1920x1080 24fps, VBR 2-pass 18Mbps,
//! AAC 48kHz 320kbps, faststart, black leader 3s x 2, -14 LUFS ±1.0 / TP <= -1.0 dBTP).

use montacut_ir::model::TrackKind;
use montacut_ir::model::{AssetRole, MediaKind, Project};
use montacut_ir::time::Fps;
use montacut_media::path_escape::resolve_tool_bin;
use montacut_media::probe::hash_file_streaming;
use montacut_media::render::{
    EncodePreset, RenderOptions, render_project_local_with_effects,
};
use montacut_media::recipe::CompareMode;
use serde_json::{Value, json};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

const TARGET_LUFS: f64 = -14.0;
const TOLERANCE_LUFS: f64 = 1.0;
const TRUE_PEAK_MAX_DBTP: f64 = -1.0;
const VIDEO_BITRATE_MBPS: f64 = 18.0;
const AUDIO_BITRATE_KBPS: u32 = 320;
const AUDIO_SAMPLE_RATE: u32 = 48000;
const VIDEO_WIDTH: u32 = 1920;
const VIDEO_HEIGHT: u32 = 1080;
const VIDEO_FPS: u32 = 24;
const TOTAL_FRAMES: i64 = 3384;
const LEADER_FRAMES: i64 = 72;

#[derive(Debug, Clone)]
struct EburSummary {
    integrated_lufs: f64,
    lra: f64,
    true_peak_dbtp: f64,
    threshold_lufs: Option<f64>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn ffmpeg() -> PathBuf {
    resolve_tool_bin("ffmpeg")
}

fn ffprobe() -> PathBuf {
    resolve_tool_bin("ffprobe")
}

fn run_capture(bin: &Path, args: &[String]) -> Result<(bool, Vec<u8>, String), String> {
    let out = Command::new(bin)
        .args(args)
        .output()
        .map_err(|e| format!("spawn {}: {e}", bin.display()))?;
    Ok((
        out.status.success(),
        out.stdout,
        String::from_utf8_lossy(&out.stderr).to_string(),
    ))
}

fn run_ffmpeg_ok(args: &[String]) -> Result<Vec<u8>, String> {
    let (ok, stdout, stderr) = run_capture(&ffmpeg(), args)?;
    if !ok {
        let tail: String = stderr
            .chars()
            .rev()
            .take(1200)
            .collect::<String>()
            .chars()
            .rev()
            .collect();
        return Err(format!("ffmpeg failed: {tail}"));
    }
    Ok(stdout)
}

fn parse_number_between(line: &str, start: &str, end: &str) -> Option<f64> {
    let s = line.find(start)?;
    let rest = &line[s + start.len()..];
    let e = rest.find(end)?;
    rest[..e].trim().parse::<f64>().ok()
}

fn parse_ebur128_output(text: &str) -> Result<EburSummary, String> {
    let idx = text
        .rfind("Integrated loudness:")
        .ok_or_else(|| "ebur128 summary not found".to_string())?;
    let summary = &text[idx..];
    let mut integrated = None;
    let mut lra = None;
    let mut true_peak = None;
    let mut threshold = None;
    for line in summary.lines() {
        let t = line.trim();
        if integrated.is_none() && t.starts_with("I:") {
            integrated = parse_number_between(t, "I:", "LUFS");
            if threshold.is_none() {
                // Threshold is printed on the following line, handled below.
            }
        } else if threshold.is_none() && t.starts_with("Threshold:") && integrated.is_some() {
            threshold = parse_number_between(t, "Threshold:", "LUFS");
        } else if lra.is_none() && t.starts_with("LRA:") {
            lra = parse_number_between(t, "LRA:", "LU");
        } else if true_peak.is_none() && t.starts_with("Peak:") {
            true_peak = parse_number_between(t, "Peak:", "dBFS");
        }
    }
    Ok(EburSummary {
        integrated_lufs: integrated.ok_or_else(|| "ebur128 integrated loudness missing".to_string())?,
        lra: lra.unwrap_or(0.0),
        true_peak_dbtp: true_peak.ok_or_else(|| "ebur128 true peak missing".to_string())?,
        threshold_lufs: threshold,
    })
}

fn stable_ebur_log(path: &Path, log: &str) -> String {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let stable = if name.starts_with("wedding_w4_final.tmp-") && name.ends_with(".mp4") {
        "wedding_w4_final.mp4"
    } else {
        &name
    };
    let mut result = log.replace(path.to_string_lossy().as_ref(), stable);
    if let Some(parent) = path.parent().filter(|p| p.components().count() > 1) {
        result = result.replace(parent.to_string_lossy().as_ref(), ".");
    }
    result = result.replace(name.as_ref(), stable);
    let mut log = String::with_capacity(result.len());
    let mut rest = result.as_str();
    while let Some((prefix, suffix)) = rest.split_once("0x") {
        log.push_str(prefix);
        log.push_str("0x");
        rest = suffix.trim_start_matches(|c: char| c.is_ascii_hexdigit());
        if rest.len() != suffix.len() {
            log.push('0');
        }
    }
    log.push_str(rest);
    log
}

fn measure_ebur128(path: &Path) -> Result<(EburSummary, String), String> {
    let args: Vec<String> = vec![
        "-hide_banner".into(),
        "-nostats".into(),
        "-i".into(),
        path.to_string_lossy().into_owned(),
        "-filter_complex".into(),
        "ebur128=peak=true".into(),
        "-f".into(),
        "null".into(),
        "-".into(),
    ];
    let (ok, _stdout, stderr) = run_capture(&ffmpeg(), &args)?;
    let stderr = stable_ebur_log(path, &stderr);
    if !ok {
        return Err(format!("ebur128 measure failed: {}", stderr.chars().rev().take(1000).collect::<String>().chars().rev().collect::<String>()));
    }
    let summary = parse_ebur128_output(&stderr)?;
    Ok((summary, stderr))
}

fn parse_loudnorm_json(stderr: &str) -> Option<Value> {
    let start = stderr.rfind('{')?;
    let end = stderr[start..].find('}')? + start + 1;
    serde_json::from_str::<Value>(&stderr[start..end]).ok()
}

fn loudness_passes(summary: &EburSummary) -> bool {
    (summary.integrated_lufs - TARGET_LUFS).abs() <= TOLERANCE_LUFS + 1e-9
        && summary.true_peak_dbtp <= TRUE_PEAK_MAX_DBTP + 1e-9
}

fn selected_master<'a>(project: &'a Project, media_root: &Path) -> Result<(&'a montacut_ir::model::MediaAsset, PathBuf), String> {
    let solo = project.timeline.any_solo();
    let tracks: std::collections::HashSet<_> = project.timeline.tracks.iter()
        .filter(|t| t.kind == TrackKind::AudioMaster && t.export_enabled && t.is_output_active(solo))
        .map(|t| &t.track_id)
        .collect();
    let mut candidates: Vec<_> = project.assets.iter().filter(|asset| {
        asset.media_kind == MediaKind::Audio
            && asset.role == AssetRole::MasterAudio
            && project.timeline.clips.iter().any(|clip| {
                clip.enabled && tracks.contains(&clip.track_id) && clip.asset_id == asset.asset_id
            })
    }).collect();
    candidates.sort_by_key(|a| &a.asset_id);
    candidates.dedup_by_key(|a| &a.asset_id);
    let asset = match candidates.as_slice() {
        [] => return Err("master audio requires an enabled clip on an active exported track".into()),
        [asset] => asset,
        _ => {
            let ids = candidates.iter().map(|a| a.asset_id.as_str()).collect::<Vec<_>>();
            return Err(format!("ambiguous master audio assets: {}", ids.join(", ")));
        }
    };
    let invalid = || format!("missing or unsafe master audio asset_id={}", asset.asset_id);
    if project.assets.iter().filter(|a| a.asset_id == asset.asset_id).count() != 1
        || Path::new(&asset.rel_path).is_absolute()
    {
        return Err(invalid());
    }
    let path = montacut_media::resolve_safe_media_path(media_root, &asset.rel_path).map_err(|_| invalid())?;
    Ok((asset, path))
}

#[cfg(test)]
fn wedding_master(project: &Project, root: &Path) -> Result<PathBuf, String> {
    selected_master(project, root).map(|(_, path)| path)
}

fn measured_paths(project: &Project, root: &Path, store: &Path, report: &Value) -> Result<(PathBuf, PathBuf), String> {
    let (asset, master) = selected_master(project, root)?;
    if report["masterAssetId"] != asset.asset_id || report["masterPath"] != asset.rel_path {
        return Err("measured master asset or relative path mismatch".into());
    }
    let wav = Path::new(report["normalizedWav"].as_str().ok_or("normalized WAV missing")?);
    measurement_dir(store, wav)?;
    Ok((master, wav.to_owned()))
}

pub(super) fn remove_measurement(store: &Path, report: &Value) {
    if let Some(path) = report["normalizedWav"].as_str() {
        if let Ok(dir) = measurement_dir(store, Path::new(path)) {
            if fs::remove_file(path).is_ok() {
                let _ = fs::remove_dir(dir);
            }
        }
    }
}

fn measurement_dir<'a>(store: &Path, wav: &'a Path) -> Result<&'a Path, String> {
    let dir = wav.parent().ok_or("invalid measurement directory")?;
    let name = dir.file_name().and_then(|v| v.to_str()).unwrap_or_default();
    let parts: Vec<_> = name.split('-').collect();
    let base = store.canonicalize().map_err(|_| "measurement root unavailable")?;
    if parts.len() != 4 || parts[0] != "w4"
        || parts[1].parse::<u32>().is_err() || parts[2].parse::<u128>().is_err()
        || !parts[3].parse::<u8>().is_ok_and(|attempt| attempt < 128)
        || !parts[1..].iter().all(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
        || wav.as_os_str() != base.join(name).join("wedding_w4_master_norm.wav").as_os_str()
        || !dir.symlink_metadata().is_ok_and(|m| m.is_dir())
        || !wav.symlink_metadata().is_ok_and(|m| m.is_file())
    {
        return Err("unsafe normalized WAV path".into());
    }
    Ok(dir)
}

pub fn validate_measured_report(project: &Project, root: &Path, store: &Path, report: &Value) -> Result<(), String> {
    let (master, wav) = measured_paths(project, root, store, report)?;
    for (path, key, error) in [
        (master, "masterSha256", "master audio changed"),
        (wav, "normalizedWavSha256", "normalized WAV changed"),
    ] {
        let expected = report[key].as_str().ok_or("measurement hash missing")?;
        if hash_file_streaming(&path).map_err(|_| error)? != expected {
            return Err(error.into());
        }
    }
    Ok(())
}

/// Measures the master audio with ebur128, normalizes it to -14 LUFS / TP <= -1.5
/// (AAC-safe margin), then verifies with ebur128 and returns a report JSON.
pub fn measure_and_normalize_loudness(
    project: &Project,
    media_root: &Path,
    work_dir: &Path,
) -> Result<(Value, PrivateDir), String> {
    let (asset, original_master) = selected_master(project, media_root)?;
    fs::create_dir_all(work_dir).map_err(|e| format!("create work_dir: {e}"))?;
    let measurement = PrivateDir::new(work_dir)?;
    let work_dir = &measurement.0;
    let inputs = PrivateDir::new(work_dir)?;
    let master = inputs.0.join("master.wav");
    let master_sha = snapshot_audio(&original_master, &master, None)?;
    let normalized_wav = work_dir.join("wedding_w4_master_norm.wav");
    let tmp_wav = work_dir.join("wedding_w4_master_norm.tmp.wav");

    let (input_summary, _input_log) = measure_ebur128(&master)?;

    // Pass 1: loudnorm measurement JSON for deterministic linear normalization.
    let pass1_args: Vec<String> = vec![
        "-hide_banner".into(),
        "-nostats".into(),
        "-i".into(),
        master.to_string_lossy().into_owned(),
        "-af".into(),
        format!("loudnorm=I={TARGET_LUFS}:TP=-1.5:LRA=20:print_format=json"),
        "-f".into(),
        "null".into(),
        "-".into(),
    ];
    let (ok1, _out1, err1) = run_capture(&ffmpeg(), &pass1_args)?;
    let measured = if ok1 { parse_loudnorm_json(&err1) } else { None };

    let filter = if let Some(m) = measured.as_ref() {
        let field = |k: &str| m.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
        format!(
            "loudnorm=I={TARGET_LUFS}:TP=-1.5:LRA=20:measured_I={}:measured_TP={}:measured_LRA={}:measured_thresh={}:offset={}:linear=true",
            field("input_i"),
            field("input_tp"),
            field("input_lra"),
            field("input_thresh"),
            field("target_offset"),
        )
    } else {
        format!("loudnorm=I={TARGET_LUFS}:TP=-1.5:LRA=20:linear=true")
    };
    let pass2_args: Vec<String> = vec![
        "-y".into(),
        "-v".into(),
        "error".into(),
        "-i".into(),
        master.to_string_lossy().into_owned(),
        "-af".into(),
        filter,
        "-ar".into(),
        AUDIO_SAMPLE_RATE.to_string(),
        "-ac".into(),
        "2".into(),
        "-c:a".into(),
        "pcm_s16le".into(),
        tmp_wav.to_string_lossy().into_owned(),
    ];
    run_ffmpeg_ok(&pass2_args)?;
    fs::rename(&tmp_wav, &normalized_wav).map_err(|e| format!("rename normalized wav: {e}"))?;

    let (mut output_summary, mut verify_log) = measure_ebur128(&normalized_wav)?;
    // Guard against true-peak overshoot after AAC encoding / loudnorm edge cases.
    for _ in 0..3 {
        if loudness_passes(&output_summary) && output_summary.true_peak_dbtp <= -1.2 {
            break;
        }
        let delta = TARGET_LUFS - output_summary.integrated_lufs;
        let limiter = if output_summary.true_peak_dbtp > -1.2 {
            "alimiter=limit=0.831764:level=disabled:attack=5:release=50"
        } else {
            "anull"
        };
        let adjust_args: Vec<String> = vec![
            "-y".into(),
            "-v".into(),
            "error".into(),
            "-i".into(),
            normalized_wav.to_string_lossy().into_owned(),
            "-af".into(),
            format!("volume={delta:.4}dB,{limiter}"),
            "-ar".into(),
            AUDIO_SAMPLE_RATE.to_string(),
            "-ac".into(),
            "2".into(),
            "-c:a".into(),
            "pcm_s16le".into(),
            tmp_wav.to_string_lossy().into_owned(),
        ];
        run_ffmpeg_ok(&adjust_args)?;
        fs::rename(&tmp_wav, &normalized_wav).map_err(|e| format!("rename adjusted wav: {e}"))?;
        let measured = measure_ebur128(&normalized_wav)?;
        output_summary = measured.0;
        verify_log = measured.1;
    }

    let pass = loudness_passes(&output_summary);
    let normalized_abs = fs::canonicalize(&normalized_wav)
        .unwrap_or_else(|_| normalized_wav.clone())
        .to_string_lossy()
        .into_owned();
    let normalized_sha = hash_file_streaming(&normalized_wav).map_err(|e| e.to_string())?;
    let master_path = &asset.rel_path;
    let report = json!({
        "ok": pass,
        "source": "ebur128",
        "measuredAt": now_ms(),
        "target": {
            "integratedLufs": TARGET_LUFS,
            "toleranceLufs": TOLERANCE_LUFS,
            "truePeakMaxDbtp": TRUE_PEAK_MAX_DBTP,
        },
        "input": {
            "path": master_path,
            "integratedLufs": input_summary.integrated_lufs,
            "truePeakDbtp": input_summary.true_peak_dbtp,
            "lra": input_summary.lra,
            "thresholdLufs": input_summary.threshold_lufs,
        },
        "normalization": {
            "mode": if measured.is_some() { "loudnorm-2pass-linear" } else { "loudnorm-single-pass" },
            "targetTruePeakDbtp": -1.5,
            "gainDb": TARGET_LUFS - input_summary.integrated_lufs,
        },
        "output": {
            "integratedLufs": output_summary.integrated_lufs,
            "truePeakDbtp": output_summary.true_peak_dbtp,
            "lra": output_summary.lra,
            "thresholdLufs": output_summary.threshold_lufs,
        },
        "integratedLufs": output_summary.integrated_lufs,
        "truePeakDbtp": output_summary.true_peak_dbtp,
        "lra": output_summary.lra,
        "pass": pass,
        "masterPath": master_path,
        "masterAssetId": asset.asset_id,
        "masterSha256": master_sha,
        "normalizedWav": normalized_abs,
        "normalizedWavSha256": normalized_sha,
        "ebur128Report": verify_log,
    });
    Ok((report, measurement))
}

fn check_faststart(path: &Path) -> Result<bool, String> {
    let mut f = fs::File::open(path).map_err(|e| e.to_string())?;
    let mut buf = vec![0u8; 8 * 1024 * 1024];
    let n = f.read(&mut buf).map_err(|e| e.to_string())?;
    buf.truncate(n);
    let find = |needle: &[u8]| -> Option<usize> {
        buf.windows(needle.len()).position(|w| w == needle)
    };
    let moov = find(b"moov");
    let mdat = find(b"mdat");
    Ok(matches!((moov, mdat), (Some(m), Some(d)) if m < d))
}

fn probe_json(path: &Path) -> Result<Value, String> {
    let args: Vec<String> = vec![
        "-v".into(),
        "error".into(),
        "-print_format".into(),
        "json".into(),
        "-show_streams".into(),
        "-show_format".into(),
        path.to_string_lossy().into_owned(),
    ];
    let (ok, stdout, stderr) = run_capture(&ffprobe(), &args)?;
    if !ok {
        return Err(format!("ffprobe failed: {stderr}"));
    }
    serde_json::from_slice(&stdout).map_err(|e| format!("parse ffprobe json: {e}"))
}

fn num_from(v: &Value, key: &str) -> Option<f64> {
    match v.get(key) {
        Some(Value::Number(n)) => n.as_f64(),
        Some(Value::String(s)) => s.parse::<f64>().ok(),
        _ => None,
    }
}

fn measure_leader_window(mp4: &Path, start: Option<f64>, duration: f64) -> Result<(usize, f64), String> {
    let mut args: Vec<String> = vec!["-v".into(), "error".into()];
    if let Some(ss) = start {
        args.extend(["-ss".into(), format!("{ss:.6}")]);
    }
    args.extend([
        "-i".into(),
        mp4.to_string_lossy().into_owned(),
        "-t".into(),
        format!("{duration:.6}"),
        "-vf".into(),
        "scale=64:36,format=gray".into(),
        "-f".into(),
        "rawvideo".into(),
        "-".into(),
    ]);
    let bytes = run_ffmpeg_ok(&args)?;
    let frame_size = 64 * 36;
    if frame_size == 0 {
        return Ok((0, 255.0));
    }
    let frames = bytes.len() / frame_size;
    let mut max_avg = 0.0_f64;
    for frame in bytes.chunks_exact(frame_size) {
        let sum: u64 = frame.iter().map(|b| *b as u64).sum();
        let avg = sum as f64 / frame_size as f64;
        if avg > max_avg {
            max_avg = avg;
        }
    }
    Ok((frames, max_avg))
}

fn measure_black_leader(mp4: &Path) -> Result<Value, String> {
    let (before_frames, before_max) = measure_leader_window(mp4, None, 3.0)?;
    let (after_frames, after_max) = measure_leader_window(mp4, Some(138.0), 3.0)?;
    let pass = before_frames >= 70 && after_frames >= 70 && before_max < 8.0 && after_max < 8.0;
    Ok(json!({
        "beforeFrames": before_frames,
        "afterFrames": after_frames,
        "beforeMaxLuma": before_max,
        "afterMaxLuma": after_max,
        "threshold": 8.0,
        "pass": pass,
    }))
}

fn audio_encoder() -> &'static str {
    if cfg!(target_os = "macos") {
        "aac_at"
    } else {
        "aac"
    }
}

pub(super) struct PrivateDir(pub(super) PathBuf);

impl PrivateDir {
    pub(super) fn new(parent: &Path) -> Result<Self, String> {
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
        let mut builder = fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        for attempt in 0..128 {
            let path = parent.join(format!("w4-{}-{stamp}-{attempt}", std::process::id()));
            match builder.create(&path) {
                Ok(()) => {
                    #[cfg(unix)]
                    {
                        use std::os::unix::fs::PermissionsExt;
                        fs::set_permissions(&path, fs::Permissions::from_mode(0o700))
                            .map_err(|e| format!("chmod private directory: {e}"))?;
                    }
                    return Ok(Self(path));
                }
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(format!("create private directory: {e}")),
            }
        }
        Err("W4 directory collisions".into())
    }

    pub(super) fn keep(mut self) {
        self.0.clear();
    }
}

impl Drop for PrivateDir {
    fn drop(&mut self) {
        if !self.0.as_os_str().is_empty() {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
}

fn copy_snapshot(source: &Path, dest: &Path) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::fs::PermissionsExt;
        // A failed clone may leave a partial file.
        if Command::new("/bin/cp")
            .arg("-c")
            .arg(source)
            .arg(dest)
            .status()
            .is_ok_and(|status| status.success())
            && fs::set_permissions(dest, fs::Permissions::from_mode(0o600)).is_ok()
        {
            return Ok(());
        }
        match fs::remove_file(dest) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    let mut input = fs::File::open(source).map_err(|e| e.to_string())?;
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut output = options.open(dest).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        output
            .set_permissions(fs::Permissions::from_mode(0o600))
            .map_err(|e| e.to_string())?;
    }
    std::io::copy(&mut input, &mut output).map_err(|e| e.to_string())?;
    Ok(())
}

fn snapshot_audio(
    source: &Path,
    dest: &Path,
    expected: Option<(&str, &str)>,
) -> Result<String, String> {
    copy_snapshot(source, dest)?;
    let hash = hash_file_streaming(dest).map_err(|e| e.to_string())?;
    if let Some((value, message)) = expected {
        if value != hash {
            return Err(message.into());
        }
    }
    Ok(hash)
}

pub(super) fn output_lock() -> std::sync::MutexGuard<'static, ()> {
    static OUTPUT: std::sync::Mutex<()> = std::sync::Mutex::new(());
    OUTPUT
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn render_input_asset_ids(project: &Project) -> std::collections::HashSet<String> {
    let any_solo = project.timeline.any_solo();
    let tracks: std::collections::HashSet<_> = project.timeline.tracks.iter()
        .filter(|t| t.export_enabled && t.is_output_active(any_solo) && !t.kind.is_guide_audio())
        .map(|t| t.track_id.as_str())
        .collect();
    // Match the recipe's last entry for each asset ID.
    let roles: std::collections::HashMap<_, _> = project.assets.iter()
        .map(|a| (a.asset_id.as_str(), a.role))
        .collect();
    project.timeline.clips.iter()
        .filter(|c| c.enabled && tracks.contains(c.track_id.as_str()))
        .filter(|c| !roles.get(c.asset_id.as_str()).is_some_and(|role| role.is_guide_audio()))
        .map(|c| c.asset_id.clone())
        .collect()
}

fn snapshot_assets(
    assets: &mut [montacut_ir::model::MediaAsset],
    used: &std::collections::HashSet<String>,
    media_root: &Path,
    private: &Path,
    master: &Path,
    normalized_path: &Path,
    report: &Value,
) -> Result<(), String> {
    let private = fs::canonicalize(private).map_err(|e| e.to_string())?;
    let master_copy = private.join("master.wav");
    let normalized_copy = private.join("normalized.wav");
    let expected_master = report["masterSha256"]
        .as_str()
        .ok_or("master hash missing")?;
    let expected_normalized = report["normalizedWavSha256"]
        .as_str()
        .ok_or("normalized hash missing")?;
    let master_hash = snapshot_audio(
        master,
        &master_copy,
        Some((expected_master, "master audio changed")),
    )?;
    let normalized_hash = snapshot_audio(
        normalized_path,
        &normalized_copy,
        Some((expected_normalized, "normalized WAV changed")),
    )?;

    let selected = report["masterAssetId"].as_str().ok_or("master asset ID missing")?;
    if assets.iter().filter(|a| a.asset_id == selected && a.media_kind == MediaKind::Audio).count() != 1 {
        return Err("invalid measured master asset ID".into());
    }
    let master_abs = fs::canonicalize(master).map_err(|e| e.to_string())?;
    let mut copies = std::collections::HashMap::new();
    let last: std::collections::HashMap<_, _> = assets.iter().enumerate()
        .map(|(index, asset)| (asset.asset_id.clone(), index)).collect();
    for (index, asset) in assets.iter_mut().enumerate() {
        if asset.asset_id != selected && (!used.contains(&asset.asset_id) || last[&asset.asset_id] != index) {
            continue;
        }
        let direct = Path::new(&asset.rel_path);
        let error = |reason: String| {
            let name = direct.file_name().unwrap_or_default();
            format!("asset_id={} file={name:?}: {reason}", asset.asset_id)
        };
        let source = montacut_media::resolve_safe_media_path(media_root, &asset.rel_path)
            .map_err(|_| error("missing or unsafe render input".into()))?;
        let path = if asset.asset_id == selected {
            if source != master_abs {
                return Err("measured asset path changed".into());
            }
            asset.content_sha256 = normalized_hash.clone();
            &normalized_copy
        } else if source == master_abs {
            asset.content_sha256 = master_hash.clone();
            &master_copy
        } else {
            let entry = copies.entry(source);
            let (dest, hash) = match entry {
                std::collections::hash_map::Entry::Occupied(existing) => existing.into_mut(),
                std::collections::hash_map::Entry::Vacant(new) => {
                    let mut dest = private.join(format!("asset-{index}"));
                    if let Some(ext) = direct.extension().and_then(|e| e.to_str()).filter(|ext| {
                        ext.len() <= 32 && ext.bytes().all(|b| b.is_ascii_alphanumeric())
                    }) {
                        dest.set_extension(ext);
                    }
                    copy_snapshot(new.key(), &dest).map_err(&error)?;
                    let hash = hash_file_streaming(&dest).map_err(|e| error(e.to_string()))?;
                    new.insert((dest, hash))
                }
            };
            let expected = asset.content_sha256.to_ascii_lowercase();
            let digest = expected.strip_prefix("sha256:").unwrap_or(&expected);
            if !expected.is_empty() && !(digest.len() == 64 && digest.bytes().all(|b| b == b'0')) && digest != hash {
                return Err(error("invalid or mismatched snapshot SHA-256".into()));
            }
            asset.content_sha256.clone_from(hash);
            dest
        };
        asset.rel_path = path.to_str().ok_or("invalid snapshot path")?.to_owned();
    }
    Ok(())
}

struct PendingMp4(PathBuf);

impl PendingMp4 {
    fn new(dir: &Path) -> Result<Self, String> {
        let pid = std::process::id();
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
        for attempt in 0..128 {
            let path = dir.join(format!("wedding_w4_final.tmp-{pid}-{stamp}-{attempt}.mp4"));
            match fs::File::create_new(&path) {
                Ok(_) => return Ok(Self(path)),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(format!("reserve temporary MP4: {e}")),
            }
        }
        Err("temporary MP4 name collisions".into())
    }

    fn publish(mut self, dest: &Path, checks: &[Value]) -> Result<(), String> {
        let failures: Vec<_> = checks.iter().filter(|c| c["pass"] != true)
            .map(|c| format!("{}: {}", c["id"], c["detail"])).collect();
        if !failures.is_empty() {
            return Err(format!("W4 verification failed: {}", failures.join(", ")));
        }
        fs::rename(&self.0, dest).map_err(|e| format!("publish final MP4: {e}"))?;
        self.0.clear();
        Ok(())
    }
}

impl Drop for PendingMp4 {
    fn drop(&mut self) {
        if !self.0.as_os_str().is_empty() {
            let _ = fs::remove_file(&self.0);
        }
    }
}

struct OutputBackup {
    target: PathBuf,
    original: Option<PathBuf>,
}

fn restore_bundle(stage: &mut PrivateDir, backups: &[OutputBackup]) -> Result<(), String> {
    let mut errors = Vec::new();
    for backup in backups.iter().rev() {
        let result = match &backup.original {
            Some(old) => fs::rename(old, &backup.target),
            None => fs::remove_file(&backup.target),
        };
        if let Err(error) = result {
            let recovery = backup.original.as_ref().unwrap_or(&backup.target);
            errors.push(format!("{}: {error} (recovery: {})", backup.target.display(), recovery.display()));
        }
    }
    if errors.is_empty() {
        return Ok(());
    }
    // Retain the stage for manual recovery even when called from Drop.
    stage.0.clear();
    Err(errors.join(", "))
}

fn publish_bundle(
    stage: &mut PrivateDir, pending: PendingMp4, dest: &Path, checks: &[Value], files: &[(PathBuf, PathBuf)],
) -> Result<Vec<OutputBackup>, String> {
    let mut backups = Vec::new();
    let targets = files.iter().map(|(target, _)| target.as_path()).chain(std::iter::once(dest));
    for (index, target) in targets.enumerate() {
        let backup = pending.0.with_file_name(format!("backup-{index}"));
        let original = if target.try_exists().map_err(|e| format!("inspect output: {e}"))? {
            if !target.is_file() { return Err("invalid output destination".into()); }
            fs::hard_link(target, &backup).map_err(|e| format!("backup output: {e}"))?;
            Some(backup)
        } else {
            None
        };
        backups.push(OutputBackup { target: target.to_owned(), original });
    }
    let mut published = 0;
    let result = (|| {
        for (target, tmp) in files {
            fs::rename(tmp, target).map_err(|e| format!("publish output metadata: {e}"))?;
            published += 1;
        }
        pending.publish(dest, checks)
    })();
    if let Err(error) = result {
        restore_bundle(stage, &backups[..published])
            .map_err(|e| format!("{error}, output rollback failed: {e}"))?;
        return Err(error);
    }
    Ok(backups)
}

pub(crate) struct PublishedOutput {
    pub(crate) report: Value,
    backups: Vec<OutputBackup>,
    _stage: PrivateDir,
    _guard: std::sync::MutexGuard<'static, ()>,
}

impl PublishedOutput {
    pub(crate) fn commit(mut self) -> Value {
        self.backups.clear();
        self.report.take()
    }

    pub(crate) fn rollback(mut self) -> Result<(), String> {
        restore_bundle(&mut self._stage, &std::mem::take(&mut self.backups))
    }
}

impl Drop for PublishedOutput {
    fn drop(&mut self) {
        if !self.backups.is_empty() {
            let _ = restore_bundle(&mut self._stage, &self.backups);
        }
    }
}

pub(crate) struct StagedOutput {
    pending: PendingMp4,
    dest: PathBuf,
    files: Vec<(PathBuf, PathBuf)>,
    checks: Vec<Value>,
    report: Value,
    _stage: PrivateDir,
    _guard: std::sync::MutexGuard<'static, ()>,
}

impl StagedOutput {
    pub(crate) fn publish_if_current(mut self, current: bool) -> Result<Option<PublishedOutput>, String> {
        if !current {
            return Ok(None);
        }
        let backups = publish_bundle(&mut self._stage, self.pending, &self.dest, &self.checks, &self.files)?;
        Ok(Some(PublishedOutput {
            report: self.report, backups, _stage: self._stage, _guard: self._guard,
        }))
    }
}

#[cfg(test)]
pub fn run_w4_output(
    project: &Project,
    media_root: &Path,
    wedding: &Value,
    out_dir: &Path,
    store: &Path,
) -> Result<Value, String> {
    stage_w4_output(project, media_root, wedding, out_dir, store)?
        .publish_if_current(true)?.map(PublishedOutput::commit).ok_or_else(|| "output discarded".into())
}

fn stable_output_report(mut report: Value) -> Value {
    if let Some(fields) = report.as_object_mut() {
        for key in ["generatedAt", "elapsedMs", "normalizedWav"] {
            fields.remove(key);
        }
        for key in ["outputPath", "baseMp4", "baseWav", "reportPath", "ebur128ReportPath"] {
            if let Some(value) = fields.remove(key) {
                if let Some(name) = value.as_str()
                    .and_then(|path| path.trim_end_matches(['/', '\\']).rsplit(['/', '\\']).next())
                    .filter(|name| !matches!(*name, "" | "." | ".."))
                {
                    fields.insert(key.into(), Value::String(name.into()));
                }
            }
        }
    }
    report
}

fn wedding_font_binding_report() -> Result<Vec<Value>, String> {
    let fonts = montacut_media::font_resolve::resolve_bundled_wedding_fonts()
        .map_err(|e| format!("bundled wedding font binding failed: {e}"))?;
    let mut out = Vec::with_capacity(fonts.len());
    for font in fonts {
        let path = Path::new(&font.font_path);
        if !path.is_absolute() || !path.is_file() {
            return Err(format!(
                "bound wedding font '{}' is not an absolute existing file: {}",
                font.font_id, font.font_path
            ));
        }
        let dir = path.parent().unwrap_or_else(|| Path::new(""));
        let license_name = if font.font_id == "Noto Serif KR" {
            "OFL-NotoSerifKR.txt"
        } else {
            "OFL-CormorantGaramond.txt"
        };
        let license_path = dir.join(license_name);
        if !license_path.is_file() {
            return Err(format!(
                "missing OFL license file for bundled font '{}': {}",
                font.font_id,
                license_path.display()
            ));
        }
        let license_abs = license_path
            .canonicalize()
            .unwrap_or_else(|_| license_path.clone());
        let license_sha = hash_file_streaming(&license_abs)
            .map_err(|e| format!("hash license {}: {e}", license_abs.display()))?;
        out.push(json!({
            "fontId": font.font_id,
            "path": font.font_path,
            "absolute": true,
            "sha256": font.font_sha256,
            "license": "OFL-1.1",
            "licenseFile": license_abs.to_string_lossy(),
            "licenseFileSha256": license_sha,
        }));
    }
    Ok(out)
}

pub(crate) fn stage_w4_output(
    project: &Project,
    media_root: &Path,
    wedding: &Value,
    out_dir: &Path,
    store: &Path,
) -> Result<StagedOutput, String> {
    let _output_guard = output_lock();
    let bound_fonts = wedding_font_binding_report()?;
    let report = &wedding["w4"]["loudness"];
    let (master, normalized_path) = measured_paths(project, media_root, store, report)?;

    fs::create_dir_all(out_dir).map_err(|e| format!("create out_dir: {e}"))?;
    let stage = PrivateDir::new(out_dir)?;
    let base_mp4 = stage.0.join("wedding_w4_base.mp4");
    let base_wav = stage.0.join("wedding_w4_base.wav");
    let final_mp4 = out_dir.join("wedding_w4_final.mp4");
    let pass_prefix = stage.0.join("wedding_w4_x264_pass");
    let report_path = out_dir.join("wedding_w4_output_report.json");
    let ebur_report_path = out_dir.join("wedding_w4_ebur128.txt");

    let inputs = PrivateDir::new(out_dir)?;
    let mut project = project.clone();
    let used = render_input_asset_ids(&project);
    snapshot_assets(
        &mut project.assets,
        &used,
        media_root,
        &inputs.0,
        &master,
        &normalized_path,
        report,
    )?;

    let seq = &mut project.timeline.sequence;
    seq.width = VIDEO_WIDTH;
    seq.height = VIDEO_HEIGHT;
    seq.fps = Fps {
        num: VIDEO_FPS,
        den: 1,
    };
    seq.audio_sample_rate = AUDIO_SAMPLE_RATE;

    // Base render: exact timeline frames/effects via the engine (single pass).
    render_project_local_with_effects(
        &project,
        media_root,
        &base_mp4,
        &base_wav,
        None,
        RenderOptions {
            compare_mode: CompareMode::SwBitExact,
            preset: EncodePreset::Veryfast,
        },
        None,
    )
    .map_err(|e| format!("base render: {e}"))?;

    let pass_prefix_s = pass_prefix.to_string_lossy().into_owned();
    let common_video = vec![
        "-c:v".to_string(),
        "libx264".into(),
        "-preset".into(),
        "veryfast".into(),
        "-profile:v".into(),
        "high".into(),
        "-level".into(),
        "4.2".into(),
        "-pix_fmt".into(),
        "yuv420p".into(),
        "-b:v".into(),
        "18M".into(),
        "-maxrate".into(),
        "18M".into(),
        "-bufsize".into(),
        "36M".into(),
        "-x264-params".into(),
        "filler=1:threads=1:lookahead-threads=1:sliced-threads=0".into(),
    ];

    let mut pass1: Vec<String> = vec![
        "-y".into(),
        "-v".into(),
        "error".into(),
        "-i".into(),
        base_mp4.to_string_lossy().into_owned(),
        "-map".into(),
        "0:v:0".into(),
        "-an".into(),
    ];
    pass1.extend(common_video.clone());
    pass1.extend([
        "-pass".into(),
        "1".into(),
        "-passlogfile".into(),
        pass_prefix_s.clone(),
        "-f".into(),
        "null".into(),
        "-".into(),
    ]);
    run_ffmpeg_ok(&pass1)?;

    let pending = PendingMp4::new(&stage.0)?;
    let mut pass2: Vec<String> = vec![
        "-y".into(),
        "-v".into(),
        "error".into(),
        "-i".into(),
        base_mp4.to_string_lossy().into_owned(),
        "-i".into(),
        base_wav.to_string_lossy().into_owned(),
        "-map".into(),
        "0:v:0".into(),
        "-map".into(),
        "1:a:0".into(),
    ];
    pass2.extend(common_video);
    pass2.extend([
        "-pass".into(),
        "2".into(),
        "-passlogfile".into(),
        pass_prefix_s.clone(),
        "-c:a".into(),
        audio_encoder().into(),
        "-b:a".into(),
        format!("{AUDIO_BITRATE_KBPS}k"),
        "-ar".into(),
        AUDIO_SAMPLE_RATE.to_string(),
        "-ac".into(),
        "2".into(),
        "-movflags".into(),
        "+faststart".into(),
        "-colorspace".into(),
        "bt709".into(),
        "-color_primaries".into(),
        "bt709".into(),
        "-color_trc".into(),
        "bt709".into(),
        "-color_range".into(),
        "tv".into(),
        "-map_metadata".into(),
        "-1".into(),
        "-f".into(),
        "mp4".into(),
        pending.0.to_string_lossy().into_owned(),
    ]);
    run_ffmpeg_ok(&pass2)?;
    for suffix in ["-0.log", ".log", "-0.log.mbtree", ""] {
        let _ = fs::remove_file(format!("{}{suffix}", pass_prefix.to_string_lossy()));
    }

    let probe = probe_json(&pending.0).map_err(|e| format!("container: {e}"))?;
    let streams = probe.get("streams").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let v = streams
        .iter()
        .find(|s| s.get("codec_type").and_then(|x| x.as_str()) == Some("video"))
        .cloned()
        .ok_or_else(|| "videoCodec: final mp4 missing video stream".to_string())?;
    let a = streams
        .iter()
        .find(|s| s.get("codec_type").and_then(|x| x.as_str()) == Some("audio"))
        .cloned()
        .ok_or_else(|| "audio: final mp4 missing audio stream".to_string())?;
    let fmt = probe.get("format").cloned().unwrap_or_else(|| json!({}));

    let video_bit_rate = num_from(&v, "bit_rate").unwrap_or(0.0);
    let audio_bit_rate = num_from(&a, "bit_rate").unwrap_or(0.0);
    let video_mbps = video_bit_rate / 1_000_000.0;
    let audio_kbps = audio_bit_rate / 1000.0;
    let duration = num_from(&fmt, "duration").unwrap_or(0.0);
    let nb_frames = num_from(&v, "nb_frames").unwrap_or(0.0) as i64;
    let width = v.get("width").and_then(|x| x.as_u64()).unwrap_or(0) as u32;
    let height = v.get("height").and_then(|x| x.as_u64()).unwrap_or(0) as u32;
    let fps_str = v.get("r_frame_rate").and_then(|x| x.as_str()).unwrap_or("").to_string();
    let profile = v.get("profile").and_then(|x| x.as_str()).unwrap_or("").to_string();
    let level = v.get("level").and_then(|x| x.as_u64()).unwrap_or(0);
    let v_codec = v.get("codec_name").and_then(|x| x.as_str()).unwrap_or("").to_string();
    let a_codec = a.get("codec_name").and_then(|x| x.as_str()).unwrap_or("").to_string();
    let a_sr = a.get("sample_rate").and_then(|x| x.as_str()).unwrap_or("0").parse::<u32>().unwrap_or(0);
    let a_ch = a.get("channels").and_then(|x| x.as_u64()).unwrap_or(0) as u32;
    let faststart = check_faststart(&pending.0).map_err(|e| format!("faststart: {e}"))?;
    let (ebur, ebur_log) = measure_ebur128(&pending.0).map_err(|e| format!("ebur128: {e}"))?;
    let ebur_pass = loudness_passes(&ebur);
    let black_leader = measure_black_leader(&pending.0).map_err(|e| format!("blackLeader: {e}"))?;
    let bytes = fs::metadata(&pending.0).map_err(|e| format!("bytes: {e}"))?.len();
    let sha256 = hash_file_streaming(&pending.0).map_err(|e| format!("sha256: {e}"))?;

    let container_pass = fmt
        .get("format_name")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_lowercase()
        .contains("mp4");
    let video_codec_pass = v_codec == "h264" && profile == "High" && level == 42;
    let geometry_pass = width == VIDEO_WIDTH
        && height == VIDEO_HEIGHT
        && fps_str == "24/1"
        && nb_frames == TOTAL_FRAMES
        && (duration - 141.0).abs() < 0.1;
    let bitrate_pass = (video_mbps - VIDEO_BITRATE_MBPS).abs() <= 4.0;
    let audio_pass = a_codec == "aac"
        && a_sr == AUDIO_SAMPLE_RATE
        && a_ch == 2
        && (audio_kbps - AUDIO_BITRATE_KBPS as f64).abs() <= 30.0;
    let black_pass = black_leader.get("pass").and_then(|x| x.as_bool()) == Some(true);
    let checks = vec![
        json!({"id":"container","label":"MP4 컨테이너","pass":container_pass,"detail":fmt.get("format_name").and_then(|x| x.as_str()).unwrap_or("")}),
        json!({"id":"videoCodec","label":"H.264 High@L4.2","pass":video_codec_pass,"detail":format!("{v_codec} {profile}@L{}", level as f64 / 10.0)}),
        json!({"id":"geometry","label":"1920×1080 · 24fps · 3384f · 141s","pass":geometry_pass,"detail":format!("{width}×{height} · {fps_str} · {nb_frames}f · {duration:.3}s")}),
        json!({"id":"vbr2pass","label":"VBR 2-pass 18Mbps","pass":bitrate_pass,"detail":format!("2-pass · target 18Mbps · actual {video_mbps:.2}Mbps")}),
        json!({"id":"audio","label":"AAC 48kHz 320kbps","pass":audio_pass,"detail":format!("{a_codec} {a_sr}Hz {a_ch}ch {audio_kbps:.0}kbps")}),
        json!({"id":"faststart","label":"faststart (moov < mdat)","pass":faststart,"detail":if faststart {"moov before mdat"} else {"moov after mdat"}}),
        json!({"id":"blackLeader","label":"블랙리더 앞뒤 3초 실측","pass":black_pass,"detail":format!("before max {:.1} · after max {:.1}", black_leader["beforeMaxLuma"].as_f64().unwrap_or(0.0), black_leader["afterMaxLuma"].as_f64().unwrap_or(0.0))}),
        json!({"id":"ebur128","label":"ebur128 -14 LUFS ±1.0 · TP ≤ -1.0 dBTP","pass":ebur_pass,"detail":format!("I {:.1} LUFS · TP {:.1} dBTP", ebur.integrated_lufs, ebur.true_peak_dbtp)}),
    ];

    let report = stable_output_report(json!({
        "reportWritten": true,
        "ok": true,
        "pass": true,
        "outputPath": final_mp4.to_string_lossy(),
        "fonts": bound_fonts,
        "baseMp4": out_dir.join("wedding_w4_base.mp4").to_string_lossy(),
        "baseWav": out_dir.join("wedding_w4_base.wav").to_string_lossy(),
        "bytes": bytes,
        "sha256": sha256,
        "reportPath": report_path.to_string_lossy(),
        "ebur128ReportPath": ebur_report_path.to_string_lossy(),
        "masterAssetId": report["masterAssetId"],
        "encode": {
            "passes": 2,
            "rateControl": "VBR",
            "targetBitrateMbps": VIDEO_BITRATE_MBPS,
            "preset": "veryfast",
            "faststart": faststart,
            "audioEncoder": audio_encoder(),
            "audioBitrateKbps": AUDIO_BITRATE_KBPS,
        },
        "ffprobe": {
            "format": {
                "formatName": fmt.get("format_name"),
                "duration": duration,
                "size": fmt.get("size"),
                "bitRate": num_from(&fmt, "bit_rate"),
            },
            "video": {
                "codec": v_codec,
                "profile": profile,
                "level": level,
                "width": width,
                "height": height,
                "fps": fps_str,
                "nbFrames": nb_frames,
                "bitRate": video_bit_rate,
                "pixFmt": v.get("pix_fmt"),
                "colorSpace": v.get("color_space"),
            },
            "audio": {
                "codec": a_codec,
                "profile": a.get("profile"),
                "sampleRate": a_sr,
                "channels": a_ch,
                "bitRate": audio_bit_rate,
                "duration": num_from(&a, "duration"),
            },
        },
        "ebur128": {
            "integratedLufs": ebur.integrated_lufs,
            "truePeakDbtp": ebur.true_peak_dbtp,
            "lra": ebur.lra,
            "thresholdLufs": ebur.threshold_lufs,
            "pass": ebur_pass,
            "target": {
                "integratedLufs": TARGET_LUFS,
                "toleranceLufs": TOLERANCE_LUFS,
                "truePeakMaxDbtp": TRUE_PEAK_MAX_DBTP,
            },
        },
        "blackLeader": black_leader,
        "faststart": faststart,
        "checks": checks,
        "preset": {
            "container": "mp4",
            "video": {"codec":"h264","profile":"High","level":"4.2","levelNumber":42,"width":VIDEO_WIDTH,"height":VIDEO_HEIGHT,"fps":VIDEO_FPS,"rateControl":"VBR","passes":2,"bitrateMbps":18,"pixFmt":"yuv420p"},
            "audio": {"codec":"aac","sampleRate":AUDIO_SAMPLE_RATE,"channels":2,"bitrateKbps":AUDIO_BITRATE_KBPS},
            "faststart": true,
            "blackLeader": {"beforeSeconds":3,"afterSeconds":3,"beforeFrames":LEADER_FRAMES,"afterFrames":LEADER_FRAMES},
            "loudness": {"targetLufs":TARGET_LUFS,"toleranceLufs":TOLERANCE_LUFS,"truePeakMaxDbtp":TRUE_PEAK_MAX_DBTP,"measure":"ebur128"},
        },
    }));
    let bytes_json = serde_json::to_vec_pretty(&report).map_err(|e| format!("serialize report: {e}"))?;
    let log = stage.0.join("log");
    let metadata = stage.0.join("report");
    fs::write(&log, ebur_log.as_bytes()).map_err(|e| format!("stage log: {e}"))?;
    fs::write(&metadata, bytes_json).map_err(|e| format!("stage report: {e}"))?;
    Ok(StagedOutput {
        pending, dest: final_mp4, checks, report,
        files: vec![
            (out_dir.join("wedding_w4_base.mp4"), base_mp4),
            (out_dir.join("wedding_w4_base.wav"), base_wav),
            (ebur_report_path, log),
            (report_path, metadata),
        ],
        _stage: stage, _guard: _output_guard,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wedding_stable_logs_and_safe_cleanup() {
        let root = PrivateDir::new(&std::env::temp_dir()).unwrap();
        for (file, stable) in [("wedding_w4_master_norm.wav", "wedding_w4_master_norm.wav"),
                               ("wedding_w4_final.tmp-1-2-0.mp4", "wedding_w4_final.mp4")] {
            for n in [1, 2] {
                let path = PathBuf::from(format!("/tmp/w4-{n}-3-0/{}", file.replace("-1-", &format!("-{n}-"))));
                assert_eq!(stable_ebur_log(&path, &format!("Input '{}' Summary: -14.05", path.display())),
                           format!("Input '{stable}' Summary: -14.05"));
            }
        }
        for dir in [root.0.join("w4-1-2-128"), root.0.join("other"), root.0.join("outside/w4-1-2-0")] {
            fs::create_dir_all(&dir).unwrap();
            let wav = dir.join("wedding_w4_master_norm.wav");
            fs::write(&wav, "keep").unwrap();
            remove_measurement(&root.0, &json!({"normalizedWav":wav}));
            assert!(wav.exists());
        }
    }

    #[test]
    fn wedding_log_addresses() {
        let summary = "Summary:\nIntegrated loudness:\n I: -14.05 LUFS\n Threshold: -24.1 LUFS\n LRA: 3.2 LU\n Peak: -1.0 dBFS";
        for (n, addr) in [(1, "0xAb1"), (2, "0xabcdef012345")] {
            let path = PathBuf::from(format!("/tmp/w4-{n}-3-0/wedding_w4_final.tmp-{n}.mp4"));
            let raw = format!("[in#0/wav @ {addr}] {}\n[Parsed_ebur128_0 @ {addr}] {summary}", path.display());
            let log = stable_ebur_log(&path, &raw);
            assert_eq!(log, format!("[in#0/wav @ 0x0] wedding_w4_final.mp4\n[Parsed_ebur128_0 @ 0x0] {summary}"));
            for text in [&raw, &log] {
                assert_eq!(parse_ebur128_output(text).unwrap().integrated_lufs, -14.05);
            }
        }
    }

    #[test]
    fn wedding_cleanup_only_verified_wav() {
        let root = PrivateDir::new(&std::env::temp_dir()).unwrap();
        for extra in [true, false] {
            let dir = PrivateDir::new(&root.0.canonicalize().unwrap()).unwrap();
            let wav = dir.0.join("wedding_w4_master_norm.wav");
            fs::write(&wav, "wav").unwrap();
            if extra {
                fs::create_dir(dir.0.join("child")).unwrap();
                fs::write(dir.0.join("notes"), "keep").unwrap();
            }
            remove_measurement(&root.0, &json!({"normalizedWav":wav}));
            assert!(!wav.exists());
            assert_eq!(dir.0.exists(), extra);
            if extra {
                assert!(dir.0.join("child").is_dir());
                assert_eq!(fs::read(dir.0.join("notes")).unwrap(), b"keep");
            }
        }
    }

    fn fixture(root: &PrivateDir) -> Vec<montacut_ir::model::MediaAsset> {
        use montacut_ir::model::*;
        use montacut_ir::time::RationalTime;
        let names = [
            "master.wav",
            "video.mov",
            "image.png",
            "other.wav",
            "./video.mov",
            "normalized.wav",
            "./master.wav",
        ];
        let mut assets = Vec::new();
        for (index, name) in names.iter().enumerate() {
            fs::write(root.0.join(name), name.trim_start_matches("./")).unwrap();
            assets.push(MediaAsset {
                asset_id: format!("asset-{index}"),
                rel_path: name.to_string(),
                content_sha256: "0".repeat(64),
                media_kind: match index {
                    1 | 4 => MediaKind::Video,
                    2 => MediaKind::Image,
                    _ => MediaKind::Audio,
                },
                role: if index == 0 {
                    AssetRole::MasterAudio
                } else {
                    AssetRole::VocalGuide
                },
                sub_role: None,
                source_part_id: None,
                pool_status: PoolStatus::ActiveValid,
                quarantine_reason: None,
                stream_timebase: 1,
                source_start: RationalTime::new(0, 1, 1),
                duration: RationalTime::new(1, 1, 1),
                embedded_audio_present: false,
                proxy_map_ref: None,
                vfr_pts_map: None,
                status: AssetStatus::Online,
                rights_note: String::new(),
            });
        }
        assets[1].content_sha256 = format!("sha256:{}", hash_file_streaming(&root.0.join("video.mov")).unwrap());
        assets[2].content_sha256.clear();
        assets
    }

    #[test]
    fn wedding_master_requires_active_exported_clip() {
        let root = PrivateDir::new(&std::env::temp_dir()).unwrap();
        let mut project = crate::u08_harness::assemble_htp_chorus_v0_project(fixture(&root), "w4");
        project.assets[0].asset_id = "htp_master_audio".into();
        assert_eq!(selected_master(&project, &root.0).unwrap().0.asset_id, "htp_master_audio");
        for reason in ["mute", "export", "solo", "disabled"] {
            let mut inactive = project.clone();
            match reason {
                "mute" => inactive.timeline.tracks[1].muted = true,
                "export" => inactive.timeline.tracks[1].export_enabled = false,
                "solo" => inactive.timeline.tracks[0].solo = true,
                _ => inactive.timeline.clips[0].enabled = false,
            }
            assert!(wedding_master(&inactive, &root.0).unwrap_err().contains("active exported track"), "{reason}");
        }
        project.assets[3].role = AssetRole::MasterAudio;
        assert_eq!(selected_master(&project, &root.0).unwrap().0.asset_id, "htp_master_audio");
    }

    #[test]
    fn wedding_master_confines_candidates() {
        let root = PrivateDir::new(&std::env::temp_dir()).unwrap();
        let mut project = crate::u08_harness::assemble_htp_chorus_v0_project(fixture(&root), "w4");
        project.assets[0].asset_id = "htp_master_audio".into();
        let expected = root.0.join("master.wav").canonicalize().unwrap();
        assert_eq!(wedding_master(&project, &root.0).unwrap(), expected);
        let manifest = Path::new("Cargo.toml");
        assert!(manifest.is_file());
        fs::write(root.0.join(manifest), "media root").unwrap();
        project.assets[0].rel_path = "Cargo.toml".into();
        assert_eq!(wedding_master(&project, &root.0).unwrap(), expected.with_file_name(manifest));
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(manifest.canonicalize().unwrap(), root.0.join("escape.wav")).unwrap();
            project.assets[0].rel_path = "escape.wav".into();
            assert!(wedding_master(&project, &root.0).is_err());
        }
        for path in [expected.display().to_string(), "../master.wav".into()] {
            project.assets[0].rel_path = path;
            assert!(!wedding_master(&project, &root.0).unwrap_err().contains(&root.0.display().to_string()));
        }
        project.assets[0].rel_path = "master.wav".into();
        project.assets[0].role = AssetRole::VocalGuide;
        assert!(wedding_master(&project, &root.0).is_err());
        let mut single = project.clone();
        single.timeline.clips.clear();
        single.assets.truncate(1);
        assert!(wedding_master(&single, &root.0).unwrap_err().contains("active exported track"));
        project.assets[0].role = AssetRole::MasterAudio;
        project.assets[3].role = AssetRole::MasterAudio;
        let mut second = project.timeline.clips[0].clone();
        second.asset_id = project.assets[3].asset_id.clone();
        project.timeline.clips.push(second);
        assert!(wedding_master(&project, &root.0).unwrap_err().contains("ambiguous master"));
        project.timeline.clips.pop();
        assert_eq!(wedding_master(&project, &root.0).unwrap(), expected);
        let (chosen, _) = selected_master(&project, &root.0).unwrap();
        assert_eq!(chosen.asset_id, "htp_master_audio");
        let measurement = PrivateDir::new(&root.0).unwrap();
        let wav = measurement.0.canonicalize().unwrap().join("wedding_w4_master_norm.wav");
        fs::write(&wav, b"verified").unwrap();
        let mut report = json!({"masterPath":chosen.rel_path,"masterAssetId":chosen.asset_id,"normalizedWav":wav});
        assert!(measured_paths(&project, &root.0, &root.0, &report).is_ok());
        report["masterAssetId"] = json!(project.assets[3].asset_id);
        assert!(measured_paths(&project, &root.0, &root.0, &report).is_err());
        for clip in &mut project.timeline.clips {
            clip.enabled = false;
        }
        assert!(wedding_master(&project, &root.0).is_err());
    }

    #[test]
    fn wedding_output_locks_before_snapshot() {
        use std::sync::mpsc::channel;
        let root = PrivateDir::new(&std::env::temp_dir()).unwrap();
        let mut project = crate::u08_harness::assemble_htp_chorus_v0_project(fixture(&root), "w4");
        project.assets[0].asset_id = "htp_master_audio".into();
        let out = root.0.join("output");
        let dest = out.clone();
        let media = root.0.clone();
        let wedding = json!({"w4":{"loudness":{"normalizedWav":media.join("normalized.wav")}}});
        let guard = output_lock();
        let (tx, rx) = channel();
        let worker = std::thread::spawn(move || {
            tx.send(()).unwrap();
            let result = run_w4_output(&project, &media, &wedding, &dest, &media);
            tx.send(()).unwrap();
            result
        });
        rx.recv().unwrap();
        let waiting = rx.recv_timeout(std::time::Duration::from_millis(200)).is_err();
        let untouched = !out.exists();
        drop(guard);
        assert!(worker.join().unwrap().unwrap_err().contains("measured master"));
        assert!(waiting && untouched && !out.exists());
    }

    #[test]
    fn wedding_failed_checks_preserve_final() {
        let root = PrivateDir::new(&std::env::temp_dir()).unwrap();
        let dest = root.0.join("wedding_w4_final.mp4");
        fs::write(&dest, "sentinel").unwrap();
        let temp = PendingMp4::new(&root.0).unwrap();
        let path = temp.0.clone();
        fs::write(&path, "invalid").unwrap();
        let err = temp.publish(&dest, &[json!({"id":"geometry","pass":false,"detail":"bad size"})]).unwrap_err();
        assert!(err.contains("geometry") && err.contains("bad size"));
        assert!(!path.exists());
        assert_eq!(fs::read(&dest).unwrap(), b"sentinel");
        let valid = PendingMp4::new(&root.0).unwrap();
        fs::write(&valid.0, "verified").unwrap();
        valid.publish(&dest, &[json!({"id":"geometry","pass":true})]).unwrap();
        assert_eq!(fs::read(&dest).unwrap(), b"verified");
    }

    #[test]
    fn wedding_output_paths_are_portable() {
        let bytes = |dir: &str| {
            let mut report = json!({});
            for key in ["outputPath", "baseMp4", "baseWav", "reportPath", "ebur128ReportPath"] {
                report[key] = json!(format!("{dir}{key}.file/"));
            }
            let report = stable_output_report(report);
            for key in ["outputPath", "baseMp4", "baseWav", "reportPath", "ebur128ReportPath"] {
                assert_eq!(report[key], format!("{key}.file"));
            }
            serde_json::to_vec_pretty(&report).unwrap()
        };
        assert_eq!(bytes("/a/"), bytes(r"C:\b\"));
        assert_eq!(bytes("relative/sub/"), bytes(""));
        assert_eq!(stable_output_report(json!({"reportPath":"/","baseWav":null})), json!({}));
    }

    #[test]
    fn wedding_render_input_selection() {
        let root = PrivateDir::new(&std::env::temp_dir()).unwrap();
        let mut project = crate::u08_harness::assemble_htp_chorus_v0_project(fixture(&root), "w4");
        project.timeline.clips.truncate(1);
        project.timeline.clips[0].asset_id = "asset-0".into();
        project.timeline.clips[0].track_id = project.timeline.tracks[1].track_id.clone();
        for reason in ["disabled", "export", "mute", "solo", "guide track", "guide asset", "missing track"] {
            let mut inactive = project.clone();
            match reason {
                "disabled" => inactive.timeline.clips[0].enabled = false,
                "export" => inactive.timeline.tracks[1].export_enabled = false,
                "mute" => inactive.timeline.tracks[1].muted = true,
                "solo" => inactive.timeline.tracks[0].solo = true,
                "guide track" => inactive.timeline.tracks[1].kind = TrackKind::AudioVocalGuide,
                "guide asset" => {
                    let mut guide = inactive.assets[0].clone();
                    guide.role = AssetRole::VocalGuide;
                    inactive.assets.push(guide);
                }
                _ => inactive.timeline.clips[0].track_id.clear(),
            }
            assert!(render_input_asset_ids(&inactive).is_empty(), "{reason}");
        }
    }

    #[test]
    fn wedding_output_report_bytes_ignore_run_metadata() {
        let bytes = |time: u64, path: &str| {
            let report = stable_output_report(json!({
                "generatedAt":time, "elapsedMs":time + 1, "normalizedWav":path, "sha256":"same"
            }));
            assert_eq!(report, json!({"sha256":"same"}));
            serde_json::to_vec_pretty(&report).unwrap()
        };
        assert_eq!(bytes(1, "/a/wav"), bytes(2, "/b/wav"));
    }

    #[test]
    fn wedding_render_assets_survive_source_changes() {
        let root = PrivateDir::new(&std::env::temp_dir()).unwrap();
        let inputs = PrivateDir::new(&root.0).unwrap();
        let mut assets = fixture(&root);
        assets[5].role = AssetRole::MasterAudio;
        assets[5].content_sha256.clear();
        fs::write(root.0.join("Cargo.toml"), b"master.wav").unwrap();
        assets[6].rel_path = "Cargo.toml".into();
        assets[6].content_sha256.clear();
        let master = root.0.join("master.wav");
        let normalized = root.0.join("normalized.wav");
        let report = json!({
            "masterAssetId": "asset-0",
            "masterSha256": hash_file_streaming(&master).unwrap(),
            "normalizedWavSha256": hash_file_streaming(&normalized).unwrap(),
        });
        let used = assets.iter().skip(1).map(|a| a.asset_id.clone()).collect::<std::collections::HashSet<_>>();
        let mut shadowed = assets.clone();
        shadowed[2].rel_path = "shadowed.png".into();
        shadowed.push(assets[2].clone());
        let private = PrivateDir::new(&root.0).unwrap();
        snapshot_assets(&mut shadowed, &used, &root.0, &private.0, &master, &normalized, &report).unwrap();
        assert_eq!(shadowed[2].rel_path, "shadowed.png");

        let mut unused = assets.clone();
        unused[2].rel_path = "absent.png".into();
        let mut project = crate::u08_harness::assemble_htp_chorus_v0_project(unused.clone(), "w4");
        project.assets[2].role = AssetRole::MasterAudio;
        project.timeline.clips.truncate(1);
        project.timeline.clips[0].asset_id = "asset-2".into();
        let active = project.timeline.clips[0].clone();
        project.timeline.clips[0].enabled = false;
        let subset = render_input_asset_ids(&project);
        let private = PrivateDir::new(&root.0).unwrap();
        snapshot_assets(&mut unused, &subset, &root.0, &private.0, &master, &normalized, &report).unwrap();
        assert_eq!(unused[2].rel_path, "absent.png");
        assert_eq!(unused[0].content_sha256, report["normalizedWavSha256"]);
        for invalid in ["f".repeat(64), "broken".into()] {
            let mut duplicate = assets.clone();
            duplicate[4].content_sha256 = invalid;
            let bad = PrivateDir::new(&root.0).unwrap();
            let err = snapshot_assets(&mut duplicate, &used, &root.0, &bad.0, &master, &normalized, &report).unwrap_err();
            assert!(err.contains("asset-4"));
        }
        #[cfg(unix)]
        {
            let mut linked = assets.clone();
            linked[2].rel_path = "escape.png".into();
            std::os::unix::fs::symlink(Path::new("Cargo.toml").canonicalize().unwrap(), root.0.join("escape.png")).unwrap();
            let bad = PrivateDir::new(&root.0).unwrap();
            assert!(snapshot_assets(&mut linked, &used, &root.0, &bad.0, &master, &normalized, &report).is_err());
        }
        project.timeline.clips.push(active);
        let shared = render_input_asset_ids(&project);
        let mut missing = assets.clone();
        missing[2].rel_path = "absent.png".into();
        let bad = PrivateDir::new(&root.0).unwrap();
        let error = snapshot_assets(&mut missing, &shared, &root.0, &bad.0, &master, &normalized, &report)
            .unwrap_err();
        assert!(error.contains("asset-2") && error.contains("absent.png"));
        let mut escaping = assets.clone();
        escaping[2].rel_path = "../outside.png".into();
        let bad = PrivateDir::new(&root.0).unwrap();
        let error = snapshot_assets(&mut escaping, &used, &root.0, &bad.0, &master, &normalized, &report)
            .unwrap_err();
        assert!(error.contains("asset-2") && error.contains("outside.png") && !error.contains("../"));
        snapshot_assets(
            &mut assets,
            &used,
            &root.0,
            &inputs.0,
            &master,
            &normalized,
            &report,
        )
        .unwrap();
        assert_eq!(assets[1].rel_path, assets[4].rel_path);
        assert_ne!(assets[0].rel_path, assets[5].rel_path);
        assert_eq!(assets[0].content_sha256, report["normalizedWavSha256"]);
        assert_eq!(assets[6].content_sha256, report["masterSha256"]);
        assert_ne!(assets[6].rel_path, assets[0].rel_path);
        for index in [1, 2, 3, 4] {
            assert_eq!(assets[index].content_sha256, hash_file_streaming(Path::new(&assets[index].rel_path)).unwrap());
        }
        fs::write(root.0.join("video.mov"), b"changed").unwrap();
        for name in ["master.wav", "normalized.wav", "image.png", "other.wav"] {
            fs::remove_file(root.0.join(name)).unwrap();
        }
        for (asset, expected) in assets.iter().zip([
            "normalized.wav",
            "video.mov",
            "image.png",
            "other.wav",
            "video.mov",
            "normalized.wav",
            "master.wav",
        ]) {
            let path = Path::new(&asset.rel_path);
            assert!(path.starts_with(fs::canonicalize(&inputs.0).unwrap()));
            assert_eq!(fs::read(path).unwrap(), expected.as_bytes());
        }
    }

    fn staged_fixture(root: &PrivateDir) -> StagedOutput {
        let guard = output_lock();
        let stage = PrivateDir::new(&root.0).unwrap();
        let pending = PendingMp4::new(&stage.0).unwrap();
        fs::write(&pending.0, b"new").unwrap();
        let files = ["base.mp4", "base.wav", "log", "report"].into_iter().map(|name| {
            let tmp = stage.0.join(name);
            fs::write(&tmp, b"new").unwrap();
            (root.0.join(name), tmp)
        }).collect();
        StagedOutput {
            pending, dest: root.0.join("final"), files, checks: vec![json!({"pass":true})],
            report: json!({"ok":true}), _stage: stage, _guard: guard,
        }
    }

    #[test]
    fn wedding_partial_publish_keeps_failed_recovery_stage() {
        let root = PrivateDir::new(&std::env::temp_dir()).unwrap();
        let mut staged = staged_fixture(&root);
        let stage = staged._stage.0.clone();
        // A directory can be renamed into place but remove_file cannot undo it.
        staged.files[0].1 = stage.join("directory");
        fs::create_dir(&staged.files[0].1).unwrap();
        fs::remove_file(&staged.files[1].1).unwrap();
        let target = staged.files[0].0.clone();
        fs::write(&staged.dest, "old video").unwrap();
        let error = staged.publish_if_current(true).err().unwrap();
        assert!(error.contains(&format!("recovery: {}", target.display())));
        assert_eq!(fs::read(stage.join("backup-4")).unwrap(), b"old video");
    }

    #[test]
    fn wedding_failed_restore_keeps_backup() {
        for explicit in [true, false] {
            let root = PrivateDir::new(&std::env::temp_dir()).unwrap();
            let staged = staged_fixture(&root);
            let backup = staged._stage.0.join("backup-0");
            let target = staged.files[0].0.clone();
            fs::write(&target, "old").unwrap();
            fs::write(&staged.dest, "old video").unwrap();
            let published = staged.publish_if_current(true).unwrap().unwrap();
            fs::remove_file(&target).unwrap();
            fs::create_dir(&target).unwrap();
            if explicit {
                let error = published.rollback().unwrap_err();
                assert!(error.contains(&target.display().to_string()));
                assert!(error.contains(&backup.display().to_string()));
            } else {
                drop(published);
            }
            assert_eq!(fs::read(backup).unwrap(), b"old");
            assert_eq!(fs::read(root.0.join("final")).unwrap(), b"old video");
            assert!(!root.0.join("base.wav").exists());
        }
    }

    #[test]
    fn wedding_publish_rollback_and_drop() {
        for existing in [true, false] {
            for explicit in [true, false] {
                let root = PrivateDir::new(&std::env::temp_dir()).unwrap();
                let staged = staged_fixture(&root);
                let dir = staged._stage.0.clone();
                let mut paths = vec![staged.dest.clone()];
                paths.extend(staged.files.iter().map(|(path, _)| path.clone()));
                if existing {
                    for path in &paths {
                        fs::write(path, path.to_string_lossy().as_bytes()).unwrap();
                    }
                }
                let published = staged.publish_if_current(true).unwrap().unwrap();
                assert!(dir.exists());
                for path in &paths {
                    assert_eq!(fs::read(path).unwrap(), b"new");
                }
                if explicit { published.rollback().unwrap(); } else { drop(published); }
                assert!(!dir.exists());
                for path in paths {
                    if existing {
                        assert_eq!(fs::read(&path).unwrap(), path.to_string_lossy().as_bytes());
                    } else {
                        assert!(!path.exists());
                    }
                }
            }
        }
    }

    #[test]
    fn wedding_stale_discard_then_current_publish() {
        let root = PrivateDir::new(&std::env::temp_dir()).unwrap();
        let names = ["final", "report", "log", "base.mp4", "base.wav"];
        for name in names {
            fs::write(root.0.join(name), b"old").unwrap();
        }
        for current in [false, true] {
            let staged = staged_fixture(&root);
            let dir = staged._stage.0.clone();
            assert_eq!(staged.publish_if_current(current).unwrap().map(PublishedOutput::commit).is_some(), current);
            assert!(!dir.exists());
            for name in names {
                assert_eq!(fs::read(root.0.join(name)).unwrap(), if current { b"new" } else { b"old" });
            }
        }
    }

    #[test]
    fn wedding_publish_metadata_failure_preserves_bundle() {
        let root = PrivateDir::new(&std::env::temp_dir()).unwrap();
        let dest = root.0.join("final");
        let log = root.0.join("log");
        let report = root.0.join("report");
        for target in [&log, &report] {
            fs::write(&dest, "old").unwrap();
            fs::create_dir(target).unwrap();
            let staged = staged_fixture(&root);
            let path = staged.pending.0.clone();
            assert!(staged.publish_if_current(true).is_err());
            assert_eq!(fs::read(&dest).unwrap(), b"old");
            assert!(!path.exists());
            fs::remove_dir(target).unwrap();
            assert_eq!(fs::read_dir(&root.0).unwrap().count(), 1);
        }
        // Partial publish failure must restore already-published files from
        // their own backups, not another file backup.
        fs::write(root.0.join("base.mp4"), b"old base").unwrap();
        fs::write(root.0.join("blocker"), b"file").unwrap();
        let mut staged = staged_fixture(&root);
        staged.files[1].0 = root.0.join("blocker").join("base.wav");
        assert!(staged.publish_if_current(true).is_err());
        assert_eq!(fs::read(root.0.join("base.mp4")).unwrap(), b"old base");
        assert_eq!(fs::read(&dest).unwrap(), b"old");
        fs::remove_file(root.0.join("base.mp4")).unwrap();
        fs::remove_file(root.0.join("blocker")).unwrap();
        fs::write(&report, "old report").unwrap();
        let mut staged = staged_fixture(&root);
        staged.checks[0]["pass"] = json!(false);
        assert!(staged.publish_if_current(true).is_err());
        assert_eq!(fs::read(report).unwrap(), b"old report");
        assert!(!log.exists());
    }

    #[test]
    fn wedding_output_serializes_writers() {
        use std::sync::Barrier;
        use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};
        let barrier = Barrier::new(2);
        let current = AtomicUsize::new(0);
        let max = AtomicUsize::new(0);
        let completed = AtomicUsize::new(0);
        std::thread::scope(|scope| {
            for _ in 0..2 {
                scope.spawn(|| {
                    barrier.wait();
                    let _guard = output_lock();
                    max.fetch_max(current.fetch_add(1, SeqCst) + 1, SeqCst);
                    std::thread::sleep(std::time::Duration::from_millis(30));
                    current.fetch_sub(1, SeqCst);
                    completed.fetch_add(1, SeqCst);
                });
            }
        });
        assert_eq!(max.load(SeqCst), 1);
        assert_eq!(completed.load(SeqCst), 2);
    }

    #[test]
    fn wedding_private_snapshot_and_report_validation() {
        let dir = PrivateDir::new(&std::env::temp_dir()).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&dir.0).unwrap().permissions().mode() & 0o777, 0o700);
        }
        let mut project: Project = serde_json::from_str(include_str!(
            "../../fixtures/synthetic/exchange/mv_v0.project.json"
        )).unwrap();
        let master = dir.0.join("master.wav");
        let measurement = PrivateDir::new(&dir.0).unwrap();
        let wav = measurement.0.canonicalize().unwrap().join("wedding_w4_master_norm.wav");
        fs::write(&master, b"original").unwrap();
        fs::write(&wav, b"normalized").unwrap();
        project.timeline = crate::u08_harness::assemble_htp_chorus_v0_project(Vec::new(), "w4").timeline;
        project.assets[0].asset_id = project.timeline.clips[0].asset_id.clone();
        project.assets.truncate(1);
        project.assets[0].media_kind = MediaKind::Audio;
        project.assets[0].role = AssetRole::MasterAudio;
        project.assets[0].rel_path = "master.wav".into();
        let hash = hash_file_streaming(&master).unwrap();
        let report = json!({
            "masterPath": "master.wav",
            "masterAssetId": project.assets[0].asset_id,
            "masterSha256": hash,
            "normalizedWav": wav,
            "normalizedWavSha256": hash_file_streaming(&wav).unwrap()
        });
        validate_measured_report(&project, &dir.0, &dir.0, &report).unwrap();
        #[cfg(unix)]
        {
            let mut linked = project.clone();
            linked.assets[0].rel_path = "escape.wav".into();
            let mut invalid = report.clone();
            invalid["masterPath"] = json!("escape.wav");
            std::os::unix::fs::symlink(Path::new("Cargo.toml").canonicalize().unwrap(), dir.0.join("escape.wav")).unwrap();
            assert!(measured_paths(&linked, &dir.0, &dir.0, &invalid).is_err());
            let alias = dir.0.canonicalize().unwrap().join("w4-1-2-0");
            std::os::unix::fs::symlink(&measurement.0, &alias).unwrap();
            invalid = report.clone();
            invalid["normalizedWav"] = json!(alias.join("wedding_w4_master_norm.wav"));
            assert!(measured_paths(&project, &dir.0, &dir.0, &invalid).is_err());
        }
        for (key, value) in [
            ("masterPath", json!(master)), ("masterPath", json!("../master.wav")),
            ("normalizedWav", json!(master)), ("normalizedWav", json!("norm.wav")),
            ("masterAssetId", json!("unknown")),
        ] {
            let mut invalid = report.clone();
            invalid[key] = value;
            assert!(measured_paths(&project, &dir.0, &dir.0, &invalid).is_err());
        }
        fs::write(&wav, b"replacement").unwrap();
        assert!(validate_measured_report(&project, &dir.0, &dir.0, &report).is_err());
        let copy = dir.0.join("copy.wav");
        snapshot_audio(&master, &copy, Some((&hash, "master audio changed"))).unwrap();
        fs::remove_file(&master).unwrap();
        fs::write(&master, b"new").unwrap();
        assert_eq!(fs::read(&copy).unwrap(), b"original");
        assert_eq!(hash_file_streaming(&copy).unwrap(), hash);
        assert!(snapshot_audio(&master, &dir.0.join("bad.wav"), Some((&hash, "master audio changed"))).is_err());
    }

    #[test]
    fn parses_ebur128_summary() {
        let log = r#"
[Parsed_ebur128_0 @ 0x1] Summary:

  Integrated loudness:
    I:         -13.9 LUFS
    Threshold: -23.9 LUFS

  Loudness range:
    LRA:         0.0 LU
    Threshold:   0.0 LUFS
    LRA low:     0.0 LUFS
    LRA high:    0.0 LUFS

  True peak:
    Peak:      -13.0 dBFS
"#;
        let s = parse_ebur128_output(log).unwrap();
        assert!((s.integrated_lufs + 13.9).abs() < 1e-9);
        assert!((s.true_peak_dbtp + 13.0).abs() < 1e-9);
        assert!(loudness_passes(&s));
    }
}
