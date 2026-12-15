#[path = "../../../../engine/crates/montacut-bench/src/generator.rs"]
mod bench_generator;

use crate::overlay::{self, RgbaImage};
use crate::{
    DisplayInfo, MANIFEST_SCHEMA, MachineProfile, ParityTarget, PlaybackManifest,
    PlaybackWindowSpec, PoolAssetEntry, ProxyBinding, SUBTITLE_TEST_TEXT, format_timecode_30fps,
    sha256_bytes, sha256_file,
};
use montacut_ir::model::{Beat, BeatKind, MarkerSource, Project};
use montacut_ir::synthetic::fingerprint;
use montacut_ir::time::{Fps, RationalTime, TimeRange};
use montacut_ir::validate::validate_project;
use montacut_media::proxy::{
    ProxyMapSidecar, WaveformIndex, WaveformLodMeta, compute_waveform_lods_from_stereo_i16,
    load_waveform_lod,
};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File};
use std::io::{BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;

pub struct SplitMix64(pub u64);

impl SplitMix64 {
    pub fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e3779b97f4a7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d049bb133111eb);
        z ^ (z >> 31)
    }
}

fn run_cmd_stdout(bin: &str, args: &[&str]) -> String {
    Command::new(bin)
        .args(args)
        .output()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default()
}

pub fn collect_machine_profile() -> MachineProfile {
    let os_name = run_cmd_stdout("sw_vers", &["-productName"]);
    let os_version = run_cmd_stdout("sw_vers", &["-productVersion"]);
    let os_build = run_cmd_stdout("sw_vers", &["-buildVersion"]);
    let kernel_arch = run_cmd_stdout("uname", &["-mr"]);
    let model_id = run_cmd_stdout("sysctl", &["-n", "hw.model"]);
    let cpu_physical = run_cmd_stdout("sysctl", &["-n", "hw.physicalcpu"])
        .parse()
        .unwrap_or(0);
    let cpu_perf = run_cmd_stdout("sysctl", &["-n", "hw.perflevel0.physicalcpu"])
        .parse()
        .unwrap_or(0);
    let cpu_eff = run_cmd_stdout("sysctl", &["-n", "hw.perflevel1.physicalcpu"])
        .parse()
        .unwrap_or(0);
    let ram_bytes = run_cmd_stdout("sysctl", &["-n", "hw.memsize"])
        .parse()
        .unwrap_or(0);
    let repo_head_sha = run_cmd_stdout("git", &["rev-parse", "HEAD"]);
    let rustc_version = run_cmd_stdout("rustc", &["-V"]);
    let node_version = run_cmd_stdout("node", &["-v"]);
    let ffmpeg_version = run_cmd_stdout("ffmpeg", &["-version"])
        .lines()
        .next()
        .unwrap_or_default()
        .to_string();
    let cargo_tauri_version = run_cmd_stdout("cargo-tauri", &["--version"]);

    let sp = run_cmd_stdout("system_profiler", &["SPDisplaysDataType"]);
    let mut gpu_cores = 0u32;
    let mut metal_support = String::new();
    let mut displays = Vec::new();
    let mut cur_name = String::new();
    let mut cur_res = String::new();
    let mut cur_ui = String::new();
    let mut cur_main = false;

    for raw_line in sp.lines() {
        let line = raw_line.trim();
        if let Some(v) = line.strip_prefix("Total Number of Cores:") {
            gpu_cores = v.trim().parse().unwrap_or(0);
        } else if let Some(v) = line.strip_prefix("Metal Support:") {
            metal_support = v.trim().to_string();
        } else if line.ends_with(':')
            && !line.starts_with("Displays:")
            && !line.starts_with("Graphics/Displays:")
            && !line.contains("Apple ")
        {
            if !cur_res.is_empty() {
                displays.push(parse_display(&cur_name, &cur_res, &cur_ui, cur_main));
            }
            cur_name = line.trim_end_matches(':').to_string();
            cur_res.clear();
            cur_ui.clear();
            cur_main = false;
        } else if let Some(v) = line.strip_prefix("Resolution:") {
            cur_res = v.trim().to_string();
        } else if let Some(v) = line.strip_prefix("UI Looks like:") {
            cur_ui = v.trim().to_string();
        } else if line.starts_with("Main Display: Yes") {
            cur_main = true;
        }
    }
    if !cur_res.is_empty() {
        displays.push(parse_display(&cur_name, &cur_res, &cur_ui, cur_main));
    }

    let generated_utc = run_cmd_stdout("date", &["-u", "+%Y-%m-%dT%H:%M:%SZ"]);

    MachineProfile {
        generated_utc,
        repo_head_sha,
        os_name,
        os_version,
        os_build,
        kernel_arch,
        model_id,
        cpu_physical,
        cpu_perf,
        cpu_eff,
        ram_bytes,
        gpu_cores,
        metal_support,
        displays,
        rustc_version,
        node_version,
        ffmpeg_version,
        cargo_tauri_version,
    }
}

