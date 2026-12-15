//! Deterministic FFmpeg `lavfi` synthetic media generator (MV, Shorts, VFR, 24fps mismatch).
//! Uses ONLY `color` + `testsrc2` + `overlay` + `sine` (`drawtext`/`subtitles`/`ass` unused).

use crate::probe::{
    IngestManifest, IngestManifestEntry, IngestReport, MediaProbeResult, ingest_manifest,
    probe_media_file,
};
use crate::{MediaError, commit_temp_file, run_tool, unique_tmp_path};
use montacut_ir::model::{AssetRole, MediaAsset, MediaKind, Project, Sequence};
use montacut_ir::synthetic::{SpecimenSpec, build_mv, build_shorts};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::sync::{Mutex, OnceLock};

fn synthetic_gen_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

struct DirFileLock(std::path::PathBuf);
impl Drop for DirFileLock {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn acquire_dir_lock(dir: &Path) -> Result<DirFileLock, MediaError> {
    fs::create_dir_all(dir)?;
    let lock_path = dir.join(".gen.lock");
    for _ in 0..600 {
        match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&lock_path)
        {
            Ok(_) => return Ok(DirFileLock(lock_path)),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            Err(e) => return Err(e.into()),
        }
    }
    // Stale lock recovery if a previous run crashed hard.
    let _ = fs::remove_file(&lock_path);
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&lock_path)?;
    Ok(DirFileLock(lock_path))
}

/// Returns deterministic `[R, G, B]` matching `montacut_ir::synthetic` asset color seed.
pub fn synthetic_asset_rgb(seed: u64, asset_id: &str) -> [u8; 3] {
    let digest = Sha256::digest(format!("{seed}:{asset_id}:color").as_bytes());
    [digest[0], digest[1], digest[2]]
}

pub fn generate_solid_testsrc_mp4(
    out_mp4: &Path,
    width: u32,
    height: u32,
    fps: u32,
    frames: i64,
    timebase_scale: u32,
    rgb: [u8; 3],
    sine_freq_hz: Option<u32>,
    fast: bool,
) -> Result<(), MediaError> {
    if out_mp4.exists() {
        if let Ok(probe) = probe_media_file(out_mp4) {
            if let Some(v) = probe.video {
                if v.width == width
                    && v.height == height
                    && v.nb_frames == frames
                    && v.r_frame_rate.num == fps
                    && v.stream_timebase == timebase_scale
                {
                    return Ok(());
                }
            }
        }
    }

    let parent = out_mp4
        .parent()
        .ok_or_else(|| MediaError::Io("mp4 output missing parent".into()))?;
    fs::create_dir_all(parent)?;
    let tmp = unique_tmp_path(out_mp4, "")?;
    if tmp.exists() {
        let _ = fs::remove_file(&tmp);
    }

    let dur = (frames as f64) / (fps as f64);
    let hex = format!("0x{:02x}{:02x}{:02x}", rgb[0], rgb[1], rgb[2]);
    let box_w = (width / 8).clamp(64, 160) & !1;
    let box_h = (height / 8).clamp(48, 90) & !1;
    let vf = format!(
        "color=c={hex}:s={width}x{height}:r={fps}:d={dur:.6}[bg];testsrc2=s={box_w}x{box_h}:r={fps}:d={dur:.6}[tc];[bg][tc]overlay=16:16:shortest=1,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv"
    );

    let preset = if fast { "veryfast" } else { "medium" };
    let tmp_str = tmp.to_string_lossy().into_owned();
    let ts_str = timebase_scale.to_string();
    let frames_str = frames.to_string();

    let mut args: Vec<String> = vec![
        "-y".into(),
        "-v".into(),
        "error".into(),
        "-f".into(),
        "lavfi".into(),
        "-i".into(),
        vf,
    ];

    if let Some(hz) = sine_freq_hz {
        args.extend([
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            format!("sine=f={hz}:r=48000:d={dur:.6}"),
            "-map".into(),
            "0:v:0".into(),
            "-map".into(),
            "1:a:0".into(),
        ]);
    } else {
        args.extend(["-map".into(), "0:v:0".into()]);
    }

    args.extend([
        "-frames:v".into(),
        frames_str,
        "-c:v".into(),
        "libx264".into(),
        "-preset".into(),
        preset.into(),
        "-crf".into(),
        "18".into(),
        "-pix_fmt".into(),
        "yuv420p".into(),
        "-colorspace".into(),
        "bt709".into(),
        "-color_primaries".into(),
        "bt709".into(),
        "-color_trc".into(),
        "bt709".into(),
        "-color_range".into(),
        "tv".into(),
        "-video_track_timescale".into(),
        ts_str,
        "-threads".into(),
        "1".into(),
        "-x264-params".into(),
        "threads=1:lookahead-threads=1:sliced-threads=0".into(),
    ]);

    if sine_freq_hz.is_some() {
        args.extend([
            "-c:a".into(),
            "aac".into(),
            "-b:a".into(),
            "192k".into(),
            "-ar".into(),
            "48000".into(),
            "-ac".into(),
            "2".into(),
        ]);
    } else {
        args.push("-an".into());
    }

    args.extend([
        "-fflags".into(),
        "+bitexact".into(),
        "-flags:v".into(),
        "+bitexact".into(),
        "-flags:a".into(),
        "+bitexact".into(),
        "-map_metadata".into(),
        "-1".into(),
        "-movflags".into(),
        "+faststart".into(),
        "-f".into(),
        "mp4".into(),
        tmp_str,
    ]);

    let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    if let Err(e) = run_tool("ffmpeg", &refs) {
        let _ = fs::remove_file(&tmp);
        return Err(e);
    }
    commit_temp_file(&tmp, out_mp4)?;
    Ok(())
}

