//! Deterministic `RenderRecipe` builder, external `RenderPlan`, and mandatory pre-render gates.

use crate::probe::hash_file_streaming;
use crate::subtitle_png::try_resolve_subtitle_font_info_for_family;
use crate::{MediaError, detect_tool_versions, resolve_safe_media_path};
use montacut_core::command::{empty_detail, make_diagnostic};
use montacut_ir::canon::recipe_hash;
use montacut_ir::framemap::is_audio_kind;
use montacut_ir::model::{
    AssetStatus, ConflictCode, DiagnosticEnvelope, EffectKind, MediaAsset, MediaKind, MixNode,
    PoolStatus, Project, RecipeAsset, RecipeBoundary, RecipeFont, RenderRecipe, TrackKind,
    Transform, TransitionKind,
};
use montacut_ir::time::Fps;
use montacut_ir::validate::{ViolationKind, validate_project, validate_recipe};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::SystemTime;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CompareMode {
    SwBitExact,
    HwDecodeExact,
}

impl CompareMode {
    pub fn as_str(&self) -> &'static str {
        match self {
            CompareMode::SwBitExact => "sw-bitexact",
            CompareMode::HwDecodeExact => "hw-decode-exact",
        }
    }

    pub fn parse(s: &str) -> Result<Self, MediaError> {
        match s {
            "sw-bitexact" | "sw_bitexact" => Ok(CompareMode::SwBitExact),
            "hw-decode-exact" | "hw_decode_exact" => Ok(CompareMode::HwDecodeExact),
            other => Err(MediaError::ProbeParse(format!(
                "unknown compare mode '{other}' (expected sw-bitexact or hw-decode-exact)"
            ))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RenderProfile {
    SwStrict1,
    HwDecode1,
}

impl From<CompareMode> for RenderProfile {
    fn from(m: CompareMode) -> Self {
        match m {
            CompareMode::SwBitExact => RenderProfile::SwStrict1,
            CompareMode::HwDecodeExact => RenderProfile::HwDecode1,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VideoSegmentPlan {
    pub clip_id: String,
    pub track_id: String,
    pub asset_id: String,
    pub rel_path: String,
    pub source_sha256: String,
    pub is_vfr: bool,
    pub tl_start_frame: i64,
    pub tl_end_frame: i64,
    pub src_start_unit: i64,
    pub src_end_unit: i64,
    pub src_unit_num_tb: u32,
    pub src_unit_den: u32,
    pub speed_num: i64,
    pub speed_den: u32,
    pub freeze_pad_frames: u32,
    pub transform: Transform,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AudioSegmentPlan {
    pub clip_id: String,
    pub track_id: String,
    pub track_kind: TrackKind,
    pub asset_id: String,
    pub rel_path: String,
    pub source_sha256: String,
    pub tl_start_sample: i64,
    pub tl_end_sample: i64,
    pub src_start_sample: i64,
    pub src_end_sample: i64,
    pub gain_milli_db: i64,
    pub fade_in_samples: i64,
    pub fade_out_samples: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SubtitleSegmentPlan {
    pub subtitle_id: String,
    pub track_id: String,
    pub tl_start_frame: i64,
    pub tl_end_frame: i64,
    pub text: String,
    pub language: String,
    pub font_sha256: Option<String>,
    pub style: Option<montacut_ir::model::TextClipStyle>,
}

/// Deterministic integer video transform layout shared by FFmpeg export and desktop preview.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct TransformLayout {
    pub is_identity: bool,
    pub crop_x: i64,
    pub crop_y: i64,
    pub crop_w: i64,
    pub crop_h: i64,
    pub scaled_w: i64,
    pub scaled_h: i64,
    pub dst_x: i64,
    pub dst_y: i64,
    pub vis_src_x: i64,
    pub vis_src_y: i64,
    pub vis_w: i64,
    pub vis_h: i64,
    pub vis_dst_x: i64,
    pub vis_dst_y: i64,
    pub offscreen: bool,
}

pub fn is_identity_transform(t: &Transform) -> bool {
    t.x_micro == 0
        && t.y_micro == 0
        && t.scale_x_micro == 1_000_000
        && t.scale_y_micro == 1_000_000
        && t.crop.top_micro == 0
        && t.crop.right_micro == 0
        && t.crop.bottom_micro == 0
        && t.crop.left_micro == 0
        && t.opacity_micro == 1_000_000
        && t.keyframes.is_empty()
}

pub fn compute_transform_layout(
    src_w: u32,
    src_h: u32,
    canvas_w: u32,
    canvas_h: u32,
    t: &Transform,
) -> TransformLayout {
    let sw = src_w.max(2) as i64;
    let sh = src_h.max(2) as i64;
    let cw = canvas_w.max(2) as i64;
    let ch = canvas_h.max(2) as i64;
    let identity = is_identity_transform(t);

    let crop_x = ((sw as i128 * t.crop.left_micro.max(0) as i128) / 1_000_000) as i64;
    let crop_y = ((sh as i128 * t.crop.top_micro.max(0) as i128) / 1_000_000) as i64;
    let crop_r = ((sw as i128 * t.crop.right_micro.max(0) as i128) / 1_000_000) as i64;
    let crop_b = ((sh as i128 * t.crop.bottom_micro.max(0) as i128) / 1_000_000) as i64;
    let crop_w = (sw - crop_x - crop_r).clamp(2, sw);
    let crop_h = (sh - crop_y - crop_b).clamp(2, sh);

    let (base_w, base_h) = if crop_w * ch > cw * crop_h {
        let h = ((cw * crop_h + crop_w / 2) / crop_w).max(2);
        (cw, h)
    } else {
        let w = ((ch * crop_w + crop_h / 2) / crop_h).max(2);
        (w, ch)
    };

    let scaled_w = (((base_w as i128 * t.scale_x_micro.max(1) as i128) + 500_000) / 1_000_000)
        .max(2) as i64;
    let scaled_h = (((base_h as i128 * t.scale_y_micro.max(1) as i128) + 500_000) / 1_000_000)
        .max(2) as i64;

    let off_x = ((cw as i128 * t.x_micro as i128) / 1_000_000) as i64;
    let off_y = ((ch as i128 * t.y_micro as i128) / 1_000_000) as i64;
    let dst_x = (cw - scaled_w) / 2 + off_x;
    let dst_y = (ch - scaled_h) / 2 + off_y;

    let x0 = dst_x.max(0);
    let y0 = dst_y.max(0);
    let x1 = (dst_x + scaled_w).min(cw);
    let y1 = (dst_y + scaled_h).min(ch);
    let offscreen = x1 <= x0 || y1 <= y0;

    let (vis_src_x, vis_src_y, vis_w, vis_h, vis_dst_x, vis_dst_y) = if offscreen {
        (0, 0, 0, 0, 0, 0)
    } else {
        (x0 - dst_x, y0 - dst_y, x1 - x0, y1 - y0, x0, y0)
    };

    TransformLayout {
        is_identity: identity,
        crop_x,
        crop_y,
        crop_w,
        crop_h,
        scaled_w,
        scaled_h,
        dst_x,
        dst_y,
        vis_src_x,
        vis_src_y,
        vis_w,
        vis_h,
        vis_dst_x,
        vis_dst_y,
        offscreen,
    }
}

/// Execution plan derived from a validated `Project` + `RenderRecipe`.
/// Kept outside IR `RenderRecipe` (`#[serde(deny_unknown_fields)]`) so IR schema remains intact.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RenderPlan {
    pub project_id: String,
    pub confirmed_rev: i64,
    pub recipe_hash: String,
    pub profile: RenderProfile,
    pub compare_mode: CompareMode,
    pub width: u32,
    pub height: u32,
    pub fps: Fps,
    pub audio_sample_rate: u32,
    pub total_frames: i64,
    pub total_samples: i64,
    pub color_transform: String,
    pub effect_order: Vec<String>,
    pub video_segments: Vec<VideoSegmentPlan>,
    /// Transparent alpha overlay clips (e.g. generated visualizer WebM) composited
    /// over the base video during export. Empty for ordinary projects.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub overlay_segments: Vec<VideoSegmentPlan>,
    pub audio_segments: Vec<AudioSegmentPlan>,
    pub subtitle_segments: Vec<SubtitleSegmentPlan>,
    pub has_unrendered_subtitles: bool,
    pub direct_audio_passthrough: bool,
}

pub const DEFAULT_EFFECT_ORDER: &[&str] = &[
    "vfr_cfr_sync",
    "scale_pad_letterbox",
    "setparams_bt709",
    "concat",
    "audio_mix",
];
pub const DEFAULT_COLOR_TRANSFORM: &str = "bt709_tv_yuv420p";

/// Whether a clip contributes audible samples to export. Audio-kind tracks
/// always treat an unmuted video asset as its embedded audio source (used by
/// detached audio clips), independent of the sequence's MV embedded-audio policy.
fn clip_has_export_audio(
    clip: &montacut_ir::model::Clip,
    track: &montacut_ir::model::Track,
    asset: &MediaAsset,
    policy: &montacut_ir::model::OutputPolicy,
) -> bool {
    if asset.media_kind == MediaKind::Audio {
        return true;
    }
    asset.media_kind == MediaKind::Video
        && asset.embedded_audio_present
        && !clip.audio_link.muted
        && (is_audio_kind(track.kind) || policy.embedded_audio_allowed)
}

fn exported_track_ids(project: &Project) -> BTreeSet<&str> {
    let any_solo = project.timeline.any_solo();
    project
        .timeline
        .tracks
        .iter()
        .filter(|t| t.export_enabled && t.is_output_active(any_solo) && !t.kind.is_guide_audio())
        .map(|t| t.track_id.as_str())
        .collect()
}

fn clip_time_samples(t: &montacut_ir::time::RationalTime, sr: u32) -> Result<i64, MediaError> {
    if let Ok(v) = t.samples_exact(sr) {
        return Ok(v);
    }
    let ratio = t
        .samples(sr)
        .map_err(|e| MediaError::ProbeParse(format!("audio sample conversion: {e:?}")))?;
    let q = ratio.n.div_euclid(ratio.d);
    let r = ratio.n.rem_euclid(ratio.d);
    let rounded = if r.saturating_mul(2) >= ratio.d { q + 1 } else { q };
    i64::try_from(rounded).map_err(|_| MediaError::ProbeParse("audio sample overflow".into()))
}

/// Builds a canonical IR `RenderRecipe` from `project` with hashed tool versions.
pub fn build_render_recipe(project: &Project) -> Result<RenderRecipe, MediaError> {
    let seq = &project.timeline.sequence;
    let exported_tracks = exported_track_ids(project);
    let assets_map: BTreeMap<&str, &MediaAsset> = project
        .assets
        .iter()
        .map(|a| (a.asset_id.as_str(), a))
        .collect();

    let mut used_asset_ids: BTreeSet<String> = BTreeSet::new();
    let mut boundaries: Vec<RecipeBoundary> = Vec::new();

    let mut clips_sorted: Vec<_> = project
        .timeline
        .clips
        .iter()
        .filter(|c| exported_tracks.contains(c.track_id.as_str()) && c.enabled)
        .filter(|c| {
            !assets_map
                .get(c.asset_id.as_str())
                .is_some_and(|a| a.role.is_guide_audio())
        })
        .collect();
    clips_sorted.sort_by(|a, b| {
        let ord = match (a.tl_range.start.seconds(), b.tl_range.start.seconds()) {
            (Ok(ta), Ok(tb)) => ta.cmp_exact(tb).unwrap_or(std::cmp::Ordering::Equal),
            _ => std::cmp::Ordering::Equal,
        };
        ord.then_with(|| a.track_id.cmp(&b.track_id))
            .then_with(|| a.clip_id.cmp(&b.clip_id))
    });

    for c in &clips_sorted {
        used_asset_ids.insert(c.asset_id.clone());
        let asset = assets_map.get(c.asset_id.as_str()).ok_or_else(|| {
            MediaError::ProbeParse(format!(
                "clip '{}' references unknown asset '{}'",
                c.clip_id, c.asset_id
            ))
        })?;
        let tl_start_frame = c
            .tl_range
            .start
            .frame_index_rounded(seq.fps.num, seq.fps.den)?;
        let tl_end_frame = c
            .tl_range
            .end
            .frame_index_rounded(seq.fps.num, seq.fps.den)?;
        let tl_start_sample = clip_time_samples(&c.tl_range.start, seq.audio_sample_rate)?;
        let tl_end_sample = clip_time_samples(&c.tl_range.end, seq.audio_sample_rate)?;
        let src_start_unit = if asset.media_kind == montacut_ir::model::MediaKind::Audio {
            clip_time_samples(&c.src_range.start, seq.audio_sample_rate)?
        } else if asset.vfr_pts_map.is_some() {
            c.src_range.start.frame_index(seq.fps.num, seq.fps.den)?
        } else {
            c.src_range
                .start
                .frame_index(asset.duration.timebase, asset.duration.rate_den)?
        };
        boundaries.push(RecipeBoundary {
            track_id: c.track_id.clone(),
            clip_id: c.clip_id.clone(),
            tl_start_frame,
            tl_end_frame,
            src_start_unit,
            tl_start_sample,
            tl_end_sample,
        });
    }

    let mut recipe_assets: Vec<RecipeAsset> = Vec::with_capacity(used_asset_ids.len());
    for id in used_asset_ids {
        let a = assets_map.get(id.as_str()).ok_or_else(|| {
            MediaError::ProbeParse(format!("unknown asset '{id}' while building recipe"))
        })?;
        recipe_assets.push(RecipeAsset {
            asset_id: a.asset_id.clone(),
            content_sha256: a.content_sha256.clone(),
        });
    }

    let guide_only_tracks: BTreeSet<&str> = project
        .timeline
        .tracks
        .iter()
        .filter(|t| {
            let track_clips: Vec<_> = project
                .timeline
                .clips
                .iter()
                .filter(|c| c.track_id == t.track_id)
                .collect();
            !track_clips.is_empty()
                && track_clips.iter().all(|c| {
                    assets_map
                        .get(c.asset_id.as_str())
                        .is_some_and(|a| a.role.is_guide_audio())
                })
        })
        .map(|t| t.track_id.as_str())
        .collect();
    let audio_producing_tracks: BTreeSet<&str> = project
        .timeline
        .clips
        .iter()
        .filter(|c| exported_tracks.contains(c.track_id.as_str()) && c.enabled)
        .filter_map(|c| {
            let a = assets_map.get(c.asset_id.as_str())?;
            let tr = project
                .timeline
                .tracks
                .iter()
                .find(|t| t.track_id == c.track_id)?;
            clip_has_export_audio(
                c,
                tr,
                a,
                &project.timeline.sequence.output_policy,
            )
            .then_some(c.track_id.as_str())
        })
        .collect();
    let any_solo = project.timeline.any_solo();
    let mut mix_graph: Vec<MixNode> = project
        .timeline
        .tracks
        .iter()
        .filter(|t| {
            !t.kind.is_guide_audio()
                && !guide_only_tracks.contains(t.track_id.as_str())
                && (is_audio_kind(t.kind)
                    || audio_producing_tracks.contains(t.track_id.as_str()))
        })
        .map(|t| MixNode {
            node_id: format!("mix_{}", t.track_id),
            track_id: t.track_id.clone(),
            gain_milli_db: 0,
            export_enabled: t.export_enabled && t.is_output_active(any_solo),
        })
        .collect();
    mix_graph.sort_by(|a, b| a.track_id.cmp(&b.track_id));

    let tool_versions = detect_tool_versions()?;
    let mut recipe_fonts: Vec<RecipeFont> = Vec::new();
    for sub in &project.timeline.subtitles {
        if sub.text.trim().is_empty() {
            continue;
        }
        let family = sub
            .style
            .as_ref()
            .map(|style| style.font_family.as_str());
        let (font_id, path, sha256) = try_resolve_subtitle_font_info_for_family(family)
            .map_err(|e| MediaError::ProbeParse(format!("subtitle font resolution failed: {e}")))?;
        if !recipe_fonts
            .iter()
            .any(|font| font.font_id == font_id && font.sha256 == sha256 && font.path == path)
        {
            recipe_fonts.push(RecipeFont { font_id, path, sha256 });
        }
    }
    let mut recipe = RenderRecipe {
        project_id: project.project_id.clone(),
        confirmed_rev: project.current_rev,
        assets: recipe_assets,
        fonts: recipe_fonts,
        boundaries,
        effect_order: DEFAULT_EFFECT_ORDER
            .iter()
            .map(|s| (*s).to_string())
            .collect(),
        color_transform: DEFAULT_COLOR_TRANSFORM.to_string(),
        mix_graph,
        tool_versions,
        blind_normalization: None,
        recipe_hash: String::new(),
    };
    recipe.recipe_hash = recipe_hash(&recipe)?;
    Ok(recipe)
}

/// Builds a diagnostic envelope carrying context path/asset/track/clip info.
fn gate_diag(
    code: ConflictCode,
    asset_id: Option<&str>,
    _track_id: Option<&str>,
    _clip_id: Option<&str>,
    resolution: impl Into<String>,
) -> DiagnosticEnvelope {
    let mut detail = empty_detail();
    detail.asset_id = asset_id.map(|s| s.to_string());
    detail.suggested_resolutions = vec![resolution.into()];
    make_diagnostic(code, Vec::new(), None, detail)
}

/// Checks every mandatory pre-render safety gate before FFmpeg may launch.
/// Returns `Ok(())` on pass, or `Err(MediaError::PreRenderBlocked(diags))` on block.
type FileHashCache = Mutex<HashMap<(PathBuf, u64, Option<SystemTime>), String>>;

fn file_hash_cache() -> &'static FileHashCache {
    static CACHE: OnceLock<FileHashCache> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Caches verified media SHA-256 values by path + size + mtime so frequent edit
/// responses do not re-hash every source file on disk.
fn hash_file_cached(path: &Path) -> Result<String, MediaError> {
    let meta = std::fs::metadata(path)?;
    let key = (path.to_path_buf(), meta.len(), meta.modified().ok());
    if let Ok(cache) = file_hash_cache().lock()
        && let Some(hit) = cache.get(&key)
    {
        return Ok(hit.clone());
    }
    let digest = hash_file_streaming(path)?;
    if let Ok(mut cache) = file_hash_cache().lock() {
        cache.insert(key, digest.clone());
    }
    Ok(digest)
}

pub fn check_pre_render_gate(
    project: &Project,
    recipe: &RenderRecipe,
    media_root: &Path,
) -> Result<(), MediaError> {
    let mut diags: Vec<DiagnosticEnvelope> = Vec::new();
    let seq = &project.timeline.sequence;
    let exported_tracks = exported_track_ids(project);

    // 1. IR validate_project violations.
    for v in validate_project(project) {
        // AudioSourceNotAllowed is emitted below with clip/asset context so the
        // output gate reports it as CONFLICT_GUIDE_AUDIO_LEAK without a duplicate
        // stale-revision diagnostic.
        if v.kind == ViolationKind::AudioSourceNotAllowed {
            continue;
        }
        let code = v.kind.conflict_code().unwrap_or(match v.kind {
            ViolationKind::ProtectedSetMismatch | ViolationKind::LockShape => {
                ConflictCode::LockViolation
            }
            _ => ConflictCode::StaleRevision,
        });
        diags.push(gate_diag(
            code,
            None,
            None,
            None,
            format!("{}: {}", v.path, v.detail),
        ));
    }

    // 2. Guide tracks & forbidden audio roles (MV & Shorts).
    let tracks_map: BTreeMap<&str, &montacut_ir::model::Track> = project
        .timeline
        .tracks
        .iter()
        .map(|t| (t.track_id.as_str(), t))
        .collect();
    let assets_map: BTreeMap<&str, &MediaAsset> = project
        .assets
        .iter()
        .map(|a| (a.asset_id.as_str(), a))
        .collect();

    for c in &project.timeline.clips {
        let Some(tr) = tracks_map.get(c.track_id.as_str()) else {
            continue;
        };
        let asset = assets_map.get(c.asset_id.as_str());
        let clip_is_guide = tr.kind.is_guide_audio()
            || asset.is_some_and(|a| a.role.is_guide_audio());

        if exported_tracks.contains(c.track_id.as_str()) && !clip_is_guide {
            if let Some(a) = asset {
                if a.pool_status != PoolStatus::ActiveValid {
                    diags.push(gate_diag(
                        ConflictCode::UnusableOrIsolated,
                        Some(&a.asset_id),
                        Some(&c.track_id),
                        Some(&c.clip_id),
                        format!(
                            "clip '{}' references non-active asset '{}' ({})",
                            c.clip_id,
                            a.asset_id,
                            a.pool_status.as_str()
                        ),
                    ));
                }
                if a.media_kind == MediaKind::Audio
                    && !a.role.is_guide_audio()
                    && !seq.output_policy.allowed_audio_roles.contains(&a.role)
                {
                    diags.push(gate_diag(
                        ConflictCode::GuideAudioLeak,
                        Some(&a.asset_id),
                        Some(&c.track_id),
                        Some(&c.clip_id),
                        format!(
                            "exported audio clip '{}' has disallowed role '{}'",
                            c.clip_id,
                            a.role.as_str()
                        ),
                    ));
                }
            }
        }
    }

    // 3. Recipe structural & cryptographic validation.
    if recipe.project_id != project.project_id {
        diags.push(gate_diag(
            ConflictCode::StaleRevision,
            None,
            None,
            None,
            format!(
                "RECIPE_MISMATCH: recipe.project_id '{}' != project.project_id '{}'",
                recipe.project_id, project.project_id
            ),
        ));
    }
    if recipe.confirmed_rev != project.current_rev {
        diags.push(gate_diag(
            ConflictCode::StaleRevision,
            None,
            None,
            None,
            format!(
                "recipe confirmed_rev {} != project current_rev {}",
                recipe.confirmed_rev, project.current_rev
            ),
        ));
    }

    for v in validate_recipe(project, recipe) {
        let code = v
            .kind
            .conflict_code()
            .unwrap_or(ConflictCode::StaleRevision);
        diags.push(gate_diag(
            code,
            None,
            None,
            None,
            format!("RECIPE_MISMATCH ({}): {}", v.path, v.detail),
        ));
    }

    // Verify recipe covers every exported timeline clip's asset & boundaries.
    let recipe_asset_ids: BTreeMap<&str, &str> = recipe
        .assets
        .iter()
        .map(|a| (a.asset_id.as_str(), a.content_sha256.as_str()))
        .collect();
    let mut required_asset_ids: BTreeSet<String> = BTreeSet::new();
    for c in project
        .timeline
        .clips
        .iter()
        .filter(|c| exported_tracks.contains(c.track_id.as_str()) && c.enabled)
        .filter(|c| {
            !assets_map
                .get(c.asset_id.as_str())
                .is_some_and(|a| a.role.is_guide_audio())
        })
    {
        required_asset_ids.insert(c.asset_id.clone());
        if !recipe_asset_ids.contains_key(c.asset_id.as_str()) {
            diags.push(gate_diag(
                ConflictCode::StaleRevision,
                Some(&c.asset_id),
                Some(&c.track_id),
                Some(&c.clip_id),
                format!(
                    "RECIPE_MISMATCH: active asset '{}' missing from recipe.assets",
                    c.asset_id
                ),
            ));
        }
    }
    for ra in &recipe.assets {
        required_asset_ids.insert(ra.asset_id.clone());
    }

    // 4. Live filesystem status & SHA-256 verification for every used/recipe asset.
    if !media_root.exists() {
        diags.push(gate_diag(
            ConflictCode::AssetOffline,
            None,
            None,
            None,
            format!("media_root not found: {}", media_root.display()),
        ));
    } else {
        for asset_id in &required_asset_ids {
            let Some(asset) = assets_map.get(asset_id.as_str()) else {
                continue;
            };
            if asset.status != AssetStatus::Online {
                diags.push(gate_diag(
                    ConflictCode::AssetOffline,
                    Some(&asset.asset_id),
                    None,
                    None,
                    format!(
                        "asset '{}' status is '{}' (expected online)",
                        asset.asset_id,
                        asset.status.as_str()
                    ),
                ));
                continue;
            }
            match resolve_safe_media_path(media_root, &asset.rel_path) {
                Ok(abs) => match std::fs::metadata(&abs) {
                    Ok(meta) if meta.len() == 0 => {
                        diags.push(gate_diag(
                            ConflictCode::AssetOffline,
                            Some(&asset.asset_id),
                            None,
                            None,
                            format!("asset '{}' on disk is 0 bytes", asset.asset_id),
                        ));
                    }
                    Ok(_) => match hash_file_cached(&abs) {
                        Ok(disk_sha)
                            if montacut_ir::normalize_content_hash(&disk_sha)
                                != montacut_ir::normalize_content_hash(&asset.content_sha256) =>
                        {
                            diags.push(gate_diag(
                                ConflictCode::AssetOffline,
                                Some(&asset.asset_id),
                                None,
                                None,
                                format!(
                                    "asset '{}' SHA-256 mismatch on disk (expected {}, got {})",
                                    asset.asset_id, asset.content_sha256, disk_sha
                                ),
                            ));
                        }
                        Err(e) => {
                            diags.push(gate_diag(
                                ConflictCode::AssetOffline,
                                Some(&asset.asset_id),
                                None,
                                None,
                                format!("asset '{}' hash error: {e}", asset.asset_id),
                            ));
                        }
                        Ok(_) => {}
                    },
                    Err(e) => {
                        diags.push(gate_diag(
                            ConflictCode::AssetOffline,
                            Some(&asset.asset_id),
                            None,
                            None,
                            format!("asset '{}' stat failed: {e}", asset.asset_id),
                        ));
                    }
                },
                Err(e) => {
                    diags.push(gate_diag(
                        ConflictCode::AssetOffline,
                        Some(&asset.asset_id),
                        None,
                        None,
                        format!("asset '{}' missing/unsafe on disk: {e}", asset.asset_id),
                    ));
                }
            }
        }
    }

    // Subtitle safe-area, clipping, and font-hash verification.
    for sub in &project.timeline.subtitles {
        if !exported_tracks.contains(sub.track_id.as_str()) || sub.text.trim().is_empty() {
            continue;
        }
        let sub_style = crate::subtitle_png::subtitle_style_for_text_clip(
            seq.width,
            seq.height,
            sub.style.as_ref(),
        );
        match crate::subtitle_png::inspect_subtitle_layout_with_style(
            &sub.text,
            seq.width,
            seq.height,
            &sub_style,
        ) {
            Ok(metrics) => {
                if let Some(expected_font) = &sub.font_sha256
                    && &metrics.font_sha256 != expected_font
                {
                    diags.push(gate_diag(
                        ConflictCode::AssetOffline,
                        None,
                        Some(&sub.track_id),
                        None,
                        format!(
                            "subtitle '{}' font sha256 mismatch (expected {}, got {})",
                            sub.subtitle_id, expected_font, metrics.font_sha256
                        ),
                    ));
                }
                if metrics.missing_glyph_count > 0 {
                    diags.push(gate_diag(
                        ConflictCode::GapOrDuration,
                        None,
                        Some(&sub.track_id),
                        None,
                        format!(
                            "subtitle '{}' has {} missing glyphs: {:?}",
                            sub.subtitle_id, metrics.missing_glyph_count, metrics.missing_glyphs
                        ),
                    ));
                }
                if metrics.clipped || metrics.out_of_safe_area {
                    diags.push(gate_diag(
                        ConflictCode::GapOrDuration,
                        None,
                        Some(&sub.track_id),
                        None,
                        format!(
                            "subtitle '{}' violates safe area / line cap (lines={}, clipped={}, out_of_safe_area={})",
                            sub.subtitle_id,
                            metrics.line_count,
                            metrics.clipped,
                            metrics.out_of_safe_area
                        ),
                    ));
                }
            }
            Err(e) => {
                diags.push(gate_diag(
                    ConflictCode::GapOrDuration,
                    None,
                    Some(&sub.track_id),
                    None,
                    format!("subtitle '{}' raster inspection failed: {e}", sub.subtitle_id),
                ));
            }
        }
    }

    if !diags.is_empty() {
        return Err(MediaError::PreRenderBlocked(diags));
    }
    Ok(())
}

fn scaled_source_offset(offset_frames: i64, tl_span_frames: i64, src_span_units: i64) -> i64 {
    if offset_frames <= 0 || tl_span_frames <= 0 || src_span_units == 0 {
        return 0;
    }
    let num = offset_frames as i128 * src_span_units as i128;
    let den = tl_span_frames as i128;
    let q = num.div_euclid(den);
    let r = num.rem_euclid(den);
    let rounded = if r.saturating_mul(2) >= den { q + 1 } else { q };
    rounded as i64
}

fn trim_video_segment_to_frames(
    seg: &VideoSegmentPlan,
    visible_start: i64,
    visible_end: i64,
) -> VideoSegmentPlan {
    let tl_span = (seg.tl_end_frame - seg.tl_start_frame).max(1);
    let src_span = seg.src_end_unit - seg.src_start_unit;
    let start_delta = scaled_source_offset(visible_start - seg.tl_start_frame, tl_span, src_span);
    let end_delta = scaled_source_offset(visible_end - seg.tl_start_frame, tl_span, src_span);
    let mut src_start = seg.src_start_unit + start_delta;
    let mut src_end = seg.src_start_unit + end_delta;
    if src_end <= src_start {
        src_end = src_start + 1;
    }
    if src_end > seg.src_end_unit && seg.src_end_unit > seg.src_start_unit {
        let overflow = src_end - seg.src_end_unit;
        src_end = seg.src_end_unit;
        src_start = (src_start - overflow).max(seg.src_start_unit);
    }
    let mut trimmed = seg.clone();
    trimmed.tl_start_frame = visible_start;
    trimmed.tl_end_frame = visible_end;
    trimmed.src_start_unit = src_start;
    trimmed.src_end_unit = src_end;
    trimmed
}

fn subtract_covered_intervals(start: i64, end: i64, covered: &[(i64, i64)]) -> Vec<(i64, i64)> {
    let mut out = Vec::new();
    let mut cursor = start;
    for &(cs, ce) in covered {
        if ce <= cursor {
            continue;
        }
        if cs >= end {
            break;
        }
        if cs > cursor {
            out.push((cursor, cs.min(end)));
        }
        cursor = cursor.max(ce);
        if cursor >= end {
            break;
        }
    }
    if cursor < end {
        out.push((cursor, end));
    }
    out.into_iter().filter(|(s, e)| e > s).collect()
}

fn merge_covered_interval(covered: &mut Vec<(i64, i64)>, start: i64, end: i64) {
    if end <= start {
        return;
    }
    covered.push((start, end));
    covered.sort_by_key(|&(s, e)| (s, e));
    let mut merged: Vec<(i64, i64)> = Vec::with_capacity(covered.len());
    for (s, e) in covered.drain(..) {
        if let Some(last) = merged.last_mut()
            && s <= last.1
        {
            last.1 = last.1.max(e);
            continue;
        }
        merged.push((s, e));
    }
    *covered = merged;
}

fn select_topmost_video_segments(
    mut candidates: Vec<(u32, u8, VideoSegmentPlan)>,
) -> Vec<VideoSegmentPlan> {
    candidates.sort_by(|a, b| {
        a.0.cmp(&b.0)
            .then(a.1.cmp(&b.1))
            .then(a.2.tl_start_frame.cmp(&b.2.tl_start_frame))
            .then(a.2.clip_id.cmp(&b.2.clip_id))
    });
    let mut covered: Vec<(i64, i64)> = Vec::new();
    let mut visible_segments = Vec::new();
    for (_, _, seg) in candidates {
        if seg.tl_end_frame <= seg.tl_start_frame {
            continue;
        }
        let intervals = subtract_covered_intervals(seg.tl_start_frame, seg.tl_end_frame, &covered);
        for (vs, ve) in intervals {
            if vs == seg.tl_start_frame && ve == seg.tl_end_frame {
                visible_segments.push(seg.clone());
            } else {
                visible_segments.push(trim_video_segment_to_frames(&seg, vs, ve));
            }
        }
        merge_covered_interval(&mut covered, seg.tl_start_frame, seg.tl_end_frame);
    }
    visible_segments.sort_by(|a, b| {
        a.tl_start_frame
            .cmp(&b.tl_start_frame)
            .then(a.tl_end_frame.cmp(&b.tl_end_frame))
            .then(a.clip_id.cmp(&b.clip_id))
    });
    visible_segments
}

/// Builds a concrete FFmpeg [`RenderPlan`] after verifying pre-render gates.
pub fn build_render_plan(
    project: &Project,
    recipe: &RenderRecipe,
    media_root: &Path,
    compare_mode: CompareMode,
) -> Result<RenderPlan, MediaError> {
    check_pre_render_gate(project, recipe, media_root)?;

    let seq = &project.timeline.sequence;
    let total_frames = seq.target_duration.frame_index(seq.fps.num, seq.fps.den)?;
    let total_samples = clip_time_samples(&seq.target_duration, seq.audio_sample_rate)?;

    let tracks_map: BTreeMap<&str, &montacut_ir::model::Track> = project
        .timeline
        .tracks
        .iter()
        .map(|t| (t.track_id.as_str(), t))
        .collect();
    let assets_map: BTreeMap<&str, &MediaAsset> = project
        .assets
        .iter()
        .map(|a| (a.asset_id.as_str(), a))
        .collect();

    let mut video_candidates = Vec::new();
    let mut overlay_candidates: Vec<(u32, u8, VideoSegmentPlan)> = Vec::new();
    let mut audio_segments = Vec::new();
    let any_solo = project.timeline.any_solo();
    let overlap_transitions = montacut_core::overlap::collect_overlap_transitions(project);
    let overlap_video_active = project.timeline.overlap_mode
        || overlap_transitions
            .iter()
            .any(|t| t.kind == EffectKind::Video);

    for c in &project.timeline.clips {
        let Some(tr) = tracks_map.get(c.track_id.as_str()) else {
            continue;
        };
        if !c.enabled || !tr.export_enabled || !tr.is_output_active(any_solo) || tr.kind.is_guide_audio() {
            continue;
        }
        let asset = assets_map.get(c.asset_id.as_str()).ok_or_else(|| {
            MediaError::ProbeParse(format!(
                "clip '{}' unknown asset '{}'",
                c.clip_id, c.asset_id
            ))
        })?;
        if asset.role.is_guide_audio() {
            continue;
        }

        if matches!(asset.media_kind, MediaKind::Video | MediaKind::Image) {
            let tl_start_frame = c
                .tl_range
                .start
                .frame_index_rounded(seq.fps.num, seq.fps.den)?;
            let tl_end_frame = c
                .tl_range
                .end
                .frame_index_rounded(seq.fps.num, seq.fps.den)?;
            let (src_start_unit, src_end_unit, src_tb, src_den) = if asset.vfr_pts_map.is_some() {
                (
                    c.src_range
                        .start
                        .frame_index_rounded(seq.fps.num, seq.fps.den)?,
                    c.src_range
                        .end
                        .frame_index_rounded(seq.fps.num, seq.fps.den)?,
                    seq.fps.num,
                    seq.fps.den,
                )
            } else {
                (
                    c.src_range
                        .start
                        .frame_index(asset.duration.timebase, asset.duration.rate_den)?,
                    c.src_range
                        .end
                        .frame_index(asset.duration.timebase, asset.duration.rate_den)?,
                    asset.duration.timebase,
                    asset.duration.rate_den,
                )
            };
            let kind_priority = match tr.kind {
                TrackKind::VideoPrimary => 0u8,
                TrackKind::VideoOverlay => 1u8,
                _ => 2u8,
            };
            let seg = VideoSegmentPlan {
                clip_id: c.clip_id.clone(),
                track_id: c.track_id.clone(),
                asset_id: asset.asset_id.clone(),
                rel_path: asset.rel_path.clone(),
                source_sha256: asset.content_sha256.clone(),
                is_vfr: asset.vfr_pts_map.is_some(),
                tl_start_frame,
                tl_end_frame,
                src_start_unit,
                src_end_unit,
                src_unit_num_tb: src_tb,
                src_unit_den: src_den,
                speed_num: c.speed.num,
                speed_den: c.speed.den,
                freeze_pad_frames: c.freeze_pad_frames,
                transform: c.transform.clone(),
            };
            let is_alpha_overlay = tr.kind == TrackKind::VideoOverlay
                && asset.rel_path.to_ascii_lowercase().ends_with(".webm");
            if is_alpha_overlay {
                overlay_candidates.push((tr.order, kind_priority, seg));
            } else {
                video_candidates.push((tr.order, kind_priority, seg));
            }
        }
        let clip_has_audio = clip_has_export_audio(c, tr, asset, &seq.output_policy);
        if clip_has_audio {
            let sr = seq.audio_sample_rate;
            let tl_start_sample = clip_time_samples(&c.tl_range.start, sr)?;
            let tl_end_sample = clip_time_samples(&c.tl_range.end, sr)?;
            let src_start_sample = clip_time_samples(&c.src_range.start, sr)?;
            let src_end_sample = clip_time_samples(&c.src_range.end, sr)?;
            let fade_in_samples = match c.transition_in.as_ref() {
                Some(tr_in) if tr_in.kind == TransitionKind::FadeIn => clip_time_samples(&tr_in.duration, sr)?
                    .clamp(0, (tl_end_sample - tl_start_sample).max(0)),
                _ => 0,
            };
            let fade_out_samples = match c.transition_out.as_ref() {
                Some(tr_out) if tr_out.kind == TransitionKind::FadeOut => clip_time_samples(&tr_out.duration, sr)?
                    .clamp(0, (tl_end_sample - tl_start_sample).max(0)),
                _ => 0,
            };
            audio_segments.push(AudioSegmentPlan {
                clip_id: c.clip_id.clone(),
                track_id: c.track_id.clone(),
                track_kind: tr.kind,
                asset_id: asset.asset_id.clone(),
                rel_path: asset.rel_path.clone(),
                source_sha256: asset.content_sha256.clone(),
                tl_start_sample,
                tl_end_sample,
                src_start_sample,
                src_end_sample,
                gain_milli_db: c.audio_link.gain_milli_db,
                fade_in_samples,
                fade_out_samples,
            });
        }
    }

    let mut overlay_segments: Vec<VideoSegmentPlan> = overlay_candidates
        .into_iter()
        .map(|(_, _, seg)| seg)
        .collect();
    // Apply bottom-most (highest track order) first, top-most (lowest order) last.
    overlay_segments.sort_by(|a, b| {
        let oa = tracks_map.get(a.track_id.as_str()).map(|t| t.order).unwrap_or(0);
        let ob = tracks_map.get(b.track_id.as_str()).map(|t| t.order).unwrap_or(0);
        ob.cmp(&oa)
            .then(a.tl_start_frame.cmp(&b.tl_start_frame))
            .then(a.clip_id.cmp(&b.clip_id))
    });
    let video_segments = if overlap_video_active {
        // Overlap mode: keep every video clip as its own timed overlay stream so
        // cross dissolves can blend both clips over the overlap interval. Order
        // is bottom-to-top, then adjusted so every transition's incoming clip
        // composites above its outgoing clip.
        let mut ordered = video_candidates;
        ordered.sort_by(|a, b| {
            b.0.cmp(&a.0)
                .then(b.1.cmp(&a.1))
                .then(a.2.tl_start_frame.cmp(&b.2.tl_start_frame))
                .then(a.2.clip_id.cmp(&b.2.clip_id))
        });
        for tr in &overlap_transitions {
            if tr.kind != EffectKind::Video {
                continue;
            }
            let Some(out_pos) = ordered
                .iter()
                .position(|(_, _, s)| s.clip_id == tr.outgoing_clip_id)
            else {
                continue;
            };
            let Some(in_pos) = ordered
                .iter()
                .position(|(_, _, s)| s.clip_id == tr.incoming_clip_id)
            else {
                continue;
            };
            if in_pos <= out_pos {
                let item = ordered.remove(in_pos);
                let new_out_pos = ordered
                    .iter()
                    .position(|(_, _, s)| s.clip_id == tr.outgoing_clip_id)
                    .unwrap_or(out_pos.saturating_sub(1));
                ordered.insert(new_out_pos + 1, item);
            }
        }
        ordered.into_iter().map(|(_, _, s)| s).collect()
    } else {
        select_topmost_video_segments(video_candidates)
    };
    audio_segments.sort_by(|a, b| {
        a.tl_start_sample
            .cmp(&b.tl_start_sample)
            .then_with(|| a.clip_id.cmp(&b.clip_id))
    });

    let direct_audio_passthrough = audio_segments.len() == 1
        && audio_segments[0].tl_start_sample == 0
        && audio_segments[0].tl_end_sample == total_samples
        && audio_segments[0].src_start_sample == 0
        && audio_segments[0].src_end_sample == total_samples
        && audio_segments[0].gain_milli_db == 0
        && audio_segments[0].fade_in_samples == 0
        && audio_segments[0].fade_out_samples == 0;

    let mut subtitle_segments = Vec::new();
    for sub in &project.timeline.subtitles {
        let exported = tracks_map
            .get(sub.track_id.as_str())
            .is_some_and(|tr| tr.export_enabled && tr.is_output_active(any_solo));
        if !exported || sub.text.trim().is_empty() {
            continue;
        }
        let tl_start_frame = sub
            .tl_range
            .start
            .frame_index_rounded(seq.fps.num, seq.fps.den)?;
        let tl_end_frame = sub
            .tl_range
            .end
            .frame_index_rounded(seq.fps.num, seq.fps.den)?;
        if tl_end_frame > tl_start_frame {
            subtitle_segments.push(SubtitleSegmentPlan {
                subtitle_id: sub.subtitle_id.clone(),
                track_id: sub.track_id.clone(),
                tl_start_frame,
                tl_end_frame,
                text: sub.text.clone(),
                language: sub.language.clone(),
                font_sha256: sub.font_sha256.clone(),
                style: sub.style.clone(),
            });
        }
    }
    subtitle_segments.sort_by(|a, b| {
        a.tl_start_frame
            .cmp(&b.tl_start_frame)
            .then_with(|| a.subtitle_id.cmp(&b.subtitle_id))
    });

    Ok(RenderPlan {
        project_id: project.project_id.clone(),
        confirmed_rev: recipe.confirmed_rev,
        recipe_hash: recipe.recipe_hash.clone(),
        profile: compare_mode.into(),
        compare_mode,
        width: seq.width,
        height: seq.height,
        fps: seq.fps,
        audio_sample_rate: seq.audio_sample_rate,
        total_frames,
        total_samples,
        color_transform: recipe.color_transform.clone(),
        effect_order: recipe.effect_order.clone(),
        video_segments,
        overlay_segments,
        audio_segments,
        subtitle_segments,
        has_unrendered_subtitles: false,
        direct_audio_passthrough,
    })
}
