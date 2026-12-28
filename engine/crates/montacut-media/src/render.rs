//! Deterministic local FFmpeg filter graph compilation and dual MP4+WAV rendering.

use crate::codec_profile::{CodecBackend, probe_available_encoders, select_hw_encoder};
use crate::effect_render::EffectRenderPlan;
use crate::probe::{hash_file_streaming, probe_media_file};
use crate::recipe::{
    CompareMode, RenderPlan, VideoSegmentPlan, build_render_plan, build_render_recipe,
    compute_transform_layout, is_identity_transform,
};
use crate::subtitle_png::{rasterize_subtitle_png, rasterize_subtitle_png_with_style, subtitle_style_for_text_clip};
use crate::{
    MediaError, atomic_write_bytes, commit_temp_file, resolve_safe_media_path, run_tool,
    unique_tmp_path,
};
use montacut_ir::canon::recipe_hash;
use montacut_ir::model::{Project, RenderRecipe};
use montacut_ir::time::Fps;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EncodePreset {
    Medium,
    Veryfast,
}

impl EncodePreset {
    pub fn as_str(&self) -> &'static str {
        match self {
            EncodePreset::Medium => "medium",
            EncodePreset::Veryfast => "veryfast",
        }
    }

    pub fn parse(s: &str) -> Result<Self, MediaError> {
        match s {
            "medium" => Ok(EncodePreset::Medium),
            "veryfast" => Ok(EncodePreset::Veryfast),
            other => Err(MediaError::ProbeParse(format!(
                "unknown preset '{other}' (expected medium or veryfast)"
            ))),
        }
    }
}

#[derive(Debug, Clone)]
pub struct RenderOptions {
    pub compare_mode: CompareMode,
    pub preset: EncodePreset,
}