fn generate_sine_wav(
    out_wav: &Path,
    freq_hz: u32,
    samples: i64,
    sample_rate: u32,
) -> Result<(), MediaError> {
    if out_wav.exists() {
        if let Ok(probe) = probe_media_file(out_wav) {
            if let Some(a) = probe.audio {
                if a.sample_rate == sample_rate && a.total_samples == samples {
                    return Ok(());
                }
            }
        }
    }

    let parent = out_wav
        .parent()
        .ok_or_else(|| MediaError::Io("wav output missing parent".into()))?;
    fs::create_dir_all(parent)?;
    let tmp = unique_tmp_path(out_wav, "")?;
    if tmp.exists() {
        let _ = fs::remove_file(&tmp);
    }

    let dur = (samples as f64) / (sample_rate as f64);
    let src = format!("sine=f={freq_hz}:r={sample_rate}:d={dur:.6}");
    let af = format!(
        "aformat=sample_fmts=s16:sample_rates={sample_rate}:channel_layouts=stereo,atrim=start_sample=0:end_sample={samples},asetpts=PTS-STARTPTS"
    );
    let tmp_str = tmp.to_string_lossy().into_owned();

    if let Err(e) = run_tool(
        "ffmpeg",
        &[
            "-y",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            &src,
            "-af",
            &af,
            "-c:a",
            "pcm_s16le",
            "-fflags",
            "+bitexact",
            "-flags:a",
            "+bitexact",
            "-map_metadata",
            "-1",
            "-threads",
            "1",
            "-f",
            "wav",
            &tmp_str,
        ],
    ) {
        let _ = fs::remove_file(&tmp);
        return Err(e);
    }
    commit_temp_file(&tmp, out_wav)?;
    Ok(())
}

fn asset_rel_path(kind: MediaKind, asset_id: &str) -> String {
    match kind {
        MediaKind::Video => format!("src/{asset_id}.mp4"),
        _ => format!("src/{asset_id}.wav"),
    }
}

fn audio_tone_for_role(role: AssetRole) -> u32 {
    match role {
        AssetRole::MasterAudio => 220,
        AssetRole::VocalGuide => 880,
        AssetRole::MrGuide => 440,
        AssetRole::Dialogue => 330,
        AssetRole::Sfx => 1000,
        AssetRole::Bgm => 165,
        _ => 550,
    }
}

