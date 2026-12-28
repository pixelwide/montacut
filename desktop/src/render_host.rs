//! Desktop local output API helpers, pre-render gate enforcement, dual-mode verification,
//! and preview-vs-output 0f cut boundary verification for DEV-U08.

use crate::decoder::{CompositorContext, PreviewRenderFlags};
use montacut_ir::framemap::is_audio_kind;
use montacut_ir::model::{AssetRole, MediaKind, Project, SequenceKind, TrackKind, TransitionKind};
use montacut_ir::time::{Fps, RationalTime};
use montacut_media::MediaError;
use montacut_media::path_escape::resolve_tool_bin;
use montacut_media::probe::hash_file_streaming;
use montacut_media::recipe::{CompareMode, build_render_recipe, check_pre_render_gate};
use montacut_core::overlap::{
    collect_overlap_transitions, is_overlap_layer, layer_partner, layer_role, OverlapRole,
    OverlapTransition,
};
use montacut_media::fade::{fade_audio_gain, fade_layer_params};
use montacut_media::effect_render::{
    ChromaInput, ColorGradeInput, EffectLayerInput, EffectRecipeInput, ExportSettingsInput,
    StickerInput, TextOverlayInput, build_effect_render_plan,
};
use montacut_media::render::{
    EncodePreset, RenderOptions, render_project_local, render_project_local_with_effects, replay_recipe_local,
};
use montacut_media::verify::{
    VerifyRenderConfig, VerifyRenderReport, extract_wav_pcm_bytes, verify_render_pair,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Instant;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RenderJobPhase {
    Idle,
    Running,
    Done,
    Blocked,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PreRenderDiagnosticDto {
    pub code: String,
    pub message: String,
    pub severity: String,
    pub clip_id: Option<String>,
    pub asset_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CutSyncComparison {
    pub boundary_frame: i64,
    pub prev_mean_abs_rgb_diff: f64,
    pub next_mean_abs_rgb_diff: f64,
    pub cross_prev_to_next_diff: f64,
    pub cross_next_to_prev_diff: f64,
    pub detected_offset_frames: i64,
    pub aligned_0f: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PreviewVsOutputReport {
    pub checked_boundaries: usize,
    pub max_offset_frames: i64,
    pub all_zero_frame_aligned: bool,
    pub boundaries: Vec<CutSyncComparison>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalRenderRequest {
    pub compare_mode: Option<String>,
    pub preset: Option<String>,
    pub out_dir: Option<String>,
    pub dual_verify: Option<bool>,
    pub verify_replay: Option<bool>,
    pub compare_preview: Option<bool>,
    /// Export settings (format/aspect/resolution/fps/bitrate) for the render.
    #[serde(default)]
    pub export_settings: Option<ExportSettingsInput>,
    /// Per-clip effect recipes; same JSON an AI caller sends to the API.
    #[serde(default)]
    pub effect_recipes: Option<Vec<EffectRecipeInput>>,
    /// Optional timeline range export (half-open [start_frame, end_frame)).
    #[serde(default)]
    pub range_start_frame: Option<i64>,
    #[serde(default)]
    pub range_end_frame: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VerifyPairRequest {
    pub run_a_mp4: String,
    pub run_a_wav: String,
    pub run_b_mp4: String,
    pub run_b_wav: String,
    pub compare_mode: Option<String>,
    pub master_wav: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalRenderResponse {
    pub ok: bool,
    pub blocked: bool,
    pub compare_mode: String,
    pub preset: String,
    pub out_dir: String,
    pub run_a_mp4: String,
    pub run_a_wav: String,
    pub run_b_mp4: Option<String>,
    pub run_b_wav: Option<String>,
    pub recipe_path: String,
    pub recipe_hash: String,
    pub mp4_sha256: String,
    pub wav_sha256: String,
    pub mp4_bytes_equal: Option<bool>,
    pub wav_bytes_equal: Option<bool>,
    pub decoded_video_framemd5_equal: Option<bool>,
    pub decoded_audio_pcm_equal: Option<bool>,
    pub master_pcm_max_abs_diff: Option<i32>,
    pub nb_frames: Option<i64>,
    pub wav_sample_count: Option<u64>,
    pub replay_matches_run_a: Option<bool>,
    pub preview_vs_output: Option<PreviewVsOutputReport>,
    pub verify_report: Option<VerifyRenderReport>,
    pub diagnostics: Vec<PreRenderDiagnosticDto>,
    pub elapsed_ms: u64,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RenderJobStatusDto {
    pub phase: RenderJobPhase,
    pub started_ms: u64,
    pub elapsed_ms: u64,
    pub last_out_dir: Option<String>,
    pub last_error: Option<String>,
    pub last_response: Option<LocalRenderResponse>,
}

impl Default for RenderJobStatusDto {
    fn default() -> Self {
        Self {
            phase: RenderJobPhase::Idle,
            started_ms: 0,
            elapsed_ms: 0,
            last_out_dir: None,
            last_error: None,
            last_response: None,
        }
    }
}

#[derive(Debug)]
pub struct RenderJobState {
    pub status: RenderJobStatusDto,
    pub started_at: Option<Instant>,
}

impl Default for RenderJobState {
    fn default() -> Self {
        Self {
            status: RenderJobStatusDto::default(),
            started_at: None,
        }
    }
}

impl RenderJobState {
    pub fn snapshot(&self) -> RenderJobStatusDto {
        let mut dto = self.status.clone();
        if dto.phase == RenderJobPhase::Running
            && let Some(t0) = self.started_at
        {
            dto.elapsed_ms = t0.elapsed().as_millis() as u64;
        }
        dto
    }
}

/// Explicitly resolves only the active exported `TrackKind::AudioMaster` WAV referencing `AssetRole::MasterAudio`.
/// Guide tracks (`VocalGuide`, `MrGuide`) are never selected.
pub fn resolve_master_audio_wav(project: &Project, media_root: Option<&Path>) -> Option<PathBuf> {
    let any_solo = project.timeline.any_solo();
    let exported_master_tracks: BTreeSet<&str> = project
        .timeline
        .tracks
        .iter()
        .filter(|t| {
            t.kind == TrackKind::AudioMaster && t.export_enabled && t.is_output_active(any_solo)
        })
        .map(|t| t.track_id.as_str())
        .collect();

    if exported_master_tracks.is_empty() {
        return None;
    }

    let mut asset_candidates: Vec<&montacut_ir::model::MediaAsset> = Vec::new();
    let mut had_master_clip = false;
    for clip in &project.timeline.clips {
        if !exported_master_tracks.contains(clip.track_id.as_str()) {
            continue;
        }
        if let Some(asset) = project.assets.iter().find(|a| {
            a.asset_id == clip.asset_id
                && a.media_kind == MediaKind::Audio
                && a.role == AssetRole::MasterAudio
        }) {
            had_master_clip = true;
            if clip.enabled {
                asset_candidates.push(asset);
            }
        }
    }

    if asset_candidates.is_empty() && !had_master_clip {
        for asset in &project.assets {
            if asset.media_kind == MediaKind::Audio && asset.role == AssetRole::MasterAudio {
                asset_candidates.push(asset);
            }
        }
    }

    for asset in asset_candidates {
        if asset.rel_path.trim().is_empty() {
            continue;
        }
        let direct = PathBuf::from(&asset.rel_path);
        if direct.is_file() {
            return Some(direct);
        }
        if let Some(root) = media_root {
            let under_root = root.join(&asset.rel_path);
            if under_root.is_file() {
                return Some(under_root);
            }
        }
    }
    None
}

/// True when the exported audio mix is exactly the master audio track alone.
/// `verify_render_pair` compares exported PCM against the raw master asset, so
/// that strict check is only valid when no other clip contributes export audio
/// (for example detached audio clips or embedded video audio).
pub fn export_audio_is_master_only(project: &Project) -> bool {
    let any_solo = project.timeline.any_solo();
    let seq = &project.timeline.sequence;
    let tracks: BTreeMap<&str, &montacut_ir::model::Track> = project
        .timeline
        .tracks
        .iter()
        .map(|t| (t.track_id.as_str(), t))
        .collect();
    let assets: BTreeMap<&str, &montacut_ir::model::MediaAsset> = project
        .assets
        .iter()
        .map(|a| (a.asset_id.as_str(), a))
        .collect();
    let mut has_master = false;
    for clip in &project.timeline.clips {
        if !clip.enabled {
            continue;
        }
        let Some(track) = tracks.get(clip.track_id.as_str()) else {
            continue;
        };
        if !track.export_enabled || !track.is_output_active(any_solo) || track.kind.is_guide_audio() {
            continue;
        }
        let Some(asset) = assets.get(clip.asset_id.as_str()) else {
            continue;
        };
        if asset.role.is_guide_audio() {
            continue;
        }
        let is_master_clip = track.kind == TrackKind::AudioMaster
            && asset.media_kind == MediaKind::Audio
            && asset.role == AssetRole::MasterAudio;
        if is_master_clip {
            has_master = true;
            continue;
        }
        let contributes_audio = asset.media_kind == MediaKind::Audio
            || (asset.media_kind == MediaKind::Video
                && asset.embedded_audio_present
                && !clip.audio_link.muted
                && (is_audio_kind(track.kind) || seq.output_policy.embedded_audio_allowed));
        if contributes_audio {
            return false;
        }
    }
    has_master
}

/// Streams a canonical 16-bit stereo PCM WAV from interleaved stereo f32 PCM
/// without materialising an extra i16 buffer (saves hundreds of MB on long
/// timelines while producing byte-identical PCM).
fn write_stereo_wav_from_f32(
    path: &Path,
    samples_stereo: &[f32],
    sample_rate: u32,
) -> Result<(), String> {
    use std::io::{BufWriter, Write};
    let data_len = u32::try_from(samples_stereo.len().saturating_mul(2))
        .map_err(|_| "preview mix too long".to_string())?;
    let f = std::fs::File::create(path).map_err(|e| e.to_string())?;
    let mut w = BufWriter::with_capacity(64 * 1024, f);
    w.write_all(b"RIFF").map_err(|e| e.to_string())?;
    w.write_all(&(36u32 + data_len).to_le_bytes()).map_err(|e| e.to_string())?;
    w.write_all(b"WAVEfmt ").map_err(|e| e.to_string())?;
    w.write_all(&16u32.to_le_bytes()).map_err(|e| e.to_string())?;
    w.write_all(&1u16.to_le_bytes()).map_err(|e| e.to_string())?;
    w.write_all(&2u16.to_le_bytes()).map_err(|e| e.to_string())?;
    w.write_all(&sample_rate.to_le_bytes()).map_err(|e| e.to_string())?;
    w.write_all(&(sample_rate * 4).to_le_bytes()).map_err(|e| e.to_string())?;
    w.write_all(&4u16.to_le_bytes()).map_err(|e| e.to_string())?;
    w.write_all(&16u16.to_le_bytes()).map_err(|e| e.to_string())?;
    w.write_all(b"data").map_err(|e| e.to_string())?;
    w.write_all(&data_len.to_le_bytes()).map_err(|e| e.to_string())?;
    for &v in samples_stereo {
        let s = (v.clamp(-1.0, 1.0) * 32767.0).round() as i16;
        w.write_all(&s.to_le_bytes()).map_err(|e| e.to_string())?;
    }
    w.flush().map_err(|e| e.to_string())
}

fn project_has_preview_guide(project: &Project) -> bool {
    let tracks: BTreeMap<&str, &montacut_ir::model::Track> = project
        .timeline
        .tracks
        .iter()
        .map(|t| (t.track_id.as_str(), t))
        .collect();
    let any_solo = project.timeline.any_solo();
    project.timeline.clips.iter().any(|clip| {
        if !clip.enabled {
            return false;
        }
        let Some(track) = tracks.get(clip.track_id.as_str()) else {
            return false;
        };
        if !track.is_output_active(any_solo) {
            return false;
        }
        let asset = project
            .assets
            .iter()
            .find(|a| a.asset_id == clip.asset_id && a.media_kind == MediaKind::Audio);
        asset.is_some_and(|a| {
            !a.rel_path.trim().is_empty()
                && (track.kind.is_guide_audio() || a.role.is_guide_audio())
        })
    })
}

fn preview_audio_clip_refs<'a>(
    project: &'a Project,
) -> Vec<(&'a montacut_ir::model::Clip, &'a montacut_ir::model::Track, &'a montacut_ir::model::MediaAsset)> {
    let tracks_by_id: BTreeMap<&str, &montacut_ir::model::Track> = project
        .timeline
        .tracks
        .iter()
        .map(|t| (t.track_id.as_str(), t))
        .collect();
    let assets_by_id: BTreeMap<&str, &montacut_ir::model::MediaAsset> = project
        .assets
        .iter()
        .map(|a| (a.asset_id.as_str(), a))
        .collect();
    project
        .timeline
        .clips
        .iter()
        .filter_map(|clip| {
            let track = *tracks_by_id.get(clip.track_id.as_str())?;
            let asset = *assets_by_id.get(clip.asset_id.as_str())?;
            if clip_produces_preview_audio(project, track, clip, asset) {
                Some((clip, track, asset))
            } else {
                None
            }
        })
        .collect()
}

fn cap_preview_mix_peak(mix_stereo: &mut [f32]) {
    const PEAK_CEILING: f32 = 0.99;

    let peak = mix_stereo
        .iter()
        .fold(0.0_f32, |peak, sample| peak.max(sample.abs()));
    if peak > PEAK_CEILING {
        let scale = PEAK_CEILING / peak;
        for sample in mix_stereo {
            *sample *= scale;
        }
    }
}

/// Mixes every preview-audible clip into interleaved stereo f32 PCM at the
/// sequence sample rate. Shared by WAV materialization (tests/legacy) and the
/// in-memory audio player path so playback start does not write/re-read a
/// 150MB WAV for long timelines.
fn build_preview_audio_mix_stereo_f32(
    project: &Project,
    media_root: Option<&Path>,
    cache_dir: &Path,
) -> Option<(u32, Vec<f32>)> {
    struct PreparedClip {
        tl_start: i64,
        tl_end: i64,
        samples: Vec<f32>,
    }

    let seq = &project.timeline.sequence;
    let preview_audio_clips = preview_audio_clip_refs(project);
    let overlap_transitions = collect_overlap_transitions(project);
    let sr = seq.audio_sample_rate.max(8_000);
    let total_samples = seq
        .target_duration
        .samples_rounded(sr)
        .ok()
        .filter(|&n| n > 0)? as usize;
    if preview_audio_clips.is_empty() {
        return None;
    }

    let mut prepared: Vec<PreparedClip> = Vec::with_capacity(preview_audio_clips.len());
    for (clip, _track, asset) in preview_audio_clips {
        if asset.rel_path.trim().is_empty() {
            continue;
        }
        let direct = PathBuf::from(&asset.rel_path);
        let src_path = if direct.is_file() {
            direct
        } else if let Some(root) = media_root {
            let under = root.join(&asset.rel_path);
            if !under.is_file() {
                continue;
            }
            under
        } else {
            continue;
        };

        let Ok((wav_sr, channels, pcm)) =
            preview_audio_pcm_bytes(asset, &src_path, cache_dir, sr)
        else {
            continue;
        };
        if wav_sr != sr || channels == 0 {
            continue;
        }
        let ch = channels as usize;
        let total_src_frames = pcm.len() / (2 * ch);
        let Some(tl_start) = sample_position(&clip.tl_range.start, sr) else {
            continue;
        };
        let Some(tl_end) = sample_position(&clip.tl_range.end, sr) else {
            continue;
        };
        let Some(src_start) = sample_position(&clip.src_range.start, sr) else {
            continue;
        };
        let seg_len = (tl_end - tl_start).max(0) as usize;
        if seg_len == 0 {
            continue;
        }
        let fade_in = match clip.transition_in.as_ref() {
            Some(tr) if tr.kind == TransitionKind::FadeIn => tr
                .duration
                .samples_rounded(sr)
                .unwrap_or(0)
                .clamp(0, seg_len as i64) as usize,
            _ => 0,
        };
        let fade_out = match clip.transition_out.as_ref() {
            Some(tr) if tr.kind == TransitionKind::FadeOut => tr
                .duration
                .samples_rounded(sr)
                .unwrap_or(0)
                .clamp(0, seg_len as i64) as usize,
            _ => 0,
        };
        let gain = 10.0f64.powf((clip.audio_link.gain_milli_db as f64) / 20_000.0) as f32;
        let mut samples = vec![0.0_f32; seg_len * 2];
        for i in 0..seg_len {
            let src_idx = src_start + i as i64;
            if src_idx < 0 || src_idx as usize >= total_src_frames {
                continue;
            }
            let src_u = src_idx as usize;
            let mut sum_ch = 0.0_f32;
            for c_idx in 0..ch {
                let off = (src_u * ch + c_idx) * 2;
                let s = i16::from_le_bytes([pcm[off], pcm[off + 1]]) as f32 / 32768.0;
                sum_ch += s;
            }
            let sample = sum_ch / ch as f32;
            let env_in = if fade_in > 0 && i < fade_in {
                i as f32 / fade_in as f32
            } else {
                1.0
            };
            let env_out = if fade_out > 0 && i + fade_out >= seg_len {
                (seg_len - i) as f32 / fade_out as f32
            } else {
                1.0
            };
            let v = sample * gain * env_in.min(env_out);
            samples[i * 2] = v;
            samples[i * 2 + 1] = v;
        }
        let samples = apply_audio_effect_layers_with_overlap(
            samples,
            sr,
            &clip.effects,
            Some((&overlap_transitions, clip, seq.fps)),
        );
        prepared.push(PreparedClip {
            tl_start,
            tl_end,
            samples,
        });
    }
    if prepared.is_empty() {
        return None;
    }

    let mut mix_stereo = vec![0.0_f32; total_samples * 2];
    for pc in &prepared {
        let start = pc.tl_start.max(0) as usize;
        let end = pc.tl_end.min(total_samples as i64).max(0) as usize;
        if end <= start {
            continue;
        }
        for tl_u in start..end {
            let i = tl_u as i64 - pc.tl_start;
            if i < 0 || (i as usize) * 2 + 1 >= pc.samples.len() {
                continue;
            }
            let src = i as usize * 2;
            let out = tl_u * 2;
            mix_stereo[out] += pc.samples[src];
            mix_stereo[out + 1] += pc.samples[src + 1];
        }
    }
    cap_preview_mix_peak(&mut mix_stereo);
    Some((sr, mix_stereo))
}


/// Resolves master audio WAV when present (`AudioMaster`) with no guide stems, or renders a
/// deterministic multi-track preview WAV mix (master/dialogue/SFX/BGM plus preview-only guide
/// tracks and guide-role assets) for playback. Combined tracks can carry both video/image and
/// audio clips, and video clips with embedded audio are included in preview. Guide stems are
/// audible here and auto-excluded from exports.
pub fn resolve_preview_audio_wav(
    project: &Project,
    media_root: Option<&Path>,
    cache_dir: &Path,
) -> Option<PathBuf> {
    let preview_audio_clips = preview_audio_clip_refs(project);
    if !project_has_preview_guide(project)
        && !project_has_audio_effects(project)
        && preview_audio_clips.len() <= 1
        && let Some(master) = resolve_master_audio_wav(project, media_root)
    {
        return Some(master);
    }
    let (sr, mix_stereo) = build_preview_audio_mix_stereo_f32(project, media_root, cache_dir)?;
    let out_dir = cache_dir.join("preview_mix");
    let _ = std::fs::create_dir_all(&out_dir);
    let out_wav = out_dir.join(format!("mix_{}_r{}.wav", project.project_id, project.current_rev));
    if write_stereo_wav_from_f32(&out_wav, &mix_stereo, sr).is_ok() {
        if let Ok(entries) = std::fs::read_dir(&out_dir) {
            let prefix = format!("mix_{}_r", project.project_id);
            for entry in entries.flatten() {
                let name = entry.file_name();
                let Some(name) = name.to_str() else { continue };
                if name.starts_with(&prefix)
                    && name.ends_with(".wav")
                    && entry.path() != out_wav
                {
                    let _ = std::fs::remove_file(entry.path());
                }
            }
        }
        Some(out_wav)
    } else {
        None
    }
}

fn audio_layer_param_f64(
    params: &std::collections::BTreeMap<String, serde_json::Value>,
    keys: &[&str],
    default: f64,
) -> f64 {
    for key in keys {
        if let Some(v) = params.get(*key) {
            if let Some(n) = v.as_f64() {
                return n;
            }
            if let Some(s) = v.as_str() {
                if let Ok(n) = s.trim().parse::<f64>() {
                    return n;
                }
            }
        }
    }
    default
}

fn project_has_audio_effects(project: &Project) -> bool {
    project.timeline.clips.iter().any(|c| {
        c.effects.iter().any(|l| {
            l.enabled && !l.bypass && l.kind == montacut_ir::model::EffectKind::Audio
        })
    })
}

fn audio_layer_param_bool(
    params: &std::collections::BTreeMap<String, serde_json::Value>,
    keys: &[&str],
    default: bool,
) -> bool {
    for key in keys {
        if let Some(v) = params.get(*key) {
            if let Some(b) = v.as_bool() {
                return b;
            }
            if let Some(s) = v.as_str() {
                match s.trim().to_ascii_lowercase().as_str() {
                    "true" | "1" | "on" | "yes" => return true,
                    "false" | "0" | "off" | "no" => return false,
                    _ => {}
                }
            }
            if let Some(n) = v.as_f64() {
                return n != 0.0;
            }
        }
    }
    default
}

fn json_value_f64(v: &serde_json::Value) -> Option<f64> {
    if let Some(n) = v.as_f64() {
        return Some(n);
    }
    v.as_str().and_then(|s| s.trim().parse::<f64>().ok())
}

fn json_object_f64(
    obj: &serde_json::Map<String, serde_json::Value>,
    keys: &[&str],
    default: f64,
) -> f64 {
    for key in keys {
        if let Some(v) = obj.get(*key) {
            if let Some(n) = json_value_f64(v) {
                return n;
            }
        }
    }
    default
}

fn volume_keyframes_from_params(
    params: &std::collections::BTreeMap<String, serde_json::Value>,
) -> Vec<(f64, f64, bool)> {
    let mut items = None;
    for key in ["keyframes", "points"] {
        if let Some(serde_json::Value::Array(arr)) = params.get(key) {
            items = Some(arr);
            break;
        }
    }
    let Some(items) = items else {
        return Vec::new();
    };
    let mut out: Vec<(f64, f64, bool)> = Vec::new();
    for item in items {
        let Some(obj) = item.as_object() else { continue };
        let time_ms = json_object_f64(obj, &["timeMs", "time_ms", "time"], 0.0).max(0.0);
        let db = json_object_f64(obj, &["db", "gainDb", "gain_db", "gain"], 0.0).clamp(-60.0, 12.0);
        let smooth = obj
            .get("easing")
            .and_then(|v| v.as_str())
            .is_some_and(|s| s.eq_ignore_ascii_case("smooth"));
        out.push((time_ms, db, smooth));
    }
    out.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    let mut dedup: Vec<(f64, f64, bool)> = Vec::new();
    for kf in out {
        if let Some(last) = dedup.last_mut() {
            if (last.0 - kf.0).abs() < 1e-9 {
                *last = kf;
                continue;
            }
        }
        dedup.push(kf);
    }
    dedup
}

fn sample_volume_keyframes_db(ks: &[(f64, f64, bool)], time_ms: f64) -> f64 {
    if ks.is_empty() {
        return 0.0;
    }
    let t = time_ms.max(0.0);
    if t <= ks[0].0 {
        return ks[0].1;
    }
    let last = ks[ks.len() - 1];
    if t >= last.0 {
        return last.1;
    }
    for i in 0..ks.len() - 1 {
        let (t0, db0, smooth) = ks[i];
        let (t1, db1, _) = ks[i + 1];
        if t < t0 || t > t1 {
            continue;
        }
        let mut u = (t - t0) / (t1 - t0).max(1e-9);
        if smooth {
            u = u * u * (3.0 - 2.0 * u);
        }
        return db0 + (db1 - db0) * u;
    }
    last.1
}

fn apply_shelf(samples: &mut [f32], sr_f: f64, freq: f64, gain_db: f64, high: bool) {
    if gain_db.abs() < 1e-9 {
        return;
    }
    let frames = samples.len() / 2;
    let f = freq.clamp(20.0, sr_f * 0.49);
    let a = 10f64.powf(gain_db / 40.0);
    let w0 = 2.0 * std::f64::consts::PI * f / sr_f;
    let cos = w0.cos();
    let sin = w0.sin();
    let alpha = sin / (2.0 * std::f64::consts::FRAC_1_SQRT_2);
    let s = 2.0 * a.sqrt() * alpha;
    let (b0, b1, b2, a0, a1, a2) = if high {
        (
            a * (a + 1.0 + (a - 1.0) * cos + s),
            -2.0 * a * (a - 1.0 + (a + 1.0) * cos),
            a * (a + 1.0 + (a - 1.0) * cos - s),
            a + 1.0 - (a - 1.0) * cos + s,
            2.0 * (a - 1.0 - (a + 1.0) * cos),
            a + 1.0 - (a - 1.0) * cos - s,
        )
    } else {
        (
            a * (a + 1.0 - (a - 1.0) * cos + s),
            2.0 * a * (a - 1.0 - (a + 1.0) * cos),
            a * (a + 1.0 - (a - 1.0) * cos - s),
            a + 1.0 + (a - 1.0) * cos + s,
            -2.0 * (a - 1.0 + (a + 1.0) * cos),
            a + 1.0 + (a - 1.0) * cos - s,
        )
    };
    let b0 = (b0 / a0) as f32;
    let b1 = (b1 / a0) as f32;
    let b2 = (b2 / a0) as f32;
    let a1 = (a1 / a0) as f32;
    let a2 = (a2 / a0) as f32;
    let mut z1 = [0.0f32; 2];
    let mut z2 = [0.0f32; 2];
    for i in 0..frames {
        for c in 0..2 {
            let x = samples[i * 2 + c];
            let y = b0 * x + z1[c];
            z1[c] = b1 * x - a1 * y + z2[c];
            z2[c] = b2 * x - a2 * y;
            samples[i * 2 + c] = y;
        }
    }
}

fn resample_linear(samples: &[f32], ratio: f64) -> Vec<f32> {
    let in_frames = samples.len() / 2;
    if in_frames == 0 || (ratio - 1.0).abs() < 1e-9 {
        return samples.to_vec();
    }
    let out_frames = ((in_frames as f64 / ratio).round() as usize).max(1);
    let mut out = vec![0.0f32; out_frames * 2];
    for i in 0..out_frames {
        let pos = i as f64 * ratio;
        let idx = pos.floor() as usize;
        let frac = (pos - idx as f64) as f32;
        for c in 0..2 {
            let s0 = if idx < in_frames { samples[idx * 2 + c] } else { 0.0 };
            let s1 = if idx + 1 < in_frames {
                samples[(idx + 1) * 2 + c]
            } else {
                0.0
            };
            out[i * 2 + c] = s0 + (s1 - s0) * frac;
        }
    }
    out
}

/// Hann-windowed overlap-add time stretch (tempo change, pitch preserved).
fn time_stretch_ola(samples: &[f32], speed: f64, sr: u32) -> Vec<f32> {
    let in_frames = samples.len() / 2;
    if in_frames == 0 || (speed - 1.0).abs() < 1e-9 {
        return samples.to_vec();
    }
    let out_frames = ((in_frames as f64 / speed).round() as usize).max(1);
    let raw_win = ((sr.max(1) as f64 * 0.04).round() as usize).clamp(256, 2048);
    let win = (raw_win / 2) * 2;
    let hs = (win / 4).max(1);
    let ha = (hs as f64 * speed).max(1.0);
    let mut out = vec![0.0f32; out_frames * 2];
    let mut norm = vec![0.0f32; out_frames];
    let mut k = 0usize;
    let max_blocks = out_frames / hs + 6;
    while k < max_blocks {
        let out_start = k * hs;
        let in_start = (k as f64 * ha).round() as isize;
        if out_start >= out_frames {
            break;
        }
        for j in 0..win {
            let oi = out_start + j;
            if oi >= out_frames {
                break;
            }
            let si = in_start + j as isize;
            if si < 0 || si >= in_frames as isize {
                continue;
            }
            let w = 0.5
                - 0.5
                    * (2.0 * std::f64::consts::PI * j as f64 / win as f64).cos();
            let wf = w as f32;
            for c in 0..2 {
                out[oi * 2 + c] += samples[(si as usize) * 2 + c] * wf;
            }
            norm[oi] += wf;
        }
        k += 1;
    }
    for i in 0..out_frames {
        if norm[i] > 1e-4 {
            let inv = 1.0 / norm[i];
            out[i * 2] *= inv;
            out[i * 2 + 1] *= inv;
        }
    }
    out
}

fn apply_audio_effect_layers(
    samples: Vec<f32>,
    sr: u32,
    layers: &[montacut_ir::model::EffectLayer],
) -> Vec<f32> {
    apply_audio_effect_layers_with_overlap(samples, sr, layers, None)
}

fn apply_audio_effect_layers_with_overlap(
    samples: Vec<f32>,
    sr: u32,
    layers: &[montacut_ir::model::EffectLayer],
    overlap_ctx: Option<(&[OverlapTransition], &montacut_ir::model::Clip, Fps)>,
) -> Vec<f32> {
    let target_frames = samples.len() / 2;
    if target_frames == 0 {
        return samples;
    }
    let mut buf = samples;
    let sr_f = sr.max(1) as f64;
    for layer in layers {
        if !layer.enabled || layer.bypass || layer.kind != montacut_ir::model::EffectKind::Audio {
            continue;
        }
        let frames = buf.len() / 2;
        if frames == 0 {
            break;
        }
        let ty = layer.effect_type.trim();
        let p = &layer.params;
        match ty {
            "gain" | "volume" => {
                let db = audio_layer_param_f64(p, &["gainDb", "gain_db", "db", "gain"], 0.0);
                let lin = 10.0f64.powf(db / 20.0) as f32;
                for s in buf.iter_mut() {
                    *s *= lin;
                }
            }
            "fade" => {
                let (in_sec, out_sec, curve) = fade_layer_params(p);
                if is_overlap_layer(layer) {
                    let role = layer_role(layer);
                    let partner = layer_partner(layer);
                    let resolved = overlap_ctx.and_then(|(transitions, clip, fps)| {
                        let tr = transitions.iter().find(|t| {
                            t.kind == montacut_ir::model::EffectKind::Audio
                                && t.outgoing_clip_id == clip.clip_id
                                && role == Some(OverlapRole::Out)
                                && partner.as_deref() == Some(t.incoming_clip_id.as_str())
                        }).or_else(|| {
                            transitions.iter().find(|t| {
                                t.kind == montacut_ir::model::EffectKind::Audio
                                    && t.incoming_clip_id == clip.clip_id
                                    && role == Some(OverlapRole::In)
                                    && partner.as_deref() == Some(t.outgoing_clip_id.as_str())
                            })
                        })?;
                        let clip_start = clip
                            .tl_range
                            .start
                            .frame_index_rounded(fps.num, fps.den)
                            .unwrap_or(0);
                        let local_start_frames = (tr.start_frame - clip_start).max(0);
                        let fps_f = fps.num as f64 / fps.den.max(1) as f64;
                        let start_sample = (local_start_frames as f64 / fps_f * sr_f).round().max(0.0) as usize;
                        let dur_samples = (tr.duration_frames as f64 / fps_f * sr_f).round().max(1.0) as usize;
                        Some((role?, start_sample, dur_samples))
                    });
                    if let Some((role, start_sample, dur_samples)) = resolved {
                        for i in 0..frames {
                            let g = if i < start_sample {
                                if role == OverlapRole::Out { 1.0 } else { 0.0 }
                            } else if i >= start_sample + dur_samples {
                                if role == OverlapRole::Out { 0.0 } else { 1.0 }
                            } else {
                                let x = (i - start_sample) as f64 / dur_samples as f64;
                                match role {
                                    OverlapRole::In => curve.gain(x),
                                    OverlapRole::Out => curve.gain(1.0 - x),
                                }
                            } as f32;
                            if (g - 1.0).abs() > 1e-9 {
                                buf[i * 2] *= g;
                                buf[i * 2 + 1] *= g;
                            }
                        }
                    }
                    // Incomplete pair => transition removed; skip the layer.
                    continue;
                }
                if in_sec > 0.0 || out_sec > 0.0 {
                    for i in 0..frames {
                        let g = fade_audio_gain(
                            curve,
                            i,
                            frames,
                            sr_f,
                            in_sec,
                            out_sec,
                        ) as f32;
                        if (g - 1.0).abs() > 1e-9 {
                            buf[i * 2] *= g;
                            buf[i * 2 + 1] *= g;
                        }
                    }
                }
            }
            "volumeKeyframes" | "volumeEnvelope" => {
                let ks = volume_keyframes_from_params(p);
                if !ks.is_empty() {
                    for i in 0..frames {
                        let time_ms = i as f64 / sr_f * 1000.0;
                        let db = sample_volume_keyframes_db(&ks, time_ms);
                        let g = 10.0f64.powf(db / 20.0) as f32;
                        buf[i * 2] *= g;
                        buf[i * 2 + 1] *= g;
                    }
                }
            }
            "eq" | "equalizer" => {
                let low_db = audio_layer_param_f64(p, &["lowDb", "low_db", "bassDb", "bass"], 0.0).clamp(-20.0, 20.0);
                let high_db = audio_layer_param_f64(p, &["highDb", "high_db", "trebleDb", "treble"], 0.0).clamp(-20.0, 20.0);
                let low_f = audio_layer_param_f64(p, &["lowFreqHz", "low_freq_hz", "lowFreq", "low_freq"], 120.0);
                let high_f = audio_layer_param_f64(p, &["highFreqHz", "high_freq_hz", "highFreq", "high_freq"], 8000.0);
                apply_shelf(&mut buf, sr_f, low_f, low_db, false);
                apply_shelf(&mut buf, sr_f, high_f, high_db, true);
            }
            "noiseReduction" | "denoise" => {
                let strength = audio_layer_param_f64(p, &["strength", "amount", "nr"], 0.5).clamp(0.0, 1.0);
                if strength > 0.0 {
                    let threshold = 10.0f64.powf(-45.0 / 20.0) as f32;
                    let ratio = (1.0 + strength * 4.0) as f32;
                    let attack = (1.0 - (-1.0 / (0.005 * sr_f)).exp()) as f32;
                    let release = (1.0 - (-1.0 / (0.050 * sr_f)).exp()) as f32;
                    let mut env = 0.0f32;
                    for i in 0..frames {
                        let peak = buf[i * 2].abs().max(buf[i * 2 + 1].abs());
                        env = if peak > env {
                            env + attack * (peak - env)
                        } else {
                            env + release * (peak - env)
                        };
                        let g = if env < threshold && env > 0.0 {
                            (env / threshold).powf(1.0 - 1.0 / ratio)
                        } else if env == 0.0 {
                            0.0
                        } else {
                            1.0
                        };
                        buf[i * 2] *= g;
                        buf[i * 2 + 1] *= g;
                    }
                }
            }
            "pitchSpeed" | "pitch" => {
                let speed = audio_layer_param_f64(p, &["speed", "tempo", "rate"], 1.0).clamp(0.25, 4.0);
                let semis = audio_layer_param_f64(
                    p,
                    &["pitchSemitones", "pitch_semitones", "pitch", "semitones"],
                    0.0,
                )
                .clamp(-12.0, 12.0);
                let preserve = audio_layer_param_bool(p, &["preservePitch", "preserve_pitch"], true);
                let p_semi = 2.0f64.powf(semis / 12.0);
                let (rate, tempo) = if preserve {
                    (p_semi, speed / p_semi)
                } else {
                    (speed * p_semi, 1.0 / p_semi)
                };
                let mut next = if (rate - 1.0).abs() > 1e-6 {
                    resample_linear(&buf, rate)
                } else {
                    buf.clone()
                };
                if (tempo - 1.0).abs() > 1e-6 {
                    next = time_stretch_ola(&next, tempo, sr);
                }
                buf = next;
            }
            "highpass" => {
                let f = audio_layer_param_f64(p, &["frequency", "freq", "hz"], 80.0).clamp(1.0, sr_f * 0.49);
                let rc = 1.0 / (2.0 * std::f64::consts::PI * f);
                let dt = 1.0 / sr_f;
                let a = (rc / (rc + dt)) as f32;
                let mut prev_x = [0.0f32; 2];
                let mut prev_y = [0.0f32; 2];
                for i in 0..frames {
                    for c in 0..2 {
                        let x = buf[i * 2 + c];
                        let y = a * (prev_y[c] + x - prev_x[c]);
                        prev_x[c] = x;
                        prev_y[c] = y;
                        buf[i * 2 + c] = y;
                    }
                }
            }
            "lowpass" => {
                let f = audio_layer_param_f64(p, &["frequency", "freq", "hz"], 12000.0).clamp(1.0, sr_f * 0.49);
                let rc = 1.0 / (2.0 * std::f64::consts::PI * f);
                let dt = 1.0 / sr_f;
                let alpha = (dt / (rc + dt)) as f32;
                let mut y = [0.0f32; 2];
                for i in 0..frames {
                    for c in 0..2 {
                        let x = buf[i * 2 + c];
                        y[c] += alpha * (x - y[c]);
                        buf[i * 2 + c] = y[c];
                    }
                }
            }
            "compressor" => {
                let threshold_db = audio_layer_param_f64(p, &["thresholdDb", "threshold_db", "threshold"], -18.0);
                let ratio = audio_layer_param_f64(p, &["ratio"], 4.0).clamp(1.0, 20.0);
                let attack_ms = audio_layer_param_f64(p, &["attackMs", "attack_ms", "attack"], 20.0).max(0.01);
                let release_ms = audio_layer_param_f64(p, &["releaseMs", "release_ms", "release"], 250.0).max(0.01);
                let attack = (1.0 - (-1.0 / (attack_ms * 0.001 * sr_f)).exp()) as f32;
                let release = (1.0 - (-1.0 / (release_ms * 0.001 * sr_f)).exp()) as f32;
                let threshold_lin = 10.0f64.powf(threshold_db / 20.0) as f32;
                let mut env = 0.0f32;
                for i in 0..frames {
                    let peak = buf[i * 2].abs().max(buf[i * 2 + 1].abs());
                    env = if peak > env { env + attack * (peak - env) } else { env + release * (peak - env) };
                    let gain = if env > threshold_lin && env > 0.0 {
                        let over_db = 20.0 * (env / threshold_lin).log10();
                        let reduce_db = over_db * (1.0 - 1.0 / ratio as f32);
                        10.0f32.powf(-reduce_db / 20.0)
                    } else {
                        1.0
                    };
                    buf[i * 2] *= gain;
                    buf[i * 2 + 1] *= gain;
                }
            }
            "limiter" => {
                let limit_db = audio_layer_param_f64(p, &["limitDb", "limit_db", "limit"], -1.0);
                let limit = 10.0f64.powf(limit_db / 20.0) as f32;
                for s in buf.iter_mut() {
                    *s = s.clamp(-limit, limit);
                }
            }
            "noiseGate" | "gate" => {
                let threshold_db = audio_layer_param_f64(p, &["thresholdDb", "threshold_db", "threshold"], -40.0);
                let threshold = 10.0f64.powf(threshold_db / 20.0) as f32;
                let ratio = audio_layer_param_f64(p, &["ratio"], 2.0).clamp(1.0, 20.0) as f32;
                for i in 0..frames {
                    let peak = buf[i * 2].abs().max(buf[i * 2 + 1].abs());
                    if peak < threshold && peak > 0.0 {
                        let g = (peak / threshold).powf(1.0 - 1.0 / ratio);
                        buf[i * 2] *= g;
                        buf[i * 2 + 1] *= g;
                    } else if peak == 0.0 {
                        buf[i * 2] = 0.0;
                        buf[i * 2 + 1] = 0.0;
                    }
                }
            }
            "echo" | "reverb" => {
                let delay_ms = audio_layer_param_f64(p, &["delayMs", "delay_ms", "delay"], 120.0).clamp(1.0, 900.0);
                let decay = audio_layer_param_f64(p, &["decay"], 0.4).clamp(0.0, 0.95) as f32;
                let delay_frames = ((delay_ms * 0.001 * sr_f).round() as usize).max(1);
                let mut out = buf.clone();
                for i in delay_frames..frames {
                    for c in 0..2 {
                        out[i * 2 + c] += decay * out[(i - delay_frames) * 2 + c];
                    }
                }
                buf = out;
            }
            "pan" => {
                let pan = audio_layer_param_f64(p, &["pan"], 0.0).clamp(-1.0, 1.0) as f32;
                let l = ((1.0 - pan) * 0.5).max(0.0).sqrt();
                let r = ((1.0 + pan) * 0.5).max(0.0).sqrt();
                for i in 0..frames {
                    let mono = (buf[i * 2] + buf[i * 2 + 1]) * 0.5;
                    buf[i * 2] = mono * l;
                    buf[i * 2 + 1] = mono * r;
                }
            }
            _ => {}
        }
    }
    let cur_frames = buf.len() / 2;
    if cur_frames != target_frames {
        let mut out = vec![0.0f32; target_frames * 2];
        let copy = cur_frames.min(target_frames);
        out[..copy * 2].copy_from_slice(&buf[..copy * 2]);
        buf = out;
    }
    buf
}

pub fn resolve_preview_audio_pcm(
    project: &Project,
    media_root: Option<&Path>,
    cache_dir: &Path,
) -> Option<(u32, Arc<Vec<f32>>)> {
    let preview_audio_clips = preview_audio_clip_refs(project);
    if !project_has_preview_guide(project)
        && !project_has_audio_effects(project)
        && preview_audio_clips.len() <= 1
        && let Some(master) = resolve_master_audio_wav(project, media_root)
        && let Ok((sr, pcm)) = crate::decoder::load_wav_pcm_f32_stereo(&master)
    {
        return Some((sr, Arc::new(pcm)));
    }
    let (sr, mix_stereo) = build_preview_audio_mix_stereo_f32(project, media_root, cache_dir)?;
    Some((sr, Arc::new(mix_stereo)))
}

/// True when a clip contributes audible audio to preview playback. Combined
/// tracks accept both media kinds; embedded video audio is preview-audible
/// even when the sequence output policy auto-muted it for export.
fn clip_produces_preview_audio(
    project: &Project,
    track: &montacut_ir::model::Track,
    clip: &montacut_ir::model::Clip,
    asset: &montacut_ir::model::MediaAsset,
) -> bool {
    if !clip.enabled
        || !track.is_output_active(project.timeline.any_solo())
        || track.kind == TrackKind::Subtitle
    {
        return false;
    }
    if !(track.kind.is_guide_audio() || track.export_enabled) {
        return false;
    }
    let is_guide = track.kind.is_guide_audio() || asset.role.is_guide_audio();
    match asset.media_kind {
        MediaKind::Audio => {
            if clip.audio_link.muted && !is_guide && track.kind != TrackKind::AudioMaster {
                return false;
            }
            true
        }
        MediaKind::Video => {
            if !asset.embedded_audio_present {
                return false;
            }
            // Detached audio clips live on audio tracks and play the source's
            // embedded audio when unmuted, independent of the MV export policy.
            if is_audio_kind(track.kind) {
                return !clip.audio_link.muted;
            }
            // A detached video clip keeps its link and must stay silent in
            // preview even when the MV policy normally makes embedded audio
            // preview-audible.
            if clip.audio_link.linked_audio_clip_id.is_some() && clip.audio_link.muted {
                return false;
            }
            !clip.audio_link.muted
                || !project.timeline.sequence.output_policy.embedded_audio_allowed
        }
        _ => false,
    }
}

fn sample_position(t: &RationalTime, sr: u32) -> Option<i64> {
    if let Ok(v) = t.samples_exact(sr) {
        return Some(v);
    }
    let ratio = t.samples(sr).ok()?;
    let q = ratio.n.div_euclid(ratio.d);
    let r = ratio.n.rem_euclid(ratio.d);
    let rounded = if r.saturating_mul(2) >= ratio.d { q + 1 } else { q };
    i64::try_from(rounded).ok()
}

struct PreviewPcmCacheEntry {
    sr: u32,
    channels: u16,
    file_len: u64,
    modified: Option<std::time::SystemTime>,
    pcm: Arc<Vec<u8>>,
}

struct PreviewPcmCache {
    entries: std::collections::HashMap<(PathBuf, u32), PreviewPcmCacheEntry>,
    order: std::collections::VecDeque<(PathBuf, u32)>,
    bytes: usize,
}

const PREVIEW_PCM_CACHE_MAX_BYTES: usize = 192 * 1024 * 1024;

fn preview_pcm_cache() -> &'static Mutex<PreviewPcmCache> {
    static CACHE: OnceLock<Mutex<PreviewPcmCache>> = OnceLock::new();
    CACHE.get_or_init(|| {
        Mutex::new(PreviewPcmCache {
            entries: std::collections::HashMap::new(),
            order: std::collections::VecDeque::new(),
            bytes: 0,
        })
    })
}

fn cached_preview_pcm(path: &Path, sr: u32) -> Result<(u32, u16, Arc<Vec<u8>>), MediaError> {
    let meta = std::fs::metadata(path)?;
    let key = (path.to_path_buf(), sr);
    if let Ok(mut cache) = preview_pcm_cache().lock()
        && let Some(entry) = cache.entries.get(&key)
        && entry.file_len == meta.len()
        && entry.modified == meta.modified().ok()
    {
        let out = (entry.sr, entry.channels, Arc::clone(&entry.pcm));
        if let Some(pos) = cache.order.iter().position(|k| k == &key) {
            cache.order.remove(pos);
        }
        cache.order.push_back(key);
        return Ok(out);
    }
    let (wav_sr, channels, pcm) = extract_wav_pcm_bytes(path)?;
    let pcm = Arc::new(pcm);
    if let Ok(mut cache) = preview_pcm_cache().lock() {
        if let Some(old) = cache.entries.remove(&key) {
            cache.bytes = cache.bytes.saturating_sub(old.pcm.len());
        }
        while cache.bytes.saturating_add(pcm.len()) > PREVIEW_PCM_CACHE_MAX_BYTES
            && !cache.order.is_empty()
        {
            if let Some(old_key) = cache.order.pop_front()
                && let Some(old) = cache.entries.remove(&old_key)
            {
                cache.bytes = cache.bytes.saturating_sub(old.pcm.len());
            }
        }
        cache.bytes = cache.bytes.saturating_add(pcm.len());
        cache.order.push_back(key.clone());
        cache.entries.insert(
            key,
            PreviewPcmCacheEntry {
                sr: wav_sr,
                channels,
                file_len: meta.len(),
                modified: meta.modified().ok(),
                pcm: Arc::clone(&pcm),
            },
        );
    }
    Ok((wav_sr, channels, pcm))
}

/// Extracts PCM as 16-bit WAV bytes at the preview sample rate. WAV sources
/// use the fast pure-Rust path when possible; video embedded audio and other
/// formats (32-bit float WAV, mp3, m4a, mp4...) are decoded once via ffmpeg
/// into a deterministic cache file. Decoded PCM is also kept in a bounded
/// in-memory LRU so repeated edits do not re-read hundreds of MB from disk.
fn preview_audio_pcm_bytes(
    asset: &montacut_ir::model::MediaAsset,
    src_path: &Path,
    cache_dir: &Path,
    sr: u32,
) -> Result<(u32, u16, Arc<Vec<u8>>), MediaError> {
    if src_path
        .extension()
        .and_then(|s| s.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("wav"))
    {
        let (wav_sr, channels, pcm) = cached_preview_pcm(src_path, sr)?;
        if wav_sr == sr && matches!(channels, 1 | 2) {
            return Ok((wav_sr, channels, pcm));
        }
    }

    let out_dir = cache_dir.join("preview_audio");
    std::fs::create_dir_all(&out_dir)?;
    let sha = montacut_ir::normalize_content_hash(&asset.content_sha256);
    let ver = &sha[..sha.len().min(12)];
    let out_wav = out_dir.join(format!("{}_{}_{}.wav", asset.asset_id, ver, sr));
    if !out_wav.is_file() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let tmp_wav = out_dir.join(format!(
            "{}_{}_{}.{}.{}.tmp.wav",
            asset.asset_id,
            ver,
            sr,
            std::process::id(),
            nonce
        ));
        let ffmpeg_bin = resolve_tool_bin("ffmpeg");
        let status = Command::new(ffmpeg_bin)
            .arg("-v")
            .arg("error")
            .arg("-y")
            .arg("-i")
            .arg(src_path)
            .arg("-vn")
            .arg("-ac")
            .arg("2")
            .arg("-ar")
            .arg(sr.to_string())
            .arg("-c:a")
            .arg("pcm_s16le")
            .arg(&tmp_wav)
            .status();
        if !status.is_ok_and(|s| s.success()) {
            let _ = std::fs::remove_file(&tmp_wav);
            return Err(MediaError::VerifyMismatch(format!(
                "preview audio decode failed: {}",
                src_path.display()
            )));
        }
        if out_wav.is_file() {
            let _ = std::fs::remove_file(&tmp_wav);
        } else {
            std::fs::rename(&tmp_wav, &out_wav)?;
        }
    }
    cached_preview_pcm(&out_wav, sr)
}

fn canonicalize_or_lexical(path: &Path) -> PathBuf {
    if let Ok(c) = std::fs::canonicalize(path) {
        return c;
    }
    let mut suffix = Vec::new();
    let mut cur = path;
    while let Some(name) = cur.file_name() {
        suffix.push(name.to_os_string());
        let Some(parent) = cur.parent() else {
            break;
        };
        let lookup_parent = if parent.as_os_str().is_empty() {
            Path::new(".")
        } else {
            parent
        };
        if let Ok(c_parent) = std::fs::canonicalize(lookup_parent) {
            let mut out = c_parent;
            for part in suffix.into_iter().rev() {
                if part.as_os_str() != std::ffi::OsStr::new(".") {
                    out.push(part);
                }
            }
            return out;
        }
        if parent.as_os_str().is_empty() {
            break;
        }
        cur = parent;
    }
    path.to_path_buf()
}

fn has_parent_dir_traversal(path: &Path) -> bool {
    path.components().any(|c| matches!(c, Component::ParentDir))
}

fn starts_with_normalized(path: &Path, root: &Path) -> bool {
    let p_norm = canonicalize_or_lexical(path);
    let r_norm = canonicalize_or_lexical(root);
    p_norm.starts_with(&r_norm)
}

/// Resolves and validates `out_dir` so renders can only write under `allowed_roots` (e.g. `cache_dir` / `default_out_dir`)
/// and can never traverse with `..` or write inside `media_root`.
pub fn resolve_safe_out_dir(
    requested: Option<&str>,
    default_out_dir: &Path,
    allowed_roots: &[PathBuf],
    media_root: Option<&Path>,
) -> Result<PathBuf, String> {
    let candidate = match requested.map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw) => {
            let p = PathBuf::from(raw);
            if has_parent_dir_traversal(&p) {
                return Err(format!("invalid out_dir with parent traversal '..': {raw}"));
            }
            if p.is_absolute() {
                p
            } else {
                default_out_dir.join(p)
            }
        }
        None => default_out_dir.to_path_buf(),
    };

    if has_parent_dir_traversal(&candidate) {
        return Err("resolved out_dir contains parent traversal '..'".to_string());
    }

    if let Some(mroot) = media_root
        && starts_with_normalized(&candidate, mroot)
        && !starts_with_normalized(&candidate, default_out_dir)
        && !allowed_roots
            .iter()
            .any(|r| starts_with_normalized(&candidate, r))
    {
        return Err(format!(
            "out_dir '{}' may not target media_root '{}'",
            candidate.display(),
            mroot.display()
        ));
    }
    if let Some(mroot) = media_root
        && starts_with_normalized(&candidate, mroot)
        && !starts_with_normalized(&candidate, default_out_dir)
        && canonicalize_or_lexical(mroot) != canonicalize_or_lexical(default_out_dir)
        && !allowed_roots.iter().any(|r| {
            let rn = canonicalize_or_lexical(r);
            let mn = canonicalize_or_lexical(mroot);
            rn == mn || (rn != mn && rn.starts_with(&mn))
        })
    {
        // Disallow writing inside media_root when media_root shares an ancestor
        // cache root, but keep the default render workspace usable even when it
        // lives below media_root (for example a project folder cache).
        return Err(format!(
            "out_dir '{}' cannot overlap media_root '{}'",
            candidate.display(),
            mroot.display()
        ));
    }

    let in_allowed = starts_with_normalized(&candidate, default_out_dir)
        || allowed_roots
            .iter()
            .any(|root| starts_with_normalized(&candidate, root));
    if !in_allowed {
        return Err(format!(
            "out_dir '{}' must live inside cache/render workspace ({})",
            candidate.display(),
            default_out_dir.display()
        ));
    }

    Ok(candidate)
}

pub fn check_project_pre_render_diagnostics(
    project: &Project,
    media_root: &Path,
) -> Vec<PreRenderDiagnosticDto> {
    let recipe = match build_render_recipe(project) {
        Ok(r) => r,
        Err(e) => {
            return vec![PreRenderDiagnosticDto {
                code: "RECIPE_BUILD_ERROR".into(),
                message: e.to_string(),
                severity: "block".into(),
                clip_id: None,
                asset_id: None,
            }];
        }
    };
    match check_pre_render_gate(project, &recipe, media_root) {
        Ok(()) => Vec::new(),
        Err(MediaError::PreRenderBlocked(errs)) => errs
            .into_iter()
            .map(|e| {
                let code = e.diagnostic.primary_code.as_str().to_string();
                let message = if !e.detail.suggested_resolutions.is_empty() {
                    format!("{code}: {}", e.detail.suggested_resolutions.join("; "))
                } else {
                    format!(
                        "{code}{}",
                        e.detail
                            .asset_id
                            .as_deref()
                            .map(|a| format!(" (asset={a})"))
                            .unwrap_or_default()
                    )
                };
                PreRenderDiagnosticDto {
                    code,
                    message,
                    severity: "block".into(),
                    clip_id: e.detail.anchor_id.clone(),
                    asset_id: e.detail.asset_id.clone(),
                }
            })
            .collect(),
        Err(e) => vec![PreRenderDiagnosticDto {
            code: "PRE_RENDER_GATE_ERROR".into(),
            message: e.to_string(),
            severity: "block".into(),
            clip_id: None,
            asset_id: None,
        }],
    }
}

/// Collects sorted internal cut boundaries `(0 < c < total_frames)` on exported video tracks.
pub fn collect_exported_cut_boundaries(project: &Project) -> Vec<i64> {
    let any_solo = project.timeline.any_solo();
    let exported_video_tracks: BTreeSet<&str> = project
        .timeline
        .tracks
        .iter()
        .filter(|t| {
            matches!(
                t.kind,
                TrackKind::VideoPrimary | TrackKind::VideoOverlay
            ) && t.export_enabled
                && t.is_output_active(any_solo)
        })
        .map(|t| t.track_id.as_str())
        .collect();

    let total_frames = project.timeline.sequence.target_duration.num.max(0);
    let mut boundaries = BTreeSet::new();
    for clip in &project.timeline.clips {
        if !exported_video_tracks.contains(clip.track_id.as_str()) {
            continue;
        }
        let s = clip.tl_range.start.num;
        let e = clip.tl_range.end.num;
        if s > 0 && s < total_frames {
            boundaries.insert(s);
        }
        if e > 0 && e < total_frames {
            boundaries.insert(e);
        }
    }
    boundaries.into_iter().collect()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum FfmpegFrameSyncMode {
    /// Current option (FFmpeg >= 5.1); `-vsync` was removed in FFmpeg 9.
    FpsMode,
    /// Legacy option for older FFmpeg builds that do not know `-fps_mode`.
    LegacyVsync,
}

impl FfmpegFrameSyncMode {
    fn args(self) -> [&'static str; 2] {
        match self {
            Self::FpsMode => ["-fps_mode", "passthrough"],
            Self::LegacyVsync => ["-vsync", "0"],
        }
    }
}

fn ffmpeg_frame_extract_args(
    mp4_path: &Path,
    vf: &str,
    sync_mode: FfmpegFrameSyncMode,
) -> Vec<String> {
    let [sync_flag, sync_value] = sync_mode.args();
    vec![
        "-v".into(),
        "error".into(),
        "-i".into(),
        mp4_path.to_string_lossy().into_owned(),
        "-vf".into(),
        vf.into(),
        sync_flag.into(),
        sync_value.into(),
        "-f".into(),
        "rawvideo".into(),
        "-pix_fmt".into(),
        "rgb24".into(),
        "-".into(),
    ]
}

fn stderr_reports_unsupported_fps_mode(stderr: &str) -> bool {
    let lower = stderr.to_ascii_lowercase();
    if !lower.contains("fps_mode") {
        return false;
    }
    lower.contains("unrecognized option")
        || lower.contains("unknown option")
        || lower.contains("option not found")
        || (lower.contains("not found") && lower.contains("option"))
        || lower.contains("failed to set value")
}

fn run_ffmpeg_frame_extract(
    ffmpeg_bin: &Path,
    mp4_path: &Path,
    vf: &str,
) -> Result<Vec<u8>, String> {
    let run = |mode: FfmpegFrameSyncMode| -> Result<std::process::Output, String> {
        let args = ffmpeg_frame_extract_args(mp4_path, vf, mode);
        Command::new(ffmpeg_bin)
            .args(&args)
            .output()
            .map_err(|e| format!("spawn ffmpeg frame extract: {e}"))
    };

    let mut out = run(FfmpegFrameSyncMode::FpsMode)?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).into_owned();
        if stderr_reports_unsupported_fps_mode(&stderr) {
            out = run(FfmpegFrameSyncMode::LegacyVsync)?;
        }
    }
    if !out.status.success() {
        return Err(format!(
            "ffmpeg frame extract failed: {}",
            String::from_utf8_lossy(&out.stderr)
        ));
    }
    Ok(out.stdout)
}

fn decode_selected_mp4_frames_rgb24(
    mp4_path: &Path,
    width: u32,
    height: u32,
    frames_sorted: &[i64],
) -> Result<Vec<(i64, Vec<u8>)>, String> {
    if frames_sorted.is_empty() {
        return Ok(Vec::new());
    }
    let expr = frames_sorted
        .iter()
        .map(|f| format!("eq(n\\,{f})"))
        .collect::<Vec<_>>()
        .join("+");
    let vf = format!("select='{expr}',scale={width}:{height}:flags=bilinear");
    let ffmpeg_bin = resolve_tool_bin("ffmpeg");
    let stdout = run_ffmpeg_frame_extract(&ffmpeg_bin, mp4_path, &vf)?;
    let frame_bytes = (width as usize) * (height as usize) * 3;
    let expected = frame_bytes * frames_sorted.len();
    if stdout.len() != expected {
        return Err(format!(
            "unexpected extracted rgb24 size: got {} bytes, expected {} ({} frames @ {}x{})",
            stdout.len(),
            expected,
            frames_sorted.len(),
            width,
            height
        ));
    }
    let mut res = Vec::with_capacity(frames_sorted.len());
    for (idx, f) in frames_sorted.iter().enumerate() {
        let start = idx * frame_bytes;
        res.push((*f, stdout[start..start + frame_bytes].to_vec()));
    }
    Ok(res)
}

fn mean_abs_rgb_rgba_vs_rgb(rgba: &[u8], rgb: &[u8]) -> f64 {
    let px = (rgb.len() / 3).min(rgba.len() / 4);
    if px == 0 {
        return 0.0;
    }
    let mut sum: u64 = 0;
    for i in 0..px {
        let r0 = rgba[i * 4] as i32;
        let g0 = rgba[i * 4 + 1] as i32;
        let b0 = rgba[i * 4 + 2] as i32;
        let r1 = rgb[i * 3] as i32;
        let g1 = rgb[i * 3 + 1] as i32;
        let b1 = rgb[i * 3 + 2] as i32;
        sum += ((r0 - r1).abs() + (g0 - g1).abs() + (b0 - b1).abs()) as u64;
    }
    (sum as f64) / ((px as f64) * 3.0)
}

fn timeline_frame_to_output_frame(
    frame: i64,
    seq_fps: Fps,
    output_fps: Fps,
) -> Result<i64, String> {
    RationalTime::new(frame, seq_fps.num, seq_fps.den)
        .frame_index_rounded(output_fps.num, output_fps.den)
        .map_err(|e| {
            format!(
                "map timeline frame {frame} (fps {}/{}) to output fps {}/{}: {e}",
                seq_fps.num, seq_fps.den, output_fps.num, output_fps.den
            )
        })
}

/// Verifies preview compositor output (overlays disabled) vs final MP4 output at `[c-1, c]` for all cut boundaries `c`.
pub fn compare_preview_vs_output_cuts(
    project: &Project,
    compositor: &CompositorContext,
    mp4_path: &Path,
    output_fps: Fps,
) -> Result<PreviewVsOutputReport, String> {
    let boundaries = collect_exported_cut_boundaries(project);
    if boundaries.is_empty() {
        return Ok(PreviewVsOutputReport {
            checked_boundaries: 0,
            max_offset_frames: 0,
            all_zero_frame_aligned: true,
            boundaries: Vec::new(),
        });
    }

    let seq_w = project.timeline.sequence.width;
    let seq_h = project.timeline.sequence.height;
    let flags = PreviewRenderFlags {
        sequential: false,
        cache_override: Some(false),
        show_safe_area: false,
        show_timecode: false,
        show_subtitles: project.timeline.sequence.kind == SequenceKind::Shorts,
        active_branch_badge: None,
        effects_bypass: false,
        include_title_plate: true,
    };

    let seq_fps = project.timeline.sequence.fps;
    let mut needed_preview = BTreeSet::new();
    let mut needed_output = BTreeSet::new();
    let mut boundary_map = Vec::with_capacity(boundaries.len());
    for &b in &boundaries {
        let prev_f = (b - 1).max(0);
        let prev_out = timeline_frame_to_output_frame(prev_f, seq_fps, output_fps)?;
        let next_out = timeline_frame_to_output_frame(b, seq_fps, output_fps)?;
        needed_preview.insert(prev_f);
        needed_preview.insert(b);
        needed_output.insert(prev_out);
        needed_output.insert(next_out);
        boundary_map.push((b, prev_f, prev_out, next_out));
    }
    let needed_output_vec: Vec<i64> = needed_output.into_iter().collect();
    let decoded =
        decode_selected_mp4_frames_rgb24(mp4_path, seq_w, seq_h, &needed_output_vec)?;
    let decoded_map: std::collections::BTreeMap<i64, Vec<u8>> = decoded.into_iter().collect();

    let mut preview_map: std::collections::BTreeMap<i64, Vec<u8>> = std::collections::BTreeMap::new();
    for f in &needed_preview {
        let (img, _, _) = compositor.render_timeline_frame(project, *f, flags)?;
        preview_map.insert(*f, img.data);
    }

    let mut items = Vec::with_capacity(boundaries.len());
    let mut max_offset = 0i64;
    let mut all_ok = true;

    for (b, prev_f, prev_out, next_out) in boundary_map {
        let p_prev = preview_map
            .get(&prev_f)
            .ok_or_else(|| format!("missing preview frame {prev_f}"))?;
        let p_next = preview_map
            .get(&b)
            .ok_or_else(|| format!("missing preview frame {b}"))?;
        let o_prev = decoded_map
            .get(&prev_out)
            .ok_or_else(|| format!("missing output frame {prev_out}"))?;
        let o_next = decoded_map
            .get(&next_out)
            .ok_or_else(|| format!("missing output frame {next_out}"))?;

        let prev_diff = mean_abs_rgb_rgba_vs_rgb(p_prev, o_prev);
        let next_diff = mean_abs_rgb_rgba_vs_rgb(p_next, o_next);
        let cross_p2n = mean_abs_rgb_rgba_vs_rgb(p_prev, o_next);
        let cross_n2p = mean_abs_rgb_rgba_vs_rgb(p_next, o_prev);

        // At 0f alignment, frame b must match frame b much better than frame b-1 (and b-1 better than b)
        // whenever a cut boundary transitions distinct video content.
        // If the transition is visually identical (e.g. a split on the same asset),
        // prev/next cross-diffs coincide with the same-frame diffs even when codec
        // colour conversion pushes the absolute same-frame diff above 12.
        let identical_frames = (cross_p2n - next_diff).abs() < 0.5 && (cross_n2p - prev_diff).abs() < 0.5;
        let identical_transition = identical_frames
            || ((cross_p2n - next_diff).abs() < 0.25 && prev_diff < 12.0 && next_diff < 12.0);
        let offset = if identical_transition || (prev_diff <= cross_p2n && next_diff <= cross_n2p) {
            0
        } else {
            all_ok = false;
            max_offset = max_offset.max(1);
            1
        };

        items.push(CutSyncComparison {
            boundary_frame: b,
            prev_mean_abs_rgb_diff: (prev_diff * 100.0).round() / 100.0,
            next_mean_abs_rgb_diff: (next_diff * 100.0).round() / 100.0,
            cross_prev_to_next_diff: (cross_p2n * 100.0).round() / 100.0,
            cross_next_to_prev_diff: (cross_n2p * 100.0).round() / 100.0,
            detected_offset_frames: offset,
            aligned_0f: offset == 0,
        });
    }

    Ok(PreviewVsOutputReport {
        checked_boundaries: items.len(),
        max_offset_frames: max_offset,
        all_zero_frame_aligned: all_ok,
        boundaries: items,
    })
}


fn project_layer_to_input(layer: &montacut_ir::model::EffectLayer) -> EffectLayerInput {
    EffectLayerInput {
        id: layer.id.clone(),
        kind: match layer.kind {
            montacut_ir::model::EffectKind::Video => "video".into(),
            montacut_ir::model::EffectKind::Audio => "audio".into(),
        },
        effect_type: layer.effect_type.clone(),
        enabled: layer.enabled,
        bypass: layer.bypass,
        params: layer.params.clone(),
    }
}

fn default_recipe_for_clip(clip_id: &str, stack: Vec<EffectLayerInput>) -> EffectRecipeInput {
    EffectRecipeInput {
        clip_id: clip_id.to_string(),
        color: ColorGradeInput::default(),
        preset: String::new(),
        preset_strength: 0.0,
        style: String::new(),
        style_strength: 0.0,
        chroma: ChromaInput::default(),
        sticker: StickerInput::default(),
        text_overlay: TextOverlayInput::default(),
        effect_stack: stack,
        clip_frames: None,
        fps_num: None,
        fps_den: None,
        clip_start_frame: None,
        clip_end_frame: None,
    }
}

/// Merges persisted project clip effect stacks into request recipes. Project
/// stacks are authoritative and appended after any legacy recipe layers so
/// preview, saved project, and MP4 render all consume the same ordered stack.
fn recipes_with_project_effects(
    project: &Project,
    req_recipes: Option<&Vec<EffectRecipeInput>>,
) -> Vec<EffectRecipeInput> {
    let mut recipes: Vec<EffectRecipeInput> = req_recipes.cloned().unwrap_or_default();
    for clip in &project.timeline.clips {
        if clip.effects.is_empty() {
            continue;
        }
        let stack: Vec<EffectLayerInput> = clip.effects.iter().map(project_layer_to_input).collect();
        if let Some(existing) = recipes.iter_mut().find(|r| r.clip_id == clip.clip_id) {
            let mut seen: BTreeSet<String> = existing
                .effect_stack
                .iter()
                .map(|l| l.id.clone())
                .collect();
            for layer in stack {
                if layer.id.is_empty() || seen.insert(layer.id.clone()) {
                    existing.effect_stack.push(layer);
                }
            }
        } else {
            recipes.push(default_recipe_for_clip(&clip.clip_id, stack));
        }
    }
    // Attach project clip frame/fps context so video fade-out placement and
    // frame rounding use the exact same project timeline grid as preview.
    let seq = &project.timeline.sequence;
    for recipe in &mut recipes {
        let Some(clip) = project
            .timeline
            .clips
            .iter()
            .find(|c| c.clip_id == recipe.clip_id)
        else {
            continue;
        };
        if let (Ok(start), Ok(end)) = (
            clip.tl_range.start.frame_index_rounded(seq.fps.num, seq.fps.den),
            clip.tl_range.end.frame_index_rounded(seq.fps.num, seq.fps.den),
        ) {
            recipe.clip_frames = Some((end - start).max(0));
            recipe.clip_start_frame = Some(start);
            recipe.clip_end_frame = Some(end);
        }
        recipe.fps_num = Some(seq.fps.num);
        recipe.fps_den = Some(seq.fps.den);
    }
    recipes
}

fn shift_title_plate_for_range(
    mut plate: montacut_media::title_plate::TitlePlatePlate,
    range_start_offset: i64,
) -> montacut_media::title_plate::TitlePlatePlate {
    // Keep the shifted start frame signed: a range that starts mid-animation
    // needs a negative start so the evaluator's local progress is elapsed frames.
    plate.animation.start_frame = plate.animation.start_frame.saturating_sub(range_start_offset);
    plate
}

pub fn execute_local_render(
    project: &Project,
    media_root: &Path,
    compositor: &CompositorContext,
    default_out_dir: &Path,
    allowed_roots: &[PathBuf],
    req: &LocalRenderRequest,
) -> (u16, LocalRenderResponse) {
    let t0 = Instant::now();
    let trimmed_project;
    let range_start_offset = if req.range_start_frame.is_some() && req.range_end_frame.is_some() {
        req.range_start_frame.unwrap_or(0).max(0)
    } else {
        0
    };
    let project = match (req.range_start_frame, req.range_end_frame) {
        (Some(s), Some(e)) => match crate::range_host::trim_project_to_range(project, s, e) {
            Ok(p) => {
                trimmed_project = p;
                &trimmed_project
            }
            Err(err) => {
                return (
                    400,
                    LocalRenderResponse {
                        ok: false,
                        blocked: false,
                        compare_mode: req.compare_mode.clone().unwrap_or_else(|| "sw-bitexact".into()),
                        preset: req.preset.clone().unwrap_or_else(|| "medium".into()),
                        out_dir: default_out_dir.to_string_lossy().into_owned(),
                        run_a_mp4: String::new(),
                        run_a_wav: String::new(),
                        run_b_mp4: None,
                        run_b_wav: None,
                        recipe_path: String::new(),
                        recipe_hash: String::new(),
                        mp4_sha256: String::new(),
                        wav_sha256: String::new(),
                        mp4_bytes_equal: None,
                        wav_bytes_equal: None,
                        decoded_video_framemd5_equal: None,
                        decoded_audio_pcm_equal: None,
                        master_pcm_max_abs_diff: None,
                        nb_frames: None,
                        wav_sample_count: None,
                        replay_matches_run_a: None,
                        preview_vs_output: None,
                        verify_report: None,
                        diagnostics: Vec::new(),
                        elapsed_ms: 0,
                        error: Some(format!("range export: {err}")),
                    },
                );
            }
        },
        _ => project,
    };
    let mode = req
        .compare_mode
        .as_deref()
        .map(CompareMode::parse)
        .transpose();
    let preset = req
        .preset
        .as_deref()
        .map(EncodePreset::parse)
        .transpose();

    let (mode, preset) = match (mode, preset) {
        (Ok(m), Ok(p)) => (
            m.unwrap_or(CompareMode::SwBitExact),
            p.unwrap_or(EncodePreset::Medium),
        ),
        (Err(e), _) | (_, Err(e)) => {
            return (
                400,
                LocalRenderResponse {
                    ok: false,
                    blocked: false,
                    compare_mode: req.compare_mode.clone().unwrap_or_else(|| "sw-bitexact".into()),
                    preset: req.preset.clone().unwrap_or_else(|| "medium".into()),
                    out_dir: default_out_dir.to_string_lossy().into_owned(),
                    run_a_mp4: String::new(),
                    run_a_wav: String::new(),
                    run_b_mp4: None,
                    run_b_wav: None,
                    recipe_path: String::new(),
                    recipe_hash: String::new(),
                    mp4_sha256: String::new(),
                    wav_sha256: String::new(),
                    mp4_bytes_equal: None,
                    wav_bytes_equal: None,
                    decoded_video_framemd5_equal: None,
                    decoded_audio_pcm_equal: None,
                    master_pcm_max_abs_diff: None,
                    nb_frames: None,
                    wav_sample_count: None,
                    replay_matches_run_a: None,
                    preview_vs_output: None,
                    verify_report: None,
                    diagnostics: Vec::new(),
                    elapsed_ms: t0.elapsed().as_millis() as u64,
                    error: Some(e.to_string()),
                },
            );
        }
    };

    let out_dir = match resolve_safe_out_dir(
        req.out_dir.as_deref(),
        default_out_dir,
        allowed_roots,
        Some(media_root),
    ) {
        Ok(d) => d,
        Err(err) => {
            return (
                400,
                LocalRenderResponse {
                    ok: false,
                    blocked: false,
                    compare_mode: mode.as_str().into(),
                    preset: preset.as_str().into(),
                    out_dir: req.out_dir.clone().unwrap_or_default(),
                    run_a_mp4: String::new(),
                    run_a_wav: String::new(),
                    run_b_mp4: None,
                    run_b_wav: None,
                    recipe_path: String::new(),
                    recipe_hash: String::new(),
                    mp4_sha256: String::new(),
                    wav_sha256: String::new(),
                    mp4_bytes_equal: None,
                    wav_bytes_equal: None,
                    decoded_video_framemd5_equal: None,
                    decoded_audio_pcm_equal: None,
                    master_pcm_max_abs_diff: None,
                    nb_frames: None,
                    wav_sample_count: None,
                    replay_matches_run_a: None,
                    preview_vs_output: None,
                    verify_report: None,
                    diagnostics: Vec::new(),
                    elapsed_ms: t0.elapsed().as_millis() as u64,
                    error: Some(err),
                },
            );
        }
    };

    let gate_diags = check_project_pre_render_diagnostics(project, media_root);
    let has_block = gate_diags.iter().any(|d| d.severity != "warning");
    if has_block {
        return (
            409,
            LocalRenderResponse {
                ok: false,
                blocked: true,
                compare_mode: mode.as_str().into(),
                preset: preset.as_str().into(),
                out_dir: out_dir.to_string_lossy().into_owned(),
                run_a_mp4: String::new(),
                run_a_wav: String::new(),
                run_b_mp4: None,
                run_b_wav: None,
                recipe_path: String::new(),
                recipe_hash: String::new(),
                mp4_sha256: String::new(),
                wav_sha256: String::new(),
                mp4_bytes_equal: None,
                wav_bytes_equal: None,
                decoded_video_framemd5_equal: None,
                decoded_audio_pcm_equal: None,
                master_pcm_max_abs_diff: None,
                nb_frames: None,
                wav_sample_count: None,
                replay_matches_run_a: None,
                preview_vs_output: None,
                verify_report: None,
                diagnostics: gate_diags,
                elapsed_ms: t0.elapsed().as_millis() as u64,
                error: Some("pre-render gate blocked output".into()),
            },
        );
    }

    if let Err(e) = std::fs::create_dir_all(&out_dir) {
        return (
            500,
            LocalRenderResponse {
                ok: false,
                blocked: false,
                compare_mode: mode.as_str().into(),
                preset: preset.as_str().into(),
                out_dir: out_dir.to_string_lossy().into_owned(),
                run_a_mp4: String::new(),
                run_a_wav: String::new(),
                run_b_mp4: None,
                run_b_wav: None,
                recipe_path: String::new(),
                recipe_hash: String::new(),
                mp4_sha256: String::new(),
                wav_sha256: String::new(),
                mp4_bytes_equal: None,
                wav_bytes_equal: None,
                decoded_video_framemd5_equal: None,
                decoded_audio_pcm_equal: None,
                master_pcm_max_abs_diff: None,
                nb_frames: None,
                wav_sample_count: None,
                replay_matches_run_a: None,
                preview_vs_output: None,
                verify_report: None,
                diagnostics: gate_diags,
                elapsed_ms: t0.elapsed().as_millis() as u64,
                error: Some(format!("create_dir_all: {e}")),
            },
        );
    }

    let recipe = match build_render_recipe(project) {
        Ok(r) => r,
        Err(e) => {
            return (
                409,
                LocalRenderResponse {
                    ok: false,
                    blocked: true,
                    compare_mode: mode.as_str().into(),
                    preset: preset.as_str().into(),
                    out_dir: out_dir.to_string_lossy().into_owned(),
                    run_a_mp4: String::new(),
                    run_a_wav: String::new(),
                    run_b_mp4: None,
                    run_b_wav: None,
                    recipe_path: String::new(),
                    recipe_hash: String::new(),
                    mp4_sha256: String::new(),
                    wav_sha256: String::new(),
                    mp4_bytes_equal: None,
                    wav_bytes_equal: None,
                    decoded_video_framemd5_equal: None,
                    decoded_audio_pcm_equal: None,
                    master_pcm_max_abs_diff: None,
                    nb_frames: None,
                    wav_sample_count: None,
                    replay_matches_run_a: None,
                    preview_vs_output: None,
                    verify_report: None,
                    diagnostics: gate_diags,
                    elapsed_ms: t0.elapsed().as_millis() as u64,
                    error: Some(format!("build_render_recipe: {e}")),
                },
            );
        }
    };

    let mode_tag = mode.as_str().replace('-', "_");
    let recipe_path = out_dir.join(format!("{mode_tag}.recipe.json"));
    if let Ok(bytes) = serde_json::to_vec_pretty(&recipe) {
        let _ = std::fs::write(&recipe_path, bytes);
    }

    let out_ext = match req
        .export_settings
        .as_ref()
        .map(|s| s.format.trim().to_ascii_lowercase())
        .as_deref()
    {
        Some("mov") => "mov",
        Some("gif") => "gif",
        _ => "mp4",
    };
    // The primary output is the file the user keeps, so it carries a
    // user-facing name; compare/replay verification runs keep internal names.
    let run_a_mp4 = out_dir.join(format!("montacut-export.{out_ext}"));
    let run_a_wav = out_dir.join("montacut-export.wav");
    let opts = RenderOptions {
        compare_mode: mode,
        preset,
    };
    // Deterministic effect/export plan from UI/AI recipes plus persisted
    // non-destructive clip effect stacks.
    let merged_recipes = recipes_with_project_effects(project, req.effect_recipes.as_ref());
    let default_settings = ExportSettingsInput {
        format: "mp4".into(),
        aspect: None,
        width: project.timeline.sequence.width,
        height: project.timeline.sequence.height,
        fps: project.timeline.sequence.fps.num,
        fps_num: Some(project.timeline.sequence.fps.num),
        fps_den: Some(project.timeline.sequence.fps.den),
        bitrate_mbps: 8.0,
    };
    let effective_settings = req.export_settings.as_ref().unwrap_or(&default_settings);
    let active_title_plate = compositor
        .title_plate_layer
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .filter(|p| p.enabled);
    if let Some(plate) = active_title_plate.as_ref() {
        let report = montacut_media::title_plate::validate_title_plate(
            plate,
            effective_settings.width,
            effective_settings.height,
            None,
        );
        if !report.valid {
            let err_text = report
                .errors
                .iter()
                .map(|e| e.message.as_str())
                .collect::<Vec<_>>()
                .join(" · ");
            return (
                400,
                LocalRenderResponse {
                    ok: false,
                    blocked: false,
                    compare_mode: mode.as_str().into(),
                    preset: preset.as_str().into(),
                    out_dir: out_dir.to_string_lossy().into_owned(),
                    run_a_mp4: String::new(),
                    run_a_wav: String::new(),
                    run_b_mp4: None,
                    run_b_wav: None,
                    recipe_path: recipe_path.to_string_lossy().into_owned(),
                    recipe_hash: recipe.recipe_hash.clone(),
                    mp4_sha256: String::new(),
                    wav_sha256: String::new(),
                    mp4_bytes_equal: None,
                    wav_bytes_equal: None,
                    decoded_video_framemd5_equal: None,
                    decoded_audio_pcm_equal: None,
                    master_pcm_max_abs_diff: None,
                    nb_frames: None,
                    wav_sample_count: None,
                    replay_matches_run_a: None,
                    preview_vs_output: None,
                    verify_report: None,
                    diagnostics: gate_diags,
                    elapsed_ms: t0.elapsed().as_millis() as u64,
                    error: Some(format!(
                        "title plate validation failed for output canvas {}x{}: {err_text}",
                        effective_settings.width, effective_settings.height
                    )),
                },
            );
        }
    }
    let has_effects = req.export_settings.is_some()
        || !merged_recipes.is_empty()
        || project.timeline.overlap_mode
        || active_title_plate.is_some();
    let effect_plan = match has_effects {
        true => {
            match build_effect_render_plan(
                project.timeline.sequence.audio_sample_rate,
                effective_settings,
                &merged_recipes,
            ) {
                Ok(mut plan) => {
                    if project.timeline.overlap_mode {
                        plan.overlap_video_graph = true;
                    }
                    if let Some(plate) = active_title_plate.clone() {
                        // Range export trims the timeline to [start,end): shift the
                        // animation start so evaluator local progress and end frame match
                        // the original timeline position.
                        let plate = shift_title_plate_for_range(plate, range_start_offset);
                        plan = plan.with_title_plates(vec![plate]);
                    }
                    Some(plan)
                }
                Err(e) => {
                    return (
                        400,
                        LocalRenderResponse {
                            ok: false,
                            blocked: false,
                            compare_mode: mode.as_str().into(),
                            preset: preset.as_str().into(),
                            out_dir: out_dir.to_string_lossy().into_owned(),
                            run_a_mp4: String::new(),
                            run_a_wav: String::new(),
                            run_b_mp4: None,
                            run_b_wav: None,
                            recipe_path: recipe_path.to_string_lossy().into_owned(),
                            recipe_hash: String::new(),
                            mp4_sha256: String::new(),
                            wav_sha256: String::new(),
                            mp4_bytes_equal: None,
                            wav_bytes_equal: None,
                            decoded_video_framemd5_equal: None,
                            decoded_audio_pcm_equal: None,
                            master_pcm_max_abs_diff: None,
                            nb_frames: None,
                            wav_sample_count: None,
                            replay_matches_run_a: None,
                            preview_vs_output: None,
                            verify_report: None,
                            diagnostics: gate_diags,
                            elapsed_ms: t0.elapsed().as_millis() as u64,
                            error: Some(format!("export settings: {e}")),
                        },
                    );
                }
            }
        }
        false => None,
    };

    let art_a = match render_project_local_with_effects(
        project,
        media_root,
        &run_a_mp4,
        &run_a_wav,
        Some(&recipe_path),
        opts.clone(),
        effect_plan.as_ref(),
    ) {
        Ok(a) => a,
        Err(e) => {
            return (
                500,
                LocalRenderResponse {
                    ok: false,
                    blocked: false,
                    compare_mode: mode.as_str().into(),
                    preset: preset.as_str().into(),
                    out_dir: out_dir.to_string_lossy().into_owned(),
                    run_a_mp4: run_a_mp4.to_string_lossy().into_owned(),
                    run_a_wav: run_a_wav.to_string_lossy().into_owned(),
                    run_b_mp4: None,
                    run_b_wav: None,
                    recipe_path: recipe_path.to_string_lossy().into_owned(),
                    recipe_hash: String::new(),
                    mp4_sha256: String::new(),
                    wav_sha256: String::new(),
                    mp4_bytes_equal: None,
                    wav_bytes_equal: None,
                    decoded_video_framemd5_equal: None,
                    decoded_audio_pcm_equal: None,
                    master_pcm_max_abs_diff: None,
                    nb_frames: None,
                    wav_sample_count: None,
                    replay_matches_run_a: None,
                    preview_vs_output: None,
                    verify_report: None,
                    diagnostics: gate_diags,
                    elapsed_ms: t0.elapsed().as_millis() as u64,
                    error: Some(format!("render run A: {e}")),
                },
            );
        }
    };

    let mut run_b_mp4_path: Option<PathBuf> = None;
    let mut run_b_wav_path: Option<PathBuf> = None;
    let mut verify_report: Option<VerifyRenderReport> = None;
    let mut err_msg: Option<String> = None;

    if req.dual_verify.unwrap_or(true) && err_msg.is_none() && !montacut_media::render_cancel_requested() {
        let rb_mp4 = out_dir.join(format!("{mode_tag}_b.{out_ext}"));
        let rb_wav = out_dir.join(format!("{mode_tag}_b.wav"));
        match render_project_local_with_effects(
            project,
            media_root,
            &rb_mp4,
            &rb_wav,
            None,
            opts.clone(),
            effect_plan.as_ref(),
        ) {
            Ok(_) => {
                run_b_mp4_path = Some(rb_mp4.clone());
                run_b_wav_path = Some(rb_wav.clone());
                let master_wav = if export_audio_is_master_only(project) {
                    resolve_master_audio_wav(project, Some(media_root))
                } else {
                    None
                };
                // Export settings may rescale/reframe the output, so verify metadata
                // against the effective export plan rather than the raw sequence.
                let mut verify_project = project.clone();
                if let Some(plan) = &effect_plan {
                    verify_project.timeline.sequence.width = plan.width;
                    verify_project.timeline.sequence.height = plan.height;
                    verify_project.timeline.sequence.fps = Fps { num: plan.fps_num.max(1), den: plan.fps_den.max(1) };
                }
                match verify_render_pair(
                    &run_a_mp4,
                    &run_a_wav,
                    &rb_mp4,
                    &rb_wav,
                    &verify_project,
                    &recipe,
                    media_root,
                    &VerifyRenderConfig {
                        mode: Some(mode),
                        master_wav,
                        forbidden_tones_hz: if project.timeline.sequence.kind == SequenceKind::Shorts {
                            vec![1320.0, 1760.0]
                        } else {
                            Vec::new()
                        },
                        check_synthetic_cuts: false,
                    },
                ) {
                    Ok(rep) => {
                        if !rep.passed {
                            err_msg = Some(format!(
                                "verify_render_pair failed: {:?}",
                                rep.failure_reasons
                            ));
                        }
                        verify_report = Some(rep);
                    }
                    Err(e) => {
                        err_msg = Some(format!("verify_render_pair error: {e}"));
                    }
                }
            }
            Err(e) => {
                err_msg = Some(format!("render run B: {e}"));
            }
        }
    }

    let mut replay_ok = None;
    if req.verify_replay.unwrap_or(false) && err_msg.is_none() && !montacut_media::render_cancel_requested() {
        let rep_mp4 = out_dir.join(format!("{mode_tag}_replay.{out_ext}"));
        let rep_wav = out_dir.join(format!("{mode_tag}_replay.wav"));
        // With an effect/export plan, replay re-renders with the same plan
        // (recipe-only replay would not reproduce effect filters).
        let replay_result = match &effect_plan {
            Some(plan) => render_project_local_with_effects(
                project,
                media_root,
                &rep_mp4,
                &rep_wav,
                None,
                opts,
                Some(plan),
            ),
            None => replay_recipe_local(project, &recipe, media_root, &rep_mp4, &rep_wav, opts),
        };
        match replay_result {
            Ok(rep_art) => {
                let matches = rep_art.wav_sha256 == art_a.wav_sha256
                    && if mode == CompareMode::SwBitExact {
                        rep_art.mp4_sha256 == art_a.mp4_sha256
                    } else {
                        true
                    };
                replay_ok = Some(matches);
                if !matches {
                    err_msg = Some("replay_recipe_local hash mismatch against Run A".into());
                }
            }
            Err(e) => {
                replay_ok = Some(false);
                err_msg = Some(format!("replay_recipe_local failed: {e}"));
            }
        }
    }

    if montacut_media::render_cancel_requested() && err_msg.is_none() {
        err_msg = Some("render cancelled".into());
    }

    let preview_vs_output = if req.compare_preview.unwrap_or(true) && err_msg.is_none() {
        let output_fps = effect_plan
            .as_ref()
            .map(|p| Fps { num: p.fps_num.max(1), den: p.fps_den.max(1) })
            .unwrap_or(project.timeline.sequence.fps);
        match compare_preview_vs_output_cuts(project, compositor, &run_a_mp4, output_fps) {
            Ok(pvo) => {
                if !pvo.all_zero_frame_aligned {
                    err_msg = Some(format!(
                        "preview vs output cut offset > 0f (max_offset={})",
                        pvo.max_offset_frames
                    ));
                }
                Some(pvo)
            }
            Err(e) => {
                err_msg = Some(format!("compare_preview_vs_output_cuts: {e}"));
                None
            }
        }
    } else {
        None
    };

    let ok = err_msg.is_none()
        && verify_report.as_ref().is_none_or(|r| r.passed)
        && preview_vs_output
            .as_ref()
            .is_none_or(|p| p.all_zero_frame_aligned)
        && replay_ok.unwrap_or(true);

    let status_code = if ok { 200 } else { 500 };
    (
        status_code,
        LocalRenderResponse {
            ok,
            blocked: false,
            compare_mode: mode.as_str().into(),
            preset: preset.as_str().into(),
            out_dir: out_dir.to_string_lossy().into_owned(),
            run_a_mp4: art_a.out_mp4.to_string_lossy().into_owned(),
            run_a_wav: art_a.out_wav.to_string_lossy().into_owned(),
            run_b_mp4: run_b_mp4_path.map(|p| p.to_string_lossy().into_owned()),
            run_b_wav: run_b_wav_path.map(|p| p.to_string_lossy().into_owned()),
            recipe_path: recipe_path.to_string_lossy().into_owned(),
            recipe_hash: art_a.recipe_hash,
            mp4_sha256: art_a.mp4_sha256,
            wav_sha256: art_a.wav_sha256,
            mp4_bytes_equal: verify_report.as_ref().map(|r| r.mp4_bytes_equal),
            wav_bytes_equal: verify_report.as_ref().map(|r| r.wav_bytes_equal),
            decoded_video_framemd5_equal: verify_report
                .as_ref()
                .map(|r| r.decoded_video_framemd5_equal),
            decoded_audio_pcm_equal: verify_report.as_ref().map(|r| r.decoded_audio_pcm_equal),
            master_pcm_max_abs_diff: verify_report
                .as_ref()
                .and_then(|r| r.master_pcm_max_abs_diff),
            nb_frames: verify_report
                .as_ref()
                .map(|r| r.run_a.video_stream_meta.nb_frames),
            wav_sample_count: verify_report
                .as_ref()
                .map(|r| r.run_a.audio_stream_meta.wav_sample_count),
            replay_matches_run_a: replay_ok,
            preview_vs_output,
            verify_report,
            diagnostics: gate_diags,
            elapsed_ms: t0.elapsed().as_millis() as u64,
            error: err_msg,
        },
    )
}

pub fn execute_verify_pair(
    project: &Project,
    media_root: &Path,
    default_out_dir: &Path,
    allowed_roots: &[PathBuf],
    req: &VerifyPairRequest,
) -> Result<VerifyRenderReport, String> {
    let mode = req
        .compare_mode
        .as_deref()
        .map(CompareMode::parse)
        .transpose()
        .map_err(|e| e.to_string())?
        .unwrap_or(CompareMode::SwBitExact);

    let validate_file = |raw: &str, label: &str| -> Result<PathBuf, String> {
        let p = PathBuf::from(raw.trim());
        if has_parent_dir_traversal(&p) {
            return Err(format!("{label} contains '..': {raw}"));
        }
        let in_allowed = starts_with_normalized(&p, default_out_dir)
            || allowed_roots.iter().any(|r| starts_with_normalized(&p, r));
        if !in_allowed {
            return Err(format!(
                "{label} '{}' must live inside cache/render workspace",
                p.display()
            ));
        }
        if !p.is_file() {
            return Err(format!("{label} not found: {}", p.display()));
        }
        Ok(p)
    };

    let run_a_mp4 = validate_file(&req.run_a_mp4, "run_a_mp4")?;
    let run_a_wav = validate_file(&req.run_a_wav, "run_a_wav")?;
    let run_b_mp4 = validate_file(&req.run_b_mp4, "run_b_mp4")?;
    let run_b_wav = validate_file(&req.run_b_wav, "run_b_wav")?;

    let master_wav = match req.master_wav.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(m) => {
            let p = PathBuf::from(m);
            if has_parent_dir_traversal(&p) || !p.is_file() {
                return Err(format!("invalid master_wav: {m}"));
            }
            Some(p)
        }
        None => {
            if export_audio_is_master_only(project) {
                resolve_master_audio_wav(project, Some(media_root))
            } else {
                None
            }
        }
    };

    let recipe = build_render_recipe(project).map_err(|e| e.to_string())?;
    verify_render_pair(
        &run_a_mp4,
        &run_a_wav,
        &run_b_mp4,
        &run_b_wav,
        project,
        &recipe,
        media_root,
        &VerifyRenderConfig {
            mode: Some(mode),
            master_wav,
            forbidden_tones_hz: if project.timeline.sequence.kind == SequenceKind::Shorts {
                vec![1320.0, 1760.0]
            } else {
                Vec::new()
            },
            check_synthetic_cuts: false,
        },
    )
    .map_err(|e| e.to_string())
}

pub fn sha256_of_file(path: &Path) -> Result<String, String> {
    hash_file_streaming(path).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use montacut_ir::model::{
        AssetStatus, Clip, ClipOrigin, CreatedBy, MediaAsset, OutputPolicy, PoolStatus,
        SCHEMA_VERSION, Sequence, SequenceKind, TimelineState, Track,
    };
    use montacut_ir::time::{Fps, RationalTime, Speed, TimeRange};
    use std::sync::atomic::{AtomicU64, Ordering};

    static NEXT_TEST_DIR_ID: AtomicU64 = AtomicU64::new(0);

    fn unique_test_dir(prefix: &str) -> PathBuf {
        let seq = NEXT_TEST_DIR_ID.fetch_add(1, Ordering::Relaxed);
        std::env::temp_dir().join(format!("{prefix}_{}_{}", std::process::id(), seq))
    }

    fn test_project_for_audio_and_cuts() -> (Project, PathBuf) {
        let base = unique_test_dir("montacut_render_host_test");
        let _ = std::fs::remove_dir_all(&base);
        let media = base.join("media");
        std::fs::create_dir_all(media.join("audio")).unwrap();
        std::fs::write(media.join("audio/vocal_30s.wav"), b"VOCAL").unwrap();
        std::fs::write(media.join("audio/mr_30s.wav"), b"MR").unwrap();
        std::fs::write(media.join("audio/original_30s.wav"), b"MASTER").unwrap();

        let fps24 = Fps { num: 24, den: 1 };
        let fr = |a: i64, b: i64| TimeRange {
            start: RationalTime::new(a, 24, 1),
            end: RationalTime::new(b, 24, 1),
        };
        let mk_clip = |clip_id: &str,
                       track_id: &str,
                       asset_id: &str,
                       role: AssetRole,
                       src_range: TimeRange,
                       tl_range: TimeRange,
                       muted: bool| Clip {
            clip_id: clip_id.into(),
            track_id: track_id.into(),
            asset_id: asset_id.into(),
            role_hint: Some(role),
            sub_role_hint: None,
            src_range,
            tl_range,
            speed: Speed::ONE,
            speed_approved: true,
            freeze_pad_frames: 0,
            freeze_pad_approved: false,
            enabled: true,
            transform: montacut_ir::model::Transform::identity(),
            audio_link: montacut_ir::model::AudioLink {
                linked_audio_clip_id: None,
                gain_milli_db: 0,
                muted,
                l_cut_offset: RationalTime::new(0, 24, 1),
                audio_tail_range: None,
            },
            sync_parent: montacut_ir::model::SyncParent {
                parent_clip_id: None,
                offset: RationalTime::new(0, 24, 1),
            },
            transition_in: None,
            transition_out: None,
            speed_ramp: None,
            origin: ClipOrigin {
                created_by: CreatedBy::Human,
                created_at_rev: 1,
                split_from_clip_id: None,
            },
            effects: Vec::new(),
        };
        let mk_audio_asset = |id: &str, rel: &str, role: AssetRole| MediaAsset {
            asset_id: id.into(),
            rel_path: rel.into(),
            content_sha256: "0".repeat(64),
            media_kind: MediaKind::Audio,
            role,
            sub_role: None,
            source_part_id: None,
            pool_status: PoolStatus::ActiveValid,
            quarantine_reason: None,
            stream_timebase: 48_000,
            source_start: RationalTime::new(0, 48_000, 1),
            duration: RationalTime::new(1_440_000, 48_000, 1),
            embedded_audio_present: false,
            proxy_map_ref: None,
            vfr_pts_map: None,
            status: AssetStatus::Online,
            rights_note: "test".into(),
        };

        let proj = Project {
            schema_version: SCHEMA_VERSION.into(),
            project_id: "render-host-test".into(),
            current_rev: 1,
            audit_seq: 1,
            active_branch_id: None,
            assets: vec![
                // Deliberately put vocal_guide first to ensure MasterAudio selection never picks first WAV
                mk_audio_asset("vocal", "audio/vocal_30s.wav", AssetRole::VocalGuide),
                mk_audio_asset("mr", "audio/mr_30s.wav", AssetRole::MrGuide),
                mk_audio_asset("master", "audio/original_30s.wav", AssetRole::MasterAudio),
            ],
            segment_tags: Vec::new(),
            timeline: TimelineState {
                overlap_mode: false,
                sequence: Sequence {
                    sequence_id: "seq".into(),
                    name: "seq".into(),
                    kind: SequenceKind::Mv,
                    width: 1344,
                    height: 768,
                    aspect_ratio: "7:4".into(),
                    fps: fps24,
                    audio_sample_rate: 48_000,
                    color_space: "bt709".into(),
                    target_duration: RationalTime::new(720, 24, 1),
                    origin_binding: None,
                    template_version: None,
                    output_policy: OutputPolicy {
                        allowed_audio_roles: vec![AssetRole::MasterAudio],
                        embedded_audio_allowed: false,
                    },
                },
                tracks: vec![
                    Track {
                        track_id: "trk_v1".into(),
                        kind: TrackKind::VideoPrimary,
                        order: 0,
                        magnetic_mode: false,
                        muted: false,
                        solo: false,
                        export_enabled: true,
                    },
                    Track {
                        track_id: "trk_a_vocal".into(),
                        kind: TrackKind::AudioVocalGuide,
                        order: 1,
                        magnetic_mode: false,
                        muted: false,
                        solo: false,
                        export_enabled: true,
                    },
                    Track {
                        track_id: "trk_a_master".into(),
                        kind: TrackKind::AudioMaster,
                        order: 2,
                        magnetic_mode: false,
                        muted: false,
                        solo: false,
                        export_enabled: true,
                    },
                ],
                clips: vec![
                    mk_clip(
                        "c_v1",
                        "trk_v1",
                        "v1",
                        AssetRole::Singer1,
                        fr(0, 64),
                        fr(0, 64),
                        true,
                    ),
                    mk_clip(
                        "c_v2",
                        "trk_v1",
                        "v2",
                        AssetRole::Dance,
                        fr(0, 656),
                        fr(64, 720),
                        true,
                    ),
                    mk_clip(
                        "c_master",
                        "trk_a_master",
                        "master",
                        AssetRole::MasterAudio,
                        TimeRange {
                            start: RationalTime::new(0, 48_000, 1),
                            end: RationalTime::new(1_440_000, 48_000, 1),
                        },
                        fr(0, 720),
                        false,
                    ),
                ],
                subtitles: Vec::new(),
                markers: montacut_ir::model::Markers {
                    beat_grid_status: montacut_ir::model::BeatGridStatus::PartialCuesOnly,
                    beats: Vec::new(),
                    song_sections: Vec::new(),
                    vocal_sync_anchors: Vec::new(),
                    dialogue_segments: Vec::new(),
                    dialogue_pauses: Vec::new(),
                    reversal_points: Vec::new(),
                },
            },
            lock_table: Vec::new(),
            cumulative_protected_set: montacut_ir::model::CumulativeProtectedSet {
                as_of_rev: 1,
                protected_lock_id_set: Vec::new(),
                entries: Vec::new(),
            },
            marker_layer: Default::default(),
        };
        (proj, base)
    }

    fn wedding_w73_inputs() -> (Project, PathBuf, serde_json::Value) {
        let (project, base) = test_project_for_audio_and_cuts();
        let master = base.join("media/audio/original_30s.wav");
        let dir = base.canonicalize().unwrap().join("w4-1-2-0");
        std::fs::create_dir(&dir).unwrap();
        let wav = dir.join("wedding_w4_master_norm.wav");
        std::fs::write(&wav, b"normalized").unwrap();
        let report = serde_json::json!({
            "masterAssetId": project.assets.iter().find(|a| a.rel_path == "audio/original_30s.wav").unwrap().asset_id,
            "masterPath": "audio/original_30s.wav",
            "masterSha256": montacut_media::probe::hash_file_streaming(&master).unwrap(),
            "normalizedWav": wav,
            "normalizedWavSha256": montacut_media::probe::hash_file_streaming(&wav).unwrap()
        });
        (project, base, report)
    }

    #[test]
    fn range_shifted_title_plate_matches_fade_boundaries_and_no_ghost_past_end() {
        use montacut_media::title_plate::{render_title_plate_frame, TitlePlateFields, TitlePlatePlate};
        let mut plate = TitlePlatePlate {
            id: "pt_range_edges".into(),
            name: "구간 경계 타이틀".into(),
            fields: TitlePlateFields {
                groom_name: "김민준".into(),
                bride_name: "이서연".into(),
                date: "2027-05-22".into(),
            },
            ..TitlePlatePlate::default()
        };
        plate.animation.start_frame = 30;
        plate.animation.duration_frames = 150;
        plate.animation.fade_in_frames = 15;
        plate.animation.fade_out_frames = 15;
        let fps = Fps { num: 30, den: 1 };
        for (range_start, out_frame) in [(35_i64, 0_i64), (170_i64, 0_i64)] {
            let shifted = shift_title_plate_for_range(plate.clone(), range_start);
            let full = render_title_plate_frame(&plate, range_start + out_frame, 640, 360, fps).unwrap();
            let range = render_title_plate_frame(&shifted, out_frame, 640, 360, fps).unwrap();
            assert!(full.active && range.active, "range_start={range_start}");
            assert_eq!(range.alpha, full.alpha, "alpha at range_start={range_start}");
            assert_eq!(range.offset_y_micro, full.offset_y_micro, "offset at range_start={range_start}");
            assert_eq!(range.rgba_sha256, full.rgba_sha256, "rgba at range_start={range_start}");
        }
        let shifted_180 = shift_title_plate_for_range(plate.clone(), 180);
        assert_eq!(shifted_180.animation_end_frame_exclusive(), 0);
        let after_end = render_title_plate_frame(&shifted_180, 0, 640, 360, fps).unwrap();
        assert!(!after_end.active, "range starting at 180 must not leave a ghost frame");
        assert_eq!(after_end.alpha, 0);
    }

    #[test]
    fn range_shifted_title_plate_preserves_elapsed_progress_and_end_frame() {
        use montacut_media::title_plate::{render_title_plate_frame, TitlePlateFields, TitlePlatePlate};
        let mut plate = TitlePlatePlate {
            id: "pt_range".into(),
            name: "구간 타이틀".into(),
            fields: TitlePlateFields {
                groom_name: "김민준".into(),
                bride_name: "이서연".into(),
                date: "2027-05-22".into(),
            },
            ..TitlePlatePlate::default()
        };
        plate.animation.start_frame = 30;
        plate.animation.duration_frames = 150;
        plate.animation.fade_in_frames = 15;
        plate.animation.fade_out_frames = 15;
        let range_start = 60;
        let shifted = shift_title_plate_for_range(plate.clone(), range_start);
        let fps = Fps { num: 30, den: 1 };
        let original_start =
            render_title_plate_frame(&plate, range_start, 640, 360, fps).unwrap();
        let shifted_start = render_title_plate_frame(&shifted, 0, 640, 360, fps).unwrap();
        assert_eq!(shifted_start.active, original_start.active);
        assert_eq!(shifted_start.alpha, original_start.alpha);
        assert_eq!(shifted_start.offset_y_micro, original_start.offset_y_micro);
        let original_mid =
            render_title_plate_frame(&plate, range_start + 20, 640, 360, fps).unwrap();
        let shifted_mid = render_title_plate_frame(&shifted, 20, 640, 360, fps).unwrap();
        assert_eq!(shifted_mid.alpha, original_mid.alpha);
        assert_eq!(shifted_mid.offset_y_micro, original_mid.offset_y_micro);
        // Original animation ends at 30 + 150 = 180; range starts at 60 -> output ends at 120.
        assert_eq!(shifted.animation_end_frame_exclusive(), 120);
        assert!(render_title_plate_frame(&shifted, 119, 640, 360, fps).unwrap().active);
        assert!(!render_title_plate_frame(&shifted, 120, 640, 360, fps).unwrap().active);
    }

    #[test]
    fn wedding_w73_output_rejects_replaced_master_without_status() {
        let (project, base, report) = wedding_w73_inputs();
        std::fs::write(base.join("media/audio/original_30s.wav"), b"edited").unwrap();
        let wedding = serde_json::json!({"w4": {"loudness": report}});
        let result = crate::wedding_output::run_w4_output(&project, &base.join("media"), &wedding, &base.join("out"), &base);
        std::fs::remove_dir_all(base).unwrap();
        assert_eq!(result.unwrap_err(), "master audio changed");
    }

    #[test]
    fn wedding_w73_output_rejects_overwritten_wav() {
        let (project, base, report) = wedding_w73_inputs();
        std::fs::write(base.join("w4-1-2-0/wedding_w4_master_norm.wav"), b"edited").unwrap();
        let wedding = serde_json::json!({"w4": {"loudness": report}});
        let result = crate::wedding_output::run_w4_output(&project, &base.join("media"), &wedding, &base.join("out"), &base);
        std::fs::remove_dir_all(base).unwrap();
        assert_eq!(result.unwrap_err(), "normalized WAV changed");
    }

    #[test]
    fn wedding_w73_measurement_rejects_stale_report() {
        let (project, base, report) = wedding_w73_inputs();
        let media = base.join("media");
        crate::wedding_output::validate_measured_report(&project, &media, &base, &report).unwrap();
        std::fs::write(media.join("audio/original_30s.wav"), b"edited").unwrap();
        assert!(crate::wedding_output::validate_measured_report(&project, &media, &base, &report).is_err());
        std::fs::remove_dir_all(base).unwrap();
    }

    fn write_test_tone_wav(path: &Path, hz: f64, seconds: f64) {
        let sr = 48_000u32;
        let frames = (seconds * sr as f64).round() as usize;
        let mut data = Vec::with_capacity(frames * 4);
        for i in 0..frames {
            let t = i as f64 / sr as f64;
            let s = ((2.0 * std::f64::consts::PI * hz * t).sin() * 0.4 * 32767.0) as i16;
            data.extend_from_slice(&s.to_le_bytes());
            data.extend_from_slice(&s.to_le_bytes());
        }
        let mut wav = Vec::with_capacity(44 + data.len());
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&((36 + data.len()) as u32).to_le_bytes());
        wav.extend_from_slice(b"WAVEfmt ");
        wav.extend_from_slice(&16u32.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes());
        wav.extend_from_slice(&2u16.to_le_bytes());
        wav.extend_from_slice(&sr.to_le_bytes());
        wav.extend_from_slice(&(sr * 4).to_le_bytes());
        wav.extend_from_slice(&4u16.to_le_bytes());
        wav.extend_from_slice(&16u16.to_le_bytes());
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&(data.len() as u32).to_le_bytes());
        wav.extend_from_slice(&data);
        std::fs::write(path, wav).unwrap();
    }

    #[test]
    fn preview_mix_peak_ceiling_scales_without_changing_channel_ratio() {
        let mut mix = vec![1.7_f32, -0.85_f32];

        cap_preview_mix_peak(&mut mix);

        assert!(mix.iter().all(|sample| sample.abs() <= 0.99));
        assert!((mix[1] + 0.495).abs() < 1.0e-6);
        assert!((mix[0] - 0.99).abs() < 1.0e-6);
    }

    #[test]
    fn preview_mix_below_peak_ceiling_is_unchanged() {
        let mut mix = vec![0.25_f32, -0.75_f32, 0.5_f32];
        let original = mix.clone();

        cap_preview_mix_peak(&mut mix);

        assert_eq!(mix, original);
    }

    #[test]
    fn preview_mix_includes_master_normal_and_guide_and_loader_accepts_stereo() {
        let (mut proj, base) = test_project_for_audio_and_cuts();
        let media = base.join("media");
        let cache = base.join("cache");
        std::fs::create_dir_all(&cache).unwrap();
        write_test_tone_wav(&media.join("audio/original_30s.wav"), 440.0, 2.0);
        write_test_tone_wav(&media.join("audio/vocal_30s.wav"), 880.0, 2.0);
        write_test_tone_wav(&media.join("audio/bgm_30s.wav"), 660.0, 2.0);
        proj.timeline
            .sequence
            .output_policy
            .allowed_audio_roles
            .push(AssetRole::Bgm);

        // Normal (non-guide) BGM track must stay audible in preview and output.
        let mut bgm_asset = proj
            .assets
            .iter()
            .find(|a| a.asset_id == "master")
            .unwrap()
            .clone();
        bgm_asset.asset_id = "bgm".into();
        bgm_asset.rel_path = "audio/bgm_30s.wav".into();
        bgm_asset.role = AssetRole::Bgm;
        proj.assets.push(bgm_asset);
        proj.timeline.tracks.push(Track {
            track_id: "trk_a_bgm".into(),
            kind: TrackKind::AudioBgm,
            order: 3,
            magnetic_mode: false,
            muted: false,
            solo: false,
            export_enabled: true,
        });
        let bgm_clip = Clip {
            clip_id: "c_bgm".into(),
            track_id: "trk_a_bgm".into(),
            asset_id: "bgm".into(),
            role_hint: Some(AssetRole::Bgm),
            sub_role_hint: None,
            src_range: TimeRange {
                start: RationalTime::new(0, 48_000, 1),
                end: RationalTime::new(1_440_000, 48_000, 1),
            },
            tl_range: TimeRange {
                start: RationalTime::new(0, 24, 1),
                end: RationalTime::new(720, 24, 1),
            },
            speed: Speed::ONE,
            speed_approved: true,
            freeze_pad_frames: 0,
            freeze_pad_approved: false,
            enabled: true,
            transform: montacut_ir::model::Transform::identity(),
            audio_link: montacut_ir::model::AudioLink {
                linked_audio_clip_id: None,
                gain_milli_db: -6000,
                muted: false,
                l_cut_offset: RationalTime::new(0, 24, 1),
                audio_tail_range: None,
            },
            sync_parent: montacut_ir::model::SyncParent {
                parent_clip_id: None,
                offset: RationalTime::new(0, 24, 1),
            },
            transition_in: None,
            transition_out: None,
            speed_ramp: None,
            origin: ClipOrigin {
                created_by: CreatedBy::Human,
                created_at_rev: 1,
                split_from_clip_id: None,
            },
            effects: Vec::new(),
        };
        proj.timeline.clips.push(bgm_clip);

        // Preview-only guide track (export disabled) with a muted clip flag still audible in preview.
        proj.timeline
            .tracks
            .iter_mut()
            .find(|t| t.track_id == "trk_a_vocal")
            .unwrap()
            .export_enabled = false;
        let guide_asset = proj
            .assets
            .iter()
            .find(|a| a.asset_id == "vocal")
            .unwrap()
            .clone();
        let guide_clip = Clip {
            clip_id: "c_guide".into(),
            track_id: "trk_a_vocal".into(),
            asset_id: guide_asset.asset_id.clone(),
            role_hint: Some(guide_asset.role),
            sub_role_hint: None,
            src_range: TimeRange {
                start: RationalTime::new(0, 48_000, 1),
                end: RationalTime::new(1_440_000, 48_000, 1),
            },
            tl_range: TimeRange {
                start: RationalTime::new(0, 24, 1),
                end: RationalTime::new(720, 24, 1),
            },
            speed: Speed::ONE,
            speed_approved: true,
            freeze_pad_frames: 0,
            freeze_pad_approved: false,
            enabled: true,
            transform: montacut_ir::model::Transform::identity(),
            audio_link: montacut_ir::model::AudioLink {
                linked_audio_clip_id: None,
                gain_milli_db: -6000,
                muted: true,
                l_cut_offset: RationalTime::new(0, 24, 1),
                audio_tail_range: None,
            },
            sync_parent: montacut_ir::model::SyncParent {
                parent_clip_id: None,
                offset: RationalTime::new(0, 24, 1),
            },
            transition_in: None,
            transition_out: None,
            speed_ramp: None,
            origin: ClipOrigin {
                created_by: CreatedBy::Human,
                created_at_rev: 1,
                split_from_clip_id: None,
            },
            effects: Vec::new(),
        };
        proj.timeline.clips.push(guide_clip);

        let preview = resolve_preview_audio_wav(&proj, Some(&media), &cache)
            .expect("preview mix should be generated when guide is present");
        assert!(
            preview.starts_with(cache.join("preview_mix")),
            "expected preview mix WAV, got {}",
            preview.display()
        );
        let (loaded_sr, loaded_pcm) = crate::decoder::load_wav_pcm_f32_stereo(&preview)
            .expect("preview mix must be accepted by playback WAV loader");
        assert_eq!(loaded_sr, 48_000);
        assert_eq!(loaded_pcm.len(), 1_440_000 * 2);
        let loaded_peak = loaded_pcm
            .iter()
            .fold(0.0_f32, |acc, s| acc.max(s.abs()));
        let loaded_rms = (loaded_pcm
            .iter()
            .map(|s| (*s as f64) * (*s as f64))
            .sum::<f64>()
            / loaded_pcm.len() as f64)
            .sqrt();
        assert!(loaded_rms > 0.05, "loaded playback PCM is silent: rms={loaded_rms}");
        assert!(loaded_peak > 0.1, "loaded playback PCM peak too low: {loaded_peak}");

        let (sr, channels, pcm) = montacut_media::verify::extract_wav_pcm_bytes(&preview).unwrap();
        assert_eq!(channels, 2, "preview mix WAV must be stereo");
        let master_amp =
            montacut_media::verify::measure_goertzel_amplitude(&pcm, sr, 440.0);
        let bgm_amp =
            montacut_media::verify::measure_goertzel_amplitude(&pcm, sr, 660.0);
        let guide_amp =
            montacut_media::verify::measure_goertzel_amplitude(&pcm, sr, 880.0);
        assert!(master_amp > 0.02, "master 440Hz missing from preview: {master_amp}");
        assert!(bgm_amp > 0.02, "normal BGM 660Hz missing from preview: {bgm_amp}");
        assert!(guide_amp > 0.02, "guide 880Hz missing from preview: {guide_amp}");

        let mut recipe_proj = proj.clone();
        recipe_proj
            .timeline
            .clips
            .retain(|c| c.track_id != "trk_v1");
        let recipe = build_render_recipe(&recipe_proj).expect("output recipe");
        assert!(recipe.assets.iter().any(|a| a.asset_id == "master"));
        assert!(recipe.assets.iter().any(|a| a.asset_id == "bgm"));
        assert!(recipe.assets.iter().all(|a| a.asset_id != "vocal"));
        assert!(recipe.mix_graph.iter().any(|n| n.track_id == "trk_a_master"));
        assert!(recipe.mix_graph.iter().any(|n| n.track_id == "trk_a_bgm"));
        assert!(recipe.mix_graph.iter().all(|n| n.track_id != "trk_a_vocal"));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn preview_includes_embedded_video_audio_and_loader_accepts_mix() {
        let (mut proj, base) = test_project_for_audio_and_cuts();
        let media = base.join("media");
        let cache = base.join("cache");
        std::fs::create_dir_all(&cache).unwrap();
        write_test_tone_wav(&media.join("audio/original_30s.wav"), 440.0, 2.0);
        write_test_tone_wav(&media.join("audio/bgm_30s.wav"), 660.0, 2.0);
        // Video clip with embedded audio whose sequence policy auto-muted it.
        let mut video_asset = proj
            .assets
            .iter()
            .find(|a| a.asset_id == "master")
            .unwrap()
            .clone();
        video_asset.asset_id = "v_embed".into();
        video_asset.rel_path = "audio/bgm_30s.wav".into();
        video_asset.media_kind = MediaKind::Video;
        video_asset.role = AssetRole::Dance;
        video_asset.embedded_audio_present = true;
        video_asset.stream_timebase = 24;
        video_asset.duration = RationalTime::new(720, 24, 1);
        proj.assets.push(video_asset);
        if let Some(c) = proj.timeline.clips.iter_mut().find(|c| c.clip_id == "c_v1") {
            c.asset_id = "v_embed".into();
            c.audio_link.muted = true;
        }
        let preview = resolve_preview_audio_wav(&proj, Some(&media), &cache)
            .expect("preview mix should include embedded video audio");
        assert!(preview.starts_with(cache.join("preview_mix")));
        let (sr, pcm) = crate::decoder::load_wav_pcm_f32_stereo(&preview)
            .expect("preview mix loads");
        assert_eq!(sr, 48_000);
        let rms = (pcm.iter().map(|s| (*s as f64) * (*s as f64)).sum::<f64>()
            / pcm.len() as f64)
            .sqrt();
        assert!(rms > 0.05, "preview mix silent: rms={rms}");
        let (sr, _ch, bytes) = extract_wav_pcm_bytes(&preview).unwrap();
        let embed_amp = montacut_media::verify::measure_goertzel_amplitude(&bytes, sr, 660.0);
        assert!(embed_amp > 0.02, "embedded video audio 660Hz missing: {embed_amp}");
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn resolve_master_audio_ignores_guides_and_picks_master_track() {
        let (mut proj, base) = test_project_for_audio_and_cuts();
        let media = base.join("media");
        let resolved = resolve_master_audio_wav(&proj, Some(&media)).expect("master wav");
        assert!(resolved.ends_with("audio/original_30s.wav"));

        // Muting AudioMaster or disabling export rejects fallback to vocal/mr guide.
        proj.timeline
            .tracks
            .iter_mut()
            .find(|t| t.track_id == "trk_a_master")
            .unwrap()
            .muted = true;
        assert!(resolve_master_audio_wav(&proj, Some(&media)).is_none());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn resolve_safe_out_dir_blocks_traversal_and_media_root() {
        let base = unique_test_dir("montacut_safedir");
        let _ = std::fs::remove_dir_all(&base);
        let cache = base.join("cache");
        let default_out = cache.join("renders/u08");
        let media = base.join("media");
        std::fs::create_dir_all(&cache).unwrap();
        std::fs::create_dir_all(&media).unwrap();

        assert!(resolve_safe_out_dir(
            Some("../escape"),
            &default_out,
            std::slice::from_ref(&cache),
            Some(&media)
        )
        .is_err());
        assert!(resolve_safe_out_dir(
            Some(&media.to_string_lossy()),
            &default_out,
            std::slice::from_ref(&cache),
            Some(&media)
        )
        .is_err());
        assert!(resolve_safe_out_dir(
            Some(&media.join("nested/custom").to_string_lossy()),
            &default_out,
            std::slice::from_ref(&cache),
            Some(&media)
        )
        .is_err());
        let ok = resolve_safe_out_dir(
            Some(&cache.join("renders/custom").to_string_lossy()),
            &default_out,
            std::slice::from_ref(&cache),
            Some(&media),
        )
        .unwrap();
        assert_eq!(ok, cache.join("renders/custom"));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn resolve_safe_out_dir_allows_default_render_dir_under_media_root() {
        let base = unique_test_dir("montacut_safedir_under_media");
        let _ = std::fs::remove_dir_all(&base);
        let media = base.join("workspace");
        let cache = media.join(".cache");
        let default_out = cache.join("renders");
        std::fs::create_dir_all(&default_out).unwrap();
        std::fs::create_dir_all(&media).unwrap();
        let ok_default = resolve_safe_out_dir(
            None,
            &default_out,
            std::slice::from_ref(&cache),
            Some(&media),
        )
        .unwrap();
        assert_eq!(ok_default, default_out);
        let ok_child = resolve_safe_out_dir(
            Some("custom"),
            &default_out,
            std::slice::from_ref(&cache),
            Some(&media),
        )
        .unwrap();
        assert_eq!(ok_child, default_out.join("custom"));
        // A direct media subpath outside the render workspace is still rejected.
        assert!(resolve_safe_out_dir(
            Some(&media.join("clips/out").to_string_lossy()),
            &default_out,
            std::slice::from_ref(&cache),
            Some(&media),
        )
        .is_err());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn collect_exported_cut_boundaries_extracts_internal_cuts() {
        let (proj, base) = test_project_for_audio_and_cuts();
        assert_eq!(collect_exported_cut_boundaries(&proj), vec![64]);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn timeline_frame_maps_to_export_fps_output_frame() {
        let f24 = Fps { num: 24, den: 1 };
        let f30 = Fps { num: 30, den: 1 };
        let f60 = Fps { num: 60, den: 1 };
        assert_eq!(timeline_frame_to_output_frame(138, f24, f30).unwrap(), 173);
        assert_eq!(timeline_frame_to_output_frame(137, f24, f30).unwrap(), 171);
        assert_eq!(timeline_frame_to_output_frame(150, f24, f30).unwrap(), 188);
        assert_eq!(timeline_frame_to_output_frame(138, f24, f60).unwrap(), 345);
        assert_eq!(timeline_frame_to_output_frame(137, f24, f60).unwrap(), 343);
        assert_eq!(timeline_frame_to_output_frame(150, f24, f24).unwrap(), 150);
        assert_eq!(timeline_frame_to_output_frame(150, f30, f30).unwrap(), 150);
    }

    #[test]
    fn frame_extract_args_prefer_fps_mode_and_keep_legacy_fallback() {
        let mp4 = Path::new("/tmp/input.mp4");
        let modern = ffmpeg_frame_extract_args(mp4, "scale=2:2", FfmpegFrameSyncMode::FpsMode);
        let modern_pos = modern.iter().position(|a| a == "-fps_mode").expect("-fps_mode");
        assert_eq!(modern[modern_pos + 1], "passthrough");
        assert!(!modern.iter().any(|a| a == "-vsync"));

        let legacy =
            ffmpeg_frame_extract_args(mp4, "scale=2:2", FfmpegFrameSyncMode::LegacyVsync);
        let legacy_pos = legacy.iter().position(|a| a == "-vsync").expect("-vsync");
        assert_eq!(legacy[legacy_pos + 1], "0");
        assert!(!legacy.iter().any(|a| a == "-fps_mode"));
    }

    #[test]
    fn detects_unsupported_fps_mode_errors() {
        assert!(stderr_reports_unsupported_fps_mode(
            "Unrecognized option 'fps_mode'.\nError splitting the argument list: Option not found"
        ));
        assert!(stderr_reports_unsupported_fps_mode(
            "Option fps_mode not found."
        ));
        assert!(stderr_reports_unsupported_fps_mode(
            "Failed to set value 'passthrough' for option 'fps_mode': Option not found"
        ));
        assert!(!stderr_reports_unsupported_fps_mode(
            "Unrecognized option 'vsync'."
        ));
        assert!(!stderr_reports_unsupported_fps_mode("Invalid data found"));
    }

    #[cfg(unix)]
    #[test]
    fn run_ffmpeg_frame_extract_falls_back_to_vsync_for_old_ffmpeg() {
        use std::os::unix::fs::PermissionsExt;

        let base = unique_test_dir("montacut_ffmpeg_sync_fallback");
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let fake = base.join("ffmpeg");
        // Old FFmpeg: rejects -fps_mode, accepts -vsync 0, then emits fake rgb24 bytes.
        std::fs::write(
            &fake,
            "#!/bin/sh\n\
for a in \"$@\"; do\n\
  if [ \"$a\" = \"-fps_mode\" ]; then\n\
    echo \"Unrecognized option 'fps_mode'.\" >&2\n\
    exit 1\n\
  fi\n\
done\n\
prev=\"\"\n\
has_vsync=0\n\
for a in \"$@\"; do\n\
  if [ \"$prev\" = \"-vsync\" ] && [ \"$a\" = \"0\" ]; then has_vsync=1; fi\n\
  prev=\"$a\"\n\
done\n\
if [ \"$has_vsync\" != \"1\" ]; then\n\
  echo \"missing -vsync 0\" >&2\n\
  exit 1\n\
fi\n\
printf 'RGB'\n",
        )
        .unwrap();
        let mut perms = std::fs::metadata(&fake).unwrap().permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&fake, perms).unwrap();

        let bytes = run_ffmpeg_frame_extract(&fake, Path::new("/tmp/input.mp4"), "scale=1:1")
            .expect("legacy fallback should succeed");
        assert_eq!(bytes, b"RGB");
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn disabled_clip_is_excluded_from_preview_audio_mix() {
        let (mut proj, base) = test_project_for_audio_and_cuts();
        let media = base.join("media");
        let cache = base.join("cache");
        std::fs::create_dir_all(&cache).unwrap();
        write_test_tone_wav(&media.join("audio/original_30s.wav"), 440.0, 2.0);
        // Master-only project: enabling plays master, disabling removes it completely.
        proj.timeline.clips.retain(|c| c.clip_id == "c_master");
        assert!(resolve_preview_audio_pcm(&proj, Some(&media), &cache).is_some());
        proj.timeline
            .clips
            .iter_mut()
            .find(|c| c.clip_id == "c_master")
            .unwrap()
            .enabled = false;
        assert!(resolve_preview_audio_pcm(&proj, Some(&media), &cache).is_none());
        assert!(resolve_preview_audio_wav(&proj, Some(&media), &cache).is_none());
        let _ = std::fs::remove_dir_all(&base);
    }

    fn test_audio_layer(
        id: &str,
        ty: &str,
        params: &[(&str, serde_json::Value)],
    ) -> montacut_ir::model::EffectLayer {
        let mut map = std::collections::BTreeMap::new();
        for (k, v) in params {
            map.insert((*k).to_string(), v.clone());
        }
        montacut_ir::model::EffectLayer {
            id: id.into(),
            kind: montacut_ir::model::EffectKind::Audio,
            effect_type: ty.into(),
            enabled: true,
            bypass: false,
            params: map,
        }
    }

    #[test]
    fn preview_audio_effects_fade_curve_and_volume_keyframes() {
        // 1 second @ 1kHz for easy frame indexing.
        let sr = 1000u32;
        let frames = 1000usize;
        let base = vec![0.5f32; frames * 2];
        let fade = test_audio_layer(
            "fx-fade",
            "fade",
            &[
                ("fadeInSeconds", serde_json::json!("0.5")),
                ("fadeOutSeconds", serde_json::json!("0.5")),
                ("curve", serde_json::json!("smooth")),
            ],
        );
        let out = apply_audio_effect_layers(base.clone(), sr, &[fade]);
        assert!(out[0].abs() < 1e-4, "fade-in starts at zero: {}", out[0]);
        let q = out[250 * 2];
        assert!(
            (q - 0.5 * std::f32::consts::FRAC_1_SQRT_2).abs() < 0.01,
            "smooth fade quarter point expected ~0.3536, got {q}"
        );
        assert!((out[500 * 2] - 0.5).abs() < 1e-4);
        assert!(out[(frames - 1) * 2].abs() < 1e-4, "fade-out ends at zero");
        assert_eq!(out.len(), base.len(), "fade preserves clip duration");

        let vol = test_audio_layer(
            "fx-vol",
            "volumeKeyframes",
            &[(
                "keyframes",
                serde_json::json!([
                    {"timeMs": 0, "db": 0, "easing": "linear"},
                    {"timeMs": 1000, "db": -12, "easing": "linear"}
                ]),
            )],
        );
        let out = apply_audio_effect_layers(base, sr, &[vol]);
        assert!((out[0] - 0.5).abs() < 1e-4, "0ms = 0dB");
        let mid = out[500 * 2];
        assert!((mid - 0.5 * 10f32.powf(-6.0 / 20.0)).abs() < 0.005, "500ms ~ -6dB, got {mid}");
        let end = out[999 * 2];
        assert!((end - 0.5 * 10f32.powf(-11.988 / 20.0)).abs() < 0.005, "1000ms ~ -12dB, got {end}");
        assert_eq!(out.len(), frames * 2);
    }

    #[test]
    fn preview_audio_effects_eq_noise_reduction_and_pitch_speed() {
        let sr = 48_000u32;
        let frames = 48_000usize;
        let mut tone = vec![0.0f32; frames * 2];
        for i in 0..frames {
            let t = i as f64 / sr as f64;
            let v = ((2.0 * std::f64::consts::PI * 440.0 * t).sin() * 0.4) as f32;
            tone[i * 2] = v;
            tone[i * 2 + 1] = v;
        }
        let peak_hz = |buf: &[f32], hz: f64| -> f64 {
            let mut re = 0.0f64;
            let mut im = 0.0f64;
            let n = (buf.len() / 2).min(sr as usize);
            for i in 0..n {
                let x = buf[i * 2] as f64;
                let a = 2.0 * std::f64::consts::PI * hz * i as f64 / sr as f64;
                re += x * a.cos();
                im -= x * a.sin();
            }
            (re * re + im * im).sqrt() / n as f64
        };

        let eq = test_audio_layer(
            "fx-eq",
            "eq",
            &[
                ("lowDb", serde_json::json!("6")),
                ("highDb", serde_json::json!("-3")),
            ],
        );
        let out = apply_audio_effect_layers(tone.clone(), sr, &[eq]);
        assert_eq!(out.len(), tone.len());
        assert!(out.iter().all(|v| v.is_finite()));

        let nr = test_audio_layer(
            "fx-nr",
            "noiseReduction",
            &[("strength", serde_json::json!("0.8"))],
        );
        let quiet = vec![0.001f32; sr as usize * 2];
        let out = apply_audio_effect_layers(quiet, sr, &[nr]);
        assert!(
            out[out.len() - 1].abs() < 0.0008,
            "noise reduction attenuates sub-threshold noise: {}",
            out[out.len() - 1]
        );

        // +12 semitones at 1x speed shifts 440Hz -> 880Hz while keeping duration.
        let pitch = test_audio_layer(
            "fx-pitch",
            "pitchSpeed",
            &[
                ("speed", serde_json::json!("1")),
                ("pitchSemitones", serde_json::json!("12")),
                ("preservePitch", serde_json::json!(true)),
            ],
        );
        let out = apply_audio_effect_layers(tone.clone(), sr, &[pitch]);
        assert_eq!(out.len(), tone.len(), "pitch shift keeps clip length");
        let a440 = peak_hz(&out, 440.0);
        let a880 = peak_hz(&out, 880.0);
        assert!(a880 > a440 * 2.0, "expected 880Hz dominant: 440={a440}, 880={a880}");

        // 1.5x speed with pitch preserve keeps length (padded/trimmed to clip slot).
        let speed = test_audio_layer(
            "fx-speed",
            "pitchSpeed",
            &[
                ("speed", serde_json::json!("1.5")),
                ("pitchSemitones", serde_json::json!("0")),
                ("preservePitch", serde_json::json!(true)),
            ],
        );
        let out = apply_audio_effect_layers(tone, sr, &[speed]);
        assert_eq!(out.len(), frames * 2, "speed effect is fitted to clip slot");
        assert!(out.iter().any(|v| v.abs() > 0.05));
    }
}
