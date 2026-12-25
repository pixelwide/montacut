//! p65 auto-edit recipe contract (clip list, sound, placement rules, render options).
//!
//! Mirrors `src/modules/p65-batch-command-contract.mjs::normalizeAutoEditRecipe`
//! and reuses the same common layout shape as the p65 batch command contract.

use montacut_ir::model::TextClipStyle;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeSet;

pub const AUTO_EDIT_RECIPE_KIND: &str = "montacut.auto-edit";
pub const AUTO_EDIT_RECIPE_VERSION: u32 = 1;

pub const ERR_PAYLOAD: &str = "AUTO_EDIT_PAYLOAD_INVALID";
pub const ERR_CLIP: &str = "AUTO_EDIT_CLIP_INVALID";
pub const ERR_TEXT_CLIP: &str = "AUTO_EDIT_TEXT_CLIP_INVALID";
pub const ERR_SOUND: &str = "AUTO_EDIT_SOUND_INVALID";
pub const ERR_RULES: &str = "AUTO_EDIT_RULES_INVALID";
pub const ERR_RENDER: &str = "AUTO_EDIT_RENDER_INVALID";
pub const ERR_AREA: &str = "P65_AREA_INVALID";
pub const ERR_CROP: &str = "P65_CROP_INVALID";
pub const ERR_LAYER: &str = "P65_LAYER_INVALID";

#[derive(Debug, Clone, Serialize)]
pub struct AutoEditError {
    pub code: String,
    pub message: String,
    pub path: String,
}