fn generate_spec_fixtures(
    media_root: &Path,
    spec: &SpecimenSpec,
    seq: Sequence,
    fast_video: bool,
    embedded_sine_hz: Option<u32>,
) -> Result<(IngestManifest, IngestReport), MediaError> {
    let _guard = synthetic_gen_lock()
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let _file_lock = acquire_dir_lock(media_root)?;
    fs::create_dir_all(media_root.join("src"))?;
    let mut entries = Vec::with_capacity(spec.sources.len());
    let timescale = spec.fps * 512; // 30fps -> 15360

    for src in &spec.sources {
        let rel = asset_rel_path(src.kind, &src.asset_id);
        let abs = media_root.join(&rel);
        match src.kind {
            MediaKind::Video => {
                let rgb = synthetic_asset_rgb(spec.seed, &src.asset_id);
                let frames = src.frames.ok_or_else(|| {
                    MediaError::ProbeParse(format!(
                        "video source '{}' missing frames",
                        src.asset_id
                    ))
                })?;
                let hz = if src.embedded_audio {
                    embedded_sine_hz
                } else {
                    None
                };
                generate_solid_testsrc_mp4(
                    &abs, seq.width, seq.height, spec.fps, frames, timescale, rgb, hz, fast_video,
                )?;
            }
            MediaKind::Audio => {
                let samples = src.samples.ok_or_else(|| {
                    MediaError::ProbeParse(format!(
                        "audio source '{}' missing samples",
                        src.asset_id
                    ))
                })?;
                let hz = if spec.specimen_id.contains("shorts") && src.role == AssetRole::VocalGuide
                {
                    1320
                } else {
                    audio_tone_for_role(src.role)
                };
                generate_sine_wav(&abs, hz, samples, spec.sample_rate)?;
            }
            _ => {}
        }

        entries.push(IngestManifestEntry {
            asset_id: src.asset_id.clone(),
            rel_path: rel,
            media_kind: src.kind,
            role: src.role,
            sub_role: None,
            source_part_id: None,
            pool_status: src.pool_status,
            quarantine_reason: src.quarantine_reason,
            rights_note: "synthetic_generated".into(),
        });
    }

    let manifest = IngestManifest {
        project_id: format!("{}-project", spec.specimen_id),
        media_root: media_root.to_path_buf(),
        sequence: seq,
        entries,
    };
    let report = ingest_manifest(&manifest)?;
    Ok((manifest, report))
}

/// Generates all synthetic MV (`1344x768`, 30fps, 12 video + 3 audio) files via `ffmpeg lavfi`
/// under `media_root/src/` and returns `(IngestManifest, IngestReport)`.
pub fn generate_mv_fixtures(
    media_root: &Path,
    spec: &SpecimenSpec,
    fast_video: bool,
) -> Result<(IngestManifest, IngestReport), MediaError> {
    let base_proj = build_mv(spec, 2);
    generate_spec_fixtures(
        media_root,
        spec,
        base_proj.timeline.sequence,
        fast_video,
        Some(1760),
    )
}

/// Generates all synthetic Shorts (`1080x1920`, 30fps, 5 video + 4 audio) files via `ffmpeg lavfi`
/// under `media_root/src/` and returns `(IngestManifest, IngestReport)`.
pub fn generate_shorts_fixtures(
    media_root: &Path,
    spec: &SpecimenSpec,
    fast_video: bool,
) -> Result<(IngestManifest, IngestReport), MediaError> {
    let base_proj = build_shorts(spec);
    generate_spec_fixtures(
        media_root,
        spec,
        base_proj.timeline.sequence,
        fast_video,
        None,
    )
}