fn parse_display(name: &str, phys: &str, ui: &str, main_display: bool) -> DisplayInfo {
    let refresh_hz = ui
        .split('@')
        .nth(1)
        .and_then(|s| s.trim().strip_suffix("Hz"))
        .and_then(|s| s.trim().parse::<f64>().ok())
        .unwrap_or(60.0);
    let phys_w = phys
        .split('x')
        .next()
        .and_then(|s| s.trim().parse::<f64>().ok())
        .unwrap_or(0.0);
    let ui_w = ui
        .split('x')
        .next()
        .and_then(|s| s.trim().parse::<f64>().ok())
        .unwrap_or(0.0);
    let backing_scale = if phys_w > 0.0 && ui_w > 0.0 {
        (phys_w / ui_w).round()
    } else {
        1.0
    };
    DisplayInfo {
        name: name.to_string(),
        physical_resolution: phys.to_string(),
        ui_looks_like: ui.to_string(),
        refresh_hz,
        backing_scale,
        main_display,
    }
}

fn t30(f: i64) -> RationalTime {
    RationalTime::new(f, 30, 1)
}

fn r30(s: i64, e: i64) -> TimeRange {
    TimeRange {
        start: t30(s),
        end: t30(e),
    }
}

/// Projects an R500 project (`30,020f`) onto exact 20 minutes (`36,000f`) while keeping IR invariants valid.
fn project_r500_to_36000(mut proj: Project) -> Result<Project, String> {
    let fps = proj.timeline.sequence.fps;
    let orig_total = proj.timeline.sequence.target_duration.num;
    let new_total: i64 = 36_000;
    let scale_f = |f: i64| -> i64 { (f.saturating_mul(new_total)) / orig_total };

    proj.project_id = format!("{}_l_tl500_36000f", proj.project_id);
    proj.timeline.sequence.name = "L-TL500 (500 cuts / 20m / 36,000f)".into();
    proj.timeline.sequence.target_duration = t30(new_total);

    let new_audio_samples = new_total * 1600;
    for clip in &mut proj.timeline.clips {
        let s_old = clip.tl_range.start.num;
        let e_old = clip.tl_range.end.num;
        let s_new = scale_f(s_old);
        let mut e_new = scale_f(e_old);
        if e_new <= s_new {
            e_new = s_new + 1;
        }
        clip.tl_range = r30(s_new, e_new);
        let dur_frames = e_new - s_new;
        if clip.src_range.start.timebase == 48_000 {
            let dur_samples = dur_frames * 1600;
            let src_s = if dur_samples > 48_000 {
                0
            } else {
                clip.src_range
                    .start
                    .num
                    .min(48_000_i64.saturating_sub(dur_samples))
            };
            clip.src_range = TimeRange {
                start: RationalTime::new(src_s, 48_000, 1),
                end: RationalTime::new(src_s + dur_samples, 48_000, 1),
            };
        } else {
            let src_s = clip.src_range.start.num;
            clip.src_range = r30(src_s, src_s + dur_frames);
        }
    }

    for asset in &mut proj.assets {
        let max_src_end = proj
            .timeline
            .clips
            .iter()
            .filter(|c| c.asset_id == asset.asset_id)
            .map(|c| c.src_range.end.num)
            .max()
            .unwrap_or(0);
        if asset.stream_timebase == 48_000 {
            let target = asset.duration.num.max(new_audio_samples).max(max_src_end);
            asset.duration = RationalTime::new(target, 48_000, 1);
        } else if max_src_end > asset.duration.num {
            asset.duration = RationalTime::new(max_src_end, asset.stream_timebase, 1);
        }
    }

    for sub in &mut proj.timeline.subtitles {
        let s_new = scale_f(sub.tl_range.start.num);
        let e_new = scale_f(sub.tl_range.end.num).max(s_new + 1);
        sub.tl_range = r30(s_new, e_new);
    }

    for sec in &mut proj.timeline.markers.song_sections {
        sec.tl_range = r30(
            scale_f(sec.tl_range.start.num),
            scale_f(sec.tl_range.end.num),
        );
    }

    // 2,000 deterministic beat markers across 36,000 frames (every 18f)
    let mut beats = Vec::with_capacity(2000);
    for b in 0..2000_i64 {
        let f = b * 18;
        beats.push(Beat {
            beat_id: format!("beat_{b:04}"),
            time: t30(f),
            bar_index: Some(b / 4),
            beat_in_bar: Some((b % 4) + 1),
            is_downbeat: Some(b % 4 == 0),
            kind: BeatKind::DownbeatGrid,
            source: MarkerSource::Auto,
            human_verified: true,
            cut_intent: b % 4 == 0,
        });
    }
    proj.timeline.markers.beats = beats;

    for lock in &mut proj.lock_table {
        let s_new = scale_f(lock.scope.tl_range.start.num);
        let e_new = scale_f(lock.scope.tl_range.end.num).max(s_new + 1);
        lock.scope.tl_range = r30(s_new, e_new);
        lock.scope.edge_times = vec![t30(s_new), t30(e_new)];
    }

    // Recompute fingerprints cleanly for CPS
    let locks_by_id: BTreeMap<String, _> = proj
        .lock_table
        .iter()
        .map(|l| (l.lock_id.clone(), l.clone()))
        .collect();
    for entry in &mut proj.cumulative_protected_set.entries {
        if let Some(lock) = locks_by_id.get(&entry.lock_id) {
            entry.frame_fingerprint = fingerprint(&proj.timeline.clips, lock);
        }
    }

    let violations = validate_project(&proj);
    if !violations.is_empty() {
        return Err(format!(
            "L-TL500 validation failed ({} violations), first: {:?}",
            violations.len(),
            violations.first()
        ));
    }
    assert_eq!(proj.timeline.sequence.fps, Fps { num: 30, den: 1 });
    assert_eq!(fps.num, 30);
    Ok(proj)
}

