//! Idempotent low-res CFR proxy generation (<=640px, `-bf 0 -g 15`) and multi-LOD stereo `.wfpeaks` waveforms.

use crate::probe::{hash_file_streaming, probe_media_file};
use crate::path_escape::resolve_tool_bin;
use crate::{MediaError, atomic_write_bytes, commit_temp_file, run_tool, unique_tmp_path};
use montacut_ir::model::{MediaAsset, MediaKind};
use montacut_ir::time::Fps;
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{BufWriter, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::io::{BufRead, BufReader as StdBufReader};

pub const WAVEFORM_LOD_SAMPLES: [u32; 3] = [256, 1024, 4096];
pub const PROXY_MAX_LONG_EDGE: u32 = 640;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProxyMapSidecar {
    pub asset_id: String,
    pub source_sha256: String,
    pub proxy_sha256: String,
    pub proxy_rel_path: String,
    pub width: u32,
    pub height: u32,
    pub fps: Fps,
    pub nb_frames: i64,
    pub vfr_to_cfr_mode: Option<String>,
    /// Resolution preset used for this proxy ("1/2", "1/4", "960p", "540p").
    /// `None` keeps legacy 640px-long-edge proxies valid.
    #[serde(default)]
    pub preset: Option<String>,
}

/// Supported automatic proxy resolution presets.
pub const PROXY_PRESETS: [&str; 4] = ["1/2", "1/4", "960p", "540p"];

/// Computes an even, aspect-preserving proxy target size for a preset.
/// "1/2" and "1/4" are relative to source pixels; "960p"/"540p" cap height.
pub fn compute_proxy_dimensions(src_w: u32, src_h: u32, preset: &str) -> (u32, u32) {
    let sw = src_w.max(2) as f64;
    let sh = src_h.max(2) as f64;
    let scale = match preset {
        "1/2" => 0.5,
        "1/4" => 0.25,
        "960p" => (960.0 / sh).min(1.0),
        "540p" => (540.0 / sh).min(1.0),
        _ => (PROXY_MAX_LONG_EDGE as f64 / sw.max(sh)).min(1.0),
    };
    let even = |v: f64| -> u32 {
        let rounded = (v.round() as u32).max(2);
        rounded - (rounded % 2)
    };
    (even(sw * scale), even(sh * scale))
}

fn preset_tag(preset: &str) -> String {
    match preset {
        "default" => String::new(),
        other => format!("_{}", other.replace('/', "_")),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct WaveformBin {
    pub min: i16,
    pub max: i16,
    pub rms: u16,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WaveformLodMeta {
    pub samples_per_bin: u32,
    pub bin_count: u64,
    pub byte_offset: u64,
    pub byte_len: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WaveformIndex {
    pub asset_id: String,
    pub source_sha256: String,
    pub sample_rate: u32,
    pub channels: u32,
    pub total_samples: u64,
    pub wfpeaks_sha256: String,
    pub wfpeaks_rel_path: String,
    pub lods: Vec<WaveformLodMeta>,
}

fn cache_stem(asset: &MediaAsset) -> String {
    let normalized = montacut_ir::normalize_content_hash(&asset.content_sha256);
    let prefix: String = normalized.chars().take(16).collect();
    format!("{}_{}", asset.asset_id, prefix)
}

/// Generates (or returns cached, idempotent) legacy CFR proxy MP4 (<=640px, `-bf 0 -g 15`, no audio)
/// and `<stem>.proxy_map.json` sidecar under `cache_root/proxies/`.
pub fn generate_proxy(
    source_path: &Path,
    asset: &MediaAsset,
    target_fps: Fps,
    cache_root: &Path,
) -> Result<(PathBuf, ProxyMapSidecar), MediaError> {
    generate_proxy_with_options_and_progress(
        source_path,
        asset,
        target_fps,
        cache_root,
        "default",
        &mut |_| {},
    )
}

/// Generates (or returns cached) a CFR proxy for one of [`PROXY_PRESETS`].
pub fn generate_proxy_with_options(
    source_path: &Path,
    asset: &MediaAsset,
    target_fps: Fps,
    cache_root: &Path,
    preset: &str,
) -> Result<(PathBuf, ProxyMapSidecar), MediaError> {
    generate_proxy_with_options_and_progress(
        source_path,
        asset,
        target_fps,
        cache_root,
        preset,
        &mut |_| {},
    )
}

/// Same as [`generate_proxy_with_options`] while reporting progress (0..1) to `on_progress`.
pub fn generate_proxy_with_options_and_progress(
    source_path: &Path,
    asset: &MediaAsset,
    target_fps: Fps,
    cache_root: &Path,
    preset: &str,
    on_progress: &mut dyn FnMut(f64),
) -> Result<(PathBuf, ProxyMapSidecar), MediaError> {
    if asset.media_kind != MediaKind::Video {
        return Err(MediaError::ProbeParse(format!(
            "cannot generate video proxy for non-video asset '{}'",
            asset.asset_id
        )));
    }
    if target_fps.num == 0 || target_fps.den == 0 {
        return Err(MediaError::PtsInvalid("proxy target_fps has zero".into()));
    }
    if !source_path.exists() {
        return Err(MediaError::FileNotFound(source_path.to_path_buf()));
    }
    if preset != "default" && !PROXY_PRESETS.contains(&preset) {
        return Err(MediaError::ProbeParse(format!(
            "unsupported proxy preset '{preset}'"
        )));
    }

    let proxies_dir = cache_root.join("proxies");
    fs::create_dir_all(&proxies_dir)?;
    let stem = cache_stem(asset);
    let tag = preset_tag(preset);
    let proxy_filename = format!("{stem}{tag}.mp4");
    let proxy_path = proxies_dir.join(&proxy_filename);
    let sidecar_path = proxies_dir.join(format!("{stem}{tag}.proxy_map.json"));

    let expected_preset = if preset == "default" {
        None
    } else {
        Some(preset.to_string())
    };

    if proxy_path.exists() && sidecar_path.exists() {
        if let Ok(bytes) = fs::read(&sidecar_path) {
            if let Ok(sidecar) = serde_json::from_slice::<ProxyMapSidecar>(&bytes) {
                if sidecar.asset_id == asset.asset_id
                    && montacut_ir::normalize_content_hash(&sidecar.source_sha256)
                    == montacut_ir::normalize_content_hash(&asset.content_sha256)
                    && sidecar.fps == target_fps
                    && sidecar.preset == expected_preset
                    && (preset != "default" || sidecar.width.max(sidecar.height) <= PROXY_MAX_LONG_EDGE)
                    && hash_file_streaming(&proxy_path).ok().as_deref()
                        == Some(sidecar.proxy_sha256.as_str())
                {
                    on_progress(1.0);
                    return Ok((proxy_path, sidecar));
                }
            }
        }
    }

    let (target_w, target_h) = if preset == "default" {
        let info = probe_media_file(source_path).ok().and_then(|p| p.video);
        if let Some(v) = info {
            compute_proxy_dimensions(v.width, v.height, "default")
        } else {
            (PROXY_MAX_LONG_EDGE, PROXY_MAX_LONG_EDGE)
        }
    } else {
        let info = probe_media_file(source_path).ok().and_then(|p| p.video);
        if let Some(v) = info {
            compute_proxy_dimensions(v.width, v.height, preset)
        } else {
            return Err(MediaError::ProbeParse(format!(
                "cannot probe source dimensions for proxy preset '{preset}'"
            )));
        }
    };

    let tmp_proxy = unique_tmp_path(&proxy_path, "")?;
    if tmp_proxy.exists() {
        let _ = fs::remove_file(&tmp_proxy);
    }

    let src_str = source_path
        .to_str()
        .ok_or_else(|| MediaError::Io(format!("non-UTF8 path: {}", source_path.display())))?;
    let tmp_str = tmp_proxy
        .to_str()
        .ok_or_else(|| MediaError::Io(format!("non-UTF8 path: {}", tmp_proxy.display())))?;

    let vf = format!(
        "fps={}/{}:round=up,scale={}:{}:flags=bicubic,format=yuv420p",
        target_fps.num, target_fps.den, target_w, target_h
    );
    let args = [
        "-y", "-v", "error", "-nostats", "-progress", "pipe:1",
        "-protocol_whitelist", "file,pipe",
        "-i", src_str,
        "-vf", &vf,
        "-c:v", "libx264",
        "-preset", "veryfast",
        "-crf", "23",
        "-pix_fmt", "yuv420p",
        "-bf", "0",
        "-g", "15",
        "-an",
        "-movflags", "+faststart",
        "-threads", "1",
        "-f", "mp4",
        tmp_str,
    ];

    let total_secs = if asset.duration.timebase > 0 && asset.duration.rate_den > 0 {
        (asset.duration.num as f64) * (asset.duration.rate_den as f64)
            / (asset.duration.timebase as f64)
    } else {
        0.0
    };
    let run_result = (|| -> Result<(), MediaError> {
        let bin = resolve_tool_bin("ffmpeg");
        let mut child = Command::new(&bin)
            .args(args)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| {
                if e.kind() == std::io::ErrorKind::NotFound {
                    MediaError::ToolMissing("ffmpeg".into())
                } else {
                    MediaError::Io(format!("spawn ffmpeg proxy: {e}"))
                }
            })?;
        let stderr_pipe = child.stderr.take();
        let stderr_thread = std::thread::spawn(move || {
            let mut buf = Vec::new();
            if let Some(mut pipe) = stderr_pipe {
                let _ = pipe.read_to_end(&mut buf);
            }
            buf
        });
        if let Some(stdout) = child.stdout.take() {
            let reader = StdBufReader::new(stdout);
            for line in reader.lines().map_while(Result::ok) {
                if let Some(v) = line.strip_prefix("out_time_us=") {
                    if let Ok(us) = v.trim().parse::<f64>()
                        && total_secs > 0.0
                    {
                        let frac = (us / 1_000_000.0 / total_secs).clamp(0.0, 0.99);
                        on_progress(frac);
                    }
                }
            }
        }
        let status = child.wait()?;
        let stderr = stderr_thread.join().unwrap_or_default();
        if !status.success() {
            return Err(MediaError::ToolFailed {
                tool: "ffmpeg".into(),
                code: status.code(),
                stderr: String::from_utf8_lossy(&stderr).into_owned(),
            });
        }
        Ok(())
    })();

    if let Err(err) = run_result {
        let _ = fs::remove_file(&tmp_proxy);
        return Err(err);
    }

    let probed = match probe_media_file(&tmp_proxy) {
        Ok(p) => p,
        Err(err) => {
            let _ = fs::remove_file(&tmp_proxy);
            return Err(err);
        }
    };
    let v = probed.video.ok_or_else(|| {
        let _ = fs::remove_file(&tmp_proxy);
        MediaError::ProbeParse("generated proxy missing video stream".into())
    })?;
    if preset == "default" && v.width.max(v.height) > PROXY_MAX_LONG_EDGE {
        let _ = fs::remove_file(&tmp_proxy);
        return Err(MediaError::VerifyMismatch(format!(
            "proxy exceeded {PROXY_MAX_LONG_EDGE}px: {}x{}",
            v.width, v.height
        )));
    }
    if v.has_b_frames != 0 {
        let _ = fs::remove_file(&tmp_proxy);
        return Err(MediaError::VerifyMismatch(format!(
            "proxy must have 0 B-frames, got {}",
            v.has_b_frames
        )));
    }

    commit_temp_file(&tmp_proxy, &proxy_path)?;
    let proxy_sha256 = hash_file_streaming(&proxy_path)?;

    let sidecar = ProxyMapSidecar {
        asset_id: asset.asset_id.clone(),
        source_sha256: asset.content_sha256.clone(),
        proxy_sha256,
        proxy_rel_path: format!("proxies/{proxy_filename}"),
        width: v.width,
        height: v.height,
        fps: target_fps,
        nb_frames: v.nb_frames,
        vfr_to_cfr_mode: if asset.vfr_pts_map.is_some() {
            Some("fps_round_up".to_string())
        } else {
            None
        },
        preset: expected_preset,
    };
    let sidecar_bytes = serde_json::to_vec_pretty(&sidecar)
        .map_err(|e| MediaError::Io(format!("serialize proxy_map: {e}")))?;
    atomic_write_bytes(&sidecar_path, &sidecar_bytes)?;
    on_progress(1.0);

    Ok((proxy_path, sidecar))
}

#[derive(Debug, Clone)]
struct LodAccumulator {
    samples_per_bin: u32,
    count: u32,
    min: i16,
    max: i16,
    sum_sq: u128,
    bins: Vec<WaveformBin>,
}

impl LodAccumulator {
    fn new(samples_per_bin: u32) -> Self {
        Self {
            samples_per_bin,
            count: 0,
            min: i16::MAX,
            max: i16::MIN,
            sum_sq: 0,
            bins: Vec::new(),
        }
    }

    fn push_stereo_frame(&mut self, left: i16, right: i16) {
        self.min = self.min.min(left).min(right);
        self.max = self.max.max(left).max(right);
        let l2 = (left as i32) * (left as i32);
        let r2 = (right as i32) * (right as i32);
        self.sum_sq += (l2 as u128) + (r2 as u128);
        self.count += 1;
        if self.count >= self.samples_per_bin {
            self.flush();
        }
    }

    fn flush(&mut self) {
        if self.count == 0 {
            return;
        }
        let denom = (self.count as f64) * 2.0;
        let mean_sq = (self.sum_sq as f64) / denom;
        let rms = mean_sq.sqrt().round().clamp(0.0, 65535.0) as u16;
        self.bins.push(WaveformBin {
            min: self.min,
            max: self.max,
            rms,
        });
        self.count = 0;
        self.min = i16::MAX;
        self.max = i16::MIN;
        self.sum_sq = 0;
    }
}

/// Computes multi-LOD (`256`, `1024`, `4096`) waveform bins from interleaved stereo `i16` samples.
///
/// Uses min/max/sum-of-squares across both L and R channels rather than mono `(L+R)/2` sum,
/// preventing out-of-phase L/R cancellation (`T07`).
pub fn compute_waveform_lods_from_stereo_i16(
    interleaved_lr: &[i16],
) -> (u64, Vec<(u32, Vec<WaveformBin>)>) {
    assert!(
        interleaved_lr.len().is_multiple_of(2),
        "interleaved stereo slice must have even sample count"
    );
    let mut accs: Vec<LodAccumulator> = WAVEFORM_LOD_SAMPLES
        .iter()
        .map(|&n| LodAccumulator::new(n))
        .collect();
    let total_frames = (interleaved_lr.len() / 2) as u64;
    for pair in interleaved_lr.chunks_exact(2) {
        let l = pair[0];
        let r = pair[1];
        for acc in &mut accs {
            acc.push_stereo_frame(l, r);
        }
    }
    for acc in &mut accs {
        acc.flush();
    }
    let out = accs
        .into_iter()
        .map(|a| (a.samples_per_bin, a.bins))
        .collect();
    (total_frames, out)
}

/// Generates (or returns cached, idempotent) multi-LOD `.wfpeaks` + `.wfidx.json` under `cache_root/waveforms/`.
pub fn generate_waveform(
    source_path: &Path,
    asset: &MediaAsset,
    cache_root: &Path,
) -> Result<(PathBuf, WaveformIndex), MediaError> {
    if asset.media_kind != MediaKind::Audio && !asset.embedded_audio_present {
        return Err(MediaError::ProbeParse(format!(
            "asset '{}' has no audio stream for waveform generation",
            asset.asset_id
        )));
    }
    if !source_path.exists() {
        return Err(MediaError::FileNotFound(source_path.to_path_buf()));
    }

    let waveforms_dir = cache_root.join("waveforms");
    fs::create_dir_all(&waveforms_dir)?;
    let stem = cache_stem(asset);
    let wf_filename = format!("{stem}.wfpeaks");
    let wf_path = waveforms_dir.join(&wf_filename);
    let idx_path = waveforms_dir.join(format!("{stem}.wfidx.json"));

    if wf_path.exists() && idx_path.exists() {
        if let Ok(bytes) = fs::read(&idx_path) {
            if let Ok(idx) = serde_json::from_slice::<WaveformIndex>(&bytes) {
                if idx.asset_id == asset.asset_id
                    && montacut_ir::normalize_content_hash(&idx.source_sha256)
                    == montacut_ir::normalize_content_hash(&asset.content_sha256)
                    && hash_file_streaming(&wf_path).ok().as_deref()
                        == Some(idx.wfpeaks_sha256.as_str())
                {
                    return Ok((wf_path, idx));
                }
            }
        }
    }

    let src_str = source_path
        .to_str()
        .ok_or_else(|| MediaError::Io(format!("non-UTF8 path: {}", source_path.display())))?;

    let ffmpeg_bin = resolve_tool_bin("ffmpeg");
    let mut child = Command::new(&ffmpeg_bin)
        .args([
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-i",
            src_str,
            "-vn",
            "-ac",
            "2",
            "-ar",
            "48000",
            "-f",
            "s16le",
            "-c:a",
            "pcm_s16le",
            "-threads",
            "1",
            "pipe:1",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                MediaError::ToolMissing("ffmpeg".into())
            } else {
                MediaError::Io(format!("spawn ffmpeg waveform: {e}"))
            }
        })?;

    let mut stdout = child
        .stdout
        .take()
        .ok_or_else(|| MediaError::Io("ffmpeg waveform missing stdout".into()))?;
    let mut stderr = child
        .stderr
        .take()
        .ok_or_else(|| MediaError::Io("ffmpeg waveform missing stderr".into()))?;

    let mut accs: Vec<LodAccumulator> = WAVEFORM_LOD_SAMPLES
        .iter()
        .map(|&n| LodAccumulator::new(n))
        .collect();
    let mut total_samples: u64 = 0;
    let mut carry: Vec<u8> = Vec::with_capacity(4);
    let mut buf = [0u8; 64 * 1024];

    loop {
        let n = stdout.read(&mut buf)?;
        if n == 0 {
            break;
        }
        carry.extend_from_slice(&buf[..n]);
        let usable = (carry.len() / 4) * 4;
        for frame in carry[..usable].chunks_exact(4) {
            let l = i16::from_le_bytes([frame[0], frame[1]]);
            let r = i16::from_le_bytes([frame[2], frame[3]]);
            for acc in &mut accs {
                acc.push_stereo_frame(l, r);
            }
            total_samples += 1;
        }
        if usable > 0 {
            carry.drain(..usable);
        }
    }

    let mut stderr_bytes = Vec::new();
    let _ = stderr.read_to_end(&mut stderr_bytes);
    let status = child.wait()?;
    if !status.success() {
        return Err(MediaError::ToolFailed {
            tool: "ffmpeg".into(),
            code: status.code(),
            stderr: String::from_utf8_lossy(&stderr_bytes).into_owned(),
        });
    }
    if total_samples == 0 || !carry.is_empty() {
        return Err(MediaError::ProbeParse(format!(
            "decoded invalid s16le waveform stream (total_samples={total_samples}, remainder_bytes={})",
            carry.len()
        )));
    }

    for acc in &mut accs {
        acc.flush();
    }

    let tmp_wf = unique_tmp_path(&wf_path, "")?;
    let mut lods = Vec::with_capacity(accs.len());
    {
        let f = File::create(&tmp_wf)?;
        let mut writer = BufWriter::new(f);
        let mut offset: u64 = 0;
        for acc in &accs {
            let bin_count = acc.bins.len() as u64;
            let byte_len = bin_count * 6;
            for bin in &acc.bins {
                writer.write_all(&bin.min.to_le_bytes())?;
                writer.write_all(&bin.max.to_le_bytes())?;
                writer.write_all(&bin.rms.to_le_bytes())?;
            }
            lods.push(WaveformLodMeta {
                samples_per_bin: acc.samples_per_bin,
                bin_count,
                byte_offset: offset,
                byte_len,
            });
            offset += byte_len;
        }
        writer.flush()?;
    }

    commit_temp_file(&tmp_wf, &wf_path)?;
    let wfpeaks_sha256 = hash_file_streaming(&wf_path)?;

    let idx = WaveformIndex {
        asset_id: asset.asset_id.clone(),
        source_sha256: asset.content_sha256.clone(),
        sample_rate: 48000,
        channels: 2,
        total_samples,
        wfpeaks_sha256,
        wfpeaks_rel_path: format!("waveforms/{wf_filename}"),
        lods,
    };
    let idx_bytes = serde_json::to_vec_pretty(&idx)
        .map_err(|e| MediaError::Io(format!("serialize wfidx: {e}")))?;
    atomic_write_bytes(&idx_path, &idx_bytes)?;

    Ok((wf_path, idx))
}

/// Reads the bins for a requested LOD (`256`, `1024`, or `4096`) from a `.wfpeaks` file.
pub fn load_waveform_lod(
    wfpeaks_path: &Path,
    index: &WaveformIndex,
    samples_per_bin: u32,
) -> Result<Vec<WaveformBin>, MediaError> {
    let lod = index
        .lods
        .iter()
        .find(|l| l.samples_per_bin == samples_per_bin)
        .ok_or_else(|| MediaError::ProbeParse(format!("missing waveform LOD {samples_per_bin}")))?;
    let mut f = File::open(wfpeaks_path)?;
    f.seek(SeekFrom::Start(lod.byte_offset))?;
    let mut raw = vec![0u8; lod.byte_len as usize];
    f.read_exact(&mut raw)?;
    let mut bins = Vec::with_capacity(lod.bin_count as usize);
    for chunk in raw.chunks_exact(6) {
        bins.push(WaveformBin {
            min: i16::from_le_bytes([chunk[0], chunk[1]]),
            max: i16::from_le_bytes([chunk[2], chunk[3]]),
            rms: u16::from_le_bytes([chunk[4], chunk[5]]),
        });
    }
    Ok(bins)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn proxy_preset_dimensions_are_even_and_preserve_aspect() {
        assert_eq!(compute_proxy_dimensions(1920, 1080, "1/2"), (960, 540));
        assert_eq!(compute_proxy_dimensions(1920, 1080, "1/4"), (480, 270));
        assert_eq!(compute_proxy_dimensions(1920, 1080, "540p"), (960, 540));
        assert_eq!(compute_proxy_dimensions(1920, 1080, "960p"), (1706, 960));
        assert_eq!(compute_proxy_dimensions(1080, 1920, "540p"), (304, 540));
        assert_eq!(compute_proxy_dimensions(1920, 1080, "default"), (640, 360));
        for preset in PROXY_PRESETS {
            let (w, h) = compute_proxy_dimensions(1081, 607, preset);
            assert_eq!(w % 2, 0);
            assert_eq!(h % 2, 0);
            assert!(w >= 2 && h >= 2);
        }
    }

    #[test]
    fn waveform_remainder_tail_and_out_of_phase_stereo_t07() {
        // 513 stereo frames: alternating L=+16000, R=-16000 (exact 180-deg out of phase).
        let mut samples = Vec::with_capacity(513 * 2);
        for _ in 0..513 {
            samples.push(16000_i16);
            samples.push(-16000_i16);
        }
        let (total_frames, lods) = compute_waveform_lods_from_stereo_i16(&samples);
        assert_eq!(total_frames, 513);
        // 256 -> ceil(513/256) = 3 bins (last bin has 1 remainder sample!)
        assert_eq!(lods[0].0, 256);
        assert_eq!(lods[0].1.len(), 3);
        // Out-of-phase channels MUST NOT cancel to 0!
        for bin in &lods[0].1 {
            assert_eq!(bin.min, -16000);
            assert_eq!(bin.max, 16000);
            assert_eq!(bin.rms, 16000);
        }
        assert_eq!(lods[1].0, 1024);
        assert_eq!(lods[1].1.len(), 1);
        assert_eq!(lods[2].0, 4096);
        assert_eq!(lods[2].1.len(), 1);
    }
}
