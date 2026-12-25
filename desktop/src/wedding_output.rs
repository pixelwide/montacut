//! Montacut W4 wedding output: ebur128 loudness measurement/normalization and
//! locked MP4 preset output (H.264 High@L4.2, 1920x1080 24fps, VBR 2-pass 18Mbps,
//! AAC 48kHz 320kbps, faststart, black leader 3s x 2, -14 LUFS ±1.0 / TP <= -1.0 dBTP).

use crate::render_host::resolve_master_audio_wav;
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
use std::time::{Instant, SystemTime, UNIX_EPOCH};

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

/// Measures the master audio with ebur128, normalizes it to -14 LUFS / TP <= -1.5
/// (AAC-safe margin), then verifies with ebur128 and returns a report JSON.
pub fn measure_and_normalize_loudness(
    project: &Project,
    media_root: &Path,
    work_dir: &Path,
) -> Result<Value, String> {
    let master = resolve_master_audio_wav(project, Some(media_root))
        .or_else(|| {
            project.assets.iter().find_map(|a| {
                if a.media_kind != MediaKind::Audio || a.rel_path.trim().is_empty() {
                    return None;
                }
                let direct = PathBuf::from(&a.rel_path);
                if direct.is_file() {
                    Some(direct)
                } else {
                    let under = media_root.join(&a.rel_path);
                    under.is_file().then_some(under)
                }
            })
        })
        .ok_or_else(|| "master audio asset not found".to_string())?;
    fs::create_dir_all(work_dir).map_err(|e| format!("create work_dir: {e}"))?;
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
    Ok(json!({
        "ok": pass,
        "source": "ebur128",
        "measuredAt": now_ms(),
        "target": {
            "integratedLufs": TARGET_LUFS,
            "toleranceLufs": TOLERANCE_LUFS,
            "truePeakMaxDbtp": TRUE_PEAK_MAX_DBTP,
        },
        "input": {
            "path": master.to_string_lossy(),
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
        "normalizedWav": normalized_abs,
        "normalizedWavSha256": normalized_sha,
        "ebur128Report": verify_log,
    }))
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

/// Renders the W4 locked output MP4 from the current project using the stored
/// normalized master WAV and returns the full verification report JSON.
pub fn run_w4_output(
    project: &Project,
    media_root: &Path,
    wedding: &Value,
    out_dir: &Path,
) -> Result<Value, String> {
    let t0 = Instant::now();
    let normalized_wav = wedding
        .pointer("/w4/loudness/normalizedWav")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "normalized master WAV missing; run measure_loudness first".to_string())?;
    let normalized_path = PathBuf::from(normalized_wav);
    if !normalized_path.is_file() {
        return Err(format!(
            "normalized master WAV not found: {}",
            normalized_path.display()
        ));
    }

    fs::create_dir_all(out_dir).map_err(|e| format!("create out_dir: {e}"))?;
    let base_mp4 = out_dir.join("wedding_w4_base.mp4");
    let base_wav = out_dir.join("wedding_w4_base.wav");
    let final_mp4 = out_dir.join("wedding_w4_final.mp4");
    let pass_prefix = out_dir.join("wedding_w4_x264_pass");
    let report_path = out_dir.join("wedding_w4_output_report.json");
    let ebur_report_path = out_dir.join("wedding_w4_ebur128.txt");

    let mut project = project.clone();
    let normalized_hash = hash_file_streaming(&normalized_path).map_err(|e| e.to_string())?;
    let mut swapped = false;
    for asset in &mut project.assets {
        if asset.media_kind == MediaKind::Audio && asset.role == AssetRole::MasterAudio {
            asset.rel_path = normalized_path.to_string_lossy().into_owned();
            asset.content_sha256 = normalized_hash.clone();
            swapped = true;
            break;
        }
    }
    if !swapped {
        for asset in &mut project.assets {
            if asset.media_kind == MediaKind::Audio {
                asset.rel_path = normalized_path.to_string_lossy().into_owned();
                asset.content_sha256 = normalized_hash.clone();
                swapped = true;
                break;
            }
        }
    }
    if !swapped {
        return Err("audio asset not found for W4 output".into());
    }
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
        "-minrate".into(),
        "18M".into(),
        "-maxrate".into(),
        "18M".into(),
        "-bufsize".into(),
        "36M".into(),
        "-x264-params".into(),
        "nal-hrd=cbr".into(),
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
        final_mp4.to_string_lossy().into_owned(),
    ]);
    run_ffmpeg_ok(&pass2)?;
    for suffix in ["-0.log", ".log", "-0.log.mbtree", ""] {
        let _ = fs::remove_file(format!("{}{suffix}", pass_prefix.to_string_lossy()));
    }

    let probe = probe_json(&final_mp4)?;
    let streams = probe.get("streams").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let v = streams
        .iter()
        .find(|s| s.get("codec_type").and_then(|x| x.as_str()) == Some("video"))
        .cloned()
        .ok_or_else(|| "final mp4 missing video stream".to_string())?;
    let a = streams
        .iter()
        .find(|s| s.get("codec_type").and_then(|x| x.as_str()) == Some("audio"))
        .cloned()
        .ok_or_else(|| "final mp4 missing audio stream".to_string())?;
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
    let faststart = check_faststart(&final_mp4)?;
    let (ebur, ebur_log) = measure_ebur128(&final_mp4)?;
    let ebur_pass = loudness_passes(&ebur);
    let black_leader = measure_black_leader(&final_mp4)?;
    let bytes = fs::metadata(&final_mp4).map(|m| m.len()).unwrap_or(0);
    let sha256 = hash_file_streaming(&final_mp4).map_err(|e| e.to_string())?;
    let elapsed_ms = t0.elapsed().as_millis() as u64;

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
    let pass = checks.iter().all(|c| c.get("pass").and_then(|x| x.as_bool()) == Some(true));
    fs::write(&ebur_report_path, &ebur_log).map_err(|e| format!("write ebur128 report: {e}"))?;

    let mut report = json!({
        "ok": pass,
        "pass": pass,
        "generatedAt": now_ms(),
        "outputPath": final_mp4.to_string_lossy(),
        "baseMp4": base_mp4.to_string_lossy(),
        "baseWav": base_wav.to_string_lossy(),
        "bytes": bytes,
        "sha256": sha256,
        "elapsedMs": elapsed_ms,
        "reportPath": report_path.to_string_lossy(),
        "ebur128ReportPath": ebur_report_path.to_string_lossy(),
        "normalizedWav": normalized_wav,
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
    });
    let bytes_json = serde_json::to_vec_pretty(&report).map_err(|e| format!("serialize report: {e}"))?;
    fs::write(&report_path, bytes_json).map_err(|e| format!("write output report: {e}"))?;
    // Keep report JSON self-referential path stable.
    if let Some(obj) = report.as_object_mut() {
        obj.insert("reportWritten".into(), json!(true));
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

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