fn generate_pool500(
    out_dir: &Path,
    seed: u64,
) -> Result<(Vec<PoolAssetEntry>, PathBuf, String), String> {
    let pool_dir = out_dir.join("pool500");
    fs::create_dir_all(&pool_dir).map_err(|e| format!("mkdir pool500: {e}"))?;
    let catalog_path = out_dir.join("pool500_catalog.json");

    if catalog_path.exists()
        && let Ok(bytes) = fs::read(&catalog_path)
        && let Ok(existing) = serde_json::from_slice::<Vec<PoolAssetEntry>>(&bytes)
        && existing.len() == 500
        && existing.iter().all(|e| {
            out_dir.join(&e.proxy_rel_path).exists()
                && out_dir.join(&e.wfpeaks_rel_path).exists()
                && out_dir.join(&e.wfidx_rel_path).exists()
        })
    {
        let sha = sha256_bytes(&bytes);
        return Ok((existing, catalog_path, sha));
    }

    let roles = ["dance", "drama", "singer1", "singer2", "reaction"];
    let indices: Vec<usize> = (0..500).collect();
    let workers = 10usize;
    let chunk_size = indices.len().div_ceil(workers);
    let mut results: Vec<Result<Vec<PoolAssetEntry>, String>> = Vec::new();

    std::thread::scope(|s| {
        let mut handles = Vec::new();
        for chunk in indices.chunks(chunk_size) {
            let chunk_vec = chunk.to_vec();
            let pool_dir_ref = &pool_dir;
            handles.push(s.spawn(move || -> Result<Vec<PoolAssetEntry>, String> {
                let mut local = Vec::with_capacity(chunk_vec.len());
                for idx in chunk_vec {
                    let asset_id = format!("pool_{idx:03}");
                    let digest = Sha256::digest(format!("{seed}:{asset_id}:color").as_bytes());
                    let rgb = [digest[0], digest[1], digest[2]];
                    let mp4_name = format!("{asset_id}.mp4");
                    let mp4_path = pool_dir_ref.join(&mp4_name);
                    if !mp4_path.exists() {
                        let hex = format!("0x{:02x}{:02x}{:02x}", rgb[0], rgb[1], rgb[2]);
                        let vf = format!(
                            "color=c={hex}:s=320x180:r=30:d=1.0[bg];testsrc2=s=64x48:r=30:d=1.0[tc];[bg][tc]overlay=8:8:shortest=1,format=yuv420p"
                        );
                        let tmp_mp4 = pool_dir_ref.join(format!(".tmp_{asset_id}.mp4"));
                        let out = Command::new("ffmpeg")
                            .args([
                                "-y", "-v", "error", "-f", "lavfi", "-i", &vf,
                                "-frames:v", "30", "-c:v", "libx264", "-preset", "veryfast",
                                "-crf", "23", "-pix_fmt", "yuv420p", "-bf", "0", "-g", "15",
                                "-an", "-movflags", "+faststart", "-threads", "1",
                                tmp_mp4.to_string_lossy().as_ref(),
                            ])
                            .output()
                            .map_err(|e| format!("ffmpeg pool500 {asset_id}: {e}"))?;
                        if !out.status.success() {
                            return Err(format!(
                                "ffmpeg pool500 {asset_id} failed: {}",
                                String::from_utf8_lossy(&out.stderr)
                            ));
                        }
                        fs::rename(&tmp_mp4, &mp4_path)
                            .map_err(|e| format!("rename {}: {e}", mp4_path.display()))?;
                    }
                    let proxy_sha256 = sha256_file(&mp4_path)?;

                    // Generate 1s 48kHz stereo waveform peaks directly using montacut_media::proxy
                    let wf_name = format!("{asset_id}.wfpeaks");
                    let idx_name = format!("{asset_id}.wfidx.json");
                    let wf_path = pool_dir_ref.join(&wf_name);
                    let idx_path = pool_dir_ref.join(&idx_name);
                    if !wf_path.exists() || !idx_path.exists() {
                        let freq = 220.0 + ((idx % 48) as f64) * 18.0;
                        let mut pcm = Vec::with_capacity(48_000 * 2);
                        for s_i in 0..48_000_usize {
                            let t = (s_i as f64) / 48_000.0;
                            let val = ((t * freq * std::f64::consts::TAU).sin() * 14000.0) as i16;
                            pcm.push(val);
                            pcm.push(val.saturating_neg());
                        }
                        let (total_samples, lods) = compute_waveform_lods_from_stereo_i16(&pcm);
                        let mut wf_bytes = Vec::new();
                        let mut lod_metas = Vec::new();
                        let mut offset = 0u64;
                        for (spb, bins) in lods {
                            let bin_count = bins.len() as u64;
                            let byte_len = bin_count * 6;
                            for b in bins {
                                wf_bytes.extend_from_slice(&b.min.to_le_bytes());
                                wf_bytes.extend_from_slice(&b.max.to_le_bytes());
                                wf_bytes.extend_from_slice(&b.rms.to_le_bytes());
                            }
                            lod_metas.push(WaveformLodMeta {
                                samples_per_bin: spb,
                                bin_count,
                                byte_offset: offset,
                                byte_len,
                            });
                            offset += byte_len;
                        }
                        fs::write(&wf_path, &wf_bytes)
                            .map_err(|e| format!("write {}: {e}", wf_path.display()))?;
                        let wfpeaks_sha256 = sha256_bytes(&wf_bytes);
                        let wf_idx = WaveformIndex {
                            asset_id: asset_id.clone(),
                            source_sha256: proxy_sha256.clone(),
                            sample_rate: 48_000,
                            channels: 2,
                            total_samples,
                            wfpeaks_sha256,
                            wfpeaks_rel_path: format!("pool500/{wf_name}"),
                            lods: lod_metas,
                        };
                        let idx_json = serde_json::to_vec_pretty(&wf_idx)
                            .map_err(|e| format!("serialize wfidx: {e}"))?;
                        fs::write(&idx_path, idx_json)
                            .map_err(|e| format!("write {}: {e}", idx_path.display()))?;
                    }
                    let wfpeaks_sha256 = sha256_file(&wf_path)?;
                    let role = roles[idx % roles.len()].to_string();
                    local.push(PoolAssetEntry {
                        asset_id,
                        role: role.clone(),
                        keywords: vec![role, format!("scene_{:02}", idx % 20), format!("take_{:03}", idx)],
                        rgb,
                        proxy_rel_path: format!("pool500/{mp4_name}"),
                        proxy_sha256,
                        wfpeaks_rel_path: format!("pool500/{wf_name}"),
                        wfidx_rel_path: format!("pool500/{idx_name}"),
                        wfpeaks_sha256,
                        width: 320,
                        height: 180,
                        nb_frames: 30,
                    });
                }
                Ok(local)
            }));
        }
        for h in handles {
            match h.join() {
                Ok(r) => results.push(r),
                Err(_) => results.push(Err("pool500 worker panicked".to_string())),
            }
        }
    });

    let mut all = Vec::with_capacity(500);
    for r in results {
        all.extend(r?);
    }
    all.sort_by(|a, b| a.asset_id.cmp(&b.asset_id));

    let bytes = serde_json::to_vec_pretty(&all).map_err(|e| format!("serialize catalog: {e}"))?;
    fs::write(&catalog_path, &bytes).map_err(|e| format!("write catalog: {e}"))?;
    let sha = sha256_bytes(&bytes);
    Ok((all, catalog_path, sha))
}