impl Default for RenderOptions {
    fn default() -> Self {
        Self {
            compare_mode: CompareMode::SwBitExact,
            preset: EncodePreset::Medium,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RenderArtifact {
    pub out_mp4: PathBuf,
    pub out_wav: PathBuf,
    pub out_recipe: Option<PathBuf>,
    pub mp4_sha256: String,
    pub wav_sha256: String,
    pub recipe_hash: String,
    pub compare_mode: CompareMode,
    pub plan: RenderPlan,
}

struct CompiledSubtitleOverlay {
    png_bytes: Vec<u8>,
}

struct CompiledTitlePlateOverlay {
    plate: crate::title_plate::TitlePlatePlate,
    start_frame: i64,
    end_frame_exclusive: i64,
    input_index: usize,
}

struct CompiledScripts {
    input_paths: Vec<PathBuf>,
    subtitle_overlays: Vec<CompiledSubtitleOverlay>,
    title_plate_overlays: Vec<CompiledTitlePlateOverlay>,
    audio_filter_script: String,
    video_filter_script: String,
}

fn rational_seconds_str(frames: i64, fps_num: u32, fps_den: u32) -> String {
    format!(
        "{:.6}",
        (frames as f64) * (fps_den as f64) / (fps_num as f64)
    )
}

#[derive(Debug, Clone, Copy)]
struct VideoSourceInfo {
    width: u32,
    height: u32,
    r_frame_rate: Option<Fps>,
}

fn floor_scaled_frames(unit: i64, unit_den: u32, unit_num_tb: u32, fps: Fps) -> i64 {
    let num = (unit as i128) * (unit_den as i128) * (fps.num as i128);
    let den = (unit_num_tb as i128) * (fps.den as i128);
    num.div_euclid(den) as i64
}

#[allow(clippy::too_many_arguments)]
fn video_sync_stage(
    is_vfr: bool,
    src_start_unit: i64,
    src_end_unit: i64,
    src_unit_num_tb: u32,
    src_unit_den: u32,
    speed_num: i64,
    speed_den: u32,
    plan_fps: Fps,
    actual_src_fps: Option<Fps>,
) -> String {
    if is_vfr {
        return format!(
            "fps={}/{}:round=up,trim=start_frame={}:end_frame={},setpts=PTS-STARTPTS",
            plan_fps.num, plan_fps.den, src_start_unit, src_end_unit
        );
    }
    // `trim=start_frame` counts decoded source frames. Convert the clip's rational
    // source window to the actual container frame grid before trimming; otherwise a
    // cross-fps source whose asset duration is declared on the sequence grid (e.g.
    // 24fps 6.6s media with a 198f @30fps asset) has its frame indices interpreted
    // on the wrong grid and segments near EOF come out short. This floor mapping also
    // matches the preview compositor's source_frame_for_clip().
    if let Some(src_fps) = actual_src_fps {
        let start_frame =
            floor_scaled_frames(src_start_unit, src_unit_den, src_unit_num_tb, src_fps);
        let mut end_frame =
            floor_scaled_frames(src_end_unit, src_unit_den, src_unit_num_tb, src_fps);
        if end_frame <= start_frame {
            end_frame = start_frame + 1;
        }
        if speed_num == speed_den as i64 {
            format!(
                "trim=start_frame={start_frame}:end_frame={end_frame},setpts=PTS-STARTPTS,fps={}/{}:round=up",
                plan_fps.num, plan_fps.den
            )
        } else {
            format!(
                "trim=start_frame={start_frame}:end_frame={end_frame},setpts=({}/{})*(PTS-STARTPTS),fps={}/{}:round=up",
                speed_den, speed_num, plan_fps.num, plan_fps.den
            )
        }
    } else {
        let start_sec = (src_start_unit as f64) * (src_unit_den as f64) / (src_unit_num_tb as f64);
        let end_sec = (src_end_unit as f64) * (src_unit_den as f64) / (src_unit_num_tb as f64);
        if speed_num == speed_den as i64 {
            format!(
                "trim=start={start_sec:.9}:end={end_sec:.9},setpts=PTS-STARTPTS,fps={}/{}:round=up",
                plan_fps.num, plan_fps.den
            )
        } else {
            format!(
                "trim=start={start_sec:.9}:end={end_sec:.9},setpts=({}/{})*(PTS-STARTPTS),fps={}/{}:round=up",
                speed_den, speed_num, plan_fps.num, plan_fps.den
            )
        }
    }
}

fn alpha_overlay_sync_stage(
    seg: &VideoSegmentPlan,
    plan_fps: Fps,
    actual_src_fps: Option<Fps>,
) -> String {
    video_sync_stage(
        seg.is_vfr,
        seg.src_start_unit,
        seg.src_end_unit,
        seg.src_unit_num_tb,
        seg.src_unit_den,
        seg.speed_num,
        seg.speed_den,
        plan_fps,
        actual_src_fps,
    )
}


fn clip_effect_chain_lines(
    prefix_chain: String,
    filters: &[String],
    clip_idx: usize,
    tail: String,
) -> Vec<String> {
    let has_complex = filters.iter().any(|f| f.contains(';'));
    if !has_complex {
        if filters.is_empty() {
            return vec![format!("{prefix_chain}{tail}")];
        }
        return vec![format!("{prefix_chain},{}{tail}", filters.join(","))];
    }
    let mut lines = Vec::new();
    let mut cur = prefix_chain;
    let mut label_only = false;
    let mut pending: Vec<String> = Vec::new();
    let mut complex_idx = 0usize;
    let append_piece = |cur: &mut String, label_only: &mut bool, piece: &str, comma_before: bool| {
        if piece.is_empty() { return; }
        if *label_only {
            *cur = format!("{}{}", cur, piece.trim_start_matches(','));
            *label_only = false;
        } else if comma_before {
            cur.push(',');
            cur.push_str(piece.trim_start_matches(','));
        } else {
            cur.push_str(piece);
        }
    };
    for filter in filters {
        if filter.contains(';') {
            if !pending.is_empty() {
                let joined = pending.join(",");
                append_piece(&mut cur, &mut label_only, &joined, true);
                pending.clear();
            }
            let prefix = format!("fx3_{clip_idx}_{complex_idx}_");
            let fragment = filter.replace("fx3_", &prefix);
            append_piece(&mut cur, &mut label_only, &fragment, true);
            lines.push(cur);
            cur = format!("[{}out]", prefix);
            label_only = true;
            complex_idx += 1;
        } else {
            pending.push(filter.clone());
        }
    }
    if !pending.is_empty() {
        let joined = pending.join(",");
        append_piece(&mut cur, &mut label_only, &joined, true);
    }
    append_piece(&mut cur, &mut label_only, &tail, true);
    lines.push(cur);
    lines
}

fn compile_scripts(
    plan: &RenderPlan,
    media_root: &Path,
    effect_plan: Option<&EffectRenderPlan>,
) -> Result<CompiledScripts, MediaError> {
    // Deduplicate input files cleanly, mapping rel_path -> FFmpeg input index, and cache video dimensions.
    let mut path_to_idx: BTreeMap<String, usize> = BTreeMap::new();
    let mut input_paths: Vec<PathBuf> = Vec::new();
    let mut video_sources: BTreeMap<String, VideoSourceInfo> = BTreeMap::new();

    for seg in &plan.video_segments {
        if !path_to_idx.contains_key(&seg.rel_path) {
            let abs = resolve_safe_media_path(media_root, &seg.rel_path)?;
            let idx = input_paths.len();
            path_to_idx.insert(seg.rel_path.clone(), idx);
            let info = probe_media_file(&abs)
                .ok()
                .and_then(|p| {
                    p.video.map(|v| VideoSourceInfo {
                        width: v.width,
                        height: v.height,
                        r_frame_rate: Some(v.r_frame_rate),
                    })
                })
                .unwrap_or(VideoSourceInfo {
                    width: plan.width,
                    height: plan.height,
                    r_frame_rate: None,
                });
            video_sources.insert(seg.rel_path.clone(), info);
            input_paths.push(abs);
        }
    }
    for seg in &plan.overlay_segments {
        if !path_to_idx.contains_key(&seg.rel_path) {
            let abs = resolve_safe_media_path(media_root, &seg.rel_path)?;
            let idx = input_paths.len();
            path_to_idx.insert(seg.rel_path.clone(), idx);
            let info = probe_media_file(&abs)
                .ok()
                .and_then(|p| {
                    p.video.map(|v| VideoSourceInfo {
                        width: v.width,
                        height: v.height,
                        r_frame_rate: Some(v.r_frame_rate),
                    })
                })
                .unwrap_or(VideoSourceInfo {
                    width: plan.width,
                    height: plan.height,
                    r_frame_rate: None,
                });
            video_sources.insert(seg.rel_path.clone(), info);
            input_paths.push(abs);
        }
    }
    for seg in &plan.audio_segments {
        if !path_to_idx.contains_key(&seg.rel_path) {
            let abs = resolve_safe_media_path(media_root, &seg.rel_path)?;
            let idx = input_paths.len();
            path_to_idx.insert(seg.rel_path.clone(), idx);
            input_paths.push(abs);
        }
    }

    // 1. Audio graph -> produces `[aout]` stereo 48kHz PCM of exact length `plan.total_samples`.
    let audio_filter_script = if plan.audio_segments.is_empty() {
        format!(
            "anullsrc=channel_layout=stereo:sample_rate={},atrim=start_sample=0:end_sample={},asetpts=PTS-STARTPTS[aout]",
            plan.audio_sample_rate, plan.total_samples
        )
    } else if plan.direct_audio_passthrough {
        let seg = &plan.audio_segments[0];
        let idx = path_to_idx[&seg.rel_path];
        let audio_effect_stage = effect_plan
            .and_then(|ep| ep.audio_filters_for_clip(&seg.clip_id))
            .filter(|f| !f.is_empty())
            .map(|f| format!(",{}", f.join(",")))
            .unwrap_or_default();
        let fit_stage = format!(
            ",apad=whole_len={total},atrim=start_sample=0:end_sample={total}",
            total = plan.total_samples
        );
        format!(
            "[{idx}:a]aformat=sample_fmts=s16:sample_rates={}:channel_layouts=stereo,atrim=start_sample={}:end_sample={},asetpts=PTS-STARTPTS{audio_effect_stage}{fit_stage}[aout]",
            plan.audio_sample_rate, seg.src_start_sample, seg.src_end_sample
        )
    } else {
        let mut lines = Vec::new();
        let mut mix_labels = Vec::new();
        for (i, seg) in plan.audio_segments.iter().enumerate() {
            let idx = path_to_idx[&seg.rel_path];
            let label = format!("[a{i}]");
            let seg_samples = (seg.src_end_sample - seg.src_start_sample).max(0);
            let mut fade_filters = String::new();
            let fade_in = seg.fade_in_samples.clamp(0, seg_samples);
            if fade_in > 0 {
                fade_filters.push_str(&format!(",afade=t=in:ss=0:ns={fade_in}:curve=tri"));
            }
            let fade_out = seg.fade_out_samples.clamp(0, seg_samples);
            if fade_out > 0 {
                let start_s = (seg_samples - fade_out).max(0);
                fade_filters.push_str(&format!(
                    ",afade=t=out:ss={start_s}:ns={fade_out}:curve=tri"
                ));
            }
            let vol = if seg.gain_milli_db == 0 {
                String::new()
            } else {
                let db = (seg.gain_milli_db as f64) / 1000.0;
                format!(",volume={db}dB")
            };
            let audio_effect_stage = effect_plan
                .and_then(|ep| ep.audio_filters_for_clip(&seg.clip_id))
                .filter(|f| !f.is_empty())
                .map(|f| format!(",{}", f.join(",")))
                .unwrap_or_default();
            let fit_stage = format!(
                ",apad=whole_len={seg_samples},atrim=start_sample=0:end_sample={seg_samples}"
            );
            let delay = if seg.tl_start_sample > 0 {
                format!(",adelay={}S|{}S", seg.tl_start_sample, seg.tl_start_sample)
            } else {
                String::new()
            };
            lines.push(format!(
                "[{idx}:a]aformat=sample_fmts=s16:sample_rates={}:channel_layouts=stereo,atrim=start_sample={}:end_sample={},asetpts=PTS-STARTPTS{fade_filters}{vol}{audio_effect_stage}{fit_stage}{delay}{label}",
                plan.audio_sample_rate, seg.src_start_sample, seg.src_end_sample
            ));
            mix_labels.push(label);
        }
        let m = mix_labels.len();
        let mix_joined = mix_labels.join("");
        if m == 1 {
            lines.push(format!(
                "{mix_joined}apad=whole_len={},atrim=start_sample=0:end_sample={},asetpts=PTS-STARTPTS,aformat=sample_fmts=s16:sample_rates={}:channel_layouts=stereo[aout]",
                plan.total_samples, plan.total_samples, plan.audio_sample_rate
            ));
        } else {
            lines.push(format!(
                "{mix_joined}amix=inputs={m}:duration=longest:dropout_transition=0:normalize=0,apad=whole_len={},atrim=start_sample=0:end_sample={},asetpts=PTS-STARTPTS,aformat=sample_fmts=s16:sample_rates={}:channel_layouts=stereo[aout]",
                plan.total_samples, plan.total_samples, plan.audio_sample_rate
            ));
        }
        lines.join(";\n")
    };

    // 2. Video graph -> produces `[vout]` yuv420p bt709 of exact `plan.total_frames` frames.
    let overlap_video_transitions: Vec<&crate::effect_render::OverlapTransitionPlan> =
        effect_plan
            .map(|ep| {
                ep.overlap_transitions
                    .iter()
                    .filter(|t| t.kind == "video")
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
    let use_overlap_graph = effect_plan.is_some_and(|ep| ep.overlap_video_graph)
        || !overlap_video_transitions.is_empty();
    let mut vlines = Vec::new();
    let mut concat_labels = Vec::new();
    let mut overlap_stream_labels: Vec<String> = Vec::new();
    let mut tl_cursor: i64 = 0;

    for (i, seg) in plan.video_segments.iter().enumerate() {
        if !use_overlap_graph && seg.tl_start_frame > tl_cursor {
            let gap_frames = seg.tl_start_frame - tl_cursor;
            let gap_label = format!("[vgap{i}]");
            vlines.push(format!(
                "color=c=black:s={}x{}:r={}/{}:d={},setsar=1,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv{gap_label}",
                plan.width,
                plan.height,
                plan.fps.num,
                plan.fps.den,
                rational_seconds_str(gap_frames, plan.fps.num, plan.fps.den),
            ));
            concat_labels.push(gap_label);
        }

        let idx = path_to_idx[&seg.rel_path];
        let vlabel = format!("[v{i}]");
        let actual_src_fps = video_sources
            .get(&seg.rel_path)
            .and_then(|info| info.r_frame_rate);
        let sync_stage = video_sync_stage(
            seg.is_vfr,
            seg.src_start_unit,
            seg.src_end_unit,
            seg.src_unit_num_tb,
            seg.src_unit_den,
            seg.speed_num,
            seg.speed_den,
            plan.fps,
            actual_src_fps,
        );

        let expected_seg_frames = seg.tl_end_frame - seg.tl_start_frame;
        // Always pad-clone up to the segment's declared frame budget before trimming.
        // This covers source EOF / fps rounding shortages (and freeze_pad_frames) without
        // changing the frame count when the source already supplies enough frames.
        let tpad_stage = format!(",tpad=stop={expected_seg_frames}:stop_mode=clone");

        let transform_stage = if is_identity_transform(&seg.transform) {
            format!(
                "scale=w={}:h={}:force_original_aspect_ratio=decrease:flags=bicubic+accurate_rnd+bitexact,pad={}:{}:(ow-iw)/2:(oh-ih)/2:black",
                plan.width, plan.height, plan.width, plan.height
            )
        } else {
            let (src_w, src_h) = video_sources
                .get(&seg.rel_path)
                .map(|info| (info.width, info.height))
                .unwrap_or((plan.width, plan.height));
            let layout =
                compute_transform_layout(src_w, src_h, plan.width, plan.height, &seg.transform);
            if layout.offscreen {
                format!(
                    "scale=2:2,drawbox=0:0:iw:ih:black:t=fill,pad={}:{}:0:0:black",
                    plan.width, plan.height
                )
            } else {
                let mut stages = Vec::new();
                if layout.crop_x > 0
                    || layout.crop_y > 0
                    || layout.crop_w < src_w as i64
                    || layout.crop_h < src_h as i64
                {
                    stages.push(format!(
                        "crop={}:{}:{}:{}",
                        layout.crop_w, layout.crop_h, layout.crop_x, layout.crop_y
                    ));
                }
                stages.push(format!(
                    "scale=w={}:h={}:flags=bicubic+accurate_rnd+bitexact",
                    layout.scaled_w, layout.scaled_h
                ));
                if layout.vis_w < layout.scaled_w || layout.vis_h < layout.scaled_h {
                    stages.push(format!(
                        "crop={}:{}:{}:{}",
                        layout.vis_w, layout.vis_h, layout.vis_src_x, layout.vis_src_y
                    ));
                }
                if layout.vis_w < plan.width as i64 || layout.vis_h < plan.height as i64 {
                    stages.push(format!(
                        "pad={}:{}:{}:{}:black",
                        plan.width, plan.height, layout.vis_dst_x, layout.vis_dst_y
                    ));
                }
                stages.join(",")
            }
        };

        // Per-clip effect filters (color/style/chroma/sticker/text recipe).
        let effect_filters: Vec<String> = effect_plan
            .and_then(|ep| ep.filters_for_clip(&seg.clip_id))
            .map(|f| f.to_vec())
            .unwrap_or_default();
        if use_overlap_graph {
            // Incoming clip of an overlap transition fades its alpha over the
            // outgoing clip, matching the preview cross dissolve exactly.
            let alpha_stage = overlap_video_transitions
                .iter()
                .find(|t| t.incoming_clip_id == seg.clip_id)
                .map(|t| {
                    let local_start = (t.start_frame - seg.tl_start_frame).max(0);
                    let local_start_sec = rational_seconds_str(local_start, plan.fps.num, plan.fps.den);
                    let dur_sec = rational_seconds_str(t.duration_frames, plan.fps.num, plan.fps.den);
                    format!(",fade=t=in:st={local_start_sec}:d={dur_sec}:alpha=1")
                })
                .unwrap_or_default();
            let offset_stage = format!(
                ",setpts=PTS-STARTPTS+{}*{}/{}/TB",
                seg.tl_start_frame.max(0),
                plan.fps.den,
                plan.fps.num
            );
            let prefix = format!(
                "[{idx}:v]{sync_stage}{tpad_stage},trim=start_frame=0:end_frame={expected_seg_frames},setpts=PTS-STARTPTS,{transform_stage}"
            );
            let tail = format!(",setsar=1,format=rgba{alpha_stage}{offset_stage}{vlabel}");
            vlines.extend(clip_effect_chain_lines(prefix, &effect_filters, i, tail));
            overlap_stream_labels.push(vlabel);
        } else {
            let prefix = format!(
                "[{idx}:v]{sync_stage}{tpad_stage},trim=start_frame=0:end_frame={expected_seg_frames},setpts=PTS-STARTPTS,{transform_stage}"
            );
            let tail = format!(",setsar=1,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv{vlabel}");
            vlines.extend(clip_effect_chain_lines(prefix, &effect_filters, i, tail));
            concat_labels.push(vlabel);
        }
        tl_cursor = seg.tl_end_frame;
    }

    if !use_overlap_graph && tl_cursor < plan.total_frames {
        let gap_frames = plan.total_frames - tl_cursor;
        let tail_label = "[vtail]".to_string();
        vlines.push(format!(
            "color=c=black:s={}x{}:r={}/{}:d={},setsar=1,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv{tail_label}",
            plan.width,
            plan.height,
            plan.fps.num,
            plan.fps.den,
            rational_seconds_str(gap_frames, plan.fps.num, plan.fps.den),
        ));
        concat_labels.push(tail_label);
    }

    let effect_overlays: Vec<crate::effect_render::ClipTextOverlay> = effect_plan
        .map(|ep| ep.text_overlays.clone())
        .unwrap_or_default();
    let has_alpha_overlays = !plan.overlay_segments.is_empty();
    let base_out_label = if plan.subtitle_segments.is_empty()
        && effect_overlays.is_empty()
        && !has_alpha_overlays
    {
        "[vout]"
    } else {
        "[vbase]"
    };

    if use_overlap_graph {
        let bg_label = "[vbg]".to_string();
        vlines.push(format!(
            "color=c=black:s={}x{}:r={}/{}:d={},setsar=1,format=rgba,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv{bg_label}",
            plan.width,
            plan.height,
            plan.fps.num,
            plan.fps.den,
            rational_seconds_str(plan.total_frames, plan.fps.num, plan.fps.den),
        ));
        let mut cur = bg_label;
        for (i, label) in overlap_stream_labels.iter().enumerate() {
            let next = if i + 1 == overlap_stream_labels.len() {
                "[vovl]".to_string()
            } else {
                format!("[vovl{i}]")
            };
            vlines.push(format!(
                "{cur}{label}overlay=0:0:eof_action=pass:format=auto{next}"
            ));
            cur = next;
        }
        if overlap_stream_labels.is_empty() {
            cur = "[vbg]".to_string();
        }
        vlines.push(format!(
            "{cur}format=yuv420p,setsar=1,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv,trim=start_frame=0:end_frame={},setpts=PTS-STARTPTS{base_out_label}",
            plan.total_frames
        ));
    } else if concat_labels.len() == 1 {
        let only = concat_labels.pop().unwrap();
        vlines.push(format!(
            "{only}trim=start_frame=0:end_frame={},setpts=PTS-STARTPTS{base_out_label}",
            plan.total_frames
        ));
    } else {
        let n = concat_labels.len();
        let joined = concat_labels.join("");
        vlines.push(format!(
            "{joined}concat=n={n}:v=1:a=0,trim=start_frame=0:end_frame={},setpts=PTS-STARTPTS{base_out_label}",
            plan.total_frames
        ));
    }

    // Alpha overlay clips (generated transparent visualizer WebM): composite the
    // full-frame RGBA stream over the base video for the clip's timeline range.
    let mut alpha_base_label = "[vbase]".to_string();
    if has_alpha_overlays {
        let mut cur_label = "[vbase]".to_string();
        let total_overlays = plan.overlay_segments.len();
        for (i, seg) in plan.overlay_segments.iter().enumerate() {
            let idx = path_to_idx[&seg.rel_path];
            let ov_label = format!("[aov{i}]");
            let end_inclusive = (seg.tl_end_frame - 1).max(seg.tl_start_frame);
            let dur_frames = (seg.tl_end_frame - seg.tl_start_frame).max(1);
            let actual_src_fps = video_sources
                .get(&seg.rel_path)
                .and_then(|info| info.r_frame_rate);
            let sync_stage = alpha_overlay_sync_stage(seg, plan.fps, actual_src_fps);
            vlines.push(format!(
                "[{idx}:v]{sync_stage},tpad=stop={dur_frames}:stop_mode=clone,trim=start_frame=0:end_frame={dur_frames},setpts=PTS-STARTPTS+{}*{}/{}/TB,scale=w={}:h={}:flags=bilinear,format=rgba{ov_label}",
                seg.tl_start_frame.max(0),
                plan.fps.den,
                plan.fps.num,
                plan.width,
                plan.height,
            ));
            let next_label = if i + 1 == total_overlays {
                "[vovl]".to_string()
            } else {
                format!("[vovl{i}]")
            };
            vlines.push(format!(
                "{cur_label}{ov_label}overlay=0:0:enable='between(n,{},{})':eof_action=pass:format=auto{next_label}",
                seg.tl_start_frame, end_inclusive
            ));
            cur_label = next_label;
        }
        let alpha_final_label = if plan.subtitle_segments.is_empty() && effect_overlays.is_empty() {
            "[vout]".to_string()
        } else {
            "[vovlbase]".to_string()
        };
        vlines.push(format!(
            "{cur_label}format=yuv420p,setsar=1,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv,trim=start_frame=0:end_frame={},setpts=PTS-STARTPTS{alpha_final_label}",
            plan.total_frames
        ));
        alpha_base_label = alpha_final_label;
    }

    // PT01 title plate overlays: one raw RGBA video input per active plate.
    // The RGBA frames are produced by the exact shared preview/output function.
    let title_plates: Vec<crate::title_plate::TitlePlatePlate> = effect_plan
        .map(|ep| ep.title_plates.clone())
        .unwrap_or_default();
    let png_overlay_count = plan.subtitle_segments.len() + effect_overlays.len();
    let mut title_plate_overlays: Vec<CompiledTitlePlateOverlay> = Vec::new();
    for plate in title_plates.iter() {
        if !plate.enabled || plate.animation.duration_frames <= 0 {
            continue;
        }
        let start = plate.animation.start_frame.max(0);
        let end = plate
            .animation_end_frame_exclusive()
            .min(plan.total_frames);
        if end <= start {
            continue;
        }
        let input_index = input_paths.len() + 1 + png_overlay_count + title_plate_overlays.len();
        title_plate_overlays.push(CompiledTitlePlateOverlay {
            plate: plate.clone(),
            start_frame: start,
            end_frame_exclusive: end,
            input_index,
        });
    }

    // PNG overlays: subtitles first, then effect text/sticker overlays.
    // Input indices follow the media inputs + the WAV input (+1).
    let mut subtitle_overlays =
        Vec::with_capacity(plan.subtitle_segments.len() + effect_overlays.len());
    if !plan.subtitle_segments.is_empty() || !effect_overlays.is_empty() {
        let mut cur_label = alpha_base_label.clone();
        let total_overlays = plan.subtitle_segments.len() + effect_overlays.len();
        let mut overlay_idx = 0usize;
        for sub in plan.subtitle_segments.iter() {
            let sub_style =
                subtitle_style_for_text_clip(plan.width, plan.height, sub.style.as_ref());
            let raster =
                rasterize_subtitle_png_with_style(&sub.text, plan.width, plan.height, &sub_style)
                    .map_err(MediaError::ProbeParse)?;
            let sub_input_idx = input_paths.len() + 1 + overlay_idx;
            let end_inclusive = (sub.tl_end_frame - 1).max(sub.tl_start_frame);
            let next_label = if overlay_idx + 1 == total_overlays {
                "[vout_sub]".to_string()
            } else {
                format!("[vsub_{overlay_idx}]")
            };
            vlines.push(format!(
                "{cur_label}[{sub_input_idx}:v]overlay=0:0:enable='between(n,{},{})':eof_action=repeat:format=yuv420{next_label}",
                sub.tl_start_frame, end_inclusive
            ));
            subtitle_overlays.push(CompiledSubtitleOverlay {
                png_bytes: raster.png_bytes,
            });
            cur_label = next_label;
            overlay_idx += 1;
        }
        for ov in effect_overlays.iter() {
            // Overlay spans the clip's timeline range.
            let seg = plan
                .video_segments
                .iter()
                .find(|seg| seg.clip_id == ov.clip_id);
            let (start_f, end_f) = match seg {
                Some(seg) => (seg.tl_start_frame, (seg.tl_end_frame - 1).max(seg.tl_start_frame)),
                None => (0, (plan.total_frames - 1).max(0)),
            };
            let raster = rasterize_subtitle_png(&ov.text, plan.width, plan.height)
                .map_err(MediaError::ProbeParse)?;
            let sub_input_idx = input_paths.len() + 1 + overlay_idx;
            let next_label = if overlay_idx + 1 == total_overlays {
                "[vout_sub]".to_string()
            } else {
                format!("[vsub_{overlay_idx}]")
            };
            vlines.push(format!(
                "{cur_label}[{sub_input_idx}:v]overlay=0:0:enable='between(n,{start_f},{end_f})':eof_action=repeat:format=yuv420{next_label}"
            ));
            subtitle_overlays.push(CompiledSubtitleOverlay {
                png_bytes: raster.png_bytes,
            });
            cur_label = next_label;
            overlay_idx += 1;
        }
        vlines.push(format!(
            "{cur_label}setsar=1,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv,trim=start_frame=0:end_frame={},setpts=PTS-STARTPTS[vout]",
            plan.total_frames
        ));
    }

    // Title plate RGBA overlays: same RGBA bytes as preview, half-open frame interval.
    if !title_plate_overlays.is_empty() {
        if let Some(last) = vlines.iter_mut().rev().find(|l| l.ends_with("[vout]")) {
            let trimmed = last.trim_end_matches("[vout]").to_string();
            *last = format!("{trimmed}[vtpbase]");
        }
        let mut cur = "[vtpbase]".to_string();
        for (i, ov) in title_plate_overlays.iter().enumerate() {
            let end_inclusive = (ov.end_frame_exclusive - 1).max(ov.start_frame);
            let ov_label = format!("[tpraw_{i}]");
            let next_label = if i + 1 == title_plate_overlays.len() {
                "[vtpovl]".to_string()
            } else {
                format!("[vtp_{i}]")
            };
            vlines.push(format!(
                "[{}:v]setpts=PTS-STARTPTS+{}*{}/{}/TB,format=rgba{ov_label}",
                ov.input_index, ov.start_frame, plan.fps.den, plan.fps.num,
            ));
            vlines.push(format!(
                "{cur}{ov_label}overlay=0:0:enable='between(n,{},{})':eof_action=pass:format=auto{next_label}",
                ov.start_frame, end_inclusive
            ));
            cur = next_label;
        }
        vlines.push(format!(
            "{cur}format=yuv420p,setsar=1,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv,trim=start_frame=0:end_frame={},setpts=PTS-STARTPTS[vout]",
            plan.total_frames
        ));
    }

    // Export-settings output stage (resolution/aspect/fps) after concat.
    if let Some(ep) = effect_plan {
        // Rename the current [vout] producer to [vfx], then scale/fps to [vout].
        if let Some(last) = vlines.iter_mut().rev().find(|l| l.ends_with("[vout]")) {
            let trimmed = last.trim_end_matches("[vout]").to_string();
            *last = format!("{trimmed}[vfx]");
            vlines.push(format!("[vfx]{},format=yuv420p[vout]", ep.output_filter));
        }
    }

    Ok(CompiledScripts {
        input_paths,
        subtitle_overlays,
        title_plate_overlays,
        audio_filter_script,
        video_filter_script: vlines.join(";\n"),
    })
}

fn verify_sources_unchanged(expected_hashes: &BTreeMap<PathBuf, String>) -> Result<(), MediaError> {
    for (abs_path, expected) in expected_hashes {
        if !abs_path.exists() {
            return Err(MediaError::SourceChanged(format!(
                "source vanished during render: {}",
                abs_path.display()
            )));
        }
        let actual = hash_file_streaming(abs_path)?;
        if montacut_ir::normalize_content_hash(&actual)
            != montacut_ir::normalize_content_hash(expected)
        {
            return Err(MediaError::SourceChanged(format!(
                "source modified during render: {} (expected {}, got {})",
                abs_path.display(),
                expected,
                actual
            )));
        }
    }
    Ok(())
}

/// Renders a validated `Project` locally to both `out_mp4` and `out_wav` atomically.
pub fn render_project_local(
    project: &Project,
    media_root: &Path,
    out_mp4: &Path,
    out_wav: &Path,
    out_recipe: Option<&Path>,
    options: RenderOptions,
) -> Result<RenderArtifact, MediaError> {
    let recipe = build_render_recipe(project)?;
    let project_effect_plan = crate::effect_render::build_project_effect_render_plan(project);
    execute_render(
        project,
        &recipe,
        media_root,
        out_mp4,
        out_wav,
        out_recipe,
        options,
        project_effect_plan.as_ref(),
    )
}

/// Renders with an effect/export-settings plan (UI or AI recipe JSON).
/// `None`-equivalent behavior is `render_project_local`; with a plan, per-clip
/// effect filters and the output resolution/fps/bitrate/container apply.
#[allow(clippy::too_many_arguments)]
pub fn render_project_local_with_effects(
    project: &Project,
    media_root: &Path,
    out_mp4: &Path,
    out_wav: &Path,
    out_recipe: Option<&Path>,
    options: RenderOptions,
    effect_plan: Option<&EffectRenderPlan>,
) -> Result<RenderArtifact, MediaError> {
    let recipe = build_render_recipe(project)?;
    let project_effect_plan;
    let mut patched_plan = None;
    let effective_plan = match effect_plan {
        Some(plan) if project.timeline.overlap_mode && !plan.overlap_video_graph => {
            let mut p = plan.clone();
            p.overlap_video_graph = true;
            patched_plan = Some(p);
            patched_plan.as_ref()
        }
        Some(plan) => Some(plan),
        None => {
            project_effect_plan = crate::effect_render::build_project_effect_render_plan(project);
            project_effect_plan.as_ref()
        }
    };
    execute_render(
        project,
        &recipe,
        media_root,
        out_mp4,
        out_wav,
        out_recipe,
        options,
        effective_plan,
    )
}

/// Replays a previously saved `RenderRecipe` offline without needing an AI solver or edit session.
/// Rejects tampered `recipe_hash`, mismatching `project`, missing/tampered files, or forbidden audio.
pub fn replay_recipe_local(
    project: &Project,
    recipe: &RenderRecipe,
    media_root: &Path,
    out_mp4: &Path,
    out_wav: &Path,
    options: RenderOptions,
) -> Result<RenderArtifact, MediaError> {
    let computed = recipe_hash(recipe)?;
    if computed != recipe.recipe_hash {
        return Err(MediaError::RecipeMismatch(format!(
            "recipe_hash '{}' does not match canonical hash '{}'",
            recipe.recipe_hash, computed
        )));
    }
    execute_render(project, recipe, media_root, out_mp4, out_wav, None, options, None)
}

#[allow(clippy::too_many_arguments)]
fn execute_render(
    project: &Project,
    recipe: &RenderRecipe,
    media_root: &Path,
    out_mp4: &Path,
    out_wav: &Path,
    out_recipe: Option<&Path>,
    options: RenderOptions,
    effect_plan: Option<&EffectRenderPlan>,
) -> Result<RenderArtifact, MediaError> {
    if crate::render_cancel_requested() {
        return Err(MediaError::Io("render cancelled".into()));
    }
    let plan = build_render_plan(project, recipe, media_root, options.compare_mode)?;
    let scripts = compile_scripts(&plan, media_root, effect_plan)?;
    let hw_backend = match options.compare_mode {
        CompareMode::HwDecodeExact => {
            let available = probe_available_encoders()?;
            Some(select_hw_encoder(std::env::consts::OS, &available)?)
        }
        CompareMode::SwBitExact => None,
    };

    // Record pre-render source SHA-256 snapshot for SOURCE_CHANGED detection.
    let mut source_hashes: BTreeMap<PathBuf, String> = BTreeMap::new();
    for seg in &plan.video_segments {
        let abs = resolve_safe_media_path(media_root, &seg.rel_path)?;
        source_hashes.insert(
            abs,
            montacut_ir::normalize_content_hash(&seg.source_sha256).to_string(),
        );
    }
    for seg in &plan.overlay_segments {
        let abs = resolve_safe_media_path(media_root, &seg.rel_path)?;
        source_hashes.insert(
            abs,
            montacut_ir::normalize_content_hash(&seg.source_sha256).to_string(),
        );
    }
    for seg in &plan.audio_segments {
        let abs = resolve_safe_media_path(media_root, &seg.rel_path)?;
        source_hashes.insert(
            abs,
            montacut_ir::normalize_content_hash(&seg.source_sha256).to_string(),
        );
    }

    let wav_parent = out_wav
        .parent()
        .ok_or_else(|| MediaError::Io("out_wav has no parent".into()))?;
    let mp4_parent = out_mp4
        .parent()
        .ok_or_else(|| MediaError::Io("out_mp4 has no parent".into()))?;
    fs::create_dir_all(wav_parent)?;
    fs::create_dir_all(mp4_parent)?;

    let tmp_wav = unique_tmp_path(out_wav, "")?;
    let tmp_mp4 = unique_tmp_path(out_mp4, "")?;
    let mut sub_tmp_paths: Vec<PathBuf> = Vec::with_capacity(scripts.subtitle_overlays.len());
    for (i, _) in scripts.subtitle_overlays.iter().enumerate() {
        sub_tmp_paths.push(unique_tmp_path(out_mp4, &format!(".sub{i}.png"))?);
    }
    let mut title_tmp_paths: Vec<PathBuf> =
        Vec::with_capacity(scripts.title_plate_overlays.len());
    for (i, _) in scripts.title_plate_overlays.iter().enumerate() {
        title_tmp_paths.push(unique_tmp_path(out_mp4, &format!(".tp{i}.rgba"))?);
    }

    let cleanup = || {
        let _ = fs::remove_file(&tmp_wav);
        let _ = fs::remove_file(&tmp_mp4);
        for p in &sub_tmp_paths {
            let _ = fs::remove_file(p);
        }
        for p in &title_tmp_paths {
            let _ = fs::remove_file(p);
        }
    };
    cleanup();

    // Step A: render deterministic lossless WAV first (`pcm_s16le`, 48kHz, stereo, bitexact).
    let mut wav_args: Vec<String> = vec![
        "-y".into(),
        "-v".into(),
        "error".into(),
        "-protocol_whitelist".into(),
        "file,pipe".into(),
    ];
    for p in &scripts.input_paths {
        if p.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("webm")) {
            wav_args.push("-c:v".into());
            wav_args.push("libvpx-vp9".into());
        }
        wav_args.push("-i".into());
        wav_args.push(p.to_string_lossy().into_owned());
    }
    wav_args.extend([
        "-filter_complex".into(),
        scripts.audio_filter_script,
        "-map".into(),
        "[aout]".into(),
        "-vn".into(),
        "-c:a".into(),
        "pcm_s16le".into(),
        "-ar".into(),
        plan.audio_sample_rate.to_string(),
        "-ac".into(),
        "2".into(),
        "-fflags".into(),
        "+bitexact".into(),
        "-flags:a".into(),
        "+bitexact".into(),
        "-map_metadata".into(),
        "-1".into(),
        "-threads".into(),
        "1".into(),
        "-f".into(),
        "wav".into(),
        tmp_wav.to_string_lossy().into_owned(),
    ]);

    let wav_refs: Vec<&str> = wav_args.iter().map(|s| s.as_str()).collect();
    if let Err(e) = run_tool("ffmpeg", &wav_refs) {
        cleanup();
        return Err(e);
    }
    if crate::render_cancel_requested() {
        cleanup();
        return Err(MediaError::Io("render cancelled".into()));
    }

    // Step B: materialize the exact shared RGBA overlay frames for title plates.
    // Preview and output both call `render_title_plate_frame_rgba()`.
    let mut title_plate_render_report: Vec<serde_json::Value> = Vec::new();
    if !scripts.title_plate_overlays.is_empty() {
        for (i, ov) in scripts.title_plate_overlays.iter().enumerate() {
            let file = match fs::File::create(&title_tmp_paths[i]) {
                Ok(f) => f,
                Err(e) => {
                    cleanup();
                    return Err(MediaError::Io(format!("create title plate raw rgba: {e}")));
                }
            };
            let mut writer = std::io::BufWriter::new(file);
            let mut hashes = Vec::new();
            for frame_idx in ov.start_frame..ov.end_frame_exclusive {
                let frame = crate::title_plate::render_title_plate_frame_rgba(
                    &ov.plate,
                    frame_idx,
                    plan.width,
                    plan.height,
                    plan.fps,
                )
                .map_err(MediaError::ProbeParse)?;
                use std::io::Write as _;
                if let Err(e) = writer.write_all(&frame.rgba) {
                    cleanup();
                    return Err(MediaError::Io(format!("write title plate raw rgba: {e}")));
                }
                hashes.push(serde_json::to_value(
                    crate::title_plate::frame_hash_only(&frame),
                )
                .unwrap_or(serde_json::Value::Null));
            }
            use std::io::Write as _;
            if let Err(e) = writer.flush() {
                cleanup();
                return Err(MediaError::Io(format!("flush title plate raw rgba: {e}")));
            }
            title_plate_render_report.push(serde_json::json!({
                "id": ov.plate.id,
                "templateId": ov.plate.template_id,
                "startFrame": ov.start_frame,
                "endFrameExclusive": ov.end_frame_exclusive,
                "inputIndex": ov.input_index,
                "frames": hashes,
            }));
        }
    }

    // Step B2: render MP4 combining video filter graph `[vout]` with finalized lossless WAV audio input.
    let wav_input_idx = scripts.input_paths.len();
    let mut mp4_args: Vec<String> = vec![
        "-y".into(),
        "-v".into(),
        "error".into(),
        "-protocol_whitelist".into(),
        "file,pipe".into(),
    ];
    for p in &scripts.input_paths {
        if p.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("webm")) {
            mp4_args.push("-c:v".into());
            mp4_args.push("libvpx-vp9".into());
        }
        mp4_args.push("-i".into());
        mp4_args.push(p.to_string_lossy().into_owned());
    }
    mp4_args.push("-i".into());
    mp4_args.push(tmp_wav.to_string_lossy().into_owned());
    for (idx, sub_ov) in scripts.subtitle_overlays.iter().enumerate() {
        let sub_path = &sub_tmp_paths[idx];
        if let Err(e) = fs::write(sub_path, &sub_ov.png_bytes) {
            cleanup();
            return Err(MediaError::Io(format!("write subtitle temp png: {e}")));
        }
        mp4_args.push("-i".into());
        mp4_args.push(sub_path.to_string_lossy().into_owned());
    }
    for (idx, _ov) in scripts.title_plate_overlays.iter().enumerate() {
        mp4_args.extend([
            "-f".into(),
            "rawvideo".into(),
            "-pixel_format".into(),
            "rgba".into(),
            "-video_size".into(),
            format!("{}x{}", plan.width, plan.height),
            "-framerate".into(),
            format!("{}/{}", plan.fps.num, plan.fps.den),
            "-i".into(),
            title_tmp_paths[idx].to_string_lossy().into_owned(),
        ]);
    }

    mp4_args.extend([
        "-filter_complex".into(),
        scripts.video_filter_script,
        "-map".into(),
        "[vout]".into(),
        "-map".into(),
        format!("{wav_input_idx}:a:0"),
    ]);

    match options.compare_mode {
        CompareMode::SwBitExact => {
            for arg in CodecBackend::SwLibx264BitExact.ffmpeg_args() {
                mp4_args.push(arg.to_string());
            }
            mp4_args.extend([
                "-preset".into(),
                options.preset.as_str().into(),
                "-crf".into(),
                "18".into(),
                "-profile:v".into(),
                "high".into(),
                "-level".into(),
                "4.1".into(),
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
                "-threads".into(),
                "1".into(),
                "-x264-params".into(),
                "threads=1:lookahead-threads=1:sliced-threads=0".into(),
                "-flags:v".into(),
                "+bitexact".into(),
            ]);
        }
        CompareMode::HwDecodeExact => {
            let backend = hw_backend.expect("HwDecodeExact backend resolved before render");
            for arg in backend.ffmpeg_args() {
                mp4_args.push(arg.to_string());
            }
            mp4_args.extend([
                "-profile:v".into(),
                "high".into(),
                "-b:v".into(),
                "8M".into(),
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
            ]);
        }
    }

    mp4_args.extend([
        "-c:a".into(),
        "aac".into(),
        "-b:a".into(),
        "192k".into(),
        "-ar".into(),
        plan.audio_sample_rate.to_string(),
        "-ac".into(),
        "2".into(),
        "-fflags".into(),
        "+bitexact".into(),
        "-flags:a".into(),
        "+bitexact".into(),
        "-map_metadata".into(),
        "-1".into(),
    ]);
    // Export settings (fps/bitrate/container) when a plan is present;
    // canonical bitexact defaults otherwise.
    match effect_plan {
        Some(ep) => {
            for arg in &ep.encode_args {
                mp4_args.push(arg.clone());
            }
        }
        None => {
            mp4_args.extend([
                "-movflags".into(),
                "+faststart".into(),
                "-f".into(),
                "mp4".into(),
            ]);
        }
    }
    mp4_args.push(tmp_mp4.to_string_lossy().into_owned());

    let mp4_refs: Vec<&str> = mp4_args.iter().map(|s| s.as_str()).collect();
    if let Err(e) = run_tool("ffmpeg", &mp4_refs) {
        cleanup();
        return Err(e);
    }
    if crate::render_cancel_requested() {
        cleanup();
        return Err(MediaError::Io("render cancelled".into()));
    }

    // Check outputs are non-empty and sources did not mutate mid-render.
    if fs::metadata(&tmp_wav).map(|m| m.len()).unwrap_or(0) == 0
        || fs::metadata(&tmp_mp4).map(|m| m.len()).unwrap_or(0) == 0
    {
        cleanup();
        return Err(MediaError::VerifyMismatch(
            "render produced empty output file".into(),
        ));
    }
    if let Err(e) = verify_sources_unchanged(&source_hashes) {
        cleanup();
        return Err(e);
    }

    commit_temp_file(&tmp_wav, out_wav)?;
    commit_temp_file(&tmp_mp4, out_mp4)?;
    for p in &sub_tmp_paths {
        let _ = fs::remove_file(p);
    }
    for p in &title_tmp_paths {
        let _ = fs::remove_file(p);
    }
    if !title_plate_render_report.is_empty() {
        let sidecar_path = out_mp4.with_extension("titleplate.json");
        let output_fps = effect_plan
            .map(|ep| (ep.fps_num.max(1), ep.fps_den.max(1)))
            .unwrap_or((plan.fps.num, plan.fps.den));
        let report = serde_json::json!({
            "schema": crate::title_plate::TITLE_PLATE_RENDER_SCHEMA,
            "canvas": {"width": plan.width, "height": plan.height},
            "fps": {"num": plan.fps.num, "den": plan.fps.den},
            "outputFps": {"num": output_fps.0, "den": output_fps.1},
            "overlays": title_plate_render_report,
        });
        let bytes = serde_json::to_vec_pretty(&report)
            .map_err(|e| MediaError::Io(format!("serialize titleplate sidecar: {e}")))?;
        atomic_write_bytes(&sidecar_path, &bytes)?;
    }

    let wav_sha256 = hash_file_streaming(out_wav)?;
    let mp4_sha256 = hash_file_streaming(out_mp4)?;

    if let Some(recipe_path) = out_recipe {
        let bytes = serde_json::to_vec_pretty(recipe)
            .map_err(|e| MediaError::Io(format!("serialize recipe: {e}")))?;
        atomic_write_bytes(recipe_path, &bytes)?;
    }

    Ok(RenderArtifact {
        out_mp4: out_mp4.to_path_buf(),
        out_wav: out_wav.to_path_buf(),
        out_recipe: out_recipe.map(|p| p.to_path_buf()),
        mp4_sha256,
        wav_sha256,
        recipe_hash: recipe.recipe_hash.clone(),
        compare_mode: options.compare_mode,
        plan,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verify_sources_unchanged_normalizes_prefix_but_detects_changes() {
        let path = std::env::temp_dir().join(format!(
            "montacut-verify-sources-{}-{}.bin",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::write(&path, b"original-source-bytes").unwrap();
        let digest = hash_file_streaming(&path).unwrap();
        let mut expected = BTreeMap::new();
        expected.insert(path.clone(), format!("sha256:{digest}"));
        verify_sources_unchanged(&expected).expect("prefixed same digest must pass");

        fs::write(&path, b"changed-source-bytes!").unwrap();
        let err = verify_sources_unchanged(&expected)
            .expect_err("changed source must still fail with SOURCE_CHANGED");
        assert!(matches!(err, MediaError::SourceChanged(_)), "got {err:?}");
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn sync_stage_maps_source_window_to_actual_24fps_grid() {
        let seq = Fps { num: 30, den: 1 };
        let src24 = Some(Fps { num: 24, den: 1 });
        // 99..198 on a 30fps asset grid = 3.3..6.6s -> frames 79..158 on a 24fps source.
        let stage = video_sync_stage(false, 99, 198, 30, 1, 1, 1, seq, src24);
        assert_eq!(
            stage,
            "trim=start_frame=79:end_frame=158,setpts=PTS-STARTPTS,fps=30/1:round=up"
        );
    }

    #[test]
    fn alpha_overlay_sync_stage_honours_trimmed_source_window() {
        let seg = VideoSegmentPlan {
            clip_id: "clp_vis".into(),
            track_id: "trk_visualizer".into(),
            asset_id: "ast_vis".into(),
            rel_path: "visualizer/vis.webm".into(),
            source_sha256: "sha256:00".into(),
            is_vfr: false,
            tl_start_frame: 30,
            tl_end_frame: 90,
            src_start_unit: 30,
            src_end_unit: 90,
            src_unit_num_tb: 30,
            src_unit_den: 1,
            speed_num: 1,
            speed_den: 1,
            freeze_pad_frames: 0,
            transform: montacut_ir::model::Transform::identity(),
        };
        let stage = alpha_overlay_sync_stage(&seg, Fps { num: 30, den: 1 }, Some(Fps { num: 30, den: 1 }));
        assert!(
            stage.contains("trim=start_frame=30:end_frame=90"),
            "trimmed overlay must start at its clip source offset, got {stage}"
        );
    }

    #[test]
    fn sync_stage_keeps_frame_trim_when_source_matches_sequence_grid() {
        let seq = Fps { num: 30, den: 1 };
        let src30 = Some(Fps { num: 30, den: 1 });
        let stage = video_sync_stage(false, 0, 198, 30, 1, 1, 1, seq, src30);
        assert_eq!(
            stage,
            "trim=start_frame=0:end_frame=198,setpts=PTS-STARTPTS,fps=30/1:round=up"
        );
    }

    #[test]
    fn sync_stage_handles_cross_fps_speed_short_clip_and_vfr() {
        let seq = Fps { num: 30, den: 1 };
        let src24 = Some(Fps { num: 24, den: 1 });
        let stage = video_sync_stage(false, 0, 158, 24, 1, 2, 1, seq, src24);
        assert_eq!(
            stage,
            "trim=start_frame=0:end_frame=158,setpts=(1/2)*(PTS-STARTPTS),fps=30/1:round=up"
        );
        // A single 30fps timeline frame still needs one decoded source frame.
        let short = video_sync_stage(false, 0, 1, 30, 1, 1, 1, seq, src24);
        assert_eq!(
            short,
            "trim=start_frame=0:end_frame=1,setpts=PTS-STARTPTS,fps=30/1:round=up"
        );
        let vfr = video_sync_stage(true, 10, 40, 30, 1, 1, 1, seq, src24);
        assert_eq!(
            vfr,
            "fps=30/1:round=up,trim=start_frame=10:end_frame=40,setpts=PTS-STARTPTS"
        );
    }
}
