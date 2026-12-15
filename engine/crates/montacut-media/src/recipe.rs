//! Deterministic `RenderRecipe` builder, external `RenderPlan`, and mandatory pre-render gates.

use crate::probe::hash_file_streaming;
use crate::{MediaError, detect_tool_versions, resolve_safe_media_path};
use montacut_core::command::{empty_detail, make_diagnostic};
use montacut_ir::canon::recipe_hash;
use montacut_ir::framemap::{is_audio_kind, is_video_kind};
use montacut_ir::model::{
    AssetRole, AssetStatus, ConflictCode, DiagnosticEnvelope, MediaAsset, MixNode, PoolStatus,
    Project, RecipeAsset, RecipeBoundary, RenderRecipe, TrackKind,
};
use montacut_ir::time::Fps;
use montacut_ir::validate::{ViolationKind, validate_project, validate_recipe};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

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
    pub audio_segments: Vec<AudioSegmentPlan>,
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

fn exported_track_ids(project: &Project) -> BTreeSet<&str> {
    project
        .timeline
        .tracks
        .iter()
        .filter(|t| t.export_enabled && !t.muted)
        .map(|t| t.track_id.as_str())
        .collect()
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
        .filter(|c| exported_tracks.contains(c.track_id.as_str()))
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
        let tl_start_frame = c.tl_range.start.frame_index(seq.fps.num, seq.fps.den)?;
        let tl_end_frame = c.tl_range.end.frame_index(seq.fps.num, seq.fps.den)?;
        let tl_start_sample = c.tl_range.start.samples_exact(seq.audio_sample_rate)?;
        let tl_end_sample = c.tl_range.end.samples_exact(seq.audio_sample_rate)?;
        let src_start_unit = if asset.media_kind == montacut_ir::model::MediaKind::Audio {
            c.src_range.start.samples_exact(seq.audio_sample_rate)?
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

    let mut mix_graph: Vec<MixNode> = project
        .timeline
        .tracks
        .iter()
        .filter(|t| is_audio_kind(t.kind))
        .map(|t| MixNode {
            node_id: format!("mix_{}", t.track_id),
            track_id: t.track_id.clone(),
            gain_milli_db: 0,
            export_enabled: t.export_enabled && !t.muted,
        })
        .collect();
    mix_graph.sort_by(|a, b| a.track_id.cmp(&b.track_id));

    let tool_versions = detect_tool_versions()?;
    let mut recipe = RenderRecipe {
        project_id: project.project_id.clone(),
        confirmed_rev: project.current_rev,
        assets: recipe_assets,
        fonts: Vec::new(),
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
pub fn check_pre_render_gate(
    project: &Project,
    recipe: &RenderRecipe,
    media_root: &Path,
) -> Result<(), MediaError> {
    let mut diags: Vec<DiagnosticEnvelope> = Vec::new();
    let seq = &project.timeline.sequence;

    // 1. IR validate_project violations.
    for v in validate_project(project) {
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

    for t in &project.timeline.tracks {
        if matches!(t.kind, TrackKind::AudioVocalGuide | TrackKind::AudioMrGuide)
            && t.export_enabled
        {
            diags.push(gate_diag(
                ConflictCode::GuideAudioLeak,
                None,
                Some(&t.track_id),
                None,
                format!(
                    "guide track '{}' ({}) has export_enabled=true",
                    t.track_id,
                    t.kind.as_str()
                ),
            ));
        }
    }

    for c in &project.timeline.clips {
        let Some(tr) = tracks_map.get(c.track_id.as_str()) else {
            continue;
        };
        let asset = assets_map.get(c.asset_id.as_str());

        if tr.export_enabled && !tr.muted {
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
                if is_audio_kind(tr.kind)
                    && (matches!(a.role, AssetRole::VocalGuide | AssetRole::MrGuide)
                        || !seq.output_policy.allowed_audio_roles.contains(&a.role))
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
            if is_video_kind(tr.kind)
                && !seq.output_policy.embedded_audio_allowed
                && !c.audio_link.muted
            {
                diags.push(gate_diag(
                    ConflictCode::GuideAudioLeak,
                    Some(&c.asset_id),
                    Some(&c.track_id),
                    Some(&c.clip_id),
                    format!(
                        "video clip '{}' has audio_link.muted=false while embedded_audio_allowed=false",
                        c.clip_id
                    ),
                ));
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
    let exported_tracks = exported_track_ids(project);
    let mut required_asset_ids: BTreeSet<String> = BTreeSet::new();
    for c in project
        .timeline
        .clips
        .iter()
        .filter(|c| exported_tracks.contains(c.track_id.as_str()))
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
                    Ok(_) => match hash_file_streaming(&abs) {
                        Ok(disk_sha) if disk_sha != asset.content_sha256 => {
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

    if !diags.is_empty() {
        return Err(MediaError::PreRenderBlocked(diags));
    }
    Ok(())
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
    let total_samples = seq.target_duration.samples_exact(seq.audio_sample_rate)?;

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

    let mut video_segments = Vec::new();
    let mut audio_segments = Vec::new();

    for c in &project.timeline.clips {
        let Some(tr) = tracks_map.get(c.track_id.as_str()) else {
            continue;
        };
        if !tr.export_enabled || tr.muted {
            continue;
        }
        let asset = assets_map.get(c.asset_id.as_str()).ok_or_else(|| {
            MediaError::ProbeParse(format!(
                "clip '{}' unknown asset '{}'",
                c.clip_id, c.asset_id
            ))
        })?;

        if is_video_kind(tr.kind) {
            let tl_start_frame = c.tl_range.start.frame_index(seq.fps.num, seq.fps.den)?;
            let tl_end_frame = c.tl_range.end.frame_index(seq.fps.num, seq.fps.den)?;
            let (src_start_unit, src_end_unit, src_tb, src_den) = if asset.vfr_pts_map.is_some() {
                (
                    c.src_range.start.frame_index(seq.fps.num, seq.fps.den)?,
                    c.src_range.end.frame_index(seq.fps.num, seq.fps.den)?,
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
            video_segments.push(VideoSegmentPlan {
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
            });
        } else if is_audio_kind(tr.kind) {
            let tl_start_sample = c.tl_range.start.samples_exact(seq.audio_sample_rate)?;
            let tl_end_sample = c.tl_range.end.samples_exact(seq.audio_sample_rate)?;
            let src_start_sample = c.src_range.start.samples_exact(seq.audio_sample_rate)?;
            let src_end_sample = c.src_range.end.samples_exact(seq.audio_sample_rate)?;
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
            });
        }
    }

    video_segments.sort_by(|a, b| {
        a.tl_start_frame
            .cmp(&b.tl_start_frame)
            .then_with(|| a.clip_id.cmp(&b.clip_id))
    });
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
        && audio_segments[0].gain_milli_db == 0;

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
        audio_segments,
        has_unrendered_subtitles: !project.timeline.subtitles.is_empty(),
        direct_audio_passthrough,
    })
}