fn find_u05_proxy(u05_cache: &Path, prefix: &str) -> Result<(PathBuf, ProxyMapSidecar), String> {
    let proxies_dir = u05_cache.join("proxies");
    let mut matches = Vec::new();
    for entry in fs::read_dir(&proxies_dir).map_err(|e| format!("read u05 proxies: {e}"))? {
        let path = entry.map_err(|e| e.to_string())?.path();
        if let Some(name) = path.file_name().and_then(|s| s.to_str())
            && name.starts_with(prefix)
            && name.ends_with(".proxy_map.json")
        {
            let bytes = fs::read(&path).map_err(|e| e.to_string())?;
            let sidecar: ProxyMapSidecar =
                serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
            if sidecar.asset_id == prefix.trim_end_matches('_') {
                matches.push((u05_cache.join(&sidecar.proxy_rel_path), sidecar));
            }
        }
    }
    matches.sort_by(|a, b| b.1.nb_frames.cmp(&a.1.nb_frames));
    matches
        .into_iter()
        .next()
        .ok_or_else(|| format!("missing U05 proxy for '{prefix}'"))
}

fn find_u05_waveform(
    u05_cache: &Path,
    asset_id: &str,
    expected_min_samples: u64,
) -> Result<(PathBuf, PathBuf, WaveformIndex), String> {
    let wf_dir = u05_cache.join("waveforms");
    let mut matches = Vec::new();
    for entry in fs::read_dir(&wf_dir).map_err(|e| format!("read u05 waveforms: {e}"))? {
        let path = entry.map_err(|e| e.to_string())?.path();
        if let Some(name) = path.file_name().and_then(|s| s.to_str())
            && name.starts_with(&format!("{asset_id}_"))
            && name.ends_with(".wfidx.json")
        {
            let bytes = fs::read(&path).map_err(|e| e.to_string())?;
            let idx: WaveformIndex = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
            if idx.asset_id == asset_id && idx.total_samples >= expected_min_samples {
                let wf_path = u05_cache.join(&idx.wfpeaks_rel_path);
                matches.push((wf_path, path, idx));
            }
        }
    }
    matches.sort_by(|a, b| b.2.total_samples.cmp(&a.2.total_samples));
    let (wf_path, idx_path, idx) = matches
        .into_iter()
        .next()
        .ok_or_else(|| format!("missing U05 waveform for '{asset_id}'"))?;
    // Verify load_waveform_lod across all 3 LODs per Step 0 contract
    for &lod in &[256_u32, 1024, 4096] {
        let bins = load_waveform_lod(&wf_path, &idx, lod)
            .map_err(|e| format!("load_waveform_lod({asset_id}, {lod}): {e}"))?;
        if bins.is_empty() {
            return Err(format!("empty waveform LOD {lod} for {asset_id}"));
        }
    }
    Ok((wf_path, idx_path, idx))
}