impl AutoEditError {
    pub fn new(code: &str, message: impl Into<String>, path: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
            path: path.into(),
        }
    }
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AutoEditRecipeReq {
    #[serde(default)]
    pub version: Option<u32>,
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default, alias = "recipe_id")]
    pub recipe_id: Option<String>,
    #[serde(default)]
    pub clips: Vec<AutoEditClipReq>,
    #[serde(default, alias = "text_clips")]
    pub text_clips: Vec<AutoEditTextClipReq>,
    #[serde(default)]
    pub sound: Option<AutoEditSoundReq>,
    #[serde(default)]
    pub rules: Option<AutoEditRulesReq>,
    #[serde(default)]
    pub render: Option<AutoEditRenderReq>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AutoEditClipReq {
    #[serde(default, alias = "clip_id")]
    pub clip_id: Option<String>,
    #[serde(default, alias = "asset_id")]
    pub asset_id: String,
    #[serde(default, alias = "src_range")]
    pub src_range: AutoEditSrcRangeReq,
    #[serde(default)]
    pub role: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AutoEditSrcRangeReq {
    #[serde(default)]
    pub start: i64,
    #[serde(default)]
    pub end: i64,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AutoEditTextClipReq {
    #[serde(default, alias = "subtitle_id")]
    pub subtitle_id: Option<String>,
    #[serde(default)]
    pub text: String,
    #[serde(default, alias = "start_frame")]
    pub start_frame: Option<Value>,
    #[serde(default, alias = "end_frame")]
    pub end_frame: Option<Value>,
    #[serde(default)]
    pub preset: Option<String>,
    #[serde(default)]
    pub style: Option<TextClipStyle>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AutoEditSoundReq {
    #[serde(default, alias = "asset_id")]
    pub asset_id: Option<String>,
    #[serde(default, alias = "clip_id")]
    pub clip_id: Option<String>,
    #[serde(default)]
    pub role: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AutoEditRulesReq {
    #[serde(default)]
    pub placement: Option<Value>,
    #[serde(default, alias = "start_frame")]
    pub start_frame: Option<Value>,
    #[serde(default, alias = "gap_frames")]
    pub gap_frames: Option<Value>,
    #[serde(default, alias = "sound_align")]
    pub sound_align: Option<Value>,
    #[serde(default)]
    pub layout: Option<AutoEditLayoutReq>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AutoEditLayoutReq {
    #[serde(default)]
    pub area: Option<AutoEditAreaReq>,
    #[serde(default)]
    pub crop: Option<AutoEditCropReq>,
    #[serde(default)]
    pub layers: Option<Vec<AutoEditLayerReq>>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AutoEditAreaReq {
    #[serde(default)]
    pub unit: Option<Value>,
    #[serde(default)]
    pub x: Option<Value>,
    #[serde(default)]
    pub y: Option<Value>,
    #[serde(default)]
    pub w: Option<Value>,
    #[serde(default)]
    pub h: Option<Value>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AutoEditCropReq {
    #[serde(default)]
    pub top: Option<Value>,
    #[serde(default)]
    pub right: Option<Value>,
    #[serde(default)]
    pub bottom: Option<Value>,
    #[serde(default)]
    pub left: Option<Value>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AutoEditLayerReq {
    #[serde(default)]
    pub id: String,
    #[serde(rename = "type", default)]
    pub layer_type: String,
    #[serde(default)]
    pub order: i64,
    #[serde(default)]
    pub enabled: Option<bool>,
    #[serde(default)]
    pub params: Option<Value>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AutoEditRenderReq {
    #[serde(default)]
    pub enabled: Option<Value>,
    #[serde(default)]
    pub preset: Option<Value>,
    #[serde(default, alias = "out_dir")]
    pub out_dir: Option<Value>,
    #[serde(default, alias = "export_settings")]
    pub export_settings: Option<Value>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoEditClip {
    pub clip_id: Option<String>,
    pub asset_id: String,
    pub src_range: AutoEditRange,
    pub role: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoEditRange {
    pub start: i64,
    pub end: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoEditTextClip {
    pub subtitle_id: Option<String>,
    pub text: String,
    pub start_frame: i64,
    pub end_frame: i64,
    pub style: TextClipStyle,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoEditSound {
    pub asset_id: Option<String>,
    pub clip_id: Option<String>,
    pub role: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoEditRules {
    pub placement: String,
    pub start_frame: i64,
    pub gap_frames: i64,
    pub sound_align: bool,
    pub layout: AutoEditLayout,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoEditLayout {
    pub area: AutoEditArea,
    pub crop: AutoEditCrop,
    pub layers: Vec<AutoEditLayer>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoEditArea {
    pub unit: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoEditCrop {
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
    pub left: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoEditLayer {
    pub id: String,
    #[serde(rename = "type")]
    pub layer_type: String,
    pub order: i64,
    pub enabled: bool,
    pub params: Value,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoEditRender {
    pub enabled: bool,
    pub preset: String,
    pub out_dir: Option<String>,
    pub export_settings: Option<Value>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NormalizedAutoEditRecipe {
    pub version: u32,
    pub kind: String,
    pub recipe_id: String,
    pub clips: Vec<AutoEditClip>,
    pub text_clips: Vec<AutoEditTextClip>,
    pub sound: AutoEditSound,
    pub rules: AutoEditRules,
    pub render: AutoEditRender,
}

fn non_empty(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn finite_number(value: Option<&Value>, code: &str, path: &str) -> Result<f64, AutoEditError> {
    let n = match value {
        Some(Value::Number(n)) => n.as_f64(),
        _ => None,
    };
    match n {
        Some(v) if v.is_finite() => Ok(v),
        _ => Err(AutoEditError::new(
            code,
            "finite number required",
            path,
        )),
    }
}

fn integer_field(
    value: Option<Value>,
    code: &str,
    path: &str,
    default: i64,
) -> Result<i64, AutoEditError> {
    match value {
        None | Some(Value::Null) => Ok(default),
        Some(Value::Number(n)) => n.as_i64().ok_or_else(|| {
            AutoEditError::new(code, "integer required", path)
        }),
        Some(_) => Err(AutoEditError::new(code, "integer required", path)),
    }
}

fn string_field(
    value: Option<Value>,
    code: &str,
    path: &str,
    default: Option<&str>,
) -> Result<Option<String>, AutoEditError> {
    match value {
        None | Some(Value::Null) => Ok(default.map(str::to_string)),
        Some(Value::String(s)) => {
            let t = s.trim();
            if t.is_empty() {
                Err(AutoEditError::new(code, "non-empty string required", path))
            } else {
                Ok(Some(t.to_string()))
            }
        }
        Some(_) => Err(AutoEditError::new(code, "non-empty string required", path)),
    }
}

fn validate_layout(layout: Option<AutoEditLayoutReq>) -> Result<AutoEditLayout, AutoEditError> {
    let raw = layout.unwrap_or_default();
    let area = match raw.area {
        Some(a) => {
            let unit = match a.unit {
                None | Some(Value::Null) => "normalized".to_string(),
                Some(Value::String(s)) => s.trim().to_string(),
                Some(_) => {
                    return Err(AutoEditError::new(
                        ERR_AREA,
                        "unknown unit",
                        "$.rules.layout.area.unit",
                    ));
                }
            };
            if unit != "normalized" && unit != "pixel" {
                return Err(AutoEditError::new(
                    ERR_AREA,
                    format!("unknown unit: {unit}"),
                    "$.rules.layout.area.unit",
                ));
            }
            let x = finite_number(a.x.as_ref(), ERR_AREA, "$.rules.layout.area.x")?;
            let y = finite_number(a.y.as_ref(), ERR_AREA, "$.rules.layout.area.y")?;
            let w = finite_number(a.w.as_ref(), ERR_AREA, "$.rules.layout.area.w")?;
            let h = finite_number(a.h.as_ref(), ERR_AREA, "$.rules.layout.area.h")?;
            if w <= 0.0 || h <= 0.0 {
                return Err(AutoEditError::new(
                    ERR_AREA,
                    "w/h must be > 0",
                    "$.rules.layout.area",
                ));
            }
            if unit == "normalized"
                && (x < 0.0 || y < 0.0 || x + w > 1.0 + 1e-9 || y + h > 1.0 + 1e-9)
            {
                return Err(AutoEditError::new(
                    ERR_AREA,
                    "normalized area must stay inside 0..1",
                    "$.rules.layout.area",
                ));
            }
            if unit == "pixel" && (x < 0.0 || y < 0.0) {
                return Err(AutoEditError::new(
                    ERR_AREA,
                    "pixel x/y must be >= 0",
                    "$.rules.layout.area",
                ));
            }
            AutoEditArea { unit, x, y, w, h }
        }
        None => AutoEditArea {
            unit: "normalized".into(),
            x: 0.0,
            y: 0.0,
            w: 1.0,
            h: 1.0,
        },
    };
    let crop = match raw.crop {
        Some(c) => {
            let top = finite_number(c.top.as_ref(), ERR_CROP, "$.rules.layout.crop.top")?;
            let right = finite_number(c.right.as_ref(), ERR_CROP, "$.rules.layout.crop.right")?;
            let bottom = finite_number(c.bottom.as_ref(), ERR_CROP, "$.rules.layout.crop.bottom")?;
            let left = finite_number(c.left.as_ref(), ERR_CROP, "$.rules.layout.crop.left")?;
            for (name, v) in [
                ("top", top),
                ("right", right),
                ("bottom", bottom),
                ("left", left),
            ] {
                if !(0.0..=1.0).contains(&v) {
                    return Err(AutoEditError::new(
                        ERR_CROP,
                        format!("{name} must be within 0..1"),
                        format!("$.rules.layout.crop.{name}"),
                    ));
                }
            }
            if top + bottom >= 1.0 || left + right >= 1.0 {
                return Err(AutoEditError::new(
                    ERR_CROP,
                    "crop leaves no visible area",
                    "$.rules.layout.crop",
                ));
            }
            AutoEditCrop { top, right, bottom, left }
        }
        None => AutoEditCrop {
            top: 0.0,
            right: 0.0,
            bottom: 0.0,
            left: 0.0,
        },
    };
    let layers_raw = raw.layers.unwrap_or_else(|| {
        vec![AutoEditLayerReq {
            id: "video".into(),
            layer_type: "video".into(),
            order: 0,
            enabled: Some(true),
            params: None,
        }]
    });
    let mut seen = BTreeSet::new();
    let mut layers = Vec::with_capacity(layers_raw.len());
    for (i, layer) in layers_raw.into_iter().enumerate() {
        let path = format!("$.rules.layout.layers[{i}]");
        let id = non_empty(Some(&layer.id)).ok_or_else(|| {
            AutoEditError::new(ERR_LAYER, "layer id required", format!("{path}.id"))
        })?;
        if !seen.insert(id.clone()) {
            return Err(AutoEditError::new(
                ERR_LAYER,
                format!("duplicate layer id: {id}"),
                format!("{path}.id"),
            ));
        }
        let layer_type = non_empty(Some(&layer.layer_type)).ok_or_else(|| {
            AutoEditError::new(ERR_LAYER, "layer type required", format!("{path}.type"))
        })?;
        if layer.order < 0 {
            return Err(AutoEditError::new(
                ERR_LAYER,
                "order must be a non-negative integer",
                format!("{path}.order"),
            ));
        }
        let params = match layer.params {
            Some(v) if v.is_object() => v,
            Some(_) => {
                return Err(AutoEditError::new(
                    ERR_LAYER,
                    "params must be an object",
                    format!("{path}.params"),
                ));
            }
            None => Value::Object(Default::default()),
        };
        layers.push(AutoEditLayer {
            id,
            layer_type,
            order: layer.order,
            enabled: layer.enabled.unwrap_or(true),
            params,
        });
    }
    layers.sort_by_key(|l| l.order);
    for (idx, layer) in layers.iter().enumerate() {
        if layer.order != idx as i64 {
            return Err(AutoEditError::new(
                ERR_LAYER,
                "layer orders must be contiguous from 0",
                "$.rules.layout.layers",
            ));
        }
    }
    Ok(AutoEditLayout { area, crop, layers })
}

/// Validates and fills defaults for the auto-edit recipe contract.
pub fn normalize_text_clip_reqs(
    reqs: Vec<AutoEditTextClipReq>,
) -> Result<Vec<AutoEditTextClip>, AutoEditError> {
    let mut text_clips = Vec::with_capacity(reqs.len());
    for (i, entry) in reqs.into_iter().enumerate() {
        let path = format!("$.textClips[{i}]");
        let text = entry.text.trim().to_string();
        if text.is_empty() {
            return Err(AutoEditError::new(
                ERR_TEXT_CLIP,
                "text must be non-empty",
                format!("{path}.text"),
            ));
        }
        let subtitle_id = match entry.subtitle_id {
            Some(raw) => Some(non_empty(Some(&raw)).ok_or_else(|| {
                AutoEditError::new(
                    ERR_TEXT_CLIP,
                    "subtitleId must be non-empty",
                    format!("{path}.subtitleId"),
                )
            })?),
            None => None,
        };
        let start_frame = integer_field(
            entry.start_frame,
            ERR_TEXT_CLIP,
            &format!("{path}.startFrame"),
            0,
        )?;
        let end_frame = integer_field(
            entry.end_frame,
            ERR_TEXT_CLIP,
            &format!("{path}.endFrame"),
            0,
        )?;
        if start_frame < 0 || end_frame <= start_frame {
            return Err(AutoEditError::new(
                ERR_TEXT_CLIP,
                "invalid text clip frame range",
                path,
            ));
        }
        let mut style = entry.style.unwrap_or_default();
        if let Some(raw_preset) = entry.preset.as_deref() {
            let preset = non_empty(Some(raw_preset)).ok_or_else(|| {
                AutoEditError::new(
                    ERR_TEXT_CLIP,
                    "preset must be non-empty",
                    format!("{path}.preset"),
                )
            })?;
            style.preset = preset;
        }
        text_clips.push(AutoEditTextClip {
            subtitle_id,
            text,
            start_frame,
            end_frame,
            style,
        });
    }
    Ok(text_clips)
}

pub fn normalize_auto_edit_recipe(
    req: AutoEditRecipeReq,
) -> Result<NormalizedAutoEditRecipe, AutoEditError> {
    let version = req.version.unwrap_or(AUTO_EDIT_RECIPE_VERSION);
    if version != AUTO_EDIT_RECIPE_VERSION {
        return Err(AutoEditError::new(
            ERR_PAYLOAD,
            format!("unsupported version: {version}"),
            "$.version",
        ));
    }
    let kind = req.kind.unwrap_or_else(|| AUTO_EDIT_RECIPE_KIND.into());
    if kind != AUTO_EDIT_RECIPE_KIND {
        return Err(AutoEditError::new(
            ERR_PAYLOAD,
            format!("unsupported kind: {kind}"),
            "$.kind",
        ));
    }
    let recipe_id = match req.recipe_id.as_deref() {
        Some(raw) => non_empty(Some(raw)).ok_or_else(|| {
            AutoEditError::new(ERR_PAYLOAD, "non-empty string required", "$.recipeId")
        })?,
        None => "autoedit".to_string(),
    };
    if req.clips.is_empty() {
        return Err(AutoEditError::new(
            ERR_CLIP,
            "clips array required",
            "$.clips",
        ));
    }
    let mut seen_clip_ids = BTreeSet::new();
    let mut clips = Vec::with_capacity(req.clips.len());
    for (i, clip) in req.clips.into_iter().enumerate() {
        let path = format!("$.clips[{i}]");
        let asset_id = non_empty(Some(&clip.asset_id)).ok_or_else(|| {
            AutoEditError::new(ERR_CLIP, "assetId required", format!("{path}.assetId"))
        })?;
        let clip_id = match clip.clip_id.as_deref() {
            Some(raw) => {
                let id = non_empty(Some(raw)).ok_or_else(|| {
                    AutoEditError::new(ERR_CLIP, "clipId must be non-empty", format!("{path}.clipId"))
                })?;
                if !seen_clip_ids.insert(id.clone()) {
                    return Err(AutoEditError::new(
                        ERR_CLIP,
                        format!("duplicate clipId: {id}"),
                        format!("{path}.clipId"),
                    ));
                }
                Some(id)
            }
            None => None,
        };
        if clip.src_range.start < 0 || clip.src_range.end <= clip.src_range.start {
            return Err(AutoEditError::new(
                ERR_CLIP,
                format!(
                    "invalid srcRange [{},{})",
                    clip.src_range.start, clip.src_range.end
                ),
                format!("{path}.srcRange"),
            ));
        }
        let role = match clip.role {
            Some(r) => Some(non_empty(Some(&r)).ok_or_else(|| {
                AutoEditError::new(ERR_CLIP, "role must be non-empty", format!("{path}.role"))
            })?),
            None => None,
        };
        clips.push(AutoEditClip {
            clip_id,
            asset_id,
            src_range: AutoEditRange {
                start: clip.src_range.start,
                end: clip.src_range.end,
            },
            role,
        });
    }
    let text_clips = normalize_text_clip_reqs(req.text_clips)?;
    let sound_req = req.sound.ok_or_else(|| {
        AutoEditError::new(ERR_SOUND, "sound object required", "$.sound")
    })?;
    let sound_asset_id = match sound_req.asset_id.as_deref() {
        Some(raw) => Some(non_empty(Some(raw)).ok_or_else(|| {
            AutoEditError::new(ERR_SOUND, "assetId must be non-empty", "$.sound.assetId")
        })?),
        None => None,
    };
    let sound_clip_id = match sound_req.clip_id.as_deref() {
        Some(raw) => Some(non_empty(Some(raw)).ok_or_else(|| {
            AutoEditError::new(ERR_SOUND, "clipId must be non-empty", "$.sound.clipId")
        })?),
        None => None,
    };
    if sound_asset_id.is_none() && sound_clip_id.is_none() {
        return Err(AutoEditError::new(
            ERR_SOUND,
            "sound.assetId or sound.clipId required",
            "$.sound",
        ));
    }
    let sound_role = match sound_req.role.as_deref() {
        Some(raw) => non_empty(Some(raw)).ok_or_else(|| {
            AutoEditError::new(ERR_SOUND, "role must be non-empty", "$.sound.role")
        })?,
        None => "master_audio".to_string(),
    };
    let sound = AutoEditSound {
        asset_id: sound_asset_id,
        clip_id: sound_clip_id,
        role: sound_role,
    };
    let rules_req = req.rules.unwrap_or_default();
    let placement = match rules_req.placement {
        None | Some(Value::Null) => "sequential".to_string(),
        Some(Value::String(s)) => s.trim().to_string(),
        Some(_) => {
            return Err(AutoEditError::new(
                ERR_RULES,
                "unknown placement",
                "$.rules.placement",
            ));
        }
    };
    if placement != "sequential" && placement != "source" {
        return Err(AutoEditError::new(
            ERR_RULES,
            format!("unknown placement: {placement}"),
            "$.rules.placement",
        ));
    }
    let start_frame = integer_field(
        rules_req.start_frame,
        ERR_RULES,
        "$.rules.startFrame",
        0,
    )?;
    let gap_frames = integer_field(
        rules_req.gap_frames,
        ERR_RULES,
        "$.rules.gapFrames",
        0,
    )?;
    if start_frame < 0 {
        return Err(AutoEditError::new(
            ERR_RULES,
            "startFrame must be a non-negative integer",
            "$.rules.startFrame",
        ));
    }
    if gap_frames < 0 {
        return Err(AutoEditError::new(
            ERR_RULES,
            "gapFrames must be a non-negative integer",
            "$.rules.gapFrames",
        ));
    }
    let sound_align = match rules_req.sound_align {
        None | Some(Value::Null) => true,
        Some(Value::Bool(b)) => b,
        Some(_) => {
            return Err(AutoEditError::new(
                ERR_RULES,
                "soundAlign must be boolean",
                "$.rules.soundAlign",
            ));
        }
    };
    let layout = validate_layout(rules_req.layout)?;
    let rules = AutoEditRules {
        placement,
        start_frame,
        gap_frames,
        sound_align,
        layout,
    };
    let render_req = req.render.unwrap_or_default();
    let enabled = match render_req.enabled {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => b,
        Some(_) => {
            return Err(AutoEditError::new(
                ERR_RENDER,
                "enabled must be boolean",
                "$.render.enabled",
            ));
        }
    };
    let preset = string_field(
        render_req.preset,
        ERR_RENDER,
        "$.render.preset",
        Some("medium"),
    )?
    .unwrap_or_else(|| "medium".into());
    let out_dir = string_field(
        render_req.out_dir,
        ERR_RENDER,
        "$.render.outDir",
        None,
    )?;
    if let Some(value) = render_req.export_settings.as_ref()
        && !value.is_object()
    {
        return Err(AutoEditError::new(
            ERR_RENDER,
            "exportSettings must be an object",
            "$.render.exportSettings",
        ));
    }
    let render = AutoEditRender {
        enabled,
        preset,
        out_dir,
        export_settings: render_req.export_settings,
    };
    Ok(NormalizedAutoEditRecipe {
        version: AUTO_EDIT_RECIPE_VERSION,
        kind: AUTO_EDIT_RECIPE_KIND.into(),
        recipe_id,
        clips,
        text_clips,
        sound,
        rules,
        render,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn recipe(value: Value) -> Result<NormalizedAutoEditRecipe, AutoEditError> {
        let req: AutoEditRecipeReq = serde_json::from_value(value).expect("recipe shape");
        normalize_auto_edit_recipe(req)
    }

    #[test]
    fn normalizes_text_clips_with_defaults_and_rejects_bad_ranges() {
        let out = recipe(json!({
            "recipeId": "auto-text",
            "clips": [{ "assetId": "ast1", "srcRange": { "start": 0, "end": 60 } }],
            "sound": { "assetId": "ast_master" },
            "textClips": [{
                "text": "제목 텍스트",
                "startFrame": 0,
                "endFrame": 45,
                "preset": "title",
                "style": { "color": "#ffcc00" }
            }]
        }))
        .expect("valid recipe with text clip");
        assert_eq!(out.text_clips.len(), 1);
        assert_eq!(out.text_clips[0].text, "제목 텍스트");
        assert_eq!(out.text_clips[0].style.preset, "title");
        assert_eq!(out.text_clips[0].style.color, "#ffcc00");
        assert_eq!(out.text_clips[0].style.font_family, "AppleSDGothicNeo");

        let err = recipe(json!({
            "recipeId": "auto-text-bad",
            "clips": [{ "assetId": "ast1", "srcRange": { "start": 0, "end": 60 } }],
            "sound": { "assetId": "ast_master" },
            "textClips": [{ "text": "x", "startFrame": 10, "endFrame": 10 }]
        }))
        .expect_err("bad range must fail");
        assert_eq!(err.code, ERR_TEXT_CLIP);
    }

    #[test]
    fn normalizes_defaults_and_shared_layout() {
        let out = recipe(json!({
            "recipeId": "auto-1",
            "clips": [{ "clipId": "c1", "assetId": "ast1", "srcRange": { "start": 0, "end": 60 } }],
            "sound": { "assetId": "ast_master" },
        }))
        .expect("valid recipe");
        assert_eq!(out.recipe_id, "auto-1");
        assert_eq!(out.rules.placement, "sequential");
        assert!(out.rules.sound_align);
        assert_eq!(out.rules.layout.area.unit, "normalized");
        assert_eq!(out.rules.layout.layers.len(), 1);
        assert!(!out.render.enabled);
    }

    #[test]
    fn shared_layout_requires_complete_fields_and_object_params() {
        let cases = [
            (
                json!({ "clips": [{ "assetId": "a", "srcRange": { "start": 0, "end": 5 } }], "sound": { "assetId": "m" }, "rules": { "layout": { "area": { "w": 1, "h": 1 } } } }),
                ERR_AREA,
                "$.rules.layout.area.x",
            ),
            (
                json!({ "clips": [{ "assetId": "a", "srcRange": { "start": 0, "end": 5 } }], "sound": { "assetId": "m" }, "rules": { "layout": { "crop": { "top": 0.1 } } } }),
                ERR_CROP,
                "$.rules.layout.crop.right",
            ),
            (
                json!({ "clips": [{ "assetId": "a", "srcRange": { "start": 0, "end": 5 } }], "sound": { "assetId": "m" }, "rules": { "layout": { "layers": [{ "id": "video", "type": "video", "order": 0, "params": 3 }] } } }),
                ERR_LAYER,
                "$.rules.layout.layers[0].params",
            ),
        ];
        for (value, code, path) in cases {
            let err = recipe(value).expect_err("must reject");
            assert_eq!(err.code, code);
            assert_eq!(err.path, path);
        }
    }

    #[test]
    fn field_error_codes_match_js_contract() {
        let cases = [
            (
                json!({ "recipeId": " ", "clips": [{ "assetId": "a", "srcRange": { "start": 0, "end": 5 } }], "sound": { "assetId": "m" } }),
                ERR_PAYLOAD,
                "$.recipeId",
            ),
            (
                json!({ "clips": [{ "assetId": "a", "srcRange": { "start": 0, "end": 5 } }], "sound": { "assetId": "m", "role": "" } }),
                ERR_SOUND,
                "$.sound.role",
            ),
            (
                json!({ "clips": [{ "assetId": "a", "srcRange": { "start": 0, "end": 5 } }], "sound": { "assetId": "m" }, "rules": { "soundAlign": "yes" } }),
                ERR_RULES,
                "$.rules.soundAlign",
            ),
            (
                json!({ "clips": [{ "assetId": "a", "srcRange": { "start": 0, "end": 5 } }], "sound": { "assetId": "m" }, "render": { "enabled": "yes" } }),
                ERR_RENDER,
                "$.render.enabled",
            ),
            (
                json!({ "clips": [{ "assetId": "a", "srcRange": { "start": 0, "end": 5 } }], "sound": { "assetId": "m" }, "render": { "preset": "" } }),
                ERR_RENDER,
                "$.render.preset",
            ),
        ];
        for (value, code, path) in cases {
            let err = recipe(value).expect_err("must reject");
            assert_eq!(err.code, code);
            assert_eq!(err.path, path);
        }
    }

    #[test]
    fn rejects_invalid_contract_fields_with_codes() {
        let cases = [
            (
                json!({ "clips": [], "sound": { "assetId": "a" } }),
                ERR_CLIP,
            ),
            (
                json!({ "clips": [{ "assetId": "a", "srcRange": { "start": 5, "end": 5 } }], "sound": { "assetId": "m" } }),
                ERR_CLIP,
            ),
            (
                json!({ "clips": [{ "assetId": "a", "srcRange": { "start": 0, "end": 5 } }], "sound": {} }),
                ERR_SOUND,
            ),
            (
                json!({ "clips": [{ "assetId": "a", "srcRange": { "start": 0, "end": 5 } }], "sound": { "assetId": "m" }, "rules": { "placement": "grid" } }),
                ERR_RULES,
            ),
            (
                json!({ "clips": [{ "assetId": "a", "srcRange": { "start": 0, "end": 5 } }], "sound": { "assetId": "m" }, "rules": { "layout": { "area": { "unit": "normalized", "x": 0.8, "y": 0, "w": 0.5, "h": 0.5 } } } }),
                ERR_AREA,
            ),
        ];
        for (value, code) in cases {
            let err = recipe(value).expect_err("must reject");
            assert_eq!(err.code, code);
        }
    }
}