/// Generates a genuine variable-frame-rate MP4 (`15fps 1s + 30fps 1s + 24fps 1s = 69 frames`, `3.00s`,
/// timebase `1/12000`, non-uniform PTS deltas `800 / 400 / 500`).
pub fn generate_vfr_sample(
    out_mp4: &Path,
    width: u32,
    height: u32,
) -> Result<MediaProbeResult, MediaError> {
    if out_mp4.exists() {
        if let Ok(probe) = probe_media_file(out_mp4) {
            if let Some(v) = &probe.video {
                if v.is_vfr && v.nb_frames == 69 && v.width == width && v.height == height {
                    return Ok(probe);
                }
            }
        }
    }

    let parent = out_mp4
        .parent()
        .ok_or_else(|| MediaError::Io("vfr output missing parent".into()))?;
    fs::create_dir_all(parent)?;
    let tmp = unique_tmp_path(out_mp4, "")?;
    if tmp.exists() {
        let _ = fs::remove_file(&tmp);
    }

    let input = format!("testsrc2=s={width}x{height}:r=120:d=3");
    let vf = "select='(lt(n,120)*eq(mod(n,8),0))+(gte(n,120)*lt(n,240)*eq(mod(n,4),0))+(gte(n,240)*eq(mod(n,5),0))',format=yuv420p";
    let tmp_str = tmp.to_string_lossy().into_owned();

    if let Err(e) = run_tool(
        "ffmpeg",
        &[
            "-y",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            &input,
            "-vf",
            vf,
            "-fps_mode",
            "passthrough",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "20",
            "-pix_fmt",
            "yuv420p",
            "-video_track_timescale",
            "12000",
            "-an",
            "-threads",
            "1",
            "-x264-params",
            "threads=1:lookahead-threads=1:sliced-threads=0",
            "-fflags",
            "+bitexact",
            "-flags:v",
            "+bitexact",
            "-map_metadata",
            "-1",
            "-movflags",
            "+faststart",
            "-f",
            "mp4",
            &tmp_str,
        ],
    ) {
        let _ = fs::remove_file(&tmp);
        return Err(e);
    }
    commit_temp_file(&tmp, out_mp4)?;
    probe_media_file(out_mp4)
}

/// Generates a 24fps MP4 (`timebase 12288`) for `TimebaseMismatch` relink rejection tests.
pub fn generate_24fps_mismatch_sample(
    out_mp4: &Path,
    width: u32,
    height: u32,
    frames: i64,
) -> Result<MediaProbeResult, MediaError> {
    generate_solid_testsrc_mp4(
        out_mp4,
        width,
        height,
        24,
        frames,
        12288,
        [20, 200, 180],
        None,
        true,
    )?;
    probe_media_file(out_mp4)
}

fn sync_project_from_ingest(mut project: Project, ingest: &IngestReport) -> Project {
    let by_id: BTreeMap<&str, &MediaAsset> = ingest
        .assets
        .iter()
        .map(|a| (a.asset_id.as_str(), a))
        .collect();
    for asset in &mut project.assets {
        if let Some(real) = by_id.get(asset.asset_id.as_str()) {
            asset.rel_path = real.rel_path.clone();
            asset.content_sha256 = real.content_sha256.clone();
            asset.stream_timebase = real.stream_timebase;
            asset.source_start = real.source_start;
            asset.duration = real.duration;
            asset.embedded_audio_present = real.embedded_audio_present;
            asset.vfr_pts_map = real.vfr_pts_map.clone();
            asset.status = real.status;
        }
    }
    project
}

/// Builds a full U02 MV V2 `Project` updated with real ingested FFmpeg asset metadata and hashes.
pub fn build_real_mv_v2_project(spec: &SpecimenSpec, ingest: &IngestReport) -> Project {
    sync_project_from_ingest(build_mv(spec, 2), ingest)
}

/// Builds a full U02 Shorts `Project` updated with real ingested FFmpeg asset metadata and hashes.
pub fn build_real_shorts_project(spec: &SpecimenSpec, ingest: &IngestReport) -> Project {
    sync_project_from_ingest(build_shorts(spec), ingest)
}