fn tile_master_wav_60s(u05_cache: &Path, out_wav: &Path) -> Result<String, String> {
    if out_wav.exists() {
        return sha256_file(out_wav);
    }
    let src_wav = u05_cache.join("synthetic-media/mv/src/ast_master_audio.wav");
    if !src_wav.exists() {
        return Err(format!("missing U05 master wav: {}", src_wav.display()));
    }
    let mut f = File::open(&src_wav).map_err(|e| format!("open master wav: {e}"))?;
    let mut wav_bytes = Vec::new();
    f.read_to_end(&mut wav_bytes)
        .map_err(|e| format!("read master wav: {e}"))?;
    // Find "data" chunk in RIFF WAV
    let mut pos = 12usize;
    let mut pcm_data: Option<&[u8]> = None;
    while pos + 8 <= wav_bytes.len() {
        let id = &wav_bytes[pos..pos + 4];
        let size = u32::from_le_bytes([
            wav_bytes[pos + 4],
            wav_bytes[pos + 5],
            wav_bytes[pos + 6],
            wav_bytes[pos + 7],
        ]) as usize;
        if id == b"data" && pos + 8 + size <= wav_bytes.len() {
            pcm_data = Some(&wav_bytes[pos + 8..pos + 8 + size]);
            break;
        }
        pos += 8 + size + (size % 2);
    }
    let pcm = pcm_data.ok_or("master wav missing data chunk")?;
    let target_pcm_bytes = 2_880_000 * 4; // 60s * 48000Hz * 2ch * 2bytes
    let out_file = File::create(out_wav).map_err(|e| format!("create 60s wav: {e}"))?;
    let mut w = BufWriter::new(out_file);
    let riff_size = (36 + target_pcm_bytes) as u32;
    w.write_all(b"RIFF").map_err(|e| e.to_string())?;
    w.write_all(&riff_size.to_le_bytes())
        .map_err(|e| e.to_string())?;
    w.write_all(b"WAVEfmt ").map_err(|e| e.to_string())?;
    w.write_all(&16u32.to_le_bytes())
        .map_err(|e| e.to_string())?;
    w.write_all(&1u16.to_le_bytes())
        .map_err(|e| e.to_string())?; // PCM
    w.write_all(&2u16.to_le_bytes())
        .map_err(|e| e.to_string())?; // stereo
    w.write_all(&48_000u32.to_le_bytes())
        .map_err(|e| e.to_string())?;
    w.write_all(&(48_000u32 * 4).to_le_bytes())
        .map_err(|e| e.to_string())?;
    w.write_all(&4u16.to_le_bytes())
        .map_err(|e| e.to_string())?;
    w.write_all(&16u16.to_le_bytes())
        .map_err(|e| e.to_string())?;
    w.write_all(b"data").map_err(|e| e.to_string())?;
    w.write_all(&(target_pcm_bytes as u32).to_le_bytes())
        .map_err(|e| e.to_string())?;
    let mut remaining = target_pcm_bytes;
    while remaining > 0 {
        let take = remaining.min(pcm.len());
        w.write_all(&pcm[..take]).map_err(|e| e.to_string())?;
        remaining -= take;
    }
    w.flush().map_err(|e| e.to_string())?;
    sha256_file(out_wav)
}

fn extract_frame_rgb(
    mp4_path: &Path,
    frame_idx: i64,
    width: u32,
    height: u32,
) -> Result<Vec<u8>, String> {
    let ts = (frame_idx as f64) / 30.0;
    let out = Command::new("ffmpeg")
        .args([
            "-v",
            "error",
            "-ss",
            &format!("{ts:.6}"),
            "-i",
            mp4_path.to_string_lossy().as_ref(),
            "-frames:v",
            "1",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "pipe:1",
        ])
        .output()
        .map_err(|e| format!("ffmpeg extract frame: {e}"))?;
    if !out.status.success() {
        return Err(format!(
            "ffmpeg extract frame {} failed: {}",
            mp4_path.display(),
            String::from_utf8_lossy(&out.stderr)
        ));
    }
    let expected = (width * height * 3) as usize;
    if out.stdout.len() < expected {
        return Err(format!(
            "short rgb frame from {} (got {} < expected {})",
            mp4_path.display(),
            out.stdout.len(),
            expected
        ));
    }
    Ok(out.stdout[..expected].to_vec())
}

pub fn run_prepare(
    u05_cache: &Path,
    out_dir: &Path,
    seed: u64,
) -> Result<PlaybackManifest, String> {
    fs::create_dir_all(out_dir).map_err(|e| format!("mkdir {}: {e}", out_dir.display()))?;
    let env_dir = out_dir.parent().unwrap_or(out_dir).join("env");
    fs::create_dir_all(&env_dir).map_err(|e| format!("mkdir env: {e}"))?;
    let profile = collect_machine_profile();
    let profile_bytes =
        serde_json::to_vec_pretty(&profile).map_err(|e| format!("serialize profile: {e}"))?;
    fs::write(env_dir.join("machine_profile.json"), profile_bytes)
        .map_err(|e| format!("write machine_profile: {e}"))?;

    let subtitle_tile_path = out_dir.join("subtitle_tile.png");
    overlay::generate_subtitle_tile_png(&subtitle_tile_path)?;
    let subtitle_tile = RgbaImage::from_png(&subtitle_tile_path)?;

    // 1. L-POOL500
    let (_pool_entries, _pool_path, pool_sha) = generate_pool500(out_dir, seed)?;

    // 2. L-TL400 & L-TL500
    let tl400 = bench_generator::generate_synthetic_project(400, seed)?;
    let r500 = bench_generator::generate_synthetic_project(500, seed)?;
    let tl500 = project_r500_to_36000(r500)?;

    let tl400_path = out_dir.join("tl400.project.json");
    let tl500_path = out_dir.join("tl500.project.json");
    let tl400_bytes = serde_json::to_vec_pretty(&tl400).map_err(|e| e.to_string())?;
    let tl500_bytes = serde_json::to_vec_pretty(&tl500).map_err(|e| e.to_string())?;
    fs::write(&tl400_path, &tl400_bytes).map_err(|e| e.to_string())?;
    fs::write(&tl500_path, &tl500_bytes).map_err(|e| e.to_string())?;
    let tl400_sha = sha256_bytes(&tl400_bytes);
    let tl500_sha = sha256_bytes(&tl500_bytes);

    // 3. Verify & bind U05 proxies & waveforms (read-only)
    let u05_video_names = ["ast_intro_I", "ast_conn_B", "ast_dance_D", "ast_vocal_S"];
    let mut u05_proxies = Vec::new();
    for name in u05_video_names {
        u05_proxies.push(find_u05_proxy(u05_cache, &format!("{name}_"))?);
    }

    let (_, _, master_wf) = find_u05_waveform(u05_cache, "ast_master_audio", 1_440_000)?;
    let (_, _, vocal_wf) = find_u05_waveform(u05_cache, "ast_vocal_guide", 1_440_000)?;
    let (_, _, mr_wf) = find_u05_waveform(u05_cache, "ast_mr_guide", 1_440_000)?;
    let (_, _, sfx_wf) = find_u05_waveform(u05_cache, "ast_sfx_hit", 1_000)?;
    let (_, _, bgm_wf) = find_u05_waveform(u05_cache, "ast_bgm", 100_000)?;

    let mut bindings = Vec::new();
    for i in 0..12 {
        let aid = format!("ast_take_{i:02}");
        let (path, sidecar) = &u05_proxies[i % u05_proxies.len()];
        let actual_sha = sha256_file(path)?;
        if actual_sha.trim_start_matches("sha256:") != sidecar.proxy_sha256 {
            return Err(format!("U05 proxy hash mismatch for {}", path.display()));
        }
        bindings.push(ProxyBinding {
            asset_id: aid,
            source_asset_id: sidecar.asset_id.clone(),
            proxy_rel_path: sidecar.proxy_rel_path.clone(),
            proxy_sha256: sidecar.proxy_sha256.clone(),
            width: sidecar.width,
            height: sidecar.height,
            nb_frames: sidecar.nb_frames,
            wfpeaks_rel_path: None,
            wfidx_rel_path: None,
            wfpeaks_sha256: None,
        });
    }
    {
        let (_path, sidecar) = &u05_proxies[0];
        bindings.push(ProxyBinding {
            asset_id: "ast_reserve_alt".into(),
            source_asset_id: sidecar.asset_id.clone(),
            proxy_rel_path: sidecar.proxy_rel_path.clone(),
            proxy_sha256: sidecar.proxy_sha256.clone(),
            width: sidecar.width,
            height: sidecar.height,
            nb_frames: sidecar.nb_frames,
            wfpeaks_rel_path: None,
            wfidx_rel_path: None,
            wfpeaks_sha256: None,
        });
    }

    let audio_bindings = [
        ("ast_master_audio", &master_wf),
        ("ast_vocal_guide", &vocal_wf),
        ("ast_mr_guide", &mr_wf),
        ("ast_sfx_hit", &sfx_wf),
        ("ast_bgm_bed", &bgm_wf),
    ];
    for (aid, wf) in audio_bindings {
        let idx_rel = wf.wfpeaks_rel_path.replace(".wfpeaks", ".wfidx.json");
        bindings.push(ProxyBinding {
            asset_id: aid.into(),
            source_asset_id: wf.asset_id.clone(),
            proxy_rel_path: String::new(),
            proxy_sha256: String::new(),
            width: 0,
            height: 0,
            nb_frames: 0,
            wfpeaks_rel_path: Some(wf.wfpeaks_rel_path.clone()),
            wfidx_rel_path: Some(idx_rel),
            wfpeaks_sha256: Some(wf.wfpeaks_sha256.clone()),
        });
    }

    // 4. Master 60s continuous WAV
    let wav_60s_path = out_dir.join("master_60s_48k.wav");
    let wav_60s_sha = tile_master_wav_60s(u05_cache, &wav_60s_path)?;

    // 5. Playback window [9000, 10800) on L-TL500 + 120-point scrub sequence + 50 pool samples
    let mut v1_clips: Vec<_> = tl500
        .timeline
        .clips
        .iter()
        .filter(|c| c.track_id == "trk_v1")
        .cloned()
        .collect();
    v1_clips.sort_by_key(|c| c.tl_range.start.num);

    let mut v2_clips: Vec<_> = tl500
        .timeline
        .clips
        .iter()
        .filter(|c| c.track_id == "trk_v2")
        .cloned()
        .collect();
    v2_clips.sort_by_key(|c| c.tl_range.start.num);

    let mut win_start: i64 = 9000;
    let mut win_cuts: Vec<i64> = Vec::new();
    let mut best_count: usize = 0;
    let mut candidates: Vec<i64> = (0..=34200).step_by(30).collect();
    candidates.sort_by_key(|&s| (s - 9000).abs());
    for s in candidates {
        let cuts: Vec<i64> = v1_clips
            .iter()
            .map(|c| c.tl_range.start.num)
            .filter(|&f| (s..(s + 1800)).contains(&f))
            .collect();
        if cuts.len() > best_count {
            best_count = cuts.len();
            win_start = s;
            win_cuts = cuts.clone();
        }
        if cuts.len() >= 25 {
            win_start = s;
            win_cuts = cuts;
            break;
        }
    }
    if win_cuts.len() < 25 {
        return Err(format!(
            "no 1800f window has >=25 cuts (best={} at start={})",
            best_count, win_start
        ));
    }

    let mut scrub_sequence_120 = Vec::with_capacity(120);
    // 10 start/end frames
    scrub_sequence_120.extend([0, 1, 2, 15, 30, 35970, 35985, 35997, 35998, 35999]);
    // 45 cut-boundary frames (15 cuts * 3: cut-1, cut, cut+1)
    for &c in win_cuts.iter().take(15) {
        scrub_sequence_120.push((c - 1).max(0));
        scrub_sequence_120.push(c);
        scrub_sequence_120.push((c + 1).min(35999));
    }
    // 35 reverse continuous scrub frames
    for r in 0..35_i64 {
        scrub_sequence_120.push(10799 - r * 29);
    }
    // 30 seeded random jumps
    let mut rng = SplitMix64(seed);
    for _ in 0..30 {
        scrub_sequence_120.push((rng.next_u64() % 36000) as i64);
    }
    assert_eq!(scrub_sequence_120.len(), 120);

    let mut pool500_sample_indices_50 = Vec::with_capacity(50);
    let mut used = BTreeSet::new();
    while pool500_sample_indices_50.len() < 50 {
        let cand = (rng.next_u64() % 500) as usize;
        if used.insert(cand) {
            pool500_sample_indices_50.push(cand);
        }
    }

    // 6. Parity reference PNGs (6 cut boundaries inside [9000, 10800), including V2 PIP cuts)
    let parity_ref_dir = out_dir.join("parity_ref");
    fs::create_dir_all(&parity_ref_dir).map_err(|e| e.to_string())?;
    let binding_map: BTreeMap<String, &ProxyBinding> =
        bindings.iter().map(|b| (b.asset_id.clone(), b)).collect();

    let mut selected_parity_clips = Vec::new();
    // Pick 3 cuts that also have V2 overlay + 3 cuts without V2 overlay
    for c in v1_clips
        .iter()
        .filter(|c| (9000..10800).contains(&c.tl_range.start.num))
    {
        let has_v2 = v2_clips.iter().any(|v2| {
            v2.tl_range.start.num <= c.tl_range.start.num
                && c.tl_range.start.num < v2.tl_range.end.num
        });
        if has_v2 && selected_parity_clips.len() < 3 {
            selected_parity_clips.push(c);
        }
    }
    for c in v1_clips
        .iter()
        .filter(|c| (9000..10800).contains(&c.tl_range.start.num))
    {
        let has_v2 = v2_clips.iter().any(|v2| {
            v2.tl_range.start.num <= c.tl_range.start.num
                && c.tl_range.start.num < v2.tl_range.end.num
        });
        if !has_v2 && selected_parity_clips.len() < 6 {
            selected_parity_clips.push(c);
        }
    }
    selected_parity_clips.sort_by_key(|c| c.tl_range.start.num);

    let mut parity_targets = Vec::new();
    for (idx, c) in selected_parity_clips.iter().enumerate() {
        let tl_frame = c.tl_range.start.num;
        let b1 = binding_map
            .get(&c.asset_id)
            .ok_or_else(|| format!("missing binding for {}", c.asset_id))?;
        let v1_src_f = c.src_range.start.num % b1.nb_frames;
        let v1_mp4 = u05_cache.join(&b1.proxy_rel_path);
        let v1_rgb = extract_frame_rgb(&v1_mp4, v1_src_f, b1.width, b1.height)?;

        let v2_hit = v2_clips
            .iter()
            .find(|v2| v2.tl_range.start.num <= tl_frame && tl_frame < v2.tl_range.end.num);
        let mut v2_rgb_holder: Option<(Vec<u8>, u32, u32)> = None;
        let (v2_asset_id, v2_proxy_asset_id, v2_source_frame) = if let Some(v2) = v2_hit {
            let b2 = binding_map
                .get(&v2.asset_id)
                .ok_or_else(|| format!("missing v2 binding for {}", v2.asset_id))?;
            let f2 = (v2.src_range.start.num + (tl_frame - v2.tl_range.start.num)) % b2.nb_frames;
            let v2_mp4 = u05_cache.join(&b2.proxy_rel_path);
            let rgb2 = extract_frame_rgb(&v2_mp4, f2, b2.width, b2.height)?;
            v2_rgb_holder = Some((rgb2, b2.width, b2.height));
            (
                Some(v2.asset_id.clone()),
                Some(b2.asset_id.clone()),
                Some(f2),
            )
        } else {
            (None, None, None)
        };

        let tc = format_timecode_30fps(tl_frame);
        let comp = overlay::composite_normalized_frame(
            &v1_rgb,
            b1.width,
            b1.height,
            v2_rgb_holder
                .as_ref()
                .map(|(buf, w, h)| (buf.as_slice(), *w, *h)),
            &tc,
            &subtitle_tile,
        );
        let ref_rel = format!("parity_ref/parity_cut_{:02}_ffmpeg.png", idx + 1);
        let ref_path = out_dir.join(&ref_rel);
        comp.save_png(&ref_path)?;
        let ref_sha = sha256_file(&ref_path)?;

        parity_targets.push(ParityTarget {
            index: idx + 1,
            timeline_frame: tl_frame,
            clip_id: c.clip_id.clone(),
            v1_asset_id: c.asset_id.clone(),
            v1_proxy_asset_id: b1.asset_id.clone(),
            v1_source_frame: v1_src_f,
            v2_asset_id,
            v2_proxy_asset_id,
            v2_source_frame,
            ref_png_rel_path: ref_rel,
            ref_png_sha256: ref_sha,
            expected_timecode: tc,
            subtitle_text: SUBTITLE_TEST_TEXT.into(),
        });
    }

    let mut manifest = PlaybackManifest {
        schema: MANIFEST_SCHEMA.into(),
        seed,
        u05_cache_root: u05_cache.to_string_lossy().into_owned(),
        pool500_catalog_rel_path: "pool500_catalog.json".into(),
        pool500_catalog_sha256: pool_sha,
        pool500_count: 500,
        tl400_project_rel_path: "tl400.project.json".into(),
        tl400_project_sha256: tl400_sha,
        tl400_cuts: 400,
        tl400_total_frames: tl400.timeline.sequence.target_duration.num,
        tl500_project_rel_path: "tl500.project.json".into(),
        tl500_project_sha256: tl500_sha,
        tl500_cuts: 500,
        tl500_total_frames: tl500.timeline.sequence.target_duration.num,
        master_wav_60s_rel_path: "master_60s_48k.wav".into(),
        master_wav_60s_sha256: wav_60s_sha,
        playback_window: PlaybackWindowSpec {
            start_frame: win_start,
            end_frame_exclusive: win_start + 1800,
            fps_num: 30,
            fps_den: 1,
            cut_boundary_count: win_cuts.len(),
        },
        scrub_sequence_120,
        pool500_sample_indices_50,
        proxy_bindings: bindings,
        parity_targets,
        canonical_sha256: String::new(),
    };

    // Double-serialization determinism check (Astra §4)
    let pass1 = serde_json::to_vec(&manifest).map_err(|e| e.to_string())?;
    let pass2 = serde_json::to_vec(&manifest).map_err(|e| e.to_string())?;
    if pass1 != pass2 {
        return Err("playback_manifest serialization is not deterministic".into());
    }
    manifest.canonical_sha256 = sha256_bytes(&pass1);

    let manifest_bytes = serde_json::to_vec_pretty(&manifest).map_err(|e| e.to_string())?;
    fs::write(out_dir.join("playback_manifest.json"), manifest_bytes).map_err(|e| e.to_string())?;

    Ok(manifest)
}
